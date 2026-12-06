/**
 * The page's refund fact is the refund code's (decided on 6 December 2026, in
 * code, in this file): a generation the model fails is refunded by
 * `refundJobCredits` (workers/shared.ts), and the page states it while that
 * holds. A change that stops the refund, or makes the page state it without
 * one, fails here. The exceptions the type names hold too: a run whose result
 * was delivered and that failed only after is charged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ refund: vi.fn(), commit: vi.fn() }))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/config.js", async () => ({ ...(await vi.importActual<typeof import("@/lib/config.js")>("@/lib/config.js")), hasCredits: () => true }))
vi.mock("@/ee/services/credits.js", () => ({
  CreditsService: {
    trySettleManagedCredits: vi.fn(async () => false),
    trySettleManagedCreditsOrReadLog: vi.fn(async () => ({ managed: false, log: null })),
    refundCredits: h.refund,
    commitCredits: h.commit,
  },
}))

const { refundJobCredits } = await import("@/workers/shared.js")
const { PostProcessingError } = await import("@/lib/post-processing-error.js")
const { FAILED_RESULT_REFUNDED, pricingPageFacts } = await import("../facts.js")

beforeEach(() => {
  h.refund.mockReset()
  h.commit.mockReset()
})

describe("the page's refund fact", () => {
  it("is stated because a generation the model fails is refunded", async () => {
    await refundJobCredits("usage-1", "job-1", new Error("The model could not make the video"))
    expect(h.refund).toHaveBeenCalledWith("usage-1")
    expect(FAILED_RESULT_REFUNDED).toBe(true)
    expect(pricingPageFacts().failedResultRefunded).toBe(true)
  })

  it("has the scope the type states: a result delivered and failed only after is charged", async () => {
    await refundJobCredits("usage-1", "job-1", new PostProcessingError("storing the delivered video failed", { cause: new Error("boom") }))
    expect(h.refund).not.toHaveBeenCalled()
  })
})
