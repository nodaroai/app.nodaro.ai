import type { DeclaredSeedanceTaskType, TopazVideoResolution, TtsOutputFormat, VideoPictureRequest } from "@nodaro/shared/models"
import type { FrameFit, FrameDelivery, VideoCharacterReference } from "@nodaro/shared/video"
import type { AlternateRouteJobType } from "../lib/alternate-route-request.js"
import type { ImageRouteJobType } from "../lib/image-route-request.js"
import type { ProviderCostBasis } from "../lib/job-cost-basis.js"
import type { ProviderKind } from "../lib/reconcile/types.js"

// Result types
export interface ProviderResult {
  url: string
  /** Additional result URLs from the same job — variants Grok / Suno / Imagen
   *  etc. return alongside the primary. Workers upload all to R2; frontends
   *  surface them as alternates in the version pill. Empty/undefined when the
   *  provider returns a single result. */
  extraUrls?: readonly string[]
  cost: number | null // null if cost unknown
  /** True only where the caller states the run is metered (the HeyGen
   *  avatars, LatentSync). When true, commit recomputes the
   *  charge from `cost` and trues-up. When false/undefined (the default for all
   *  fixed/composite-priced providers), commit charges the RESERVED tier —
   *  markup is applied once at reserve over the base price. See the pricing-
   *  convention design (decision A). */
  meteredCost?: boolean
  /** Where `cost` came from (`jobs.provider_cost_basis`, lib/job-cost-basis.ts):
   *  `provider_bill` when it is the provider's own statement of the task's bill
   *  (its task record's credits), so a lane that would otherwise derive the
   *  run's cost from measured seconds keeps this figure; `list_price` or
   *  `formula` for an estimate. Absent: not stated. Recorded only: the charge
   *  never reads `cost`. */
  costBasis?: ProviderCostBasis
  kieTaskId?: string  // KIE task ID for chained operations (VEO/Runway extend-upscale; Grok task-chained edit/segment)
  /** Grok 2 segment-map only: named region metadata, order-aligned with
   *  [url, ...extraUrls] (and thus with the R2-uploaded output imageUrls).
   *  `index` is the value grok-2-edit's mask_indexs region targeting expects. */
  segments?: readonly { index: number; name: string }[]
  /** Provider-reported seed VEO actually used. Captured even when no seed
   *  was supplied — KIE returns it. Used by perfect-loop component to pin
   *  a winning roll for reruns. Currently only VEO surfaces this. */
  seed?: number
  /** Whether KIE silently swapped to its deprecated fallback model.
   *  When true, output is forced to 720p / 16:9 and cannot be upgraded
   *  via /get-1080p-video. VEO only. */
  fallbackFlag?: boolean
  /** Provider-side generation duration in milliseconds. For VEO this is
   *  KIE's completeTime − createTime; for standard KIE it's `costTime`
   *  (which is in seconds, converted to ms). Useful for telemetry and
   *  separating provider time from our orchestration overhead. */
  providerMs?: number
  /** Relay provenance (spec 2026-09-04-sai-local-development §8.2, migration
   *  383). Set ONLY by the NodaroCloud* providers, which relay the work to a
   *  connected Nodaro cloud: the far end's job id and the credits IT reserved.
   *  The providers never receive the local job id, so — exactly as `kieTaskId`
   *  above, a provider-reported id the HANDLER writes — the pair rides back on
   *  the result and the completion path persists it onto this instance's job
   *  row (`relayFieldsFrom`, providers/nodaro/relay-cost.ts). `relayCredits`
   *  is null, never 0, when the far end withheld the figure. Undefined for
   *  every other provider, which is what keeps the router lane byte-identical
   *  off a relay. */
  relayJobId?: string
  relayCredits?: number | null
  /** Billing units the provider reported for this run (Replicate's Topaz
   *  upscalers bill in Topaz units). Set only where a run is charged by them:
   *  the handler settles `units × the unit's price row` (`meteredBaseCredits`). */
  billedUnits?: number
  /** GPT Image 2.6 at quality Auto only: the KIE credits the task really used.
   *  KIE picks the level, so the run is reserved at Max and finalize settles on
   *  this figure. Absent on every other run, and on an Auto run whose task
   *  record has no figure (that run commits its reservation). */
  autoQualityKieCredits?: number
  /** Ideogram 4.6 Dev only: the size the picture made is billed at (its 1K /
   *  2K sizes are one rate, named "2K" here; 4K the other), when it was seen:
   *  the size sent, or the measured picture of an "auto". What an edit on
   *  "auto" held at the larger size settles on when its stored picture cannot
   *  be measured (lib/auto-size-settle.ts). Absent on every other run. */
  renderedSizeTier?: string
  /** Set only when the run sent the caller's inpainting mask to a model that
   *  redraws the whole picture, outside the mask too: the source image exactly
   *  as it was sent (the image the mask is aligned to). The image-to-image
   *  handler pastes it back everywhere outside the mask. */
  maskEditSourceUrl?: string
  /** Set only when a plugin's alternate route ran this generation instead of
   *  the default upstream (lib/alternate-route.ts): the route's id. `cost` is
   *  then that route's own figure, and no handler re-derives it from the
   *  default upstream's rates. Absent on every other result. */
  routedVia?: string
  /** A rowless routed segment (a plugin's): the credits its billed cost charges, by the host's one rule. */
  routedCredits?: number | null
}

