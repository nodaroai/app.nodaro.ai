// @test-units-by-name it names only HappyWan price ids and video node types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * An edit on HappyWan / HappyWan Prime runs on the default provider only,
 * whatever the model's saved routing says (decided 2026-12-10): the routable
 * entry lists `reference` and Extend Video's `extend` among the task types its
 * route takes, never `edit` (`routeTakesReferenceTaskTypes`,
 * @nodaro/render-rules). So with the model
 * routed (exclusively, the route hiding the edit), an edit is:
 *  - never admitted, quoted, priced, estimated or listed on the route — each
 *    surface answers "default" (null), never a refusal, an unreadable source
 *    included;
 *  - never asked at the platform's price;
 *  - priced in every workflow estimate exactly as with nothing routed;
 *  - not a hidden choice, whichever reader the route's answer comes through.
 * A generation of the same model with the same routing still routes, and so
 * does an Extend Video run on it (`extend-video`, its recipe's `extend`).
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
  probeFails: false,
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
      chain.update = (row: Record<string, unknown>) => {
        if (table === "jobs" && row.input_data && h.job) h.job = { ...h.job, input_data: row.input_data }
        return { eq: async () => ({ error: null }) }
      }
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/ref-video-probe.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/ref-video-probe.js")>()),
  probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => (h.probeFails ? Number.NaN : 10)),
}))
const probe = vi.hoisted(() => ({ durations: new Map<string, number>() }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async (url: string) => {
    const d = probe.durations.get(url)
    if (d === undefined) throw new Error("ffprobe failed")
    return d
  },
}))

const { admitRoutedVideo, quoteRoutedVideo, estimateRoutedNode, listedRoutedNode, routedRefVideoHoldQuote, routedRefVideoEstimate } = await import("../video-route-admission.js")
const { admitPlatformRoute, _resetPlatformRouteServedForTests } = await import("../video-route-platform.js")
const { routedRequestTaskType, routeTakesRequestTaskType } = await import("../video-route-request.js")
const { CreditsService } = await import("../credits.js")
const { __forgetUploadClipLengths } = await import("../upload-clip-lengths.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests, currentRouteView } = await import("../../../lib/alternate-route-prices.js")
const { modelOfPriceId } = await import("../video-route-listing.js")
const { _resetRouteChoicesForTests, routeChoicesFrom, publishedRouteChoices } = await import("../../../lib/route-choices.js")
const { defaultVideoRoutePolicy, videoRouteChoiceFor } = await import("../../../lib/video-route-policy.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
const { stampSeedanceReferenceTaskType } = await import("../../../lib/seedance-task-type-stamp.js")
const { getRuntimeEnv } = await import("../../../lib/runtime-env.js")
const { routeTakesReferenceTaskType, ROUTABLE_VIDEO_MODELS } = await import("@nodaro/render-rules")
const { creditsToUsd } = await import("@nodaro/shared/credits")

const JOB = "22222222-2222-4222-8222-222222222222"
const CLIP = "https://cdn.example/source-10s.mp4"
const MODELS = ["happywan", "happywan-prime"] as const
/** The route's rule in these tests: 60 credits' worth a second, output plus reference seconds. */
const perSecondUsd = creditsToUsd(60)
const quoted: string[] = []
/** Every request the route was asked to quote, as it was asked. */
const asks: Array<Record<string, unknown>> = []
const platformRoute = vi.fn((_ask: unknown) => null)
const defaultRunAllowed = vi.fn(() => false)
/** Exclusive routing that hides the edit (and its mode): what the route would say of an edit it does not take. */
const exclusiveHidingEdits = (model: string) =>
  model.startsWith("happywan") ? { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"] } } : null

function loadRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      capable: (model: string) => model.startsWith("happywan"),
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => MODELS.flatMap((m) => Array.from({ length: 14 }, (_, i) => ({ id: `${m}:${i + 2}s:720p`, usd: perSecondUsd * (i + 2) }))),
      quote: (req: { model: string; outputSec?: number; durationSec?: number; referenceVideoDurationsSec?: number[] }) => {
        quoted.push(req.model)
        asks.push(req as unknown as Record<string, unknown>)
        const billed = (req.outputSec ?? req.durationSec ?? 0) + (req.referenceVideoDurationsSec ?? []).reduce((a, b) => a + Math.ceil(b), 0)
        return { billedSeconds: billed, usd: perSecondUsd * billed }
      },
      quotePlan: (plan: { outputSec: number; referenceVideoDurationsSec: number[] }) => {
        const billed = plan.outputSec + plan.referenceVideoDurationsSec.reduce((a, b) => a + Math.ceil(b), 0)
        return { routeId: "r1", billedSeconds: billed, usd: perSecondUsd * billed }
      },
      routeChoices: exclusiveHidingEdits,
      platformRoute,
      defaultRunAllowed,
    } as never,
  })
}

