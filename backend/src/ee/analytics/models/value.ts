import { dayNumber, dayOf, type Customer } from "../facts/types.js"
import { round } from "./stats.js"

/**
 * What a customer is worth, and what a source of customers is worth: the money
 * that stayed (payments, less what was returned, disputed and taken by the
 * payment provider) less what their runs cost, against what it cost to bring
 * them. Pure. Money is in the smallest unit of one currency; cost in dollars,
 * so a deployment paid in another currency gets no value, never a wrong one.
 */

/** One movement of money, as Stripe's balance has it. */
export interface MoneyEntry {
  /** The account it is of; null when the account is gone or it is nobody's. */
  readonly customerId: string | null
  readonly at: string
  readonly kind: "payment" | "refund" | "dispute" | "other"
  readonly currency: string
  readonly grossMinor: number
  readonly feeMinor: number
  readonly netMinor: number
}

export const VALUE_CURRENCY = "usd"
const MINOR = 100

export interface CustomerValue {
  readonly id: string
  readonly source: string
  readonly signedUpOn: string
  /** Dollars. */
  readonly paid: number
  readonly returned: number
  readonly fees: number
  readonly net: number
  readonly cost: number
  /** What stayed after everything. */
  readonly value: number
  readonly payments: number
  readonly firstPaidOn: string | null
  readonly lastPaidOn: string | null
  /** Until when what it paid lasts: a plan's end, or a month after a payment. */
  readonly paidUntil: string | null
}

const dollars = (minor: number): number => round(minor / MINOR, 2)

/** A payment buys a month, whatever was bought. */
const PAYMENT_DAYS = 30

function paidUntilOf(lastPaidOn: string | null, plan: string | null): string | null {
  if (lastPaidOn === null) return null
  const month = dayOf(dayNumber(lastPaidOn) + PAYMENT_DAYS)
  return plan !== null && plan > month ? plan : month
}

function valueOf(customer: Customer, entries: readonly MoneyEntry[], cost: number, plan: string | null): CustomerValue {
  const inDollars = entries.filter((e) => e.currency === VALUE_CURRENCY)
  const of = (kind: MoneyEntry["kind"]) => inDollars.filter((e) => e.kind === kind)
  const gross = (list: readonly MoneyEntry[]) => list.reduce((sum, e) => sum + e.grossMinor, 0)
  const payments = of("payment").filter((e) => e.grossMinor > 0).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const net = dollars(inDollars.reduce((sum, e) => sum + e.netMinor, 0))
  const lastPaidOn = payments[payments.length - 1]?.at.slice(0, 10) ?? null
  return {
    id: customer.id,
    source: customer.source,
    signedUpOn: customer.createdAt.slice(0, 10),
    paid: dollars(gross(payments)),
    returned: dollars(-(gross(of("refund")) + gross(of("dispute")))),
    fees: dollars(inDollars.reduce((sum, e) => sum + e.feeMinor, 0)),
    net,
    cost: round(cost, 2),
    value: round(net - cost, 2),
    payments: payments.length,
    firstPaidOn: payments[0]?.at.slice(0, 10) ?? null,
    lastPaidOn,
    paidUntil: paidUntilOf(lastPaidOn, plan),
  }
}

export interface ValueInput {
  readonly customers: readonly Customer[]
  readonly money: readonly MoneyEntry[]
  /** What each account's runs cost, in dollars. */
  readonly costs: ReadonlyMap<string, number>
  /** Until when each has paid for a plan, as a day. */
  readonly paidUntil: ReadonlyMap<string, string>
}

export function customerValues(input: ValueInput): readonly CustomerValue[] {
  const byCustomer = new Map<string, MoneyEntry[]>()
  for (const e of input.money) {
    if (e.customerId === null) continue
    const list = byCustomer.get(e.customerId)
    if (list) list.push(e)
    else byCustomer.set(e.customerId, [e])
  }
  return input.customers.map((c) => valueOf(c, byCustomer.get(c.id) ?? [], input.costs.get(c.id) ?? 0, input.paidUntil.get(c.id) ?? null))
}

/** What was spent on a source in a month, as an admin entered it. */
export interface Spend {
  readonly source: string
  /** `YYYY-MM`. */
  readonly month: string
  readonly usd: number
}

export interface SourceValue {
  readonly source: string
  readonly signedUp: number
  readonly payers: number
  readonly paid: number
  readonly net: number
  /** What all its accounts' runs cost: the payers' and the free ones'. */
  readonly cost: number
  readonly payersCost: number
  readonly freeCost: number
  readonly value: number
  readonly valuePerSignup: number | null
  readonly valuePerPayer: number | null
  /** What one payer left behind after their own runs. */
  readonly marginPerPayer: number | null
  /** What was spent to bring them; null when nothing was entered for it. */
  readonly spend: number | null
  /** Who of them signed up in a month money was spent in, and paid. */
  readonly payersOfSpend: number
  /** What one new payer cost: the spend, over who signed up in its months and paid; null without either. */
  readonly costPerPayer: number | null
  /** Months of paying until what a payer leaves behind has paid for bringing them; null when it cannot be said, or never at this rate. */
  readonly paybackMonths: number | null
  /** A payer leaves nothing behind, or they all stopped before it came back. */
  readonly neverPaysBack: boolean
}

