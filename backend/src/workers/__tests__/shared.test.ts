import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks — vi.hoisted() for variables used inside vi.mock()
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockHasCredits = { value: true }
  // Per-service margins (identifier prefix → percent); empty = every
  // identifier takes the global markup below.
  const mockServiceMargin = { value: {} as Record<string, number> }
  const mockCheckAndLogAnomaly = vi.fn().mockResolvedValue(undefined)
  // Controllable admin markup for the credit-commit paths. The count-based
  // (voice-changer-pro) branch + the provider-metered branch both read this via
  // getAppSettings(). 25% is a representative Cloud admin markup (the code
  // default is 0 — markup is a runtime dial set in the admin webapp).
  const mockMarkupPercent = { value: 25 }
  const mockManagedSettlement = vi.fn().mockResolvedValue(false)
  // `complete_job_and_settle` (migration 513). Default: the function is not in
  // the database yet, so every suite below exercises the two-step fallback
  // exactly as before; the atomic path has its own describe.
  const MISSING_FUNCTION = { code: "PGRST202", message: "Could not find the function public.complete_job_and_settle" }
  const mockRpc = vi.fn().mockResolvedValue({ data: null, error: MISSING_FUNCTION })
  const mockCommitCredits = vi.fn().mockResolvedValue(undefined)
  const mockRefundCredits = vi.fn().mockResolvedValue(undefined)
  const mockUploadToR2 = vi.fn().mockResolvedValue("https://r2.example.com/images/test.png")
  const mockUploadBufferToR2 = vi.fn().mockResolvedValue("https://r2.example.com/images/test-wm.png")
  const mockUploadFileToR2 = vi.fn().mockResolvedValue("https://r2.example.com/videos/test.mp4")
  const mockApplyImageWatermark = vi.fn().mockResolvedValue(Buffer.from("watermarked"))
  const mockGenerateThumbnailFromUrl = vi.fn().mockResolvedValue(Buffer.from("thumb"))
  const mockCleanupWorkDir = vi.fn().mockResolvedValue(undefined)

  // Supabase mock with fine-grained control per call
  const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
  // Terminal `.select()` after a conditional UPDATE — used by markJobCompleted.
  // Default: 1-row response so the existing complete*Job tests treat the
  // conditional UPDATE as successful. markJobCompleted CASes via
  // .in("status",[...]) (audit H3); .neq kept for older chains.
  const mockUpdateSelect = vi.fn().mockResolvedValue({ data: [{ id: "ok" }], error: null })
  const mockNeq = vi.fn().mockReturnValue({ select: mockUpdateSelect })
  const mockIn = vi.fn().mockReturnValue({ select: mockUpdateSelect })
  const mockEq = vi.fn().mockReturnValue({
    single: mockSingle,
    maybeSingle: mockMaybeSingle,
    eq: vi.fn().mockReturnValue({ single: mockSingle, maybeSingle: mockMaybeSingle }),
    neq: mockNeq,
    in: mockIn,
  })
  const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
  const mockInsert = vi.fn().mockReturnValue({ select: mockSelect, single: mockSingle })
  const mockFrom = vi.fn().mockReturnValue({
    select: mockSelect,
    update: mockUpdate,
    insert: mockInsert,
  })

  return {
    mockHasCredits,
    mockServiceMargin,
    mockCheckAndLogAnomaly,
    mockMarkupPercent,
    mockManagedSettlement,
    MISSING_FUNCTION,
    mockRpc,
    mockCommitCredits,
    mockRefundCredits,
    mockUploadToR2,
    mockUploadBufferToR2,
    mockUploadFileToR2,
    mockApplyImageWatermark,
    mockGenerateThumbnailFromUrl,
    mockCleanupWorkDir,
    mockFrom,
    mockSingle,
    mockMaybeSingle,
    mockEq,
    mockNeq,
    mockUpdateSelect,
    mockSelect,
    mockUpdate,
    mockInsert,
  }
})

vi.mock("@/lib/config.js", () => ({
  config: { R2_PUBLIC_URL: "https://r2.example.com" },
  hasCredits: () => mocks.mockHasCredits.value,
  isCloud: () => mocks.mockHasCredits.value,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: mocks.mockFrom, rpc: mocks.mockRpc },
}))

// The result gate is reached through a dynamic import and only when a policy is
// registered, so the mainline cases below never touch it. Mocked so the "a
// policy is registered" cases can drive its outcome without a live applier.
vi.mock("@/lib/job-policy-gate.js", () => ({
  applyResultGate: vi.fn(async () => "allow" as const),
}))

// The image-size stamp every completion runs (lib/job-output-dimensions.ts) is
// a pass-through here; its own suite covers what it adds, and the cases below
// pin WHERE the funnel calls it.
vi.mock("@/lib/job-output-dimensions.js", () => ({
  withOutputImageDimensions: vi.fn(async (fields: Record<string, unknown>) => fields),
}))

vi.mock("@/ee/services/credits.js", () => ({
  CreditsService: {
    trySettleManagedCredits: mocks.mockManagedSettlement,
    trySettleManagedCreditsOrReadLog: async (id: string) => ((await mocks.mockManagedSettlement(id)) ? { managed: true } : { managed: false, log: null }),
    commitCredits: mocks.mockCommitCredits,
    refundCredits: mocks.mockRefundCredits,
  },
}))

// getAppSettings drives the post-markup commit basis for both the
// provider-metered branch and the count-based (voice-changer-pro) branch.
vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: vi.fn(async () => ({
    ai_provider: "replicate" as const,
    cost_markup_percent: mocks.mockMarkupPercent.value,
    service_margin_percent: mocks.mockServiceMargin.value,
    carousel_video_autoplay: true,
    apps_page_video_autoplay: true,
    featured_app_ids: [] as string[],
    featured_apps_limit: 20,
    apps_auto_scroll_seconds: 4, nodaro_provider_prefs: null,
  })),
  settingsReadFailed: () => false,
}))

// Reached through a dynamic import by commitJobCreditsAtChargedPrice; its own
// suite (ee/billing/__tests__/commit-at-charged-price.test.ts) covers the settle.
const mockCommitAtChargedPrice = vi.hoisted(() => vi.fn())
vi.mock("@/ee/billing/commit-at-charged-price.js", () => ({
  commitAtChargedPrice: mockCommitAtChargedPrice,
}))

// credit-anomaly is dynamically imported inside commitJobCredits. Mock both the
// provider→credits converter (mirrors the real markup formula so the existing
// provider-metered tests stay deterministic) and the anomaly logger (no-op).
vi.mock("@/ee/billing/credit-anomaly.js", () => ({
  computeActualCredits: vi.fn(async (providerCostUsd: number) => {
    const base = Math.ceil(providerCostUsd / 0.02)
    const pct = mocks.mockMarkupPercent.value
    return pct > 0 ? Math.ceil(base * (1 + pct / 100)) : base
  }),
  checkAndLogAnomaly: mocks.mockCheckAndLogAnomaly,
}))

vi.mock("@/lib/storage.js", () => ({
  uploadToR2: mocks.mockUploadToR2,
  uploadBufferToR2: mocks.mockUploadBufferToR2,
  uploadFileToR2: mocks.mockUploadFileToR2,
  uploadFileWithKeyToR2: vi.fn(),
  storageChargeOf: vi.fn().mockResolvedValue({ bytes: 0, uncounted: false }),
}))

// uploadImageMaybeWatermark now uses safeFetch (DNS-aware SSRF gate) instead
// of global fetch; tests inject responses via vi.mocked(safeFetch).
vi.mock("@/lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(),
  isPrivateOrReservedIP: vi.fn(() => false),
}))

vi.mock("@/utils/watermark.js", () => ({
  applyImageWatermark: mocks.mockApplyImageWatermark,
  applyVideoWatermark: vi.fn(),
}))

// Recompress path: sharp is mocked so the unit stays hermetic (no native
// codec work); the output buffer is swappable per test via sharpOutput.
const sharpState = vi.hoisted(() => ({ output: Buffer.from("webp-bytes") }))
vi.mock("sharp", () => ({
  default: vi.fn(() => ({
    webp: vi.fn(() => ({
      toBuffer: vi.fn(async () => sharpState.output),
    })),
  })),
}))

// Small deterministic cap so the recompressed-still-too-big branch is testable
// without multi-MB buffers.
vi.mock("@/utils/file-validation.js", () => ({
  getSizeLimit: vi.fn(() => 1000),
}))

vi.mock("@/utils/thumbnail.js", () => ({
  generateThumbnailFromUrl: mocks.mockGenerateThumbnailFromUrl,
}))

vi.mock("@/providers/video/ffmpeg-utils.js", () => ({
  createWorkDir: vi.fn().mockResolvedValue("/tmp/test-workdir"),
  cleanupWorkDir: mocks.mockCleanupWorkDir,
  downloadFile: vi.fn().mockResolvedValue(undefined),
  transcodeToBrowserSafe: vi.fn().mockImplementation((input: string) => Promise.resolve(input)),
}))

// youtube-dl-exec is only used by downloadAudioToR2 which we're not testing
vi.mock("youtube-dl-exec", () => ({ default: vi.fn() }))
// The lost-race hook's discard (lib/job-server-output.ts): its own reads are its own suite's.
const discardEnded = vi.hoisted(() => vi.fn(async (_jobId: string) => {}))
const pruneUnnamed = vi.hoisted(() => vi.fn(async (_jobId: string) => {}))
vi.mock("@/lib/job-server-output.js", () => ({ discardStoredObjectsIfJobEnded: discardEnded, pruneUnnamedStoredObjects: pruneUnnamed }))

// ---------------------------------------------------------------------------
// Import module under test
// ---------------------------------------------------------------------------

import {
  isSocialUrl,
  shouldSaveJobResult,
  markJobCompleted,
  markJobCompletedDetailed,
  commitJobCredits,
  commitJobCreditsAtChargedPrice,
  refundJobCredits,
  uploadImageMaybeWatermark,
  completeFfmpegVideoJob,
  completeFfmpegAudioJob,
  createAssetFromJob,
  libraryMediaOf,
  setJobProgress,
  startProgressRamp,
  _resetJobProgressMap,
} from "../shared.js"
import { PostProcessingError } from "../../lib/post-processing-error.js"
import { heldCommitArgs } from "../../lib/job-policy.js"
import { withOutputImageDimensions } from "../../lib/job-output-dimensions.js"

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockHasCredits.value = true
  mocks.mockMarkupPercent.value = 25
})

