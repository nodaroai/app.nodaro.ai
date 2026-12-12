/**
 * What the run store promises at a run's and a session's edges, run on the
 * in-memory twin (`run-store.test.ts`) and on a real Redis
 * (`run-store.redis.test.ts`), beside `run-store-contract.ts`:
 *
 *  - a session's end keeps its runs' records, read-only, for the hour the
 *    ended session is kept: every run still going ends interrupted (keeping
 *    its debit), nothing that could be spent survives, and no step writes again;
 *  - a run declined is credited back only while it is still starting;
 *  - the agent's stop of a run that waits for the person ends it on the server;
 *  - a quote given back to a run that never reached the tab respects the most kept;
 *  - runs turned off end every run still going, keeping its debit.
 */
import { expect, it } from "vitest"
import { ENDED_KEEP_S, QUOTES_KEPT, newRunId } from "../keys.js"
import { expectBalanced, metaFor, pairedSession, quoteAndStart, quoteFor, reportOf, type RunEnv } from "./run-store-contract.js"

/** `clockMovesKeys`: the env's clock also expires Redis keys (the twin); on a real Redis only the TTL can be read. */
export function runStoreEndContract(envOf: () => RunEnv, opts: { clockMovesKeys: boolean }): void {
  it("an ended session's runs stay readable for the hour it is kept: the run still going ends interrupted with its debit, nothing spendable is left, and no step writes again", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const done = await quoteAndStart(env, runs, sessionId, 60)
    await runs.report(sessionId, done.runId, reportOf(1, "done", 1))
    const going = await quoteAndStart(env, runs, sessionId, 30)
    await runs.report(sessionId, going.runId, reportOf(1, "working", 1))
    const quote = quoteFor(env, 10)
    await runs.putQuote(sessionId, quote)
    await runs.setPersonRun(sessionId, true)
    const endedAt = env.clock.now
    await sessions.end(sessionId, "closed_by_agent", "agent")

    const after = { afterEnd: true }
    expect(await runs.runOf(sessionId, done.runId, after)).toMatchObject({ state: "done", reserved: 60, reason: null })
    expect(await runs.runOf(sessionId, going.runId, after)).toMatchObject({ state: "interrupted", reason: "session_ended", reserved: 30, updatedAt: endedAt })
    expect(await runs.sessionRuns(sessionId, after)).toEqual({
      newest: { runId: going.runId, state: "interrupted" },
      active: null,
      personRun: false,
      limit: { set: false, credits: 0, spent: 0, left: 0 },
    })
    // Every read that is not asked for an ended session's records finds none.
    expect(await runs.runOf(sessionId, going.runId)).toBeNull()
    expect(await runs.quoteOf(sessionId, quote.quoteId)).toBeNull()
    expect(await runs.attributionOf(sessionId, going.runId)).toBeNull()
    await expectBalanced(env, sessions, sessionId, "after the end")

    // Nothing writes to them again.
    const before = await env.hgetall(sessions.keys.runs(sessionId))
    expect(before.limit).toBeUndefined()
    expect(Object.keys(before).filter((field) => field.startsWith("q:"))).toEqual([])
    expect(await runs.putQuote(sessionId, quote)).toBe("session_ended")
    expect(await runs.start(sessionId, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sessionId, quote) })).toEqual({ refused: "session_ended" })
    expect(await runs.allow(sessionId, 1_000, null)).toEqual({ refused: "session_ended" })
    expect(await runs.allow(sessionId, 1_000, going.runId)).toEqual({ refused: "session_ended" })
    expect(await runs.report(sessionId, going.runId, reportOf(2, "done", 1))).toEqual({ refused: "session_ended" })
    expect(await runs.answer(sessionId, going.runId, true)).toEqual({ refused: "session_ended" })
    expect(await runs.unanswer(sessionId, going.runId, "q1", "person")).toBe(0)
    expect(await runs.interrupt(sessionId, going.runId)).toBe("session_ended")
    expect(await runs.abort(sessionId, going.runId, "tab_not_connected", going.quote)).toBe("session_ended")
    expect(await runs.stopWaiting(sessionId, going.runId)).toBe("session_ended")
    expect(await runs.switchOff(sessionId)).toBe("session_ended")
    expect(await runs.setPersonRun(sessionId, false)).toBe("session_ended")
    expect(await env.hgetall(sessions.keys.runs(sessionId))).toEqual(before)

    // Kept exactly as long as the ended session itself.
    const ttl = await env.ttl(sessions.keys.runs(sessionId))
    expect(ttl).toBeGreaterThan(ENDED_KEEP_S - 5)
    expect(ttl).toBeLessThanOrEqual(ENDED_KEEP_S)
    expect(ttl).toBeLessThanOrEqual(await env.ttl(sessions.keys.session(sessionId)))
    // Read no more once the hour is up.
    env.clock.now = endedAt + ENDED_KEEP_S * 1000
    expect(await runs.runOf(sessionId, done.runId, after)).toBeNull()
    expect((await runs.sessionRuns(sessionId, after)).newest).toBeNull()
    if (opts.clockMovesKeys) expect((await env.dump()).filter((key) => key.endsWith(`runs:${sessionId}`))).toEqual([])
  })

  it("a session that ends by its lifetime keeps its runs' records for the hour too; one that never had a run makes none", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const created = await pairedSession(sessions)
    await runs.allow(created.sessionId, 100, null)
    const going = await quoteAndStart(env, runs, created.sessionId, 30)
    env.clock.now = created.expiresAt + 1
    // Reading it ends it (session_expired): its runs outlived its lifetime, to be read the hour after.
    expect((await sessions.load(created.sessionId))!.state).toBe("ended")
    expect(await runs.runOf(created.sessionId, going.runId, { afterEnd: true })).toMatchObject({ state: "interrupted", reason: "session_ended", reserved: 30 })

    const bare = await pairedSession(sessions)
    await sessions.end(bare.sessionId, "closed_by_agent", "agent")
    expect((await env.dump()).filter((key) => key.endsWith(`runs:${bare.sessionId}`))).toEqual([])
    expect(await runs.sessionRuns(bare.sessionId, { afterEnd: true })).toMatchObject({ newest: null })
  })

  it("a run is credited back on its decline only while it is still starting: waiting for the person it holds nothing, and once reported going it keeps its debit", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    const starting = await quoteAndStart(env, runs, sessionId, 30)
    expect(await runs.report(sessionId, starting.runId, reportOf(1, "declined", 0))).toEqual({ state: "kept" })
    expect((await runs.runOf(sessionId, starting.runId))!.reserved).toBe(0)
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(0)

    const reading = await quoteAndStart(env, runs, sessionId, 40)
    await runs.report(sessionId, reading.runId, reportOf(1, "reading", 0))
    await runs.report(sessionId, reading.runId, reportOf(2, "declined", 0))
    expect((await runs.runOf(sessionId, reading.runId))!).toMatchObject({ state: "declined", reserved: 40 })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(40)

    const waiting = await quoteAndStart(env, runs, sessionId, 90)
    expect(waiting.started).toMatchObject({ state: "awaiting_person" })
    await runs.report(sessionId, waiting.runId, reportOf(1, "declined", 0))
    expect((await runs.runOf(sessionId, waiting.runId))!).toMatchObject({ state: "declined", reserved: 0 })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(40)
    await expectBalanced(env, sessions, sessionId, "declines")
  })

  it("the agent's stop of a run waiting for the person ends it on the server and lets go of the tab; a run the person allowed first is left to the tab", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 10, null)
    const waiting = await quoteAndStart(env, runs, sessionId, 30)
    expect(waiting.started).toMatchObject({ state: "awaiting_person" })
    expect(await runs.stopWaiting(sessionId, waiting.runId)).toBe("stopped")
    expect((await runs.runOf(sessionId, waiting.runId))!).toMatchObject({ state: "stopped", reserved: 0 })
    expect(await runs.sessionRuns(sessionId)).toMatchObject({ active: null, limit: { spent: 0 } })
    // The person's Allow that comes after finds it ended: nothing is debited.
    expect(await runs.allow(sessionId, 100, waiting.runId)).toEqual({ refused: "not_awaiting", state: "stopped" })
    expect((await runs.sessionRuns(sessionId)).limit).toMatchObject({ credits: 10, spent: 0 })
    // The panel reporting the same end is kept; another end is not.
    expect(await runs.report(sessionId, waiting.runId, reportOf(1, "stopped", 0))).toEqual({ state: "kept" })
    expect(await runs.report(sessionId, waiting.runId, reportOf(2, "declined", 0))).toEqual({ state: "run_ended", ended: "stopped" })
    expect(await runs.stopWaiting(sessionId, waiting.runId)).toEqual({ kept: "stopped" })
    expect(await runs.stopWaiting(sessionId, newRunId())).toBe("run_not_found")

    // Allowed first: it is starting, debited, and the stop leaves it to the tab.
    const allowed = await quoteAndStart(env, runs, sessionId, 30)
    await runs.allow(sessionId, 100, allowed.runId)
    expect(await runs.stopWaiting(sessionId, allowed.runId)).toEqual({ kept: "starting" })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(30)
    await runs.report(sessionId, allowed.runId, reportOf(1, "stopped", 1))

    // The stop and the person's Allow at once: exactly one wins, and the limit holds what the winner says.
    for (let i = 0; i < 4; i++) {
      await runs.allow(sessionId, 0, null)
      const raced = await quoteAndStart(env, runs, sessionId, 20)
      expect(raced.started).toMatchObject({ state: "awaiting_person" })
      const spentBefore = (await runs.sessionRuns(sessionId)).limit.spent
      const [stopped, allowedNow] = await Promise.all([runs.stopWaiting(sessionId, raced.runId), runs.allow(sessionId, 1_000, raced.runId)])
      const state = (await runs.runOf(sessionId, raced.runId))!.state
      if (stopped === "stopped") {
        expect(state).toBe("stopped")
        expect(allowedNow).toEqual({ refused: "not_awaiting", state: "stopped" })
        expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(spentBefore)
      } else {
        expect(stopped).toEqual({ kept: "starting" })
        expect(allowedNow).toMatchObject({ state: "starting" })
        expect(state).toBe("starting")
        expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(spentBefore + 20)
        await runs.report(sessionId, raced.runId, reportOf(1, "stopped", 1))
      }
      await expectBalanced(env, sessions, sessionId, `race ${i}`)
    }
  })

  it("a quote given back to a run that never reached the tab is kept as the newest, within the most quotes kept", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 1_000, null)
    const unsent = await quoteAndStart(env, runs, sessionId, 30)
    const others = Array.from({ length: QUOTES_KEPT }, () => quoteFor(env, 5))
    for (const quote of others) expect(await runs.putQuote(sessionId, quote)).toBe("set")
    expect(await runs.abort(sessionId, unsent.runId, "tab_not_connected", unsent.quote)).toBe("aborted")
    const h = await env.hgetall(sessions.keys.runs(sessionId))
    const kept = Object.keys(h).filter((field) => field.startsWith("q:"))
    expect(kept).toHaveLength(QUOTES_KEPT)
    expect(h.qorder!.split(",")).toHaveLength(QUOTES_KEPT)
    expect(h.qorder!.split(",").at(-1)).toBe(unsent.quote.quoteId)
    // The oldest other quote went to make room.
    expect(await runs.quoteOf(sessionId, others[0]!.quoteId)).toBeNull()
    expect(await runs.quoteOf(sessionId, unsent.quote.quoteId)).toEqual(unsent.quote)
  })

  it("runs turned off end every run still going interrupted, keeping its debit, and free the tab; the person's own run is never touched; a session without runs is left as it is", async () => {
    const env = envOf()
    const { sessions, runs } = env.makeStores()
    const bare = await pairedSession(sessions)
    expect(await runs.switchOff(bare.sessionId)).toBe("none")
    expect((await env.dump()).filter((key) => key.endsWith(`runs:${bare.sessionId}`))).toEqual([])
    await sessions.end(bare.sessionId, "closed_by_agent", "agent")

    const { sessionId } = await pairedSession(sessions)
    await runs.allow(sessionId, 100, null)
    await runs.setPersonRun(sessionId, true)
    const going = await quoteAndStart(env, runs, sessionId, 60)
    await runs.report(sessionId, going.runId, reportOf(1, "working", 1))
    expect(await runs.switchOff(sessionId)).toEqual({ interrupted: [going.runId] })
    expect((await runs.runOf(sessionId, going.runId))!).toMatchObject({ state: "interrupted", reason: "runs_off", reserved: 60 })
    expect(await runs.sessionRuns(sessionId)).toMatchObject({ active: null, personRun: true, limit: { spent: 60 } })
    expect(await runs.switchOff(sessionId)).toBe("idle")
    // A run waiting for the person ends too, holding nothing.
    const waiting = await quoteAndStart(env, runs, sessionId, 90)
    expect(await runs.switchOff(sessionId)).toEqual({ interrupted: [waiting.runId] })
    expect((await runs.runOf(sessionId, waiting.runId))!).toMatchObject({ state: "interrupted", reason: "runs_off", reserved: 0 })
    expect((await runs.sessionRuns(sessionId)).limit.spent).toBe(60)
    await expectBalanced(env, sessions, sessionId, "runs off")
  })
}
