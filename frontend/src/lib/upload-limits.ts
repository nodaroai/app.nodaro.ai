import { uploadKindOf as serverKindOf, type TypeTables } from "@nodaro/sdk/upload-kinds"
import { tx, type MessageKey } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"

/**
 * What the server takes in one upload, and the editor's check of a file
 * against it before a byte is sent.
 *
 * The numbers are the server's (`GET /v1/uploads/limits`), never the editor's
 * own: a deployment may lower them. `lib/api.ts` fetches and caches the answer
 * and asks {@link directUploadCheck} before every upload; this module holds
 * only what is pure (reading the answer, the check, the refusal and its words),
 * so it imports nothing that imports it back.
 */

/** The kinds `GET /v1/uploads/limits` states a direct limit for. */
export const UPLOAD_KINDS = ["image", "audio", "video", "document"] as const
export type UploadKind = (typeof UPLOAD_KINDS)[number]

export interface DirectKindLimit {
  /** The largest file of this kind one `POST /v1/upload` request takes, in bytes. */
  readonly maxBytes: number
  /** The types the server takes as this kind. */
  readonly mimeTypes: readonly string[]
}

/**
 * The large-upload lane as the limits describe it: the file goes straight to
 * storage in parts (`POST /v1/uploads/large/*`), sent by the SDK's own upload
 * code (`lib/sdk-upload.ts`).
 */
export interface LargeLaneLimits {
  /** Whether the lane is open on this deployment. */
  readonly available: boolean
  /** The kinds the lane takes (video and audio). */
  readonly kinds: readonly UploadKind[]
  /** The largest file the lane takes, in bytes. */
  readonly maxBytes: number
  /**
   * The deployment's switch for automatic lane use: a file of a lane kind
   * larger than this (or than its kind's direct limit, when that is lower)
   * goes through the lane. Null when the deployment did not turn it on: the
   * editor then never uses the lane, and a file over its direct limit is
   * refused as before.
   */
  readonly thresholdBytes: number | null
}

export interface UploadLimits {
  /** Per kind; a kind the answer does not name is not checked. */
  readonly direct: Partial<Record<UploadKind, DirectKindLimit>>
  /** The large-upload lane; closed (`available: false`, no threshold) when the answer does not describe it. */
  readonly large: LargeLaneLimits
  /**
   * How the server reads a file's type (`typeResolution`), when the answer
   * carries it whole: what the lane decision reads a file's kind with, the
   * SDK's way (`laneRouteOf`).
   */
  readonly typeResolution?: TypeTables
}

/** The lane of an answer that does not describe one: closed, and never used. */
const CLOSED_LANE: LargeLaneLimits = { available: false, kinds: [], maxBytes: 0, thresholdBytes: null }

/** A size the server sent, taken as the SDK takes it (`parseLimits` in `@nodaro/sdk`): any finite number above zero. */
const isPositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0

