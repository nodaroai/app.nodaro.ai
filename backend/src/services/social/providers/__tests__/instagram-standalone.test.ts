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
