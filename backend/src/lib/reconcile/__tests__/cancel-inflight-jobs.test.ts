import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => {
  const refundMock = vi.fn().mockResolvedValue(1)
  // select chain: from("jobs").select(...).eq(...).in(...) → rows
  const rows: Array<Record<string, unknown>> = []
  // The `.eq` filters are APPLIED (a row with no such column reads as the
  // execution's own: exec-1, owned by owner-1), so a filter the query leaves
  // out shows up as a row the test did not expect.
  const ROW_DEFAULTS: Record<string, unknown> = { workflow_execution_id: "exec-1", user_id: "owner-1" }
  const selectInMock = vi.fn((filters: Record<string, unknown>) => Promise.resolve({
    data: rows.filter((r) => Object.entries(filters).every(([c, v]) => (r[c] ?? ROW_DEFAULTS[c]) === v)),
    error: null as { message: string } | null,
  }))
  /** The status lists the in-flight read and the cancel CAS ask for, in order. */
  const statusLists: Array<{ op: "read" | "cas"; statuses: unknown }> = []
  const selectChain = (filters: Record<string, unknown>): Record<string, unknown> => ({
    eq: (col: string, v: unknown) => selectChain({ ...filters, [col]: v }),
    in: (_col: string, statuses: unknown) => {
      statusLists.push({ op: "read", statuses })
      return selectInMock(filters)
    },
  })
  const selectMock = vi.fn(() => selectChain({}))
  // update chain: from("jobs").update(...).eq("id").in("status"), the stop
  // rule's filters (is / or) and a render's pinned stamp, then select("id").
  // The filters are REPLAYED over the rows as they stand when the flip lands (a
  // row with no status reads as `processing`), so a row whose paid call went
  // out is not flipped, as in the database. `flipCalls` keeps each flip's filters.
  const updateCalls: Array<Record<string, unknown>> = []
  const flipCalls: Array<Array<[string, unknown[]]>> = []
  type Replay = Record<string, (...args: unknown[]) => Replay>
  const updateMock = vi.fn((arg: Record<string, unknown>) => {
    updateCalls.push(arg)
    const calls: Array<[string, unknown[]]> = []
    flipCalls.push(calls)
    const chain: Record<string, unknown> = {}
    for (const method of ["eq", "in", "is", "or"]) {
      chain[method] = (...args: unknown[]) => {
        if (method === "in") statusLists.push({ op: "cas", statuses: args[1] })
        calls.push([method, args])
        return chain
      }
    }
    chain.select = async () => {
      const { memorySupabase } = await import("../../../test/memory-tables.js")
      const table = rows.map((r) => ({ status: "processing", ...ROW_DEFAULTS, ...r }))
      let replay = (memorySupabase({ tables: { jobs: table } }).from("jobs") as unknown as Replay).update!(arg)
      for (const [method, args] of calls) replay = replay[method]!(...args)
      const { data } = await (replay.select!("id") as unknown as PromiseLike<{ data: unknown[] | null }>)
      return { data: (data ?? []).length > 0 ? [{ id: "flipped" }] : [], error: null }
    }
    return chain
  })
  const fromMock = vi.fn(() => ({ select: selectMock, update: updateMock }))
  return { refundMock, rows, selectInMock, updateMock, updateCalls, flipCalls, fromMock, statusLists }
})
// Whether this database has the send marker (`videoRouteSchemaReady`): it does, unless a test says not.
const schema = vi.hoisted(() => ({ ready: true }))
vi.mock("../../video-route-schema.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../video-route-schema.js")>()),
  videoRouteSchemaReady: async () => schema.ready,
}))