// Capabilities a provider can support
export type ProviderCapability =
  | "image-generation" // text/reference -> image
  | "image-editing" // image + prompt -> edited image
  | "image-to-video" // image -> video
  | "text-to-video" // text -> video
  | "video-to-video" // video + prompt -> video
  | "motion-transfer" // image + video -> motion-applied video
  | "video-upscale" // video -> upscaled video
  | "lip-sync" // image + audio -> talking video
  | "speech-to-video" // image + speech audio -> speaking-performance video (Wan S2V)
  | "music-generation" // text -> music
  | "text-to-speech" // text -> speech audio
  | "sound-effect" // text -> sound effect audio
  | "audio-isolation" // audio -> isolated voice audio
  | "audio-separation" // audio -> separated stems (vocals/instrumental/drums/...)
  | "transcription" // audio -> text
  | "dialogue" // multi-speaker text -> dialogue audio

// Progress callback for long-running tasks
export type ProgressCallback = (progress: number) => Promise<void>

/**
 * Optional reconciliation hooks every async provider call can plug into.
 * The `onTaskCreated` callback fires after the upstream returns a taskId,
 * before the poll loop — used to persist the taskId on the caller's job row
 * so a crashed worker can be recovered.
 */
export interface ReconcileOpts {
  /** `kind`: where the task was made, stated by a runner whose model does not
   *  say it alone (`withTaskKind`, lib/reconcile/fire-on-task-created.ts). */
  onTaskCreated?: (taskId: string, kind?: ProviderKind) => Promise<void>
  /** OUR Nodaro key (money-bearing) forwarded to the egress seam
   *  (providers/egress.ts). `null`/omitted for non-billing calls. */
  modelKey?: string | null
  /** Billing dimensions the wire body implies (resolution/audio/videoInput/
   *  duration/characters/…), read by the egress decorator for the body-based
   *  price read. Booleans allowed (audio / videoInput two-state cost levers),
   *  mirroring EgressCall.dimensions in providers/egress.ts. */
  dimensions?: Record<string, string | number | boolean | undefined>
  /** The job this call generates for, stated by the handler that owns it — the
   *  explicit opt-in to an alternate route (lib/alternate-route.ts). Never read
   *  from ambient job context: a toolkit call runs inside a PARENT job's
   *  context, and a claim written there would land on the parent's row.
   *  Absent ⇒ the alternate route is never tried. Stripped before any
   *  upstream call. */
  routeJob?: {
    jobId: string
    jobType: AlternateRouteJobType
    /** Which send of the job this is (1 when absent): a later send of a routed job runs on the same route, freshly quoted. */
    send?: number
  }
  /** The call has NO job row of its own (a plugin toolkit call inside its
   *  parent's job): stated so a video send never omits its route context by
   *  accident. Such a send takes the default route. Stripped before any
   *  upstream call. Every routable model's send states `routeJob` or this
   *  (`__tests__/video-route-send-sites.test.ts`). */
  routeRowless?: true
  /** A rowless call's signed routing decision (`rowlessRouteToken`): a routable model's send runs on that route. */
  routeToken?: string
  /**
   * The image job this call generates for, stated by the handler that owns it
   * — the explicit opt-in to an image route (lib/image-route.ts). Never read
   * from ambient job context. Absent ⇒ the image route is never asked. Taken
   * off before any upstream call (`withoutImageRouteJob`).
   */
  imageRouteJob?: {
    jobId: string
    jobType: ImageRouteJobType
  }
  /** A rowless routed segment's own key (`PluginVideoGenOptions.routeSegmentKey`). */
  routeSegmentKey?: string
}

