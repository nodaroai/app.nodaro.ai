// @reads-none talks to Redis, object storage and the database; reads no repo file
import type { CurrentUploadVerdict } from "./large-upload-release.js"
import { randomUUID } from "node:crypto"
import type { FastifyReply, FastifyRequest } from "fastify"
import { sendInternalError } from "./http-errors.js"
import {
  MAX_LARGE_UPLOAD_STARTS_PER_HOUR,
  MAX_OPEN_LARGE_UPLOADS,
  claimLargeUploadSlot,
  releaseLargeUploadSlot,
} from "./large-upload-slots.js"
import {
  LargeUploadUnavailableError,
  abortLargeUpload,
  createLargeUpload,
  largeUploadPartCount,
  largeUploadPartLength,
  largeUploadPartSize,
  largeUploadObjectSize,
  listLargeUploadParts,
  presignLargeUploadParts,
  LARGE_UPLOAD_PART_URL_TTL_SEC,
} from "./large-upload-storage.js"
import { signLargeUploadToken, verifyLargeUploadToken, type LargeUploadTokenPayload } from "./large-upload-token.js"
import { COMPLETE_BUDGETS, runLargeUploadCompletion, type CompleteBudgets, type CompletionOutcome } from "./large-upload-complete.js"
import { claimCompletion, peekCompletion, releaseClaim, type Claim, type ClaimTiming } from "./large-upload-claim.js"
import { checkStorageQuota } from "../utils/file-validation.js"
import { IDEMPOTENCY_EXPOSED_HEADERS, IDEMPOTENCY_TIMING, answered, inProgressBody, keyReusedBody, readKeyedUpload, type KeyedUpload } from "./upload-idempotency.js"
import { fillStartKey, releaseStartKey, replaceStartKey, startKeyDigest, takeStartKey, type StartKeyHold } from "./large-upload-start-key.js"
import { storedJoinOf } from "./large-upload-join.js"
import { releaseAbortedReservation } from "./large-upload-release.js"

/**
 * The large-upload lane's steps, shared by the two routes that open it:
 * `POST /v1/uploads/large/*` (routes/large-upload.ts, a signed-in caller) and
 * `POST /v1/upload-page/large/*` (routes/upload-link-large.ts, an MCP upload
 * link). What differs between them is only WHERE a file goes and under which
 * Media id ({@link LargeUploadTarget}), and how a start with another file is
 * answered; the checks, the slots, the resume and the completion are these.
 */

/** The token outlives the part URLs by an hour, so a finished upload can still be completed. */
const TOKEN_TTL_MS = (LARGE_UPLOAD_PART_URL_TTL_SEC + 60 * 60) * 1000
/** How long a newly opened upload's token lives (its part addresses' life plus an hour). */
export const LARGE_UPLOAD_TOKEN_TTL_MS = TOKEN_TTL_MS

/** A file a start was asked to open, as the lane reads it. */
export interface StartedFile {
  readonly filename: string
  readonly mimeType: string
  readonly category: "video" | "audio"
  readonly sizeBytes: number
}

