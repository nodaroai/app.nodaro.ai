import { checkKling45, kling45Problem } from "../lib/kling45-inputs.js"
import { kling3ShotsPreHandler } from "../lib/kling3-shots.js"
import { pixverseFusionProblem } from "../lib/pixverse-fusion.js"
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify"
import { z } from "zod"
import { clientOriginSchema } from "../lib/client-origin-schema.js"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { withOriginalVideoImageUrls } from "../lib/cdn-original-url.js"
import { loopTrimAddonCreditsFor, loopTrimOf } from "../lib/loop-trim-addon.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { shotsSchema, elementsSchema } from "../lib/video-schemas.js"
import { appendToVideoPrompt, effectiveVideoPromptCeiling } from "../lib/video-prompt-ceiling.js"
import { creditGuard, reserveCreditsForJob, type RoutePricing } from "../middleware/credit-guard.js"
import { geminiOmniEditedSec, geminiOmniTrimProblem, videoRefBilledDurations } from "../lib/gemini-omni-12-source.js"
import { geminiOmniInputProblem } from "../lib/gemini-omni-inputs.js"
import { noteAddon, noteAutoDurationSettles, noteExtraReferenceImages, noteRefVideoPricing } from "../lib/video-price-notes.js"
import { autoDurationRunSettles } from "../lib/seedance2-ref-video-settle.js"
import { noteExpectedBase, noteWarning } from "../lib/price-notes.js"
import { resolveVideoRequestNorm, videoRequestAsRun, videoRequestReferenceMedia, videoRequestReferencePictureCount, videoRequestSendsPicture } from "../lib/video-request-norm.js"
import { probeMediaDuration } from "../providers/video/ffmpeg-utils.js"
import { pricedRefVideoInput, probeAndCheckRefVideoDurations, probeRefVideoDurations } from "../lib/ref-video-probe.js"
import { probeAndCheckRefAudio } from "../lib/ref-audio-probe.js"
import { adjustmentsForRun, drivingAudioFreeVideoRequest, drivingAudioRefusalStatus, measureDrivingAudio } from "../lib/driving-audio-measure.js"
import { isDrivingAudioRun } from "@nodaro/shared/credits"
import { viduQ4InputProblem } from "../lib/vidu-q4-inputs.js"
import { kling4InputProblem } from "../lib/kling4-inputs.js"
import { seatCharacterVideosPreHandler } from "../lib/character-video-seat.js"
import { dropHdrFromPluginChildPreHandler, refuseHdrAtUnsupportedResolutionPreHandler, refuseUnlistedNamedFramePreHandler, withVideoHdrAddon } from "../lib/video-hdr-pricing.js"
import { videoMaterialCounts } from "../lib/video-material-counts.js"
import { applyAudioSoundtrack } from "../lib/audio-soundtrack.js"
import { getModelCreditBaseCost } from "../ee/billing/credits.js"
import { spokenLineDirective, voicedAddonBaseCredits, voicedEndFrameLeftOut, voicedRequestAsRun, voicesTheVoicedVideoSends, type VoicedEndFrameLeftOut } from "../lib/voiced-dialogue-lines.js"
import { extractWorkflowId, extractNodeId, extractForcePrivate } from "../lib/request-helpers.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { imageLaneGenerationType } from "../lib/veo-generation-type.js"
import { insertJobIdempotent } from "../lib/insert-job.js"
import { voicedDialogueProvider } from "../lib/voiced-dialogue-model.js"
import { judgeVoicesUnderLock } from "../lib/voice-lock.js"
import { voiceNotAvailableBody } from "../lib/voice-policy.js"
import { trustedPluginParentJobId } from "../lib/job-submission-context.js"
import { sendInternalError } from "../lib/http-errors.js"
import { applyPromptPolicies } from "../lib/prompt-policy.js"
import { canonicalVideoProvider, pricesFramesWithReferencesApart, requestSendsFramesWithReferences, videoReferenceRunDurationSec, videoReferencesOverLimitProblem, videoRunReferenceInputsOf, type VideoRunReferenceInputs, editSourceProblem, editResolutionProblem, type VideoReferenceCounts, VIDEO_GEN_PROVIDERS, SEEDANCE_2_REF_LIMITS, VIDEO_REF_WIRE_MAX, SEEDANCE_REFERENCE_TASK_TYPES, PROMPT_HARD_CEILING, videoSourceTrimMaxSec, billsReferenceVideoSeconds, pricedOutputDurationSec, isGeminiOmniProvider, isMinimaxH3Provider, seedance2AudioLimitSec, findSeedance2AudioOverLimit, videoModelCanSpeakDialogue, getVideoAudioCapability, TTS_PROVIDERS, applyDefaultVideoSelection, VIDEO_REF_LIMITS_BY_PROVIDER, videoProviderRequiresImage, videoProviderFoldsLoneEndFrame, videoProviderTakesLoneEndFrame, videoProviderRefsReplaceStartFrame, videoStartFrameOnlyProblem, videoProviderRefModeFrameSeats, resolveVideoProviderForMode, VIDEO_DYNAMIC_RANGES, videoRunsHdr } from "@nodaro/shared/models"
import { VIDEO_DURATION_AUTO, isAutoVideoDuration, isSeedanceDraftCapable, hasFeature, ttsNamedVoices } from "@nodaro/shared/model-catalog"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { videoCharacterRefProblem, FRAME_FITS, FRAME_DELIVERIES } from "@nodaro/shared/video"
import type { ConnectedReference, DescribedReference } from "@nodaro/shared/types"
import { imageRequiredError } from "../lib/video-image-required.js"
import { resolveVideoReferenceCore, resolveReferenceTokens, resolveRefIdTokens, composeVideoPromptText, type VideoExtraRef, type CharacterMeta } from "@nodaro/prompts/assembly"
import { appendReferenceLines, renderDescribedReferenceLines, renderReferenceCaptionLines, subjectVideoHintModeFor } from "@nodaro/prompts/prompt-builder"
import { namedMentionsToRefIdTokens } from "../lib/named-reference-mentions.js"
import { connectedReferenceSchema, describedReferenceSchema, referenceCaptionSchema, DESCRIBED_REFERENCE_LIMIT } from "../lib/connected-reference-schema.js"
import { directionSchema } from "../lib/direction-schema.js"
import { userDirectionNotSupported } from "../lib/user-direction.js"
import { characterReferencesSchema } from "../lib/character-reference-schema.js"
import { applyPromptPoliciesToCharacterReferences } from "../lib/character-reference-policy.js"
import { subjectSchema } from "../lib/subject-schema.js"
import { formatZodError } from "../lib/zod-error.js"
import { refineVideoReferenceListsToModel } from "../lib/video-ref-wire-caps.js"
import { backendHybridRoles } from "../lib/reference-format.js"
import { generateVideoChildFields, seedance25OutputFormatFor } from "../lib/seedance25-output-format.js"
import { CONTENT_RESTRICTED_MESSAGE, restrictedInputKey } from "../lib/content-restriction-gate.js"
import { jobBlockedBody } from "../lib/job-policy.js"
import { videoRunModel } from "../lib/run-model.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"
import { DEFER_SETTLEMENT_INPUT_KEY, deferSettlementHonoured, storedDeferSettlement } from "../lib/deferred-child-request.js"

// Character-voice orchestration (voiced-video). All optional + additive: absent
// => today's behaviour. A "voiced" request ALSO requires a dialogue-capable
// provider (videoModelCanSpeakDialogue) — enforced in the route handler.
const characterVoiceSpecSchema = z.object({
  // Alphanumeric (+ space / _ / -): a premade name ("Rachel"), an ElevenLabs
  // voice-library/custom id, or a saved-voice slug. Bounded + character-guarded
  // because voiceId flows into provider URL paths (/v1/text-to-speech/{voiceId}).
  voiceId: z.string().min(1).max(64).regex(/^[A-Za-z0-9 _-]+$/, "voiceId must be alphanumeric (letters, digits, space, _ or -)"),
  voiceType: z.enum(["premade", "library", "custom"]).optional(),
  ttsProvider: z.enum(TTS_PROVIDERS).optional(),
  speaker: z.string().min(1).max(80).optional(),
}).refine((v) => !v.ttsProvider || !ttsNamedVoices(v.ttsProvider), {
  // A model that speaks only its own named voices (Gemini) is not offered for a voiced video: its track
  // renders the cast's voices on the ElevenLabs models. Refused rather than swapped, so a caller is told.
  path: ["ttsProvider"],
  message: "ttsProvider must be an ElevenLabs speech model: the Gemini models are not offered for voiced video",
})
const dialogueLineSchema = z.object({
  speaker: z.string().min(1).max(80),
  line: z.string().min(1).max(500),
})

const generateVideoPublicFields = z.object({
  /** The client app that sent this request (`GET /v1/jobs?origin=` filters on it). */
  origin: clientOriginSchema.optional(),
  imageUrl: safeUrlSchema.optional(),  // Optional in VEO REFERENCE_2_VIDEO mode
  endFrameUrl: safeUrlSchema.optional(),
  last_frame_image: safeUrlSchema.optional(),  // LTX image_to_video end-frame URL (snake_case)
  audioUrl: safeUrlSchema.optional(),
  prompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  userPrompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  provider: z.enum(VIDEO_GEN_PROVIDERS).optional(),
  generateAudio: z.boolean().optional(),
  // Seconds, or VIDEO_DURATION_AUTO (-1): the model picks the length. Only the
  // providers that accept it send it on (`supportsAutoVideoDuration`); pricing
  // reserves the model's longest clip (with measured reference clips: the
  // longest of them rounded up plus a second, `seedance2RefVideoHeldOutputSec`,
  // unless the request declares `reference`) and settles on the delivered one.
  duration: z.union([z.literal(VIDEO_DURATION_AUTO), z.number().int().min(1).max(60)]).optional(),
  mode: z.enum(["pro", "std", "4K"]).optional(),
  sound: z.boolean().optional(),
  negativePrompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  motionPrompt: z.string().max(PROMPT_HARD_CEILING).optional(),
  cfgScale: z.number().min(0).max(1).optional(),
  // 2:3 / 3:2: PixVerse V6 Max's text-to-video ratios (an image run snaps them
  // to the model's own list, like every other ratio here). UHD / DCI: HappyWan
  // Prime's 4K frames (decided 2026-12-19), 16:9 at any other size or with a frame.
  aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4", "2:3", "3:2", "21:9", "9:21", "UHD", "DCI", "adaptive", "Auto", "auto"]).optional(),
  multiShot: z.boolean().optional(),
  shots: shotsSchema.optional(),
  elements: elementsSchema.optional(),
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
  // the request is dropped (a start or end frame is no reference), and any
  // other model ignores it.
  referenceTaskType: z.enum(SEEDANCE_REFERENCE_TASK_TYPES).optional(),
  grokMode: z.enum(["fun", "normal", "spicy"]).optional(),
  videoSize: z.enum(["standard", "high"]).optional(),
  seed: z.number().int().min(-1).max(2147483647).optional(),
  cameraFixed: z.boolean().optional(),
  // Outer bound only (VIDEO_REF_WIRE_MAX). The body's refine holds each list to
  // the model it names: its own cap, never below the legacy floor of 30 / 10 /
  // 10 (`refineVideoReferenceListsToModel`, decided 2026-12-09). Below that the
  // input resolvers keep the model's first ones (or the model refuses, where it
  // declares `requestRefusesOverLimit`).
  referenceImageUrls: z.array(safeUrlSchema).max(VIDEO_REF_WIRE_MAX.images).optional(),
  referenceVideoUrls: z.array(safeUrlSchema).max(VIDEO_REF_WIRE_MAX.videos).optional(),
  referenceAudioUrls: z.array(safeUrlSchema).max(VIDEO_REF_WIRE_MAX.audio).optional(),
  // Identity inputs for models with a dedicated character channel (Gemini Omni:
  // a portrait + description per person, up to 3). Distinct from
  // `referenceImageUrls`, which a multimodal model treats as loose context —
  // this is the input that keeps a real person's face. Which models take it is
  // data (`characters` in VIDEO_REF_LIMITS_BY_PROVIDER), enforced in the
  // handler by `videoCharacterRefProblem`; any other model → 400.
  characterReferences: characterReferencesSchema.optional(),
  // Kling 4.0: keep the reference videos' own sound instead of generating new
  // sound (KIE `keep_original_sound`). Ignored without a reference video and by
  // every other model.
  keepOriginalSound: z.boolean().optional(),
  // Kling 4.0 (both ids; catalog `hdr`): `hdr` renders HDR (HEVC 10-bit,
  // BT.2020, HLG) at 1080p or 4K, priced as its own add-on line on the output
  // seconds; at 720p it is refused before anything is held. Dropped on every
  // other model (never sent, never billed). Unset = `sdr`.
  dynamicRange: z.enum(VIDEO_DYNAMIC_RANGES).optional(),
  // Kling 4.0: play the first reference audio clip as the result's soundtrack
  // (lib/audio-soundtrack.ts). Unset = on; `false` keeps every clip a voice sample.
  audioSoundtrack: z.boolean().optional(),
  // Structured references (parity with generate-image). When present, the route
  // assembles them server-side via the shared video resolver — auto-attaching
  // unmentioned wired-ref URLs to `referenceImageUrls`, emitting per-ref
  // directives, and expanding `{image:N:label}` tokens. Absent → byte-identical
  // to the pre-assembly flat path. The `url` of each rides `safeUrlSchema` (same
  // SSRF gate as the flat `referenceImageUrls`).
  connectedReferences: z.array(connectedReferenceSchema).max(14).optional(),
  // References the caller NAMED and DESCRIBED but has no media for. No url →
  // no image-reference budget consumed and no `@image_N` seat claimed; the
  // assembly renders them as prose so a name in the prompt reaches the model as
  // a real, described subject. Enters server-side assembly on its own.
  describedReferences: z.array(describedReferenceSchema).max(DESCRIBED_REFERENCE_LIMIT).optional(),
  // Captions for the video / audio rail references, INDEX-ALIGNED with the url
  // arrays above — `referenceVideoCaptions[0]` describes `referenceVideoUrls[0]`.
  // Rendered as `@video_N: <caption>.` / `@audio_N: <caption>.` and bounded by
  // the shipped rail counts, so a caption for a url the provider dropped never
  // binds a slot the payload does not carry. Absent → unchanged.
  referenceVideoCaptions: z.array(referenceCaptionSchema).max(VIDEO_REF_WIRE_MAX.videos).optional(),
  referenceAudioCaptions: z.array(referenceCaptionSchema).max(VIDEO_REF_WIRE_MAX.audio).optional(),
  // User-defined reorder of the injected reference list (stable tile ids),
  // honored by `resolveVideoReferenceCore`'s `applyReferenceOrderToVideo` pass.
  referenceOrder: z.array(z.string()).max(14).optional(),
  // Structured cinematic direction: catalog IDS, not hint text. The route
  // renders them into the prompt body via `composeVideoPromptText` with the
  // platform's verbosity policy (motion compact / look full), so a client stops
  // baking catalog wording it can never un-bake. Absent → the flat path is
  // byte-identical. The schema is surface-AGNOSTIC on purpose: an image-only
  // dimension is accepted here and simply contributes no video hint (filtering
  // is a render concern), and unknown keys/ids are stripped/skipped, never 400.
  direction: directionSchema.optional(),
  // Structured SUBJECT: the same doctrine one channel over — catalog IDS for
  // WHO is in the shot (Person / Styling / props) instead of the client baking
  // their wording. Folded ahead of the direction clauses by the same composer,
  // at the platform's video verbosity policy (compact terms: the start frame
  // already carries the subject's identity into the clip). Absent → the flat
  // path is byte-identical.
  subject: subjectSchema.optional(),
  webSearch: z.boolean().optional(),
  nsfwChecker: z.boolean().optional(),
  generationType: z.enum(["TEXT_2_VIDEO", "FIRST_AND_LAST_FRAMES_2_VIDEO", "REFERENCE_2_VIDEO"]).optional(),
  // VEO3.1 first+last-frame mode adds a ~333ms tail dissolve that
  // breaks loop seamlessness. Default true: strip the last 8 frames
  // post-render so the rendered last frame matches the supplied
  // `last_frame_url` exactly. Set false to keep the dissolve.
  /** Start/end FRAME handling — see lib/video-frame-dispatch.ts. `frameFit`
   *  reshapes the frame to the model's measured output canvas (default), and
   *  `frameDelivery` picks frame vs bound-reference delivery (default `auto`,
   *  which only switches the Seedance 2.0 family). Both are safe to omit. */
  frameFit: z.enum(FRAME_FITS).optional(),
  frameDelivery: z.enum(FRAME_DELIVERIES).optional(),
  loopTrim: z.object({
    enabled: z.boolean(),
    framesToTest: z.number().int().min(1).max(64).optional(),
    quality: z.enum(["lossless", "precise"]).optional(),
  }).optional(),
  // Legacy field — accepted for one release as a deprecation cycle.
  // Frontend migrates on workflow load; routes/MCP map it on entry.
  autoLoopTrim: z.boolean().optional(),
  // VEO 3.x: opt out of KIE's auto-translate-to-English (default true
  // upstream). Set false to keep prompts verbatim — useful when the
  // prompt's exact wording is load-bearing (perfect-loop seal phrase,
  // non-English creative direction). Has no effect on non-VEO providers.
  enableTranslation: z.boolean().optional(),
  seedance2InputMode: z.enum(["frames", "references"]).optional(),
  // Identity injection (image-to-video). When the upstream Character node
  // has its "Inject identity description in downstream prompts" toggle
  // enabled, the frontend / DAG executor passes injectCharacterContext +
  // attachToCharacterId so the route appends the character's
  // canonical_description (with an identity-preserve suffix) to the prompt
  // before reservation and worker enqueue. Default off.
  injectCharacterContext: z.boolean().optional().default(false),
  attachToCharacterId: z.string().uuid().optional(),
  // When set alongside attachToCharacterId, the completed clip is appended to
  // characters.reference_videos_by_variant[<this label>] on job completion
  // (worker + reconcile, via job-finalize.ts). The label is the variant slug
  // (e.g. an emotion take "happy"); the RPC lowercases/trims + caps it.
  attachReferenceVideoVariant: z.string().min(1).max(80).optional(),
  userId: z.string().uuid().optional(),
  videoTrimStart: z.number().int().min(0).optional(),
  videoTrimEnd: z.number().int().min(0).optional(),
  // Character-voice orchestration. When present AND the provider can voice
  // dialogue, the route enqueues a "voiced-video" job; otherwise the spec is
  // ignored with a non-fatal warning (the clip still generates, just silent).
  characterVoices: z.array(characterVoiceSpecSchema).max(8).optional(),
  dialogue: z.array(dialogueLineSchema).max(50).optional(),
})

