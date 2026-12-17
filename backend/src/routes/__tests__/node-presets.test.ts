import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return {
    supabase: {
      from: mockFrom,
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-123" } }, error: null }),
      },
    },
  }
})

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://t.co", SUPABASE_SERVICE_ROLE_KEY: "k" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

// The preview check reaches the storage, which this file's minimal config mock
// cannot build; it is covered in lib/presets/__tests__/preview-url.test.ts, and
// what the routes do with its answer in node-presets-metadata.test.ts.
vi.mock("../../lib/presets/preview-url.js", () => ({
  PREVIEW_URL_MAX_LENGTH: 2048,
  previewUrlProblem: async () => null,
  previewStorageKey: (url: string) => url,
}))
vi.mock("../../lib/presets/preview-copy.js", () => ({
  storePresetPreviews: async (_userId: string, keys: string[]) => new Map(keys.map((k) => [k, k])),
  releasePresetPreviews: async () => {},
}))

import { factoryPresetPreviewSize, presetShelf, presetShelfRank } from "@nodaro/prompts/presets"
import { nodePresetRoutes } from "../node-presets.js"
import { supabase } from "../../lib/supabase.js"
import { __resetSurfaceProfileCacheForTests } from "../../lib/surface-profile.js"
import { registerPresetPack, resetPresetPacks } from "../../lib/presets/app-presets.js"

const USER = "00000000-0000-4000-8000-000000000001"
const PRESET_ID = "00000000-0000-4000-8000-0000000000ab"

/** Flexible chainable + thenable Supabase query-builder mock. */
function makeQB(opts: { rows?: unknown; single?: unknown; error?: { code?: string; message?: string } | null }) {
  const result = { data: opts.rows ?? null, error: opts.error ?? null }
  const singleResult = { data: opts.single ?? null, error: opts.error ?? null }
  const qb: Record<string, unknown> = {}
  qb.select = vi.fn(() => qb)
  qb.insert = vi.fn(() => qb)
  qb.upsert = vi.fn(() => qb)
  qb.update = vi.fn(() => qb)
  qb.delete = vi.fn(() => qb)
  qb.eq = vi.fn(() => qb)
  qb.in = vi.fn(() => qb)
  qb.order = vi.fn(() => qb)
  qb.single = vi.fn(() => Promise.resolve(singleResult))
  qb.then = (resolve: (v: unknown) => unknown) => resolve(result)
  return qb
}

function buildApp(withUser = true): FastifyInstance {
  const app = Fastify()
  if (withUser) {
    app.addHook("preHandler", async (req) => {
      ;(req as { userId?: string }).userId = USER
    })
  }
  return app
}

const fromMock = supabase.from as ReturnType<typeof vi.fn>

