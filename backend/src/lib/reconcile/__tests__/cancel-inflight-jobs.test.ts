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
  // rule's filters (is / or) and a render's pinned stamp, then select(columns).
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
    chain.select = async (columns: unknown) => {
      const { memorySupabase } = await import("../../../test/memory-tables.js")
      const table = rows.map((r) => ({ status: "processing", ...ROW_DEFAULTS, ...r }))
      let replay = (memorySupabase({ tables: { jobs: table } }).from("jobs") as unknown as Replay).update!(arg)
      for (const [method, args] of calls) replay = replay[method]!(...args)
      const { data, error } = await (replay.select!(columns) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>)
      return error ? { data: null, error } : { data: (data ?? []).length > 0 ? [{ id: "flipped" }] : [], error: null }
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
// The routable list's per-model flag (`stopFinishesStartedRun`), with the
// models a test turns on: the resume's rule must follow the flag, never a
// list of model names of its own.
const routable = vi.hoisted(() => ({ alsoFollowed: new Set<string>() }))
vi.mock("@nodaro/render-rules", async (importOriginal) => {
  const real = await importOriginal<typeof import("@nodaro/render-rules")>()
  return { ...real, stopFinishesStartedRun: (model: unknown) => routable.alsoFollowed.has(model as string) || real.stopFinishesStartedRun(model) }
})

import { ROUTABLE_VIDEO_MODELS } from "@nodaro/render-rules"
import { cancelInFlightChildJobs } from "../cancel-inflight-jobs.js"
import { TAIL_RECIPES } from "../../extend-recipe.js"
import { declaredJobBudgetMs } from "../../job-budget.js"
import { adoptionSlot } from "../../../services/workflow-engine/adopted-jobs.js"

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
    expect(lanes.withdrawFromLane.mock.calls.map((c) => c[0]).sort()).toEqual(["j-pending", "j-queued"])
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

  // The RESUME re-runs what it cancels, so a started row of a lane the stop
  // rule does not follow is cancelled and refunded there: the user pays for
  // the re-run, once.
  it("resume: a POST-provider FAN-OUT iteration of a lane the stop rule does not follow → cancelled for its re-run, not adopted", async () => {
    mocks.rows.push({
      id: "j-fan",
      input_data: { node_id: "node-3", iterationIndex: 2 },
      provider_task_id: "kie-task-2",
      usage_log_id: "ul-3",
      credits: 5,
    })

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", { adoptLiveBudgetedRenders: true })

    expect(cancelled).toBe(1)
    expect(adoptable.size).toBe(0)
    expect(adoptableIterations.size).toBe(0)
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
    expect(mocks.flipCalls[0]).toContainEqual(["or", ["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"]])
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
  // not by a cancel that ends the run, and not by the resume either (a followed lane). The
  // resume ADOPTS it for the fan-out iteration it belongs to (decided 2026-12-09), so that
  // iteration waits for it instead of paying for a second video; an orphan has no owner to
  // adopt it and is left to finish.
  it("a started Seedance 2.x video is never cancelled: a cancel that ends the run leaves it to finish; the resume adopts the iteration's and leaves the orphan to finish", async () => {
    for (const opts of [{}, { adoptLiveBudgetedRenders: true }]) {
      vi.clearAllMocks()
      mocks.rows.length = 0
      mocks.rows.push(
        { id: "j-fan-video", input_data: { node_id: "node-3", iterationIndex: 2, subWorkflowScope: [], type: "image-to-video", provider: "seedance-2-5" }, provider_task_id: "task-2", usage_log_id: "ul-3", credits: 5, job_type: "image-to-video" },
        { id: "j-orphan-video", input_data: { type: "text-to-video", provider: "seedance-2" }, provider_task_id: "task-3", usage_log_id: "ul-4", credits: 5, job_type: "text-to-video" },
      )

      const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", opts)

      expect(cancelled).toBe(0)
      expect(adoptable.size).toBe(0)
      expect(mocks.refundMock).not.toHaveBeenCalled()
      expect(mocks.updateMock).not.toHaveBeenCalled()
      if ("adoptLiveBudgetedRenders" in opts) {
        expect([...adoptableIterations.keys()]).toEqual(["node-3"])
        expect(adoptableIterations.get("node-3")?.get(2)).toEqual({ jobId: "j-fan-video", usageLogId: "ul-3", creditsReserved: 5 })
      } else {
        expect(adoptableIterations.size).toBe(0)
      }
    }
  })

  it("a run ended as a penalty (a blocked account) cancels a started video too", async () => {
    mocks.rows.push({ id: "j-fan-video", input_data: { node_id: "node-3", iterationIndex: 2, subWorkflowScope: [], type: "image-to-video", provider: "seedance-2-5" }, provider_task_id: "task-2", usage_log_id: "ul-3", credits: 5, job_type: "image-to-video" })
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

// Decided 2026-12-09, for every model: a started job the RESUME leaves to finish
// (the stop rule) is ADOPTED by the node or fan-out iteration it belongs to, so
// the resumed run waits for it and never makes a second, paid job for the same
// slot. Model-agnostic: the routable list's flag (`stopFinishesStartedRun`)
// decides which lanes are left to finish; this file never names a model rule.
describe("cancelInFlightChildJobs — the resume adopts what the stop rule leaves to finish (decided 2026-12-09)", () => {
  const RESUME = { adoptLiveBudgetedRenders: true } as const
  const T0 = "2026-12-09T10:00:00Z"
  // A row this version writes carries the sub-workflow stamp (the empty path at the top level).
  const video = (id: string, input: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id, input_data: { type: "image-to-video", provider: "seedance-2-5", subWorkflowScope: [], ...input }, job_type: "image-to-video",
    provider_task_id: null, usage_log_id: `ul-${id}`, credits: 40, ...over,
  })
  /** A row made before the stamp existed: no `subWorkflowScope` at all. */
  const oldVideo = (id: string, input: Record<string, unknown>, over: Record<string, unknown> = {}) => {
    const row = video(id, input, over)
    const { subWorkflowScope: _none, ...rest } = row.input_data as Record<string, unknown>
    return { ...row, input_data: rest }
  }
  /** The job each flip was issued for (its `.eq("id", …)`). */
  const flippedIds = () => mocks.flipCalls.map((calls) => calls.find(([m, a]) => m === "eq" && a[0] === "id")?.[1][1])

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rows.length = 0
    mocks.updateCalls.length = 0
    mocks.flipCalls.length = 0
    schema.ready = true
    routable.alsoFollowed.clear()
    mocks.refundMock.mockResolvedValue(1)
    owned.meteredVerdict.mockResolvedValue("not-metered")
  })

  it("a resumed fan-out: each started iteration is adopted under its own index; an unstarted one is cancelled and refunded for its re-run", async () => {
    mocks.rows.push(
      video("j-0", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "task-0" }),
      // Sent, its task id not back yet: the call went out all the same.
      video("j-1", { node_id: "fan", iterationIndex: 1 }, { video_send_started_at: T0 }),
      video("j-2", { node_id: "fan", iterationIndex: 2 }, { status: "pending" }),
      video("j-3", { node_id: "fan", iterationIndex: 3 }, { provider_task_id: "task-3" }),
    )

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    const fan = adoptableIterations.get("fan")
    expect([...(fan?.keys() ?? [])].sort()).toEqual([0, 1, 3])
    expect(fan?.get(0)).toEqual({ jobId: "j-0", usageLogId: "ul-j-0", creditsReserved: 40 })
    expect(fan?.get(1)?.jobId).toBe("j-1")
    expect(fan?.get(3)?.jobId).toBe("j-3")
    // Adopted rows are never written, refunded or withdrawn: the provider is
    // making them, they keep their node and their reservation.
    expect(flippedIds()).toEqual(["j-2"])
    expect(cancelled).toBe(1)
    expect(mocks.refundMock.mock.calls).toEqual([["j-2"]])
    expect((mocks.updateCalls[0]!.input_data as Record<string, unknown>).superseded_node_id).toBe("fan")
    expect(adoptable.size).toBe(0)
  })

  it("a single-shot node whose video was sent but whose task id is not back yet is adopted while its worker beats — and watched — not re-run", async () => {
    const beat = new Date().toISOString()
    mocks.rows.push(
      video("j-sent", { node_id: "n-sent" }, { status: "processing", video_send_started_at: T0, provider_kind: "pre-task", provider_call_started_at: beat }),
      video("j-unsent", { node_id: "n-unsent" }, { status: "pending" }),
    )

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.get("n-sent")).toEqual({ jobId: "j-sent", usageLogId: "ul-j-sent", creditsReserved: 40, watchDeadSend: true })
    expect(adoptable.has("n-unsent")).toBe(false)
    expect(flippedIds()).toEqual(["j-unsent"])
    expect(cancelled).toBe(1)
    expect(mocks.refundMock.mock.calls).toEqual([["j-unsent"]])
    expect(adoptableIterations.size).toBe(0)
  })

  it("first wins per slot: a second started row for the same node or iteration is left to finish (charged), never cancelled and never adopted", async () => {
    mocks.rows.push(
      video("j-a", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "task-a" }),
      video("j-b", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "task-b" }),
      video("j-c", { node_id: "one" }, { video_send_started_at: T0 }),
      video("j-d", { node_id: "one" }, { video_send_started_at: T0 }),
    )

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptableIterations.get("fan")?.get(0)?.jobId).toBe("j-a")
    expect(adoptable.get("one")?.jobId).toBe("j-c")
    expect(cancelled).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  // Slot ordering (decided 2026-12-09): the stop rule's adoption takes only a
  // slot every other class left free, a row with a task id before one with
  // only a send mark, and — within a class — the oldest row, whatever order
  // the database returned them in.
  describe("which row a slot goes to", () => {
    const live = () => new Date().toISOString()
    const sentOnly = (id: string, owner: Record<string, unknown>, createdAt: string) =>
      video(id, owner, { video_send_started_at: live(), provider_kind: "pre-task", provider_call_started_at: live(), created_at: createdAt })
    const bothOrders = async (
      rows: Array<Record<string, unknown>>,
      check: (r: Awaited<ReturnType<typeof cancelInFlightChildJobs>>) => void,
      opts: Parameters<typeof cancelInFlightChildJobs>[2] = RESUME,
    ) => {
      for (const order of [rows, [...rows].reverse()]) {
        vi.clearAllMocks()
        mocks.rows.length = 0
        mocks.flipCalls.length = 0
        mocks.updateCalls.length = 0
        mocks.rows.push(...order)
        check(await cancelInFlightChildJobs("exec-1", "owner-1", opts))
      }
    }

    it("a paid row with a task id keeps its node's slot against a send-marked row read before it: the task-id row is adopted, nothing is cancelled or refunded", async () => {
      await bothOrders([
        sentOnly("j-sent", { node_id: "one" }, "2026-12-09T10:00:00Z"),
        // Another lane (the user switched models between attempts): adopted by its task id, not by the stop rule.
        video("j-task", { node_id: "one", provider: "kling-3.0" }, { provider_task_id: "task-k", created_at: "2026-12-09T10:05:00Z" }),
      ], ({ adoptable, cancelled }) => {
        expect(adoptable.get("one")?.jobId).toBe("j-task")
        expect(cancelled).toBe(0)
        expect(mocks.updateMock).not.toHaveBeenCalled()
        expect(mocks.refundMock).not.toHaveBeenCalled()
      })
    })

    it("a waiting child keeps its node's slot against a send-marked row: it is adopted, and the started row is left to finish", async () => {
      await bothOrders([
        sentOnly("j-sent", { node_id: "one" }, "2026-12-09T10:00:00Z"),
        video("j-wait", { node_id: "one" }, { status: "queued", created_at: "2026-12-09T10:05:00Z" }),
      ], ({ adoptable, cancelled }) => {
        expect(adoptable.get("one")?.jobId).toBe("j-wait")
        expect(cancelled).toBe(0)
        expect(mocks.refundMock).not.toHaveBeenCalled()
      }, { ...RESUME, adoptQueued: true })
    })

    it("between two started runs of one item, the one with a task id is adopted, even when the send-marked one is older", async () => {
      await bothOrders([
        sentOnly("j-sent", { node_id: "fan", iterationIndex: 3 }, "2026-12-09T10:00:00Z"),
        video("j-task", { node_id: "fan", iterationIndex: 3 }, { provider_task_id: "task-3", created_at: "2026-12-09T10:05:00Z" }),
      ], ({ adoptableIterations, cancelled }) => {
        expect(adoptableIterations.get("fan")?.get(3)?.jobId).toBe("j-task")
        expect(cancelled).toBe(0)
        expect(mocks.refundMock).not.toHaveBeenCalled()
      })
    })

    it("between two rows of the same kind, the oldest wins, whatever order they were read in", async () => {
      await bothOrders([
        video("j-new", { node_id: "one", provider: "kling-3.0" }, { provider_task_id: "task-new", created_at: "2026-12-09T10:05:00Z" }),
        video("j-old", { node_id: "one", provider: "kling-3.0" }, { provider_task_id: "task-old", created_at: "2026-12-09T10:00:00Z" }),
        video("j-it-new", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "t1", created_at: "2026-12-09T10:05:00Z" }),
        video("j-it-old", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "t2", created_at: "2026-12-09T10:00:00Z" }),
      ], ({ adoptable, adoptableIterations }) => {
        expect(adoptable.get("one")?.jobId).toBe("j-old")
        expect(adoptableIterations.get("fan")?.get(0)?.jobId).toBe("j-it-old")
      })
    })
  })

  // Sub-workflow identity (decided 2026-12-09): two sub-workflow nodes running
  // the same child workflow share its inner node ids, so a row is placed by
  // the sub-workflow path it was made under (`subWorkflowScope`) AND its node.
  // A row made before the stamp existed carries none: its single run is placed
  // in the top-level slot of its id and named as unstamped (`unstampedSlots`),
  // for the orchestrator to match as before the stamp; its fan-out item is not adopted.
  describe("a node inside a sub-workflow", () => {
    it("two instances of one inner node each keep their own job, in every class: nothing is handed across instances", async () => {
      mocks.rows.push(
        video("j-a", { node_id: "inner", subWorkflowScope: ["sw-a"] }, { provider_task_id: "task-a" }),
        video("j-b", { node_id: "inner", subWorkflowScope: ["sw-b"] }, { provider_task_id: "task-b" }),
        video("j-c", { node_id: "inner", subWorkflowScope: ["sw-c"] }, { video_send_started_at: T0 }),
        video("j-d", { node_id: "inner", subWorkflowScope: ["sw-d"] }, { status: "queued" }),
      )

      const { adoptable, cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", { ...RESUME, adoptQueued: true })

      expect(adoptable.get(adoptionSlot("inner", ["sw-a"]))?.jobId).toBe("j-a")
      expect(adoptable.get(adoptionSlot("inner", ["sw-b"]))?.jobId).toBe("j-b")
      expect(adoptable.get(adoptionSlot("inner", ["sw-c"]))?.jobId).toBe("j-c")
      expect(adoptable.get(adoptionSlot("inner", ["sw-d"]))?.jobId).toBe("j-d")
      // None of them is the top-level node "inner"'s.
      expect(adoptable.has("inner")).toBe(false)
      expect(cancelled).toBe(0)
      expect(mocks.refundMock).not.toHaveBeenCalled()
    })

    it("a nested path is its own slot, and a row with no stamp is placed in the top-level slot of its node id", async () => {
      mocks.rows.push(
        oldVideo("j-old", { node_id: "inner" }, { provider_task_id: "task-old" }),
        video("j-nested", { node_id: "inner", subWorkflowScope: ["sw-a-0", "sw-x"] }, { provider_task_id: "task-n" }),
      )

      const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

      expect(adoptable.get("inner")?.jobId).toBe("j-old")
      expect(adoptable.get(adoptionSlot("inner", ["sw-a-0", "sw-x"]))?.jobId).toBe("j-nested")
      expect(adoptable.size).toBe(2)
    })

    it("a row with no stamp at all was made before the stamp existed: its single run is adopted and named as unstamped, a stamped one is not", async () => {
      mocks.rows.push(
        oldVideo("j-old", { node_id: "x" }, { provider_task_id: "task-old" }),
        video("j-root", { node_id: "y" }, { provider_task_id: "task-root" }),
        video("j-in", { node_id: "z", subWorkflowScope: ["sw-a"] }, { provider_task_id: "task-in" }),
      )

      const { adoptable, unstampedSlots } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

      expect(adoptable.get("x")?.jobId).toBe("j-old")
      expect(adoptable.get("y")?.jobId).toBe("j-root")
      expect([...unstampedSlots]).toEqual(["x"])
    })

    it("a fan-out item with no stamp is never adopted, as before the stamp: a started one is left to finish, and its item runs again", async () => {
      mocks.rows.push(
        oldVideo("j-old-item", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "task-old-item" }),
        video("j-root-item", { node_id: "fan", iterationIndex: 1 }, { provider_task_id: "task-root-item" }),
      )

      const { adoptable, adoptableIterations, cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

      expect(adoptableIterations.get("fan")?.has(0)).toBe(false)
      expect(adoptableIterations.get("fan")?.get(1)?.jobId).toBe("j-root-item")
      expect(adoptable.size).toBe(0)
      expect(cancelled).toBe(0)
      expect(mocks.updateMock).not.toHaveBeenCalled()
    })

    it("a scope that is not a list of strings names no slot: the row is not adopted", async () => {
      mocks.rows.push(video("j-bad", { node_id: "inner", subWorkflowScope: "sw-a" }, { provider_task_id: "task-bad", provider: "kling-3.0" }))

      const { adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

      expect(adoptable.size).toBe(0)
    })
  })

  it("an iteration index that is not a whole number cannot be matched to an iteration: left to finish, not adopted", async () => {
    mocks.rows.push(video("j-odd", { node_id: "fan", iterationIndex: "2" }, { provider_task_id: "task-odd" }))
    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.size + adoptableIterations.size).toBe(0)
    expect(cancelled).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
  })

  // Every model on the routable list has the flag on (its type admits only
  // `true`), so the "off" half uses a model the list does not hold, turned on
  // through the flag alone.
  it("model-agnostic: the routable list's flag decides — the same started run is cancelled for its re-run while its model's flag is off, and adopted once it is on", async () => {
    const other = () => video("j-other", { node_id: "fan", iterationIndex: 1, provider: "kling-3.0" }, { provider_task_id: "task-other" })

    mocks.rows.push(other())
    const off = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(off.adoptableIterations.size).toBe(0)
    expect(off.cancelled).toBe(1)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-other")

    vi.clearAllMocks()
    mocks.rows.length = 0
    mocks.flipCalls.length = 0
    mocks.rows.push(other())
    routable.alsoFollowed.add("kling-3.0")
    const on = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(on.adoptableIterations.get("fan")?.get(1)?.jobId).toBe("j-other")
    expect(on.cancelled).toBe(0)
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("a segmented run (Generate Video Pro) keeps its own rule: the resume cancels it for its re-run, which reuses the work it made — never adopted here", async () => {
    mocks.rows.push(
      { id: "j-pro", input_data: { node_id: "pro", iterationIndex: 0, type: "generate-video-pro", provider: "seedance-2-5" }, job_type: "generate-video-pro", provider_task_id: null, video_send_started_at: T0 },
      { id: "j-pro-1", input_data: { node_id: "pro-1", type: "generate-video-pro", provider: "seedance-2-5" }, job_type: "generate-video-pro", provider_task_id: null, video_send_started_at: T0 },
    )
    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)
    expect(adoptable.size + adoptableIterations.size).toBe(0)
    expect(cancelled).toBe(2)
  })

  it("only the resume adopts: a cancel that ends the run leaves every started video to finish and adopts nothing; a punitive stop cancels them all", async () => {
    const rows = () => [
      video("j-0", { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "task-0" }),
      video("j-1", { node_id: "one" }, { video_send_started_at: T0 }),
    ]
    mocks.rows.push(...rows())
    const ended = await cancelInFlightChildJobs("exec-1", "owner-1")
    expect(ended.adoptableIterations.size).toBe(0)
    expect(ended.adoptable.size).toBe(0)
    expect(ended.cancelled).toBe(0)

    mocks.rows.length = 0
    mocks.rows.push(...rows())
    const punitive = await cancelInFlightChildJobs("exec-1", "owner-1", { punitive: true })
    expect(punitive.adoptableIterations.size).toBe(0)
    expect(punitive.cancelled).toBe(2)
  })

  // THE INVARIANT, over every combination: on the resume, a row is either
  // cancelled for its re-run (its call did not go out, or its lane is not one
  // the stop rule leaves to finish), or adopted by the node or iteration it
  // belongs to — never left running while its owner runs again. The only rows
  // left running unadopted have no owner to adopt them: no node id, an index
  // that names no iteration, or a slot an earlier row already took.
  it("invariant: no row the resume leaves running belongs to a node or iteration that will run again", async () => {
    const started: Array<Record<string, unknown>> = [
      { provider_task_id: "task" },
      { video_send_started_at: T0 },
      { provider_kind: "kie-veo", provider_call_started_at: T0 },
      {},
      { provider_kind: "pre-task", provider_call_started_at: T0 },
      // A send whose worker still beats, and one whose worker is gone (a dead send: failed and refunded).
      { status: "processing", video_send_started_at: T0, provider_kind: "pre-task", provider_call_started_at: new Date().toISOString() },
      { status: "processing", video_send_started_at: T0, provider_kind: "pre-task", provider_call_started_at: "2026-01-01T00:00:00Z" },
    ]
    const owners: Array<Record<string, unknown>> = [{ node_id: "n" }, { node_id: "n", iterationIndex: 0 }, { node_id: "n", iterationIndex: 4 }, {}]
    let k = 0
    for (const model of ["seedance-2-5", "kling-3.0", "magi-2"]) {
      for (const s of started) {
        for (const o of owners) {
          // Each combination gets its own node, so only the deliberate duplicates below share a slot.
          const owner = o.node_id ? { ...o, node_id: `n-${k}` } : o
          mocks.rows.push(video(`j-${k}`, { ...owner, provider: model }, s))
          if (k % 7 === 0 && o.node_id) mocks.rows.push(video(`j-${k}-dup`, { ...owner, provider: model }, s))
          k++
        }
      }
    }

    const { adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    const flipped = new Set(flippedIds())
    const takenSlots = new Set<string>()
    for (const row of mocks.rows) {
      const input = row.input_data as Record<string, unknown>
      const nodeId = input.node_id as string | undefined
      const idx = input.iterationIndex as number | undefined
      const adoptedHere = nodeId === undefined ? undefined
        : idx === undefined ? adoptable.get(nodeId)?.jobId : adoptableIterations.get(nodeId)?.get(idx)?.jobId
      const slot = nodeId === undefined ? null : `${nodeId}#${idx ?? "-"}`
      if (adoptedHere === row.id) {
        expect(flipped.has(row.id as string), `${row.id as string} adopted AND cancelled`).toBe(false)
        if (slot) takenSlots.add(slot)
        continue
      }
      if (flipped.has(row.id as string)) continue
      // Left running and not adopted: only a row with no owner it could be
      // handed to — no node id, or a slot an earlier row was adopted for.
      expect(slot === null || takenSlots.has(slot), `${row.id as string} left running while its owner runs again`).toBe(true)
    }
    // Every combination was exercised: some adopted per kind, some cancelled, some left to finish.
    expect(adoptable.size).toBeGreaterThan(0)
    expect(adoptableIterations.size).toBeGreaterThan(0)
    expect(flipped.size).toBeGreaterThan(0)
    // …and nothing a followed lane started was cancelled; the only started rows
    // written are dead sends (sent, no task id, a stale heartbeat), failed and refunded.
    const ids = flippedIds()
    const cancelledIds = new Set(mocks.updateCalls.flatMap((u, i) => (u.status === "cancelled" ? [ids[i]] : [])))
    const failedIds = new Set(mocks.updateCalls.flatMap((u, i) => (u.status === "failed" ? [ids[i]] : [])))
    expect(failedIds.size).toBeGreaterThan(0)
    for (const row of mocks.rows) {
      const input = row.input_data as Record<string, unknown>
      const followedAndStarted = input.provider !== "kling-3.0" && Boolean(row.provider_task_id || row.video_send_started_at || (row.provider_kind === "kie-veo"))
      if (followedAndStarted) expect(cancelledIds.has(row.id as string), `${row.id as string} cancelled though its paid call went out`).toBe(false)
      if (failedIds.has(row.id as string)) {
        expect(row.provider_call_started_at, `${row.id as string} failed though its worker beats`).toBe("2026-01-01T00:00:00Z")
        expect(row.provider_task_id).toBeFalsy()
      }
    }
  })
})

// Every model the alternate route may take, read from the shared list and on
// its REAL flag — no `alsoFollowed` — on both lanes (decided 2026-12-09), so a
// model added to the list is covered here by default. This is the model's half
// of a resume: which of its started videos are adopted, left to finish, or
// failed and refunded. What the node then does with an adoption (polls it, and
// starts nothing new for a dead send when the run was stopped) is the same for
// every model: node-executor-adopted-iteration.test.ts and
// fan-out-adopted-items-orchestrator.test.ts.
describe("cancelInFlightChildJobs — a started video of every routable model, on its own flag", () => {
  const RESUME = { adoptLiveBudgetedRenders: true } as const
  const SENT_AT = "2026-12-09T10:00:00Z"
  const STALE_BEAT = "2026-01-01T00:00:00Z"
  const CASES = ROUTABLE_VIDEO_MODELS.flatMap((model) => (["image-to-video", "text-to-video"] as const).map((lane) => [model, lane] as const))
  const job = (id: string, model: string, lane: string, owner: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id, input_data: { type: lane, provider: model, subWorkflowScope: [], ...owner }, job_type: lane,
    provider_task_id: null, usage_log_id: `ul-${id}`, credits: 40, ...over,
  })
  /** One of each started kind — a task id back, the route's claim, a send whose task id is not back yet (its worker
   *  beating) — and one run never sent. */
  const runs = (model: string, lane: string) => [
    job("j-task", model, lane, { node_id: "fan", iterationIndex: 0 }, { provider_task_id: "task-1", provider_kind: "kie-video" }),
    job("j-routed", model, lane, { node_id: "fan", iterationIndex: 1 }, { provider_task_id: "alt:ref-1", provider_kind: "alternate-route" }),
    job("j-sent", model, lane, { node_id: "one" }, { status: "processing", video_send_started_at: SENT_AT, provider_kind: "pre-task", provider_call_started_at: new Date().toISOString() }),
    job("j-unsent", model, lane, { node_id: "fan", iterationIndex: 2 }, { status: "pending" }),
  ]
  /** The job each write was issued for (its `.eq("id", …)`). */
  const writtenIds = () => mocks.flipCalls.map((calls) => calls.find(([m, a]) => m === "eq" && a[0] === "id")?.[1][1])

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rows.length = 0
    mocks.updateCalls.length = 0
    mocks.flipCalls.length = 0
    schema.ready = true
    routable.alsoFollowed.clear()
    mocks.refundMock.mockResolvedValue(1)
    owned.meteredVerdict.mockResolvedValue("not-metered")
  })

  it("covers every model on the list, the seven that took the rule on 2026-12-09 among them", () => {
    expect(ROUTABLE_VIDEO_MODELS).toEqual(expect.arrayContaining([
      "wan-3", "wan-3-prime", "minimax-h3", "kling-4", "kling-4-flash", "gemini-omni-flash-1-2", "grok-imagine-video-1.5",
    ]))
    expect(CASES).toHaveLength(ROUTABLE_VIDEO_MODELS.length * 2)
  })

  it.each(CASES)("%s, %s: the resume adopts each started run for its own node or item — none is cancelled, refunded or sent again; only the run never sent is", async (model, lane) => {
    mocks.rows.push(...runs(model, lane))

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptableIterations.get("fan")?.get(0)?.jobId).toBe("j-task")
    expect(adoptableIterations.get("fan")?.get(1)?.jobId).toBe("j-routed")
    expect(adoptableIterations.get("fan")?.has(2)).toBe(false)
    // Its task id not back yet: adopted while its worker beats, and watched for dying.
    expect(adoptable.get("one")).toMatchObject({ jobId: "j-sent", watchDeadSend: true })
    expect(writtenIds()).toEqual(["j-unsent"])
    expect(cancelled).toBe(1)
    expect(mocks.refundMock.mock.calls).toEqual([["j-unsent"]])
  })

  it.each(CASES)("%s, %s: a cancel that ends the run leaves each started run to finish — not cancelled, not refunded, so its own end charges it once", async (model, lane) => {
    mocks.rows.push(...runs(model, lane))

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(writtenIds()).toEqual(["j-unsent"])
    expect(cancelled).toBe(1)
    expect(mocks.refundMock.mock.calls).toEqual([["j-unsent"]])
    expect(adoptable.size + adoptableIterations.size).toBe(0)
  })

  it.each(CASES)("%s, %s: a send whose worker died before its task id came back is failed and refunded, released from its node or item, and never adopted", async (model, lane) => {
    const dead = { status: "processing", video_send_started_at: SENT_AT, provider_kind: "pre-task", provider_call_started_at: STALE_BEAT }
    mocks.rows.push(
      job("j-dead", model, lane, { node_id: "one" }, dead),
      job("j-dead-item", model, lane, { node_id: "fan", iterationIndex: 3 }, dead),
    )

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.size + adoptableIterations.size).toBe(0)
    expect(cancelled).toBe(0)
    expect(writtenIds()).toEqual(["j-dead", "j-dead-item"])
    expect(mocks.updateCalls.map((u) => u.status)).toEqual(["failed", "failed"])
    for (const u of mocks.updateCalls) expect(u.input_data).not.toHaveProperty("node_id")
    expect(mocks.refundMock.mock.calls.map((c) => c[0]).sort()).toEqual(["j-dead", "j-dead-item"])
  })
})

