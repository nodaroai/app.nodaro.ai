import { describe, it, expect, vi } from "vitest"
import Fastify from "fastify"
import cors from "@fastify/cors"

/**
 * The editor tab's panel calls the agent session routes from the tools site,
 * another origin: the app's real CORS options (`buildCorsOptions`) must let
 * its panel header through the preflight.
 */

vi.mock("@/lib/dynamic-origins.js", () => ({ isOriginAllowedDynamic: async (origin: string) => origin === ORIGIN }))

const ORIGIN = "https://tools.nodaro.ai"
const MCP_IFRAME_RE = /^https:\/\/[a-f0-9]+\.claudemcpcontent\.com$/

const { buildCorsOptions } = await import("../../../app.js")
const { EDITOR_PANEL_HEADER, EDITOR_RUN_HEADER } = await import("../../../lib/editor-agent-headers.js")
const { RUN_PART_ROUTES } = await import("../../lib/editor-agent/run-parts.js")

describe("editor agent routes across origins", () => {
  // The heartbeat, and the routes the panel reports an agent's Edit with AI runs on (where runs are on).
  it.each(["heartbeat", "runs/:rid", "limit", "limit/lower", "held-run", "person-run"])("a preflight with the panel header succeeds from an allowed origin (%s)", async (path) => {
    const app = Fastify({ logger: false })
    await app.register(cors, buildCorsOptions(MCP_IFRAME_RE) as never)
    app.post(`/v1/editor-agent/sessions/:sid/${path}`, async () => ({ ok: true }))
    await app.ready()
    expect(EDITOR_PANEL_HEADER).toBe("x-editor-panel")
    const res = await app.inject({
      method: "OPTIONS",
      url: `/v1/editor-agent/sessions/eas_${"0".repeat(32)}/${path.replace(":rid", `run_${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`)}`,
      headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type,x-editor-panel" },
    })
    await app.close()
    expect(res.statusCode).toBeLessThan(300)
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN)
    const allowed = String(res.headers["access-control-allow-headers"]).toLowerCase()
    for (const header of ["authorization", "content-type", "x-editor-panel"]) expect(allowed, header).toContain(header)
  })

  // A job request of an agent-started run names the run beside the panel secret, on every route a run's part is started on.
  it.each(Object.keys(RUN_PART_ROUTES))("a preflight with the run label succeeds on a run's job route (%s)", async (path) => {
    const app = Fastify({ logger: false })
    await app.register(cors, buildCorsOptions(MCP_IFRAME_RE) as never)
    app.post(path, async () => ({ ok: true }))
    await app.ready()
    expect(EDITOR_RUN_HEADER).toBe("x-editor-run")
    const res = await app.inject({
      method: "OPTIONS",
      url: path,
      headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type,x-editor-panel,x-editor-run" },
    })
    await app.close()
    expect(res.statusCode).toBeLessThan(300)
    const allowed = String(res.headers["access-control-allow-headers"]).toLowerCase()
    for (const header of ["x-editor-panel", "x-editor-run"]) expect(allowed, header).toContain(header)
  })
})
