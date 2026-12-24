// @reads-none talks only to Redis; reads no repo file
import { randomUUID } from "node:crypto"
import type { Redis } from "ioredis"
import { redis } from "./queue.js"
import { RELEASE_CLAIM_LUA } from "./large-upload-claim.js"

/**
 * The Redis connection and the single-use mark of an MCP upload link
 * (routes/upload-proxy.ts, routes/upload-handoff.ts, routes/upload-link-large.ts).
 *
 * Every command goes on a DUPLICATE of the BullMQ connection whose failure mode
 * is changed, like the editor agent's and the presence store's clients: that
 * connection retries forever and queues every command while Redis is down
 * (right for a queue worker), which would hold an upload until Redis came back.
 * This one refuses a command at once while disconnected (no offline queue) and
 * gives up on an unanswered one after {@link UPLOAD_LINK_COMMAND_TIMEOUT_MS}, so
 * an upload is refused (`503 upload_unavailable`, retryable) instead of waiting.
 * A timeout is never raced against the shared connection: its queued command
 * would still write after the refusal.
 *
 * A command that timed out may still have been applied, so the one-request
 * lanes write a value of their own per attempt ({@link oneRequestAttempt}): an
 * attempt whose claim has an unknown outcome deletes its own value (compare and
 * delete, never another's). A command is never sent again after its connection
 * closed (`autoResendUnfulfilledCommands: false`), so a write cannot land after
 * the deletes that follow it; and the last delete goes on the shared queueing
 * connection, which applies it once Redis is back.
 */

/** A command Redis does not answer in this long fails. */
export const UPLOAD_LINK_COMMAND_TIMEOUT_MS = 2_000

/** The commands the link's mark and its in-flight hold use. */
export type UploadLinkRedis = Pick<Redis, "set" | "get" | "exists" | "eval" | "pttl">

type Duplicable = UploadLinkRedis & { duplicate?: Redis["duplicate"] }

/** The shared queueing connection: a compare-and-delete sent on it is applied once Redis answers again. */
const queueing = (): Pick<Redis, "eval"> => redis as unknown as Pick<Redis, "eval">

/** After this many commands in a row time out, the connection is dropped and opened again. */
export const RECONNECT_AFTER_TIMEOUTS = 3

type Connection = UploadLinkRedis & Pick<Redis, "disconnect" | "quit">

/**
 * The client's commands, counting timeouts in a row: a connection that keeps timing out (one dropped silently, which
 * TCP may take minutes to notice) is dropped and opened again after {@link RECONNECT_AFTER_TIMEOUTS}, rather than
 * refusing every upload until then. Any answer, or any other error, resets the count. Only commands sent on the
 * current connection count: one sent before the last forced disconnect (its timeout arriving late, or the disconnect
 * failing it) never counts toward dropping the new connection, nor resets the count.
 */
function reconnectingOnTimeouts(c: Connection): UploadLinkRedis & { readonly connection: Connection } {
  let timeouts = 0
  /** Which connection a command was sent on: moved on at every forced disconnect. */
  let generation = 0
  const watch = <T>(call: () => Promise<T>): Promise<T> => {
    const sentOn = generation
    return Promise.resolve()
      .then(call)
      .then(
        (value) => {
          if (sentOn === generation) timeouts = 0
          return value
        },
        (err: unknown) => {
          if (sentOn !== generation) throw err
          if (err instanceof Error && /timed out/i.test(err.message)) {
            if (++timeouts >= RECONNECT_AFTER_TIMEOUTS) {
              timeouts = 0
              generation++
              c.disconnect(true)
            }
          } else timeouts = 0
          throw err
        },
      )
  }
  type Args = Array<string | number>
  const any = c as unknown as Record<string, (...args: Args) => Promise<unknown>>
  const forward = (name: string) => (...args: Args) => watch(() => any[name]!.apply(c, args))
  return {
    connection: c,
    set: forward("set"),
    get: forward("get"),
    exists: forward("exists"),
    eval: forward("eval"),
    pttl: forward("pttl"),
  } as unknown as UploadLinkRedis & { readonly connection: Connection }
}

/**
 * A bounded duplicate of `base`: resolves once it is ready, or after the timeout (its first command then refuses).
 * A stand-in with no `duplicate` (a test's in-memory Redis) is used as it is.
 */
