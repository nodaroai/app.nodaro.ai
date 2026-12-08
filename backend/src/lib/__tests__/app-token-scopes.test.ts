import { describe, it, expect } from "vitest"
import { ASSERTION_EXCHANGE_GRANT_TYPE, CONSENT_GRANT_TYPE, UNMARKED_TOKEN_IS_CONSENT, appTokenScopes, exchangeGrantScopes, issuedByConsent } from "../app-token-scopes.js"
import { ALL_SCOPES, CONSENT_ONLY_SCOPES, SCOPES_WITHOUT_CONSENT } from "../scopes.js"

/**
 * The one rule for what an app token may do (decided 2026-12-08): its grant's
 * scopes, less the consent-only ones unless the token itself came from the
 * consent screen. A token's grant type is the only thing that says how it was
 * issued: a consent's token is marked CONSENT_GRANT_TYPE (migration 915), and
 * every other value — the exchange's, one this code does not know, one never
 * read — counts as no consent. A token with no grant type reads as a
 * consent's until the follow-up after the production release of 915 flips
 * UNMARKED_TOKEN_IS_CONSENT.
 */

const GRANT = ["jobs:read", "assets:read", "editor:read", "editor:write"]

describe("appTokenScopes", () => {
  it("a token a consent issued keeps every scope of its grant, the consent-only ones too", () => {
    expect(CONSENT_GRANT_TYPE).toBe("authorization_code")
    expect(appTokenScopes(GRANT, CONSENT_GRANT_TYPE)).toEqual(GRANT)
    expect(appTokenScopes([...ALL_SCOPES], CONSENT_GRANT_TYPE)).toEqual([...ALL_SCOPES])
  })

  it("a token with no grant type reads as a consent's for now; once the rule flips it keeps none of the consent-only scopes", () => {
    expect(UNMARKED_TOKEN_IS_CONSENT).toBe(true)
    expect(issuedByConsent(null)).toBe(true)
    expect(appTokenScopes(GRANT, null)).toEqual(GRANT)
    // After the production release of migration 915 (the follow-up flips the constant):
    expect(issuedByConsent(null, false)).toBe(false)
    // The rule decides NULL only: the mark, the exchange and every other value answer the same either way.
    for (const rule of [true, false]) {
      expect(issuedByConsent(CONSENT_GRANT_TYPE, rule)).toBe(true)
      for (const grantType of [ASSERTION_EXCHANGE_GRANT_TYPE, undefined, "", "other"]) expect(issuedByConsent(grantType, rule), String(grantType)).toBe(false)
    }
  })

  it("a token the exchange issued never has a consent-only scope, whatever its grant holds", () => {
    expect(appTokenScopes(GRANT, ASSERTION_EXCHANGE_GRANT_TYPE)).toEqual(["jobs:read", "assets:read"])
    expect(appTokenScopes([...ALL_SCOPES], ASSERTION_EXCHANGE_GRANT_TYPE)).toEqual([...SCOPES_WITHOUT_CONSENT])
  })

  it("fails closed: a grant type never read, or one this code does not know, is not a consent", () => {
    for (const grantType of [undefined, "Authorization_Code", "authorization_code ", "", "null", ASSERTION_EXCHANGE_GRANT_TYPE.toUpperCase(), 0, false, {}]) {
      expect(issuedByConsent(grantType), String(grantType)).toBe(false)
      expect(appTokenScopes(GRANT, grantType), String(grantType)).toEqual(["jobs:read", "assets:read"])
    }
  })

  it("a grant with no scopes gives none, and the grant is never changed", () => {
    expect(appTokenScopes(null, null)).toEqual([])
    expect(appTokenScopes(undefined, ASSERTION_EXCHANGE_GRANT_TYPE)).toEqual([])
    const grant = [...GRANT]
    const out = appTokenScopes(grant, ASSERTION_EXCHANGE_GRANT_TYPE)
    out.push("workflows:write")
    expect(grant).toEqual(GRANT)
    expect(appTokenScopes(grant, null)).not.toBe(grant)
  })
})

describe("exchangeGrantScopes", () => {
  it("the exchange's own scopes, and the consent-only scopes the person approved on the consent screen", () => {
    expect(exchangeGrantScopes(GRANT, ["jobs:read"])).toEqual(["jobs:read", "editor:read", "editor:write"])
    expect(exchangeGrantScopes(["jobs:read", "editor:read"], ["jobs:read", "assets:read"])).toEqual(["jobs:read", "assets:read", "editor:read"])
  })

  it("keeps no other scope of the old grant: the exchange decides those, as before", () => {
    expect(exchangeGrantScopes(["workflows:write", "assets:write"], ["jobs:read"])).toEqual(["jobs:read"])
    expect(exchangeGrantScopes(null, ["jobs:read"])).toEqual(["jobs:read"])
  })

  it("never adds a consent-only scope the grant did not hold, and names none twice", () => {
    for (const scope of CONSENT_ONLY_SCOPES) expect(exchangeGrantScopes(["jobs:read"], ["jobs:read"])).not.toContain(scope)
    expect(exchangeGrantScopes(["editor:read", "editor:read"], ["jobs:read"])).toEqual(["jobs:read", "editor:read"])
  })
})
