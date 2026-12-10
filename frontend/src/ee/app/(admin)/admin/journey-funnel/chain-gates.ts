import type { AccountChainView, AccountStepKey, SiteStepsDays, SiteStepsView, UniquePeriod } from "@/ee/components/admin/journey/types"
import type { MarkCoverage } from "@/ee/components/admin/journey/types"
import { ACCOUNT_STEP_LABELS, coverageText, dayAfter, dayLabel, markNote, reasonList, SIGNIN_ERRORS, SIGNIN_REASONS, SIGNIN_WAYS } from "./funnel-copy"

/**
 * The gates of the whole path, in order: the visitors counted without cookies,
 * the accounts that signed in, and the account chain from sign-up to payment.
 * Pure: what each gate counts, in which unit, and what share it is of another.
 */
export type GateKey = "visitors" | "different_visitors" | "signin_shown" | "signin_not_tried" | "signin_tried" | "signin_error" | "signed_in" | AccountStepKey

/** What a gate counts. Two gates of different units have no exact share of each other. */
export type GateUnit = "visitor-days" | "browsers" | "accounts"

export interface Gate {
  readonly key: GateKey
  readonly label: string
  readonly unit: GateUnit
  /** Null when the gate has no number for these days. */
  readonly count: number | null
  /** What the number does not cover, or what sits beside it. */
  readonly note: string | null
  /** Counted over every day picked: only such a gate is set against another. */
  readonly whole: boolean
  /**
   * Beside the path, not a step of it: no step is measured against it. The
   * people who saw the sign-in window either signed in to an account they
   * had or signed up, so both are set against the window, never one against
   * the other.
   */
  readonly aside?: boolean
  /** A gate beside the path that still has a share of the step before it. */
  readonly sharesStepBefore?: boolean
  /**
   * A part of the step before it, in that step's own unit (what the people who
   * saw the sign-in window did there): numbered under that step ("3a"), a
   * share of it, and never taken off it for the step after.
   */
  readonly detail?: boolean
}

export const GATE_ORDER: readonly GateKey[] = [
  "visitors",
  "different_visitors",
  "signin_shown",
  "signin_not_tried",
  "signin_tried",
  "signin_error",
  "signed_in",
  "signed_up",
  "credits_granted",
  "first_generation",
  "pricing_opened",
  "checkout_started",
  "paid",
]

const CHAIN_LABELS: Readonly<Record<AccountStepKey, string>> = {
  ...ACCOUNT_STEP_LABELS,
  signed_up: "Signed up (new accounts)",
  first_generation: "Then made a first video or image",
  pricing_opened: "Then opened pricing",
  checkout_started: "Then opened checkout",
  paid: "Then paid",
}

/** The last UTC day of the month a day is in (YYYY-MM-DD). */
function monthEnd(day: string): string {
  const at = new Date(`${day}T00:00:00.000Z`)
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
}

/** The week or month the days picked are exactly: a count of different browsers exists for no other range. */
export function wholePeriodOf(periods: readonly UniquePeriod[], days: SiteStepsDays): UniquePeriod | null {
  return (
    periods.find((p) => p.start === days.fromDay && days.toDay === (p.period === "week" ? dayAfter(p.start, 6) : monthEnd(p.start))) ?? null
  )
}

function differentVisitors(site: SiteStepsView | null, days: SiteStepsDays): Pick<Gate, "count" | "note" | "whole"> {
  const unique = site?.unique
  if (!unique) return { count: null, note: "cannot be read right now", whole: false }
  if (!unique.periods.some((p) => p.visitors !== null)) {
    return { count: null, note: "not counted: the setting site_steps_unique_periods is off", whole: false }
  }
  const period = wholePeriodOf(unique.periods, days)
  if (!period) return { count: null, note: "counted per whole UTC week (Monday to Sunday) or month: pick one to see it here", whole: false }
  if (period.visitors === null) return { count: null, note: "not counted in these days", whole: false }
  return {
    count: period.visitors,
    note: period.visitorsFrom ? `counted since ${dayLabel(period.visitorsFrom)}` : null,
    whole: period.visitorsFrom === null,
  }
}

