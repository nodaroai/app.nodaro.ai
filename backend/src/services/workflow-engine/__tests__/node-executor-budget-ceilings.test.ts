// @test-watches backend/src/nodes/**
/**
 * Podcast Track 0.11 — budget-aware caps, at the node executor.
 *
 * THE BUG THIS PINS: a final-quality apply-edl render inside a workflow (the
 * podcast templates' Render final runs `quality: "final"` in the DAG, as
 * their copies made before they rendered a Preview first do) was cancelled at 90 minutes by `pollJobToCompletion`'s flat clocks
 * — `NODE_TIMEOUT_MS` (processing) and `POLL_ABSOLUTE_TIMEOUT_MS` (queue wait
 * included) — while its worker, whose heartbeat beats for the handler's own
 * declared budget, kept rendering. The decided rule: a node that declares a
 * budget gets node/poll timeouts = its budget, and the workflow cap grows by
 * the same excess; everything else keeps today's limits exactly.
 *
 * Harness mirrors node-executor-held-job.test.ts: only the external boundaries
 * (Supabase, CreditsService, BullMQ, fetch) are faked, so the real dispatch,
 * the real `buildPayload` apply-edl case and the real poll loop run.
 *
 * Which clock NAMES the timeout: the poll ceiling and the processing ceiling
 * are equal (both 90 min + the same excess) and the poll clock starts first
 * (processing starts at pickup), so the poll check is the one that fires —
 * today as before. The processing ceiling is still pinned: were it left at a
 * flat 90 minutes, it would fire at minute 90 while the poll ceiling waited,
 * and "still running past minute 90" below would fail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { Edl, EdlSegment } from "@nodaro/shared/edl"

const { mockCheckCredits, mockReserveCredits, mockVideoAdd, mockRenderAdd, mockRefund } = vi.hoisted(() => ({
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockVideoAdd: vi.fn(),
  mockRenderAdd: vi.fn(),
  mockRefund: vi.fn(),
}))

const JOB_ID = "job-budget-1"

const db = vi.hoisted(() => ({
  /** The row every status poll reads (the node's job, or a component wrapper). */
  jobRecord: {} as Record<string, unknown>,
  /** `input_data` of the component wrapper job. */
  wrapperInput: {} as Record<string, unknown>,
  /** `jobs` rows of the component's inner execution (the budget scan). */
  innerJobs: [] as Array<Record<string, unknown>>,
  executionStatus: "running",
  jobUpdates: [] as Array<Record<string, unknown>>,
}))

vi.mock("../../../lib/supabase.js", () => {
  /**
   * The cancel's CAS (`cancelJobAndThrow`) as the database runs it: every
   * filter it chains (eq, not, in, and the stop rule's is / or) is replayed
   * over the job's row as the polls read it, so a job whose paid call went out
   * is not flipped.
   */
  async function flipJob(patch: Record<string, unknown>, calls: Array<[string, unknown[]]>) {
    type Replay = Record<string, (...args: unknown[]) => Replay>
    const { memorySupabase } = await import("../../../test/memory-tables.js")
    let replay = (memorySupabase({ tables: { jobs: [{ id: JOB_ID, status: "processing", ...db.jobRecord }] } }).from("jobs") as unknown as Replay).update!(patch)
    for (const [method, args] of calls) replay = replay[method]!(...args)
    const { data } = await (replay.select!("id") as unknown as PromiseLike<{ data: unknown[] | null }>)
    return { data: (data ?? []).length > 0 ? [{ id: JOB_ID }] : [], error: null }
  }
  function builder(table: string) {
    let op: "select" | "insert" | "update" | "delete" | null = null
    let columns = ""
    const filters: Record<string, unknown> = {}
    /** Every filter, in order (what the cancel's CAS is replayed with). */
    const calls: Array<[string, unknown[]]> = []
    let patch: Record<string, unknown> | null = null
    const b: Record<string, unknown> = {}
    b.select = (c?: string) => { if (op === null) { op = "select"; columns = c ?? "" } return b }
    b.eq = (col: string, v: unknown) => { filters[`eq:${col}`] = v; calls.push(["eq", [col, v]]); return b }
    b.in = (col: string, v: unknown) => { filters[`in:${col}`] = v; calls.push(["in", [col, v]]); return b }
    for (const m of ["not", "is", "or"]) b[m] = (...args: unknown[]) => { calls.push([m, args]); return b }
    for (const m of ["order", "limit", "neq"]) b[m] = () => b
    b.insert = () => { op = "insert"; return b }
    b.update = (p: Record<string, unknown>) => { op = "update"; patch = p; if (table === "jobs") db.jobUpdates.push(p); return b }
    b.delete = () => { op = "delete"; return b }
    const one = () => {
      if (table === "jobs") {
        if (op === "insert") return { data: { id: JOB_ID }, error: null }
        if (columns === "input_data") return { data: { input_data: db.wrapperInput }, error: null }
        return { data: db.jobRecord, error: null }
      }
      if (table === "workflow_executions" && columns === "node_states") return { data: { node_states: {} }, error: null }
      return { data: { status: db.executionStatus }, error: null }
    }
    const many = () => {
      if (table === "jobs" && op === "update" && patch?.status === "cancelled") return flipJob(patch, calls)
      if (table === "jobs" && op === "update") {
        return { data: [{ id: JOB_ID, user_id: "user-1", provider_task_id: null }], error: null }
      }
      if (table === "jobs" && op === "select" && filters["eq:workflow_execution_id"] !== undefined) {
        const names = filters["in:job_type"] as string[] | undefined
        return { data: names ? db.innerJobs.filter((r) => names.includes(r.job_type as string)) : [], error: null }
      }
      return { data: [], error: null }
    }
    b.single = async () => one()
    b.maybeSingle = async () => one()
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(many()).then(res, rej)
    return b
  }
  return { supabase: { from: (table: string) => builder(table) } }
})

