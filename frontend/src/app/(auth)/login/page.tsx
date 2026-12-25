import { useState, useEffect, useRef } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NodaroLogo } from "@/components/nodaro-logo"
import { useAuth } from "@/hooks/use-auth"
import { hasCredits, isCloud } from "@/lib/edition"
import { surfaceAuthMethods, surfaceAuthSsoLabel, surfaceOwnLegalLinks, surfacePlatformLinks } from "@/lib/surface-selectors"
import { accessibilityStatementShown } from "@/lib/accessibility-statement"
import { AccessibilityStatementLink } from "@/components/legal/accessibility-statement-link"
import { complaintsLinkShown } from "@/lib/complaints-page"
import { ComplaintsLink } from "@/components/legal/complaints-link"
import { runtimeSurfaceProfile, type AuthMethod } from "@/lib/surface-profile"
import { createClient } from "@/lib/supabase"
import { followSignInRedirect, rememberSignInRedirect, takeSignInRedirect } from "@/lib/sign-in-redirect"
import { getBillingPlans } from "@/lib/api"
import { PersonalFreeCreditsOnly } from "@/components/billing/personal-free-credits-only"
import { runtimeSupabaseAnonKey, runtimeSupabaseUrl } from "@/lib/runtime-config"
import { useT } from "@/lib/i18n"
import { LegalLinks } from "@/components/legal/legal-links"
import { useDocumentTitle } from "@/components/layout/page-title"
import { formatNumber } from "@/lib/i18n/format"
import { isBlockedSignIn, signInErrorKind, type SignInWay } from "@/lib/sign-in-error"
import { ssoEntryPath } from "@/lib/sibling-origin"
import { whenActivated } from "@/lib/prerender"
import { keepPendingPlan as keepPlan, planCheckoutPath } from "@/lib/plan-link"
import { Check } from "lucide-react"
import { SiteHeaderSlot } from "@/components/layout/site-header-slot"
import { useSharedHeaderMode } from "@/lib/shared-header"
import { openHeaderSignIn } from "@/lib/header-sign-in"
import type { MessageKey } from "@/lib/i18n"

/** What the page says of Flow under Nodaro's site header, beside the sign-in. */
const PITCH_POINTS: readonly MessageKey[] = ["auth.pitchPointCanvas", "auth.pitchPointModels", "auth.pitchPointAutomate"]

const noop = () => {}

/** The funnel's sender, loaded once on demand (Cloud only), so no other edition ships it. */
let stepSender: Promise<typeof import("@/ee/lib/site-step")> | undefined

/** One step of the funnel's visitor counter. Fire and forget: a step that cannot be sent is not counted. */
function sendStep(mark: "signin_shown" | "signin_tried" | "signin_error" | "signin_closed", reason: string): void {
  if (!hasCredits()) return
  stepSender ??= import("@/ee/lib/site-step")
  stepSender
    .then(({ sendSiteStep }) => sendSiteStep({ mark, reason, signedIn: false }))
    .catch(() => {
      stepSender = undefined
    })
}

