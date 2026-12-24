/**
 * The last steps of the token-authed MCP upload lanes — `PUT
 * /v1/upload-proxy/:token` (`prepare_*_upload`) and `POST
 * /v1/upload-page/:token` (`request_*_upload` and the upload widgets): the
 * file becomes one of the person's Media files (decided 2026-12-15), through
 * the funnel the web upload uses (lib/upload-media.ts).
 *
 * The Media id is minted with the upload link and carried in its signed token
 * (`assetId`), so the tool that minted the link can answer it before the bytes
 * arrive — the agent never sees the browser's completion in the handoff and
 * widget lanes. The record is written only here, when the bytes are stored: a
 * link that is never used leaves no record and no storage charge.
 *
 * A retried completion (the single-use claim fails open when Redis does)
 * finds the record already written under that id and answers it, without
 * storing or charging again; two racing past that lookup meet the id's
 * primary key, and the second refunds what it reserved.
 *
 * Called after the lane claimed the token. A storage refusal, a failed write
 * and a record that could not be written all give the claim (and any
 * reservation) back, so the same link — its announced address and Media id —
 * can be used again.
 */
import { randomUUID } from "node:crypto"
import { config } from "./config.js"
import { getExtensionFromMime, refundStorage } from "../utils/file-validation.js"
import { uploadKindFromMime } from "./upload-policy.js"
import { findUploadedMedia, putUploadObject, recordUploadedMedia, reserveUploadStorage, sanitizeUploadFilename } from "./upload-media.js"
import { deleteKeyRecordingFailure } from "./storage-delete.js"
import { sentMetadata, type SentFile } from "./upload-idempotency.js"
import type { TokenPayload } from "../routes/upload-proxy.js"

/** `assets.source_detail`'s cap (lib/job-source.ts). */
const SOURCE_DETAIL_MAX = 80

/** The MCP client's name as an upload token carries it: bounded, so a long app name cannot lengthen the link past the route's limit. */
export function tokenClientName(clientName: string): string {
  return clientName.slice(0, SOURCE_DETAIL_MAX)
}

export interface TokenUploadInput {
  payload: TokenPayload
  /** The final bytes: transcoded and remuxed, policed. */
  buffer: Buffer
  /** The type they are stored as. */
  mime: string
  /** The file's own name, when the lane has one (the handoff form). */
  filename?: string
  /**
   * What the request sent (before any conversion), when the lane knows it:
   * kept on the record (`sent_size_bytes`, `sent_sha256`), so a retry of the
   * same file whose first answer was lost can be told from another file
   * (routes/upload-handoff.ts) by its bytes, not only its size.
   */
  sent?: SentFile
  /** Gives the link back (its single-use claim): called when the file does not fit. */
  releaseClaim: () => Promise<void>
  log: { error: (obj: unknown, msg: string) => void }
}

export interface TokenUploadOutcome {
  status: number
  body: Record<string, unknown>
}

/** The Media file's name when the lane has none: its kind, the id's first characters, its extension. */
function madeFilename(kind: string, assetId: string, ext: string): string {
  return `${kind}-upload-${assetId.slice(0, 8)}.${ext}`
}

/**
 * Best-effort removal of what a failed completion stored: only when no record
 * of this person's names the id (a record another completion wrote keeps its
 * file), logged and never thrown — the refund and the released link come first.
 */
async function dropUnrecordedObjects(
  userId: string,
  assetId: string,
  keys: ReadonlyArray<string | null>,
  log: TokenUploadInput["log"],
): Promise<void> {
  try {
    if ((await findUploadedMedia(userId, assetId)) !== null) return
  } catch (err) {
    log.error({ err, assetId }, "[upload-token] could not check the record; the stored file is kept")
    return
  }
  for (const key of keys) {
    if (!key) continue
    await deleteKeyRecordingFailure(key, "media").catch((err: unknown) => {
      log.error({ err, key }, "[upload-token] could not delete an unrecorded upload")
    })
  }
}

export async function storeTokenUpload(input: TokenUploadInput): Promise<TokenUploadOutcome> {
  const { payload, buffer, mime } = input
  const userId = payload.userId
  const publicUrl = `${config.R2_PUBLIC_URL}/${payload.key}`
  // A link minted before the Media id rode the token still becomes a Media file.
  const assetId = payload.assetId ?? randomUUID()

  // A retried completion: the record is already there — answer it, store and charge nothing.
  if (payload.assetId) {
    const existing = await findUploadedMedia(userId, assetId).catch(() => null)
    if (existing) {
      return { status: 200, body: { ok: true, url: publicUrl, bytes: existing.sizeBytes, mime, asset_id: existing.id } }
    }
  }

  const storageRefusal = await reserveUploadStorage(userId, buffer.length)
  if (storageRefusal) {
    await input.releaseClaim()
    return { status: 413, body: storageRefusal }
  }

  // From here a failure gives back both the reservation and the link, so the
  // same link, address and Media id can be used again.
  try {
    await putUploadObject(buffer, payload.key, mime)
  } catch (err) {
    await refundStorage(userId, buffer.length)
    await input.releaseClaim()
    input.log.error({ err }, "[upload-token] R2 upload failed")
    return { status: 502, body: { error: { code: "r2_upload_failed", message: (err as Error).message } } }
  }

  const kind = uploadKindFromMime(mime)
  const category = kind === "image" || kind === "video" || kind === "audio" ? kind : (payload.kind ?? "image")
  const ext = getExtensionFromMime(mime)
  const filename = sanitizeUploadFilename(input.filename) || madeFilename(category, assetId, ext)
  const recorded = await recordUploadedMedia({
    userId,
    assetId,
    category,
    buffer,
    mime,
    r2Key: payload.key,
    publicUrl,
    filename,
    originalFilename: filename,
    // Beside the file: `<key less its extension>_thumb.<ext>`.
    thumbStem: payload.key.replace(/\.[^./]+$/, ""),
    ext,
    sourceColumns: { source: "mcp", source_detail: payload.client ? payload.client.slice(0, SOURCE_DETAIL_MAX) : null },
    ...(input.sent ? { recordMetadata: sentMetadata(input.sent) } : {}),
  })
  if (recorded.duplicate) await refundStorage(userId, buffer.length)
  if (recorded.assetId === null) {
    // No record means nothing could ever release the reservation, and the
    // announced id would never name the file: refuse, so it can be sent again,
    // and take the stored file (and its thumbnail) down again, so nothing
    // uncounted stays reachable at the address the agent holds.
    await refundStorage(userId, buffer.length)
    await input.releaseClaim()
    await dropUnrecordedObjects(userId, assetId, [payload.key, recorded.thumbnailKey], input.log)
    return { status: 500, body: { error: { code: "media_record_failed", message: "The file could not be added to your Media, and nothing was kept. Please try the upload again." } } }
  }

  return { status: 200, body: { ok: true, url: publicUrl, bytes: buffer.length, mime, asset_id: recorded.assetId } }
}
