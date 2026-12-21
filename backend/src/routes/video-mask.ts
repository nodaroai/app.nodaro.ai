/**
 * Video Mask Route
 *
 * Text-prompted video segmentation: a clip + a subject description → a mask
 * video (white = the subject). Provider: SAM 3 on fal (providers/fal/sam3-video.ts);
 * the mask video is drawn locally from the model's per-frame RLE
 * (providers/video/video-mask.ts).
 *
 * Priced per clip length (`videoMaskCreditId` in `@nodaro/shared`), measured
 * by the preHandler with the rule the workflow run shares
 * (`measureVideoMaskLength`).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  VIDEO_MASK_DEFAULTS,
  VIDEO_MASK_LIMITS,
  VIDEO_MASK_OBJECT_PROVIDERS,
  VIDEO_MASK_PROVIDERS,
  DEFAULT_VIDEO_MASK_PROVIDER,
  videoMaskTakesObjectFields,
} from "@nodaro/shared/media"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { withResolvedModel } from "../lib/job-resolved-model.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { measureVideoMaskLength } from "../lib/video-mask-length.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { dropClientMeasureFields, requestMeasure, setRequestMeasure } from "../lib/request-measure.js"
import { probeRefusalStatus } from "../providers/video/probe-guard.js"

const zoneMargin = z.number().min(VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MIN).max(VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MAX).optional().default(0)

export const videoMaskBody = z.object({
  videoUrl: safeUrlSchema,
  prompt: z.string().trim().min(1).max(VIDEO_MASK_LIMITS.PROMPT_MAX_LENGTH),
  threshold: z.number().min(VIDEO_MASK_LIMITS.THRESHOLD_MIN).max(VIDEO_MASK_LIMITS.THRESHOLD_MAX).optional().default(VIDEO_MASK_LIMITS.THRESHOLD_DEFAULT),
  provider: z.enum(VIDEO_MASK_PROVIDERS).optional().default(DEFAULT_VIDEO_MASK_PROVIDER),
  // Hold the last mask where the subject is lost (VIDEO_MASK_LIMITS.HOLD_EMPTY_BELOW_FRACTION); off = the model's mask.
  holdLastMask: z.boolean().optional().default(false),
  // Drop regions shorter than this % of the frame height (0 = off); applied before holdLastMask.
  minSubjectHeightPct: z.number().min(VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MIN).max(VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MAX).optional().default(0),
  // Drop regions taller than this % of the frame height (0 = off); with both set, keep min ≤ h ≤ max.
  maxSubjectHeightPct: z.number().min(VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MIN).max(VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MAX).optional().default(0),
  // Keep only regions whose bounding-box centre is inside these margins (% of the frame, 0–49 each; a margin
  // left out is 0). null / omitted / all 0 = off. Applied after the size cut, before holdLastMask.
  zone: z.object({ leftPct: zoneMargin, rightPct: zoneMargin, topPct: zoneMargin, bottomPct: zoneMargin }).nullable().optional().default(null),
  // Segment each shot on its own: the clip's scene cuts become chunk boundaries (the model starts afresh after
  // every cut and finds the subjects of the new shot), and holdLastMask never carries a mask across a cut.
  perShot: z.boolean().optional().default(false),
  // Detect the subjects again every this many seconds (0 = off, or 1–10): each shot (the whole clip without
  // perShot) is sent in pieces of at most that length. Not a cut: holdLastMask holds across these boundaries.
  redetectEverySec: z
    .number()
    .min(0)
    .max(VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MAX)
    .refine((v) => v === 0 || v >= VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN, {
      message: `redetectEverySec must be 0 (off) or ${VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN}–${VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MAX} seconds`,
    })
    .optional()
    .default(VIDEO_MASK_DEFAULTS.redetectEverySec),
  // Follow the mask's regions across frames: short gaps filled, pops removed and a subject lost for longer looked
  // for again (at most 3 extra model requests), in place of holdLastMask. Left out, the job carries no such field.
  steadyRegions: z.boolean().optional(),
  // Report the mask's subjects: `tracks` (each one's frames and its largest box) and the `cutFrames` they were
  // followed between, in the job's output. Left out, the job carries no such field.
  tracks: z.boolean().optional(),
  // Also keep each subject's own mask, as the model answered it (`objects` + the `objectMasksUrl` file in the
  // output; the mask video is made as without it). VIDEO_MASK_OBJECT_PROVIDERS only. Left out, no such field.
  objectMasks: z.boolean().optional(),
  // The most subjects the model follows in one request (left out: the model's own limit). VIDEO_MASK_OBJECT_PROVIDERS
  // only. Left out, no such field.
  maxObjects: z.number().int().min(VIDEO_MASK_LIMITS.MAX_OBJECTS_MIN).max(VIDEO_MASK_LIMITS.MAX_OBJECTS_MAX).optional(),
})

/**
 * The request-level fields only some models take (`VIDEO_MASK_OBJECT_PROVIDERS`),
 * sent with another model: each is named, whatever its value. Empty when the
 * request is fine.
 */
