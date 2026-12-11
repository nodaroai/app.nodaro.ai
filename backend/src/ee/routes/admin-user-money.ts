import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from "fastify"
import type Stripe from "stripe"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { config, hasCredits } from "../../lib/config.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { requireAdminInApp } from "../middleware/require-admin-in-app.js"
import { invoiceDocument } from "../billing/billing-documents.js"
import { getStripe } from "../billing/stripe-client.js"
import { stripeCustomerIdOf } from "../billing/stripe-customer.js"
import { readChargesByJob, readJobs, readLedger, readOptional, readPaidEvents, readPayments, readTrackingStart } from "../journey/dashboard-reads.js"
import { readSubscription } from "../journey/overview-reads.js"
import { liveSetOf, type LiveSet } from "../journey/payment-liveness.js"
import { readPaymentModes } from "../journey/payment-modes.js"
import { buildProfitView, earliest, periodRange, PROFIT_PERIODS, trendStart, type ProfitView } from "../journey/profit.js"
import { buildPurchasesView, type InvoiceFacts } from "../journey/purchases.js"
import { matchWithProvider, readPersonMoney, type ProviderMoney } from "../analytics/person-money.js"
import type { PeriodRange } from "../journey/profit.js"

/**
 * The money parts of the admin's per-user dashboard. Cloud only: without
 * credits there is no billing, and the routes are not registered (404), like
 * every other credit route.
 *
 * GET /v1/admin/users/:id/profit?period=this-month|last-month|all   what the
 *   account paid (real money only), what its jobs cost the platform, the
 *   credits it received and used, per medium, and a six-month trend
 *   (journey/profit.ts says how each number is read).
 * GET /v1/admin/users/:id/purchases   each payment and refund with its
 *   document and a link to exactly that object in the Stripe dashboard; the
 *   customer and the current plan.
 *
 * Admins only; the routes write nothing. Payment fees are what Stripe itself
 * says of the account (read once a night, ee/analytics/person-money.ts), with
 * whether what the app recorded is what Stripe has; until that was read, fees
 * are unknown (`fees: null`).
 *
 * Where provider details are hidden (lib/provider-details.ts) the profit
 * answers what the account paid and the credits, never what its jobs cost the
 * platform nor the profit worked out from that (`profitWithoutCost`).
 */

export const MAX_INVOICES = 100
const LEDGER_MAX = 5000

const userParams = z.object({ id: z.uuid() })
const profitQuery = z.object({ period: z.enum(PROFIT_PERIODS).default("this-month") })

function badRequest(reply: FastifyReply, message: string) {
  return reply.status(400).send({ error: { code: "validation_error", message } })
}

const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: "not_found", message: "User not found" } })

async function accountExists(id: string): Promise<boolean> {
  return (await readOptional<{ id: string }>(supabase.from("profiles").select("id").eq("id", id).maybeSingle())) !== null
}

/** The account's payments, and what is known of each one's mode: the recorded steps first, then Stripe for the rest. */
async function readPaymentsAndModes(userId: string) {
  const [payments, events, trackingStart] = await Promise.all([readPayments(userId), readPaidEvents(userId), readTrackingStart()])
  const known = liveSetOf(events.rows, trackingStart)
  const live: LiveSet = { ...known, modes: await readPaymentModes(payments.rows, known, config.STRIPE_SECRET_KEY, getStripe) }
  return { payments, live }
}

function invoiceFacts(invoice: Stripe.Invoice): InvoiceFacts | null {
  const doc = invoiceDocument(invoice)
  if (!doc) return null
  return {
    id: doc.id,
    number: doc.number,
    status: doc.status,
    hostedUrl: doc.url,
    pdfUrl: doc.pdfUrl,
    description: doc.description,
    livemode: typeof invoice.livemode === "boolean" ? invoice.livemode : null,
  }
}

/**
 * The customer's invoices by id. When Stripe cannot be reached the failure is
 * logged and the answer says `invoicesUnavailable: true`; the stored payments
 * are still listed, without their invoice links.
 */
