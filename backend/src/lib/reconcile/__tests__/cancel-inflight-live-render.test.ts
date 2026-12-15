/**
 * Podcast Track 0.11 follow-up (product decision 2026-09-24): "On resume, if a
 * budgeted render's worker is still heartbeating, the orchestrator re-attaches
 * to it and keeps waiting instead of cancelling. The render never restarts
 * because of an orchestrator restart."
 *
 * `cancelInFlightChildJobs(…, { adoptLiveBudgetedRenders: true })` — the
 * orchestrator resume — adopts a single-shot row whose job declares a budget,
 * is `processing`, and carries a `pre-task` stamp younger than the reconcile
 * cron's own threshold. Everything else keeps today's cancel + refund.
 *
 * The fake database distinguishes what the resume READ (`db.rows`, the SELECT
 * snapshot) from what is TRUE when it writes (`db.truth`, what the CAS and the
 * re-read see) — so a heartbeat or a video-worker pickup landing between the
 * two can be staged.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const db = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  truth: new Map<string, Record<string, unknown>>(),
  casFilters: [] as Array<Record<string, unknown>>,
  refunds: [] as string[],
  /** Before migration 451 reaches the database: a select naming the column fails. */
  slotWaitColumnMissing: false,
  /** An update this answers with a database error instead of applying it. */
  failUpdate: null as null | ((patch: Record<string, unknown>) => boolean),
}))

vi.mock("../../supabase.js", () => {
  function builder() {
    let op: "select" | "update" = "select"
    let patch: Record<string, unknown> = {}
    const filters: Record<string, unknown> = {}
    const b: Record<string, unknown> = {}
    let columns = ""
    b.select = (cols?: string) => { if (typeof cols === "string") columns = cols; return b }
    b.update = (p: Record<string, unknown>) => { op = "update"; patch = p; return b }
    b.eq = (col: string, v: unknown) => { filters[`eq:${col}`] = v; return b }
    b.in = (col: string, v: unknown) => { filters[`in:${col}`] = v; return b }
    b.is = (col: string, v: unknown) => { filters[`is:${col}`] = v; return b }
    // The stop rule's logic tree (`withUnsentFilters`), recorded under `or` and
    // evaluated as PostgREST would, by the shared in-memory table.
    const ors: string[] = []
    b.or = (text: string) => { ors.push(text); filters.or = [...ors]; return b }
    const matches = (row: Record<string, unknown>) =>
      Object.entries(filters).every(([key, v]) => {
        const [kind, col] = key.split(":") as [string, string]
        if (kind === "eq") return row[col] === v
        if (kind === "in") return (v as unknown[]).includes(row[col])
        if (kind === "is") return (row[col] ?? null) === v
        return true
      })
    const passesOr = async (row: Record<string, unknown>) => {
      const { orFilter } = await import("../../../test/memory-tables.js")
      return ors.every((text) => orFilter(text)(row))
    }
    const settle = async () => {
      if (op === "update") {
        db.casFilters.push({ ...filters })
        if (db.failUpdate?.(patch)) return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
        const row = db.truth.get(filters["eq:id"] as string)
        if (!row || !matches(row) || !(await passesOr(row))) return { data: [], error: null }
        db.truth.set(row.id as string, { ...row, ...patch })
        return { data: [{ id: row.id }], error: null }
      }
      // The resume's SELECT: the snapshot it read.
      if (missingColumn()) return missingColumn()
      return { data: db.rows.map(project), error: null }
    }
    // A read returns only the columns it names, like PostgREST — so a read
    // that forgets one is caught.
    const project = (row: Record<string, unknown>) =>
      Object.fromEntries(columns.split(",").map((c) => c.trim()).filter((c) => c in row).map((c) => [c, row[c]]))
    const missingColumn = () =>
      db.slotWaitColumnMissing && columns.includes("slot_wait_ms")
        ? { data: null, error: { code: "42703", message: "column jobs.slot_wait_ms does not exist" } }
        : undefined
    b.maybeSingle = async () => {
      if (missingColumn()) return missingColumn()
      const row = db.truth.get(filters["eq:id"] as string)
      return { data: row ? project(row) : null, error: null }
    }
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(settle()).then(res, rej)
    return b
  }
  return { supabase: { from: () => builder() } }
})
// This database has the send marker: a cancel outside a resume flips only a row whose call has not gone out.
vi.mock("../../video-route-schema.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../video-route-schema.js")>()),
  videoRouteSchemaReady: async () => true,
}))
// Concurrency lanes: a child cancelled outside a resume leaves its line (withdraw.test.ts) — never a real Redis here.
vi.mock("../../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async (_jobId: string) => {}) }))
// What a failure write starts on its way out (job-failure.ts), kept out of this unit.
vi.mock("../../mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => {}) }))
vi.mock("../../image-set-storage.js", () => ({ discardEndedSetImages: vi.fn(async () => {}) }))
vi.mock("../../credits-job-lifecycle.js", () => ({
  refundReservedCreditsForJob: vi.fn(async (id: string) => { db.refunds.push(id); return 1 }),
}))

import { cancelInFlightChildJobs, isLiveRenderRow, LIVE_PRE_TASK_STAMP_MS } from "../cancel-inflight-jobs.js"
import { DEAD_SEND_MARKER } from "../dead-send.js"
import { STALE_THRESHOLD_MS } from "../types.js"
import { declaredJobBudgetMs } from "../../job-budget.js"
import { syncHttpIdempotencyKey } from "../../../services/workflow-engine/idempotency-key.js"

const MINUTE = 60_000
const NOW = Date.parse("2026-09-24T12:00:00.000Z")
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString()

/** A 25-minute video edit: a budget well past 90 minutes. */
const EDL = {
  version: 1, clock: "master",
  sources: [{ id: "A", url: "https://f.test/a.mp4", kind: "video" }],
  segments: Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, inMs: i * MINUTE, outMs: (i + 1) * MINUTE, video: "A" })),
}
const RENDER_INPUT = { node_id: "cut", type: "apply-edl", edl: EDL, output: "video", quality: "final" }
const BUDGET = declaredJobBudgetMs("apply-edl", RENDER_INPUT)!

