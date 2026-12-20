/**
 * Agent-started Edit with AI runs in Redis, beside their session: the quotes
 * a session's agent asked for, each run's record (what the server fixed when
 * it was made, and the panel's newest report of it), the spending limit the
 * person allowed for the session, and what was debited against it.
 *
 * The limit is the person's: only the panel's limit routes set it (`allow`,
 * from the person's own click in the Allow dialog; `lower`, which can only
 * lower or clear it), and every step that debits it runs
 * as one Lua step (`run-scripts.ts`), so no path — two starts at once, a start
 * after the limit was lowered or the session ended, a quote used twice, a
 * quote of another plan or an expired one — debits past it. A run is debited
 * its quote's total when it starts (each part's price, a part priced by use at
 * its hold), or waits for the person (`awaiting_person`) when what is left
 * does not cover it. What is debited is not a cap on what the run's jobs are
 * charged: each job is charged by its own route, and a part priced by use can
 * settle above its hold.
 *
 * Every Redis failure becomes an `EditorAgentStoreError` (503): a start never
 * goes on without reading the limit. Everything is kept as long as the
 * session's own record. When the session ends, every run still going ends
 * `interrupted` (keeping its debit) and everything that could still be spent
 * (the quotes, the limit) is deleted; the runs' records stay readable, only by
 * `runOf` and `sessionRuns` asked `afterEnd`, for the hour the ended session is
 * kept, and no step writes to them again. Every other read of an ended session
 * (or of one an older process ended) finds no runs.
 */
import { EditorAgentStoreError } from "./errors.js"
import { ENDED_KEEP_S, QUOTES_KEPT, RUNS_KEPT, SESSION_ID_PATTERN, editorAgentNamespace, keysFor, type EditorAgentKeys } from "./keys.js"
import type { EditStep, RunPlan } from "./run-plan.js"
import type { PricedPart, UnpricedPart } from "./run-pricing.js"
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
} from "./run-scripts.js"
import type { EditorAgentRedis } from "./sessions.js"
import { editorAgentRedis } from "./store-client.js"

/** The states a run's record goes through. The first two are the server's; the panel reports the rest. */
export const RUN_STATES = ["awaiting_person", "starting", "reading", "listening", "working", "awaiting_answer", ...RUN_END_STATES] as const
export type RunState = (typeof RUN_STATES)[number]
/** The states the panel may report. */
export const REPORTED_STATES = ["reading", "listening", "working", "awaiting_answer", ...RUN_END_STATES] as const
export type ReportedState = (typeof REPORTED_STATES)[number]
const ENDS: ReadonlySet<string> = new Set(RUN_END_STATES)
export const isEndState = (state: string): boolean => ENDS.has(state)

/**
 * One paid part of a quote, as this server priced it (`run-pricing.ts`): what
 * it is, the most it can cost (what its jobs may hold together), whether it
 * settles at what it uses (it may settle lower), what the tab said it needs,
 * and the charge ids its jobs may be held under (absent: any).
 */
export type QuotePart = PricedPart

/** The video a quote was priced on, as the tab knows it. */
export interface QuotedVideo {
  mediaId: string
  name: string
  seconds: number
}

/** What the tab answers a quote with, priced by this server. */
export interface TabQuote {
  video: QuotedVideo | null
  willDo: Array<{ step: EditStep; agent: string }>
  cannot: Array<{ step: EditStep; why: string }>
  alreadyDone: EditStep[]
  parts: QuotePart[]
  /** The parts this server could not price: an agent cannot start a run whose quote lists one. */
  unpriced: UnpricedPart[]
  /** The sum of its parts (a part priced by use at its ceiling): debited against the person's limit when it starts. */
  total: number
  /** Some part is priced by use: it may settle below its ceiling, never above it. */
  estimate: boolean
}

/** A quote as kept for its start: bound to its plan and the video asked for (`planHash`), used once, for `QUOTE_TTL_S`. */
export interface RunQuote extends TabQuote {
  quoteId: string
  planHash: string
  plan: RunPlan
  /** The media id the agent asked for; null for the video chosen in the panel. */
  asked: string | null
  createdAt: number
  expiresAt: number
}