// ---------------------------------------------------------------------------
// isSocialUrl
// ---------------------------------------------------------------------------

describe("isSocialUrl", () => {
  it.each([
    "https://www.youtube.com/watch?v=abc",
    "https://youtu.be/abc",
    "https://www.tiktok.com/@user/video/123",
    "https://www.instagram.com/p/abc",
    "https://twitter.com/user/status/123",
    "https://x.com/user/status/123",
    "https://www.facebook.com/watch/123",
    "https://fb.watch/abc",
  ])("returns true for social URL: %s", (url) => {
    expect(isSocialUrl(url)).toBe(true)
  })

  it.each([
    "https://example.com/video.mp4",
    "https://r2.example.com/videos/test.mp4",
    "https://cdn.replicate.com/output.mp4",
    "not-a-url",
    "",
  ])("returns false for non-social URL: %s", (url) => {
    expect(isSocialUrl(url)).toBe(false)
  })

  it("returns false for invalid URLs", () => {
    expect(isSocialUrl("://broken")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// shouldSaveJobResult
// ---------------------------------------------------------------------------

describe("shouldSaveJobResult", () => {
  it("returns true when job is processing", async () => {
    discardEnded.mockClear()
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "processing" }, error: null })
    expect(await shouldSaveJobResult("job-1")).toBe(true)
    expect(discardEnded).not.toHaveBeenCalled()
  })

  it("returns false when job is cancelled, and what its video stores kept goes with the result", async () => {
    discardEnded.mockClear()
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "cancelled" }, error: null })
    expect(await shouldSaveJobResult("job-1")).toBe(false)
    expect(discardEnded).toHaveBeenCalledWith("job-1")
  })

  it("returns true when job record not found", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: null, error: null })
    expect(await shouldSaveJobResult("job-1")).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// markJobCompleted — atomic conditional UPDATE
// ---------------------------------------------------------------------------

describe("markJobCompleted", () => {
  // Each test installs its own mock supabase.from chain because the
  // helper uses .update().eq().in().select() which the shared mock above
  // doesn't terminate cleanly (it returns chainable objects, not a Promise).

  function installUpdateMock(updateResult: { data: unknown; error: unknown }): {
    update: ReturnType<typeof vi.fn>
    eq: ReturnType<typeof vi.fn>
    in: ReturnType<typeof vi.fn>
    select: ReturnType<typeof vi.fn>
  } {
    const select = vi.fn().mockResolvedValue(updateResult)
    const inFn = vi.fn().mockReturnValue({ select })
    const eq = vi.fn().mockReturnValue({ in: inFn })
    const update = vi.fn().mockReturnValue({ eq })
    mocks.mockFrom.mockReturnValueOnce({ update } as never)
    return { update, eq, in: inFn, select }
  }

  it("returns true when the row was updated (status was not cancelled)", async () => {
    installUpdateMock({ data: [{ id: "job-1" }], error: null })

    const ok = await markJobCompleted("job-1", { output_data: { videoUrl: "x" } })
    expect(ok).toBe(true)
  })

  it("returns false when zero rows matched (regression: race with cancellation)", async () => {
    // The conditional UPDATE matched zero rows because the user cancelled the
    // job between the worker's pre-check and the UPDATE. Caller must skip
    // commitJobCredits — otherwise the user gets a free generation.
    installUpdateMock({ data: [], error: null })

    const ok = await markJobCompleted("job-1", { output_data: { videoUrl: "x" } })
    expect(ok).toBe(false)
  })

  it("returns false on supabase error (defensive — don't commit credits on DB failure)", async () => {
    installUpdateMock({ data: null, error: { message: "DB down" } })

    const ok = await markJobCompleted("job-1", { output_data: { videoUrl: "x" } })
    expect(ok).toBe(false)
  })

  it("gates the update atomically on LIVE statuses only (audit H3)", async () => {
    // .in(["pending","processing"]), NOT .neq("cancelled"): the old guard let
    // a slow finalizer flip a FAILED row (already exhaustion-refunded) back to
    // completed — refund + delivered output, a double benefit. Live-status CAS
    // makes completion single-shot against every terminal state.
    const { eq, in: inFn } = installUpdateMock({ data: [{ id: "job-1" }], error: null })

    await markJobCompleted("job-1", { output_data: {} })

    expect(eq).toHaveBeenCalledWith("id", "job-1")
    expect(inFn).toHaveBeenCalledWith("status", ["pending", "processing"])
  })

  it("includes status, progress, and completed_at in the update payload", async () => {
    const { update } = installUpdateMock({ data: [{ id: "job-1" }], error: null })

    await markJobCompleted("job-1", { output_data: { videoUrl: "x" }, provider: "kie" })

    const payload = update.mock.calls[0][0] as Record<string, unknown>
    expect(payload.status).toBe("completed")
    expect(payload.progress).toBe(100)
    expect(typeof payload.completed_at).toBe("string")
    expect(payload.output_data).toEqual({ videoUrl: "x" })
    expect(payload.provider).toBe("kie")
  })
})

// ---------------------------------------------------------------------------
// markJobCompletedDetailed — the RESULT gate's seam
// ---------------------------------------------------------------------------

describe("markJobCompletedDetailed", () => {
  function installUpdateMock(updateResult: { data: unknown; error: unknown }) {
    const select = vi.fn().mockResolvedValue(updateResult)
    const inFn = vi.fn().mockReturnValue({ select })
    const eq = vi.fn().mockReturnValue({ in: inFn })
    const update = vi.fn().mockReturnValue({ eq })
    mocks.mockFrom.mockReturnValueOnce({ update } as never)
    return { update, eq, in: inFn, select }
  }

  it("names the outcome the boolean flattens — completed / lost_race", async () => {
    installUpdateMock({ data: [{ id: "job-1" }], error: null })
    expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("completed")
    installUpdateMock({ data: [], error: null })
    expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("lost_race")
    installUpdateMock({ data: null, error: { message: "DB down" } })
    expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("lost_race")
  })

  it("markJobCompleted stays the boolean 45 of 48 callers already handle", async () => {
    installUpdateMock({ data: [{ id: "job-1" }], error: null })
    expect(await markJobCompleted("job-1", { output_data: {} })).toBe(true)
  })

  /**
   * THE byte-identity assertion for the completion funnel: with no result
   * policy registered the gate must cost nothing — no extra row read, no audit
   * insert, no allocation. `from` is called exactly ONCE, for the CAS itself.
   */
  it("performs NO extra row read when nothing is registered", async () => {
    mocks.mockFrom.mockClear()
    installUpdateMock({ data: [{ id: "job-1" }], error: null })
    await markJobCompletedDetailed("job-1", { output_data: { videoUrl: "x" } }, "finalize")
    expect(mocks.mockFrom).toHaveBeenCalledTimes(1)
    expect(mocks.mockFrom).toHaveBeenCalledWith("jobs")
  })

  it("returns the gate's outcome without touching the CAS when a policy blocks or holds", async () => {
    const { applyResultGate } = await import("@/lib/job-policy-gate.js")
    const gate = vi.mocked(applyResultGate)
    const { registerJobPolicy, clearJobPolicies } = await import("@/lib/job-policy.js")
    registerJobPolicy({ id: "test", checkResult: () => ({ verdict: "allow" }) })
    try {
      gate.mockResolvedValueOnce("blocked")
      mocks.mockFrom.mockClear()
      expect(await markJobCompletedDetailed("job-1", { output_data: {} }, "finalize")).toBe("blocked")
      expect(mocks.mockFrom).not.toHaveBeenCalled()

      gate.mockResolvedValueOnce("held")
      expect(await markJobCompletedDetailed("job-1", { output_data: {} }, "finalize")).toBe("held")
      expect(mocks.mockFrom).not.toHaveBeenCalled()

      gate.mockResolvedValueOnce("allow")
      installUpdateMock({ data: [{ id: "job-1" }], error: null })
      expect(await markJobCompletedDetailed("job-1", { output_data: {} }, "finalize")).toBe("completed")
    } finally {
      clearJobPolicies()
    }
  })

  it("tells the gate which funnel is asking — the only input holdEligible needs", async () => {
    const { applyResultGate } = await import("@/lib/job-policy-gate.js")
    const gate = vi.mocked(applyResultGate)
    const { registerJobPolicy, clearJobPolicies } = await import("@/lib/job-policy.js")
    registerJobPolicy({ id: "test", checkResult: () => ({ verdict: "allow" }) })
    try {
      gate.mockResolvedValue("allow")
      installUpdateMock({ data: [{ id: "job-1" }], error: null })
      await markJobCompletedDetailed("job-1", { output_data: {} }, "finalize", { metered: true })
      expect(gate).toHaveBeenCalledWith("job-1", { output_data: {} }, "finalize", { metered: true }, { hashSubject: {} })

      installUpdateMock({ data: [{ id: "job-1" }], error: null })
      await markJobCompletedDetailed("job-1", { output_data: {} })
      expect(gate).toHaveBeenLastCalledWith("job-1", { output_data: {} }, "direct", undefined, { hashSubject: {} })
    } finally {
      clearJobPolicies()
      gate.mockReset()
    }
  })

  /** THE image-size stamp (lib/job-output-dimensions.ts) runs in this funnel, once, before anything is written. */
  function stampSize(width: number, height: number): void {
    vi.mocked(withOutputImageDimensions).mockImplementationOnce(async (fields) => ({
      ...fields,
      output_data: { ...(fields.output_data as Record<string, unknown>), width, height },
    }))
  }

  it("writes the output's image size: the CAS carries the stamped fields, the caller's own object untouched", async () => {
    stampSize(1024, 1536)
    const { update } = installUpdateMock({ data: [{ id: "job-1" }], error: null })
    const fields = { output_data: { imageUrl: "https://r2.example.com/images/job-1.png" }, provider: "kie" }
    expect(await markJobCompletedDetailed("job-1", fields, "finalize")).toBe("completed")
    expect(vi.mocked(withOutputImageDimensions)).toHaveBeenCalledWith(fields)
    const payload = update.mock.calls[0][0] as Record<string, unknown>
    expect(payload.output_data).toEqual({ imageUrl: "https://r2.example.com/images/job-1.png", width: 1024, height: 1536 })
    expect(payload.provider).toBe("kie")
    expect(fields.output_data).toEqual({ imageUrl: "https://r2.example.com/images/job-1.png" })
  })

  it("stamps BEFORE the result gate, so a held row parks the size and approve publishes it", async () => {
    const { applyResultGate } = await import("@/lib/job-policy-gate.js")
    const gate = vi.mocked(applyResultGate)
    const { registerJobPolicy, clearJobPolicies } = await import("@/lib/job-policy.js")
    registerJobPolicy({ id: "test", checkResult: () => ({ verdict: "allow" }) })
    try {
      stampSize(800, 600)
      gate.mockResolvedValueOnce("held")
      expect(await markJobCompletedDetailed("job-1", { output_data: { imageUrl: "https://r2.example.com/images/h.png" } }, "finalize")).toBe("held")
      expect(gate).toHaveBeenCalledWith(
        "job-1",
        { output_data: { imageUrl: "https://r2.example.com/images/h.png", width: 800, height: 600 } },
        "finalize",
        undefined,
        // The idempotency key stays the lane's own output (see the next case).
        { hashSubject: { imageUrl: "https://r2.example.com/images/h.png" } },
      )
    } finally {
      clearJobPolicies()
      gate.mockReset()
    }
  })

  it("keys the gate's idempotency on the output BEFORE the stamp: an attempt whose size read failed finds the same verdict", async () => {
    const { applyResultGate } = await import("@/lib/job-policy-gate.js")
    const gate = vi.mocked(applyResultGate)
    const { registerJobPolicy, clearJobPolicies } = await import("@/lib/job-policy.js")
    const { hashGateSubject } = await import("@/lib/job-policy-audit.js")
    registerJobPolicy({ id: "test", checkResult: () => ({ verdict: "allow" }) })
    try {
      gate.mockResolvedValue("allow")
      const lane = { imageUrl: "https://r2.example.com/images/job-1.png", seed: 7 }
      // Attempt 1: the size was read and stamped.
      stampSize(1024, 768)
      installUpdateMock({ data: [{ id: "job-1" }], error: null })
      await markJobCompletedDetailed("job-1", { output_data: lane }, "finalize")
      // Attempt 2 (a stall re-pick): the read did not answer in time — no size.
      installUpdateMock({ data: [{ id: "job-1" }], error: null })
      await markJobCompletedDetailed("job-1", { output_data: lane }, "finalize")

      const [first, second] = gate.mock.calls as unknown as Array<[string, { output_data: unknown }, string, unknown, { hashSubject?: unknown }]>
      expect(first![1].output_data).toEqual({ ...lane, width: 1024, height: 768 })
      expect(second![1].output_data).toEqual(lane)
      expect(first![4]?.hashSubject).toEqual(lane)
      expect(hashGateSubject(first![4]!.hashSubject)).toBe(hashGateSubject(second![4]!.hashSubject))
    } finally {
      clearJobPolicies()
      gate.mockReset()
    }
  })

  it("the atomic completion carries the stamped fields too", async () => {
    stampSize(512, 512)
    mocks.mockRpc.mockResolvedValueOnce({ data: { completed: true }, error: null })
    expect(await markJobCompletedDetailed("job-1", { output_data: { imageUrl: "https://r2.example.com/images/a.png" } })).toBe("completed")
    const [name, args] = mocks.mockRpc.mock.calls[0] as [string, { p_fields: Record<string, unknown> }]
    expect(name).toBe("complete_job_and_settle")
    expect(args.p_fields.output_data).toEqual({ imageUrl: "https://r2.example.com/images/a.png", width: 512, height: 512 })
  })
})

