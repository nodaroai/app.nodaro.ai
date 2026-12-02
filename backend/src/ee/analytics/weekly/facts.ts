import { supabase } from "../../../lib/supabase.js"
import { stepsSinceOf } from "../../journey/account-funnel.js"
import type { FunnelRpcAnswer } from "../../journey/funnel.js"
import { buildSiteStepsView, siteStepSumsOf } from "../../journey/site-steps-view.js"
import type { ClarityRow } from "../clarity.js"
import { dayNumber, dayOf } from "../facts/types.js"
import type { Risk } from "../models/health.js"
import { readAll } from "../paged-read.js"
import type { WeekRange } from "./week.js"

/** What a week's summary is given, next to the customers and their days (facts/load.ts): the visits, what failed, the checkouts, the funnel and the recording tool's totals. */

export interface WeekVisits {
  readonly userId: string
  readonly visits: number
  readonly seconds: number
  readonly editorSeconds: number
  readonly openedEditor: boolean
  /** The page most of the time went to. */
  readonly topPage: string | null
  readonly topPageSeconds: number
  readonly lastPage: string | null
  readonly lastAt: string
}

export interface Streak {
  readonly userId: string
  readonly failures: number
  readonly from: string
  readonly to: string
  readonly ranAgain: boolean
  readonly cameBack: boolean
}

export interface Checkout {
  readonly userId: string
  readonly at: string
}

/** A number counted only from some day on: `from` is that day (YYYY-MM-DD) when it fell inside the week, else null. */
export interface CountedFrom<T> {
  readonly value: T
  readonly from: string | null
}

export interface WeekFacts {
  readonly range: WeekRange
  /** Signed-out visitor-days on production's sites, counted without cookies; null where the week was not counted at all. */
  readonly siteVisits: CountedFrom<number> | null
  /** The accounts that opened the pricing page in the week; null where that was not recorded yet. */
  readonly pricingOpened: CountedFrom<readonly string[]> | null
  readonly visits: ReadonlyMap<string, WeekVisits>
  readonly streaks: readonly Streak[]
  /** Who opened a checkout and had not paid by `paidUntil`. */
  readonly checkouts: readonly Checkout[]
  /** The admin Funnel page's own answer for the week; null where it is not on this database. */
  readonly funnel: FunnelRpcAnswer | null
  /** Visits of everyone, with an account or without. */
  readonly sessions: number | null
  readonly clarity: readonly ClarityRow[]
  /** The risk of leaving of each account on the morning the week began, as it was kept; null when none was kept that day. */
  readonly risksBefore: ReadonlyMap<string, Risk | null> | null
}

const VISIT_ROWS = 1_000
/** A safety stop: more accounts than this in a week is not a week. */
const MAX_VISIT_PAGES = 1_000

async function rpc<T>(name: string, args: Readonly<Record<string, unknown>>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(`[weekly] ${name} could not be read: ${error.message}`)
  return data as T
}

interface VisitRow {
  readonly user_id: string
  readonly visits: number
  readonly seconds: number
  readonly editor_seconds: number
  readonly opened_editor: boolean
  readonly top_page: string | null
  readonly top_page_seconds: number
  readonly last_page: string | null
  readonly last_at: string
}

const visitsOf = (r: VisitRow): WeekVisits => ({
  userId: r.user_id, visits: r.visits, seconds: r.seconds, editorSeconds: r.editor_seconds, openedEditor: r.opened_editor,
  topPage: r.top_page, topPageSeconds: r.top_page_seconds, lastPage: r.last_page, lastAt: r.last_at,
})

async function readVisits(range: WeekRange): Promise<ReadonlyMap<string, WeekVisits>> {
  const out = new Map<string, WeekVisits>()
  let after: string | null = null
  for (let page = 0; page < MAX_VISIT_PAGES; page++) {
    const rows: readonly VisitRow[] = (await rpc<readonly VisitRow[] | null>("analytics_week_visits", { p_from: range.from, p_to: range.to, p_after: after, p_limit: VISIT_ROWS })) ?? []
    const last = rows[rows.length - 1]
    if (!last) return out
    for (const row of rows) out.set(row.user_id, visitsOf(row))
    after = last.user_id
  }
  throw new Error("[weekly] more accounts visited than a week can hold")
}

interface StreakRow {
  readonly user_id: string
  readonly failures: number
  readonly failed_from: string
  readonly failed_to: string
  readonly ran_again: boolean
  readonly came_back: boolean
}

const MIN_STREAK = 3

async function readStreaks(range: WeekRange): Promise<readonly Streak[]> {
  const rows = (await rpc<readonly StreakRow[] | null>("analytics_week_streaks", { p_from: range.from, p_to: range.to, p_min: MIN_STREAK })) ?? []
  return rows.map((r) => ({ userId: r.user_id, failures: r.failures, from: r.failed_from, to: r.failed_to, ranAgain: r.ran_again, cameBack: r.came_back }))
}

