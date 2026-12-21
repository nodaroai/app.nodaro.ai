// @test-units-by-name it names only HappyWan Prime price ids and video node types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * HappyWan Prime at 4K (decided 2026-12-19) runs on the default provider only,
 * whatever the model's saved routing says: the route renders it at 480p, 720p
 * and 1080p (`routeResolutions`, @nodaro/render-rules), and its request has no
 * field for HDR. Its 4K, HDR, UHD and DCI runs (UHD and DCI render at 4K only)
 * carry a 4K price id, which is no routed run's (`routedPriceIdOf`), so with
 * the model routed a 4K run is:
 *  - never admitted, quoted, estimated or listed on the route, and the route
 *    is never asked (the platform's price included);
 *  - priced in every workflow estimate exactly as with nothing routed: the
 *    quote is what the run is held, and sent, at;
 *  - sent to the default provider: the default-run gate lets its send go
 *    without asking the route (which, with the model routed to it alone,
 *    would answer no).
 * A 1080p run of the same model with the same routing still routes.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
// The job row (admission's and the platform's read); every other table reads empty (the static prices).
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
      chain.maybeSingle = async () => (table === "jobs" ? { data: h.job, error: null } : { data: null, error: null })
      chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
      chain.update = () => ({ eq: async () => ({ error: null }) })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/ref-video-probe.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/ref-video-probe.js")>()),
  probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 10),
}))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async () => 10,
}))

const { admitRoutedVideo, quoteRoutedVideo, estimateRoutedNode, listedRoutedNode, routedRefVideoEstimate } = await import("../video-route-admission.js")
const { admitPlatformRoute, _resetPlatformRouteServedForTests } = await import("../video-route-platform.js")
const { CreditsService, STATIC_CREDIT_COSTS } = await import("../credits.js")
const { applyMarkupPercent } = await import("../service-margin.js")
const { __forgetUploadClipLengths } = await import("../upload-clip-lengths.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests, currentRouteView } = await import("../../../lib/alternate-route-prices.js")
const { modelOfPriceId } = await import("../video-route-listing.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
const { creditsToUsd } = await import("@nodaro/shared/credits")
const { defaultRunVerdict } = await import("../../../lib/default-run-gate.js")
const { buildWan3Request } = await import("../../../providers/kie/wan-3.js")
const { defaultSendGateBody } = await import("../../../providers/kie/routed-bodies.js")
const { KIE_VIDEO_MODELS } = await import("../../../providers/kie/models.js")

const JOB = "33333333-3333-4333-8333-333333333333"
const MODEL = "happywan-prime"
const perSecondUsd = creditsToUsd(60)
const quoted: string[] = []
const platformRoute = vi.fn((_ask: unknown) => null)
/** The routing keeps the model off the default provider: the route's answer for every send it is asked about. */
const defaultRunAllowed = vi.fn((_ask: unknown) => false)

function loadRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      capable: (model: string) => model === MODEL,
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => ["480p", "720p", "1080p"].flatMap((r) => Array.from({ length: 44 }, (_, i) => ({ id: `${MODEL}:${i + 2}s:${r}`, usd: perSecondUsd * (i + 2) }))),
      quote: (req: { model: string; outputSec?: number; durationSec?: number }) => {
        quoted.push(req.model)
        const billed = req.outputSec ?? req.durationSec ?? 0
        return { billedSeconds: billed, usd: perSecondUsd * billed }
      },
      quotePlan: (plan: { outputSec: number }) => ({ routeId: "r1", billedSeconds: plan.outputSec, usd: perSecondUsd * plan.outputSec }),
      routeChoices: () => null,
      platformRoute,
      defaultRunAllowed,
    } as never,
  })
}