function refineTrimWindow(b: { provider?: string; videoTrimStart?: number; videoTrimEnd?: number }, ctx: z.RefinementCtx): void {
  // Validate the EFFECTIVE trim window when EITHER bound is supplied — a one-sided
  // value still resolves a window at the provider (start ?? 0, ends ?? start + the widest window),
  // so e.g. videoTrimEnd:30 alone (→ 0..30) must be rejected here, not at KIE.
  if (b.videoTrimStart != null || b.videoTrimEnd != null) {
    const start = b.videoTrimStart ?? 0
    const maxWindow = videoSourceTrimMaxSec(b.provider)
    const ends = b.videoTrimEnd ?? start + maxWindow
    if (ends <= start) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "videoTrimEnd must be greater than videoTrimStart", path: ["videoTrimEnd"] })
    } else if (ends - start > maxWindow) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `trim window must be ≤ ${maxWindow} seconds`, path: ["videoTrimEnd"] })
    }
  }
}

/** The documented body (OpenAPI): the public fields only. */
const generateVideoPublicBody = generateVideoPublicFields.superRefine(refineTrimWindow).superRefine(refineVideoReferenceListsToModel)

/** The body the route parses: the public fields plus a server-side child job's
 *  own (`generateVideoChildFields` — never documented). */
export const generateVideoBody = generateVideoPublicFields.extend(generateVideoChildFields).superRefine(refineTrimWindow).superRefine(refineVideoReferenceListsToModel)

const IDENTITY_PRESERVE_SUFFIX =
  "The subject must remain exactly the same person — preserve facial identity, eye color, hair color, skin tone, and unique features."

/**
 * Server-side `connectedReferences` assembly for the single-node generate-video
 * route — the video analog of generate-image's `assembleImageInput` path. Wired
 * characters drive mention resolution + canonical fallback + identity
 * directives; every OTHER source (`wired-image` / `wired-object` /
 * `wired-location` / `manual`) rides the extras path so an UNMENTIONED wired ref
 * auto-attaches its URL and emits an `@image_N (reference)` directive.
 * `{image:N:label}` tokens expand and `referenceOrder` is honored — all via
 * `resolveVideoReferenceCore`, the SAME shared core the canvas
 * (`assembleVideoPrompt`) and orchestrator (`payload-builder`) delegate to, so a
 * direct API/SDK run binds inline references identically to a canvas run.
 *
 * Engine note: this deliberately does NOT use `assembleImageInput` —
 * `buildImagePrompt` drops every reference URL when the provider isn't a known
 * IMAGE model (`MODELS_WITH_REFERENCE_IMAGE_SUPPORT`), which no video provider
 * is. `resolveVideoReferenceCore` is provider-agnostic and is the correct video
 * equivalent.
 *
 * Provider-gated by the catalog: when the video provider has no image-reference
 * support (`VIDEO_REF_LIMITS_BY_PROVIDER[provider].images` falsy) the refs can't
 * be sent, so we only strip the editor's `{image:N}` tokens to bare labels
 * (parity with the canvas `stripVideoImageTokens`) and attach nothing.
 *
 * Pure: no I/O, no mutation of inputs. Exported for unit tests.
 */
export function assembleVideoConnectedReferences(args: {
  prompt: string | undefined
  provider: string | undefined
  connectedReferences: ConnectedReference[]
  /**
   * References the caller named + described but has no media for. They attach no
   * URL and claim no `@image_N` seat, so they survive every branch below —
   * including the cap-0 one, where there is nothing else left to say.
   */
  describedReferences?: readonly DescribedReference[]
  baseReferenceImageUrls?: string[]
  referenceOrder?: string[]
  referenceVideoCount: number
  referenceAudioCount: number
  /** Captions INDEX-ALIGNED with `referenceVideoUrls` / `referenceAudioUrls`. */
  referenceVideoCaptions?: readonly string[]
  referenceAudioCaptions?: readonly string[]
  /**
   * Lower the provider's image cap for this call (never raises it, and a
   * provider with no image-ref support stays at 0). The extend flow passes
   * `cap − 1` because its i2v transport appends the source's last frame as an
   * anchor INTO `reference_image_urls` at generation time — without the
   * reserved slot, a full assembly here would number an `@image_N` directive
   * onto the seat the anchor later occupies (misbind). Pre-slicing the INPUTS
   * is not equivalent: mention-variant multiplication can emit more URLs than
   * refs went in, so the budget must bound the assembly itself.
   */
  imageCapOverride?: number
  /**
   * Count what the request would send with NO image cap (a provider that takes
   * image references at all): the over-limit pre-check of a model that refuses
   * rather than trims (`requestRefusesOverLimit`) judges the assembled,
   * de-duplicated, blank-free list, never the raw entry count — a connected
   * reference can expand to several images. Never used to build a request.
   */
  uncappedForCount?: true
}): { prompt: string | undefined; referenceImageUrls: string[] | undefined } {
  const {
    provider,
    connectedReferences,
    describedReferences,
    baseReferenceImageUrls,
    referenceOrder,
    referenceVideoCount,
    referenceAudioCount,
    referenceVideoCaptions,
    referenceAudioCaptions,
  } = args
  // A named mention of an image, location, creature or object (`@town:2`) is
  // addressed by its reference's id from here on, the one form the resolver
  // binds for those kinds; read off the FULL list, so a capped-out one still
  // degrades to its name.
  const prompt = namedMentionsToRefIdTokens(args.prompt, connectedReferences)
  const providerCap = provider ? (VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 0) : 0
  const imageCap = args.uncappedForCount && providerCap > 0
    ? Number.MAX_SAFE_INTEGER
    : args.imageCapOverride !== undefined ? Math.min(Math.max(0, args.imageCapOverride), providerCap) : providerCap

  // Every reference the caller named, by ITS id → display name — built from the
  // FULL list, before any cap, so a `{ref:<id>}` for a reference that never
  // reaches the walk (capped out below, or no image support at all) degrades to
  // the name the caller gave it rather than to nothing.
  const refNamesById = new Map<string, string>()
  for (const r of connectedReferences) {
    if (r.id && !refNamesById.has(r.id)) refNamesById.set(r.id, r.defaultName)
  }

  // Provider can't carry image references → nothing to attach. Strip the
  // editor's `{image:N}` tokens to bare labels so they never ship raw to the
  // model; `{video:N}` / `{audio:N}` still resolve against the flat ref counts.
  // `{ref:<id>}` degrades the same way (label → name → nothing). A prompt that
  // resolves to nothing ships as empty text — never as the raw token.
  if (imageCap <= 0) {
    const resolved = resolveReferenceTokens(
      resolveRefIdTokens(prompt, { slotById: new Map(), nameById: refNamesById, imageCount: 0 }),
      {
        image: 0,
        video: referenceVideoCount,
        audio: referenceAudioCount,
      },
    )
    // Described references and rail captions need no image seat, so they survive
    // a provider that can carry no image references at all — this branch never
    // reaches the shared core, which is why the join is repeated here.
    const lines = [
      ...renderDescribedReferenceLines(describedReferences),
      ...renderReferenceCaptionLines(referenceVideoCaptions, referenceAudioCaptions, {
        video: referenceVideoCount,
        audio: referenceAudioCount,
      }),
    ]
    const base = resolved ?? (prompt === undefined ? undefined : "")
    return {
      prompt: lines.length > 0
        ? appendReferenceLines(base ?? "", lines, backendHybridRoles() ? "hybrid" : "legacy")
        : base,
      referenceImageUrls: baseReferenceImageUrls,
    }
  }

  // Cap the URL-producing refs to the provider's image limit BEFORE assembly.
  // The shared core numbers an `@image_N` directive (and resolves `{image:N}`
  // tokens) for EVERY ref it is given; if it numbered all of them and we only
  // sliced the URL list to the cap afterward, the prompt would carry directives
  // binding `@image_(cap+1)…` to images that never reach the worker. Bounding the
  // input here mirrors the canvas, where the `imageReferences` handle is hard-
  // limited to the same cap (`handle-limits.ts`), so the core never sees more
  // refs than the cap. `referenceOrder` still reorders within the surviving set;
  // `lookupCharacterBySlug` below still reads the FULL list (metadata only — no
  // URL/directive impact). The post-assembly `merged.slice(0, imageCap)` remains
  // a defensive net for the rare mention-variant-multiply case.
  //
  // D5 image-refs-first: the LEADING flat refs consume the cap budget first
  // (mirrors the image side's `imageReferenceLimit` rule in prompt-builder.ts),
  // and the structured refs get the remainder — so `@image_N` is identical to the
  // canvas/orchestrator (flat refs are `@image_1 … @image_offset`, assets after).
  const cappedLeading = (baseReferenceImageUrls ?? []).slice(0, imageCap)
  const structuredBudget = Math.max(0, imageCap - cappedLeading.length)
  const cappedReferences = connectedReferences.slice(0, structuredBudget)

  // Split incoming refs: canonical wired characters (mention + canonical-fallback
  // + identity directives) vs. everything else (extras → auto-attach + bullet).
  const wiredCharRefs: ConnectedReference[] = []
  const extraRefs: VideoExtraRef[] = []
  for (const r of cappedReferences) {
    if (r.source === "wired-character" && !r.isExtraRef) {
      wiredCharRefs.push(r)
    } else {
      extraRefs.push({
        // The caller's own id — what a `{ref:<id>}` token in the prompt names.
        id: r.id,
        url: r.url,
        // Best available label for the "(reference): <…>" bullet.
        description: (r.description ?? "").trim() || r.defaultName,
        characterSlug: r.characterSlug,
        variantSlug: r.variantSlug,
        usageMode: r.defaultUsageMode,
        // Node-default role + mapped identity-lock (Character Node Role+Lock).
        // `usageMode` above is the COALESCED mode (always set for character
        // extras), which would trip the core's meta-suppression gate — so the
        // role rides the dedicated per-extra slot instead. The expander already
        // cleared `defaultRole` when a true per-ref override existed, so
        // override-wins precedence is preserved. Without these two fields a
        // direct-API/MCP run silently ignores the character node's role/lock
        // controls on the extras leg (canvas + orchestrator honor them).
        defaultRole: r.defaultRole,
        identityLock: r.identityLock,
        // Per-use description for THIS run — fills the row's description slot
        // ahead of the label above.
        descriptionOverride: r.descriptionOverride,
      })
    }
  }

  // The core looks up an extra character-variant ref's metadata by slug. On the
  // route there is no graph — read it straight off the wired-character ref that
  // carries the same slug (self-contained; mirrors the FE/BE lookups).
  const lookupCharacterBySlug = (slug: string): CharacterMeta | undefined => {
    const m = connectedReferences.find(
      (r) => r.source === "wired-character" && r.characterSlug === slug,
    )
    if (!m) return undefined
    return {
      characterName: m.defaultName,
      defaultUsageMode: m.defaultUsageMode,
      // A per-use override IS this run's identity description, so it stands in
      // for the character's stored canonical text on the extras leg too. ROUTE-
      // ONLY today: the FE (video-prompt-assembly.ts) and orchestrator
      // (payload-builder.ts) producers still read the character record, so a
      // canvas / DAG re-run of a node whose stored `connectedReferences` carry
      // an override does NOT honour it on the extras leg. Adopting it in those
      // two is the follow-up that closes the gap.
      canonicalDescription: m.descriptionOverride?.trim() || m.characterCanonicalDescription || undefined,
      // Keep this third CharacterMeta producer in lockstep with the FE
      // (video-prompt-assembly.ts) and orchestrator (payload-builder.ts) ones —
      // `canonicalDescription`'s override source above is the one field
      // deliberately ahead of them until that follow-up lands.
      defaultRole: m.defaultRole,
      identityLock: m.identityLock,
    }
  }

  const core = resolveVideoReferenceCore({
    prompt,
    wiredCharRefs,
    extraRefs,
    lookupCharacterBySlug,
    referenceOrder,
    // D5 image-refs-first: the flat refs LEAD the unified `@image_N` numbering;
    // the core numbers assets after them and returns them prepended to
    // additionalUrls. `{image:N}` counts the full merged list; video/audio tokens
    // resolve against the flat ref counts.
    leadingRefUrls: cappedLeading,
    videoRefCount: referenceVideoCount,
    audioRefCount: referenceAudioCount,
    // BE gate: same env determination as the image side (see reference-format.ts).
    // default false = legacy block (dark in prod); flips in lockstep with image.
    hybridRoles: backendHybridRoles(),
    // `{ref:<id>}` degrade names for the refs the cap kept OUT of the walk.
    refNamesById,
    // Seat-less channels — rendered by the core in one place per lane.
    ...(describedReferences !== undefined ? { describedReferences } : {}),
    ...(referenceVideoCaptions !== undefined ? { videoCaptions: referenceVideoCaptions } : {}),
    ...(referenceAudioCaptions !== undefined ? { audioCaptions: referenceAudioCaptions } : {}),
  })

  // `core.additionalUrls` is already `[leading flat refs, …asset URLs]` (D5), so
  // `@image_N` numbered from the front lines up with the worker payload. Dedup
  // defensively, then cap at the provider's image-ref limit.
  const merged: string[] = []
  const seen = new Set<string>()
  for (const u of core.additionalUrls) {
    if (u && !seen.has(u)) {
      seen.add(u)
      merged.push(u)
    }
  }
  const capped = merged.slice(0, imageCap)
  return {
    prompt: core.prompt,
    referenceImageUrls: capped.length > 0 ? capped : baseReferenceImageUrls,
  }
}

