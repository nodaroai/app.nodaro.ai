/**
 * Admin → Pricing page's routes (ee/routes/admin-pricing-page.ts): the saved
 * content with the page it makes and every model it can add; a preview of
 * content not saved; the save, which is never refused for what the content
 * says and drops the public page's cache; and the history of saves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const ADMIN = "00000000-0000-4000-8000-000000000002"

const h = vi.hoisted(() => ({
  gates: [] as string[],
  stored: null as unknown,
  inputs: { ok: true, inputs: {} } as unknown,
  saves: [] as Array<{ content: unknown; actor: string | null; options?: unknown }>,
  saveAnswer: null as unknown,
  changes: { ok: true, changes: [] } as unknown,
  changesLimit: 0,
  forgotten: 0,
  assembled: [] as unknown[],
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => { h.gates.push("requireAdmin") } }))
vi.mock("@/ee/billing/pricing-page/content.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/ee/billing/pricing-page/content.js")>()
  return {
    ...real,
    readPricingPageContent: async () => h.stored,
    savePricingPageContent: async (content: unknown, actor: string | null, options?: unknown) => {
      h.saves.push({ content, actor, options })
      return h.saveAnswer
    },
    readPricingPageChanges: async (limit: number) => {
      h.changesLimit = limit
      return h.changes
    },
  }
})
vi.mock("@/ee/billing/pricing-page/build.js", () => ({
  readPricingPageInputs: async () => h.inputs,
  effectiveContent: (stored: { content: unknown; saved: unknown }) => ({ content: stored.content, isDefault: stored.saved === null }),
  assemblePricingPage: (_inputs: unknown, content: unknown) => {
    h.assembled.push(content)
    return { page: { built: true }, ctx: {} }
  },
  forgetPricingPage: () => {
    h.forgotten += 1
  },
}))
vi.mock("@/ee/billing/pricing-page/admin-view.js", () => ({
  modelOptions: () => [{ id: "m" }],
  rowReports: () => [{ key: "r1" }],
}))

const { adminPricingPageRoutes } = await import("../admin-pricing-page.js")
const { DEFAULT_PRICING_PAGE_CONTENT } = await import("@/ee/billing/pricing-page/content.js")
const { getRuntimeEnv } = await import("@/lib/runtime-env.js")

const CONTENT = {
  ...DEFAULT_PRICING_PAGE_CONTENT,
  rows: [{ key: "r1", modelId: "gone-model", priceId: "gone-model:8s", shown: false, name: "", note: "", names: {}, notes: {} }],
  struck: { plans: { pro: { monthly: "10", yearly: "abc", label: {} } }, packs: {} },
}

let app: FastifyInstance

beforeEach(async () => {
  h.gates = []
  h.stored = { content: DEFAULT_PRICING_PAGE_CONTENT, saved: { at: "2026-12-05T10:42:00Z", by: ADMIN } }
  h.inputs = { ok: true, inputs: {} }
  h.saves = []
  h.saveAnswer = { ok: true, value: { content: CONTENT, saved: { at: "2026-12-06T09:00:00Z", by: ADMIN } }, replaced: null }
  h.changes = { ok: true, changes: [] }
  h.changesLimit = 0
  h.forgotten = 0
  h.assembled = []
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = ADMIN
  })
  await app.register(adminPricingPageRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

describe("GET /v1/admin/pricing-page", () => {
  it("answers an admin the saved content, who saved it and when, the page it makes, every model and each row's figures", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/admin/pricing-page" })
    expect(res.statusCode).toBe(200)
    expect(h.gates).toEqual(["requireAdmin"])
    expect(res.json()).toEqual({
      content: DEFAULT_PRICING_PAGE_CONTENT,
      saved: { at: "2026-12-05T10:42:00Z", by: ADMIN },
      isDefault: false,
      environment: getRuntimeEnv(),
      view: { page: { built: true }, rows: [{ key: "r1" }], models: [{ id: "m" }] },
      unavailable: null,
    })
  })

  it("still answers the content to edit while the page cannot be made, saying why", async () => {
    h.inputs = { ok: false, code: "stripe_not_configured" }
    const res = await app.inject({ method: "GET", url: "/v1/admin/pricing-page" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ content: DEFAULT_PRICING_PAGE_CONTENT, view: null, unavailable: "stripe_not_configured" })
  })
})

describe("the default content", () => {
  it("is answered, marked, while nothing is saved", async () => {
    h.stored = { content: DEFAULT_PRICING_PAGE_CONTENT, saved: null }
    const res = await app.inject({ method: "GET", url: "/v1/admin/pricing-page" })
    expect(res.json()).toMatchObject({ saved: null, isDefault: true })
  })
})

describe("POST /v1/admin/pricing-page/preview", () => {
  it("makes the page from content not saved yet, and saves nothing", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/admin/pricing-page/preview", payload: { content: CONTENT } })
    expect(res.statusCode).toBe(200)
    expect(h.gates).toEqual(["requireAdmin"])
    expect(h.assembled).toEqual([CONTENT])
    expect(h.saves).toEqual([])
    expect(res.json()).toEqual({ view: { page: { built: true }, rows: [{ key: "r1" }] }, unavailable: null })
  })
})

describe("PUT /v1/admin/pricing-page", () => {
  it("saves content whatever it says (a model that is gone, a struck price under the price, no row shown) as the admin, and drops the page's cache", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/pricing-page", payload: { content: CONTENT } })
    expect(res.statusCode).toBe(200)
    expect(h.gates).toEqual(["requireAdmin"])
    expect(h.saves).toEqual([{ content: CONTENT, actor: ADMIN, options: { basedOn: undefined } }])
    expect(h.forgotten).toBe(1)
    expect(res.json()).toEqual({ content: CONTENT, saved: { at: "2026-12-06T09:00:00Z", by: ADMIN }, replaced: null })
  })

  it("passes on the save the screen was built on, and names a save it replaced", async () => {
    h.saveAnswer = { ok: true, value: { content: CONTENT, saved: { at: "2026-12-06T09:00:00Z", by: ADMIN } }, replaced: { at: "2026-12-06T08:00:00Z", by: "other" } }
    const res = await app.inject({ method: "PUT", url: "/v1/admin/pricing-page", payload: { content: CONTENT, basedOn: "2026-12-05T10:42:00Z" } })
    expect(res.statusCode).toBe(200)
    expect(h.saves[0]!.options).toEqual({ basedOn: "2026-12-05T10:42:00Z" })
    expect(res.json().replaced).toEqual({ at: "2026-12-06T08:00:00Z", by: "other" })
  })

  it("refuses only a body that is not content at all", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/pricing-page", payload: { content: { rows: "nope" } } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(h.saves).toEqual([])
  })

  it("says not_available on a database without the table, and a general sentence on any other failure", async () => {
    h.saveAnswer = { ok: false, reason: "not_available", message: "relation does not exist" }
    expect((await app.inject({ method: "PUT", url: "/v1/admin/pricing-page", payload: { content: CONTENT } })).json().error.code).toBe("not_available")
    h.saveAnswer = { ok: false, reason: "failed", message: "boom: detail" }
    const res = await app.inject({ method: "PUT", url: "/v1/admin/pricing-page", payload: { content: CONTENT } })
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain("boom")
    expect(h.forgotten).toBe(0)
  })
})

describe("GET /v1/admin/pricing-page/changes", () => {
  it("answers the saves, newest first, 50 by default", async () => {
    h.changes = { ok: true, changes: [{ id: "c1", changedAt: "2026-12-06T09:00:00Z", changedBy: ADMIN, before: null, after: CONTENT }] }
    const res = await app.inject({ method: "GET", url: "/v1/admin/pricing-page/changes" })
    expect(res.statusCode).toBe(200)
    expect(h.gates).toEqual(["requireAdmin"])
    expect(h.changesLimit).toBe(50)
    expect(res.json().data).toHaveLength(1)
  })

  it("refuses a limit out of range", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/admin/pricing-page/changes?limit=0" })).statusCode).toBe(400)
  })
})
