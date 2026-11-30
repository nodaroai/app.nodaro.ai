import { resolveTierFrom } from "../../billing/tier-columns.js"
import { TIER_CREDITS } from "../../billing/stripe-config.js"
import { UNKNOWN_TOUCH_KEY } from "../../journey/touch-source.js"
import { isInternalAccount } from "../../lib/internal-accounts.js"
import type { PlanFacts } from "../models/health.js"
import { supabase } from "../../../lib/supabase.js"
import { round } from "../models/stats.js"
import type { PaidLine, PlanChange, SubscriptionEnd } from "../models/revenue.js"
import type { MoneyEntry, Spend } from "../models/value.js"
import { readAll, type ReadRequest, type SourceRow } from "../paged-read.js"
import { safeSource } from "../plain-words.js"
import { toldSources } from "../tag-words.js"
import {
  customerLinks, moneyEntries, paidLines, paidUntil, PLAN_CHANGED, planChanges, planFacts, subscriptionEnds,
  type BalanceRow, type ChargeRow, type EventRow, type InvoiceRow, type LineRow, type OfCharge, type SubscriptionState,
} from "./money.js"
import { firstTouchKeys } from "./sources.js"
import { daysByCustomer, visitsSinceOf, type CostMonth, type Customer, type CustomerDay, type OldDays } from "./types.js"

/**
 * Everything the models are given, read from the app database once a night:
 * the accounts, their days, and what Stripe says about money. The company's
 * own accounts are left out of all of it: their runs, what they paid and their
 * plans. An email is read only to know them and is not kept. An organization's
 * payments are its owner's.
 */

export interface Facts {
  readonly now: number
  /** `YYYY-MM-DD`, UTC. */
  readonly today: string
  /** Until when the payments were read: now, or the last night they could be. What was paid since is not known, and is not "nothing". */
  readonly moneyAt: number
  /** When the plans were read. */
  readonly plansAt: number
  /** And what they were invoiced for: a little later, or before it where that could not be read since. */
  readonly invoicesAt: number
  readonly customers: readonly Customer[]
  readonly days: ReadonlyMap<string, readonly CustomerDay[]>
  /** Of the accounts with days that are no longer kept: what those came to. */
  readonly oldDays: ReadonlyMap<string, OldDays>
  /** The first whole day visits were kept on; null while there are none. */
  readonly visitsSince: string | null
  readonly money: readonly MoneyEntry[]
  readonly lines: readonly PaidLine[]
  readonly ends: readonly SubscriptionEnd[]
  readonly changes: readonly PlanChange[]
  readonly states: readonly SubscriptionState[]
  /** Until when each account has paid for a plan. */
  readonly paidUntil: ReadonlyMap<string, string>
  /** What the customers' runs of each month cost, those of accounts that are gone too. */
  readonly costs: readonly CostMonth[]
  readonly plans: ReadonlyMap<string, PlanFacts>
  readonly spend: readonly Spend[]
  /** The accounts that said yes to marketing messages. */
  readonly consented: ReadonlySet<string>
}

export type ReadRows = (request: ReadRequest) => Promise<readonly SourceRow[]>

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null)
const num = (value: unknown): number => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}
const numOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : num(value))

interface Account {
  readonly customer: Omit<Customer, "source">
  readonly planCreditsLeft: number
}

function accountOf(row: SourceRow): Account | null {
  if (isInternalAccount({ role: row.role, email: row.email })) return null
  const tier = resolveTierFrom({ tier: text(row.tier), subscription_tier: text(row.subscription_tier) })
  return {
    customer: {
      id: String(row.id),
      createdAt: String(row.created_at),
      tier,
      creditsLeft: numOrNull(row.total_credits),
      subscriptionEndedAt: text(row.subscription_ended_at),
    },
    planCreditsLeft: num(row.subscription_credits),
  }
}

/** A row of `customer_days` as the models read it. */
export function dayOfRow(row: SourceRow): CustomerDay {
  return {
    userId: String(row.user_id), day: String(row.day), asked: num(row.asked), runs: num(row.runs), succeeded: num(row.succeeded), failed: num(row.failed),
    images: num(row.images), videos: num(row.videos), audio: num(row.audio), failedInARow: num(row.failed_in_a_row),
    waitedRuns: num(row.waited_runs), waitMs: num(row.wait_ms), creditsUsed: num(row.credits_used), ownCreditsUsed: num(row.own_credits_used), costUsd: num(row.cost_usd),
    shares: num(row.shares), workflows: num(row.workflows), fromTemplate: num(row.from_template), invites: num(row.invites),
    visits: num(row.visits), visitSeconds: num(row.visit_seconds),
  }
}

