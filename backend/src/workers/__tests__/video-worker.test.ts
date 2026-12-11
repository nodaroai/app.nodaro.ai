import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { randomUUID } from "node:crypto"

// ---------------------------------------------------------------------------
// Mocks — vi.hoisted() for variables used inside vi.mock()
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockHasCreditsRef = { value: true }
  const mockRefundJobCredits = vi.fn().mockResolvedValue(undefined)
  // R38: the cancelled metered settle. Default: not a metered job on a cancelled row.
  const mockSettleCancelledMeteredJob = vi.fn().mockResolvedValue(false)
  const mockDiscardEndedJobStores = vi.fn().mockResolvedValue(undefined)
  // R38 (m5): the metered hold of a job discarded at pickup (cancelled while queued for a retry).
  const mockSettleDiscarded = vi.fn().mockResolvedValue(undefined)
  const mockCreateAssetFromJob = vi.fn().mockResolvedValue(undefined)
  // Default: treat every attempt as the final one so existing failure tests
  // exercise the finalize+refund path. Per-test override for the retry case.
  const mockIsFinalJobAttempt = vi.fn().mockReturnValue(true)
  const mockIsPromptBlocked = vi.fn().mockReturnValue(false)
  // The Scene3D provider-grant pass. Identity by default (the overwhelmingly
  // common case: no delivery URL in the payload), overridden per test.
  const mockSignScene3DDeliveryUrls = vi.fn(async (payload: Record<string, unknown>) => payload)
  const mockInitProviders = vi.fn()
  const mockTryInlineReconcile = vi.fn().mockResolvedValue(undefined)
  // Quiet stop (lib/access-blocks.ts): nobody is stopped unless a test says so.
  const mockIsUserQuietStopped = vi.fn().mockResolvedValue(false)

  // Handler mock — a single spy we can configure per test
  const mockHandler = vi.fn().mockResolvedValue(undefined)
  // A handler the private-plugin LOADER contributes (keyed "pro-3d-render"
  // below) and the pre-task refresh it must beat while it runs.
  const mockPluginHandler = vi.fn().mockResolvedValue(undefined)
  const mockRefreshPreTaskSentinel = vi.fn().mockResolvedValue(undefined)

  // Supabase mock
  const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  // Failure-path status CAS chain: update().eq("id").in("status",[...]).select("id").
  // Default: 1 row flipped (we won the race → refund proceeds). Per-test override
  // to [] simulates a concurrent completer/cancel having already moved the row.
  const mockCasSelect = vi.fn().mockResolvedValue({ data: [{ id: "job-1" }], error: null })
  const mockIn = vi.fn().mockReturnValue({ select: mockCasSelect })
  // A park's first-park stamp: update({ lane_queued_at }).eq("id").is("lane_queued_at", null).
  const mockIs = vi.fn().mockResolvedValue({ data: null, error: null })
  const mockEq = vi.fn().mockReturnValue({ single: mockSingle, in: mockIn, is: mockIs })
  const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
  const mockFrom = vi.fn().mockReturnValue({
    select: mockSelect,
    update: mockUpdate,
  })

  // Captured processor callback (and options) from the Worker constructor
  let capturedProcessor: ((job: unknown, token?: string) => Promise<void>) | null = null
  let capturedOptions: Record<string, unknown> | undefined

  return {
    mockHasCreditsRef,
    mockRefundJobCredits,
    mockSettleCancelledMeteredJob,
    mockDiscardEndedJobStores,
    mockSettleDiscarded,
    mockCreateAssetFromJob,
    mockIsFinalJobAttempt,
    mockIsPromptBlocked,
    mockSignScene3DDeliveryUrls,
    mockInitProviders,
    mockTryInlineReconcile,
    mockIsUserQuietStopped,
    mockHandler,
    mockPluginHandler,
    mockRefreshPreTaskSentinel,
    mockFrom,
    mockSingle,
    mockEq,
    mockIn,
    mockCasSelect,
    mockSelect,
    mockUpdate,
    getCapturedProcessor: () => capturedProcessor,
    getCapturedOptions: () => capturedOptions,
    setCapturedOptions: (o: Record<string, unknown> | undefined) => { capturedOptions = o },
    setCapturedProcessor: (p: ((job: unknown, token?: string) => Promise<void>) | null) => { capturedProcessor = p },
  }
})

// BullMQ Worker mock — must be a class (called with `new`)
// Waiting is tested here, so turning limits on is made available; a case sets
// `lanesAvailable.on = false` for the shipped, locked path.
const lanesAvailable = vi.hoisted(() => ({ on: true }))
vi.mock("../../lib/concurrency-lanes/enforcement-available.js", () => ({ get LANES_ENFORCEMENT_AVAILABLE() { return lanesAvailable.on } }))

vi.mock("bullmq", () => {
  class MockWorker {
    on = vi.fn()
    close = vi.fn()
    constructor(_queue: string, processor: (job: unknown, token?: string) => Promise<void>, opts?: Record<string, unknown>) {
      mocks.setCapturedProcessor(processor)
      mocks.setCapturedOptions(opts)
    }
  }
  // The REAL class shape matters: the worker throws `new DelayedError()` after
  // `job.moveToDelayed(...)`, and the drain tests assert `instanceof`.
  class DelayedError extends Error {
    constructor(message = "Delayed") { super(message); this.name = "DelayedError" }
  }
  // A final failure ends the job with no BullMQ retry; the tests assert `instanceof`.
  class UnrecoverableError extends Error {
    constructor(message?: string) { super(message); this.name = "UnrecoverableError" }
  }
  return { Worker: MockWorker, DelayedError, UnrecoverableError }
})

// IORedis mock — must be a class (called with `new`)
vi.mock("ioredis", () => {
  class FakeRedis {}
  return { default: FakeRedis }
})

// Concurrency lanes: the real admission on the gate's JS twin (a fresh store
// per test, enforcement off unless a test turns it on), so every case below
// also runs through admission exactly as production does with lanes off.
const lanes = vi.hoisted(() => ({
  gate: null as unknown,
  sizes: { provider: 1, llm: 2, local: 1, run: 1 },
}))
vi.mock("../../lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => lanes.gate }))
vi.mock("../../lib/concurrency-lanes/sizes.js", () => ({ laneSizesFor: async () => lanes.sizes }))
vi.mock("../../lib/concurrency-lanes/provider-of.js", () => ({ primaryProviderOfJob: () => "kie" }))

vi.mock("@/lib/config.js", () => ({
  config: { REDIS_URL: "redis://localhost:6379", EDITION: "cloud", VIDEO_WORKER_CONCURRENCY: 4 },
  hasCredits: () => mocks.mockHasCreditsRef.value,
  isCloud: () => mocks.mockHasCreditsRef.value,
  isCommunity: () => false,
  isBusiness: () => false,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: mocks.mockFrom },
}))

vi.mock("@/providers/index.js", () => ({
  initProviders: mocks.mockInitProviders,
  // The worker also starts the pasted-key watch; a no-op here (own suite).
  watchProviderCredentials: vi.fn(),
}))

vi.mock("@/config/content-filter.js", () => ({
  isPromptBlocked: mocks.mockIsPromptBlocked,
}))

vi.mock("../../services/scene3d-artifacts/delivery-provider-access.js", () => ({
  signScene3DDeliveryUrlsForProvider: mocks.mockSignScene3DDeliveryUrls,
}))

vi.mock("../shared.js", () => ({
  refundJobCredits: mocks.mockRefundJobCredits,
  settleCancelledMeteredJob: mocks.mockSettleCancelledMeteredJob,
  discardEndedJobStores: mocks.mockDiscardEndedJobStores,
  settleDiscardedCancelledMeteredHold: mocks.mockSettleDiscarded,
  LLM_PRODUCT_JOB_TYPES: new Set(["llm-structured", "generate-3d-scene", "edit-3d-scene"]),
  createAssetFromJob: mocks.mockCreateAssetFromJob,
  isFinalJobAttempt: mocks.mockIsFinalJobAttempt,
}))

// The run-time estimates: the real key builder, a spy for the write.
const stats = vi.hoisted(() => ({ upsert: vi.fn().mockResolvedValue(undefined) }))
vi.mock("../../services/execution-stats.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/execution-stats.js")>()),
  upsertExecutionStats: stats.upsert,
}))

vi.mock("../inline-reconcile.js", () => ({
  tryInlineReconcile: mocks.mockTryInlineReconcile,
}))

// Mock all handler modules to return our controllable mockHandler
vi.mock("../handlers/image-ai.js", () => ({
  imageAIHandlers: { "generate-image": mocks.mockHandler },
}))
vi.mock("../handlers/video-ai.js", () => ({
  // Two distinct job names live behind the unified generate-video node:
  // its payload-builder dispatches `jobName` to either "image-to-video" or
  // "text-to-video" based on whether a start frame is wired. The worker map
  // therefore must route both names to the same handler family — we wire
  // both keys to the controllable spy so a single test can drive either path.
  videoAIHandlers: {
    "image-to-video": mocks.mockHandler,
    "text-to-video": mocks.mockHandler,
    "extend-video": mocks.mockHandler,
  },
}))
vi.mock("../handlers/ffmpeg.js", () => ({
  ffmpegHandlers: { "combine-videos": mocks.mockHandler },
}))
vi.mock("../handlers/audio-ai.js", () => ({
  audioAIHandlers: { "text-to-speech": mocks.mockHandler },
}))
vi.mock("../handlers/suno.js", () => ({
  sunoHandlers: {},
}))
vi.mock("../handlers/entity.js", () => ({
  entityHandlers: {},
}))
// The background scrapes: one controllable handler under each of their job
// types, flagged as the real map flags them (data, not media).
const scrape = vi.hoisted(() => ({ handler: vi.fn().mockResolvedValue(undefined) }))
vi.mock("../handlers/background-scrape.js", () => {
  const handler = Object.assign((job: unknown, ctx: unknown) => scrape.handler(job, ctx), {
    outputIsData: true as const, resumesProviderTask: true as const, ignoresQuietStop: true as const, capacityGroup: "scrape" as const,
  })
  return {
    backgroundScrapeHandlers: { "web-scrape": handler, "site-capture": handler, "meta-ads-scrape": handler, "instagram-scrape": handler },
  }
})

// Private-plugins loader (Stage 1 VCP extraction) — mocked to a no-op so this
// suite never attempts a real `@nodaroai/cloud-plugins` import or builds the
// real toolkit (which eagerly constructs a real BullMQ `Queue` via
// lib/queue.js — this file's `bullmq` mock above only stubs `Worker`). It
// contributes ONE handler, so the liveness tests can show a loader-contributed
// handler and a core one beating the pre-task sentinel alike (the wrap covers
// every handler the worker dispatches, not a map of them);
// load.ts's own suite (lib/private-plugins/__tests__/load.test.ts) covers the
// merge logic. `engines: {}` mirrors `emptyResult()`'s real shape (S8) —
// `video-worker.ts` destructures `engines` off this result and reads
// `engines.surround` unconditionally, so an incomplete mock here throws at
// module-import time, not inside a test body.
vi.mock("@/lib/private-plugins/load.js", () => ({
  loadPrivatePlugins: vi.fn().mockResolvedValue({
    handlers: { "pro-3d-render": mocks.mockPluginHandler }, loaded: [], engines: {},
  }),
}))

// Only the liveness refresh is replaced; the rest of the module stays real for
// the core handlers this suite imports unmocked.
vi.mock("@/lib/reconcile/persistence.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/reconcile/persistence.js")>()),
  refreshPreTaskSentinel: mocks.mockRefreshPreTaskSentinel,
}))

// Mock KieError — must be a real class for instanceof checks
vi.mock("@/providers/kie/client.js", () => {
  class KieError extends Error {
    public readonly internalDetails: string
    public readonly context: string
    constructor(sanitizedMessage: string, internalDetails: string, context: string) {
      super(sanitizedMessage)
      this.name = "KieError"
      this.internalDetails = internalDetails
      this.context = context
    }
  }
  return { KieError }
})

// ---------------------------------------------------------------------------
// Import module under test
// ---------------------------------------------------------------------------

vi.mock("../../lib/access-blocks.js", () => ({
  isUserQuietStopped: mocks.mockIsUserQuietStopped,
  QUIET_STOP_RECHECK_MS: 600_000,
}))

