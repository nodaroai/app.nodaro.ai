// @test-units-by-name it names only Seedance 2.0 and Kling 4.0 price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * An Extend Video run of a routable model whose entry lists no `extend` price
 * head runs on the default provider, whatever the model's saved routing says
 * (decided 2026-12-24; `routeTakesExtend`): Seedance 2.0's
 * (`seedance-2-0-extend`) and Kling 4.0's (`kling-4-extend`). So
 *  - every one of its price ids is listed at its default price while the model
 *    is routed, whether the route falls back to the default provider or not,
 *    with or without a route listing — never refused (what
 *    `GET /v1/credits/model-cost(s)`, `/v1/models` and MCP `list_models` read);
 *  - admission never prices one of its runs on the route, and never asks the
 *    route about it;
 * while the model's generations, and Seedance 2.5's extensions, are routed as
 * before. (The default send's gate: lib/__tests__/default-run-gate.test.ts.)
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => (table === "jobs" ? { data: h.job, error: null } : { data: null, error: null }),
        update: (row: Record<string, unknown>) => {
          if (table === "jobs" && row.input_data && h.job) h.job = { ...h.job, input_data: row.input_data }
          return { eq: async () => ({ error: null }) }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 3) }))
// The route's answers are published nowhere here.
vi.mock("@/lib/video-route-policy-store.js", async (orig) => ({ ...(await orig<typeof import("../../../lib/video-route-policy-store.js")>()), updateSettingsRow: async () => undefined }))

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { STATIC_CREDIT_COSTS, chargedPriceTableFrom } = await import("../credits.js")
const { routedPriceIdOf } = await import("../video-route-pricing.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { TAIL_RECIPES } = await import("../../../lib/extend-recipe.js")
const { ROUTED_PRICE_HEADS, isRoutablePriceId, routeChoiceRunModelOfNode, routeTakesExtend } = await import("@nodaro/render-rules")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest
type RouteService = import("../../../lib/private-plugins/types.js").PluginAlternateRoutesService
type RouteView = import("../../../lib/video-route-decision.js").RouteView

const JOB = "44444444-4444-4444-8444-444444444444"
const TAIL = "https://cdn.example/tail.mp4"
const settings = { cost_markup_percent: 10, service_margin_percent: {} } as Parameters<typeof chargedPriceTableFrom>[1]
/** A saved routing that sends `model` to the route (the policy's own shape: `{ route, services? }`). */
const routedPolicy = (model: string) => ({ ...defaultVideoRoutePolicy(), models: { [model]: { route: "alternate" as const } } })
const idsOf = (head: string) => Object.keys(STATIC_CREDIT_COSTS).filter((id) => id.startsWith(`${head}:`))

/** The models whose Extend Video runs stay on the default provider, each with its extension's ids and one routed generation. */
const MODELS = [
  {
    model: "seedance-2", extend: "seedance-2-0-extend",
    // Each whole second from 4 to 15, at 480p, 720p and 1080p.
    ids: idsOf("seedance-2-0-extend"), count: 36, samples: ["seedance-2-0-extend:4s:480p", "seedance-2-0-extend:8s:720p", "seedance-2-0-extend:15s:1080p"],
    generation: { priceId: "seedance-2:8s:720p", jobType: "text-to-video", input: { provider: "seedance-2", prompt: "a ball rolls", duration: 8, resolution: "720p", aspectRatio: "16:9" } },
  },
  {
    model: "kling-4", extend: "kling-4-extend",
    // Each whole second from 3 to 30, at 720p and 1080p.
    ids: idsOf("kling-4-extend"), count: 56, samples: ["kling-4-extend:3s:720p", "kling-4-extend:10s:720p", "kling-4-extend:30s:1080p"],
    generation: { priceId: "kling-4:10s:720p", jobType: "text-to-video", input: { provider: "kling-4", prompt: "a cat walks", duration: 10, resolution: "720p", aspectRatio: "16:9" } },
  },
] as const

for (const m of MODELS) {
  describe(`${m.model}'s Extend Video price ids (${m.extend})`, () => {
    it(`are ${m.count}, each the default provider's: no routed id, no routed head`, () => {
      expect(m.ids).toHaveLength(m.count)
      for (const id of m.samples) expect(m.ids).toContain(id)
      for (const id of m.ids) {
        expect(routedPriceIdOf(id), id).toBeUndefined()
        expect(isRoutablePriceId(id), id).toBe(false)
      }
      expect(isRoutablePriceId(m.extend)).toBe(false)
      expect(ROUTED_PRICE_HEADS[m.extend]).toBeUndefined()
      expect(routeTakesExtend(m.model)).toBe(false)
      // The model's generation is still a routed id.
      expect(routedPriceIdOf(m.generation.priceId)).toMatchObject({ model: m.model, kind: "generate" })
      // Its extension is a tail recipe generated on the model.
      expect(TAIL_RECIPES[m.extend].genModel).toBe(m.model)
      // The editor reads no route's choices for its Extend Video node.
      expect(routeChoiceRunModelOfNode("extend-video", { provider: m.extend })).toBeNull()
    })
  })

  describe(`${m.model}'s Extend Video is listed at its default price while ${m.model} is routed`, () => {
    const view: RouteView = { v2: true, capable: () => true, accepts: () => ({ routeId: "r" }) }
    // The route listing every id named here, 50 credits' worth each.
    const everyListed = Object.fromEntries([...m.ids, m.generation.priceId].map((id) => [id, CREDIT_BASE_USD * 50]))
    const plain = chargedPriceTableFrom(new Map(), settings)

    for (const [listingName, pricesUsd] of [["an empty listing", {}], ["no listing", null], ["a listing that names them", everyListed]] as const) {
      for (const [viewName, v] of [[`a route that takes ${m.model}`, view], ["no route here", null]] as const) {
        // Whether the route's routing of the model can end on the default provider: unsaid, never (exclusive), or yes.
        for (const fallsBackToDefault of [undefined, () => false, () => true]) {
          it(`${listingName}, ${viewName}, falls back to the default provider: ${fallsBackToDefault?.() ?? "not said"}`, () => {
            const table = chargedPriceTableFrom(new Map(), settings, undefined, {
              policy: routedPolicy(m.model), view: v, pricesUsd, factors: {}, ...(fallsBackToDefault ? { fallsBackToDefault } : {}),
            })
            for (const id of m.ids) {
              expect(table.base(id), id).toBe(STATIC_CREDIT_COSTS[id])
              expect(table.base(id), id).toBe(plain.base(id))
              expect(table.refuses?.(id), id).toBe(false)
              expect(table.routes?.(id), id).toBe(false)
              expect(table.routeRefusal?.(id), id).toBeUndefined()
            }
          })
        }
      }
    }

    it(`${m.model}'s generation is still priced on the route under the same routing: refused when the route lists none and never falls back, the route's price when it lists one`, () => {
      const empty = chargedPriceTableFrom(new Map(), settings, undefined, { policy: routedPolicy(m.model), view, pricesUsd: {}, factors: {}, fallsBackToDefault: () => false })
      expect(empty.routes?.(m.generation.priceId)).toBe(true)
      expect(empty.refuses?.(m.generation.priceId)).toBe(true)
      const listed = chargedPriceTableFrom(new Map(), settings, undefined, { policy: routedPolicy(m.model), view, pricesUsd: everyListed, factors: {} })
      expect(listed.base(m.generation.priceId)).toBe(50)
      expect(listed.base(m.samples[1])).toBe(STATIC_CREDIT_COSTS[m.samples[1]])
    })
  })
}

describe("an extension whose model lists an `extend` head is still priced on the route", () => {
  const view: RouteView = { v2: true, capable: () => true, accepts: () => ({ routeId: "r" }) }
  it("Seedance 2.5's, when Seedance 2.5 is routed", () => {
    expect(routeTakesExtend("seedance-2-5")).toBe(true)
    expect(routeChoiceRunModelOfNode("extend-video", { provider: "seedance-2-5-extend" })).toBe("seedance-2-5")
    const table = chargedPriceTableFrom(new Map(), settings, undefined, { policy: routedPolicy("seedance-2-5"), view, pricesUsd: {}, factors: {}, fallsBackToDefault: () => false })
    expect(table.routes?.("seedance-2-5-extend:720p:per-2s")).toBe(true)
    expect(table.refuses?.("seedance-2-5-extend:720p:per-2s")).toBe(true)
  })
})

describe("an Extend Video run of a model with no `extend` head is never admitted on the route", () => {
  const asked: AltRequest[] = []
  const quoted: AltRequest[] = []
  /** A route that takes and quotes every request of `model` it is asked about, `exclusive` as its routing's own word. */
  const routeFor = (model: string, generationId: string, exclusive: boolean): RouteService => ({
    accepts: (req: AltRequest) => {
      asked.push(req)
      return { routeId: "r1" }
    },
    capable: (candidate: string) => candidate === model,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    prices: () => [{ id: generationId, usd: CREDIT_BASE_USD * 50 }],
    quote: (req: AltRequest) => {
      quoted.push(req)
      return { billedSeconds: req.outputSec ?? 8, usd: CREDIT_BASE_USD * 50 }
    },
    routeChoices: (candidate: string) => (candidate === model ? { exclusive, cannotServe: {} } : null),
  })

  beforeEach(() => {
    h.job = null
    asked.length = 0
    quoted.length = 0
    _resetPluginServicesForTests()
    _resetAlternateRoutePricesForTests()
    _resetRouteChoicesForTests()
  })

  for (const m of MODELS) {
    for (const exclusive of [false, true]) {
      it(`${m.model}: no Extend Video job's price id is admitted, nothing is written to the job and the route is never asked (exclusive: ${exclusive})`, async () => {
        h.settings = { ...settings, video_route_policy: routedPolicy(m.model) }
        setPluginServices({ alternateRoutes: routeFor(m.model, m.generation.priceId, exclusive) })
        const extendInput = { provider: m.extend, prompt: "the ball rolls on", videoUrl: TAIL, duration: 5, resolution: "720p" }
        for (const priceId of m.ids) {
          h.job = { job_type: "extend-video", parent_job_id: null, input_data: extendInput }
          expect(await admitRoutedVideo({ jobId: JOB, priceId }), priceId).toBeNull()
          expect(h.job.input_data).toEqual(extendInput)
        }
        expect(asked).toEqual([])
        expect(quoted).toEqual([])

        // The same routing still admits a generation of the model on the route.
        h.job = { job_type: m.generation.jobType, parent_job_id: null, input_data: m.generation.input }
        const generation = await admitRoutedVideo({ jobId: JOB, priceId: m.generation.priceId })
        expect(generation).not.toBeNull()
        expect(asked.map((r) => r.model)).toContain(m.model)
      })
    }
  }
})
