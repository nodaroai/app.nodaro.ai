/**
 * A Stripe payment event, read as one payment attempt of an account.
 *
 * Only attempts the customer started are read: a first plan payment, a plan
 * change, a credit purchase. A renewal Stripe collects on its own, and an
 * auto-recharge the card on file makes, are nobody trying a card, so they are
 * not attempts (`attemptFromEvent` answers null).
 *
 * Nothing that identifies a card or a person leaves this file in the clear:
 * the card is a keyed digest of Stripe's fingerprint plus its brand and last
 * four digits, and the cardholder's name a keyed digest only.
 */
import { createHmac } from "node:crypto"
import type Stripe from "stripe"
import { config } from "../../../lib/config.js"
import { getStripe } from "../stripe-client.js"
import type { RefusedBy } from "./rules.js"

export type GuardProduct = "plan" | "upgrade" | "credits"

export interface PaymentAttempt {
  readonly eventId: string
  readonly livemode: boolean
  readonly occurredAt: string
  readonly customerId: string
  readonly paymentIntentId: string
  readonly chargeId: string | null
  readonly product: GuardProduct
  readonly amountMinor: number
  readonly currency: string
  readonly succeeded: boolean
  readonly refusedBy: RefusedBy | null
  readonly failureCode: string | null
  readonly declineCode: string | null
  readonly cardKey: string | null
  readonly cardholderKey: string | null
  readonly cardBrand: string | null
  readonly cardLast4: string | null
}

const ATTEMPT_EVENTS = new Set(["payment_intent.succeeded", "payment_intent.payment_failed"])

export function isAttemptEvent(event: Stripe.Event): boolean {
  return ATTEMPT_EVENTS.has(event.type)
}

/**
 * A keyed digest: the same value always reads the same, and reading it back
 * needs the server's key. With no key there is no digest: an unkeyed one could
 * be guessed from a list of names, so nothing is kept instead.
 */
function digest(kind: string, value: string): string | null {
  const key = config.SUPABASE_SERVICE_ROLE_KEY
  if (!key) return null
  return createHmac("sha256", key).update(`${kind}:${value}`).digest("hex").slice(0, 40)
}

export function cardKeyOf(fingerprint: string | null | undefined): string | null {
  return fingerprint ? digest("card", fingerprint) : null
}

/** The name as typed, without case, accents, punctuation or spacing differences. */
export function cardholderKeyOf(name: string | null | undefined): string | null {
  const plain = (name ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
  return plain ? digest("cardholder", plain) : null
}

/**
 * What was being bought, from the invoice the payment belongs to: none is a
 * purchase made on a Checkout page of its own (`purchaseOf` says which). Null
 * when the customer did not start it (a renewal, or an invoice that is not ours).
 */
export function productOf(invoice: { readonly billingReason: string | null } | null): GuardProduct | null {
  if (!invoice) return "credits"
  if (invoice.billingReason === "subscription_create") return "plan"
  if (invoice.billingReason === "subscription_update") return "upgrade"
  return null
}

/**
 * Who refused a failed attempt: `blocked` is Stripe's own refusal (its
 * screening, or a rule or block list of this account), `issuer_declined` the
 * card's bank.
 */
function refusedByOf(charge: Stripe.Charge | null): RefusedBy {
  const type = charge?.outcome?.type
  if (type === "blocked") return "stripe"
  if (type === "issuer_declined") return "bank"
  return "other"
}

const idOf = (ref: string | { id: string } | null | undefined): string | null => (typeof ref === "string" ? ref : (ref?.id ?? null))

/** The charge an attempt event speaks of: the failed one, else the payment's latest. */
export function chargeIdOf(event: Stripe.Event): string | null {
  const pi = event.data.object as Stripe.PaymentIntent
  if (event.type === "payment_intent.payment_failed") return pi.last_payment_error?.charge ?? idOf(pi.latest_charge)
  return idOf(pi.latest_charge)
}

/**
 * The attempt an event describes, or null when it is not one. `charge` is the
 * event's charge when it could be read; `invoice` the invoice the payment
 * belongs to (null: none, a one-time purchase).
 */
export function attemptFromEvent(
  event: Stripe.Event,
  charge: Stripe.Charge | null,
  invoice: { readonly billingReason: string | null } | null,
): PaymentAttempt | null {
  if (!isAttemptEvent(event)) return null
  const pi = event.data.object as Stripe.PaymentIntent
  if (pi.metadata?.kind === "auto_recharge") return null
  const customerId = idOf(pi.customer as string | { id: string } | null)
  if (!customerId) return null
  const product = productOf(invoice)
  if (!product) return null

  const succeeded = event.type === "payment_intent.succeeded"
  const error = succeeded ? null : pi.last_payment_error
  const card = error?.payment_method?.card ?? charge?.payment_method_details?.card ?? null
  const name = error?.payment_method?.billing_details?.name ?? charge?.billing_details?.name ?? null
  const refusedBy = succeeded ? null : refusedByOf(charge)

  return {
    eventId: event.id,
    livemode: event.livemode,
    occurredAt: new Date(event.created * 1000).toISOString(),
    customerId,
    paymentIntentId: pi.id,
    chargeId: charge?.id ?? chargeIdOf(event),
    product,
    amountMinor: pi.amount,
    currency: pi.currency,
    succeeded,
    refusedBy,
    failureCode: error?.code ?? charge?.failure_code ?? null,
    declineCode: charge?.outcome?.reason ?? error?.decline_code ?? null,
    cardKey: cardKeyOf(card?.fingerprint),
    cardholderKey: cardholderKeyOf(name),
    cardBrand: card?.brand ?? null,
    cardLast4: card?.last4 && /^[0-9]{4}$/.test(card.last4) ? card.last4 : null,
  }
}

/** The invoice a payment belongs to, or null when none says so yet. Throws when Stripe cannot say. */
async function invoiceOf(paymentIntentId: string): Promise<{ billingReason: string | null } | null> {
  const payments = await getStripe().invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    limit: 1,
    expand: ["data.invoice"],
  })
  const invoice = payments.data[0]?.invoice
  if (!invoice) return null
  if (typeof invoice === "string" || ("deleted" in invoice && invoice.deleted)) return { billingReason: null }
  return { billingReason: (invoice as Stripe.Invoice).billing_reason ?? null }
}

