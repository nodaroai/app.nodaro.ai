import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * `/v1/admin/video-remake/masking` — the admin's face masking per Video
 * Remake engine (for direct runs). Admin-only; a save is validated per engine
 * by the Cast Swap `faceMasking` schema, written whole, clears the settings
 * cache and leaves an `admin_actions` row.
 */
const h = vi.hoisted(() => ({
  row: null as { value: unknown; updated_at: string } | null,
  upserts: [] as unknown[],
  audits: [] as Record<string, unknown>[],
  admin: true,
  invalidated: 0,
  /** The recorded engine environments (`listEngineEnvironments`); every one hides whole people unless a test says otherwise. */
  envs: [] as {
    env: string
    pluginBuildId: string | null
    supports: Record<string, unknown>
    updatedAt: string
    platformClaim?: { supports: Record<string, unknown>; at: string }
  }[],
  envReads: 0,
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
        eq: (_c: string, key: string) => (expect(key).toBe("nodaro_motion_masking"), chain),
        maybeSingle: async () => ({ data: h.row, error: null }),
        upsert: async (row: { key: string; value: unknown; updated_at: string }, opts: unknown) => {
          expect(opts).toEqual({ onConflict: "key" })
          h.upserts.push(row)
          h.row = { value: row.value, updated_at: row.updated_at }
          return { error: null }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => void h.invalidated++ }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: async () => h.admin }))
vi.mock("../../lib/engine-environments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/engine-environments.js")>()),
  listEngineEnvironments: async () => (h.envReads++, h.envs),
}))

const HIDES = { castSwap: { faceMaskTargets: ["face", "head", "body"], faceMaskHideTargets: ["face", "head", "body"] } }
const envRow = (env: string, supports: Record<string, unknown>, platform?: Record<string, unknown>) => ({
  env,
  pluginBuildId: null,
  supports,
  updatedAt: "2026-10-29T00:00:00.000Z",
  ...(platform ? { platformClaim: { supports: platform, at: new Date().toISOString() } } : {}),
})

const { adminNodaroMotionRoutes, NODARO_MOTION_MASKING_AUDIT_TARGET } = await import("../admin-nodaro-motion.js")

let app: FastifyInstance

beforeEach(async () => {
  h.row = null
  h.upserts = []
  h.audits = []
  h.admin = true
  h.invalidated = 0
  h.envs = [envRow("production", HIDES), envRow("staging", HIDES)]
  h.envReads = 0
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-user"]) req.userId = String(req.headers["x-user"])
  })
  await app.register(adminNodaroMotionRoutes)
  await app.ready()
})

const as = { "x-user": "00000000-0000-4000-8000-0000000000ad" }
const ENGINES = [
  { id: "nodaro-prism", name: "Nodaro Prism", internal: "seedance-2-5" },
  { id: "nodaro-pulse", name: "Nodaro Pulse", internal: "kling-4" },
  { id: "nodaro-wave", name: "Nodaro Wave", internal: "happywan" },
]

describe("GET /v1/admin/video-remake/masking", () => {
  it("is admin-only", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/admin/video-remake/masking" })).statusCode).toBe(401)
    h.admin = false
    expect((await app.inject({ method: "GET", url: "/v1/admin/video-remake/masking", headers: as })).statusCode).toBe(403)
  })

  it("answers null until it is saved, with both engines named", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/admin/video-remake/masking", headers: as })
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual({ masking: null, updatedAt: null, engines: ENGINES })
  })

  it("answers the stored setting, an invalid engine entry left out", async () => {
    h.row = { value: { "nodaro-prism": { mode: "auto" }, "nodaro-pulse": { mode: "nope" } }, updated_at: "2026-10-25T10:00:00.000Z" }
    const res = await app.inject({ method: "GET", url: "/v1/admin/video-remake/masking", headers: as })
    expect(res.json().data).toEqual({ masking: { "nodaro-prism": { mode: "auto" } }, updatedAt: "2026-10-25T10:00:00.000Z", engines: ENGINES })
  })

  it("answers a setting saved under the earlier ids by the current ones", async () => {
    h.row = { value: { "motion-pro": { mode: "always" }, "motion-lite": { mode: "auto", target: "face" } }, updated_at: "2026-10-25T10:00:00.000Z" }
    const res = await app.inject({ method: "GET", url: "/v1/admin/video-remake/masking", headers: as })
    expect(res.json().data.masking).toEqual({ "nodaro-prism": { mode: "always" }, "nodaro-pulse": { mode: "auto", target: "face" } })
    expect(res.body).not.toMatch(/motion-pro|motion-lite/)
  })
})

