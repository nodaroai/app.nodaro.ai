// @test-units-by-name it names only routed video price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A routed run at Auto length (the model picks the length) with a reference
 * video, on every listed model whose route bills reference-video seconds (the
 * five Seedance 2 models, HappyWan, HappyWan Prime): its admission asks the
 * route that length as the model's own (-1, no output seconds), which the
 * route does not take for a generation. So such a run never runs on the route:
 * where the route falls back to the default provider, the run is the default
 * provider's, held at the default price (its reference seconds counted by the
 * default rule); where it does not, it is refused. Every estimate gives the
 * same answer as that hold: the editor's reference estimate, a plugin parent's
 * hold quote, and a workflow node's run estimate, with a route loaded to ask
 * and without one. None prices the run from a plan at a length the run does
 * not send.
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
/** Each reference clip's measured length: 5 s. */
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 5) }))
vi.mock("@/lib/video-route-policy-store.js", async (orig) => ({ ...(await orig<typeof import("../../../lib/video-route-policy-store.js")>()), updateSettingsRow: async () => undefined }))
vi.mock("@/lib/video-frame-fit.js", () => ({ prepareVideoFrames: async () => ({ applied: [] }) }))

const { admitRoutedVideo, estimateRoutedNode, listedRoutedNode, routedRefVideoEstimate, routedRefVideoHoldQuote } = await import("../video-route-admission.js")
const { seedance2RefVideoQuoteBasis } = await import("../seedance2-ref-video-quote.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests, currentRouteView } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { routeRefusalBody } = await import("../../../lib/video-route-refusal.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
const { VIDEO_DURATION_AUTO } = await import("@nodaro/shared/model-catalog")
const { creditsToUsd } = await import("@nodaro/shared/credits")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest

const JOB = "44444444-4444-4444-8444-444444444444"
const CLIP = "https://cdn.example/clip-5.mp4"
const MODELS = ["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5", "seedance-2-5-flash", "happywan", "happywan-prime"] as const

/** Every plan the route was asked to price (its `quotePlan`), and every request it was asked to quote. */
const planned: unknown[] = []
const quoted: AltRequest[] = []

/**
 * The route's rule here: a generation takes 4-30 whole seconds (never the
 * model's own length, -1); it bills 20 credits' worth a second of output and
 * of reference video.
 */
const takesLength = (sec: unknown) => typeof sec === "number" && Number.isInteger(sec) && sec >= 4 && sec <= 30
const perSecondUsd = creditsToUsd(20)
const billed = (outputSec: number, refs: readonly number[] | undefined) => outputSec + (refs ?? []).reduce((a, b) => a + b, 0)

function routeOf(model: string, exclusive: boolean) {
  return {
    accepts: (req: AltRequest) => (req.referenceTaskType === "edit" || takesLength(req.durationSec) ? { routeId: "r1" } : null),
    capable: (m: string) => m === model,
    start: async () => ({ taskRef: "t" }),
    poll: async () => ({ state: "running" as const }),
    prices: () => [{ id: `${model}:8s:720p`, usd: perSecondUsd * 8 }],
    quote: (req: AltRequest) => {
      quoted.push(req)
      const out = req.outputSec ?? req.durationSec
      if (!takesLength(out)) return null
      const sec = billed(out as number, req.referenceVideoDurationsSec)
      return { billedSeconds: sec, usd: perSecondUsd * sec }
    },
    quotePlan: (plan: { outputSec: number; referenceVideoDurationsSec: readonly number[] }) => {
      planned.push(plan)
      if (!takesLength(plan.outputSec)) return null
      const sec = billed(plan.outputSec, plan.referenceVideoDurationsSec)
      return { routeId: "r1", billedSeconds: sec, usd: perSecondUsd * sec }
    },
    routeChoices: (m: string) => (m === model ? { exclusive, cannotServe: {} } : null),
  }
}

/** The price id the run is held under at Auto length with the clip (the quote basis every hold reads). */
const autoPriceId = (model: string) => seedance2RefVideoQuoteBasis({ provider: model, resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: undefined }, [5]).identifier

/** What admission does with the run: the route's hold, null (the default provider's hold), or its refusal. */
async function held(model: string): Promise<{ hold: number | null } | { refused: unknown }> {
  h.job = { job_type: "text-to-video", parent_job_id: null, input_data: { provider: model, prompt: "dance like @video_1", duration: VIDEO_DURATION_AUTO, resolution: "720p", referenceVideoUrls: [CLIP] } }
  try {
    const admitted = await admitRoutedVideo({ jobId: JOB, priceId: autoPriceId(model) })
    return { hold: admitted ? admitted.holdCredits : null }
  } catch (err) {
    if ((err as Error).name !== "RouteCannotTakeRequestError") throw err
    return { refused: routeRefusalBody(err as never) }
  }
}

/** What an estimate gives: its figure (null: the default estimate stands), or its refusal. */
async function answer(call: () => unknown): Promise<{ value: unknown } | { refused: unknown }> {
  try {
    return { value: await call() }
  } catch (err) {
    if ((err as Error).name !== "RouteCannotTakeRequestError") throw err
    return { refused: routeRefusalBody(err as never) }
  }
}

const nodeRun = (model: string) => videoNodeRunOf("generate-video", { provider: model, prompt: "p", duration: VIDEO_DURATION_AUTO, resolution: "720p" }, { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false })!

describe.each(MODELS)("%s at Auto length with a reference video, on the route", (model) => {
  describe.each([
    ["falls back to the default provider", false],
    ["does not fall back", true],
  ])("on a route that %s", (_name, exclusive) => {
    beforeEach(() => {
      h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { [model]: { route: "alternate" } } } }
      h.job = null
      planned.length = 0
      quoted.length = 0
      _resetPluginServicesForTests()
      _resetAlternateRoutePricesForTests()
      _resetRouteChoicesForTests()
      setPluginServices({ alternateRoutes: routeOf(model, exclusive) })
    })

    it("every estimate gives what admission does with the run, and none prices it from a plan", async () => {
      const admission = await held(model)
      // The route never takes it: the default provider's hold where it falls back, a refusal where it does not.
      if (exclusive) expect(admission).toHaveProperty("refused")
      else expect(admission).toEqual({ hold: null })
      const same = (got: { value: unknown } | { refused: unknown }, defaultValue: unknown) =>
        expect(got).toEqual("refused" in admission ? { refused: admission.refused } : { value: defaultValue })

      // The editor's reference estimate: null where the default estimate stands.
      same(await answer(() => routedRefVideoEstimate({ provider: model, resolution: "720p", duration: VIDEO_DURATION_AUTO, durationsSec: [5], unknownClips: 0, routeService: "text-to-video" })), null)
      // A plugin parent's hold quote of the clip: null where the child is held at the default price.
      same(await answer(() => routedRefVideoHoldQuote({ provider: model, resolution: "720p", duration: VIDEO_DURATION_AUTO, durationsSec: [5], routeService: "text-to-video" })), null)
      // A workflow node's run estimate with the route loaded: the default price.
      same(await answer(() => estimateRoutedNode({
        run: nodeRun(model), clipsSec: [5], unknownClips: 0, imageRefCount: 0, audioRefCount: 0,
        priceId: autoPriceId(model), settings: h.settings as never, view: currentRouteView(), fallsBackToDefault: () => !exclusive,
      })), { kind: "default" })
      // Nothing priced it on a plan, or quoted an output length it does not send.
      expect(planned).toEqual([])
      expect(quoted.filter((req) => req.outputSec !== undefined && req.referenceTaskType !== "edit")).toEqual([])
    })

    it("a workflow node's run estimate where no route is loaded to ask: the default price, never the route's listing", () => {
      expect(listedRoutedNode({
        run: nodeRun(model), clipsSec: [5], unknownClips: 0, imageRefCount: 0, audioRefCount: 0,
        priceId: autoPriceId(model), settings: h.settings as never,
      })).toEqual({ kind: "default" })
    })
  })
})

// A requested edit at Auto length names its clip's length: the route takes it, and the editor's estimate stays
// priced from a plan over the clip's lengths, a range while the clip is not produced yet.
describe("a routed Seedance 2.5 edit at Auto length (Video to Video's edit), its clip not produced yet", () => {
  beforeEach(() => {
    h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
    planned.length = 0
    _resetPluginServicesForTests()
    _resetAlternateRoutePricesForTests()
    _resetRouteChoicesForTests()
    setPluginServices({ alternateRoutes: routeOf("seedance-2-5", true) })
  })

  it("a range on the route, its low end below its top", async () => {
    const est = await routedRefVideoEstimate({ provider: "seedance-2-5", resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", durationsSec: [], unknownClips: 1, routeService: "text-to-video" })
    expect(est).not.toBeNull()
    expect(est!.exact).toBe(false)
    expect(est!.min).toBeLessThan(est!.credits)
    expect(planned.length).toBeGreaterThan(0)
  })
})