// Standard options passed to all operations
export interface ProviderOptions {
  onProgress?: ProgressCallback
  /** Seedance Draft (`isSeedanceDraftCapable` models only): render a 480p
   *  draft whose same take the `seedance-2-5-hd` finalize can re-render at
   *  1080p. Every other model ignores it. */
  draft?: boolean
  mode?: string   // Provider-specific quality mode (e.g. "pro" | "std" for Kling 3.0)
  sound?: boolean // Enable sound effects (Kling 2.6 / 3.0)
  negativePrompt?: string // Negative prompt (Kling Turbo / Kling Master)
  motionPrompt?: string   // Motion prompt — replaces prompt in single-shot Kling 3.0
  cfgScale?: number       // CFG scale 0-1 (Kling Turbo / Kling Master)
  aspectRatio?: string
  multiShots?: boolean
  multiPrompt?: Array<{ prompt: string; duration: number }>
  klingElements?: Array<{ name: string; description: string; element_input_urls?: string[]; element_input_video_urls?: string[] }>
  // Per-model video params
  resolution?: string      // Video resolution (e.g. "480p", "720p", "1080p", "768P", "1080P")
  // Frame rate, read only by a model whose catalog entry lists `frameRates`
  // (LTX 2.5), through `videoFrameRateFor`. Every other model ignores it.
  fps?: number
  // Audio-to-video (catalog `drivingAudio`, LTX 2.5 Fast): the platform measured the first reference
  // audio clip and priced the run on it; the runner takes the model's audio endpoint, sending `duration`
  // as the length measured. Set only by the routes / workflow run after measuring. Others ignore it.
  audioToVideo?: boolean
  grokMode?: string       // Grok I2V mode: "fun" | "normal" | "spicy"
  seed?: number            // Seed for deterministic generation (Wan Turbo, Bytedance)
  cameraFixed?: boolean    // Camera fixed / fixed_lens (Bytedance, Seedance)
  generateAudio?: boolean  // Generate audio track (Seedance)
  acceleration?: boolean   // Wan Turbo acceleration
  enablePromptExpansion?: boolean // Wan Turbo prompt expansion
  promptOptimizer?: boolean // Hailuo prompt optimizer
  // Reference media. The per-provider CAPS are data, not prose: they live in
  // VIDEO_REF_LIMITS_BY_PROVIDER (@nodaro/shared) and are applied by each
  // provider's input resolver — the examples below are orientation only.
  referenceImageUrls?: string[] // Reference images (VEO 3 ref2v 3, Seedance 2 9, Wan 3 10, Gemini Omni 7)
  referenceVideoUrls?: string[] // Reference videos (Seedance 2 3, Wan 3 5, Gemini Omni V2V 1)
  /** Each reference video's measured length, in seconds (null: not measured), in `referenceVideoUrls` order. Read only to size a long render's poll budget when the length is Auto. */
  referenceVideoDurationsSec?: ReadonlyArray<number | null>
  referenceAudioUrls?: string[] // Reference audio tracks (Seedance 2 3, Wan 3 5)
  // Identity inputs for models that take a dedicated character channel (data:
  // a positive `characters` cap in VIDEO_REF_LIMITS_BY_PROVIDER — Gemini Omni 3).
  // The provider mints/caches whatever upstream ids it needs; never loose images.
  characterReferences?: VideoCharacterReference[]
  // Kling 4.0 reference-to-video: keep the reference videos' own sound instead
  // of generating new sound (KIE `keep_original_sound`; ignored without a video).
  keepOriginalSound?: boolean
  // A video model with an HDR setting (catalog `hdr`, Kling 4.0): "hdr" renders
  // HDR at 1080p / 4K (KIE `dynamic_range`); anything else renders SDR.
  dynamicRange?: string
  // Start/end FRAME handling, applied once at dispatch (lib/video-frame-dispatch.ts),
  // never inside a provider. `frameFit` reshapes the frame to the model's MEASURED
  // output canvas, because a frame that is not already that size gets reshaped by
  // the provider instead — Seedance 2.5 does it one frame in, visibly.
  // `frameDelivery` chooses whether the frame rides as a frame or as a bound
  // reference image; the Seedance 2.0 family is measurably better as a reference.
  // Absent = the platform defaults (`resolution`, `auto`).
  frameFit?: FrameFit
  frameDelivery?: FrameDelivery
  // Set by that dispatch step only, never by a caller: the start/end frames it
  // moved into `referenceImageUrls` (a "reference" delivery), so a model whose
  // clip follows its frame's shape can still read it. MAGI-2 and Muse Video 2.0 read it.
  deliveredFrameUrls?: { start?: string; end?: string }
  videoTrimStart?: number  // Gemini Omni V2V: source-clip trim start (seconds)
  videoTrimEnd?: number    // Gemini Omni V2V: source-clip trim end (seconds, ends-start ≤ 10; ≤ 15 on Flash 1.2)
  // Seedance 2.5 ONLY: request the `mov` container (H.264 yuv444p + PCM)
  // instead of KIE's default mp4. Opt-in per CALL, never a global default —
  // mov bytes are not browser-safe and `storage.ts` stamps a provider video
  // `.mp4`/`video/mp4`, so only a caller that re-encodes downstream may ask
  // for it: the seedance extend worker's stitch (fed by the
  // `seedance25OutputFormat()` lever in providers/kie/video.ts), and a
  // text-to-video CHILD job whose parent re-encodes it (the route's
  // `seedance25OutputFormatFor`), stored with `{ ext: "mov" }`.
  outputFormat?: "mp4" | "mov"
  // What the reference media is for, as the route resolved it
  // (`resolveSeedanceTaskType`), on a model whose catalog lists task types:
  // Seedance 2.5 / 2.5 Flash send it as KIE's `omni_reference_task_type`, and
  // HappyWan sends an `edit` as its `reference_task_type` (`buildWan3Request`,
  // decided 2026-12-09). The KIE adapter writes it only on a body the provider
  // takes it on (a model whose catalog lists the value, reference media on the
  // body — a reference video for `edit`/`extend` — and no start frame); absent
  // = no field, today's request. The Nodaro cloud relay forwards it as
  // `referenceTaskType`. Other models ignore it.
  referenceTaskType?: DeclaredSeedanceTaskType
  webSearch?: boolean      // Enable online search capability (Seedance 2, required field)
  nsfwChecker?: boolean    // Toggle NSFW content filter (Seedance 2)
  generationType?: string // Generation type (e.g., "TEXT_2_VIDEO", "FIRST_AND_LAST_FRAMES_2_VIDEO", "REFERENCE_2_VIDEO")
  // VEO 3.x: opt out of KIE's auto-translate-to-English. Default upstream
  // is true; set false to keep prompts (e.g. the perfect-loop seal phrase)
  // verbatim. Has no effect on non-VEO providers.
  enableTranslation?: boolean
  // Text-to-video: `false` = a copyright refusal fails the job instead of
  // being retried once with a reworded prompt. The worker handler acts on it;
  // providers ignore it, except the cloud relay, which forwards it so the
  // connected cloud honours the same opt-out.
  contentPolicyRewrite?: boolean
  // V2V-specific
  referenceImageUrl?: string // Runway Aleph style reference image
  audio?: boolean            // Wan Flash: generate with audio (affects pricing)
  duration?: string          // Wan V2V duration: "5" or "10" seconds
  // Wan 2.7 VideoEdit params
  audioSetting?: "auto" | "origin" // How to handle source audio
  promptExtend?: boolean           // AI-enhanced prompt expansion
  videoEditDuration?: string       // "0" = the whole clip, "5", "10" (seconds); read by `wanVideoEditAskedSeconds`
  videoToVideoBilledSeconds?: number // The seconds of clip the run is priced for, as the server read them. Never sent: the recorded cost's estimate reads it.
}