/** An apply-edl row mid-render: picked up 100 min ago, dispatched 101 min ago. */
function renderRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "j-render",
    status: "processing",
    job_type: "apply-edl",
    input_data: RENDER_INPUT,
    provider_task_id: null,
    provider_kind: "pre-task",
    provider_call_started_at: iso(1 * MINUTE),
    created_at: iso(101 * MINUTE),
    started_at: iso(100 * MINUTE),
    usage_log_id: "ul-render",
    credits: 30,
    ...over,
  }
}

/** Stage the resume: `read` is the SELECT snapshot, `truth` what the write sees. */
function stage(read: Record<string, unknown>[], truth: Record<string, unknown>[] = read) {
  db.rows = read
  db.truth = new Map(truth.map((r) => [r.id as string, { ...r }]))
}

const RESUME = { adoptLiveBudgetedRenders: true } as const

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  db.casFilters = []
  db.refunds = []
  db.failUpdate = null
})
afterEach(() => {
  vi.useRealTimers()
})

describe("the liveness rule is the reconcile cron's own", () => {
  it("LIVE_PRE_TASK_STAMP_MS is STALE_THRESHOLD_MS['pre-task'] — one number for both readers", () => {
    expect(LIVE_PRE_TASK_STAMP_MS).toBe(STALE_THRESHOLD_MS["pre-task"])
  })

  it("live = processing + pre-task + a stamp younger than the threshold", () => {
    const at = (msAgo: number, over: Record<string, unknown> = {}) =>
      isLiveRenderRow({ status: "processing", provider_kind: "pre-task", provider_call_started_at: iso(msAgo), ...over }, NOW)
    expect(at(LIVE_PRE_TASK_STAMP_MS - 1)).toBe(true)
    expect(at(LIVE_PRE_TASK_STAMP_MS)).toBe(false)
    expect(at(1 * MINUTE, { status: "pending" })).toBe(false)
    expect(at(1 * MINUTE, { provider_kind: null })).toBe(false)
    expect(at(1 * MINUTE, { provider_kind: "kie-standard" })).toBe(false)
    expect(isLiveRenderRow({ status: "processing", provider_kind: "pre-task", provider_call_started_at: null }, NOW)).toBe(false)
  })
})

