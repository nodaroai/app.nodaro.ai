import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks — vi.hoisted() so the mock setters survive vi.clearAllMocks().
//
// The supabase mock is a per-table dispatcher that returns a fresh chain each
// time `supabase.from(...)` is called. Each table has its OWN mock chain so
// tests can override `jobs.select` (for status) or
// `workflow_executions.select` (for node_states) independently.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  // -------------------------- jobs table chain --------------------------
  // SELECT path: .from("jobs").select(cols).eq("id", id).single()
  const jobsSingleMock = vi.fn().mockResolvedValue({
    data: {
      id: "j1",
      user_id: "u1",
      should_watermark: false,
      is_public: true,
      job_type: "generate-image",
      workflow_execution_id: null,
      status: "processing",
    },
    error: null,
  })
  const jobsSelectEqMock = vi.fn(() => ({ single: jobsSingleMock, maybeSingle: jobsSingleMock }))
  const jobsSelectMock = vi.fn(() => ({ eq: jobsSelectEqMock }))
  // UPDATE path (claim release): .from("jobs").update({ finalize_claimed_at: null })
  //   .eq("id", jobId).eq("finalize_claimed_at", claimTs)
  // and the discard fence: the same chain, then .in("status", [...]).select("finalize_claimed_at")
  // (answers no row by default: the fence is not won).
  const jobsFenceSelectMock = vi.fn().mockResolvedValue({ data: [], error: null })
  const jobsFenceInMock = vi.fn((_col: string, _statuses: readonly string[]) => ({ select: jobsFenceSelectMock }))
  const updateReply = () => Object.assign(Promise.resolve({ data: [], error: null }), { in: jobsFenceInMock })
  const jobsUpdateEq2Mock = vi.fn((_col: string, _val: unknown) => updateReply())
  const jobsUpdateEqMock = vi.fn(() => ({ eq: jobsUpdateEq2Mock }))
  const jobsUpdateMock = vi.fn((_fields: Record<string, unknown>) => ({ eq: jobsUpdateEqMock }))

  // -------------------------- rpc dispatcher --------------------------
  // claim_job_finalize returns the fresh claim timestamp when won, null when
  // another finalizer holds an unexpired claim.
  const rpcMock = vi.fn().mockResolvedValue({ data: "2026-06-10T10:00:00+00:00", error: null })

  // -------------------------- usage_logs table chain --------------------------
  // SELECT path: .from("usage_logs").select("id").eq("job_id", id).eq("status", "reserved").limit(1)
  const usageLimitMock = vi.fn().mockResolvedValue({ data: [{ id: "u-log-1" }], error: null })
  const usageEqStatusMock = vi.fn(() => ({ limit: usageLimitMock }))
  // The deferred settlement's planned charge: .from("usage_logs").select(...).eq("id", id).maybeSingle()
  const usageMaybeSingleMock = vi.fn().mockResolvedValue({ data: { credits_used: 40, action: "seedance-2-5", metadata: {} }, error: null })
  const usageEqJobMock = vi.fn(() => ({ eq: usageEqStatusMock, maybeSingle: usageMaybeSingleMock }))
  const usageSelectMock = vi.fn(() => ({ eq: usageEqJobMock }))

  // -------------------------- workflow_executions table chain --------------------------
  // SELECT path: .from("workflow_executions").select("status, failed_nodes").eq("id", wfId).single()
  const wfSingleMock = vi.fn().mockResolvedValue({ data: null, error: null })
  const wfSelectEqMock = vi.fn(() => ({ single: wfSingleMock }))
  const wfSelectMock = vi.fn(() => ({ eq: wfSelectEqMock }))
  // UPDATE path: .from("workflow_executions").update(...).eq("id", wfId).eq("status", "failed")
  const wfUpdateEq2Mock = vi
    .fn<(col: string, val: string) => Promise<{ data: unknown[]; error: null }>>()
    .mockResolvedValue({ data: [], error: null })
  const wfUpdateEqMock = vi.fn<(col: string, val: string) => { eq: typeof wfUpdateEq2Mock }>(
    () => ({ eq: wfUpdateEq2Mock }),
  )
  const wfUpdateMock = vi.fn<(arg: Record<string, unknown>) => { eq: typeof wfUpdateEqMock }>(
    () => ({ eq: wfUpdateEqMock }),
  )

  // -------------------------- per-table dispatcher --------------------------
  const fromMock = vi.fn((table: string) => {
    if (table === "jobs") {
      return { select: jobsSelectMock, update: jobsUpdateMock }
    }
    if (table === "usage_logs") {
      return { select: usageSelectMock }
    }
    if (table === "workflow_executions") {
      return { select: wfSelectMock, update: wfUpdateMock }
    }
    return {}
  })

  return {
    jobsSingleMock,
    jobsSelectMock,
    jobsUpdateMock,
    jobsUpdateEqMock,
    jobsUpdateEq2Mock,
    jobsFenceInMock,
    jobsFenceSelectMock,
    updateReply,
    usageLimitMock,
    usageMaybeSingleMock,
    usageSelectMock,
    wfSingleMock,
    wfSelectMock,
    wfUpdateMock,
    wfUpdateEqMock,
    wfUpdateEq2Mock,
    rpcMock,
    fromMock,
  }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: mocks.fromMock, rpc: mocks.rpcMock } }))

// Credits on or off (default off: every suite above runs as it always did). On
// only for the deferred-settlement cases at the bottom.
const credits = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  hasCredits: () => credits.on,
}))

// Mock workers/shared.js: every helper finalizeJobWithMedia calls is a
// vi.fn() so we can assert calls / count / arguments per test.
const sharedMocks = vi.hoisted(() => ({
  uploadImageVariantsMaybeWatermark: vi
    .fn<(urls: readonly string[], jobId: string) => Promise<readonly string[]>>()
    .mockResolvedValue(["https://r2.example/img-j1.png"]),
  uploadVideoMaybeWatermark: vi.fn().mockResolvedValue({ videoUrl: "https://r2.example/vid-j1.mp4" }),
  generateAndUploadThumbnail: vi.fn<(videoUrl: string, jobId: string, userId: string | undefined) => Promise<string | null>>().mockResolvedValue("https://r2.example/thumbnails/j-vid.png"),
  buildImageOutputData: vi.fn((result: unknown, urls: readonly string[]) => ({
    imageUrl: urls[0],
    ...(urls.length > 1 ? { imageUrls: urls } : {}),
  })),
  markJobCompletedDetailed: vi
    .fn<
      (
        jobId: string,
        fields: Record<string, unknown>,
        funnel?: "finalize" | "direct",
        commitReplay?: Record<string, unknown>,
      ) => Promise<"completed" | "lost_race" | "blocked" | "held">
    >()
    .mockResolvedValue("completed"),
  commitJobCredits: vi.fn().mockResolvedValue(undefined),
  refundLoopTrimAddon: vi.fn().mockResolvedValue(undefined),
  createAssetFromJob: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/workers/shared.js", () => sharedMocks)

// Mock lib/storage.js: uploadToR2 returns a deterministic R2 URL so the audio
// branch's assertion can check both the call args AND the recorded output URL.
const storageMocks = vi.hoisted(() => ({
  uploadToR2: vi
    .fn<
      (sourceUrl: string, jobId: string, type: string, userId?: string) => Promise<string>
    >()
    .mockResolvedValue("https://r2.example/audio-j-aud.mp3"),
  // The delete lane's reads (lib/discard-job-copies.ts): our public URL → key, and a key's size.
  r2KeyFromOurUrl: (url: string) => (url.startsWith("https://r2.example/") ? url.slice("https://r2.example/".length) : null),
  getR2ObjectSize: vi.fn<(key: string) => Promise<number>>().mockResolvedValue(0),
  // What the delete lane gives back by: the size the mock above answers, every object charged.
  storageChargeOf: async (key: string) => ({ bytes: await storageMocks.getR2ObjectSize(key), uncounted: false }),
}))

vi.mock("@/lib/storage.js", () => storageMocks)

// The delete lane's two writes: the storage-delete funnel and the storage give-back.
const deleteLaneMocks = vi.hoisted(() => ({
  deleteKeysRecordingFailures: vi.fn(async (keys: readonly string[]) => ({ deleted: keys.length, errors: 0, notDeleted: [] as string[], kept: [] as string[], failed: [] as string[] })),
  updateStorageUsage: vi.fn(async (_userId: string, _bytes: number) => undefined),
}))
vi.mock("@/lib/storage-delete.js", () => ({ deleteKeysRecordingFailures: deleteLaneMocks.deleteKeysRecordingFailures }))
// What a cancelled or failed job's video stores recorded (migration 695): discarded on every path a finalize does not complete.
const endedDiscard = vi.hoisted(() => vi.fn(async (_jobId: string) => {}))
vi.mock("@/lib/job-server-output.js", async (orig) => ({ ...(await orig<object>()), discardStoredObjectsIfJobEnded: endedDiscard }))
vi.mock("@/utils/file-validation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/file-validation.js")>()),
  updateStorageUsage: deleteLaneMocks.updateStorageUsage,
}))

// Mock lib/character-auto-attach.js: the reference-video auto-attach is
// best-effort and verified at the finalize boundary — assert it's invoked with
// the right args without exercising the real RPC.
const autoAttachMocks = vi.hoisted(() => ({
  appendCharacterReferenceVideo: vi
    .fn<
      (args: { characterId: string; userId: string; variant: string; url: string }) => Promise<boolean>
    >()
    .mockResolvedValue(true),
}))

vi.mock("@/lib/character-auto-attach.js", () => autoAttachMocks)
// The formatted-image store (lib/image-output-store.ts) is its own suite; here
// only which path finalize takes, read from the job's recorded request.
const formatStoreMocks = vi.hoisted(() => ({
  storeFormattedImages: vi.fn(),
  discardUndeliveredImages: vi.fn(async () => {}),
}))
vi.mock("@/lib/image-output-store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image-output-store.js")>()),
  storeFormattedImages: formatStoreMocks.storeFormattedImages,
  discardUndeliveredImages: formatStoreMocks.discardUndeliveredImages,
}))
// The 3D model store (lib/model3d-store.ts) is its own suite; here only that a
// model job goes through it, with the format its caller names.
const model3dStoreMocks = vi.hoisted(() => ({ storeModel3dPackage: vi.fn() }))
vi.mock("@/lib/model3d-store.js", () => model3dStoreMocks)
vi.mock("@/lib/gpt-image-2-6-settle.js", () => ({
  gptImage26AutoSettledBase: async (k: number | undefined) => (k === undefined ? undefined : Math.ceil(k * 2.5)),
}))
// A set settles at its row of the images stored: 29 base credits an image here.
vi.mock("@/lib/credit-id-base.js", () => ({
  creditIdBaseCredits: async (id: string) => {
    const m = /^kling-image-4:2K(?::x(\d+))?$/.exec(id)
    return m ? 29 * Number(m[1] ?? 1) : undefined
  },
}))

import { finalizeJobWithMedia, runCompletionTail } from "@/lib/job-finalize.js"
import { DISCARD_AFTER_MISSED_BLOCK, DISCARD_STATUSES } from "@/lib/job-finalize-discard.js"

// ---------------------------------------------------------------------------
// Default factory — resets every mock back to a successful happy-path state
// so each test starts from a clean slate after vi.clearAllMocks().
// ---------------------------------------------------------------------------
function resetMocksToHappyPath() {
  mocks.jobsSingleMock.mockResolvedValue({
    data: {
      id: "j1",
      user_id: "u1",
      should_watermark: false,
      is_public: true,
      job_type: "generate-image",
      workflow_execution_id: null,
      status: "processing",
    },
    error: null,
  })
  mocks.usageLimitMock.mockResolvedValue({ data: [{ id: "u-log-1" }], error: null })
  mocks.wfSingleMock.mockResolvedValue({ data: null, error: null })
  mocks.wfUpdateEq2Mock.mockResolvedValue({ data: [], error: null })
  mocks.jobsUpdateEq2Mock.mockImplementation(() => mocks.updateReply())
  mocks.jobsFenceSelectMock.mockResolvedValue({ data: [], error: null })
  mocks.rpcMock.mockResolvedValue({ data: "2026-06-10T10:00:00+00:00", error: null })
  storageMocks.getR2ObjectSize.mockResolvedValue(0)
  deleteLaneMocks.deleteKeysRecordingFailures.mockImplementation(async (keys) => ({ deleted: keys.length, errors: 0, notDeleted: [], kept: [], failed: [] }))
  deleteLaneMocks.updateStorageUsage.mockResolvedValue(undefined)

  sharedMocks.uploadImageVariantsMaybeWatermark.mockResolvedValue([
    "https://r2.example/img-j1.png",
  ])
  sharedMocks.uploadVideoMaybeWatermark.mockResolvedValue({ videoUrl: "https://r2.example/vid-j1.mp4" })
  sharedMocks.buildImageOutputData.mockImplementation((_result, urls) => ({
    imageUrl: urls[0],
    ...(urls.length > 1 ? { imageUrls: urls } : {}),
  }))
  sharedMocks.markJobCompletedDetailed.mockResolvedValue("completed")
  sharedMocks.commitJobCredits.mockResolvedValue(undefined)
  sharedMocks.refundLoopTrimAddon.mockResolvedValue(undefined)
  sharedMocks.createAssetFromJob.mockResolvedValue(undefined)

  storageMocks.uploadToR2.mockResolvedValue("https://r2.example/audio-j-aud.mp3")

  autoAttachMocks.appendCharacterReferenceVideo.mockResolvedValue(true)
}

