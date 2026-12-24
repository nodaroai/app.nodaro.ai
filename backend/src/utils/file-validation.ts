import { SUNO_MIDI_MAX_BYTES } from "@nodaro/shared/models"
import { supabase } from "../lib/supabase.js"
import { resolveEffectiveTier } from "@nodaro/shared/credits"
import { hasCredits } from "../lib/config.js"
import { deploymentPayerActive } from "../lib/deployment-payer.js"
import { TIER_STORAGE_LIMITS } from "../ee/billing/stripe-config.js"
import { directUploadLimit, uploadKindLimit } from "../lib/upload-limits.js"

// ============================================================
// MIME Type Validation
// ============================================================

const ALLOWED_MIME_TYPES: Record<string, ReadonlyArray<string>> = {
  image: [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/avif",
    "image/heic",
    "image/heif",
  ],
  video: [
    "video/mp4",
    "video/webm",
    "video/quicktime",
    "video/x-msvideo",
  ],
  audio: [
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/mp4",
    "audio/x-m4a",
    "audio/aac",
    "audio/ogg",
    "audio/webm",
    "audio/flac",
    "audio/x-flac",
  ],
  data: [
    "audio/midi",
    "application/json",
  ],
  // Documents an LLM reads (decided 2026-11-13: PDF only — the aggregator
  // refused text and Word files). Stored as an asset of type `document`.
  document: [
    "application/pdf",
  ],
}

const ALL_ALLOWED_TYPES = new Set(
  Object.values(ALLOWED_MIME_TYPES).flat()
)

// ============================================================
// Types
// ============================================================

export type FileCategory = "image" | "video" | "audio" | "data" | "document"

export interface ValidationResult {
  readonly valid: boolean
  readonly error?: string
  readonly category?: FileCategory
  /** On a size refusal: the limit the file is over, in bytes. */
  readonly limitBytes?: number
  /** The CANONICAL type the file was accepted as — `resolveUploadMime`'s
   *  output, which may differ from what the client declared (an alias, or a
   *  generic `application/octet-stream` resolved by filename). Callers must
   *  store and forward THIS, not the declared value. */
  readonly mimeType?: string
}

export interface StorageQuotaResult {
  readonly allowed: boolean
  readonly error?: string
  readonly usedBytes?: number
  readonly quotaBytes?: number
  readonly remainingBytes?: number
  readonly tier?: string
}

// ============================================================
// Helpers
// ============================================================

/**
 * MIME RESOLUTION — what the client DECLARED vs what the file IS.
 *
 * A browser upload carries whatever type the OS handed the file input, and
 * that is not always the canonical spelling in `ALLOWED_MIME_TYPES`:
 *
 *  - **Aliases.** Windows maps `.aac` to `audio/vnd.dlna.adts` (its ADTS
 *    container type), Safari sends `image/jpg`, MediaRecorder sends
 *    `audio/webm;codecs=opus`. All of these are formats we accept and
 *    advertise — rejecting them tells the user their `.aac` file is an
 *    "unsupported file type" while the same message lists `aac` as accepted.
 *  - **Generic.** With no registry entry the platform falls back to
 *    `application/octet-stream`, which says nothing at all. There the
 *    filename EXTENSION is the only signal, so it decides.
 *
 * Resolution is not a security boundary and does not weaken one: the declared
 * type was always client-controlled, and an extension is exactly as forgeable.
 * The bytes are what the downstream processors (sharp, ffprobe) actually read,
 * and the deployment upload policy sees the resolved type plus the buffer.
 *
 * An unknown type resolves to itself, so `validateFile` still rejects it with
 * the honest message.
 */
