import { supabase } from "../../lib/supabase.js"
import { LOAD_CURRENCY } from "./load-rate.js"
import { PRICE_TO_PLAN, TIER_CREDITS } from "./stripe-config.js"

/**
 * A plan's first payment that the webhook could not record, written from the
 * payment provider's own records.
 *
 * `invoice.paid` writes a plan's first payment (`billing_reason =
 * subscription_create`) once the subscription is recorded, and waits for it
 * when the invoice comes first (provision-credits.ts). A payment can still be
 * missed: before that wait existed, while a release is deploying, during an
 * outage longer than the wait, or when the write itself failed. The nightly
 * numbers read every invoice, its lines and its charges into their own copy
 * (migration 869); after that read, this writes the row `invoice.paid` would
 * have written for each paid first invoice that no payment row names by its
 * invoice, its payment or one of its charges.
 *
 * Written only for a subscription that is recorded and was granted (a refused
 * second subscription gets no row, as its invoices get none), in US dollars,
 * for an amount paid. The plan is the one the invoice's own line paid for, not
 * the subscription's plan now, which a later change moves; an invoice whose
 * line names no plan this deployment sells or once sold is left alone. Dated
 * when it was paid. A row already there is never changed.
 */

export interface FirstInvoice {
  readonly id: string
  readonly subscriptionId: string
  readonly paymentIntentId: string | null
  readonly amountPaidMinor: number
  readonly paidAt: string
}

export interface RecordedSubscription {
  readonly userId: string | null
  readonly granted: boolean
}

export interface PaymentRow {
  readonly user_id: string
  readonly stripe_transaction_id: string
  readonly type: "subscription"
  readonly amount_usd: number
  readonly credits_granted: number
  readonly tier: string
  readonly status: "completed"
  readonly created_at: string
}

export interface RepairDeps {
  /** Paid first invoices in US dollars, for an amount paid. */
  readonly firstInvoices: () => Promise<readonly FirstInvoice[]>
  /** Which of these ids a payment row already names. */
  readonly recorded: (ids: readonly string[]) => Promise<ReadonlySet<string>>
  /** The charges of each payment. */
  readonly chargesOf: (paymentIntentIds: readonly string[]) => Promise<ReadonlyMap<string, readonly string[]>>
  readonly subscriptions: (ids: readonly string[]) => Promise<ReadonlyMap<string, RecordedSubscription>>
  /** The prices of each invoice's lines that are not prorations. */
  readonly linePrices: (invoiceIds: readonly string[]) => Promise<ReadonlyMap<string, readonly string[]>>
  /** Writes the rows, leaving any that is already there; answers how many it wrote. */
  readonly write: (rows: readonly PaymentRow[]) => Promise<number>
}

export interface RepairReport {
  readonly written: number
  /** First invoices still without a row, and why. */
  readonly left: { readonly notGranted: number; readonly noPlan: number }
}

/** The plan an invoice paid for: the first of its lines' prices that names one. */
function planOf(prices: readonly string[] | undefined): string | null {
  for (const price of prices ?? []) {
    const plan = PRICE_TO_PLAN[price]?.plan
    if (plan) return plan
  }
  return null
}

export async function recordMissedFirstPayments(deps: RepairDeps = defaultDeps()): Promise<RepairReport> {
  const invoices = await deps.firstInvoices()
  const intents = [...new Set(invoices.flatMap((i) => (i.paymentIntentId ? [i.paymentIntentId] : [])))]
  const charges = await deps.chargesOf(intents)
  const names = (i: FirstInvoice): string[] => [i.id, ...(i.paymentIntentId ? [i.paymentIntentId, ...(charges.get(i.paymentIntentId) ?? [])] : [])]
  const recorded = await deps.recorded([...new Set(invoices.flatMap(names))])
  const missed = invoices.filter((i) => !names(i).some((id) => recorded.has(id)))
  if (missed.length === 0) return { written: 0, left: { notGranted: 0, noPlan: 0 } }

  const subscriptions = await deps.subscriptions([...new Set(missed.map((i) => i.subscriptionId))])
  const prices = await deps.linePrices(missed.map((i) => i.id))
  let notGranted = 0
  let noPlan = 0
  const rows: PaymentRow[] = []
  for (const invoice of missed) {
    const sub = subscriptions.get(invoice.subscriptionId)
    if (!sub || !sub.granted || !sub.userId) {
      notGranted += 1
      continue
    }
    const tier = planOf(prices.get(invoice.id))
    if (!tier) {
      noPlan += 1
      continue
    }
    rows.push({
      user_id: sub.userId,
      stripe_transaction_id: invoice.id,
      type: "subscription",
      amount_usd: Math.round(invoice.amountPaidMinor) / 100,
      credits_granted: TIER_CREDITS[tier] ?? 0,
      tier,
      status: "completed",
      created_at: invoice.paidAt,
    })
  }
  const written = rows.length > 0 ? await deps.write(rows) : 0
  return { written, left: { notGranted, noPlan } }
}

