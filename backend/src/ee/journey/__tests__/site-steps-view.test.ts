import { describe, expect, it } from "vitest"
import { buildSiteStepsView, consentByCountryOf, uniqueViewOf, markCoverageOf, MIN_VISITORS_FOR_CONSENT_RATE, SITE_MARKS, siteStepSumsOf, type SiteStepSum } from "../site-steps-view.js"

/** One every-site total of the range, as site_step_sums() gives it. */
const row = (over: Partial<SiteStepSum>): SiteStepSum => ({
  audience: "out",
  mark: "visit",
  service: "",
  reason: "*",
  count: 1,
  ...over,
})

const ROWS: SiteStepSum[] = [
  // 120 signed-out visitor-days over every site, in two countries.
  row({ count: 120 }),
  // Signed in.
  row({ audience: "in", count: 30 }),
  // Sign-in offered: 25 on every site; the reasons come per site, summed apart.
  row({ mark: "signin_shown", count: 25 }),
  row({ mark: "pricing_open", count: 11 }),
  row({ mark: "held_back", count: 8 }),
  row({ mark: "held_back", audience: "in", count: 3 }),
  // The services.
  row({ mark: "service_open", service: "create-image", count: 40 }),
  row({ mark: "service_open", service: "create-video", count: 70 }),
  row({ mark: "service_open", service: "video-remake", count: 15 }),
  row({ mark: "service_open", service: "apps", count: 12 }),
  row({ mark: "service_touch", service: "create-video", count: 50 }),
  row({ mark: "service_touch", service: "create-image", count: 30 }),
  row({ mark: "generate_blocked", service: "create-video", count: 20 }),
  row({ mark: "generate_blocked", service: "create-image", count: 6 }),
  row({ mark: "generate_blocked", service: "video-remake", count: 4 }),
  row({ mark: "resumed_run", audience: "in", service: "create-video", count: 3 }),
  row({ mark: "service_open", service: "trends", count: 0 }),
  // Sign-ups, met at their first signed-in request.
  row({ mark: "signup", audience: "in", reason: "*", count: 14 }),
  row({ mark: "signup", audience: "in", reason: "counted-visitor", count: 9 }),
  row({ mark: "signup", audience: "in", reason: "not-counted", count: 5 }),
  row({ mark: "signup", audience: "in", reason: "after-blocked", service: "create-video", count: 4 }),
]

const REASONS = [
  { reason: "gift", count: 15 },
  { reason: "product-action", count: 9 },
]

const RUNS = [
  { service: "create-video", accounts: 6 },
  { service: "create-image", accounts: 2 },
  { service: "trends", accounts: 1 },
  // Another product's runs: no visitor step names it, so it gets no row.
  { service: "studio", accounts: 40 },
]

const FIRST_DAYS = { visit: "2026-10-01", signin_shown: "2026-10-01", service_open: "2026-11-10", signup: "2026-11-30", pricing_open: null }

type Input = Parameters<typeof buildSiteStepsView>[0]
type Outcomes = NonNullable<Input["sums"]["signInOutcomeReasons"]>
const build = (over: Partial<Omit<Input, "sums">> & { rows?: SiteStepSum[]; reasons?: typeof REASONS; outcomes?: Outcomes } = {}) => {
  const { rows = ROWS, reasons = REASONS, outcomes, ...rest } = over
  return buildSiteStepsView({
    sums: { totals: rows, signInReasons: reasons, signInOutcomeReasons: outcomes },
    runs: RUNS,
    fromDay: "2026-11-01",
    toDay: "2026-11-30",
    firstDays: FIRST_DAYS,
    consentedVisitorDays: 75,
    ...rest,
  })
}

