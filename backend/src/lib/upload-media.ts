/**
 * An upload becomes one of the person's Media files: the steps every lane that
 * stores a person's own file shares (decided 2026-12-15) — the web upload
 * (`POST /v1/upload`), the large-upload lane's /complete, and the MCP upload
 * lanes (`PUT /v1/upload-proxy/:token`, `POST /v1/upload-page/:token`).
 *
 *   1. `reserveUploadStorage` — the atomic storage reservation; a refusal is the
 *      one `storage_limit_exceeded` body every lane answers with (413).
 *   2. the lane writes the bytes under its own key (refunding the reservation
 *      with `refundStorage` when that write fails).
 *   3. `recordUploadedMedia` — thumbnail and metadata (best-effort), then the
 *      `assets` row that makes the file a Media file: listed in the person's
 *      uploads, counted toward their storage, released when it is deleted.
 *
 * `storageRefusalBeforeBytes` is the early, non-reserving form of step 1, for
 * a lane that can refuse before the bytes arrive (a declared length, or a tool
 * minting an upload link for a person whose storage is already full). The
 * reservation stays the real gate.
 *
 * Editions: the storage calls are the shared ones in utils/file-validation.ts,
 * which allow without counting where the edition keeps no storage quota
 * (`hasCredits()` false) and count without refusing under a deployment payer.
 */
import { PutObjectCommand } from "@aws-sdk/client-s3"
import { config } from "./config.js"
import { supabase } from "./supabase.js"
import { s3, withObjectAcl } from "./storage.js"
import { storageTransferOptions } from "./storage-timeouts.js"
import { checkStorageQuota, reserveStorageIfWithinLimit, type FileCategory } from "../utils/file-validation.js"
import { processAudio, processImage, processVideo, type FileMetadata } from "../utils/thumbnail.js"
import { imageDimensionsOf } from "./image-dimensions.js"

/**
 * The pixel size of one stored picture, with the address it describes
 * (decided 2026-12-29; `StoredImageSize` in @nodaro/shared): measured from the
 * bytes this lane stored at `url`, by the reader the price of a run that
 * follows its source's size is decided by (`lib/image-dimensions.ts`: the
 * size a browser shows, EXIF orientation applied). The upload's answer and
 * the Media record both carry it, so an estimate can name the size a run will
 * measure for this exact address, and for no other.
 */
export interface StoredImageRecord {
  readonly url: string
  readonly width: number
  readonly height: number
}

/** The record of the picture whose bytes were just stored at `url`, or null when nothing reads their size. Never throws. */
export async function storedImageRecord(url: string, bytes: Buffer): Promise<StoredImageRecord | null> {
  const size = await imageDimensionsOf(bytes).catch(() => undefined)
  return size ? { url, width: size.width, height: size.height } : null
}

/** The refusal every upload lane answers with when the file does not fit (HTTP 413). */
export type StorageLimitBody = {
  error: {
    code: "storage_limit_exceeded"
    message: string | undefined
    usedBytes: number | undefined
    quotaBytes: number | undefined
    remainingBytes: number | undefined
    tier: string | undefined
  }
}

/** The 413 body for `bytes` that do not fit, with the person's usage figures. */
export async function storageLimitBody(userId: string, bytes: number): Promise<StorageLimitBody> {
  const quota = await checkStorageQuota(userId, bytes)
  return {
    error: {
      code: "storage_limit_exceeded",
      message: quota.error,
      usedBytes: quota.usedBytes,
      quotaBytes: quota.quotaBytes,
      remainingBytes: quota.remainingBytes,
      tier: quota.tier,
    },
  }
}

/**
 * Atomically reserve `bytes` of the person's storage (the race-free
 * check-and-increment RPC). Null when reserved; the refusal body when the file
 * does not fit. A caller that then fails to store the bytes refunds them
 * (`refundStorage`).
 */
