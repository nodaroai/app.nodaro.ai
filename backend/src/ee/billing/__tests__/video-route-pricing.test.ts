// @test-units-by-name it reads only the routable models' price ids, never a node unit
import { describe, expect, it } from "vitest"
import { CREDIT_BASE_USD, SEEDANCE_2_PROVIDERS } from "@nodaro/shared/models"
import { creditsToUsd } from "@nodaro/shared/credits"
import { ROUTABLE_VIDEO_MODELS, ROUTED_PRICE_HEADS, isRoutablePriceId, routeIgnoresSeed, routeTakesResolution } from "@nodaro/render-rules"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { applyServiceMarkup } from "../service-margin.js"
import { STATIC_CREDIT_COSTS, PriceNotConfiguredError, chargedPriceTableFrom } from "../credits.js"
import {
  ROUTE_PRICE_ROUND_TO,
  routeUsdToBaseCredits,
  routedChargedCredits,
  routedListedPrice,
  routedPriceIdOf,
  routedQuote,
  routedSettlementCredits,
} from "../video-route-pricing.js"
import { defaultVideoRoutePolicy, isRoutableVideoModel, type VideoRoutePolicy } from "../../../lib/video-route-policy.js"
import type { RouteView } from "../../../lib/video-route-decision.js"
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "../../../lib/private-plugins/types.js"

const settings = { cost_markup_percent: 20, service_margin_percent: {} } as Parameters<typeof routedChargedCredits>[2]
const request: PluginAlternateRouteRequest = {
  jobId: "j", jobType: "image-to-video", model: "seedance-2-5", parent: null, prompt: "p", draft: false,
  referenceImageUrls: [], referenceVideoUrls: [], referenceAudioUrls: [],
}
const service = (quote: PluginAlternateRoutesService["quote"]): PluginAlternateRoutesService => ({
  accepts: () => ({ routeId: "r" }), start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" }), prices: () => [], quote,
})
const view: RouteView = { v2: true, capable: () => true, accepts: () => ({ routeId: "r" }) }
const routedPolicy = (model: string): VideoRoutePolicy => ({ ...defaultVideoRoutePolicy(), models: { [model]: { route: "alternate" } } })

describe("routeUsdToBaseCredits — the one USD → credits rule", () => {
  it("passes the cost through at the credit's value, rounded up to the next 10", () => {
    expect(ROUTE_PRICE_ROUND_TO).toBe(10)
    expect(routeUsdToBaseCredits(0)).toBe(0)
    // One credit's worth → the first step.
    expect(routeUsdToBaseCredits(CREDIT_BASE_USD)).toBe(10)
    // Exactly 10 steps' worth stays where it is (no float creep): 100 credits.
    expect(routeUsdToBaseCredits(CREDIT_BASE_USD * 100)).toBe(100)
    expect(routeUsdToBaseCredits(CREDIT_BASE_USD * 101)).toBe(110)
    expect(() => routeUsdToBaseCredits(-1)).toThrow()
  })

  it("marks up at the platform id, as the default price of that id is", () => {
    expect(routedChargedCredits(100, "seedance-2-5:8s:720p", settings)).toBe(120)
  })

  it("settles from the billed cost with the same rule", () => {
    expect(routedSettlementCredits({ providerCostUsd: CREDIT_BASE_USD * 101, priceId: "seedance-2-5:8s:720p", settings })).toEqual({ baseCredits: 110, chargedCredits: 132 })
  })

  it("accepts an explicit zero bill and rejects missing or negative costs", () => {
    expect(routedSettlementCredits({ providerCostUsd: 0, priceId: "seedance-2-5:8s:720p", settings }).chargedCredits).toBe(0)
    for (const cost of [-1, Number.NaN, undefined as unknown as number]) {
      expect(() => routedSettlementCredits({ providerCostUsd: cost, priceId: "seedance-2-5:8s:720p", settings })).toThrow()
    }
  })

  it("charges the reported cost even when it exceeds three times the quote", () => {
    const r = routedSettlementCredits({ providerCostUsd: CREDIT_BASE_USD * 10_000, priceId: "seedance-2-5:8s:720p", settings: { cost_markup_percent: 0, service_margin_percent: {} } as typeof settings })
    expect(r).toEqual({ baseCredits: 10_000, chargedCredits: 10_000 })
  })

  it("worked examples: a per-second route cost × seconds, with and without a reference video", () => {
    // Invented round unit rates. 8 s of output: 400 credits.
    expect(routeUsdToBaseCredits(0.1 * 8)).toBe(400)
    // The same 8 s with a 6 s reference clip billed at the same rate: 14 billed seconds, 700 credits.
    expect(routeUsdToBaseCredits(0.1 * (8 + 6))).toBe(700)
    // 7 s at a lower invented rate: 105 credits, rounded up to the next step, 110.
    expect(routeUsdToBaseCredits(0.03 * 7)).toBe(110)
  })
})

