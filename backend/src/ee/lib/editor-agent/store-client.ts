/**
 * The Redis connections editor agent sessions use, opened on first use (a
 * process that never serves a session opens none).
 *
 * Commands go on a DUPLICATE of the BullMQ connection with its failure mode
 * changed, as the download slots' client: that connection retries forever and
 * queues every command while Redis is down (right for a queue worker), which
 * would hold a pairing until Redis came back. This one refuses a command at
 * once while disconnected (no offline queue) and gives up on an unanswered
 * one after `COMMAND_TIMEOUT_MS`, so a Redis outage refuses pairings and
 * commands (fail closed) instead of hanging them.
 *
 * Subscriptions go on plain duplicates: a subscribed connection can issue no
 * other command.
 */
import type { Redis } from "ioredis"
import { redis } from "../../../lib/queue-connection.js"

/** A command Redis does not answer in this long fails. */
export const COMMAND_TIMEOUT_MS = 2_000

let client: Redis | null = null
let ready: Promise<Redis> | null = null

/** The command connection: resolves once it is ready, or after the timeout (its first command then reports a dead Redis). */
export function editorAgentRedis(): Promise<Redis> {
  if (ready) return ready
  const c = redis.duplicate({ maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: COMMAND_TIMEOUT_MS })
  // Connection errors surface as failed commands, which every caller refuses on.
  c.on("error", () => undefined)
  client = c
  ready = new Promise<Redis>((resolve) => {
    if (c.status === "ready") return resolve(c)
    const done = () => {
      clearTimeout(timer)
      c.off("ready", done)
      resolve(c)
    }
    const timer = setTimeout(done, COMMAND_TIMEOUT_MS)
    timer.unref?.()
    c.once("ready", done)
  })
  return ready
}

/**
 * A new connection for subscribing. ioredis's own resubscribe is off: the
 * channel subscriber subscribes again on every "ready" itself (and that is the
 * path its tests prove), so the two never both run.
 */
export function editorAgentSubscriberConnection(): Redis {
  return redis.duplicate({ autoResubscribe: false })
}

/** For tests and shutdown: closes the command connection, so the next use opens a new one. */
export async function closeEditorAgentRedis(): Promise<void> {
  const c = client
  client = null
  ready = null
  await c?.quit().catch(() => c.disconnect())
}
