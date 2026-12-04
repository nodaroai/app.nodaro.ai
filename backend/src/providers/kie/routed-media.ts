/**
 * The formats an ALTERNATE-ROUTE send gives its media, for every model the
 * route carries (the shared routable list): the ONE decision both the
 * routed send (providers/kie/video.ts `takeRoute`, through {@link routedMediaBody})
 * and admission (ee/billing/video-route-request.ts `seatedLikeTheProvider`)
 * read, so the request the route is asked about at admission and the request
 * it is sent cannot disagree on a format.
 *
 * The route judges an input by the format its link names, the same for every
 * model: images JPEG or PNG ({@link ROUTED_IMAGE_FORMATS}), audio WAV or MP3
 * ({@link ROUTED_AUDIO_FORMATS}), videos MP4 or MOV. A routed send gives every
 * image (frames and reference images alike) as JPEG or PNG, and an input whose
 * link names a format the send can convert (a WebP or HEIC picture, an M4A,
 * AAC, OGG or FLAC clip) as a converted copy — whatever its bytes, so the
 * copy's link names a format the route takes — and admission asks with a
 * stand-in link naming the format that copy has ({@link routedAdmissionLink}).
 * A link that names no format is sent as it is (the route takes it). A format
 * the send cannot convert (a BMP picture, a text file) is left as it is, so the
 * route still refuses it at admission, with its reason.
 *
 * Reference videos are never converted for their format: their container is
 * checked before the hold, and the clip a run prepares (a Video Remake MOV
 * included) goes to the route as it goes to the default upstream — unless it
 * is larger than the route takes a video ({@link ROUTED_VIDEO_MAX_BYTES}, a
 * smaller limit than the default upstream's 200 MB on Seedance 2.5). Only such
 * a clip is encoded again for the routed send, from the run's own source, at
 * the bitrate that fits that limit (`reencodeReferenceVideo` with its size
 * limit); its container stays MP4 or MOV, so its link still names a format the
 * route takes and admission, which never sees sizes, asks about it as before.
 * Images need no such step: the routed image pass already holds every image
 * to the default send's 10 MB cap, under the route's 20 MiB.
 *
 * Reference audio has a limit of its own on the route
 * ({@link ROUTED_AUDIO_MAX_BYTES}): a WAV voice over it (a long or
 * high-resolution recording) is sent as an MP3 copy of its whole length, the
 * same conversion a clip at a refused link gets, which fits the limit with
 * room to spare ({@link routedAudioNeedsFit}). The copy is MP3, a format the
 * route takes as it takes the WAV or MP3 it replaces, so admission, which never
 * sees sizes, asks about the clip's own link and gets the same answer.
 * Only a routed send converts: the default upstream's request is unchanged
 * (Seedance 2.5 takes AAC and OGG there as they are).
 */
import { SINGLE_FILE_DEMUXERS } from "../video/single-file-demuxers.js"

/** The media kinds a routed send converts. */
export type RoutedMedium = "image" | "audio"

/** The formats the route takes every image in, as the image conversion names them (`ensureImageForProvider`'s `acceptedFormats`). */
export const ROUTED_IMAGE_FORMATS: readonly string[] = ["jpeg", "png"]

/** The formats the route takes reference audio in, as the audio probe names them (ffprobe `format_name`). */
export const ROUTED_AUDIO_FORMATS: readonly string[] = ["wav", "mp3"]

/** The largest reference video the route takes, in bytes (100 MiB). */
export const ROUTED_VIDEO_MAX_BYTES = 100 * 1024 * 1024

/**
 * Whether a routed send encodes the reference video of `bytes` again to fit
 * the route ({@link ROUTED_VIDEO_MAX_BYTES}). A size that cannot be told is
 * sent as it is: the route judges it, as before.
 */
export function routedVideoNeedsFit(bytes: number | undefined): boolean {
  return bytes !== undefined && bytes > ROUTED_VIDEO_MAX_BYTES
}

/**
 * The largest reference audio clip the route takes, in bytes. The route
 * documents 15 MB; read as decimal megabytes, the smaller of the two readings,
 * so a clip within it is within either.
 */
export const ROUTED_AUDIO_MAX_BYTES = 15_000_000

/**
 * Whether a routed send gives the reference audio clip of `bytes` as an MP3
 * copy to fit the route ({@link ROUTED_AUDIO_MAX_BYTES}). A size that cannot
 * be told is sent as it is: the route judges it, as before.
 */
export function routedAudioNeedsFit(bytes: number | undefined): boolean {
  return bytes !== undefined && bytes > ROUTED_AUDIO_MAX_BYTES
}

/** The format a routed send converts reference audio to (`reference-audio-convert.ts`). */
export const ROUTED_AUDIO_CONVERTS_TO = "mp3"

