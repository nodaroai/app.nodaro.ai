// @test-units-by-name it names only Extend Video price ids and providers, never a node unit
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The price shown beforehand for a whole Extend Video run follows the price
 * the run is held at (decided 2026-12-25), on the default provider and where
 * a model's price follows the alternate route:
 *
 *  - an id that names the seconds the run sends and adds
 *    (`<provider>:<resolution>:sent-<S>s:added-<A>s`,
 *    `seedanceExtendRunCreditId`) answers exactly what the run is held at;
 *  - an id that names only the run's units (`<rate>:<N>u`) answers the same
 *    figure on the default provider, and on the route the rate's listed row ×
 *    the units: a ceiling on the hold, never below it by more than the
 *    route's rounding step;
 *  - a rate the route does not price answers as it does with nothing routed.
 *
 * The hold is the run-pricing path's own: the default provider's
 * `sentChargedExtendBaseCredits` marked up at the rate, and the route's
 * admission (`admitRoutedVideo`) of an Extend Video job with that source.
 * Every rate is read from the registries, so a new one is covered, and the
 * totality checks fail a rate that could skip either id.
 */
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  job: null as Record<string, unknown> | null,
  sourceSec: 10,
}))
vi.mock("../video-route-alerts.js", () => ({ recordVideoRouteAlert: vi.fn(async () => {}) }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings, invalidateSettingsCache: () => {}, settingsReadFailed: () => false }))
vi.mock("@/lib/config.js", async (orig) => ({ ...(await orig<typeof import("@/lib/config.js")>()), hasCredits: () => true }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined, updateVideoRoutePriceFactor: async () => null }))
// The job row admission reads; every other table reads empty (the static prices).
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
// The source's measured length, as admission probes it.
vi.mock("@/lib/ref-video-probe.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/ref-video-probe.js")>()),
  probeRefVideoDurations: async (a: { referenceVideoUrls: readonly unknown[] }) => a.referenceVideoUrls.map(() => h.sourceSec),
}))

const { admitRoutedVideo } = await import("../video-route-admission.js")
const { CreditsService, STATIC_CREDIT_COSTS, chargedCredits, chargedPriceTableFrom, getChargedPriceTable, isRoutedListingId, routedWholeRunOf } = await import("../credits.js")
const { applyServiceMarkup } = await import("../service-margin.js")
const { EXTEND_VIDEO_ROUTE_SERVICE, ROUTE_PRICE_ROUND_TO, routeUsdToBaseCredits, routedFactorKey, routedPriceIdOf } = await import("../video-route-listing.js")
const { isRouteCannotTakeRequestError } = await import("../../../lib/video-route-refusal.js")
const { getPluginServices, setPluginServices, _resetPluginServicesForTests } = await import("../../../lib/private-plugins/services-registry.js")
const { _resetAlternateRoutePricesForTests } = await import("../../../lib/alternate-route-prices.js")
const { _resetRouteChoicesForTests } = await import("../../../lib/route-choices.js")
const { hasNoDefaultProvider } = await import("../../../lib/route-only-models.js")
const { PRICE_FACTOR_MAX_AUTO, PRICE_FACTOR_MAX_AUTO_STEP, defaultVideoRoutePolicy, priceFactorKey } = await import("../../../lib/video-route-policy.js")
const { EXTEND_RUN_RATE_IDS, UNIT_QUOTE_RATE_IDS, parseRateQuoteCreditId, pricedExtendRunQuote } = await import("../../../lib/unit-quote-rates.js")
const { sentChargedExtendBaseCredits, seedanceExtendStampedBaseCredits } = await import("../../../lib/seedance-extend-credits.js")
const {
  SEEDANCE_EXTEND_MIN_SOURCE_SEC,
  SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER,
  SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS,
  creditsToUsd,
  parseExtendRunQuoteCreditId,
  seedanceExtendRunCreditId,
  seedanceExtendSourceCreditId,
  seedanceExtendUnits,
  seedanceExtendSentSec,
  seedanceExtendRateSeconds,
} = await import("@nodaro/shared/credits")
const { MODEL_CATALOG } = await import("@nodaro/shared/model-catalog")
type Provider = (typeof SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS)[number]
type AltRequest = import("../../../lib/private-plugins/types.js").PluginAlternateRouteRequest

const JOB = "44444444-4444-4444-8444-444444444444"
const SOURCE = "https://cdn.example/source.mp4"
const MARKUP = { cost_markup_percent: 10, service_margin_percent: {} }

/** Every sent-priced extend rate: its provider, resolution and row. */
const RATES = SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS.flatMap((provider) =>
  Object.entries(SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER[provider]).map(([resolution, rateId]) => ({ provider, resolution, rateId })),
)
/** The rates a route can price, and the models they belong to. */
const ROUTED_RATES = RATES.filter((r) => routedPriceIdOf(r.rateId) !== undefined)
const ROUTED_MODELS = [...new Set(ROUTED_RATES.map((r) => routedPriceIdOf(r.rateId)!.model))]

