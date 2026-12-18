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

export interface RecordUploadedMediaInput {
  userId: string
  /** The Media id to record the file under — one an upload link announced before the bytes arrived. Omitted: the database's own. */
  assetId?: string
  category: FileCategory
  buffer: Buffer
  mime: string
  r2Key: string
  publicUrl: string
  /** The name the person sees (kept sanitized: `sanitizeUploadFilename`). */
  filename: string
  /** The file's own name as it arrived, kept in the metadata. */
  originalFilename: string
  /** Where the thumbnail goes: `<thumbStem>_thumb.<ext>` beside the file. */
  thumbStem: string
  /** The file's extension, for an image thumbnail's key. */
  ext: string
  /** Which surface uploaded it (migration 285 `assets.source` / `source_detail`). */
  sourceColumns: { source: string; source_detail: string | null }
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
}

/** Postgres' unique violation: the fixed id is already recorded. */
const UNIQUE_VIOLATION = "23505"

/**
 * Thumbnail and metadata (best-effort), then the `assets` row that makes the
 * stored file one of the person's Media files. The storage was reserved by
 * the caller (`reserveUploadStorage`) — nothing is counted here.
 */
export async function recordUploadedMedia(input: RecordUploadedMediaInput): Promise<RecordedUploadedMedia> {
  const { category, buffer } = input
  let thumbnailUrl: string | null = null
  let thumbnailKey: string | null = null
  let metadata: FileMetadata | null = null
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

  const { data: asset, error: insertError } = await supabase
    .from("assets")
    .insert({
      ...(input.assetId ? { id: input.assetId } : {}),
      user_id: input.userId,
      type: category,
      filename: sanitizeUploadFilename(input.filename) || "upload",
      mime_type: input.mime,
      size_bytes: buffer.length,
      r2_key: input.r2Key,
      r2_url: input.publicUrl,
      upload_source: "manual_upload",
      ...input.sourceColumns,
      metadata: {
        ...(metadata ?? {}),
        thumbnail_url: thumbnailUrl,
        original_filename: sanitizeUploadFilename(input.originalFilename) || null,
      },
    })
    .select("id")
    .single()

  if (insertError) {
    if (input.assetId && (insertError as { code?: string }).code === UNIQUE_VIOLATION) {
      // A retried completion raced the first one past the lookup: the record
      // is the first one's, when it is this person's.
      const existing = await findUploadedMedia(input.userId, input.assetId).catch(() => null)
      if (existing) return { assetId: existing.id, duplicate: true, thumbnailUrl, thumbnailKey, metadata }
    }
    console.error("[upload] Failed to create asset record:", insertError)
    return { assetId: null, duplicate: false, thumbnailUrl, thumbnailKey, metadata }
  }
  return { assetId: (asset as { id: string }).id, duplicate: false, thumbnailUrl, thumbnailKey, metadata }
}
