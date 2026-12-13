/**
 * The run label seam (lib/editor-agent-run.ts): a request's run is what the
 * registered verifier kept for that very request, and nothing else. Without a
 * verifier, or without the header, nothing is asked; a body cannot name a run;
 * a label refused (or a run that cannot be checked) refuses a run part's route
 * before it runs, and any other route where it would reserve a hold.
 */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AGENT_RUN_METADATA_KEY,
  EditorAgentRunUnverifiable,
  agentRunMarkOf,
  agentRunMetadataOf,
  editorAgentRunOf,
  editorAgentRunAtHold,
  registerEditorAgentRunHook,
  registerEditorAgentRunVerifier,
  runPartRefusedBody,
  type EditorAgentRun,
} from "../editor-agent-run.js"
import { EDITOR_RUN_HEADER } from "../editor-agent-headers.js"
import { deriveJobSource } from "../job-source.js"

const RUN: EditorAgentRun = { sessionId: `eas_${"a".repeat(32)}`, runId: "run_11111111-2222-4333-8444-555555555555", appId: "app-1" }
const LABEL = `${RUN.sessionId}/${RUN.runId}`

async function appWith(handler = vi.fn()): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  registerEditorAgentRunHook(app)
  app.post("/v1/job", async (req) => {
    handler()
    return { run: editorAgentRunOf(req), source: deriveJobSource(req) }
  })
  await app.ready()
  return app
}

afterEach(() => registerEditorAgentRunVerifier(null))

