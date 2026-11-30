import type Stripe from "stripe"
import { supabase } from "../../../lib/supabase.js"
import type { Results } from "../compute.js"
import type { BalanceRow } from "../facts/money.js"
import { dayNumber, dayOf } from "../facts/types.js"
import { REFRESH_DAYS } from "../facts/refresh.js"
import { round } from "../models/stats.js"
import { readAll, type ReadRequest, type SourceRow } from "../paged-read.js"
import { kindReadAt } from "../sync-state.js"
import {
  BEING_WRITTEN_MS, checkCostAgrees, checkModelCost, checkOldCredits, checkPayments, checkRecurring, checkRiskHolds,
  type Check, type LaneCost,
} from "./compare.js"
import { compareTotals, ourTotals, reportDataEnd, stripeTotals } from "./stripe-report.js"

/**
 * The night's checks: each reads what it compares and says how it went. One
 * that could not be made says so and the others go on.
 */

/** Payments this far back are looked for in the app: older ones were looked for before. */
const PAYMENT_DAYS = 120
/** Months whose invoices are compared every night: this one and the two before. */
const INVOICE_MONTHS = 3

export interface ChecksDeps {
  readonly now: number
  readonly results: Pick<Results, "revenue" | "risk">
  /** The payment provider's account; null where there is no live one to ask. */
  readonly stripe: { readonly client: Stripe; readonly apiKey: string } | null
  readonly read?: (request: ReadRequest) => Promise<readonly SourceRow[]>
  readonly creditSums?: () => Promise<{ changed_at: string | null; ledger_used: number; held: number }>
  readonly totals?: typeof stripeTotals
  readonly dataEnd?: typeof reportDataEnd
  /** Until when the balance was read. */
  readonly balanceReadAt?: () => Promise<number | null>
  /** Until when what was paid was, and what it was paid for: a plan's payment is known in the app by its invoice. */
  readonly paymentsReadAt?: () => Promise<number | null>
}

const num = (value: unknown): number => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

const monthStart = (now: number, offset: number): number => {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)
}
const monthName = (at: number): string => new Date(at).toISOString().slice(0, 7)

async function revenueChecks(deps: ChecksDeps, read: NonNullable<ChecksDeps["read"]>): Promise<readonly Check[]> {
  const { stripe, now } = deps
  const readAt = stripe ? await (deps.balanceReadAt ?? (() => kindReadAt("balance")))() : null
  if (!stripe || readAt === null) return []
  // Of what came after it was read there is nothing here, and of what came after its data ends nothing in the report.
  const end = Math.min(readAt, (await (deps.dataEnd ?? reportDataEnd)(stripe.client)) * 1000)
  const rows = (await read({ source: "stripe_balance_entries", select: "id,reporting_category,amount_minor,fee_minor,net_minor,currency,source_id,created_at", order: ["id"] })) as unknown as readonly BalanceRow[]
  const out: Check[] = []
  for (const offset of [-1, 0]) {
    const from = monthStart(now, offset)
    const to = Math.min(monthStart(now, offset + 1), end)
    if (to <= from) continue
    const theirs = await (deps.totals ?? stripeTotals)(Math.floor(from / 1000), Math.floor(to / 1000), { stripe: stripe.client, apiKey: stripe.apiKey })
    const compared = compareTotals(ourTotals(rows, new Date(from).toISOString(), new Date(Math.floor(to / 1000) * 1000).toISOString()), theirs)
    out.push({
      name: "revenue",
      period: monthName(from),
      ok: compared.ok,
      ours: round(compared.oursNetMinor / 100, 2),
      theirs: round(compared.theirsNetMinor / 100, 2),
      detail: { until: new Date(to).toISOString(), differences: compared.differences },
    })
  }
  return out
}

async function paymentsCheck(deps: ChecksDeps, read: NonNullable<ChecksDeps["read"]>): Promise<readonly Check[]> {
  const readAt = await (deps.paymentsReadAt ?? (() => kindReadAt("charges", "invoices")))()
  const since = deps.now - PAYMENT_DAYS * 86_400_000
  if (readAt === null || readAt - BEING_WRITTEN_MS <= since) return []
  const until = readAt - BEING_WRITTEN_MS
  const [charges, invoices, rows] = await Promise.all([
    read({ source: "stripe_charges", select: "id,payment_intent_id,amount_minor,refunded_minor,paid,status,created_at", order: ["id"] }),
    read({ source: "stripe_invoices", select: "id,payment_intent_id", order: ["id"] }),
    read({ source: "transactions", select: "id,stripe_transaction_id", order: ["id"] }),
  ])
  const isLookedFor = (at: number): boolean => at >= since && at < until
  const check = checkPayments({
    charges: charges
      .filter((c) => c.paid === true && c.status === "succeeded" && num(c.refunded_minor) < num(c.amount_minor) && isLookedFor(Date.parse(String(c.created_at))))
      .map((c) => ({ id: String(c.id), paymentIntent: typeof c.payment_intent_id === "string" ? c.payment_intent_id : null, amountMinor: num(c.amount_minor), at: String(c.created_at) })),
    invoiceOf: new Map(invoices.filter((i) => typeof i.payment_intent_id === "string").map((i) => [String(i.payment_intent_id), String(i.id)])),
    appIds: new Set(rows.map((r) => r.stripe_transaction_id).filter((id): id is string => typeof id === "string")),
    days: PAYMENT_DAYS,
  })
  return [check]
}

function byLane(rows: readonly SourceRow[]): readonly LaneCost[] {
  const sums = new Map<string, number>()
  for (const r of rows) sums.set(String(r.lane), (sums.get(String(r.lane)) ?? 0) + num(r.cost_usd ?? r.usd))
  return [...sums].map(([lane, usd]) => ({ lane, usd }))
}

