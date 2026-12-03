import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The choices of a routable video model hidden right now (lib/route-choices.ts):
 *  - no route service, or one without `routeChoices`: nothing hidden, nothing read;
 *  - a model the route takes exclusively: its `cannotServe` values hidden;
 *  - a model it does not take exclusively: nothing hidden, and it falls back to
 *    the default provider (whatever the saved policy says);
 *  - a model it says nothing of: nothing hidden, no fallback (today's behaviour);
 *  - a throw or a malformed answer: nothing said of that model;
 *  - a process without the plugins reads the environment's published copy.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  settingsReads: 0,
  rowWrites: [] as unknown[],
}))
vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: async () => {
    h.settingsReads++
    return h.settings
  },
}))
vi.mock("@/lib/video-route-policy-store.js", () => ({
  updateSettingsRow: async (key: string, change: (raw: unknown) => unknown) => {
    const next = change(null)
    if (next !== undefined) h.rowWrites.push({ key, next })
    return next
  },
}))

const { routeChoicesNow, routeChoicesFrom, publishedRouteChoices, _resetRouteChoicesForTests } = await import("../route-choices.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../private-plugins/services-registry.js")
const { getRuntimeEnv } = await import("../runtime-env.js")

type Answer = { exclusive?: unknown; cannotServe?: Record<string, unknown[]> } | null
function serviceWith(routeChoices?: (model: string) => Answer) {
  return {
    accepts: () => null,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    ...(routeChoices ? { routeChoices } : {}),
  }
}

/** Lets the fire-and-forget publish (a dynamic import, then the write) land. */
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  h.settings = {}
  h.settingsReads = 0
  h.rowWrites = []
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
})

