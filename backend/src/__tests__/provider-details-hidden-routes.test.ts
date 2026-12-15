import { describe, it, expect, vi, beforeAll } from "vitest"
import type { FastifyInstance } from "fastify"
import { scaledTimeout } from "../../../tools/vitest/ci-limits.mjs"

/**
 * The routes a deployment that hides its provider details
 * (HIDE_PROVIDER_DETAILS, lib/provider-details.ts) does not serve at all: the
 * whole app as `buildApp()` registers it (cloud edition), built with the
 * variable unset, "false" and "true". Off ("false" or unset) registers the
 * same routes; on registers a subset of them, but for the one listed below,
 * and what it leaves out is exactly the other list — each a page or an edit
 * about the providers, what they cost, or the routing between them. Leaving
 * another route out, serving one of these again, or serving another only
 * where the details are hidden, is a decision about what such a deployment
 * shows, and is made here, on purpose.
 */

const NOT_SERVED_WHERE_HIDDEN = [
  // Admin → Video route: the page and its edits (ee/routes/admin-video-route.ts). The decision on a
  // held settlement stays, for platform operators only (adminVideoRouteHoldRoutes): nothing else makes it.
  "GET /v1/admin/video-route",
  "PUT /v1/admin/video-route",
  "POST /v1/admin/video-route/revert",
  "PUT /v1/admin/video-route/factors",
  // Its switches per environment (ee/routes/admin-video-route-switches.ts, registered with the page).
  "GET /v1/admin/video-routes/switches",
  "PUT /v1/admin/video-routes/switches",
  // The provider account's balance (ee/routes/admin-kie-credits.ts).
  "GET /v1/admin/kie-credits",
  // The credit audit: each charge against what the provider cost (admin-credit-audit.ts, admin-credit-audit-llm.ts).
  "GET /v1/admin/credit-audit",
  "GET /v1/admin/credit-audit/summary",
  "POST /v1/admin/credit-audit/sync",
  "POST /v1/admin/credit-audit/llm",
  // The Motion price check: a run's step costs (admin-motion-price-check.ts).
  "POST /v1/admin/motion-price-check/runs",
  "POST /v1/admin/motion-price-check/runs/:jobId",
  "POST /v1/admin/motion-price-check/kie-real",
  // Each provider's content filter parameters (admin-provider-safety.ts).
  "GET /v1/admin/provider-safety",
  "PUT /v1/admin/provider-safety",
  // The anomalies list: each charge against what the provider billed (admin-credit-anomalies.ts).
  "GET /v1/admin/credit-anomalies",
  "GET /v1/admin/credit-anomalies/summary",
  "PATCH /v1/admin/credit-anomalies/:id",
  "DELETE /v1/admin/credit-anomalies/:id",
  // What a provider invoiced for a month (admin-analytics.ts).
  "GET /v1/admin/analytics/provider-invoices",
  "PUT /v1/admin/analytics/provider-invoices",
  // One provider's platform ceiling (admin-lanes.ts).
  "PUT /v1/admin/lanes/providers/:provider",
].sort()

const SERVED_ONLY_WHERE_HIDDEN = [
  // The held settlements, read only, for a platform operator to decide (adminVideoRouteHoldRoutes): the
  // video route page that lists them is not served there, and nothing but a decision releases them.
  "GET /v1/admin/video-route/holds",
].sort()

const h = vi.hoisted(() => ({ routes: [] as string[] }))

vi.mock("fastify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fastify")>()
  const make = ((...args: unknown[]) => {
    const app = (actual.default as unknown as (...a: unknown[]) => FastifyInstance)(...args)
    app.addHook("onRoute", (r) => {
      const methods = Array.isArray(r.method) ? r.method : [r.method]
      for (const m of methods) if (m !== "HEAD") h.routes.push(`${m} ${r.url}`)
    })
    return app
  }) as unknown as typeof actual.default
  return { ...actual, default: make }
})

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

/** Every route the app registers with the variable at `value` (undefined: unset). */
async function routesWith(value: string | undefined): Promise<Set<string>> {
  if (value === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = value
  h.routes.length = 0
  const { buildApp } = await import("../app.js")
  const app = await buildApp()
  try {
    await app.ready()
    return new Set(h.routes)
  } finally {
    await app.close()
  }
}

let unset: Set<string>
let off: Set<string>
let on: Set<string>

beforeAll(async () => {
  try {
    unset = await routesWith(undefined)
    off = await routesWith("false")
    on = await routesWith("true")
  } finally {
    if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
    else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
  }
}, scaledTimeout(360_000))

describe("the routes where provider details are hidden", () => {
  it("off registers the same routes, set to false or unset", () => {
    expect(unset.size).toBeGreaterThan(100)
    expect([...off].sort()).toEqual([...unset].sort())
  })

  it("on registers no route off does not, but the held settlements' list", () => {
    expect([...on].filter((route) => !unset.has(route)).sort()).toEqual(SERVED_ONLY_WHERE_HIDDEN)
  })

  it("on leaves out exactly the routes about the providers, their costs and the routing between them", () => {
    expect([...unset].filter((route) => !on.has(route)).sort()).toEqual(NOT_SERVED_WHERE_HIDDEN)
  })

  it("keeps the decision on a held settlement, and lists the held runs to decide", () => {
    expect(on.has("POST /v1/admin/video-route/holds/:jobId")).toBe(true)
    expect(on.has("GET /v1/admin/video-route/holds")).toBe(true)
  })
})
