import { useEffect } from "react"
import { useNavigate } from "react-router-dom"
import type { Session } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase"
import { DEFAULT_SIGN_IN_PATH, failedSignInPath, followSignInRedirect, rememberSignInRedirect, takeSignInRedirect } from "@/lib/sign-in-redirect"
import { isBlockedCallback } from "@/lib/sign-in-error"
import { LOGIN_POPUP_MESSAGE_TYPE } from "@/lib/popup-message"
import { reportSignIn, reportSignInFailure } from "@/lib/analytics/sign-in-events"
import {
  CALLBACK_TIMEOUT_CODE,
  NO_VERIFIER_CODE,
  SIGN_IN_CALLBACK_WAIT_MS,
  lostVerifierRetry,
  noteSignInCompleted,
  retrySignIn,
  signInErrorCode,
} from "@/lib/sign-in-start"
import { signInReturnError } from "@nodaro/sdk/supabase"

/** How long a pop-up stays open after handing over its session or reporting its failure, so the message goes out. */
const POPUP_CLOSE_DELAY_MS = 200

/**
 * Where Google and the native single sign-on providers return. It waits for
 * the code exchange itself to answer (the client's `initialize()`, up to
 * {@link SIGN_IN_CALLBACK_WAIT_MS}) and goes by what it says:
 * - a session: the sign-in goes on to its destination (or, in a pop-up, hands
 *   the session to the page that opened it);
 * - the auth server's error, on the address or from the exchange: reported as
 *   `sign_in_failed` with its own code;
 * - a code with nothing to exchange it with (this browser holds no verifier
 *   for it): reported as `pkce_code_verifier_not_found`;
 * - no code, no error, no session: `no_session`; no answer: `callback_timeout`.
 * A lost verifier is started again once, from the sign-in start cookie
 * (`lostVerifierRetry`); a second one, and every other failure, goes back to
 * the sign-in page, which says the sign-in did not complete and keeps the
 * destination. A refusal or a blocked account is never started again. A
 * pop-up never starts again: it reports the failure and closes.
 */
export default function AuthCallback() {
  const navigate = useNavigate()

  useEffect(() => {
    // Read before the exchange: a successful one takes the code off the address.
    const { search, hash, host } = window.location

    // GoTrue refused a blocked account. Say so on the login page rather than
    // waiting into a bare login form.
    if (isBlockedCallback(search, hash)) {
      navigate("/login?blocked=1", { replace: true })
      return
    }

    // Consume the saved redirect once (e.g., from /present/:shareToken, or a
    // page of another product on this site) — a path on this site only, the
    // way the browser would follow it (prevents an open redirect).
    const kept = takeSignInRedirect()
    const redirectUrl = kept ?? DEFAULT_SIGN_IN_PATH

    // If opened as a popup (e.g., from embedded iframe), send the session
    // to the opener via postMessage and close the window.
    const isPopup = !!window.opener

    let active = true
    // Once: the session listener, the exchange's answer and the wait's end can
    // each settle the sign-in, and only the first does.
    let settled = false
    // The wait's timer, started only once there is an exchange to wait for.
    const wait: { timer?: ReturnType<typeof setTimeout> } = {}
    let supabase: ReturnType<typeof createClient> | null = null
    const client = () => (supabase ??= createClient())

    function closeSoon() {
      setTimeout(() => window.close(), POPUP_CLOSE_DELAY_MS)
    }

    function onAuthSuccess(session: Session) {
      if (settled) return
      settled = true
      clearTimeout(wait.timer)
      noteSignInCompleted()
      if (isPopup) {
        // Send session tokens to opener (iframe) via postMessage.
        // Cross-origin iframes have partitioned localStorage, so the
        // session stored here is invisible to the iframe — tokens must
        // be passed explicitly.
        client().auth.getSession().then(({ data: { session: stored } }) => {
          if (stored && window.opener) {
            window.opener.postMessage({
              type: LOGIN_POPUP_MESSAGE_TYPE,
              access_token: stored.access_token,
              refresh_token: stored.refresh_token,
            }, window.location.origin)
          }
          closeSoon()
        })
        return
      }
      // The sign-in (or sign-up) for the site analytics: here, where it
      // completes, once — never from the session listener's later events,
      // which also fire on token refreshes and tab focus.
      reportSignIn(session.user)
      // This app's own page in place; another product's page on this site by
      // a full page load (lib/sign-in-redirect.ts).
      followSignInRedirect(navigate, redirectUrl)
    }

    async function onAuthFailure(errorCode: string) {
      if (settled) return
      settled = true
      clearTimeout(wait.timer)
      if (isPopup) {
        // The page that opened it is waiting for this window to close; a
        // sign-in page left open inside the pop-up would strand it.
        reportSignInFailure({ errorCode, startHost: host, outcome: "failed" })
        closeSoon()
        return
      }
      const retry = lostVerifierRetry(errorCode)
      if (retry) {
        reportSignInFailure({ errorCode, startHost: host, outcome: "retry" })
        // The destination is kept for the second return.
        rememberSignInRedirect(kept)
        // The page leaves for Google; a restart that cannot begin says so instead.
        if (await retrySignIn((args) => client().auth.signInWithOAuth(args), retry.returnTo)) return
        takeSignInRedirect()
        if (!active) return
      } else {
        reportSignInFailure({ errorCode, startHost: host, outcome: "failed" })
      }
      navigate(failedSignInPath(kept), { replace: true })
    }

    // The auth server's error on the address: the person cancelled at the
    // provider, the sign-in expired or was replayed. No session will come of
    // it, so there is nothing to wait for.
    const returned = signInReturnError(search, hash)
    if (returned) {
      void onAuthFailure(returned.code)
      return () => {
        active = false
      }
    }

    const hadCode = new URLSearchParams(search).has("code")
    const { data: { subscription } } = client().auth.onAuthStateChange((event, session) => {
      if ((event === "SIGNED_IN" || event === "TOKEN_REFRESHED") && session) onAuthSuccess(session)
    })

    // An exchange that has not answered in this long will not.
    wait.timer = setTimeout(() => void onAuthFailure(CALLBACK_TIMEOUT_CODE), SIGN_IN_CALLBACK_WAIT_MS)

    void (async () => {
      // The client exchanges the code as it starts; `initialize()` answers
      // with that exchange's outcome (its error, if any) once it is done.
      let exchangeError: unknown = null
      try {
        exchangeError = (await client().auth.initialize()).error
      } catch (err) {
        exchangeError = err
      }
      let session: Session | null = null
      try {
        session = (await client().auth.getSession()).data.session
      } catch {
        session = null
      }
      if (!active) return
      if (session) {
        onAuthSuccess(session)
        return
      }
      // A code and no exchange: the client found no verifier to exchange it with.
      void onAuthFailure(exchangeError ? signInErrorCode(exchangeError) : hadCode ? NO_VERIFIER_CODE : "no_session")
    })()

    return () => {
      active = false
      subscription.unsubscribe()
      clearTimeout(wait.timer)
    }
  }, [navigate])

  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="animate-spin h-6 w-6 border-2 border-[#ff0073] border-t-transparent rounded-full" />
    </div>
  )
}
