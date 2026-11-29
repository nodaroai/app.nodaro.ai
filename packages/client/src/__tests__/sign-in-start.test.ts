/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest"

import {
  SIGN_IN_START_COOKIE,
  SIGN_IN_START_MAX_AGE_SECONDS,
  clearSignInStart,
  isSignInReturnUrl,
  markSignInStartCompleted,
  markSignInStartRetried,
  parseSignInStart,
  planSignInRecovery,
  readSignInStart,
  rememberSignInStart,
  signInReturnError,
  type SignInStart,
} from "../supabase-browser.js"

const START = {
  login: "https://nodaro.ai/login?redirect=https%3A%2F%2Fnodaro.ai%2Fpt-BR%2Fdocs%2Fx",
  returnTo: "https://nodaro.ai/login?redirect=https%3A%2F%2Fnodaro.ai%2Fpt-BR%2Fdocs%2Fx",
  target: "https://nodaro.ai/pt-BR/docs/x",
}

function cookieFor(value: unknown): string {
  return `other=1; ${SIGN_IN_START_COOKIE}=${encodeURIComponent(JSON.stringify(value))}`
}

afterEach(() => {
  clearSignInStart()
})

describe("isSignInReturnUrl", () => {
  it.each([
    "https://nodaro.ai/video",
    "https://nodaro.ai/he/video?x=1#y",
    "https://tools.nodaro.ai/video/remake?utm_source=chatgpt.com",
    "https://app.nodaro.ai/auth/callback",
    "https://flow.nodaro.ai/projects",
    "https://studio.nodaro.ai/",
  ])("accepts a Nodaro page: %s", (url) => {
    expect(isSignInReturnUrl(url, "https://elsewhere.example")).toBe(true)
  })

  it.each([
    "https://nodaro.ai.evil.com/",
    "https://evilnodaro.ai/",
    "https://nodaro.ai@evil.com/",
    "https://user:pw@nodaro.ai/",
    "http://nodaro.ai/",
    "https://nodaro.ai:8443/",
    "https://cdn.nodaro.ai/fake-login.html",
    "javascript:alert(1)",
    "/video",
    "//evil.com",
    "",
    42,
    null,
  ])("refuses anything else: %s", (url) => {
    expect(isSignInReturnUrl(url, "https://elsewhere.example")).toBe(false)
  })

  it("accepts the page's own origin (local development, a deployment off nodaro.ai)", () => {
    expect(isSignInReturnUrl("http://localhost:5173/auth/callback", "http://localhost:5173")).toBe(true)
    expect(isSignInReturnUrl("http://localhost:5174/auth/callback", "http://localhost:5173")).toBe(false)
  })
})

describe("the start cookie", () => {
  const own = "https://elsewhere.example"

  it("round-trips a start and forgets it", () => {
    rememberSignInStart(START, { now: Date.now() })
    expect(readSignInStart({ ownOrigin: own })).toMatchObject({ ...START, retried: false, completed: false })
    clearSignInStart()
    expect(readSignInStart({ ownOrigin: own })).toBeNull()
  })

  it("does not keep a start with an address off Nodaro's sites", () => {
    rememberSignInStart({ ...START, target: "https://evil.com/" }, { ownOrigin: own })
    expect(readSignInStart({ ownOrigin: own })).toBeNull()
  })

  it("marks a start completed or retried, keeping the rest", () => {
    rememberSignInStart(START)
    markSignInStartCompleted()
    expect(readSignInStart({ ownOrigin: own })).toMatchObject({ ...START, completed: true, retried: false })
    markSignInStartRetried()
    expect(readSignInStart({ ownOrigin: own })).toMatchObject({ completed: true, retried: true })
  })

  it("refuses a cookie written with a foreign address, however it got there", () => {
    const now = 1_000_000
    expect(parseSignInStart(cookieFor({ ...START, target: "https://evil.com/", startedAt: now }), { now, ownOrigin: own })).toBeNull()
    expect(parseSignInStart(cookieFor({ ...START, returnTo: "javascript:alert(1)", startedAt: now }), { now, ownOrigin: own })).toBeNull()
  })

  it("refuses a start older than its lifetime, or from the future, or broken", () => {
    const now = 10_000_000
    const old = now - SIGN_IN_START_MAX_AGE_SECONDS * 1000 - 1
    expect(parseSignInStart(cookieFor({ ...START, startedAt: old }), { now, ownOrigin: own })).toBeNull()
    expect(parseSignInStart(cookieFor({ ...START, startedAt: now + 3_600_000 }), { now, ownOrigin: own })).toBeNull()
    expect(parseSignInStart(`${SIGN_IN_START_COOKIE}=%7Bnot-json`, { now, ownOrigin: own })).toBeNull()
    expect(parseSignInStart("", { now, ownOrigin: own })).toBeNull()
    expect(parseSignInStart(cookieFor({ ...START, startedAt: now - 1000 }), { now, ownOrigin: own })).toMatchObject(START)
  })
})

describe("signInReturnError", () => {
  it("reads the auth server's error from the query or the fragment", () => {
    expect(
      signInReturnError("?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+not+found+or+expired", "")
    ).toEqual({ code: "bad_oauth_state", description: "OAuth state not found or expired" })
    expect(signInReturnError("", "#error=access_denied")).toEqual({ code: "access_denied", description: "" })
    expect(signInReturnError("?code=abc", "")).toBeNull()
  })
})

describe("planSignInRecovery", () => {
  const start: SignInStart = { ...START, startedAt: 1, retried: false, completed: false }
  const fallback = { login: "https://app.nodaro.ai/login", target: "/projects" }

  it("goes on to the start's destination when the person is signed in after all (a replayed return)", () => {
    expect(planSignInRecovery({ start: { ...start, completed: true }, signedIn: true, errorCode: "bad_oauth_state", fallback })).toEqual({
      kind: "continue",
      href: START.target,
    })
    expect(planSignInRecovery({ start: null, signedIn: true, errorCode: "bad_oauth_state", fallback })).toEqual({ kind: "continue", href: "/projects" })
  })

  it("retries once, to where the sign-in started, when signed out", () => {
    expect(planSignInRecovery({ start, signedIn: false, errorCode: "bad_oauth_state", fallback })).toEqual({
      kind: "retry",
      returnTo: START.returnTo,
      target: START.target,
    })
  })

  it("never loops: a retried or completed start, or none, says the sign-in failed on the page it started on", () => {
    for (const s of [{ ...start, retried: true }, { ...start, completed: true }]) {
      const plan = planSignInRecovery({ start: s, signedIn: false, errorCode: "bad_oauth_state", fallback })
      expect(plan.kind).toBe("failed")
      const href = new URL((plan as { href: string }).href)
      expect(href.origin).toBe("https://nodaro.ai")
      expect(href.searchParams.get("failed")).toBe("1")
      expect(href.searchParams.get("redirect")).toBe("https://nodaro.ai/pt-BR/docs/x")
    }
    expect(planSignInRecovery({ start: null, signedIn: false, errorCode: "bad_oauth_state", fallback })).toEqual({
      kind: "failed",
      href: "https://app.nodaro.ai/login?failed=1",
    })
  })

  it("never retries a blocked account", () => {
    expect(planSignInRecovery({ start, signedIn: false, errorCode: "user_banned", fallback })).toMatchObject({ kind: "failed" })
    expect((planSignInRecovery({ start, signedIn: false, errorCode: "user_banned", fallback }) as { href: string }).href).toContain("blocked=1")
  })
})