describe("node-presets routes", () => {
  beforeEach(() => vi.clearAllMocks())

  it("GET /v1/node-presets returns the caller's presets scoped to user_id", async () => {
    const qb = makeQB({
      rows: [
        { id: "p1", user_id: USER, node_type: "generate-image", name: "X", description: null, data: { prompt: "a" }, created_at: "", updated_at: "" },
      ],
    })
    fromMock.mockReturnValue(qb)

    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets?nodeType=generate-image" })

    expect(res.statusCode).toBe(200)
    expect(res.json().data[0].name).toBe("X")
    expect(qb.eq).toHaveBeenCalledWith("user_id", USER)
    expect(qb.eq).toHaveBeenCalledWith("node_type", "generate-image")
  })

  it("POST /v1/node-presets strips runtime keys before insert and scopes user_id", async () => {
    const qb = makeQB({
      single: { id: "p2", user_id: USER, node_type: "generate-image", name: "Y", description: null, data: { prompt: "b" }, created_at: "", updated_at: "" },
    })
    fromMock.mockReturnValue(qb)

    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets",
      payload: { nodeType: "generate-image", name: "Y", data: { prompt: "b", generatedResults: [1], currentJobId: "j" } },
    })

    expect(res.statusCode).toBe(201)
    const inserted = (qb.insert as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>
    expect(inserted.data).toEqual({ prompt: "b" }) // runtime keys stripped server-side
    expect(inserted.user_id).toBe(USER)
    expect(inserted.node_type).toBe("generate-image")
  })

  it("POST returns 409 on duplicate name (unique violation 23505)", async () => {
    const qb = makeQB({ error: { code: "23505", message: "dup" } })
    fromMock.mockReturnValueOnce(makeQB({ rows: [] })).mockReturnValue(qb)

    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets",
      payload: { nodeType: "t", name: "dup", data: {} },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("name_taken")
  })

  it("POST returns 400 on invalid body", async () => {
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "POST", url: "/v1/node-presets", payload: { name: "no type", data: {} } })
    expect(res.statusCode).toBe(400)
  })

  it("PATCH overrides data (runtime keys stripped) scoped to id + user_id", async () => {
    const qb = makeQB({
      single: { id: "p1", user_id: USER, node_type: "generate-image", name: "X", description: null, data: { prompt: "new" }, created_at: "", updated_at: "" },
    })
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "PATCH",
      url: "/v1/node-presets/p1",
      payload: { data: { prompt: "new", generatedResults: [1] } },
    })
    expect(res.statusCode).toBe(200)
    const updated = (qb.update as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>
    expect(updated.data).toEqual({ prompt: "new" }) // runtime key stripped
    expect(qb.eq).toHaveBeenCalledWith("id", "p1")
    expect(qb.eq).toHaveBeenCalledWith("user_id", USER)
  })

  it("PATCH returns 404 when the preset is not owned/found", async () => {
    const qb = makeQB({ error: { code: "PGRST116", message: "no rows" } })
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "PATCH", url: "/v1/node-presets/p9", payload: { name: "Z" } })
    expect(res.statusCode).toBe(404)
  })

  it("DELETE scopes to id + user_id", async () => {
    // .delete().eq().eq().select("id") resolves to the deleted rows.
    const qb = makeQB({ rows: [{ id: PRESET_ID }] })
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "DELETE", url: `/v1/node-presets/${PRESET_ID}` })
    expect(res.statusCode).toBe(200)
    expect(qb.eq).toHaveBeenCalledWith("id", PRESET_ID)
    expect(qb.eq).toHaveBeenCalledWith("user_id", USER)
  })

  it("DELETE answers 404 when the scoped delete matched nothing (someone else's preset, or gone) — #699", async () => {
    const qb = makeQB({ rows: [] })
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "DELETE", url: `/v1/node-presets/${PRESET_ID}` })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
    // Nothing was deleted, so no favorites cleanup ran either.
    expect(qb.delete).toHaveBeenCalledTimes(1)
  })

  const GROUP1 = "00000000-0000-4000-8000-000000000111"
  const PRESET1 = "00000000-0000-4000-8000-000000000222"

  it("POST persists groupId, tags and sortOrder", async () => {
    const qb = makeQB({
      rows: [{ id: GROUP1 }], // ownership check: GROUP1 is owned by the user
      single: { id: "p3", user_id: USER, node_type: "generate-image", name: "Z", description: null, data: { prompt: "x" }, group_id: GROUP1, tags: ["hero"], sort_order: 2, created_at: "", updated_at: "" },
    })
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets",
      payload: { nodeType: "generate-image", name: "Z", data: { prompt: "x" }, groupId: GROUP1, tags: ["hero"], sortOrder: 2 },
    })
    expect(res.statusCode).toBe(201)
    const inserted = (qb.insert as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>
    expect(inserted).toMatchObject({ group_id: GROUP1, tags: ["hero"], sort_order: 2 })
    expect(res.json().data).toMatchObject({ groupId: GROUP1, tags: ["hero"], sortOrder: 2 })
  })

  it("POST /reorder updates groups + presets scoped to the user", async () => {
    const qb = makeQB({ rows: [{ id: GROUP1 }] }) // ownership check sees GROUP1 as owned
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets/reorder",
      payload: { groups: [{ id: GROUP1, sortOrder: 0 }], presets: [{ id: PRESET1, groupId: GROUP1, sortOrder: 1 }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual({ ok: true })
    expect(qb.eq).toHaveBeenCalledWith("user_id", USER)
  })

  it("POST /reorder rejects moving a preset into a group the user does not own", async () => {
    const qb = makeQB({ rows: [] }) // ownership check finds no owned group → unowned
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets/reorder",
      payload: { presets: [{ id: PRESET1, groupId: GROUP1, sortOrder: 0 }] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("invalid_group")
  })

  it("rejects unauthenticated requests with 401", async () => {
    const app = buildApp(false)
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets" })
    expect(res.statusCode).toBe(401)
  })

  it("GET /v1/node-presets/factory returns the built-in catalog (no popularIds — Popular removed)", async () => {
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=generate-image" })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(Array.isArray(body.data)).toBe(true)
    expect(body.data.length).toBeGreaterThan(0)
    expect(body.popularIds).toBeUndefined()
  })

  it("GET /v1/node-presets/factory/groups lists the catalog's categories: name, shelf, count and first picture, in a picker's order", async () => {
    const app = buildApp(false)
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory/groups?nodeType=generate-image" })
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toBe("public, max-age=300")
    const groups = res.json().data as Array<{ group: string; shelf: string; count: number; previewUrl: string | null; previewUrls: string[] }>
    const catalog = (await app.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=generate-image" })).json().data as Array<{ group?: string; previewUrl?: string | null }>
    const named = [...new Set(catalog.map((preset) => preset.group).filter((group): group is string => typeof group === "string" && group.length > 0))]
    expect([...groups.map((entry) => entry.group)].sort()).toEqual([...named].sort())
    // Shelf by shelf, a shelf's named groups in the design's order, the rest in catalog order.
    const shelfOrder = ["video", "marketing", "photos", "creative", "life", "more", "pro"]
    const rankOf = (group: string) => (presetShelfRank(group) === -1 ? Number.MAX_SAFE_INTEGER : presetShelfRank(group))
    const expected = [...named].sort((a, b) => shelfOrder.indexOf(presetShelf(a)) - shelfOrder.indexOf(presetShelf(b)) || rankOf(a) - rankOf(b))
    expect(groups.map((entry) => entry.group)).toEqual(expected)
    expect(groups.map((entry) => entry.group).indexOf("YouTube")).toBe(0)
    for (const entry of groups) {
      const presets = catalog.filter((preset) => preset.group === entry.group)
      expect(entry.count, entry.group).toBe(presets.length)
      expect(entry.previewUrl, entry.group).toBe(presets.find((preset) => preset.previewUrl)?.previewUrl ?? null)
      // Its first three pictures, in catalog order, each once.
      const pictures = [...new Set(presets.map((preset) => preset.previewUrl).filter((url): url is string => typeof url === "string" && url.length > 0))]
      expect((entry as { previewUrls?: string[] }).previewUrls, entry.group).toEqual(pictures.slice(0, 3))
      expect(["video", "marketing", "photos", "creative", "life", "more", "pro"], entry.group).toContain(entry.shelf)
    }
    expect(groups.find((entry) => entry.group === "YouTube")?.shelf).toBe("video")
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("GET /v1/node-presets/factory/groups requires a nodeType, and answers an empty list for one with no catalog", async () => {
    const app = buildApp(false)
    await app.register(nodePresetRoutes)
    expect((await app.inject({ method: "GET", url: "/v1/node-presets/factory/groups" })).statusCode).toBe(400)
    const none = await app.inject({ method: "GET", url: "/v1/node-presets/factory/groups?nodeType=constructor" })
    expect(none.statusCode).toBe(200)
    expect(none.json().data).toEqual([])
  })

  it("GET /v1/node-presets/factory requires a nodeType", async () => {
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory" })
    expect(res.statusCode).toBe(400)
  })

  // The factory catalog holds no user data (middleware/__tests__/node-presets-factory-public-route.test.ts
  // pins the auth hook); here, the handler itself asks for no identity and no scope.
  it("GET /v1/node-presets/factory needs no user: a tokenless call gets the same catalog, cached like /v1/models", async () => {
    const anonymous = buildApp(false)
    await anonymous.register(nodePresetRoutes)
    const res = await anonymous.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=generate-image" })
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toBe("public, max-age=300")
    const data = res.json().data as Array<Record<string, unknown>>
    expect(data.length).toBeGreaterThan(0)
    for (const p of data) {
      expect(Number.isInteger(p.minReferences), String(p.id)).toBe(true)
      expect(p.needsImage, String(p.id)).toBe((p.minReferences as number) > 0)
      expect(p).toHaveProperty("previewUrl")
      // A committed picture states its own size, so a client boxes it at its shape before it loads.
      if (typeof p.previewUrl === "string" && p.previewUrl.includes("/preset-previews/")) {
        const size = factoryPresetPreviewSize(String(p.id))
        expect({ width: p.previewWidth, height: p.previewHeight }, String(p.id)).toEqual(size)
      }
    }
    expect(data.some((p) => typeof p.previewWidth === "number" && typeof p.previewHeight === "number")).toBe(true)

    const signedIn = buildApp()
    await signedIn.register(nodePresetRoutes)
    const same = await signedIn.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=generate-image" })
    expect(same.statusCode).toBe(200)
    expect(same.json()).toEqual(res.json())
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("GET /v1/node-presets/factory without a nodeType is a 400 even tokenless (never a 401)", async () => {
    const app = buildApp(false)
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  // The catalog is a plain object keyed by node type: a name that is an
  // Object.prototype member must be "no such catalog", never the prototype's
  // member — an anonymous 500 otherwise.
  it("GET /v1/node-presets/factory answers an empty list for a nodeType that names an Object.prototype member", async () => {
    const app = buildApp(false)
    await app.register(nodePresetRoutes)
    for (const nodeType of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const res = await app.inject({ method: "GET", url: `/v1/node-presets/factory?nodeType=${nodeType}` })
      expect(res.statusCode, nodeType).toBe(200)
      expect(res.json().data, nodeType).toEqual([])
    }
  })

  it("GET /v1/node-presets/factory asks an OAuth app for no scope — public data needs no grant", async () => {
    const app = Fastify()
    app.addHook("preHandler", async (req) => {
      const r = req as { userId?: string; appAuthorization?: { appId: string; authorizationId: string; scopes: string[] } }
      r.userId = USER
      r.appAuthorization = { appId: "a", authorizationId: "z", scopes: [] }
    })
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=generate-image" })
    expect(res.statusCode).toBe(200)
  })

  it("the user's own reads still refuse a tokenless call with 401", async () => {
    const app = buildApp(false)
    await app.register(nodePresetRoutes)
    for (const url of ["/v1/node-presets?nodeType=generate-image", "/v1/node-presets/favorites?nodeType=generate-image"]) {
      const res = await app.inject({ method: "GET", url })
      expect(res.statusCode, url).toBe(401)
    }
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("withholds factory presets when the deployment disables them", async () => {
    const previous = process.env.NODARO_SURFACE_PROFILE
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ catalogs: { required: true, factoryPresets: false } })
    __resetSurfaceProfileCacheForTests()
    try {
      const app = buildApp()
      await app.register(nodePresetRoutes)
      const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=person" })
      expect(res.statusCode).toBe(200)
      expect(res.json().data).toEqual([])
      await app.close()
    } finally {
      if (previous === undefined) delete process.env.NODARO_SURFACE_PROFILE
      else process.env.NODARO_SURFACE_PROFILE = previous
      __resetSurfaceProfileCacheForTests()
    }
  })

  // A deployment's own presets (lib/presets/app-presets.ts, registerPresetPack)
  // ride the same public, cached catalog: after the bundled ones, or alone.
  describe("a registered preset pack", () => {
    const LOOK = {
      id: "generate-image/deployment-look",
      name: "Deployment look",
      group: "Deployment",
      data: { provider: "gpt-image-2", prompt: "restyle {image:1} as a watercolor" },
      previewUrl: "https://media.example.test/presets/deployment-look.webp",
    }
    const SERVED = {
      id: LOOK.id,
      name: LOOK.name,
      group: LOOK.group,
      data: LOOK.data,
      minReferences: 1,
      needsImage: true,
      previewUrl: LOOK.previewUrl,
    }

    async function factory(nodeType: string): Promise<Array<Record<string, unknown>>> {
      const app = buildApp(false)
      await app.register(nodePresetRoutes)
      const res = await app.inject({ method: "GET", url: `/v1/node-presets/factory?nodeType=${nodeType}` })
      expect(res.statusCode).toBe(200)
      expect(res.headers["cache-control"]).toBe("public, max-age=300")
      await app.close()
      return res.json().data
    }

    afterEach(() => {
      resetPresetPacks()
      delete process.env.NODARO_SURFACE_PROFILE
      __resetSurfaceProfileCacheForTests()
    })

    it("is served after the bundled presets", async () => {
      const bundled = await factory("generate-image")
      registerPresetPack({ nodeType: "generate-image", presets: [LOOK] })
      const served = await factory("generate-image")
      expect(served.slice(0, bundled.length)).toEqual(bundled)
      expect(served).toHaveLength(bundled.length + 1)
      expect(served.at(-1)).toEqual(SERVED)
    })

    it("is served alone when the deployment switches factory presets off", async () => {
      process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ catalogs: { required: true, factoryPresets: false } })
      __resetSurfaceProfileCacheForTests()
      registerPresetPack({ nodeType: "generate-image", presets: [LOOK] })
      expect(await factory("generate-image")).toEqual([SERVED])
      expect(await factory("generate-video")).toEqual([])
    })
  })

  // ── Favorites ────────────────────────────────────────────────────────────
  it("GET /v1/node-presets/favorites returns the user's favorite ids, most-recent first", async () => {
    fromMock.mockReturnValue(
      makeQB({ rows: [{ preset_id: "generate-image/character-board" }, { preset_id: "p-uuid" }] }),
    )
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/favorites?nodeType=generate-image" })
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual(["generate-image/character-board", "p-uuid"])
  })

  it("GET /v1/node-presets/favorites requires a nodeType", async () => {
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/favorites" })
    expect(res.statusCode).toBe(400)
  })

  it("POST /v1/node-presets/favorites adds a favorite (idempotent upsert)", async () => {
    const qb = makeQB({})
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets/favorites",
      payload: { nodeType: "generate-image", presetId: "generate-image/character-board" },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual({ success: true })
    expect(qb.upsert).toHaveBeenCalled()
  })

  it("DELETE /v1/node-presets/favorites requires nodeType and presetId", async () => {
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "DELETE", url: "/v1/node-presets/favorites?nodeType=generate-image" })
    expect(res.statusCode).toBe(400)
  })

  it("DELETE /v1/node-presets/favorites removes a favorite", async () => {
    const qb = makeQB({})
    fromMock.mockReturnValue(qb)
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const url = "/v1/node-presets/favorites?nodeType=generate-image&presetId=" + encodeURIComponent("generate-image/character-board")
    const res = await app.inject({ method: "DELETE", url })
    expect(res.statusCode).toBe(200)
    expect(qb.delete).toHaveBeenCalled()
  })

  it("favorites writes need assets:write from an OAuth app — presets:read alone is refused", async () => {
    const app = Fastify()
    app.addHook("preHandler", async (req) => {
      const r = req as { userId?: string; appAuthorization?: { appId: string; authorizationId: string; scopes: string[] } }
      r.userId = USER
      r.appAuthorization = { appId: "a", authorizationId: "z", scopes: ["presets:read"] }
    })
    await app.register(nodePresetRoutes)
    const res = await app.inject({
      method: "POST",
      url: "/v1/node-presets/favorites",
      payload: { nodeType: "generate-image", presetId: "x" },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toMatchObject({ code: "insufficient_scope", missingScope: "assets:write" })
  })

  it("LIST enforces presets:read for OAuth app tokens (403 without, 200 with)", async () => {
    type AuthReq = { userId?: string; appAuthorization?: { appId: string; authorizationId: string; scopes: string[] } }
    fromMock.mockReturnValue(makeQB({ rows: [] }))

    const noScope = Fastify()
    noScope.addHook("preHandler", async (req) => {
      const r = req as AuthReq
      r.userId = USER
      r.appAuthorization = { appId: "a", authorizationId: "z", scopes: [] }
    })
    await noScope.register(nodePresetRoutes)
    const r1 = await noScope.inject({ method: "GET", url: "/v1/node-presets" })
    expect(r1.statusCode).toBe(403)
    expect(r1.json().error.code).toBe("insufficient_scope")

    const withScope = Fastify()
    withScope.addHook("preHandler", async (req) => {
      const r = req as AuthReq
      r.userId = USER
      r.appAuthorization = { appId: "a", authorizationId: "z", scopes: ["presets:read"] }
    })
    await withScope.register(nodePresetRoutes)
    const r2 = await withScope.inject({ method: "GET", url: "/v1/node-presets" })
    expect(r2.statusCode).toBe(200)
  })

  // Every credential kind on every write route: node-presets-write-access.test.ts.
  // Here, the two that changed meaning when writes opened to programmatic clients.
  const WRITE_ROUTES: Array<{ method: "POST" | "PATCH" | "DELETE"; url: string; payload?: Record<string, unknown> }> = [
    { method: "POST", url: "/v1/node-presets", payload: { nodeType: "t", name: "n", data: { prompt: "x" } } },
    { method: "PATCH", url: "/v1/node-presets/00000000-0000-4000-8000-000000000aaa", payload: { name: "n" } },
    { method: "DELETE", url: "/v1/node-presets/00000000-0000-4000-8000-000000000aaa" },
    { method: "POST", url: "/v1/node-presets/import", payload: { presets: [{ nodeType: "t", name: "n", data: { prompt: "x" } }] } },
    { method: "POST", url: "/v1/node-presets/reorder", payload: { presets: [] } },
  ]

  it("write routes refuse an OAuth app holding only presets:read (writes need assets:write)", async () => {
    type AuthReq = { userId?: string; appAuthorization?: { appId: string; authorizationId: string; scopes: string[] } }
    fromMock.mockReturnValue(makeQB({ single: { id: "p", user_id: USER, node_type: "t", name: "n", description: null, data: {}, created_at: "", updated_at: "" } }))
    const app = Fastify()
    app.addHook("preHandler", async (req) => {
      const r = req as AuthReq
      r.userId = USER
      r.appAuthorization = { appId: "a", authorizationId: "z", scopes: ["presets:read"] }
    })
    await app.register(nodePresetRoutes)
    for (const route of WRITE_ROUTES) {
      const res = await app.inject({ method: route.method, url: route.url, payload: route.payload })
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(403)
      expect(res.json().error.code, `${route.method} ${route.url}`).toBe("insufficient_scope")
    }
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("write routes accept the user's own personal API key", async () => {
    type AuthReq = { userId?: string; authKind?: string; apiToken?: { userId: string; workflowIds: string[] } }
    fromMock.mockReturnValue(makeQB({ single: { id: "p", user_id: USER, node_type: "t", name: "n", description: null, data: { prompt: "x" }, created_at: "", updated_at: "" } }))
    const app = Fastify()
    app.addHook("preHandler", async (req) => {
      const r = req as AuthReq
      r.userId = USER
      r.authKind = "api_token"
      r.apiToken = { userId: USER, workflowIds: [] }
    })
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "POST", url: "/v1/node-presets", payload: { nodeType: "t", name: "n", data: { prompt: "x" } } })
    expect(res.statusCode).toBe(201)
  })

  it("write routes still work for first-party JWT sessions (no appAuthorization / apiToken)", async () => {
    // Guard must NOT block the editor (Supabase JWT → neither field set).
    fromMock.mockReturnValue(makeQB({ single: { id: "p", user_id: USER, node_type: "t", name: "n", description: null, data: { prompt: "x" }, created_at: "", updated_at: "" } }))
    const app = buildApp()
    await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "POST", url: "/v1/node-presets", payload: { nodeType: "t", name: "n", data: { prompt: "x" } } })
    expect(res.statusCode).toBe(201)
  })
})


describe("app setting presets", () => {
  beforeEach(() => vi.clearAllMocks())
  const config = { schemaVersion: 1, provider: "seedance-2-5", resolution: "480p", segmentSec: "max", renderMethod: "extend", anchorMode: "upfront", citeStyle: "bare", promptTiming: true, textOnly: false, interactive: true, anchorGates: false, musicGates: true, musicSource: "generated" }
  it("round-trips 2K video settings in portable render presets", async () => {
    const { portablePresetData } = await import("../../lib/presets/app-presets.js")
    const data = { ...config, provider: "pixverse-v7", resolution: "2k", renderMethod: "keyframes" }
    expect(portablePresetData("recast-render", data)).toEqual(data)
  })
  it("serves complete immutable factory snapshots", async () => {
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets/factory?nodeType=recast-render" })
    expect(res.json().data).toHaveLength(3)
    expect(res.json().data[0].data).toEqual(config)
    expect(fromMock).not.toHaveBeenCalled()
  })
  it("rejects project content on create and import before writing", async () => {
    const app = buildApp(); await app.register(nodePresetRoutes)
    for (const data of [{ ...config, source: { url: "https://private/source" } }, { ...config, schemaVersion: 2 }, { ...config, promptTiming: "yes" }]) {
      const preset = { nodeType: "recast-render", name: "Mine", data }
      expect((await app.inject({ method: "POST", url: "/v1/node-presets", payload: preset })).statusCode).toBe(400)
      expect((await app.inject({ method: "POST", url: "/v1/node-presets/import", payload: { presets: [preset] } })).statusCode).toBe(400)
    }
    expect(fromMock).not.toHaveBeenCalled()
  })
  it("checks the owned preset namespace before replacing data", async () => {
    const qb = makeQB({ single: { id: "p1", node_type: "recast-render", data: config } })
    fromMock.mockReturnValue(qb)
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "PATCH", url: "/v1/node-presets/p1", payload: { data: { ...config, cast: {} } } })
    expect(res.statusCode).toBe(400)
    expect(qb.eq).toHaveBeenCalledWith("user_id", USER)
    expect(qb.update).not.toHaveBeenCalled()
  })
  it("returns a conflict when a concurrent edit wins the timestamp condition", async () => {
    const owned = makeQB({ single: { id: "p1", node_type: "recast-render", data: config } })
    const stale = makeQB({ error: { code: "PGRST116" } })
    fromMock.mockReturnValueOnce(owned).mockReturnValueOnce(stale)
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "PATCH", url: "/v1/node-presets/p1", payload: { name: "Renamed", expectedUpdatedAt: "2026-09-16T15:00:00+00:00" } })
    expect(res.statusCode).toBe(409)
    expect(stale.eq).toHaveBeenCalledWith("updated_at", "2026-09-16T15:00:00+00:00")
    expect(stale.eq).toHaveBeenCalledWith("user_id", USER)
  })
  it("does not delete a newer preset or its favorites after a revision conflict", async () => {
    const owned = makeQB({ rows: [{ id: PRESET_ID }] })
    const stale = makeQB({ error: { code: "PGRST116" } })
    fromMock.mockReturnValueOnce(owned).mockReturnValueOnce(stale)
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "DELETE", url: `/v1/node-presets/${PRESET_ID}?expectedUpdatedAt=2026-09-16T15%3A00%3A00Z` })
    expect(res.statusCode).toBe(409)
    expect(owned.eq).toHaveBeenCalledWith("user_id", USER)
    expect(stale.eq).toHaveBeenCalledWith("user_id", USER)
    expect(stale.eq).toHaveBeenCalledWith("updated_at", "2026-09-16T15:00:00Z")
    expect(fromMock).toHaveBeenCalledTimes(2)
  })
  it("a revisioned delete of a preset that is not the caller's is a 404, never a 409, and deletes nothing", async () => {
    const absent = makeQB({ rows: [] })
    fromMock.mockReturnValue(absent)
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "DELETE", url: `/v1/node-presets/${PRESET_ID}?expectedUpdatedAt=2026-09-16T15%3A00%3A00Z` })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
    expect(absent.delete).not.toHaveBeenCalled()
  })
  it("a malformed id is a 404 on delete, before the database is asked", async () => {
    const app = buildApp(); await app.register(nodePresetRoutes)
    for (const url of ["/v1/node-presets/not-a-uuid", "/v1/node-presets/p1?expectedUpdatedAt=2026-09-16T15%3A00%3A00Z"]) {
      const res = await app.inject({ method: "DELETE", url })
      expect(res.statusCode).toBe(404)
      expect(res.json().error.code).toBe("not_found")
    }
    expect(fromMock).not.toHaveBeenCalled()
  })
  it("does not update a preset absent from the caller's library", async () => {
    const absent = makeQB({ error: { code: "PGRST116" } })
    fromMock.mockReturnValue(absent)
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "PATCH", url: "/v1/node-presets/other-user", payload: { name: "Changed" } })
    expect(res.statusCode).toBe(404)
    expect(absent.eq).toHaveBeenCalledWith("user_id", USER)
    expect(absent.update).not.toHaveBeenCalled()
  })
  it("preserves false checkbox values and hides invalid legacy app data", async () => {
    const data = { ...config, interactive: false, musicGates: false, promptTiming: false }
    const qb = makeQB({ rows: [
      { id: "valid", node_type: "recast-render", data },
      { id: "invalid", node_type: "recast-render", data: { ...data, source: "private" } },
    ] })
    fromMock.mockReturnValue(qb)
    const app = buildApp(); await app.register(nodePresetRoutes)
    const res = await app.inject({ method: "GET", url: "/v1/node-presets?nodeType=recast-render" })
    expect(res.json().data[0].data).toEqual(data)
    expect(res.json().data[1].data).toEqual({})
  })

})
