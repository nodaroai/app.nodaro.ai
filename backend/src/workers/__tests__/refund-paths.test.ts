/**
 * L2#2 — Credit refund path tests.
 *
 * Two refund pathways with subtle correctness rules. Bugs here cost real
 * money — either the user is overcharged (refund didn't fire) or
 * undercharged (we refunded when we shouldn't have).
 *
 *   1. `refundJobCredits` — fires on job failure. SKIPS the refund when
 *      the error is a post-processing failure (provider already charged
 *      us, so we keep the user's credits to cover that cost). NOTE: since
 *      the self-heal branch (video-worker.ts), a reconcile-recoverable row
 *      never reaches this call on a post-processing failure — it is left
 *      `processing` for the cron; this skip path now covers sync kinds and
 *      rows without a provider_task_id.
 *
 *   2. `refundLoopTrimAddon` — fires when an add-on the hold was sized for
 *      was not delivered but the underlying generation succeeded: a
 *      smart-loop-cut that failed, a voiced run's clip without its voice.
 *      Refunds ONLY the addon (not the base i2v cost), and all of it: what it
 *      added to the marked-up hold.
 *
 * Both functions are non-fatal: a refund failure must NOT propagate up
 * and fail the worker job — better to have a credit accounting hiccup
 * than a stuck job.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"

// vi.hoisted: mocks need to live before imports
const { hasCreditsState, supabaseMock, refundCreditsSpy, commitCreditsSpy, markup } = vi.hoisted(() => ({
  hasCreditsState: { enabled: true },
  /** The markup in force: the global percent, and any service's own (none unless a test sets one). */
  markup: { settings: { cost_markup_percent: 0, service_margin_percent: {} as Record<string, number> } },
  supabaseMock: { from: vi.fn() },
  refundCreditsSpy: vi.fn(),
  commitCreditsSpy: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: supabaseMock }))
vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))
vi.mock("@/lib/config.js", async () => {
  const actual = await vi.importActual<typeof import("@/lib/config.js")>("@/lib/config.js")
  return {
    ...actual,
    hasCredits: () => hasCreditsState.enabled,
  }
})
vi.mock("@/lib/app-settings.js", async () => ({
  ...(await vi.importActual<typeof import("@/lib/app-settings.js")>("@/lib/app-settings.js")),
  getAppSettings: async () => markup.settings,
}))
// CreditsService is dynamic-imported by both refund functions
vi.mock("../../ee/services/credits.js", () => ({
  CreditsService: { trySettleManagedCredits: vi.fn(async () => false), trySettleManagedCreditsOrReadLog: vi.fn(async () => ({ managed: false, log: null })),
    refundCredits: refundCreditsSpy,
    commitCredits: commitCreditsSpy,
  },
}))

import { refundJobCredits, refundLoopTrimAddon, refundSurroundRefineAddon, isFinalJobAttempt, LLM_PRODUCT_JOB_TYPES } from "../shared.js"
import { PostProcessingError, isPostProcessingError, runPostProcessing } from "../../lib/post-processing-error.js"
import { applyServiceMarkup } from "../../ee/billing/service-margin.js"
import { LlmContentRefusalError } from "../../lib/llm-errors.js"

// Minimal BullMQ Job shape for isFinalJobAttempt.
function fakeJob(attemptsMade: number, attempts?: number) {
  return { attemptsMade, opts: { attempts } } as unknown as Parameters<typeof isFinalJobAttempt>[0]
}

beforeEach(() => {
  hasCreditsState.enabled = true
  markup.settings = { cost_markup_percent: 0, service_margin_percent: {} }
  supabaseMock.from.mockReset()
  refundCreditsSpy.mockReset()
  commitCreditsSpy.mockReset()
})

// ---------------------------------------------------------------------------
// refundJobCredits — full job refund on failure
// ---------------------------------------------------------------------------

