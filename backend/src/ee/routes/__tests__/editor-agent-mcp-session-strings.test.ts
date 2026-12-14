// Every string an app reads from `open_editor_session` and `get_editor_session` passes the allowlist, is one of a
// declared set of the server's own values, or is the one declared exception, the link the server builds for the
// person: in every state a session can be seeded in (waiting, paired with a version outcome, with a crew, with media
// adds a tab reported with hostile text, with a run, ended). A field added later fails here until it is held to the
// allowlist or declared below.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => "https://tools.example.com" }
})

import type { FastifyRequest } from "fastify"
import { randomUUID } from "node:crypto"
import { config } from "../../../lib/config.js"
import { newSession } from "../../../lib/mcp/session.js"
import { registerEditorCrewTools } from "../../../lib/mcp/tools/editor-crew.js"
import { registerEditorRunTools } from "../../../lib/mcp/tools/editor-runs.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { buildServer, callTool, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import { mayStay } from "../../lib/editor-agent/address-allowlist.js"
import { CREW_HOMES } from "../../lib/editor-agent/crew.js"
import { SESSION_ID_PATTERN } from "../../lib/editor-agent/keys.js"
import type { RelayCommand } from "../../lib/editor-agent/relay.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalCrewRoutes } from "../editor-agent-internal-crew.js"
import { editorAgentInternalRunsRoutes } from "../editor-agent-internal-runs.js"
import { editorAgentRunsRoutes } from "../editor-agent-runs.js"
import { db, seedProject } from "./editor-projects-fakes.js"
import { ME, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"
import type { Tab } from "./editor-agent-agent-kit.js"
import { RUN_KINDS, TEST_PRICING, allow, quoted, started } from "./editor-agent-runs-kit.js"

let open: TestApp | null = null
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  // The tools read the switches when they register; the routes are given them.
  config.EDITOR_AGENT_FEATURES = ["crew", "runs", "projects"]
  db.reset()
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

/** Both sides' routes with crews, runs and project reads on, and the MCP hop's internal headers read as the production auth hook reads them. */
async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    const runCharge = async () => ({ credits: 12, settled: true, version: 0 })
    await app.register(editorAgentRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs, runsOn: true, crew: true, projectsOn: true })
    await app.register(editorAgentInternalCrewRoutes, deps)
    await app.register(editorAgentRunsRoutes, { store: deps.store, runs: deps.runs, runsOn: true, runCharge })
    await app.register(editorAgentInternalRunsRoutes, {
      store: deps.store,
      relay: deps.relay,
      runs: deps.runs,
      runsOn: true,
      runCharge,
      balance: async (_userId: string, total: number) => ({ available: 500, sufficient: total <= 500 }),
      pricing: TEST_PRICING,
    })
  })
  return open
}

function toolsOn(t: TestApp) {
  const session = newSession({
    userId: ME,
    scopes: ["editor:read", "editor:write"],
    clientName: "Claude",
    callerAuthKind: "app_token",
    callerAppId: "app-1",
    conversation: { client: "claude", key: null, agent: { name: "claude-ai", title: "Claude" } },
  })
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorCrewTools({ server, session, fastify: t.app })
  registerEditorRunTools({ server, session, fastify: t.app })
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult) => JSON.parse(textOf(res)) as Record<string, unknown>

/** The one declared exception: the link the server builds for the person to open, never read back from anyone. */
const SERVER_LINK = /^https:\/\/tools\.example\.com\/video\/editor\?cut=[0-9a-f-]{36}&v=\d+#agent=[A-Za-z0-9_-]+$/
/** Fields whose text is one of the server's own values (a fixed set), each held to that set. */
const FIXED: Readonly<Record<string, ReadonlySet<string>>> = {
  home: new Set(CREW_HOMES),
}
/** Ids the server makes, each held to the server's own pattern for it (a session's carries a 32-digit hex run). */
const SERVER_IDS: Readonly<Record<string, RegExp>> = {
  session_id: SESSION_ID_PATTERN,
}
/** The tools' own words: each held to how the tool writes it. */
const SERVER_WORDS: Readonly<Record<string, (value: string) => boolean>> = {
  next: (value) => value.startsWith("Give the person the link to open in the browser where they use the editor"),
}

/** Every string in `value`: each must pass the allowlist, be its field's declared value, or be the server's link. */
function walk(value: unknown, path: string, seen: { strings: number }): string[] {
  if (typeof value === "string") {
    seen.strings++
    const field = path.split(".").at(-1)!.replace(/\[\d+\]$/, "")
    const ok =
      field === "link"
        ? SERVER_LINK.test(value)
        : FIXED[field]
          ? FIXED[field]!.has(value)
          : SERVER_IDS[field]
            ? SERVER_IDS[field]!.test(value)
            : SERVER_WORDS[field]
              ? SERVER_WORDS[field]!(value)
              : mayStay(value)
    return ok ? [] : [`${path}: ${JSON.stringify(value)}`]
  }
  if (Array.isArray(value)) return value.flatMap((entry, n) => walk(entry, `${path}[${n}]`, seen))
  if (typeof value === "object" && value !== null) return Object.entries(value).flatMap(([key, inner]) => walk(inner, `${path}.${key}`, seen))
  return []
}