function objectFieldIssues(data: z.infer<typeof videoMaskBody>): Array<{ path: string; message: string }> {
  if (videoMaskTakesObjectFields(data.provider)) return []
  const models = VIDEO_MASK_OBJECT_PROVIDERS.map((p) => `"${p}"`).join(" or ")
  return (["objectMasks", "maxObjects"] as const)
    .filter((field) => data[field] !== undefined)
    .map((field) => ({ path: field, message: `${field} needs provider ${models}; this request uses "${data.provider}"` }))
}

/**
 * Measures the clip before the credit guard prices it, refuses one that can't
 * be read or is over the cap (400, before anything is reserved), and keeps
 * the price row and the billed seconds on the server-side request
 * (`setRequestMeasure`, never the body) for the guard and the handler; a
 * client's own fields of those names are dropped first.
 */
async function measureVideoMaskPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  dropClientMeasureFields(req.body, CLIENT_MEASURE_FIELDS)
  const body = (req.body ?? {}) as Record<string, unknown>
  // The URL is validated BEFORE anything probes it: a bare path or a private
  // address never reaches ffprobe (whose answer would tell a file from none).
  const url = safeUrlSchema.safeParse(body.videoUrl)
  if (!url.success) return // the handler's Zod parse answers it with a validation_error
  const videoUrl = url.data
  const measured = await measureVideoMaskLength(videoUrl, body.provider)
  if (!measured.ok) {
    return void reply.code(probeRefusalStatus(measured.code)).send({ error: { code: measured.code, message: measured.message } })
  }
  setRequestMeasure(req, MEASURE, { billedSec: measured.billedSec, creditId: measured.creditId } satisfies VideoMaskMeasure)
}

/** Body fields named like the measure (the names the route once stashed it under): dropped, never read. */
const CLIENT_MEASURE_FIELDS: readonly string[] = ["__videoMaskBilledSec", "__videoMaskCreditId"]
/** The request measure the preHandler keeps. */
const MEASURE = "videoMask"
interface VideoMaskMeasure { readonly billedSec: number; readonly creditId: string }

/** The row the preHandler measured (the server-side request's), else the bare row. */
const stashedCreditId = (req: FastifyRequest | undefined): string =>
  (req ? requestMeasure<VideoMaskMeasure>(req, MEASURE)?.creditId : undefined) ?? "video-mask"

export async function videoMaskRoutes(app: FastifyInstance) {
  app.post("/v1/video-mask", { config: { slowRoute: true },
    preHandler: [measureVideoMaskPreHandler, creditGuard((req) => stashedCreditId(req))],
  }, async (req, reply) => {
    const raw = (req.body ?? {}) as Record<string, unknown>
    const { __videoMaskBilledSec: _clientSec, __videoMaskCreditId: _clientId, ...toParse } = raw
    // What the preHandler measured (server-side only); undefined when it measured nothing.
    const measure = requestMeasure<VideoMaskMeasure>(req, MEASURE)
    const billedSec = measure?.billedSec
    const creditId = measure?.creditId
    const parsed = videoMaskBody.safeParse(toParse)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    // Both size cuts set: the band must not be empty (checked after the parse, so the schema stays an object).
    const { minSubjectHeightPct: lo, maxSubjectHeightPct: hi } = parsed.data
    if (lo > 0 && hi > 0 && lo > hi) {
      const message = `minSubjectHeightPct (${lo}) is above maxSubjectHeightPct (${hi}) — no subject could be kept`
      return reply.status(400).send({
        error: { code: "validation_error", message, issues: [{ path: "minSubjectHeightPct", message }] },
      })
    }
    // objectMasks / maxObjects with a model that takes neither: refused before the job exists or anything is held.
    const objectIssues = objectFieldIssues(parsed.data)
    if (objectIssues.length > 0) {
      return reply.status(400).send({
        error: { code: "validation_error", message: objectIssues.map((i) => i.message).join("; "), issues: objectIssues },
      })
    }
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }
    const bucketKey = typeof creditId === "string" ? creditId : stashedCreditId(undefined)
    const mcpClient = extractMcpClient(req.body)

    const { data: job, error } = await insertJob(req, {
      workflow_id: extractWorkflowId(req.body),
      node_id: extractNodeId(req.body),
      force_private: extractForcePrivate(req.body) || undefined,
      user_id: userId,
      status: "pending",
      input_data: { ...withResolvedModel(buildJobInputData(parsed.data, "video-mask"), "video-mask"), billedSec, bucketKey },
      ...(mcpClient ? { mcp_client: mcpClient } : {}),
    })
    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    const reservation = await reserveCreditsForJob(req, reply, job.id, bucketKey)
    if (reply.sent) return

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("video-mask", {
      jobId: job.id,
      ...parsed.data,
      usageLogId: reservation?.usageLogId,
    }))
    if (reply.sent) return
    return { jobId: job.id }
  })
}