describe("refundJobCredits", () => {
  it("no-ops when hasCredits() is false (self-hosted edition)", async () => {
    hasCreditsState.enabled = false
    await refundJobCredits("usage-1", "job-1", new Error("any error"))
    expect(refundCreditsSpy).not.toHaveBeenCalled()
  })

  it("no-ops when usageLogId is null (no reservation existed)", async () => {
    await refundJobCredits(null, "job-1", new Error("any error"))
    expect(refundCreditsSpy).not.toHaveBeenCalled()
  })

  it("no-ops when usageLogId is undefined", async () => {
    await refundJobCredits(undefined, "job-1", new Error("any error"))
    expect(refundCreditsSpy).not.toHaveBeenCalled()
  })

  it("calls CreditsService.refundCredits for a generic (plain Error) failure", async () => {
    refundCreditsSpy.mockResolvedValueOnce(undefined)
    await refundJobCredits("usage-1", "job-1", new Error("Some generic provider error"))
    expect(refundCreditsSpy).toHaveBeenCalledTimes(1)
    expect(refundCreditsSpy).toHaveBeenCalledWith("usage-1")
  })

  // ── SAFE DIRECTION: every PRE-provider failure must REFUND. These are the
  // ACTUAL strings thrown by real code paths BEFORE/at the provider call. The
  // old substring guard wrongly skipped some of these ("Failed to download
  // image" is thrown by KIE input download — pre-provider) which would CHARGE
  // a user for a job the provider never did. With the typed-signal guard, a
  // plain Error always refunds regardless of message.
  it.each([
    // input download (kie/image.ts:61 — downloads the INPUT image before the call)
    "Failed to download image: 404",
    // input download (kie/video.ts — input image before i2v)
    "Failed to download image: HTTP 500",
    // createTask / provider rejection
    "KIE createTask failed: invalid params",
    // content moderation / NSFW
    "Content flagged as NSFW by provider",
    // validation
    "edit-image requires imageUrl",
    // timeout before result
    "Provider timed out after 600000ms",
    // generic unreachable
    "provider unreachable",
    // even a message that looks like an upload error but is a PLAIN error
    // (e.g. uploading the INPUT cover-src for suno-cover, pre-provider) refunds
    "Failed to download: https://example.com/input.mp4 (403)",
  ])('REFUNDS for pre-provider plain Error: "%s"', async (errorMessage) => {
    refundCreditsSpy.mockResolvedValueOnce(undefined)
    await refundJobCredits("usage-1", "job-1", new Error(errorMessage))
    expect(refundCreditsSpy).toHaveBeenCalledTimes(1)
    expect(refundCreditsSpy).toHaveBeenCalledWith("usage-1")
  })

  // ── REVENUE: a PostProcessingError means the provider already delivered (we
  // were billed), so SKIP the refund. The message is irrelevant — the TYPE is
  // the signal. These wrap the REAL post-provider thrown strings.
  it.each([
    new PostProcessingError("ffmpeg failed: Conversion failed!"), // watermark/transcode/strip/loop-cut
    new PostProcessingError("FFmpeg merge failed"),               // mergeVideoAudio
    new PostProcessingError("Failed to download: https://r2/result.mp4 (500)"), // result re-download
    new PostProcessingError("Access Denied"),                     // raw AWS SDK R2 upload error
    new PostProcessingError("socket hang up"),                    // raw AWS SDK R2 upload error
  ])("SKIPS refund for PostProcessingError: %s", async (err) => {
    await refundJobCredits("usage-1", "job-1", err)
    expect(refundCreditsSpy).not.toHaveBeenCalled()
  })

  it("SKIPS refund when the error carries the postProcessing marker but lost its prototype", async () => {
    // Simulate a re-thrown/wrapped error that kept own-props but not its class.
    const wrapped = Object.assign(new Error("ffmpeg failed: x"), { postProcessing: true })
    await refundJobCredits("usage-1", "job-1", wrapped)
    expect(refundCreditsSpy).not.toHaveBeenCalled()
  })

  it("swallows errors from CreditsService — refund failure must not throw", async () => {
    refundCreditsSpy.mockRejectedValueOnce(new Error("supabase down"))
    await expect(
      refundJobCredits("usage-1", "job-1", new Error("provider unreachable")),
    ).resolves.not.toThrow()
  })

  it("REFUNDS when passed undefined (no signal → safe default)", async () => {
    refundCreditsSpy.mockResolvedValueOnce(undefined)
    await refundJobCredits("usage-1", "job-1", undefined)
    expect(refundCreditsSpy).toHaveBeenCalledTimes(1)
  })

  // Backward-compat: legacy string call sites (render-worker "cancelled",
  // node-executor cancel reason) pass a string — must still REFUND (these are
  // all pre-delivery / cancellation paths).
  it.each(["cancelled", "node timed out", "execution aborted"])(
    'REFUNDS for legacy string reason: "%s"',
    async (reason) => {
      refundCreditsSpy.mockResolvedValueOnce(undefined)
      await refundJobCredits("usage-1", "job-1", reason)
      expect(refundCreditsSpy).toHaveBeenCalledTimes(1)
    },
  )
})

