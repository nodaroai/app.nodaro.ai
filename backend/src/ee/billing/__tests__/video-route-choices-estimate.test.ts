// @test-units-by-name it names only video node types and Seedance price ids, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Every estimate of a workflow (the editor's Run, `POST /v1/credits/estimate-workflow`,
 * an app's listed price) refuses a node whose saved settings make a choice its
 * model is not offered right now (lib/route-choices.ts), as its run's admission
 * refuses it: `route_cannot_take_request`, `choice_not_offered`, naming the
 * choice. A value the model is offered is priced as always, and with no route
 * service nothing changes.
 */
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
      chain.maybeSingle = async () => ({ data: null, error: null })
      chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
      // The price table's read: no stored rows (the static prices).
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))

const { CreditsService } = await import("../credits.js")
// Registers the routed node estimators, so an estimate here asks admission's own decision (`estimateRoutedNode`).
await import("../video-route-admission.js")
const { routedListedPrice } = await import("../video-route-listing.js")
const { estimateWorkflowListingCredits } = await import("../credits.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")

const service = (routeChoices?: (model: string) => unknown) => ({
  accepts: () => null,
  start: async () => ({ taskRef: "t" }),
  poll: async () => ({ state: "running" as const }),
  ...(routeChoices ? { routeChoices } : {}),
})
const node = (data: Record<string, unknown>) => ({ id: "gv", type: "generate-video", data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, generateAudio: false, ...data } })

beforeEach(() => {
  h.settings = { cost_markup_percent: 0, service_margin_percent: {} }
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
  _resetAlternateRoutePricesForTests()
})

describe("a workflow estimate of a node that makes a hidden choice", () => {
  it("is refused by name, as the node's admission refuses it", async () => {
    setPluginServices({ alternateRoutes: service((m) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { resolution: ["1080p"] } } : null)) as never })
    await expect(CreditsService.estimateWorkflowCredits([node({ resolution: "1080p" })], [])).rejects.toMatchObject({
      name: "RouteCannotTakeRequestError", reason: "choice_not_offered", choice: { setting: "resolution", value: "1080p" },
    })
  })

  it("prices a value the model is offered exactly as with no route service", async () => {
    setPluginServices({})
    const plain = await CreditsService.estimateWorkflowCredits([node({ resolution: "720p" })], [])
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: service((m) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { resolution: ["1080p"] } } : null)) as never })
    expect(await CreditsService.estimateWorkflowCredits([node({ resolution: "720p" })], [])).toBe(plain)
    expect(plain).toBeGreaterThan(0)
  })

  it("no route service, or an empty answer (the default provider is the fallback): a hidden-looking value is priced as always", async () => {
    setPluginServices({})
    const plain = await CreditsService.estimateWorkflowCredits([node({ resolution: "1080p" })], [])
    expect(plain).toBeGreaterThan(0)
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: service(() => ({ exclusive: false, cannotServe: null })) as never })
    expect(await CreditsService.estimateWorkflowCredits([node({ resolution: "1080p" })], [])).toBe(plain)
  })

  it("a non-exclusive answer hides what it names too: refused by name", async () => {
    setPluginServices({ alternateRoutes: service(() => ({ exclusive: false, cannotServe: { resolution: ["1080p"] } })) as never })
    await expect(CreditsService.estimateWorkflowCredits([node({ resolution: "1080p" })], [])).rejects.toMatchObject({ reason: "choice_not_offered" })
  })

  it("a setting left unset, and what is wired in, are judged as the run asks them", async () => {
    setPluginServices({ alternateRoutes: service((m) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { sound: ["on"], input: ["first-frame"] } } : null)) as never })
    const { generateAudio: _unset, ...data } = node({ resolution: "720p" }).data
    await expect(CreditsService.estimateWorkflowCredits([{ ...node({}), data }], [])).rejects.toMatchObject({ choice: { setting: "sound", value: "on" } })
    const frame = { id: "img", type: "upload-image", data: { imageUrl: "https://m.example/a.png" } }
    await expect(CreditsService.estimateWorkflowCredits([frame, node({ resolution: "720p" })], [{ source: "img", target: "gv", targetHandle: "startFrame" }]))
      .rejects.toMatchObject({ choice: { setting: "input", value: "first-frame" } })
  })
})

