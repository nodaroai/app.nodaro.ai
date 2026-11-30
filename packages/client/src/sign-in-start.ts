/**
 * Where a sign-in started, kept across the provider round trip, for the one
 * page that cannot know it: the auth server's site address.
 *
 * The auth server keeps a sign-in's return address only in its OAuth state.
 * When that state cannot be used (it expired: the person spent longer at the
 * provider than the server allows; it is gone: the provider's return was
 * replayed, by the browser's Back button, after the sign-in completed), the
 * server sends its error to its site address instead, which on Nodaro's sites
 * is not the site the sign-in began on. This cookie, written on the shared
 * cookie domain by the page that starts a sign-in, tells that page where the
 * person was going and how to start the sign-in again.
 *
 * What it holds is checked on the way in and on the way out: every address
 * must be an https address on one of Nodaro's own sites (or on the page's own
 * origin, for a deployment off the shared domain), so a cookie written by
 * anything else cannot turn a failed sign-in into an open redirect.
 */

/** The cookie's name. */
export const SIGN_IN_START_COOKIE = "nodaro-sign-in-start"

/** How long a start is kept: long enough for a slow sign-in and a late Back press, short enough not to outlive the visit. */
export const SIGN_IN_START_MAX_AGE_SECONDS = 30 * 60

/** Nodaro's hosts that serve files, not pages: a sign-in never goes back to one. */
const FILE_HOSTS: readonly string[] = ["cdn.nodaro.ai"]

/** A sign-in as the page that started it described it. */
export interface SignInStart {
  /** The sign-in page it started on, with its own query (its way back): where a failure is said, and where a retry by hand starts. */
  readonly login: string
  /** The address the provider was told to return to (the OAuth `redirectTo`): an automatic retry returns there too. */
  readonly returnTo: string
  /** Where the person was going once signed in. */
  readonly target: string
  /** When it started (ms since the epoch). */
  readonly startedAt: number
  /** An automatic retry has already been made for it: never a second. */
  readonly retried: boolean
  /** It completed: a session came of it. A replay of it later must not start a new sign-in. */
  readonly completed: boolean
}

/** nodaro.ai itself or one of its subdomains (the dot matters: `evilnodaro.ai` is another site). */
export function isNodaroHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === "nodaro.ai" || host.endsWith(".nodaro.ai")
}

/**
 * Whether a sign-in may go to `raw`: an https address on one of Nodaro's own
 * sites, on its default port, with no user name or password in it and not on
 * a file host; or any address on `ownOrigin` (the page's own origin), which
 * covers local development and a deployment off Nodaro's domain. The address
 * is parsed, so look-alikes (`nodaro.ai.evil.com`, `https://nodaro.ai@evil.com`,
 * `javascript:`) are refused.
 */
export function isSignInReturnUrl(raw: unknown, ownOrigin?: string): raw is string {
  if (typeof raw !== "string" || raw === "") return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.username !== "" || url.password !== "") return false
  if (ownOrigin && url.origin === ownOrigin) return true
  if (url.protocol !== "https:" || url.port !== "") return false
  const host = url.hostname.toLowerCase()
  return isNodaroHost(host) && !FILE_HOSTS.some((files) => host === files || host.endsWith(`.${files}`))
}

interface CookieOptions {
  /** The shared cookie domain (".nodaro.ai"); applied only on that domain, host-only elsewhere. */
  readonly cookieDomain?: string | null
}

interface PageOptions {
  /** This page's origin, which is always a valid place to return to. Defaults to `location.origin`. */
  readonly ownOrigin?: string
  /** The clock, for tests. */
  readonly now?: number
}

function pageOrigin(): string | undefined {
  return typeof location === "undefined" ? undefined : location.origin
}

function domainApplies(hostname: string, cookieDomain: string): boolean {
  const bare = cookieDomain.replace(/^\./, "")
  return hostname === bare || hostname.endsWith(`.${bare}`)
}

function cookieAttributes(options: CookieOptions, maxAge: number): string {
  const hostname = typeof location === "undefined" ? "" : location.hostname
  const domain = options.cookieDomain && domainApplies(hostname, options.cookieDomain) ? `; Domain=${options.cookieDomain}` : ""
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : ""
  return `${domain}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`
}

function writeCookie(value: string, options: CookieOptions, maxAge: number): void {
  if (typeof document === "undefined") return
  try {
    document.cookie = `${SIGN_IN_START_COOKIE}=${value}${cookieAttributes(options, maxAge)}`
  } catch {
    // Cookies are not available here (a sandboxed frame): the sign-in still works, without the recovery.
  }
}

function writeStart(start: SignInStart, options: CookieOptions): void {
  const age = Math.max(0, Math.ceil(start.startedAt / 1000 + SIGN_IN_START_MAX_AGE_SECONDS - Date.now() / 1000))
  writeCookie(encodeURIComponent(JSON.stringify(start)), options, age || SIGN_IN_START_MAX_AGE_SECONDS)
}

/**
 * Note that a sign-in is starting, just before the provider is opened. Every
 * address must pass `isSignInReturnUrl` (on the page's own origin included);
 * a start with one that does not is not kept. Never throws.
 */