// ===========================================================================
describe("finalizeJobWithMedia", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
  })

  // -------------------------------------------------------------------------
  // 1. Happy path image
  // -------------------------------------------------------------------------
  it("happy path (image): upload → markCompleted → commitCredits → createAsset, returns { ok: true }", async () => {
    const result = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "nano-banana" },
    })

    expect(result.ok).toBe(true)
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledTimes(1)
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledWith(
      ["https://kie.example/x.png"],
      "j1",
      "u1",
      false,
    )
    expect(sharedMocks.markJobCompletedDetailed).toHaveBeenCalledTimes(1)
    // 4th arg = extraNonProviderCredits (undefined here); 5th = meteredCost
    // (undefined → commit-reserved per pricing convention A).
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", 0.02, undefined, undefined)
    expect(sharedMocks.createAssetFromJob).toHaveBeenCalledWith("j1", "u1")
  })

  // -------------------------------------------------------------------------
  // 1b. Regression: result.kieTaskId writes to `provider_task_id` (the actual
  // schema column from migration 135), NOT the legacy `kie_task_id` name.
  // -------------------------------------------------------------------------
  it("kieTaskId persists as provider_task_id (not kie_task_id) in markJobCompletedDetailed payload", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: {
        url: "https://kie.example/x.png",
        cost: 0.02,
        providerUsed: "nano-banana",
        kieTaskId: "kie-task-abc123",
      },
    })

    expect(sharedMocks.markJobCompletedDetailed).toHaveBeenCalledTimes(1)
    const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(payload).toMatchObject({ provider_task_id: "kie-task-abc123" })
    expect(payload).not.toHaveProperty("kie_task_id")
  })

  it("omits provider_task_id from payload when result.kieTaskId is absent", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "nano-banana" },
    })

    const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(payload).not.toHaveProperty("provider_task_id")
    expect(payload).not.toHaveProperty("kie_task_id")
  })

  // -------------------------------------------------------------------------
  // 2. CAS race: markJobCompletedDetailed misses the CAS → no commit, no asset
  // -------------------------------------------------------------------------
  it("CAS race: markJobCompletedDetailed misses the CAS → returns { ok: false } and does NOT commit credits or create asset", async () => {
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")

    const result = await finalizeJobWithMedia({
      jobId: "j-cancelled",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.01, providerUsed: "p" },
    })

    expect(result.ok).toBe(false)
    expect(sharedMocks.markJobCompletedDetailed).toHaveBeenCalledTimes(1)
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    expect(sharedMocks.createAssetFromJob).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // 2b. The RESULT gate's two non-terminal outcomes
  // -------------------------------------------------------------------------

  it("asks the gate as the FINALIZE funnel and hands it the settlement inputs approve must replay", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p", meteredCost: true },
      extraNonProviderCredits: 3,
    })
    const call = sharedMocks.markJobCompletedDetailed.mock.calls[0]!
    // "finalize" is the ONLY thing a direct caller cannot supply, and the sole
    // input to holdEligible (D8).
    expect(call[2]).toBe("finalize")
    // Q2: metered + the provider cost ride the hold so approve's commit is the
    // metered true-up, not the reserved ceiling.
    expect(call[3]).toEqual({ metered: true, extraNonProviderCredits: 3, meteredCost: 0.02 })
  })

  it("HELD: returns { ok:false, reason:'held' }, releases the finalize claim, commits nothing", async () => {
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("held")

    const result = await finalizeJobWithMedia({
      jobId: "j-held",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(result).toEqual({ ok: false, reason: "held" })
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    expect(sharedMocks.createAssetFromJob).not.toHaveBeenCalled()
    // The claim must go back: a held row is NOT terminal, and approve would
    // otherwise wait out FINALIZE_CLAIM_TTL_MS behind a claimant that is gone.
    const released = mocks.jobsUpdateMock.mock.calls.map((c) => (c as unknown[])[0] as Record<string, unknown>)
    expect(released).toContainEqual({ finalize_claimed_at: null, finalize_claimed_by: null })
  })

  it("BLOCKED: returns { ok:false, reason:'blocked' } and keeps its claim (the row is terminal)", async () => {
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("blocked")

    const result = await finalizeJobWithMedia({
      jobId: "j-blocked",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(result).toEqual({ ok: false, reason: "blocked" })
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    const released = mocks.jobsUpdateMock.mock.calls.map((c) => (c as unknown[])[0] as Record<string, unknown>)
    expect(released).not.toContainEqual({ finalize_claimed_at: null, finalize_claimed_by: null })
  })

  it("a set's left-out picture is deleted only once this finalize's completion won, never on a lost race", async () => {
    const undelivered = new Map([["images/j-set-v1.jpg", 1234]])
    const setJob = { id: "j-set", user_id: "u1", should_watermark: false, is_public: true, job_type: "generate-image", workflow_execution_id: null, status: "processing", input_data: { provider: "kling-image-4", resolvedModel: "kling-image-4", resolution: "2K", setHoldCreditId: "kling-image-4:2K:x2" } }
    const stored = { urls: ["https://r2.example/images/j-set.jpg"], format: "jpeg", mimeType: "image/jpeg", mimeTypes: ["image/jpeg"], dropped: 1, undelivered }
    const run = () => finalizeJobWithMedia({ jobId: "j-set", jobType: "generate-image", result: { url: "https://kie/1.jpg", extraUrls: ["https://kie/2.jpg"], cost: 0.28, providerUsed: "kie" } })

    // Another finalize completed the row (it may name the same key): nothing deleted.
    mocks.jobsSingleMock.mockResolvedValueOnce({ data: setJob, error: null })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce(stored)
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    expect(await run()).toEqual({ ok: false, reason: "lost_race" })
    expect(formatStoreMocks.discardUndeliveredImages).not.toHaveBeenCalled()

    // Our completion won: the left-out key goes, never a delivered one.
    mocks.jobsSingleMock.mockResolvedValueOnce({ data: setJob, error: null })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce(stored)
    await run()
    expect(formatStoreMocks.discardUndeliveredImages).toHaveBeenCalledWith("j-set", "u1", undelivered, ["https://r2.example/images/j-set.jpg"], ["completed"])

    // A held completion: the left-out keys are not part of what is held, and go now.
    formatStoreMocks.discardUndeliveredImages.mockClear()
    mocks.jobsSingleMock.mockResolvedValueOnce({ data: setJob, error: null })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce(stored)
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("held")
    expect(await run()).toEqual({ ok: false, reason: "held" })
    expect(formatStoreMocks.discardUndeliveredImages).toHaveBeenCalledWith("j-set", "u1", undelivered, ["https://r2.example/images/j-set.jpg"], ["pending_review"])
  })

  it("a lost race is still distinguishable from a policy outcome", async () => {
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    const result = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })
    expect(result).toEqual({ ok: false, reason: "lost_race" })
  })

  // -------------------------------------------------------------------------
  // 3. Already terminal: status is 'completed' → early return, no upload
  // -------------------------------------------------------------------------
  it("already terminal: jobs.status='completed' → returns { ok: false } before uploading", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-done",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: null,
        status: "completed",
      },
      error: null,
    })

    const result = await finalizeJobWithMedia({
      jobId: "j-done",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(result.ok).toBe(false)
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // 4. Missing usage_log: commitJobCredits still called with null
  // -------------------------------------------------------------------------
  it("missing usage_log: usage_logs query returns empty → commitJobCredits is called with null (gracefully no-ops)", async () => {
    mocks.usageLimitMock.mockResolvedValueOnce({ data: [], error: null })

    const result = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(result.ok).toBe(true)
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith(null, "j1", 0.02, undefined, undefined)
  })

  // -------------------------------------------------------------------------
  // 5. Image vs video dispatch
  // -------------------------------------------------------------------------
  it("image dispatch: jobType='generate-image' → uploadImageVariantsMaybeWatermark called, NOT uploadVideoMaybeWatermark", async () => {
    await finalizeJobWithMedia({
      jobId: "j-img",
      jobType: "generate-image",
      result: { url: "https://i.png", cost: 0.02, providerUsed: "p" },
    })

    expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledTimes(1)
    expect(sharedMocks.uploadVideoMaybeWatermark).not.toHaveBeenCalled()
  })

  it("an image asked for as a GIF (or SVG, JPEG, WebP) is stored as its format, with its type and still on output_data", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-gif", user_id: "u1", should_watermark: true, is_public: true, job_type: "generate-image", workflow_execution_id: null, status: "processing", input_data: { outputFormat: "gif", gifFrames: 9 } },
      error: null,
    })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce({
      urls: ["https://r2.example/images/j-gif.gif"],
      format: "gif",
      mimeType: "image/gif",
      thumbnailUrl: "https://r2.example/images/j-gif-still.png",
    })
    const out = await finalizeJobWithMedia({ jobId: "j-gif", jobType: "generate-image", result: { url: "https://kie/out.gif", cost: 0.05, providerUsed: "kie" } })

    expect(out).toEqual({ ok: true })
    expect(formatStoreMocks.storeFormattedImages).toHaveBeenCalledWith({ sourceUrls: ["https://kie/out.gif"], jobId: "j-gif", userId: "u1", watermark: true })
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
    const fields = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(fields.output_data).toMatchObject({
      imageUrl: "https://r2.example/images/j-gif.gif",
      imageMimeType: "image/gif",
      thumbnailUrl: "https://r2.example/images/j-gif-still.png",
    })
  })

  it("a Kling Image 4.0 run is stored as what its bytes are (a JPEG at 8K), its set's pictures with it", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-kling", user_id: "u1", should_watermark: false, is_public: true, job_type: "generate-image", workflow_execution_id: null, status: "processing", input_data: { provider: "kling-image-4", resolvedModel: "kling-image-4", resolution: "8K" } },
      error: null,
    })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce({
      urls: ["https://r2.example/images/j-kling.jpg", "https://r2.example/images/j-kling-v1.jpg"],
      format: "jpeg",
      mimeType: "image/jpeg",
    })
    const out = await finalizeJobWithMedia({ jobId: "j-kling", jobType: "generate-image", result: { url: "https://kie/1.jpg", extraUrls: ["https://kie/2.jpg"], cost: 0.28, providerUsed: "kie" } })

    expect(out).toEqual({ ok: true })
    expect(formatStoreMocks.storeFormattedImages).toHaveBeenCalledWith({ sourceUrls: ["https://kie/1.jpg", "https://kie/2.jpg"], jobId: "j-kling", userId: "u1", watermark: false })
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
    expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data).toMatchObject({
      imageUrl: "https://r2.example/images/j-kling.jpg",
      imageMimeType: "image/jpeg",
    })
    // Each picture's own type is written for a set only; this job is not one.
    expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data).not.toHaveProperty("imageMimeTypes")
  })

  it("a caller that says its result's file type is not stated (storeAsItsBytes) is stored as what its bytes are, whatever its request names", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-long", user_id: "u1", should_watermark: true, is_public: true, job_type: "long-image", workflow_execution_id: null, status: "processing", input_data: { type: "long-image", mode: "webpage", resolution: "2K", prompt: "p" } },
      error: null,
    })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce({ urls: ["https://r2.example/images/j-long.jpg"], format: "jpeg", mimeType: "image/jpeg" })
    const out = await finalizeJobWithMedia({ jobId: "j-long", jobType: "generate-image", result: { url: "https://kie/page", cost: 0.5, providerUsed: "kie" }, storeAsItsBytes: true })

    expect(out).toEqual({ ok: true })
    expect(formatStoreMocks.storeFormattedImages).toHaveBeenCalledWith({ sourceUrls: ["https://kie/page"], jobId: "j-long", userId: "u1", watermark: true })
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
    expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data).toMatchObject({ imageUrl: "https://r2.example/images/j-long.jpg", imageMimeType: "image/jpeg" })
  })

  it("an image asked for as PNG, or with no format, keeps the PNG path", async () => {
    for (const input_data of [{ outputFormat: "png" }, {}, null]) {
      vi.clearAllMocks()
      resetMocksToHappyPath()
      mocks.jobsSingleMock.mockResolvedValueOnce({
        data: { id: "j-png", user_id: "u1", should_watermark: false, is_public: true, job_type: "image-to-image", workflow_execution_id: null, status: "processing", input_data },
        error: null,
      })
      await finalizeJobWithMedia({ jobId: "j-png", jobType: "image-to-image", result: { url: "https://kie/out.png", cost: 0.05, providerUsed: "kie" } })
      expect(formatStoreMocks.storeFormattedImages).not.toHaveBeenCalled()
      expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledTimes(1)
      expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data).not.toHaveProperty("imageMimeType")
    }
  })

  it("a refused SVG fails finalize before anything is stored or completed, and releases the claim", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-svg", user_id: "u1", should_watermark: false, is_public: true, job_type: "generate-image", workflow_execution_id: null, status: "processing", input_data: { outputFormat: "svg" } },
      error: null,
    })
    formatStoreMocks.storeFormattedImages.mockRejectedValueOnce(new Error("refused"))
    await expect(finalizeJobWithMedia({ jobId: "j-svg", jobType: "generate-image", result: { url: "https://kie/out.svg", cost: 0.05, providerUsed: "kie" } })).rejects.toThrow("refused")
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalled()
  })

  it("video dispatch: jobType='image-to-video' → uploadVideoMaybeWatermark called, NOT uploadImageVariantsMaybeWatermark", async () => {
    // Override jobs row to have job_type='image-to-video' for clarity
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-vid",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-vid",
      jobType: "image-to-video",
      result: { url: "https://v.mp4", cost: 0.4, providerUsed: "p" },
    })

    expect(sharedMocks.uploadVideoMaybeWatermark).toHaveBeenCalledTimes(1)
    expect(sharedMocks.uploadVideoMaybeWatermark).toHaveBeenCalledWith(
      "https://v.mp4",
      "j-vid",
      "u1",
      false,
    )
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
  })

  describe("videoThumbnail: the still a recovered video gets, as its worker would make it", () => {
    const videoRow = () => mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-vid", user_id: "u1", should_watermark: false, is_public: true, job_type: "text-to-video", workflow_execution_id: null, status: "processing" },
      error: null,
    })
    const completedOutput = () => sharedMocks.markJobCompletedDetailed.mock.calls.at(-1)![1].output_data as Record<string, unknown>

    it("is made from the STORED video and written beside it", async () => {
      videoRow()
      await finalizeJobWithMedia({ jobId: "j-vid", jobType: "text-to-video", claimant: "cron", videoThumbnail: true, result: { url: "https://kie.example/clip.mp4", cost: null, providerUsed: "kie" } })
      expect(sharedMocks.generateAndUploadThumbnail).toHaveBeenCalledWith("https://r2.example/vid-j1.mp4", "j-vid", "u1")
      expect(completedOutput()).toMatchObject({ videoUrl: "https://r2.example/vid-j1.mp4", thumbnailUrl: "https://r2.example/thumbnails/j-vid.png" })
    })

    it("a still that cannot be made is left out; the job still completes", async () => {
      videoRow()
      sharedMocks.generateAndUploadThumbnail.mockResolvedValueOnce(null)
      const outcome = await finalizeJobWithMedia({ jobId: "j-vid", jobType: "text-to-video", claimant: "cron", videoThumbnail: true, result: { url: "https://kie.example/clip.mp4", cost: null, providerUsed: "kie" } })
      expect(outcome.ok).toBe(true)
      expect(completedOutput()).not.toHaveProperty("thumbnailUrl")
    })

    it("absent: no still is made", async () => {
      videoRow()
      sharedMocks.generateAndUploadThumbnail.mockClear()
      await finalizeJobWithMedia({ jobId: "j-vid", jobType: "text-to-video", result: { url: "https://kie.example/clip.mp4", cost: null, providerUsed: "kie" } })
      expect(sharedMocks.generateAndUploadThumbnail).not.toHaveBeenCalled()
      expect(completedOutput()).not.toHaveProperty("thumbnailUrl")
    })
  })

  // -------------------------------------------------------------------------
  // 6. Audio uploads to R2 — never watermarked, image/video helpers untouched
  // -------------------------------------------------------------------------
  it("audio: jobType='text-to-speech' → uploadToR2 called with (provider url, jobId, 'audio', userId); outputData carries R2 URL", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-aud",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "text-to-speech",
        workflow_execution_id: null,
        status: "processing",
      },
      error: null,
    })
    storageMocks.uploadToR2.mockResolvedValueOnce("https://r2.example/audio-j-aud.mp3")

    await finalizeJobWithMedia({
      jobId: "j-aud",
      jobType: "text-to-speech",
      result: { url: "https://kie.example/audio.mp3", cost: 0.005, providerUsed: "elevenlabs" },
    })

    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
    expect(sharedMocks.uploadVideoMaybeWatermark).not.toHaveBeenCalled()
    // Audio uploads to R2 with the same signature audio-ai.ts handlers use.
    expect(storageMocks.uploadToR2).toHaveBeenCalledTimes(1)
    expect(storageMocks.uploadToR2).toHaveBeenCalledWith(
      "https://kie.example/audio.mp3",
      "j-aud",
      "audio",
      "u1",
    )
    // The output_data passed to markJobCompleted carries the R2 URL, NOT the
    // provider's transient URL.
    expect(sharedMocks.markJobCompletedDetailed).toHaveBeenCalledTimes(1)
    const markArg = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as Record<string, unknown>
    expect(markArg.output_data).toEqual({ audioUrl: "https://r2.example/audio-j-aud.mp3" })
  })

  // -------------------------------------------------------------------------
  // 7. workflow_executions sole-cause reopen
  // -------------------------------------------------------------------------
  it("sole-cause reopen: workflow_execution_id set, node_states[n1]={status:'failed',jobId:'j-wf'} → workflow_executions.update('completed') with CAS .eq('status','failed')", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-wf",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: "wf1",
        status: "processing",
      },
      error: null,
    })
    mocks.wfSingleMock.mockResolvedValueOnce({
      data: {
        status: "failed",
        node_states: { n1: { status: "failed", jobId: "j-wf" } },
        completed_nodes: 0,
      },
      error: null,
    })

    const result = await finalizeJobWithMedia({
      jobId: "j-wf",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(result.ok).toBe(true)
    expect(mocks.wfUpdateMock).toHaveBeenCalledTimes(1)
    const updateArg = mocks.wfUpdateMock.mock.calls[0]![0] as Record<string, unknown>
    expect(updateArg.status).toBe("completed")
    expect(updateArg.failed_nodes).toBe(0)
    expect(updateArg.completed_nodes).toBe(1)
    expect(updateArg.error_message).toBeNull()
    // node_states[n1].status flipped failed → completed
    const updatedNodeStates = updateArg.node_states as Record<
      string,
      { status?: string; jobId?: string }
    >
    expect(updatedNodeStates.n1?.status).toBe("completed")
    expect(updatedNodeStates.n1?.jobId).toBe("j-wf")
    // CAS guard: .eq("id", "wf1").eq("status", "failed")
    expect(mocks.wfUpdateEqMock).toHaveBeenCalledWith("id", "wf1")
    expect(mocks.wfUpdateEq2Mock).toHaveBeenCalledWith("status", "failed")
  })

  // -------------------------------------------------------------------------
  // 8. multi-cause: another node also failed → no update
  // -------------------------------------------------------------------------
  it("multi-cause: node_states has n1 (ours) AND n2 also failed → workflow_executions.update NOT called", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-wf-multi",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: "wf1",
        status: "processing",
      },
      error: null,
    })
    mocks.wfSingleMock.mockResolvedValueOnce({
      data: {
        status: "failed",
        node_states: {
          n1: { status: "failed", jobId: "j-wf-multi" },
          n2: { status: "failed", jobId: "other" },
        },
        completed_nodes: 0,
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-wf-multi",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(mocks.wfUpdateMock).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // 9. user-cancel preserved: status='cancelled' → no update path taken
  // -------------------------------------------------------------------------
  it("user-cancel preserved: workflow_executions.status='cancelled' (not 'failed') → reopen branch is NOT entered", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-wf-cancel",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: "wf1",
        status: "processing",
      },
      error: null,
    })
    mocks.wfSingleMock.mockResolvedValueOnce({
      data: {
        status: "cancelled",
        node_states: { n1: { status: "failed", jobId: "j-wf-cancel" } },
        completed_nodes: 0,
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-wf-cancel",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(mocks.wfUpdateMock).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // 10. Defensive: job not present in node_states → no reopen
  // -------------------------------------------------------------------------
  it("job not found in node_states: empty node_states → workflow_executions.update NOT called", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-orphan",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: "wf1",
        status: "processing",
      },
      error: null,
    })
    mocks.wfSingleMock.mockResolvedValueOnce({
      data: { status: "failed", node_states: {}, completed_nodes: 0 },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-orphan",
      jobType: "generate-image",
      result: { url: "https://x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(mocks.wfUpdateMock).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // Pre-uploaded mediaUrl path (video handlers upload before finalize because
  // audio-merge produces a local file)
  // -------------------------------------------------------------------------

  it("video + a pre-stored video: skips uploadVideoMaybeWatermark, uses the passed R2 URL", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-pre",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-pre",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
      video: { videoUrl: "https://r2.example/already-uploaded.mp4" },
    })

    expect(sharedMocks.uploadVideoMaybeWatermark).not.toHaveBeenCalled()

    const updateArg = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as { output_data: { videoUrl: string } }
    expect(updateArg.output_data.videoUrl).toBe("https://r2.example/already-uploaded.mp4")
  })

  it("extraOutputData: merges thumbnail + provider meta alongside the upload result", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-thumb",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-thumb",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
      video: { videoUrl: "https://r2.example/v.mp4" },
      extraOutputData: {
        thumbnailUrl: "https://r2.example/thumb.png",
        seed: 12345,
      },
    })

    const updateArg = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as { output_data: Record<string, unknown> }
    expect(updateArg.output_data.videoUrl).toBe("https://r2.example/v.mp4")
    expect(updateArg.output_data.thumbnailUrl).toBe("https://r2.example/thumb.png")
    expect(updateArg.output_data.seed).toBe(12345)
  })

  // A run an alternate route made names only this install's own files, and
  // links its own request carried (decided 2026-12-10): the route's own
  // signed link a lane's extra field names is left out; every other run's
  // output is exactly as the lane wrote it.
  describe("a routed run's output keeps only own links", () => {
    const ROUTE_LINK = "https://files.route.example.com/d/abc?expires=1799505199&key_id=k&sig=s"
    const THEIRS = "https://media.example.org/voice.mp3"
    const rowOf = (provider_kind: string) => ({
      data: {
        id: "j-ext", user_id: "u1", should_watermark: false, is_public: true, job_type: "extend-video",
        workflow_execution_id: null, status: "processing", provider_kind, input_data: { provider: "happywan-extend", audioUrl: THEIRS },
      },
      error: null,
    })
    const finalizeExtend = (result: Record<string, unknown> = {}) => finalizeJobWithMedia({
      jobId: "j-ext",
      jobType: "extend-video",
      result: { url: "https://r2.example/v.mp4", cost: 0.2, providerUsed: "happywan-extend", ...result },
      video: { videoUrl: "https://r2.example/v.mp4" },
      extraOutputData: { thumbnailUrl: "https://r2.example/thumb.png", rawExtensionUrl: ROUTE_LINK, draftAudioMux: { kind: "audio-track", audioUrl: THEIRS } },
    })
    const written = () => (sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as { output_data: Record<string, unknown> }).output_data
    beforeEach(() => { vi.stubEnv("R2_PUBLIC_URL", "https://r2.example") })
    afterEach(() => { vi.unstubAllEnvs() })

    it("a row on the route's kind: the route's link is left out, own files and the request's link stay", async () => {
      mocks.jobsSingleMock.mockResolvedValueOnce(rowOf("alternate-route"))
      await finalizeExtend()
      expect(written()).toEqual({
        videoUrl: "https://r2.example/v.mp4",
        thumbnailUrl: "https://r2.example/thumb.png",
        draftAudioMux: { kind: "audio-track", audioUrl: THEIRS },
      })
    })

    it("a result the route made (`routedVia`), whatever the row's kind says", async () => {
      mocks.jobsSingleMock.mockResolvedValueOnce(rowOf("pre-task"))
      await finalizeExtend({ routedVia: "rt:happywan:extend:480p:v" })
      expect(written()).not.toHaveProperty("rawExtensionUrl")
      // The route id is never written to any column.
      expect(JSON.stringify(sharedMocks.markJobCompletedDetailed.mock.calls[0]![1])).not.toContain("rt:happywan")
    })

    it("a default-provider run (or one that fell back to it): the output is exactly as the lane wrote it", async () => {
      mocks.jobsSingleMock.mockResolvedValueOnce(rowOf("pre-task"))
      await finalizeExtend()
      expect(written().rawExtensionUrl).toBe(ROUTE_LINK)
    })

    it("what this finalize stored itself is never left out, whatever its host", async () => {
      const storedElsewhere = "https://storage.other-region.example.net/videos/j-ext.mp4"
      sharedMocks.uploadVideoMaybeWatermark.mockResolvedValueOnce({ videoUrl: storedElsewhere })
      mocks.jobsSingleMock.mockResolvedValueOnce(rowOf("alternate-route"))
      await finalizeJobWithMedia({
        jobId: "j-ext",
        jobType: "extend-video",
        result: { url: ROUTE_LINK, cost: 0.2, providerUsed: "happywan-extend" },
        extraOutputData: { rawExtensionUrl: ROUTE_LINK },
      })
      expect(written()).toEqual({ videoUrl: storedElsewhere })
    })

    it("a result the rule would leave out fails the finalize for good (no retry re-runs a paid route): nothing is completed or charged, and the claim is released", async () => {
      mocks.jobsSingleMock.mockResolvedValueOnce(rowOf("alternate-route"))
      await expect(finalizeJobWithMedia({
        jobId: "j-ext",
        jobType: "extend-video",
        result: { url: ROUTE_LINK, cost: 0.2, providerUsed: "happywan-extend" },
        // A caller's pre-stored video that is not a file of this install.
        video: { videoUrl: ROUTE_LINK },
      })).rejects.toMatchObject({ name: "DeterministicJobError", deterministic: true, message: "The result could not be saved." })
      expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
      expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
      const released = mocks.jobsUpdateMock.mock.calls.map((c) => c[0])
      expect(released).toContainEqual({ finalize_claimed_at: null, finalize_claimed_by: null })
    })
  })

  it("image + mediaUrl: refused before any read, claim or upload (#2386 watermark skip)", async () => {
    await expect(
      finalizeJobWithMedia({
        jobId: "j-img-pre",
        jobType: "generate-image",
        result: { url: "https://kie.example/raw.png", cost: 0.02, providerUsed: "p" },
        mediaUrl: "https://r2.example/v0.png",
      }),
    ).rejects.toThrow(/result\.url, not mediaUrl/)

    expect(mocks.jobsSingleMock).not.toHaveBeenCalled()
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
  })

  it("video + a bare mediaUrl: refused before any read (a url alone would drop the kept original)", async () => {
    await expect(
      finalizeJobWithMedia({
        jobId: "j-vid-bare",
        jobType: "image-to-video",
        result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
        mediaUrl: "https://r2.example/v.mp4",
      }),
    ).rejects.toThrow(/pass the stored video as `video`/)
    expect(mocks.jobsSingleMock).not.toHaveBeenCalled()
  })

  it("video: the kept original and the no-preview flag are written at the completion write", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-orig", user_id: "u1", should_watermark: false, is_public: true, job_type: "image-to-video", workflow_execution_id: null, status: "processing" },
      error: null,
    })
    sharedMocks.uploadVideoMaybeWatermark.mockResolvedValueOnce({
      videoUrl: "https://r2.example/videos/j-orig-master.mp4",
      originalVideoUrl: "https://r2.example/videos/j-orig-master.mp4",
      videoPreviewUnavailable: true,
    })

    await finalizeJobWithMedia({
      jobId: "j-orig",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
    })

    const updateArg = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as { output_data: Record<string, unknown> }
    expect(updateArg.output_data).toMatchObject({
      videoUrl: "https://r2.example/videos/j-orig-master.mp4",
      originalVideoUrl: "https://r2.example/videos/j-orig-master.mp4",
      videoPreviewUnavailable: true,
    })
  })

  it("video: a pre-stored original rides into output_data beside its preview", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-pair", user_id: "u1", should_watermark: false, is_public: true, job_type: "image-to-video", workflow_execution_id: null, status: "processing" },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-pair",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
      video: { videoUrl: "https://r2.example/videos/j-pair.mp4", originalVideoUrl: "https://r2.example/videos/j-pair-master.mov" },
    })

    const updateArg = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as { output_data: Record<string, unknown> }
    expect(updateArg.output_data.videoUrl).toBe("https://r2.example/videos/j-pair.mp4")
    expect(updateArg.output_data.originalVideoUrl).toBe("https://r2.example/videos/j-pair-master.mov")
    expect(updateArg.output_data).not.toHaveProperty("videoPreviewUnavailable")
  })

  it("image for a watermarked user: the uploaded image is watermarked and charged to the user", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-img-wm",
        user_id: "u1",
        should_watermark: true,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: null,
        status: "processing",
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-img-wm",
      jobType: "generate-image",
      result: { url: "https://r2.example/inpaint/j-img-wm.png", cost: 0.02, providerUsed: "p" },
    })

    expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledWith(
      ["https://r2.example/inpaint/j-img-wm.png"], "j-img-wm", "u1", true,
    )
  })

  it("audio + mediaUrl: skips uploadToR2, uses the passed R2 URL", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-aud-pre",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "text-to-speech",
        workflow_execution_id: null,
        status: "processing",
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-aud-pre",
      jobType: "text-to-speech",
      result: { url: "https://kie.example/raw.mp3", cost: 0.01, providerUsed: "p" },
      mediaUrl: "https://r2.example/pre-uploaded.mp3",
    })

    expect(storageMocks.uploadToR2).not.toHaveBeenCalled()

    const updateArg = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as { output_data: { audioUrl: string } }
    expect(updateArg.output_data.audioUrl).toBe("https://r2.example/pre-uploaded.mp3")
  })

  // -------------------------------------------------------------------------
  // Reference-video auto-attach: when a completed VIDEO job's input_data carries
  // attachToCharacterId + attachReferenceVideoVariant (set by the generate-video
  // route), append the R2 clip to characters.reference_videos_by_variant. Shared
  // worker + reconcile path, best-effort, never fails the job.
  // -------------------------------------------------------------------------
  it("auto-attach: video job with attachToCharacterId + attachReferenceVideoVariant appends the R2 clip", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-vid",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "happy" },
      },
      error: null,
    })

    const result = await finalizeJobWithMedia({
      jobId: "j-vid",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
    })

    expect(result.ok).toBe(true)
    expect(autoAttachMocks.appendCharacterReferenceVideo).toHaveBeenCalledTimes(1)
    expect(autoAttachMocks.appendCharacterReferenceVideo).toHaveBeenCalledWith({
      characterId: "char-1",
      userId: "u1",
      variant: "happy",
      url: "https://r2.example/vid-j1.mp4",
    })
  })

  it("auto-attach: uses the pre-stored video when finalize didn't upload", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-pre",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "happy" },
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-pre",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
      video: { videoUrl: "https://r2.example/already-uploaded.mp4" },
    })

    expect(autoAttachMocks.appendCharacterReferenceVideo).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://r2.example/already-uploaded.mp4" }),
    )
  })

  it("auto-attach: NOT called when attachReferenceVideoVariant is absent (attachToCharacterId alone = identity injection only)", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-noattach",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1" },
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-noattach",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
    })

    expect(autoAttachMocks.appendCharacterReferenceVideo).not.toHaveBeenCalled()
  })

  it("auto-attach: NOT called when the variant is whitespace-only", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-blank",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "   " },
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-blank",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
    })

    expect(autoAttachMocks.appendCharacterReferenceVideo).not.toHaveBeenCalled()
  })

  it("auto-attach: NOT called for non-video job types even with attach fields present", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-img",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "generate-image",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "happy" },
      },
      error: null,
    })

    await finalizeJobWithMedia({
      jobId: "j-img",
      jobType: "generate-image",
      result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
    })

    expect(autoAttachMocks.appendCharacterReferenceVideo).not.toHaveBeenCalled()
  })

  it("auto-attach: best-effort — a rejecting helper does NOT fail the job", async () => {
    autoAttachMocks.appendCharacterReferenceVideo.mockRejectedValueOnce(new Error("attach blew up"))
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-besteffort",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "happy" },
      },
      error: null,
    })
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

    const result = await finalizeJobWithMedia({
      jobId: "j-besteffort",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
    })

    expect(result.ok).toBe(true)
    warnSpy.mockRestore()
  })

  it("auto-attach: NOT attempted when the job did not complete (markJobCompletedDetailed CAS miss)", async () => {
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: {
        id: "j-casmiss",
        user_id: "u1",
        should_watermark: false,
        is_public: true,
        job_type: "image-to-video",
        workflow_execution_id: null,
        status: "processing",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "happy" },
      },
      error: null,
    })

    const result = await finalizeJobWithMedia({
      jobId: "j-casmiss",
      jobType: "image-to-video",
      result: { url: "https://kie.example/raw.mp4", cost: 0.4, providerUsed: "p" },
    })

    expect(result.ok).toBe(false)
    expect(autoAttachMocks.appendCharacterReferenceVideo).not.toHaveBeenCalled()
  })

  // -------------------------------------------------------------------------
  // Finalize claim — mutual exclusion between the worker and the reconcile
  // cron. Both funnel through finalizeJobWithMedia for the same jobId and used
  // to download + upload the same deterministic R2 key concurrently (incident
  // 2026-06-10: the loser's failed upload deleted the winner's object). The
  // claim_job_finalize RPC CAS-claims the job before any media work; the loser
  // exits with { ok: false } (the standard graceful-skip contract).
  // -------------------------------------------------------------------------
  describe("finalize claim", () => {
    it("claims via claim_job_finalize BEFORE uploading; default claimant is 'worker'", async () => {
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
      })

      expect(mocks.rpcMock).toHaveBeenCalledWith("claim_job_finalize", {
        p_job_id: "j1",
        p_ttl_seconds: 600,
        p_claimant: "worker",
      })
      // Claim must precede the upload (the expensive, racy part).
      const claimOrder = mocks.rpcMock.mock.invocationCallOrder[0]!
      const uploadOrder =
        sharedMocks.uploadImageVariantsMaybeWatermark.mock.invocationCallOrder[0]!
      expect(claimOrder).toBeLessThan(uploadOrder)
    })

    it("passes the caller's claimant through (reconcile cron claims as 'cron')", async () => {
      // Claimant identity (audit H1): a crashed claimant's BullMQ stall
      // re-pick must be able to re-claim its own dead claim immediately
      // (same claimant) while the cron still can't steal a fresh worker
      // claim — and vice versa.
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: null, providerUsed: null },
        claimant: "cron",
      })

      expect(mocks.rpcMock).toHaveBeenCalledWith("claim_job_finalize", {
        p_job_id: "j1",
        p_ttl_seconds: 600,
        p_claimant: "cron",
      })
    })

    it("claim lost (fresh claim held elsewhere): returns { ok: false } without uploading or completing", async () => {
      mocks.rpcMock.mockResolvedValueOnce({ data: null, error: null })

      const result = await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
      })

      expect(result.ok).toBe(false)
      expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
      expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
      expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    })

    it.each([["the worker lane", "worker"], ["a reconcile lane", "cron"]] as const)(
      "claim lost in %s: what a cancelled or failed row's video stores recorded is discarded",
      async (_lane, claimant) => {
        endedDiscard.mockClear()
        mocks.rpcMock.mockResolvedValueOnce({ data: null, error: null })
        const result = await finalizeJobWithMedia({
          jobId: "j1",
          jobType: "image-to-video",
          result: { url: "https://kie.example/x.mp4", cost: 0.02, providerUsed: "p" },
          video: { videoUrl: "https://r2/videos/j1.mp4", originalVideoUrl: "https://r2/videos/j1-master.mov" },
          claimant,
        })
        expect(result.ok).toBe(false)
        // Gated inside on the row being cancelled or failed (job-server-output.test.ts).
        expect(endedDiscard).toHaveBeenCalledWith("j1")
      },
    )

    it("claim RPC error: proceeds anyway (availability over exclusion — duplicate uploads are benign)", async () => {
      mocks.rpcMock.mockResolvedValueOnce({ data: null, error: { message: "rpc down" } })

      const result = await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
      })

      expect(result.ok).toBe(true)
      expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledTimes(1)
      expect(sharedMocks.markJobCompletedDetailed).toHaveBeenCalledTimes(1)
    })

    it("releases the claim (scoped to its own timestamp) when the upload throws, then rethrows", async () => {
      mocks.rpcMock.mockResolvedValueOnce({ data: "2026-06-10T11:22:33+00:00", error: null })
      sharedMocks.uploadImageVariantsMaybeWatermark.mockRejectedValueOnce(
        new Error("KIE download blip"),
      )

      await expect(
        finalizeJobWithMedia({
          jobId: "j1",
          jobType: "generate-image",
          result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
        }),
      ).rejects.toThrow("KIE download blip")

      // Release: UPDATE jobs SET finalize_claimed_at/by = NULL
      //   WHERE id = 'j1' AND finalize_claimed_at = <our claim ts>
      // The ts guard means we never clear a claim a NEWER finalizer took.
      expect(mocks.jobsUpdateMock).toHaveBeenCalledWith({
        finalize_claimed_at: null,
        finalize_claimed_by: null,
      })
      expect(mocks.jobsUpdateEqMock).toHaveBeenCalledWith("id", "j1")
      expect(mocks.jobsUpdateEq2Mock).toHaveBeenCalledWith(
        "finalize_claimed_at",
        "2026-06-10T11:22:33+00:00",
      )
      expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    })

    it("does NOT release the claim on success (terminal row keeps its claim history)", async () => {
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
      })

      expect(mocks.jobsUpdateMock).not.toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  // Loop-trim addon at COMMIT time (audit P0.3 / M3). The reconcile path
  // recovers the RAW i2v clip (the smart-loop-cut never ran), so the addon
  // must come off the commit — but committing (reserved − addon) BEFORE
  // finalize flipped the log out of `reserved` and silently defeated the
  // exhaustion refund when finalize kept failing. The addon is now applied
  // by finalize itself, only after markJobCompleted wins.
  // -------------------------------------------------------------------------
  describe("loop-trim addon refund at commit", () => {
    it("single-node job: commits via refundLoopTrimAddon (reserved − addon) instead of plain commit", async () => {
      const result = await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "image-to-video",
        result: { url: "https://kie.example/x.mp4", cost: null, providerUsed: null },
        loopTrimAddonRefundCredits: 3,
      })

      expect(result.ok).toBe(true)
      expect(sharedMocks.refundLoopTrimAddon).toHaveBeenCalledWith("j1", "u-log-1", 3)
      expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
      // Applied AFTER completion — never on a row that lost the CAS.
      const completedOrder = sharedMocks.markJobCompletedDetailed.mock.invocationCallOrder[0]!
      const refundOrder = sharedMocks.refundLoopTrimAddon.mock.invocationCallOrder[0]!
      expect(completedOrder).toBeLessThan(refundOrder)
    })

    it("a voiced run delivered without its voice: the voice's addon comes off the same way, in one move with the loop trim's", async () => {
      const run = async (input: { loopTrimAddonRefundCredits?: number; voicedAudioAddonRefundCredits?: number }) => {
        vi.clearAllMocks()
        resetMocksToHappyPath()
        await finalizeJobWithMedia({
          jobId: "j1",
          jobType: "voiced-video",
          result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "kie" },
          extraNonProviderCredits: 0,
          ...input,
        })
        expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
        return sharedMocks.refundLoopTrimAddon.mock.calls
      }
      expect(await run({ loopTrimAddonRefundCredits: 0, voicedAudioAddonRefundCredits: 40 })).toEqual([["j1", "u-log-1", 0, 40]])
      expect(await run({ loopTrimAddonRefundCredits: 30, voicedAudioAddonRefundCredits: 40 })).toEqual([["j1", "u-log-1", 30, 40]])
    })

    it("a voiced run that worked: plain commit, and a held row names no refund of a voice", async () => {
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "voiced-video",
        result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "kie" },
        extraNonProviderCredits: 40,
        loopTrimAddonRefundCredits: 0,
        voicedAudioAddonRefundCredits: 0,
      })
      expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
      expect(sharedMocks.commitJobCredits).toHaveBeenCalledTimes(1)
      expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![3]).toEqual({
        extraNonProviderCredits: 40, meteredCost: 0.5, loopTrimAddonRefundCredits: 0,
      })
    })

    it("forwards an undelivered voice into the commitReplay, so a HELD job settles without it too", async () => {
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "voiced-video",
        result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "kie" },
        extraNonProviderCredits: 0,
        loopTrimAddonRefundCredits: 0,
        voicedAudioAddonRefundCredits: 40,
      })
      expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![3]).toEqual({
        extraNonProviderCredits: 0, meteredCost: 0.5, loopTrimAddonRefundCredits: 0, voicedAudioAddonRefundCredits: 40,
      })
    })

    it("ORCHESTRATED job (workflow_execution_id set): plain commit — the addon was never reserved", async () => {
      mocks.jobsSingleMock.mockResolvedValueOnce({
        data: {
          id: "j1",
          user_id: "u1",
          should_watermark: false,
          is_public: true,
          job_type: "image-to-video",
          workflow_execution_id: "exec-9",
          status: "processing",
        },
        error: null,
      })

      const result = await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "image-to-video",
        result: { url: "https://kie.example/x.mp4", cost: null, providerUsed: null },
        loopTrimAddonRefundCredits: 3,
      })

      expect(result.ok).toBe(true)
      expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
      expect(sharedMocks.commitJobCredits).toHaveBeenCalledTimes(1)
    })

    it("reconcile-shaped result (cost/providerUsed null): completion payload OMITS provider fields", async () => {
      // Metadata residual (audit): writing NULL provider/provider_cost
      // clobbered whatever the worker/route already recorded — every
      // cron-completed job lost its provider metadata.
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: null, providerUsed: null },
        claimant: "cron",
      })

      const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
      expect(payload).not.toHaveProperty("provider")
      expect(payload).not.toHaveProperty("provider_cost")
      expect(payload).not.toHaveProperty("display_cost")
    })

    it("hands the completion funnel the cost alone: display_cost is derived there, and the commit is the same with or without a stale display figure", async () => {
      const run = async (result: Record<string, unknown>) => {
        vi.clearAllMocks()
        resetMocksToHappyPath()
        await finalizeJobWithMedia({ jobId: "j1", jobType: "text-to-video", meteredBaseCredits: 3993, result: result as never })
        return {
          payload: sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as Record<string, unknown>,
          commit: sharedMocks.commitJobCredits.mock.calls[0],
        }
      }
      const plain = await run({ url: "https://kie.example/x.mp4", cost: 7.2, providerUsed: "kie" })
      const stale = await run({ url: "https://kie.example/x.mp4", cost: 7.2, displayCost: 0.7, providerUsed: "kie" })
      expect(stale.payload.provider_cost).toBe(7.2)
      expect(stale.payload).not.toHaveProperty("display_cost")
      expect(stale.commit).toEqual(plain.commit)
    })

    it("the addon rides the commitReplay so a HELD row can replay the same settlement (F7)", async () => {
      // The worker no longer commits (reserved − addon) itself: doing so before
      // the result gate spoke left the usage log out of `reserved`, and every
      // block/reject/expiry/cancel refund only touches `reserved` logs. The
      // addon therefore has to reach `held_completion_fields`, which is built
      // from THIS argument — without it the HELD_COMMIT_REPLAY_KEYS entry is
      // inert because nothing ever writes the key.
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "image-to-video",
        result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "minimax" },
        extraNonProviderCredits: 0,
        loopTrimAddonRefundCredits: 3,
      })

      const commitReplay = sharedMocks.markJobCompletedDetailed.mock.calls[0]![3]
      expect(commitReplay).toEqual({
        metered: undefined,
        extraNonProviderCredits: 0,
        meteredCost: 0.5,
        loopTrimAddonRefundCredits: 3,
      })
    })

    it("no addon: plain commit (unchanged path)", async () => {
      await finalizeJobWithMedia({
        jobId: "j1",
        jobType: "generate-image",
        result: { url: "https://kie.example/x.png", cost: 0.02, providerUsed: "p" },
      })

      expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
      expect(sharedMocks.commitJobCredits).toHaveBeenCalledTimes(1)
    })
  })
})