vi.mock("../../supabase.js", () => ({ supabase: { from: mocks.fromMock } }))
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: mocks.refundMock }))
// Concurrency lanes: a child the run's cancel takes leaves its line (withdraw.test.ts).
const lanes = vi.hoisted(() => ({ withdrawFromLane: vi.fn(async (_jobId: string) => {}) }))
vi.mock("../../concurrency-lanes/withdraw.js", () => lanes)
const owned = vi.hoisted(() => ({
  cancel: vi.fn(async (_id: string, _owner: string) => ({ kind: "cancelled" as string })),
  // D10: the reconcile sweep's metered rule, applied before a stale row is
  // cancelled. Default: no billed metered hold — today's cancel + refund.
  meteredVerdict: vi.fn(async (_id: string, _known?: unknown) => "not-metered" as "not-metered" | "not-started" | "settled" | "retry"),
  /** R38 / N1: the post-flip settle of a not-started verdict — kept (the call started meanwhile), settled (at the actual), or refund. */
  keptAfterFlip: vi.fn(async (_id: string) => "refund" as "kept" | "settled" | "refund"),
}))
// 554: a cancelled job's metered SIDE holds settle on their own markers after the flip.
const sideHolds = vi.hoisted(() => ({ settle: vi.fn(async (_ids: readonly string[]) => {}) }))
vi.mock("../../llm-side-hold.js", () => ({ settleSideHoldsAfterFlip: sideHolds.settle }))
vi.mock("../../cancel-job.js", () => ({
  cancelOwnedJob: owned.cancel,
  settleMeteredHoldsBeforeCancel: owned.meteredVerdict,
  settleMeteredHoldAfterFlip: owned.keptAfterFlip,
}))

import { cancelInFlightChildJobs } from "../cancel-inflight-jobs.js"
import { declaredJobBudgetMs } from "../../job-budget.js"

