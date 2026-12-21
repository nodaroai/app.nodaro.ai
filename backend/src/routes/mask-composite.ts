/**
 * Mask Composite Route
 *
 * A foreground video over a background video through a mask video (white =
 * foreground). Local ffmpeg (providers/video/mask-composite.ts) — no provider,
 * runs keyless in every edition. Priced per started 5 seconds of the result
 * (the leading video's length — the foreground, or the background when `fill`
 * is pixelate / blur / solid — measured by the preHandler with the rule the workflow
 * run shares — lib/mask-composite-length.ts). The measured units ride the job
 * row and the queue payload (`billedUnits`); the render re-measures the file it
 * downloads and refuses one that needs more (lib/mask-composite-refusal.ts).
 *
 * `fill`: `video` (default) needs `foregroundUrl`; `pixelate` / `blur` fill the
 * masked area from the background itself, so `foregroundUrl` is optional and,
 * when sent, ignored (dropped before the job is written or queued). With no
 * foreground, the result always carries the background's sound (`audioSource` is ignored)
 * (`maskCompositeEffectiveAudioSource`, applied by the worker) — not a 400, so
 * the defaults keep working.
 *
 * `faceGrowPct` (1–40, decided 2026-11-23) is the Cast Swap engine's alone: a
 * child job's lever, the plugin toolkit's alone (`faceGrowChildOnly`), refused 403 to every other caller.
 * The face mask is widened by that % of each face's height before the render,
 * its colours read from the leading video (providers/video/mask-face-grow.ts),
 * and the job's `output_data.faceGrow` says what was grown. Same price.
 *
 * `headCover` (decided 2026-12-13) is the Cast Swap engine's alone too, behind
 * the same door (`faceGrowChildOnly`): `{ shape: "wide", tracks?, cutFrames? }`
 * covers the heads of the tracks named (every track without `tracks`) with a
 * plain rounded shape sized from each face found on the leading video
 * (providers/video/mask-head-cover.ts), on top of the mask as found; the
 * job's `output_data.headCover` says what was drawn. Never with
 * `faceGrowPct` (400). Same price.
 *
 * `workingCopy: true` (a child job's ask, lib/working-copy-request.ts): the
 * result is encoded as a near-lossless working copy for the next step
 * (providers/video/working-copy-encode.ts), recorded as the job's server-only
 * `input_data.__workingCopy`. Sent by any other caller it is ignored. Same price.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  MASK_COMPOSITE_AUDIO_SOURCES,
  MASK_COMPOSITE_BACKGROUND_FITS,
  MASK_COMPOSITE_BOUNDS,
  MASK_COMPOSITE_DEFAULTS,
  MASK_COMPOSITE_FILLS,
  maskCompositeUsesForeground,
} from "@nodaro/shared/media"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { maskCompositeBaseCredits, maskCompositeLeadOf, measureMaskCompositeLength } from "../lib/mask-composite-length.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { dropClientMeasureFields, requestMeasure, setRequestMeasure } from "../lib/request-measure.js"
import { probeRefusalStatus } from "../providers/video/probe-guard.js"
import { trustedPluginParentJobId } from "../lib/job-submission-context.js"
import { CAST_SWAP_FACE_GROW_BOUNDS } from "@nodaro/render-rules"
import { maskCompositeHeadCoverSchema } from "../providers/video/mask-head-cover.js"
import { workingCopyChildFields, workingCopyHonoured, workingCopyStamp } from "../lib/working-copy-request.js"

const b = MASK_COMPOSITE_BOUNDS
const d = MASK_COMPOSITE_DEFAULTS

export const maskCompositeBody = z.object({
  // Required by the video fill (checked after the parse, in the handler); unused by pixelate / blur / solid.
  foregroundUrl: safeUrlSchema.optional(),
  backgroundUrl: safeUrlSchema,
  maskUrl: safeUrlSchema,
  invertMask: z.boolean().optional().default(d.invertMask),
  feather: z.number().int().min(b.FEATHER_MIN).max(b.FEATHER_MAX).optional().default(d.feather),
  grow: z.number().int().min(b.GROW_MIN).max(b.GROW_MAX).optional().default(d.grow),
  // Inside the mask: opacity × foreground + (1 − opacity) × background.
  opacity: z.number().min(b.OPACITY_MIN).max(b.OPACITY_MAX).optional().default(d.opacity),
  fill: z.enum(MASK_COMPOSITE_FILLS).optional().default(d.fill),
  // Both relative to the frame's width (MASK_COMPOSITE_BOUNDS): the same look at any resolution.
  pixelSizePct: z.number().min(b.PIXEL_SIZE_PCT_MIN).max(b.PIXEL_SIZE_PCT_MAX).optional().default(d.pixelSizePct),
  blurStrengthPct: z.number().min(b.BLUR_STRENGTH_PCT_MIN).max(b.BLUR_STRENGTH_PCT_MAX).optional().default(d.blurStrengthPct),
  backgroundFit: z.enum(MASK_COMPOSITE_BACKGROUND_FITS).optional().default(d.backgroundFit),
  audioSource: z.enum(MASK_COMPOSITE_AUDIO_SOURCES).optional().default(d.audioSource),
  // The face grow: an internal child's lever only (`faceGrowChildOnly`), never a node's or a client's.
  faceGrowPct: z.int().min(1).max(CAST_SWAP_FACE_GROW_BOUNDS.max).optional(),
  // The wide head cover: an internal child's lever only (`faceGrowChildOnly` guards it too), never with the face grow.
  headCover: maskCompositeHeadCoverSchema.optional(),
  // The working copy: a child job's ask only (`workingCopyHonoured`), ignored for every other caller.
  ...workingCopyChildFields,
}).refine((b) => b.faceGrowPct === undefined || b.headCover === undefined, {
  path: ["headCover"],
  message: "headCover and faceGrowPct widen the mask two ways: send one of them.",
})

const FACE_GROW_INTERNAL_ONLY = {
  error: { code: "forbidden", message: "faceGrowPct is an internal lever of the platform's own jobs." },
}
const HEAD_COVER_INTERNAL_ONLY = {
  error: { code: "forbidden", message: "headCover is an internal lever of the platform's own jobs." },
}

/**
 * The internal levers' door: a body naming `faceGrowPct` or `headCover` is
 * refused 403 unless it is the plugin toolkit's own worker-side child request
 * — internal auth AND, on this very request, the toolkit's trusted scope
 * naming a parent job (`trustedPluginParentJobId`; any other internal hop
 * naming a parent is refused) — before anything is probed or reserved. Every
 * other body is untouched.
 */
