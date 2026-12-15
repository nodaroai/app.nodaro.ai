/**
 * Admin settings where provider details are hidden (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts): the settings that tell which provider serves a
 * generation, what it costs the platform or how generations are routed
 * (ee/lib/provider-detail-settings.ts) are left out of the list, and a read or a
 * write of one answers as a setting that does not exist. Unset, every answer is
 * the one served before the variable existed. Same harness as admin-settings.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, hasAdmin: () => true,
}))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(true),
}))

// The setting keys are the real ones (the route refuses the video route's switches by key).
vi.mock("@/lib/app-settings.js", async (orig) => {
  const { VIDEO_ROUTE_RETRY_KEY, VIDEO_ROUTE_TASK_TYPES_KEY } = await orig<typeof import("@/lib/app-settings.js")>()
  return { invalidateSettingsCache: vi.fn(), VIDEO_ROUTE_RETRY_KEY, VIDEO_ROUTE_TASK_TYPES_KEY }
})

vi.mock("@/ee/middleware/require-admin.js", async () => {
  const { checkIsAdmin } = await import("@/lib/admin-check.js")
  return {
    requireAdmin: async (req: { userId?: string }, reply: { status: (c: number) => { send: (b: unknown) => unknown } }) => {
      if (!req.userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
      if (!(await checkIsAdmin(req.userId))) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
    },
  }
})

import { adminSettingsRoutes } from "../admin-settings.js"
import { supabase } from "../../../lib/supabase.js"
import { checkIsAdmin } from "../../../lib/admin-check.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function restore(): void {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
}

const ROWS = [
  { key: "ai_provider", value: "kie", updated_at: "2026-01-01" },
  { key: "content_check_replacements_applied", value: true, updated_at: "2026-01-01" },
  { key: "content_check_settings:production", value: { suppliers: { fal: true, replicate: false, kie: true, alternateRoute: false } }, updated_at: "2026-01-01" },
  { key: "copilot_enabled", value: true, updated_at: "2026-01-01" },
  { key: "cost_markup_percent", value: 25, updated_at: "2026-01-01" },
  { key: "cost_shortfall_auto_pause_enabled", value: true, updated_at: "2026-01-01" },
  { key: "lanes_enforced", value: { production: false }, updated_at: "2026-01-01" },
  { key: "nodaro_cloud_connection", value: { clientId: "c", clientSecret: "s" }, updated_at: "2026-01-01" },
  { key: "nodaro_provider_prefs", value: { scope: "all", precedence: "local" }, updated_at: "2026-01-01" },
  { key: "notify_digest_enabled", value: true, updated_at: "2026-01-01" },
  { key: "provider_key_overrides", value: { kie: false }, updated_at: "2026-01-01" },
  { key: "provider_safety_overrides", value: { kie: {} }, updated_at: "2026-01-01" },
  { key: "service_margin_percent", value: { "seedance-2": 30 }, updated_at: "2026-01-01" },
  { key: "video_route_listing", value: { on: true }, updated_at: "2026-01-01" },
  { key: "video_route_policy:production", value: { mode: "exclusive" }, updated_at: "2026-01-01" },
]

const KEPT = ["content_check_replacements_applied", "copilot_enabled", "lanes_enforced", "notify_digest_enabled"]
const DEFAULTS = { welcome_email_optin_off_countries: expect.any(Array) }

let app: FastifyInstance

async function build(hidden: boolean): Promise<void> {
  if (hidden) process.env.HIDE_PROVIDER_DETAILS = "true"
  else delete process.env.HIDE_PROVIDER_DETAILS
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const query = req.query as Record<string, string | undefined>
    const body = req.body as Record<string, unknown> | undefined
    const userId = query?.userId ?? (body?.userId as string | undefined)
    if (userId) req.userId = userId
  })
  await app.register(async (instance) => { await adminSettingsRoutes(instance) })
  await app.ready()
}

function serveAllRows(): void {
  const order = vi.fn().mockResolvedValue({ data: ROWS, error: null })
  vi.mocked(supabase.from).mockReturnValue({ select: vi.fn().mockReturnValue({ order }) } as never)
}

function serveOneRow(row: { key: string; value: unknown; updated_at: string } | null): void {
  const single = vi.fn().mockResolvedValue(row ? { data: row, error: null } : { data: null, error: { code: "PGRST116", message: "not found" } })
  vi.mocked(supabase.from).mockReturnValue({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single }) }) } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(checkIsAdmin).mockResolvedValue(true)
})

afterEach(async () => {
  await app.close()
  restore()
})

describe("GET /v1/admin/settings", () => {
  it("unset: every row, in the order read, and the defaults", async () => {
    await build(false)
    serveAllRows()
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings?userId=admin-1" })
    expect(res.statusCode).toBe(200)
    expect(Object.keys(res.json().settings)).toEqual(ROWS.map((r) => r.key))
    expect(res.json()).toEqual({ settings: Object.fromEntries(ROWS.map((r) => [r.key, r.value])), defaults: DEFAULTS })
  })

  it("hidden: the provider, cost and routing settings are left out; the rest as when shown", async () => {
    await build(true)
    serveAllRows()
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings?userId=admin-1" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ settings: Object.fromEntries(ROWS.filter((r) => KEPT.includes(r.key)).map((r) => [r.key, r.value])), defaults: DEFAULTS })
    expect(res.body).not.toContain("kie")
  })
})

describe("GET /v1/admin/settings/:key", () => {
  it("unset: a provider setting is served", async () => {
    await build(false)
    serveOneRow({ key: "ai_provider", value: "kie", updated_at: "2026-01-01" })
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings/ai_provider?userId=admin-1" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ key: "ai_provider", value: "kie", updatedAt: "2026-01-01" })
  })

  it("hidden: a provider setting answers as one that does not exist, without reading it", async () => {
    await build(true)
    serveOneRow(null)
    const missing = await app.inject({ method: "GET", url: "/v1/admin/settings/no_such_setting?userId=admin-1" })
    vi.mocked(supabase.from).mockClear()
    for (const key of ["ai_provider", "cost_markup_percent", "video_route_policy:production", "content_check_settings:production"]) {
      const res = await app.inject({ method: "GET", url: `/v1/admin/settings/${encodeURIComponent(key)}?userId=admin-1` })
      expect(res.statusCode, key).toBe(404)
      expect(res.json(), key).toEqual({ error: { code: "not_found", message: `Setting '${key}' not found` } })
    }
    expect(missing.json()).toEqual({ error: { code: "not_found", message: "Setting 'no_such_setting' not found" } })
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("hidden: a setting that stays is served as before", async () => {
    await build(true)
    serveOneRow({ key: "copilot_enabled", value: true, updated_at: "2026-01-01" })
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings/copilot_enabled?userId=admin-1" })
    expect(res.json()).toEqual({ key: "copilot_enabled", value: true, updatedAt: "2026-01-01" })
  })
})

describe("PUT /v1/admin/settings/:key", () => {
  it("unset: a provider setting is validated as before", async () => {
    await build(false)
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/ai_provider", payload: { value: "other", userId: "admin-1" } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: { code: "validation_error", message: "ai_provider must be 'kie'" } })
  })

  it("hidden: a provider setting answers as one that does not exist, before its value is looked at, and nothing is written", async () => {
    await build(true)
    for (const [key, value] of [["ai_provider", "other"], ["cost_markup_percent", -5], ["provider_safety_overrides", {}], ["video_route_listing", 1]] as const) {
      const res = await app.inject({ method: "PUT", url: `/v1/admin/settings/${key}`, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, key).toBe(404)
      expect(res.json(), key).toEqual({ error: { code: "not_found", message: `Setting '${key}' not found` } })
    }
    const noValue = await app.inject({ method: "PUT", url: "/v1/admin/settings/service_margin_percent", payload: { userId: "admin-1" } })
    expect(noValue.statusCode).toBe(404)
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("hidden: a valid value of a setting that tells cost or margin is refused as a setting that does not exist, and nothing is written", async () => {
    await build(true)
    for (const [key, value] of [["cost_markup_percent", 25], ["service_margin_percent", { video: 30 }], ["cost_shortfall_auto_pause_enabled", false]] as const) {
      const res = await app.inject({ method: "PUT", url: `/v1/admin/settings/${key}`, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, key).toBe(404)
      expect(res.json(), key).toEqual({ error: { code: "not_found", message: `Setting '${key}' not found` } })
    }
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
