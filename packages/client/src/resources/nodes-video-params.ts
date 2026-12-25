import type { SeedAudioOutputFormat, VideoSfxProvider, VideoToVideoNodeProvider } from "@nodaro/shared/models"
import type { GenerationSessionParams } from "./nodes.js"
import type { VideoRemakeChoiceId, VideoRemakeEngineChoice, VideoRemakeEstimate, VideoRemakeParams, VideoRemakeResolution } from "./cast-swap.js"

/** LongCat Avatar 1.6 input for POST /v1/lip-sync. Other models use the generic node methods. */
export type LipSyncParams = Pick<GenerationSessionParams, "sessionId" | "origin"> & {
  provider: "longcat-avatar-1-6"
  /** One portrait (JPEG, PNG or WebP). */
  imageUrl: string
  /** Speech or singing, 1–180 seconds. The server measures the audio. */
  audioUrl: string
  /** Defaults to 720p. */
  resolution?: "480p" | "720p"
  /** Motion and camera direction, up to 2,000 characters. */
  prompt?: string
  /** Integer from 0 through 2147483647. */
  seed?: number
}

/**
 * Typed request body for `nodes.run("video-to-video", …)` / `runAndWait` /
 * `quote` — `POST /v1/video-to-video`: edit an existing clip by instruction.
 * Video Remake (`client.videoRemake`, Nodaro Cloud) is the recommended way to
 * edit, modify, restyle or transfer the motion of a clip: it keeps the clip's
 * motion, camera and timing and changes what you ask. Its two engines are
 * named choices here too ({@link VideoToVideoRemakeParams}), which answer its
 * quote and start nothing. Mirrors the route's body; fields a model does not
 * use are ignored by that model.
 */
export interface VideoToVideoParams extends GenerationSessionParams {
  /** The clip to change. */
  videoUrl: string
  /** What to change. On `seedance-2-5` it is an edit instruction ("make it
   *  black and white"); the platform frames it as an edit of the clip. */
  prompt?: string
  /** The person's own words, kept for the record when `prompt` was rewritten. */
  userPrompt?: string
  /** Default `"seedance-2-5"`, which edits the whole clip by instruction (it
   *  needs a `prompt` and a 4–30 s clip) and is priced by the clip's length
   *  (see `nodes.quote`). `wan` / `wan-flash` do not edit the clip: they make a
   *  new clip featuring its subject. The platform tells Seedance the run is
   *  an edit when every clip (`videoUrl` and `referenceVideoUrls`) is 4–30 s
   *  long (a draft included), so this lane takes no `referenceTaskType` of its own.
   *  `happywan` / `happywan-prime` edit ONE 2–45 s clip by instruction the same
   *  way (the result keeps its ratio; the model picks the length) and take no
   *  `referenceVideoUrls`. */
  provider?: VideoToVideoNodeProvider
  /** Wan / Wan Flash. A Seedance edit ignores it: the result keeps the source
   *  clip's own length. */
  duration?: "5" | "10"
  /** `480p` is Seedance only. A request naming neither a `provider` nor a
   *  `resolution` renders at 480p; one naming `seedance-2-5` and no resolution
   *  renders at 720p. */
  resolution?: "480p" | "720p" | "1080p"
  /** Native audio: Wan Flash's audio track, Seedance's generated sound. */
  audio?: boolean
  /** Wan Flash multi-shot. */
  multiShots?: boolean
  /** Runway Aleph output ratio. */
  aspectRatio?: "16:9" | "9:16" | "4:3" | "3:4" | "1:1" | "21:9"
  seed?: number
  /** One image the edit can refer to (Seedance: `@image_1`). */
  referenceImageUrl?: string
  negativePrompt?: string
  /** Wan Video Edit: seconds of the source to edit (`"0"` = the whole clip). */
  videoEditDuration?: "0" | "5" | "10"
  /** Wan Video Edit: keep the source audio (`"origin"`) or let the model decide. */
  audioSetting?: "auto" | "origin"
  promptExtend?: boolean
  /** Seedance 2.5 only: a 480p draft, finalized later with `video-upscale`. */
  draft?: boolean
  /**
   * Seedance or HappyWan edit only (refused on other models): more images the edit can use.
   * They follow `referenceImageUrl` when it is sent, so with it they are
   * `{image:2}`, `{image:3}`, …, without it `{image:1}`, `{image:2}`, ….
   * The model's cap applies (30 images on `seedance-2-5`, 10 on `seedance-2-5-flash`, 50 on HappyWan, where a request over the cap is refused).
   */
  referenceImageUrls?: string[]
  /**
   * Seedance edit only (refused on other models, HappyWan included: it edits `videoUrl` alone): extra clips the edit can use.
   * Do not repeat `videoUrl` here: the source clip is `{video:1}`, these are
   * `{video:2}`, `{video:3}`, …. The source counts toward the model's cap
   * (10 clips on `seedance-2-5`, 5 on `seedance-2-5-flash`), and every clip's length is priced.
   */
  referenceVideoUrls?: string[]
  /**
   * Seedance or HappyWan edit only (refused on other models): audio the edit can use,
   * `{audio:1}`, `{audio:2}`, …. The model's cap applies (10 on `seedance-2-5`, 5 on `seedance-2-5-flash`, 10 on HappyWan).
   */
  referenceAudioUrls?: string[]
  [k: string]: unknown
}

