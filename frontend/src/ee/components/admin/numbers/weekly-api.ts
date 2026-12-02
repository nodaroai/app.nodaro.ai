import { useEffect, useState } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { numbersOn, readData } from "./api"
import { ApiError } from "./errors"
import type { Called } from "./kind-names"
import type { Words } from "./language"

/**
 * The weekly summary's reads (backend/src/ee/routes/admin-weekly.ts), with the
 * wire types of backend/src/ee/analytics/weekly/.
 */

const BASE = "/v1/admin/analytics/weekly"

export interface WeekNumbers {
  readonly signedUp: number
  readonly firstResult: number
  readonly aha: number | null
  readonly paid: number
  readonly active: number
  readonly runs: number
  readonly failedRuns: number
  readonly netUsd: number
  /** Signed-out visitor-days, counted without cookies; null where the week was not counted. Weeks written before these were added have none of the five. */
  readonly visited?: number | null
  /** The day visits are counted from, when it fell inside the week. */
  readonly visitedFrom?: string | null
  readonly tookCredits?: number
  /** Null where opening the pricing was not recorded yet. */
  readonly openedPricing?: number | null
  readonly openedPricingFrom?: string | null
}

export interface Finding {
  readonly key: string
  readonly kind: string
  readonly source: string | null
  readonly people: number
  readonly before: number | null
  readonly numbers: Readonly<Record<string, number>>
  readonly patterns: readonly { readonly key: string; readonly people: number }[]
}

export interface WeekWords {
  readonly mainTitle: string
  readonly mainText: string
  readonly findings: readonly { readonly key: string; readonly title: string; readonly why: string }[]
}

export interface WeekCheck {
  readonly name: string
  readonly ok: boolean | null
  readonly ours: number | null
  readonly theirs: number | null
}

export interface WeekData {
  readonly week: string
  readonly from: string
  readonly to: string
  readonly asOf: string
  readonly numbers: { readonly now: WeekNumbers; readonly before: WeekNumbers }
  readonly aha: { readonly step: string; readonly words: Words } | null
  readonly sources: readonly { readonly source: string; readonly signedUp: number; readonly made: number; readonly before: number }[]
  readonly funnel: { readonly steps: readonly { readonly key: string; readonly count: number }[]; readonly biggestDrop: { readonly from: string; readonly to: string; readonly lost: number; readonly rate: number } | null } | null
  readonly findings: readonly Finding[]
  readonly clarity: { readonly days: number; readonly sessions: number; readonly rage: readonly { readonly page: string; readonly sessions: number }[]; readonly dead: readonly { readonly from: string; readonly sessions: number }[] } | null
  readonly checks: readonly WeekCheck[]
  readonly refused: readonly string[]
}

export interface WeekSummary {
  readonly week: string
  readonly data: WeekData
  readonly words: { readonly en: WeekWords; readonly he: WeekWords } | null
  readonly writtenBy: string | null
  readonly createdAt: string
  readonly postedAt: string | null
  readonly label: Words
  readonly previousWeek: string
  readonly nextWeek: string
  readonly sourceNames: Readonly<Record<string, Words>>
  readonly patternWords: Readonly<Record<string, Words>>
  readonly examples: readonly { readonly finding: string; readonly userId: string; readonly email: string | null }[]
}

export interface WeekLine {
  readonly week: string
  readonly label: Words
  readonly title: Words | null
  readonly signedUp: number
  readonly findings: number
}

export interface WeekList {
  readonly weeks: readonly WeekLine[]
  /** A week can be made here: a staging that shares the database makes none. */
  readonly runsHere: boolean
}

export interface Thing {
  readonly at: string
  readonly what: "step" | "page" | "run" | "workflow" | "share"
  readonly words: Words
  readonly run: string | null
  readonly model: string | null
  /** The kind of run the words name. */
  readonly ran: Called | null
}

export interface FindingPerson {
  readonly userId: string
  readonly email: string | null
  readonly fullName: string | null
  readonly createdAt: string
  readonly pattern: string | null
  readonly patternWords: Words | null
  readonly sourceName: Words
  readonly detail: { readonly seconds: number; readonly editorSeconds: number; readonly failures: number; readonly steps: number; readonly source: string }
  /** Said yes to marketing emails, and has not taken it back. */
  readonly mayWrite: boolean
  readonly last: Thing | null
}