// An Extend Video whose continuation a routable model makes (decided 2026-12-09):
// its recipe's generation model sends through the default send, which marks it,
// so the resume follows it like that model's own runs. Every recipe whose
// generation model is on the routable list, read from the recipe table: one on
// the default route is followed; one on a lane of its own (`transport`) is not,
// and is cancelled and refunded for its re-run as before. Until its task id is
// stored (decided 2026-12-10, lib/extend-sent-task.ts) its worker's heartbeat
// is all that tells a live send from a dead one; once stored, it is adopted as
// any paid run is.
describe("cancelInFlightChildJobs — a started Extend Video whose generation model is routable", () => {
  const RESUME = { adoptLiveBudgetedRenders: true } as const
  const SENT_AT = "2026-12-10T10:00:00Z"
  const STALE_BEAT = "2026-01-01T00:00:00Z"
  const ROUTABLE_RECIPES = Object.entries(TAIL_RECIPES).filter(([, r]) => ROUTABLE_VIDEO_MODELS.includes(r.genModel))
  const FOLLOWED = ROUTABLE_RECIPES.filter(([, r]) => r.transport === undefined).map(([p]) => [p] as const)
  const OWN_LANE = ROUTABLE_RECIPES.filter(([, r]) => r.transport !== undefined).map(([p]) => [p] as const)
  const extend = (id: string, provider: string, owner: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id, input_data: { type: "extend-video", provider, subWorkflowScope: [], ...owner }, job_type: "extend-video",
    provider_task_id: null, usage_log_id: `ul-${id}`, credits: 40, ...over,
  })
  /** A send its worker is still making (sent, no task id ever stored, the heartbeat fresh). */
  const liveSend = () => ({ status: "processing", video_send_started_at: SENT_AT, provider_kind: "pre-task", provider_call_started_at: new Date().toISOString() })
  const writtenIds = () => mocks.flipCalls.map((calls) => calls.find(([m, a]) => m === "eq" && a[0] === "id")?.[1][1])

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rows.length = 0
    mocks.updateCalls.length = 0
    mocks.flipCalls.length = 0
    schema.ready = true
    routable.alsoFollowed.clear()
    mocks.refundMock.mockResolvedValue(1)
    owned.meteredVerdict.mockResolvedValue("not-metered")
  })

  it("finds both kinds in the recipe table: Kling 4.0's and HappyWan's extends among the followed, Gemini Omni Flash 1.2's on its own lane", () => {
    expect(FOLLOWED.map(([p]) => p)).toEqual(expect.arrayContaining(["kling-4-extend", "happywan-extend", "happywan-prime-extend", "muse-video-2-extend"]))
    expect(OWN_LANE.map(([p]) => p)).toContain("gemini-omni-flash-1-2-extend")
  })

  it.each(FOLLOWED)("%s: a cancel that ends the run leaves its marked send to finish — not cancelled, not refunded", async (provider) => {
    mocks.rows.push(extend("j-sent", provider, { node_id: "ext" }, liveSend()), extend("j-unsent", provider, { node_id: "other" }, { status: "pending" }))

    const { cancelled } = await cancelInFlightChildJobs("exec-1", "owner-1")

    expect(writtenIds()).toEqual(["j-unsent"])
    expect(cancelled).toBe(1)
    expect(mocks.refundMock.mock.calls).toEqual([["j-unsent"]])
  })

  it.each(FOLLOWED)("%s: the resume adopts a send its worker is still making, for its node or list item, and watches it", async (provider) => {
    mocks.rows.push(
      extend("j-sent", provider, { node_id: "ext" }, liveSend()),
      extend("j-item", provider, { node_id: "fan", iterationIndex: 1 }, liveSend()),
    )

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.get("ext")).toMatchObject({ jobId: "j-sent", watchDeadSend: true })
    expect(adoptableIterations.get("fan")?.get(1)).toMatchObject({ jobId: "j-item", watchDeadSend: true })
    expect(cancelled).toBe(0)
    expect(mocks.updateMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it.each(FOLLOWED)("%s: a send whose worker died (a stale heartbeat, no task id) is failed and refunded, released from its node, never adopted", async (provider) => {
    mocks.rows.push(extend("j-dead", provider, { node_id: "ext" }, { ...liveSend(), provider_call_started_at: STALE_BEAT }))

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.size + adoptableIterations.size).toBe(0)
    expect(cancelled).toBe(0)
    expect(mocks.updateCalls.map((u) => u.status)).toEqual(["failed"])
    expect(mocks.updateCalls[0]!.input_data).not.toHaveProperty("node_id")
    expect(mocks.refundMock.mock.calls).toEqual([["j-dead"]])
  })

  it.each(FOLLOWED)("%s: the resume adopts a run whose task is stored, under the extend's declared budget, and watches no send", async (provider) => {
    mocks.rows.push(extend("j-task", provider, { node_id: "ext" }, { ...liveSend(), provider_kind: "kie-standard", provider_task_id: "task-1" }))

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    const adopted = adoptable.get("ext")
    expect(adopted).toMatchObject({ jobId: "j-task", budgetMs: declaredJobBudgetMs("extend-video", { type: "extend-video", provider }) })
    expect(adopted?.budgetMs).toBeGreaterThan(0)
    expect(adopted).not.toHaveProperty("watchDeadSend")
    expect(cancelled).toBe(0)
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it.each(FOLLOWED)("%s: a live run not yet sent is adopted as a live budgeted render (class 3), on its original clocks", async (provider) => {
    const { video_send_started_at: _unmarked, ...unsent } = liveSend()
    mocks.rows.push(extend("j-prep", provider, { node_id: "ext" }, unsent))

    const { cancelled, adoptable } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.get("ext")).toMatchObject({ jobId: "j-prep", clocks: expect.any(Object) })
    expect(adoptable.get("ext")).not.toHaveProperty("watchDeadSend")
    expect(cancelled).toBe(0)
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it.each(FOLLOWED)("%s: a run not yet sent whose worker died (a stale heartbeat) is cancelled and refunded for the re-run, pinned to the stamp it was judged on — never adopted", async (provider) => {
    const { video_send_started_at: _unmarked, ...unsent } = liveSend()
    mocks.rows.push(extend("j-stale", provider, { node_id: "ext" }, { ...unsent, provider_call_started_at: STALE_BEAT }))

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.size + adoptableIterations.size).toBe(0)
    expect(cancelled).toBe(1)
    expect(mocks.updateCalls.map((u) => u.status)).toEqual(["cancelled"])
    expect(mocks.refundMock.mock.calls).toEqual([["j-stale"]])
    const flip = mocks.flipCalls.find((calls) => calls.some(([m, a]) => m === "eq" && a[0] === "id" && a[1] === "j-stale"))
    expect(flip).toContainEqual(["eq", ["provider_call_started_at", STALE_BEAT]])
  })

  it.each(OWN_LANE)("%s: on its own lane nothing marks the send — the resume cancels and refunds its run for the re-run, as before", async (provider) => {
    const { video_send_started_at: _unmarked, ...unmarked } = liveSend()
    mocks.rows.push(extend("j-own", provider, { node_id: "ext" }, unmarked))

    const { cancelled, adoptable, adoptableIterations } = await cancelInFlightChildJobs("exec-1", "owner-1", RESUME)

    expect(adoptable.size + adoptableIterations.size).toBe(0)
    expect(cancelled).toBe(1)
    expect(mocks.updateCalls.map((u) => u.status)).toEqual(["cancelled"])
    expect(mocks.refundMock.mock.calls).toEqual([["j-own"]])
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