// ---------------------------------------------------------------------------
// PostProcessingError signal — unit coverage for the classifier + wrapper.
// ---------------------------------------------------------------------------

describe("isPostProcessingError", () => {
  it("true for a PostProcessingError instance", () => {
    expect(isPostProcessingError(new PostProcessingError("x"))).toBe(true)
  })
  it("true for an error carrying postProcessing=true (prototype lost)", () => {
    expect(isPostProcessingError(Object.assign(new Error("x"), { postProcessing: true }))).toBe(true)
  })
  it("false for a plain Error (pre-provider → refund)", () => {
    expect(isPostProcessingError(new Error("Failed to download image: 404"))).toBe(false)
  })
  it("false for a string", () => {
    expect(isPostProcessingError("ffmpeg failed: x")).toBe(false)
  })
  it("false for undefined/null", () => {
    expect(isPostProcessingError(undefined)).toBe(false)
    expect(isPostProcessingError(null)).toBe(false)
  })
})

describe("runPostProcessing", () => {
  it("passes through the resolved value on success", async () => {
    await expect(runPostProcessing(async () => "ok")).resolves.toBe("ok")
  })

  it("re-tags a plain Error (real ffmpeg string) as PostProcessingError, preserving message + cause", async () => {
    const original = new Error("ffmpeg failed: Conversion failed!")
    const caught = await runPostProcessing(async () => {
      throw original
    }).catch((e) => e)
    expect(caught).toBeInstanceOf(PostProcessingError)
    expect(isPostProcessingError(caught)).toBe(true)
    expect((caught as Error).message).toBe("ffmpeg failed: Conversion failed!")
    expect((caught as Error & { cause?: unknown }).cause).toBe(original)
  })

  it("re-tags a raw AWS SDK-style error string", async () => {
    const caught = await runPostProcessing(async () => {
      throw new Error("Access Denied")
    }).catch((e) => e)
    expect(isPostProcessingError(caught)).toBe(true)
  })

  it("does NOT double-wrap an already-PostProcessingError", async () => {
    const inner = new PostProcessingError("FFmpeg merge failed")
    const caught = await runPostProcessing(async () => {
      throw inner
    }).catch((e) => e)
    expect(caught).toBe(inner) // same instance, no nesting
  })
})

// ---------------------------------------------------------------------------
// refundLoopTrimAddon — partial refund when smart-loop-cut fails
// ---------------------------------------------------------------------------

/**
 * Build a usage_logs row for the supabase mock to return on .single().
 */
function mockUsageLog(reservedCredits: number, metadata: Record<string, unknown> = {}, action?: string) {
  // Build the chained `.from().select().eq().single()` mock for the read.
  const singleMock = vi.fn().mockResolvedValue({
    data: { credits_used: reservedCredits, metadata, ...(action !== undefined && { action }) },
    error: null,
  })
  const eqMock = vi.fn().mockReturnValue({ single: singleMock })
  const selectMock = vi.fn().mockReturnValue({ eq: eqMock })
  // Build the chained `.from().update().eq()` mock for the writes.
  const updateEqMock = vi.fn().mockResolvedValue({ data: null, error: null })
  const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock })
  // The .from(table) returns different chains per table — easier to just
  // return both methods on every call.
  supabaseMock.from.mockImplementation(() => ({
    select: selectMock,
    update: updateMock,
  }))
}

