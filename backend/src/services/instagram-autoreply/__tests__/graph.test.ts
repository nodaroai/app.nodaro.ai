import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { buttonMessage, clipUtf8, replyToComment, sendPrivateReply, textMessage } from "../graph.js"

const okJson = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
const refused = (status: number, message: string) => new Response(JSON.stringify({ error: { message, code: 100 } }), { status })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const BUTTON = { title: "Get it", url: "https://example.com/guide" }

describe("message shapes", () => {
  it("clips to UTF-8 bytes without splitting a letter", () => {
    expect(clipUtf8("שלום", 5)).toBe("של")
    expect(clipUtf8("abc", 10)).toBe("abc")
  })

  it("puts the link after the words in the text form", () => {
    expect(textMessage("Hi", BUTTON)).toEqual({ text: "Hi\n\nhttps://example.com/guide" })
    expect(textMessage("Hi", null)).toEqual({ text: "Hi" })
  })

  it("builds a button template only when the words fit 640 characters", () => {
    expect(buttonMessage("Hi", BUTTON)).toMatchObject({ attachment: { type: "template", payload: { template_type: "button", text: "Hi", buttons: [{ type: "web_url", url: BUTTON.url, title: "Get it" }] } } })
    expect(buttonMessage("x".repeat(641), BUTTON)).toBeNull()
  })
})

describe("sends", () => {
  it("sends a private reply to the comment on graph.facebook.com, with no message tag", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ recipient_id: "u1", message_id: "mid-1" }))
    const out = await sendPrivateReply("ig1", "tok", "c1", "Hello", null)
    expect(out).toEqual({ ok: true, id: "mid-1" })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe("https://graph.facebook.com/v25.0/ig1/messages")
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok" })
    const body = JSON.parse((init as RequestInit).body as string)
    expect(body).toEqual({ recipient: { comment_id: "c1" }, message: { text: "Hello" } })
    expect(body).not.toHaveProperty("tag")
  })

  it("falls back to text with the link when the button template is refused", async () => {
    fetchMock.mockResolvedValueOnce(refused(400, "template not allowed")).mockResolvedValueOnce(okJson({ message_id: "mid-2" }))
    const out = await sendPrivateReply("ig1", "tok", "c1", "Hello", BUTTON)
    expect(out).toEqual({ ok: true, id: "mid-2" })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string).message).toEqual({ text: `Hello\n\n${BUTTON.url}` })
  })

  it("does not retry after a server error (the message may have gone)", async () => {
    fetchMock.mockResolvedValueOnce(refused(500, "oops"))
    const out = await sendPrivateReply("ig1", "tok", "c1", "Hello", BUTTON)
    expect(out).toMatchObject({ ok: false, status: 500 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("replies publicly under a comment", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ id: "reply-1" }))
    expect(await replyToComment("c1", "tok", "Sent you a message!")).toEqual({ ok: true, id: "reply-1" })
    expect(fetchMock.mock.calls[0]![0]).toBe("https://graph.facebook.com/v25.0/c1/replies")
  })
})