export interface FindingPeople {
  readonly total: number
  readonly pageSize: number
  readonly steps: number
  readonly sources: readonly { readonly source: string; readonly people: number; readonly name: Words }[]
  readonly people: readonly FindingPerson[]
}

/** A group is filtered by its name. */
export interface FailureGroup extends Called {
  readonly runs: number
  readonly failed: number
  readonly commonFailure: Words | null
  readonly mostlyWith: readonly Called[]
}

export interface FailedRun {
  readonly id: string
  readonly userId: string
  readonly email: string | null
  readonly at: string
  readonly kind: string
  readonly kindName: string
  readonly model: string
  readonly what: Words
}

export interface Failures {
  readonly total: number
  readonly truncated: boolean
  readonly people: number
  readonly pageSize: number
  readonly verdict: { readonly kind: string; readonly title: Words; readonly text: Words; /** The kind of run the text names. */ readonly ran: Called | null }
  readonly byModel: readonly FailureGroup[]
  readonly byKind: readonly FailureGroup[]
  readonly runs: readonly FailedRun[]
}

export interface Timeline {
  readonly things: readonly Thing[]
  readonly truncated: boolean
}

const ROOT = ["admin", "numbers", "weekly"] as const
export const weeklyKeys = {
  all: ROOT,
  weeks: [...ROOT, "weeks"] as const,
  week: (week: string) => [...ROOT, "week", week] as const,
  people: (week: string, search: string) => [...ROOT, "people", week, search] as const,
  runs: (week: string, search: string) => [...ROOT, "runs", week, search] as const,
  timeline: (week: string, userId: string) => [...ROOT, "timeline", week, userId] as const,
}

const missing = (failures: number, err: unknown): boolean => !(err instanceof ApiError && err.status === 404) && failures < 2

export function useWeeks() {
  return useQuery<WeekList>({
    queryKey: weeklyKeys.weeks,
    queryFn: ({ signal }) => readData(BASE, { en: "Failed to load the weeks", he: "לא ניתן לטעון את השבועות." }, { signal }),
    enabled: numbersOn(),
    staleTime: 60_000,
  })
}

/** A week, or `newest`. */
export function useWeek(week: string) {
  return useQuery<WeekSummary>({
    queryKey: weeklyKeys.week(week),
    queryFn: ({ signal }) => readData(`${BASE}/${encodeURIComponent(week)}`, { en: "Failed to load the week", he: "לא ניתן לטעון את השבוע." }, { signal }),
    enabled: numbersOn(),
    staleTime: 60_000,
    retry: missing,
  })
}

const DAY_MS = 86_400_000

/** The Monday the last whole week began on, by UTC (backend weekly/week.ts). */
export function lastWholeWeek(now: Date): string {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const sinceMonday = (now.getUTCDay() + 6) % 7
  return new Date(today - (sinceMonday + 7) * DAY_MS).toISOString().slice(0, 10)
}

/** The week that just ended may be written: there is none of it, or it ended less than a day ago (backend weekly/run.ts). */
export function mayWriteWeek(weeks: readonly WeekLine[], now: Date): boolean {
  const last = lastWholeWeek(now)
  const ended = Date.parse(`${last}T00:00:00Z`) + 7 * DAY_MS
  return !weeks.some((w) => w.week === last) || now.getTime() - ended <= DAY_MS
}

/** How often it looks for the week, and how long: longer than it takes; after that the page stops waiting and says so. */
export const PACE = { askEveryMs: 10_000, giveUpMs: 10 * 60_000 } as const

interface Asked {
  readonly week: string
  /** When the summary there was written that was there before; null where there was none. */
  readonly before: string | null
  readonly since: number
}

export interface WeekMaking {
  readonly busy: boolean
  /** It was asked for and did not come. */
  readonly late: boolean
  readonly error: Error | null
  /** `replace`: one that is there goes. It was asked about. */
  readonly start: (replace: boolean) => void
}