/** Where a start puts the file and how it answers a start with another file. */
export interface LargeUploadTarget {
  /** The Media id the file is recorded under. */
  readonly assetId: string
  /** The object key the parts are joined into. */
  readonly objectKey: string
  /** What the upload's token carries beside the lane's own fields. */
  readonly tokenExtras?: Pick<LargeUploadTokenPayload, "via" | "client" | "linkId" | "linkClaim" | "linkExp">
  /**
   * Asked first when a new upload is to be opened (never for an upload answered again): false refuses the start
   * with `usedAnswer`, a refusal with its own status and body, and either opens nothing (the key's hold is given
   * back). Throws: 503 (busy), nothing opened. An MCP upload link moves its single-use mark to the new upload here,
   * so an upload is opened only once it owns the link.
   */
  readonly beforeCreate?: () => Promise<boolean | Extract<ReplaceStep, { kind: "refuse" }>>
  /**
   * Asked before a keyed start puts a new upload in place of the one its key names (`old`, null when its token no
   * longer verifies), before the key changes or anything is dropped. `refuse` answers with its status and body and
   * touches nothing. `ok` goes on: `drop` replaces the lane's own dropping of the old upload (abort, slot), and
   * `undo` is called when the start then cannot take the key. An MCP upload link takes the old upload's completion
   * claim and moves its mark to the new upload here (routes/upload-link-large.ts). Throws: 503, nothing changed.
   */
  readonly replaceOld?: (old: LargeUploadTokenPayload | null) => Promise<ReplaceStep>
  /**
   * A keyed start with another file than the open upload its key names:
   * `refuse` (`422 idempotency_key_reused`, the key belongs to the first file) or
   * `replace` (the open upload is dropped and a new one opened: the key names
   * one destination, and the newest file sent to it wins until one is recorded).
   */
  readonly otherFile: "refuse" | "replace"
  /** The answer when the key's Media id already names another file (`gone`: one no longer available). */
  readonly usedAnswer?: (gone: boolean) => { readonly status: number; readonly body: unknown }
  /**
   * A file recorded under the key never answers a start (`usedAnswer` does): an MCP upload link, whose key is the
   * link and not a name the client gave one file, so a start (which carries no bytes) cannot be told to be the
   * same file. A complete asked again with the upload's own token still answers its file.
   */
  readonly recordedIsUsed?: boolean
  /**
   * Whether the open upload the key names may be answered again (resumed) for the same file. An MCP upload link
   * resumes only an upload whose token still holds the link's mark; any other goes through a replace.
   */
  readonly mayResume?: (open: LargeUploadTokenPayload) => Promise<boolean>
  /** Busy answers (`503`) carry `Retry-After` (the upload-link lane; the signed-in lane answers as before). */
  readonly busyRetryAfter?: boolean
}

/** A keyed start's hold on its key (lib/large-upload-start-key.ts). */
interface KeyedStart {
  readonly key: string
  readonly owner: string
}

export const unavailableBody = (err: LargeUploadUnavailableError) => ({ error: { code: err.code, message: err.message } })

const completingBody = {
  error: { code: "upload_completing", message: "This upload is already being completed. Try again in a moment." },
}

/** `409 upload_completing`, its `Retry-After` readable by a browser page. */
export function completing(reply: FastifyReply): FastifyReply {
  return reply
    .status(409)
    .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
    .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
    .send(completingBody)
}

/** A Redis error's message only: the calls it comes from carry the upload's token in their arguments. */
export const redisErrorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

export const notFoundBody = { error: { code: "upload_not_found", message: "This upload no longer exists. Start the upload again." } }

export const isNoSuchUpload = (err: unknown) => (err as { name?: string } | null)?.name === "NoSuchUpload"

/** What holds an upload's completion claim, or null when nothing does or Redis cannot say. */
export async function peekLargeUpload(req: FastifyRequest, uploadId: string): Promise<Exclude<Claim, { kind: "claimed" }> | { readonly kind: "unknown" } | null> {
  try {
    return await answered(peekCompletion(uploadId))
  } catch (err) {
    req.log.warn(`[large-upload] completion state unavailable: ${redisErrorMessage(err)}`)
    return { kind: "unknown" }
  }
}

/**
 * A resumed upload whose token has less than this left is not resumed: its
 * parts could not be sent and completed in time. It is dropped and a new one
 * opened in its place.
 */
const MIN_RESUME_REMAINING_MS = 30 * 60 * 1000

export const busyBody = {
  error: { code: "large_upload_busy", message: "Large uploads are unavailable right now. Try again in a moment." },
}

/** `503` busy: with `Retry-After` when the target asks for it. */
function busy(reply: FastifyReply, target: LargeUploadTarget) {
  if (target.busyRetryAfter) {
    reply.header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec)).header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
  }
  return reply.status(503).send(busyBody)
}

