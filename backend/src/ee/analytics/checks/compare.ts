import { round } from "../models/stats.js"
import type { Results } from "../compute.js"

/** Each number held to something outside itself. Pure: what was read comes in, what the check says goes out. */

export interface Check {
  /** What is checked: one of CHECK_NAMES. */
  readonly name: CheckName
  /** `2026-11`, or `now`. */
  readonly period: string
  /** Null: it cannot be told yet. */
  readonly ok: boolean | null
  readonly ours: number | null
  readonly theirs: number | null
  readonly detail: Readonly<Record<string, unknown>>
}

export const CHECK_NAMES = ["revenue", "payments", "recurring", "model-cost", "cost-agrees", "old-credits", "risk"] as const
export type CheckName = (typeof CHECK_NAMES)[number]

// ── Every payment Stripe took is in the app ─────────────────────────────────
export interface PaidCharge {
  readonly id: string
  readonly paymentIntent: string | null
  readonly amountMinor: number
  readonly at: string
}

export interface PaymentsInput {
  /** Payments that stayed: one given back whole bought nothing, so the app has no row of it. */
  readonly charges: readonly PaidCharge[]
  /** The invoice each payment intent paid. */
  readonly invoiceOf: ReadonlyMap<string, string>
  /** The Stripe ids the app's payment rows hold. */
  readonly appIds: ReadonlySet<string>
  /** How many days back the payments are. */
  readonly days: number
}

/** Examples named in a check's detail: Stripe ids, never a person. */
const EXAMPLES = 20

/** The app writes a payment some moments after the provider has it: one that is newer than this may not be written yet. */
export const BEING_WRITTEN_MS = 3_600_000

export function checkPayments({ charges, invoiceOf, appIds, days }: PaymentsInput): Check {
  const known = (c: PaidCharge): boolean => {
    const invoice = c.paymentIntent === null ? undefined : invoiceOf.get(c.paymentIntent)
    return [c.id, c.paymentIntent, invoice].some((id) => id !== null && id !== undefined && appIds.has(id))
  }
  const missing = charges.filter((c) => !known(c))
  const dollars = (list: readonly PaidCharge[]) => round(list.reduce((sum, c) => sum + c.amountMinor, 0) / 100, 2)
  return {
    name: "payments",
    period: "now",
    ok: charges.length === 0 ? null : missing.length === 0,
    ours: charges.length - missing.length,
    theirs: charges.length,
    detail: { days, missing: missing.length, missingUsd: dollars(missing), examples: missing.slice(0, EXAMPLES).map((c) => c.id) },
  }
}

// ── Recurring revenue, from what was paid and from what is running ───────────
/** A difference this small is rounding of yearly prices over twelve. */
const ROUNDING_MINOR = 100

export function checkRecurring(revenue: Results["revenue"]): Check {
  const now = revenue.months[revenue.months.length - 1]
  if (!now) return { name: "recurring", period: "now", ok: null, ours: null, theirs: null, detail: { why: "nothing was paid for yet" } }
  if (revenue.listMonthlyMinor === null) {
    return { name: "recurring", period: "now", ok: null, ours: null, theirs: round(revenue.liveMonthlyMinor / 100, 2), detail: { why: "the invoices were not read since the plans were" } }
  }
  // Both by the price list: what a code takes off is in what came in, and Stripe's subscriptions do not say it.
  const difference = revenue.listMonthlyMinor - revenue.liveMonthlyMinor
  return {
    name: "recurring",
    period: "now",
    ok: Math.abs(difference) <= ROUNDING_MINOR,
    ours: round(revenue.listMonthlyMinor / 100, 2),
    theirs: round(revenue.liveMonthlyMinor / 100, 2),
    detail: { differenceUsd: round(difference / 100, 2), afterCodesUsd: round(now.endMinor / 100, 2) },
  }
}

// ── What the models cost, and what the providers invoiced ────────────────────
export interface LaneCost {
  readonly lane: string
  readonly usd: number
}

/** A gap over this share of the invoice must be explained. */
const COST_GAP = 0.02

export function checkModelCost(month: string, ours: readonly LaneCost[], invoices: readonly LaneCost[]): Check {
  const cost = new Map(ours.map((c) => [c.lane, c.usd]))
  const lanes = [...invoices].sort((a, b) => b.usd - a.usd).map(({ lane, usd }) => {
    const counted = round(cost.get(lane) ?? 0, 2)
    return { lane, ours: counted, invoice: usd, gap: round(counted - usd, 2), ok: Math.abs(counted - usd) <= Math.max(1, usd * COST_GAP) }
  })
  const invoiced = new Set(invoices.map((i) => i.lane))
  const without = ours.filter((c) => !invoiced.has(c.lane) && c.usd >= 1).map((c) => ({ lane: c.lane, ours: round(c.usd, 2) }))
  return {
    name: "model-cost",
    period: month,
    ok: lanes.length === 0 ? null : lanes.every((l) => l.ok),
    ours: round(lanes.reduce((sum, l) => sum + l.ours, 0), 2),
    theirs: lanes.length === 0 ? null : round(lanes.reduce((sum, l) => sum + l.invoice, 0), 2),
    detail: { lanes, without },
  }
}

/** The accounts' days and the models' days count the same runs two ways; a run whose account is gone is in the second only. */
export function checkCostAgrees(accountDaysUsd: number, modelDaysUsd: number, withoutAccountUsd: number): Check {
  const ours = round(accountDaysUsd, 2)
  const theirs = round(modelDaysUsd, 2)
  return { name: "cost-agrees", period: "28 days", ok: Math.abs(ours - theirs) <= 0.05, ours, theirs, detail: { withoutAccountUsd: round(withoutAccountUsd, 2) } }
}

// ── Credits from before the unit change ──────────────────────────────────────
export interface CreditUnitSums {
  /** The moment the unit changed; null where it never did. */
  readonly changedAt: string | null
  /** What runs used by the ledger before it, as stored. */
  readonly ledgerUsed: number
  /** What was held for the same runs, which the change did rewrite. */
  readonly held: number
}

const UNIT_FACTOR = 10
const UNIT_GAP = 0.1

/** The old ledger rows times ten must come to about what was held for the same runs. */
export function checkOldCredits(sums: CreditUnitSums): Check {
  if (sums.changedAt === null || sums.held === 0) return { name: "old-credits", period: "before", ok: null, ours: null, theirs: null, detail: { why: "the unit never changed here" } }
  const ours = sums.ledgerUsed * UNIT_FACTOR
  return { name: "old-credits", period: "before", ok: Math.abs(ours - sums.held) <= sums.held * UNIT_GAP, ours, theirs: sums.held, detail: { changedAt: sums.changedAt } }
}

// ── The risk of leaving is real ──────────────────────────────────────────────
export function checkRiskHolds(risk: Results["risk"]): Check {
  const { a, b, difference, p } = risk.highAgainstRest
  return {
    name: "risk",
    period: "now",
    ok: risk.holds,
    ours: a.share === null ? null : round(a.share, 4),
    theirs: b.share === null ? null : round(b.share, 4),
    detail: { high: a.of, rest: b.of, difference: difference === null ? null : round(difference, 4), chance: p === null ? null : round(p, 6), bands: risk.bands },
  }
}