// ── The reads and the write ──────────────────────────────────────

const PAGE = 1000
const CHUNK = 100

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK))
  return out
}

function must<T>(what: string, result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(`[first payments] ${what} could not be read: ${result.error.message}`)
  return (result.data ?? []) as T
}

interface InvoiceRow {
  id: string
  subscription_id: string | null
  payment_intent_id: string | null
  amount_paid_minor: number
  paid_at: string | null
  created_at: string
}

function defaultDeps(): RepairDeps {
  return {
    firstInvoices: async () => {
      const out: FirstInvoice[] = []
      for (let from = 0; ; from += PAGE) {
        const page = must<InvoiceRow[]>(
          "the first invoices",
          await supabase
            .from("stripe_invoices")
            .select("id, subscription_id, payment_intent_id, amount_paid_minor, paid_at, created_at")
            .eq("billing_reason", "subscription_create")
            .eq("status", "paid")
            .eq("currency", LOAD_CURRENCY)
            .gt("amount_paid_minor", 0)
            .order("id")
            .range(from, from + PAGE - 1),
        )
        for (const r of page) {
          if (!r.subscription_id) continue
          out.push({ id: r.id, subscriptionId: r.subscription_id, paymentIntentId: r.payment_intent_id, amountPaidMinor: Number(r.amount_paid_minor), paidAt: r.paid_at ?? r.created_at })
        }
        if (page.length < PAGE) return out
      }
    },
    recorded: async (ids) => {
      const found = new Set<string>()
      for (const part of chunks(ids)) {
        const rows = must<{ stripe_transaction_id: string }[]>("the payment rows", await supabase.from("transactions").select("stripe_transaction_id").in("stripe_transaction_id", part))
        for (const r of rows) found.add(r.stripe_transaction_id)
      }
      return found
    },
    chargesOf: async (intents) => {
      const out = new Map<string, string[]>()
      for (const part of chunks(intents)) {
        const rows = must<{ id: string; payment_intent_id: string }[]>("the charges", await supabase.from("stripe_charges").select("id, payment_intent_id").in("payment_intent_id", part))
        for (const r of rows) out.set(r.payment_intent_id, [...(out.get(r.payment_intent_id) ?? []), r.id])
      }
      return out
    },
    subscriptions: async (ids) => {
      const out = new Map<string, RecordedSubscription>()
      for (const part of chunks(ids)) {
        const rows = must<{ stripe_subscription_id: string; user_id: string | null; plan_granted: boolean | null }[]>(
          "the subscriptions",
          await supabase.from("subscriptions").select("stripe_subscription_id, user_id, plan_granted").in("stripe_subscription_id", part),
        )
        for (const r of rows) out.set(r.stripe_subscription_id, { userId: r.user_id, granted: r.plan_granted === true })
      }
      return out
    },
    linePrices: async (invoiceIds) => {
      const out = new Map<string, string[]>()
      for (const part of chunks(invoiceIds)) {
        const rows = must<{ invoice_id: string; price_id: string | null }[]>(
          "the invoice lines",
          await supabase.from("stripe_invoice_lines").select("invoice_id, price_id").in("invoice_id", part).eq("proration", false),
        )
        for (const r of rows) if (r.price_id) out.set(r.invoice_id, [...(out.get(r.invoice_id) ?? []), r.price_id])
      }
      return out
    },
    write: async (rows) => {
      const { data, error } = await supabase
        .from("transactions")
        .upsert([...rows], { onConflict: "stripe_transaction_id", ignoreDuplicates: true })
        .select("stripe_transaction_id")
      if (error) throw new Error(`[first payments] the payment rows could not be written: ${error.message}`)
      return (data ?? []).length
    },
  }
}