/** `409 upload_in_progress`: another start with the same key is opening its upload. */
function keyInProgress(reply: FastifyReply): FastifyReply {
  return reply
    .status(409)
    .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
    .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
    .send(inProgressBody())
}

/** An answer to a start sent again with its key: said to be a replay. */
function replayed(reply: FastifyReply): FastifyReply {
  return reply.header("idempotent-replayed", "true").header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
}

/** The answer when the key's Media id names another file: the target's, else the key's own 422. */
function usedAnswer(target: LargeUploadTarget, gone: boolean) {
  return target.usedAnswer?.(gone) ?? { status: 422, body: keyReusedBody(gone) }
}

/** A file already recorded under the key: the same file answers the start as completed, another is a reuse of the key. */
function answerRecorded(reply: FastifyReply, prior: KeyedUpload, file: StartedFile, target: LargeUploadTarget): FastifyReply {
  if (prior.kind === "gone") {
    const used = usedAnswer(target, true)
    return reply.status(used.status).send(used.body)
  }
  const sentBytes = prior.sent.sizeBytes ?? prior.data.sizeBytes
  if (target.recordedIsUsed === true || sentBytes !== file.sizeBytes || prior.data.category !== file.category) {
    const used = usedAnswer(target, false)
    return reply.status(used.status).send(used.body)
  }
  return replayed(reply).send({ state: "completed", data: prior.data })
}

/** The parts storage holds for an open upload at their right size, and the numbers still missing. Throws `NoSuchUpload` for an upload storage no longer knows. */
async function heldParts(payload: LargeUploadTokenPayload) {
  const { key, uploadId, sizeBytes, partSize } = payload
  const partCount = largeUploadPartCount(sizeBytes, partSize)
  const listed = await listLargeUploadParts(key, uploadId)
  const received = listed
    .filter((p) => p.partNumber >= 1 && p.partNumber <= partCount && p.sizeBytes === largeUploadPartLength(sizeBytes, partSize, p.partNumber))
    .map((p) => ({ partNumber: p.partNumber, sizeBytes: p.sizeBytes }))
  const have = new Set(received.map((p) => p.partNumber))
  const missing = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !have.has(n))
  return { partCount, received, missing }
}

/** How long a part URL signed now may live: never past the token (a part sent after it could not be completed). */
const partUrlLifeSec = (payload: LargeUploadTokenPayload) =>
  Math.min(LARGE_UPLOAD_PART_URL_TTL_SEC, Math.floor((payload.exp - Date.now()) / 1000))

/** Whether storage holds an object at `key` (a joined upload). */
export async function objectStored(key: string): Promise<boolean> {
  try {
    return (await largeUploadObjectSize(key)) !== undefined
  } catch (err) {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null
    if (e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404) return false
    throw err
  }
}

/**
 * Open a new multipart upload: check the quota, take a slot (one start of
 * the hour), sign the token and every part's URL. A keyed start names the
 * upload under its key, or frees the key when nothing was opened.
 */
