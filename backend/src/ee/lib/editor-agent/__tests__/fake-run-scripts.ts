/**
 * JS twins of the run scripts (`run-scripts.ts`), for the in-memory Redis
 * (`fake-editor-agent-redis.ts`): the same answers and the same writes the Lua
 * makes. A twin runs atomically by construction, so the atomicity the scripts
 * promise is proven only by the same contract on a real Redis
 * (`run-store.redis.test.ts`).
 */
import { ENDED_KEEP_S, EXPORT_WAIT_S } from "../keys.js"
import { EXPORT_END_STATES } from "../export-scripts.js"
import {
  PERSON_RUN_SCRIPT,
  RUN_ABORT_SCRIPT,
  RUN_ALLOW_SCRIPT,
  RUN_ANSWER_SCRIPT,
  RUN_END_STATES,
  RUN_INTERRUPT_SCRIPT,
  RUN_LOWER_SCRIPT,
  RUN_QUOTE_SCRIPT,
  RUN_REPORT_SCRIPT,
  RUN_SETTLE_SCRIPT,
  RUN_START_SCRIPT,
  RUN_STOP_WAITING_SCRIPT,
  RUN_SWITCH_OFF_SCRIPT,
  RUN_UNANSWER_SCRIPT,
} from "../run-scripts.js"

export interface TwinOps {
  hash(key: string, create: boolean): Map<string, string> | undefined
  pexpire(key: string, ms: number): number
}

const ENDS: ReadonlySet<string> = new Set(RUN_END_STATES)
const EXPORT_ENDS: ReadonlySet<string> = new Set(EXPORT_END_STATES)
const num = (v: string | undefined) => Number(v ?? "") || 0
const f = (rid: string, name: string) => `r:${rid}:${name}`
const listOf = (raw: string | undefined) => (raw ?? "").split(",").filter((x) => x !== "")
const without = (raw: string | undefined, id: string) => listOf(raw).filter((x) => x !== id).join(",")

/** Where each run script takes its `now` (an index into its ARGV). */
const NOW_AT = new Map<string, number>([
  [RUN_QUOTE_SCRIPT, 2],
  [RUN_START_SCRIPT, 2],
  [RUN_ABORT_SCRIPT, 2],
  [RUN_ALLOW_SCRIPT, 2],
  [RUN_LOWER_SCRIPT, 1],
  [RUN_ANSWER_SCRIPT, 2],
  [RUN_REPORT_SCRIPT, 4],
  [RUN_UNANSWER_SCRIPT, 3],
  [RUN_INTERRUPT_SCRIPT, 1],
  [PERSON_RUN_SCRIPT, 1],
  [RUN_STOP_WAITING_SCRIPT, 1],
  [RUN_SWITCH_OFF_SCRIPT, 0],
  [RUN_SETTLE_SCRIPT, 3],
])

/** The twin of `interruptGoingLua`: every run of `h` still going ends interrupted with `reason`; the tab is let go. Answers the ids it ended. */
export function interruptGoingTwin(h: Map<string, string>, reason: string, nowRaw: string): string[] {
  const going: string[] = []
  for (const rid of listOf(h.get("rorder"))) {
    const st = h.get(f(rid, "state")) ?? ""
    if (st !== "" && !ENDS.has(st)) {
      h.set(f(rid, "state"), "interrupted")
      h.set(f(rid, "reason"), reason)
      h.set(f(rid, "updated"), nowRaw)
      going.push(rid)
    }
  }
  h.delete("active")
  return going
}

/** The twin of the runs part of `END_SCRIPT`: going runs interrupted, everything spendable deleted. */
export function endRunsTwin(h: Map<string, string>, nowRaw: string): void {
  interruptGoingTwin(h, "session_ended", nowRaw)
  for (const field of [...h.keys()]) {
    if (field.startsWith("q:") || ["limit", "qorder", "personRun", "personRunAt"].includes(field)) h.delete(field)
  }
}