async function readInvoices(customerId: string | null, log: FastifyBaseLogger): Promise<{ readonly invoices: ReadonlyMap<string, InvoiceFacts>; readonly unavailable: boolean }> {
  if (!customerId) return { invoices: new Map(), unavailable: false }
  try {
    const list = await getStripe().invoices.list({ customer: customerId, limit: MAX_INVOICES })
    const facts = list.data.map(invoiceFacts).filter((f): f is InvoiceFacts => f !== null)
    return { invoices: new Map(facts.map((f) => [f.id, f])), unavailable: false }
  } catch (err) {
    log.warn({ err }, "admin purchases: Stripe invoices could not be read")
    return { invoices: new Map(), unavailable: true }
  }
}

/**
 * The profit view without what the account's jobs cost the platform: the cost
 * by outcome, by medium and by month, the free credits' cost, and the profit
 * (paid less that cost). Every other field keeps its place.
 */
export function profitWithoutCost(view: ProfitView) {
  const { cost: _cost, freeCreditCost: _free, freeCreditCostBasis: _basis, profit: _profit, profitExcludesFees: _excludes, ...rest } = view
  return {
    ...rest,
    byKind: rest.byKind.map(({ cost: _kindCost, ...row }) => row),
    trend: rest.trend.map(({ cost: _monthCost, ...month }) => month),
  }
}

/** What Stripe says of the account; null while the nightly read has not reached this database. */
async function readProvider(userId: string, range: PeriodRange, log: FastifyBaseLogger): Promise<ProviderMoney | null> {
  try {
    return await readPersonMoney(userId, range)
  } catch (err) {
    log.warn({ err }, "admin profit: what Stripe says of the account could not be read")
    return null
  }
}

export async function adminUserMoneyRoutes(app: FastifyInstance) {
  if (!hasCredits()) return

  app.get("/v1/admin/users/:id/profit", { preHandler: requireAdminInApp }, async (req, reply) => {
    const params = userParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, "Invalid user id")
    const query = profitQuery.safeParse(req.query ?? {})
    if (!query.success) return badRequest(reply, "period must be this-month, last-month or all")
    const userId = params.data.id
    try {
      if (!(await accountExists(userId))) return notFound(reply)
      const now = Date.now()
      const range = periodRange(query.data.period, now)
      const from = earliest(range.from, trendStart(now))
      const [{ payments, live }, jobs, charges, ledger, provider] = await Promise.all([
        readPaymentsAndModes(userId),
        readJobs(userId, { from }),
        readChargesByJob(userId, { from }),
        readLedger(userId, range, LEDGER_MAX),
        readProvider(userId, range, req.log),
      ])
      const view = buildProfitView({
        fees: provider ? { amount: provider.period.fees, until: provider.until } : null,
        provider: provider ? matchWithProvider(provider, payments, live) : null,
        period: query.data.period,
        now,
        payments: payments.rows,
        live,
        jobs: jobs.rows,
        charges: charges.charges,
        ledger: ledger.rows,
        truncated: payments.truncated || jobs.truncated || charges.truncated || ledger.truncated,
      })
      return providerDetailsHidden() ? profitWithoutCost(view) : view
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the profit")
    }
  })

  app.get("/v1/admin/users/:id/purchases", { preHandler: requireAdminInApp }, async (req, reply) => {
    const params = userParams.safeParse(req.params ?? {})
    if (!params.success) return badRequest(reply, "Invalid user id")
    const userId = params.data.id
    try {
      if (!(await accountExists(userId))) return notFound(reply)
      const [{ payments, live }, customerId, subscription] = await Promise.all([
        readPaymentsAndModes(userId),
        stripeCustomerIdOf(userId),
        readSubscription(userId),
      ])
      const invoices = await readInvoices(customerId, req.log)
      return buildPurchasesView({
        payments: payments.rows,
        live,
        invoices: invoices.invoices,
        invoicesUnavailable: invoices.unavailable,
        customerId,
        subscription,
        truncated: payments.truncated,
      })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to load the purchases")
    }
  })
}