/**
 * A metered charge (`meteredBaseCredits`): a Seedance reference-video run was
 * reserved at a worst case (an edit renders the source clip's length) and the
 * worker measured what was delivered. Finalize must settle to it — count-based,
 * never the reserved tier — and park it for a review approve to replay.
 */
describe("finalizeJobWithMedia — measured settlement (meteredBaseCredits)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
  })

  it("commits count-based: no USD cost, the measured base, metered — not the reserved tier", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
      extraNonProviderCredits: 0,
      loopTrimAddonRefundCredits: 0,
      meteredBaseCredits: 7193,
    })
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", null, 7193, true)
    expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
  })

  it("a retained add-on rides on top of the measured base", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
      extraNonProviderCredits: 3,
      meteredBaseCredits: 7193,
    })
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", null, 7196, true)
  })

  it("beats the loop-trim refund: the measured charge already excludes an add-on that was not delivered", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
      extraNonProviderCredits: 0,
      loopTrimAddonRefundCredits: 3,
      meteredBaseCredits: 7193,
    })
    expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", null, 7193, true)
  })

  it("beats an undelivered voice the same way: it comes off once, not twice", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "voiced-video",
      result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
      extraNonProviderCredits: 0,
      loopTrimAddonRefundCredits: 0,
      voicedAudioAddonRefundCredits: 25,
      meteredBaseCredits: 7193,
    })
    expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", null, 7193, true)
  })

  it("rides the commitReplay so a HELD row replays the same settlement", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
      meteredBaseCredits: 7193,
    })
    const commitReplay = sharedMocks.markJobCompletedDetailed.mock.calls[0]![3]
    expect(commitReplay).toEqual({ meteredCost: 0.5, meteredBaseCredits: 7193 })
  })

  it("a GPT Image 2.6 Auto run settles on what KIE billed, and a held run replays it", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://kie.example/x.png", cost: 0.1, providerUsed: "kie", autoQualityKieCredits: 8 },
    })
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", null, 20, true)
    const commitReplay = sharedMocks.markJobCompletedDetailed.mock.calls[0]![3]
    expect(commitReplay).toMatchObject({ meteredBaseCredits: 20 })
  })

  it("a set that stored fewer images than it asked settles on the images stored, and a held run replays it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-set", user_id: "u1", should_watermark: false, is_public: true, job_type: "generate-image", workflow_execution_id: null, status: "processing", input_data: { provider: "kling-image-4", setHoldCreditId: "kling-image-4:2K:x6" } },
      error: null,
    })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce({
      urls: ["https://r2.example/images/j-set.png", "https://r2.example/images/j-set-v1.png", "https://r2.example/images/j-set-v2.png", "https://r2.example/images/j-set-v3.png"],
      format: "png",
      mimeType: "image/png",
      mimeTypes: ["image/png", "image/png", "image/webp", "image/png"],
      dropped: 1,
    })
    await finalizeJobWithMedia({
      jobId: "j-set",
      jobType: "generate-image",
      result: { url: "https://kie/1.png", extraUrls: ["https://kie/2.png", "https://kie/3.png", "https://kie/4.png"], cost: 0.2, providerUsed: "kie" },
    })
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j-set", null, 4 * 29, true)
    expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![3]).toMatchObject({ meteredBaseCredits: 4 * 29 })
    // The picture left out is said on the job; each picture keeps its own type.
    expect(sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data).toMatchObject({
      imagesNotSaved: 1,
      imageMimeTypes: ["image/png", "image/png", "image/webp", "image/png"],
    })
  })

  it("a set that stored every image it asked commits its hold", async () => {
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-set", user_id: "u1", should_watermark: false, is_public: true, job_type: "generate-image", workflow_execution_id: null, status: "processing", input_data: { provider: "kling-image-4", setHoldCreditId: "kling-image-4:2K:x2" } },
      error: null,
    })
    formatStoreMocks.storeFormattedImages.mockResolvedValueOnce({
      urls: ["https://r2.example/images/j-set.png", "https://r2.example/images/j-set-v1.png"],
      format: "png",
      mimeType: "image/png",
    })
    await finalizeJobWithMedia({
      jobId: "j-set",
      jobType: "generate-image",
      result: { url: "https://kie/1.png", extraUrls: ["https://kie/2.png"], cost: 0.2, providerUsed: "kie" },
    })
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j-set", 0.2, undefined, undefined)
  })

  it("absent: the provider-cost / reserved-tier path is byte-identical to before", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/x.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
    })
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", 0.5, undefined, undefined)
  })
})