export const MIME_ALIASES: Readonly<Record<string, string>> = {
  // audio
  "audio/vnd.dlna.adts": "audio/aac",   // Windows' type for a plain .aac file
  "audio/aacp": "audio/aac",
  "audio/x-aac": "audio/aac",
  "audio/m4a": "audio/mp4",
  "audio/mp4a-latm": "audio/mp4",
  "audio/x-mp4a-latm": "audio/mp4",
  "audio/mpeg3": "audio/mpeg",
  "audio/x-mpeg": "audio/mpeg",
  "audio/x-mpeg-3": "audio/mpeg",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/x-pn-wav": "audio/wav",
  "audio/vorbis": "audio/ogg",
  "audio/x-ogg": "audio/ogg",
  "audio/x-vorbis+ogg": "audio/ogg",
  // video
  "video/x-quicktime": "video/quicktime",
  "video/mov": "video/quicktime",
  "video/avi": "video/x-msvideo",
  "video/msvideo": "video/x-msvideo",
  "video/x-avi": "video/x-msvideo",
  "video/x-m4v": "video/mp4",
  "video/mpeg4": "video/mp4",
  "video/x-matroska-webm": "video/webm",
  // image
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/x-png": "image/png",
  "image/heic-sequence": "image/heic",
  "image/heif-sequence": "image/heif",
  // data
  "text/json": "application/json",
  "audio/x-midi": "audio/midi",
  "application/x-midi": "audio/midi",
  // document
  "application/x-pdf": "application/pdf",
}

/**
 * Declared types that carry no information — the filename decides instead.
 * The SDK keeps a copy, with `MIME_ALIASES` and `EXTENSION_MIME`, to read a
 * file's kind before sending it (`packages/client/src/upload-kinds.ts`;
 * `__tests__/upload-kind-parity.test.ts` holds the copies equal).
 */
export const UNINFORMATIVE_MIME_TYPES: ReadonlySet<string> = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
  "application/binary",
  "application/download",
  "application/force-download",
  "application/unknown",
  "*/*",
])

/**
 * Extension → canonical accepted type. Only extensions we already accept.
 * The editor agent's text rule lets a media file name of each of these through
 * (`ee/lib/editor-agent/shown-text.ts` `MEDIA_FILE_EXTENSIONS`, held to it).
 */
export const EXTENSION_MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", jpe: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heic: "image/heic", heif: "image/heif",
  mp4: "video/mp4", m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime", qt: "video/quicktime",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav", wave: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac", adts: "audio/aac",
  ogg: "audio/ogg", oga: "audio/ogg",
  weba: "audio/webm",
  flac: "audio/flac",
  json: "application/json",
  mid: "audio/midi",
  midi: "audio/midi",
  pdf: "application/pdf",
}

/** Canonical accepted type for `filename`'s extension, or null. */
function mimeFromFilename(filename?: string | null): string | null {
  if (!filename) return null
  const dot = filename.lastIndexOf(".")
  if (dot < 0 || dot === filename.length - 1) return null
  return EXTENSION_MIME[filename.slice(dot + 1).toLowerCase()] ?? null
}

/**
 * The canonical type an upload should be validated and stored as.
 *
 * Order: strip parameters (`audio/webm;codecs=opus`) → already canonical →
 * known alias → uninformative, so fall back to the filename extension →
 * otherwise return it unchanged so the caller rejects it honestly.
 */
export function resolveUploadMime(
  declaredMime: string | null | undefined,
  filename?: string | null,
): string {
  const declared = (declaredMime ?? "").split(";")[0]!.trim().toLowerCase()
  if (ALL_ALLOWED_TYPES.has(declared)) return declared
  const alias = MIME_ALIASES[declared]
  if (alias) return alias
  if (UNINFORMATIVE_MIME_TYPES.has(declared)) {
    const byExtension = mimeFromFilename(filename)
    if (byExtension) return byExtension
  }
  return declared
}

/** Human category names for the "Accepted types" sentence. */
const CATEGORY_LABELS: Readonly<Record<FileCategory, string>> = {
  image: "images",
  video: "videos",
  audio: "audio",
  data: "data",
  document: "documents",
}

/** The types `POST /v1/upload` takes as `category` (`GET /v1/uploads/limits` lists them). */
export function uploadTypesOf(category: FileCategory): ReadonlyArray<string> {
  return ALLOWED_MIME_TYPES[category] ?? []
}

/**
 * The accepted-types sentence, DERIVED from `ALLOWED_MIME_TYPES` rather than
 * hand-written — the hand-written copy had already drifted (it advertised
 * neither flac, webm audio nor json, all of which the table accepts).
 */
export function acceptedTypesSentence(): string {
  const parts = (Object.keys(ALLOWED_MIME_TYPES) as FileCategory[]).map((category) => {
    const extensions = [
      ...new Set(ALLOWED_MIME_TYPES[category]!.map(getExtensionFromMime)),
    ].filter((ext) => ext !== "bin")
    return `${CATEGORY_LABELS[category]} (${extensions.join(", ")})`
  })
  return `Accepted types: ${parts.join(", ")}`
}

