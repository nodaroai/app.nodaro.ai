/**
 * A session that ended somewhere else (a sign-out on another product or
 * device, an admin, a deleted account) used to fail every request with a 401
 * until the person signed out and in by hand: the client kept sending the
 * dead token. A refused token is now confirmed with the auth server, and a
 * session the server no longer has is removed from this browser.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { confirmSupabaseSession, supabaseAuth, StaticTokenAuth, TOKEN_REJECTED_WAIT_MS, type Auth } from "../auth.js"
import { NodaroClientCore } from "../core.js"
import { UnauthorizedError } from "../errors.js"

function fakeSupabase(opts: { token?: string | null; userError?: unknown; getUserThrows?: boolean } = {}) {
  let token: string | null = opts.token === undefined ? "jwt-1" : opts.token
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: token ? { access_token: token } : null } })),
    getUser: vi.fn(async () => {
      if (opts.getUserThrows) throw new Error("network down")
      return { error: opts.userError ?? null }
    }),
    signOut: vi.fn(async (_options: { scope: "local" }) => {
      token = null
      return { error: null }
    }),
  }
  return { auth, setToken: (next: string | null) => void (token = next) }
}

function respond(status: number, body: unknown = {}) {
  return vi.fn(async () => ({ ok: status < 400, status, json: async () => body }) as unknown as Response) as unknown as typeof fetch
}

const client = (auth: Auth, fetch: typeof globalThis.fetch) => new NodaroClientCore({ baseUrl: "https://api.example.com", auth, fetch })

afterEach(() => vi.useRealTimers())

describe("confirmSupabaseSession", () => {
  it("removes, from this browser only, a session the auth server no longer has", async () => {
    for (const userError of [
      { name: "AuthSessionMissingError", message: "Auth session missing!" },
      { name: "AuthApiError", status: 403, code: "session_not_found" },
      { name: "AuthApiError", status: 403, code: "user_not_found" },
    ]) {
      const supabase = fakeSupabase({ userError })
      await confirmSupabaseSession(supabase, "jwt-1")
      expect(supabase.auth.signOut, JSON.stringify(userError)).toHaveBeenCalledExactlyOnceWith({ scope: "local" })
    }
  })

  it("keeps a session the auth server still has, and one it could not be asked about", async () => {
    for (const opts of [
      {},
      { userError: { name: "AuthApiError", status: 429, code: "over_request_rate_limit" } },
      { userError: { name: "AuthRetryableFetchError", status: 0 } },
      { userError: { name: "AuthApiError", status: 500, code: "unexpected_failure" } },
      { getUserThrows: true },
    ]) {
      const supabase = fakeSupabase(opts)
      await expect(confirmSupabaseSession(supabase, "jwt-1")).resolves.toBeUndefined()
      expect(supabase.auth.getUser, JSON.stringify(opts)).toHaveBeenCalledOnce()
      expect(supabase.auth.signOut, JSON.stringify(opts)).not.toHaveBeenCalled()
    }
  })

  it("asks nothing when the stored session is no longer the refused one", async () => {
    for (const stored of ["jwt-2", null]) {
      const supabase = fakeSupabase({ token: stored, userError: { code: "session_not_found" } })
      await confirmSupabaseSession(supabase, "jwt-1")
      expect(supabase.auth.getUser).not.toHaveBeenCalled()
      expect(supabase.auth.signOut).not.toHaveBeenCalled()
    }
  })

  it("does nothing on a client that cannot ask the auth server", async () => {
    const getSession = vi.fn(async () => ({ data: { session: { access_token: "jwt-1" } } }))
    await expect(confirmSupabaseSession({ auth: { getSession } }, "jwt-1")).resolves.toBeUndefined()
    expect(getSession).not.toHaveBeenCalled()
  })
})

describe("a 401 from the platform", () => {
  it("signs a dead session out before the UnauthorizedError reaches the caller, and the next request carries no token", async () => {
    const supabase = fakeSupabase({ userError: { code: "session_not_found" } })
    const fetch = respond(401, { error: "Unauthorized" })
    const c = client(supabaseAuth(supabase), fetch)

    await expect(c.request("GET", "/v1/billing/subscription")).rejects.toBeInstanceOf(UnauthorizedError)
    expect(supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" })

    await expect(c.request("GET", "/v1/user/credits")).rejects.toBeInstanceOf(UnauthorizedError)
    const [, second] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
    expect((second[1] as RequestInit).headers).not.toHaveProperty("Authorization")
    // A guest's 401 confirms nothing.
    expect(supabase.auth.getUser).toHaveBeenCalledOnce()
  })

  it("asks the auth server once per refused token, however many requests it fails", async () => {
    const supabase = fakeSupabase() // the session is alive: the 401 has another reason
    const c = client(supabaseAuth(supabase), respond(401))
    await Promise.allSettled(Array.from({ length: 8 }, () => c.request("GET", "/v1/jobs")))
    await Promise.allSettled([c.request("GET", "/v1/jobs")])
    expect(supabase.auth.getUser).toHaveBeenCalledOnce()
    expect(supabase.auth.signOut).not.toHaveBeenCalled()

    supabase.setToken("jwt-2") // refreshed: a new token is a new question
    await Promise.allSettled([c.request("GET", "/v1/jobs")])
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(2)
  })

  it("is not confirmed for any other status, or for a request that carried no token", async () => {
    const tokenRejected = vi.fn(async () => undefined)
    for (const status of [400, 402, 403, 404, 500]) {
      await expect(client({ getToken: async () => "t", tokenRejected }, respond(status)).request("GET", "/v1/x")).rejects.toThrow()
    }
    await expect(client({ getToken: async () => null, tokenRejected }, respond(401)).request("GET", "/v1/x")).rejects.toBeInstanceOf(UnauthorizedError)
    expect(tokenRejected).not.toHaveBeenCalled()
  })

  it("still throws the 401 when the provider has no hook, throws, or never answers", async () => {
    await expect(client(new StaticTokenAuth("t"), respond(401)).request("GET", "/v1/x")).rejects.toBeInstanceOf(UnauthorizedError)

    const throwing: Auth = { getToken: async () => "t", tokenRejected: async () => Promise.reject(new Error("boom")) }
    await expect(client(throwing, respond(401)).request("GET", "/v1/x")).rejects.toBeInstanceOf(UnauthorizedError)

    vi.useFakeTimers()
    const hanging: Auth = { getToken: async () => "t", tokenRejected: () => new Promise<void>(() => undefined) }
    const pending = client(hanging, respond(401)).request("GET", "/v1/x")
    const settled = expect(pending).rejects.toBeInstanceOf(UnauthorizedError)
    await vi.advanceTimersByTimeAsync(TOKEN_REJECTED_WAIT_MS)
    await settled
  })
})