describe("orchestrator resume — a budgeted render whose worker is still heartbeating", () => {
  it("is ADOPTED on its original clocks: no cancel, no refund, the same budget", async () => {
    stage([renderRow()])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(cancelled).toBe(0)
    expect(db.casFilters).toHaveLength(0)
    expect(db.refunds).toHaveLength(0)
    expect(adoptable.get("cut")).toEqual({
      jobId: "j-render",
      usageLogId: "ul-render",
      creditsReserved: 30,
      budgetMs: BUDGET,
      clocks: { dispatchedAtMs: NOW - 101 * MINUTE, processingStartedAtMs: NOW - 100 * MINUTE, slotWaitMs: 0 },
    })
    expect(BUDGET).toBeGreaterThan(90 * MINUTE)
  })

  // Track 0.13: the adopting poll's absolute clock runs from dispatch BEFORE it
  // reads the row once — so the row's earlier slot wait rides on the clocks.
  it("carries the row's ffmpeg-slot wait on the adopted clocks", async () => {
    stage([renderRow({ slot_wait_ms: 60 * MINUTE })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("cut")?.clocks?.slotWaitMs).toBe(60 * MINUTE)
  })

  it("before migration 451 reaches the database: reads without the column and adopts with no wait", async () => {
    db.slotWaitColumnMissing = true
    try {
      stage([renderRow()])
      const { adoptable, cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
      expect(cancelled).toBe(0)
      expect(adoptable.get("cut")?.clocks?.slotWaitMs).toBe(0)
    } finally {
      db.slotWaitColumnMissing = false
      ;(await import("../../jobs-slot-wait-column.js")).resetSlotWaitColumnForTests()
    }
  })

  it("a stamp one tick short of the threshold is still live; AT the threshold it is not", async () => {
    stage([renderRow({ provider_call_started_at: iso(LIVE_PRE_TASK_STAMP_MS - 1000) })])
    expect((await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)).adoptable.has("cut")).toBe(true)

    stage([renderRow({ provider_call_started_at: iso(LIVE_PRE_TASK_STAMP_MS) })])
    const r = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(r.adoptable.has("cut")).toBe(false)
    expect(r.cancelled).toBe(1)
  })
})

describe("anything that is not a live budgeted render keeps today's cancel + refund", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["a STALE heartbeat (worker gone)", renderRow({ provider_call_started_at: iso(31 * MINUTE) })],
    ["NO heartbeat stamp", renderRow({ provider_call_started_at: null })],
    ["a cleared sentinel (provider_kind null)", renderRow({ provider_kind: null })],
    ["still PENDING (never picked up)", renderRow({ status: "pending", provider_kind: null, provider_call_started_at: null, started_at: null })],
    ["a fan-out iteration", renderRow({ input_data: { ...RENDER_INPUT, iterationIndex: 1 } })],
    ["an UNBUDGETED job, however fresh", renderRow({ job_type: "combine-videos", input_data: { node_id: "cut", type: "combine-videos" } })],
  ]
  for (const [label, row] of cases) {
    it(`${label} → cancelled + refunded, node re-dispatched`, async () => {
      stage([row])
      const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
      expect(adoptable.size).toBe(0)
      expect(cancelled).toBe(1)
      expect(db.refunds).toEqual(["j-render"])
      expect((db.truth.get("j-render")!.input_data as Record<string, unknown>).node_id).toBeUndefined()
    })
  }

  it("an unbudgeted row's cancel is NOT pinned to its stamp (byte-identical CAS)", async () => {
    stage([renderRow({ job_type: "combine-videos", input_data: { node_id: "cut", type: "combine-videos" } })])
    await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(Object.keys(db.casFilters[0]!).sort()).toEqual(["eq:id", "in:status"])
  })

  it("WITHOUT the resume option (the component-timeout cleanup) a live render is cancelled — the parent gave up", async () => {
    stage([renderRow()])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(adoptable.size).toBe(0)
    expect(cancelled).toBe(1)
    expect(db.refunds).toEqual(["j-render"])
    // Its flip carries the stop rule's filters, and a worker's pickup beat (`pre-task`) is not a paid call: it passes.
    expect(db.casFilters[0]).toMatchObject({ "is:provider_task_id": null, "is:video_send_started_at": null })
    expect(db.casFilters[0]!.or).toEqual(["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"])
  })

  it("WITHOUT the resume option, a job whose paid call went out between the read and the write is not cancelled: it finishes, charged (the stop rule)", async () => {
    const read = renderRow({ job_type: "text-to-speech", input_data: { node_id: "voice", type: "text-to-speech" } })
    stage([read], [{ ...read, provider_kind: "elevenlabs-sync", provider_call_started_at: iso(0) }])
    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(cancelled).toBe(0)
    expect(db.refunds).toEqual([])
    expect(db.truth.get("j-render")!.status).toBe("processing")
  })

  it("a provider-task row is still class 2 — adopted on today's clocks (no `clocks`)", async () => {
    stage([renderRow({ provider_task_id: "task-1" })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("cut")?.clocks).toBeUndefined()
    expect(adoptable.get("cut")?.budgetMs).toBe(BUDGET)
  })
})

