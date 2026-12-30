import type { PluginSceneArtifactToolkit } from "./scene3d-artifact-contract.js"
export type * from "./scene3d-artifact-contract.js"
/**
 * Plugin contract v1 — the interface boundary between this app repo's
 * private-plugin loader (`backend/src/lib/private-plugins/`, Stage 1 Tasks
 * 8-9) and plugins published from the private `nodaroai/nodaro-cloud-plugins`
 * repo (package `@nodaroai/cloud-plugins`).
 *
 * This file is a CANONICAL COPY of that repo's `src/contract.ts` (same
 * names, same shapes — kept in sync by hand; Stage 1 has no automated sync,
 * a later stage may publish the contract as a tiny shared type-only package
 * to remove this duplication). It exists here so the loader (`load.ts`) and
 * toolkit (`toolkit.ts`, Task 9) can be typed without a runtime dependency on
 * the proprietary plugin package, which community/business builds — and
 * this file's own `tsc --noEmit` — never install.
 *
 * Every shape below is a STRUCTURAL mirror of a real export in this repo —
 * see the per-member comments, and `.superpowers/sdd/task-2-report.md` for
 * the exact file:line each one was derived from. Structural typing (not a
 * shared package) is the compatibility mechanism: this app's `buildToolkit()`
 * assembles a real object from its own modules and hands it to plugins as
 * `PluginToolkit`; TypeScript accepts it as long as the shapes line up.
 * `CONTRACT_VERSION` is the drift guard — this app's loader refuses to load
 * a plugin module whose `contractVersion` doesn't match.
 *
 * Toolkit evolution is additive-only (new groups/members may be added; never
 * remove or narrow an existing member without bumping CONTRACT_VERSION).
 *
 * Two deliberate departures from the plugin repo's copy: (1) `PluginAudioFxOptions
 * .preset` is typed as the real `AudioFxPreset` (`@nodaro/shared`) here
 * instead of structural `string` — this app has `@nodaro/shared` natively,
 * so there's no reason to widen it. Still structurally compatible with the
 * plugin repo's `string` version at the call boundary (a narrower type is
 * always assignable to the wider one). (2) `PromptTable`'s doc comment names
 * this repo's `ee/pipelines/llms/prompt-registry.ts` as "here" and its
 * counterpart as "the plugin repo" — the plugin repo's copy of that same
 * comment necessarily flips those two references, same vantage-point pattern as this header comment.
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify"
import type { ZodError, ZodType } from "zod"
import type { AudioFxPreset } from "@nodaro/shared/media"
import type { PresetSettings } from "@nodaro/shared/organizations"
import type { SurroundDirection } from "@nodaro/shared/entities"
import type { PluginScene3DEngine, PluginStageToolkit } from "./scene3d-contract.js"
import type { FrameFit, FrameDelivery } from "@nodaro/shared/video"
import type { SeedanceReferenceTaskType } from "@nodaro/shared/models"
import type { ExternalWalletDenyReason, ExternalWalletOffer } from "@nodaro/shared/credits"
import type { Edl, EdlRegion, EdlSegment } from "@nodaro/shared/edl"
import type { AlternateRouteJobType } from "../alternate-route-request.js"
import type { CastSwapSteps, TextStepSetting } from "../cast-swap-steps.js"
import type {
  PluginAccountSecretsToolkit,
  PluginDaemon,
  PluginDaemonClientToolkit,
  PluginRedisLeaseToolkit,
  PluginTriggersToolkit,
} from "./daemon-contract.js"
import type { ContentChecker, ContentCheckSupplier } from "./content-check-contract.js"
export type * from "./scene3d-contract.js"
export type * from "./daemon-contract.js"
export type * from "./content-check-contract.js"

// ============================================================================
// Job / handler shapes
// ============================================================================

/**
 * Structural mirror of the subset of BullMQ's `Job` that a plugin handler
 * consumes: `job.data` (raw payload) and `job.updateProgress` (passed
 * straight through to `tk.jobs.setJobProgress` / `tk.jobs.withProgressRamp`).
 * Mirrors the `job` parameter of `HandlerFn` (`backend/src/workers/shared.ts`:
 * `(job: Job, ctx: JobContext) => Promise<void>`, which a CORE handler may also
 * carry an optional `livenessBudgetMs(job)` on — core-only, not part of this
 * contract: plugin handlers keep the pre-task heartbeat's default cap) and
 * the `job.data as {...}` access pattern used by core worker handlers (see
 * any handler in `backend/src/workers/handlers/`).
 *
 * The plugin package (`@nodaroai/cloud-plugins`) never imports `bullmq` —
 * this app's loader/worker passes a REAL bullmq `Job` across the plugin
 * boundary, which satisfies this interface structurally (it has both
 * members, plus many more the plugin doesn't need).
 *
 * Additive: `attemptsMade`/`opts.attempts` (also real BullMQ `Job` members)
 * are exposed so a handler can compute final-attempt status itself, mirroring
 * the inputs to `isFinalJobAttempt` (`workers/shared.ts:51-53`) — needed by
 * generate-video-pro's partial-commit-on-exhaustion path.
 */
export interface PluginJob {
  readonly data: unknown
  updateProgress(progress: number): Promise<void>
  /** BullMQ `Job#attemptsMade` — how many attempts have already run. */
  readonly attemptsMade: number
  /** BullMQ `Job#opts`, narrowed to the one field `isFinalJobAttempt` reads. */
  readonly opts: { attempts?: number }
}

/**
 * Structural mirror of `JobContext` (`backend/src/workers/shared.ts`).
 */
export interface PluginHandlerCtx {
  jobId: string
  jobUserId: string | undefined
  usageLogId: string | null | undefined
  shouldWatermark: boolean
}

/**
 * Structural mirror of `HandlerFn` (`backend/src/workers/shared.ts`).
 *
 * HOW A HANDLER FAILS A JOB — the video worker reads these OWN PROPERTIES off
 * the error a handler throws (duck-typed, because a class does not survive the
 * plugin boundary):
 *
 * - `contentPolicyClass: "copyright" | "likeness" | "safety"` (top-level error
 *   only) — a provider content-policy block: the attempt is final, the job is
 *   refunded and `jobs.error_hint` becomes `{ kind: "safety-block", class, … }`.
 *   A `safety` block's `error_message` is the host's generic safety sentence
 *   ("…Try adjusting the prompt or the input image.") unless the error also
 *   carries `userSafeMessage: true`.
 * - `userSafeMessage: true` (strict `true`, an own property of the TOP-LEVEL
 *   error; a marker on a `cause` does not count) — the handler vouches that
 *   the error's `message` is a fixed sentence fit to show the user, so a
 *   `safety` block keeps it as `error_message` (the hint is unchanged). For a
 *   run whose prompt the user never wrote (a trend preset), where the generic
 *   advice is wrong. Never put provider text, URLs or hidden inputs in a
 *   marked message. Copyright/likeness blocks and plain failures already keep
 *   the handler's message. Honoured only for a job type a plugin serves.
 *   ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump): an older host ignores it and
 *   writes the generic sentence.
 * - `failureHint: { kind: "credits", code }` (on the error or its `cause`
 *   chain) — a child job's credit reservation was refused; written to
 *   `error_hint` as a credits hint (`code` a lowercase snake_case token).
 *   With `code` `external_wallet_denied` it may also carry what a
 *   deployment's external wallet said, as the refused 402 body names it
 *   (`reason`, and `offer` with `actionUrl`): the host keeps them only as
 *   `@nodaro/shared/credits` `externalWalletRefusalOf` reads them, and the
 *   app offers the step where the run failed. ADDITIVE-OPTIONAL: an older
 *   host keeps `kind` and `code` only.
 * - `deterministic: true` (error or `cause` chain) — the refusal is a pure
 *   function of the job's inputs: final now, no queue retry.
 * - `inputVideoRefused: true` (error or `cause` chain) — the provider refused
 *   the job's INPUT VIDEO. Honoured only when the job's payload sent a video
 *   (`videoUrl`, `referenceVideoUrl` or `referenceVideoUrls`): final now, and
 *   `error_hint` names it — `subject: "input_video"` on a safety-block hint, or
 *   `{ kind: "input-refused", subject: "input_video" }` with no content class.
 * - `inputImageRefused: true` (error or `cause` chain) — the provider refused
 *   one of the job's INPUT IMAGES as possibly copyrighted. Honoured only on a
 *   `copyright` block: `error_hint` then carries `subject: "input_image"`.
 *   ADDITIVE-OPTIONAL.
 * - `promptRefused: true` (error or `cause` chain) — the provider's own words
 *   named the PROMPT in a content block: `error_hint` then carries
 *   `subject: "prompt"`, unless a named input wins. ADDITIVE-OPTIONAL.
 * - `audioRefused: true` (error or `cause` chain) — the provider's own words
 *   blamed the GENERATED AUDIO in a content block: `error_hint` then carries
 *   `subject: "audio"`, unless a named input or the prompt wins. ADDITIVE-OPTIONAL.
 * - `requestRefused: true` (error or `cause` chain) — the provider refused the
 *   request as it was sent, so the same inputs fail again: `error_hint` is
 *   `{ kind: "request-refused" }`, with `subject: "input_video"` when
 *   `requestRefusedSubject: "input_video"` sits beside the flag. ADDITIVE-OPTIONAL.
 */
export type PluginHandlerFn = (job: PluginJob, ctx: PluginHandlerCtx) => Promise<void>

// ============================================================================
// tk.providers — backend/src/providers/{elevenlabs,replicate}/*
// ============================================================================

/** Mirrors `VoiceChangerOptions` (`providers/elevenlabs/voice-changer.ts`). */
export interface PluginVoiceChangerOptions {
  modelId?: string
  removeBackgroundNoise?: boolean
  stability?: number
  similarityBoost?: number
  style?: number
  useSpeakerBoost?: boolean
  seed?: number
}

/** Mirrors `AudioSeparationResult` (`providers/provider.interface.ts`). */
export interface PluginAudioSeparationResult {
  vocals?: string
  instrumental?: string
  drums?: string
  bass?: string
  other?: string
  guitar?: string
  piano?: string
  cost: number | null
}

/**
 * Mirrors the options object `textToVideo`/`imageToVideo` accept
 * (`providers/kie/video.ts`), narrowed to the fields generate-video-pro uses.
 */
export interface PluginVideoGenOptions {
  resolution?: string
  generateAudio?: boolean
  referenceImageUrls?: string[]
  referenceVideoUrls?: string[]
  /** Seedance-2 r2v reference audio (max 3) — the gvp plugin sends it on
   *  EVERY segment for consistent conditioning across the stitch. */
  referenceAudioUrls?: string[]
  /** Closing (last) frame — threaded to imageToVideo's POSITIONAL end-frame
   *  param (Seedance-2 resolver builds the closing-frame hint). Sent by the
   *  gvp plugin for the FINAL segment only. */
  endFrameUrl?: string
  /** Start/end FRAME handling — additive-optional (2026-09-16). Absent means
   *  the platform defaults, which is what every plugin gets today: the frame is
   *  resized to the model's measured output canvas and delivered as a frame
   *  (or, on the Seedance 2.0 family, as a bound reference). A plugin only
   *  needs these to OPT OUT — e.g. an engine that has already sized its own
   *  anchors passes `frameFit: "original"`. Mirror in the plugins repo's
   *  contract.ts before a plugin can send them. */
  frameFit?: FrameFit
  frameDelivery?: FrameDelivery
  /** Seedance Draft — additive-optional (no CONTRACT_VERSION bump; gate on
   *  `tk.capabilities?.seedanceDraft === true`, an older host ignores it). On a
   *  draft-capable model (`isSeedanceDraftCapable`) the render is a 480p DRAFT
   *  (resolution is forced to 480p) whose task id `finalizeSeedanceDraft`
   *  re-renders as the same take at 1080p. Ignored on any other model. The
   *  caller prices the draft as the 480p run it is. */
  draft?: boolean
  /** Invoked with the provider task id as soon as it exists. The pro engine
   * checkpoints it; jobs.provider_task_id is NEVER written (spec §6 linchpin).
   * A routed segment's id is the route's own (`alt:…`): `getVideoTaskStatus`
   * reads it through the route. */
  onTaskCreated?: (taskId: string) => void | Promise<void>
  /**
   * ADDITIVE-OPTIONAL (`tk.capabilities.alternateRouteV2`). The run's routing
   * decision as its pricing returned it (`route.token` of
   * `computeGenerateVideoProPricing` / `computeEditVideoProPricing`): a
   * Seedance 2.x segment sent with it runs on that route — never the default
   * one — and its result carries `routed`. Absent: the default route.
   */
  routeToken?: string
  /**
   * ADDITIVE-OPTIONAL, required with `routeToken`: the segment's own key,
   * stable across a resume (e.g. `seg-3`). The host records each start under
   * it before the call, so a crash between the start and `onTaskCreated`
   * never starts a second paid task for the same segment (the segment then
   * fails instead), and records the segment's billed cost on the parent.
   */
  routeSegmentKey?: string
}

/**
 * Mirrors the resolved-generation shape `textToVideo`/`imageToVideo` return
 * (`providers/kie/video.ts`).
 */
export interface PluginVideoGenResult {
  url: string
  taskId?: string
  /**
   * ADDITIVE-OPTIONAL. A segment that ran on the alternate route (sent with a
   * `routeToken`): what the route billed, and the credits that charge is (the
   * host's one rule, markup included). A parent settles its routed segments
   * from these.
   */
  routed?: { costUsd: number | null; chargedCredits: number | null }
}

/**
 * ADDITIVE-OPTIONAL on the result of `computeGenerateVideoProPricing` and
 * `computeEditVideoProPricing` (`tk.capabilities.routedRuns`): present when
 * the admin routed the model for that service and the route takes the run.
 * Every figure is CHARGED credits (markup applied by the host); the plugin
 * does no routed arithmetic. The run:
 *   1. holds it with `tk.http.reserveRoutedRun(req, reply, jobId, route)`
 *      (never `reserveCreditsForJob`), which returns the run `token`;
 *   2. sends every segment with `routeToken: token` and its own stable
 *      `routeSegmentKey`;
 *   3. settles with `tk.jobs.settleRoutedRun(usageLogId, jobId, token)` (never
 *      `commitJobCredits`): the host charges the fee plus each segment from
 *      the parent's route ledger.
 * Absent: the default pricing, as always.
 */
export interface PluginRoutedRunPricing {
  /** The signed pricing (not a send token): what `reserveRoutedRun` holds. */
  readonly quote: string
  /** Each segment's routed price, charged credits, in segment order (display). */
  readonly segmentChargedCredits: readonly number[]
  /** The run's own fee, charged credits. */
  readonly feeChargedCredits: number
  /** Keyframes: the worst-case anchor images, charged credits (held; settled at the count generated). */
  readonly anchorChargedCredits?: number
  /** fee + every segment, charged credits: what the run holds. */
  readonly reserveChargedCredits: number
  /** Present on a workflow run's `proPricing.route` only: the host already held it and bound this send token. */
  readonly token?: string
}

/**
 * Mirrors the options `generateImage` (`providers/router.ts`) accepts, folded
 * into one bag: `referenceImageUrls` maps to the router's positional param;
 * `aspectRatio`/`resolution`/`negativePrompt` map onto the snake_case
 * `extraParams` composition (`workers/handlers/image-ai.ts`); `onTaskCreated`
 * maps to `ReconcileOpts.onTaskCreated` (same adapter as
 * `PluginVideoGenOptions.onTaskCreated` — the engine checkpoints the task id;
 * `jobs.provider_task_id` is NEVER written by this path). ADDITIVE
 * (2026-08-03, gvp keyframes anchors).
 */
export interface PluginImageGenOptions {
  referenceImageUrls?: string[]
  aspectRatio?: string
  resolution?: string
  negativePrompt?: string
  onTaskCreated?: (taskId: string) => void | Promise<void>
}

/**
 * Mirrors the resolved-generation subset of `RouteResult`
 * (`providers/router.ts`) exposed for image generation — url plus the
 * provider task id (`RouteResult.kieTaskId`; image-lane providers don't
 * populate it today, so rely on `onTaskCreated` for checkpointing). ADDITIVE
 * (2026-08-03).
 */
export interface PluginImageGenResult {
  url: string
  taskId?: string
}

/**
 * Mirrors `SunoGenerateParams` (`providers/kie/suno-client.ts`) for the two
 * modes the plugin lanes use. ADDITIVE (2026-08-04, gvp keyframes music
 * post-mux); CUSTOM MODE added 2026-08-19.
 *
 * DESCRIPTION MODE (no `title`) is the original lane: `prompt` is a brief, the
 * model invents the song, and `durationSec` is advisory only (Suno's duration
 * is custom-mode-gated; the caller cuts to exact length with ffmpeg).
 *
 * CUSTOM MODE (a `title` is supplied) changes what the fields MEAN: `prompt`
 * becomes the EXACT LYRICS, `style` carries the musical description, and
 * `duration` is honoured (V6 family). Measured on a scat-ensemble recast: in
 * description mode with `instrumental: false`, Suno reads our prose as the
 * song's SUBJECT — a brief describing "singers swaying and tapping feet" came
 * back singing "step-step sway on through … feet go tap" in English. A source
 * whose vocal is non-lexical (scat, vocables, a wordless hook) can only be
 * reproduced by handing those syllables over as lyrics, which is what custom
 * mode is for.
 */
export interface PluginMusicGenOptions {
  /** Style tags riding alongside the brief ("cinematic orchestral, 120 BPM").
   *  In custom mode this is Suno's `style` — the musical description, ≤1000
   *  chars on V6 / V4_5+ / V5 / V5_5 (the wrapper trims). */
  style?: string
  /** Default TRUE — scores ride instrumental; voices live in the video. */
  instrumental?: boolean
  /** Advisory target seconds — EXCEPT in custom mode on the V6 family, where it is the
   *  provider's own `duration` (clamped to the documented 10–360s) and the
   *  track is actually generated that long. */
  durationSec?: number
  /**
   * SUPPLYING A TITLE SELECTS CUSTOM MODE (≤80 chars, trimmed not rejected —
   * a title is metadata and losing a track over it would be absurd). Custom
   * mode additionally REQUIRES `style`; a title without one falls back to
   * description mode rather than sending a request the provider will refuse.
   */
  title?: string
  /**
   * The vocal gender to sing in, sent as Suno's own `vocalGender` ("male" or
   * "female"; absent or "" = the provider's choice). ADDITIVE-OPTIONAL (no
   * CONTRACT_VERSION bump): an older host ignores it. This is where the
   * deployment's prompt policy reaches the provider: send the `vocalGender`
   * that `tk.prompts.applyPolicies` returned for this music prompt (a policy
   * may force one). Forwarded as given in both modes, as the platform's own
   * music lane sends it; the host applies no policy of its own here, so a
   * plugin that polices its prompt polices it exactly once.
   */
  vocalGender?: string
  /**
   * Styles to steer away from, sent as Suno's own `negativeStyle` (absent or
   * "" = none). ADDITIVE-OPTIONAL: an older host ignores it. For the prompt
   * policy: send the `negativePrompt` that `tk.prompts.applyPolicies`
   * returned for this music prompt (a policy may add terms to it). Forwarded
   * as given in both modes, and never policed again here.
   */
  negativeStyle?: string
  onTaskCreated?: (taskId: string) => void | Promise<void>
}

/** First track of the Suno result (`SunoTaskResult.tracks[0]`) — url +
 *  reported seconds + the provider task id for checkpointing. */
export interface PluginMusicGenResult {
  url: string
  durationSec?: number
  taskId?: string
}

/**
 * Mirrors the speech-model capability sheet `ModelCatalogEntry.tts` in the
 * HOST's `@nodaro/shared` (app `packages/shared/src/model-catalog.ts`),
 * narrowed to what a plugin reads. The host answers from ITS copy of the
 * catalog — the plugin package's own `@nodaro/shared` pin lags the app's by
 * whole releases, so a plugin must never read model capability from it.
 */
export interface PluginTtsCapabilities {
  /** Per-request character cap. */
  maxChars: number
  /** Voice-setting levers the model honours ("stability", "similarity", "style", "speed", "speakerBoost"). */
  levers: readonly string[]
  /** ISO 639-1 codes offered for the model (`fil` has no two-letter code). A curated list. */
  languages: readonly string[]
  /** The model performs inline `[audio tags]`. */
  audioTags: boolean
}

export interface PluginProvidersToolkit {
  /** Mirrors `directVoiceChanger` (`providers/elevenlabs/voice-changer.ts`). */
  directVoiceChanger(
    audioBuffer: Buffer,
    voiceId: string,
    options?: PluginVoiceChangerOptions,
  ): Promise<Buffer>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * Voices `text` with one ElevenLabs voice and returns the stored file and its
   * measured length. Mirrors the text-to-speech worker's direct ElevenLabs call
   * (`workers/handlers/audio-ai.ts`), stored under the job's key (`jobId`) and
   * counted to the user's storage quota (`userId`). Never enables the
   * default-voice fallback: a missing voice fails the step, and no other voice
   * is tried. `voiceType` is accepted for the contract and not forwarded.
   */
  textToSpeech?(
    text: string,
    opts: {
      model: string
      voiceId: string
      voiceType?: string
      languageCode?: string
      jobId: string
      userId: string
    },
  ): Promise<{ audioUrl: string; durationSec: number }>
  /**
   * The HOST's capability sheet for a text-to-speech model id (e.g.
   * "elevenlabs-v4"), or `undefined` when the id is not a text-to-speech model.
   * Read from the app's own `@nodaro/shared` — see `PluginTtsCapabilities`.
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it; an older host
   * has no such member and the caller falls back to its own table.
   */
  ttsCapabilities?(providerId: string): PluginTtsCapabilities | undefined
  /**
   * Mirrors `ReplicateAudioSeparationProvider#separateAudio`
   * (`providers/replicate/audio-separation.ts`), exposed as a plain
   * function — this app's toolkit assembly (`toolkit.ts`, Task 9) wraps
   * `new ReplicateAudioSeparationProvider().separateAudio(...)`.
   */
  separateAudio(
    audioUrl: string,
    opts: { mode: "vocal_instrumental" | "stems"; quality: "auto" | "fast" | "best" },
    reconcileOpts?: { onTaskCreated?: (taskId: string) => Promise<void> },
  ): Promise<PluginAudioSeparationResult>
  /** Mirrors `textToVideo` (`providers/kie/video.ts`). */
  textToVideo(
    prompt: string,
    model: string,
    durationSec: number,
    aspectRatio: string,
    options?: PluginVideoGenOptions,
  ): Promise<PluginVideoGenResult>
  /** Mirrors `imageToVideo` (`providers/kie/video.ts`). */
  imageToVideo(
    imageUrl: string,
    prompt: string,
    model: string,
    durationSec: number,
    aspectRatio: string,
    options?: PluginVideoGenOptions,
  ): Promise<PluginVideoGenResult>
  /**
   * Mirrors `videoUpscale` (`providers/router.ts`) — Topaz/VEO video
   * enhancement. Returns the provider's hosted result URL; the caller
   * re-hosts under its own deterministic key.
   */
  videoUpscale(
    videoUrl: string,
    model: string,
    upscaleFactor?: "1" | "2" | "4",
  ): Promise<{ url: string }>
  /**
   * Seedance 2.5 Draft finalize (`providers/kie/seedance-draft.ts`): re-render
   * the draft whose provider task id is `draftTaskId` as the SAME take at
   * 1080p, at the draft's own length. Nothing creative is re-sent. An expired
   * or unknown draft (drafts are kept about 7 days) rejects with a
   * `DeterministicJobError`-shaped error carrying a user-facing message. The
   * caller owns pricing (`tk.http.computeSeedanceDraftFinalizePricing`) and must
   * only pass a task id of a draft it rendered for the same user.
   *
   * OPTIONAL (additive-contract convention, no CONTRACT_VERSION bump): absent →
   * the app predates it; feature-guard with `?.`.
   */
  finalizeSeedanceDraft?(
    draftTaskId: string,
    options?: { onTaskCreated?: (taskId: string) => void | Promise<void> },
  ): Promise<PluginVideoGenResult>
  /**
   * Mirrors `imageUpscale` (`toolkit.ts` composition over
   * `providers/router.ts#editImage`) — Topaz image enhancement at a FIXED 2x
   * factor. The wrapper VERIFIES the result is the same frame (2x dims +
   * pixel alignment, `plate-gate.ts`) and re-hosts the verified bytes on R2,
   * so the returned URL is durable and gate-passed; a gate failure rejects.
   */
  imageUpscale(
    imageUrl: string,
    model: string,
  ): Promise<{ url: string }>
  /**
   * Mirrors `generateImage` (`providers/router.ts`) — provider-routed image
   * generation, folded to one options bag (`PluginImageGenOptions`; the
   * toolkit maps its fields onto the router's positional refs + snake_case
   * `extraParams`). Added for the gvp keyframes render method (2026-08-03):
   * the engine generates per-scene start/end anchor frames, hosts them, and
   * rides them as i2v start/end inputs — scenes re-render independently
   * instead of chaining continuation tails.
   *
   * OPTIONAL (additive-contract convention): absent → the app predates this
   * member; callers feature-guard (keyframes runs respond 503 "backend update
   * required" rather than crashing).
   *
   * Never runs a model served only by a route (`routeOnly`, decided
   * 2026-12-21): such a model runs only on a job the route was decided for, so
   * the call throws at once (no request is sent) with an error marked final.
   */
  generateImage?(
    prompt: string,
    model: string,
    options?: PluginImageGenOptions,
  ): Promise<PluginImageGenResult>
  /**
   * Mirrors `sunoGenerate` (`providers/kie/suno-client.ts`) reduced to ONE
   * track from a prose brief — the gvp keyframes music lane (spec point 7):
   * the engine renders the plan's music brief as a single instrumental
   * track, cuts it to the stitched length, and muxes it AFTER finalize.
   * Music is never conditioned into the video model (Seedance mode
   * exclusivity), which is exactly why this is a separate audio-lane member
   * and not a video option.
   *
   * OPTIONAL (additive-contract convention): absent → the app predates this
   * member; callers feature-guard (music degrades to none, never crashes).
   */
  generateMusic?(
    prompt: string,
    options?: PluginMusicGenOptions,
  ): Promise<PluginMusicGenResult>
  /**
   * Mirrors the single-shot KIE record-info query the reconcile system polls
   * — `pollKieTask` (`providers/kie/client.ts`) called with `maxAttempts=1`,
   * the same call `lib/reconcile/kie.ts`'s `singlePoll` makes for
   * `provider_kind: "kie-standard"` rows — exposed as a plain function so the
   * pro engine can reconcile an in-flight checkpointed segment task on
   * resume. A `KieError` with `isUpstreamFailure` set (`isUpstreamKieFailure`,
   * same module) maps to `"failed"`; any other rejection (still generating,
   * network blip, single-attempt timeout) maps to `"processing"`.
   *
   * `contentPolicy: true` rides the failed state when the KieError carries
   * the content-screen flag — the plugin resume then goes rewrite-first
   * instead of resubmitting the rejected bytes (plugins ≥ 0.146.0; older
   * plugins ignore the extra field). Emitted only when true.
   */
  getVideoTaskStatus(taskId: string): Promise<{
    state: "processing" | "succeeded" | "failed"
    videoUrl?: string
    contentPolicy?: boolean
    /** ADDITIVE-OPTIONAL: a routed segment's (`alt:r:` id) billed cost and the credits it charges (null while the route has reported no verified bill: the segment is then charged nothing yet and the run's settlement stays pending, with an alert); recorded on the parent's route ledger by the host. */
    routed?: { costUsd: number | null; chargedCredits: number | null }
  }>
  /**
   * Mirrors `downloadYouTubeVideo` (`providers/video/youtube-video.ts`),
   * narrowed to the three fields the video-analysis worker passes. Downloads
   * (yt-dlp, UA-spoofed + client-ladder) to `outPath`, size-capped by
   * `maxFilesizeBytes`. SSRF-gated internally (throws `YtUrlNotAllowedError`
   * on a non-allowlisted host). Like every import of a link it passes the
   * host's import gate first — the account's measures and the site's policy;
   * the plugin lane is exempt from the declaration (see `confirmationId`) —
   * and rejects with the gate's refusal before anything is fetched.
   */
  downloadYouTubeVideo(opts: {
    url: string
    outPath: string
    maxFilesizeBytes?: number
    /**
     * Accepted and ignored: a plugin's own download is exempt from the
     * content rights declaration (the host's import gate never reads or
     * spends a confirmation for the plugin lane, with the deployment's
     * `content_rights_required` on or off). Kept so a plugin built against an
     * older host, which checked and spent it, still passes it without error.
     */
    confirmationId?: string
  }): Promise<void>
  /**
   * Mirrors `ytMetadataProbe` (`providers/video/youtube-video.ts`) — yt-dlp
   * metadata-only probe (duration/title/live). Throws `YtUrlNotAllowedError`
   * on a non-YouTube host; other failures reject with a plain Error.
   */
  ytMetadataProbe(url: string): Promise<{
    durationSec: number | null
    title: string | null
    isLive: boolean
  }>
  /**
   * Mirrors the `YtUrlNotAllowedError` CLASS (`providers/video/youtube-video.ts`)
   * — the app passes its REAL constructor so the plugin can
   * `err instanceof tk.providers.YtUrlNotAllowedError` across the module
   * boundary (both members above throw instances of it).
   */
  YtUrlNotAllowedError: new (message?: string) => Error
  /**
   * Mirrors `socialPostOf` (`providers/video/social-post-video.ts`): the
   * canonical link when `url` is ONE post on a platform the hardened lane
   * fetches (YouTube, TikTok, Instagram, X, Facebook), else null — a profile,
   * a channel, a story or a share short link is not. Optional: absent on an
   * older host.
   */
  socialPostVideoUrl?(url: string): string | null
  /**
   * Mirrors `probeSocialPostVideo`: the post's length and whether it is live,
   * before anything is paid for. Throws `YtUrlNotAllowedError` for a link
   * `socialPostVideoUrl` refuses. Optional: absent on an older host.
   */
  probeSocialPostVideo?(url: string, opts?: { signal?: AbortSignal }): Promise<{
    durationSec: number | null
    title: string | null
    isLive: boolean
  }>
  /**
   * Mirrors `downloadSocialPostVideo`: the hardened fetch of one post's video
   * (that platform's extractors only, no live stream, nothing past
   * `maxDurationSec`, a size cap, one wall-clock limit, a minimal child
   * environment). Throws `YtUrlNotAllowedError` for a link
   * `socialPostVideoUrl` refuses. A fetch that must not be retried rejects
   * with an Error whose `name` is `"YtDlpHaltError"` and whose `reason` is
   * `"refused"` (live, or past `maxDurationSec`), `"aborted"`,
   * `"out_of_time"` or `"too_much_output"` — match it by that shape; the class
   * lives in the host. Optional: absent on an older host. Passes the host's
   * import gate first, like `downloadYouTubeVideo` (see `confirmationId`).
   */
  downloadSocialPostVideo?(opts: {
    url: string
    outPath: string
    maxDurationSec: number
    maxFilesizeBytes?: number
    maxHeight?: number
    signal?: AbortSignal
    /** Accepted and ignored, as on `downloadYouTubeVideo`: the plugin lane is exempt from the declaration. */
    confirmationId?: string
  }): Promise<void>
  /**
   * The provider of the platform's own chain that runs `model` for
   * `capability` (a provider capability of the host: `image-to-video`,
   * `text-to-video`, `image-generation`, `image-editing`, …), as the host's
   * provider router picks it: the first provider in that capability's chain
   * that serves the model and whose key is in force.
   *
   * `model` is the router's model id: the id a provider declares for the
   * capability, as a handler hands it to the router. Null when none of the
   * chain runs it: an unknown capability or model, an alias or a retired id a
   * handler maps onward before the router, and a model a handler calls
   * without the router (each of those answers null, never a guess). Where the
   * deployment is connected to Nodaro Cloud with its precedence first, the
   * connection is the answer for what it serves. The platform's own chain
   * only: a request an alternate route takes is not seen here. Runs no
   * provider call. ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump;
   * `capabilities.providerDefaults`) — `?.`-guard it.
   */
  defaultFor?(capability: string, model: string): Promise<PluginProviderRef | null>
  /**
   * The default provider's account balance as last read: the newest of the
   * hourly readings this environment keeps of it, or, while it has none yet,
   * the newest any environment sharing the database kept
   * (`sameEnvironment: false`). Null when no reading was ever kept; throws when
   * the readings cannot be read. Present only where credits exist (Cloud).
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump; `capabilities.providerBalance`)
   * — `?.`-guard it.
   */
  balance?(): Promise<PluginProviderBalance | null>
}

/** A provider of the platform's own chain, as a screen names it (`tk.providers.defaultFor`). */
export interface PluginProviderRef {
  /** Its id in the host's provider registry ("kie", "replicate"). */
  readonly id: string
  /** Its name as the host shows it ("KIE.ai", "Replicate"). */
  readonly label: string
}

/** The default provider's balance as last read (`tk.providers.balance`). */
export interface PluginProviderBalance {
  readonly provider: PluginProviderRef
  /** The balance in that provider's own credits. */
  readonly credits: number
  /** The same in US dollars, at the rate the host prices that provider's credits at. */
  readonly usd: number
  /** When it was read (ISO 8601). */
  readonly at: string
  /** This environment read it. False: no reading of this environment was kept yet, and this is the newest of any environment sharing the database. */
  readonly sameEnvironment: boolean
}

// ============================================================================
// tk.ffmpeg — backend/src/providers/video/ffmpeg-utils.ts
// ============================================================================

/** `tk.storage.uploadFileToR2`'s options (`PluginCapabilities.uncountedUploads`). */
export interface PluginUploadFileOptions {
  /** Never charged to, and never given back to, anyone's storage (lib/storage.ts, UNCOUNTED FILES). */
  readonly uncounted?: boolean
}

/** `tk.ffmpeg.downloadFile`'s optional bounds (`PluginCapabilities.downloadFileBounds`). */
export interface PluginDownloadFileOptions {
  /** A hard total over the response and the body, in ms (capped at 120 s). */
  readonly timeoutMs?: number
  /** Stops the download when it aborts. */
  readonly signal?: AbortSignal
}

export interface PluginFfmpegToolkit {
  runFfmpeg(args: readonly string[], timeoutMs?: number): Promise<string>
  runFfmpegCapture(
    args: readonly string[],
    timeoutMs?: number,
  ): Promise<{ stdout: string; stderr: string }>
  createWorkDir(prefix: string): Promise<string>
  cleanupWorkDir(workDir: string): Promise<void>
  /**
   * Fetch `url` to `dest` (a file of this install's own storage is read from
   * storage). Without `opts`, the host's default limits: the response within
   * 120 s, then a minimum rate and a size-scaled deadline, at most 30 minutes.
   * `opts` (additive-optional — `PluginCapabilities.downloadFileBounds`; an
   * older host ignores it) bounds it: `timeoutMs` is a hard total (never above
   * 120 s), `signal` stops it.
   */
  downloadFile(url: string, dest: string, opts?: PluginDownloadFileOptions): Promise<void>
  /**
   * Mirrors `combineVideos` (`providers/video/combine-videos.ts:183`),
   * adapted to always resolve an R2 URL — the toolkit implementation uploads
   * when the core function instead returns a local path (see
   * `workers/handlers/ffmpeg.ts`'s `handleCombineVideos` for the same
   * combine-then-upload-then-cleanup shape). Note there is no `jobId`
   * parameter here (unlike `extractTail` below) — the toolkit implementation
   * mints its own upload key.
   */
  combineVideos(options: {
    videoUrls: string[]
    transition: string
    transitionDuration?: number
    audioMode?: "keep" | "crossfade" | "remove"
    audioCrossfadeCurve?: string
    trimStartFrames?: number
    trimEndFrames?: number
    /** Pin the normalization canvas (both together) instead of the majority-
     *  resolution pick — edit-video-pro pins the SOURCE dims so a long bridge
     *  can never flip the majority vote and letterbox the kept footage. */
    targetWidth?: number
    targetHeight?: number
    /** PSNR boundary matcher — resolved via the smart-cut registry
     *  (`providers/video/smart-cut.ts`), which the private plugin's
     *  `engines.smartCut` fills at worker boot (the algorithms moved
     *  private 2026-07-24; gvp/evp stitches run in the video worker, so
     *  the engine is present whenever a plugin stitch runs). Built for
     *  tail-chained continuation clips whose boundary frames are
     *  near-twins; unmatched boundaries keep the fixed trims. Additive-
     *  optional so plugin versions on either side of this member interop. */
    smartCut?: { enabled: boolean; framesFromPrev: number; framesFromNext: number; boundaryMask?: readonly boolean[]; mode?: "best-pair" | "preroll-keep-prev" | "preroll-keep-next" }
    /** PER-BOUNDARY override of `transition`/`transitionDuration`: `index` is
     *  boundary k, the join between clip k and clip k+1 (N clips have N-1
     *  boundaries). Built for the recast stitcher, which renders the device
     *  the analyser recorded at each segment SEAM. A boundary with no entry
     *  keeps the global transition; an entry with `transition: "cut"` or
     *  `duration <= 0` is a hard cut there; an out-of-range index or an id
     *  outside the app's `COMBINE_TRANSITIONS` catalog is warned about and
     *  ignored (never fatal — a plugin released after the running app build
     *  must degrade, not abort a stitch of already-paid-for renders). The
     *  concat-demuxer fast path is used only when EVERY boundary is a cut.
     *  Additive-optional, like `smartCut`: absent → byte-identical to before
     *  this member existed, so plugin versions on either side interop. */
    transitions?: ReadonlyArray<{ index: number; transition: string; duration: number }>
    /** Film-edge fades in SECONDS — `fade=t=in` over the head of the first
     *  clip, `fade=t=out` over the tail of the last. The opening/closing fades
     *  a keyframes render cannot make itself (every segment opens on a pinned
     *  anchor frame). Baked in before any join, so they survive the
     *  stream-copying fast path. Absent/0 → no fade pass runs. */
    edgeFades?: { in?: number; out?: number }
  }): Promise<string>
  /**
   * New core helper added alongside this contract member
   * (`providers/video/extract-tail.ts`'s `extractTailToFile`) — re-encodes
   * (never stream-copies, since a stream-copy trim snaps to the nearest
   * keyframe and can emit an undecodable tail — same rationale as
   * `trimLastFrames`, `providers/video/ffmpeg-utils.ts:404-431`) and uploads
   * the result to R2.
   */
  extractTail(url: string, seconds: number, jobId: string): Promise<string>
  /**
   * Re-encoding cut of `[startSec, endSec)` (endSec undefined = to EOF) —
   * wraps core `trimVideo` (`providers/video/trim-video.ts`, input-seek +
   * libx264) and uploads the cut to R2, returning the URL. `opts.crf`
   * overrides the default 23 (edit-video-pro cuts kept footage at 18).
   */
  trimVideo(
    url: string,
    startSec: number,
    endSec: number | undefined,
    jobId: string,
    opts?: { crf?: number },
  ): Promise<string>
  /**
   * Mirrors `probeVideoSource` (`providers/video/ffmpeg-utils.ts`) — remote-
   * capable ffprobe (SSRF-asserted, protocol-whitelisted), field rename only
   * (`durationSeconds` → `durationSec`).
   *
   * `durationSec` — the CONTAINER's duration (`format=duration`), not the
   * video stream's: it can be longer than the video (a clip whose audio runs
   * past its last frame), so `durationSec × fps` is an estimate of the frame
   * count, not an exact one.
   *
   * `fps` — the video stream's CONSTANT frame rate, when `probeVideoSource`
   * reports one (absent for a variable rate or none usable). ADDITIVE-OPTIONAL
   * (no CONTRACT_VERSION bump): a host predating it never sets it, so a caller
   * treats absent as "unknown" and keeps its old behaviour.
   *
   * `videoDurationSec` — the first VIDEO stream's own duration
   * (`stream=duration`), shorter than `durationSec` when the audio runs past
   * the last frame; absent when the stream reports none usable.
   * ADDITIVE-OPTIONAL like `fps`: a host predating it never sets it, so a
   * caller falls back to `durationSec`.
   */
  probeVideoMeta(url: string): Promise<{ durationSec: number; width: number; height: number; fps?: number; videoDurationSec?: number }>
  /**
   * Mirrors `runFfprobe` (`providers/video/ffmpeg-utils.ts`) — runs ffprobe with
   * the given args and resolves its stdout (the video-analysis segmenter reads
   * the keyframe packet PTS listing).
   */
  runFfprobe(args: readonly string[]): Promise<string>
  /**
   * Mirrors `getVideoDuration` (`providers/video/ffmpeg-utils.ts`) — the CONTAINER
   * duration (NOT the video-stream duration) of a local file, in seconds.
   */
  getVideoDuration(filePath: string): Promise<number>
  /**
   * Mirrors `probeMediaDuration` (`providers/video/ffmpeg-utils.ts`) — remote-
   * capable ffprobe duration (seconds) of a URL or path, SSRF-asserted. Used by
   * the route's pre-reserve duration gate.
   */
  probeMediaDuration(srcUrlOrPath: string): Promise<number>
  /**
   * Mirrors `probeMediaStreams` (`providers/video/ffmpeg-utils.ts`) — which
   * streams a URL or path ACTUALLY carries (`hasVideo` ignores embedded cover
   * art; SSRF-asserted for remote URLs). THE MEDIA, NOT THE INPUT SLOT, decides
   * a plugin's audio-vs-video mode: an audio-only M4A uploaded as `.mp4` must run
   * as audio (voice-changer-pro incident, 2026-08-30). Throws when ffprobe's
   * output is unparseable — callers fail OPEN on the slot's word.
   */
  probeMediaStreams(srcUrlOrPath: string): Promise<{ hasVideo: boolean; hasAudio: boolean }>
  /**
   * Mirrors `needsTranscode` (`providers/video/ffmpeg-utils.ts`) — true when the
   * source stream isn't browser-safe and must be re-encoded.
   */
  needsTranscode(filePath: string): Promise<boolean>
  /**
   * Mirrors `transcodeToBrowserSafe` (`providers/video/ffmpeg-utils.ts`) —
   * re-encodes to a browser-safe mp4 at `outputPath`, returning the output path.
   */
  transcodeToBrowserSafe(inputPath: string, outputPath: string): Promise<string>
  /**
   * Mirrors `needsContainerRemux` (`providers/video/ffmpeg-utils.ts`) — SYNC
   * check: true when the container (not the codec) needs a remux to mp4.
   */
  needsContainerRemux(pathOrExt: string): boolean
  /**
   * Mirrors `remuxToMp4` (`providers/video/ffmpeg-utils.ts`) — stream-copy remux
   * of the input container into an mp4 at `outputPath`.
   */
  remuxToMp4(inputPath: string, outputPath: string): Promise<void>
  /**
   * The EDL timeline (`providers/video/edl-timeline.ts`) — Apply EDL's
   * renderer, lent to a plugin that draws its OWN picture on it (Speaker View,
   * SV1 b, decided 2026-10-06). Core keeps everything that makes the cut
   * correct and long renders survivable: the cumulative frame grid, chunks
   * split at hard cuts, per-input seeks, the one lossless sound pass with a
   * single AAC encode, fingerprinted R2 checkpoints, the per-chunk kill
   * budgets and each launch's memory reservation. The plugin supplies only
   * `picture(ctx)`: per segment, the filter-graph fragment that draws its
   * slots onto the canvas. Slots come from the EDL (`layout.slots`, D20 via
   * `resolveEdlSegmentSlots` with `speakerRegions`), so write the layouts
   * into `edl` before calling. An `xfade:<id>` layout switch joins with that
   * combine-videos transition and blends the sound like a crossfade,
   * consuming the overlap (D17; SV21 c — write one only where master time is
   * discontinuous).
   *
   * Uploads the render PLAIN under `jobId` (tracked to `jobUserId`'s storage),
   * plus a thumbnail for video, exactly as core Apply EDL does, and removes
   * its local files. Runs inside the worker's cancellation context: a cancel
   * stops it at the next chunk boundary with the host's `JobCancelledError`.
   * The plugin passes its OWN `label` (e.g. `"speaker-view"`, required) so
   * its checkpoints and logs never mix with Apply EDL's `apply-edl-cache/`.
   * A refusal that depends only on the inputs (a missing or invalid label, a
   * segment past its media, an unknown `xfade:` id) is a deterministic error
   * the worker fails without retrying. The handler still owns its heartbeat budget: the host sizes it
   * from `DECLARED_JOB_BUDGETS[job.name]` at dispatch.
   *
   * ADDITIVE-OPTIONAL: absent on an older host. A plugin feature-detects it
   * (`typeof tk.ffmpeg.renderEdlTimeline === "function"`) and refuses BEFORE
   * any credit is reserved when it is missing.
   */
  renderEdlTimeline?(opts: PluginEdlTimelineOptions): Promise<PluginEdlTimelineResult>
  /**
   * Mirrors `mp3EncodeArgs` (`providers/video/mp3-encode.ts`) — SYNC and pure,
   * no slot: the output arguments of an MP3 encode with an `-af` chain (the
   * plugin's `filters`, then the end every host MP3 encode closes with), then
   * libmp3lame. Place them after the inputs, before the output path, and pass
   * the result to `runFfmpeg`.
   *
   * Why: libmp3lame refuses a frame whose float plane is not padded to a whole
   * group of 8 samples, and ffmpeg's encoder queue can hand it one on a
   * 16-byte-SIMD machine (arm64, an x86 without AVX). The chain ends as
   * ffmpeg's own output chain does (its format for the encoder, then the cut)
   * and then re-cuts the stream into whole 1152-sample frames; an MP3 that
   * encoded before is byte-identical. A cut goes in `cut`, never an output
   * `-ss`/`-to`/`-t`, which ffmpeg places after the chain. The host's launcher
   * logs any MP3 encode not built this way.
   *
   * ADDITIVE-OPTIONAL: absent on an older host. A plugin feature-detects it
   * (`typeof tk.ffmpeg.mp3EncodeArgs === "function"`) and keeps its own argv
   * when it is missing.
   */
  mp3EncodeArgs?(opts?: PluginMp3EncodeOptions): string[]
  /**
   * Mirrors `mp3GraphEncodeArgs` (`providers/video/mp3-encode.ts`) — SYNC and
   * pure, no slot: the output arguments of an MP3 encode of a
   * `-filter_complex` graph's `output` label (`"[a]"`): the graph with the
   * same end appended to the chain that ends in that label (the graph must end
   * with it), the `-map`, then libmp3lame. ADDITIVE-OPTIONAL, as
   * `mp3EncodeArgs`.
   */
  mp3GraphEncodeArgs?(graph: string, output: string, opts?: Omit<PluginMp3EncodeOptions, "filters">): string[]
}

/** Mirrors `Mp3Cut` (`providers/video/mp3-encode.ts`): an output-side cut in seconds, read as ffmpeg reads an `-ss` (`start`), `-t` (`duration`) or `-to` (`end`). */
export interface PluginMp3Cut {
  readonly start?: number
  readonly end?: number
  readonly duration?: number
}

/** Mirrors `Mp3EncodeOptions` (`providers/video/mp3-encode.ts`). */
export interface PluginMp3EncodeOptions {
  /** The audio filters the encode applies (an `-af` chain), in order. */
  readonly filters?: readonly string[]
  /** A cut of the encoded output; never an `-ss`/`-to`/`-t` on the output itself. */
  readonly cut?: PluginMp3Cut
  /** The output sample rate (`-ar`). */
  readonly sampleRate?: number
  /** A constant bitrate (`-b:a`, "192k"). */
  readonly bitrate?: string
  /** A VBR quality (`-q:a`, 0 best … 9). */
  readonly quality?: number
}

/** Mirrors `EdlPictureSlot` (`providers/video/edl-picture.ts`). */
export interface PluginEdlPictureSlot {
  readonly source: string
  /** Crop on the source, fractions of its frame (D20); full frame when none was set. */
  readonly region: EdlRegion
  readonly regionFrom: "slot" | "segment" | "resolver" | "speaker" | "source" | "full"
  readonly speaker?: string
  readonly weight?: number
  /** The slot stream's graph label (e.g. `[p3s0]`), read by a `graph`
   *  fragment (one slot included); a `chain` ignores it. Held past the source's end, trimmed to
   *  the segment's read window, timestamps from 0 at `leadSec` before the
   *  segment's own start, a few frames past its end. */
  readonly label?: string
  /** The slot stream's read window on its SOURCE's own clock, whole ms
   *  (`masterMs − offsetMs`, D19) — the clock face tracks are kept on.
   *  `startMs` is the stream's t = 0 (a split tail's: its whole segment's
   *  start, `leadSec` earlier); `endMs` the segment's own end. */
  readonly sourceSpan: { readonly startMs: number; readonly endMs: number }
}

/** Mirrors `EdlPictureContext` (`providers/video/edl-picture.ts`). */
export interface PluginEdlPictureContext {
  readonly segment: EdlSegment
  readonly index: number
  readonly slots: readonly PluginEdlPictureSlot[]
  readonly canvas: { readonly width: number; readonly height: number }
  readonly fps: number
  readonly quality: "proxy" | "final"
  readonly durationSec: number
  readonly leadSec: number
  /** Frames this segment holds on the output grid; the host keeps exactly these. */
  readonly frames: number
  /** Its first frame on the GLOBAL output grid (`frameAtMs`). */
  readonly startFrame: number
  /** The output frame grid on the slot streams: kept output frame k
   *  (0 ≤ k < `frames`) is the canvas-rate frame at stream time
   *  `(leadFrames + k) / fps`, i.e. at
   *  `slots[j].sourceSpan.startMs + 1000·(leadFrames + k)/fps` ms on slot j's
   *  source clock (to within one source frame) — where a glide samples its
   *  face track. Non-zero only on a split tail (its head rendered those). */
  readonly leadFrames: number
  /** The label a `graph` fragment must write: one canvas-sized stream. */
  readonly output: string
  /** Prefix for every intermediate label a `graph` fragment defines. */
  readonly scope: string
}

/**
 * Mirrors `EdlPictureFragment`: `{ chain }` — a linear filter chain (no
 * labels, no `;`) applied to a ONE-slot segment's stream; `{ graph }` —
 * statements that read every slot's `label` and write `ctx.output`. The host
 * conforms the result to the canvas rate and the segment's exact frame count.
 * The builder is called synchronously while each slice is planned and its
 * fragment is part of the checkpoint key, so it must be pure and
 * self-contained — the key hashes a file's path, not its content. A `movie=` /
 * `amovie=` source or a `sendcmd` command file (pass the commands inline,
 * `c=`) is refused as deterministic; other file-reading filters are not
 * checked, and must not be used either.
 *
 * `memoryHint` (ADDITIVE-OPTIONAL, decided 2026-10-07; no contract bump): what
 * the fragment draws that costs memory beyond its canvas. `zoom: true` on
 * every segment drawn with a zoom's window (its tween, its rest, and a later
 * segment carried on that window) makes the slice reserve the host's zoom
 * term (`zoomPeakMemoryMiB`, `providers/video/ffmpeg-memory-model.ts`): a
 * per-slice part plus a part for every segment so marked (per segment
 * since 2026-10-10, refit on measured figures with one straight thread
 * slope 2026-10-11), sized from the
 * launch's own thread counts — so mark every such segment, and name the
 * effect, never a figure. Without it the slice reserves what it always
 * has. A malformed hint
 * (not an object, or a non-boolean `zoom`) is refused as deterministic;
 * unknown keys are ignored for forward compatibility, so a misspelled key
 * (`zooms`, `Zoom`) reads as no hint and the slice reserves no zoom term. Not
 * part of the graph, so not part of the checkpoint key. An older host ignores
 * the field (its slice reserves the no-zoom prediction).
 *
 * The number of CAMERAS needs no hint: the host opens the source files, so it
 * counts them itself (base per camera, decided 2026-10-11; the slice's
 * `memoryBasis.inputs`) from the sources a slice's slots read. A builder only
 * ever names an effect (`zoom`), never a count or a figure.
 */
export type PluginEdlPictureFragment = ({ readonly chain: string } | { readonly graph: string }) & {
  readonly memoryHint?: { readonly zoom?: boolean }
}

/** Mirrors `EdlTimelineOptions` (`providers/video/edl-timeline.ts`). */
export interface PluginEdlTimelineOptions {
  readonly edl: Edl
  /** Default `"video"`. */
  readonly output?: "video" | "audio"
  readonly quality: "proxy" | "final"
  /** Keys the checkpoints (a retry of the same job resumes them) and the upload. */
  readonly jobId: string
  readonly jobUserId?: string
  /** Default: the full-frame picture (Apply EDL's). */
  readonly picture?: (ctx: PluginEdlPictureContext) => PluginEdlPictureFragment
  /** D20's per-(source, speaker) framing (`ResolveEdlSlotsOptions.speakerRegions`). */
  readonly speakerRegions?: ReadonlyArray<{ readonly source: string; readonly speaker: string; readonly region: EdlRegion }>
  /** D20's resolver rung (`ResolveEdlSlotsOptions.regionFor`, Speaker View
   *  v3): a per-(segment, slot) region — the tracked framing — below an
   *  explicit slot/segment region and above `speakerRegions`. Asked about the
   *  EDL's own segment, never a chunk's split half. Pure, like `picture`: its
   *  regions reach the fragments the checkpoint key hashes. Additive-optional:
   *  a host older than this field ignores it (as it lacks `sourceSpan` and
   *  `leadFrames`), so a plugin that relies on them ships after the host does. */
  readonly regionFor?: (q: { readonly segment: EdlSegment; readonly source: string; readonly speaker?: string }) => EdlRegion | undefined
  /** A fixed canvas (even-rounded) for every quality — the plugin sizes it
   *  (SV7). Default: the most common source resolution, 720p-capped for a proxy. */
  readonly canvas?: { readonly width: number; readonly height: number }
  /** REQUIRED (decided 2026-10-06): the plugin's own render name, e.g.
   *  `"speaker-view"` — it names the renderer in refusals and logs, its work
   *  directory and its checkpoint prefix (`<label>-cache/`), so a plugin's
   *  checkpoints never mix with Apply EDL's `apply-edl-cache/`. A short slug:
   *  lowercase letters and digits in words joined by single hyphens, a letter
   *  first, at most 40 characters; never `"apply-edl"`. No default — a
   *  missing or invalid label is refused as a deterministic error (failed now,
   *  never retried) before anything is downloaded or rendered. */
  readonly label: string
  /** 0..1 render progress. */
  readonly onProgress?: (fraction: number) => void
}

export interface PluginEdlTimelineResult {
  /** The render, uploaded plain (no watermark, no transcode). */
  readonly url: string
  /** Video only; null when the thumbnail could not be made. */
  readonly thumbnailUrl: string | null
  /** The rendered length — `edlDurationMs(edl)` by construction. */
  readonly durationMs: number
}

// ============================================================================
// tk.media — backend/src/providers/video/{extract-audio,mix-audio,
//   merge-video-audio,audio-fx}.ts
// ============================================================================

/** Mirrors `MixAudioOptions` (`providers/video/mix-audio.ts`). */
export interface PluginMixAudioOptions {
  readonly audioUrls: readonly string[]
  readonly trackVolumes?: readonly number[]
  readonly sumTracks?: boolean
  /** Ducking (`MixAudioDuck`, `lib/mix-audio-duck.ts`): every track except `under` dips while track `under` is loud. */
  readonly duck?: {
    readonly under: number
    readonly amount?: number
    readonly thresholdDb?: number
    readonly ratio?: number
    readonly attackMs?: number
    readonly releaseMs?: number
  }
  /** Mirrors `MixAudioOptions.endAt`: `"voice"` ends the mix when the voice (the `duck.under` track) ends. */
  readonly endAt?: "longest" | "voice"
}

/** Mirrors the inline `AudioTrack` type (`providers/video/merge-video-audio.ts`). */
export interface PluginAudioTrack {
  readonly url: string
  readonly startTime: number
  readonly volume?: number
  readonly sourceType?: "audio" | "video"
}

/** Mirrors `MergeVideoAudioOptions` (`providers/video/merge-video-audio.ts`). */
export interface PluginMergeVideoAudioOptions {
  readonly videoUrl: string
  readonly audioUrl?: string
  readonly audioTracks?: readonly PluginAudioTrack[]
  readonly voiceoverVolume?: number
  readonly backgroundVolume?: number
  readonly keepOriginalAudio?: boolean
  readonly sumTracks?: boolean
}

/**
 * Mirrors `AudioFxOptions` (`providers/video/audio-fx.ts`). `preset` is
 * typed as the real `AudioFxPreset` (`@nodaro/shared`) — see the file-level
 * doc comment for why this differs from the plugin repo's structural
 * `string` copy.
 */
export type PluginAudioFxOptions = (
  | { readonly audioUrl: string; readonly inputPath?: undefined }
  /**
   * LOCAL input in place of `audioUrl` (exactly one of the two): an absolute
   * path to an existing file inside the host temp directory (a `createWorkDir`
   * path). Nothing is downloaded. ADDITIVE-OPTIONAL — gate on
   * `tk.capabilities?.audioFxLossless === true`.
   */
  | { readonly inputPath: string; readonly audioUrl?: undefined }
) & {
  readonly preset: AudioFxPreset
  readonly mix?: number
  readonly delayMs?: number
  readonly decay?: number
  readonly eqLow?: number
  readonly eqHigh?: number
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — gate on
   * `tk.capabilities?.audioFxLossless === true`: an older host ignores
   * `format` / `inputPath` / `outputPath` silently (and would then fail on a
   * missing `audioUrl`, or hand back an mp3).
   *
   * Output format. Default `"mp3"` (byte-identical to before). `"wav"` = 16-bit
   * PCM, no resample/remix: a non-reverb preset keeps the input's sample rate
   * and channels; the reverb presets render at 48 kHz (their impulse-response
   * rate) with the input's channel count.
   */
  readonly format?: "mp3" | "wav"
  /**
   * Write the result at this absolute path inside the host temp directory,
   * ending `.mp3` / `.wav` to match `format`. The function then removes all its
   * own scratch (also on failure, plus any partial output) — only this file
   * remains, no R2 upload involved. Omitted: the output lands in a fresh work
   * dir the caller removes (`dirname(outputPath)`), as before. Gate on
   * `audioFxLossless`.
   */
  readonly outputPath?: string
}

/** Mirrors `ProxySpan` (`services/media-proxy-span-map.ts`): ms on the source's own clock. */
export interface PluginProxySpan {
  readonly startMs: number
  readonly endMs: number
}

/** Mirrors `ProxySpanMapRow` (`services/media-proxy-span-map.ts`). Frame
 * `firstFrame + k` of the proxy shows the source at
 * `sourceStartMs + k × 1000 / fps`; proxy time is half-open
 * `[proxyStartMs, proxyEndMs)`. */
export interface PluginProxySpanMapRow {
  readonly proxyStartMs: number
  readonly proxyEndMs: number
  readonly sourceStartMs: number
  readonly firstFrame: number
  readonly frameCount: number
}

/** Mirrors `MediaProxyOptions` (`services/media-proxy.ts`), video side. */
export interface PluginVideoProxyOptions {
  readonly fps?: number
  /** Even px, at most 2160; a shorter source is never upscaled. Default 360. */
  readonly height?: number
  /** Omitted = the whole source. Padding (the 2 s detection margin) is the caller's. */
  readonly spans?: readonly PluginProxySpan[]
  /** Per-spawn ffmpeg timeout (ms). Omitted: each span's encode runs at a
   *  ceiling sized by its length, the whole source and the join at the
   *  proxy's ~3h ceiling. ANY value replaces all of them, the per-span
   *  ceilings included — a handler charged by a per-span budget
   *  (`speaker-frames-budget.ts`) must leave it unset. */
  readonly timeoutMs?: number
}

/** Mirrors `VideoProxyResult` (`services/media-proxy.ts`). */
export interface PluginVideoProxy {
  readonly url: string
  readonly key: string
  readonly kind: "video"
  readonly cached: boolean
  readonly fps: number
  /** The proxy's only clock: built from the frames actually written. */
  readonly spanMap: readonly PluginProxySpanMapRow[]
  /** Display-oriented, square-pixel frame size; box fractions refer to it. */
  readonly frame: { readonly w: number; readonly h: number }
  readonly frameCount: number
  /**
   * Scene cuts (P3.2b), ms on the SOURCE clock, ascending: a cut at `c` starts
   * a new shot at `c`. Found in the decode that built the proxy, at the decode
   * rate, over the kept spans only. A gap between two kept spans is never
   * decoded, so a cut in it cannot be seen: every `spanMap` row after the
   * first starts a POSSIBLE shot, and a consumer merges those rows'
   * `sourceStartMs` into this list.
   * Added after `ensureMediaProxy` itself shipped: a plugin mirrors it as
   * optional and treats its absence as an older host.
   */
  readonly cuts: readonly number[]
}

/** Mirrors `DetectFacesInput` (`services/face-detect/detect-faces.ts`): one
 * window of a detection proxy. */
export interface PluginDetectFacesInput {
  /** `PluginVideoProxy.url` — a proxy this platform stored; any other URL is refused. */
  readonly proxyUrl: string
  /** `PluginVideoProxy.fps`. */
  readonly fps: number
  /** `PluginVideoProxy.spanMap`: the only clock a detection goes through. */
  readonly spanMap: readonly PluginProxySpanMapRow[]
  /** First proxy frame, inclusive. */
  readonly fromFrame: number
  /** Last proxy frame, exclusive; at most 1,200 frames after `fromFrame`. */
  readonly toFrame: number
  /** Keep faces scoring at least this, in (0, 1]. The threshold is the caller's. */
  readonly minScore: number
  /** Also return a 16×9 RGB thumbnail per frame (base64): the camera-setup signature input. */
  readonly thumb?: boolean
  /**
   * Proxy frames inside the window whose boxes also carry a job-only
   * `descriptor` (P3.2b round 3): the samples at the edges of each kept span.
   * Additive-optional: a host without it returns no descriptors, and the
   * caller abstains (links nothing across a gap), as before.
   */
  readonly descriptorFrames?: readonly number[]
}

/**
 * Mirrors `FaceDescriptor` (`services/face-detect/face-descriptor.ts`):
 * appearance plus landmark alignment, not an embedding. JOB-ONLY: never store
 * it, never checkpoint it, never write it to an artifact, never compare it
 * across episodes.
 */
export interface PluginFaceDescriptor {
  /** Compare only descriptors of equal versions. */
  readonly version: 1
  /** 64 signed bytes, base64: the 8×8 luma crop aligned on the five landmarks, zero-mean, unit length (×127). */
  readonly luma: string
  /** 128 bytes, base64: 64-bin RGB histograms (4 levels per channel) of the face, then of the region just below it; each totals ~255, all zeros when absent. */
  readonly hist: string
}

/** Mirrors `YunetFace` (`services/face-detect/yunet-decode.ts`). */
export interface PluginDetectedFace {
  /** Top-left corner and size, fractions of the proxy frame; not clipped to it. */
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly score: number
  /** Right eye, left eye, nose tip, right and left mouth corners: [x, y] fractions. */
  readonly landmarks: ReadonlyArray<readonly [number, number]>
  /** Only on the boxes of `descriptorFrames` (at most 32 a frame, highest score first). */
  readonly descriptor?: PluginFaceDescriptor
}

/** `detectFacesInImage`'s input: one still picture (https), and the lowest score kept, in (0, 1]. */
export interface PluginDetectFacesInImageInput {
  readonly imageUrl: string
  readonly minScore: number
}

/** `detectFacesInImage`'s answer: the boxes are fractions of the upright picture (`frame`). */
export interface PluginDetectFacesInImageResult {
  readonly detector: { readonly id: string; readonly version: string }
  readonly frame: { readonly w: number; readonly h: number }
  readonly boxes: readonly PluginDetectedFace[]
}

/** Mirrors `DetectFacesResult` (`services/face-detect/detect-faces.ts`). */
export interface PluginDetectFacesResult {
  /** What a track set records as its detector, e.g. `yunet:2023mar-dyn@57acd732`. */
  readonly detector: { readonly id: string; readonly version: string }
  readonly frame: { readonly w: number; readonly h: number }
  /** The window's frames a span-map row holds, in order, each on the SOURCE clock. */
  readonly frames: ReadonlyArray<{
    readonly frame: number
    readonly sourceMs: number
    readonly boxes: readonly PluginDetectedFace[]
    readonly thumb?: string
  }>
  /** Frames held by no span-map row: dropped, never given a time. */
  readonly dropped: number
  readonly boxCount: number
  /** The Node process's CPU while the call held its admission slot, ms (not
   *  the wait for the slot, not the decode child's). */
  readonly cpuMs: number
}

export interface PluginMediaToolkit {
  /** Authorize the source first. Public-only bounded video download and local
   * still extraction; no jobs, storage credentials or automatic media spend. */
  readPublicVideoFrame?(input: { videoUrl: string; timeSec: number }): Promise<Buffer>
  /**
   * Mirrors `ensureMediaProxy(url, "video", opts)` (`services/media-proxy.ts`)
   * — the cached detection/review proxy (P3.2), span-scoped and height-keyed,
   * with its span map. Additive-optional: feature-detect and refuse before any
   * reserve when absent.
   */
  ensureMediaProxy?(sourceUrl: string, kind: "video", opts?: PluginVideoProxyOptions): Promise<PluginVideoProxy>
  /**
   * Mirrors `proxyFrameToSourceMs` (`services/media-proxy-span-map.ts`): a proxy
   * frame index → source-clock ms, undefined when no row holds it (drop and
   * count it). The only conversion a detection may go through.
   */
  proxyFrameToSourceMs?(spanMap: readonly PluginProxySpanMapRow[], fps: number, frame: number): number | undefined
  /**
   * Mirrors `detectFaces` (`services/face-detect/detect-faces.ts`) — YuNet
   * (the pinned model, onnxruntime-node) over one window of a detection proxy
   * (P3.3). Core owns the decode, the session, the admission hold and the
   * clock: boxes come back on the SOURCE clock through the span map.
   * Additive-optional: feature-detect and refuse before any reserve when
   * absent. Rejects with a deterministic error when the host cannot detect (no
   * model, no native binary, a model whose hash is not the pin) or when a
   * window would pass the speaker-track caps.
   */
  detectFaces?(input: PluginDetectFacesInput): Promise<PluginDetectFacesResult>
  /**
   * YuNet (the same pinned model and session as `detectFaces`) over ONE
   * still picture: an https address, downloaded through the guarded fetch,
   * decoded and turned upright by its EXIF orientation before detection,
   * under the same admission hold. `frame` is the upright picture's size and
   * the boxes are fractions of it, as `PluginDetectedFace`. Additive-optional
   * (no capability flag): feature-detect the member. Rejects for a non-https
   * address, a file that is not a picture, or a host that cannot detect.
   */
  detectFacesInImage?(input: PluginDetectFacesInImageInput): Promise<PluginDetectFacesInImageResult>
  /**
   * Run `fn` — the plugin's own memory-heavy work in its process (decoding,
   * compositing or re-encoding pictures) — inside the box's ffmpeg admission:
   * one ffmpeg slot and a reservation of `peakMiB` from the container's memory
   * budget, waited for (never refused), released when `fn` settles.
   * `peakMiB` is clamped to [64, 4096] (`private-plugins/memory-slot.ts`); a
   * non-finite figure, or an empty `label`, throws a `TypeError` before
   * anything is reserved. `fn`'s result and errors pass through unchanged; the
   * one error of the host's own is a hold past its ceiling (10 min, plus the
   * slot's grace and backstop), released while `fn` is left to settle. A
   * cancel of the surrounding job while the call is still queued rejects with
   * the host's `JobCancelledError` (a graceful stop: `JobStopRequestedError`)
   * and reserves nothing. Additive-optional (no capability flag):
   * feature-detect the member.
   *
   * NEVER call an admitted host member inside `fn` — `tk.ffmpeg.runFfmpeg*`,
   * `tk.media.detectFaces` / `detectFacesInImage` / `mixAudio` / the other
   * ffmpeg-backed media members, `renderEdlTimeline`: each waits for a slot
   * of the same admission, which this hold already keeps, so a few such jobs
   * at once wait on each other until the backstop fails them all. Make host
   * media calls before or after the hold; inside it, only the plugin's own
   * in-process work.
   */
  withMemorySlot?<T>(opts: { readonly peakMiB: number; readonly label: string }, fn: () => Promise<T>): Promise<T>
  /** Mirrors `extractAudio` (`providers/video/extract-audio.ts`). */
  extractAudio(options: { readonly videoUrl: string }): Promise<{ readonly audioPath: string }>
  /**
   * Mirrors `removeAudio` (`providers/video/remove-audio.ts`): the video with
   * every audio stream dropped, stream-copied (no re-encode). `videoPath` is a
   * local file in its own work dir; the caller removes `dirname(videoPath)`.
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  removeAudio?(options: { readonly videoUrl: string }): Promise<{ readonly videoPath: string }>
  /**
   * Mirrors `pitchTempo` (`providers/video/pitch-tempo.ts`) as a pitch shift
   * only: tempo 1, formants kept. Give it audio-only media (e.g.
   * `extractAudio`'s output) — the core picks its lane from the streams the
   * file carries, and only an audio input comes back as MP3. `audioPath` is a
   * local file in its own work dir; the caller removes `dirname(audioPath)`.
   * A bad input rejects with the core's `PitchTempoInputError`, unchanged.
   * `semitones` is held to -12..12 on an older host, and to -24..24 (two
   * octaves, half steps included, one pass, the speed unchanged) where
   * `tk.capabilities?.pitchTempoTwoOctaves === true`; beyond either range it
   * is clamped.
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  pitchTempo?(options: { readonly audioUrl: string; readonly semitones: number }): Promise<{ readonly audioPath: string }>
  /** Mirrors `mixAudio` (`providers/video/mix-audio.ts`). */
  mixAudio(options: PluginMixAudioOptions): Promise<string>
  /** Mirrors `mergeVideoAudio` (`providers/video/merge-video-audio.ts`). */
  mergeVideoAudio(options: PluginMergeVideoAudioOptions): Promise<string>
  /** Mirrors `applyAudioFx` (`providers/video/audio-fx.ts`). */
  applyAudioFx(opts: PluginAudioFxOptions): Promise<{ outputPath: string }>
  /** Mirrors `applyImageWatermark` (`utils/watermark.ts`). */
  applyImageWatermark(buffer: Buffer): Promise<Buffer>
  /** A completed segment's replay-safe, watermarked storage record. */
  storeProDeliveryClip?(args: {
    jobId: string; userId?: string; segment: number; sourceUrl: string; watermark: boolean
  }): Promise<string>
  /**
   * Mirrors `uploadVideoMaybeWatermark` (`workers/shared.ts`) — also
   * transcodes to browser-safe when `watermark` is false. Used for the final
   * stitched output only (per-segment uploads go through
   * `storage.uploadVideoFromUrl`). Returns the browser-safe file's url alone,
   * so it keeps no original beside it (`storeVideoResult` does).
   */
  uploadVideoMaybeWatermark(
    url: string,
    jobId: string,
    userId: string | undefined,
    watermark: boolean,
  ): Promise<string>
  /**
   * The host's video result funnel (`lib/video-result-store.ts`, decided
   * 2026-11-22): `uploadVideoMaybeWatermark`, except that when the browser-safe
   * step would change the file (it is not H.264 yuv420p) and the run is not
   * watermarked, the file is kept untouched as the original
   * (`originalVideoUrl`) beside its browser-safe preview (`videoUrl`); a
   * preview that cannot be made leaves `videoUrl` on the original with
   * `videoPreviewUnavailable`. The plugin writes EVERY returned field into its
   * job's `output_data` at the completion write. Optional: an older host has
   * only `uploadVideoMaybeWatermark`.
   */
  storeVideoResult?(
    url: string,
    jobId: string,
    userId: string | undefined,
    watermark: boolean,
  ): Promise<PluginStoredVideo>
}

/** What `media.storeVideoResult` stored: the `output_data` fields of a video result. */
export interface PluginStoredVideo {
  videoUrl: string
  originalVideoUrl?: string
  videoPreviewUnavailable?: true
}

// ============================================================================
// tk.storage — backend/src/lib/storage.ts, lib/post-processing-error.ts
// ============================================================================

export interface PluginRetainedJobImage {
  jobId: string
  submissionContext: Record<string, unknown>
  image: { assetId: string; contentHash: string; url: string; width: number; height: number }
}

export interface PluginRetainedImageCopy {
  id: string
  source: { workflowId: string; jobId?: string; copyId?: string }
  sourceContext: Record<string, unknown>
  origin: { workflowId: string; jobId: string; submissionContext: Record<string, unknown> }
  context: Record<string, unknown>
  image: { assetId: string; contentHash: string; url: string; width: number; height: number }
}

export interface PluginRetainedJobVideo {
  jobId: string
  submissionContext: Record<string, unknown>
  video: { assetId: string; contentHash: string; url: string; width: number; height: number; durationMs: number; byteLength: number }
}

export interface PluginRetainedVideoCopy {
  id: string
  source: { workflowId: string; jobId?: string; copyId?: string }
  sourceContext: Record<string, unknown>
  origin: { workflowId: string; jobId: string; submissionContext: Record<string, unknown> }
  context: Record<string, unknown>
  video: { assetId: string; contentHash: string; url: string; width: number; height: number; durationMs: number; byteLength: number }
}

export interface PluginStorageToolkit {
  /** Authorize reading the workflow first; verifies destination bytes even if
   * the original job and source workflows were deleted. */
  readRetainedImageCopies?(workflowId: string, copyIds: readonly string[]): Promise<PluginRetainedImageCopy[]>
  /** Authorize both workflows and validate mapped context first. A copy gets
   * its own proof ID, never a synthetic job or inherited acceptance. */
  recordRetainedImageCopy?(args: {
    id: string; userId: string; workflowId: string; imageId: string;
    source: { workflowId: string; jobId: string; copyId?: never } | { workflowId: string; copyId: string; jobId?: never };
    context: Record<string, unknown>
  }): Promise<PluginRetainedImageCopy | null>
  /** Authorize source read and destination edit access first. Copies verified
   * bytes into destination retention; does not transfer job/review authority. */
  copyRetainedImage?(args: { userId: string; sourceWorkflowId: string; workflowId: string; assetId: string }): Promise<{
    assetId: string; contentHash: string; url: string; width: number; height: number
  } | null>
  /** Authorize editing first; capture an owned completed job with server provenance. */
  retainJobImage?(args: { userId: string; workflowId: string; jobId: string }): Promise<PluginRetainedJobImage | null>
  /** Authorize workflow access first; retained results survive source-job deletion. */
  readRetainedJobImages?(workflowId: string, jobIds: readonly string[]): Promise<PluginRetainedJobImage[]>
  /** Snapshot bytes after the caller authorizes the source and workflow. */
  retainImage?(args: { userId: string; workflowId: string; body: Buffer }): Promise<{
    assetId: string; contentHash: string; url: string; width: number; height: number
  }>
  /** Read only after workflow access authorization; cross-workflow ids return null. */
  readRetainedImage?(workflowId: string, assetId: string): Promise<{
    assetId: string; contentHash: string; url: string; width: number; height: number
  } | null>
  canRetainImages?: boolean
  /** Authorize reading the workflow first; verifies destination bytes even if
   * the original job and source workflows were deleted. */
  readRetainedVideoCopies?(workflowId: string, copyIds: readonly string[]): Promise<PluginRetainedVideoCopy[]>
  /** Authorize both workflows and validate mapped context first. A copy gets
   * its own proof ID, never a synthetic job or inherited acceptance. */
  recordRetainedVideoCopy?(args: {
    id: string; userId: string; workflowId: string; videoId: string;
    source: { workflowId: string; jobId: string; copyId?: never } | { workflowId: string; copyId: string; jobId?: never };
    context: Record<string, unknown>
  }): Promise<PluginRetainedVideoCopy | null>
  /** Authorize source read and destination edit access first. Copies verified
   * bytes into destination retention; does not transfer job/review authority. */
  copyRetainedVideo?(args: { userId: string; sourceWorkflowId: string; workflowId: string; assetId: string }): Promise<{
    assetId: string; contentHash: string; url: string; width: number; height: number; durationMs: number; byteLength: number
  } | null>
  /** Authorize editing first; capture an owned completed job with server provenance. */
  retainJobVideo?(args: { userId: string; workflowId: string; jobId: string }): Promise<PluginRetainedJobVideo | null>
  /** Authorize workflow access first; retained results survive source-job deletion. */
  readRetainedJobVideos?(workflowId: string, jobIds: readonly string[]): Promise<PluginRetainedJobVideo[]>
  /** Snapshot bytes after the caller authorizes the source and workflow. */
  retainVideo?(args: { userId: string; workflowId: string; body: Buffer }): Promise<{
    assetId: string; contentHash: string; url: string; width: number; height: number; durationMs: number; byteLength: number
  }>
  /** Read only after workflow access authorization; cross-workflow ids return null. */
  readRetainedVideo?(workflowId: string, assetId: string): Promise<{
    assetId: string; contentHash: string; url: string; width: number; height: number; durationMs: number; byteLength: number
  } | null>
  canRetainVideos?: boolean
  /** Mirrors `uploadBufferToR2` (`lib/storage.ts`). */
  uploadBufferToR2(
    buffer: Buffer,
    key: string,
    contentType: string,
    trackUserId?: string,
  ): Promise<string>
  /**
   * Mirrors `uploadFileToR2` (`lib/storage.ts`). `type` is optional here to
   * express the real function's `= "video"` default — a defaulted parameter
   * value can't be expressed on a type-only member signature.
   */
  uploadFileToR2(
    filePath: string,
    jobId: string,
    type?: "image" | "video" | "audio",
    trackUserId?: string,
    /**
     * `uncounted: true` (additive-optional — `PluginCapabilities.uncountedUploads`;
     * an older host ignores it and charges `trackUserId` as before, so check
     * the capability first): a file kept for the platform's use, never charged
     * to anyone's storage (`trackUserId` is ignored) and marked on the object
     * so no delete gives it back. A companion of a result (its url in a field
     * of `COMPANION_OUTPUT_FIELDS`, lib/asset-companions.ts) is still deleted
     * with the result's Library item.
     */
    opts?: PluginUploadFileOptions,
  ): Promise<string>
  /**
   * Mirrors `mediaObjectKey` (`lib/storage.ts`) — THE key builder for produced
   * media (`images/` / `videos/` / `audios/`). Plugins that hand
   * `uploadBufferToR2` a raw key build it here instead of spelling a prefix
   * (#754: singular `audio/…` keys split the audio store). Optional: added
   * 2026-08-23, older loaders simply do not provide it.
   */
  mediaObjectKey?(id: string, type: "image" | "video" | "audio", ext?: string): string
  /** Mirrors `runPostProcessing` (`lib/post-processing-error.ts`). */
  runPostProcessing<T>(fn: () => Promise<T>): Promise<T>
  /**
   * Mirrors `uploadJobScratchFile` (`lib/job-scratch.ts`): streams a local file
   * into the RUNNING job's scratch folder (the job id comes from the handler's
   * job context, so call it from a worker job handler only) and returns its
   * url. The folder is emptied when the job ends; counted against no quota.
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  uploadJobScratchFile?(filePath: string, name: string, ext: string, contentType: string): Promise<string>
  /**
   * Mirrors `uploadToR2` (`lib/storage.ts:126`), narrowed to video content —
   * downloads `url` and uploads to R2 without transcoding. Used for
   * per-segment persistence in generate-video-pro.
   */
  uploadVideoFromUrl(url: string, jobId: string, trackUserId?: string): Promise<string>
  /**
   * Mirrors `uploadFileWithKeyToR2` (`lib/storage.ts`) — uploads a local file to
   * an EXPLICIT R2 key (not a jobId-derived key), returning its public URL. The
   * video-analysis worker keys its jobId-scoped tmp clips/checkpoint verbatim.
   */
  uploadFileWithKeyToR2(filePath: string, key: string, contentType: string, trackUserId?: string): Promise<string>
  /** Mirrors `r2Url` (`lib/storage.ts`) — the public CDN URL for an R2 key. */
  r2Url(key: string): string
  /** Mirrors `getR2ObjectSize` (`lib/storage.ts`) — byte size of an R2 object (0 if absent). */
  getR2ObjectSize(key: string): Promise<number>
  /** Mirrors `downloadR2ObjectToFile` (`lib/storage.ts`) — S3-origin download of an R2 object to a local path. */
  downloadR2ObjectToFile(key: string, dest: string): Promise<void>
  /** Mirrors `readR2ObjectBuffer` (`lib/storage.ts`) — S3-origin read of an R2 object into a Buffer, or null if absent. */
  readR2ObjectBuffer(key: string): Promise<Buffer | null>
  /**
   * Mirrors `deleteFromR2` (`lib/storage.ts`) — deletes an R2 object by key.
   * On a deployment that deletes nothing (`STORAGE_DELETES=skip`) it resolves
   * without deleting, with a warning, as it does for a key it keeps.
   */
  deleteFromR2(key: string): Promise<void>
  /** Host-aware inverse of `r2Url`; rejects foreign/user-owned URLs. */
  r2KeyFromOurUrl(url: string): string | null
  /** Mirrors `copyRecastObject` (`lib/storage.ts`) — physically copies one
   *  recast-owned R2 object to a fork-owned `destKey` (R2-to-R2, audio-aware
   *  ContentType); returns the fork URL + source byte size. Recast fork only. */
  copyRecastObject(sourceUrl: string, destKey: string): Promise<{ url: string; bytes: number }>
  /** Mirrors `reserveStorageIfWithinLimit` (`utils/file-validation.ts`) — atomically
   *  reserve `bytes` against the user's quota; false if it would exceed the cap. */
  reserveStorage(userId: string, bytes: number): Promise<boolean>
  /** Mirrors `refundStorage` (`utils/file-validation.ts`) — release a prior reservation. */
  refundStorage(userId: string, bytes: number): Promise<void>
  /**
   * Mirrors `storeImportedImageBuffer` (`lib/media-import.ts`) — the buffer
   * half of the image-import pipeline: sharp decode gate (HEIC→JPEG
   * transcode), atomic storage-quota reservation, R2 upload, best-effort
   * thumbnail, asset record. Returns the same discriminated result shape as
   * `importImageFromUrl` — callers map `ok: false` onto their route's error
   * envelope (`status`/`code`/`message` + optional `details`). Additive
   * (2026-07-29, extension-reimagine's base64 image path).
   */
  storeImportedImageBuffer(args: {
    userId: string
    body: Buffer
    uploadSource: "url_import" | "manual_upload"
    sourceUrl?: string
    filename?: string
  }): Promise<
    | {
        ok: true
        url: string
        thumbnailUrl: string | null
        assetId: string | null
        mimeType: string
        sizeBytes: number
        filename: string
      }
    | { ok: false; status: 400 | 413 | 422; code: string; message: string; details?: Record<string, unknown> }
  >
}

// ============================================================================
// tk.jobs — backend/src/workers/shared.ts
// ============================================================================

/**
 * Structural mirror of `ErrorHint` (`backend/src/lib/safety-block.ts`) — the
 * `jobs.error_hint` column (migration 376): a user-safe, machine-readable
 * verdict on a FAILED job, so a caller can act on a child's failure (say "the
 * safety filter blocked it", offer the fallback model, say "top up") without
 * parsing `error_message`. Switch on `kind`; treat a kind you do not know as
 * an unclassified failure (the union may grow).
 */
export type PluginJobErrorHint =
  | {
      /** A provider's content-policy block. */
      kind: "safety-block"
      class: "copyright" | "likeness" | "safety"
      /** The request was retried once inline before this verdict. */
      retried: boolean
      /** A catalog model id the same request may pass on. */
      suggestedProvider?: string
      /**
       * What was blocked, when the provider named it: `"input_video"` = the
       * job's input video (not its prompt); `"input_image"` = one of the job's
       * input images, refused as possibly copyrighted (only with
       * `class: "copyright"`); `"prompt"` = the provider's own words named the
       * prompt; `"audio"` = they blamed the generated audio. Absent ⇒ unknown.
       * ADDITIVE-OPTIONAL — the union may grow; treat an unknown subject as absent.
       */
      subject?: "input_video" | "input_image" | "prompt" | "audio"
    }
  | {
      /**
       * The provider could not take the job's INPUT VIDEO (refused or failed
       * to process it) without naming a content class. ADDITIVE-OPTIONAL.
       */
      kind: "input-refused"
      subject: "input_video"
    }
  | {
      /** Nodaro's own job policy refused the request or withheld the result. */
      kind: "policy-block"
      policyId: string
      /** User-safe by contract. */
      reason: string
      hookPoint: "request" | "result"
      /** A withheld result whose charge was kept: its credits are not returned. ADDITIVE-OPTIONAL. */
      creditsKept?: true
    }
  | {
      /** A credit reservation was refused partway (`insufficient_credits`, …). */
      kind: "credits"
      code: string
      /**
       * With `code` `external_wallet_denied`: what a deployment's external
       * wallet said, when it said it (its reason, and an offer with its link).
       * ADDITIVE-OPTIONAL.
       */
      reason?: ExternalWalletDenyReason
      offer?: ExternalWalletOffer
      actionUrl?: string
    }
  | {
      /**
       * The job never got a concurrency slot, so it did not run (refunded):
       * the queue timeout ran out (`timeout`), its place in line was lost
       * (`lost`), or a live call's wait ran out (`live-wait`).
       * `waitedMinutes`: whole minutes waited, rounded down. ADDITIVE-OPTIONAL.
       */
      kind: "queue-timeout"
      reason: "timeout" | "lost" | "live-wait"
      waitedMinutes: number
    }
  | {
      /**
       * The provider refused the request as it was sent, naming a fault of it
       * (its status was 400 or 422): the same inputs are refused again, so only
       * a change to them can succeed. Not a content block. `subject`: its
       * words name the input video as the fault. ADDITIVE-OPTIONAL.
       */
      kind: "request-refused"
      subject?: "input_video"
    }
  | {
      /**
       * The input file was refused from what it is, before any provider call
       * (a separation's source): a picture or GIF (`image`), a video without
       * sound (`no-sound`), a video over the size cap (`too-large`). The same
       * file is refused again. ADDITIVE-OPTIONAL — treat an unknown `reason`
       * as an unclassified refusal of the input.
       */
      kind: "input-unusable"
      reason: "no-sound" | "image" | "too-large"
    }

/** One job row as `readJobsOwnedBy` returns it, `output_data` already redacted. */
export interface PluginOwnedJobRow {
  id: string
  status: string
  output_data: Record<string, unknown> | null
  error_message: string | null
  /**
   * The job's `error_hint`, null when it has none (any job that did not fail
   * with a classified verdict). ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump):
   * absent on an older host — read it as `row.error_hint ?? null`.
   */
  error_hint?: PluginJobErrorHint | null
}

/**
 * One job as `readOwnedJob` returns it: `input_data` and `output_data` RAW,
 * server-only `__` keys included — never sent to a client as is.
 */
export interface PluginOwnedRawJob {
  id: string
  status: string
  input_data: Record<string, unknown>
  output_data: Record<string, unknown> | null
  created_at: string
  completed_at: string | null
  /**
   * The job's `error_hint` (see `PluginJobErrorHint`), null when it has none.
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump): absent on an older host.
   */
  error_hint?: PluginJobErrorHint | null
}

/** Structural mirror of `_wait-for-job.ts`'s own (unexported) options. */
export interface PluginWaitForJobOptions {
  jobId: string
  /** Maximum wall-clock to wait. Host default: 120s (image), 300s otherwise. */
  timeoutMs?: number
  /** Stop waiting (status `aborted`) when this fires — the request's signal. */
  signal?: AbortSignal
}

/**
 * Structural mirror of `_wait-for-job.ts`'s own (unexported) result.
 *
 * `pending_review` is NOT a failure and NOT a timeout — the job produced a
 * result whose release is waiting on a human.
 */
export interface PluginWaitForJobResult {
  status: "completed" | "failed" | "cancelled" | "pending_review" | "timeout" | "aborted"
  outputUrl: string | null
  outputData: Record<string, unknown> | null
  error: string | null
  jobType: string | null
  /**
   * A `failed` child's structured failure verdict, as stored on
   * `jobs.error_hint` (see `PluginJobErrorHint`) — a child's failure class
   * without parsing `error`; null on every other status, or when the job has
   * none. ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — absent on an older
   * host; treat `undefined` like null.
   */
  errorHint?: PluginJobErrorHint | null
}

export interface PluginJobSettlement {
  jobId: string
  userId: string
  usageLogId: string
  expectedStatus: "completed" | "failed" | "cancelled"
  actualCredits: number
  receiptHash: string
  providerCostUsd?: number
}
export interface PluginJobSettlementCheckpoint {
  jobId: string
  userId: string
  usageLogId: string
  sequence: number
  actualCredits: number
  ready: boolean
  receiptHash: string
  providerCostUsd?: number
}
export interface PluginJobSettlementResult {
  jobId: string
  usageLogId: string
  actualCredits: number
  releasedCredits: number
  receiptHash: string
  replayed: boolean
}

/**
 * The workflow run a job belongs to, as `readJobExecution` reads it (never
 * from the job's payload, and never from the run's trigger data, which an
 * owner or a webhook caller can word).
 */
export interface PluginJobExecution {
  jobId: string
  /** Who the job runs as — from the job row, which no client can update. A shared or published run's runner is not the workflow's owner. */
  runnerId: string
  /** The workflow node the job runs for, when the orchestrator recorded it (job row). */
  nodeId: string | null
  /** The run (job row). */
  executionId: string
  /**
   * Through the run row, which its user may re-point to another workflow of
   * THEIR OWN. Good for refusing someone else's run; never proof on its own
   * that the runner may act for a workflow — bind that to rows the runner owns.
   */
  workflowId: string
  workflowOwnerId: string
}

export interface PluginJobsToolkit {
  /** Owner-scoped access to immutable server submission records. */
  readJobSubmissionsOwnedBy?(userId: string, jobIds: ReadonlyArray<string>): Promise<Array<{ id: string; submission_context: Record<string, unknown> }>>
  /**
   * The workflow run a job belongs to — its runner, its node and its owner —
   * read host-side by job id, for a job that may act only for the run's
   * owner. Never the run's trigger data (owner- or caller-worded). Scoped to the
   * runner the handler already holds (`ctx.jobUserId`): someone else's job
   * reads as no run. Null for a job outside any run; a read error throws
   * rather than reading as "no run".
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  readJobExecution?(jobId: string, scope: { runnerId: string }): Promise<PluginJobExecution | null>
  /**
   * The status of jobs THIS user owns, by id, redacted.
   *
   * Ids the caller does not own — and ids that name nothing at all — are
   * simply absent from the answer, which is what makes the two
   * indistinguishable to everything downstream. The owner filter is part of
   * the QUERY, never a post-filter in JS: a read that fetches rows it must
   * then throw away is one refactor away from keeping them.
   *
   * `output_data` comes back through `redactPrivateJobOutput` (its `__`
   * server-only keys dropped, then `redactPrivateJobData`), for the same
   * reason every other job reader applies it — it can carry server-only
   * fields, and a landed result is persisted on a document that can later be
   * shared by link. An empty id list issues no query. A read ERROR throws
   * rather than reading as "nothing landed", which would invite a caller to
   * give up on a render that is sitting there finished.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  readJobsOwnedBy?(userId: string, jobIds: readonly string[]): Promise<PluginOwnedJobRow[]>
  /**
   * ONE job THIS user owns, with `input_data` and `output_data` RAW —
   * server-only `__` keys included. For a plugin route that acts on the
   * user's own job and needs its hidden inputs (Trends' Full Quality re-runs a
   * draft from them). The answer is SERVER-SIDE ONLY: never return it, or any
   * `__` key in it, to a client. A client-facing read is `readJobsOwnedBy`
   * (redacted).
   *
   * The owner filter is part of the QUERY: someone else's job and a missing
   * job are the same `null`, as is a malformed id. Any other database error
   * THROWS (`.name === "JobReadError"`, `.retryable === true`,
   * `.code === "job_read_failed"`), never a null that would tell the user
   * "not your job" during an outage. `input_data` absent reads as `{}`.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  readOwnedJob?(jobId: string, userId: string): Promise<PluginOwnedRawJob | null>
  /**
   * Mirrors `waitForJob` (`lib/mcp/tools/_wait-for-job.ts`) — block until a
   * job reaches a terminal state, then hand back its output.
   *
   * The same waiter the MCP tools use, deliberately: the jittered backoff,
   * the abort signal, the one forgiven transient DB error and the held-job
   * (`pending_review`) early return are decisions the host owns, and a plugin
   * polling on its own would re-decide all four differently.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  waitForJob?(opts: PluginWaitForJobOptions): Promise<PluginWaitForJobResult>
  /** Persist the pre-watermark Recast remux base outside owner-readable jobs JSON. */
  storeRecastAudioBase(args: {
    gvpJobId: string
    userId: string
    baseUrl: string
  }): Promise<void>
  /** Read the selected GVP run's server-only remux base. */
  readRecastAudioBase(args: {
    gvpJobId: string
    userId: string
  }): Promise<string | null>
  /** Remove a base staged for a GVP completion that lost its terminal CAS. */
  clearRecastAudioBase(args: {
    gvpJobId: string
    userId: string
    baseUrl: string
  }): Promise<void>
  /** Narrow idempotency replay lookup for revisioned Recast rescores. */
  findJobByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<{
    id: string
    status: string
    input_data: Record<string, unknown> | null
    output_data: Record<string, unknown> | null
    privateUgcAdmission?: unknown
    error_message: string | null
  } | null>
  /**
   * Atomically claims the selected Recast audio revision for one live child.
   * The database resolves initial audio from the selected GVP row, repairs a
   * stale terminal pending child, and refuses a genuinely live competitor.
   */
  claimRecastRescore(args: {
    recastId: string
    childJobId: string
    userId: string
    gvpJobId: string
    expectedAudioRevision: string
    pendingRescore: Record<string, unknown>
  }): Promise<Record<string, unknown>>
  /** Clears `audio.pendingRescore` only when it still belongs to this child. */
  clearRecastRescoreClaim(args: {
    recastId: string
    childJobId: string
    userId: string
  }): Promise<boolean>
  /** Atomically publishes a legacy baked result and completes its live child. */
  publishLegacyRecastRescore(args: {
    recastId: string
    childJobId: string
    userId: string
    gvpJobId: string
    resultUrl: string
    rescore: Record<string, unknown>
  }): Promise<boolean>
  /**
   * Atomically publishes the policy-compliant delivery/current Music state,
   * replaces the terminal manifest, clears the matching claim, and completes
   * the still-live child.
   */
  publishRecastRescore(args: {
    recastId: string
    childJobId: string
    userId: string
    gvpJobId: string
    expectedAudioRevision: string
    resultUrl: string
    audio: Record<string, unknown>
    rescore: Record<string, unknown>
  }): Promise<boolean>
  /** `output` is the job's OUTPUT PAYLOAD (`{ videoUrl, pro: checkpoint }`),
   *  NOT jobs-table columns — the toolkit read-merges it into `output_data`
   *  and completes via the core CAS (`workers/shared.ts` `markJobCompleted`).
   *  NEVER register the core column-level function here raw: PostgREST
   *  rejects payload keys as unknown columns ("Could not find the 'pro'
   *  column"), completion silently no-ops, and finished jobs rot in
   *  status=processing (jobs 1e209599, dbf95612). Returns false only for the
   *  cancelled/already-terminal CAS miss; transient read failures throw. */
  markJobCompleted(
    jobId: string,
    output: Record<string, unknown>,
    extraColumns?: Record<string, unknown>,
  ): Promise<boolean>
  /** Mirrors `setJobProgress` (`workers/shared.ts`). */
  setJobProgress(job: PluginJob, jobId: string, progress: number): Promise<void>
  /** Mirrors `withProgressRamp` (`workers/shared.ts`). */
  withProgressRamp<T>(
    job: PluginJob,
    jobId: string,
    opts: {
      start: number
      cap: number
      tickMs?: number
      tickStep?: number
      softCeiling?: number
      asymptoteFactor?: number
    },
    fn: () => Promise<T>,
  ): Promise<T>
  /** Atomic final settlement of an opt-in reservation; never reprices the admitted ceiling. */
  settleReservedJob?(input: PluginJobSettlement): Promise<PluginJobSettlementResult>
  checkpointReservedJob?(input: PluginJobSettlementCheckpoint): Promise<void>
  settleCheckpointedJob?(usageLogId: string): Promise<boolean>
  /**
   * ADDITIVE-OPTIONAL (`tk.capabilities.routedRuns`). Settles a routed run's
   * parent job held with `http.reserveRoutedRun`: the host charges the fee plus
   * each segment the run sent — its billed cost as the route reported it, by
   * the host's one routed rule, from the parent's route ledger, collecting
   * above the hold or releasing the rest. A segment that reported no verified
   * bill leaves the settlement pending, and a bill far above the
   * run's quote is held for an admin's decision; each raises an internal
   * admin alert, and the call then rejects with nothing charged.
   * `token` is the run token `reserveRoutedRun` returned. The plugin passes
   * no figure. Never use `commitJobCredits` for such a job.
   */
  /** Save durable settlement inputs before publishing the delivered result. */
  prepareRoutedRunSettlement?(
    usageLogId: string, jobId: string, token: string,
    opts?: { waiveFee?: boolean; anchorsGenerated?: number; nonVideoChargedCredits?: number },
  ): Promise<void>
  settleRoutedRun?(
    usageLogId: string,
    jobId: string,
    token: string,
    opts?: {
      /** The run's fee is not charged (a run whose stitch failed: today's rule, the work without the fee). */
      waiveFee?: boolean
      /** Keyframes: how many anchor images the run generated; charged at the unit its hold was priced on, never more than it held. */
      anchorsGenerated?: number
      /** Delivered auxiliary work, bounded by the signed run quote. */
      nonVideoChargedCredits?: number
    },
  ): Promise<void>
  /** Mirrors `commitJobCredits` (`workers/shared.ts`). */
  commitJobCredits(
    usageLogId: string | null | undefined,
    jobId: string,
    providerCostUsd?: number | null,
    extraNonProviderCredits?: number,
    metered?: boolean,
  ): Promise<void>
  /**
   * Nulls `provider_kind` + `provider_call_started_at` on the job row so the
   * reconcile sweep doesn't treat an in-flight handler as a stale pickup
   * (precedent: the add-captions→render handoff,
   * `workers/handlers/ffmpeg.ts:482-497`). Must be called first on every
   * handler entry, including re-picks.
   */
  clearReconcileSentinel(jobId: string): Promise<void>
  /**
   * Mirrors `throwIfJobCancelled` (`lib/job-cancellation.ts`) — an ambient
   * check against the current job's cancellation flag, internally throttled
   * to once per 4s.
   */
  throwIfJobCancelled(options?: { finishStartedVideo?: boolean }): Promise<void>
  /**
   * Shallow-merges `patch` into the job row's `output_data` (read-merge-
   * write) — used for per-segment checkpointing. See `toolkit.ts`'s
   * `updateJobCheckpoint` implementation. See `readJobCheckpoint` below for
   * the read side.
   */
  updateJobCheckpoint(jobId: string, patch: Record<string, unknown>): Promise<void>
  /**
   * Reads and returns the job row's parsed `output_data` (or null). See
   * `toolkit.ts`'s `readJobCheckpoint` implementation.
   */
  readJobCheckpoint(jobId: string): Promise<Record<string, unknown> | null>
  /**
   * Mirrors `markProviderCallStart` (`lib/reconcile/persistence.ts`) — stamps
   * `provider_kind` + `provider_call_started_at=now` on the job row. The
   * video-analysis handler heartbeats `"pre-task"` every 60s so the reconcile
   * sync-sweep never races a live 300s LLM window. `kind` is the reconcile
   * `ProviderKind` (kept as `string` here — structural, no import), never
   * `anthropic-sync-heartbeat`: that kind is written only by the heartbeat of a
   * text call, and a stamp asked for it writes nothing (and the CAS form below
   * answers `error`). A route that stamps `anthropic-sync` and then calls a
   * model through the toolkit's structured calls has them watched like core's
   * own (`lib/live-stream-heartbeat.ts`); calls it makes to a supplier itself
   * are not.
   */
  markProviderCallStart(jobId: string, kind: string): Promise<void>
  /**
   * R38: {@link markProviderCallStart} as a CAS on the live statuses
   * (`markProviderCallStartIfLive`, `lib/reconcile/persistence.ts`) — what a
   * plugin route that reserved a METERED LLM hold (`reserveLlmCall`) stamps
   * immediately before its call. `not-live`: the job was cancelled since the
   * reserve — the call must NOT be sent (the cancel found no stamp and refunded
   * the hold); `error`: not stamped — do not send it either. Release the hold
   * with `settleLlmJob` on an empty spend in both cases.
   */
  markProviderCallStartIfLive(jobId: string, kind: string): Promise<"started" | "not-live" | "error">
  /**
   * Reads a job row by id. Returns the job's id, status, user_id,
   * output_data (jsonb object or null), and error_message, or null if not found.
   * Mirrors a narrow jobs-row read for the pipeline seed lane.
   *
   * `job_type` + `input_data` are ADDITIVE-OPTIONAL (2026-07-21, gvp
   * stop/continue): the app-side select gained them for the continue route
   * (parent-job validation + payload rebuild). Optional in this mirror so a
   * plugin built against the new surface still typechecks against an older
   * app — call sites MUST runtime-guard (`undefined` → the app predates the
   * widened select → respond 503 "backend update required").
   *
   * `job_type` IS THE QUEUE NAME AFTER PICKUP, not the type the plugin's own
   * route admitted: the app's video worker OVERWRITES `jobs.job_type` with the
   * BullMQ `job.name` in the CAS that picks a row up (the app's
   * `workers/video-worker.ts`) — an unconditional overwrite the gallery
   * allowlists depend on, not a backfill. A `row.job_type !== "<admitted type>"` guard is
   * therefore safe only when the lane inserts and enqueues under the SAME
   * string (generate-video-pro's deliberate lockstep). A lane that admits X and
   * enqueues Y must accept BOTH — assuming otherwise is what left the Scene3D
   * advanced preview lane dark for a day (plugins PR #467).
   */
  readJob(jobId: string): Promise<{
    id: string
    status: string
    user_id: string | null
    output_data: Record<string, unknown> | null
    error_message: string | null
    job_type?: string
    input_data?: Record<string, unknown> | null
  } | null>
  /**
   * `readJob`'s twin that tells a DATABASE ERROR apart from "no such row".
   * `readJob` drops the Supabase error and returns null, so a blip reads as
   * "not found" (a 404, or "not your tracks") and blames the user for an
   * outage. This returns null ONLY when the query succeeded and found no row;
   * on a database error it THROWS an Error whose `.name === "JobReadError"`,
   * `.retryable === true` and `.code === "job_read_failed"`, with a message
   * that says the read failed (never that the job is missing, never the
   * database's own text). A route answers it as a retryable 503; a handler
   * rethrows it so the queue's retry policy runs.
   *
   * OPTIONAL (additive-contract convention): absent → the app predates it;
   * feature-detect (`tk.jobs.readJobStrict ?? tk.jobs.readJob`) and keep the
   * old behaviour. Same row shape as `readJob`, `job_type` and `input_data`
   * included.
   */
  readJobStrict?(jobId: string): Promise<{
    id: string
    status: string
    user_id: string | null
    output_data: Record<string, unknown> | null
    error_message: string | null
    job_type?: string
    input_data?: Record<string, unknown> | null
  } | null>
  /**
   * Mirrors `requestJobStop` (`workers/shared.ts`, 2026-07-21) — stamps
   * `jobs.stop_requested_at = now()` on the row. The GRACEFUL-STOP signal:
   * unlike cancel it never flips `status`, so `markJobCompleted`'s live-status
   * CAS still accepts the partial delivery. Observed by the engine through
   * the SAME throttled ambient check as cancellation: `throwIfJobCancelled`
   * throws a `JobStopRequestedError` (identified by `.name ===
   * "JobStopRequestedError"`; cancellation wins when both flags are set).
   * The gvp handler converts it into a partial finalize + honest settle —
   * it must NEVER propagate to the worker layer.
   *
   * OPTIONAL (additive-contract convention): absent → the app predates the
   * stop surface; the stop route responds 503 instead of crashing.
   */
  requestJobStop?(jobId: string): Promise<void>
  /**
   * Route-side CAS fail for SYNCHRONOUS priced routes (first consumer:
   * `/v1/recast/revise`, which has no worker to own its failure path).
   * Flips only LIVE rows (pending/processing) and returns whether WE
   * flipped it — callers refund only on true, mirroring the workers'
   * only-if-we-flipped discipline.
   *
   * OPTIONAL (additive-contract convention): absent → 503 "backend update
   * required" from the consuming route.
   *
   * `detail` (optional, W0): the provider's raw error; the toolkit redacts it (lib/provider-error-detail.ts) into `jobs.error_detail`. Omit when there is no provider text.
   */
  markJobFailed?(jobId: string, errorMessage: string, detail?: string | null): Promise<boolean>
  /**
   * The same CAS and the same boolean, plus `output_data` (2026-09-11, Scene3D
   * refused drafts).
   *
   * It exists for the one shape of failure that still produced something a
   * caller can USE: a Pro 3D run whose scene was built and reviewed and then
   * refused retains that draft as a scene revision and a delivery, and the row
   * has to say WHERE — `sceneRevisionId`, `deliveryId`, `posterAssetId`,
   * `validation.reportAssetId`. Without it the evidence exists and nothing a
   * caller can reach addresses it (staging job fa2111ae, 2026-09-11).
   *
   * A failed row NEVER carries a media URL through here: the producer omits
   * `resultUrl`/`videoUrl` (contracts §5 — a failed job must not masquerade as
   * a video producer), and every reader of `output_data` that resolves media
   * gates on `status` or on the URL field itself.
   *
   * OPTIONAL (additive-contract convention): absent → the plugin falls back to
   * `markJobFailed`; the verdict still settles and the retained revision and
   * delivery stay reachable through their own authenticated routes.
   */
  markJobFailedWithOutput?(jobId: string, errorMessage: string, outputData: Record<string, unknown>,
    detail?: string | null): Promise<boolean>
  /**
   * Exposes the worker-layer refund (`workers/shared.ts` `refundJobCredits`)
   * to routes. Falsy usageLogId no-ops; a string reason always refunds
   * (pre-provider failures — the only kind a synchronous route produces).
   *
   * OPTIONAL (additive-contract convention): absent → 503 from the route.
   */
  refundJobCredits?(usageLogId: string, jobId: string, reason: string): Promise<void>
  /**
   * Commit a DEFERRED child's held reservation exactly as its worker would have
   * at completion (`capabilities.deferredChildSettlement`). Only a child of the
   * running job (the job whose handler calls it); another job's child, or a
   * call outside a job's handler, is refused with a throw. Answers what
   * happened ({@link PluginDeferredSettleOutcome}); it never undoes a release.
   */
  settleDeferredChild?(childJobId: string): Promise<PluginDeferredSettleOutcome>
  /**
   * Refund a DEFERRED child's held reservation (the atomic, payer-aware
   * refund), record it as released with `reason` (server-only, at most 500
   * characters kept) and set its `credits_actual` to 0. Same ownership rule
   * as `settleDeferredChild`, and the same answers; it never refunds a
   * committed charge.
   */
  releaseDeferredChild?(childJobId: string, reason: string): Promise<PluginDeferredSettleOutcome>
  /**
   * Give back EVERY charge of the running job's run — its own fee and every
   * step it made as a child job, settled or still held — because the run came
   * back unchanged (migration 900). Ask it while the run still runs, before its
   * completion: nothing moves until the run is `completed` with an object at
   * `output_data.unchanged`; the host then gives the run back once its handler
   * returns (and a sweep finishes it after a restart). A run that completes
   * without that mark, fails or is cancelled is never given back by it. Only
   * the running job itself (`getJobId()`), and only a job with no parent;
   * anything else throws. A repeat is harmless. Answers
   * {@link PluginRunReleaseOutcome}; `reason` is a short fixed word, server-only.
   *
   * OPTIONAL (additive-contract convention): absent on an older host, which
   * gives back only what the plugin releases itself.
   */
  releaseRun?(reason: string): Promise<PluginRunReleaseOutcome>
  /**
   * The recast direction gate's re-take waiver predicate, as ONE dedicated
   * query (six filters + an OR — the generic select mirror cannot express
   * it, and `maybeSingle()` errors on ≥2 rows). True iff a completed recast
   * PLANNING row (`input_data.type === "recast"`, never `recast-revise`)
   * exists for this user + workflow + analysis AND (created before
   * `cutoverIso` OR `input_data.direction` present).
   *
   * OPTIONAL (additive-contract convention): absent → the gate treats the
   * waiver as un-checkable and responds 503 rather than mis-gating.
   */
  hasWaivingRecastRun?(q: {
    userId: string
    workflowId: string
    analysisJobId: string
    cutoverIso: string
  }): Promise<boolean>
}

// ============================================================================
// tk.http — supabase / queue / credit-guard / request-helpers / zod-error
// ============================================================================

/**
 * Minimal `from().insert().select().single()` chain — the ONLY supabase
 * usage in the VCP route (`ee/routes/voice-changer-pro.ts`). This is NOT a
 * general Supabase client mirror; it is shaped strictly to that one call
 * site, per the Stage 1 "minimal structural interface" rule.
 *
 * `single()` is typed `PromiseLike`, not `Promise` (Task 9 correction: the
 * original mirror declared `Promise`, but `lib/supabase.ts`'s real client is
 * built via `createClient(...)` with no explicit `Database` generic, so its
 * `.from().insert().select().single()` chain resolves to postgrest-js's
 * `PostgrestBuilder`, which implements ONLY `PromiseLike` (`.then`) — it has
 * no `.catch`/`.finally`/`Symbol.toStringTag`, so it is NOT structurally
 * assignable to `Promise`. Verified via `tsc --noEmit` in Task 9 — assigning
 * the real `supabase` export to `PluginHttpToolkit.supabase` failed under
 * the `Promise` declaration with exactly this missing-members error.
 * `PromiseLike` is strictly wider (every `Promise` is a `PromiseLike`) and is
 * the accurate description of "the ONE thing every real call site does:
 * `await` the result" — no behavior changes for any caller.
 * The plugin repo's hand-synced copy (`nodaro-cloud-plugins`
 * `src/contract.ts`) carries the same `PromiseLike` typing — synced in
 * nodaro-cloud-plugins@894e2c4 ("fix(contract): single() returns
 * PromiseLike", referencing this repo's types.ts@241da6f5) — so the two
 * copies are in sync on this member. There is still no automated sync (see
 * the file header); any future edit here must be hand-mirrored there.
 *
 * 2026-07-27 — DELIBERATE ASYMMETRY vs the plugin-side copy: the plugin
 * contract (`nodaro-cloud-plugins` `src/contract.ts`) additionally declares a
 * standalone `from().select().eq().eq().maybeSingle()` chain — the recast
 * create route's workflow ownership pre-check (the honest-400 fix for the
 * `jobs_workflow_id_fkey` 500). That chain is runtime-true here (this file's
 * `buildToolkit` passes the REAL supabase client, which has the full query
 * surface) but is NOT declared on this mirror: checking the real client's
 * generic `select` against any structural `select` signature sends
 * postgrest-js's type-level select-string parser into unbounded instantiation
 * and fails the `buildToolkit` return with TS2589 ("excessively deep") —
 * verified 2026-07-27 with both `string` and literal `"id"` column typings.
 * So this side stays shaped to what tsc CAN verify (the insert chain), and
 * the plugin side documents the wider runtime promise.
 */
export interface PluginSupabaseClient {
  from(table: string): {
    insert(values: Record<string, unknown>): {
      select(columns: string): {
        single(): PromiseLike<{ data: { id: string } | null; error: { message: string } | null }>
      }
    }
  }
}

/** Mirrors `CreditReservation` (`middleware/credit-guard.ts`). */
export interface PluginCreditReservation {
  usageLogId: string
  creditsReserved: number
  watermark: boolean
  creditOverride?: number
}

/**
 * The body a reply refused at its reservation was answered with
 * (`reserveRefusalEnvelope`, `lib/reserve-errors.ts`): the stable code and its
 * fixed message, and, beside `external_wallet_denied`, what a deployment's
 * external wallet said (its `reason`, and an `offer` with its `actionUrl`),
 * each only when the host kept it.
 */
export interface PluginReserveRefusalBody {
  readonly error: {
    readonly code: string
    readonly message: string
    readonly reason?: ExternalWalletDenyReason
    readonly offer?: ExternalWalletOffer
    readonly actionUrl?: string
  }
}

/** Mirrors `CreditGuardOpts` (`middleware/credit-guard.ts`). */
export interface PluginCreditGuardOpts {
  /** Already charged credits for a routed request; undefined uses the ordinary pricing hook. */
  computeChargedCredits?: (parsedBody: unknown) => number | undefined | Promise<number | undefined>
  computeCredits?: (parsedBody: unknown) => number | Promise<number>
  dedup?: boolean
  /** P14: wealth-check-only guard — the route never reserves in-request, so
   *  the preflight stays PERSONAL even under a workspace billing context.
   *  Additive-optional (no CONTRACT_VERSION bump); today's plugin routes all
   *  reserve in-request via `tk.reserveCreditsForJob` and take the default. */
  checkOnly?: boolean
  /** The model this request RUNS on — the model it names, or the default the
   *  route fills in when it names none — in catalog / LLM-registry ids, before
   *  any internal swap. Judged by the deployment's model restriction before
   *  anything is reserved, and asked only where models are restricted; must
   *  not throw on a malformed body. A route whose request can run a model by
   *  default declares it. Additive-optional (no CONTRACT_VERSION bump). */
  runModel?: (req: FastifyRequest) => string | readonly string[] | undefined
}

/**
 * Minimal structural mirror of the undici `Response` subset `fetchImageBytes`
 * actually reads: `.ok`, `.status`, `.headers.get(...)`, `.arrayBuffer()`.
 */
export interface PluginFetchResponse {
  readonly ok: boolean
  readonly status: number
  readonly headers: { get(name: string): string | null }
  arrayBuffer(): Promise<ArrayBuffer>
  /**
   * Streaming body. The reason it exists: `arrayBuffer()` buffers whatever the
   * upstream sends before anyone can measure it, so a lying or absent
   * `content-length` on an attacker-influenced URL is an unbounded allocation.
   * A reader lets a caller enforce a real byte ceiling and destroy the socket
   * the moment it is crossed. Structurally satisfied by `ReadableStream`.
   */
  readonly body?: PluginFetchBody | null
}

/** The `ReadableStream` subset a bounded reader needs. */
export interface PluginFetchBody {
  getReader(): PluginFetchBodyReader
  cancel(reason?: unknown): Promise<void>
}

/** The `ReadableStreamDefaultReader<Uint8Array>` subset a bounded reader needs. */
export interface PluginFetchBodyReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>
  cancel(reason?: unknown): Promise<void>
  releaseLock(): void
}

/**
 * The `SafeFetchInit` (`lib/safe-fetch.ts`) subset a plugin may pass. Narrowed
 * on purpose: it carries no `body`, no `dispatcher` and no credential-bearing
 * member, so widening the init cannot be used to turn the SSRF-checked fetch
 * into a general-purpose outbound client.
 */
export interface PluginSafeFetchInit {
  method?: "GET" | "HEAD"
  headers?: Record<string, string>
  /** Cancels the request; applied in addition to `timeoutMs`. */
  signal?: AbortSignal
  /** Per-request timeout in ms. The host defaults to 30s when unset. */
  timeoutMs?: number
  redirect?: "follow" | "error" | "manual"
}

/**
 * Mirrors the return shape of `computeVoiceChangerProPricing`
 * (`ee/billing/voice-changer-pro-credits.ts`). BASE (pre-markup) credits:
 * the per-minute speech-to-speech unit and the per-1K Re-speak unit are read
 * from `model_pricing` (static seed as fallback), each slot priced as
 * `max(floor, ceil(unit × stemSec / 60))` / `max(floor, ceil(chars/1000) × per1K)`.
 * On a host that prices speech by length (SPEECH_LENGTH_PRICING_ENABLED), a
 * Re-speak slot is instead priced exactly as the Text to Speech node prices
 * the same text on the slot's engine model (v3 → `elevenlabs-v3`, v4 →
 * `elevenlabs-v4`): per started 100 characters with the speech floor;
 * `respeakCredits` carries the result, `respeakPer1K` still reports the flat
 * row. The speech-to-speech slots and `floor` are the same either way.
 */
export interface VoiceChangerProPricing {
  unitPerMinute: number
  respeakPer1K: number
  floor: number
  stsCredits: number[]
  respeakCredits: number[]
  reserveBase: number
}

/**
 * Mirrors the return shape of `computeVoiceChangerProAnalyzePricing`
 * (`ee/billing/voice-changer-pro-credits.ts`): the analyze step priced by the
 * length of its clip. BASE (pre-markup) credits: the unit is the
 * `voice-changer-pro-analyze` row per minute of clip, prorated per second.
 */
export interface VoiceChangerProAnalyzePricing {
  /** BASE credits per minute of clip (admin-tunable). */
  unitPerMinute: number
  /** BASE floor: the minimum billable length at the unit. */
  floor: number
  /** BASE credits for the clip; for an unknown length, the reservation ceiling. */
  reserveBase: number
}

/**
 * Mirrors the return shape of `computeVoiceChangerProTranslatePricing`
 * (`ee/billing/voice-changer-pro-credits.ts`) — the translate step of
 * "Re-speak in another language". BASE (pre-markup) credits: the floor is
 * the `voice-changer-pro-translate` row, the reservation is a CEILING per
 * started 1K source characters for the tier; the worker commits the metered
 * actual under it.
 */
export interface VoiceChangerProTranslatePricing {
  /** BASE floor — the `voice-changer-pro-translate` row (admin-tunable). */
  floor: number
  /** BASE reservation ceiling per started 1K source characters for the tier. */
  ceilingPer1K: number
  /** max(floor, ceil(sourceChars / 1000) × ceilingPer1K) — pre-markup. */
  reserveBase: number
}

/**
 * Mirrors the return shape of `computeGenerateVideoProPricing`
 * (`ee/billing/generate-video-pro-credits.ts`) — the pro split/pricing
 * formula's single source of truth, shared by the route's credit-guard
 * `computeCredits` and the node-executor override path.
 */
export interface GenerateVideoProPricing {
  sourceSegmentDurations?: number[]
  /** Upper-bound reservation awaiting action-aligned planning. */
  segmentPlanning?: { mode: "short" | "long"; durationSec: number; minSeg: number; maxSeg: number; lossSec: number; capSec: number }
  mode: "single" | "multi"
  clampedDurationSec: number
  segmentCount: number
  totalRawSec: number
  segmentDurations: number[]
  feeBase: number // 0 when mode === "single"
  noRefPerSec: number
  refPerSec: number
  tailSec: number
  reserveBase: number // pre-markup
  creditIdentifier?: string // single mode: the plain composite identifier
  /** CONTINUATION billing floor (2026-07-21, gvp continue): 1-based segment
   *  the CHILD job starts paying from. Segments below it were delivered and
   *  billed by the parent job — `commitBase` charges only `feeBase` + the
   *  ref-rate for segments ≥ this index (each consumes a continuation tail,
   *  including the first new one, which re-seeds off the parent prefix).
   *  Absent / 1 → the classic formula, byte-identical. */
  billFromSegment?: number
  /** KEYFRAMES render method (2026-08-03) — present ONLY when the run was
   *  priced under it (scene-decomposed: every segment at the no-ref rate, no
   *  continuation-tail term). Absent → the classic extend chain. This is also
   *  how a plugin detects an app that predates the field: request
   *  `renderMethod: "keyframes"` and check whether it comes back. */
  renderMethod?: "keyframes"
  /** KEYFRAMES anchor budget (pre-markup, already included in `reserveBase`)
   *  — WORST CASE: 2 anchor images per segment at the anchor image model's
   *  base credit. The engine commits actuals (metered down), so this only
   *  ever refunds. Absent on extend runs and on keyframes CONTINUATIONS,
   *  which re-use the parent's already-paid-for anchors. */
  anchorReserve?: number
}

/**
 * Mirrors the return shape of `computeEditVideoProPricing`
 * (`ee/billing/edit-video-pro-credits.ts`) — the edit-video-pro reserve
 * formula's single source of truth (route computeCredits + DAG override +
 * the engine's commit math all derive from it). Reserve probes the source
 * server-side (spec rev4); `probe` is null when the probe failed and the
 * reserve worst-cased (top tier + tail/refIn assumed).
 */
export interface EditVideoProPricing {
  mode: "replace"
  spanStartSec: number
  spanEndSec: number // possibly clamped: ≤ spanStart+maxSpan, and ≤ probed D
  clampedSpanSec: number
  maxSpanSec: number
  segmentCount: number
  segmentDurations: number[]
  totalRawSec: number // S′ at reserve
  refsSecReserve: number
  outerSeamLossReserve: number
  feeBase: number
  refPerSecByResolution: Record<string, number>
  reserveResolution: string
  reserveBase: number // pre-markup
  probe: { width: number; height: number; durationSec: number } | null
  /** Probe succeeded AND requested spanEnd > D + tolerance. Money was clamped
   *  to D; callers REJECT before reserving (route 400 / DAG throw). */
  spanExceedsSource: boolean
}

/** The queue options a plugin may pass with a job (`tk.http.videoQueue.add`, `tk.http.enqueueJob`). */
export interface PluginQueueJobOptions {
  attempts?: number
  jobId?: string
}

/** One job of `tk.http.enqueueJobs`: the row the route inserted and reserved, and how to queue it. */
export interface PluginQueuedJob {
  jobId: string
  name: string
  data: Record<string, unknown>
  opts?: PluginQueueJobOptions
}

export interface PluginHttpToolkit {
  /** Check the actual source before a Wave depth render. Only a recorded pass can cover its derived video. */
  checkWaveSource?(jobId: string, userId: string, model: string, sourceUrl: string): Promise<string | null>
  /** This host stores internalRequest.jobSubmission on the initial job insert. */
  supportsJobSubmissionContext?: true
  /** Applies the same configured service/global markup used by creditGuard to
   *  a dynamic pre-markup total, without checking balance or reserving it. */
  applyCreditMarkup(modelIdentifier: string, baseCredits: number): Promise<number>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * The charge-time price of each UGC builder call (`{ tool, args }`, MCP
   * argument names), one number per call, in order — the same rows and the same
   * gates the credit guard uses for that payer. An unpriceable call rejects;
   * it is never priced 0. Nodaro Cloud only: rejects on any other edition.
   */
  priceUgcCalls?(
    caller: { userId: string; billingContext?: PluginBillingContext },
    calls: ReadonlyArray<{ tool: string; args: Readonly<Record<string, unknown>> }>,
  ): Promise<number[]>
  /** Mirrors `supabase` (`lib/supabase.ts`), shaped to VCP route usage. */
  supabase: PluginSupabaseClient
  /**
   * Mirrors `videoQueue` (`lib/queue.ts`), narrowed to the one method used.
   *
   * @deprecated in a request handler: queue the job with `enqueueJob` (or
   * `enqueueJobs`), which fails and refunds a job the queue refuses and
   * answers the request. A bare `add` the queue refuses leaves the row
   * `pending`, holding its credits and its Idempotency-Key, until the
   * never-started sweep (about 30 minutes), and a retry with the same key is
   * answered with that dead job. Kept, unchanged, for a plugin built before
   * `enqueueJob` existed and for a path with no request in hand (a worker's
   * or a recovery sweep's own re-add).
   */
  videoQueue: { add(name: string, data: Record<string, unknown>, opts?: PluginQueueJobOptions): Promise<unknown> }
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it; an older
   * host has no such member (queue with `videoQueue.add` there).
   *
   * Queue the job `jobId` a plugin route inserted and reserved, on the video
   * queue under `name` (the worker dispatches it by that name), its payload
   * `data` passed as `videoQueue.add` passes it. The host's own
   * `enqueueRouteJob` (`lib/enqueue-route-job.ts`), the helper every core
   * route queues through:
   *   - queued: nothing is sent; the route answers as it always did;
   *   - refused by the queue (its store answered an error, or the connection
   *     closed): the job is failed from `pending` with its Idempotency-Key
   *     released in the same write, its credits refunded (confirmed), and the
   *     request answered `500 internal_error`. A job that is no longer
   *     `pending` has moved on (a worker claimed it): nothing is sent, as
   *     started.
   * Never throws. The route's next statement is `if (reply.sent) return`,
   * the same contract as `reserveCreditsForJob`.
   */
  enqueueJob?(
    req: FastifyRequest,
    reply: FastifyReply,
    jobId: string,
    name: string,
    data: Record<string, unknown>,
    opts?: PluginQueueJobOptions,
  ): Promise<void>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   *
   * `enqueueJob` for a route that queues several jobs it inserted and
   * reserved, in order (the host's `enqueueRouteJobs`). When the queue
   * refuses one, that job and every job after it are failed and refunded as
   * `enqueueJob` does; the ones already queued keep running, and the request
   * is answered `500 internal_error` with `error.startedJobIds` naming them.
   * Never throws; `if (reply.sent) return` follows.
   */
  enqueueJobs?(
    req: FastifyRequest,
    reply: FastifyReply,
    jobs: ReadonlyArray<PluginQueuedJob>,
  ): Promise<void>
  /** Mirrors `creditGuard` (`middleware/credit-guard.ts`). */
  creditGuard(
    modelResolver: (req: FastifyRequest) => string,
    opts?: PluginCreditGuardOpts,
  ): (req: FastifyRequest, reply: FastifyReply) => Promise<void>
  /**
   * ADDITIVE-OPTIONAL (`tk.capabilities.routedRuns`). Holds a routed run
   * (`PluginRoutedRunPricing` from its pricing) for `jobId`: exactly
   * `route.reserveChargedCredits` (charged credits — not marked up again),
   * under the run's fee id, with the same balance check and refusals as
   * `reserveCreditsForJob`. Resolves the reservation and the run `token`
   * (bound to this job, its user and the environment, valid 48 h) that every
   * segment is sent with; undefined when a reply was sent (a refusal, or a
   * quote that does not verify — 503 `video_route_unavailable`).
   */
  /** Quote each UGC take on its selected route, plus the bounded auxiliary work. */
  quoteUgcRoutedClip?(args: {
    video: { tool: string; args: Readonly<Record<string, unknown>> }
    takes: number
    nonVideoChargedCredits: number
    hasReferenceAudio?: boolean
  }): Promise<PluginRoutedRunPricing | undefined>
  reserveRoutedRun?(
    req: FastifyRequest,
    reply: FastifyReply,
    jobId: string,
    route: PluginRoutedRunPricing,
  ): Promise<(PluginCreditReservation & { token: string }) | undefined>
  /** Mirrors `reserveCreditsForJob` (`middleware/credit-guard.ts`). */
  reserveCreditsForJob(
    req: FastifyRequest,
    reply: FastifyReply,
    jobId: string,
    modelIdentifier: string,
  ): Promise<PluginCreditReservation | undefined>

  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * Can the payer of this request afford `credits` (final, already marked-up
   * credits) right now? Payer-aware exactly as creditGuard's balance check
   * (personal, workspace, deployment payer). Holds nothing and leaves nothing on
   * the request (no reservation, no creditOverride). Resolves { ok: true }, or
   * { ok: false, statusCode, body } where statusCode/body are exactly what
   * creditGuard sends when the balance is short (same code, same message shape).
   * Rejects on an internal failure. Cloud only (hasCredits()); absent elsewhere.
   */
  checkPayerCanAfford?(req: FastifyRequest, credits: number): Promise<{ ok: true } | { ok: false; statusCode: number; body: unknown }>

  /** Optional atomic job reservation with exact replay and transactional ledger. */
  reserveCreditsForJobOnce?(
    req: FastifyRequest, reply: FastifyReply, jobId: string, modelIdentifier: string,
  ): Promise<PluginCreditReservation | undefined>;
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * The reservation refusal the host answered `reply` with, when a reservation
   * (`reserveCreditsForJob`, `reserveCreditsForJobOnce`, `reserveRoutedRun`)
   * was refused with a mapped code: a copy of the body it sent, so a route
   * that keeps a record of its own (a row's "why it did not start" line) can
   * say what the caller was told. Undefined for a reply answered any other way
   * (an insufficient balance answered by the balance check among them).
   * Mirrors `sentReserveRefusalOf` (`lib/sent-reserve-refusal.ts`).
   */
  sentReserveRefusal?(reply: FastifyReply): PluginReserveRefusalBody | undefined
  /** Mirrors `safeUrlSchema` (`lib/url-validator.ts`). */
  safeUrlSchema: ZodType<string>
  /** Mirrors `extractWorkflowId` (`lib/request-helpers.ts`). */
  extractWorkflowId(body: unknown): string | null
  /** Mirrors `extractNodeId` (`lib/request-helpers.ts`). */
  extractNodeId(body: unknown): string | null
  /** Mirrors `extractForcePrivate` (`lib/request-helpers.ts`). */
  extractForcePrivate(body: unknown): boolean
  /** Mirrors `extractMcpClient` (`lib/extract-mcp-client.ts`). */
  extractMcpClient(rawBody: unknown): string | null
  /** Mirrors `buildJobInputData` (`lib/job-input-data.ts`). */
  buildJobInputData(body: Record<string, unknown>, type: string): Record<string, unknown>
  /** Mirrors `formatZodError` (`lib/zod-error.ts`). */
  formatZodError(error: ZodError): {
    message: string
    issues: Array<{ path: string; message: string }>
  }
  /**
   * Mirrors `safeFetch` (`lib/safe-fetch.ts`), narrowed: the only real call
   * site (`fetchImageBytes`) never passes `init`, so the member omits it
   * rather than importing undici's `SafeFetchInit`/`Response` types.
   */
  safeFetch(url: string, init?: PluginSafeFetchInit): Promise<PluginFetchResponse>
  /** Public HTTP bytes, SSRF checked, 30s timeout and streaming cap (1–25 MiB).
   * Caller must separately authorize the source. No storage credentials. */
  safeFetchBytes?(url: string, maxBytes: number): Promise<Buffer>
  /**
   * Inserts the plugin's own row into `jobs`, race-proof on `idempotencyKey`
   * (`insertStampedJobIdempotent`, `lib/insert-job.ts`).
   * P14: the optional context stamps the payer pair (workspace_id/org_id)
   * onto the row — which also trips the DB privacy clamp for workspace work.
   * Additive-optional: an older plugin's rows stay personal-shaped. No
   * session or origin is stamped; that is `insertJobWithProvenance`.
   *
   * The row passes the same request gate as every core job before it exists:
   * a blocked account, an input naming a restricted file, and every request
   * policy the deployment registered (one that throws blocks: fail-closed).
   * A refusal rejects with a `PluginHttpError` (identify it by
   * `.name === "PluginHttpError"`): 422 `job_blocked`, the same refusal
   * `insertJobWithProvenance` throws. Send it verbatim
   * (`reply.status(err.statusCode).send(err.body)`) or hand it to
   * `sendInternalError`, which answers it the same way. Any other failure
   * (the database) is re-thrown unchanged. With nothing registered and an
   * unblocked account the row is written exactly as before.
   */
  insertJobWithIdempotencyKey(
    data: Record<string, unknown> & { user_id: string },
    idempotencyKey: string | null | undefined,
    billingContext?: PluginBillingContext,
    /** The originating request. When given, the toolkit stamps the calling
     *  surface (`source` / `source_detail`, `lib/job-source.ts`) UNDER the
     *  plugin's row — caller-supplied columns still win — so plugin jobs stop
     *  rendering as "—" in /admin/jobs. Additive-optional (no contract bump):
     *  an older plugin omits it and its rows stay unstamped as before. */
    req?: FastifyRequest,
  ): Promise<{ id: string; created: boolean }>
  /**
   * The request job funnel for a plugin route: mirrors `insertJobIdempotent`
   * (`lib/insert-job.ts`). On top of `insertJobWithIdempotencyKey` it stamps
   * what a core route's job carries — the request's validated `session_id`
   * (`sessionId` in `req.body`), its client `input_data.origin` (`origin` in
   * `req.body`), the calling surface, and the P14 payer pair from
   * `req.billingContext` — and runs the job-policy gate before any row exists.
   * A plugin-written `session_id` / `input_data.origin` is replaced by the
   * request's.
   *
   * A refusal of the request rejects with a `PluginHttpError` (identify it by
   * `.name === "PluginHttpError"`) whose `statusCode` + `body` the route sends
   * verbatim: a session the caller may not use → 404, an `origin` that is not
   * a slug → 400, a job-policy block → 422. Any other failure (the database)
   * is re-thrown unchanged.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  insertJobWithProvenance?(
    req: FastifyRequest,
    row: Record<string, unknown> & { user_id: string },
    idempotencyKey: string | null | undefined,
  ): Promise<{ id: string; created: boolean }>
  /**
   * Mirrors `computeVoiceChangerProPricing`
   * (`ee/billing/voice-changer-pro-credits.ts`) — see `VoiceChangerProPricing`.
   * Same dynamic-import gate as `computeGenerateVideoProPricing` below.
   * Additive-optional (no contract bump): `?.`-guard it and fall back to the
   * plugin's own constants when the host predates it.
   */
  computeVoiceChangerProPricing?(args: {
    /** Stem seconds per speech-to-speech slot (prorated per second, rounded up
     *  to the next credit); null/0 = unknown → one minute. */
    stsSlotSeconds: ReadonlyArray<number | null | undefined>
    /** Re-spoken chars per Re-speak slot; null/0 = unknown → one 1K bucket. */
    respeakChars: ReadonlyArray<number | null | undefined>
    /** The engine of each Re-speak slot, index-aligned with `respeakChars`
     *  (`"v3"` | `"v4"`); absent, shorter, null or unknown → v3. Picks the
     *  text-to-speech row the slot is priced on where the host prices speech
     *  by length; ignored otherwise. Additive-optional (no contract bump):
     *  a plugin that omits it prices every Re-speak slot as v3. */
    respeakEngines?: ReadonlyArray<string | null | undefined>
    /** Whether each Re-speak slot speaks a translation, index-aligned with
     *  `respeakChars`. RESERVE ONLY: a translated v4 slot is priced on its
     *  transcript × the host's translated allowance (`respeakReservedChars`,
     *  `ee/billing/voice-changer-pro-pricing.ts`), so the plugin sends the
     *  transcript's own count. A metered commit never sends it. Honoured
     *  where `tk.capabilities.voiceChangerProRespeakSlotArgs` is true; an
     *  older host ignores it (the plugin multiplies itself there). */
    respeakTranslated?: ReadonlyArray<boolean | null | undefined>
  }): Promise<VoiceChangerProPricing>
  /**
   * The translate step's reservation ceiling from the host's `model_pricing`
   * floor — see `VoiceChangerProTranslatePricing`. Same dynamic-import gate
   * as `computeVoiceChangerProPricing` above. ADDITIVE-OPTIONAL (no contract
   * bump): `?.`-guard it; an older host prices at the plugin's constants.
   */
  computeVoiceChangerProTranslatePricing?(args: {
    /** Characters of SOURCE text the translation is asked for. */
    sourceChars: number
    tier: "economy" | "standard" | "premium"
  }): Promise<VoiceChangerProTranslatePricing>
  /**
   * The analyze step's price for a clip of `sourceSec` seconds, from the
   * host's `model_pricing` unit: see `VoiceChangerProAnalyzePricing`. An
   * unknown length (null, 0) prices the reservation ceiling. Same
   * dynamic-import gate as `computeVoiceChangerProPricing`. ADDITIVE-OPTIONAL
   * (no contract bump): `?.`-guard it; an older host has no such member and
   * reserves the row as it is.
   */
  computeVoiceChangerProAnalyzePricing?(args: {
    sourceSec: number | null | undefined
  }): Promise<VoiceChangerProAnalyzePricing>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — feature-detect it
   * (`typeof tk.http.unitRatePrice === "function"`).
   * The BASE (pre-markup) price of `units` of a per-unit rate (`rateId`, e.g.
   * `speaker-view:proxy` per output minute), read through the lookup that
   * prices the rate's whole-run quote (`<rateId>:<units>u`): the rate's
   * `model_pricing` row, else `STATIC_CREDIT_COSTS` (a plugin's
   * `staticCreditCosts()` included), × the units, rounded up once.
   * `unitBaseCredits` is the row itself, from the same read — stamp it on the
   * job so a later count-based commit prices at the rate the reserve used.
   * Hand `baseCredits` to `creditGuard`'s `computeCredits` (which marks it up),
   * so an admin's retune of the row moves the route's charge with its quote.
   * A rate priced nowhere rejects (`PriceNotConfiguredError`), as its quote
   * does. Cloud-only: rejects on any other edition.
   */
  unitRatePrice?(rateId: string, units: number): Promise<{ unitBaseCredits: number; baseCredits: number }>
  /**
   * Mirrors `computeGenerateVideoProPricing`
   * (`ee/billing/video-pro-run-pricing.ts`) — see `GenerateVideoProPricing`.
   * Core may not statically import `ee/`; the toolkit implementation reaches
   * it via a runtime-gated dynamic `import()` (mirrors
   * `middleware/credit-guard.ts`'s shim pattern and `load.ts`'s
   * `applyStaticCreditCosts`/`applyPipelinePrompts`).
   */
  /**
   * The BASE (pre-markup) credits a Seedance 2.5 draft finalize costs, from the
   * draft's delivered length and — for a draft made with a reference VIDEO —
   * the draft's own probe of its reference clips (input + output seconds).
   * `creditId` is the row the host would reserve under; mark it up with
   * `applyCreditMarkup(creditId, baseCredits)`. Without a reference video the
   * base is the `seedance-2-5-hd:{N}s` row, DB-first (`model_pricing` over
   * `STATIC_CREDIT_COSTS` — admin overrides apply). With one it is the
   * per-second rate of `STATIC_CREDIT_COSTS["seedance-2-5-hd:8s-ref"]` ONLY
   * (no DB read, so an admin override of a `-ref` row does not apply) × the
   * input + output seconds — the same rule as the generation reference lane
   * (`ee/billing/seedance2-ref-video-credits.ts`). Cloud-only, same dynamic-import gate as
   * `computeGenerateVideoProPricing`. ADDITIVE-OPTIONAL (no contract bump).
   */
  /**
   * The CHARGED credits a Seedance 2 / Kling 4.0 reference-video run holds and
   * is expected to settle at, from reference clips the caller has ALREADY
   * measured — for a clip that only exists after the quote (Cast Swap cuts its
   * clip once it has quoted). `hold` is exactly what the run reserves (the
   * reservation's own rule, `seedance2RefVideoHeldOutputSec`: an Auto run's
   * output held at the longest clip rounded up plus a second);
   * `expected` is what it should settle at once delivered, null when a clip
   * is unmeasurable. `resolution` is the one the run's body will carry
   * (absent = the model's own default, which such a run renders and is held
   * at). `duration` is the requested duration (-1 = Auto);
   * `durationsSec` the measured clip lengths in seconds, in request order
   * (null or NaN = unmeasurable, priced at the worst case). `referenceTaskType`
   * is the one the run's body will carry (absent = none), resolved as the run
   * resolves it: a run that declares `"reference"` with an Auto duration is held
   * at the model's longest output, not at its longest clip. Rejects for a
   * model whose price does not follow its reference clips. Cloud-only.
   * Present when `tk.capabilities.seedanceRefVideoQuote` is true;
   * `referenceTaskType` is read when `tk.capabilities.seedanceReferenceTaskType`
   * is true too. ADDITIVE-OPTIONAL (no contract bump).
   */
  quoteSeedanceRefVideo?(args: {
    provider: string
    resolution?: string
    duration?: number
    draft?: boolean
    referenceTaskType?: SeedanceReferenceTaskType
    durationsSec: ReadonlyArray<number | null>
    /**
     * ADDITIVE-OPTIONAL. The service the clip's job will run under (the parent's
     * job type, e.g. "cast-swap"): a model the admin routed for it is quoted as
     * its admission will hold it. Absent: the type of the job this call runs in.
     */
    routeService?: string
  }): Promise<{ hold: number; expected: number | null }>
  computeSeedanceDraftFinalizePricing?(args: {
    /** The draft's delivered length in seconds (rounded to the billed whole seconds). */
    draftDurationSec: number
    /** The draft's reference-clip durations; empty/absent = no reference video. */
    refVideoDurationsSec?: ReadonlyArray<number | null>
  }): Promise<{ creditId: string; baseCredits: number }>
  computeGenerateVideoProPricing(args: {
    /** Planning alone does not reserve or contact a video supplier. */
    planOnly?: boolean
    /** The first generated segment continues a supplied opening video. */
    hasOpeningVideo?: boolean
    /** Re-plan an already reserved run without selecting its supplier again. */
    existingReservation?: boolean
    sourceSegmentDurations?: number[]
    segmentMode?: "short" | "long" | "max"
    provider: string
    resolution: string
    durationSec: number
    /** Per-join continuation-tail length (seconds), clamped app-side to
     *  [2, 5]; omitted → default 2. Additive-optional (no contract bump). */
    tailSec?: number
    /** Recommended segment length (seconds), clamped app-side to [4, 15];
     *  omitted → the classic pack-to-cap split. Additive-optional. */
    preferredSegmentSec?: number
    /** EXPLICIT per-segment durations (scene-aligned split, 2026-08-03) —
     *  validated app-side (ints 4..15, ≤24 entries, sum ===
     *  ceil(clampedD + 0.3×(n−1)); throws otherwise) and priced VERBATIM;
     *  echoed back on `GenerateVideoProPricing.segmentDurations`, which is how
     *  a plugin detects an older app that ignored the field. Takes precedence
     *  over `preferredSegmentSec`. Additive-optional (no contract bump). */
    segmentDurations?: number[]
    /** RENDER METHOD (2026-08-03) — "keyframes" prices the scene-decomposed
     *  shape: every segment at the no-ref rate, NO continuation-tail term,
     *  plus a worst-case 2-anchors-per-segment budget (see
     *  `GenerateVideoProPricing.renderMethod`/`anchorReserve`). Omitted /
     *  "extend" → the classic chain, byte-identical. Additive-optional. */
    renderMethod?: "extend" | "keyframes"
    /** ANCHORS ALREADY BOUGHT (interactive mode S2, 2026-08-04): the run is
     *  rendering from stills the caller already generated and paid for, so it
     *  holds NO anchor budget — without this a 14-scene run reserves ~1,260
     *  credits it will never spend, which is how a run 402s at the finish line
     *  on a balance that was always sufficient. `anchorReserve` is then absent
     *  from the result, which is also how a plugin detects an older app that
     *  ignored the field (it would come back non-zero). Additive-optional. */
    anchorsSeeded?: boolean
    /** ANCHOR ASPECT (2026-08-04) — the ratio the anchor wave will actually
     *  render at (`"adaptive"`/absent resolved to `"16:9"` plugin-side by
     *  `anchorAspectFor`). Keyframes only; moves ONLY the anchor unit price,
     *  since ratios GPT Image 2 cannot render (21:9) fall back to the pricier
     *  nano-banana-pro. Additive-optional — absent prices at that fallback,
     *  which is exactly what a plugin predating the field spends. */
    aspectRatio?: string
    /** AUDIO (2026-11-12) — the `generateAudio` the run passes in every
     *  segment's `providers.imageToVideo` / `textToVideo` options (its
     *  effective value: false on a lane that renders silent). Each segment is
     *  priced at the audio its model renders from exactly that field, the
     *  options the toolkit hands the provider: PixVerse V6 Max follows it,
     *  Kling 3.0 renders its sound whatever it says, and a model whose price
     *  does not depend on audio ignores it. Absent → the engine's own default,
     *  on. Additive-optional. */
    generateAudio?: boolean
  }): Promise<GenerateVideoProPricing & { /** ADDITIVE-OPTIONAL: present when the run is routed (`PluginRoutedRunPricing`). */ route?: PluginRoutedRunPricing }>
  /**
   * Mirrors `computeEditVideoProPricing` (`ee/billing/video-pro-run-pricing.ts`)
   * — same runtime-gated dynamic `import()` shim as
   * `computeGenerateVideoProPricing` above. `sourceUrl` optional: absent or
   * unreachable degrades to the worst-case reserve instead of throwing.
   */
  computeEditVideoProPricing(args: {
    provider: string
    sourceUrl?: string
    spanStart: number
    spanEnd: number
  }): Promise<EditVideoProPricing & { /** ADDITIVE-OPTIONAL: present when the run is routed (`PluginRoutedRunPricing`). */ route?: PluginRoutedRunPricing }>
  /**
   * Mirrors `computeGenerateVideoProContinuationPricing`
   * (`ee/billing/video-pro-run-pricing.ts`, 2026-07-21) — the CONTINUE
   * reserve: the parent plan's segment durations are already known, so the
   * reserve is exact (no worst-case padding): `feeBase` + segments ≥
   * `fromSegment` at the ref rate (each new segment consumes one continuation
   * tail — including the first, which re-seeds off the parent prefix);
   * `fromSegment === 1` degenerates to the fresh-run formula over the same
   * fixed durations. Returns a `GenerateVideoProPricing` with
   * `billFromSegment` set so `commitBase` bills only the new segments.
   *
   * OPTIONAL (additive-contract convention): absent → the app predates the
   * continue surface; the continue route responds 503 instead of crashing.
   */
  computeGenerateVideoProContinuationPricing?(args: {
    hasOpeningVideo?: boolean
    /** Authenticated source run: a continuation stays on its original supplier. */
    sourceJobId?: string
    sourceUserId?: string
    provider: string
    resolution: string
    /** The PARENT plan's per-segment durations (money-authoritative — from
     *  the parent checkpoint's embedded pricing, never recomputed). */
    segmentDurations: number[]
    /** 1-based first segment the child regenerates (and pays for). */
    fromSegment: number
    /** Per-join continuation-tail seconds, clamped app-side to [2,5]. */
    tailSec?: number
    /** RENDER METHOD (2026-08-03) — "keyframes" bills the re-rendered
     *  segments at the no-ref rate with NO continuation tails and NO anchor
     *  reserve (the parent's anchors are re-used). Omitted / "extend" → the
     *  classic continuation, byte-identical. Additive-optional. */
    renderMethod?: "extend" | "keyframes"
    /** AUDIO (2026-11-12) — the `generateAudio` the run passes in every
     *  segment's `providers.imageToVideo` / `textToVideo` options (its
     *  effective value: false on a lane that renders silent). Each segment is
     *  priced at the audio its model renders from exactly that field, the
     *  options the toolkit hands the provider: PixVerse V6 Max follows it,
     *  Kling 3.0 renders its sound whatever it says, and a model whose price
     *  does not depend on audio ignores it. Absent → the engine's own default,
     *  on. Additive-optional. */
    generateAudio?: boolean
  }): Promise<GenerateVideoProPricing & { /** ADDITIVE-OPTIONAL: present when the model is routed for the service (`PluginRoutedRunPricing`). */ route?: PluginRoutedRunPricing }>
  /**
   * Mirrors `sendInternalError` (`lib/http-errors.ts`) — logs `err` server-side
   * and sends a sanitized `internal_error` 500 with the curated `clientMessage`
   * (marked so the global onSend net leaves it intact). The video-analysis route
   * uses it for the job-insert failure path. A refusal the toolkit itself
   * shaped (a `PluginHttpError`: a job-policy block, a session or origin the
   * request may not use) is answered as that refusal — its own 4xx status and
   * body, logged at info — never as a 500.
   */
  sendInternalError(reply: FastifyReply, req: FastifyRequest, err: unknown, clientMessage?: string): FastifyReply
  /**
   * Mirrors `hostnameMatchesAllowlist` (`lib/url-validator.ts`) — exact-suffix
   * host allowlist match (SSRF gate). Used with `youtubeHosts` below for the
   * route's YouTube-URL check and the worker's D2 re-validation.
   */
  hostnameMatchesAllowlist(hostname: string, domains: readonly string[]): boolean
  /** Mirrors `YOUTUBE_HOSTS` (`lib/url-validator.ts`) — the narrow YouTube host allowlist. */
  youtubeHosts: readonly string[]
  /**
   * How a plugin route reaches another `/v1` route.
   *
   * A plugin that needs what a core route already does — the credit
   * reservation, the model gates, the job row, the 402/413 refusals, the
   * provenance stamp — CALLS it, so behaviour and pricing cannot drift
   * between "the plugin did it" and "an agent did it".
   *
   * The identity travels the way `lib/mcp/internal-request.ts` sends it: the
   * internal-orchestrator secret plus `x-internal-user-id`, which the auth
   * hook reads. The route handling the outer request has a `userId` but no
   * JWT it could replay, which is the same situation the MCP tools are in.
   *
   * `headers` adds what the reached route needs (an `idempotency-key`, say);
   * a header that decides identity, billing or how the body is read is
   * dropped, so only this member's typed options set those (see
   * `PluginInternalRequestOptions.headers`). The body cannot pick the
   * identity either: a top-level `userId` in `payload` that is not
   * `opts.userId` is replaced by it before the request is sent (one that
   * already names the caller, or none at all, leaves the body untouched).
   * `payload` must be a JSON-serializable object; a string, Buffer, typed
   * array, stream, FormData, URLSearchParams or Blob is refused, because it
   * could not be checked. A refused option (that payload, or a `request` of
   * another user) rejects the call with a 400 `PluginHttpError`
   * (`validation_error`) and nothing is sent.
   *
   * Provenance is opt-in per call: the payload's `origin` / `sessionId` are
   * IGNORED (a payload can carry records the plugin's caller controls). The
   * job the reached route creates carries only what `opts.provenance`
   * declares — fields the plugin validated itself — checked as a public
   * request's are: `origin` against the slug rule (else a 400), `sessionId`
   * as the caller's own session on the request's side of the workspace line,
   * under the outer caller's grant (else the route's 404). See
   * `PluginInternalRequestOptions.provenance` / `.request`; gate on
   * `tk.capabilities?.internalRequestProvenance`.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  internalRequest?(
    app: FastifyInstance,
    opts: PluginInternalRequestOptions,
  ): Promise<PluginInjectedResponse>
  /**
   * `internalRequest` for code that has no Fastify app in hand — a queue
   * handler in the video worker. Same contract: the same internal headers
   * (caller headers filtered), the same pinned `payload.userId`, the same
   * `jobSubmission` scope. The host supplies the app: the API app in the API
   * process; in the worker, an app built once at worker boot and reused
   * (`lib/private-plugins/worker-app.ts`). Absent where the process has no app
   * to reach (the daemon host).
   *
   * `parentJobId` is the id (a UUID) of the job the handler is running. It
   * travels only in the server-side submission scope, never on the wire, so
   * the route's job insert can be tied to it. A job with a parent is a step
   * of that job, so it carries no `origin` and no session, whatever the
   * payload or `provenance` says.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  workerRequest?(
    opts: PluginInternalRequestOptions & { parentJobId?: string },
  ): Promise<PluginInjectedResponse>
}

export interface PluginInternalRequestOptions {
  /** Trusted metadata stored atomically on matching job inserts, outside public JSON. */
  jobSubmission?: { readonly jobType: string; readonly metadata: Readonly<Record<string, unknown>> }
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"
  url: string
  /** The caller — impersonated through the internal secret, exactly as MCP does. */
  userId: string
  /** A JSON-serializable object; its top-level `userId`, if any, is pinned to `userId`. */
  payload?: object
  /** The caller's workspace, when the outer request carried one. */
  workspaceId?: string
  /**
   * Extra headers this route needs (an `idempotency-key`, say). Headers that
   * decide identity, billing or how the body is read (`x-internal-*`,
   * `x-app-run`, `x-web-free-mode`, the workspace header, `authorization`,
   * `cookie`, `content-type`, `content-length`, `host`) are dropped in any
   * letter case: only the options above set them, and a body is sent as JSON.
   */
  headers?: Record<string, string>
  /**
   * The client provenance the job the reached route creates should carry —
   * opt-in, per call: without it the job carries none, whatever the payload
   * holds. Fill it only from fields the plugin validated (never by spreading
   * an open record); every other key is ignored.
   *  - `origin`: the calling client's origin slug (`input_data.origin`); not a
   *    slug is the route's 400.
   *  - `sessionId`: a generation session to file the job in. Applied only
   *    with `request` (the host reads the outer caller's grant from it): the
   *    caller's own session, on the request's side of the workspace line, and
   *    `assets:write` for an OAuth app or an MCP session, else the route's 404.
   *    Without `request`, or when the outer request's grant cannot be told
   *    (an internal hop no server-side scope vouches for), it is not applied.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump): an older host ignores it,
   * so gate on `tk.capabilities?.internalRequestProvenance`.
   */
  provenance?: { origin?: string; sessionId?: string }
  /**
   * The plugin route's OWN request this call serves (the `req` its handler
   * got), so a declared `provenance.sessionId` is held to the outer caller's
   * grant. What holds:
   *  - no option states a grant: the host reads it off this object, by the
   *    credential its auth hook recorded (`authKind`, and an OAuth app's
   *    `appAuthorization`), or, for an internal request, from the scope server
   *    code attached to it (an MCP session's grant);
   *  - only an object the host itself received counts (registered when the
   *    request arrived); one merely shaped like a request, or one with no or
   *    an unrecognised `authKind`, names no grant, and the session is not
   *    applied;
   *  - it must be the same user as `userId`, else the call is refused (a 400
   *    `PluginHttpError`) before anything is sent.
   * Which received request is passed is still the plugin's choice: the host
   * cannot tell that it is the one this call serves rather than another
   * request of the same user, so pass the handler's own `req`.
   * ADDITIVE-OPTIONAL, as `provenance`.
   */
  request?: FastifyRequest
}

/** What `fastify.inject()` answers with, narrowed to what a caller reads. */
export interface PluginInjectedResponse {
  statusCode: number
  body: string
}

// ============================================================================
// tk.llm — backend/src/lib/llm-client.ts
// ============================================================================

/** Narrow mirror of `lib/llm-client.ts` llmCompleteStructured, shaped to the
 * pro planner's single call site (minimal structural interface rule). */
/**
 * What `tk.jobs.releaseRun` did:
 *  - `"asked"`: recorded; the run is given back once it is completed unchanged;
 *  - `"released"`: the run was already completed unchanged and is given back;
 *  - `"refused"`: the run ended some other way and is not given back;
 *  - `"unavailable"`: this host cannot release runs (credits off, or its
 *    database is not ready yet); nothing was recorded.
 */
export type PluginRunReleaseOutcome = "asked" | "released" | "refused" | "unavailable"

/**
 * What `tk.jobs.settleDeferredChild` / `releaseDeferredChild` did:
 *  - `"settled"` / `"released"`: the child ends so — now, or it already had
 *    (a repeated call answers the same);
 *  - `"scheduled"` (release only): the child has not completed yet; the
 *    release is recorded and carried out when it completes, so that take is
 *    never charged (a child that fails instead is refunded by its failure
 *    path, once). A repeated release answers `"scheduled"` again;
 *  - `"not_deferred"`: the child was not deferred; or, for a settle, it has
 *    not completed (settle a child only after it completed); or it failed or
 *    was cancelled (refunded by its failure path); nothing was done;
 *  - `"already_decided"`: the OTHER decision was taken first (by this plugin,
 *    the host's sweep or a delete) — a settle after a scheduled release
 *    included; nothing more was charged;
 *  - `"pending"`: the decision is recorded but the commit or refund did not
 *    land; the host's sweep finishes it (a later call with the same decision
 *    retries it at once).
 */
export type PluginDeferredSettleOutcome = "settled" | "released" | "scheduled" | "not_deferred" | "already_decided" | "pending"

export interface PluginLlmRequest {
  model: string
  system?: string
  prompt: string
  /**
   * Image links (at most 5) sent beside `prompt` as image parts
   * (`capabilities.llmStructuredImages`). Each must be an https link on this
   * deployment's own media host (its R2 public URL or fallback domain, as
   * `tk.storage.r2Url` and the upload helpers answer them); any other link
   * is refused with a throw before any call. With any image the call is pinned to
   * the direct lane (an explicit `requireLane` still wins). Additive-optional.
   */
  imageUrls?: string[]
  maxTokens?: number
  /** Sampling temperature — pinned deliberately by callers that must not ride the
   *  vendor default (the video-analysis grader pins 0 for a deterministic judge).
   *  Mirrors `LlmRequest.temperature`. Additive-optional. */
  temperature?: number
  /** Nucleus-sampling cutoff (`top_p`) — pinned deliberately (1.0 disables it).
   *  Mirrors `LlmRequest.topP`. Additive-optional. */
  topP?: number
  /** Reasoning effort (`low`–`max`), clamped per model by the app's registry.
   *  Mirrors `LlmRequest.reasoningEffort`. Additive-optional — INERT until the
   *  plugin repo mirrors the field in its own `contract.ts`. Note the output-cap
   *  floor for reasoning models does NOT depend on this: `deriveParams` floors on
   *  the registry's `thinkingDefaultOn`, so a plugin that sends no effort still
   *  gets headroom. */
  reasoningEffort?: string
  /**
   * Pin the serving lane and disable fallback. Additive-optional; UNSET by
   * default here, because this text-only path serves many plugins (gvp/evp
   * planners, film-studio doctrine) that should keep the registry's
   * cost-aware routing. A video-analysis text step that must not touch KIE
   * passes `"direct"` explicitly — the multimodal variant defaults to it.
   */
  requireLane?: "direct" | "kie"
  /**
   * Allow ONE transport retry when the provider call fails before reporting any usage —
   * a connection error, a 5xx, an error frame or a silent close with no tokens. Defaults to
   * TRUE; pass `false` to see the first failure immediately.
   *
   * Additive-optional, and INERT until the plugin repo mirrors the field in its own
   * `contract.ts`. It exists because `maxRetries` cannot express this: that option counts
   * VALIDATION retries — re-asking a provider that already answered and billed — which is
   * exactly why a structured plugin call sets it to 0. A failure that reported no usage cost
   * nothing, so it is a different question and gets a different lever. Mirrors
   * `LlmRequest.retryStreamOnError` (`lib/llm-client.ts`); a call that DID report usage is
   * never retried whatever this says.
   */
  retryStreamOnError?: boolean
}

/**
 * Multimodal content block — a structural subset of `lib/llm-client.ts`'s
 * `LlmContentBlock` union (text | image | image_base64 | video | video_base64 |
 * audio), narrowed to the parts the video-analysis window turn uses (video +
 * text; image kept for forward-compat). A real app `LlmContentBlock[]`
 * satisfies this.
 */
export type PluginLlmContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; url: string }
  | { type: "image_base64"; mediaType: string; data: string }
  | {
      type: "video"
      url: string
      mimeType?: string
      /**
       * Frame sampling rate — Gemini's default is 1 fps, and this is the only
       * way to give an analysis roll more frames of the same clip. Mirrors
       * `LlmContentBlock`'s field; see there for the token cost (~66/frame).
       *
       * Additive-optional, so a plugin built before this field is unaffected and
       * `CONTRACT_VERSION` does not move. Only meaningful on the direct lane —
       * the KIE builder throws rather than silently sampling at 1 fps — which
       * the multimodal path already pins by default.
       */
      fps?: number
    }
  | {
      /**
       * Inline video BYTES — the exact clip, in the request itself.
       *
       * For a plugin that must analyse a SPECIFIC, IMMUTABLE payload it already
       * holds: it neither publishes the user's media to reach the model nor
       * leans on a mutable/signed URL as the request's durable identity (the
       * object behind such a URL can change, expire or 403 between build and
       * read, and the analysis would silently describe something else).
       *
       * ADDITIVE (no CONTRACT_VERSION bump): this WIDENS what the host accepts,
       * so every existing plugin is unaffected, and a plugin that sends the
       * block to an older host simply has no such member on its own mirror.
       *
       * Constraints, all enforced host-side before anything is sent or metered
       * (`lib/gemini/media.ts`): `mediaType` exactly `video/mp4`, canonical
       * base64 (no `data:` prefix, no whitespace, no URL-safe alphabet), real
       * MP4 `ftyp` magic, and 6 MiB of RAW bytes. Larger clips stay on the
       * URL-bearing `video` block, which streams to Google's Files API.
       *
       * Direct-lane only, and the host REJECTS the whole request otherwise —
       * `completeStructuredMultimodal` already defaults `requireLane: "direct"`,
       * but a caller reaching the metered adapter directly must pass it.
       */
      type: "video_base64"
      mediaType: "video/mp4"
      data: string
      /** Frame sampling rate — same semantics and cost as the `video` block's. */
      fps?: number
    }

/**
 * Multimodal structured request — mirrors the subset of `lib/llm-client.ts`'s
 * `LlmRequest` the video-analysis handler builds: one or more messages whose
 * content is a block array (a per-window `[{video},{text}]` turn), plus an
 * optional per-request timeout. `system` maps to the request's system prompt.
 */
export interface PluginLlmMultimodalRequest {
  model: string
  system?: string
  messages: Array<{ role: "user" | "assistant"; content: PluginLlmContentBlock[] }>
  timeoutMs?: number
  maxTokens?: number
  /** Sampling temperature — pinned deliberately by callers that must not ride the
   *  vendor default. Mirrors `LlmRequest.temperature`. */
  temperature?: number
  /** Nucleus-sampling cutoff — pinned deliberately (1.0 disables it). Mirrors
   *  `LlmRequest.topP`. */
  topP?: number
  /** Reasoning depth. Present on the text-only `PluginLlmRequest` since the
   *  toolkit's first version; its absence HERE meant a multimodal caller could
   *  never request thinking, silently riding the vendor default no matter what
   *  it passed — which measurably cost analysis quality on the rolls.
   *  Same loose-string rationale as the text variant — `effectiveReasoningEffort`
   *  ignores anything off the ladder, so an unknown value degrades to the vendor
   *  default rather than a 400. */
  reasoningEffort?: string
  /**
   * Pin the serving lane and disable fallback. Additive-optional, so an older
   * plugin that never sets it is unaffected (no CONTRACT_VERSION bump).
   *
   * **This path DEFAULTS to `"direct"`** — it is the video-analysis lane, and
   * analysis must never be served through KIE: KIE reaches Gemini via the
   * `image_url` URL-smuggling hack rather than real media parts, so a silent
   * fallback would produce differently-grounded analysis instead of an error.
   * Pass `"kie"` explicitly to opt a non-analysis multimodal caller out.
   */
  analysisRoute?: { window: number; roll: number; reason: string; waitMs: number }
  requireLane?: "direct" | "kie"
  /**
   * Reject the response unless the provider reports at least this many PROMPT
   * tokens — the media fail-open guard. Additive-optional.
   *
   * Set it whenever this request carries media the answer depends on and the
   * call may reach the proxied lane, where a call can silently lose its media
   * and answer about a video it never saw — detectable because the reported
   * prompt tokens come back at system-prompt size. Only the caller knows how
   * much media it sent, so it supplies the floor —
   * typically `systemPromptTokens + durationSec * (a conservative
   * tokens-per-second)`. See `LlmRequest.minPromptTokens` in llm-client.ts.
   */
  minPromptTokens?: number
  /**
   * Allow ONE transport retry when the provider call fails before reporting any usage —
   * a connection error, a 5xx, an error frame or a silent close with no tokens. Defaults to
   * TRUE; pass `false` to see the first failure immediately.
   *
   * Additive-optional, and INERT until the plugin repo mirrors the field in its own
   * `contract.ts`. It exists because `maxRetries` cannot express this: that option counts
   * VALIDATION retries — re-asking a provider that already answered and billed — which is
   * exactly why a structured plugin call sets it to 0. A failure that reported no usage cost
   * nothing, so it is a different question and gets a different lever. Mirrors
   * `LlmRequest.retryStreamOnError` (`lib/llm-client.ts`); a call that DID report usage is
   * never retried whatever this says.
   */
  retryStreamOnError?: boolean
}

/**
 * What one attempt of an LLM call spent — structural mirror of the host's
 * `LlmAttemptSpend` (`lib/llm/types.ts`). Each attempt is costed on the lane
 * that served it, from the size of the request it sent.
 */
export interface PluginLlmAttemptSpend {
  lane: "kie" | "direct-gemini" | "direct-anthropic" | "alternate"
  modelId: string
  requestChars: number
  inputTokens: number
  outputTokens: number
  providerCost?: number
  creditsUsd?: number
  estimated?: true
}

export interface PluginLlmMeteredUsage {
  inputTokens: number
  outputTokens: number
  providerCost?: number
  /** False means some provider usage is unknown; never treat it as zero cost. */
  complete: boolean
  /**
   * Every attempt the call made (additive-optional: absent on an older host).
   * A failed result passed whole to `tk.llmBilling` spend `add(…, { error: result })`
   * is costed from these.
   */
  attempts?: PluginLlmAttemptSpend[]
}
/**
 * On success `lane` and `attempts` (additive-optional) let the result itself
 * be recorded: `spend.add(model, request, { output: result })`; on failure
 * `spend.add(model, request, { error: result })`.
 */
export type PluginLlmMeteredResult<T> =
  | { ok: true; output: T; usage: PluginLlmMeteredUsage; lane?: PluginLlmAttemptSpend["lane"]; attempts?: PluginLlmAttemptSpend[] }
  | { ok: false; message: string; usage: PluginLlmMeteredUsage }

export interface PluginLlmToolkit {
  /** Deployment-funded visual pass on an already paid speech read. */
  remixShots?(input: { system: string; text: string; imageUrls: string[] }): Promise<{ text: string } | "blocked" | null>
  /**
   * Is `modelId` an LLM this host can serve — answered from the HOST's live
   * registry (canonical ids and their dash-form/slug aliases, `getLlmModel`).
   *
   * A plugin validates a caller-supplied model id with this instead of its own
   * pinned `@nodaro/shared`, which lags the host by whole releases (a model the
   * host added last week would be refused). Additive-optional: on a host that
   * predates it a plugin falls back to its pinned list.
   */
  isKnownModel?(modelId: string): boolean
  /** Preserves usage on failures and uses the selected model's normal lane. */
  completeStructuredMetered?<T>(
    req: PluginLlmMultimodalRequest,
    schema: unknown,
    opts?: { schemaName?: string; maxRetries?: number },
  ): Promise<PluginLlmMeteredResult<T>>
  /** Mirrors `llmCompleteStructured` (`lib/llm-client.ts:133`). */
  completeStructured<T>(
    req: PluginLlmRequest,
    schema: unknown, // ZodType<T> — kept opaque to avoid pinning zod's type identity across repos
    opts?: { schemaName?: string; maxRetries?: number },
  ): Promise<T>
  /**
   * Multimodal variant of `completeStructured` — mirrors `llmCompleteStructured`
   * (`lib/llm-client.ts`) called with a MULTIMODAL `messages` array. Returns BOTH
   * the validated output AND the summed `providerCost` (the video-analysis
   * handler accumulates per-window provider cost), unlike `completeStructured`
   * which unwraps to a bare `T`.
   */
  completeStructuredMultimodal<T>(
    req: PluginLlmMultimodalRequest,
    schema: unknown,
    opts?: { schemaName?: string; maxRetries?: number },
  ): Promise<{ output: T; providerCost?: number; lane?: PluginLlmAttemptSpend["lane"]; attempts?: PluginLlmAttemptSpend[] }>
}

// ============================================================================
// tk.llmBilling — metered LLM billing (lib/llm-billing.ts)
// ============================================================================

/**
 * One call a metered feature makes for certain, as it will be sent: its hold
 * is one attempt of it on its primary lane. Structural mirror of
 * `LlmPlannedCall` (`lib/llm-billing.ts`); `request` is the host's
 * `LlmRequest` shape (modelId, system, messages, maxTokens, reasoningEffort,
 * requireLane, jsonSchema …).
 */
export interface PluginLlmPlannedCall {
  modelId: string
  request: {
    modelId: string
    system: string
    messages: Array<{ role: "user" | "assistant"; content: string | PluginLlmContentBlock[] }>
    maxTokens?: number
    reasoningEffort?: string
    requireLane?: "kie" | "direct"
    jsonSchema?: { name: string; schema: Record<string, unknown> }
  }
  /** Length of EACH video / audio block, when known. */
  mediaSeconds?: number
  cheapLanesOnly?: boolean
}

/**
 * `{ metered: true, … }` — the hold is reserved; `{ metered: false }` —
 * metering is off on this host, bill as before; `undefined` — a reply was
 * already sent (a refusal), return at once.
 */
export type PluginLlmReserveResult =
  | {
      metered: true
      reservation: { usageLogId: string; creditsReserved: number; watermark: boolean }
      chargeId: string
      holdCredits: number
    }
  | { metered: false }
  | undefined

/**
 * The spend of one metered job (`LlmSpend`). Every call the job makes is
 * added — fallbacks and repairs included — with the request it sent and its
 * outcome: `{ response }` (an `llmComplete` answer), `{ output }` (a
 * structured call's full output, with its per-attempt `attempts`), or
 * `{ error }` (whatever the call threw). Only a spend from `newSpend()` may
 * be settled.
 */
export interface PluginLlmSpend {
  /**
   * `{ output }` takes a `completeStructuredMetered` success or a
   * `completeStructuredMultimodal` result (their `attempts`, else `lane` +
   * totals); `{ error }` a failed `completeStructuredMetered` result or a
   * thrown error. A malformed outcome (no lane, a count that is not a finite
   * number) throws `TypeError` rather than recording a figure that cannot be
   * charged.
   */
  add(
    modelId: string,
    request: PluginLlmPlannedCall["request"],
    outcome:
      | { response: unknown }
      | { output: { lane?: PluginLlmAttemptSpend["lane"]; attempts?: PluginLlmAttemptSpend[]; inputTokens?: number; outputTokens?: number; providerCost?: number } }
      | { error: unknown },
  ): void
  readonly costUsd: number
  readonly billedAnything: boolean
}

export interface PluginLlmBillingToolkit {
  /**
   * Whether this host bills LLM calls metered RIGHT NOW: false under the
   * rollback, without credits, and until the host has confirmed its metered
   * schema (R33). It can flip from false to true while the process runs (once
   * the schema is confirmed; never back), so read it on EVERY call — never
   * cache it at registration or plugin load.
   */
  meteredPricing(): boolean
  /** `reserveLlmCall`: hold one attempt of each planned call, marked up at `<feature>:<calls[0].modelId>`. */
  reserve(
    req: FastifyRequest,
    reply: FastifyReply,
    jobId: string,
    args: { feature: string; calls: readonly [PluginLlmPlannedCall, ...PluginLlmPlannedCall[]] },
  ): Promise<PluginLlmReserveResult>
  newSpend(): PluginLlmSpend
  /** `settleLlmJob`: charge the real cost (refund when nothing was billed). `unsettled` = left for the reconcile sweep. */
  settle(
    jobId: string,
    reserve: PluginLlmReserveResult,
    spend: PluginLlmSpend,
  ): Promise<PluginLlmSettleOutcome>
  /**
   * Metered SIDE holds (`lib/llm-side-hold.ts`, migration 554) — a metered
   * hold for an LLM call a job makes BESIDE its own reservation (a UGC
   * clip's per-take frame check), reserved, started and settled from a WORKER.
   * It never touches the job's row or its reservation (`usage_log_id`,
   * `credits`, `credits_actual`, checkpoints, the job's cancel decision).
   * Optional: feature-detect it (`tk.llmBilling?.side`), then ask
   * `available()` on every call.
   */
  side?: PluginLlmSideHoldToolkit
}

/** What a metered settle did (`LlmSettleOutcome`). `unsettled` = left reserved for the reconcile sweep, never refunded on a guess. */
export type PluginLlmSettleOutcome =
  | { outcome: "charged"; charged: number; shortfall: number }
  | { outcome: "refunded" }
  | { outcome: "not-metered" }
  | { outcome: "unsettled" }

/**
 * Who pays for a side hold: the job's payer as its admitting request
 * resolved it (`payerOf(req)` in the route), stamped on the job's payload and
 * handed back by the worker — never re-resolved. Opaque to the plugin; the
 * host checks it (another user's or a malformed context is refused). Absent =
 * the personal payer.
 */
export interface PluginLlmSideHoldPayer {
  billingContext?: unknown
  isAppRun?: boolean
  webFreeMode?: boolean
  skipAutoRecharge?: boolean
  communityInstance?: boolean
}

/** A side-hold refusal: nothing was reserved and the job was not touched. */
export interface PluginLlmSideHoldRefusal {
  ok: false
  /**
   * `unavailable` (metered pricing is off: bill as before), `job_not_live`,
   * `conflict`, `llm_model_unpriced`, `insufficient_credits`,
   * `subscription_required`, `free_video_limit`, `model_disabled` (an admin
   * switched the model off — not a balance problem), `model_not_available`
   * (the deployment does not offer the model), `consent_required`,
   * `run_part_refused` (the job belongs to an agent-started editor run whose
   * quote does not cover this hold), `invalid_request`, a reserve refusal (`budget_exceeded`,
   * `member_cap_exceeded`, `user_allowance_exceeded`, `access_blocked`, …)
   * or `reservation_failed`.
   */
  code: string
  /** A user-presentable sentence. */
  message: string
  /** `insufficient_credits`: the hold. */
  required?: number
  balance?: number
  /**
   * `external_wallet_denied`: why the deployment's external wallet declined
   * (`daily_cap`, `insufficient_funds`, `payg_cap`, `payg_payment`,
   * `not_in_plan`) and the next step it offers (`enable_payg`, `upgrade`)
   * at `actionUrl` (an `https` link, present only with `offer`) — each only
   * when the wallet said so. Answer a 402 with them beside `code` and
   * `message`, as the host's own refusals do.
   */
  reason?: string
  offer?: string
  actionUrl?: string
}

/** A reserved side hold. */
export interface PluginLlmSideHold {
  readonly jobId: string
  readonly usageLogId: string
  /** `<feature>:<model>` — the charge id it is reserved and settled under. */
  readonly chargeId: string
  readonly holdCredits: number
  /** The key named an open hold already: this is that hold, its recorded spend carried into the settle. */
  readonly replayed: boolean
  /**
   * Immediately before the call. Resolves: send it. Throws — never send it —
   * a `JobCancelledError` (name `"JobCancelledError"`) when the job is no
   * longer live (the hold is released), or an Error when the hold is closed
   * or the start could not be recorded.
   */
  callStarting(): Promise<void>
  /** After every answered call: record the spend so far (the sweep's evidence). Never throws. */
  noteSpend(spend: PluginLlmSpend): Promise<void>
  /**
   * Exactly once, on success, failure and cancel alike: charge the actual (D1), refund what nothing
   * billed. AWAIT the settle of EVERY side hold BEFORE the job's terminal write and BEFORE the clip's
   * final ready checkpoint: a run reads a step's charge (its own + its SETTLED side holds, R53) when
   * the job turns terminal, and a cancel/sweep only waits a short grace for a closed hold.
   */
  settle(spend: PluginLlmSpend): Promise<PluginLlmSettleOutcome>
}

/**
 * Usage, in order, per reading: `reserve({ …, key })` (one key per reading, e.g. `take:${n}`) →
 * `hold.callStarting()` immediately before the call → the call → `spend.add(…)` + `hold.noteSpend(spend)`
 * → `await hold.settle(spend)` — in a `finally`, BEFORE the job's terminal write and before the clip's
 * final ready checkpoint. A refusal `key_settled` on a retried attempt: that reading already ran and
 * was settled — keep its checkpointed verdict, else reserve under a new key. `key_in_use`: retry.
 * The clip's ceiling, when the plugin declares metered readings (`ugc.clipReadingMode() === "metered"`),
 * holds the clip's video + speech only: the reading is held by its own side hold, never in the clip's
 * managed reservation (else held twice).
 */
export interface PluginLlmSideHoldToolkit {
  /** Whether a side hold can be reserved RIGHT NOW (metered pricing on). Read it per call; never cache it. */
  available(): boolean
  /** The request's payer, to stamp on the job's payload for its worker. */
  payerOf(req: FastifyRequest): PluginLlmSideHoldPayer
  /** The hold `reserve` would take for `calls` (one attempt of each on its primary lane), or undefined when metered pricing is off. */
  holdFor(args: { feature: string; calls: readonly [PluginLlmPlannedCall, ...PluginLlmPlannedCall[]] }): Promise<{ chargeId: string; holdCredits: number } | undefined>
  /** What the settle would charge for `spend` under `chargeId` (credits; 0 when nothing billed). */
  creditsFor(chargeId: string, spend: PluginLlmSpend): Promise<number>
  /**
   * Reserve a side hold for job `jobId` (live, owned by `userId`), paid by the
   * job's payer. `key` (unique per job, e.g. `take:3`) makes it idempotent.
   * A refusal is an answer, never a throw. Before reserving, the host takes
   * the reading's concurrency slot (its `llm` lane), which a coordinator job
   * may wait for; a wait that ends throws the lane's error exactly as any
   * toolkit call would (a queue timeout, the job's cancel), and no hold is
   * reserved. The reading's `llm.completeStructuredMetered` then runs in that
   * slot, which the hold's settle frees. Never thrown while the lanes are off.
   */
  reserve(args: {
    jobId: string
    userId: string
    feature: string
    calls: readonly [PluginLlmPlannedCall, ...PluginLlmPlannedCall[]]
    payer?: PluginLlmSideHoldPayer
    /** REQUIRED, unique per job, 1–200 chars — one per reading, e.g. `take:${n}`. */
    key: string
  }): Promise<{ ok: true; hold: PluginLlmSideHold } | PluginLlmSideHoldRefusal>
}

// ============================================================================
// tk.pipelines — backend/src/ee/pipelines/* seed-lane execution
// ============================================================================

/**
 * Seeded pipeline input — the request shape for `createSeeded` and estimation.
 * Structural mirror of `SeededPipelineInput` (`ee/pipelines/seed-pipeline.ts`).
 * `plan` and `scenes[].sceneNodeData` are `unknown` on the wire; the seed lane
 * validates them against `ShowrunnerPlanSchema` and `SceneNodeDataSchema`
 * respectively.
 */
export interface SeededPipelineInput {
  userId: string
  workflowId: string
  rootNodeId?: string
  inputPrompt: string
  plan: unknown
  scenes?: Array<{ sceneIndex: number; sceneNodeData: unknown }>
  config?: Record<string, unknown>
  maxCostCredits?: number
  /** P14: the seeding lane's resolved payer, stamped durably into
   *  pipelines.config (one payer per pipeline). Additive-optional — an
   *  older plugin simply seeds unstamped (personal) pipelines. */
  billingContext?: PluginBillingContext
}

/** Seeded pipeline estimate input — the subset of `SeededPipelineInput` used for credit estimation. */
export type SeededPipelineEstimateInput = Pick<SeededPipelineInput, "plan" | "scenes" | "config">

/**
 * Pipeline snapshot — the status/progress shape returned by `getSnapshot`.
 * Structural mirror of the seeded-run status query result: the
 * `GET /v1/pipelines/:id` select (`routes/pipelines.ts`) plus the
 * `pipeline_stages` list (ordered by `stage_order`), with
 * `final_output_asset_id` resolved to a public `finalOutputUrl`.
 */
export interface PipelineSnapshot {
  id: string
  status: string
  currentStage: string | null
  stages: Array<{ stageName: string; status: string }>
  spentCredits: number
  reservedCredits: number
  upfrontCreditEstimate: number
  finalOutputUrl: string | null
  failureReason: string | null
  progressMessage: string | null
}

/**
 * Pipelines toolkit — the seeded execution and monitoring surface
 * (`ee/pipelines/seed-pipeline.ts` + `ee/pipelines/credits.ts`, reached from
 * core `toolkit.ts` via a runtime dynamic `import()`).
 */
export interface PluginPipelinesToolkit {
  /**
   * Creates a seeded pipeline from the input and immediately reserves credits.
   * Returns the pipeline id and reserved credit amount. A refused reservation
   * throws an error carrying its `code` and, for a deployment wallet's
   * decline (`external_wallet_denied`), the wallet's `reason`, `offer` and
   * `actionUrl` when it said so.
   */
  createSeeded(input: SeededPipelineInput): Promise<{ pipelineId: string; reservedCredits: number }>
  /**
   * Estimates credits for a seeded pipeline without executing it.
   * Returns the total credits and a breakdown by stage.
   */
  estimateSeeded(
    input: SeededPipelineEstimateInput,
  ): Promise<{ totalCredits: number; breakdown: Record<string, number> }>
  /**
   * Gets the current snapshot (status, progress, credits) of a seeded pipeline.
   * Returns null if the pipeline is not found or ownership check fails.
   */
  getSnapshot(pipelineId: string, userId: string): Promise<PipelineSnapshot | null>
}

/**
 * One server-sent event a plugin route may write: the subset of the app's
 * `StreamEvent` (`lib/sse.ts`) plugin streams carry today. A new member needs
 * its app-side twin in `StreamEvent` first.
 */
export type PluginSseEvent =
  | { type: "field"; data: { field: string; value: string | string[] } }
  | { type: "done"; data: Record<string, unknown> }
  | { type: "error"; data: { code: string; message: string } }

/** An open event stream on a plugin route's response (`lib/sse.ts`'s `SSEController`). */
export interface PluginSseController {
  sendEvent(event: PluginSseEvent): void
  /** An SSE comment line (a keepalive ping). */
  sendComment(text?: string): void
  /** End the stream. Writes after this, or after the client left, are no-ops. */
  close(): void
  /** True after close() or once the client disconnected. */
  readonly isClosed: boolean
}

/**
 * Server-sent events on a plugin route, written by the app's own helper: one
 * JSON object per `data:` line, a blank line between events, keepalive
 * comments, and origin-checked CORS headers (the raw write bypasses
 * Fastify's CORS hook).
 */
export interface PluginSseToolkit {
  /**
   * Open the stream. It writes `200 text/event-stream` at once, so every
   * plain HTTP error (auth, validation, credits) must be sent BEFORE this.
   */
  create(req: FastifyRequest, reply: FastifyReply): Promise<PluginSseController>
}

// ============================================================================
// tk.prompts — backend/src/lib/prompt-policy.ts
// ============================================================================

/**
 * Mirrors `PromptAssembly` (`lib/prompt-policy.ts`) field for field: a
 * media-generation prompt as it stands just before it is sent to a provider.
 */
export interface PluginPromptAssembly {
  prompt: string
  /** "" when the provider takes none. A policy may add terms to it. */
  negativePrompt: string
  kind: "image" | "video" | "audio"
  /** Suno vocal gender (audio only); a policy may force it. */
  vocalGender?: string
  /** True when the subject of an IMAGE assembly is a minor; absent elsewhere. */
  subjectMinor?: boolean
}

/**
 * The deployment's content policy for prompts a plugin assembles itself.
 * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard the group; an
 * older host has no such member.
 */
export interface PluginPromptsToolkit {
  /**
   * Runs every prompt policy the deployment registered, in registration
   * order, over one assembly and returns the result: the prompt to send, the
   * negative prompt to send, and (audio) the vocal gender to send. Exactly the
   * transform a core route applies at its assembly point
   * (`applyPromptPolicies`), read at call time.
   *
   * With no policy registered it is the identity: a plugin that calls it
   * changes nothing on an install without a content policy. Synchronous and
   * pure; the caller's object is never mutated.
   *
   * Call it ONCE per media-generation prompt, at the plugin's final assembly
   * point, right before the provider dispatch (`tk.providers.*`), and send what
   * it returns. Never call it on a prompt that is not a media-generation prompt
   * (a segmentation target, an LLM system prompt, spoken text): a policy clause
   * there is corruption, not enforcement. A prompt the plugin hands on to a core
   * route through `tk.http.internalRequest` is policed by that route as well; a
   * policy is idempotent by contract, so the second pass is a no-op.
   */
  applyPolicies(assembly: PluginPromptAssembly): PluginPromptAssembly
}

// ============================================================================
// PluginToolkit — the full dependency-injection surface handed to every plugin
// ============================================================================

export interface PluginToolkit {
  /** Optional durable, fenced stage journal. Absent on older hosts. */
  stages?: PluginStageToolkit
  sceneArtifacts?: PluginSceneArtifactToolkit
  sceneRendering?: import("./scene3d-render-contract.js").PluginSceneRenderingToolkit
  scenePlayback?: import("./scene3d-playback-contract.js").PluginScenePlaybackToolkit
  providers: PluginProvidersToolkit
  ffmpeg: PluginFfmpegToolkit
  media: PluginMediaToolkit
  storage: PluginStorageToolkit
  jobs: PluginJobsToolkit
  http: PluginHttpToolkit
  llm: PluginLlmToolkit
  /**
   * Metered LLM billing (per-model usage pricing): reserve a call's hold,
   * record what each call spent, settle at the real cost. ADDITIVE-OPTIONAL
   * (no CONTRACT_VERSION bump) — `?.`-guard it; an older host has no such
   * member and the plugin keeps its tier billing.
   */
  llmBilling?: PluginLlmBillingToolkit
  /**
   * The deployment's prompt policy, for media-generation prompts a plugin
   * assembles itself (`PluginPromptsToolkit`). ADDITIVE-OPTIONAL (no
   * CONTRACT_VERSION bump) — `?.`-guard it; an older host has no such member.
   */
  prompts?: PluginPromptsToolkit
  pipelines: PluginPipelinesToolkit
  redis: PluginRedisToolkit
  auth: PluginAuthToolkit
  /**
   * The by-id workflow door, for a plugin that owns routes over workflows it
   * did not create. ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump): a plugin
   * built against it must `?.`-guard the group, because it may load on an
   * older host that predates it.
   */
  workflows?: PluginWorkflowsToolkit
  /**
   * The caller's saved-entity library. ADDITIVE-OPTIONAL (no
   * CONTRACT_VERSION bump) — `?.`-guard it; an older host has no such member.
   */
  entities?: PluginEntitiesToolkit
  /**
   * The service-role Supabase client, for a plugin that owns tables of its
   * own and needs a real query surface (filters, ordering, pagination,
   * writes, RPC) rather than the single insert chain `http.supabase` was
   * shaped to.
   *
   * Declared here with the SAME narrow structural type as `http.supabase`,
   * deliberately: checking the real postgrest-js client against a structural
   * `select` signature sends its type-level select-string parser into
   * unbounded instantiation (TS2589), so this side declares only what its own
   * tsc can verify against the real client. The plugin side declares the
   * wider surface it relies on — one runtime client, two true declarations,
   * the same asymmetry `PluginSupabaseClient` already documents.
   *
   * SERVICE ROLE: every query bypasses row-level security. Authorization is
   * the calling route's job, never the database's.
   */
  db: PluginSupabaseClient
  /**
   * Feature switches the host has turned on, each mirroring one edition /
   * env gate. Always present on this side; the plugin side declares it
   * OPTIONAL and reads absence as off, so a plugin built for a newer app
   * registers nothing for a feature this app has not enabled. The loader
   * registers every plugin's routes unconditionally and cannot know which
   * belong to a gated feature — the plugin checks here and stays dark.
   */
  features: PluginFeatures
  /**
   * Host capability markers (see `PluginCapabilities`). ADDITIVE-OPTIONAL for
   * plugins (no CONTRACT_VERSION bump) — `?.`-guard it; an older host has no
   * such member, and absence means "not supported".
   */
  capabilities?: PluginCapabilities
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it; present when
   * `capabilities.adminVideoRoute`. The saved per-model routing choices of the
   * alternate route (the row Admin → Video route edits), read and changed by a
   * plugin's own admin screen with exactly that page's rules: a platform admin
   * only (audited as them), routable models only, routing added only over a
   * schema proven whole, a compare-and-set write. `setModel` throws on any of
   * those and writes nothing.
   */
  adminVideoRoute?: {
    get(): Promise<Readonly<Record<string, PluginVideoRouteModelSetting>>>
    setModel(model: string, setting: PluginVideoRouteModelSetting | null, actorUserId: string): Promise<void>
  }
  /**
   * Deployment-wide settings an admin saves for a plugin feature
   * (`PluginSettingsToolkit`). ADDITIVE-OPTIONAL: an older host has no such
   * member — read it as `tk.settings?.nodaroMotionMasking?.()` and treat
   * absence as "never saved". Advertised per member in `capabilities`.
   */
  settings?: PluginSettingsToolkit
  /**
   * Where this install lives, for links a plugin puts in front of people
   * (an invitation email, a share link). The public origin is decided in
   * exactly one place on the app side (`lib/deployment-urls.ts`, with its
   * fallback); a plugin must never carry a copy of that default.
   */
  deployment: PluginDeploymentToolkit
  /**
   * Organization money-in (E2/P13). OPTIONAL and additive: a plugin built
   * against this member must `?.`-guard it, because it may load on an older
   * host that predates it (the contract's standing additive rule — no
   * CONTRACT_VERSION bump). The Stripe SDK and the `ee/billing` glue stay on
   * the host; the plugin only ever asks for a URL.
   */
  billing?: PluginBillingToolkit
  /**
   * The price list, its markups and the plans and packs on sale, read and saved
   * exactly as the admin's own pricing pages do (`PluginAdminPricingToolkit`).
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump; `capabilities.adminPricing`) —
   * `?.`-guard it. Present only where credits exist (Cloud).
   */
  adminPricing?: PluginAdminPricingToolkit
  /**
   * Files an internal alert in the list an admin sees, beside the host's own
   * (`PluginOperatorAlertsToolkit`). ADDITIVE-OPTIONAL (no CONTRACT_VERSION
   * bump; `capabilities.operatorAlerts`) — `?.`-guard it.
   */
  operatorAlerts?: PluginOperatorAlertsToolkit
  /**
   * Posts a message to the founders' Slack channel through the host's own
   * webhook, deduplicated and rate-limited (`PluginFoundersSlackToolkit`).
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump; `capabilities.foundersSlack`)
   * — `?.`-guard it.
   */
  foundersSlack?: PluginFoundersSlackToolkit
  /**
   * The generic account-secret store (`plugin_account_secrets`). Its
   * decrypting members exist only in the daemon host's toolkit — see
   * `PluginAccountSecretsToolkit`. ADDITIVE-OPTIONAL — `?.`-guard it.
   */
  accountSecrets?: PluginAccountSecretsToolkit
  /**
   * The API side of the internal hop to a hosted daemon. ADDITIVE-OPTIONAL —
   * `?.`-guard it.
   */
  daemons?: PluginDaemonClientToolkit
  /**
   * Trigger lanes served by a hosted daemon: read a lane's active rows and
   * start a run from one through the built-in fire-time gates. Daemon host
   * only. ADDITIVE-OPTIONAL — `?.`-guard it.
   */
  triggers?: PluginTriggersToolkit
  /**
   * Server-sent events on a plugin route's response, in the app's own
   * convention. ADDITIVE-OPTIONAL — `?.`-guard it; an older host has none,
   * so a route that can stream answers JSON there.
   */
  sse?: PluginSseToolkit
  /**
   * The user's own connected social accounts, for delivering something to
   * that user. ADDITIVE-OPTIONAL — `?.`-guard it.
   */
  social?: PluginSocialToolkit
  /**
   * The deployment's voice lock, for the voices a plugin route sends to a
   * provider (`PluginVoicesToolkit`). ADDITIVE-OPTIONAL (no CONTRACT_VERSION
   * bump) — `?.`-guard it; an older host has no such member.
   */
  voices?: PluginVoicesToolkit
  /**
   * The deployment's switch for links to outside content
   * (`PluginImportsToolkit`). ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) —
   * `?.`-guard it; an older host has no such member.
   */
  imports?: PluginImportsToolkit
}

// ============================================================================
// tk.imports — backend/src/lib/link-imports.ts
// ============================================================================

/**
 * The deployment's switch for links to outside content (`imports.links` on its
 * surface profile), for the links a plugin route fetches itself or hands to a
 * provider: a video to analyse, a clip to recast, a picture from a page. The
 * host's own downloads and probes (`tk.providers.downloadYouTubeVideo`,
 * `downloadSocialPostVideo`, `ytMetadataProbe`, `probeSocialPostVideo`) refuse
 * on their own; a link that goes through `tk.http.safeFetch` or
 * `tk.ffmpeg.downloadFile`, or to a provider, needs this asked first.
 * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard the group.
 */
export interface PluginImportsToolkit {
  /**
   * False when the deployment refuses links to outside content. Read at call
   * time and reads nothing else, so a route can ask it per request.
   */
  linksAllowed(): boolean
  /**
   * Returns when `url` may be fetched on this deployment, and throws a
   * `PluginHttpError` (identify it by `.name === "PluginHttpError"`) when it
   * may not: 403, body `{ error: { code: "link_imports_disabled", message } }`.
   * Send it verbatim. A file of this deployment's own storage always passes;
   * with the switch on (the default) everything passes and nothing is read.
   *
   * Call it for EVERY caller-supplied link the route will fetch, probe or hand
   * to a provider, before any job row, reservation or probe.
   */
  assertLinkAllowed(url: string): void
}

// ============================================================================
// tk.voices — backend/src/lib/voice-gender.ts
// ============================================================================

/**
 * The deployment's voice lock (`voice.allowedGenders` on its surface profile)
 * for the voices a plugin route sends to a provider: a conversion's target
 * voices, a re-spoken speaker's voice, a dub's voices. The same verdict the
 * platform's own speech routes give. ADDITIVE-OPTIONAL (no CONTRACT_VERSION
 * bump) — `?.`-guard the group.
 */
export interface PluginVoicesToolkit {
  /**
   * True when the deployment restricts voice genders. Read at call time and
   * reads nothing else, so a route can ask it per request: for example, to
   * refuse a speaker whose original voice would be kept, whose gender nothing
   * here can vouch for.
   */
  isLocked(): boolean
  /**
   * Resolves when `voiceId` may be used on this deployment by `userId`, and
   * rejects with a `PluginHttpError` (identify it by
   * `.name === "PluginHttpError"`) when it may not: 400, body
   * `{ error: { code: "voice_not_available", message } }`. Send it verbatim.
   *
   * The voice is judged by its id alone (premade voice by name or id, the
   * user's own clone, a Voice Library voice this deployment's library listing
   * served). Under a lock, a voice of a disallowed gender is refused, and so is
   * one whose gender nothing can vouch for. With no lock it resolves at once
   * and reads nothing; an empty `voiceId` has nothing to judge. A failed lookup
   * rejects with that error itself (a server error, not a refusal).
   *
   * Call it for EVERY voice the route will send, before any reservation or
   * job is created.
   */
  assertAllowed(voiceId: string, opts: { readonly userId: string }): Promise<void>
}

/**
 * How to read the voices a WORKFLOW RUN of one plugin-served node will speak in
 * (plugin → host, declared with `NodaroPrivatePlugin.nodeVoices`). The
 * workflow engine dispatches such a node straight to the plugin's handler,
 * past the plugin's own route and the `tk.voices` check it makes, so under
 * the deployment's voice lock the engine judges these voices itself, before
 * the node's job or any reservation exists, exactly as it judges its own
 * speech nodes. With no lock nothing reads them.
 *
 * `data` is the node's data as the engine builds it (field mappings and
 * carried settings applied) and `inputs` its resolved upstream inputs, both as
 * plain JSON copies. Return the id of every voice the node's job will send a
 * speech provider: the voices the plugin's own route judges for the same
 * request. An empty string has nothing to judge (a default voice is the
 * deployment policy's own); an empty list says the node speaks in no named
 * voice.
 *
 * Pure and synchronous: no I/O and no toolkit, because the engine may run in
 * a process that loads no plugin and asks the API to run it. A reader that
 * throws, or returns anything but a list of strings, fails the node.
 */
export type PluginNodeVoiceReader = (
  data: Readonly<Record<string, unknown>>,
  inputs: Readonly<Record<string, unknown>>,
) => readonly string[]

export interface PluginTelegramBotTextInput {
  /** Whose bot, and whose account it writes to: both are looked up by this owner. */
  userId: string
  /** One of the user's Telegram connections; omitted = their default bot. */
  connectionId?: string
  /**
   * One of the user's own connected Telegram accounts (an account-secret row
   * of theirs, in this environment). The message goes to THAT account's
   * private chat with the bot — the host reads the chat from the row, so a
   * caller can name no other chat.
   */
  toAccountId: string
  /** 1–4096 characters, sent as written (no parse mode), link previews off. */
  text: string
  /**
   * The chat a Telegram message started this run from, when one did. A bot
   * never answers a run started in the chat of ANY of the user's bots
   * (`own_chat`): its replies would start the next run, and two bots of one
   * owner would answer each other for ever.
   */
  startedFromChatId?: string
}

export type PluginTelegramBotTextResult =
  | { status: "sent"; messageId: string }
  /** No such bot of the user's, or Telegram no longer accepts its token (the bot is marked for reconnecting). */
  | { status: "not_connected" }
  /** No such account of the user's here (or an admin switched it off): there is no one to write to. */
  | { status: "no_account" }
  /** The run was started from this bot's own chat: answering would start the next run. Nothing was sent. */
  | { status: "own_chat" }
  /** The person never pressed Start in the bot, or blocked it: a bot cannot write first. */
  | { status: "chat_not_started" }
  | { status: "rate_limited"; retryAfterSeconds: number | null }
  /** `uncertain`: the request may have reached Telegram — never send it again. */
  | { status: "failed"; reason: string; uncertain: boolean }

export interface PluginSocialToolkit {
  /**
   * One plain-text message from the user's own connected Telegram bot.
   * Telegram's answer is a typed result; only arguments the caller got wrong
   * throw. ADDITIVE-OPTIONAL — `?.`-guard it.
   */
  sendTelegramBotText?(input: PluginTelegramBotTextInput): Promise<PluginTelegramBotTextResult>
}

/**
 * The two Stripe operations the organization billing routes need. Implemented
 * host-side over `ee/billing/org-customer.ts` (the plugin cannot import
 * `ee/`); everything else about org money is a database RPC the plugin calls
 * through `db`.
 * Direction: host → plugin. The OTHER `billing` in this file —
 * `PluginServices.billing` (PluginBillingService) — points the opposite
 * way (plugin → host: payer resolution, P14).
 */
export interface PluginBillingToolkit {
  /**
   * A Checkout session for one prepaid org pack. Null when the packId is not
   * in the ladder — the route turns that into a 400, never a Stripe call.
   */
  createOrgPackCheckout(orgId: string, actorUserId: string, packId: string): Promise<{ url: string } | null>
  /** The org customer's Stripe portal (receipts). Null when the org has never bought. */
  /**
   * `actorUserId`: the member asking. The portal can add a card, so it is
   * refused (403 `purchase_locked`) while that member's purchases are paused,
   * and when no member is named.
   */
  getOrgCustomerPortalUrl(orgId: string, actorUserId?: string): Promise<{ url: string } | null>
}

// ============================================================================
// tk.adminPricing — backend/src/ee/billing/admin-pricing.ts
// ============================================================================

/**
 * The price list (`model_pricing`), its markups and the offers on sale, for a
 * plugin's admin page: read and saved through the same functions as Admin →
 * Models and Admin → Settings, so a figure the plugin shows or saves is the
 * figure those pages show and the run charges. Implemented host-side (the
 * plugin cannot import `ee/`). ADDITIVE-OPTIONAL — `?.`-guard the group.
 *
 * Saves name the admin they act for (`actorUserId`): the same gate as the
 * admin routes (`requirePlatformOperator`) is applied to that account, and a
 * save by anyone else is refused with a `PluginHttpError` (403, `forbidden`;
 * identify it by `.name === "PluginHttpError"` and send it verbatim). A save
 * the admin's own rule refuses is a `PluginHttpError` 400 (`validation_error`).
 *
 * MARKUP KEYS. A markup is kept in one of two app settings, the ones the admin
 * edits in Admin → Settings:
 *   - `cost_markup_percent` (key `"cost_markup_percent"`): the global markup;
 *   - `service_margin_percent`: a map of identifier PREFIX → percent. A prefix
 *     covers a price id equal to it or continuing with `:` (`"seedance-2-5"`
 *     covers `"seedance-2-5:8s:720p"`, never `"seedance-2-5-fast"`); the
 *     LONGEST covering prefix wins and REPLACES the global markup for that id.
 * So a markup can be kept for every id of a model (the model's id as the key),
 * for one price id exactly (the price id itself as the key: one duration and
 * resolution of one model), or for any leading run of an id's segments. There
 * is no key for a later segment alone across the earlier ones (e.g. every
 * duration of one resolution, when the duration comes first in the id): such a
 * markup is kept as one key per price id it covers.
 */
export interface PluginAdminPricingToolkit {
  /**
   * The base credits (the price-list row, before markup) and the charged
   * credits (marked up, what the run holds and charges on the default path) of
   * each price id, from the same charged price table as every listing and the
   * Run button, and `seededBaseCredits`: the base the platform's own price list
   * seeds the id with, which an admin's edit of the row never moves (absent
   * for an id the code does not seed). ADDITIVE-OPTIONAL `defaultCostUsd`:
   * what the default provider bills for the send the id prices, in USD, the
   * figure the default send's check holds that send to (absent where it is
   * not told). It is the platform's own cost: serve it only on a route a
   * platform administrator alone can reach, never to a customer. An id priced
   * nowhere is left out. Up to 1,000 ids.
   */
  get(priceIds: readonly string[]): Promise<ReadonlyArray<{ id: string; baseCredits: number; chargedCredits: number; seededBaseCredits?: number; defaultCostUsd?: number }>>
  /**
   * Saves base credits on existing price-list rows exactly as Admin → Models
   * does: the same rule (whole credits, 0 or more), this process's price
   * caches dropped (other processes within about a second, through the price
   * list's version), each change recorded in the price list's history as the
   * admin's own (`model_pricing_changes`, source `admin`), a row whose price
   * changes locked against later seeds, and an audit row per row saved, filed
   * as `actorUserId`. Every id must already have a row (404 `not_found` names
   * those that do not); nothing is saved then. Up to 500 changes, one id
   * once. Rows are saved one by one: a database failure part way throws an
   * Error naming what was saved and what was not.
   */
  set(changes: ReadonlyArray<{ id: string; baseCredits: number }>, actorUserId: string): Promise<void>
  /**
   * The markup percent in force for a price id (the one its charge is marked
   * up with), and where it is kept: `{ key: "cost_markup_percent", source:
   * "global" }`, or `{ key: <the service margin prefix>, source: "service" }`.
   */
  markupOf(priceId: string): Promise<{ percent: number; key: string; source: "global" | "service" }>
  /**
   * Saves a markup percent (0 to 500) under a key, in the same setting Admin →
   * Settings edits: `"cost_markup_percent"` is the global markup; any other key
   * is a `service_margin_percent` prefix (added, or its percent replaced; the
   * other prefixes are kept). A prefix may hold `*` for exactly one segment
   * (`model:*:720p`: every length at one resolution); the most specific key
   * covering an id wins. `percent: null` removes a prefix (the global markup
   * cannot be removed). Audited as `actorUserId`, with the percent it
   * replaced; the settings cache is dropped (other processes follow within a
   * second, through the settings version).
   */
  setMarkup(key: string, percent: number | null, actorUserId: string): Promise<void>
  /**
   * Every plan and pack on sale, priced as checkout charges them (read from
   * the payment provider, cached; USD offers only). `usd` and `credits` are one
   * purchase's: a monthly plan's month; a yearly plan's whole year, its
   * monthly credits granted each of its 12 months (`usdPerMonth` and
   * `creditsPerMonth` say the same per month); a pack's one purchase. The free
   * plan's grant is not on sale and is not listed; an organization buys the
   * same packs. Throws when the offers cannot be read (no payment provider here,
   * or its prices unavailable): never an empty list on a guess.
   */
  offers(): Promise<ReadonlyArray<{
    id: string
    kind: "plan" | "pack"
    interval?: "monthly" | "yearly"
    usdPerMonth?: number
    usd: number
    credits: number
    /** ADDITIVE. A plan's credits per month (both intervals grant monthly). */
    creditsPerMonth?: number
  }>>
  /**
   * The admin price sheet, from the one function `GET
   * /v1/admin/model-pricing/sheet` answers with, so a plugin's screen and the
   * sheet always show the same figures: every price-list row (`rows`, in id
   * order: its base and charged credits, whether the model is on the
   * alternate route, …; see `PluginPriceSheetRow`) and the paid plans with
   * their monthly credits (`plans`, the plan ids the rows' `yields` are
   * keyed by). Read only. Throws when the price list cannot be read.
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump; `capabilities.adminPriceSheet`)
   * — `?.`-guard it.
   */
  sheet?(): Promise<PluginPriceSheet>
}

/**
 * The request a price id prices, as the host reads it from the id's own parts
 * and the model catalog (`PluginPriceSheetRow.what`): the model the id belongs
 * to, and the seconds, size, level, reference and sound the id names. A field
 * the id does not fix is `null` (or `false`).
 */
export interface PluginPriceSheetWhat {
  /** The catalog model the price id belongs to: the id itself, or its head before the request's parts. */
  readonly modelId: string
  /** The model's name as the catalog writes it. */
  readonly modelName: string
  /** What the model makes. */
  readonly kind: "video" | "image" | "voice" | "music" | "other"
  /** Seconds of video or sound the request makes. */
  readonly seconds: number | null
  /** As the model names its sizes: `"720p"`, `"1080p"`, `"2K"`, `"4K"`, `"2MP"`. */
  readonly resolution: string | null
  /** As the model names its levels, lower case: `"low"`, `"high"`, `"turbo"`, …. */
  readonly quality: string | null
  /** The price is for a run with reference media. */
  readonly withReference: boolean
  /** The price is for a video with its own sound. */
  readonly withAudio: boolean
  /** What one price buys: one result, or a unit of a rate (`per` characters, seconds or minutes). */
  readonly unit: { readonly kind: "result" } | { readonly kind: "characters" | "seconds" | "minutes"; readonly per: number }
  /** Every part of the id was read. False: a part is not known, and the request is not the whole of what the id prices. */
  readonly clean: boolean
}

/** One row of the admin price sheet (`tk.adminPricing.sheet`). */
export interface PluginPriceSheetRow {
  /** The price id (`model_pricing.model_identifier`). */
  readonly id: string
  readonly category: string | null
  /**
   * What the id prices (`PluginPriceSheetWhat`); null for an id of no model in
   * the catalog. ADDITIVE-OPTIONAL: a host from before it leaves the key out,
   * so read it as `row.what ?? null`.
   */
  readonly what?: PluginPriceSheetWhat | null
  readonly isEnabled: boolean
  /** The row's price before markup, as an admin edits it. */
  readonly baseCredits: number
  /**
   * What a run is charged for it, as the Run button shows it: the row marked
   * up once; for a model on the alternate route (`routed`), the price the
   * route charges for the id, null where the route lists none.
   */
  readonly chargedCredits: number | null
  /** The model runs on the alternate route, which sets what is charged; the row keeps its own price. */
  readonly routed: boolean
  /** For a routed model, the route's price before the deployment's own pricing; null otherwise. */
  readonly routeBaseCredits: number | null
  /** The price the platform's own price list seeds the id with; null where it seeds none. */
  readonly seededBaseCredits: number | null
  /** An admin set this price, and a later seed leaves it alone. */
  readonly adminLocked: boolean
  /** The reference figure a loaded plugin reports for the id (`PluginAlternateRoutesService.priceFloor`), in base credits; null when none. */
  readonly floorCredits: number | null
  /** Per paid plan id, how many of this result its monthly credits give at `chargedCredits` (null when the price is unknown or 0). */
  readonly yields: Readonly<Record<string, number | null>>
}

/** The admin price sheet (`tk.adminPricing.sheet`). */
export interface PluginPriceSheet {
  /** Every paid plan and the credits it grants each month. */
  readonly plans: ReadonlyArray<{ readonly id: string; readonly name: string; readonly monthlyCredits: number }>
  /** Where `plans` was read from: the plans on sale, or the plan tiers' own credits when those cannot be read. */
  readonly plansFrom: "on-sale" | "tiers"
  readonly rows: ReadonlyArray<PluginPriceSheetRow>
}

// ----------------------------------------------------------------------------
// PluginServices.priceSheet — backend/src/ee/billing/price-sheet-beside.ts
//
// The words beside the prices of the admin price sheet (ADDITIVE-OPTIONAL,
// `capabilities.adminPriceSheetBeside`): the host asks a plugin's
// `PluginServices.priceSheet` for words to draw beside each price (figures in
// columns of the plugin's own naming, a mark) and draws them as they come, in
// the admin's two languages. The host knows nothing of what they mean.
// Display only: nothing here refuses or changes a save. The host asks only for
// a viewer its operator gate lets through, waits a few seconds at most, keeps
// what is well formed (see the limits in price-sheet-beside.ts) and drops the
// rest; with no answer it shows its own figures.
// ----------------------------------------------------------------------------

/** Words in the admin's two languages. A language left out is shown in the other's words. */
export interface PluginPriceSheetWords {
  readonly en: string
  readonly he: string
}

/** One price as the host hands it to the service. */
export interface PluginPriceSheetAskRow {
  /** The price id (`model_pricing.model_identifier`). */
  readonly id: string
  readonly category: string | null
  /** What the id prices, as the host reads it; null for an id of no model in the catalog. */
  readonly what: PluginPriceSheetWhat | null
  /** The price weighed: the row's saved price (`list`), or the price being typed (`open`). */
  readonly baseCredits: number
  /** What a run is charged at that price, as the Run button shows; null when it cannot be priced. */
  readonly chargedCredits: number | null
  /** The model runs on the alternate route, which sets what is charged whatever `baseCredits` is. */
  readonly routed: boolean
  readonly routeBaseCredits: number | null
  readonly seededBaseCredits: number | null
}

/** How a mark is drawn: `bad` red, `warn` amber, `good` green, `none` grey. */
export type PluginPriceSheetTone = "bad" | "warn" | "good" | "none"

/** The words beside one price of the list. Every member is optional: what is left out reads "No data". */
export interface PluginPriceSheetLine {
  /** The row's name in each language; absent: the catalog's name. */
  readonly name?: PluginPriceSheetWords
  /** Under the credits in "Customer pays". */
  readonly pays?: PluginPriceSheetWords
  /** By column key: the figure, and a smaller line under it. A column with no entry reads "No data". */
  readonly cells?: Readonly<Record<string, { readonly value: PluginPriceSheetWords; readonly note?: PluginPriceSheetWords }>>
  /** The mark's chip; absent: "No data". */
  readonly mark?: { readonly tone: PluginPriceSheetTone; readonly label: PluginPriceSheetWords }
}

/** The words beside the whole list (`list`). */
export interface PluginPriceSheetList {
  /** The columns drawn between "State" and "Mark", in order (the host draws at most 4; a key is `/^[a-z0-9-]{1,24}$/`). */
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: PluginPriceSheetWords }>
  /** Under the list; `link` is placed at the text's `{link}` mark (an admin path or an https address). */
  readonly note?: { readonly text: PluginPriceSheetWords; readonly link?: { readonly href: string; readonly label: PluginPriceSheetWords } }
  /** The heading of the open price's second section. */
  readonly openTitle: PluginPriceSheetWords
  /** By price id; an id left out reads "No data". */
  readonly lines: Readonly<Record<string, PluginPriceSheetLine>>
}

/** The words beside the open price, at the price in its box (`open`). */
export interface PluginPriceSheetOpen {
  /** Under the section's heading. */
  readonly sub?: PluginPriceSheetWords
  /** Beside the price field, after the unit (the host puts ", " before it). */
  readonly pays?: PluginPriceSheetWords
  /** The figure of the "Customer pays" box (the host adds the credits under it). */
  readonly paysFigure?: PluginPriceSheetWords
  /** The boxes after "Customer pays", in order (the host draws at most 3). */
  readonly figures: ReadonlyArray<{ readonly label: PluginPriceSheetWords; readonly value: PluginPriceSheetWords; readonly note?: PluginPriceSheetWords }>
  readonly mark?: { readonly tone: PluginPriceSheetTone; readonly title: PluginPriceSheetWords; readonly text?: PluginPriceSheetWords }
}

/** Display only: nothing here refuses or changes a save. Null, a throw or a late answer: the host shows its own figures. */
export interface PluginPriceSheetService {
  /** Every price of the sheet, each at its saved price. Asked once per read of the sheet; the host waits 4 seconds. */
  list?(ask: { readonly actorUserId: string; readonly rows: ReadonlyArray<PluginPriceSheetAskRow> }): Promise<PluginPriceSheetList | null>
  /** One price at the price in its box (`row`), with its saved price beside it. Asked as an admin types; the host waits 2 seconds. */
  open?(ask: {
    readonly actorUserId: string
    readonly row: PluginPriceSheetAskRow
    readonly saved: { readonly baseCredits: number; readonly chargedCredits: number | null }
  }): Promise<PluginPriceSheetOpen | null>
}

// ============================================================================
// tk.operatorAlerts — backend/src/ee/billing/video-route-alerts.ts
// ============================================================================

/** The kinds an operator alert is filed under: the same as the host's own alerts'. */
export type PluginOperatorAlertKind = "price-increase" | "settlement" | "balance" | "reconciliation" | "anomaly" | "route-unavailable"

/** One alert a plugin files (`tk.operatorAlerts.record`). */
export interface PluginOperatorAlert {
  /**
   * The alert's stable id (1 to 200 characters, trimmed, no control
   * character): a second alert with the same key replaces the first one's
   * message and time and keeps when it was first raised, never adds a line.
   * Shown under a `plugin:` prefix, so it is never taken for one of the host's
   * own alerts.
   */
  readonly key: string
  readonly kind: PluginOperatorAlertKind
  /**
   * What the admin reads, in plain words (not empty; no control character but
   * a newline or a tab; cut at 2,000 characters, as the host's own are). NO
   * SENSITIVE DETAILS: no secret, key or token, no account or card details, no
   * person's name, address or other identity. A job id or an amount is fine.
   */
  readonly message: string
}

/**
 * The internal alerts an admin sees in the admin site (shown with the host's
 * own route, balance and settlement alerts; never sent to a customer). A
 * plugin files one there, for this environment, as the host does:
 * deduplicated by its key, newest first. The plugins' alerts are kept apart
 * from the host's and shown together with them: at most 50 are kept (their
 * oldest go first), and a plugin's write never touches, delays or pushes out
 * a host alert. Meant for conditions an admin should act on (a balance, a
 * failing check), keyed so a repeat replaces its line: NOT for a per-job hot
 * path, where one alert per job would crowd the list and spend a database
 * write each. ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump;
 * `capabilities.operatorAlerts`) — `?.`-guard the group.
 */
export interface PluginOperatorAlertsToolkit {
  /**
   * Files `alert`, once it is kept. The same alert again (same key, kind and
   * message as the one kept) writes nothing, and its time stays that of its
   * last change. Throws, and keeps nothing, on a malformed alert (no key or a
   * longer one, an unknown kind, an empty message, a control character or a
   * broken one) or when it cannot be kept (retry it with the same key). A
   * field this host does not know is ignored.
   */
  record(alert: PluginOperatorAlert): Promise<void>
}

// ============================================================================
// tk.foundersSlack — backend/src/ee/notifications/plugin-founders-slack.ts
// ============================================================================

/** One message a plugin posts to the founders' Slack channel (`tk.foundersSlack.post`). */
export interface PluginFoundersSlackMessage {
  /**
   * The message's stable id (1 to 200 characters, trimmed, no control
   * character): a second message from the same plugin with the same key within
   * `dedupeMinutes` is not posted (another plugin's same key is its own) (`{ sent: false, reason: "duplicate" }`).
   * Key it by what the message is about (a model, a job), so a repeat is
   * dropped and a new fact is not.
   */
  readonly key: string
  /**
   * What the channel reads, in plain words (not empty; no control character
   * but a newline or a tab; cut at 3,000 characters). Link and media previews
   * are off. NO SENSITIVE DETAILS: no secret, key or token, no account or card
   * details, no person's name, address or other identity. A job id or an
   * amount is fine.
   */
  readonly text: string
  /** How long a key holds back a repeat, in whole minutes (1 to 10,080). Absent: 60. */
  readonly dedupeMinutes?: number
}

/**
 * What became of one post. `sent: false` never throws:
 *  - `not_configured`: no Slack webhook is set on this install (Admin →
 *    notifications), or it is not a webhook address, or this deployment
 *    hides its provider details (`features.providerDetailsHidden`);
 *  - `standby`: this server is a standby (staging) sender, which never posts;
 *  - `duplicate`: the same key was posted within its window;
 *  - `rate_limited`: the plugins' shared allowance for the window is used up;
 *  - `failed`: Slack did not take it (the key is released, so a retry may post).
 */
export type PluginFoundersSlackResult =
  | { readonly sent: true }
  | { readonly sent: false; readonly reason: "not_configured" | "standby" | "duplicate" | "rate_limited" | "failed" }

/**
 * A plugin posts a message to the founders' Slack channel: the host's own
 * webhook (`notify_slack_webhook_url`, Admin → notifications), which never
 * leaves the host. Deduplicated by key, within the plugin that posts it,
 * across every process of the environment, and held to a shared allowance
 * (`PLUGIN_SLACK_RATE_LIMIT` messages per `PLUGIN_SLACK_RATE_WINDOW_MINUTES`,
 * all plugins together), so a loop in one plugin cannot flood the channel.
 * Meant for facts a founder acts on (a stopped model, a check that failed),
 * not per-request chatter. ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump;
 * `capabilities.foundersSlack`) — `?.`-guard the group.
 */
export interface PluginFoundersSlackToolkit {
  /**
   * Posts `message` once. Resolves with what became of it; never throws for
   * an install with no webhook, a standby sender, a repeat, the allowance or a
   * Slack failure. Throws only on a malformed message (no key or a longer one,
   * an empty text, a control character, a window out of range), and posts
   * nothing then. A field this host does not know is ignored.
   */
  post(message: PluginFoundersSlackMessage): Promise<PluginFoundersSlackResult>
}

/** One member per gated feature. `organizations` = `hasOrganizations()`. */
export interface PluginFeatures {
  organizations: boolean
  scene3dAdvanced?: boolean
  scene3dLocal?: boolean
  /**
   * Additive: `true` where this deployment hides its PROVIDER DETAILS from
   * everyone who uses it, its own admins included (`HIDE_PROVIDER_DETAILS`,
   * `lib/provider-details.ts`) — which provider or supplier served a
   * generation, what it cost, and the routing between providers. A plugin then
   * registers none of its routes whose only purpose is to show them (a 404),
   * leaves those details out of everything else it answers an admin or a user,
   * and marks such panels `providerDetails: true`. What it RUNS is unchanged.
   * Absent (an older host) or `false`: nothing is hidden.
   */
  providerDetailsHidden?: boolean
}

/**
 * What THIS host's toolkit can do, one named boolean per additive capability.
 * Distinct from `PluginFeatures` (edition / env gates a plugin must mirror):
 * a capability is a code-level fact a plugin cannot infer from
 * `CONTRACT_VERSION`, which is an exact-match integer that only moves for a
 * breaking change. Always present on this side; the plugin side declares the
 * group OPTIONAL and reads absence as off, so a plugin built for a newer
 * host degrades cleanly on an older one:
 * `if (tk.capabilities?.mixAudioDuck === true) { ...pass duck... }`.
 * Grows one optional member at a time (additive-only, no CONTRACT_VERSION bump).
 */
export interface PluginCapabilities {
  /** `tk.media.mixAudio` honours `PluginMixAudioOptions.duck`; an older host ignores it silently. */
  readonly mixAudioDuck?: boolean
  /**
   * `tk.media.applyAudioFx` honours `format: "wav"` (lossless), a local
   * `inputPath` and a caller-chosen `outputPath` (see `PluginAudioFxOptions`);
   * an older host ignores them silently.
   */
  readonly audioFxLossless?: boolean
  /**
   * `PluginVideoGenOptions.draft` renders a Seedance 2.5 draft, and
   * `tk.providers.finalizeSeedanceDraft` / `tk.http.computeSeedanceDraftFinalizePricing`
   * exist; an older host ignores `draft` silently (a full-price non-draft render).
   */
  readonly seedanceDraft?: boolean
  /**
   * `tk.http.computeVoiceChangerProPricing` honours `respeakTranslated`: the
   * host applies the translated Re-speak allowance to the transcript count the
   * plugin sends (the one copy of it, shared with the whole-convert quote). An
   * older host ignores the argument silently, so a plugin must multiply the
   * characters itself unless this is true.
   */
  readonly voiceChangerProRespeakSlotArgs?: boolean
  /**
   * `tk.http.internalRequest` honours `PluginInternalRequestOptions.provenance`
   * and `.request` (the declared client origin and generation session of the
   * job the reached route creates). An older host ignores both silently: the
   * job carries no origin and no session.
   */
  readonly internalRequestProvenance?: boolean
  /**
   * `tk.settings.nodaroMotionMasking()` exists: the face masking an admin set
   * per Video Remake engine, for every DIRECT Cast Swap run. An older host has
   * no `tk.settings` at all: a plugin reads that as never saved (no masking).
   */
  readonly nodaroMotionMasking?: boolean
  /**
   * `tk.http.quoteSeedanceRefVideo` exists: the charged hold and expected
   * settlement of a reference-video run from clip lengths the plugin has
   * measured, by the reservation's own rule. An older host has no such
   * member: a plugin derives the hold itself.
   */
  readonly seedanceRefVideoQuote?: boolean
  /**
   * `tk.settings.nodaroMotionPromptParts()` exists: the prompt part overrides
   * an admin set per Video Remake engine and style, for every DIRECT Cast
   * Swap run. An older host has no such member: a plugin reads that as never
   * saved (the defaults).
   */
  readonly nodaroMotionPromptParts?: boolean
  /**
   * `tk.settings.nodaroMotionMotion()` exists: the setting an admin chose per
   * Video Remake engine for DIRECT runs with `style: "motion"` (its masking,
   * which may be full depth, and its prompt style). An older host has no such
   * member: a plugin reads that as never saved (the Precise masking with the
   * Flexible prompt).
   */
  readonly nodaroMotionMotion?: boolean
  /**
   * `tk.settings.nodaroMotionSteps()` exists: the preparation steps an admin
   * set per Video Remake engine, for every DIRECT Cast Swap run. An older
   * host has no such member: a plugin reads that as never saved (today's run).
   */
  readonly nodaroMotionSteps?: boolean
  /**
   * `tk.settings.nodaroMotionStyle()` exists: the Style choice an admin set
   * per Video Remake engine for DIRECT runs (people choose, or Precise in
   * Video Remake / always Flex). An older host has no such member: a plugin reads
   * that as never saved (people choose, the request's `style`).
   */
  readonly nodaroMotionStyle?: boolean
  /**
   * `tk.settings.nodaroMotionPromptWording()` exists: the Flex prompt wording
   * an admin set per Video Remake engine for DIRECT runs ("current" or
   * "new"). An older host has no such member: a plugin reads that as never
   * saved (the current wording everywhere).
   */
  readonly nodaroMotionPromptWording?: boolean
  /**
   * `tk.settings.nodaroMotionStyleOnly()` exists: the style-only setting an
   * admin set per Video Remake engine for DIRECT style-only runs (the path,
   * "original" or "flex", and the engine-prompt step). An older host has no
   * such member: a plugin reads that as never saved (the original path, the
   * template).
   */
  readonly nodaroMotionStyleOnly?: boolean
  /**
   * `tk.settings.nodaroMotionPreciseArtStyle()` exists: the opener an admin set
   * per Video Remake engine for a DIRECT Precise run with an art style
   * ("restyle" or "edit"). An older host has no such member: a plugin reads
   * that as never saved ("restyle").
   */
  readonly nodaroMotionPreciseArtStyle?: boolean
  /**
   * `tk.settings.nodaroMotionNoPerson()` exists: whether a DIRECT Precise run
   * with no pictured person sends its source clip, as an admin set it per
   * Video Remake engine. An older host has no such member: its runs stay as
   * they were (off).
   */
  readonly nodaroMotionNoPerson?: boolean
  /**
   * A `safety-block` `error_hint` carries `subject: "prompt"` when the
   * provider's own words named the prompt, and `subject: "audio"` when they
   * blamed the generated audio. On an older host a hint with no `subject` may
   * still be such a refusal, so a plugin cannot read its absence as "neither".
   */
  readonly errorHintPromptSubject?: boolean
  /**
   * `tk.settings.nodaroMotionPreciseStyleRoute()` exists: whether a DIRECT run
   * on Nodaro Prism that resolves to Precise and carries an art style
   * runs as Flex, and which accounts skip that. An older host has no such
   * member: a plugin routes nothing there.
   */
  readonly nodaroMotionPreciseStyleRoute?: boolean
  /**
   * `tk.settings.nodaroMotionPreciseUpscale()` exists: per output resolution,
   * the Topaz target a DIRECT run on Nodaro Prism that is Precise sends its
   * take to before it is scaled back and delivered. An older host has no such
   * member: a plugin runs no upscale there.
   */
  readonly nodaroMotionPreciseUpscale?: boolean
  /**
   * `tk.settings.nodaroMotionCustomStyle()` exists: the deployment's
   * custom-style setting for Video Remake (whether a run may take the style in
   * the person's own words, and the admin's instructions and models for its
   * two LLM steps). An older host has no such member: a custom style is not
   * offered there.
   */
  readonly nodaroMotionCustomStyle?: boolean
  /**
   * `tk.settings.nodaroMotionPlanRoles()` exists: the deployment's setting for
   * Video Remake's roles planned from the prompt (whether it is offered, and
   * the admin's instructions and model for its one LLM step). An older host
   * has no such member: planning is not offered there.
   */
  readonly nodaroMotionPlanRoles?: boolean
  /**
   * `tk.settings.nodaroMotionPreviz()` exists: the deployment's setting for
   * Video Remake's 3D previz clips (whether a run may state
   * `clipKind: "previz"`). An older host has no such member: such a run is
   * refused there.
   */
  readonly nodaroMotionPreviz?: boolean
  /**
   * `tk.settings.nodaroMotionShotLock()` exists: the shot lock an admin set
   * per Video Remake engine for DIRECT runs on ordinary clips ("off" or
   * "on"). An older host has no such member: no run writes the line.
   */
  readonly nodaroMotionShotLock?: boolean
  /**
   * `tk.settings.nodaroMotionShotListFps()` exists: the frame rate an admin
   * set for the clip a Video Remake shot list is written from. And the chat
   * route (`POST /v1/llm-chat/generate`) carries that rate: a request with
   * `referenceVideoUrls`, `referenceVideoFps` and `advancedMode: true` on a
   * Gemini model is read at it. An older host has no such member: the clip
   * is sent as before and read at one frame a second.
   */
  readonly nodaroMotionShotListFps?: boolean
  /**
   * `tk.settings.nodaroMotionFlashOffer()` exists: the admin's Offer Flash
   * per Video Remake engine ("off" or "on"), whether every user may pick
   * that engine's Flash choice. An older host has no such member: an engine
   * refuses every Flash choice there. (The retired admin-only
   * `nodaroMotionFlashModel` test is no longer advertised.)
   */
  readonly nodaroMotionFlashOffer?: boolean
  /**
   * The host reads `NodaroPrivatePlugin.jobLanes()`: the concurrency lane each
   * of a plugin's job types runs in (see `PluginJobLaneClass`). An older host
   * never calls it, and runs every plugin job type as a coordinator.
   */
  readonly jobLanes?: boolean
  /**
   * `tk.jobs.waitForJob` is queue-aware: the time the awaited job spends
   * waiting for a free slot does not count against the caller's timeout.
   * Plugin JOBS only (a handler run by a worker): a plugin ROUTE waiting
   * inline keeps its plain timeout, so an open request is never held for the
   * queue timeout.
   * False (or absent) — the wait counts from when it was called, so a plugin
   * that waits on a job which may queue keeps a timeout that allows for it.
   */
  readonly queueAwareWait?: boolean
  /**
   * `POST /v1/llm-chat/generate`, sent by `tk.http.workerRequest` with a
   * parent job and an `idempotency-key` header, is idempotent per payer and
   * key: a repeat answers the first call's `{ jobId, generatedText }` and
   * charges nothing; a repeat while it runs waits for that answer (202
   * `{ jobId, deduped: true }` past the call's longest run); a failed call
   * spends its key (a repeat answers its 502). The key alone decides: a repeat
   * with another body (re-uploaded picture addresses) still replays; only a
   * key of another kind of job is refused 409 `idempotency_key_reused`.
   * The wait ends at once with 409 `job_cancelled` / `job_stop_requested`
   * when the calling job is cancelled or asked to stop, and 503
   * `worker_draining` (`Retry-After`) when the worker drains. On a keyless
   * install that relays to the cloud, the cloud dedupes the forwarded key
   * (no second run or charge; a repeat answers `{ jobId, deduped: true }`).
   * False (or absent): an older host,
   * whose keyed repeat may answer `{ jobId, deduped: true }` with no text.
   */
  readonly llmChatIdempotency?: boolean
  /**
   * `POST /v1/video-scene-cuts` (through `tk.http.workerRequest`, a child of
   * the calling job) answers a clip's measured scene cuts: body
   * `{ videoUrl }`, answer 200 `{ cutsSec: number[], durationSec: number }` —
   * seconds from the clip's first frame where each new shot starts
   * (ascending, never 0; `[]` for one shot), by the platform's scene-cut rule
   * (`detectCutTimes`, Video Mask's per-shot rule), and the clip's length.
   * Free, synchronous. Any other caller is refused 403. False (or absent): an
   * older host, which has no such route.
   */
  readonly videoSceneCuts?: boolean
  /**
   * The workflow estimate (`POST /v1/credits/estimate-workflow`, and every
   * figure read through `estimateWorkflowCredits`) prices an `llm-chat` node
   * at its own `data.expectedUsage: { inputTokens, outputTokens }` (positive
   * integers, at most 2,000,000 in and 131,072 out) on the model's primary
   * lane, in place of the feature's typical call; a node without it (or with
   * one out of bounds) as before. Settlement stays at the call's real tokens.
   * False (or absent): an older host, which prices the typical call.
   */
  readonly llmChatEstimateUsage?: boolean
  /**
   * `POST /v1/llm-chat/generate`, sent by `tk.http.workerRequest` with a
   * parent job, takes `holdCapCredits` (a positive whole number of credits):
   * the call is held at `min(its hold, the cap)` and the balance pre-check is
   * held to the cap too, so a payer the cap covers is never refused for it.
   * Its CHARGE is not capped: it settles at its real cost, any overrun above
   * the hold collected as for every metered call; a cost that cannot be
   * computed is charged the capped hold. Any other caller's cap is ignored,
   * and the field is never stored (`lib/llm-hold-cap.ts`). False (or absent):
   * an older host, which ignores the field and holds the call as before.
   */
  readonly llmChatHoldCap?: boolean
  /**
   * `POST /v1/video-face-mesh` (through `tk.http.workerRequest`, a child of
   * the calling job) takes `parts`: `"full"` (left out: the wireframe and the
   * eye and lip outlines, exactly as before), `"features"` (the eye and lip
   * outlines only) or `"mouth"` (the lip outline only), and answers
   * `output_data.parts` when it drew less than the full mesh. False (or
   * absent): an older host, whose route drops the key and draws the full
   * mesh.
   */
  readonly videoFaceMeshParts?: boolean
  /**
   * `POST /v1/video-face-mesh` also takes `parts: "contours"` — the face oval,
   * both eyebrows, the nose and the eye and lip outlines, no wireframe — and
   * answers it as `output_data.parts`. False (or absent): an older host, whose
   * route refuses the value; the engine draws the whole mesh there.
   */
  readonly videoFaceMeshContours?: boolean
  /**
   * `POST /v1/video-face-mesh` also takes `layers` in place of `parts`: any
   * set of `wireframe`, `eyes`, `lips`, `contours` (the face oval, brows and
   * nose; with it on every line leaves out what the face hides), `irises` (a
   * circle and centre dot per iris, clipped to the eye's opening) and `bold`
   * (thicker, deeper lines), at least one other than `bold` — and answers it
   * as `output_data.layers`. A set a `parts` value names draws exactly as that
   * value. False (or absent): an older host, whose route refuses the key.
   */
  readonly videoFaceMeshLayers?: boolean
  /**
   * `POST /v1/mask-composite` (through `tk.http.workerRequest`, a child of the
   * calling job; refused to any other caller) takes `faceGrowPct` (1–40): the
   * face mask widened by that % of each face's height before the render —
   * never above the face's top, beyond a thin band at its edge only onto the
   * face's own skin colours — its colours read from the leading video, and
   * answers `output_data.faceGrow` (`growPct`, `frames`, `grownFrames`,
   * `areaRatio`). Same price. False (or absent): an older host, whose route
   * drops the key and covers the mask as found.
   */
  readonly maskCompositeFaceGrow?: boolean
  /**
   * `POST /v1/mask-composite` (through `tk.http.workerRequest`, a child of the
   * calling job; refused to any other caller) takes `headCover: { shape:
   * "wide", tracks?, cutFrames? }`: the heads of the tracks the seeds name
   * (`tracks`, points on single frames as Mask Erase's `eraseTracks`; every
   * track of the mask when absent) covered with a plain rounded shape sized
   * from each face found on the leading video, on top of the mask as found,
   * and answers `output_data.headCover` (`shape`, `frames`, `coveredFrames`,
   * `tracks`, `widenedTracks`, `faceFrames`, `heldFrames`, `grownFrames`,
   * `protrudingFrames` (track-frames whose head reached past even the largest
   * shape, covered there in its own outline), `areaRatio`, `detector`
   * "yunet" | "unavailable", and with seeds `unmatchedSeeds` and
   * `widenedSeeds`, the 0-based seeds whose track was widened). Never with
   * `faceGrowPct` (400). Same price. False (or absent): an older host, whose
   * route drops the key and covers the mask as found.
   */
  readonly maskCompositeHeadCover?: boolean
  /**
   * `POST /v1/mask-composite` and `POST /v1/video-face-mesh` (through
   * `tk.http.workerRequest`, a child of the calling job) take
   * `workingCopy: true`: the step's output video is encoded as a working copy
   * for the next step — libx264 `-preset fast -crf 6`, capped at
   * `-maxrate 50M -bufsize 100M`, in the input's own
   * pixel format where 8-bit H.264 holds it (4:2:0, 4:2:2 or 4:4:4), its
   * colour tags kept; same frames, size, sound, price and output fields — and
   * the child job records it as `input_data.__workingCopy`. Any other caller
   * has the field ignored. False (or absent): an older host, whose routes drop
   * the key and write the delivery encode.
   */
  readonly workingCopyEncode?: boolean
  /**
   * `POST /v1/video-mask` takes `tracks: true` and answers the mask's subjects
   * as `output_data.tracks` (each one's `id`, `fromFrame`, `toFrame`, `frames`
   * and the `viewFrame` / `viewBox` to look at it on, and `splitFrames`, the
   * frames it is two regions or more on, when it has any), with `tracksOmitted`
   * and the `cutFrames` they were followed between; and `POST /v1/mask-erase`
   * takes `eraseTracks` (points on single frames, each naming the subject
   * whose region it lies in, dropped on every frame it is on) with those
   * `cutFrames`, `erase` then allowed empty, and answers `erasedTracks` and
   * `unmatchedSeeds`. False (or absent): an older host, which drops the first
   * key and refuses the second.
   */
  readonly videoMaskTracks?: boolean
  /**
   * `tk.media.pitchTempo` takes `semitones` from -24 to 24 (two octaves either
   * way, half steps included) in ONE rubberband pass, at the same speed, and
   * clamps beyond that. False (or absent): an older host, which clamps the
   * shift to -12..12 silently, so a wider shift there needs two calls.
   */
  readonly pitchTempoTwoOctaves?: boolean
  /**
   * `/v1/generate-video` takes `referenceTaskType` for Seedance 2.5: a child may
   * declare `reference`, `edit` or `extend`. The host resolves it before
   * pricing and drops a declaration the request does not fit (an `edit` needs
   * every reference video measured at 4 to 30 s). `tk.http.quoteSeedanceRefVideo`
   * takes the same `referenceTaskType`, so a child's hold quote matches its
   * run. False (or absent): an older host, whose route drops the field
   * silently, so the child runs undeclared.
   */
  readonly seedanceReferenceTaskType?: boolean
  /**
   * The host reads and answers Video Remake's engine ids `"nodaro-prism"` /
   * `"nodaro-pulse"` (Nodaro Prism, Nodaro Pulse) wherever an engine is read
   * or named, every earlier id still read. A plugin answers the `nodaro-*`
   * ids (a quote, a job's input and output) only where this is true: an
   * older host reads an id it does not know as Prism. The host sends a plugin
   * route that takes a public id the `nodaro-*` ids only when the plugin lists
   * them in `castSwap.engines`.
   */
  readonly nodaroEngineIds?: boolean
  /**
   * The host offers each Video Remake engine and per-run choice only where
   * the deployment says so (`GET /v1/video-remake/style-choice` names only
   * those), and refuses an engine or choice it does not offer here, by any
   * id it is named by, the internal ones included (`503` with `error.code:
   * "engine_unavailable"`, before the plugin's route sees the request), on
   * these routes only, under `/v1/video-remake` and `/v1/cast-swap` alike: a
   * run and its estimate (`POST /`, `POST /estimate`), `POST /plan-roles` and
   * `POST /intent` (middleware/nodaro-motion-engine.ts). Every other route
   * (a job's Full Quality, face mask, custom style, describe style, prompt
   * parts, steps) passes the engine as sent, unchecked by the host. So a
   * plugin may admit `happywan` (Nodaro Wave's internal
   * id) and the choice `"nodaro-wave-prime"` on those routes only where this
   * is true: an older host would let a request naming them through wherever
   * the plugin is loaded.
   */
  readonly videoRemakeOffer?: boolean
  /**
   * The host serves Video Remake's routes under `/v1/video-remake/*` as well
   * as `/v1/cast-swap/*`: its node gate, credit-guarded route list, public
   * routes and engine hooks read both prefixes alike. A plugin registers the
   * `/v1/video-remake` copy of its routes only where this is true (an older
   * host keys all of those on `/v1/cast-swap`), and then declares
   * `castSwap.videoRemakeRoutes`.
   */
  readonly videoRemake?: boolean
  /**
   * A plugin's engine child can stay HELD after it completes. A child it makes
   * with `tk.http.workerRequest({ method: "POST", url: "/v1/generate-video",
   * parentJobId, payload: { ..., deferSettlement: true } })` completes as usual
   * (status, output, `credits_actual` showing what it will cost) but its credit
   * reservation is neither committed nor refunded: the answer then carries
   * `settlementDeferred: true` (absent → not deferred, settled as before; a
   * replay of the same idempotency key answers the stored job's). The
   * plugin then calls `tk.jobs.settleDeferredChild(childJobId)` (charged exactly
   * as its worker would have charged it) or `tk.jobs.releaseDeferredChild(
   * childJobId, reason)` (refunded, recorded as released, `credits_actual` 0).
   * Both answer a `PluginDeferredSettleOutcome`, are idempotent, act only on
   * the running job's own children, and never undo the other; a release asked
   * before the child completed answers `"scheduled"` and is carried out at its
   * completion. A child left held is resolved by the host some minutes after
   * its parent ends — a completed run keeps ONE take charged: if one is
   * settled every other held take is released, else the latest is settled and
   * the rest released; a run that delivers several takes names them in its
   * completion under the server-only `__deliveredTakes` (a string array of
   * child job ids), and then exactly the held takes it names are charged and
   * every other one released; a failed or cancelled run's are released — and released
   * when its parent runs implausibly long (12 h) or is deleted. A failed deferred child
   * is refunded as before. Not honoured for a voiced video or outside Cloud.
   * False (or absent): an older host, whose route ignores the field and
   * settles the child when it completes.
   */
  readonly deferredChildSettlement?: boolean
  /**
   * `/v1/video-upscale` takes `deferSettlement: true` from a plugin's own
   * child as `/v1/generate-video` does (providers "topaz" and "topaz-rhea"
   * only; answered `settlementDeferred: true` when held), and settles or
   * releases it through the same `tk.jobs.settleDeferredChild` /
   * `releaseDeferredChild`. Such a child is a step whose file the run may or
   * may not deliver (Video Remake's upscale), so a child its parent left held
   * is decided by the parent's completion, never pooled with the run's engine
   * takes: charged when the parent COMPLETED and its `output_data` lists the
   * child's id under the server-only `__deliveredHeldChildren` (a string
   * array, `[]` when it delivered none); released when the list leaves it out,
   * or the parent failed, was cancelled, was deleted or ran 12 h (a parent
   * parked for review is waited on however long it takes). A completion
   * with no list at all is charged (the safe side), with an [ALERT]. Every
   * other `/v1/video-upscale` request is settled when it completes, as before.
   * False (or absent): an older host, whose route ignores the field.
   */
  readonly deferredUpscaleSettlement?: boolean
  /**
   * `tk.llm.completeStructured` takes `imageUrls` (at most 5 https links on
   * this deployment's own media host): each is sent to the model as an image
   * beside the prompt, on the
   * direct lane (never the proxied one, which can lose an image silently).
   * Unmetered like the rest of that call. False (or absent): an older host,
   * which sends the prompt alone.
   */
  readonly llmStructuredImages?: boolean
  /**
   * `tk.ffmpeg.downloadFile` takes `opts` (`PluginDownloadFileOptions`): a
   * `timeoutMs` hard total and an abort `signal`. False (or absent): an older
   * host, which ignores them and runs the download under its defaults.
   */
  readonly downloadFileBounds?: boolean
  /**
   * `tk.storage.uploadFileToR2` takes `{ uncounted: true }`
   * (`PluginUploadFileOptions`): the file is never charged to the owner's
   * storage and no delete gives it back. False (or absent): an older host,
   * which ignores the option and charges the user id it is given, as before —
   * a plugin then uploads as it always did.
   */
  readonly uncountedUploads?: boolean
  /**
   * The host routes video runs per model and per service from its admin
   * setting (`video_route_policy`), and speaks the second version of
   * `PluginServices.alternateRoutes`: it fills `PluginAlternateRouteRequest`'s
   * `service` / `kind` / `draftRouteTaskRef`, calls `accepts` at admission
   * (before credits are held) with the request as it is known there, holds a
   * routed run's credits from `quote()` and settles them from the task's
   * billed cost (`prices()` feeds listings), never falls back to the default
   * route for a run the setting routed, and reads `capable` / `account` /
   * `spend`. False
   * (or absent): an older host, which consults `accepts` only from the
   * image-to-video and text-to-video lanes, with today's same-price fallback.
   */
  readonly alternateRouteV2?: boolean
  /**
   * The host offers image jobs to `PluginServices.alternateRoutes`' image
   * members (`acceptsImage`, `quoteImage`, `startImage`, `pollImage`,
   * `platformRouteImage`, `platformSettledImage`): a route-priced decision at
   * admission, a platform-priced one after the hold, one send hook before
   * the default provider's image send, and a recovery for a routed image
   * task. False (or absent): an older host, which never calls them.
   */
  readonly alternateImageRoute?: boolean
  /**
   * The host reads `PluginServices.alternateRoutes.routeChoices`: a value it
   * names in `cannotServe` is hidden on every surface, and a request that still
   * makes one is refused before anything is held; for a model it answers
   * `exclusive: false`, a routed request the route declines runs on the default
   * provider at the default price. False (or
   * absent): an older host, which never asks, offers every choice and leaves
   * such a request to `accepts` / `platformRoute`.
   */
  readonly routeChoices?: boolean
  /**
   * The host reads a `PluginPlatformRouteWatchAnswer` (`{ default: true,
   * watch: { key } }`) from `platformRoute` / `platformRouteImage`: the run
   * stays on the default provider, and the host reports how it ended —
   * `alternateRoutes.platformRunFailed` for a failure of the provider's own,
   * and `deliveredBy: "default"` + `watchKey` on the settled report when it
   * delivered. Every settled report it sends carries `deliveredBy`, and a
   * route-decided video job the route did not deliver says "default" (an
   * image job the route did not deliver is still not reported). False (or
   * absent): an older host, which reads that answer as null and never
   * reports a default run.
   */
  readonly platformRunReports?: boolean
  /** `tk.adminVideoRoute`: a plugin's admin screen may read and change the per-model routing choices. */
  readonly adminVideoRoute?: boolean
  /**
   * The host decides per environment whether the alternate route takes a
   * switchable task type of a model (an `edit` of a HappyWan model): its
   * settings row `video_route_task_types` lists, per model and task type, the
   * environments where it does (lib/video-route-task-types.ts). It states only
   * that this host has the switch: with no row, or this environment not
   * listed, every such run stays on the default supplier. A router treats
   * such a task type as routable only where this is true. False (or absent):
   * an older host, which never sends one down the route.
   */
  readonly videoRouteTaskTypes?: boolean
  /**
   * The host reads a routed 4K finish of a Seedance 2.5 draft for its whole
   * render (decided 2026-12-22): such a run is read for one window counted
   * from the start of its render (`lib/route-finish-budget.ts`), its job
   * declares a budget long enough for it (`lib/job-budget.ts`), and its 10-bit
   * file is stored as an original beside a preview. A router takes a draft's
   * 4K finish only where this is true. False (or absent): an older host,
   * which reads a routed run for 20 minutes an attempt and cannot recover an
   * upscale its worker stopped reading, so a long 4K finish would be paid
   * and never delivered.
   */
  readonly readsRouted4kFinishToEnd?: boolean
  /**
   * `tk.adminPricing` exists where credits exist (`PluginAdminPricingToolkit`):
   * the price list, its markups and the offers on sale, read and saved as the
   * admin's pricing pages do. False (or absent): an older host, with no such
   * member.
   */
  readonly adminPricing?: boolean
  /**
   * `tk.operatorAlerts` exists (`PluginOperatorAlertsToolkit`): a plugin files
   * an internal alert in the list an admin sees, deduplicated by its key as
   * the host's own are. False (or absent): an older host, with no such member;
   * a plugin then logs what it would have filed.
   */
  readonly operatorAlerts?: boolean
  /**
   * `tk.foundersSlack` exists (`PluginFoundersSlackToolkit`): a plugin posts a
   * message to the founders' Slack channel through the host's own webhook,
   * deduplicated by key and rate-limited. False (or absent): an older host,
   * with no such member.
   */
  readonly foundersSlack?: boolean
  /**
   * `tk.providers.defaultFor` exists: the provider of the platform's own chain
   * that runs a model, with its name. False (or absent): an older host, with
   * no such member.
   */
  readonly providerDefaults?: boolean
  /**
   * `tk.providers.balance` exists where credits exist: the default provider's
   * balance as last read. False (or absent): an older host, with no such
   * member.
   */
  readonly providerBalance?: boolean
  /**
   * `tk.adminPricing.sheet` exists where credits exist: the admin price sheet,
   * from the function its admin route answers with. False (or absent): an
   * older host, with no such member.
   */
  readonly adminPriceSheet?: boolean
  /**
   * The host asks `PluginServices.priceSheet` for the words beside each price
   * of its price sheet. False (or absent): an older host, which never asks.
   */
  readonly adminPriceSheetBeside?: boolean
  /**
   * The host holds and settles a plugin's routed multi-segment run end to end
   * (`PluginRoutedRunPricing`, `http.reserveRoutedRun`, `jobs.settleRoutedRun`,
   * `routeSegmentKey`): a plugin routes a run only when this is true.
   */
  readonly routedRuns?: boolean
  /**
   * The host honours `jobs.throwIfJobCancelled({ finishStartedVideo: true })`:
   * a stop requested while a video send is under way lets that send finish
   * (it is delivered and charged) and starts nothing after it. Absent: an
   * older host, where a stop cancels as it always did; a plugin must not
   * pass the option's behaviour off as available there.
   */
  readonly proStopFinishesSegment?: boolean
  /**
   * The host accepts a completion delivered without the normal assembly:
   * `output_data.deliveryMode` `"simple_cuts"` or `"separate_clips"`, with
   * `unassembledClips` and `deliveryWarnings`, and retries the assembly in
   * the background, through `services.videoAssemblyRecovery`, at no charge. Absent: an older host; a plugin completes a
   * run only with its assembled video there.
   */
  readonly proDeliveryFallback?: boolean
  /**
   * Video Remake's Quality choice (2026-11-27, lib/video-remake-quality.ts): this host knows
   * `quality: "full" | "economy"` on a Video Remake run and its estimate — its first-Remake offer reads it
   * (a Full run above 480p is not covered) — and reads the estimate's `quality` / `qualityOffered` /
   * `engineResolution` and the completion's `quality` and before-upscale fields. The engine honours the
   * choice only where this is true; on an older host it reads the older "draft" alone and refuses the two
   * values, and makes every request exactly as before the choice.
   */
  readonly castSwapQuality?: boolean
  /**
   * The admin site draws a table's input cells (`PanelCell` of kind "input"),
   * keeps a row by its `key` and a block by its `id`, and sends every change
   * on its own before any other request, with `changedAll` (the one field it
   * carries; see the `route` of `PluginAdminPanel`). False (or absent): an older
   * admin site shows an input cell's `text`; a plugin then keeps its earlier
   * screen (a row's text and an Edit button).
   */
  readonly panelInputCells?: boolean
  /** The admin site draws a `sticky` table in its own scrolling frame with its header row in sight. False (or absent): the whole table, its header scrolling away. */
  readonly panelStickyTables?: boolean
  /**
   * The admin site draws a `detail-cards` block: cards side by side (one under
   * another on a narrow screen), each with a title, a toned status and a list
   * of label and value. False (or absent): an older admin site skips the block.
   */
  readonly panelDetailCards?: boolean
  /**
   * The admin site draws a `sentence` block: one line of words (bold or
   * toned), fields, buttons and chips, framed or not, its parts spread or not.
   * False (or absent): an older admin site skips the block.
   */
  readonly panelSentences?: boolean
  /**
   * The admin site draws a `jumps` block: links that bring a block of the view
   * (by its `id`) into sight and move the focus to it. False (or absent): an
   * older admin site skips the block.
   */
  readonly panelJumps?: boolean
  /**
   * The admin site draws a `choice` field: a group of buttons, one of them
   * chosen (pressed, and drawn bold and filled). False (or absent): an older
   * admin site skips the field.
   */
  readonly panelChoices?: boolean
  /**
   * The admin site honours a field's `labelHidden` (select, number, text,
   * choice and radio): its label is read by a screen reader and not shown.
   * False (or absent): an older admin site shows the label.
   */
  readonly panelHiddenLabels?: boolean
  /**
   * The admin site sends a picked file's name under its file field's
   * `nameField`, beside its text. False (or absent): an older admin site sends
   * the text alone.
   */
  readonly panelFileNames?: boolean
  /** The admin site draws a view's `back` link above its title and honours its `hideLanguage`. False (or absent): neither. */
  readonly panelInnerScreens?: boolean
  /** The admin site draws a `heading` block. False (or absent): an older admin site skips it. */
  readonly panelHeadings?: boolean
  /** The admin site draws a text cell's `chip` and `chipUnder`. False (or absent): the text alone. */
  readonly panelCellChips?: boolean
  /** The admin site draws a text cell's `aside` beside its text. False (or absent): not shown. */
  readonly panelCellAsides?: boolean
  /** The admin site frames a text cell that is `selected`. False (or absent): not framed. */
  readonly panelSelectedCells?: boolean
  /** The admin site draws a row's `open.style` and a button's "link" style. False (or absent): as before. */
  readonly panelRowActionStyles?: boolean
  /** The admin site draws a radio option's `chip`. False (or absent): not shown. */
  readonly panelOptionChips?: boolean
  /** The admin site frames a `selected` detail card and draws an item's `strong`. False (or absent): neither. */
  readonly panelSelectedCards?: boolean
  /** The admin site honours a table's `captionHidden`. False (or absent): the caption is shown. */
  readonly panelHiddenCaptions?: boolean
  /** The admin site draws a checkbox that is `boxed`. False (or absent): a plain checkbox and its note beside it. */
  readonly panelBoxedCheckboxes?: boolean
  /** The admin site draws a text field that is `wide`. False (or absent): at its usual width. */
  readonly panelWideFields?: boolean
  /** The admin site keeps a `sentence` part's `group` together when the line breaks. False (or absent): the group is skipped. */
  readonly panelLineGroups?: boolean
  /** The admin site draws a `sentence` whose `flow` is "text" as running text. False (or absent): its parts side by side. */
  readonly panelTextFlow?: boolean
  /** The admin site puts a `sentence` part that is `end` at the line's end. False (or absent): in its place. */
  readonly panelLineEnds?: boolean
  /** The admin site honours a line's words' `width: "label"` and a select or text field's `width`. False (or absent): their own widths. */
  readonly panelWidthHints?: boolean
  /** The admin site draws a file field inside a `sentence`. False (or absent): the part shows nothing. */
  readonly panelLineFiles?: boolean
  /** The admin site never breaks a chip across lines. False (or absent): a long chip may wrap. */
  readonly panelChipsWhole?: boolean
  /** The admin site honours a table's `columnWidths`, the table scrolling sideways. False (or absent): columns share the width. */
  readonly panelColumnWidths?: boolean
  /** The admin site draws a `box` in its `frame` ("grey" or "card"). False (or absent): the box's own look. */
  readonly panelBoxFrames?: boolean
  /** The admin site draws an input cell's `subLines` under its `sub`. False (or absent): not shown. */
  readonly panelCellSubLines?: boolean
  /** The admin site draws a `sentence` part's `link`. False (or absent): the part shows nothing. */
  readonly panelLineLinks?: boolean
  /** The admin site draws a `columns` block. False (or absent): an older admin site skips the block. */
  readonly panelColumns?: boolean
  /**
   * The admin site draws a view's `dialog` as a window over the page (`PanelDialog`). False (or absent): an older
   * admin site ignores `dialog`, so a plugin then draws the same blocks in the page itself (below what opened them).
   */
  readonly panelDialogs?: boolean
  /** The admin site draws an outlined button's `tone`. False (or absent): the button untoned. */
  readonly panelButtonTones?: boolean
  /** The admin site honours a number field's `width`. False (or absent): its own width. */
  readonly panelNumberWidths?: boolean
  /** The admin site draws a toned box whose `frame` is "stripe" with a stripe along its start side. False (or absent): the tone's own look. */
  readonly panelStripeBoxes?: boolean
  /** The admin site draws a table whose `frame` is "none" with no frame of its own. False (or absent): framed. */
  readonly panelTableFrames?: boolean
  /** The admin site draws a `detail-cards` block that is `compact` small. False (or absent): at the usual size. */
  readonly panelCompactCards?: boolean
}

/**
 * A Cast Swap `faceMasking` setting, as the host validates it
 * (`faceMaskingSchema` in `lib/cast-swap-face-masking.ts`; a structural
 * mirror, pinned to it by a type test). Keys left out take the engine's
 * defaults.
 */
export interface PluginFaceMasking {
  mode: "off" | "always" | "auto"
  /** A trend's clip preparation; a direct run's setting is always faces (absent or `"faces"`). */
  source?: "faces" | "full-depth" | "keep-people"
  /**
   * Full depth only: where the run's scene comes from — `"description"` (the
   * default: the engine describes the clip per run into the `scene` prompt
   * part), `"original"` (the original clip as a second video; clips up to
   * 27.9 s; a trend publishes with up to 27.5 s) or `"none"` (depth only). A trend run sends it resolved.
   *   `"description-and-original"` (both: the description in words and the
   *   original as the second video, with the original's clip limit) only to an
   *   engine whose `castSwap.fullDepthScenes` lists it.
   */
  scene?: "description" | "original" | "none" | "description-and-original"
  target?: "face" | "head" | "body"
  /**
   * Faces hidden's fill: `"blur"` (the default), `"depth"`, or `"none"` (the
   * Video Remake Precise setting's alone, with `faceMesh: true`): the faces found
   * the same way but kept as filmed, only the face mesh drawn on them, on the
   * original clip. Answered by `tk.settings` only to an engine that declares
   * `supports.castSwap.maskFillNone` (and draws the face mesh); any other
   * engine is answered that whole entry as `{ mode: "off" }`. Or `"solid"`
   * (the Precise setting's alone too): the faces covered with one flat mid
   * grey. Answered only to an engine whose `supports.castSwap.maskFills`
   * lists it; any other is answered the entry without `fill` (its default
   * blur still covers the faces).
   */
  fill?: "blur" | "depth" | "none" | "solid"
  minFaceHeightPct?: number
  maxFaceHeightPct?: number
  zone?: { leftPct?: number; rightPct?: number; topPct?: number; bottomPct?: number } | null
  /**
   * The blur's sigma as a % of the frame's width: 0.1–5 in a trend's and the
   * Motion setting, 0.1–20 in the Precise setting. Answered no higher than
   * the engine's `supports.castSwap.blurStrengthPctMax` (5 when absent).
   */
  blurStrengthPct?: number
  threshold?: number
  /**
   * The face mesh: thin face lines drawn on the masked heads (faces hidden) or
   * on every face of the depth clip (full depth); never with keep people.
   * Sent (and answered by `tk.settings`) only as `true`, and only to an
   * engine that declares `supports.castSwap.faceMesh`.
   */
  faceMesh?: boolean
  /**
   * The depth map's colormap wherever the setting draws depth: full depth,
   * keep people, or a faces-hidden depth fill. Absent = the source's default,
   * exactly as before the choice existed (grayscale for full depth and keep
   * people, turbo for a depth fill). Sent (and answered by `tk.settings`) only
   * when it differs from that default, never under role outlines (which draw
   * a depth fill gray), and only to an engine that lists the map in
   * `supports.castSwap.depthColormaps`.
   */
  depthColormap?: "grayscale" | "turbo" | "inferno" | "magma" | "viridis"
  /**
   * The depth model's size wherever the setting draws depth: full depth, keep
   * people, or a faces-hidden depth fill (role outlines or not; never the fill
   * `"none"`, which draws no depth). Absent = `"large"`, exactly as before the
   * choice existed. Sent (and answered by `tk.settings`) only when it is not
   * `"large"`, and only to an engine that lists the size in
   * `supports.castSwap.depthModelSizes`.
   */
  depthModelSize?: "small" | "base" | "large"
  /**
   * Full depth's, or a faces hidden depth fill's: the depth map blurred
   * before anything is drawn on it, the blur's sigma at 1080 px tall (whole
   * steps, 0–40; 0 = off). Answered by `tk.settings` only when above 0 where
   * depth is drawn, and only to an engine that declares
   * `supports.castSwap.depthBlur` (full depth) or
   * `supports.castSwap.depthFillBlur` (a depth fill).
   */
  depthBlur?: number
  /**
   * What the face mesh draws: `"full"` (left out), `"features"` (the eye and
   * lip outlines only) or `"mouth"` (the lip outline only). Answered by
   * `tk.settings` only when the face mesh is on and it is not `"full"`, and
   * only to an engine that lists it in `supports.castSwap.faceMeshParts`.
   */
  faceMeshParts?: "full" | "features" | "mouth"
  /**
   * What the face mesh draws, layer by layer (the Video Remake Motion
   * setting's alone), in place of `faceMeshParts` (`capabilities.videoFaceMeshLayers`'s
   * layers, only those on). Answered by `tk.settings` only when the face mesh
   * is on and the set is not one a `faceMeshParts` value names (that one is
   * answered as the value), and only to an engine that declares
   * `supports.castSwap.faceMeshLayers`.
   */
  faceMeshLayers?: { readonly wireframe?: boolean; readonly eyes?: boolean; readonly lips?: boolean; readonly contours?: boolean; readonly irises?: boolean; readonly bold?: boolean }
  /**
   * Full depth's face mesh (the Video Remake Motion setting's, and a
   * trend's make): the smallest face it draws lines on, the face box's height
   * as a % of the frame's (0–100; 0 = no minimum); left out = the engine's
   * default. Never on a Faces hidden setting. Answered by `tk.settings` (and
   * sent on a trend's make and run) only with full depth and the face mesh
   * on, and only to an engine that declares
   * `supports.castSwap.faceMeshMinFaceHeightPct`.
   */
  faceMeshMinFaceHeightPct?: number
  /**
   * The face grow (the Video Remake Precise setting's alone): with target
   * `"face"` and a blur or depth fill, the face mask widened by this % of each
   * face's height (1–40) before it is filled (`capabilities.maskCompositeFaceGrow`).
   * Answered by `tk.settings` only where it grows, and only to an engine that
   * declares `supports.castSwap.faceGrow`.
   */
  growPct?: number
  /**
   * The mask step's model (the Video Remake Precise setting's alone): which of
   * the platform's Video Mask models the engine's direct runs find the faces
   * with (`VIDEO_MASK_PROVIDERS`). Answered by `tk.settings` only when it is
   * not the default, and only to an engine that lists it in
   * `supports.castSwap.maskModels`; absent = the default model.
   */
  maskModel?: "sam-3.1" | "sam-3"
  /**
   * The mask step's model chosen by the run (the Video Remake Precise
   * setting's alone, never beside `maskModel`): a direct run with fewer person
   * roles than this count masks with SAM 3, one with at least that many with
   * the default. Answered by `tk.settings` only to an engine that declares
   * `supports.castSwap.maskModelAuto` (and lists SAM 3 in `maskModels`);
   * absent = no conditional mode.
   */
  maskModelAutoMinRoles?: number
  /**
   * How a covered head is covered (the Video Remake Precise setting's alone;
   * target "head", a blur or solid fill): `"wide"` = for a person whose hair
   * comes from their photo, a plain rounded shape sized from the face in
   * place of the head's own outline (`capabilities.maskCompositeHeadCover`).
   * Answered by `tk.settings` only to an engine that declares `"wide"` in
   * `supports.castSwap.headCovers`; absent = the head as the mask found it.
   */
  headCover?: "wide"
}

/**
 * Video Remake's face masking per engine, keyed by the PUBLIC engine ids
 * (`"nodaro-prism"` = Seedance 2.5, `"nodaro-pulse"` = Kling 4,
 * `"nodaro-wave"`, which never had another id). An engine left out masks
 * nothing.
 *
 * TRANSITION SHIM (the engine renames): every entry is answered under its
 * current key and each of its earlier ones (`"motion-prism"` and
 * `"motion-pro"` beside `"nodaro-prism"`, `"motion-pulse"` and
 * `"motion-lite"` beside `"nodaro-pulse"`, the same value), because a plugin
 * from before a rename looks only for the keys it knew. Drop the earlier keys
 * once every environment pins a plugin that reads the current ones.
 */
export type PluginNodaroMotionMasking = Partial<
  Record<"nodaro-prism" | "nodaro-pulse" | "nodaro-wave" | "motion-prism" | "motion-pulse" | "motion-pro" | "motion-lite", PluginFaceMasking>
>

/** A Cast Swap prompt part's id (`@nodaro/render-rules` `CAST_SWAP_PROMPT_PART_IDS`; a mirror, pinned by a type test). */
export type PluginPromptPartId =
  | "opener"
  | "motionLock"
  | "shotLock"
  | "artStyle"
  | "artStyleMandatory"
  | "original"
  | "scene"
  | "quality"
  | "keep"
  | "audio"
  | "sound"
  | "face"
  | "depthGuard"
  | "faceMesh"
  | "faceMeshFillNone"
  | "roleOutlines"
  | "person"
  | "pet"
  | "product"
  | "location"
  | "pictureRoles"
  | "avoid"
  | "referenceOnly"
  | "restate"
  | "postHeader"

/**
 * Video Remake's prompt part overrides per engine and style, keyed by the
 * PUBLIC engine ids, each style's entry the override text per part
 * (1–2000 characters; `"-"` removes the part). An engine or style left out
 * uses the engine's defaults.
 *
 * TRANSITION SHIM (as `PluginNodaroMotionMasking`): every entry is answered
 * under its current key and each of its earlier ones, the same value.
 */
export type NodaroMotionPromptParts = {
  readonly [publicEngineId: string]: {
    readonly precise?: Partial<Record<PluginPromptPartId, string>>
    readonly motion?: Partial<Record<PluginPromptPartId, string>>
    /** A style-only run's own parts on the "original" path (`castSwap.styleOnly`); never the depth path's `motion` set, nor read by it. */
    readonly styleOnly?: Partial<Record<PluginPromptPartId, string>>
    /** A 3D previz clip's own parts (`castSwap.previz`, a run with `clipKind: "previz"`); never the `motion` set, nor read by it. */
    readonly previz?: Partial<Record<PluginPromptPartId, string>>
  }
}

/**
 * A direct Motion run's setting for one Video Remake engine: its masking (a
 * face mask, or full depth with its `scene`; never keep people) and its prompt
 * style. `masking` left out = the engine's Precise masking
 * (`nodaroMotionMasking`); `promptStyle` left out = `"flexible"`.
 */
export interface NodaroMotionMotionEntry {
  readonly masking?: PluginFaceMasking & { readonly source?: "faces" | "full-depth" }
  readonly promptStyle?: "precise" | "flexible"
}

/**
 * Video Remake's Motion setting per engine, keyed by the PUBLIC engine ids.
 * An engine left out runs Motion on its Precise masking with the Flexible
 * prompt. TRANSITION SHIM (as `PluginNodaroMotionMasking`): every entry is
 * answered under BOTH its current key and its earlier one.
 */
export type NodaroMotionMotion = {
  readonly [publicEngineId: string]: NodaroMotionMotionEntry
}

/**
 * Deployment-wide settings a plugin feature reads (host → plugin), each a
 * short in-process cached read of an `app_settings` row (read again within
 * about a second of a save on any process, 60 s at most; at once after this
 * process's own admin write). Grows one optional member at a time.
 */
export interface PluginSettingsToolkit {
  /**
   * The admin's face masking per Video Remake engine, for direct runs (a
   * trend run keeps its own trend's setting): each entry validated by the host
   * (an invalid one is dropped and logged), or null when it was never saved
   * (then no engine masks). Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read: a failed read is never
   * "never saved".
   */
  nodaroMotionMasking?(): Promise<PluginNodaroMotionMasking | null>
  /**
   * The admin's prompt part overrides per Video Remake engine and style, for
   * direct runs (a trend run sends its own trend's): each engine's entry
   * validated by the host (an invalid one is dropped and logged), or null
   * when it was never saved (then every run uses the defaults). Returns a copy
   * the plugin may change freely. REJECTS when the settings could not be
   * read. Advertised as `capabilities.nodaroMotionPromptParts`.
   */
  nodaroMotionPromptParts?(): Promise<NodaroMotionPromptParts | null>
  /**
   * The admin's Motion setting per Video Remake engine, for direct runs with
   * `style: "motion"`: each engine's entry validated by the host (an invalid
   * one is dropped and logged), or null when it was never saved. Returns a
   * copy the plugin may change freely. REJECTS when the settings could not
   * be read. Advertised as `capabilities.nodaroMotionMotion`.
   */
  nodaroMotionMotion?(): Promise<NodaroMotionMotion | null>
  /**
   * The admin's preparation steps per Video Remake engine, for direct runs
   * (a trend run carries its own trend's `steps`): each engine's entry
   * validated by the host (an invalid or empty one is dropped and logged),
   * answered under its current AND its earlier key, or null when it was never
   * saved or when this host's engine does not declare `castSwap.steps` (then
   * every run is today's). Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read. Advertised as
   * `capabilities.nodaroMotionSteps`.
   */
  nodaroMotionSteps?(): Promise<PluginNodaroMotionSteps | null>
  /**
   * The admin's Style choice per Video Remake engine, for direct runs and
   * their quotes (a trend run keeps its own trend's style): only the engines
   * whose style is forced, each answered under its current AND its earlier
   * key, or null when it was never saved or nothing is forced (then the
   * request's `style` decides, as before). An engine forced to `"flex"`
   * (`style: "motion"`) runs Flex whatever the request's `style` says; one
   * forced to `"precise"` runs Precise, except that the engine (from plugin
   * 0.456.0) makes a request that asks for Flex a Flex run (clients hide their
   * Style control either way).
   * Returns a copy the plugin may change freely. REJECTS when the settings
   * could not be read. Advertised as `capabilities.nodaroMotionStyle`.
   */
  nodaroMotionStyle?(): Promise<PluginNodaroMotionStyle | null>
  /**
   * The admin's Flex prompt wording per Video Remake engine, for direct runs
   * (a trend run sends its own trend's `promptWording`): only the engines on
   * the new wording, each answered under its current AND its earlier key, or
   * null when it was never saved or every engine is current (then every Flex
   * prompt is worded as today). Read only by the Flexible prompt: a Precise
   * one ignores it. Returns a copy the plugin may change freely. REJECTS
   * when the settings could not be read. Advertised as
   * `capabilities.nodaroMotionPromptWording`.
   */
  nodaroMotionPromptWording?(): Promise<PluginNodaroMotionPromptWording | null>
  /**
   * The admin's style-only setting per Video Remake engine, for DIRECT
   * style-only runs (a Prism Flex run with an art style and nothing to swap):
   * only the engines that differ from the defaults (the original path, the
   * engine prompt on the template), each answered under its current AND its
   * earlier key, or null when it was never saved, nothing differs, or this
   * host's engine does not declare `castSwap.styleOnly`. Unset keys are
   * omitted, never null. Returns a copy the plugin may change freely. REJECTS
   * when the settings could not be read. Advertised as
   * `capabilities.nodaroMotionStyleOnly`.
   */
  nodaroMotionStyleOnly?(): Promise<PluginNodaroMotionStyleOnly | null>
  /**
   * The admin's setting per Video Remake engine for a DIRECT Precise run with
   * an art style (its opener, and its own "Style the role pictures"): only the
   * engines with something saved (an opener "edit", a style-refs step), each answered under its current AND its earlier key, or null
   * when it was never saved, nothing differs, or this host's engine does not
   * declare `castSwap.preciseArtStyle`. Returns a copy the plugin may change
   * freely. REJECTS when the settings could not be read. Advertised as
   * `capabilities.nodaroMotionPreciseArtStyle`.
   */
  nodaroMotionPreciseArtStyle?(): Promise<PluginNodaroMotionPreciseArtStyle | null>
  /**
   * The admin's no-person setting per Video Remake engine, for a DIRECT
   * Precise run with no pictured person: only the engines switched off, each
   * answered under its current AND its earlier key, or null when it was never
   * saved, nothing is switched off, or this host's engine does not declare
   * `castSwap.noPersonSourceClip`. Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read. Advertised as
   * `capabilities.nodaroMotionNoPerson`.
   */
  nodaroMotionNoPerson?(): Promise<PluginNodaroMotionNoPerson | null>
  /**
   * The admin's Precise art-style route: `routing` "off" when an admin switched
   * it off, the accounts' emails that skip it (`bypassEmails`, trimmed and
   * lowercased). Null when it was never saved, nothing differs from the defaults
   * (routing on, nobody bypassed), or this host's engine does not declare
   * `castSwap.preciseStyleRoute`. Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read. Advertised as
   * `capabilities.nodaroMotionPreciseStyleRoute`.
   */
  nodaroMotionPreciseStyleRoute?(): Promise<PluginNodaroMotionPreciseStyleRoute | null>
  /**
   * The admin's Precise upscale, EFFECTIVE: each output resolution's choice
   * ("off", or the Topaz target: 480p and 720p "720p" | "1080p" | "4k", 1080p
   * "1080p" | "4k"), a resolution never saved at its default (480p and 720p
   * "1080p", 1080p "4k"); every resolution "off" while this deployment does
   * not run Topaz (its model withheld or switched off), and `flash`, Nodaro Prism Flash's 480p and 720p rows (each "1080p"
   * by default). Null only when this host's engine does not declare
   * `castSwap.preciseUpscale`. Returns a fresh object. REJECTS when the
   * settings could not be read. Advertised as
   * `capabilities.nodaroMotionPreciseUpscale`.
   */
  nodaroMotionPreciseUpscale?(): Promise<PluginNodaroMotionPreciseUpscale | null>
  /**
   * Video Remake's custom style (`direction.customStyle`, the style in the
   * person's own words), for the whole deployment:
   * - `enabled`: whether this deployment offers it, ALREADY RESOLVED by the
   *   host: the admin's saved choice, else the deployment's default (on for
   *   Nodaro's own, off under a white-label surface profile). Only `true`
   *   offers it; a plugin cannot tell the deployments apart itself.
   * - `medium` / `describe`: the admin's own instructions and model for the two
   *   LLM steps (`{ instructions?, model? }` each; absent: the engine's
   *   defaults).
   * Always an object while this host's engine declares `castSwap.customStyle`
   * (never saved answers `{ enabled }` alone); null to an engine that does not
   * declare it (it never asks). Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read (a plugin reads that as not
   * offered). Advertised as `capabilities.nodaroMotionCustomStyle`.
   */
  nodaroMotionCustomStyle?(): Promise<PluginNodaroMotionCustomStyle | null>
  /**
   * Video Remake's roles planned from the prompt
   * (`POST /v1/video-remake/plan-roles`), for the whole deployment:
   * - `enabled`: whether this deployment offers it, ALREADY RESOLVED by the
   *   host: the admin's saved choice, else the deployment's default (on for
   *   Nodaro's own, off under a white-label surface profile). Only `true`
   *   offers it; a plugin cannot tell the deployments apart itself.
   * - `plan`: the admin's own instructions and model for the one LLM step
   *   (`{ instructions?, model?, review? }`; absent: the engine's defaults).
   *   `review` ("targeted" | "full"): how the engine checks a plan after it
   *   is answered; sent only to an engine that declares
   *   `castSwap.planRolesReview`.
   * Always an object while this host's engine declares `castSwap.planRoles`
   * (never saved answers `{ enabled }` alone); null to an engine that does not
   * declare it (it never asks). Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read (a plugin reads that as not
   * offered). Advertised as `capabilities.nodaroMotionPlanRoles`.
   */
  nodaroMotionPlanRoles?(): Promise<PluginNodaroMotionPlanRoles | null>
  /**
   * Video Remake's 3D previz clips (`clipKind: "previz"` on the run and the
   * estimate), for the whole deployment:
   * - `enabled`: whether this deployment accepts such a run, ALREADY RESOLVED
   *   by the host: the admin's saved choice, else the deployment's default
   *   (on for Nodaro's own, off under a white-label surface profile). Only
   *   `true` accepts one; a plugin cannot tell the deployments apart itself.
   * Always an object while this host's engine declares `castSwap.previz`
   * (never saved answers `{ enabled }` too); null to an engine that does not
   * declare it (it never asks). Returns a copy the plugin may change freely.
   * REJECTS when the settings could not be read (a plugin reads that as not
   * accepted). Advertised as `capabilities.nodaroMotionPreviz`.
   */
  nodaroMotionPreviz?(): Promise<PluginNodaroMotionPreviz | null>
  /**
   * The admin's shot lock per Video Remake engine, for direct runs: only the
   * engines that turn something on, each answered under its current AND its
   * earlier keys, or null when it was never saved or every engine is off
   * (then no prompt carries the line), and to an engine that does not
   * declare `castSwap.shotLock` (it never asks). An entry is `"on"` (a run
   * with no art style, and one with an art style that is not style-only) or,
   * only to an engine that declares `castSwap.shotLockRunTypes`, the entry by
   * run type with its per-style exceptions (lib/nodaro-motion-shot-lock.ts);
   * such an entry is left out for any other engine. There is no
   * deployment default: off until an admin turns it on. Returns a copy the
   * plugin may change freely. REJECTS when the settings could not be read.
   * Advertised as `capabilities.nodaroMotionShotLock`.
   */
  nodaroMotionShotLock?(): Promise<PluginNodaroMotionShotLock | null>
  /**
   * The admin's frame rate for the clip a Video Remake shot list is written
   * from: `{ fps }` when an admin chose a rate, an object with no `fps`
   * while the engine's own default decides, and `{ fps: 1 }` (the clip as it
   * was read before) on a deployment that cannot serve a call carrying a
   * rate. Null to an engine that does not declare `castSwap.shotListFps`
   * (it never asks). Returns a copy the plugin may change freely. REJECTS
   * when the settings could not be read (the engine then asks for its own
   * default). Advertised as `capabilities.nodaroMotionShotListFps`.
   */
  nodaroMotionShotListFps?(): Promise<PluginNodaroMotionShotListFps | null>
  /**
   * The admin's Offer Flash per Video Remake engine: each engine whose Flash
   * choice every user may pick ("on"), by its public id. Null when it was
   * never saved or every engine is off, and to an engine that does not
   * declare `castSwap.flashChoices` (it never asks). There is no deployment
   * default: off until an admin turns it on. Returns a copy the plugin may
   * change freely. REJECTS when the settings could not be read (the engine
   * then refuses the Flash choice). Advertised as
   * `capabilities.nodaroMotionFlashOffer`.
   */
  nodaroMotionFlashOffer?(): Promise<PluginNodaroMotionFlashOffer | null>
}

/** Video Remake's Offer Flash per engine, keyed by the PUBLIC engine ids: an engine listed is offered; one left out is not. */
export type PluginNodaroMotionFlashOffer = {
  readonly [publicEngineId: string]: "on"
}

/** Video Remake's 3D previz setting as a plugin is answered it: `enabled` resolved by the host. */
export type PluginNodaroMotionPreviz = {
  readonly enabled?: boolean
}

/**
 * Video Remake's shot lock per engine, keyed by the PUBLIC engine ids
 * (current and earlier): an engine listed turns something on; one left out is
 * off (`"off"` is never answered). `"on"`: a run with no art style and one
 * with an art style that is not style-only. By run type (only to an engine
 * that declares `castSwap.shotLockRunTypes`): a switch per run type, a switch
 * left out being off, and `styles`, the art styles (a catalog id, or
 * `"custom"`) whose own value wins over the run type's.
 */
export type PluginNodaroMotionShotLock = {
  readonly [publicEngineId: string]:
    | "off"
    | "on"
    | {
        readonly ordinary?: "off" | "on"
        readonly styleWithRoles?: "off" | "on"
        readonly styleAlone?: "off" | "on"
        readonly styles?: { readonly [style: string]: "off" | "on" }
      }
}

/** Video Remake's shot-list frame rate as a plugin is answered it: `fps` (frames a second) only when a rate is set. */
export type PluginNodaroMotionShotListFps = {
  readonly fps?: unknown
}

/** Video Remake's plan-roles setting as a plugin is answered it: `enabled` resolved by the host, the step as an admin set it. */
export type PluginNodaroMotionPlanRoles = {
  readonly enabled?: boolean
  /** The planning step: a custom-style step's fields, and its `review` mode (only to an engine that declares `castSwap.planRolesReview`). */
  readonly plan?: PluginNodaroMotionCustomStyleStep & { readonly review?: "targeted" | "full" }
}

/** One LLM step of Video Remake's custom style, as an admin set it; a field left out is the engine's default. */
export type PluginNodaroMotionCustomStyleStep = {
  readonly instructions?: string
  readonly model?: string
}

/** Video Remake's custom-style setting as a plugin is answered it: `enabled` resolved by the host. */
export type PluginNodaroMotionCustomStyle = {
  readonly enabled?: boolean
  readonly medium?: PluginNodaroMotionCustomStyleStep
  readonly describe?: PluginNodaroMotionCustomStyleStep
}

/**
 * Video Remake's no-person setting per engine, keyed by the PUBLIC engine ids
 * (current and earlier): an engine listed is switched off; one left out sends
 * the source clip on a Precise run with no pictured person. `sourceClip` is
 * only ever `false`.
 */
export type PluginNodaroMotionNoPerson = {
  readonly [publicEngineId: string]: {
    readonly sourceClip?: false
  }
}

/** Video Remake's Precise upscale, per output resolution: "off" or the Topaz target. Every resolution is present. */
export type PluginNodaroMotionPreciseUpscale = {
  readonly "480p": "off" | "720p" | "1080p" | "4k"
  readonly "720p": "off" | "720p" | "1080p" | "4k"
  readonly "1080p": "off" | "1080p" | "4k"
  /** Nodaro Prism Flash's rows (decided 2026-11-22; no 1080p), each "1080p" by default: a Nodaro Prism Flash Precise run takes these. */
  readonly flash: {
    readonly "480p": "off" | "720p" | "1080p" | "4k"
    readonly "720p": "off" | "720p" | "1080p" | "4k"
  }
}

/** Video Remake's upscale choice: per engine id (or Flash choice), each engine size's next size ("next" delivers it). */
export type PluginCastSwapUpscaleNext = Readonly<Record<string, Readonly<Partial<Record<"480p" | "720p" | "1080p", "720p" | "1080p" | "4k">>>>>

/** Video Remake's delivered sizes: per engine id (or Flash choice), smallest first, each made as the engine makes it or stepped up `from` an engine size. */
export type PluginCastSwapDeliveredResolutions = Readonly<
  Record<string, readonly { readonly size: "480p" | "720p" | "1080p" | "4k"; readonly from?: "480p" | "720p" | "1080p" }[]>
>

/** Video Remake's Precise art-style route. Absent `routing`: on; absent `bypassEmails`: nobody. */
export type PluginNodaroMotionPreciseStyleRoute = {
  readonly routing?: "on" | "off"
  readonly bypassEmails?: readonly string[]
  /** "precise": a run whose art style is photographic is not routed (the Precise run of routing "off"); absent ("flex" is never sent): routed as every style. */
  readonly photographicStyles?: "flex" | "precise"
  /**
   * Which path a run takes, art style by art style: a style's id to "precise" (not routed, the Precise run of routing
   * "off") or "precise-gray" (Precise, its sent clip in black and white); a style left out ("flex" is never sent): routed as every style.
   */
  readonly styleRoutes?: { readonly [styleId: string]: "precise" | "precise-gray" }
  /** A routed run's own depth blur, 0–40; absent: none (never the Motion masking's). */
  readonly routedDepthBlur?: number
  /** A routed run's shot list is told the colours from the video; absent: on. */
  readonly describeColours?: boolean
  /** A routed run's face mesh; absent: off (never the Flex masking's). */
  readonly faceMesh?: boolean
  /** What a routed run's mesh draws; absent: the Flex masking's. */
  readonly faceMeshParts?: "full" | "features" | "mouth" | "contours"
  /**
   * What a routed run's mesh draws, layer by layer, in place of `faceMeshParts` (never both; a set a parts value
   * names is answered as that value); absent: `faceMeshParts` decides.
   */
  readonly faceMeshLayers?: { readonly wireframe?: boolean; readonly eyes?: boolean; readonly lips?: boolean; readonly contours?: boolean; readonly irises?: boolean; readonly bold?: boolean }
  /** How a routed run's mesh line is worded; absent: "motion". */
  readonly faceMeshWording?: "motion" | "shape"
}

/**
 * Video Remake's setting for a Precise run with an art style per engine,
 * keyed by the PUBLIC engine ids (current and earlier): an engine listed
 * differs from the default; one left out opens with "restyle". Absent
 * `opener`: "restyle".
 */
export type PluginNodaroMotionPreciseArtStyle = {
  readonly [publicEngineId: string]: {
    readonly opener?: "edit" | "restyle"
    /** These runs' own "Style the role pictures" (the steps' shape); absent or Off: none. Never the steps' `styleRefs`. */
    readonly styleRefs?: { readonly mode: "on" | "off"; readonly send?: "styled-and-original" | "styled"; readonly prompt?: string }
  }
}

/**
 * Video Remake's style-only setting per engine, keyed by the PUBLIC engine
 * ids (current and earlier): an engine listed differs from the defaults; one
 * left out takes the original path with the template engine prompt. Absent
 * `path`: "original"; absent `enginePrompt`: the template.
 */
export type PluginNodaroMotionStyleOnly = {
  readonly [publicEngineId: string]: {
    readonly path?: "original" | "flex"
    readonly enginePrompt?: TextStepSetting
  }
}

/**
 * Video Remake's Flex prompt wording per engine, keyed by the PUBLIC engine
 * ids (current and earlier): an engine listed is on that wording; one left
 * out is on the current wording (`"current"` is never answered).
 */
export type PluginNodaroMotionPromptWording = {
  readonly [publicEngineId: string]: "current" | "new"
}

/**
 * Video Remake's Style choice per engine, keyed by the PUBLIC engine ids
 * (current and earlier): an engine listed is forced to that style; one left
 * out lets people choose. (`"user"`, people choose, is never answered.)
 */
export type PluginNodaroMotionStyle = {
  readonly [publicEngineId: string]: "precise" | "flex"
}

/**
 * Video Remake's preparation steps per engine, keyed by the PUBLIC engine
 * ids (current and earlier), each entry the engine's own `steps` shape
 * (lib/cast-swap-steps.ts `CastSwapSteps`, which mirrors it).
 */
export type PluginNodaroMotionSteps = {
  readonly [publicEngineId: string]: CastSwapSteps
}

/**
 * What a plugin's OWN handlers can do, declared to the host — direction
 * plugin → host. The other capability group, `PluginCapabilities`
 * (`tk.capabilities`), points the opposite way (host → plugin: what this
 * host's toolkit can do). The host reads a member's ABSENCE as "the
 * behaviour every plugin had before the member existed", never as "all", so a
 * newer host on an older plugin degrades cleanly. Grows one optional member at
 * a time (additive-only, no CONTRACT_VERSION bump); merged by the loader with
 * `Object.assign`, last write wins per member.
 */
export interface PluginSupports {
  /**
   * The `edit-plan` modes the plugin's handler plans for BEYOND the three
   * Phase-1 modes (`tighten`, `clips`, `chapters`), which are always planned;
   * listing those too is harmless. Absent ⇒ only the Phase-1 three. An older handler coerces a
   * mode it does not know to `tighten`, while the workflow run already reserved
   * that mode's price — so the video worker refuses (and refunds) a job in a
   * mode not listed here before the handler runs
   * (`lib/private-plugins/edit-plan-mode-gate.ts`).
   */
  readonly editPlanModes?: readonly string[]
  /**
   * The plugin's `POST /v1/edit-plan` route reserves PER STARTED MINUTE
   * (`edit-plan:<mode>:<tier>:<N>m`, N = ceil(probed seconds / 60), priced
   * flat + rate × N from one rate row and one flat row per mode × tier), and
   * its handler's money gate accepts those ids (decided 2026-10-07). The host
   * switches its own reserve (workflow runs), estimates and listing from the
   * 15/30/60/90/120/180-minute steps only when this is `true`, so the same
   * node costs the same from the Run button and from Execute-All. Absent ⇒
   * steps (`lib/private-plugins/edit-plan-per-minute.ts`).
   */
  readonly editPlanPerMinute?: boolean
  /**
   * The plugin's `POST /v1/speaker-frames` accepts a RELAYED job from a
   * connected self-host (P3.6; P3-15 (a), P3-23 (b), decided 2026-10-06): the
   * detection proxies the self-host built (`proxies: [{ sourceId, url, fps,
   * height, spanMap, cuts, frame }]`) in place of the originals, and the
   * `relayed: true` marker, on which the handler skips mouth-motion
   * attribution with a note. nodaro.ai answers it on
   * `GET /v1/speaker-frames/capabilities`, and a connected self-host relays
   * Speaker Frames only when it is `true`; otherwise it refuses with "not
   * available on a connected install yet". Absent ⇒ false.
   */
  readonly speakerFramesRelayedProxies?: boolean
  /**
   * What the plugin's Cast Swap engine can run, for Trends (spec D17). Each
   * environment records its plugin's declaration at boot
   * (`ee/lib/engine-environments.ts`, table `engine_environments`), and
   * publishing a trend checks every environment's engine against what the
   * trend uses, because staging and production share one database but pin
   * their own plugin builds.
   *
   * - `roleKinds`: the role kinds a run may cast.
   * - `fixedReferences`: a run accepts fixed reference images (a trend's own).
   * - `fullQuality`: a completed draft run can be re-rendered at full quality.
   * - `resolutions`: the output resolutions a run accepts.
   * - `trendRun`: a run accepts a trend's hidden inputs (`trendRun`).
   * - `faceMasking`: a run accepts `faceMasking` (masks the faces in the
   *   source clip before the video model). Additive-optional: absent ⇒ an
   *   engine that predates face masking, read as `false`.
   * - `trendPrePrompt`: a trend run accepts a trend's own `prePrompt` (kept
   *   hidden). Additive-optional: absent ⇒ an engine that predates it, read
   *   as `false`.
   * - `engines`: the video engines a run accepts as `engine`. Additive-optional:
   *   absent ⇒ an engine that predates the choice, read as `["seedance-2-5"]`
   *   (such an engine drops an `engine` it does not know and runs Seedance,
   *   so a run on any other engine is held back until it is declared here).
   *   Any vocabulary: Video Remake's public ids (`"nodaro-prism"`,
   *   `"nodaro-pulse"`, listed first by an engine that answers them), their
   *   earlier ids (`"motion-prism"`, `"motion-pulse"`; `"motion-pro"`,
   *   `"motion-lite"`, what 0.394.0 – 0.397.0 declare, with the internal ids
   *   as their aliases)
   *   or the internal ones. The host reads every form as the internal ids
   *   (`castSwapEnginesOf`: two engines, however many ids are listed, so a
   *   list of the new ids alone names both) and keeps sending the internal
   *   ids, which every engine takes (0.393.0 and older refuse the public ones).
   * - `videoRemakeRoutes`: the engine registers every one of its routes under
   *   `/v1/video-remake` as well as `/v1/cast-swap` (where the host
   *   advertises `PluginCapabilities.videoRemake`). Additive-optional: absent
   *   ⇒ the old prefix alone, which the host also answers `/v1/video-remake`
   *   with (lib/video-remake-paths.ts).
   * - `engineAliases`: the engine takes `engine` in either vocabulary (the
   *   public ids and the internal ones, normalised to the public ids at parse
   *   time) and records the public id. Additive-optional: absent ⇒ an engine
   *   that takes the internal ids only.
   * - `storedFaceMask`: the engine makes a trend's face mask ahead of time
   *   (`POST /v1/cast-swap/face-mask`, internal only) and a trend run accepts
   *   the approved one (`storedFaceMask: { url, frames }`) in place of masking
   *   per run. Additive-optional: absent ⇒ `false` (the platform then never
   *   sends `storedFaceMask`, and publishing a masked trend is held back).
   * - `faceMaskRecipe`: the version of the engine's own masking parameters
   *   (`maskClip`); a stored face mask made under another is out of date.
   *   Additive-optional: read only with `storedFaceMask`.
   * - `faceMaskTargets`: what a run's (and a stored face mask's)
   *   `faceMasking.target` may name: `"head"` (the whole head, hair and people
   *   seen from behind included), `"face"` (the face only) and/or `"body"`
   *   (the whole person — a keep-people trend clip, and a faces-hidden
   *   setting where `faceMaskHideTargets` names it).
   *   Additive-optional: absent ⇒ `["head"]`, what every 0.392.0 engine does
   *   (it strips a `target` it does not know), so a trend that masks `"face"`
   *   is held back from publishing and running there (`faceMaskTargetsOf`).
   * - `faceMaskHideTargets`: the targets a faces-hidden setting (source
   *   `"faces"`: a trend's, or the Video Remake setting) may name — `"body"`
   *   there hides the whole person under the setting's fill. Additive-optional:
   *   absent ⇒ `faceMaskTargets` without `"body"` (an engine from before it
   *   declared `"body"` for keep people while refusing it with `"faces"`), read
   *   through `faceMaskHideTargetsOf`.
   * - `faceMaskErase`: a stored face mask's make (`POST /v1/cast-swap/face-mask`)
   *   takes `faceMasking.marks` (its `"erased"` marks' faces left out of the
   *   mask, through the core `mask-erase` job) and `fromMask` (an earlier raw
   *   mask, so the faces are not found again), and its result carries the raw
   *   mask (`maskUrl`, `depthUrl`) and `stats.erasedRegions`.
   *   Additive-optional: absent ⇒ `false` (a make with marks is held back, and
   *   `fromMask` is never sent).
   * - `storedFaceMaskRequired`: a trend run's `storedFaceMask` takes
   *   `required: true`, and with it the engine fails the run rather than
   *   masking per run (a trend with marks). Additive-optional: absent ⇒ an
   *   engine that strips `required`, so a trend with marks is not run there.
   * - `sourceModes`: the clip preparations a trend's `faceMasking.source` may
   *   name — `"faces"` (the face mask), `"full-depth"` and `"keep-people"`.
   *   Additive-optional: absent ⇒ faces only, so a depth-mode trend is held
   *   back from publishing and running there (a trend that masks faces never
   *   needs it).
   * - `faceMaskMarkLabels`: the mark labels a stored clip's make takes —
   *   `"erased"`, and `"main"` (keep people's main character).
   *   Additive-optional: absent ⇒ `["erased"]`.
   * - `promptParts`: the engine answers the internal-only
   *   `POST /v1/cast-swap/prompt-parts` (each prompt part's default, the
   *   assembled prompt and the problems of a set of overrides), and a trend
   *   run takes `promptParts` (an admin's override text per part).
   *   Additive-optional: absent ⇒ `false` (the prompt editors say the engine
   *   is out of date, a trend with overrides is held back from publishing, and
   *   a run is sent without them).
   * - `styles`: what a direct run's `style` may name (`"precise"`, `"motion"`).
   *   Additive-optional: absent ⇒ precise only.
   * - `generateVideoChildren`: the engine's video steps run on
   *   `/v1/generate-video`. Additive-optional, informational.
   * - `promptStyles`: what a trend run's `promptStyle` may name
   *   (`"precise"`, `"flexible"`), and the prompt-parts route takes
   *   `promptStyle` too. Additive-optional: absent ⇒ an engine that picks the
   *   prompt from the clip preparation (faces and keep people Precise, full
   *   depth Flexible), so a trend that names another style is held back from
   *   publishing and is sent without the key.
   * - `fullDepthScenes`: what a full-depth `faceMasking.scene` may name
   *   (`"description"`, `"original"`, `"none"`; `"description-and-original"`
   *   — the description AND the original as the second video — only from an
   *   engine that lists it), and the prompt-parts route
   *   takes `scene` too. Additive-optional: absent ⇒ `["original"]` (an engine
   *   that always sends the original as the second video), so a full-depth
   *   trend whose scene is another one is held back from publishing and is
   *   sent without the key.
   * - `preparedPreview`: a trend run takes `preparedPreview: true` — its
   *   `videoUrl` IS the preview's input clip, cut ahead of time by the host
   *   (the 4 s window plus up to 1 s of real footage), so the engine edits it
   *   as it is: `preview` must be true and `previewStart` 0 (else
   *   `400 prepared_preview_mismatch`), a clip slightly short of 4 s is
   *   admitted, and a `storedFaceMask` sent with it is already the preview's
   *   cut (its frames equal the clip's). The run also takes `sourceAsset`
   *   (`{ kind: "preview" | "full", sha256?, startSec?, durationSec?,
   *   recipe? }`, provenance only), stamped VISIBLY on the job as
   *   `input_data.sourceAsset` (copied to `output_data.sourceAsset` at
   *   completion) beside `input_data.preparedPreview`. Additive-optional:
   *   absent ⇒ `false` — the host strips both fields and sends the whole
   *   source clip with `previewStart` as before, so the wire is byte-identical
   *   (`withPreparedPreview`, ee/lib/trends/run-helpers.ts).
   * - `storedSceneDescription`: a full-depth make (`POST /v1/cast-swap/face-mask`)
   *   takes `roles` (`[{ name, kind }]`, the trend's role names) and
   *   `previewStart` (never sent since 2026-11-01: it asks for a preview text
   *   too, and a preview run cuts the whole clip's), and its completion carries
   *   `sceneDescription` (the whole original clip, people named by role) and,
   *   only when sent `previewStart`, `previewSceneDescription`; a trend run takes `sceneDescription` (the stored
   *   text, platform-only) with `sceneDescriptionWindow` (`{ fromSec, toSec }`
   *   of the source it covers) and rewrites it for the new cast and the run's
   *   window instead of describing the clip again. Additive-optional: absent ⇒
   *   `false` — the make is sent neither key and a run neither field, so the
   *   wire is byte-identical (ee/lib/trends/scene-description.ts).
   * - `pulseAudio`: a Pulse run (`engine: "kling-4"`) takes
   *   `pulseAudio: "generated"` — Kling's own output audio delivered as is, in
   *   place of the original audio put back on the result. The host sends it
   *   only for that value (a body without it is the original audio): a
   *   trend's choice (`TrendVersionData.pulseAudio`) and, for every direct
   *   run, the admin's `nodaro_motion_pulse_audio` setting (any caller-sent
   *   value is dropped). Additive-optional: absent ⇒ `false` — the key is
   *   never sent, so the wire is byte-identical (lib/cast-swap-pulse-audio.ts).
   * - `prismReferenceAudio`: a Prism run (`engine: "seedance-2-5"`, or none)
   *   takes `prismReferenceAudio: "voice" | "none"` — what audio the
   *   reference video sent to the video model carries: only the voice split
   *   from the music, or none, in place of the clip's full audio. The original
   *   audio goes back on the result either way. The engine quotes `"voice"`
   *   with the audio split in it. The host sends it only for those values (a
   *   body without it is the full audio): a trend's choice
   *   (`TrendVersionData.prismReferenceAudio`) and, for every direct run, the
   *   admin's `nodaro_motion_prism_reference_audio` setting (any caller-sent
   *   value is dropped). Additive-optional: absent ⇒ `false` — the key is
   *   never sent, so the wire is byte-identical
   *   (lib/cast-swap-prism-reference-audio.ts). An engine declaring only this
   *   flag is sent the mode of the run's own resolution (a draft is 480p).
   * - `prismReferenceAudioPerResolution`: a Prism run takes
   *   `prismReferenceAudio` as one mode PER OUTPUT RESOLUTION,
   *   `{ "480p"?, "720p"?, "1080p"? }` of `"voice" | "none"`, a missing key
   *   being the full audio — so a Full Quality render of a draft knows its own
   *   resolution's mode. The host sends only the non-`"full"` keys, and no key
   *   at all when every resolution is the full audio. Wins over
   *   `prismReferenceAudio` when both are declared. Additive-optional: absent
   *   ⇒ `false` — the string of `prismReferenceAudio` above (or nothing).
   * - `prismReferenceAudioModes` (cast-swap 0.426.0): the ids
   *   `prismReferenceAudio` may name for this engine, in either shape above:
   *   `"full" | "voice" | "none"` and the newer `"one-tone"` (the clip's
   *   audio flattened to one steady tone, unpitched) and `"octave"` (the
   *   clip's audio one octave up, +12 semitones). The newer ones are sent
   *   only to an engine that lists them; any other engine is sent the full
   *   audio for them (no key). Absent ⇒ none of the newer ones; "voice" and
   *   "none" keep the flags' rule, so the wire is byte-identical for every
   *   choice made before them (lib/cast-swap-prism-reference-audio.ts
   *   `engineTakesPrismReferenceAudioId`). An engine with
   *   `prismReferenceAudioPitch` also lists the one-tone modes of the object
   *   form it takes (`"full-one-tone"`, `"voice-one-tone"`), and keeps the
   *   ids listed, since it still takes them.
   * - `prismReferenceAudioPitch`: a Prism run also takes `prismReferenceAudio`
   *   as the OBJECT FORM, `{ "480p"?, "720p"?, "1080p"? }` of
   *   `{ mode, semitones? }` — a mode (`"none"`, `"full"`, `"voice"`,
   *   `"full-one-tone"`, `"voice-one-tone"`: silent, the whole mix, the vocals
   *   split from the music, either flattened to one steady tone) and a pitch
   *   shift in semitones (-24 to 24 in steps of 0.5; absent ⇒ 0, where the
   *   pitch step does not run; applied before the flattening; never sent on
   *   `"none"`), a missing key being the full mix at +4. Each id reads as the
   *   value it always sounded like: `"full"` = full +4, `"voice"` = voice +4,
   *   `"one-tone"` = full-one-tone +0, `"octave"` = full +12, `"none"` =
   *   none. The host sends the object form only to an engine declaring this
   *   flag, only the resolutions off the full mix at +4, and no key when every
   *   one is; any other engine is sent the id a value is, and a value no id
   *   says is the full audio there (a shared setting or a published trend
   *   holding one needs every environment's engine to declare the flag).
   *   Additive-optional: absent ⇒ `false` — today's ids above, so the wire is
   *   byte-identical (lib/cast-swap-prism-reference-audio.ts
   *   `prismReferenceAudioWire`).
   * - `pulseReferenceAudio`: a Pulse run (`engine: "kling-4"`) takes
   *   `pulseReferenceAudio`, `{ "720p"?, "1080p"? }` of `{ mode, semitones? }`
   *   — what audio the clip sent to the video model carries ("audio in"), with
   *   the modes and pitch range of `prismReferenceAudioPitch` above (every mode
   *   implied). A missing resolution follows the run's `pulseAudio`: the full
   *   mix at +4 with the original audio out, unpitched with `"generated"`, as
   *   every run sent before. `"none"` sends a silent clip with no sound to
   *   keep; what the final video carries still follows `pulseAudio`. The host
   *   sends only the resolutions off that default, and no key when none is: a
   *   trend's choice (`TrendVersionData.pulseReferenceAudio`) and, for every
   *   direct run, the admin's `nodaro_motion_pulse_reference_audio` setting
   *   (any caller-sent value is dropped). Additive-optional: absent ⇒ `false`
   *   — the key is never sent, so the wire is byte-identical
   *   (lib/cast-swap-pulse-reference-audio.ts).
   * - `faceMesh`: a `faceMasking` setting (a run's, a stored clip's make, and
   *   the Video Remake settings read through `tk.settings`) takes
   *   `faceMesh: true` — thin face lines (a mesh, the lip outline, the eye
   *   outlines) drawn through the core `video-face-mesh` job on the masked
   *   heads (faces hidden) or on every face of the depth clip (full depth),
   *   with the engine's `faceMesh` prompt part saying what they mean; never
   *   with keep people. Additive-optional: absent ⇒ `false` — the platform
   *   never sends `faceMesh` (it strips the key from a run, refuses a make,
   *   holds a trend that draws it back from publishing there, answers the
   *   settings without it, and refuses to save a shared Video Remake setting
   *   with it while any environment lacks it), so the wire is byte-identical
   *   (lib/cast-swap-face-masking.ts `engineDrawsFaceMesh`).
   * - `roleOutlines`: a trend's stored face mask make
   *   (`POST /v1/cast-swap/face-mask`, faces hidden) takes
   *   `faceMasking.roleOutlines: true` with a top-level
   *   `outlines: [{ slot, colour, boxes }]` (the colour `#RRGGBB`, the boxes
   *   `MaskEraseBox`es): after the fill and the face mesh it rings each listed
   *   person's masked region in its colour (the core `mask-outline` job, on
   *   the mask the clip was filled from), draws a depth fill in grayscale
   *   (the `depthUrl` it answers is that gray render), and answers
   *   `outlines: [{ slot, colour, framesDrawn, regionsDrawn }]` (one per
   *   outline sent) and `outlinesAmbiguous` (the regions two outlines
   *   claimed, left undrawn); `maskUrl` and `depthUrl` stay free of the
   *   rings. A trend run then takes `storedFaceMask.outlines: [{ role, colour }]`
   *   (role N = the run's Nth role) and writes the `roleOutlines` prompt part.
   *   Additive-optional: absent ⇒ `false` — the platform never sends
   *   `roleOutlines` or `outlines` (it refuses such a make, strips
   *   `storedFaceMask.outlines` from a run and holds a trend that draws them
   *   back from publishing there), so the wire is byte-identical
   *   (lib/cast-swap-face-masking.ts `engineDrawsRoleOutlines`).
   * - `depthColormaps`: the colormaps a `faceMasking.depthColormap` may name
   *   for this engine (of Video Depth Anything's: grayscale, turbo, inferno,
   *   magma, viridis) — on a run, a stored clip's make (and its person
   *   variants) and the Video Remake settings read through `tk.settings`.
   *   Absent, the key means the source's default (grayscale for full depth
   *   and keep people, turbo for a faces-hidden depth fill) and the engine
   *   behaves exactly as before. Present: the engine renders the depth GRAY
   *   once (Video Depth, `colormap: "grayscale"`), colours it with the map for
   *   the clip it sends or stores, answers that gray render as a make's
   *   `depthUrl` (and takes a gray `fromMask.depthUrl` back: the platform
   *   hands it one exactly when the setting carries a colormap or role
   *   outlines), draws the face mesh through `/v1/video-face-mesh` with
   *   `colormap` and that gray `depthUrl` so its lines are tones of the map,
   *   and words every prompt line that names the depth look by the map.
   *   Additive-optional: absent ⇒ none — the platform never sends
   *   `depthColormap` (it strips it from a run and the settings, refuses a
   *   make, holds a trend that names one back from publishing there, and
   *   refuses to save a shared Video Remake setting with one while any
   *   environment lacks it), so the wire is byte-identical
   *   (lib/cast-swap-face-masking.ts `engineDrawsDepthColormap`).
   * - `depthModelSizes`: the model sizes a `faceMasking.depthModelSize` may
   *   name for this engine (of Video Depth Anything's: small, base, large) —
   *   on a run, a stored clip's make (and its person variants) and the Video
   *   Remake settings read through `tk.settings`. Absent, the key means
   *   `"large"` and the engine behaves exactly as before. Present: the engine
   *   renders every depth it draws (full depth, keep people, a faces-hidden
   *   depth fill, the gray one under role outlines too) with that model size
   *   (Video Depth, `modelSize`). Unlike the colormap it changes the render
   *   itself, so the platform hashes it into the settings key AND the base
   *   key: a stored clip's raw mask and depth view are reused only for the
   *   same size. Additive-optional: absent ⇒ none — the platform never sends
   *   `depthModelSize` (it strips it from a run and the settings, refuses a
   *   make, holds a trend that names one back from publishing there, and
   *   refuses to save a shared Video Remake setting with one while any
   *   environment lacks it), so the wire is byte-identical
   *   (lib/cast-swap-face-masking.ts `engineDrawsDepthModelSize`).
   * - `artStyle`: a DIRECT Flex run (`style: "motion"`) and its estimate take
   *   `direction?: { style: string }`, an id of the platform's `style` picker
   *   catalog. Absent ⇒ `false` — the host must not send `direction`.
   * - `steps`: the preparation steps (lib/cast-swap-steps.ts). A trend run's
   *   body takes `steps` (the trend's `TrendVersionData.steps`), the face-mask
   *   make takes `steps.sceneDescription`, the engine answers the admin route
   *   `POST /v1/cast-swap/steps` (its vocabulary, defaults and a check), a
   *   completion may name the new `skippedSteps` ids (with a `role`), and the
   *   step outputs are recorded server-only (`__castSwapStepOutputs`). A
   *   direct run reads the admin's per-engine setting itself
   *   (`tk.settings.nodaroMotionSteps`). Additive-optional: absent ⇒ `false`
   *   — the platform never sends `steps` (it strips the key from a run and a
   *   make, holds a trend that sets it back from publishing there, answers
   *   the setting as null, and refuses to save a shared steps setting while
   *   any environment lacks it), so the wire is byte-identical
   *   (lib/cast-swap-steps.ts `engineTakesSteps`).
   * - `clipBodySheet`: with `steps`, the setting takes `steps.clipBody`
   *   ("Body from the clip": `{ mode: "on" | "off"; prompt? }`, absent = on),
   *   the defaults route answers `defaults.clipBody.prompt`, the step outputs
   *   may carry a role's `clipBody` (its frame, the redrawn sheet, the
   *   prompt) and `skippedSteps` may name `"clip-body"` with its role.
   *   Additive-optional: absent ⇒ `false` — the platform never sends
   *   `clipBody` (a trend run, the per-engine setting), holds a trend that
   *   sets it back from publishing there and refuses to save a shared setting
   *   that sets it while any environment lacks it
   *   (lib/cast-swap-steps.ts `engineTakesClipBodySheet`).
   * - `shotList`: with `steps`, the setting takes `steps.shotList` (the shot
   *   list, the scene description written shot by shot, per style:
   *   `{ precise?: { mode: "on" | "off"; llm? }, flex?: { mode: "on"; llm? } }`;
   *   absent = Precise off, Flex on; Flex "off" is refused
   *   `shot_list_flex_always_on`), the defaults route answers
   *   `defaults.shotList`, the prompt-parts route takes `shotList: true` (the
   *   Precise set's shot list is on), the step outputs' `scene` may carry
   *   `shotList: true` and `cuts` (the cut times it was told), and direct
   *   Flex runs are Full depth with a shot list whatever the Motion setting's
   *   masking says. Additive-optional: absent ⇒ `false` — the platform never
   *   sends `shotList`, holds a trend that sets it back from publishing there
   *   and refuses to save a shared setting that sets it while any environment
   *   lacks it (lib/cast-swap-steps.ts `engineTakesShotList`).
   * - `styleRefs`: with `steps`, the setting takes `steps.styleRefs` ("Style
   *   the role pictures": `{ mode: "on" | "off"; send?: "styled-and-original"
   *   | "styled"; prompt? }`, absent = OFF with "styled-and-original"): for a
   *   run that chose an art style (`direction.style`, Flex only), each role's
   *   reference picture is first redrawn in that style by an image model and
   *   sent as the role's main reference (with the original photo beside it,
   *   within the engine's picture limit, unless `send` is "styled"), priced in
   *   the run's quote. The defaults route answers `defaults.styleRefs` (`{
   *   mode, send, prompt }`), the step outputs may carry `styleRefs` (`{
   *   roles: [{ role, styledUrl, sent }], skipped?: [{ role, reason }] }`) and
   *   `skippedSteps` may name `"style-refs"` with its role. Additive-optional:
   *   absent ⇒ `false` — the platform never sends `styleRefs` (a trend run,
   *   the per-engine setting), holds a trend that turns it on back from
   *   publishing there and refuses to save a shared setting that turns it on
   *   while any environment lacks it (lib/cast-swap-steps.ts
   *   `engineTakesStyleRefs`).
   * - `styleChoice`: a DIRECT run and its estimate read the admin's Style
   *   choice per engine (`tk.settings.nodaroMotionStyle`): for an engine an
   *   admin forced to `"flex"`, run Flex whatever the request's `style` says;
   *   for one forced to `"precise"`, run Precise, except that from plugin
   *   0.456.0 a request that asks for Flex runs Flex.
   *   Additive-optional: absent ⇒ `false` — the engine takes the request's
   *   `style` as before; the platform then answers every engine as "user"
   *   (`GET /v1/cast-swap/style-choice`, so clients keep their Style control)
   *   and refuses to save a forced style while any environment lacks it
   *   (lib/nodaro-motion-style.ts `engineTakesStyleChoice`).
   * - `depthBlur` (Cast Swap engine ≥ 0.430.0): a full-depth masking setting
   *   (the Video Remake Motion setting's, read through `tk.settings`) takes
   *   `depthBlur` (whole, 0–40; absent or 0 = off): the engine blurs the gray
   *   depth map (a Gaussian blur of that sigma at 1080 px tall, scaled to the
   *   map's own height) before it colours it and before the face mesh is
   *   drawn on it. No child, no price, no prompt word. Additive-optional:
   *   absent ⇒ `false` — the platform answers the settings without the key
   *   and refuses to save a shared Video Remake setting with it while any
   *   environment lacks it (lib/cast-swap-face-masking.ts `engineBlursDepth`).
   * - `faceMeshParts` (Cast Swap engine ≥ 0.430.0): what a masking setting's
   *   face mesh may draw (`faceMeshParts`): `"full"`, `"features"` (the eye
   *   and lip outlines only), `"mouth"` (the lip outline only); the engine
   *   sends `parts` to `/v1/video-face-mesh` where the host draws them
   *   (`capabilities.videoFaceMeshParts`) and words its `faceMesh` prompt
   *   line by what was drawn. Additive-optional: absent ⇒ the full mesh only
   *   — the platform answers the settings without the key and refuses to save
   *   a shared Video Remake setting with one while any environment lacks it
   *   (lib/cast-swap-face-masking.ts `engineDrawsFaceMeshParts`).
   * - `faceMeshLayers`: a Motion masking setting's face mesh may draw a set of
   *   layers (`faceMeshLayers`) in place of its parts; the engine sends
   *   `layers` to `/v1/video-face-mesh` (`capabilities.videoFaceMeshLayers`)
   *   and words its `faceMesh` prompt line by what was drawn. Additive-optional:
   *   absent ⇒ the platform answers the settings without the key and refuses
   *   to save a shared Video Remake setting with one while any environment
   *   lacks it (lib/cast-swap-face-mesh-layers.ts `engineDrawsFaceMeshLayers`).
   * - `shotListSpeech` (Cast Swap engine ≥ 0.490.0, decided 2026-11-18): with
   *   `shotList`, each shot list style may name `speech` ("off", the same as
   *   absent; "who": each shot line ends with who speaks and when; "words":
   *   who, when and the exact words heard). Additive-optional: absent ⇒ the
   *   platform sends the shot list without the key and refuses to save a
   *   shared Video Remake steps setting that asks for speech while any
   *   environment lacks it (lib/cast-swap-steps.ts `engineTakesShotListSpeech`).
   * - `customStyle`: a DIRECT run on Nodaro Prism takes `direction: {
   *   customStyle: "<the style in the person's own words>" }` in place of
   *   `direction.style` (both sent: 400 `custom_style_with_art_style`),
   *   wherever a catalog art style goes; at most 600 characters
   *   (`custom_style_too_long`), never blank (`custom_style_empty`). Only
   *   while the deployment offers it (`tk.settings.nodaroMotionCustomStyle()`'s
   *   `enabled: true`; anything else: 403 `custom_style_not_available`). The
   *   run decides the style's medium and tones itself and stores them hidden
   *   (`input_data.__customStyleKind`). The engine also serves
   *   `POST /v1/cast-swap/describe-style` (`{ imageUrl, note? }` → `{ text,
   *   medium?, tones? }`: a picture's visual style in words; free, an
   *   account's, rate-limited) and the platform's own
   *   `POST /v1/cast-swap/custom-style` (the two steps' default instructions
   *   and what is wrong with a setting). Additive-optional: absent ⇒ the host
   *   must not send `direction.customStyle` (an older engine's strict schema
   *   refuses the key) and answers that a custom style is not offered
   *   (lib/nodaro-motion-custom-style.ts `engineTakesCustomStyle`).
   * - `planRoles`: the engine serves `POST /v1/cast-swap/plan-roles` (`{
   *   videoUrl, prompt?, images, engine?, roles?, references?, preview?,
   *   previewStart? }` → `{ prompt, roles, decisions, references, postPrompt,
   *   removed, unresolved }`; free, an account's, rate-limited, no job and no
   *   hold; `decisions[i]` says how `roles[i]` was decided): it
   *   reads a person's request, their loose reference images and the clip,
   *   and answers ordinary roles and fixed references with the rest of the
   *   request as the post prompt, for the caller to send to the run or
   *   estimate route as it is. Only while the deployment offers it
   *   (`tk.settings.nodaroMotionPlanRoles()`'s `enabled: true`; anything
   *   else: 403 `plan_roles_not_available`). The platform's own
   *   `POST /v1/cast-swap/plan-roles-setting` (the step's default
   *   instructions and what is wrong with a setting) comes with it.
   *   Additive-optional: absent ⇒ the engine has no such route and the host
   *   answers that planning is not offered
   *   (lib/nodaro-motion-plan-roles.ts `engineTakesPlanRoles`).
   * - `planRolesPreviz`: `POST /v1/cast-swap/plan-roles` takes `clipKind:
   *   "previz"` (and `previz`, a run's options, checked as a run's): the
   *   step is told the clip's figures are stand-in models, and each planned
   *   role is a previz run's role: its `name` the locator of its model in
   *   the clip, its `subject` who or what it becomes (left out when none
   *   could be had). Refused as a run refuses such a clip, with a run's
   *   codes. Only with `planRoles` and `previz`. Additive-optional: absent ⇒
   *   the plan's strict body refuses `clipKind` (400 `validation_error`), so
   *   the host must not send it and answers that a previz clip's roles are
   *   not planned (lib/nodaro-motion-plan-roles.ts
   *   `engineTakesPlanRolesPreviz`).
   * - `planRolesReview`: the engine reads the planning step's `review`
   *   (`tk.settings.nodaroMotionPlanRoles()`'s `plan.review`: "targeted",
   *   its default — narrow checks after the plan, each only where its
   *   trigger holds — or "full", one more call that corrects the whole
   *   plan), and its `POST /v1/cast-swap/plan-roles-setting` answers
   *   `reviewModes` and `defaults.review`. Additive-optional: absent ⇒ the
   *   host neither saves nor sends a `review`
   *   (lib/nodaro-motion-plan-roles.ts `engineTakesPlanRolesReview`).
   * - `previz`: a DIRECT run on Nodaro Prism (and its estimate) takes
   *   `clipKind: "previz"`: its clip is a 3D previz (simple untextured models
   *   moved and filmed as the video to make will be), sent as the engine's
   *   one reference video and RENDERED into the run's look (its art style or
   *   custom style, else real-world live-action footage), never edited. On
   *   such a run a role's `name` is its model's locator in the clip, its
   *   optional `subject` what it is in the result, and `previz` holds its
   *   options (`{ lighting?, sound? }`). Only while the deployment accepts it
   *   (`tk.settings.nodaroMotionPreviz()`'s `enabled: true`; anything else:
   *   403 `previz_not_available`). Additive-optional: absent ⇒ the engine
   *   drops a `clipKind` it does not know and would run an ordinary edit, so
   *   the host refuses such a body before the engine sees it
   *   (lib/cast-swap-previz-gate.ts; lib/nodaro-motion-previz.ts
   *   `engineTakesPreviz`).
   * - `previzWave`: such a clip runs on Nodaro Wave too (Wave and Wave
   *   Prime), beside Nodaro Prism. Additive-optional: absent ⇒ Nodaro Prism
   *   alone, and the engine answers `previz_needs_prism` for any other
   *   (`enginesTakingPreviz`).
   * - `shotLock`: an ordinary DIRECT run's prompt carries the `shotLock`
   *   part while the admin's per-engine setting says "on"
   *   (`tk.settings.nodaroMotionShotLock()`), and the prompt-parts route
   *   takes `shotLock: true` to show it. Additive-optional: absent ⇒ the
   *   engine never reads the setting and is never sent the key
   *   (lib/nodaro-motion-shot-lock.ts `engineTakesShotLock`).
   * - `shotLockRunTypes`: the engine reads that setting's entry BY RUN TYPE
   *   too (`{ ordinary?, styleWithRoles?, styleAlone?, styles? }`: a switch
   *   per run type and per-style exceptions), writes the line on a
   *   style-only run its entry turns it on for, and its prompt-parts route
   *   takes `shotLock: true` beside `styleOnly: true`. Additive-optional:
   *   absent ⇒ the engine reads only `"on"`, so it is answered no entry by
   *   run type, and a style-only request is never sent `shotLock`
   *   (lib/nodaro-motion-shot-lock.ts `engineTakesShotLockRunTypes`).
   * - `shotListFps`: the engine reads the clip a shot list is written from
   *   at the admin's frame rate (`tk.settings.nodaroMotionShotListFps()`:
   *   the clip sent as a video reference with `referenceVideoFps`), and
   *   checks the written list once against the clip's measured cuts.
   *   Additive-optional: absent ⇒ the engine never reads the setting
   *   (lib/nodaro-motion-shot-list-fps.ts `engineTakesShotListFps`).
   * - `flashChoices` (2026-11-22): the engine takes the Flash choices
   *   (`engine: "nodaro-prism-flash"` / `"nodaro-pulse-flash"`, listed in
   *   `engines`), each its engine's run on the faster model of the same
   *   family at that model's price, admitted only while the admin's Offer
   *   Flash says "on" (`tk.settings.nodaroMotionFlashOffer()`), refused 409
   *   `flash_not_offered` otherwise. Additive-optional: absent ⇒ the engine
   *   refuses a Flash id, never reads the setting, and `style-choice`
   *   answers `flash` false (lib/nodaro-motion-flash-offer.ts
   *   `engineTakesFlashChoices`). An engine that still declares the retired
   *   `flashModel` is never told the old test's setting.
   * - `choices`: the per-run choices other than Flash the engine runs
   *   (`@nodaro/shared/models` `VIDEO_REMAKE_CHOICES`, e.g.
   *   `"nodaro-wave-prime"`), each named in `engine` as written. The host
   *   offers one only where its engine is offered and the deployment lists
   *   it (`capabilities.videoRemakeOffer`). Additive-optional: absent ⇒ the
   *   engine runs no such choice, and the host offers none.
   * - `roleFace` (Cast Swap engine ≥ 0.495.0, decided 2026-11-20): a person
   *   role (a direct run's, its estimate's and a trend run's) takes
   *   `face: "new" | "original"` beside `body` / `outfit` / `hair`. Absent
   *   means "new" (the face from the role's pictures); "original" keeps the
   *   person's own face from the video, and that person is never face-masked.
   *   Additive-optional: absent ⇒ the engine ignores `face`, so a person sent
   *   "original" would be face-masked with nothing to replace the face. The
   *   platform therefore refuses `face: "original"` before such an engine sees
   *   it (lib/cast-swap-role-face.ts `registerCastSwapRoleFaceGate`, a trend
   *   run by `engineSupports`), and holds a trend that offers it back from
   *   publishing there (need `roleFace`).
   * - `roleFaceStoredMask`: a trend run on a stored face mask whose person
   *   roles mix "original" and new faces takes three optional keys on
   *   `storedFaceMask`, from which the engine remakes the mask for that run:
   *   `raw` (`{ url, depthUrl? }`, the mask before any mark was applied, and
   *   its depth view on a depth fill), `erase` (the trend's "erased" boxes, at
   *   most 50) and `roleBoxes` (`[{ role, boxes }]`, at most 6: each person
   *   role's boxes, role N the run's Nth role). A box is `{ fromFrame,
   *   toFrame, leftPct, topPct, rightPct, bottomPct }` in source-clip frames.
   *   Sent only in that mixed case. An engine that cannot remake such a run
   *   refuses it, 400 `role_face_with_stored_mask`. Additive-optional: absent
   *   ⇒ the platform never sends the three keys (`withoutUnsupportedStoredMask`).
   * - `maskFillNone`: a faces hidden masking setting (the Video Remake
   *   Precise setting, read through `tk.settings`) may name
   *   `fill: "none"` (always with `faceMesh: true`): the engine finds the
   *   faces exactly as for a blur or depth fill, but covers none of them —
   *   the face mesh alone is drawn on the faces centred inside the mask, on
   *   the original clip (`/v1/video-face-mesh` with `drawOnUrl` the clip and
   *   `maskUrl` the mask), and the run's motion video is that clip, its
   *   prompt worded for faces seen as filmed. Additive-optional: absent ⇒
   *   `false` — the platform answers such an entry as `{ mode: "off" }` (never
   *   as a blur) and refuses to save a shared Video Remake setting with it
   *   while any environment lacks it (lib/cast-swap-face-masking.ts
   *   `engineDrawsFillNone`).
   * - `maskFills`: the faces hidden fills the engine draws, of `"blur"`,
   *   `"depth"`, `"none"` and `"solid"`. Read for `"solid"` alone (the
   *   Video Remake Precise setting, through `tk.settings`): the faces covered
   *   with one flat mid grey, through the same mask (its grow and feather) as
   *   the blur. Additive-optional: absent (or without `"solid"`) ⇒ an engine
   *   from before it — the platform answers such an entry without `fill` (the
   *   engine's default blur) and refuses to save a shared Video Remake
   *   setting with it while any environment lacks it
   *   (lib/cast-swap-face-masking.ts `engineDrawsFillSolid`). `"none"` is
   *   still read from `maskFillNone`.
   * - `blurStrengthPctMax`: the heaviest blur the engine takes
   *   (`faceMasking.blurStrengthPct`, a % of the frame's width), at most 20.
   *   Additive-optional: absent ⇒ 5, the bound before — the platform answers
   *   a heavier blur as that heaviest one and refuses to save a shared Video
   *   Remake setting with a heavier one while any environment lacks it
   *   (lib/cast-swap-face-masking.ts `engineBlurStrengthPctMaxOf`).
   * - `maskModels`: the mask step's models the engine masks with (the Video
   *   Remake Precise setting's `maskModel`, through `tk.settings`), of the
   *   platform's Video Mask models, its default among them. A direct run is
   *   then admitted with that model, quoted (its Video Mask nodes priced at
   *   the model's rows), sent and recorded with it; a trend run never.
   *   Additive-optional: absent (or without the model) ⇒ an engine from
   *   before it — the platform answers such an entry without `maskModel` (the
   *   default model) and refuses to save a shared Video Remake setting with
   *   the model while any environment lacks it (lib/cast-swap-face-masking.ts
   *   `engineTakesMaskModel`).
   * - `maskModelAuto`: the engine resolves the Precise setting's conditional
   *   mask model (`maskModelAutoMinRoles`, through `tk.settings`): a direct
   *   run with fewer person roles than the count is admitted with SAM 3, one
   *   with at least that many with the default, decided where the run is
   *   admitted and pinned as a fixed model is; a trend run never. Additive-
   *   optional: absent (or SAM 3 missing from `maskModels`) ⇒ an engine from
   *   before it — the platform answers such an entry without the key (the
   *   default model) and refuses to save a shared Video Remake setting with it
   *   while any environment lacks it (lib/cast-swap-face-masking.ts
   *   `engineTakesMaskModelAuto`).
   * - `depthFillBlur`: a faces hidden DEPTH fill (the Video Remake Precise
   *   setting) takes `depthBlur` (whole,
   *   0–40; absent or 0 = off) as full depth does: the engine blurs the depth
   *   render used for the fill before it colours it and before the face mesh
   *   is drawn on it. Apart from full depth's `depthBlur` declaration.
   *   Additive-optional: absent ⇒ `false` — the platform answers a depth
   *   fill's setting without the key and refuses to save a shared Video
   *   Remake setting with it while any environment lacks it
   *   (lib/cast-swap-face-masking.ts `engineBlursDepthFill`).
   * - `faceMeshMinFaceHeightPct` (Cast Swap engine ≥ 0.436.1): a full-depth
   *   masking setting (the Video Remake Motion setting's, read through
   *   `tk.settings`, and a trend's make) takes `faceMeshMinFaceHeightPct`
   *   (0–100, the face box's height as a % of the frame's; absent = the
   *   engine's default, 10; 0 = no minimum): the full-depth face mesh draws no
   *   lines on a smaller face, nor on one centred in the outer 10 % at the
   *   left and right. No price, no prompt word; a trend run never draws the
   *   mesh (it cuts the stored clip). Additive-optional: absent ⇒ `false` —
   *   the platform answers the settings and sends a run without the key,
   *   refuses a trend's make that sets it, and refuses to save a shared
   *   Video Remake setting with it while any environment lacks it
   *   (lib/cast-swap-face-masking.ts `engineDrawsFaceMeshMinFaceHeight`).
   * - `faceGrow`: the Precise masking setting may name `growPct` (0–40; target
   *   `"face"` with a blur or depth fill): the engine sends it to the fill's
   *   `/v1/mask-composite` child as `faceGrowPct` where the host takes it
   *   (`capabilities.maskCompositeFaceGrow`) and records what was grown. No
   *   new child, no price, no prompt word. Additive-optional: absent ⇒
   *   `false` — the platform answers the settings without the key and refuses
   *   to save a shared Video Remake setting with it while any environment
   *   lacks it (lib/cast-swap-face-masking.ts `engineGrowsFaceMask`).
   * - `headCovers`: the Precise masking setting may name `headCover: "wide"`
   *   (target "head", a blur or solid fill): for a person role whose hair is
   *   their photo's and who takes a new face, the engine sends the fill's
   *   `/v1/mask-composite` child `headCover` where the host takes it
   *   (`capabilities.maskCompositeHeadCover`), naming that person's tracks
   *   when roles differ, and records what was covered. No new child, no price.
   *   Additive-optional: absent ⇒ none — the platform answers the settings
   *   without the key and refuses to save a shared Video Remake setting with
   *   it while any environment lacks it (lib/cast-swap-face-masking.ts
   *   `engineCoversHeadsWide`).
   * - `promptWordings`: how the engine may word a FLEXIBLE prompt —
   *   `"current"` (today's) and `"new"` (a movement lock, the picture roles,
   *   a closing restatement and the avoid part as a failure list; the parts
   *   `motionLock`, `pictureRoles` and `restate`). A direct run reads the
   *   admin's wording per engine (`tk.settings.nodaroMotionPromptWording`); a
   *   trend run and the prompt-parts route take `promptWording`. Every
   *   Precise prompt ignores it. Additive-optional: absent ⇒ the current
   *   wording only — the platform never sends `promptWording` (a trend run,
   *   the prompt-parts route), holds a trend on "new" back from publishing
   *   there and refuses to save "new" in the shared setting while any
   *   environment lacks it (lib/nodaro-motion-prompt-wording.ts
   *   `engineTakesPromptWording`).
   * - `styleOnly`: a style-only run is accepted — a DIRECT Prism Flex run with
   *   an art style and nothing to swap (no role with pictures, no fixed
   *   reference; a pre or post prompt still allowed), its preview too. Its
   *   path is the admin's per-engine setting
   *   (`tk.settings.nodaroMotionStyleOnly`): "original" (the default) sends
   *   the original clip as the reference, with no depth and no face masking;
   *   "flex" runs it as any art-style Flex run. Only the platform may send a
   *   path itself. Additive-optional: absent ⇒ the engine refuses a
   *   style-only run (nothing to swap); the platform never offers one there,
   *   answers it the setting as null, and never saves the setting while no
   *   environment declares it (lib/nodaro-motion-style-only.ts
   *   `engineTakesStyleOnly`).
   * - `preciseArtStyle`: a DIRECT Precise run on Nodaro Prism takes an
   *   art style (`direction.style`), as a Flex run does: the Precise prompt
   *   with the art style's lines, its opener the admin's per-engine setting
   *   (`tk.settings.nodaroMotionPreciseArtStyle`: "restyle", the default, or
   *   "edit"). Additive-optional: absent ⇒ the engine refuses an art style on
   *   a Precise run (`art_style_needs_flex`); the platform never offers one
   *   there, answers it the setting as null, and never saves the setting while
   *   no environment declares it (lib/nodaro-motion-precise-art-style.ts
   *   `engineTakesPreciseArtStyle`).
   * - `noPersonSourceClip`: a DIRECT Precise run with no pictured person sends
   *   its source clip as it is, and masks only if the provider refuses that
   *   clip, unless the admin's per-engine setting
   *   (`tk.settings.nodaroMotionNoPerson`) switches that off. Additive-optional:
   *   absent ⇒ the engine prepares these runs as any Precise run; the platform
   *   answers it the setting as null, and never saves a change while no
   *   environment declares it (lib/nodaro-motion-no-person.ts
   *   `engineTakesNoPersonSourceClip`).
   * - `preciseArtStyleAlone`: an art style is a change on its own on a DIRECT
   *   Precise run on Nodaro Prism, so such a run needs no role, reference
   *   or prompt. Additive-optional: absent ⇒ the engine refuses that run as
   *   having nothing to change, and the platform does not offer it.
   * - `preciseStyleRoute`: the engine runs a DIRECT run on Nodaro Prism
   *   that resolves to Precise and carries an art style as Flex, its estimate
   *   alike, while the admin's switch is on
   *   (`tk.settings.nodaroMotionPreciseStyleRoute`; never saved reads as on), an
   *   account on its bypass list excepted. The job keeps the style that ran and
   *   the hidden `input_data.__preciseStyleRouted`. Additive-optional: absent ⇒
   *   the engine runs such a run as Precise; the platform answers it the setting
   *   as null and says which environments do not route yet
   *   (lib/nodaro-motion-precise-style-route.ts `engineRoutesPreciseStyle`).
   * - `preciseStyleRoutePhotographic`: that route reads its setting's
   *   `photographicStyles`: "precise" leaves a run whose art style is
   *   photographic (the catalog's medium "photo") unrouted, the Precise run of
   *   routing "off"; every other style routes as before. Additive-optional:
   *   absent ⇒ the engine routes every style alike, whatever the setting says,
   *   and the admin screen names that environment.
   * - `preciseStyleRoutePerStyle`: that route reads its setting's
   *   `styleRoutes`, a style's id to "precise" or "precise-gray": a run whose
   *   art style has an entry takes that path, one without routes as Flex (a
   *   photographic style without an entry still follows
   *   `photographicStyles`). Additive-optional: absent ⇒ the platform answers
   *   the engine no map, and `photographicStyles: "precise"` in its place when
   *   every Filmed style is "precise" in it (lib/nodaro-motion-precise-style-route.ts
   *   `styleRoutesForEngine`); the admin screen names that environment.
   * - `preciseUpscale` (2026-11-22): a DIRECT Precise run on Nodaro Prism
   *   (not a draft, not a trend run, not one made the Flex way) sends its take
   *   to Topaz video upscale (`POST /v1/video-upscale`, provider "topaz", key
   *   `cast-swap-topaz:<jobId>`; its Full Quality `cast-swap-fq-topaz:<jobId>`)
   *   at the admin's target for its resolution
   *   (`tk.settings.nodaroMotionPreciseUpscale`), then scales the result back
   *   to the take's own frame, and quotes the step as the breakdown line
   *   `upscale`. It queues the target as `preciseUpscale` and stores it as
   *   `input_data.__castSwapPreciseUpscale`, and the step's sized wait as
   *   `preciseUpscaleWaitMs` / `input_data.__castSwapUpscaleWaitMs` (the job
   *   budget reads each, rounded up to whole minutes and capped at 45 min,
   *   or the 45 min cap for a named target with no wait,
   *   providers/video/cast-swap-budget.ts), a 4k target stepped down to 1080p
   *   as `preciseUpscaleSteppedFrom` / `input_data.__castSwapPreciseUpscaleSteppedFrom`,
   *   checkpoints the child as `__castSwapUpscaleChildJobId` and
   *   `__castSwapUpscaleTarget`, hands a Full Quality an earlier child as
   *   `reuseUpscaleJobId`, and records the outcome on the completion as
   *   `__castSwapUpscale: { target, applied, childJobId?, reason?, steppedFrom?, reused? }`;
   *   the platform passes these hidden keys through unchanged. Additive-optional: absent ⇒ the platform answers the engine
   *   the setting as null and the engine runs no upscale
   *   (lib/cast-swap-prism-precise-upscale.ts `engineTakesPreciseUpscale`).
   *
   * Absent ⇒ an engine that predates Trends: publishing treats that
   * environment as supporting no trend at all.
   */
  readonly castSwap?: {
    /** Wave and Prime support Flex, art styles and per-size quality selection. */
    readonly waveModes?: boolean
    /** Runs Wave and Prime with a trend source and roles. */
    readonly waveTrends?: boolean
    readonly roleKinds: readonly ("person" | "location" | "product" | "pet")[]
    readonly fixedReferences: boolean
    readonly fullQuality: boolean
    readonly resolutions: readonly ("480p" | "720p" | "1080p")[]
    readonly trendRun: boolean
    readonly faceMasking?: boolean
    readonly trendPrePrompt?: boolean
    readonly engines?: readonly ("nodaro-prism" | "nodaro-pulse" | "nodaro-wave" | "nodaro-prism-flash" | "nodaro-pulse-flash" | "motion-prism" | "motion-pulse" | "motion-pro" | "motion-lite" | "seedance-2-5" | "kling-4" | "happywan")[]
    readonly engineAliases?: boolean
    readonly videoRemakeRoutes?: boolean
    readonly storedFaceMask?: boolean
    readonly faceMaskRecipe?: string
    readonly faceMaskTargets?: readonly ("face" | "head" | "body")[]
    readonly faceMaskHideTargets?: readonly ("face" | "head" | "body")[]
    readonly faceMaskErase?: boolean
    readonly storedFaceMaskRequired?: boolean
    readonly sourceModes?: readonly ("faces" | "full-depth" | "keep-people")[]
    readonly faceMaskMarkLabels?: readonly ("erased" | "main")[]
    readonly promptParts?: boolean
    readonly styles?: readonly ("precise" | "motion")[]
    readonly generateVideoChildren?: boolean
    readonly promptStyles?: readonly ("precise" | "flexible")[]
    readonly fullDepthScenes?: readonly ("description" | "original" | "none" | "description-and-original")[]
    readonly preparedPreview?: boolean
    readonly storedSceneDescription?: boolean
    readonly pulseAudio?: boolean
    readonly prismReferenceAudio?: boolean
    readonly prismReferenceAudioPerResolution?: boolean
    readonly prismReferenceAudioModes?: readonly ("full" | "voice" | "none" | "one-tone" | "octave" | "full-one-tone" | "voice-one-tone")[]
    readonly prismReferenceAudioPitch?: boolean
    readonly pulseReferenceAudio?: boolean
    readonly artStyle?: boolean
    readonly faceMesh?: boolean
    readonly roleOutlines?: boolean
    readonly depthColormaps?: readonly ("grayscale" | "turbo" | "inferno" | "magma" | "viridis")[]
    readonly depthModelSizes?: readonly ("small" | "base" | "large")[]
    readonly steps?: boolean
    readonly clipBodySheet?: boolean
    readonly shotList?: boolean
    readonly styleRefs?: boolean
    readonly styleChoice?: boolean
    readonly depthBlur?: boolean
    readonly faceMeshParts?: readonly ("full" | "features" | "mouth")[]
    readonly faceMeshLayers?: boolean
    readonly trendDepthFillBlur?: boolean
    readonly trendFaceMeshLayers?: boolean
    readonly maskFillNone?: boolean
    readonly maskFills?: readonly ("blur" | "depth" | "none" | "solid")[]
    readonly blurStrengthPctMax?: number
    readonly maskModels?: readonly ("sam-3.1" | "sam-3")[]
    readonly maskModelAuto?: boolean
    readonly headCovers?: readonly "wide"[]
    readonly depthFillBlur?: boolean
    readonly faceMeshMinFaceHeightPct?: boolean
    readonly promptWordings?: readonly ("current" | "new")[]
    readonly styleOnly?: boolean
    readonly preciseArtStyle?: boolean
    readonly noPersonSourceClip?: boolean
    readonly preciseArtStyleAlone?: boolean
    readonly preciseStyleRoutePhotographic?: boolean
    readonly preciseStyleRoutePerStyle?: boolean
    readonly preciseStyleRoute?: boolean
    readonly preciseUpscale?: boolean
    readonly shotListSpeech?: boolean
    readonly customStyle?: boolean
    readonly planRoles?: boolean
    readonly planRolesPreviz?: boolean
    readonly planRolesReview?: boolean
    readonly previz?: boolean
    readonly previzWave?: boolean
    readonly shotLock?: boolean
    readonly shotLockRunTypes?: boolean
    /** The retired admin-only flash-model test (engines ≤ 0.503.0): read by nothing. */
    readonly flashModel?: boolean
    readonly flashChoices?: boolean
    readonly choices?: readonly string[]
    readonly shotListFps?: boolean
    readonly roleFace?: boolean
    readonly roleFaceStoredMask?: boolean
    readonly faceGrow?: boolean
    /**
     * Video Remake's upscale choice (2026-11-24): a run and its estimate take
     * `upscale: "off" | "next"` ("next": the result upscaled to the next size
     * and delivered at it, 480p → 720p, 720p → 1080p, 1080p → 4K); the
     * estimate answers `resolution` (the engine's size), `outputResolution`
     * (the size delivered: "480p", "720p", "1080p" or "4k"), `upscale` (the choice made) and `upscaleOffered`; a
     * completed job's output `outputResolution` and, on a "next" run,
     * `upscale: "applied" | "skipped"`. Declared only while the deployment has
     * turned it on (read at load). Where it is offered is the estimate's to
     * say (`upscaleOffered`), never this flag's. Absent: none of this, and the
     * field is not sent (lib/video-remake-upscale-choice.ts).
     *
     * The request read that way is removed (stage 5 of the delivered
     * resolution): the platform answers none of these fields any more (a
     * quote's are dropped on the way out, ee/lib/video-remake-estimate-answer.ts)
     * and reads this flag only to word the admin's Precise upscale rows as the
     * step's kill switches.
     */
    readonly upscaleChoice?: boolean
    /**
     * What the upscale choice's "next" delivers, per engine (or Flash choice) and engine size, e.g.
     * `{ "nodaro-prism": { "480p": "720p", "720p": "1080p", "1080p": "4k" }, … }` (2026-11-24). What the
     * engine CAN do, present only while its switch is on. The platform answered it, less what the admin
     * switched off, as `upscaleTo` on `GET /v1/video-remake/style-choice` until the request read that way was
     * removed (stage 5): it is read by nothing now, and kept while engines still declare it.
     */
    readonly upscaleNext?: PluginCastSwapUpscaleNext
    /**
     * A part of the clip (decided 2026-11-25): a run, its estimate and the plan-roles route take
     * `portionStart` (seconds, at least 0) and `portionSec` (seconds), an ordinary run of that length
     * priced by it (not a preview: refused with `preview: true`, `portion_with_preview`; never on a
     * trend run, `portion_not_for_trends`). With a part the source clip may be longer than 30 s, up to
     * 10 minutes. The job's input echoes both fields, and the completed output's `durationSec` is the
     * part's length. Declared only while the deployment's engine switch is on (read at load); where it
     * is off the engine refuses the fields, 400 `portion_unavailable`. Absent: none of this
     * (lib/video-remake-portion.ts).
     */
    readonly portion?: boolean
    /**
     * Short clips (decided 2026-11-25): the accepted clip length is 2–30 s instead of 4–30 s (a clip
     * under the engine's shortest output is padded in time, run and cut back, priced at the padded
     * length). Declared only while the deployment's engine switch is on. Absent: 4–30 s
     * (lib/video-remake-portion.ts).
     */
    readonly shortClips?: boolean
    /**
     * Long clips (decided 2026-11-25 and 2026-11-27): a whole run on one engine (Nodaro Prism, not its
     * Flash choice) with the Precise style takes a source clip longer than 30 s, up to `maxSourceSec`
     * seconds, and runs it in parts joined into one result of the source's length. No request field:
     * a long source simply runs. Over `maxSourceSec`, 400 `long_clip_too_long`; Full Quality of such a
     * run, 409 `long_clip_no_full_quality`. Such a job carries its part plan (`longClip` on the queue
     * payload, `__longClip` hidden in its input) and may complete with only its first parts
     * (`partial` in its output, `durationSec` the delivered length). Declared only while the
     * deployment's engine switch is on (read at load). Absent, or a `maxSourceSec` that is not a
     * finite number over 30: none of this (lib/video-remake-portion.ts).
     */
    readonly longClips?: { readonly maxSourceSec: number }
    /**
     * Whether this deployment's engine prices a typed motion change its own way (decided 2026-12-01):
     * `live: true` while its switch is on, `live: false` while it is off, read at load. The platform
     * passes it on as `motionRoute` on `GET /v1/video-remake/style-choice`, so a client asks for a new
     * estimate when the typed text changes only where a price can turn on it. Absent (an engine from
     * before it, which may or may not price that way): the answer has no `motionRoute` at all, never
     * `live: false` (lib/video-remake-motion-route.ts).
     */
    readonly motionRoute?: { readonly live: boolean }
    /**
     * Video Remake's delivered resolution (2026-11-26): a run and its estimate that carry no `upscale`
     * key read `resolution` as the size DELIVERED (`"480p" | "720p" | "1080p" | "4k"`), however the engine
     * makes it; the estimate's and the completed job's `resolution` answer the size delivered, and the
     * step's credits are in the engine's own breakdown line. A request that carries `upscale` is read as
     * before (`upscaleChoice`). A size not offered for the engine choice is refused 400
     * `resolution_not_offered` (with `offered`), one that cannot be had for that request 409
     * `resolution_unavailable`. Declared only while the deployment has turned it on (read at load).
     * Absent: `resolution` is the engine's size, as before, and `GET /v1/video-remake/style-choice`
     * answers no delivered sizes (lib/video-remake-delivered-resolution.ts).
     */
    readonly deliveredResolution?: boolean
    /**
     * The sizes each engine choice delivers, smallest (its default) first, e.g.
     * `{ "nodaro-prism": [{ size: "720p", from: "480p" }, { size: "1080p", from: "720p" }, { size: "4k", from: "1080p" }],
     * "nodaro-pulse": [{ size: "720p" }, …] }`. `from`: the engine size it is stepped up from (that step's
     * kill switch is the admin's, read as the engine reads it); absent: made as the engine makes it. What
     * the engine CAN do: the platform removes the steps the admin switched off and answers the rest as
     * `resolutions` on `GET /v1/video-remake/style-choice`. Read defensively (`deliveredResolutionsOf`,
     * lib/video-remake-delivered-resolution.ts): an unknown engine id, size or `from` is dropped, never thrown on.
     */
    readonly deliveredResolutions?: PluginCastSwapDeliveredResolutions
    /**
     * Trend runs read by the size delivered too (stage 4 of the delivered resolution): a trend run body
     * whose `trendRun` carries `delivered: true` has its `resolution` read as the size DELIVERED, as a
     * direct run's is (`deliveredResolution`, its refusals and its answers included); a trend body
     * without the marker (a draft, or one composed by an older platform) is read as before. Declared
     * only while the deployment has turned it on, and read by the platform only beside
     * `deliveredResolution`: it adds the marker, and lists a trend's delivered sizes, only from an
     * engine that declares both (lib/video-remake-delivered-resolution.ts
     * `engineDeliversTrendResolution`). Absent: every trend run as before.
     */
    readonly trendDeliveredResolution?: boolean
    /**
     * Video Remake's Quality choice (2026-11-27): a run and its estimate read the delivered-resolution way take
     * `quality: "full" | "economy"` ("economy", and a request naming neither: the size made one below and stepped
     * up, as before the choice; "full": the engine makes the delivered size itself, no step). Only for a request
     * that names it, the estimate answers `quality`, `qualityOffered` and (economy) `engineResolution`, and the
     * completed job's output `quality` and, where the step was applied, the take before it. Declared only while
     * the delivered-resolution mode is on (read at load). Absent: the engine accepts the older `quality: "draft"`
     * alone and refuses any other value, so the platform never sends it the choice
     * (middleware/video-remake-quality.ts, lib/video-remake-quality.ts).
     */
    readonly quality?: boolean
    /**
     * The delivered sizes each engine choice can make itself in Full, e.g. `{ "nodaro-prism": ["480p", "720p",
     * "1080p"], "nodaro-pulse": ["720p", "1080p"] }`. The platform keeps those a step also delivers on this
     * deployment and answers them as `quality` on `GET /v1/video-remake/style-choice`. Read defensively
     * (`qualityFullOf`, lib/video-remake-quality.ts): an unknown engine id or size is dropped, never thrown on.
     */
    readonly qualityFull?: Readonly<Record<string, ReadonlyArray<"480p" | "720p" | "1080p" | "4k">>>
  }
}

export interface PluginDeploymentToolkit {
  /** `appBaseUrl()` — the install's public origin, no trailing slash. */
  publicUrl: string
}

// ============================================================================
// Redis + auth toolkit groups
// ============================================================================

/**
 * The app's Redis connection, narrowed to the key-value operations a plugin
 * needs for caches, counters and rate limits. `url` is exposed because a
 * plugin may need to hand a connection string to a library of its own
 * (a sync server's Redis extension, say) rather than issue commands itself.
 *
 * Structural mirror of the `ioredis` client in `backend/src/lib/queue.ts`
 * (`get`/`set`/`del`/`incr`/`expire`/`ttl` are all real members). Values are
 * plain strings: whatever a plugin caches, it serializes itself.
 */
export interface PluginRedisToolkit {
  url: string
  kv: {
    get(key: string): Promise<string | null>
    /** SET with an optional TTL in seconds (`EX`). */
    set(key: string, value: string, ttlSeconds?: number): Promise<void>
    del(...keys: string[]): Promise<number>
    incr(key: string): Promise<number>
    expire(key: string, seconds: number): Promise<number>
    /** Remaining TTL in seconds; negative when absent or unexpiring. */
    ttl(key: string): Promise<number>
  }
  /**
   * Single-holder leases (`SET NX PX` + compare-and-extend/delete) — the one
   * shape `kv` cannot express atomically. ADDITIVE-OPTIONAL (no
   * CONTRACT_VERSION bump) — `?.`-guard it.
   */
  lease?: PluginRedisLeaseToolkit
}

/**
 * Platform-role questions. Org and workspace roles are the plugin's own
 * concern (it owns those tables); this is only about the PLATFORM staff role
 * on `profiles`, which core owns and caches.
 */
export interface PluginAuthToolkit {
  /** Canonical workflow permission, including organization revocation. */
  workflowAccess?(userId: string, workflowId: string): Promise<"none" | "view" | "edit" | "own">
  /** `profiles.role` ∈ (admin, super_admin). */
  isPlatformAdmin(userId: string): Promise<boolean>
  /** The raw role, so a plugin can require `super_admin` specifically. */
  platformRole(userId: string): Promise<string | null>
  /**
   * Mirrors `requireScope` (`lib/scopes.ts`) — the OAuth-token scope check,
   * as a ready-to-send refusal. Null means the scope is granted; otherwise
   * the route sends `reply.status(err.statusCode).send(err.body)` verbatim.
   *
   * A first-party session JWT carries no `appAuthorization` and is not
   * scope-checked at all, which is why this takes the granted list as an
   * argument rather than reading the request: the CALLER decides whether the
   * question applies, exactly as the app's own routes do.
   *
   * `required` is `string` here rather than the app's `Scope` union: the
   * union is core's to grow, and a structural mirror that pinned it would
   * make every new scope a contract change. The wiring site casts.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  requireScope?(granted: readonly string[], required: string): PluginScopeError | null
  /**
   * Mirrors `supabase.auth.admin.getUserById` — the account's GoTrue record
   * as the service role reads it, result shape included, so a port of an app
   * module that read it keeps its own error handling.
   *
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   */
  getUserById?(userId: string): Promise<{ data: { user: PluginAuthUser | null } | null; error: { message: string } | null }>
}

/** The slice of a GoTrue user record the contract names; the real one carries more. */
export interface PluginAuthUser {
  id: string
  email?: string
  /** Written only by the service role (`provider`, `providers`, …) — the trustworthy identity facts. */
  app_metadata: Record<string, unknown>
  /** The linked identities, as GoTrue files them; a plugin narrows what it reads. */
  identities?: unknown
}

/**
 * A refusal of a plugin route's request, shaped to be sent:
 * `reply.status(err.statusCode).send(err.body)`. The body is exactly what
 * `sendInternalError` (`lib/http-errors.ts`) answers for the original error,
 * which rides along as `cause`. A plugin cannot import this class across the
 * boundary: it identifies it by `.name === "PluginHttpError"`.
 */
export class PluginHttpError extends Error {
  override readonly name = "PluginHttpError"
  constructor(
    readonly statusCode: 400 | 403 | 404 | 422,
    readonly body: { error: { code: string; message: string } & Record<string, unknown> },
    cause: unknown,
  ) {
    super(body.error.message, { cause })
  }
}

/** Mirrors `ScopeError` (`lib/scopes.ts`) — a refusal shaped to be sent. */
export interface PluginScopeError {
  statusCode: 403
  body: { error: { code: string; message: string; missingScope: string } }
}

// ============================================================================
// tk.workflows — backend/src/lib/workflow-route-access.ts + workflow-access.ts
// ============================================================================

/**
 * Mirrors `LoadedWorkflow` (`lib/workflow-route-access.ts`). `{ ok: false }`
 * means the reply has ALREADY been sent, so a route reads
 * `if (!loaded.ok) return`.
 */
export type PluginLoadedWorkflow =
  | { ok: true; row: Record<string, unknown>; access: WorkflowAccessLevel }
  | { ok: false }

/**
 * Reaching a workflow BY ID, and deciding what this caller may do with it.
 *
 * A plugin that serves routes over workflows must not re-implement any of
 * this: inside a workspace the person entitled to open a workflow is very
 * often not the person who created it, and a query filtered by creator
 * decides that question before asking it. One rule, one place.
 */
export interface PluginWorkflowsToolkit {
  /** Host guards editable-copy permission on every generic audience write. */
  supportsEditableCopySharing?: boolean
  /** Copy-only access: shared + owner opt-in may admit a viewer without
   * granting ordinary workflow access. The returned row is one saved snapshot. */
  loadStudioEditableCopySource?: PluginWorkflowsToolkit["loadWorkflowFor"]
  /** Server-only compatible document transport. The caller MUST authorize the
   * target and validate with its codec. An empty update result means a lost CAS.
   * Additive-optional; older hosts must refuse dependency edits. */
  writeCompatible?(input:
    | { kind: "create"; row: Record<string, unknown> }
    | { kind: "update"; workflowId: string; expectedVersion: number; patch: Record<string, unknown> }
  ): Promise<{ data: Record<string, unknown> | null; error: unknown }>
  /**
   * Mirrors `WORKFLOW_ACCESS_COLS` — the columns a row must carry to be
   * judgeable. A projection one column short is REFUSED (loudly) rather than
   * read leniently, so a plugin appends its own columns to this string
   * instead of writing its own list.
   *
   * Additive-optional with its group (no CONTRACT_VERSION bump).
   */
  accessCols: string
  /**
   * Mirrors `loadWorkflowFor` (`lib/workflow-route-access.ts`), signature for
   * signature. Answers 404 for a caller who may not reach the workflow at all
   * (a 403 there would confirm to a stranger that the id is real) and 403 once
   * they can already see it but need more than they have.
   *
   * Additive-optional with its group (no CONTRACT_VERSION bump).
   *
   * The row comes back AS STORED: saved result ids (placeholder `exec-…` job
   * ids, unlabelled Apply EDL takes) are resolved only when the plugin asks,
   * with `opts.resolveResultIds: true` and `settings` among `cols` — a plugin
   * that hands a canvas's nodes to a client asks; one that only judges or
   * rewrites the row does not pay the jobs lookup. `opts` is additive-optional:
   * an older host ignores it.
   */
  loadWorkflowFor(
    req: FastifyRequest,
    reply: FastifyReply,
    userId: string,
    workflowId: string,
    min: Exclude<WorkflowAccessLevel, "none">,
    cols: string,
    failureMessage: string,
    opts?: { readonly resolveResultIds?: boolean },
  ): Promise<PluginLoadedWorkflow>
  /**
   * Mirrors `canChangeWorkflowVisibility` (`lib/workflow-access.ts`) — may
   * this user change WHO CAN REACH the work? Wider than `edit`: a
   * collaborator saves all day and still may not publish.
   *
   * Additive-optional with its group (no CONTRACT_VERSION bump).
   */
  canChangeVisibility(userId: string, workflowId: string): Promise<boolean>
  /**
   * Mirrors `changesStudioPublishFlag` (`lib/studio-audience.ts`) — would this
   * settings write move either audience lever the free-form column carries?
   * A full-body write that OMITS them erases them, and erasing is a change,
   * so this compares effective state rather than looking for the keys.
   *
   * Additive-optional with its group (no CONTRACT_VERSION bump).
   */
  changesStudioPublishFlag(next: unknown, stored: unknown): boolean
}

// ============================================================================
// tk.entities — backend/src/lib/mcp/tools/_entity-scope.ts
// ============================================================================

/** The four saved-entity tables, named as the tables they are. */
export type PluginEntityTable = "characters" | "locations" | "objects" | "creatures"

/**
 * How much of a library to read, and in what order. REQUIRED, never
 * optional-with-a-default: `listOwned` hands back a resolved array rather
 * than a query, so a caller that forgot to bound the read cannot re-bound it,
 * and an unbounded library read is not something to make writable by omission.
 */
export interface PluginEntityRead {
  orderBy: string
  ascending: boolean
  limit: number
}

export interface PluginEntitiesToolkit {
  /**
   * The caller's own characters / locations / objects / creatures.
   *
   * Every read goes through the app's ONE ownership predicate
   * (`entityOwnerFilter`), applied to the QUERY rather than checked after the
   * fetch, so a row that is not the caller's comes back as zero rows and "not
   * yours" and "does not exist" stay the same answer. Throws on a read error
   * rather than reporting an empty library.
   *
   * ADDITIVE-OPTIONAL as a group (no CONTRACT_VERSION bump).
   */
  listOwned(
    userId: string,
    kind: PluginEntityTable,
    columns: string,
    read: PluginEntityRead,
  ): Promise<Array<Record<string, unknown>>>
}

// ============================================================================
// Services — capabilities a plugin exposes to CORE SEAMS
// ============================================================================

/**
 * The caller's memberships, as the plugin loaded them. Core never interprets
 * these; it passes them to the plugin's own resolvers. Shapes are structural
 * mirrors of the organization tables.
 */
export interface PluginMemberships {
  organizations: Array<{
    orgId: string
    role: "owner" | "admin" | "member"
    /** The MEMBER's standing in the organization. */
    status: "active" | "suspended"
    /** The ORGANIZATION's own status; only `active` ones grant context. */
    orgStatus?: "pending" | "active" | "suspended" | "deleted"
  }>
  workspaces: Array<{
    workspaceId: string
    orgId: string
    role: "admin" | "member"
    status: "active" | "suspended"
  }>
}

/** What `resolveRequestContext` decided about one request. */
export interface PluginRequestContextResult {
  workspaceId?: string
  orgId?: string
  /**
   * Whether `workspaceId` names an ARCHIVED workspace.
   *
   * An archived workspace still resolves — archiving makes it read-only, it
   * does not revoke membership, and someone must still be able to open it and
   * read what is inside. So the flag rides alongside the id rather than
   * turning into a refusal here.
   *
   * Core needs it because "read-only" is enforced in two places that see
   * different things. A browser reading through Supabase meets the row
   * policies, which already cap an archived workspace at view. A REST or SDK
   * caller does not: those routes run with the service role and bypass row
   * policies entirely, so without this flag archiving would be read-only in
   * the browser and read-write through the API — the same workspace giving
   * two different answers about whether it can be written to.
   *
   * Optional-by-absence, like every other member of this contract. A plugin
   * build older than this one never sets it, which core reads as "not
   * archived" — the same permissive answer core gives today, so an older
   * plugin keeps working exactly as it does now rather than failing shut on a
   * field it has never heard of. The enforcement is therefore inert until a
   * plugin supplies the flag.
   */
  archived?: boolean
  /** Present when the request must be refused; core sends it verbatim. */
  reject?: { status: 400 | 403; code: string; message: string }
}

export interface PluginRequestContextInput {
  userId: string
  /** Raw `X-Nodaro-Workspace` value, if the request carried one. */
  headerWorkspaceId?: string
  /** Workspace a personal API token is bound to, if any. */
  tokenWorkspaceId?: string
  /**
   * Identity-establishing routes (`GET /v1/me`, invitation accept, workspace
   * list) treat a STALE header as absent rather than refusing: a client that
   * cached a workspace it has since been removed from must still be able to
   * call the endpoint that would tell it so.
   */
  identityRoute: boolean
}

/**
 * Organization capabilities the core seams reach through
 * `getPluginServices().orgs`. Absent (community/business, or a plugin that
 * predates this member) ⇒ every seam behaves as "no organizations".
 */
export interface PluginOrgsService {
  resolveRequestContext(input: PluginRequestContextInput): Promise<PluginRequestContextResult>
  loadMemberships(userId: string): Promise<PluginMemberships>
  invalidateMemberships(userId: string): Promise<void>
  /** The organizations/workspaces block `GET /v1/me` merges into its payload. */
  me(userId: string): Promise<{
    organizations: unknown[]
    workspaces: unknown[]
    lastWorkspaceId: string | null
  }>

  /**
   * A workspace's settings with the preset inheritance already resolved
   * (workspace override → organization override → kind preset).
   *
   * Core asks rather than reads because the settings tables and the
   * inheritance rule are the plugin's, and a second implementation of that
   * rule in core would be a second answer to the same question.
   *
   * Optional-by-absence like every member here: a plugin build older than this
   * one simply will not have it, so core must check before calling
   * (`orgs?.getEffectiveSettings?.(…)`) and fall back rather than throw.
   */
  getEffectiveSettings?(workspaceId: string): Promise<PresetSettings>

  /**
   * The project new work lands in when a workspace is selected and the caller
   * named none. Null only if the project was deleted out from under the
   * workspace — `create_workspace_with_project` gives every workspace one, and
   * the foreign key is ON DELETE SET NULL. Core's create path must handle the
   * null rather than 500.
   */
  workspaceDefaultProject?(workspaceId: string): Promise<string | null>

  /**
   * May this user move this workflow into this project?
   *
   * The creator may; a workspace admin of BOTH sides may; a personal↔workspace
   * move is treated as "creator only, no admin clause". Core cannot answer
   * this — it turns on memberships and effective settings the plugin owns.
   */
  canMoveWorkflow?(input: CanMoveWorkflowInput): Promise<{ allowed: boolean; reason?: string }>

  /**
   * What this user may do with this workflow — the twin of the SQL
   * `workflow_access()` the row policies use.
   *
   * Core asks rather than computes. The rule reads membership, the
   * workspace's settings inheritance, the caller's collaborator grant and
   * whether the workspace is archived; all four are the plugin's to know, and
   * a second implementation in core would be a third answer to a question
   * that already has two (TypeScript here, SQL in the policies) and a parity
   * test to keep those two honest.
   */
  workflowAccess?(userId: string, workflowId: string): Promise<WorkflowAccessLevel>

  /**
   * The same answer for a caller that already loaded the row.
   *
   * Exists for cost, not convenience: every by-id route loads the workflow
   * anyway, and asking by id would fire a second read on the hottest path in
   * the product.
   */
  workflowAccessFromRow?(userId: string, row: WorkflowAccessRow): Promise<WorkflowAccessLevel>

  /**
   * May this user DELETE it? Deliberately not `access >= edit`.
   *
   * A collaborator with an editor grant may change the work and must never be
   * able to destroy it — the grant was given to help with it, not to end it.
   */
  canDeleteWorkflow?(userId: string, workflowId: string): Promise<boolean>

  /**
   * May this user RUN it? Stricter than editing, because running spends
   * money: `edit` plus ACTIVE membership when the workflow is workspace
   * -scoped. A granted editor who does not belong to the class can change it
   * and cannot start a job the class pays for.
   */
  canRunWorkflow?(userId: string, workflowId: string): Promise<boolean>

  /**
   * May this user change who ELSE the workflow is visible to?
   *
   * Creator, workspace admin, or platform admin — the twin of what
   * `check_workflows_update_allowed` (migration 338) pins for the browser.
   * Deliberately not `access >= edit`: changing the canvas and changing the
   * audience are different powers, and an editor flipping a private workflow
   * to `workspace` would be publishing someone else's work to the class.
   *
   * Core asks rather than assembles because the workspace-admin half is not
   * computable there: an organization owner or admin is an IMPLICIT admin of
   * every workspace beneath it, with no membership row to read.
   */
  canChangeWorkflowVisibility?(userId: string, workflowId: string): Promise<boolean>

  /**
   * May this user hand access to somebody ELSE?
   *
   * Wider than `canChangeWorkflowVisibility` and narrower than `edit`: the
   * creator always, a workspace admin whose `admin_access` reaches `edit`, and
   * an ordinary editor only where the workspace's `collaborators_can_invite`
   * says so. Core cannot derive it — it turns on inherited settings and on
   * implicit memberships — and uses it only to decide which controls to show.
   */
  canShareWorkflow?(userId: string, workflowId: string): Promise<boolean>

  /**
   * Record that a workspace workflow is about to be deleted by someone who is
   * not its creator, and report whether the row was actually written.
   *
   * WRITE-AHEAD, unlike every other entry in the log: core refuses the delete
   * when this resolves false. The row policies admit only the creator, so an
   * admin deleting a member's work goes through the application or nowhere,
   * and the reason that is allowed at all is that the application records it.
   * Audit-after cannot honour that — once the row is gone there is nothing
   * left to refuse.
   *
   * Returning `true` means the entry is durable. Never return `true` on a
   * failed insert to keep a caller moving; the caller is relying on the
   * opposite.
   */
  auditWorkflowDeleted?(input: WorkflowDeletedAudit): Promise<boolean>
}

/** What the audit entry for an admin-side workflow delete has to say. */
export interface WorkflowDeletedAudit {
  /** Who asked for the deletion. Never the creator — that path is not audited. */
  actorId: string
  workflowId: string
  /** Named, because an id in an audit log tells a reader nothing later. */
  workflowName: string
  /** The workflow's workspace; the entry belongs to its organization. */
  workspaceId: string
  creatorId: string
}

/**
 * How much of a workflow one person may reach.
 *
 * Ordered: `none` < `view` < `edit` < `own`. Mirrored in core's
 * `lib/workflow-access.ts`, which is what routes import — this declaration
 * exists so the contract can name it without core importing from the plugin.
 */
export type WorkflowAccessLevel = "none" | "view" | "edit" | "own"

/**
 * The columns the access rule needs off a workflow row a caller already has.
 *
 * Deliberately small: everything else the rule reads (the workspace, the
 * caller's memberships, their grant) is the plugin's to load, and widening
 * this would move that knowledge into core one column at a time.
 */
export interface WorkflowAccessRow {
  id: string
  user_id: string
  workspace_id: string | null
  visibility: string
}

/** Facts `canMoveWorkflow` decides on. Core loads them; the plugin judges. */
export interface CanMoveWorkflowInput {
  userId: string
  workflow: { id: string; userId: string; workspaceId: string | null }
  targetProject: { id: string; userId: string; workspaceId: string | null }
}

/**
 * One named member per capability a core seam can delegate. Mirrors how
 * `PluginEngines` grows: additive-only, optional, never removed or narrowed
 * without a CONTRACT_VERSION bump.
 *
 * `engines` are called by core code that keeps its own orchestration and
 * delegates one computation; `services` are called by core SEAMS that have
 * no behaviour of their own and no-op when the plugin is absent.
 */
/**
 * The entitlements a WORKSPACE payer works under (E2/P14, decision A3): one
 * hard-coded grade — today's business-tier values, watermark off, no personal
 * daily cap. No per-org grades in v1; `organizations` deliberately has no
 * tier column. The literal-typed members make misuse unrepresentable: a
 * workspace context that watermarks or daily-caps cannot even be constructed.
 */
export interface PluginOrgEntitlements {
  watermark: false
  dailyCapCredits: null
  /** TIER_PARALLELISM.business at resolve time (the resolver reads the table). */
  parallelism: number
  /** What tierRestriction / resolution / upload gates compare against. */
  tierForGates: "business"
  freeTierBlocklist: false
  webFreeMode: false
  appCreditsAllowance: false
}

/**
 * One resolved answer per job to "who pays, under which entitlements".
 * Resolved ONCE per lane (per HTTP request; per execution at enqueue),
 * carried explicitly — on `req`, or verbatim on a queue payload (the shape
 * is JSON-safe by construction) — and never re-derived downstream.
 *
 * ABSENT means PERSONAL: a queue payload without the field reads as
 * `{ payer: "user", userId: <payload userId> }`, unconditionally and
 * permanently — old-enqueuer/new-worker and rollback windows depend on it.
 */
export type PluginBillingContext =
  | {
      payer: "user"
      userId: string
      /**
       * Present ONLY on the fallback answer core substitutes when the
       * resolver failed or returned a malformed value — never on a resolved
       * personal context. A spend site may refuse a degraded context where
       * silently charging the member for work they explicitly asked a
       * workspace to pay for would be worse than failing the request.
       */
      degraded?: true
    }
  | {
      payer: "workspace"
      /** The human doing the work — jobs.user_id stays this. */
      userId: string
      workspaceId: string
      orgId: string
      entitlements: PluginOrgEntitlements
      /** Display data only — enforcement is the RPC, atomically. */
      memberCap: number | null
    }

/** What the resolver is told about one request/run. */
export interface PluginBillingResolveInput {
  userId: string
  /** The hook-validated `req.workspaceId`, when the request carried one. */
  explicitWorkspaceId?: string
  /**
   * Client-supplied pre-Zod (`extractWorkflowId`) — UNTRUSTED. The resolver
   * may let the workflow's home workspace pay only through the run predicate
   * (`canRunWorkflow`'s twin), never the read rule.
   */
  workflowId?: string
  isAppRun?: boolean
  /**
   * Internal-secret lane (orchestrator loopback, MCP dispatch). Rung 1 is
   * SKIPPED: the forwarded workspace header IS the parent's resolved answer,
   * and its absence means personal — the parent already decided.
   */
  internal?: boolean
}

/**
 * Payer/entitlement resolution (E2/P14) — the org-billing plugin's seam.
 * Direction: plugin → host (a capability core seams call). The OTHER
 * `billing` in this file — `PluginToolkit.billing` — points the opposite
 * way (host → plugin: Stripe operations for the org billing routes, P13).
 */
export interface PluginBillingService {
  resolve(input: PluginBillingResolveInput): Promise<PluginBillingContext>
  /**
   * P14/W8 — the payer-aware estimate's budget preview: the workspace's
   * remaining headroom for this member, plus a display label. ONE formula,
   * shared with the budget route (the plugin extracts its route-local math
   * into this member). Additive-optional: an older plugin degrades the
   * preview to "workspace pays — no preview" (headroom null), never an
   * error.
   */
  headroom?(workspaceId: string, userId: string): Promise<{ headroomCredits: number; workspaceLabel?: string } | null>
}

/** What a UGC video's planned length and inputs ask the plugin to plan (spec §5.4). */
export interface PluginUgcEstimateInput {
  readonly targetDurationSec: number
  readonly screenshotCount: number
  readonly source: "sampled" | "photo"
  /**
   * ADDITIVE-OPTIONAL — the video's language ("en" | "he"). Absent = English. A language whose clips are
   * cut from one recorded speech answers lane tickets and `lane`.
   */
  readonly language?: string
}

/**
 * A speech-first video's estimate, shaped as the canvas runs it: the three prelude calls (speech, word
 * timings, split) and the finish call, each run once, and `ceilingTickets` — the most clips the rules
 * plan for — beside the estimate's own `tickets`. The host prices the tickets as any canvas clip.
 */
export interface PluginUgcLaneEstimate {
  readonly prelude: ReadonlyArray<{ tool: string; args: Record<string, unknown> }>
  readonly finish: { tool: string; args: Record<string, unknown> }
  readonly ceilingTickets: unknown[]
  /**
   * ADDITIVE-OPTIONAL — the worst case's clips: one ticket list per worst split a take can legally get
   * (every legal split is covered by one: no more clips, none longer). The host prices each and holds the
   * dearest. Absent (an older plugin): the worst case reads `ceilingTickets`.
   */
  readonly worstTicketSets?: unknown[][]
  readonly estimateClipCount: number
  readonly clipCount: number
}

/**
 * The calls a UGC video will make, as the plugin plans them: `tickets` are the
 * builder's per-clip tickets (opaque to the host), `creatorImage` the creator's
 * image call (null for a photo creator) and `creatorChecks` the additive slot
 * for the gender reading on a sampled creator and the photo reading on `photo`.
 */
export interface PluginUgcEstimate {
  readonly tickets: unknown[]
  /** The primary's image call: what a run with no person to ask renders. */
  readonly creatorImage: { tool: string; args: Record<string, unknown> } | null
  readonly creatorChecks?: ReadonlyArray<{ tool: string; args: Record<string, unknown> }>
  /**
   * ADDITIVE-OPTIONAL — every image candidate's call for a sampled creator, the
   * primary (`creatorImage`) first. A run that can ask a person renders each one
   * and runs `creatorChecks` on each, and the person picks; a run that cannot
   * renders `creatorImage` alone. Absent on an older plugin and for a photo:
   * the primary alone, whatever the run.
   */
  readonly creatorCandidates?: ReadonlyArray<{ tool: string; args: Record<string, unknown> }>
  /** ADDITIVE-OPTIONAL — a speech-first video's prelude, finish and ceiling tickets. */
  readonly lane?: PluginUgcLaneEstimate
}

/**
 * The plan schema's line limits, in characters: the most the opening line (`hook`), a beat's line
 * and the closing line may hold.
 */
export interface PluginUgcPlanLineLimits {
  readonly hook: number
  readonly beatLine: number
  readonly closerLine: number
}

/** UGC planning, provided by the plugin (the host prices what it returns with `http.priceUgcCalls`). */
export interface PluginUgcService {
  estimate(input: PluginUgcEstimateInput): PluginUgcEstimate
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it. The plan schema's line limits,
   * read from the plugin's own schema: the host hands them to the editor on the UGC estimate's
   * answer (`/v1/ugc/quote`), so the script editor refuses an over-long line by name, and the app
   * holds no copy of them. Absent on an older plugin: the editor sets no limit, and UGC Clips
   * refuses an over-long line as before.
   */
  planLineLimits?(): PluginUgcPlanLineLimits
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it. The multiple of a clip's expected
   * price a run holds while its clips render (the plugin's re-render factor). The host reads it for
   * every UGC quote and estimate answer, so the hold it states and checks a balance against is the
   * plugin's own and the app holds no copy of it. Absent on an older plugin, or not a finite number
   * of at least 1: the host holds twice the price.
   */
  clipHoldFactor?(): number
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it. How UGC Clip charges its per-take
   * reading (the frame check): `"metered"` — through a metered SIDE hold (`tk.llmBilling.side`),
   * charged its actual, and NOT in the clip's managed reservation; `"fixed"` — today's fixed reading
   * price inside the clip's reservation. The ONE switch both sides read: the host's quote and estimate
   * price the reading as the plugin will charge it, and the plugin's admission decides with the same
   * answer (metered only while `tk.llmBilling.side.available()` too). Absent (an older plugin), or any
   * other answer: `"fixed"`, exactly as today.
   */
  clipReadingMode?(): "metered" | "fixed"
  /**
   * ADDITIVE-OPTIONAL — `?.`-guard it. The model a metered reading runs (the plugin pins it, e.g.
   * `claude-sonnet-5.5`); the quote prices `image-to-text:<model>` on the lane the reading runs
   * (`requireLane: "direct"`, R56). Absent: the host's default image-to-text model.
   */
  clipReadingModel?(): string
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it. The content key the plugin's
   * `/v1/ugc/clip` admits this ticket under, at this Re-render count (`nonce`) and run key (none for an
   * editor run): the key a UGC Clip job's `idempotency_key` carries as `<key>:<attempt>`. The host's
   * quote reads it to check a clip claimed as reused (`ee/lib/ugc-clip-reuse-check.ts`) and holds no
   * copy of how it is made. Null when the ticket is not one the route can admit. Absent on an older
   * plugin (or with no plugin): the host checks no claim and prices every clip in full.
   */
  clipContentKey?(ticket: unknown, nonce: number, runKey?: string): string | null
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — an older host never asks it. The catalog video
   * model ids (`MODEL_CATALOG` keys) UGC Clip renders its clips with. Read ONCE, when the plugins
   * load (`private-plugins/ugc-clip-ceiling-registry.ts`): the longest clip those models declare
   * (their catalog `durations`) is the length a quote and a listing plan each UGC Clip at, before it
   * runs, for a step priced by the length it is handed (Trim, Loop, Combine Videos, Video SFX …),
   * and the editor is told it through `GET /v1/surface/availability`. A run is never priced from it:
   * holds and charges measure the real clip. An id that is not a catalog video model declaring a clip
   * length is ignored, with one warning naming it. Absent, a throw, not a list, or a list with no
   * usable id: nothing is registered, and every UGC Clip is planned at the longest clip any catalog
   * video model declares (decided 2026-12-09).
   */
  clipModels?(): readonly string[]
}

export interface PluginVideoAssemblyInput {
  jobId: string
  jobType: "generate-video-pro" | "edit-video-pro"
  userId: string
  shouldWatermark: boolean
  attemptId: string
  clips: Array<{ segment: number; url: string }>
  canvas?: { width: number; height: number }
  retainedCuts?: { headUrl?: string; tailUrl?: string }
}

export interface PluginServices {
  /** Finish a previously delivered set of clips using local media operations. */
  videoAssemblyRecovery?: {
    assemble(input: PluginVideoAssemblyInput): Promise<{ videoUrl: string }>
  }
  /** The words beside each price of the admin price sheet (`capabilities.adminPriceSheetBeside`). Display only. */
  priceSheet?: PluginPriceSheetService
  /** Public read projection for extension documents. Called only after the
   * host's share-by-link authorization. Null means unsupported; never return
   * raw authoring state as a fallback. Pure: no jobs, storage or writes. */
  publicWorkflow?: {
    project(input: { id: string; name: string; nodes: unknown[]; edges: unknown[]; settings: Record<string, unknown> }):
      { nodes: unknown[]; edges: unknown[]; settings: Record<string, unknown> } | null
  }
  orgs?: PluginOrgsService
  /**
   * Payer/entitlement resolution (E2/P14). Optional-by-absence like every
   * member here: an older plugin build simply has no workspace payers.
   */
  billing?: PluginBillingService
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * UGC video planning (spec §5.4).
   */
  ugc?: PluginUgcService
  /** Model-policy enforcement — narrowed when the policy seam lands. */
  policy?: unknown
  /** Live-document writer — narrowed when the collaboration seam lands. */
  collab?: unknown
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * The free signup grant's decision (see `PluginSignupGateService`).
   */
  signupGate?: PluginSignupGateService
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * House models: models a deployment offers under its own label. The plugin
   * owns the upstream (its client, its key, the request, the result parsing and
   * the rates); core owns the job (hold, queue, checkpoint, poll loop, reconcile,
   * finalize, commit, refund) and treats the upstream as an opaque task
   * (`lib/house-models.ts`, docs/design/house-models.md).
   */
  houseModels?: PluginHouseModelsService
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — `?.`-guard it.
   * Alternate routes: a deployment may run a prepared video generation through
   * another upstream it owns, at the same price to the person. The plugin owns
   * the rule (which runs it takes), the upstream and its key; core owns the job
   * (claim, checkpoint, poll loop, recovery, fallback to the default route,
   * finalize). Absent ⇒ every run takes the default route, with no read and no
   * log (`lib/alternate-route.ts`, docs/design/alternate-routes.md).
   */
  alternateRoutes?: PluginAlternateRoutesService
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — an older host never asks it.
   * The content check: a checker the platform asks before a request is sent
   * to a supplier and before a result is delivered (`content-check-contract.ts`,
   * host side `lib/content-check.ts`). The loader registers it in every process
   * that loads plugins; a malformed one is refused with a log, never a load
   * failure. Absent ⇒ no check is ever run, with no read and no log.
   */
  contentChecker?: ContentChecker
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — an older host never reads it.
   * The names Admin → Content Check shows for the suppliers, by supplier id
   * (`ContentCheckSupplier`): this repository names none of them beyond a
   * neutral label. Each name is 1 to 60 characters of plain text, with no
   * control, line-separator or bidirectional embedding, override or isolate
   * character; an entry for an unknown supplier, or one that is not such a
   * name, is dropped with a log (never a load failure). Absent ⇒ the neutral
   * labels.
   */
  contentCheckSupplierLabels?: Readonly<Partial<Record<ContentCheckSupplier, string>>>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump) — an older host never reads it.
   * The names of the providers and suppliers this plugin talks to (a name, or
   * a host such as `api.example.com`): where the deployment hides its provider
   * details (`features.providerDetailsHidden`), the host replaces them in the
   * text it serves — a failure sentence, a node's error — as it does the
   * providers it knows itself (`lib/provider-names.ts`). This repository names
   * none of them. Each is 2 to 60 characters of plain text; anything else is
   * dropped (never a load failure). Read once at load.
   */
  providerNames?: readonly string[]
}

// ============================================================================
// Alternate routes — a prepared video run sent through another upstream
// ============================================================================

/**
 * One prepared video run, as core offers it: built from the default route's
 * request once ALL preparation is done (prompt policies applied, references
 * sized and re-encoded, the request's shape decided). Media URLs are this
 * install's own stored files. Reference tokens in `prompt` are `@image_N` /
 * `@video_N`. A request key core does not map makes the run "not offered".
 */
export interface PluginAlternateRouteRequest {
  jobId: string
  /**
   * The job type of the row the run is held on (`AlternateRouteJobType`). An
   * older host sends only the image-to-video and text-to-video lanes; a V2 host
   * (`tk.capabilities.alternateRouteV2`) every lane that sends a video model
   * (extend, lip-sync, voiced video, entity motion, the draft finalize's
   * video upscale). Read unknown values as "not mine".
   */
  jobType: AlternateRouteJobType
  /**
   * ADDITIVE-OPTIONAL. The service the run belongs to, as the admin setting
   * names it: the parent job's type for a plugin's child job (cast-swap,
   * generate-video-pro, ugc, …), else the platform lane (the job type).
   * Absent on an older host.
   */
  service?: string
  /**
   * ADDITIVE-OPTIONAL. "generate" (absent = generate on an older host) or
   * "draft-finalize": the 1080p finalize of a draft THIS route made, whose own
   * task reference is `draftRouteTaskRef`; prompt and media fields are then
   * the draft's as recorded, for information only.
   */
  kind?: "generate" | "draft-finalize"
  /**
   * ADDITIVE-OPTIONAL. For `kind: "draft-finalize"`: the route's own task
   * reference of the draft (what `start` returned for it, without the host's
   * `alt:` prefix). Never a default-upstream task id.
   */
  draftRouteTaskRef?: string
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). For `kind: "draft-finalize"`: the route id the draft itself ran on,
   * so a platform-priced full render (`platformRoute`) goes to the supplier that made the draft.
   */
  draftRouteId?: string
  /** The catalog model id the run was priced on. */
  model: string
  /** The job's parent (read from `jobs.parent_job_id`), or null for a job run on its own. */
  parent: { jobId: string; jobType: string } | null
  referenceTaskType?: string
  resolution?: string
  draft: boolean
  outputFormat?: "mov"
  prompt: string
  aspectRatio?: string
  durationSec?: number
  generateAudio?: boolean
  referenceImageUrls: readonly string[]
  referenceVideoUrls: readonly string[]
  referenceAudioUrls: readonly string[]
  firstFrameUrl?: string
  lastFrameUrl?: string
  /**
   * ADDITIVE-OPTIONAL (V2). The MEASURED lengths of `referenceVideoUrls`, in
   * order, as the platform probed them (NaN-free; a clip it could not read is
   * left out of the request instead). Set when the platform has them.
   */
  referenceVideoDurationsSec?: number[]
  /** ADDITIVE-OPTIONAL (V2). The output length the run asks for, in seconds (the priced length; Auto = the model's longest). */
  outputSec?: number
  /**
   * ADDITIVE-OPTIONAL. In-between frames the run pins inside the clip, in
   * order: each picture's link and the second (from the clip's start) it is
   * pinned at. Absent on an older host and on a run with none. A route that
   * does not take them refuses the request (`explain`), and the run stays on
   * the default route.
   */
  keyframes?: ReadonlyArray<{ url: string; atSec: number }>
}

/**
 * Why `start` refused. `created` is what the plugin knows of the upstream:
 *   - "none": refused before a task existed;
 *   - "unknown": no answer (a timeout) — a task may exist and be billed.
 * Never retry an unknown create. Admin-routed jobs never change suppliers.
 * A rejection without this shape is read as "unknown".
 */
export interface PluginAlternateRouteStartError {
  created: "none" | "unknown"
  message: string
  retryAfterMs?: number
  /**
   * ADDITIVE-OPTIONAL (proposed with V2). A machine reason for the refusal.
   * `"insufficient_balance"`: the route's prepaid account cannot hold the run
   * (the upstream answered 402); with `created: "none"`. A V2 host raises a
   * distinct alert for it, so it is never read as a model failure.
   * "refused": refused before anything existed; "unknown": no answer. A host
   * reads any other value as "unknown".
   */
  code?: "refused" | "insufficient_balance" | "unknown"
}

export type PluginAlternateRoutePoll =
  | { state: "running"; nextPollMs?: number }
  | {
      state: "done"
      resultUrl: string
      /**
       * The task's verified bill, in USD: a V2 host settles a routed run's
       * charge from it, and from nothing else. Absent: the settlement stays
       * pending.
       */
      providerCostUsd?: number
      /**
       * ADDITIVE-OPTIONAL. What `providerCostUsd` is: "receipt", a money amount
       * the upstream reported for the task; "billed-seconds", the seconds the
       * upstream's own record says it billed (`billedSec`) at the route's
       * agreed rate. Both are a verified bill. Absent with a
       * `providerCostUsd`: read as "receipt".
       */
      costBasis?: "billed-seconds" | "receipt"
      /** A rate-table estimate from observed usage. Recorded; never a bill, and never settled from. */
      estimatedCostUsd?: number
      providerMs?: number
      /** ADDITIVE-OPTIONAL (V2). The seconds the upstream billed (compared with the admission quote's). */
      billedSec?: number
      /**
       * ADDITIVE-OPTIONAL (V2). When the upstream's own record says the task
       * finished (an ISO timestamp). The host counts the task's bill on that
       * day in its daily reconciliation against `spend()`; absent, it uses the
       * time it first read the task done.
       */
      completedAt?: string
    }
  /**
   * Ended without a result and NOT charged (a refusal included). Admin-routed jobs never fall back.
   * `message` is the route's words, for logs only. `code` is a stable class: "failed" | "expired", or
   * "content_refused" (ADDITIVE): a `failed` task the route refused for its content. The host then fails the job
   * with its own content-refusal sentence and hint, classified from `message`, which is never shown
   * (lib/routed-content-refusal.ts).
   */
  | { state: "failed" | "expired"; message: string; code?: string }
  /** This process cannot read that task (no key here): core leaves the job alone for a process that can. */
  | { state: "unreadable" }

export interface PluginAlternateRoutesService {
  /** The internal frame-sheet writer, only on deployments that selected it. */
  remixShots?(input: {
    model: "gpt-6.2-sol"; system: string; text: string; images: string[]; maxTokens: number
  }): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number }; providerCost: number } | "blocked" | null>
  /** Optional one-shot recovery for a worker's photo labels after the direct account refused. */
  photoLabels?(input: {
    model: "gemini-3.8-flash"; system: string; text: string; images: string[]; maxTokens: number
  }): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number }; providerCost: number } | null>
  /**
   * Pure and synchronous: the plugin's switch and rules. A route id, or null for "not mine".
   *
   * Two kinds of consult (a V2 host):
   *   - LEGACY: no routing policy has ever been saved in this environment
   *     (once an admin saves one, even one that leaves every model on the
   *     default route, this consult never happens again for a routable
   *     model: the saved choice is the only thing that routes). Only
   *     the image-to-video and text-to-video lanes ask, at run time, with the
   *     prepared request exactly as an older host builds it — `service` and
   *     `kind` are ABSENT. A yes runs at the default price with today's
   *     fallback.
   *   - ADMIN-ROUTED: the setting routes the model (and service) here. Asked
   *     ONCE, at admission, before credits are held, with the request as it is
   *     known there (`service` and `kind` always set; media URLs as the person
   *     gave them, before re-encoding). A yes is stored on the job and held
   *     from `quote()`; the run is never asked again and never falls back. A
   *     null refuses that request without selecting a different supplier.
   */
  accepts(req: PluginAlternateRouteRequest): { routeId: string } | null
  /**
   * Submits the run, once per job (core holds the job before calling). Resolves
   * with an opaque task reference; rejects with a `PluginAlternateRouteStartError`.
   * `plannedCostUsd` is an estimate only; it never replaces a monetary receipt.
   */
  start(
    routeId: string,
    req: PluginAlternateRouteRequest,
    ctx: { jobId: string },
  ): Promise<{ taskRef: string; plannedCostUsd?: number }>
  /** One status read. An upstream failure is RETURNED; a throw means the read itself failed (core reads again). */
  poll(routeId: string, taskRef: string): Promise<PluginAlternateRoutePoll>
  /**
   * ADDITIVE-OPTIONAL. The supplier this route runs on, as a job records the
   * provider that made it (`jobs.provider`, beside `kie`, `fal`, `replicate`):
   * a short lowercase slug. Absent (an older plugin) or not a plain slug, the
   * host records `alternate` (lib/alternate-route-request.ts `routedProviderUsed`).
   */
  readonly providerName?: string
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). The supplier a given route
   * id runs on, as a job records it (`jobs.provider`): a short lowercase slug,
   * for a service whose route ids do not all run on one supplier. Asked with
   * the route id a job ran on when its result is recorded. Undefined, a throw,
   * or not a plain slug: `providerName` is recorded, as before. Absent (an
   * older plugin): `providerName`. Pure and synchronous.
   */
  providerNameOf?(routeId: string): string | undefined
  /**
   * ADDITIVE-OPTIONAL (V2). What a run on this route costs, in USD (the unit
   * of `quote`), per listed platform price id — same grammar as the default
   * rows (`seedance-2-5:8s:720p`, `…-ref`, extend and draft-finalize rows).
   * The host turns each into credits with the ONE rule it uses for a quote
   * and a settlement, and keeps them in a table of their own (never over a
   * default price). For LISTINGS only (model lists, "from" prices): a run is
   * held from `quote` and charged from what the task billed. Pure; never
   * throws. Its presence is how the host knows this service speaks V2.
   */
  prices?(): ReadonlyArray<{ id: string; usd: number }>
  /**
   * ADDITIVE-OPTIONAL (V2). The route's own billing rule applied to `req`:
   * the seconds it would bill and their USD cost. A V2 host holds a routed
   * run's credits from this (through the same USD → credits rule behind the
   * default prices, then the markup) and settles from the finished task's
   * `providerCostUsd`. Pure and synchronous; never throws. Null = this request
   * cannot be quoted (the host then refuses to admit it on the route: 503
   * `route_cannot_take_request`, reason `unavailable`). `prices()` is for listings only.
   */
  quote?(req: PluginAlternateRouteRequest): { billedSeconds: number; usd: number } | null
  /** A pricing-only plan: no prompts or invented media URLs; never submits a task. */
  quotePlan?(plan: {
    model: string
    service: string
    resolution: string
    outputSec: number
    referenceVideoDurationsSec: readonly number[]
    referenceTaskType?: "edit" | "extend" | "reference"
    draft?: boolean
    generateAudio?: boolean
  }): { routeId: string; usd: number; billedSeconds: number } | null
  /**
   * ADDITIVE-OPTIONAL (V2). Whether this route knows `model` at all (the
   * admin page greys out a model it cannot take, and the host refuses to
   * route one). Pure; never throws. Absent = the models `prices()` names.
   */
  capable?(model: string): boolean
  /**
   * ADDITIVE-OPTIONAL (V2). Why `accepts` would refuse `req`: a stable
   * kebab-case code (e.g. "adaptive-without-first-frame"), or null when it
   * would accept. Pure; never throws. The host records it beside a refused
   * request (Admin → Video route's coverage). Absent: the
   * host records only that the route declined.
   *
   * The code is never shown. The host tells the person why in its own words
   * (`route_cannot_take_request`, lib/video-route-refusal.ts) for these codes:
   * "draft-edit" (a draft that is an edit or an extension);
   * "unpriced-missing-reference-lengths" and "reference-lengths-mismatch" (a
   * reference video that could not be read); "resolution-not-offered",
   * "duration-out-of-range", "reference-video-length-out-of-range" and
   * "reference-videos-too-long" (a size or length not offered). Any other
   * code reads as the generic refusal.
   *
   * A draft's finish (`kind: "draft-finalize"`) refused at a size the route
   * takes at 1080p is refused as that size not offered (lib/route-draft-finish.ts),
   * and "finalize-4k-draft-too-long" (a 4K finish of a draft longer than the
   * route finishes at 4K) names the longest it does, which the host reads
   * from `accepts` at each length a finish is sent with (decided 2026-12-23):
   * `accepts` must refuse such a finish by its `outputSec` alone.
   */
  explain?(req: PluginAlternateRouteRequest): string | null
  /**
   * ADDITIVE-OPTIONAL (V2). The route's prepaid account right now: what it
   * can still spend and what running tasks hold. Null when it cannot be read.
   * Never throws.
   */
  account?(): Promise<{ availableUsd: number; heldUsd: number; observedAt: string } | null>
  /**
   * ADDITIVE-OPTIONAL (V2). What the upstream itself reports as spent since
   * `sinceIso` (an ISO timestamp), and the video seconds it billed. Null when
   * it cannot be read. Never throws.
   */
  spend?(sinceIso: string): Promise<{ actualUsd: number; videoSeconds: number | null } | null>
  /**
   * ADDITIVE-OPTIONAL. What this route takes TODAY with no routing policy
   * saved (the legacy consult): each model and service it runs on its own
   * rules. `service` is the job type of a platform video lane, or of the
   * plugin feature whose steps it takes. The Admin
   * page shows these as on the alternate route today and pre-fills an
   * environment's FIRST save with them, so saving a policy does not silently
   * move that traffic to the default route. Display and pre-fill only:
   * nothing is routed from it. Pure and synchronous; never throws. Absent:
   * the host cannot know, and the page says so before the first save.
   */
  legacyRouting?(): ReadonlyArray<{ model: string; service: string }>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). The service's own choice to
   * run a request on this route at the PLATFORM's price. Asked once per job,
   * right after its credits are held exactly as a default-provider run's, for
   * a routable video model the saved routing policy keeps on the default
   * route (a model the policy routes is priced on the route, as above, and is
   * never asked here). `platformBase` is what that hold is built on: its base
   * credits before markup, and their USD value at the platform's one rule.
   * A `{ routeId }` is stored on the job, signed (`priceMode: "platform"`): the
   * run goes to this route; the hold and the charge stay the default ones; the
   * route's bill is recorded as a cost only; a run the route ends without a
   * result fails and is refunded, as a routed run does. Null keeps the run on
   * the default provider. Pure and synchronous; a throw reads as null. An
   * older host never asks.
   *
   * ADDITIVE (`PluginPlatformRouteAnswer`), on a host that reads them:
   *   - `{ routeId, waitMinutes }`: as `{ routeId }`, and while the route has
   *     no room (a start refused before a task existed, or a task that ended
   *     `code: "busy"`), the run stays on this route and is started again until
   *     `waitMinutes` have passed since the first such answer; then the job
   *     fails with the host's "try again later" sentence, refunded. At most 30
   *     minutes are waited (a larger value reads as 30); a value that is not a
   *     positive number reads as no wait (today's retries).
   *   - `{ refuse: true }`: the request is not run at all. The hold is
   *     released and the job fails with the host's `route_cannot_take_request`
   *     sentence (reason `unavailable`: "try again later"); a caller waiting on
   *     the admission is answered with that refusal (503).
   */
  platformRoute?(ask: PluginPlatformRouteAsk): PluginPlatformRouteAnswer | null
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). True when `platformRoute` takes a Seedance draft at the platform's
   * price AND binds its full render (`kind: "draft-finalize"` with `draftRouteId`) to the supplier that made the
   * draft, judged against the full render's own platform base and refused (never the default provider) when that
   * supplier cannot take it. Absent or false: the host never sends a draft to `platformRoute`, as before.
   */
  readonly platformRouteDrafts?: boolean
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). Whether `platformRoute` would
   * ever take a run of `model` (a catalog model id) right now. Asked before
   * anything about the job is read; false and the job is never read for this
   * route and `platformRoute` is not asked. Pure and synchronous; a throw reads
   * as false. Absent: every routable model is asked, as before.
   */
  platformRouteWanted?(model: string): boolean
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump; decided 2026-12-21). Whether
   * this service runs `model` here, now: a catalog model served only by a
   * route (`routeOnly`), which has no default provider at all
   * (docs/design/alternate-routes.md, "Models served only by a route"). The
   * service decides from its own state (its tables, its key, its own
   * settings); no routing setting has to be saved on the host for it. Asked
   * only for such models, on every model read (listings, menus, tools, every
   * run's availability check). Pure and synchronous; a throw reads as false.
   * Absent: no such model is served here.
   *
   * A `true` is a promise the host relies on, so the service must also:
   *   - video: answer `platformRoute` with a route id for every request of the
   *     model it takes (whatever any saved routing says), and `platformRouteWanted`
   *     (when present) true; the host holds the run at the platform's own
   *     price for the model and stores that decision, and any other answer
   *     fails the run with its hold returned (there is no other provider);
   *     answer `capable(model)` true, and `routeChoices(model)`, when present,
   *     with `exclusive: true` (the host treats it as exclusive regardless);
   *   - image: answer `platformRouteImage` with a route id likewise, and
   *     `platformRouteImageWanted` (when present) true;
   *   - take the request in `start` / `startImage` as the host builds it for
   *     such a model (the route request's own fields; no default request
   *     exists to mirror);
   *   - answer `accepts` true again for the same request on a later send of
   *     the same job (`routeJob.send: 2`: a voiced run's plain clip, the
   *     retry with a reworded prompt after a copyright refusal), whose
   *     request differs only in its prompt or, on a voiced run, in its voice
   *     track: such a send declined fails the run with its hold returned;
   *   - never be asked to run one where no route decision exists: the host
   *     refuses before any hold every step it does not send through the route
   *     (a lip sync, an extend, an edit, a pro run, a character's or a
   *     location's picture, `tk.providers.generateImage`) and every setting
   *     its route request has no field for (backend lib/route-only-gate.ts).
   * The host also requires the send and admission members themselves (`start`,
   * `poll` and `platformRoute` for a video model; `startImage`, `pollImage`
   * and `platformRouteImage` for an image model) before it reads a `true`.
   */
  servesRouteOnly?(model: string): boolean
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). After a job this route ran at
   * the platform's price has its charge committed: what the person was charged
   * and what the route billed for it. May be called again for the same job
   * (`jobId` keys it). Best effort: the charge never waits on it. Never throws.
   */
  platformSettled?(report: PluginPlatformSettledReport): void | Promise<void>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump; `tk.capabilities.platformRunReports`).
   * A job the service watched (`PluginPlatformRouteWatchAnswer`, from
   * `platformRoute` or `platformRouteImage`) failed on the default provider
   * for a reason of the provider's own. A report only: called after the
   * failure is written, never awaited past a short limit, and nothing the
   * service answers or throws changes the job, its refund or its message.
   * Sent only by the failure write that flipped the job to failed, so once
   * per job (key it by `jobId` all the same). Only the environment that
   * admitted the job reports it.
   */
  platformRunFailed?(report: PluginPlatformRunFailedReport): void | Promise<void>
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). What a routable video model
   * (`model`, a catalog model id) can be offered, answered from the service's
   * own snapshot of its settings: the values of each setting that NO path of
   * the model's routing can serve (`cannotServe`), and what happens to a
   * route-priced request the route declines (`exclusive`).
   *
   * `cannotServe`: whenever the service answers for a model, the host hides
   * every value it names from the model's choices on every surface (the
   * editor's dropdowns and quick strips, published apps and their input lists,
   * `/v1/models`, MCP `list_models`, quotes), whatever `exclusive` says, and
   * refuses a request that still asks for one before anything is held (422
   * `route_cannot_take_request`, reason `choice_not_offered`, naming the
   * choice). It is never changed to another value, and a published app follows
   * the live answer (nothing is frozen at publish). Name only the values no
   * path can serve: a path that ends on the default provider serves every value
   * the default provider offers, so a model whose fallback is the default
   * provider is answered with none, and a model whose route sends one size to
   * the default provider names the values neither path serves, never that size.
   *
   * `exclusive` has one job: `true` refuses a request the saved policy routes
   * here that the route declines; `false` runs it on the default provider at
   * the default price (`accepts` null, or a setting the host never sends a
   * route), held, listed and quoted as an unrouted request (no decision
   * stored). A route that is gone or cannot take the model still refuses, as
   * before. With no answer for a model, nothing is hidden and a declined
   * request is refused, as before.
   *
   * The values are named in the host's words (`@nodaro/render-rules`
   * `route-choices.ts`): `mode` (catalog modes: `t2v`, `i2v`, `v2v`, `extend`,
   * `lip-sync`), `input` (`first-frame`, `last-frame`, `reference-image`,
   * `reference-video`, `reference-audio`, `keyframes`), `resolution`
   * (`"1080p"`), `duration` (whole seconds; `"auto"` or `-1` for Auto),
   * `aspectRatio` (`"21:9"`), `sound` (`true` / `"on"`: sound cannot be served;
   * `false` / `"off"`: a silent video cannot), `referenceTaskType` (`"edit"`). A
   * setting or value the host does not know is ignored. Only a generation run
   * (image-to-video, text-to-video) is judged on its settings; an edit, an
   * extend, a lip sync and a voiced run are judged by their mode alone, and a
   * draft's finalize by its 1080p.
   *
   * Pure and synchronous; asked for routable video models only. Null, a throw,
   * an answer without a boolean `exclusive`, or absence (an older plugin):
   * nothing is said of the model (nothing hidden, no fallback).
   */
  routeChoices?(model: string): PluginRouteChoices | null
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). Asked at the default
   * provider's send of a routable video model, after the route did not take
   * the request (no decision, a decision that stepped aside, a plugin's
   * segment sent without a routed hold, a recovery's resend): may the default
   * provider run it? `true` sends it. `false` stops the send before anything
   * is created upstream; the job (or the plugin's segment) fails with "try
   * again later" and its hold is returned (lib/default-run-gate.ts). `null`,
   * any other answer or a throw (nothing known) stops it too, as a retryable
   * failure: the last attempt fails the job with its hold returned. Absence
   * (an older plugin, no router) sends it, as before. Pure and synchronous;
   * asked for routable video models only.
   */
  defaultRunAllowed?(ask: PluginDefaultRunAsk): boolean | null
  /**
   * ADDITIVE-OPTIONAL. A reference figure for one price id, in base credits
   * (the unit of a price-list row, before markup), that the admin price sheet
   * shows beside the row's price (`GET /v1/admin/model-pricing/sheet`,
   * `floorCredits`). Display only: no save is refused or changed by it.
   *
   * Pure and synchronous; asked for each row of the price list. Null, a throw,
   * or anything but a finite number of 0 or more: nothing is shown for that id.
   */
  priceFloor?(priceId: string): number | null

  // ── Images (ADDITIVE-OPTIONAL, `tk.capabilities.alternateImageRoute`) ──
  // One image per request (lib/image-route.ts, docs/design/alternate-routes.md
  // "Images"). A host reads these only when `startImage` and `pollImage` are
  // both functions; with them absent no image job is read or written. Every
  // pure member: a throw reads as null.

  /**
   * ADDITIVE-OPTIONAL. Pure and synchronous: whether this route runs `req` at
   * the ROUTE's price. Asked once per job, at admission, before credits are
   * held, with the request as the job states it. A `{ routeId }` with a usable
   * `quoteImage` is stored on the job, signed (`priceMode: "route"`): the job is
   * held at the quote, marked up as the host marks up any base, and charged as
   * held; the run goes to this route and never to the default provider (a run
   * the route ends without a result fails and is refunded). Null leaves the
   * job on the default path (where `platformRouteImage` may still take it).
   */
  acceptsImage?(req: PluginAlternateImageRequest): { routeId: string } | null
  /**
   * ADDITIVE-OPTIONAL. Why `acceptsImage` would decline `req`: a stable
   * kebab-case code, or null. Recorded beside the decision for admins and
   * logs; never shown to the person. Pure; never throws.
   */
  explainImage?(req: PluginAlternateImageRequest): string | null
  /**
   * ADDITIVE-OPTIONAL. What this route charges for `req` (one image), in USD.
   * Pure and synchronous; never throws. Null: not quotable (a route-priced
   * admission then leaves the job on the default path).
   */
  quoteImage?(req: PluginAlternateImageRequest): { usd: number } | null
  /**
   * ADDITIVE-OPTIONAL. Submits the image, once per job (the host claims the
   * job before calling). Resolves with an opaque task reference; rejects with a
   * `PluginAlternateRouteStartError` (`created` as for video: "unknown" means
   * a task may exist and is never resent). `plannedCostUsd` is an estimate only.
   */
  startImage?(
    routeId: string,
    req: PluginAlternateImageRequest,
    ctx: { jobId: string },
  ): Promise<{ taskRef: string; plannedCostUsd?: number }>
  /** ADDITIVE-OPTIONAL. One status read; an upstream failure is RETURNED, a throw means the read itself failed. */
  pollImage?(routeId: string, taskRef: string): Promise<PluginAlternateImagePoll>
  /**
   * ADDITIVE-OPTIONAL. The service's own choice to run an image on this route
   * at the PLATFORM's price. Asked once per job, right after its credits are
   * held exactly as a default-provider run's (never for a job `acceptsImage`
   * took). `platformBase` is what that hold is built on: base credits before
   * markup, and their USD value at the platform's one rule. A `{ routeId }` is
   * stored on the job, signed (`priceMode: "platform"`): the run goes to this
   * route; the hold and the charge stay the default ones; the route's bill is
   * the job's recorded cost only. Null keeps the run on the default provider.
   * Pure and synchronous; a throw reads as null.
   *
   * ADDITIVE (`PluginPlatformRouteAnswer`, as `platformRoute` answers), on a
   * host that reads them (an older host reads a route id alone, and any other
   * answer as null):
   *   - `{ routeId, waitMinutes }`: as `{ routeId }`, and while the route has
   *     no room (a start refused before a task existed, or a task that ended
   *     `code: "busy"`), the run stays on this route and is started again until
   *     `waitMinutes` have passed since the first such answer; then the job
   *     fails with the host's "try again later" sentence, refunded. At most 30
   *     minutes are waited (a larger value reads as 30); a value that is not a
   *     positive number reads as no wait (today's behaviour: a refused start
   *     takes the default provider, a busy task fails the job, refunded).
   *   - `{ refuse: true }`: the request is not run at all. The hold is
   *     released and the job fails with the host's `route_cannot_take_request`
   *     sentence (reason `unavailable`: "try again later"); a caller waiting on
   *     the admission is answered with that refusal (503).
   *   - `{ refuse: true, reason }` (ADDITIVE-OPTIONAL, `PluginImageRouteRefusalReason`):
   *     the same, said with that reason's sentence and status, as a video
   *     refusal of that reason is: `choice_not_offered` is a 422 with the
   *     host's "a setting of this request isn't available for this model right
   *     now" sentence, nothing charged. Any other string reads as `other` (so
   *     no sentence speaks of a video); no reason reads as `unavailable`
   *     (today's answer).
   */
  platformRouteImage?(ask: PluginPlatformRouteImageAsk): PluginPlatformRouteImageAnswer | null
  /**
   * ADDITIVE-OPTIONAL (no CONTRACT_VERSION bump). Whether `platformRouteImage`
   * would ever take an image run of `model` (a catalog model id: the id the job
   * is priced on, or the model its send names) right now. Asked before
   * anything about the job is read; false for every model the job may be sent
   * as, and the job is never read for this route and `platformRouteImage` is
   * not asked. Asked again with the request's own `model` once the job is read.
   * Pure and synchronous; a throw reads as false. Absent: every image model the
   * send hook sends is asked, as before.
   */
  platformRouteImageWanted?(model: string): boolean
  /**
   * ADDITIVE-OPTIONAL. After a job this route ran (either price mode) has its
   * charge committed: what the person was charged and what the route billed.
   * May be called again for the same job (`jobId` keys it). Best effort: the
   * charge never waits on it. Never throws.
   */
  platformSettledImage?(report: PluginImageRouteSettledReport): void | Promise<void>
}

/** A setting `PluginAlternateRoutesService.routeChoices` may name. */
export type PluginRouteChoiceSetting = "mode" | "input" | "resolution" | "duration" | "aspectRatio" | "sound" | "referenceTaskType"

/** What `PluginAlternateRoutesService.defaultRunAllowed` is asked with. */
export interface PluginDefaultRunAsk {
  /** The catalog model id of the send. */
  readonly model: string
  /** The service the run belongs to (the parent job's type for a plugin's segment or child job, else the lane); absent when the host cannot tell. */
  readonly service?: string
  /** The request as the host would offer it to a route, built from the prepared body; null when the body has a setting a route request cannot carry. */
  readonly request: PluginAlternateRouteRequest | null
}

/** What `PluginAlternateRoutesService.routeChoices` answers for one model. */
export interface PluginRouteChoices {
  /** True: a route-priced request the route declines is refused. False: it runs on the default provider at the default price. */
  readonly exclusive: boolean
  /** The values of each setting no path of the model's routing can serve (hidden whenever answered; empty when the default provider is its fallback). */
  readonly cannotServe: Readonly<Partial<Record<PluginRouteChoiceSetting, ReadonlyArray<string | number | boolean>>>>
}

/**
 * One image request, as the host offers it to a route. At admission it is
 * built from the job's stated inputs; at the send, from the default
 * provider's prepared request (prompt as sent, input images in a format the
 * default provider takes, stored on this install). A request whose job has a
 * setting this shape cannot carry is never offered. Read an unknown `jobType`
 * as "not mine".
 */
export interface PluginAlternateImageRequest {
  readonly jobId: string
  /** "generate-image" | "image-to-image" | "edit-image" today. */
  readonly jobType: string
  /** The catalog model id the job was priced on. */
  readonly model: string
  readonly prompt: string
  readonly resolution?: string
  readonly aspectRatio?: string
  readonly quality?: string
  /** The input images in the order the default provider sends them (a source first, then references). */
  readonly inputImageUrls: readonly string[]
  /** An inpainting mask aligned to the first input image (white = change). */
  readonly maskUrl?: string
  /** "jpg", "webp", "gif", "svg", …; absent = the model's default (PNG). */
  readonly outputFormat?: string
  /** e.g. "transparent"; absent = the model's default. */
  readonly background?: string
}

export type PluginAlternateImagePoll =
  | { state: "running"; nextPollMs?: number }
  | {
      state: "done"
      resultUrl: string
      /** The task's own cost in USD, as the upstream reported it: recorded as the job's provider cost. */
      providerCostUsd?: number
      providerMs?: number
    }
  /**
   * Ended without a result and NOT charged. `message` is the route's words, for
   * logs only. `code` "content_refused": refused for its content (the host
   * fails the job with its own content-refusal sentence). `code` "busy": the
   * route had no room (a run whose `platformRouteImage` answer asked to wait
   * for room is started again while its wait lasts; any other fails, refunded).
   */
  | { state: "failed" | "expired"; message: string; code?: string }
  /** This process cannot read that task: the host leaves the job for a process that can. */
  | { state: "unreadable" }

/** What `platformRouteImage` is asked with. */
export interface PluginPlatformRouteImageAsk {
  readonly request: PluginAlternateImageRequest
  /** The hold's base, before markup: credits, and their USD value. */
  readonly platformBase: { readonly credits: number; readonly usd: number }
  /**
   * ADDITIVE. The credits the person is held for this run (after markup), the
   * figure the charge will be. Absent on a host that predates it.
   */
  readonly chargedCredits?: number
  /**
   * ADDITIVE. The platform price id the job was held under (`nano-banana-pro:2k`,
   * a quality row): the id its price and its markup are kept under. Absent on
   * a host that predates it.
   */
  readonly priceId: string
}

/** What `platformSettledImage` reports. */
export interface PluginImageRouteSettledReport {
  readonly jobId: string
  readonly model: string
  /** The route the decision named; "" for a watched run, which had no route decision. */
  readonly routeId: string
  /** "platform" for a watched run (held and charged as the default provider's). */
  readonly priceMode: "route" | "platform"
  /** The credits the person was charged (after markup), as committed. */
  readonly chargedCredits: number
  /** The base the charge was built on: the route's quote in credits ("route"), or the default hold's ("platform"). */
  readonly baseCredits: number
  /** What the route reported the task cost, USD; null when it reported none (always null when `deliveredBy` is "default"). */
  readonly billedUsd: number | null
  /**
   * ADDITIVE (`platformRunReports`). Who delivered the result: "route" for a
   * routed image (the only settled report an older host sends), "default" for
   * a watched run the default provider delivered. Absent: an older host.
   */
  readonly deliveredBy?: PluginPlatformDeliveredBy
  /** ADDITIVE (`platformRunReports`). The `watch.key` of a watched run, as the service gave it; absent for any other job. */
  readonly watchKey?: string
}

/** One model's saved routing choice (`tk.adminVideoRoute`): its route, and per service overrides. */
export interface PluginVideoRouteModelSetting {
  readonly route: "default" | "alternate"
  readonly services?: Readonly<Record<string, "default" | "alternate">>
}

/** What `platformRoute` is asked with. */
export interface PluginPlatformRouteAsk {
  /** The request as admission knows it: `service` and `kind` set, reference clips measured. */
  readonly request: PluginAlternateRouteRequest
  /** The hold's base, before markup (add-ons such as a voice track taken off): credits, and their USD value. */
  readonly platformBase: { readonly credits: number; readonly usd: number }
  /**
   * ADDITIVE. The credits the person is held for this run (after markup, add-ons
   * taken off), the figure the charge will be. Absent on a host that predates it.
   */
  readonly chargedCredits?: number
  /**
   * ADDITIVE. The platform price id the job was held under (`seedance-2-5:8s:720p`,
   * a `-ref` row, an extend row): the id its price and its markup are kept under.
   */
  readonly priceId: string
}

/**
 * What `platformRoute` and `platformRouteImage` answer (null: the default
 * provider). See `PluginAlternateRoutesService.platformRoute` and
 * `.platformRouteImage` for what the host does with each.
 */
export type PluginPlatformRouteAnswer =
  | { readonly routeId: string; readonly waitMinutes?: number }
  | { readonly refuse: true }
  | PluginPlatformRouteWatchAnswer

/**
 * ADDITIVE (`tk.capabilities.platformRunReports`). An answer of `platformRoute`
 * / `platformRouteImage`: the run stays on the default provider, exactly as a
 * null answer leaves it (same hold, same send, same charge, same refund), and
 * the host keeps a small signed record on the job (`PLATFORM_RUN_WATCH_KEY`)
 * so it can tell the service how that default run ended:
 *   - `platformRunFailed`, when the default provider's run fails for a reason
 *     of the provider's own (never content, the request, the payer, a stop);
 *   - `platformSettled` / `platformSettledImage` with `deliveredBy: "default"`
 *     and `watchKey`, when the default provider delivered and the charge was
 *     committed.
 * Only the process of the environment that admitted the job reports it.
 * `watch.key` is opaque to the host: a non-empty string of at most 200
 * characters, returned as it was given in every report of this job (a longer
 * or empty key reads as a null answer: no record, no reports).
 *
 * An older host (no `platformRunReports`) reads this answer as null: the run
 * is the default one and nothing is reported.
 */
export interface PluginPlatformRouteWatchAnswer {
  readonly default: true
  readonly watch: { readonly key: string }
}

/**
 * ADDITIVE. Why a route refuses an image request, in the host's own words: the
 * video refusal reasons that can be said of an image (lib/video-route-refusal.ts;
 * a test holds this list to the host's `IMAGE_ROUTE_REFUSAL_REASONS`). No reason
 * names where a run goes.
 */
export type PluginImageRouteRefusalReason = "choice_not_offered" | "size_or_length" | "unavailable" | "other"

/**
 * What `platformRouteImage` answers (null: the default provider): as
 * `PluginPlatformRouteAnswer`, and a refusal may say why (`reason`).
 */
export type PluginPlatformRouteImageAnswer =
  | { readonly routeId: string; readonly waitMinutes?: number }
  | { readonly refuse: true; readonly reason?: PluginImageRouteRefusalReason }
  | PluginPlatformRouteWatchAnswer

/**
 * Who delivered a settled job's result (ADDITIVE, `platformRunReports`):
 * "route" — a task of the route the decision named; "default" — the default
 * provider (a watched run, or a platform-priced decision whose route never
 * delivered and the default provider ran the job).
 */
export type PluginPlatformDeliveredBy = "default" | "route"

/** What `platformSettled` reports. */
export interface PluginPlatformSettledReport {
  readonly jobId: string
  readonly model: string
  readonly service: string
  /** The route the decision named; "" for a watched run, which had no route decision. */
  readonly routeId: string
  /** The credits the person was charged (after markup), as committed. */
  readonly chargedCredits: number
  /** The base the platform price was built on (as asked in `platformRoute`). */
  readonly baseCredits: number
  /** What the route billed for the job's delivered send, USD; null when it has reported no bill yet (always null when `deliveredBy` is "default"). */
  readonly billedUsd: number | null
  /**
   * ADDITIVE (`platformRunReports`). Who delivered the result. A host that
   * declares the capability always sets it, and reports a route-decided job
   * the route did not deliver as "default" (an older host reported it with
   * `billedUsd: null` and no way to tell). Absent: an older host.
   */
  readonly deliveredBy?: PluginPlatformDeliveredBy
  /** ADDITIVE (`platformRunReports`). The `watch.key` of a watched run, as the service gave it; absent for any other job. */
  readonly watchKey?: string
}

/**
 * ADDITIVE (`platformRunReports`). What `platformRunFailed` reports: a watched
 * job (`PluginPlatformRouteWatchAnswer`) whose run on the default provider
 * failed for a reason of the provider's own. No error text and nothing of the
 * person or the request is in it.
 */
export interface PluginPlatformRunFailedReport {
  readonly jobId: string
  /** Which answer watched it: `platformRoute` ("video") or `platformRouteImage` ("image"). */
  readonly kind: "video" | "image"
  /** The catalog model id the watch was asked for (the request's `model`). */
  readonly model: string
  /** The `watch.key` the service gave, unchanged. */
  readonly key: string
  /** The environment that admitted the job (always the reporting process's own). */
  readonly env: string
  /**
   * An opaque tag of the person who paid for the run, so a service can cap
   * how many failures one payer counts for: a failure the host classes as
   * the provider's may still be a fault of the request it could not tell
   * apart, and one payer (or an agent in a loop) should never reach a
   * threshold alone. One payer always has the same tag and two payers
   * different ones; it is an HMAC under the host's secret, cut to 128 bits
   * (22 base64url characters), and never yields the id. Absent when the job
   * names no payer.
   */
  readonly payer?: string
  /**
   * Where the run failed: "start" — the send was refused before a task
   * existed; "run" — the provider's task ended failed; "timeout" — the task
   * never finished within the host's limit.
   */
  readonly stage: PluginPlatformRunFailureStage
  /** When the failure was written (ISO timestamp). */
  readonly at: string
}

/** Where a watched default run failed (`PluginPlatformRunFailedReport.stage`). */
export type PluginPlatformRunFailureStage = "start" | "run" | "timeout"

// ============================================================================
// House models — models a deployment offers under its own label
// ============================================================================

/**
 * A house-model run the upstream refused or failed. `start` rejects with an
 * Error carrying these as own properties; `poll`'s failed state carries them
 * as fields. The flags are the ones a `PluginHandlerFn` error already carries
 * (see that type's doc comment), with the same meanings.
 */
export interface PluginHouseModelFailure {
  /** The upstream's own words. Admin-only: never shown to the person. */
  message: string
  deterministic?: boolean
  requestRefused?: boolean
  requestRefusedSubject?: "input_video"
  inputImageRefused?: boolean
  inputVideoRefused?: boolean
  promptRefused?: boolean
  contentPolicy?: boolean
}

export type PluginHouseModelPoll =
  | { state: "running" }
  | {
      state: "done"
      /** The result files, in order. Core re-hosts them. */
      resultUrls: readonly string[]
      width?: number
      height?: number
      /** What the upstream billed for the run, in USD, when the task reports it. Overrides `plan`'s figure. */
      providerCostUsd?: number
    }
  | ({ state: "failed" } & PluginHouseModelFailure)

export interface PluginHouseModelsService {
  /** The house-model ids this deployment serves. */
  ids(): readonly string[]
  /**
   * Pure, no I/O. The upstream cost of one run in USD, or null when `id` is
   * not served or `args` describe no valid run (core refuses before any hold).
   */
  plan(id: string, args: Readonly<Record<string, unknown>>): { providerCostUsd: number } | null
  /**
   * Submits the run upstream. Resolves with an opaque reference; core stores
   * it on the job before any other await. Rejects with an Error carrying
   * `PluginHouseModelFailure` flags as own properties.
   */
  start(
    id: string,
    args: Readonly<Record<string, unknown>>,
    ctx: { jobId: string },
  ): Promise<{ taskRef: string }>
  /** One status read of a started run. An upstream failure is RETURNED, never thrown; a throw means the read itself failed (core retries the read). */
  poll(id: string, taskRef: string): Promise<PluginHouseModelPoll>
}

// ============================================================================
// Signup gate — the free signup grant's decision
// ============================================================================

/**
 * One claim, as `ee/billing/signup-grant.ts` already shaped it: every key is
 * a digest the browser or the app computed, nothing raw. The app records the
 * claim's row before it asks, so every count the gate makes excludes
 * `userId` and reads what this claim left behind.
 */
export interface PluginSignupGateInput {
  userId: string
  browserKey: string | null
  deviceKey: string | null
  ipHash: string
  /** Hash of the claim's network neighbourhood; null for an unknown address. */
  netKeyHash?: string | null
  /** The claim came from a published hosting range. */
  hosting?: boolean
  /** Hash of the browser's server-signed cookie id; null when the claim carried none. */
  cookieKey?: string | null
}

/** What the gate answers. The app stores and displays `reasons` as opaque strings. */
export interface PluginSignupGateDecision {
  decision: "granted" | "withheld"
  reasons: string[]
}

/** The slice of a request logger the gate writes to (a Fastify logger satisfies it). */
export interface PluginSignupGateLog {
  info(obj: Record<string, unknown>, msg: string): void
  warn(obj: Record<string, unknown>, msg: string): void
}

/**
 * The free signup grant's decision — the rules, their thresholds and the
 * reads behind them. The app keeps the claim itself (the signal row, the
 * state transition, the ledger line, the admin surfaces) and asks here only
 * whether to grant. Every member fails open on a read it could not make;
 * nothing here writes credits.
 */
export interface PluginSignupGateService {
  /** The decision for one claim. */
  evaluate(input: PluginSignupGateInput, log: PluginSignupGateLog): Promise<PluginSignupGateDecision>
  /**
   * Whether a withhold with these reasons is evidence against EARLIER
   * accounts on the same links, and how far back the app looks for them.
   * Null: it is not.
   */
  siblingTakeback(reasons: readonly string[]): { windowMs: number } | null
  /** Withheld only for want of keys — a later keyed claim from the account decides afresh. */
  withheldForKeylessOnly(reasons: readonly string[] | null | undefined): boolean
  /** A settled purchase on record for the account. A failed read is false. */
  hasPurchase(userId: string, log: PluginSignupGateLog): Promise<boolean>
  /** The admin changed a gate setting: forget any cached configuration. */
  invalidateConfig(): void
}

// ============================================================================
// Engines — named callables a plugin exposes for CORE code to invoke
// directly (not a queue handler, not an HTTP route)
// ============================================================================

/**
 * One named member per extracted engine — a plugin that exposes a callable
 * computation for core code to invoke directly (not a queue handler, not an
 * HTTP route). Future engine-shaped capabilities nest here as a new optional
 * member; capabilities whose entire contribution is DATA (no callable, e.g.
 * `prompts()`) are separate top-level `NodaroPrivatePlugin` members instead.
 */
export interface PluginEngines {
  scene3d?: PluginScene3DEngine
  surround?: PluginSurroundEngine
  smartCut?: PluginSmartCutEngine
}

/**
 * Combine-videos boundary matcher (2026-07-24 — the smart-cut cut-point
 * algorithms moved private, deliberately — the smart algorithm stays
 * proprietary). `combineVideos` calls this per boundary with its
 * LOCAL normalized clip paths; the returned trims are DROP COUNTS the
 * caller applies via its own frame-trim plan. Absent engine
 * (community/business, or a plugin-version lag on cloud) → the app degrades
 * every boundary to its fixed-trims fallback.
 */
export interface PluginSmartCutEngine {
  findBoundary(
    prevPath: string,
    nextPath: string,
    framesFromPrev: number,
    framesFromNext: number,
    mode: "best-pair" | "preroll-keep-prev" | "preroll-keep-next",
  ): Promise<{
    trimEndFrames: number
    trimStartFrames: number
    psnr: number
    matched: boolean
    searchedPrevFrames: number
    searchedNextFrames: number
  }>
}

/** Mirrors the public surface of `services/surround/index.ts` (moved to the plugin repo). */
export interface PluginSurroundEngine {
  buildSurroundComposite(opts: {
    referenceImageUrl: string
    direction: SurroundDirection
    carriedFraction: number
    jobId: string
    userId?: string
  }): Promise<string>
  harmonizeSurround(opts: {
    compositeUrl: string
    paintedUrl: string
    direction: SurroundDirection
    carriedFraction: number
    jobId: string
    userId?: string
    watermark: boolean
  }): Promise<string>
}

// ============================================================================
// Plugin registration surface
// ============================================================================

/**
 * Additive (S9). A plugin whose entire contribution is DATA — no routes,
 * no handlers, no pricing — implements ONLY this member. Keys are the
 * PIPELINE_PROMPT_KEYS constants (mirrored in both repos — see
 * `ee/pipelines/llms/prompt-registry.ts` here / its counterpart in the
 * plugin repo). Values
 * are the exact doctrine string — no functions, no per-request
 * interpolation; callers substitute any placeholders (e.g.
 * "{{current_plan_json}}") themselves after lookup. Merged additively across
 * plugins (last write wins per key, mirroring the Object.assign merge
 * `handlers()` already gets) into `ee/pipelines/llms/prompt-registry.ts` via
 * `registerPipelinePrompts()`.
 */
export type PromptTable = Record<string, string>

/**
 * Additive. One content recipe a plugin serves through `get_recipe` — the
 * same shape a local `backend/skills/recipes/<name>/` folder carries, as
 * DATA: `body` is the recipe's instructions (frontmatter already stripped),
 * `files` maps a bundled reference name to its text. A `library` recipe is
 * loadable by name but never listed (it is shared material other recipes
 * point at, not an entry point). `files` is a plain map — lookups are exact
 * key matches, never paths resolved against anything.
 */
export interface PluginRecipe {
  readonly description: string
  readonly triggers: readonly string[]
  readonly library?: boolean
  readonly body: string
  readonly files: Readonly<Record<string, string>>
}
export type RecipeTable = Record<string, PluginRecipe>

/**
 * The concurrency lane a plugin job type runs in (the host's `LaneClass` in
 * `lib/concurrency-lanes/types.ts`; a structural mirror, pinned to it by a
 * type test). A `leaf` job holds one slot of its lane for its whole run:
 * `provider` (a call to an external AI provider), `llm` (an LLM call) or
 * `local` (in-house compute: ffmpeg, image compositing). A `coordinator`
 * holds no leaf slot itself — each toolkit call it makes acquires its own —
 * and, when it is a top-level job, one of its user's run slots.
 */
export type PluginJobLaneClass =
  | { kind: "leaf"; lane: "provider" | "llm" | "local" }
  | { kind: "coordinator" }

/**
 * Additive: a page a plugin offers on the admin site — one nav entry and one
 * page, `/admin/panels/:id`, whose content the plugin's own admin route answers
 * as a `PanelView`. The host lists declared panels at `GET /v1/admin/panels`
 * (admins only) and renders whatever view the route answers; it never
 * interprets the content. Declared as DATA (`adminPanels()`), collected by the
 * loader: an entry with a bad id, a route outside `/v1/admin/`, or an id
 * already taken is refused (logged) without failing the load.
 */
export interface PluginAdminPanel {
  /** `/^[a-z0-9-]{1,40}$/`; unique across every loaded plugin (the first declaration wins). */
  readonly id: string
  /** The nav entry's title; `he` is shown when the admin chose Hebrew, else `en`. */
  readonly title: { readonly en: string; readonly he?: string }
  /**
   * The plugin's own admin route answering this panel; must start with
   * "/v1/admin/" and be a plain path (no query, no fragment, no "..", no "//").
   * The plugin registers it itself (`registerRoutes`) and guards it as admin-only.
   * `GET <route>?lang=he|en&view=<id>` and `POST <route> { lang, view, state, changed?, changedAll?, action? }`
   * both answer a `PanelView`.
   *
   * A POST's `state` is the view's state merged with every field's current
   * value (input cells included). `changed` names the field whose change sent
   * it. `changedAll` (additive) is the list of the fields that change carries:
   * with this admin site always exactly one name, the same as `changed`,
   * because a change to another field sends the waiting one first, on its own.
   * A route reads it as a list all the same. A change waiting for its pause
   * is sent on its own BEFORE any other request (a button, a row's open or
   * button, a tab, a language switch, another field's change), and no other
   * request goes out before it is answered.
   *
   * The host waits 30 seconds for an answer. Past that it stops waiting: the
   * next request goes out, an answer that arrives later is not shown, and the
   * admin is told the request was not answered (for a change: that it is not
   * known to be saved). A route answers well within that.
   *
   * A change still waiting as the page is left (the tab closed or reloaded)
   * is sent at once, best effort: with the auth headers of the page's last
   * request, without waiting for a change still on its way, as a request that
   * outlives the page. Nobody is told if it fails, as the page is gone; when
   * the page made no request yet, it is not sent.
   *
   * So a route reconciles what it saves from the WHOLE `state`, comparing each
   * value with what is saved: it never saves from `changed` alone, and it reads
   * a name missing from `state` as unchanged (a request from a stale tab, or
   * from an older admin site, carries only the fields it showed).
   */
  readonly route: string
  /** Additive: the admin menu marks the panel "New". Only `true` marks it. */
  readonly isNew?: boolean
  /**
   * Additive: the panel exists to show provider details (which provider served
   * a generation, what it cost, the routing between providers). Where the
   * deployment hides them (`features.providerDetailsHidden`) the host leaves it
   * out of the admin menu, and the plugin registers none of its routes there.
   * Only `true` marks it; it is never sent to the admin site.
   */
  readonly providerDetails?: boolean
}

/** What a panel route answers (GET and POST alike). The host keeps nothing but `state` between answers. */
export interface PanelView {
  /** The view this answer shows; the host sends it back with the next request (a button may move to another view). */
  readonly view?: string
  readonly dir: "rtl" | "ltr"
  /** The page's heading. A screen opened from another (one item of a list) names itself here ("Item A"). */
  readonly title: string
  /** A line under the title; absent, none (an inner screen shows none). */
  readonly subtitle?: string
  /** Absent: no tabs (an inner screen shows none). */
  readonly tabs?: ReadonlyArray<{ readonly view: string; readonly label: string; readonly selected?: boolean }>
  /**
   * Additive (`capabilities.panelInnerScreens`): a small link above the title, back to where the screen was
   * opened from ("Back to all items"). Pressed, the host POSTs `{ lang, view, state, action }` with its
   * `action`, as a button does, and like a button it waits while a request is in flight. An older host does
   * not show it: a plugin then keeps a button of its own. A `back` with an empty `label` or `action` is not drawn.
   */
  readonly back?: { readonly label: string; readonly action: string }
  /**
   * Additive (`capabilities.panelInnerScreens`): true hides the language switch (an inner screen shows none),
   * only where the host draws the view's `back`: a screen with no way back keeps its language switch.
   */
  readonly hideLanguage?: boolean
  readonly blocks: ReadonlyArray<PanelBlock>
  /** Opaque state the host keeps and sends back with every POST (merged with the fields' current values). */
  readonly state?: Readonly<Record<string, unknown>>
  readonly toast?: { readonly tone: "ok" | "error"; readonly text: string }
  /**
   * Additive (`capabilities.panelDialogs`): part of the screen opened in a window over the page (one item of a
   * list, edited), the page staying behind it, dimmed. Present, the window is open; absent, it is closed: the
   * host opens and closes it by the answer alone, so an answer that keeps it keeps it open (a field's change
   * inside it keeps its scroll and the focus). An older host ignores it: see `panelDialogs`.
   */
  readonly dialog?: PanelDialog
}

/**
 * Additive (`capabilities.panelDialogs`): a window over the page. Its head holds its `title` (its name for a
 * screen reader) and its close button; its `blocks` scroll between the head and its `footer`, which stays in
 * sight. Its blocks are blocks of the view: their fields' values go into the state and a change to one is sent
 * as any field's change is; their buttons send their actions as any button does.
 *
 * The close button, the Escape key and a press on the dimmed page each POST `{ lang, view, state, action }` with
 * `close.action`, as a button does (and, like a button, not while a request is in flight). The host neither keeps
 * nor drops what was typed in it: the plugin decides, and answers with no `dialog` to close it. The focus goes into
 * the window as it opens, stays in it, and goes back to what opened it as it closes; the page behind it is out of
 * a screen reader's reach and does not scroll. A `dialog` with an empty `title`, or a `close` with an empty
 * `label` or `action`, is not drawn (nor are its fields fields of the view).
 */
export interface PanelDialog {
  readonly title: string
  readonly close: { readonly label: string; readonly action: string }
  readonly blocks: ReadonlyArray<PanelBlock>
  /** One line at the window's foot, drawn as a `sentence` block's parts are ("Save", a "Cancel" link, a note). */
  readonly footer?: ReadonlyArray<PanelSentencePart>
}

/** A colour hint. Never meaning alone: the text itself carries the word (a "loss" cell says so). */
export type PanelTone = "ok" | "loss" | "warn" | "muted" | "info"

/**
 * Additive: a chip: short words on a rounded ground of its tone ("New", "In use"). The words carry the
 * meaning; the tone only colours them. A tone the host does not know draws it in the muted tone.
 */
export interface PanelChip {
  readonly text: string
  readonly tone?: PanelTone
}

/**
 * One cell of a table row: a text (a string, or a text with a line under it,
 * a tone and a weight), or (additive) an input.
 *
 * An input cell holds one select, number or text field in its row. Its value
 * goes into the state under `field.name`, as a `fields` block's field does,
 * and a change POSTs `{ changed: field.name }` the same way (see
 * `PluginAdminPanel.route` for how a route reconciles what it saves). The
 * host draws the field without a label of its own: its column's header is
 * its visible label, and a screen reader hears that header and the row's
 * first cell ("Price: Model A"; the field's `label` stands in where the
 * column has no header), so keep `field.label` the header's words. `sub`
 * shows under the field, in the cell's `tone`. `text` is what an older host
 * shows in its place (it reads the cell as a text cell, `sub` and `tone` too):
 * the value as words, e.g. the chosen option's label. A host shows the `text`
 * of a cell whose field it cannot draw.
 *
 * A text cell may (additive) draw its text as a chip (`chip`,
 * `capabilities.panelCellChips`), carry a chip under it (`chipUnder`, the same
 * capability), words beside it on its line (`aside`,
 * `capabilities.panelCellAsides`), and be framed in blue (`selected`,
 * `capabilities.panelSelectedCells`). An older host draws the text alone.
 *
 * A number field (in a cell or not) sends null while its box holds no number:
 * a route never saves null, nor a value it would refuse (a negative price).
 * Every name in a view is one key of one state: an input cell's, a field's,
 * and the keys a row's open or button state sets must not collide.
 */
export type PanelCell =
  | string
  | {
      readonly text: string
      readonly sub?: string
      readonly tone?: PanelTone
      readonly strong?: boolean
      readonly chip?: boolean
      readonly chipUnder?: PanelChip
      readonly aside?: { readonly text: string; readonly tone?: PanelTone }
      readonly selected?: boolean
    }
  | {
      readonly kind: "input"
      readonly field: PanelCellField
      readonly text: string
      readonly sub?: string
      readonly tone?: PanelTone
      /**
       * Additive (`capabilities.panelCellSubLines`): more short lines under `sub`, each on its own line, muted,
       * describing the field as `sub` does ("Credits per image", then a rate under it).
       */
      readonly subLines?: ReadonlyArray<string>
    }

/** The fields an input cell holds (`PanelCell`). */
export type PanelCellField = Extract<PanelField, { readonly kind: "select" } | { readonly kind: "number" } | { readonly kind: "text" }>

/**
 * A button of a `buttons` block: the host POSTs `{ lang, view, state, action }`. `status` is a short caption beside it.
 * `style` "link" (additive, `capabilities.panelRowActionStyles`): drawn as an underlined link, still a button; an
 * older host draws a style it does not know as "secondary".
 */
export interface PanelButton {
  readonly action: string
  readonly label: string
  readonly style?: "primary" | "secondary" | "dashed" | "link"
  readonly status?: { readonly text: string; readonly tone?: PanelTone }
  /**
   * Additive (`capabilities.panelButtonTones`): an outlined ("secondary", or no style) button's border and
   * words in this tone: "ok" green, "loss" red, "warn" amber, "muted" grey with plain words, "info" blue as
   * before. The words carry the meaning ("Correct", "Wrong"); the tone only colours them. A button of another
   * style ignores it; an older host draws the button untoned.
   */
  readonly tone?: PanelTone
}

/**
 * Additive: a button in a table row, drawn in the row's action column. Pressed,
 * the host POSTs `{ lang, view, state: { ...state, ...button.state }, action }`,
 * as a `buttons` block's button does (the view stays the one shown); `state`
 * names the row. Its accessible name is its label followed by the row's first
 * cell, so equal labels in many rows stay told apart.
 */
export interface PanelRowButton extends PanelButton {
  readonly state?: Readonly<Record<string, unknown>>
}

/**
 * Additive: a link in a `text` block. `href` is an admin page of this site (a
 * path that starts with `/admin`, opened in place) or a full `https://` address
 * (opened in a new tab); the host shows any other address as the label alone,
 * never as a link. The text marks where it goes with `{link}`; without the
 * mark the link follows the text.
 */
export interface PanelLink {
  readonly href: string
  readonly label: string
}

/**
 * Additive: one card of a `detail-cards` block. The host draws its `title` as a heading (none where it is
 * empty), its `status` as a toned chip beside it (the words carry the meaning; the tone only colours them), and
 * its `items` as a list of terms and values, a value in its `tone` and bold where `strong`. `selected`
 * (`capabilities.panelSelectedCards`): the card framed thick in blue (the one chosen). A
 * status or an item tone the host does not know shows untoned.
 */
export interface PanelDetailCard {
  readonly title: string
  readonly status?: PanelChip
  readonly selected?: boolean
  readonly items: ReadonlyArray<{ readonly label: string; readonly value: string; readonly tone?: PanelTone; readonly strong?: boolean }>
}

/**
 * Additive: a field set inside a `sentence` line (a select, number, text, checkbox or file field). A select,
 * number, text or file field's `label` is never shown: it is the field's name for a screen reader ("Days"), as
 * the words around it are its visible label; a field with an empty `label` is not drawn. A checkbox shows its
 * `label` beside it, and its label toggles it. A file field (`capabilities.panelLineFiles`) is its picker
 * alone, its file read and sent as a fields block's file field's is.
 */
export interface PanelSentenceField {
  readonly field: PanelLineField
  /** Additive (`capabilities.panelLineEnds`): see `PanelLinePart`. */
  readonly end?: boolean
}

/** The fields a `sentence` line holds (`PanelSentenceField`). */
export type PanelLineField = Extract<
  PanelField,
  { readonly kind: "select" } | { readonly kind: "number" } | { readonly kind: "text" } | { readonly kind: "checkbox" } | { readonly kind: "file" }
>

/**
 * Additive: one part of a `sentence` line, in order: a string is words; `{ text }` is words drawn bold
 * (`strong`) or in a tone (a status: "Saved"); `{ field }` a field (`PanelSentenceField`); `{ button }` a button,
 * which sends its action as any button does (a "link" style one reads as a link: "Cancel"); `{ chip }` a chip;
 * `{ link }` (`capabilities.panelLineLinks`) a link, checked and drawn as a `text` block's link is (an admin
 * page or an https address; any other is its label alone). A part the host does not know shows nothing.
 *
 * `end` (additive, `capabilities.panelLineEnds`): the part, and the parts after it, sit at the line's end (a
 * "Remove" at the end of a rule's line); in a line whose `flow` is "text" it stays in its place. Words'
 * `width` "label" (`capabilities.panelWidthHints`): the words take a fixed width, so the fields after them line
 * up with those of the next line ("First shelf" over "If it is full").
 */
export type PanelLinePart =
  | string
  | { readonly text: string; readonly strong?: boolean; readonly tone?: PanelTone; readonly width?: "label"; readonly end?: boolean }
  | PanelSentenceField
  | { readonly button: PanelButton; readonly end?: boolean }
  | { readonly chip: PanelChip; readonly end?: boolean }
  | { readonly link: PanelLink; readonly end?: boolean }

/**
 * Additive (`capabilities.panelLineGroups`): parts kept together. When the line breaks, the group moves to the
 * next line as one, never split between two (a chip with the words that explain it); a group longer than the
 * line breaks inside as text does. A group holds no group (one inside it shows nothing). `end`: as a part's.
 */
export interface PanelLineGroup {
  readonly group: ReadonlyArray<PanelLinePart>
  readonly end?: boolean
}

/** One part of a `sentence` line: a part (`PanelLinePart`) or a group of parts kept together (`PanelLineGroup`). */
export type PanelSentencePart = PanelLinePart | PanelLineGroup

/** Additive: one link of a `jumps` block: `to` is the `id` of a block of the same view. */
export interface PanelJump {
  readonly to: string
  readonly label: string
}

/**
 * One block of a panel view. The host skips a kind it does not know, so a newer plugin never breaks an older host.
 * `id` (additive): the block's name, unique among the blocks beside it. The host keeps the block by it, so when an
 * answer adds, drops or moves blocks around it, the block keeps its place: the control the admin is in, and what they
 * are typing, stay in it. Without one a block is kept by its kind and place.
 */
export type PanelBlock = { readonly id?: string } & (
  | { readonly kind: "section"; readonly title?: string; readonly text?: string; readonly blocks: ReadonlyArray<PanelBlock> }
  | {
      readonly kind: "box"
      readonly tone?: PanelTone
      readonly selected?: boolean
      /**
       * Additive (`capabilities.panelBoxFrames`): "grey", a grey ground with no border (a line and its note
       * together); "card", a white bordered card. A box that is `selected` or has a `tone` keeps that look.
       * "stripe" (additive, `capabilities.panelStripeBoxes`): a box with a `tone` (an alert) drawn on its tone's
       * ground with a thin border and a thick stripe of its tone along its start side; without a tone, as a box
       * with no `frame`. An older host draws a toned box in its tone's own look.
       */
      readonly frame?: "grey" | "card" | "stripe"
      readonly blocks: ReadonlyArray<PanelBlock>
    }
  | { readonly kind: "text"; readonly text: string; readonly tone?: PanelTone; readonly strong?: boolean; readonly link?: PanelLink }
  | { readonly kind: "cards"; readonly cards: ReadonlyArray<{ readonly label: string; readonly value: string; readonly note?: string; readonly tone?: PanelTone }> }
  | {
      readonly kind: "table"
      readonly caption?: string
      /** Additive (`capabilities.panelHiddenCaptions`): the caption is read by a screen reader and not shown. */
      readonly captionHidden?: boolean
      readonly columns: ReadonlyArray<string>
      /**
       * Additive (`capabilities.panelColumnWidths`): each column's least width, by its place in `columns`
       * ("sm", "md", "lg"; null or absent: its own). A table wider than its frame scrolls sideways rather than
       * squeezing its cells (a wide first column keeps a model's name on a line or two).
       */
      readonly columnWidths?: ReadonlyArray<"sm" | "md" | "lg" | null>
      /**
       * Additive: a long table. The host shows it in a frame at most about
       * three quarters of the window high that scrolls by itself, its header
       * row kept in sight. An older host shows the whole table, and its header
       * scrolls away with the page.
       */
      readonly sticky?: boolean
      /**
       * Additive (`capabilities.panelTableFrames`): "none", the table drawn with no frame of its own, its grey
       * header strip and rows straight on the card or section around it. An older host frames it.
       */
      readonly frame?: "none"
      readonly rows: ReadonlyArray<{
        /**
         * Additive: the row's name, unique in its table (a model id). The host keeps the row by it, so when an
         * answer sorts, adds or drops rows, a control the admin is in stays in its own row (never another row's
         * model). Without one: the first input cell's field name, else the first cell's text, else its place.
         */
        readonly key?: string
        readonly cells: ReadonlyArray<PanelCell>
        readonly tone?: PanelTone
        /**
         * A row the admin can open: the host POSTs `{ action: "open", view: open.view, state: { ...state, ...open.state } }`.
         * `style` (additive, `capabilities.panelRowActionStyles`): "link" an underlined link, "secondary" an
         * outlined button, "primary" a filled one; absent, blue words as before.
         */
        readonly open?: {
          readonly view: string
          readonly label: string
          readonly state?: Readonly<Record<string, unknown>>
          readonly style?: "link" | "secondary" | "primary"
        }
        /** Additive: the row's own buttons, after its open. */
        readonly buttons?: ReadonlyArray<PanelRowButton>
      }>
    }
  | { readonly kind: "fields"; readonly fields: ReadonlyArray<PanelField> }
  | { readonly kind: "buttons"; readonly buttons: ReadonlyArray<PanelButton> }
  /**
   * Additive (`capabilities.panelDetailCards`): cards side by side, one under another on a narrow screen.
   */
  | {
      readonly kind: "detail-cards"
      readonly cards: ReadonlyArray<PanelDetailCard>
      /**
       * Additive (`capabilities.panelCompactCards`): small cards (two side by side to compare): a smaller
       * title, tighter padding, and each card's `status` as small toned words beside the title, not a chip.
       * An older host draws the cards at their usual size.
       */
      readonly compact?: boolean
    }
  /**
   * Additive (`capabilities.panelSentences`): one line of parts (`PanelSentencePart`): words, bold or toned
   * words, fields, buttons and chips, side by side, breaking between parts on a narrow screen. Its fields'
   * values go into the state and a change to one is sent as any field's change is. `frame`: drawn inside a
   * bordered box ("border") or a grey one ("grey"). `spread`: its first part at the line's start and the rest
   * at its end. `flow` "text" (additive, `capabilities.panelTextFlow`): its parts flow as running text, words
   * after a chip going on beside it and breaking where the line ends (no `spread` or `end` then).
   */
  | {
      readonly kind: "sentence"
      readonly parts: ReadonlyArray<PanelSentencePart>
      readonly frame?: "border" | "grey"
      readonly spread?: boolean
      readonly flow?: "text"
    }
  /**
   * Additive (`capabilities.panelJumps`): links to blocks of the view, after an optional `label`. A link
   * brings the first block whose `id` is its `to` into sight and moves the focus to it; one whose `to`
   * names no block of the view the host draws shows its label alone.
   */
  | { readonly kind: "jumps"; readonly label?: string; readonly links: ReadonlyArray<PanelJump> }
  /**
   * Additive (`capabilities.panelHeadings`): a large heading inside the screen (the item opened below a list),
   * at the heading level of the blocks beside it.
   */
  | { readonly kind: "heading"; readonly text: string }
  /**
   * Additive (`capabilities.panelColumns`): groups of blocks side by side, each column its blocks one under
   * another (four plans' cards, each with its fields); one under another on a narrow screen. Its fields are
   * fields of the view, and an `id` inside it is a jump target, as in a section.
   */
  | { readonly kind: "columns"; readonly columns: ReadonlyArray<ReadonlyArray<PanelBlock>> }
)

/**
 * An input of a panel view. Its `name` is the key its current value takes in the state the host POSTs back.
 * `labelHidden` (additive, `capabilities.panelHiddenLabels`; select, number, text, choice and radio): the label
 * is read by a screen reader and not shown, for a field whose place says what it is (a list of rows of fields
 * with no header strip above it; a radio group whose section heading names it).
 */
export type PanelField =
  | {
      readonly kind: "select"
      readonly name: string
      readonly label: string
      readonly value: string
      readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>
      readonly labelHidden?: boolean
      /** Additive (`capabilities.panelWidthHints`): the field's width, "sm", "md" or "lg", so fields line up. */
      readonly width?: "sm" | "md" | "lg"
    }
  | {
      readonly kind: "number"
      readonly name: string
      readonly label: string
      readonly value: number | null
      readonly min?: number
      readonly step?: number
      readonly suffix?: string
      readonly placeholder?: string
      readonly labelHidden?: boolean
      /** Additive (`capabilities.panelNumberWidths`): the box's width, "sm", "md" or "lg" (an amount wider than a count). */
      readonly width?: "sm" | "md" | "lg"
    }
  | {
      readonly kind: "text"
      readonly name: string
      readonly label: string
      readonly value: string
      readonly placeholder?: string
      readonly labelHidden?: boolean
      /** Additive (`capabilities.panelWideFields`): the field takes most of its line (a name beside a short number). */
      readonly wide?: boolean
      /** Additive (`capabilities.panelWidthHints`): the field's width, "sm", "md" or "lg" (`wide` wins). */
      readonly width?: "sm" | "md" | "lg"
    }
  | {
      /**
       * Additive (`capabilities.panelChoices`): buttons side by side, the one whose `value` is chosen pressed
       * (drawn bold and filled; a screen reader hears it pressed). Pressing another sends a change, as any
       * field's change is sent. Its `label` names the group.
       */
      readonly kind: "choice"
      readonly name: string
      readonly label: string
      readonly value: string
      readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>
      readonly labelHidden?: boolean
    }
  | {
      readonly kind: "checkbox"
      readonly name: string
      readonly label: string
      readonly value: boolean
      readonly note?: string
      /**
       * Additive (`capabilities.panelBoxedCheckboxes`): drawn inside a bordered box, its label bold and its
       * `note` under it as the explanation.
       */
      readonly boxed?: boolean
    }
  | {
      readonly kind: "radio"
      readonly name: string
      readonly label: string
      readonly value: string
      /** `chip` (additive, `capabilities.panelOptionChips`): a chip beside the option's label ("The default"). */
      readonly options: ReadonlyArray<{ readonly value: string; readonly label: string; readonly note?: string; readonly chip?: PanelChip }>
      readonly labelHidden?: boolean
    }
  | {
      /**
       * Additive: a file the admin picks. The host reads it as text (UTF-8) and
       * keeps that text in the state under `name`; nothing is sent when it is
       * picked. Every later POST sends it, like any field's value (null while
       * no file is picked), until a button, a row's open or a row's button
       * sends it: the view that answers that shows the field empty again (a
       * field change or a language switch keeps it). A file larger than
       * `maxBytes`, or not of a type `accept` lists, is not read; the field
       * says why. The route must accept a request body that large.
       */
      readonly kind: "file"
      readonly name: string
      readonly label: string
      /** The types it takes, as an HTML `accept` list: extensions (".csv") and media types ("text/csv", "text/*"), comma-separated. Absent: any. */
      readonly accept?: string
      /** The largest file it reads, in bytes. */
      readonly maxBytes: number
      /** A short line under the field. */
      readonly note?: string
      /**
       * Additive (`capabilities.panelFileNames`): the state key the picked file's name goes under, sent beside
       * its text (null while no file is picked), e.g. "catalog-2026-12-05.csv". The host sends no name where
       * this key is the field's own name or another field's name, so a name never overwrites a field's value.
       * A key of the view's state of that name is the name's own (the name the plugin last recorded, handed
       * back), and the picked file's name, or null, replaces it. The name is what the admin's computer called
       * the file: input a person typed, to show or record as words, never to use as a path.
       */
      readonly nameField?: string
    }

/** The file field of `PanelField`. */
export type PanelFileField = Extract<PanelField, { kind: "file" }>

export interface NodaroPrivatePlugin {
  name: string
  registerRoutes?(app: FastifyInstance, tk: PluginToolkit): Promise<void>
  handlers?(tk: PluginToolkit): Record<string, PluginHandlerFn>
  staticCreditCosts?(): Record<string, number>
  /**
   * Additive: named engines a plugin exposes for CORE code to call directly
   * (not a queue handler, not an HTTP route). Used when a core worker/route
   * must keep its own orchestration but delegate one self-contained,
   * IP-sensitive computation to private code. Grows the same way
   * `PluginToolkit` does — additive-only, one new optional named member per
   * capability, never removed/narrowed without a CONTRACT_VERSION bump.
   * Same shape as `handlers(tk)`: a function of the toolkit, so an engine's
   * own internals can reach shared app functionality (safeFetch, storage,
   * watermarking) through `tk` without importing an app path.
   */
  engines?(tk: PluginToolkit): PluginEngines
  /** See `PromptTable`'s doc comment above for the full contract. */
  prompts?(): PromptTable
  /**
   * Additive: capabilities core SEAMS delegate to (see `PluginServices`).
   * Unlike `engines`, these back a core module that has no behaviour of its
   * own — when no plugin provides the member, the seam returns its
   * "feature absent" answer. Merged by the loader with `Object.assign`, last
   * write wins per named member.
   */
  services?(tk: PluginToolkit): Partial<PluginServices>
  /**
   * Additive: content recipes served by the `get_recipe` MCP tool beside the
   * local catalog (see `PluginRecipe`). Merged by the loader with
   * `Object.assign`, last write wins per recipe name; a local recipe of the
   * same name always wins over a plugin one.
   */
  recipes?(): RecipeTable
  /**
   * Additive: long-lived processes, run only by the daemon host
   * (`plugin-daemons.ts`) — see `PluginDaemon`. The host passes its own
   * toolkit, the one whose `accountSecrets` can decrypt.
   */
  daemons?(tk: PluginToolkit): PluginDaemon[]
  /**
   * Additive: what this plugin's own handlers can do, as DATA (see
   * `PluginSupports` — plugin → host, the reverse of `tk.capabilities`).
   */
  supports?(): PluginSupports
  /**
   * Additive: the concurrency lane of each job type this plugin's `handlers()`
   * returns, keyed by handler key (see `PluginJobLaneClass`). A type left out
   * runs as a coordinator, which never deadlocks but takes a run slot; the
   * host lists undeclared types at boot. Merged by the loader last write wins
   * per type, like `handlers`; an entry for a key this plugin's own
   * `handlers()` does not return, or one that is not a valid class, is
   * refused (logged). Read only when
   * `tk.capabilities.jobLanes` is true on the host.
   */
  jobLanes?(): Record<string, PluginJobLaneClass>
  /**
   * Additive: for each node type this plugin serves that speaks in voices,
   * how to read the voices a workflow run of it will speak in, keyed by node
   * type (see `PluginNodeVoiceReader`). Read only under the deployment's voice
   * lock. A node type the platform knows speaks, run in a workflow under a lock
   * with no reader declared, is refused (fail closed). Merged by the loader
   * last write wins per type; a declaration that throws or is not an object,
   * and an entry that is not a function, is refused (logged) without failing
   * the load. Takes no toolkit.
   */
  nodeVoices?(): Record<string, PluginNodeVoiceReader>
  /**
   * Additive: the admin-site pages this plugin offers, as DATA (see
   * `PluginAdminPanel`). Each becomes one admin nav entry and one page that
   * renders what the panel's own route answers. Collected by the loader in
   * plugin order; an entry with a bad id, a route outside `/v1/admin/` or an
   * id already declared is refused (logged), and a declaration that throws or
   * is not a list is dropped (logged) — neither fails the load. Takes no
   * toolkit.
   */
  adminPanels?(): ReadonlyArray<PluginAdminPanel>
}

export interface PrivatePluginsModule {
  contractVersion: 1
  plugins: NodaroPrivatePlugin[]
}

/**
 * Drift guard this app's loader (`load.ts`) checks before registering any
 * plugin from `@nodaroai/cloud-plugins`:
 * `module.contractVersion !== CONTRACT_VERSION` ⇒ fatal (cloud edition) or
 * warn-and-skip (`PRIVATE_MODULES=optional`).
 */
export const CONTRACT_VERSION = 1 as const
