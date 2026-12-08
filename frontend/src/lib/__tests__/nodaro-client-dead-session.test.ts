/**
 * A session that ended elsewhere (a sign-out on another product or device, an
 * admin, a deleted account) left the app sending its dead token: every SDK
 * call failed with a 401 until a manual sign-out. The app's client now uses
 * the SDK's session auth, which confirms a refused token with the auth server
 * and removes a session the server no longer has from this browser.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => {
  let token: string | null = "jwt-1"
  let userError: unknown = null
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: token ? { access_token: token } : null } })),
    getUser: vi.fn(async () => ({ data: { user: null }, error: userError })),
    signOut: vi.fn(async (_options?: { scope?: string }) => {
      token = null
      return { error: null }
    }),
  }
  return { supabase: { auth }, set: (next: { token?: string | null; userError?: unknown }) => {
    if ("token" in next) token = next.token ?? null
    if ("userError" in next) userError = next.userError
  } }
})

vi.mock("@/lib/supabase", () => ({ createClient: () => h.supabase }))

import { nodaroClient } from "@/lib/nodaro-client"

const refuse = () => vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: "Unauthorized" }) }) as unknown as Response)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  h.set({ token: "jwt-1", userError: null })
})

describe("the app's SDK client on a 401", () => {
  it("signs out, in this browser only, a session the auth server no longer has; the next call carries no token", async () => {
    h.set({ userError: { name: "AuthApiError", status: 403, code: "session_not_found" } })
    const fetch = refuse()
    vi.stubGlobal("fetch", fetch)

    await expect(nodaroClient.me()).rejects.toMatchObject({ status: 401 })
    expect(h.supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" })

    await expect(nodaroClient.me()).rejects.toMatchObject({ status: 401 })
    const headers = fetch.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].headers as Record<string, string>)
    expect(headers[0]).toHaveProperty("Authorization", "Bearer jwt-1")
    expect(headers[1]).not.toHaveProperty("Authorization")
  })

  it("keeps a session the auth server still has, and asks about a refused token once", async () => {
    h.set({ token: "jwt-2" }) // a token the client has not asked about yet
    vi.stubGlobal("fetch", refuse())
    await Promise.allSettled([nodaroClient.me(), nodaroClient.me(), nodaroClient.me()])
    expect(h.supabase.auth.getUser).toHaveBeenCalledOnce()
    expect(h.supabase.auth.signOut).not.toHaveBeenCalled()
  })
})