describe("routedQuote — the admission hold", () => {
  it("holds the quote times the key's factor, and names the key it read", () => {
    const q = routedQuote({
      service: service(() => ({ billedSeconds: 8, usd: CREDIT_BASE_USD * 100 })),
      request, priceId: "seedance-2-5:8s:720p", factorKey: "k",
      factors: { k: { factor: 1.2, updatedAt: "x", by: "admin" } }, settings,
    })
    expect(q).toEqual({ usd: CREDIT_BASE_USD * 100, billedSeconds: 8, factor: 1.2, factorKey: "k", baseCredits: 120, chargedCredits: 144 })
  })

  it("hard-fails (price_not_configured) with no quote — never the default price", () => {
    for (const quote of [undefined, () => null, () => { throw new Error("x") }, () => ({ billedSeconds: 8, usd: 0 }), () => ({ billedSeconds: Number.NaN, usd: 1 })]) {
      expect(() => routedQuote({ service: service(quote as PluginAlternateRoutesService["quote"]), request, priceId: "seedance-2-5:8s:720p", factorKey: "k", factors: {}, settings })).toThrow(PriceNotConfiguredError)
    }
    expect(() => routedQuote({ service: undefined, request, priceId: "seedance-2-5:8s:720p", factorKey: "k", factors: {}, settings })).toThrow(PriceNotConfiguredError)
  })
})

