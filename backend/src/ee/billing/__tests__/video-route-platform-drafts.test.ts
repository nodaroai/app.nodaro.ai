// @test-units-by-name it names only Seedance price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A Seedance 2.5 draft, and its 1080p full render, at the PLATFORM's price
 * (decided 2026-12-08): the route service may take a draft as it takes any run
 * held at the platform's price, but only a service that binds the draft's full
 * render to the supplier that made it (`platformRouteDrafts`). That render is
 * held as a default finalize, at its HD row, and then taken by the route at that
 * price, or refused (failed and refunded once): the default provider cannot
 * render the route's draft. A draft the default provider made, and a draft the
 * route made at the route's own price, finalize exactly as before.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  jobs: {} as Record<string, Record<string, unknown>>,
  updates: [] as Array<{ id: string; patch: Record<string, unknown> }>,
}))
const funnels = vi.hoisted(() => ({
  markJobFailedDetailed: vi.fn(async (_jobId: string, _input: Record<string, unknown>) => "flipped" as "flipped" | "missed" | "error"),
  refundJobHoldsConfirmed: vi.fn(async (_jobId: string) => true),
}))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: funnels.markJobFailedDetailed }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: funnels.refundJobHoldsConfirmed }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
// Job rows by id: a read or a write matches only through the filters it was given (a JSON path `a->b` read through the row).
vi.mock("@/lib/supabase.js", () => {
  const at = (row: Record<string, unknown>, path: string): unknown =>
    path.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], row)
  return {
    supabase: {
      from: (table: string) => {
        let id = ""
        let patch: Record<string, unknown> | null = null
        const conds: Array<(r: Record<string, unknown>) => boolean> = []
        const matched = () => {
          const r = table === "jobs" ? h.jobs[id] ?? null : null
          return r && conds.every((f) => f(r)) ? r : null
        }
        const write = () => {
          const r = matched()
          if (!r) return { data: [], error: null }
          h.updates.push({ id, patch: patch! })
          h.jobs[id] = { ...r, ...patch }
          return { data: [{ id }], error: null }
        }
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: (c: string, v: unknown) => { if (c === "id") id = v as string; else conds.push((r) => at(r, c) === v); return chain },
          in: (c: string, vals: unknown[]) => { conds.push((r) => vals.includes(at(r, c))); return chain },
          is: (c: string, v: unknown) => { conds.push((r) => (at(r, c) ?? null) === v); return chain },
          maybeSingle: async () => ({ data: matched(), error: null }),
          update: (row: Record<string, unknown>) => { patch = row; return chain },
          then: (resolve: (v: unknown) => void) => resolve(patch ? write() : { data: matched() ? [matched()] : [], error: null }),
        }
        return chain
      },
    },
  }
})
vi.mock("@/lib/ref-video-probe.js", () => ({ probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => 6) }))

const { admitPlatformRoute, platformRouteMayAsk } = await import("../video-route-platform.js")
const { admitRoutedVideo, routedFinalizeCredits } = await import("../video-route-admission.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { VIDEO_ROUTE_STAMP_KEY, videoRouteStamp, videoRouteStampOf } = await import("../../../lib/video-route-decision.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { ALTERNATE_ROUTE_KEY } = await import("../../../lib/alternate-route-request.js")
type Ask = import("../../../lib/private-plugins/types.js").PluginPlatformRouteAsk
type Answer = import("../../../lib/private-plugins/types.js").PluginPlatformRouteAnswer

const DRAFT_JOB = "11111111-1111-4111-8111-111111111111"
const FINAL_JOB = "33333333-3333-4333-8333-333333333333"
const DRAFT_PRICE = "seedance-2-5:5s:480p"
const HD_PRICE = "seedance-2-5-hd:5s"
const DRAFT_ROUTE = "rt:seedance-2-5:draft:480p:n"
const FINAL_ROUTE = "rt:seedance-2-5:finalize:1080p:n"

const platformRoute = vi.fn((_ask: Ask) => ({ routeId: DRAFT_ROUTE }) as Answer | null)
const accepts = vi.fn((_req: unknown) => ({ routeId: FINAL_ROUTE }) as { routeId: string } | null)

function withService(over: Record<string, unknown> = {}) {
  setPluginServices({
    alternateRoutes: {
      accepts: (req) => accepts(req),
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: HD_PRICE, usd: 2.5 }],
      quote: () => ({ billedSeconds: 5, usd: 2.4 }),
      platformRoute: (ask) => platformRoute(ask),
      platformRouteDrafts: true,
      ...over,
    },
  })
}

