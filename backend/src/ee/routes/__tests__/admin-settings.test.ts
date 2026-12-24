import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return { supabase: { from: mockFrom } }
})

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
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

// We need to mock require-admin properly - it imports checkIsAdmin
vi.mock("@/ee/middleware/require-admin.js", async () => {
  const { checkIsAdmin } = await import("@/lib/admin-check.js")
  return {
    requireAdmin: async (req: any, reply: any) => {
      const userId = req.userId
      if (!userId) {
        reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
        return
      }
      const isAdmin = await checkIsAdmin(userId)
      if (!isAdmin) {
        reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
        return
      }
    },
  }
})

import { adminSettingsRoutes } from "../admin-settings.js"
import { supabase } from "../../../lib/supabase.js"
import { checkIsAdmin } from "../../../lib/admin-check.js"
import { invalidateSettingsCache } from "../../../lib/app-settings.js"

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(checkIsAdmin).mockResolvedValue(true)

  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const query = req.query as Record<string, string | undefined>
    const body = req.body as Record<string, unknown> | undefined
    const userId = query?.userId ?? (body?.userId as string | undefined)
    if (userId) {
      req.userId = userId
      req.userRole = undefined
    }
  })
  await app.register(async (instance) => { await adminSettingsRoutes(instance) })
  await app.ready()
})

afterEach(async () => { await app.close() })

describe("GET /v1/admin/settings", () => {
  it("returns 401 when no userId", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings" })
    expect(res.statusCode).toBe(401)
  })

  it("returns 403 when user is not admin", async () => {
    vi.mocked(checkIsAdmin).mockResolvedValueOnce(false)
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings?userId=user-1" })
    expect(res.statusCode).toBe(403)
  })

  it("returns 200 with settings object", async () => {
    const mockOrder = vi.fn().mockResolvedValue({
      data: [
        { key: "ai_provider", value: "kie", updated_at: "2024-01-01" },
        { key: "cost_markup_percent", value: 25, updated_at: "2024-01-01" },
      ],
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ order: mockOrder })
    vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as never)

    const res = await app.inject({ method: "GET", url: "/v1/admin/settings?userId=admin-1" })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.settings.ai_provider).toBe("kie")
    expect(body.settings.cost_markup_percent).toBe(25)
  })

  it("returns 500 on DB error", async () => {
    const mockOrder = vi.fn().mockResolvedValue({ data: null, error: { message: "DB error" } })
    const mockSelect = vi.fn().mockReturnValue({ order: mockOrder })
    vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as never)

    const res = await app.inject({ method: "GET", url: "/v1/admin/settings?userId=admin-1" })
    expect(res.statusCode).toBe(500)
  })
})

describe("GET /v1/admin/settings/:key", () => {
  it("returns 404 when key not found (PGRST116)", async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116", message: "not found" } })
    const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
    const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
    vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as never)

    const res = await app.inject({ method: "GET", url: "/v1/admin/settings/nonexistent?userId=admin-1" })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 200 with key value", async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { key: "ai_provider", value: "kie", updated_at: "2024-01-01" },
      error: null,
    })
    const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
    const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
    vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as never)

    const res = await app.inject({ method: "GET", url: "/v1/admin/settings/ai_provider?userId=admin-1" })
    expect(res.statusCode).toBe(200)
    expect(res.json().key).toBe("ai_provider")
    expect(res.json().value).toBe("kie")
  })

  it("returns 500 on DB error", async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: null, error: { code: "OTHER", message: "DB error" } })
    const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
    const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
    vi.mocked(supabase.from).mockReturnValue({ select: mockSelect } as never)

    const res = await app.inject({ method: "GET", url: "/v1/admin/settings/test?userId=admin-1" })
    expect(res.statusCode).toBe(500)
  })
})