/** `large` of the limits' answer. A lane without a valid `maxBytes` is closed; a malformed threshold is no threshold. */
function parseLargeLane(value: unknown): LargeLaneLimits {
  if (!isRecord(value)) return CLOSED_LANE
  const { available, kinds, maxBytes, thresholdBytes } = value
  if (available !== true || !isPositive(maxBytes)) return CLOSED_LANE
  const laneKinds = Array.isArray(kinds) ? kinds.filter((k): k is UploadKind => typeof k === "string" && isUploadKind(k)) : []
  return { available: true, kinds: laneKinds, maxBytes, thresholdBytes: isPositive(thresholdBytes) ? thresholdBytes : null }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The answer of `GET /v1/uploads/limits` (`{ data: { direct, large } }`), or
 * null when it is not that shape. A kind whose entry is malformed is left out,
 * so a file of that kind is sent unchecked rather than refused on a bad number.
 */
export function parseUploadLimits(body: unknown): UploadLimits | null {
  const data = isRecord(body) ? body.data : undefined
  const direct = isRecord(data) ? data.direct : undefined
  if (!isRecord(direct)) return null
  const kinds: Partial<Record<UploadKind, DirectKindLimit>> = {}
  for (const kind of UPLOAD_KINDS) {
    const entry = direct[kind]
    if (!isRecord(entry)) continue
    const { maxBytes, mimeTypes } = entry
    if (!isPositive(maxBytes)) continue
    const types = Array.isArray(mimeTypes) ? mimeTypes.filter((t): t is string => typeof t === "string") : []
    kinds[kind] = { maxBytes, mimeTypes: types.map((t) => t.toLowerCase()) }
  }
  const typeResolution = parseTypeResolution(isRecord(data) ? data.typeResolution : undefined)
  return { direct: kinds, large: parseLargeLane(isRecord(data) ? data.large : undefined), ...(typeResolution ? { typeResolution } : {}) }
}

/** A table of strings to strings, lowercased; undefined when any entry is not a string. */
/**
 * The most entries one `typeResolution` table may have, as the SDK reads them
 * (its `TYPE_TABLE_MAX_ENTRIES`): a larger one is not a table to read types
 * with, and types are then read without it.
 */
export const TYPE_TABLE_MAX_ENTRIES = 1000

function stringTable(value: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRecord(value) || Object.keys(value).length > TYPE_TABLE_MAX_ENTRIES) return undefined
  const out: Record<string, string> = Object.create(null) as Record<string, string>
  for (const [key, type] of Object.entries(value)) {
    if (typeof type !== "string") return undefined
    out[key.toLowerCase()] = type.toLowerCase()
  }
  return out
}

/** `typeResolution` of the limits' answer, when all three tables are whole; else undefined (read without them). */
function parseTypeResolution(value: unknown): TypeTables | undefined {
  if (!isRecord(value) || !Array.isArray(value.uninformative) || value.uninformative.length > TYPE_TABLE_MAX_ENTRIES) return undefined
  const aliases = stringTable(value.aliases)
  const extensions = stringTable(value.extensions)
  const uninformative = value.uninformative
  if (!aliases || !extensions || !uninformative.every((t): t is string => typeof t === "string")) return undefined
  return { aliases, extensions, uninformative: uninformative.map((t) => t.toLowerCase()) }
}

/** A file's type as the server reads it: lower case, without parameters (`audio/webm;codecs=opus`). */
function baseType(type: string): string {
  return type.split(";")[0]!.trim().toLowerCase()
}

/** The kinds a type's top level names when the server's lists do not hold the exact spelling (`image/jpg`, `video/x-m4v`). */
const KIND_OF_TOP_LEVEL: Readonly<Record<string, UploadKind>> = { image: "image", audio: "audio", video: "video" }

/**
 * The kind the server will take `type` as: the kind whose types list it, else
 * the kind its top level names (an alias the server resolves, such as
 * `image/jpg`). Null when neither says (no type, a generic one): such a file
 * is not checked here, and the server decides.
 */
export function uploadKindOf(type: string, limits: UploadLimits): UploadKind | null {
  const base = baseType(type)
  if (!base) return null
  for (const kind of UPLOAD_KINDS) {
    if (limits.direct[kind]?.mimeTypes.includes(base)) return kind
  }
  return KIND_OF_TOP_LEVEL[base.split("/")[0]!] ?? null
}

export type DirectUploadCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: UploadKind; readonly sizeBytes: number; readonly limitBytes: number }

/**
 * Whether `file` fits one direct upload. A file larger than its kind's limit
 * does not; one of a kind the limits do not state, or with no limits at all
 * (they could not be read), is let through for the server to decide.
 */
export function directUploadCheck(file: { readonly size: number; readonly type: string }, limits: UploadLimits | null): DirectUploadCheck {
  if (!limits) return { ok: true }
  const kind = uploadKindOf(file.type, limits)
  const limit = kind ? limits.direct[kind] : undefined
  if (!kind || !limit || file.size <= limit.maxBytes) return { ok: true }
  return { ok: false, kind, sizeBytes: file.size, limitBytes: limit.maxBytes }
}

/** What the lane decision reads of the limits: the editor's parsed answer, or the SDK's own read of it. */
export interface LaneRuleLimits {
  readonly direct: Readonly<Record<string, { readonly maxBytes: number; readonly mimeTypes: readonly string[] } | undefined>>
  readonly large: {
    readonly available: boolean
    readonly kinds: readonly string[]
    readonly maxBytes: number
    readonly thresholdBytes?: number | null
  }
  readonly typeResolution?: TypeTables
}