vi.mock("../../../ee/billing/credits.js", () => ({
  CreditsService: { checkCredits: mockCheckCredits, reserveCredits: mockReserveCredits },
  getModelCreditBaseCost: vi.fn(async () => ({ creditCost: 10 })),
}))
vi.mock("../../../ee/billing/service-margin.js", () => ({ applyServiceMarkup: (n: number) => n }))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: mockVideoAdd } }))
vi.mock("../../../lib/render-queue.js", () => ({ renderQueue: { add: mockRenderAdd } }))
vi.mock("../../../workers/shared.js", () => ({ refundJobCredits: mockRefund }))
vi.mock("../../../lib/credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: vi.fn(async () => 0) }))
vi.mock("../../../lib/app-settings.js", () => ({
  getAppSettings: vi.fn().mockResolvedValue({ cost_markup_percent: 0 }),
}))
vi.mock("../reference-sheet-stage-a.js", () => ({ ensureWorkflowSheetPanels: vi.fn() }))
// Video Analysis reads a post link's length before it reserves (the network
// lane in providers/video/social-post-video.ts). Here the post says no length,
// so the node takes the ceiling path it always took.
vi.mock("../../../providers/video/social-post-video.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/social-post-video.js")>()),
  probeSocialPostVideo: vi.fn(async () => ({ durationSec: null, title: null, isLive: false })),
}))

// Speaker View (until C4) and Speaker Frames (until P3.7) are refused before the
// reserve. This file tests dispatch names and budgets, not pricing, so it lets
// both flags through.
vi.mock("@nodaro/render-rules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/render-rules")>()),
  SPEAKER_VIEW_PRICED: true,
  SPEAKER_FRAMES_PRICED: true,
}))

