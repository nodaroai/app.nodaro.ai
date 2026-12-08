import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The reconcile's give-up of a task that never finished
 * (`bumpAttemptsOrExhaust(..., { taskUnfinished: true })`) is a report point
 * of lib/platform-run-watch.ts: after the failure write that flipped the row
 * and its refund, as the provider's "timeout". Any other give-up never is.
 */
const h = vi.hoisted(() => ({
  attempts: 0,
  flipped: true,
  order: [] as string[],
  report: vi.fn(async (_args: Record<string, unknown>) => {}),
}))

vi.mock("../../supabase.js", () => {
  const chain = (table: string): Record<string, unknown> => {
    const c: Record<string, unknown> = {
      select: () => c,
      update: () => c,
      insert: async () => ({ data: null, error: null }),
      eq: () => c,
      in: () => c,
      order: () => c,
      limit: () => c,
      single: async () => ({ data: table === "jobs" ? { reconcile_attempts: h.attempts, user_id: "u" } : null, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (v: unknown) => void) => {
        h.order.push("write")
        resolve({ data: h.flipped ? [{ id: "j-1" }] : [], error: null })
      },
    }
    return c
  }
  return { supabase: { from: chain } }
})
vi.mock("../../credits-job-lifecycle.js", () => ({
  refundReservedCreditsForJob: vi.fn(async () => { h.order.push("refund"); return 1 }),
}))
vi.mock("../../platform-run-watch.js", () => ({
  reportPlatformRunFailure: async (args: Record<string, unknown>) => { h.order.push("report"); await h.report(args) },
}))

const { bumpAttemptsOrExhaust } = await import("../bump-attempts.js")
const { MAX_ATTEMPTS } = await import("../types.js")

/** What a poll throws for a task still running (the provider client's "timed out", class "in-provider"). */
function stillRunning(): Error {
  return Object.assign(new Error("Generation timed out. Please try again."), { failureClass: "in-provider" })
}

beforeEach(() => {
  h.attempts = MAX_ATTEMPTS - 1
  h.flipped = true
  h.order = []
  h.report.mockClear()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("the give-up of an unfinished task", () => {
  it("reports the provider's timeout, after the failure write and its refund", async () => {
    await bumpAttemptsOrExhaust("j-1", stillRunning(), { taskUnfinished: true })
    expect(h.report).toHaveBeenCalledWith({ jobId: "j-1", failureClass: "provider", stage: "timeout" })
    expect(h.order.indexOf("report")).toBeGreaterThan(h.order.indexOf("refund"))
  })

  it("never reports a bump that did not give up, a give-up that lost the race, or one the caller did not mark", async () => {
    h.attempts = 3
    await bumpAttemptsOrExhaust("j-1", stillRunning(), { taskUnfinished: true })
    h.attempts = MAX_ATTEMPTS - 1
    h.flipped = false
    await bumpAttemptsOrExhaust("j-1", stillRunning(), { taskUnfinished: true })
    h.flipped = true
    await bumpAttemptsOrExhaust("j-1", stillRunning())
    expect(h.report).not.toHaveBeenCalled()
  })

  it("never reports a give-up whose last error is not a task still running (ours, unknown, or the provider's)", async () => {
    await bumpAttemptsOrExhaust("j-1", new Error("unknown KIE provider_kind: kie-x"), { taskUnfinished: true })
    await bumpAttemptsOrExhaust("j-1", new Error("KIE success but no result URL"), { taskUnfinished: true })
    await bumpAttemptsOrExhaust("j-1", Object.assign(new Error("poll read failed"), { failureClass: "provider" }), { taskUnfinished: true })
    expect(h.report).not.toHaveBeenCalled()
  })

  it("never reports a deterministic give-up of ours, nor one whose last error is not the provider's", async () => {
    h.attempts = 0
    await bumpAttemptsOrExhaust("j-1", new Error("upload-size-exceeded: 99MB"), { taskUnfinished: true })
    h.attempts = MAX_ATTEMPTS - 1
    await bumpAttemptsOrExhaust("j-1", Object.assign(new Error("blocked"), { contentPolicy: true }), { taskUnfinished: true })
    expect(h.report).not.toHaveBeenCalled()
  })
})
