/**
 * Upload-proxy route: receives a PUT from the LLM's code interpreter and
 * forwards the body to R2 with our server-side credentials.
 *
 * Why this exists: Claude.ai's code-interpreter has a domain allowlist
 * that blocks `*.r2.cloudflarestorage.com` (so direct presigned-URL
 * uploads fail with HTTP 403 "Host not in allowlist"). Routing through
 * our own domain (`mcp.nodaro.ai`, which IS allowlisted because of OAuth
 * discovery) sidesteps the issue.
 *
 * The URL is unauthenticated by design — the path-segment token IS the
 * auth. Token is an HMAC-signed payload {userId, key, mime, exp}; an
 * attacker can't mint or replay without the server secret.
 *
 * Token TTL: 1 hour. Types and sizes: the web upload's, per kind (image 25 MB,
 * audio 50 MB, video 500 MB, each lowered by the deployment's
 * `UPLOAD_DIRECT_MAX_MB` — `tokenUploadTypes` / `tokenUploadLimit` in
 * utils/file-validation.ts), checked from the token and the declared length
 * before the body is read, and on the bytes themselves after.
 */
import type { FastifyError, FastifyInstance, FastifyReply } from "fastify"
import { createHmac, timingSafeEqual, hkdfSync, randomUUID } from "node:crypto"
import { Transform } from "node:stream"
import { config } from "../lib/config.js"
import { claimLinkMark, closeUploadLinkRedis, dropOwnMark, oneRequestAttempt, uploadLinkRedis, type LinkMarkClaim } from "../lib/upload-link-mark.js"
import { RELEASE_CLAIM_LUA, SETTLE_CLAIM_LUA } from "../lib/large-upload-claim.js"
import { applyUploadPolicies, uploadBlockedBody, uploadKindFromMime } from "../lib/upload-policy.js"
import { faststartVideoBuffer, noteFaststartOutcome } from "../utils/faststart.js"
import { storageRefusalBeforeBytes, type StorageLimitBody } from "../lib/upload-media.js"
import { storeTokenUpload } from "../lib/upload-token-media.js"
import { refuseUploadRequest } from "../lib/upload-refusal.js"
import {
  openUploadBufferHold,
  refuseOverUploadBudget,
  uploadBufferHoldOf,
  type UploadBudgetRefusal,
  type UploadBufferHold,
  withUploadHold,
  reserveRemuxCopy,
} from "../lib/upload-buffer-budget.js"
import { holdUntilAnswered, takeInflightUpload, uploadLinkId, type InflightClient } from "../lib/token-upload-inflight.js"
import { IDEMPOTENCY_EXPOSED_HEADERS, readKeyedUpload } from "../lib/upload-idempotency.js"
import { largeUploadThresholdBytes } from "../lib/upload-limits.js"
import type { ServerResponse } from "node:http"
import { isHeifFamilyMime, transcodeHeifForStorage } from "../utils/heif-decode.js"
import {
  TOKEN_UPLOAD_MAX_BYTES,
  checkTokenUploadSize,
  checkTokenUploadType,
  tokenUploadLimit,
  tokenUploadRuleSentence,
  type TokenUploadKind,
  type TokenUploadRefusal,
} from "../utils/file-validation.js"

// Dedicated upload-token signing key, HKDF-derived from the internal secret so
// the upload-signing purpose is cryptographically separated from the
// internal-RPC bearer (the same INTERNAL_ORCHESTRATOR_SECRET is presented as
// the x-internal-orchestrator-secret header to assert an arbitrary userId — two
// very different trust purposes must not share one key). Clean cutover: tokens
// minted before deploy (signed with the old key) become invalid, but they're
// ephemeral (minted → used within seconds; ≤1h TTL), so the window is tiny.
const UPLOAD_SIGNING_KEY = Buffer.from(
  hkdfSync("sha256", config.INTERNAL_ORCHESTRATOR_SECRET, "", "nodaro-upload-token-v1", 32),
)

