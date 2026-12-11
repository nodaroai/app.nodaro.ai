/**
 * The gallery MCP tools on a deployment that hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): a listing never falls
 * back to the provider that served a job for its model, a failed asset and a
 * run name no provider in their failure text, and the provider's own words are
 * withheld. With the variable unset every answer is what it was.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { newSession } from "../../session.js"
import type { Scope } from "../../../scopes.js"
import { buildServer, callTool } from "./_helpers.js"

// The content check's mark (lib/content-check-mark.ts): unset, so no failure text here is withheld for it.
vi.mock("../../../content-check-mark.js", () => ({ replacementsMark: async () => "unset" }))
vi.mock("../../../supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

const { registerGallery } = await import("../gallery.js")
const { supabase } = await import("../../../supabase.js")

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
const NAMES = /\b(?:kie|replicate|fal)\b/i
const JOB_UUID = "11111111-1111-4111-8111-111111111111"
const JOB_UUID_2 = "22222222-2222-4222-8222-222222222222"

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.HIDE_PROVIDER_DETAILS
})

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

function hide(): void {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

const fromMock = () => supabase.from as unknown as ReturnType<typeof vi.fn>

function readSession() {
  return newSession({ userId: "u1", scopes: ["assets:read"] as Scope[], clientName: "Claude" })
}

/** A query chain every method of which returns itself, awaited as `{ data: rows }`. */
function makeChainable(rows: unknown[]) {
  const promise = Promise.resolve({ data: rows, error: null })
  const chain: unknown = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return promise.then.bind(promise)
      if (prop === "catch") return promise.catch.bind(promise)
      if (prop === "finally") return promise.finally.bind(promise)
      return () => chain
    },
    apply() {
      return chain
    },
  })
  return chain
}

/** The same, for a single-row read (`maybeSingle()`). */
function makeChainableSingle(row: unknown) {
  const promise = Promise.resolve({ data: row, error: null })
  const chain: unknown = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return promise.then.bind(promise)
      if (prop === "catch") return promise.catch.bind(promise)
      if (prop === "finally") return promise.finally.bind(promise)
      if (prop === "maybeSingle") return () => promise
      return () => chain
    },
    apply() {
      return chain
    },
  })
  return chain
}

async function call(tool: string, args: Record<string, unknown>) {
  const server = buildServer()
  registerGallery({ server, session: readSession(), fastify: Fastify() })
  return callTool(server, tool, args)
}

describe("browse_gallery: a job whose request names no model", () => {
  /** A completed image whose input carries no model: the listing used to say who served it. */
  const row = {
    id: "g1",
    user_id: "u1",
    job_type: "generate-image",
    input_data: { prompt: "knight" },
    output_data: { imageUrl: "https://r2/x.png" },
    completed_at: "2026-04-29T12:00:00Z",
    created_at: "2026-04-29T12:00:00Z",
    provider: "kie",
    status: "completed",
  }

  it("unset: the provider that served it stands for its model, as before", async () => {
    fromMock().mockReturnValue(makeChainable([row]))
    const result = await call("browse_gallery", { limit: 1 })
    expect(result.content[0]?.text).toContain('g1: image — "knight" (kie, 2026-04-29)')
    const items = (result as { structuredContent?: { items?: Array<{ model: string }> } }).structuredContent?.items
    expect(items?.[0]?.model).toBe("kie")
  })

  it("hidden: the listing's placeholder stands instead, in the text and the widget's items", async () => {
    hide()
    fromMock().mockReturnValue(makeChainable([row]))
    const result = await call("browse_gallery", { limit: 1 })
    expect(result.content[0]?.text).toContain('g1: image — "knight" (?, 2026-04-29)')
    const items = (result as { structuredContent?: { items?: Array<{ model: string }> } }).structuredContent?.items
    expect(items?.[0]?.model).toBe("?")
    expect(JSON.stringify(result)).not.toMatch(NAMES)
  })

  it("hidden: a model the request named is still said", async () => {
    hide()
    fromMock().mockReturnValue(makeChainable([{ ...row, input_data: { prompt: "knight", provider: "nano-banana" } }]))
    const result = await call("browse_gallery", { limit: 1 })
    expect(result.content[0]?.text).toContain("(nano-banana, 2026-04-29)")
  })
})

describe("get_asset: another person's public job", () => {
  const others = {
    id: "pub1",
    user_id: "someone-else",
    is_public: true,
    status: "completed",
    job_type: "generate-video",
    input_data: { prompt: "a fox", kieTaskId: "t-src" },
    output_data: { videoUrl: "https://cdn.test/v.mp4", providerTaskId: "t-9", kieTaskId: "t-9" },
  }

  it("unset: its task is served as stored", async () => {
    fromMock().mockReturnValue(makeChainableSingle(others))
    const result = await call("get_asset", { job_id: JOB_UUID })
    expect(JSON.stringify(result)).toContain("t-9")
  })

  it("hidden: no task of it is served, under either name", async () => {
    hide()
    fromMock().mockReturnValue(makeChainableSingle(others))
    const result = await call("get_asset", { job_id: JOB_UUID })
    expect(JSON.stringify(result)).toContain("https://cdn.test/v.mp4")
    expect(JSON.stringify(result)).not.toMatch(/t-9|t-src|TaskId/)
  })
})

