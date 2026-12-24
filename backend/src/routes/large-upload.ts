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
  LargeUploadUnavailableError,
  assertLargeUploadLaneOpen,
  isLargeUploadKind,
  LARGE_UPLOAD_MAX_BYTES,
} from "../lib/large-upload-storage.js"
import { verifyLargeUploadToken, type LargeUploadTokenPayload } from "../lib/large-upload-token.js"
import { largeUploadObjectKey } from "../lib/large-upload-keys.js"
import { COMPLETE_BUDGETS, type CompleteBudgets, type ClaimTiming } from "../lib/large-upload-complete.js"
import { MEDIA_TOO_LARGE_MESSAGE } from "../lib/media-import-length.js"
import { detectCategory, getExtensionFromMime, resolveUploadMime } from "../utils/file-validation.js"
import { IDEMPOTENCY_EXPOSED_HEADERS, IDEMPOTENCY_KEY_PATTERN, IDEMPOTENCY_TIMING, INVALID_KEY_BODY, readIdempotencyKey, uploadAssetIdForKey } from "../lib/upload-idempotency.js"
import {
  abortLargeUploadRequest,
  answerLargeUploadParts,
  completeLargeUploadOnce,
  completing,
  openLargeUpload,
  startKeyedLargeUpload,
  unavailableBody,
  type LargeUploadTarget,
  type StartedFile,
} from "../lib/large-upload-start.js"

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
  ["/v1/uploads/large/complete", "Join the parts, check the size and length, and record the file. Safe to repeat: a repeat answers the first result, or `409 upload_completing` while it runs. `503 large_upload_busy` with `Retry-After` while an earlier upload sent with the same `Idempotency-Key` still holds the file's id: complete again after it.", "The same `data` as `POST /v1/upload`"],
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

function requireUser(req: FastifyRequest, reply: FastifyReply): string | null {
  if (req.userId) return req.userId
  void reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required for uploads" } })
  return null
}

/** The caller's own token, or the reply it was refused with. An upload link's token is taken only by its own routes. */
function readToken(req: FastifyRequest, reply: FastifyReply, userId: string): LargeUploadTokenPayload | null {
  const parsed = tokenBody.safeParse(req.body)
  if (!parsed.success) {
    void reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    return null
  }
  const payload = verifyLargeUploadToken(parsed.data.token)
  if (!payload || payload.via !== undefined) {
    void reply.status(400).send({ error: { code: "invalid_token", message: "This upload link is invalid or has expired. Start the upload again." } })
    return null
  }
  if (payload.userId !== userId) {
    void reply.status(403).send({ error: { code: "forbidden", message: "This upload belongs to another account." } })
    return null
  }
  return payload
}

/** Where a signed-in caller's upload goes: its own folder, under the id its key derives (or a new one). */
function callerTarget(userId: string, file: StartedFile, key: string | null): LargeUploadTarget {
  // One uuid names the object and the Media file it becomes: with a key, the id derived from it.
  const assetId = key ? uploadAssetIdForKey(userId, key) : randomUUID()
  return {
    assetId,
    objectKey: largeUploadObjectKey(userId, file.category, assetId, getExtensionFromMime(file.mimeType)),
    otherFile: "refuse",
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
    if (keyHeader.kind === "absent") return openLargeUpload(req, reply, userId, file, callerTarget(userId, file, null), null)
    return startKeyedLargeUpload(req, reply, userId, file, keyHeader.key, callerTarget(userId, file, keyHeader.key))
  })

  app.post("/v1/uploads/large/parts", async (req, reply) => {
    const userId = requireUser(req, reply)
    if (!userId) return reply
    const payload = readToken(req, reply, userId)
    if (!payload) return reply
    return answerLargeUploadParts(req, reply, payload)
  })

  app.post("/v1/uploads/large/complete", async (req, reply) => {
    const startedAt = Date.now()
    const userId = requireUser(req, reply)
    if (!userId) return reply
    const payload = readToken(req, reply, userId)
    if (!payload) return reply

    const answer = await completeLargeUploadOnce(req, {
      payload,
      userId,
      sourceColumns: assetSourceColumns(req),
      startedAt,
      budgets,
      ...(opts.claimTiming ? { claimTiming: opts.claimTiming } : {}),
    })
    if (answer.kind === "done") return reply.send({ data: answer.data })
    if (answer.kind === "completing") return completing(reply)
    if (answer.kind === "failed") return sendInternalError(reply, req, answer.err, "Failed to complete the upload")
    // `large_upload_busy`: an earlier upload under the same Idempotency-Key still holds the file's id (its completion
    // running, or its claim not yet lapsed), or the key's record could not be read right before the join (nothing
    // joined, the reservation kept). Nothing was refused: the same complete is asked again.
    if (answer.status === 503) {
      return reply
        .status(503)
        .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
        .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
        .send(answer.body)
    }
    return reply.status(answer.status).send(answer.body)
  })

  app.post("/v1/uploads/large/abort", async (req, reply) => {
    const userId = requireUser(req, reply)
    if (!userId) return reply
    const payload = readToken(req, reply, userId)
    if (!payload) return reply
    return abortLargeUploadRequest(req, reply, userId, payload)
  })
}
