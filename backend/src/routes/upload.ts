import { validSunoMidi } from "@nodaro/shared/models"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import multipart from "@fastify/multipart"
import { randomUUID } from "node:crypto"
import { assetSourceColumns } from "../lib/job-source.js"
import {
  validateFile,
  type ValidationResult,
  refundStorage,
  getExtensionFromMime,
  resolveUploadMime,
  detectCategory,
  type FileCategory,
} from "../utils/file-validation.js"
import { declaredFileOverLimit, directUploadLimit, legacyDirectUploadLimit, speakerTracksDirectUploadLimit } from "../lib/upload-limits.js"
import { SPEAKER_TRACKS_UPLOAD_PURPOSE, speakerTrackUploadLimit } from "../lib/speaker-track-upload.js"
import { isUploadAborted, readFilePartWithin } from "../lib/upload-part-read.js"
import { answerUploadRequest, refuseUploadRequest } from "../lib/upload-refusal.js"
import { openUploadBufferHold, refuseOverUploadBudget, withUploadHold, reserveRemuxCopy } from "../lib/upload-buffer-budget.js"
import { putUploadObject, recordUploadedMedia, reserveUploadStorage } from "../lib/upload-media.js"
import { applyUploadPolicies, uploadBlockedBody, uploadKindFromMime } from "../lib/upload-policy.js"
import { deleteKeyRecordingFailure } from "../lib/storage-delete.js"
import {
  IDEMPOTENCY_EXPOSED_HEADERS,
  IDEMPOTENCY_TIMING,
  INVALID_KEY_BODY,
  NO_KEY_LOCK,
  claimKey,
  declaredLength,
  declaredLengthFits,
  inProgressBody,
  keyReusedBody,
  readIdempotencyKey,
  readKeyedUpload,
  sentDigest,
  sentMetadata,
  uploadAssetIdForKey,
  type KeptRefusal,
  type KeyLock,
  type KeyedUpload,
  type SentFile,
  type UploadAnswerData,
} from "../lib/upload-idempotency.js"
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

// The form's own cap: the largest kind's limit (video, 500 MB). Each file is
// read only up to its kind's direct limit (lib/upload-limits.ts), which the
// deployment's UPLOAD_DIRECT_MAX_MB may lower; the older image and audio
// routes take 50 MB, lowered the same way.
const MAX_FILE_SIZE = 500 * 1024 * 1024

/**
 * The older routes' refusal of a file over their limit ("File too large.
 * Maximum: 50 MB"), with the same machine-readable fields as
 * {@link validationRefusalBody}'s: `sizeBytes` is the least the file can be
 * (from its declared length, or the bytes read before the read stopped).
 */
function legacyTooLargeBody(limit: number, sizeBytes: number, kind: "image" | "audio") {
  return {
    error: {
      code: "validation_error",
      message: `File too large. Maximum: ${Math.round(limit / (1024 * 1024))} MB`,
      reason: "file_too_large",
      limitBytes: limit,
      sizeBytes,
      kind,
    },
  } as const
}

/**
 * A `validateFile` refusal as `POST /v1/upload` answers it: `400
 * validation_error` with its message, and for a file over its limit also
 * `reason: "file_too_large"`, `limitBytes`, `sizeBytes` (the least the file
 * can be: its declared length, or the bytes read before the read stopped) and
 * `kind`, so a client can tell it apart without reading the message.
 */
function validationRefusalBody(result: ValidationResult, sizeBytes: number) {
  const tooLarge = result.limitBytes !== undefined && result.category !== undefined
  return {
    error: {
      code: "validation_error",
      message: result.error,
      ...(tooLarge ? { reason: "file_too_large", limitBytes: result.limitBytes, sizeBytes, kind: result.category } : {}),
    },
  }
}

// ============================================================
// Helpers
// ============================================================

/**
 * The most of a `/v1/upload` file worth reading: its category's direct limit
 * (lib/upload-limits.ts, lowered by UPLOAD_DIRECT_MAX_MB), or the face-track
 * cap for a JSON file that names that purpose (whether it IS a face-track set
 * is only known from its bytes), lowered the same way. Undefined when the
 * form's own cap is no larger (video at 500 MB), or the type has no category:
 * read as before.
 */