describe("routed price ids", () => {
  /**
   * Heads under a routable model's name that price no run of their own: an
   * add-on priced beside the clip's own row (Kling 4.0's HDR). Never a routed
   * run's, and listed here so a new head of another shape still fails below.
   */
  const ADD_ON_HEADS: Readonly<Record<string, string>> = {
    "kling-4-hdr": "the HDR add-on, beside the clip's own row",
    "happywan-prime-ref-video": "HappyWan Prime's reference-clip seconds, priced beside the clip's own row",
    "happywan-prime-hdr": "HappyWan Prime's HDR add-on (4K only), beside the clip's own row",
  }
  /** An id's size segment (`8s:4k`, `4k:per-2s`, `720p-ref`), in catalog spelling; undefined for none. */
  const sizeOf = (id: string): string | undefined =>
    id.split(":").slice(1).map((seg) => seg.replace(/-ref$/, "")).find((seg) => /^\d+p$|^\dk$/i.test(seg))
  /**
   * A static id that belongs to routable model `m`: its head is `m`, one of
   * `m`'s routed heads, or `m` followed by `-` (an extend or finalize of it) —
   * unless that head is a catalog model of its own (Kling 4.0 Keyframes, an
   * extend entry the route does not take) or an add-on.
   */
  const belongsTo = (id: string, m: string) => {
    const head = id.split(":")[0]!
    if (head === m || ROUTED_PRICE_HEADS[head]?.model === m) return true
    return head.startsWith(`${m}-`) && !Object.hasOwn(MODEL_CATALOG, head) && !Object.hasOwn(ADD_ON_HEADS, head)
  }

  it("parses every routable model's id the platform prices (a new id shape fails here)", () => {
    for (const model of ROUTABLE_VIDEO_MODELS) {
      const ids = Object.keys(STATIC_CREDIT_COSTS).filter((id) => belongsTo(id, model))
      expect(ids.length, model).toBeGreaterThan(0)
      for (const id of ids) {
        const parsed = routedPriceIdOf(id)
        // A size the route does not render the model at (`routeResolutions`: HappyWan
        // Prime's 4K, decided 2026-12-19) is the default provider's run, never a routed one.
        if (!routeTakesResolution(model, sizeOf(id))) {
          expect(parsed, id).toBeUndefined()
          continue
        }
        expect(parsed, id).toBeDefined()
        expect(isRoutableVideoModel(parsed!.model), id).toBe(true)
      }
    }
    // HappyWan Prime's 4K ids, every one of them, are the default provider's (its 4K, HDR and UHD / DCI runs).
    // (`isRoutablePriceId` reads the head only: the parse is what admission, the platform route and settlement ask.)
    for (const id of ["happywan-prime:5s:4k", "happywan-prime:45s:4k", "happywan-prime-extend:4k:per-2s", "happywan-prime-hdr:5s:4k", "happywan-prime-ref-video:5s:4k"]) {
      expect(STATIC_CREDIT_COSTS[id], id).toBeDefined()
      expect(routedPriceIdOf(id), id).toBeUndefined()
    }
    expect(routedPriceIdOf("happywan-prime:5s:1080p")).toMatchObject({ model: "happywan-prime", kind: "generate", resolution: "1080p" })
    expect(routedPriceIdOf("seedance-2-5:8s:720p-ref")).toEqual({ model: "seedance-2-5", kind: "generate", resolution: "720p", hasRefVideo: true, seconds: 8 })
    expect(routedPriceIdOf("seedance-2-5-hd:8s-ref")).toEqual({ model: "seedance-2-5", kind: "draft-finalize", resolution: undefined, hasRefVideo: true, seconds: 8 })
    expect(routedPriceIdOf("seedance-2-5-flash-extend:720p:per-1s")).toMatchObject({ model: "seedance-2-5-flash", kind: "extend", resolution: "720p" })
    // HappyWan's extends ride the route as their model's `extend` head (decided 2026-12-10).
    expect(routedPriceIdOf("happywan-extend:720p:per-2s")).toMatchObject({ model: "happywan", kind: "extend", resolution: "720p" })
    expect(routedPriceIdOf("happywan-prime-extend:1080p:per-2s")).toMatchObject({ model: "happywan-prime", kind: "extend", resolution: "1080p" })
    expect(routedPriceIdOf("magi-2:5s:1080p")).toEqual({ model: "magi-2", kind: "generate", resolution: "1080p", hasRefVideo: false, seconds: 5 })
    expect(routedPriceIdOf("magi-2")).toEqual({ model: "magi-2", kind: "generate", resolution: undefined, hasRefVideo: false })
    expect(routedPriceIdOf("kling-4:8s:720p-ref")).toEqual({ model: "kling-4", kind: "generate", resolution: "720p", hasRefVideo: true, seconds: 8 })
    expect(routedPriceIdOf("gemini-omni-flash-1-2:3s:360p")).toEqual({ model: "gemini-omni-flash-1-2", kind: "generate", resolution: "360p", hasRefVideo: false, seconds: 3 })
    expect(routedPriceIdOf("grok-imagine-video-1.5:8s:480p")).toEqual({ model: "grok-imagine-video-1.5", kind: "generate", resolution: "480p", hasRefVideo: false, seconds: 8 })
    // A run of the model that is not a generation, or an add-on beside one, is never a routed id.
    // Muse Video 2.0 Extend runs on the default provider (decided 2026-12-20: the route's request has no previous-video field),
    // and so does Seedance 2.0 Extend (decided 2026-12-24).
    for (const unrouted of ["kling-4-hdr:5s:1080p", "kling-4-extend:5s:720p", "kling-4-keyframes:5s:720p", "gemini-omni-flash-1-2-extend:720p:per-second", "muse-video-2-extend:720p:per-2s", "muse-video-2-extend:720p:per-2s:5u", "seedance-2-0-extend:5s:720p", "seedance-2-0-extend:15s:1080p", "seedance-2-0-extend:4s:480p"]) {
      expect(routedPriceIdOf(unrouted), unrouted).toBeUndefined()
      expect(isRoutablePriceId(unrouted), unrouted).toBe(false)
    }
    expect(routedPriceIdOf("kling-3.0:5s:1080p")).toBeUndefined()
    // A routable head with a segment of no known shape is no routed id.
    for (const odd of ["seedance-2-5:8s:720p:extra", "seedance-2-5:fast", "seedance-2-5:8s:720p-hdr", "seedance-2-5:999s", "magi-2:5s:1080p:audio"]) {
      expect(routedPriceIdOf(odd), odd).toBeUndefined()
    }
  })

  it("the orchestrator's and the credit guard's check (`isRoutablePriceId`) admits every routed id and no other model's", () => {
    for (const id of Object.keys(STATIC_CREDIT_COSTS)) {
      if (routedPriceIdOf(id)) expect(isRoutablePriceId(id), id).toBe(true)
      if (isRoutablePriceId(id)) expect(ROUTABLE_VIDEO_MODELS.some((m) => belongsTo(id, m)), id).toBe(true)
    }
    // A retired model's id is read as the one it runs as, as every price read does.
    expect(isRoutablePriceId("seedance-2-extend:8s:720p")).toBe(true)
    expect(isRoutablePriceId("kling-3.0:5s:1080p")).toBe(false)
    expect(isRoutablePriceId("generate-video-pro")).toBe(false)
  })

  it("every Seedance 2.x model, MAGI-2, Wan 3.0 and Prime, HappyWan and Prime, Kling 4.0 and Flash, Gemini Omni Flash 1.2 and Grok Imagine Video 1.5 may be routed (the one shared list)", () => {
    for (const m of SEEDANCE_2_PROVIDERS) expect(ROUTABLE_VIDEO_MODELS, m).toContain(m)
    for (const m of ["magi-2", "wan-3", "wan-3-prime", "happywan", "happywan-prime", "kling-4", "kling-4-5-preview", "kling-4-flash", "gemini-omni-flash-1-2", "grok-imagine-video-1.5", "muse-video-2"]) {
      expect(ROUTABLE_VIDEO_MODELS, m).toContain(m)
      expect(isRoutableVideoModel(m), m).toBe(true)
    }
    // Kling 4.0 Keyframes and every model off the list stay on the default route.
    expect(isRoutableVideoModel("kling-4-keyframes")).toBe(false)
    expect(isRoutableVideoModel("kling-3.0")).toBe(false)
  })

  it("a route ignores a seed only for a model offered without one (its default route drops it too)", () => {
    const ignoring = ROUTABLE_VIDEO_MODELS.filter((m) => routeIgnoresSeed(m))
    // Seedance 2.6 and 2.6 Flash: served only by a route, which takes no seed (decided 2026-12-21).
    expect(ignoring).toEqual(["magi-2", "kling-4", "kling-4-5-preview", "kling-4-flash", "grok-imagine-video-1.5", "muse-video-2", "seedance-2-6", "seedance-2-6-flash"])
    for (const m of ignoring) expect(MODEL_CATALOG[m]?.noSeed, m).toBe(true)
    expect(routeIgnoresSeed("seedance-2-5")).toBe(false)
    expect(routeIgnoresSeed("wan-3")).toBe(false)
    expect(routeIgnoresSeed("gemini-omni-flash-1-2")).toBe(false)
  })
})

