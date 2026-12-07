import { afterEach, describe, expect, it } from "vitest"
import { clearSignInStart, markSignInStartRetried, readSignInStart } from "@nodaro/sdk/supabase"
import { isLostVerifier, lostVerifierRetry, noteSignInCompleted, noteSignInStart, signInErrorCode } from "../sign-in-start"

/**
 * A Google sign-in begun on this app notes where it began, so the auth
 * server's site address can send a failed return back to it: this page with
 * its way back, the provider's return address, and the destination as a whole
 * address on this site. A destination that would leave the site is not kept.
 */

const here = window.location.href

afterEach(() => {
  clearSignInStart()
  window.history.replaceState({}, "", here)
})

describe("noteSignInStart", () => {
  it("keeps this page, the return address and the page's destination", () => {
    window.history.replaceState({}, "", "/login?redirect=%2Fprojects%2Fp1")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()).toMatchObject({
      login: `${window.location.origin}/login?redirect=%2Fprojects%2Fp1`,
      returnTo: `${window.location.origin}/auth/callback`,
      target: `${window.location.origin}/projects/p1`,
      retried: false,
      completed: false,
    })
  })

  it("reads ?return_to= too, and falls back to the projects", () => {
    window.history.replaceState({}, "", "/login?return_to=%2Foauth%2Fauthorize%3Fx%3D1")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()?.target).toBe(`${window.location.origin}/oauth/authorize?x=1`)
    window.history.replaceState({}, "", "/login")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()?.target).toBe(`${window.location.origin}/projects`)
  })

  it("never keeps a destination off this site", () => {
    window.history.replaceState({}, "", "/login?redirect=%2F%2Fevil.com%2Fx")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()?.target).toBe(`${window.location.origin}/projects`)
  })

  it("marks the start completed once the sign-in completes", () => {
    window.history.replaceState({}, "", "/login")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    noteSignInCompleted()
    expect(readSignInStart()?.completed).toBe(true)
  })
})

/**
 * A sign-in that came back to the callback without a session tells why with
 * the auth server's own code; a lost verifier (the browser no longer holds
 * the PKCE verifier, or the server no longer holds the flow state for it) is
 * the one failure a restart completes, so it is restarted once.
 */
describe("signInErrorCode", () => {
  it("is the error's own code", () => {
    expect(signInErrorCode({ code: "flow_state_expired", message: "flow state has expired" })).toBe("flow_state_expired")
  })

  it("is the code the auth server put on the address, for an error read from it", () => {
    expect(signInErrorCode({ name: "AuthImplicitGrantRedirectError", message: "x", details: { error: "access_denied", code: "bad_oauth_state" } })).toBe("bad_oauth_state")
  })

  it("names an invalid flow state that carries no code", () => {
    expect(signInErrorCode({ message: "invalid flow state, no valid flow state found" })).toBe("flow_state_not_found")
  })

  it("is the error's class name when nothing else names it, and unknown for nothing at all", () => {
    expect(signInErrorCode({ name: "AuthPKCEGrantCodeExchangeError", message: "Not a valid PKCE flow url." })).toBe("AuthPKCEGrantCodeExchangeError")
    expect(signInErrorCode(null)).toBe("unknown")
    expect(signInErrorCode("boom")).toBe("unknown")
  })
})

describe("isLostVerifier", () => {
  it("is a verifier or flow state gone, never a refusal", () => {
    for (const code of ["flow_state_not_found", "bad_code_verifier", "pkce_code_verifier_not_found"]) expect(isLostVerifier(code), code).toBe(true)
    for (const code of ["access_denied", "user_banned", "flow_state_expired", "bad_oauth_state", "no_session", "unknown"]) expect(isLostVerifier(code), code).toBe(false)
  })
})

describe("lostVerifierRetry", () => {
  const back = () => `${window.location.origin}/auth/callback`

  it("restarts a lost verifier once, with the start's way back", () => {
    window.history.replaceState({}, "", "/login")
    noteSignInStart(back())
    expect(lostVerifierRetry("bad_code_verifier")).toEqual({ returnTo: back() })
  })

  it("never a second time, nor a start that completed, nor with no start known", () => {
    window.history.replaceState({}, "", "/login")
    noteSignInStart(back())
    markSignInStartRetried()
    expect(lostVerifierRetry("flow_state_not_found")).toBeNull()
    noteSignInStart(back())
    noteSignInCompleted()
    expect(lostVerifierRetry("flow_state_not_found")).toBeNull()
    clearSignInStart()
    expect(lostVerifierRetry("flow_state_not_found")).toBeNull()
  })

  it("never for any other failure, a refusal or a blocked account above all", () => {
    window.history.replaceState({}, "", "/login")
    noteSignInStart(back())
    for (const code of ["access_denied", "user_banned", "flow_state_expired", "no_session"]) expect(lostVerifierRetry(code), code).toBeNull()
  })
})