export interface TokenPayload {
  userId: string
  key: string
  mime: string
  exp: number
  // "proxy" (default, back-compat) — curl PUT directly to R2 with a pre-set
  // content-type. "handoff" — user-facing browser upload page where the
  // mime isn't known until the file is picked, so we store with whatever
  // Content-Type the multipart upload reports.
  purpose?: "proxy" | "handoff"
  kind?: "image" | "audio" | "video"
  /** Single-use nonce — claimed in Redis on first consume to prevent replay. */
  jti?: string
  /**
   * The Media id the file is recorded under when the upload completes
   * (lib/upload-token-media.ts), minted with the link so the tool can answer
   * it up front. Absent on a link minted before uploads became Media files.
   */
  assetId?: string
  /** The MCP client that minted the link — the Media file's `source_detail`. */
  client?: string
}

function hmac(payload: string): string {
  return createHmac("sha256", UPLOAD_SIGNING_KEY).update(payload).digest("base64url")
}

export function signUploadToken(payload: TokenPayload): string {
  const withJti: TokenPayload = { ...payload, jti: payload.jti ?? randomUUID() }
  const json = JSON.stringify(withJti)
  const data = Buffer.from(json, "utf8").toString("base64url")
  return `${data}.${hmac(data)}`
}

/**
 * What claiming a link's single-use mark found: `claimed` (this request holds it now), `taken` (another request or a
 * stored file holds it), or `unavailable` (Redis did not answer in time, or answered an error: whether the link is
 * free is unknown).
 */
export type UploadTokenClaim = LinkMarkClaim

/**
 * Atomically claim an upload token's single-use nonce, on the one-request
 * lanes (the proxy PUT, the upload page's POST), with this request's own
 * `attempt` value ({@link oneRequestAttempt}) on the bounded upload-link
 * connection (lib/upload-link-mark.ts). Fails closed: `unavailable` when Redis
 * does not answer, and the lane refuses with {@link sendUploadUnavailable}
 * (retryable) and stores nothing; a write that was applied anyway is deleted
 * again by its own value, so the link stays usable. A claim is never sent
 * again (a reply lost answers `unavailable`, as above), and a mark that already
 * holds any value, this attempt's own included, reads as `taken`. A token with
 * no jti has no mark to claim (`claimed`). Call at consume time, never on the handoff
 * GET (page render must not burn the token).
 */
export async function claimUploadToken(payload: TokenPayload, attempt: string): Promise<UploadTokenClaim> {
  if (!payload.jti) return "claimed"
  const ttlSec = (payload.exp - Date.now()) / 1000
  try {
    return await claimLinkMark(await uploadLinkRedis(), claimKeyOf(payload.jti), attempt, ttlSec)
  } catch {
    return "unavailable"
  }
}

/** The refusal of a one-request upload whose link's single-use check cannot be reached: nothing stored, asked again. */
export const UPLOAD_UNAVAILABLE_BODY = {
  error: { code: "upload_unavailable", message: "Uploads are unavailable for a moment. Please try again." },
} as const
/** Seconds a client waits before asking again after {@link UPLOAD_UNAVAILABLE_BODY}. */
export const UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC = 2

/** Sets `Retry-After`, readable by a page on another origin (the upload widgets). */
export function setRetryAfter(reply: FastifyReply, seconds: number): FastifyReply {
  return reply.header("retry-after", String(seconds)).header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
}

/** `503 upload_unavailable` with `Retry-After`: the link stays as it was, and the same request may be sent again. */
export function sendUploadUnavailable(reply: FastifyReply): FastifyReply {
  return setRetryAfter(reply, UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC).status(503).send(UPLOAD_UNAVAILABLE_BODY)
}