/** A finished draft the route made, at `priceMode` (its signed decision on the row), with its route record. */
function routeDraft(priceMode: "platform" | "route") {
  const stamp = videoRouteStamp(DRAFT_JOB, { route: "alternate", routeId: DRAFT_ROUTE, service: "text-to-video" }, {
    model: "seedance-2-5", priceId: DRAFT_PRICE, requestKey: "k", quotedUsd: 0.44, quotedSec: 5, factor: 1, factorKey: "f",
    ...(priceMode === "platform" ? { priceMode: "platform" as const } : {}),
  })
  return {
    status: "completed", provider_task_id: "alt:draft-ref-1", job_type: "text-to-video", parent_job_id: null,
    input_data: { provider: "seedance-2-5", draft: true, duration: 5, [VIDEO_ROUTE_STAMP_KEY]: stamp, [ALTERNATE_ROUTE_KEY]: { state: "running", at: 1, routeId: DRAFT_ROUTE, taskRef: "draft-ref-1" } },
  }
}

/** The finalize job of the draft above (or of a default draft: a task id without the route's prefix). */
function finalizeJob(taskId = "alt:draft-ref-1") {
  return {
    status: "pending", provider_task_id: null, job_type: "video-upscale", parent_job_id: null,
    input_data: { provider: "seedance-2-5-hd", taskId, sourceJobId: DRAFT_JOB, draftOutputSec: 5, draftRefVideoDurationsSec: [] },
  }
}

beforeEach(() => {
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: defaultVideoRoutePolicy() }
  h.jobs = {}
  h.updates = []
  funnels.markJobFailedDetailed.mockClear()
  funnels.markJobFailedDetailed.mockResolvedValue("flipped")
  funnels.refundJobHoldsConfirmed.mockClear()
  platformRoute.mockReset()
  platformRoute.mockImplementation(() => ({ routeId: DRAFT_ROUTE }))
  accepts.mockClear()
  _resetPluginServicesForTests()
  withService()
})