async function faceGrowChildOnly(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  if (trustedPluginParentJobId(req) !== undefined) return
  if (body.faceGrowPct !== undefined) return void reply.code(403).send(FACE_GROW_INTERNAL_ONLY)
  if (body.headCover !== undefined) return void reply.code(403).send(HEAD_COVER_INTERNAL_ONLY)
}

/**
 * Measures the leading video before the credit guard prices it — the
 * foreground, or the background when `fill` is pixelate / blur / solid (the URL is
 * validated first, so nothing unsafe is probed) — refuses one that can't be
 * read or is over the cap (400, before anything is reserved), and keeps the
 * unit count on the server-side request (`setRequestMeasure`, never the body)
 * for the guard and the handler; a client's own `__maskCompositeUnits` is
 * dropped first.
 */
async function measureLeadPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  dropClientMeasureFields(req.body, [UNITS_FIELD])
  const body = (req.body ?? {}) as Record<string, unknown>
  const { lead, url: raw } = maskCompositeLeadOf(body)
  const url = safeUrlSchema.safeParse(raw)
  if (!url.success) return // the handler's Zod parse (or its foreground check) answers it with a validation_error
  const measured = await measureMaskCompositeLength(url.data, lead)
  if (!measured.ok) {
    return void reply.code(probeRefusalStatus(measured.code)).send({ error: { code: measured.code, message: measured.message } })
  }
  setRequestMeasure(req, UNITS_MEASURE, measured.units)
}

/** A body field named like the measured units (the name the route once stashed them under): dropped, never read. */
const UNITS_FIELD = "__maskCompositeUnits"
/** The request measure the units are kept under. */
const UNITS_MEASURE = "maskCompositeUnits"

/** The units the preHandler measured (the server-side request's), at least one; one when it measured nothing. */
const stashedUnits = (req: FastifyRequest): number => {
  const u = requestMeasure<number>(req, UNITS_MEASURE)
  return typeof u === "number" && u >= 1 ? u : 1
}

export async function maskCompositeRoutes(app: FastifyInstance) {
  app.post("/v1/mask-composite", { config: { slowRoute: true },
    preHandler: [
      faceGrowChildOnly,
      measureLeadPreHandler,
      // BASE credits = the one-unit row × the measured units; creditGuard applies the markup.
      creditGuard(() => "mask-composite", { computeCredits: async (_body, req) => maskCompositeBaseCredits(stashedUnits(req)) }),
    ],
  }, async (req, reply) => {
    const { __maskCompositeUnits: _clientUnits, ...raw } = (req.body ?? {}) as Record<string, unknown>
    // The units the preHandler measured (server-side only); undefined when it measured nothing.
    const billedUnits = requestMeasure<number>(req, UNITS_MEASURE)
    // Pixelate / blur / solid never read a foreground: one sent is ignored outright —
    // dropped before the parse, so even a malformed value is no reason to refuse.
    const { foregroundUrl: _unused, ...withoutForeground } = raw
    const toParse = maskCompositeLeadOf(raw).lead === "background" ? withoutForeground : raw
    const parsed = maskCompositeBody.safeParse(toParse)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    // The video fill composites a foreground: it stays required exactly as before.
    const usesForeground = maskCompositeUsesForeground(parsed.data.fill)
    if (usesForeground && !parsed.data.foregroundUrl) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: "foregroundUrl: Required when fill is \"video\"",
          issues: [{ path: "foregroundUrl", message: "Required when fill is \"video\"" }],
        },
      })
    }
    // The working copy: honoured for a child job only, and never part of the body stored or queued.
    const { workingCopy: workingCopyAsked, ...body } = parsed.data
    const workingCopy = workingCopyStamp(workingCopyHonoured(req, workingCopyAsked))
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }
    const mcpClient = extractMcpClient(req.body)
    const { data: job, error } = await insertJob(req, {
      workflow_id: extractWorkflowId(req.body),
      node_id: extractNodeId(req.body),
      force_private: extractForcePrivate(req.body) || undefined,
      user_id: userId,
      status: "pending",
      input_data: { ...buildJobInputData(body, "mask-composite"), billedUnits, ...workingCopy.inputData },
      ...(mcpClient ? { mcp_client: mcpClient } : {}),
    })
    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }
    const reservation = await reserveCreditsForJob(req, reply, job.id, "mask-composite")
    if (reply.sent) return
    // The units it was charged ride the job (after the spread: a client's field never wins;
    // Zod strips one anyway): the render refuses a foreground / background that needs more.
    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("mask-composite", { jobId: job.id, ...body, billedUnits, ...workingCopy.payload, usageLogId: reservation?.usageLogId }))
    if (reply.sent) return
    return { jobId: job.id }
  })
}
