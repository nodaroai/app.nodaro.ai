import type { BillingPlansResult } from "@nodaro/sdk/billing"

export type SalesTax = NonNullable<BillingPlansResult["tax"]>

/** What a price comes to with the tax, in dollars, rounded to the cent as Stripe charges it. */
export function withTax(price: number, tax: SalesTax): number {
  const cents = Math.round(price * 100)
  return (cents + Math.round((cents * tax.percent) / 100)) / 100
}