/**
 * The image cap a request's reference assembly may number up to: the
 * provider's cap MINUS the seats its wired start / end frame will take in the
 * same image list (`videoProviderRefModeFrameSeats` — the frames are appended
 * after the caller's references and are kept at the cap). Without it a full
 * assembly numbered an `@image_N` directive onto a reference the provider then
 * drops to keep the frame, so the directive landed on the frame. `undefined`
 * (the provider's own cap) when no frame shares the list.
 */
export function frameSeatImageCap(provider: string, hasStartFrame: boolean, hasEndFrame: boolean): number | undefined {
  const seats = videoProviderRefModeFrameSeats(provider, { hasStartFrame, hasEndFrame })
  if (seats === 0) return undefined
  return Math.max(0, (VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.images ?? 0) - seats)
}

/**
 * True when the request carries ANY channel the server-side video assembly
 * renders — the structured references, the seat-less described references, or a
 * rail caption. The single gate the four "assemble only when there is something
 * to assemble" call sites read: this route's shed frame (`frameWithReferences`)
 * and its handler, and text-to-video's matching pair — so a new channel can
 * never be silently dropped by a site that still asks only about
 * `connectedReferences`.
 *
 * The price of a model that charges for its pictures (MiniMax H3) reads the same
 * gate: it counts the list the handler sends (`referenceImagesAsSent`).
 *
 * `extend-video` mirrors the gate with its own predicate
 * (`hasImageRefs || hasDescribedRefs`) rather than calling this: it already
 * computes `hasImageRefs` for its transport refusal, and its schema carries no
 * rail captions to gate on (nothing for one to be index-aligned with).
 */
/** An editor reference token (`{image:N}`, `{video:N}`, `{audio:N}`) in a
 *  prompt. A flat request (URL arrays only) carrying one still has to bind it
 *  to its wire form (`@video_1`): the raw token means nothing to the model. */
export const REFERENCE_TOKEN_PROBE = /\{(?:image|video|audio):\d+/i

export function hasVideoReferenceChannels(b: {
  connectedReferences?: unknown
  describedReferences?: unknown
  referenceVideoCaptions?: unknown
  referenceAudioCaptions?: unknown
} | null | undefined): boolean {
  if (!b || typeof b !== "object") return false
  return (
    (Array.isArray(b.connectedReferences) && b.connectedReferences.length > 0)
    || (Array.isArray(b.describedReferences) && b.describedReferences.length > 0)
    || (Array.isArray(b.referenceVideoCaptions) && b.referenceVideoCaptions.length > 0)
    || (Array.isArray(b.referenceAudioCaptions) && b.referenceAudioCaptions.length > 0)
  )
}

/** Whether /v1/generate-video assembles a request's references: it carries a channel that is, or an editor token in its prompt. */
const framesVideoReferences = (b: Parameters<typeof hasVideoReferenceChannels>[0] & { prompt?: unknown }): boolean =>
  hasVideoReferenceChannels(b) || (typeof b.prompt === "string" && REFERENCE_TOKEN_PROBE.test(b.prompt))

/**
 * The reference pictures a request is sent with, for a price that counts them
 * before the run: the assembled list, each picture once, where its route
 * assembles one (`assembled`, the route's own gate); else the request's list as
 * given. A picture named twice in that one is sent, and counted, twice: the
 * prompt names pictures by their place in the list (`@image_2`), so none is
 * taken off it.
 */
export function referenceImagesAsSent(
  b: Record<string, unknown>,
  assembled: boolean,
  imageCapOverride?: number,
): readonly unknown[] | undefined {
  const list = <T>(value: unknown): T[] | undefined => (Array.isArray(value) ? (value as T[]) : undefined)
  const given = list<string>(b.referenceImageUrls)
  if (!assembled) return given
  return assembleVideoConnectedReferences({
    prompt: b.prompt as string | undefined,
    provider: b.provider as string,
    imageCapOverride,
    connectedReferences: list<ConnectedReference>(b.connectedReferences) ?? [],
    describedReferences: list<DescribedReference>(b.describedReferences),
    baseReferenceImageUrls: given,
    referenceOrder: list<string>(b.referenceOrder),
    referenceVideoCount: list(b.referenceVideoUrls)?.length ?? 0,
    referenceAudioCount: list(b.referenceAudioUrls)?.length ?? 0,
    referenceVideoCaptions: list<string>(b.referenceVideoCaptions),
    referenceAudioCaptions: list<string>(b.referenceAudioCaptions),
  }).referenceImageUrls
}

/** True when the request carries a character-voice spec (voices and/or dialogue). */
function voiceSpecPresent(b: { characterVoices?: unknown; dialogue?: unknown }): boolean {
  return (
    (Array.isArray(b.characterVoices) && b.characterVoices.length > 0) ||
    (Array.isArray(b.dialogue) && b.dialogue.length > 0)
  )
}

/**
 * True when the handler will enqueue this request as `voiced-video` — the lane
 * that gives the clip a character's voice (`handleVoicedVideo`). The
 * reservation must agree with the dispatch, so both read this one predicate;
 * the provider resolves the way the credit guard resolves it.
 */
export function dispatchesVoicedVideo(b: Record<string, unknown>): boolean {
  const provider = applyDefaultVideoSelection({
    provider: b.provider as string | undefined,
    duration: b.duration as number | string | undefined,
  }).provider
  return voiceSpecPresent(b) && videoModelCanSpeakDialogue(provider)
}

/**
 * Whether the run of a request sends its frames together with reference
 * images, on a model that prices such a run apart (Kling 3 Omni). Read off the
 * list the handler sends (`referenceImagesAsSent`). A run with a character's
 * voice sends its frames as frames, whatever delivery the request asks for.
 */
function sendsFramesBesideReferences(b: Record<string, unknown>): boolean {
  // A request the schema refuses is answered by the handler, before anything is held.
  return pricesFramesWithReferencesApart(b.provider as string) && generateVideoBody.safeParse(b).success && parsedSendsFramesBesideReferences(b)
}

/** The same, of a request its schema has taken. */
function parsedSendsFramesBesideReferences(b: Record<string, unknown>): boolean {
  const provider = b.provider as string
  if (!pricesFramesWithReferencesApart(provider)) return false
  return requestSendsFramesWithReferences({
    provider,
    imageUrl: b.imageUrl,
    endFrameUrl: b.endFrameUrl,
    referenceImageUrls: referenceImagesAsSent(b, framesVideoReferences(b), frameSeatImageCap(provider, b.imageUrl !== undefined, b.endFrameUrl !== undefined)),
    frameDelivery: dispatchesVoicedVideo(b) ? undefined : b.frameDelivery,
  })
}

/**
 * Credit id for the voiced-video audio step: audio_driven (Seedance 2)
 * synthesises a dialogue track on the cast's dialogue model (v3 dialogue unless
 * every voice names a speech model with one shared dialogue twin —
 * `voicedDialogueProvider`); native_speech (VEO) revoices the baked audio via
 * the voice-changer. The audio_driven id is the FLAT row, read only while
 * length-based speech pricing is off — see `voicedAudioAddonAmount`.
 */
function voicedAudioAddonId(provider: string | undefined, characterVoices: unknown): string {
  return getVideoAudioCapability(provider).mode === "audio_driven"
    ? voicedDialogueProvider(Array.isArray(characterVoices) ? characterVoices : undefined)
    : "elevenlabs-voice-changer"
}

/**
 * Base (pre-markup) credits of the voiced-video audio step on `provider`, for a
 * request already known to be voiced. Read twice for a run: by the reservation,
 * on the request as it came (`voicedAudioAddonCredits`), and by the handler, on
 * the request as it is sent. Lines the prompt spells out are read from a prompt
 * whose mentions and references are resolved in between, so the two need not be
 * one number, and the job carries both: `voicedAudioAddonHeld`, what comes off
 * the hold of a clip delivered without its voice, and `voicedAudioAddon`, what
 * the voice adds to a charge that is not the hold (a measured clip, a routed run).
 *
 * audio_driven (a synthesised dialogue track): by length on the row of the
 * model actually synthesised while SPEECH_LENGTH_PRICING_ENABLED is on — the
 * dialogue model for a multi-voice cast, the sole voice's own model otherwise
 * (decided 2026-10-06, Q-VOICED); the flat dialogue row while it is off.
 * native_speech (a speech-to-speech revoice, billed per minute by the vendor)
 * is unchanged.
 */
async function voicedAudioAddonAmount(provider: string | undefined, b: Record<string, unknown>): Promise<number> {
  if (getVideoAudioCapability(provider).mode === "audio_driven") return voicedAddonBaseCredits(b)
  const { creditCost } = await getModelCreditBaseCost(voicedAudioAddonId(provider, b.characterVoices))
  return creditCost
}

/**
 * Base (pre-markup) credit addon for the voiced-video audio chain, or 0 when the
 * request isn't voiced or the provider can't carry dialogue. Mirrors the
 * loop-trim addon: reserved up front via base costs (no double-markup), and
 * refunded by the worker's finalize if the audio step doesn't actually run.
 */
async function voicedAudioAddonCredits(b: Record<string, unknown>): Promise<number> {
  const provider = b.provider as string | undefined
  if (!voiceSpecPresent(b) || !videoModelCanSpeakDialogue(provider)) return 0
  return voicedAudioAddonAmount(provider, b)
}

/**
 * Fastify preHandler: for Seedance 2.0 providers with a verified r2v
 * reference-audio cap (e.g. seedance-2-fast ≤ 15.2s), ffprobe each reference
 * audio and reject BEFORE submit if any exceeds the limit — otherwise KIE 400s
 * after the job is created (and, pre-fix, the reconcile cron sat on it ~90 min).
 * Best-effort on the probe: a probe failure does NOT block the request (it
 * proceeds; a genuinely-too-long clip is then caught by KIE and fails fast via
 * the reconcile upstream-failure path). Skips any provider without an enforced
 * cap. Runs BEFORE creditGuard so we never reserve credits for a request we're
 * about to reject. (Input mode is auto-detected downstream by
 * resolveSeedance2Inputs; reference audio is always validated when present.)
 */

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/generate-video",
  description:
    "Generate a video (async): text-to-video, image-to-video (imageUrl = start " +
    "frame), first+last frame, or reference mode — chosen from the inputs. " +
    "Omitting provider uses the platform default. Returns a jobId — poll " +
    "GET /v1/jobs/{id}/status.",
  security: [{ bearerAuth: [] }],
  request: { body: { content: { "application/json": { schema: generateVideoPublicBody } } } },
  responses: {
    200: {
      description: "Job created (may include non-fatal warnings)",
      content: { "application/json": { schema: z.object({
        jobId: z.string().uuid(),
        warnings: z.array(z.object({ code: z.string(), message: z.string() })).optional(),
        // Catalog corrections applied to the request (an off-list resolution or
        // aspect ratio snapped onto the model's own list, an LTX duration moved
        // to its seeded tier). Same shape /v1/text-to-video returns; the same
        // corrections also appear in `warnings` as prose.
        adjustments: z.array(z.object({
          field: z.string(),
          from: z.union([z.string(), z.number()]),
          to: z.union([z.string(), z.number()]).optional(),
          reason: z.string(),
        })).optional(),
      }) } },
    },
    401: { description: "Unauthorized" },
    402: { description: "Insufficient credits" },
  },
})