/**
 * Give a claimed token back: the upload it was claimed for was refused or
 * failed (storage full, the write or the record failed), so the same link —
 * and the address and Media id it announced — stays usable. Deletes only this
 * request's own `attempt` value (never a large upload's, nor another
 * request's). Bounded: when Redis does not answer within the connection's
 * timeout the answer goes out and the failure is logged; the delete is then
 * sent on the shared queueing connection (applied once Redis answers) and
 * tried once more on the bounded one ({@link dropOwnMark}).
 */
export async function releaseUploadToken(
  payload: TokenPayload,
  attempt: string,
  log?: { error: (obj: unknown, msg: string) => void },
): Promise<void> {
  if (!payload.jti) return
  const dropped = await uploadLinkRedis()
    .then((client) => dropOwnMark(client, claimKeyOf(payload.jti!), attempt))
    .catch(() => false)
  if (!dropped) log?.error({}, "[upload-token] could not give the link back at once after a failed upload; sent again in the background")
}

/**
 * What a link's single-use mark holds, by who took it: the one-request lanes
 * (the proxy PUT, the upload page's POST) write their attempt's own value
 * (`1:<id>`, lib/upload-link-mark.ts), and a large upload's file once recorded,
 * or a mark written before attempts had values, is {@link ONE_REQUEST_CLAIM}; a
 * large upload opened through the link (routes/upload-link-large.ts) writes
 * {@link largeUploadClaim} of its own owner id, so only that upload gives the
 * link back (a stale abort or completion of an upload since replaced never
 * frees the mark another upload holds).
 */
export const ONE_REQUEST_CLAIM = "1"
const LARGE_CLAIM_PREFIX = "large:"
export const largeUploadClaim = (owner: string) => `${LARGE_CLAIM_PREFIX}${owner}`
export const isLargeUploadClaim = (value: string | null): value is string => value !== null && value.startsWith(LARGE_CLAIM_PREFIX)

const claimKeyOf = (jti: string) => `upload:jti:${jti}`

/** What the link's mark holds: null when it is not set or has no jti. Throws when Redis cannot say (bounded). */
export async function readUploadTokenClaim(payload: TokenPayload): Promise<string | null> {
  if (!payload.jti) return null
  return (await uploadLinkRedis()).get(claimKeyOf(payload.jti))
}

/**
 * Claim the link's mark with `value`, for the large lane: fails closed (throws when Redis cannot answer), and the mark lives
 * `ttlMs` (the large upload token's life, which may outlast the link).
 */
export async function claimUploadTokenStrict(jti: string, value: string, ttlMs: number): Promise<boolean> {
  return (await (await uploadLinkRedis()).set(claimKeyOf(jti), value, "PX", Math.max(1_000, Math.ceil(ttlMs)), "NX")) === "OK"
}

/** Move the link's mark from `from` to `to` (living `ttlMs`), only while it is still `from`. Throws when Redis cannot answer. */
export async function moveUploadTokenClaimStrict(jti: string, from: string, to: string, ttlMs: number): Promise<boolean> {
  return (await (await uploadLinkRedis()).eval(SETTLE_CLAIM_LUA, 1, claimKeyOf(jti), from, to, String(Math.max(1_000, Math.ceil(ttlMs))))) === 1
}

/** Delete the link's mark only while it is still `value`. Throws when Redis cannot answer. */
export async function releaseUploadTokenClaimStrict(jti: string, value: string): Promise<boolean> {
  return (await (await uploadLinkRedis()).eval(RELEASE_CLAIM_LUA, 1, claimKeyOf(jti), value)) === 1
}

/** What the link's mark holds (null: not set). Throws when Redis cannot say: for a check that must not guess. */
export async function readUploadTokenClaimStrict(jti: string): Promise<string | null> {
  return (await uploadLinkRedis()).get(claimKeyOf(jti))
}

/** A refusal of a link or token whose single-use mark is taken; `retryAfter` (seconds) when it is asked again later. */
export interface TakenAnswer {
  readonly status: number
  readonly body: { readonly error: { readonly code: string; readonly message: string } }
  readonly retryAfter?: number
}

