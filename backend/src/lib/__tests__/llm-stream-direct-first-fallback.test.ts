/**
 * A direct-first Claude stream (an effort-bearing call: KIE does not take
 * Claude's effort, so the vendor's own lane serves it) falls back to KIE on
 * any direct failure before the first token, as the one-shot call always
 * did — an overload, a server error or a timeout included, not only a
 * platform-account refusal. Never after a token reached the caller, and never
 * once the caller's signal fired: its stop, or its deadline running out.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import Anthropic from "@anthropic-ai/sdk"

vi.mock("../config.js", () => ({
  config: { KIE_API_KEY: "test-kie-key", ANTHROPIC_API_KEY: "test-anthropic-key", GEMINI_API_KEY: "test-gemini-key", NODE_ENV: "test" },
  hasCredits: () => true,
}))
const createSpy = vi.fn()
const streamSpy = vi.fn()
vi.mock("../anthropic.js", () => ({
  getAnthropicClient: () => ({ messages: { create: createSpy, stream: streamSpy } }),
}))

import { __resetPlatformExhaustionAlerts } from "../llm-platform-exhaustion.js"

const EFFORT_CALL = { modelId: "claude-sonnet-4.6", system: "", messages: [{ role: "user" as const, content: "hi" }], reasoningEffort: "high" as const }

const apiError = (status: number, type: string) =>
  Anthropic.APIError.generate(status, { type: "error", error: { type, message: `${type} (${status})` } }, undefined, new Headers())

function sse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      for (const c of chunks) controller.enqueue(encoder.encode(c))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}
const kieTextStream = (text: string) => sse([
  `data: {"type":"content_block_delta","delta":{"text":${JSON.stringify(text)}}}\n`,
  'data: {"type":"message_delta","usage":{"input_tokens":1,"output_tokens":1}}\n',
])

/**
 * The direct lane's stream: sends `tokens` as text events, then fails with
 * `failure` — or, with no failure, waits until it is aborted, as the SDK's does.
 */
function directStream(tokens: string[], failure?: unknown) {
  const listeners: Array<(delta: string) => void> = []
  let rejectAbort: (err: Error) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject })
  aborted.catch(() => {})
  const stream = {
    on(event: string, listener: (delta: string) => void) {
      if (event === "text") listeners.push(listener)
      return stream
    },
    abort() { rejectAbort(new Anthropic.APIUserAbortError()) },
    async finalMessage() {
      for (const t of tokens) for (const l of listeners) l(t)
      if (failure !== undefined) throw failure
      return aborted
    },
  }
  return stream
}

describe("a direct-first Claude stream's fallback", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fetchMock = vi.fn(async () => kieTextStream("from kie"))
    vi.stubGlobal("fetch", fetchMock)
    createSpy.mockReset()
    streamSpy.mockReset()
    __resetPlatformExhaustionAlerts()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ["a server error (500)", () => apiError(500, "api_error")],
    ["an overload (529)", () => apiError(529, "overloaded_error")],
    ["a timeout", () => new Anthropic.APIConnectionTimeoutError()],
  ])("%s before the first token is served by KIE, as the one-shot call is", async (_name, failure) => {
    const { llmComplete, llmStream } = await import("../llm-client.js")
    streamSpy.mockImplementation(() => directStream([], failure()))
    const tokens: string[] = []
    const res = await llmStream(EFFORT_CALL, (t) => tokens.push(t))
    expect(streamSpy).toHaveBeenCalledTimes(1)
    expect(res.lane).toBe("kie")
    expect(tokens.join("")).toBe("from kie")

    // The one-shot call's rule, which the stream now matches.
    createSpy.mockRejectedValueOnce(failure())
    fetchMock.mockImplementation(async () => kieTextStream("from kie"))
    expect((await llmComplete(EFFORT_CALL)).lane).toBe("kie")
  })

  it("a failure after a token reached the caller surfaces: no second lane", async () => {
    const { llmStream } = await import("../llm-client.js")
    streamSpy.mockImplementation(() => directStream(["half an "], apiError(529, "overloaded_error")))
    const tokens: string[] = []
    await expect(llmStream(EFFORT_CALL, (t) => tokens.push(t))).rejects.toBeDefined()
    expect(tokens.join("")).toBe("half an ")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a deadline that runs out stops the call and asks no second lane", async () => {
    const { llmStream } = await import("../llm-client.js")
    streamSpy.mockImplementation(() => directStream([]))
    const deadline = new AbortController()
    const pending = llmStream(EFFORT_CALL, () => {}, deadline.signal)
    setTimeout(() => deadline.abort(new DOMException("the route's time ran out", "TimeoutError")), 5)
    await expect(pending).rejects.toBeDefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a caller's stop asks no second lane", async () => {
    const { llmStream } = await import("../llm-client.js")
    streamSpy.mockImplementation(() => directStream([]))
    const stop = new AbortController()
    const pending = llmStream(EFFORT_CALL, () => {}, stop.signal)
    setTimeout(() => stop.abort(), 5)
    await expect(pending).rejects.toBeDefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
