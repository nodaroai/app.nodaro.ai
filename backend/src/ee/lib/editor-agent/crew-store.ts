/**
 * A session's crew in Redis, beside the session: one value replaced whole on
 * every declaration, kept no longer than the session, read as no crew once the
 * session has ended (even where a process older than crews ended it without
 * removing the value), and deleted by the script that ends the session.
 *
 * A declaration is announced on the session's crew channel (`crewChanges`),
 * never on its commands channel: a process that predates crews listens only to
 * the commands one, and never hears of them. The announcement names nothing:
 * each stream reads the crew again from the store, so of two declarations in
 * quick succession every stream ends on the newer.
 *
 * The per-minute limits of the agent's routes (shows, crew declarations) are
 * counted here too, in the store every process shares.
 */
import { crewFromJson, crewToJson, type CrewEntry } from "./crew.js"
import { EditorAgentStoreError } from "./errors.js"
import { SESSION_ID_PATTERN, type EditorAgentKeys, type PerMinuteName } from "./keys.js"
import { CREW_SET_SCRIPT } from "./scripts.js"
import type { EditorAgentRedis } from "./sessions.js"

export type SetCrewResult =
  /** `receivers`: how many processes hold a stream of the session listening for the change. */
  | { state: "set"; receivers: number }
  | { state: "ended" | "missing" }

export type PerMinuteResult = { ok: true } | { ok: false; retryAfterSeconds: number }

export interface CrewOps {
  /** Replaces the session's crew whole (`[]` clears it) while the session is open, and tells its streams. */
  setCrew(sessionId: string, crew: readonly CrewEntry[]): Promise<SetCrewResult>
  /** The session's crew: `[]` when none is declared, or the session has ended. */
  crewOf(sessionId: string): Promise<CrewEntry[]>
  /** Counts one call of a kind against the session's allowance for this clock minute. */
  countPerMinute(name: PerMinuteName, sessionId: string, limit: number): Promise<PerMinuteResult>
}

async function io<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    throw err instanceof EditorAgentStoreError ? err : new EditorAgentStoreError(err)
  }
}

/** A transaction's replies, or a store error for the first command that failed. */
function repliesOf(results: Array<[Error | null, unknown]> | null): unknown[] {
  if (!results) throw new EditorAgentStoreError(new Error("Redis discarded the transaction"))
  for (const [error] of results) if (error) throw new EditorAgentStoreError(error)
  return results.map(([, reply]) => reply)
}

const OPEN_STATES: ReadonlySet<unknown> = new Set(["waiting", "paired"])

export function crewOps(deps: { client: () => Promise<EditorAgentRedis>; keys: EditorAgentKeys; now: () => number }): CrewOps {
  const { keys, now } = deps
  return {
    async setCrew(sessionId, crew) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { state: "missing" }
      const r = await deps.client()
      const outcome = await io(() => r.eval(CREW_SET_SCRIPT, 2, keys.session(sessionId), keys.crew(sessionId), crew.length > 0 ? crewToJson(crew) : "", String(now())))
      if (outcome === "missing" || outcome === "ended") return { state: outcome }
      if (outcome !== "set") throw new EditorAgentStoreError(new Error("unexpected answer from the crew script"))
      // Best effort: the crew is stored; a stream that misses the change reads it when it attaches again.
      const receivers = await r.publish(keys.crewChanges(sessionId), "changed").catch(() => 0)
      return { state: "set", receivers: Number(receivers) || 0 }
    },

    async crewOf(sessionId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return []
      const r = await deps.client()
      const [state, raw] = repliesOf(await io(() => r.multi().hget(keys.session(sessionId), "state").get(keys.crew(sessionId)).exec()))
      return OPEN_STATES.has(state) ? crewFromJson(typeof raw === "string" ? raw : null) : []
    },

    async countPerMinute(name, sessionId, limit) {
      const r = await deps.client()
      const at = now()
      const minute = Math.floor(at / 60_000)
      const key = keys.perMinute(name, sessionId, minute)
      // The key outlives its minute, so a clock a little off between processes still reads it.
      const [count] = repliesOf(await io(() => r.multi().incr(key).expire(key, 120).exec()))
      if (Number(count) <= limit) return { ok: true }
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(((minute + 1) * 60_000 - at) / 1000)) }
    },
  }
}
