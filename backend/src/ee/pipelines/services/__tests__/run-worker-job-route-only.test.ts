/**
 * A pipeline stage's job holds straight on the credits service, and no route
 * admission sees that hold. A model served only by a route runs only where
 * its route admission placed the run (lib/route-only-gate.ts), so such a
 * job is refused before any row exists or anything is held, as a step the
 * model is not run on. Every other model reaches the insert as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

await vi.hoisted(async () => (await import("../../../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

const insertInternalJobMock = vi.fn(async () => ({ data: null, error: { message: "connection reset" } }) as {
  data: { id: string } | null
  error: { message: string } | null
})
vi.mock("../../../../lib/insert-job.js", () => ({
  insertInternalJob: (...args: unknown[]) => insertInternalJobMock(...(args as [])),
}))
vi.mock("../../pipeline-payer.js", () => ({
  getPipelineBillingContext: vi.fn(async () => ({ payer: "user", userId: "u1" })),
}))
const reserveCreditsMock = vi.fn()
vi.mock("../../../billing/credits.js", () => ({
  CreditsService: {
    checkCredits: vi.fn(async () => ({ allowed: true })),
    reserveCredits: (...a: unknown[]) => reserveCreditsMock(...a),
  },
}))
// Served here: the deployment's judgment does not withhold the model, so the gate is what is tested.
vi.mock("../../../../lib/surface-deny.js", () => ({ isModelDenied: () => false, deniedModelRejectionMessage: () => "denied" }))
vi.mock("../../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() } }))

import { runPipelineWorkerJob } from "../_run-worker-job.js"
import { ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } from "../../../../__tests__/helpers/route-only-fixture.js"
import { ROUTE_REFUSAL_MESSAGES, isRouteCannotTakeRequestError } from "../../../../lib/video-route-refusal.js"

const job = (provider: string, modelIdentifier: string) => ({
  supabase: { from: () => { throw new Error("no table access expected") } } as never,
  pipelineId: "p1",
  userId: "u1",
  inputData: { type: "image-to-video", provider, prompt: "a cat", imageUrl: "https://cdn.example.com/a.png" },
  queueName: "videoQueue",
  jobName: "image-to-video",
  buildPayload: (jobId: string) => ({ jobId }),
  modelIdentifier,
  assetType: "video" as const,
  pickOutputUrl: () => "https://r2/x.mp4",
  missingOutputError: "no video",
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe("runPipelineWorkerJob — a model served only by a route", () => {
  it("is refused before any row or hold, as a step it is not run on", async () => {
    const err = await runPipelineWorkerJob(job(ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID)).catch((e: unknown) => e)
    expect(isRouteCannotTakeRequestError(err)).toBe(true)
    expect((err as Error).message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
    expect(insertInternalJobMock).not.toHaveBeenCalled()
    expect(reserveCreditsMock).not.toHaveBeenCalled()
  })

  it("every other model reaches the insert as before", async () => {
    const err = await runPipelineWorkerJob(job("seedance-2-5", "seedance-2-5:8s:720p")).catch((e: unknown) => e)
    expect((err as Error).message).toMatch(/Failed to create image-to-video job/)
    expect(insertInternalJobMock).toHaveBeenCalledTimes(1)
  })
})