const addedOf = (provider: Provider): number[] => {
  const offered = MODEL_CATALOG[provider]?.durations ?? []
  return [...new Set([Math.min(...offered), Math.max(...offered)])]
}
/** Sources: the shortest the provider takes, one read as measured, one a little past a whole second, one longer than the window. */
const sourcesOf = (provider: Provider): number[] => [SEEDANCE_EXTEND_MIN_SOURCE_SEC[provider], 4.3, 8.04, 23.7]
const RUNS = RATES.flatMap((rate) => sourcesOf(rate.provider).flatMap((sourceSec) => addedOf(rate.provider).map((addedSec) => ({ ...rate, sourceSec, addedSec }))))

/**
 * A stand-in route whose bill is NOT its listed row × the platform's units: it
 * bills each clip sent rounded up to a whole second, and never under five
 * seconds. Its listed row of a rate is the most it bills per unit over the
 * runs it takes, so no run is held above the row × its units.
 */
const STAND_IN_PER_SECOND: Readonly<Record<string, number>> = { "480p": 23.3, "720p": 51.7, "1080p": 77.7, "4k": 151.9 }
function standInUsd(req: Pick<AltRequest, "durationSec" | "resolution" | "referenceVideoDurationsSec">): number {
  const clips = (req.referenceVideoDurationsSec ?? []).reduce((sum, sec) => sum + Math.ceil(sec), 0)
  const billed = Math.max(5, (req.durationSec ?? 0) + clips)
  return creditsToUsd(STAND_IN_PER_SECOND[req.resolution ?? "720p"] ?? 51.7) * billed
}
function standInRowUsd(rate: { provider: Provider; resolution: string }): number {
  let most = 0
  const offered = MODEL_CATALOG[rate.provider]?.durations ?? []
  for (const addedSec of offered) {
    for (let tail = SEEDANCE_EXTEND_MIN_SOURCE_SEC[rate.provider]; tail <= 10; tail = Math.round((tail + 0.05) * 100) / 100) {
      const units = seedanceExtendUnits(seedanceExtendSentSec(tail), addedSec, rate.provider, rate.resolution)
      most = Math.max(most, standInUsd({ durationSec: addedSec, resolution: rate.resolution, referenceVideoDurationsSec: [tail] }) / units)
    }
  }
  return most
}
/** Every request the stand-in route was asked to quote. */
const asked: AltRequest[] = []
function loadRoute(): void {
  setPluginServices({
    alternateRoutes: {
      accepts: () => ({ routeId: "r1" }),
      capable: (model: string) => ROUTED_MODELS.includes(model),
      start: async () => ({ taskRef: "t" }),
      poll: async () => ({ state: "running" }),
      prices: () => ROUTED_RATES.map((rate) => ({ id: rate.rateId, usd: standInRowUsd(rate) })),
      quote: (req: AltRequest) => {
        asked.push(req)
        const usd = standInUsd(req)
        return { billedSeconds: usd, usd }
      },
      routeChoices: () => null,
    } as never,
  })
}
const routedSettings = () => ({
  ...MARKUP,
  video_route_policy: { ...defaultVideoRoutePolicy(), models: Object.fromEntries(ROUTED_MODELS.map((model) => [model, { route: "alternate" }])) },
})

/** What a run on the default provider is held at: its base by the hold's own rule, marked up at its rate. */
async function defaultHold(run: (typeof RUNS)[number]): Promise<number> {
  const base = await sentChargedExtendBaseCredits({ provider: run.provider, duration: run.addedSec, resolution: run.resolution, sourcePictureSec: run.sourceSec })
  return applyServiceMarkup(base, MARKUP as never, run.rateId)
}
/** What the run's admission holds it at: the route's hold, else (kept on the default provider) the default hold. */
async function admittedHold(run: (typeof RUNS)[number], extra: Record<string, unknown> = {}): Promise<{ credits: number; routed: boolean; factor?: number; factorKey?: string }> {
  h.sourceSec = run.sourceSec
  h.job = { job_type: EXTEND_VIDEO_ROUTE_SERVICE, parent_job_id: null, input_data: { provider: run.provider, prompt: "the scene goes on", videoUrl: SOURCE, duration: run.addedSec, resolution: run.resolution, ...extra } }
  const held = await admitRoutedVideo({ jobId: JOB, priceId: run.rateId })
  return held ? { credits: held.holdCredits, routed: true, factor: held.stamp.factor, factorKey: held.stamp.factorKey } : { credits: await defaultHold(run), routed: false }
}
const ROUTED_RUNS = RUNS.filter((run) => routedPriceIdOf(run.rateId) !== undefined)
/** The step a routed price is rounded up to, marked up as a price of `rateId` is. */
const stepOf = (rateId: string) => applyServiceMarkup(ROUTE_PRICE_ROUND_TO, MARKUP as never, rateId)
/** The key an extend run of `rateId` is held under. */
const holdKeyOf = (rateId: string) => routedFactorKey(routedPriceIdOf(rateId)!)
const exactId = (run: (typeof RUNS)[number]) => seedanceExtendRunCreditId(run.sourceSec, run.addedSec, run.resolution, run.provider)!
const unitsId = (run: (typeof RUNS)[number]) => seedanceExtendSourceCreditId(run.sourceSec, run.addedSec, run.resolution, run.provider)!
const named = (run: (typeof RUNS)[number]) => `${run.rateId}, a ${run.sourceSec} s source, ${run.addedSec} s added`