/**
 * The refusal for a link or proxy token whose single-use mark is taken, said as it is: `token_already_used` only when
 * a file is recorded under its Media id; otherwise another request's upload holds it (`409 upload_in_progress`, asked
 * again after `Retry-After`), or `503 upload_unavailable` when the database cannot say. Only while the deployment
 * sends large files through the large-upload lane (`LARGE_UPLOAD_AUTO`, the only setting in which a mark can be held
 * without a file); off, and for a token that names no Media id, `token_already_used` as before. `usedMessage`: the
 * lane's own words for "used".
 */
export async function claimTakenAnswer(payload: TokenPayload, usedMessage: string): Promise<TakenAnswer> {
  const used: TakenAnswer = { status: 409, body: { error: { code: "token_already_used", message: usedMessage } } }
  if (!payload.assetId || largeUploadThresholdBytes() === null) return used
  try {
    if (await readKeyedUpload(payload.userId, payload.assetId)) return used
  } catch {
    return { status: 503, body: UPLOAD_UNAVAILABLE_BODY, retryAfter: UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC }
  }
  return {
    status: 409,
    body: { error: { code: "upload_in_progress", message: "This upload link is already receiving a file. Wait for that upload to finish." } },
    retryAfter: 2,
  }
}

/** How long the link's mark has left, in ms (-2: not set, -1: no expiry). Throws when Redis cannot say. */
export async function readUploadTokenClaimTtlStrict(jti: string): Promise<number> {
  return Number(await (await uploadLinkRedis()).pttl(claimKeyOf(jti)))
}

/**
 * The early, non-reserving storage check of the token lanes, asked from the
 * declared length before any byte is read (an `onRequest` hook). The atomic
 * reservation after the bytes are in hand stays the real gate; this only
 * spares a person whose storage is full from sending the whole file first.
 * Answers nothing on an invalid token (the handler answers that) or a missing
 * length.
 */
export async function refuseFullStorageBeforeBytes(
  token: string,
  contentLength: string | string[] | undefined,
  /** Bytes of the request that are not the file (a form's boundaries and headers). */
  envelopeBytes = 0,
): Promise<StorageLimitBody | null> {
  const payload = verifyUploadToken(token)
  if (!payload) return null
  const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength)
  if (!Number.isFinite(declared) || declared <= 0) return null
  const fileBytes = declared - envelopeBytes
  if (fileBytes <= 0) return null
  return storageRefusalBeforeBytes(payload.userId, fileBytes)
}

/**
 * Hold the link for this request, and one of its account's in-flight upload
 * places, until the answer is sent or the request is aborted
 * (lib/token-upload-inflight.ts) — asked last in a lane's `onRequest`, before
 * any byte of the body is read. The refusal when the link is already being
 * uploaded to (409 `upload_in_progress`, the link stays usable), when the
 * account has too many uploads running (429 `too_many_uploads`), or when the
 * count cannot be read (503 `upload_unavailable` with `retryAfter`, failing closed). Null when held.
 */
export async function holdUploadLink(
  token: string,
  req: { destroyed: boolean },
  res: ServerResponse,
): Promise<{ status: number; body: unknown; retryAfter?: number } | null> {
  const payload = verifyUploadToken(token)
  if (!payload) return null
  let outcome: Awaited<ReturnType<typeof takeInflightUpload>>
  try {
    // The take on the bounded connection (never waits on a store that does not answer); the release on the shared one.
    outcome = await takeInflightUpload(payload.userId, uploadLinkId(token, payload.jti), Date.now(), (await uploadLinkRedis()) as unknown as InflightClient)
  } catch {
    return { status: 503, body: UPLOAD_UNAVAILABLE_BODY, retryAfter: UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC }
  }
  if (!outcome.taken) {
    return outcome.reason === "link_busy"
      ? { status: 409, body: { error: { code: "upload_in_progress", message: "This upload link is already receiving a file. Wait for that upload to finish." } } }
      : { status: 429, body: { error: { code: "too_many_uploads", message: "Too many uploads are running at once. Wait for one to finish and try again." } } }
  }
  holdUntilAnswered(req, res, outcome.release)
  return null
}