/**
 * Detect file category from MIME type
 */
export function detectCategory(mimeType: string): FileCategory | null {
  for (const [category, types] of Object.entries(ALLOWED_MIME_TYPES)) {
    if (types.includes(mimeType)) {
      return category as FileCategory
    }
  }
  return null
}

/**
 * Get file extension from MIME type
 */
export function getExtensionFromMime(mimeType: string): string {
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/heif": "heif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-msvideo": "avi",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/ogg": "ogg",
    "audio/webm": "weba",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
    "application/json": "json",
    "audio/midi": "mid",
    "application/pdf": "pdf",
    // Taken only by the MCP upload lanes (`TOKEN_UPLOAD_EXTRA_TYPES`).
    "video/x-matroska": "mkv",
  }
  return map[mimeType] ?? "bin"
}

/**
 * The size limit of a category: image 25 MB, video 500 MB, audio 50 MB,
 * document 25 MB (lib/upload-limits.ts). It also caps what the server fetches
 * for itself, so the deployment's direct upload limit (`UPLOAD_DIRECT_MAX_MB`)
 * never lowers it; the upload routes read `directUploadLimit` instead.
 */
export function getSizeLimit(category: FileCategory): number {
  return uploadKindLimit(category)
}

/**
 * Format bytes into human-readable string
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

// ============================================================
// Validation Functions
// ============================================================

/**
 * Validate file MIME type and size
 */
export function validateFile(
  mimeType: string,
  sizeBytes: number,
  filename?: string | null,
  /** A limit that replaces the category's for this one file (a face-track
   *  file, `lib/speaker-track-upload.ts`). */
  opts: { readonly maxBytes?: number } = {},
): ValidationResult {
  // What the file IS, not only what the client called it — see
  // `resolveUploadMime`. Callers forward `result.mimeType`, never `mimeType`.
  const resolved = resolveUploadMime(mimeType, filename)

  // Check MIME type
  if (!ALL_ALLOWED_TYPES.has(resolved)) {
    return {
      valid: false,
      error: `Unsupported file type: ${mimeType}. ${acceptedTypesSentence()}`,
    }
  }

  const category = detectCategory(resolved)
  if (!category) {
    return { valid: false, error: `Could not determine file category for: ${mimeType}` }
  }

  // Check size limit
  const limit = resolved === "audio/midi" ? SUNO_MIDI_MAX_BYTES : opts.maxBytes ?? getSizeLimit(category)
  if (sizeBytes > limit) {
    return {
      valid: false,
      error: `File too large (${formatBytes(sizeBytes)}). Maximum for ${category}: ${formatBytes(limit)}`,
      category,
      limitBytes: limit,
      mimeType: resolved,
    }
  }

  return { valid: true, category, mimeType: resolved }
}

/**
 * Check user's storage quota (cloud edition only)
 * Self-hosted: always allows
 */
export async function checkStorageQuota(
  userId: string,
  fileSizeBytes: number,
): Promise<StorageQuotaResult> {
  // Self-hosted: no quota enforcement
  if (!hasCredits()) {
    return { allowed: true }
  }

  // Deployment payer (item 9): media lives in the deployment's own
  // bucket — their space, their business. No per-user ceiling; per-user
  // LIMITS, if the deployment wants them, belong in their overlay hooks.
  if (deploymentPayerActive()) {
    return { allowed: true }
  }

  // Get user profile for tier, current storage usage, and admin-overridable limit
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("storage_used_bytes, storage_limit_bytes, tier, subscription_tier, lifetime_topup_credits")
    .eq("id", userId)
    .single()

  if (error || !profile) {
    return {
      allowed: false,
      error: "Could not verify storage quota: user profile not found",
    }
  }

  // Effective tier: payg users get the 10 GB basic-equivalent quota fallback.
  const tier = resolveEffectiveTier({
    tier: (profile.tier as string | null) ?? null,
    subscription_tier: (profile.subscription_tier as string | null) ?? null,
    lifetime_topup_credits: (profile.lifetime_topup_credits as number) ?? 0,
  })
  const usedBytes = profile.storage_used_bytes ?? 0
  const dbLimit = profile.storage_limit_bytes ?? 0
  const tierLimit = TIER_STORAGE_LIMITS[tier] ?? TIER_STORAGE_LIMITS.free
  // Use tier-based limit when DB has no value or the stale 500MB default (524288000)
  const quotaBytes = dbLimit > 0 && dbLimit !== 524288000 ? dbLimit : tierLimit

  const newUsed = usedBytes + fileSizeBytes
  if (newUsed > quotaBytes) {
    return {
      allowed: false,
      error: `Storage quota exceeded. Used: ${formatBytes(usedBytes)}, Quota: ${formatBytes(quotaBytes)}, File: ${formatBytes(fileSizeBytes)}`,
      usedBytes,
      quotaBytes,
      remainingBytes: Math.max(0, quotaBytes - usedBytes),
      tier,
    }
  }

  return {
    allowed: true,
    usedBytes,
    quotaBytes,
    remainingBytes: quotaBytes - newUsed,
    tier,
  }
}

