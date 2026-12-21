/**
 * The large-upload lane (decided 2026-11-17): a long video or audio file goes
 * from the browser STRAIGHT to object storage in parts, through presigned
 * UploadPart URLs, so it never passes through this server. What limits it is
 * LENGTH: at most 30 minutes (`MEDIA_IMPORT_MAX_SEC`), probed on the stored
 * object before anything is kept — with the 10 GiB import ceiling
 * (`MEDIA_IMPORT_MAX_BYTES`) and a bitrate sanity check on top.
 *
 * Abuse bounds: each part URL has its exact length signed in, so storage
 * refuses a bigger part; an account has at most 12 open uploads and 60 starts
 * an hour (`lib/large-upload-slots.ts`, fails closed without Redis).
 *
 *   POST /v1/uploads/large/start    { filename, mimeType, sizeBytes } → { token, partSize, partUrls }
 *   POST /v1/uploads/large/parts    { token }                         → { data: { state, … the parts storage holds } }
 *   POST /v1/uploads/large/complete { token }                         → the same `data` as POST /v1/upload
 *   POST /v1/uploads/large/abort    { token }                         → { data: { aborted, state? } }
 *
 * The browser PUTs part i (bytes [(i-1)·partSize, i·partSize)) to partUrls[i-1]
 * and never needs an ETag: `/complete` collects them from the store's own list.
 *
 * Quota: `/start` only CHECKS it (no reservation — an abandoned upload holds
 * none); `/complete` reserves it atomically once the object is known good, so
 * there is no leak to clean up when a browser goes away mid-upload. Incomplete
 * uploads are aborted by the bucket's lifecycle rule (docs/deployment.md).
 *
 * `/complete`'s work, its time budgets and its once-only claim live in
 * `lib/large-upload-complete.ts`; the file is recorded through the shared
 * upload funnel (`lib/upload-media.ts`), under a key in the uploader's own
 * folder (`lib/large-upload-keys.ts`).
 *
 * Slow-route marker: none. `/complete` answers within its budgets (45 s for
 * join + probe, 20 s for the poster) in the common case, and the SDK, its only
 * caller, gives that call its own upload answer limit
 * (`uploadAnswerTimeoutMs`), which outranks the slow-route list.
 *
 * Upload policy: while any is registered the lane is closed (409
 * `large_upload_unavailable`); a file within 500 MB goes through `POST
 * /v1/upload` there — see `lib/large-upload-storage.ts`.
 *
 * Auth: an ordinary authenticated route, like `POST /v1/upload` (JWT, personal
 * key, connected app — with no scope beyond what `/v1/upload` asks). A personal
 * key limited to some workflows is refused here as on `/v1/upload`: neither
 * route declares a `workflowScope`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { assetSourceColumns } from "../lib/job-source.js"
import { sendInternalError } from "../lib/http-errors.js"
import { formatZodError } from "../lib/zod-error.js"
import {
  MAX_LARGE_UPLOAD_STARTS_PER_HOUR,
  MAX_OPEN_LARGE_UPLOADS,
  claimLargeUploadSlot,
  releaseLargeUploadSlot,
} from "../lib/large-upload-slots.js"
import {
  LargeUploadUnavailableError,
  abortLargeUpload,
  assertLargeUploadLaneOpen,
  createLargeUpload,
  largeUploadPartCount,
  largeUploadPartLength,
  largeUploadPartSize,
  listLargeUploadParts,
  presignLargeUploadParts,
  LARGE_UPLOAD_PART_URL_TTL_SEC,
} from "../lib/large-upload-storage.js"
import { signLargeUploadToken, verifyLargeUploadToken, type LargeUploadTokenPayload } from "../lib/large-upload-token.js"
import { largeUploadObjectKey } from "../lib/large-upload-keys.js"
import { COMPLETE_BUDGETS, runLargeUploadCompletion, type CompleteBudgets } from "../lib/large-upload-complete.js"
import { claimCompletion, peekCompletion, type Claim, type ClaimTiming } from "../lib/large-upload-claim.js"
import { MEDIA_IMPORT_MAX_BYTES, MEDIA_TOO_LARGE_MESSAGE } from "../lib/media-import-length.js"
import { checkStorageQuota, detectCategory, getExtensionFromMime, resolveUploadMime } from "../utils/file-validation.js"

/** The token outlives the part URLs by an hour, so a finished upload can still be completed. */
const TOKEN_TTL_MS = (LARGE_UPLOAD_PART_URL_TTL_SEC + 60 * 60) * 1000

/**
 * The biggest file the lane takes: the editor's import ceiling
 * (`MEDIA_IMPORT_MAX_BYTES`, 10 GiB), the same the direct-file link lane holds.
 * At most 640 parts of 16 MiB.
 */
export const LARGE_UPLOAD_MAX_BYTES = MEDIA_IMPORT_MAX_BYTES

const startBody = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive(),
})

const tokenBody = z.object({ token: z.string().min(1).max(4096) })

const unavailableBody = (err: LargeUploadUnavailableError) => ({ error: { code: err.code, message: err.message } })

