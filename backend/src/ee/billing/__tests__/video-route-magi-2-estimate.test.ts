// @test-units-by-name it names only MAGI-2 price ids and video node types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * MAGI-2 in the server's workflow ESTIMATES (the run estimate, the published
 * app's price, the Component and use-case estimates all read the same
 * `estimateNodeCredits`), with a reference video wired as a GRAPH fact — an
 * upload on the node's reference-video handle, its length probed by the
 * estimate's own pre-pass — never a hand-made `referenceVideoUrls`:
 *  - MAGI-2 is priced per second of output video on either route: its route
 *    bills the output's seconds only, so a reference clip adds nothing — the
 *    5 s row (220 charged) with a 3 s clip, with a clip not produced yet, and
 *    with no route loaded (the listing only) — and its clips are never probed;
 *  - a model whose route DOES bill its clips (Seedance 2.5) is still priced
 *    with them (below).
 */
const probe = vi.hoisted(() => ({ durations: new Map<string, number>(), calls: [] as string[] }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeMediaDuration: async (url: string) => {
    probe.calls.push(url)
    const d = probe.durations.get(url)
    if (d === undefined) throw new Error("ffprobe failed")
    return d
  },
}))
vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock("../../../lib/app-settings.js", () => ({
  getAppSettings: async () => settings.value,
  invalidateSettingsCache: () => {},
  settingsReadFailed: () => false,
}))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))

import { creditsToUsd } from "@nodaro/shared/credits"
// Loading admission registers the routed-node estimators the price table reads.
import "../video-route-admission.js"
import { CreditsService } from "../credits.js"
import { __forgetUploadClipLengths } from "../upload-clip-lengths.js"
import { setPluginServices, _resetPluginServicesForTests } from "../../../lib/private-plugins/services-registry.js"
import { _resetAlternateRoutePricesForTests } from "../../../lib/alternate-route-prices.js"
import { defaultVideoRoutePolicy } from "../../../lib/video-route-policy.js"
import { getRuntimeEnv } from "../../../lib/runtime-env.js"

const CLIP = "https://cdn.example/magi-ref-3s.mp4"
const upload = { id: "clip", type: "upload-video", data: { url: CLIP } }
const magi = { id: "gv", type: "generate-video", data: { provider: "magi-2", duration: 5, prompt: "dance like this" } }
const wire = { source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }

/**
 * The route's rule in these tests: MAGI-2 40 credits' worth a second of output
 * only; Seedance 50 a second, output plus reference-video seconds.
 */
const perSecondUsd = creditsToUsd(40)
const seedancePerSecondUsd = creditsToUsd(50)
const billsReferences = (model: string) => model !== "magi-2"
/** The route's listing: one row per length, 4-30 s, as the platform prices MAGI-2. */
const listing = Array.from({ length: 27 }, (_, i) => ({ id: `magi-2:${i + 4}s:1080p`, usd: perSecondUsd * (i + 4) }))

const routedMagi = () => ({ ...defaultVideoRoutePolicy(), models: { "magi-2": { route: "alternate" } } })

function loadRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      capable: (model) => model === "magi-2" || model === "seedance-2-5",
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => listing,
      quote: (req) => {
        const out = req.outputSec ?? req.durationSec ?? 0
        const refs = billsReferences(req.model) ? (req.referenceVideoDurationsSec ?? []).reduce((a, b) => a + Math.ceil(b), 0) : 0
        return { billedSeconds: out + refs, usd: (billsReferences(req.model) ? seedancePerSecondUsd : perSecondUsd) * (out + refs) }
      },
      quotePlan: (plan) => {
        const refs = billsReferences(plan.model) ? plan.referenceVideoDurationsSec.reduce((a, b) => a + Math.ceil(b), 0) : 0
        const billed = plan.outputSec + refs
        return { routeId: "r1", billedSeconds: billed, usd: (billsReferences(plan.model) ? seedancePerSecondUsd : perSecondUsd) * billed }
      },
    },
  })
}

beforeEach(() => {
  probe.durations = new Map([[CLIP, 3]])
  probe.calls = []
  __forgetUploadClipLengths()
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  settings.value = { cost_markup_percent: 10, service_margin_percent: {} }
})

