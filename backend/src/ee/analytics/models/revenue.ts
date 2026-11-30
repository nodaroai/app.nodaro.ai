import { round } from "./stats.js"
import { VALUE_CURRENCY, type MoneyEntry } from "./value.js"

/**
 * Recurring revenue and what became of it, from what was really paid: each
 * subscription's paid invoice lines say until when a customer has paid for a
 * plan and what it brings in a month. At the first of every month, each
 * customer's monthly amount is compared with the month before: who is new, who
 * pays more, who pays less, who left and whose payment failed. Pure. Amounts
 * are in the currency's smallest unit.
 *
 * A smaller plan is invoiced only at the next renewal, so between the two
 * Stripe's log of changes says what it brings; a bigger one counts once it was
 * paid for. A plan a code takes all of is in what the price list says and in
 * nothing that was paid.
 */

/** A paid line of a subscription invoice. */
export interface PaidLine {
  /** The Stripe customer: it is the same customer also once the account is gone. */
  readonly customer: string
  readonly subscription: string
  readonly price: string | null
  readonly currency: string
  /** After what was taken off it. */
  readonly amountMinor: number
  /** What was taken off it: a code, a coupon. */
  readonly discountMinor: number
  /** Part of a change of plan: it pays for a piece of a period, so its amount is not the plan's. */
  readonly proration: boolean
  readonly from: string
  readonly to: string
  readonly invoicedAt: string
}

/** How a subscription stands: how it ended, or why it is not being paid, or what it brings. */
export interface SubscriptionEnd {
  readonly subscription: string
  readonly endedAt: string | null
  /** It ended, or is unpaid, because a payment failed. */
  readonly paymentFailed: boolean
  /** Stripe has it running and paid. */
  readonly active: boolean
  /** Its payment is paused: it runs, and brings nothing more than was already paid for it. */
  readonly paused: boolean
  /** Its price now, and what that brings in a month by the price list. */
  readonly price: string | null
  readonly monthlyMinor: number | null
}

/** A subscription was moved to another price. */
export interface PlanChange {
  readonly subscription: string
  readonly at: string
  /** What it brings in a month from then on, by the price list. */
  readonly monthlyMinor: number
}

const DAY_MS = 86_400_000
const DAYS_PER_MONTH = 365.25 / 12

/** A renewal is not paid the moment it begins: Stripe makes its invoice and waits an hour or so. */
const RENEWING_MS = DAY_MS

const daysOf = (line: PaidLine): number => (Date.parse(line.to) - Date.parse(line.from)) / DAY_MS
const wholeMonths = (line: PaidLine): number => Math.max(1, Math.round(daysOf(line) / DAYS_PER_MONTH))
/** By the price list: before what was taken off. */
const listOf = (line: PaidLine): number => line.amountMinor + line.discountMinor