/**
 * Read-only twin of {@link claimUploadToken}: has this token's nonce already
 * been consumed? Never writes, so it cannot burn a link — it exists so a lane
 * that does expensive work BEFORE it can claim (the handoff's faststart remux
 * runs ahead of the policy check, which must be able to deny without burning
 * the link) can turn a replay away first instead of paying for the work and
 * then 409ing. No jti reads as "not claimed". Throws when Redis does not
 * answer (bounded, lib/upload-link-mark.ts): the lanes then refuse before the
 * body is read (`503 upload_unavailable`, retryable), since the claim after it
 * would refuse the same way.
 */
export async function isUploadTokenClaimed(payload: TokenPayload): Promise<boolean> {
  if (!payload.jti) return false
  return (await (await uploadLinkRedis()).exists(claimKeyOf(payload.jti))) > 0
}

export function verifyUploadToken(token: string): TokenPayload | null {
  const dot = token.indexOf(".")
  if (dot < 0) return null
  const data = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = hmac(data)
  // Timing-safe compare
  const sigBuf = Buffer.from(sig, "utf8")
  const expBuf = Buffer.from(expected, "utf8")
  if (sigBuf.length !== expBuf.length) return null
  if (!timingSafeEqual(sigBuf, expBuf)) return null
  try {
    const json = Buffer.from(data, "base64url").toString("utf8")
    const payload = JSON.parse(json) as TokenPayload
    if (Date.now() > payload.exp) return null
    return payload
  } catch {
    return null
  }
}

/**
 * The most any request on this lane may carry: the largest per-kind limit
 * (video's). A request's own kind's limit is checked from its declared length
 * before the body is read, and on the bytes after.
 */
const MAX_UPLOAD_BYTES = TOKEN_UPLOAD_MAX_BYTES

/** The kind of a proxy link: minted with it, or (a link minted before it carried one) read from its type. */
export function proxyTokenKind(payload: TokenPayload): TokenUploadKind {
  if (payload.kind) return payload.kind
  const prefix = payload.mime.split("/")[0]
  return prefix === "audio" || prefix === "video" ? prefix : "image"
}

/** The body every refusal of the upload lanes is sent as. */
export function tokenUploadRefusalBody(refusal: TokenUploadRefusal): { error: { code: string; message: string } } {
  return { error: { code: refusal.code, message: refusal.message } }
}

/**
 * What the proxy lane can refuse before it reads a byte of the body: a link
 * that is invalid or already used (so a spent or forged link never has a
 * whole file buffered for nothing), a type no upload of the link's kind takes,
 * and a declared length over that kind's limit. Null when the body should be read.
 */
/**
 * The request types the proxy reads a body as: a media type
 * (`image/*`, `audio/*`, `video/*`) or `application/octet-stream`. Anything
 * else (JSON, a form, an unknown type, or no `Content-Type` at all) is refused
 * before any parser runs, so no body is ever parsed as anything but the file.
 */
