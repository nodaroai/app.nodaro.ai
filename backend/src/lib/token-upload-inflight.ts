// @reads-none talks only to Redis; reads no repo file
import { createHash, randomUUID } from "node:crypto"
import { redis } from "./queue.js"

/**
 * What may be in flight on the MCP upload lanes (`PUT /v1/upload-proxy/:token`,
 * `POST /v1/upload-page/:token`) while their bodies are read into memory, kept
 * in Redis so it holds across processes and replicas:
 *
 * - one request per upload link at a time: a link's single-use claim is taken
 *   only once its file is in hand, so without this, two requests on one link
 *   could each buffer a whole file. A second request while the first is still
 *   running is refused (`upload_in_progress`) and does not use up the link;
 * - at most {@link MAX_INFLIGHT_TOKEN_UPLOADS} uploads per account at a time.
 *   The upload widget legitimately sends up to 10 files at once (one per slot,
 *   in parallel), so the cap is that plus room for one upload page and one
 *   `curl` upload running beside it; more is refused (`too_many_uploads`).
 *
 * Both are taken in ONE Lua script, before any byte of the body is read, and
 * given back when the answer has been sent or the request is aborted
 * (`holdUntilAnswered`). Each entry also expires on its own after
 * {@link INFLIGHT_UPLOAD_TTL_MS}, so a process that dies mid-upload frees them.
 *
 * A Redis error refuses the upload (fails CLOSED), as the large-upload lane's
 * slots do (`lib/large-upload-slots.ts`): without the count the lanes' memory
 * use would be unbounded.
 */

/** Uploads one account may have in flight on these lanes at once: the widget's 10 slots, plus 2. */
export const MAX_INFLIGHT_TOKEN_UPLOADS = 12
/**
 * How long an entry lives if it is never given back (a process that died
 * mid-upload): an upload link's own lifetime (1 hour), the longest an upload
 * can legitimately run on it — the largest file (500 MB) at about 1.1 Mbit/s.
 */
export const INFLIGHT_UPLOAD_TTL_MS = 60 * 60 * 1000

/** The account's uploads in flight (a sorted set: member = request id, score = expiry ms). */
export const inflightUploadsKey = (userId: string) => `upload:token:inflight:${userId}`
/** The link's in-flight lock (its value is the request id holding it). */
export const inflightLinkKey = (link: string) => `upload:token:busy:${link}`

/** A link's identity: its single-use nonce, or (a link minted before it had one) a digest of the token. */
export function uploadLinkId(token: string, jti: string | undefined): string {
  return jti ?? createHash("sha256").update(token).digest("hex")
}

/**
 * Whether a one-request upload is arriving on this link right now (its lock is
 * held): what a large upload's start asks before it claims the link
 * (routes/upload-link-large.ts). Throws when Redis cannot say: that start
 * fails closed.
 */
export async function isUploadLinkInFlight(link: string, client: { get(key: string): Promise<string | null> } = redis as unknown as { get(key: string): Promise<string | null> }): Promise<boolean> {
  return (await client.get(inflightLinkKey(link))) !== null
}

/**
 * KEYS[1] link lock, KEYS[2] account set. ARGV: now ms, expiry ms, member,
 * max in flight, ttl ms. Answers 0 taken, 1 link busy, 2 too many in flight.
 */
export const TAKE_INFLIGHT_UPLOAD_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 1 end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then return 2 end
redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[5])
redis.call('ZADD', KEYS[2], ARGV[2], ARGV[3])
redis.call('PEXPIRE', KEYS[2], ARGV[5])
return 0
`

/** KEYS[1] link lock, KEYS[2] account set. ARGV: member. Frees the lock only if this request still holds it. */
export const RELEASE_INFLIGHT_UPLOAD_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) end
redis.call('ZREM', KEYS[2], ARGV[1])
return 0
`

/** The slice of the Redis client this uses (a test passes a twin). */
export interface InflightClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>
}

export type InflightOutcome =
  | { readonly taken: true; readonly release: () => Promise<void> }
  | { readonly taken: false; readonly reason: "link_busy" | "too_many" }

/**
 * Take the link's lock and one of the account's in-flight places on `client`
 * (the upload link's bounded connection, lib/upload-link-mark.ts). Throws when
 * Redis cannot answer — the caller refuses the upload — after this request's
 * own entries are given back in case the take was applied anyway: on `client`
 * (after the take, on the same connection) and on `releaseClient`. The hold's
 * release goes on `releaseClient`, the shared queueing connection, which
 * applies it once Redis answers: giving back this request's own entries is
 * safe however late it lands.
 */
export async function takeInflightUpload(
  userId: string,
  link: string,
  now: number = Date.now(),
  client: InflightClient = redis as unknown as InflightClient,
  releaseClient: InflightClient = redis as unknown as InflightClient,
): Promise<InflightOutcome> {
  const member = randomUUID()
  const keys = [inflightLinkKey(link), inflightUploadsKey(userId)] as const
  const giveBack = async (on: InflightClient) => on.eval(RELEASE_INFLIGHT_UPLOAD_LUA, 2, ...keys, member)
  let answer: unknown
  try {
    answer = await client.eval(
      TAKE_INFLIGHT_UPLOAD_LUA,
      2,
      ...keys,
      String(now),
      String(now + INFLIGHT_UPLOAD_TTL_MS),
      member,
      String(MAX_INFLIGHT_TOKEN_UPLOADS),
      String(INFLIGHT_UPLOAD_TTL_MS),
    )
  } catch (err) {
    void giveBack(client).catch(() => undefined)
    void giveBack(releaseClient).catch(() => undefined)
    throw err
  }
  if (answer === 1) return { taken: false, reason: "link_busy" }
  if (answer === 2) return { taken: false, reason: "too_many" }
  if (answer !== 0) throw new Error(`token-upload in-flight: unexpected answer ${String(answer)}`)
  let released = false
  return {
    taken: true,
    release: async () => {
      if (released) return
      released = true
      await giveBack(releaseClient).catch((err: unknown) => {
        // An entry not given back expires on its own (INFLIGHT_UPLOAD_TTL_MS).
        console.error("[upload-token] could not release an in-flight upload:", err)
      })
    },
  }
}

/**
 * Give the hold back once the answer is sent or the request is aborted,
 * whichever comes first (the response's `close` fires for both). A request
 * whose connection already closed while the hold was being taken gets no
 * `close` any more: it is given back at once.
 */
export function holdUntilAnswered(
  req: { readonly destroyed: boolean },
  res: { readonly destroyed: boolean; readonly closed: boolean; once(event: "close", listener: () => void): unknown },
  release: () => Promise<void>,
): void {
  if (res.destroyed || res.closed || req.destroyed) {
    void release()
    return
  }
  res.once("close", () => { void release() })
}