// ---------------------------------------------------------------------------
// markJobCompleted — a managed reservation settles inside completion
// ---------------------------------------------------------------------------

describe("markJobCompleted — two-step fallback (no complete_job_and_settle yet) still settles a ready managed reservation", () => {
  /**
   * A tiny stand-in for the two rows: the CAS flips `jobs.status`, the managed
   * settlement writes `jobs.credits_actual`. `order` records which happened
   * when, so a test can say what a reader sees once the call has returned.
   */
  function installManagedJob(opts: { usageLogId: string | null; metadata: Record<string, unknown> | null; casRows?: number }) {
    const row = { status: "processing", credits_actual: null as number | null }
    const order: string[] = []
    const select = vi.fn().mockImplementation(async () => {
      if ((opts.casRows ?? 1) === 0) return { data: [], error: null }
      row.status = "completed"
      order.push("cas")
      return { data: [{ id: "job-1", usage_log_id: opts.usageLogId }], error: null }
    })
    const jobsChain = { update: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ in: vi.fn().mockReturnValue({ select }) }) }) }
    const usageRead = vi.fn().mockResolvedValue({ data: opts.metadata === null ? null : { metadata: opts.metadata }, error: null })
    const usageChain = { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: usageRead }) }) }
    mocks.mockFrom.mockImplementation(((table: string) => (table === "usage_logs" ? usageChain : jobsChain)) as never)
    mocks.mockManagedSettlement.mockImplementation(async () => {
      order.push("settle")
      // The settlement only runs on a terminal row (migration 393).
      if (row.status === "completed") row.credits_actual = 444
      return true
    })
    return { row, order, usageRead }
  }

  const READY = {
    reservation_mode: "job-once",
    job_settlement_checkpoint: { version: 1, sequence: 3, actualCredits: 444, ready: true, receiptHash: "a".repeat(64) },
  }

  afterEach(() => {
    mocks.mockFrom.mockReset()
    mocks.mockFrom.mockReturnValue({ select: mocks.mockSelect, update: mocks.mockUpdate, insert: mocks.mockInsert })
    mocks.mockManagedSettlement.mockReset()
    mocks.mockManagedSettlement.mockResolvedValue(false)
    mocks.mockHasCredits.value = true
  })

  it("a reader right after completion sees the settled charge (888 held, 444 charged)", async () => {
    const { row, order } = installManagedJob({ usageLogId: "ul-1", metadata: READY })

    expect(await markJobCompleted("job-1", { output_data: { videoUrl: "x" } })).toBe(true)

    // What the orchestrator's run total reads off a completed job.
    expect(row).toEqual({ status: "completed", credits_actual: 444 })
    expect(order).toEqual(["cas", "settle"])
    expect(mocks.mockManagedSettlement).toHaveBeenCalledWith("ul-1")
  })

  it("does not settle a managed reservation whose lane wrote no ready checkpoint", async () => {
    const { row } = installManagedJob({
      usageLogId: "ul-1",
      metadata: { reservation_mode: "job-once", job_settlement_checkpoint: { ...READY.job_settlement_checkpoint, ready: false } },
    })
    expect(await markJobCompleted("job-1", { output_data: {} })).toBe(true)
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
    expect(row.credits_actual).toBeNull()
  })

  it("leaves a legacy (non-managed) reservation to its own commit path", async () => {
    installManagedJob({ usageLogId: "ul-legacy", metadata: { model: "flux" } })
    expect(await markJobCompleted("job-1", { output_data: {} })).toBe(true)
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
  })

  it("reads nothing more for a job with no reservation, or with credits off", async () => {
    const { usageRead } = installManagedJob({ usageLogId: null, metadata: READY })
    await markJobCompleted("job-1", { output_data: {} })
    expect(usageRead).not.toHaveBeenCalled()

    mocks.mockHasCredits.value = false
    const second = installManagedJob({ usageLogId: "ul-1", metadata: READY })
    await markJobCompleted("job-1", { output_data: {} })
    expect(second.usageRead).not.toHaveBeenCalled()
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
  })

  it("never settles when the CAS lost (cancelled / already terminal)", async () => {
    installManagedJob({ usageLogId: "ul-1", metadata: READY, casRows: 0 })
    expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("lost_race")
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
  })

  it("never settles a held or blocked job — approval and the refund path settle those", async () => {
    const { applyResultGate } = await import("@/lib/job-policy-gate.js")
    const gate = vi.mocked(applyResultGate)
    const { registerJobPolicy, clearJobPolicies } = await import("@/lib/job-policy.js")
    registerJobPolicy({ id: "test", checkResult: () => ({ verdict: "allow" }) })
    try {
      installManagedJob({ usageLogId: "ul-1", metadata: READY })
      gate.mockResolvedValueOnce("held")
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("held")
      gate.mockResolvedValueOnce("blocked")
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("blocked")
      expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()

      // The gate allowing it: settled after the verdict, in the same call.
      gate.mockResolvedValueOnce("allow")
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("completed")
      expect(mocks.mockManagedSettlement).toHaveBeenCalledWith("ul-1")
    } finally {
      clearJobPolicies()
      gate.mockReset()
      gate.mockImplementation(async () => "allow" as const)
    }
  })

  it("a settlement error never undoes the completion", async () => {
    installManagedJob({ usageLogId: "ul-1", metadata: READY })
    mocks.mockManagedSettlement.mockRejectedValueOnce(new Error("JOB_SETTLEMENT_CONFLICT"))
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect(await markJobCompleted("job-1", { output_data: {} })).toBe(true)
      expect(err).toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })
})

// ---------------------------------------------------------------------------
// markJobCompleted — completion and the ready managed charge in ONE transaction
// ---------------------------------------------------------------------------