/**
 * The image formats the conversion reads (sharp, with its HEIF fallback), by
 * the extensions their links end in. `jfif`, `jpe` and `pjpeg` name JPEG
 * files: the route judges a link by the format it names and takes only `jpg`
 * / `jpeg` / `png`, so such a link is sent as a JPEG copy of our own (whatever
 * its bytes, as a JPEG at a `.webp` link is) and asked about as one.
 */
const CONVERTIBLE_IMAGE_EXTENSIONS: readonly string[] = ["jpg", "jpeg", "jfif", "jpe", "pjpeg", "png", "webp", "gif", "avif", "heic", "heif", "tif", "tiff"]

/**
 * The extensions of the audio containers the conversion decodes, per demuxer
 * (`SINGLE_FILE_DEMUXERS`, the audio decode's whitelist). Held to that list
 * by `__tests__/routed-media.test.ts`: a demuxer added there without its
 * extensions here fails it.
 */
export const AUDIO_DEMUXER_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  mp3: ["mp3", "mp2", "mpa"],
  wav: ["wav", "rf64"],
  w64: ["w64"],
  aiff: ["aif", "aiff", "aifc"],
  caf: ["caf"],
  au: ["au", "snd"],
  mov: ["m4a", "m4b", "m4r", "mp4", "mov", "qt", "3gp", "3gpp", "3g2"],
  aac: ["aac"],
  ac3: ["ac3"],
  eac3: ["eac3", "ec3"],
  amr: ["amr"],
  ogg: ["ogg", "oga", "opus", "spx"],
  flac: ["flac"],
  matroska: ["mka", "mkv", "webm", "weba"],
  asf: ["wma", "asf"],
  mpegts: ["ts", "m2ts", "mts"],
  avi: ["avi"],
  mpeg: ["mpg", "mpeg", "vob"],
  flv: ["flv"],
  dts: ["dts"],
  wv: ["wv"],
  ape: ["ape"],
  tta: ["tta"],
  mpc: ["mpc"],
  mpc8: ["mpc"],
  loas: ["latm", "loas"],
}

/** What a format's link may end in (a format named as its own extension otherwise). */
const FORMAT_EXTENSIONS: Readonly<Record<string, readonly string[]>> = { jpeg: ["jpg", "jpeg"], png: ["png"], mp3: ["mp3"], wav: ["wav"] }

const extensionsOf = (formats: readonly string[]): readonly string[] => formats.flatMap((f) => FORMAT_EXTENSIONS[f] ?? [f])

/** The formats a routed send gives `medium`. */
function sentFormats(medium: RoutedMedium): readonly string[] {
  return medium === "image" ? ROUTED_IMAGE_FORMATS : ROUTED_AUDIO_FORMATS
}

/** The format of a converted copy: JPEG (the image conversion's), or MP3. */
function convertedFormat(medium: RoutedMedium): string {
  return medium === "image" ? "jpeg" : ROUTED_AUDIO_CONVERTS_TO
}

function convertibleExtensions(medium: RoutedMedium): readonly string[] {
  return medium === "image" ? CONVERTIBLE_IMAGE_EXTENSIONS : SINGLE_FILE_DEMUXERS.flatMap((d) => AUDIO_DEMUXER_EXTENSIONS[d] ?? [])
}