const PROXY_BODY_TYPE = /^(?:(?:image|audio|video)\/[a-z0-9][a-z0-9!#$&^_.+-]*|application\/octet-stream)$/

/** The request's own type, without parameters, lower case; "" when it has none. */
function requestBodyType(header: string | undefined): string {
  return (header ?? "").split(";")[0]!.trim().toLowerCase()
}

const PROXY_USED_MESSAGE = "This upload token has already been used."

async function refuseProxyBeforeBody(
  token: string,
  contentLength: string | string[] | undefined,
  contentType: string | undefined,
): Promise<{ status: number; body: unknown; retryAfter?: number } | null> {
  const payload = verifyUploadToken(token)
  if (!payload || (payload.purpose && payload.purpose !== "proxy")) {
    return { status: 403, body: { error: { code: "invalid_token", message: "Token invalid or expired." } } }
  }
  let claimed: boolean
  try {
    claimed = await isUploadTokenClaimed(payload)
  } catch {
    return { status: 503, body: UPLOAD_UNAVAILABLE_BODY, retryAfter: UPLOAD_UNAVAILABLE_RETRY_AFTER_SEC }
  }
  if (claimed) return claimTakenAnswer(payload, PROXY_USED_MESSAGE)
  if (!PROXY_BODY_TYPE.test(requestBodyType(contentType))) {
    return {
      status: 415,
      body: {
        error: {
          code: "unsupported_content_type",
          message: `Send the file's bytes with its media type (e.g. Content-Type: ${payload.mime || "image/png"}) or application/octet-stream.`,
        },
      },
    }
  }
  const kind = proxyTokenKind(payload)
  const type = checkTokenUploadType(kind, payload.mime)
  if (!type.ok) return { status: type.status, body: tokenUploadRefusalBody(type) }
  const declared = Number(Array.isArray(contentLength) ? contentLength[0] : contentLength)
  if (Number.isFinite(declared) && declared > 0) {
    const tooLarge = checkTokenUploadSize(kind, declared)
    if (tooLarge) return { status: tooLarge.status, body: tokenUploadRefusalBody(tooLarge) }
  }
  return null
}

/** The error the proxy lane's byte counter stops a body with: past its kind's limit. */
const FILE_TOO_LARGE = "UPLOAD_FILE_TOO_LARGE"
/** The error it stops a body with when the upload buffer budget has no room for more. */
const OVER_UPLOAD_BUDGET = "UPLOAD_OVER_BUFFER_BUDGET"

/**
 * A pass-through that stops the body once more than `limit` bytes have come:
 * a body sent with no declared length is held to its link's kind's limit as it
 * arrives, never read up to the lane's largest. Every chunk also grows the
 * upload's hold on the buffer budget, and the body is stopped when that has no
 * room. Carries the count Fastify reads for its own body limit (`receivedEncodedLength`).
 */
function countedBody(payload: NodeJS.ReadableStream, limit: number, hold: UploadBufferHold): Transform {
  let seen = 0
  let stopped = false
  const counter: Transform & { receivedEncodedLength?: number } = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      // Past the limit once: nothing more is passed on, and the error is raised only the first time.
      if (stopped) return cb()
      seen += chunk.length
      counter.receivedEncodedLength = seen
      if (seen > limit) {
        stopped = true
        cb(Object.assign(new Error("request body over the upload's limit"), { code: FILE_TOO_LARGE, statusCode: 413 }))
        return
      }
      const overBudget = hold.ensure(seen)
      if (overBudget) {
        stopped = true
        cb(Object.assign(new Error("no room in the upload buffer budget"), { code: OVER_UPLOAD_BUDGET, statusCode: overBudget.status, overBudget }))
        return
      }
      cb(null, chunk)
    },
  })
  payload.on("error", (err) => counter.destroy(err))
  return payload.pipe(counter)
}