export async function openLargeUpload(
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  file: StartedFile,
  target: LargeUploadTarget,
  keyed: KeyedStart | null,
) {
  const { filename, mimeType, category, sizeBytes } = file
  let named = false
  try {
    if (target.beforeCreate) {
      let may: Awaited<ReturnType<NonNullable<LargeUploadTarget["beforeCreate"]>>>
      try {
        may = await target.beforeCreate()
      } catch (err) {
        // Could not be asked (Redis): busy, never "used".
        req.log.warn(`[large-upload] the start's own check failed: ${redisErrorMessage(err)}`)
        return busy(reply, target)
      }
      if (may === false) {
        const used = usedAnswer(target, false)
        return reply.status(used.status).send(used.body)
      }
      if (may !== true) {
        if (may.retryAfterSec !== undefined) {
          reply.header("retry-after", String(may.retryAfterSec)).header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
        }
        return reply.status(may.status).send(may.body)
      }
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

    const { assetId, objectKey: key } = target
    const partSize = largeUploadPartSize(sizeBytes)
    const exp = Date.now() + TOKEN_TTL_MS

    // At most 12 open uploads and 60 starts an hour per account. Fails CLOSED:
    // without Redis the lane would be unbounded.
    let slot: Awaited<ReturnType<typeof claimLargeUploadSlot>>
    try {
      slot = await claimLargeUploadSlot(userId, key, exp)
    } catch (err) {
      req.log.error({ err }, "[large-upload] open-upload count unavailable")
      return busy(reply, target)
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
      // Named in the joined object's metadata, so a completion tells its own join from another file at the key.
      const objectTag = randomUUID()
      const uploadId = await createLargeUpload(key, mimeType, objectTag)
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
        ...(keyed ? { keyed: true as const } : {}),
        ...(target.tokenExtras ?? {}),
        ...(keyed ? { startKeyDigest: startKeyDigest(keyed.key) } : {}),
        objectTag,
        exp,
      })
      if (keyed) {
        named = true
        // Not named (Redis lost it, or the hold lapsed): this upload still answers; a start sent again opens another.
        const ok = await fillStartKey(userId, keyed.key, keyed.owner, token, exp).catch((err: unknown) => {
          req.log.warn(`[large-upload] could not name the upload under its key: ${redisErrorMessage(err)}`)
          return false
        })
        if (!ok) req.log.warn("[large-upload] the upload was opened but its key no longer names it")
      }
      return reply.send({ state: "open", token, partSize, partUrls, received: [] })
    } catch (err) {
      await releaseLargeUploadSlot(userId, key)
      if (err instanceof LargeUploadUnavailableError) return reply.status(409).send(unavailableBody(err))
      return sendInternalError(reply, req, err, "Failed to start the upload")
    }
  } finally {
    if (keyed && !named) await releaseStartKey(userId, keyed.key, keyed.owner)
  }
}

/**
 * A start sent with a key. The key's file already recorded answers it
 * (`completed`); an upload the key opened and that is still open is answered
 * again, with the parts storage holds and fresh URLs (`open`, nothing counted,
 * no new slot); one being completed is `409 upload_completing`. Otherwise a new
 * upload is opened under the key.
 */
export async function startKeyedLargeUpload(
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  file: StartedFile,
  key: string,
  target: LargeUploadTarget,
) {
  let prior: KeyedUpload | null
  try {
    prior = await readKeyedUpload(userId, target.assetId)
  } catch (err) {
    return sendInternalError(reply, req, err, "Failed to start the upload")
  }
  if (prior) return answerRecorded(reply, prior, file, target)

  let hold: StartKeyHold
  try {
    hold = await takeStartKey(userId, key)
  } catch (err) {
    req.log.error(`[large-upload] the key's upload could not be read: ${redisErrorMessage(err)}`)
    return busy(reply, target)
  }
  if (hold.kind === "starting") return keyInProgress(reply)
  if (hold.kind === "taken") return openLargeUpload(req, reply, userId, file, target, { key, owner: hold.owner })
  return resumeKeyed(req, reply, userId, file, key, hold.token, target)
}