/**
 * A request that names no model runs the platform's default one, at that
 * model's paired length (`applyDefaultVideoSelection`). The request says so from
 * here on, so every later check, the price, the route's schema, the job and the
 * queue read the model that runs, whose price can include a reference video's
 * seconds. The FIRST pricing pre-check of this route and of /v1/text-to-video. A
 * request that names a model, valid or not, is left as it is.
 */
export async function defaultVideoModelPreHandler(req: FastifyRequest): Promise<void> {
  const body = req.body
  if (!body || typeof body !== "object" || Array.isArray(body)) return
  const b = body as Record<string, unknown>
  if (b.provider !== undefined) return
  const run = applyDefaultVideoSelection({ duration: b.duration as number | string | undefined })
  req.body = { ...b, provider: run.provider, ...(b.duration === undefined ? { duration: run.duration } : {}) }
}

/**
 * A model with one id per mode (`VIDEO_MODE_ALIASES`: Grok Imagine, Wan,
 * Wan 2.7, HappyHorse) may be named by its text-to-video id (`grok`). This
 * route is the image-to-video lane, which no provider runs that id on: the job
 * was queued and its credits held, then it failed in the worker and was
 * refunded only after the queue's retries. The request runs as the model's
 * image-to-video id instead (`grok-i2v`), through `resolveVideoProviderForMode`,
 * the mapping the editor, the workflow run and the MCP tools already apply, as
 * a retired id runs as the model it became (middleware/retired-video-provider.ts).
 *
 * Runs right after the default model is filled in, before every other pricing
 * pre-check, so every later check, the credit guard (its
 * model checks and its price), the route's schema, the job and the queue all
 * read the id that runs, and `POST /v1/quote`, which runs these pre-checks,
 * quotes it. Every other id is left as it is. A prompt-only request still gets
 * the handler's own answer that this is the image-to-video lane.
 */
export async function imageToVideoModelPreHandler(req: FastifyRequest): Promise<void> {
  const body = req.body
  if (!body || typeof body !== "object" || Array.isArray(body)) return
  const named = (body as { provider?: unknown }).provider
  if (typeof named !== "string") return
  const sent = resolveVideoProviderForMode(named, "image-to-video")
  if (sent !== named) req.body = { ...(body as Record<string, unknown>), provider: sent }
}

/** What the answer says of an end frame a voiced run leaves out (`voicedEndFrameLeftOut`). */
const END_FRAME_NOT_SENT: Readonly<Record<VoicedEndFrameLeftOut, (provider: string) => string>> = {
  "no-end-frame": (provider) => `The selected model (${provider}) takes no end frame; the clip is generated without it.`,
  "needs-start-frame": (provider) => `The selected model (${provider}) takes an end frame only beside a start frame; the clip is generated without it. Add a start frame to use it.`,
}

/**
 * A run with a character voice, as it renders (`voicedRequestAsRun`, which the
 * worker sends from too): a model that speaks the line itself always renders
 * with its sound on, and an end frame the model cannot take on this run is left
 * out. The request says so from here on, whatever it asked for, so the credit
 * guard, the quote, the held amount, the job row (what a recovered run is
 * costed from) and the queue all read the run that renders. An end frame left
 * out is told: in the quote's warnings, and in the run's answer. After the
 * model's lane id, which decides whether the run is voiced. Every other request
 * is left as it is.
 */
export async function voicedRunPreHandler(req: FastifyRequest): Promise<void> {
  const body = req.body
  if (!body || typeof body !== "object" || Array.isArray(body)) return
  const b = body as Record<string, unknown>
  if (!dispatchesVoicedVideo(b)) return
  const { provider } = applyDefaultVideoSelection({ provider: b.provider as string | undefined, duration: b.duration as number | string | undefined })
  const leftOut = voicedEndFrameLeftOut(b, provider)
  if (leftOut) {
    const warning = { code: "end_frame_not_sent", message: END_FRAME_NOT_SENT[leftOut](provider) }
    req.voicedRunWarnings = [warning]
    noteWarning(req, warning)
  }
  req.body = voicedRequestAsRun(b, provider)
}

/**
 * A Kling 3.0 multi-shot request from here on says the clip it renders, its
 * shots' total with sound (`kling3ShotsPreHandler`). Not one with a character
 * voice: that run renders one shot of its own length and sends no shots, so it
 * is priced on that length. After the voiced check, whose lane decides it.
 */
export async function multiShotClipPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = req.body
  if (body && typeof body === "object" && dispatchesVoicedVideo(body as Record<string, unknown>)) return
  return kling3ShotsPreHandler(req, reply)
}

/**
 * Plays the first reference audio clip as the soundtrack on a model that would
 * otherwise take it only as a voice sample (lib/audio-soundtrack.ts). The first
 * pricing pre-check of /v1/text-to-video, and the first after the model's lane
 * id on this route, so every later check and the price read the request as the
 * run sends it: one more reference video, one audio clip fewer. Refuses with a
 * 400 before anything is reserved when the clip has no reference-video place
 * left or cannot be read.
 */
export async function applyAudioSoundtrackPreHandler(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = req.body
  if (!body || typeof body !== "object") return
  // A restricted clip (migration 581) is not read into a new file: the job
  // funnel's gate, which runs after this, would otherwise see only the file
  // made here. The same refusal the funnel gives.
  if (await restrictedInputKey({ referenceAudioUrls: (body as Record<string, unknown>).referenceAudioUrls }, { userId: req.userId })) {
    return reply.status(422).send(jobBlockedBody({ userMessage: CONTENT_RESTRICTED_MESSAGE }))
  }
  const outcome = await applyAudioSoundtrack(body as Record<string, unknown>, req.userId)
  if (!outcome.ok) {
    return reply.status(400).send({ error: { code: "validation_error", message: outcome.message } })
  }
  if (outcome.applied) req.body = outcome.request
}

/**
 * A request that sends more references than its model takes is refused before
 * anything is held, on a model that refuses rather than trims
 * (`requestRefusesOverLimit`: Seedance 2.5 Flash, decided 2026-11-16). The
 * editor's Run trims what it sends first, and a workflow run keeps the
 * provider's trim, so this answers a direct API or MCP request. Counted on the
 * body as sent: images (with the prompt's `connectedReferences`, and a start
 * or end frame once any reference is sent), videos and audio clips.
 */
export async function refuseVideoReferencesOverLimitPreHandler(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const provider = typeof body.provider === "string" ? body.provider : undefined
  const counts = sentVideoReferenceCounts(body)
  const problem = videoReferencesOverLimitProblem(provider, counts)
  if (problem) {
    return reply.status(400).send({ error: { code: "too_many_references", message: problem } })
  }
  if (provider === "pixverse-v7") {
    const message = pixverseFusionProblem(body.prompt, counts)
    if (message) return reply.status(400).send({ error: { code: "validation_error", message } })
  }
}

/**
 * An edit takes the one clip it edits on a model whose edit says so
 * (`editSource.oneVideo`: HappyWan, decided 2026-12-09): a request that
 * declares an edit and sends several reference videos is refused before
 * anything is held, rather than run as a reference run with the edit dropped.
 * After the soundtrack and character seats, so the videos are counted as
 * sent. A declared edit with no video is not an edit (dropped, as on every
 * model).
 */
export async function refuseEditSourceVideosPreHandler(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const provider = typeof body.provider === "string" ? body.provider : undefined
  const videos = Array.isArray(body.referenceVideoUrls)
    ? body.referenceVideoUrls.filter((u) => typeof u === "string" && u.trim().length > 0).length
    : 0
  const problem = editSourceProblem(provider, body.referenceTaskType, videos)
  if (problem) {
    return reply.status(400).send({ error: { code: "too_many_references", message: problem } })
  }
  // Wave Prime Full sends its native 4K edit as a trusted worker child.
  // Keep the public edit menu, workflow and direct requests at their existing sizes.
  if (provider === "happywan-prime" && body.referenceTaskType === "edit" && videos === 1 &&
      body.resolution === "4k" && trustedPluginParentJobId(req) !== undefined) return
  const sizeProblem = editResolutionProblem(provider, body.referenceTaskType, videos, body.resolution)
  if (sizeProblem) {
    return reply.status(400).send({ error: { code: "validation_error", message: sizeProblem } })
  }
}

/**
 * The references a video request SENDS, counted the way they are sent: the
 * image list as the reference assembly builds it (a connected reference can
 * expand to several images; duplicates and blank entries are dropped), the
 * videos and audio clips that are not blank, and the start / end frame. Only
 * assembled for a model that refuses an over-limit request — every other one
 * is never judged on it.
 */
export function sentVideoReferenceCounts(body: Record<string, unknown>): VideoReferenceCounts {
  const provider = typeof body.provider === "string" ? body.provider : undefined
  const present = (v: unknown) => (Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && u.trim().length > 0) : [])
  const baseImages = present(body.referenceImageUrls)
  const connected = Array.isArray(body.connectedReferences) ? (body.connectedReferences as ConnectedReference[]) : []
  const videos = present(body.referenceVideoUrls)
  const audio = present(body.referenceAudioUrls)
  const refuses = !!provider && VIDEO_REF_LIMITS_BY_PROVIDER[provider]?.requestRefusesOverLimit === true
  // Flat Fusion arrays reach the provider in order, including repeated URLs.
  // Only the structured assembly deduplicates them before assigning names.
  const flatFusion = provider === "pixverse-v7" && !hasVideoReferenceChannels(body)
    && !(typeof body.prompt === "string" && REFERENCE_TOKEN_PROBE.test(body.prompt))
  const images = refuses && connected.length > 0
    ? (assembleVideoConnectedReferences({
        prompt: typeof body.prompt === "string" ? body.prompt : undefined,
        provider,
        connectedReferences: connected,
        baseReferenceImageUrls: baseImages,
        referenceOrder: Array.isArray(body.referenceOrder) ? (body.referenceOrder as string[]) : undefined,
        referenceVideoCount: videos.length,
        referenceAudioCount: audio.length,
        uncappedForCount: true,
      }).referenceImageUrls ?? []).length
    : flatFusion ? baseImages.length : new Set(baseImages).size
  const frame = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? 1 : 0)
  // An end frame is sent only to a model that takes one (catalog `end-frame`):
  // PixVerse V7 and Muse Video 2.0 leave it out, so it takes no image seat.
  const endFrameSent = !!provider && hasFeature(provider, "end-frame")
  return { images, videos: videos.length, audio: audio.length, frames: frame(body.imageUrl) + (endFrameSent ? frame(body.endFrameUrl) : 0) }
}

/**
 * What a video request sends as references, read BEFORE the handler assembles
 * them, as the handler will: its flat `referenceImageUrls`, or, with connected
 * references, the list their assembly builds (a connected reference can expand
 * to several pictures or to none). The lengths rules that count a run's
 * seconds before it is queued (the free-credit limit, the Loop Trim add-on)
 * read it, so they judge the run the worker will send.
 *
 * It runs in the pricing chain, BEFORE the handler validates the body. So the
 * assembly is run only for a model that declares a reference-run length (for
 * every other model the answer changes nothing, and its path before
 * validation stays as it was), and a body whose connected references cannot
 * be assembled is read on its flat list: the handler then refuses it with its
 * own validation error, and nothing is held.
 */
export function videoRequestRunReferences(
  body: Record<string, unknown>,
  provider: string,
  lane: "image-to-video" | "text-to-video",
): VideoRunReferenceInputs {
  const flat = videoRunReferenceInputsOf(body, lane)
  const connected = Array.isArray(body.connectedReferences) ? (body.connectedReferences as ConnectedReference[]) : []
  if (connected.length === 0 || videoReferenceRunDurationSec(provider) === undefined) return flat
  // An entry that is not an object, or names no usable picture: the body is not valid, the handler says so.
  if (!connected.every((c) => !!c && typeof c === "object" && !Array.isArray(c))) return flat
  const runsAs = canonicalVideoProvider(provider) as string
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  try {
    return videoRunReferenceInputsOf({ ...body, referenceImageUrls: assembleRunReferences(body, runsAs, lane, connected, list).referenceImageUrls }, lane)
  } catch {
    return flat
  }
}

