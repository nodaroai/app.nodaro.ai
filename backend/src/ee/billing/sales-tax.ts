/**
 * The sales tax (VAT) a deployment adds to its prices.
 *
 * Off unless `STRIPE_TAX_RATE` names a tax rate of the deployment's own Stripe
 * account. That one object is the only place the percentage is written: Stripe
 * charges by it, and every page states what is read from it, so the two cannot
 * differ. The prices themselves stay before tax.
 *
 * It fails closed: a rate that is named but cannot be read, is archived, or is
 * included in the price sells nothing, because a checkout without it would
 * charge less than is owed and one stated wrongly would charge more than the
 * page said.
 *
 * Credits are always sized on the amount before tax. What is recorded as paid
 * is the whole amount, so a refund (also a whole amount) takes back its share.
 */
import type Stripe from "stripe"
import { config } from "../../lib/config.js"
import { getStripe } from "./stripe-client.js"

export interface SalesTax {
  /** The Stripe tax rate's id. */
  readonly id: string
  /** Its name on the invoice, e.g. "VAT". */
  readonly label: string
  /** Percent added to the price, e.g. 18. */
  readonly percent: number
}

/** The tax is set but cannot be applied: nothing may be sold without it. */
export class SalesTaxUnavailableError extends Error {}

const FRESH_MS = 5 * 60_000
const REQUEST: Stripe.RequestOptions = { timeout: 5_000, maxNetworkRetries: 1 }

let kept: { readonly tax: SalesTax; readonly readAt: number } | null = null

export function __resetSalesTaxForTests(): void {
  kept = null
}

/** The tax added to every price, or null where the deployment adds none (no Stripe call is then made). */
export async function readSalesTax(): Promise<SalesTax | null> {
  const id = (config.STRIPE_TAX_RATE ?? "").trim()
  if (!id) return null
  if (kept && kept.tax.id === id && Date.now() - kept.readAt < FRESH_MS) return kept.tax
  let rate: Stripe.TaxRate
  try {
    rate = await getStripe().taxRates.retrieve(id, {}, REQUEST)
  } catch (err) {
    throw new SalesTaxUnavailableError(`sales tax: Stripe tax rate ${id} could not be read: ${(err as Error).message}`)
  }
  if (!rate.active || rate.inclusive || !(rate.percentage > 0)) {
    throw new SalesTaxUnavailableError(`sales tax: Stripe tax rate ${id} must be active, exclusive (added to the price) and above 0%`)
  }
  const tax: SalesTax = { id, label: rate.display_name, percent: rate.percentage }
  kept = { tax, readAt: Date.now() }
  return tax
}

/** The tax on an amount in cents, rounded to the cent as Stripe rounds it. */
export function taxCentsOn(cents: number, tax: SalesTax | null): number {
  return tax ? Math.round((cents * tax.percent) / 100) : 0
}

/** Checkout parameters with the tax on them: on each line of a purchase, on the whole subscription (its renewals and plan changes too) of a plan. */
export function withSalesTax(params: Stripe.Checkout.SessionCreateParams, tax: SalesTax | null): Stripe.Checkout.SessionCreateParams {
  if (!tax) return params
  if (params.mode === "subscription") {
    return { ...params, subscription_data: { ...params.subscription_data, default_tax_rates: [tax.id] } }
  }
  return { ...params, line_items: params.line_items?.map((line) => ({ ...line, tax_rates: [tax.id] })) }
}