describe("refundSurroundRefineAddon", () => {
  it("no-ops when hasCredits() is false", async () => {
    hasCreditsState.enabled = false
    await refundSurroundRefineAddon("job-1", "usage-1", 3)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("no-ops when addonCredits is 0 (nothing to refund)", async () => {
    await refundSurroundRefineAddon("job-1", "usage-1", 0)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("commits actual = reserved - addonCredits (6 - 1 = 5) and stamps surround_refine_refunded", async () => {
    mockUsageLog(6, { keep: "me" })
    await refundSurroundRefineAddon("job-1", "usage-1", 1)
    expect(commitCreditsSpy).toHaveBeenCalledWith("usage-1", 5)
    const updateCalls = supabaseMock.from.mock.results
      .map((r) => r.value)
      .flatMap((tableObj) => (tableObj.update as ReturnType<typeof vi.fn>).mock.calls)
    const usageLogUpdate = updateCalls.find(
      (call) => (call[0] as Record<string, unknown>).metadata !== undefined,
    )
    expect(usageLogUpdate, "expected an update with a metadata field").toBeDefined()
    const metadata = (usageLogUpdate![0] as Record<string, unknown>).metadata as Record<string, unknown>
    expect(metadata.surround_refine_refunded).toBe(true)
    expect(metadata.keep, "existing metadata preserved").toBe("me")
  })
})

describe("refundLoopTrimAddon", () => {
  it("no-ops when hasCredits() is false", async () => {
    hasCreditsState.enabled = false
    await refundLoopTrimAddon("job-1", "usage-1", 5)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("no-ops when usageLogId is null", async () => {
    await refundLoopTrimAddon("job-1", null, 5)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("no-ops when addonCredits is 0 (nothing to refund)", async () => {
    await refundLoopTrimAddon("job-1", "usage-1", 0)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("no-ops when addonCredits is negative (defensive)", async () => {
    await refundLoopTrimAddon("job-1", "usage-1", -3)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("commits actual = reserved - addonCredits (e.g., 25 - 5 = 20)", async () => {
    mockUsageLog(25)
    await refundLoopTrimAddon("job-1", "usage-1", 5)
    expect(commitCreditsSpy).toHaveBeenCalledTimes(1)
    expect(commitCreditsSpy).toHaveBeenCalledWith("usage-1", 20)
  })

  it("clamps actual to >= 0 when addonCredits exceeds reserved", async () => {
    mockUsageLog(2)
    await refundLoopTrimAddon("job-1", "usage-1", 5) // 2 - 5 = -3 → clamp to 0
    expect(commitCreditsSpy).toHaveBeenCalledWith("usage-1", 0)
  })

  it("stamps usage_logs.metadata.loop_trim_refunded = true", async () => {
    mockUsageLog(25, { existing_field: "preserved" })
    await refundLoopTrimAddon("job-1", "usage-1", 5)
    // The .update() mock was called with the merged metadata object.
    const updateCalls = supabaseMock.from.mock.results
      .map((r) => r.value)
      .flatMap((tableObj) => (tableObj.update as ReturnType<typeof vi.fn>).mock.calls)
    const usageLogUpdate = updateCalls.find(
      (call) => (call[0] as Record<string, unknown>).metadata !== undefined,
    )
    expect(usageLogUpdate, "expected an update with a metadata field").toBeDefined()
    const metadata = (usageLogUpdate![0] as Record<string, unknown>).metadata as Record<string, unknown>
    expect(metadata.loop_trim_refunded).toBe(true)
    expect(metadata.existing_field, "existing metadata fields preserved").toBe("preserved")
  })

  it("when usage_log read fails, returns silently (logs error, no commit)", async () => {
    // Read returns no data + error
    const singleMock = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "PGRST116", message: "not found" },
    })
    const eqMock = vi.fn().mockReturnValue({ single: singleMock })
    const selectMock = vi.fn().mockReturnValue({ eq: eqMock })
    supabaseMock.from.mockReturnValue({ select: selectMock, update: vi.fn() })
    await expect(refundLoopTrimAddon("job-1", "usage-1", 5)).resolves.not.toThrow()
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("swallows errors from CreditsService.commitCredits — non-fatal", async () => {
    mockUsageLog(25)
    commitCreditsSpy.mockRejectedValueOnce(new Error("commit failed"))
    await expect(refundLoopTrimAddon("job-1", "usage-1", 5)).resolves.not.toThrow()
  })
})

/** The metadata the last refund wrote on the usage log. */
function stampedMetadata(): Record<string, unknown> {
  const calls = supabaseMock.from.mock.results
    .flatMap((r) => ((r.value as { update: ReturnType<typeof vi.fn> }).update.mock.calls as Array<[Record<string, unknown>]>))
  return calls.find(([patch]) => patch.metadata !== undefined)![0].metadata as Record<string, unknown>
}

/**
 * A hold is marked up ONCE, over the clip and its add-ons together
 * (credit-guard). So the clip delivered without an add-on is charged what it
 * would have been held at alone, to the credit.
 */
describe("refundLoopTrimAddon — what comes off is what the add-on added to the hold", () => {
  const heldAt = (base: number, action = "kling:5s") => applyServiceMarkup(base, markup.settings, action)

  it.each([
    // [clip, add-on, markup %, held, charged] — base credits, then what the user's balance sees.
    [200, 30, 10, 253, 220],
    [205, 25, 10, 253, 226], // the clip alone rounds up: 27 come off for an add-on of 25
    [160, 40, 10, 220, 176],
    [200, 30, 0, 230, 200],
    [7, 3, 25, 13, 9],
  ])("a clip of %i with an add-on of %i, marked up %i %%: held %i, charged %i", async (clip, addon, percent, held, charged) => {
    markup.settings = { cost_markup_percent: percent, service_margin_percent: {} }
    expect([heldAt(clip + addon), heldAt(clip)]).toEqual([held, charged])
    mockUsageLog(held, {}, "kling:5s")
    await refundLoopTrimAddon("job-1", "usage-1", addon)
    expect(commitCreditsSpy.mock.calls).toEqual([["usage-1", charged]])
  })

  it("reads the markup of the run's own price id, a service's own margin included", async () => {
    markup.settings = { cost_markup_percent: 10, service_margin_percent: { kling: 30 } }
    mockUsageLog(heldAt(200), {}, "kling:5s") // 260
    await refundLoopTrimAddon("job-1", "usage-1", 40)
    expect(commitCreditsSpy).toHaveBeenLastCalledWith("usage-1", 208)
    mockUsageLog(heldAt(200, "minimax-h3:6s"), {}, "minimax-h3:6s") // 220, on the global markup
    await refundLoopTrimAddon("job-1", "usage-1", 40)
    expect(commitCreditsSpy).toHaveBeenLastCalledWith("usage-1", 176)
  })

  it("never takes more than the hold, and a covered step's hold of 0 stays 0", async () => {
    markup.settings = { cost_markup_percent: 10, service_margin_percent: {} }
    mockUsageLog(33, {}, "kling:5s")
    await refundLoopTrimAddon("job-1", "usage-1", 40)
    mockUsageLog(0, {}, "kling:5s")
    await refundLoopTrimAddon("job-1", "usage-1", 40)
    expect(commitCreditsSpy.mock.calls).toEqual([["usage-1", 0], ["usage-1", 0]])
  })
})

describe("refundLoopTrimAddon — the voice of a voiced run", () => {
  beforeEach(() => {
    markup.settings = { cost_markup_percent: 10, service_margin_percent: {} }
  })

  it("comes off the same way, and is recorded under a name of its own, never as a loop trim", async () => {
    mockUsageLog(220, { from_sub: 220 }, "kling:5s")
    await refundLoopTrimAddon("job-1", "usage-1", 0, 40)
    expect(commitCreditsSpy.mock.calls).toEqual([["usage-1", 176]])
    expect(stampedMetadata()).toEqual({ from_sub: 220, voiced_audio_refunded: true })
  })

  it("with a loop trim that failed too, both come off in ONE commit and both are recorded", async () => {
    mockUsageLog(253, {}, "kling:5s") // 160 + 40 + 30
    await refundLoopTrimAddon("job-1", "usage-1", 30, 40)
    expect(commitCreditsSpy.mock.calls).toEqual([["usage-1", 176]])
    expect(stampedMetadata()).toEqual({ loop_trim_refunded: true, voiced_audio_refunded: true })
  })

  it("a loop trim alone is recorded as before", async () => {
    mockUsageLog(253, {}, "kling:5s")
    await refundLoopTrimAddon("job-1", "usage-1", 30)
    expect(stampedMetadata()).toEqual({ loop_trim_refunded: true })
  })

  it("nothing to take off: no commit", async () => {
    await refundLoopTrimAddon("job-1", "usage-1", 0, 0)
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// isFinalJobAttempt — gate that prevents refunding (and thus free generations)
// on a non-final BullMQ attempt. Must be the exact inverse of BullMQ's
// shouldRetryJob: retry iff attemptsMade + 1 < opts.attempts.
// ---------------------------------------------------------------------------

describe("isFinalJobAttempt", () => {
  it("video queue (attempts:3): only the 3rd processing (attemptsMade=2) is final", () => {
    // attemptsMade is 0 during the first processing in BullMQ v5.
    expect(isFinalJobAttempt(fakeJob(0, 3))).toBe(false) // 1st run → will retry
    expect(isFinalJobAttempt(fakeJob(1, 3))).toBe(false) // 2nd run → will retry
    expect(isFinalJobAttempt(fakeJob(2, 3))).toBe(true)  // 3rd run → terminal
  })

  it("render queue (attempts:4): only the 4th processing (attemptsMade=3) is final", () => {
    expect(isFinalJobAttempt(fakeJob(0, 4))).toBe(false)
    expect(isFinalJobAttempt(fakeJob(1, 4))).toBe(false)
    expect(isFinalJobAttempt(fakeJob(2, 4))).toBe(false)
    expect(isFinalJobAttempt(fakeJob(3, 4))).toBe(true)
  })

  it("treats missing opts.attempts as 1 (single attempt → always final)", () => {
    expect(isFinalJobAttempt(fakeJob(0, undefined))).toBe(true)
  })

  it("attempts:1 → the only attempt is final", () => {
    expect(isFinalJobAttempt(fakeJob(0, 1))).toBe(true)
  })
})

// A content refusal the provider billed is charged ONLY for a job whose product
// is the LLM call (decided 2026-10-16) — opted into by the caller
// (`chargeBilledRefusal`, from LLM_PRODUCT_JOB_TYPES), never inferred from
// the error: a media/plugin job whose Claude planning step refused carries the
// same billed refusal on its chain, and must refund.
describe("refundJobCredits — content refusals", () => {
  const billed = () => new Error("structured call failed", {
    cause: new LlmContentRefusalError("refused", { inputTokens: 12, outputTokens: 3, complete: true }),
  })
  beforeEach(() => {
    vi.clearAllMocks()
    hasCreditsState.enabled = true
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  it("an llm-structured job (an LLM-product type) with a billed refusal commits instead of refunding", async () => {
    expect(LLM_PRODUCT_JOB_TYPES.has("llm-structured")).toBe(true)
    await refundJobCredits("log-1", "job-1", billed(), { chargeBilledRefusal: LLM_PRODUCT_JOB_TYPES.has("llm-structured") })
    expect(commitCreditsSpy).toHaveBeenCalledWith("log-1")
    expect(refundCreditsSpy).not.toHaveBeenCalled()
  })

  it.each(["generate-video-pro", "generate-image", "recast-plan"])(
    "a %s job whose error chain carries a billed refusal is refunded",
    async (jobType) => {
      expect(LLM_PRODUCT_JOB_TYPES.has(jobType)).toBe(false)
      await refundJobCredits("log-1", "job-1", billed(), { chargeBilledRefusal: LLM_PRODUCT_JOB_TYPES.has(jobType) })
      expect(refundCreditsSpy).toHaveBeenCalledWith("log-1")
      expect(commitCreditsSpy).not.toHaveBeenCalled()
    },
  )

  it("without the opt-in (the default — plugin and node-executor callers), a billed refusal is refunded", async () => {
    await refundJobCredits("log-1", "job-1", billed())
    expect(refundCreditsSpy).toHaveBeenCalledWith("log-1")
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("a string reason is refunded, even opted in", async () => {
    await refundJobCredits("log-1", "job-1", "refused by the provider", { chargeBilledRefusal: true })
    expect(refundCreditsSpy).toHaveBeenCalledWith("log-1")
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })

  it("a refusal with no billed usage is refunded, even opted in", async () => {
    await refundJobCredits("log-1", "job-1", new LlmContentRefusalError("refused", { inputTokens: 0, outputTokens: 0, complete: false }), { chargeBilledRefusal: true })
    expect(refundCreditsSpy).toHaveBeenCalledWith("log-1")
    expect(commitCreditsSpy).not.toHaveBeenCalled()
  })
})
