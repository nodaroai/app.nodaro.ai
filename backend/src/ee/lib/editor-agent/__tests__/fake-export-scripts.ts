/**
 * JS twins of the export scripts (`export-scripts.ts`), for the in-memory Redis
 * (`fake-editor-agent-redis.ts`): the same answers and the same writes the Lua
 * makes. A twin runs atomically by construction, so the atomicity the scripts
 * promise is proven only by the same contract on a real Redis
 * (`export-store.redis.test.ts`).
 */
import { ENDED_KEEP_S, EXPORT_WAIT_S, EXPORTS_UNANSWERED_MAX } from "../keys.js"
import {
  EXPORT_ALLOW_SCRIPT,
  EXPORT_END_SCRIPT,
  EXPORT_END_STATES,
  EXPORT_EXPIRE_SCRIPT,
  EXPORT_REPORT_SCRIPT,
  EXPORT_START_SCRIPT,
  EXPORT_SWITCH_OFF_SCRIPT,
  NOT_A_REFUSAL_REASON,
} from "../export-scripts.js"

export interface ExportTwinOps {
  hash(key: string, create: boolean): Map<string, string> | undefined
  pexpire(key: string, ms: number): number
  expire(key: string, seconds: number): number
  /** A string key's value (null: none). */
  get(key: string): string | null
  /** Sets a string key, keeping its expiry. */
  put(key: string, value: string): void
  /** Sets a string key with a lifetime. */
  putFor(key: string, value: string, ms: number): void
}

const ENDS: ReadonlySet<string> = new Set(EXPORT_END_STATES)
const num = (v: string | null | undefined) => Number(v ?? "") || 0
const f = (eid: string, name: string) => `x:${eid}:${name}`
const listOf = (raw: string | undefined) => (raw ?? "").split(",").filter((x) => x !== "")
const RECORD_FIELDS = ["meta", "state", "seq", "created", "updated", "reason", "by", "progress", "result"] as const

/** The twin of `interruptGoingExportsLua`: every export still going ends interrupted; the tab and the allowance are let go. */
export function endExportsTwin(h: Map<string, string>, nowRaw: string, reason = "session_ended"): string[] {
  const going: string[] = []
  for (const eid of listOf(h.get("xorder"))) {
    const st = h.get(f(eid, "state")) ?? ""
    if (st !== "" && !ENDS.has(st)) {
      h.set(f(eid, "state"), "interrupted")
      h.set(f(eid, "reason"), reason)
      h.set(f(eid, "updated"), nowRaw)
      going.push(eid)
    }
  }
  h.delete("active")
  h.delete("allowed")
  return going
}

/** Where each export script takes its `now` (an index into its ARGV). */
const NOW_AT = new Map<string, number>([
  [EXPORT_START_SCRIPT, 1],
  [EXPORT_ALLOW_SCRIPT, 1],
  [EXPORT_REPORT_SCRIPT, 3],
  [EXPORT_END_SCRIPT, 3],
  [EXPORT_EXPIRE_SCRIPT, 0],
  [EXPORT_SWITCH_OFF_SCRIPT, 0],
])