/**
 * The bytes tracked against a user, read on their own. Under a deployment payer
 * `checkStorageQuota` answers with no figures, because no per-user ceiling is
 * enforced there, while the counter is still kept (`reserveStorageIfWithinLimit`
 * tracks without enforcing). `GET /v1/storage/status` reports it from here.
 *
 * Null when the row cannot be read or does not exist: never a figure the
 * caller could mistake for zero usage.
 */
export async function readTrackedStorageBytes(userId: string): Promise<number | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("storage_used_bytes")
    .eq("id", userId)
    .maybeSingle()
  if (error || !data) return null
  return Number((data as { storage_used_bytes?: number | null }).storage_used_bytes ?? 0)
}

/**
 * Update user's storage usage after upload
 */
export async function updateStorageUsage(
  userId: string,
  additionalBytes: number,
): Promise<void> {
  // Self-hosted: no tracking
  if (!hasCredits()) return

  const { error } = await supabase.rpc("increment_storage", {
    p_user_id: userId,
    p_bytes: additionalBytes,
  })

  if (error) {
    console.error("[updateStorageUsage] increment_storage RPC failed:", error.message)
  }
}

/**
 * Atomically reserve storage quota before an upload starts. Takes a row-level
 * lock on profiles and commits the increment only if the resulting usage stays
 * within the tier-resolved quota. This closes the concurrent-upload
 * oversubscription window that per-request snapshots leave open.
 *
 * Returns true on successful reservation. On self-hosted (`hasCredits()` false)
 * returns true without touching the DB, matching updateStorageUsage semantics.
 */
export async function reserveStorageIfWithinLimit(
  userId: string,
  bytes: number,
): Promise<boolean> {
  if (!hasCredits()) return true
  if (bytes <= 0) return true

  // Deployment payer (item 9): TRACK without ENFORCING — the per-user
  // counter keeps meaning something (the deployment can read it for its own
  // limits), but no requester is ever refused for space in a bucket the
  // deployment owns. refundStorage stays the exact inverse.
  if (deploymentPayerActive()) {
    await updateStorageUsage(userId, bytes)
    return true
  }

  const { data, error } = await supabase.rpc("reserve_storage_if_within_limit", {
    p_user_id: userId,
    p_bytes: bytes,
  })

  if (error) {
    console.error(
      "[reserveStorageIfWithinLimit] RPC failed:",
      error.message,
    )
    return false
  }

  return data === true
}

/**
 * Refund previously reserved storage bytes. Pairs with
 * reserveStorageIfWithinLimit after an upload either finishes smaller than
 * the reservation or fails entirely. Non-positive inputs and self-hosted
 * deployments are no-ops.
 */
export async function refundStorage(
  userId: string,
  bytes: number,
): Promise<void> {
  if (!hasCredits()) return
  if (bytes <= 0) return

  const { error } = await supabase.rpc("decrement_storage", {
    p_user_id: userId,
    p_bytes: bytes,
  })

  if (error) {
    console.error("[refundStorage] decrement_storage RPC failed:", error.message)
  }
}

/**
 * Account previously un-reserved storage bytes against a user. The increment
 * counterpart to {@link refundStorage} — used when bytes are committed to a
 * user's quota outside the reserve/refund path (e.g. a community listing copy
 * the publisher owns). Non-positive inputs and self-hosted deployments are
 * no-ops, matching refundStorage semantics.
 */
