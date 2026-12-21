import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { COMBINE_TRANSITION_IDS, AUDIO_CROSSFADE_CURVE_IDS, DEFAULT_AUDIO_CROSSFADE_CURVE_ID, SMART_CUT_WINDOW_MIN, SMART_CUT_WINDOW_MAX, SMART_CUT_WINDOW_DEFAULT } from "@nodaro/shared/edl"
import { COMBINE_VIDEOS_MAX_CLIPS, measureVideoUtilityPreHandler, stashedVideoUtilityLength, VIDEO_UTILITY_CLIENT_CLOSED, videoUtilityClientGone, videoUtilityMeasuredBaseCredits, withoutVideoUtilityStash } from "../lib/video-utility-length.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { isCloud } from "../lib/config.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"

// Zod doesn't accept a readonly string[] directly in z.enum, but the runtime
// shape is identical. Cast to a non-empty tuple on the type side only.
const TRANSITION_ID_TUPLE = COMBINE_TRANSITION_IDS as unknown as [string, ...string[]]
const AUDIO_CROSSFADE_CURVE_TUPLE = AUDIO_CROSSFADE_CURVE_IDS as unknown as [string, ...string[]]

const combineVideosBody = z.object({
  videoUrls: z
    .array(safeUrlSchema)
    .min(2, "At least 2 video URLs required")
    .max(COMBINE_VIDEOS_MAX_CLIPS, `At most ${COMBINE_VIDEOS_MAX_CLIPS} video URLs`),
  transition: z.enum(TRANSITION_ID_TUPLE).optional().default("cut"),
  transitionDuration: z.number().min(0).max(5).optional().default(0.5),
  audioMode: z.enum(["keep", "crossfade", "remove"]).optional().default("crossfade"),
  audioCrossfadeCurve: z
    .enum(AUDIO_CROSSFADE_CURVE_TUPLE)
    .optional()
    .default(DEFAULT_AUDIO_CROSSFADE_CURVE_ID),
  /** Audio-only crossfade length (seconds) — never affects the video stream.
   *  Omitted → falls back to transitionDuration (pre-split workflows). */
  audioCrossfadeDuration: z.number().min(0).max(5).optional(),
  /** Smart cut: PSNR-match the last N frames of each clip against the first
   *  M frames of the next and cut at the closest pair (replaces the fixed
   *  boundary trims). */
  smartCutEnabled: z.boolean().optional().default(false),
  /** Cut-point algorithm. `best-pair` is the default; the
   *  preroll variants differ in which side of an overlap survives —
   *  keep-next favors the incoming clip, keep-prev the outgoing one.
   *  Windows and the fixed-trims fallback are shared by every mode. */
  smartCutMode: z.enum(["best-pair", "preroll-keep-prev", "preroll-keep-next"]).optional().default("best-pair"),
  /** Search windows — bounds and default come from the SAME shared constants
   *  `clampSmartCutWindow` narrows to, so the route and every send path cannot
   *  disagree about what is legal. */
  smartCutFramesPrev: z.number().int().min(SMART_CUT_WINDOW_MIN).max(SMART_CUT_WINDOW_MAX).optional().default(SMART_CUT_WINDOW_DEFAULT),
  smartCutFramesNext: z.number().int().min(SMART_CUT_WINDOW_MIN).max(SMART_CUT_WINDOW_MAX).optional().default(SMART_CUT_WINDOW_DEFAULT),
  /** Defaults 1 start / 2 end — the user-validated recipe for AI
   *  continuation clips: the NEXT clip re-renders the boundary moment as
   *  its first frame (drop 1), and the previous clip's last couple of
   *  frames often carry generation artifacts (drop 2). These are also the
   *  smart-cut FALLBACK values for boundaries without a genuine match. */
  trimStartFrames: z.number().int().min(0).max(120).optional().default(1),
  trimEndFrames: z.number().int().min(0).max(120).optional().default(2),
  /** PER-BOUNDARY override of `transition`/`transitionDuration`. `index` is
   *  boundary k — the join between clip k and clip k+1 (a set of N clips has
   *  N-1 boundaries, 0-based). A boundary with no entry keeps the global
   *  transition; an entry with `transition: "cut"` (or `duration` 0) is a hard
   *  cut there. Same catalog as `transition`, so an unknown id is turned away
   *  here rather than warned about in the worker. Duration is capped at 2s —
   *  a seam device is a beat, not a scene, and the overlap is taken out of the
   *  outgoing clip. The provider ignores (with a warning) any index outside
   *  the real boundary range, which only this route's `videoUrls` fixes. */
  transitions: z.array(z.object({
    index: z.number().int().min(0),
    transition: z.enum(TRANSITION_ID_TUPLE),
    duration: z.number().min(0).max(2),
  })).optional(),
  /** Film-edge fades in seconds: a fade-in over the head of the first clip and
   *  a fade-out over the tail of the last. Omitted → no fade pass at all. */
  edgeFades: z.object({
    in: z.number().min(0).max(3).optional(),
    out: z.number().min(0).max(3).optional(),
  }).optional(),
  userId: z.string().uuid().optional(),
  /** Accepted for older clients and ignored: the run is priced by each clip's
   *  length as the route measures it (lib/video-utility-length.ts). */
  upstreamDurations: z.array(z.number().positive()).optional(),
})