/** A link's file extension (lower case, no dot), or undefined when its path names none or it is no URL. */
function linkExtension(url: string): string | undefined {
  try {
    const m = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)
    return m ? m[1]!.toLowerCase() : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether a routed send gives the `medium` at `url` as a converted copy: its
 * link names a format the route does not take, and one the send's conversion
 * reads.
 */
export function routedSendConverts(url: string, medium: RoutedMedium): boolean {
  const ext = linkExtension(url)
  if (ext === undefined) return false
  if (extensionsOf(sentFormats(medium)).includes(ext)) return false
  return convertibleExtensions(medium).includes(ext)
}

/** A stand-in link naming the format of the copy a routed send makes of `medium`, under `name`. Only ever judged, never fetched or sent. */
function standIn(medium: RoutedMedium, name: string): string {
  return `https://converted.invalid/${name}.${extensionsOf([convertedFormat(medium)])[0]}`
}

/**
 * The link admission asks the route about for the `medium` at `url` (the
 * `index`th of its kind): `url` itself when the routed send sends it as it
 * is, else a stand-in naming the format of the copy the send makes of it
 * ({@link routedSendConverts}).
 */
export function routedAdmissionLink(url: string, medium: RoutedMedium, index: number): string {
  return routedSendConverts(url, medium) ? standIn(medium, `reference-${medium}-${index + 1}`) : url
}

/** {@link routedAdmissionLink} for a run's first or last frame (an image). */
export function routedFrameAdmissionLink(url: string, which: "first" | "last"): string {
  return routedSendConverts(url, "image") ? standIn("image", `${which}-frame`) : url
}

/** The conversions a routed send runs (providers/kie/video.ts supplies them; tests pass their own). */
export interface RoutedMediaConverters {
  /**
   * The image at `url` as JPEG or PNG within the route's limits (`label` names
   * it in a failure). `reencode`: a copy of our own whatever its bytes, since
   * its link names a format the route refuses.
   */
  readonly image: (url: string, args: { readonly label: string; readonly reencode: boolean }) => Promise<string>
  /** `urls` in order, each one `converts` names given as an MP3 copy, the rest as they are. */
  readonly audio: (urls: readonly string[], converts: (url: string) => boolean) => Promise<string[]>
  /** The size in bytes of the reference video or audio clip at `url`, or undefined when it cannot be told. */
  readonly size: (url: string) => Promise<number | undefined>
  /** The reference video at `url` encoded again within `maxBytes` (`label` names it in a failure). */
  readonly video: (url: string, args: { readonly label: string; readonly maxBytes: number }) => Promise<string>
}

/** Every one of `work` in order, once all have settled; the first failure (in order) is thrown. */
async function settledAll<T>(work: readonly Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(work)
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected")
  if (failed) throw failed.reason
  return settled.map((s) => (s as PromiseFulfilledResult<T>).value)
}

/**
 * A prepared default-route body with its media in the formats the route takes
 * (see above), as a new object: every frame, in-between frame and reference image through
 * `convert.image` (JPEG or PNG; a copy whenever its link names another
 * format), and the reference audio through `convert.audio` when a clip's link
 * names a format the route refuses or a clip is larger than the route takes
 * ({@link routedAudioNeedsFit}; only those clips are converted), and every
 * reference video larger than
 * the route takes ({@link routedVideoNeedsFit}) through `convert.video`. Every
 * other key — the other reference videos, `output_format`, the prompt — is
 * carried over exactly as it is.
 */
export async function routedMediaBody(
  body: Readonly<Record<string, unknown>>,
  convert: RoutedMediaConverters,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { ...body }
  const image = (url: string, label: string) => convert.image(url, { label, reencode: routedSendConverts(url, "image") })
  const frame = (key: "first_frame_url" | "last_frame_url", label: string): Promise<void> | undefined => {
    const url = out[key]
    if (typeof url !== "string" || url.length === 0) return undefined
    return image(url, label).then((sent) => { out[key] = sent })
  }
  const refs = out.reference_image_urls
  const refsDone = Array.isArray(refs) && refs.length > 0
    ? Promise.all(refs.map((u, i) => image(String(u), `reference image #${i + 1}`))).then((sent) => { out.reference_image_urls = sent })
    : undefined
  // In-between frames (`{ url, timestamp_s }`) are images too: each picture as the frames are, its time kept.
  const keyframes = out.keyframes
  const keyframesDone = Array.isArray(keyframes) && keyframes.length > 0
    ? Promise.all(keyframes.map(async (k, i) => {
      const entry = k as { url?: unknown }
      return typeof entry?.url === "string" && entry.url.length > 0 ? { ...entry, url: await image(entry.url, `in-between frame #${i + 1}`) } : k
    })).then((sent) => { out.keyframes = sent })
    : undefined
  const audio = out.reference_audio_urls
  const audioDone = Array.isArray(audio) && audio.length > 0
    ? (async () => {
      const urls = audio.map(String)
      // A clip at a refused link is converted whatever its size; only the others are sized.
      const converts = await settledAll(urls.map(async (u) => routedSendConverts(u, "audio") || routedAudioNeedsFit(await convert.size(u))))
      const converted = new Set(urls.filter((_, i) => converts[i]))
      if (converted.size === 0) return
      out.reference_audio_urls = await convert.audio(urls, (u) => converted.has(u))
    })()
    : undefined
  const videos = out.reference_video_urls
  const videosDone = Array.isArray(videos) && videos.length > 0
    ? settledAll(videos.map(async (u, i) => {
      const url = String(u)
      if (!routedVideoNeedsFit(await convert.size(url))) return url
      return convert.video(url, { label: `reference video #${i + 1}`, maxBytes: ROUTED_VIDEO_MAX_BYTES })
    })).then((sent) => { out.reference_video_urls = sent })
    : undefined
  // Every conversion settles before a failure is raised, so none outlives the job's scratch folder.
  const settled = await Promise.allSettled([frame("first_frame_url", "first frame"), frame("last_frame_url", "last frame"), refsDone, keyframesDone, audioDone, videosDone])
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected")
  if (failed) throw failed.reason
  return out
}