const completingBody = {
  error: { code: "upload_completing", message: "This upload is already being completed. Try again in a moment." },
}

const notFoundBody = { error: { code: "upload_not_found", message: "This upload no longer exists. Start the upload again." } }

const isNoSuchUpload = (err: unknown) => (err as { name?: string } | null)?.name === "NoSuchUpload"

function requireUser(req: FastifyRequest, reply: FastifyReply): string | null {
  if (req.userId) return req.userId
  void reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required for uploads" } })
  return null
}

/** The caller's own token, or the reply it was refused with. */
function readToken(req: FastifyRequest, reply: FastifyReply, userId: string): LargeUploadTokenPayload | null {
  const parsed = tokenBody.safeParse(req.body)
  if (!parsed.success) {
    void reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    return null
  }
  const payload = verifyLargeUploadToken(parsed.data.token)
  if (!payload) {
    void reply.status(400).send({ error: { code: "invalid_token", message: "This upload link is invalid or has expired. Start the upload again." } })
    return null
  }
  if (payload.userId !== userId) {
    void reply.status(403).send({ error: { code: "forbidden", message: "This upload belongs to another account." } })
    return null
  }
  return payload
}

/** What holds an upload's completion claim, or null when nothing does or Redis cannot say. */
async function peek(req: FastifyRequest, uploadId: string): Promise<Exclude<Claim, { kind: "claimed" }> | null> {
  try {
    return await peekCompletion(uploadId)
  } catch (err) {
    req.log.warn({ err }, "[large-upload] completion state unavailable")
    return null
  }
}

export interface LargeUploadRoutesOptions {
  /** `/complete`'s time budgets (tests pass small ones). */
  readonly budgets?: CompleteBudgets
  /** The running claim's life and renewal (tests pass short ones). */
  readonly claimTiming?: ClaimTiming
}