describe("markJobCompleted — completes and settles atomically through complete_job_and_settle", () => {
  afterEach(() => {
    mocks.mockRpc.mockReset()
    mocks.mockRpc.mockResolvedValue({ data: null, error: mocks.MISSING_FUNCTION })
    mocks.mockFrom.mockClear()
    mocks.mockManagedSettlement.mockReset()
    mocks.mockManagedSettlement.mockResolvedValue(false)
    mocks.mockHasCredits.value = true
  })

  it("sends the whole completion in one call, and no separate CAS or usage-log read", async () => {
    mocks.mockRpc.mockResolvedValueOnce({ data: { completed: true, usageLogId: null, settled: false, settleError: null }, error: null })
    mocks.mockFrom.mockClear()

    expect(await markJobCompletedDetailed("job-1", { output_data: { videoUrl: "x" } })).toBe("completed")

    expect(mocks.mockRpc).toHaveBeenCalledTimes(1)
    const [fn, args] = mocks.mockRpc.mock.calls[0]!
    expect(fn).toBe("complete_job_and_settle")
    expect(args).toMatchObject({
      p_job_id: "job-1",
      p_fields: { status: "completed", progress: 100, output_data: { videoUrl: "x" } },
    })
    expect(typeof (args as { p_fields: { completed_at: unknown } }).p_fields.completed_at).toBe("string")
    // A worker's call never asks for the approval CAS, so it is also valid
    // against migration 513's two-argument function.
    expect(args).not.toHaveProperty("p_from_review")
    expect(mocks.mockFrom).not.toHaveBeenCalled()
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
  })

  it("a settled completion replays the managed settle for its side effects (balance cache, external wallet)", async () => {
    mocks.mockRpc.mockResolvedValueOnce({ data: { completed: true, usageLogId: "ul-1", settled: true, settleError: null }, error: null })
    expect(await markJobCompleted("job-1", { output_data: {} })).toBe(true)
    expect(mocks.mockManagedSettlement).toHaveBeenCalledWith("ul-1")
  })

  it("a legacy or unready reservation is left to its own commit path", async () => {
    mocks.mockRpc.mockResolvedValueOnce({ data: { completed: true, usageLogId: "ul-legacy", settled: false, settleError: null }, error: null })
    expect(await markJobCompleted("job-1", { output_data: {} })).toBe(true)
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
  })

  it("a settlement error inside the transaction keeps the completion, and the settle is retried", async () => {
    mocks.mockRpc.mockResolvedValueOnce({
      data: { completed: true, usageLogId: "ul-1", settled: false, settleError: "JOB_SETTLEMENT_CONFLICT: x" },
      error: null,
    })
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("completed")
      expect(err).toHaveBeenCalled()
      expect(mocks.mockManagedSettlement).toHaveBeenCalledWith("ul-1")
    } finally {
      err.mockRestore()
    }
  })

  it("a lost CAS (cancelled / terminal / held row) is lost_race, and settles nothing", async () => {
    mocks.mockRpc.mockResolvedValueOnce({ data: { completed: false }, error: null })
    discardEnded.mockClear()
    expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("lost_race")
    expect(mocks.mockManagedSettlement).not.toHaveBeenCalled()
    expect(mocks.mockFrom).not.toHaveBeenCalled()
    // What its video stores kept goes with the result that did not land.
    expect(discardEnded).toHaveBeenCalledWith("job-1")
  })

  it("any other database error is lost_race with no second write — the transaction wrote nothing", async () => {
    mocks.mockRpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "statement timeout" } })
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("lost_race")
      expect(mocks.mockFrom).not.toHaveBeenCalled()
    } finally {
      err.mockRestore()
    }
  })

  it("is never called with credits off — the plain CAS runs, as on every edition without billing", async () => {
    mocks.mockHasCredits.value = false
    await markJobCompleted("job-1", { output_data: {} })
    expect(mocks.mockRpc).not.toHaveBeenCalled()
    expect(mocks.mockFrom).toHaveBeenCalledWith("jobs")
  })

  it("is called only after the result gate allows — a hold or a block never reaches it", async () => {
    const { applyResultGate } = await import("@/lib/job-policy-gate.js")
    const gate = vi.mocked(applyResultGate)
    const { registerJobPolicy, clearJobPolicies } = await import("@/lib/job-policy.js")
    registerJobPolicy({ id: "test", checkResult: () => ({ verdict: "allow" }) })
    try {
      gate.mockResolvedValueOnce("held")
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("held")
      gate.mockResolvedValueOnce("blocked")
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("blocked")
      expect(mocks.mockRpc).not.toHaveBeenCalled()
      gate.mockResolvedValueOnce("allow")
      mocks.mockRpc.mockResolvedValueOnce({ data: { completed: true, usageLogId: null }, error: null })
      expect(await markJobCompletedDetailed("job-1", { output_data: {} })).toBe("completed")
      expect(mocks.mockRpc).toHaveBeenCalledTimes(1)
    } finally {
      clearJobPolicies()
      gate.mockReset()
      gate.mockImplementation(async () => "allow" as const)
    }
  })
})

// ---------------------------------------------------------------------------
// commitJobCredits
// ---------------------------------------------------------------------------

describe("commitJobCredits", () => {
  it("commits credits when cloud edition and usageLogId present", async () => {
    await commitJobCredits("usage-log-1", "job-1")
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("usage-log-1")
  })

  it("skips when no usageLogId", async () => {
    await commitJobCredits(null, "job-1")
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })

  it("skips when undefined usageLogId", async () => {
    await commitJobCredits(undefined, "job-1")
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })

  it("skips when not cloud edition", async () => {
    mocks.mockHasCredits.value = false
    await commitJobCredits("usage-log-1", "job-1")
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })

  it("swallows errors", async () => {
    mocks.mockCommitCredits.mockRejectedValueOnce(new Error("DB down"))
    await expect(commitJobCredits("usage-log-1", "job-1")).resolves.toBeUndefined()
  })

  it("commits the RESERVED tier (no recompute) when NOT metered — the default", async () => {
    // Pricing convention A: fixed/composite providers commit reserved. The
    // provider's result.cost is IGNORED (no computeActualCredits recompute);
    // commitCredits is called with NO actual so commit_credits keeps the
    // reserved amount.
    await commitJobCredits("u1", "j1", 0.4) // metered defaults false
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1")
  })

  // A step's recorded provider cost (`jobs.provider_cost`) reaches the commit
  // as `providerCostUsd`, never as a reason to recompute: a fixed-priced run
  // commits its reserved tier whatever the figure, and a measured count wins
  // over it outright — so recording a cost can never move a charge.
  it("a recorded provider cost never moves a fixed-priced charge: (log, job, 5.7, 0, false) commits the reserved tier", async () => {
    await commitJobCredits("u1", "j1", 5.7, 0, false)
    expect(mocks.mockCommitCredits).toHaveBeenCalledTimes(1)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1")
  })

  it("with a measured count, heldCommitArgs hands the commit no USD cost at all", () => {
    expect(heldCommitArgs({ meteredBaseCredits: 1900, meteredCost: 5.7 }, 5.7)).toEqual([null, 1900, true])
    expect(heldCommitArgs({ meteredBaseCredits: 1900 }, 0.63)[0]).toBeNull()
  })

  it("adds extraNonProviderCredits (loop-trim addon) on top of provider-derived credits — METERED path", async () => {
    // The recompute+addon path only runs for genuinely metered providers.
    await commitJobCredits("u1", "j1", 0.4, 0, true)
    const base = mocks.mockCommitCredits.mock.calls.at(-1)?.[1] as number
    expect(typeof base).toBe("number")

    // Same provider cost + a 3-credit addon → committed actual = base + 3.
    mocks.mockCommitCredits.mockClear()
    await commitJobCredits("u1", "j1", 0.4, 3, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", base + 3)
  })

  it("ignores a negative extraNonProviderCredits (defensive clamp) — METERED path", async () => {
    await commitJobCredits("u1", "j1", 0.4, 0, true)
    const base = mocks.mockCommitCredits.mock.calls.at(-1)?.[1] as number
    mocks.mockCommitCredits.mockClear()
    await commitJobCredits("u1", "j1", 0.4, -5, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", base)
  })

  // ── A hold that may be collected above (LatentSync, decided 2026-11-18): the
  //    reservation is a hold sized for a usual run, and the provider's cost for
  //    THIS run is the charge, whichever side of the hold it lands. ──
  describe("collectOverHold (the hold is not the price)", () => {
    const usageLog = (creditsUsed: number) => ({ data: { credits_used: creditsUsed, user_id: "user-1", action: "latentsync:30s", provider: null }, error: null })
    // $0.159 at the mocked converter: ceil(0.159 / 0.02) = 8, × 1.25 = 10.
    const ACTUAL = 10

    it("an actual ABOVE the hold goes through the metered settle, and credits_actual is the charge it confirmed", async () => {
      mocks.mockSingle.mockResolvedValueOnce(usageLog(4))
      mocks.mockCommitCredits.mockResolvedValueOnce({ charged: ACTUAL, collectedOverHold: 6, shortfall: 0 })
      await commitJobCredits("u1", "j1", 0.159, 0, true, false, true)
      expect(mocks.mockCommitCredits).toHaveBeenCalledTimes(1)
      expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", ACTUAL, { collectOverHold: true })
      expect(mocks.mockUpdate).toHaveBeenCalledWith({ credits_actual: ACTUAL })
    })

    it("what could not be collected is not recorded as charged", async () => {
      mocks.mockSingle.mockResolvedValueOnce(usageLog(4))
      mocks.mockCommitCredits.mockResolvedValueOnce({ charged: 7, collectedOverHold: 3, shortfall: 3 })
      await commitJobCredits("u1", "j1", 0.159, 0, true, false, true)
      expect(mocks.mockUpdate).toHaveBeenCalledWith({ credits_actual: 7 })
      expect(mocks.mockUpdate).not.toHaveBeenCalledWith({ credits_actual: ACTUAL })
    })

    it("an actual BELOW the hold releases the rest, and neither side files an anomaly", async () => {
      for (const hold of [4, 200]) {
        mocks.mockCheckAndLogAnomaly.mockClear()
        mocks.mockCommitCredits.mockClear()
        mocks.mockSingle.mockResolvedValueOnce(usageLog(hold))
        mocks.mockCommitCredits.mockResolvedValueOnce({ charged: ACTUAL, collectedOverHold: 0, shortfall: 0 })
        await commitJobCredits("u1", "j1", 0.159, 0, true, false, true)
        expect(mocks.mockCommitCredits, `hold ${hold}`).toHaveBeenCalledWith("u1", ACTUAL, { collectOverHold: true })
        expect(mocks.mockCheckAndLogAnomaly, `hold ${hold}`).not.toHaveBeenCalled()
      }
    })

    it("a settle that gives no receipt records no charge and never falls back to a plain commit", async () => {
      mocks.mockSingle.mockResolvedValueOnce(usageLog(4))
      mocks.mockMaybeSingle.mockResolvedValueOnce({ data: { status: "reserved" }, error: null })
      mocks.mockCommitCredits.mockResolvedValueOnce(undefined)
      const alert = vi.spyOn(console, "error").mockImplementation(() => {})
      await commitJobCredits("u1", "j1", 0.159, 0, true, false, true)
      expect(mocks.mockCommitCredits).toHaveBeenCalledTimes(1)
      expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ credits_actual: expect.anything() }))
      expect(alert.mock.calls.some((c) => String(c[0]).includes("[ALERT]"))).toBe(true)
      alert.mockRestore()
    })

    it("without a provider cost there is nothing to meter: the hold is committed as it is", async () => {
      await commitJobCredits("u1", "j1", null, 0, true, false, true)
      expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1")
    })

    it("is off by default: a metered commit without it is the plain true-up it was", async () => {
      mocks.mockSingle.mockResolvedValueOnce(usageLog(4))
      await commitJobCredits("u1", "j1", 0.159, 0, true)
      expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", ACTUAL)
    })
  })

  // ── Count-based metered actual (voice-changer-pro): metered=true, extra>0, no
  //    provider USD cost. Commits the POST-MARKUP count-based actual, NOT the
  //    reserved tier. Before this branch existed, the 12 fell through to the
  //    reserved-tier `else` and the per-speaker scaling was silently dropped. ──

  // A covered step (lib/covered-step.ts): its podcast pack paid for it. Neither measured branch
  // charges it or files an anomaly; it commits its 0 hold and the job reads 0 credits.
  it("a covered step's count-based actual commits 0, records 0, files no anomaly", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 0, user_id: "u", action: "speaker-view", provider: "reserved", metadata: { covered: { by: "pack-1", credits: 40 } } }, error: null })
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 0)
    expect(mocks.mockCommitCredits).toHaveBeenCalledTimes(1)
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ credits_actual: 0 })
    expect(mocks.mockCheckAndLogAnomaly).not.toHaveBeenCalled()
  })

  it("a covered step's provider-metered actual commits 0, records 0, files no anomaly", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 0, user_id: "u", action: "transcribe", provider: "reserved", metadata: { covered: { by: "pack-1", credits: 9 } } }, error: null })
    await commitJobCredits("u1", "job1", 0.4, 0, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 0)
    expect(mocks.mockCommitCredits).toHaveBeenCalledTimes(1)
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ credits_actual: 0 })
    expect(mocks.mockCheckAndLogAnomaly).not.toHaveBeenCalled()
  })

  it("commits the count-based actual POST-markup (25%) when metered with no provider cost", async () => {
    mocks.mockMarkupPercent.value = 25
    await commitJobCredits("u1", "job1", null, 12, true)
    // 12 base × 1.25 = 15 committed (NOT the reserved tier, NOT 12).
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 15)
    // commit must carry an explicit actual — never the no-arg reserved-tier form.
    expect(mocks.mockCommitCredits).not.toHaveBeenCalledWith("u1")
  })

  it("commits the count-based actual unchanged at 0% markup", async () => {
    mocks.mockMarkupPercent.value = 0
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 12)
  })

  it("mirrors the count-based actual onto jobs.credits_actual", async () => {
    mocks.mockMarkupPercent.value = 25
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ credits_actual: 15 })
  })

  // A count-based reservation is a CEILING measured down at completion, and
  // commit_credits cannot collect above it — it would only record a
  // credits_charged the user never paid. A measured actual that lands a hair
  // above (a delivered clip a frame longer than its probed source) settles AT
  // the reservation.
  it("clamps the count-based actual at the reservation, never above it", async () => {
    mocks.mockMarkupPercent.value = 0
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 10, user_id: "u", action: "seedance-2-5:8s:720p-ref", provider: "kie" }, error: null })
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 10)
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ credits_actual: 10 })
  })

  it("a count-based actual below the reservation is committed as measured", async () => {
    mocks.mockMarkupPercent.value = 0
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 20, user_id: "u", action: "seedance-2-5:8s:720p-ref", provider: "kie" }, error: null })
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 12)
  })

  // The reserve was marked up at the usage log's identifier — a per-service
  // margin when the admin set one — so the count-based actual must be too, or
  // the two sit on different bases and a measured refund silently shrinks.
  it("marks the count-based actual up at the identifier's per-service margin, not the global markup", async () => {
    mocks.mockMarkupPercent.value = 40
    mocks.mockServiceMargin.value = { "seedance-2-5": 0 }
    try {
      mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 10275, user_id: "u", action: "seedance-2-5:8s:1080p-ref", provider: "kie" }, error: null })
      await commitJobCredits("u1", "job1", null, 7193, true)
      // 0% for this service: 7193 committed, NOT ceil(7193 × 1.4) = 10071.
      expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 7193)
    } finally {
      mocks.mockServiceMargin.value = {}
    }
  })

  it("clamps AFTER the markup, so a marked-up actual cannot exceed the reservation either", async () => {
    mocks.mockMarkupPercent.value = 25
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 14, user_id: "u", action: "seedance-2-5:8s:720p-ref", provider: "kie" }, error: null })
    // 12 × 1.25 = 15 > 14 reserved → 14.
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 14)
  })

  // A count-based reservation is a ceiling; settling below it is the expected
  // outcome, not an "overcharge" for the admin to triage.
  it("files no anomaly when the count-based actual settles at or below the reservation", async () => {
    mocks.mockMarkupPercent.value = 0
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 10275, user_id: "u", action: "seedance-2-5:8s:1080p-ref", provider: "kie" }, error: null })
    await commitJobCredits("u1", "job1", null, 7193, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 7193)
    expect(mocks.mockCheckAndLogAnomaly).not.toHaveBeenCalled()
  })

  it("an actual ABOVE the reservation is clamped for the commit but still filed as an anomaly, with the pre-clamp figure", async () => {
    mocks.mockMarkupPercent.value = 0
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: 10, user_id: "u", action: "voice-changer-pro", provider: null }, error: null })
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 10)
    expect(mocks.mockCheckAndLogAnomaly).toHaveBeenCalledWith(expect.objectContaining({ reservedCredits: 10, actualCredits: 12 }))
  })

  it("still runs the anomaly check when the reservation is unknown", async () => {
    mocks.mockMarkupPercent.value = 0
    mocks.mockSingle.mockResolvedValueOnce({ data: { credits_used: null, user_id: "u", action: "voice-changer-pro", provider: null }, error: null })
    await commitJobCredits("u1", "job1", null, 12, true)
    expect(mocks.mockCheckAndLogAnomaly).toHaveBeenCalledTimes(1)
  })

  it("does NOT take the count-based branch when a real provider cost is present (metered branch wins)", async () => {
    // providerCostUsd>0 → provider-metered branch: actual = computeActualCredits(cost) + extra.
    // computeActualCredits(0.4) = ceil(0.4/0.02)=20, ×1.25=25; +3 addon = 28.
    mocks.mockMarkupPercent.value = 25
    await commitJobCredits("u1", "job1", 0.4, 3, true)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1", 28)
  })

  it("does NOT take the count-based branch when NOT metered (reserved tier, no actual)", async () => {
    // metered defaults false → reserved-tier else, even with extra>0.
    mocks.mockMarkupPercent.value = 25
    await commitJobCredits("u1", "job1", null, 12)
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("u1")
  })
})

