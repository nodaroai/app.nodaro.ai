// @test-units-by-name it names only Seedance price ids and video job types, never a node unit
import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The route at the platform's price (video-route-platform.ts): asked right
 * after a job is held as a default run, it may send the run to the route
 * while the hold stays exactly as it is.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
  parentType: null as string | null,
  probeFails: false,
  updates: [] as Record<string, unknown>[],
  reads: 0,
  updateFails: false,
  log: null as Record<string, unknown> | null,
  ledger: { tasks: [] } as Record<string, unknown>,
  loopback: { ok: true, status: 200 } as { ok: boolean; status: number; body?: unknown } | "throw",
  loopbackCalls: [] as Array<{ url: string; init: RequestInit }>,
}))
// The failure and refund funnels a refusal goes through.
const funnels = vi.hoisted(() => ({
  markJobFailedDetailed: vi.fn(async (_jobId: string, _input: Record<string, unknown>) => "flipped" as "flipped" | "missed" | "error"),
  refundJobHoldsConfirmed: vi.fn(async (_jobId: string) => true),
}))
vi.mock("@/lib/job-failure.js", () => ({ markJobFailedDetailed: funnels.markJobFailedDetailed }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({ refundJobHoldsConfirmed: funnels.refundJobHoldsConfirmed }))
vi.mock("@/lib/video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/video-route-ledger.js")>()),
  readRouteLedger: async () => h.ledger,
}))
vi.mock("@/services/workflow-engine/loopback-fetch.js", () => ({
  loopbackFetch: async (url: string, init: RequestInit) => {
    h.loopbackCalls.push({ url, init })
    if (h.loopback === "throw") throw new Error("connection refused")
    const body = h.loopback.body ?? { platform: true }
    return { ok: h.loopback.ok, status: h.loopback.status, json: async () => body }
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
// The job row in memory: a read or a write matches only through the filters it was given
// (a JSON path `a->b` is read through the row's nested objects).
vi.mock("@/lib/supabase.js", () => {
  const at = (row: Record<string, unknown>, path: string): unknown =>
    path.split(/->>?/).reduce<unknown>((o, k) => (o as Record<string, unknown> | null | undefined)?.[k], row)
  return {
    supabase: {
      from: (table: string) => {
        h.reads++
        let id = ""
        let patch: Record<string, unknown> | null = null
        const conds: Array<(r: Record<string, unknown>) => boolean> = []
        const rowOf = (): Record<string, unknown> | null =>
          table === "jobs" ? (id === "parent-1" ? { job_type: h.parentType } : h.job) : table === "usage_logs" ? h.log : null
        const matched = () => {
          const r = rowOf()
          return r && conds.every((f) => f(r)) ? r : null
        }
        const write = () => {
          if (h.updateFails) return { data: null, error: { message: "write refused" } }
          const r = matched()
          if (!r) return { data: [], error: null }
          h.updates.push({ table, ...patch })
          if (table === "jobs" && h.job) h.job = { ...h.job, ...patch }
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
vi.mock("@/lib/ref-video-probe.js", () => ({
  probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => (h.probeFails ? Number.NaN : 6)),
}))

const { admitPlatformRoute, admitPlatformRouteAnywhere, baseOfCharged, platformRouteMayAsk, reportPlatformSettled, PLATFORM_ROUTE_UNSERVED_TTL_MS, _resetPlatformRouteServedForTests } = await import("../video-route-platform.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { VIDEO_ROUTE_STAMP_KEY, videoRouteStamp, videoRouteStampOf } = await import("../../../lib/video-route-decision.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { ROUTE_REFUSAL_MESSAGES, isRouteCannotTakeRequestError } = await import("../../../lib/video-route-refusal.js")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")
const { PLATFORM_RUN_WATCH_KEY, payerTagOf, platformRunWatch, platformRunWatchOf } = await import("../../../lib/platform-run-watch.js")
type Ask = import("../../../lib/private-plugins/types.js").PluginPlatformRouteAsk
type Answer = import("../../../lib/private-plugins/types.js").PluginPlatformRouteAnswer

const JOB = "22222222-2222-4222-8222-222222222222"
const PRICE = "seedance-2-5:8s:720p"
const platformRoute = vi.fn((_ask: Ask) => ({ routeId: "rt:seedance-2-5:standard:720p:n" }) as Answer | null)
const quote = vi.fn((_req: unknown) => ({ billedSeconds: 8, usd: 0.8 }) as { billedSeconds: number; usd: number } | null)

function withService(over: Record<string, unknown> = {}) {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: PRICE, usd: 0.8 }],
      quote: (req) => quote(req),
      platformRoute: (ask) => platformRoute(ask),
      ...over,
    },
  })
}

const stored = () => {
  const write = h.updates.find((u) => u.table === "jobs")
  return write ? (write.input_data as Record<string, unknown>) : undefined
}

beforeEach(() => {
  h.settings = { cost_markup_percent: 10, service_margin_percent: {}, video_route_policy: defaultVideoRoutePolicy() }
  h.job = { status: "pending", provider_task_id: null, job_type: "image-to-video", parent_job_id: null, input_data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, resolution: "720p" } }
  h.parentType = null
  h.probeFails = false
  h.updates = []
  h.reads = 0
  h.updateFails = false
  h.loopbackCalls = []
  h.loopback = { ok: true, status: 200 }
  _resetPlatformRouteServedForTests()
  funnels.markJobFailedDetailed.mockClear()
  funnels.markJobFailedDetailed.mockResolvedValue("flipped")
  funnels.refundJobHoldsConfirmed.mockClear()
  funnels.refundJobHoldsConfirmed.mockResolvedValue(true)
  // mockReset, not mockClear: an answer queued with mockReturnValueOnce never leaks into the next test.
  platformRoute.mockReset()
  platformRoute.mockImplementation(() => ({ routeId: "rt:seedance-2-5:standard:720p:n" }))
  quote.mockClear()
  _resetPluginServicesForTests()
  withService()
})

describe("baseOfCharged", () => {
  it("is the largest base whose marked-up price fits in the hold", () => {
    const settings = { cost_markup_percent: 10, service_margin_percent: {} } as never
    expect(baseOfCharged(110, settings, PRICE)).toBe(100)
    // A hold that is not a whole marked-up base never reads as more than it covers.
    expect(baseOfCharged(109, settings, PRICE)).toBeLessThan(100)
    expect(baseOfCharged(0, settings, PRICE)).toBe(0)
    expect(baseOfCharged(539, { cost_markup_percent: 0, service_margin_percent: {} } as never, PRICE)).toBe(539)
  })
})

describe("admitPlatformRoute", () => {
  it("reads nothing with no route service, or one that has no platform choice", async () => {
    _resetPluginServicesForTests()
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    withService({ platformRoute: undefined })
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.reads).toBe(0)
  })

  it("reads nothing for a price id no route can price, or a hold of nothing", async () => {
    expect(await admitPlatformRoute({ jobId: JOB, priceId: "flux-pro", heldCredits: 110 })).toBeNull()
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 0 })).toBeNull()
    expect(h.reads).toBe(0)
    expect(platformRoute).not.toHaveBeenCalled()
  })

  it("asks with the request as admission knows it and the hold's base, and stores a signed platform decision", async () => {
    const stamp = await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(platformRoute).toHaveBeenCalledTimes(1)
    const ask = platformRoute.mock.calls[0]![0]
    expect(ask.platformBase).toEqual({ credits: 100, usd: 100 * CREDIT_BASE_USD })
    expect(ask.chargedCredits).toBe(110)
    expect(ask.request).toMatchObject({ jobId: JOB, model: "seedance-2-5", service: "image-to-video", kind: "generate", resolution: "720p" })
    expect(stamp).toMatchObject({ priceMode: "platform", routeId: "rt:seedance-2-5:standard:720p:n", service: "image-to-video", priceId: PRICE, quotedUsd: 0.8, quotedSec: 8, factor: 1 })
    const input = stored()!
    // The decision on the job verifies for it, priced at the platform's price.
    expect(videoRouteStampOf(input, JOB)?.priceMode).toBe("platform")
    expect(input.__videoRouteOutcome).toMatchObject({ route: "alternate", priceMode: "platform", model: "seedance-2-5", baseCredits: 100 })
    // The job's own inputs are kept.
    expect(input.prompt).toBe("a cat")
  })

  it("keeps a watched run on the default provider: only a signed record is written, and a replay asks nothing", async () => {
    platformRoute.mockReturnValueOnce({ default: true, watch: { key: "w-1" } })
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    const input = stored()!
    expect(input[VIDEO_ROUTE_STAMP_KEY]).toBeUndefined()
    expect(input.__videoRouteOutcome).toBeUndefined()
    expect(platformRunWatchOf(input, JOB)).toMatchObject({ kind: "video", model: "seedance-2-5", key: "w-1", service: "image-to-video", baseCredits: 100 })
    expect(input.prompt).toBe("a cat")
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
    // A replayed reservation of the same job keeps it as it is.
    h.job = { ...h.job!, input_data: input }
    platformRoute.mockClear()
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
  })

  it("names the payer of a watched run only by its opaque tag", async () => {
    h.job = { ...h.job!, user_id: "user-123" }
    platformRoute.mockReturnValueOnce({ default: true, watch: { key: "w-1" } })
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    const input = stored()!
    expect(platformRunWatchOf(input, JOB)?.payer).toBe(payerTagOf("user-123"))
    expect(JSON.stringify(input[PLATFORM_RUN_WATCH_KEY])).not.toContain("user-123")
  })

  it.each([
    ["an empty key", { default: true, watch: { key: "" } }],
    ["no watch", { default: true }],
    ["a key too long", { default: true, watch: { key: "x".repeat(201) } }],
  ])("reads %s as a null answer: nothing written", async (_name, answer) => {
    platformRoute.mockReturnValueOnce(answer as never)
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.updates).toEqual([])
    expect(stored()?.[PLATFORM_RUN_WATCH_KEY]).toBeUndefined()
  })

  it("takes the run's add-ons off the base it asks with", async () => {
    await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 121, addonCredits: 11 })
    expect(platformRoute.mock.calls[0]![0].platformBase.credits).toBe(100)
    expect(platformRoute.mock.calls[0]![0].chargedCredits).toBe(110)
  })

  it("names a child job's service by its parent", async () => {
    h.job = { ...h.job!, parent_job_id: "parent-1" }
    h.parentType = "cast-swap"
    await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(platformRoute.mock.calls[0]![0].request.service).toBe("cast-swap")
  })

  it("never asks for a model the saved policy prices on the route for that service", async () => {
    h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "alternate" } } } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
    // A model the policy routes for ANOTHER service only is still asked for this one.
    h.settings = { ...h.settings, video_route_policy: { ...defaultVideoRoutePolicy(), models: { "seedance-2-5": { route: "default", services: { "cast-swap": "alternate" } } } } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).not.toBeNull()
  })

  it("leaves the run on the default provider when the route says no, throws, or answers nothing usable", async () => {
    platformRoute.mockReturnValueOnce(null)
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    platformRoute.mockImplementationOnce(() => { throw new Error("boom") })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    warn.mockRestore()
    platformRoute.mockReturnValueOnce({ routeId: "" })
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.updates).toEqual([])
  })

  it("never asks for a request with a setting the host never sends to a route, or a clip it could not read", async () => {
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), seed: 7 } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    h.job = { ...h.job!, input_data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, resolution: "720p", referenceVideoUrls: ["https://cdn.example/clip.mp4"] } }
    h.probeFails = true
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
  })

  it("never takes a draft at the platform's price (its finalize is priced by where the draft ran)", async () => {
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), draft: true } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("a replayed reservation keeps the platform decision already on the job, never asking again", async () => {
    const first = videoRouteStamp(JOB, { route: "alternate", routeId: "rt:x", service: "image-to-video" }, { model: "seedance-2-5", priceId: PRICE, requestKey: "rk", quotedUsd: 0.8, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform" })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), [VIDEO_ROUTE_STAMP_KEY]: first } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ routeId: "rt:x" })
    expect(platformRoute).not.toHaveBeenCalled()
    // A decision priced on the route is admission's own: not this step's.
    const routePriced = videoRouteStamp(JOB, { route: "alternate", routeId: "rt:y", service: "image-to-video" }, { model: "seedance-2-5", priceId: PRICE, requestKey: "rk", quotedUsd: 0.8, quotedSec: 8, factor: 1, factorKey: "k" })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), [VIDEO_ROUTE_STAMP_KEY]: routePriced } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(h.updates).toEqual([])
  })

  it("never decides for another environment's job, or a job type no route lane runs", async () => {
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), [VIDEO_ROUTE_STAMP_KEY]: { env: "another-environment" } } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    h.job = { job_type: "generate-image", parent_job_id: null, input_data: { provider: "seedance-2-5" } }
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(platformRoute).not.toHaveBeenCalled()
  })

  it("the standalone orchestrator asks the API while it serves a platform route, and any failure leaves the run on the default provider", async () => {
    _resetPluginServicesForTests()
    h.loopback = { ok: true, status: 200, body: { platform: true, served: true } }
    await admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110, addonCredits: 11 })
    expect(h.loopbackCalls).toHaveLength(1)
    expect(h.loopbackCalls[0]!.url).toMatch(/\/v1\/video-route\/internal\/admit-platform$/)
    expect(JSON.parse(String(h.loopbackCalls[0]!.init.body))).toEqual({ jobId: JOB, priceId: PRICE, heldCredits: 110, addonCredits: 11 })
    // Not a routable run, or nothing held: not asked.
    await admitPlatformRouteAnywhere({ jobId: JOB, priceId: "flux-pro", heldCredits: 110 })
    await admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 0 })
    expect(h.loopbackCalls).toHaveLength(1)
    h.loopback = "throw"
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).resolves.toBeNull()
    warn.mockRestore()
  })

  describe("the orchestrator stops asking where no platform route is served", () => {
    const ask = () => admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    const later = (ms: number) => {
      const t = Date.now() + ms
      return vi.spyOn(Date, "now").mockReturnValue(t)
    }
    beforeEach(() => { _resetPluginServicesForTests() })

    it("an API that serves none is not asked again for a while; then it is asked again", async () => {
      h.loopback = { ok: true, status: 200, body: { platform: false, served: false } }
      await ask()
      await ask()
      expect(h.loopbackCalls).toHaveLength(1)
      const clock = later(PLATFORM_ROUTE_UNSERVED_TTL_MS + 1)
      await ask()
      clock.mockRestore()
      expect(h.loopbackCalls).toHaveLength(2)
    })

    it("an API that serves one is asked for every node", async () => {
      h.loopback = { ok: true, status: 200, body: { platform: false, served: true } }
      await ask()
      await ask()
      expect(h.loopbackCalls).toHaveLength(2)
    })

    it("a non-OK answer that is no refusal, or a call that failed, starts the same pause", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      h.loopback = { ok: false, status: 500, body: { error: { code: "internal_error" } } }
      await ask()
      await ask()
      expect(h.loopbackCalls).toHaveLength(1)
      _resetPlatformRouteServedForTests()
      h.loopback = "throw"
      await ask()
      await ask()
      expect(h.loopbackCalls).toHaveLength(2)
      warn.mockRestore()
    })

    it("a refusal is an answer of a served route: no pause", async () => {
      h.loopback = { ok: false, status: 503, body: { error: { code: "route_cannot_take_request", reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable } } }
      expect(isRouteCannotTakeRequestError(await ask())).toBe(true)
      expect(isRouteCannotTakeRequestError(await ask())).toBe(true)
      expect(h.loopbackCalls).toHaveLength(2)
    })
  })

  describe("the decision is stored only on a job that has not started, merged into its inputs as they are then", () => {
    it("merges only the decision and its outcome into the inputs as they are when it is written", async () => {
      platformRoute.mockImplementationOnce(() => {
        // Another writer changes the job's inputs while the route is asked.
        h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), addedMeanwhile: 1 } }
        return { routeId: "rt:x" }
      })
      expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ routeId: "rt:x" })
      const input = stored()!
      expect(input.addedMeanwhile).toBe(1)
      expect(videoRouteStampOf(input, JOB)?.routeId).toBe("rt:x")
    })

    it("a job a worker took meanwhile, or one that holds a task, gets no decision: the default provider", async () => {
      for (const started of [{ status: "processing" }, { provider_task_id: "kie-task-1" }]) {
        h.updates = []
        h.job = { ...h.job!, status: "pending", provider_task_id: null, input_data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, resolution: "720p" } }
        platformRoute.mockImplementationOnce(() => {
          h.job = { ...h.job!, ...started }
          return { routeId: "rt:x" }
        })
        expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
        expect(h.updates).toEqual([])
      }
    })

    it("a decision made meanwhile by another admission of the same job is never written over", async () => {
      const other = videoRouteStamp(JOB, { route: "alternate", routeId: "rt:other", service: "image-to-video" }, { model: "seedance-2-5", priceId: PRICE, requestKey: "rk", quotedUsd: 0.8, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform" })
      platformRoute.mockImplementationOnce(() => {
        h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), [VIDEO_ROUTE_STAMP_KEY]: other } }
        return { routeId: "rt:x" }
      })
      expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
      expect(h.updates).toEqual([])
    })

    it("past its deadline nothing is decided: no route, no refusal, nothing written", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110, deadlineAt: Date.now() - 1 })).toBeNull()
      expect(platformRoute).not.toHaveBeenCalled()
      let clock: { mockRestore: () => void } | undefined
      platformRoute.mockImplementationOnce(() => {
        // The route answers after the caller stopped waiting.
        const late = Date.now() + 60_000
        clock = vi.spyOn(Date, "now").mockReturnValue(late)
        return { refuse: true }
      })
      expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110, deadlineAt: Date.now() + 5_000 })).toBeNull()
      clock?.mockRestore()
      warn.mockRestore()
      expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
      expect(h.updates).toEqual([])
    })
  })

  it("a decision that could not be stored leaves the run on the default provider", async () => {
    h.updateFails = true
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    err.mockRestore()
  })

  it("asks with the price id the job was held under", async () => {
    await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(platformRoute.mock.calls[0]![0].priceId).toBe(PRICE)
  })
})

