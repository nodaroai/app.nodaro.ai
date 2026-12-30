/**
 * Every supplier call of the text client is watched for the job its request
 * stamped (`laneCall`, ../lane-call.ts): on every lane and wire, streamed or
 * not, on a fallback to the second supplier and on each ask of a structured
 * call.
 *
 * Seen from the supplier: at the moment a request reaches one, the job's row
 * carries the watched kind, on the job's first ask and on every later one,
 * whatever an earlier one came back with. The rules of the watch itself are
 * `lib/__tests__/sync-text-call-watch.test.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"
import { LLM_MODELS } from "@nodaro/shared/llm-models"
import { memorySupabase, type MemoryDb } from "../../../test/memory-tables.js"
import { fakeAnthropicStream } from "../../__tests__/fake-anthropic-stream.js"

const JOB = "11111111-1111-4111-8111-111111111111"
const PLAIN = "anthropic-sync"
const WATCHED = "anthropic-sync-heartbeat"

const h = vi.hoisted(() => ({
  from: vi.fn(),
  create: vi.fn(),
  stream: vi.fn(),
  gemini: { callGeminiDirect: vi.fn(), streamGeminiDirect: vi.fn() },
}))
vi.mock("../../supabase.js", () => ({ supabase: { from: h.from } }))
vi.mock("../../app-settings.js", () => ({ meteredSweepReturnsUnknownCost: vi.fn(async () => true) }))
vi.mock("../../config.js", () => ({
  config: { KIE_API_KEY: "test-kie-key", ANTHROPIC_API_KEY: "test-anthropic-key", GEMINI_API_KEY: "test-gemini-key", NODE_ENV: "test" },
  hasCredits: () => true,
}))
vi.mock("../../anthropic.js", () => ({ getAnthropicClient: () => ({ messages: { create: h.create, stream: h.stream } }) }))
vi.mock("../../gemini/client.js", () => h.gemini)

const { llmComplete, llmCompleteStructured, llmStream, llmStreamStructured } = await import("../../llm-client.js")
const { markProviderCallStartIfLive } = await import("../../reconcile/persistence.js")
const { registerRequestUserScope } = await import("../../request-user-scope.js")
const { __resetKieLaneBreaker } = await import("../kie-lane-breaker.js")
const { __resetPlatformExhaustionAlerts } = await import("../../llm-platform-exhaustion.js")

let db: MemoryDb
/** The row's kind each time a request reached a supplier, in order: `<supplier>:<kind>`. */
let sent: string[]
const kind = () => db.tables.jobs![0]!.provider_kind
const reached = (supplier: string) => { sent.push(`${supplier}:${kind()}`) }

let app: FastifyInstance
let body: () => Promise<unknown>
let outcome: { value: unknown } | { error: unknown }
beforeAll(async () => {
  app = Fastify()
  registerRequestUserScope(app)
  app.post("/run", async () => {
    try { outcome = { value: await body() } } catch (error) { outcome = { error } }
    return {}
  })
  await app.ready()
})
afterAll(async () => { await app.close() })

/** A route: its job stamped, then its call. */
async function route<T>(call: () => Promise<T>): Promise<T> {
  body = async () => {
    expect(await markProviderCallStartIfLive(JOB, PLAIN)).toBe("started")
    return call()
  }
  await app.inject({ method: "POST", url: "/run", payload: {} })
  if ("error" in outcome) throw outcome.error
  return outcome.value as T
}

const sse = (chunks: string[]) => new Response(chunks.join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } })
/** KIE's Claude wire, answering `text`. */
const kieClaude = (text: string) => sse([
  `data: {"type":"content_block_delta","delta":{"text":${JSON.stringify(text)}}}\n`,
  'data: {"type":"message_delta","usage":{"input_tokens":5,"output_tokens":5}}\n',
])
/** A supplier's refusal of the request itself: nothing answered, nothing billed, never retried. */
const badRequest = () => new Response("bad request", { status: 400 })
const refused = () => Object.assign(new Error("invalid request (400)"), { status: 400 })

// `retryStreamOnError: false`: a failure that cost nothing is not dialled again, so no case waits out the transport ladder.
const request = (modelId: string, extra: Record<string, unknown> = {}) => ({
  modelId, system: "s", messages: [{ role: "user" as const, content: "hi" }], retryStreamOnError: false, ...extra,
})