export async function reserveUploadStorage(userId: string, bytes: number): Promise<StorageLimitBody | null> {
  if (await reserveStorageIfWithinLimit(userId, bytes)) return null
  return storageLimitBody(userId, bytes)
}

/**
 * The same refusal, asked BEFORE any byte is accepted and without reserving:
 * would `bytes` more exceed the person's storage? Null when they fit, when the
 * edition keeps no quota, or when the quota cannot be read (the reservation
 * then decides: this is advisory, so it fails open) — so it never refuses a file the reservation would take.
 */
export async function storageRefusalBeforeBytes(userId: string, bytes: number): Promise<StorageLimitBody | null> {
  let quota: Awaited<ReturnType<typeof checkStorageQuota>> | undefined
  try {
    quota = await checkStorageQuota(userId, Math.max(0, bytes))
  } catch {
    return null
  }
  if (!quota || quota.allowed || quota.quotaBytes === undefined) return null
  return {
    error: {
      code: "storage_limit_exceeded",
      message: quota.error,
      usedBytes: quota.usedBytes,
      quotaBytes: quota.quotaBytes,
      remainingBytes: quota.remainingBytes,
      tier: quota.tier,
    },
  }
}

/** The longest name a Media file keeps (in characters). */
const FILENAME_MAX = 255

/**
 * A file name as a Media record keeps it: control characters (NUL included,
 * which the database refuses in text) become spaces, runs of white space one
 * space, the ends trimmed, at most 255 characters. Empty when nothing is left.
 */
export function sanitizeUploadFilename(name: string | null | undefined): string {
  const clean = (name ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/gu, " ").trim()
  return Array.from(clean).slice(0, FILENAME_MAX).join("").trim()
}

/** Store one object as the upload lanes do: public, immutable, cached a year. */
export async function putUploadObject(buffer: Buffer, key: string, contentType: string): Promise<string> {
  await s3.send(
    new PutObjectCommand(withObjectAcl({
      Bucket: config.R2_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    })),
    storageTransferOptions(buffer.length),
  )
  return `${config.R2_PUBLIC_URL}/${key}`
}