const routedPolicy = () => ({ ...defaultVideoRoutePolicy(), models: { happywan: { route: "alternate" }, "happywan-prime": { route: "alternate" } } })
const routedSettings = () => ({ cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: routedPolicy() })
/** The job a Video to Video edit stores (`seedanceEditRunBody`): a text-to-video run declaring the edit. */
const editInput = (provider: string) => ({ provider, prompt: "make it winter", referenceTaskType: "edit", referenceVideoUrls: [CLIP], duration: -1, aspectRatio: "adaptive", resolution: "720p" })
const generationInput = (provider: string) => ({ provider, prompt: "a cat walks", duration: 10, resolution: "720p" })
const referenceInput = (provider: string) => ({ ...generationInput(provider), referenceTaskType: "reference", referenceVideoUrls: [CLIP] })
const priceOf = (provider: string) => `${provider}:10s:720p`

beforeEach(() => {
  h.settings = routedSettings()
  h.job = null
  h.probeFails = false
  quoted.length = 0
  asks.length = 0
  platformRoute.mockClear()
  defaultRunAllowed.mockClear()
  probe.durations = new Map([[CLIP, 10]])
  __forgetUploadClipLengths()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
  _resetPlatformRouteServedForTests()
  loadRoute()
})

describe("the model's data says which task types its route takes", () => {
  it("HappyWan and Prime list `reference` and `extend`; a request with no type, Auto, `reference` or `extend` is the route's, `edit` is not", () => {
    for (const model of MODELS) {
      for (const t of [undefined, null, "", "auto", "reference", "extend"]) expect(routeTakesReferenceTaskType(model, t), `${model} ${String(t)}`).toBe(true)
      expect(routeTakesReferenceTaskType(model, "edit")).toBe(false)
    }
    // Muse Video 2.0 lists `reference` alone (decided 2026-12-20): its Extend
    // Video run (`extend`) has no previous-video field on the route's request.
    for (const t of [undefined, "auto", "reference"]) expect(routeTakesReferenceTaskType("muse-video-2", t), String(t)).toBe(true)
    for (const t of ["extend", "edit"]) expect(routeTakesReferenceTaskType("muse-video-2", t), t).toBe(false)
    // Kling 4.5 Preview lists none (decided 2026-12-27): a run with reference pictures is its `reference`.
    for (const t of ["reference", "extend", "edit"]) expect(routeTakesReferenceTaskType("kling-4-5-preview", t), t).toBe(false)
    // A model that lists nothing takes every type, as before.
    for (const model of ROUTABLE_VIDEO_MODELS.filter((m) => !m.startsWith("happywan") && m !== "muse-video-2" && m !== "kling-4-5-preview")) expect(routeTakesReferenceTaskType(model, "edit"), model).toBe(true)
  })

  it("the policy's choice: an edit is the default's under exclusive routing; a generation still routes", () => {
    const policy = { ...routedPolicy(), models: { happywan: { route: "alternate", exclusive: true }, "happywan-prime": { route: "alternate", exclusive: true } } }
    for (const model of MODELS) {
      expect(videoRouteChoiceFor(policy as never, model, "text-to-video", "edit")).toBe("default")
      expect(videoRouteChoiceFor(policy as never, model, "text-to-video", undefined)).toBe("alternate")
      expect(videoRouteChoiceFor(policy as never, model, "text-to-video", "reference")).toBe("alternate")
    }
  })
})

