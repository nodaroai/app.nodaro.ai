import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/** GET /v1/admin/journey/site-steps: every visitor's steps, counted without knowing who. */
vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./admin-funnel-fakes.js")).fakeSupabase }))
vi.mock("@/ee/middleware/require-admin.js", async () => ({ requireAdmin: (await import("./admin-funnel-fakes.js")).fakeRequireAdmin }))
vi.mock("@/ee/analytics/facts/refresh.js", async () => ({ readInternalAccounts: (await import("./admin-funnel-fakes.js")).fakeReadInternalAccounts }))

import { adminFunnelRoutes, consentDaysOf, dayRangeOf } from "../admin-funnel.js"
import { __clearFunnelCache } from "../../journey/funnel-reads.js"
import { admin, apply, internal, resetFakes, state } from "./admin-funnel-fakes.js"

const fake = { state, apply }

describe("admin funnel routes", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    resetFakes()
    __clearFunnelCache()
    app = Fastify()
    await app.register(adminFunnelRoutes)
    await app.ready()
  })
  afterEach(async () => {
    await app.close()
  })

  describe("GET /v1/admin/journey/site-steps", () => {
    const URL = "/v1/admin/journey/site-steps?from=2026-11-01&to=2026-11-30"
    const row = (over: Record<string, unknown>) => ({
      day: "2026-11-20", env: "production", site: "*", audience: "out", mark: "visit", service: "", reason: "*", country: "IL", device: "desktop", count: 1, ...over,
    })
    const ROWS = [
      row({ count: 70 }),
      row({ country: "US", count: 30 }),
      row({ day: "2026-11-21", count: 20 }),
      // Outside the range, staging's and a site's own rows: never in the totals.
      row({ day: "2026-10-31", count: 500 }),
      row({ env: "staging", count: 900 }),
      row({ site: "nodaro.ai", reason: "", count: 80 }),
      row({ mark: "signin_shown", count: 12 }),
      row({ mark: "pricing_open", count: 9 }),
      row({ mark: "held_back", count: 2 }),
      row({ mark: "signin_shown", site: "nodaro.ai", reason: "gift", count: 8 }),
      row({ mark: "signin_shown", site: "tools.nodaro.ai", reason: "product-action", count: 5 }),
      row({ mark: "signin_shown", env: "staging", site: "nodaro.ai", reason: "gift", count: 40 }),
      row({ mark: "signin_tried", count: 7 }),
      row({ mark: "signin_tried", site: "nodaro.ai", reason: "google", count: 6 }),
      row({ mark: "signin_tried", site: "tools.nodaro.ai", reason: "google", count: 1 }),
      row({ mark: "signin_error", count: 2 }),
      row({ mark: "signin_error", site: "nodaro.ai", reason: "network", count: 2 }),
      row({ mark: "signin_closed", count: 4 }),
      row({ mark: "signin_closed", site: "nodaro.ai", reason: "gift", count: 4 }),
      row({ mark: "signin_closed", env: "staging", site: "nodaro.ai", reason: "gift", count: 90 }),
      row({ mark: "service_open", service: "create-video", count: 33 }),
      row({ mark: "generate_blocked", service: "create-video", count: 7 }),
      row({ mark: "signup", audience: "in", count: 6 }),
      row({ mark: "signup", audience: "in", reason: "counted-visitor", count: 4 }),
      row({ mark: "signup", audience: "in", reason: "after-blocked", service: "create-video", count: 2 }),
    ]
    type Row = ReturnType<typeof row>
    /** site_step_sums() over the rows, as migration 892 does it in SQL (the behaviour proof holds the SQL to this). */
    const sumsOf = (rows: readonly Row[], args: Record<string, unknown>) => {
      const inRange = rows.filter((r) => r.env === args.p_env && r.day >= String(args.p_from) && r.day <= String(args.p_to) && r.count > 0)
      const group = (keep: (r: Row) => boolean, key: (r: Row) => string) =>
        [...inRange.filter(keep).reduce((acc, r) => {
          const k = key(r)
          const at = acc.get(k)
          return acc.set(k, { r, count: (at?.count ?? 0) + r.count, first: at && at.first < r.day ? at.first : r.day })
        }, new Map<string, { r: Row; count: number; first: string }>()).values()]
      return {
        totals: group((r) => r.site === "*", (r) => `${r.audience}|${r.mark}|${r.service}|${r.reason}`).map(({ r, count, first }) => ({
          audience: r.audience, mark: r.mark, service: r.service, reason: r.reason, count, first_day: first,
        })),
        signin_reasons: group((r) => r.site !== "*" && r.audience === "out" && r.mark === "signin_shown" && r.reason !== "" && r.reason !== "*", (r) => r.reason)
          .map(({ r, count }) => ({ reason: r.reason, count })),
        signin_outcome_reasons: group(
          (r) => r.site !== "*" && r.audience === "out" && ["signin_tried", "signin_error", "signin_closed"].includes(r.mark) && r.reason !== "" && r.reason !== "*",
          (r) => `${r.mark}|${r.reason}`,
        ).map(({ r, count }) => ({ mark: r.mark, reason: r.reason, count })),
      }
    }
    const firstDaysOf = (rows: readonly Row[], env: unknown) =>
      Object.fromEntries(
        [...new Set(rows.filter((r) => r.env === env).map((r) => r.mark))].map((mark) => [
          mark,
          rows.filter((r) => r.env === env && r.mark === mark).map((r) => r.day).sort()[0],
        ]),
      )
    const withRows = (rows: readonly Row[]) => {
      fake.state.rpcs.set("site_step_sums", (args) => ({ data: sumsOf(rows, args), error: null }))
      fake.state.rpcs.set("site_step_first_days", (args) => ({ data: firstDaysOf(rows, args.p_env), error: null }))
    }

    beforeEach(() => {
      withRows(ROWS)
      fake.state.rpcs.set("funnel_consented_visitor_days", () => ({ data: 60, error: null }))
      fake.state.rpcs.set("funnel_service_runs", () => ({ data: [{ service: "create-video", accounts: 3 }], error: null }))
    })

    it("refuses a non-admin", async () => {
      admin.allow = false
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(403)
      expect(fake.state.calls).toEqual([])
      expect(fake.state.rpcCalls).toEqual([])
    })

    it("refuses a day that is not one, a reversed range or more than a year", async () => {
      for (const url of [
        "/v1/admin/journey/site-steps?from=2026-11-01T00:00:00.000Z",
        "/v1/admin/journey/site-steps?from=2026-02-30",
        "/v1/admin/journey/site-steps?from=2026-11-30&to=2026-11-01",
        "/v1/admin/journey/site-steps?from=2025-01-01&to=2026-11-30",
      ]) {
        const res = await app.inject({ method: "GET", url })
        expect(res.statusCode).toBe(400)
      }
      expect(fake.state.calls).toEqual([])
    })

    it("counts production's rows of the range only, the totals from the every-site rows", async () => {
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body).toMatchObject({
        unavailable: false,
        visitors: 120,
        reachedSignIn: 12,
        pricingOpened: 9,
        heldBack: 2,
        signInReasons: [{ reason: "gift", count: 8 }, { reason: "product-action", count: 5 }],
        signInOutcomes: {
          tried: 7,
          errors: 2,
          closed: 4,
          triedBy: [{ reason: "google", count: 7 }],
          errorsBy: [{ reason: "network", count: 2 }],
          closedBy: [{ reason: "gift", count: 4 }],
        },
        signups: { total: 6, countedVisitor: 4, afterBlocked: [{ service: "create-video", count: 2 }] },
        returning: { visitors: 0 },
        consentRate: 0.5,
        consentRateMissing: null,
      })
      // Each mark from its own first production day: the visits from before the range, the sign-ins inside it.
      expect(body.markCoverage.visit).toEqual({ coverage: "whole", countedFrom: "2026-10-31" })
      expect(body.markCoverage.signin_shown).toEqual({ coverage: "since", countedFrom: "2026-11-20" })
      expect(body.markCoverage.resumed_run).toEqual({ coverage: "none", countedFrom: null })
      expect(body.services).toEqual([
        expect.objectContaining({ service: "create-video", opened: 33, blocked: 7, signedUpAfterBlocked: 2, newAccountsRan: 3 }),
      ])
      // Summed in the database: no table is paged through.
      expect(fake.state.calls).toEqual([])
      expect(fake.state.rpcCalls.find((c) => c.fn === "site_step_sums")?.args).toEqual({ p_env: "production", p_from: "2026-11-01", p_to: "2026-11-30" })
      expect(fake.state.rpcCalls.find((c) => c.fn === "site_step_first_days")?.args).toEqual({ p_env: "production" })
    })

    it("says a mark first counted after the range is not counted in it", async () => {
      withRows([...ROWS, row({ day: "2026-12-05", mark: "resumed_run", audience: "in", service: "create-video", count: 1 })])
      const res = await app.inject({ method: "GET", url: "/v1/admin/journey/site-steps?from=2026-11-01&to=2026-11-30" })
      expect(res.json().markCoverage.resumed_run).toEqual({ coverage: "later", countedFrom: "2026-12-05" })
    })

    it("asks for the runs of the range's new accounts within 7 days, the company's own left out", async () => {
      await app.inject({ method: "GET", url: URL })
      expect(fake.state.rpcCalls.find((c) => c.fn === "funnel_service_runs")?.args).toEqual({
        p_from: "2026-11-01T00:00:00.000Z", p_to: "2026-12-01T00:00:00.000Z", p_window_days: 7, p_internal: internal.ids,
      })
      expect(fake.state.rpcCalls.find((c) => c.fn === "funnel_consented_visitor_days")?.args).toEqual({
        p_from: "2026-11-01T00:00:00.000Z", p_to: "2026-12-01T00:00:00.000Z",
      })
    })

    it("gives the consent estimate per country for the range's UTC days", async () => {
      fake.state.rpcs.set("funnel_consent_by_country", () => ({
        data: [{ country: "DE", visitor_days: 100, consented_days: 40 }, { country: "IL", visitor_days: 10, consented_days: 2 }],
        error: null,
      }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(fake.state.rpcCalls.find((c) => c.fn === "funnel_consent_by_country")?.args).toEqual({ p_from_day: "2026-11-01", p_to_day: "2026-11-30" })
      expect(res.json().consentByCountry).toEqual([
        { country: "DE", visitorDays: 100, consentedDays: 40, rate: 0.4 },
        { country: "IL", visitorDays: 10, consentedDays: 2, rate: null },
      ])
    })

    it("gives the different people of the range's weeks and months, our own accounts left out", async () => {
      fake.state.rpcs.set("funnel_unique_periods", () => ({
        data: {
          range: { accounts: 3, returning: 1, account_days: 6 },
          accounts_first_day: "2026-11-02",
          periods: [{ period: "month", start: "2026-11-01", visitors: 20, visitors_first_day: "2026-11-01", accounts: 3, returning: 1 }],
        },
        error: null,
      }))
      const res = await app.inject({ method: "GET", url: URL })
      const call = fake.state.rpcCalls.find((c) => c.fn === "funnel_unique_periods")
      expect(call?.args).toMatchObject({ p_env: "production", p_from: "2026-11-01", p_to: "2026-11-30" })
      expect(Array.isArray(call?.args.p_internal)).toBe(true)
      expect(res.json().unique).toEqual({
        range: { accounts: 3, returning: 1, accountDays: 6 },
        accountsFrom: "2026-11-02",
        periods: [{ period: "month", start: "2026-11-01", visitors: 20, visitorsFrom: null, accounts: 3, returning: 1 }],
      })
    })

    it("keeps the steps when the different people cannot be read, or before their function exists", async () => {
      for (const error of [{ code: "57014", message: "statement timeout" }, { code: "PGRST202", message: "Could not find the function" }]) {
        __clearFunnelCache()
        fake.state.rpcs.set("funnel_unique_periods", () => ({ data: null, error }))
        const res = await app.inject({ method: "GET", url: URL })
        expect(res.statusCode).toBe(200)
        expect(res.json().unique).toBeNull()
      }
    })

    it("keeps the steps when the consent per country cannot be read, or before its function exists", async () => {
      for (const error of [{ code: "57014", message: "statement timeout" }, { code: "PGRST202", message: "Could not find the function" }]) {
        __clearFunnelCache()
        fake.state.rpcs.set("funnel_consent_by_country", () => ({ data: null, error }))
        const res = await app.inject({ method: "GET", url: URL })
        expect(res.statusCode).toBe(200)
        expect(res.json()).toMatchObject({ visitors: 120, consentByCountry: null })
      }
    })

    it("counts the consented visits over the counter's own whole days only, and says from when", async () => {
      // The counter starts inside the range, on 10 Nov (never a whole day): the estimate runs from 11 Nov.
      withRows([row({ day: "2026-11-10", count: 3 }), row({ day: "2026-11-12", count: 97 })])
      fake.state.rpcs.set("funnel_consent_by_country", () => ({ data: [], error: null }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(fake.state.rpcCalls.find((c) => c.fn === "funnel_consented_visitor_days")?.args).toEqual({
        p_from: "2026-11-11T00:00:00.000Z", p_to: "2026-12-01T00:00:00.000Z",
      })
      expect(fake.state.rpcCalls.find((c) => c.fn === "funnel_consent_by_country")?.args).toEqual({ p_from_day: "2026-11-11", p_to_day: "2026-11-30" })
      expect(res.json()).toMatchObject({ visitors: 100, consentRate: 0.6, consentFromDay: "2026-11-11" })
    })

    it("gives no estimate, and counts no consented visit, when from when the counter counts is not known", async () => {
      fake.state.rpcs.set("site_step_first_days", () => ({ data: null, error: { code: "57014", message: "statement timeout" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.json()).toMatchObject({ visitors: 120, consentRate: null, consentRateMissing: "not-read", consentByCountry: null, consentFromDay: null })
      expect(fake.state.rpcCalls.some((c) => c.fn === "funnel_consented_visitor_days" || c.fn === "funnel_consent_by_country")).toBe(false)
    })

    it("reads from when the steps are counted once, not on every range", async () => {
      await app.inject({ method: "GET", url: URL })
      await app.inject({ method: "GET", url: "/v1/admin/journey/site-steps?from=2026-11-02&to=2026-11-30" })
      // One read, once.
      expect(fake.state.rpcCalls.filter((c) => c.fn === "site_step_first_days")).toHaveLength(1)
    })

    it("keeps the steps when the consented visits cannot be counted", async () => {
      fake.state.rpcs.set("funnel_consented_visitor_days", () => ({ data: null, error: { code: "57014", message: "statement timeout" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ visitors: 120, consentRate: null, consentRateMissing: "not-read" })
    })

    it("says since when is not known when the first days cannot be read, and keeps the steps", async () => {
      fake.state.rpcs.set("site_step_first_days", () => ({ data: null, error: { code: "57014", message: "statement timeout" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ visitors: 120, markCoverage: { visit: { coverage: "unknown" }, signup: { coverage: "unknown" } } })
    })

    it("answers unavailable before the sums function exists", async () => {
      fake.state.rpcs.set("site_step_sums", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      fake.state.rpcs.set("site_step_first_days", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      fake.state.rpcs.set("funnel_consented_visitor_days", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ unavailable: true })
    })

    it("answers unavailable before funnel_service_runs exists", async () => {
      fake.state.rpcs.set("funnel_service_runs", () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }))
      const res = await app.inject({ method: "GET", url: URL })
      expect(res.json()).toEqual({ unavailable: true })
    })
  })
})

describe("consentDaysOf", () => {
  const range = dayRangeOf("2026-11-01", "2026-11-30", Date.parse("2026-12-05T12:00:00.000Z"))!
  it("is the whole range when the counter started on its first day or before", () => {
    expect(consentDaysOf(range, { visit: "2026-11-01" })).toEqual(range)
    expect(consentDaysOf(range, { visit: "2026-10-01" })).toEqual(range)
  })
  it("starts the day after the counter's first day when that is inside the range", () => {
    expect(consentDaysOf(range, { visit: "2026-11-10" })).toEqual({ ...range, fromDay: "2026-11-11", from: "2026-11-11T00:00:00.000Z" })
  })
  it("is nothing when the counter has no whole day in the range, never counted, or could not be read", () => {
    expect(consentDaysOf(range, { visit: "2026-11-30" })).toBeNull()
    expect(consentDaysOf(range, { visit: "2026-12-03" })).toBeNull()
    expect(consentDaysOf(range, { visit: null })).toBeNull()
    expect(consentDaysOf(range, null)).toBeNull()
  })
})

describe("dayRangeOf", () => {
  const now = Date.parse("2026-11-26T12:00:00.000Z")
  it("defaults to the last 30 UTC days, today included", () => {
    expect(dayRangeOf(undefined, undefined, now)).toEqual({
      fromDay: "2026-10-28", toDay: "2026-11-26", from: "2026-10-28T00:00:00.000Z", to: "2026-11-27T00:00:00.000Z",
    })
  })
  it("takes one day", () => {
    expect(dayRangeOf("2026-11-26", "2026-11-26", now)?.to).toBe("2026-11-27T00:00:00.000Z")
  })
  it("refuses more than 366 days", () => {
    expect(dayRangeOf("2025-11-25", "2026-11-26", now)).toBeNull()
    expect(dayRangeOf("2025-11-26", "2026-11-26", now)).not.toBeNull()
  })
})