/**
 * The extracted tail (spec §9.1).
 *
 * Approve cannot re-enter `finalizeJobWithMedia` — its status guard and
 * `claim_job_finalize`'s SQL predicate both admit only `pending`/`processing` —
 * so it calls THIS. Exported and tested on its own so the "approve replays the
 * real tail" claim is a fact about one function rather than a copy that drifts.
 */
describe("runCompletionTail", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
  })

  it("does steps 6-8: gallery asset, sole-cause reopen, reference-video attach", async () => {
    mocks.wfSingleMock.mockResolvedValueOnce({
      data: { status: "failed", node_states: { n1: { status: "failed", jobId: "job-1" } }, completed_nodes: 0 },
      error: null,
    })

    await runCompletionTail(
      {
        id: "job-1",
        user_id: "u1",
        workflow_execution_id: "wf-1",
        input_data: { attachToCharacterId: "char-1", attachReferenceVideoVariant: "hero" },
      },
      "https://r2.example/vid-j1.mp4",
    )

    expect(sharedMocks.createAssetFromJob).toHaveBeenCalledWith("job-1", "u1")
    expect(mocks.wfUpdateMock).toHaveBeenCalled()
    expect(autoAttachMocks.appendCharacterReferenceVideo).toHaveBeenCalledWith({
      characterId: "char-1",
      userId: "u1",
      variant: "hero",
      url: "https://r2.example/vid-j1.mp4",
    })
  })

  it("no-ops the attach for a non-video completion and never throws", async () => {
    await expect(
      runCompletionTail({ id: "job-2", user_id: "u1", workflow_execution_id: null, input_data: null }, undefined),
    ).resolves.toBeUndefined()
    expect(sharedMocks.createAssetFromJob).toHaveBeenCalledWith("job-2", "u1")
    expect(autoAttachMocks.appendCharacterReferenceVideo).not.toHaveBeenCalled()
  })
})