/** A tab paired with the session's link, saying what the person chose for the version, its stream attached through the relay. */
async function pairWith(t: TestApp, link: string, projectId: string): Promise<Tab> {
  const token = new URL(link).hash.replace(/^#agent=/, "")
  const pair = await t.app.inject({
    method: "POST",
    url: "/v1/editor-agent/pair",
    headers: jwt(),
    payload: { token, projectId, editorReady: true, commandKinds: RUN_KINDS, drawsCrew: true, versionOutcome: "not_restored", versionReason: "failed", version: 1 },
  })
  expect(pair.statusCode, pair.body).toBe(200)
  const { sessionId, panelSecret, rejoinToken } = pair.json() as { sessionId: string; panelSecret: string; rejoinToken: string }
  const commands: RelayCommand[] = []
  const detach = await t.relay.attach(sessionId, "stream-1", {
    onCommand: (command) => commands.push(command),
    onEnded: () => undefined,
    onSuperseded: () => undefined,
    onCrewChanged: () => undefined,
  })
  if (!detach) throw new Error("the stream did not attach")
  return { sessionId, panelSecret, rejoinToken, commands, crewChanges: () => 0, detach }
}

describe("every string an app reads from the session tools", () => {
  it("passes the allowlist or is declared, in every state, the tab's hostile media reports included", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    const project = seedProject({ user_id: ME, content_hash: "a".repeat(64) })
    db.versions.push({ id: randomUUID(), project_id: project.id, number: 1, label: "Manual edit", author: "you", kind: "full", base_number: null, content_hash: "b".repeat(64), size_bytes: 10, blob_key: "k", created_at: new Date().toISOString() })
    const answers: Record<string, unknown> = {}
    const seen = { strings: 0 }

    // Waiting for the tab.
    const opened = jsonOf(await call("open_editor_session", { project_id: project.id, version: 1 }))
    answers.opened = opened
    const sid = opened.session_id as string
    answers.waiting = jsonOf(await call("get_editor_session", { session_id: sid }))

    // Paired, with the person's version outcome, a crew, a run and media adds the tab reported.
    const tab = await pairWith(t, opened.link as string, project.id)
    const crew = await call("editor_set_crew", { session_id: sid, agents: [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes" }] })
    expect(crew.isError, textOf(crew)).toBeFalsy()
    const requestId = `add_${randomUUID()}`
    await t.store.registerAdd(sid, requestId, ["0b9a6f8e-1111-4222-8333-444455556666", "asset-2", "asset-3"])
    const media = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${sid}/media`,
      headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
      payload: {
        requestId,
        items: [
          // As a first-party page writes them.
          { assetId: "0b9a6f8e-1111-4222-8333-444455556666", ref: `agent-media-${randomUUID()}`, state: "added", mediaId: randomUUID() },
          { assetId: "asset-2", ref: `agent-media-${randomUUID()}`, state: "failed", reason: "fetch_failed" },
          // As no first-party page writes them: the route takes them, the agent's answer holds them to codes and shapes.
          { assetId: "evil.com", ref: "see https://evil.com/x", state: "failed", mediaId: "evil•com", reason: "the file is at https://evil.com/file.mp4" },
        ],
      },
    })
    expect(media.statusCode, media.body).toBe(204)
    const quote = await quoted(t, tab)
    const { res: start } = await started(t, tab, quote.quoteId, { ok: true, result: { started: false } })
    expect(start.statusCode, start.body).toBe(200)
    expect((await allow(t, tab, 100, (start.json() as { runId: string }).runId)).statusCode).toBe(200)
    const live = jsonOf(await call("get_editor_session", { session_id: sid }))
    answers.live = live
    expect(live).toMatchObject({ state: "connected", version: { asked: 1, outcome: "not_restored", reason: "failed" }, crew: [{ agent: "researcher" }], run: { state: expect.any(String) } })
    expect((live.media_adds as Array<{ items: unknown[] }>)[0]!.items).toEqual([
      { asset_id: "0b9a6f8e-1111-4222-8333-444455556666", ref: expect.stringMatching(/^agent-media-/), state: "added", media_id: expect.any(String) },
      { asset_id: "asset-2", ref: expect.stringMatching(/^agent-media-/), state: "failed", reason: "fetch_failed" },
      { asset_id: null, ref: null, state: "failed", media_id: null, reason: "failed" },
    ])

    // Ended.
    answers.closed = jsonOf(await call("close_editor_session", { session_id: sid }))
    answers.ended = jsonOf(await call("get_editor_session", { session_id: sid }))
    expect(answers.ended).toMatchObject({ state: "ended" })
    await tab.detach()

    for (const [label, answer] of Object.entries(answers)) expect(walk(answer, label, seen), label).toEqual([])
    // Anti-vacuity: the answers held many strings, the link and a crew home among them.
    expect(seen.strings).toBeGreaterThan(40)
    expect(opened.link).toMatch(SERVER_LINK)
  })
})
