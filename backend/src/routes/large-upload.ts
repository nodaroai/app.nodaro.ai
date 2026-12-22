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
 *   POST /v1/uploads/large/start    { filename, mimeType, sizeBytes } → { state, token, partSize, partUrls, received }
 *   POST /v1/uploads/large/parts    { token }                         → { data: { state, … the parts storage holds } }
 *   POST /v1/uploads/large/complete { token }                         → the same `data` as POST /v1/upload
 *   POST /v1/uploads/large/abort    { token }                         → { data: { aborted, state? } }
 *
 * A start sent with an `Idempotency-Key` (the same rule as `POST /v1/upload`,
 * lib/upload-idempotency.ts) is answered again rather than opened twice: the
 * file the key already recorded (`state: "completed"`, `data`); the upload
 * the key opened, still open, with the parts storage holds (`state: "open"`,
 * the same token, fresh part URLs, `received`) — no new slot, no new start
 * counted — so a client that lost the answer, or reloaded, sends only what is
 * missing; `409 upload_completing` while it is being completed. Another size
 * or type with the key is `422 idempotency_key_reused`. The file is recorded
 * under the Media id derived from the key, so `GET /v1/uploads/by-key/:key`
 * answers it like a file sent to `POST /v1/upload`.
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
 * `large_upload_unavailable`); a file within the direct upload limit
 * (`GET /v1/uploads/limits`) goes through `POST /v1/upload` there — see `lib/large-upload-storage.ts`.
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
import { openApiRegistry } from "../lib/openapi-registry.js"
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
  largeUploadObjectSize,
  listLargeUploadParts,
  presignLargeUploadParts,
  LARGE_UPLOAD_PART_URL_TTL_SEC,
  isLargeUploadKind,
  LARGE_UPLOAD_MAX_BYTES,
} from "../lib/large-upload-storage.js"
import { signLargeUploadToken, verifyLargeUploadToken, type LargeUploadTokenPayload } from "../lib/large-upload-token.js"
import { largeUploadObjectKey } from "../lib/large-upload-keys.js"
import { COMPLETE_BUDGETS, runLargeUploadCompletion, type CompleteBudgets } from "../lib/large-upload-complete.js"
import { claimCompletion, peekCompletion, type Claim, type ClaimTiming } from "../lib/large-upload-claim.js"
import { MEDIA_TOO_LARGE_MESSAGE } from "../lib/media-import-length.js"
import { checkStorageQuota, detectCategory, getExtensionFromMime, resolveUploadMime } from "../utils/file-validation.js"
import {
  IDEMPOTENCY_EXPOSED_HEADERS,
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_TIMING,
  INVALID_KEY_BODY,
  answered,
  inProgressBody,
  keyReusedBody,
  readIdempotencyKey,
  readKeyedUpload,
  uploadAssetIdForKey,
  type KeyedUpload,
} from "../lib/upload-idempotency.js"
import { fillStartKey, releaseStartKey, replaceStartKey, takeStartKey, type StartKeyHold } from "../lib/large-upload-start-key.js"

/** The token outlives the part URLs by an hour, so a finished upload can still be completed. */
const TOKEN_TTL_MS = (LARGE_UPLOAD_PART_URL_TTL_SEC + 60 * 60) * 1000

/** The biggest file the lane takes (lib/large-upload-storage.ts). */
export { LARGE_UPLOAD_MAX_BYTES }

const startBody = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive(),
})

const tokenBody = z.object({ token: z.string().min(1).max(4096) })

const startHeaders = z.object({
  "idempotency-key": z
    .string()
    .regex(IDEMPOTENCY_KEY_PATTERN)
    .optional()
    .describe(
      "8–200 characters of `[A-Za-z0-9_.:-]`. A start sent again with the same key, size and type answers the same upload " +
        "(the parts storage holds, every part signed again, no new start counted) or the file it recorded; the file is recorded under " +
        "the Media id derived from the key, readable with `GET /v1/uploads/by-key/{key}`.",
    ),
})