describe("a draft at the platform's price", () => {
  beforeEach(() => {
    h.jobs[DRAFT_JOB] = { status: "pending", provider_task_id: null, job_type: "text-to-video", parent_job_id: null, input_data: { provider: "seedance-2-5", prompt: "a cat", duration: 5, resolution: "480p", draft: true } }
  })

  it("is asked of a service that binds its full render, as a draft, at its own held price, and stored at the platform's price", async () => {
    const stamp = await admitPlatformRoute({ jobId: DRAFT_JOB, priceId: DRAFT_PRICE, heldCredits: 264 })
    expect(platformRoute).toHaveBeenCalledTimes(1)
    const ask = platformRoute.mock.calls[0]![0]
    expect(ask.request).toMatchObject({ model: "seedance-2-5", draft: true, resolution: "480p", kind: "generate" })
    expect(ask.platformBase.credits).toBe(240)
    expect(ask.chargedCredits).toBe(264)
    expect(stamp).toMatchObject({ priceMode: "platform", routeId: DRAFT_ROUTE, priceId: DRAFT_PRICE })
  })

  it("is never asked of an older service (no `platformRouteDrafts`): the draft stays on the default provider, as before", async () => {
    withService({ platformRouteDrafts: undefined })
    expect(await admitPlatformRoute({ jobId: DRAFT_JOB, priceId: DRAFT_PRICE, heldCredits: 264 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })
})

describe("the full render of a draft the route made at the platform's price", () => {
  beforeEach(() => {
    h.jobs[DRAFT_JOB] = routeDraft("platform")
    h.jobs[FINAL_JOB] = finalizeJob()
  })

  it("is held as a default finalize at its HD row: admission prices nothing, and the quote is the HD row's", async () => {
    expect(await admitRoutedVideo({ jobId: FINAL_JOB, priceId: HD_PRICE })).toBeNull()
    expect(await routedFinalizeCredits({ draftTaskId: "alt:draft-ref-1", sourceJobId: DRAFT_JOB, outputSec: 5, refVideoDurationsSec: [], creditId: HD_PRICE })).toBeNull()
    expect(h.updates).toEqual([])
  })

  it("is asked of the route at that hold, naming the draft's route, and stored at the platform's price on the route", async () => {
    expect(platformRouteMayAsk(HD_PRICE)).toBe(true)
    platformRoute.mockImplementation(() => ({ routeId: FINAL_ROUTE }))
    const stamp = await admitPlatformRoute({ jobId: FINAL_JOB, priceId: HD_PRICE, heldCredits: 2178 })
    expect(platformRoute).toHaveBeenCalledTimes(1)
    const ask = platformRoute.mock.calls[0]![0]
    expect(ask.request).toMatchObject({ kind: "draft-finalize", draftRouteTaskRef: "draft-ref-1", draftRouteId: DRAFT_ROUTE, resolution: "1080p", outputSec: 5, jobType: "video-upscale" })
    expect(ask.platformBase.credits).toBe(1980)
    expect(stamp).toMatchObject({ priceMode: "platform", routeId: FINAL_ROUTE, priceId: HD_PRICE, draftRouteTaskRef: "draft-ref-1", outputSec: 5 })
    expect(videoRouteStampOf(h.jobs[FINAL_JOB]!.input_data, FINAL_JOB)?.priceMode).toBe("platform")
    expect(funnels.refundJobHoldsConfirmed).not.toHaveBeenCalled()
  })

  it("is refused — failed and refunded once — when the route does not take it: never the default provider", async () => {
    for (const answer of [{ refuse: true } as Answer, null, { default: true, watch: { key: "w" } } as Answer]) {
      h.jobs[FINAL_JOB] = finalizeJob()
      funnels.markJobFailedDetailed.mockClear()
      funnels.refundJobHoldsConfirmed.mockClear()
      platformRoute.mockReturnValueOnce(answer)
      const refused = await admitPlatformRoute({ jobId: FINAL_JOB, priceId: HD_PRICE, heldCredits: 2178 })
      expect(refused, JSON.stringify(answer)).toMatchObject({ reason: "unavailable" })
      expect(funnels.markJobFailedDetailed).toHaveBeenCalledTimes(1)
      expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledTimes(1)
      expect(h.jobs[FINAL_JOB]!.input_data).not.toHaveProperty(VIDEO_ROUTE_STAMP_KEY)
    }
  })

  it("at 4K (decided 2026-12-19), where the route finishes its drafts at 1080p only: refused as a choice not offered before the hold, never held at the default 4K row", async () => {
    accepts.mockImplementation((req) => ((req as { resolution?: string }).resolution === "1080p" ? { routeId: FINAL_ROUTE } : null))
    const refusal = expect.objectContaining({ name: "RouteCannotTakeRequestError", reason: "choice_not_offered", choice: { setting: "resolution", value: "4k" } })
    await expect(admitRoutedVideo({ jobId: FINAL_JOB, priceId: "seedance-2-5-hd:5s:4k" })).rejects.toEqual(refusal)
    await expect(routedFinalizeCredits({ draftTaskId: "alt:draft-ref-1", sourceJobId: DRAFT_JOB, outputSec: 5, refVideoDurationsSec: [], creditId: "seedance-2-5-hd:5s:4k" })).rejects.toEqual(refusal)
    expect(h.updates).toEqual([])
    // Its 1080p finish is as before.
    expect(await admitRoutedVideo({ jobId: FINAL_JOB, priceId: HD_PRICE })).toBeNull()
  })

  it("follows its draft whatever the policy says now (a model routed at the route's price)", async () => {
    h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
    platformRoute.mockImplementation(() => ({ routeId: FINAL_ROUTE }))
    expect(await admitPlatformRoute({ jobId: FINAL_JOB, priceId: HD_PRICE, heldCredits: 2178 })).toMatchObject({ priceMode: "platform", routeId: FINAL_ROUTE })
  })
})

describe("every other full render is as before", () => {
  it("a draft the default provider made: never asked, nothing written", async () => {
    h.jobs[FINAL_JOB] = finalizeJob("kie-task-1")
    expect(await admitPlatformRoute({ jobId: FINAL_JOB, priceId: HD_PRICE, heldCredits: 2178 })).toBeNull()
    expect(await admitRoutedVideo({ jobId: FINAL_JOB, priceId: HD_PRICE })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("a draft the route made at the route's own price: priced on the route by admission, never asked here", async () => {
    h.jobs[DRAFT_JOB] = routeDraft("route")
    h.jobs[FINAL_JOB] = finalizeJob()
    expect(await admitPlatformRoute({ jobId: FINAL_JOB, priceId: HD_PRICE, heldCredits: 2178 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    const routed = await admitRoutedVideo({ jobId: FINAL_JOB, priceId: HD_PRICE })
    expect(routed?.stamp).toMatchObject({ routeId: FINAL_ROUTE, draftRouteTaskRef: "draft-ref-1" })
    expect(routed?.stamp.priceMode).toBeUndefined()
  })

  it("an older service (no `platformRouteDrafts`): a full render is never asked at the platform's price", () => {
    withService({ platformRouteDrafts: undefined })
    expect(platformRouteMayAsk(HD_PRICE)).toBe(false)
    expect(platformRouteMayAsk(DRAFT_PRICE)).toBe(true)
  })
})
