import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"

/**
 * `/v1/admin/video-remake/defaults` and Nodaro Wave: the admin view lists
 * EVERY engine (Nodaro Wave included, whether or not this deployment offers it
 * or its package runs it), since a page that hid an engine would erase its saved
 * entry on save; a stored row with a Wave entry, one without it and one with
 * a key no engine has all read without throwing; the save takes a Wave entry.
 */
const h = vi.hoisted(() => ({ row: null as { value: unknown } | null, upserts: [] as { key: string; value: unknown }[], admin: true }))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table === "admin_actions") return { insert: async () => ({ error: null }) }
      if (table !== "app_settings") throw new Error(`unexpected table ${table}`)
      const chain = {
        select: () => chain,
        eq: (_c: string, key: string) => {
          expect(["video_remake_defaults", "video_remake_form_start", "video_remake_api_start", "video_remake_mcp_start"]).toContain(key)
          return { maybeSingle: async () => ({ data: key === "video_remake_defaults" ? h.row : null, error: null }) }
        },
        upsert: async (row: { key: string; value: unknown }) => {
          h.upserts.push(row)
          if (row.key === "video_remake_defaults") h.row = { value: row.value }
          return { error: null }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/app-settings.js")>()),
  getAppSettings: async () => ({}),
  invalidateSettingsCache: () => undefined,
}))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: async () => h.admin }))

const { NODARO_MOTION_DEFAULTS_SECTION, registerVideoRemakeDefaultsRoutes } = await import("../admin-nodaro-motion-defaults.js")
const { checkSettings } = await import("../../lib/nodaro-motion-settings-sets.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../../lib/private-plugins/supports-registry.js")

const as = { "x-user": "00000000-0000-4000-8000-0000000000ad" }
const URL = "/v1/admin/video-remake/defaults"
const ENGINES = [
  { id: "nodaro-prism", name: "Nodaro Prism" },
  { id: "nodaro-pulse", name: "Nodaro Pulse" },
  { id: "nodaro-wave", name: "Nodaro Wave" },
]

let app: FastifyInstance

beforeEach(async () => {
  h.row = null
  h.upserts = []
  h.admin = true
  // A package from before Nodaro Wave: the page still lists Wave.
  setPluginSupports({ castSwap: { engines: ["nodaro-prism", "nodaro-pulse"] } as never })
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  app.register(async (child) => registerVideoRemakeDefaultsRoutes(child))
  await app.ready()
})

afterEach(() => _resetPluginSupportsForTests())