const routedSettings = () => ({ cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { [MODEL]: { route: "alternate" } } } })
const plainSettings = () => ({ cost_markup_percent: 10, service_margin_percent: {} })
const run = (resolution: string, extra: Record<string, unknown> = {}) => ({ provider: MODEL, prompt: "a cat walks", duration: 10, resolution, ...extra })
/** Each 4K run the route never takes: 4K, HDR, and the 4K frames. */
const FOUR_K_RUNS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["4K", run("4k")],
  ["Wave Prime Full", run("4k", { duration: -1, referenceTaskType: "edit", referenceVideoUrls: ["https://cdn.example/source.mp4"], aspectRatio: "adaptive" })],
  ["HDR", run("4k", { dynamicRange: "hdr" })],
  ["UHD", run("4k", { aspectRatio: "UHD" })],
  ["DCI", run("4k", { aspectRatio: "DCI" })],
  ["2160p", run("2160p")],
]
const PRICE_4K = `${MODEL}:10s:4k`
const PRICE_1080 = `${MODEL}:10s:1080p`

beforeEach(() => {
  h.settings = routedSettings()
  h.job = null
  quoted.length = 0
  platformRoute.mockClear()
  defaultRunAllowed.mockClear()
  __forgetUploadClipLengths()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
  _resetPlatformRouteServedForTests()
  loadRoute()
})

describe("HappyWan Prime at 4K: admission and the quote keep it on the default provider", () => {
  it.each(FOUR_K_RUNS)("%s: never admitted or quoted on the route, the route never asked", async (_name, input) => {
    for (const jobType of ["text-to-video", "image-to-video"] as const) {
      h.job = { job_type: jobType, parent_job_id: null, input_data: input }
      expect(await admitRoutedVideo({ jobId: JOB, priceId: PRICE_4K })).toBeNull()
      expect(await quoteRoutedVideo({ priceId: PRICE_4K, jobType, input })).toBeNull()
    }
    expect(quoted).toEqual([])
  })

  it("a 1080p run of the same model, with the same routing, is admitted and quoted on the route at one figure", async () => {
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: run("1080p") }
    const held = await admitRoutedVideo({ jobId: JOB, priceId: PRICE_1080 })
    expect(held).not.toBeNull()
    expect(await quoteRoutedVideo({ priceId: PRICE_1080, jobType: "text-to-video", input: run("1080p") })).toBe(held!.holdCredits)
    expect(quoted).toEqual([MODEL, MODEL])
  })

  it("the platform's price never asks the route about a 4K run; a 1080p run is asked", async () => {
    h.settings = { ...plainSettings(), video_route_policy: defaultVideoRoutePolicy() }
    h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: run("4k", { dynamicRange: "hdr" }) }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE_4K, heldCredits: 1000 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: run("1080p") }
    await admitPlatformRoute({ jobId: JOB, priceId: PRICE_1080, heldCredits: 1000 })
    expect(platformRoute).toHaveBeenCalledTimes(1)
  })

  it("an extension at 4K is never admitted on the route", async () => {
    const input = { provider: `${MODEL}-extend`, prompt: "go on", videoUrl: "https://cdn.example/4k-source.mp4", duration: 8, resolution: "4k" }
    h.job = { job_type: "extend-video", parent_job_id: null, input_data: input }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: `${MODEL}-extend:4k:per-2s` })).toBeNull()
    expect(await quoteRoutedVideo({ priceId: `${MODEL}-extend:4k:per-2s`, jobType: "extend-video", input })).toBeNull()
    expect(quoted).toEqual([])
  })

  it("the reference-video estimate at 4K is the default's (null), at 1080p the route's", async () => {
    const base = { provider: MODEL, duration: 10, durationsSec: [10], unknownClips: 0, referenceTaskType: "reference" }
    for (const resolution of ["4k", "4K", "2160p"]) expect(await routedRefVideoEstimate({ ...base, resolution }), resolution).toBeNull()
    expect(quoted).toEqual([])
    expect(await routedRefVideoEstimate({ ...base, resolution: "1080p" })).not.toBeNull()
  })
})

