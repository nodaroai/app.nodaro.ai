import { readAll, type SourceRow } from "../analytics/paged-read.js"
import { isInternalAccount } from "../lib/internal-accounts.js"
import { livePaymentIdOf } from "./payment-liveness.js"

type Range = { from: string; to: string }
type Payment = { user_id: string; stripe_transaction_id: string; type: string; status: string; amount_usd: number; created_at: string }
type Profile = { id: string; created_at: string; role: string; email: string }
type Event = { user_id: string; once_key: string; at: string; props: Record<string, unknown> }
type Invoice = { id: string; paid_at: string; status: string; amount_paid_minor: number; billing_reason: string }
type Charge = { payment_intent_id: string; status: string; paid: boolean }
interface Records {
  payments: readonly Payment[]
  profiles: readonly Profile[]
  events: readonly Event[]
  invoices: readonly Invoice[]
  charges: readonly Charge[]
}

function purchase(p: Payment) {
  return (
    p.status === "completed" &&
    Number(p.amount_usd) > 0 &&
    (p.type === "subscription" || p.type === "topup") &&
    p.user_id &&
    p.stripe_transaction_id &&
    !/^(cs_test_|test[_-]|fake_)/i.test(p.stripe_transaction_id)
  )
}

/** The live Stripe mirror arrives nightly. A keyed live webhook covers today's payments.
 * Classify across all history before slicing by payment time, never by signup time. */
export function paymentPeriod(range: Range, records: Records) {
  return verifiedPeriod(range, records).totals
}

export interface Sale {
  userId: string
  at: number
  cents: number
  kind: "first" | "repeat" | "change" | "topup" | "refund"
}

export function verifiedPeriod(range: Range, records: Records) {
  const sales: Sale[] = []
  const from = Date.parse(range.from),
    to = Date.parse(range.to)
  const inside = (at: number) => at >= from && at < to
  const users = new Map(records.profiles.map((p) => [p.id, p]))
  const events = new Map(records.events.map((e) => [livePaymentIdOf(e), e]))
  const invoices = new Map(records.invoices.filter((i) => i.status === "paid" && i.amount_paid_minor > 0).map((i) => [i.id, i]))
  const charges = new Set(records.charges.filter((c) => c.paid && c.status === "succeeded").map((c) => c.payment_intent_id))
  const totals = { firstSubscribers: 0, earlierSignups: 0, recentSignups: 0, repeatPayments: 0, topUps: 0, unverified: 0 }
  const verified = []
  const seen = new Set<string>()
  for (const p of records.payments) {
    const id = p.stripe_transaction_id
    if (!purchase(p) || seen.has(id)) continue
    seen.add(id)
    const user = users.get(p.user_id)
    if (user && isInternalAccount(user)) continue
    const event = events.get(id)
    const live = event?.user_id === p.user_id ? event : undefined
    const invoice = invoices.get(id)
    const at = Date.parse(invoice?.paid_at ?? live?.at ?? p.created_at)
    if (!user || (!invoice && !live && !charges.has(id) && !id.startsWith("cs_live_"))) {
      if (inside(at)) totals.unverified++
      continue
    }
    // A credit load can be bought by a subscriber. Membership does not make it a plan payment.
    const category = live?.props?.category
    const credit = ["credit_pack", "credit_load", "org_pack", "auto_recharge"].includes(String(category))
    const cents = Math.round(Number(p.amount_usd) * 100)
    verified.push({ user, at, cents, type: credit ? "topup" : p.type, reason: invoice?.billing_reason ?? live?.props?.variant })
  }
  const firstPaidAt = new Map<string, number>()
  for (const { user, at, cents, type, reason } of verified.sort((a, b) => a.at - b.at)) {
    if (type === "topup") {
      if (inside(at)) {
        totals.topUps++
        sales.push({ userId: user.id, at, cents, kind: "topup" })
      }
      continue
    }
    const first = !firstPaidAt.has(user.id) && reason !== "subscription_cycle" && reason !== "subscription_update"
    if (!firstPaidAt.has(user.id)) firstPaidAt.set(user.id, at)
    if (!inside(at)) continue
    sales.push({ userId: user.id, at, cents, kind: first ? "first" : reason === "subscription_update" ? "change" : "repeat" })
    if (!first) totals.repeatPayments++
    else {
      totals.firstSubscribers++
      if (Date.parse(user.created_at) < from) totals.earlierSignups++
      else totals.recentSignups++
    }
  }
  return { totals, sales, firstPaidAt }
}

// Batch IN filters so even long payment histories fit the PostgREST URL limit.
export async function related<T>(source: string, select: string, column: string, ids: string[]) {
  const rows: SourceRow[] = []
  const unique = [...new Set(ids)]
  for (let i = 0; i < unique.length; i += 60) {
    rows.push(...(await readAll({ source, select, order: ["id"], only: { column, values: unique.slice(i, i + 60) } })))
  }
  return rows as unknown as T[]
}

export async function readPaymentPeriod(range: Range) {
  return (await readVerifiedPeriod(range)).totals
}

export async function readVerifiedPeriod(range: Range) {
  const rows = await readAll({
    source: "transactions",
    select: "user_id,stripe_transaction_id,type,status,amount_usd,created_at",
    order: ["created_at", "id"],
    only: { column: "type", values: ["subscription", "topup"] },
  })
  const payments = (rows as unknown as Payment[]).filter(purchase)
  const ids = payments.map((p) => p.stripe_transaction_id)
  const [profiles, events, invoices, charges] = await Promise.all([
    related<Profile>(
      "profiles",
      "id,created_at,role,email",
      "id",
      payments.map((p) => p.user_id)
    ),
    related<Event>(
      "journey_events",
      "user_id,once_key,at,props",
      "once_key",
      ids.map((id) => "paid:" + id)
    ),
    related<Invoice>(
      "stripe_invoices",
      "id,paid_at,status,amount_paid_minor,billing_reason",
      "id",
      ids.filter((id) => id.startsWith("in_"))
    ),
    related<Charge>(
      "stripe_charges",
      "payment_intent_id,paid,status",
      "payment_intent_id",
      ids.filter((id) => id.startsWith("pi_"))
    ),
  ])
  return verifiedPeriod(range, { payments, profiles, events, invoices, charges })
}
