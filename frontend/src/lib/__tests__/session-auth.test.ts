/**
 * About 80 files send a plain `fetch` built from `getAuthHeaders()` and never
 * pass through the SDK client. Two things reached none of them: a 401 for a
 * session that ended elsewhere, and a session that vanished from storage (the
 * shared cookie removed by a sign-out on another origin of the site). Both now
 * go through the SDK's session auth (`lib/session-auth.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => {
  const state = { token: "jwt-1" as string | null, userError: null as unknown, listeners: [] as Array<(event: string) => void> }
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: state.token ? { access_token: state.token } : null }, error: null })),
    getUser: vi.fn(async () => ({ data: { user: null }, error: state.userError })),
    signOut: vi.fn(async (_options?: { scope?: string }) => {
      state.token = null
      for (const tell of state.listeners) tell("SIGNED_OUT")
      return { error: null }
    }),
    onAuthStateChange: (tell: (event: string) => void) => {
      state.listeners.push(tell)
      return { data: { subscription: { unsubscribe: () => undefined } } }
    },
  }
  return { state, supabase: { auth } }
})

vi.mock("@/lib/supabase", () => ({ createClient: () => h.supabase }))
vi.mock("@/lib/workspace-context", () => ({ getActiveWorkspaceId: () => null }))

import { getAuthHeaders } from "@/lib/api"
import { __resetRefusedSessionCheckForTests, installRefusedSessionCheck, sessionToken } from "@/lib/session-auth"

const answer = (status: number) => vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status }))
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function install(status: number) {
  const plain = answer(status)
  const target = { fetch: plain as unknown as typeof fetch }
  installRefusedSessionCheck(target)
  return { plain, send: (headers?: Record<string, string>) => target.fetch("/v1/jobs", { headers }) }
}

beforeEach(() => {
  __resetRefusedSessionCheckForTests()
  h.state.token = "jwt-1"
  h.state.userError = null
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())

describe("a 401 to a plain fetch", () => {
  it("that carried the session's token: the auth server is asked once, and a session it no longer has is removed from this browser only", async () => {
    h.state.userError = { name: "AuthApiError", status: 403, code: "session_not_found" }
    const { send } = install(401)
    const token = await sessionToken()

    const response = await send({ Authorization: `Bearer ${token}` })
    expect(response.status).toBe(401)
    await send({ Authorization: `Bearer ${token}` })
    await settle()

    expect(h.supabase.auth.getUser).toHaveBeenCalledOnce()
    expect(h.supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" })
  })

  it("keeps a session the auth server still has", async () => {
    // Another token than the test above: the check runs once per token.
    h.state.token = "jwt-2"
    const { send } = install(401)
    await send({ Authorization: `Bearer ${await sessionToken()}` })
    await settle()
    expect(h.supabase.auth.getUser).toHaveBeenCalledOnce()
    expect(h.supabase.auth.signOut).not.toHaveBeenCalled()
  })

  it("asks nothing for a request with no token, another token, or another answer", async () => {
    h.state.userError = { name: "AuthApiError", status: 403, code: "session_not_found" }
    const refused = install(401)
    await sessionToken()
    await refused.send()
    await refused.send({ Authorization: "Bearer another-service-key" })
    await refused.send({ apikey: "anon" })
    await settle()
    expect(h.supabase.auth.getUser).not.toHaveBeenCalled()

    __resetRefusedSessionCheckForTests()
    const forbidden = install(403)
    await forbidden.send({ Authorization: `Bearer ${await sessionToken()}` })
    await settle()
    expect(h.supabase.auth.getUser).not.toHaveBeenCalled()
  })

  it("is installed once, hands the request on unchanged and returns the response as it came", async () => {
    const plain = answer(200)
    const target = { fetch: plain as unknown as typeof fetch }
    installRefusedSessionCheck(target)
    const wrapped = target.fetch
    installRefusedSessionCheck(target)
    expect(target.fetch).toBe(wrapped)

    const init = { method: "POST", headers: { Authorization: "Bearer jwt-1" }, body: "{}" }
    const response = await target.fetch("/v1/jobs", init)
    expect(plain).toHaveBeenCalledExactlyOnceWith("/v1/jobs", init)
    expect(response.status).toBe(200)
  })
})

describe("getAuthHeaders", () => {
  it("signs this browser out when the stored session vanished with no event, and sends no token", async () => {
    h.state.token = "jwt-3"
    expect(await getAuthHeaders()).toEqual({ Authorization: "Bearer jwt-3" })

    // The shared cookie was removed by a sign-out on another origin: no event here.
    h.state.token = null
    expect(await getAuthHeaders()).toEqual({})
    expect(h.supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" })

    expect(await getAuthHeaders()).toEqual({})
    expect(h.supabase.auth.signOut).toHaveBeenCalledOnce()
  })
})