/** Who started a run: kept on its record, for the person's usage history to name the app. */
export interface RunAttribution {
  sessionId: string
  userId: string
  appId: string
  clientName: string
}

/** What the server fixed when the run was made. */
export interface RunMeta {
  runId: string
  quote: RunQuote
  by: RunAttribution
  createdAt: number
}

/** The run's record as stored: the server's part, and the panel's newest report (null until the first). */
export interface RunRecord {
  runId: string
  state: RunState
  /** Why a run the server ended failed (the refusal's code), or null. */
  reason: string | null
  /** The quote's total, and what is debited against the limit for the run now. */
  total: number
  reserved: number
  seq: number
  createdAt: number
  updatedAt: number
  meta: RunMeta
  report: Record<string, unknown> | null
  question: { id: string; extra: number } | null
  answered: { questionId: string; by: "person" | "agent" } | null
  /** Once the ended run's charge was settled: what it was charged (the give-back is done), else null. */
  settled: { charged: number } | null
}

/** What settling an ended run's charge did (`RUN_SETTLE_SCRIPT`). */
export type SettleResult =
  | { state: "given_back"; back: number }
  | { state: "kept"; reserved: number; charged: number }
  | { state: "settled" }
  /** `claims_lost`: claims were made for the run, and the claims hash no longer matches them: nothing is given back. */
  | { state: "moved" | "not_ended" | "run_not_found" | "claims_lost" }
  | { refused: "session_not_found" | "session_ended" }

export interface LimitState {
  /** Whether the person allowed a limit in this session. */
  set: boolean
  /** The limit (0 while none is set), what was debited against it, and what is left (never below 0). */
  credits: number
  spent: number
  left: number
}

export type StartResult =
  /** `limit`: the limit as the start left it, read in the same step. */
  | { state: "starting" | "awaiting_person"; left: number; limitSet: boolean; limit: LimitState }
  | { refused: "quote_expired" | "quote_mismatch" }
  | { refused: "run_busy"; runId: string }
  /** An export an agent started holds the tab. */
  | { refused: "export_busy"; exportId: string }
  | { refused: "session_not_found" | "session_ended" }

export type AllowResult =
  | { state: "set" | "starting"; left: number }
  | { refused: "limit_below_run"; required: number }
  | { refused: "not_awaiting"; state: string | null }
  | { refused: "session_not_found" | "session_ended" }

/** What lowering or clearing the limit did, with the limit as it stands after (`RUN_LOWER_SCRIPT`). */
export type LowerResult =
  | { state: "lowered" | "cleared"; limit: LimitState }
  /** Above the limit, or no limit set: nothing changed (raising is the Allow dialog's). */
  | { refused: "limit_not_lower"; limit: LimitState }
  | { refused: "session_not_found" | "session_ended" }

export type ReportResult =
  | { state: "kept" | "stale" | "not_started" | "run_not_found" }
  | { state: "run_ended"; ended: string }
  | { refused: "session_not_found" | "session_ended" }

export type AnswerResult =
  | { state: "answered"; questionId: string; debited: number }
  | { refused: "no_question" | "needs_person" | "run_not_found" }
  | { refused: "already_answered"; by: string }
  | { refused: "session_not_found" | "session_ended" }

/** What the panel reports of a run, as the store keeps it (`editor-agent-runs.ts` checks its shape). */
export interface RunReport {
  seq: number
  state: ReportedState
  /** The report as kept and read back: every field the panel sent. */
  body: Record<string, unknown>
  /** The question the run asks now, and what a yes to it adds. */
  question?: { id: string; extraCredits: number }
  /** A question answered in the panel (by the person), or the agent's answer the panel took. */
  answered?: { questionId: string; by: "person" | "agent" }
  /** How many jobs the run started: a run declined with none is credited back. */
  jobCount: number
}