/**
 * Relay provenance on the ROUTER lane (spec §8.2 lane 1, migration 383).
 *
 * The three NodaroCloud* providers hand `relayJobId`/`relayCredits` back on the
 * ProviderResult; every router-lane completion in
 * `workers/handlers/{image,video,audio}-ai.ts` goes through THIS function, so
 * this is the one place those two facts become `jobs.relay_job_id` /
 * `jobs.relay_credits`. Without them a self-host cannot bill its users (it
 * settles on `relay_credits`) and WS5's delete rule — which keys on
 * `relay_job_id` — is inert for every image, video and TTS row.
 */
describe("finalizeJobWithMedia — relay provenance (router lane)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
  })

  it("stamps relay_job_id + relay_credits on the completion UPDATE for a relayed image", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: {
        url: "https://cloud.nodaro.ai/x.png",
        cost: null,
        relayJobId: "cloud-9",
        relayCredits: 24,
      },
    })

    const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(payload).toMatchObject({ relay_job_id: "cloud-9", relay_credits: 24 })
  })

  it("writes relay_credits NULL — never 0 — when the far end withheld its cost", async () => {
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: {
        url: "https://cloud.nodaro.ai/x.png",
        cost: null,
        relayJobId: "cloud-9",
        relayCredits: null,
      },
    })

    const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(payload.relay_credits).toBeNull()
    expect(payload.relay_job_id).toBe("cloud-9")
  })

  it("is BYTE-IDENTICAL to today for a non-relayed result — no relay_* key at all", async () => {
    // The exact key set, not merely "no relay_job_id": a `{ relay_job_id:
    // undefined }` reaching the UPDATE is what would null the column on every
    // KIE/Replicate completion the day someone drops the presence check.
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: { url: "https://kie.example/x.png", cost: 0.004, providerUsed: "p", kieTaskId: "t1" },
    })

    const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(Object.keys(payload).sort()).toEqual(
      ["output_data", "provider", "provider_cost", "provider_task_id"],
    )
  })

  it("carries the relay columns into a HELD row's completion fields (they park, approve replays them)", async () => {
    // The gate parks `fields` minus output_data in `held_completion_fields`;
    // approveHeldJob spreads those columns back onto the row. If the relay pair
    // were not in `fields`, a held relayed job would come out of review with
    // both columns NULL — the row the delete rule and the bill both read.
    sharedMocks.markJobCompletedDetailed.mockResolvedValue("held")

    const outcome = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "generate-image",
      result: {
        url: "https://cloud.nodaro.ai/x.png",
        cost: null,
        relayJobId: "cloud-9",
        relayCredits: 24,
      },
    })

    expect(outcome).toEqual({ ok: false, reason: "held" })
    const payload = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1]
    expect(payload).toMatchObject({ relay_job_id: "cloud-9", relay_credits: 24 })
    // …and they are ordinary columns, never settlement inputs: nothing relay-
    // shaped may reach the commitReplay argument (HELD_COMMIT_REPLAY_KEYS).
    const commitReplay = sharedMocks.markJobCompletedDetailed.mock.calls[0]![3] as Record<string, unknown>
    expect(Object.keys(commitReplay).some((k) => k.startsWith("relay"))).toBe(false)
  })
})