const partRef = z.object({ partNumber: z.number().int().positive(), sizeBytes: z.number().int().positive() })

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/uploads/large/start",
  description:
    "Start a large upload: a video or audio file goes from the client straight to storage in parts (`PUT` each part to its " +
    "`partUrls` entry, then `POST /v1/uploads/large/complete`). Up to 10 GiB and 30 minutes. With `Idempotency-Key`, a start " +
    "sent again answers the same upload: `state: \"open\"` with the same token, fresh part URLs and the parts already " +
    "`received`; `state: \"completed\"` with `data` once the file is recorded; `409 upload_completing` while it is being " +
    "completed. The same key with another size or type is `422 idempotency_key_reused`.",
  security: [{ bearerAuth: [] }],
  request: { headers: startHeaders, body: { content: { "application/json": { schema: startBody } } } },
  responses: {
    200: {
      description: "The upload to send parts to (`state: \"open\"`), or the file its key already recorded (`state: \"completed\"`)",
      content: {
        "application/json": {
          schema: z.object({
            state: z.enum(["open", "completed"]),
            token: z.string().optional(),
            partSize: z.number().int().positive().optional(),
            partUrls: z.array(z.string()).optional().describe("`partUrls[i-1]` takes part i."),
            received: z.array(partRef).optional().describe("Parts storage already holds (a resumed upload): send only the others."),
            data: z.record(z.string(), z.unknown()).optional().describe("`state: \"completed\"`: the same `data` as `POST /v1/upload`."),
          }),
        },
      },
    },
    400: { description: "Not video or audio, a malformed body or `Idempotency-Key`" },
    401: { description: "Unauthorized" },
    409: { description: "`large_upload_unavailable` (the lane is closed here), `upload_in_progress` (another start with the key is opening it) or `upload_completing`" },
    413: { description: "`storage_limit_exceeded`: the file would not fit" },
    422: { description: "`media_too_large`, `idempotency_key_reused`, or the refusal that ended the key's upload (`media_too_long`, `media_unreadable`, …)" },
    429: { description: "`too_many_open_uploads` or `rate_limited`" },
    503: { description: "`large_upload_busy`: open uploads cannot be counted right now" },
  },
})

for (const [path, description, ok] of [
  ["/v1/uploads/large/parts", "The parts storage holds for an open upload, and fresh URLs for the missing ones.", "`{ data: { state, … } }`"],
  ["/v1/uploads/large/complete", "Join the parts, check the size and length, and record the file. Safe to repeat: a repeat answers the first result, or `409 upload_completing` while it runs.", "The same `data` as `POST /v1/upload`"],
  ["/v1/uploads/large/abort", "Give up an open upload (best-effort). Once complete was called it changes nothing; while that cannot be told, `503 large_upload_busy` with `Retry-After`.", "`{ data: { aborted, state? } }`"],
] as const) {
  openApiRegistry.registerPath({
    method: "post",
    path,
    description,
    security: [{ bearerAuth: [] }],
    request: { body: { content: { "application/json": { schema: tokenBody } } } },
    responses: {
      200: { description: ok },
      400: { description: "An invalid or expired token, or an upload storage no longer holds" },
      401: { description: "Unauthorized" },
      403: { description: "The upload belongs to another account" },
    },
  })
}

const unavailableBody = (err: LargeUploadUnavailableError) => ({ error: { code: err.code, message: err.message } })

const completingBody = {
  error: { code: "upload_completing", message: "This upload is already being completed. Try again in a moment." },
}

/** `409 upload_completing`, its `Retry-After` readable by a browser page. */
function completing(reply: FastifyReply): FastifyReply {
  return reply
    .status(409)
    .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
    .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
    .send(completingBody)
}

/** A Redis error's message only: the calls it comes from carry the upload's token in their arguments. */
const redisErrorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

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
async function peek(req: FastifyRequest, uploadId: string): Promise<Exclude<Claim, { kind: "claimed" }> | { readonly kind: "unknown" } | null> {
  try {
    return await answered(peekCompletion(uploadId))
  } catch (err) {
    req.log.warn(`[large-upload] completion state unavailable: ${redisErrorMessage(err)}`)
    return { kind: "unknown" }
  }
}

/** A file a start was asked to open, as the lane reads it. */
interface StartedFile {
  readonly filename: string
  readonly mimeType: string
  readonly category: "video" | "audio"
  readonly sizeBytes: number
}

/** A keyed start's hold on its key (lib/large-upload-start-key.ts). */
interface KeyedStart {
  readonly key: string
  readonly owner: string
}

/**
 * A resumed upload whose token has less than this left is not resumed: its
 * parts could not be sent and completed in time. It is dropped and a new one
 * opened in its place.
 */
const MIN_RESUME_REMAINING_MS = 30 * 60 * 1000

