import type { FunnelStepKey } from "@/ee/components/admin/journey/types"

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
 * Each bar's width in percent: narrowing with the step's share of visitors
 * (on a square-root scale, so small steps stay readable), never wider than
 * the bar above it, never narrower than a label needs.
 */
export function barWidths(counts: readonly number[], minPercent = 22): number[] {
  const top = counts[0] ?? 0
  return counts.reduce<number[]>((widths, count, i) => {
    const share = top > 0 ? Math.sqrt(Math.min(1, count / top)) : i === 0 ? 1 : 0
    const width = Math.max(minPercent, Math.round(share * 100))
    const capped = i === 0 ? 100 : Math.min(widths[i - 1]!, width)
    return [...widths, capped]
  }, [])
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