describe("HappyWan Prime at 4K: the workflow estimates", () => {
  const frames = { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false }
  const nodeArgs = (data: Record<string, unknown>, priceId: string) => ({
    run: videoNodeRunOf("generate-video", data, frames)!, priceId, clipsSec: [], unknownClips: 0, imageRefCount: 0, audioRefCount: 0,
  })

  it("a 4K node is no routed node; a 1080p node is listed on the route", () => {
    const view = currentRouteView(modelOfPriceId)
    const settings = h.settings as never
    expect(estimateRoutedNode({ ...nodeArgs(run("4k", { dynamicRange: "hdr" }), PRICE_4K), settings, view })).toBeNull()
    expect(listedRoutedNode({ ...nodeArgs(run("4k"), PRICE_4K), settings })).toBeNull()
    expect(listedRoutedNode({ ...nodeArgs(run("1080p"), PRICE_1080), settings })).toEqual({ kind: "listed" })
  })

  it("quote = send: a 4K and a 4K HDR node are estimated at their default price, routed or not", async () => {
    const node = (data: Record<string, unknown>) => [{ id: "gv", type: "generate-video", data }]
    const markup = (base: number) => applyMarkupPercent(base, 10)
    for (const [data, base] of [
      [run("4k"), STATIC_CREDIT_COSTS[PRICE_4K]!],
      [run("4k", { dynamicRange: "hdr" }), STATIC_CREDIT_COSTS[PRICE_4K]! + STATIC_CREDIT_COSTS[`${MODEL}-hdr:10s:4k`]!],
    ] as const) {
      h.settings = plainSettings()
      _resetPluginServicesForTests()
      const plain = await CreditsService.estimateWorkflowCredits(node(data), [])
      expect(plain, JSON.stringify(data)).toBe(markup(base))
      h.settings = routedSettings()
      loadRoute()
      expect(await CreditsService.estimateWorkflowCredits(node(data), []), JSON.stringify(data)).toBe(plain)
    }
    expect(quoted).toEqual([])
  })
})

describe("HappyWan Prime at 4K: the default provider's send", () => {
  /** The gate's view of the send the runner makes (`runWan3`: `defaultSendGateBody` of the built body). */
  const sendOf = (args: Record<string, unknown>) => {
    const built = buildWan3Request({ modelKey: MODEL, prompt: "a cat walks", durationSec: 10, aspectRatio: "16:9", ...args } as never)
    return { provider: MODEL, body: defaultSendGateBody(MODEL, KIE_VIDEO_MODELS[MODEL]!.model, built.input), reconcileOpts: undefined }
  }

  it.each([
    ["4K", { resolution: "4k" }],
    ["Wave Prime Full", { resolution: "4k", durationSec: -1, referenceTaskType: "edit", referenceVideoUrls: ["https://cdn.example/source.mp4"], aspectRatio: "adaptive" }],
    ["HDR", { resolution: "4k", dynamicRange: "hdr" }],
    ["UHD", { resolution: "4k", aspectRatio: "UHD" }],
    ["DCI", { resolution: "4k", aspectRatio: "DCI" }],
    ["2160p", { resolution: "2160p" }],
  ])("%s: the send goes on, the route never asked, with the model routed to it alone", async (_name, args) => {
    const send = sendOf(args)
    expect(send.body.resolution).toBe("4k")
    await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
    expect(defaultRunAllowed).not.toHaveBeenCalled()
  })

  it("an extension at 4K: the send goes on, the route never asked", async () => {
    const send = sendOf({ resolution: "4k", aspectRatio: "adaptive", referenceVideoUrls: ["https://cdn.example/4k-source.mp4"], referenceTaskType: "extend", durationSec: 5 })
    expect(send.body).toMatchObject({ resolution: "4k", omni_reference_task_type: "extend" })
    await expect(defaultRunVerdict(send)).resolves.toBe("allowed")
    expect(defaultRunAllowed).not.toHaveBeenCalled()
  })

  it("a 1080p send of the same model is asked, and the routing keeps it off the default provider", async () => {
    await expect(defaultRunVerdict(sendOf({ resolution: "1080p" }))).resolves.toBe("closed")
    expect(defaultRunAllowed).toHaveBeenCalledTimes(1)
  })
})