import { createVideoWorker, DRAIN_REQUEUE_DELAY_MS } from "../video-worker.js"
import { PRE_TASK_HEARTBEAT_MS, PRE_TASK_HEARTBEAT_MAX_MS } from "../pre-task-heartbeat.js"
import { STALE_THRESHOLD_MS } from "../../lib/reconcile/types.js"
import { SCENE3D_HEARTBEAT_MS } from "../handlers/scene3d.js"
import { LLM_STRUCTURED_HEARTBEAT_MS } from "../handlers/llm-structured.js"
import { KieError } from "../../providers/kie/client.js"
// Real class (module not mocked) — the worker's self-heal branch discriminates
// on isPostProcessingError, so tests must throw the genuine type.
import { PostProcessingError } from "../../lib/post-processing-error.js"
import { HouseModelRunPendingError } from "../../lib/house-model-failure.js"
import { PROVIDER_SEND_UNCONFIRMED_MESSAGE, ProviderTransportError, readProviderBytes } from "../../providers/transport-error.js"
import { FalSubmitAmbiguousError } from "../../providers/fal/client.js"
import { AlternateRoutePendingError } from "../../lib/alternate-route.js"
// Real class (module not mocked) — the drain branch discriminates on
// instanceof DrainAbortError, so tests must throw the genuine type.
import { DrainAbortError, beginWorkerDrain, _resetWorkerDrainForTests } from "../../lib/worker-drain.js"
// Real journal (module not mocked) with a scripted Redis — the hand-off tests
// drive the actual claim-time refusal, not a stand-in for it.
import { createStageJournal } from "../../lib/private-plugins/stage-journal.js"
import type { PluginStageKey, PluginStageToolkit } from "../../lib/private-plugins/scene3d-contract.js"
import { DelayedError, UnrecoverableError } from "bullmq"
import { ConcurrencyGate, type LaneClient, type WakeTarget } from "../../lib/concurrency-lanes/gate.js"
import { makeFakeLaneClient, makeFakeLaneStore } from "../../lib/concurrency-lanes/__tests__/fake-lane-redis.js"
import { registerWakeTargetsHandler, resetWorkerAdmitHooksForTests } from "../../lib/concurrency-lanes/worker-admit.js"
import { resetServerShareForTests, serverShareOf } from "../../lib/concurrency-lanes/server-share.js"
import { resetLaneColumnsForTests } from "../../lib/concurrency-lanes/columns.js"
import { resetCapacityForTests, capacitySnapshot } from "../worker-capacity.js"

