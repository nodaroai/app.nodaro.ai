/**
 * What the run store promises when an ended run's debit is settled at what it
 * was really charged (`RunStore.settle`, `RUN_SETTLE_SCRIPT`), run on the
 * in-memory twin (`run-store.test.ts`) and on a real Redis
 * (`run-store.redis.test.ts`), beside `run-store-contract.ts`:
 *
 *  - an ended run charged less than its debit gives the rest back to the
 *    limit, once: `reserved` becomes the charge, `spent` falls by the
 *    difference (never below 0), and every later settle changes nothing;
 *  - a charge at or above the debit changes nothing (the debit is never
 *    raised), and is recorded;
 *  - only an ended run, only in a session still open, and only while the
 *    run's claims are as they were read;
 *  - whatever order settles, starts and ends run in, `spent` stays what is
 *    held (`expectBalanced`).
 */
import { expect, it } from "vitest"
import { expectBalanced, pairedSession, quoteAndStart, reportOf, answeredYes, type RunEnv } from "./run-store-contract.js"

export function runStoreSettleContract(envOf: () => RunEnv): void {
  it("an ended run charged less than its debit gives the rest back to the limit, once: a limit of 100, a run quoted 80 and charged 30 leaves 70, and a start of 60 fits", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const first = await quoteAndStart(env, runs, sessionId, 80)
    expect(first.started).toMatchObject({ state: "starting" })
    await runs.report(sessionId, first.runId, reportOf(1, "done", 2))
    // Before the give-back, a start of 60 does not fit what is left.
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ credits: 100, spent: 80, left: 20 })

    expect(await runs.settle(sessionId, first.runId, 30, 0)).toEqual({ state: "given_back", back: 50 })
    expect(await runs.runOf(sessionId, first.runId)).toMatchObject({ state: "done", reserved: 30, settled: { charged: 30 } })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ credits: 100, spent: 30, left: 70 })
    await expectBalanced(env, sessions, sessionId, "after the give-back")

    // Once: every later settle changes nothing, whatever it says.
    expect(await runs.settle(sessionId, first.runId, 30, 0)).toEqual({ state: "settled" })
    expect(await runs.settle(sessionId, first.runId, 0, 0)).toEqual({ state: "settled" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 30, left: 70 })

    const next = await quoteAndStart(env, runs, sessionId, 60)
    expect(next.started).toMatchObject({ state: "starting" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 90, left: 10 })
    await expectBalanced(env, sessions, sessionId, "after the next start")
  })

  it("never raises a debit: a charge at or above it changes nothing and is recorded", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 80)
    await runs.report(sessionId, run.runId, reportOf(1, "stopped", 1))
    expect(await runs.settle(sessionId, run.runId, 95, 0)).toEqual({ state: "kept", reserved: 80, charged: 95 })
    expect(await runs.runOf(sessionId, run.runId)).toMatchObject({ reserved: 80, settled: { charged: 95 } })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 80, left: 20 })
    expect(await runs.settle(sessionId, run.runId, 10, 0)).toEqual({ state: "settled" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 80 })
    await expectBalanced(env, sessions, sessionId)
  })

  it("settles only an ended run: one still going, or never made, is left as it is", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 80)
    await runs.report(sessionId, run.runId, reportOf(1, "working", 1))
    expect(await runs.settle(sessionId, run.runId, 0, 0)).toEqual({ state: "not_ended" })
    expect(await runs.settle(sessionId, "run_00000000-0000-4000-8000-000000000000", 0, 0)).toEqual({ state: "run_not_found" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 80 })
    expect(await runs.runOf(sessionId, run.runId)).toMatchObject({ reserved: 80, settled: null })
  })

  it("settles only while the run's claims are as they were read: a claim made since stops it, and the next read settles", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 80)
    await runs.report(sessionId, run.runId, reportOf(1, "interrupted", 1))
    // A job of the run claimed a side hold after its charge was read (version 0).
    await env.hset(`${sessions.keys.runs(sessionId)}:claims`, `${run.runId}:v`, "3")
    expect(await runs.settle(sessionId, run.runId, 30, 0)).toEqual({ state: "moved" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 80 })
    expect(await runs.settle(sessionId, run.runId, 35, 3)).toEqual({ state: "given_back", back: 45 })
    await expectBalanced(env, sessions, sessionId)
  })

  it("refuses a charge that is no whole number of credits, changing nothing", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 80)
    await runs.report(sessionId, run.runId, reportOf(1, "done", 1))
    for (const charged of [-1, 1.5, Number.NaN]) expect(await runs.settle(sessionId, run.runId, charged, 0), String(charged)).toEqual({ state: "moved" })
    expect(await runs.runOf(sessionId, run.runId)).toMatchObject({ reserved: 80, settled: null })
  })

  it("gives nothing back once the session ended: nothing is left to spend", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 80)
    await runs.report(sessionId, run.runId, reportOf(1, "done", 1))
    await sessions.end(sessionId, "closed_by_agent", "agent")
    expect(await runs.settle(sessionId, run.runId, 30, 0)).toEqual({ refused: "session_ended" })
    expect(await runs.runOf(sessionId, run.runId, { afterEnd: true })).toMatchObject({ reserved: 80, settled: null })
    await expectBalanced(env, sessions, sessionId)
  })

  it("keeps an agent's answered yes settled: a settled run's yes is never undone again", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 200, null)
    const run = await answeredYes(env, runs, sessionId, 60, 25)
    await runs.report(sessionId, run.runId, reportOf(2, "done", 1))
    expect(await runs.settle(sessionId, run.runId, 40, 0)).toEqual({ state: "given_back", back: 45 })
    expect(await runs.unanswer(sessionId, run.runId, "q1", "person")).toBe(0)
    expect(await runs.runOf(sessionId, run.runId)).toMatchObject({ reserved: 40 })
    await expectBalanced(env, sessions, sessionId)
  })

  it("twice at once gives back once", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const run = await quoteAndStart(env, runs, sessionId, 80)
    await runs.report(sessionId, run.runId, reportOf(1, "failed", 1))
    const both = await Promise.all([runs.settle(sessionId, run.runId, 30, 0), runs.settle(sessionId, run.runId, 30, 0)])
    expect(both.filter((r) => "state" in r && r.state === "given_back")).toHaveLength(1)
    expect(both.filter((r) => "state" in r && r.state === "settled")).toHaveLength(1)
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ spent: 30, left: 70 })
    await expectBalanced(env, sessions, sessionId)
  })

  it("beside a start, or the session's end, at once: what is held stays what was debited, and nothing is given back after the end", async () => {
    for (const race of ["start", "end"] as const) {
      const env = envOf()
      const { sessions, runs } = env.makeStores()
      const { sessionId } = await pairedSession(sessions)
      await runs.allow(sessionId, 100, null)
      const run = await quoteAndStart(env, runs, sessionId, 80)
      await runs.report(sessionId, run.runId, reportOf(1, "done", 1))
      if (race === "start") {
        const [settled, next] = await Promise.all([runs.settle(sessionId, run.runId, 30, 0), quoteAndStart(env, runs, sessionId, 60)])
        expect(settled).toEqual({ state: "given_back", back: 50 })
        // The start fits only if the give-back came first (else it waits for the person, debiting nothing):
        // either way, nothing is debited past the limit.
        const { spent, limit } = await expectBalanced(env, sessions, sessionId, race)
        expect("state" in next.started && ["starting", "awaiting_person"].includes(next.started.state)).toBe(true)
        expect(spent).toBe("state" in next.started && next.started.state === "starting" ? 90 : 30)
        expect(spent).toBeLessThanOrEqual(limit ?? 0)
      } else {
        const [settled] = await Promise.all([runs.settle(sessionId, run.runId, 30, 0), sessions.end(sessionId, "closed_by_agent", "agent")])
        const after = await runs.runOf(sessionId, run.runId, { afterEnd: true })
        expect(after?.reserved).toBe("state" in settled && settled.state === "given_back" ? 30 : 80)
        await expectBalanced(env, sessions, sessionId, race)
      }
    }
  })
}