/** What each price brings in a month by the price list, from the lines that pay for whole periods of it (the newest). One buyer's code says nothing of it. */
export function monthlyByPrice(lines: readonly PaidLine[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  for (const line of [...lines].sort((a, b) => Date.parse(a.invoicedAt) - Date.parse(b.invoicedAt))) {
    if (line.proration || line.price === null || listOf(line) <= 0 || daysOf(line) < 5) continue
    out.set(line.price, Math.round(listOf(line) / wholeMonths(line)))
  }
  return out
}

/** The same, and of a price nobody ever paid for whole, what a subscription at it says. */
function pricesOf(lines: readonly PaidLine[], ends: readonly SubscriptionEnd[]): ReadonlyMap<string, number> {
  const own = ends.flatMap((e): [string, number][] => (e.price !== null && (e.monthlyMinor ?? 0) > 0 ? [[e.price, e.monthlyMinor ?? 0]] : []))
  return new Map([...own, ...monthlyByPrice(lines)])
}

/** What a line brings in a month: as it was paid, and by the price list. */
interface Monthly {
  readonly paid: number
  readonly list: number
}

/** A piece of a period costs its share of the price, give or take how long a month is. */
const ABOUT_WHOLE = { from: 0.9, to: 1.15 } as const

/** How much of the price list's price a line was charged at. What a code takes off a piece is in its amount, and not always said. */
function chargedShare(line: PaidLine, known: number | undefined, months: number): number {
  if (line.discountMinor > 0 || known === undefined) return line.amountMinor / listOf(line)
  const share = line.amountMinor / (known * months)
  return share >= ABOUT_WHOLE.from && share <= ABOUT_WHOLE.to ? 1 : share
}

function monthlyOf(line: PaidLine, prices: ReadonlyMap<string, number>): Monthly {
  const known = line.proration && line.price !== null ? prices.get(line.price) : undefined
  const months = line.proration ? Math.max(daysOf(line) / DAYS_PER_MONTH, 1 / DAYS_PER_MONTH) : wholeMonths(line)
  const list = known ?? Math.round(listOf(line) / months)
  return { paid: known === undefined ? Math.round(line.amountMinor / months) : Math.round(known * chargedShare(line, known, months)), list }
}

/** What is left of a plan that was changed to a smaller one; a code comes off that one as it did off the plan. */
function smallerPlan(was: Monthly, change: PlanChange): Monthly {
  const share = was.list > 0 ? Math.min(1, was.paid / was.list) : 1
  return { paid: Math.min(was.paid, Math.round(change.monthlyMinor * share)), list: Math.min(was.list, change.monthlyMinor) }
}

/**
 * The changes of each subscription, the newest first. One that Stripe's log no
 * longer has (it keeps thirty days) is told from the subscription itself: its
 * price is not the one that was last paid for. When it was changed is not
 * known, so it counts for all that was paid for last.
 */
function changesOf(changes: readonly PlanChange[], bySubscription: ReadonlyMap<string, readonly PaidLine[]>, ends: readonly SubscriptionEnd[]): ReadonlyMap<string, readonly PlanChange[]> {
  const out = new Map<string, PlanChange[]>()
  for (const change of changes) out.set(change.subscription, [...(out.get(change.subscription) ?? []), change])
  for (const end of ends) {
    const paid = bySubscription.get(end.subscription)?.[0]
    if (!paid || paid.price === null || end.price === null || end.price === paid.price || end.monthlyMinor === null || end.endedAt !== null) continue
    const known = (out.get(end.subscription) ?? []).some((c) => Date.parse(c.at) > Date.parse(paid.invoicedAt))
    if (known) continue
    const at = new Date(Date.parse(paid.invoicedAt) + 1).toISOString()
    out.set(end.subscription, [...(out.get(end.subscription) ?? []), { subscription: end.subscription, at, monthlyMinor: end.monthlyMinor }])
  }
  for (const list of out.values()) list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return out
}

/** Looks up what each customer brings in a month at any moment. */
export class RecurringRevenue {
  private readonly prices: ReadonlyMap<string, number>
  private readonly bySubscription: ReadonlyMap<string, readonly PaidLine[]>
  private readonly ends: ReadonlyMap<string, SubscriptionEnd>
  private readonly changes: ReadonlyMap<string, readonly PlanChange[]>

  constructor(lines: readonly PaidLine[], ends: readonly SubscriptionEnd[], changes: readonly PlanChange[] = []) {
    const listed = lines.filter((l) => l.currency === VALUE_CURRENCY && l.amountMinor >= 0 && listOf(l) > 0)
    this.prices = pricesOf(listed, ends)
    const groups = new Map<string, PaidLine[]>()
    for (const line of listed) {
      const list = groups.get(line.subscription)
      if (list) list.push(line)
      else groups.set(line.subscription, [line])
    }
    // The newest first: of the lines that cover a moment, the newest says what the plan is.
    for (const list of groups.values()) list.sort((a, b) => Date.parse(b.invoicedAt) - Date.parse(a.invoicedAt) || Date.parse(b.from) - Date.parse(a.from))
    this.bySubscription = groups
    this.ends = new Map(ends.map((e) => [e.subscription, e]))
    this.changes = changesOf(changes, groups, ends)
  }

  /**
   * The line that pays for a moment: the last one to begin before it. An older
   * one that goes on for longer is of a plan that was left (a year that became a
   * month), and pays for nothing any more. Of a subscription that is renewing
   * just then, the line that just ended.
   */
  private lineAt(subscription: string, at: number): PaidLine | null {
    const begun = (this.bySubscription.get(subscription) ?? []).filter((l) => Date.parse(l.from) <= at)
    // The newest first, so of two that began together the one invoiced last is it.
    const last = begun.reduce<PaidLine | null>((best, l) => (best !== null && Date.parse(l.from) <= Date.parse(best.from) ? best : l), null)
    if (last === null || at < Date.parse(last.to)) return last
    const renewing = this.ends.get(subscription)?.active === true && at < Date.parse(last.to) + RENEWING_MS
    return renewing ? last : null
  }

  private subscriptionAt(subscription: string, at: number): { readonly customer: string; readonly monthly: Monthly } | null {
    const endedAt = this.ends.get(subscription)?.endedAt
    if (endedAt && Date.parse(endedAt) <= at) return null
    const line = this.lineAt(subscription, at)
    if (!line) return null
    const paid = monthlyOf(line, this.prices)
    // Changed since it was invoiced: a smaller plan counts at once, a bigger one when it is paid for.
    const change = (this.changes.get(subscription) ?? []).find((c) => Date.parse(c.at) <= at && Date.parse(c.at) > Date.parse(line.invoicedAt))
    return { customer: line.customer, monthly: change ? smallerPlan(paid, change) : paid }
  }

  /** What each paying customer brings in a month, at a moment. */
  at(moment: number): ReadonlyMap<string, number> {
    const out = new Map<string, number>()
    for (const subscription of this.bySubscription.keys()) {
      const found = this.subscriptionAt(subscription, moment)
      if (found && found.monthly.paid > 0) out.set(found.customer, (out.get(found.customer) ?? 0) + found.monthly.paid)
    }
    return out
  }

  /** What all of them bring in a month by the price list, before any code and without those whose payment is paused: what Stripe's own subscriptions say. */
  listAt(moment: number): number {
    const running = [...this.bySubscription.keys()].filter((subscription) => this.ends.get(subscription)?.paused !== true)
    return running.reduce((sum, subscription) => sum + (this.subscriptionAt(subscription, moment)?.monthly.list ?? 0), 0)
  }

  /** Whether a customer ever paid for a plan before a moment. */
  paidBefore(customer: string, moment: number): boolean {
    for (const lines of this.bySubscription.values()) if (lines.some((l) => l.customer === customer && l.amountMinor > 0 && Date.parse(l.from) < moment)) return true
    return false
  }

  /** Whether what a customer had at a moment ended (or is unpaid) because a payment failed. */
  paymentFailed(customer: string, at: number): boolean {
    for (const subscription of this.bySubscription.keys()) {
      if (this.ends.get(subscription)?.paymentFailed && this.subscriptionAt(subscription, at)?.customer === customer) return true
    }
    return false
  }

  /** When the first paid period began; null when nothing was ever paid. */
  firstPaid(): number | null {
    const starts = [...this.bySubscription.values()].flat().filter((l) => l.amountMinor > 0).map((l) => Date.parse(l.from))
    return starts.length > 0 ? Math.min(...starts) : null
  }
}

export interface RevenueMonth {
  /** `YYYY-MM`. */
  readonly month: string
  /** The month is not over: its end is now. */
  readonly open: boolean
  readonly startMinor: number
  readonly newMinor: number
  readonly returnedMinor: number
  readonly expansionMinor: number
  readonly contractionMinor: number
  readonly churnMinor: number
  readonly failedPaymentMinor: number
  readonly endMinor: number
  readonly payersStart: number
  readonly payersEnd: number
  readonly payersLeft: number
  /** Of what last month's customers brought, what they bring now: over 1 when they grew. */
  readonly netRetention: number | null
  /** The same without what grew: never over 1. */
  readonly grossRetention: number | null
}

type Movement = "new" | "returned" | "expansion" | "contraction" | "churn" | "failed"

function movementOf(revenue: RecurringRevenue, customer: string, before: number, after: number, start: number): Movement | null {
  if (before === after) return null
  if (before === 0) return revenue.paidBefore(customer, start) ? "returned" : "new"
  if (after === 0) return revenue.paymentFailed(customer, start) ? "failed" : "churn"
  return after > before ? "expansion" : "contraction"
}

const total = (amounts: Iterable<number>): number => [...amounts].reduce((sum, n) => sum + n, 0)

function monthOf(revenue: RecurringRevenue, month: string, start: number, end: number, open: boolean): RevenueMonth {
  const before = revenue.at(start)
  const after = revenue.at(end)
  const customers = new Set([...before.keys(), ...after.keys()])
  const moved: Record<Movement, number> = { new: 0, returned: 0, expansion: 0, contraction: 0, churn: 0, failed: 0 }
  let left = 0
  for (const customer of customers) {
    const was = before.get(customer) ?? 0
    const is = after.get(customer) ?? 0
    const movement = movementOf(revenue, customer, was, is, start)
    if (movement) moved[movement] += Math.abs(is - was)
    if (was > 0 && is === 0) left += 1
  }
  const startMinor = total(before.values())
  const kept = [...before].reduce((sum, [customer]) => sum + (after.get(customer) ?? 0), 0)
  const keptAtMost = [...before].reduce((sum, [customer, was]) => sum + Math.min(was, after.get(customer) ?? 0), 0)
  return {
    month,
    open,
    startMinor,
    newMinor: moved.new,
    returnedMinor: moved.returned,
    expansionMinor: moved.expansion,
    contractionMinor: moved.contraction,
    churnMinor: moved.churn,
    failedPaymentMinor: moved.failed,
    endMinor: total(after.values()),
    payersStart: before.size,
    payersEnd: after.size,
    payersLeft: left,
    netRetention: startMinor > 0 ? round(kept / startMinor, 4) : null,
    grossRetention: startMinor > 0 ? round(keptAtMost / startMinor, 4) : null,
  }
}

const monthStart = (at: number, offset = 0): number => {
  const d = new Date(at)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)
}

