// @test-units-by-name it names only Kling 4.5 Preview price ids and video node types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A Kling 4.5 Preview run that sends reference pictures (a start or end frame
 * beside them included) runs on the default provider at the model's own price,
 * whatever the model's saved routing says (decided 2026-12-27): the route takes
 * no reference picture for this model. The routable entry says that pictures
 * make a request a `reference` run (`referencePicturesDeclare`) and lists no
 * task type its route takes (`routeTakesReferenceTaskTypes`,
 * @nodaro/render-rules), so with the model routed (exclusively, the route
 * hiding reference pictures) such a run is:
 *  - never admitted, quoted, estimated or listed on the route — each surface
 *    answers "default" (null), never a refusal;
 *  - never asked at the platform's price, and never asked of the route by the
 *    default send's gate;
 *  - priced in a workflow estimate exactly as with nothing routed;
 *  - not a hidden choice.
 * A text or frame run of the same model with the same routing still routes.
 */
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, job: null as Record<string, unknown> | null }))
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

const { admitRoutedVideo, quoteRoutedVideo, estimateRoutedNode, listedRoutedNode } = await import("../video-route-admission.js")
const { admitPlatformRoute, _resetPlatformRouteServedForTests } = await import("../video-route-platform.js")
const { routedRequestTaskType, routeTakesRequestTaskType } = await import("../video-route-request.js")
const { CreditsService } = await import("../credits.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests, currentRouteView } = await import("../../../lib/alternate-route-prices.js")
const { modelOfPriceId } = await import("../video-route-listing.js")
const { _resetRouteChoicesForTests, routeChoicesFrom } = await import("../../../lib/route-choices.js")
const { defaultVideoRoutePolicy, videoRouteChoiceFor } = await import("../../../lib/video-route-policy.js")
const { videoNodeRunOf } = await import("../../../lib/video-run-levers.js")
const { buildPayload } = await import("../../../services/workflow-engine/payload-builder.js")
const { resolveNodeInputs } = await import("../../../services/workflow-engine/input-resolver.js")
const { routeTakesTaskTypeHere } = await import("../../../lib/video-route-task-type-switches.js")
const { defaultSendGateBody } = await import("../../../providers/kie/routed-bodies.js")
const { kling45Request } = await import("../../../providers/kie/kling45.js")
const { routeRequestTaskType, routeTakesReferenceTaskType } = await import("@nodaro/render-rules")
const { creditsToUsd } = await import("@nodaro/shared/credits")

const JOB = "33333333-3333-4333-8333-333333333333"
const MODEL = "kling-4-5-preview"
const PRICE = `${MODEL}:5s:1080p`
const FRAME = "https://cdn.example/frame.png"
const END = "https://cdn.example/end.png"
const REFS = ["https://cdn.example/ref-1.png", "https://cdn.example/ref-2.png"]
/** The route's rule in these tests: 60 credits' worth a second. */
const perSecondUsd = creditsToUsd(60)
const quoted: string[] = []
const platformRoute = vi.fn((_ask: unknown) => null)
/** Exclusive routing that hides reference pictures: what the route would say of a run it does not take. */
const exclusiveHidingPictures = (model: string) => (model === MODEL ? { exclusive: true, cannotServe: { input: ["reference-image"] } } : null)

function loadRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      capable: (model: string) => model === MODEL,
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => Array.from({ length: 43 }, (_, i) => ({ id: `${MODEL}:${i + 3}s:1080p`, usd: perSecondUsd * (i + 3) })),
      quote: (req: { model: string; outputSec?: number; durationSec?: number }) => {
        quoted.push(req.model)
        const billed = req.outputSec ?? req.durationSec ?? 0
        return { billedSeconds: billed, usd: perSecondUsd * billed }
      },
      quotePlan: (plan: { outputSec: number }) => ({ routeId: "r1", billedSeconds: plan.outputSec, usd: perSecondUsd * plan.outputSec }),
      routeChoices: exclusiveHidingPictures,
      platformRoute,
      defaultRunAllowed: () => false,
    } as never,
  })
}