const busyBody = {
  error: { code: "large_upload_busy", message: "Large uploads are unavailable right now. Try again in a moment." },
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

/** A file already recorded under the key: the same file answers the start as completed, another is a reuse of the key. */
function answerRecorded(reply: FastifyReply, prior: KeyedUpload, file: StartedFile): FastifyReply {
  if (prior.kind === "gone") return reply.status(422).send(keyReusedBody(true))
  const sentBytes = prior.sent.sizeBytes ?? prior.data.sizeBytes
  if (sentBytes !== file.sizeBytes || prior.data.category !== file.category) return reply.status(422).send(keyReusedBody())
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
async function objectStored(key: string): Promise<boolean> {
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
async function openUpload(req: FastifyRequest, reply: FastifyReply, userId: string, file: StartedFile, keyed: KeyedStart | null) {
  const { filename, mimeType, category, sizeBytes } = file
  let named = false
  try {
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

    // One uuid names the object and the Media file it becomes: with a key, the id derived from it.
    const assetId = keyed ? uploadAssetIdForKey(userId, keyed.key) : randomUUID()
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
      return reply.status(503).send(busyBody)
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
        ...(keyed ? { keyed: true as const } : {}),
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
 * A start sent with an `Idempotency-Key`. The key's file already recorded
 * answers it (`completed`); an upload the key opened and that is still open
 * is answered again, with the parts storage holds and fresh URLs (`open`,
 * nothing counted, no new slot); one being completed is `409
 * upload_completing`. Otherwise a new upload is opened under the key.
 */
async function startKeyed(req: FastifyRequest, reply: FastifyReply, userId: string, file: StartedFile, key: string) {
  const assetId = uploadAssetIdForKey(userId, key)
  let prior: KeyedUpload | null
  try {
    prior = await readKeyedUpload(userId, assetId)
  } catch (err) {
    return sendInternalError(reply, req, err, "Failed to start the upload")
  }
  if (prior) return answerRecorded(reply, prior, file)

  let hold: StartKeyHold
  try {
    hold = await takeStartKey(userId, key)
  } catch (err) {
    req.log.error(`[large-upload] the key's upload could not be read: ${redisErrorMessage(err)}`)
    return reply.status(503).send(busyBody)
  }
  if (hold.kind === "starting") return keyInProgress(reply)
  if (hold.kind === "taken") return openUpload(req, reply, userId, file, { key, owner: hold.owner })
  return resumeKeyed(req, reply, userId, file, key, hold.token)
}

/** The open upload a key names, answered again; or, when it cannot go on, a new one in its place. */
async function resumeKeyed(req: FastifyRequest, reply: FastifyReply, userId: string, file: StartedFile, key: string, token: string) {
  const replace = async (dropOld?: () => Promise<void>) => {
    let taken: { readonly owner: string } | null
    try {
      taken = await replaceStartKey(userId, key, token)
    } catch (err) {
      req.log.error(`[large-upload] the key's upload could not be replaced: ${redisErrorMessage(err)}`)
      return reply.status(503).send(busyBody)
    }
    // Another start changed it meanwhile.
    if (!taken) return keyInProgress(reply)
    // The key is this start's now: whatever dropping the old upload does, the new one is opened, so the key is
    // filled (or freed) and never left saying "being opened".
    if (dropOld) {
      await dropOld().catch((err: unknown) => {
        req.log.warn(`[large-upload] the key's earlier upload could not be dropped: ${redisErrorMessage(err)}`)
      })
    }
    return openUpload(req, reply, userId, file, { key, owner: taken.owner })
  }

  const payload = verifyLargeUploadToken(token)
  // Expired (its entry lives as long): a new upload.
  if (!payload || payload.userId !== userId) return replace()
  if (payload.sizeBytes !== file.sizeBytes || payload.mimeType !== file.mimeType) return reply.status(422).send(keyReusedBody())

  const held = await peek(req, payload.uploadId)
  // Not knowable now counts as being completed, never as nothing: a new upload must not be opened over it.
  if (held?.kind === "busy" || held?.kind === "unknown") return completing(reply)
  if (held?.kind === "done") {
    // Recorded since the read above, or recorded and then deleted.
    let recorded: KeyedUpload | null
    try {
      recorded = await readKeyedUpload(userId, uploadAssetIdForKey(userId, key))
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to start the upload")
    }
    return answerRecorded(reply, recorded ?? { kind: "gone" }, file)
  }
  // A refusal the same bytes can never pass (too long, unreadable) is answered again; any other ending starts anew.
  if (held?.kind === "refused") return held.status === 422 ? replayed(reply).status(held.status).send(held.body) : replace()

  if (payload.exp - Date.now() < MIN_RESUME_REMAINING_MS) {
    // The key first: only the start that took it drops the old upload (a start that lost answers 409, and drops nothing).
    return replace(async () => {
      await abortLargeUpload(payload.key, payload.uploadId).catch(() => undefined)
      await releaseLargeUploadSlot(userId, payload.key)
    })
  }

  const { key: objectKey, uploadId, sizeBytes, partSize } = payload
  try {
    let received: Array<{ partNumber: number; sizeBytes: number }>
    try {
      received = (await heldParts(payload)).received
    } catch (err) {
      if (!isNoSuchUpload(err)) throw err
      // Aborted, or removed by storage's expiry rule: a new upload. Joined by a completion that stopped: every
      // part is in, and a /complete takes the work over.
      if (!(await objectStored(objectKey))) return replace()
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

    // An `Idempotency-Key` makes a start sent again return the same upload (lib/large-upload-start-key.ts).
    const keyHeader = readIdempotencyKey(req.headers)
    if (keyHeader.kind === "invalid") return reply.status(400).send(INVALID_KEY_BODY)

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
    if (!isLargeUploadKind(category)) {
      return reply.status(400).send({
        error: { code: "validation_error", message: "Large uploads take video and audio files only. Upload other files with POST /v1/upload." },
      })
    }
    const file: StartedFile = { filename, mimeType, category, sizeBytes }
    if (keyHeader.kind === "absent") return openUpload(req, reply, userId, file, null)
    return startKeyed(req, reply, userId, file, keyHeader.key)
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
    if (claim.kind === "busy") return completing(reply)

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
    if (outcome.kind === "lost") return completing(reply)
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
