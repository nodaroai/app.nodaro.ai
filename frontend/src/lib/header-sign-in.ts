import { sharedHeaderMode } from "@/lib/shared-header"

/**
 * The page's side of the hosted site header's sign-in window (Nodaro's own
 * deployments only). The header opens a sign-in window over the page instead
 * of sending the visitor to the sign-in page; the two talk through plain
 * `window` events, so nothing here depends on the header's package:
 *
 *   - `nodaro:open-sign-in` (cancelable, `detail: { reason }`): the page asks
 *     the header to open its window. The header cancels the event when it
 *     did; uncancelled (no header on the page, one that cannot open it, a
 *     visitor already signed in), the caller does what it always did.
 *   - `nodaro:signed-in` (cancelable, no detail): a sign-in completed in that
 *     window. A page that cancels it switches to the session itself; left
 *     alone, the header reloads the page.
 *
 * The header also sends `nodaro:sign-in-closed` when its window is dismissed
 * with no sign-in. Nothing here waits on the window, so nothing listens.
 *
 * Only two pages show the header to a signed-out visitor: a shared canvas
 * (`/view/:token`) and the sign-in page. Both follow the account state
 * (`hooks/use-auth.ts`), which moves on the auth client's own events, so
 * neither needs the reload.
 */

/** The page asks the header to open its sign-in window. */
export const OPEN_SIGN_IN_EVENT = "nodaro:open-sign-in"

/** The header tells the page a sign-in completed in its window. */
export const SIGNED_IN_EVENT = "nodaro:signed-in"

/** Why the window is asked for: an action that needs an account, or the header's own sign-in link. */
export type SignInReason = "action" | "header"

/**
 * Asks the hosted header to open its sign-in window over the page; true when
 * it did (the caller then stays where it is). Never asked where the page
 * shows no hosted header: every other build and deployment keeps its own
 * sign-in page.
 */
export function askHeaderSignIn(reason: SignInReason): boolean {
  if (typeof window === "undefined" || sharedHeaderMode() !== "default") return false
  return !window.dispatchEvent(new CustomEvent(OPEN_SIGN_IN_EVENT, { cancelable: true, detail: { reason } }))
}

/**
 * Listens for the header's `nodaro:signed-in` and takes it at once (the page
 * switches in place, so the header must not reload it), then calls back.
 * Returns the function that stops it.
 */
export function listenForHeaderSignedIn(onSignedIn: () => void): () => void {
  const onEvent = (event: Event) => {
    event.preventDefault()
    onSignedIn()
  }
  window.addEventListener(SIGNED_IN_EVENT, onEvent)
  return () => window.removeEventListener(SIGNED_IN_EVENT, onEvent)
}

/** How long the switch may take before the page reloads instead (the header's own reload was cancelled). */
export const SWITCH_LIMIT_MS = 8_000

/** The part of the auth client the switch uses. */
export interface SignInAdopter {
  getSession(): Promise<{ data: { session: { access_token: string; refresh_token: string; user: { id: string } } | null } }>
  setSession(tokens: { access_token: string; refresh_token: string }): Promise<{ error: unknown }>
}

/**
 * Makes the app follow a sign-in the header completed in its window.
 * `appUserId` is who the app shows as signed in (undefined: no one).
 *
 *   - The app already shows the person the session belongs to: nothing to do.
 *   - The session is in the shared cookie but the app shows no one, or
 *     someone else (an account left over from before): the header's window
 *     may be on another origin, whose auth client cannot tell this one.
 *     Reading the session tells no one either, so the client is given the
 *     tokens it just read (no refresh, so the refresh token is not rotated
 *     under the other windows), which tells everything that follows the
 *     session.
 *   - The page reloads, which is what the header would have done had its
 *     event been left alone, when there is no session to read, a read or a
 *     set throws, the set failed and the app does not show the person, or
 *     the app still shows someone else after it: it never stays as them.
 *   - The whole switch has `limitMs`: a read or a set that does not answer
 *     in time reloads the page too, and a late answer then changes nothing.
 */
export async function adoptHeaderSignIn(
  auth: SignInAdopter,
  appUserId: () => string | undefined,
  reload: () => void,
  limitMs: number = SWITCH_LIMIT_MS,
): Promise<void> {
  let settled = false
  let outOfTime: () => void = () => {}
  const limit = new Promise<void>((resolve) => {
    outOfTime = resolve
  })
  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    reload()
    outOfTime()
  }, limitMs)
  /** Ends the switch once, reloading or not; nothing once the limit has reloaded the page. */
  const settle = (reloading: boolean): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    if (reloading) reload()
  }
  const run = async (): Promise<void> => {
    try {
      const {
        data: { session },
      } = await auth.getSession()
      if (settled) return
      if (!session) return settle(true)
      const person = session.user.id
      if (appUserId() === person) return settle(false)
      const { error } = await auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token })
      const shown = appUserId()
      // No one shown after a clean set is a page where nothing follows the account yet: the next reader finds the session.
      settle(shown !== person && (shown !== undefined || Boolean(error)))
    } catch {
      settle(true)
    }
  }
  await Promise.race([run(), limit])
}

/**
 * The sign-in page's own ask (its Google button under the site header): the
 * plain event, from any build. A build without the header package asks the
 * same way and is simply never answered, so the page signs in as it always did.
 * `true` when the header opened its sign-in window: the page then does nothing more.
 */
export function openHeaderSignIn(): boolean {
  if (typeof window === "undefined") return false
  return !window.dispatchEvent(new CustomEvent(OPEN_SIGN_IN_EVENT, { cancelable: true, detail: { reason: "action" } }))
}
