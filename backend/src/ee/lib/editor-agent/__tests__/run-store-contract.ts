/**
 * What the run store promises — the quotes, the runs' records, and above all
 * that no path debits past the spending limit the person allowed — run on the
 * in-memory twin (`run-store.test.ts`) and on a real Redis
 * (`run-store.redis.test.ts`). Only the second proves the Lua: two starts at
 * once, and a script's mistake (a nil compared with a number, a wrong key).
 */
import { expect, it } from "vitest"
import { RUN_END_STATES } from "../run-scripts.js"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { EditorAgentStoreError } from "../errors.js"
import { ENDED_KEEP_S, QUOTE_TTL_S, RUNS_KEPT, SESSION_MAX_S, newQuoteId, newRunId, sha256Hex } from "../keys.js"
import { planHash, type RunPlan } from "../run-plan.js"
import type { RunQuote, RunStore } from "../run-store.js"
import type { SessionStore } from "../sessions.js"

export interface RunEnv {
  makeStores(opts?: { broken?: boolean }): { sessions: SessionStore; runs: RunStore }
  clock: { now: number }
  /** Every key under the env's namespace, with every value stored in it. */
  dump(): Promise<string[]>
  ttl(key: string): Promise<number>
  /** Sets one field of a hash as it is, bypassing the store (an older process, or a value this code did not write). */
  hset(key: string, field: string, value: string): Promise<void>
  /** Every field of a hash, as stored. */
  hgetall(key: string): Promise<Record<string, string>>
}

export const ME = "00000000-0000-4000-8000-000000000001"
const PROJECT = "00000000-0000-4000-8000-0000000000a1"
const PLAN: RunPlan = { steps: ["pauses", "captions"] }

export async function pairedSession(sessions: SessionStore) {
  const created = await sessions.create({ userId: ME, appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT })
  await sessions.pair({ tokenHash: sha256Hex(created.token), userId: ME, projectId: PROJECT, editorReady: true, commandKinds: ["run_quote", "run_start"] })
  return created
}

export function quoteFor(env: RunEnv, total: number, opts: { plan?: RunPlan; video?: string | null; estimate?: boolean } = {}): RunQuote {
  const plan = opts.plan ?? PLAN
  const video = opts.video ?? null
  return {
    quoteId: newQuoteId(),
    planHash: planHash(plan, video),
    plan,
    asked: video,
    video: { mediaId: "m_1", name: "talk.mp4", seconds: 90 },
    willDo: plan.steps.map((step) => ({ step, agent: "cutter" })),
    cannot: [],
    alreadyDone: [],
    parts: total > 0 ? [{ part: "listen", credits: total, estimate: opts.estimate ?? false, price: { kind: "fixed", items: [{ creditId: "elevenlabs-stt", count: 1 }] } }] : [],
    unpriced: [],
    total,
    estimate: opts.estimate ?? false,
    createdAt: env.clock.now,
    expiresAt: env.clock.now + QUOTE_TTL_S * 1000,
  }
}

export const metaFor = (sessionId: string, quote: RunQuote, runId = newRunId()) => ({
  runId,
  quote,
  by: { sessionId, userId: ME, appId: "app-1", clientName: "Example App" },
  createdAt: Date.now(),
})

/** Quotes `total` and starts it: the run id and what the start answered. */
export async function quoteAndStart(env: RunEnv, runs: RunStore, sessionId: string, total: number) {
  const quote = quoteFor(env, total)
  expect(await runs.putQuote(sessionId, quote)).toBe("set")
  const runId = newRunId()
  return { runId, quote, started: await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote, runId) }) }
}

/** The panel's report of a run ending (or going on) with `jobCount` jobs started. */
export const reportOf = (seq: number, state: Parameters<RunStore["report"]>[2]["state"], jobCount = 1, extra: Partial<Parameters<RunStore["report"]>[2]> = {}) => ({
  seq,
  state,
  body: { seq, state },
  jobCount,
  ...extra,
})

/**
 * What the store holds whatever order its steps run in: `spent` is what was
 * debited for runs no longer kept plus every kept run's hold, and nothing is
 * below 0.
 */
export async function expectBalanced(env: RunEnv, sessions: SessionStore, sessionId: string, label = ""): Promise<{ spent: number; limit: number | null }> {
  const h = await env.hgetall(sessions.keys.runs(sessionId))
  const held = Object.entries(h)
    .filter(([field]) => /^r:run_[^:]+:reserved$/.test(field))
    .map(([, value]) => Number(value))
  const spent = Number(h.spent ?? 0)
  const pruned = Number(h.pruned ?? 0)
  for (const value of [...held, spent, pruned]) expect(value, `${label} ${JSON.stringify(h)}`).toBeGreaterThanOrEqual(0)
  expect(spent, `${label}: spent is what is held ${JSON.stringify(h)}`).toBe(pruned + held.reduce((sum, value) => sum + value, 0))
  const limit = h.limit !== undefined && Number.isFinite(Number(h.limit)) ? Number(h.limit) : null
  return { spent, limit }
}

