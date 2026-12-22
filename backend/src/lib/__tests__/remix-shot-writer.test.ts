import type { FastifyRequest } from "fastify"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { withJobSubmissionContext } from "../job-submission-context.js"
import { LlmContentRefusalError } from "../llm-errors.js"
import type { LlmRequest } from "../llm-client.js"
import { LlmSpend } from "../llm-spend.js"
import { completeRemixShots } from "../remix-shot-writer.js"

const mocks = vi.hoisted(() => ({ read: vi.fn(), remixShots: vi.fn(), cancel: vi.fn() }))
vi.mock("../anthropic-image.js", () => ({ prefetchAsBase64: mocks.read }))
vi.mock("../job-cancellation.js", () => ({ throwIfJobCancelled: mocks.cancel }))
vi.mock("../private-plugins/services-registry.js", () => ({ getPluginServices: () => ({ alternateRoutes: { remixShots: mocks.remixShots } }) }))

const scope = {
  userId: "user", method: "POST", url: "/v1/llm-chat/generate", trustedPluginCaller: true,
  parentJobId: "11111111-2222-4333-8444-555555555555",
  jobSubmission: { jobType: "llm-chat", metadata: { remixShots: true } },
}
const req = { method: scope.method, userId: scope.userId, url: scope.url, body: { remixShots: true } } as FastifyRequest
const request: LlmRequest = {
  modelId: "gpt-6.2-sol", system: "Label", maxTokens: 16384,
  messages: [{ role: "user", content: [{ type: "image", url: "one" }, { type: "image", url: "two" }, { type: "text", text: "Read" }] }],
}
const normal = vi.fn()
const run = (input = request) => completeRemixShots(req, input, normal)
vi.mock("../content-restriction-gate.js", () => ({ restrictedInputKey: async () => null }))
describe("Remix visual read", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.read.mockImplementation(async (url: string) => ({ type: "image_base64", data: url, mediaType: "image/jpeg" }))
    mocks.remixShots.mockResolvedValue({ text: "shots", providerCost: 0.002, usage: { inputTokens: 1000, outputTokens: 600 } })
  })
  it("settles one read with the actual provider usage and retains image order", async () => {
    const response = await withJobSubmissionContext(scope, () => run())
    const spend = new LlmSpend()
    spend.add(request.modelId, request, { response })
    expect(spend.record).toMatchObject({ costUsd: 0.002, calls: 1, lanes: ["alternate"] })
    expect(mocks.remixShots).toHaveBeenCalledExactlyOnceWith({
      model: request.modelId, system: "Label", text: "Read", maxTokens: 16384,
      images: ["data:image/jpeg;base64,one", "data:image/jpeg;base64,two"],
    })
    expect(normal).not.toHaveBeenCalled()
  })
  it("ignores public fields and unrelated workers", async () => {
    await run()
    for (const change of [{ userId: "other" }, { trustedPluginCaller: false }, { jobSubmission: undefined }, { parentJobId: undefined }]) {
      await withJobSubmissionContext({ ...scope, ...change }, () => run())
    }
    expect(normal).toHaveBeenCalledTimes(5)
    expect(mocks.read).not.toHaveBeenCalled()
  })
  it("does not send a second paid request on failure or refusal", async () => {
    mocks.remixShots.mockResolvedValueOnce(null).mockResolvedValueOnce("blocked")
    await expect(withJobSubmissionContext(scope, () => run())).rejects.toThrow("shot list")
    await expect(withJobSubmissionContext(scope, () => run())).rejects.toBeInstanceOf(LlmContentRefusalError)
    await expect(withJobSubmissionContext(scope, () => run({ ...request, messages: [] }))).rejects.toThrow("shot list")
    expect(normal).not.toHaveBeenCalled()
    expect(mocks.remixShots).toHaveBeenCalledTimes(2)
  })
})