beforeEach(() => {
  h.job = null
  asked.length = 0
  _resetPluginServicesForTests()
  _resetAlternateRoutePricesForTests()
  _resetRouteChoicesForTests()
})

describe("totality: no extend rate can skip the whole-run ids", () => {
  it("every sent-priced extend rate takes a units id and an id that names its seconds", () => {
    expect(RATES.length).toBeGreaterThan(0)
    expect(new Set(RATES.map((r) => r.rateId))).toEqual(EXTEND_RUN_RATE_IDS)
    for (const rate of RATES) {
      expect(UNIT_QUOTE_RATE_IDS.has(rate.rateId), rate.rateId).toBe(true)
      expect(Object.hasOwn(STATIC_CREDIT_COSTS, rate.rateId), rate.rateId).toBe(true)
    }
  })

  it("every rate a units id may name that a route can price is an extend rate with an id that names its seconds", () => {
    const routedUnitRates = [...UNIT_QUOTE_RATE_IDS].filter((id) => routedPriceIdOf(id) !== undefined)
    expect(routedUnitRates.sort()).toEqual(ROUTED_RATES.map((r) => r.rateId).sort())
    for (const id of routedUnitRates) expect(routedPriceIdOf(id)!.kind, id).toBe("extend")
  })

  it("every per-seconds price row of a routed extend head is one of those rates", () => {
    const rows = Object.keys(STATIC_CREDIT_COSTS).filter((id) => /:per-\d+s$/.test(id) && routedPriceIdOf(id)?.kind === "extend")
    expect(rows.length).toBeGreaterThan(0)
    for (const id of rows) expect(EXTEND_RUN_RATE_IDS.has(id), id).toBe(true)
  })

  it("an id that names a run's seconds reads back as that run, at its rate and its units", () => {
    for (const run of RUNS) {
      const id = exactId(run)
      expect(parseExtendRunQuoteCreditId(id), id).toEqual({ provider: run.provider, resolution: run.resolution, sentSec: Math.min(10, run.sourceSec), addedSec: run.addedSec })
      const priced = pricedExtendRunQuote(id)
      expect(priced, id).toMatchObject({ rateId: run.rateId, provider: run.provider, resolution: run.resolution })
      // The same rate and units the units id of that source names.
      expect(parseRateQuoteCreditId(id), id).toEqual(parseRateQuoteCreditId(unitsId(run)))
      expect(priced!.units * seedanceExtendRateSeconds(run.provider), id).toBeGreaterThan(0)
    }
  })

  it("an id no run can have is not priced: another resolution, a length the provider does not add, a source it refuses, more than the window", () => {
    for (const rate of RATES) {
      const added = addedOf(rate.provider)[0]!
      const min = SEEDANCE_EXTEND_MIN_SOURCE_SEC[rate.provider]
      expect(pricedExtendRunQuote(`${rate.provider}:999p:sent-8s:added-${added}s`)).toBeUndefined()
      expect(pricedExtendRunQuote(`${rate.provider}:${rate.resolution}:sent-8s:added-999s`)).toBeUndefined()
      expect(pricedExtendRunQuote(`${rate.provider}:${rate.resolution}:sent-${min - 0.1}s:added-${added}s`)).toBeUndefined()
      expect(pricedExtendRunQuote(`${rate.provider}:${rate.resolution}:sent-10.5s:added-${added}s`)).toBeUndefined()
    }
    expect(pricedExtendRunQuote("no-such-extend:720p:sent-8s:added-8s")).toBeUndefined()
    expect(seedanceExtendRunCreditId(0.5, 8, "720p")).toBeUndefined()
  })
})

describe("nothing routed: both ids answer the default hold", () => {
  let table: Awaited<ReturnType<typeof getChargedPriceTable>>
  beforeAll(async () => {
    h.settings = { ...MARKUP }
    table = await getChargedPriceTable()
  })

  it.each(RUNS.map((run) => [named(run), run] as const))("%s", async (_name, run) => {
    h.settings = { ...MARKUP }
    const hold = await defaultHold(run)
    expect(chargedCredits(table, exactId(run))).toBe(hold)
    expect(chargedCredits(table, unitsId(run))).toBe(hold)
    // The single lookup prices both by the same rows.
    expect(await CreditsService.getModelCreditCost(exactId(run))).toBe(hold)
    expect(await CreditsService.getModelCreditCost(unitsId(run))).toBe(hold)
    expect(table.routes?.(exactId(run)) ?? false).toBe(false)
    expect(table.routes?.(unitsId(run)) ?? false).toBe(false)
  })
})