async function readCheckouts(range: WeekRange, paidUntil: string): Promise<readonly Checkout[]> {
  const rows = (await rpc<readonly { user_id: string; at: string }[] | null>("analytics_week_checkouts", { p_from: range.from, p_to: range.to, p_until: paidUntil })) ?? []
  return rows.map((r) => ({ userId: r.user_id, at: r.at }))
}

/** The very function the admin Funnel page reads, for the week and without a filter. */
async function readFunnel(range: WeekRange): Promise<FunnelRpcAnswer | null> {
  const { data, error } = await supabase.rpc("journey_funnel", { p_from: range.from, p_to: range.to, p_channels: null, p_source: null, p_campaign: null, p_landing: null })
  if (error) {
    console.warn(`[weekly] the funnel could not be read: ${error.message}`)
    return null
  }
  return (data as FunnelRpcAnswer | null) ?? null
}

async function countSessions(range: WeekRange): Promise<number | null> {
  const { count, error } = await supabase
    .from("visitor_sessions")
    .select("id", { count: "exact", head: true })
    .gte("started_at", range.from)
    .lt("started_at", range.to)
    .not("site", "like", "next.%")
  return error ? null : (count ?? 0)
}

async function readClarity(range: WeekRange): Promise<readonly ClarityRow[]> {
  const rows = await readAll({
    source: "clarity_days",
    select: "day,dimension,key,sessions,bot_sessions,users,dead_click_sessions,rage_click_sessions,quick_back_sessions,error_sessions,scroll_depth,active_seconds",
    order: ["day", "dimension", "key"],
    since: range.week,
    until: range.to.slice(0, 10),
  })
  return rows as unknown as readonly ClarityRow[]
}

async function readRisks(day: string): Promise<ReadonlyMap<string, Risk | null> | null> {
  const rows = await readAll({ source: "customer_health_days", select: "user_id,day,risk", order: ["day", "user_id"], since: day, until: dayOf(dayNumber(day) + 1) })
  return rows.length === 0 ? null : new Map(rows.map((r) => [String(r.user_id), (r.risk as Risk | null) ?? null]))
}

/**
 * The admin Funnel page's visitor count for the week's UTC days, production
 * only: one visitor on three days is three. Null where the counter had not
 * started by the week's last day, or it could not be read.
 */
async function readSiteVisits(range: WeekRange): Promise<CountedFrom<number> | null> {
  const lastDay = dayOf(dayNumber(range.to.slice(0, 10)) - 1)
  const [sums, firsts] = await Promise.all([
    supabase.rpc("site_step_sums", { p_env: "production", p_from: range.week, p_to: lastDay }),
    supabase.rpc("site_step_first_days", { p_env: "production" }),
  ])
  if (sums.error) {
    console.warn(`[weekly] the visitor counts could not be read: ${sums.error.message}`)
    return null
  }
  const first = firsts.error ? undefined : (firsts.data as Record<string, unknown> | null)?.visit
  const view = buildSiteStepsView({
    sums: siteStepSumsOf(sums.data),
    runs: [],
    fromDay: range.week,
    toDay: lastDay,
    firstDays: first === undefined ? null : { visit: typeof first === "string" ? first : null },
    consentedVisitorDays: null,
  })
  const { coverage, countedFrom } = view.markCoverage.visit
  if (coverage === "whole") return { value: view.visitors, from: null }
  if (coverage === "since") return { value: view.visitors, from: countedFrom }
  return null
}

/** Who opened the pricing page in the week, from the journey; null where that step was not recorded yet by the week's end, or could not be read. */
async function readPricingOpened(range: WeekRange): Promise<CountedFrom<readonly string[]> | null> {
  try {
    const { data, error } = await supabase.rpc("funnel_steps_since", {})
    if (error) throw new Error(error.message)
    const since = stepsSinceOf(data).pricing_opened
    if (since === null || since >= range.to) return null
    const rows = await readAll({
      source: "journey_events",
      select: "at,id,user_id",
      order: ["at", "id"],
      since: range.from,
      until: range.to,
      only: { column: "name", values: ["pricing_opened"] },
    })
    const users = [...new Set(rows.map((r) => r.user_id).filter((id): id is string => typeof id === "string"))]
    return { value: users, from: since > range.from ? since.slice(0, 10) : null }
  } catch (err) {
    console.warn(`[weekly] who opened the pricing could not be read: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** `paidUntil`: somebody who paid by then did not leave a checkout unpaid. */
export async function readWeek(range: WeekRange, paidUntil: string): Promise<WeekFacts> {
  const [visits, streaks, checkouts, funnel, sessions, clarity, risksBefore, siteVisits, pricingOpened] = await Promise.all([
    readVisits(range), readStreaks(range), readCheckouts(range, paidUntil), readFunnel(range), countSessions(range), readClarity(range), readRisks(range.week),
    readSiteVisits(range), readPricingOpened(range),
  ])
  return { range, siteVisits, pricingOpened, visits, streaks, checkouts, funnel, sessions, clarity, risksBefore }
}
