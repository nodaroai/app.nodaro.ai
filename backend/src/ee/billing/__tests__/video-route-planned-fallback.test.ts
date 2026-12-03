// @test-units-by-name it names only Seedance price ids and the Pro run services, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A Pro run's planned pricing (video-route-planned.ts `routedRunPricing`, behind
 * the Generate Video Pro and Edit Video Pro estimates and holds) on a model the
 * saved policy puts on the route: a plan the route declines is priced as the
 * default run (undefined: the default pricing stands) where the route says it
 * does not take the model exclusively (lib/route-choices.ts) — as each segment's
 * admission falls back. Exclusive, a route that cannot take the model, and a
 * route that says nothing keep today's refusal.
 */
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: () => ({}) } }))

const { routedRunPricing, routedGenerateVideoProPricing, routedEditVideoProPricing } = await import("../video-route-planned.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")

const PLAN = { service: "generate-video-pro", provider: "seedance-2-5", resolution: "720p", segmentDurations: [8, 8], tailSec: 2, feeBase: 10, feeId: "generate-video-pro" }

/** A V2 route that knows every model (unless told otherwise) and quotes plans with `quotePlan`. */
function route(opts: { routeChoices?: (m: string) => unknown; quotePlan?: ((p: unknown) => unknown) | null; capable?: boolean } = {}) {
  return {
    accepts: () => null,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    prices: () => [],
    capable: () => opts.capable ?? true,
    ...(opts.quotePlan === null ? {} : { quotePlan: opts.quotePlan ?? (() => null) }),
    ...(opts.routeChoices ? { routeChoices: opts.routeChoices } : {}),
  } as never
}
const notExclusive = () => ({ exclusive: false, cannotServe: null })

beforeEach(() => {
  h.settings = { cost_markup_percent: 0, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
  _resetAlternateRoutePricesForTests()
})

describe("a Pro run's planned pricing on a route-priced model", () => {
  it("not exclusive: a plan the route declines is priced as the default run (the default pricing stands)", async () => {
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive }) })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(routedRunPricing(PLAN)).resolves.toBeUndefined()
    await expect(routedGenerateVideoProPricing({ segmentDurations: [8, 8], tailSec: 2, feeBase: 10 }, { provider: "seedance-2-5" })).resolves.toBeUndefined()
    await expect(routedEditVideoProPricing("seedance-2-5", { spanStartSec: 4, segmentDurations: [8], refsSecReserve: 4, reserveResolution: "720p", feeBase: 10 })).resolves.toBeUndefined()
    warn.mockRestore()
  })

  it("not exclusive: a plan the route quotes is still priced on the route", async () => {
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive, quotePlan: () => ({ routeId: "r1", usd: CREDIT_BASE_USD * 100, billedSeconds: 8 }) }) })
    const priced = await routedRunPricing(PLAN)
    expect(priced?.segmentChargedCredits).toHaveLength(2)
    expect(priced?.quote).toEqual(expect.any(String))
  })

  it("exclusive: a declined plan is refused, as today", async () => {
    setPluginServices({ alternateRoutes: route({ routeChoices: () => ({ exclusive: true, cannotServe: null }) }) })
    await expect(routedRunPricing(PLAN)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError", reason: "other" })
  })

  it("no routeChoices member: a declined plan is refused, as today", async () => {
    setPluginServices({ alternateRoutes: route() })
    await expect(routedRunPricing(PLAN)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError", reason: "other" })
  })

  it("unavailable: no route here quotes plans, or the route cannot take the model — refused, whatever the fallback", async () => {
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive, quotePlan: null }) })
    await expect(routedRunPricing(PLAN)).rejects.toMatchObject({ reason: "unavailable" })
    _resetRouteChoicesForTests()
    _resetAlternateRoutePricesForTests()
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive, capable: false }) })
    await expect(routedRunPricing(PLAN)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
  })

  it("a continuation of a run already on the route never falls back", async () => {
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive }) })
    await expect(routedRunPricing(PLAN, "alternate")).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
  })
})

describe("a plugin parent's quote of its reference-video child (routedRefVideoHoldQuote)", () => {
  const CHILD = { provider: "seedance-2-5", resolution: "720p", duration: -1, referenceTaskType: "edit", durationsSec: [6], routeService: "cast-swap" }

  it("not exclusive: a child the route declines is quoted at the default price (null), as its admission holds it", async () => {
    const { routedRefVideoHoldQuote } = await import("../video-route-admission.js")
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive }) })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(routedRefVideoHoldQuote(CHILD)).resolves.toBeNull()
    warn.mockRestore()
  })

  it("not exclusive: a child the route quotes is still quoted on the route", async () => {
    const { routedRefVideoHoldQuote } = await import("../video-route-admission.js")
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive, quotePlan: () => ({ routeId: "r1", usd: CREDIT_BASE_USD * 60, billedSeconds: 6 }) }) })
    const quoted = await routedRefVideoHoldQuote(CHILD)
    expect(quoted).toEqual({ hold: quoted!.expected, expected: expect.any(Number) })
    expect(quoted!.hold).toBeGreaterThan(0)
  })

  it("exclusive, or no answer: a declined child is refused, as today; an unreadable clip is refused whatever the fallback", async () => {
    const { routedRefVideoHoldQuote } = await import("../video-route-admission.js")
    setPluginServices({ alternateRoutes: route({ routeChoices: () => ({ exclusive: true, cannotServe: null }) }) })
    await expect(routedRefVideoHoldQuote(CHILD)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
    _resetRouteChoicesForTests()
    _resetAlternateRoutePricesForTests()
    setPluginServices({ alternateRoutes: route() })
    await expect(routedRefVideoHoldQuote(CHILD)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: route({ routeChoices: notExclusive }) })
    await expect(routedRefVideoHoldQuote({ ...CHILD, durationsSec: [null] })).rejects.toMatchObject({ reason: "reference_unreadable" })
  })
})