function assembleRunReferences(
  body: Record<string, unknown>,
  runsAs: string,
  lane: "image-to-video" | "text-to-video",
  connected: ConnectedReference[],
  list: (v: unknown) => unknown[],
  uncappedForCount?: true,
): { referenceImageUrls: string[] | undefined } {
  return assembleVideoConnectedReferences({
    uncappedForCount,
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
    provider: runsAs,
    ...(lane === "image-to-video" ? { imageCapOverride: frameSeatImageCap(runsAs, body.imageUrl !== undefined, body.endFrameUrl !== undefined) } : {}),
    connectedReferences: connected,
    baseReferenceImageUrls: Array.isArray(body.referenceImageUrls) ? (body.referenceImageUrls as string[]) : undefined,
    referenceOrder: Array.isArray(body.referenceOrder) ? (body.referenceOrder as string[]) : undefined,
    referenceVideoCount: list(body.referenceVideoUrls).length,
    referenceAudioCount: list(body.referenceAudioUrls).length,
  })
}

/**
 * A Gemini Omni run with more source clips or pictures than the model takes
 * (`geminiOmniInputProblem`) is refused before anything is priced or held. Its
 * pictures are counted as the handler of this lane sends them: the list the
 * reference assembly builds where the request goes through it, else the flat
 * list, repeats included. Bound to its lane, since only one of them sends a start
 * frame. Beside a source clip the assembly's own cut leaves too many, so there
 * its list is counted whole and the sentence says how many to remove. A body the
 * assembly cannot read is the handler's own to refuse.
 */
export function refuseGeminiOmniInputsPreHandlerFor(lane: "image-to-video" | "text-to-video") {
  return async function refuseGeminiOmniInputsPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const body = withOriginalVideoImageUrls((req.body ?? {}) as Record<string, unknown>)
    const provider = body.provider as string | undefined
    if (!isGeminiOmniProvider(provider)) return
    const given = (v: unknown): string[] => (Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && u.trim().length > 0) : [])
    const assembled = hasVideoReferenceChannels(body) || (lane === "image-to-video" && REFERENCE_TOKEN_PROBE.test(String(body.prompt ?? "")))
    const videoCount = given(body.referenceVideoUrls).length
    let images = given(body.referenceImageUrls)
    if (assembled) {
      const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
      try {
        const connected = list(body.connectedReferences) as ConnectedReference[]
        images = given(assembleRunReferences(body, provider as string, lane, connected, list, videoCount > 0 ? true : undefined).referenceImageUrls)
      } catch {
        // Not a valid body: counted on its flat list.
      }
    }
    const problem = geminiOmniInputProblem({
      provider,
      imageCount: images.length,
      videoCount,
      hasStartFrame: lane === "image-to-video" && given([body.imageUrl]).length > 0,
    })
    if (problem) return reply.status(400).send({ error: { code: "too_many_references", message: problem } })
  }
}

export async function validateSeedance2AudioPreHandler(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const provider = body.provider as string | undefined
  // A provider's documented per-clip contract (format + length window,
  // VIDEO_REF_AUDIO_RULES) — the same core check the DAG runs before its
  // reservation, so a clip the provider would refuse never costs a run.
  const ruleCheck = await probeAndCheckRefAudio({ provider, referenceAudioUrls: body.referenceAudioUrls })
  if (!ruleCheck.ok) {
    return reply.status(400).send({ error: { code: ruleCheck.code, message: ruleCheck.message } })
  }
  const limit = seedance2AudioLimitSec(provider)
  if (limit === null) return
  const urls = body.referenceAudioUrls
  if (!Array.isArray(urls) || urls.length === 0) return

  // Probe in parallel, bounded to the PROVIDER's accepted audio count (2.5
  // takes 10 where 2.0 takes 3) — this runs BEFORE the Zod ceiling check, so
  // never ffprobe an unbounded list. A probe failure is best-effort: map it
  // to NaN (which findSeedance2AudioOverLimit ignores) so a blip can't block
  // a valid request.
  const audioCap = { ...SEEDANCE_2_REF_LIMITS, ...(provider ? (VIDEO_REF_LIMITS_BY_PROVIDER[provider] ?? {}) : {}) }.audio
  const candidates = urls
    .slice(0, audioCap)
    .filter((u): u is string => typeof u === "string" && u.length > 0)
  const settled = await Promise.allSettled(candidates.map((u) => probeMediaDuration(u)))
  const durations = settled.map((r, i) => {
    if (r.status === "fulfilled") return r.value
    req.log.warn({ err: r.reason, url: candidates[i] }, "generate-video: seedance-2 reference-audio ffprobe failed; skipping length check")
    return NaN
  })

  const over = findSeedance2AudioOverLimit(provider, durations)
  if (over !== null) {
    reply.status(400).send({
      error: {
        code: "audio_too_long",
        message: `Reference audio is too long for this model: ${over.toFixed(1)}s exceeds the ${limit}s limit. Please use a shorter audio clip.`,
      },
    })
  }
}

/**
 * Reference-VIDEO duration pre-check — the twin of the audio guard above.
 *
 * KIE rejects an out-of-bounds reference clip AFTER the task is created, so
 * without this the user pays for a run that cannot start (app-reports §11.3:
 * "Each reference video must be between 2 and 30 seconds" on seedance-2-5).
 *
 * Runs BEFORE creditGuard — same reason the audio twin does — so nothing is
 * reserved for a request we are about to reject. It also probes FIRST, and
 * stashes the raw per-URL durations on the request so `computeCredits` reuses
 * them instead of running a second uncached ffprobe per clip: `probeMediaDuration`
 * is an unmemoized subprocess + network fetch, so re-probing would double the
 * latency and egress of the very lane this fixes.
 *
 * The stash carries a FAILED probe as NaN rather than dropping it, so the
 * pricing side still charges the worst case for that clip (never a silently
 * lower reservation) while `checkRefVideoDurations` ignores it.
 *
 * Data-driven: providers absent from VIDEO_REF_VIDEO_DURATION_LIMITS are not
 * probed here at all, so this adds no work to any lane without a verified limit.
 *
 * Edition-neutral: it runs in EVERY edition (the provider rejects an over-long
 * clip whether or not credits exist), which is why the probe it calls lives in
 * core rather than ee/billing.
 */
/**
 * How many reference videos a request is PRICED on: those the provider bills
 * as reference video (`pricedRefVideoInput`), so a character's video subject
 * on Kling 4.0 or Flash, priced like an image subject (decided 2026-11-14), never
 * moves the run onto the reference-video rate. Both video routes' identifier,
 * credit guard and handler read it.
 */
export function pricedReferenceVideoCount(provider: string | undefined, body: { referenceVideoUrls?: unknown; characterReferences?: unknown }): number {
  const priced = pricedRefVideoInput({ provider, referenceVideoUrls: body.referenceVideoUrls, characterReferences: body.characterReferences }).referenceVideoUrls
  return Array.isArray(priced) ? priced.length : 0
}

/**
 * The probe of the clips a request is priced on: `sentDurationsSec` (the probe
 * of every sent clip) less a character's unbilled video subject, else — a
 * probe that cannot be aligned — a probe of the priced clips themselves.
 */
export async function pricedRefVideoDurations(
  provider: string,
  body: { referenceVideoUrls?: unknown; characterReferences?: unknown },
  sentDurationsSec: number[],
): Promise<number[]> {
  const priced = pricedRefVideoInput({ provider, referenceVideoUrls: body.referenceVideoUrls, characterReferences: body.characterReferences, durationsSec: sentDurationsSec })
  return priced.durationsSec
    ? [...priced.durationsSec]
    : probeRefVideoDurations({ provider, referenceVideoUrls: (priced.referenceVideoUrls as unknown[] | undefined) ?? [] })
}

/**
 * Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast — decided 2026-11-23):
 * a run of such a model with a reference audio clip is made to that clip, and
 * is priced on its length as the SERVER measures it (`measureDrivingAudio`: the
 * decoded length, the formats and size the endpoint takes, 2-20 s, 10 s at most
 * at 1440p or 48 / 50 fps). Runs BEFORE creditGuard, in every edition, and
 * stashes the measured, priced run on the request: the identifier, the
 * reservation, the queued length and `input_data` all read it. One clip only.
 * Shared by /v1/generate-video and /v1/text-to-video, and run as-is by
 * `POST /v1/quote`.
 */
export async function drivingAudioPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const provider = applyDefaultVideoSelection({ provider: body.provider as string | undefined, duration: body.duration as number | string | undefined }).provider
  const audio = Array.isArray(body.referenceAudioUrls) ? body.referenceAudioUrls : []
  if (!isDrivingAudioRun(provider, audio.length)) return
  if (audio.length > 1) {
    return reply.status(400).send({
      error: { code: "validation_error", message: `${provider} makes a video from one audio clip; this request sends ${audio.length}. Send one. Nothing was charged.` },
    })
  }
  const measured = await measureDrivingAudio({ provider, audioUrl: audio[0], resolution: body.resolution, fps: body.fps, userId: req.userId })
  if (!measured.ok) {
    return reply.status(drivingAudioRefusalStatus(measured.code)).send({ error: { code: measured.code, message: measured.message } })
  }
  req.drivingAudio = measured
}

export async function validateRefVideoDurationPreHandler(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  // Resolve the SAME way creditGuard/computeCredits do: an omitted provider
  // defaults to DEFAULT_VIDEO_PROVIDER, and this gate must probe/check
  // whichever provider pricing actually resolves to — keying on the raw body
  // field let an omitted-but-defaulted provider skip a duration bound its
  // default maps to.
  const sel = applyDefaultVideoSelection({ provider: body.provider as string | undefined, duration: body.duration as number | string | undefined })
  const provider = sel.provider

  // Probe + check in ONE core call (lib/ref-video-probe.ts), imported
  // statically: this is input validation, not a credit feature, so it must also
  // run in community/business — where reaching into ee/ would load billing code
  // that credit-guard-impl.ts promises is absent at runtime. The same helper
  // backs the DAG gate in node-executor.ts, so "which providers have a bound"
  // and "how many clips do we probe" are stated exactly once for all lanes.
  // A character's own clip is seated among the reference videos by now
  // (seatCharacterVideosPreHandler) and is held to its own length bound too.
  // The output seconds the run renders: a provider that caps the clips and the
  // output together (Wan 3.0, 30 s) is refused here, before anything is held.
  const check = await probeAndCheckRefVideoDurations({
    provider,
    referenceVideoUrls: body.referenceVideoUrls,
    characterReferences: body.characterReferences,
    outputDurationSec: pricedOutputDurationSec(provider, sel.duration),
  })
  // Undefined when nothing was probed (no reference videos, or a provider with
  // no declared bound) — `computeCredits` then falls back to its own probe.
  req.refVideoDurationsSec = check.durationsSec

  if (!check.ok) {
    // Route-neutral prefix: unlike the audio twin, this preHandler is shared by
    // /v1/generate-video AND /v1/text-to-video, so the log must not name one.
    req.log.warn(
      { provider, durationsSec: check.durationsSec, route: req.routeOptions?.url },
      "video: reference video outside the provider's duration bounds",
    )
    return reply.status(400).send({
      error: { code: check.code ?? "video_too_long", message: check.message },
    })
  }
}

/**
 * A Gemini Omni edit whose trim starts where its source clip has ended has
 * nothing to edit (`geminiOmniTrimProblem`): refused before anything is held.
 * Runs right after {@link validateRefVideoDurationPreHandler}, whose measurement
 * it reads. This lane only: /v1/text-to-video takes no trim.
 */
export async function refuseTrimPastSourceEndPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const problem = geminiOmniTrimProblem({
    provider: applyDefaultVideoSelection({ provider: body.provider as string | undefined, duration: undefined }).provider,
    clipSec: req.refVideoDurationsSec?.[0],
    trim: { start: body.videoTrimStart, end: body.videoTrimEnd },
  })
  if (problem) return reply.status(400).send({ error: { code: "validation_error", message: problem } })
}

/**
 * Everything /v1/generate-video prices a request with — registered as the
 * route's preHandlers and run as-is by `POST /v1/quote` (one copy, so a quote
 * is what the run reserves).
 */
