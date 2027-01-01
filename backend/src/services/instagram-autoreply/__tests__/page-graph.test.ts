import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { isPageAuthError, listManagedPages, pageOf, readPageComment, replyToPageComment, sendPageMessage, sendPagePrivateReply, subscribePageWebhooks } from "../page-graph.js"

const okJson = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
const refused = (status: number, message: string) => new Response(JSON.stringify({ error: { message, code: 200 } }), { status })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const GRAPH = "https://graph.facebook.com/v25.0"

describe("pageOf", () => {
  it("reads a Page with its token and Instagram account", () => {
    expect(pageOf({ id: "1", name: "P", access_token: "pt", instagram_business_account: { id: "ig", username: "shop" } }))
      .toEqual({ id: "1", name: "P", accessToken: "pt", instagramId: "ig", instagramUsername: "shop" })
    expect(pageOf({ id: "2" })).toEqual({ id: "2", name: "2" })
    expect(pageOf({ name: "no id" })).toBeNull()
  })
})

describe("listManagedPages", () => {
  it("reads /me/accounts with the Page tokens and linked Instagram accounts", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ data: [{ id: "1", name: "P", access_token: "pt", instagram_business_account: { id: "ig" } }] }))
    expect(await listManagedPages("sys")).toEqual([{ id: "1", name: "P", accessToken: "pt", instagramId: "ig" }])
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toContain(`${GRAPH}/me/accounts?fields=`)
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer sys" })
  })

  it("falls back to /me/assigned_pages, then reads each Page for its token", async () => {
    fetchMock
      .mockResolvedValueOnce(okJson({ data: [] }))
      .mockResolvedValueOnce(okJson({ data: [{ id: "7", name: "Shop" }] }))
      .mockResolvedValueOnce(okJson({ id: "7", name: "Shop", access_token: "pt7", instagram_business_account: { id: "ig7", username: "shop" } }))
    expect(await listManagedPages("sys")).toEqual([{ id: "7", name: "Shop", accessToken: "pt7", instagramId: "ig7", instagramUsername: "shop" }])
    expect(String(fetchMock.mock.calls[1]![0])).toContain("/me/assigned_pages")
    expect(String(fetchMock.mock.calls[2]![0])).toContain(`${GRAPH}/7?fields=`)
  })

  it("says what Meta said when neither list can be read", async () => {
    fetchMock.mockResolvedValueOnce(refused(400, "Invalid OAuth access token")).mockResolvedValueOnce(refused(400, "nope"))
    await expect(listManagedPages("sys")).rejects.toThrow(/Invalid OAuth access token/)
  })
})

describe("Page calls", () => {
  it("subscribes the Page to messages, postbacks and its feed with the Page token", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ success: true }))
    await subscribePageWebhooks("7", "pt")
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(`${GRAPH}/7/subscribed_apps?subscribed_fields=messages%2Cmessaging_postbacks%2Cfeed`)
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer pt" })
  })

  it("throws when the subscription is refused", async () => {
    fetchMock.mockResolvedValueOnce(refused(403, "Requires pages_manage_metadata"))
    await expect(subscribePageWebhooks("7", "pt")).rejects.toThrow(/pages_manage_metadata/)
  })

  it("sends a private reply to a comment from the Page", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ message_id: "mid" }))
    expect(await sendPagePrivateReply("7", "pt", "7_1_2", "Hi", null)).toEqual({ ok: true, id: "mid" })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(`${GRAPH}/7/messages`)
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ recipient: { comment_id: "7_1_2" }, message: { text: "Hi" } })
  })

  it("answers a message as a RESPONSE, never with a message tag", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ message_id: "mid" }))
    await sendPageMessage("7", "pt", "psid", "Hi", null)
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body))
    expect(body).toEqual({ messaging_type: "RESPONSE", recipient: { id: "psid" }, message: { text: "Hi" } })
    expect(body).not.toHaveProperty("tag")
  })

  it("replies publicly under a Facebook comment", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ id: "c-new" }))
    expect(await replyToPageComment("7_1_2", "pt", "Sent!")).toEqual({ ok: true, id: "c-new" })
    expect(fetchMock.mock.calls[0]![0]).toBe(`${GRAPH}/7_1_2/comments`)
  })
})

describe("readPageComment", () => {
  it("reads a comment's words and author with the Page token", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ message: "nodarotest", from: { id: "u1", name: "Dana" }, id: "7_1_2" }))
    expect(await readPageComment("7_1_2", "pt")).toEqual({ ok: true, message: "nodarotest", fromId: "u1", fromName: "Dana" })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(`${GRAPH}/7_1_2?fields=message,from`)
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer pt" })
  })

  it("answers empty words when Meta gives none", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ id: "7_1_2" }))
    expect(await readPageComment("7_1_2", "pt")).toEqual({ ok: true, message: "" })
  })

  it("says what Meta refused, never throws, and knows a token it no longer accepts", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Error validating access token", code: 190 } }), { status: 400 }))
    const read = await readPageComment("7_1_2", "pt")
    expect(read).toEqual({ ok: false, error: "Error validating access token", code: 190, status: 400 })
    expect(!read.ok && isPageAuthError(read)).toBe(true)
    fetchMock.mockResolvedValueOnce(refused(400, "Unsupported get request"))
    const other = await readPageComment("7_1_2", "pt")
    expect(!other.ok && isPageAuthError(other)).toBe(false)
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    expect(await readPageComment("7_1_2", "pt")).toEqual({ ok: false, error: "Network error", code: null, status: 0 })
  })
})
