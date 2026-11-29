import { useEffect } from "react"
import { Navigate, useLocation, useNavigate } from "react-router-dom"
import { DEFAULT_SIGN_IN_PATH } from "@/lib/sign-in-redirect"
import { isFailedCallback } from "@/lib/sign-in-error"
import { createClient } from "@/lib/supabase"
import { goTo, recoveryFor, retrySignIn } from "@/lib/sign-in-start"
import { reportSignInFailure } from "@/lib/analytics/sign-in-events"

/**
 * The site's root address opens the projects.
 *
 * It is also the auth server's site address: where it returns a sign-in whose
 * OAuth state it could not use (expired, because the person spent longer at
 * Google than it allows; gone, because the browser's Back button replayed a
 * sign-in that had already completed), with the error on the address. That
 * sign-in may have begun on any Nodaro site, so the page reads where it began
 * (the sign-in start cookie, `lib/sign-in-start.ts`) and:
 * - signed in after all (a replay): goes on to where the sign-in was going;
 * - signed out: starts the sign-in again, once, with the same way back;
 * - otherwise (retried already, a blocked account, no start known): the
 *   sign-in page it began on, which says the sign-in did not complete.
 */
export default function RootRedirect() {
  const { search, hash } = useLocation()
  if (isFailedCallback(search, hash)) return <FailedReturn search={search} hash={hash} />
  return <Navigate to={DEFAULT_SIGN_IN_PATH} replace />
}

function FailedReturn({ search, hash }: { readonly search: string; readonly hash: string }) {
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    const supabase = createClient()
    supabase.auth
      .getSession()
      .then(({ data: { session } }) => session !== null)
      .catch(() => false)
      .then(async (signedIn) => {
        if (!active) return
        const { plan, errorCode, startHost } = recoveryFor(search, hash, signedIn)
        reportSignInFailure({ errorCode, startHost, outcome: plan.kind })
        if (plan.kind === "retry") {
          // The page leaves for Google; a retry that cannot start says so instead.
          if (await retrySignIn((args) => supabase.auth.signInWithOAuth(args), plan.returnTo)) return
          if (!active) return
          const fallback = recoveryFor(search, hash, false).plan
          goTo(navigate, fallback.kind === "retry" ? "/login?failed=1" : fallback.href)
          return
        }
        goTo(navigate, plan.href)
      })
    return () => {
      active = false
    }
  }, [search, hash, navigate])

  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="animate-spin h-6 w-6 border-2 border-[#ff0073] border-t-transparent rounded-full" />
    </div>
  )
}
