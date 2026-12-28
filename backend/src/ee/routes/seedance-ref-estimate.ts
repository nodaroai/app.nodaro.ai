// @registry-lookup prices the one routed reference-video request it is asked about
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { audioSoundtrackClipSec, billsReferenceVideoSeconds, editResolutionProblem, editSourceProblem, isMinimaxH3Provider, pricedOutputDurationSec, SEEDANCE_REFERENCE_TASK_TYPES, VIDEO_DYNAMIC_RANGES, VIDEO_REF_WIRE_MAX, videoDefaultResolution, videoHdrResolutionProblem } from "@nodaro/shared/models"
import { probeMediaDuration } from "../../providers/video/ffmpeg-utils.js"
import { openApiRegistry } from "../../lib/openapi-registry.js"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { probeAndCheckRefVideoDurations, probeRefVideoDurations, refVideoCapFor } from "../../lib/ref-video-probe.js"
import { geminiOmniTrimProblem } from "../../lib/gemini-omni-12-source.js"
import { handlePriceNotConfigured } from "../lib/credit-guard-impl.js"
import { seedance2RefVideoChargedQuote } from "../billing/seedance2-ref-video-quote.js"
import { minimaxH3RefVideoChargedQuote } from "../billing/minimax-h3-credits.js"
import { videoHdrAddonBaseCredits } from "../../lib/video-hdr-addon.js"
import { routedRefVideoEstimate } from "../billing/video-route-admission.js"
import { routeIgnoresSeed } from "@nodaro/render-rules"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { isRoutableVideoModel } from "../../lib/video-route-policy.js"
import { getModelCreditCostFromDB } from "../billing/credits.js"

const ROUTE = "/v1/credits/seedance-ref-estimate"
/** The routes' outer bound on reference videos (`VIDEO_REF_WIRE_MAX`: 10, the legacy floor, which no model's video cap is above); each model's own cap is applied below (`refVideoCapFor`). */
const MAX_CLIPS = VIDEO_REF_WIRE_MAX.videos

/** The quote body (exported: the Seedance 2.5 HD estimate reads a planned draft through these same fields). */
export const seedanceRefEstimateBody = z.object({
  routeService: z.enum(["text-to-video", "image-to-video", "voiced-video"]).optional(),
  seed: z.number().int().optional(),
  generateAudio: z.boolean().optional(),
  unsupportedSettings: z.boolean().optional(),
  /** A model whose price follows its reference clips (Seedance 2, Kling 4.0, Kling 4.0 Flash, Gemini Omni Video, Gemini Omni Flash, Gemini Omni Flash 1.2, Wan 3.0, Wan 3.0 Prime, HappyWan, HappyWan Prime, MiniMax H3), or MAGI-2 / Muse Video 2.0 (routable models priced per second of output on their default provider, their clips adding nothing on either route). */
  provider: z.string().min(1).max(64),
  /** The run's resolution; omitted = the model's default, as the run sends it. */
  resolution: z.string().min(1).max(16).optional(),
  /** Output seconds; -1 = Auto (held for the longest clip rounded up plus a second, or the model's longest clip while a clip is unmeasured). Omitted = the model's default. */
  duration: z.union([z.number(), z.string().max(8)]).optional(),
  /** Seedance 2.5 Draft: priced at 480p. */
  draft: z.boolean().optional(),
  /**
   * Seedance 2.5: the `referenceTaskType` the run will send (`auto`,
   * `reference`, `edit`, `extend`; omitted = `auto`), resolved as the run
   * resolves it. A declared `reference` with an automatic length is priced at
   * the model's longest output; `edit` and `extend` at the length they run at:
   * an `edit` of clips 4-30 s long runs at Auto, an `extend` at Auto runs at the
   * model's default length. A clip not produced yet is counted at the model's
   * longest clip. Ignored by every other model, and an unknown value is
   * ignored, never refused (`ignoringUnknownTaskType`).
   */
  referenceTaskType: z.enum(SEEDANCE_REFERENCE_TASK_TYPES).optional(),
  /** The reference clips the run will send, in order. */
  referenceVideoUrls: z.array(z.string().url().max(2048)).max(MAX_CLIPS),
  /** Wired reference clips whose URL is not known yet (their upstream has not produced them). */
  unknownReferenceVideos: z.number().int().min(0).max(MAX_CLIPS).optional(),
  /**
   * Kling 4.0 audio soundtrack (lib/audio-soundtrack.ts): the audio clip the run
   * plays as its soundtrack. The run sends it as one more reference video, as
   * long as the audio, kept within [2 s, the output] — priced the same way here.
   */
  soundtrackAudioUrl: z.string().url().max(2048).optional(),
  /** A soundtrack clip whose audio is not produced yet: priced as long as the output, the longest it can be. */
  unknownSoundtrack: z.boolean().optional(),
  /** The Gemini Omni models: the node's trim of its source clip, in seconds. It decides what is billed. */
  videoTrimStart: z.number().int().min(0).optional(),
  videoTrimEnd: z.number().int().min(0).optional(),
  /** Kling 4.0: `hdr` adds the HDR add-on on the output seconds (1080p and 4K only; refused at 720p, as the run is). */
  dynamicRange: z.enum(VIDEO_DYNAMIC_RANGES).optional(),
})

