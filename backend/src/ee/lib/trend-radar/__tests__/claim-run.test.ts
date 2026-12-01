/**
 * Which run to make (claim-run.ts): the tick continues today's run whose
 * heartbeat stopped, up to RUN_RESUMES_MAX times, then closes it and says so
 * on Slack; a run alive elsewhere is left alone; a new run opens only when
 * due and claims the day once. "Run now" continues a stale run of today or
 * opens a new one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { OpenRun } from "../open-run.js"

const mem = vi.hoisted(() => ({
  open: null as OpenRun | null,
  due: true,
  dayClaimed: false,
  liveElsewhere: false,
  closed: [] as Array<{ run: OpenRun; lastRun: Record<string, unknown> }>,
  released: [] as OpenRun[],
  settings: { searchesDate: "2026-11-02" as string | null, searchesToday: 40, alerts: { slackNewCandidate: true, slackDailySummary: false } },
}))

vi.mock("../open-run.js", () => ({
  RUN_RESUMES_MAX: 5,
  isStale: (run: OpenRun, now: Date) => !run.beatAt || Date.parse(run.beatAt) < now.getTime() - 5 * 60_000,
  readOpenRun: vi.fn(async () => mem.open),
  openRun: vi.fn(async (day: string, now: Date, searchesBefore: number) =>
    mem.liveElsewhere ? null : { id: "new", day, startedAt: now.toISOString(), beatAt: now.toISOString(), resumes: 0, searchesBefore },
  ),
  resumeRun: vi.fn(async (run: OpenRun, now: Date, resumes: number) => ({ ...run, id: "resumed", beatAt: now.toISOString(), resumes })),
  closeRun: vi.fn(async (run: OpenRun, lastRun: Record<string, unknown>) => {
    mem.closed.push({ run, lastRun })
    return true
  }),
  releaseRun: vi.fn(async (run: OpenRun) => {
    mem.released.push(run)
  }),
}))
vi.mock("../run.js", () => ({
  notifyFounder: vi.fn(async () => undefined),
  runDue: vi.fn(() => mem.due),
}))
vi.mock("../store.js", () => ({
  readSettings: vi.fn(async () => ({ ...mem.settings })),
  claimRunDay: vi.fn(async () => {
    if (mem.dayClaimed) return false
    mem.dayClaimed = true
    return true
  }),
}))

import { INTERRUPTED_STOP, claimAskedRun, claimDueRun } from "../claim-run.js"

const now = new Date("2026-11-02T05:00:00Z") // 07:00 Israel time
const stale = "2026-11-02T04:30:00Z"
const fresh = "2026-11-02T04:59:00Z"
const openOn = (day: string, beatAt: string, resumes = 0): OpenRun => ({ id: "old", day, startedAt: "2026-11-02T04:00:00Z", beatAt, resumes, searchesBefore: 10 })

beforeEach(() => {
  mem.open = null
  mem.due = true
  mem.dayClaimed = false
  mem.liveElsewhere = false
  mem.closed = []
  mem.released = []
})

describe("claimDueRun", () => {
  it("opens a new run when due and claims the day once", async () => {
    const next = await claimDueRun(now)
    expect(next).toMatchObject({ resumed: false, run: { id: "new", day: "2026-11-02", searchesBefore: 40 } })
    expect(mem.dayClaimed).toBe(true)
  })

  it("makes nothing when not due", async () => {
    mem.due = false
    expect(await claimDueRun(now)).toBeNull()
  })

  it("releases the run it opened when the day was claimed already", async () => {
    mem.dayClaimed = true
    expect(await claimDueRun(now)).toBeNull()
    expect(mem.released.map((r) => r.id)).toEqual(["new"])
  })

  it("leaves a run that is alive elsewhere alone", async () => {
    mem.open = openOn("2026-11-02", fresh)
    expect(await claimDueRun(now)).toBeNull()
    expect(mem.closed).toEqual([])
  })

  it("continues today's run whose heartbeat stopped, counting the resume", async () => {
    mem.open = openOn("2026-11-02", stale, 2)
    const next = await claimDueRun(now)
    expect(next).toMatchObject({ resumed: true, run: { id: "resumed", resumes: 3, startedAt: "2026-11-02T04:00:00Z" } })
  })

  it("closes today's run after the last resume, says so, and does not start another today", async () => {
    mem.open = openOn("2026-11-02", stale, 5)
    const notify = vi.fn(async () => undefined)
    expect(await claimDueRun(now, notify)).toBeNull()
    expect(mem.closed).toHaveLength(1)
    expect(mem.closed[0]!.lastRun).toMatchObject({ stoppedEarly: INTERRUPTED_STOP, searchesUsed: 30, at: "2026-11-02T04:00:00Z" })
    expect(notify).toHaveBeenCalledOnce()
  })

  it("closes a stale run of an earlier day and opens today's", async () => {
    mem.open = openOn("2026-11-01", stale)
    const next = await claimDueRun(now, async () => undefined)
    expect(mem.closed).toHaveLength(1)
    // The day's counter is today's, so none of it was the earlier day's run.
    expect(mem.closed[0]!.lastRun.searchesUsed).toBe(0)
    expect(next).toMatchObject({ resumed: false, run: { id: "new" } })
  })
})

describe("claimAskedRun", () => {
  it("continues a stale run of today without counting a resume", async () => {
    mem.open = openOn("2026-11-02", stale, 5)
    expect(await claimAskedRun(now)).toMatchObject({ resumed: true, run: { id: "resumed", resumes: 0 } })
  })

  it("opens a new run otherwise, and none while one is alive", async () => {
    expect(await claimAskedRun(now)).toMatchObject({ resumed: false, run: { id: "new" } })
    mem.liveElsewhere = true
    expect(await claimAskedRun(now)).toBeNull()
  })
})