export function boundedUploadLinkRedis(base: Duplicable, timeoutMs = UPLOAD_LINK_COMMAND_TIMEOUT_MS): Promise<UploadLinkRedis> {
  if (typeof base.duplicate !== "function") return Promise.resolve(base)
  const c = base.duplicate({ maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: timeoutMs, autoResendUnfulfilledCommands: false })
  // Connection errors surface as failed commands, which every caller refuses on.
  c.on("error", () => undefined)
  const client = reconnectingOnTimeouts(c)
  return new Promise<UploadLinkRedis>((resolve) => {
    if (c.status === "ready") return resolve(client)
    const done = () => {
      clearTimeout(timer)
      c.off("ready", done)
      resolve(client)
    }
    const timer = setTimeout(done, timeoutMs)
    timer.unref?.()
    c.once("ready", done)
  })
}

let shared: Promise<UploadLinkRedis> | null = null

/** The process's upload-link connection, opened on first use. */
export function uploadLinkRedis(): Promise<UploadLinkRedis> {
  shared ??= boundedUploadLinkRedis(redis as unknown as Duplicable)
  return shared
}

/** On shutdown (and for tests): closes the connection, so the next use opens a new one. */
export async function closeUploadLinkRedis(): Promise<void> {
  const opened = shared
  shared = null
  if (!opened) return
  const c = ((await opened) as { connection?: Connection }).connection
  if (!c) return
  await c.quit().catch(() => c.disconnect())
}

/**
 * The value a one-request upload writes as the link's mark: `1:` and an id of this attempt. A bare `1` (written
 * before, and by a large upload once its file is recorded) is read the same way: a one-request mark is any mark that
 * is not a large upload's (`large:`).
 */
export function oneRequestAttempt(): string {
  return `1:${randomUUID()}`
}

export type LinkMarkClaim = "claimed" | "taken" | "unavailable"

export interface LinkMarkOptions {
  /** How long the background retry of a delete waits. */
  readonly retryDelayMs?: number
  /** The queueing connection the last delete goes on (the shared one by default). */
  readonly fallback?: Pick<Redis, "eval">
}

/**
 * Claim the link's mark with this attempt's value: `claimed` when written, `taken` when any value already holds it
 * (no command is sent again after a dropped connection, so an attempt never finds its own value there), and
 * `unavailable` when Redis did not answer, after this attempt's own value is deleted again in case the write was
 * applied ({@link dropOwnMark}).
 */
export async function claimLinkMark(client: UploadLinkRedis, key: string, attempt: string, ttlSec: number, opts: LinkMarkOptions = {}): Promise<LinkMarkClaim> {
  let written: unknown
  try {
    written = await client.set(key, attempt, "EX", Math.max(1, Math.ceil(ttlSec)), "NX")
  } catch {
    await dropOwnMark(client, key, attempt, opts)
    return "unavailable"
  }
  return written === "OK" ? "claimed" : "taken"
}

/**
 * Delete the link's mark only while it holds `attempt` (this attempt stored no file). Bounded: one try now on
 * `client`. When it gets no answer, the same delete goes on the shared queueing connection (applied once Redis
 * answers, never waited for) and once more on `client` after `retryDelayMs` (after a write still on its way on that
 * connection). True when the first try was answered.
 */
export async function dropOwnMark(client: UploadLinkRedis, key: string, attempt: string, opts: LinkMarkOptions = {}): Promise<boolean> {
  try {
    await client.eval(RELEASE_CLAIM_LUA, 1, key, attempt)
    return true
  } catch {
    const fallback = opts.fallback ?? queueing()
    // `then` so a client that throws at once (not writeable) is caught too, never an uncaught exception.
    void Promise.resolve()
      .then(() => fallback.eval(RELEASE_CLAIM_LUA, 1, key, attempt))
      .catch(() => undefined)
    const timer = setTimeout(() => {
      void Promise.resolve()
        .then(() => client.eval(RELEASE_CLAIM_LUA, 1, key, attempt))
        .catch(() => undefined)
    }, opts.retryDelayMs ?? UPLOAD_LINK_COMMAND_TIMEOUT_MS)
    timer.unref?.()
    return false
  }
}
