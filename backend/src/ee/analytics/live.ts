import { supabase } from "../../lib/supabase.js"
import { isInternalAccount } from "../lib/internal-accounts.js"
import { resolveTierFrom } from "../billing/tier-columns.js"
import { TIER_CREDITS } from "../billing/stripe-config.js"
import { dayOfRow, DAY_COLUMNS, INVOICE_COLUMNS, LINE_COLUMNS, OLD_DAYS_COLUMNS, oldDaysOfRow, STATE_COLUMNS } from "./facts/load.js"
import { customerLinks, paidLines, planFacts, type CustomerLink, type InvoiceRow, type LineRow, type SubscriptionState } from "./facts/money.js"
import { countCustomerDays, REFRESH_DAYS } from "./facts/refresh.js"
import { dayNumber, dayOf, keptSince, type CustomerDay, type OldDays } from "./facts/types.js"
import { reachedAha, type AhaAction, type AhaModel } from "./models/aha.js"
import { healthOf, type Health, type PlanFacts } from "./models/health.js"
import { readAll } from "./paged-read.js"
import { runsHere } from "./runs-here.js"
import { readResult } from "./store.js"
import { kindReadAt } from "./sync-state.js"

/**
 * One customer's health as of this moment, for the page an admin has open: the
 * account's days counted again, and the same rules as the nightly run
 * (models/health.ts). The score is kept in place of last night's, so the
 * Users table and the page never disagree. Where the numbers are not made
 * (runs-here.ts) the days are last night's, and nothing is written.
 */

export interface LiveHealth {
  readonly health: Health
  /** The score that was kept a week ago; null when none was. */
  readonly weekAgo: number | null
  readonly reachedAha: boolean | null
  /** The step that goes with staying; null until it is known. */
  readonly aha: AhaAction | null
}

interface ProfileRow {
  readonly id: string
  readonly created_at: string
  readonly tier: string | null
  readonly subscription_tier: string | null
  readonly role: string | null
  readonly email: string | null
  readonly total_credits: number | null
  readonly subscription_credits: number | null
}

const PROFILE_COLUMNS = "id, created_at, tier, subscription_tier, role, email, total_credits, subscription_credits"
const WEEK = 7
/** An invoice older than this pays for no time that is now: a plan is paid for a month or a year. */
const PAYS_FOR_MS = 400 * 86_400_000

async function readProfile(userId: string): Promise<ProfileRow | null> {
  const { data, error } = await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", userId).maybeSingle()
  if (error) throw new Error(`[analytics] the account could not be read: ${error.message}`)
  return (data as unknown as ProfileRow | null) ?? null
}

async function countAgain(userId: string, today: string): Promise<void> {
  const to = dayNumber(today) + 1
  await countCustomerDays(dayOf(to - REFRESH_DAYS), dayOf(to), userId)
}

async function readDays(userId: string): Promise<readonly CustomerDay[]> {
  const rows = await readAll({ source: "customer_days", select: DAY_COLUMNS, order: ["user_id", "day"], only: { column: "user_id", values: [userId] } })
  return rows.map(dayOfRow)
}

async function readOldDays(userId: string): Promise<OldDays | null> {
  const [row] = await readAll({ source: "customer_old_days", select: OLD_DAYS_COLUMNS, order: ["user_id"], only: { column: "user_id", values: [userId] } })
  return row ? oldDaysOfRow(row) : null
}

/** The account's Stripe customers, as the night has them: its own, and those of the organizations it owns. */
async function readCustomers(userId: string): Promise<readonly CustomerLink[]> {
  const customersOf = (column: string, values: readonly string[]) =>
    values.length === 0 ? [] : readAll({ source: "stripe_customers", select: "stripe_customer_id,user_id,org_id", order: ["stripe_customer_id"], only: { column, values } })
  const organizations = await readAll({ source: "organizations", select: "id,owner_user_id", order: ["id"], only: { column: "owner_user_id", values: [userId] } })
  const [own, theirs] = await Promise.all([customersOf("user_id", [userId]), customersOf("org_id", organizations.map((o) => String(o.id)))])
  return customerLinks([...own, ...theirs], organizations).filter((c) => c.user_id === userId)
}