import { executeNode } from "../node-executor.js"
import { NODE_TIMEOUT_MS, POLL_ABSOLUTE_TIMEOUT_MS } from "../types.js"
import type { SimpleNode, OrchestratorContext, ResolvedInputs } from "../types.js"
import { BUDGETED_JOB_NAMES, declaredJobBudgetMs } from "../../../lib/job-budget.js"
import { VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { NODARO_EXCLUSIVE_NODE_TYPES } from "../../../lib/cloud-only-nodes.js"
import { applyEdlRenderBudgetMs } from "../../../providers/video/apply-edl-budget.js"
import { audioSyncRenderBudgetMs } from "../../../providers/audio/audio-sync-budget.js"

const MINUTE = 60_000

/** `minutes` one-minute hard cuts on one source — an n-minute video edit. */
function edl(minutes: number): Edl {
  const segments = Array.from({ length: minutes }, (_, i) => ({
    id: `s${i}`, inMs: i * MINUTE, outMs: (i + 1) * MINUTE, video: "A",
  })) as EdlSegment[]
  return {
    version: 1,
    clock: "master",
    sources: [{ id: "A", url: "https://media.test/episode.mp4", kind: "video" }],
    segments,
  } as unknown as Edl
}

function applyEdlNode(minutes: number, output: "video" | "audio" = "video"): SimpleNode {
  return { id: "cut", type: "apply-edl", data: { edl: edl(minutes), output, quality: "final" } }
}
function vaNode(): SimpleNode {
  return { id: "va", type: "video-analysis", data: { llmModel: "lite", youtubeUrl: "https://youtu.be/dQw4w9WgXcQ" } }
}
function componentNode(): SimpleNode {
  return {
    id: "cmp",
    type: "component",
    data: { appSlug: "tighten", componentMetadata: { inputs: [], outputs: [], exposedSettings: [] }, exposedSettings: {} },
  }
}

function makeCtx(over: Partial<OrchestratorContext> = {}): OrchestratorContext {
  return {
    executionId: "exec-1",
    workflowId: "wf-1",
    userId: "user-1",
    triggerType: "manual",
    cancelled: false,
    isAppRun: false,
    billingContext: { payer: "user", userId: "user-1" },
    onJobCreated: vi.fn(),
    ...over,
  } as unknown as OrchestratorContext
}

/** The timeout a budgeted node reports: either clock, naming the budget. */
const timeoutNaming = (ms: number) =>
  new RegExp(`^(Node timeout after ${ms / 1000}s of processing|Poll timeout: job did not complete within ${ms / 1000}s \\(may still be pending in queue\\))$`)
/** Today's message for an unbudgeted node that is processing — byte-identical. */
const TODAY_TIMEOUT = "Poll timeout: job did not complete within 5400s (may still be pending in queue)"

/** Advance fake time in poll-sized bites so the loop actually iterates. */
async function advance(ms: number): Promise<void> {
  const STEP = 5 * MINUTE
  for (let left = ms; left > 0; left -= STEP) {
    await vi.advanceTimersByTimeAsync(Math.min(STEP, left))
  }
}

function run(node: SimpleNode, ctx: OrchestratorContext, inputs: ResolvedInputs = {}) {
  const settled: Array<{ ok: boolean; value: unknown }> = []
  const done = executeNode(node, inputs, [], [node], {}, ctx).then(
    (v) => settled.push({ ok: true, value: v }),
    (e) => settled.push({ ok: false, value: e }),
  )
  return { settled, done }
}

const cancelled = () => db.jobUpdates.filter((u) => u.status === "cancelled")

beforeEach(() => {
  vi.clearAllMocks()
  db.jobUpdates = []
  db.innerJobs = []
  db.wrapperInput = {}
  db.executionStatus = "running"
  mockCheckCredits.mockResolvedValue({ allowed: true, balance: 50_000, watermark: false })
  mockReserveCredits.mockResolvedValue({ usageLogId: "usage-1", creditsReserved: 30, watermark: false })
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("a node that declares no budget keeps today's ceilings EXACTLY", () => {
  it("processing times out at 90 minutes with today's message, and the run's cap is untouched", async () => {
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 10 }
    const ctx = makeCtx()
    const { settled, done } = run(vaNode(), ctx)

    await advance(89 * MINUTE)
    expect(settled).toHaveLength(0)
    await advance(2 * MINUTE)
    await done

    expect(settled[0].ok).toBe(false)
    expect((settled[0].value as Error).message).toBe(TODAY_TIMEOUT)
    expect(TODAY_TIMEOUT).toMatch(timeoutNaming(NODE_TIMEOUT_MS))
    expect(cancelled()).toHaveLength(1)
    expect("budgetExcessMs" in ctx).toBe(false)
  }, 30_000)

  it("an apply-edl whose budget fits inside 90 minutes: the default ceilings too", async () => {
    // A one-minute AUDIO render of one source: its source's prep (a download
    // charged at the 60-minute ceiling, Track 0.19, plus the probes) and one
    // chunk come to ~86 min — inside NODE_TIMEOUT_MS. (Any video render with a
    // source no longer fits: the canvas probes take it past 90.)
    const node = applyEdlNode(1, "audio")
    expect(applyEdlRenderBudgetMs(edl(1), { output: "audio" })).toBeLessThanOrEqual(NODE_TIMEOUT_MS)
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 10 }
    const ctx = makeCtx()
    const { settled, done } = run(node, ctx)

    await advance(91 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toBe(TODAY_TIMEOUT)
    expect("budgetExcessMs" in ctx).toBe(false)
  }, 30_000)
})

describe("an apply-edl node with a long EDL runs under its declared budget", () => {
  // 25 one-minute cuts: one video chunk, a budget of several hours.
  const MINUTES = 25

  it("processing ceiling = the budget the worker's handler declares for the SAME payload; the run's cap grows by the excess", async () => {
    const node = applyEdlNode(MINUTES)
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 10 }
    const ctx = makeCtx()
    const { settled, done } = run(node, ctx)
    await advance(1 * MINUTE)

    // Dispatched under its own name — the registry key IS the node type, so a
    // `jobs` row resolves to the same budget before pickup (job_type =
    // node.type) and after it (job_type = job.name).
    expect(mockVideoAdd).toHaveBeenCalledTimes(1)
    const [jobName, payload] = mockVideoAdd.mock.calls[0] as [string, Record<string, unknown>]
    expect(jobName).toBe(node.type)
    const budget = declaredJobBudgetMs(jobName, payload)!
    expect(budget).toBe(applyEdlRenderBudgetMs(payload.edl as Edl, { output: "video" }))
    expect(budget).toBeGreaterThan(NODE_TIMEOUT_MS + 60 * MINUTE)
    expect(ctx.budgetExcessMs).toBe(budget - NODE_TIMEOUT_MS)

    // Past the flat 90-minute ceiling: still running, nothing cancelled.
    await advance(94 * MINUTE)
    expect(settled).toHaveLength(0)
    expect(cancelled()).toHaveLength(0)

    // Just short of the budget: still running.
    await advance(budget - 95 * MINUTE - 1 * MINUTE)
    expect(settled).toHaveLength(0)

    // Past the budget: cancelled, and the message names the budget.
    await advance(2 * MINUTE)
    await done
    expect(settled[0].ok).toBe(false)
    expect((settled[0].value as Error).message).toMatch(timeoutNaming(budget))
    expect(cancelled()).toHaveLength(1)
  }, 60_000)

  it("a job that never leaves the queue: poll ceiling = POLL_ABSOLUTE_TIMEOUT_MS + the same excess", async () => {
    const node = applyEdlNode(MINUTES)
    db.jobRecord = { status: "pending", output_data: null, error_message: null, progress: 0 }
    const ctx = makeCtx()
    const { settled, done } = run(node, ctx)
    await advance(1 * MINUTE)
    const budget = declaredJobBudgetMs("apply-edl", mockVideoAdd.mock.calls[0][1])!
    const pollCeiling = POLL_ABSOLUTE_TIMEOUT_MS + (budget - NODE_TIMEOUT_MS)

    await advance(94 * MINUTE)
    expect(settled).toHaveLength(0)
    await advance(pollCeiling - 95 * MINUTE + 1 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toBe(
      `Poll timeout: job did not complete within ${pollCeiling / 1000}s (may still be pending in queue)`,
    )
  }, 60_000)

  it("a completed long render returns its output and leaves the excess on the run's cap", async () => {
    const node = applyEdlNode(MINUTES)
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 10 }
    const ctx = makeCtx({ budgetExcessMs: 5 * MINUTE })
    const { settled, done } = run(node, ctx)
    await advance(100 * MINUTE)
    db.jobRecord = { status: "completed", output_data: { videoUrl: "https://out.test/cut.mp4" }, error_message: null, progress: 100, credits_actual: 30 }
    await advance(1 * MINUTE)
    await done
    expect(settled[0].ok, String((settled[0].value as Error)?.message)).toBe(true)
    const budget = declaredJobBudgetMs("apply-edl", mockVideoAdd.mock.calls[0][1])!
    // Summed onto what the run already had (sequential renders add up).
    expect(ctx.budgetExcessMs).toBe(5 * MINUTE + budget - NODE_TIMEOUT_MS)
  }, 60_000)
})

describe("an audio-sync node runs under the budget its source count declares", () => {
  it("dispatched as audio-sync over its wired sources, reserved per source aligned, held to the declared budget", async () => {
    const node: SimpleNode = { id: "sync", type: "audio-sync", data: { label: "Audio Sync", reference: "cam" } }
    const inputs: ResolvedInputs = {
      audioSyncSources: [
        { nodeId: "mic", url: "https://media.test/mic.m4a" },
        { nodeId: "cam", url: "https://media.test/cam.mp4" },
        { nodeId: "wide", url: "https://media.test/wide.mp4" },
      ],
    }
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 10 }
    const ctx = makeCtx()
    const { settled, done } = run(node, ctx, inputs)
    await advance(1 * MINUTE)

    expect(mockVideoAdd).toHaveBeenCalledTimes(1)
    const [jobName, payload] = mockVideoAdd.mock.calls[0] as [string, Record<string, unknown>]
    expect(jobName).toBe("audio-sync")
    expect(payload.sources).toEqual([
      { id: "mic", url: "https://media.test/mic.m4a" },
      { id: "cam", url: "https://media.test/cam.mp4" },
      { id: "wide", url: "https://media.test/wide.mp4" },
    ])
    expect(payload.reference).toBe("cam")
    expect(mockReserveCredits.mock.calls[0]?.some((a: unknown) => a === "audio-sync:3src")).toBe(true)
    const budget = declaredJobBudgetMs(jobName, payload)!
    expect(budget).toBe(audioSyncRenderBudgetMs(3))
    expect(ctx.budgetExcessMs).toBe(budget - NODE_TIMEOUT_MS)

    await advance(94 * MINUTE)
    expect(settled).toHaveLength(0)
    await advance(budget - 95 * MINUTE + 1 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toMatch(timeoutNaming(budget))
  }, 60_000)
})

describe("an ADOPTED in-flight job (orchestrator resume) polls under the budget its row declares", () => {
  it("not cancelled at minute 90, and the resumed run's cap grows by the same excess", async () => {
    const budget = 4 * 60 * MINUTE
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 50 }
    const ctx = makeCtx({ adoptableJobs: new Map([["cut", { jobId: JOB_ID, budgetMs: budget }]]) })
    const { settled, done } = run(applyEdlNode(25), ctx)
    await advance(95 * MINUTE)
    expect(settled).toHaveLength(0)
    expect(mockVideoAdd).not.toHaveBeenCalled() // adopted, not re-dispatched
    expect(ctx.budgetExcessMs).toBe(budget - NODE_TIMEOUT_MS)
    db.jobRecord = { status: "completed", output_data: { videoUrl: "https://out.test/cut.mp4" }, error_message: null, progress: 100 }
    await advance(1 * MINUTE)
    await done
    expect(settled[0].ok).toBe(true)
  }, 30_000)

  // Track 0.11 follow-up: a LIVE render re-attached on a resume is timed from
  // its row (`clocks`), so a re-pick never grants a fresh budget — without it,
  // an orchestrator that re-picked every hour would wait on the render forever.
  it("a live render adopted 100 minutes into a 3-hour budget times out ~80 minutes later — not 3 hours later", async () => {
    const budget = 3 * 60 * MINUTE
    const now = Date.now()
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 50 }
    const clocks = { dispatchedAtMs: now - 101 * MINUTE, processingStartedAtMs: now - 100 * MINUTE }
    const ctx = makeCtx({ adoptableJobs: new Map([["cut", { jobId: JOB_ID, budgetMs: budget, clocks }]]) })
    const { settled, done } = run(applyEdlNode(25), ctx)

    // 178 min since dispatch, 177 since pickup: inside the budget.
    await advance(77 * MINUTE)
    expect(settled).toHaveLength(0)
    expect(mockVideoAdd).not.toHaveBeenCalled()

    // 181 min since dispatch: the ORIGINAL budget is spent.
    await advance(3 * MINUTE)
    await done
    expect(settled[0].ok).toBe(false)
    expect((settled[0].value as Error).message).toMatch(timeoutNaming(budget))
    expect(cancelled()).toHaveLength(1)
  }, 30_000)

  it("a render adopted AFTER its budget is spent is cancelled on the first tick (as it would have been without the re-pick)", async () => {
    const budget = 3 * 60 * MINUTE
    const now = Date.now()
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 90 }
    const clocks = { dispatchedAtMs: now - 190 * MINUTE, processingStartedAtMs: now - 185 * MINUTE }
    const ctx = makeCtx({ adoptableJobs: new Map([["cut", { jobId: JOB_ID, budgetMs: budget, clocks }]]) })
    const { settled, done } = run(applyEdlNode(25), ctx)
    await advance(1 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toMatch(timeoutNaming(budget))
  }, 30_000)

  it("the processing clock alone also counts from the original pickup", async () => {
    const budget = 3 * 60 * MINUTE
    const now = Date.now()
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 50 }
    // Dispatch clock unknown (falls back to now): only the pickup is on the row.
    const clocks = { processingStartedAtMs: now - 170 * MINUTE }
    const ctx = makeCtx({ adoptableJobs: new Map([["cut", { jobId: JOB_ID, budgetMs: budget, clocks }]]) })
    const { settled, done } = run(applyEdlNode(25), ctx)
    await advance(9 * MINUTE)
    expect(settled).toHaveLength(0)
    await advance(2 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toBe(`Node timeout after ${budget / 1000}s of processing`)
  }, 30_000)
})