// ---------------------------------------------------------------------------
// commitJobCreditsAtChargedPrice
// ---------------------------------------------------------------------------

describe("commitJobCreditsAtChargedPrice", () => {
  beforeEach(() => {
    mockCommitAtChargedPrice.mockResolvedValue({ committed: 33, reserved: 44 })
  })

  it("settles through the ee helper with the given credit id", async () => {
    await commitJobCreditsAtChargedPrice("u1", "job1", "audio-separation")
    expect(mockCommitAtChargedPrice).toHaveBeenCalledWith("u1", "job1", "audio-separation")
  })

  it.each([null, undefined])("skips with no usage log (%s)", async (usageLogId) => {
    await commitJobCreditsAtChargedPrice(usageLogId, "job1", "audio-separation")
    expect(mockCommitAtChargedPrice).not.toHaveBeenCalled()
  })

  it("skips when the edition has no credits", async () => {
    mocks.mockHasCredits.value = false
    await commitJobCreditsAtChargedPrice("u1", "job1", "audio-separation")
    expect(mockCommitAtChargedPrice).not.toHaveBeenCalled()
  })

  it("swallows errors", async () => {
    mockCommitAtChargedPrice.mockRejectedValueOnce(new Error("DB down"))
    await expect(commitJobCreditsAtChargedPrice("u1", "job1", "audio-separation")).resolves.toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// refundJobCredits
// ---------------------------------------------------------------------------

describe("refundJobCredits", () => {
  it("refunds credits for system errors", async () => {
    await refundJobCredits("usage-log-1", "job-1", "Worker crashed unexpectedly")
    expect(mocks.mockRefundCredits).toHaveBeenCalledWith("usage-log-1")
  })

  it.each([
    "Provider error: rate limit exceeded",
    "Provider returned 500",
    "Provider rejected the request",
    "API error: 429",
    "KIE.ai task failed",
    "Replicate prediction failed",
    "Model error: unsupported format",
    "Content moderation flagged",
    "NSFW content detected",
    "Generation failed. Please try again or contact support if the issue persists.",
    "createTask failed: 500 - Internal Server Error",
    "Invalid input parameters. Please check your settings and try again.",
    "Generation timed out. Please try again.",
    "cancelled",
  ])("refunds for pre-processing / provider creation error: %s", async (msg) => {
    await refundJobCredits("usage-log-1", "job-1", msg)
    expect(mocks.mockRefundCredits).toHaveBeenCalledWith("usage-log-1")
  })

  // The refund decision is TYPE-based, not message-based (the old substring
  // guard never fired on the REAL thrown strings, and worse it wrongly skipped
  // a PRE-provider "Failed to download image" input failure). A post-provider
  // step signals delivery by throwing a PostProcessingError → SKIP refund.
  // These are the REAL strings the post-provider steps actually throw.
  it.each([
    "Access Denied",                                  // raw AWS SDK R2 upload error
    "socket hang up",                                 // raw AWS SDK R2 upload error
    "ffmpeg failed: Conversion failed!",              // watermark / transcode / strip / loop-cut
    "FFmpeg merge failed",                            // mergeVideoAudio
    "Failed to download: https://r2/result.mp4 (500)",// result re-download
  ])("does NOT refund for a PostProcessingError: %s", async (msg) => {
    await refundJobCredits("usage-log-1", "job-1", new PostProcessingError(msg))
    expect(mocks.mockRefundCredits).not.toHaveBeenCalled()
  })

  // SAFE DIRECTION: the SAME messages, when raised as a PLAIN error (i.e.
  // pre-provider — e.g. KIE downloading the INPUT image), MUST refund. A plain
  // error carries no delivery signal, so the safe default (refund) applies.
  it.each([
    "Failed to download image: 404", // kie/image.ts INPUT download (pre-provider)
    "Failed to download video: 500", // thumbnail/input download — refund unless typed
    "Access Denied",                 // ambiguous string — refund unless typed
  ])("REFUNDS for the same message as a PLAIN error (pre-provider): %s", async (msg) => {
    await refundJobCredits("usage-log-1", "job-1", new Error(msg))
    expect(mocks.mockRefundCredits).toHaveBeenCalledWith("usage-log-1")
  })

  it("skips when no usageLogId", async () => {
    await refundJobCredits(null, "job-1", new Error("crash"))
    expect(mocks.mockRefundCredits).not.toHaveBeenCalled()
  })

  it("skips when not cloud edition", async () => {
    mocks.mockHasCredits.value = false
    await refundJobCredits("usage-log-1", "job-1", new Error("crash"))
    expect(mocks.mockRefundCredits).not.toHaveBeenCalled()
  })

  it("swallows errors", async () => {
    mocks.mockRefundCredits.mockRejectedValueOnce(new Error("DB down"))
    await expect(refundJobCredits("usage-log-1", "job-1", new Error("crash"))).resolves.toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// uploadImageMaybeWatermark
// ---------------------------------------------------------------------------

describe("uploadImageMaybeWatermark", () => {
  it("uploads without watermark when watermark=false", async () => {
    const url = await uploadImageMaybeWatermark("https://source.com/img.png", "job-1", "user-1", false)
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://source.com/img.png", "job-1", "image", "user-1")
    expect(mocks.mockApplyImageWatermark).not.toHaveBeenCalled()
    expect(url).toBe("https://r2.example.com/images/test.png")
  })

  it("downloads, watermarks, and uploads buffer when watermark=true", async () => {
    // safeFetch mock (replaces the previous globalThis.fetch stub) — covers
    // the watermark download path that now goes through the SSRF-safe fetch.
    const { safeFetch } = await import("../../lib/safe-fetch.js")
    vi.mocked(safeFetch).mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as unknown as Response)

    const url = await uploadImageMaybeWatermark("https://source.com/img.png", "job-1", "user-1", true)
    expect(mocks.mockApplyImageWatermark).toHaveBeenCalled()
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      Buffer.from("watermarked"),
      "images/job-1.png",
      "image/png",
      "user-1",
    )
    expect(url).toBe("https://r2.example.com/images/test-wm.png")
  })

  it("stores a watermarked WebP or JPEG as what its bytes are", async () => {
    const { safeFetch } = await import("../../lib/safe-fetch.js")
    vi.mocked(safeFetch).mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as unknown as Response)
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(8)])
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(8)])
    mocks.mockApplyImageWatermark.mockResolvedValueOnce(webp).mockResolvedValueOnce(jpeg)

    await uploadImageMaybeWatermark("https://source.com/img.png", "job-1", "user-1", true)
    await uploadImageMaybeWatermark("https://source.com/img.png", "job-2-v1", "user-1", true)
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(webp, "images/job-1.webp", "image/webp", "user-1")
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(jpeg, "images/job-2-v1.jpg", "image/jpeg", "user-1")
  })

  // ── oversized-output recompress (4K PNGs > image cap; prod jobs
  //    85359bd4 / 900e6402 died here via reconcile_exhausted) ──

  it("recompresses oversized images to WebP instead of failing", async () => {
    sharpState.output = Buffer.from("webp-bytes")
    mocks.mockUploadToR2.mockRejectedValueOnce(
      new Error("upload-size-exceeded: Content-Length 33239469 > cap 26214400"),
    )
    const { safeFetch } = await import("../../lib/safe-fetch.js")
    vi.mocked(safeFetch).mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(64)),
    } as unknown as Response)

    const url = await uploadImageMaybeWatermark("https://source.com/big.png", "job-1", "user-1", false)

    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      sharpState.output,
      "images/job-1.webp",
      "image/webp",
      "user-1",
    )
    expect(url).toBe("https://r2.example.com/images/test-wm.png")
  })

  it("does NOT recompress on non-size upload errors", async () => {
    mocks.mockUploadToR2.mockRejectedValueOnce(new Error("R2 500: internal"))
    await expect(
      uploadImageMaybeWatermark("https://source.com/img.png", "job-1", "user-1", false),
    ).rejects.toThrow("R2 500")
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
  })

  it("rethrows upload-size-exceeded when even the recompressed WebP exceeds the cap", async () => {
    sharpState.output = Buffer.alloc(5000) // > mocked 1000-byte cap
    mocks.mockUploadToR2.mockRejectedValueOnce(
      new Error("upload-size-exceeded: Content-Length 33239469 > cap 26214400"),
    )
    const { safeFetch } = await import("../../lib/safe-fetch.js")
    vi.mocked(safeFetch).mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(64)),
    } as unknown as Response)

    await expect(
      uploadImageMaybeWatermark("https://source.com/big.png", "job-1", "user-1", false),
    ).rejects.toThrow(/upload-size-exceeded/)
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// createAssetFromJob
// ---------------------------------------------------------------------------