export async function accountStorage(
  userId: string,
  bytes: number,
): Promise<void> {
  if (!hasCredits()) return
  if (bytes <= 0) return

  const { error } = await supabase.rpc("increment_storage", {
    p_user_id: userId,
    p_bytes: bytes,
  })

  if (error) {
    console.error("[accountStorage] increment_storage RPC failed:", error.message)
  }
}

// ============================================================
// The MCP upload lanes (`PUT /v1/upload-proxy/:token`,
// `POST /v1/upload-page/send`, and `/v1/upload-page/:token` for a link minted before)
// ============================================================

/** The kind an MCP upload link is minted for. */
export type TokenUploadKind = "image" | "audio" | "video"

export const TOKEN_UPLOAD_KINDS: ReadonlyArray<TokenUploadKind> = ["image", "audio", "video"]

/**
 * What the MCP upload lanes take beyond the web upload's own types (decided
 * 2026-12-18: the web's list, plus the containers the upload tools already
 * named): Matroska video. Kept here, beside `ALLOWED_MIME_TYPES`, so the two
 * lists cannot drift; the web upload itself does not take these.
 */
const TOKEN_UPLOAD_EXTRA_TYPES: Readonly<Record<TokenUploadKind, ReadonlyArray<string>>> = {
  image: [],
  audio: [],
  video: ["video/x-matroska"],
}

/** Spellings and extensions of the extra types, resolved like `resolveUploadMime` resolves the web's. */
const TOKEN_UPLOAD_EXTRA_ALIASES: Readonly<Record<string, string>> = {
  "video/mkv": "video/x-matroska",
  "video/matroska": "video/x-matroska",
}
const TOKEN_UPLOAD_EXTRA_EXTENSIONS: Readonly<Record<string, string>> = {
  mkv: "video/x-matroska",
}

/** Every type an MCP upload of `kind` takes: the web upload's types of that kind, plus the extra containers. */
export function tokenUploadTypes(kind: TokenUploadKind): ReadonlyArray<string> {
  return [...ALLOWED_MIME_TYPES[kind]!, ...TOKEN_UPLOAD_EXTRA_TYPES[kind]]
}

/** The file extensions of those types (`png`, `jpg`, …), in list order, each once. */
export function tokenUploadExtensions(kind: TokenUploadKind): ReadonlyArray<string> {
  return [...new Set(tokenUploadTypes(kind).map(getExtensionFromMime))].filter((ext) => ext !== "bin")
}

/**
 * The file picker's `accept` list for an upload of `kind`: every type it takes
 * and their extensions, so a picker never offers what the upload refuses (an
 * SVG under `image/*`, say). The upload page and the upload widget share it.
 */
export function tokenUploadAccept(kind: TokenUploadKind): string {
  return [...tokenUploadTypes(kind), ...tokenUploadExtensions(kind).map((ext) => `.${ext}`)].join(",")
}

/**
 * The largest file an MCP upload of `kind` takes: the web upload's limit for
 * that kind, lowered by the deployment's `UPLOAD_DIRECT_MAX_MB`
 * (`directUploadLimit`, lib/upload-limits.ts), since each such upload is one
 * request to the API.
 */
export function tokenUploadLimit(kind: TokenUploadKind): number {
  return directUploadLimit(kind)
}

/** The largest file any MCP upload takes: what a lane's body limit is set to, before it knows the kind. */
export const TOKEN_UPLOAD_MAX_BYTES = Math.max(...TOKEN_UPLOAD_KINDS.map(tokenUploadLimit))

/** A limit in whole megabytes, as the refusals and the upload pages state it ("500 MB"). */
export function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

/** "A video upload takes mp4, webm, mov, avi or mkv, up to 500 MB." */
export function tokenUploadRuleSentence(kind: TokenUploadKind): string {
  const exts = tokenUploadExtensions(kind)
  const list = exts.length > 1 ? `${exts.slice(0, -1).join(", ")} or ${exts[exts.length - 1]}` : exts.join("")
  return `A${kind === "image" ? "n" : ""} ${kind} upload takes ${list}, up to ${megabytes(tokenUploadLimit(kind))}.`
}

