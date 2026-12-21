import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A model served only by a route with a route policy an admin saved for it
 * (Admin -> Video route, the route's own price): route-priced admission runs
 * before the hold. Such a model never falls back to a default run, so a
 * request that admission declines is refused there, before anything is held,
 * with the route's reason. The same refusal crosses the orchestrator's
 * loopback unchanged. A request the route takes is admitted at the route's
 * quote, as for any routed model.
 */
await vi.hoisted(async () => (await import("../../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
  parentType: null as string | null,
  draftSource: null as Record<string, unknown> | null,
  jobReadFails: false,
  settingsFail: false,
  probeFails: false,
  /** Clips the probe leaves out (a request over the model's cap is probed up to the cap). */
  probeDrops: 0,
  updates: [] as Record<string, unknown>[],
  log: { action: "seedance-2-5:8s:720p", credits_used: 200, job_id: "11111111-1111-4111-8111-111111111111" } as Record<string, unknown>,
  commits: [] as unknown[][],
  factorWrites: [] as unknown[],
  reads: 0,
  ledger: { starts: [], tasks: [], segments: [], addonsBase: undefined, settle: undefined } as Record<string, unknown>,
  settles: [] as unknown[][],
  ownLoss: [] as unknown[][],
  ownLossUnmarked: false,
  patches: [] as unknown[][],
  alerts: vi.fn(async (_alert: { key: string; message: string }) => {}),
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: h.alerts }))
vi.mock("@/lib/video-route-ledger.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/video-route-ledger.js")>()),
  readRouteLedger: async () => h.ledger,
  recordRouteSettle: async (...a: unknown[]) => { h.settles.push(a) },
  holdRouteSettle: async (...a: unknown[]) => { h.settles.push([a[0], "hold", a[1]]); return true },
  // (A test can make the mark fail to land, as a write that matched no row does.)
  markRouteTaskOwnLoss: async (...a: unknown[]) => { h.ownLoss.push(a); return !h.ownLossUnmarked },
  patchRouteSettle: async (...a: unknown[]) => (h.patches.push(a), true),
}))

vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => h.settingsFail }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: async (name: string, args: object) => { h.updates.push({ name, ...args }); return { error: null } },
    from: (table: string) => {
      h.reads++
      let id = ""
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (c: string, v: string) => { if (c === "id") id = v; return chain },
        maybeSingle: async () => {
          if (table === "usage_logs") return { data: h.log, error: null }
          if (table === "jobs" && h.jobReadFails) return { data: null, error: { message: "connection reset" } }
          if (table === "jobs") return { data: id === "parent-1" ? { job_type: h.parentType } : id === "draft-src" ? h.draftSource : h.job, error: null }
          return { data: null, error: null }
        },
        update: (row: Record<string, unknown>) => {
          h.updates.push({ table, ...row })
          if (table === "jobs" && row.input_data && h.job) h.job = { ...h.job, input_data: row.input_data }
          return { eq: async () => ({ error: null }) }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/lib/ref-video-probe.js", () => ({
  probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) =>
    a.referenceVideoUrls.slice(0, a.referenceVideoUrls.length - h.probeDrops).map(() => (h.probeFails ? Number.NaN : 14.2)),
}))
const commitOutcome = vi.hoisted(() => ({
  next: null as null | { charged: number; collectedOverHold: number; shortfall: number },
  take(charged: number) {
    const o = this.next ?? { charged, collectedOverHold: 0, shortfall: 0 }
    this.next = null
    return o
  },
}))
vi.mock("../credits.js", async (orig) => ({
  ...(await orig<typeof import("../credits.js")>()),
  CreditsService: { commitCredits: async (...a: unknown[]) => (h.commits.push(a), commitOutcome.take(a[1] as number)) },
}))
vi.mock("@/lib/video-route-policy-store.js", () => ({
  updateVideoRoutePriceFactor: async (key: string, change: (c: unknown) => unknown) => {
    const next = change(undefined)
    if (next) h.factorWrites.push({ key, next })
    return next
  },
}))

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { ROUTE_REFUSAL_MESSAGES, routeRefusalBody, routeRefusalFromBody, isRouteCannotTakeRequestError } = await import("../../../lib/video-route-refusal.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { defaultVideoRoutePolicy } = await import("../../../lib/video-route-policy.js")
const { CREDIT_BASE_USD } = await import("@nodaro/shared/models")
const { ROUTE_ONLY_FIXTURE_VIDEO, ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID } = await import("../../../__tests__/helpers/route-only-fixture.js")

const JOB = "11111111-1111-4111-8111-111111111111"
const PRICE = ROUTE_ONLY_FIXTURE_VIDEO_PRICE_ID
const quote = vi.fn((_req: unknown) => ({ billedSeconds: 5, usd: CREDIT_BASE_USD * 100 }) as { billedSeconds: number; usd: number } | null)
/** The route service: takes every request, or (declining) none, saying `code`. */
const routeService = (declining: string | null | false) => {
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  setPluginServices({
    alternateRoutes: {
      accepts: () => (declining === false ? { routeId: "r1" } : null),
      ...(declining ? { explain: () => declining } : {}),
      quotePlan: () => null,
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => [{ id: PRICE, usd: 0.2 }],
      quote: (req: unknown) => quote(req),
      servesRouteOnly: (id: string) => id === ROUTE_ONLY_FIXTURE_VIDEO,
    },
  } as never)
}

beforeEach(() => {
  h.settings = { cost_markup_percent: 0, service_margin_percent: {}, video_route_policy: { ...defaultVideoRoutePolicy(), models: { [ROUTE_ONLY_FIXTURE_VIDEO]: { route: "alternate" } } } }
  h.job = { job_type: "image-to-video", parent_job_id: null, input_data: { provider: ROUTE_ONLY_FIXTURE_VIDEO, prompt: "a cat", duration: 5, resolution: "720p" } }
  h.updates = []
  h.commits = []
  h.reads = 0
  quote.mockClear()
})

describe("a model served only by a route, on a route policy an admin saved", () => {
  it("a request route-priced admission declines is refused there, before any hold, with the route's reason", async () => {
    routeService("resolution-not-offered")
    const err = await admitRoutedVideo({ jobId: JOB, priceId: PRICE }).then(() => null, (e: unknown) => e)
    expect(isRouteCannotTakeRequestError(err)).toBe(true)
    expect(err).toMatchObject({ reason: "size_or_length", status: 422, message: ROUTE_REFUSAL_MESSAGES.size_or_length })
    expect(quote).not.toHaveBeenCalled()
    expect(h.commits).toEqual([])
  })

  it("a decline that gives no reason is refused too: it never falls back to a default run", async () => {
    routeService(null)
    await expect(admitRoutedVideo({ jobId: JOB, priceId: PRICE })).rejects.toMatchObject({ reason: "other", status: 422 })
  })

  it("the refusal crosses the orchestrator's loopback with its reason", async () => {
    routeService("resolution-not-offered")
    const err = await admitRoutedVideo({ jobId: JOB, priceId: PRICE }).then(() => null, (e: unknown) => e)
    if (!isRouteCannotTakeRequestError(err)) throw new Error("expected a refusal")
    const again = routeRefusalFromBody(PRICE, routeRefusalBody(err))
    expect(again).toMatchObject({ reason: err.reason, status: err.status, message: err.message })
  })

  it("a request the route takes is admitted at the route's quote", async () => {
    routeService(false)
    const admitted = await admitRoutedVideo({ jobId: JOB, priceId: PRICE })
    expect(admitted?.holdCredits).toBeGreaterThan(0)
    expect(quote).toHaveBeenCalled()
  })
})