export interface SessionRuns {
  /** The session's newest run and its state, or null for none. */
  newest: { runId: string; state: RunState } | null
  /** The run that holds the tab (waiting for the person, starting or going), or null. */
  active: string | null
  /** Whether the person's own Edit with AI run is on in the tab, as the tab said. */
  personRun: boolean
  limit: LimitState
}

/** Reading after the session ended: its runs' records, kept the hour the ended session is (`afterEnd`). */
export interface ReadOpts {
  afterEnd?: boolean
}

/** What turning runs off did to a session's runs: none ever, none going, or the ones it ended. */
export type SwitchOffResult = "none" | "idle" | { interrupted: string[] } | "session_not_found" | "session_ended"

export interface RunStore {
  putQuote(sessionId: string, quote: RunQuote): Promise<"set" | "session_not_found" | "session_ended">
  /** The quote, while it can still be started (unexpired, unused). */
  quoteOf(sessionId: string, quoteId: string): Promise<RunQuote | null>
  start(sessionId: string, input: { quoteId: string; planHash: string; meta: RunMeta }): Promise<StartResult>
  /** A run the tab refused to start, or never got: failed, credited back; with `restore`, its quote is kept again. */
  abort(sessionId: string, runId: string, reason: string, restore?: RunQuote): Promise<"aborted" | "kept" | "session_not_found" | "session_ended">
  allow(sessionId: string, credits: number, runId: string | null): Promise<AllowResult>
  /**
   * The person lowers the limit to `credits` (below what was debited leaves
   * nothing left), or clears it (`null`: every next run that costs anything
   * asks them again). Never raises it.
   */
  lower(sessionId: string, credits: number | null): Promise<LowerResult>
  report(sessionId: string, runId: string, report: RunReport): Promise<ReportResult>
  answer(sessionId: string, runId: string, yes: boolean): Promise<AnswerResult>
  /**
   * The tab says the agent's answer did not count: what that answer itself
   * debited is credited back (never an amount the caller gives), once, and the
   * answer is kept as the other's (`by`), or none. Answers what was credited back.
   */
  unanswer(sessionId: string, runId: string, questionId: string, by: "person" | null): Promise<number>
  /** `kept` (with its end) when the run had already ended. */
  interrupt(sessionId: string, runId: string): Promise<"interrupted" | { kept: string } | "run_not_found" | "session_not_found" | "session_ended">
  /**
   * The agent stops a run waiting for the person: it ends `stopped` on the
   * server, credited back what the store recorded for it (nothing, for a run
   * that waits). `kept` (with its state) when it no longer waits.
   */
  stopWaiting(sessionId: string, runId: string): Promise<"stopped" | { kept: string } | "run_not_found" | "session_not_found" | "session_ended">
  /**
   * An ended run's debit settled at what its jobs were really charged
   * (`charged`, read by the caller from the run's own usage logs), while its
   * claims are at `claimsVersion`: the rest goes back to the limit, once.
   */
  settle(sessionId: string, runId: string, charged: number, claimsVersion: number): Promise<SettleResult>
  /** Runs are turned off: every run of the session still going ends interrupted (`runs_off`), keeping its debit. */
  switchOff(sessionId: string): Promise<SwitchOffResult>
  setPersonRun(sessionId: string, on: boolean): Promise<"set" | "session_not_found" | "session_ended">
  /** A run of the session, or null (none such, or the session ended — unless `afterEnd`, within the hour it is kept). */
  runOf(sessionId: string, runId: string, opts?: ReadOpts): Promise<RunRecord | null>
  /** The ids of the session's runs kept, oldest first (none once the session ended). */
  runIdsOf(sessionId: string): Promise<string[]>
  /** The session's runs; after its end (with `afterEnd`) only its newest run: nothing is left to spend or hold. */
  sessionRuns(sessionId: string, opts?: ReadOpts): Promise<SessionRuns>
  /** The session's limit as it stands, in one read; null while the session is not open. */
  sessionLimit(sessionId: string): Promise<LimitState | null>
  /** Who started a run, while the session is open: for the person's usage history (a job's run label is checked against it). */
  attributionOf(sessionId: string, runId: string): Promise<RunAttribution | null>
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

const OPEN: ReadonlySet<unknown> = new Set(["waiting", "paired"])
const STATES: ReadonlySet<string> = new Set(RUN_STATES)
const str = (v: unknown): string => (typeof v === "string" ? v : "")
const int = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
function json<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || raw === "") return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}
/** A script's refusal of the session itself, as the routes answer it. */
const sessionRefusal = (outcome: string): "session_not_found" | "session_ended" | null =>
  outcome === "missing" ? "session_not_found" : outcome === "ended" ? "session_ended" : null