/** A gate on a fresh in-memory twin of Redis. */
function newLaneGate(): ConcurrencyGate {
  const store = makeFakeLaneStore()
  return new ConcurrencyGate({ client: () => makeFakeLaneClient(store) })
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockJobRecord(overrides: Record<string, unknown> = {}) {
  return {
    usage_log_id: "usage-1",
    user_id: "user-1",
    should_watermark: false,
    profiles: { public_outputs: true },
    ...overrides,
  }
}

function makeBullJob(name: string, data: Record<string, unknown> = {}) {
  return {
    name,
    data: { jobId: "job-1", ...data },
    id: "bull-1",
    updateProgress: vi.fn(),
    // BullMQ's in-processor requeue primitive (drain path): the job moves back
    // to the queue WITHOUT spending an attempt.
    moveToDelayed: vi.fn().mockResolvedValue(undefined),
    promote: vi.fn().mockResolvedValue(undefined),
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
  lanes.gate = newLaneGate()
  lanesAvailable.on = true
  resetWorkerAdmitHooksForTests()
  resetLaneColumnsForTests()
  resetServerShareForTests()
  resetCapacityForTests()
  mocks.mockHasCreditsRef.value = true
  mocks.mockSingle.mockResolvedValue({ data: mockJobRecord(), error: null })
  mocks.mockSignScene3DDeliveryUrls.mockImplementation(async (payload: Record<string, unknown>) => payload)
})

describe("createVideoWorker", () => {
  it("initializes providers and captures the processor", () => {
    createVideoWorker()
    expect(mocks.mockInitProviders).toHaveBeenCalled()
    expect(mocks.getCapturedProcessor()).toBeDefined()
  })
})

describe("video worker processor", () => {
  let processor: (job: unknown, token?: string) => Promise<void>

  beforeEach(() => {
    createVideoWorker()
    processor = mocks.getCapturedProcessor()!
    expect(processor).toBeDefined()
  })

  // R38: a metered LLM job whose row was cancelled while it ran still settles
  // its hold — on the cancel unwind and on a failure that lands after the
  // cancel (markJobFailed's CAS loses to `cancelled`; a non-final attempt's
  // retry would be discarded at pickup). The settle helper decides (it is a
  // no-op without a metered spend); the worker must call it and stop there.
  it("R38: a JobCancelledError hands the job to the cancelled metered settle, then discards quietly (no fail, no refund)", async () => {
    const { JobCancelledError } = await import("../../lib/job-cancellation.js")
    const err = new JobCancelledError("job-1")
    mocks.mockHandler.mockRejectedValueOnce(err)
    await expect(processor(makeBullJob("generate-image"))).resolves.toBeUndefined()
    expect(mocks.mockSettleCancelledMeteredJob).toHaveBeenCalledWith("usage-1", "job-1", err)
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: "failed" })) // no markJobFailed
    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    // A cancel that stopped a store (its preview encode) after the original was
    // recorded: the original is deleted and its charge given back.
    expect(mocks.mockDiscardEndedJobStores).toHaveBeenCalledWith("job-1")
  })

  it("R38: a failure on a row cancelled meanwhile (metered) is settled there — not failed, not refunded, not retried", async () => {
    // A non-final attempt too: settled, never rethrown for a retry the pickup would discard.
    const err = new Error("parse failed")
    mocks.mockHandler.mockRejectedValueOnce(err)
    mocks.mockSettleCancelledMeteredJob.mockResolvedValueOnce(true)
    await expect(processor(makeBullJob("generate-image"))).resolves.toBeUndefined()
    expect(mocks.mockSettleCancelledMeteredJob).toHaveBeenCalledWith("usage-1", "job-1", err)
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }))
    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
  })

  it("R38: any other failure (the settle helper declines) takes today's path", async () => {
    mocks.mockHandler.mockRejectedValueOnce(new Error("boom"))
    await expect(processor(makeBullJob("generate-image"))).rejects.toThrow("boom")
    expect(mocks.mockSettleCancelledMeteredJob).toHaveBeenCalledTimes(1)
    expect(mocks.mockRefundJobCredits).toHaveBeenCalledTimes(1)
  })

  it("routes to correct handler for known job type", async () => {
    const job = makeBullJob("generate-image")
    await processor(job)
    expect(mocks.mockHandler).toHaveBeenCalledWith(job, expect.objectContaining({ jobId: "job-1" }))
  })

  // -------------------------------------------------------------------------
  // Scene3D delivery artifacts for an EXTERNAL provider.
  //
  // A 3D Render Pro shot still's URL is the AUTHENTICATED delivery endpoint —
  // its bytes stay in the private scene bucket by contract — so a provider
  // fetching `referenceImageUrls` server-to-server gets a 401. THIS dispatch is
  // where the swap for a signed, bounded GET happens, because it is the one
  // point every lane converges on (orchestrated DAG, canvas Run, REST, MCP) and
  // the last moment before the provider call.
  //
  // The behaviour of the grant itself is proved in
  // `services/scene3d-artifacts/__tests__/delivery-provider-access.test.ts`;
  // what is pinned here is the WIRING: the pass runs with the job OWNER's id
  // (not the actor of whatever request enqueued it), and its result is what the
  // handler receives.
  // -------------------------------------------------------------------------
  it("signs Scene3D delivery URLs with the job owner's identity before the handler runs", async () => {
    const signed = { jobId: "job-1", referenceImageUrls: ["https://private.example/signed?X-Amz-Signature=abc"] }
    mocks.mockSignScene3DDeliveryUrls.mockResolvedValue(signed)

    const job = makeBullJob("generate-image", { referenceImageUrls: ["https://app.nodaro.ai/v1/3d-scene/deliveries/j/assets/a"] })
    await processor(job)

    expect(mocks.mockSignScene3DDeliveryUrls).toHaveBeenCalledWith(
      expect.objectContaining({ referenceImageUrls: ["https://app.nodaro.ai/v1/3d-scene/deliveries/j/assets/a"] }),
      // `jobs.user_id` from the row read at pickup — the delivery's owner.
      "user-1",
    )
    // The handler runs on the SIGNED payload, not the authenticated one.
    expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
    expect((mocks.mockHandler.mock.calls[0][0] as { data: unknown }).data).toBe(signed)
  })

  it("runs the pass BEFORE the handler, so no provider call sees an unsigned URL", async () => {
    const order: string[] = []
    mocks.mockSignScene3DDeliveryUrls.mockImplementation(async (payload: Record<string, unknown>) => {
      order.push("sign")
      return payload
    })
    mocks.mockHandler.mockImplementation(async () => { order.push("handler") })

    await processor(makeBullJob("generate-image"))
    expect(order).toEqual(["sign", "handler"])
  })

  // -------------------------------------------------------------------------
  // INVARIANT — the pickup CAS OVERWRITES `jobs.job_type` with the BullMQ job
  // name. This is a guard, not a description: two systems outside this file
  // are built on the rewrite, and both fail SILENTLY when it stops happening.
  //
  //  1. THE GALLERY. `routes/gallery.ts` (+ its MCP twin
  //     `lib/mcp/tools/gallery.ts`) allowlists rows with
  //     `.in("job_type", [...IMAGE_JOBS, ...VIDEO_JOBS, ...AUDIO_JOBS])`, and
  //     those sets are spelled in QUEUE-NAME vocabulary. Orchestrated DAG rows
  //     are inserted with `job_type = node.type` — `generate-video`,
  //     `modify-image`, `upscale-image` are in no allowlist — so they appear in
  //     the gallery only because this UPDATE rewrites them to the name
  //     payload-builder dispatched under. A production sample had 225 of 400
  //     completed DAG rows depending on it. Weaken the write to
  //     `job_type: row.job_type ?? job.name` and that history vanishes from
  //     every gallery surface with no error anywhere.
  //     (`routes/__tests__/gallery.test.ts` pins the three renames.)
  //  2. THE PLUGIN CONTRACT. `@nodaroai/cloud-plugins` reads the row back
  //     through `tk.jobs.readJob(...).job_type` and sometimes guards on it
  //     (`row.job_type !== "generate-video-pro"`). Such a guard is correct only
  //     because that lane inserts and enqueues the SAME string; a lane that
  //     admits X and enqueues Y must accept BOTH. Trusting the old "backfill"
  //     wording is what left the Scene3D advanced preview lane dark for a day
  //     (private plugins PR #467).
  //
  // The fixture pairs a row that ALREADY carries a different `job_type` with a
  // differently-named BullMQ job — that pairing is the discriminator. A row
  // with a null `job_type` would pass under `?? job.name` too and prove nothing.
  // -------------------------------------------------------------------------
  it("pickup OVERWRITES job_type with the BullMQ job name (gallery + plugin invariant)", async () => {
    // Exactly how the orchestrator inserts a unified generate-video node:
    // `job_type = node.type` = "generate-video", enqueued as "image-to-video".
    mocks.mockSingle.mockResolvedValue({
      data: mockJobRecord({ job_type: "generate-video" }),
      error: null,
    })

    await processor(makeBullJob("image-to-video"))

    const pickup = mocks.mockUpdate.mock.calls.find(
      ([fields]) => (fields as Record<string, unknown> | undefined)?.status === "processing",
    )
    expect(
      pickup,
      "The pickup CAS (`.update({status:\"processing\", …})` in video-worker.ts) did not run — the assertions below cannot judge the job_type invariant.",
    ).toBeDefined()

    const fields = pickup![0] as Record<string, unknown>
    expect(
      fields.job_type,
      "INVARIANT BROKEN: the pickup CAS must set `job_type: job.name` UNCONDITIONALLY. " +
        "The row here already carried job_type=\"generate-video\" (how node-executor.ts inserts a DAG row) " +
        "and was picked up as \"image-to-video\", so a `?? job.name` / `if (!row.job_type)` backfill leaves " +
        "\"generate-video\" on the row. Consequence 1 (gallery): routes/gallery.ts and lib/mcp/tools/gallery.ts " +
        "filter `.in(\"job_type\", …)` with QUEUE names, so the row silently disappears from every gallery surface " +
        "(a prod sample: 225 of 400 completed DAG rows depend on this rewrite). Consequence 2 (plugins): " +
        "@nodaroai/cloud-plugins reads the row via tk.jobs.readJob().job_type and guards on it — the contract is " +
        "that a plugin lane accepts BOTH the type its route admitted and the queue name it enqueued under " +
        "(see lib/private-plugins/types.ts::readJob). Change this only with both consumers changed first.",
    ).toBe("image-to-video")
  })

  // Track 0.13: the pickup names `slot_wait_ms` (migration 451). Staging runs
  // dev against the shared database before the migration reaches it — and a
  // statement naming a missing column is not applied at all, so without the
  // retry every job would be discarded as "not runnable".
  it("pickup retries without slot_wait_ms while the column is missing, and the job runs", async () => {
    const { resetSlotWaitColumnForTests } = await import("../../lib/jobs-slot-wait-column.js")
    try {
      mocks.mockSingle.mockResolvedValue({ data: mockJobRecord(), error: null })
      // The database has the lane columns but not slot_wait_ms: any statement selecting it fails whole.
      mocks.mockCasSelect.mockImplementation(async (columns: string) => (columns.includes("slot_wait_ms")
        ? { data: null, error: { code: "42703", message: "column jobs.slot_wait_ms does not exist" } }
        : { data: [{ id: "job-1" }], error: null }))

      await processor(makeBullJob("generate-image"))

      const selects = mocks.mockCasSelect.mock.calls.map(([c]) => c)
      expect(selects[0]).toContain("slot_wait_ms")
      expect(selects.at(-1)).toBe("id")
      expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
      // The claim that won still recorded the job's BullMQ entry: the lane columns are not blamed for slot_wait_ms.
      const claims = mocks.mockUpdate.mock.calls.map(([f]) => f as Record<string, unknown>).filter((f) => f.status === "processing")
      expect(claims.at(-1)).toMatchObject({ lane_bull_queue: "video-generation", lane_bull_job_id: "bull-1" })
      const { laneColumnsAbsent } = await import("../../lib/concurrency-lanes/columns.js")
      expect(laneColumnsAbsent("jobs")).toBe(false)
    } finally {
      mocks.mockCasSelect.mockReset().mockResolvedValue({ data: [{ id: "job-1" }], error: null })
      resetSlotWaitColumnForTests()
    }
  })

  // Phase 4: BullMQ stall-retry guard + inline recovery (Layer 1).
  it("stall-retry: skips handler AND dispatches to tryInlineReconcile when provider_task_id is set", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: mockJobRecord({
        provider_task_id: "t-existing",
        provider_kind: "kie-suno",
        reconcile_attempts: 0,
        job_type: "suno-generate",
      }),
      error: null,
    })

    const job = makeBullJob("suno-generate")
    await processor(job)

    expect(mocks.mockHandler).not.toHaveBeenCalled()
    // Status update to "processing" is also skipped — we don't touch the row.
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "processing" }),
    )
    // The Layer-1 win: inline reconcile fires immediately instead of waiting
    // for the cron at the kie-suno 30-min threshold.
    expect(mocks.mockTryInlineReconcile).toHaveBeenCalledWith({
      id: "job-1",
      provider_kind: "kie-suno",
      provider_task_id: "t-existing",
      reconcile_attempts: 0,
      job_type: "suno-generate",
      // input_data is now carried through so the fal inline path can recover its
      // endpoint; absent on this record → null.
      input_data: null,
      // When the task was started or claimed (an image route's claim gets a short grace); absent → null.
      provider_call_started_at: null,
    })
  })

  it("stall-retry: passes null provider_kind through (cron will sweep)", async () => {
    // Legacy row from before Phase 1 — provider_task_id set but kind missing.
    // tryInlineReconcile handles this case by logging + returning; the cron's
    // catch-all then sweeps the row.
    mocks.mockSingle.mockResolvedValueOnce({
      data: mockJobRecord({
        provider_task_id: "t-legacy",
        provider_kind: null,
        reconcile_attempts: 0,
        job_type: "generate-image",
      }),
      error: null,
    })

    await processor(makeBullJob("generate-image"))

    expect(mocks.mockTryInlineReconcile).toHaveBeenCalledWith(
      expect.objectContaining({ provider_kind: null }),
    )
  })

  it("normal flow: runs handler when provider_task_id is null", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: mockJobRecord({ provider_task_id: null }),
      error: null,
    })

    const job = makeBullJob("generate-image")
    await processor(job)

    expect(mocks.mockHandler).toHaveBeenCalled()
  })

  it("throws for unknown job type", async () => {
    const job = makeBullJob("unknown-job-type")
    await expect(processor(job)).rejects.toThrow("Unknown job type: unknown-job-type")
  })

  it("updates job to 'processing' before calling handler", async () => {
    const job = makeBullJob("generate-image")
    await processor(job)

    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "processing" }),
    )
  })

  it("sets provider_kind='pre-task' + provider_call_started_at in the processing transition", async () => {
    // Reconcile blind-spot regression: a worker crash between status=processing
    // and the first onTaskCreated used to leave the row invisible to the
    // reconcile cron (NULL provider_call_started_at filter). The pre-task
    // sentinel + timestamp make the row visible at the 30-min threshold, and
    // the sync-sweep marks it failed + refunds the reservation.
    const job = makeBullJob("generate-image")
    await processor(job)

    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "processing",
        provider_kind: "pre-task",
        provider_call_started_at: expect.any(String),
      }),
    )
  })

  it("uses should_watermark from job record in cloud edition", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: mockJobRecord({ should_watermark: true }),
      error: null,
    })

    const job = makeBullJob("generate-image")
    await processor(job)

    expect(mocks.mockHandler).toHaveBeenCalledWith(
      job,
      expect.objectContaining({ shouldWatermark: true }),
    )
  })

  it("always sets shouldWatermark=false in self-hosted edition", async () => {
    mocks.mockHasCreditsRef.value = false
    mocks.mockSingle.mockResolvedValueOnce({
      data: mockJobRecord({ should_watermark: true }),
      error: null,
    })

    const job = makeBullJob("generate-image")
    await processor(job)

    expect(mocks.mockHandler).toHaveBeenCalledWith(
      job,
      expect.objectContaining({ shouldWatermark: false }),
    )
  })

  it("sets isPublicOutput=false when prompt is blocked", async () => {
    mocks.mockIsPromptBlocked.mockReturnValueOnce(true)

    const job = makeBullJob("generate-image", { prompt: "blocked content" })
    await processor(job)

    // The update call should have is_public: false
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ is_public: false }),
    )
  })

  it("creates asset after successful handler", async () => {
    const job = makeBullJob("generate-image")
    await processor(job)
    expect(mocks.mockCreateAssetFromJob).toHaveBeenCalledWith("job-1", "user-1")
  })

  // A handler may end its own run failed or cancelled and then return (a
  // plugin that fails and refunds a job itself): its few seconds must never
  // reach the run-time estimates the progress bars read.
  it.each([
    ["completed", 1],
    ["processing", 1],
    ["failed", 0],
    ["cancelled", 0],
  ])("records the run time of a row the handler left %s %i time(s)", async (status, times) => {
    const statsRow = { started_at: new Date(Date.now() - 4_000).toISOString(), status }
    mocks.mockSelect.mockImplementation((cols?: string) =>
      cols === "started_at, status" ? { eq: () => ({ single: async () => ({ data: statsRow, error: null }) }) } : { eq: mocks.mockEq },
    )
    try {
      await processor(makeBullJob("generate-image", { provider: "nano-banana" }))
    } finally {
      mocks.mockSelect.mockImplementation(() => ({ eq: mocks.mockEq }))
    }
    expect(stats.upsert).toHaveBeenCalledTimes(times)
    if (times) expect(stats.upsert).toHaveBeenCalledWith(expect.objectContaining({ model_identifier: "nano-banana" }), expect.any(Number))
  })

  it("updates job to 'failed' on error", async () => {
    mocks.mockHandler.mockRejectedValueOnce(new Error("handler crashed"))

    const job = makeBullJob("generate-image")
    await expect(processor(job)).rejects.toThrow("handler crashed")

    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: "handler crashed" }),
    )
  })

  it("stores the sanitized message in error_message and the REDACTED internal details in error_detail", async () => {
    mocks.mockHandler.mockRejectedValueOnce(
      new KieError(
        "Image generation failed",
        "KIE API returned 500: internal server error at https://api.kie.ai/v1/x?token=abc",
        "generate-image",
      ),
    )

    const job = makeBullJob("generate-image")
    await expect(processor(job)).rejects.toThrow("Image generation failed")

    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        error_message: "Image generation failed",
        error_detail: "KIE API returned 500: internal server error at api.kie.ai/…",
      }),
    )
  })

  // A model-lane failure (a plugin's Video Analysis roll, rethrown as is) used
  // to land "KIE.ai chat-completions <model> failed (code 422): …" on the
  // node. The person reads the lane error's user-safe sentence; the full
  // diagnostic is the operator's error_detail.
  it("a model-lane failure stores its user-safe sentence and keeps the diagnostic in error_detail", async () => {
    const { LlmLaneError } = await import("../../lib/llm-errors.js")
    const raw = "KIE.ai chat-completions gemini-3-flash failed (code 422): The channel is not available"
    const laneError = new LlmLaneError(raw, { lane: "kie", bodyCode: 422 })
    mocks.mockHandler.mockRejectedValueOnce(laneError)
    const job = makeBullJob("generate-image")
    await expect(processor(job)).rejects.toThrow(raw)
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: laneError.userMessage, error_detail: raw }),
    )
    const written = mocks.mockUpdate.mock.calls.find((c: unknown[]) => (c[0] as { status?: string }).status === "failed")![0] as { error_message: string }
    expect(written.error_message).not.toMatch(/kie|gemini-3-flash/i)
  })

  it("writes error_detail: null for a plain Error (no provider text)", async () => {
    mocks.mockHandler.mockRejectedValueOnce(new Error("handler crashed"))
    const job = makeBullJob("generate-image")
    await expect(processor(job)).rejects.toThrow("handler crashed")
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: "handler crashed", error_detail: null }),
    )
  })

  it("refunds credits on error — passes the ERROR OBJECT so the PostProcessingError type signal survives", async () => {
    const crash = new Error("crash")
    mocks.mockHandler.mockRejectedValueOnce(crash)

    const job = makeBullJob("generate-image")
    await expect(processor(job)).rejects.toThrow()

    // The worker MUST forward the thrown value (not just its message) so
    // refundJobCredits can distinguish a post-provider PostProcessingError
    // (skip) from a pre-provider plain error (refund).
    // A media job never charges a billed content refusal (a Claude step's
    // refusal on its chain refunds): only LLM_PRODUCT_JOB_TYPES opt in.
    expect(mocks.mockRefundJobCredits).toHaveBeenCalledWith("usage-1", "job-1", crash, { chargeBilledRefusal: false })
  })

  it("does NOT trample or refund a concurrently-completed job (failure CAS flips 0 rows)", async () => {
    // Race: a concurrent writer (inflight-reconcile cron / stall re-pick) already
    // moved the row to a terminal state (completed → credits committed + asset
    // delivered, or cancelled → already refunded). The final-attempt failure
    // UPDATE's status CAS (.in("status",["pending","processing"])) then matches 0
    // rows. We must NOT refund (would orphan a delivered+billed result) and the
    // completed status must survive.
    // Two queued CAS results: pickup CAS wins (row was live at pickup), then
    // the failure CAS misses (concurrent writer landed mid-handler).
    mocks.mockCasSelect
      .mockResolvedValueOnce({ data: [{ id: "job-1" }], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
    // Deliberately a PLAIN Error: upgrading it to PostProcessingError would
    // reroute this test into the self-heal branch (row left processing).
    mocks.mockHandler.mockRejectedValueOnce(new Error("post-provider upload 500"))

    const job = makeBullJob("generate-image")
    await expect(processor(job)).rejects.toThrow("post-provider upload 500")

    // The CAS guard was applied. Two DIFFERENT guards run in this path, in
    // order: the worker's own pickup CAS — a parked job is `queued`, so the
    // claim accepts it too (pickupStatusesFor) — and the failure CAS, which is
    // markJobFailed's FAILABLE_STATUSES: "pending_review" never is either.
    const statusFilters = mocks.mockIn.mock.calls.filter((c) => c[0] === "status").map((c) => c[1])
    expect(statusFilters).toEqual([["pending", "queued", "processing"], ["pending", "queued", "processing"]])
    expect(
      mocks.mockIn.mock.calls.every((c) => !(c[1] as string[]).includes("pending_review")),
    ).toBe(true)
    // ...and because 0 rows were flipped, no refund fired.
    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
  })

  it("pickup CAS: discards a job cancelled while queued (0 rows flipped) — handler never runs, no refund", async () => {
    // A1 (audit): cancelling a still-queued job sets status='cancelled' and
    // refunds, but BullMQ queue removal is best-effort — the worker still
    // dequeues the entry. The pickup UPDATE must CAS on live statuses and
    // abort when it flips 0 rows. The old unguarded overwrite resurrected the
    // row to 'processing' and ran the full provider generation: the user kept
    // the refund AND got the output, while we paid the provider.
    mocks.mockCasSelect.mockResolvedValueOnce({ data: [], error: null })

    const job = makeBullJob("generate-image")
    await expect(processor(job)).resolves.toBeUndefined()

    expect(mocks.mockHandler).not.toHaveBeenCalled()
    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed" }),
    )
    // R38 (m5): a metered hold still reserved on the cancelled row is settled at the discard.
    expect(mocks.mockSettleDiscarded).toHaveBeenCalledWith("usage-1", "job-1")
  })

  // -------------------------------------------------------------------------
  // Post-provider self-heal (audit spec, worker branch). A PostProcessingError
  // on the FINAL attempt means the provider already delivered and we already
  // paid — if the row is reconcile-recoverable (persisted task id + a kind the
  // reconcile system owns), marking it failed+charged throws away a result the
  // cron can recover (or a refund the sweep would grant). Leave it
  // `processing`; reconcile drives it to completed or refunded+anomaly.
  // -------------------------------------------------------------------------
  describe("post-provider self-heal branch", () => {
    it.each([
      ["kie-standard", "t-kie"],
      ["kie-suno", "t-suno"],
      ["replicate-prediction", "p-rep"],
      ["heygen", "video-hg"], // D3: leave for the sync-sweep's fail+refund
    ])(
      "final attempt + PostProcessingError + recoverable row (%s) → resolves, row left processing, no refund",
      async (kind, taskId) => {
        // First select: fresh run (no task id → stall guard doesn't divert).
        // Second select: the catch-branch's fresh row read.
        mocks.mockSingle
          .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
          .mockResolvedValueOnce({
            data: { provider_kind: kind, provider_task_id: taskId, status: "processing" },
            error: null,
          })
        mocks.mockHandler.mockRejectedValueOnce(new PostProcessingError("R2 upload failed"))

        const job = makeBullJob("generate-image")
        await expect(processor(job)).resolves.toBeUndefined()

        expect(mocks.mockUpdate).not.toHaveBeenCalledWith(
          expect.objectContaining({ status: "failed" }),
        )
        expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
      },
    )

    it("final attempt + a house-model run given up for now (reference saved) → row left processing for the reconcile, no failure, no refund", async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({
          data: { provider_kind: "house-model", provider_task_id: "ref-house", status: "processing" },
          error: null,
        })
      mocks.mockHandler.mockRejectedValueOnce(
        new HouseModelRunPendingError("House Fixture did not finish within 10 minutes; the run will be checked again.", "house-fixture"),
      )

      const job = makeBullJob("generate-image")
      await expect(processor(job)).resolves.toBeUndefined()

      expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }))
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("final attempt + an alternate route's task left to the recovery → row left processing, no failure, no refund", async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({
          data: { provider_kind: "alternate-route", provider_task_id: "alt:ref-1", status: "processing" },
          error: null,
        })
      mocks.mockHandler.mockRejectedValueOnce(new AlternateRoutePendingError("The video is still being made; it will be checked again."))

      const job = makeBullJob("generate-image")
      await expect(processor(job)).resolves.toBeUndefined()

      expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }))
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("final attempt + a house-model run whose reference was never saved (marked final) → the fail path, refunded", async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
      const err = Object.assign(
        new HouseModelRunPendingError("House Fixture did not finish within 10 minutes; the run will be checked again.", "house-fixture"),
        { deterministic: true as const },
      )
      mocks.mockHandler.mockRejectedValueOnce(err)

      const job = makeBullJob("generate-image")
      await expect(processor(job)).rejects.toThrow()

      expect(mocks.mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }))
      expect(mocks.mockRefundJobCredits).toHaveBeenCalled()
    })

    it("final attempt + PostProcessingError + SYNC kind → existing fail path (refund guard decides)", async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({
          data: { provider_kind: "elevenlabs-sync", provider_task_id: "t-x", status: "processing" },
          error: null,
        })
      const err = new PostProcessingError("R2 upload failed")
      mocks.mockHandler.mockRejectedValueOnce(err)

      const job = makeBullJob("generate-image")
      await expect(processor(job)).rejects.toThrow("R2 upload failed")

      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ status: "failed" }),
      )
      // refundJobCredits receives the typed error and SKIPS internally — the
      // worker must still forward it (refund-direction contract unchanged).
      expect(mocks.mockRefundJobCredits).toHaveBeenCalledWith("usage-1", "job-1", err, { chargeBilledRefusal: false })
    })

    it("final attempt + PostProcessingError + NO provider_task_id → existing fail path", async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({
          data: { provider_kind: "kie-standard", provider_task_id: null, status: "processing" },
          error: null,
        })
      mocks.mockHandler.mockRejectedValueOnce(new PostProcessingError("watermark failed"))

      const job = makeBullJob("generate-image")
      await expect(processor(job)).rejects.toThrow("watermark failed")

      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ status: "failed" }),
      )
    })

    it("row already cancelled at the fresh read → falls through; CAS flips 0 rows → no refund", async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({
          data: { provider_kind: "kie-standard", provider_task_id: "t-1", status: "cancelled" },
          error: null,
        })
      // Pickup CAS wins; failure CAS misses (row is cancelled).
      mocks.mockCasSelect
        .mockResolvedValueOnce({ data: [{ id: "job-1" }], error: null })
        .mockResolvedValueOnce({ data: [], error: null })
      mocks.mockHandler.mockRejectedValueOnce(new PostProcessingError("upload failed"))

      const job = makeBullJob("generate-image")
      await expect(processor(job)).rejects.toThrow("upload failed")

      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("NON-final attempt + PostProcessingError → rethrows without consulting the row", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
      mocks.mockHandler.mockRejectedValueOnce(new PostProcessingError("transient R2 blip"))

      const job = makeBullJob("generate-image")
      await expect(processor(job)).rejects.toThrow("transient R2 blip")

      // Only the initial jobRecord fetch — the self-heal branch (and its
      // fresh select) must not run on retryable attempts.
      expect(mocks.mockSingle).toHaveBeenCalledTimes(1)
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("plain Error + recoverable-looking row → existing fail path (inpaint composite guard)", async () => {
      // REFUND-CRITICAL boundary (handlers/image-ai.ts): compositeInpaint
      // failures throw PLAIN errors precisely so they refund. The self-heal
      // branch must never divert them to reconcile — the cron would
      // "recover" the job by finalizing the raw, un-composited image.
      mocks.mockSingle.mockResolvedValueOnce({
        data: mockJobRecord({ provider_task_id: null }),
        error: null,
      })
      const plain = new Error("composite failed")
      mocks.mockHandler.mockRejectedValueOnce(plain)

      const job = makeBullJob("generate-image")
      await expect(processor(job)).rejects.toThrow("composite failed")

      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ status: "failed" }),
      )
      expect(mocks.mockRefundJobCredits).toHaveBeenCalledWith("usage-1", "job-1", plain, { chargeBilledRefusal: false })
    })
  })

  it("does NOT refund or mark failed on a non-final attempt — BullMQ will retry", async () => {
    // Regression: refunding on a retryable attempt destroys the reservation,
    // so a successful retry commits against an already-refunded usage_log
    // (no-op) → the media is delivered for free.
    mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
    mocks.mockHandler.mockRejectedValueOnce(new Error("transient KIE 503"))

    const job = makeBullJob("generate-image")
    // Still rethrows so BullMQ schedules the retry...
    await expect(processor(job)).rejects.toThrow("transient KIE 503")
    // ...but the reservation is left intact and the row is not marked failed.
    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed" }),
    )
  })

  // -------------------------------------------------------------------------
  // Unified generate-video node — dispatch parity contract.
  //
  // The new node never emits its own `job.name`; payload-builder swaps in
  // either "image-to-video" (start frame wired) or "text-to-video" (text-only).
  // The worker must continue to route those job-name strings to the same i2v
  // and t2v handlers it has always used — no new entries needed in the map,
  // just confirmation that both names still resolve.
  //
  // Adding these guards prevents a future refactor (e.g., introducing a
  // dedicated "generate-video" handler key) from silently breaking dispatch
  // for the unified node while leaving the legacy single-node routes intact.
  // -------------------------------------------------------------------------

  it("dispatch parity: routes 'image-to-video' job.name through videoAIHandlers (generate-video start-frame mode)", async () => {
    const job = makeBullJob("image-to-video", { provider: "kling" })
    await processor(job)
    expect(mocks.mockHandler).toHaveBeenCalledWith(job, expect.objectContaining({ jobId: "job-1" }))
  })

  it("dispatch parity: routes 'text-to-video' job.name through videoAIHandlers (generate-video text-only mode)", async () => {
    const job = makeBullJob("text-to-video", { provider: "kling" })
    await processor(job)
    expect(mocks.mockHandler).toHaveBeenCalledWith(job, expect.objectContaining({ jobId: "job-1" }))
  })

  it("dispatch parity: does NOT recognize 'generate-video' as a job name (payload-builder must rewrite it)", async () => {
    // Regression net: if anyone removes the mode-dispatch swap in
    // payload-builder.ts and lets the raw node type leak through to
    // BullMQ, the worker has nothing to do with it. Surface that as a
    // fast crash, not a silent stall on a queue with no handler.
    const job = makeBullJob("generate-video")
    await expect(processor(job)).rejects.toThrow("Unknown job type: generate-video")
  })

  // -------------------------------------------------------------------------
  // Drain-abort classification (incident 2026-07-15).
  //
  // A DrainAbortError means the WORKER is dying (deploy SIGTERM), not that the
  // job failed: the row must be left exactly as-is (reservation intact, status
  // untouched) and the error rethrown so BullMQ requeues the job with its lock
  // released — the replacement process re-picks it seconds after boot. Marking
  // it failed+refunded would throw away a provider task that is still running
  // (or already delivered) upstream.
  // -------------------------------------------------------------------------

  // 2026-08-18 (recast run f4f503b6): a rethrow SPENDS a BullMQ attempt, and
  // two rollouts inside two minutes (staging deploys on every dev merge)
  // exhausted `attempts: 3` on one paid cycle — the job went failed-permanent
  // in BullMQ while its row sat `processing` for 30 minutes until the reconcile
  // sweep failed it. A drain is the WORKER dying, not the job failing: it must
  // go back to the queue at zero cost — `job.moveToDelayed(now + δ, token)` +
  // `DelayedError`, the same primitive the social-publish worker already uses.
  it("DrainAbortError → moves the job back to the queue WITHOUT spending an attempt (moveToDelayed + DelayedError); row untouched", async () => {
    mocks.mockIsFinalJobAttempt.mockReturnValueOnce(true) // even on the final attempt
    mocks.mockHandler.mockRejectedValueOnce(new DrainAbortError())

    const job = makeBullJob("generate-image")
    await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)

    // Requeued through BullMQ's own primitive, with the processor's lock token,
    // a short delay (the replacement container is already up — Railway rolls
    // the new one in before draining the old), never a long park.
    expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
    const [ts, token] = job.moveToDelayed.mock.calls[0]
    expect(token).toBe("lock-token")
    expect(ts - Date.now()).toBeGreaterThan(0)
    expect(ts - Date.now()).toBeLessThanOrEqual(10_000)

    // Only the pickup jobRecord fetch — no self-heal row re-select.
    expect(mocks.mockSingle).toHaveBeenCalledTimes(1)
    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed" }),
    )
  })

  it("DrainAbortError when moveToDelayed itself fails (lock gone / connection closing) → falls back to the plain rethrow, still no mark-failed/refund", async () => {
    mocks.mockHandler.mockRejectedValueOnce(new DrainAbortError())
    const job = makeBullJob("generate-image")
    job.moveToDelayed.mockRejectedValueOnce(new Error("Missing lock for job bull-1"))

    await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DrainAbortError)

    expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed" }),
    )
  })

  // -------------------------------------------------------------------------
  // A send that may have started paid work (decided 2026-12-10,
  // workers/ambiguous-send.ts): a create whose connection dropped after it
  // left. A retry would send it again, so a job holding nothing to resume
  // from ends now — failed and refunded ONCE, no BullMQ retry. A job holding
  // a saved task or a checkpoint keeps its retries (they resume, never
  // re-send), and so does a job type a private plugin serves.
  // -------------------------------------------------------------------------
  describe("a send that may have started paid work", () => {
    const dropped = () =>
      new ProviderTransportError(
        { provider: "kie", operation: "jobs.createTask" },
        Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" }) }),
        { createsWork: true },
      )
    const neverLeft = () =>
      new ProviderTransportError(
        { provider: "kie", operation: "jobs.createTask" },
        Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), { code: "ECONNREFUSED", syscall: "connect" }) }),
        { createsWork: true },
      )
    const failedWrites = () => mocks.mockUpdate.mock.calls.filter(([row]) => (row as { status?: string }).status === "failed")
    // `clearAllMocks` keeps values queued with `…Once`: a value an earlier case
    // left unread would answer these cases' reads, and one left here would
    // answer the next block's. Start and end with empty queues.
    const emptyQueues = () => {
      mocks.mockIsFinalJobAttempt.mockReset()
      mocks.mockIsFinalJobAttempt.mockReturnValue(true)
      mocks.mockSingle.mockReset()
      mocks.mockSingle.mockResolvedValue({ data: mockJobRecord(), error: null })
    }
    beforeEach(emptyQueues)
    afterEach(emptyQueues)

    it("a job with no saved task and no checkpoint ends now, on a non-final attempt: failed, refunded exactly once, no retry", async () => {
      // Every attempt reads as non-final (the mark decides before the attempt is asked).
      mocks.mockIsFinalJobAttempt.mockReturnValue(false)
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({ data: { provider_task_id: null, output_data: null }, error: null })
      const err = dropped()
      mocks.mockHandler.mockRejectedValueOnce(err)

      await expect(processor(makeBullJob("generate-image"))).rejects.toBeInstanceOf(UnrecoverableError)

      expect(failedWrites()).toHaveLength(1)
      expect(failedWrites()[0]![0]).toMatchObject({ error_message: err.userMessage })
      expect(mocks.mockRefundJobCredits).toHaveBeenCalledTimes(1)
      expect(mocks.mockRefundJobCredits).toHaveBeenCalledWith("usage-1", "job-1", err, { chargeBilledRefusal: false })
    })

    it("a job whose row holds a checkpoint keeps its retries: not failed, not refunded", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({ data: { provider_task_id: null, output_data: { pro: { segments: [{ done: true }] } } }, error: null })
      const err = dropped()
      mocks.mockHandler.mockRejectedValueOnce(err)

      const thrown = await processor(makeBullJob("generate-image")).catch((e: unknown) => e)
      expect(thrown).toBe(err)
      expect(thrown).not.toBeInstanceOf(UnrecoverableError)
      expect(failedWrites()).toHaveLength(0)
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("a job whose row holds a saved provider task keeps its retries (they resume the task)", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({ data: { provider_task_id: "task-1", output_data: null }, error: null })
      const err = dropped()
      mocks.mockHandler.mockRejectedValueOnce(err)

      await expect(processor(makeBullJob("generate-image"))).rejects.toBe(err)
      expect(failedWrites()).toHaveLength(0)
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("a row that cannot be read counts as holding progress: the job keeps its retries", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({ data: null, error: { message: "timeout" } })
      mocks.mockHandler.mockRejectedValueOnce(dropped())

      await expect(processor(makeBullJob("generate-image"))).rejects.not.toBeInstanceOf(UnrecoverableError)
      expect(failedWrites()).toHaveLength(0)
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("an ElevenLabs speech job whose answer was cut while it arrived ends now: failed and refunded once, no transport words stored", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValue(false)
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({ data: { provider_task_id: null, output_data: null }, error: null })
      // The real typed read of a speech answer whose connection closed mid-body.
      const answer = new Response("partial", { status: 200 })
      vi.spyOn(answer, "arrayBuffer").mockRejectedValue(
        Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }),
      )
      const err = await readProviderBytes(answer, { call: { provider: "elevenlabs", operation: "tts" }, createsWork: true }).catch((e: unknown) => e)
      mocks.mockHandler.mockRejectedValueOnce(err)

      await expect(processor(makeBullJob("text-to-speech"))).rejects.toBeInstanceOf(UnrecoverableError)

      expect(failedWrites()).toHaveLength(1)
      const written = failedWrites()[0]![0] as { error_message?: string; error_detail?: string | null }
      expect(written.error_message).toBe((err as ProviderTransportError).userMessage)
      for (const word of ["terminated", "other side closed", "UND_ERR", "elevenlabs"]) {
        expect(`${written.error_message} ${written.error_detail ?? ""}`).not.toContain(word)
      }
      expect(mocks.mockRefundJobCredits).toHaveBeenCalledTimes(1)
    })

    it("a job type a private plugin serves is never ended by the mark (its progress lives outside this row)", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
      mocks.mockSingle.mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
      const err = dropped()
      mocks.mockPluginHandler.mockRejectedValueOnce(err)

      await expect(processor(makeBullJob("pro-3d-render"))).rejects.toBe(err)
      expect(failedWrites()).toHaveLength(0)
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("a request that never left keeps the queue's retries", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
      mocks.mockSingle.mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
      const err = neverLeft()
      mocks.mockHandler.mockRejectedValueOnce(err)

      await expect(processor(makeBullJob("generate-image"))).rejects.toBe(err)
      expect(failedWrites()).toHaveLength(0)
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("on the final attempt the job is refunded exactly once either way", async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        .mockResolvedValueOnce({ data: { provider_task_id: null, output_data: null }, error: null })
      mocks.mockHandler.mockRejectedValueOnce(dropped())

      await expect(processor(makeBullJob("generate-image"))).rejects.toBeInstanceOf(UnrecoverableError)
      expect(failedWrites()).toHaveLength(1)
      expect(mocks.mockRefundJobCredits).toHaveBeenCalledTimes(1)
    })

    // fal's send-once submits (decided 2026-12-10): the SDK's transport throws
    // `FalSubmitAmbiguousError` with no cause chain, its mark an own property.
    // Topaz Rhea throws it as it is; Gemini Omni Flash 1.2 Extend wraps it.
    describe("a fal send-once submit with no request id read", () => {
      const geminiWrapped = (inner: FalSubmitAmbiguousError) =>
        Object.assign(new Error("Gemini Omni Flash 1.2 could not generate the extension. Please try again."), {
          cause: inner,
          internalDetails: inner.internalDetails,
          requestEnded: false,
        })

      it.each([
        ["as the upscale throws it", () => FalSubmitAmbiguousError.answered(502), PROVIDER_SEND_UNCONFIRMED_MESSAGE],
        ["wrapped, as the extend throws it", () => geminiWrapped(FalSubmitAmbiguousError.answered(502)), "Gemini Omni Flash 1.2 could not generate the extension. Please try again."],
      ])("%s: the job ends on this attempt, failed and refunded exactly once, never run again", async (_shape, make, shown) => {
        mocks.mockIsFinalJobAttempt.mockReturnValue(false)
        mocks.mockSingle
          .mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
          .mockResolvedValueOnce({ data: { provider_task_id: null, output_data: null }, error: null })
        const err = make()
        mocks.mockHandler.mockRejectedValueOnce(err)

        await expect(processor(makeBullJob("extend-video"))).rejects.toBeInstanceOf(UnrecoverableError)

        expect(failedWrites()).toHaveLength(1)
        const row = failedWrites()[0]![0] as { error_message?: string; error_detail?: string | null }
        expect(row.error_message).toBe(shown)
        expect(row.error_detail).toBe("submit outcome unknown: HTTP 502")
        expect(`${row.error_message} ${row.error_detail}`).not.toMatch(/fal/i)
        expect(mocks.mockRefundJobCredits).toHaveBeenCalledTimes(1)
      })

      it("a submit that never left keeps the queue's retries: not failed, not refunded", async () => {
        mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false)
        mocks.mockSingle.mockResolvedValueOnce({ data: mockJobRecord({ provider_task_id: null }), error: null })
        const err = geminiWrapped(FalSubmitAmbiguousError.failed(Object.assign(new TypeError("fetch failed"), {
          cause: Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), { code: "ECONNREFUSED", syscall: "connect" }),
        })))
        mocks.mockHandler.mockRejectedValueOnce(err)

        const thrown = await processor(makeBullJob("extend-video")).catch((e: unknown) => e)
        expect(thrown).toBe(err)
        expect(thrown).not.toBeInstanceOf(UnrecoverableError)
        expect(failedWrites()).toHaveLength(0)
        expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
      })
    })
  })

  // -------------------------------------------------------------------------
  // Quiet stop (admin → Users, migration 505). The account's job is accepted
  // and charged like anyone's and NEVER run: no pickup CAS (the row stays
  // `pending`, no pre-task stamp, reservation intact), nothing sent to a
  // provider, and the job goes back to the queue at zero cost to be looked
  // at again later — a release is seen at the next look.
  // -------------------------------------------------------------------------
  describe("quiet stop", () => {
    it("a stopped account's job is parked in the queue: no pickup, no handler, no mark-failed, no refund", async () => {
      mocks.mockIsUserQuietStopped.mockResolvedValueOnce(true)
      const job = makeBullJob("generate-image")
      await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)

      expect(mocks.mockIsUserQuietStopped).toHaveBeenCalledWith("user-1")
      expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
      const [ts, token] = job.moveToDelayed.mock.calls[0]
      expect(token).toBe("lock-token")
      expect(ts - Date.now()).toBeGreaterThan(DRAIN_REQUEUE_DELAY_MS)
      // The row is untouched: no pickup UPDATE, no failure UPDATE.
      expect(mocks.mockUpdate).not.toHaveBeenCalled()
      expect(mocks.mockHandler).not.toHaveBeenCalled()
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
    })

    it("an account that is not stopped is picked up as always", async () => {
      const job = makeBullJob("generate-image")
      await processor(job, "lock-token")
      expect(job.moveToDelayed).not.toHaveBeenCalled()
      expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
    })
  })

  // -------------------------------------------------------------------------
  // Handler liveness (2026-09-15, staging Pro 3D Render job 99ede351; widened
  // 2026-09-22 to every handler).
  //
  // The pickup above stamps `pre-task` on every row, and the reconcile cron
  // fails + refunds a row whose stamp is 30 minutes old. The Pro run never
  // refreshed it and was failed at minute 31 with its worker alive. The wrap
  // first covered only the plugin loader's map; a core ffmpeg long-runner (an
  // hour-long multicam apply-edl cut) had the same exposure. Every handler the
  // worker DISPATCHES is wrapped now — plugin, relay or core — so a job type
  // nobody listed is covered the day it ships.
  // -------------------------------------------------------------------------
  describe("handler liveness (pre-task heartbeat)", () => {
    afterEach(() => { vi.useRealTimers() })

    const runsFor = (ms: number) => () => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

    it("a loader-contributed handler beats the pre-task sentinel for its job for as long as it runs", async () => {
      vi.useFakeTimers()
      mocks.mockPluginHandler.mockImplementationOnce(runsFor(35 * 60_000))
      const job = makeBullJob("pro-3d-render")

      const run = processor(job, "lock-token")
      await vi.advanceTimersByTimeAsync(35 * 60_000)
      await run

      expect(mocks.mockPluginHandler).toHaveBeenCalledWith(job, expect.objectContaining({ jobId: "job-1" }))
      expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBeGreaterThanOrEqual(34)
      expect(new Set(mocks.mockRefreshPreTaskSentinel.mock.calls.map(([id]) => id))).toEqual(new Set(["job-1"]))

      const beats = mocks.mockRefreshPreTaskSentinel.mock.calls.length
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBe(beats)
    })

    // The wrap used to cover ONLY the plugin map; a core ffmpeg long-runner
    // (an hour-long multicam apply-edl cut) aged into the 30-minute sweep with
    // its worker still rendering. Every handler the worker dispatches beats now.
    it("a CORE handler is wrapped too: a long ffmpeg run beats the sentinel for as long as it runs", async () => {
      vi.useFakeTimers()
      mocks.mockHandler.mockImplementationOnce(runsFor(35 * 60_000))
      const job = makeBullJob("combine-videos")

      const run = processor(job, "lock-token")
      await vi.advanceTimersByTimeAsync(35 * 60_000)
      await run

      expect(mocks.mockHandler).toHaveBeenCalledWith(job, expect.objectContaining({ jobId: "job-1" }))
      expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBeGreaterThanOrEqual(34)
      expect(new Set(mocks.mockRefreshPreTaskSentinel.mock.calls.map(([id]) => id))).toEqual(new Set(["job-1"]))

      const beats = mocks.mockRefreshPreTaskSentinel.mock.calls.length
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBe(beats)
    })

    it("a short core handler settles before the first beat — nothing is refreshed for it", async () => {
      vi.useFakeTimers()
      mocks.mockHandler.mockImplementationOnce(runsFor(PRE_TASK_HEARTBEAT_MS - 1))

      const run = processor(makeBullJob("generate-image"), "lock-token")
      await vi.advanceTimersByTimeAsync(PRE_TASK_HEARTBEAT_MS - 1)
      await run

      expect(mocks.mockHandler).toHaveBeenCalled()
      expect(mocks.mockRefreshPreTaskSentinel).not.toHaveBeenCalled()
    })

    it("the hung-handler backstop survives the wrap: beats stop at the cap and a core handler that never settles ages into the sweep", async () => {
      vi.useFakeTimers()
      mocks.mockHandler.mockImplementationOnce(runsFor(PRE_TASK_HEARTBEAT_MAX_MS + 60 * 60_000))

      const run = processor(makeBullJob("generate-image"), "lock-token")
      await vi.advanceTimersByTimeAsync(PRE_TASK_HEARTBEAT_MAX_MS)
      // It beat the WHOLE way to the cap (every interval but the capped tick),
      // not merely once — so a wrap that stopped early would fail here too.
      const beatsAtCap = mocks.mockRefreshPreTaskSentinel.mock.calls.length
      expect(beatsAtCap).toBeGreaterThanOrEqual(Math.floor(PRE_TASK_HEARTBEAT_MAX_MS / PRE_TASK_HEARTBEAT_MS) - 1)

      // A full sweep threshold past the cap: not one more beat, so the stamp
      // has aged past STALE_THRESHOLD_MS["pre-task"] by the time the run ends.
      await vi.advanceTimersByTimeAsync(STALE_THRESHOLD_MS["pre-task"] + PRE_TASK_HEARTBEAT_MS)
      expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBe(beatsAtCap)

      await vi.advanceTimersByTimeAsync(60 * 60_000)
      await run
    })

    // A handler whose legitimate run outlives the default cap (apply-edl on a
    // direct lane, hours of ffmpeg) declares its own budget — the one it gives
    // its own work — and the dispatch site honours it: the beats continue past
    // the default cap and stop at the declared budget instead.
    it("a handler that declares its own liveness budget beats past the default cap, up to that budget", async () => {
      vi.useFakeTimers()
      const budgetMs = PRE_TASK_HEARTBEAT_MAX_MS + 3 * 60 * 60_000
      const declared = Object.assign(
        vi.fn(async (_job: unknown, _ctx: unknown) => { await runsFor(budgetMs + 60 * 60_000)() }),
        { livenessBudgetMs: vi.fn(() => budgetMs) },
      )
      mocks.mockHandler.mockImplementationOnce((job: unknown, ctx: unknown) => declared(job, ctx))
      ;(mocks.mockHandler as unknown as { livenessBudgetMs?: unknown }).livenessBudgetMs = declared.livenessBudgetMs
      try {
        const job = makeBullJob("combine-videos")
        const run = processor(job, "lock-token")

        await vi.advanceTimersByTimeAsync(PRE_TASK_HEARTBEAT_MAX_MS + 60 * 60_000)
        // The dispatch site asked the handler for its budget, with the job.
        expect(declared.livenessBudgetMs).toHaveBeenCalledWith(job)
        const pastDefault = mocks.mockRefreshPreTaskSentinel.mock.calls.length
        expect(pastDefault).toBeGreaterThan(Math.floor(PRE_TASK_HEARTBEAT_MAX_MS / PRE_TASK_HEARTBEAT_MS))

        await vi.advanceTimersByTimeAsync(2 * 60 * 60_000) // → the declared budget
        const atBudget = mocks.mockRefreshPreTaskSentinel.mock.calls.length
        expect(atBudget).toBeGreaterThanOrEqual(Math.floor(budgetMs / PRE_TASK_HEARTBEAT_MS) - 1)

        await vi.advanceTimersByTimeAsync(STALE_THRESHOLD_MS["pre-task"] + PRE_TASK_HEARTBEAT_MS)
        expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBe(atBudget)

        await vi.advanceTimersByTimeAsync(60 * 60_000)
        await run
      } finally {
        delete (mocks.mockHandler as unknown as { livenessBudgetMs?: unknown }).livenessBudgetMs
      }
    })

    it("a drain hand-off stops the beats and still goes back to the queue at no attempt cost", async () => {
      vi.useFakeTimers()
      mocks.mockPluginHandler.mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => { setTimeout(resolve, 5 * 60_000) })
        throw new Error("Scene processing did not complete", { cause: new DrainAbortError() })
      })
      const job = makeBullJob("pro-3d-render")

      const run = processor(job, "lock-token").catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect(await run).toBeInstanceOf(DelayedError)
      expect(job.moveToDelayed).toHaveBeenCalledTimes(1)

      const beats = mocks.mockRefreshPreTaskSentinel.mock.calls.length
      expect(beats).toBeGreaterThanOrEqual(4)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(mocks.mockRefreshPreTaskSentinel.mock.calls.length).toBe(beats)
    })

    it("budget: a handed-back row waits out the requeue delay on a stamp at most one beat old, far inside the threshold", () => {
      expect(DRAIN_REQUEUE_DELAY_MS + 2 * PRE_TASK_HEARTBEAT_MS).toBeLessThan(STALE_THRESHOLD_MS["pre-task"])
    })

    it("budget: the core long-running handlers' own pre-task heartbeats beat well inside the threshold too", () => {
      for (const interval of [SCENE3D_HEARTBEAT_MS, LLM_STRUCTURED_HEARTBEAT_MS]) {
        expect(2 * interval).toBeLessThan(STALE_THRESHOLD_MS["pre-task"])
      }
    })
  })

  // -------------------------------------------------------------------------
  // A private plugin's PAID stage when the deploy SIGTERM lands
  // (2026-09-15, staging, Pro jobs 351f0270 and 35bd1f1f).
  //
  // Both jobs were mid planner call when their container was replaced. The
  // process was killed, the successor re-ran the job, found the stage's
  // invocation marker with no result and — refusing to pay twice — failed and
  // refunded the whole run. The hand-off contract: the in-flight call finishes
  // and completes its stage; the NEXT claim (made with `handOffOnDrain`)
  // throws DrainAbortError before any journal write; the plugin lets it leave
  // its handler (wrapped or not); and this catch moves the job back to the
  // queue without failing, refunding or spending an attempt.
  // -------------------------------------------------------------------------
  describe("private-plugin stage hand-off on SIGTERM", () => {
    afterEach(() => _resetWorkerDrainForTests())

    function scriptedJournal() {
      const ops: string[] = []
      const redis = {
        eval: vi.fn(async (_script: string, _keys: number, _key: string, op: string, token: string, fence: number | string) => {
          ops.push(op)
          if (op === "claim") {
            return JSON.stringify({ status: "claimed", checkpoint: null,
              lease: { token, fence: Number(fence) + 1, expiresAt: Date.now() + 60_000 } })
          }
          return "true"
        }),
      }
      return { journal: createStageJournal(redis, async () => {}), ops }
    }

    /** The plugin stage runner's shape: claim → invocation marker → paid work → complete → release. */
    async function runStage(journal: PluginStageToolkit, key: PluginStageKey,
      work: () => Promise<Record<string, unknown>>, handOffOnDrain: boolean) {
      const claim = await journal.claim(key, 60_000, handOffOnDrain ? { handOffOnDrain } : undefined)
      if (claim.status === "completed") return claim.output
      if (claim.status !== "claimed") throw new Error("busy")
      await journal.checkpoint(key, claim.lease, { invoked: true, receipt: null })
      const output = await work()
      await journal.complete(key, claim.lease, output)
      await journal.release(key, claim.lease)
      return output
    }

    /** A two-stage run whose loop wraps whatever a stage throws in its own run error. */
    function planThenReview(journal: PluginStageToolkit, hooks: {
      duringPlannerCall?: () => void; betweenStages?: () => void; handOffOnDrain?: boolean
    }) {
      const handOff = hooks.handOffOnDrain ?? true
      const jobId = randomUUID(), userId = randomUUID()
      const key = (stage: string): PluginStageKey =>
        ({ jobId, userId, attemptIndex: 0, stage, inputHash: "c".repeat(64), engineVersion: "1.0.0" })
      return async () => {
        try {
          await runStage(journal, key("planning"), async () => {
            hooks.duringPlannerCall?.()
            return { artifactId: "plan-1" }
          }, handOff)
          hooks.betweenStages?.()
          await runStage(journal, key("review"), async () => ({ artifactId: "review-1" }), handOff)
        } catch (error) {
          throw new Error("Scene processing did not complete", { cause: error })
        }
      }
    }

    function expectHandedBackUnfailed(job: ReturnType<typeof makeBullJob>) {
      expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
      expect(job.moveToDelayed.mock.calls[0][1]).toBe("lock-token")
      expect(mocks.mockRefundJobCredits).not.toHaveBeenCalled()
      expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }))
    }

    it("SIGTERM during the in-flight paid call: the call completes its stage, the next stage is never opened, the job is handed back", async () => {
      mocks.mockIsFinalJobAttempt.mockReturnValue(true) // even on the final attempt
      const { journal, ops } = scriptedJournal()
      mocks.mockHandler.mockImplementationOnce(planThenReview(journal, { duringPlannerCall: beginWorkerDrain }))

      const job = makeBullJob("generate-image")
      await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)

      // The planner stage recorded its result through the drain; the review
      // stage left NOTHING in the journal for the successor to find ambiguous.
      expect(ops).toEqual(["claim", "checkpoint", "complete", "release"])
      expectHandedBackUnfailed(job)
    })

    it("SIGTERM at the boundary between two stages: handed back before the next stage opens", async () => {
      const { journal, ops } = scriptedJournal()
      mocks.mockHandler.mockImplementationOnce(planThenReview(journal, { betweenStages: beginWorkerDrain }))

      const job = makeBullJob("generate-image")
      await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)

      expect(ops).toEqual(["claim", "checkpoint", "complete", "release"])
      expectHandedBackUnfailed(job)
    })

    it("a plugin bundle's own copy of DrainAbortError (matched by name) is handed back too", async () => {
      const foreign = Object.assign(new Error("worker draining"), { name: "DrainAbortError" })
      mocks.mockHandler.mockRejectedValueOnce(new Error("Scene processing did not complete", { cause: foreign }))

      const job = makeBullJob("generate-image")
      await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)
      expectHandedBackUnfailed(job)
    })

    it("control — a plugin that does not opt in keeps running its next stage through the drain (no change until it adopts the contract)", async () => {
      const { journal, ops } = scriptedJournal()
      mocks.mockHandler.mockImplementationOnce(planThenReview(journal,
        { duringPlannerCall: beginWorkerDrain, handOffOnDrain: false }))

      const job = makeBullJob("generate-image")
      await expect(processor(job, "lock-token")).resolves.toBeUndefined()

      expect(ops).toEqual(["claim", "checkpoint", "complete", "release", "claim", "checkpoint", "complete", "release"])
      expect(job.moveToDelayed).not.toHaveBeenCalled()
    })

    it("an ordinary failure during a drain is NOT mistaken for a hand-back", async () => {
      beginWorkerDrain()
      mocks.mockHandler.mockRejectedValueOnce(new Error("Scene processing did not complete", { cause: new Error("provider 503") }))

      const job = makeBullJob("generate-image")
      await expect(processor(job, "lock-token")).rejects.toThrow("Scene processing did not complete")
      expect(job.moveToDelayed).not.toHaveBeenCalled()
      expect(mocks.mockRefundJobCredits).toHaveBeenCalled()
    })
  })
})

