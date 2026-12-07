import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

/**
 * The callback waits for the code exchange itself to answer (the client's
 * `initialize()`, up to 30 s) and says what happened:
 * - a session: the sign-in goes on, as before;
 * - the exchange's own error: `sign_in_failed` with its code;
 * - a code and nothing to exchange it with (this browser lost its verifier):
 *   `pkce_code_verifier_not_found`;
 * - no code, no error, no session: `no_session`;
 * - no answer in 30 s: `callback_timeout`.
 * A lost verifier (that one, `bad_code_verifier`, `flow_state_not_found`) is
 * started again once, from the sign-in start cookie, and the failure notice
 * shown when it comes back failed again. A refusal or a blocked account is
 * never started again. A pop-up reports the failure too, then closes.
 */

const nav = vi.hoisted(() => vi.fn())
vi.mock("react-router-dom", async (orig) => ({
  ...(await orig<typeof import("react-router-dom")>()),
  useNavigate: () => nav,
}))
vi.mock("@/lib/leave-page", () => ({ leaveTo: vi.fn() }))

const auth = vi.hoisted(() => ({
  init: async (): Promise<{ error: unknown }> => ({ error: null }),
  session: null as unknown,
  signInWithOAuth: vi.fn(async (_args: unknown): Promise<{ error: unknown }> => ({ error: null })),
}))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      initialize: () => auth.init(),
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithOAuth: (args: unknown) => auth.signInWithOAuth(args),
    },
  }),
}))
const report = vi.hoisted(() => ({ failure: vi.fn(), signIn: vi.fn() }))
vi.mock("@/lib/analytics/sign-in-events", () => ({ reportSignIn: report.signIn, reportSignInFailure: report.failure }))

import AuthCallback from "../auth-callback"
import { clearSignInStart, markSignInStartRetried, readSignInStart } from "@nodaro/sdk/supabase"
import { noteSignInStart } from "@/lib/sign-in-start"
import { AUTH_REDIRECT_KEY } from "@/lib/storage-keys"

const here = window.location.href
const BACK = `${window.location.origin}/auth/callback`
const host = window.location.host

beforeEach(() => {
  nav.mockClear()
  report.failure.mockClear()
  report.signIn.mockClear()
  auth.init = async () => ({ error: null })
  auth.session = null
  auth.signInWithOAuth.mockReset()
  auth.signInWithOAuth.mockResolvedValue({ error: null })
  localStorage.clear()
  clearSignInStart()
})
afterEach(() => {
  vi.useRealTimers()
  clearSignInStart()
  window.history.replaceState({}, "", here)
})

/** A Google sign-in begun on the login page, as `signInWithGoogle` notes it. */
function startedSignIn() {
  window.history.replaceState({}, "", "/login")
  noteSignInStart(BACK)
}

function returnAt(address: string) {
  window.history.replaceState({}, "", address)
  return render(
    <MemoryRouter>
      <AuthCallback />
    </MemoryRouter>,
  )
}

const failed = (errorCode: string, outcome: "retry" | "failed") => ({ errorCode, startHost: host, outcome })

describe("AuthCallback — the code exchange answers", () => {
  it("a session goes on, and nothing is reported failed", async () => {
    auth.session = { access_token: "a", refresh_token: "r", user: { id: "u1" } }
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/projects", { replace: true }))
    expect(report.signIn).toHaveBeenCalledTimes(1)
    expect(report.failure).not.toHaveBeenCalled()
  })

  it("the exchange's own error is reported with its code, at once", async () => {
    startedSignIn()
    auth.init = async () => ({ error: { name: "AuthApiError", code: "flow_state_expired", message: "flow state has expired" } })
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1", { replace: true }))
    expect(report.failure).toHaveBeenCalledWith(failed("flow_state_expired", "failed"))
    // An expired flow is not a lost verifier: no restart.
    expect(auth.signInWithOAuth).not.toHaveBeenCalled()
  })

  it("no code, no error, no session: no_session", async () => {
    returnAt("/auth/callback")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1", { replace: true }))
    expect(report.failure).toHaveBeenCalledWith(failed("no_session", "failed"))
  })

  it("a code with nothing to exchange it with is a lost verifier, never no_session", async () => {
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1", { replace: true }))
    expect(report.failure).toHaveBeenCalledWith(failed("pkce_code_verifier_not_found", "failed"))
  })

  it("a code with no exchange but a session already here (a Back replay) goes on", async () => {
    auth.session = { access_token: "a", refresh_token: "r", user: { id: "u1" } }
    returnAt("/auth/callback?code=used")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/projects", { replace: true }))
    expect(report.failure).not.toHaveBeenCalled()
  })
})