export default function LoginPage() {
  const t = useT()
  const [signupCredits, setSignupCredits] = useState<number | null>(null)
  useEffect(() => {
    if (!hasCredits()) return
    let live = true
    void getBillingPlans().then(({ data }) => {
      if (live) setSignupCredits(data.find((plan) => plan.id === "free")?.signupCredits ?? null)
    }).catch(() => { /* Keep the offer hidden without a current figure. */ })
    return () => { live = false }
  }, [])
  useDocumentTitle(t("page.login"))
  const { user, loading: authLoading, signInWithGoogle, signInWithEmail } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  // ?blocked=1: the sign-in callback saw GoTrue refuse a blocked account.
  const [error, setError] = useState<string | null>(() =>
    searchParams.get("blocked") === "1" ? t("auth.accessBlocked") : null,
  )
  // GoTrue answers a blocked account's sign-in with `user_banned` and an
  // English sentence; say what it means, in the interface language.
  const blockedAtLoad = useRef(searchParams.get("blocked") === "1")
  const signInErrorText = (err: unknown): string =>
    isBlockedSignIn(err)
      ? t("auth.accessBlocked")
      : err instanceof Error
        ? err.message
        : t("auth.signInFailed")
  const [pending, setPending] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")

  // First-boot detection (self-host): a fresh install has zero accounts —
  // asking someone to SIGN IN before anything exists is nonsense (founder,
  // 2026-08-13). Land them on /setup, which shows install health and leads
  // with operator-account creation. Best-effort: any fetch failure keeps
  // the normal login flow.
  useEffect(() => {
    if (isCloud()) return
    let cancelled = false
    fetch("/v1/setup/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { hasUsers?: boolean } | null) => {
        if (!cancelled && json && json.hasUsers === false) {
          navigate("/setup", { replace: true })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [navigate])

  // Self-host: the bundled GoTrue has NO Google OAuth configured — clicking
  // "Continue with Google" would land on a raw GoTrue JSON error (founder hit
  // this 2026-08-14). Ask GoTrue which external providers exist and show the
  // button only when google is truly enabled. Cloud skips the probe.
  const [googleAvailable, setGoogleAvailable] = useState(isCloud())
  useEffect(() => {
    if (isCloud()) return
    let cancelled = false
    const base = runtimeSupabaseUrl() || undefined
    const anon = runtimeSupabaseAnonKey() || undefined
    if (!base || !anon) return
    fetch(`${base.replace(/\/$/, "")}/auth/v1/settings`, { headers: { apikey: anon } })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { external?: Record<string, boolean> } | null) => {
        if (!cancelled && json?.external?.google === true) setGoogleAvailable(true)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // External SSO (B6): the login page advertises SSO only when the deployment
  // has configured at least one provider. Mirrors the googleAvailable probe —
  // a method the code can't fulfil never reaches the auth-method set (N3).
  const [ssoProviders, setSsoProviders] = useState<{ id: string; label: string; kind: string }[]>([])
  useEffect(() => {
    let cancelled = false
    fetch("/v1/sso/providers", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { providers?: { id: string; label: string; kind: string }[] } | null) => {
        if (!cancelled && json?.providers?.length) setSsoProviders(json.providers)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Email/password is the self-host path (GoTrue native); cloud stays
  // Google-only. B1: the deployment surface profile can NARROW which methods
  // show — surfaceAuthMethods drops any method the code doesn't offer, so a
  // profile can hide a lever but never surface an unavailable one.
  const codeDefaultAuthMethods: AuthMethod[] = [
    ...(isCloud() ? [] : (["email"] as const)),
    ...(googleAvailable ? (["google"] as const) : []),
    ...(ssoProviders.length ? (["sso"] as const) : []),
  ]
  const authMethods = surfaceAuthMethods(codeDefaultAuthMethods)

  // B2 — the billing account's BREAK-GLASS sign-in lane. On a deployment-payer
  // instance the account that holds the credits signs in through the
  // deployment's provider like everyone else (it links on its first verified
  // assertion), but it also keeps a platform-issued password for the day that
  // provider cannot assert it — and this page has no way to render a form for
  // that password: `codeDefaultAuthMethods` omits "email"
  // on cloud, and `surfaceAuthMethods` INTERSECTS the profile with that default
  // (surface-selectors.ts:81), so a profile can only ever narrow. Adding
  // "email" to the code default before the narrowing — the shape the spec
  // sketches — is therefore a no-op on an SSO-only deployment: intersecting ["email","sso"] with
  // the profile's ["sso"] still drops it. The escape hatch has to survive the
  // narrowing, so it is applied after it, on an explicit unlinked URL
  // (/login?billing=1) that nothing on the SSO page points at.
  //
  // Revealing a form grants NOTHING: the server-side H6 gate
  // (middleware/auth.ts) is the control, and it admits exactly one uuid — the
  // resolved payer. Anyone else who signs in through this form is refused on
  // their first API call.
  //
  // The hatch opens on EXACTLY the condition that makes it necessary: the
  // profile is sso-only, which is the predicate `surfaceSsoOnly()`
  // (surface-profile.ts:428-431) computes server-side to decide whether H6
  // refuses the payer at all. Same expression, both ends. On Nodaro Cloud and
  // self-host, where `auth.methods` is empty, and on any deployment that
  // narrows to something else, `?billing=1` renders exactly what it renders
  // today (R2).
  const profileAuthMethods = runtimeSurfaceProfile().auth.methods
  const ssoOnlyDeployment = profileAuthMethods.length > 0 && profileAuthMethods.every((m) => m === "sso")
  const billingSignIn = searchParams.get("billing") === "1" && ssoOnlyDeployment
  const showEmailAuth = authMethods.includes("email") || billingSignIn
  // The "New here? Create an account" footer stays keyed on the NARROWED
  // method, never on the escape hatch: an SSO-only deployment must not invite
  // self-registration against its reachable GoTrue just because the billing
  // account asked for a password box. (H6 would refuse such an account on its
  // first request anyway — this is about not offering the dead end.)
  const showSelfRegistration = authMethods.includes("email")
  const showGoogle = authMethods.includes("google")
  const showSso = authMethods.includes("sso")
  const ssoLabel = surfaceAuthSsoLabel()

  // Persist redirect param to localStorage (survives the Google OAuth and the
  // single sign-on round trips). Both spellings are live senders: dashboard
  // guards and the site's other products use ?redirect=, while the OAuth
  // consent + CLI auth pages send ?return_to= — ignoring the latter stranded
  // users in /projects after sign-in, losing the consent screen (founder hit
  // it mid community-connect, 2026-08-14). A destination outside this app's
  // own pages opens with a full page load (lib/sign-in-redirect.ts).
  useEffect(() => {
    rememberSignInRedirect(searchParams.get("redirect") ?? searchParams.get("return_to"))
  }, [searchParams])

  // A sign-in started on this page (the form, a provider button) goes on by
  // its own handler. It signs the visitor in while the page is still showing,
  // so the forward below stands down for it: the two would race for the kept
  // destination and navigate twice.
  const ownSignIn = useRef(false)
  const googleStarting = useRef(false)

  // Back from the provider can restore this page as it was left (the browser's
  // page cache): mid-"Redirecting…", its buttons disabled for good. A restored
  // page is ready for a new try.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      googleStarting.current = false
      ownSignIn.current = false
      setPending(false)
    }
    window.addEventListener("pageshow", onShow)
    return () => window.removeEventListener("pageshow", onShow)
  }, [])

  // A visitor who is already signed in (a "Sign in" or "Start free" link on
  // the site, a bookmark) goes on to where the link was taking them: this page
  // used to show its form to everyone, and they signed in a second time.
  //
  // Both the app's own account state and the auth server must say so. A page
  // sent here because its session check failed has a session and no account,
  // and going on would bounce between that page and this one for ever. A
  // session ended elsewhere (another product, another device) still reads as
  // signed in from the browser alone for a while: asked, the server refuses
  // it, the account state clears, and the form stays with its destination.
  //
  // Not in a sign-in pop-up (it hands its session to the page that opened it,
  // through /auth/callback), and not in the billing account's lane, which
  // exists to sign in as someone else.
  //
  // Keyed on who the visitor is, never on the user object: the account state
  // hands over the same person twice (as found in the browser, then as the
  // server returned them), and starting over for the second kept the form on
  // screen for another round trip.
  const billingLane = searchParams.get("billing") === "1"
  const signedInUserId = user?.id
  useEffect(() => {
    if (authLoading || !signedInUserId || billingLane || window.opener || ownSignIn.current) return
    let cancelled = false
    let release = () => {}
    createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (cancelled || !data.user || ownSignIn.current) return
        // Once the page is shown (lib/prerender.ts): a prerendered page must not move.
        release = whenActivated(() => {
          if (ownSignIn.current) return
          // The destination this page kept for the provider round trip is spent here.
          takeSignInRedirect()
          const plan = searchParams.get("plan")
          followSignInRedirect(
            navigate,
            plan && hasCredits()
              ? planCheckoutPath(plan, searchParams.get("cycle"))
              : searchParams.get("redirect") ?? searchParams.get("return_to"),
          )
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
      release()
    }
  }, [authLoading, signedInUserId, billingLane, searchParams, navigate])

  // The funnel's "a sign-in was offered" step (Cloud only), once per mount,
  // for a visitor known to be signed out, once the page is shown: a
  // prerendered page that is never shown offered nothing. Loaded on demand,
  // so no other edition ships the sender.
  const signInShownSent = useRef(false)
  useEffect(() => {
    if (!hasCredits() || authLoading || signedInUserId) return
    return whenActivated(() => {
      if (signInShownSent.current) return
      signInShownSent.current = true
      sendStep("signin_shown", "app-login-page")
      // ?blocked=1: the sign-in this page was returned from was refused.
      if (blockedAtLoad.current) sendStep("signin_error", "blocked")
    })
  }, [authLoading, signedInUserId])

  // What followed the offer (Cloud only, each counted once a day per browser):
  // a try, with the way; an error, with its kind; or the page left with no
  // try. Inside the header's sign-in popup the window that opened it counts
  // the leaving: its visitor already pressed a way to sign in there.
  const tried = useRef(false)
  const markTried = (way: SignInWay) => {
    tried.current = true
    sendStep("signin_tried", way)
  }
  const signedInNow = useRef(false)
  signedInNow.current = Boolean(signedInUserId)
  useEffect(() => {
    const onLeave = () => {
      if (!signInShownSent.current || tried.current || signedInNow.current || window.opener) return
      tried.current = true
      sendStep("signin_closed", "app-login-page")
    }
    window.addEventListener("pagehide", onLeave)
    return () => {
      window.removeEventListener("pagehide", onLeave)
      onLeave()
    }
  }, [])

  // ?failed=1: the last sign-in did not complete (a cancel at the provider, an
  // expired or replayed sign-in, a return with no session). Said only to a
  // visitor known to be signed out, and not over a new try that is under way:
  // one who is signed in after all (the browser's Back button replays a
  // sign-in) is going on, above.
  const signInIncomplete = searchParams.get("failed") === "1" && !authLoading && !user && !pending
  const notice = error ?? (signInIncomplete ? t("auth.signInIncomplete") : null)

  // Nodaro's own sites: the shared site header above the page, as on every
  // other Nodaro product's sign-in, and what Flow is in place of the logo it
  // already carries. Not in a sign-in pop-up (a small window that closes
  // itself); a white-label or self-hosted deployment keeps the page as it was.
  const siteHeader = useSharedHeaderMode() === "default" && !window.opener

  /** The plan picked on the pricing page outlives the sign-in, whichever way it goes. */
  function keepPendingPlan() {
    const plan = searchParams.get("plan")
    if (plan) keepPlan(plan, searchParams.get("cycle"))
  }

  // Under the site header the button opens the header's own sign-in window,
  // the one every Nodaro product's "Log in" opens (the Google button, the
  // product-updates box, the terms). The header reloads this page once the
  // person is signed in, and the page then goes on to where they were going.
  // A header that does not take the ask (not loaded yet, or one without the
  // window) leaves the sign-in as it was: straight to Google.
  function handleSiteSignIn() {
    if (pending) return
    keepPendingPlan()
    if (openHeaderSignIn()) return
    void handleGoogleSignIn()
  }

  async function handleGoogleSignIn() {
    // One sign-in at a time: a double click would start two, and the second's
    // verifier would replace the first's. The ref holds before React re-renders
    // the button disabled.
    if (googleStarting.current) return
    googleStarting.current = true
    setPending(true)
    ownSignIn.current = true
    setError(null)

    keepPendingPlan()
    markTried("google")

    try {
      await signInWithGoogle()
    } catch (err) {
      sendStep("signin_error", signInErrorKind(err, "google"))
      setError(signInErrorText(err))
      setPending(false)
      ownSignIn.current = false
      googleStarting.current = false
    }
  }

  async function handleEmailSignIn(e: React.FormEvent) {
    e.preventDefault()
    setPending(true)
    ownSignIn.current = true
    setError(null)
    keepPendingPlan()
    markTried("password")
    try {
      await signInWithEmail(email, password)
      followSignInRedirect(navigate, takeSignInRedirect())
    } catch (err) {
      sendStep("signin_error", signInErrorKind(err, "password"))
      setError(signInErrorText(err))
      setPending(false)
      ownSignIn.current = false
    }
  }

  async function handleSso(p: { id: string; kind: string }) {
    setPending(true)
    ownSignIn.current = true
    setError(null)
    keepPendingPlan()
    markTried("sso")
    try {
      if (p.kind === "assertion") {
        // The backend route 302s to the IdP; a full navigation (not fetch).
        window.location.assign(ssoEntryPath(p.id))
        return
      }
      // Supabase-native OIDC/SAML: let the client redirect to the IdP and land
      // on /auth/callback (the existing OAuth return path). For native providers
      // the id doubles as the SAML domain / OAuth provider name; a deployment
      // that needs them to differ is the per-provider open question — the
      // assertion path (the B6 focus) does not use this branch.
      const supabase = createClient()
      const redirectTo = `${window.location.origin}/auth/callback`
      const { error } =
        p.kind === "saml"
          ? await supabase.auth.signInWithSSO({ domain: p.id, options: { redirectTo } })
          : await supabase.auth.signInWithOAuth({ provider: p.id as never, options: { redirectTo } })
      if (error) throw error
    } catch (err) {
      sendStep("signin_error", signInErrorKind(err, "sso"))
      setError(signInErrorText(err))
      setPending(false)
      ownSignIn.current = false
    }
  }

  const page = (
    // Under the site header the page fills what the header leaves, and its end
    // clears the header's fixed phone bottom bar; else the whole screen, as before.
    <div
      className={
        siteHeader
          ? "relative flex flex-1 flex-col items-center justify-center px-4 pb-[var(--ns-bottom-bar-h,0px)] bg-gradient-to-b from-background via-background to-zinc-950/40"
          : "relative flex min-h-screen flex-col items-center justify-center px-4 bg-gradient-to-b from-background via-background to-zinc-950/40"
      }
    >
      {/* Subtle dot grid background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage: "radial-gradient(circle, currentColor 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />

      <main className="relative z-10 w-full max-w-sm space-y-8 text-center">
        {/* Under the site header (which carries the logo): what Flow is. Else the logo + tagline. */}
        {siteHeader ? (
          <div className="space-y-5">
            <p className="font-mono text-xs uppercase tracking-[0.28em] text-muted-foreground">{t("auth.pitchEyebrow")}</p>
            <h1 className="text-3xl font-semibold tracking-tight text-balance">{t("auth.tagline")}</h1>
            <ul className="mx-auto w-fit space-y-2 text-start text-sm text-muted-foreground">
              {PITCH_POINTS.map((point) => (
                <li key={point} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary-ink" aria-hidden="true" />
                  <span>{t(point)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
        <div className="space-y-3">
          <h1>
            <NodaroLogo size="xl" />
          </h1>
          {isCloud() ? (
            <p className="text-base text-muted-foreground animate-in fade-in duration-700">
              {t("auth.tagline")}
            </p>
          ) : (
            <p className="animate-in fade-in duration-700">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 font-mono text-[11px] tracking-[0.14em] text-muted-foreground">
                {t("auth.selfHostedBadge", { host: window.location.host })}
              </span>
            </p>
          )}
        </div>
        )}

        {/* Login card. Under the site header it is the button and the line under it, with no
            frame and no title: the header's sign-in window, which the button opens, carries its own. */}
        <div className={siteHeader ? "space-y-4" : "rounded-xl border border-white/[0.08] bg-card/60 backdrop-blur-sm p-6 shadow-lg space-y-4"}>
          {!siteHeader && (
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold">{isCloud() ? t("auth.signIn") : t("auth.signInToServer")}</h2>
            {!isCloud() && (
              <p className="text-xs text-muted-foreground">
                {t("auth.localAccountNotice")}
              </p>
            )}
          </div>
          )}

          {showEmailAuth && (
            <>
              <form onSubmit={handleEmailSignIn} className="space-y-3 text-start">
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("auth.emailPlaceholder")}
                  autoComplete="email"
                  required
                  aria-label={t("auth.emailPlaceholder")}
                />
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t("auth.passwordPlaceholder")}
                  autoComplete="current-password"
                  required
                  aria-label={t("auth.passwordPlaceholder")}
                />
                <Button type="submit" className="w-full" disabled={pending}>
                  {pending ? t("auth.signingIn") : t("auth.signIn")}
                </Button>
              </form>

              {showGoogle && (
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-xs text-muted-foreground">{t("auth.or")}</span>
                  <div className="h-px flex-1 bg-border" />
                </div>
              )}
            </>
          )}

          {showGoogle && (
            <Button
              variant={showEmailAuth ? "outline" : "default"}
              className="w-full"
              onClick={siteHeader && !showEmailAuth ? handleSiteSignIn : handleGoogleSignIn}
              disabled={pending}
            >
              {pending ? t("auth.redirecting") : siteHeader && !showEmailAuth ? t("auth.getStartedFree") : t("auth.continueWithGoogle")}
            </Button>
          )}

          {showSso && ssoProviders.length > 0 && (
            <div className="space-y-2">
              {(showEmailAuth || showGoogle) && (
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-xs text-muted-foreground">{t("auth.or")}</span>
                  <div className="h-px flex-1 bg-border" />
                </div>
              )}
              {ssoProviders.map((p) => (
                <Button
                  key={p.id}
                  variant={showEmailAuth || showGoogle ? "outline" : "default"}
                  className="w-full"
                  onClick={() => handleSso(p)}
                  disabled={pending}
                >
                  {ssoLabel ?? (ssoProviders.length === 1 ? t("auth.continueWithSso") : p.label)}
                </Button>
              ))}
            </div>
          )}

          {notice && (
            <div role="alert" className="space-y-2">
              <p className="text-sm text-destructive">{notice}</p>
              {signInIncomplete && !error && showGoogle && (
                <Button variant="outline" size="sm" onClick={handleGoogleSignIn} disabled={pending}>
                  {t("common.tryAgain")}
                </Button>
              )}
            </div>
          )}

          {showSelfRegistration ? (
            <p className="text-xs text-muted-foreground pt-1">
              {t("auth.newHere")}{" "}
              <Link to="/signup" className="underline underline-offset-2 hover:text-muted-foreground">
                {t("auth.createAccount")}
              </Link>
              <span className="mx-2">&middot;</span>
              <Link to="/setup" className="underline underline-offset-2 hover:text-muted-foreground">
                {t("auth.installSetup")}
              </Link>
            </p>
          ) : (
            <PersonalFreeCreditsOnly>
              {signupCredits ? (
                <p className="text-xs text-muted-foreground pt-1">
                  {t("auth.freeCredits", { credits: formatNumber(signupCredits) })}
                </p>
              ) : null}
            </PersonalFreeCreditsOnly>
          )}
        </div>
      </main>

      {/* The deployment's own legal pages, or the platform's where it shows the platform's links. */}
      {(surfacePlatformLinks() || surfaceOwnLegalLinks()) && <footer className="absolute bottom-6 flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
        <LegalLinks className="hover:text-muted-foreground transition-colors" />
        {accessibilityStatementShown() && (
          <>
            <span aria-hidden="true">&middot;</span>
            <AccessibilityStatementLink className="hover:text-foreground transition-colors" />
          </>
        )}
        {complaintsLinkShown() && (
          <>
            <span aria-hidden="true">&middot;</span>
            <ComplaintsLink className="hover:text-foreground transition-colors" />
          </>
        )}
      </footer>}
    </div>
  )

  if (!siteHeader) return page
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeaderSlot compact={false} onOpenMenu={noop} onHeaderOverlay={noop} drawerOpen={false} publicPage />
      {page}
    </div>
  )
}
