/**
 * How a sign-in tells us the account is blocked.
 *
 * An admin's block bans the account in GoTrue, which then refuses it with the
 * error code `user_banned`: on the AuthError of a password or SSO sign-in, and
 * as `error_code` on the URL an OAuth sign-in returns to (query or fragment,
 * depending on the flow). One place reads both, so every sign-in path shows
 * the same sentence.
 */

const BANNED = "user_banned"

/** A sign-in call failed because the account is blocked. */
export function isBlockedSignIn(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === BANNED
}

/** The OAuth callback URL says the account is blocked. */
export function isBlockedCallback(search: string, hash: string): boolean {
  const query = new URLSearchParams(search)
  const fragment = new URLSearchParams(hash.replace(/^#/, ""))
  return query.get("error_code") === BANNED || fragment.get("error_code") === BANNED
}

/**
 * The address a sign-in returned to carries an error of any kind (query or
 * fragment): the person cancelled at the provider, the sign-in expired or was
 * replayed by the browser's Back button, the provider failed. No session will
 * come of it. A blocked account is one of these: ask `isBlockedCallback` first
 * where it has its own notice.
 */
export function isFailedCallback(search: string, hash: string): boolean {
  const query = new URLSearchParams(search)
  const fragment = new URLSearchParams(hash.replace(/^#/, ""))
  return [query, fragment].some(
    (params) => params.has("error") || params.has("error_code") || params.has("error_description"),
  )
}

/** The way a sign-in was tried on the sign-in page. */
export type SignInWay = "google" | "password" | "sso"

/**
 * The kind of error a sign-in try came back with, for the count of them (no
 * word of the error itself is kept): the account is blocked, the request never
 * arrived, the address or password was refused, the sign-in provider refused,
 * or anything else.
 */
export function signInErrorKind(err: unknown, way: SignInWay): "blocked" | "network" | "wrong-password" | "provider-refused" | "other" {
  if (isBlockedSignIn(err)) return "blocked"
  const e = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; name?: unknown; status?: unknown }
  if (err instanceof TypeError || e.name === "AuthRetryableFetchError" || e.status === 0) return "network"
  if (e.code === "invalid_credentials") return "wrong-password"
  return way === "password" ? "other" : "provider-refused"
}