// ===========================================================================
// Extra image sets — the images an image job delivers beside its result
// (every layer of a split image): stored like the result, their URLs on
// output_data[key], and a `library` set filed in the Library under its names.
// ===========================================================================
describe("finalizeJobWithMedia — extra image sets", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
    // Each upload answers with a URL named after the key it was given.
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => [`https://r2.example/images/${key}.png`])
  })

  const layers = [
    { url: "https://kie.example/l1.png", name: "Arctic fox" },
    { url: "https://kie.example/l2.png", name: "  Title text " },
    { url: "https://kie.example/l3.png" },
  ]

  it("stores each image under the job's own key family, in order, and lands the stored URLs on output_data[key]", async () => {
    const result = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0.1, providerUsed: "kie" },
      extraImageSets: [{ key: "layers", images: layers, library: true }],
    })
    expect(result.ok).toBe(true)
    const keys = sharedMocks.uploadImageVariantsMaybeWatermark.mock.calls.map((c) => c[1])
    expect(keys).toEqual(["j1", "j1-layers-1", "j1-layers-2", "j1-layers-3"])
    for (const call of sharedMocks.uploadImageVariantsMaybeWatermark.mock.calls) expect((call as unknown as unknown[]).slice(2)).toEqual(["u1", false])
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(out.imageUrl).toBe("https://r2.example/images/j1.png")
    expect(out.layers).toEqual(["https://r2.example/images/j1-layers-1.png", "https://r2.example/images/j1-layers-2.png", "https://r2.example/images/j1-layers-3.png"])
    // Never variants of the result: a canvas would read those as takes.
    expect(out.imageUrls).toBeUndefined()
    expect(out.libraryImages).toEqual([
      { url: "https://r2.example/images/j1-layers-1.png", name: "Arctic fox" },
      { url: "https://r2.example/images/j1-layers-2.png", name: "Title text" },
      { url: "https://r2.example/images/j1-layers-3.png" },
    ])
    expect(sharedMocks.createAssetFromJob).toHaveBeenCalledWith("j1", "u1")
  })

  it("the watermark rule of the job applies to every extra image", async () => {
    mocks.jobsSingleMock.mockResolvedValue({
      data: { id: "j1", user_id: "u1", should_watermark: true, is_public: true, job_type: "edit-image", workflow_execution_id: null, status: "processing" },
      error: null,
    })
    await finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraImageSets: [{ key: "layers", images: layers }] })
    for (const call of sharedMocks.uploadImageVariantsMaybeWatermark.mock.calls) expect((call as unknown as unknown[])[3]).toBe(true)
  })

  it("a set without `library` is stored but not filed", async () => {
    await finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraImageSets: [{ key: "frames", images: layers }] })
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(out.frames).toHaveLength(3)
    expect(out.libraryImages).toBeUndefined()
  })

  it("extraOutputData as a function is handed the stored URLs by key", async () => {
    const seen: unknown[] = []
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      extraImageSets: [{ key: "layers", images: layers.slice(0, 2) }],
      extraOutputData: (stored) => {
        seen.push(stored)
        return { layerData: stored.layers!.map((url, i) => ({ zIndex: i + 1, url })) }
      },
    })
    expect(seen).toEqual([{ layers: ["https://r2.example/images/j1-layers-1.png", "https://r2.example/images/j1-layers-2.png"] }])
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(out.layerData).toEqual([{ zIndex: 1, url: "https://r2.example/images/j1-layers-1.png" }, { zIndex: 2, url: "https://r2.example/images/j1-layers-2.png" }])
  })

  it("extraOutputData as a function is handed the result's stored URL: exactly what output_data.imageUrl holds", async () => {
    const seen: unknown[] = []
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      extraImageSets: [{ key: "layers", images: layers.slice(0, 1) }],
      extraOutputData: (stored, _dropped, resultUrl) => {
        seen.push(resultUrl)
        return { layerData: stored.layers!.map((url) => ({ url, baseUrl: resultUrl })) }
      },
    })
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(seen).toEqual([out.imageUrl])
    expect(out.imageUrl).toBe("https://r2.example/images/j1.png")
    expect(out.layerData).toEqual([{ url: "https://r2.example/images/j1-layers-1.png", baseUrl: "https://r2.example/images/j1.png" }])
  })

  it("a failure is thrown only once every upload of its batch has settled: none is still writing when the finalize gives up", async () => {
    let settledLate = false
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-1") throw new Error("R2 down")
      if (key === "j1-layers-3") {
        await new Promise((r) => setTimeout(r, 5))
        settledLate = true
      }
      return [`https://r2.example/images/${key}.png`]
    })
    await expect(finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraImageSets: [{ key: "layers", images: layers }] })).rejects.toThrow("R2 down")
    expect(settledLate).toBe(true)
  })

  it("uploads a few at a time, never the whole set at once", async () => {
    let inFlight = 0
    let most = 0
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      inFlight++
      most = Math.max(most, inFlight)
      await new Promise((r) => setTimeout(r, 1))
      inFlight--
      return [`https://r2.example/images/${key}.png`]
    })
    const many = Array.from({ length: 20 }, (_, i) => ({ url: `https://kie.example/l${i}.png` }))
    await finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraImageSets: [{ key: "layers", images: many }] })
    expect(most).toBeLessThanOrEqual(6)
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect((out.layers as string[])[19]).toBe("https://r2.example/images/j1-layers-20.png")
  })

  it("a failed extra upload releases the claim and fails the finalize, completing nothing", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-2") throw new Error("R2 down")
      return [`https://r2.example/images/${key}.png`]
    })
    await expect(finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraImageSets: [{ key: "layers", images: layers }] })).rejects.toThrow("R2 down")
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith({ finalize_claimed_at: null, finalize_claimed_by: null })
  })

  it("an extraOutputData function that throws releases the claim and fails the finalize, completing nothing", async () => {
    await expect(finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      extraImageSets: [{ key: "layers", images: layers }],
      extraOutputData: () => { throw new Error("bad layer data") },
    })).rejects.toThrow("bad layer data")
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith({ finalize_claimed_at: null, finalize_claimed_by: null })
  })

  it("refuses, before any claim or write: a non-image job, a key finalize writes, a key that is not a plain word, a key used twice", async () => {
    const run = (jobType: Parameters<typeof finalizeJobWithMedia>[0]["jobType"], keys: string[]) =>
      finalizeJobWithMedia({ jobId: "j1", jobType, result: { url: "https://x/v.mp4", cost: 0 }, extraImageSets: keys.map((key) => ({ key, images: layers })) })
    await expect(run("image-to-video", ["layers"])).rejects.toThrow(/extra image sets are for an image job/)
    for (const keys of [["imageUrl"], ["imageUrls"], ["libraryImages"], ["layer-urls"], ["Layers"], ["layers", "layers"]]) {
      await expect(run("edit-image", keys), keys.join(",")).rejects.toThrow(/must be a plain word, used once, and not one finalize writes/)
    }
    expect(mocks.rpcMock).not.toHaveBeenCalled()
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
  })

  it("without extra sets nothing changes: no extra uploads, no libraryImages", async () => {
    await finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraOutputData: { segments: [] } })
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).toHaveBeenCalledTimes(1)
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(out).toEqual({ imageUrl: "https://r2.example/images/j1.png", segments: [] })
  })
})

