import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The recovery of an image job a route holds (lib/reconcile/image-route.ts):
 * one read of the route's task through the plugin, never a re-start and never
 * the default provider; the result through `finalizeJobWithMedia`.
 */
const h = vi.hoisted(() => ({
  failed: [] as Array<{ jobId: string; fields: Record<string, unknown> }>,
  refunded: [] as string[],
  bumped: [] as Array<{ jobId: string; why: string }>,
  finalized: [] as Array<Record<string, unknown>>,
  writes: [] as Array<Record<string, unknown>>,
}))
vi.mock("../../supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["update", "eq", "select"]) chain[m] = (p?: unknown) => { if (m === "update") h.writes.push(p as Record<string, unknown>); return chain }
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: [{ id: "x" }], error: null })
  return { supabase: { from: () => chain } }
})
vi.mock("../../job-failure.js", () => ({
  markJobFailed: vi.fn(async (jobId: string, fields: Record<string, unknown>) => { h.failed.push({ jobId, fields }); return true }),
}))
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: vi.fn(async (jobId: string) => { h.refunded.push(jobId) }) }))
vi.mock("../bump-attempts.js", () => ({ bumpAttemptsOrExhaust: vi.fn(async (jobId: string, err: Error) => { h.bumped.push({ jobId, why: err.message }) }) }))
vi.mock("../../job-finalize.js", async (orig) => ({
  ...(await orig<typeof import("../../job-finalize.js")>()),
  finalizeJobWithMedia: vi.fn(async (input: Record<string, unknown>) => { h.finalized.push(input); return { ok: true } }),
}))

const { reconcileImageRouteJob, IMAGE_ROUTE_CLAIM_GRACE_MS } = await import("../image-route.js")
const { _setImageRoutePollWaitForTests, ROUTED_IMAGE_FAILURE_MESSAGE } = await import("../../image-route.js")
const { IMAGE_ROUTE_STAMP_KEY, imageRouteStamp } = await import("../../image-route-decision.js")
const { IMAGE_ROUTE_CLAIM_REF, imageRouteReference } = await import("../../image-route-request.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../private-plugins/services-registry.js")
type Poll = import("../../private-plugins/types.js").PluginAlternateImagePoll

const JOB = "66666666-6666-4666-8666-666666666666"
const polls: Poll[] = []
const pollImage = vi.fn(async (_r: string, _t: string): Promise<Poll> => polls.shift() ?? { state: "running" })
const startImage = vi.fn(async () => ({ taskRef: "never" }))

function input() {
  return {
    provider: "nano-banana-pro",
    prompt: "a cat",
    [IMAGE_ROUTE_STAMP_KEY]: imageRouteStamp(JOB, { routeId: "r-img", model: "nano-banana-pro", priceMode: "platform", priceId: "nano-banana-pro:2k", requestKey: "rk", quotedUsd: 0.05, baseCredits: 25, heldCredits: 28 }),
  }
}

const row = (over: Record<string, unknown> = {}) => ({
  id: JOB,
  provider_task_id: imageRouteReference("t-1"),
  reconcile_attempts: 0,
  job_type: "generate-image",
  input_data: input(),
  provider_call_started_at: new Date(Date.now() - 60 * 60_000).toISOString(),
  ...over,
})

beforeEach(() => {
  h.failed = []
  h.refunded = []
  h.bumped = []
  h.finalized = []
  h.writes = []
  polls.length = 0
  pollImage.mockClear()
  startImage.mockClear()
  _resetPluginServicesForTests()
  setPluginServices({
    alternateRoutes: {
      accepts: () => null, start: async () => ({ taskRef: "v" }), poll: async () => ({ state: "running" }), providerName: "routeco",
      startImage, pollImage: (r, t) => pollImage(r, t),
    },
  })
  _setImageRoutePollWaitForTests(1)
})
afterAll(() => _setImageRoutePollWaitForTests(null))

describe("reconcileImageRouteJob", () => {
  it("delivers a done task through finalize, with the route's cost, and never starts one", async () => {
    polls.push({ state: "done", resultUrl: "https://route.example/out.png", providerCostUsd: 0.04 })
    await reconcileImageRouteJob(row())
    expect(pollImage).toHaveBeenCalledWith("r-img", "t-1")
    expect(h.finalized).toEqual([{ jobId: JOB, jobType: "generate-image", result: { url: "https://route.example/out.png", cost: 0.04, providerUsed: "routeco" }, claimant: "cron" }])
    expect(startImage).not.toHaveBeenCalled()
    expect(h.failed).toEqual([])
  })

  it("fails and refunds a task the route ended, in the platform's own words", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    polls.push({ state: "expired", message: "gone" })
    await reconcileImageRouteJob(row())
    expect(h.failed[0]!.fields).toMatchObject({ error_message: ROUTED_IMAGE_FAILURE_MESSAGE, reconcile_last_error: "upstream_failed" })
    expect(h.refunded).toEqual([JOB])
    polls.push({ state: "failed", message: "flagged by the safety system", code: "content_refused" })
    await reconcileImageRouteJob(row())
    expect(h.failed[1]!.fields.error_detail).toMatch(/image model refused/)
    warn.mockRestore()
  })

  it("bumps a task still running (one read a tick), and reads it to its end inline", async () => {
    await reconcileImageRouteJob(row())
    expect(h.bumped).toEqual([{ jobId: JOB, why: "image route task still running" }])
    polls.push({ state: "running" }, { state: "running" }, { state: "done", resultUrl: "https://route.example/late.png" })
    await reconcileImageRouteJob(row(), { claimant: "worker", pollToEnd: true })
    expect(h.finalized[0]).toMatchObject({ claimant: "worker", result: { url: "https://route.example/late.png", cost: null } })
  })

  it("a claim whose reference was never saved is failed and refunded once past its grace, never before", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    await reconcileImageRouteJob(row({ provider_task_id: IMAGE_ROUTE_CLAIM_REF, provider_call_started_at: new Date().toISOString() }))
    expect(h.failed).toEqual([])
    await reconcileImageRouteJob(row({ provider_task_id: IMAGE_ROUTE_CLAIM_REF, provider_call_started_at: new Date(Date.now() - IMAGE_ROUTE_CLAIM_GRACE_MS - 1000).toISOString() }))
    expect(h.failed[0]!.fields).toMatchObject({ reconcile_last_error: "claimed_without_reference" })
    expect(h.refunded).toEqual([JOB])
    expect(pollImage).not.toHaveBeenCalled()
    err.mockRestore()
  })

  it("a decision another environment made is left to that environment's recovery", async () => {
    const own = input()
    await reconcileImageRouteJob(row({ input_data: { ...own, [IMAGE_ROUTE_STAMP_KEY]: { ...own[IMAGE_ROUTE_STAMP_KEY], env: "another-environment" } } }))
    expect(pollImage).not.toHaveBeenCalled()
    expect(h.bumped).toEqual([])
    expect(h.failed).toEqual([])
  })

  it("a process without the plugins leaves the row alone; one without the image side bumps it toward a refund", async () => {
    _resetPluginServicesForTests()
    await reconcileImageRouteJob(row())
    expect(h.bumped).toEqual([])
    setPluginServices({ alternateRoutes: { accepts: () => null, start: async () => ({ taskRef: "v" }), poll: async () => ({ state: "running" }) } })
    await reconcileImageRouteJob(row())
    expect(h.bumped).toEqual([{ jobId: JOB, why: "image route not served in this process" }])
  })
})
