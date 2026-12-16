import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `/v1/admin/video-remake/offer`: where Video Remake offers its `listed`
 * engines and choices (Nodaro Wave, Nodaro Wave Prime), per environment.
 *
 * What must hold:
 *  - both routes are admin-only;
 *  - GET answers the saved row (`{}` until saved), the listed ids with their
 *    names and types, and every recorded environment with whether its
 *    engine package runs each id (an engine among its `engines`, a choice in
 *    its `castSwap.choices`; an older package: none);
 *  - PUT is strict: an id that is not listed, an environment no engine
 *    recorded, or a malformed entry is 400 and writes nothing; a save
 *    upserts the row, clears the settings cache, audits before and after,
 *    and answers the same view as GET;
 *  - it is NOT a section of the stored settings sets: loading or saving a
 *    set never changes where an engine is offered.
 */
const h = vi.hoisted(() => ({
  row: null as { value: unknown } | null,
  upserts: [] as unknown[],
  audits: [] as Record<string, unknown>[],
  admin: true,
  invalidated: 0,
  envs: [] as { env: string; pluginBuildId: string | null; supports: Record<string, unknown>; updatedAt: string }[],
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "admin_actions") {
        return { insert: async (row: Record<string, unknown>) => (h.audits.push(row), { error: null }) }
      }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      const chain = {
        select: () => chain,
        eq: (_c: string, key: string) => (expect(key).toBe("video_remake_offer"), chain),
        maybeSingle: async () => ({ data: h.row, error: null }),
        upsert: async (row: { key: string; value: unknown }, opts: unknown) => {
          expect(row.key).toBe("video_remake_offer")
          expect(opts).toEqual({ onConflict: "key" })
          h.upserts.push(row)
          h.row = { value: row.value }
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
vi.mock("../../lib/engine-environments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/engine-environments.js")>()),
  listEngineEnvironments: async () => h.envs,
}))

const { registerVideoRemakeOfferRoutes, VIDEO_REMAKE_OFFER_AUDIT_TARGET } = await import("../admin-video-remake-offer.js")
const { NODARO_MOTION_SETTINGS_SECTIONS } = await import("../admin-nodaro-motion.js")

const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const as = { "x-user": ADMIN }
const URL = "/v1/admin/video-remake/offer"
const CS = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p" as const], trendRun: true }
const envRow = (env: string, castSwap: Record<string, unknown> | undefined) => ({
  env,
  pluginBuildId: null,
  supports: castSwap ? { castSwap: { ...CS, ...castSwap } } : {},
  updatedAt: "2026-12-01T00:00:00.000Z",
})
const IDS = [
  { id: "nodaro-wave", name: "Nodaro Wave", type: "engine" },
  { id: "nodaro-wave-prime", name: "Nodaro Wave Prime", type: "choice" },
]

let app: FastifyInstance

beforeEach(async () => {
  h.row = null
  h.upserts = []
  h.audits = []
  h.admin = true
  h.invalidated = 0
  h.envs = [
    envRow("production", { engines: ["nodaro-prism", "nodaro-pulse", "seedance-2-5", "kling-4"] }),
    envRow("staging", { engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave", "seedance-2-5", "kling-4", "happywan"], choices: ["nodaro-wave-prime"] }),
    envRow("preview", { engines: ["happywan"] }),
    envRow("old", undefined),
  ]
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  app.register(async (child) => registerVideoRemakeOfferRoutes(child))
  await app.ready()
})

const put = (offer: unknown, headers: Record<string, string> = as) => app.inject({ method: "PUT", url: URL, headers, payload: { offer } })

/** Per recorded environment, whether its package runs each engine and choice id (Nodaro Prism runs wherever one is loaded). */
const runs = (pulse: boolean, wave: boolean, prime: boolean) => ({
  "nodaro-prism": true,
  "nodaro-pulse": pulse,
  "nodaro-wave": wave,
  "nodaro-prism-flash": false,
  "nodaro-pulse-flash": false,
  "nodaro-wave-prime": prime,
})
const ENVIRONMENTS = [
  { id: "production", runs: runs(true, false, false) },
  { id: "staging", runs: runs(true, true, true) },
  { id: "preview", runs: runs(false, true, false) },
  { id: "old", runs: runs(false, false, false) },
]

describe("GET /v1/admin/video-remake/offer", () => {
  it("is admin-only", async () => {
    expect((await app.inject({ method: "GET", url: URL })).statusCode).toBe(401)
    h.admin = false
    expect((await app.inject({ method: "GET", url: URL, headers: as })).statusCode).toBe(403)
  })

  it("answers no offer until saved, the listed ids, and what each recorded environment's package runs", async () => {
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { offer: {}, ids: IDS, environments: ENVIRONMENTS } })
  })

  it("answers the saved row, an entry it cannot read dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      h.row = { value: { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": "on" } }
      expect((await app.inject({ method: "GET", url: URL, headers: as })).json().data.offer).toEqual({ "nodaro-wave": { environments: ["staging"] } })
    } finally {
      warn.mockRestore()
    }
  })
})

