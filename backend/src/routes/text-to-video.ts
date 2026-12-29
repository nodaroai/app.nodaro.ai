import { checkKling45, kling45Problem } from "../lib/kling45-inputs.js"
import { kling3ShotsPreHandler } from "../lib/kling3-shots.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { adjustmentsForRun, drivingAudioFreeVideoRequest } from "../lib/driving-audio-measure.js"
import { z } from "zod"
import { clientOriginSchema } from "../lib/client-origin-schema.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { withOriginalVideoImageUrls } from "../lib/cdn-original-url.js"
import { videoQueue } from "../lib/queue.js"
import { shotsSchema, elementsSchema } from "../lib/video-schemas.js"
import { effectiveVideoPromptCeiling } from "../lib/video-prompt-ceiling.js"
import { creditGuard, reserveCreditsForJob, type RoutePricing } from "../middleware/credit-guard.js"
import { noteAutoDurationSettles, noteExtraReferenceImages, noteRefVideoPricing } from "../lib/video-price-notes.js"
import { autoDurationRunSettles } from "../lib/seedance2-ref-video-settle.js"
import { resolveVideoRequestNorm, videoRequestAsRun, videoRequestReferenceMedia, videoRequestReferencePictureCount, videoRequestSendsPicture } from "../lib/video-request-norm.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { probeRefVideoDurations } from "../lib/ref-video-probe.js"
import { geminiOmniEditedSec, videoRefBilledDurations } from "../lib/gemini-omni-12-source.js"
import { insertJobIdempotent } from "../lib/insert-job.js"
import { sendInternalError } from "../lib/http-errors.js"
import { applyPromptPolicies } from "../lib/prompt-policy.js"
import { TEXT_TO_VIDEO_PROVIDERS, VIDEO_REF_WIRE_MAX, SEEDANCE_REFERENCE_TASK_TYPES, PROMPT_HARD_CEILING, videoProviderRequiresImage, billsReferenceVideoSeconds, pricedOutputDurationSec, isMinimaxH3Provider, applyDefaultVideoSelection, VIDEO_DYNAMIC_RANGES, videoRunsHdr } from "@nodaro/shared/models"
import { VIDEO_DURATION_AUTO, isAutoVideoDuration, isSeedanceDraftCapable } from "@nodaro/shared/model-catalog"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { videoCharacterRefProblem } from "@nodaro/shared/video"
import { kling4InputProblem } from "../lib/kling4-inputs.js"
import { dropHdrFromPluginChildPreHandler, refuseHdrAtUnsupportedResolutionPreHandler, refuseUnlistedNamedFramePreHandler, withVideoHdrAddon } from "../lib/video-hdr-pricing.js"
import { videoMaterialCounts } from "../lib/video-material-counts.js"
import { seatCharacterVideosPreHandler } from "../lib/character-video-seat.js"
import { imageRequiredError } from "../lib/video-image-required.js"
import { composeVideoPromptText, resolveReferenceTokens } from "@nodaro/prompts/assembly"
import { subjectVideoHintModeFor } from "@nodaro/prompts/prompt-builder"
import { connectedReferenceSchema, describedReferenceSchema, referenceCaptionSchema, DESCRIBED_REFERENCE_LIMIT } from "../lib/connected-reference-schema.js"
import { directionSchema } from "../lib/direction-schema.js"
import { userDirectionNotSupported } from "../lib/user-direction.js"
import { characterReferencesSchema } from "../lib/character-reference-schema.js"
import { applyPromptPoliciesToCharacterReferences } from "../lib/character-reference-policy.js"
import { subjectSchema } from "../lib/subject-schema.js"
import { assembleVideoConnectedReferences, defaultVideoModelPreHandler, hasVideoReferenceChannels, REFERENCE_TOKEN_PROBE, referenceImagesAsSent, validateRefVideoDurationPreHandler, validateSeedance2AudioPreHandler, refuseVideoReferencesOverLimitPreHandler, refuseEditSourceVideosPreHandler, refuseGeminiOmniInputsPreHandlerFor, applyAudioSoundtrackPreHandler, drivingAudioPreHandler, pricedReferenceVideoCount, pricedRefVideoDurations, videoRequestRunReferences } from "./generate-video.js"
import { formatZodError } from "../lib/zod-error.js"
import { refineVideoReferenceListsToModel } from "../lib/video-ref-wire-caps.js"
import { videoRunModel } from "../lib/run-model.js"
import { seedance25OutputFormatFor } from "../lib/seedance25-output-format.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"

