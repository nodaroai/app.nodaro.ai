/**
 * A video as a reference for an image model (decided 2026-12-23): the rule
 * every surface refuses a run by, before anything is held, when the run cannot
 * use the video it is given. One pure reading of the catalog's
 * `videoReference` (and `maskedEdit.noVideo`), so the routes, the workflow
 * run, MCP and the editor say the same thing.
 *
 * The server reads the file once (its container, length, size and whether it
 * has a picture) and hands that reading in as `file`; without one, only what
 * the request states is judged (the models, how many videos, a mask).
 */
import { MODEL_CATALOG, type ImageVideoReferenceFormat, type ImageVideoReferenceSpec } from "./model-catalog.js"
import { isSocialVideoUrl } from "./video-link.js"

/** The video reference a model takes, or undefined when it takes none. */
export function imageVideoReferenceOf(model: string | undefined): ImageVideoReferenceSpec | undefined {
  return model ? MODEL_CATALOG[model]?.videoReference : undefined
}

/** The ids of every model that takes a video reference, in catalog order. */
export function imageVideoReferenceModels(): string[] {
  return Object.values(MODEL_CATALOG).filter((m) => m.videoReference !== undefined).map((m) => m.id)
}

/**
 * The most videos any image model takes as references: the bound of a
 * request's `referenceVideoUrls` list (each model is then held to its own).
 */
export const IMAGE_VIDEO_REFERENCE_MAX: number = Math.max(0, ...Object.values(MODEL_CATALOG).map((m) => m.videoReference?.maxVideos ?? 0))

/** Whether a model refuses a video beside an inpainting mask of its own. */
function refusesVideoWithMask(model: string): boolean {
  const entry = MODEL_CATALOG[model]
  return entry?.videoReference?.noMask === true || entry?.maskedEdit?.noVideo === true
}

/**
 * How many videos a run on `model` takes: the catalog's `maxVideos`, or 0 for
 * a model that takes none, and 0 with a mask on a model that takes none beside
 * one (`masked`: the run sends its own mask — Modify Image, `/v1/image-to-image`).
 */
export function imageVideoReferenceLimit(model: string | undefined, opts: { readonly masked?: boolean } = {}): number {
  const spec = imageVideoReferenceOf(model)
  if (!spec) return 0
  if (opts.masked && refusesVideoWithMask(model!)) return 0
  return spec.maxVideos
}

/** What the server read of the video file (one probe). A field it could not read is absent. */
export interface ImageVideoReferenceFile {
  /** The container's names as the reader reports them ("mov,mp4,m4a,…" split; "matroska,webm" split). */
  readonly formatNames?: readonly string[]
  /** The length the file records, in seconds. */
  readonly durationSec?: number
  /** The file's size in bytes. */
  readonly sizeBytes?: number
  /** Whether the file carries a picture (a video track with a width and height). */
  readonly hasPicture?: boolean
}

export type ImageVideoReferenceProblemCode =
  | "video_reference_not_supported"
  | "too_many_video_references"
  | "video_reference_page_link"
  | "video_reference_with_mask"
  | "video_reference_no_picture"
  | "video_reference_format"
  | "video_reference_no_duration"
  | "video_reference_too_long"
  | "video_reference_too_large"

export interface ImageVideoReferenceProblem {
  readonly code: ImageVideoReferenceProblemCode
  /** The sentence for the API, MCP and the server engine (English). */
  readonly message: string
  /** The model id the problem is about, so an interface can phrase it in its own language. */
  readonly model: string
  /** `too_many_video_references`: how many the model takes, and how many are given. */
  readonly max?: number
  readonly given?: number
}

const FORMAT_LABELS: Readonly<Record<ImageVideoReferenceFormat, string>> = { mp4: "MP4", mov: "MOV", webm: "WebM" }

const labelOf = (model: string): string => MODEL_CATALOG[model]?.label ?? model

/** "A", "A or B", "A, B or C". */
function orList(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`
}

/** "10 minutes", "90 seconds". */
function spanOf(sec: number): string {
  return sec % 60 === 0 ? `${sec / 60} minute${sec === 60 ? "" : "s"}` : `${sec} seconds`
}

/** "12:05" for a length in seconds (rounded up). */
function clockOf(sec: number): string {
  const whole = Math.ceil(sec)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`
}

/** "100 MB". */
function megabytesOf(bytes: number): string {
  return `${Math.ceil(bytes / 1_000_000)} MB`
}

