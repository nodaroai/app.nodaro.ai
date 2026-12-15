/**
 * A GPT structured call on KIE's responses lane carries its JSON Schema twice
 * (`kieSchemaAlsoInPrompt`, decided 2026-12-14): as `text.format`, exactly as
 * before, and in the developer message, as the one-object rule and the schema
 * in its wire form (`kiePromptJsonSystem`, the text the chat-completions
 * prompt-JSON lane sends).
 *
 * Measured 2026-12-14 (77 calls): KIE answers these models on two serving
 * paths, and on one of them `text.format` is not applied (wrong key names, enum
 * values outside the list), while the same call with the schema also in the
 * developer message fit the schema on 16 of 16 calls on both paths. The answer
 * comes back with any fence or surrounding text removed and the caller's
 * property names put back. Grok, Kimi and DeepSeek were not measured: their
 * requests and answers stay exactly as they were.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { z } from "zod"
import { getLlmModel, LLM_MODELS } from "@nodaro/shared/llm-models"
import type { LlmRequest } from "../llm/types.js"

vi.mock("../config.js", () => ({
  config: { KIE_API_KEY: "test-kie-key", KIE_API_BASE_URL: "https://api.kie.ai", NODE_ENV: "test" },
  hasCredits: () => false,
}))

const { llmComplete, llmStream, llmCompleteStructured } = await import("../llm-client.js")
const { requestChars } = await import("../llm/kie-cost.js")
const { kiePromptJsonSystem, kieResponsesPromptJsonFormat, kieWireSchema, sentSchemaText } = await import("../llm/structured-schema.js")
const { llmInputTokenBound, llmRequestInputBound } = await import("../../ee/billing/llm-metered.js")

const CODEX_URL = "https://api.kie.ai/codex/v1/responses"

/** The ten models measured (2026-12-14), and the two retired ids GPT-6.1 Sol answers: their call IS GPT-6.1 Sol's. */
const FLAGGED = [
  "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.6-sol",
  "gpt-6-astra", "gpt-6-sol", "gpt-6.1-sol", "gpt-6.1-terra",
  "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.3-astra",
  "gpt-5.4", "gpt-5.5",
] as const
/** The other vendors on the responses lane: not measured, so unchanged. */
const UNCHANGED: ReadonlyArray<readonly [string, string]> = [
  ["grok-4.6", "https://api.kie.ai/grok/v1/responses"],
  ["grok-4.7", "https://api.kie.ai/grok/v1/responses"],
  ["kimi-k3", "https://api.kie.ai/openai/v1/responses"],
  ["kimi-k3.1-pro", "https://api.kie.ai/openai/v1/responses"],
  ["deepseek-v4.1-flash", "https://api.kie.ai/openai/v1/responses"],
]
/** Served non-stream, reporting its real input count. */
const NON_STREAM = "gpt-6.1-terra"
/** Served collapsed onto the streaming wire (`kieCollapseStream`). */
const COLLAPSED = "gpt-6.3-astra"

const schema = {
  type: "object",
  properties: { words: { type: "integer" }, mood: { type: "string", enum: ["calm", "angry"] } },
  required: ["words", "mood"],
}
/** A property NAMED like a keyword, which KIE is sent under a wire name. */
const keywordSchema = { type: "object", properties: { type: { type: "string", enum: ["calm", "angry"] } }, required: ["type"] }

function sseResponse(raw: string): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(raw))
      c.close()
    },
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } })
}
function rawResponse(raw: string): Response {
  return new Response(raw, { status: 200, headers: { "Content-Type": "application/json" } })
}

type Usage = { input: number; output: number }
const usageOf = ({ input, output }: Usage) => ({
  input_tokens: input,
  input_tokens_details: { cached_tokens: 0 },
  output_tokens: output,
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: input + output,
})

/** A non-stream responses reply in the shape KIE sends it. */
const replyJson = (modelId: string, text: string, usage: Usage) => JSON.stringify({
  model: modelId,
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text }] }],
  usage: usageOf(usage),
})

/**
 * A codex stream in the 2026-12-14 probe's shape: the answer as one
 * `response.output_text.delta` frame, then `response.completed` carrying the
 * response — its output and usage.
 */