const JobCancelledErrorRef: { value: (new (jobId: string) => Error) | null } = { value: null }

// ---------------------------------------------------------------------------
// Concurrency lanes at pickup (lib/concurrency-lanes/worker-admit.ts)
// ---------------------------------------------------------------------------

describe("video worker — concurrency slot", () => {
  let processor: (job: unknown, token?: string) => Promise<void>
  let gate: ConcurrencyGate
  let wakes: WakeTarget[][]

  const waiterMeta = {
    jobId: "waiter", userId: "user-1", payer: "user:user-1" as const, lane: "provider" as const, provider: "kie", source: null,
    sourceDetail: null, jobType: "generate-image", model: null, queue: "video-generation" as const, bullJobId: "bull-waiter",
  }

  beforeEach(async () => {
    createVideoWorker()
    processor = mocks.getCapturedProcessor()!
    gate = lanes.gate as ConcurrencyGate
    wakes = []
    registerWakeTargetsHandler(async (t) => { wakes.push(t) })
    // Enforced, size 1: a job of the same user that arrives while ours runs waits behind it.
    await gate.setEnforced(true)
    mocks.mockHandler.mockImplementation(async () => {
      expect((await gate.acquire({ meta: waiterMeta, size: 1, mode: "fresh", leaseTtlMs: 60_000 })).granted).toBe(false)
    })
  })

  afterEach(() => {
    mocks.mockHandler.mockReset()
    mocks.mockHandler.mockResolvedValue(undefined)
    _resetWorkerDrainForTests()
  })

  /** The handler's run, then the error it ends with (if any). */
  function failWith(err: unknown) {
    mocks.mockHandler.mockImplementationOnce(async () => {
      expect((await gate.acquire({ meta: waiterMeta, size: 1, mode: "fresh", leaseTtlMs: 60_000 })).granted).toBe(false)
      throw err
    })
  }

  const expectReleasedOnce = (release: ReturnType<typeof vi.spyOn>, outcome: string) => {
    expect(release).toHaveBeenCalledTimes(1)
    expect(release.mock.calls[0]![1]).toBe(outcome)
    expect(wakes).toEqual([[{ jobId: "waiter", queue: "video-generation", bullJobId: "bull-waiter" }]])
  }

  it("releases the slot on success, failure, cancel, non-final retry and drain", async () => {
    const cases: Array<[string, () => void, (job: ReturnType<typeof makeBullJob>) => Promise<unknown>]> = [
      ["completed", () => {}, (job) => processor(job)],
      ["failed", () => failWith(new Error("provider 500")), (job) => processor(job).catch(() => undefined)],
      ["cancelled", () => failWith(new JobCancelledErrorRef.value!("job-1")), (job) => processor(job)],
      ["requeued", () => { mocks.mockIsFinalJobAttempt.mockReturnValueOnce(false); failWith(new Error("transient")) }, (job) => processor(job).catch(() => undefined)],
      ["requeued", () => failWith(new DrainAbortError()), (job) => processor(job, "lock-token").catch(() => undefined)],
    ]
    const { JobCancelledError } = await import("../../lib/job-cancellation.js")
    JobCancelledErrorRef.value = JobCancelledError
    for (const [outcome, arrange, run] of cases) {
      lanes.gate = newLaneGate()
      gate = lanes.gate as ConcurrencyGate
      await gate.setEnforced(true)
      wakes = []
      const release = vi.spyOn(gate, "release")
      arrange()
      await run(makeBullJob("generate-image"))
      expectReleasedOnce(release, outcome)
    }
  })

  it("the handler runs under the job's leaf hold", async () => {
    const { currentConcurrencyHold } = await import("../../lib/concurrency-lanes/hold.js")
    let hold: unknown
    mocks.mockHandler.mockImplementationOnce(async () => { hold = currentConcurrencyHold() })
    await processor(makeBullJob("generate-image"))
    expect(hold).toMatchObject({ role: "leaf", lane: "provider", userId: "user-1", jobId: "job-1", leaseId: expect.any(String) })
  })

  it("a job discarded at pickup releases its slot as cancelled", async () => {
    const release = vi.spyOn(gate, "release")
    mocks.mockCasSelect.mockResolvedValueOnce({ data: [], error: null })
    await processor(makeBullJob("generate-image"))
    expect(mocks.mockHandler).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(1)
    expect(release.mock.calls[0]![1]).toBe("cancelled")
  })

  it("the pickup CAS accepts a queued row", async () => {
    await processor(makeBullJob("generate-image"))
    expect(mocks.mockIn.mock.calls[0]).toEqual(["status", ["pending", "queued", "processing"]])
  })

  it("a lane-readd entry's CAS accepts only queued", async () => {
    await processor({ ...makeBullJob("generate-image"), id: "lane-readd-job-1" })
    expect(mocks.mockIn.mock.calls[0]).toEqual(["status", ["queued"]])
  })

  it("the pickup claim records the job's BullMQ entry in the same UPDATE: one statement per pickup", async () => {
    await gate.setEnforced(false)
    mocks.mockHandler.mockImplementation(async () => undefined)
    await processor(makeBullJob("generate-image"))
    expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
    const updates = mocks.mockUpdate.mock.calls.map(([f]) => f as Record<string, unknown>)
    const claims = updates.filter((f) => f.status === "processing")
    expect(claims).toHaveLength(1)
    expect(claims[0]).toMatchObject({ status: "processing", job_type: "generate-image", lane_bull_queue: "video-generation", lane_bull_job_id: "bull-1" })
    // No separate statement names a lane column.
    expect(updates.filter((f) => f.status !== "processing" && Object.keys(f).some((k) => k.startsWith("lane_")))).toEqual([])
    // Its status set is unchanged.
    expect(mocks.mockIn.mock.calls[0]).toEqual(["status", ["pending", "queued", "processing"]])
  })

  it("with the lane columns absent the claim succeeds once without them, and never names them again", async () => {
    await gate.setEnforced(false)
    mocks.mockHandler.mockImplementation(async () => undefined)
    const namesLane = (fields: unknown) => Object.keys((fields ?? {}) as object).some((k) => k.startsWith("lane_"))
    // The database answers PGRST204 for any write naming a lane_* column (a statement naming a missing column fails whole).
    const base = mocks.mockUpdate.getMockImplementation()
    mocks.mockUpdate.mockImplementation((fields: unknown) => {
      if (namesLane(fields)) {
        const failed = { data: null, error: { code: "PGRST204", message: "Could not find the 'lane_bull_job_id' column of 'jobs' in the schema cache" } }
        return { eq: () => ({ in: () => ({ select: async () => failed }) }) }
      }
      return base ? base(fields) : { eq: mocks.mockEq }
    })
    try {
      await processor(makeBullJob("generate-image"))
      await processor(makeBullJob("generate-image"))
      expect(mocks.mockHandler).toHaveBeenCalledTimes(2)
      const claims = mocks.mockUpdate.mock.calls.map(([f]) => f as Record<string, unknown>).filter((f) => f.status === "processing")
      // The first pickup: the claim with the columns, then without; the second: without only.
      expect(claims.map(namesLane)).toEqual([true, false, false])
      expect(mocks.mockUpdate.mock.calls.filter(([f]) => namesLane(f))).toHaveLength(1)
    } finally {
      mocks.mockUpdate.mockImplementation(base ?? (() => ({ eq: mocks.mockEq })))
    }
  })

  it("a job that waited has its requeue payload deleted once its claim wins; one that never waited does not", async () => {
    await gate.setEnforced(false)
    mocks.mockHandler.mockImplementation(async () => undefined)
    const deletes: Array<[string, unknown, string, unknown]> = []
    const base = mocks.mockFrom.getMockImplementation()
    mocks.mockFrom.mockImplementation((table: string) => ({
      select: mocks.mockSelect,
      update: mocks.mockUpdate,
      delete: () => ({ eq: (c: string, v: unknown) => ({ in: async (c2: string, v2: unknown) => { deletes.push([table, [c, v], c2, v2]); return { error: null } } }) }),
    }))
    mocks.mockSingle.mockResolvedValueOnce({ data: mockJobRecord({ status: "queued" }), error: null })
    await processor(makeBullJob("generate-image"))
    await vi.waitFor(() => expect(deletes).toEqual([["lane_requeue_payloads", ["kind", "job"], "row_id", ["job-1"]]]))

    mocks.mockSingle.mockResolvedValueOnce({ data: mockJobRecord({ status: "pending" }), error: null })
    await processor(makeBullJob("generate-image"))
    await new Promise((r) => setTimeout(r, 0))
    expect(deletes).toHaveLength(1)
    if (base) mocks.mockFrom.mockImplementation(base)
    else mocks.mockFrom.mockReturnValue({ select: mocks.mockSelect, update: mocks.mockUpdate })
  })

  it("a queue-timeout error writes its hint on the failed row", async () => {
    const { LaneWaitTimeoutError } = await import("../../lib/concurrency-lanes/errors.js")
    failWith(new LaneWaitTimeoutError({ reason: "timeout", waitedMs: 121 * 60_000, timeoutMinutes: 120 }))
    await processor(makeBullJob("generate-image")).catch(() => undefined)
    const failed = mocks.mockUpdate.mock.calls.map((c) => c[0] as Record<string, unknown>).find((c) => c.status === "failed")
    expect(failed?.error_hint).toEqual({ kind: "queue-timeout", reason: "timeout", waitedMinutes: 121 })
    expect(failed?.error_message).toBe("Waited longer than 120 min for a free slot.")
  })

  it("a job its lane refuses is parked: row queued, delayed by the backstop, nothing runs and no slot is released", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    // Another job of the user holds the line's one slot.
    await gate.acquire({ meta: { ...waiterMeta, jobId: "other" }, size: 1, mode: "fresh", leaseTtlMs: 60_000 })
    const release = vi.spyOn(gate, "release")
    const job = makeBullJob("generate-image")
    const before = Date.now()
    await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)
    expect(mocks.mockHandler).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ status: "queued" })
    expect(mocks.mockUpdate.mock.calls.some(([f]) => (f as { status?: string }).status === "processing")).toBe(false)
    expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
    const [ts, token] = job.moveToDelayed.mock.calls[0] as unknown as [number, string]
    expect(token).toBe("lock-token")
    expect(ts).toBeGreaterThanOrEqual(before + 600_000)
    expect(release).not.toHaveBeenCalled()
    expect((await gate.snapshot()).lines[0]?.lanes.provider).toMatchObject({ running: 1, queued: 1 })
  })

  it("with enforcement off changes nothing", async () => {
    await gate.setEnforced(false)
    // The user's line is already full: the job still runs at once, on an over-limit lease.
    await gate.acquire({ meta: { ...waiterMeta, jobId: "other" }, size: 1, mode: "fresh", leaseTtlMs: 60_000 })
    let lanes: unknown
    mocks.mockHandler.mockImplementationOnce(async () => { lanes = (await gate.snapshot()).lines[0]?.lanes.provider })
    const job = makeBullJob("generate-image")
    await processor(job)
    expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
    expect(job.moveToDelayed).not.toHaveBeenCalled()
    expect(lanes).toMatchObject({ running: 2, overLimit: 1, queued: 0 })
  })

  it("a job over its user's server share is parked as queued with reason server_busy", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    // A pool of 4: one job per user, and another of the user's jobs runs on this process.
    expect(serverShareOf("video").occupancy()).toMatchObject({ poolSize: 4, userCap: 1 })
    const running = serverShareOf("video").tryEnter({ userId: "user-1", jobId: "other", coordinator: false, exempt: false })
    expect(running.entered).toBe(true)
    const acquire = vi.spyOn(gate, "acquire")
    const job = makeBullJob("generate-image")
    await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)
    expect(mocks.mockHandler).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ status: "queued" })
    expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
    expect(acquire).not.toHaveBeenCalled()
    expect(await gate.describeWait("job-1")).toMatchObject({ reason: "server_busy" })
  })

  it("maxStartedAttempts stays unset on the video worker", () => {
    // A parked job is moved back to the delayed set on every refused pickup;
    // BullMQ's started-attempts limit would fail it for waiting.
    expect(mocks.getCapturedOptions()).toBeDefined()
    expect(mocks.getCapturedOptions()).not.toHaveProperty("maxStartedAttempts")
  })
})