describe("the run: admission keeps an edit on the default provider", () => {
  it.each(MODELS)("%s: an edit is not admitted (the default hold stands) and the route is never asked; a generation is admitted", async (model) => {
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput(model) }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })).toBeNull()
    expect(quoted).toEqual([])
    // Nothing is written to the job: no route stamp.
    expect(h.job.input_data).toEqual(editInput(model))

    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: generationInput(model) }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })).not.toBeNull()
    // A generation from the same clip (`reference`) is the route's too.
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: referenceInput(model) }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })).not.toBeNull()
    expect(quoted).toEqual([model, model])
  })

  it("an edit whose source cannot be read takes the default provider too, never the routed refusal", async () => {
    h.probeFails = true
    h.job = { job_type: "text-to-video", parent_job_id: null, input_data: editInput("happywan") }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf("happywan") })).toBeNull()
    expect(quoted).toEqual([])
  })

  it("the platform's price never asks the route about an edit; a generation is asked", async () => {
    // Any hold: the edit is answered before the hold is read.
    const heldCredits = 1000
    h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: defaultVideoRoutePolicy() }
    h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: editInput("happywan") }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: priceOf("happywan"), heldCredits })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: generationInput("happywan") }
    await admitPlatformRoute({ jobId: JOB, priceId: priceOf("happywan"), heldCredits })
    expect(platformRoute).toHaveBeenCalledTimes(1)
  })
})

// Extend Video on HappyWan (`happywan-extend`, `happywan-prime-extend`) sends its recipe's `extend`, and the
// route takes a declared extension (an `extend` price head, decided 2026-12-10): the gate that keeps an
// edit off the route must leave it as it was before the gate existed.
describe("Extend Video on HappyWan is still the route's", () => {
  const SOURCE = "https://cdn.example/source-30s.mp4"
  const extendInput = (model: string) => ({ provider: `${model}-extend`, prompt: "she walks out of the frame", videoUrl: SOURCE, duration: 8, resolution: "720p" })
  const extendPrice = (model: string) => `${model}-extend:720p:per-2s`

  it.each(MODELS)("%s: the extend-video job reads its recipe's type, which the route takes", (model) => {
    const args = { jobType: "extend-video", model, input: extendInput(model) }
    expect(routedRequestTaskType(args)).toBe("extend")
    expect(routeTakesRequestTaskType(args)).toBe(true)
    // With no provider stored, the job's model names the extension the same way.
    const bare = { jobType: "extend-video", model, input: { prompt: "go", videoUrl: SOURCE, duration: 8 } }
    expect(routedRequestTaskType(bare)).toBe("extend")
    expect(routeTakesRequestTaskType(bare)).toBe(true)
  })

  it.each(MODELS)("%s: a routed extension is admitted and quoted on the route, the route asked about an `extend`", async (model) => {
    probe.durations = new Map([[SOURCE, 30], [CLIP, 10]])
    h.job = { job_type: "extend-video", parent_job_id: null, input_data: extendInput(model) }
    const held = await admitRoutedVideo({ jobId: JOB, priceId: extendPrice(model) })
    expect(held).not.toBeNull()
    expect(held!.holdCredits).toBeGreaterThan(0)
    expect(quoted).toEqual([model])
    expect(asks[0]).toMatchObject({ model, referenceTaskType: "extend" })
    // The quote prices the same request at the same figure.
    expect(await quoteRoutedVideo({ priceId: extendPrice(model), jobType: "extend-video", input: extendInput(model) })).toBe(held!.holdCredits)
    expect(asks[1]).toMatchObject({ model, referenceTaskType: "extend" })
  })

  it.each(MODELS)("%s: under exclusive routing that hides edits, an extension is still the route's", (model) => {
    const policy = { ...routedPolicy(), models: { [model]: { route: "alternate", exclusive: true } } }
    expect(videoRouteChoiceFor(policy as never, model, "extend-video", "extend")).toBe("alternate")
    expect(videoRouteChoiceFor(policy as never, model, "extend-video", "edit")).toBe("default")
  })
})

describe("the quote (`/v1/quote`): an edit is quoted at the default price", () => {
  it.each(MODELS)("%s: null for an edit (the default quote stands), the route's figure for a generation", async (model) => {
    expect(await quoteRoutedVideo({ priceId: priceOf(model), jobType: "text-to-video", input: editInput(model) })).toBeNull()
    h.probeFails = true
    expect(await quoteRoutedVideo({ priceId: priceOf(model), jobType: "text-to-video", input: editInput(model) })).toBeNull()
    h.probeFails = false
    expect(quoted).toEqual([])
    // 10 s of output at 60 a second, marked up 10%.
    expect(await quoteRoutedVideo({ priceId: priceOf(model), jobType: "text-to-video", input: generationInput(model) })).toBe(660)
  })
})