function codexStream(modelId: string, text: string, usage: Usage): string {
  const output = [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }]
  const frames: Array<Record<string, unknown>> = [
    { sequence_number: 0, response: { model: modelId, status: "in_progress", output: [] }, type: "response.created" },
    { type: "response.output_text.delta", sequence_number: 1, output_index: 0, content_index: 0, delta: text },
    { sequence_number: 2, response: { model: modelId, status: "completed", output, usage: usageOf(usage) }, type: "response.completed" },
  ]
  return frames.map((f) => `event: ${String(f.type)}\ndata: ${JSON.stringify(f)}\n\n`).join("")
}

/** A reply on the wire `modelId` is served: a codex stream for a collapsed model, the non-stream JSON otherwise. */
const replyFor = (modelId: string, text: string, usage: Usage = { input: 40, output: 9 }): Response =>
  getLlmModel(modelId)!.kieCollapseStream ? sseResponse(codexStream(modelId, text, usage)) : rawResponse(replyJson(modelId, text, usage))

let fetchMock: ReturnType<typeof vi.fn>
const bodyOf = (call = 0) => JSON.parse((fetchMock.mock.calls[call]?.[1] as { body: string }).body) as Record<string, any>
const inputOf = (call = 0) => bodyOf(call).input as Array<{ role: string; content: unknown }>
const developerOf = (call = 0) => inputOf(call).find((m) => m.role === "developer")?.content

const structuredReq = (modelId: string, over: Partial<LlmRequest> = {}): LlmRequest => ({
  modelId, system: "be terse", requireLane: "kie", messages: [{ role: "user", content: "x" }], jsonSchema: { name: "r", schema }, ...over,
})
/** The developer text a flagged call sends, built the way the chat-completions prompt-JSON lane builds its own. */
const expectedDeveloper = (modelId: string, system: string, jsonSchema: { name: string; schema: Record<string, unknown> } = { name: "r", schema }) =>
  kiePromptJsonSystem(system, { name: jsonSchema.name, schema: kieWireSchema(jsonSchema, getLlmModel(modelId)!).schema })

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("the ten measured GPT models (and the two retired ids GPT-6.1 Sol answers): the schema in the developer message AND as text.format", () => {
  it("the registry flags exactly these twelve", () => {
    expect(LLM_MODELS.filter((m) => m.kieSchemaAlsoInPrompt).map((m) => m.id).sort()).toEqual([...FLAGGED].sort())
  })

  it.each(FLAGGED)("%s: the developer message is the caller's system, the one-object rule and the wire schema; text.format is unchanged", async (modelId) => {
    fetchMock.mockImplementation(async () => replyFor(modelId, '{"words":3,"mood":"calm"}'))
    const res = await llmComplete(structuredReq(modelId))
    expect(fetchMock.mock.calls[0]?.[0]).toBe(CODEX_URL)
    const wire = kieWireSchema({ name: "r", schema }, getLlmModel(modelId)!).schema
    expect(developerOf()).toBe(expectedDeveloper(modelId, "be terse"))
    expect(developerOf()).toBe(kiePromptJsonSystem("be terse", { name: "r", schema: wire }))
    expect((developerOf() as string).startsWith("be terse\n\nReply with ONLY one JSON object — the `r` result")).toBe(true)
    expect(bodyOf().text).toEqual({ format: { type: "json_schema", name: "r", strict: false, schema: wire } })
    // The developer message is first, the caller's messages follow as they were.
    expect(inputOf()).toEqual([{ role: "developer", content: developerOf() }, { role: "user", content: "x" }])
    expect(res.text).toBe('{"words":3,"mood":"calm"}')
  })

  it.each(FLAGGED)("%s: a call with no schema is unchanged: the caller's system prompt and no text field", async (modelId) => {
    fetchMock.mockImplementation(async () => replyFor(modelId, "hello"))
    const res = await llmComplete({ modelId, system: "be terse", requireLane: "kie", messages: [{ role: "user", content: "x" }] })
    expect(inputOf()).toEqual([{ role: "developer", content: "be terse" }, { role: "user", content: "x" }])
    expect(bodyOf()).not.toHaveProperty("text")
    expect(res.text).toBe("hello")
  })

  it("with an empty system prompt the developer message still carries the rule and the schema", async () => {
    fetchMock.mockImplementation(async () => replyFor(NON_STREAM, '{"words":3,"mood":"calm"}'))
    await llmComplete(structuredReq(NON_STREAM, { system: "" }))
    expect(inputOf()[0]).toEqual({ role: "developer", content: expectedDeveloper(NON_STREAM, "") })
    expect((developerOf() as string).startsWith("Reply with ONLY one JSON object — the `r` result")).toBe(true)
    expect(developerOf()).toContain(JSON.stringify(schema))
    expect(bodyOf().text?.format?.type).toBe("json_schema")
  })

  it("an off-schema answer is still re-asked, and every attempt carries the schema both ways", async () => {
    const Out = z.object({ words: z.number().int(), mood: z.enum(["calm", "angry"]) }).strict()
    fetchMock
      .mockResolvedValueOnce(rawResponse(replyJson(NON_STREAM, '{"word_count":3,"mood":"furious"}', { input: 40, output: 9 })))
      .mockResolvedValueOnce(rawResponse(replyJson(NON_STREAM, '{"words":3,"mood":"angry"}', { input: 60, output: 9 })))
    const out = await llmCompleteStructured({ modelId: NON_STREAM, system: "Count and judge.", requireLane: "kie", messages: [{ role: "user", content: "x" }] }, Out)
    expect(out.output).toEqual({ words: 3, mood: "angry" })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const call of [0, 1]) {
      expect(developerOf(call)).toContain('"enum":["calm","angry"]')
      expect(developerOf(call)).toContain("Reply with ONLY one JSON object")
      expect(bodyOf(call).text?.format?.type).toBe("json_schema")
    }
  })
})