/** The open upload a key names, answered again; or, when it cannot go on, a new one in its place. */
async function resumeKeyed(
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  file: StartedFile,
  key: string,
  token: string,
  target: LargeUploadTarget,
) {
  const swapKey = async (dropOld?: () => Promise<void>, undo?: () => Promise<void>) => {
    let taken: { readonly owner: string } | null
    try {
      taken = await replaceStartKey(userId, key, token)
    } catch (err) {
      req.log.error(`[large-upload] the key's upload could not be replaced: ${redisErrorMessage(err)}`)
      if (undo) await undo().catch(() => undefined)
      return busy(reply, target)
    }
    // Another start changed it meanwhile.
    if (!taken) {
      if (undo) await undo().catch(() => undefined)
      return keyInProgress(reply)
    }
    // The key is this start's now: whatever dropping the old upload does, the new one is opened, so the key is
    // filled (or freed) and never left saying "being opened".
    if (dropOld) {
      await dropOld().catch((err: unknown) => {
        req.log.warn(`[large-upload] the key's earlier upload could not be dropped: ${redisErrorMessage(err)}`)
      })
    }
    return openLargeUpload(req, reply, userId, file, target, { key, owner: taken.owner })
  }
  // A new upload in place of the old one: the target decides first (and drops the old one itself) when it asks to.
  const replace = async (dropOld?: () => Promise<void>, old: LargeUploadTokenPayload | null = null) => {
    if (!target.replaceOld) return swapKey(dropOld)
    let step: ReplaceStep
    try {
      step = await target.replaceOld(old)
    } catch (err) {
      req.log.error(`[large-upload] the key's upload could not be replaced: ${redisErrorMessage(err)}`)
      return reply.status(503).header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec)).send(busyBody)
    }
    if (step.kind === "refuse") {
      if (step.retryAfterSec !== undefined) {
        reply.header("retry-after", String(step.retryAfterSec)).header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
      }
      return reply.status(step.status).send(step.body)
    }
    return swapKey(step.drop, step.undo)
  }

  const payload = verifyLargeUploadToken(token)
  // Expired (its entry lives as long): a new upload.
  if (!payload || payload.userId !== userId) return replace()
  // Another file: another size or type; where another file replaces the open one (an upload link), another name too,
  // so a different file of the same size never takes over the parts already sent.
  const otherFile =
    payload.sizeBytes !== file.sizeBytes ||
    payload.mimeType !== file.mimeType ||
    (target.otherFile === "replace" && payload.filename !== file.filename)
  if (otherFile && target.otherFile === "refuse") return reply.status(422).send(keyReusedBody())

  const held = await peekLargeUpload(req, payload.uploadId)
  // Not knowable now counts as being completed, never as nothing: a new upload must not be opened over it.
  if (held?.kind === "busy" || held?.kind === "unknown") return completing(reply)
  if (held?.kind === "done") {
    // Recorded since the read above, or recorded and then deleted.
    let recorded: KeyedUpload | null
    try {
      recorded = await readKeyedUpload(userId, target.assetId)
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to start the upload")
    }
    return answerRecorded(reply, recorded ?? { kind: "gone" }, file, target)
  }
  // A refusal the same bytes can never pass (too long, unreadable) is answered again; any other ending starts anew.
  if (held?.kind === "refused") return held.status === 422 && !otherFile ? replayed(reply).status(held.status).send(held.body) : replace(undefined, payload)

  const dropOldUpload = async () => {
    await abortLargeUpload(payload.key, payload.uploadId).catch(() => undefined)
    await releaseLargeUploadSlot(userId, payload.key)
  }
  // Another file for a key whose upload is still open (`replace`): the key's one destination takes the newest file.
  // The key first: only the start that took it drops the old upload (a start that lost answers 409, and drops nothing).
  if (otherFile || payload.exp - Date.now() < MIN_RESUME_REMAINING_MS) return replace(dropOldUpload, payload)
  // The target's own say (an upload link: the upload must still hold the link's mark). Asked last, before resuming.
  let resumable: boolean
  try {
    resumable = target.mayResume ? await target.mayResume(payload) : true
  } catch (err) {
    req.log.warn(`[large-upload] whether the key's upload may go on could not be read: ${redisErrorMessage(err)}`)
    return busy(reply, target)
  }
  if (!resumable) return replace(dropOldUpload, payload)

  const { key: objectKey, uploadId, sizeBytes, partSize } = payload
  try {
    let received: Array<{ partNumber: number; sizeBytes: number }>
    try {
      received = (await heldParts(payload)).received
    } catch (err) {
      if (!isNoSuchUpload(err)) throw err
      // Aborted, or removed by storage's expiry rule: a new upload. Joined by a completion that stopped (its own
      // join, not another file at the key): every part is in, and a /complete takes the work over.
      if ((await storedJoinOf(payload)) !== "ours") return replace(undefined, payload)
      const partCount = largeUploadPartCount(sizeBytes, partSize)
      received = Array.from({ length: partCount }, (_, i) => ({ partNumber: i + 1, sizeBytes: largeUploadPartLength(sizeBytes, partSize, i + 1) }))
    }
    const partUrls = await presignLargeUploadParts(objectKey, uploadId, sizeBytes, partSize, undefined, partUrlLifeSec(payload))
    return replayed(reply).send({ state: "open", token, partSize, partUrls, received })
  } catch (err) {
    if (err instanceof LargeUploadUnavailableError) return reply.status(409).send(unavailableBody(err))
    return sendInternalError(reply, req, err, "Failed to resume the upload")
  }
}