/** Month after month from the first paid plan until now, oldest first. */
export function revenueMonths(revenue: RecurringRevenue, now: number): readonly RevenueMonth[] {
  const first = revenue.firstPaid()
  if (first === null) return []
  const out: RevenueMonth[] = []
  for (let start = monthStart(first); start <= now; start = monthStart(start, 1)) {
    const next = monthStart(start, 1)
    const open = next > now
    out.push(monthOf(revenue, new Date(start).toISOString().slice(0, 7), start, open ? now : next, open))
  }
  return out
}

/** A month's movements must add up: what it started with, plus and minus, is what it ended with. */
export const addsUp = (m: RevenueMonth): boolean =>
  m.startMinor + m.newMinor + m.returnedMinor + m.expansionMinor - m.contractionMinor - m.churnMinor - m.failedPaymentMinor === m.endMinor

export interface MoneyMonth {
  readonly month: string
  readonly currency: string
  readonly paymentsMinor: number
  readonly returnedMinor: number
  readonly disputedMinor: number
  readonly feesMinor: number
  readonly netMinor: number
  readonly payments: number
}

/** What came in, went back and was taken, month by month and currency by currency, oldest first. Payouts to the bank are not in it. */
export function moneyMonths(entries: readonly MoneyEntry[]): readonly MoneyMonth[] {
  const groups = new Map<string, MoneyEntry[]>()
  for (const e of entries) {
    const key = `${e.at.slice(0, 7)} ${e.currency}`
    const list = groups.get(key)
    if (list) list.push(e)
    else groups.set(key, [e])
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => {
      const [month = "", currency = ""] = key.split(" ")
      const gross = (kind: MoneyEntry["kind"]) => list.filter((e) => e.kind === kind).reduce((sum, e) => sum + e.grossMinor, 0)
      return {
        month,
        currency,
        paymentsMinor: gross("payment"),
        returnedMinor: 0 - gross("refund"),
        disputedMinor: 0 - gross("dispute"),
        feesMinor: list.reduce((sum, e) => sum + e.feeMinor, 0) - gross("other"),
        netMinor: list.reduce((sum, e) => sum + e.netMinor, 0),
        payments: list.filter((e) => e.kind === "payment" && e.grossMinor > 0).length,
      }
    })
}