const NOTHING_CHARGED = "Nothing was charged."

/**
 * Why a run cannot use the video(s) it is given, or undefined when it can (or
 * is given none). `models` are the models the run uses (several for a run on
 * several models: every one must take the video). `videoUrls`: the links, when
 * known (a YouTube or other video site's page is refused: the Video URL node
 * saves its video as a file); otherwise `videoCount`. `masked`: the run sends
 * an inpainting mask of the model's own. `file`: the server's reading of the
 * video, when it has one. Pure.
 */
export function imageVideoReferenceProblem(args: {
  readonly models: readonly (string | undefined)[]
  readonly videoCount?: number
  readonly videoUrls?: readonly string[]
  readonly masked?: boolean
  readonly file?: ImageVideoReferenceFile
}): ImageVideoReferenceProblem | undefined {
  const videoCount = args.videoUrls?.length ?? args.videoCount ?? 0
  if (videoCount <= 0) return undefined
  const models = args.models.filter((m): m is string => typeof m === "string" && m.length > 0)
  const takers = imageVideoReferenceModels().map(labelOf)
  for (const model of models) {
    if (imageVideoReferenceOf(model)) continue
    const instead = models.length > 1 ? `run ${orList(takers)} alone` : `choose ${orList(takers)}`
    return {
      code: "video_reference_not_supported",
      model,
      message: `${labelOf(model)} takes no video reference; only ${orList(takers)} does. Remove the video or ${instead}. ${NOTHING_CHARGED}`,
    }
  }
  for (const model of models) {
    const spec = imageVideoReferenceOf(model)!
    const label = labelOf(model)
    if (videoCount > spec.maxVideos) {
      const takes = spec.maxVideos === 1 ? "one video reference" : `up to ${spec.maxVideos} video references`
      return {
        code: "too_many_video_references",
        model,
        max: spec.maxVideos,
        given: videoCount,
        message: `${label} takes ${takes}; ${videoCount} are given. Keep ${spec.maxVideos === 1 ? "one" : spec.maxVideos}. ${NOTHING_CHARGED}`,
      }
    }
    if (args.masked && refusesVideoWithMask(model)) {
      return {
        code: "video_reference_with_mask",
        model,
        message: `${label} cannot use a video together with a mask. Remove the mask or the video. ${NOTHING_CHARGED}`,
      }
    }
    if (args.videoUrls?.some((url) => isSocialVideoUrl(url.trim()))) {
      return {
        code: "video_reference_page_link",
        model,
        message: `${label} takes a video file, not a YouTube or other video site's page. Put the link in a Video URL node and wire that in (it saves the video as a file), or upload the video. ${NOTHING_CHARGED}`,
      }
    }
    const file = args.file
    if (!file) continue
    const formats = orList(spec.formats.map((f) => FORMAT_LABELS[f]))
    if (file.hasPicture !== true) {
      return {
        code: "video_reference_no_picture",
        model,
        message: `${label} takes a video file (${formats}) as its reference; this file has no picture. ${NOTHING_CHARGED}`,
      }
    }
    if (!(file.formatNames ?? []).some((name) => (spec.formats as readonly string[]).includes(name))) {
      return {
        code: "video_reference_format",
        model,
        message: `${label} takes an ${formats} video as its reference; this file is not one. Save it as MP4 and use that. ${NOTHING_CHARGED}`,
      }
    }
    if (!(typeof file.durationSec === "number" && file.durationSec > 0)) {
      return {
        code: "video_reference_no_duration",
        model,
        message: `${label} takes a video whose file records its length; this one does not (a browser recording often does not). Save it again as MP4 and use that. ${NOTHING_CHARGED}`,
      }
    }
    if (file.durationSec > spec.maxSec) {
      return {
        code: "video_reference_too_long",
        model,
        message: `${label} takes a video of up to ${spanOf(spec.maxSec)}; this one runs ${clockOf(file.durationSec)}. Trim it first. ${NOTHING_CHARGED}`,
      }
    }
    // A size the reader could not tell is not refused: the provider judges it.
    if (typeof file.sizeBytes === "number" && file.sizeBytes > spec.maxBytes) {
      return {
        code: "video_reference_too_large",
        model,
        message: `${label} takes a video of up to ${megabytesOf(spec.maxBytes)}; this one is ${megabytesOf(file.sizeBytes)}. ${NOTHING_CHARGED}`,
      }
    }
  }
  return undefined
}