export const textToVideoBody = z.object({
  /** The client app that sent this request (`GET /v1/jobs?origin=` filters on it). */
  origin: clientOriginSchema.optional(),
  prompt: z.string().min(1).max(PROMPT_HARD_CEILING),
  userPrompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  provider: z.enum(TEXT_TO_VIDEO_PROVIDERS).optional(),
  // Seconds, or VIDEO_DURATION_AUTO (-1): the model picks the length. Only the
  // providers that accept it send it on (`supportsAutoVideoDuration`); pricing
  // reserves the model's longest clip (with measured reference clips: the
  // longest of them rounded up plus a second, `seedance2RefVideoHeldOutputSec`,
  // unless the request declares `reference`) and settles on the delivered one.
  duration: z.union([z.literal(VIDEO_DURATION_AUTO), z.number().int().min(1).max(60)]).optional(),
  mode: z.enum(["pro", "std", "4K"]).optional(),
  sound: z.boolean().optional(),
  negativePrompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  cfgScale: z.number().min(0).max(1).optional(),
  // 2:3 / 3:2: PixVerse V6 Max's text-to-video ratios. UHD / DCI: HappyWan
  // Prime's 4K frames (decided 2026-12-19), 16:9 at any other size.
  aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4", "2:3", "3:2", "21:9", "9:21", "UHD", "DCI", "adaptive", "auto"]).optional(),
  multiShot: z.boolean().optional(),
  shots: shotsSchema.optional(),
  elements: elementsSchema.optional(),
  seed: z.number().int().min(0).max(2147483647).optional(),
  resolution: z.string().optional(),
  // The frame rate, for a model with a frame-rate setting (catalog
  // `frameRates`, LTX 2.5: 24, 25, 48 or 50). Lenient on purpose, as the
  // workflow run is: a number or a numeric string, read once by
  // `resolveVideoRequestNorm` (`videoFrameRateFor`). Any value the model does
  // not offer runs at its default (24) and is disclosed in `adjustments`; every
  // other model ignores the field, as before, and it is not recorded or queued.
  fps: z.union([z.number(), z.string().max(32)]).optional(),
  // Seedance Draft (draft-capable models only, `isSeedanceDraftCapable`): a
  // 480p draft whose same take a `seedance-2-5-hd` Video Upscale finalizes at
  // 1080p. Forces 480p before pricing; any other model ignores it.
  draft: z.boolean().optional(),
  // Seedance 2.5: what the reference media is for — a reference, an edit of the
  // reference video, or its extension. `auto` (or absent) declares nothing.
  // Resolved before pricing (`resolveVideoRequestNorm`); one that does not fit
  // the request is dropped, and any other model ignores it.
  referenceTaskType: z.enum(SEEDANCE_REFERENCE_TASK_TYPES).optional(),
  generateAudio: z.boolean().optional(),
  // Outer bound only (VIDEO_REF_WIRE_MAX); the body's refine holds each list to
  // the model it names, never below the legacy floor of 30 / 10 / 10
  // (`refineVideoReferenceListsToModel`, decided 2026-12-09). Below that the
  // input resolvers keep the model's first ones (or the model refuses).
  referenceImageUrls: z.array(safeUrlSchema).max(VIDEO_REF_WIRE_MAX.images).optional(),
  referenceVideoUrls: z.array(safeUrlSchema).max(VIDEO_REF_WIRE_MAX.videos).optional(),
  referenceAudioUrls: z.array(safeUrlSchema).max(VIDEO_REF_WIRE_MAX.audio).optional(),
  // Identity inputs (parity with /v1/generate-video, same shared schema): a
  // portrait + description per person on models with a dedicated character
  // channel. Model support and the shared input budget are enforced in the
  // handler by `videoCharacterRefProblem`; any other model → 400.
  characterReferences: characterReferencesSchema.optional(),
  // Kling 4.0: keep the reference videos' own sound (KIE `keep_original_sound`).
  // Ignored without a reference video and by every other model.
  keepOriginalSound: z.boolean().optional(),
  // Kling 4.0 (both ids; catalog `hdr`): `hdr` renders HDR (HEVC 10-bit,
  // BT.2020, HLG) at 1080p or 4K, priced as its own add-on line on the output
  // seconds; at 720p it is refused before anything is held. Dropped on every
  // other model (never sent, never billed). Unset = `sdr`.
  dynamicRange: z.enum(VIDEO_DYNAMIC_RANGES).optional(),
  // Kling 4.0: play the first reference audio clip as the result's soundtrack
  // (lib/audio-soundtrack.ts). Unset = on; `false` keeps every clip a voice sample.
  audioSoundtrack: z.boolean().optional(),
  // Structured references (parity with generate-video). When present, the route
  // assembles them server-side via the shared video resolver — auto-attaching
  // unmentioned wired refs to referenceImageUrls, emitting per-ref directives, and
  // expanding {image:N} tokens. Absent → byte-identical to the flat path.
  connectedReferences: z.array(connectedReferenceSchema).max(14).optional(),
  // References the caller NAMED and DESCRIBED but has no media for (parity with
  // /v1/generate-video). No url → no reference budget, no `@image_N` seat; the
  // assembly renders them as prose. Enters server-side assembly on its own.
  describedReferences: z.array(describedReferenceSchema).max(DESCRIBED_REFERENCE_LIMIT).optional(),
  // Captions INDEX-ALIGNED with `referenceVideoUrls` / `referenceAudioUrls`,
  // rendered as `@video_N: <caption>.` / `@audio_N: <caption>.` and bounded by
  // the shipped rail counts. Absent → unchanged.
  referenceVideoCaptions: z.array(referenceCaptionSchema).max(VIDEO_REF_WIRE_MAX.videos).optional(),
  referenceAudioCaptions: z.array(referenceCaptionSchema).max(VIDEO_REF_WIRE_MAX.audio).optional(),
  referenceOrder: z.array(z.string()).max(14).optional(),
  // Structured cinematic direction: catalog IDS, not hint text (parity with
  // /v1/generate-video, same shared schema). Rendered server-side with the
  // platform's verbosity policy; absent → byte-identical to the flat path.
  direction: directionSchema.optional(),
  // Structured SUBJECT ids (parity with /v1/generate-image and
  // /v1/generate-video, same shared schema). Folded ahead of the direction
  // clauses; absent → byte-identical to the flat path.
  subject: subjectSchema.optional(),
  webSearch: z.boolean().optional(),
  nsfwChecker: z.boolean().optional(),
  // VEO 3.x: opt out of KIE's auto-translate-to-English (default true
  // upstream). Set false to keep prompts verbatim. No effect on non-VEO.
  enableTranslation: z.boolean().optional(),
  // A copyright refusal from the provider is retried ONCE with a reworded
  // prompt (absent / true). `false` = the refusal fails the job instead.
  contentPolicyRewrite: z.boolean().optional(),
  // Server-side callers only, and NOT a public field (no SDK, MCP or docs
  // entry): the container Seedance 2.5 returns its video in. Honoured only
  // for a child job (`seedance25OutputFormatFor`); any other request is
  // treated as mp4, the field dropped. Never moves the price.
  outputFormat: z.enum(["mp4", "mov"]).optional(),
  userId: z.string().uuid().optional(),
}).superRefine(refineVideoReferenceListsToModel)