describe("buildSiteStepsView", () => {
  it("reads the totals from the every-site sums", () => {
    const view = build()
    expect(view.unavailable).toBe(false)
    expect(view.visitors).toBe(120)
    expect(view.returning).toEqual({ visitors: 30 })
    expect(view.reachedSignIn).toBe(25)
  })

  it("says how many signed-out visitor-days opened the pricing, and how many the per-network cap held back", () => {
    // Held back: signed out and claimed signed in together, the claimed part apart.
    expect(build()).toMatchObject({ pricingOpened: 11, heldBack: 11, heldBackClaimedSignedIn: 3 })
    expect(build({ rows: [] })).toMatchObject({ pricingOpened: 0, heldBack: 0, heldBackClaimedSignedIn: 0 })
  })

  it("gives the sign-in reasons summed over the sites, biggest first", () => {
    expect(build({ reasons: [{ reason: "product-action", count: 9 }, { reason: "gift", count: 15 }] }).signInReasons).toEqual([
      { reason: "gift", count: 15 },
      { reason: "product-action", count: 9 },
    ])
  })

  it("says what followed a sign-in offer: the tries, the errors and the windows closed with no try", () => {
    const view = build({
      rows: [
        ...ROWS,
        row({ mark: "signin_tried", count: 18 }),
        row({ mark: "signin_error", count: 3 }),
        row({ mark: "signin_closed", count: 5 }),
        // A signed-in page's is not the sign-in window's.
        row({ mark: "signin_tried", audience: "in", count: 40 }),
      ],
      outcomes: [
        { mark: "signin_tried", reason: "password", count: 2 },
        { mark: "signin_tried", reason: "google", count: 17 },
        // One reason on two sites is one line.
        { mark: "signin_error", reason: "wrong-password", count: 1 },
        { mark: "signin_error", reason: "wrong-password", count: 1 },
        { mark: "signin_error", reason: "network", count: 1 },
        { mark: "signin_closed", reason: "product-action", count: 5 },
        { mark: "signin_closed", reason: "*", count: 9 },
        { mark: "visit", reason: "gift", count: 9 },
      ],
    })
    expect(view.signInOutcomes).toEqual({
      tried: 18,
      errors: 3,
      closed: 5,
      triedBy: [{ reason: "google", count: 17 }, { reason: "password", count: 2 }],
      errorsBy: [{ reason: "wrong-password", count: 2 }, { reason: "network", count: 1 }],
      closedBy: [{ reason: "product-action", count: 5 }],
    })
    // Nothing counted, or a database whose read does not answer them yet: zeros, never missing.
    expect(build().signInOutcomes).toEqual({ tried: 0, errors: 0, closed: 0, triedBy: [], errorsBy: [], closedBy: [] })
    expect(build().markCoverage.signin_tried).toEqual({ coverage: "none", countedFrom: null })
  })

  it("counts the sign-ups: every new account, those whose visit was counted, and where they were blocked", () => {
    expect(build().signups).toEqual({ total: 14, countedVisitor: 9, afterBlocked: [{ service: "create-video", count: 4 }] })
  })

  it("orders the services by how many opened them, and gives a row only to a service a visitor step names", () => {
    expect(build().services.map((s) => s.service)).toEqual(["create-video", "create-image", "video-remake", "apps", "trends"])
    // studio ran 40 times, but no visitor step names it.
    expect(build().services.some((s) => s.service === "studio")).toBe(false)
    expect(build({ rows: [] }).services).toEqual([])
  })

  it("gives each service its steps, from the all-sites rows with every reason", () => {
    const video = build().services.find((s) => s.service === "create-video")!
    expect(video).toMatchObject({
      opened: 70,
      touched: 50,
      blocked: 20,
      signedUpAfterBlocked: 4,
      ranAfterSignIn: 3,
      newAccountsRan: 6,
      newAccountsRanMissing: null,
      ranCountedUnder: null,
      ranIncludes: ["video-remake"],
      flagged: false,
    })
  })

  it("flags a service whose visitors were blocked and none signed up after", () => {
    const view = build()
    expect(view.services.find((s) => s.service === "create-image")?.flagged).toBe(true)
    expect(view.services.find((s) => s.service === "create-video")?.flagged).toBe(false)
    expect(view.services.find((s) => s.service === "trends")?.flagged).toBe(false)
  })

  it("counts Remake's runs under Create Video, never twice", () => {
    const remake = build().services.find((s) => s.service === "video-remake")!
    expect(remake.newAccountsRan).toBeNull()
    expect(remake.newAccountsRanMissing).toBe("counted-under")
    expect(remake.ranCountedUnder).toBe("create-video")
  })

  it("has no runs for a service that is not a job origin, and says so", () => {
    const apps = build({ runs: [...RUNS, { service: "apps", accounts: 9 }] }).services.find((s) => s.service === "apps")!
    expect(apps).toMatchObject({ newAccountsRan: null, newAccountsRanMissing: "not-a-run-origin", ranCountedUnder: null })
    const other = build({ rows: [row({ mark: "service_open", service: "other", count: 2 })] }).services[0]!
    expect(other).toMatchObject({ service: "other", newAccountsRan: null, newAccountsRanMissing: "not-a-run-origin" })
    // A job origin with no runs in the range ran it zero times.
    expect(build({ runs: [] }).services.find((s) => s.service === "create-video")?.newAccountsRan).toBe(0)
  })

  it("names the biggest drop of each service between its visitor steps", () => {
    const view = build()
    expect(view.services.find((s) => s.service === "create-video")?.biggestDrop).toEqual({ from: "touched", to: "blocked", lost: 30 })
    expect(view.services.find((s) => s.service === "create-image")?.biggestDrop).toEqual({ from: "touched", to: "blocked", lost: 24 })
    expect(view.services.find((s) => s.service === "trends")?.biggestDrop).toBeNull()
  })

  it("sets consented visitor-days against every visitor-day, signed out and signed in", () => {
    expect(MIN_VISITORS_FOR_CONSENT_RATE).toBe(50)
    // 75 of 120 signed out + 30 signed in.
    expect(build().consentRate).toBeCloseTo(0.5)
    expect(build().consentRateMissing).toBeNull()
    // It can pass 1, and is not capped.
    expect(build({ consentedVisitorDays: 300 }).consentRate).toBeCloseTo(2)
  })

  it("has a consent rate from exactly 50 visitor-days, and says why it has none", () => {
    const at = (n: number) => ROWS.filter((r) => r.mark !== "visit").concat(row({ count: n - 10 }), row({ audience: "in", count: 10 }))
    expect(build({ rows: at(50), consentedVisitorDays: 25 })).toMatchObject({ consentRate: 0.5, consentRateMissing: null })
    expect(build({ rows: at(49) })).toMatchObject({ consentRate: null, consentRateMissing: "too-few" })
    expect(build({ consentedVisitorDays: null })).toMatchObject({ consentRate: null, consentRateMissing: "not-read" })
  })

  it("reads counts that arrive as text, and nothing at all", () => {
    expect(build({ rows: [row({ count: "7" as unknown as number })] }).visitors).toBe(7)
    const empty = buildSiteStepsView({ sums: { totals: [], signInReasons: [] }, runs: null, fromDay: "2026-11-01", toDay: "2026-11-30", firstDays: {}, consentedVisitorDays: 0 })
    expect(empty).toEqual({
      unavailable: false,
      markCoverage: Object.fromEntries(SITE_MARKS.map((m) => [m, { coverage: "none", countedFrom: null }])),
      visitors: 0,
      reachedSignIn: 0,
      pricingOpened: 0,
      heldBack: 0,
      heldBackClaimedSignedIn: 0,
      signInReasons: [],
      signInOutcomes: { tried: 0, errors: 0, closed: 0, triedBy: [], errorsBy: [], closedBy: [] },
      signups: { total: 0, countedVisitor: 0, afterBlocked: [] },
      services: [],
      returning: { visitors: 0 },
      consentRate: null,
      consentRateMissing: "too-few",
      consentFromDay: null,
      unique: null,
      consentByCountry: null,
    })
  })

  it("gives the consent estimate per country, the most visited first, with no rate under 50 visitor-days", () => {
    const view = build({
      consentByCountry: [
        { country: "FR", visitor_days: 49, consented_days: 20 },
        { country: "DE", visitor_days: "200", consented_days: 50 },
        { country: "IT", visitor_days: 0, consented_days: 3 },
        { country: "??", visitor_days: 60, consented_days: 0 },
        { country: "<b>", visitor_days: 900, consented_days: 1 },
        "junk",
      ],
    })
    expect(view.consentByCountry).toEqual([
      { country: "DE", visitorDays: 200, consentedDays: 50, rate: 0.25 },
      { country: "??", visitorDays: 60, consentedDays: 0, rate: 0 },
      { country: "FR", visitorDays: 49, consentedDays: 20, rate: null },
      { country: "IT", visitorDays: 0, consentedDays: 3, rate: null },
    ])
    expect(build({ consentByCountry: null }).consentByCountry).toBeNull()
    expect(build({ consentByCountry: "nope" }).consentByCountry).toEqual([])
    expect(consentByCountryOf([])).toEqual([])
  })

  it("reads site_step_sums()' answer, and anything else as nothing", () => {
    const sums = siteStepSumsOf({
      totals: [{ audience: "out", mark: "visit", service: "", reason: "*", count: "12", first_day: "2026-11-03" }, "junk"],
      signin_reasons: [{ reason: "gift", count: 4 }, { reason: "*", count: 9 }, { reason: "", count: 1 }],
    })
    expect(sums.totals[0]).toEqual({ audience: "out", mark: "visit", service: "", reason: "*", count: 12, firstDay: "2026-11-03" })
    expect(sums.signInReasons).toEqual([{ reason: "gift", count: 4 }])
    expect(sums.signInOutcomeReasons).toEqual([])
    expect(
      siteStepSumsOf({ signin_outcome_reasons: [{ mark: "signin_tried", reason: "google", count: "7" }, { mark: "signin_tried", reason: "*", count: 9 }, "junk"] }).signInOutcomeReasons,
    ).toEqual([{ mark: "signin_tried", reason: "google", count: 7 }])
    for (const junk of [null, [], "x", { totals: "x" }]) expect(siteStepSumsOf(junk)).toEqual({ totals: expect.any(Array), signInReasons: [], signInOutcomeReasons: [] })
  })

  it("leaves out a visit filed with a service, which no sender writes", () => {
    expect(build({ rows: [row({ count: 5 }), row({ service: "create-video", count: 5 })] }).visitors).toBe(5)
  })
})

