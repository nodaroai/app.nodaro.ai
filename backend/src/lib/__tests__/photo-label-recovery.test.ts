import type { FastifyRequest } from "fastify"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { withJobSubmissionContext } from "../job-submission-context.js"
import { LlmAdvancedModeUnavailableError, LlmLaneError } from "../llm-errors.js"
import type { LlmRequest } from "../llm-client.js"
import { LlmSpend } from "../llm-spend.js"
import { completeWithLabelRecovery } from "../photo-label-recovery.js"

const mocks = vi.hoisted(() => ({ read: vi.fn(), photoLabels: vi.fn(), cancel: vi.fn() }))
vi.mock("../anthropic-image.js", () => ({ prefetchAsBase64: mocks.read }))
vi.mock("../job-cancellation.js", () => ({ throwIfJobCancelled: mocks.cancel }))
vi.mock("../private-plugins/services-registry.js", () => ({ getPluginServices: () => ({ alternateRoutes: { photoLabels: mocks.photoLabels } }) }))

const scope = {
  userId: "user", method: "POST", url: "/v1/llm-chat/generate", trustedPluginCaller: true,
  parentJobId: "11111111-2222-4333-8444-555555555555",
  jobSubmission: { jobType: "llm-chat", metadata: { photoLabels: true } },
}
const req = { method: scope.method, userId: scope.userId, url: scope.url, body: { photoLabels: true } } as FastifyRequest
const request: LlmRequest = {
  modelId: "gemini-3.8-flash", system: "Label", advancedMode: true, requireLane: "direct", maxTokens: 4096,
  messages: [{ role: "user", content: [{ type: "image", url: "one" }, { type: "image", url: "two" }, { type: "text", text: "Read" }] }],
}
const refused = new LlmAdvancedModeUnavailableError("no capacity")
const run = (error: Error = refused, input: LlmRequest = request) =>
  completeWithLabelRecovery(req, input, async () => { throw error })
describe("worker photo label recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.read.mockImplementation(async (url: string) => ({ type: "image_base64", data: url, mediaType: "image/jpeg" }))
    mocks.photoLabels.mockResolvedValue({ text: "labels", providerCost: 0.0012, usage: { inputTokens: 123, outputTokens: 140 } })
  })
  it("keeps a direct success", async () => {
    const direct = { text: "direct", model: request.modelId, lane: "direct-gemini" as const }
    expect(await withJobSubmissionContext(scope, () => completeWithLabelRecovery(req, request, async () => direct))).toBe(direct)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("recovers once with ordered photos and records one metered response on its actual lane", async () => {
    const response = await withJobSubmissionContext(scope, () => run())
    expect(mocks.photoLabels).toHaveBeenCalledTimes(1)
    expect(mocks.photoLabels).toHaveBeenCalledWith({
      model: request.modelId, system: "Label", text: "Read", maxTokens: 4096,
      images: ["data:image/jpeg;base64,one", "data:image/jpeg;base64,two"],
    })
    const spend = new LlmSpend()
    spend.add(request.modelId, request, { response })
    expect(spend.record).toMatchObject({ costUsd: 0.0012, calls: 1, lanes: ["alternate"] })
  })
  it("cannot be opted into by HTTP or an unrelated worker", async () => {
    await expect(run()).rejects.toBe(refused)
    for (const change of [{ userId: "another" }, { trustedPluginCaller: false }, { jobSubmission: undefined }, { parentJobId: undefined }]) {
      await expect(withJobSubmissionContext({ ...scope, ...change }, () => run())).rejects.toBe(refused)
    }
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("excludes other models, shot lists, unpinned requests and ordinary failures", async () => {
    await withJobSubmissionContext(scope, async () => {
      for (const change of [{ modelId: "other" }, { advancedMode: false }]) {
        await expect(run(refused, { ...request, ...change })).rejects.toBe(refused)
      }
      await expect(run(refused, { ...request, messages: [{ role: "user", content: [{ type: "video", url: "clip" }] }] })).rejects.toBe(refused)
      for (const e of [new Error("timeout"), new LlmLaneError("blocked", { lane: "direct", httpStatus: 400 })]) {
        await expect(run(e)).rejects.toBe(e)
      }
    })
    expect(mocks.photoLabels).not.toHaveBeenCalled()
  })
  it("never sends an unreadable URL and respects cancellation", async () => {
    mocks.read.mockResolvedValueOnce({ type: "image", url: "one" })
    await expect(withJobSubmissionContext(scope, () => run())).rejects.toBe(refused)
    mocks.cancel.mockRejectedValueOnce(new Error("cancelled"))
    await expect(withJobSubmissionContext(scope, () => run())).rejects.toThrow("cancelled")
    expect(mocks.photoLabels).not.toHaveBeenCalled()
  })
  it("retains the original refusal if the supplier cannot answer", async () => {
    mocks.photoLabels.mockResolvedValueOnce(null)
    await expect(withJobSubmissionContext(scope, () => run())).rejects.toBe(refused)
    expect(mocks.photoLabels).toHaveBeenCalledTimes(1)
  })
})