function signedIn(site: SiteStepsView | null, days: SiteStepsDays): Pick<Gate, "count" | "note" | "whole"> {
  const unique = site?.unique
  if (!unique) return { count: null, note: "cannot be read right now", whole: false }
  if (unique.accountsFrom === null) return { count: null, note: "not recorded yet", whole: false }
  const whole = unique.accountsFrom <= days.fromDay
  // Only the accounts that existed before these days: the new ones are the row below, so the two rows add up.
  const what = "accounts that signed up before these days and used a site signed in on them"
  return { count: unique.range.returning, note: whole ? what : `${what}; recorded since ${dayLabel(unique.accountsFrom)}`, whole }
}

const joined = (...parts: ReadonlyArray<string | null>): string | null => parts.filter((p): p is string => Boolean(p)).join("; ") || null

/**
 * What the people who saw the sign-in window did there, in the window's own
 * unit: did not try (the window less the tries: a browser that closed its tab
 * says nothing, so the subtraction is the solid number and what the pages saw
 * closing is beside it), tried, and tried and got an error. Counted only since
 * the pages send it; before that day there is no number.
 */
function signInOutcomeGates(site: SiteStepsView | null, c: Readonly<Record<string, MarkCoverage>> | undefined): Gate[] {
  const base = { unit: "visitor-days", aside: true, sharesStepBefore: true, detail: true } as const
  const outcomes = site?.signInOutcomes
  const triedCoverage = c?.signin_tried
  if (!site || !outcomes || !triedCoverage) {
    const note = site ? "not counted yet" : "cannot be read right now"
    return [
      { ...base, key: "signin_not_tried", label: "Did not try to sign in", count: null, note, whole: false },
      { ...base, key: "signin_tried", label: "Tried to sign in", count: null, note, whole: false },
      { ...base, key: "signin_error", label: "Tried and got an error", count: null, note, whole: false },
    ]
  }
  const counted = triedCoverage.coverage === "whole" || triedCoverage.coverage === "since"
  const whole = triedCoverage.coverage === "whole" && c?.signin_shown?.coverage === "whole"
  const since = markNote(triedCoverage)
  const closedBy = reasonList(outcomes.closedBy, SIGNIN_REASONS)
  const seenClosing = outcomes.closed > 0 ? `${outcomes.closed.toLocaleString("en-US")} of them were seen closing the window${closedBy ? ` (offered by: ${closedBy})` : ""}; the rest left the page` : null
  return [
    {
      ...base,
      key: "signin_not_tried",
      label: "Did not try to sign in",
      // Only over days the tries are counted on every one of: the window of an earlier day has no tries to take off.
      count: triedCoverage.coverage === "whole" ? Math.max(0, site.reachedSignIn - outcomes.tried) : null,
      note: joined(triedCoverage.coverage === "whole" ? "the window less the tries" : null, counted ? seenClosing : null, since),
      whole,
    },
    { ...base, key: "signin_tried", label: "Tried to sign in", count: counted ? outcomes.tried : null, note: joined(counted ? reasonList(outcomes.triedBy, SIGNIN_WAYS) : null, since), whole },
    {
      ...base,
      key: "signin_error",
      label: "Tried and got an error",
      count: counted ? outcomes.errors : null,
      note: joined(counted ? "also counted in the tries, also when a later try worked" : null, counted ? reasonList(outcomes.errorsBy, SIGNIN_ERRORS) : null, since),
      whole,
    },
  ]
}

/** Every gate of the path for the days picked. `site` is null while the visitor counts cannot be read. */
export function gatesOf(site: SiteStepsView | null, chain: AccountChainView, days: SiteStepsDays): Gate[] {
  const c = site?.markCoverage
  const unread = "cannot be read right now"
  const visitorGates: Gate[] = [
    {
      key: "visitors",
      label: "Visitors",
      unit: "visitor-days",
      count: site ? site.visitors : null,
      note: c ? markNote(c.visit) : unread,
      whole: c?.visit.coverage === "whole",
    },
    { key: "different_visitors", label: "Different visitors", unit: "browsers", aside: true, ...differentVisitors(site, days) },
    {
      key: "signin_shown",
      label: "Saw the sign-in window",
      unit: "visitor-days",
      count: site ? site.reachedSignIn : null,
      note: c ? markNote(c.signin_shown) : unread,
      whole: c?.signin_shown.coverage === "whole",
    },
    ...signInOutcomeGates(site, c),
    { key: "signed_in", label: "Signed in to an account they had", unit: "accounts", aside: true, sharesStepBefore: true, ...signedIn(site, days) },
  ]
  const accountGates = chain.steps.map((step): Gate => ({
    key: step.key,
    label: CHAIN_LABELS[step.key],
    unit: "accounts",
    count: step.coverage === "none" ? null : step.count,
    note: coverageText(step),
    whole: step.coverage === "whole",
  }))
  return [...visitorGates, ...accountGates]
}

