import { validSunoMidi } from "@nodaro/shared/models"
import type { FastifyInstance } from "fastify"
import multipart from "@fastify/multipart"
import { randomUUID } from "node:crypto"
import { PutObjectCommand } from "@aws-sdk/client-s3"
import { config } from "../lib/config.js"
import { supabase } from "../lib/supabase.js"
import { assetSourceColumns } from "../lib/job-source.js"
import { s3, withObjectAcl } from "../lib/storage.js"
import { storageTransferOptions } from "../lib/storage-timeouts.js"
import {
  validateFile,
  checkStorageQuota,
  reserveStorageIfWithinLimit,
  refundStorage,
  getExtensionFromMime,
  resolveUploadMime,
  detectCategory,
  getSizeLimit,
  type FileCategory,
} from "../utils/file-validation.js"
import { speakerTrackUploadLimit } from "../lib/speaker-track-upload.js"
import {
  processImage,
  processVideo,
  processAudio,
  type FileMetadata,
} from "../utils/thumbnail.js"
import { applyUploadPolicies, uploadBlockedBody, uploadKindFromMime } from "../lib/upload-policy.js"
import { faststartVideoBuffer, noteFaststartOutcome } from "../utils/faststart.js"
import { isHeifFamilyMime, transcodeHeifForStorage } from "../utils/heif-decode.js"

// ============================================================
// Legacy Constants (kept for backward-compatible endpoints)
// ============================================================

const ALLOWED_AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
])

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/avif",
  "image/heic",
  "image/heif",
])

// New endpoint supports up to 500 MB (for video), legacy stays at 50 MB
const LEGACY_MAX_FILE_SIZE = 50 * 1024 * 1024
const MAX_FILE_SIZE = 500 * 1024 * 1024

// ============================================================
// Helpers
// ============================================================