describe("every registered budgeted job is dispatched under its node type's own name", () => {
  // A registry entry is keyed by BullMQ job name, and a `jobs` row carries the
  // NODE type in `job_type` until the video worker's pickup overwrites it with
  // the job name. The row readers (stale sweeps, component waits) therefore
  // need the two to be the same string for every budgeted type.
  // A fixture is the node plus the inputs its upstream wiring would resolve to
  // (audio-sync reads its recordings off the resolved `sources` edges).
  const FIXTURES: Record<string, () => { node: SimpleNode; inputs?: ResolvedInputs }> = {
    "apply-edl": () => ({ node: applyEdlNode(3) }),
    // Split into Chunks: its budget is bounded by the 200-part cap at its part length.
    "split-media": () => ({ node: { id: "split", type: "split-media", data: { label: "Split", chunkDuration: 10 } }, inputs: { videoUrl: "https://media.test/v.mp4" } }),
    // Speaker View's node (C3.2): its one-camera edit needs no transcript. The
    // run is refused as "not priced yet" until C4, so this file lets the price
    // flag through (below) to test what it tests: the dispatch name and budget.
    "speaker-view": () => ({ node: { id: "view", type: "speaker-view", data: { label: "Speaker View", edl: edl(3), quality: "final" } } }),
    // Speaker Frames' node (P3.6): its edit folds onto the `edl` wire.
    "speaker-frames": () => ({ node: { id: "frames", type: "speaker-frames", data: { label: "Speaker Frames" } }, inputs: { inputs: [JSON.stringify(edl(3))] } }),
    "audio-sync": () => ({
      node: { id: "sync", type: "audio-sync", data: { label: "Audio Sync" } },
      inputs: {
        audioSyncSources: [
          { nodeId: "mic", url: "https://media.test/mic.m4a" },
          { nodeId: "cam", url: "https://media.test/cam.mp4" },
        ],
      },
    }),
    // Speaker Map's node (a worker unit): its recordings and transcript land in unitInputs.
    "speaker-map": () => ({
      node: { id: "map", type: "speaker-map", data: { label: "Speaker Map" } },
      inputs: {
        unitInputs: {
          sources: [
            { id: "cam1", url: "https://media.test/cam1.mp4", kind: "video" },
            { id: "cam2", url: "https://media.test/cam2.mp4", kind: "video" },
          ],
          transcript: JSON.stringify({ words: [{ text: "hi", startMs: 0, endMs: 500, speaker: "A" }, { text: "yo", startMs: 600, endMs: 900, speaker: "B" }] }),
        },
      },
    }),
    "silence-detect": () => ({
      node: { id: "silence", type: "silence-detect", data: { label: "Silence Detect" } },
      inputs: { audioUrl: "https://media.test/episode.m4a" },
    }),
    // Image to 3D (a worker unit): a front photo; its budget is an ultra model's two-hour run.
    "image-to-3d": () => ({ node: { id: "model", type: "image-to-3d", data: { label: "Image to 3D", geometryQuality: "ultra" } }, inputs: { unitInputs: { front: "https://media.test/front.png" } } }),
    // Shot Cuts (a worker unit): one video; its budget is sized for the 30-minute cap.
    "shot-cuts": () => ({ node: { id: "shots", type: "shot-cuts", data: { label: "Shot Cuts" } }, inputs: { videoUrl: "https://media.test/v.mp4" } }),
    // Extend Video: a followed tail recipe's run (its budget is its recipe's render and stitch).
    "extend-video": () => ({ node: { id: "extend", type: "extend-video", data: { label: "Extend Video", provider: "kling-4-extend", duration: 5 } }, inputs: { videoUrl: "https://media.test/v.mp4" } }),    // Video Upscale: its budget is a route-made draft's 4K finish only; any upscale dispatches by the name.
    "video-upscale": () => ({ node: { id: "upscale", type: "video-upscale", data: { label: "Upscale Video", provider: "veo-1080p" } }, inputs: { kieTaskId: "veo-task-1" } }),
  }

  // A budgeted job registered before its node exists (Speaker Frames' node
  // landed in P3.6; Cast Swap's budget leads its node). The tripwire: a name
  // listed here that has become a Nodaro-exclusive node fails until its
  // fixture replaces it.
  const AWAITING_NODE: Record<string, string> = {
    "cast-swap": "node lands in Plan 3",
    "cast-swap-full-quality": "a trend run's Full Quality redo; no node of its own",
  }

  it("a budget awaiting its node is not a node yet", () => {
    for (const [name, why] of Object.entries(AWAITING_NODE)) {
      expect(BUDGETED_JOB_NAMES, name).toContain(name)
      expect(NODARO_EXCLUSIVE_NODE_TYPES.has(name), `${name} is a node now — add its dispatch fixture and drop it from AWAITING_NODE (${why})`).toBe(false)
      expect(FIXTURES[name], name).toBeUndefined()
    }
  })

  it("has a dispatch fixture for every registered name, and each dispatches as its node type", async () => {
    for (const name of BUDGETED_JOB_NAMES) {
      if (name in AWAITING_NODE) continue
      const make = FIXTURES[name]
      expect(make, `add a dispatch fixture for budgeted job "${name}"`).toBeTypeOf("function")
      mockVideoAdd.mockClear()
      db.jobRecord = { status: "completed", output_data: { videoUrl: "https://out.test/x.mp4" }, error_message: null, progress: 100 }
      const { node, inputs } = make()
      const { done } = run(node, makeCtx(), inputs)
      await advance(1 * MINUTE)
      await done
      expect(mockVideoAdd.mock.calls[0]?.[0]).toBe(node.type)
      expect(node.type).toBe(name)
    }
  }, 30_000)
})