/**
 * Everything /v1/text-to-video prices a request with — registered as the
 * route's preHandlers and run as-is by `POST /v1/quote` (one copy, so a quote
 * is what the run reserves). The duration pre-check runs BEFORE creditGuard so
 * an out-of-bounds reference clip is a 400 with nothing reserved — and its
 * probe is what computeCredits reuses. Shared with /v1/generate-video.
 */
export const textToVideoPricing: RoutePricing = {
  // Reference audio the provider would refuse (format, length) is refused here,
  // before the reservation — the same check /v1/generate-video runs.
  prechecks: [defaultVideoModelPreHandler, kling3ShotsPreHandler, checkKling45, dropHdrFromPluginChildPreHandler, refuseHdrAtUnsupportedResolutionPreHandler, refuseUnlistedNamedFramePreHandler, seatCharacterVideosPreHandler, applyAudioSoundtrackPreHandler, refuseVideoReferencesOverLimitPreHandler, refuseEditSourceVideosPreHandler, refuseGeminiOmniInputsPreHandlerFor("text-to-video"), validateSeedance2AudioPreHandler, validateRefVideoDurationPreHandler, drivingAudioPreHandler],
  modelResolver: (req) => {
    const body = req.body as Record<string, unknown>
    const sel = applyDefaultVideoSelection({ provider: body?.provider as string | undefined, duration: body?.duration as number | string | undefined })
    // The reference videos the provider bills: a character's video subject on
    // Kling 4.0 or Flash is not one (decided 2026-11-14).
    const hasVideoRef = pricedReferenceVideoCount(sel.provider, body ?? {}) > 0
    // Placement rule: the CHECK identifier, `computeCredits` and the
    // reservation must all be computed from the SAME normalized values.
    // Stash them so the two later sites cannot re-derive them differently.
    // The reference clips' lengths are the pre-check's measurement, taken
    // before this resolver runs; the handler reads the same one.
    const norm = resolveVideoRequestNorm({
      provider: sel.provider,
      aspectRatio: body?.aspectRatio as string | undefined,
      resolution: body?.resolution as string | undefined,
      duration: sel.duration,
      draft: body?.draft === true,
      referenceTaskType: body?.referenceTaskType,
      referenceMedia: videoRequestReferenceMedia(body ?? {}, req.refVideoDurationsSec),
      fps: body?.fps,
      // A ratio its model renders only from a picture (Seedance 2.6's
      // "adaptive", decided 2026-12-21): a run with none sends the one it renders.
      pictured: videoRequestSendsPicture(body ?? {}),
    })
    req.videoNorm = norm
    // Judged on free credits with what it sends as references: a reference run that its model renders at one length is judged on that length,
    // and a Gemini Omni edit on the stretch of its clip that it edits (this lane sends no trim).
    const editedSec = geminiOmniEditedSec({ provider: sel.provider, clipsSec: req.refVideoDurationsSec })
    req.freeVideoRequest = {
      provider: sel.provider, duration: editedSec ?? norm.duration ?? sel.duration, resolution: norm.resolution ?? null, videoSize: (body?.videoSize as string | undefined) ?? null,
      referenceRun: videoRequestRunReferences(body ?? {}, sel.provider, "text-to-video"),
    }
    // Audio-to-video: the row of the measured clip (drivingAudioPreHandler), judged on free credits as such.
    if (req.drivingAudio) {
      req.freeVideoRequest = drivingAudioFreeVideoRequest(sel.provider, req.drivingAudio)
      return req.drivingAudio.creditId
    }
    return buildVideoCreditModelIdentifier(
      sel.provider,
      norm.duration ?? sel.duration,
      // The request's both audio fields, read as the provider runner reads them (videoAudioIntent).
      { sound: body?.sound as boolean | undefined, generateAudio: body?.generateAudio as boolean | undefined },
      "text-to-video",
      body?.mode as string | undefined,
      norm.resolution,
      hasVideoRef,
    )
  },
  opts: {
    routedVideoInput: (body, req) => {
      const parsed = textToVideoBody.safeParse(body)
      return parsed.success ? { input: parsed.data, jobType: "text-to-video" } : null
    },
    runModel: videoRunModel,
    // The HDR add-on (Kling 4.0) is its own line on top of whatever base this
    // prices (`withVideoHdrAddon`).
    computeCredits: withVideoHdrAddon(async (rawBody, req) => {
      // The body as the run sends it: a declared reference task type's ratio
      // and length replace the requested ones, and a request that names no
      // model names the default one at its paired length, as the CHECK
      // identifier and the handler resolve it. So every read below prices the
      // run that is sent.
      const sent = videoRequestAsRun(rawBody as Record<string, unknown>, req.videoNorm)
      const b: Record<string, unknown> = { ...sent, ...applyDefaultVideoSelection({ provider: sent?.provider as string | undefined, duration: sent?.duration as number | string | undefined }) }
      // Audio-to-video: the row of the measured clip, as the identifier names it.
      if (req.drivingAudio) {
        const { getModelCreditBaseCost } = await import("../ee/billing/credits.js")
        return (await getModelCreditBaseCost(req.drivingAudio.creditId)).creditCost
      }
      const hasVideoRef = pricedReferenceVideoCount(b?.provider as string | undefined, b ?? {}) > 0
      // R14: read the resolution the CHECK identifier was built from, never
      // the raw body — normalizing in the preHandler but not here would make
      // the reserved AMOUNT disagree with the checked IDENTIFIER, which is
      // the exact drift this normalizer exists to remove.
      const normResolution = req.videoNorm?.resolution ?? (b.resolution as string | undefined)
      // Seedance 2 reference-video runs bill unit×(input+output): ffprobe the
      // connected reference videos and reserve the FULL scaled base up front
      // (commit_credits only refunds — never up-charges). Core may not
      // statically import ee/, so the helpers are loaded dynamically (the
      // allowed escape hatch — same pattern the credit-guard shim uses).
      if (billsReferenceVideoSeconds(b?.provider as string | undefined) && hasVideoRef) {
        const { seedance2RefVideoBaseCreditsFromDurations, pricedWithStoredRows } =
          await import("../ee/billing/seedance2-ref-video-credits.js")
        const priceArgs = {
          provider: b.provider as string,
          resolution: normResolution ?? "720p",
          // The seconds this run RENDERS when the caller omitted a duration
          // — the provider's own default, the same source the credit
          // identifier's tier reads (#1397).
          outputDurationSec: pricedOutputDurationSec(b.provider as string, b.duration as number | string | undefined),
        }
        // Probe once, use twice: when validateRefVideoDurationPreHandler
        // already ffprobed this request (it runs first, for every provider
        // with a declared duration limit), price from ITS durations rather
        // than paying for a second uncached probe per clip. Identical
        // arithmetic — the same worst-case rule applies to a NaN entry —
        // so the CHECK and the DEBIT read the same probed set.
        // A provider without a declared bound was not pre-probed: probe here
        // and STASH it the same way, so the handler carries the probe onto
        // the job for the settlement (which prices the input from it).
        const sentDurationsSec =
          req.refVideoDurationsSec ??
          (await probeRefVideoDurations({ provider: priceArgs.provider, referenceVideoUrls: b.referenceVideoUrls as unknown[] }))
        req.refVideoDurationsSec = sentDurationsSec
        // Priced on the clips the provider bills as reference video: on Kling
        // 4.0 or Flash a character's video subject is not one (decided 2026-11-14).
        const durationsSec = await pricedRefVideoDurations(priceArgs.provider, b, sentDurationsSec)
        await noteRefVideoPricing(req, { ...priceArgs, rawDuration: b.duration, referenceTaskType: req.videoNorm?.referenceTaskType, durationsSec: videoRefBilledDurations(priceArgs.provider, durationsSec, undefined), settlesToActual: true })
        // A model priced on its own ladder (Wan 3.0) reads the admin's rows.
        return pricedWithStoredRows((rowBase) => seedance2RefVideoBaseCreditsFromDurations({
          ...priceArgs,
          requestedDuration: b.duration,
          // The RESOLVED declaration (the body's own field is only a request):
          // a declared `reference` with an automatic length holds the worst case.
          referenceTaskType: req.videoNorm?.referenceTaskType,
          durationsSec,
          rowBase,
        }))
      }
      // MiniMax Hailuo 3: unit×(input+output) for ref-video runs + a
      // surcharge for input images beyond the first 5, counted on the list
      // the handler sends (`referenceImagesAsSent`; t2v has no frames).
      // The `direction` fold is not applied here and does not need to be:
      // it is text-only, and the billed quantity is the reference count.
      // See the same note in generate-video.ts for the guard that closes
      // the one shape which could couple prompt text to that count.
      if (isMinimaxH3Provider(b?.provider as string | undefined)) {
        const { minimaxH3BaseCreditsFromUrls, minimaxH3BaseCreditsFromDurations, minimaxH3BillableRefImageCount, MINIMAX_H3_FREE_INPUT_IMAGES } =
          await import("../ee/billing/minimax-h3-credits.js")
        const refVideos = Array.isArray(b.referenceVideoUrls) ? (b.referenceVideoUrls as unknown[]) : []
        const refImageCount = minimaxH3BillableRefImageCount({
          referenceImageUrls: referenceImagesAsSent(b, hasVideoReferenceChannels(b)),
          referenceVideoUrls: refVideos,
          referenceAudioUrls: Array.isArray(b.referenceAudioUrls) ? (b.referenceAudioUrls as unknown[]) : undefined,
        })
        noteExtraReferenceImages(req, { count: refImageCount, free: MINIMAX_H3_FREE_INPUT_IMAGES })
        if (hasVideoRef || refImageCount > MINIMAX_H3_FREE_INPUT_IMAGES) {
          if (hasVideoRef && req.refVideoDurationsSec) {
            await noteRefVideoPricing(req, {
              provider: b.provider as string,
              resolution: normResolution ?? "",
              outputDurationSec: pricedOutputDurationSec(b.provider as string, b.duration as number | string | undefined),
              rawDuration: b.duration,
              referenceTaskType: req.videoNorm?.referenceTaskType,
              durationsSec: req.refVideoDurationsSec,
              settlesToActual: false,
            })
          }
          const h3PriceArgs = {
            outputDurationSec: pricedOutputDurationSec(b.provider as string, b.duration as number | string | undefined),
            referenceImageCount: refImageCount,
            resolution: normResolution,
          }
          // Probe once, use twice (R15) — same contract as the seedance
          // branch above: validateRefVideoDurationPreHandler already
          // ffprobed this request (minimax-h3 has a declared bound), so the
          // DEBIT prices from the very array the CHECK read, NaN included.
          const stashed = req.refVideoDurationsSec
          if (stashed) {
            return minimaxH3BaseCreditsFromDurations({ ...h3PriceArgs, durationsSec: stashed })
          }
          return minimaxH3BaseCreditsFromUrls({ ...h3PriceArgs, referenceVideoUrls: refVideos })
        }
        // No ref videos and ≤5 images → the seeded duration composite prices it.
      }
      // Non-ref / other providers: the normal base for the resolved identifier
      // (matches how generate-video computes its non-addon base).
      const bSel = applyDefaultVideoSelection({ provider: b?.provider as string | undefined, duration: b?.duration as number | string | undefined })
      const modelId = buildVideoCreditModelIdentifier(
        bSel.provider,
        req.videoNorm?.duration ?? bSel.duration,
        { sound: b?.sound as boolean | undefined, generateAudio: b?.generateAudio as boolean | undefined },
        "text-to-video",
        b?.mode as string | undefined,
        normResolution,
        hasVideoRef,
      )
      // A model whose clips are not billed (Muse Video 2.0) settles an Auto run with clips wired too.
      if (autoDurationRunSettles(bSel.provider) && (!hasVideoRef || !billsReferenceVideoSeconds(bSel.provider)) && isAutoVideoDuration(req.videoNorm?.duration ?? bSel.duration)) {
        noteAutoDurationSettles(req)
      }
      const { getModelCreditBaseCost } = await import("../ee/billing/credits.js")
      const { creditCost } = await getModelCreditBaseCost(modelId)
      return creditCost
    }),
  },
}

