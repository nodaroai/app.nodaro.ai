import {
  markSignInStartCompleted,
  markSignInStartRetried,
  planSignInRecovery,
  readSignInStart,
  rememberSignInStart,
  signInReturnError,
  type SignInRecovery,
} from "@nodaro/sdk/supabase"
import type { NavigateFunction } from "react-router-dom"
import { leaveTo } from "@/lib/leave-page"
import { DEFAULT_SIGN_IN_PATH, followSignInRedirect, sameSitePath } from "@/lib/sign-in-redirect"
import { SESSION_COOKIE_DOMAIN } from "@/lib/session-cookie-domain"

/**
 * This app's side of the sign-in start (`@nodaro/sdk/supabase`,
 * `sign-in-start.ts`): noting a Google sign-in begun here, and recovering one
 * the auth server returned as a failure to this app's root, its site address,
 * wherever it began (this app, the site's sign-in page at nodaro.ai, …).
 */

const COOKIE = { cookieDomain: SESSION_COOKIE_DOMAIN }

/**
 * Note a Google sign-in about to leave this page for the provider: this page
 * (its way back included) is where a failure is said, `returnTo` where the
 * provider returns, and the page's `?redirect=` (or `?return_to=`) where the
 * person is going. Never throws.
 */
export function noteSignInStart(returnTo: string): void {
  try {
    const query = new URLSearchParams(window.location.search)
    const path = sameSitePath(query.get("redirect") ?? query.get("return_to")) ?? DEFAULT_SIGN_IN_PATH
    rememberSignInStart({ login: window.location.href, returnTo, target: `${window.location.origin}${path}` }, COOKIE)
  } catch {
    // The sign-in goes on without the recovery.
  }
}

/** The sign-in completed here: a later replay of its return continues instead of starting again. */
export function noteSignInCompleted(): void {
  markSignInStartCompleted(COOKIE)
}

/** What a failed return to this app's root does, from its address and whether a session exists. */
export function recoveryFor(search: string, hash: string, signedIn: boolean): { readonly plan: SignInRecovery; readonly errorCode: string; readonly startHost: string | null } {
  const error = signInReturnError(search, hash)
  const start = readSignInStart()
  const errorCode = error?.code ?? "unknown"
  const plan = planSignInRecovery({
    start,
    signedIn,
    errorCode,
    fallback: { login: `${window.location.origin}/login`, target: `${window.location.origin}${DEFAULT_SIGN_IN_PATH}` },
  })
  return { plan, errorCode, startHost: start ? new URL(start.login).host : null }
}

/**
 * Go to `href`: one of this app's pages in place, any other page of this site
 * or another Nodaro site by a full page load that replaces this one (the
 * address that carried the error is not kept in the history).
 */
export function goTo(navigate: NavigateFunction, href: string): void {
  const url = new URL(href, window.location.origin)
  if (url.origin === window.location.origin) followSignInRedirect(navigate, `${url.pathname}${url.search}${url.hash}`)
  else leaveTo(url.href)
}

/** Mark the start retried (so a second failure stops), then open Google again with the same way back. */
export async function retrySignIn(
  signInWithOAuth: (args: { provider: "google"; options: { redirectTo: string } }) => Promise<{ error: unknown }>,
  returnTo: string,
): Promise<boolean> {
  markSignInStartRetried(COOKIE)
  try {
    const { error } = await signInWithOAuth({ provider: "google", options: { redirectTo: returnTo } })
    return !error
  } catch {
    return false
  }
}

/**
 * The failures a restart of the sign-in completes: the browser no longer holds
 * the PKCE verifier its code is exchanged with (auth-js's own
 * `pkce_code_verifier_not_found`, or a verifier the auth server does not
 * match, `bad_code_verifier`), or the auth server no longer holds the flow
 * state the verifier belongs to (`flow_state_not_found`). Every other failure
 * (a refusal at the provider, a blocked account, an expired flow) is said,
 * never retried.
 */
const LOST_VERIFIER_CODES: ReadonlySet<string> = new Set(["flow_state_not_found", "bad_code_verifier", "pkce_code_verifier_not_found"])

/** The code of a return that brought a code and nothing to exchange it with: this browser holds no verifier for it. */
export const NO_VERIFIER_CODE = "pkce_code_verifier_not_found"

/** The code of a return whose exchange did not answer within {@link SIGN_IN_CALLBACK_WAIT_MS}. */
export const CALLBACK_TIMEOUT_CODE = "callback_timeout"

/** How long the callback waits for the code exchange to answer before saying the sign-in did not complete. */
export const SIGN_IN_CALLBACK_WAIT_MS = 30_000

/** Whether a sign-in failure is a lost verifier: the one a restart completes. */
export function isLostVerifier(errorCode: string): boolean {
  return LOST_VERIFIER_CODES.has(errorCode)
}

/**
 * The code of an auth error, as the event reports it: the error's own code
 * (the code exchange's), else the code the auth server put on the address (an
 * error read from it), else `flow_state_not_found` for an invalid flow state
 * that carries none, else its class name; `unknown` for anything else.
 */
export function signInErrorCode(error: unknown): string {
  if (typeof error !== "object" || error === null) return "unknown"
  const { code, details, message, name } = error as { code?: unknown; details?: { code?: unknown }; message?: unknown; name?: unknown }
  if (typeof code === "string" && code) return code
  if (typeof details?.code === "string" && details.code) return details.code
  if (typeof message === "string" && /invalid flow state/i.test(message)) return "flow_state_not_found"
  return typeof name === "string" && name ? name : "unknown"
}

/**
 * Where to start again a sign-in that came back to the callback with a lost
 * verifier: the start's own way back, once (`planSignInRecovery`, which marks
 * nothing; `retrySignIn` marks the start retried). Null for any other failure,
 * for a start already retried or completed, and with no start known.
 */
export function lostVerifierRetry(errorCode: string): { readonly returnTo: string } | null {
  if (!isLostVerifier(errorCode)) return null
  const plan = planSignInRecovery({
    start: readSignInStart(),
    signedIn: false,
    errorCode,
    fallback: { login: `${window.location.origin}/login`, target: `${window.location.origin}${DEFAULT_SIGN_IN_PATH}` },
  })
  return plan.kind === "retry" ? { returnTo: plan.returnTo } : null
}
