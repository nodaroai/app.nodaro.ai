/**
 * What a purchase surface says when a purchase could not be started.
 *
 * While purchases are paused on an account the server refuses a checkout, a
 * credit load, a plan upgrade and the billing portal with `403
 * purchase_locked`; the API client turns that into a `PurchaseLockedError`
 * whose message is the pause notice in the interface language. Every surface
 * shows that notice instead of its own "could not open" line, so the person
 * learns it will pass by itself rather than trying again and again.
 *
 * The error is read by its name, so a surface needs nothing from the API
 * client to ask.
 */

/** The `name` a `PurchaseLockedError` carries. */
export const PURCHASE_LOCKED_ERROR = "PurchaseLockedError"

/** The pause notice when purchases are paused on the account, `fallback` for any other failure. */
export function purchaseFailureMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.name === PURCHASE_LOCKED_ERROR ? err.message : fallback
}
