/**
 * How large a file the upload routes take, in one place.
 *
 * Two limits, read for different things:
 *
 *  - **The kind's limit** ({@link uploadKindLimit}; `getSizeLimit` in
 *    utils/file-validation.ts reads it): image 25 MB, audio 50 MB, video
 *    500 MB, document 25 MB, other data 50 MB ("MB" = MiB here, as everywhere
 *    in this repo). It also caps what the server fetches for itself (storage
 *    copies, clip measuring, the speaker-view guard, provider outputs): those
 *    bytes never pass a proxy, so the deployment setting below never lowers it.
 *
 *  - **The direct limit** ({@link directUploadLimit}): the most one request to
 *    the API may carry for a file of that kind. The smaller of the kind's limit
 *    and the deployment's `UPLOAD_DIRECT_MAX_MB` (lib/config.ts). A deployment
 *    with a proxy in front of the server that refuses large request bodies sets
 *    it under that proxy's cap, so every buffered upload route refuses what the
 *    proxy would cut, and says so, before the bytes are sent. Unset, nothing is
 *    lowered: every kind keeps its own limit.
 *
 * Read by the buffered upload routes only: `POST /v1/upload`, the older
 * `/v1/upload/image` and `/v1/upload/audio` (routes/upload.ts), and through
 * `tokenUploadLimit` the MCP upload link and page (routes/upload-proxy.ts,
 * routes/upload-handoff.ts) with everything that states their limit (the MCP
 * tool descriptions, the upload page, the upload widget). `GET /v1/uploads/limits`
 * (routes/upload-limits.ts) tells clients the same numbers. The upload memory
 * budget (lib/upload-buffer-budget.ts) is sized from the kinds' own limits,
 * not from this one: a lower limit only makes each request smaller. The large-upload
 * lane (routes/large-upload.ts) sends its bytes straight to storage and is not
 * limited by the setting.
 *
 * A leaf: it imports the settings and nothing that imports it back.
 */
import { SPEAKER_TRACKS_MAX_BYTES } from "@nodaro/shared/edl"
import { config } from "./config.js"
import type { FileCategory } from "../utils/file-validation.js"

const MIB = 1024 * 1024

/** Each kind's own limit, before the deployment setting. */
const KIND_LIMITS: Readonly<Record<FileCategory, number>> = {
  image: 25 * MIB,
  video: 500 * MIB,
  audio: 50 * MIB,
  document: 25 * MIB, // one LLM call reads up to 6 MB of documents: lib/llm-files.ts
  data: 50 * MIB,
}

/** A kind this table does not name (none today) takes this. */
const DEFAULT_KIND_LIMIT = 50 * MIB

/** The kinds a client uploads through `POST /v1/upload` and is told about by `GET /v1/uploads/limits`. */
export const ADVERTISED_UPLOAD_KINDS = ["image", "audio", "video", "document"] as const satisfies readonly FileCategory[]

/** What `/v1/upload/image` and `/v1/upload/audio` take, before the deployment setting. */
export const LEGACY_UPLOAD_KIND_LIMIT = 50 * MIB

/** The largest value `UPLOAD_DIRECT_MAX_MB` takes: the largest kind's own limit (video's). */
export const UPLOAD_DIRECT_MAX_MB_CEILING = 500

/** The kind's own limit, before the deployment setting (`getSizeLimit`). */
export function uploadKindLimit(category: FileCategory): number {
  return KIND_LIMITS[category] ?? DEFAULT_KIND_LIMIT
}

/**
 * The most one request may carry, in bytes, from `UPLOAD_DIRECT_MAX_MB`.
 * Infinity when it is unset, or not a positive whole number: then nothing is
 * lowered.
 *
 * One read failure is tolerated: a test's stand-in settings module that has
 * no `config` export ({@link isStandInWithoutConfig}). Modules that size
 * themselves when they load (utils/file-validation.ts) are loaded by many such
 * tests, and must load there as before this setting existed. Any other failure
 * to read the settings (an import cycle reading `config` before it exists)
 * is thrown, never taken as "lower nothing"; and should the stand-in failure
 * ever appear outside a test run, it is logged once.
 */