/**
 * The parts storage already holds for an open upload, and fresh URLs for
 * the ones it still needs — what a client resuming an interrupted upload
 * asks before it sends only what is missing. Only the caller's own upload
 * (its token), and only part numbers and sizes: nothing about any other
 * object. A part of the wrong size counts as missing (sending it again
 * replaces it).
 */
export async function answerLargeUploadParts(req: FastifyRequest, reply: FastifyReply, payload: LargeUploadTokenPayload) {
  const held = await peekLargeUpload(req, payload.uploadId)
  if (held?.kind === "done") return reply.send({ data: { state: "completed", upload: held.data } })
  if (held?.kind === "refused") return reply.status(held.status).send(held.body)
  if (held?.kind === "busy") return reply.send({ data: { state: "completing" } })
  // Unknown (Redis did not answer): the parts are listed as before.

  const { key, uploadId, sizeBytes, partSize } = payload
  try {
    const { partCount, received, missing: missingNumbers } = await heldParts(payload)
    const expiresInSec = partUrlLifeSec(payload)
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
}

export interface CompleteRequestOptions {
  readonly payload: LargeUploadTokenPayload
  readonly userId: string
  readonly sourceColumns: { source: string; source_detail: string | null }
  readonly startedAt: number
  readonly budgets?: CompleteBudgets
  readonly claimTiming?: ClaimTiming
  /**
   * Asked while this request holds the completion claim, before the parts are joined: a refusal ends the request
   * with it (the claim given back, nothing joined or recorded, `ended: false`); null lets it go on. An MCP upload
   * link checks here that its mark is still this upload's. Throws: the request fails (asked again later).
   */
  readonly mayJoin?: () => Promise<{ readonly status: number; readonly body: unknown } | null>
  /** Whether this upload is still its link's newest (an MCP upload link: its mark); passed to the completion. */
  readonly isCurrent?: () => Promise<CurrentUploadVerdict>
}

/** What a target's `replaceOld` decides. */
export type ReplaceStep =
  | { readonly kind: "ok"; readonly drop: () => Promise<void>; readonly undo: () => Promise<void> }
  | { readonly kind: "refuse"; readonly status: number; readonly body: unknown; readonly retryAfterSec?: number }

/** The answer `/complete` sends, before it is sent: the recorded file, or the status and body that ended it. */
export type CompleteAnswer =
  | { readonly kind: "done"; readonly data: Extract<CompletionOutcome, { kind: "done" }>["data"] }
  | { readonly kind: "completing" }
  | { readonly kind: "failed"; readonly err: unknown; readonly claimUnavailable?: true }
  | { readonly kind: "refused"; readonly status: number; readonly body: unknown; readonly ended: boolean }

/**
 * Complete an upload once: take its claim, do the work (lib/large-upload-complete.ts)
 * and say how it ended. `ended` on a refusal: the upload is over (a repeat answers
 * the same), as opposed to still open (missing parts).
 */
export async function completeLargeUploadOnce(req: FastifyRequest, opts: CompleteRequestOptions): Promise<CompleteAnswer> {
  const { payload, userId } = opts
  let claim: Claim
  try {
    claim = await claimCompletion(payload.uploadId, opts.claimTiming)
  } catch (err) {
    // Without the claim a repeat could reserve and record twice: refuse rather than guess. `claimUnavailable` lets a
    // lane answer it as busy (the upload-link lane: 503 with Retry-After); the signed-in lane answers as before.
    return { kind: "failed", err, claimUnavailable: true }
  }
  if (claim.kind === "done") return { kind: "done", data: claim.data }
  if (claim.kind === "refused") return { kind: "refused", status: claim.status, body: claim.body, ended: true }
  if (claim.kind === "busy") return { kind: "completing" }

  if (opts.mayJoin) {
    let refusal: { readonly status: number; readonly body: unknown } | null
    try {
      refusal = await opts.mayJoin()
    } catch (err) {
      await releaseClaim(payload.uploadId, claim.owner).catch(() => undefined)
      return { kind: "failed", err }
    }
    if (refusal) {
      await releaseClaim(payload.uploadId, claim.owner).catch(() => undefined)
      return { kind: "refused", status: refusal.status, body: refusal.body, ended: false }
    }
  }

  const outcome = await runLargeUploadCompletion({
    payload,
    userId,
    sourceColumns: opts.sourceColumns,
    log: req.log,
    startedAt: opts.startedAt,
    budgets: opts.budgets ?? COMPLETE_BUDGETS,
    owner: claim.owner,
    ...(opts.claimTiming ? { claimTiming: opts.claimTiming } : {}),
    ...(opts.isCurrent ? { isCurrent: opts.isCurrent } : {}),
  })
  if (outcome.kind === "done") return { kind: "done", data: outcome.data }
  if (outcome.kind === "lost") return { kind: "completing" }
  if (outcome.kind === "failed") return { kind: "failed", err: outcome.err }
  return { kind: "refused", status: outcome.status, body: outcome.body, ended: outcome.kind === "refused" }
}

/**
 * Give up an open upload (best-effort). A completion that started (or ended)
 * is never undone by an abort: a client that lost /complete's answer and gives
 * up must not destroy the file the server is recording. Its slot is the
 * completion's to free. `aborted` says whether the upload was dropped.
 */
export async function abortLargeUploadRequest(req: FastifyRequest, reply: FastifyReply, userId: string, payload: LargeUploadTokenPayload, onAborted?: () => Promise<void>) {
  const held = await peekLargeUpload(req, payload.uploadId)
  // Unknown (Redis did not answer): a completion may be running, so nothing is aborted; ask again later.
  if (held?.kind === "unknown") {
    return reply
      .status(503)
      .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
      .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
      .send(busyBody)
  }
  if (held) {
    const state = held.kind === "busy" ? "completing" : held.kind === "done" ? "completed" : "refused"
    return reply.send({ data: { aborted: false, state } })
  }

  try {
    await abortLargeUpload(payload.key, payload.uploadId)
    // Never joined: a reservation taken before a join that failed is given back now (bound to this upload).
    if (payload.assetId) await releaseAbortedReservation({ userId, assetId: payload.assetId, uploadId: payload.uploadId }, req.log)
    return reply.send({ data: { aborted: true } })
  } catch (err) {
    // Best-effort: an upload already completed or aborted has nothing left to abort.
    req.log.warn({ err }, "[large-upload] abort failed")
    return reply.send({ data: { aborted: false } })
  } finally {
    await releaseLargeUploadSlot(userId, payload.key)
    if (onAborted) await onAborted().catch(() => undefined)
  }
}
