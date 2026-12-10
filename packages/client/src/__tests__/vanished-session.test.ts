/**
 * A sign-out on another origin of the same site (staging beside production)
 * removes the shared session cookie with no event in this tab: auth-js reads
 * no session from then on and tells no listener, so the app went on looking
 * signed in while every request was refused (seen in production, 2026-12-10).
 * The next ask for a token now signs the client out locally, which tells its
 * listeners.
 */
import { createClient } from "@supabase/supabase-js"
import { describe, expect, it, vi } from "vitest"
import { supabaseAuth } from "../auth.js"

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    items,
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
    removeItem: async (key: string) => void items.delete(key),
  }
}

const KEY = "sb-test-auth-token"
const session = () => ({
  access_token: "jwt-1",
  refresh_token: "refresh-1",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: "user-1", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
})

async function realClient() {
  const storage = memoryStorage()
  storage.items.set(KEY, JSON.stringify(session()))
  const fetch = vi.fn(async () => new Response("{}", { status: 500 }))
  const { auth } = createClient("https://auth.example.com", "anon-key", {
    auth: {
      storageKey: KEY,
      storage,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: true,
      lock: async <R>(_name: string, _timeout: number, fn: () => Promise<R>) => fn(),
    },
    global: { fetch: fetch as unknown as typeof globalThis.fetch },
  })
  await auth.initialize()
  const events: string[] = []
  auth.onAuthStateChange((event) => void events.push(event))
  return { auth, storage, events, fetch }
}

describe("a session that vanished from storage (real auth-js)", () => {
  it("signs the client out, so its listeners are told", async () => {
    const { auth, storage, events, fetch } = await realClient()
    const provider = supabaseAuth({ auth })
    expect(await provider.getToken()).toBe("jwt-1")

    // Another origin of the site removed the shared cookie: no event here.
    storage.items.delete(KEY)
    expect(events).not.toContain("SIGNED_OUT")

    expect(await provider.getToken()).toBeNull()
    await vi.waitFor(() => expect(events).toContain("SIGNED_OUT"))
    // Local only: the auth server is not asked to end anything.
    expect(fetch).not.toHaveBeenCalled()
  })

  it("tells once, and leaves a later sign-in's stored verifier alone", async () => {
    const { auth, storage, events } = await realClient()
    const provider = supabaseAuth({ auth })
    await provider.getToken()
    storage.items.delete(KEY)
    await provider.getToken()
    await vi.waitFor(() => expect(events).toContain("SIGNED_OUT"))

    storage.items.set(`${KEY}-code-verifier`, "verifier")
    expect(await provider.getToken()).toBeNull()
    expect(events.filter((event) => event === "SIGNED_OUT")).toHaveLength(1)
    expect(storage.items.get(`${KEY}-code-verifier`)).toBe("verifier")
  })

  it("does nothing after a sign-out the client was told of", async () => {
    const { auth, storage, events } = await realClient()
    const provider = supabaseAuth({ auth })
    await provider.getToken()
    await auth.signOut({ scope: "local" })
    await vi.waitFor(() => expect(events).toContain("SIGNED_OUT"))

    storage.items.set(`${KEY}-code-verifier`, "verifier")
    expect(await provider.getToken()).toBeNull()
    expect(events.filter((event) => event === "SIGNED_OUT")).toHaveLength(1)
    expect(storage.items.get(`${KEY}-code-verifier`)).toBe("verifier")
  })

  it("keeps a session that is back when read again (another tab was rewriting it)", async () => {
    const { auth, storage, events } = await realClient()
    const provider = supabaseAuth({ auth })
    await provider.getToken()
    storage.items.delete(KEY)

    const asked = provider.getToken()
    storage.items.set(KEY, JSON.stringify({ ...session(), access_token: "jwt-2" }))
    expect(await asked).toBe("jwt-2")
    expect(events).not.toContain("SIGNED_OUT")
    expect(storage.items.has(KEY)).toBe(true)
  })

  it("never signs out a guest", async () => {
    const { auth, storage, events } = await realClient()
    storage.items.delete(KEY)
    const provider = supabaseAuth({ auth })
    expect(await provider.getToken()).toBeNull()
    expect(await provider.getToken()).toBeNull()
    expect(events).not.toContain("SIGNED_OUT")
  })
})

describe("a read that failed", () => {
  it("keeps the session: nothing is signed out", async () => {
    let fail = false
    const signOut = vi.fn(async () => ({ error: null }))
    const auth = {
      getSession: async () => (fail ? { data: { session: null }, error: { name: "AuthRetryableFetchError" } } : { data: { session: { access_token: "jwt-1" } }, error: null }),
      onAuthStateChange: () => undefined,
      signOut,
    }
    const provider = supabaseAuth({ auth })
    expect(await provider.getToken()).toBe("jwt-1")
    fail = true
    expect(await provider.getToken()).toBeNull()
    expect(signOut).not.toHaveBeenCalled()
  })

  it("a client that cannot tell its sign-outs is left alone", async () => {
    let token: string | null = "jwt-1"
    const signOut = vi.fn(async () => ({ error: null }))
    const provider = supabaseAuth({ auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null } }), signOut } })
    await provider.getToken()
    token = null
    expect(await provider.getToken()).toBeNull()
    expect(signOut).not.toHaveBeenCalled()
  })
})