export function rememberSignInStart(
  start: { readonly login: string; readonly returnTo: string; readonly target: string },
  options: CookieOptions & PageOptions = {}
): void {
  const own = options.ownOrigin ?? pageOrigin()
  if (![start.login, start.returnTo, start.target].every((address) => isSignInReturnUrl(address, own))) return
  writeStart(
    { login: start.login, returnTo: start.returnTo, target: start.target, startedAt: options.now ?? Date.now(), retried: false, completed: false },
    options
  )
}

/** Parse the cookie's value (as `document.cookie` holds it) into a start that is still valid; null otherwise. */
export function parseSignInStart(cookies: string, options: PageOptions = {}): SignInStart | null {
  const pair = cookies
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SIGN_IN_START_COOKIE}=`))
  if (!pair) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(decodeURIComponent(pair.slice(SIGN_IN_START_COOKIE.length + 1)))
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null) return null
  const value = parsed as Record<string, unknown>
  const own = options.ownOrigin ?? pageOrigin()
  const { login, returnTo, target, startedAt } = value
  if (!isSignInReturnUrl(login, own) || !isSignInReturnUrl(returnTo, own) || !isSignInReturnUrl(target, own)) return null
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return null
  const now = options.now ?? Date.now()
  if (startedAt > now + 60_000 || now - startedAt > SIGN_IN_START_MAX_AGE_SECONDS * 1000) return null
  return { login, returnTo, target, startedAt, retried: value.retried === true, completed: value.completed === true }
}

/** The sign-in this browser started last, while it is still valid; null when none. Never throws. */
export function readSignInStart(options: PageOptions = {}): SignInStart | null {
  if (typeof document === "undefined") return null
  try {
    return parseSignInStart(document.cookie, options)
  } catch {
    return null
  }
}

/** Keep the start with `changes` applied (its age unchanged). Nothing when there is none. */
function updateSignInStart(changes: Partial<Pick<SignInStart, "retried" | "completed">>, options: CookieOptions & PageOptions): void {
  const start = readSignInStart(options)
  if (start) writeStart({ ...start, ...changes }, options)
}

/** The sign-in completed: a later replay of it continues instead of starting another. Never throws. */
export function markSignInStartCompleted(options: CookieOptions & PageOptions = {}): void {
  updateSignInStart({ completed: true }, options)
}

/** An automatic retry is being made: never a second. Never throws. */
export function markSignInStartRetried(options: CookieOptions & PageOptions = {}): void {
  updateSignInStart({ retried: true }, options)
}

/** Forget the start. Never throws. */
export function clearSignInStart(options: CookieOptions = {}): void {
  writeCookie("", options, 0)
}

/** The auth server's error on an address a sign-in returned to (query or fragment); null when it carries none. */
export function signInReturnError(search: string, hash: string): { readonly code: string; readonly description: string } | null {
  for (const params of [new URLSearchParams(search), new URLSearchParams(hash.replace(/^#/, ""))]) {
    if (params.has("error") || params.has("error_code") || params.has("error_description")) {
      return {
        code: params.get("error_code") || params.get("error") || "unknown",
        description: params.get("error_description") ?? "",
      }
    }
  }
  return null
}

/**
 * What to do with a sign-in the auth server returned as a failure:
 * - `continue`: the person is signed in after all (a replayed return): go on to `href`.
 * - `retry`: start the sign-in again once, returning to `returnTo`, then going on to `target`.
 * - `failed`: say so on `href` (a sign-in page), where trying again is one click.
 */
export type SignInRecovery =
  | { readonly kind: "continue"; readonly href: string }
  | { readonly kind: "retry"; readonly returnTo: string; readonly target: string }
  | { readonly kind: "failed"; readonly href: string }

/**
 * The recovery for a failed return. `fallback` is what to do with no start to
 * go by: the page's own sign-in page (for `failed`) and default destination
 * (for `continue`). A blocked account is never retried. A start that already
 * completed or was already retried is never retried again, so this can never
 * loop: at most one automatic retry per start, and a start is written only by
 * a person's click.
 */
export function planSignInRecovery(input: {
  readonly start: SignInStart | null
  readonly signedIn: boolean
  readonly errorCode: string | null
  readonly fallback: { readonly login: string; readonly target: string }
}): SignInRecovery {
  const { start, signedIn, errorCode, fallback } = input
  if (signedIn) return { kind: "continue", href: start?.target ?? fallback.target }
  const blocked = errorCode === "user_banned"
  if (start && !blocked && !start.retried && !start.completed) {
    return { kind: "retry", returnTo: start.returnTo, target: start.target }
  }
  return { kind: "failed", href: withFailedMarker(start?.login ?? fallback.login, blocked ? "blocked" : "failed") }
}

/** `login` with `?failed=1` (or `?blocked=1`) added, its own query kept. */
function withFailedMarker(login: string, marker: "failed" | "blocked"): string {
  try {
    const url = new URL(login)
    url.searchParams.delete("failed")
    url.searchParams.delete("blocked")
    url.searchParams.set(marker, "1")
    return url.href
  } catch {
    return login
  }
}
