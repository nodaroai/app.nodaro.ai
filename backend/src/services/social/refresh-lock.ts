import { randomBytes } from "node:crypto"
import { redis } from "../../lib/queue.js"

/**
 * One token refresh per connection at a time. TikTok replaces the refresh
 * token on every use, so two refreshes at once leave one of them with a dead
 * token. Its own short lock, not the publish lock: opening a node's settings
 * must not wait for a post that takes minutes.
 */
const TTL_MS = 60_000
const WAIT_MS = 15_000
const STEP_MS = 250

const RELEASE_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`

/**
 * Run `refresh` under the connection's lock. If the lock stays busy or Redis is
 * down, run it anyway: the caller re-reads the row, so the worst case is the
 * race this lock exists to make rare.
 */
export async function withRefreshLock<T>(connectionId: string, refresh: () => Promise<T>): Promise<T> {
  const key = `social:lock:refresh:${connectionId}`
  const token = randomBytes(16).toString("hex")
  const giveUpAt = Date.now() + WAIT_MS
  let held = false
  try {
    while (!held && Date.now() < giveUpAt) {
      held = (await redis.set(key, token, "PX", TTL_MS, "NX")) === "OK"
      if (!held) await new Promise((resolve) => setTimeout(resolve, STEP_MS))
    }
  } catch (err) {
    console.error("[social] refresh lock unavailable:", err instanceof Error ? err.message : err)
  }
  try {
    return await refresh()
  } finally {
    if (held) await redis.eval(RELEASE_LUA, 1, key, token).catch(() => undefined) // else it expires
  }
}
