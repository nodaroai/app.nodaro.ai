import type { BqType, CopiedField, CopyMode, WarehouseTable } from "./types.js"

/**
 * The money half of the data map: what was read from Stripe (migration 869,
 * ee/analytics/stripe/), copied on. Amounts are in the currency's smallest
 * unit. No row names a person; whose it is follows from the Stripe customer,
 * through `stripe_customers`, which goes when the account does.
 */

const field = (name: string, type: BqType, reason: string, select: string = name): CopiedField => ({ name, select, type, reason })
const id = (what: string): CopiedField => field("id", "STRING", `Stripe's id of the ${what}, so each is counted once.`)
const createdAt = (reason: string): CopiedField => field("created_at", "TIMESTAMP", reason)
const currency = field("currency", "STRING", "Which currency the amounts are in.")
/** Read by when a row was written: an invoice of last year arrives the night it is read, and is written again whenever it changed. A day more, for clocks that differ. */
const history: CopyMode = { kind: "history", by: "created_at", changed: "pulled_at", windowDays: 1 }

const money = (table: Omit<WarehouseTable, "source" | "retention" | "personColumn" | "key">): WarehouseTable => ({
  ...table, source: table.name, retention: "money", personColumn: null, key: ["id"],
})

const byCustomer = [{ column: "customer_id", table: "stripe_customers", its: "stripe_customer_id" }] as const
const byCharge = [{ column: "charge_id", table: "stripe_charges", its: "id" }] as const

const balanceEntries = money({
  name: "stripe_balance_entries",
  description: "Every movement of the Stripe balance with its fee: what Stripe's own totals are made of.",
  copy: history,
  through: [
    { column: "source_id", table: "stripe_charges", its: "id" },
    { column: "source_id", table: "stripe_refunds", its: "id" },
    { column: "source_id", table: "stripe_disputes", its: "id" },
  ],
  fields: [
    id("movement"),
    field("type", "STRING", "What kind of movement it was: a charge, a refund, a fee, a payout."),
    field("reporting_category", "STRING", "Stripe's own category, to compare totals with its reports."),
    field("status", "STRING", "Whether the money is available yet."),
    field("amount_minor", "INT64", "The gross amount, in the currency's smallest unit."),
    field("fee_minor", "INT64", "What Stripe took, for net revenue."),
    field("net_minor", "INT64", "What was left, for net revenue to the cent."),
    currency,
    field("source_id", "STRING", "The charge, refund or dispute it came from."),
    createdAt("When it happened, for revenue over time."),
    field("available_at", "TIMESTAMP", "When the money becomes available."),
  ],
})

const charges = money({
  name: "stripe_charges",
  description: "Every Stripe charge, the failed ones too. No card, name or email.",
  copy: history,
  through: byCustomer,
  fields: [
    id("charge"),
    field("customer_id", "STRING", "The Stripe customer it belongs to, to count money per customer."),
    field("payment_intent_id", "STRING", "Joins it to the app's own payment row and to its invoice."),
    field("status", "STRING", "Whether it went through, for failed payments."),
    field("paid", "BOOL", "Whether it was paid, for revenue."),
    field("disputed", "BOOL", "Whether the customer disputed it."),
    field("amount_minor", "INT64", "How much was charged, in the currency's smallest unit."),
    field("refunded_minor", "INT64", "How much of it was returned."),
    currency,
    field("failure_code", "STRING", "Why it failed, as Stripe's code, for failed payments."),
    field("decline_code", "STRING", "Why it was declined, as a code, for failed payments."),
    createdAt("When it was made, for revenue over time."),
  ],
})

const refunds = money({
  name: "stripe_refunds",
  description: "Every Stripe refund and its reason code.",
  copy: history,
  through: byCharge,
  fields: [
    id("refund"),
    field("charge_id", "STRING", "The charge it returned, for net revenue per customer."),
    field("payment_intent_id", "STRING", "Joins it to the app's own payment row."),
    field("status", "STRING", "Whether the refund went through."),
    field("amount_minor", "INT64", "How much was returned, in the currency's smallest unit."),
    currency,
    field("reason", "STRING", "Why, as Stripe's code."),
    field("failure_reason", "STRING", "Why the refund failed, if it did, as a code."),
    createdAt("When it was made, for net revenue over time."),
  ],
})

const disputes = money({
  name: "stripe_disputes",
  description: "Every Stripe dispute and how it stands. No evidence.",
  copy: history,
  through: byCharge,
  fields: [
    id("dispute"),
    field("charge_id", "STRING", "The charge it is about, for net revenue per customer."),
    field("payment_intent_id", "STRING", "Joins it to the app's own payment row."),
    field("status", "STRING", "Whether it is open, won or lost."),
    field("amount_minor", "INT64", "How much is disputed, in the currency's smallest unit."),
    currency,
    field("reason", "STRING", "Why, as Stripe's code."),
    createdAt("When it was opened."),
  ],
})