describe("createAssetFromJob", () => {
  it("skips when no userId", async () => {
    await createAssetFromJob("job-1", undefined)
    expect(mocks.mockFrom).not.toHaveBeenCalled()
  })

  it("skips when job is not completed", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "processing", output_data: { imageUrl: "https://r2.example.com/images/test.png" } },
      error: null,
    })
    await createAssetFromJob("job-1", "user-1")
    // Should query jobs but not insert assets
    expect(mocks.mockInsert).not.toHaveBeenCalled()
  })

  it("creates asset for completed job with imageUrl", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: "https://r2.example.com/images/test.png" } },
      error: null,
    })
    // Mock the duplicate check
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenCalled()
  })

  // Images are stored as what their bytes are: a row with no declared type takes its name's.
  it.each([
    ["job-1.webp", "image/webp"],
    ["job-1.jpg", "image/jpeg"],
    ["job-1.gif", "image/gif"],
    ["job-1.png", "image/png"],
    ["job-1.svg", "image/png"],
  ])("an image stored as %s that declares no type is filed as %s", async (name, mime) => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: `https://r2.example.com/images/${name}` } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenLastCalledWith(expect.objectContaining({ type: "image", filename: name, mime_type: mime }))
  })

  // A 3D model result (decided 2026-12-27) is filed as a `model3d` row, under its download's name, typed as its format.
  it.each([
    [{ modelUrl: "https://r2.example.com/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: 10 }, "model.glb", "model/gltf-binary", "models/job-1.glb"],
    [{ modelUrl: "https://r2.example.com/models/job-1.stl", modelFormat: "stl", modelFileName: "model.stl", modelBytes: 10 }, "model.stl", "model/stl", "models/job-1.stl"],
    [{ modelArchiveUrl: "https://r2.example.com/models/job-1.zip", modelFormat: "obj", modelFileName: "model-obj.zip", modelBytes: 10 }, "model-obj.zip", "application/zip", "models/job-1.zip"],
  ])("a 3D model result %j is filed as one model3d row", async (output, filename, mime, key) => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "completed", output_data: output }, error: null })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenCalledTimes(1)
    expect(mocks.mockInsert).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "model3d", filename, mime_type: mime, r2_key: key, metadata: expect.objectContaining({ modelFormat: output.modelFormat }),
    }))
  })

  it("a GLB's Library row says whether a viewer may open the stored file, as its job recorded it; another format's row says nothing of it", async () => {
    for (const [output, expected] of [
      [{ modelUrl: "https://r2.example.com/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: 10, modelPreviewable: true }, { modelFormat: "glb", modelPreviewable: true }],
      [{ modelUrl: "https://r2.example.com/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: 10, modelPreviewable: false }, { modelFormat: "glb", modelPreviewable: false }],
      [{ modelUrl: "https://r2.example.com/models/job-1.stl", modelFormat: "stl", modelFileName: "model.stl", modelBytes: 10 }, { modelFormat: "stl" }],
    ] as const) {
      mocks.mockInsert.mockClear()
      mocks.mockSingle.mockResolvedValueOnce({ data: { status: "completed", output_data: output }, error: null })
      mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
      await createAssetFromJob("job-1", "user-1")
      expect(mocks.mockInsert.mock.calls.at(-1)![0].metadata).toEqual(expected)
    }
  })

  it("a Library row the database refused is said in the log, with the job and the row's type (a database before the migration that allows a new type)", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "completed", output_data: { modelUrl: "https://r2.example.com/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb" } }, error: null })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
    mocks.mockInsert.mockReturnValueOnce({ error: { message: 'new row for relation "assets" violates check constraint "assets_type_check"' } })
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(createAssetFromJob("job-1", "user-1")).resolves.toBeUndefined()
    expect(logged.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringMatching(/job job-1: its model3d result was not filed in the Library: .*assets_type_check/),
    ])
    logged.mockRestore()
  })

  it("skips duplicate assets", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: "https://r2.example.com/images/test.png" } },
      error: null,
    })
    // Mock the duplicate check — existing asset found
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: { id: "existing-asset" }, error: null })

    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).not.toHaveBeenCalled()
  })

  it("swallows errors", async () => {
    mocks.mockSingle.mockRejectedValueOnce(new Error("DB down"))
    await expect(createAssetFromJob("job-1", "user-1")).resolves.toBeUndefined()
  })

  // A result that rides with by-products of its own (Replace Audio's mix beside
  // its video) files only the kinds `output_data.libraryMedia` names.
  it("files only the media kinds a job's libraryMedia names", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: {
        status: "completed",
        output_data: { videoUrl: "https://r2.example.com/videos/job-1.mp4", audioUrl: "https://r2.example.com/audios/job-1-mix.mp3", libraryMedia: ["video"] },
      },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenCalledTimes(1)
    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ type: "video" }))
  })

  it("reads libraryMedia as every kind when it names none the Library files", () => {
    expect(libraryMediaOf({})).toBeUndefined()
    expect(libraryMediaOf({ libraryMedia: ["json", 3] })).toBeUndefined()
    expect([...(libraryMediaOf({ libraryMedia: ["video", "audio", "nope"] }) ?? [])]).toEqual(["video", "audio"])
  })

  // A speech job asked for a WAV over the API stores one and says so
  // (`output_data.audioMimeType`); its library row records that type.
  it("records the audio type a job declares (a speech WAV)", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { audioUrl: "https://r2.example.com/audios/job-1.wav", audioMimeType: "audio/wav" } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ type: "audio", filename: "job-1.wav", mime_type: "audio/wav" }))
  })

  // Every other audio producer declares nothing and keeps the type its rows always had,
  // whatever the object's name says (an ext-less audio upload is stamped `.wav`).
  it("an audio job that declares no type keeps audio/mpeg, and a non-audio declaration is ignored", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { audioUrl: "https://r2.example.com/audios/job-1.wav" } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenLastCalledWith(expect.objectContaining({ type: "audio", mime_type: "audio/mpeg" }))

    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { audioUrl: "https://r2.example.com/audios/job-2.mp3", audioMimeType: "text/html" } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
    await createAssetFromJob("job-2", "user-1")
    expect(mocks.mockInsert).toHaveBeenLastCalledWith(expect.objectContaining({ type: "audio", mime_type: "audio/mpeg" }))
  })

  // A song is filed under its storage name; the name it is shown and searched
  // by rides as `metadata.name` (migration 679 named the songs filed before).
  it("names a song's file after its title", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: {
        status: "completed",
        job_type: "suno-generate",
        output_data: {
          audioUrl: "https://r2.example.com/audios/job-1.wav",
          sunoTitle: "I Found My Love in Portofino",
          sunoTracks: [{ id: "s1", title: "I Found My Love in Portofino", audioUrl: "https://r2.example.com/audios/job-1.wav" }],
        },
      },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
    await createAssetFromJob("job-1", "user-1")
    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ type: "audio", filename: "job-1.wav", metadata: { name: "I Found My Love in Portofino" } }))
  })

  // A child job (`parent_job_id` set) is a step of its parent's run — the
  // parent's result is what reaches the Library, never each step.
  it("createAssetFromJob skips a child job", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: {
        status: "completed",
        output_data: { videoUrl: "https://r2.example.com/videos/job-1.mp4" },
        parent_job_id: "00000000-0000-4000-8000-0000000000b2",
      },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")

    expect(mocks.mockSelect).toHaveBeenCalledWith(expect.stringContaining("parent_job_id"))
    expect(mocks.mockInsert).not.toHaveBeenCalled()
  })

  // THE DURABLE RELAY MARKER (migration 384). `assets.job_id` is ON DELETE SET
  // NULL, so the job row's own `relay_job_id` stops being reachable the moment
  // the user deletes the job from history — while the library row, and the
  // permanent delete that would destroy the far end's object, both survive.
  // This is the one place the marker can be written from.
  it("stamps the far job id onto the asset when the job was relayed and the key is foreign", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: {
        status: "completed",
        output_data: { imageUrl: "https://r2.example.com/images/test.png" },
        relay_job_id: "cloud-9",
      },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")

    expect(mocks.mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ r2_key: "images/test.png", relay_job_id: "cloud-9" }),
    )
  })

  // The laptop: a relaying instance WITHOUT a shared bucket downloaded the far
  // end's output and re-uploaded it under its own `<jobId>` key. It owns those
  // bytes and must keep deleting them, so no marker is written.
  it("writes no marker when the key is in this job's own family", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: {
        status: "completed",
        output_data: { imageUrl: "https://r2.example.com/images/job-1.png" },
        relay_job_id: "cloud-9",
      },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")

    expect(mocks.mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ r2_key: "images/job-1.png", relay_job_id: null }),
    )
  })

  it("writes a null marker on a non-relayed job (mainline)", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: "https://r2.example.com/images/test.png" } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")

    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ relay_job_id: null }))
  })

  // MEDIUM 2 of the 2026-10-15 review. The worker files whatever url a job's
  // output names, and an output can repeat a url its input named. Such a row
  // stored nothing: it must not record the object's size, or a job-history
  // delete (job_id NULLed) would leave a sized, job-less row that reads like
  // the worker's own output — and a refund of bytes never charged.
  it("records the size of its own job's output", async () => {
    const { storageChargeOf } = await import("@/lib/storage.js")
    vi.mocked(storageChargeOf).mockResolvedValueOnce({ bytes: 4096, uncounted: false })
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: "https://r2.example.com/images/job-1.png" } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")

    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ r2_key: "images/job-1.png", size_bytes: 4096 }))
  })

  it.each([
    ["an operator file", "brand/makers/acme.svg"],
    ["a UUID-named key outside the output folders", "uploads/44444444-4444-4444-8444-444444444444.png"],
    ["another job's output", "images/22222222-2222-4222-8222-222222222222.png"],
  ])("records no size for a url its output repeated (%s)", async (_name, key) => {
    const { storageChargeOf } = await import("@/lib/storage.js")
    vi.mocked(storageChargeOf).mockClear()
    vi.mocked(storageChargeOf).mockResolvedValue({ bytes: 9000, uncounted: false })
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: `https://r2.example.com/${key}` } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("11111111-1111-4111-8111-111111111111", "user-1")

    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ r2_key: key, size_bytes: 0 }))
    expect(storageChargeOf).not.toHaveBeenCalled()
    vi.mocked(storageChargeOf).mockResolvedValue({ bytes: 0, uncounted: false })
  })

  // An object stored uncounted (lib/storage.ts) was never charged: its row records 0.
  it("records 0 for its own output stored uncounted", async () => {
    const { storageChargeOf } = await import("@/lib/storage.js")
    vi.mocked(storageChargeOf).mockResolvedValueOnce({ bytes: 0, uncounted: true })
    mocks.mockSingle.mockResolvedValueOnce({
      data: { status: "completed", output_data: { imageUrl: "https://r2.example.com/images/job-1.png" } },
      error: null,
    })
    mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })

    await createAssetFromJob("job-1", "user-1")

    expect(mocks.mockInsert).toHaveBeenCalledWith(expect.objectContaining({ r2_key: "images/job-1.png", size_bytes: 0 }))
  })

  // A job's own secondary file that goes with its result's row
  // (lib/asset-companions.ts): Video Remake's engine version beside an
  // upscaled result, recorded with its size so a permanent delete can release
  // and refund it.
  describe("companions recorded on the result's row", () => {
    const JOB = "11111111-1111-4111-8111-111111111111"
    const videoUrl = `https://r2.example.com/videos/${JOB}.mp4`

    async function fileWith(output: Record<string, unknown>, engineUncounted = false) {
      const { storageChargeOf } = await import("@/lib/storage.js")
      vi.mocked(storageChargeOf).mockImplementation(async (key: string) =>
        key.endsWith("-engine.mp4") ? (engineUncounted ? { bytes: 0, uncounted: true } : { bytes: 7000, uncounted: false }) : { bytes: 5000, uncounted: false })
      mocks.mockSingle.mockResolvedValueOnce({ data: { status: "completed", output_data: output }, error: null })
      mocks.mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null })
      await createAssetFromJob(JOB, "user-1")
      vi.mocked(storageChargeOf).mockReset()
      vi.mocked(storageChargeOf).mockResolvedValue({ bytes: 0, uncounted: false })
      return mocks.mockInsert.mock.calls.map((c) => c[0] as Record<string, unknown>)
    }

    it("records the engine version, in the job's own key family, with its size", async () => {
      const rows = await fileWith({ videoUrl, engineVideoUrl: `https://r2.example.com/videos/${JOB}-engine.mp4` })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toEqual(expect.objectContaining({
        r2_key: `videos/${JOB}.mp4`,
        size_bytes: 5000,
        metadata: { companions: [{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }] },
      }))
    })

    it("records an engine version stored uncounted as never charged (0 bytes, marked)", async () => {
      const rows = await fileWith({ videoUrl, __castSwapEngineVideoUrl: `https://r2.example.com/videos/${JOB}-engine.mp4` }, true)
      expect(rows[0]).toEqual(expect.objectContaining({
        size_bytes: 5000,
        metadata: { companions: [{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 0, uncounted: true }] },
      }))
    })

    it("ignores a companion url outside the job's key family", async () => {
      const rows = await fileWith({ videoUrl, engineVideoUrl: "https://r2.example.com/videos/22222222-2222-4222-8222-222222222222-engine.mp4" })
      expect(rows[0]!.metadata).toEqual({})
    })

    it("leaves a job without the field unchanged", async () => {
      const rows = await fileWith({ videoUrl })
      expect(rows[0]!.metadata).toEqual({})
    })
  })

  // The extra images an image job filed beside its result (job-finalize.ts
  // extraImageSets with `library`, output_data.libraryImages): the result and
  // every one of them reach the Library, each extra image under its name.
  describe("the extra images a job files beside its result (libraryImages)", () => {
    const JOB = "11111111-1111-4111-8111-111111111111"
    const output = {
      imageUrl: `https://r2.example.com/images/${JOB}.png`,
      libraryImages: [
        { url: `https://r2.example.com/images/${JOB}-layers-1.png`, name: "Arctic fox" },
        { url: `https://r2.example.com/images/${JOB}-layers-2.png`, name: "Top/header: \"text\"" },
        { url: `https://r2.example.com/images/${JOB}-layers-3.png` },
        // Never filed: a url that is not this job's own file, and an entry with no url.
        { url: "https://r2.example.com/images/22222222-2222-4222-8222-222222222222.png", name: "Someone else's" },
        { name: "No file" },
      ],
    }

    it("files the result and each of its own extra images, the name as the filename", async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: { status: "completed", output_data: output }, error: null })
      await createAssetFromJob(JOB, "user-1")
      const rows = mocks.mockInsert.mock.calls.map((c) => c[0] as Record<string, unknown>)
      expect(rows.map((r) => [r.r2_key, r.filename, r.type, r.mime_type])).toEqual([
        [`images/${JOB}.png`, `${JOB}.png`, "image", "image/png"],
        [`images/${JOB}-layers-1.png`, "Arctic fox.png", "image", "image/png"],
        [`images/${JOB}-layers-2.png`, "Top header text.png", "image", "image/png"],
        [`images/${JOB}-layers-3.png`, `${JOB}-layers-3.png`, "image", "image/png"],
      ])
      expect(rows[1]).toEqual(expect.objectContaining({ user_id: "user-1", job_id: JOB, upload_source: "generated", relay_job_id: null, metadata: { name: "Arctic fox" } }))
      expect(rows[3]!.metadata).toEqual({})
    })

    it("finds each row by its url, so a second filing adds nothing", async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: { status: "completed", output_data: output }, error: null })
      mocks.mockMaybeSingle.mockResolvedValue({ data: { id: "existing" }, error: null })
      await createAssetFromJob(JOB, "user-1")
      expect(mocks.mockInsert).not.toHaveBeenCalled()
      mocks.mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    })

    it("libraryFileStem keeps the words and drops path and control characters", async () => {
      const { libraryFileStem } = await import("../shared.js")
      expect(libraryFileStem("  a/b\\c:d*e?f\"g<h>i|j\u0001k  ")).toBe("a b c d e f g h i j k")
      expect(libraryFileStem("///")).toBe("image")
      expect(libraryFileStem("x".repeat(150))).toHaveLength(100)
    })
  })
})

