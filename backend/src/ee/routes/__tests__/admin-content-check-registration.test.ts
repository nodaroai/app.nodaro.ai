import { describe, it, expect, vi, afterEach } from "vitest"
import type { FastifyInstance } from "fastify"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * Admin → Content Check's routes exist only where the admin panel does
 * (Business and Cloud): app.ts registers them under hasAdmin(). Elsewhere the
 * routes are not registered at all; where they are, a request with no session
 * is refused before anything is read. (A request with no session is refused
 * on an unregistered admin path too, so registration is read from the
 * router itself.)
 */

const edition = vi.hoisted(() => ({ admin: true }))

vi.mock("@/lib/config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/config.js")>()
  return {
    ...real,
    isCloud: () => edition.admin,
    isCommunity: () => !edition.admin,
    isBusiness: () => false,
    hasCredits: () => edition.admin,
    hasAdmin: () => edition.admin,
  }
})

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

const ROUTES = [
  ["GET", "/v1/admin/content-check/settings"],
  ["PUT", "/v1/admin/content-check/settings"],
  ["GET", "/v1/admin/content-check/summary"],
  ["GET", "/v1/admin/content-check/daily"],
  ["GET", "/v1/admin/content-check/checks"],
  ["GET", "/v1/admin/content-check/models"],
  ["GET", "/v1/admin/content-check/accounts"],
  ["POST", "/v1/admin/content-check/checks/:id/review"],
  ["GET", "/v1/admin/content-check/jobs/:jobId"],
  ["GET", "/v1/admin/content-check/stuck-charges"],
  ["POST", "/v1/admin/content-check/stuck-charges/:checkId/settle"],
  ["POST", "/v1/admin/content-check/stuck-charges/:checkId/refund"],
  ["POST", "/v1/admin/content-check/checks/:id/release"],
  ["GET", "/v1/admin/content-check/checks/:id/held"],
  ["GET", "/v1/admin/content-check/checks/:id/held/:index"],
] as const

async function build(admin: boolean): Promise<FastifyInstance> {
  edition.admin = admin
  const { buildApp } = await import("../../../app.js")
  app = await buildApp()
  return app
}

const registered = (a: FastifyInstance) => ROUTES.map(([method, url]) => a.hasRoute({ method, url }))

describe("Admin → Content Check's routes are the admin panel's", () => {
  it("are not registered on an edition without the admin panel", async () => {
    expect(registered(await build(false))).toEqual(ROUTES.map(() => false))
  }, scaledTimeout(120_000))

  it("are registered with the admin panel, and refuse a request with no session", async () => {
    const a = await build(true)
    expect(registered(a)).toEqual(ROUTES.map(() => true))
    for (const [method, url] of ROUTES) {
      const concrete = url.replace(":id", "00000000-0000-4000-8000-0000000000c1").replace(":jobId", "00000000-0000-4000-8000-0000000000a1").replace(":checkId", "00000000-0000-4000-8000-0000000000c1").replace(":index", "0")
      expect((await a.inject({ method, url: concrete })).statusCode, `${method} ${url}`).toBe(401)
    }
  }, scaledTimeout(120_000))
})