/**
 * What a browser needs to resolve a picked file's type exactly as
 * `resolveTokenUploadMime` does, for an upload of `kind`: the accepted types,
 * the aliases that resolve to one of them, the uninformative types (the file
 * name then decides) and the extensions of this kind. The upload widget checks
 * a file with it before sending, so it never refuses a file the upload takes.
 */
export function tokenUploadClientRules(kind: TokenUploadKind): {
  readonly types: ReadonlyArray<string>
  readonly aliases: Readonly<Record<string, string>>
  readonly uninformative: ReadonlyArray<string>
  readonly extensions: Readonly<Record<string, string>>
} {
  const types = tokenUploadTypes(kind)
  const ofKind = (entries: Record<string, string>) =>
    Object.fromEntries(Object.entries(entries).filter(([, mime]) => types.includes(mime)))
  return {
    types,
    aliases: ofKind({ ...MIME_ALIASES, ...TOKEN_UPLOAD_EXTRA_ALIASES }),
    uninformative: [...UNINFORMATIVE_MIME_TYPES],
    extensions: ofKind({ ...EXTENSION_MIME, ...TOKEN_UPLOAD_EXTRA_EXTENSIONS }),
  }
}

/** The kind of an accepted MCP upload type, or null for a type no MCP upload takes. */
function tokenUploadKindOf(mime: string): TokenUploadKind | null {
  for (const kind of TOKEN_UPLOAD_KINDS) if (tokenUploadTypes(kind).includes(mime)) return kind
  return null
}

/**
 * The canonical type an MCP upload is checked and stored as: `resolveUploadMime`
 * (parameters stripped, aliases, the file name for an uninformative type), then
 * the extra containers' own spellings and extension.
 */
export function resolveTokenUploadMime(declaredMime: string | null | undefined, filename?: string | null): string {
  const resolved = resolveUploadMime(declaredMime, filename)
  if (ALL_ALLOWED_TYPES.has(resolved)) return resolved
  const alias = TOKEN_UPLOAD_EXTRA_ALIASES[resolved]
  if (alias) return alias
  if (UNINFORMATIVE_MIME_TYPES.has(resolved) && filename) {
    const dot = filename.lastIndexOf(".")
    const byExtension = dot >= 0 ? TOKEN_UPLOAD_EXTRA_EXTENSIONS[filename.slice(dot + 1).toLowerCase()] : undefined
    if (byExtension) return byExtension
  }
  return resolved
}

/** Why an MCP upload is refused: the lane answers `status` with `{ error: { code, message } }`. */
export interface TokenUploadRefusal {
  readonly status: 400 | 413
  readonly code: "unsupported_type" | "wrong_kind" | "file_too_large"
  readonly message: string
}

/**
 * Is the file's type one an upload of `kind` takes? The canonical type when it
 * is; otherwise `unsupported_type` (no MCP upload takes it — an SVG, a
 * document, an unknown type) or `wrong_kind` (another kind's type), each
 * message naming the types this upload takes.
 */
export function checkTokenUploadType(
  kind: TokenUploadKind,
  declaredMime: string | null | undefined,
  filename?: string | null,
): { readonly ok: true; readonly mime: string } | ({ readonly ok: false } & TokenUploadRefusal) {
  const mime = resolveTokenUploadMime(declaredMime, filename)
  if (tokenUploadTypes(kind).includes(mime)) return { ok: true, mime }
  const shown = (declaredMime ?? "").trim() || "no type"
  const other = tokenUploadKindOf(mime)
  if (other) {
    return { ok: false, status: 400, code: "wrong_kind", message: `Expected a ${kind} file (got ${shown}). ${tokenUploadRuleSentence(kind)}` }
  }
  return { ok: false, status: 400, code: "unsupported_type", message: `Unsupported file type: ${shown}. ${tokenUploadRuleSentence(kind)}` }
}

/** `file_too_large` (413) when `sizeBytes` is over the limit for `kind`; null when it fits. */
export function checkTokenUploadSize(kind: TokenUploadKind, sizeBytes: number): TokenUploadRefusal | null {
  const limit = tokenUploadLimit(kind)
  if (sizeBytes <= limit) return null
  return {
    status: 413,
    code: "file_too_large",
    message: `File too large (${formatBytes(sizeBytes)}). ${tokenUploadRuleSentence(kind)}`,
  }
}