describe("MAGI-2 on the route: the listed rows are what a run is held at, whatever its references", () => {
  // The route bills a run's output seconds only, at one rate. Expressed here as the
  // listed base it converts to — 40 credits a second — so no rate is written: a quote of N seconds at that
  // rate, at factor 1, must land exactly on the `magi-2:<N>s:1080p` row, marked up as the row is.
  const docsSettings = { cost_markup_percent: 10, service_margin_percent: {} } as Parameters<typeof routedChargedCredits>[2]
  const magi: PluginAlternateRouteRequest = { ...request, model: "magi-2", resolution: "1080p" }
  const perSecondUsd = creditsToUsd(40)

  it("lists 40 credits a second, 4-30 s, the bare id the 5 s price", () => {
    for (let n = 4; n <= 30; n++) expect(STATIC_CREDIT_COSTS[`magi-2:${n}s:1080p`], `${n}s`).toBe(40 * n)
    expect(STATIC_CREDIT_COSTS["magi-2"]).toBe(STATIC_CREDIT_COSTS["magi-2:5s:1080p"])
    expect(STATIC_CREDIT_COSTS["magi-2:5s:1080p"]).toBe(200)
  })

  it("a route quote of N output seconds at factor 1 is the N-second row, base and charged", () => {
    for (let n = 4; n <= 30; n++) {
      const id = `magi-2:${n}s:1080p`
      const q = routedQuote({ service: service(() => ({ billedSeconds: n, usd: perSecondUsd * n })), request: { ...magi, durationSec: n, outputSec: n }, priceId: id, factorKey: "k", factors: {}, settings: docsSettings })
      expect(q.baseCredits, id).toBe(STATIC_CREDIT_COSTS[id])
      expect(q.chargedCredits, id).toBe(applyServiceMarkup(STATIC_CREDIT_COSTS[id]!, docsSettings, id))
    }
    // The 5 s run: 200 base, 220 charged at a 10% markup; 10 s: 400 and 440.
    const five = routedQuote({ service: service(() => ({ billedSeconds: 5, usd: perSecondUsd * 5 })), request: magi, priceId: "magi-2:5s:1080p", factorKey: "k", factors: {}, settings: docsSettings })
    expect(five).toMatchObject({ baseCredits: 200, chargedCredits: 220 })
    const ten = routedQuote({ service: service(() => ({ billedSeconds: 10, usd: perSecondUsd * 10 })), request: { ...magi, durationSec: 10, outputSec: 10 }, priceId: "magi-2:10s:1080p", factorKey: "k", factors: {}, settings: docsSettings })
    expect(ten).toMatchObject({ baseCredits: 400, chargedCredits: 440 })
  })

  it("worked example: 5 s of output with a 3 s reference video bills its 5 output seconds — the 5 s row's price", () => {
    const q = routedQuote({ service: service(() => ({ billedSeconds: 5, usd: perSecondUsd * 5 })), request: { ...magi, durationSec: 5, outputSec: 5, referenceVideoUrls: ["https://cdn.example/r.mp4"], referenceVideoDurationsSec: [3] }, priceId: "magi-2:5s:1080p", factorKey: "k", factors: {}, settings: docsSettings })
    expect(q.baseCredits).toBe(STATIC_CREDIT_COSTS["magi-2:5s:1080p"])
    expect(q).toMatchObject({ baseCredits: 200, chargedCredits: 220 })
  })
})

