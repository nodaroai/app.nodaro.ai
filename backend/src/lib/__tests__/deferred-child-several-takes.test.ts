import { describe, it, expect, vi, beforeEach } from "vitest"
import { FakeDb } from "./helpers/fake-jobs-db.js"

/**
 * A run that delivers SEVERAL held takes (Video Remake's long clip: one engine
 * take a part, joined; decided 2026-11-27). Its completion names the takes it
 * delivered (`__deliveredTakes`); the sweep then charges exactly those and
 * releases every other held take — never one it did not name. A long clip's
 * completion that names none is never guessed at: nothing is settled, and its
 * held takes are released 12 hours after they completed. Every other run keeps
 * the one-take rule exactly. A delete of such a run before the sweep acts
 * decides its takes the same way (a named take charged, every other released).
 */

const db = vi.hoisted(() => ({ current: null as unknown as { from: (t: string) => unknown } }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => db.current.from(t) } }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  hasCredits: () => true,
}))
const money = vi.hoisted(() => ({ commitJobCredits: vi.fn(), refundLoopTrimAddon: vi.fn(), refundCredits: vi.fn() }))
vi.mock("@/workers/shared.js", () => ({ commitJobCredits: money.commitJobCredits, refundLoopTrimAddon: money.refundLoopTrimAddon }))
vi.mock("@/ee/billing/credits.js", () => ({ CreditsService: { refundCredits: money.refundCredits } }))

import { DEFERRED_CHILD_SWEEP, deliveredTakesOf, planListedRun, sweepDeferredChildSettlements } from "../deferred-child-settlement-sweep.js"
import { DELIVERED_HELD_CHILDREN_OUTPUT_KEY, DELIVERED_TAKES_OUTPUT_KEY } from "../deferred-child-request.js"
import { releaseHeldChildrenBeforeDelete } from "../deferred-child-delete.js"

const NOW = Date.parse("2026-11-27T12:00:00.000Z")
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const MIN = 60_000
const HOUR = 60 * MIN

/** A long clip's part plan as the route stores it hidden in the job's input (three parts of 20 s). */
const LONG_CLIP = { v: 1, sourceSec: 60, videoSec: 60, fps: 24, byFrame: true, parts: [0, 1, 2].map((k) => ({ startFrame: k * 480, frames: 480 })) }

