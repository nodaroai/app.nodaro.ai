import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GraphRefusedError } from "../platforms/graph-error.js"
import { answerInstagramInvite, listInstagramInvites } from "../platforms/instagram-invites.js"

const fetchMock = vi.fn()
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
beforeEach(() => vi.stubGlobal("fetch", fetchMock.mockReset()))
afterEach(() => vi.unstubAllGlobals())
const called = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit]
  return { url: new URL(url), init }
}

describe("Instagram invitations", () => {
  it("keeps who invited and nothing of the post", async () => {
    fetchMock.mockResolvedValue(answer({ data: [
      { media_id: "17", media_owner_username: "Dana.Fashion", caption: "secret words", media_url: "https://cdn.test/v.mp4" },
      { media_id: "not-an-id", media_owner_username: "x" },
    ] }))
    expect(await listInstagramInvites("tok", "900")).toEqual([{ id: "17", from: "dana.fashion" }])
    expect(called().url.pathname).toBe("/v25.0/900/collaboration_invites")
    // The token travels in a header, never in an address that may be logged.
    expect(called().url.href).not.toContain("tok")
    expect(called().init.headers).toEqual({ Authorization: "Bearer tok" })
  })

  it("reads on while there is more, and stops", async () => {
    fetchMock.mockImplementation(async () => answer({ data: [{ media_id: "1", media_owner_username: "a" }], paging: { next: "https://x", cursors: { after: "c" } } }))
    expect(await listInstagramInvites("tok", "900")).toHaveLength(4)
    expect(called(1).url.searchParams.get("after")).toBe("c")
  })

  it("accepts and declines by the post's id", async () => {
    fetchMock.mockImplementation(async () => answer({ success: true }))
    await answerInstagramInvite("tok", "900", "17", false)
    expect(called().init.method).toBe("POST")
    expect(Object.fromEntries(called().url.searchParams)).toEqual({ media_id: "17", accept: "false" })
  })

  it("is not taken for accepted unless Instagram says so", async () => {
    fetchMock.mockImplementation(async () => answer({ success: false }))
    await expect(answerInstagramInvite("tok", "900", "17", true)).rejects.toThrow()
    fetchMock.mockImplementation(async () => answer({ error: { message: "No invitation", code: 100 } }, 400))
    await expect(answerInstagramInvite("tok", "900", "17", true)).rejects.toBeInstanceOf(GraphRefusedError)
  })
})
