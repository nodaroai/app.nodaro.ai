/**
 * GPT-6 Luna: its provider retired it and nothing serves it (decided
 * 2026-12-14), so a request naming it is refused by the REAL credit guard's
 * model door — 403 `model_not_available`, in the model's own sentence — before
 * anything is held or any model is called. On every LLM lane a request takes
 * (Generate Text's two routes, AI Writer's two, MCP `generate_text`, which
 * dispatches to Generate Text), on a community install (no credits) and on
 * Cloud alike, with no model restriction turned on.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const h = vi.hoisted(() => ({ cloud: false }))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getUser: vi.fn() } } }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn(async () => false) }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/config.js")>()
  return {
    ...actual,
    config: {
      ...actual.config,
      get EDITION() {
        return h.cloud ? "cloud" : "community"
      },
    },
    isCloud: () => h.cloud,
    hasCredits: () => h.cloud,
    isCommunity: () => !h.cloud,
    isBusiness: () => false,
    hasAdmin: () => h.cloud,
  }
})
vi.mock("@/lib/llm-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/llm-client.js")>()),
  llmComplete: vi.fn(async () => {
    throw new Error("llmComplete must not run for a model nothing serves")
  }),
  llmStream: vi.fn(async () => {
    throw new Error("llmStream must not run for a model nothing serves")
  }),
}))

import { llmChatRoutes } from "../llm-chat.js"
import { aiWriterRoutes } from "../ai-writer.js"
import { reduceRoutes } from "../reduce.js"
import { supabase } from "../../lib/supabase.js"
import { llmComplete, llmStream } from "../../lib/llm-client.js"
import { isModelDenied, modelRestrictionConfigured } from "../../lib/surface-deny.js"
import { _resetRegistry } from "../../lib/mcp/tasks.js"
import { buildServer, callTool, executeSession } from "../../lib/mcp/tools/__tests__/_helpers.js"

const { registerVerbs } = await import("../../lib/mcp/tools/verbs.js")

const USER = "00000000-0000-4000-8000-000000000001"
const REFUSAL = "GPT-6 Luna was retired by its provider. Pick another model."

let app: FastifyInstance

async function buildApp(): Promise<FastifyInstance> {
  const instance = Fastify({ logger: false })
  instance.addHook("preHandler", async (req) => {
    req.userId = USER
  })
  await instance.register(llmChatRoutes)
  await instance.register(aiWriterRoutes)
  await instance.register(reduceRoutes)
  await instance.ready()
  return instance
}

afterEach(async () => {
  await app?.close()
  h.cloud = false
})

function expectNothingHeldOrCalled(): void {
  expect(llmComplete).not.toHaveBeenCalled()
  expect(llmStream).not.toHaveBeenCalled()
  expect(supabase.from).not.toHaveBeenCalledWith("jobs")
  expect(supabase.rpc).not.toHaveBeenCalled()
}

describe.each([
  ["a community install (no credits)", false],
  ["Cloud", true],
] as const)("GPT-6 Luna on %s", (_label, cloud) => {
  beforeEach(async () => {
    vi.clearAllMocks()
    _resetRegistry()
    h.cloud = cloud
    app = await buildApp()
  })

  it("is refused by the model door without any model restriction turned on", () => {
    expect(modelRestrictionConfigured()).toBe(false)
    expect(isModelDenied("gpt-6-luna")).toBe(true)
    // The models GPT-6.1 Sol answers still run.
    expect(isModelDenied("gpt-5.4")).toBe(false)
    expect(isModelDenied("gpt-5.5")).toBe(false)
  })

  it.each([
    "/v1/llm-chat/generate",
    "/v1/llm-chat/generate-stream",
    "/v1/ai-writer/generate",
    "/v1/ai-writer/generate-stream",
  ])("%s answers 403 model_not_available in the model's own sentence, before anything is held", async (url) => {
    const res = await app.inject({
      method: "POST",
      url,
      payload: { systemPrompt: "", userInput: "Write a haiku about the sea.", llmModel: "gpt-6-luna" },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ error: { code: "model_not_available", message: REFUSAL } })
    expectNothingHeldOrCalled()
  })

  it("Choose Best's AI judge, which names its model one level down (strategyConfig.llmModel), is refused the same way", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/reduce",
      payload: { strategyId: "pick-best-llm", inputs: ["a", "b"], strategyConfig: { llmModel: "gpt-6-luna" } },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ error: { code: "model_not_available", message: REFUSAL } })
    expectNothingHeldOrCalled()
  })

  it("MCP generate_text, which dispatches to Generate Text, gets the same refusal", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: app })
    const result = await callTool(server, "generate_text", { prompt: "Write a haiku about the sea.", llmModel: "gpt-6-luna" })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain(REFUSAL)
    expectNothingHeldOrCalled()
  })
})