const routedPolicy = () => ({ ...defaultVideoRoutePolicy(), models: { [MODEL]: { route: "alternate", exclusive: true } } })
const routedSettings = () => ({ cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: routedPolicy() })
const base = { provider: MODEL, prompt: "a cat walks", duration: 5, resolution: "1080p", aspectRatio: "16:9" }
/** Each shape of a run with pictures, by the lane it is held under. */
const WITH_PICTURES = [
  { name: "pictures alone, text lane", jobType: "text-to-video", input: { ...base, referenceImageUrls: REFS } },
  { name: "pictures alone, image lane", jobType: "image-to-video", input: { ...base, referenceImageUrls: REFS } },
  { name: "a start frame beside pictures", jobType: "image-to-video", input: { ...base, imageUrl: FRAME, referenceImageUrls: REFS } },
  { name: "a start and an end frame beside pictures", jobType: "image-to-video", input: { ...base, imageUrl: FRAME, endFrameUrl: END, referenceImageUrls: REFS } },
  // A quote reads the request before its connected references are assembled into that list.
  { name: "connected references not assembled yet", jobType: "image-to-video", input: { ...base, imageUrl: FRAME, connectedReferences: [{ url: REFS[0], label: "hero" }] } },
] as const
const WITHOUT_PICTURES = [
  { name: "text", jobType: "text-to-video", input: base },
  { name: "a start frame", jobType: "image-to-video", input: { ...base, imageUrl: FRAME } },
  { name: "an empty picture list", jobType: "text-to-video", input: { ...base, referenceImageUrls: [] } },
] as const

beforeEach(() => {
  h.settings = routedSettings()
  h.job = null
  quoted.length = 0
  platformRoute.mockClear()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
  _resetPlatformRouteServedForTests()
  loadRoute()
})

describe("the model's data: pictures make a reference run, and the route takes none", () => {
  it("a request with pictures declares `reference`, which the route does not take; one with none declares nothing", () => {
    expect(routeRequestTaskType(MODEL, undefined, 2)).toBe("reference")
    expect(routeRequestTaskType(MODEL, undefined, 0)).toBeUndefined()
    expect(routeTakesReferenceTaskType(MODEL, "reference")).toBe(false)
    expect(routeTakesReferenceTaskType(MODEL, undefined)).toBe(true)
    // Another model's pictures declare nothing: its route is asked as before.
    expect(routeRequestTaskType("kling-4", undefined, 2)).toBeUndefined()
    expect(routeRequestTaskType("happywan", "edit", 2)).toBe("edit")
  })

  it.each(WITH_PICTURES)("$name: read off the job's input as a reference run", ({ jobType, input }) => {
    expect(routedRequestTaskType({ jobType, model: MODEL, input })).toBe("reference")
    expect(routeTakesRequestTaskType({ jobType, model: MODEL, input })).toBe(false)
  })

  it.each(WITHOUT_PICTURES)("$name: declares nothing, and is the route's", ({ jobType, input }) => {
    expect(routedRequestTaskType({ jobType, model: MODEL, input })).toBeUndefined()
    expect(routeTakesRequestTaskType({ jobType, model: MODEL, input })).toBe(true)
  })

  it("the policy's choice: a reference run is the default's under exclusive routing; a text run still routes", () => {
    expect(videoRouteChoiceFor(routedPolicy() as never, MODEL, "text-to-video", "reference")).toBe("default")
    expect(videoRouteChoiceFor(routedPolicy() as never, MODEL, "text-to-video", undefined)).toBe("alternate")
  })
})

describe("the run: admission keeps a run with pictures on the default provider", () => {
  it.each(WITH_PICTURES)("$name: not admitted (the default hold stands), the route never asked, nothing written", async ({ jobType, input }) => {
    h.job = { job_type: jobType, parent_job_id: null, input_data: input }
    expect(await admitRoutedVideo({ jobId: JOB, priceId: PRICE })).toBeNull()
    expect(quoted).toEqual([])
    expect(h.job.input_data).toEqual(input)
  })

  it.each(WITHOUT_PICTURES.slice(0, 2))("$name: admitted on the route, held at its quote", async ({ jobType, input }) => {
    h.job = { job_type: jobType, parent_job_id: null, input_data: input }
    const held = await admitRoutedVideo({ jobId: JOB, priceId: PRICE })
    // 5 s of output at 60 a second, marked up 10%.
    expect(held?.holdCredits).toBe(330)
    expect(quoted).toEqual([MODEL])
  })

  it("the platform's price never asks the route about a run with pictures; a text run is asked", async () => {
    h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: defaultVideoRoutePolicy() }
    h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: WITH_PICTURES[0].input }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 1000 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    h.job = { job_type: "text-to-video", parent_job_id: null, user_id: "u1", input_data: base }
    await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 1000 })
    expect(platformRoute).toHaveBeenCalledTimes(1)
  })
})