// Each provider implements the capabilities it supports
// Methods return ProviderResult or throw errors
export interface ImageGenerationProvider {
  generateImage(
    prompt: string,
    referenceImageUrls?: string[],
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface ImageEditingProvider {
  editImage(
    imageUrl: string,
    prompt?: string,
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface ImageToVideoProvider {
  imageToVideo(
    imageUrl: string | undefined,
    prompt?: string,
    model?: string,
    duration?: number,
    endFrameUrl?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface TextToVideoProvider {
  textToVideo(
    prompt: string,
    model?: string,
    duration?: number,
    aspectRatio?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface VideoToVideoProvider {
  videoToVideo(
    videoUrl: string,
    prompt?: string,
    model?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface MotionTransferProvider {
  motionTransfer(
    imageUrl: string,
    videoUrl: string,
    prompt?: string,
    options?: ProviderOptions & {
      characterOrientation?: "image" | "video"
      resolution?: "480p" | "580p" | "720p" | "1080p"
      provider?: string
      backgroundSource?: "input_video" | "input_image"
      negativePrompt?: string
    },
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

/**
 * What a video upscale is asked for. Topaz takes an absolute target
 * (`targetResolution` + `targetFps`); the legacy relative `upscaleFactor` is
 * still accepted and mapped onto a target over the source's size by
 * `resolveTopazVideoTarget` (`@nodaro/shared`).
 */
export interface VideoUpscaleRequest {
  upscaleFactor?: "1" | "2" | "4"
  targetResolution?: TopazVideoResolution
  /** Output frame rate, 15–60; absent = the source's own rate. */
  targetFps?: number
}

export interface VideoUpscaleProvider {
  videoUpscale(
    videoUrl: string,
    request?: VideoUpscaleRequest,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

// Per-model lip-sync levers (OmniHuman 1.5: pe_fast_mode + seed)
export interface LipSyncOptions {
  fastMode?: boolean
  seed?: number
  /**
   * A model charged per second of its audio (OmniHuman 2.0): the seconds the
   * run was held for (the route's or the workflow run's measurement, carried
   * on the job as `lipSyncBilledSeconds`). The provider downloads the audio,
   * measures those bytes, and refuses a file that bills more — the price and
   * the bytes sent are the same file.
   */
  billedSeconds?: number
  /**
   * The audio URL is already OUR prepared copy (a model priced by a length
   * bucket: the worker measured, held and encoded it, cut under the model's
   * maximum — `prepareLipSyncAudio`). Sent as it is: no second download or
   * trim.
   */
  audioPrepared?: boolean
}

/** Optional dubbing toggles for video-input lip-sync (e.g. volcengine). */
export interface VideoLipSyncOptions {
  mode?: "lite" | "basic"
  separateVocal?: boolean
  openScenedet?: boolean
  alignAudio?: boolean
  alignAudioReverse?: boolean
  templStartSeconds?: number
  /** The seconds of audio the run is held for (`lipSyncBilledSeconds`), which its provider cost is listed at. Never a provider field. */
  billedSeconds?: number
  /** As `LipSyncOptions.audioPrepared`: the audio URL is our prepared copy, sent as it is. Never a provider field. */
  audioPrepared?: boolean
}

export interface LipSyncProvider {
  lipSync(
    imageUrl: string,
    audioUrl: string,
    prompt?: string,
    model?: string,
    resolution?: string,
    audioDurationSec?: number,
    reconcileOpts?: ReconcileOpts,
    options?: LipSyncOptions,
  ): Promise<ProviderResult>
  /**
   * Video-to-video lip-sync (AI dubbing) for video-input KIE models
   * (`KieModelConfig.inputKind === "video"`). Optional — only the KIE provider
   * implements it; the router resolves it explicitly.
   */
  lipSyncVideo?(
    videoUrl: string,
    audioUrl: string,
    opts: VideoLipSyncOptions,
    model?: string,
    audioDurationSec?: number,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

/** Per-model speech-to-video levers (Wan S2V generation params). */
export interface SpeechToVideoOptions {
  negativePrompt?: string
  seed?: number
  numFrames?: number
  fps?: number
  inferenceSteps?: number
  guidanceScale?: number
  shift?: number
}

export interface SpeechToVideoProvider {
  speechToVideo(
    imageUrl: string,
    audioUrl: string,
    prompt: string,
    resolution?: string,
    options?: SpeechToVideoOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface MusicGenerationProvider {
  generateMusic(
    prompt: string,
    model?: string,
    duration?: number,
    lyrics?: string,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface TextToSpeechOptions {
  // Typed as numbers, but a job from any lane except the REST route carries the four voice settings unvalidated
  // (a string, out of range): every implementation runs them through `normalizeTtsVoiceSettings`, which also owns
  // the ranges (elevenlabs/voice-settings.ts; guarded by providers/__tests__/tts-voice-settings-exits.test.ts).
  stability?: number       // 0-1
  similarityBoost?: number // 0-1
  style?: number           // 0-1
  speed?: number           // 0.7-1.2
  languageCode?: string    // e.g. "en", "he", "es"
  /** The lines spoken just before / after this clip (continuity across clips). Models that stitch use them; trimmed at every exit (elevenlabs/neighbour-text.ts). */
  previousText?: string
  nextText?: string
  /** The file to deliver (`TTS_OUTPUT_FORMATS`); absent ⇒ the vendor's default MP3, as every request delivered before the field existed. */
  outputFormat?: TtsOutputFormat
  /** Style direction, on a model whose sheet takes it (Gemini) — already filtered by `ttsDirectionFor`. */
  styleDirection?: string
  pace?: string
  accent?: string
  audioProfile?: string
  /** A one-off clone (Gemini 3.8 Flash): the two recordings' https links, relayed as the caller gave them (the cloud judges them). */
  replica?: { sourceAudioUrl: string; consentAudioUrl: string; consent?: true }
}

export interface TextToSpeechProvider {
  textToSpeech(
    text: string,
    voice?: string,
    model?: string,
    options?: TextToSpeechOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult>
}

export interface TranscriptionProvider {
  transcribe(
    audioUrl: string,
    language?: string
  ): Promise<{
    text: string
    segments?: Array<{ start: number; end: number; text: string }>
    cost: number | null
  }>
}

/**
 * Stem-separation result. Bespoke (NOT ProviderResult) because ProviderResult
 * is single-`url`; a separator returns up to 7 NAMED stems. Mirrors the shape
 * of suno-client's SunoSeparateResult. `instrumental` carries Demucs's
 * `no_vocals` two-stems output.
 */
export interface AudioSeparationResult {
  vocals?: string
  instrumental?: string
  drums?: string
  bass?: string
  other?: string
  guitar?: string
  piano?: string
  cost: number | null
}

export interface AudioSeparationProvider {
  separateAudio(
    audioUrl: string,
    opts: { mode: "vocal_instrumental" | "stems"; quality: "auto" | "fast" | "best" },
    reconcileOpts?: ReconcileOpts,
  ): Promise<AudioSeparationResult>
}

/** What one run sends, for a provider that takes only some runs of a model (`ProviderInfo.takesRun`): its pictures. */
export type ProviderRun = Omit<VideoPictureRequest, "provider">

// Provider metadata
export interface ProviderInfo {
  id: string // "kie", "replicate", "runway", etc.
  name: string // "KIE.ai", "Replicate", "Runway ML"
  capabilities: ProviderCapability[]
  supportedModels: Record<ProviderCapability, string[]> // capability -> list of model names
  /**
   * Whether it takes `run` of a model it lists; a run it does not take goes on
   * to the next provider of the chain that lists the model. Absent: it takes
   * every run of every model it lists.
   */
  takesRun?: (capability: ProviderCapability, model: string, run: ProviderRun) => boolean
}