/**
 * Who started the Checkout a payment was made on, when its session says so
 * (an organization's pack names the member who is buying). Null otherwise.
 */
export async function checkoutActorOf(paymentIntentId: string): Promise<string | null> {
  const sessions = await getStripe().checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 })
  const actor = sessions.data[0]?.metadata?.actorUserId
  return typeof actor === "string" && actor ? actor : null
}

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The account the server named on a customer when it made it: every customer
 * the server makes for an account carries the account's id in its metadata,
 * which only the server can write. Asked of a customer no row maps to an
 * account: two Checkouts opened at once once left an account's second
 * customer so, and the payments made on it went unchecked. Null for a
 * customer that names no account (an organization's names its organization)
 * or was deleted. Throws when Stripe cannot say, even asked twice.
 */
export async function namedAccountOf(customerId: string): Promise<string | null> {
  const customer = await twice(() => getStripe().customers.retrieve(customerId))
  if ("deleted" in customer && customer.deleted) return null
  const named = customer.metadata?.userId
  return typeof named === "string" && ACCOUNT_ID.test(named) ? named.toLowerCase() : null
}

const RETRY_AFTER_MS = 400

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One more try after a short wait: Stripe refuses a burst of reads, which is when attempts matter most. */
async function twice<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch {
    await pause(RETRY_AFTER_MS)
    return read()
  }
}

/** Was the payment made on a Checkout page of its own? A plan's Checkout pays through its invoice and holds no payment. */
async function onItsOwnCheckoutPage(paymentIntentId: string): Promise<boolean> {
  const sessions = await getStripe().checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 })
  return sessions.data.length > 0
}

/**
 * The waits before asking again about a payment that is in no invoice and on
 * no Checkout page of its own. Stripe sends a plan payment's event before the
 * invoice it paid is joined to it: in production a plan payment asked about
 * 1.4 s after it was made had no invoice yet, and was read as a credit
 * purchase (2026-12-02).
 */
export const INVOICE_JOIN_WAITS_MS: readonly number[] = [1_000, 2_000, 3_000]

/**
 * What a payment paid: its invoice, or null for a one-time purchase made on a
 * Checkout page of its own. A payment in neither is asked about again after
 * each wait. Still in neither, it THROWS, so it is never taken for a credit
 * purchase: the caller asks for the event again, when the invoice is there.
 */
async function purchaseOf(paymentIntentId: string): Promise<{ billingReason: string | null } | null> {
  for (const wait of [0, ...INVOICE_JOIN_WAITS_MS]) {
    if (wait > 0) await pause(wait)
    const invoice = await twice(() => invoiceOf(paymentIntentId))
    if (invoice) return invoice
    if (await twice(() => onItsOwnCheckoutPage(paymentIntentId))) return null
  }
  throw new Error(`payment ${paymentIntentId} is in no invoice and on no Checkout page of its own yet`)
}

/**
 * The attempt behind an event, read with what Stripe knows of it. Null when
 * the event is not a customer's attempt. THROWS when Stripe cannot say (each
 * read is tried twice, and a payment its invoice is not joined to yet is asked
 * about again a few times): without the invoice a renewal would count as someone
 * trying a card and a plan as a credit purchase, and without the charge Stripe's
 * own refusal reads as an ordinary one and a card that passed has no card. The
 * caller asks for the event again.
 *
 * `withoutCharge` is for an event too old to ask for again: the attempt is
 * read with what the event itself carries, which is better than not at all.
 */
export async function loadAttempt(event: Stripe.Event, options: { readonly withoutCharge?: boolean } = {}): Promise<PaymentAttempt | null> {
  if (!isAttemptEvent(event)) return null
  const pi = event.data.object as Stripe.PaymentIntent
  if (pi.metadata?.kind === "auto_recharge" || !pi.customer) return null
  const invoice = await purchaseOf(pi.id)
  if (!productOf(invoice)) return null
  const chargeId = chargeIdOf(event)
  let charge: Stripe.Charge | null = null
  if (chargeId) {
    try {
      charge = await twice(() => getStripe().charges.retrieve(chargeId))
    } catch (err) {
      if (!options.withoutCharge) throw err
      console.warn(`[payment-guard] could not read charge ${chargeId}, reading the attempt without it:`, (err as Error).message)
    }
  }
  return attemptFromEvent(event, charge, invoice)
}