// ---------------------------------------------------------------------------
// completeFfmpegVideoJob
// ---------------------------------------------------------------------------

describe("completeFfmpegVideoJob", () => {
  it("uploads, generates thumbnail, updates DB, and commits credits", async () => {
    // shouldSaveJobResult returns true
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "processing" }, error: null })

    await completeFfmpegVideoJob("/tmp/work/output.mp4", {
      jobId: "job-1",
      jobUserId: "user-1",
      usageLogId: "usage-1",
      shouldWatermark: false,
    })

    expect(mocks.mockUploadFileToR2).toHaveBeenCalledWith("/tmp/work/output.mp4", "job-1", "video", "user-1")
    expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/work")
    expect(mocks.mockGenerateThumbnailFromUrl).toHaveBeenCalled()
    expect(mocks.mockUpdate).toHaveBeenCalled()
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("usage-1")
  })

  it("skips DB update when job was cancelled", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "cancelled" }, error: null })

    await completeFfmpegVideoJob("/tmp/work/output.mp4", {
      jobId: "job-1",
      jobUserId: "user-1",
      usageLogId: "usage-1",
      shouldWatermark: false,
    })

    expect(mocks.mockUploadFileToR2).toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalled()
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// completeFfmpegAudioJob
// ---------------------------------------------------------------------------