export async function combineVideosRoutes(app: FastifyInstance) {
  // One unit when the request was not measured yet (the floor), the measured units once it was.
  // The units the preHandler measured: the server-side request's, never the body's.
  const computeCredits = (_body: unknown, req: FastifyRequest) => videoUtilityMeasuredBaseCredits("combine-videos", stashedVideoUtilityLength(req)?.units ?? 1)
  const guard = creditGuard(() => "combine-videos", { computeCredits })
  const measuredGuard = creditGuard(() => "combine-videos", { computeCredits, dedup: false })
  app.post("/v1/combine-videos", { config: { slowRoute: true },
    preHandler: [
      // The balance at the one-unit floor first (and a repeat of the same request), before anything is fetched.
      guard,
      // Each clip is measured next — the body parsed first, so a malformed or oversized request probes nothing.
      measureVideoUtilityPreHandler("combine-videos", combineVideosBody),
      // Then the measured units are what the guard prices (each at the combine-videos row).
      measuredGuard,
    ],
  }, async (req, reply) => {
    const measured = stashedVideoUtilityLength(req)
    const parsed = combineVideosBody.safeParse(withoutVideoUtilityStash(req.body))
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { videoUrls, transition, transitionDuration, audioMode, audioCrossfadeCurve, audioCrossfadeDuration, smartCutEnabled, smartCutMode, smartCutFramesPrev, smartCutFramesNext, trimStartFrames, trimEndFrames, transitions, edgeFades } = parsed.data
    const userId = req.userId

    // Smart cut is a Nodaro Cloud feature — its cut-point algorithms live in
    // the private plugins package (engines.smartCut), not in this repo.
    // Community/business get an honest error instead of a silent downgrade;
    // the fixed trimStartFrames/trimEndFrames stay available everywhere.
    if (smartCutEnabled && !isCloud()) {
      return reply.status(400).send({
        error: { code: "cloud_only_feature", message: "Smart cut is available on nodaro.ai — use the fixed trim frame counts instead" },
      })
    }

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const modelIdentifier = "combine-videos"
    // The lengths and units it was charged ride the job (after the spread: a client's field never wins).
    const charged = { upstreamDurations: measured ? [...measured.secs] : undefined, billedUnits: measured?.units }

    const mcpClient = extractMcpClient(req.body)
    // Its client went away while its clips were measured: no job, no reservation.
    if (videoUtilityClientGone(req)) return reply.status(499).send({ error: VIDEO_UTILITY_CLIENT_CLOSED })

    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        status: "pending",
        input_data: { ...buildJobInputData(parsed.data, "combine-videos"), ...charged },
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      })

    if (error) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    // Reserve credits
    const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("combine-videos", {
      jobId: job.id,
      videoUrls,
      transition,
      transitionDuration,
      audioMode,
      audioCrossfadeCurve,
      audioCrossfadeDuration,
      smartCutEnabled,
      smartCutMode,
      smartCutFramesPrev,
      smartCutFramesNext,
      trimStartFrames,
      trimEndFrames,
      transitions,
      edgeFades,
      ...charged,
      usageLogId,
    }))
    if (reply.sent) return

    return { jobId: job.id }
  })
}