/** A run asking a question whose yes adds `extra`, answered yes by the agent (debited): its id and question. */
export async function answeredYes(env: RunEnv, runs: RunStore, sessionId: string, total: number, extra: number) {
  const run = await quoteAndStart(env, runs, sessionId, total)
  await runs.report(sessionId, run.runId, reportOf(1, "awaiting_answer", 0, { question: { id: "q1", extraCredits: extra } }))
  expect(await runs.answer(sessionId, run.runId, true)).toEqual({ state: "answered", questionId: "q1", debited: extra })
  return run
}

/** A small seeded random source, so a failing order can be run again. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `randomRounds`: how many seeded random orders the last case runs (a real Redis takes a round trip per step). */
export function runStoreContract(envOf: () => RunEnv, opts: { randomRounds: number } = { randomRounds: 12 }): void {
  it("a quote is kept 10 minutes and used once, by its start", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const quote = quoteFor(env, 0)
    expect(await runs.putQuote(sessionId, quote)).toBe("set")
    expect(await runs.quoteOf(sessionId, quote.quoteId)).toEqual(quote)
    const first = await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })
    expect(first).toMatchObject({ state: "starting" })
    expect(await runs.quoteOf(sessionId, quote.quoteId)).toBeNull()
    // A quote used once is gone, whatever the run became.
    expect(await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).toEqual({ refused: "quote_expired" })

    const later = quoteFor(env, 0)
    await runs.putQuote(sessionId, later)
    env.clock.now += QUOTE_TTL_S * 1000
    expect(await runs.quoteOf(sessionId, later.quoteId)).toBeNull()
    expect(await runs.start(sessionId, { quoteId: later.quoteId, planHash: later.planHash, meta: metaFor(sessionId, later) })).toEqual({ refused: "quote_expired" })
  })

  it("a quote of another plan or another video is refused, and stays for its own", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const quote = quoteFor(env, 0, { video: "m_1" })
    await runs.putQuote(sessionId, quote)
    for (const other of [planHash({ steps: ["pauses"] }, "m_1"), planHash(PLAN, "m_2"), planHash(PLAN, null)]) {
      expect(await runs.start(sessionId, { quoteId: quote.quoteId, planHash: other, meta: metaFor(sessionId, quote) })).toEqual({ refused: "quote_mismatch" })
    }
    expect(await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).toMatchObject({ state: "starting" })
  })

  it("a paid run with no limit allowed waits for the person and debits nothing; a free run starts at once", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const free = await quoteAndStart(env, runs, sessionId, 0)
    expect(free.started).toEqual({ state: "starting", left: 0, limitSet: false, limit: { set: false, credits: 0, spent: 0, left: 0 } })
    await runs.report(sessionId, free.runId, reportOf(1, "done", 0))
    const paid = await quoteAndStart(env, runs, sessionId, 40)
    expect(paid.started).toEqual({ state: "awaiting_person", left: 0, limitSet: false, limit: { set: false, credits: 0, spent: 0, left: 0 } })
    expect((await runs.runOf(sessionId, paid.runId))!).toMatchObject({ state: "awaiting_person", total: 40, reserved: 0 })
    expect((await runs.sessionRuns(sessionId)).limit).toEqual({ set: false, credits: 0, spent: 0, left: 0 })
  })

  it("the person's Allow sets the limit and debits the waiting run in one step; below the run's total nothing changes", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const paid = await quoteAndStart(env, runs, sessionId, 40)
    expect(await runs.allow(sessionId, 39, paid.runId)).toEqual({ refused: "limit_below_run", required: 40 })
    expect((await runs.sessionRuns(sessionId)).limit).toEqual({ set: false, credits: 0, spent: 0, left: 0 })
    expect((await runs.runOf(sessionId, paid.runId))!.state).toBe("awaiting_person")
    expect(await runs.allow(sessionId, 100, paid.runId)).toEqual({ state: "starting", left: 60 })
    expect((await runs.runOf(sessionId, paid.runId))!).toMatchObject({ state: "starting", reserved: 40 })
    expect((await runs.sessionRuns(sessionId)).limit).toEqual({ set: true, credits: 100, spent: 40, left: 60 })
    // Allowed once: it is not debited twice.
    expect(await runs.allow(sessionId, 100, paid.runId)).toEqual({ refused: "not_awaiting", state: "starting" })
    expect(await runs.allow(sessionId, 100, newRunId())).toEqual({ refused: "not_awaiting", state: null })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(40)
  })

  it("within the limit a run starts and is debited; above what is left it waits; a lowered limit leaves nothing", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    expect(await runs.allow(sessionId, 100, null)).toEqual({ state: "set", left: 100 })
    const a = await quoteAndStart(env, runs, sessionId, 60)
    expect(a.started).toEqual({ state: "starting", left: 40, limitSet: true, limit: { set: true, credits: 100, spent: 60, left: 40 } })
    await runs.report(sessionId, a.runId, reportOf(1, "done"))
    const b = await quoteAndStart(env, runs, sessionId, 41)
    expect(b.started).toEqual({ state: "awaiting_person", left: 40, limitSet: true, limit: { set: true, credits: 100, spent: 60, left: 40 } })
    await runs.report(sessionId, b.runId, reportOf(1, "declined", 0))
    const c = await quoteAndStart(env, runs, sessionId, 40)
    expect(c.started).toEqual({ state: "starting", left: 0, limitSet: true, limit: { set: true, credits: 100, spent: 100, left: 0 } })
    await runs.report(sessionId, c.runId, reportOf(1, "done"))
    // The person lowers the limit below what was debited: nothing is left, and only a free run starts.
    expect(await runs.allow(sessionId, 50, null)).toEqual({ state: "set", left: 0 })
    const d = await quoteAndStart(env, runs, sessionId, 1)
    expect(d.started).toMatchObject({ state: "awaiting_person" })
    await runs.report(sessionId, d.runId, reportOf(1, "declined", 0))
    expect((await quoteAndStart(env, runs, sessionId, 0)).started).toMatchObject({ state: "starting" })
    expect((await runs.sessionRuns(sessionId)).limit).toEqual({ set: true, credits: 50, spent: 100, left: 0 })
  })

  it("two starts at once of one quote: one starts, the other finds it used", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const quote = quoteFor(env, 60)
    await runs.putQuote(sessionId, quote)
    const both = await Promise.all([0, 1, 2, 3].map(() => runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })))
    expect(both.filter((s) => "state" in s && s.state === "starting")).toHaveLength(1)
    expect(both.filter((s) => "refused" in s && s.refused === "quote_expired")).toHaveLength(3)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(60)
  })

  it("two starts at once of two quotes: one run holds the tab, the other is refused run_busy and debits nothing", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const quotes = [quoteFor(env, 60), quoteFor(env, 60)]
    for (const quote of quotes) await runs.putQuote(sessionId, quote)
    const both = await Promise.all(quotes.map((quote) => runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })))
    expect(both.filter((s) => "state" in s && s.state === "starting")).toHaveLength(1)
    const busy = both.find((s) => "refused" in s)
    expect(busy).toMatchObject({ refused: "run_busy" })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(60)
    // The refused start's quote stays: it can start once the run ends.
    const kept = await Promise.all(quotes.map((q) => runs.quoteOf(sessionId, q.quoteId)))
    expect(kept.filter((q) => q !== null)).toHaveLength(1)
  })

  it("a run waiting for the person holds the tab too: a second start is run_busy until it is declined", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const waiting = await quoteAndStart(env, runs, sessionId, 30)
    expect(waiting.started).toMatchObject({ state: "awaiting_person" })
    expect((await quoteAndStart(env, runs, sessionId, 0)).started).toEqual({ refused: "run_busy", runId: waiting.runId })
    expect(await runs.report(sessionId, waiting.runId, reportOf(1, "declined", 0))).toEqual({ state: "kept" })
    expect((await quoteAndStart(env, runs, sessionId, 0)).started).toMatchObject({ state: "starting" })
  })

  it("a start after the session ended is refused, and nothing is written; its quotes and limit end with it", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const live = await quoteAndStart(env, runs, sessionId, 10)
    const quote = quoteFor(env, 10)
    await runs.putQuote(sessionId, quote)
    expect(await env.dump()).toContain(`r:${live.runId}:state`)
    await sessions.end(sessionId, "closed_by_agent", "agent")
    // The script that ends a session deletes everything that could still be spent: the quotes, the limit, the tab's hold.
    const left = Object.keys(await env.hgetall(sessions.keys.runs(sessionId)))
    expect(left.filter((field) => field.startsWith("q:") || ["limit", "qorder", "active", "personRun", "personRunAt"].includes(field))).toEqual([])
    expect(await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).toEqual({ refused: "session_ended" })
    expect(await runs.putQuote(sessionId, quote)).toBe("session_ended")
    expect(await runs.allow(sessionId, 500, null)).toEqual({ refused: "session_ended" })
    expect(await runs.setPersonRun(sessionId, true)).toBe("session_ended")
    // Only a read that asks for an ended session's records finds them (run-store-end-contract.ts).
    expect(await runs.runOf(sessionId, live.runId)).toBeNull()
    expect(await runs.sessionRuns(sessionId)).toEqual({ newest: null, active: null, personRun: false, limit: { set: false, credits: 0, spent: 0, left: 0 } })
    expect(await runs.start("eas_" + "0".repeat(32), { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).toEqual({ refused: "session_not_found" })
  })

  it("a session an older process ended (its runs left behind) reads as having none, and nothing more is debited", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const quote = quoteFor(env, 10)
    await runs.putQuote(sessionId, quote)
    await env.hset(sessions.keys.session(sessionId), "state", "ended")
    expect(await runs.quoteOf(sessionId, quote.quoteId)).toBeNull()
    expect(await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).toEqual({ refused: "session_ended" })
    expect((await runs.sessionRuns(sessionId)).limit.set).toBe(false)
  })

  it("everything is kept no longer than the session's own record: its time left and the hour an ended session is kept", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const created = await pairedSession(sessions)
    await runs.allow(created.sessionId, 100, null)
    const ttl = await env.ttl(sessions.keys.runs(created.sessionId))
    expect(ttl).toBeGreaterThan(SESSION_MAX_S + ENDED_KEEP_S - 5)
    expect(ttl).toBeLessThanOrEqual(SESSION_MAX_S + ENDED_KEEP_S)
    expect(ttl).toBeLessThanOrEqual(await env.ttl(sessions.keys.session(created.sessionId)))
    env.clock.now = created.expiresAt - 5_000
    await quoteAndStart(env, runs, created.sessionId, 10)
    expect(await env.ttl(sessions.keys.runs(created.sessionId))).toBeLessThanOrEqual(5 + ENDED_KEEP_S)
    env.clock.now = created.expiresAt + 1
    expect(await runs.allow(created.sessionId, 100, null)).toEqual({ refused: "session_ended" })
  })

  it("a limit that cannot be read as a number is no limit: the person is asked, and nothing is debited", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    await env.hset(sessions.keys.runs(sessionId), "limit", "plenty")
    const run = await quoteAndStart(env, runs, sessionId, 10)
    expect(run.started).toMatchObject({ state: "awaiting_person", limitSet: false })
    expect((await runs.runOf(sessionId, run.runId))!.reserved).toBe(0)
  })

  it("a store that does not answer refuses: nothing is started or debited", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const quote = quoteFor(env, 10)
    await runs.putQuote(sessionId, quote)
    const broken = env.makeStores({ broken: true }).runs
    await expect(broken.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).rejects.toBeInstanceOf(EditorAgentStoreError)
    await expect(broken.sessionRuns(sessionId)).rejects.toBeInstanceOf(EditorAgentStoreError)
    await expect(broken.allow(sessionId, 1_000, null)).rejects.toBeInstanceOf(EditorAgentStoreError)
    expect((await runs.sessionRuns(sessionId)).limit).toEqual({ set: true, credits: 100, spent: 0, left: 100 })
    expect(await runs.quoteOf(sessionId, quote.quoteId)).not.toBeNull()
  })

  it("the panel's reports: only a newer seq is kept, a waiting run is never reported as going, an ended run keeps its end", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const waiting = await quoteAndStart(env, runs, sessionId, 30)
    for (const state of ["reading", "listening", "working", "awaiting_answer", "done", "stopped", "failed"] as const) {
      expect(await runs.report(sessionId, waiting.runId, reportOf(1, state)), state).toEqual({ state: "not_started" })
    }
    await runs.allow(sessionId, 30, waiting.runId)
    expect(await runs.report(sessionId, waiting.runId, reportOf(2, "working"))).toEqual({ state: "kept" })
    expect(await runs.report(sessionId, waiting.runId, reportOf(2, "listening"))).toEqual({ state: "stale" })
    expect(await runs.report(sessionId, waiting.runId, reportOf(1, "done"))).toEqual({ state: "stale" })
    expect((await runs.runOf(sessionId, waiting.runId))!).toMatchObject({ state: "working", seq: 2, report: { seq: 2, state: "working" } })
    expect(await runs.report(sessionId, waiting.runId, reportOf(3, "done"))).toEqual({ state: "kept" })
    expect(await runs.report(sessionId, waiting.runId, reportOf(4, "working"))).toEqual({ state: "run_ended", ended: "done" })
    // The same end may be reported again (late jobs, the final summary).
    expect(await runs.report(sessionId, waiting.runId, reportOf(5, "done"))).toEqual({ state: "kept" })
    expect(await runs.report(sessionId, newRunId(), reportOf(1, "done"))).toEqual({ state: "run_not_found" })
    // An end lets go of the tab.
    expect((await quoteAndStart(env, runs, sessionId, 0)).started).toMatchObject({ state: "starting" })
  })

  it("a run declined while starting is credited back only when no hold was ever claimed for it (the server's record, never the report's job list)", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const a = await quoteAndStart(env, runs, sessionId, 30)
    await runs.report(sessionId, a.runId, reportOf(1, "declined", 0))
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(0)
    // The report names jobs, but no hold was claimed for the run: nothing paid ran.
    const b = await quoteAndStart(env, runs, sessionId, 30)
    await runs.report(sessionId, b.runId, reportOf(1, "declined", 2))
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(0)
    // A hold was claimed (the claim writes the run's `cv` in the same step), whatever the report names: the debit stays
    // until its holds settle (RUN_SETTLE_SCRIPT gives back what it did not use).
    const claimed = await quoteAndStart(env, runs, sessionId, 10)
    await env.hset(sessions.keys.runs(sessionId), `r:${claimed.runId}:cv`, "1")
    await runs.report(sessionId, claimed.runId, reportOf(1, "declined", 0))
    expect((await runs.runOf(sessionId, claimed.runId))!.reserved).toBe(10)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(10)
    await expectBalanced(env, sessions, sessionId, "declined after a claim")
    // Declined after it was reported going: the debit stays.
    const started = await quoteAndStart(env, runs, sessionId, 10)
    await runs.report(sessionId, started.runId, reportOf(1, "working", 1))
    await runs.report(sessionId, started.runId, reportOf(2, "declined", 0))
    expect((await runs.runOf(sessionId, started.runId))!.reserved).toBe(10)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(20)
    // Stopped, failed or done: the debit stays, as jobs it started may still be charged.
    const c = await quoteAndStart(env, runs, sessionId, 20)
    await runs.report(sessionId, c.runId, reportOf(1, "stopped", 0))
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(40)
    await expectBalanced(env, sessions, sessionId, "after")
  })

  it("a run the tab refused to start that claimed a hold keeps its debit until its holds settle", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 30)
    await env.hset(sessions.keys.runs(sessionId), `r:${run.runId}:cv`, "2")
    await runs.abort(sessionId, run.runId, "quote_changed")
    expect(await runs.runOf(sessionId, run.runId)).toMatchObject({ state: "failed", reserved: 30 })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(30)
    await expectBalanced(env, sessions, sessionId)
  })

  it("a run the tab refused to start is credited back; one that never reached the tab gets its quote again", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const refused = await quoteAndStart(env, runs, sessionId, 30)
    expect(await runs.abort(sessionId, refused.runId, "quote_changed")).toBe("aborted")
    expect((await runs.runOf(sessionId, refused.runId))!).toMatchObject({ state: "failed", reason: "quote_changed", reserved: 0 })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(0)
    expect(await runs.quoteOf(sessionId, refused.quote.quoteId)).toBeNull()
    const unsent = await quoteAndStart(env, runs, sessionId, 30)
    expect(await runs.abort(sessionId, unsent.runId, "tab_not_connected", unsent.quote)).toBe("aborted")
    expect(await runs.quoteOf(sessionId, unsent.quote.quoteId)).toEqual(unsent.quote)
    // Once only: a run that went on is not touched.
    const going = await quoteAndStart(env, runs, sessionId, 30)
    await runs.report(sessionId, going.runId, reportOf(1, "working"))
    expect(await runs.abort(sessionId, going.runId, "tab_not_connected", going.quote)).toBe("kept")
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(30)
    expect(await runs.quoteOf(sessionId, going.quote.quoteId)).toBeNull()
  })

  it("an agent's yes is debited within what is left, needs the person above it, and the first answer decides", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 60)
    expect(await runs.answer(sessionId, run.runId, true)).toEqual({ refused: "no_question" })
    await runs.report(sessionId, run.runId, reportOf(1, "awaiting_answer", 1, { question: { id: "q1", extraCredits: 41 } }))
    expect(await runs.answer(sessionId, run.runId, true)).toEqual({ refused: "needs_person" })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(60)
    // The person answers in the panel: an agent's answer comes second.
    await runs.report(sessionId, run.runId, reportOf(2, "awaiting_answer", 1, { question: { id: "q1", extraCredits: 41 }, answered: { questionId: "q1", by: "person" } }))
    expect(await runs.answer(sessionId, run.runId, false)).toEqual({ refused: "already_answered", by: "person" })
    // A new question within what is left: the agent's yes is debited, once.
    await runs.report(sessionId, run.runId, reportOf(3, "awaiting_answer", 1, { question: { id: "q2", extraCredits: 40 } }))
    expect(await runs.answer(sessionId, run.runId, true)).toEqual({ state: "answered", questionId: "q2", debited: 40 })
    expect(await runs.answer(sessionId, run.runId, true)).toEqual({ refused: "already_answered", by: "agent" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    // The tab says the person had answered first: the agent's yes is credited back.
    expect(await runs.unanswer(sessionId, run.runId, "q2", "person")).toBe(40)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(60)
    expect((await runs.runOf(sessionId, run.runId))!.answered).toEqual({ questionId: "q2", by: "person" })
    // A question that adds nothing needs no limit: a no is never debited.
    await runs.report(sessionId, run.runId, reportOf(4, "awaiting_answer", 1, { question: { id: "q3", extraCredits: 0 } }))
    expect(await runs.answer(sessionId, run.runId, true)).toEqual({ state: "answered", questionId: "q3", debited: 0 })
    await runs.report(sessionId, run.runId, reportOf(5, "awaiting_answer", 1, { question: { id: "q4", extraCredits: 90 } }))
    expect(await runs.answer(sessionId, run.runId, false)).toEqual({ state: "answered", questionId: "q4", debited: 0 })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(60)
  })

  it("an answer that did not count is credited back once, only what it debited, at most what its run holds", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 1_000, null)
    // Twice: the second finds nothing to credit back.
    const twice = await answeredYes(env, runs, sessionId, 60, 40)
    expect(await runs.unanswer(sessionId, twice.runId, "q1", null)).toBe(40)
    expect(await runs.unanswer(sessionId, twice.runId, "q1", null)).toBe(0)
    expect(await runs.unanswer(sessionId, twice.runId, "q1", "person")).toBe(0)
    expect((await runs.runOf(sessionId, twice.runId))!.reserved).toBe(60)
    await expectBalanced(env, sessions, sessionId, "twice")
    await runs.report(sessionId, twice.runId, reportOf(2, "done", 1))

    // Un-answered, then declined with no job from a run reported going: the decline credits back nothing more.
    const thenDeclined = await answeredYes(env, runs, sessionId, 60, 40)
    expect(await runs.unanswer(sessionId, thenDeclined.runId, "q1", "person")).toBe(40)
    await runs.report(sessionId, thenDeclined.runId, reportOf(2, "declined", 0))
    expect((await runs.runOf(sessionId, thenDeclined.runId))!.reserved).toBe(60)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(120)
    await expectBalanced(env, sessions, sessionId, "unanswer then decline")

    // Declined first (a run reported going keeps its debit): the un-answer credits back what the answer debited, once.
    const declinedFirst = await answeredYes(env, runs, sessionId, 60, 40)
    await runs.report(sessionId, declinedFirst.runId, reportOf(2, "declined", 0))
    expect(await runs.unanswer(sessionId, declinedFirst.runId, "q1", "person")).toBe(40)
    expect(await runs.unanswer(sessionId, declinedFirst.runId, "q1", null)).toBe(0)
    expect((await runs.runOf(sessionId, declinedFirst.runId))!.reserved).toBe(60)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(180)
    await expectBalanced(env, sessions, sessionId, "decline then unanswer")

    // A recorded debit above what the run holds (a value this code never writes) is credited back only up to the hold.
    const tampered = await answeredYes(env, runs, sessionId, 10, 40)
    await env.hset(sessions.keys.runs(sessionId), `r:${tampered.runId}:adebit`, "q1|5000")
    expect(await runs.unanswer(sessionId, tampered.runId, "q1", null)).toBe(50)
    expect((await runs.runOf(sessionId, tampered.runId))!.reserved).toBe(0)
    await expectBalanced(env, sessions, sessionId, "tampered")
    await runs.report(sessionId, tampered.runId, reportOf(2, "done", 1))

    // Two at once: credited back once.
    const raced = await answeredYes(env, runs, sessionId, 60, 40)
    const both = await Promise.all([runs.unanswer(sessionId, raced.runId, "q1", "person"), runs.unanswer(sessionId, raced.runId, "q1", null)])
    expect(both.reduce((sum, back) => sum + back, 0)).toBe(40)
    await expectBalanced(env, sessions, sessionId, "raced")

    // Another run's id, another question, another session: nothing is credited back.
    expect(await runs.unanswer(sessionId, newRunId(), "q1", null)).toBe(0)
    await runs.report(sessionId, raced.runId, reportOf(2, "done", 1))
    const other = await answeredYes(env, runs, sessionId, 0, 40)
    expect(await runs.unanswer(sessionId, other.runId, "q9", null)).toBe(0)
    const elsewhere = await pairedSession(sessions)
    expect(await runs.unanswer(elsewhere.sessionId, other.runId, "q1", null)).toBe(0)
    const spent = (await runs.sessionRuns(sessionId)).limit.spent
    // Still held: the first three runs (60 each: two declined after they were reported going), the raced one (60, its
    // answer credited back once) and the last answer (40).
    expect(spent).toBe(60 + 60 + 60 + 60 + 40)
    await expectBalanced(env, sessions, sessionId, "others")
  })

  it("whatever order quotes, starts, Allows, the person lowering or clearing the limit, answers, un-answers, reports, aborts, interrupts, stops of a waiting run, runs turned off and give-backs of ended runs come in, nothing is debited past the limit, every credit-back is one the run held, and a give-back never raises a debit", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const states = ["reading", "working", "awaiting_answer", ...RUN_END_STATES] as const
    for (let round = 0; round < opts.randomRounds; round++) {
      const random = seeded(1_000 + round)
      const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
      const { sessionId } = await pairedSession(sessions)
      const made: string[] = []
      const seqs = new Map<string, number>()
      const nextSeq = (runId: string) => {
        const next = (seqs.get(runId) ?? 0) + 1
        seqs.set(runId, next)
        return next
      }
      let question = 0
      /** The limits the person set during the current step (two steps at once may set one and debit under another). */
      let limitsSet: number[] = []
      const step = async (): Promise<string> => {
        const runId = made.length > 0 && random() < 0.8 ? made.at(-1)! : made.length > 0 ? pick(made) : newRunId()
        switch (pick(["allow", "allowRun", "lower", "clear", "start", "start", "report", "ask", "answer", "unanswer", "abort", "interrupt", "stopWaiting", "switchOff", "settle"] as const)) {
          case "lower": {
            const credits = pick([0, 20, 50, 100, 400])
            const lowered = await runs.lower(sessionId, credits)
            // Never a raise: set to the figure only from a limit at least as high (read in the same step), else refused.
            if ("state" in lowered) expect(lowered.limit, `lower ${credits}`).toMatchObject({ set: true, credits })
            if ("refused" in lowered && lowered.refused === "limit_not_lower") expect(!lowered.limit.set || lowered.limit.credits < credits, `lower ${credits} ${JSON.stringify(lowered)}`).toBe(true)
            return "lower"
          }
          case "clear":
            await runs.lower(sessionId, null)
            return "clear"
          case "settle": {
            const before = await runs.runOf(sessionId, runId)
            const charged = pick([0, 5, 30, 200])
            const settled = await runs.settle(sessionId, runId, charged, 0)
            const after = await runs.runOf(sessionId, runId)
            if (before && after) expect(after.reserved, `settle ${JSON.stringify(settled)}`).toBeLessThanOrEqual(before.reserved)
            if ("state" in settled && settled.state === "given_back") expect(after?.reserved).toBe(charged)
            // Only an ended run is settled (an end is final: read after the step, whatever ran beside it).
            if ("state" in settled && (settled.state === "given_back" || settled.state === "kept")) expect(RUN_END_STATES.includes(after?.state as never), after?.state).toBe(true)
            return "settle"
          }
          case "allow": {
            const credits = pick([0, 30, 70, 100, 250])
            limitsSet.push(credits)
            await runs.allow(sessionId, credits, null)
            return "allow"
          }
          case "allowRun": {
            const credits = pick([20, 60, 120, 300])
            limitsSet.push(credits)
            await runs.allow(sessionId, credits, runId)
            return "allowRun"
          }
          case "start": {
            const started = await quoteAndStart(env, runs, sessionId, pick([0, 10, 30, 60, 120]))
            if ("state" in started.started) made.push(started.runId)
            return "start"
          }
          case "report":
            await runs.report(sessionId, runId, reportOf(nextSeq(runId), pick(states), pick([0, 1]), pick([{}, { answered: { questionId: `q${question}`, by: "person" as const } }])))
            return "report"
          case "ask":
            question += 1
            await runs.report(sessionId, runId, reportOf(nextSeq(runId), "awaiting_answer", 0, { question: { id: `q${question}`, extraCredits: pick([0, 15, 40, 90]) } }))
            return "ask"
          case "answer":
            await runs.answer(sessionId, runId, random() < 0.7)
            return "answer"
          case "unanswer":
            await runs.unanswer(sessionId, runId, `q${question}`, pick(["person", null] as const))
            return "unanswer"
          case "abort":
            await runs.abort(sessionId, runId, "quote_changed")
            return "abort"
          case "stopWaiting":
            await runs.stopWaiting(sessionId, runId)
            return "stopWaiting"
          case "switchOff":
            await runs.switchOff(sessionId)
            return "switchOff"
          default:
            await runs.interrupt(sessionId, runId)
            return "interrupt"
        }
      }
      for (let i = 0; i < 40; i++) {
        const before = await expectBalanced(env, sessions, sessionId, `round ${round} step ${i}`)
        limitsSet = []
        // Sometimes two steps at once (on a real Redis, a race between two scripts).
        const done = random() < 0.3 ? (await Promise.all([step(), step()])).join("+") : await step()
        const after = await expectBalanced(env, sessions, sessionId, `round ${round} step ${i} (${done})`)
        // A debit never goes past the limit: spent rises only to at most a limit in force during the step
        // (two steps at once may debit under one limit while the other sets a lower one).
        const highest = Math.max(before.limit ?? 0, after.limit ?? 0, ...limitsSet)
        if (after.spent > before.spent) expect(after.spent, `round ${round} step ${i} (${done})`).toBeLessThanOrEqual(highest)
      }
      // An account holds at most 5 open sessions: each round's ends before the next opens.
      await sessions.end(sessionId, "closed_by_agent", "agent")
    }
  }, scaledTimeout(60_000))

  it("the person lowers the limit (below what was debited too, leaving nothing) or clears it, in one step; never raises it, and never touches what was debited", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    // No limit yet: lowering would give the app one (a raise), so nothing changes; clearing nothing is nothing.
    expect(await runs.lower(sessionId, 50)).toEqual({ refused: "limit_not_lower", limit: { set: false, credits: 0, spent: 0, left: 0 } })
    expect(await runs.lower(sessionId, null)).toEqual({ state: "cleared", limit: { set: false, credits: 0, spent: 0, left: 0 } })
    expect(await env.dump()).not.toContain(sessions.keys.runs(sessionId))
    await runs.allow(sessionId, 100, null)
    const paid = await quoteAndStart(env, runs, sessionId, 30)
    // It ran and ended, keeping its debit: the tab is free for the next.
    expect(await runs.report(sessionId, paid.runId, reportOf(1, "done"))).toEqual({ state: "kept" })
    expect(await runs.sessionLimit(sessionId)).toEqual({ set: true, credits: 100, spent: 30, left: 70 })
    expect(await runs.lower(sessionId, 80)).toEqual({ state: "lowered", limit: { set: true, credits: 80, spent: 30, left: 50 } })
    // The same figure is no change, and stays allowed.
    expect(await runs.lower(sessionId, 80)).toEqual({ state: "lowered", limit: { set: true, credits: 80, spent: 30, left: 50 } })
    // Above it: refused, nothing changed.
    expect(await runs.lower(sessionId, 81)).toEqual({ refused: "limit_not_lower", limit: { set: true, credits: 80, spent: 30, left: 50 } })
    // Below what was debited: nothing is left, what was debited stays, and the next paid run waits for the person.
    expect(await runs.lower(sessionId, 10)).toEqual({ state: "lowered", limit: { set: true, credits: 10, spent: 30, left: 0 } })
    const first = await quoteAndStart(env, runs, sessionId, 5)
    expect(first.started).toMatchObject({ state: "awaiting_person" })
    expect(await runs.stopWaiting(sessionId, first.runId)).toBe("stopped")
    await expectBalanced(env, sessions, sessionId, "lowered")
    // Cleared: no limit at all; every paid run asks the person again (their Allow sets a new one).
    expect(await runs.lower(sessionId, null)).toEqual({ state: "cleared", limit: { set: false, credits: 0, spent: 30, left: 0 } })
    const second = await quoteAndStart(env, runs, sessionId, 5)
    expect(second.started).toMatchObject({ state: "awaiting_person" })
    expect(await runs.lower(sessionId, 0)).toEqual({ refused: "limit_not_lower", limit: { set: false, credits: 0, spent: 30, left: 0 } })
    expect(await runs.allow(sessionId, 40, second.runId)).toEqual({ state: "starting", left: 5 })
    expect((await runs.sessionRuns(sessionId)).limit).toEqual({ set: true, credits: 40, spent: 35, left: 5 })
    await expectBalanced(env, sessions, sessionId, "cleared, then allowed")
    // A session that ended keeps nothing to lower.
    await sessions.end(sessionId, "closed_by_agent", "agent")
    expect(await runs.lower(sessionId, 0)).toEqual({ refused: "session_ended" })
    expect(await runs.sessionLimit(sessionId)).toBeNull()
  })

  it("a run the tab no longer holds ends interrupted, keeps its debit and lets go of the tab", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 30)
    expect(await runs.interrupt(sessionId, run.runId)).toBe("interrupted")
    expect(await runs.interrupt(sessionId, run.runId)).toEqual({ kept: "interrupted" })
    expect(await runs.interrupt(sessionId, newRunId())).toBe("run_not_found")
    expect((await runs.runOf(sessionId, run.runId))!.state).toBe("interrupted")
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(30)
    expect((await quoteAndStart(env, runs, sessionId, 0)).started).toMatchObject({ state: "starting" })
  })

  it("the session's newest run, the person's own run and the run's attribution", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    expect(await runs.sessionRuns(sessionId)).toEqual({ newest: null, active: null, personRun: false, limit: { set: false, credits: 0, spent: 0, left: 0 } })
    const run = await quoteAndStart(env, runs, sessionId, 0)
    expect(await runs.setPersonRun(sessionId, true)).toBe("set")
    expect(await runs.sessionRuns(sessionId)).toMatchObject({ newest: { runId: run.runId, state: "starting" }, active: run.runId, personRun: true })
    await runs.setPersonRun(sessionId, false)
    expect((await runs.sessionRuns(sessionId)).personRun).toBe(false)
    expect(await runs.attributionOf(sessionId, run.runId)).toEqual({ sessionId, userId: ME, appId: "app-1", clientName: "Example App" })
    expect(await runs.attributionOf(sessionId, newRunId())).toBeNull()
  })

  it("the oldest runs that ended go beyond the most kept; a run still going is never dropped", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    const ids: string[] = []
    for (let i = 0; i < RUNS_KEPT + 3; i++) {
      const run = await quoteAndStart(env, runs, sessionId, 0)
      ids.push(run.runId)
      await runs.report(sessionId, run.runId, reportOf(1, "done", 0))
    }
    const kept = await Promise.all(ids.map((id) => runs.runOf(sessionId, id)))
    expect(kept.filter((r) => r !== null)).toHaveLength(RUNS_KEPT)
    expect(kept.slice(0, 3)).toEqual([null, null, null])
    expect((await runs.sessionRuns(sessionId)).newest?.runId).toBe(ids.at(-1))
  })
}