/** Writes the last whole week's summary, and waits for it: it is there once what that week has is another than what it had before. */
export function useMakeWeek(pace: { readonly askEveryMs: number; readonly giveUpMs: number } = PACE): WeekMaking {
  const client = useQueryClient()
  const [asked, setAsked] = useState<Asked | null>(null)
  const [late, setLate] = useState(false)
  const make = useMutation({
    mutationFn: (replace: boolean) => readData<{ week: string; before: string | null }>(BASE, { en: "Failed to start the summary", he: "לא ניתן להתחיל את הסיכום." }, { method: "POST", body: JSON.stringify({ replace }) }),
    onMutate: () => setLate(false),
    // The page says it. One that is there since the list was read is read now, so it is asked about.
    onError: () => void client.invalidateQueries({ queryKey: weeklyKeys.all }),
    onSuccess: ({ week, before }) => setAsked({ week, before, since: Date.now() }),
  })
  const look = useQuery<{ readonly written: string | null; readonly at: number }>({
    queryKey: [...weeklyKeys.all, "making", asked?.week ?? "", asked?.since ?? 0],
    queryFn: async ({ signal }) => {
      try {
        const summary = await readData<WeekSummary>(`${BASE}/${encodeURIComponent(asked?.week ?? "")}`, { en: "Failed to load the week", he: "לא ניתן לטעון את השבוע." }, { signal })
        return { written: summary.createdAt, at: Date.now() }
      } catch {
        // Not there yet, or not to be reached just now: it is looked for again.
        return { written: null, at: Date.now() }
      }
    },
    enabled: asked !== null && numbersOn(),
    refetchInterval: pace.askEveryMs,
    retry: false,
  })
  const here = asked !== null && look.data != null && look.data.written !== null && look.data.written !== asked.before
  const gaveUp = asked !== null && !here && look.data != null && look.data.at - asked.since > pace.giveUpMs
  useEffect(() => {
    if (!here && !gaveUp) return
    setAsked(null)
    setLate(gaveUp)
    void client.invalidateQueries({ queryKey: weeklyKeys.all })
  }, [here, gaveUp, client])
  return { busy: make.isPending || asked !== null, late, error: make.error, start: make.mutate }
}

export interface PeopleQuery {
  readonly finding: string
  readonly pattern: string | null
  readonly source: string | null
  readonly page: number
}

export function peopleSearch(q: PeopleQuery): string {
  const params = new URLSearchParams({ finding: q.finding, page: String(q.page) })
  if (q.pattern) params.set("pattern", q.pattern)
  if (q.source) params.set("source", q.source)
  return params.toString()
}

export function useFindingPeople(week: string, q: PeopleQuery) {
  const search = peopleSearch(q)
  return useQuery<FindingPeople>({
    queryKey: weeklyKeys.people(week, search),
    queryFn: ({ signal }) => readData(`${BASE}/${encodeURIComponent(week)}/people?${search}`, { en: "Failed to load the people", he: "לא ניתן לטעון את האנשים." }, { signal }),
    enabled: numbersOn() && q.finding.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** Null asks nothing: the row is closed. */
export function usePersonTimeline(week: string, userId: string | null) {
  return useQuery<Timeline>({
    queryKey: weeklyKeys.timeline(week, userId ?? ""),
    queryFn: ({ signal }) => readData(`${BASE}/${encodeURIComponent(week)}/people/${encodeURIComponent(userId ?? "")}`, { en: "Failed to load what the account did", he: "לא ניתן לטעון מה נעשה בחשבון." }, { signal }),
    enabled: numbersOn() && userId !== null,
    staleTime: 60_000,
  })
}

export interface RunsQuery {
  readonly finding: string
  readonly model: string | null
  readonly kind: string | null
  readonly page: number
}

export function useFindingRuns(week: string, q: RunsQuery) {
  const params = new URLSearchParams({ finding: q.finding, page: String(q.page) })
  if (q.model) params.set("model", q.model)
  if (q.kind) params.set("kind", q.kind)
  const search = params.toString()
  return useQuery<Failures>({
    queryKey: weeklyKeys.runs(week, search),
    queryFn: ({ signal }) => readData(`${BASE}/${encodeURIComponent(week)}/runs?${search}`, { en: "Failed to load the failed runs", he: "לא ניתן לטעון את ההרצות שנכשלו." }, { signal }),
    enabled: numbersOn() && q.finding.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}