/**
 * The body with a `referenceTaskType` the schema does not list taken off, so
 * an unknown value prices as Auto rather than refusing the quote (an editor
 * newer than this server must not lose its price). Done before validation
 * because the documented schema stays a plain optional enum.
 */
export function ignoringUnknownTaskType(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body
  const { referenceTaskType, ...rest } = body as Record<string, unknown>
  return (SEEDANCE_REFERENCE_TASK_TYPES as readonly unknown[]).includes(referenceTaskType) ? body : rest
}

/**
 * Read-only price of a Seedance 2 run with reference video(s) — nothing is
 * created or reserved.
 *
 * The provider bills `unit × (input + output)` seconds, so the price follows
 * the reference clips' real lengths. This runs the run's own duration gate
 * (`probeAndCheckRefVideoDurations` — the same probe, the same 400
 * `video_too_long`) and prices the probed lengths through the reservation's own
 * arithmetic (`seedance2RefVideoChargedQuote`), so `credits` equals what a run
 * of the same request reserves. Clips not produced yet (`unknownReferenceVideos`)
 * are quoted at the provider's worst case with the cheapest run their lengths allow as `min`, and
 * `exact: false` — never a figure below the reservation.
 *
 * MiniMax H3 bills its clips' seconds at its size's own rate, priced the way
 * its run is held (`minimaxH3RefVideoChargedQuote`). The request names no
 * images, so the charge for each one past the fifth is not in this figure.
 *
 * MAGI-2 and Muse Video 2.0 (routable models) are priced here too: by the
 * route's quote when an admin routed it, else at the plain row of the output's
 * length, which its reference clips do not change. On the route, both are
 * priced on their output alone (Muse Video 2.0's routed run measured
 * 2026-12-21). A seed is ignored where its route ignores one.
 */
