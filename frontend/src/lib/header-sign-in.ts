/**
 * Asking Nodaro's site header for its sign-in window: the window over the
 * page that every Nodaro product's "Log in" opens (the Google button, the
 * product-updates box, the terms).
 *
 * The ask is a cancelable window event, and the header cancels it when it
 * opened the window. Nobody cancelling it (no header on the page, one that
 * has not loaded yet, a header that predates the window, a white-label one),
 * the page signs in as it always did. The event's name is the header's own
 * contract; it is spelled here, not imported, so a build without the header
 * package (community, business, public CI) asks the same way and is simply
 * never answered.
 */
const OPEN_SIGN_IN = "nodaro:open-sign-in"

/** `true` when the header opened its sign-in window: the page then does nothing more. */
export function openHeaderSignIn(): boolean {
  if (typeof window === "undefined") return false
  const ask = new CustomEvent(OPEN_SIGN_IN, { cancelable: true, detail: { reason: "action" } })
  return !window.dispatchEvent(ask)
}