export async function largeUploadRoutes(app: FastifyInstance, opts: LargeUploadRoutesOptions = {}) {
  const budgets = opts.budgets ?? COMPLETE_BUDGETS

  app.post("/v1/uploads/large/start", async (req, reply) => {
    const userId = requireUser(req, reply)
    if (!userId) return reply

    const parsed = startBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    }
    const { filename, sizeBytes } = parsed.data
    if (sizeBytes > LARGE_UPLOAD_MAX_BYTES) {
      return reply.status(422).send({ error: { code: "media_too_large", message: MEDIA_TOO_LARGE_MESSAGE } })
    }

    try {
      assertLargeUploadLaneOpen()
    } catch (err) {
      if (err instanceof LargeUploadUnavailableError) return reply.status(409).send(unavailableBody(err))
      throw err
    }

    const mimeType = resolveUploadMime(parsed.data.mimeType, filename)
    const category = detectCategory(mimeType)
    if (category !== "video" && category !== "audio") {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Large uploads take video and audio files only. Upload other files with POST /v1/upload." },
      })
    }

    // Checked, never reserved: an abandoned upload must not hold quota. /complete reserves.
    const quota = await checkStorageQuota(userId, sizeBytes)
    if (!quota.allowed) {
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

    // One uuid names the object and the Media file it becomes.
    const assetId = randomUUID()
    const key = largeUploadObjectKey(userId, category, assetId, getExtensionFromMime(mimeType))
    const partSize = largeUploadPartSize(sizeBytes)
    const exp = Date.now() + TOKEN_TTL_MS

    // At most 12 open uploads and 60 starts an hour per account. Fails CLOSED:
    // without Redis the lane would be unbounded.
    let slot: Awaited<ReturnType<typeof claimLargeUploadSlot>>
    try {
      slot = await claimLargeUploadSlot(userId, key, exp)
    } catch (err) {
      req.log.error({ err }, "[large-upload] open-upload count unavailable")
      return reply.status(503).send({
        error: { code: "large_upload_busy", message: "Large uploads are unavailable right now. Try again in a moment." },
      })
    }
    if (slot === "too_many_open") {
      return reply.status(429).send({
        error: {
          code: "too_many_open_uploads",
          message: `Up to ${MAX_OPEN_LARGE_UPLOADS} large uploads can be in progress at once. Finish or cancel one, then try again.`,
        },
      })
    }
    if (slot === "rate_limited") {
      return reply.status(429).send({
        error: {
          code: "rate_limited",
          message: `Up to ${MAX_LARGE_UPLOAD_STARTS_PER_HOUR} large uploads can be started in an hour. Try again later.`,
        },
      })
    }

    try {
      const uploadId = await createLargeUpload(key, mimeType)
      const partUrls = await presignLargeUploadParts(key, uploadId, sizeBytes, partSize)
      const token = signLargeUploadToken({
        v: 1,
        userId,
        key,
        uploadId,
        sizeBytes,
        partSize,
        mimeType,
        filename,
        category,
        assetId,
        exp,
      })
      return reply.send({ token, partSize, partUrls })
    } catch (err) {
      await releaseLargeUploadSlot(userId, key)
      if (err instanceof LargeUploadUnavailableError) return reply.status(409).send(unavailableBody(err))
      return sendInternalError(reply, req, err, "Failed to start the upload")
    }
  })

  /**
   * The parts storage already holds for an open upload, and fresh URLs for
   * the ones it still needs — what a client resuming an interrupted upload
   * asks before it sends only what is missing. Only the caller's own upload
   * (its token), and only part numbers and sizes: nothing about any other
   * object. A part of the wrong size counts as missing (sending it again
   * replaces it).
   */
  app.post("/v1/uploads/large/parts", async (req, reply) => {
    const userId = requireUser(req, reply)
    if (!userId) return reply
    const payload = readToken(req, reply, userId)
    if (!payload) return reply

    const held = await peek(req, payload.uploadId)
    if (held?.kind === "done") return reply.send({ data: { state: "completed", upload: held.data } })
    if (held?.kind === "refused") return reply.status(held.status).send(held.body)
    if (held?.kind === "busy") return reply.send({ data: { state: "completing" } })

    const { key, uploadId, sizeBytes, partSize } = payload
    const partCount = largeUploadPartCount(sizeBytes, partSize)
    try {
      const listed = await listLargeUploadParts(key, uploadId)
      const received = listed
        .filter((p) => p.partNumber >= 1 && p.partNumber <= partCount && p.sizeBytes === largeUploadPartLength(sizeBytes, partSize, p.partNumber))
        .map((p) => ({ partNumber: p.partNumber, sizeBytes: p.sizeBytes }))
      const have = new Set(received.map((p) => p.partNumber))
      const missingNumbers = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !have.has(n))
      // Never usable past the token: a part sent after it could not be completed, and its slot is gone.
      const expiresInSec = Math.min(LARGE_UPLOAD_PART_URL_TTL_SEC, Math.floor((payload.exp - Date.now()) / 1000))
      const urls =
        missingNumbers.length > 0 ? await presignLargeUploadParts(key, uploadId, sizeBytes, partSize, missingNumbers, expiresInSec) : []
      return reply.send({
        data: {
          state: "open",
          partSize,
          partCount,
          receivedBytes: received.reduce((sum, p) => sum + p.sizeBytes, 0),
          received,
          missing: missingNumbers.map((partNumber, i) => ({
            partNumber,
            sizeBytes: largeUploadPartLength(sizeBytes, partSize, partNumber),
            url: urls[i]!,
          })),
        },
      })
    } catch (err) {
      if (err instanceof LargeUploadUnavailableError) return reply.status(409).send(unavailableBody(err))
      if (isNoSuchUpload(err)) return reply.status(400).send(notFoundBody)
      return sendInternalError(reply, req, err, "Failed to list the upload's parts")
    }
  })

  app.post("/v1/uploads/large/complete", async (req, reply) => {
    const startedAt = Date.now()
    const userId = requireUser(req, reply)
    if (!userId) return reply
    const payload = readToken(req, reply, userId)
    if (!payload) return reply

    let claim: Claim
    try {
      claim = await claimCompletion(payload.uploadId, opts.claimTiming)
    } catch (err) {
      // Without the claim a repeat could reserve and record twice: refuse rather than guess.
      return sendInternalError(reply, req, err, "Failed to complete the upload")
    }
    if (claim.kind === "done") return reply.send({ data: claim.data })
    if (claim.kind === "refused") return reply.status(claim.status).send(claim.body)
    if (claim.kind === "busy") return reply.status(409).header("retry-after", "3").send(completingBody)

    const outcome = await runLargeUploadCompletion({
      payload,
      userId,
      sourceColumns: assetSourceColumns(req),
      log: req.log,
      startedAt,
      budgets,
      owner: claim.owner,
      ...(opts.claimTiming ? { claimTiming: opts.claimTiming } : {}),
    })
    if (outcome.kind === "done") return reply.send({ data: outcome.data })
    if (outcome.kind === "lost") return reply.status(409).header("retry-after", "3").send(completingBody)
    if (outcome.kind === "failed") return sendInternalError(reply, req, outcome.err, "Failed to complete the upload")
    return reply.status(outcome.status).send(outcome.body)
  })

  app.post("/v1/uploads/large/abort", async (req, reply) => {
    const userId = requireUser(req, reply)
    if (!userId) return reply
    const payload = readToken(req, reply, userId)
    if (!payload) return reply

    // A completion that started (or ended) is never undone by an abort: a
    // client that lost /complete's answer and gives up must not destroy the
    // file the server is recording. Its slot is the completion's to free.
    const held = await peek(req, payload.uploadId)
    if (held) {
      const state = held.kind === "busy" ? "completing" : held.kind === "done" ? "completed" : "refused"
      return reply.send({ data: { aborted: false, state } })
    }

    try {
      await abortLargeUpload(payload.key, payload.uploadId)
      return reply.send({ data: { aborted: true } })
    } catch (err) {
      // Best-effort: an upload already completed or aborted has nothing left to abort.
      req.log.warn({ err }, "[large-upload] abort failed")
      return reply.send({ data: { aborted: false } })
    } finally {
      await releaseLargeUploadSlot(userId, payload.key)
    }
  })
}
