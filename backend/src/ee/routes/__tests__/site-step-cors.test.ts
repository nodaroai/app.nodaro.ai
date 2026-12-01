import { afterEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import cors from "@fastify/cors"

/**
 * The sites send their steps from other origins with the app's real CORS
 * options (`buildCorsOptions`): a signed-out page's plain-text step needs no
 * preflight, and a signed-in page's step carries `Authorization`, so its
 * preflight must pass from one of our sites.
 */

const OWN = "https://studio.nodaro.ai"
vi.mock("@/lib/dynamic-origins.js", () => ({ isOriginAllowedDynamic: async (origin: string) => origin === OWN }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }))
vi.mock("@/ee/funnel/redis.js", () => ({ stepRedis: vi.fn(async () => null) }))

const MCP_IFRAME_RE = /^https:\/\/[a-f0-9]+\.claudemcpcontent\.com$/
const { buildCorsOptions } = await import("../../../app.js")
const { siteStepRoutes } = await import("../site-step.js")

let app: FastifyInstance | undefined

async function appWithCors() {
  app = Fastify({ logger: false })
  await app.register(cors, buildCorsOptions(MCP_IFRAME_RE) as never)
  await app.register(siteStepRoutes)
  await app.ready()
  return app
}

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe("POST /v1/site/step across origins", () => {
  it("a signed-in page's preflight with Authorization and Content-Type passes from our site", async () => {
    const res = await (await appWithCors()).inject({
      method: "OPTIONS",
      url: "/v1/site/step",
      headers: { origin: OWN, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" },
    })
    expect(res.statusCode).toBeLessThan(300)
    expect(res.headers["access-control-allow-origin"]).toBe(OWN)
    expect(String(res.headers["access-control-allow-methods"]).toUpperCase()).toContain("POST")
    const allowed = String(res.headers["access-control-allow-headers"]).toLowerCase()
    for (const header of ["authorization", "content-type"]) expect(allowed, header).toContain(header)
  })

  it("a plain-text step from our site answers 204 with the origin allowed", async () => {
    const res = await (await appWithCors()).inject({
      method: "POST",
      url: "/v1/site/step",
      payload: JSON.stringify({ mark: "visit" }),
      headers: { origin: OWN, "content-type": "text/plain;charset=UTF-8" },
    })
    expect(res.statusCode).toBe(204)
    expect(res.headers["access-control-allow-origin"]).toBe(OWN)
  })

  it("a page that is not allowed gets no CORS grant", async () => {
    const res = await (await appWithCors()).inject({
      method: "OPTIONS",
      url: "/v1/site/step",
      headers: { origin: "https://example.com", "access-control-request-method": "POST", "access-control-request-headers": "authorization" },
    })
    expect(res.headers["access-control-allow-origin"]).toBeUndefined()
  })
})
