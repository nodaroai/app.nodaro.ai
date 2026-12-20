/**
 * What the export store promises — one export at a time per session, none
 * while an agent's run holds the tab, the account's hourly count, the person's
 * allowance kept for the session, a record's lifecycle, and the session's end
 * — run on the in-memory twin (`export-store.test.ts`) and on a real Redis
 * (`export-store.redis.test.ts`). Only the second proves the Lua: two starts
 * at once, and a script's mistake.
 */
import { expect, it } from "vitest"
import { EXPORT_SEQ_MAX, EXPORT_WAIT_S, EXPORTS_KEPT, EXPORTS_PER_HOUR, EXPORTS_UNANSWERED_MAX, newExportId, sha256Hex } from "../keys.js"
import type { ExportMeta, ExportReport, ExportStore } from "../export-store.js"
import type { RunStore } from "../run-store.js"
import type { SessionStore } from "../sessions.js"
import { metaFor, quoteFor, type RunEnv } from "./run-store-contract.js"

export interface ExportEnv {
  makeStores(): { sessions: SessionStore; exports: ExportStore; runs: RunStore }
  clock: { now: number }
  /** Sets one field of a hash as it is, bypassing the store. */
  hset(key: string, field: string, value: string): Promise<void>
  /** The key the runs of `sessionId` are kept under. */
  runsKey(sessionId: string): string
  /** The key the exports of `sessionId` are kept under. */
  exportsKey(sessionId: string): string
}

const ME = "00000000-0000-4000-8000-000000000001"
const PROJECT = "00000000-0000-4000-8000-0000000000a1"

async function paired(sessions: SessionStore, userId = ME) {
  const created = await sessions.create({ userId, appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT })
  await sessions.pair({ tokenHash: sha256Hex(created.token), userId, projectId: PROJECT, editorReady: true, commandKinds: ["export_start"] })
  return created.sessionId
}

const metaOf = (env: ExportEnv, sessionId: string, userId = ME): ExportMeta => ({
  exportId: newExportId(),
  expectRevision: 7,
  settings: { size: "project", quality: "high" },
  projectId: PROJECT,
  by: { sessionId, userId, appId: "app-1", clientName: "Example App" },
  createdAt: env.clock.now,
})

const report = (seq: number, state: ExportReport["state"], extra: Partial<ExportReport> = {}): ExportReport => ({ seq, state, progress: null, reason: null, by: null, result: null, ...extra })
const resultWith = (assetId: string) => ({ asset: { assetId, name: "v.mp4", bytes: 1, seconds: 1, width: 2, height: 2 }, version: null, versionNote: "not_saved" })