export const generateVideoPricing: RoutePricing = {
  prechecks: [defaultVideoModelPreHandler, imageToVideoModelPreHandler, voicedRunPreHandler, multiShotClipPreHandler, checkKling45, dropHdrFromPluginChildPreHandler, refuseHdrAtUnsupportedResolutionPreHandler, refuseUnlistedNamedFramePreHandler, seatCharacterVideosPreHandler, applyAudioSoundtrackPreHandler, refuseVideoReferencesOverLimitPreHandler, refuseEditSourceVideosPreHandler, refuseGeminiOmniInputsPreHandlerFor("image-to-video"), validateSeedance2AudioPreHandler, validateRefVideoDurationPreHandler, refuseTrimPastSourceEndPreHandler, drivingAudioPreHandler],
  modelResolver: (req) => {
    const body = req.body as Record<string, unknown>
    const sel = applyDefaultVideoSelection({ provider: body?.provider as string | undefined, duration: body?.duration as number | string | undefined })
    // The reference videos the provider bills (`pricedRefVideoInput`): a
    // character's video subject on Kling 4.0 or Flash is not one.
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
      // A ratio its model renders only from a picture (Seedance 2.6's "adaptive", decided 2026-12-21).
      pictured: videoRequestSendsPicture(body ?? {}),
    })
    req.videoNorm = norm
    // Judged on free credits with what it sends as references: a reference run that its model renders at one length is judged on that length,
    // and a Gemini Omni edit on the stretch of its clip that it edits.
    const editedSec = geminiOmniEditedSec({ provider: sel.provider, clipsSec: req.refVideoDurationsSec, trim: { start: body?.videoTrimStart, end: body?.videoTrimEnd } })
    req.freeVideoRequest = {
      provider: sel.provider, duration: editedSec ?? norm.duration ?? sel.duration, resolution: norm.resolution ?? null, videoSize: (body?.videoSize as string | undefined) ?? null,
      referenceRun: videoRequestRunReferences(body ?? {}, sel.provider, "image-to-video"),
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
      "image-to-video",
      // The quality mode the runner renders at (Kling 3.0: std / pro / 4K).
      (body?.mode ?? body?.videoSize) as string | undefined,
      norm.resolution,
      hasVideoRef,
      sendsFramesBesideReferences({ ...body, provider: sel.provider }),
    )
  },
  // The handler's own choice of job type: a voiced run is a `voiced-video` job, any other an `image-to-video` one.
  heldJobType: (req) => dispatchesVoicedVideo(videoRequestAsRun(req.body as Record<string, unknown>, req.videoNorm)) ? "voiced-video" : "image-to-video",
  opts: {
    routedVideoInput: (body, req) => {
      const parsed = generateVideoBody.safeParse(body)
      return parsed.success ? { input: parsed.data, jobType: dispatchesVoicedVideo(videoRequestAsRun(parsed.data, req.videoNorm)) ? "voiced-video" : "image-to-video" } : null
    },
    runModel: videoRunModel,
    // The HDR add-on (Kling 4.0) is its own line on top of whatever base and
    // add-ons this prices (`withVideoHdrAddon`).
    computeCredits: withVideoHdrAddon(async (rawBody, req) => {
      // The body as the run sends it: a declared reference task type's ratio
      // and length replace the requested ones, and a request that names no
      // model names the default one at its paired length, as the CHECK
      // identifier and the handler resolve it. So every read below — the
      // reference-video base, the add-ons — prices the run that is sent.
      const sent = videoRequestAsRun(rawBody as Record<string, unknown>, req.videoNorm)
      const b: Record<string, unknown> = { ...sent, ...applyDefaultVideoSelection({ provider: sent?.provider as string | undefined, duration: sent?.duration as number | string | undefined }) }
      const hasVideoRef = pricedReferenceVideoCount(b?.provider as string | undefined, b ?? {}) > 0
      // R14: read the resolution the CHECK identifier was built from, never
      // the raw body — normalizing in the preHandler but not here would make
      // the reserved AMOUNT disagree with the checked IDENTIFIER, which is
      // the exact drift this normalizer exists to remove.
      const normResolution = req.videoNorm?.resolution ?? (b.resolution as string | undefined)
      // A dynamically priced BASE (reference-video runs) replaces the seeded
      // composite below; the add-ons (loop trim, the voiced audio step)
      // ride on top of whichever base applies, so a voiced Seedance run
      // with a reference video — the `voiced-video` lane forwards the
      // reference videos like any other run (#1396) — reserves the same
      // worst case as an unvoiced one plus its audio step.
      let dynamicBase: number | undefined
      // Audio-to-video: the row of the measured clip, as the identifier names it; the add-ons below ride on it.
      if (req.drivingAudio) {
        const { getModelCreditBaseCost } = await import("../ee/billing/credits.js")
        dynamicBase = (await getModelCreditBaseCost(req.drivingAudio.creditId)).creditCost
      }
      // Seedance 2 reference-video runs are billed unit×(input+output). The
      // seeded `-ref` composite only encodes the per-8s OUTPUT rate, so we
      // ffprobe the connected reference videos and reserve the FULL scaled
      // base UP FRONT (commit_credits only refunds — never up-charges). Core
      // may not statically import ee/, so the helper is loaded dynamically
      // (the allowed escape hatch — same pattern the credit-guard shim uses).
      if (billsReferenceVideoSeconds(b?.provider as string | undefined) && hasVideoRef) {
        const { seedance2RefVideoBaseCreditsFromDurations, pricedWithStoredRows } =
          await import("../ee/billing/seedance2-ref-video-credits.js")
        const priceArgs = {
          provider: b.provider as string,
          resolution: normResolution ?? "720p",
          // The seconds this run RENDERS when the caller omitted a duration
          // — the provider's own default, the same source the credit
          // identifier's tier reads (#1397: a literal 5 under-reserved
          // seedance-2-5's 8s render).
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
        const videoTrim = { start: b.videoTrimStart, end: b.videoTrimEnd }
        await noteRefVideoPricing(req, {
          ...priceArgs,
          rawDuration: b.duration,
          referenceTaskType: req.videoNorm?.referenceTaskType,
          durationsSec: videoRefBilledDurations(priceArgs.provider, durationsSec, videoTrim),
          settlesToActual: true,
        })
        // A model priced on its own ladder (Wan 3.0) reads the admin's rows.
        dynamicBase = await pricedWithStoredRows((rowBase) => seedance2RefVideoBaseCreditsFromDurations({
          ...priceArgs,
          requestedDuration: b.duration,
          // The RESOLVED declaration (the body's own field is only a request):
          // a declared `reference` with an automatic length holds the worst case.
          referenceTaskType: req.videoNorm?.referenceTaskType,
          durationsSec,
          videoTrim,
          rowBase,
        }))
      }
      // MiniMax Hailuo 3 bills unit×(input+output) for reference-video runs
      // AND surcharges input images beyond the first 5 (minimax-h3-credits.ts).
      // Count the reference images the handler will send (`referenceImagesAsSent`,
      // frames folded in by the shared resolver), then reserve the full
      // scaled base up front (commit_credits only refunds).
      //
      // The `direction` fold is deliberately NOT applied here, and the
      // prediction stays exact without it: the fold is TEXT-ONLY, and the
      // billed quantity below is the REFERENCE COUNT, which no
      // amount of prompt text can move. The one shape that could — a
      // catalog hint, term or LABEL containing a literal `{image:N}` /
      // `{ref:` / `@slug:N` (labels are woven verbatim into the multi-pick
      // blend clauses) — is ruled out for every registered catalog by
      // `packages/prompts/src/__tests__/direction-hint-token-safety.test.ts`.
      if (isMinimaxH3Provider(b?.provider as string | undefined)) {
        const { minimaxH3BaseCreditsFromUrls, minimaxH3BaseCreditsFromDurations, minimaxH3BillableRefImageCount, MINIMAX_H3_FREE_INPUT_IMAGES } =
          await import("../ee/billing/minimax-h3-credits.js")
        const refVideos = Array.isArray(b.referenceVideoUrls) ? (b.referenceVideoUrls as unknown[]) : []
        const refImageCount = minimaxH3BillableRefImageCount({
          referenceImageUrls: referenceImagesAsSent(b, framesVideoReferences(b), frameSeatImageCap(b.provider as string, b.imageUrl !== undefined, b.endFrameUrl !== undefined)),
          firstFrameUrl: b.imageUrl,
          lastFrameUrl: b.endFrameUrl,
          referenceVideoUrls: refVideos,
          referenceAudioUrls: Array.isArray(b.referenceAudioUrls) ? (b.referenceAudioUrls as unknown[]) : undefined,
        })
        noteExtraReferenceImages(req, { count: refImageCount, free: MINIMAX_H3_FREE_INPUT_IMAGES })
        if (hasVideoRef || refImageCount > MINIMAX_H3_FREE_INPUT_IMAGES) {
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
          if (hasVideoRef && stashed) {
            await noteRefVideoPricing(req, {
              provider: b.provider as string,
              resolution: normResolution ?? "",
              outputDurationSec: h3PriceArgs.outputDurationSec,
              rawDuration: b.duration,
              referenceTaskType: req.videoNorm?.referenceTaskType,
              durationsSec: stashed,
              settlesToActual: false,
            })
          }
          dynamicBase = stashed
            ? minimaxH3BaseCreditsFromDurations({ ...h3PriceArgs, durationsSec: stashed })
            : await minimaxH3BaseCreditsFromUrls({ ...h3PriceArgs, referenceVideoUrls: refVideos })
        }
        // No ref videos and ≤5 images → the seeded duration composite prices it.
      }
      const bSel = applyDefaultVideoSelection({ provider: b?.provider as string | undefined, duration: b?.duration as number | string | undefined })
      const modelId = buildVideoCreditModelIdentifier(
        bSel.provider,
        req.videoNorm?.duration ?? bSel.duration,
        { sound: b?.sound as boolean | undefined, generateAudio: b?.generateAudio as boolean | undefined },
        "image-to-video",
        (b?.mode ?? b?.videoSize) as string | undefined,
        normResolution,
        hasVideoRef,
        sendsFramesBesideReferences(b),
      )
      // The seeded composite prices every run the dynamic branches above
      // did not; the add-ons stack on either base.
      const baseCost = dynamicBase ?? (await getModelCreditBaseCost(modelId)).creditCost
      const loopTrim = loopTrimOf(b as { loopTrim?: { enabled?: boolean; framesToTest?: number }; autoLoopTrim?: boolean })
      // Sized on the seconds the model renders (Auto: its ceiling, unset:
      // its own default) — the worker's settlement and the reconcile read
      // the same helper, so what is held here is what is refunded.
      // An audio-to-video run is sized on the length it sends (the worker's settlement reads the same).
      // A reference run on a model that renders it at one length (VEO 3.1 Lite) is sized on that length.
      const addon = loopTrimAddonCreditsFor(
        loopTrim, bSel.provider, req.drivingAudio ? req.drivingAudio.sentSec : b.duration as number | string | undefined,
        videoRequestRunReferences(b, bSel.provider, "image-to-video"),
      )
      const audioAddon = await voicedAudioAddonCredits(b)
      req.voicedAudioAddonHeld = audioAddon
      if (dynamicBase === undefined && autoDurationRunSettles(bSel.provider) && isAutoVideoDuration(req.videoNorm?.duration ?? bSel.duration)) {
        noteAutoDurationSettles(req)
      }
      noteAddon(req, "loop_trim_addon", addon)
      noteAddon(req, "voiced_audio_addon", audioAddon)
      // The expected cost covers the whole run: the add-ons ride on it too.
      const expectedBase = req.priceNotes?.expectedBase
      if (expectedBase !== undefined) noteExpectedBase(req, expectedBase + addon + audioAddon)
      return baseCost + addon + audioAddon
    }),
  },
}

