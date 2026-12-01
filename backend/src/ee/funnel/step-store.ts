import { createHash } from "node:crypto"

/**
 * The site steps' once-a-day counting, in Redis only (the site-step counts
 * table keeps the counts; nobody is in them).
 *
 * A visitor is a day key: an HMAC of their address and User-Agent under a
 * random salt made for that day. The salt lives in Redis for 48 hours and in
 * nothing else, so once it is gone no key can be made again or traced back.
 * Each key is counted once a day per row (`firstTodayFor`), and the day's steps
 * of a visitor who is not signed in are noted under the key (`noteForJoin`) so
 * a sign-up the same day can be counted with them (`joinNoteOf`). Every key
 * written here expires after TTL_SECONDS.
 */
export const TTL_SECONDS = 172_800

/**
 * The commands the store sends; ioredis' client is one, and a test's fake another.
 * SET always carries "EX <seconds>", so every key expires: with NX only its first
 * writer wins; with XX (the network cap's verdict) it only ever overwrites a key
 * that is still there.
 */
export interface StepRedis {
  set(key: string, value: string, ex: "EX", seconds: number, nx: "NX"): Promise<string | null>
  set(key: string, value: string, ex: "EX", seconds: number, xx: "XX"): Promise<string | null>
  get(key: string): Promise<string | null>
  hgetall(key: string): Promise<Record<string, string>>
  /** Only ever a key this process just set and must hand back (the join's claim, when nothing was counted). */
  del(key: string): Promise<number>
  /** A hash is only ever written inside a transaction with its expiry, so none is left without one. */
  multi(): StepMulti
}

/** The commands a transaction queues; `exec` runs them all or none. */
export interface StepMulti {
  hset(key: string, fields: Record<string, string>): StepMulti
  /** A counter is only ever increased inside a transaction with its expiry, as a hash is written. */
  incr(key: string): StepMulti
  expire(key: string, seconds: number): StepMulti
  exec(): Promise<Array<[Error | null, unknown]> | null>
}

/** One counts row: `site` and `reason` may be `*`, the row over every site or every reason. */
export interface StepDims {
  env: string
  day: string
  site: string
  audience: "out" | "in"
  mark: string
  service: string
  reason: string
}

export interface JoinNote {
  visited: boolean
  signin: string | null
  blocked: string | null
}

const NO_NOTE: JoinNote = { visited: false, signin: null, blocked: null }

/**
 * True when this key is new on this row today, so the row gets one more; false
 * when it was counted already, and false when Redis fails (nothing is counted).
 * A failure is handed to `onFail` (when given) so the caller can say so; the
 * error itself never leaves here, since a Redis error can carry the key.
 */
export async function firstTodayFor(client: StepRedis, dims: StepDims, key: string, onFail?: () => void): Promise<boolean> {
  const row = createHash("sha1").update([dims.site, dims.audience, dims.mark, dims.service, dims.reason].join("|")).digest("hex")
  try {
    const set = await client.set(`step:${dims.env}:${dims.day}:s:${row}:${key}`, "1", "EX", TTL_SECONDS, "NX")
    return set === "OK"
  } catch {
    onFail?.()
    return false
  }
}

/**
 * The rows one step is counted on: its own, every reason (when it has one) and
 * every site with every reason. Each is counted once a day per key on its own.
 */
export function rowsFor(dims: StepDims): StepDims[] {
  return [dims, ...(dims.reason !== "" ? [{ ...dims, reason: "*" }] : []), { ...dims, site: "*", reason: "*" }]
}

const noteKey = (env: string, day: string, key: string) => `step:${env}:${day}:k:${key}`

/**
 * Notes a step of a visitor who is not signed in under their day key, for a
 * sign-up the same day: that they visited, the reason a sign-in was offered and
 * the service a run was blocked on. Says nothing when Redis fails.
 */
export async function noteForJoin(
  client: StepRedis,
  env: string,
  day: string,
  key: string,
  mark: string,
  service: string,
  reason: string,
): Promise<void> {
  const note = noteKey(env, day, key)
  const fields: Record<string, string> = { visit: "1" }
  if (mark === "signin_shown" && reason) fields.signin = reason
  if (mark === "generate_blocked" && service) fields.blocked = service
  try {
    // One transaction: the fields and the expiry land together or not at all,
    // so a failure between them can never leave a visitor's hash for good.
    await client.multi().hset(note, fields).expire(note, TTL_SECONDS).exec()
  } catch {
    // A note that cannot be written only leaves the sign-up uncounted with it.
  }
}

/** What was noted under a day key; nothing noted, or a Redis that fails, reads as no visit. */
export async function joinNoteOf(client: StepRedis, env: string, day: string, key: string): Promise<JoinNote> {
  try {
    const note = (await client.hgetall(noteKey(env, day, key))) ?? {}
    return { visited: note.visit === "1", signin: note.signin || null, blocked: note.blocked || null }
  } catch {
    return NO_NOTE
  }
}