// A layer that cannot be stored must not fail the whole job (decided 2026-11-11):
// each image is tried `storeAttempts` times; a set marked `dropUnstorable` drops an
// image that still fails and completes with the rest, reporting it by index; the
// charge reads what was stored. The result itself has no such escape — its store
// failing fails the finalize (the caller decides the refund).
describe("finalizeJobWithMedia — store attempts and unstorable extra images", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
  })

  const layers = [
    { url: "https://kie.example/l1.png", name: "Fox" },
    { url: "https://kie.example/l2.png", name: "Title" },
    { url: "https://kie.example/l3.png", name: "Caption" },
  ]
  const callsFor = (key: string) => sharedMocks.uploadImageVariantsMaybeWatermark.mock.calls.filter((c) => c[1] === key).length

  it("an image that fails every attempt is dropped; the rest complete, filed under their own names, and the drop is reported by index", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-2") throw new Error("404 from provider")
      return [`https://r2.example/images/${key}.png`]
    })
    const seen: unknown[] = []
    const result = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      storeAttempts: 3,
      extraImageSets: [{ key: "layers", images: layers, library: true, dropUnstorable: true }],
      extraOutputData: (stored, dropped) => { seen.push([stored, dropped]); return { layersNotSaved: dropped.layers!.length } },
    })
    expect(result.ok).toBe(true)
    expect(callsFor("j1-layers-2")).toBe(3)
    expect(callsFor("j1-layers-1")).toBe(1)
    expect(seen).toEqual([[{ layers: ["https://r2.example/images/j1-layers-1.png", "https://r2.example/images/j1-layers-3.png"] }, { layers: [1] }]])
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(out.layers).toEqual(["https://r2.example/images/j1-layers-1.png", "https://r2.example/images/j1-layers-3.png"])
    expect(out.libraryImages).toEqual([
      { url: "https://r2.example/images/j1-layers-1.png", name: "Fox" },
      { url: "https://r2.example/images/j1-layers-3.png", name: "Caption" },
    ])
    expect(out.layersNotSaved).toBe(1)
  })

  it("a transient failure is retried and stored once: nothing dropped", async () => {
    let failed = false
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-3" && !failed) { failed = true; throw new Error("socket hang up") }
      return [`https://r2.example/images/${key}.png`]
    })
    const seen: unknown[] = []
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      storeAttempts: 3,
      extraImageSets: [{ key: "layers", images: layers, dropUnstorable: true }],
      extraOutputData: (_stored, dropped) => { seen.push(dropped); return {} },
    })
    expect(callsFor("j1-layers-3")).toBe(2)
    expect(seen).toEqual([{ layers: [] }])
    const out = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1].output_data as Record<string, unknown>
    expect(out.layers).toHaveLength(3)
  })

  it("the result's store is retried too, and when it fails every attempt the finalize fails, the claim is released and no extra image is stored", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1") throw new Error("R2 down")
      return [`https://r2.example/images/${key}.png`]
    })
    await expect(finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      storeAttempts: 2,
      extraImageSets: [{ key: "layers", images: layers, dropUnstorable: true }],
    })).rejects.toThrow("R2 down")
    expect(callsFor("j1")).toBe(2)
    expect(callsFor("j1-layers-1")).toBe(0)
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith({ finalize_claimed_at: null, finalize_claimed_by: null })
  })

  it("without dropUnstorable an unstorable extra image still fails the finalize, after its attempts", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-1") throw new Error("R2 down")
      return [`https://r2.example/images/${key}.png`]
    })
    await expect(finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      storeAttempts: 2,
      extraImageSets: [{ key: "layers", images: layers }],
    })).rejects.toThrow("R2 down")
    expect(callsFor("j1-layers-1")).toBe(2)
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
  })

  it("a metered charge as a function reads what was stored, and settles on it", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-1") throw new Error("404")
      return [`https://r2.example/images/${key}.png`]
    })
    const metered = vi.fn(async (stored: Record<string, readonly string[]>) => 10 * ((stored.layers?.length ?? 0) + 1))
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0.1 },
      extraImageSets: [{ key: "layers", images: layers, dropUnstorable: true }],
      meteredBaseCredits: metered,
    })
    expect(metered).toHaveBeenCalledWith({ layers: ["https://r2.example/images/j1-layers-2.png", "https://r2.example/images/j1-layers-3.png"] }, { layers: [0] })
    // 2 layers stored + the base = 3 images → 30 base credits, count-based.
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", null, 30, true)
  })

  it("without storeAttempts each store is tried once, exactly as before", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1-layers-2") throw new Error("R2 down")
      return [`https://r2.example/images/${key}.png`]
    })
    const out = await finalizeJobWithMedia({ jobId: "j1", jobType: "edit-image", result: { url: "https://kie.example/base.png", cost: 0 }, extraImageSets: [{ key: "layers", images: layers, dropUnstorable: true }] })
    expect(out.ok).toBe(true)
    expect(callsFor("j1-layers-2")).toBe(1)
  })
})

// A finalize that stored some objects and then does NOT complete its job — a
// later step threw, or a cancel won the completion — deletes exactly what it
// stored and gives the bytes back, behind a fence on its own claim and before
// releasing it. A completion, a held result, a row another finalizer took or
// completed, and a finalize with no claim delete nothing.
describe("finalizeJobWithMedia — what a finalize that does not complete stored", () => {
  const CLAIM_TS = "2026-06-10T10:00:00+00:00"
  const layers = [
    { url: "https://kie.example/l1.png", name: "Fox" },
    { url: "https://kie.example/l2.png", name: "Title" },
    { url: "https://kie.example/l3.png", name: "Caption" },
  ]
  /** Each object's stored size: the base 1000 bytes, a layer 100. */
  const SIZE: Record<string, number> = { "images/j1.png": 1000, "images/j1-layers-1.png": 100, "images/j1-layers-2.png": 100, "images/j1-layers-3.png": 100 }
  /** The job row as the database holds it: its status and the claim it carries. */
  let row: { status: string; claimedAt: string }

  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
    row = { status: "processing", claimedAt: CLAIM_TS }
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => [`https://r2.example/images/${key}.png`])
    storageMocks.getR2ObjectSize.mockImplementation(async (key) => SIZE[key] ?? 0)
    // The fence, as the database answers it: the row matches only while it
    // carries OUR claim and is in one of the statuses the finalize names; the
    // claim then becomes the discard's, with a fresh timestamp.
    mocks.jobsFenceSelectMock.mockImplementation(async () => {
      const fields = mocks.jobsUpdateMock.mock.lastCall![0]
      const claimedWith = mocks.jobsUpdateEq2Mock.mock.lastCall![1]
      const statuses = mocks.jobsFenceInMock.mock.lastCall![1]
      if (claimedWith !== row.claimedAt || !statuses.includes(row.status)) return { data: [], error: null }
      row.claimedAt = fields.finalize_claimed_at as string
      return { data: [{ finalize_claimed_at: row.claimedAt }], error: null }
    })
  })

  const run = (over: Partial<Parameters<typeof finalizeJobWithMedia>[0]> = {}) =>
    finalizeJobWithMedia({
      jobId: "j1",
      jobType: "edit-image",
      result: { url: "https://kie.example/base.png", cost: 0 },
      extraImageSets: [{ key: "layers", images: layers }],
      ...over,
    })
  const deletedKeys = () => deleteLaneMocks.deleteKeysRecordingFailures.mock.calls.flatMap((c) => [...c[0]]).sort()
  const fenceCalls = () => mocks.jobsUpdateMock.mock.calls.filter((c) => c[0].finalize_claimed_by === "discard")
  const releaseCalls = () => mocks.jobsUpdateMock.mock.calls.flatMap((c, i) => (c[0].finalize_claimed_at === null ? [i] : []))
  /** The claim timestamp each release was scoped to (the second `.eq` of the release's chain). */
  const releasedWith = () => releaseCalls().map((i) => mocks.jobsUpdateEq2Mock.mock.calls[i]![1])

  describe.each([
    ["a later layer's store throws (a set that does not drop an unstorable image)", {
      upload: (key: string) => key === "j1-layers-2",
      over: {},
      stored: ["images/j1-layers-1.png", "images/j1-layers-3.png", "images/j1.png"],
    }],
    ["the extraOutputData function throws", {
      upload: () => false,
      over: { extraOutputData: () => { throw new Error("R2 down") } },
      stored: ["images/j1-layers-1.png", "images/j1-layers-2.png", "images/j1-layers-3.png", "images/j1.png"],
    }],
    ["the metered-credits function throws", {
      upload: () => false,
      over: { meteredBaseCredits: async () => { throw new Error("R2 down") } },
      stored: ["images/j1-layers-1.png", "images/j1-layers-2.png", "images/j1-layers-3.png", "images/j1.png"],
    }],
  ] as const)("a throw after some stores: %s", (_what, c) => {
    beforeEach(() => {
      sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
        if (c.upload(key)) throw new Error("R2 down")
        return [`https://r2.example/images/${key}.png`]
      })
    })

    it("on a LIVE row (processing): deletes nothing — a finalizer that took the row over may still complete it naming those keys — releases its own claim and rethrows", async () => {
      row.status = "processing"
      await expect(run(c.over as Partial<Parameters<typeof finalizeJobWithMedia>[0]>)).rejects.toThrow("R2 down")
      expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
      expect(deleteLaneMocks.updateStorageUsage).not.toHaveBeenCalled()
      expect(fenceCalls()).toHaveLength(1)
      expect(mocks.jobsFenceInMock).toHaveBeenCalledWith("status", DISCARD_STATUSES)
      expect(releasedWith()).toEqual([CLAIM_TS])
      expect(row.claimedAt).toBe(CLAIM_TS)
    })

    it.each(["cancelled", "failed"])("on a row that went %s while it stored: deletes every object this finalize stored, gives their bytes back once, then releases the claim and rethrows", async (status) => {
      row.status = status
      await expect(run(c.over as Partial<Parameters<typeof finalizeJobWithMedia>[0]>)).rejects.toThrow("R2 down")

      expect(deletedKeys()).toEqual(c.stored)
      expect((deleteLaneMocks.deleteKeysRecordingFailures.mock.calls[0] as unknown[])[1]).toBe("job-output")
      const bytes = c.stored.reduce((sum, key) => sum + SIZE[key]!, 0)
      expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledTimes(1)
      expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledWith("u1", -bytes)
      expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()

      // Fenced on OUR claim, on a row that went terminal without a completion.
      expect(fenceCalls()).toHaveLength(1)
      expect(mocks.jobsUpdateEq2Mock.mock.calls[mocks.jobsUpdateMock.mock.calls.findIndex((x) => x[0].finalize_claimed_by === "discard")]).toEqual(["finalize_claimed_at", CLAIM_TS])
      expect(mocks.jobsFenceInMock).toHaveBeenCalledWith("status", DISCARD_STATUSES)
      // Released AFTER the delete, scoped to the fence's claim (no finalizer could take the row in between).
      expect(releasedWith()).toEqual([row.claimedAt])
      expect(row.claimedAt).not.toBe(CLAIM_TS)
      const released = mocks.jobsUpdateMock.mock.invocationCallOrder[releaseCalls()[0]!]!
      expect(deleteLaneMocks.deleteKeysRecordingFailures.mock.invocationCallOrder[0]!).toBeLessThan(released)
      expect(deleteLaneMocks.updateStorageUsage.mock.invocationCallOrder[0]!).toBeLessThan(released)
    })
  })

  it("a throw on a row another finalizer has taken over (its own claim on it): nothing is deleted, and the release leaves its claim alone", async () => {
    // Terminal, so only the take-over keeps the delete away.
    row.status = "cancelled"
    row.claimedAt = "2026-06-10T10:00:09+00:00"
    await expect(run({ extraOutputData: () => { throw new Error("bad layer data") } })).rejects.toThrow("bad layer data")
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(deleteLaneMocks.updateStorageUsage).not.toHaveBeenCalled()
    // The release is scoped to OUR timestamp, so it clears nothing of theirs.
    expect(releasedWith()).toEqual([CLAIM_TS])
  })

  it("a throw with no claim (the claim RPC failed and the finalize ran unclaimed): nothing is deleted", async () => {
    row.status = "cancelled"
    mocks.rpcMock.mockResolvedValueOnce({ data: null, error: { message: "db hiccup" } })
    await expect(run({ extraOutputData: () => { throw new Error("bad layer data") } })).rejects.toThrow("bad layer data")
    expect(fenceCalls()).toHaveLength(0)
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
  })

  it("the base store itself fails: nothing was stored, so nothing is deleted, and the claim is released for the retry to re-store it", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      if (key === "j1") throw new Error("R2 down")
      return [`https://r2.example/images/${key}.png`]
    })
    await expect(run({ storeAttempts: 2 })).rejects.toThrow("R2 down")
    expect(fenceCalls()).toHaveLength(0)
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(releasedWith()).toEqual([CLAIM_TS])
  })

  it("a cancel during the store (the completion CAS misses on the cancelled row): every stored object is deleted and its bytes given back", async () => {
    sharedMocks.uploadImageVariantsMaybeWatermark.mockImplementation(async (_urls, key) => {
      // The user cancels while the layers are being stored.
      if (key === "j1-layers-2") row.status = "cancelled"
      return [`https://r2.example/images/${key}.png`]
    })
    // The completion CAS (live statuses only) matches no row: the funnel reports a lost race.
    sharedMocks.markJobCompletedDetailed.mockImplementationOnce(async () => (row.status === "processing" ? "completed" : "lost_race"))

    const out = await run()

    expect(out).toEqual({ ok: false, reason: "lost_race" })
    expect(deletedKeys()).toEqual(["images/j1-layers-1.png", "images/j1-layers-2.png", "images/j1-layers-3.png", "images/j1.png"])
    expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledWith("u1", -1300)
    expect(mocks.jobsFenceInMock).toHaveBeenCalledWith("status", DISCARD_STATUSES)
    expect(releasedWith()).toEqual([row.claimedAt])
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    expect(sharedMocks.createAssetFromJob).not.toHaveBeenCalled()
  })

  it("a delete storage does not confirm gives nothing back for that object (it is recorded for the retry pass)", async () => {
    row.status = "cancelled"
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    deleteLaneMocks.deleteKeysRecordingFailures.mockImplementationOnce(async (keys) => ({ deleted: keys.length - 1, errors: 1, notDeleted: ["images/j1.png"], kept: [], failed: ["images/j1.png"] }))
    await run()
    expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledWith("u1", -300)
  })

  it("a lost completion on a row another finalizer COMPLETED: nothing is deleted (its output names the same keys)", async () => {
    row.status = "completed"
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    const out = await run()
    expect(out).toEqual({ ok: false, reason: "lost_race" })
    expect(fenceCalls()).toHaveLength(1)
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(deleteLaneMocks.updateStorageUsage).not.toHaveBeenCalled()
    expect(releaseCalls()).toHaveLength(0)
  })

  it("a lost completion whose row is still live (the CAS write errored): nothing is deleted — a retry completes with these objects", async () => {
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    await run()
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(releaseCalls()).toHaveLength(0)
  })

  it("a normal completion deletes nothing and fences nothing", async () => {
    const out = await run()
    expect(out).toEqual({ ok: true })
    expect(fenceCalls()).toHaveLength(0)
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(deleteLaneMocks.updateStorageUsage).not.toHaveBeenCalled()
  })

  it("a HELD result deletes nothing: its objects are what the reviewer looks at (the fence never matches pending_review)", async () => {
    sharedMocks.markJobCompletedDetailed.mockImplementationOnce(async () => { row.status = "pending_review"; return "held" })
    const out = await run()
    expect(out).toEqual({ ok: false, reason: "held" })
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(deleteLaneMocks.updateStorageUsage).not.toHaveBeenCalled()
    expect(releasedWith()).toEqual([CLAIM_TS])
  })

  it("a hold that MISSED its compare-and-set (the row was cancelled first): every stored object is deleted and given back once", async () => {
    sharedMocks.markJobCompletedDetailed.mockImplementationOnce(async () => { row.status = "cancelled"; return "held" })
    const out = await run()
    expect(out).toEqual({ ok: false, reason: "held" })
    expect(deletedKeys()).toEqual(["images/j1-layers-1.png", "images/j1-layers-2.png", "images/j1-layers-3.png", "images/j1.png"])
    expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledTimes(1)
    expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledWith("u1", -1300)
    expect(releasedWith()).toEqual([row.claimedAt])
  })

  it("an APPLIED block (the row is failed): finalize discards nothing — the gate already deleted and gave back", async () => {
    sharedMocks.markJobCompletedDetailed.mockImplementationOnce(async () => { row.status = "failed"; return "blocked" })
    const out = await run()
    expect(out).toEqual({ ok: false, reason: "blocked" })
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
    expect(deleteLaneMocks.updateStorageUsage).not.toHaveBeenCalled()
  })

  it("a block that MISSED its compare-and-set (the row was cancelled first): every stored object is deleted and given back once", async () => {
    sharedMocks.markJobCompletedDetailed.mockImplementationOnce(async () => { row.status = "cancelled"; return "blocked" })
    const out = await run()
    expect(out).toEqual({ ok: false, reason: "blocked" })
    expect(deletedKeys()).toEqual(["images/j1-layers-1.png", "images/j1-layers-2.png", "images/j1-layers-3.png", "images/j1.png"])
    expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledTimes(1)
    expect(deleteLaneMocks.updateStorageUsage).toHaveBeenCalledWith("u1", -1300)
  })

  it("a caller's pre-uploaded media is never deleted: this finalize did not store it", async () => {
    row.status = "cancelled"
    sharedMocks.markJobCompletedDetailed.mockResolvedValueOnce("lost_race")
    await finalizeJobWithMedia({ jobId: "j1", jobType: "image-to-video", result: { url: "https://kie.example/v.mp4", cost: 0 }, video: { videoUrl: "https://r2.example/videos/j1.mp4" } })
    expect(fenceCalls()).toHaveLength(0)
    expect(deleteLaneMocks.deleteKeysRecordingFailures).not.toHaveBeenCalled()
  })
})