describe("the price follows the route: the seconds id answers the hold, the units id a ceiling on it", () => {
  let table: Awaited<ReturnType<typeof getChargedPriceTable>>
  let plain: Awaited<ReturnType<typeof getChargedPriceTable>>
  beforeAll(async () => {
    h.settings = { ...MARKUP }
    plain = await getChargedPriceTable()
    h.settings = routedSettings()
    loadRoute()
    table = await getChargedPriceTable()
  })
  beforeEach(() => {
    h.settings = routedSettings()
    loadRoute()
  })

  it("some rate is priced by the route, and some sent-priced rate is not", () => {
    expect(ROUTED_RATES.length).toBeGreaterThan(0)
    expect(ROUTED_RATES.length).toBeLessThan(RATES.length)
  })

  it.each(RUNS.map((run) => [named(run), run] as const))("%s", async (_name, run) => {
    const hold = await admittedHold(run)
    expect(hold.routed).toBe(routedPriceIdOf(run.rateId) !== undefined)
    // The id that names the run's seconds: what the run is held at.
    expect(chargedCredits(table, exactId(run))).toBe(hold.credits)
    const units = chargedCredits(table, unitsId(run))!
    if (!hold.routed) {
      // A rate the route does not price: both ids, and their rate's row, answer as with nothing routed.
      expect(units).toBe(hold.credits)
      for (const id of [exactId(run), unitsId(run), run.rateId]) {
        expect(chargedCredits(table, id), id).toBe(chargedCredits(plain, id))
        expect(table.routes?.(id), id).toBe(false)
        expect(isRoutedListingId(id), id).toBe(false)
      }
      return
    }
    // The units id: the rate's listed row × the units, rounded up once, marked up once.
    const whole = routedWholeRunOf(unitsId(run))!
    expect(table.base(unitsId(run))).toBe(Math.ceil(table.base(run.rateId)! * whole.units - 1e-9))
    // A ceiling: never below the hold by more than the route's rounding step.
    expect(units).toBeGreaterThanOrEqual(hold.credits - applyServiceMarkup(ROUTE_PRICE_ROUND_TO, MARKUP as never, run.rateId))
    for (const id of [exactId(run), unitsId(run)]) {
      expect(table.routes?.(id), id).toBe(true)
      expect(isRoutedListingId(id), id).toBe(true)
    }
  })

  it("the units id of a run the route bills below its row is above the hold, and the seconds id is not", async () => {
    const run = RUNS.find((r) => r.rateId === ROUTED_RATES[0]!.rateId && r.sourceSec === 4.3)!
    const hold = await admittedHold(run)
    expect(chargedCredits(table, exactId(run))).toBe(hold.credits)
    expect(chargedCredits(table, unitsId(run))!).toBeGreaterThan(hold.credits)
  })

  it("a route that lists no row for a rate and does not fall back refuses both ids, as it refuses the rate's own", async () => {
    setPluginServices({
      alternateRoutes: { accepts: () => ({ routeId: "r1" }), capable: () => true, start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" }), prices: () => [], routeChoices: () => null } as never,
    })
    _resetAlternateRoutePricesForTests()
    const unlisted = await getChargedPriceTable()
    const run = RUNS.find((r) => r.rateId === ROUTED_RATES[0]!.rateId)!
    for (const id of [run.rateId, unitsId(run), exactId(run)]) {
      expect(unlisted.refuses?.(id), id).toBe(unlisted.refuses?.(run.rateId))
    }
  })
})

describe("a correction factor: every price of an extend rate reads the key its runs are held under", () => {
  const factorsOf = (factor: number, keyOf: (rateId: string) => string = holdKeyOf) =>
    Object.fromEntries(ROUTED_RATES.map((rate) => [keyOf(rate.rateId), { factor, updatedAt: "2026-12-25T00:00:00.000Z", by: "auto" }]))

  it("an extend's hold is keyed as a run with a reference video, never as one without", () => {
    for (const rate of ROUTED_RATES) {
      const parsed = routedPriceIdOf(rate.rateId)!
      expect(holdKeyOf(rate.rateId)).toBe(priceFactorKey({ model: parsed.model, resolution: parsed.resolution, hasRefVideo: true, kind: "extend" }))
    }
  })

  // One automatic raise, and the most a factor rises to automatically.
  for (const factor of [PRICE_FACTOR_MAX_AUTO_STEP, PRICE_FACTOR_MAX_AUTO]) {
    describe(`a factor of ${factor} on the runs' key`, () => {
      let table: Awaited<ReturnType<typeof getChargedPriceTable>>
      const settings = () => ({ ...routedSettings(), video_route_price_factors: factorsOf(factor) })
      beforeAll(async () => {
        h.settings = settings()
        loadRoute()
        table = await getChargedPriceTable()
      })
      beforeEach(() => {
        h.settings = settings()
        loadRoute()
      })

      it("the rate's own row carries the factor", () => {
        for (const rate of ROUTED_RATES) expect(table.base(rate.rateId), rate.rateId).toBe(routeUsdToBaseCredits(standInRowUsd(rate) * factor))
      })

      it.each(ROUTED_RUNS.map((run) => [named(run), run] as const))("%s", async (_name, run) => {
        const hold = await admittedHold(run)
        // The run is held under the factor, read from the key the listing reads.
        expect(hold).toMatchObject({ routed: true, factor, factorKey: holdKeyOf(run.rateId) })
        expect(chargedCredits(table, exactId(run))).toBe(hold.credits)
        expect(chargedCredits(table, unitsId(run))!).toBeGreaterThanOrEqual(hold.credits - stepOf(run.rateId))
      })
    })
  }

  it("a factor saved under the key of a run with no reference video moves no price of an extend rate", async () => {
    h.settings = routedSettings()
    loadRoute()
    const before = await getChargedPriceTable()
    const noRef = (rateId: string) => {
      const parsed = routedPriceIdOf(rateId)!
      return priceFactorKey({ model: parsed.model, resolution: parsed.resolution, hasRefVideo: false, kind: "extend" })
    }
    h.settings = { ...routedSettings(), video_route_price_factors: factorsOf(PRICE_FACTOR_MAX_AUTO, noRef) }
    const after = await getChargedPriceTable()
    for (const run of ROUTED_RUNS) {
      for (const id of [run.rateId, unitsId(run), exactId(run)]) expect(chargedCredits(after, id), id).toBe(chargedCredits(before, id))
    }
  })
})

describe("whole-run ids of an extend rate are decided under the Extend Video service, as the run is", () => {
  const policyOf = (route: "alternate" | "default", service: "alternate" | "default") => ({
    ...MARKUP,
    video_route_policy: { ...defaultVideoRoutePolicy(), models: Object.fromEntries(ROUTED_MODELS.map((model) => [model, { route, services: { [EXTEND_VIDEO_ROUTE_SERVICE]: service } }])) },
  })

  it("the model routed, the service kept on the default provider: the run is held at the default price, and both ids answer as with nothing routed", async () => {
    h.settings = { ...MARKUP }
    const plain = await getChargedPriceTable()
    h.settings = policyOf("alternate", "default")
    loadRoute()
    const table = await getChargedPriceTable()
    for (const run of ROUTED_RUNS) {
      const hold = await admittedHold(run)
      expect(hold.routed, named(run)).toBe(false)
      for (const id of [unitsId(run), exactId(run)]) {
        expect(chargedCredits(table, id), id).toBe(hold.credits)
        expect(table.base(id), id).toBe(plain.base(id))
        expect(table.routes?.(id), id).toBe(false)
        expect(table.refuses?.(id), id).toBe(false)
      }
    }
    // The rate's own row, the one the units id multiplies, is decided as the run is.
    for (const rate of ROUTED_RATES) {
      expect(table.base(rate.rateId), rate.rateId).toBe(plain.base(rate.rateId))
      expect(chargedCredits(table, rate.rateId), rate.rateId).toBe(chargedCredits(plain, rate.rateId))
      expect(table.routes?.(rate.rateId), rate.rateId).toBe(false)
      expect(table.refuses?.(rate.rateId), rate.rateId).toBe(false)
    }
    expect(asked).toEqual([])
  })

  it("the model on the default provider, the service routed: the run is held by the route, the seconds id answers the hold and the units id its ceiling", async () => {
    h.settings = routedSettings()
    loadRoute()
    const routed = await getChargedPriceTable()
    h.settings = policyOf("default", "alternate")
    const table = await getChargedPriceTable()
    for (const run of ROUTED_RUNS) {
      const hold = await admittedHold(run)
      expect(hold.routed, named(run)).toBe(true)
      expect(chargedCredits(table, exactId(run)), named(run)).toBe(hold.credits)
      expect(chargedCredits(table, unitsId(run)), named(run)).toBe(chargedCredits(routed, unitsId(run)))
    }
    // The rate's own row is the route's, as with the model routed as a whole.
    for (const rate of ROUTED_RATES) {
      expect(table.base(rate.rateId), rate.rateId).toBe(routeUsdToBaseCredits(standInRowUsd(rate)))
      expect(chargedCredits(table, rate.rateId), rate.rateId).toBe(chargedCredits(routed, rate.rateId))
      expect(table.routes?.(rate.rateId), rate.rateId).toBe(true)
    }
  })

  it("the model routed and no route loaded: the run is refused, and so are both ids and the rate's own", async () => {
    h.settings = routedSettings()
    setPluginServices({} as never)
    const table = await getChargedPriceTable()
    for (const run of ROUTED_RUNS.filter((r) => r.sourceSec === 8.04)) {
      h.sourceSec = run.sourceSec
      h.job = { job_type: EXTEND_VIDEO_ROUTE_SERVICE, parent_job_id: null, input_data: { provider: run.provider, prompt: "the scene goes on", videoUrl: SOURCE, duration: run.addedSec, resolution: run.resolution } }
      const refusal = await admitRoutedVideo({ jobId: JOB, priceId: run.rateId }).then(() => undefined, (err: unknown) => err)
      expect(isRouteCannotTakeRequestError(refusal), named(run)).toBe(true)
      for (const id of [run.rateId, unitsId(run), exactId(run)]) {
        expect(chargedCredits(table, id), id).toBeUndefined()
        expect(table.refuses?.(id), id).toBe(true)
      }
    }
  })

  it("a process that reads the route's published rows and cannot ask it: the seconds id answers the units id's ceiling", () => {
    const pricesUsd = Object.fromEntries(ROUTED_RATES.map((rate) => [rate.rateId, standInRowUsd(rate)]))
    const table = chargedPriceTableFrom(new Map(), MARKUP as never, undefined, {
      policy: routedSettings().video_route_policy as never, view: { v2: true, capable: () => true, accepts: () => null }, pricesUsd, factors: {},
    })
    for (const run of ROUTED_RUNS) {
      const whole = routedWholeRunOf(unitsId(run))!
      expect(table.base(unitsId(run)), named(run)).toBe(Math.ceil(table.base(run.rateId)! * whole.units - 1e-9))
      expect(table.base(exactId(run)), named(run)).toBe(table.base(unitsId(run)))
      expect(table.base(`${exactId(run)}:silent`), named(run)).toBe(table.base(unitsId(run)))
    }
  })
})

describe("a run's sound: an id that ends in `:silent` names the run with its sound off", () => {
  const SOUND = [undefined, true, false] as const
  type Sound = (typeof SOUND)[number]
  const soundId = (run: (typeof RUNS)[number], generateAudio: Sound) => seedanceExtendRunCreditId(run.sourceSec, run.addedSec, run.resolution, run.provider, generateAudio)!
  /** The one model whose sound-off runs the stand-in route does not take; it has a default provider to run them on. */
  const DECLINES = ROUTED_MODELS.find((model) => !hasNoDefaultProvider(model))!
  /**
   * The stand-in route, taking no sound-off run of {@link DECLINES} and
   * pricing every other model's run the same with its sound on or off.
   * `fallsBack`: whether a run it declines goes to the default provider.
   */
  function loadSoundRoute(fallsBack: boolean): void {
    loadRoute()
    const route = getPluginServices().alternateRoutes
    setPluginServices({
      alternateRoutes: {
        ...route,
        accepts: (req: AltRequest) => (req.model === DECLINES && req.generateAudio === false ? null : { routeId: "r1" }),
        routeChoices: () => (fallsBack ? { exclusive: false, cannotServe: null } : null),
      } as never,
    })
  }
  /** What the run with that sound setting is held at, as its admission decides it, or that it is refused. */
  async function soundHold(run: (typeof RUNS)[number], generateAudio: Sound): Promise<Awaited<ReturnType<typeof admittedHold>> | "refused"> {
    try {
      return await admittedHold(run, generateAudio === undefined ? {} : { generateAudio })
    } catch (err) {
      if (isRouteCannotTakeRequestError(err)) return "refused"
      throw err
    }
  }
  const declinedRun = (run: (typeof RUNS)[number]) => routedPriceIdOf(run.rateId)?.model === DECLINES

  it("the id's builder writes the marker only for a run with its sound off, and both spellings read back as one rate and units", () => {
    expect(DECLINES).toBeDefined()
    expect(ROUTED_RUNS.some(declinedRun)).toBe(true)
    expect(ROUTED_RUNS.some((run) => !declinedRun(run))).toBe(true)
    for (const run of RUNS) {
      expect(soundId(run, undefined), named(run)).toBe(exactId(run))
      expect(soundId(run, true), named(run)).toBe(exactId(run))
      expect(soundId(run, false), named(run)).toBe(`${exactId(run)}:silent`)
      expect(pricedExtendRunQuote(soundId(run, false)), named(run)).toEqual({ ...pricedExtendRunQuote(exactId(run))!, silent: true })
      expect(Object.hasOwn(pricedExtendRunQuote(exactId(run))!, "silent"), named(run)).toBe(false)
      expect(parseRateQuoteCreditId(soundId(run, false)), named(run)).toEqual(parseRateQuoteCreditId(exactId(run)))
    }
  })

  it("the default provider's hold does not read it: on, off and unset hold one figure", async () => {
    h.settings = { ...MARKUP }
    for (const run of RUNS.filter((r) => r.sourceSec === 8.04)) {
      const holds = await Promise.all(SOUND.map((generateAudio) => seedanceExtendStampedBaseCredits(EXTEND_VIDEO_ROUTE_SERVICE, {
        provider: run.provider, duration: run.addedSec, resolution: run.resolution, sourcePictureSec: run.sourceSec, ...(generateAudio === undefined ? {} : { generateAudio }),
      })))
      expect(holds[0], named(run)).toBeGreaterThan(0)
      expect(new Set(holds).size, named(run)).toBe(1)
    }
  })

  for (const fallsBack of [true, false]) {
    const route = fallsBack ? "a route that hands a run it declines to the default provider" : "a route that does not fall back"

    it(`nothing routed, ${route} loaded: every id answers the default hold`, async () => {
      h.settings = { ...MARKUP }
      loadSoundRoute(fallsBack)
      const table = await getChargedPriceTable()
      for (const run of RUNS) {
        for (const sound of SOUND) {
          const hold = await soundHold(run, sound)
          expect(hold, named(run)).toMatchObject({ routed: false, credits: await defaultHold(run) })
          expect(chargedCredits(table, soundId(run, sound)), soundId(run, sound)).toBe((hold as { credits: number }).credits)
          expect(table.routes?.(soundId(run, sound)) ?? false, soundId(run, sound)).toBe(false)
        }
      }
      expect(asked).toEqual([])
    })

    // No factor, one automatic raise, and the most a factor rises to automatically.
    for (const factor of [1, PRICE_FACTOR_MAX_AUTO_STEP, PRICE_FACTOR_MAX_AUTO]) {
      it(`the price follows the route, a factor of ${factor}, ${route}: each id answers the hold of the run with that sound setting`, async () => {
        const factors = Object.fromEntries(ROUTED_RATES.map((rate) => [holdKeyOf(rate.rateId), { factor, updatedAt: "2026-12-25T00:00:00.000Z", by: "auto" }]))
        h.settings = { ...routedSettings(), ...(factor === 1 ? {} : { video_route_price_factors: factors }) }
        loadSoundRoute(fallsBack)
        const table = await getChargedPriceTable()
        const outcomes = new Set<string>()
        for (const run of RUNS) {
          asked.length = 0
          const unset = await soundHold(run, undefined)
          const sentUnset = asked.at(-1)
          for (const sound of SOUND) {
            const id = soundId(run, sound)
            asked.length = 0
            const hold = await soundHold(run, sound)
            const sent = asked.at(-1)
            asked.length = 0
            const shown = chargedCredits(table, id)
            if (hold === "refused") {
              // The run holds nothing: no price is shown for it.
              expect(shown, id).toBeUndefined()
              expect(table.refuses?.(id), id).toBe(true)
              expect(table.routeRefusal?.(id), id).toBe("other")
              outcomes.add(`${declinedRun(run) ? "declined" : "taken"}:${String(sound)}:refused`)
              continue
            }
            expect(shown, id).toBe(hold.credits)
            expect(table.routes?.(id), id).toBe(hold.routed)
            expect(table.refuses?.(id), id).toBe(false)
            if (hold.routed) {
              expect(hold.factor, id).toBe(factor)
              // The lookup asks the route what the run's admission asks it: its sound setting and its exact clip.
              const lookup = asked.at(-1)!
              // (An id with no marker is asked as the run that names no sound setting is.)
              expect(lookup.generateAudio, id).toBe(sound === false ? false : sentUnset!.generateAudio)
              expect(lookup.generateAudio === false, id).toBe(sent!.generateAudio === false)
              expect(lookup.referenceVideoDurationsSec, id).toEqual(sent!.referenceVideoDurationsSec)
              // A model whose sound-off runs the route takes: the same hold with its sound on, off or unset.
              expect(hold.credits, id).toBe((unset as { credits: number }).credits)
            } else {
              expect(hold.credits, id).toBe(await defaultHold(run))
              expect(table.base(id), id).toBe(table.unrouted?.base(id))
            }
            outcomes.add(`${declinedRun(run) ? "declined" : "taken"}:${String(sound)}:${hold.routed ? "route" : routedPriceIdOf(run.rateId) ? "default" : "unrouted"}`)
          }
        }
        // The sound-off run of the model the route declines: on the default provider where the route falls back, refused where it does not.
        expect([...outcomes].filter((o) => o.startsWith("declined:")).sort()).toEqual([`declined:false:${fallsBack ? "default" : "refused"}`, "declined:true:route", "declined:undefined:route"])
        expect([...outcomes].filter((o) => o.startsWith("taken:") && !o.endsWith(":unrouted")).sort()).toEqual(["taken:false:route", "taken:true:route", "taken:undefined:route"])
      })
    }
  }

  for (const serviceRoute of ["alternate", "default"] as const) {
    it(`a choice one model is not offered right now (its extend), the Extend Video service on the ${serviceRoute} route: the id is refused as the run's admission refuses it`, async () => {
      h.settings = {
        ...MARKUP,
        video_route_policy: { ...defaultVideoRoutePolicy(), models: Object.fromEntries(ROUTED_MODELS.map((model) => [model, { route: "alternate", services: { [EXTEND_VIDEO_ROUTE_SERVICE]: serviceRoute } }])) },
      }
      loadRoute()
      setPluginServices({ alternateRoutes: { ...getPluginServices().alternateRoutes, routeChoices: (model: string) => (model === DECLINES ? { exclusive: false, cannotServe: { mode: ["extend"] } } : null) } as never })
      const table = await getChargedPriceTable()
      const outcomes = new Set<string>()
      for (const run of ROUTED_RUNS.filter((r) => r.sourceSec === 8.04)) {
        for (const sound of SOUND) {
          const id = soundId(run, sound)
          const hold = await soundHold(run, sound)
          asked.length = 0
          if (hold === "refused") {
            expect(declinedRun(run), id).toBe(true)
            expect(chargedCredits(table, id), id).toBeUndefined()
            expect(table.refuses?.(id), id).toBe(true)
            // Refused before the route is asked, as admission refuses it before any hold.
            expect(asked, id).toEqual([])
          } else {
            expect(declinedRun(run), id).toBe(false)
            expect(hold, id).toMatchObject({ routed: serviceRoute === "alternate" })
            expect(chargedCredits(table, id), id).toBe(hold.credits)
          }
          outcomes.add(hold === "refused" ? "refused" : "held")
        }
      }
      expect([...outcomes].sort()).toEqual(["held", "refused"])
    })
  }

  it("nothing but `:silent` may follow the seconds added: every other tail is priced nowhere", async () => {
    h.settings = routedSettings()
    loadRoute()
    const routed = await getChargedPriceTable()
    h.settings = { ...MARKUP }
    const plain = await getChargedPriceTable()
    const TAILS = [":silent:silent", ":SILENT", ":Silent", ":silent ", " :silent", ":silent:", ":", ":silen", ":silent\n", ":sound", ":silent:9u", ":9u", ":true", ":false"]
    for (const run of RUNS.filter((r) => r.sourceSec === 8.04)) {
      for (const tail of TAILS) {
        const id = `${exactId(run)}${tail}`
        expect(parseExtendRunQuoteCreditId(id), JSON.stringify(id)).toBeUndefined()
        expect(pricedExtendRunQuote(id), JSON.stringify(id)).toBeUndefined()
        expect(parseRateQuoteCreditId(id), JSON.stringify(id)).toBeUndefined()
        expect(isRoutedListingId(id), JSON.stringify(id)).toBe(false)
        for (const table of [routed, plain]) {
          expect(chargedCredits(table, id), JSON.stringify(id)).toBeUndefined()
          expect(table.routes?.(id) ?? false, JSON.stringify(id)).toBe(false)
          expect(table.refuses?.(id) ?? false, JSON.stringify(id)).toBe(false)
        }
        expect(await CreditsService.getModelCreditCost(id).catch(() => undefined) ?? undefined, JSON.stringify(id)).toBeUndefined()
      }
    }
    expect(asked).toEqual([])
  })
})

describe("the key a hold reads its correction under is the key it read before", () => {
  it("for every routed price id and every request shape, an extend id with no clip included", () => {
    const ids = Object.keys(STATIC_CREDIT_COSTS).filter((id) => routedPriceIdOf(id) !== undefined)
    expect(ids.some((id) => routedPriceIdOf(id)!.kind === "extend")).toBe(true)
    expect(ids.some((id) => routedPriceIdOf(id)!.kind !== "extend")).toBe(true)
    for (const id of ids) {
      const parsed = routedPriceIdOf(id)!
      for (const resolution of [undefined, "480p", "720p", "1080p", "4k"]) {
        for (const hasRefVideo of [true, false]) {
          // What a hold computed before this key had one reader: the request alone decides.
          const before = priceFactorKey({ model: parsed.model, resolution: resolution ?? parsed.resolution, hasRefVideo, kind: parsed.kind })
          expect(routedFactorKey(parsed, { resolution, hasRefVideo }), `${id} ${String(resolution)} ${String(hasRefVideo)}`).toBe(before)
        }
      }
      // A listing has no request: an extend row reads the key of a run with its clip, every other row its id's own.
      expect(routedFactorKey(parsed), id).toBe(priceFactorKey({ model: parsed.model, resolution: parsed.resolution, hasRefVideo: parsed.kind === "extend" || parsed.hasRefVideo, kind: parsed.kind }))
    }
  })
})

describe("a route that throws on a lookup writes one line for the whole lookup, never one per id", () => {
  const ids = ROUTED_RUNS.flatMap((run) => [exactId(run), `${exactId(run)}:silent`])
  const broken = (what: "accepts" | "quote") => {
    loadRoute()
    setPluginServices({ alternateRoutes: { ...getPluginServices().alternateRoutes, [what]: () => { throw new Error("the route is broken") } } as never })
  }

  it.each(["accepts", "quote"] as const)("its `%s` throws for every id", async (what) => {
    expect(ids.length).toBeGreaterThan(50)
    h.settings = routedSettings()
    broken(what)
    const table = await getChargedPriceTable()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      for (const id of ids) {
        expect(chargedCredits(table, id), id).toBeUndefined()
        expect(table.refuses?.(id), id).toBe(true)
      }
      const lines = [...warn.mock.calls, ...error.mock.calls].map((call) => String(call[0])).filter((line) => line.includes("threw"))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(`${what} threw`)
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it("a run's admission still writes its line each time", async () => {
    h.settings = routedSettings()
    broken("quote")
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const run = ROUTED_RUNS.find((r) => r.sourceSec === 8.04)!
      for (let i = 0; i < 2; i++) await admittedHold(run).catch(() => undefined)
      expect(error.mock.calls.filter((call) => String(call[0]).includes("quote threw")).length).toBe(2)
    } finally {
      error.mockRestore()
      warn.mockRestore()
    }
  })
})
