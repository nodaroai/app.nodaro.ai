import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { instagramStandaloneProvider as provider } from "../instagram-standalone.js"

const okJson = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("instagram-standalone (Unified Login)", () => {
  it("signs in through a login configuration, never a Page scope", () => {
    expect(provider.connectKind).toBe("oauth2_between_steps")
    expect(provider.requiredEnv).toEqual(["NODARO_CHAT_APP_ID", "NODARO_CHAT_APP_SECRET", "NODARO_CHAT_CONFIG_ID"])
    expect(provider.oauth?.authUrl).toBe("https://www.facebook.com/v25.0/dialog/oauth")
    expect(provider.oauth?.tokenUrl).toBe("https://graph.facebook.com/v25.0/oauth/access_token")
    expect(provider.oauth?.scopes.some((s) => s.startsWith("pages_"))).toBe(false)
  })

  it("lists the Instagram accounts the login was granted, with no Page", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("assigned_instagram_accounts")
        ? okJson({ data: [{ id: "ig-1", username: "shop", profile_picture_url: "https://cdn/x.jpg" }, { id: "ig-2", username: "brand" }] })
        : okJson({ id: "system-user-1" }),
    )
    const choices = await provider.listAccounts!("tok")
    expect(choices).toEqual([
      { id: "ig-1", name: "@shop", avatarUrl: "https://cdn/x.jpg", rootId: "system-user-1" },
      { id: "ig-2", name: "@brand", rootId: "system-user-1" },
    ])
    expect(String(fetchMock.mock.calls[0]![0])).toContain("https://graph.facebook.com/v25.0/me/assigned_instagram_accounts")
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes("me/accounts"))).toBe(true)
  })

  it("saves the chosen account under the key the publisher reads", async () => {
    fetchMock.mockResolvedValue(okJson({ data: [{ id: "ig-2", username: "brand" }] }))
    expect(await provider.finalizeAccount!("tok", "ig-2")).toEqual({ id: "ig-2", username: "@brand", metadata: { instagram_user_id: "ig-2", login: "unified" } })
    await expect(provider.finalizeAccount!("tok", "ig-9")).rejects.toThrow(/no longer available/)
  })

  describe("the person behind the login, for Meta's data deletion callback", () => {
    const saved: Record<string, string | undefined> = {}
    beforeEach(() => {
      saved.id = process.env.NODARO_CHAT_APP_ID
      saved.secret = process.env.NODARO_CHAT_APP_SECRET
      process.env.NODARO_CHAT_APP_ID = "chat-app-id"
      process.env.NODARO_CHAT_APP_SECRET = "chat-app-secret-fixture" // gitleaks:allow — fake fixture
    })
    afterEach(() => {
      if (saved.id === undefined) delete process.env.NODARO_CHAT_APP_ID
      else process.env.NODARO_CHAT_APP_ID = saved.id
      if (saved.secret === undefined) delete process.env.NODARO_CHAT_APP_SECRET
      else process.env.NODARO_CHAT_APP_SECRET = saved.secret
    })

    it("keeps the user id debug_token names for the login's token", async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url.includes("debug_token")
          ? okJson({ data: { app_id: "chat-app-id", is_valid: true, user_id: "person-asid-7" } })
          : okJson({ data: [{ id: "ig-2", username: "brand" }] }),
      )
      const info = await provider.finalizeAccount!("tok", "ig-2")
      expect(info.metadata).toEqual({ instagram_user_id: "ig-2", login: "unified", meta_user_ids: ["person-asid-7"] })

      const debugCall = fetchMock.mock.calls.find((c) => String(c[0]).includes("debug_token"))!
      expect(String(debugCall[0])).toBe("https://graph.facebook.com/v25.0/debug_token?input_token=tok")
      // Asked with the app's own token, in the header, never in the URL.
      expect((debugCall[1] as RequestInit).headers).toEqual({ Authorization: "Bearer chat-app-id|chat-app-secret-fixture" })
    })

    it("still connects when debug_token is refused or names no one", async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url.includes("debug_token")
          ? new Response(JSON.stringify({ error: { message: "nope" } }), { status: 400 })
          : okJson({ data: [{ id: "ig-2", username: "brand" }] }),
      )
      expect((await provider.finalizeAccount!("tok", "ig-2")).metadata).toEqual({ instagram_user_id: "ig-2", login: "unified" })

      fetchMock.mockImplementation(async (url: string) =>
        url.includes("debug_token") ? okJson({ data: { is_valid: false, user_id: "x" } }) : okJson({ data: [{ id: "ig-2", username: "brand" }] }),
      )
      expect((await provider.finalizeAccount!("tok", "ig-2")).metadata).toEqual({ instagram_user_id: "ig-2", login: "unified" })
    })

    it("does not call debug_token when the app is not configured", async () => {
      delete process.env.NODARO_CHAT_APP_SECRET
      fetchMock.mockResolvedValue(okJson({ data: [{ id: "ig-2", username: "brand" }] }))
      await provider.finalizeAccount!("tok", "ig-2")
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("debug_token"))).toBe(false)
    })
  })

  it("subscribes the account to the webhook fields after it connects", async () => {
    fetchMock.mockResolvedValue(okJson({ success: true }))
    await provider.onConnected!("tok", { id: "ig-2" })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe("https://graph.facebook.com/v25.0/ig-2/subscribed_apps?subscribed_fields=comments%2Cmessages%2Cmessaging_postbacks")
    expect((init as RequestInit).method).toBe("POST")
  })

  it("reports a refused subscription", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: "needs review" } }), { status: 400 }))
    await expect(provider.onConnected!("tok", { id: "ig-2" })).rejects.toThrow(/needs review/)
  })
})
