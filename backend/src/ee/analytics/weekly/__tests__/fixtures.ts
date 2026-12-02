import type { Facts } from "../../facts/load.js"
import type { Customer, CustomerDay } from "../../facts/types.js"
import { day } from "../../models/__tests__/fixtures.js"
import type { WeekFacts, WeekVisits } from "../facts.js"
import { weekBefore, weekRange } from "../week.js"

/** Monday 16 to Sunday 22 November 2026; the summary is made on Monday the 23rd. */
export const WEEK = "2026-11-16"
export const TODAY = "2026-11-23"
export const NOW = Date.parse(`${TODAY}T06:00:00Z`)

export const customer = (id: string, over: Partial<Customer> = {}): Customer => ({
  id, createdAt: "2026-11-17T10:00:00Z", tier: "free", creditsLeft: 100, source: "organic-search:google", subscriptionEndedAt: null, ...over,
})

export const facts = (over: Partial<Facts> = {}): Facts => ({
  now: NOW, today: TODAY, moneyAt: NOW, plansAt: NOW, invoicesAt: NOW, customers: [], days: new Map<string, CustomerDay[]>(), oldDays: new Map(), visitsSince: "2026-01-01", money: [], lines: [], ends: [], changes: [], states: [],
  paidUntil: new Map(), costs: [], plans: new Map(), spend: [], consented: new Set(), ...over,
})

export const on = (userId: string, date: string, over: Partial<CustomerDay> = {}): CustomerDay => day(date, { userId, ...over })

export const daysMap = (...days: readonly CustomerDay[]): ReadonlyMap<string, readonly CustomerDay[]> => {
  const out = new Map<string, CustomerDay[]>()
  for (const d of days) out.set(d.userId, [...(out.get(d.userId) ?? []), d])
  return out
}

export const visits = (userId: string, over: Partial<WeekVisits> = {}): WeekVisits => ({
  userId, visits: 1, seconds: 60, editorSeconds: 0, openedEditor: false, topPage: "app.nodaro.ai/pricing", topPageSeconds: 60, lastPage: "app.nodaro.ai/pricing", lastAt: "2026-11-18T10:00:00Z", ...over,
})

export const week = (over: Partial<WeekFacts> = {}): WeekFacts => ({
  range: weekRange(WEEK), siteVisits: null, pricingOpened: null, visits: new Map(), streaks: [], checkouts: [], funnel: null, sessions: null, clarity: [], risksBefore: new Map(), ...over,
})

export const weekEarlier = (over: Partial<WeekFacts> = {}): WeekFacts => week({ range: weekRange(weekBefore(WEEK)), ...over })

export const visitsMap = (...list: readonly WeekVisits[]): ReadonlyMap<string, WeekVisits> => new Map(list.map((v) => [v.userId, v]))