describe("the reference-video estimates: an edit is the default's", () => {
  it.each(MODELS)("%s: the editor's estimate and a plugin's hold quote answer null for an edit, a clip not read included", async (model) => {
    const base = { provider: model, resolution: "720p", duration: -1, routeService: "text-to-video" }
    expect(await routedRefVideoEstimate({ ...base, referenceTaskType: "edit", durationsSec: [10], unknownClips: 0 })).toBeNull()
    expect(await routedRefVideoEstimate({ ...base, referenceTaskType: "edit", durationsSec: [], unknownClips: 1 })).toBeNull()
    expect(await routedRefVideoHoldQuote({ ...base, referenceTaskType: "edit", durationsSec: [10] })).toBeNull()
    expect(await routedRefVideoHoldQuote({ ...base, referenceTaskType: "edit", durationsSec: [null] })).toBeNull()
    // A reference generation is still the route's: priced on it, and refused for a clip it could not read.
    expect(await routedRefVideoEstimate({ ...base, duration: 10, referenceTaskType: "reference", durationsSec: [10], unknownClips: 0 })).not.toBeNull()
    await expect(routedRefVideoHoldQuote({ ...base, duration: 10, referenceTaskType: "reference", durationsSec: [null] })).rejects.toMatchObject({ reason: "reference_unreadable" })
  })
})