/** The answer of an export script run on the twin, or undefined for a script that is not one of them. */
export function exportScriptTwin(ops: ExportTwinOps, script: string, keys: string[], argv: string[]): unknown {
  const nowAt = NOW_AT.get(script)
  if (nowAt === undefined) return undefined
  const [sessionKey, exportsKey] = keys as [string, string]
  const nowArg = argv[nowAt]!
  const s = ops.hash(sessionKey, false)
  if (!s || !s.get("state")) return ["missing"]
  if (s.get("state") !== "waiting" && s.get("state") !== "paired") return ["ended"]
  const left = num(s.get("expiresAt")) - Number(nowArg)
  if (left <= 0) return ["ended"]
  const keep = left + ENDED_KEEP_S * 1000
  // Read without making the hash: Redis keeps no empty hash, so a refusal that writes nothing leaves no key.
  const h = ops.hash(exportsKey, false) ?? new Map<string, string>()
  const done = <T,>(answer: T): T => {
    if (!ops.hash(exportsKey, false) && h.size > 0) {
      const made = ops.hash(exportsKey, true)!
      for (const [k, v] of h) made.set(k, v)
    }
    ops.pexpire(exportsKey, keep)
    return answer
  }
  const set = (fields: Record<string, string | number>) => {
    for (const [k, v] of Object.entries(fields)) h.set(k, String(v))
  }
  const now = Number(nowArg)
  /** The twin of `expireDue`. */
  const expireDue = (eid: string) => {
    if (eid === "") return
    if ((h.get(f(eid, "state")) ?? "") === "awaiting_person" && num(h.get(f(eid, "created"))) + EXPORT_WAIT_S * 1000 <= now) {
      set({ [f(eid, "state")]: "expired", [f(eid, "reason")]: "not_answered", [f(eid, "updated")]: String(now), unanswered: num(h.get("unanswered")) + 1 })
      if (h.get("active") === eid) h.delete("active")
    }
  }

  if (script === EXPORT_EXPIRE_SCRIPT) {
    expireDue(h.get("active") ?? "")
    return done(["ok"])
  }

  if (script === EXPORT_SWITCH_OFF_SCRIPT) {
    if (!ops.hash(exportsKey, false)) return ["none"]
    return done(["interrupted", endExportsTwin(h, nowArg, "export_off").join(",")])
  }

  if (script === EXPORT_START_SCRIPT) {
    const [eid, at, meta, perHour, countTtl, keptRaw] = argv as [string, string, string, string, string, string]
    const runsKey = keys[2]!
    const budgetKey = keys[3]!
    if (h.get("declined") === "1") return ["exports_declined"]
    expireDue(h.get("active") ?? "")
    if (num(h.get("unanswered")) >= EXPORTS_UNANSWERED_MAX) return ["exports_unanswered"]
    const active = h.get("active") ?? ""
    if (active !== "") {
      const st = h.get(f(active, "state")) ?? ""
      if (st !== "" && !ENDS.has(st)) return ["export_busy", active]
    }
    const run = ops.hash(runsKey, false)?.get("active") ?? ""
    if (run !== "") return ["run_busy", run]
    const used = num(ops.get(budgetKey)) + 1
    ops.put(budgetKey, String(used))
    if (used === 1) ops.expire(budgetKey, Number(countTtl))
    if (used > Number(perHour)) {
      ops.put(budgetKey, String(used - 1))
      return ["exports_rate_limited"]
    }
    const state = h.get("allowed") === "1" ? "starting" : "awaiting_person"
    set({ [f(eid, "meta")]: meta, [f(eid, "state")]: state, [f(eid, "seq")]: "0", [f(eid, "created")]: at, [f(eid, "updated")]: at, active: eid, newest: eid })
    const ids = [...listOf(h.get("xorder")), eid]
    let over = ids.length - Number(keptRaw)
    const kept: string[] = []
    for (const id of ids) {
      const st = h.get(f(id, "state")) ?? ""
      if (over > 0 && id !== eid && ENDS.has(st)) {
        for (const field of RECORD_FIELDS) h.delete(f(id, field))
        over -= 1
      } else kept.push(id)
    }
    set({ xorder: kept.join(",") })
    return done([state])
  }

  if (script === EXPORT_ALLOW_SCRIPT) {
    const [eid, at] = argv as [string, string]
    expireDue(eid)
    const st = h.get(f(eid, "state")) ?? ""
    if (st === "") return ["export_not_found"]
    if (st !== "awaiting_person") return ["not_waiting", st]
    set({ allowed: "1", [f(eid, "state")]: "starting", [f(eid, "updated")]: at })
    return done(["starting"])
  }

  if (script === EXPORT_REPORT_SCRIPT) {
    const [eid, seq, next, at, progress, reason, by, result, claimMs] = argv as [string, string, string, string, string, string, string, string, string]
    expireDue(eid)
    const st = h.get(f(eid, "state")) ?? ""
    if (st === "") return ["export_not_found"]
    if (ENDS.has(st)) return ["export_ended", st]
    if (st === "awaiting_person" && next !== "declined" && next !== "cancelled" && next !== "failed") return ["not_allowed"]
    const kept = num(h.get(f(eid, "seq")))
    if (Number(seq) <= kept) return ["stale", String(kept)]
    const claimKey = keys[2]
    if (claimKey) {
      const claimed = ops.get(claimKey)
      if (claimed !== null && claimed !== eid) return ["asset_claimed"]
      ops.putFor(claimKey, eid, Number(claimMs))
    }
    if (next === "declined" && reason !== NOT_A_REFUSAL_REASON) set({ declined: "1" })
    if (next === "cancelled" && by === "agent" && st === "awaiting_person") set({ unanswered: num(h.get("unanswered")) + 1 })
    set({ [f(eid, "state")]: next, [f(eid, "seq")]: seq, [f(eid, "updated")]: at, [f(eid, "progress")]: progress, [f(eid, "reason")]: reason, [f(eid, "by")]: by })
    if (result !== "") set({ [f(eid, "result")]: result })
    if (ENDS.has(next) && h.get("active") === eid) h.delete("active")
    return done(["kept"])
  }

  // EXPORT_END_SCRIPT
  const [eid, state, reason, at, refund] = argv as [string, string, string, string, string]
  expireDue(eid)
  const st = h.get(f(eid, "state")) ?? ""
  if (st === "") return ["export_not_found"]
  if (ENDS.has(st)) return ["kept", st]
  set({ [f(eid, "state")]: state, [f(eid, "reason")]: reason, [f(eid, "updated")]: at })
  if (h.get("active") === eid) h.delete("active")
  const budgetKey = keys[2]!
  if (refund === "1" && num(ops.get(budgetKey)) > 0) ops.put(budgetKey, String(num(ops.get(budgetKey)) - 1))
  return done(["done"])
}