describe("uniqueViewOf", () => {
  it("reads the weeks then the months, oldest first, and keeps null for a period with no browser counted", () => {
    const view = uniqueViewOf({
      range: { accounts: "12", returning: 5, account_days: 30 },
      accounts_first_day: "2026-12-08",
      periods: [
        { period: "month", start: "2026-12-01", visitors: 40, visitors_first_day: "2026-12-01", accounts: 12, returning: 5 },
        { period: "week", start: "2026-12-14", visitors: null, visitors_first_day: null, accounts: 7, returning: 6 },
        { period: "week", start: "2026-12-07", visitors: "9", visitors_first_day: "2026-12-09", accounts: 8, returning: 3 },
        { period: "year", start: "2026-01-01", visitors: 1, accounts: 1, returning: 1 },
        { period: "week", start: "soon", visitors: 1, accounts: 1, returning: 1 },
      ],
    })
    expect(view).toEqual({
      range: { accounts: 12, returning: 5, accountDays: 30 },
      accountsFrom: "2026-12-08",
      periods: [
        { period: "week", start: "2026-12-07", visitors: 9, visitorsFrom: "2026-12-09", accounts: 8, returning: 3 },
        { period: "week", start: "2026-12-14", visitors: null, visitorsFrom: null, accounts: 7, returning: 6 },
        { period: "month", start: "2026-12-01", visitors: 40, visitorsFrom: null, accounts: 12, returning: 5 },
      ],
    })
  })

  it("is null when it was not read, and empty for an answer with nothing in it", () => {
    expect(uniqueViewOf(null)).toBeNull()
    expect(uniqueViewOf({})).toEqual({ range: { accounts: 0, returning: 0, accountDays: 0 }, accountsFrom: null, periods: [] })
  })
})

