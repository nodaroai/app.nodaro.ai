import type { StepRedis } from "./step-store.js"

/** A command Redis does not answer in this long fails, and the step is not counted rather than wait. */
const COMMAND_TIMEOUT_MS = 2_000

let shared: Promise<StepRedis | null> | undefined

/**
 * The site-step store's Redis, on its own connection made on first use — the
 * BullMQ one retries forever and queues every command while it is down, which
 * would leave counting waiting on a dead Redis. This one fails a command at
 * once while disconnected, gives up after COMMAND_TIMEOUT_MS, and reconnects on
 * its own (as `ee/lib/presence-redis.ts`). Resolves once connected, or after the
 * timeout; null when no connection could be made at all. Never rejects.
 */
export function stepRedis(): Promise<StepRedis | null> {
  shared ??= open()
  return shared
}

async function open(): Promise<StepRedis | null> {
  try {
    // Loaded here, not at the top: only a deployment that counts site steps
    // opens the queue connection from this module.
    const { redis } = await import("../../lib/queue-connection.js")
    const client = redis.duplicate({ maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: COMMAND_TIMEOUT_MS })
    // A failed command is the counter's business; a connection error is not an unhandled event.
    client.on("error", () => undefined)
    await connectedOrTimedOut(client)
    return client
  } catch {
    shared = undefined
    return null
  }
}

function connectedOrTimedOut(client: { status: string; once(event: "ready", fn: () => void): unknown; off(event: "ready", fn: () => void): unknown }): Promise<void> {
  if (client.status === "ready") return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      client.off("ready", done)
      resolve()
    }
    const timer = setTimeout(done, COMMAND_TIMEOUT_MS)
    timer.unref?.()
    client.once("ready", done)
  })
}
