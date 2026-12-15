/**
 * GPT-6.3 Astra on its KIE lane (probed 2026-12-14), fed replies shaped as KIE
 * sent them in that probe:
 *
 * - the codex responses family path with its KIE slug, served collapsed
 *   (`kieCollapseStream`): a non-streaming call opens `stream: true` and the
 *   SSE is collapsed into one answer, because the non-stream wire came back
 *   `completed` with an empty `output` (still charged) for a PDF call on one
 *   of KIE's two serving paths;
 * - no sampling param, the low…max ladder (`none` refused by KIE, so a `none`
 *   request sends no effort), a `text.format` json_schema, an image and a PDF
 *   inline;
 * - KIE's stated charge, read off the stream's last frame (`credits_consumed`
 *   at the `response.completed` event's top level), on both serving paths:
 *   the one that reports real `input_tokens` and the one that reports 0;
 * - a stream that completes with usage and no text is a billed failure and
 *   is never re-dialled;
 * - a reply with no stated charge follows 6.2 Astra's rule
 *   (`kieInputCheckedWhenUnstated`), a reported 0 being plausible.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { z } from "zod"
import { LLM_MODELS } from "@nodaro/shared/llm-models"
import { TERRA_STREAM } from "./kie-probe-2026-11-12-fixtures.js"
import type { LlmRequest } from "../llm/types.js"

vi.mock("../config.js", () => ({
  config: { KIE_API_KEY: "test-kie-key", KIE_API_BASE_URL: "https://api.kie.ai", NODE_ENV: "test" },
  hasCredits: () => false,
}))

const { llmComplete, llmStream, llmCompleteStructured } = await import("../llm-client.js")
const { KIE_INPUT_IMPLAUSIBLE_FACTOR, documentInputFloorTokens, kieInputUntrusted, kieInputCheckedWhenUnstated, kieInputTokens, requestChars } = await import("../llm/kie-cost.js")
const { LlmStreamResponseError } = await import("../llm-errors.js")
const { LlmSpend } = await import("../llm-spend.js")
const { calculateLlmCost, llmLaneAddedInputTokens } = await import("../pricing/llm-cost.js")
const { DEFAULT_FILE_SIZES, llmFileSizes } = await import("../llm/file-sizes.js")
const { mediaLaneParams } = await import("../llm-media-lane.js")

const MODEL = "gpt-6.3-astra"
const SLUG = "gpt-6-3-astra"
const CODEX_URL = "https://api.kie.ai/codex/v1/responses"
/** KIE's credit, in USD. */
const KIE_CREDIT_USD = 0.005

type Usage = { input: number; output: number }

function sseResponse(raw: string): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(raw))
      c.close()
    },
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

/** The usage object of a probe reply, as KIE sent it on the last frame. */
const usageOf = ({ input, output }: Usage) => ({
  input_tokens: input,
  output_tokens: output,
  total_tokens: input + output,
  output_tokens_details: { reasoning_tokens: 0 },
  input_tokens_details: { cached_tokens: 0 },
})

/**
 * The recorded codex stream of the 2026-11-12 probe (its answer "Red, green,
 * blue"), re-labelled as GPT-6.3 Astra, with its last frame's usage and stated
 * charge swapped for a 2026-12-14 reply's. The charge stays where KIE sends
 * it: at the top level of the `response.completed` event, beside the response.
 */
function probeStream(usage: Usage, credits?: number): string {
  const stream = TERRA_STREAM
    .replaceAll("gpt-6.1-terra", MODEL)
    .replace(
      '"input_tokens_details":{"cached_tokens":4224},"total_tokens":4409,"output_tokens":9,"input_tokens":4400',
      `"input_tokens_details":{"cached_tokens":0},"total_tokens":${usage.input + usage.output},"output_tokens":${usage.output},"input_tokens":${usage.input}`,
    )
    .replace(',"credits_consumed":0.03', credits === undefined ? "" : `,"credits_consumed":${credits}`)
  expect(stream).toContain(`"input_tokens":${usage.input}`)
  expect(stream).not.toContain("gpt-6.1-terra")
  if (credits === undefined) expect(stream).not.toContain("credits_consumed")
  else expect(stream).toContain(`"credits_consumed":${credits},"type":"response.completed"`)
  return stream
}

/**
 * A short codex stream in the probe's shape: the answer as one
 * `response.output_text.delta` frame (none for an empty answer), then
 * `response.completed` carrying the response — its output and usage — with
 * the stated charge at the event's top level.
 */