describe("a component node waits COMPONENT_TIMEOUT_MS + its inner execution's excess", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ jobId: "wrap-1" }) })))
  })

  it("nothing budgeted inside: times out at 90 minutes with today's message", async () => {
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 10 }
    db.wrapperInput = { _executionId: "inner-1" }
    const ctx = makeCtx()
    const { settled, done } = run(componentNode(), ctx)
    await advance(89 * MINUTE)
    expect(settled).toHaveLength(0)
    await advance(2 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toBe("Component execution timed out after 90 minutes")
    expect("budgetExcessMs" in ctx).toBe(false)
  }, 30_000)

  it("an inner long render: not abandoned at minute 90; on completion the parent's cap grows by the inner excess", async () => {
    const innerRow = { job_type: "apply-edl", input_data: { edl: edl(25), output: "video", type: "apply-edl" } }
    const innerExcess = declaredJobBudgetMs("apply-edl", innerRow.input_data)! - NODE_TIMEOUT_MS
    expect(innerExcess).toBeGreaterThan(30 * MINUTE)
    db.innerJobs = [innerRow]
    db.wrapperInput = { _executionId: "inner-1" }
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 40 }
    const ctx = makeCtx()
    const { settled, done } = run(componentNode(), ctx)

    await advance(90 * MINUTE + innerExcess - 5 * MINUTE)
    expect(settled).toHaveLength(0)

    db.jobRecord = { status: "completed", output_data: { _executionId: "inner-1" }, error_message: null, progress: 100, credits_actual: 30 }
    await advance(1 * MINUTE)
    await done
    expect(settled[0].ok, String((settled[0].value as Error)?.message)).toBe(true)
    expect(ctx.budgetExcessMs).toBe(innerExcess)
  }, 60_000)

  it("a component that finishes INSIDE 90 minutes still grows the parent's cap by its inner excess (as a direct long render would)", async () => {
    const innerRow = { job_type: "apply-edl", input_data: { edl: edl(25), output: "video", type: "apply-edl" } }
    const innerExcess = declaredJobBudgetMs("apply-edl", innerRow.input_data)! - NODE_TIMEOUT_MS
    db.innerJobs = [innerRow]
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 40 }
    const ctx = makeCtx()
    const { settled, done } = run(componentNode(), ctx)
    await advance(30 * MINUTE)
    db.jobRecord = { status: "completed", output_data: { _executionId: "inner-1" }, error_message: null, progress: 100, credits_actual: 30 }
    await advance(1 * MINUTE)
    await done
    expect(settled[0].ok).toBe(true)
    expect(ctx.budgetExcessMs).toBe(innerExcess)
  }, 30_000)

  it("an inner long render past its grown limit still times out — naming the grown limit", async () => {
    const innerRow = { job_type: "apply-edl", input_data: { edl: edl(25), output: "video", type: "apply-edl" } }
    const innerExcess = declaredJobBudgetMs("apply-edl", innerRow.input_data)! - NODE_TIMEOUT_MS
    db.innerJobs = [innerRow]
    db.wrapperInput = { _executionId: "inner-1" }
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 40 }
    const { settled, done } = run(componentNode(), makeCtx())
    await advance(90 * MINUTE + innerExcess + 1 * MINUTE)
    await done
    expect((settled[0].value as Error).message).toBe(
      `Component execution timed out after ${Math.round((90 * MINUTE + innerExcess) / MINUTE)} minutes`,
    )
  }, 60_000)
})