async function uploadBufferToS3(
  buffer: Buffer,
  key: string,
  contentType: string,
): Promise<string> {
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

// ============================================================
// Routes
// ============================================================

export async function uploadRoutes(app: FastifyInstance) {
  await app.register(multipart, {
    limits: {
      fileSize: MAX_FILE_SIZE,
    },
  })

  // ===========================================================
  // POST /v1/upload - Generalized upload endpoint
  // ===========================================================
  // Accepts any supported file type (image, video, audio).
  // Returns: url, thumbnailUrl, metadata, category, asset record.
  //
  // Multipart fields:
  //   file       (required) - the file to upload
  //   userId     (optional) - user ID for quota/asset tracking
  //   projectId  (optional) - project to associate asset with
  //   filename   (optional) - override filename
  // ===========================================================

  app.post("/v1/upload", async (req, reply) => {
    const data = await req.file()
    if (!data) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "No file provided" },
      })
    }

    // Step 0: Validate MIME type BEFORE buffering the entire file.
    // The filename rides along: a browser that hands us
    // `application/octet-stream` (no registry entry) or a vendor alias like
    // `audio/vnd.dlna.adts` (Windows' spelling for a plain .aac) is resolved
    // against it — see `resolveUploadMime`.
    const mimeType = data.mimetype
    const earlyValidation = validateFile(mimeType, 0, data.filename) // size=0 skips size check
    if (!earlyValidation.valid && earlyValidation.error?.includes("Unsupported file type")) {
      // Consume and discard the stream to prevent connection hang
      data.file.resume()
      return reply.status(400).send({
        error: { code: "validation_error", message: earlyValidation.error },
      })
    }

    let buffer = await data.toBuffer()
    const originalFilename = data.filename
    // The CANONICAL type — everything downstream (transcode branch, stored
    // object Content-Type, extension, asset row, upload policy) reads this,
    // never the raw `mimeType` the client declared.
    const resolvedMime = resolveUploadMime(mimeType, originalFilename)
    let mimeTypeFinal = resolvedMime

    // Parse optional fields from multipart form
    const fields = data.fields as Record<string, { value?: string } | undefined>
    // Use authenticated userId from JWT; reject unauthenticated uploads
    const userId = req.userId ?? null
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required for uploads" },
      })
    }
    const projectId = fields?.projectId?.value ?? null
    const filenameOverride = fields?.filename?.value ?? null

    // Step 1: Validate MIME type and size (full validation with actual size).
    // A face-track file a connected self-host re-hosts takes the track-set cap
    // instead of the data category's 50 MB (decided 2026-10-10: this file type only).
    const resolvedCategory = detectCategory(resolvedMime)
    const maxBytes = resolvedCategory
      ? speakerTrackUploadLimit({ purpose: fields?.purpose?.value, mime: resolvedMime, buffer, categoryLimit: getSizeLimit(resolvedCategory) })
      : undefined
    const validation = validateFile(mimeType, buffer.length, originalFilename, maxBytes !== undefined ? { maxBytes } : {})
    if (!validation.valid) {
      return reply.status(400).send({
        error: { code: "validation_error", message: validation.error },
      })
    }

    if (resolvedMime === "audio/midi" && (!/\.midi?$/i.test(originalFilename) || !validSunoMidi(buffer))) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Upload a valid .mid or .midi file up to 256 KB." } })
    }

    const category = validation.category as FileCategory

    // HEIC/HEIF/AVIF render in few browsers and no KIE image lane accepts
    // them; transcode once (JPEG, or PNG when it has transparency) so
    // thumbnails work everywhere and providers get a file they take.
    if (isHeifFamilyMime(resolvedMime)) {
      try {
        const stored = await transcodeHeifForStorage(buffer)
        buffer = stored.buffer
        mimeTypeFinal = stored.mime
      } catch (err) {
        return reply.status(400).send({
          error: { code: "validation_error", message: `Failed to decode ${resolvedMime} image: ${(err as Error).message}` },
        })
      }
    }

    // MP4/MOV with the index at the END (an OBS or phone recording) is
    // rewritten with it in front, so the first seek into the stored file does
    // not fetch its tail first. A stream copy, done BEFORE the first write
    // (never a replace of a stored, immutably-cached key); any failure stores
    // the file exactly as sent. See utils/faststart.ts.
    if (category === "video") {
      const faststart = await faststartVideoBuffer(buffer, mimeTypeFinal)
      noteFaststartOutcome("upload", faststart.outcome, faststart.reason)
      buffer = faststart.buffer
    }

    // B4d: deployment upload policy — the server-authoritative gate, on the
    // FINAL bytes (post-transcode, post-faststart), before any quota reserve
    // or storage write. No policy registered = allow (mainline byte-identical).
    const uploadDecision = await applyUploadPolicies({
      kind: uploadKindFromMime(mimeTypeFinal),
      lane: "upload",
      mime: mimeTypeFinal,
      sizeBytes: buffer.length,
      userId,
      filename: filenameOverride ?? originalFilename,
      buffer,
    })
    if (!uploadDecision.allow) {
      return reply.status(422).send(uploadBlockedBody(uploadDecision))
    }

    // Step 2: Atomically reserve storage quota (cloud edition). The atomic
    // reserve-if-within-limit RPC (FOR UPDATE check+increment in one statement)
    // closes the concurrent-upload oversubscription race that the previous
    // check-then-increment left open — N parallel uploads can no longer each pass
    // a stale snapshot and then all increment past the limit.
    if (userId) {
      const reserved = await reserveStorageIfWithinLimit(userId, buffer.length)
      if (!reserved) {
        // Over quota — fetch usage details only to build an informative error.
        const quota = await checkStorageQuota(userId, buffer.length)
        return reply.status(413).send({
          error: {
            code: "storage_limit_exceeded",
            message: quota.error,
            usedBytes: quota.usedBytes,
            quotaBytes: quota.quotaBytes,
            remainingBytes: quota.remainingBytes,
            tier: quota.tier,
          },
        })
      }
    }

    // Step 3: Upload original file to R2. If this throws after we reserved quota
    // in Step 2, release the reservation so a failed upload doesn't leak quota.
    const ext = getExtensionFromMime(mimeTypeFinal)
    const fileId = randomUUID()
    const r2Key = `uploads/${category}s/${fileId}.${ext}`
    let publicUrl: string
    try {
      publicUrl = await uploadBufferToS3(buffer, r2Key, mimeTypeFinal)
    } catch (err) {
      if (userId) await refundStorage(userId, buffer.length)
      throw err
    }

    // Step 4: Generate thumbnail & extract metadata
    let thumbnailUrl: string | null = null
    let metadata: FileMetadata | null = null

    try {
      if (category === "image") {
        const result = await processImage(buffer)
        metadata = result.metadata
        const thumbKey = `uploads/${category}s/${fileId}_thumb.${ext}`
        thumbnailUrl = await uploadBufferToS3(result.thumbnail, thumbKey, mimeTypeFinal)
      } else if (category === "video") {
        const result = await processVideo(buffer)
        metadata = result.metadata
        const thumbKey = `uploads/${category}s/${fileId}_thumb.png`
        thumbnailUrl = await uploadBufferToS3(result.thumbnail, thumbKey, "image/png")
      } else if (category === "audio") {
        const result = await processAudio(buffer)
        metadata = result.metadata
        // Audio has no thumbnail
      }
    } catch (err) {
      // Log but don't fail the upload - metadata/thumbnail are nice-to-have
      console.error(`[upload] Metadata extraction failed for ${category}:`, err)
    }

    // Step 5: Create asset record in database
    let assetId: string | null = null
    if (userId) {
      const displayFilename = filenameOverride ?? originalFilename

      const { data: asset, error: insertError } = await supabase
        .from("assets")
        .insert({
          user_id: userId,
          type: category,
          filename: displayFilename,
          mime_type: mimeTypeFinal,
          size_bytes: buffer.length,
          r2_key: r2Key,
          r2_url: publicUrl,
          upload_source: "manual_upload",
          // Which surface uploaded this (migration 285). The same derivation
          // jobs use, so a library filtered to "extension" catches BOTH the
          // media an extension generated and the media it uploaded.
          ...assetSourceColumns(req),
          metadata: {
            ...(metadata ?? {}),
            thumbnail_url: thumbnailUrl,
            original_filename: originalFilename,
          },
        })
        .select("id")
        .single()

      if (insertError) {
        console.error("[upload] Failed to create asset record:", insertError)
      } else {
        assetId = asset.id
      }

      // Storage usage was already reserved atomically in Step 2 — no post-hoc
      // increment (that was the oversubscription race).
    }

    return {
      data: {
        url: publicUrl,
        thumbnailUrl,
        assetId,
        category,
        filename: filenameOverride ?? originalFilename,
        mimeType: mimeTypeFinal,
        sizeBytes: buffer.length,
        metadata,
        r2Key,
      },
    }
  })

  // ===========================================================
  // Legacy Endpoints (preserved for backward compatibility)
  // ===========================================================

  app.post("/v1/upload/audio", async (req, reply) => {
    const file = await req.file()
    if (!file) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "No file provided" },
      })
    }

    // Same resolution as /v1/upload — a vendor alias or a generic
    // `application/octet-stream` is not a different file.
    const audioMime = resolveUploadMime(file.mimetype, file.filename)
    if (!ALLOWED_AUDIO_TYPES.has(audioMime)) {
      return reply.status(400).send({
        error: { code: "validation_error", message: `Unsupported audio type: ${file.mimetype}. Accepted: mp3, wav, m4a, aac` },
      })
    }

    const buffer = await file.toBuffer()

    if (buffer.length > LEGACY_MAX_FILE_SIZE) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "File too large. Maximum: 50 MB" },
      })
    }

    // B4d: deployment upload policy (see /v1/upload).
    const uploadDecision = await applyUploadPolicies({
      kind: "audio",
      lane: "upload-audio",
      mime: audioMime,
      sizeBytes: buffer.length,
      userId: req.userId,
      filename: file.filename,
      buffer,
    })
    if (!uploadDecision.allow) {
      return reply.status(422).send(uploadBlockedBody(uploadDecision))
    }

    const ext = file.filename.split(".").pop() ?? "mp3"
    const key = `uploads/${randomUUID()}.${ext}`

    const publicUrl = await uploadBufferToS3(buffer, key, audioMime)

    return { url: publicUrl }
  })

  app.post("/v1/upload/image", async (req, reply) => {
    const file = await req.file()
    if (!file) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "No file provided" },
      })
    }

    const imageMime = resolveUploadMime(file.mimetype, file.filename)
    if (!ALLOWED_IMAGE_TYPES.has(imageMime)) {
      return reply.status(400).send({
        error: { code: "validation_error", message: `Unsupported image type: ${file.mimetype}. Accepted: png, jpeg, webp, avif, heic, heif` },
      })
    }

    let buffer = await file.toBuffer()
    let mime = imageMime

    if (buffer.length > LEGACY_MAX_FILE_SIZE) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "File too large. Maximum: 50 MB" },
      })
    }

    if (isHeifFamilyMime(mime)) {
      try {
        const stored = await transcodeHeifForStorage(buffer)
        buffer = stored.buffer
        mime = stored.mime
      } catch (err) {
        return reply.status(400).send({
          error: { code: "validation_error", message: `Failed to decode ${file.mimetype} image: ${(err as Error).message}` },
        })
      }
    }

    // B4d: deployment upload policy on the FINAL bytes (post-transcode).
    const uploadDecision = await applyUploadPolicies({
      kind: "image",
      lane: "upload-image",
      mime,
      sizeBytes: buffer.length,
      userId: req.userId,
      filename: file.filename,
      buffer,
    })
    if (!uploadDecision.allow) {
      return reply.status(422).send(uploadBlockedBody(uploadDecision))
    }

    const MIME_TO_EXT: Record<string, string> = { "image/png": "png", "image/webp": "webp", "image/avif": "avif" }
    const ext = MIME_TO_EXT[mime] ?? "jpg"
    const key = `uploads/${randomUUID()}.${ext}`

    const publicUrl = await uploadBufferToS3(buffer, key, mime)

    return { url: publicUrl }
  })

  // ===========================================================
  // POST /v1/upload-json - Lightweight JSON upload to R2
  // No multipart, no asset record, no thumbnail processing.
  // Used for FreeCut project persistence.
  // ===========================================================

  app.post("/v1/upload-json", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }

    const body = req.body
    if (!body || typeof body !== "object") {
      return reply.status(400).send({ error: { code: "validation_error", message: "JSON body required" } })
    }

    const json = JSON.stringify(body)
    const buffer = Buffer.from(json, "utf-8")
    // Bound the R2 write: arbitrary user JSON with no schema, so cap the size
    // (generous for a FreeCut project file) rather than relying solely on the
    // body-parser limit.
    const MAX_JSON_BYTES = 25 * 1024 * 1024
    if (buffer.length > MAX_JSON_BYTES) {
      return reply.status(413).send({ error: { code: "payload_too_large", message: "JSON exceeds 25MB limit" } })
    }
    // B4d: deployment upload policy (kind "json" — policies scope by kind).
    const uploadDecision = await applyUploadPolicies({
      kind: "json",
      lane: "upload-json",
      mime: "application/json",
      sizeBytes: buffer.length,
      userId,
      buffer,
    })
    if (!uploadDecision.allow) {
      return reply.status(422).send(uploadBlockedBody(uploadDecision))
    }
    const key = `projects/${randomUUID()}.json`
    const publicUrl = await uploadBufferToS3(buffer, key, "application/json")

    return { url: publicUrl }
  })
}