describe("every Seedance id the default table prices, under a routed model", () => {
  it("is priced by the route or explicitly refused — never a node-type row or 0", () => {
    const ids = Object.keys(STATIC_CREDIT_COSTS).filter((id) => routedPriceIdOf(id))
    const someListed = Object.fromEntries(ids.filter((_, i) => i % 2 === 0).map((id) => [id, CREDIT_BASE_USD * 50]))
    const models = [...new Set(ids.map((id) => routedPriceIdOf(id)!.model))]
    const policy = { ...defaultVideoRoutePolicy(), models: Object.fromEntries(models.map((m) => [m, { route: "alternate" as const }])) }
    const table = chargedPriceTableFrom(new Map(), settings, undefined, { policy, view, pricesUsd: someListed, factors: {} })
    for (const id of ids) {
      const base = table.base(id)
      if (base === undefined) expect(table.refuses?.(id), id).toBe(true)
      else expect(base, id).toBe(50)
    }
  })
})

describe("listing a routed model", () => {
  const rows = new Map<string, number>()
  // USD per listed id: 70 credits' worth at the credit's value.
  const prices = { "seedance-2-5:8s:720p": CREDIT_BASE_USD * 70 }

  it("is inert with nothing routed: the table is the one it always was", () => {
    const plain = chargedPriceTableFrom(rows, settings)
    const withNone = chargedPriceTableFrom(rows, settings, undefined, undefined)
    for (const id of Object.keys(STATIC_CREDIT_COSTS).filter((i) => routedPriceIdOf(i))) {
      expect(withNone.base(id)).toBe(plain.base(id))
    }
    expect(routedListedPrice({ policy: defaultVideoRoutePolicy(), view, pricesUsd: prices, factors: {} }, "seedance-2-5:8s:720p", null)).toEqual({ routed: false })
  })

  it("lists the route's price for a routed model, times its factor, and never the default one", () => {
    const listing = { policy: routedPolicy("seedance-2-5"), view, pricesUsd: prices, factors: { "seedance-2-5:720p:noref:generate": { factor: 1.1, updatedAt: "x", by: "auto" as const } } }
    const table = chargedPriceTableFrom(rows, settings, undefined, listing)
    // 70 × 1.1 = 77 → the route step → 80.
    expect(table.base("seedance-2-5:8s:720p")).toBe(80)
    // Not listed by the route: not listed, and refused (never a node-type row or 0).
    expect(table.base("seedance-2-5:8s:480p")).toBeUndefined()
    expect(table.refuses?.("seedance-2-5:8s:480p")).toBe(true)
    expect(table.refuses?.("seedance-2-5:8s:720p")).toBe(false)
    // Why, in the platform's words (lib/video-route-refusal.ts): an id is no request, so the generic refusal.
    expect(table.routeRefusal?.("seedance-2-5:8s:480p")).toBe("other")
    expect(table.routeRefusal?.("seedance-2-5:8s:720p")).toBeUndefined()
    expect(table.routeRefusal?.("seedance-2:8s:720p")).toBeUndefined()
    // Another model is untouched.
    expect(table.base("seedance-2:8s:720p")).toBe(STATIC_CREDIT_COSTS["seedance-2:8s:720p"])
  })

  it("reports unavailable when the configured route cannot take the model", () => {
    for (const v of [null, { ...view, v2: false }, { ...view, capable: () => false }]) {
      const table = chargedPriceTableFrom(rows, settings, undefined, { policy: routedPolicy("seedance-2-5"), view: v, pricesUsd: prices, factors: {} })
      expect(table.base("seedance-2-5:8s:720p")).toBeUndefined()
      expect(table.refuses?.("seedance-2-5:8s:720p")).toBe(true)
      expect(table.routeRefusal?.("seedance-2-5:8s:720p")).toBe("unavailable")
    }
  })
})

describe("a routed model's -ref rows are whole-run prices", () => {
  it("are listed as the converted row, never the per-second formula", () => {
    // The route's whole-run price of 8 s output + an 8 s reference (an invented round figure): 500 credits.
    const pricesUsd = { "seedance-2-5:8s:720p-ref": 1 }
    const table = chargedPriceTableFrom(new Map(), { cost_markup_percent: 0, service_margin_percent: {} } as typeof settings, undefined, { policy: routedPolicy("seedance-2-5"), view, pricesUsd, factors: {} })
    expect(table.base("seedance-2-5:8s:720p-ref")).toBe(500)
    expect(table.routes?.("seedance-2-5:8s:720p-ref")).toBe(true)
    expect(table.routes?.("seedance-2:8s:720p-ref")).toBe(false)
  })
})
