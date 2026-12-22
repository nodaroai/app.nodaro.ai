import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { openApiRegistry } from "../lib/openapi-registry.js"
import {
  IDEMPOTENCY_EXPOSED_HEADERS,
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_TIMING,
  INVALID_KEY_BODY,
  inProgressBody,
  keyReusedBody,
  peekKeyState,
  readKeyedUpload,
  uploadAssetIdForKey,
} from "../lib/upload-idempotency.js"

/**
 * GET /v1/uploads/by-key/:key: what became of a `POST /v1/upload` sent with
 * this `Idempotency-Key` (lib/upload-idempotency.ts), so a client whose answer
 * was cut can ask without sending the file again.
 *
 *   200 `{ data }`               the file is stored: the upload's own answer;
 *   409 `upload_in_progress`     the first request is still running (`Retry-After`);
 *   404 `not_found`              no file is stored under the key (never sent, refused,
 *                                failed, or no longer available): send it again;
 *   422 `idempotency_key_reused` with `?sentBytes=N`, the file stored under the key
 *                                is not N bytes as sent: the key carried another file.
 *
 * `sentBytes` (optional) is the size of the file the asker sent with the key.
 * A client that lost an upload's answer passes it so that a key it reused for
 * another file never hands back the first one. Without it, or for a row that
 * did not record what was sent, the answer is as before.
 *
 * The key is the caller's own: it names a Media id derived from the caller
 * and the key, so another account's key reads as one never sent.
 */

const keyParams = z.object({
  key: z.string().regex(IDEMPOTENCY_KEY_PATTERN).describe("The `Idempotency-Key` the upload was sent with: 8–200 characters of `[A-Za-z0-9_.:-]`."),
})

const byKeyQuery = z.object({
  sentBytes: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .describe("The size in bytes of the file you sent with this key. When the stored file's sent size differs, the answer is `422 idempotency_key_reused`, never that file."),
})

const uploadData = z.object({
  url: z.string(),
  thumbnailUrl: z.string().nullable(),
  assetId: z.string().nullable(),
  category: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  r2Key: z.string(),
})

openApiRegistry.registerPath({
  method: "get",
  path: "/v1/uploads/by-key/{key}",
  description:
    "What became of a `POST /v1/upload` sent with this `Idempotency-Key`: the stored file (the upload's own answer), " +
    "`409 upload_in_progress` while the first request is still running (ask again after `Retry-After` seconds), " +
    "or `404` when no file is stored under the key (send it again). Only the caller's own keys. " +
    "With `sentBytes` (the size of the file you sent with the key), a stored file of another size is answered " +
    "`422 idempotency_key_reused` instead: the key carried a different file.",
  security: [{ bearerAuth: [] }],
  request: { params: keyParams, query: byKeyQuery },
  responses: {
    200: { description: "The stored file", content: { "application/json": { schema: z.object({ data: uploadData }) } } },
    400: { description: "Malformed key or sentBytes" },
    401: { description: "Unauthorized" },
    404: { description: "No file is stored under this key" },
    409: { description: "The first request is still running" },
    422: { description: "`sentBytes` differs from the size of the file stored under this key" },
  },
})

const NOT_FOUND = { error: { code: "not_found", message: "No upload with this Idempotency-Key is stored." } } as const

export async function uploadByKeyRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/uploads/by-key/:key", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    const parsed = keyParams.safeParse(req.params)
    if (!parsed.success) return reply.status(400).send(INVALID_KEY_BODY)
    const { key } = parsed.data
    const query = byKeyQuery.safeParse(req.query ?? {})
    if (!query.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "sentBytes must be a positive whole number of bytes." } })
    }
    const { sentBytes } = query.data
    reply.header("cache-control", "no-store")

    const stored = await readKeyedUpload(userId, uploadAssetIdForKey(userId, key))
    if (stored?.kind === "stored") {
      // The key carried another file: never hand that one back as this one's.
      const recorded = stored.sent.sizeBytes
      if (sentBytes !== undefined && recorded !== undefined && recorded !== sentBytes) {
        return reply.status(422).send(keyReusedBody())
      }
      return reply.send({ data: stored.data })
    }
    if (stored === null) {
      const state = await peekKeyState(userId, key)
      if (state !== null && state !== "unavailable" && state.kind === "busy") {
        return reply
          .status(409)
          .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
          .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
          .send(inProgressBody())
      }
    }
    return reply.status(404).send(NOT_FOUND)
  })
}
