import { randomBytes } from "node:crypto"
import { redis } from "../../lib/queue.js"

/**
 * Per-connection publish serialization: at most ONE in-flight publish per
 * `connection_id`, across ALL worker instances. This solves two problems at
 * once — per-account platform rate limits, and the token-refresh race (two
 * concurrent publishes both refreshing a rotating refresh token invalidate
 * each other and kill the connection).
 *
 * Redis SET NX PX lock with an owner token; release only deletes the lock if
 * we still own it (Lua compare-and-delete), so an expired-and-reacquired lock
 * is never released by the previous holder.
 */

const LOCK_TTL_MS = 10 * 60 * 1000
/** A publish can outlast the lock (a video of several GB), so it is renewed while the publish runs. */
const RENEW_EVERY_MS = 3 * 60 * 1000

const key = (connectionId: string) => `social:lock:conn:${connectionId}`

const RELEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`

const RENEW_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
end
return 0
`

export async function acquireConnectionLock(connectionId: string): Promise<string | null> {
  const token = randomBytes(16).toString("hex")
  const ok = await redis.set(key(connectionId), token, "PX", LOCK_TTL_MS, "NX")
  return ok === "OK" ? token : null
}

/** Keep the lock while a publish runs. Returns the function that stops renewing it. */
export function keepConnectionLock(connectionId: string, token: string): () => void {
  const timer = setInterval(() => {
    // A missed renewal is made up by the next one: the lock outlives three.
    redis.eval(RENEW_LUA, 1, key(connectionId), token, LOCK_TTL_MS).catch(() => {})
  }, RENEW_EVERY_MS)
  timer.unref()
  return () => clearInterval(timer)
}

export async function releaseConnectionLock(connectionId: string, token: string): Promise<void> {
  try {
    await redis.eval(RELEASE_LUA, 1, key(connectionId), token)
  } catch {
    // Lock will expire via TTL; never fail a publish over a release hiccup.
  }
}