describe("AuthCallback — a lost verifier is started again once", () => {
  it.each([
    ["no verifier here", async () => ({ error: null })],
    ["a verifier the server does not match", async () => ({ error: { name: "AuthApiError", code: "bad_code_verifier", message: "code challenge does not match previously saved code verifier" } })],
    ["a flow state the server lost", async () => ({ error: { name: "AuthApiError", code: "flow_state_not_found", message: "invalid flow state, no valid flow state found" } })],
    ["an invalid flow state named only in its message", async () => ({ error: { name: "AuthApiError", message: "invalid flow state, no valid flow state found" } })],
  ])("%s: Google again, with the same way back and destination", async (_name, init) => {
    startedSignIn()
    localStorage.setItem(AUTH_REDIRECT_KEY, "/settings/api")
    auth.init = init as typeof auth.init
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: BACK } }))
    expect(report.failure).toHaveBeenCalledTimes(1)
    expect(report.failure.mock.calls[0]![0]).toMatchObject({ outcome: "retry" })
    expect(readSignInStart()?.retried).toBe(true)
    // The destination is kept for the second return.
    expect(localStorage.getItem(AUTH_REDIRECT_KEY)).toBe("/settings/api")
    expect(nav).not.toHaveBeenCalled()
  })

  it("the same failure after the restart shows the notice, and keeps the destination", async () => {
    startedSignIn()
    markSignInStartRetried()
    localStorage.setItem(AUTH_REDIRECT_KEY, "/settings/api")
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1&redirect=%2Fsettings%2Fapi", { replace: true }))
    expect(report.failure).toHaveBeenCalledWith(failed("pkce_code_verifier_not_found", "failed"))
    expect(auth.signInWithOAuth).not.toHaveBeenCalled()
  })

  it("with no sign-in start known, the notice", async () => {
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1", { replace: true }))
    expect(auth.signInWithOAuth).not.toHaveBeenCalled()
  })

  it("a restart that cannot begin shows the notice, and leaves no destination behind", async () => {
    startedSignIn()
    localStorage.setItem(AUTH_REDIRECT_KEY, "/settings/api")
    auth.signInWithOAuth.mockResolvedValue({ error: { message: "offline" } })
    returnAt("/auth/callback?code=abc")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1&redirect=%2Fsettings%2Fapi", { replace: true }))
    expect(localStorage.getItem(AUTH_REDIRECT_KEY)).toBeNull()
  })

  it("a lost verifier the auth server put on the address is started again too", async () => {
    startedSignIn()
    returnAt("/auth/callback?error=invalid_request&error_code=flow_state_not_found&error_description=invalid+flow+state")
    await waitFor(() => expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: BACK } }))
    expect(report.failure).toHaveBeenCalledWith(failed("flow_state_not_found", "retry"))
  })

  it.each([
    ["a refusal at the provider", "/auth/callback?error=access_denied&error_description="],
    ["a blocked account", "/auth/callback?error=access_denied&error_code=user_banned"],
  ])("%s is never started again", async (_name, address) => {
    startedSignIn()
    returnAt(address)
    await waitFor(() => expect(nav).toHaveBeenCalled())
    expect(auth.signInWithOAuth).not.toHaveBeenCalled()
    expect(readSignInStart()?.retried).toBe(false)
  })

  it("a refusal at the provider is reported with its code", async () => {
    returnAt("/auth/callback?error=access_denied&error_description=")
    await waitFor(() => expect(nav).toHaveBeenCalledWith("/login?failed=1", { replace: true }))
    expect(report.failure).toHaveBeenCalledWith(failed("access_denied", "failed"))
  })
})

describe("AuthCallback — no answer", () => {
  it("waits up to 30 s for the exchange, then says the sign-in did not complete", async () => {
    vi.useFakeTimers()
    auth.init = () => new Promise(() => {})
    localStorage.setItem(AUTH_REDIRECT_KEY, "/settings/api")
    returnAt("/auth/callback?code=abc")
    await vi.advanceTimersByTimeAsync(29_900)
    expect(nav).not.toHaveBeenCalled()
    expect(report.failure).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(nav).toHaveBeenCalledWith("/login?failed=1&redirect=%2Fsettings%2Fapi", { replace: true })
    expect(report.failure).toHaveBeenCalledWith(failed("callback_timeout", "failed"))
  })

  it("an answer that comes after the 30 s changes nothing", async () => {
    vi.useFakeTimers()
    let answer: (v: { error: unknown }) => void = () => {}
    auth.init = () => new Promise((resolve) => (answer = resolve))
    returnAt("/auth/callback?code=abc")
    await vi.advanceTimersByTimeAsync(30_100)
    auth.session = { access_token: "a", refresh_token: "r", user: { id: "u1" } }
    await act(async () => answer({ error: null }))
    await vi.advanceTimersByTimeAsync(10)
    expect(nav).toHaveBeenCalledTimes(1)
    expect(report.signIn).not.toHaveBeenCalled()
  })
})

describe("AuthCallback — in a sign-in pop-up", () => {
  const close = vi.fn()
  const originalClose = window.close

  beforeEach(() => {
    close.mockClear()
    window.close = close
    Object.defineProperty(window, "opener", { value: { postMessage: vi.fn() }, configurable: true })
  })
  afterEach(() => {
    window.close = originalClose
    Reflect.deleteProperty(window, "opener")
  })

  it("reports the exchange's failure, then closes, never starting again", async () => {
    vi.useFakeTimers()
    startedSignIn()
    auth.init = async () => ({ error: { name: "AuthApiError", code: "bad_code_verifier", message: "x" } })
    returnAt("/auth/callback?code=abc")
    await vi.advanceTimersByTimeAsync(0)
    expect(report.failure).toHaveBeenCalledWith(failed("bad_code_verifier", "failed"))
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(close).toHaveBeenCalled()
    expect(auth.signInWithOAuth).not.toHaveBeenCalled()
    expect(nav).not.toHaveBeenCalled()
  })

  it("no answer in 30 s: reports it, then closes", async () => {
    vi.useFakeTimers()
    auth.init = () => new Promise(() => {})
    returnAt("/auth/callback?code=abc")
    await vi.advanceTimersByTimeAsync(29_900)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    expect(report.failure).toHaveBeenCalledWith(failed("callback_timeout", "failed"))
    expect(close).toHaveBeenCalled()
    expect(nav).not.toHaveBeenCalled()
  })
})