export function registerSeedanceRefEstimate(app: FastifyInstance): void {
  openApiRegistry.registerPath({
    method: "post", path: ROUTE,
    description:
      "Credits for a video generation with reference video(s) whose price follows its clips (the Seedance 2 family, Kling 4.0, Gemini Omni Video, Gemini Omni Flash, Gemini Omni Flash 1.2, Wan 3.0 / Prime, HappyWan / Prime and MiniMax H3; " +
      "and MAGI-2 and Muse Video 2.0, priced per second of output video on the default provider, where their reference videos do not change the price; " +
      "on the alternate route both are priced on their output alone too), without creating a job. " +
      "The reference clips are probed and priced exactly as the run's reservation prices them (input + output seconds; on the Gemini Omni models the source clip's seconds alone, after videoTrimStart / videoTrimEnd). " +
      "Clips not produced yet (unknownReferenceVideos) are quoted at the provider's worst case (exact: false; min = the least the run can reserve, whatever their length). Both are reservations: a run whose length the model decides is charged what it makes, which can be below min.",
    security: [{ bearerAuth: [] }],
    request: { body: { content: { "application/json": { schema: seedanceRefEstimateBody } } } },
    responses: {
      200: { description: "Credit estimate", content: { "application/json": { schema: z.object({
        data: z.object({ credits: z.number(), min: z.number(), exact: z.boolean() }),
      }) } } },
    },
  })

  // The path is written out (not ROUTE) so route-path-parity's static scan
  // sees the registration the frontend's estimateSeedanceRefCredits calls.
  app.post("/v1/credits/seedance-ref-estimate", {
    // Every request may ffprobe up to MAX_CLIPS remote files and costs nothing.
    config: { slowRoute: true, rateLimit: { max: 60, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    const parsed = seedanceRefEstimateBody.safeParse(ignoringUnknownTaskType(req.body ?? {}))
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    }
    const { provider, duration, draft, referenceTaskType, referenceVideoUrls } = parsed.data
    // Omitted = what a run sent with none renders and is held at (the run routes' own rule).
    const resolution = parsed.data.resolution ?? videoDefaultResolution(provider)
    // Counted as the run sends them: the model's own reference-video cap (5 on
    // Seedance 2.5 Flash, though the body takes up to 10). The known clips fill
    // it first, as the run's resolver keeps them in order.
    const unknownClips = Math.min(
      parsed.data.unknownReferenceVideos ?? 0,
      Math.max(0, refVideoCapFor(provider) - referenceVideoUrls.length),
    )
    // HDR at a size that does not render it is refused, as the run refuses it.
    const hdrProblem = videoHdrResolutionProblem(provider, { resolution, dynamicRange: parsed.data.dynamicRange })
    if (hdrProblem) {
      return reply.status(400).send({ error: { code: hdrProblem.code, message: hdrProblem.message } })
    }
    // A routable model whose default route bills no reference clip (MAGI-2, Muse Video 2.0) is priced here too: by its route's
    // quote when routed (its clips not counted there either, `routedRunBillsReferenceVideoSeconds`), else its plain row.
    const clipsFreeOnDefault = !billsReferenceVideoSeconds(provider)
    if (clipsFreeOnDefault && !isRoutableVideoModel(provider)) {
      return reply.status(400).send({ error: { code: "validation_error", message: `"${provider}" is not a model this estimate prices (Seedance 2, Kling 4.0, Kling 4.0 Flash, Gemini Omni Video, Gemini Omni Flash, Gemini Omni Flash 1.2, Wan 3.0, Wan 3.0 Prime, HappyWan, HappyWan Prime, MiniMax H3, MAGI-2, Muse Video 2.0).` } })
    }
    const soundtrack = parsed.data.soundtrackAudioUrl !== undefined || parsed.data.unknownSoundtrack === true
    if (referenceVideoUrls.length + unknownClips === 0 && !soundtrack) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Name at least one reference video (referenceVideoUrls or unknownReferenceVideos)." } })
    }
    // An edit of one clip (HappyWan) sent several is refused, as the run and the quote refuse it (decided 2026-12-09).
    const editProblem = editSourceProblem(provider, referenceTaskType, referenceVideoUrls.length + unknownClips)
    if (editProblem) {
      return reply.status(400).send({ error: { code: "too_many_references", message: editProblem } })
    }
    // ... and never at a size the model renders only on a new clip (HappyWan Prime's 4K, decided 2026-12-19).
    const editSizeProblem = editResolutionProblem(provider, referenceTaskType, referenceVideoUrls.length + unknownClips, resolution)
    if (editSizeProblem) {
      return reply.status(400).send({ error: { code: "validation_error", message: editSizeProblem } })
    }

    try {
      // The run's own gate: the same probe, the same refusal.
      const check = await probeAndCheckRefVideoDurations({ provider, referenceVideoUrls, outputDurationSec: pricedOutputDurationSec(provider, duration) })
      if (!check.ok) {
        return reply.status(400).send({ error: { code: check.code ?? "video_too_long", message: check.message } })
      }
      const videoTrim = { start: parsed.data.videoTrimStart, end: parsed.data.videoTrimEnd }
      const trimProblem = geminiOmniTrimProblem({ provider, clipSec: check.durationsSec?.[0], trim: videoTrim })
      if (trimProblem) return reply.status(400).send({ error: { code: "validation_error", message: trimProblem } })
      // A provider with no declared bound is not probed by the gate; the
      // reservation probes it itself — so does the estimate.
      const probed = check.durationsSec ?? (await probeRefVideoDurations({ provider, referenceVideoUrls }))
      // The soundtrack clip, sized by the very rule the run renders it at.
      const outputSec = pricedOutputDurationSec(provider, duration)
      const soundtrackSec = parsed.data.soundtrackAudioUrl !== undefined
        ? audioSoundtrackClipSec(await probeMediaDuration(parsed.data.soundtrackAudioUrl).catch(() => Number.NaN), outputSec)
        : parsed.data.unknownSoundtrack === true ? outputSec : undefined
      const durationsSec = soundtrackSec === undefined ? probed : [...probed, soundtrackSec]
      // A Kling 4.0 HDR run's add-on, at the size and length it runs at.
      // A model the admin routed for Generate Video: the route's own quote (or its listing while a clip is not produced yet).
      if (soundtrackSec === undefined && hdrProblem === undefined && parsed.data.dynamicRange !== "hdr") {
        // A model whose route ignores a seed (MAGI-2, Muse Video 2.0) is priced as the run it is, a seed or not.
        const seed = routeIgnoresSeed(provider) ? undefined : parsed.data.seed
        const routed = await routedRefVideoEstimate({ provider, resolution, duration, draft, referenceTaskType, durationsSec: probed, unknownClips, seed, routeService: parsed.data.routeService, generateAudio: parsed.data.generateAudio, unsupportedSettings: parsed.data.unsupportedSettings })
        if (routed) return { data: routed }
      }
      // MiniMax H3, not routed: its clips' seconds count, by its run's own rule.
      if (isMinimaxH3Provider(provider)) {
        return { data: await minimaxH3RefVideoChargedQuote({ resolution, duration, durationsSec: probed, unknownClips }) }
      }
      // Not routed, and its default route bills no reference clip: the plain row, exact whatever the clips' lengths.
      if (clipsFreeOnDefault) {
        const identifier = videoGenerationCreditId({ provider, duration, resolution, hasVideoRef: false })
        const credits = (await getModelCreditCostFromDB(identifier)).creditCost
        return { data: { credits, min: credits, exact: true } }
      }
      const hdrAddonBase = await videoHdrAddonBaseCredits({ provider, duration, resolution, dynamicRange: parsed.data.dynamicRange })
      return { data: await seedance2RefVideoChargedQuote({ provider, resolution, duration, draft, referenceTaskType, durationsSec, unknownClips, videoTrim, hdrAddonBase }) }
    } catch (err) {
      if (handlePriceNotConfigured(err, reply, ROUTE)) return reply
      return sendInternalError(reply, req, err, "Failed to estimate the reference-video credits")
    }
  })
}