describe("every other responses-lane model is unchanged", () => {
  it.each(UNCHANGED)("%s: the caller's system prompt as it is, the schema in text.format only, and the answer as the model wrote it", async (modelId, url) => {
    const fenced = '```json\n{"words":3,"mood":"calm"}\n```'
    fetchMock.mockImplementation(async () => replyFor(modelId, fenced))
    const res = await llmComplete(structuredReq(modelId))
    expect(fetchMock.mock.calls[0]?.[0]).toBe(url)
    const body = bodyOf()
    expect(Object.keys(body).sort()).toEqual(["input", "model", "stream", "text"])
    expect(body.input).toEqual([{ role: "developer", content: "be terse" }, { role: "user", content: "x" }])
    expect(body.text).toEqual({ format: { type: "json_schema", name: "r", strict: false, schema } })
    expect(res.text).toBe(fenced)
    expect(sentSchemaText(structuredReq(modelId))).toBe(JSON.stringify(schema))
  })

  it("with an empty system prompt no developer message is sent", async () => {
    fetchMock.mockImplementation(async () => replyFor("grok-4.6", '{"words":3,"mood":"calm"}'))
    await llmComplete(structuredReq("grok-4.6", { system: "" }))
    expect(inputOf()).toEqual([{ role: "user", content: "x" }])
  })

  it("the format builder answers undefined for an unflagged model, and for a flagged call with no schema", () => {
    expect(kieResponsesPromptJsonFormat(getLlmModel("grok-4.6")!, structuredReq("grok-4.6"))).toBeUndefined()
    expect(kieResponsesPromptJsonFormat(getLlmModel(NON_STREAM)!, { ...structuredReq(NON_STREAM), jsonSchema: undefined })).toBeUndefined()
  })
})