describe("video worker — background scrapes (web-scrape, site-capture, meta-ads-scrape, instagram-scrape)", () => {
  const SCRAPES = ["web-scrape", "site-capture", "meta-ads-scrape", "instagram-scrape"] as const
  let processor: (job: unknown, token?: string) => Promise<void>
  let gate: ConcurrencyGate

  const otherMeta = {
    jobId: "other", userId: "user-1", payer: "user:user-1" as const, lane: "provider" as const, provider: "kie", source: null,
    sourceDetail: null, jobType: "generate-image", model: null, queue: "video-generation" as const, bullJobId: "bull-other",
  }
  const claimOf = () => mocks.mockUpdate.mock.calls.map(([f]) => f as Record<string, unknown>).find((f) => f.status === "processing")

  beforeEach(() => {
    createVideoWorker()
    processor = mocks.getCapturedProcessor()!
    gate = lanes.gate as ConcurrencyGate
  })

  afterEach(() => {
    scrape.handler.mockReset()
    scrape.handler.mockResolvedValue(undefined)
  })

  it("each moved job keeps its job_type at pickup; its row stays private and files no Library asset", async () => {
    for (const name of SCRAPES) {
      mocks.mockUpdate.mockClear()
      mocks.mockCreateAssetFromJob.mockClear()
      scrape.handler.mockClear()
      // The row was inserted under its type; the user's outputs are public.
      mocks.mockSingle.mockResolvedValue({ data: mockJobRecord({ job_type: name }), error: null })
      await processor(makeBullJob(name, { userId: "user-1" }))
      expect(scrape.handler, name).toHaveBeenCalledTimes(1)
      expect(claimOf(), name).toMatchObject({ status: "processing", job_type: name, is_public: false })
      expect(mocks.mockCreateAssetFromJob, name).not.toHaveBeenCalled()
    }
    // A media job of the same user is still public and filed.
    mocks.mockUpdate.mockClear()
    await processor(makeBullJob("generate-image"))
    expect(claimOf()).toMatchObject({ job_type: "generate-image", is_public: true })
    expect(mocks.mockCreateAssetFromJob).toHaveBeenCalledWith("job-1", "user-1")
  })

  it("with enforcement off changes nothing: a scrape over its line still runs at once", async () => {
    await gate.setEnforced(false)
    await gate.acquire({ meta: otherMeta, size: 1, mode: "fresh", leaseTtlMs: 60_000 })
    for (const name of SCRAPES) {
      scrape.handler.mockClear()
      const job = makeBullJob(name, { userId: "user-1" })
      await processor(job)
      expect(scrape.handler, name).toHaveBeenCalledTimes(1)
      expect(job.moveToDelayed, name).not.toHaveBeenCalled()
    }
  })

  it("a background scrape over its line waits as queued, then holds its slot for the whole scrape — its LLM analysis takes none", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    await gate.setEnforced(true)
    // Another job of the user holds the provider line's one slot.
    const other = await gate.acquire({ meta: otherMeta, size: 1, mode: "fresh", leaseTtlMs: 60_000 })
    if (!other.granted) throw new Error("expected a grant")
    const job = makeBullJob("meta-ads-scrape", { userId: "user-1" })
    await expect(processor(job, "lock-token")).rejects.toBeInstanceOf(DelayedError)
    expect(scrape.handler).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ status: "queued" })
    expect(job.moveToDelayed).toHaveBeenCalledTimes(1)
    expect(await gate.describeWait("job-1")).toMatchObject({ position: 1 })

    // The slot frees: the parked job is picked up again and runs.
    await gate.release(other.leaseId, "completed")
    const { currentConcurrencyHold } = await import("../../lib/concurrency-lanes/hold.js")
    const { withConcurrencySlot } = await import("../../lib/concurrency-lanes/slot.js")
    const seen: Array<{ hold: unknown; provider: unknown }> = []
    scrape.handler.mockImplementationOnce(async () => {
      const acquire = vi.spyOn(gate, "acquire")
      seen.push({ hold: currentConcurrencyHold(), provider: (await gate.snapshot()).lines[0]?.lanes.provider })
      // The ad analysis's LLM call, through the funnel every LLM call takes.
      await withConcurrencySlot({ lane: "llm", provider: "kie", jobType: "meta-ads-scrape" }, async () => {
        seen.push({ hold: currentConcurrencyHold(), provider: (await gate.snapshot()).lines[0]?.lanes.provider })
      })
      expect(acquire).not.toHaveBeenCalled()
      acquire.mockRestore()
    })
    const release = vi.spyOn(gate, "release")
    await processor(makeBullJob("meta-ads-scrape", { userId: "user-1" }), "lock-token")
    expect(scrape.handler).toHaveBeenCalledTimes(1)
    for (const s of seen) {
      expect(s.hold).toMatchObject({ role: "leaf", lane: "provider", jobId: "job-1", leaseId: expect.any(String) })
      expect(s.provider).toMatchObject({ running: 1, queued: 0 })
    }
    expect(seen).toHaveLength(2)
    // Released once, when the scrape is over.
    expect(release).toHaveBeenCalledTimes(1)
    expect(release.mock.calls[0]![1]).toBe("completed")
  })

  it("a re-picked scrape whose row saved its run runs its handler with that run — never the inline reconcile — and the claim keeps the run's kind and stamp", async () => {
    mocks.mockSingle.mockResolvedValue({
      data: mockJobRecord({ job_type: "web-scrape", status: "processing", provider_task_id: "cloud-9", provider_kind: "nodaro-cloud" }),
      error: null,
    })
    await processor(makeBullJob("web-scrape", { userId: "user-1" }))
    expect(mocks.mockTryInlineReconcile).not.toHaveBeenCalled()
    expect(scrape.handler).toHaveBeenCalledTimes(1)
    expect((scrape.handler.mock.calls[0]![1] as { providerTask?: unknown }).providerTask).toEqual({ kind: "nodaro-cloud", id: "cloud-9" })
    const claim = claimOf()!
    expect(claim).toMatchObject({ status: "processing", job_type: "web-scrape" })
    expect(claim).not.toHaveProperty("provider_kind")
    expect(claim).not.toHaveProperty("provider_call_started_at")
  })

  it("a re-picked followed Extend Video whose row stored its task runs its handler with that task — never the inline reconcile, which would deliver the raw extension", async () => {
    mocks.mockSingle.mockResolvedValue({
      data: mockJobRecord({ job_type: "extend-video", status: "processing", provider_task_id: "task-7", provider_kind: "kie-standard", input_data: { provider: "seedance-2-5-extend" } }),
      error: null,
    })
    await processor(makeBullJob("extend-video", { userId: "user-1", provider: "seedance-2-5-extend" }))
    expect(mocks.mockTryInlineReconcile).not.toHaveBeenCalled()
    expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
    expect((mocks.mockHandler.mock.calls[0]![1] as { providerTask?: unknown }).providerTask).toEqual({ kind: "kie-standard", id: "task-7" })
    const claim = claimOf()!
    expect(claim).not.toHaveProperty("provider_kind")
    expect(claim).not.toHaveProperty("provider_call_started_at")
  })

  it("an Extend Video whose provider stores no task, holding one, still goes to the inline reconcile", async () => {
    mocks.mockSingle.mockResolvedValue({
      data: mockJobRecord({ job_type: "extend-video", status: "processing", provider_task_id: "task-8", provider_kind: "kie-standard", input_data: { provider: "ltx-2.3-pro" } }),
      error: null,
    })
    await processor(makeBullJob("extend-video", { userId: "user-1", provider: "ltx-2.3-pro" }))
    expect(mocks.mockTryInlineReconcile).toHaveBeenCalledTimes(1)
    expect(mocks.mockHandler).not.toHaveBeenCalled()
  })

  it("a re-picked job of any other type with a provider task still goes to the inline reconcile", async () => {
    mocks.mockSingle.mockResolvedValue({ data: mockJobRecord({ provider_task_id: "task-1", provider_kind: "kie-standard" }), error: null })
    await processor(makeBullJob("generate-image"))
    expect(mocks.mockTryInlineReconcile).toHaveBeenCalledTimes(1)
    expect(mocks.mockHandler).not.toHaveBeenCalled()
  })

  it("a first pickup of a scrape hands its handler no saved run and stamps pre-task as for any job", async () => {
    await processor(makeBullJob("site-capture", { userId: "user-1" }))
    expect((scrape.handler.mock.calls[0]![1] as { providerTask?: unknown }).providerTask).toBeUndefined()
    expect(claimOf()).toMatchObject({ provider_kind: "pre-task", provider_call_started_at: expect.any(String) })
  })

  it("background scrapes ignore quiet stop, as they did in their routes; other jobs still wait", async () => {
    mocks.mockIsUserQuietStopped.mockResolvedValue(true)
    try {
      for (const name of SCRAPES) {
        scrape.handler.mockClear()
        const job = makeBullJob(name, { userId: "user-1" })
        await processor(job)
        expect(scrape.handler, name).toHaveBeenCalledTimes(1)
        expect(job.moveToDelayed, name).not.toHaveBeenCalled()
      }
      const media = makeBullJob("generate-image")
      await expect(processor(media, "tok")).rejects.toBeInstanceOf(DelayedError)
      expect(mocks.mockHandler).not.toHaveBeenCalled()
    } finally {
      mocks.mockIsUserQuietStopped.mockResolvedValue(false)
    }
  })

  it("the 11th concurrent scrape does not run and frees its slot; it runs once one finishes; media jobs run beside 10 busy scrapes", async () => {
    const releases: Array<() => void> = []
    scrape.handler.mockImplementation(() => new Promise<void>((resolve) => { releases.push(resolve) }))
    const running = Array.from({ length: 10 }, (_, i) => processor({ ...makeBullJob("instagram-scrape", { userId: "user-1" }), id: `bull-${i}` }))
    await vi.waitFor(() => expect(releases).toHaveLength(10))
    expect(capacitySnapshot("scrape")).toMatchObject({ running: 10, cap: 10 })

    // The 11th: handed back to the delayed set at once — no row read, no lane slot, no claim, no handler.
    const reads = mocks.mockSingle.mock.calls.length
    const acquire = vi.spyOn(gate, "acquire")
    const eleventh = { ...makeBullJob("meta-ads-scrape", { userId: "user-1" }), id: "bull-11" }
    await expect(processor(eleventh, "tok")).rejects.toBeInstanceOf(DelayedError)
    expect(eleventh.moveToDelayed).toHaveBeenCalledTimes(1)
    expect(mocks.mockSingle.mock.calls.length).toBe(reads)
    expect(acquire).not.toHaveBeenCalled()
    expect(scrape.handler).toHaveBeenCalledTimes(10)

    // A media job runs beside the 10 busy scrapes.
    await processor(makeBullJob("generate-image"))
    expect(mocks.mockHandler).toHaveBeenCalledTimes(1)

    // One scrape ends: the 11th is promoted, and when picked up again it runs.
    releases[0]!()
    await running[0]
    expect(eleventh.promote).toHaveBeenCalledTimes(1)
    scrape.handler.mockImplementation(async () => undefined)
    await processor(eleventh, "tok")
    expect(scrape.handler).toHaveBeenCalledTimes(11)
    for (const r of releases.slice(1)) r()
    await Promise.all(running)
    expect(capacitySnapshot("scrape")).toMatchObject({ running: 0, waiting: 0 })
  })
})

