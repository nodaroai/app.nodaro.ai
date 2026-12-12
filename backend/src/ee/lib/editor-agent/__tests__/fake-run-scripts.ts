/**
 * JS twins of the run scripts (`run-scripts.ts`), for the in-memory Redis
 * (`fake-editor-agent-redis.ts`): the same answers and the same writes the Lua
 * makes. A twin runs atomically by construction, so the atomicity the scripts
 * promise is proven only by the same contract on a real Redis
 * (`run-store.redis.test.ts`).
 */
import {
  PERSON_RUN_SCRIPT,
  RUN_ABORT_SCRIPT,
  RUN_ALLOW_SCRIPT,
  RUN_ANSWER_SCRIPT,
  RUN_END_STATES,
  RUN_INTERRUPT_SCRIPT,
  RUN_QUOTE_SCRIPT,
  RUN_REPORT_SCRIPT,
  RUN_START_SCRIPT,
  RUN_UNANSWER_SCRIPT,
} from "../run-scripts.js"

export interface TwinOps {
  hash(key: string, create: boolean): Map<string, string> | undefined
  pexpire(key: string, ms: number): number
}

const ENDS: ReadonlySet<string> = new Set(RUN_END_STATES)
const num = (v: string | undefined) => Number(v ?? "") || 0
const f = (rid: string, name: string) => `r:${rid}:${name}`
const listOf = (raw: string | undefined) => (raw ?? "").split(",").filter((x) => x !== "")
const without = (raw: string | undefined, id: string) => listOf(raw).filter((x) => x !== id).join(",")

/** The answer of a run script run on the twin, or undefined for a script that is not one of them. */
export function runScriptTwin(ops: TwinOps, script: string, keys: string[], argv: string[]): unknown {
  const SCRIPTS = [RUN_QUOTE_SCRIPT, RUN_START_SCRIPT, RUN_ABORT_SCRIPT, RUN_ALLOW_SCRIPT, RUN_REPORT_SCRIPT, RUN_ANSWER_SCRIPT, RUN_UNANSWER_SCRIPT, RUN_INTERRUPT_SCRIPT, PERSON_RUN_SCRIPT]
  if (!SCRIPTS.includes(script)) return undefined
  const [sessionKey, runsKey] = keys as [string, string]
  const nowArg =
    script === RUN_QUOTE_SCRIPT || script === RUN_START_SCRIPT || script === RUN_ABORT_SCRIPT || script === RUN_ALLOW_SCRIPT || script === RUN_ANSWER_SCRIPT
      ? argv[2]!
      : script === RUN_REPORT_SCRIPT
        ? argv[4]!
        : script === RUN_UNANSWER_SCRIPT
          ? argv[3]!
          : argv[1]!
  const s = ops.hash(sessionKey, false)
  if (!s || !s.get("state")) return ["missing"]
  if (s.get("state") !== "waiting" && s.get("state") !== "paired") return ["ended"]
  const now = Number(nowArg)
  const left = num(s.get("expiresAt")) - now
  if (left <= 0) return ["ended"]
  // Read without making the hash: Redis keeps no empty hash, so a refusal that writes nothing leaves no key.
  const h = ops.hash(runsKey, false) ?? new Map<string, string>()
  const done = <T,>(answer: T): T => {
    const stored = ops.hash(runsKey, false)
    if (!stored && h.size > 0) {
      const made = ops.hash(runsKey, true)!
      for (const [k, v] of h) made.set(k, v)
    }
    ops.pexpire(runsKey, left)
    return answer
  }
  const get = (field: string) => h.get(field)
  const set = (fields: Record<string, string | number>) => {
    for (const [k, v] of Object.entries(fields)) h.set(k, String(v))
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
        for (const name of ["meta", "state", "total", "reserved", "seq", "updated", "created", "reason", "qid", "qextra", "answered", "adebit", "panel", "jobs"]) h.delete(f(old, name))
        runs.splice(i, 1)
      } else i += 1
    }
    h.set("rorder", runs.join(","))
    return done([state, String((limit ?? 0) - spent), limit !== null ? "1" : "0"])
  }

  if (script === RUN_ABORT_SCRIPT) {
    const [rid, reason, nowRaw, qid, quote] = argv as [string, string, string, string, string]
    const st = get(f(rid, "state")) ?? ""
    if (st !== "starting" && st !== "awaiting_person") return ["kept", st]
    const reserved = num(get(f(rid, "reserved")))
    if (reserved > 0) set({ spent: Math.max(0, num(get("spent")) - reserved) })
    h.delete(f(rid, "adebit"))
    set({ [f(rid, "state")]: "failed", [f(rid, "reason")]: reason, [f(rid, "reserved")]: 0, [f(rid, "updated")]: nowRaw })
    if ((get("active") ?? "") === rid) h.delete("active")
    if (qid !== "" && !h.has(`q:${qid}`)) set({ [`q:${qid}`]: quote, qorder: `${without(get("qorder"), qid)},${qid}` })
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

  if (script === RUN_REPORT_SCRIPT) {
    const [rid, seqRaw, to, panel, nowRaw, qid, qextra, answeredQid, answeredBy, jobsRaw] = argv as string[] as [
      string, string, string, string, string, string, string, string, string, string,
    ]
    const st = get(f(rid, "state")) ?? ""
    if (st === "") return ["run_not_found"]
    const seq = Number(seqRaw)
    if (seq <= num(get(f(rid, "seq")))) return ["stale"]
    if (ENDS.has(st) && to !== st) return ["run_ended", st]
    if (st === "awaiting_person" && to !== "declined" && to !== "interrupted") return ["not_started"]
    if (Number(jobsRaw) > 0) set({ [f(rid, "jobs")]: "1" })
    if (to === "declined" && Number(jobsRaw) === 0 && !h.has(f(rid, "jobs"))) {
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

  // PERSON_RUN_SCRIPT
  set({ personRun: argv[0]!, personRunAt: argv[1]! })
  return done(["set"])
}
