// @test-units-by-name it names only video node types and Seedance price ids, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A routed node's run estimate is what its admission holds, lane by lane: the
 * estimate builds the request from the builder the workflow run sends
 * (lib/video-run-levers.ts) and decides and prices it with admission's own
 * measured step, so it says what admission will say — a price, or the same
 * refusal. Every admission here holds the job the workflow run WRITES
 * (`buildPayload`, then the executor's reference task type stamp), never a
 * hand-written body.
 *
 * The route is a stub with a rule of its own (50 credits' worth a second of
 * output plus each reference video's seconds, each part rounded up, half that
 * at 480p; a generation takes 4–30 whole seconds, and an "adaptive" ratio only
 * beside a first frame), marked up 10%.
 */
const h = vi.hoisted(() => ({
  job: null as Record<string, unknown> | null,
  settings: {} as Record<string, unknown>,
  lengths: new Map<string, number>(),
}))
vi.mock("@/providers/video/ffmpeg-utils.js", async (orig) => ({
  ...(await orig<typeof import("@/providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async (url: string) => {
    const sec = h.lengths.get(url)
    if (sec === undefined) throw new Error("unreadable")
    return sec
  },
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
      chain.maybeSingle = async () => (table === "jobs" ? { data: h.job, error: null } : { data: null, error: null })
      chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
      chain.update = (row: Record<string, unknown>) => {
        if (table === "jobs" && h.job && row.input_data) h.job = { ...h.job, input_data: row.input_data }
        return { eq: async () => ({ error: null }) }
      }
      // The price table's read: no stored rows (the static prices).
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { CreditsService, estimateWorkflowListingCredits, estimateWorkflowListingRange } = await import("../credits.js")
const { __forgetUploadClipLengths } = await import("../upload-clip-lengths.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { ROUTE_REFUSAL_MESSAGES } = await import("../../../lib/video-route-refusal.js")
const { buildPayload } = await import("../../../services/workflow-engine/payload-builder.js")
const { stampSeedanceReferenceTaskTypeForRun } = await import("../../../lib/seedance-task-type-stamp.js")
const { creditsToUsd } = await import("@nodaro/shared/credits")
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest
type SimpleNode = import("../../../services/workflow-engine/types.js").SimpleNode
type ResolvedInputs = import("../../../services/workflow-engine/types.js").ResolvedInputs

const JOB = "33333333-3333-4333-8333-333333333333"
const PER_SECOND_USD = creditsToUsd(50)
const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0
const generationLength = (d: unknown) => typeof d === "number" && Number.isInteger(d) && d >= 4 && d <= 30

/** The stub route's bill: output plus reference-video seconds, each part rounded up; null when the request does not say them. */
function billed(req: AltRequest): { billedSeconds: number; usd: number } | null {
  const refs = req.referenceVideoDurationsSec ?? []
  if (refs.length !== req.referenceVideoUrls.length || !refs.every(positive)) return null
  const outputs = (req.referenceTaskType === "edit" ? [req.outputSec, ...refs] : [req.durationSec, req.outputSec]).filter(positive)
  if (outputs.length === 0) return null
  const seconds = refs.reduce((sum, d) => sum + Math.ceil(d - 1e-9), Math.ceil(Math.max(...outputs) - 1e-9))
  return { billedSeconds: seconds, usd: PER_SECOND_USD * seconds * (req.resolution === "480p" ? 0.5 : 1) }
}

beforeEach(() => {
  h.job = null
  h.lengths = new Map()
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
  __forgetUploadClipLengths()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  const shaped = (req: AltRequest) => req.referenceTaskType === "edit" || req.referenceTaskType === "extend"
  const why = (req: AltRequest) =>
    !shaped(req) && !generationLength(req.durationSec) ? "duration-out-of-range"
    : !shaped(req) && req.aspectRatio === "adaptive" && !req.firstFrameUrl ? "adaptive-without-first-frame"
    : null
  setPluginServices({
    alternateRoutes: {
      accepts: (req) => (why(req) ? null : { routeId: "r1" }),
      explain: why,
      capable: (model) => model === "seedance-2-5" || model === "seedance-2-fast",
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: "seedance-2-5:8s:720p", usd: PER_SECOND_USD * 8 }],
      quote: billed,
      // The planned form other quotes price by (a request with no job yet), at the same rule.
      quotePlan: (plan) => {
        const quoted = billed({ ...plan, jobId: "plan", jobType: "text-to-video", parent: null, kind: "generate", prompt: "", referenceImageUrls: [], referenceAudioUrls: [],
          referenceVideoUrls: plan.referenceVideoDurationsSec.map((_, i) => `https://plan.invalid/${i}.mp4`),
          referenceVideoDurationsSec: [...plan.referenceVideoDurationsSec], durationSec: plan.outputSec } as unknown as AltRequest)
        return quoted && { ...quoted, routeId: "r1" }
      },
    },
  })
})

const clipUrl = (sec: number) => `https://cdn.example.com/uploads/clip-${sec}s.mp4`
function upload(sec: number | undefined): SimpleNode {
  const url = sec === undefined ? undefined : clipUrl(sec)
  if (sec !== undefined) h.lengths.set(url!, sec)
  return { id: "clip", type: "upload-video", data: url ? { url } : {} }
}

/** What admission holds for the job the workflow run writes for `node` (refused: the promise rejects). */
function hold(node: SimpleNode, inputs: ResolvedInputs) {
  const built = buildPayload(node, "job-1", inputs)
  const urls = (built.payload.referenceVideoUrls as string[] | undefined) ?? []
  const measured = urls.map((u) => h.lengths.get(u)!)
  const run = stampSeedanceReferenceTaskTypeForRun({ payload: built.payload, modelIdentifier: built.modelIdentifier, videoCreditIdArgs: built.videoCreditIdArgs }, urls.length > 0 ? measured : undefined)
  h.job = { job_type: built.jobName, parent_job_id: null, input_data: { ...run.payload, type: node.type } }
  return admitRoutedVideo({ jobId: JOB, priceId: run.modelIdentifier }).then((admitted) => admitted!.holdCredits)
}

const estimate = (nodes: SimpleNode[], edges: Array<{ source: string; target: string; sourceHandle?: string; targetHandle: string }>) =>
  CreditsService.estimateWorkflowCredits(nodes, edges)

const refusal = (reason: keyof typeof ROUTE_REFUSAL_MESSAGES) => expect.objectContaining({ name: "RouteCannotTakeRequestError", reason, message: ROUTE_REFUSAL_MESSAGES[reason] })

describe("Video to Video's Seedance edit on the route: estimated as the edit its run sends", () => {
  const edit = (data: Record<string, unknown> = { provider: "seedance-2-5", v2vResolution: "720p" }): SimpleNode =>
    ({ id: "v2v", type: "video-to-video", data: { prompt: "make it night", ...data } })
  const wire = { source: "clip", target: "v2v", sourceHandle: "video", targetHandle: "video" }

  it.each([
    // An edit's output is as long as its clip: 11 s out + 11 s in, and 20 + 20.
    [10.4, 1210],
    [20, 2200],
  ])("an uploaded %s s clip: the estimate is the hold (%s)", async (sec, credits) => {
    const nodes = [upload(sec), edit()]
    const held = await hold(edit(), { videoUrl: clipUrl(sec), prompt: "make it night" })
    expect(held).toBe(credits)
    expect(await estimate(nodes, [wire])).toBe(held)
  })

  it("a node that stores no model runs the default edit, and is estimated on the route as it runs", async () => {
    const bare = edit({})
    const nodes = [upload(10.4), bare]
    const held = await hold(bare, { videoUrl: clipUrl(10.4), prompt: "make it night" })
    expect(await estimate(nodes, [wire])).toBe(held)
  })

  it("a clip not produced yet: the most the edit can hold (a clip as long as the model takes)", async () => {
    const worst = await hold(edit(), { videoUrl: (upload(30).data as { url: string }).url, prompt: "make it night" })
    expect(worst).toBe(3300)
    expect(await estimate([upload(undefined), edit()], [wire])).toBe(worst)
  })

  it("a clip shorter than an edit takes goes out at Auto length, which the route refuses: the estimate refuses it for the same reason", async () => {
    const nodes = [upload(3), edit()]
    await expect(hold(edit(), { videoUrl: clipUrl(3), prompt: "make it night" })).rejects.toEqual(refusal("size_or_length"))
    await expect(estimate(nodes, [wire])).rejects.toEqual(refusal("size_or_length"))
  })
})

describe("Generate Video on the route", () => {
  const gv = (data: Record<string, unknown>): SimpleNode =>
    ({ id: "gv", type: "generate-video", data: { provider: "seedance-2-5", resolution: "720p", aspectRatio: "16:9", prompt: "dance like this", ...data } })
  const wire = { source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }

  it("8 s with a 10 s uploaded clip, and with none: unchanged, each its hold", async () => {
    const nodes = [upload(10), gv({ duration: 8 })]
    const withClip = await hold(gv({ duration: 8 }), { referenceVideoUrls: [clipUrl(10)], prompt: "dance like this" })
    expect(withClip).toBe(990)
    expect(await estimate(nodes, [wire])).toBe(withClip)
    const plain = await hold(gv({ duration: 8 }), { prompt: "dance like this" })
    expect(plain).toBe(440)
    expect(await estimate([gv({ duration: 8 })], [])).toBe(plain)
  })

  it("a node that names no resolution: estimated at the resolution its run sends (the model's fill), as held", async () => {
    const unset = gv({ duration: 8, resolution: undefined })
    const nodes = [upload(10), unset]
    const held = await hold(unset, { referenceVideoUrls: [clipUrl(10)], prompt: "dance like this" })
    // Seedance 2.5's fill is 480p: half the 720p run's 990.
    expect(held).toBe(495)
    expect(await estimate(nodes, [wire])).toBe(held)
  })

  it("a node that names no model, the default one routed: estimated at the clip its run sends (4 s at 480p), as held", async () => {
    h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-fast": { route: "alternate" } } } }
    const bare = gv({ provider: undefined, resolution: undefined })
    const held = await hold(bare, { prompt: "dance like this" })
    expect(held).toBe(110)
    expect(await estimate([bare], [])).toBe(held)
    // Under that clip's own price id: a price set for 4 s clips alone reaches both.
    h.settings = { ...h.settings, service_margin_percent: { "seedance-2-fast:4s": 120 } }
    const setApart = await hold(bare, { prompt: "dance like this" })
    expect(setApart).toBe(220)
    expect(await estimate([bare], [])).toBe(setApart)
  })

  it("a decline over the run's media (the default adaptive ratio with no frame wired) is priced at the route's quote, never refused on what the estimate cannot see", async () => {
    // The run may seat a mention or a character's picture as its first frame, which the estimate does not see.
    const untouched = gv({ duration: 8, aspectRatio: undefined })
    await expect(hold(untouched, { prompt: "dance like this" })).rejects.toEqual(refusal("other"))
    expect(await estimate([untouched], [])).toBe(440)
    // With a frame the run sends, admission takes it at that price.
    const framed = await hold(untouched, { startFrameUrl: "https://cdn.example.com/uploads/frame.png", prompt: "dance like this" })
    expect(framed).toBe(440)
  })

  it("Auto length, with an uploaded clip or none: admission sends no length and the route refuses it; the estimate says the same", async () => {
    const auto = gv({ duration: -1 })
    const nodes = [upload(10), auto]
    await expect(hold(auto, { referenceVideoUrls: [clipUrl(10)], prompt: "dance like this" })).rejects.toEqual(refusal("size_or_length"))
    await expect(estimate(nodes, [wire])).rejects.toEqual(refusal("size_or_length"))
    await expect(hold(auto, { prompt: "dance like this" })).rejects.toEqual(refusal("size_or_length"))
    await expect(estimate([auto], [])).rejects.toEqual(refusal("size_or_length"))
  })
})

describe("Extend Video on the route", () => {
  it("its uploaded source is sent as the run's reference video: the estimate is the hold, priced once (never a rate row's units)", async () => {
    const extend: SimpleNode = { id: "ext", type: "extend-video", data: { provider: "seedance-2-5-extend", prompt: "keep going", duration: 8, resolution: "720p" } }
    const nodes = [upload(12), extend]
    const held = await hold(extend, { videoUrl: clipUrl(12), prompt: "keep going" })
    expect(await estimate(nodes, [{ source: "clip", target: "ext", sourceHandle: "video", targetHandle: "video" }])).toBe(held)
  })
})

describe("a published listing's range on a routed model (publish and template publish price it)", () => {
  const field = (nodeId: string, f: string, allowedValues?: unknown[]) =>
    ({ type: "field", id: `${nodeId}-${f}`, nodeId, field: f, ...(allowedValues ? { allowedValues } : {}) })
  const range = (nodes: SimpleNode[], items: unknown[]) =>
    estimateWorkflowListingRange(nodes, [], { publishType: "app", replaceableMediaNodeIds: new Set(), snapshotSettings: { presentationSettings: { inputItems: items } } })
  const listing = (nodes: SimpleNode[]) => estimateWorkflowListingCredits(nodes, [], { publishType: "app", replaceableMediaNodeIds: new Set() })
  const gv = (duration: number): SimpleNode =>
    ({ id: "gv", type: "generate-video", data: { provider: "seedance-2-5", resolution: "720p", aspectRatio: "16:9", prompt: "dance like this", duration } })

  it("every choice the route takes: the range is over them", async () => {
    const r = await range([gv(8)], [field("gv", "duration", [8, 12])])
    expect(r.floor).toEqual(await listing([gv(8)]))
    expect(r.ceiling.preview).toBe((await listing([gv(12)])).preview)
  })

  it("an exposed length that offers Auto, which the route refuses: the listing is refused with the route's reason (fail closed — an \"up to\" that left it out could be charged above if it ran later)", async () => {
    await expect(range([gv(8)], [field("gv", "duration", [-1, 8, 12])])).rejects.toEqual(refusal("size_or_length"))
  })

  it("the saved setting refused: refused as before", async () => {
    await expect(range([gv(-1)], [field("gv", "duration", [-1, 8])])).rejects.toEqual(refusal("size_or_length"))
  })

  // An app's publish leaves such a choice out (decided: store + refuse): the range is over the choices the
  // route takes, and the refused one comes back for the version to store and its runs to refuse.
  const appRange = (nodes: SimpleNode[], items: unknown[]) =>
    estimateWorkflowListingRange(nodes, [], { publishType: "app", replaceableMediaNodeIds: new Set(), snapshotSettings: { presentationSettings: { inputItems: items } }, leaveOutRefusedChoices: true })

  it("an app's publish leaves Auto out: the range is over 8 and 12, and Auto is returned with the route's reason", async () => {
    const r = await appRange([gv(8)], [field("gv", "duration", [-1, 8, 12])])
    expect(r.floor).toEqual(await listing([gv(8)]))
    expect(r.ceiling.preview).toBe((await listing([gv(12)])).preview)
    expect(r.leftOut).toEqual({
      fields: [{ nodeId: "gv", field: "duration", values: [-1, 8, 12], model: false }],
      choices: [{ values: [-1], reason: "size_or_length", identifier: expect.any(String) }],
    })
  })

  it("an app's publish whose saved setting is refused is still refused", async () => {
    await expect(appRange([gv(-1)], [field("gv", "duration", [-1, 8])])).rejects.toEqual(refusal("size_or_length"))
  })

  it("every choice taken: nothing left out", async () => {
    expect((await appRange([gv(8)], [field("gv", "duration", [8, 12])])).leftOut).toBeNull()
  })
})
