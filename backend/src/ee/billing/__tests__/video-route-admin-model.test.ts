// @test-units-by-name it names only routable video model ids, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * One model's routing choice changed from outside the Admin -> Video route
 * page (a plugin's admin panel, through the toolkit): the same row, the same
 * checks and the same audit as the page's own save.
 */
const h = vi.hoisted(() => ({
  row: null as { value: unknown; updatedAt: string | null } | null,
  writes: [] as unknown[],
  audits: [] as Record<string, unknown>[],
  admin: true,
  schema: "whole" as string,
  beforeWrite: null as null | (() => void),
}))
vi.mock("@/lib/video-route-policy-store.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/video-route-policy-store.js")>()),
  readVideoRoutePolicy: async () => {
    const { parseVideoRoutePolicy } = await import("@/lib/video-route-policy.js")
    return { policy: h.row ? parseVideoRoutePolicy(h.row.value) : null, updatedAt: h.row?.updatedAt ?? null }
  },
  updateSettingsRow: async (_key: string, change: (raw: unknown, at: string | null) => unknown) => {
    // (A test can have another admin save between this save's read and its write, once.)
    const between = h.beforeWrite
    h.beforeWrite = null
    between?.()
    const next = change(h.row?.value ?? null, h.row?.updatedAt ?? null)
    if (next === undefined) return undefined
    h.writes.push(next)
    h.row = { value: next, updatedAt: "2026-12-03T00:00:01.000Z" }
    return next
  },
}))
vi.mock("@/lib/video-route-schema.js", () => ({ videoRouteSchemaState: async () => ({ status: h.schema, missing: h.schema === "incomplete" ? ["a trigger"] : [] }) }))
vi.mock("@/lib/admin-check.js", () => ({ checkIsAdmin: async () => h.admin }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: (table: string) => ({ insert: async (row: Record<string, unknown>) => { if (table === "admin_actions") h.audits.push(row); return { error: null } } }) },
}))

const { readRoutedModels, setRoutedModel } = await import("../video-route-admin-model.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")

const ADMIN = "11111111-1111-4111-8111-111111111111"
const saved = (models: Record<string, unknown>) => ({ value: { ...defaultVideoRoutePolicy(), models, failureAlert: { failures: 7, windowMinutes: 20 } }, updatedAt: "2026-12-03T00:00:00.000Z" })

beforeEach(() => {
  h.row = saved({ "seedance-2-5": { route: "alternate" } })
  h.writes = []
  h.audits = []
  h.admin = true
  h.schema = "whole"
  _resetPluginServicesForTests()
})

describe("readRoutedModels", () => {
  it("answers the saved per-model choices, and nothing when nothing is saved", async () => {
    expect(await readRoutedModels()).toEqual({ "seedance-2-5": { route: "alternate" } })
    h.row = null
    expect(await readRoutedModels()).toEqual({})
  })
})

describe("setRoutedModel", () => {
  it("changes one model and keeps every other model and every threshold", async () => {
    h.row = saved({ "seedance-2-5": { route: "alternate" }, "magi-2": { route: "alternate" } })
    await setRoutedModel("seedance-2-5", null, ADMIN)
    const written = h.writes.at(-1) as { models: Record<string, unknown>; failureAlert: unknown }
    expect(written.models).toEqual({ "magi-2": { route: "alternate" } })
    expect(written.failureAlert).toEqual({ failures: 7, windowMinutes: 20 })
  })

  it("routes a model, per service too, and audits the change as the admin who made it", async () => {
    await setRoutedModel("seedance-2", { route: "default", services: { "image-to-video": "alternate" } }, ADMIN)
    const written = h.writes.at(-1) as { models: Record<string, unknown> }
    expect(written.models["seedance-2"]).toEqual({ route: "default", services: { "image-to-video": "alternate" } })
    expect(h.audits).toHaveLength(1)
    expect(h.audits[0]).toMatchObject({ admin_user_id: ADMIN, action: "update_video_route_policy", target_type: "app_setting" })
    expect((h.audits[0]!.payload as { after: { models: Record<string, unknown> } }).after.models["seedance-2"]).toBeDefined()
  })

  it("refuses an actor who is not a platform admin, writing nothing", async () => {
    h.admin = false
    await expect(setRoutedModel("seedance-2", { route: "alternate" }, ADMIN)).rejects.toThrow(/admin/)
    expect(h.writes).toEqual([])
  })

  it("refuses a model no route can be chosen for, writing nothing", async () => {
    await expect(setRoutedModel("flux-pro", { route: "alternate" }, ADMIN)).rejects.toThrow(/routable/)
    expect(h.writes).toEqual([])
  })

  it("adds a route only over a schema proven whole, as the page does; removing one never asks", async () => {
    h.schema = "incomplete"
    await expect(setRoutedModel("seedance-2", { route: "alternate" }, ADMIN)).rejects.toThrow(/schema/)
    expect(h.writes).toEqual([])
    await setRoutedModel("seedance-2-5", null, ADMIN)
    expect(h.writes).toHaveLength(1)
  })

  it("a save made by someone else between this save's read and its write is never overwritten: this one is decided again on it", async () => {
    h.row = saved({ "seedance-2-5": { route: "alternate" } })
    // Another admin removes Seedance 2.5's route meanwhile; this save adds MAGI-2's.
    h.beforeWrite = () => { h.row = { value: { ...defaultVideoRoutePolicy(), models: {} }, updatedAt: "2026-12-03T00:00:00.500Z" } }
    await setRoutedModel("magi-2", { route: "alternate" }, ADMIN)
    const written = h.writes.at(-1) as { models: Record<string, unknown> }
    expect(written.models).toEqual({ "magi-2": { route: "alternate" } })
  })

  it("an environment's first save keeps what the route takes today, so no traffic moves silently", async () => {
    h.row = null
    setPluginServices({
      alternateRoutes: {
        accepts: () => null, start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" }),
        legacyRouting: () => [{ model: "seedance-2", service: "image-to-video" }],
      },
    })
    await setRoutedModel("magi-2", { route: "alternate" }, ADMIN)
    const written = h.writes.at(-1) as { models: Record<string, unknown> }
    expect(written.models["seedance-2"]).toEqual({ route: "default", services: { "image-to-video": "alternate" } })
    expect(written.models["magi-2"]).toEqual({ route: "alternate" })
  })
})