describe("PUT /v1/admin/video-remake/masking", () => {
  const masking = {
    "nodaro-prism": { mode: "always", target: "head", fill: "blur", minFaceHeightPct: 10, maxFaceHeightPct: 0, zone: { leftPct: 5, rightPct: 5 }, blurStrengthPct: 2.5, threshold: 0.4 },
    "nodaro-pulse": { mode: "auto", target: "face", fill: "depth", zone: null },
  }

  it("is admin-only, and writes nothing for a non-admin", async () => {
    h.admin = false
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(403)
    expect(h.upserts).toEqual([])
  })

  it("saves the whole setting with who and when, clears the cache, audits before and after, and answers what is now stored", async () => {
    h.row = { value: { "nodaro-prism": { mode: "off" } }, updated_at: "2026-10-24T10:00:00.000Z" }
    const before = Date.now()
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    // Under both key sets: an environment still on the app before the rename reads only the earlier ones.
    const stored = { ...masking, "motion-prism": masking["nodaro-prism"], "motion-pro": masking["nodaro-prism"], "motion-pulse": masking["nodaro-pulse"], "motion-lite": masking["nodaro-pulse"] }
    expect(h.upserts).toEqual([{ key: "nodaro_motion_masking", value: stored, updated_at: expect.any(String), updated_by: as["x-user"] }])
    expect(h.invalidated).toBe(1)
    // The "Saved" time moves with every save.
    const savedAt = res.json().data.updatedAt as string
    expect(Date.parse(savedAt)).toBeGreaterThanOrEqual(before)
    expect(savedAt).not.toBe("2026-10-24T10:00:00.000Z")
    expect(res.json().data).toEqual({ masking, updatedAt: savedAt, engines: ENGINES })
    expect(h.audits).toEqual([
      {
        admin_user_id: as["x-user"],
        action: "update_nodaro_motion_masking",
        target_type: "app_setting",
        target_id: NODARO_MOTION_MASKING_AUDIT_TARGET,
        payload: { key: "nodaro_motion_masking", before: { "nodaro-prism": { mode: "off" } }, after: masking },
      },
    ])
  })

  it("takes one engine alone, or none (no engine masks)", async () => {
    for (const m of [{ "nodaro-pulse": { mode: "auto" } }, {}]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: m } })
      expect(res.statusCode, JSON.stringify(m)).toBe(200)
    }
    expect(h.upserts).toHaveLength(2)
  })

  it("saves Body (the whole person hidden, either fill) once every environment's engine can hide whole people", async () => {
    const body = { "nodaro-prism": { mode: "always", target: "body" }, "nodaro-pulse": { mode: "auto", target: "body", fill: "depth" } }
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: body } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(body)
    expect(h.envReads).toBe(1)
  })

  it("refuses Body while any environment's engine cannot hide whole people (the row is shared), writing nothing", async () => {
    const body = { "nodaro-pulse": { mode: "always", target: "body" } }
    // An engine from before the declaration lists "body" for keep people only; a missing row is unknown.
    for (const [envs, blocked] of [
      [[envRow("production", { castSwap: { faceMaskTargets: ["face", "head", "body"] } }), envRow("staging", HIDES)], ["production"]],
      [[envRow("staging", HIDES)], ["production"]],
      [[envRow("production", { castSwap: { faceMaskHideTargets: ["face", "head"] } }), envRow("staging", {})], ["staging", "production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: body } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot hide whole people/) })
    }
    expect(h.upserts).toEqual([])
    expect(h.audits).toEqual([])
  })

  it("saves the face mesh only once every environment's engine draws it (the row is shared), naming those that cannot", async () => {
    const MESH = { castSwap: { ...HIDES.castSwap, faceMesh: true } }
    const masking = { "nodaro-pulse": { mode: "always", fill: "depth", faceMesh: true } }
    for (const [envs, blocked] of [
      [[envRow("production", HIDES), envRow("staging", MESH)], ["production"]],
      [[envRow("staging", MESH)], ["production"]],
      [[envRow("production", { castSwap: { ...HIDES.castSwap, faceMesh: false } }), envRow("staging", {})], ["staging", "production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot draw the face mesh/) })
    }
    expect(h.upserts).toEqual([])
    h.envs = [envRow("production", MESH), envRow("staging", MESH)]
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(masking)
  })

  it("saves the face mesh's parts only once every environment's engine draws them (the row is shared), naming those that cannot", async () => {
    const MESH = { castSwap: { ...HIDES.castSwap, faceMesh: true } }
    const PARTS = { castSwap: { ...MESH.castSwap, faceMeshParts: ["full", "features", "mouth"] } }
    const masking = { "nodaro-pulse": { mode: "always", fill: "depth", faceMesh: true, faceMeshParts: "mouth" } }
    for (const [envs, blocked] of [
      [[envRow("production", MESH), envRow("staging", PARTS)], ["production"]],
      [[envRow("production", { castSwap: { ...MESH.castSwap, faceMeshParts: ["full", "features"] } }), envRow("staging", PARTS)], ["production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot draw only the mouth of the face mesh/) })
    }
    expect(h.upserts).toEqual([])
    h.envs = [envRow("production", PARTS), envRow("staging", PARTS)]
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(masking)
  })

  it("face mesh layers: a set a parts value names is saved as that value; any other only while every engine and platform take layers in Precise", async () => {
    const MESH = { castSwap: { ...HIDES.castSwap, faceMesh: true } }
    const LAYERS = { castSwap: { ...MESH.castSwap, faceMeshParts: ["full", "features", "mouth"], faceMeshLayers: true } }
    const TAKES = { faceMeshLayers: true, preciseFaceMeshLayers: true }
    const put = (masking: unknown) => app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    const mesh = (faceMeshLayers: Record<string, boolean>) => ({ "nodaro-prism": { mode: "always", target: "face", fill: "depth", faceMesh: true, faceMeshLayers } })
    const lastPrism = () => (h.upserts.at(-1) as { value: Record<string, unknown> }).value["nodaro-prism"]
    // The full mesh's set: saved as no key at all, asking only for the mesh (no platform claim needed).
    h.envs = [envRow("production", MESH), envRow("staging", MESH)]
    expect((await put(mesh({ wireframe: true, eyes: true, lips: true, irises: false }))).statusCode).toBe(200)
    expect(lastPrism()).toEqual({ mode: "always", target: "face", fill: "depth", faceMesh: true })
    // The eyes and lips: saved as the parts value.
    h.envs = [envRow("production", LAYERS, TAKES), envRow("staging", LAYERS, TAKES)]
    expect((await put(mesh({ eyes: true, lips: true }))).statusCode).toBe(200)
    expect(lastPrism()).toEqual({ mode: "always", target: "face", fill: "depth", faceMesh: true, faceMeshParts: "features" })
    // Any other set: saved as layers, only those on, and answered so.
    const saved = await put(mesh({ eyes: true, irises: true, lips: true, bold: false }))
    expect(saved.statusCode).toBe(200)
    expect(lastPrism()).toEqual({ mode: "always", target: "face", fill: "depth", faceMesh: true, faceMeshLayers: { eyes: true, lips: true, irises: true } })
    expect(saved.json().data.masking["nodaro-prism"].faceMeshLayers).toEqual({ eyes: true, lips: true, irises: true })
    const count = h.upserts.length
    // An engine without layers: refused, naming it.
    h.envs = [envRow("production", MESH, TAKES), envRow("staging", LAYERS, TAKES)]
    const engine = await put(mesh({ contours: true, eyes: true, lips: true }))
    expect(engine.statusCode).toBe(409)
    expect(engine.json().error).toMatchObject({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot draw these face mesh layers/) })
    // A platform that takes layers in the Motion setting only: held (its Precise schema would drop the whole entry).
    h.envs = [envRow("production", LAYERS, { faceMeshLayers: true }), envRow("staging", LAYERS, TAKES)]
    const held = await put(mesh({ irises: true }))
    expect(held.statusCode).toBe(422)
    expect(held.json().error).toMatchObject({ code: "platform_unsupported", envs: ["production"], message: expect.stringMatching(/does not take face mesh layers/) })
    // Carried while the mesh is off draws nothing, but an older platform would still refuse the key: held too.
    const off = await put({ "nodaro-prism": { mode: "always", target: "face", fill: "depth", faceMeshLayers: { irises: true } } })
    expect(off.statusCode).toBe(422)
    expect(h.upserts).toHaveLength(count)
    // Refused outright: beside parts, or a set that draws nothing.
    h.envs = [envRow("production", LAYERS, TAKES), envRow("staging", LAYERS, TAKES)]
    expect((await put({ "nodaro-prism": { mode: "always", faceMesh: true, faceMeshParts: "mouth", faceMeshLayers: { eyes: true } } })).statusCode).toBe(400)
    expect((await put(mesh({ bold: true }))).statusCode).toBe(400)
    expect(h.upserts).toHaveLength(count)
  })

  it("saves the fill none only once every environment's engine draws it (the row is shared), naming those that cannot", async () => {
    const MESH = { castSwap: { ...HIDES.castSwap, faceMesh: true } }
    const NONE = { castSwap: { ...MESH.castSwap, maskFillNone: true } }
    const masking = { "nodaro-pulse": { mode: "always", fill: "none", faceMesh: true, target: "face" } }
    for (const [envs, blocked] of [
      [[envRow("production", MESH), envRow("staging", NONE)], ["production"]],
      [[envRow("production", NONE), envRow("staging", { castSwap: { ...MESH.castSwap, maskFillNone: false } })], ["staging"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot keep the faces as filmed with only the face mesh/) })
    }
    expect(h.upserts).toEqual([])
    h.envs = [envRow("production", NONE), envRow("staging", NONE)]
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(masking)
  })

  it("saves the fill solid and a blur above 5 % only once every environment's engine and platform take them (the row is shared)", async () => {
    const NEW = { castSwap: { ...HIDES.castSwap, maskFills: ["blur", "depth", "none", "solid"], blurStrengthPctMax: 20 } }
    const TAKES = { preciseFillSolid: true, preciseBlurStrength20: true }
    const put = (masking: unknown) => app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    const solid = { "nodaro-prism": { mode: "always", fill: "solid", target: "face" } }
    const heavy = { "nodaro-pulse": { mode: "always", fill: "blur", blurStrengthPct: 20 } }
    // Engines from before them (no maskFills, no blurStrengthPctMax), every platform taking them: refused, naming the engines.
    h.envs = [envRow("production", HIDES, TAKES), envRow("staging", NEW, TAKES)]
    const engineSolid = await put(solid)
    expect(engineSolid.statusCode).toBe(409)
    expect(engineSolid.json().error).toMatchObject({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot cover the faces with a solid grey/) })
    const engineBlur = await put(heavy)
    expect(engineBlur.statusCode).toBe(409)
    expect(engineBlur.json().error).toMatchObject({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot blur faces by 20 %/) })
    // An engine whose ceiling is lower than the blur asked for: refused too; one at or under it: saved.
    h.envs = [envRow("production", { castSwap: { ...NEW.castSwap, blurStrengthPctMax: 12 } }, TAKES), envRow("staging", NEW, TAKES)]
    expect((await put(heavy)).statusCode).toBe(409)
    expect((await put({ "nodaro-pulse": { mode: "always", fill: "blur", blurStrengthPct: 12 } })).statusCode).toBe(200)
    // Engines that take them, a platform that does not claim them: held (an older app's schema drops the whole entry).
    h.envs = [envRow("production", NEW), envRow("staging", NEW, TAKES)]
    const held = await put(solid)
    expect(held.statusCode).toBe(422)
    expect(held.json().error).toMatchObject({ code: "platform_unsupported", envs: ["production"], message: expect.stringMatching(/does not take the fill "Solid"/) })
    h.envs = [envRow("production", NEW, { preciseFillSolid: true }), envRow("staging", NEW, TAKES)]
    const heldBlur = await put(heavy)
    expect(heldBlur.statusCode).toBe(422)
    expect(heldBlur.json().error).toMatchObject({ code: "platform_unsupported", envs: ["production"], message: expect.stringMatching(/does not take a blur above 5 %/) })
    // Carried where it is not read (masking off; a heavy blur kept under the depth fill): no engine is asked, but a
    // platform that does not claim them still holds the save.
    h.envs = [envRow("production", HIDES), envRow("staging", NEW, TAKES)]
    expect((await put({ "nodaro-prism": { mode: "off", fill: "solid" } })).statusCode).toBe(422)
    expect((await put({ "nodaro-prism": { mode: "always", fill: "depth", blurStrengthPct: 20 } })).statusCode).toBe(422)
    h.envs = [envRow("production", HIDES, TAKES), envRow("staging", NEW, TAKES)]
    expect((await put({ "nodaro-prism": { mode: "off", fill: "solid" } })).statusCode).toBe(200)
    expect((await put({ "nodaro-prism": { mode: "always", fill: "depth", blurStrengthPct: 20 } })).statusCode).toBe(200)
    const count = h.upserts.length
    // Everything takes them: both saved as sent.
    h.envs = [envRow("production", NEW, TAKES), envRow("staging", NEW, TAKES)]
    const both = { ...solid, ...heavy }
    const saved = await put(both)
    expect(saved.statusCode).toBe(200)
    expect(saved.json().data.masking).toEqual(both)
    expect(h.upserts).toHaveLength(count + 1)
    // 21 % is past the setting's own bound: 400, whatever the environments.
    expect((await put({ "nodaro-pulse": { mode: "always", blurStrengthPct: 21 } })).statusCode).toBe(400)
  })

  it("saves a mask model only once every environment's engine lists it and its platform takes the key, in any mode; the default is saved as no key", async () => {
    const NEW = { castSwap: { ...HIDES.castSwap, maskModels: ["sam-3.1", "sam-3"] } }
    const TAKES = { preciseMaskModel: true }
    const put = (masking: unknown) => app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    const sam3 = { "nodaro-prism": { mode: "always", maskModel: "sam-3" } }
    // An engine from before it (no maskModels), every platform taking the key: refused, naming the engine.
    h.envs = [envRow("production", HIDES, TAKES), envRow("staging", NEW, TAKES)]
    const engine = await put(sam3)
    expect(engine.statusCode).toBe(409)
    expect(engine.json().error).toMatchObject({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot mask with the chosen mask model/) })
    // An engine that lists only the default: refused too.
    h.envs = [envRow("production", { castSwap: { ...HIDES.castSwap, maskModels: ["sam-3.1"] } }, TAKES), envRow("staging", NEW, TAKES)]
    expect((await put(sam3)).statusCode).toBe(409)
    // Off still asks: the Precise setting is read whatever its mode (a Full depth retry, a no-person run's retry).
    h.envs = [envRow("production", HIDES, TAKES), envRow("staging", NEW, TAKES)]
    expect((await put({ "nodaro-prism": { mode: "off", maskModel: "sam-3" } })).statusCode).toBe(409)
    // Engines that take it, a platform that does not claim the key: held (an older app reads past it, masking with the default).
    h.envs = [envRow("production", NEW), envRow("staging", NEW, TAKES)]
    const held = await put(sam3)
    expect(held.statusCode).toBe(422)
    expect(held.json().error).toMatchObject({ code: "platform_unsupported", envs: ["production"], message: expect.stringMatching(/does not take the mask model/) })
    expect(h.upserts).toEqual([])
    // The default asks nothing (no key travels), whatever the environments: saved as no key.
    h.envs = [envRow("production", HIDES)]
    const def = await put({ "nodaro-prism": { mode: "always", maskModel: "sam-3.1" } })
    expect(def.statusCode).toBe(200)
    expect(def.json().data.masking).toEqual({ "nodaro-prism": { mode: "always" } })
    expect(h.upserts.at(-1)).toMatchObject({ value: { "nodaro-prism": { mode: "always" } } })
    // Everything takes it: saved as sent.
    h.envs = [envRow("production", NEW, TAKES), envRow("staging", NEW, TAKES)]
    const saved = await put({ ...sam3, "nodaro-pulse": { mode: "auto", maskModel: "sam-3" } })
    expect(saved.statusCode).toBe(200)
    expect(saved.json().data.masking).toEqual({ ...sam3, "nodaro-pulse": { mode: "auto", maskModel: "sam-3" } })
    // Not one of the models: 400, whatever the environments.
    expect((await put({ "nodaro-prism": { mode: "always", maskModel: "sam-2" } })).statusCode).toBe(400)
  })

  it("saves the wide head cover only once every environment's engine lists it and its platform takes it, in any mode", async () => {
    const COVERS = { castSwap: { ...HIDES.castSwap, headCovers: ["wide"] } }
    const TAKES = { preciseHeadCover: true }
    const put = (masking: unknown) => app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    const wide = { "nodaro-prism": { mode: "always", headCover: "wide" } }
    // An engine from before it, every platform taking it: refused, naming the engine.
    h.envs = [envRow("production", HIDES, TAKES), envRow("staging", COVERS, TAKES)]
    const engine = await put(wide)
    expect(engine.statusCode).toBe(409)
    expect(engine.json().error).toMatchObject({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot cover heads wide/) })
    // Off still asks: the Precise setting is read whatever its mode.
    expect((await put({ "nodaro-prism": { mode: "off", headCover: "wide" } })).statusCode).toBe(409)
    // Engines that take it, a platform that does not claim it: held (an older app reads past it, covering heads as found).
    h.envs = [envRow("production", COVERS), envRow("staging", COVERS, TAKES)]
    const held = await put(wide)
    expect(held.statusCode).toBe(422)
    expect(held.json().error).toMatchObject({ code: "platform_unsupported", envs: ["production"], message: expect.stringMatching(/does not take the wide head cover/) })
    expect(h.upserts).toEqual([])
    // Everything takes it: saved as sent (the blur, and the solid fill where every environment draws it too).
    const SOLID_COVERS = { castSwap: { ...COVERS.castSwap, maskFills: ["blur", "depth", "none", "solid"] } }
    const SOLID_TAKES = { ...TAKES, preciseFillSolid: true }
    h.envs = [envRow("production", SOLID_COVERS, SOLID_TAKES), envRow("staging", SOLID_COVERS, SOLID_TAKES)]
    const both = { ...wide, "nodaro-pulse": { mode: "auto", target: "head", fill: "solid", headCover: "wide" } }
    const saved = await put(both)
    expect(saved.statusCode).toBe(200)
    expect(saved.json().data.masking).toEqual(both)
    expect(h.upserts.at(-1)).toMatchObject({ value: both })
    // A depth fill, no fill to cover, a face or a whole person, or another value: 400, whatever the environments.
    for (const entry of [
      { mode: "always", fill: "depth", headCover: "wide" },
      { mode: "always", fill: "none", faceMesh: true, headCover: "wide" },
      { mode: "always", target: "face", headCover: "wide" },
      { mode: "always", target: "body", headCover: "wide" },
      { mode: "always", headCover: "narrow" },
    ]) {
      expect((await put({ "nodaro-prism": entry })).statusCode, JSON.stringify(entry)).toBe(400)
    }
  })

  it("saves the conditional mask model only once every environment's engine resolves it and its platform takes the key, in any mode", async () => {
    const MODELS = { ...HIDES.castSwap, maskModels: ["sam-3.1", "sam-3"] }
    const AUTO = { castSwap: { ...MODELS, maskModelAuto: true } }
    const TAKES = { preciseMaskModel: true, preciseMaskModelAuto: true }
    const put = (masking: unknown) => app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    const auto = { "nodaro-prism": { mode: "always", maskModelAutoMinRoles: 3 } }
    // An engine that masks with SAM 3 but does not resolve the count (the build from before it): refused, naming it.
    h.envs = [envRow("production", { castSwap: MODELS }, TAKES), envRow("staging", AUTO, TAKES)]
    const engine = await put(auto)
    expect(engine.statusCode).toBe(409)
    expect(engine.json().error).toMatchObject({ code: "engine_unsupported", envs: ["production"], message: expect.stringMatching(/cannot choose the mask model by person roles/) })
    // One that declares it but cannot mask with SAM 3: refused too.
    h.envs = [envRow("production", { castSwap: { ...HIDES.castSwap, maskModels: ["sam-3.1"], maskModelAuto: true } }, TAKES), envRow("staging", AUTO, TAKES)]
    expect((await put(auto)).statusCode).toBe(409)
    // Off still asks: the Precise setting is read whatever its mode.
    h.envs = [envRow("production", { castSwap: MODELS }, TAKES), envRow("staging", AUTO, TAKES)]
    expect((await put({ "nodaro-prism": { mode: "off", maskModelAutoMinRoles: 3 } })).statusCode).toBe(409)
    // Engines that resolve it, a platform that takes `maskModel` but not the count: held (it reads past the count, so
    // its runs would mask with the default).
    h.envs = [envRow("production", AUTO, { preciseMaskModel: true }), envRow("staging", AUTO, TAKES)]
    const held = await put(auto)
    expect(held.statusCode).toBe(422)
    expect(held.json().error).toMatchObject({ code: "platform_unsupported", envs: ["production"], message: expect.stringMatching(/does not take the mask model by person roles/) })
    expect(h.upserts).toEqual([])
    // Everything takes it: saved as sent.
    h.envs = [envRow("production", AUTO, TAKES), envRow("staging", AUTO, TAKES)]
    const saved = await put({ ...auto, "nodaro-pulse": { mode: "auto", maskModelAutoMinRoles: 15 } })
    expect(saved.statusCode).toBe(200)
    expect(saved.json().data.masking).toEqual({ ...auto, "nodaro-pulse": { mode: "auto", maskModelAutoMinRoles: 15 } })
    expect(h.upserts.at(-1)).toMatchObject({ value: { ...auto, "nodaro-pulse": { mode: "auto", maskModelAutoMinRoles: 15 } } })
    // Out of its bounds, not whole, or beside a fixed model: 400, whatever the environments.
    for (const entry of [
      { mode: "always", maskModelAutoMinRoles: 1 },
      { mode: "always", maskModelAutoMinRoles: 16 },
      { mode: "always", maskModelAutoMinRoles: 2.5 },
      { mode: "always", maskModelAutoMinRoles: 3, maskModel: "sam-3" },
      { mode: "always", maskModelAutoMinRoles: 3, maskModel: "sam-3.1" },
    ]) {
      expect((await put({ "nodaro-prism": entry })).statusCode, JSON.stringify(entry)).toBe(400)
    }
  })

  it("a blur within 5 % and the other fills ask no engine about them (an unrecorded environment does not block them)", async () => {
    h.envs = [envRow("production", HIDES)]
    const res = await app.inject({
      method: "PUT",
      url: "/v1/admin/video-remake/masking",
      headers: as,
      payload: { masking: { "nodaro-pulse": { mode: "always", fill: "blur", blurStrengthPct: 5 }, "nodaro-prism": { mode: "always", fill: "depth" } } },
    })
    expect(res.statusCode).toBe(200)
  })

  it("refuses the fill none without the face mesh (400 fill_none_needs_face_mesh), writing nothing", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: { "nodaro-pulse": { mode: "always", fill: "none" } } } })
    expect(res.statusCode).toBe(400)
    expect(JSON.stringify(res.json())).toMatch(/needs the face mesh on/)
    expect(h.upserts).toEqual([])
  })

  it("saves a depth fill's blur only once every environment's engine blurs a depth fill (not Full depth's declaration); 0 asks no engine", async () => {
    const FILL_BLUR = { castSwap: { ...HIDES.castSwap, depthFillBlur: true } }
    const masking = { "nodaro-pulse": { mode: "always", fill: "depth", depthBlur: 12 } }
    for (const [envs, blocked] of [
      [[envRow("production", { castSwap: { ...HIDES.castSwap, depthBlur: true } }), envRow("staging", FILL_BLUR)], ["production"]],
      [[envRow("staging", FILL_BLUR)], ["production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot blur the depth fill/) })
    }
    expect(h.upserts).toEqual([])
    h.envs = [envRow("production", FILL_BLUR), envRow("staging", FILL_BLUR)]
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(masking)
    // 0 (off), or the masking off, asks no engine.
    h.envs = []
    const reads = h.envReads
    for (const m of [{ mode: "always", fill: "depth", depthBlur: 0 }, { mode: "off", fill: "depth", depthBlur: 12 }]) {
      const r = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: { "nodaro-pulse": m } } })
      expect(r.statusCode, JSON.stringify(m)).toBe(200)
    }
    expect(h.envReads).toBe(reads)
  })

  it("saves a depth colormap only once every environment's engine draws that map (the row is shared), naming those that cannot", async () => {
    const MAPS = { castSwap: { ...HIDES.castSwap, depthColormaps: ["grayscale", "inferno"] } }
    const masking = { "nodaro-pulse": { mode: "always", fill: "depth", depthColormap: "inferno" } }
    for (const [envs, blocked] of [
      [[envRow("production", HIDES), envRow("staging", MAPS)], ["production"]],
      [[envRow("staging", MAPS)], ["production"]],
      [[envRow("production", { castSwap: { ...HIDES.castSwap, depthColormaps: ["grayscale"] } }), envRow("staging", {})], ["staging", "production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/cannot draw the depth in inferno/) })
    }
    expect(h.upserts).toEqual([])
    h.envs = [envRow("production", MAPS), envRow("staging", MAPS)]
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(masking)
  })

  it("never asks the environments for a colormap that changes nothing drawn (the default, a blur fill, the masking off)", async () => {
    h.envs = []
    for (const m of [
      { "nodaro-prism": { mode: "always", fill: "depth", depthColormap: "turbo" } },
      { "nodaro-prism": { mode: "always", depthColormap: "inferno" } },
      { "nodaro-prism": { mode: "off", fill: "depth", depthColormap: "inferno" } },
    ]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: m } })
      expect(res.statusCode, JSON.stringify(m)).toBe(200)
    }
    expect(h.envReads).toBe(0)
  })

  it("saves a depth model size only once every environment's engine draws with it (the row is shared), naming those that cannot", async () => {
    const SIZES = { castSwap: { ...HIDES.castSwap, depthModelSizes: ["small", "large"] } }
    const masking = { "nodaro-pulse": { mode: "always", fill: "depth", depthModelSize: "small" } }
    for (const [envs, blocked] of [
      [[envRow("production", HIDES), envRow("staging", SIZES)], ["production"]],
      [[envRow("staging", SIZES)], ["production"]],
      [[envRow("production", { castSwap: { ...HIDES.castSwap, depthModelSizes: ["large"] } }), envRow("staging", {})], ["staging", "production"]],
    ] as const) {
      h.envs = [...envs]
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
      expect(res.statusCode, JSON.stringify(envs)).toBe(409)
      expect(res.json().error).toMatchObject({ code: "engine_unsupported", envs: blocked, message: expect.stringMatching(/small depth model/) })
    }
    expect(h.upserts).toEqual([])
    h.envs = [envRow("production", SIZES), envRow("staging", SIZES)]
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking } })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.masking).toEqual(masking)
  })

  it("never asks the environments for a depth model size that changes no render (large, a blur fill, the masking off)", async () => {
    h.envs = []
    for (const m of [
      { "nodaro-prism": { mode: "always", fill: "depth", depthModelSize: "large" } },
      { "nodaro-prism": { mode: "always", depthModelSize: "small" } },
      { "nodaro-prism": { mode: "off", fill: "depth", depthModelSize: "small" } },
    ]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: m } })
      expect(res.statusCode, JSON.stringify(m)).toBe(200)
    }
    expect(h.envReads).toBe(0)
  })

  it("never asks the environments for a face mesh that is off (false, or the masking off)", async () => {
    h.envs = []
    for (const m of [{ "nodaro-prism": { mode: "always", faceMesh: false } }, { "nodaro-prism": { mode: "off", faceMesh: true } }]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: m } })
      expect(res.statusCode, JSON.stringify(m)).toBe(200)
    }
    expect(h.envReads).toBe(0)
  })

  it("never asks the environments for a setting that hides no whole person (head, face, or Body left off)", async () => {
    h.envs = []
    for (const m of [{ "nodaro-prism": { mode: "always", target: "face" } }, { "nodaro-prism": { mode: "off", target: "body" } }]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: m } })
      expect(res.statusCode, JSON.stringify(m)).toBe(200)
    }
    expect(h.envReads).toBe(0)
  })

  it("refuses a setting the engine would refuse, writing nothing", async () => {
    for (const payload of [
      {},
      { masking: null },
      { masking: { "nodaro-prism": { mode: "sometimes" } } },
      { masking: { "nodaro-prism": { mode: "auto", threshold: 2 } } },
      { masking: { "nodaro-pulse": { mode: "auto", minFaceHeightPct: 40, maxFaceHeightPct: 20 } } },
      { masking: { "nodaro-pulse": { mode: "auto", zone: { leftPct: 60 } } } },
      { masking: { "nodaro-pulse": { mode: "auto", fill: "pixelate" } } },
      { masking: { "nodaro-pulse": { mode: "auto", tresh: 0.4 } } },
      { masking: { "kling-4": { mode: "auto" } } },
      { masking: { "motion-pro": { mode: "auto" } } },
      { masking: {}, extra: 1 },
    ]) {
      const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload })
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    }
    expect(h.upserts).toEqual([])
    expect(h.audits).toEqual([])
  })
})

describe("PUT /v1/admin/video-remake/masking — never the face grow (its own row)", () => {
  it("refuses growPct in the masking (400): the face grow is saved through /v1/admin/video-remake/face-grow", async () => {
    const res = await app.inject({ method: "PUT", url: "/v1/admin/video-remake/masking", headers: as, payload: { masking: { "nodaro-prism": { mode: "always", target: "face", growPct: 18 } } } })
    expect(res.statusCode).toBe(400)
    expect(h.upserts).toEqual([])
  })
})