describe("PUT /v1/admin/video-remake/offer", () => {
  it("is admin-only, and writes nothing for a non-admin", async () => {
    h.admin = false
    expect((await put({ "nodaro-wave": { environments: ["staging"] } })).statusCode).toBe(403)
    expect(h.upserts).toEqual([])
  })

  it("saves the row, clears the settings cache, audits before and after, and answers the view", async () => {
    h.row = { value: { "nodaro-wave": { environments: ["production"] } } }
    const offer = { "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging"] } }
    const res = await put(offer)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { offer, ids: IDS, environments: ENVIRONMENTS } })
    expect(h.upserts).toEqual([expect.objectContaining({ key: "video_remake_offer", value: offer, updated_by: ADMIN })])
    expect(h.invalidated).toBe(1)
    expect(h.audits).toEqual([
      expect.objectContaining({
        admin_user_id: ADMIN,
        action: "update_video_remake_offer",
        target_type: "app_setting",
        target_id: VIDEO_REMAKE_OFFER_AUDIT_TARGET,
        payload: { key: "video_remake_offer", before: { "nodaro-wave": { environments: ["production"] } }, after: offer },
      }),
    ])
  })

  it("refuses an id that is not listed, an environment no engine recorded, and a malformed entry, writing nothing", async () => {
    for (const offer of [
      { "nodaro-prism": { environments: ["staging"] } },
      { "nodaro-prism-flash": { environments: ["staging"] } },
      { happywan: { environments: ["staging"] } },
      { "nodaro-wave": { environments: ["nowhere"] } },
      { "nodaro-wave": { environments: "staging" } },
      { "nodaro-wave": { environments: ["staging"], also: true } },
      "on",
      null,
    ]) {
      const res = await put(offer)
      expect(res.statusCode, JSON.stringify(offer)).toBe(400)
      expect(res.json().error.code, JSON.stringify(offer)).toBe("validation_error")
    }
    expect(h.upserts).toEqual([])
    expect(h.audits).toEqual([])
    expect(h.invalidated).toBe(0)
  })

  it("keeps an environment the row already lists for an id, even one no engine reports any more, until it is unticked", async () => {
    h.row = { value: { "nodaro-wave": { environments: ["retired"] } } }
    const kept = await put({ "nodaro-wave": { environments: ["retired", "staging"] } })
    expect(kept.statusCode).toBe(200)
    expect(kept.json().data.offer).toEqual({ "nodaro-wave": { environments: ["retired", "staging"] } })
    // Not for another id: an environment is kept only where it was already listed.
    expect((await put({ "nodaro-wave": { environments: ["retired"] }, "nodaro-wave-prime": { environments: ["retired"] } })).statusCode).toBe(400)
    // Unticked, it goes.
    const unticked = await put({ "nodaro-wave": { environments: ["staging"] } })
    expect(unticked.json().data.offer).toEqual({ "nodaro-wave": { environments: ["staging"] } })
    expect((await put({ "nodaro-wave": { environments: ["retired"] } })).statusCode).toBe(400)
  })

  it("is no section of the stored settings sets", () => {
    expect(NODARO_MOTION_SETTINGS_SECTIONS.map((s) => s.path)).not.toContain(URL)
  })
})