describe("a request's agent-started editor run", () => {
  it("is never asked for where no verifier is registered", async () => {
    const app = await appWith()
    const res = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL, origin: "https://app.nodaro.ai" }, payload: {} })
    await app.close()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ run: null, source: { source: "web", sourceDetail: "app.nodaro.ai" } })
  })

  it("is not asked for on a request without the header", async () => {
    const verify = vi.fn(async () => RUN)
    registerEditorAgentRunVerifier(verify)
    const app = await appWith()
    const res = await app.inject({ method: "POST", url: "/v1/job", headers: { origin: "https://app.nodaro.ai" }, payload: {} })
    await app.close()
    expect(verify).not.toHaveBeenCalled()
    expect(res.json().run).toBeNull()
  })

  it("is the run the verifier kept for the request (the job's source detail is named only once its hold is bound)", async () => {
    const verify = vi.fn(async (_req: unknown, _label: string) => RUN)
    registerEditorAgentRunVerifier(verify)
    const app = await appWith()
    const res = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL, origin: "https://app.nodaro.ai" }, payload: {} })
    await app.close()
    expect(verify).toHaveBeenCalledTimes(1)
    expect(verify.mock.calls[0]![1]).toBe(LABEL)
    expect(res.json()).toEqual({ run: RUN, source: { source: "web", sourceDetail: "app.nodaro.ai" } })
  })

  it("is none when the verifier drops the label: the request goes on as without it", async () => {
    registerEditorAgentRunVerifier(async () => null)
    const handler = vi.fn()
    const app = await appWith(handler)
    const res = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL, origin: "https://app.nodaro.ai" }, payload: {} })
    await app.close()
    expect(res.statusCode).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.json()).toEqual({ run: null, source: { source: "web", sourceDetail: "app.nodaro.ai" } })
  })

  it("refuses the request 409 run_part_refused, before its route runs, when the verifier refuses the label", async () => {
    registerEditorAgentRunVerifier(async () => ({ refused: "not_live", runId: RUN.runId }))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const handler = vi.fn()
    const app = await appWith(handler)
    const res = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL }, payload: {} })
    await app.close()
    warn.mockRestore()
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: "run_part_refused", details: { runId: RUN.runId, reason: "not_live" } } })
    expect(handler).not.toHaveBeenCalled()
  })

  it("refuses the request, before its route runs, when the run cannot be checked", async () => {
    registerEditorAgentRunVerifier(async () => {
      throw new EditorAgentRunUnverifiable(new Error("store down"))
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const handler = vi.fn()
    const app = await appWith(handler)
    const res = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL }, payload: {} })
    await app.close()
    warn.mockRestore()
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("store_unavailable")
    expect(handler).not.toHaveBeenCalled()
  })

  it("lets a request whose label was refused on a route no run part is started on go on, and keeps the refusal for where it would hold", async () => {
    const seen: unknown[] = []
    const app = Fastify({ logger: false })
    registerEditorAgentRunHook(app)
    app.get("/v1/read", async (req) => {
      seen.push(await editorAgentRunAtHold(req))
      return { run: editorAgentRunOf(req) }
    })
    await app.ready()
    registerEditorAgentRunVerifier(async () => ({ refused: "not_live", runId: RUN.runId, atOnce: false }))
    const refused = await app.inject({ method: "GET", url: "/v1/read", headers: { [EDITOR_RUN_HEADER]: LABEL } })
    registerEditorAgentRunVerifier(async () => {
      throw new EditorAgentRunUnverifiable(new Error("store down"), false)
    })
    const unverifiable = await app.inject({ method: "GET", url: "/v1/read", headers: { [EDITOR_RUN_HEADER]: LABEL } })
    const plain = await app.inject({ method: "GET", url: "/v1/read" })
    await app.close()
    // A read, an upload, the panel's own reports: they reserve nothing, so they go on.
    expect([refused.statusCode, unverifiable.statusCode, plain.statusCode]).toEqual([200, 200, 200])
    expect(refused.json()).toEqual({ run: null })
    expect(seen).toEqual([{ refused: { refused: "not_live", runId: RUN.runId, atOnce: false } }, { unverifiable: true }, null])
  })

  it("says why in a sentence of its own for every reason", () => {
    const reasons = ["not_in_plan", "part_spent", "total_spent", "zero_hold", "not_live", "session_closed", "not_this_panel", "not_a_run_route", "runs_off"]
    const messages = reasons.map((reason) => runPartRefusedBody(RUN.runId, reason).error.message)
    expect(new Set(messages).size).toBe(reasons.length)
    for (const message of messages) expect(message).toMatch(/, so it was not started\. Nothing was charged\.$/)
    expect(runPartRefusedBody(RUN.runId, "not_live").error.message).toMatch(/is not going/)
    expect(runPartRefusedBody(RUN.runId, "runs_off").error.message).toMatch(/turned off/)
    expect(runPartRefusedBody(RUN.runId, "session_closed").error.message).toMatch(/session .* has ended/)
    expect(runPartRefusedBody(RUN.runId, "something_new").error).toMatchObject({ code: "run_part_refused", details: { reason: "something_new" } })
  })

  it("cannot be named by a body, or by a run's mark a client sends: only the header, through the verifier", async () => {
    const verify = vi.fn(async () => RUN)
    registerEditorAgentRunVerifier(verify)
    const app = await appWith()
    const res = await app.inject({
      method: "POST",
      url: "/v1/job",
      headers: { origin: "https://app.nodaro.ai" },
      payload: { [AGENT_RUN_METADATA_KEY]: agentRunMetadataOf(RUN), editorAgentRun: RUN, sessionId: RUN.sessionId, runId: RUN.runId, metadata: { [AGENT_RUN_METADATA_KEY]: agentRunMetadataOf(RUN) } },
    })
    await app.close()
    expect(verify).not.toHaveBeenCalled()
    expect(res.json().run).toBeNull()
  })

  it("belongs to the one request it was checked for", async () => {
    let calls = 0
    registerEditorAgentRunVerifier(async () => (++calls === 1 ? RUN : null))
    const app = await appWith()
    const first = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL }, payload: {} })
    const second = await app.inject({ method: "POST", url: "/v1/job", headers: { [EDITOR_RUN_HEADER]: LABEL }, payload: {} })
    const third = await app.inject({ method: "POST", url: "/v1/job", payload: {} })
    await app.close()
    expect(first.json().run).toEqual(RUN)
    expect(second.json().run).toBeNull()
    expect(third.json().run).toBeNull()
  })
})

describe("a hold's run mark", () => {
  it("reads back the run it was written for", () => {
    expect(agentRunMarkOf({ status: "reserved", [AGENT_RUN_METADATA_KEY]: agentRunMetadataOf(RUN) })).toEqual(RUN)
  })

  it("is none for any other metadata", () => {
    for (const metadata of [null, undefined, "x", {}, { [AGENT_RUN_METADATA_KEY]: null }, { [AGENT_RUN_METADATA_KEY]: "run" }, { [AGENT_RUN_METADATA_KEY]: { run_id: RUN.runId } }, { [AGENT_RUN_METADATA_KEY]: { session_id: RUN.sessionId, run_id: "" } }, { [AGENT_RUN_METADATA_KEY]: { session_id: 1, run_id: 2 } }]) {
      expect(agentRunMarkOf(metadata), JSON.stringify(metadata)).toBeNull()
    }
  })
})