/** A file as the lane decision reads it. */
export interface RoutedFile {
  readonly size: number
  readonly type: string
  readonly name?: string
}

/**
 * The SDK's own rule for `uploads.upload` (with automatic lane use): whether
 * it sends `file` through the large-upload lane, refuses it as over the lane's
 * own limit, or neither (null: it sends the file in one request, or refuses it
 * over its direct limit). The file's kind is read the SDK's way, with the
 * server's `typeResolution`, so a type the SDK gives no kind never takes the
 * lane here either. The lane is used only when the deployment turned automatic
 * lane use on (`large.thresholdBytes`), the lane is open and takes the kind,
 * and the file is over the threshold or over its kind's direct limit,
 * whichever is lower. `directTakes`: the direct route takes the file too.
 */
export function laneRouteOf(
  file: RoutedFile,
  limits: LaneRuleLimits,
):
  | { readonly route: "lane"; readonly directTakes: boolean; readonly kind: string; readonly directLimitBytes: number }
  | { readonly route: "refused"; readonly kind: string; readonly limitBytes: number }
  | null {
  const read = serverKindOf(file.type, file.name, limits.direct, limits.typeResolution)
  const direct = read ? limits.direct[read.kind] : undefined
  if (!read || !direct) return null
  const { available, kinds, maxBytes, thresholdBytes } = limits.large
  if (!available || thresholdBytes === undefined || thresholdBytes === null || !kinds.includes(read.kind)) return null
  const overDirect = file.size > direct.maxBytes
  if (!(file.size > Math.min(thresholdBytes, direct.maxBytes) && (file.size <= maxBytes || overDirect))) return null
  if (read.certain && file.size > maxBytes) return { route: "refused", kind: read.kind, limitBytes: maxBytes }
  return { route: "lane", directTakes: !overDirect, kind: read.kind, directLimitBytes: direct.maxBytes }
}

/**
 * How a file goes up, decided from the limits before a byte is sent:
 *  - `lane`: where the SDK's own rule sends it through the large-upload lane
 *    ({@link laneRouteOf}); `directTakes`: the direct route takes it too, so
 *    it may go there if the lane turns out closed. `kind` and
 *    `directLimitBytes` are what the file is refused with should the SDK not
 *    send it through the lane after all;
 *  - otherwise exactly as before the lane: `refused` over its kind's direct
 *    limit (the editor's own reading of the kind, {@link directUploadCheck}),
 *    else `direct`.
 */
export type UploadRoute =
  | { readonly route: "direct" }
  | { readonly route: "lane"; readonly directTakes: boolean; readonly kind: UploadKind; readonly directLimitBytes: number }
  | { readonly route: "refused"; readonly kind: UploadKind; readonly sizeBytes: number; readonly limitBytes: number }

export function uploadRouteOf(file: RoutedFile, limits: UploadLimits | null): UploadRoute {
  if (!limits) return { route: "direct" }
  const lane = laneRouteOf(file, limits)
  // The SDK's kinds are the limits' own: those the editor knows (a newer server's other kind keeps today's route).
  if (lane && isUploadKind(lane.kind)) {
    if (lane.route === "refused") return { route: "refused", kind: lane.kind, sizeBytes: file.size, limitBytes: lane.limitBytes }
    return { route: "lane", directTakes: lane.directTakes, kind: lane.kind, directLimitBytes: lane.directLimitBytes }
  }
  const check = directUploadCheck(file, limits)
  return check.ok ? { route: "direct" } : { route: "refused", kind: check.kind, sizeBytes: check.sizeBytes, limitBytes: check.limitBytes }
}

const MIB = 1024 * 1024

/**
 * Megabytes as the server counts them (1 MB = 1024 × 1024 bytes), to one
 * decimal place in the interface language. A file's size is rounded up and a
 * limit down, so a file just over the limit never reads as the limit itself.
 */