const RUN_FIELDS = ["meta", "state", "total", "reserved", "seq", "created", "updated", "reason", "qid", "qextra", "answered", "panel", "settled", "charged"] as const

export function createRunStore(opts: { redis: () => Promise<EditorAgentRedis>; namespace: string; now?: () => number }): RunStore {
  const keys: EditorAgentKeys = keysFor(opts.namespace)
  const now = opts.now ?? Date.now
  const client = () => io(opts.redis)
  const run = async (script: string, sessionId: string, ...argv: Array<string | number>): Promise<string[]> => {
    const r = await client()
    const reply = await io(() => r.eval(script, 2, keys.session(sessionId), keys.runs(sessionId), ...argv.map(String)))
    return (Array.isArray(reply) ? reply : [reply]).map(str)
  }
  /**
   * Reads fields of the session's runs hash, with the session's state and
   * lifetime: none when it is not open — or, with `afterEnd`, when it is
   * neither open nor ended within the hour an ended session is kept.
   */
  const read = async (sessionId: string, fields: readonly string[], opts: ReadOpts = {}): Promise<unknown[] | null> => {
    if (!SESSION_ID_PATTERN.test(sessionId)) return null
    const r = await client()
    const session = keys.session(sessionId)
    let chain = r.multi().hget(session, "state").hget(session, "expiresAt").hget(session, "endedAt")
    for (const field of fields) chain = chain.hget(keys.runs(sessionId), field)
    const [state, expiresAt, endedAt, ...values] = repliesOf(await io(() => chain.exec()))
    if (OPEN.has(state) && int(expiresAt) > now()) return values
    if (opts.afterEnd && state === "ended" && int(endedAt) + ENDED_KEEP_S * 1000 > now()) return values
    return null
  }
  const limitOf = (limitRaw: unknown, spentRaw: unknown): LimitState => {
    const limit = typeof limitRaw === "string" && limitRaw !== "" && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null
    const spent = int(spentRaw)
    return { set: limit !== null, credits: limit ?? 0, spent, left: Math.max(0, (limit ?? 0) - spent) }
  }

  const store: RunStore = {
    async putQuote(sessionId, quote) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return "session_not_found"
      const [outcome] = await run(RUN_QUOTE_SCRIPT, sessionId, quote.quoteId, JSON.stringify(quote), now(), QUOTES_KEPT)
      return sessionRefusal(outcome!) ?? "set"
    },

    async quoteOf(sessionId, quoteId) {
      const values = await read(sessionId, [`q:${quoteId}`])
      const quote = values ? json<RunQuote>(values[0]) : null
      return quote && quote.expiresAt > now() ? quote : null
    },

    async start(sessionId, { quoteId, planHash, meta }) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const r = await client()
      const reply = await io(() =>
        r.eval(RUN_START_SCRIPT, 3, keys.session(sessionId), keys.runs(sessionId), keys.exports(sessionId), quoteId, planHash, String(now()), meta.runId, JSON.stringify(meta), String(RUNS_KEPT)),
      )
      const [outcome, a, b, limit, spent] = (Array.isArray(reply) ? reply : [reply]).map(str)
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "starting" || outcome === "awaiting_person") {
        return { state: outcome, left: Math.max(0, int(a)), limitSet: b === "1", limit: limitOf(b === "1" ? limit : null, spent) }
      }
      if (outcome === "run_busy") return { refused: "run_busy", runId: a ?? "" }
      if (outcome === "export_busy") return { refused: "export_busy", exportId: a ?? "" }
      if (outcome === "quote_mismatch") return { refused: "quote_mismatch" }
      return { refused: "quote_expired" }
    },

    async abort(sessionId, runId, reason, restore) {
      const [outcome] = await run(RUN_ABORT_SCRIPT, sessionId, runId, reason, now(), restore?.quoteId ?? "", restore ? JSON.stringify(restore) : "", QUOTES_KEPT)
      return sessionRefusal(outcome!) ?? (outcome === "aborted" ? "aborted" : "kept")
    },

    async allow(sessionId, credits, runId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const [outcome, a] = await run(RUN_ALLOW_SCRIPT, sessionId, credits, runId ?? "", now())
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "set" || outcome === "starting") return { state: outcome, left: Math.max(0, int(a)) }
      if (outcome === "limit_below_run") return { refused: "limit_below_run", required: int(a) }
      return { refused: "not_awaiting", state: a ? a : null }
    },

    async lower(sessionId, credits) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const [outcome, limit, spent] = await run(RUN_LOWER_SCRIPT, sessionId, credits === null ? "" : credits, now())
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      const after = limitOf(limit, spent)
      if (outcome === "lowered" || outcome === "cleared") return { state: outcome, limit: after }
      return { refused: "limit_not_lower", limit: after }
    },

    async report(sessionId, runId, report) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const [outcome, a] = await run(
        RUN_REPORT_SCRIPT,
        sessionId,
        runId,
        report.seq,
        report.state,
        JSON.stringify(report.body),
        now(),
        report.question?.id ?? "",
        report.question?.extraCredits ?? 0,
        report.answered?.questionId ?? "",
        report.answered?.by ?? "",
        report.jobCount,
      )
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "run_ended") return { state: "run_ended", ended: a ?? "" }
      if (outcome === "kept" || outcome === "stale" || outcome === "not_started") return { state: outcome }
      return { state: "run_not_found" }
    },

    async answer(sessionId, runId, yes) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const [outcome, a, b] = await run(RUN_ANSWER_SCRIPT, sessionId, runId, yes ? "1" : "0", now())
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "answered") return { state: "answered", questionId: a ?? "", debited: int(b) }
      if (outcome === "already_answered") return { refused: "already_answered", by: a ?? "" }
      if (outcome === "needs_person" || outcome === "run_not_found") return { refused: outcome }
      return { refused: "no_question" }
    },

    async unanswer(sessionId, runId, questionId, by) {
      const [outcome, back] = await run(RUN_UNANSWER_SCRIPT, sessionId, runId, questionId, by ?? "", now())
      return outcome === "undone" ? int(back) : 0
    },

    async interrupt(sessionId, runId) {
      const [outcome, state] = await run(RUN_INTERRUPT_SCRIPT, sessionId, runId, now())
      const session = sessionRefusal(outcome!)
      if (session) return session
      if (outcome === "interrupted" || outcome === "run_not_found") return outcome
      return { kept: state ?? "" }
    },

    async stopWaiting(sessionId, runId) {
      const [outcome, state] = await run(RUN_STOP_WAITING_SCRIPT, sessionId, runId, now())
      const session = sessionRefusal(outcome!)
      if (session) return session
      if (outcome === "stopped" || outcome === "run_not_found") return outcome
      return { kept: state ?? "" }
    },

    async settle(sessionId, runId, charged, claimsVersion) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { refused: "session_not_found" }
      const r = await client()
      const reply = await io(() =>
        r.eval(RUN_SETTLE_SCRIPT, 3, keys.session(sessionId), keys.runs(sessionId), `${keys.runs(sessionId)}:claims`, runId, String(charged), String(claimsVersion), String(now())),
      )
      const [outcome, a, b] = (Array.isArray(reply) ? reply : [reply]).map(str)
      const session = sessionRefusal(outcome!)
      if (session) return { refused: session }
      if (outcome === "given_back") return { state: "given_back", back: int(a) }
      if (outcome === "kept") return { state: "kept", reserved: int(a), charged: int(b) }
      if (outcome === "settled") return { state: "settled" }
      if (outcome === "not_ended" || outcome === "run_not_found" || outcome === "claims_lost") return { state: outcome }
      return { state: "moved" }
    },

    async switchOff(sessionId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return "session_not_found"
      const [outcome, ids] = await run(RUN_SWITCH_OFF_SCRIPT, sessionId, now())
      const session = sessionRefusal(outcome!)
      if (session) return session
      if (outcome === "interrupted") return { interrupted: (ids ?? "").split(",").filter((id) => id !== "") }
      return outcome === "idle" ? "idle" : "none"
    },

    async setPersonRun(sessionId, on) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return "session_not_found"
      const [outcome] = await run(PERSON_RUN_SCRIPT, sessionId, on ? "1" : "0", now())
      return sessionRefusal(outcome!) ?? "set"
    },

    async runOf(sessionId, runId, opts) {
      const values = await read(
        sessionId,
        RUN_FIELDS.map((field) => `r:${runId}:${field}`),
        opts,
      )
      if (!values) return null
      const at = Object.fromEntries(RUN_FIELDS.map((field, i) => [field, values[i]])) as Record<(typeof RUN_FIELDS)[number], unknown>
      const meta = json<RunMeta>(at.meta)
      const state = str(at.state)
      if (!meta || !STATES.has(state)) return null
      const [questionId, by] = str(at.answered).split("|")
      return {
        runId,
        state: state as RunState,
        reason: str(at.reason) || null,
        total: int(at.total),
        reserved: int(at.reserved),
        seq: int(at.seq),
        createdAt: int(at.created),
        updatedAt: int(at.updated),
        meta,
        report: json<Record<string, unknown>>(at.panel),
        question: str(at.qid) ? { id: str(at.qid), extra: int(at.qextra) } : null,
        answered: questionId && (by === "person" || by === "agent") ? { questionId, by } : null,
        settled: str(at.settled) !== "" ? { charged: int(at.charged) } : null,
      }
    },

    async runIdsOf(sessionId) {
      const values = await read(sessionId, ["rorder"])
      return values ? str(values[0]).split(",").filter((id) => id !== "") : []
    },

    async sessionRuns(sessionId, opts) {
      const none: SessionRuns = { newest: null, active: null, personRun: false, limit: limitOf(null, null) }
      const open = await read(sessionId, ["newest", "personRun", "limit", "spent", "active"])
      // After the end: the newest run only, read-only (the session's end deleted the limit and let go of the tab).
      const values = open ?? (opts?.afterEnd ? await read(sessionId, ["newest"], opts) : null)
      if (!values) return none
      const [newest, personRun, limit, spent, active] = open ? values : [values[0], null, null, null, null]
      let newestRun: SessionRuns["newest"] = null
      if (typeof newest === "string" && newest !== "") {
        const state = await read(sessionId, [`r:${newest}:state`], open ? {} : opts)
        const value = str(state?.[0])
        if (STATES.has(value)) newestRun = { runId: newest, state: value as RunState }
      }
      if (!open) return { ...none, newest: newestRun }
      return { newest: newestRun, active: typeof active === "string" && active !== "" ? active : null, personRun: personRun === "1", limit: limitOf(limit, spent) }
    },

    async sessionLimit(sessionId) {
      const values = await read(sessionId, ["limit", "spent"])
      return values ? limitOf(values[0], values[1]) : null
    },

    async attributionOf(sessionId, runId) {
      const values = await read(sessionId, [`r:${runId}:meta`])
      return json<RunMeta>(values?.[0])?.by ?? null
    },
  }
  return store
}

let defaultStore: RunStore | null = null

/** This deployment's run store, on the editor agent sessions' command connection. */
export function editorAgentRuns(): RunStore {
  defaultStore ??= createRunStore({ redis: editorAgentRedis, namespace: editorAgentNamespace() })
  return defaultStore
}
