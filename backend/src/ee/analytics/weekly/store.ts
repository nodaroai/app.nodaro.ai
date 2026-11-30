import { supabase } from "../../../lib/supabase.js"
import type { PersonRow, WeekData } from "./build.js"
import type { BothWords } from "./words.js"

/** Where the weeks are kept (migrations 872 and 874), and how they are read back. */

export interface WeekSummary {
  readonly week: string
  readonly data: WeekData
  readonly words: BothWords | null
  /** The model that worded it; null when every word is our own. */
  readonly writtenBy: string | null
  readonly createdAt: string
  readonly postedAt: string | null
}

export async function saveWeek(summary: { readonly data: WeekData; readonly words: BothWords; readonly writtenBy: string | null; readonly people: readonly PersonRow[] }): Promise<number> {
  const { data, error } = await supabase.rpc("analytics_save_week", {
    p_week: summary.data.week, p_data: summary.data, p_words: summary.words, p_written_by: summary.writtenBy, p_people: summary.people,
  })
  if (error) throw new Error(`[weekly] the week could not be kept: ${error.message}`)
  return Number(data ?? 0)
}

interface SummaryRow {
  readonly week: string
  readonly data: WeekData
  readonly words: BothWords | null
  readonly written_by: string | null
  readonly created_at: string
  readonly posted_at: string | null
}

const COLUMNS = "week, data, words, written_by, created_at, posted_at"

const summaryOf = (r: SummaryRow): WeekSummary => ({ week: r.week, data: r.data, words: r.words, writtenBy: r.written_by, createdAt: r.created_at, postedAt: r.posted_at })

/** One week, or the newest; null when there is none. */
export async function readSummary(week?: string): Promise<WeekSummary | null> {
  const query = supabase.from("weekly_summaries").select(COLUMNS)
  const { data, error } = await (week === undefined ? query.order("week", { ascending: false }).limit(1) : query.eq("week", week)).maybeSingle()
  if (error) throw new Error(`[weekly] the week could not be read: ${error.message}`)
  return data ? summaryOf(data as unknown as SummaryRow) : null
}

export interface WeekLine {
  readonly week: string
  readonly title: { readonly en: string; readonly he: string } | null
  readonly signedUp: number
  readonly findings: number
}

const MAX_WEEKS = 104

/** The weeks there are, the newest first. */
export async function readWeeks(): Promise<readonly WeekLine[]> {
  const { data, error } = await supabase.from("weekly_summaries").select("week, data, words").order("week", { ascending: false }).limit(MAX_WEEKS)
  if (error) throw new Error(`[weekly] the weeks could not be read: ${error.message}`)
  return ((data ?? []) as unknown as Pick<SummaryRow, "week" | "data" | "words">[]).map((r) => ({
    week: r.week,
    title: r.words === null ? null : { en: r.words.en.mainTitle, he: r.words.he.mainTitle },
    signedUp: r.data.numbers.now.signedUp,
    findings: r.data.findings.length,
  }))
}

/** Marks a week as posted, once: false when it was already. */
export async function claimPost(week: string, now: number): Promise<boolean> {
  const { data, error } = await supabase
    .from("weekly_summaries")
    .update({ posted_at: new Date(now).toISOString() })
    .eq("week", week)
    .is("posted_at", null)
    .select("week")
  if (error) throw new Error(`[weekly] the post could not be claimed: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/** Gives a claim back: the post did not go out. */
export async function releasePost(week: string): Promise<void> {
  const { error } = await supabase.from("weekly_summaries").update({ posted_at: null }).eq("week", week)
  if (error) console.warn(`[weekly] the post's claim could not be given back: ${error.message}`)
}

export interface Example {
  readonly finding: string
  readonly userId: string
  readonly email: string | null
}

/** The first few people of every finding of a week. */
export async function readExamples(week: string): Promise<readonly Example[]> {
  const { data, error } = await supabase.rpc("analytics_week_examples", { p_week: week })
  if (error) throw new Error(`[weekly] the examples could not be read: ${error.message}`)
  return ((data ?? []) as { finding: string; user_id: string; email: string | null }[]).map((e) => ({ finding: e.finding, userId: e.user_id, email: e.email }))
}

export interface WeekPerson {
  readonly userId: string
  readonly email: string | null
  readonly fullName: string | null
  readonly createdAt: string
  readonly pattern: string | null
  readonly detail: PersonRow["detail"]
  /** Said yes to marketing emails, and has not taken it back. */
  readonly mayWrite: boolean
}

export interface WeekPeople {
  readonly total: number
  readonly sources: readonly { readonly source: string; readonly people: number }[]
  readonly people: readonly WeekPerson[]
}

export interface PeopleQuery {
  readonly week: string
  readonly finding: string
  readonly pattern?: string
  readonly source?: string
  readonly page: number
  readonly pageSize: number
}

/** How many people a finding is about. */
export async function countPeople(week: string, finding: string): Promise<number> {
  const { count, error } = await supabase.from("weekly_people").select("user_id", { count: "exact", head: true }).eq("week", week).eq("finding", finding)
  if (error) throw new Error(`[weekly] the people could not be counted: ${error.message}`)
  return count ?? 0
}

/** Which of some accounts are there. */
export async function accountsThere(ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set()
  const { data, error } = await supabase.from("profiles").select("id").in("id", [...ids])
  if (error) throw new Error(`[weekly] which accounts are there could not be read: ${error.message}`)
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
}

export async function readEmails(ids: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabase.from("profiles").select("id, email").in("id", [...ids])
  if (error) throw new Error(`[weekly] the addresses could not be read: ${error.message}`)
  return new Map(((data ?? []) as { id: string; email: string | null }[]).map((r) => [r.id, r.email]))
}

export async function readPeople(q: PeopleQuery): Promise<WeekPeople> {
  const { data, error } = await supabase.rpc("analytics_week_people", {
    p_week: q.week, p_finding: q.finding, p_pattern: q.pattern ?? null, p_source: q.source ?? null, p_limit: q.pageSize, p_offset: q.page * q.pageSize,
  })
  if (error) throw new Error(`[weekly] the people could not be read: ${error.message}`)
  const answer = data as { total?: number; sources?: WeekPeople["sources"]; people?: { user_id: string; email: string | null; full_name: string | null; created_at: string; pattern: string | null; detail: PersonRow["detail"]; may_write?: boolean }[] } | null
  return {
    total: Number(answer?.total ?? 0),
    sources: answer?.sources ?? [],
    people: (answer?.people ?? []).map((p) => ({ userId: p.user_id, email: p.email, fullName: p.full_name, createdAt: p.created_at, pattern: p.pattern, detail: p.detail, mayWrite: p.may_write === true })),
  }
}
