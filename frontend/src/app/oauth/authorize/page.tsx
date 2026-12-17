import { useEffect, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Loader2, ShieldCheck, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import { createClient } from "@/lib/supabase"
import { getOAuthAppInfo, oauthAuthorize, type OAuthAppInfo } from "@/lib/api"
import { McpConsentNotice } from "@/components/oauth/McpConsentNotice"
import { toast } from "sonner"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { useWalletNotedState } from "@/hooks/use-wallet-refusal-note"
import { WalletRefusalNote } from "@/components/wallet-refusal-note"

// Values are message KEYS, translated at the render site (this map is
// module-level, so it can't call the `t` hook itself).
const SCOPE_DESCRIPTIONS: Record<string, MessageKey> = {
  "workflows:read": "oauth.scope.workflowsRead",
  "workflows:write": "oauth.scope.workflowsWrite",
  "workflows:execute": "oauth.scope.workflowsExecute",
  "jobs:read": "oauth.scope.jobsRead",
  "assets:read": "oauth.scope.assetsRead",
  "assets:write": "oauth.scope.assetsWrite",
  "credits:read": "oauth.scope.creditsRead",
  "apps:read": "oauth.scope.appsRead",
  "workspaces:read": "oauth.scope.workspacesRead",
  "workspaces:write": "oauth.scope.workspacesWrite",
  // Keep in sync with backend ALL_SCOPES (lib/scopes.ts) — a requested scope
  // with no entry here renders as its raw machine string on the consent screen,
  // which is worst for the most sensitive scopes (pipelines:execute spends
  // credits; pipelines:approve approves pipeline stages).
  "pipelines:read": "oauth.scope.pipelinesRead",
  "pipelines:execute": "oauth.scope.pipelinesExecute",
  "pipelines:approve": "oauth.scope.pipelinesApprove",
  "presets:read": "oauth.scope.presetsRead",
  // editor:write can start paid edits (the person confirms each in the editor).
  "editor:read": "oauth.scope.editorRead",
  "editor:write": "oauth.scope.editorWrite",
}

/**
 * Where to come back to after a login/account switch. Built from
 * pathname+search on purpose: the login page only honours a RELATIVE
 * `return_to` (`startsWith("/") && !startsWith("//")`), so an absolute URL
 * would be dropped and strand the user in /projects with the consent screen
 * lost — the 2026-08-14 community-connect bug.
 */
function consentReturnTo(): string {
  return window.location.pathname + window.location.search
}

/**
 * Whether this page is inside another page's frame. No site may frame the
 * consent page (a page that framed it could cover it and steer a click on
 * Allow), and the proxy refuses a frame with frame-ancestors 'none', but that
 * header guards only a LOAD of this page: a framed page of ours that moves
 * here inside the app (a sign-in's redirect) loads no new document. So the
 * page checks for itself and, framed, offers Allow nowhere. A pop-up window or
 * a tab is not a frame.
 */
function insideAFrame(): boolean {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
}

export default function OAuthAuthorizePage() {
  const t = useT()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { user, loading: authLoading } = useAuth()
  const [framed] = useState(insideAFrame)

  const clientId = params.get("client_id") ?? ""
  const redirectUri = params.get("redirect_uri") ?? ""
  const scopeStr = params.get("scope") ?? ""
  const state = params.get("state") ?? ""
  const responseType = params.get("response_type") ?? "code"
  // PKCE (RFC 7636) — Claude.ai and most modern MCP clients send these.
  const codeChallenge = params.get("code_challenge") ?? ""
  const codeChallengeMethod = params.get("code_challenge_method") ?? ""
  // RFC 8707 — the resource the client asks a token for (MCP clients name the
  // MCP endpoint). Forwarded to the server on both calls, which decides.
  const resources = params.getAll("resource")
  const resourcesKey = resources.join("\n")

  const [appInfo, setAppInfo] = useState<OAuthAppInfo | null>(null)
  const [loadError, setLoadError, { withWalletNote, walletRefusalFor }] = useWalletNotedState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [switching, setSwitching] = useState(false)

  // Validate required params
  const missingParam = !clientId
    ? "client_id"
    : !redirectUri
      ? "redirect_uri"
      : !scopeStr
        ? "scope"
        : responseType !== "code"
          ? "response_type (must be 'code')"
          : null

  useEffect(() => {
    if (missingParam || framed) return
    let cancelled = false
    getOAuthAppInfo(clientId, redirectUri, resourcesKey ? resourcesKey.split("\n") : [])
      .then((info) => { if (!cancelled) setAppInfo(info) })
      // tx() (not the `t` hook) so the error message is localized without adding
      // `t` to the deps — which would re-fetch the app info on every locale switch.
      .catch((err) => { if (!cancelled) setLoadError(withWalletNote(err, err instanceof Error ? err.message : tx("oauth.failedLoadAppInfo"))) })
    return () => { cancelled = true }
  }, [clientId, redirectUri, resourcesKey, missingParam, framed, withWalletNote])

  // The server compares redirect_uri with the app's registered list (exact
  // match, same rule the Allow path enforces in POST /v1/oauth/authorize).
  // Cancel never reaches that endpoint, so this is the only check it gets:
  // an unregistered URI renders an error and the browser goes nowhere
  // (RFC 6749 §3.1.2.4). The gate is POSITIVE: the browser may leave only once
  // the server has answered about this app — so an unknown client_id, a
  // suspended app or a failed fetch (appInfo still null) never earn a
  // redirect either. An older server that omits the field (undefined, or null
  // when a proxy dropped the param) is treated as registered so the Allow
  // path, which the server still guards, keeps working across a deploy.
  const redirectUriRejected = appInfo?.redirectUriRegistered === false
  const redirectUriAllowed = appInfo !== null && !redirectUriRejected

  // Redirect to login if not authenticated, preserving return URL
  useEffect(() => {
    // Never sign in inside a frame: the page opened on its own does that.
    if (authLoading || framed) return
    // A rejected redirect_uri renders an error whoever is signed in, so an
    // attacker link must not push an anonymous visitor through login first.
    if (!user && !missingParam && !redirectUriRejected) {
      navigate(`/login?return_to=${encodeURIComponent(consentReturnTo())}`)
    }
  }, [user, authLoading, navigate, missingParam, redirectUriRejected, framed])

  function buildErrorRedirect(error: string, description?: string) {
    const url = new URL(redirectUri)
    url.searchParams.set("error", error)
    if (description) url.searchParams.set("error_description", description)
    if (state) url.searchParams.set("state", state)
    return url.toString()
  }

  function handleCancel() {
    if (!redirectUri || !redirectUriAllowed) return
    window.location.href = buildErrorRedirect("access_denied", "User cancelled")
  }

  /**
   * Grant from a different account. Whoever is already signed in on this
   * browser is the account the code gets minted for, and the consent screen
   * used to neither say which one that was nor offer a way out — a
   * self-hoster connecting an instance had no choice but to grant from
   * whatever session Chrome happened to hold.
   *
   * Signs out FIRST and navigates explicitly afterwards: the !user effect
   * above would also fire (same destination, so it is idempotent), but
   * awaiting keeps the order deterministic instead of racing
   * onAuthStateChange mid-navigation. useAuth().signOut() is deliberately
   * NOT used — it hard-navigates to a bare /login and loses the consent
   * context.
   *
   * scope: "local" on purpose — the auth-js default is GLOBAL, which revokes
   * every session the account holds and would log the user out of their phone
   * and other machines just for switching accounts in this browser. (The
   * shared .nodaro.ai session cookie still signs this browser's other Nodaro
   * apps out — intended: this browser really is changing account.)
   *
   * Failure handling: auth-js reports sign-out failure by RESOLVING
   * { error }, not throwing, and it removes the local session even then — so
   * every path falls through to login below, which re-checks the session. The
   * catch only covers unexpected crashes (navigator-lock timeout, storage).
   */
  async function handleSwitchAccount() {
    setSwitching(true)
    const returnTo = consentReturnTo()
    try {
      await createClient().auth.signOut({ scope: "local" })
    } catch {
      // Unexpected crash — still go to login rather than stranding the
      // operator on a dead consent screen.
    } finally {
      // Re-arm the buttons even if navigation is blocked or bounces back;
      // otherwise the screen sticks at "Signing out…" with Allow/Cancel dead.
      setSwitching(false)
    }
    navigate(`/login?return_to=${encodeURIComponent(returnTo)}`)
  }

  async function handleAllow() {
    if (!appInfo || !redirectUriAllowed) return
    setSubmitting(true)
    try {
      const requestedScopes = scopeStr.split(/[\s+]/).filter(Boolean)
      const result = await oauthAuthorize({
        clientId,
        redirectUri,
        scopes: requestedScopes,
        state: state || undefined,
        codeChallenge: codeChallenge || undefined,
        codeChallengeMethod: codeChallengeMethod === "S256" ? "S256" : undefined,
        resource: resources.length === 0 ? undefined : resources.length === 1 ? resources[0] : resources,
      })
      const url = new URL(result.redirectUri)
      url.searchParams.set("code", result.code)
      if (result.state) url.searchParams.set("state", result.state)
      window.location.href = url.toString()
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("oauth.authorizationFailed")
      toast.error(msg, ...walletOfferToastArgs(err))
      setSubmitting(false)
    }
  }

  if (framed) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-lg border bg-card text-card-foreground shadow">
          <div className="flex items-center gap-2 mb-4">
            <ShieldCheck className="h-5 w-5 text-primary-ink" />
            <h1 className="text-lg font-semibold">{t("oauth.framedTitle")}</h1>
          </div>
          <p className="text-sm text-muted-foreground">{t("oauth.framedBody")}</p>
          {/* This same request, opened as a page of its own, where Allow is offered. */}
          <Button asChild className="mt-4 w-full">
            <a href={window.location.href} target="_blank" rel="noopener noreferrer">{t("oauth.framedOpen")}</a>
          </Button>
        </div>
      </div>
    )
  }

  if (missingParam) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-lg border bg-card text-card-foreground shadow">
          <div className="flex items-center gap-2 mb-4 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            <h1 className="text-lg font-semibold">{t("oauth.invalidRequestTitle")}</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("oauth.missingParam")} <code className="text-foreground">{missingParam}</code>
          </p>
        </div>
      </div>
    )
  }

  if (redirectUriRejected) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-lg border bg-card text-card-foreground shadow">
          <div className="flex items-center gap-2 mb-4 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            <h1 className="text-lg font-semibold">{t("oauth.invalidRequestTitle")}</h1>
          </div>
          <p className="text-sm text-muted-foreground">{t("oauth.redirectNotRegistered")}</p>
        </div>
      </div>
    )
  }

  if (authLoading || (!user && !missingParam)) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-lg border bg-card text-card-foreground shadow">
          <div className="flex items-center gap-2 mb-4 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            <h1 className="text-lg font-semibold">{t("oauth.loadFailedTitle")}</h1>
          </div>
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <WalletRefusalNote refusal={walletRefusalFor(loadError)} className="mt-2" />
          {/* Nothing is known about this app, so there is no redirect_uri we
              can vouch for — the way out is local, never the query string. */}
          <Button variant="outline" className="mt-4" onClick={() => navigate("/")}>{t("common.close")}</Button>
        </div>
      </div>
    )
  }

  if (!appInfo) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
  }

  const requestedScopes = scopeStr.split(/[\s+]/).filter(Boolean)

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <div className="max-w-md w-full p-6 rounded-lg border bg-card text-card-foreground shadow-lg">
        <div className="flex items-center gap-3 mb-6">
          {appInfo.logoUrl ? (
            <img src={appInfo.logoUrl} alt="" className="w-12 h-12 rounded" />
          ) : (
            <div className="w-12 h-12 rounded bg-muted flex items-center justify-center">
              <ShieldCheck className="h-6 w-6 text-muted-foreground" />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-semibold truncate">{appInfo.name}</h1>
            {appInfo.homepageUrl && (
              <a href={appInfo.homepageUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-muted-foreground hover:underline truncate block">
                {appInfo.homepageUrl}
              </a>
            )}
          </div>
        </div>

        <p className="text-sm mb-2">
          <span className="font-medium">{appInfo.name}</span> {t("oauth.wantsAccess")}
        </p>
        {appInfo.description && (
          <p className="text-xs text-muted-foreground mb-4">{appInfo.description}</p>
        )}

        <McpConsentNotice kind={appInfo.kind ?? "user"} clientName={appInfo.name} />

        <div className="my-6">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-2">{t("oauth.permissions")}</p>
          <ul className="space-y-2">
            {requestedScopes.map((s) => (
              <li key={s} className="flex items-start gap-2 text-sm">
                <ShieldCheck className="h-4 w-4 mt-0.5 text-primary-ink flex-shrink-0" />
                <span>{SCOPE_DESCRIPTIONS[s] ? t(SCOPE_DESCRIPTIONS[s]) : s}</span>
              </li>
            ))}
          </ul>
        </div>

        {user?.email && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              {t("oauth.connectingAs", { email: user.email })}
            </span>
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={submitting || switching}
              className="font-medium text-primary-ink hover:underline disabled:opacity-50"
            >
              {switching ? t("oauth.signingOut") : t("oauth.useDifferentAccount")}
            </button>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Button onClick={handleAllow} disabled={submitting || switching}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin me-2" /> : null}
            {t("oauth.allow")}
          </Button>
          <Button variant="outline" onClick={handleCancel} disabled={submitting || switching}>
            {t("common.cancel")}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground mt-4 text-center">
          {t("oauth.revokeNotice")}
        </p>
      </div>
    </div>
  )
}
