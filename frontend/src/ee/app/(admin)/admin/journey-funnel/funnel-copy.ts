import type { AccountStep, AccountStepKey, Coverage, FunnelStepKey, MarkCoverage, Measured } from "@/ee/components/admin/journey/types"

export const STEP_LABELS: Readonly<Record<FunnelStepKey, string>> = {
  visitors: "Visited the site",
  signed_up: "Signed up",
  credits_claimed: "Took the free credits",
  first_generation: "Made a first video or image",
  checkout_started: "Opened checkout",
  paid: "Paid",
}

/** The verb of the sentence under a step: "8 of 100 signed up". */
export const STEP_VERBS: Readonly<Record<FunnelStepKey, string>> = {
  visitors: "visited",
  signed_up: "signed up",
  credits_claimed: "took the free credits",
  first_generation: "made something",
  checkout_started: "opened checkout",
  paid: "paid",
}

/** What the biggest drop means, in words. */
export const DROP_TEXT: Readonly<Record<FunnelStepKey, string>> = {
  visitors: "",
  signed_up: "Most visitors leave without signing up.",
  credits_claimed: "Many people sign up and never take the free credits.",
  first_generation: "Most people take the free credits and leave without making anything.",
  checkout_started: "People make things but do not go on to checkout.",
  paid: "People open checkout and do not finish paying.",
}

export const DROP_AFTER: Readonly<Record<FunnelStepKey, string>> = {
  visitors: "after the first visit",
  signed_up: "after signing up",
  credits_claimed: "after the free credits",
  first_generation: "after the first generation",
  checkout_started: "at checkout",
  paid: "after paying",
}

/**
 * Each bar's width in percent: narrowing with the step's share of the first
 * (on a square-root scale, so small steps stay readable), never narrower than a
 * label needs, and never wider than the last whole bar above it. `whole` says
 * which bars are counted over the whole range (all, by default): a partial bar
 * is drawn from its own count but narrows nothing after it, since its count
 * covers fewer days than theirs.
 */
export function barWidths(counts: readonly number[], minPercent = 22, whole?: readonly boolean[]): number[] {
  const top = counts[0] ?? 0
  return counts.reduce<{ widths: number[]; cap: number }>(
    ({ widths, cap }, count, i) => {
      const share = top > 0 ? Math.sqrt(Math.min(1, count / top)) : i === 0 ? 1 : 0
      const width = i === 0 ? 100 : Math.min(cap, Math.max(minPercent, Math.round(share * 100)))
      const isWhole = whole?.[i] ?? true
      return { widths: [...widths, width], cap: isWhole ? width : cap }
    },
    { widths: [], cap: 100 },
  ).widths
}

/** "x2 on the period before", "+40% on the period before". */
export function growthText(ratio: number): string {
  if (ratio >= 2) return `${Math.round(ratio * 10) / 10}x the period before`
  return `+${Math.round((ratio - 1) * 100)}% on the period before`
}

/** A day as the date input wants it (yyyy-mm-dd), in the browser's own calendar. */
export function inputDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The range of two date inputs, both days included, as the route's from/to instants. */
export function rangeOfDays(fromDay: string, toDay: string): { from: string; to: string } | null {
  const from = new Date(`${fromDay}T00:00:00`)
  const to = new Date(`${toDay}T00:00:00`)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1)
  if (end.getTime() <= from.getTime()) return null
  return { from: from.toISOString(), to: end.toISOString() }
}

export const ACCOUNT_STEP_LABELS: Readonly<Record<AccountStepKey, string>> = {
  signed_up: "Signed up",
  credits_granted: "Got the free credits",
  first_generation: "Made a first video or image",
  pricing_opened: "Opened pricing",
  checkout_started: "Opened checkout",
  paid: "Paid",
}

export const ACCOUNT_DROP_AFTER: Readonly<Record<AccountStepKey, string>> = {
  signed_up: "after signing up",
  credits_granted: "after the free credits",
  first_generation: "after the first video or image",
  pricing_opened: "after opening pricing",
  checkout_started: "at checkout",
  paid: "after paying",
}

export interface AccountStepRow {
  readonly step: AccountStep
  /** As the server decided it: only a step counted over the whole range is compared with another. */
  readonly coverage: Coverage
  /** 0–1: the share of the last step counted in full before it; null for the first step, one not counted in full, or after nobody. */
  readonly rate: number | null
  /** The count the bar is drawn from: its own, on the same scale as the others (0 for a step not measured yet). */
  readonly barCount: number
}

/**
 * The bars, by the server's coverage of each step, so they and the biggest drop
 * (accountDropOf in backend/src/ee/journey/account-funnel.ts) never disagree: a
 * step not counted over the whole range gets no rate, and the step after it is
 * rated on the last step counted in full.
 */
export function accountStepRows(steps: readonly AccountStep[]): AccountStepRow[] {
  return steps.reduce<{ rows: AccountStepRow[]; before: AccountStep | null }>(
    ({ rows, before }, step) => {
      const whole = step.coverage === "whole"
      const rate = !whole || !before || before.count <= 0 ? null : Math.min(1, step.count / before.count)
      const barCount = step.coverage === "none" ? 0 : step.count
      return { rows: [...rows, { step, coverage: step.coverage, rate, barCount }], before: whole ? step : before }
    },
    { rows: [], before: null },
  ).rows
}

const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" })

/** An instant as "29 Nov 2026" (UTC). */
export const dayLabel = (iso: string): string => {
  const at = Date.parse(iso)
  return Number.isFinite(at) ? day.format(new Date(at)) : iso
}

/** What a number does not cover, in words; null when it covers the whole range. */
export function coverageText(m: Measured): string | null {
  switch (m.coverage) {
    case "whole":
      return null
    case "since":
      return m.measuredFrom ? `counted since ${dayLabel(m.measuredFrom)}` : "counted only from some day in the range"
    case "none":
      return "not measured yet"
    case "unknown":
      return "since when is not known right now"
  }
}

/** "79% of the step before"; under 1% keeps one decimal so a few never read as none. */
export function rateText(rate: number): string {
  const percent = rate * 100
  const shown = percent > 0 && percent < 1 ? percent.toFixed(1) : String(Math.round(percent))
  return `${shown}% of the step before`
}

/** A sign-up week's Monday (YYYY-MM-DD) as "23 Nov 2026". */
export const weekLabel = (week: string): string => {
  const at = Date.parse(`${week}T00:00:00Z`)
  return Number.isFinite(at) ? day.format(new Date(at)) : week
}

/** From when a visitor step is counted, in words; null when it covers the whole range. */
export function markNote(m: MarkCoverage): string | null {
  switch (m.coverage) {
    case "whole":
      return null
    case "since":
      return m.countedFrom ? `counted since ${dayLabel(m.countedFrom)}` : "counted only from some day in the range"
    case "later":
      return m.countedFrom ? `not counted in this range (counted since ${dayLabel(m.countedFrom)})` : "not counted in this range"
    case "none":
      return "not counted yet"
    case "unknown":
      return "since when is not known right now"
  }
}