/**
 * `nodes.run("video-to-video", …)` / `nodes.quote` with a Video Remake engine
 * as the `provider` (`"nodaro-prism"`, `"nodaro-pulse"` and, where the
 * deployment has switched it on, `"nodaro-wave"`; Nodaro Cloud), or a choice
 * beside one ({@link VideoRemakeChoiceId}: a Flash choice where its engine's
 * Flash is offered, else 409 `flash_not_offered`; `"nodaro-wave-prime"` where
 * the deployment has switched it on, else 503 `engine_unavailable`). The
 * route starts NOTHING for these: `run` resolves a
 * {@link VideoToVideoRemakeQuote}, Video Remake's price for the clip and the
 * instruction, with the request that runs it on `client.videoRemake.run`.
 *
 * Video Remake reads `videoUrl`, `prompt` (its instruction, the run's
 * `postPrompt`), `resolution` and `draft`. Every other Video to Video lever
 * (`duration`, `aspectRatio`, `seed`, `audio`, `multiShots`, …) does not apply
 * and is dropped; a reference list (`referenceImageUrl`, `referenceImageUrls`,
 * `referenceVideoUrls`, `referenceAudioUrls`) is refused with a 400: Video
 * Remake takes pictures as roles and fixed references on its own route.
 * Refusals: 404 `not_available` (a deployment without Video Remake), 403
 * `node_not_available` / `model_not_available`, 503 `engine_unavailable`, and
 * Video Remake's own (a clip outside 4–30 s, and the rest of its estimate's).
 */
export interface VideoToVideoRemakeParams {
  /** The clip to change, 4–30 seconds. */
  videoUrl: string
  /** What to change, in your own words. Required. */
  prompt: string
  /** The Video Remake engine by its public id, or a choice beside one. */
  provider: VideoRemakeEngineChoice
  /** The size delivered (see {@link VideoRemakeResolution}): Nodaro Prism and Nodaro Pulse 720p (the default), 1080p or 4k; Nodaro Wave 480p, 720p or 1080p. */
  resolution?: VideoRemakeResolution
  /** Nodaro Prism only: a 480p draft that Full Quality can finish at 1080p. */
  draft?: boolean
  [k: string]: unknown
}

/** The `client.videoRemake.run` body that runs a {@link VideoToVideoRemakeQuote}: the clip, the instruction, no role. */
export type VideoToVideoRemakeRun = Pick<VideoRemakeParams, "videoUrl" | "roles" | "postPrompt" | "resolution" | "draft"> & {
  roles: []
  postPrompt: string
  /** The engine, or the choice named. */
  engine: VideoRemakeEngineChoice
  /** The quote's motion-route decision, when it was routed: the run is made as it was quoted. */
  motionRoute?: { token: string }
}

/**
 * What `POST /v1/video-to-video` answers for a Video Remake engine: a QUOTE,
 * never a started job. There is no `jobId`; `quoteOnly` is always `true`.
 * Nothing was held or charged. To run it:
 * `client.videoRemake.run(result.videoRemake.run.body)`.
 */
