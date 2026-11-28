import { describe, it, expect } from "vitest"
import { biggestDropOf, cardsOf, CARD_MIN_VISITORS, stepsOf } from "../funnel.js"
import { searchOf, visitsOf, wantsEstimatedQueries, type SessionRow } from "../user-journey.js"

const s = (over: Partial<SessionRow>): SessionRow => ({
  id: "s1",
  started_at: "2026-11-26T07:00:00.000Z",
  last_seen_at: null,
  site: "nodaro.ai",
  landing_path: "/",
  referrer_host: null,
  utm_source: null,
  utm_medium: null,
  utm_campaign: null,
  utm_term: null,
  gclid: null,
  click_id_kind: null,
  channel: "direct",
  source: null,
  country: null,
  device: null,
  pageview_count: 1,
  ...over,
})

describe("funnel", () => {
  it("reads missing or bad counts as zero", () => {
    expect(stepsOf({ visitors: 5, signed_up: null, paid: -1 }).map((x) => x.count)).toEqual([5, 0, 0, 0, 0, 0])
  })

  it("names the step that loses the most people, never a step that gains", () => {
    const steps = stepsOf({ visitors: 100, signed_up: 8, credits_claimed: 9, first_generation: 2, checkout_started: 1, paid: 1 })
    expect(biggestDropOf(steps)).toEqual({ from: "visitors", to: "signed_up", lost: 92, rate: 0.08 })
    expect(biggestDropOf(stepsOf({}))).toBeNull()
  })

  it("leaves a card out when no channel qualifies", () => {
    const few = CARD_MIN_VISITORS - 1
    const cards = cardsOf([{ channel: "email", visitors: few, paid: 1 }], [{ channel: "email", visitors: 1, paid: 0 }])
    expect(cards.bestPaying).toBeNull()
    expect(cards.fastestGrowing).toBeNull()
    expect(cards.mostVisitors).toEqual({ channel: "email", visitors: few, share: 1 })
  })
})

describe("user journey", () => {
  it("marks a term exact only when it came with a paid search click", () => {
    expect(searchOf([s({ utm_term: "ai video", channel: "paid-search" })])).toEqual({ term: "ai video", fromAd: true })
    expect(searchOf([s({ utm_term: "ai video", channel: "email" })])).toEqual({ term: "ai video", fromAd: false })
    expect(searchOf([s({})])).toBeNull()
  })

  it("asks for estimated queries only for an untagged organic Google visit", () => {
    expect(wantsEstimatedQueries(s({ channel: "organic-search", source: "google" }))).toBe(true)
    expect(wantsEstimatedQueries(s({ channel: "organic-search", source: "bing" }))).toBe(false)
    expect(wantsEstimatedQueries(null)).toBe(false)
  })

  it("files steps with no tracked visit under one untitled visit", () => {
    const visits = visitsOf([], [], [{ session_id: null, at: "2026-11-26T07:00:00.000Z", name: "signup", props: null }])
    expect(visits).toHaveLength(1)
    expect(visits[0]).toMatchObject({ id: null, channel: null })
    expect(visits[0]!.items[0]).toMatchObject({ kind: "event", name: "signup", props: {} })
  })
})