export async function uploadProxyRoutes(app: FastifyInstance): Promise<void> {
  // The upload link's bounded connection (lib/upload-link-mark.ts) is closed with the app.
  app.addHook("onClose", async () => {
    await closeUploadLinkRedis()
  })
  // Register a body parser that captures arbitrary binary content as a
  // Buffer. Fastify's default JSON parser would 415 on image/video bytes.
  app.addContentTypeParser(
    /^(image|audio|video)\//,
    { parseAs: "buffer", bodyLimit: MAX_UPLOAD_BYTES },
    (_req, body, done) => {
      done(null, body)
    },
  )
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: MAX_UPLOAD_BYTES },
    (_req, body, done) => {
      done(null, body)
    },
  )

  // PUT /v1/upload-proxy/:token
  // Body: raw file bytes (any binary).
  // The token IS the auth — middleware whitelists this path.
  app.put<{ Params: { token: string } }>(
    "/v1/upload-proxy/:token",
    {
      bodyLimit: MAX_UPLOAD_BYTES,
      // Refused before the body is read: an invalid or spent link, a type or a
      // declared length the link's kind does not take, and a person whose
      // storage is full.
      onRequest: async (req, reply) => {
        const early = await refuseProxyBeforeBody(req.params.token, req.headers["content-length"], req.headers["content-type"])
        if (early) {
          if (early.retryAfter !== undefined) setRetryAfter(reply, early.retryAfter)
          return refuseUploadRequest(req, reply, early.status, early.body)
        }
        const refusal = await refuseFullStorageBeforeBytes(req.params.token, req.headers["content-length"])
        if (refusal) return refuseUploadRequest(req, reply, 413, refusal)
        const busy = await holdUploadLink(req.params.token, req.raw, reply.raw)
        if (busy) {
          if (busy.retryAfter !== undefined) setRetryAfter(reply, busy.retryAfter)
          return refuseUploadRequest(req, reply, busy.status, busy.body)
        }
        // The upload's share of the process's upload memory
        // (lib/upload-buffer-budget.ts); a refusal leaves the link unused,
        // and its in-flight place is given back when the answer closes.
        const payload = verifyUploadToken(req.params.token)
        if (!payload) return
        const budget = openUploadBufferHold("upload-proxy", payload.userId, req, reply)
        if (!budget.ok) return refuseOverUploadBudget(req, reply, budget.refusal)
      },
      // The body is counted as it arrives and stopped past the link's kind's
      // limit (a body with no declared length included), or when the upload
      // buffer budget has no room for more.
      preParsing: async (req, _reply, body) => {
        const payload = verifyUploadToken(req.params.token)
        if (!payload) return body
        // Counted here, but owned by the handler only once it starts
        // (`withUploadHold`): a hook that answers before it (an auth refusal)
        // or a body that is cut off gives the hold back when the response closes.
        return countedBody(body, tokenUploadLimit(proxyTokenKind(payload)), uploadBufferHoldOf(req.raw))
      },
      // A body stopped there, or over the lane's own limit, is answered as the
      // lane's other size refusal; everything else as before.
      errorHandler: (err: FastifyError & { overBudget?: UploadBudgetRefusal }, req, reply) => {
        // Whatever the error, the route's work with the bytes is over.
        uploadBufferHoldOf(req.raw).end()
        if (err.code === OVER_UPLOAD_BUDGET && err.overBudget) return refuseOverUploadBudget(req, reply, err.overBudget)
        if (err.code === FILE_TOO_LARGE || err.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
          const payload = verifyUploadToken((req.params as { token: string }).token)
          const rule = payload ? ` ${tokenUploadRuleSentence(proxyTokenKind(payload))}` : ""
          // Answered at once; what is still arriving is read and dropped only
          // within a small allowance, then the connection is cut
          // (lib/upload-refusal.ts).
          return refuseUploadRequest(req, reply, 413, { error: { code: "file_too_large", message: `File too large.${rule}` } })
        }
        throw err
      },
    },
    async (req, reply) => withUploadHold(uploadBufferHoldOf(req.raw), reply, async () => {
        const payload = verifyUploadToken(req.params.token)
        if (!payload || (payload.purpose && payload.purpose !== "proxy")) {
          return reply.status(403).send({
            error: { code: "invalid_token", message: "Token invalid or expired." },
          })
        }
        const kind = proxyTokenKind(payload)
        const type = checkTokenUploadType(kind, payload.mime)
        if (!type.ok) return reply.status(type.status).send(tokenUploadRefusalBody(type))

        const body = req.body
        if (!body || (typeof body !== "object" && typeof body !== "string")) {
          return reply.status(400).send({
            error: { code: "empty_body", message: "Request body is empty." },
          })
        }

        let buffer: Buffer
        if (Buffer.isBuffer(body)) buffer = body
        else if (typeof body === "string") buffer = Buffer.from(body, "binary")
        else if (body instanceof Uint8Array) buffer = Buffer.from(body)
        else
          return reply.status(400).send({
            error: { code: "invalid_body", message: "Unable to read request body as binary." },
          })

        if (buffer.length === 0) {
          return reply.status(400).send({
            error: { code: "empty_body", message: "Empty body." },
          })
        }

        // The limit on the bytes themselves (a body sent with no declared length
        // is bounded only by the lane's largest limit while it is read). Checked
        // before the claim, so the link stays usable for a file that fits.
        const tooLarge = checkTokenUploadSize(kind, buffer.length)
        if (tooLarge) return reply.status(tooLarge.status).send(tokenUploadRefusalBody(tooLarge))

        // Single-use: reject a replayed token (claimed before the R2 write so a
        // concurrent second PUT can't also write the key). A claim store that
        // cannot answer refuses (503, retryable): nothing is stored.
        const attempt = oneRequestAttempt()
        const claim = await claimUploadToken(payload, attempt)
        if (claim === "unavailable") return sendUploadUnavailable(reply)
        if (claim === "taken") {
          const taken = await claimTakenAnswer(payload, PROXY_USED_MESSAGE)
          if (taken.retryAfter !== undefined) setRetryAfter(reply, taken.retryAfter)
          return reply.status(taken.status).send(taken.body)
        }

        // MP4/MOV with the index at the END is rewritten with it in front (a
        // stream copy, before the first write — see utils/faststart.ts); any
        // failure stores the file exactly as sent.
        if (uploadKindFromMime(type.mime) === "video") {
          const hold = uploadBufferHoldOf(req.raw)
          const faststart = await faststartVideoBuffer(buffer, type.mime, { reserveCopy: reserveRemuxCopy(hold) })
          noteFaststartOutcome("upload-proxy", faststart.outcome, faststart.reason)
          buffer = faststart.buffer
        }

        // HEIC/HEIF/AVIF render in few browsers and aren't accepted by
        // downstream image providers — converted (JPEG, or PNG when it has
        // transparency) exactly like the handoff lane. The key was minted with
        // the token and the caller already holds its URL, so it stays; the
        // object is served as the converted type.
        let storedMime = type.mime
        if (isHeifFamilyMime(type.mime)) {
          try {
            const stored = await transcodeHeifForStorage(buffer)
            buffer = stored.buffer
            storedMime = stored.mime
          } catch (err) {
            return reply.status(400).send({
              error: {
                code: "heic_decode_failed",
                message: `Failed to decode ${payload.mime}: ${(err as Error).message}`,
              },
            })
          }
        }

        // B4d: deployment upload policy — the proxy lane's bytes are in hand
        // here; police before the R2 write. The uploader rides the signed token.
        const uploadDecision = await applyUploadPolicies({
          kind: uploadKindFromMime(type.mime),
          lane: "upload-proxy",
          mime: storedMime,
          sizeBytes: buffer.length,
          userId: payload.userId,
          buffer,
        })
        if (!uploadDecision.allow) {
          return reply.status(422).send(uploadBlockedBody(uploadDecision))
        }

        // The file becomes one of the person's Media files: storage reserved
        // (a full storage gives the token back), stored, recorded under the
        // Media id the link announced (lib/upload-token-media.ts).
        const outcome = await storeTokenUpload({
          payload,
          buffer,
          mime: storedMime,
          releaseClaim: () => releaseUploadToken(payload, attempt, req.log),
          log: req.log,
        })
        return reply.status(outcome.status).send(outcome.body)
    }),
  )
}