describe("the answer comes back as the caller's JSON", () => {
  it("a property named like a keyword goes under its wire name in the prompt and in the format, and the answer comes back under the caller's name", async () => {
    const Out = z.object({ type: z.enum(["calm", "angry"]) }).strict()
    fetchMock.mockResolvedValue(rawResponse(replyJson(NON_STREAM, '{"type_":"calm"}', { input: 40, output: 5 })))
    const out = await llmCompleteStructured({ modelId: NON_STREAM, system: "Judge.", requireLane: "kie", messages: [{ role: "user", content: "x" }] }, Out, { schemaName: "verdict" })
    expect(out.output).toEqual({ type: "calm" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const developer = developerOf() as string
    expect(developer).toContain('"type_"')
    expect(bodyOf().text.format.schema.properties).toHaveProperty("type_")
    expect(bodyOf().text.format.schema.properties).not.toHaveProperty("type")
    // The prompt and the format carry the same wire schema.
    expect(developer.endsWith(JSON.stringify(bodyOf().text.format.schema))).toBe(true)
  })

  it("an answer with no JSON in it is handed on as written, never reduced to nothing (a streamed call would read nothing as no output)", () => {
    const model = getLlmModel("gpt-6.3-astra")!
    const req = { modelId: model.id, system: "Judge.", messages: [{ role: "user", content: "x" }], jsonSchema: { name: "verdict", schema: { type: "object", properties: { mood: { type: "string" } } } } } as unknown as LlmRequest
    const format = kieResponsesPromptJsonFormat(model, req)!
    expect(format.restoreText("  \n")).toBe("  \n")
    expect(format.restoreText("```json\n```")).toBe("```json\n```")
    expect(format.restoreText('```json\n{"mood":"calm"}\n```')).toBe('{"mood":"calm"}')
  })

  it("an answer in a ```json fence comes back as its JSON", async () => {
    fetchMock.mockResolvedValue(rawResponse(replyJson(NON_STREAM, '```json\n{"words":3,"mood":"calm"}\n```', { input: 40, output: 9 })))
    const res = await llmComplete(structuredReq(NON_STREAM))
    expect(res.text).toBe('{"words":3,"mood":"calm"}')
  })

  // GPT-5.6 Luna's shape on 2026-12-14: the right keys and enum, wrapped.
  it("an answer wrapped as <escape>{ … }</escape> comes back as its JSON", async () => {
    fetchMock.mockResolvedValue(rawResponse(replyJson("gpt-5.6-luna", '<escape>{ "words": 3, "mood": "calm" }</escape>', { input: 40, output: 9 })))
    const res = await llmComplete(structuredReq("gpt-5.6-luna"))
    expect(JSON.parse(res.text)).toEqual({ words: 3, mood: "calm" })
    expect(res.text.startsWith("{")).toBe(true)
  })

  it("the stream (llmStream) sends the same developer text and returns the restored text", async () => {
    const chunks: string[] = []
    fetchMock.mockResolvedValue(sseResponse(codexStream(NON_STREAM, '```json\n{"type_":"angry"}\n```', { input: 40, output: 5 })))
    const res = await llmStream(structuredReq(NON_STREAM, { jsonSchema: { name: "r", schema: keywordSchema } }), (c) => chunks.push(c))
    expect(bodyOf().stream).toBe(true)
    expect(developerOf()).toBe(expectedDeveloper(NON_STREAM, "be terse", { name: "r", schema: keywordSchema }))
    expect(bodyOf().text.format.schema.properties).toHaveProperty("type_")
    expect(res.text).toBe('{"type":"angry"}')
    // The chunks are the wire form, as on every structured stream.
    expect(chunks.join("")).toContain('"type_"')
  })

  it("a collapsed model (gpt-6.3-astra) sends the same developer text on its streaming wire and returns the restored text", async () => {
    fetchMock.mockResolvedValue(sseResponse(codexStream(COLLAPSED, '```json\n{"type_":"calm"}\n```', { input: 40, output: 5 })))
    const res = await llmComplete(structuredReq(COLLAPSED, { jsonSchema: { name: "r", schema: keywordSchema } }))
    expect(getLlmModel(COLLAPSED)!.kieCollapseStream).toBe(true)
    expect(bodyOf().stream).toBe(true)
    expect(developerOf()).toBe(expectedDeveloper(COLLAPSED, "be terse", { name: "r", schema: keywordSchema }))
    expect(res.text).toBe('{"type":"calm"}')
  })
})

describe("a request's size counts both things the call sends", () => {
  const msg = "x"

  it.each(FLAGGED)("%s: sentSchemaText is the field's schema JSON plus exactly the text the prompt adds", (modelId) => {
    const req = structuredReq(modelId)
    const added = kieResponsesPromptJsonFormat(getLlmModel(modelId)!, req)!.system.slice(req.system.length)
    expect(added).toBe(expectedDeveloper(modelId, "be terse").slice("be terse".length))
    expect(sentSchemaText(req)).toBe(JSON.stringify(schema) + added)
  })

  it("requestChars and the hold's input bound grow by exactly the added text", () => {
    const req = structuredReq(NON_STREAM)
    const added = expectedDeveloper(NON_STREAM, "be terse").length - "be terse".length
    expect(requestChars(req)).toBe("be terse".length + JSON.stringify(schema).length + added + msg.length)
    // The same request on an unflagged model counts the field's schema alone.
    expect(requestChars(req) - requestChars({ ...req, modelId: "grok-4.6" })).toBe(added)
    const addedText = expectedDeveloper(NON_STREAM, "be terse").slice("be terse".length)
    expect(llmRequestInputBound(req)).toBe(llmInputTokenBound({ text: "be terse" + JSON.stringify(schema) + addedText + msg, imageCount: 0, mediaSeconds: 0 }))
    expect(llmRequestInputBound({ ...req, modelId: "grok-4.6" })).toBe(llmInputTokenBound({ text: "be terse" + JSON.stringify(schema) + msg, imageCount: 0, mediaSeconds: 0 }))
  })

  it("a call with no schema counts nothing for it", () => {
    const req = { ...structuredReq(NON_STREAM), jsonSchema: undefined }
    expect(sentSchemaText(req)).toBe("")
    expect(requestChars(req)).toBe("be terse".length + msg.length)
  })
})

// The media fail-open guard: the schema text in the developer message adds
// prompt tokens even to a reply that never saw the media, so the floor rises
// by them, at 4 characters a token, as on the chat-completions prompt-JSON lane.
describe("the media floor rises by the added prompt text on a flagged structured call", () => {
  const floor = 9_000
  const withFloor = (modelId: string, over: Partial<LlmRequest> = {}) => structuredReq(modelId, { system: "analyse the photo", minPromptTokens: floor, ...over })
  const raisedFor = (modelId: string) => {
    const req = withFloor(modelId)
    const added = kieResponsesPromptJsonFormat(getLlmModel(modelId)!, req)!.system.length - req.system.length
    return floor + Math.floor(added / 4)
  }
  const answer = '{"words":3,"mood":"calm"}'

  it.each([NON_STREAM, COLLAPSED])("%s: a reply between the caller's floor and the raised one is refused; at the raised floor it passes", async (modelId) => {
    const raised = raisedFor(modelId)
    expect(raised).toBeGreaterThan(floor)
    fetchMock.mockImplementation(async () => replyFor(modelId, answer, { input: floor + 1, output: 9 }))
    await expect(llmComplete(withFloor(modelId))).rejects.toThrow(/media_not_ingested/)
    fetchMock.mockImplementation(async () => replyFor(modelId, answer, { input: raised - 1, output: 9 }))
    await expect(llmComplete(withFloor(modelId))).rejects.toThrow(/media_not_ingested/)
    fetchMock.mockImplementation(async () => replyFor(modelId, answer, { input: raised, output: 9 }))
    await expect(llmComplete(withFloor(modelId))).resolves.toMatchObject({ text: answer })
  })

  it("an unflagged model keeps the caller's floor exactly", async () => {
    fetchMock.mockImplementation(async () => replyFor("grok-4.6", answer, { input: floor + 1, output: 9 }))
    await expect(llmComplete(withFloor("grok-4.6"))).resolves.toMatchObject({ text: answer })
    fetchMock.mockImplementation(async () => replyFor("grok-4.6", answer, { input: floor - 1, output: 9 }))
    await expect(llmComplete(withFloor("grok-4.6"))).rejects.toThrow(/media_not_ingested/)
  })

  it.each([NON_STREAM, COLLAPSED])("%s: a call with no schema keeps the caller's floor exactly", async (modelId) => {
    fetchMock.mockImplementation(async () => replyFor(modelId, "hello", { input: floor + 1, output: 9 }))
    await expect(llmComplete(withFloor(modelId, { jsonSchema: undefined }))).resolves.toMatchObject({ text: "hello" })
  })
})