export async function textToVideoRoutes(app: FastifyInstance) {
  app.post("/v1/text-to-video", {
    // A retired video model named in `provider` is told on every answer that starts or replays
    // its job, as a correction of `provider` in `adjustments` (the request rewrite's answer net).
    config: { slowRoute: true, retiredModelNotice: true },
    preHandler: [...textToVideoPricing.prechecks, creditGuard(textToVideoPricing.modelResolver, textToVideoPricing.opts)],
  }, handleTextToVideoRequest)
}

/**
 * The /v1/text-to-video handler, after its pricing preHandlers ran. Exported
 * because /v1/video-to-video hands a Seedance edit to it (the one Seedance
 * reference-video lane), after running this route's pricing on the edit body.
 */
export async function handleTextToVideoRequest(req: FastifyRequest, reply: FastifyReply) {
  // Image inputs on their original files, never a CDN display rendition (lib/cdn-original-url.ts).
  const parsed = textToVideoBody.safeParse(withOriginalVideoImageUrls(req.body))
  if (!parsed.success) {
    return reply.status(400).send({
      error: { code: "validation_error", ...formatZodError(parsed.error) },
    })
  }
  // A palette / moodboard direction is generate-image's: refused, not folded into nothing.
  const userDirectionRefused = userDirectionNotSupported(parsed.data.direction)
  if (userDirectionRefused) return reply.status(400).send(userDirectionRefused)

  const { provider: rawProvider, duration: rawDuration, mode, sound, negativePrompt, cfgScale, aspectRatio, multiShot, shots, elements, seed, resolution, generateAudio, referenceVideoUrls, referenceAudioUrls, webSearch, nsfwChecker, enableTranslation, contentPolicyRewrite, draft: rawDraft, keepOriginalSound } = parsed.data
  // Platform default when the request omits provider/duration (shared with
  // generate-video and the DAG payload builder).
  const { provider, duration } = applyDefaultVideoSelection({ provider: rawProvider, duration: rawDuration })
  // The requested container leaves `parsed.data` here, so `input_data` never
  // records a request that was not honoured; the honoured one is added back
  // below by name (absent on the mp4 path, which stays byte-identical).
  const outputFormat = seedance25OutputFormatFor(req, provider, parsed.data.outputFormat)
  delete parsed.data.outputFormat
  // The requested reference task type leaves `parsed.data` too: the job records
  // and queues the RESOLVED one by name below, and nothing when none is declared.
  const requestedTaskType = parsed.data.referenceTaskType
  delete parsed.data.referenceTaskType
  // Recomputed rather than read off `req` so the handler is correct even when
  // credits are disabled (community edition never runs the guard). Pure, so it
  // agrees with the preHandler by construction: the same reference media, read
  // from the reference arrays as sent (before the assembly below) and the
  // pre-check's measurement.
  const normalized = resolveVideoRequestNorm({
    provider, aspectRatio, resolution, duration, draft: rawDraft,
    referenceTaskType: requestedTaskType,
    referenceMedia: videoRequestReferenceMedia(parsed.data, req.refVideoDurationsSec),
    fps: parsed.data.fps,
    pictured: videoRequestSendsPicture(parsed.data),
  })
  // The frame rate leaves `parsed.data`: the job records and queues the
  // RESOLVED one by name below, and nothing for a model without the setting.
  delete parsed.data.fps
  const referenceTaskType = normalized.referenceTaskType
  // Recorded only where it means something: the finalize gate reads
  // `input_data.draft === true` off this job.
  const draft = rawDraft === true && isSeedanceDraftCapable(provider) ? true : undefined
  const normAspectRatio = normalized.aspectRatio
  // Audio-to-video: the measured clip's run (drivingAudioPreHandler) — its resolution, its length sent.
  const drivingAudio = req.drivingAudio
  const normResolution = drivingAudio ? drivingAudio.resolution : normalized.resolution
  const normDuration = drivingAudio ? drivingAudio.sentSec : normalized.duration ?? duration
  // An audio-to-video run reads neither the body's length nor its ratio, so a move of either is not reported.
  const reportedAdjustments = adjustmentsForRun(normalized.adjustments, drivingAudio)
  if (reportedAdjustments.length > 0) {
    req.log.warn({ provider, adjustments: reportedAdjustments }, "[text-to-video] snapped catalog-governed params")
  }
  // `prompt` + `referenceImageUrls` are reassigned by the connectedReferences
  // assembly below (when present), so they're `let`, not part of the const destructure.
  let prompt = parsed.data.prompt
  let referenceImageUrls = parsed.data.referenceImageUrls
  const userId = req.userId

  if (!userId) {
    return reply.status(401).send({
      error: { code: "unauthorized", message: "Authentication required" },
    })
  }

  // Image-to-video-only models (e.g. Grok Imagine Video 1.5) are surfaced in the
  // T2V provider set for unified-node visibility, but KIE requires an input image.
  // Fail fast with a clear message instead of letting the prompt-only request
  // reach the provider. The creditGuard preHandler only checks balance — no
  // reservation happens until reserveCreditsForJob below, so returning here is clean.
  if (videoProviderRequiresImage(provider)) {
    return reply.status(400).send(imageRequiredError(provider, "text-to-video", {
      referenceImages: (parsed.data.referenceImageUrls?.length ?? 0) > 0 || (parsed.data.connectedReferences?.length ?? 0) > 0,
    }))
  }

  // Subject + cinematic direction fold — catalog IDS → prompt text,
  // server-side. Same shape and same fold SITE as generate-video: before the
  // reference assembly below, because the resolver frames the body. Neither
  // channel → `composeVideoPromptText` returns `prompt` verbatim, so the flat
  // path is byte-identical. (`prompt` is required on this route, so the composer's
  // absent-prompt branch is dead here — the identical shape is deliberate so
  // the two routes read the same.)
  // The clamp's EFFECTIVE ceiling, not the raw cap: a non-native negative
  // prompt is folded in as a "\nAvoid: …" suffix whose room the clamp reserves
  // FIRST, so budgeting on the cap would shed too little on exactly the runs
  // that get truncated. Same helper as generate-video, one mirror.
  const promptCeiling = effectiveVideoPromptCeiling(provider, negativePrompt, { referenceImages: videoRequestReferencePictureCount(parsed.data) })

  // The framing the cap is measured through — identical to generate-video's,
  // and gated the same way as the assembly below. The resolver runs AFTER the
  // fold and APPENDS binding text, so it must be inside the shed's budget
  // while staying un-sheddable. Pure: safe to call once per shed iteration.
  const framesReferences = hasVideoReferenceChannels(parsed.data)
  const frameWithReferences = (body: string | undefined): string | undefined =>
    framesReferences
      ? assembleVideoConnectedReferences({
        prompt: body,
        provider,
        connectedReferences: parsed.data.connectedReferences ?? [],
        describedReferences: parsed.data.describedReferences,
        baseReferenceImageUrls: parsed.data.referenceImageUrls,
        referenceOrder: parsed.data.referenceOrder,
        referenceVideoCount: parsed.data.referenceVideoUrls?.length ?? 0,
        referenceAudioCount: parsed.data.referenceAudioUrls?.length ?? 0,
        referenceVideoCaptions: parsed.data.referenceVideoCaptions,
        referenceAudioCaptions: parsed.data.referenceAudioCaptions,
      }).prompt
      : body

  if (parsed.data.direction || parsed.data.subject) {
    // TRUNCATION ORDERING: over the cap the composer shortens motion to its
    // bare term, then the subject, then drops whole clauses from the end of the
    // text (look clauses before motion, the subject last) rather than the
    // order-blind clamp cutting whatever happens to be last. Under-cap runs
    // are byte-identical to the capless fold. Both catalog channels ride the
    // one sheddable list, which is why a subject-only fold needs no second budget.
    const composed = composeVideoPromptText(prompt, parsed.data.direction, undefined, {
      ...(parsed.data.subject !== undefined ? { subject: parsed.data.subject } : {}),
      // No start frame on this lane: the prompt is the only carrier of who the
      // subject is, so the subject folds at full verbosity.
      subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: false }),
      cap: promptCeiling,
      frame: frameWithReferences,
    })
    if (composed !== undefined && composed !== prompt) {
      // `input_data.userPrompt` records the SOURCE, never the render.
      parsed.data.userPrompt ??= prompt
      prompt = composed
      parsed.data.prompt = prompt
    }
  }

  // Structured references (parity with generate-video / generate-image): assemble
  // connectedReferences server-side via the SAME shared resolver the canvas +
  // orchestrator use, so an MCP/SDK t2v run binds inline {image:N} references
  // identically. Absent → flat path untouched. Provider-gated by the cap map.
  if (hasVideoReferenceChannels(parsed.data)) {
    const assembled = assembleVideoConnectedReferences({
      prompt,
      provider,
      connectedReferences: parsed.data.connectedReferences ?? [],
      describedReferences: parsed.data.describedReferences,
      referenceVideoCaptions: parsed.data.referenceVideoCaptions,
      referenceAudioCaptions: parsed.data.referenceAudioCaptions,
      baseReferenceImageUrls: referenceImageUrls,
      referenceOrder: parsed.data.referenceOrder,
      referenceVideoCount: referenceVideoUrls?.length ?? 0,
      referenceAudioCount: referenceAudioUrls?.length ?? 0,
    })
    prompt = assembled.prompt ?? prompt
    referenceImageUrls = assembled.referenceImageUrls
    // Mirror into parsed.data so buildJobInputData records what the worker gets.
    parsed.data.prompt = prompt
    parsed.data.referenceImageUrls = referenceImageUrls
  } else if (REFERENCE_TOKEN_PROBE.test(prompt)) {
    // Flat path (URL arrays only — the MCP `generate_video` verb, SDK callers):
    // an editor token still has to reach the model as its wire form. A preset's
    // pre text carries one ("edit {video:1} as follows:"), and the raw
    // `{video:1}` means nothing to the provider. Same resolver, counted against
    // the flat arrays; an out-of-range token degrades to its label or nothing.
    // Gated on a token being present so an ordinary prompt is never re-spaced.
    prompt = resolveReferenceTokens(prompt, {
      image: referenceImageUrls?.length ?? 0,
      video: referenceVideoUrls?.length ?? 0,
      audio: referenceAudioUrls?.length ?? 0,
    }) ?? ""
    parsed.data.prompt = prompt
  }

  // Character references — support, budget (assembled image count) and the
  // shared rule, identical to /v1/generate-video. This lane has no start frame.
  // A character whose portrait the editor also seated in the reference images
  // counts ONCE on a one-budget model, through the same function
  // /v1/generate-video reads (lib/video-material-counts.ts).
  const materialCounts = videoMaterialCounts({ provider, characterReferences: parsed.data.characterReferences, referenceImageUrls, referenceVideoUrls })
  const characterProblem = videoCharacterRefProblem({
    provider,
    characterReferences: parsed.data.characterReferences,
    imageCount: materialCounts.imageCountForCharacterRule,
    videoCount: materialCounts.videoCountForCharacterRule,
    hasStartFrame: false,
    audioCount: referenceAudioUrls?.length ?? 0,
  })
  if (characterProblem) {
    return reply.status(400).send({ error: { code: characterProblem.code, message: characterProblem.message } })
  }
  // Kling 4.0's frame cap (Keyframes: in-between frames ride referenceImageUrls)
  // and 15-material budget — before the reservation, not a KIE 422 after it.
  const kling4Problem = kling4InputProblem({
    provider,
    durationSec: typeof normDuration === "number" ? normDuration : undefined,
    hasStartFrame: false,
    hasEndFrame: false,
    referenceImageCount: referenceImageUrls?.length ?? 0,
    // A video subject's clip seat is the subject, not one more video.
    referenceVideoCount: materialCounts.videoCountForCharacterRule,
    referenceAudioCount: referenceAudioUrls?.length ?? 0,
    characterCount: materialCounts.unseatedCharacters,
  })
  if (kling4Problem) {
    return reply.status(400).send({ error: kling4Problem })
  }
  // The description is subject text the prompt policies never see (it does not
  // join `prompt`): police it here and mirror into parsed.data so the queued
  // payload and the recorded input_data carry the policed text.
  const characterReferences = applyPromptPoliciesToCharacterReferences(parsed.data.characterReferences)
  if (characterReferences) parsed.data.characterReferences = characterReferences

  // Truncation warning on the ASSEMBLED prompt — the string the shed budgeted
  // for and the one the clamp will cut. Reaching here means the overflow was
  // UNSHEDABLE (prose or bindings alone clear the ceiling). Mirrors
  // generate-video, including the fold gate — EITHER catalog channel, since a
  // subject-only fold renders text the platform is equally responsible for.
  if ((parsed.data.direction || parsed.data.subject) && prompt.length > promptCeiling) {
    req.log.warn(
      { provider, promptLength: prompt.length, promptCeiling },
      "[text-to-video] assembled prompt exceeds the provider ceiling after shedding every hint; the tail will be clamped",
    )
  }

  // B4b: apply any registered video PromptPolicy at the server-authoritative
  // final prompt (structured assembly + flat path). Mirror into parsed.data so
  // buildJobInputData records what the worker receives. Inert by default.
  prompt = applyPromptPolicies({ prompt, negativePrompt: "", kind: "video" }).prompt
  parsed.data.prompt = prompt

  // Kling 4.5 Preview's reference request needs a prompt: asked again on the
  // settled prompt and picture list (a blank prompt beside a field the prompt
  // is written from passes the prechecks), before the reservation.
  const kling45PromptProblem = kling45Problem(provider, parsed.data, { referencePictures: referenceImageUrls?.length ?? 0, prompt: prompt ?? "" })
  if (kling45PromptProblem) {
    return reply.status(400).send({ error: { code: "validation_error", message: kling45PromptProblem } })
  }

  // Determine model identifier for credit check (supports variable pricing by duration/audio/resolution/video-ref)
  const modelIdentifier = drivingAudio ? drivingAudio.creditId : buildVideoCreditModelIdentifier(
    provider ?? "minimax",
    normDuration,
    { sound, generateAudio },
    "text-to-video",
    mode,
    normResolution,
    pricedReferenceVideoCount(provider, parsed.data) > 0,
  )

  const mcpClient = extractMcpClient(req.body)
  // job_type powers the reconcile cron's correct finalization path —
  // see lib/reconcile/replicate.ts (defaults to "generate-image" when
  // null, which mis-uploads videos as images).
  //
  // Race-proof INSERT via DB UNIQUE constraint on (user_id,
  // idempotency_key). See generate-image.ts for full rationale.
  let insertResult: { row: { id: string }; created: boolean }
  try {
    insertResult = await insertJobIdempotent<{ id: string }>(
      req,
      {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        user_id: userId,
        job_type: "text-to-video",
        status: "pending",
        // R26: the normalized values are passed in rather than written back
        // onto `parsed.data` — the handler destructured above, so a mutation
        // would be invisible to every reader AND against the no-mutation rule.
        input_data: buildJobInputData(
          {
            ...parsed.data,
            // The RESOLVED provider, not the raw (optional) one: the reconcile
            // cron settles a worst-case reservation from `input_data` alone,
            // and a provider-less request runs on the platform default — a
            // Seedance model, so exactly the runs that need the settlement.
            provider,
            resolvedModel: provider,
            aspectRatio: normAspectRatio,
            resolution: normResolution,
            duration: normDuration,
            draft,
            ...(normalized.fps !== undefined ? { fps: normalized.fps } : {}),
            // Audio-to-video: the clip's measured length and the seconds it is priced on.
            ...(drivingAudio ? { audioToVideo: true, drivingAudioSec: drivingAudio.audioSec, drivingAudioBilledSec: drivingAudio.billedSec } : {}),
            // Only when declared, so `auto` records exactly what no field does.
            ...(referenceTaskType ? { referenceTaskType } : {}),
            // Only on an HDR run (the settlement and the reconcile price its add-on from it); SDR records none.
            dynamicRange: videoRunsHdr(provider, parsed.data.dynamicRange) ? "hdr" : undefined,
            // The pre-check's ffprobe of the reference clips — the
            // settlement prices from the same numbers the reservation did.
            ...(req.refVideoDurationsSec ? { refVideoDurationsSec: req.refVideoDurationsSec } : {}),
            // Only when honoured, so a reader can tell the child asked for mov.
            ...(outputFormat ? { outputFormat } : {}),
          },
          "text-to-video",
        ),
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      },
      req.idempotencyKey,
    )
  } catch (err) {
    return sendInternalError(reply, req, err, "Failed to create video generation job")
  }
  const job = insertResult.row

  if (!insertResult.created) {
    reply.header("X-Dedup-Hit", "1")
    return reply.code(200).send({ jobId: job.id, deduped: true })
  }

  // Reserve credits
  const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
  if (reply.sent) return
  const usageLogId = reservation?.usageLogId

  await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("text-to-video", {
    jobId: job.id,
    prompt,
    provider,
    duration: normDuration,
    mode,
    sound,
    negativePrompt,
    cfgScale,
    aspectRatio: normAspectRatio,
    multiShot,
    shots,
    elements,
    seed,
    resolution: normResolution,
    ...(normalized.fps !== undefined ? { fps: normalized.fps } : {}),
    // Audio-to-video: the runner takes the audio endpoint, sending `duration` (the measured length).
    ...(drivingAudio ? { audioToVideo: true } : {}),
    draft,
    ...(referenceTaskType ? { referenceTaskType } : {}),
    generateAudio,
    referenceImageUrls,
    referenceVideoUrls,
    referenceAudioUrls,
    characterReferences,
    keepOriginalSound,
    ...(videoRunsHdr(provider, parsed.data.dynamicRange) ? { dynamicRange: "hdr" } : {}),
    refVideoDurationsSec: req.refVideoDurationsSec,
    webSearch,
    nsfwChecker,
    enableTranslation,
    contentPolicyRewrite,
    ...(outputFormat ? { outputFormat } : {}),
    usageLogId,
  }))
  if (reply.sent) return

  // Disclose any lever the caller asked for and did not get. The route has no
  // pre-existing `warnings` vocabulary (unlike generate-video), so the
  // structured adjustments are the disclosure.
  return reportedAdjustments.length > 0
    ? { jobId: job.id, adjustments: reportedAdjustments }
    : { jobId: job.id }
}