describe("cancelInFlightChildJobs — adoption split (audit A2)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rows.length = 0
    mocks.updateCalls.length = 0
    mocks.flipCalls.length = 0
    schema.ready = true
    mocks.statusLists.length = 0
    mocks.refundMock.mockResolvedValue(1)
    owned.meteredVerdict.mockResolvedValue("not-metered")
  })

  // Concurrency lanes: a job waiting for a slot is `queued`. A cancel that ends
  // the run (a blocked account, a refused UGC pick, a timed-out component, a
  // use-case node cancelled with its hidden run) takes those children too —
  // or they would run and bill later for a run that is over — and each child
  // it cancels leaves its line. The RESUME is unchanged: it never cancels a
  // queued child (a later change adopts them) and withdraws nothing.
  it("a cancel that ends the run takes its queued children too, and withdraws each child it cancelled", async () => {
    mocks.rows.push(
      { id: "j-queued", status: "queued", input_data: { node_id: "node-q", type: "generate-image" }, provider_task_id: null },
      { id: "j-pending", status: "pending", input_data: { node_id: "node-p", type: "generate-image" }, provider_task_id: null },
    )

    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(2)
    expect(mocks.statusLists[0]).toEqual({ op: "read", statuses: ["pending", "queued", "processing"] })
    expect(mocks.statusLists.filter((l) => l.op === "cas").map((l) => l.statuses)).toEqual([
      ["pending", "queued", "processing"], ["pending", "queued", "processing"],
    ])
    expect(lanes.withdrawFromLane.mock.calls.map((c) => c[0])).toEqual(["j-queued", "j-pending"])
    expect(mocks.refundMock).toHaveBeenCalledWith("j-queued")
  })

  // The orchestrator's resume now also passes `adoptQueued` (concurrency lanes,
  // decided 2026-10-30): it READS waiting children to adopt them, so its list
  // gains `queued` — deliberately, and only with that option. A resume without
  // it keeps exactly the list it always had.
  it("the resume path with adoptQueued reads and CASes exactly [\"pending\", \"queued\", \"processing\"], never a held row", async () => {
    mocks.rows.push({ id: "j-pre", input_data: { node_id: "node-1", type: "generate-image" }, provider_task_id: null })

    await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true, adoptQueued: true })

    const RESUME_STATUSES = ["pending", "queued", "processing"]
    expect(mocks.statusLists).toEqual([
      { op: "read", statuses: RESUME_STATUSES },
      { op: "cas", statuses: RESUME_STATUSES },
    ])
    for (const l of mocks.statusLists) expect(l.statuses).not.toContain("pending_review")
    // A pending row it cancels is not in any line: nothing to withdraw.
    expect(lanes.withdrawFromLane).not.toHaveBeenCalled()
  })

  it("a resume WITHOUT adoptQueued keeps its status list exactly [\"pending\", \"processing\"] — read and CAS — and it withdraws nothing", async () => {
    mocks.rows.push({ id: "j-pre", input_data: { node_id: "node-1", type: "generate-image" }, provider_task_id: null })

    await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    // Exact lists, order included: the resume never reads or cancels a `queued`
    // (waiting) child and never a held (`pending_review`) one.
    const RESUME_STATUSES = ["pending", "processing"]
    expect(mocks.statusLists).toEqual([
      { op: "read", statuses: RESUME_STATUSES },
      { op: "cas", statuses: RESUME_STATUSES },
    ])
    for (const l of mocks.statusLists) expect(l.statuses).not.toContain("queued")
    expect(lanes.withdrawFromLane).not.toHaveBeenCalled()
  })

  it("a use-case wrapper → the shared single-job cancel (fee refunded, hidden run stopped), never the bare flip", async () => {
    owned.cancel.mockClear()
    mocks.rows.push(
      { id: "j-wrap", provider: "use-case", input_data: { node_id: "node-uc", type: "tighten-episode", _executionId: "inner" }, provider_task_id: null },
      { id: "j-pre", input_data: { node_id: "node-1", type: "generate-image" }, provider_task_id: null },
    )

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    expect(owned.cancel).toHaveBeenCalledTimes(1)
    expect(owned.cancel).toHaveBeenCalledWith("j-wrap", "owner-1")
    expect(cancelled).toBe(2)
    expect(adoptable.size).toBe(0)
    expect(mocks.updateCalls).toHaveLength(1)
    expect(mocks.refundMock).toHaveBeenCalledTimes(1)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-pre")
  })

  it("a use-case wrapper the shared cancel could not flip is not counted", async () => {
    owned.cancel.mockClear().mockResolvedValueOnce({ kind: "lost_race" })
    mocks.rows.push({ id: "j-wrap", provider: "use-case", input_data: {}, provider_task_id: null })
    expect((await cancelInFlightChildJobs("exec-1", "owner-1")).cancelled).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
  })

  it("PRE-provider row (no provider_task_id) → cancelled + refunded, node_id stripped", async () => {
    mocks.rows.push({
      id: "j-pre",
      input_data: { node_id: "node-1", type: "generate-image" },
      provider_task_id: null,
      usage_log_id: "ul-1",
      credits: 4,
    })

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(1)
    expect(adoptable.size).toBe(0)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-pre")
    const upd = mocks.updateCalls[0]!
    expect(upd.status).toBe("cancelled")
    const inputData = upd.input_data as Record<string, unknown>
    expect(inputData.node_id).toBeUndefined()
    expect(inputData.superseded_node_id).toBe("node-1")
  })

  it("POST-provider single-shot row → ADOPTED (no cancel, no refund — provider already paid)", async () => {
    mocks.rows.push({
      id: "j-post",
      input_data: { node_id: "node-2", type: "image-to-video" },
      provider_task_id: "kie-task-1",
      usage_log_id: "ul-2",
      credits: 15,
    })

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(adoptable.get("node-2")).toEqual({
      jobId: "j-post",
      usageLogId: "ul-2",
      creditsReserved: 15,
    })
  })

  it("an adopted row carries the budget its job declares (Track 0.11) — the SAME registry read the dispatch made", async () => {
    const edl = {
      version: 1, clock: "master",
      sources: [{ id: "A", url: "https://f.test/a.mp4", kind: "video" }],
      segments: Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, inMs: i * 60_000, outMs: (i + 1) * 60_000, video: "A" })),
    }
    const inputData = { node_id: "node-9", type: "apply-edl", edl, output: "video", quality: "final" }
    mocks.rows.push({
      id: "j-render", input_data: inputData, provider_task_id: "task-9", usage_log_id: "ul-9", credits: 30, job_type: "apply-edl",
    })
    mocks.rows.push({
      id: "j-img", input_data: { node_id: "node-10", type: "generate-image" }, provider_task_id: "kie-10", usage_log_id: "ul-10", credits: 4, job_type: "generate-image",
    })

    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(adoptable.get("node-9")?.budgetMs).toBe(declaredJobBudgetMs("apply-edl", inputData))
    expect(adoptable.get("node-9")?.budgetMs).toBeGreaterThan(90 * 60_000)
    expect(adoptable.get("node-10")?.budgetMs).toBeUndefined()
  })

  // The RESUME re-runs what it cancels, so a started row it cannot adopt is
  // cancelled and refunded there: the user pays for the re-run, once.
  it("resume: a POST-provider FAN-OUT iteration (iterationIndex set) → cancelled for its re-run, not adopted", async () => {
    mocks.rows.push({
      id: "j-fan",
      input_data: { node_id: "node-3", iterationIndex: 2 },
      provider_task_id: "kie-task-2",
      usage_log_id: "ul-3",
      credits: 5,
    })

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    expect(cancelled).toBe(1)
    expect(adoptable.size).toBe(0)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-fan")
  })

  // The stop rule (lib/stop-rule.ts, decided 2026-12-05): a cancel that ENDS
  // the run never cancels and refunds a child whose paid call already went out
  // — a task, a synchronous call billed whole, a video's send mark. It
  // finishes, lands in the library and is charged.
  it("a cancel that ends the run leaves every started child it cannot adopt to finish: not cancelled, not refunded, not withdrawn", async () => {
    const T0 = "2026-12-05T10:00:00Z"
    mocks.rows.push(
      { id: "j-fan-task", input_data: { node_id: "node-3", iterationIndex: 2, type: "generate-image" }, provider_task_id: "kie-task-2", usage_log_id: "ul-3", credits: 5 },
      { id: "j-orphan-task", input_data: { type: "generate-image" }, provider_task_id: "kie-task-3" },
      { id: "j-fan-sync", input_data: { node_id: "node-4", iterationIndex: 0, type: "text-to-speech" }, provider_task_id: null, provider_kind: "elevenlabs-sync", provider_call_started_at: T0 },
      { id: "j-fan-sent", input_data: { node_id: "node-5", iterationIndex: 1, type: "image-to-video" }, provider_task_id: null, video_send_started_at: T0, job_type: "image-to-video" },
    )

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(0)
    expect(adoptable.size).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(lanes.withdrawFromLane).not.toHaveBeenCalled()
  })

  it("a cancel that ends the run still cancels and refunds a child whose call did not go out (a worker's pickup beat, a measured LLM call between its calls)", async () => {
    const T0 = "2026-12-05T10:00:00Z"
    mocks.rows.push(
      { id: "j-beat", input_data: { node_id: "node-1", iterationIndex: 0, type: "generate-image" }, provider_task_id: null, provider_kind: "pre-task", provider_call_started_at: T0 },
      { id: "j-llm", input_data: { node_id: "node-2", iterationIndex: 0, type: "generate-script" }, provider_task_id: null, provider_kind: "anthropic-sync", provider_call_started_at: T0 },
    )

    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(2)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-beat")
    expect(mocks.refundMock).toHaveBeenCalledWith("j-llm")
  })

  it("a child whose call went out between the read and the flip is not flipped by a cancel that ends the run: left to finish, nothing refunded or withdrawn", async () => {
    const T0 = "2026-12-05T10:00:00Z"
    for (const sent of [
      { provider_task_id: "task-late" },
      { provider_kind: "kie-suno-voice-create", provider_call_started_at: T0 },
      { video_send_started_at: T0 },
    ]) {
      vi.clearAllMocks()
      mocks.rows.length = 0
      mocks.rows.push({ id: "j-race", status: "pending", input_data: { node_id: "node-1", iterationIndex: 0, type: "generate-image" }, provider_task_id: null })
      // The call goes out while the cancel weighs the row (after its read, before its flip).
      owned.meteredVerdict.mockImplementationOnce(async () => {
        mocks.rows[0] = { ...mocks.rows[0]!, ...sent }
        return "not-metered"
      })

      const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")

      expect(mocks.updateMock).toHaveBeenCalledTimes(1)
      expect(cancelled).toBe(0)
      expect(mocks.refundMock).not.toHaveBeenCalled()
      expect(lanes.withdrawFromLane).not.toHaveBeenCalled()
      expect(sideHolds.settle).not.toHaveBeenCalled()
    }
  })

  it("the flip of a cancel that ends the run carries the rule's filters, naming the send marker only where the database has the column; the resume's and the penalty's flips do not", async () => {
    mocks.rows.push({ id: "j-pre", input_data: { node_id: "node-1", type: "generate-image" }, provider_task_id: null })
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(mocks.flipCalls[0]).toContainEqual(["is", ["provider_task_id", null]])
    expect(mocks.flipCalls[0]).toContainEqual(["or", ["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,copilot-turn)"]])
    expect(mocks.flipCalls[0]).toContainEqual(["is", ["video_send_started_at", null]])

    schema.ready = false
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(mocks.flipCalls[1]).toContainEqual(["is", ["provider_task_id", null]])
    expect(mocks.flipCalls[1]).not.toContainEqual(["is", ["video_send_started_at", null]])

    schema.ready = true
    await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })
    await cancelInFlightChildJobs("exec-1", "owner-1", { punitive: true })
    for (const flip of mocks.flipCalls.slice(2)) {
      expect(flip).not.toContainEqual(["is", ["provider_task_id", null]])
      expect(flip.some(([method]) => method === "or")).toBe(false)
    }
    expect(mocks.flipCalls).toHaveLength(4)
  })

  // The stop rule (lib/stop-rule.ts): a Seedance 2.x video whose task already started is being
  // made and will be finished by the reconcile sweep. It is never cancelled and refunded here —
  // not by a cancel that ends the run, and not by the resume either (a followed lane).
  it("a started Seedance 2.x video that cannot be adopted (a fan-out iteration, an orphan) is left to finish, on the resume too: not cancelled, not refunded", async () => {
    for (const opts of [{}, { adoptLiveBudgetedRenders: true }]) {
      vi.clearAllMocks()
      mocks.rows.length = 0
      mocks.rows.push(
        { id: "j-fan-video", input_data: { node_id: "node-3", iterationIndex: 2, type: "image-to-video", provider: "seedance-2-5" }, provider_task_id: "task-2", usage_log_id: "ul-3", credits: 5, job_type: "image-to-video" },
        { id: "j-orphan-video", input_data: { type: "text-to-video", provider: "seedance-2" }, provider_task_id: "task-3", usage_log_id: "ul-4", credits: 5, job_type: "text-to-video" },
      )

      const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", opts)

      expect(cancelled).toBe(0)
      expect(adoptable.size).toBe(0)
      expect(mocks.refundMock).not.toHaveBeenCalled()
      expect(mocks.updateMock).not.toHaveBeenCalled()
    }
  })

  it("a run ended as a penalty (a blocked account) cancels a started video too", async () => {
    mocks.rows.push({ id: "j-fan-video", input_data: { node_id: "node-3", iterationIndex: 2, type: "image-to-video", provider: "seedance-2-5" }, provider_task_id: "task-2", usage_log_id: "ul-3", credits: 5, job_type: "image-to-video" })
    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", { punitive: true })
    expect(cancelled).toBe(1)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-fan-video")
  })

  it("resume: the same lanes on another model, or a Seedance 2.x video with no task yet, are cancelled and refunded for their re-run", async () => {
    mocks.rows.push(
      { id: "j-other-model", input_data: { node_id: "node-3", iterationIndex: 2, type: "image-to-video", provider: "kling-3.0" }, provider_task_id: "task-2", usage_log_id: "ul-3", credits: 5, job_type: "image-to-video" },
      { id: "j-not-started", input_data: { node_id: "node-4", iterationIndex: 1, type: "image-to-video", provider: "seedance-2-5" }, provider_task_id: null, usage_log_id: "ul-4", credits: 5, job_type: "image-to-video" },
    )

    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    expect(cancelled).toBe(2)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-other-model")
    expect(mocks.refundMock).toHaveBeenCalledWith("j-not-started")
  })

  it("a cancel that ends the run: the started video on another model is left to finish too; only the one with no task yet is cancelled and refunded", async () => {
    mocks.rows.push(
      { id: "j-other-model", input_data: { node_id: "node-3", iterationIndex: 2, type: "image-to-video", provider: "kling-3.0" }, provider_task_id: "task-2", usage_log_id: "ul-3", credits: 5, job_type: "image-to-video" },
      { id: "j-not-started", input_data: { node_id: "node-4", iterationIndex: 1, type: "image-to-video", provider: "seedance-2-5" }, provider_task_id: null, usage_log_id: "ul-4", credits: 5, job_type: "image-to-video" },
    )

    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(1)
    expect(mocks.refundMock).toHaveBeenCalledTimes(1)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-not-started")
  })

  it("resume: a POST-provider row WITHOUT node_id (legacy/orphan) → cancelled for its re-run, not adopted", async () => {
    mocks.rows.push({
      id: "j-orphan",
      input_data: {},
      provider_task_id: "kie-task-3",
      usage_log_id: null,
      credits: null,
    })

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    expect(cancelled).toBe(1)
    expect(adoptable.size).toBe(0)
  })

  it("resume — mixed batch: splits correctly and first adoptable per node wins", async () => {
    mocks.rows.push(
      { id: "j-a", input_data: { node_id: "n1" }, provider_task_id: "t-a", usage_log_id: "ul-a", credits: 3 },
      { id: "j-b", input_data: { node_id: "n1" }, provider_task_id: "t-b", usage_log_id: "ul-b", credits: 3 },
      { id: "j-c", input_data: { node_id: "n2" }, provider_task_id: null, usage_log_id: "ul-c", credits: 2 },
    )

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    // j-a adopted for n1; j-b (duplicate for n1) cancelled; j-c (pre-provider) cancelled.
    expect(adoptable.get("n1")?.jobId).toBe("j-a")
    expect(cancelled).toBe(2)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-b")
    expect(mocks.refundMock).toHaveBeenCalledWith("j-c")
  })

  it("a cancel that ends the run — mixed batch: the duplicate whose task is out is left to finish; only the pre-provider row is cancelled", async () => {
    mocks.rows.push(
      { id: "j-a", input_data: { node_id: "n1" }, provider_task_id: "t-a", usage_log_id: "ul-a", credits: 3 },
      { id: "j-b", input_data: { node_id: "n1" }, provider_task_id: "t-b", usage_log_id: "ul-b", credits: 3 },
      { id: "j-c", input_data: { node_id: "n2" }, provider_task_id: null, usage_log_id: "ul-c", credits: 2 },
    )

    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(cancelled).toBe(1)
    expect(mocks.refundMock).toHaveBeenCalledTimes(1)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-c")
  })

  it("attacker: an in-flight job another user pointed at this execution is neither adopted nor touched", async () => {
    // Before 474 a browser could insert its own `jobs` row naming any
    // execution, with a provider task id and a node id of its choosing. The
    // resume must not adopt it (its result would become the node's), and must
    // not cancel or refund a row it does not own.
    mocks.rows.push(
      { id: "j-planted", user_id: "attacker", input_data: { node_id: "n1" }, provider_task_id: "evil-task", usage_log_id: null, credits: 0 },
      { id: "j-own", input_data: { node_id: "n2" }, provider_task_id: "t-own", usage_log_id: "ul-own", credits: 3 },
    )

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(adoptable.has("n1")).toBe(false)
    expect(adoptable.get("n2")?.jobId).toBe("j-own")
    expect(cancelled).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })
})