export function directUploadCapBytes(): number {
  let mb: unknown
  try {
    mb = (config as { UPLOAD_DIRECT_MAX_MB?: unknown }).UPLOAD_DIRECT_MAX_MB
  } catch (err) {
    if (!isStandInWithoutConfig(err)) throw err
    if (!process.env.VITEST && !loggedUnreadable) {
      loggedUnreadable = true
      console.error("[upload-limits] the settings module has no `config`: UPLOAD_DIRECT_MAX_MB is not applied")
    }
    return Number.POSITIVE_INFINITY
  }
  return typeof mb === "number" && Number.isSafeInteger(mb) && mb > 0 ? mb * MIB : Number.POSITIVE_INFINITY
}

let loggedUnreadable = false

/** The error a test runner raises on reading `config` from a stand-in settings module that does not define it. */
export function isStandInWithoutConfig(err: unknown): boolean {
  return err instanceof Error && /^\[vitest\] No "config" export is defined on the /.test(err.message)
}

/** The most a file of `category` may be when it is sent in one request: its kind's limit, lowered by the setting. */
export function directUploadLimit(category: FileCategory): number {
  return Math.min(uploadKindLimit(category), directUploadCapBytes())
}

/**
 * The size above which a client sends a video or audio file through the
 * large-upload lane on its own, when the deployment turns that on
 * (`LARGE_UPLOAD_AUTO`): 64 MiB, or the kind's direct limit when that is
 * lower (a client takes the smaller of the two).
 */
export const LARGE_UPLOAD_THRESHOLD_BYTES = 64 * MIB

/**
 * {@link LARGE_UPLOAD_THRESHOLD_BYTES} while `LARGE_UPLOAD_AUTO` is `on`;
 * null while it is off (or a test's stand-in settings define none): clients
 * then use the lane only for a file `POST /v1/upload` cannot take.
 */
export function largeUploadThresholdBytes(): number | null {
  let auto: unknown
  try {
    auto = (config as { LARGE_UPLOAD_AUTO?: unknown }).LARGE_UPLOAD_AUTO
  } catch (err) {
    if (!isStandInWithoutConfig(err)) throw err
    return null
  }
  return auto === "on" ? LARGE_UPLOAD_THRESHOLD_BYTES : null
}

/** What `/v1/upload/image` and `/v1/upload/audio` take: their own 50 MB, lowered by the setting. */
export function legacyDirectUploadLimit(): number {
  return Math.min(LEGACY_UPLOAD_KIND_LIMIT, directUploadCapBytes())
}

/** A face-track JSON file (`purpose=speaker-tracks`) on `POST /v1/upload`: its own cap, lowered by the setting. */
export function speakerTracksDirectUploadLimit(): number {
  return Math.min(SPEAKER_TRACKS_MAX_BYTES, directUploadCapBytes())
}

/**
 * Room for what a multipart form carries beside the file: the boundaries, the
 * file part's headers and any small field sent after the file. A form whose
 * declared length is over a limit by more than this is refused before its
 * file is read; one within it is read and checked on its real size.
 */
export const UPLOAD_FORM_ENVELOPE_BYTES = 64 * 1024

/**
 * When a request's declared `Content-Length` shows a file over `limit` even
 * after {@link UPLOAD_FORM_ENVELOPE_BYTES} for the form around it: the least
 * the file can be (the declared length less that room). Null when it may fit,
 * and with no declared length (a chunked body is checked as it arrives).
 */
export function declaredFileOverLimit(contentLength: string | string[] | undefined, limit: number): number | null {
  const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength)
  if (!Number.isFinite(declared)) return null
  const fileAtLeast = declared - UPLOAD_FORM_ENVELOPE_BYTES
  return fileAtLeast > limit ? fileAtLeast : null
}
