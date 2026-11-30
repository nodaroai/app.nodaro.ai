/**
 * The formats a ROUTED MAGI-2 send gives its media — the ONE decision both the
 * send (providers/kie/video.ts `magi2RoutedBody`) and admission
 * (ee/billing/video-route-request.ts `seatedLikeMagi2Route`) read, so the
 * request the route is asked about at admission and the request it is sent
 * cannot disagree on a format.
 *
 * The alternate route judges an input by the format its link names. The routed
 * send gives every reference image (a wired frame joins them there) as JPEG or
 * PNG ({@link MAGI_2_ROUTED_IMAGE_FORMATS}) and every reference audio clip as
 * one of MAGI-2's own audio formats (WAV or MP3, `VIDEO_REF_AUDIO_RULES`). An
 * input whose link names a format the send can convert (a WebP upload, an M4A
 * clip) is sent as a converted copy — whatever its bytes, so the copy's link
 * names a format the route takes — and admission asks with a stand-in link
 * naming the format that copy has ({@link magi2RoutedAdmissionLink}). A link
 * that names no format is sent as it is (the route takes it). A format the
 * send cannot convert (a BMP picture, a text file) is left as it is, so the
 * route still refuses it at admission, with its reason. Reference videos are
 * never converted (their containers are checked before the hold) and are not
 * decided here.
 */
import { VIDEO_REF_AUDIO_RULES } from "@nodaro/shared/models"
import { SINGLE_FILE_DEMUXERS } from "../video/single-file-demuxers.js"

/** A routed MAGI-2 send's converted media kinds. */
export type Magi2RoutedMedium = "image" | "audio"

const MAGI_2 = "magi-2"

/** The formats a routed send gives every reference image, as the image conversion names them (`ensureImageForProvider`'s `acceptedFormats`). */
export const MAGI_2_ROUTED_IMAGE_FORMATS: readonly string[] = ["jpeg", "png"]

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
 * by `__tests__/magi-2-routed-media.test.ts`: a demuxer added there without its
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
function sentFormats(medium: Magi2RoutedMedium): readonly string[] {
  return medium === "image" ? MAGI_2_ROUTED_IMAGE_FORMATS : (VIDEO_REF_AUDIO_RULES[MAGI_2]?.formats ?? [])
}

/** The format of a converted copy: JPEG (the image conversion's), or the audio rule's `convertsTo` (MP3). */
function convertedFormat(medium: Magi2RoutedMedium): string {
  return medium === "image" ? "jpeg" : (VIDEO_REF_AUDIO_RULES[MAGI_2]?.convertsTo ?? "mp3")
}

function convertibleExtensions(medium: Magi2RoutedMedium): readonly string[] {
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
 * Whether a routed MAGI-2 send gives the `medium` at `url` as a converted copy:
 * its link names a format the routed send does not send, and one the send's
 * conversion reads.
 */
export function magi2RoutedSendConverts(url: string, medium: Magi2RoutedMedium): boolean {
  const ext = linkExtension(url)
  if (ext === undefined) return false
  if (extensionsOf(sentFormats(medium)).includes(ext)) return false
  return convertibleExtensions(medium).includes(ext)
}

/**
 * The link admission asks the route about for the `medium` at `url` (the
 * `index`th of its kind): `url` itself when the routed send sends it as it
 * is, else a stand-in naming the format of the copy the send makes of it
 * ({@link magi2RoutedSendConverts}). A stand-in is only ever judged, never
 * fetched or sent.
 */
export function magi2RoutedAdmissionLink(url: string, medium: Magi2RoutedMedium, index: number): string {
  if (!magi2RoutedSendConverts(url, medium)) return url
  const ext = extensionsOf([convertedFormat(medium)])[0]
  return `https://converted.invalid/reference-${medium}-${index + 1}.${ext}`
}