describe("GET /v1/admin/video-remake/defaults", () => {
  it("lists every engine, Nodaro Wave with its base style, with no row saved", async () => {
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data.engines).toEqual(ENGINES)
    expect(data.defaults).toEqual({ "nodaro-prism": { style: "motion" }, "nodaro-pulse": { style: "precise" }, "nodaro-wave": { style: "precise" } })
  })

  it("names the styles each engine's default may take, Nodaro Wave Precise only (what a save of another refuses)", async () => {
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.json().data.styles).toEqual({
      "nodaro-prism": ["precise", "motion"],
      "nodaro-pulse": ["precise", "motion"],
      "nodaro-wave": ["precise"],
    })
    // Each style named is one a save takes, and Wave's other is refused.
    for (const [engine, styles] of Object.entries(res.json().data.styles as Record<string, string[]>)) {
      for (const style of styles) {
        const put = await app.inject({ method: "PUT", url: URL, headers: as, payload: { defaults: { [engine]: { style } } } })
        expect(put.statusCode, `${engine} ${style}`).toBe(200)
      }
    }
    const refused = await app.inject({ method: "PUT", url: URL, headers: as, payload: { defaults: { "nodaro-wave": { style: "motion" } } } })
    expect(refused.statusCode).toBe(400)
  })

  it("reads waveModes at save time and offers Flex only while it is supported", async () => {
    for (const waveModes of [false, true, false]) {
      setPluginSupports({ castSwap: { waveModes } as never })
      const res = await app.inject({ method: "GET", url: URL, headers: as })
      expect(res.json().data.styles["nodaro-wave"]).toEqual(waveModes ? ["precise", "motion"] : ["precise"])
      const save = await app.inject({ method: "PUT", url: URL, headers: as, payload: { defaults: { "nodaro-wave": { style: "motion" } } } })
      expect(save.statusCode, save.body).toBe(waveModes ? 200 : 400)
    }
  })

  it("names, per engine, the sizes where Quality offers both ways (what the Quality select offers): no Wave selector without waveModes", async () => {
    setPluginSupports({
      castSwap: {
        engines: ["nodaro-prism", "nodaro-pulse", "nodaro-wave"],
        deliveredResolution: true,
        quality: true,
        deliveredResolutions: {
          "nodaro-pulse": [{ size: "720p", native: true }, { size: "1080p", from: "720p", native: true }],
          // A step declared for Wave anyway: Wave has none (it delivers the sizes it makes).
          "nodaro-wave": [{ size: "480p" }, { size: "720p" }, { size: "1080p", from: "720p" }],
        },
        qualityFull: { "nodaro-pulse": ["720p", "1080p"], "nodaro-wave": ["480p", "720p", "1080p"] },
      } as never,
    })
    const res = await app.inject({ method: "GET", url: URL, headers: as })
    expect(res.json().data.quality).toEqual({ "nodaro-pulse": ["1080p"] })
    // A Quality saved for an engine with no such size is still taken (a save that works keeps working), and kept.
    const put = await app.inject({ method: "PUT", url: URL, headers: as, payload: { defaults: { "nodaro-pulse": { quality: "full" }, "nodaro-wave": { quality: "economy" } } } })
    expect(put.statusCode).toBe(200)
    // Stored as set (Prism, left at its base, is not written); the view shows every engine.
    expect(h.upserts.map((u) => u.value)).toEqual([{ "nodaro-pulse": { style: "precise", quality: "full" }, "nodaro-wave": { style: "precise", quality: "economy" } }])
    expect(put.json().data.defaults["nodaro-pulse"]).toEqual({ style: "precise", quality: "full" })
    expect(put.json().data.defaults["nodaro-wave"]).toEqual({ style: "precise", quality: "economy" })
  })

  it("reads a stored row with a Wave entry, one without it, and one with a key no engine has, without throwing", async () => {
    for (const [value, wave] of [
      [{ "nodaro-prism": { style: "precise" }, "nodaro-wave": { resolution: "720p" } }, { style: "precise", resolution: "720p" }],
      [{ "nodaro-prism": { style: "precise" } }, { style: "precise" }],
      [{ "nodaro-prism": { style: "precise" }, "nodaro-next": { style: "motion" } }, { style: "precise" }],
    ] as const) {
      h.row = { value }
      const res = await app.inject({ method: "GET", url: URL, headers: as })
      expect(res.statusCode, JSON.stringify(value)).toBe(200)
      expect(res.json().data.defaults["nodaro-wave"]).toEqual(wave)
      expect(res.json().data.defaults["nodaro-prism"]).toEqual({ style: "precise" })
      expect(Object.keys(res.json().data.defaults)).toEqual(["nodaro-prism", "nodaro-pulse", "nodaro-wave"])
    }
  })
})

/**
 * The platform before Nodaro Wave (origin/main) checks a stored set, an imported file and its own row with this
 * section's body as it was then: strict, keyed by Nodaro Prism and Nodaro Pulse only (byEngineSchema). A copy, so a
 * set saved here and loaded there is checked as there.
 */
const BEFORE_WAVE_ENTRY = z.strictObject({
  style: z.enum(["precise", "motion"]).optional(),
  quality: z.enum(["full", "economy"]).optional(),
  resolution: z.enum(["480p", "720p", "1080p", "4k"]).optional(),
})
const BEFORE_WAVE_BODY = z.strictObject({
  defaults: z.strictObject({ "nodaro-prism": BEFORE_WAVE_ENTRY.optional(), "nodaro-pulse": BEFORE_WAVE_ENTRY.optional() }),
})
/** The body the page sends with nothing changed: every engine at its base style, Wave included. */
const PAGE_UNTOUCHED = { defaults: { "nodaro-prism": { style: "motion" }, "nodaro-pulse": { style: "precise" }, "nodaro-wave": { style: "precise" } } }