describe("the supersede-cancel never races a render that came alive (no double dispatch)", () => {
  it("read STALE, but a beat landed before the write → the pinned CAS misses and the re-read ADOPTS it", async () => {
    const read = renderRow({ provider_call_started_at: iso(40 * MINUTE) })
    stage([read], [renderRow({ provider_call_started_at: iso(0) })])

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(db.casFilters[0]).toMatchObject({ "eq:provider_call_started_at": read.provider_call_started_at })
    expect(cancelled).toBe(0)
    expect(db.refunds).toHaveLength(0)
    expect(db.truth.get("j-render")!.status).toBe("processing")
    expect(adoptable.get("cut")?.jobId).toBe("j-render")
  })

  // Track 0.13: the re-read must carry the slot wait too — the adopting poll's
  // absolute clock is checked before it ever reads the row.
  it("the re-read carries the row's ffmpeg-slot wait onto the adopted clocks", async () => {
    stage([renderRow({ provider_call_started_at: iso(40 * MINUTE) })], [renderRow({ provider_call_started_at: iso(0), slot_wait_ms: 60 * MINUTE })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("cut")?.clocks?.slotWaitMs).toBe(60 * MINUTE)
  })

  it("the re-read before migration 451 reaches the database: retried without the column, still adopted", async () => {
    db.slotWaitColumnMissing = true
    try {
      stage([renderRow({ provider_call_started_at: iso(40 * MINUTE) })], [renderRow({ provider_call_started_at: iso(0) })])
      const { adoptable, cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
      expect(cancelled).toBe(0)
      expect(adoptable.get("cut")?.clocks?.slotWaitMs).toBe(0)
    } finally {
      db.slotWaitColumnMissing = false
      ;(await import("../../jobs-slot-wait-column.js")).resetSlotWaitColumnForTests()
    }
  })

  it("read PENDING, but the video worker picked it up before the write → adopted, not cancelled", async () => {
    const read = renderRow({ status: "pending", provider_kind: null, provider_call_started_at: null, started_at: null })
    stage([read], [renderRow({ provider_call_started_at: iso(0), started_at: iso(0) })])

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(db.casFilters[0]).toMatchObject({ "is:provider_call_started_at": null })
    expect(cancelled).toBe(0)
    expect(db.refunds).toHaveLength(0)
    expect(adoptable.get("cut")?.clocks?.processingStartedAtMs).toBe(NOW)
  })

  it("a CAS miss on a row that is NOT live (it just finished) adopts nothing and cancels nothing", async () => {
    stage([renderRow({ provider_call_started_at: iso(40 * MINUTE) })], [renderRow({ status: "completed" })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(cancelled).toBe(0)
    expect(adoptable.size).toBe(0)
  })

  it("the oldest live row per node wins (whatever order they are read in); a second one for the same node is cancelled", async () => {
    stage([renderRow({ id: "j-dup", created_at: iso(100 * MINUTE) }), renderRow()])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("cut")?.jobId).toBe("j-render")
    expect(cancelled).toBe(1)
    expect(db.refunds).toEqual(["j-dup"])
  })
})

describe("orchestrator resume — a UGC job whose worker is still running", () => {
  /** A UGC Clip mid-render: its route's own job, picked up 9 min ago, its worker beating. */
  function ugcRow(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: "j-clip",
      status: "processing",
      job_type: "ugc-clip",
      input_data: { node_id: "clip", clip: 1, durationSec: 12 },
      provider_task_id: null,
      provider_kind: "pre-task",
      provider_call_started_at: iso(1 * MINUTE),
      created_at: iso(10 * MINUTE),
      started_at: iso(9 * MINUTE),
      usage_log_id: "ul-clip",
      credits: 1200,
      ...over,
    }
  }

  it.each(["ugc-clip", "ugc-script"])("a live %s job is ADOPTED on its original clocks: no cancel, no refund", async (jobType) => {
    stage([ugcRow({ job_type: jobType })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(cancelled).toBe(0)
    expect(db.casFilters).toHaveLength(0)
    expect(db.refunds).toHaveLength(0)
    expect(adoptable.get("clip")).toEqual({
      jobId: "j-clip",
      usageLogId: "ul-clip",
      creditsReserved: 1200,
      clocks: { dispatchedAtMs: NOW - 10 * MINUTE, processingStartedAtMs: NOW - 9 * MINUTE, slotWaitMs: 0 },
    })
  })

  it("a UGC job whose worker is gone (its stamp aged out) is cancelled and refunded, so the re-run is charged once", async () => {
    stage([ugcRow({ provider_call_started_at: iso(LIVE_PRE_TASK_STAMP_MS) })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.has("clip")).toBe(false)
    expect(cancelled).toBe(1)
    expect(db.refunds).toEqual(["j-clip"])
  })

  it("a fan-out iteration's UGC job is cancelled, not adopted (its re-run reuses or inherits the work)", async () => {
    stage([ugcRow({ input_data: { node_id: "clip", iterationIndex: 0, clip: 1 } })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.size).toBe(0)
    expect(cancelled).toBe(1)
  })

  it("a UGC job its worker has not picked up yet is cancelled for free", async () => {
    stage([ugcRow({ status: "pending", job_type: null, provider_kind: null, provider_call_started_at: null, started_at: null })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.size).toBe(0)
    expect(cancelled).toBe(1)
  })

  it("outside a resume (the component cleanup) a live UGC job is cancelled: its parent gave up on it", async () => {
    stage([ugcRow()])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(adoptable.size).toBe(0)
    expect(cancelled).toBe(1)
  })

  it("a beat landing between the read and the cancel keeps a live UGC job: the cancel is pinned to the stamp it judged dead", async () => {
    const stale = ugcRow({ provider_call_started_at: iso(LIVE_PRE_TASK_STAMP_MS + MINUTE) })
    stage([stale], [{ ...stale, provider_call_started_at: iso(0) }])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(cancelled).toBe(0)
    expect(adoptable.get("clip")?.jobId).toBe("j-clip")
  })

  it("another unbudgeted job type keeps today's rule: cancelled even while its worker runs", async () => {
    stage([ugcRow({ job_type: "generate-image" })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.size).toBe(0)
    expect(cancelled).toBe(1)
  })
})

describe("a cancelled resume job gives back this run's request key, never a route's own key", () => {
  /** The key this run sent for the node, as the lane builds it. */
  const SCRIPT_KEY = syncHttpIdempotencyKey("exec-1", "script")
  /** A UGC Script job whose worker is gone: its stamp aged out. */
  function scriptRow(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: "j-script",
      status: "processing",
      job_type: "ugc-script",
      user_id: "owner-1",
      idempotency_key: SCRIPT_KEY,
      input_data: { node_id: "script" },
      provider_task_id: null,
      provider_kind: "pre-task",
      provider_call_started_at: iso(LIVE_PRE_TASK_STAMP_MS),
      created_at: iso(10 * MINUTE),
      started_at: iso(9 * MINUTE),
      usage_log_id: "ul-script",
      credits: 20,
      ...over,
    }
  }
  /** What the re-run's reservation meets under the same key: UNIQUE(user_id, idempotency_key). */
  const keyHolders = (key: string) =>
    [...db.truth.values()].filter((r) => r.user_id === "owner-1" && r.idempotency_key === key).map((r) => r.id)

  it("a dead keyed UGC Script job is cancelled with its key cleared: the re-run's reservation takes the key and the node runs", async () => {
    stage([scriptRow()])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(cancelled).toBe(1)
    expect(adoptable.size).toBe(0)
    expect(db.refunds).toEqual(["j-script"])
    expect(db.truth.get("j-script")).toMatchObject({ status: "cancelled", idempotency_key: null })
    // Nothing holds the key any more, so the re-run's row keeps it instead of being handed the cancelled job.
    expect(keyHolders(SCRIPT_KEY)).toEqual([])
  })

  it("a keyed job its worker never picked up is cancelled the same way", async () => {
    stage([scriptRow({ status: "pending", provider_kind: null, provider_call_started_at: null, started_at: null })])
    await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(db.truth.get("j-script")).toMatchObject({ status: "cancelled", idempotency_key: null })
  })

  it("a dead UGC Clip job keeps its content key: the clip route answers the re-run from it", async () => {
    const contentKey = "ugc-clip-content-0f3a9c"
    stage([scriptRow({
      id: "j-clip",
      job_type: "ugc-clip",
      idempotency_key: contentKey,
      input_data: { node_id: "clip", ugcClipRequestKey: syncHttpIdempotencyKey("exec-1", "clip") },
      credits: 1200,
    })])
    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(cancelled).toBe(1)
    expect(db.truth.get("j-clip")).toMatchObject({ status: "cancelled", idempotency_key: contentKey })
  })

  it("another execution's key is left alone", async () => {
    const theirs = syncHttpIdempotencyKey("exec-0", "script")
    stage([scriptRow({ idempotency_key: theirs })])
    await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(db.truth.get("j-script")).toMatchObject({ status: "cancelled", idempotency_key: theirs })
  })

  it("a live job is adopted and keeps its key: the re-run polls it and buys nothing", async () => {
    stage([scriptRow({ provider_call_started_at: iso(1 * MINUTE) })])
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(cancelled).toBe(0)
    expect(adoptable.get("script")?.jobId).toBe("j-script")
    expect(db.truth.get("j-script")!.idempotency_key).toBe(SCRIPT_KEY)
  })
})

// A dead send (decided 2026-12-09): a video whose send mark is set but whose
// task id never came back, on the default provider (the `pre-task` sentinel
// its worker beats), is adopted by the resume only while that worker is
// demonstrably alive — the same heartbeat a live render is judged by. Once the
// heartbeat is stale it is failed and refunded at once and its node (or item)
// runs fresh. The fail is pinned to the row as it was judged: a beat, a re-pick
// or a task id landing since rewrites the stamp, the flip misses, and the row
// is read again.
describe("orchestrator resume — a sent video whose task id never came back", () => {
  const SENT_INPUT = { node_id: "clip", type: "image-to-video", provider: "seedance-2-5" }
  function sentRow(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: "j-sent", status: "processing", job_type: "image-to-video", input_data: SENT_INPUT,
      provider_task_id: null, provider_kind: "pre-task", provider_call_started_at: iso(1 * MINUTE),
      video_send_started_at: iso(40 * MINUTE), created_at: iso(41 * MINUTE), started_at: iso(40 * MINUTE),
      usage_log_id: "ul-sent", credits: 40, reconcile_attempts: 0, reconcile_last_error: null, ...over,
    }
  }
  const STALE = iso(LIVE_PRE_TASK_STAMP_MS + 1 * MINUTE)

  it("its worker still beating: adopted, and watched for a dead send — nothing written", async () => {
    stage([sentRow()])
    const { adoptable, cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("clip")).toEqual({ jobId: "j-sent", usageLogId: "ul-sent", creditsReserved: 40, watchDeadSend: true })
    expect(cancelled).toBe(0)
    expect(db.casFilters).toHaveLength(0)
    expect(db.refunds).toHaveLength(0)
  })

  it("its heartbeat stale: the request key this run sent is given back with the fail, as a superseded cancel gives it; a route's own key stays", async () => {
    stage([
      sentRow({ provider_call_started_at: STALE, idempotency_key: "wf-exec-1-clip" }),
      sentRow({ id: "j-own", provider_call_started_at: STALE, idempotency_key: "route-own-key", input_data: { ...SENT_INPUT, node_id: "clip-2" }, created_at: iso(42 * MINUTE) }),
    ])
    await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(db.truth.get("j-sent")!).toMatchObject({ status: "failed", idempotency_key: null })
    expect(db.truth.get("j-own")!).toMatchObject({ status: "failed", idempotency_key: "route-own-key" })
  })

  it("its heartbeat stale: failed and refunded at once, its node released, not adopted — the node runs fresh", async () => {
    stage([sentRow({ provider_call_started_at: STALE })])
    const { adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.size).toBe(0)
    expect(adoptableIterations.size).toBe(0)
    const row = db.truth.get("j-sent")!
    expect(row.status).toBe("failed")
    expect(row.reconcile_last_error).toBe(DEAD_SEND_MARKER)
    expect(row.reconcile_attempts).toBe(1)
    // Released from its node, as a superseded cancel is: the crash recovery never maps it onto the re-run.
    expect((row.input_data as Record<string, unknown>).node_id).toBeUndefined()
    expect((row.input_data as Record<string, unknown>).superseded_node_id).toBe("clip")
    expect(db.refunds).toEqual(["j-sent"])
    // Pinned to the row as it was judged dead.
    expect(db.casFilters.at(-1)).toMatchObject({
      "eq:id": "j-sent", "eq:provider_call_started_at": STALE, "is:provider_task_id": null, "eq:provider_kind": "pre-task",
    })
  })

  it("a fan-out item whose send is dead is failed and refunded, and not adopted for its index", async () => {
    stage([sentRow({ provider_call_started_at: STALE, input_data: { ...SENT_INPUT, iterationIndex: 2 } })])
    const { adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptableIterations.size).toBe(0)
    expect(db.truth.get("j-sent")!.status).toBe("failed")
    expect(db.refunds).toEqual(["j-sent"])
  })

  it("a beat or a re-pick lands between the read and the fail: the flip misses, and the now-live send is adopted and watched", async () => {
    stage([sentRow({ provider_call_started_at: STALE })], [sentRow({ provider_call_started_at: iso(0) })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("clip")).toMatchObject({ jobId: "j-sent", watchDeadSend: true })
    expect(db.truth.get("j-sent")!.status).toBe("processing")
    expect(db.refunds).toHaveLength(0)
  })

  it("its task id lands between the read and the fail: the flip misses, and the row is adopted by its task id", async () => {
    stage([sentRow({ provider_call_started_at: STALE })], [sentRow({ provider_task_id: "task-1", provider_kind: "kie-video", provider_call_started_at: iso(0) })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("clip")?.jobId).toBe("j-sent")
    expect(adoptable.get("clip")?.watchDeadSend).toBeUndefined()
    expect(db.truth.get("j-sent")!.status).toBe("processing")
    expect(db.refunds).toHaveLength(0)
  })

  it("the reconcile sweep failed it between the read and the fail: the flip misses, the swept row is released from its node, nothing more is refunded", async () => {
    stage([sentRow({ provider_call_started_at: STALE })], [sentRow({ provider_call_started_at: STALE, status: "failed", reconcile_last_error: "reconcile_no_recovery" })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.size).toBe(0)
    const row = db.truth.get("j-sent")!
    expect((row.input_data as Record<string, unknown>).node_id).toBeUndefined()
    expect((row.input_data as Record<string, unknown>).superseded_node_id).toBe("clip")
    expect(db.refunds).toHaveLength(0)
  })

  it("a swept send gives back the request key this run sent, so the step's new request is not answered with the swept job", async () => {
    const swept = { provider_call_started_at: STALE, idempotency_key: "wf-exec-1-clip" }
    stage([sentRow(swept)], [sentRow({ ...swept, status: "failed", reconcile_last_error: "reconcile_no_recovery" })])
    await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(db.truth.get("j-sent")!).toMatchObject({ status: "failed", idempotency_key: null })
  })

  it("a release the database answers with an error is logged, not thrown: the resume goes on", async () => {
    const swept = { provider_call_started_at: STALE, idempotency_key: "wf-exec-1-clip" }
    stage([sentRow(swept)], [sentRow({ ...swept, status: "failed", reconcile_last_error: "reconcile_no_recovery" })])
    db.failUpdate = (patch) => "idempotency_key" in patch
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
      expect(adoptable.size).toBe(0)
      expect(warn.mock.calls.some(([line]) => String(line).includes("j-sent") && String(line).includes("could not release"))).toBe(true)
    } finally {
      warn.mockRestore()
    }
  })

  it("a send on a routed lane is not judged by the worker's heartbeat: adopted as before, never failed here", async () => {
    stage([sentRow({ provider_kind: "alternate-route", provider_call_started_at: STALE })])
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.get("clip")?.jobId).toBe("j-sent")
    expect(adoptable.get("clip")?.watchDeadSend).toBeUndefined()
    expect(db.casFilters).toHaveLength(0)
  })

  it("a cancel that ends the run never fails a dead send: it is left to finish, as every started run is", async () => {
    stage([sentRow({ provider_call_started_at: STALE })])
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(db.truth.get("j-sent")!.status).toBe("processing")
    expect(db.refunds).toHaveLength(0)
  })
})
