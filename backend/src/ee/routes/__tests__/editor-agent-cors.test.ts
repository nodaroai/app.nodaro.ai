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
const { EDITOR_PANEL_HEADER } = await import("../../../lib/editor-agent-headers.js")

describe("editor agent routes across origins", () => {
  it("a preflight with the panel header succeeds from an allowed origin", async () => {
    const app = Fastify({ logger: false })
    await app.register(cors, buildCorsOptions(MCP_IFRAME_RE) as never)
    app.post("/v1/editor-agent/sessions/:sid/heartbeat", async () => ({ state: "connected" }))
    await app.ready()
    expect(EDITOR_PANEL_HEADER).toBe("x-editor-panel")
    const res = await app.inject({
      method: "OPTIONS",
      url: `/v1/editor-agent/sessions/eas_${"0".repeat(32)}/heartbeat`,
      headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type,x-editor-panel" },
    })
    await app.close()
    expect(res.statusCode).toBeLessThan(300)
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGIN)
    const allowed = String(res.headers["access-control-allow-headers"]).toLowerCase()
    for (const header of ["authorization", "content-type", "x-editor-panel"]) expect(allowed, header).toContain(header)
  })
})