describe("MAGI-2 run estimate with a wired reference video", () => {
  it("routed: 5 s of output with a 3 s uploaded clip is the 5 s row — 220, what admission holds — and the clip is never probed", async () => {
    loadRoute()
    settings.value = { ...settings.value, video_route_policy: routedMagi() }
    expect(await CreditsService.estimateWorkflowCredits([upload, magi], [wire])).toBe(220)
    expect(await CreditsService.estimateWorkflowCredits([magi], [])).toBe(220)
    // 10 s: the 10 s row, 440 charged, clip or none.
    const ten = { ...magi, data: { ...magi.data, duration: 10 } }
    expect(await CreditsService.estimateWorkflowCredits([upload, ten], [wire])).toBe(440)
    expect(probe.calls).toEqual([])
  })

  it("on the default route (another model routed) the clip adds nothing: the 5 s row, 220", async () => {
    loadRoute()
    settings.value = { ...settings.value, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
    expect(await CreditsService.estimateWorkflowCredits([upload, magi], [wire])).toBe(220)
  })

  it("with nothing routed the clip adds nothing: the 5 s row, 220", async () => {
    expect(await CreditsService.estimateWorkflowCredits([upload, magi], [wire])).toBe(220)
  })

  it("routed, a clip whose length is not known yet (a generation's output): still the 5 s row, never a worst case", async () => {
    loadRoute()
    settings.value = { ...settings.value, video_route_policy: routedMagi() }
    const producer = { id: "clip", type: "generate-video", data: { provider: "magi-2", duration: 4, prompt: "a cat" } }
    const total = await CreditsService.estimateWorkflowCredits([producer, magi], [wire])
    const producerOnly = await CreditsService.estimateWorkflowCredits([producer], [])
    expect(total - producerOnly).toBe(220)
  })

  it("no route loaded here (the published listing only): the listed row of the output's length, clip or none", async () => {
    settings.value = {
      ...settings.value,
      video_route_policy: routedMagi(),
      video_route_listing: { [getRuntimeEnv()]: { v2: true, capable: ["magi-2"], pricesUsd: Object.fromEntries(listing.map((p) => [p.id, p.usd])), at: "2026-11-30T00:00:00Z" } },
    }
    expect(await CreditsService.estimateWorkflowCredits([upload, magi], [wire])).toBe(220)
    const producer = { id: "clip", type: "generate-video", data: { provider: "magi-2", duration: 4, prompt: "a cat" } }
    const total = await CreditsService.estimateWorkflowCredits([producer, magi], [wire])
    const producerOnly = await CreditsService.estimateWorkflowCredits([producer], [])
    expect(total - producerOnly).toBe(220)
    expect(await CreditsService.estimateWorkflowCredits([magi], [])).toBe(220)
  })

  it("no route loaded here, and a listing that does not say the route takes the model: a run is priced nowhere, clip or none", async () => {
    const rows = Object.fromEntries(listing.map((p) => [p.id, p.usd]))
    for (const snap of [{ v2: false, capable: ["magi-2"] }, { v2: true, capable: ["seedance-2-5"] }]) {
      settings.value = {
        cost_markup_percent: 10, service_margin_percent: {},
        video_route_policy: routedMagi(),
        video_route_listing: { [getRuntimeEnv()]: { ...snap, pricesUsd: rows, at: "2026-11-30T00:00:00Z" } },
      }
      await expect(CreditsService.estimateWorkflowCredits([magi], []), JSON.stringify(snap)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError", reason: "unavailable" })
      await expect(CreditsService.estimateWorkflowCredits([upload, magi], [wire]), JSON.stringify(snap)).rejects.toMatchObject({ name: "RouteCannotTakeRequestError", reason: "unavailable" })
    }
  })

  it("no route loaded here: a run's add-on (the seamless-loop trim of a framed run) rides on the listed price, as on the route's", async () => {
    settings.value = {
      ...settings.value,
      video_route_policy: routedMagi(),
      video_route_listing: { [getRuntimeEnv()]: { v2: true, capable: ["magi-2"], pricesUsd: Object.fromEntries(listing.map((p) => [p.id, p.usd])), at: "2026-11-30T00:00:00Z" } },
    }
    const framed = { ...magi, data: { ...magi.data, startFrameUrl: "https://cdn.example/frame.png" } }
    const looped = { ...framed, data: { ...framed.data, loopTrim: { enabled: true } } }
    const plain = await CreditsService.estimateWorkflowCredits([upload, framed], [wire])
    expect(plain).toBe(220)
    expect(await CreditsService.estimateWorkflowCredits([upload, looped], [wire])).toBeGreaterThan(plain)
  })

  it("bills reference seconds only for routed models that charge for input video", async () => {
    const { ROUTABLE_VIDEO_MODELS, routedRunBillsReferenceVideoSeconds } = await import("@nodaro/render-rules")
    const billsClips = (model: string) =>
      model.startsWith("seedance-") || model.startsWith("wan-3") || model.startsWith("happywan") ||
      ["minimax-h3", "pixverse-v7", "kling-4", "kling-4-flash"].includes(model)
    for (const model of ROUTABLE_VIDEO_MODELS) expect(routedRunBillsReferenceVideoSeconds(model), model).toBe(billsClips(model))
    expect(routedRunBillsReferenceVideoSeconds("magi-2")).toBe(false)
    // Muse Video 2.0's routed run measured 2026-12-21: a reference video adds nothing.
    expect(routedRunBillsReferenceVideoSeconds("muse-video-2")).toBe(false)
    expect(routedRunBillsReferenceVideoSeconds("gemini-omni-flash-1-2")).toBe(false)
    // Not routable at all: never priced as a routed run.
    expect(routedRunBillsReferenceVideoSeconds("kling-3.0")).toBe(false)
  })
})

/**
 * The clip-length pre-pass (`withUploadClipLengths`) hands the estimate the
 * probed lengths of the uploads it reads, and must keep everything else the
 * price table carries: the routed price of a routed node, and for a node kept
 * on the default route the default table WITH the same lengths.
 */
describe("an uploaded reference clip on a graph where a model is routed", () => {
  const CLIP_10 = "https://cdn.example/seedance-ref-10s.mp4"
  const upload10 = { id: "clip", type: "upload-video", data: { url: CLIP_10 } }
  const seedance = { id: "gv", type: "generate-video", data: { provider: "seedance-2-5", duration: 8, resolution: "720p", prompt: "dance like this" } }

  beforeEach(() => {
    probe.durations.set(CLIP_10, 10)
  })

  it("a model kept on the default route is priced at its probed clip, as with nothing routed", async () => {
    const plain = await CreditsService.estimateWorkflowCredits([upload10, seedance], [wire])
    loadRoute()
    settings.value = { ...settings.value, video_route_policy: routedMagi() }
    __forgetUploadClipLengths()
    expect(await CreditsService.estimateWorkflowCredits([upload10, seedance], [wire])).toBe(plain)
  })

  it("a routed model with an uploaded clip is priced at the route's quote of the probed clip (8 s + 10 s billed)", async () => {
    loadRoute()
    settings.value = { ...settings.value, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
    // 18 billed seconds at 50 credits' worth a second: 900 base, marked up 10%.
    expect(await CreditsService.estimateWorkflowCredits([upload10, seedance], [wire])).toBe(990)
  })
})