function uploadReadLimit(resolvedMime: string, purpose: string | undefined): number | undefined {
  const category = detectCategory(resolvedMime)
  if (!category) return undefined
  const categoryLimit = directUploadLimit(category)
  const limit =
    purpose === SPEAKER_TRACKS_UPLOAD_PURPOSE && resolvedMime === "application/json"
      ? Math.max(categoryLimit, speakerTracksDirectUploadLimit())
      : categoryLimit
  return limit < MAX_FILE_SIZE ? limit : undefined
}

/** A read whose connection closed before the file arrived: there is no one to answer. */
const ABORTED = Symbol("aborted")

/**
 * The read's failure when the sender went away mid-file becomes "nothing to
 * answer" (the route hijacks its reply and returns quietly, so no error is
 * logged or counted for a client that left); any other failure is thrown as before.
 */
function droppedWhenAborted(err: unknown): typeof ABORTED {
  if (isUploadAborted(err)) return ABORTED
  throw err
}

/** An upload sent with an `Idempotency-Key` (lib/upload-idempotency.ts), past the checks made before its body. */
interface KeyedUploadContext {
  /** The Media id derived from the caller and the key. */
  readonly assetId: string
  /** This upload's hold on the key (one that holds nothing when Redis could not be asked, or for a replay's read). */
  readonly lock: KeyLock
  /** The file the key already names, when the request declared no length: the body is read and compared with it. */
  readonly prior: Extract<KeyedUpload, { kind: "stored" }> | null
  /** The refusal kept for the key, when the request declared no length: answered again only to the same bytes. */
  readonly priorRefusal: KeptRefusal | null
}

/** The answer of a retry whose file is already stored: the first answer's `data`, said to be a replay. */
function replayUpload(req: FastifyRequest, reply: FastifyReply, data: UploadAnswerData): FastifyReply {
  // Sent past the reply's own hooks (a hijacked reply): logged here. The asset id only, never the key.
  req.log.info({ assetId: data.assetId, replayed: true }, "[upload] answered a retry with the file its key already names")
  reply.header("idempotent-replayed", "true").header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
  return answerUploadRequest(req, reply, 200, { data })
}

/** `409 upload_in_progress`, with when to ask again. */
function answerInProgress(req: FastifyRequest, reply: FastifyReply): FastifyReply {
  reply.header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec)).header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
  return refuseUploadRequest(req, reply, 409, inProgressBody())
}

/**
 * The checks of a keyed upload made before its body is read and before any
 * upload memory is held: a file already stored under the key answers the
 * retry (or refuses another file sent with it), a first request still running
 * is answered 409, a refusal kept for the key is answered again; otherwise the
 * key is taken for this upload. A failed lookup goes on: the Media id's
 * primary key still decides.
 */
async function beginKeyedUpload(
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  key: string,
): Promise<{ readonly answered: FastifyReply } | { readonly context: KeyedUploadContext }> {
  const assetId = uploadAssetIdForKey(userId, key)
  let prior: KeyedUpload | null = null
  try {
    prior = await readKeyedUpload(userId, assetId)
  } catch (err) {
    req.log.warn({ err }, "[upload] could not look up the Idempotency-Key's file; going on, the Media id decides")
  }
  if (prior?.kind === "gone") return { answered: refuseUploadRequest(req, reply, 422, keyReusedBody(true)) }
  // A file the large-upload lane recorded keeps no digest of what was sent: nothing proves a request is the same file.
  if (prior?.kind === "stored" && prior.sent.sha256 === undefined) {
    return { answered: refuseUploadRequest(req, reply, 422, keyReusedBody()) }
  }
  if (prior?.kind === "stored") {
    const fit = declaredLengthFits(declaredLength(req.headers["content-length"]), prior.sent)
    if (fit === "differs") return { answered: refuseUploadRequest(req, reply, 422, keyReusedBody()) }
    if (fit === "fits") return { answered: replayUpload(req, reply, prior.data) }
    return { context: { assetId, lock: NO_KEY_LOCK, prior, priorRefusal: null } }
  }
  const claim = await claimKey(userId, key)
  if (claim.kind === "busy") return { answered: answerInProgress(req, reply) }
  if (claim.kind === "refused") {
    // Kept only for the same bytes: another file sent with the key is a reuse, never this refusal.
    const fit = declaredLengthFits(declaredLength(req.headers["content-length"]), claim.refusal.sent)
    if (fit === "differs") return { answered: refuseUploadRequest(req, reply, 422, keyReusedBody()) }
    if (fit === "fits") return { answered: refuseUploadRequest(req, reply, claim.refusal.status, claim.refusal.body) }
    return { context: { assetId, lock: NO_KEY_LOCK, prior: null, priorRefusal: claim.refusal } }
  }
  return { context: { assetId, lock: claim.lock, prior: null, priorRefusal: null } }
}