describe("the discard fence's statuses", () => {
  it("after a throw or a lost completion alike: cancelled or failed only — never live, completed or held", () => {
    expect([...DISCARD_STATUSES].sort()).toEqual(["cancelled", "failed"])
    expect(DISCARD_AFTER_MISSED_BLOCK).toEqual(["cancelled"])
  })
})

// ===========================================================================
// A plugin's engine child that asked to stay HELD after it completes
// (lib/deferred-child-settlement.ts): completed as usual, nothing committed.
// ===========================================================================
describe("finalizeJobWithMedia — a deferred child settlement", () => {
  const DEFERRED_ROW = {
    id: "j1",
    user_id: "u1",
    should_watermark: false,
    is_public: false,
    job_type: "image-to-video",
    workflow_execution_id: null,
    status: "processing",
    parent_job_id: "p1",
    input_data: { type: "image-to-video", __deferSettlement: true },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
    credits.on = true
    mocks.usageMaybeSingleMock.mockResolvedValue({ data: { credits_used: 40, action: "seedance-2-5", metadata: {} }, error: null })
  })
  afterEach(() => {
    credits.on = false
  })

  it("completes the job with its replay and what it will cost, and commits nothing", async () => {
    mocks.jobsSingleMock.mockResolvedValue({ data: DEFERRED_ROW, error: null })
    const result = await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/v.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
    })
    expect(result.ok).toBe(true)
    const [, fields] = sharedMocks.markJobCompletedDetailed.mock.calls[0]!
    const held = (fields.held_completion_fields as Record<string, unknown>).deferredSettlement as Record<string, unknown>
    expect(held).toMatchObject({ version: 1, state: "held", providerCost: 0.5 })
    expect(held.commit).toEqual(sharedMocks.markJobCompletedDetailed.mock.calls[0]![3])
    expect(fields.credits_actual).toBe(40)
    expect(fields.output_data).toEqual({ videoUrl: "https://r2.example/vid-j1.mp4" })
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    expect(sharedMocks.refundLoopTrimAddon).not.toHaveBeenCalled()
    // The completion tail still runs.
    expect(sharedMocks.createAssetFromJob).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["no deferral asked", { ...DEFERRED_ROW, input_data: { type: "image-to-video" } }],
    ["a job with no parent", { ...DEFERRED_ROW, parent_job_id: null }],
    ["a deferral asked as a string", { ...DEFERRED_ROW, input_data: { type: "image-to-video", __deferSettlement: "true" } }],
  ] as const)("%s: settles exactly as before", async (_label, row) => {
    mocks.jobsSingleMock.mockResolvedValue({ data: row, error: null })
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/v.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
    })
    const [, fields] = sharedMocks.markJobCompletedDetailed.mock.calls[0]!
    expect(fields).not.toHaveProperty("held_completion_fields")
    expect(fields).not.toHaveProperty("credits_actual")
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith("u-log-1", "j1", 0.5, undefined, undefined)
  })

  it("without credits (Community) a deferral asked is ignored", async () => {
    credits.on = false
    mocks.jobsSingleMock.mockResolvedValue({ data: DEFERRED_ROW, error: null })
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/v.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
    })
    const [, fields] = sharedMocks.markJobCompletedDetailed.mock.calls[0]!
    expect(fields).not.toHaveProperty("held_completion_fields")
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledTimes(1)
  })

  it("a deferred child with no open reservation completes and commits nothing to defer", async () => {
    mocks.jobsSingleMock.mockResolvedValue({ data: DEFERRED_ROW, error: null })
    mocks.usageLimitMock.mockResolvedValue({ data: [], error: null })
    await finalizeJobWithMedia({
      jobId: "j1",
      jobType: "image-to-video",
      result: { url: "https://kie.example/v.mp4", cost: 0.5, providerUsed: "seedance-2-5" },
    })
    const [, fields] = sharedMocks.markJobCompletedDetailed.mock.calls[0]!
    expect(fields).not.toHaveProperty("held_completion_fields")
    // The usual commit with no log: a graceful no-op, exactly as before.
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledWith(null, "j1", 0.5, undefined, undefined)
  })
})

// ===========================================================================
// A 3D model job (decided 2026-12-27): the provider's package is stored by the
// model store, in the format the caller names; its output names the model file
// (or the package of a format that is several files), and it is filed in the
// Library like every result. A model that cannot be stored fails as a plain
// error (refunded), never the post-processing kind that keeps the charge.
// ===========================================================================
describe("finalizeJobWithMedia: a 3D model job", () => {
  const modelJob = () =>
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { id: "j-3d", user_id: "u1", should_watermark: false, is_public: true, job_type: "image-to-3d", workflow_execution_id: null, status: "processing" },
      error: null,
    })
  const PACKAGE = "https://provider.example/out/model.zip"

  beforeEach(() => {
    vi.clearAllMocks()
    resetMocksToHappyPath()
    model3dStoreMocks.storeModel3dPackage.mockReset()
  })

  it("stores the package through the model store in the format named, and completes with the model file's fields", async () => {
    modelJob()
    const output = { modelUrl: "https://r2.example/models/j-3d.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: 1234 }
    model3dStoreMocks.storeModel3dPackage.mockResolvedValueOnce({ url: output.modelUrl, output })

    const outcome = await finalizeJobWithMedia({ jobId: "j-3d", jobType: "model-3d", model: { format: "glb" }, result: { url: PACKAGE, cost: 0.45, providerUsed: "seed3d-3-image-to-3d", kieTaskId: "t-1" } })

    expect(outcome).toEqual(expect.objectContaining({ ok: true }))
    expect(model3dStoreMocks.storeModel3dPackage).toHaveBeenCalledWith({ sourceUrl: PACKAGE, jobId: "j-3d", userId: "u1", format: "glb" })
    expect(sharedMocks.uploadImageVariantsMaybeWatermark).not.toHaveBeenCalled()
    expect(sharedMocks.uploadVideoMaybeWatermark).not.toHaveBeenCalled()
    expect(storageMocks.uploadToR2).not.toHaveBeenCalled()
    const fields = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as Record<string, unknown>
    expect(fields.output_data).toEqual(output)
    expect(fields.provider_task_id).toBe("t-1")
    expect(JSON.stringify(fields.output_data)).not.toContain("provider.example")
    expect(sharedMocks.commitJobCredits).toHaveBeenCalledTimes(1)
    expect(sharedMocks.createAssetFromJob).toHaveBeenCalledTimes(1)
  })

  it("a format that is several files completes with its ZIP package and no bare model link", async () => {
    modelJob()
    const output = { modelArchiveUrl: "https://r2.example/models/j-3d.zip", modelFormat: "obj", modelFileName: "model-obj.zip", modelBytes: 9999 }
    model3dStoreMocks.storeModel3dPackage.mockResolvedValueOnce({ url: output.modelArchiveUrl, output })

    await finalizeJobWithMedia({ jobId: "j-3d", jobType: "model-3d", model: { format: "obj" }, result: { url: PACKAGE, cost: 0.45, providerUsed: "seed3d-3-image-to-3d" } })

    expect(model3dStoreMocks.storeModel3dPackage).toHaveBeenCalledWith(expect.objectContaining({ format: "obj" }))
    const fields = sharedMocks.markJobCompletedDetailed.mock.calls[0]![1] as Record<string, unknown>
    expect(fields.output_data).toEqual(output)
    expect(fields.output_data).not.toHaveProperty("modelUrl")
  })

  it("a model that cannot be stored fails with the store's own error (refundable), and nothing completes", async () => {
    modelJob()
    const refused = new Error("The 3D model could not be saved: it is larger than 500 MB.")
    model3dStoreMocks.storeModel3dPackage.mockRejectedValueOnce(refused)
    const { isPostProcessingError } = await import("@/lib/post-processing-error.js")

    const err = await finalizeJobWithMedia({ jobId: "j-3d", jobType: "model-3d", model: { format: "glb" }, result: { url: PACKAGE, cost: 0.45, providerUsed: "seed3d-3-image-to-3d" } }).catch((e: unknown) => e)

    expect(err).toBe(refused)
    expect(isPostProcessingError(err)).toBe(false)
    expect(sharedMocks.markJobCompletedDetailed).not.toHaveBeenCalled()
    expect(sharedMocks.commitJobCredits).not.toHaveBeenCalled()
    expect(sharedMocks.createAssetFromJob).not.toHaveBeenCalled()
  })

  it("refuses a model job with no format, a format on another job, and a pre-stored url, before any read", async () => {
    await expect(finalizeJobWithMedia({ jobId: "j-3d", jobType: "model-3d", result: { url: PACKAGE, cost: 0, providerUsed: "x" } })).rejects.toThrow(/every 3D model job passes it/)
    await expect(finalizeJobWithMedia({ jobId: "j1", jobType: "generate-image", model: { format: "glb" }, result: { url: PACKAGE, cost: 0, providerUsed: "x" } })).rejects.toThrow(/is for a 3D model job/)
    await expect(finalizeJobWithMedia({ jobId: "j-3d", jobType: "model-3d", model: { format: "glb" }, mediaUrl: "https://r2.example/models/j-3d.glb", result: { url: PACKAGE, cost: 0, providerUsed: "x" } })).rejects.toThrow(/not mediaUrl/)
    expect(mocks.jobsSelectMock).not.toHaveBeenCalled()
    expect(model3dStoreMocks.storeModel3dPackage).not.toHaveBeenCalled()
  })
})