describe("get_asset: a failed job of the caller's own", () => {
  const failed = {
    id: "failed1",
    user_id: "u1",
    status: "failed",
    job_type: "generate-image",
    input_data: { prompt: "a fox" },
    output_data: {},
    error_message: "KIE task failed: timeout",
    error_detail: "replicate.delivery returned 503",
    error_hint: { kind: "policy-block", policyId: "p1", reason: "the fal.ai output looked unsafe", hookPoint: "result" },
  }

  it("unset: its reason, its words and the policy's reason are served as saved", async () => {
    fromMock().mockReturnValue(makeChainableSingle(failed))
    const result = await call("get_asset", { job_id: JOB_UUID })
    expect(result.content[0]?.text).toContain("Reason: KIE task failed: timeout.")
    expect(result.content[0]?.text).toContain("Reason given: the fal.ai output looked unsafe.")
    const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent
    expect(sc?.errorMessage).toBe("KIE task failed: timeout")
    expect(sc?.errorDetail).toBe("replicate.delivery returned 503")
  })

  it("hidden: no provider named in the reason or the policy's reason, and the words withheld", async () => {
    hide()
    fromMock().mockReturnValue(makeChainableSingle(failed))
    const result = await call("get_asset", { job_id: JOB_UUID })
    expect(result.content[0]?.text).toContain("Reason: The provider task failed: timeout.")
    expect(result.content[0]?.text).toContain("Reason given: the provider output looked unsafe.")
    const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent
    expect(sc?.errorMessage).toBe("The provider task failed: timeout")
    expect(sc?.errorDetail).toBeNull()
    expect(sc?.retryable).toBe(false)
    expect(JSON.stringify(result)).not.toMatch(NAMES)
  })
})

describe("get_app_run: a failed run with one image", () => {
  const execution = {
    id: JOB_UUID,
    status: "failed",
    workflow_id: JOB_UUID_2,
    error_message: "KIE task failed on 1 node",
    user_id: "u1",
    node_states: {
      img: { status: "completed", nodeType: "generate-image", jobId: "job-img", output: { imageUrl: "https://cdn.test/a.png" } },
      vid: { status: "failed", nodeType: "image-to-video", error: "Replicate prediction failed" },
    },
  }
  const workflow = { nodes: [{ id: "img", type: "generate-image", data: { label: "Cover" } }, { id: "vid", type: "image-to-video", data: { label: "Clip" } }] }
  const job = { id: "job-img", input_data: { prompt: "a cover", provider: "gpt-image-2" }, provider: "kie", completed_at: "2026-10-06T10:00:00Z", created_at: "2026-10-06T09:59:00Z" }

  function mockRun(): void {
    const singles: Record<string, unknown> = { workflow_executions: execution, workflows: workflow }
    fromMock().mockImplementation((table: string) => (table === "jobs" ? makeChainable([job]) : makeChainableSingle(singles[table] ?? null)))
  }

  type RunView = {
    errorMessage: string | null
    nodeStates: Array<{ id: string; error?: string }>
    outputs: Array<{ url: string; model?: string; prompt?: string }>
  }

  it("unset: the run's error and its node's error as saved; the output's model is the one the request named", async () => {
    mockRun()
    const result = await call("get_app_run", { execution_id: JOB_UUID })
    const sc = result.structuredContent as RunView
    expect(sc.errorMessage).toBe("KIE task failed on 1 node")
    expect(sc.nodeStates.find((n) => n.id === "vid")?.error).toBe("Replicate prediction failed")
    expect(sc.outputs[0]).toMatchObject({ url: "https://cdn.test/a.png", prompt: "a cover", model: "gpt-image-2" })
  })

  it("unset: a step no provider served (a local one) names no model, and the answer passes the tool's output check", async () => {
    const local = { ...job, input_data: { prompt: "a cover" }, provider: null }
    const singles: Record<string, unknown> = { workflow_executions: execution, workflows: workflow }
    fromMock().mockImplementation((table: string) => (table === "jobs" ? makeChainable([local]) : makeChainableSingle(singles[table] ?? null)))
    const result = await call("get_app_run", { execution_id: JOB_UUID })
    expect(result.isError).toBeFalsy()
    expect((result.structuredContent as RunView).outputs[0]?.model).toBeUndefined()
  })

  it("unset: a request that names no model reads the provider that served it; hidden, it names none", async () => {
    const unnamed = { ...job, input_data: { prompt: "a cover" } }
    const singles: Record<string, unknown> = { workflow_executions: execution, workflows: workflow }
    fromMock().mockImplementation((table: string) => (table === "jobs" ? makeChainable([unnamed]) : makeChainableSingle(singles[table] ?? null)))
    const shown = (await call("get_app_run", { execution_id: JOB_UUID })).structuredContent as RunView
    expect(shown.outputs[0]?.model).toBe("kie")
    hide()
    const hidden = await call("get_app_run", { execution_id: JOB_UUID })
    expect((hidden.structuredContent as RunView).outputs[0]?.model).toBeUndefined()
    expect(JSON.stringify(hidden)).not.toMatch(NAMES)
  })

  it("hidden: no provider named, and the output's model is the one the request named", async () => {
    hide()
    mockRun()
    const result = await call("get_app_run", { execution_id: JOB_UUID })
    const sc = result.structuredContent as RunView
    expect(sc.errorMessage).toBe("The provider task failed on 1 node")
    expect(sc.nodeStates.find((n) => n.id === "vid")?.error).toBe("The provider prediction failed")
    expect(sc.outputs[0]).toMatchObject({ url: "https://cdn.test/a.png", prompt: "a cover", model: "gpt-image-2" })
    expect(JSON.stringify(result)).not.toMatch(NAMES)
  })
})