describe("a route that does not want the model (platformRouteWanted)", () => {
  it("is asked with the model before anything is read; false reads nothing and asks nothing", async () => {
    const wanted = vi.fn((_model: string) => false)
    withService({ platformRouteWanted: wanted })
    expect(platformRouteMayAsk(PRICE)).toBe(false)
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(wanted).toHaveBeenCalledWith("seedance-2-5")
    expect(h.reads).toBe(0)
    expect(platformRoute).not.toHaveBeenCalled()
  })

  it("a throw reads as false; true, or no such member, asks as before", async () => {
    withService({ platformRouteWanted: () => { throw new Error("boom") } })
    expect(platformRouteMayAsk(PRICE)).toBe(false)
    withService({ platformRouteWanted: () => true })
    expect(platformRouteMayAsk(PRICE)).toBe(true)
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).not.toBeNull()
    withService()
    expect(platformRouteMayAsk(PRICE)).toBe(true)
  })

  it("is never asked for an id no route can price", () => {
    const wanted = vi.fn(() => true)
    withService({ platformRouteWanted: wanted })
    expect(platformRouteMayAsk("flux-pro")).toBe(false)
    expect(wanted).not.toHaveBeenCalled()
  })
})

describe("a route that takes the run but may wait for room (waitMinutes)", () => {
  it("stores the wait with the signed decision, in whole seconds", async () => {
    platformRoute.mockReturnValueOnce({ routeId: "rt:x", waitMinutes: 10 })
    const stamp = await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(stamp).toMatchObject({ routeId: "rt:x", priceMode: "platform", waitSec: 600 })
    expect(videoRouteStampOf(stored(), JOB)?.waitSec).toBe(600)
  })

  it("never waits past the bound, and a wait that is not a positive number is no wait", async () => {
    platformRoute.mockReturnValueOnce({ routeId: "rt:x", waitMinutes: 600 })
    expect((await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }) as { waitSec?: number }).waitSec).toBe(30 * 60)
    // A fresh job (the first now carries its decision).
    h.updates = []
    h.job = { ...h.job!, input_data: { provider: "seedance-2-5", prompt: "a cat", duration: 8, resolution: "720p" } }
    platformRoute.mockReturnValueOnce({ routeId: "rt:x", waitMinutes: -3 })
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).not.toHaveProperty("waitSec")
  })
})

