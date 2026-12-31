import { createHash, randomBytes } from "node:crypto"
import { config } from "../../lib/config.js"
import { flowHostOrigins } from "../../lib/moved-pages-settings.js"
import type { OAuth2Config, SocialProvider } from "./providers/types.js"
import { saveOAuthState } from "./state-store.js"

/**
 * Generic OAuth2 helpers, fully descriptor-driven. Per-platform knowledge
 * (endpoints, scopes, PKCE, client_key quirks, Meta config_id) lives on each
 * provider's `oauth` config in `providers/` — there is no platform switch or
 * hardcoded platform list here anymore. CSRF state + PKCE verifiers live in
 * Redis (`state-store.ts`), so any instance can serve the callback.
 */

/** The base every callback URL hangs off: this deployment's public URL. */
function callbackBase(): string {
  return config.PUBLIC_URL || process.env.PUBLIC_URL || "http://localhost:8000"
}

export function getRedirectUri(providerId: string): string {
  return `${callbackBase()}/v1/social/callback/${providerId}`
}

/**
 * The origin the callback pages are served on: the origin of every redirect
 * URI above, so the two cannot disagree. Those pages hand their result to the
 * window that opened the pop-up with `postMessage`, naming this origin and the
 * app's own host, if it has one (getCallbackOrigins below). With the app and
 * its API on one origin, that is the app's own; a page on any other origin
 * receives nothing (it still sees the pop-up close, and re-reads its
 * connections).
 *
 * Null when PUBLIC_URL is not an http(s) URL: `postMessage` would refuse such a
 * target, so the pages then post nothing.
 */
export function getCallbackOrigin(): string | null {
  try {
    const url = new URL(callbackBase())
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null
  } catch {
    return null
  }
}

/**
 * Every origin a callback page may hand its result to: the callback origin
 * above, plus the app's own host whenever a deployment gives its pages one,
 * with or without the move (lib/moved-pages-settings.ts :: flowHostOrigins).
 * Either host serves the app's pages then, so the connect may have been opened
 * on either, and the page posts once per origin; `postMessage` drops the post
 * for any origin the opener is not on, so only the right one is delivered, and
 * no post ever names "*". Empty when no origin is usable.
 */
export function getCallbackOrigins(): string[] {
  const origins = new Set<string>()
  const callback = getCallbackOrigin()
  if (callback) origins.add(callback)
  const flow = flowHostOrigins(config)?.flow
  if (flow) origins.add(flow)
  return [...origins]
}

function requireOAuth(provider: SocialProvider): OAuth2Config {
  if (!provider.oauth) {
    throw new Error(`Provider ${provider.id} has no OAuth config (connectKind: ${provider.connectKind})`)
  }
  return provider.oauth
}

/** authUrl/tokenUrl may be thunks for env-derived hosts (mastodon). */
function resolveUrl(url: string | (() => string)): string {
  return typeof url === "function" ? url() : url
}

/** reddit/pinterest want client creds as HTTP Basic, not body fields. */
function tokenRequestInit(oauth: OAuth2Config, body: Record<string, string>): RequestInit {
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" }
  if (oauth.tokenAuth === "basic") {
    headers.Authorization = `Basic ${Buffer.from(`${oauth.clientId()}:${oauth.clientSecret()}`).toString("base64")}`
    delete body.client_id
    delete body.client_secret
  }
  return { method: "POST", headers, body: new URLSearchParams(body).toString() }
}

/**
 * The authorize URL. With `variantId`, one of the provider's login variants:
 * the same app and redirect URI, the variant's login configuration, and the
 * variant named in the state so the callback completes it.
 */
export async function generateAuthUrl(provider: SocialProvider, userId: string, variantId?: string): Promise<string> {
  const oauth = requireOAuth(provider)
  const variant = variantId ? provider.loginVariants?.[variantId] : undefined
  if (variantId && !variant) throw new Error(`Provider ${provider.id} has no login variant ${variantId}`)
  const state = crypto.randomUUID()
  const codeVerifier = oauth.pkce ? randomBytes(32).toString("base64url") : undefined

  await saveOAuthState(state, { providerId: provider.id, userId, codeVerifier, ...(variantId ? { variant: variantId } : {}) })

  const clientId = oauth.clientId()
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri(provider.id),
    response_type: "code",
    state,
  })

  // Facebook Login for Business uses config_id instead of scope
  const configId = variant ? variant.configId() : oauth.configId?.()
  if (configId) {
    params.set("config_id", configId)
  } else {
    params.set("scope", oauth.scopes.join(oauth.scopeSeparator ?? " "))
  }

  if (codeVerifier) {
    const challenge = createHash("sha256").update(codeVerifier).digest("base64url")
    params.set("code_challenge", challenge)
    params.set("code_challenge_method", "S256")
  }

  oauth.decorateAuthParams?.(params, { clientId })

  return `${resolveUrl(oauth.authUrl)}?${params.toString()}`
}

export interface TokenSet {
  accessToken: string
  refreshToken?: string
  expiresIn?: number
  scopes?: string[]
}

export async function exchangeCodeForTokens(
  provider: SocialProvider,
  code: string,
  codeVerifier?: string,
): Promise<TokenSet> {
  const oauth = requireOAuth(provider)
  const clientId = oauth.clientId()

  const body: Record<string, string> = {
    grant_type: "authorization_code",
    code,
    redirect_uri: getRedirectUri(provider.id),
    client_id: clientId,
    client_secret: oauth.clientSecret(),
  }
  if (oauth.pkce && codeVerifier) {
    body.code_verifier = codeVerifier
  }
  oauth.decorateTokenBody?.(body, { clientId })

  const res = await fetch(resolveUrl(oauth.tokenUrl), tokenRequestInit(oauth, body))

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`Token exchange failed for ${provider.id}: ${errText}`)
  }

  const data = (await res.json()) as Record<string, unknown>
  if (!data.access_token) {
    throw new Error(`Token exchange for ${provider.id} returned no access_token`)
  }

  return {
    accessToken: data.access_token as string,
    refreshToken: data.refresh_token as string | undefined,
    expiresIn: data.expires_in as number | undefined,
    scopes: data.scope ? (data.scope as string).split(/[\s,]+/).filter(Boolean) : undefined,
  }
}

export async function refreshAccessToken(
  provider: SocialProvider,
  refreshToken: string,
): Promise<Omit<TokenSet, "scopes">> {
  const oauth = requireOAuth(provider)

  // Non-standard refresh flows (threads' GET th_refresh_token).
  if (oauth.customRefresh) {
    return oauth.customRefresh(refreshToken)
  }

  const clientId = oauth.clientId()

  const body: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: oauth.clientSecret(),
  }
  oauth.decorateTokenBody?.(body, { clientId })

  const res = await fetch(resolveUrl(oauth.tokenUrl), tokenRequestInit(oauth, body))

  if (!res.ok) {
    throw new Error(`Token refresh failed for ${provider.id}`)
  }

  const data = (await res.json()) as Record<string, unknown>
  if (!data.access_token) {
    throw new Error(`Token refresh for ${provider.id} returned no access_token`)
  }

  return {
    accessToken: data.access_token as string,
    refreshToken: data.refresh_token as string | undefined,
    expiresIn: data.expires_in as number | undefined,
  }
}