/** A stored answer compared with the bytes this request sent: the first file, or a refusal of another one. */
function answerStored(req: FastifyRequest, reply: FastifyReply, stored: KeyedUpload | null, sha256: string): FastifyReply {
  if (stored?.kind === "stored") {
    return stored.sent.sha256 === sha256 ? replayUpload(req, reply, stored.data) : refuseUploadRequest(req, reply, 422, keyReusedBody())
  }
  if (stored?.kind === "gone") return refuseUploadRequest(req, reply, 422, keyReusedBody(true))
  // Not readable now: the caller asks again.
  return answerInProgress(req, reply)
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
    // Use authenticated userId from JWT; reject unauthenticated uploads
    // before any byte of the body is read.
    const userId = req.userId ?? null
    if (!userId) {
      return refuseUploadRequest(req, reply, 401, {
        error: { code: "unauthorized", message: "Authentication required for uploads" },
      })
    }
    // An `Idempotency-Key` makes a retry return the first file (lib/upload-idempotency.ts).
    const keyHeader = readIdempotencyKey(req.headers)
    if (keyHeader.kind === "invalid") return refuseUploadRequest(req, reply, 400, INVALID_KEY_BODY)
    if (keyHeader.kind === "absent") return storeUpload(req, reply, userId, null)
    const keyed = await beginKeyedUpload(req, reply, userId, keyHeader.key)
    if ("answered" in keyed) return keyed.answered
    try {
      return await storeUpload(req, reply, userId, keyed.context)
    } finally {
      await keyed.context.lock.end()
    }
  })

  /** `POST /v1/upload`'s work once the caller is known: read, check, store and record the file. */
  async function storeUpload(req: FastifyRequest, reply: FastifyReply, userId: string, keyed: KeyedUploadContext | null) {
    // The upload's share of the process's upload memory, counted as the
    // file arrives (lib/upload-buffer-budget.ts) and given back when this
    // route's work with it is over.
    const budget = openUploadBufferHold("upload", userId, req, reply)
    if (!budget.ok) return refuseOverUploadBudget(req, reply, budget.refusal)
    const hold = budget.hold
    return withUploadHold(hold, reply, async () => {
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
        // The file's bytes are dropped, and the rest of the form read only
        // within a small allowance (lib/upload-refusal.ts).
        data.file.resume()
        return refuseUploadRequest(req, reply, 400, {
          error: { code: "validation_error", message: earlyValidation.error },
        })
      }

      const originalFilename = data.filename
      // The CANONICAL type — everything downstream (transcode branch, stored
      // object Content-Type, extension, asset row, upload policy) reads this,
      // never the raw `mimeType` the client declared.
      const resolvedMime = resolveUploadMime(mimeType, originalFilename)
      let mimeTypeFinal = resolvedMime

      // Parse optional fields from multipart form
      const fields = data.fields as Record<string, { value?: string } | undefined>

      // The file is read up to the most its kind can take (known from its type,
      // before any byte is buffered), never up to the form's 500 MB cap: past it
      // the refusal Step 1 would give is answered at once (lib/upload-part-read.ts).
      const readLimit = uploadReadLimit(resolvedMime, fields?.purpose?.value)
      // A declared length that shows the file over its limit is refused before
      // any of the file is read, with the same answer the read would give.
      const declaredOver = readLimit === undefined ? null : declaredFileOverLimit(req.headers["content-length"], readLimit)
      if (declaredOver !== null) {
        data.file.resume()
        const tooLarge = validateFile(mimeType, declaredOver, originalFilename, { maxBytes: readLimit })
        return refuseUploadRequest(req, reply, 400, validationRefusalBody(tooLarge, declaredOver))
      }
      const read = await readFilePartWithin(data.file, readLimit ?? MAX_FILE_SIZE, { budget: hold, request: req.raw }).catch(droppedWhenAborted)
      if (read === ABORTED) return reply.hijack()
      if (!read.ok) {
        if (read.overBudget) return refuseOverUploadBudget(req, reply, read.overBudget)
        // Past the form's own 500 MB cap: the form parser's error, as before.
        if (readLimit === undefined) throw new app.multipartErrors.RequestFileTooLargeError()
        const tooLarge = validateFile(mimeType, read.bytesRead, originalFilename, { maxBytes: readLimit })
        return refuseUploadRequest(req, reply, 400, validationRefusalBody(tooLarge, read.bytesRead))
      }
      let buffer = read.buffer
      // A keyed upload keeps what it was sent (before any conversion), to tell a retry of this file from another one.
      const sent: SentFile | null = keyed
        ? { sizeBytes: buffer.length, sha256: sentDigest(buffer), requestBytes: declaredLength(req.headers["content-length"]) }
        : null
      // A retry with no declared length of a file already stored: its bytes decide, and nothing is stored again.
      if (keyed?.prior && sent) return answerStored(req, reply, keyed.prior, sent.sha256)
      if (keyed?.priorRefusal && sent) {
        const kept = keyed.priorRefusal
        return kept.sent.sha256 === sent.sha256
          ? refuseUploadRequest(req, reply, kept.status, kept.body)
          : refuseUploadRequest(req, reply, 422, keyReusedBody())
      }
      /**
       * A refusal that depends on the bytes alone (they cannot be decoded): kept for the
       * key, so a retry of the same bytes is answered it again without the file. Every
       * other refusal (the declared type or name, a limit, the upload policy) frees the
       * key at once, so a corrected resend goes through.
       */
      const keep = <T>(status: number, body: T): T => {
        if (sent) keyed?.lock.keepRefusal(status, body, sent)
        return body
      }
      const projectId = fields?.projectId?.value ?? null
      const filenameOverride = fields?.filename?.value ?? null

      // Step 1: Validate MIME type and size (full validation with actual size).
      // A face-track file a connected self-host re-hosts takes the track-set cap
      // instead of the data category's 50 MB (decided 2026-10-10: this file type only).
      const resolvedCategory = detectCategory(resolvedMime)
      const maxBytes = resolvedCategory
        ? speakerTrackUploadLimit({ purpose: fields?.purpose?.value, mime: resolvedMime, buffer, categoryLimit: directUploadLimit(resolvedCategory) })
        : undefined
      const validation = validateFile(mimeType, buffer.length, originalFilename, {
        maxBytes: maxBytes ?? (resolvedCategory ? directUploadLimit(resolvedCategory) : undefined),
      })
      if (!validation.valid) {
        return reply.status(400).send(validationRefusalBody(validation, buffer.length))
      }

      if (resolvedMime === "audio/midi" && (!/\.midi?$/i.test(originalFilename) || !validSunoMidi(buffer))) {
        const body = { error: { code: "validation_error", message: "Upload a valid .mid or .midi file up to 256 KB." } }
        // Kept only when the bytes themselves are no MIDI file (a wrong name is fixed by renaming).
        return reply.status(400).send(/\.midi?$/i.test(originalFilename) ? keep(400, body) : body)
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
          return reply.status(400).send(keep(400, {
            error: { code: "validation_error", message: `Failed to decode ${resolvedMime} image: ${(err as Error).message}` },
          }))
        }
      }

      // MP4/MOV with the index at the END (an OBS or phone recording) is
      // rewritten with it in front, so the first seek into the stored file does
      // not fetch its tail first. A stream copy, done BEFORE the first write
      // (never a replace of a stored, immutably-cached key); any failure stores
      // the file exactly as sent. See utils/faststart.ts.
      if (category === "video") {
        const faststart = await faststartVideoBuffer(buffer, mimeTypeFinal, { reserveCopy: reserveRemuxCopy(hold) })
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
      // a stale snapshot and then all increment past the limit. The funnel every
      // upload lane shares (lib/upload-media.ts).
      const storageRefusal = await reserveUploadStorage(userId, buffer.length)
      if (storageRefusal) return reply.status(413).send(storageRefusal)

      // Step 3: Upload original file to R2. If this throws after we reserved quota
      // in Step 2, release the reservation so a failed upload doesn't leak quota.
      const ext = getExtensionFromMime(mimeTypeFinal)
      const fileId = randomUUID()
      const r2Key = `uploads/${category}s/${fileId}.${ext}`
      let publicUrl: string
      try {
        publicUrl = await putUploadObject(buffer, r2Key, mimeTypeFinal)
      } catch (err) {
        await refundStorage(userId, buffer.length)
        throw err
      }

      // Steps 4-5: thumbnail & metadata, then the asset record that makes the
      // file a Media file. Storage usage was already reserved atomically in
      // Step 2 — no post-hoc increment (that was the oversubscription race).
      const displayFilename = filenameOverride ?? originalFilename
      const recorded = await recordUploadedMedia({
        userId,
        category,
        buffer,
        mime: mimeTypeFinal,
        r2Key,
        publicUrl,
        filename: displayFilename,
        originalFilename,
        thumbStem: `uploads/${category}s/${fileId}`,
        ext,
        // A keyed upload is recorded under the id its key names, with what it was sent.
        ...(keyed && sent ? { assetId: keyed.assetId, recordMetadata: sentMetadata(sent) } : {}),
        // Which surface uploaded this (migration 285). The same derivation
        // jobs use, so a library filtered to "extension" catches BOTH the
        // media an extension generated and the media it uploaded.
        sourceColumns: assetSourceColumns(req),
      })

      let recordedId = recorded.assetId
      if (keyed && sent && (recorded.duplicate || recorded.assetId === null)) {
        // Another request with this key recorded its file first, or this one's record
        // could not be confirmed. The key's row is read FIRST: an insert can be saved
        // although its answer was lost, and then the row is this request's own.
        const keyRow = await readKeyedUpload(userId, keyed.assetId).then(
          (row) => ({ ok: true as const, row }),
          () => ({ ok: false as const }),
        )
        if (!keyRow.ok) {
          // Whether the record landed is unknown: nothing is deleted and the reservation is
          // kept, since a row that did land owns both (an object with no row is the lesser
          // harm). The caller asks again; a retry or GET /v1/uploads/by-key finds the row if it landed.
          req.log.warn({ assetId: keyed.assetId }, "[upload] could not confirm a keyed upload's record; kept its file and reservation")
          return answerInProgress(req, reply)
        }
        const own = keyRow.row?.kind === "stored" && keyRow.row.data.r2Key === r2Key
        if (own) {
          recordedId = keyed.assetId
        } else {
          // Not this request's row: it gives back its own reservation and deletes what it
          // stored, so the key's file is stored and counted once.
          await refundStorage(userId, buffer.length)
          for (const key of [r2Key, recorded.thumbnailKey]) {
            if (!key) continue
            await deleteKeyRecordingFailure(key, "media").catch((err: unknown) => {
              req.log.error({ err, key }, "[upload] could not delete a duplicate upload")
            })
          }
          if (keyRow.row === null && !recorded.duplicate) {
            // Nothing names the file: refused, so the same key can send it again.
            return reply.status(500).send({
              error: { code: "media_record_failed", message: "The file could not be added to your Media, and nothing was kept. Please try the upload again." },
            })
          }
          return answerStored(req, reply, keyRow.row, sent.sha256)
        }
      }
      const { thumbnailUrl, metadata, storedImage } = recorded
      const assetId = recordedId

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
          // An image: the stored file's own pixel size, tied to `url` (lib/upload-media.ts).
          ...(storedImage ? { storedImage } : {}),
        },
      }
    })
  }

  // ===========================================================
  // Legacy Endpoints (preserved for backward compatibility)
  // ===========================================================

  app.post("/v1/upload/audio", async (req, reply) => {
    const budget = openUploadBufferHold("upload-audio", req.userId ?? "anonymous", req, reply)
    if (!budget.ok) return refuseOverUploadBudget(req, reply, budget.refusal)
    return withUploadHold(budget.hold, reply, async () => {
      const limit = legacyDirectUploadLimit()
      const file = await req.file({ limits: { fileSize: limit } })
      if (!file) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "No file provided" },
        })
      }

      // Same resolution as /v1/upload — a vendor alias or a generic
      // `application/octet-stream` is not a different file.
      const audioMime = resolveUploadMime(file.mimetype, file.filename)
      if (!ALLOWED_AUDIO_TYPES.has(audioMime)) {
        file.file.resume()
        return refuseUploadRequest(req, reply, 400, {
          error: { code: "validation_error", message: `Unsupported audio type: ${file.mimetype}. Accepted: mp3, wav, m4a, aac` },
        })
      }

      // A declared length over this route's limit is refused before the file is read.
      const declaredOver = declaredFileOverLimit(req.headers["content-length"], limit)
      if (declaredOver !== null) {
        file.file.resume()
        return refuseUploadRequest(req, reply, 400, legacyTooLargeBody(limit, declaredOver, "audio"))
      }

      // Read up to this route's limit, never the form's 500 MB cap.
      const read = await readFilePartWithin(file.file, limit, { budget: budget.hold, request: req.raw }).catch(droppedWhenAborted)
      if (read === ABORTED) return reply.hijack()
      if (!read.ok) {
        if (read.overBudget) return refuseOverUploadBudget(req, reply, read.overBudget)
        return refuseUploadRequest(req, reply, 400, legacyTooLargeBody(limit, read.bytesRead, "audio"))
      }
      const buffer = read.buffer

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

      const publicUrl = await putUploadObject(buffer, key, audioMime)

      return { url: publicUrl }
    })
  })

  app.post("/v1/upload/image", async (req, reply) => {
    const budget = openUploadBufferHold("upload-image", req.userId ?? "anonymous", req, reply)
    if (!budget.ok) return refuseOverUploadBudget(req, reply, budget.refusal)
    return withUploadHold(budget.hold, reply, async () => {
      const limit = legacyDirectUploadLimit()
      const file = await req.file({ limits: { fileSize: limit } })
      if (!file) {
        return reply.status(400).send({
          error: { code: "validation_error", message: "No file provided" },
        })
      }

      const imageMime = resolveUploadMime(file.mimetype, file.filename)
      if (!ALLOWED_IMAGE_TYPES.has(imageMime)) {
        file.file.resume()
        return refuseUploadRequest(req, reply, 400, {
          error: { code: "validation_error", message: `Unsupported image type: ${file.mimetype}. Accepted: png, jpeg, webp, avif, heic, heif` },
        })
      }

      // A declared length over this route's limit is refused before the file is read.
      const declaredOver = declaredFileOverLimit(req.headers["content-length"], limit)
      if (declaredOver !== null) {
        file.file.resume()
        return refuseUploadRequest(req, reply, 400, legacyTooLargeBody(limit, declaredOver, "image"))
      }

      // Read up to this route's limit, never the form's 500 MB cap.
      const read = await readFilePartWithin(file.file, limit, { budget: budget.hold, request: req.raw }).catch(droppedWhenAborted)
      if (read === ABORTED) return reply.hijack()
      if (!read.ok) {
        if (read.overBudget) return refuseOverUploadBudget(req, reply, read.overBudget)
        return refuseUploadRequest(req, reply, 400, legacyTooLargeBody(limit, read.bytesRead, "image"))
      }
      let buffer = read.buffer
      let mime = imageMime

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

      const publicUrl = await putUploadObject(buffer, key, mime)

      return { url: publicUrl }
    })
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
    const publicUrl = await putUploadObject(buffer, key, "application/json")

    return { url: publicUrl }
  })
}