/** The Media file an upload lane recorded earlier under a fixed id, if the person has it. */
export async function findUploadedMedia(userId: string, assetId: string): Promise<{ id: string; sizeBytes: number } | null> {
  const { data, error } = await supabase
    .from("assets")
    // restricted-read: a lookup by id for the uploader's own retry, answering only the id and size
    .select("id, size_bytes")
    .eq("id", assetId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the upload's Media record: ${error.message}`)
  if (!data) return null
  const row = data as { id: string; size_bytes: number | string | null }
  return { id: row.id, sizeBytes: Number(row.size_bytes ?? 0) }
}

/** What every Media record an upload lane writes is made from. */
interface RecordMediaBase {
  userId: string
  /** The Media id to record the file under — one an upload link announced before the bytes arrived. Omitted: the database's own. */
  assetId?: string
  category: FileCategory
  mime: string
  r2Key: string
  publicUrl: string
  /** The name the person sees (kept sanitized: `sanitizeUploadFilename`). */
  filename: string
  /** The file's own name as it arrived, kept in the metadata. */
  originalFilename: string
  /** Which surface uploaded it (migration 285 `assets.source` / `source_detail`). */
  sourceColumns: { source: string; source_detail: string | null }
  /** Kept in the row's metadata beside the file's own: what a keyed upload sent (lib/upload-idempotency.ts `sentMetadata`). */
  recordMetadata?: Readonly<Record<string, unknown>>
}

/** A lane that holds the file's bytes: the thumbnail and metadata are made from them here. */
export interface RecordUploadedMediaInput extends RecordMediaBase {
  buffer: Buffer
  /** Where the thumbnail goes: `<thumbStem>_thumb.<ext>` beside the file. */
  thumbStem: string
  /** The file's extension, for an image thumbnail's key. */
  ext: string
}

/**
 * A lane that never held the bytes (the large-upload lane: the file went
 * straight to storage): its size, metadata and poster were read from the
 * stored object, and are recorded as given.
 */
export interface RecordStoredMediaInput extends RecordMediaBase {
  stored: {
    readonly sizeBytes: number
    readonly metadata: FileMetadata | null
    readonly thumbnailUrl: string | null
    readonly thumbnailKey: string | null
  }
}

export interface RecordedUploadedMedia {
  /** The Media id; null only when the record could not be written. */
  assetId: string | null
  /** A record under the fixed id already existed (a retried completion): the caller refunds what it reserved for this one. */
  duplicate: boolean
  thumbnailUrl: string | null
  /** The thumbnail's object key, when one was stored. */
  thumbnailKey: string | null
  metadata: FileMetadata | null
  /** An image whose bytes this lane held: the stored file's own size. Null for any other file, and for a lane that never held the bytes. */
  storedImage: StoredImageRecord | null
}

/** Postgres' unique violation: the fixed id is already recorded. */
const UNIQUE_VIOLATION = "23505"

function withoutStoredImage(metadata: Record<string, unknown>): Record<string, unknown> {
  const { storedImage: _theirs, ...rest } = metadata
  return rest
}

/**
 * The `assets` row an upload lane writes (exported for the tests that hold
 * every lane to it): the name sanitized, the lane's source columns, the
 * thumbnail and the original name in the metadata.
 */
export function uploadedMediaRow(
  input: RecordMediaBase,
  file: { sizeBytes: number; metadata: FileMetadata | null; thumbnailUrl: string | null; storedImage?: StoredImageRecord | null },
): Record<string, unknown> {
  return {
    ...(input.assetId ? { id: input.assetId } : {}),
    user_id: input.userId,
    type: input.category,
    filename: sanitizeUploadFilename(input.filename) || "upload",
    mime_type: input.mime,
    size_bytes: file.sizeBytes,
    r2_key: input.r2Key,
    r2_url: input.publicUrl,
    upload_source: "manual_upload",
    ...input.sourceColumns,
    // `storedImage` is this record's alone: whatever arrived under that key is
    // dropped, and the stored file's own size is kept only when it names this
    // record's file.
    metadata: {
      ...withoutStoredImage({
        ...(file.metadata ?? {}),
        thumbnail_url: file.thumbnailUrl,
        original_filename: sanitizeUploadFilename(input.originalFilename) || null,
        ...(input.recordMetadata ?? {}),
      }),
      ...(file.storedImage && file.storedImage.url === input.publicUrl ? { storedImage: file.storedImage } : {}),
    },
  }
}

/** Thumbnail and metadata from the bytes (best-effort: a failure logs and records none). */
async function readUploadedBytes(input: RecordUploadedMediaInput): Promise<Pick<RecordedUploadedMedia, "thumbnailUrl" | "thumbnailKey" | "metadata" | "storedImage">> {
  const { category, buffer } = input
  let thumbnailUrl: string | null = null
  let thumbnailKey: string | null = null
  let metadata: FileMetadata | null = null
  // The size of the stored file itself: `buffer` is what the lane wrote at `publicUrl`.
  const storedImage = category === "image" ? await storedImageRecord(input.publicUrl, buffer) : null
  try {
    if (category === "image") {
      const result = await processImage(buffer)
      metadata = result.metadata
      const key = `${input.thumbStem}_thumb.${input.ext}`
      thumbnailUrl = await putUploadObject(result.thumbnail, key, input.mime)
      thumbnailKey = key
    } else if (category === "video") {
      const result = await processVideo(buffer)
      metadata = result.metadata
      const key = `${input.thumbStem}_thumb.png`
      thumbnailUrl = await putUploadObject(result.thumbnail, key, "image/png")
      thumbnailKey = key
    } else if (category === "audio") {
      const result = await processAudio(buffer)
      metadata = result.metadata
      // Audio has no thumbnail
    }
  } catch (err) {
    // Log but don't fail the upload - metadata/thumbnail are nice-to-have
    console.error(`[upload] Metadata extraction failed for ${category}:`, err)
  }
  return { thumbnailUrl, thumbnailKey, metadata, storedImage }
}

/**
 * Thumbnail and metadata (best-effort; given as read from the stored object
 * on a lane that never held the bytes), then the `assets` row that makes the
 * stored file one of the person's Media files. The storage was reserved by
 * the caller (`reserveUploadStorage`) — nothing is counted here.
 */
export async function recordUploadedMedia(input: RecordUploadedMediaInput | RecordStoredMediaInput): Promise<RecordedUploadedMedia> {
  const read = "stored" in input
    ? { thumbnailUrl: input.stored.thumbnailUrl, thumbnailKey: input.stored.thumbnailKey, metadata: input.stored.metadata, storedImage: null }
    : await readUploadedBytes(input)
  const { thumbnailUrl, thumbnailKey, metadata, storedImage } = read
  const sizeBytes = "stored" in input ? input.stored.sizeBytes : input.buffer.length

  const { data: asset, error: insertError } = await supabase
    .from("assets")
    .insert(uploadedMediaRow(input, { sizeBytes, metadata, thumbnailUrl, storedImage }))
    .select("id")
    .single()

  if (insertError) {
    if (input.assetId && (insertError as { code?: string }).code === UNIQUE_VIOLATION) {
      // A retried completion raced the first one past the lookup: the record
      // is the first one's, when it is this person's.
      const existing = await findUploadedMedia(input.userId, input.assetId).catch(() => null)
      if (existing) return { assetId: existing.id, duplicate: true, thumbnailUrl, thumbnailKey, metadata, storedImage }
    }
    console.error("[upload] Failed to create asset record:", insertError)
    return { assetId: null, duplicate: false, thumbnailUrl, thumbnailKey, metadata, storedImage }
  }
  return { assetId: (asset as { id: string }).id, duplicate: false, thumbnailUrl, thumbnailKey, metadata, storedImage }
}

/** The person's Media file recorded for the object at `r2Key`, if any (the large-upload lane's take-over of a record a build before fixed ids wrote). */
export async function findUploadedMediaByKey(userId: string, r2Key: string): Promise<{ id: string; sizeBytes: number } | null> {
  const { data, error } = await supabase
    .from("assets")
    // restricted-read: a lookup by key for the uploader's own interrupted upload, answering only the id and size
    .select("id, size_bytes")
    .eq("r2_key", r2Key)
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the upload's Media record: ${error.message}`)
  if (!data) return null
  const row = data as { id: string; size_bytes: number | string | null }
  return { id: row.id, sizeBytes: Number(row.size_bytes ?? 0) }
}

/**
 * Put a thumbnail made after the record was written (the large-upload lane's
 * poster, when it missed its time) onto the record: `metadata.thumbnail_url`,
 * merged into what the row holds now. `gone` only when the read found no
 * such row of the person's; `unknown` when the read or the write failed (the
 * write may still have landed).
 */
export async function setRecordedMediaThumbnail(userId: string, assetId: string, thumbnailUrl: string): Promise<"set" | "gone" | "unknown"> {
  const { data, error } = await supabase
    .from("assets")
    // restricted-read: the uploader's own row by id, read only to merge one metadata key
    // companions-read: the metadata is written back to the same row whole (companions kept as stored), never answered
    .select("metadata")
    .eq("id", assetId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) return "unknown"
  if (!data) return "gone"
  const metadata = ((data as { metadata: Record<string, unknown> | null }).metadata ?? {})
  const { error: updateError } = await supabase
    .from("assets")
    .update({ metadata: { ...metadata, thumbnail_url: thumbnailUrl } })
    .eq("id", assetId)
    .eq("user_id", userId)
  // A failed write may still have landed: the poster's fate is unknown, never "gone".
  return updateError ? "unknown" : "set"
}
