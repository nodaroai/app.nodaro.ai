import type Stripe from "stripe"
import { config } from "../../../lib/config.js"
import type { StripeKind, StripeSource } from "./pull.js"

/** Stripe's most per page. */
const PAGE = 100

/** Stripe's own lists, each read to its end. Reads only: nothing is created or changed at Stripe. */
export function stripeSource(stripe: Stripe): StripeSource {
  const list = (kind: StripeKind, since: number | null): AsyncIterable<unknown> => {
    const created = since === null ? {} : { created: { gte: since } }
    switch (kind) {
      case "balance":
        return stripe.balanceTransactions.list({ limit: PAGE, ...created })
      case "charges":
        return stripe.charges.list({ limit: PAGE, ...created })
      case "refunds":
        return stripe.refunds.list({ limit: PAGE, ...created })
      case "disputes":
        return stripe.disputes.list({ limit: PAGE, ...created })
      case "invoices":
        return stripe.invoices.list({ limit: PAGE, expand: ["data.payments"], ...created })
      case "subscriptions":
        return stripe.subscriptions.list({ limit: PAGE, status: "all" })
      case "events":
        return stripe.events.list({ limit: PAGE, ...created })
    }
  }
  return { list, invoiceLines: (invoiceId) => stripe.invoices.listLineItems(invoiceId, { limit: PAGE }) }
}

/**
 * Whether a key reads the live account. The nightly pull reads nothing else: a
 * test account's objects would sit beside real money in the same tables.
 */
export function isLiveKey(key: string): boolean {
  return /^(sk|rk)_live_/.test(key.trim())
}

/** Why no payments are read here; null where there is a live account to read. */
export const paymentsOff = (): string | null => (isLiveKey(config.STRIPE_SECRET_KEY ?? "") ? null : "there is no live payment account here")