function codexStream(text: string, usage: Usage, credits?: number): string {
  const output = text
    ? [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }]
    : []
  const frames: Array<Record<string, unknown>> = [
    { sequence_number: 0, response: { model: MODEL, status: "in_progress", output: [] }, type: "response.created" },
    ...(text ? [{ type: "response.output_text.delta", sequence_number: 1, output_index: 0, content_index: 0, delta: text }] : []),
    {
      sequence_number: text ? 2 : 1,
      response: { model: MODEL, status: "completed", output, usage: usageOf(usage) },
      ...(credits !== undefined ? { credits_consumed: credits } : {}),
      type: "response.completed",
    },
  ]
  return frames.map((f) => `event: ${String(f.type)}\ndata: ${JSON.stringify(f)}\n\n`).join("")
}

/** The zero-input serving path's last frame on a text call (2026-12-14): 0 in, 5 out, 0.01 credits stated. */
const ZERO_INPUT_PATH = { usage: { input: 0, output: 5 }, credits: 0.01 }
/** The other path's last frame on a PDF call (2026-12-14): 68 in, 8 out, 0.05 credits stated. */
const REPORTED_INPUT_PATH = { usage: { input: 68, output: 8 }, credits: 0.05 }
/** The NON-stream PDF reply that answered nothing (2026-12-14): `completed`, `output: []`, 0 in, 8 out, 0.02 credits stated. */
const EMPTY_ANSWER = { usage: { input: 0, output: 8 }, credits: 0.02 }

const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
const pdfReq = (pages: number, text = "sum"): LlmRequest => ({
  modelId: MODEL,
  system: "",
  messages: [{ role: "user", content: [{ type: "file_base64", filename: "d.pdf", mediaType: "application/pdf", data: "JVBERi0=", pages }, { type: "text", text }] }],
})
const costAt = (usage: Usage) => calculateLlmCost(MODEL, { inputTokens: usage.input, outputTokens: usage.output }, "kie")
const billedUsd = (req: LlmRequest, outcome: Parameters<InstanceType<typeof LlmSpend>["add"]>[2]) => {
  const spend = new LlmSpend()
  spend.add(MODEL, req, outcome)
  return spend.costUsd
}

