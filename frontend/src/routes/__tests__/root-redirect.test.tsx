import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { SIGN_IN_START_COOKIE, clearSignInStart } from "@nodaro/sdk/supabase"

/**
 * The site's root address opens the projects. It is also the auth server's
 * site address, where it returns a sign-in whose OAuth state it could not use
 * (expired after a slow sign-in; gone after Back replayed a finished one),
 * from whichever Nodaro site the sign-in began on. The page reads where it
 * began (the sign-in start cookie) and goes on signed in, retries once, or
 * says so on the sign-in page it began on; it never loops. It used to send
 * everyone to this app's sign-in page, the way back lost.
 */

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string } } }))
const signInWithOAuth = vi.hoisted(() => vi.fn(async () => ({ error: null as unknown })))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: session.current } }),
      signInWithOAuth,
    },
  }),
}))
const leaveTo = vi.hoisted(() => vi.fn())
vi.mock("@/lib/leave-page", () => ({ leaveTo }))
const reportSignInFailure = vi.hoisted(() => vi.fn())
vi.mock("@/lib/analytics/sign-in-events", () => ({ reportSignInFailure }))

import RootRedirect from "../root-redirect"

const BAD_STATE = "/?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+not+found+or+expired"
const ORIGIN = window.location.origin

function Landed() {
  const { pathname, search } = useLocation()
  return <p>{`landed ${pathname}${search}`}</p>
}

function openRootAt(address: string) {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** A start as a sign-in page on this origin would write it (jsdom's origin stands in for a Nodaro site). */
function startedOn(login: string, target: string, flags: { retried?: boolean; completed?: boolean } = {}) {
  const value = { login, returnTo: login, target, startedAt: Date.now() - 60_000, retried: false, completed: false, ...flags }
  document.cookie = `${SIGN_IN_START_COOKIE}=${encodeURIComponent(JSON.stringify(value))}; Path=/`
}

beforeEach(() => {
  session.current = null
  signInWithOAuth.mockClear()
  leaveTo.mockClear()
  reportSignInFailure.mockClear()
})
afterEach(() => clearSignInStart())

describe("the root address", () => {
  it("opens the projects", () => {
    openRootAt("/")
    expect(screen.getByText("landed /projects")).toBeInTheDocument()
  })

  it("opens the projects whatever else the address carries", () => {
    openRootAt("/?utm_source=newsletter")
    expect(screen.getByText("landed /projects")).toBeInTheDocument()
  })
})

describe("a failed sign-in return on the root address", () => {
  it("with no start known and no session: the sign-in page's notice (query)", async () => {
    openRootAt(BAD_STATE)
    expect(await screen.findByText("landed /login?failed=1")).toBeInTheDocument()
    expect(reportSignInFailure).toHaveBeenCalledWith({ errorCode: "bad_oauth_state", startHost: null, outcome: "failed" })
  })

  it("with no start known and no session: the sign-in page's notice (fragment)", async () => {
    openRootAt("/#error=server_error&error_code=unexpected_failure")
    expect(await screen.findByText("landed /login?failed=1")).toBeInTheDocument()
  })

  it("a blocked account goes to its own notice, never a retry", async () => {
    startedOn(`${ORIGIN}/login?redirect=%2Fvideo`, `${ORIGIN}/video`)
    openRootAt("/?error=access_denied&error_code=user_banned")
    expect(await screen.findByText("landed /login?redirect=%2Fvideo&blocked=1")).toBeInTheDocument()
    expect(signInWithOAuth).not.toHaveBeenCalled()
  })

  it("signed in after all (Back replayed a finished sign-in): goes on to where that sign-in was going", async () => {
    session.current = { user: { id: "u1" } }
    startedOn("https://nodaro.ai/login?redirect=https%3A%2F%2Ftools.nodaro.ai%2Fvideo%2Fremake", "https://tools.nodaro.ai/video/remake", { completed: true })
    openRootAt(BAD_STATE)
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith("https://tools.nodaro.ai/video/remake"))
    expect(signInWithOAuth).not.toHaveBeenCalled()
    expect(reportSignInFailure).toHaveBeenCalledWith({ errorCode: "bad_oauth_state", startHost: "nodaro.ai", outcome: "continue" })
  })

  it("signed in with no start known: the projects", async () => {
    session.current = { user: { id: "u1" } }
    openRootAt(BAD_STATE)
    expect(await screen.findByText("landed /projects")).toBeInTheDocument()
  })

  it("signed out (the state expired at Google): starts the sign-in again once, with the same way back", async () => {
    const returnTo = "https://nodaro.ai/login?redirect=https%3A%2F%2Fnodaro.ai%2Fpt-BR%2Fdocs%2Fx"
    startedOn(returnTo, "https://nodaro.ai/pt-BR/docs/x")
    openRootAt("/?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired")
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: returnTo } }))
    expect(document.cookie).toContain(encodeURIComponent('"retried":true'))
    expect(reportSignInFailure).toHaveBeenCalledWith({ errorCode: "bad_oauth_state", startHost: "nodaro.ai", outcome: "retry" })
  })

  it("never loops: a start already retried says so on the sign-in page it began on", async () => {
    startedOn("https://nodaro.ai/login?redirect=https%3A%2F%2Fnodaro.ai%2Fvideo", "https://nodaro.ai/video", { retried: true })
    openRootAt(BAD_STATE)
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith("https://nodaro.ai/login?redirect=https%3A%2F%2Fnodaro.ai%2Fvideo&failed=1"))
    expect(signInWithOAuth).not.toHaveBeenCalled()
  })

  it("a signed-out replay of a finished sign-in is not retried", async () => {
    startedOn(`${ORIGIN}/login?redirect=%2Fprojects`, `${ORIGIN}/projects`, { completed: true })
    openRootAt(BAD_STATE)
    expect(await screen.findByText("landed /login?redirect=%2Fprojects&failed=1")).toBeInTheDocument()
    expect(signInWithOAuth).not.toHaveBeenCalled()
  })

  it("a retry that cannot start says the sign-in failed instead of waiting", async () => {
    signInWithOAuth.mockResolvedValueOnce({ error: new Error("network") })
    startedOn(`${ORIGIN}/login?redirect=%2Fprojects`, `${ORIGIN}/projects`)
    openRootAt(BAD_STATE)
    expect(await screen.findByText("landed /login?redirect=%2Fprojects&failed=1")).toBeInTheDocument()
  })
})