export async function generateVideoRoutes(app: FastifyInstance) {
  app.post("/v1/generate-video", {
    // A retired video model named in `provider` (RETIRED_VIDEO_PROVIDERS) is told on every
    // answer that starts or replays its job, as a correction of `provider` and, by this route's
    // rule that every correction is in both, in `warnings` too (the request rewrite's answer net).
    config: { slowRoute: true, retiredModelNotice: { alsoInWarnings: true } },
    preHandler: [...generateVideoPricing.prechecks, creditGuard(generateVideoPricing.modelResolver, generateVideoPricing.opts)],
  }, async (req, reply) => {
    // Image inputs on their original files, never a CDN display rendition (lib/cdn-original-url.ts).
    const parsed = generateVideoBody.safeParse(withOriginalVideoImageUrls(req.body))
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }
    // A palette / moodboard direction is generate-image's: refused, not folded into nothing.
    const userDirectionRefused = userDirectionNotSupported(parsed.data.direction)
    if (userDirectionRefused) return reply.status(400).send(userDirectionRefused)

    const { audioUrl, prompt: rawPrompt, provider: rawProvider, generateAudio, duration: rawDuration, mode, sound, negativePrompt, motionPrompt, cfgScale, aspectRatio, multiShot, shots, elements, resolution, grokMode, videoSize, seed, cameraFixed, webSearch, nsfwChecker, generationType: rawGenerationType, autoLoopTrim, loopTrim: rawLoopTrim, enableTranslation, videoTrimStart, videoTrimEnd, characterVoices, dialogue, frameFit, frameDelivery, draft: rawDraft, keepOriginalSound } = parsed.data
    // Platform default when the request omits provider/duration — the SAME
    // helper the DAG payload builder uses, so the two paths cannot drift.
    const { provider, duration } = applyDefaultVideoSelection({ provider: rawProvider, duration: rawDuration })
    // A child job's own fields leave `parsed.data` here, so `input_data` never
    // records what was not honoured: the container is added back below by name
    // (absent on the mp4 path, which stays byte-identical), and the reword
    // opt-out is a no-op on this route.
    const outputFormat = seedance25OutputFormatFor(req, provider, parsed.data.outputFormat)
    delete parsed.data.outputFormat
    delete parsed.data.contentPolicyRewrite
    // Asked for by a plugin's engine child only; honoured below for a trusted
    // plugin child of the caller's own plugin job, ignored for anyone else.
    const deferSettlementRequested = parsed.data.deferSettlement === true
    delete parsed.data.deferSettlement
    // The requested reference task type leaves `parsed.data` too: the job
    // records and queues the RESOLVED one by name below, and nothing when none
    // is declared.
    const requestedTaskType = parsed.data.referenceTaskType
    delete parsed.data.referenceTaskType
    // Recomputed rather than read off `req` so the handler is correct even when
    // credits are disabled (community edition never runs the guard). Pure, so it
    // agrees with the preHandler by construction: the same reference media, read
    // from the reference arrays as sent (before the assembly below reshapes
    // them) and the pre-check's measurement.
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
    const adjustmentWarnings = reportedAdjustments.map((a) => ({
      code: "params_adjusted" as const,
      message: a.reason,
    }))
    if (reportedAdjustments.length > 0) {
      req.log.warn({ provider, adjustments: reportedAdjustments }, "[generate-video] snapped catalog-governed params")
    }
    let prompt = rawPrompt

    // Cinematic direction fold — catalog IDS → prompt text, server-side.
    //
    // Runs BEFORE the connected-reference assembly below because
    // `resolveVideoReferenceCore` FRAMES the body: the legacy format prepends
    // its "Use these characters:" block, hybrid prepends the lock lines and
    // APPENDS the canonical role phrases. Folding afterwards would strand the
    // scene/look description past the identity directives — a worse version of
    // the bug this channel exists to fix.
    //
    // No `subject`/`direction` → `composeVideoPromptText` returns `prompt` verbatim
    // (`undefined` included), so the flat path stays byte-identical (the
    // "backward-compatible: no connectedReferences → prompt + flat refs pass
    // through unchanged" oracle in generate-video.test.ts).
    // The provider clamp (`applyVideoNegativePrompt`) hard-slices the prompt
    // tail at this ceiling, ORDER-BLIND. The EFFECTIVE ceiling is not always the
    // model cap: for a provider without a native negative param the clamp folds
    // the negative in as a "\nAvoid: …" suffix and RESERVES room for it first
    // (`model-constants.ts`'s `room = promptMax - avoid.length`), so the base
    // prompt is cut at `cap - suffix`. `effectiveVideoPromptCeiling` is the one
    // mirror of that reservation, shared with text-to-video. It is the limit of
    // THIS run: a model that makes a run with frames and reference images apart
    // (Kling 3 Omni), or takes a shorter prompt beside reference pictures (Kling 4.5
    // Preview), takes that run's prompt by a limit of its own.
    const framesWithReferences = parsedSendsFramesBesideReferences({ ...parsed.data, provider, prompt: rawPrompt })
    const promptCeiling = effectiveVideoPromptCeiling(provider, negativePrompt, { referenceImages: videoRequestReferencePictureCount(parsed.data), framesWithReferences })

    // The FRAMING the cap is measured through. `resolveVideoReferenceCore` runs
    // AFTER the fold (see above) and ADDS the binding text — hybrid APPENDS the
    // canonical role phrases, so they land behind every folded hint and are the
    // first thing a tail cut destroys. Handing the composer this closure puts
    // that added text inside the shed's budget while leaving it un-sheddable:
    // the only thing the composer can drop is a clause it rendered itself.
    // Pure and cheap (no I/O), so calling it once per shed iteration is fine —
    // the real assembly below re-runs it on the settled body.
    //
    // Mirrors the assembly's own gate exactly: no `connectedReferences` → the
    // body is not framed at all, so the frame is identity.
    // A flat request whose prompt carries an editor token goes through the same
    // assembly (empty channels), so `{video:1}` binds exactly as on
    // /v1/text-to-video's flat path; with no token the body is untouched.
    const framesReferences = framesVideoReferences({ ...parsed.data, prompt: rawPrompt })
    const frameWithReferences = (body: string | undefined): string | undefined =>
      framesReferences
        ? assembleVideoConnectedReferences({
          prompt: body,
          provider,
          imageCapOverride: frameSeatImageCap(provider, parsed.data.imageUrl !== undefined, parsed.data.endFrameUrl !== undefined),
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

    const spokenLine = dispatchesVoicedVideo({ ...parsed.data, provider }) ? spokenLineDirective({ ...parsed.data, prompt: rawPrompt }, provider) : ""
    if (parsed.data.direction || parsed.data.subject) {
      // TRUNCATION ORDERING: pass the ceiling + the framing so the composer
      // shortens, then sheds its own hint clauses from the end of the text
      // (look clauses before motion, the subject last), instead of letting the
      // order-blind clamp sever a reference binding or the end of the prose.
      // A prompt that already fits is byte-identical to the capless fold.
      // Both catalog channels ride the one sheddable list, so a subject-only
      // fold is budgeted the same way.
      const composed = composeVideoPromptText(prompt, parsed.data.direction, undefined, {
        ...(parsed.data.subject !== undefined ? { subject: parsed.data.subject } : {}),
        // Lane-aware subject verbosity: a start frame carries identity (compact
        // name), a references-only run has only the prompt to say who it is (full).
        subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: parsed.data.imageUrl !== undefined }),
        cap: promptCeiling,
        // The line a character speaks in the clip follows the prompt (the worker
        // adds it), so the composer leaves it its room too.
        frame: spokenLine ? (body) => appendToVideoPrompt(frameWithReferences(body), "\n\n", spokenLine, { provider: undefined }) : frameWithReferences,
      })
      if (composed !== prompt) {
        // `input_data.userPrompt` records the SOURCE, never the render.
        // `buildJobInputData` only mirrors prompt→userPrompt when userPrompt is
        // unset, and it runs AFTER we overwrite parsed.data.prompt — so pin the
        // original submission here. The `?? ""` branch is load-bearing: a
        // direction- or subject-only run has no `prompt`, and without it the fold's OUTPUT
        // would be recorded as the user's own words. (A FULL shed folds nothing
        // and leaves `composed === prompt`, so it correctly pins nothing.)
        parsed.data.userPrompt ??= rawPrompt ?? ""
        prompt = composed
        parsed.data.prompt = prompt
      }
    }

    // Seedance 2 accepts unified inputs: pass every wired input (first/last frame,
    // reference image/video/audio) through unconditionally. The shared
    // resolveSeedance2Inputs (kie/video.ts::applySeedance2Params) is the single
    // decision point that derives the mode from whatever inputs arrive — there is
    // no mutual-exclusivity to enforce here. (The deprecated seedance2InputMode
    // body field is accepted-but-ignored for back-compat.)
    const imageUrl = parsed.data.imageUrl
    const endFrameUrl = parsed.data.endFrameUrl
    let referenceImageUrls = parsed.data.referenceImageUrls
    const referenceVideoUrls = parsed.data.referenceVideoUrls
    const referenceAudioUrls = parsed.data.referenceAudioUrls

    const loopTrim = loopTrimOf({ loopTrim: rawLoopTrim, autoLoopTrim })
    const userId = req.userId

    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    // Structured references (parity with generate-image). When present, assemble
    // them server-side via the shared video resolver — the SAME core the canvas
    // + orchestrator use — so a direct API/SDK run binds inline `{image:N}`
    // references to the right attached image. Absent → flat path untouched
    // (byte-identical to before). Runs BEFORE identity injection so that, when
    // both are set, the canonical-description suffix layers on top of the
    // assembled prompt (mirrors generate-image's ordering). A flat request whose
    // prompt carries an editor token is assembled too (see `framesReferences`).
    if (framesReferences) {
      const assembled = assembleVideoConnectedReferences({
        prompt,
        provider,
        imageCapOverride: frameSeatImageCap(provider, imageUrl !== undefined, endFrameUrl !== undefined),
        connectedReferences: parsed.data.connectedReferences ?? [],
        describedReferences: parsed.data.describedReferences,
        baseReferenceImageUrls: referenceImageUrls,
        referenceOrder: parsed.data.referenceOrder,
        referenceVideoCount: referenceVideoUrls?.length ?? 0,
        referenceAudioCount: referenceAudioUrls?.length ?? 0,
        referenceVideoCaptions: parsed.data.referenceVideoCaptions,
        referenceAudioCaptions: parsed.data.referenceAudioCaptions,
      })
      prompt = assembled.prompt
      referenceImageUrls = assembled.referenceImageUrls
      // Mirror the assembled values into parsed.data so buildJobInputData records
      // exactly what the worker receives.
      parsed.data.prompt = prompt
      parsed.data.referenceImageUrls = referenceImageUrls
    }

    // Truncation warning, measured on the ASSEMBLED prompt — the same string the
    // shed above budgeted for, and the one the provider clamp will actually cut.
    // (Before shedding existed this compared the pre-resolver body, which both
    // over-fired on runs the clamp never touched and missed every byte the
    // resolver added.) Reaching here means the overflow was UNSHEDABLE: prose or
    // bindings alone clear the ceiling, so the order-blind clamp is the last
    // resort. Still gated on the fold — the platform only owns the length on the
    // runs where it rendered the text — but that gate is now EITHER catalog
    // channel: a subject-only fold renders text the same way, so leaving it out
    // would make exactly those overflows clamp silently.
    if ((parsed.data.direction || parsed.data.subject) && prompt && prompt.length > promptCeiling) {
      req.log.warn(
        { provider, promptLength: prompt.length, promptCeiling },
        "[generate-video] assembled prompt exceeds the provider ceiling after shedding every hint; the tail will be clamped",
      )
    }

    // Identity injection — when enabled + a character is referenced, append
    // the canonical_description (with description fallback) plus an
    // identity-preserve suffix to the prompt. Off by default.
    if (parsed.data.injectCharacterContext && parsed.data.attachToCharacterId) {
      const { data: char } = await supabase
        .from("characters")
        .select("canonical_description, description, name")
        .eq("id", parsed.data.attachToCharacterId)
        .eq("user_id", userId)
        .is("deleted_at", null)
        .single()
      if (char) {
        const canonical = typeof char.canonical_description === "string" ? char.canonical_description.trim() : ""
        const desc = typeof char.description === "string" ? char.description.trim() : ""
        const identityText = canonical.length > 0 ? canonical : (desc.length > 0 ? desc : "")
        if (identityText.length > 0) {
          const base = (prompt ?? "").trim()
          // image-to-video prompt is optional — start from empty if absent.
          prompt = base.length > 0
            ? `${base}\n\n${identityText}\n\n${IDENTITY_PRESERVE_SUFFIX}`
            : `${identityText}\n\n${IDENTITY_PRESERVE_SUFFIX}`
          // Mirror the final prompt into parsed.data so buildJobInputData
          // captures it in jobs.input_data.
          parsed.data.prompt = prompt
          if (prompt.length > 2000) {
            req.log.warn(
              { characterId: parsed.data.attachToCharacterId, finalPromptLength: prompt.length },
              "[image-to-video] character context injection produced a long prompt; consider trimming canonicalDescription",
            )
          }
        }
      }
    }

    // B4b: apply any registered video PromptPolicy at the server-authoritative
    // final prompt (covers structured assembly, identity injection, and the
    // legacy verbatim path). Mirror into parsed.data so buildJobInputData records
    // exactly what the worker receives. No policy registered = identity.
    if (prompt !== undefined) {
      prompt = applyPromptPolicies({ prompt, negativePrompt: "", kind: "video" }).prompt
      parsed.data.prompt = prompt
    }

    // Ref-only exemption from the imageUrl requirement is CATALOG-driven, not a
    // hardcoded provider list: the run may proceed without a start frame when at
    // least one reference kind that is PRESENT is also CARRYABLE by the provider
    // (a positive VIDEO_REF_LIMITS_BY_PROVIDER cap for that kind). The previous
    // hardcoded (Seedance-2 | gemini-omni-video) pair 400'd every references-only
    // run for kling-3-omni / grok-i2v / happyhorse-ref2v once the catalog
    // advertised their image-ref caps — the References UI is catalog-driven, so
    // this guard must derive from the same source. Matching per KIND (not "any
    // cap") keeps the guard meaningful: refs the provider would silently drop
    // (e.g. audio-only refs on an images-only model) still 400 rather than
    // degrade into an unanchored generation the user didn't ask for.
    //
    // A lone END frame is read as one of those image references — ONE reading,
    // inside the image-kind clause — for the providers whose i2v path folds it
    // into reference_image_urls (videoProviderFoldsLoneEndFrame). Without that,
    // a closing-frame-only run 400'd here even though the worker would have
    // taken the frame happily, so callers duplicated the same picture into
    // referenceImageUrls just to pass the gate (studio.nodaro.ai#475).
    const refCaps = VIDEO_REF_LIMITS_BY_PROVIDER[provider]
    // Character references: provider support, the start-frame exclusion and the
    // shared input budget are ONE shared rule (`videoCharacterRefProblem`),
    // measured on the ASSEMBLED image list (after connectedReferences expansion)
    // and BEFORE the imageUrl gate below, so an unsupported model answers
    // "not supported" rather than a misleading "imageUrl is required".
    // On a one-budget model (Kling 4.0) a character whose portrait the editor
    // already seated in the reference images is ONE material: the runner turns
    // that seat into the subject. Count the seat once — the shared rule both
    // video routes read (lib/video-material-counts.ts).
    const materialCounts = videoMaterialCounts({ provider, characterReferences: parsed.data.characterReferences, referenceImageUrls, referenceVideoUrls })
    const characterProblem = videoCharacterRefProblem({
      provider,
      characterReferences: parsed.data.characterReferences,
      imageCount: materialCounts.imageCountForCharacterRule,
      videoCount: materialCounts.videoCountForCharacterRule,
      hasStartFrame: imageUrl !== undefined,
      hasEndFrame: endFrameUrl !== undefined,
      audioCount: referenceAudioUrls?.length ?? 0,
    })
    if (characterProblem) {
      return reply.status(400).send({ error: { code: characterProblem.code, message: characterProblem.message } })
    }
    // The description is subject text the prompt policies never see (it does not
    // join `prompt`): police it here and mirror into parsed.data so the queued
    // payload and the recorded input_data carry the policed text.
    const characterReferences = applyPromptPoliciesToCharacterReferences(parsed.data.characterReferences)
    if (characterReferences) parsed.data.characterReferences = characterReferences
    // Kling 4.0 Keyframes (and Omni Flash 1.2) take an end frame alone as the
    // last frame; Grok Imagine Video 1.5 needs its start image, so a lone end
    // frame stays a missing start frame there (videoProviderTakesLoneEndFrame).
    const foldsLoneEndFrame = endFrameUrl !== undefined && (videoProviderFoldsLoneEndFrame(provider) || videoProviderTakesLoneEndFrame(provider))
    // In-between frames (a `keyframes` model's references) stand in for the
    // start frame only where the endpoint runs from them alone.
    const refsReplaceStartFrame = (referenceImageUrls?.length ?? 0) > 0 && videoProviderRefsReplaceStartFrame(provider)
    const hasMultimodalRef =
      ((refCaps?.images ?? 0) > 0 && (refsReplaceStartFrame || foldsLoneEndFrame)) ||
      ((refCaps?.videos ?? 0) > 0 && (referenceVideoUrls?.length ?? 0) > 0) ||
      ((refCaps?.audio ?? 0) > 0 && (referenceAudioUrls?.length ?? 0) > 0) ||
      // Audio-to-video (LTX 2.5 Fast): the measured clip drives the picture, a start frame optional.
      req.drivingAudio !== undefined ||
      // Validated above: reaching here with characters means the provider takes them.
      (characterReferences?.length ?? 0) > 0

    // VEO picks its REFERENCE_2_VIDEO wire mode from an explicit generationType
    // (the kie/video.ts i2v branch otherwise falls back to `[imageUrl!]`, which
    // is [undefined] on a ref-only run), so a request with reference pictures
    // and no start frame is given it here: direct API/SDK callers need not know
    // the VEO-specific flag. A start frame beside pictures is given none, and
    // the runner seats the frame after the pictures. The rule is the one the
    // workflow's payloads and the editor's Run take
    // (`videoRunDeclaresReferenceMode` in `@nodaro/shared/models`).
    // `videoRunSendsAsReferences` reads a body with pictures and no mode as a
    // reference run BECAUSE of it: the lengths counted before the run (the Loop
    // Trim add-on, the free-credit limit) depend on it. Change the two together.
    const generationType = imageLaneGenerationType(provider, { generationType: rawGenerationType, imageUrl, referenceImageUrls })
    // Mirror into parsed.data so buildJobInputData records what the worker receives.
    if (generationType !== rawGenerationType) parsed.data.generationType = generationType as typeof rawGenerationType

    if (!imageUrl && generationType !== "REFERENCE_2_VIDEO" && !hasMultimodalRef) {
      // Two very different situations behind one old message. A model with NO
      // text-to-video mode genuinely needs an image and there is no other lane
      // to send the caller to; every other provider is simply on the wrong
      // endpoint. Membership is catalog-derived (VIDEO_PROVIDERS_REQUIRING_IMAGE),
      // so a new i2v-only model is covered the moment its catalog `modes` are
      // honest — never add a provider list here. The "image-to-video" lane tells
      // imageRequiredMessage that references ARE an alternative here for a
      // ref-capable model (we only reach this line with hasMultimodalRef false).
      if (videoProviderRequiresImage(provider)) {
        return reply.status(400).send(imageRequiredError(provider, "image-to-video", {
          referenceImages: (referenceImageUrls?.length ?? 0) > 0,
          endFrame: endFrameUrl !== undefined,
        }))
      }
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message:
            "imageUrl is required — this endpoint is the image-to-video lane. For a prompt-only run use POST /v1/text-to-video.",
        },
      })
    }

    // Kling 4.5 Preview's reference request needs a prompt. The prechecks pass a
    // promptless request that carries a field prompt text is written from; every
    // step that writes it has run by here (the direction fold, the reference
    // assembly, the identity injection, the prompt policies), so the settled
    // prompt and picture list are asked again, before the reservation.
    const kling45PromptProblem = kling45Problem(provider, parsed.data, { referencePictures: referenceImageUrls?.length ?? 0, prompt: prompt ?? "" })
    if (kling45PromptProblem) {
      return reply.status(400).send({ error: { code: "validation_error", message: kling45PromptProblem } })
    }
    // Vidu Q4's reference endpoint needs a prompt and an image — refused here,
    // before the reservation, rather than by the provider after it.
    const viduProblem = viduQ4InputProblem({
      provider,
      prompt,
      hasStartFrame: imageUrl !== undefined,
      referenceImageCount: referenceImageUrls?.length ?? 0,
      referenceAudioCount: referenceAudioUrls?.length ?? 0,
    })
    if (viduProblem) {
      return reply.status(400).send({ error: viduProblem })
    }
    // Kling 4.0's frame cap (Keyframes) and 15-material budget (Reference) —
    // refused here, before the reservation, rather than by KIE after it.
    const kling4Problem = kling4InputProblem({
      provider,
      durationSec: typeof normDuration === "number" ? normDuration : undefined,
      hasStartFrame: imageUrl !== undefined,
      hasEndFrame: endFrameUrl !== undefined,
      referenceImageCount: referenceImageUrls?.length ?? 0,
      // A video subject's clip seat is the subject, not one more video.
      referenceVideoCount: materialCounts.videoCountForCharacterRule,
      referenceAudioCount: referenceAudioUrls?.length ?? 0,
      // A character whose portrait already sits in the reference images (the
      // editor seats it there; the runner turns that seat into the subject) is
      // ONE material, not two.
      characterCount: materialCounts.unseatedCharacters,
    })
    if (kling4Problem) {
      return reply.status(400).send({ error: kling4Problem })
    }
    // A resolution that takes a start frame only (Grok Imagine Video 1.5 at
    // 1080p): refused here, before the job row and the reservation, rather than
    // by the provider after it. Judged on what the runner sends — the assembled
    // reference list (connected references joined), the end frame (a loop
    // included), the clip's in-between cap — after the start-frame gate above.
    const startFrameOnly = videoStartFrameOnlyProblem(provider, {
      resolution: normResolution,
      durationSec: normDuration,
      hasEndFrame: endFrameUrl !== undefined,
      inBetweenFrameCount: referenceImageUrls?.length ?? 0,
      nothingCharged: true,
    })
    if (startFrameOnly) {
      return reply.status(400).send({ error: { code: startFrameOnly.code, message: startFrameOnly.message } })
    }

    // Determine model identifier for credit check (supports variable pricing by duration/audio/resolution/video-ref/pictures)
    const isVoiced = dispatchesVoicedVideo(parsed.data)
    const modelIdentifier = drivingAudio ? drivingAudio.creditId : buildVideoCreditModelIdentifier(
      provider,
      normDuration,
      { sound, generateAudio },
      "image-to-video",
      mode ?? videoSize,
      normResolution,
      pricedReferenceVideoCount(provider, parsed.data) > 0,
      // The pictures as they are queued below, on the lane this run takes (`sendsFramesBesideReferences`).
      requestSendsFramesWithReferences({ provider, imageUrl, endFrameUrl, referenceImageUrls, frameDelivery: isVoiced ? undefined : frameDelivery }),
    )

    // B4c: a voiced run speaks in its cast's voices, so under a voice lock each
    // voice it will send must be one whose gender the platform can vouch for as
    // allowed (lib/voice-gender.ts), judged before the job row or any
    // reservation. Read exactly as the worker reads the queued job
    // (`voicesTheVoicedVideoSends`: the final prompt, the cast, the dialogue
    // model forwarded below), so a cast voice with no line is not judged and a
    // spoken one never slips through. Not voiced (the model cannot carry
    // dialogue): no voice is sent, nothing to judge. No lock: nothing is loaded
    // or read (`judgeVoicesUnderLock` imports the resolver only under a lock).
    if (isVoiced) {
      const voiceVerdict = await judgeVoicesUnderLock(
        voicesTheVoicedVideoSends({ prompt, dialogue, characterVoices, dialogueProvider: voicedDialogueProvider(characterVoices) }, provider),
        { userId },
      )
      if (!voiceVerdict.allowed) {
        return reply.status(400).send(voiceNotAvailableBody("A selected voice is not available on this deployment."))
      }
    }

    // A voiced run commits its audio add-on through its own lane, so it is
    // never deferred (the settle replays finalize's commit only).
    const deferSettlement = deferSettlementRequested && !isVoiced && await deferSettlementHonoured(req)
    const mcpClient = extractMcpClient(req.body)
    // job_type is required for the reconcile cron to finalise the job
    // correctly — `lib/reconcile/replicate.ts` reads job_type to dispatch
    // into the right VIDEO_TYPES bucket in job-finalize.ts. Without it,
    // reconcile defaults to "generate-image" and tries to upload an LTX
    // video as an image. Always "image-to-video" here — this route only
    // serves i2v; the t2v route is `/v1/text-to-video`.
    //
    // Race-proof INSERT: see generate-image.ts for the rationale. If a
    // concurrent caller already inserted with the same (user_id,
    // idempotency_key), the DB UNIQUE constraint catches it and we get
    // back the winner's row with `created: false`.
    let insertResult: { row: { id: string; input_data?: unknown }; created: boolean }
    try {
      insertResult = await insertJobIdempotent<{ id: string; input_data?: unknown }>(
        req,
        {
          workflow_id: extractWorkflowId(req.body),
          node_id: extractNodeId(req.body),
          force_private: extractForcePrivate(req.body) || undefined,
          user_id: userId,
          job_type: isVoiced ? "voiced-video" : "image-to-video",
          status: "pending",
          // R26: the normalized values are passed in rather than written back
          // onto `parsed.data` — the handler destructured above, so a mutation
          // would be invisible to every reader AND against the no-mutation rule.
          input_data: {
            ...buildJobInputData(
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
              // The pre-check's ffprobe of the reference clips: the settlement
              // (worker, or the reconcile cron) prices from the SAME numbers
              // the reservation did instead of probing again.
              ...(req.refVideoDurationsSec ? { refVideoDurationsSec: req.refVideoDurationsSec } : {}),
              // Only when honoured, so a reader can tell the child asked for mov.
              ...(outputFormat ? { outputFormat } : {}),
            },
            "image-to-video",
            ),
            // Server-only (a top-level `__` key no job read returns): finalize
            // reads it to keep this child's reservation held after it completes.
            ...(deferSettlement ? { [DEFER_SETTLEMENT_INPUT_KEY]: true } : {}),
          },
          ...(mcpClient ? { mcp_client: mcpClient } : {}),
        },
        req.idempotencyKey,
        // `input_data` rides back so a replay answers the STORED job's deferral.
        "id, input_data",
      )
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to create video generation job")
    }
    const job = insertResult.row

    if (!insertResult.created) {
      reply.header("X-Dedup-Hit", "1")
      // The stored job decides, never this request: a replay of a deferred child says so.
      return reply.code(200).send({ jobId: job.id, deduped: true, ...(storedDeferSettlement(job.input_data) ? { settlementDeferred: true } : {}) })
    }

    // Reserve credits
    const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    // Voiced-video gate: a voice spec only triggers the audio chain when the
    // model can carry dialogue (native_speech / audio_driven). Otherwise the
    // spec is dropped and the clip generates silently — we never fail it — but
    // we surface a non-fatal warning so the skip is never silent. The render-time
    // "no voice on this model" confirmation lives in studio (client-side, via the
    // same videoModelCanSpeakDialogue helper).
    const wantsVoice = voiceSpecPresent(parsed.data)
    const canVoice = videoModelCanSpeakDialogue(provider)
    // The SAME predicate `computeCredits` read, so a run reserved as a plain
    // composite (+ audio add-on) is exactly the run sent down this lane.
    // Credit addon the worker commits on top of the video provider cost (mirrors
    // loop-trim's extraNonProviderCredits). Computed here so the route owns all
    // billing math — from the function the guard priced it with, on the request
    // as it is sent — and the worker forwards it verbatim to finalize. What the
    // guard held for it rides beside it (see `voicedAudioAddonAmount`).
    const voicedAudioAddon = isVoiced
      ? await voicedAudioAddonAmount(provider, parsed.data as Record<string, unknown>)
      : 0

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add(isVoiced ? "voiced-video" : "image-to-video", {
      jobId: job.id,
      imageUrl,
      endFrameUrl,
      audioUrl,
      prompt,
      provider,
      generateAudio,
      duration: normDuration,
      mode,
      sound,
      negativePrompt,
      motionPrompt,
      cfgScale,
      aspectRatio: normAspectRatio,
      multiShot,
      shots,
      elements,
      resolution: normResolution,
      ...(normalized.fps !== undefined ? { fps: normalized.fps } : {}),
      // Audio-to-video: the runner takes the audio endpoint, sending `duration` (the measured length).
      ...(drivingAudio ? { audioToVideo: true } : {}),
      draft,
      ...(referenceTaskType ? { referenceTaskType } : {}),
      grokMode,
      videoSize,
      seed,
      cameraFixed,
      referenceImageUrls,
      referenceVideoUrls,
      referenceAudioUrls,
      characterReferences,
      keepOriginalSound,
      ...(videoRunsHdr(provider, parsed.data.dynamicRange) ? { dynamicRange: "hdr" } : {}),
      refVideoDurationsSec: req.refVideoDurationsSec,
      webSearch,
      nsfwChecker,
      generationType,
      loopTrim,
      frameFit,
      frameDelivery,
      enableTranslation,
      videoTrimStart,
      videoTrimEnd,
      ...(outputFormat ? { outputFormat } : {}),
      // `dialogueProvider`: the model the multi-speaker track renders on —
      // chosen HERE (the reservation above named its row) and passed through,
      // so the worker never re-derives what it was billed for.
      ...(isVoiced ? { characterVoices, dialogue, voicedAudioAddon, voicedAudioAddonHeld: req.voicedAudioAddonHeld, dialogueProvider: voicedDialogueProvider(characterVoices) } : {}),
      usageLogId,
    }))
    if (reply.sent) return

    // R27: BOTH exits disclose a snap. `warnings` keeps this route's existing
    // human-readable vocabulary; `adjustments` carries the SAME corrections in
    // the structured {field, from, to, reason} shape /v1/text-to-video returns
    // and the API docs define — the message string alone drops `field`/`from`/
    // `to`, so a client cannot tell WHICH lever moved without re-parsing prose.
    const structuredAdjustments = reportedAdjustments
    if (wantsVoice && !canVoice) {
      return {
        jobId: job.id,
        warnings: [
          {
            code: "voice_unsupported_for_provider",
            message: `The selected model (${provider}) can't voice dialogue; the clip was generated without voice. Use a VEO 3.x or Seedance-2 model for character voice.`,
          },
          ...adjustmentWarnings,
        ],
        ...(structuredAdjustments.length > 0 ? { adjustments: structuredAdjustments } : {}),
        ...(deferSettlement ? { settlementDeferred: true as const } : {}),
      }
    }
    // What a voiced run left out of its request (voicedRunPreHandler) is said beside them.
    const warnings = [...(req.voicedRunWarnings ?? []), ...adjustmentWarnings]
    // `settlementDeferred`: told to the plugin child that asked, so a deferral
    // that was not honoured is never silent (absent on every other answer).
    return {
      jobId: job.id,
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(structuredAdjustments.length > 0 ? { adjustments: structuredAdjustments } : {}),
      ...(deferSettlement ? { settlementDeferred: true as const } : {}),
    }
  })
}