describe("the workflow estimates", () => {
  const frames = { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false }
  const nodeArgs = (run: NonNullable<ReturnType<typeof videoNodeRunOf>>, priceId: string) => ({ run, priceId, clipsSec: [10], unknownClips: 0, imageRefCount: 0, audioRefCount: 0 })

  it.each(MODELS)("%s: a Video to Video edit is the default's, a Generate Video run the route's", (model) => {
    const edit = videoNodeRunOf("video-to-video", { provider: model, v2vResolution: "720p" }, frames)!
    expect(edit.levers.referenceTaskType).toBe("edit")
    expect(estimateRoutedNode({ ...nodeArgs(edit, priceOf(model)), settings: h.settings as never, view: null })).toEqual({ kind: "default" })
    expect(listedRoutedNode({ ...nodeArgs(edit, priceOf(model)), settings: h.settings as never })).toEqual({ kind: "default" })
    const generation = videoNodeRunOf("generate-video", { provider: model, duration: 10, resolution: "720p", prompt: "p" }, frames)!
    expect(listedRoutedNode({ ...nodeArgs(generation, priceOf(model)), settings: h.settings as never })).toEqual({ kind: "listed" })
  })

  const clip = { id: "clip", type: "upload-video", data: { url: CLIP } }
  const v2v = (provider: string) => ({ id: "v2v", type: "video-to-video", data: { provider, prompt: "make it winter", v2vResolution: "720p" } })
  const wire = { source: "clip", target: "v2v", sourceHandle: "video", targetHandle: "video" }
  const listingSettings = () => ({
    ...routedSettings(),
    video_route_listing: { [getRuntimeEnv()]: { v2: true, capable: [...MODELS], pricesUsd: { [priceOf("happywan")]: perSecondUsd * 10, [priceOf("happywan-prime")]: perSecondUsd * 10 }, at: "2026-12-10T00:00:00Z" } },
  })

  it.each(MODELS)("%s: an edit is estimated exactly as with nothing routed, with the route loaded and without", async (model) => {
    h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
    _resetPluginServicesForTests()
    const plain = await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire])
    expect(plain).toBeGreaterThan(0)
    // Routed, the route loaded here (exclusive, hiding the edit).
    h.settings = routedSettings()
    loadRoute()
    expect(await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire])).toBe(plain)
    // Routed, no route loaded here (the published listing and choices only).
    _resetPluginServicesForTests()
    h.settings = { ...listingSettings(), video_route_listing: { [getRuntimeEnv()]: { ...listingSettings().video_route_listing[getRuntimeEnv()], choices: { [model]: exclusiveHidingEdits(model) } } } }
    expect(await CreditsService.estimateWorkflowCredits([clip, v2v(model)], [wire])).toBe(plain)
    expect(quoted).toEqual([])
  })

  // A Generate Video node set to Edit asks for the type, but its run declares it only with the one clip
  // it edits (`resolveSeedanceTaskType`): with no clip wired the run drops it and is routed, held at the
  // route's quote. Both workflow estimates read the type the run resolves, never the one the node asks.
  it.each(MODELS)("%s: a Generate Video node set to Edit is the route's with no clip wired and the default's with its clip, as admission holds it", async (model) => {
    const run = videoNodeRunOf("generate-video", { provider: model, duration: 10, resolution: "720p", prompt: "a cat walks", referenceTaskType: "edit" }, frames)!
    expect(run.levers.referenceTaskType).toBe("edit")
    const settings = h.settings as never
    // The route as admission reads it in this process.
    const view = currentRouteView(modelOfPriceId)

    // No clip: the job input as the executor stamps it carries no type, and admission routes it.
    const sent = stampSeedanceReferenceTaskType({ ...run.levers, prompt: "a cat walks" }, [])
    expect(sent).not.toHaveProperty("referenceTaskType")
    h.job = { job_type: run.jobType, parent_job_id: null, input_data: sent }
    const held = await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })
    expect(held?.holdCredits).toBe(660)
    const noClip = { ...nodeArgs(run, priceOf(model)), clipsSec: [] }
    expect(estimateRoutedNode({ ...noClip, settings, view })).toEqual({ kind: "route", credits: held!.holdCredits })
    expect(listedRoutedNode({ ...noClip, settings })).toEqual({ kind: "listed" })

    // Its one clip: the edit is declared, and admission keeps it on the default provider.
    const edit = stampSeedanceReferenceTaskType({ ...run.levers, prompt: "a cat walks", referenceVideoUrls: [CLIP] }, [10])
    expect(edit.referenceTaskType).toBe("edit")
    h.job = { job_type: run.jobType, parent_job_id: null, input_data: edit }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: priceOf(model) })).toBeNull()
    expect(estimateRoutedNode({ ...nodeArgs(run, priceOf(model)), settings, view })).toEqual({ kind: "default" })
    expect(listedRoutedNode({ ...nodeArgs(run, priceOf(model)), settings })).toEqual({ kind: "default" })
    // A clip not produced yet: an edit at every length the run may send it.
    const unknownClip = { ...nodeArgs(run, priceOf(model)), clipsSec: [], unknownClips: 1 }
    expect(estimateRoutedNode({ ...unknownClip, settings, view })).toEqual({ kind: "default" })
    expect(listedRoutedNode({ ...unknownClip, settings })).toEqual({ kind: "default" })
  })

  it.each(MODELS)("%s: the workflow estimate of a Generate Video node set to Edit: the route's quote with no clip, the default price with its clip", async (model) => {
    const gv = { id: "gv", type: "generate-video", data: { provider: model, duration: 10, resolution: "720p", prompt: "a cat walks", referenceTaskType: "edit" } }
    expect(await CreditsService.estimateWorkflowCredits([gv], [])).toBe(660)
    const into = { source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }
    const routed = await CreditsService.estimateWorkflowCredits([clip, gv], [into])
    h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
    _resetPluginServicesForTests()
    expect(routed).toBe(await CreditsService.estimateWorkflowCredits([clip, gv], [into]))
    expect(quoted).toEqual([model])
  })

  it("a Generate Video run of the same model with the same routing is still priced on the route", async () => {
    const gv = { id: "gv", type: "generate-video", data: { provider: "happywan", duration: 10, resolution: "720p", prompt: "a cat walks" } }
    expect(await CreditsService.estimateWorkflowCredits([gv], [])).toBe(660)
    h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
    expect(await CreditsService.estimateWorkflowCredits([gv], [])).not.toBe(660)
  })
})

describe("the route's answer cannot hide an edit it never takes", () => {
  const answers = {
    happywan: { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"], resolution: ["1080p"] } },
    "happywan-prime": { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"] } },
    "seedance-2-5": { exclusive: true, cannotServe: { referenceTaskType: ["edit"], mode: ["v2v"] } },
  }

  it("from the route service and from the published answers alike", () => {
    const env = getRuntimeEnv()
    for (const view of [routeChoicesFrom(answers as never), routeChoicesFrom(publishedRouteChoices({ [env]: { choices: answers } }, env))]) {
      // HappyWan keeps what else it names; Prime has nothing left to hide.
      expect(view.hiddenFor("happywan")).toEqual({ resolution: ["1080p"] })
      expect(view.hiddenFor("happywan-prime")).toBeNull()
      expect(view.mayHide("happywan-prime")).toBe(false)
      // A model whose route takes edits keeps them hidden, as before.
      expect(view.hiddenFor("seedance-2-5")).toEqual({ referenceTaskType: ["edit"], mode: ["v2v"] })
      // Exclusive still says what it said of the model.
      expect(view.fallsBackToDefault("happywan-prime")).toBe(false)
    }
  })
})