export function exportStoreContract(makeEnv: () => ExportEnv): void {
  it("keeps the panel's first report (seq 1), and answers one no newer than the last with the seq kept", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    expect(await exports.report(sid, meta.exportId, report(1, "declined", { by: "person" }))).toEqual({ state: "kept" })
    expect(await exports.exportOf(sid, meta.exportId)).toMatchObject({ state: "declined", seq: 1 })
    const other = await paired(sessions)
    const going = metaOf(env, other)
    await exports.start(other, going)
    await exports.allow(other, going.exportId)
    expect(await exports.report(other, going.exportId, report(4, "uploading"))).toEqual({ state: "kept" })
    expect(await exports.report(other, going.exportId, report(4, "uploading"))).toEqual({ state: "stale", newest: 4 })
    // An end below the seq kept is not lost silently: the answer names the seq to send it above.
    expect(await exports.report(other, going.exportId, report(2, "failed", { reason: "upload_failed" }))).toEqual({ state: "stale", newest: 4 })
    expect(await exports.report(other, going.exportId, report(5, "failed", { reason: "upload_failed" }))).toEqual({ state: "kept" })
  })

  it("answers a stale report with the seq kept exactly, at the bound and past what a number prints whole", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    await exports.allow(sid, meta.exportId)
    expect(await exports.report(sid, meta.exportId, report(EXPORT_SEQ_MAX, "rendering"))).toEqual({ state: "kept" })
    expect(await exports.report(sid, meta.exportId, report(5, "uploading"))).toEqual({ state: "stale", newest: EXPORT_SEQ_MAX })
    // A seq written by something else (an older process): read back as stored, never as Lua prints a large number.
    await env.hset(env.exportsKey(sid), `x:${meta.exportId}:seq`, "123456789012345")
    expect(await exports.report(sid, meta.exportId, report(5, "uploading"))).toEqual({ state: "stale", newest: 123456789012345 })
  })

  it(`after ${EXPORTS_UNANSWERED_MAX} asks the person never answered (cancelled by the agent while waiting, or expired) the session's exports are refused`, async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const cancelled = metaOf(env, sid)
    await exports.start(sid, cancelled)
    expect(await exports.report(sid, cancelled.exportId, report(1, "cancelled", { by: "agent" }))).toEqual({ state: "kept" })
    const expired = metaOf(env, sid)
    await exports.start(sid, expired)
    env.clock.now += EXPORT_WAIT_S * 1000
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ refused: "exports_unanswered" })
    expect((await exports.exportOf(sid, expired.exportId))?.state).toBe("expired")
    // Another session asks again.
    const fresh = await paired(sessions)
    expect(await exports.start(fresh, metaOf(env, fresh))).toMatchObject({ state: "awaiting_person" })
  })

  it("an answer, a decline for the person's own run, a cancel once going and a switch-off are not unanswered asks", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const busy = metaOf(env, sid)
    await exports.start(sid, busy)
    await exports.report(sid, busy.exportId, report(1, "declined", { by: "person", reason: "person_busy" }))
    const allowed = metaOf(env, sid)
    await exports.start(sid, allowed)
    await exports.allow(sid, allowed.exportId)
    await exports.report(sid, allowed.exportId, report(1, "cancelled", { by: "agent" }))
    const off = metaOf(env, sid)
    await exports.start(sid, off)
    await exports.switchOff(sid)
    const person = metaOf(env, sid)
    await exports.start(sid, person)
    await exports.report(sid, person.exportId, report(1, "cancelled", { by: "person" }))
    expect(await exports.start(sid, metaOf(env, sid))).toMatchObject({ state: "awaiting_person" })
  })

  it("a Not now that arrives after the person's ten minutes reads as expired, and refuses nothing later", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    env.clock.now += EXPORT_WAIT_S * 1000
    expect(await exports.report(sid, meta.exportId, report(1, "declined", { by: "person" }))).toEqual({ state: "export_ended", ended: "expired" })
    expect(await exports.start(sid, metaOf(env, sid))).toMatchObject({ state: "awaiting_person" })
  })

  it("after the person's Not now the session's exports are refused; a decline for their own run, or an expiry, refuses nothing", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const busy = await paired(sessions)
    const first = metaOf(env, busy)
    await exports.start(busy, first)
    await exports.report(busy, first.exportId, report(1, "declined", { by: "person", reason: "person_busy" }))
    expect(await exports.start(busy, metaOf(env, busy))).toMatchObject({ state: "awaiting_person" })
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    await exports.report(sid, meta.exportId, report(1, "declined", { by: "person" }))
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ refused: "exports_declined" })
    // Another session of the same person may ask again.
    const fresh = await paired(sessions)
    expect(await exports.start(fresh, metaOf(env, fresh))).toMatchObject({ state: "awaiting_person" })
  })

  it(`an export waiting for the person ${EXPORT_WAIT_S / 60} minutes ends expired and frees the slot, without a decline's block`, async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    env.clock.now += EXPORT_WAIT_S * 1000 - 1
    await exports.expireDue(sid)
    expect((await exports.exportOf(sid, meta.exportId))?.state).toBe("awaiting_person")
    env.clock.now += 1
    expect(await exports.allow(sid, meta.exportId)).toEqual({ refused: "not_waiting", state: "expired" })
    expect(await exports.exportOf(sid, meta.exportId)).toMatchObject({ state: "expired", reason: "not_answered" })
    expect((await exports.sessionExports(sid)).allowed).toBe(false)
    const next = metaOf(env, sid)
    expect(await exports.start(sid, next)).toEqual({ state: "awaiting_person" })
    // A start expires a due one itself (the second unanswered ask, so this start is refused).
    env.clock.now += EXPORT_WAIT_S * 1000
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ refused: "exports_unanswered" })
    expect((await exports.exportOf(sid, next.exportId))?.state).toBe("expired")
  })

  it("turning exports off interrupts the ones going and takes the person's allowance away", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    await exports.allow(sid, meta.exportId)
    expect(await exports.switchOff(sid)).toEqual([meta.exportId])
    expect(await exports.exportOf(sid, meta.exportId)).toMatchObject({ state: "interrupted", reason: "export_off" })
    expect(await exports.sessionExports(sid)).toMatchObject({ active: null, allowed: false })
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ state: "awaiting_person" })
  })

  it("a Media file is the result of one export only", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const asset = "00000000-0000-4000-8000-0000000000f9"
    const a = metaOf(env, sid)
    await exports.start(sid, a)
    await exports.allow(sid, a.exportId)
    expect(await exports.report(sid, a.exportId, report(1, "done", { result: resultWith(asset) }))).toEqual({ state: "kept" })
    const other = await paired(sessions)
    const b = metaOf(env, other)
    await exports.start(other, b)
    await exports.allow(other, b.exportId)
    expect(await exports.report(other, b.exportId, report(1, "done", { result: resultWith(asset) }))).toEqual({ state: "asset_claimed" })
    expect((await exports.exportOf(other, b.exportId))?.state).toBe("starting")
  })

  it("an agent's run cannot start while an export holds the tab, and can once it waited past its time", async () => {
    const env = makeEnv()
    const { sessions, exports, runs } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    const runEnv = env as unknown as RunEnv
    const quote = quoteFor(runEnv, 0)
    expect(await runs.putQuote(sid, quote)).toBe("set")
    expect(await runs.start(sid, { quoteId: quote.quoteId, planHash: quote.planHash, meta: metaFor(sid, quote) })).toEqual({ refused: "export_busy", exportId: meta.exportId })
    env.clock.now += EXPORT_WAIT_S * 1000
    const later = quoteFor(runEnv, 0)
    expect(await runs.putQuote(sid, later)).toBe("set")
    expect(await runs.start(sid, { quoteId: later.quoteId, planHash: later.planHash, meta: metaFor(sid, later) })).toMatchObject({ state: "starting" })
  })

  it("waits for the person until they allowed exports for the session; the Allow starts that export and holds for the next", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const first = metaOf(env, sid)
    expect(await exports.start(sid, first)).toEqual({ state: "awaiting_person" })
    expect(await exports.allow(sid, first.exportId)).toEqual({ state: "starting" })
    expect(await exports.allow(sid, first.exportId)).toEqual({ refused: "not_waiting", state: "starting" })
    expect(await exports.report(sid, first.exportId, { seq: 1, state: "done", progress: 1, reason: null, by: null, result: null })).toEqual({ state: "kept" })
    const second = metaOf(env, sid)
    expect(await exports.start(sid, second)).toEqual({ state: "starting" })
    expect((await exports.sessionExports(sid)).allowed).toBe(true)
  })

  it("two starts at once: exactly one wins, the other names it", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const [a, b] = [metaOf(env, sid), metaOf(env, sid)]
    const results = await Promise.all([exports.start(sid, a), exports.start(sid, b)])
    const won = results.filter((r) => "state" in r)
    expect(won).toHaveLength(1)
    const lost = results.find((r) => "refused" in r) as { refused: string; exportId: string }
    expect(lost.refused).toBe("export_busy")
    expect([a.exportId, b.exportId]).toContain(lost.exportId)
  })

  it("refuses while an agent's run holds the tab", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    await env.hset(env.runsKey(sid), "active", "run_x")
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ refused: "run_busy", runId: "run_x" })
  })

  it(`counts at most ${EXPORTS_PER_HOUR} starts an hour per account, across sessions; a refused start and a refunded one are not counted`, async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const other = await paired(sessions)
    for (let i = 0; i < EXPORTS_PER_HOUR; i += 1) {
      const s = i % 2 === 0 ? sid : other
      const meta = metaOf(env, s)
      expect(await exports.start(s, meta)).toMatchObject({ state: "awaiting_person" })
      // A start refused for the busy slot is not counted.
      expect(await exports.start(s, metaOf(env, s))).toMatchObject({ refused: "export_busy" })
      expect(await exports.end(s, meta.exportId, "failed", "render_failed", { refund: i === 0 })).toBe("done")
    }
    // One was given back: one more fits, then none.
    const last = metaOf(env, sid)
    expect(await exports.start(sid, last)).toMatchObject({ state: "awaiting_person" })
    expect(await exports.end(sid, last.exportId, "failed", "render_failed")).toBe("done")
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ refused: "exports_rate_limited" })
  })

  it("keeps the newest report only, never one past an end, and never moves an export waiting for the person to going", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    expect(await exports.report(sid, meta.exportId, { seq: 1, state: "rendering", progress: 0.1, reason: null, by: null, result: null })).toEqual({ state: "not_allowed" })
    await exports.allow(sid, meta.exportId)
    expect(await exports.report(sid, meta.exportId, { seq: 4, state: "uploading", progress: 0.3, reason: null, by: null, result: null })).toEqual({ state: "kept" })
    expect(await exports.report(sid, meta.exportId, { seq: 2, state: "rendering", progress: 0.9, reason: null, by: null, result: null })).toEqual({ state: "stale", newest: 4 })
    const result = { asset: { assetId: "a", name: "v.mp4", bytes: 1, seconds: 2, width: 3, height: 4 }, version: { number: 5 }, versionNote: null }
    expect(await exports.report(sid, meta.exportId, { seq: 5, state: "done", progress: 1, reason: null, by: null, result })).toEqual({ state: "kept" })
    expect(await exports.report(sid, meta.exportId, { seq: 6, state: "failed", progress: null, reason: "upload_failed", by: null, result: null })).toEqual({ state: "export_ended", ended: "done" })
    const record = await exports.exportOf(sid, meta.exportId)
    expect(record).toMatchObject({ state: "done", progress: 1, seq: 5, result, meta: { expectRevision: 7, settings: { size: "project", quality: "high" } } })
    expect((await exports.sessionExports(sid)).active).toBeNull()
    expect(await exports.end(sid, meta.exportId, "interrupted", "tab_lost")).toEqual({ kept: "done" })
  })

  it("the session's end interrupts a going export, drops the allowance, and keeps the record read-only", async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const meta = metaOf(env, sid)
    await exports.start(sid, meta)
    await exports.allow(sid, meta.exportId)
    await sessions.end(sid, "closed_by_agent", "agent")
    expect(await exports.exportOf(sid, meta.exportId)).toBeNull()
    expect(await exports.exportOf(sid, meta.exportId, { afterEnd: true })).toMatchObject({ state: "interrupted", reason: "session_ended" })
    expect(await exports.sessionExports(sid, { afterEnd: true })).toMatchObject({ newest: { exportId: meta.exportId, state: "interrupted" }, active: null, allowed: false })
    expect(await exports.report(sid, meta.exportId, { seq: 9, state: "done", progress: 1, reason: null, by: null, result: null })).toEqual({ refused: "session_ended" })
    expect(await exports.start(sid, metaOf(env, sid))).toEqual({ refused: "session_ended" })
  })

  it(`keeps the newest ${EXPORTS_KEPT} records, dropping only ended ones`, async () => {
    const env = makeEnv()
    const { sessions, exports } = env.makeStores()
    const sid = await paired(sessions)
    const ids: string[] = []
    for (let i = 0; i < EXPORTS_KEPT + 2; i += 1) {
      const meta = metaOf(env, sid)
      ids.push(meta.exportId)
      // The hourly count is not what this case is about: each start is given back.
      expect(await exports.start(sid, meta)).toMatchObject({ state: expect.any(String) })
      await exports.end(sid, meta.exportId, "failed", "render_failed", { refund: true })
    }
    expect(await exports.exportOf(sid, ids[0]!)).toBeNull()
    expect(await exports.exportOf(sid, ids[1]!)).toBeNull()
    expect(await exports.exportOf(sid, ids.at(-1)!)).toMatchObject({ state: "failed" })
  })
}