describe("a route that refuses the request ({ refuse: true })", () => {
  it("fails the job with the try-later sentence, releases its hold, and answers that refusal", async () => {
    platformRoute.mockReturnValueOnce({ refuse: true })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const answer = await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    warn.mockRestore()
    expect(isRouteCannotTakeRequestError(answer)).toBe(true)
    expect(answer).toMatchObject({ code: "route_cannot_take_request", reason: "unavailable", status: 503, priceId: PRICE, message: ROUTE_REFUSAL_MESSAGES.unavailable })
    // Failed only from a status no worker has taken yet: a compare-and-set, like the decision's own write.
    expect(funnels.markJobFailedDetailed).toHaveBeenCalledWith(JOB, expect.objectContaining({ error_message: ROUTE_REFUSAL_MESSAGES.unavailable, from: ["pending", "queued"], extra: { idempotency_key: null } }))
    expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(JOB)
    // No decision is stored; the refusal is counted for the admin.
    const input = stored()!
    expect(input[VIDEO_ROUTE_STAMP_KEY]).toBeUndefined()
    expect(input.__videoRouteOutcome).toMatchObject({ route: "refused", priceMode: "platform", model: "seedance-2-5", service: "image-to-video" })
  })

  it("a job that started or ended meanwhile is not refused: no money moves, and it is no refusal (its own path settles it)", async () => {
    platformRoute.mockReturnValueOnce({ refuse: true })
    funnels.markJobFailedDetailed.mockResolvedValueOnce("missed")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    warn.mockRestore()
    expect(funnels.refundJobHoldsConfirmed).not.toHaveBeenCalled()
  })

  it("a failure write that did not answer still releases the hold: the job is never queued", async () => {
    platformRoute.mockReturnValueOnce({ refuse: true })
    funnels.markJobFailedDetailed.mockResolvedValueOnce("error")
    const quiet = [vi.spyOn(console, "warn").mockImplementation(() => {}), vi.spyOn(console, "error").mockImplementation(() => {})]
    expect(isRouteCannotTakeRequestError(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }))).toBe(true)
    quiet.forEach((s) => s.mockRestore())
    expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(JOB)
  })

  it("anything but exactly `refuse: true` is no refusal (the default provider)", async () => {
    platformRoute.mockReturnValueOnce({ refuse: "yes" } as unknown as Answer)
    expect(await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it("a replayed reservation of a job that already carries a decision is never refused", async () => {
    const first = videoRouteStamp(JOB, { route: "alternate", routeId: "rt:x", service: "image-to-video" }, { model: "seedance-2-5", priceId: PRICE, requestKey: "rk", quotedUsd: 0.8, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform" })
    h.job = { ...h.job!, input_data: { ...(h.job!.input_data as object), [VIDEO_ROUTE_STAMP_KEY]: first } }
    platformRoute.mockReturnValueOnce({ refuse: true })
    expect((await admitPlatformRoute({ jobId: JOB, priceId: PRICE, heldCredits: 110 }) as { routeId?: string })?.routeId).toBe("rt:x")
    expect(funnels.markJobFailedDetailed).not.toHaveBeenCalled()
  })

  it("from any process: the refusal comes back to the caller, in-process or across the API's door", async () => {
    platformRoute.mockReturnValueOnce({ refuse: true })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toMatchObject({ reason: "unavailable", priceId: PRICE })
    _resetPluginServicesForTests()
    h.loopback = { ok: false, status: 503, body: { error: { code: "route_cannot_take_request", reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable, identifier: PRICE } } }
    const across = await admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110 })
    expect(isRouteCannotTakeRequestError(across)).toBe(true)
    expect(across).toMatchObject({ reason: "unavailable", message: ROUTE_REFUSAL_MESSAGES.unavailable })
    // Any other answer is no refusal: the run is queued as always.
    h.loopback = { ok: true, status: 200, body: { platform: true } }
    expect(await admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    h.loopback = { ok: false, status: 500, body: { error: { code: "internal_error" } } }
    expect(await admitPlatformRouteAnywhere({ jobId: JOB, priceId: PRICE, heldCredits: 110 })).toBeNull()
    warn.mockRestore()
  })
})

describe("reportPlatformSettled", () => {
  const platformStamp = () => videoRouteStamp(JOB, { route: "alternate", routeId: "rt:x", service: "image-to-video" }, { model: "seedance-2-5", priceId: PRICE, requestKey: "rk", quotedUsd: 0.8, quotedSec: 8, factor: 1, factorKey: "k", priceMode: "platform" })
  const settled = vi.fn(async (_report: unknown) => {})
  beforeEach(() => {
    settled.mockClear()
    withService({ platformSettled: settled })
    h.log = { status: "committed", credits_charged: 110, credits_used: 110 }
    // An earlier send the route ended with no result is never the one reported.
    h.ledger = { tasks: [{ send: 1, ref: "t0", billedUsd: null, outcome: "failed" }, { send: 2, ref: "t", billedUsd: 0.75, outcome: "done" }] }
  })

  it("tells the route what the person was charged and what it billed, once the charge is committed", async () => {
    h.job = { [VIDEO_ROUTE_STAMP_KEY]: platformStamp(), outcome: { baseCredits: 100 } }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(settled).toHaveBeenCalledWith({ jobId: JOB, model: "seedance-2-5", service: "image-to-video", routeId: "rt:x", chargedCredits: 110, baseCredits: 100, billedUsd: 0.75, deliveredBy: "route" })
  })

  it("says the default provider delivered a route-decided job the route never delivered", async () => {
    h.job = { [VIDEO_ROUTE_STAMP_KEY]: platformStamp(), outcome: { baseCredits: 100 } }
    h.ledger = { tasks: [{ send: 1, ref: "t0", billedUsd: null, outcome: "failed" }] }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(settled.mock.calls[0]![0]).toMatchObject({ routeId: "rt:x", billedUsd: null, deliveredBy: "default" })
    expect(settled.mock.calls[0]![0]).not.toHaveProperty("watchKey")
  })

  it("reports a watched run the default provider delivered, with its key, in the environment that admitted it", async () => {
    const watch = platformRunWatch(JOB, { kind: "video", model: "seedance-2-5", key: "w-1", service: "image-to-video", baseCredits: 100 })
    h.job = { watch }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(settled).toHaveBeenCalledWith({ jobId: JOB, model: "seedance-2-5", service: "image-to-video", routeId: "", chargedCredits: 110, baseCredits: 100, billedUsd: null, deliveredBy: "default", watchKey: "w-1" })
    // Another environment's watched run, an image's, a copy onto another job, or a charge not committed: nothing.
    settled.mockClear()
    const envBefore = process.env.RUNTIME_ENV
    process.env.RUNTIME_ENV = "elsewhere"
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    if (envBefore === undefined) delete process.env.RUNTIME_ENV
    else process.env.RUNTIME_ENV = envBefore
    h.job = { watch: platformRunWatch(JOB, { kind: "image", model: "m", key: "w-1", baseCredits: 1 }) }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    h.job = { watch: platformRunWatch("another-job", { kind: "video", model: "m", key: "w-1", baseCredits: 1 }) }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    h.job = { watch }
    h.log = { status: "reserved", credits_used: 110 }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(settled).not.toHaveBeenCalled()
  })

  it("says nothing for a job not run at the platform's price, a charge not committed, or a route that does not listen", async () => {
    h.job = { [VIDEO_ROUTE_STAMP_KEY]: videoRouteStamp(JOB, { route: "alternate", routeId: "rt:x", service: "image-to-video" }, { model: "seedance-2-5", priceId: PRICE, requestKey: "rk", quotedUsd: 0.8, quotedSec: 8, factor: 1, factorKey: "k" }) }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    h.job = {}
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    h.job = { [VIDEO_ROUTE_STAMP_KEY]: platformStamp() }
    h.log = { status: "reserved", credits_used: 110 }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(settled).not.toHaveBeenCalled()
    withService({ platformSettled: undefined })
    h.reads = 0
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(h.reads).toBe(0)
  })

  it("never holds the commit up when the route service does not answer", async () => {
    vi.useFakeTimers()
    try {
      h.job = { [VIDEO_ROUTE_STAMP_KEY]: platformStamp(), outcome: { baseCredits: 100 } }
      settled.mockImplementationOnce(() => new Promise<void>(() => {}))
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const done = reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(done).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it("reports a bill not yet known as null, and never throws when the route does", async () => {
    h.job = { [VIDEO_ROUTE_STAMP_KEY]: platformStamp(), outcome: { baseCredits: 100 } }
    h.ledger = { tasks: [] }
    await reportPlatformSettled({ jobId: JOB, usageLogId: "log" })
    expect(settled.mock.calls[0]![0]).toMatchObject({ billedUsd: null })
    settled.mockRejectedValueOnce(new Error("down"))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(reportPlatformSettled({ jobId: JOB, usageLogId: "log" })).resolves.toBeUndefined()
    warn.mockRestore()
  })
})

describe("Kling Preview on a fixed-price route", () => {
  const provider = "kling-4-5-preview"
  const priceId = provider + ":5s:480p"
  beforeEach(() => {
    withService({ platformRouteDrafts: true, platformRouteWanted: (m: string) => m === provider })
    h.job = { ...h.job, job_type: "text-to-video", input_data: { provider, prompt: "A wave", aspectRatio: "16:9", duration: 5, resolution: "480p", draft: true } }
  })
  it("keeps the platform price and the selected supplier on a draft", async () => {
    const routeId = "rt:kling-4-5-preview:draft:480p:n"
    platformRoute.mockReturnValueOnce({ routeId })
    const admitted = await admitPlatformRoute({ jobId: JOB, priceId, heldCredits: 165 })
    expect(platformRoute).toHaveBeenCalledWith(expect.objectContaining({
      request: expect.objectContaining({ model: provider, draft: true, durationSec: 5 }),
      chargedCredits: 165,
    }))
    expect(admitted).toMatchObject({ routeId, priceMode: "platform" })
  })
  it("releases the hold if a draft cannot be served", async () => {
    platformRoute.mockReturnValueOnce(null)
    expect(isRouteCannotTakeRequestError(await admitPlatformRoute({ jobId: JOB, priceId, heldCredits: 165 }))).toBe(true)
    expect(funnels.refundJobHoldsConfirmed).toHaveBeenCalledWith(JOB)
  })
})
