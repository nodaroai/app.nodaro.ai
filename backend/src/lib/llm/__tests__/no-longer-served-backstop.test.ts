/**
 * The KIE lane's door (`assertKieServable`) refuses a model nothing serves any
 * more (GPT-6 Luna, retired by its provider — decided 2026-12-14) before any
 * request is built: a path that skipped the model door fails with the same
 * sentence and code, and never reaches the provider. GPT-5.4 and GPT-5.5 go
 * out as GPT-6.1 Sol, the model that answers them.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

const configMock = {
  KIE_API_KEY: "test-kie-key",
  ANTHROPIC_API_KEY: "",
  GEMINI_API_KEY: "",
  NODE_ENV: "test",
}
vi.mock("../../config.js", () => ({ config: configMock, hasCredits: () => false }))

const { llmComplete, llmStream } = await import("../../llm-client.js")
const { userFacingMessage } = await import("../../user-facing-error.js")
const { callKie, streamKie, streamKieMessages } = await import("../kie-lane.js")
const { getLlmModel } = await import("@nodaro/shared/llm-models")

const REFUSAL = "GPT-6 Luna was retired by its provider. Pick another model."
const baseReq = { system: "", messages: [{ role: "user" as const, content: "hi" }] }

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async () => {
    throw new Error("stop here")
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("GPT-6 Luna at the KIE lane's door", () => {
  it("llmComplete and llmStream fail with its sentence, and nothing is sent", async () => {
    for (const call of [
      () => llmComplete({ modelId: "gpt-6-luna", ...baseReq }),
      () => llmStream({ modelId: "gpt-6-luna", ...baseReq }, () => {}),
    ]) {
      const err = await call().then(() => undefined, (e: unknown) => e)
      expect((err as Error).message).toBe(REFUSAL)
      expect((err as { code?: unknown }).code).toBe("model_not_available")
      // What a person reads is the sentence itself.
      expect(userFacingMessage(err, "fallback")).toBe(REFUSAL)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a call pinned to a lane fails with the same sentence, not a lane error", async () => {
    for (const requireLane of ["direct", "kie"] as const) {
      for (const call of [
        () => llmComplete({ modelId: "gpt-6-luna", requireLane, ...baseReq }),
        () => llmStream({ modelId: "gpt-6-luna", requireLane, ...baseReq }, () => {}),
      ]) {
        const err = await call().then(() => undefined, (e: unknown) => e)
        expect((err as Error).message).toBe(REFUSAL)
        expect((err as { code?: unknown }).code).toBe("model_not_available")
      }
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("each KIE entry point refuses it before building a request", async () => {
    const model = getLlmModel("gpt-6-luna")!
    const req = { modelId: model.id, ...baseReq }
    expect(() => callKie(model, req)).toThrow(REFUSAL)
    expect(() => streamKie(model, req, () => {})).toThrow(REFUSAL)
    expect(() => streamKieMessages(model, req, () => {})).toThrow(REFUSAL)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("GPT-5.4 and GPT-5.5 on the KIE lane", () => {
  it.each(["gpt-5.4", "gpt-5.5"])("%s is sent to GPT-6.1 Sol's endpoint under GPT-6.1 Sol's id", async (id) => {
    await llmComplete({ modelId: id, ...baseReq }).catch(() => undefined)
    expect(fetchMock).toHaveBeenCalled()
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }]
    expect(url).toMatch(/\/codex\/v1\/responses$/)
    expect(JSON.parse(init.body).model).toBe("gpt-6-1-sol")
  })
})