describe("PUT /v1/admin/settings/:key", () => {
  it("returns 400 when ai_provider value is invalid", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/ai_provider",
      payload: { value: "invalid_provider", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("ai_provider")
  })

  it("returns 400 when cost_markup_percent is negative", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/cost_markup_percent",
      payload: { value: -5, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("cost_markup_percent")
  })

  it("returns 400 when cost_markup_percent exceeds 500", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/cost_markup_percent",
      payload: { value: 501, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
  })

  it("returns 400 when service_margin_percent is not an object", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/service_margin_percent",
      payload: { value: ["svc"], userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("service_margin_percent")
  })

  it("returns 400 when a service margin percent is out of range or its prefix empty", async () => {
    for (const value of [{ svc: -1 }, { svc: 501 }, { svc: Number.NaN }, { "  ": 20 }, { svc: "20" }]) {
      const res = await app.inject({
        method: "PUT", url: "/v1/admin/settings/service_margin_percent",
        payload: { value, userId: "admin-1" },
      })
      expect(res.statusCode).toBe(400)
    }
  })

  it("returns 200 and invalidates cache on successful upsert", async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { key: "ai_provider", value: "kie", updated_at: "2024-01-01" },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockUpsert = vi.fn().mockReturnValue({ select: mockSelect })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)

    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/ai_provider",
      payload: { value: "kie", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().value).toBe("kie")
    expect(invalidateSettingsCache).toHaveBeenCalled()
  })

  it("returns 500 on DB error", async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: null, error: { message: "DB error" } })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockUpsert = vi.fn().mockReturnValue({ select: mockSelect })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)

    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/test_key",
      payload: { value: "test_value", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(500)
  })

  it("accepts valid ai_provider values", async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { key: "ai_provider", value: "kie", updated_at: "2024-01-01" },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockUpsert = vi.fn().mockReturnValue({ select: mockSelect })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)

    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/ai_provider",
      payload: { value: "kie", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(200)
  })
})

describe("PUT /v1/admin/settings/copilot_enabled — the runtime kill switch", () => {
  // The one setting where a wrong TYPE is dangerous: routes/copilot.ts reads
  // it and stops serving turns when it is `false`. A non-boolean written here
  // would be read tolerantly as "on", and the emergency stop would silently
  // not work — the one failure an emergency stop cannot have.
  it("rejects a non-boolean before it can reach the row", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_enabled",
      payload: { value: "off", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("copilot_enabled")
  })

  it("writes a boolean and invalidates the cache so it takes effect", async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { key: "copilot_enabled", value: false, updated_at: "2026-08-26" },
      error: null,
    })
    const mockSelect = vi.fn().mockReturnValue({ single: mockSingle })
    const mockUpsert = vi.fn().mockReturnValue({ select: mockSelect })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)

    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_enabled",
      payload: { value: false, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().value).toBe(false)
    // Without this, the running process keeps the old value for up to a
    // minute — an eternity in an incident.
    expect(invalidateSettingsCache).toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings/cost_shortfall_auto_pause_enabled", () => {
  // Read as "on" unless a boolean is stored: a non-boolean would leave the
  // automatic pause on while the admin believed it off.
  it("rejects a non-boolean", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/cost_shortfall_auto_pause_enabled",
      payload: { value: "off", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("cost_shortfall_auto_pause_enabled")
  })
})

