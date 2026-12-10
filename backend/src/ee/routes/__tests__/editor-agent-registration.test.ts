import { describe, it, expect, vi, afterEach } from "vitest"
import type { FastifyInstance } from "fastify"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * The editor agent routes exist only on Nodaro Cloud (registered under
 * isCloud() in app.ts, beside the editor projects): on any other edition
 * none of them is a route. On Cloud, the tab's routes need the person's own
 * sign-in — the internal hop an MCP tool uses cannot pose as the tab.
 */

const edition = vi.hoisted(() => ({ cloud: true }))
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
  ["PUT", `/v1/editor-agent/internal/sessions/${SID}/crew`],
] as const

async function boot(cloud: boolean): Promise<FastifyInstance> {
  edition.cloud = cloud
  const { buildApp } = await import("../../../app.js")
  app = await buildApp()
  return app
}

const asRoute = (url: string) => url.replace(SID, ":sid")

describe("editor agent route registration", () => {
  it("the routes are not registered on a community edition", async () => {
    const built = await boot(false)
    for (const [method, url] of PANEL_ROUTES) {
      expect(built.hasRoute({ method, url: asRoute(url) }), `${method} ${url}`).toBe(false)
    }
  }, scaledTimeout(120_000))

  it("the routes are registered on Cloud; an anonymous call is 401, the internal hop cannot pose as the tab, and only the MCP hop reaches the agent side", async () => {
    const built = await boot(true)
    for (const [method, url] of PANEL_ROUTES) {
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
})