// Track 0.13 (review of #1780): an ffmpeg-slot wait rides through adoption and
// re-picks, so neither the first tick of an adopted render nor a re-picked
// attempt's smaller report can cancel a node for time it spent queued.
describe("ffmpeg-slot wait across adoption and re-picks", () => {
  it("an adopted render is credited its earlier wait on the FIRST tick (190 min since dispatch, 60 queued, 180-min budget)", async () => {
    const budget = 3 * 60 * MINUTE
    const now = Date.now()
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 50, slot_wait_ms: 60 * MINUTE }
    const clocks = { dispatchedAtMs: now - 190 * MINUTE, processingStartedAtMs: now - 185 * MINUTE, slotWaitMs: 60 * MINUTE }
    const ctx = makeCtx({ adoptableJobs: new Map([["cut", { jobId: JOB_ID, budgetMs: budget, clocks }]]) })
    const { settled, done } = run(applyEdlNode(25), ctx)
    await advance(1 * MINUTE)
    expect(settled).toHaveLength(0)
    expect(cancelled()).toHaveLength(0)
    db.jobRecord = { ...db.jobRecord, status: "completed", output_data: { videoUrl: "https://out.test/cut.mp4" } }
    await advance(1 * MINUTE)
    await done
    expect(settled[0]?.ok).toBe(true)
  }, 30_000)

  it("a smaller report (a re-pick's or a second processor's) never shrinks the credit", async () => {
    db.jobRecord = { status: "processing", output_data: null, error_message: null, progress: 0, slot_wait_ms: 0 }
    const { settled, done } = run(vaNode(), makeCtx())
    for (let m = 1; m <= 100; m++) { await vi.advanceTimersByTimeAsync(MINUTE); db.jobRecord = { ...db.jobRecord, slot_wait_ms: m * MINUTE } }
    await advance(5 * MINUTE)
    db.jobRecord = { ...db.jobRecord, slot_wait_ms: 1 * MINUTE } // a stale/smaller report
    await advance(1 * MINUTE)
    expect(settled).toHaveLength(0)
    db.jobRecord = { ...db.jobRecord, status: "completed", output_data: { analysis: "ok", text: "done" } }
    await advance(1 * MINUTE)
    await done
    expect(settled[0]?.ok).toBe(true)
  }, 30_000)
})