let fake: FakeDb
let n = 0
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`

function parent(status: string, completedAgoMs: number | null, opts: { output?: Record<string, unknown>; longClip?: boolean } = {}): string {
  const pid = id()
  fake.tables.jobs!.push({
    id: pid, status, user_id: "u", workflow_id: null, parent_job_id: null,
    completed_at: completedAgoMs === null ? null : ago(completedAgoMs),
    input_data: opts.longClip ? { __longClip: LONG_CLIP } : { videoUrl: "https://x/src.mp4" },
    output_data: opts.output ?? null,
  })
  return pid
}

/** A held child of `parentId`: an engine take, or an upscale (`rule: "delivered"`). */
function child(parentId: string, completedAgoMs: number, opts: { upscale?: boolean; state?: string; open?: boolean; logStatus?: string } = {}): string {
  const cid = id()
  fake.tables.jobs!.push({
    id: cid,
    status: "completed",
    input_data: { __deferSettlement: true, ...(opts.upscale ? { __deferSettlementRule: "delivered" } : {}) },
    user_id: "u",
    parent_job_id: parentId,
    workflow_id: null,
    workflow_execution_id: null,
    completed_at: ago(completedAgoMs),
    credits_actual: 40,
    billing_force_refund: false,
    held_completion_fields: {
      deferredSettlement: {
        version: 1, state: opts.state ?? "held", open: opts.open ?? true, commit: {}, providerCost: 0.5, deferredAt: ago(completedAgoMs),
        ...(opts.upscale ? { rule: "delivered" } : {}),
      },
    },
  })
  fake.tables.usage_logs!.push({ id: id(), job_id: cid, status: opts.logStatus ?? "reserved", credits_used: 40 })
  return cid
}

const logOf = (jobId: string) => fake.tables.usage_logs!.find((l) => l.job_id === jobId)!.status
const logIdOf = (jobId: string) => fake.tables.usage_logs!.find((l) => l.job_id === jobId)!.id
const takes = (...ids: string[]) => ({ videoUrl: "https://x/v.mp4", [DELIVERED_TAKES_OUTPUT_KEY]: ids })
/** The parent's output, written after its children exist (the completion names them). */
const complete = (parentId: string, output: Record<string, unknown>) => {
  fake.row("jobs", parentId)!.output_data = output
}

beforeEach(() => {
  vi.clearAllMocks()
  fake = new FakeDb()
  db.current = fake
  money.commitJobCredits.mockImplementation(async (usageLogId: string) => {
    const l = fake.row("usage_logs", usageLogId)
    if (l?.status === "reserved") l.status = "committed"
  })
  money.refundCredits.mockImplementation(async (usageLogId: string) => {
    const l = fake.row("usage_logs", usageLogId)
    if (l?.status === "reserved") l.status = "refunded"
  })
})

const run = (at: number = NOW) => sweepDeferredChildSettlements(new Date(at))
const alerts = () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
  return { count: () => spy.mock.calls.filter(([m]) => String(m).startsWith("[ALERT]")).length, restore: () => spy.mockRestore() }
}
const committedLogs = () => money.commitJobCredits.mock.calls.map(([logId]) => logId)

describe("deliveredTakesOf / planListedRun", () => {
  it("reads the completion's list (strings only); no list, or not an array: null", () => {
    expect([...deliveredTakesOf({ [DELIVERED_TAKES_OUTPUT_KEY]: ["a", "", 7, "b"] })!]).toEqual(["a", "b"])
    expect([...deliveredTakesOf({ [DELIVERED_TAKES_OUTPUT_KEY]: [] })!]).toEqual([])
    expect(deliveredTakesOf({ videoUrl: "x" })).toBeNull()
    expect(deliveredTakesOf({ [DELIVERED_TAKES_OUTPUT_KEY]: "a" })).toBeNull()
    expect(deliveredTakesOf({ [DELIVERED_HELD_CHILDREN_OUTPUT_KEY]: ["a"] })).toBeNull()
    expect(deliveredTakesOf(null)).toBeNull()
    expect(deliveredTakesOf(["a"])).toBeNull()
  })

  it("settles exactly the named held takes and releases the rest", () => {
    expect(planListedRun(new Set(["a", "c"]), ["a", "b", "c", "d"])).toEqual({ settle: ["a", "c"], release: ["b", "d"], alert: true })
    expect(planListedRun(new Set([]), ["a"])).toEqual({ settle: [], release: ["a"], alert: true })
    expect(planListedRun(new Set(["a"]), [])).toEqual({ settle: [], release: [], alert: false })
  })
})

describe("a long clip whose completion names the takes it delivered", () => {
  it("every part delivered, the run's own settles lost: the sweep settles every part's take and releases none", async () => {
    const a = alerts()
    const p = parent("completed", 15 * MIN, { longClip: true })
    const parts = [child(p, 40 * MIN), child(p, 35 * MIN), child(p, 30 * MIN)]
    complete(p, takes(...parts))
    const r = await run()
    expect(r).toMatchObject({ settled: 3, released: 0, errors: 0 })
    for (const t of parts) expect(logOf(t)).toBe("committed")
    expect(money.refundCredits).not.toHaveBeenCalled()
    expect(a.count()).toBe(1)
    a.restore()
  })

  it("the old one-take rule would have released two delivered parts here (the under-charge this fixes)", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true })
    const settledByRun = child(p, 40 * MIN, { state: "settled", open: false, logStatus: "committed" })
    const lost = [child(p, 35 * MIN), child(p, 30 * MIN)]
    complete(p, takes(settledByRun, ...lost))
    const a = alerts()
    await run()
    a.restore()
    // A sibling already settled no longer means "release the rest": the list decides.
    for (const t of lost) expect(logOf(t)).toBe("committed")
    expect(money.refundCredits).not.toHaveBeenCalled()
  })

  it("delivered in part: the delivered parts' takes are settled, the failed and later parts' released — never settled", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true })
    const part1 = child(p, 50 * MIN)
    // Parts 2 and 3 rendered but were not delivered; part 3 is the most recently completed (the one-take rule's pick).
    const part2 = child(p, 40 * MIN)
    const part3 = child(p, 20 * MIN)
    complete(p, { ...takes(part1), partial: { parts: { delivered: 1, planned: 3 } } })
    const a = alerts()
    const r = await run()
    a.restore()
    expect(r).toMatchObject({ settled: 1, released: 2 })
    expect(logOf(part1)).toBe("committed")
    expect(logOf(part2)).toBe("refunded")
    expect(logOf(part3)).toBe("refunded")
    expect(committedLogs()).toEqual([logIdOf(part1)])
    expect(fake.row("jobs", part3)!.credits_actual).toBe(0)
  })

  it("a part retried: of its several held takes, only the one delivered is settled", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true })
    const part1 = child(p, 60 * MIN)
    const part2First = child(p, 55 * MIN)
    const part2Retry = child(p, 30 * MIN)
    const part3 = child(p, 40 * MIN)
    complete(p, takes(part1, part2Retry, part3))
    const a = alerts()
    await run()
    a.restore()
    expect(logOf(part1)).toBe("committed")
    expect(logOf(part2Retry)).toBe("committed")
    expect(logOf(part3)).toBe("committed")
    expect(logOf(part2First)).toBe("refunded")
    expect(committedLogs().sort()).toEqual([logIdOf(part1), logIdOf(part2Retry), logIdOf(part3)].sort())
  })

  it("an empty list: every held take is released", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true })
    const t = child(p, 30 * MIN)
    complete(p, takes())
    const a = alerts()
    await run()
    a.restore()
    expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("running twice settles nothing twice: the second pass reads nothing open", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true })
    const part1 = child(p, 40 * MIN)
    const part2 = child(p, 30 * MIN)
    const undelivered = child(p, 20 * MIN)
    complete(p, takes(part1, part2))
    const a = alerts()
    const first = await run()
    const second = await run()
    a.restore()
    expect(first).toMatchObject({ settled: 2, released: 1 })
    expect(second).toEqual({ scanned: 0, settled: 0, released: 0, healed: 0, errors: 0 })
    expect(money.commitJobCredits).toHaveBeenCalledTimes(2)
    expect(money.refundCredits).toHaveBeenCalledTimes(1)
    expect(logOf(undelivered)).toBe("refunded")
  })

  it("waits out the grace period like every completed run", async () => {
    const p = parent("completed", 2 * MIN, { longClip: true })
    const t = child(p, 5 * MIN)
    complete(p, takes(t))
    await run()
    expect(logOf(t)).toBe("reserved")
  })

  it("a run that FAILED with a list in its output: every held take is released, none settled (the list is a completion's only)", async () => {
    const p = parent("failed", 15 * MIN, { longClip: true })
    const t = child(p, 30 * MIN)
    complete(p, takes(t))
    await run()
    expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("its upscale is decided by its own list, never pooled with the takes", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true })
    const part1 = child(p, 50 * MIN)
    const part2 = child(p, 45 * MIN)
    const upscale = child(p, 20 * MIN, { upscale: true })
    complete(p, { ...takes(part1, part2), [DELIVERED_HELD_CHILDREN_OUTPUT_KEY]: [upscale] })
    const a = alerts()
    await run()
    a.restore()
    expect([part1, part2, upscale].map(logOf)).toEqual(["committed", "committed", "committed"])
    // …and a take named only in the upscale's list is never charged as a take.
    const q = parent("completed", 15 * MIN, { longClip: true })
    const take = child(q, 40 * MIN)
    complete(q, { ...takes(), [DELIVERED_HELD_CHILDREN_OUTPUT_KEY]: [take] })
    const b = alerts()
    await run()
    b.restore()
    expect(logOf(take)).toBe("refunded")
  })
})

describe("a long clip whose completion names none (an engine from before the list)", () => {
  it("nothing is settled or released before 12 hours; then each held take is released, uncharged, with an alert", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true, output: { videoUrl: "https://x/v.mp4" } })
    const parts = [child(p, 40 * MIN), child(p, 30 * MIN), child(p, 20 * MIN)]
    const quiet = alerts()
    expect(await run()).toMatchObject({ settled: 0, released: 0 })
    expect(quiet.count()).toBe(0)
    quiet.restore()
    for (const t of parts) expect(logOf(t)).toBe("reserved")

    const later = alerts()
    const r = await run(NOW + DEFERRED_CHILD_SWEEP.longParentMs)
    expect(r).toMatchObject({ settled: 0, released: 3 })
    expect(later.count()).toBe(3)
    later.restore()
    for (const t of parts) expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a list that is not an array counts as none", async () => {
    const p = parent("completed", 15 * MIN, { longClip: true, output: { [DELIVERED_TAKES_OUTPUT_KEY]: "all" } })
    const t = child(p, 20 * MIN)
    await run()
    expect(logOf(t)).toBe("reserved")
    const a = alerts()
    await run(NOW + 13 * HOUR)
    a.restore()
    expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a preview never runs in parts: its run keeps the one-take rule", async () => {
    const pid = id()
    fake.tables.jobs!.push({
      id: pid, status: "completed", user_id: "u", workflow_id: null, parent_job_id: null, completed_at: ago(15 * MIN),
      input_data: { __longClip: LONG_CLIP, preview: true }, output_data: { videoUrl: "https://x/v.mp4" },
    })
    const t = child(pid, 20 * MIN)
    await run()
    expect(logOf(t)).toBe("committed")
  })
})

describe("every other run: the one-take rule, unchanged", () => {
  it("one held take: settled, quietly", async () => {
    const a = alerts()
    const t = child(parent("completed", 15 * MIN, { output: { videoUrl: "https://x/v.mp4" } }), 20 * MIN)
    expect((await run()).settled).toBe(1)
    expect(logOf(t)).toBe("committed")
    expect(a.count()).toBe(0)
    a.restore()
  })

  it("several held, none settled: the latest settled, the rest released", async () => {
    const p = parent("completed", 15 * MIN, { output: { videoUrl: "https://x/v.mp4" } })
    const older = child(p, 40 * MIN)
    const latest = child(p, 20 * MIN)
    const a = alerts()
    expect(await run()).toMatchObject({ settled: 1, released: 1 })
    a.restore()
    expect(logOf(latest)).toBe("committed")
    expect(logOf(older)).toBe("refunded")
  })

  it("a sibling already settled: every take still held released", async () => {
    const p = parent("completed", 15 * MIN, { output: { videoUrl: "https://x/v.mp4" } })
    child(p, 30 * MIN, { state: "settled", open: false, logStatus: "committed" })
    const discarded = child(p, 40 * MIN)
    const a = alerts()
    await run()
    a.restore()
    expect(logOf(discarded)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a run whose completion lists only its upscale (`__deliveredHeldChildren`): its engine take still settled by the one-take rule", async () => {
    const p = parent("completed", 15 * MIN)
    const take = child(p, 40 * MIN)
    const upscale = child(p, 20 * MIN, { upscale: true })
    complete(p, { videoUrl: "https://x/v.mp4", [DELIVERED_HELD_CHILDREN_OUTPUT_KEY]: [] })
    const a = alerts()
    await run()
    a.restore()
    expect(logOf(take)).toBe("committed")
    expect(logOf(upscale)).toBe("refunded")
  })

  it("no output at all: as before", async () => {
    const t = child(parent("completed", 15 * MIN), 20 * MIN)
    await run()
    expect(logOf(t)).toBe("committed")
  })
})

describe("a delete before the sweep acts decides the takes as the sweep does", () => {
  it("a long clip that named its takes: the delivered parts settled, every other take released", async () => {
    const p = parent("completed", 3 * MIN, { longClip: true })
    const part1 = child(p, 20 * MIN)
    const part2First = child(p, 15 * MIN)
    const part2Retry = child(p, 10 * MIN)
    const undelivered = child(p, 5 * MIN)
    complete(p, { ...takes(part1, part2Retry), partial: { parts: { delivered: 2, planned: 3 } } })
    await releaseHeldChildrenBeforeDelete({ jobId: p })
    expect([part1, part2Retry].map(logOf)).toEqual(["committed", "committed"])
    expect([part2First, undelivered].map(logOf)).toEqual(["refunded", "refunded"])
    expect(committedLogs().sort()).toEqual([logIdOf(part1), logIdOf(part2Retry)].sort())
  })

  it("a long clip that named none: every take released, none settled", async () => {
    const p = parent("completed", 3 * MIN, { longClip: true, output: { videoUrl: "https://x/v.mp4" } })
    const parts = [child(p, 20 * MIN), child(p, 10 * MIN)]
    await releaseHeldChildrenBeforeDelete({ jobId: p })
    for (const t of parts) expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a run that failed with a list: every take released", async () => {
    const p = parent("failed", 3 * MIN, { longClip: true })
    const t = child(p, 10 * MIN)
    complete(p, takes(t))
    await releaseHeldChildrenBeforeDelete({ jobId: p })
    expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a single take: released, as before", async () => {
    const t = child(parent("completed", 3 * MIN, { output: { videoUrl: "https://x/v.mp4" } }), 10 * MIN)
    await releaseHeldChildrenBeforeDelete({ jobId: fake.row("jobs", t)!.parent_job_id as string })
    expect(logOf(t)).toBe("refunded")
    expect(money.commitJobCredits).not.toHaveBeenCalled()
  })

  it("a single take beside its delivered upscale: the upscale charged by its list, the take released, as before", async () => {
    const p = parent("completed", 3 * MIN)
    const take = child(p, 20 * MIN)
    const upscale = child(p, 10 * MIN, { upscale: true })
    complete(p, { videoUrl: "https://x/v.mp4", [DELIVERED_HELD_CHILDREN_OUTPUT_KEY]: [upscale] })
    await releaseHeldChildrenBeforeDelete({ jobId: p })
    expect(logOf(take)).toBe("refunded")
    expect(logOf(upscale)).toBe("committed")
  })
})