describe("cancelInFlightChildJobs — a billed metered hold is never refunded (D10)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rows.length = 0
    mocks.updateCalls.length = 0
    mocks.flipCalls.length = 0
    schema.ready = true
    mocks.refundMock.mockResolvedValue(1)
    owned.meteredVerdict.mockResolvedValue("not-metered")
  })

  it("asks the sweep's metered rule before the flip, with the row's sweep counters", async () => {
    mocks.rows.push({
      id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null,
      reconcile_attempts: 3, reconcile_last_error: "metered_settle_retry:billed: no receipt",
    })
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(owned.meteredVerdict).toHaveBeenCalledWith("j-llm", { reconcile_attempts: 3, reconcile_last_error: "metered_settle_retry:billed: no receipt" })
    expect(owned.meteredVerdict.mock.invocationCallOrder[0]).toBeLessThan(mocks.updateMock.mock.invocationCallOrder[0]!)
  })

  it("a billed hold the sweep could not commit yet → left for the sweep: not cancelled, not refunded (and, outside a resume, not adopted)", async () => {
    owned.meteredVerdict.mockResolvedValue("retry")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null })
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(cancelled).toBe(0)
    expect(adoptable.size).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("resume: a metered job whose call may be in flight (retry) is ADOPTED for its node — never re-run, never cancelled or refunded", async () => {
    owned.meteredVerdict.mockResolvedValue("retry")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null, usage_log_id: "ul-llm", credits: 12 })
    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })
    expect(cancelled).toBe(0)
    expect(adoptable.get("node-1")).toMatchObject({ jobId: "j-llm", usageLogId: "ul-llm", creditsReserved: 12 })
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("resume: a fan-out iteration (or an orphan with no node) left live by the metered rule is not adopted", async () => {
    owned.meteredVerdict.mockResolvedValue("retry")
    mocks.rows.push(
      { id: "j-iter", input_data: { node_id: "node-1", type: "generate-script", iterationIndex: 2 }, provider_task_id: null },
      { id: "j-orphan", input_data: { type: "generate-script" }, provider_task_id: null },
    )
    const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })
    expect(adoptable.size).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
  })

  it("R38: a pre-call verdict is re-read after the flip — a worker that started its call meanwhile keeps its hold (no refund)", async () => {
    owned.meteredVerdict.mockResolvedValue("not-started")
    owned.keptAfterFlip.mockResolvedValueOnce("kept")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null })
    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(cancelled).toBe(1)
    expect(owned.keptAfterFlip).toHaveBeenCalledWith("j-llm")
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("N1: an earlier attempt billed, nothing in flight → settled at the actual after the flip; the refund then touches only what is still reserved", async () => {
    owned.meteredVerdict.mockResolvedValue("not-started")
    owned.keptAfterFlip.mockResolvedValueOnce("settled")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null })
    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(cancelled).toBe(1)
    expect(owned.keptAfterFlip.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.updateMock.mock.invocationCallOrder[0]!)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-llm")
  })

  it("554: the stale job's side holds settle after its flip; a job left live (retry) is not touched", async () => {
    owned.meteredVerdict.mockResolvedValue("not-started")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null })
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(sideHolds.settle).toHaveBeenCalledWith(["j-llm"])
    expect(sideHolds.settle.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.updateMock.mock.invocationCallOrder[0]!)
  })

  it("R38: a pre-call verdict still pre-call after the flip → refunded at once", async () => {
    owned.meteredVerdict.mockResolvedValue("not-started")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null })
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(owned.keptAfterFlip).toHaveBeenCalledWith("j-llm")
    expect(mocks.refundMock).toHaveBeenCalledWith("j-llm")
  })

  it("no re-read for any other verdict (a tier job's cancel is unchanged)", async () => {
    mocks.rows.push({ id: "j-tier", input_data: { node_id: "node-1", type: "generate-image" }, provider_task_id: null })
    await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(owned.keptAfterFlip).not.toHaveBeenCalled()
    expect(mocks.refundMock).toHaveBeenCalledWith("j-tier")
  })

  it("a committed (settled) billed hold → the stale row is cancelled; the refund touches only what is still reserved", async () => {
    owned.meteredVerdict.mockResolvedValue("settled")
    mocks.rows.push({ id: "j-llm", input_data: { node_id: "node-1", type: "generate-script" }, provider_task_id: null })
    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(cancelled).toBe(1)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-llm")
  })
})
