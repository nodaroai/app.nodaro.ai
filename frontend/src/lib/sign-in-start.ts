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