describe("a set or a row saved here with Nodaro Wave untouched is one the platform before Wave accepts", () => {
  it("a stored or exported set (the section as checkSettings prepares it) names no engine left at its base", () => {
    for (const body of [PAGE_UNTOUCHED, { defaults: {} }, { defaults: { "nodaro-wave": { style: "precise" } } }]) {
      const checked = checkSettings([NODARO_MOTION_DEFAULTS_SECTION], { defaults: body })
      expect(checked.errors).toEqual([])
      expect(checked.settings.defaults).toEqual({ defaults: {} })
      expect(BEFORE_WAVE_BODY.safeParse(checked.settings.defaults).success, JSON.stringify(body)).toBe(true)
    }
    // An engine the admin set something for keeps its whole entry; Wave untouched stays out.
    const set = { defaults: { ...PAGE_UNTOUCHED.defaults, "nodaro-prism": { style: "precise", quality: "full" }, "nodaro-pulse": { style: "precise", resolution: "1080p" } } }
    const checked = checkSettings([NODARO_MOTION_DEFAULTS_SECTION], { defaults: set })
    expect(checked.settings.defaults).toEqual({ defaults: { "nodaro-prism": { style: "precise", quality: "full" }, "nodaro-pulse": { style: "precise", resolution: "1080p" } } })
    expect(BEFORE_WAVE_BODY.safeParse(checked.settings.defaults).success).toBe(true)
  })

  it("a save round trip: the row stored names no engine left at its base, and the view still shows every engine as before", async () => {
    const put = await app.inject({ method: "PUT", url: URL, headers: as, payload: PAGE_UNTOUCHED })
    expect(put.statusCode).toBe(200)
    expect(h.upserts.map((u) => u.value)).toEqual([{}])
    expect(BEFORE_WAVE_BODY.safeParse({ defaults: h.upserts[0]!.value }).success).toBe(true)
    expect(put.json().data.defaults).toEqual(PAGE_UNTOUCHED.defaults)
    const get = await app.inject({ method: "GET", url: URL, headers: as })
    expect(get.json().data.defaults).toEqual(PAGE_UNTOUCHED.defaults)
    // What a set captures from the live row (`readLive`) is the stored form too.
    expect(await NODARO_MOTION_DEFAULTS_SECTION.readLive()).toEqual({ defaults: {} })
  })
})

describe("PUT /v1/admin/video-remake/defaults", () => {
  it("saves a Wave entry beside the others", async () => {
    const res = await app.inject({ method: "PUT", url: URL, headers: as, payload: { defaults: { "nodaro-wave": { resolution: "1080p" } } } })
    expect(res.statusCode).toBe(200)
    expect(h.upserts).toHaveLength(1)
    expect((h.upserts[0]!.value as Record<string, unknown>)["nodaro-wave"]).toEqual({ style: "precise", resolution: "1080p" })
    expect(res.json().data.defaults["nodaro-wave"]).toEqual({ style: "precise", resolution: "1080p" })
  })

  it("refuses a key no engine has, writing nothing", async () => {
    const res = await app.inject({ method: "PUT", url: URL, headers: as, payload: { defaults: { "nodaro-next": { style: "motion" } } } })
    expect(res.statusCode).toBe(400)
    expect(h.upserts).toEqual([])
  })
})

describe("new browser forms", () => {
  const url = "/v1/admin/video-remake/form-start"
  const start = { engine: "nodaro-wave", style: "precise" }
  it("stores each client separately and never takes an arbitrary settings key", async () => {
    const view = (await app.inject({ method: "GET", url: URL, headers: as })).json().data
    expect([view.formStart, view.mcpStart, view.apiStart]).toEqual([start, start, start])
    for (const surface of ["mcp", "api", "browser", "unknown"]) {
      const formStart = { engine: "nodaro-pulse", style: "motion" }
      const res = await app.inject({ method: "PUT", url, headers: as, payload: { surface, formStart } })
      expect(res.statusCode).toBe(surface === "unknown" ? 400 : 200)
    }
    expect(h.upserts.map((row) => row.key)).toEqual(["video_remake_mcp_start", "video_remake_api_start", "video_remake_form_start"])
  })

  const save = (formStart: unknown, headers: Record<string, string> = as) =>
    app.inject({ method: "PUT", url, headers, payload: { formStart } })

  it("keeps the new-form setting apart from run defaults", async () => {
    const view = await app.inject({ method: "GET", url: URL, headers: as })
    expect(view.json().data.formStart).toEqual(start)
    setPluginSupports({ castSwap: { waveModes: true } as never })
    const flex = { ...start, style: "motion" }
    const res = await save(flex)
    expect(res.statusCode).toBe(200)
    expect(res.json().data.formStart).toEqual(flex)
    expect(h.upserts).toMatchObject([{ key: "video_remake_form_start", value: flex }])
  })

  it("accepts only a base engine and a supported style", async () => {
    for (const pick of [
      { ...start, engine: "nodaro-wave-prime" }, { ...start, style: "motion" },
      { ...start, style: "unknown" }, { ...start, quality: "full" }, {},
    ]) expect((await save(pick)).statusCode).toBe(400)
    expect(h.upserts).toHaveLength(0)
    expect((await save({ engine: "nodaro-prism", style: "motion" })).statusCode).toBe(200)
  })

  it("requires an administrator", async () => {
    expect((await save(start, {})).statusCode).toBe(401)
    h.admin = false
    expect((await save(start)).statusCode).toBe(403)
    expect(h.upserts).toHaveLength(0)
  })
})
