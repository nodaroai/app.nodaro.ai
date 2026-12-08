/**
 * GET /v1/billing/pricing-page (ee/routes/pricing-page.ts): the pricing block's
 * data for every caller the checkout sells to, cached a minute, and an honest
 * 503 (never a partial page) while what it is built from cannot be read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import rateLimit from "@fastify/rate-limit"
import { gunzipSync } from "node:zlib"
import type { PricingPage } from "@nodaro/shared/pricing-page"

const h = vi.hoisted(() => ({
  read: null as unknown,
  allowed: true,
  reads: 0,
}))

vi.mock("@/ee/billing/pricing-page/build.js", () => ({
  readPricingPage: async () => {
    h.reads += 1
    return h.read
  },
}))
vi.mock("@/ee/routes/billing.js", () => ({ selfServePurchaseAllowed: () => h.allowed }))

const { PRICING_PAGE_RATE_LIMIT_PER_MINUTE, pricingPageRoutes } = await import("../pricing-page.js")

const PAGE = {
  contract: 1,
  currency: "USD",
  recommendedPlanId: "pro",
  plans: [],
  freePlan: null,
  packs: [],
  customAmount: { min: 5, max: 1000, points: [] },
  cardModels: [],
  tableModels: [],
  startingValues: { makes: "video", imagesPerMonth: 50, videosPerMonth: 5, source: "admin" },
  facts: { packValidityDays: 90, packsNeedPlanForSiteTools: true, failedResultRefunded: true },
  generatedAt: "2026-12-06T00:00:00.000Z",
} satisfies PricingPage

let app: FastifyInstance

beforeEach(async () => {
  h.read = { ok: true, page: PAGE }
  h.allowed = true
  h.reads = 0
  app = Fastify({ logger: false })
  await app.register(rateLimit, { global: false })
  await app.register(pricingPageRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

describe("GET /v1/billing/pricing-page", () => {
  it("answers the page, cached for a minute, varying by who asks", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/billing/pricing-page" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(PAGE)
    expect(res.headers["cache-control"]).toBe("public, max-age=60")
    expect(res.headers.vary).toBe("Authorization, Accept-Encoding")
    expect(res.headers["content-encoding"]).toBeUndefined()
  })

  it("sends it gzipped to a client that takes gzip, and plain to one that refuses it", async () => {
    const zipped = await app.inject({ method: "GET", url: "/v1/billing/pricing-page", headers: { "accept-encoding": "gzip, deflate, br" } })
    expect(zipped.headers["content-encoding"]).toBe("gzip")
    expect(JSON.parse(gunzipSync(zipped.rawPayload).toString("utf8"))).toEqual(PAGE)
    const refused = await app.inject({ method: "GET", url: "/v1/billing/pricing-page", headers: { "accept-encoding": "gzip;q=0" } })
    expect(refused.headers["content-encoding"]).toBeUndefined()
    expect(refused.json()).toEqual(PAGE)
  })

  it("answers one network a limited number of times a minute", async () => {
    for (let i = 0; i < PRICING_PAGE_RATE_LIMIT_PER_MINUTE; i++) expect((await app.inject({ method: "GET", url: "/v1/billing/pricing-page" })).statusCode).toBe(200)
    expect((await app.inject({ method: "GET", url: "/v1/billing/pricing-page" })).statusCode).toBe(429)
  })

  it("ignores a parameter sent anyway (a cache-buster)", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/billing/pricing-page?v=3" })).statusCode).toBe(200)
  })

  it("answers whoever the checkout sells to, and refuses anyone else as the plans list does", async () => {
    h.allowed = false
    const res = await app.inject({ method: "GET", url: "/v1/billing/pricing-page" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("self_serve_disabled")
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(h.reads).toBe(0)
  })

  it.each(["stripe_not_configured", "plan_prices_unavailable", "price_list_unavailable"] as const)("answers 503 %s, never a partial page, never cached", async (code) => {
    h.read = { ok: false, code }
    const res = await app.inject({ method: "GET", url: "/v1/billing/pricing-page" })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe(code)
    expect(typeof res.json().error.message).toBe("string")
    expect(res.headers["cache-control"]).toBe("no-store")
  })
})