describe("a workflow estimate of a model the saved policy puts on the route", () => {
  /** A V2 route that knows the model and declines every request. */
  const declining = (routeChoices?: (model: string) => unknown) => ({ ...service(routeChoices), prices: () => [], capable: () => true }) as never
  const routed = () => ({ ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } })

  it("a request the route declines, on a model it does not take exclusively, is priced at the default price", async () => {
    setPluginServices({})
    const plain = await CreditsService.estimateWorkflowCredits([node({ resolution: "720p" })], [])
    h.settings = routed()
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: declining(() => ({ exclusive: false, cannotServe: null })) })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await CreditsService.estimateWorkflowCredits([node({ resolution: "720p" })], [])).toBe(plain)
    warn.mockRestore()
  })

  describe("whose route takes at most three reference pictures", () => {
    const pictures = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, type: "upload-image", data: { url: `https://m.example/${i}.png` } }))
    const collect = { id: "all", type: "collect", data: {} }
    const intoCollect = pictures.map(({ id }) => ({ source: id, sourceHandle: "image", target: "all", targetHandle: "in" }))
    const toVideo = { source: "all", sourceHandle: "out-image", target: "gv", targetHandle: "imageReferences" }
    const estimate = (wired: number, usd: number) => {
      setPluginServices({ alternateRoutes: {
        ...service(() => ({ exclusive: false, cannotServe: null })), prices: () => [], capable: () => true,
        accepts: (request: { referenceImageUrls?: readonly string[] }) => ((request.referenceImageUrls?.length ?? 0) > 3 ? null : { routeId: "r1" }),
        quote: () => ({ billedSeconds: 8, usd }),
      } as never })
      return CreditsService.estimateWorkflowCredits([...pictures, collect, node({ resolution: "720p" })], [...intoCollect.slice(0, wired), toVideo])
    }

    it("a wire that brings more of them is priced at no less than the default provider, which runs it", async () => {
      setPluginServices({})
      const byDefault = await CreditsService.estimateWorkflowCredits([node({ resolution: "720p" })], [])
      h.settings = routed()
      _resetRouteChoicesForTests()
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const cheap = await estimate(2, 0.01)
      expect(cheap).toBeLessThan(byDefault)
      expect(await estimate(5, 0.01)).toBe(byDefault)
      // The run may send fewer than are wired: the route's own price where that is the dearer one.
      expect(await estimate(5, 50)).toBe(await estimate(2, 50))
      warn.mockRestore()
    })
  })

  it("a listed id the route prices nothing for lists the default price where the route falls back, and is refused where it does not", () => {
    const view = { v2: true, capable: () => true, accepts: () => null }
    const listing = { policy: routed().video_route_policy, view, pricesUsd: {}, factors: null }
    expect(routedListedPrice({ ...listing, fallsBackToDefault: () => true } as never, "seedance-2-5:8s:720p", null)).toEqual({ routed: false })
    expect(routedListedPrice({ ...listing, fallsBackToDefault: () => false } as never, "seedance-2-5:8s:720p", null)).toEqual({ routed: true, base: undefined })
    expect(routedListedPrice(listing as never, "seedance-2-5:8s:720p", null)).toEqual({ routed: true, base: undefined })
    // A route that cannot take the model at all stays refused, fallback or not.
    expect(routedListedPrice({ ...listing, view: { ...view, capable: () => false }, fallsBackToDefault: () => true } as never, "seedance-2-5:8s:720p", null)).toEqual({ routed: true, base: undefined })
  })

  it("no answer for the model: the declined request is refused, as before", async () => {
    h.settings = routed()
    setPluginServices({ alternateRoutes: declining() })
    await expect(CreditsService.estimateWorkflowCredits([node({ resolution: "720p" })], [])).rejects.toMatchObject({ name: "RouteCannotTakeRequestError" })
  })
})

describe("a publish of a node that makes a hidden choice (the listing)", () => {
  /** A V2 route that knows the model, lists 8 s 720p, and declines what it cannot serve. */
  const route = (routeChoices: (model: string) => unknown) => ({
    accepts: (req: { resolution?: string }) => (req.resolution === "1080p" ? null : { routeId: "r1" }),
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    prices: () => [{ id: "seedance-2-5:8s:720p", usd: 0.2 }],
    capable: () => true,
    quote: () => ({ billedSeconds: 8, usd: 0.2 }),
    routeChoices,
  }) as never
  const routedPolicy = () => ({ ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } })

  it("is priced with the route set aside, never refused, on a route-priced model that hides it", async () => {
    setPluginServices({})
    const asDefault = await CreditsService.estimateWorkflowCredits([node({ resolution: "1080p" })], [])
    h.settings = routedPolicy()
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: route((m) => (m === "seedance-2-5" ? { exclusive: true, cannotServe: { resolution: ["1080p"] } } : null)) })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const listed = await estimateWorkflowListingCredits([node({ resolution: "1080p" })], [], { publishType: "template" })
    warn.mockRestore()
    expect(listed.preview).toBe(asDefault)
    // The run itself is still refused by name while hidden.
    await expect(CreditsService.estimateWorkflowCredits([node({ resolution: "1080p" })], [])).rejects.toMatchObject({ reason: "choice_not_offered" })
  })
})