let fetchMock: ReturnType<typeof vi.fn>
const bodyOf = (call = 0) => JSON.parse((fetchMock.mock.calls[call]?.[1] as { body: string }).body) as Record<string, any>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("the wire GPT-6.3 Astra is sent: collapsed onto the streaming wire", () => {
  it("a non-streaming call posts to codex/v1/responses with its KIE slug and `stream: true`, never a temperature, and returns the collapsed answer", async () => {
    fetchMock.mockImplementation(async () => sseResponse(probeStream(REPORTED_INPUT_PATH.usage, REPORTED_INPUT_PATH.credits)))
    const res = await llmComplete({ modelId: MODEL, system: "be terse", messages: [{ role: "user", content: "hi" }], temperature: 0.2, topP: 0.9 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(CODEX_URL)
    const body = bodyOf()
    expect(body.model).toBe(SLUG)
    // The flag's whole point: a non-streaming caller still opens the streaming wire.
    expect(body.stream).toBe(true)
    // KIE ignores `temperature` for this model (2026-12-14), so it is never sent.
    expect(body.temperature).toBeUndefined()
    expect(body.top_p).toBeUndefined()
    // Auto: no effort sent.
    expect(body.reasoning).toBeUndefined()
    expect(res.text).toBe("Red, green, blue")
    expect(res.usage).toEqual({ inputTokens: 68, outputTokens: 8 })
    expect(res.lane).toBe("kie")
  })

  it("a non-streaming call that sends a PDF returns the streamed answer, with the stream's stated charge as its credits and provider cost", async () => {
    fetchMock.mockImplementation(async () => sseResponse(probeStream(REPORTED_INPUT_PATH.usage, REPORTED_INPUT_PATH.credits)))
    const res = await llmComplete(pdfReq(1, "codename?"))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(CODEX_URL)
    expect(bodyOf().stream).toBe(true)
    expect(bodyOf().input[0].content[0]).toEqual({ type: "input_file", filename: "d.pdf", file_data: "data:application/pdf;base64,JVBERi0=" })
    expect(res.text).toBe("Red, green, blue")
    expect(res.usage).toEqual({ inputTokens: 68, outputTokens: 8 })
    expect(res.creditsUsd).toBeCloseTo(0.05 * KIE_CREDIT_USD, 12)
    expect(res.providerCost).toBeCloseTo(0.05 * KIE_CREDIT_USD, 12)
  })

  it("every level as asked: `none` sends no effort (KIE refuses it with a 400), low…max are sent as they are", async () => {
    fetchMock.mockImplementation(async () => sseResponse(probeStream(ZERO_INPUT_PATH.usage, ZERO_INPUT_PATH.credits)))
    const efforts = ["none", "low", "medium", "high", "xhigh", "max"] as const
    for (const reasoningEffort of efforts) {
      await llmComplete({ modelId: MODEL, system: "", messages: [{ role: "user", content: "a" }], reasoningEffort })
    }
    expect(efforts.map((_, i) => bodyOf(i).reasoning?.effort)).toEqual([undefined, "low", "medium", "high", "xhigh", "max"])
    expect(bodyOf(0).reasoning).toBeUndefined()
    for (let i = 0; i < efforts.length; i++) {
      expect(fetchMock.mock.calls[i]?.[0], efforts[i]).toBe(CODEX_URL)
      expect(bodyOf(i).stream, efforts[i]).toBe(true)
    }
  })

  it("sends an image as an inline `input_image` data URI and a PDF as an inline `input_file` part, in order", async () => {
    fetchMock.mockImplementation(async () => sseResponse(probeStream(REPORTED_INPUT_PATH.usage, REPORTED_INPUT_PATH.credits)))
    await llmComplete({
      modelId: MODEL,
      system: "",
      messages: [{
        role: "user",
        content: [
          { type: "image_base64", mediaType: "image/png", data: TINY_PNG },
          { type: "file_base64", filename: "doc.pdf", mediaType: "application/pdf", data: "JVBERi0=", pages: 2 },
          { type: "text", text: "codename?" },
        ],
      }],
    })
    expect(bodyOf().stream).toBe(true)
    expect(bodyOf().input[0].content).toEqual([
      { type: "input_image", image_url: `data:image/png;base64,${TINY_PNG}` },
      { type: "input_file", filename: "doc.pdf", file_data: "data:application/pdf;base64,JVBERi0=" },
      { type: "input_text", text: "codename?" },
    ])
  })

  it("a structured call sends its schema as a `text.format` json_schema, on the streaming wire too", async () => {
    fetchMock.mockImplementation(async () => sseResponse(codexStream('{"mood":"happy"}', { input: 85, output: 29 }, 0.02)))
    const out = await llmCompleteStructured(
      { modelId: MODEL, system: "", messages: [{ role: "user", content: "I won a free ice cream. How do I feel?" }] },
      z.object({ mood: z.enum(["happy", "sad"]) }),
    )
    expect(out.output).toEqual({ mood: "happy" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(CODEX_URL)
    expect(bodyOf().stream).toBe(true)
    expect(bodyOf().text?.format).toMatchObject({ type: "json_schema" })
    expect(out.attempts.map((a) => a.lane)).toEqual(["kie"])
  })

  it("a stream that closes before any usage cost nothing, so it is re-dialled once and the second answer returned", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    fetchMock
      .mockResolvedValueOnce(sseResponse(`event: response.created\ndata: ${JSON.stringify({ sequence_number: 0, response: { model: MODEL, status: "in_progress", output: [] }, type: "response.created" })}\n\n`))
      .mockImplementation(async () => sseResponse(probeStream(ZERO_INPUT_PATH.usage, ZERO_INPUT_PATH.credits)))
    const res = await llmComplete({ modelId: MODEL, system: "", messages: [{ role: "user", content: "hi" }] })
    expect(res.text).toBe("Red, green, blue")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe("KIE's stated charge is what a call costs, on either serving path (probed 2026-12-14)", () => {
  it("the path that reports no input: 0 in / 5 out with 0.01 credits stated costs 0.01 credits, not the rate × the tokens", async () => {
    fetchMock.mockImplementation(async () => sseResponse(probeStream(ZERO_INPUT_PATH.usage, ZERO_INPUT_PATH.credits)))
    const req: LlmRequest = { modelId: MODEL, system: "", messages: [{ role: "user", content: "Say hi." }] }
    const res = await llmComplete(req)
    expect(res.usage).toEqual({ inputTokens: 0, outputTokens: 5 })
    expect(res.creditsUsd).toBeCloseTo(0.01 * KIE_CREDIT_USD, 12)
    // The stream states its charge, so the provider cost is that figure (the older collapsed models' streams state none).
    expect(res.providerCost).toBeCloseTo(0.01 * KIE_CREDIT_USD, 12)
    expect(billedUsd(req, { response: res })).toBeCloseTo(0.01 * KIE_CREDIT_USD, 12)
    expect(costAt(ZERO_INPUT_PATH.usage)).not.toBeCloseTo(0.01 * KIE_CREDIT_USD, 12)
  })

  it("the path that reports its input: a PDF call of 68 in / 8 out with 0.05 credits stated costs 0.05 credits, the documents' floor left aside", async () => {
    fetchMock.mockImplementation(async () => sseResponse(probeStream(REPORTED_INPUT_PATH.usage, REPORTED_INPUT_PATH.credits)))
    const req = pdfReq(1)
    const res = await llmComplete(req)
    expect(res.usage).toEqual({ inputTokens: 68, outputTokens: 8 })
    expect(res.creditsUsd).toBeCloseTo(0.05 * KIE_CREDIT_USD, 12)
    // The floor would raise the input past what was reported; a stated charge comes first.
    expect(documentInputFloorTokens(req)).toBeGreaterThan(68)
    expect(billedUsd(req, { response: res })).toBeCloseTo(0.05 * KIE_CREDIT_USD, 12)
  })

  it("a streamed call reads the same charge off its last frame", async () => {
    fetchMock.mockResolvedValue(sseResponse(probeStream(ZERO_INPUT_PATH.usage, ZERO_INPUT_PATH.credits)))
    const tokens: string[] = []
    const req: LlmRequest = { modelId: MODEL, system: "", messages: [{ role: "user", content: "Say hi." }] }
    const res = await llmStream(req, (t) => tokens.push(t))
    expect(bodyOf().stream).toBe(true)
    expect(tokens.join("")).toBe("Red, green, blue")
    expect(res.usage).toEqual({ inputTokens: 0, outputTokens: 5 })
    expect(res.creditsUsd).toBeCloseTo(0.01 * KIE_CREDIT_USD, 12)
    expect(billedUsd(req, { response: res })).toBeCloseTo(0.01 * KIE_CREDIT_USD, 12)
  })
})

describe("a stream that completes with usage and no text is a billed failure, never re-dialled", () => {
  it("rejects on one call with its usage and stated charge, and the failure costs what KIE stated", async () => {
    // The answer a retry would bring: had the failure been re-dialled, the call would resolve with it.
    fetchMock
      .mockResolvedValueOnce(sseResponse(codexStream("", EMPTY_ANSWER.usage, EMPTY_ANSWER.credits)))
      .mockImplementation(async () => sseResponse(probeStream(ZERO_INPUT_PATH.usage, ZERO_INPUT_PATH.credits)))
    const req = pdfReq(2, "codename?")
    const err = await llmComplete(req).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmStreamResponseError)
    expect((err as Error).message).toMatch(/closed without output/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const usage = (err as InstanceType<typeof LlmStreamResponseError>).usage
    expect(usage).toMatchObject({ inputTokens: 0, outputTokens: 8, complete: true })
    expect(usage.creditsUsd).toBeCloseTo(0.02 * KIE_CREDIT_USD, 12)
    expect(billedUsd(req, { error: err })).toBeCloseTo(0.02 * KIE_CREDIT_USD, 12)
  })

  it("the same empty answer with no stated charge still fails on one call, and costs its documents' floor in and its output out", async () => {
    fetchMock
      .mockResolvedValueOnce(sseResponse(codexStream("", EMPTY_ANSWER.usage)))
      .mockImplementation(async () => sseResponse(probeStream(ZERO_INPUT_PATH.usage, ZERO_INPUT_PATH.credits)))
    const req = pdfReq(2, "codename?")
    const err = await llmComplete(req).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmStreamResponseError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((err as InstanceType<typeof LlmStreamResponseError>).usage.creditsUsd).toBeUndefined()
    expect(billedUsd(req, { error: err })).toBeCloseTo(costAt({ input: documentInputFloorTokens(req), output: 8 }), 12)
  })
})

describe("a reply with no stated charge follows 6.2 Astra's rule (decided 2026-11-22, joined 2026-12-14)", () => {
  // The 2026-11-22 probe's prompt: 150 characters, 38 tokens by the size estimate.
  const PROMPT = "A bat and a ball cost 1.10 in total. The bat costs 1.00 more than the ball. Then I buy 3 balls and 2 bats. What do I pay? Answer with the number only."
  const req: LlmRequest = { modelId: MODEL, system: "", messages: [{ role: "user", content: PROMPT }], reasoningEffort: "medium" }
  const sizeOf = (r: LlmRequest) => kieInputTokens(requestChars(r))

  it("is declared for exactly GPT-6.2 Sol, GPT-6.2 Astra and GPT-6.3 Astra, whose input is trusted and carries no added-input row", () => {
    expect(LLM_MODELS.filter((m) => kieInputCheckedWhenUnstated(m.id)).map((m) => m.id).sort()).toEqual(["gpt-6.2-astra", "gpt-6.2-sol", MODEL].sort())
    expect(KIE_INPUT_IMPLAUSIBLE_FACTOR).toBe(4)
    // Not on the unreported-input list: the path that reports 0 states a charge for the output, and a 0 is billed as reported.
    expect(kieInputUntrusted(MODEL)).toBe(false)
    expect(llmLaneAddedInputTokens(MODEL, "kie")).toBe(0)
    expect(llmLaneAddedInputTokens(MODEL, "kie", "high")).toBe(0)
    expect(sizeOf(req)).toBe(38)
  })

  it("a reported 0 on a text call is plausible: billed as reported, 0 in and the output out", async () => {
    fetchMock.mockResolvedValue(sseResponse(probeStream({ input: 0, output: 5 })))
    const res = await llmComplete(req)
    expect(res.usage).toEqual({ inputTokens: 0, outputTokens: 5 })
    expect(res.creditsUsd).toBeUndefined()
    expect(billedUsd(req, { response: res })).toBeCloseTo(costAt({ input: 0, output: 5 }), 12)
  })

  it("a reported 0 on a PDF call is billed at the documents' floor", async () => {
    const pdf = pdfReq(3)
    fetchMock.mockResolvedValue(sseResponse(probeStream({ input: 0, output: 8 })))
    const res = await llmComplete(pdf)
    const floor = documentInputFloorTokens(pdf)
    expect(floor).toBeGreaterThan(0)
    expect(billedUsd(pdf, { response: res })).toBeCloseTo(costAt({ input: floor, output: 8 }), 12)
  })

  it("a count over the factor is billed from the request's size; one at it as reported", async () => {
    const size = sizeOf(req)
    for (const [reported, billedInput] of [[4 * size, 4 * size], [4 * size + 1, size], [26_903, size]] as const) {
      fetchMock.mockResolvedValueOnce(sseResponse(probeStream({ input: reported, output: 7 })))
      const res = await llmComplete(req)
      expect(res.usage, String(reported)).toEqual({ inputTokens: reported, outputTokens: 7 })
      expect(billedUsd(req, { response: res }), String(reported)).toBeCloseTo(costAt({ input: billedInput, output: 7 }), 12)
    }
  })

  it("a reply that states a charge is billed that figure, whatever its count", async () => {
    fetchMock.mockResolvedValue(sseResponse(probeStream({ input: 26_903, output: 7 }, 0.73)))
    const res = await llmComplete(req)
    const spend = new LlmSpend()
    spend.add(MODEL, req, { response: res })
    expect(spend.costUsd).toBeCloseTo(0.73 * KIE_CREDIT_USD, 12)
    expect(spend.record.source).toBe("kie-stated")
  })
})

describe("a document call on the path that reports no input is never discarded as unread", () => {
  it("has the default document sizes, with no not-read floor, so a PDF call asks no prompt-token floor", () => {
    expect(llmFileSizes(MODEL)).toEqual(DEFAULT_FILE_SIZES)
    expect(llmFileSizes(MODEL).notReadPageTokens).toBeUndefined()
    expect(mediaLaneParams({ modelId: MODEL, filePages: 3, text: ["sum the pages"] })).toEqual({})
  })

  it("a reported 0 passes a floor a caller asked: the answer is returned", async () => {
    fetchMock.mockResolvedValue(sseResponse(probeStream({ input: 0, output: 8 }, 0.02)))
    const res = await llmComplete({ ...pdfReq(3), minPromptTokens: 9000 })
    expect(res.text).toBe("Red, green, blue")
    expect(res.usage).toEqual({ inputTokens: 0, outputTokens: 8 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