/** The answer of a run script run on the twin, or undefined for a script that is not one of them. */
export function runScriptTwin(ops: TwinOps, script: string, keys: string[], argv: string[]): unknown {
  const nowAt = NOW_AT.get(script)
  if (nowAt === undefined) return undefined
  const [sessionKey, runsKey] = keys as [string, string]
  const nowArg = argv[nowAt]!
  const s = ops.hash(sessionKey, false)
  if (!s || !s.get("state")) return ["missing"]
  if (s.get("state") !== "waiting" && s.get("state") !== "paired") return ["ended"]
  const now = Number(nowArg)
  const left = num(s.get("expiresAt")) - now
  if (left <= 0) return ["ended"]
  const keep = left + ENDED_KEEP_S * 1000
  // Read without making the hash: Redis keeps no empty hash, so a refusal that writes nothing leaves no key.
  const h = ops.hash(runsKey, false) ?? new Map<string, string>()
  const done = <T,>(answer: T): T => {
    const stored = ops.hash(runsKey, false)
    if (!stored && h.size > 0) {
      const made = ops.hash(runsKey, true)!
      for (const [k, v] of h) made.set(k, v)
    }
    ops.pexpire(runsKey, keep)
    return answer
  }
  const get = (field: string) => h.get(field)
  const set = (fields: Record<string, string | number>) => {
    for (const [k, v] of Object.entries(fields)) h.set(k, String(v))
  }

  if (script === RUN_SETTLE_SCRIPT) {
    const [rid, chargedRaw, versionRaw] = argv as [string, string, string]
    const st = get(f(rid, "state")) ?? ""
    if (st === "") return ["run_not_found"]
    if (!ENDS.has(st)) return ["not_ended"]
    const prior = get(f(rid, "settled"))
    if (prior !== undefined) return ["settled", prior]
    const claims = keys[2] ? ops.hash(keys[2], false) : undefined
    const mirror = get(f(rid, "cv"))
    const version = claims?.get(`${rid}:v`)
    if (mirror !== undefined && version !== mirror) return ["claims_lost"]
    if ((version ?? "0") !== versionRaw) return ["moved"]
    const charged = Number(chargedRaw)
    if (!Number.isInteger(charged) || charged < 0) return ["moved"]
    const reserved = num(get(f(rid, "reserved")))
    if (charged >= reserved) {
      set({ [f(rid, "settled")]: reserved, [f(rid, "charged")]: charged })
      return done(["kept", String(reserved), String(charged)])
    }
    const back = reserved - charged
    set({ spent: Math.max(0, num(get("spent")) - back), [f(rid, "reserved")]: charged, [f(rid, "settled")]: charged, [f(rid, "charged")]: charged })
    return done(["given_back", String(back)])
  }

  if (script === RUN_QUOTE_SCRIPT) {
    const [qid, quote, , maxRaw] = argv as [string, string, string, string]
    h.set(`q:${qid}`, quote)
    const ids = [...listOf(without(get("qorder"), qid)), qid]
    while (ids.length > Number(maxRaw)) h.delete(`q:${ids.shift()}`)
    h.set("qorder", ids.join(","))
    return done(["set"])
  }

  if (script === RUN_START_SCRIPT) {
    const [qid, planHash, nowRaw, rid, meta, keptRaw] = argv as [string, string, string, string, string, string]
    const raw = get(`q:${qid}`)
    if (raw === undefined) return ["quote_expired"]
    type StoredQuote = { expiresAt?: unknown; planHash?: unknown; total?: unknown }
    const parsed = (() => {
      try {
        return JSON.parse(raw) as unknown
      } catch {
        return null
      }
    })()
    const q = parsed && typeof parsed === "object" ? (parsed as StoredQuote) : null
    if (!q || (Number(q.expiresAt) || 0) <= now) {
      h.delete(`q:${qid}`)
      h.set("qorder", without(get("qorder"), qid))
      return ["quote_expired"]
    }
    if (q.planHash !== planHash) return ["quote_mismatch"]
    const active = get("active") ?? ""
    if (active !== "") {
      const st = get(f(active, "state")) ?? ""
      if (st !== "" && !ENDS.has(st)) return ["run_busy", active]
    }
    // The twin of `exportHoldingLua`: an export an agent started still holds the tab.
    const exports = keys[2] ? ops.hash(keys[2], false) : undefined
    const x = exports?.get("active") ?? ""
    if (exports && x !== "") {
      const xs = exports.get(`x:${x}:state`) ?? ""
      const due = xs === "awaiting_person" && num(exports.get(`x:${x}:created`)) + EXPORT_WAIT_S * 1000 <= now
      if (xs !== "" && !EXPORT_ENDS.has(xs) && !due) return ["export_busy", x]
    }
    const total = Number(q.total)
    if (!Number.isFinite(total) || total < 0) return ["quote_expired"]
    h.delete(`q:${qid}`)
    h.set("qorder", without(get("qorder"), qid))
    const limitRaw = get("limit")
    const limit = limitRaw !== undefined && limitRaw !== "" && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null
    let spent = num(get("spent"))
    const leftCredits = (limit ?? 0) - spent
    let state = "awaiting_person"
    let reserved = 0
    if (total === 0 || total <= leftCredits) {
      state = "starting"
      reserved = total
      spent += total
      set({ spent })
    }
    set({
      [f(rid, "meta")]: meta,
      [f(rid, "state")]: state,
      [f(rid, "total")]: total,
      [f(rid, "reserved")]: reserved,
      [f(rid, "seq")]: 0,
      [f(rid, "updated")]: nowRaw,
      [f(rid, "created")]: nowRaw,
      active: rid,
      newest: rid,
    })
    const runs = [...listOf(get("rorder")), rid]
    let i = 0
    while (runs.length > Number(keptRaw) && i < runs.length) {
      const old = runs[i]!
      const st = get(f(old, "state")) ?? ""
      if (old !== rid && (st === "" || ENDS.has(st))) {
        const held = num(get(f(old, "reserved")))
        if (held > 0) set({ pruned: num(get("pruned")) + held })
        for (const name of ["meta", "state", "total", "reserved", "seq", "updated", "created", "reason", "qid", "qextra", "answered", "adebit", "panel", "jobs", "settled", "charged", "cv"]) h.delete(f(old, name))
        runs.splice(i, 1)
      } else i += 1
    }
    h.set("rorder", runs.join(","))
    return done([state, String((limit ?? 0) - spent), limit !== null ? "1" : "0", String(limit ?? 0), String(spent)])
  }

  if (script === RUN_ABORT_SCRIPT) {
    const [rid, reason, nowRaw, qid, quote, keptRaw] = argv as [string, string, string, string, string, string]
    const st = get(f(rid, "state")) ?? ""
    if (st !== "starting" && st !== "awaiting_person") return ["kept", st]
    const claimed = h.has(f(rid, "cv"))
    let reserved = num(get(f(rid, "reserved")))
    if (reserved > 0 && !claimed) set({ spent: Math.max(0, num(get("spent")) - reserved) })
    if (!claimed) {
      h.delete(f(rid, "adebit"))
      reserved = 0
    }
    set({ [f(rid, "state")]: "failed", [f(rid, "reason")]: reason, [f(rid, "reserved")]: reserved, [f(rid, "updated")]: nowRaw })
    if ((get("active") ?? "") === rid) h.delete("active")
    if (qid !== "" && !h.has(`q:${qid}`)) {
      h.set(`q:${qid}`, quote)
      const ids = [...listOf(without(get("qorder"), qid)), qid]
      while (ids.length > Number(keptRaw)) h.delete(`q:${ids.shift()}`)
      h.set("qorder", ids.join(","))
    }
    return done(["aborted"])
  }

  if (script === RUN_ALLOW_SCRIPT) {
    const [limitRaw, rid, nowRaw] = argv as [string, string, string]
    const limit = Number(limitRaw)
    let spent = num(get("spent"))
    if (rid !== "") {
      const st = get(f(rid, "state")) ?? ""
      if (st !== "awaiting_person") return ["not_awaiting", st]
      const total = num(get(f(rid, "total")))
      if (total > 0 && total > limit - spent) return ["limit_below_run", String(total)]
      spent += total
      set({ limit, spent, [f(rid, "state")]: "starting", [f(rid, "reserved")]: total, [f(rid, "updated")]: nowRaw })
      return done(["starting", String(limit - spent)])
    }
    set({ limit })
    return done(["set", String(limit - spent)])
  }

  if (script === RUN_LOWER_SCRIPT) {
    const [lowerRaw] = argv as [string]
    const limitRaw = get("limit")
    const limit = limitRaw !== undefined && limitRaw !== "" && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null
    const spent = String(num(get("spent")))
    if (lowerRaw === "") {
      if (limit === null) return ["cleared", "", spent]
      h.delete("limit")
      return done(["cleared", "", spent])
    }
    const lower = Number(lowerRaw)
    if (limit === null || !Number.isFinite(lower) || lower > limit) return ["not_lower", limit === null ? "" : String(limit), spent]
    set({ limit: lower })
    return done(["lowered", String(lower), spent])
  }

  if (script === RUN_REPORT_SCRIPT) {
    const [rid, seqRaw, to, panel, nowRaw, qid, qextra, answeredQid, answeredBy] = argv as string[] as [
      string, string, string, string, string, string, string, string, string,
    ]
    const st = get(f(rid, "state")) ?? ""
    if (st === "") return ["run_not_found"]
    const seq = Number(seqRaw)
    if (seq <= num(get(f(rid, "seq")))) return ["stale"]
    if (ENDS.has(st) && to !== st) return ["run_ended", st]
    if (st === "awaiting_person" && to !== "declined" && to !== "interrupted") return ["not_started"]
    if (to === "declined" && st === "starting" && !h.has(f(rid, "cv"))) {
      const reserved = num(get(f(rid, "reserved")))
      if (reserved > 0) set({ spent: Math.max(0, num(get("spent")) - reserved), [f(rid, "reserved")]: 0 })
      h.delete(f(rid, "adebit"))
    }
    if (ENDS.has(to) && (get("active") ?? "") === rid) h.delete("active")
    if (qid !== "") set({ [f(rid, "qid")]: qid, [f(rid, "qextra")]: qextra })
    if (answeredQid !== "") {
      const answered = get(f(rid, "answered")) ?? ""
      if (!answered.startsWith(`${answeredQid}|`)) set({ [f(rid, "answered")]: `${answeredQid}|${answeredBy}` })
    }
    set({ [f(rid, "state")]: to, [f(rid, "seq")]: seq, [f(rid, "panel")]: panel, [f(rid, "updated")]: nowRaw })
    return done(["kept"])
  }

  if (script === RUN_ANSWER_SCRIPT) {
    const [rid, yes, nowRaw] = argv as [string, string, string]
    const st = get(f(rid, "state")) ?? ""
    if (st === "") return ["run_not_found"]
    const qid = get(f(rid, "qid")) ?? ""
    if (st !== "awaiting_answer" || qid === "") return ["no_question"]
    const answered = get(f(rid, "answered")) ?? ""
    if (answered.startsWith(`${qid}|`)) return ["already_answered", answered.slice(qid.length + 1)]
    let extra = 0
    if (yes === "1") {
      extra = num(get(f(rid, "qextra")))
      if (extra > 0) {
        const limitRaw = get("limit")
        const limit = limitRaw !== undefined && limitRaw !== "" && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null
        const spent = num(get("spent"))
        if (limit === null || extra > limit - spent) return ["needs_person"]
        set({ spent: spent + extra, [f(rid, "reserved")]: num(get(f(rid, "reserved"))) + extra, [f(rid, "adebit")]: `${qid}|${extra}` })
      }
    }
    set({ [f(rid, "answered")]: `${qid}|agent`, [f(rid, "updated")]: nowRaw })
    return done(["answered", qid, String(extra)])
  }

  if (script === RUN_UNANSWER_SCRIPT) {
    const [rid, qid, by] = argv as [string, string, string]
    if ((get(f(rid, "answered")) ?? "") !== `${qid}|agent`) return ["kept"]
    if (get(f(rid, "settled")) !== undefined) return ["kept"]
    let back = 0
    const debit = get(f(rid, "adebit")) ?? ""
    if (debit.startsWith(`${qid}|`)) {
      const reserved = num(get(f(rid, "reserved")))
      back = Math.min(num(debit.slice(qid.length + 1)), reserved)
      if (back > 0) set({ spent: Math.max(0, num(get("spent")) - back), [f(rid, "reserved")]: reserved - back })
    }
    h.delete(f(rid, "adebit"))
    if (by !== "") set({ [f(rid, "answered")]: `${qid}|${by}` })
    else h.delete(f(rid, "answered"))
    return done(["undone", String(back)])
  }

  if (script === RUN_INTERRUPT_SCRIPT) {
    const [rid, nowRaw] = argv as [string, string]
    const st = get(f(rid, "state")) ?? ""
    if (st === "") return ["run_not_found"]
    if (ENDS.has(st)) return ["kept", st]
    set({ [f(rid, "state")]: "interrupted", [f(rid, "updated")]: nowRaw })
    if ((get("active") ?? "") === rid) h.delete("active")
    return done(["interrupted"])
  }

  if (script === RUN_STOP_WAITING_SCRIPT) {
    const [rid, nowRaw] = argv as [string, string]
    const st = get(f(rid, "state")) ?? ""
    if (st === "") return ["run_not_found"]
    if (st !== "awaiting_person") return ["kept", st]
    const reserved = num(get(f(rid, "reserved")))
    if (reserved > 0) set({ spent: Math.max(0, num(get("spent")) - reserved) })
    h.delete(f(rid, "adebit"))
    set({ [f(rid, "state")]: "stopped", [f(rid, "reserved")]: 0, [f(rid, "updated")]: nowRaw })
    if ((get("active") ?? "") === rid) h.delete("active")
    return done(["stopped"])
  }

  if (script === RUN_SWITCH_OFF_SCRIPT) {
    if (!h.has("newest")) return ["none"]
    const going = interruptGoingTwin(h, "runs_off", argv[0]!)
    if (going.length === 0) return ["idle"]
    return done(["interrupted", going.join(",")])
  }

  // PERSON_RUN_SCRIPT
  set({ personRun: argv[0]!, personRunAt: argv[1]! })
  return done(["set"])
}