/** What each gate's percentage is taken of: the gate before it, or one gate for all. */
export type PercentMode = { readonly kind: "step" } | { readonly kind: "pivot"; readonly pivot: GateKey }

export interface GateRow {
  readonly gate: Gate
  /** 0 and up (a share of another unit can pass 1); null when there is nothing to set it against. */
  readonly share: number | null
  /** The gate the share is of. */
  readonly of: Gate | null
  /** A gate beside the path taken off `of` first: the share is of what is left of it. */
  readonly less: Gate | null
  /** The two are in different units: an estimate, not a share of the same people. */
  readonly approximate: boolean
}

const comparable = (g: Gate): g is Gate & { count: number } => g.whole && g.count !== null

/** Each gate's number as shown: the steps count up, and a part of a step takes its step's number and a letter ("3a"). */
export function gateNumbers(gates: readonly Gate[]): string[] {
  let step = 0
  let part = 0
  return gates.map((gate) => {
    if (gate.detail && step > 0) return `${step}${String.fromCharCode(97 + part++)}`
    step += 1
    part = 0
    return String(step)
  })
}


/**
 * Each gate with its share. In `step` mode a gate is set against the last step
 * of the path before it that is counted over every day picked. A gate beside
 * the path is never a base; one that has a share of the step before it (the
 * accounts that came back, of the people who saw the sign-in window) is taken
 * off that step for the step after, so the new accounts are set against the
 * people who saw the window and did not sign in to an account they had. In
 * `pivot` mode every gate from the pivot down is set against the pivot. A gate
 * with no number, or one not counted over every day, gets no share, is never a
 * base and is never taken off one. A part of a step (`detail`) is a share of
 * it and nothing more.
 */

export function gateRows(gates: readonly Gate[], mode: PercentMode): GateRow[] {
  type Counted = Gate & { count: number }
  const pivotAt = mode.kind === "pivot" ? gates.findIndex((g) => g.key === mode.pivot) : -1
  return gates.reduce<{ rows: GateRow[]; before: Counted | null; beside: Counted | null; lastStep: Gate | null }>(
    ({ rows, before, beside, lastStep }, gate, i) => {
      const base = mode.kind === "step" ? (gate.aside && !gate.sharesStepBefore ? null : before) : pivotAt >= 0 && i >= pivotAt && comparable(gates[pivotAt]!) ? (gates[pivotAt] as Counted) : null
      const less = mode.kind === "step" && !gate.aside ? beside : null
      const left = base ? base.count - (less?.count ?? 0) : 0
      const share = base && left > 0 && comparable(gate) ? gate.count / left : null
      const row: GateRow = {
        gate,
        share,
        of: share === null ? null : base,
        less: share === null ? null : less,
        approximate: share !== null && base !== null && (base.unit !== gate.unit || (less !== null && less.unit !== base.unit)),
      }
      const counted = comparable(gate) && gate.count > 0
      if (!gate.aside) return { rows: [...rows, row], before: counted ? gate : before, beside: counted ? null : beside, lastStep: gate }
      // Taken off the step before only when that step is the one this gate is a share of.
      const takenOff = gate.sharesStepBefore && !gate.detail && counted && before !== null && before === lastStep
      return { rows: [...rows, row], before, beside: takenOff ? gate : beside, lastStep }
    },
    { rows: [], before: null, beside: null, lastStep: null },
  ).rows
}

/** "41%", "0.4%", "≈ 16%": under 1% keeps one decimal so a few never read as none. */
export function shareText(row: Pick<GateRow, "share" | "approximate">): string {
  if (row.share === null) return "—"
  const percent = row.share * 100
  const shown = percent > 0 && percent < 1 ? percent.toFixed(1) : String(Math.round(percent))
  return `${row.approximate ? "≈ " : ""}${shown}%`
}