beforeEach(() => {
  db = { tables: { jobs: [{ id: JOB, status: "pending", provider_kind: null, provider_call_started_at: null, llm_billing: null }] } }
  h.from.mockImplementation((table: string) => memorySupabase(db).from(table))
  sent = []
  // Every supplier fails before it answers, until a test says otherwise.
  vi.stubGlobal("fetch", vi.fn(async () => { reached("kie"); return badRequest() }))
  h.create.mockReset().mockImplementation(async () => { reached("anthropic"); throw refused() })
  h.stream.mockReset().mockImplementation(() => {
    reached("anthropic")
    return fakeAnthropicStream({ fragments: [], failBeforeStart: refused() })
  })
  h.gemini.callGeminiDirect.mockReset().mockImplementation(async () => { reached("google"); throw refused() })
  h.gemini.streamGeminiDirect.mockReset().mockImplementation(async () => { reached("google"); throw refused() })
  __resetKieLaneBreaker()
  __resetPlatformExhaustionAlerts()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const served = LLM_MODELS.filter((m) => m.noLongerServed !== true)

describe("no model, lane or wire is outside the watch", () => {
  it.each(served.map((m) => m.id))("%s, one-shot and streamed: watched at every supplier it reaches", async (modelId) => {
    await expect(route(() => llmComplete(request(modelId)))).rejects.toThrow()
    await expect(route(() => llmStream(request(modelId), () => {}))).rejects.toThrow()
    expect(sent.length).toBeGreaterThanOrEqual(2)
    expect(sent.filter((s) => !s.endsWith(`:${WATCHED}`))).toEqual([])
    expect(kind()).toBe(WATCHED)
  })

  it("the models above cover every lane and every KIE wire", () => {
    expect(new Set(served.map((m) => m.kieFormat))).toEqual(new Set(["chat-completions", "messages", "responses"]))
    expect(served.some((m) => m.directFallbackModel)).toBe(true)
    expect(served.some((m) => m.directGeminiModel)).toBe(true)
    expect(served.some((m) => m.directOnly)).toBe(true)
  })
})

describe("an answer, on each lane: watched until it came, and nothing on the row changed by it", () => {
  it("KIE's Claude wire", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { reached("kie"); return kieClaude("from kie") }))
    const res = await route(() => llmComplete(request("claude-sonnet-5")))
    expect(res).toMatchObject({ text: "from kie", lane: "kie" })
    expect(sent).toEqual([`kie:${WATCHED}`])
    expect(kind()).toBe(WATCHED)
  })

  it("the first supplier failed, the second answers: watched at both", async () => {
    h.create.mockImplementation(async () => {
      reached("anthropic")
      return { content: [{ type: "text", text: "direct" }], usage: { input_tokens: 4, output_tokens: 4 }, stop_reason: "end_turn" }
    })
    const res = await route(() => llmComplete(request("claude-sonnet-5")))
    expect(res.text).toBe("direct")
    expect(sent).toEqual([`kie:${WATCHED}`, `anthropic:${WATCHED}`])
    expect(kind()).toBe(WATCHED)
  })

  it("the direct Google lane", async () => {
    h.gemini.callGeminiDirect.mockImplementation(async (model: { id: string }) => {
      reached("google")
      return { text: "from google", usage: { inputTokens: 3, outputTokens: 3 }, model: model.id, lane: "direct-gemini" }
    })
    await route(() => llmComplete(request("gemini-3.8-flash", { requireLane: "direct" })))
    expect(sent).toEqual([`google:${WATCHED}`])
    expect(kind()).toBe(WATCHED)
  })

  it("a stream", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { reached("kie"); return kieClaude("streamed") }))
    const res = await route(() => llmStream(request("claude-sonnet-5"), () => {}))
    expect(res.text).toBe("streamed")
    expect(sent).toEqual([`kie:${WATCHED}`])
    expect(kind()).toBe(WATCHED)
  })
})

describe("a structured call", () => {
  const schema = z.object({ ok: z.boolean() })

  it("asks again after an answer it could not use: the second ask is watched as the first was", async () => {
    const answers = [kieClaude("not json"), kieClaude('{"ok":true}')]
    vi.stubGlobal("fetch", vi.fn(async () => { reached("kie"); return answers.shift()! }))
    const res = await route(() => llmCompleteStructured(request("claude-sonnet-5"), schema, { maxRetries: 1 }))
    expect(res.output).toEqual({ ok: true })
    expect(sent).toEqual([`kie:${WATCHED}`, `kie:${WATCHED}`])
    expect(kind()).toBe(WATCHED)
  })

  it("one that no supplier answered: watched on every ask it made", async () => {
    await expect(route(() => llmCompleteStructured(request("claude-sonnet-5"), schema, { maxRetries: 1 }))).rejects.toThrow()
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.filter((s) => !s.endsWith(`:${WATCHED}`))).toEqual([])
    expect(kind()).toBe(WATCHED)
  })

  it("streamed as a forced tool on the direct SDK", async () => {
    h.stream.mockImplementation(() => {
      reached("anthropic")
      return fakeAnthropicStream({ fragments: ['{"ok":', "true}"], stopReason: "tool_use" })
    })
    const res = await route(() => llmStreamStructured(request("claude-sonnet-5"), schema, { onToolJson: () => {} }))
    expect(res.output).toEqual({ ok: true })
    // KIE is asked first here, and refuses; the direct stream answers.
    expect(sent).toEqual([`kie:${WATCHED}`, `anthropic:${WATCHED}`])
    expect(kind()).toBe(WATCHED)
  })
})