describe("PUT /v1/admin/settings — the video route's switches have their own route", () => {
  // A whole row with one malformed entry reads as never saved (every switch off), so the rows are
  // written only by the route that validates them against the switchable pairs.
  it.each(["video_route_task_types", "video_route_retry"])("refuses %s and names the switches route", async (key) => {
    const res = await app.inject({
      method: "PUT", url: `/v1/admin/settings/${key}`,
      payload: { value: { environments: ["staging"] }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("/v1/admin/video-routes/switches")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — concurrency lane keys have their own routes", () => {
  // The switch is a map keyed by runtime environment: a write here would
  // replace the whole map (one environment erasing the other's key) and skip
  // the preconditions and the wake on off. The waiting limits have ranges.
  it("refuses lanes_enforced and names the lanes switch route", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/lanes_enforced",
      payload: { value: { production: true }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("/v1/admin/lanes/enforced")
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it.each(["lane_queue_timeout_minutes", "lane_live_wait_minutes"])("refuses %s and names the lane settings route", async (key) => {
    const res = await app.inject({
      method: "PUT", url: `/v1/admin/settings/${key}`,
      payload: { value: 30, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("/v1/admin/lanes/settings")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — the repeat-infringer policy has its own route", () => {
  // Its route validates the ladder, audits what it replaced, and is an
  // administrator's in the app; a write here would skip all three.
  it("refuses rights_repeat_infringer_policy and names its route", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/rights_repeat_infringer_policy",
      payload: { value: { windowMonths: 1, steps: [] }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe("rights_repeat_infringer_policy is set through PUT /v1/admin/repeat-infringer-policy")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — where Video Remake offers its engines has its own route", () => {
  // Its route takes listed ids and recorded environments only, and audits what it replaced.
  it.each(["form", "api", "mcp"])("keeps the %s selection on its validated, audited route", async (surface) => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/video_remake_" + surface + "_start",
      payload: { value: { engine: "nodaro-pulse", style: "motion" }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("PUT /v1/admin/video-remake/form-start")
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("refuses video_remake_tools_shown and names its route", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/video_remake_tools_shown",
      payload: { value: { production: ["nodaro-wave"] }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe("video_remake_tools_shown is set through PUT /v1/admin/video-remake/tools-shown")
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("refuses video_remake_offer and names its route", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/video_remake_offer",
      payload: { value: { "nodaro-wave": { environments: ["production"] } }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe("video_remake_offer is set through PUT /v1/admin/video-remake/offer")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — the content check's settings have their own route", () => {
  // One row per environment, so the refusal is by the keys' shared prefix. Its route
  // validates against the installed checker, pins the version, and audits before the change.
  it.each(["content_check_settings:production", "content_check_settings:staging"])("refuses %s and names its route", async (key) => {
    const res = await app.inject({
      method: "PUT", url: `/v1/admin/settings/${encodeURIComponent(key)}`,
      payload: { value: { request: "record", result: "record", suppliers: { alternateRoute: true, fal: true, replicate: true }, checker: {} }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe(`${key} is set through PUT /v1/admin/content-check/settings`)
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — the database's mark of a hook saved in a mode that sends answered texts", () => {
  // Written only by the content check's save, and never cleared: no generic write sets or unsets it.
  it.each([true, false])("refuses it (value %s) and names the content check's route", async (value) => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/content_check_replacements_applied",
      payload: { value, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe("content_check_replacements_applied is set through PUT /v1/admin/content-check/settings")
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — copilot tier controls", () => {
  it("rejects a default tier outside the ladder", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_default_tier",
      payload: { value: "ultra", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("copilot_default_tier")
  })

  it("accepts a valid default tier", async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: { key: "copilot_default_tier", value: "premium", updated_at: "x" }, error: null })
    const mockUpsert = vi.fn().mockReturnValue({ select: () => ({ single: mockSingle }) })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_default_tier",
      payload: { value: "premium", userId: "admin-1" },
    })
    expect(res.statusCode).toBe(200)
  })

  it("rejects tier caps that are not a tier->numbers map", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_tier_caps",
      payload: { value: { premium: { maxIterations: "lots" } }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
  })

  it("rejects an unknown tier key in the caps map", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_tier_caps",
      payload: { value: { ultra: { maxIterations: 5 } }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
  })

  it("accepts a well-formed caps map", async () => {
    const mockSingle = vi.fn().mockResolvedValue({ data: { key: "copilot_tier_caps", value: {}, updated_at: "x" }, error: null })
    const mockUpsert = vi.fn().mockReturnValue({ select: () => ({ single: mockSingle }) })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/copilot_tier_caps",
      payload: { value: { premium: { maxIterations: 20, maxToolCalls: 40, wallClockMinutes: 13 } }, userId: "admin-1" },
    })
    expect(res.statusCode).toBe(200)
  })
})

describe("PUT /v1/admin/settings/model_maker_logos — the makers whose mark this deployment publishes", () => {
  it("refuses a value that is not a list of maker ids, before it reaches the row", async () => {
    for (const value of ["google", { google: true }, ["google", 3]]) {
      const res = await app.inject({
        method: "PUT", url: "/v1/admin/settings/model_maker_logos",
        payload: { value, userId: "admin-1" },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain("model_maker_logos")
    }
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("refuses an id that names no maker, and says which", async () => {
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/model_maker_logos",
      payload: { value: ["google", "acme"], userId: "admin-1" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("acme")
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("writes a list of known maker ids and invalidates the settings cache", async () => {
    const mockSingle = vi.fn().mockResolvedValue({
      data: { key: "model_maker_logos", value: ["google", "openai"], updated_at: "2026-10-15" },
      error: null,
    })
    const mockUpsert = vi.fn().mockReturnValue({ select: () => ({ single: mockSingle }) })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)
    const res = await app.inject({
      method: "PUT", url: "/v1/admin/settings/model_maker_logos",
      payload: { value: ["google", "openai"], userId: "admin-1" },
    })
    expect(res.statusCode).toBe(200)
    expect(mockUpsert.mock.calls[0]?.[0]).toMatchObject({ key: "model_maker_logos", value: ["google", "openai"] })
    expect(invalidateSettingsCache).toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings — consent knobs", () => {
  const upsertOk = (key: string, value: unknown) => {
    const mockSingle = vi.fn().mockResolvedValue({ data: { key, value, updated_at: "x" }, error: null })
    const mockUpsert = vi.fn().mockReturnValue({ select: () => ({ single: mockSingle }) })
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never)
  }

  it("rejects consent_enabled that is not a boolean", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_enabled", payload: { value: "on", userId: "admin-1" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain("consent_enabled")
  })

  it("rejects consent_cadence_hours out of range", async () => {
    for (const value of [0, -1, 9000]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_cadence_hours", payload: { value, userId: "admin-1" } })
      expect(res.statusCode).toBe(400)
    }
  })

  it("rejects consent_max_asks that is not an integer in range", async () => {
    for (const value of [0, 2.5, 51]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_max_asks", payload: { value, userId: "admin-1" } })
      expect(res.statusCode).toBe(400)
    }
  })

  it("rejects an unknown consent_login_definition", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_login_definition", payload: { value: "weekly", userId: "admin-1" } })
    expect(res.statusCode).toBe(400)
  })

  it("rejects empty or oversized consent_text", async () => {
    for (const value of ["", "   ", "x".repeat(501)]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_text", payload: { value, userId: "admin-1" } })
      expect(res.statusCode).toBe(400)
    }
  })

  it("rejects consent_version below 1", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_version", payload: { value: 0, userId: "admin-1" } })
    expect(res.statusCode).toBe(400)
  })

  it("accepts a valid consent_max_asks and invalidates the cache", async () => {
    upsertOk("consent_max_asks", 8)
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/consent_max_asks", payload: { value: 8, userId: "admin-1" } })
    expect(res.statusCode).toBe(200)
    expect(res.json().value).toBe(8)
    expect(invalidateSettingsCache).toHaveBeenCalled()
  })
})

describe("PUT /v1/admin/settings/welcome_email_optin_off_countries — where the email box starts unticked", () => {
  const URL = "/v1/admin/settings/welcome_email_optin_off_countries"
  const upsertOk = (value: unknown) => {
    const single = vi.fn().mockResolvedValue({ data: { key: "welcome_email_optin_off_countries", value, updated_at: "2026-11-30" }, error: null })
    vi.mocked(supabase.from).mockReturnValue({ upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }) } as never)
  }

  // A country the reader could not take would be ticked by default: every
  // entry is refused unless it is a two-letter code.
  it("refuses anything but a list of two-letter codes, and an empty list", async () => {
    for (const value of ["DE", ["Germany"], ["DE", ""], [1], { DE: true }, []]) {
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(400)
      expect(res.json().error.message).toContain("welcome_email_optin_off_countries")
    }
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("writes a list of codes", async () => {
    for (const value of [["DE", "gb"], ["US"]]) {
      upsertOk(value)
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(200)
      expect(invalidateSettingsCache).toHaveBeenCalled()
    }
  })
})

describe("PUT /v1/admin/settings/site_steps_unique_periods — different browsers per week and month", () => {
  const URL = "/v1/admin/settings/site_steps_unique_periods"

  it("takes true or false, and nothing else", async () => {
    for (const value of ["true", 1, ["*"]]) {
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(400)
      expect(res.json().error.message).toContain("site_steps_unique_periods")
    }
    expect(supabase.from).not.toHaveBeenCalled()
    for (const value of [true, false]) {
      const single = vi.fn().mockResolvedValue({ data: { key: "site_steps_unique_periods", value, updated_at: "2026-12-07" }, error: null })
      vi.mocked(supabase.from).mockReturnValue({ upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }) } as never)
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(200)
    }
  })
})

describe("PUT /v1/admin/settings/metered_sweep_return_unknown_cost — the live sweep's return of a hold whose cost was never recorded", () => {
  const URL = "/v1/admin/settings/metered_sweep_return_unknown_cost"

  it("takes true or false, and nothing else (a typo would silently stay off)", async () => {
    for (const value of ["true", 1, "on"]) {
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(400)
      expect(res.json().error.message).toContain("metered_sweep_return_unknown_cost")
    }
    expect(supabase.from).not.toHaveBeenCalled()
    for (const value of [true, false]) {
      const single = vi.fn().mockResolvedValue({ data: { key: "metered_sweep_return_unknown_cost", value, updated_at: "2026-12-14" }, error: null })
      vi.mocked(supabase.from).mockReturnValue({ upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }) } as never)
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(200)
      expect(invalidateSettingsCache).toHaveBeenCalled()
    }
  })
})

describe("PUT /v1/admin/settings/site_steps_off_countries — where the visitor steps are not counted", () => {
  const URL = "/v1/admin/settings/site_steps_off_countries"

  it("refuses anything the reader would not take as written", async () => {
    for (const value of ["DE", ["Germany"], ["DE", ""], [1], { DE: true }]) {
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(400)
      expect(res.json().error.message).toContain("site_steps_off_countries")
    }
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it("writes a list of codes, every place, or none", async () => {
    for (const value of [["DE", "gb"], ["*"], []]) {
      const single = vi.fn().mockResolvedValue({ data: { key: "site_steps_off_countries", value, updated_at: "2026-12-01" }, error: null })
      vi.mocked(supabase.from).mockReturnValue({ upsert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }) } as never)
      const res = await app.inject({ method: "PUT", url: URL, payload: { value, userId: "admin-1" } })
      expect(res.statusCode, JSON.stringify(value)).toBe(200)
    }
  })
})

describe("GET /v1/admin/settings — the built-in values a setting starts from", () => {
  it("names the built-in country list, so the admin field starts from the real list", async () => {
    vi.mocked(supabase.from).mockReturnValue({ select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) } as never)
    const res = await app.inject({ method: "GET", url: "/v1/admin/settings?userId=admin-1" })
    expect(res.statusCode).toBe(200)
    const builtIn = res.json().defaults.welcome_email_optin_off_countries as string[]
    for (const country of ["DE", "FR", "GB", "CH", "BR", "TR", "IL", "CA", "AU"]) expect(builtIn).toContain(country)
    expect(builtIn).not.toContain("US")
  })
})

describe("signup credit controls", () => {
  it.each([-1, 1.5, "500", true, 1e17])("rejects invalid monthly limit %s", async (value) => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/signup_grant_monthly_limit", payload: { value, userId: "admin-1" } })
    expect(res.statusCode).toBe(400)
  })
  it("rejects a string as the master switch", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/settings/signup_grant_enabled", payload: { value: "false", userId: "admin-1" } })
    expect(res.statusCode).toBe(400)
  })
})
