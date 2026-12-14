import { describe, it, expect, vi, afterEach } from "vitest"
import type { FastifyInstance } from "fastify"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * The editor agent routes exist only on Nodaro Cloud (registered under
 * isCloud() in app.ts, beside the editor projects): on any other edition
 * none of them is a route. The crew route exists only where the deployment
 * has turned crews on as well (EDITOR_AGENT_FEATURES=crew), and the runs'
 * routes only where it has turned runs on (EDITOR_AGENT_FEATURES=runs), and the project routes only where it has turned
 * project reads on (EDITOR_AGENT_FEATURES=projects). On Cloud, the tab's routes need the person's own
 * sign-in — the internal hop an MCP tool uses cannot pose as the tab.
 */

const edition = vi.hoisted(() => ({ cloud: true, crew: true, runs: true, projects: true }))
/** An internal caller acting for a user: how this test reaches a route through the real auth hook. */
const SECRET = vi.hoisted(() => "editor-agent-registration-secret-0123456789")

vi.mock("@/lib/config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/config.js")>()
  return {
    ...real,
    config: { ...real.config, INTERNAL_ORCHESTRATOR_SECRET: SECRET },
    isCloud: () => edition.cloud,
    isCommunity: () => !edition.cloud,
    isBusiness: () => false,
    hasCredits: () => edition.cloud,
    hasAdmin: () => edition.cloud,
    editorAgentFeatureOn: (feature: string) => (feature === "crew" && edition.crew) || (feature === "runs" && edition.runs) || (feature === "projects" && edition.projects),
  }
})

vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

const SID = "eas_" + "0".repeat(32)
const PANEL_ROUTES = [
  ["POST", "/v1/editor-agent/pair"],
  ["POST", `/v1/editor-agent/sessions/${SID}/rejoin`],
  ["GET", `/v1/editor-agent/sessions/${SID}/stream`],
  ["POST", `/v1/editor-agent/sessions/${SID}/heartbeat`],
  ["POST", `/v1/editor-agent/sessions/${SID}/replies`],
  ["POST", `/v1/editor-agent/sessions/${SID}/media`],
  ["POST", `/v1/editor-agent/sessions/${SID}/end`],
  ["POST", "/v1/editor-agent/internal/sessions"],
  ["GET", `/v1/editor-agent/internal/sessions/${SID}`],
  ["POST", `/v1/editor-agent/internal/sessions/${SID}/close`],
  ["POST", `/v1/editor-agent/internal/sessions/${SID}/commands`],
] as const
/** The crew route: registered only where crews are on (EDITOR_AGENT_FEATURES=crew). */
const CREW_ROUTE = ["PUT", `/v1/editor-agent/internal/sessions/${SID}/crew`] as const
const RID = "run_00000000-0000-4000-8000-000000000000"
/** The runs' routes, the agent's and the tab's: registered only where runs are on (EDITOR_AGENT_FEATURES=runs). */
const RUN_ROUTES = [
  ["POST", `/v1/editor-agent/internal/sessions/${SID}/runs`],
  ["GET", `/v1/editor-agent/internal/sessions/${SID}/runs/${RID}`],
  ["POST", `/v1/editor-agent/internal/sessions/${SID}/runs/${RID}/answer`],
  ["POST", `/v1/editor-agent/internal/sessions/${SID}/runs/${RID}/stop`],
  ["POST", `/v1/editor-agent/sessions/${SID}/runs/${RID}`],
  ["POST", `/v1/editor-agent/sessions/${SID}/limit`],
  ["POST", `/v1/editor-agent/sessions/${SID}/limit/lower`],
  ["POST", `/v1/editor-agent/sessions/${SID}/held-run`],
  ["POST", `/v1/editor-agent/sessions/${SID}/person-run`],
] as const

/** The project routes, the agent's only: registered only where project reads are on (EDITOR_AGENT_FEATURES=projects). */
const PROJECT_ROUTES = [
  ["GET", "/v1/editor-agent/internal/projects"],
  ["GET", "/v1/editor-agent/internal/projects/:id"],
] as const

async function boot(cloud: boolean, crew = true, runs = true, projects = true): Promise<FastifyInstance> {
  edition.cloud = cloud
  edition.crew = crew
  edition.runs = runs
  edition.projects = projects
  const { buildApp } = await import("../../../app.js")
  app = await buildApp()
  return app
}

const asRoute = (url: string) => url.replace(SID, ":sid").replace(RID, ":rid")

describe("editor agent route registration", () => {
  it("the routes are not registered on a community edition", async () => {
    const built = await boot(false)
    for (const [method, url] of [...PANEL_ROUTES, CREW_ROUTE, ...RUN_ROUTES, ...PROJECT_ROUTES]) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(false)
    }
  }, scaledTimeout(120_000))

  it("the routes are registered on Cloud; an anonymous call is 401, the internal hop cannot pose as the tab, and only the MCP hop reaches the agent side", async () => {
    const built = await boot(true)
    for (const [method, url] of [...PANEL_ROUTES, CREW_ROUTE, ...RUN_ROUTES, ...PROJECT_ROUTES]) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(true)
    }
    const anonymous = await built.inject({ method: "POST", url: "/v1/editor-agent/pair", payload: {} })
    expect(anonymous.statusCode).toBe(401)
    const internal = await built.inject({
      method: "POST",
      url: "/v1/editor-agent/pair",
      headers: { "x-internal-orchestrator-secret": SECRET, "x-internal-user-id": "00000000-0000-4000-8000-000000000001" },
      payload: { token: "A".repeat(43), projectId: null, editorReady: true },
    })
    expect(internal.statusCode).toBe(403)
    expect(internal.json()).toMatchObject({ error: { code: "forbidden" } })
    // The agent's side answers only the MCP hop: an internal caller that is not it finds no route.
    const notMcp = await built.inject({
      method: "POST",
      url: "/v1/editor-agent/internal/sessions",
      headers: { "x-internal-orchestrator-secret": SECRET, "x-internal-user-id": "00000000-0000-4000-8000-000000000001" },
      payload: { clientName: "Claude", grant: "read" },
    })
    expect(notMcp.statusCode).toBe(404)
  }, scaledTimeout(120_000))

  it("on Cloud with crews off, every route is registered but the crew route, which a call finds as no route", async () => {
    const built = await boot(true, false)
    for (const [method, url] of PANEL_ROUTES) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(true)
    }
    expect(built.hasRoute({ method: CREW_ROUTE[0], url: asRoute(CREW_ROUTE[1]) })).toBe(false)
  }, scaledTimeout(120_000))

  it("on Cloud with runs off (the default), every route is registered but the runs', which a call finds as no route", async () => {
    const built = await boot(true, true, false)
    for (const [method, url] of [...PANEL_ROUTES, CREW_ROUTE]) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(true)
    }
    for (const [method, url] of RUN_ROUTES) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(false)
    }
  }, scaledTimeout(120_000))

  it("on Cloud with project reads off (the default), every route is registered but the project routes, which a call finds as no route", async () => {
    const built = await boot(true, true, true, false)
    for (const [method, url] of [...PANEL_ROUTES, CREW_ROUTE, ...RUN_ROUTES]) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(true)
    }
    for (const [method, url] of PROJECT_ROUTES) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(false)
    }
  }, scaledTimeout(120_000))
})
