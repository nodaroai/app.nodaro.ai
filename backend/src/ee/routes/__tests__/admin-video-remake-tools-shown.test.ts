import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `/v1/admin/video-remake/tools-shown`: what Nodaro Tools shows per environment. Admin-only; GET answers every id, and
 * per recorded environment what it shows (the default until saved) and what is offered there; PUT writes its own row
 * alone (never `video_remake_offer`), refuses an environment no engine recorded, clears the cache and audits.
 */
const h = vi.hoisted(() => ({ rows: {} as Record<string, unknown>, upserts: [] as { key: string; value: unknown }[], audits: [] as Record<string, unknown>[], admin: true, invalidated: 0 }))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "admin_actions") return { insert: async (row: Record<string, unknown>) => (h.audits.push(row), { error: null }) }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      let wanted = ""
      const chain = {
        select: () => chain,
        eq: (_c: string, key: string) => ((wanted = key), chain),
        maybeSingle: async () => ({ data: wanted in h.rows ? { value: h.rows[wanted] } : null, error: null }),
        upsert: async (row: { key: string; value: unknown }) => {
          h.upserts.push(row)
          h.rows[row.key] = row.value
          return { error: null }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/app-settings.js")>()),
  invalidateSettingsCache: () => void h.invalidated++,
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: async () => h.admin }))
const CS = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p"], trendRun: true, engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave"], choices: ["nodaro-wave-prime"] }
vi.mock("../../lib/engine-environments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/engine-environments.js")>()),
  listEngineEnvironments: async () => ["staging", "production"].map((env) => ({ env, pluginBuildId: null, supports: { castSwap: CS }, updatedAt: "2026-12-01T00:00:00.000Z" })),
}))

const { registerVideoRemakeToolsShownRoutes, VIDEO_REMAKE_TOOLS_SHOWN_AUDIT_TARGET } = await import("../admin-video-remake-tools-shown.js")

const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const URL = "/v1/admin/video-remake/tools-shown"
const headers = { "x-user": ADMIN }
let app: FastifyInstance

beforeEach(async () => {
  h.rows = { video_remake_offer: { "nodaro-wave": { environments: ["staging", "production"] }, "nodaro-wave-prime": { environments: ["staging"] } } }
  h.upserts = []
  h.audits = []
  h.admin = true
  h.invalidated = 0
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  app.register(async (child) => registerVideoRemakeToolsShownRoutes(child))
  await app.ready()
})

const put = (shown: unknown) => app.inject({ method: "PUT", url: URL, headers, payload: { shown } })

describe("/v1/admin/video-remake/tools-shown", () => {
  it("is admin-only", async () => {
    h.admin = false
    expect((await app.inject({ method: "GET", url: URL, headers })).statusCode).toBe(403)
    expect((await put({ staging: ["nodaro-wave"] })).statusCode).toBe(403)
    expect(h.upserts).toEqual([])
  })

  it("answers every id, and Nodaro Wave alone shown until saved", async () => {
    const { data } = (await app.inject({ method: "GET", url: URL, headers })).json()
    expect(data.ids.map((entry: { id: string }) => entry.id).sort()).toEqual(
      ["nodaro-prism", "nodaro-prism-flash", "nodaro-pulse", "nodaro-pulse-flash", "nodaro-wave", "nodaro-wave-prime"],
    )
    expect(data.environments.map((env: { id: string; shown: string[] }) => [env.id, env.shown])).toEqual([["staging", ["nodaro-wave"]], ["production", ["nodaro-wave"]]])
    expect(data.environments[0].offered["nodaro-wave-prime"]).toBe(true)
    expect(data.environments[1].offered["nodaro-wave-prime"]).toBe(false)
  })

  it("saves its own row alone, audited, and answers the new view", async () => {
    const shown = { staging: ["nodaro-prism", "nodaro-wave"] }
    const res = await put(shown)
    expect(res.statusCode).toBe(200)
    expect(h.upserts).toEqual([expect.objectContaining({ key: "video_remake_tools_shown", value: shown, updated_by: ADMIN })])
    expect(h.invalidated).toBe(1)
    expect(h.audits).toEqual([expect.objectContaining({ action: "update_video_remake_tools_shown", target_id: VIDEO_REMAKE_TOOLS_SHOWN_AUDIT_TARGET })])
    expect(res.json().data.environments.map((env: { shown: string[] }) => env.shown)).toEqual([["nodaro-prism", "nodaro-wave"], ["nodaro-wave"]])
  })

  it("refuses an environment no engine recorded, and an environment with no engine, writing nothing", async () => {
    for (const shown of [{ nowhere: ["nodaro-wave"] }, { staging: [] }, { staging: ["nodaro-wave-prime"] }]) {
      expect((await put(shown)).statusCode, JSON.stringify(shown)).toBe(400)
    }
    expect(h.upserts).toEqual([])
  })
})