export const DAY_COLUMNS =
  "user_id,day,asked,runs,succeeded,failed,images,videos,audio,failed_in_a_row,waited_runs,wait_ms,credits_used,own_credits_used,cost_usd,shares,workflows,from_template,invites,visits,visit_seconds"

/** What an account's days that are no longer kept came to, as the models read it. */
export const OLD_DAYS_COLUMNS = "user_id,runs,succeeded,cost_usd"

export const oldDaysOfRow = (row: SourceRow): OldDays => ({ runs: num(row.runs), succeeded: num(row.succeeded), costUsd: num(row.cost_usd) })

/** A subscription as the models read it. */
export const STATE_COLUMNS =
  "id,customer_id,status,price_id,monthly_minor,currency,interval,current_period_start,current_period_end,cancel_at_period_end,cancel_at,ended_at,cancel_reason,collection_paused"

/** An invoice as the models read it. */
export const INVOICE_COLUMNS = "id,customer_id,subscription_id,status,billing_reason,attempted,amount_remaining_minor,created_at"

/** A line of an invoice as the models read it. */
export const LINE_COLUMNS = "id,invoice_id,subscription_id,price_id,currency,amount_minor,discount_minor,proration,period_start,period_end,created_at"

async function readMoney(read: ReadRows) {
  const [balance, charges, refunds, disputes, customers, organizations, invoices, lines, states, events] = await Promise.all([
    read({ source: "stripe_balance_entries", select: "id,reporting_category,amount_minor,fee_minor,net_minor,currency,source_id,created_at", order: ["id"] }),
    read({ source: "stripe_charges", select: "id,customer_id", order: ["id"] }),
    read({ source: "stripe_refunds", select: "id,charge_id", order: ["id"] }),
    read({ source: "stripe_disputes", select: "id,charge_id", order: ["id"] }),
    read({ source: "stripe_customers", select: "stripe_customer_id,user_id,org_id", order: ["stripe_customer_id"] }),
    read({ source: "organizations", select: "id,owner_user_id", order: ["id"] }),
    read({ source: "stripe_invoices", select: INVOICE_COLUMNS, order: ["id"] }),
    read({ source: "stripe_invoice_lines", select: LINE_COLUMNS, order: ["id"] }),
    read({ source: "stripe_subscription_states", select: STATE_COLUMNS, order: ["id"] }),
    read({ source: "stripe_events", select: "id,type,subscription_id,price_id,monthly_minor,previous_price_id,created_at", order: ["id"], only: { column: "type", values: [PLAN_CHANGED] } }),
  ])
  return {
    balance: balance as unknown as readonly BalanceRow[],
    charges: charges as unknown as readonly ChargeRow[],
    refunds: refunds as unknown as readonly OfCharge[],
    disputes: disputes as unknown as readonly OfCharge[],
    customers: customerLinks(customers, organizations),
    invoices: invoices as unknown as readonly InvoiceRow[],
    lines: lines as unknown as readonly LineRow[],
    states: states as unknown as readonly SubscriptionState[],
    events: events as unknown as readonly EventRow[],
  }
}

/** Without what the company's own accounts paid. */
function customersMoney(money: Awaited<ReturnType<typeof readMoney>>, internal: ReadonlySet<string>) {
  const own = new Set(money.customers.filter((c) => c.user_id !== null && internal.has(c.user_id)).map((c) => c.stripe_customer_id))
  const states = money.states.filter((s) => s.customer_id === null || !own.has(s.customer_id))
  const lines = paidLines(money.invoices, money.lines).filter((l) => !own.has(l.customer))
  const ends = subscriptionEnds(states)
  return {
    money: moneyEntries(money).filter((e) => e.customerId === null || !internal.has(e.customerId)),
    lines,
    ends,
    changes: planChanges(money.events),
    states,
    paidUntil: paidUntil(lines, ends, money.customers),
  }
}

/** A month's cost by kind of account (migration 871). */
export interface AccountCost {
  readonly month: string
  readonly account: string
  readonly usd: number | string
}