const MONTH = /^\d{4}-\d{2}$/

/** The month after one: `2026-12` after `2026-11`. */
const monthAfter = (month: string): string => monthName(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))

function byMonth(rows: readonly SourceRow[]): ReadonlyMap<string, readonly SourceRow[]> {
  const out = new Map<string, readonly SourceRow[]>()
  for (const r of rows) {
    const month = String(r.month).slice(0, 7)
    out.set(month, [...(out.get(month) ?? []), r])
  }
  return out
}

/** Whether a month's invoices were entered, changed or taken away since they were last compared. */
function isOutdated(invoices: readonly SourceRow[], compared: SourceRow | undefined): boolean {
  if (invoices.length === 0) return compared !== undefined && compared.ok !== null
  if (compared === undefined || compared.ok === null) return true
  const sum = round(invoices.reduce((total, r) => total + num(r.usd), 0), 2)
  const at = Date.parse(String(compared.checked_at))
  return sum !== num(compared.theirs) || invoices.some((r) => Date.parse(String(r.updated_at)) > at)
}

/** The newest months, and an older one whose invoices are not what they were when it was last compared. */
async function modelCostChecks(deps: ChecksDeps, read: NonNullable<ChecksDeps["read"]>): Promise<readonly Check[]> {
  const [invoices, checks] = await Promise.all([
    read({ source: "provider_invoices", select: "month,lane,usd,updated_at", order: ["month", "lane"] }),
    read({ source: "analytics_checks", select: "name,period,ok,theirs,checked_at", order: ["name", "period"] }),
  ])
  const compared = new Map(checks.filter((c) => c.name === "model-cost" && MONTH.test(String(c.period))).map((c) => [String(c.period), c]))
  const invoiced = byMonth(invoices)
  const newest = Array.from({ length: INVOICE_MONTHS }, (_, i) => monthName(monthStart(deps.now, 1 - INVOICE_MONTHS + i)))
  const older = [...new Set([...invoiced.keys(), ...compared.keys()])].filter((month) => month < (newest[0] ?? "") && isOutdated(invoiced.get(month) ?? [], compared.get(month))).sort()
  const out: Check[] = []
  for (const month of [...older, ...newest]) {
    const days = await read({ source: "model_days", select: "day,lane,kind,model,account,cost_usd", order: ["day", "lane", "kind", "model", "account"], since: `${month}-01`, until: `${monthAfter(month)}-01` })
    out.push(checkModelCost(month, byLane(days), byLane(invoiced.get(month) ?? [])))
  }
  return out
}

async function costAgreesCheck(deps: ChecksDeps, read: NonNullable<ChecksDeps["read"]>): Promise<Check> {
  const today = dayNumber(new Date(deps.now).toISOString())
  const from = dayOf(today + 1 - REFRESH_DAYS)
  // Whole days: the two are counted one after the other, and runs go on ending today.
  const until = dayOf(today)
  const [accounts, models] = await Promise.all([
    read({ source: "customer_days", select: "user_id,day,cost_usd", order: ["day", "user_id"], since: from, until }),
    read({ source: "model_days", select: "day,lane,kind,model,account,cost_usd", order: ["day", "lane", "kind", "model", "account"], since: from, until }),
  ])
  const sum = (rows: readonly SourceRow[]) => rows.reduce((total, r) => total + num(r.cost_usd), 0)
  const gone = models.filter((r) => r.account === "none")
  return checkCostAgrees(sum(accounts), sum(models) - sum(gone), sum(gone))
}

async function readCreditSums(): Promise<{ changed_at: string | null; ledger_used: number; held: number }> {
  const { data, error } = await supabase.rpc("analytics_credit_unit_sums")
  if (error) throw new Error(`[analytics] the old credits could not be summed: ${error.message}`)
  return data as { changed_at: string | null; ledger_used: number; held: number }
}

async function oldCreditsCheck(deps: ChecksDeps): Promise<Check> {
  const sums = await (deps.creditSums ?? readCreditSums)()
  return checkOldCredits({ changedAt: sums.changed_at, ledgerUsed: num(sums.ledger_used), held: num(sums.held) })
}

export interface ChecksReport {
  readonly checks: readonly Check[]
  /** What could not be checked, and why. */
  readonly problems: readonly string[]
}

export async function runChecks(deps: ChecksDeps): Promise<ChecksReport> {
  const read = deps.read ?? readAll
  const made: readonly (readonly [string, () => Promise<readonly Check[]>])[] = [
    ["revenue", () => revenueChecks(deps, read)],
    ["payments", async () => (deps.stripe ? paymentsCheck(deps, read) : [])],
    ["recurring", async () => [checkRecurring(deps.results.revenue)]],
    ["model-cost", () => modelCostChecks(deps, read)],
    ["cost-agrees", async () => [await costAgreesCheck(deps, read)]],
    ["old-credits", async () => [await oldCreditsCheck(deps)]],
    ["risk", async () => [checkRiskHolds(deps.results.risk)]],
  ]
  const checks: Check[] = []
  const problems: string[] = []
  for (const [name, make] of made) {
    try {
      checks.push(...(await make()))
    } catch (err) {
      problems.push(`${name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { checks, problems }
}

export async function saveChecks(checks: readonly Check[], now: number): Promise<void> {
  if (checks.length === 0) return
  const at = new Date(now).toISOString()
  const { error } = await supabase.from("analytics_checks").upsert(checks.map((c) => ({ ...c, checked_at: at })), { onConflict: "name,period" })
  if (error) throw new Error(`[analytics] the checks could not be saved: ${error.message}`)
}