const invoices = money({
  name: "stripe_invoices",
  description: "Every Stripe invoice, the unpaid and failed ones too.",
  copy: history,
  through: byCustomer,
  fields: [
    id("invoice"),
    field("customer_id", "STRING", "The Stripe customer it belongs to, to count money per customer."),
    field("subscription_id", "STRING", "The subscription it bills, for recurring revenue."),
    field("payment_intent_id", "STRING", "The payment that paid it, to join it to its charge."),
    field("status", "STRING", "Whether it was paid, for failed payments."),
    field("billing_reason", "STRING", "A new plan, a renewal or a change of plan, for recurring revenue."),
    field("amount_due_minor", "INT64", "How much was owed, in the currency's smallest unit."),
    field("amount_paid_minor", "INT64", "How much was paid."),
    field("amount_remaining_minor", "INT64", "How much is still owed, for failed payments."),
    field("total_minor", "INT64", "The invoice's total."),
    currency,
    field("attempt_count", "INT64", "How many times payment was tried, for failed payments."),
    field("attempted", "BOOL", "Whether payment was tried at all."),
    field("next_attempt_at", "TIMESTAMP", "When payment is tried again."),
    field("paid_at", "TIMESTAMP", "When it was paid, for revenue over time."),
    createdAt("When it was made, for recurring revenue."),
  ],
})

const invoiceLines = money({
  name: "stripe_invoice_lines",
  description: "What each Stripe invoice charged for, and for which period. No description.",
  copy: history,
  through: [{ column: "invoice_id", table: "stripe_invoices", its: "id" }],
  fields: [
    id("line"),
    field("invoice_id", "STRING", "The invoice it is on."),
    field("subscription_id", "STRING", "The subscription it bills, for recurring revenue."),
    field("price_id", "STRING", "Which plan and price it bills."),
    field("amount_minor", "INT64", "How much, in the currency's smallest unit; minus is a credit."),
    field("discount_minor", "INT64", "What was taken off it, for recurring revenue as it is paid."),
    currency,
    field("quantity", "INT64", "How many of the price, for recurring revenue."),
    field("proration", "BOOL", "Whether it is part of a change of plan, for expansion and contraction."),
    field("period_start", "TIMESTAMP", "From when it pays, for recurring revenue."),
    field("period_end", "TIMESTAMP", "Until when it pays, for recurring revenue."),
    createdAt("When its invoice was made."),
  ],
})

const subscriptionStates = money({
  name: "stripe_subscription_states",
  description: "Every Stripe subscription as Stripe has it now, with its cancellation reason codes.",
  copy: { kind: "mirror" },
  through: byCustomer,
  fields: [
    id("subscription"),
    field("customer_id", "STRING", "The Stripe customer it belongs to, to count money per customer."),
    field("status", "STRING", "Whether it is active, late, paused or ended."),
    field("price_id", "STRING", "Which plan and price it is on."),
    field("monthly_minor", "INT64", "What it brings in a month, for recurring revenue."),
    currency,
    field("billing_interval", "STRING", "Whether it is billed monthly or yearly.", "interval"),
    field("billing_interval_count", "INT64", "Every how many of those.", "interval_count"),
    field("quantity", "INT64", "How many of the price, for recurring revenue."),
    field("current_period_start", "TIMESTAMP", "When the paid period began."),
    field("current_period_end", "TIMESTAMP", "When it ends or renews."),
    field("cancel_at_period_end", "BOOL", "Whether it is set to end, a strong sign of leaving."),
    field("cancel_at", "TIMESTAMP", "When it is set to end."),
    field("canceled_at", "TIMESTAMP", "When it was cancelled."),
    field("ended_at", "TIMESTAMP", "When it ended, for churn."),
    field("trial_end", "TIMESTAMP", "When a trial ends."),
    field("collection_paused", "BOOL", "Whether payment is paused."),
    field("cancel_reason", "STRING", "Why it ended, as Stripe's code."),
    field("cancel_feedback", "STRING", "What the person chose as the reason, as Stripe's code; never what they wrote."),
    createdAt("When it began, for cohorts."),
  ],
})

const events = money({
  name: "stripe_events",
  description: "Stripe's own event log, as ids, states, amounts and reason codes.",
  copy: history,
  through: byCustomer,
  fields: [
    id("event"),
    field("type", "STRING", "What happened, for failed payments, changes of plan and churn."),
    field("object_kind", "STRING", "What it happened to: an invoice, a subscription, a charge."),
    field("object_id", "STRING", "Which one it happened to."),
    field("customer_id", "STRING", "The Stripe customer it belongs to."),
    field("subscription_id", "STRING", "The subscription it is about, if any."),
    field("amount_minor", "INT64", "The amount it is about, in the currency's smallest unit."),
    currency,
    field("status", "STRING", "The state after it, as Stripe's code."),
    field("previous_status", "STRING", "The state before it, for changes of a subscription."),
    field("reason", "STRING", "A failure, refund, dispute or cancellation reason, as Stripe's code."),
    field("price_id", "STRING", "The plan and price of a subscription after a change of it."),
    field("monthly_minor", "INT64", "What it brings in a month after it, for expansion and contraction."),
    field("previous_price_id", "STRING", "The price it had before the change."),
    createdAt("When it happened, for money over time."),
  ],
})

export const MONEY_TABLES: readonly WarehouseTable[] = [
  balanceEntries, charges, refunds, disputes, invoices, invoiceLines, subscriptionStates, events,
]