export interface VideoToVideoRemakeQuote {
  readonly quoteOnly: true
  /** The same, in words. */
  readonly message: string
  readonly videoRemake: {
    /** Video Remake's quote for this clip and instruction: `totalCredits` is the hold, `expectedCredits` the expected charge. */
    readonly quote: Omit<VideoRemakeEstimate, "engine" | "maskingCredits"> & {
      /** The engine quoted, or the choice named. */
      readonly engine: VideoRemakeEngineChoice
      /** The engine's or the choice's name, as people read it ("Nodaro Prism", "Nodaro Wave Prime"). */
      readonly engineName: string
    }
    /** The request that runs it. */
    readonly run: { readonly method: "POST"; readonly path: "/v1/video-remake"; readonly body: VideoToVideoRemakeRun }
  }
  readonly jobId?: never
}

/** Whether a `nodes.run("video-to-video", …)` answer is a Video Remake quote (nothing started) rather than a job. */
export function isVideoToVideoRemakeQuote(result: unknown): result is VideoToVideoRemakeQuote {
  return !!result && typeof result === "object" && (result as { quoteOnly?: unknown }).quoteOnly === true && "videoRemake" in result
}

/** One way the platform shaped the price — shown so a client can explain it. */
export interface QuoteAdjustment {
  /** Stable code, e.g. `model_retired` (the body names a retired video model,
   *  or on `extend-video` a retired VEO Extend tier, quoted as what it runs
   *  as; listed first), `ref_video_length`,
   *  `extra_reference_images`, `loop_trim_addon`, `voiced_audio_addon`,
   *  `params_adjusted`, `output_size` (priced by the output's size),
   *  `max_images` (priced as the most images the run can return). */
  readonly code: string
  readonly message: string
  /** Credits this adjustment adds to `reserve`, when it is a separate amount. */
  readonly credits?: number
}

/** Something the caller should know before running. */
export interface QuoteWarning {
  /** Stable code, e.g. `ref_video_unmeasured`, `image_size_unmeasured`,
   *  `settles_to_actual` (`reserve` is the most the run can cost: it is
   *  charged for what it delivers and the rest is refunded). */
  readonly code: string
  readonly message: string
}

/**
 * The price of a run before it starts — `POST /v1/quote`. Computed by the same
 * code the run route reserves with, on the same body: nothing is started and
 * nothing is charged.
 */
export interface NodeQuote {
  /** The price id the run is charged under. */
  readonly identifier: string
  /** Credits the run reserves when it starts. */
  readonly reserve: number
  /**
   * Credits the run is expected to cost, when that differs from `reserve` and
   * can be worked out from the measured inputs (a Seedance edit renders the
   * source clip's length, not the longest tier). The run settles to what was
   * actually generated and never above `reserve`.
   */
  readonly expected?: number
  readonly adjustments: readonly QuoteAdjustment[]
  readonly warnings: readonly QuoteWarning[]
}

/**
 * Typed request body for `nodes.run("video-sfx", …)` / `runAndWait` —
 * `POST /v1/video-sfx`: make a soundtrack for a video. MMAudio
 * (`replicate-mmaudio`, the default) adds sound effects; Seed Audio 1.5
 * (`seed-audio-1-5-v2a`) makes a soundtrack with speech, as long as the video
 * (MP4 or MOV, 4–360 s). The completed job writes `audioUrl`.
 */
export interface VideoSfxParams extends GenerationSessionParams {
  /** The video — a public http(s) URL. */
  videoUrl: string
  /**
   * What to hear. MMAudio: optional, up to 2,000 characters. Seed Audio 1.5:
   * required, up to 10,000 characters, with every spoken line in double
   * quotes (a prompt with no quoted line is a `400`).
   */
  prompt?: string
  /** `"replicate-mmaudio"` (the default) or `"seed-audio-1-5-v2a"`. */
  provider?: VideoSfxProvider
  /** MMAudio: what to keep out (up to 500 characters, default `"music"`). */
  negativePrompt?: string
  /** MMAudio: prompt adherence, 1–10 (default 4.5). */
  cfgStrength?: number
  /** MMAudio: sampling steps, 10–50 (default 25). */
  numSteps?: number
  /** A whole number; with `versions`, version i gets `seed + i`. */
  seed?: number
  /** MMAudio: how many versions to make, 1–4 (default 1), each its own job. Seed Audio 1.5 makes one. */
  versions?: number
  /** Seed Audio 1.5 only: up to 6 reference voices (MP3 or WAV, 2–30 s each, 180 s together), named in the prompt in this order. */
  referenceAudioUrls?: string[]
  /** Seed Audio 1.5 only: `"mp3"` (the default) or `"wav"`. */
  outputFormat?: SeedAudioOutputFormat
  [k: string]: unknown
}