function megabytes(bytes: number, round: "up" | "down"): string {
  const tenths = bytes / MIB * 10
  const value = (round === "up" ? Math.ceil(tenths) : Math.floor(tenths)) / 10
  return formatNumber(value, { maximumFractionDigits: 1 })
}

const TOO_LARGE_KEY: Readonly<Record<UploadKind, MessageKey>> = {
  image: "apiErr.uploadTooLargeImage",
  audio: "apiErr.uploadTooLargeAudio",
  video: "apiErr.uploadTooLargeVideo",
  document: "apiErr.uploadTooLargeDocument",
}

export interface UploadTooLargeDetails {
  readonly fileName: string
  readonly sizeBytes: number
  /** The limit the file is over, when it is known. */
  readonly limitBytes: number | null
  /** The kind the limit is for, when it is known. */
  readonly kind: UploadKind | null
  /**
   * The bytes being sent are not the file the person picked: an image cropped
   * or converted in the browser, whose size the editing changed (converting
   * can make it larger as well as smaller).
   */
  readonly edited?: boolean
}

/** "clip.mp4 is 120 MB. The largest video you can upload is 95 MB.", in the interface language. */
export function uploadTooLargeMessage({ fileName, sizeBytes, limitBytes, kind, edited }: UploadTooLargeDetails): string {
  const name = fileName
  const size = megabytes(sizeBytes, "up")
  if (limitBytes === null) return tx("apiErr.uploadTooLargeNoLimit", { name, size })
  const limit = megabytes(limitBytes, "down")
  // Only an image is edited in the browser before it is sent (video and audio go as picked).
  if (edited && kind === "image") return tx("apiErr.uploadTooLargeEditedImage", { name, size, limit })
  return tx(kind ? TOO_LARGE_KEY[kind] : "apiErr.uploadTooLargeFile", { name, size, limit })
}

/**
 * A file larger than the server takes in one upload: refused by the editor
 * before it is sent, or by the server. Never a storage refusal (that is
 * `StorageExceededError`, which offers more storage): more storage would not
 * make this file fit.
 */
export class UploadTooLargeError extends Error implements UploadTooLargeDetails {
  readonly fileName: string
  readonly sizeBytes: number
  readonly limitBytes: number | null
  readonly kind: UploadKind | null

  constructor(details: UploadTooLargeDetails) {
    super(uploadTooLargeMessage(details))
    this.name = "UploadTooLargeError"
    this.fileName = details.fileName
    this.sizeBytes = details.sizeBytes
    this.limitBytes = details.limitBytes
    this.kind = details.kind
  }
}

/**
 * A file this large sent with no limits known may have been cut on its way for
 * its size, by something between that the page cannot read: kept well under
 * any request-body cap a deployment is likely to sit behind.
 */
export const MAY_BE_TOO_LARGE_UNCHECKED_BYTES = 50 * MIB

/**
 * An upload whose request never got an answer: the connection failed, or
 * something between cut the request. `mayBeTooLarge` when the file was sent
 * unchecked (no limits known) and is large enough that its size may be why.
 */
export class UploadNotSentError extends Error {
  readonly fileName: string
  readonly mayBeTooLarge: boolean

  constructor(fileName: string, { mayBeTooLarge = false }: { readonly mayBeTooLarge?: boolean } = {}) {
    super(tx(mayBeTooLarge ? "apiErr.uploadNotSentMaybeTooLarge" : "apiErr.uploadNotSent", { name: fileName }))
    this.name = "UploadNotSentError"
    this.fileName = fileName
    this.mayBeTooLarge = mayBeTooLarge
  }
}

/**
 * The server's refusal of an upload, already worded for the person (its
 * translated reason, or the server's own words in English): a sentence the
 * app shows as it is, unlike an error raised on the way that carries
 * technical text.
 */
export class UploadRefusedError extends Error {
  /** The answer's HTTP status, when the server answered (0 or absent: none known). */
  readonly status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = "UploadRefusedError"
    this.status = status
  }
}

const UNIT_BYTES: Readonly<Record<string, number>> = { B: 1, KB: 1024, MB: MIB, GB: 1024 * MIB }