const DAYS_PER_MONTH = 365.25 / 12

/** How long each payer was one, in months, until today or until what they paid for ran out: at least one, since a payment buys a month. */
function payerMonths(payers: readonly CustomerValue[], today: string): number {
  return payers.reduce((sum, p) => {
    const until = p.paidUntil !== null && p.paidUntil < today ? p.paidUntil : today
    return sum + Math.max(1, (dayNumber(until) - dayNumber(p.firstPaidOn ?? until)) / DAYS_PER_MONTH)
  }, 0)
}

/** What was spent on a source, and the months it was spent in. */
interface Spent {
  readonly usd: number
  readonly months: ReadonlySet<string>
}

function sourceValue(source: string, people: readonly CustomerValue[], spent: Spent | null, today: string): SourceValue {
  const payers = people.filter((p) => p.payments > 0)
  const add = (of: (p: CustomerValue) => number, list: readonly CustomerValue[] = people) => round(list.reduce((sum, p) => sum + of(p), 0), 2)
  const value = add((p) => p.value)
  const spend = spent?.usd ?? null
  // Money spent in November did not bring who signed up in March.
  const payersOfSpend = payers.filter((p) => spent?.months.has(p.signedUpOn.slice(0, 7))).length
  const costPerPayer = spend !== null && spend > 0 && payersOfSpend > 0 ? round(spend / payersOfSpend, 2) : null
  // What the payers themselves leave behind: what free accounts cost is part of bringing payers, not of one payer's month.
  const left = add((p) => p.value, payers)
  const perPayerMonth = payers.length > 0 ? left / payerMonths(payers, today) : null
  const anyPaysNow = payers.some((p) => p.paidUntil !== null && p.paidUntil >= today)
  const neverPaysBack = costPerPayer !== null && perPayerMonth !== null && (perPayerMonth <= 0 || (!anyPaysNow && left / payers.length < costPerPayer))
  const cost = add((p) => p.cost)
  const payersCost = add((p) => p.cost, payers)
  return {
    source,
    signedUp: people.length,
    payers: payers.length,
    paid: add((p) => p.paid),
    net: add((p) => p.net),
    cost,
    payersCost,
    freeCost: round(cost - payersCost, 2),
    value,
    valuePerSignup: people.length > 0 ? round(value / people.length, 2) : null,
    valuePerPayer: payers.length > 0 ? round(value / payers.length, 2) : null,
    marginPerPayer: payers.length > 0 ? round(add((p) => p.value, payers) / payers.length, 2) : null,
    spend: spend === null ? null : round(spend, 2),
    payersOfSpend,
    costPerPayer,
    paybackMonths: !neverPaysBack && costPerPayer !== null && perPayerMonth !== null && perPayerMonth > 0 ? round(costPerPayer / perPayerMonth, 1) : null,
    neverPaysBack,
  }
}

/** Every source with an account or a spend, the ones that brought the most value first. */
export function sourceValues(values: readonly CustomerValue[], spend: readonly Spend[], today: string): readonly SourceValue[] {
  const bySource = new Map<string, CustomerValue[]>()
  for (const v of values) {
    const list = bySource.get(v.source)
    if (list) list.push(v)
    else bySource.set(v.source, [v])
  }
  const spent = new Map<string, Spent>()
  for (const s of spend) {
    const was = spent.get(s.source)
    const months = s.usd > 0 ? [s.month] : []
    spent.set(s.source, { usd: (was?.usd ?? 0) + s.usd, months: new Set([...(was?.months ?? []), ...months]) })
  }
  const sources = new Set([...bySource.keys(), ...spent.keys()])
  return [...sources]
    .map((source) => sourceValue(source, bySource.get(source) ?? [], spent.get(source) ?? null, today))
    .sort((a, b) => b.value - a.value || b.signedUp - a.signedUp || a.source.localeCompare(b.source))
}

export interface ValueTotals {
  readonly customers: number
  readonly payers: number
  readonly net: number
  readonly cost: number
  readonly value: number
  readonly spend: number
}

export function valueTotals(sources: readonly SourceValue[]): ValueTotals {
  const add = (of: (s: SourceValue) => number) => round(sources.reduce((sum, s) => sum + of(s), 0), 2)
  return {
    customers: add((s) => s.signedUp), payers: add((s) => s.payers), net: add((s) => s.net), cost: add((s) => s.cost), value: add((s) => s.value), spend: add((s) => s.spend ?? 0),
  }
}