describe("the quote: a run with pictures is quoted at the default price", () => {
  it.each(WITH_PICTURES)("$name: null (the default quote stands)", async ({ jobType, input }) => {
    expect(await quoteRoutedVideo({ priceId: PRICE, jobType, input })).toBeNull()
    expect(quoted).toEqual([])
  })

  it("a text run with the same routing is quoted on the route", async () => {
    expect(await quoteRoutedVideo({ priceId: PRICE, jobType: "text-to-video", input: base })).toBe(330)
  })
})

describe("the send: the default request of a run with pictures is never asked of the route", () => {
  it.each([
    { name: "pictures alone", frames: {} },
    { name: "a start and an end frame beside pictures", frames: { firstFrameUrl: FRAME, lastFrameUrl: END } },
  ])("$name: the default send's gate reads a reference run, which this model's route takes none of", async ({ frames }) => {
    const { body, taskModel } = kling45Request({ prompt: "a cat walks", durationSec: 5, referenceImageUrls: REFS, ...frames })
    const gate = defaultSendGateBody(MODEL, taskModel!, body)
    expect(gate.omni_reference_task_type).toBe("reference")
    expect(await routeTakesTaskTypeHere(MODEL, gate.omni_reference_task_type)).toBe(false)
  })

  it("a text or frame request is still the gate's to ask", async () => {
    const { body } = kling45Request({ prompt: "a cat walks", durationSec: 5, firstFrameUrl: FRAME })
    const gate = defaultSendGateBody(MODEL, "kling-4.5-preview/image-to-video", body)
    expect(gate).not.toHaveProperty("omni_reference_task_type")
    expect(await routeTakesTaskTypeHere(MODEL, gate.omni_reference_task_type)).toBe(true)
  })
})

describe("the workflow estimates", () => {
  const nodeArgs = (run: NonNullable<ReturnType<typeof videoNodeRunOf>>, imageRefCount: number) => ({ run, priceId: PRICE, clipsSec: [], unknownClips: 0, imageRefCount, audioRefCount: 0 })
  const data = { provider: MODEL, duration: 5, resolution: "1080p", aspectRatio: "16:9", prompt: "p" }

  it.each([
    { name: "pictures alone", frames: { hasStartFrame: false, hasEndFrame: false, hasImageRefs: true } },
    { name: "a start frame beside pictures", frames: { hasStartFrame: true, hasEndFrame: false, hasImageRefs: true } },
  ])("$name: the default's on the estimate and the listing; with no picture, the route's", ({ frames }) => {
    const settings = h.settings as never
    const view = currentRouteView(modelOfPriceId)
    const run = videoNodeRunOf("generate-video", data, frames)!
    expect(estimateRoutedNode({ ...nodeArgs(run, 2), settings, view })).toEqual({ kind: "default" })
    expect(listedRoutedNode({ ...nodeArgs(run, 2), settings })).toEqual({ kind: "default" })
    const plain = videoNodeRunOf("generate-video", data, { ...frames, hasImageRefs: false })!
    expect(estimateRoutedNode({ ...nodeArgs(plain, 0), settings, view })).toEqual({ kind: "route", credits: 330 })
    expect(listedRoutedNode({ ...nodeArgs(plain, 0), settings })).toEqual({ kind: "listed" })
  })

  const picture = { id: "pic", type: "upload-image", data: { url: REFS[0] } }
  const gv = { id: "gv", type: "generate-video", data }
  const wire = { source: "pic", target: "gv", sourceHandle: "image", targetHandle: "references" }

  it("a Generate Video node with a wired reference picture is estimated exactly as with nothing routed", async () => {
    const routed = await CreditsService.estimateWorkflowCredits([picture, gv], [wire])
    expect(quoted).toEqual([])
    h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
    _resetPluginServicesForTests()
    const plain = await CreditsService.estimateWorkflowCredits([picture, gv], [wire])
    expect(plain).toBeGreaterThan(0)
    expect(routed).toBe(plain)
  })

  it("the same node with no picture is priced on the route", async () => {
    expect(await CreditsService.estimateWorkflowCredits([gv], [])).toBe(330)
  })

  // A Character, Location or Object on the Assets handle brings the run a reference picture too.
  const MAYA = "https://cdn.example/maya.png"
  const LIBRARY = "https://cdn.example/old-library.png"
  const ENTITIES = [
    { name: "a Character", node: { id: "ent", type: "character", data: { label: "Maya", characterName: "Maya", defaultAssetUrl: MAYA, canonicalDescription: "Short silver hair" } }, sourceHandle: "characterRef", url: MAYA },
    { name: "a Location", node: { id: "ent", type: "location", data: { label: "Old Library", locationName: "Old Library", sourceImageUrl: LIBRARY } }, sourceHandle: "locationRef", url: LIBRARY },
  ] as const

  describe.each(ENTITIES)("$name on the Assets handle, nothing on the reference handle", ({ node, sourceHandle, url }) => {
    const asset = { id: "ent->gv", source: "ent", target: "gv", sourceHandle, targetHandle: "assets" }

    it.each(["generate-video", "image-to-video", "text-to-video"] as const)("a %s node: the estimate is the price the run is held at", async (type) => {
      const video = { id: "gv", type, data }
      // The run: the workflow's own two steps build the job's input from the graph.
      const built = buildPayload(video, JOB, resolveNodeInputs(video, [asset], { ent: { status: "completed", output: { imageUrl: url } } }, [node, video]), undefined, { nodes: [node, video], edges: [asset] })
      expect((built.payload as { referenceImageUrls?: string[] }).referenceImageUrls).toEqual([url])
      h.job = { job_type: built.jobName, parent_job_id: null, input_data: built.payload as Record<string, unknown> }
      // Held: the route is never asked, so the hold is the model's own price.
      expect(await admitRoutedVideo({ jobId: JOB, priceId: PRICE })).toBeNull()
      expect(quoted).toEqual([])
      // Estimated: the same price, the route never asked.
      const routed = await CreditsService.estimateWorkflowCredits([node, video], [asset])
      expect(quoted).toEqual([])
      h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
      _resetPluginServicesForTests()
      const plain = await CreditsService.estimateWorkflowCredits([node, video], [asset])
      expect(plain).toBeGreaterThan(0)
      expect(routed).toBe(plain)
      expect(routed).not.toBe(330)
    })
  })
})