/** "95.0 MB" as the server writes it, in bytes. */
function serverSize(value: string, unit: string): number | null {
  const n = Number(value)
  const scale = UNIT_BYTES[unit]
  return Number.isFinite(n) && scale !== undefined ? Math.round(n * scale) : null
}

function isUploadKind(value: string): value is UploadKind {
  return (UPLOAD_KINDS as readonly string[]).includes(value)
}

/**
 * The server's refusal of a file too large for one upload, read from its
 * answer: the limit and the kind. Null for any other answer. Three shapes:
 *  - `400 validation_error` with `reason: "file_too_large"`, `limitBytes` and
 *    `kind` (`POST /v1/upload` and the older image and audio routes): those
 *    fields are read first; a server from before them is read from its words,
 *    "File too large (120.0 MB). Maximum for video: 95.0 MB" (`POST /v1/upload`)
 *    or "File too large. Maximum: 50 MB" (the older routes);
 *  - `413` with no answer of the server's own shape: past the form's own cap, or cut on the way.
 * A `413` with a code of its own (`storage_limit_exceeded`, `upload_exceeds_server_budget`) is not this.
 */
export function serverTooLargeRefusal(
  status: number,
  body: unknown,
): { readonly limitBytes: number | null; readonly kind: UploadKind | null } | null {
  const error = isRecord(body) && isRecord(body.error) ? body.error : null
  const code = typeof error?.code === "string" ? error.code : undefined
  const message = typeof error?.message === "string" ? error.message : ""
  if (status === 400 && code === "validation_error" && error?.reason === "file_too_large") {
    const limit = error.limitBytes
    const kind = typeof error.kind === "string" && isUploadKind(error.kind) ? error.kind : null
    if (typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0) return { limitBytes: limit, kind }
  }
  if (status === 400 && code === "validation_error" && /^File too large\b/.test(message)) {
    const perKind = /Maximum for (\w+): ([\d.]+) (B|KB|MB|GB)\b/.exec(message)
    if (perKind) {
      const kind = perKind[1]!
      return { limitBytes: serverSize(perKind[2]!, perKind[3]!), kind: isUploadKind(kind) ? kind : null }
    }
    const legacy = /Maximum: ([\d.]+) (B|KB|MB|GB)\b/.exec(message)
    return { limitBytes: legacy ? serverSize(legacy[1]!, legacy[2]!) : null, kind: null }
  }
  if (status === 413 && code === undefined) return { limitBytes: null, kind: null }
  return null
}

/**
 * Why an upload through the large-upload lane did not finish, for the cases
 * the direct route never meets. `interrupted`: a part or the last answer was
 * lost on the way (trying again with the same file continues where it
 * stopped); `unavailable`: the lane is closed here; `busy`: the lane cannot
 * take uploads for a moment; `tooManyOpen`: the account has too many
 * unfinished large uploads; `inProgress`: the same file is still going up or
 * being saved elsewhere; `tooLong`: the file is longer than the lane takes;
 * `interruptedRetry`: interrupted where trying again cannot continue it (its
 * retry key could not be kept), so it starts over.
 */
export type LaneFailureReason = "interrupted" | "interruptedRetry" | "unavailable" | "busy" | "tooManyOpen" | "inProgress" | "tooLong"

const LANE_FAILURE_KEY: Readonly<Record<LaneFailureReason, MessageKey>> = {
  interrupted: "apiErr.uploadInterrupted",
  interruptedRetry: "apiErr.uploadInterruptedRetry",
  unavailable: "apiErr.uploadLaneUnavailable",
  busy: "apiErr.uploadLaneBusy",
  tooManyOpen: "apiErr.uploadTooManyOpen",
  inProgress: "apiErr.uploadInProgress",
  tooLong: "apiErr.uploadTooLong",
}

/** A large upload that did not finish, worded for the person. Carries no retry key and nothing technical. */
export class UploadLaneError extends Error {
  readonly reason: LaneFailureReason
  readonly fileName: string

  constructor(reason: LaneFailureReason, fileName: string) {
    super(tx(LANE_FAILURE_KEY[reason], { name: fileName }))
    this.name = "UploadLaneError"
    this.reason = reason
    this.fileName = fileName
  }
}