async function readCosts(): Promise<readonly AccountCost[]> {
  const { data, error } = await supabase.rpc("analytics_model_months")
  if (error) throw new Error(`[analytics] what the runs cost could not be read: ${error.message}`)
  return (data ?? []) as readonly AccountCost[]
}

/** What the customers' runs cost: all but the company's own. */
function customersCosts(rows: readonly AccountCost[]): readonly CostMonth[] {
  const months = new Map<string, number>()
  for (const r of rows) if (r.account !== "internal") months.set(r.month, (months.get(r.month) ?? 0) + num(r.usd))
  return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, usd]) => ({ month, usd: round(usd, 2) }))
}

function spendOf(row: SourceRow): Spend {
  return { source: safeSource(String(row.source)), month: String(row.month).slice(0, 7), usd: num(row.usd) }
}

export type ReadSources = (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>

export interface FactsDeps {
  /** Until when the payments were read; null or not said where there are none to read. */
  readonly moneyAt?: number | null
  /** When the plans and their invoices were; with the payments where it is not said. */
  readonly plansAt?: number | null
  readonly invoicesAt?: number | null
  readonly read?: ReadRows
  readonly readSources?: ReadSources
  readonly readCosts?: () => Promise<readonly AccountCost[]>
}

export async function loadFacts(now: number, deps: FactsDeps = {}): Promise<Facts> {
  const read = deps.read ?? readAll
  const moneyAt = Math.min(now, deps.moneyAt ?? now)
  const since = (at: number | null | undefined) => Math.min(now, Math.max(moneyAt, at ?? moneyAt))
  const [plansAt, invoicesAt] = [since(deps.plansAt), since(deps.invoicesAt)]
  const [profiles, dayRows, oldRows, money, costs, spend, consents] = await Promise.all([
    read({ source: "profiles", select: "id,created_at,tier,subscription_tier,role,email,total_credits,subscription_credits,subscription_ended_at", order: ["id"] }),
    read({ source: "customer_days", select: DAY_COLUMNS, order: ["user_id", "day"] }),
    read({ source: "customer_old_days", select: OLD_DAYS_COLUMNS, order: ["user_id"] }),
    readMoney(read),
    (deps.readCosts ?? readCosts)(),
    read({ source: "ad_spend", select: "month,source,usd", order: ["month", "source"] }),
    read({ source: "user_consents", select: "user_id,kind,status", order: ["user_id", "kind"] }),
  ])
  const accounts = profiles.map(accountOf).filter((a): a is Account => a !== null)
  const ids = new Set(accounts.map((a) => a.customer.id))
  const internal = new Set(profiles.map((p) => String(p.id)).filter((id) => !ids.has(id)))
  // The numbers are read by a model, by an assistant and in the warehouse, and a tag is whatever somebody put in a link.
  const sources = toldSources(await (deps.readSources ?? firstTouchKeys)([...ids]), new Map(accounts.map((a) => [a.customer.id, a.customer.createdAt])), now)
  const days = daysByCustomer(dayRows.map(dayOfRow).filter((d) => ids.has(d.userId)))
  const theirs = customersMoney(money, internal)
  const credits = new Map(
    accounts.map((a) => [a.customer.id, { allotment: TIER_CREDITS[a.customer.tier] ?? 0, left: a.planCreditsLeft }] as const),
  )
  return {
    now,
    today: new Date(now).toISOString().slice(0, 10),
    moneyAt,
    plansAt,
    invoicesAt,
    customers: accounts.map((a) => ({ ...a.customer, source: sources.get(a.customer.id) ?? UNKNOWN_TOUCH_KEY })),
    days,
    oldDays: new Map(oldRows.map((r) => [String(r.user_id), oldDaysOfRow(r)] as const)),
    visitsSince: visitsSinceOf(days.values()),
    ...theirs,
    costs: customersCosts(costs),
    // A plan stands as these two say it did: of what else is not read, nothing is in it.
    plans: planFacts({ states: theirs.states, invoices: money.invoices, lines: theirs.lines, customers: money.customers, credits, now: Math.min(plansAt, invoicesAt) }),
    spend: spend.map(spendOf),
    consented: new Set(consents.filter((c) => c.kind === "marketing_email" && c.status === "granted").map((c) => String(c.user_id))),
  }
}