describe("completeFfmpegAudioJob", () => {
  it("uploads, updates DB, and commits credits", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "processing" }, error: null })

    await completeFfmpegAudioJob("/tmp/work/output.mp3", {
      jobId: "job-1",
      jobUserId: "user-1",
      usageLogId: "usage-1",
      shouldWatermark: false,
    })

    expect(mocks.mockUploadFileToR2).toHaveBeenCalledWith("/tmp/work/output.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/work")
    expect(mocks.mockUpdate).toHaveBeenCalled()
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("usage-1")
  })

  it("skips DB update when job was cancelled", async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { status: "cancelled" }, error: null })

    await completeFfmpegAudioJob("/tmp/work/output.mp3", {
      jobId: "job-1",
      jobUserId: "user-1",
      usageLogId: "usage-1",
      shouldWatermark: false,
    })

    expect(mocks.mockUpdate).not.toHaveBeenCalled()
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// setJobProgress — monotonic guard
// ---------------------------------------------------------------------------

describe("setJobProgress monotonic guard", () => {
  function makeJob(): { updateProgress: ReturnType<typeof vi.fn> & ((p: number) => Promise<void>) } {
    const fn = vi.fn(async (_p: number) => undefined as unknown as void)
    return { updateProgress: fn as ReturnType<typeof vi.fn> & ((p: number) => Promise<void>) }
  }

  beforeEach(() => {
    _resetJobProgressMap()
    mocks.mockUpdate.mockClear()
  })

  it("writes a forward progress value", async () => {
    const job = makeJob()
    await setJobProgress(job, "j-1", 30)
    expect(job.updateProgress).toHaveBeenCalledWith(30)
    expect(mocks.mockUpdate).toHaveBeenCalledWith({ progress: 30 })
  })

  it("drops a small backwards write within the regression window", async () => {
    const job = makeJob()
    await setJobProgress(job, "j-2", 30)
    await setJobProgress(job, "j-2", 12) // 18pt drop, < 25pt threshold
    expect(job.updateProgress).toHaveBeenCalledTimes(1)
    expect(job.updateProgress).toHaveBeenCalledWith(30)
  })

  it("accepts a large backwards write (treats as reset/retry)", async () => {
    const job = makeJob()
    await setJobProgress(job, "j-3", 50)
    await setJobProgress(job, "j-3", 5) // 45pt drop > 25pt threshold
    expect(job.updateProgress).toHaveBeenCalledTimes(2)
    expect(job.updateProgress).toHaveBeenLastCalledWith(5)
  })

  it("dedupes repeated identical writes", async () => {
    const job = makeJob()
    await setJobProgress(job, "j-4", 40)
    await setJobProgress(job, "j-4", 40)
    await setJobProgress(job, "j-4", 40)
    expect(job.updateProgress).toHaveBeenCalledTimes(1)
  })

  it("clears the in-memory entry on terminal 100%", async () => {
    const job = makeJob()
    await setJobProgress(job, "j-5", 100)
    // After the entry is cleared, the next backwards write goes through
    // without being suppressed (proves the map was reset).
    await setJobProgress(job, "j-5", 5)
    expect(job.updateProgress).toHaveBeenCalledTimes(2)
    expect(job.updateProgress).toHaveBeenLastCalledWith(5)
  })
})

// ---------------------------------------------------------------------------
// startProgressRamp — two-phase (linear → asymptotic)
// ---------------------------------------------------------------------------

describe("startProgressRamp two-phase ramp", () => {
  function makeJob(): { updateProgress: ReturnType<typeof vi.fn> & ((p: number) => Promise<void>) } {
    const fn = vi.fn(async (_p: number) => undefined as unknown as void)
    return { updateProgress: fn as ReturnType<typeof vi.fn> & ((p: number) => Promise<void>) }
  }

  beforeEach(() => {
    _resetJobProgressMap()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("climbs linearly to cap during phase 1", async () => {
    const job = makeJob()
    const ramp = startProgressRamp(job, "ramp-1", {
      start: 5,
      cap: 35,
      tickMs: 1000,
      tickStep: 10,
    })
    // Three ticks: 5 -> 15 -> 25 -> 35
    await vi.advanceTimersByTimeAsync(3100)
    const calls = job.updateProgress.mock.calls.map((c) => c[0])
    expect(calls).toEqual([15, 25, 35])
    ramp.stop()
  })

  it("keeps moving past cap via asymptotic phase 2 (no freeze)", async () => {
    const job = makeJob()
    const ramp = startProgressRamp(job, "ramp-2", {
      start: 5,
      cap: 35,
      tickMs: 500,
      tickStep: 10,
      softCeiling: 90,
      asymptoteFactor: 0.1,
    })
    // Phase 1 finishes after 3 ticks (15, 25, 35). Phase 2 kicks in: each
    // tick adds (90 - current) * 0.1, so the bar keeps climbing.
    await vi.advanceTimersByTimeAsync(20_000) // 40 ticks total
    const calls = job.updateProgress.mock.calls.map((c) => c[0])
    // Last value should be well past the old hard cap of 35 — proving the
    // bar didn't freeze.
    const last = calls[calls.length - 1]
    expect(last).toBeGreaterThan(60)
    // And below the soft ceiling — confirming asymptotic, not overshoot.
    expect(last).toBeLessThan(90)
    // Strictly monotonic — never goes backwards.
    for (let i = 1; i < calls.length; i++) {
      expect(calls[i]).toBeGreaterThanOrEqual(calls[i - 1] as number)
    }
    ramp.stop()
  })

  it("respects stop() — no further writes after stop", async () => {
    const job = makeJob()
    const ramp = startProgressRamp(job, "ramp-3", {
      start: 5,
      cap: 35,
      tickMs: 500,
      tickStep: 10,
    })
    await vi.advanceTimersByTimeAsync(1100) // 2 ticks
    const after2Ticks = job.updateProgress.mock.calls.length
    ramp.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(job.updateProgress.mock.calls.length).toBe(after2Ticks)
  })
})

// ---------------------------------------------------------------------------
// refundLoopTrimAddon — partial-success refund (i2v ok, loop-trim failed)
// ---------------------------------------------------------------------------

describe("refundLoopTrimAddon", () => {
  beforeEach(() => {
    mocks.mockHasCredits.value = true
    mocks.mockCommitCredits.mockClear()
    mocks.mockUpdate.mockClear()
  })

  it("commits the hold without what the addon added to it, and stamps metadata", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { credits_used: 22, metadata: {} },
      error: null,
    })

    const { refundLoopTrimAddon } = await import("../shared.js")
    await refundLoopTrimAddon("job-1", "log-1", 3)

    // The hold was marked up once over the clip and the addon (14 + 3 at the
    // mocked 25 % is 22); the clip alone would have been held at 18.
    expect(mocks.mockCommitCredits).toHaveBeenCalledWith("log-1", 18)
    // usage_logs metadata update with loop_trim_refunded: true
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ loop_trim_refunded: true }),
      }),
    )
  })

  it("is a no-op when credits are disabled (self-hosted)", async () => {
    mocks.mockHasCredits.value = false

    const { refundLoopTrimAddon } = await import("../shared.js")
    await refundLoopTrimAddon("job-1", "log-1", 3)

    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalled()
  })

  it("preserves existing metadata fields when stamping", async () => {
    mocks.mockSingle.mockResolvedValueOnce({
      data: { credits_used: 22, metadata: { from_sub: 5, from_topup: 17 } },
      error: null,
    })

    const { refundLoopTrimAddon } = await import("../shared.js")
    await refundLoopTrimAddon("job-1", "log-1", 3)

    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { from_sub: 5, from_topup: 17, loop_trim_refunded: true },
      }),
    )
  })

  it("is a no-op when usageLogId is null/undefined", async () => {
    const { refundLoopTrimAddon } = await import("../shared.js")
    await refundLoopTrimAddon("job-1", null, 3)
    await refundLoopTrimAddon("job-1", undefined, 3)
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })

  it("is a no-op when addonCredits <= 0", async () => {
    const { refundLoopTrimAddon } = await import("../shared.js")
    await refundLoopTrimAddon("job-1", "log-1", 0)
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
  })
})


describe("managed worker settlement", () => {
  it("does not overwrite a managed actual amount with the reserved tier or live markup", async () => {
    mocks.mockManagedSettlement.mockResolvedValueOnce(true)
    await commitJobCredits("managed-usage", "job-1", 1000, 1000, true)
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalled()
  })
  it("honours managed failure policy before the generic post-processing exception", async () => {
    mocks.mockManagedSettlement.mockResolvedValueOnce(true)
    await refundJobCredits("managed-usage", "job-1", { postProcessing: true })
    expect(mocks.mockManagedSettlement).toHaveBeenCalledExactlyOnceWith("managed-usage")
    expect(mocks.mockRefundCredits).not.toHaveBeenCalled()
  })
  it("leaves an uncertain managed decision for recovery without falling through", async () => {
    mocks.mockManagedSettlement.mockRejectedValueOnce(new Error("managed settlement unavailable"))
    await commitJobCredits("managed-usage", "job-1")
    expect(mocks.mockCommitCredits).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalled()
  })
})
