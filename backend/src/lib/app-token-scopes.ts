import { isConsentOnlyScope } from "./scopes.js"

/**
 * What an app token may do, decided in ONE place (decided 2026-12-08).
 *
 * A person has one grant per app (`developer_app_authorizations`); every
 * token of that app is read against it. The consent-only scopes
 * (`CONSENT_ONLY_SCOPES`, today the editor ones) come only from the person's
 * own click on the consent screen, so a token keeps them only when that
 * screen issued it. A token the MCP assertion exchange issued never has them,
 * even when the person approved them for the same app.
 *
 * `appTokenScopes` is the only function that turns a grant into a token's
 * scopes. The auth hook (middleware/auth.ts) calls it and sets
 * `req.appAuthorization.scopes` from it; everything downstream reads that:
 * the scope checks, the MCP session's scopes (lib/mcp/session-scopes.ts) and
 * the MCP hop's grant (`callerGrantOf`). `lib/__tests__/consent-only-scopes.test.ts`
 * fails a new reader of a grant's scopes until it is reviewed.
 */

/**
 * `developer_app_tokens.grant_type` of a token the MCP assertion exchange
 * issued (RFC 7523's grant type; migration 651, decided 2026-11-11).
 */
export const ASSERTION_EXCHANGE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:jwt-bearer"

/**
 * `developer_app_tokens.grant_type` of a token a consent issued: the consent
 * screen's authorization code and the plugin connect, the two places a person
 * approves an app themselves. Migration 915 allows it and marks every token
 * written before it this way.
 */
export const CONSENT_GRANT_TYPE = "authorization_code"

/**
 * Whether a token with no grant type (NULL) reads as a consent's.
 *
 * After the production release of migration 915: flip this to false. Until
 * then a consent token can still be written unmarked — by the mint's fallback
 * while the database's check is migration 651's (lib/oauth-tokens.ts,
 * `insertUnmarkedConsentToken`), and by the release's previous code between the
 * migration and the deploy — so an unmarked token is read as a consent's. The
 * follow-up marks the unmarked tokens left by then as CONSENT_GRANT_TYPE,
 * flips this, and removes that fallback.
 */
export const UNMARKED_TOKEN_IS_CONSENT: boolean = true

/**
 * Whether a token's grant type says a consent issued it. Fails closed: the
 * exchange's value, any value this code does not know, and `undefined` (the
 * column was not read, as on a database without it) all answer false. NULL
 * answers `unmarkedIsConsent` (UNMARKED_TOKEN_IS_CONSENT; a test passes the
 * other value to pin the rule after the flip).
 */
export function issuedByConsent(grantType: unknown, unmarkedIsConsent: boolean = UNMARKED_TOKEN_IS_CONSENT): boolean {
  if (grantType === CONSENT_GRANT_TYPE) return true
  if (grantType === null) return unmarkedIsConsent
  return false
}

/** The scopes a token may use: its grant's, less the consent-only ones unless a consent issued the token. */
export function appTokenScopes(scopesGranted: readonly string[] | null | undefined, grantType: unknown): string[] {
  const scopes = [...(scopesGranted ?? [])]
  return issuedByConsent(grantType) ? scopes : scopes.filter((s) => !isConsentOnlyScope(s))
}

/**
 * The grant an exchange writes: the scopes it asked for (the latest grant
 * decides, as a consent does), and the consent-only scopes the person already
 * approved on the consent screen, so the tokens that screen issued keep them.
 * The exchange's own tokens never use those (`appTokenScopes`).
 */
export function exchangeGrantScopes(previous: readonly string[] | null | undefined, asked: readonly string[]): string[] {
  const out = [...asked]
  for (const scope of previous ?? []) if (isConsentOnlyScope(scope) && !out.includes(scope)) out.push(scope)
  return out
}
