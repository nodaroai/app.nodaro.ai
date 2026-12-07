import { describe, it, expect } from "vitest"
import {
  ACCOUNT_STEPS,
  buildAccountFunnelView,
  accountDropOf,
  isProductSlug,
  measuredOf,
  stepsSinceOf,
  type AccountStep,
  type Coverage,
  type StepsSince,
} from "../account-funnel.js"

const range = { from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z", previousFrom: "2026-10-02T00:00:00.000Z" }
const DAY = 86_400_000

const answer = {
  signed_up: 400, credits_granted: 300, credits_withheld: 12, offer_not_taken: 40,
  first_generation: 180, pricing_opened: 0, checkout_started: 20, paid: 9,
  ever: { credits_granted: 320, credits_withheld: 12, offer_not_taken: 30, first_generation: 210, pricing_opened: 0, checkout_started: 26, paid: 14 },
  revenue: [{ currency: "USD", amount: "180.5" }, { currency: "eur", amount: 0 }],
  products: ["app", "voice", "", null, "Bad Slug", "my_app", "x".repeat(81)],
  unfinished: 37,
}

/** Every journey step written long before the range: everything is counted over the whole range. */
const OLD: StepsSince = {
  pricing_opened: "2026-01-01T00:00:00.000Z",
  checkout_started: "2026-01-01T00:00:00.000Z",
  paid: "2026-01-01T00:00:00.000Z",
  revenue: "2026-01-01T00:00:00.000Z",
}
/** As it stands: no pricing step yet, checkout and live payments from 29 November, the ledger backfill from long before. */
const NOW_SINCE: StepsSince = {
  pricing_opened: null,
  checkout_started: "2026-11-29T10:00:00.000Z",
  paid: "2025-06-01T00:00:00.000Z",
  revenue: "2026-11-29T11:00:00.000Z",
}

const steps = (counts: number[], coverage: Partial<Record<string, Coverage>> = {}): AccountStep[] =>
  ACCOUNT_STEPS.map((key, i) => ({ key, count: counts[i]!, coverage: coverage[key] ?? "whole", measuredFrom: null }))

describe("buildAccountFunnelView", () => {
  const now = Date.parse("2026-12-01T12:00:00.000Z")

  it("lays the steps out in order, with the credits step's side numbers", () => {
    const view = buildAccountFunnelView({ answer, weeks: [], stepsSince: OLD, range, window: 7, now })
    expect(view.unavailable).toBe(false)
    expect(view.window).toBe(7)
    expect(view.range).toEqual(range)
    expect(view.steps.map((s) => s.key)).toEqual([...ACCOUNT_STEPS])
    expect(view.steps.map((s) => s.count)).toEqual([400, 300, 180, 0, 20, 9])
    expect(view.steps[1]).toEqual({ key: "credits_granted", count: 300, withheld: 12, offerNotTaken: 40, coverage: "whole", measuredFrom: null })
    expect(view.steps[0]).toEqual({ key: "signed_up", count: 400, coverage: "whole", measuredFrom: null })
  })

  it("answers ever beside the steps, signed_up being the cohort itself", () => {
    const view = buildAccountFunnelView({ answer, weeks: [], stepsSince: OLD, range, window: 7, now })
    expect(view.ever.map((s) => s.count)).toEqual([400, 320, 210, 0, 26, 14])
    expect(view.ever[1]).toMatchObject({ withheld: 12, offerNotTaken: 30 })
  })

  it("keeps revenue that is not zero, and only the products the route accepts", () => {
    const view = buildAccountFunnelView({ answer, weeks: [], stepsSince: OLD, range, window: 7, now })
    expect(view.revenue).toEqual([{ currency: "usd", amount: 180.5 }])
    expect(view.products).toEqual(["app", "voice"])
  })

  it("says how many accounts have not had the whole window yet", () => {
    expect(buildAccountFunnelView({ answer, weeks: [], stepsSince: OLD, range, window: 7, now }).unfinished).toBe(37)
    expect(buildAccountFunnelView({ answer: {}, weeks: [], stepsSince: OLD, range, window: 7, now }).unfinished).toBe(0)
  })

  it("treats an empty or malformed answer as zeros", () => {
    const view = buildAccountFunnelView({ answer: null, weeks: "nope", stepsSince: OLD, range, window: 14, now })
    expect(view.steps.every((s) => s.count === 0)).toBe(true)
    expect(view.weeks).toEqual([])
    expect(view.biggestDrop).toBeNull()
  })

  it("a step counted over the whole range at 0 is a real drop", () => {
    const view = buildAccountFunnelView({ answer, weeks: [], stepsSince: OLD, range, window: 7, now })
    expect(view.steps[3]).toMatchObject({ key: "pricing_opened", coverage: "whole" })
    expect(view.biggestDrop).toEqual({ from: "first_generation", to: "pricing_opened", lost: 180, rate: 0 })
  })

  describe("from when each step is counted", () => {
    const view = buildAccountFunnelView({ answer, weeks: [], stepsSince: NOW_SINCE, range, window: 7, now })
    const of = (key: string) => view.steps.find((s) => s.key === key)!

    it("a step from the account records is counted over the whole range", () => {
      for (const key of ["signed_up", "credits_granted", "first_generation"]) {
        expect(of(key)).toMatchObject({ coverage: "whole", measuredFrom: null })
      }
    })

    it("a journey step not written yet is not measured; one written after the range began is counted since then", () => {
      expect(of("pricing_opened")).toMatchObject({ coverage: "none", measuredFrom: null })
      expect(of("checkout_started")).toMatchObject({ coverage: "since", measuredFrom: "2026-11-29T10:00:00.000Z" })
      expect(of("paid")).toMatchObject({ coverage: "whole", measuredFrom: "2025-06-01T00:00:00.000Z" })
      expect(view.revenueMeasured).toEqual({ coverage: "since", measuredFrom: "2026-11-29T11:00:00.000Z" })
      expect(view.stepsSince).toEqual(NOW_SINCE)
    })

    it("ever carries the same coverage", () => {
      expect(view.ever.map((s) => s.coverage)).toEqual(view.steps.map((s) => s.coverage))
    })

    it("the biggest drop skips them and compares with the last step counted in full", () => {
      // Whole steps: 400 → 300 → 180 → paid 9: the drop to paid is 171, from first_generation.
      expect(view.biggestDrop).toEqual({ from: "first_generation", to: "paid", lost: 171, rate: 9 / 180 })
    })

    it("does not decide by the count: a step at 0 that is measured stays a step", () => {
      const v = buildAccountFunnelView({ answer: { ...answer, checkout_started: 0, paid: 0 }, weeks: [], stepsSince: OLD, range, window: 7, now })
      expect(v.steps.every((s) => s.coverage === "whole")).toBe(true)
    })

    it("a step written exactly at the range's start covers it", () => {
      expect(measuredOf(range.from, range.from)).toEqual({ coverage: "whole", measuredFrom: range.from })
      expect(measuredOf("2026-11-01T00:00:00.001Z", range.from).coverage).toBe("since")
    })

    it("an unread since-date is unknown, not none, and drops nothing but the steps counted in full", () => {
      const v = buildAccountFunnelView({ answer, weeks: [], stepsSince: null, range, window: 7, now })
      expect(v.stepsSince).toBeNull()
      expect(v.steps.filter((s) => s.coverage === "unknown").map((s) => s.key)).toEqual(["pricing_opened", "checkout_started", "paid"])
      expect(v.revenueMeasured).toEqual({ coverage: "unknown", measuredFrom: null })
      expect(v.biggestDrop).toMatchObject({ from: "credits_granted", to: "first_generation", lost: 120 })
    })

    it("reads funnel_steps_since() as ISO times", () => {
      expect(stepsSinceOf({ pricing_opened: null, checkout_started: "2026-11-29T10:00:00+00:00", paid: "garbage", revenue: 3 })).toEqual({
        pricing_opened: null, checkout_started: "2026-11-29T10:00:00.000Z", paid: null, revenue: null,
      })
      expect(stepsSinceOf(null)).toEqual({ pricing_opened: null, checkout_started: null, paid: null, revenue: null })
    })
  })

  it("skips a step counted only since some day: the next is compared with the last counted in full", () => {
    const drop = accountDropOf(steps([400, 300, 180, 0, 20, 9], { pricing_opened: "none" }))
    // 400→300 (100), 300→180 (120), 180→20 bridging pricing (160), 20→9 (11)
    expect(drop).toEqual({ from: "first_generation", to: "checkout_started", lost: 160, rate: 20 / 180 })
  })

  it("product slugs: what the route accepts", () => {
    expect(["app", "voice", "recast", "unknown", "a1-b"].every(isProductSlug)).toBe(true)
    // An account with no project is filed under the site it signed up on (migration 912).
    expect(["tools.nodaro.ai", "nodaro.ai", "image-upscaler"].every(isProductSlug)).toBe(true)
    expect(["", "-a", ".a", "A", "my_app", "a b", "a/b", "x".repeat(81)].some(isProductSlug)).toBe(false)
  })

  it("names pricing when it is measured", () => {
    const drop = accountDropOf(steps([400, 300, 280, 30, 20, 9]))
    expect(drop).toMatchObject({ from: "first_generation", to: "pricing_opened", lost: 250 })
  })

  it("answers no drop when nobody is lost", () => {
    expect(accountDropOf(steps([0, 0, 0, 0, 0, 0]))).toBeNull()
  })

  describe("weeks", () => {
    const week = { week: "2026-11-16", signed_up: 90, credits_granted: 70, first_generation: 40, pricing_opened: "11", checkout_started: 5, paid: 2 }
    const end = Date.parse("2026-11-16T00:00:00.000Z") + 7 * DAY + 7 * DAY

    it("renames the fields and says a week is finished once its last account had the whole window", () => {
      const view = buildAccountFunnelView({ answer, weeks: [week], stepsSince: OLD, range, window: 7, now: end })
      expect(view.weeks).toEqual([
        { week: "2026-11-16", signedUp: 90, creditsGranted: 70, firstGeneration: 40, pricingOpened: 11, checkoutStarted: 5, paid: 2, finished: true },
      ])
    })

    it("has no opened pricing, rather than 0, from a database that does not answer it yet", () => {
      const { pricing_opened: _, ...older } = week
      expect(buildAccountFunnelView({ answer, weeks: [older, { ...week, pricing_opened: null }], stepsSince: OLD, range, window: 7, now: end }).weeks.map((w) => w.pricingOpened)).toEqual([null, null])
    })

    it("is not finished a moment before", () => {
      const view = buildAccountFunnelView({ answer, weeks: [week], stepsSince: OLD, range, window: 7, now: end - 1 })
      expect(view.weeks[0]!.finished).toBe(false)
    })

    it("waits for the longer window", () => {
      const view = buildAccountFunnelView({ answer, weeks: [week], stepsSince: OLD, range, window: 30, now: end })
      expect(view.weeks[0]!.finished).toBe(false)
    })

    it("measures each column from the first week's Monday (Israel time), not from the range", () => {
      // The range starts on Sunday 1 Nov; its first week on Monday 26 Oct, 00:00 in Israel (25 Oct, 22:00 UTC: winter time).
      const first = { ...week, week: "2026-10-26" }
      const checkoutBetween = { ...OLD, checkout_started: "2026-10-28T09:00:00.000Z", paid: "2026-10-25T22:00:00.000Z" }
      const view = buildAccountFunnelView({ answer, weeks: [first, week], stepsSince: checkoutBetween, range, window: 7, now })
      // Over the range the step is whole; over the weeks it is not.
      expect(view.steps.find((s) => s.key === "checkout_started")?.coverage).toBe("whole")
      expect(view.weeksMeasured.checkout_started).toEqual({ coverage: "since", measuredFrom: "2026-10-28T09:00:00.000Z" })
      expect(view.weeksMeasured.paid).toEqual({ coverage: "whole", measuredFrom: "2026-10-25T22:00:00.000Z" })
      expect(view.weeksMeasured.signed_up).toEqual({ coverage: "whole", measuredFrom: null })
    })

    it("measures the columns from the range when there is no week, and says unknown when the since-dates were not read", () => {
      expect(buildAccountFunnelView({ answer, weeks: [], stepsSince: NOW_SINCE, range, window: 7, now }).weeksMeasured).toMatchObject(
        buildAccountFunnelView({ answer, weeks: [], stepsSince: NOW_SINCE, range, window: 7, now }).steps.reduce(
          (acc, s) => ({ ...acc, [s.key]: { coverage: s.coverage, measuredFrom: s.measuredFrom } }),
          {},
        ),
      )
      const unread = buildAccountFunnelView({ answer, weeks: [week], stepsSince: null, range, window: 7, now })
      expect(unread.weeksMeasured.paid).toEqual({ coverage: "unknown", measuredFrom: null })
    })

    it("drops a row without a week", () => {
      const view = buildAccountFunnelView({ answer, weeks: [{ signed_up: 3 }, week], stepsSince: OLD, range, window: 7, now })
      expect(view.weeks.map((w) => w.week)).toEqual(["2026-11-16"])
    })
  })
})