describe("markCoverageOf", () => {
  const cov = (firstDays: Parameters<typeof markCoverageOf>[0], rows: SiteStepSum[] = []) => markCoverageOf(firstDays, rows, "2026-11-01", "2026-11-30")

  it("says per mark whether it covers the range, from when, or never", () => {
    const c = build().markCoverage
    expect(c.visit).toEqual({ coverage: "whole", countedFrom: "2026-10-01" })
    expect(c.service_open).toEqual({ coverage: "since", countedFrom: "2026-11-10" })
    expect(c.signup).toEqual({ coverage: "since", countedFrom: "2026-11-30" })
    expect(c.pricing_open).toEqual({ coverage: "none", countedFrom: null })
    // A mark the read does not name is one never counted.
    expect(c.resumed_run.coverage).toBe("none")
  })

  it("a mark counted on the range's first day covers it, one first counted on its last day is since", () => {
    expect(cov({ visit: "2026-11-01" }).visit.coverage).toBe("whole")
    expect(cov({ visit: "2026-11-30" }).visit).toEqual({ coverage: "since", countedFrom: "2026-11-30" })
  })

  it("a mark first counted after the range's end is not counted in it", () => {
    expect(cov({ visit: "2026-12-01" }).visit).toEqual({ coverage: "later", countedFrom: "2026-12-01" })
  })

  it("is unknown when the first days could not be read, never none", () => {
    expect(cov(null).visit).toEqual({ coverage: "unknown", countedFrom: null })
  })

  it("never says not counted for a mark the sums hold: their first day stands in", () => {
    const rows = [row({ firstDay: "2026-11-05", count: 4 }), row({ firstDay: "2026-11-03", reason: "", count: 1 }), row({ firstDay: "2026-11-02", service: "x", count: 0 })]
    expect(cov({ visit: null }, rows).visit).toEqual({ coverage: "since", countedFrom: "2026-11-03" })
    // Unread, the sums of the range prove only a count from its first day.
    expect(cov(null, rows).visit).toEqual({ coverage: "unknown", countedFrom: null })
    expect(cov(null, [row({ firstDay: "2026-11-01", count: 1 })]).visit).toEqual({ coverage: "whole", countedFrom: null })
  })
})