describe("routeChoicesNow — the one answer every surface reads", () => {
  it("with the plugins loaded and no route service: nothing hidden, nothing read", async () => {
    setPluginServices({})
    const now = await routeChoicesNow()
    expect(now.byModel).toEqual({})
    expect(now.hiddenFor("seedance-2-5")).toBeNull()
    expect(now.mayHide("seedance-2-5")).toBe(false)
    expect(now.fallsBackToDefault("seedance-2-5")).toBe(false)
    expect(h.settingsReads).toBe(0)
    expect(h.rowWrites).toEqual([])
  })

  it("a route service without routeChoices (an older plugin): nothing hidden, nothing read", async () => {
    setPluginServices({ alternateRoutes: serviceWith() as never })
    const now = await routeChoicesNow()
    expect(now.byModel).toEqual({})
    expect(now.fallsBackToDefault("seedance-2-5")).toBe(false)
    expect(h.settingsReads).toBe(0)
  })

  it("an exclusive model hides what the route cannot serve; another model hides nothing", async () => {
    setPluginServices({
      alternateRoutes: serviceWith((m) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { resolution: ["1080p", "4k"], duration: [15, -1], sound: [true], bogus: ["x"] } } : null)) as never,
    })
    const now = await routeChoicesNow()
    expect(now.byModel).toEqual({ "seedance-2-5": { resolution: ["1080p", "4k"], duration: ["15", "auto"], sound: ["on"] } })
    expect(now.hiddenFor("seedance-2-5", "image-to-video")).toEqual(now.byModel["seedance-2-5"])
    expect(now.mayHide("seedance-2-5")).toBe(true)
    expect(now.fallsBackToDefault("seedance-2-5")).toBe(false)
    expect(now.hiddenFor("seedance-2")).toBeNull()
    expect(now.mayHide("seedance-2")).toBe(false)
    // Nothing read for any of it: the settings are not part of the answer.
    expect(h.settingsReads).toBe(0)
  })

  it("a non-exclusive answer hides what it names (no path can serve it) and still falls back for what the route declines", async () => {
    setPluginServices({ alternateRoutes: serviceWith((m) => (m === "seedance-2-5" ? { exclusive: false, cannotServe: { resolution: ["1080p"] } } : null)) as never })
    const now = await routeChoicesNow()
    expect(now.byModel).toEqual({ "seedance-2-5": { resolution: ["1080p"] } })
    expect(now.hiddenFor("seedance-2-5")).toEqual({ resolution: ["1080p"] })
    expect(now.mayHide("seedance-2-5")).toBe(true)
    expect(now.fallsBackToDefault("seedance-2-5")).toBe(true)
  })

  it("cannotServe is hidden whenever answered, whatever exclusive says; an empty one, or no answer, hides nothing", () => {
    const notExclusive = routeChoicesFrom({ "seedance-2-5": { exclusive: false, cannotServe: { resolution: ["1080p"] } } })
    expect(notExclusive.hiddenFor("seedance-2-5", "text-to-video")).toEqual({ resolution: ["1080p"] })
    expect(notExclusive.fallsBackToDefault("seedance-2-5")).toBe(true)
    // The default provider is its fallback: the plugin answers an empty list, and nothing is hidden.
    const empty = routeChoicesFrom({ "seedance-2-5": { exclusive: false, cannotServe: null } })
    expect(empty.byModel).toEqual({})
    expect(empty.mayHide("seedance-2-5")).toBe(false)
    expect(empty.fallsBackToDefault("seedance-2-5")).toBe(true)
    // Exclusive with nothing it cannot serve: nothing hidden, and no fallback.
    const exclusive = routeChoicesFrom({ "seedance-2-5": { exclusive: true, cannotServe: null } })
    expect(exclusive.byModel).toEqual({})
    expect(exclusive.fallsBackToDefault("seedance-2-5")).toBe(false)
    // No answer for a model: nothing hidden, no fallback.
    expect(notExclusive.hiddenFor("seedance-2")).toBeNull()
    expect(notExclusive.fallsBackToDefault("seedance-2")).toBe(false)
  })

  it("a member that throws, or answers without a boolean `exclusive`, says nothing of that model", async () => {
    setPluginServices({
      alternateRoutes: serviceWith((m) => {
        if (m === "seedance-2-5") throw new Error("snapshot not ready")
        if (m === "seedance-2") return { cannotServe: { resolution: ["1080p"] } }
        if (m === "magi-2") return { exclusive: "yes", cannotServe: { resolution: ["1080p"] } }
        return null
      }) as never,
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const now = await routeChoicesNow()
    warn.mockRestore()
    expect(now.byModel).toEqual({})
    for (const m of ["seedance-2-5", "seedance-2", "magi-2"]) expect(now.fallsBackToDefault(m), m).toBe(false)
  })

  it("publishes what it read for its environment once, and again only when it changes", async () => {
    let wide = true
    setPluginServices({ alternateRoutes: serviceWith(() => ({ exclusive: true, cannotServe: { resolution: wide ? ["1080p", "4k"] : ["4k"] } })) as never })
    await routeChoicesNow()
    await routeChoicesNow()
    await settle()
    expect(h.rowWrites).toHaveLength(1)
    wide = false
    await routeChoicesNow()
    await settle()
    expect(h.rowWrites).toHaveLength(2)
    const written = (h.rowWrites[1] as { next: Record<string, unknown> }).next
    expect(publishedRouteChoices(written)["seedance-2-5"]).toEqual({ exclusive: true, cannotServe: { resolution: ["4k"] } })
  })

  it("a process without the plugins reads its environment's published copy, the fallback included", async () => {
    h.settings = {
      video_route_listing: {
        [getRuntimeEnv()]: {
          v2: true, capable: [], pricesUsd: {}, at: "",
          choices: { "magi-2": { exclusive: true, cannotServe: { aspectRatio: ["21:9"] } }, "seedance-2": { exclusive: false, cannotServe: null } },
        },
        "some-other-env": { choices: { "seedance-2-5": { exclusive: true, cannotServe: { resolution: ["480p"] } } } },
      },
    }
    const now = await routeChoicesNow()
    expect(now.byModel).toEqual({ "magi-2": { aspectRatio: ["21:9"] } })
    expect(now.fallsBackToDefault("seedance-2")).toBe(true)
    expect(now.fallsBackToDefault("seedance-2-5")).toBe(false)
    expect(h.rowWrites).toEqual([])
  })

  it("a process without the plugins and nothing published: nothing hidden", async () => {
    h.settings = {}
    const now = await routeChoicesNow()
    expect(now.byModel).toEqual({})
  })
})