describe("video worker — limits locked (this release): a pickup never waits for the gate", () => {
  it("the job is claimed and run at once while every gate call hangs; its slot is released once, when the admission lands", async () => {
    lanesAvailable.on = false
    let answer!: () => void
    const answered = new Promise<void>((r) => { answer = r })
    const real = makeFakeLaneClient(makeFakeLaneStore())
    const client = {
      eval: (...args: Parameters<LaneClient["eval"]>) => answered.then(() => real.eval(...args)),
      publish: (...args: Parameters<LaneClient["publish"]>) => answered.then(() => real.publish(...args)),
    } as unknown as LaneClient
    const held = new ConcurrencyGate({ client: () => client, callTimeoutMs: 600_000 })
    lanes.gate = held
    const release = vi.spyOn(held, "release")
    const { currentConcurrencyHold } = await import("../../lib/concurrency-lanes/hold.js")
    let hold: unknown
    mocks.mockHandler.mockImplementationOnce(async () => { hold = currentConcurrencyHold() })
    createVideoWorker()
    const processor = mocks.getCapturedProcessor()!
    await processor(makeBullJob("generate-image"))
    expect(mocks.mockHandler).toHaveBeenCalledTimes(1)
    expect(hold).toMatchObject({ role: "leaf", lane: "provider", jobId: "job-1", leaseId: expect.any(String) })
    expect(release).not.toHaveBeenCalled()
    answer()
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1))
    expect(release).toHaveBeenCalledWith((hold as { leaseId: string }).leaseId, "completed")
    await new Promise((r) => setTimeout(r, 20))
    expect(release).toHaveBeenCalledTimes(1)
  })
})
