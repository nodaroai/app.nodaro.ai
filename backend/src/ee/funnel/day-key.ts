import { createHmac, randomBytes } from "node:crypto"
import { TTL_SECONDS, type StepRedis } from "./step-store.js"

/**
 * The visitor's key for the day: the first 32 hex characters of
 * HMAC-SHA256(day salt, address + "\n" + userAgent). The first request of the
 * day makes the salt (`SET … NX`, so concurrent ones agree); every request
 * reads it back. Rejects when Redis fails: the caller then counts nothing.
 *
 * A salt lost mid-day (Redis restarted, or the key evicted) is replaced by a
 * new one, so that day's visitors get new keys: each is counted once more on
 * every row it reaches again, and the join notes made under the old keys are
 * not found. The error is bounded to that day, and it is by design: there is
 * no permanent secret that could link a key back to a visitor.
 */
export async function dayKeyOf(client: StepRedis, env: string, day: string, address: string, userAgent: string): Promise<string> {
  return underSalt(await daySaltOf(client, env, day), `${address}\n${userAgent}`)
}

/** The day's salt, made by the first request of the day. Rejects when Redis fails. */
export async function daySaltOf(client: StepRedis, env: string, day: string): Promise<string> {
  const saltKey = `step:${env}:salt:${day}`
  await client.set(saltKey, randomBytes(32).toString("base64"), "EX", TTL_SECONDS, "NX")
  const salt = await client.get(saltKey)
  if (!salt) throw new Error("the day salt could not be read back")
  return salt
}

/**
 * The first 32 hex characters of HMAC-SHA256(salt, text): a day key of a
 * visitor (`address + "\n" + userAgent`) or of a network (its network key).
 * Gone with the salt, so a network's key cannot be linked from one day to the next.
 */
export function underSalt(salt: string, text: string): string {
  return createHmac("sha256", salt).update(text).digest("hex").slice(0, 32)
}
