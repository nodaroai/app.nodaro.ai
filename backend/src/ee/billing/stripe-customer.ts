import { supabase } from "../../lib/supabase.js"
import { getStripe } from "./stripe-client.js"
import { createStripeCustomer } from "./stripe-english.js"

/**
 * The person's Stripe customer id, `null` when they never reached Stripe.
 * Throws on a database error: a missing customer and a failed read are not
 * the same answer, and only the first means "nothing to show".
 */
export async function stripeCustomerIdOf(userId: string): Promise<string | null> {
  const { data, error } = await supabase.from("stripe_customers").select("stripe_customer_id").eq("user_id", userId).maybeSingle()
  if (error) throw new Error(`stripe_customers lookup failed: ${error.message}`)
  const id = data?.stripe_customer_id
  return typeof id === "string" && id ? id : null
}

/**
 * The person's Stripe customer, created on first need: the one every
 * Checkout of theirs is opened on. The webhooks and the purchase checks find
 * whose a payment is through the customer's row in `stripe_customers`, so a
 * Checkout is never opened on a customer that table does not map to the
 * person.
 *
 * Safe when two Checkouts are asked for at once, the way
 * `ensureOrgStripeCustomer` is (org-customer.ts): the table holds one row per
 * person. Both requests of a person with no customer yet create one, and only
 * one row can hold the person: the other request reads that row, opens its
 * Checkout on the customer it names, and deletes the one it made, on which
 * nothing was ever opened. (Before, the second customer stayed unmapped and
 * its Checkout was opened anyway: a payment made there named nobody the
 * purchase checks could find, and they never saw it.)
 *
 * Throws when the row is neither written nor readable: no Checkout then,
 * rather than one on a customer nobody is mapped to.
 */
export async function ensureUserStripeCustomer(userId: string): Promise<string> {
  const existing = await stripeCustomerIdOf(userId)
  if (existing) return existing

  const { data: profile } = await supabase.from("profiles").select("email").eq("id", userId).maybeSingle()
  const email = (profile as { email?: string | null } | null)?.email
  const customer = await createStripeCustomer({ email: email ?? undefined, metadata: { userId } })

  const { error } = await supabase.from("stripe_customers").insert({ user_id: userId, stripe_customer_id: customer.id })
  if (!error) return customer.id

  // An error does not prove the row was not written: an answer lost on its
  // way back reads the same. So the row is read again. It names this customer
  // (the write went through), another one (a request made at the same moment
  // wrote first: its customer is the answer, and this one is deleted), or none
  // (the write failed: no Checkout). Only a customer the row does NOT name is
  // ever deleted. One kept when the row cannot be read is inert, and deleting
  // it could leave the row naming a deleted customer.
  const mapped = await stripeCustomerIdOf(userId)
  if (mapped === customer.id) return mapped
  if (mapped !== null) {
    await discardCustomer(customer.id)
    return mapped
  }
  throw new Error(`stripe_customers insert failed: ${error.message}`)
}

/** Delete a customer no row names and nothing was opened on. A failure leaves an empty customer at Stripe, and is logged. */
async function discardCustomer(customerId: string): Promise<void> {
  try {
    await getStripe().customers.del(customerId)
  } catch (err) {
    console.warn(`[billing] could not delete the unused Stripe customer ${customerId}:`, (err as Error).message)
  }
}