describe("an asset on the Assets handle with no picture yet is estimated as the run will send it", () => {
  const data = { provider: MODEL, duration: 5, resolution: "1080p", aspectRatio: "16:9", prompt: "she walks in" }
  const EMPTY = [
    { name: "a Character", node: { id: "ent", type: "character", data: { label: "Maya", characterName: "Maya", name: "Maya", description: "A woman with short silver hair" } }, sourceHandle: "characterRef" },
    { name: "a Location", node: { id: "ent", type: "location", data: { label: "Old Library", locationName: "Old Library", name: "Old Library", description: "A dusty reading room" } }, sourceHandle: "locationRef" },
  ] as const

  describe.each(EMPTY)("$name with no picture", ({ node, sourceHandle }) => {
    const asset = { id: "ent->gv", source: "ent", target: "gv", sourceHandle, targetHandle: "assets" }
    const video = { id: "gv", type: "generate-video" as const, data }

    it("not made by this run (the run executes the video node alone): the video run sends no reference picture, and the estimate is the routed run's", async () => {
      const built = buildPayload(video, JOB, resolveNodeInputs(video, [asset], {}, [node, video]), undefined, { nodes: [node, video], edges: [asset] })
      expect((built.payload as { referenceImageUrls?: string[] }).referenceImageUrls ?? []).toEqual([])
      const withAsset = await CreditsService.estimateWorkflowCredits([node, video], [asset], { runNodeIds: new Set(["gv"]) })
      // The route is asked, as for the node with nothing wired, and the two estimates are one.
      expect(quoted).toEqual([MODEL])
      expect(withAsset).toBe(await CreditsService.estimateWorkflowCredits([video], []))
    })

    it("made by this run first: its picture is attached, so the video is estimated at the model's own price, the route never asked", async () => {
      const made = "https://cdn.example/made.png"
      const built = buildPayload(video, JOB, resolveNodeInputs(video, [asset], { ent: { status: "completed", output: { imageUrl: made } } }, [node, video]), undefined, { nodes: [node, video], edges: [asset] })
      expect((built.payload as { referenceImageUrls?: string[] }).referenceImageUrls).toEqual([made])
      await CreditsService.estimateWorkflowCredits([node, video], [asset])
      expect(quoted).toEqual([])
    })
  })
})

describe("the route's answer cannot hide reference pictures it never takes", () => {
  it("drops the hidden reference pictures and keeps what else the route names", () => {
    const answers = {
      [MODEL]: { exclusive: true, cannotServe: { input: ["reference-image", "last-frame"], resolution: ["480p"] } },
      "kling-4": { exclusive: true, cannotServe: { input: ["reference-image"] } },
    }
    const view = routeChoicesFrom(answers as never)
    expect(view.hiddenFor(MODEL)).toEqual({ input: ["last-frame"], resolution: ["480p"] })
    // A model whose route takes pictures keeps them hidden, as before.
    expect(view.hiddenFor("kling-4")).toEqual({ input: ["reference-image"] })
  })
})