/** The plan as it stood when plans and their invoices were read last, as the night has it: what came since is not known, and is not "nothing". */
async function readPlan(profile: ProfileRow, at: number): Promise<PlanFacts | null> {
  const customers = await readCustomers(profile.id)
  const ids = customers.map((c) => c.stripe_customer_id)
  if (ids.length === 0) return null
  const now = Math.min(at, (await kindReadAt("subscriptions", "invoices")) ?? at)
  const only = { column: "customer_id", values: ids }
  const [states, invoiceRows] = await Promise.all([
    readAll({ source: "stripe_subscription_states", select: STATE_COLUMNS, order: ["id"], only }),
    readAll({ source: "stripe_invoices", select: INVOICE_COLUMNS, order: ["id"], only }),
  ])
  const invoices = invoiceRows as unknown as readonly InvoiceRow[]
  const paying = invoices.filter((i) => i.status === "paid" && Date.parse(i.created_at) >= now - PAYS_FOR_MS).map((i) => i.id)
  const lines = paying.length === 0 ? [] : await readAll({ source: "stripe_invoice_lines", select: LINE_COLUMNS, order: ["id"], only: { column: "invoice_id", values: paying } })
  const tier = resolveTierFrom({ tier: profile.tier, subscription_tier: profile.subscription_tier })
  const facts = planFacts({
    states: states as unknown as readonly SubscriptionState[],
    invoices,
    lines: paidLines(invoices, lines as unknown as readonly LineRow[]),
    customers,
    credits: new Map([[profile.id, { allotment: TIER_CREDITS[tier] ?? 0, left: profile.subscription_credits ?? 0 }]]),
    now,
  })
  return facts.get(profile.id) ?? null
}

async function scoreOn(userId: string, day: string): Promise<number | null> {
  const { data, error } = await supabase.from("customer_health_days").select("score").eq("user_id", userId).eq("day", day).maybeSingle()
  if (error) return null
  return (data as { score: number } | null)?.score ?? null
}

async function keep(userId: string, health: Health, reached: boolean | null, today: string, at: string): Promise<void> {
  // Only a customer has a row: the nightly run made it, and knows what the account is worth.
  const { error } = await supabase
    .from("customer_health")
    .update({
      as_of: today, score: health.score, stage: health.stage, risk: health.risk, reasons: health.reasons,
      next_action: health.nextAction.kind, last_active_on: health.lastActiveOn, reached_aha: reached, computed_at: at,
    })
    .eq("user_id", userId)
  if (error) console.warn(`[analytics] an account's score could not be kept: ${error.message}`)
}

/** How one account is doing now; null when there is no such account. */
export async function liveHealth(userId: string, now: number = Date.now()): Promise<LiveHealth | null> {
  const profile = await readProfile(userId)
  if (!profile) return null
  const today = new Date(now).toISOString().slice(0, 10)
  const made = runsHere()
  if (made) await countAgain(userId, today)
  const [days, oldDays, plan, aha, overview, weekAgo] = await Promise.all([
    readDays(userId), readOldDays(userId), readPlan(profile, now), readResult("aha"), readResult("overview"), scoreOn(userId, dayOf(dayNumber(today) - WEEK)),
  ])
  const model: Pick<AhaModel, "moment" | "candidate"> = aha?.data ?? { moment: null, candidate: null }
  const signedUpOn = profile.created_at.slice(0, 10)
  const reached = reachedAha(model, days, signedUpOn < (keptSince(today) ?? signedUpOn))
  const health = healthOf({
    asOf: today, signedUpOn, days, visitsSince: overview?.data.visitsSince ?? null,
    creditsLeft: profile.total_credits, plan, reachedAha: reached, oldDays,
  })
  if (made && !isInternalAccount(profile)) await keep(userId, health, reached, today, new Date(now).toISOString())
  return { health, weekAgo, reachedAha: reached, aha: model.moment ?? model.candidate }
}
