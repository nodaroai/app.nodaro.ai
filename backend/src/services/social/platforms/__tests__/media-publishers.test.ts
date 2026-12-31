import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const media = { bytes: Buffer.from("file"), contentType: "image/png", status: 200 }
const card = vi.hoisted(() => ({ page: vi.fn(), picture: vi.fn() }))
vi.mock("../../link-preview.js", async (original) => ({
  ...(await original<typeof import("../../link-preview.js")>()), readLinkPreview: card.page, readPreviewPicture: card.picture,
}))
vi.mock("../../../../lib/safe-fetch.js", () => ({
  safeFetch: vi.fn(async (_url: string, _opts?: { headers?: Record<string, string> }) => new Response(new Uint8Array(media.bytes), {
    status: media.status,
    headers: { "content-type": media.contentType },
  })),
}))

import { generateAuthUrl, exchangeCodeForTokens } from "../../oauth.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../../providers/types.js"
import { linkedinProvider } from "../../providers/linkedin.js"
import { xProvider } from "../../providers/x.js"
import { LINKEDIN_VERSION, linkedinPublisher, linkedinText } from "../linkedin.js"
import type { PublishRequest } from "../index.js"
import { xPublisher } from "../x.js"
import { youtubePublisher, youtubeTitle } from "../youtube.js"

vi.mock("../../state-store.js", () => ({ saveOAuthState: vi.fn(async () => undefined) }))

interface Answer {
  match: string
  status?: number
  json?: unknown
  headers?: Record<string, string>
}
let answers: Answer[] = []
const calls: Array<{ url: string; init: RequestInit }> = []
const realFetch = globalThis.fetch
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval
let clock: ReturnType<typeof setInterval>

beforeEach(() => {
  // Waits between polls pass at once: each real millisecond moves the clock a second.
  vi.useFakeTimers()
  clock = realSetInterval(() => vi.advanceTimersByTime(1000), 1)
  answers = []
  calls.length = 0
  Object.assign(media, { bytes: Buffer.from("file"), contentType: "image/png", status: 200 })
  // Each answer is used once, in order, except the last one for its address.
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    const index = answers.findIndex((a) => url.includes(a.match))
    if (index < 0) throw new Error(`Unscripted fetch: ${url}`)
    const answer = answers[index]
    if (answers.filter((a) => a.match === answer.match).length > 1) answers = answers.filter((_, i) => i !== index)
    return new Response(answer.json === undefined ? null : JSON.stringify(answer.json), {
      status: answer.status ?? 200,
      headers: answer.headers,
    })
  }) as typeof fetch
})
afterEach(() => {
  realClearInterval(clock)
  vi.useRealTimers()
  globalThis.fetch = realFetch
})

const jsonBody = (call: { init: RequestInit }) => JSON.parse(String(call.init.body)) as Record<string, unknown>
const callsTo = (part: string) => calls.filter((c) => c.url.includes(part))

describe("X", () => {
  const tweet: Answer = { match: "/2/tweets", status: 201, json: { data: { id: "99" } } }
  const post = (request: object, metadata = {}) => xPublisher.publish("tok", { action: "post-tweet", ...request }, metadata)

  it("posts text without touching the upload API", async () => {
    answers = [tweet]
    const result = await post({ caption: "hello" })
    expect(result).toEqual({ success: true, platformPostId: "99", platformPostUrl: "https://x.com/i/status/99" })
    expect(calls).toHaveLength(1)
    expect(jsonBody(calls[0])).toEqual({ text: "hello" })
  })

  it("uploads a picture in one v2 call and attaches it", async () => {
    answers = [{ match: "/2/media/upload", json: { data: { id: "m1" } } }, tweet]
    await post({ caption: "hi", mediaUrl: "https://cdn.test/a.png" })
    const form = calls[0].init.body as FormData
    expect(calls[0].url).toBe("https://api.x.com/2/media/upload")
    expect(form.get("media_category")).toBe("tweet_image")
    expect(jsonBody(calls[1])).toEqual({ text: "hi", media: { media_ids: ["m1"] }, made_with_ai: true })
  })

  it("does not label a picture the person says was not made with AI", async () => {
    answers = [{ match: "/2/media/upload", json: { data: { id: "m1" } } }, tweet]
    await post({ mediaUrl: "https://cdn.test/a.png", aiGenerated: false })
    expect(jsonBody(calls[1])).toMatchObject({ made_with_ai: false })
  })

  it("discloses a paid promotion, on a post with text only too, and says nothing otherwise", async () => {
    answers = [tweet, tweet]
    await post({ caption: "hi", paidPromotion: true })
    await post({ caption: "hi", paidPromotion: false })
    expect(calls.map(jsonBody)).toEqual([{ text: "hi", paid_partnership: true }, { text: "hi" }])
  })

  it("uploads a video in parts and posts only once X has processed it", async () => {
    Object.assign(media, { bytes: Buffer.alloc(4 * 1024 * 1024 + 10), contentType: "video/mp4" })
    const processing = (state: string) => ({ data: { id: "v1", processing_info: { state, check_after_secs: 1 } } })
    answers = [
      { match: "/upload/initialize", json: { data: { id: "v1" } } },
      { match: "/upload/v1/append", json: { data: {} } },
      { match: "/upload/v1/finalize", json: processing("pending") },
      { match: "command=STATUS", json: processing("in_progress") },
      { match: "command=STATUS", json: processing("succeeded") },
      tweet,
    ]
    await post({ mediaUrl: "https://cdn.test/a.mp4" })
    expect(jsonBody(calls[0])).toEqual({
      media_type: "video/mp4",
      total_bytes: 4 * 1024 * 1024 + 10,
      media_category: "tweet_video",
    })
    expect(callsTo("/append").map((c) => (c.init.body as FormData).get("segment_index"))).toEqual(["0", "1"])
    expect(callsTo("command=STATUS")).toHaveLength(2)
    expect(jsonBody(calls.at(-1)!)).toEqual({ media: { media_ids: ["v1"] }, made_with_ai: true })
  })

  it("stops before posting when X cannot process the video, or has not by the deadline", async () => {
    Object.assign(media, { contentType: "video/mp4" })
    const upload = (state: string): Answer[] => [
      { match: "/upload/initialize", json: { data: { id: "v1" } } },
      { match: "/upload/v1/append", json: { data: {} } },
      { match: "/upload/v1/finalize", json: { data: { id: "v1", processing_info: { state } } } },
    ]
    answers = upload("failed")
    await expect(post({ mediaUrl: "https://cdn.test/a.mp4" })).rejects.toBeInstanceOf(BadBodyError)
    answers = [...upload("pending"), { match: "command=STATUS", json: { data: { id: "v1", processing_info: { state: "pending" } } } }]
    await expect(
      post({ mediaUrl: "https://cdn.test/a.mp4" }, { publishDeadlineMs: Date.now() + 200_000 }),
    ).rejects.toBeInstanceOf(NotPublishedError)
    expect(callsTo("/2/tweets")).toHaveLength(0)
  })

  it("refuses a picture over X's limit, and an empty post, before calling X", async () => {
    Object.assign(media, { bytes: Buffer.alloc(5_000_001) })
    await expect(post({ mediaUrl: "https://cdn.test/a.png" })).rejects.toThrow(/up to 5 MB/)
    await expect(post({ caption: "  " })).rejects.toBeInstanceOf(BadBodyError)
    expect(calls).toHaveLength(0)
  })

  it("does not start the post when the caller's time is nearly up", async () => {
    answers = [tweet]
    await expect(post({ caption: "a" }, { publishDeadlineMs: Date.now() + 5_000 })).rejects.toBeInstanceOf(NotPublishedError)
    expect(calls).toHaveLength(0)
  })

  it("knows a picture by its bytes when the server gives no useful type", async () => {
    Object.assign(media, { bytes: Buffer.from("89504e470d0a1a0a00000000", "hex"), contentType: "application/octet-stream" })
    answers = [{ match: "/2/media/upload", json: { data: { id: "m1" } } }, tweet]
    await expect(post({ mediaUrl: "https://cdn.test/a" })).resolves.toMatchObject({ success: true })
  })

  const pictures = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "photo", url: `https://cdn.test/${i}.png` }))

  it("posts up to four pictures, in order", async () => {
    answers = [...[1, 2, 3, 4].map((n) => ({ match: "/2/media/upload", json: { data: { id: `m${n}` } } })), tweet]
    await post({ caption: "a", mediaItems: pictures(4) })
    expect(jsonBody(calls.at(-1)!)).toEqual({ text: "a", media: { media_ids: ["m1", "m2", "m3", "m4"] }, made_with_ai: true })
  })

  it("refuses five pictures, or a video or a GIF beside a picture, before posting", async () => {
    await expect(post({ mediaItems: pictures(5) })).rejects.toBeInstanceOf(BadBodyError)
    await expect(post({ mediaItems: [...pictures(1), { type: "video", url: "https://cdn.test/a.mp4" }] })).rejects.toBeInstanceOf(BadBodyError)
    media.contentType = "image/gif"
    await expect(post({ mediaItems: pictures(2) })).rejects.toBeInstanceOf(BadBodyError)
    expect(calls).toHaveLength(0)
  })

  it("limits who can reply only when asked", async () => {
    answers = [tweet, tweet]
    await post({ caption: "a", replySettings: "mentionedUsers" })
    await post({ caption: "a", replySettings: "everyone" })
    expect(calls.map(jsonBody)).toEqual([{ text: "a", reply_settings: "mentionedUsers" }, { text: "a" }])
  })

  it("adds a first comment as a reply, and never posts one by itself", async () => {
    answers = [{ ...tweet, json: { data: { id: "100" } } }]
    await expect(xPublisher.comment!("tok", { postId: "99", text: "more" }, {})).resolves.toMatchObject({ platformPostId: "100" })
    expect(jsonBody(calls[0])).toEqual({ text: "more", reply: { in_reply_to_tweet_id: "99" } })
    await expect(post({ action: "first-comment", caption: "more" })).rejects.toBeInstanceOf(BadBodyError)
    expect(calls).toHaveLength(1)
  })

  it("types a comment's failures as a post's, and calls it a comment", async () => {
    const send = () => xPublisher.comment!("tok", { postId: "99", text: "more" }, {})
    answers = [{ ...tweet, status: 429 }]
    await expect(send()).rejects.toBeInstanceOf(NotPublishedError)
    answers = [{ ...tweet, status: 403, json: { detail: "Not allowed." } }]
    await expect(send()).rejects.toThrow("X refused the comment: Not allowed.")
    answers = [{ ...tweet, status: 503 }]
    const unknown = await send().catch((err: unknown) => err)
    expect(unknown).not.toBeInstanceOf(NotPublishedError)
    expect(unknown).not.toBeInstanceOf(BadBodyError)
  })

  it("suggests a reconnect only when the upload itself is forbidden", async () => {
    answers = [{ match: "/2/media/upload", status: 403, json: { detail: "Forbidden" } }]
    await expect(post({ mediaUrl: "https://cdn.test/a.png" })).rejects.toThrow(/reconnect it in Integrations/)
    answers = [{ ...tweet, status: 403, json: { detail: "Duplicate content." } }]
    await expect(post({ caption: "a" })).rejects.not.toThrow(/reconnect/i)
  })

  it("types each failure by whether a post can exist", async () => {
    const failing = (status: number) => (answers = [{ ...tweet, status, json: { detail: "Duplicate content." } }])
    failing(403)
    await expect(post({ caption: "a" })).rejects.toThrow(/X refused the post: Duplicate content\./)
    failing(401)
    await expect(post({ caption: "a" })).rejects.toBeInstanceOf(RefreshTokenError)
    failing(429)
    await expect(post({ caption: "a" })).rejects.toBeInstanceOf(NotPublishedError)
    // The post may exist: left untyped, so it is never sent again by itself.
    failing(503)
    const unknown = await post({ caption: "a" }).catch((err: unknown) => err)
    expect(unknown).toBeInstanceOf(Error)
    expect(unknown).not.toBeInstanceOf(NotPublishedError)
    expect(unknown).not.toBeInstanceOf(BadBodyError)

    media.status = 404
    await expect(post({ mediaUrl: "https://cdn.test/a.png" })).rejects.toBeInstanceOf(NotPublishedError)
  })

  it("asks for the media scope and signs token calls with a Basic header", async () => {
    vi.stubEnv("X_CLIENT_ID", "xid")
    vi.stubEnv("X_CLIENT_SECRET", "xsec")
    const url = new URL(await generateAuthUrl(xProvider, "u1"))
    expect(url.searchParams.get("scope")?.split(" ")).toContain("media")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")

    answers = [{ match: "oauth2/token", json: { access_token: "at" } }]
    await exchangeCodeForTokens(xProvider, "code", "verifier")
    const { headers, body } = calls[0].init
    expect((headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("xid:xsec").toString("base64")}`)
    expect(String(body)).toContain("code_verifier=verifier")
    expect(String(body)).not.toContain("xsec")
    vi.unstubAllEnvs()
  })
})

describe("LinkedIn", () => {
  const me = { person_urn: "urn:li:person:abc" }
  const created: Answer = { match: "/rest/posts", status: 201, headers: { "x-restli-id": "urn:li:share:7" } }
  const post = (request: PublishRequest) => linkedinPublisher.publish("tok", request, me)

  it("escapes the characters LinkedIn reads as markup and keeps hashtags", () => {
    expect(linkedinText("Hi (all) *now* a_b")).toBe("Hi \\(all\\) \\*now\\* a\\_b")
    expect(linkedinText("#AI and #שלום")).toBe("{hashtag|\\#|AI} and {hashtag|\\#|שלום}")
    expect(linkedinText("C# x#y #a_b")).toBe("C\\# x\\#y \\#a\\_b")
  })

  it("posts text through the versioned Posts API", async () => {
    answers = [created]
    const result = await post({ action: "post-text", caption: "hello" })
    expect(result).toEqual({
      success: true,
      platformPostId: "urn:li:share:7",
      platformPostUrl: "https://www.linkedin.com/feed/update/urn:li:share:7/",
    })
    expect((calls[0].init.headers as Record<string, string>)["LinkedIn-Version"]).toBe(LINKEDIN_VERSION)
    expect(jsonBody(calls[0])).toMatchObject({ author: me.person_urn, commentary: "hello", lifecycleState: "PUBLISHED" })
  })

  it("uploads a picture and waits until it can be posted", async () => {
    answers = [
      { match: "images?action=initializeUpload", json: { value: { uploadUrl: "https://up.test/i", image: "urn:li:image:1" } } },
      { match: "up.test/i", status: 201 },
      { match: "images/urn", json: { status: "PROCESSING" } },
      { match: "images/urn", json: { status: "AVAILABLE" } },
      created,
    ]
    await post({ action: "post-image", caption: "pic", mediaUrl: "https://cdn.test/a.png" })
    expect(callsTo("images/urn")).toHaveLength(2)
    expect(jsonBody(calls.at(-1)!)).toMatchObject({ content: { media: { id: "urn:li:image:1" } } })
  })

  it("uploads a video in LinkedIn's parts, without sending the token to them", async () => {
    Object.assign(media, { bytes: Buffer.from("abcdef"), contentType: "video/mp4" })
    answers = [
      {
        match: "videos?action=initializeUpload",
        json: {
          value: {
            video: "urn:li:video:1",
            uploadToken: "t",
            uploadInstructions: [
              { uploadUrl: "https://up.test/1", firstByte: 0, lastByte: 3 },
              { uploadUrl: "https://up.test/2", firstByte: 4, lastByte: 5 },
            ],
          },
        },
      },
      { match: "up.test/1", headers: { etag: '"e1"' } },
      { match: "up.test/2", headers: { etag: "e2" } },
      { match: "videos?action=finalizeUpload" },
      { match: "videos/urn", json: { status: "AVAILABLE" } },
      created,
    ]
    await post({ action: "post-video", mediaUrl: "https://cdn.test/a.mp4" })
    const parts = callsTo("up.test")
    expect(parts.map((c) => Buffer.from(c.init.body as Uint8Array).toString())).toEqual(["abcd", "ef"])
    expect(parts.every((c) => !("Authorization" in (c.init.headers as object)))).toBe(true)
    expect(jsonBody(callsTo("finalizeUpload")[0])).toEqual({
      finalizeUploadRequest: { video: "urn:li:video:1", uploadToken: "t", uploadedPartIds: ["e1", "e2"] },
    })
  })

  it("does not post when LinkedIn could not process the video", async () => {
    answers = [
      { match: "images?action=initializeUpload", json: { value: { uploadUrl: "https://up.test/i", image: "urn:li:image:1" } } },
      { match: "up.test/i" },
      { match: "images/urn", json: { status: "PROCESSING_FAILED" } },
    ]
    await expect(post({ action: "post-image", mediaUrl: "https://cdn.test/a.png" })).rejects.toBeInstanceOf(BadBodyError)
    expect(callsTo("/rest/posts")).toHaveLength(0)
  })

  const upload = (n: number): Answer[] => [
    { match: "images?action=initializeUpload", json: { value: { uploadUrl: `https://up.test/${n}`, image: `urn:li:image:${n}` } } },
    { match: `up.test/${n}`, status: 201 },
    { match: `images/urn%3Ali%3Aimage%3A${n}`, json: { status: "AVAILABLE" } },
  ]
  const pictures = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "photo" as const, url: `https://cdn.test/${i}.png` }))

  it("posts several pictures together, in order", async () => {
    answers = [...upload(1), ...upload(2), ...upload(3), created]
    await post({ action: "post-image", caption: "pics", mediaItems: pictures(3) })
    expect(jsonBody(calls.at(-1)!)).toMatchObject({ content: { multiImage: { images: [1, 2, 3].map((n) => ({ id: `urn:li:image:${n}` })) } } })
  })

  it("refuses more than twenty pictures, or a video among them", async () => {
    await expect(post({ action: "post-image", mediaItems: pictures(21) })).rejects.toBeInstanceOf(BadBodyError)
    await expect(post({ action: "post-image", mediaItems: [...pictures(1), { type: "video", url: "https://cdn.test/a.mp4" }] })).rejects.toBeInstanceOf(BadBodyError)
    expect(calls).toHaveLength(0)
  })

  it("shows a link's card with the page's own picture", async () => {
    card.page.mockResolvedValue({ title: "News", description: "About", pictureUrl: "https://news.test/p.png" })
    card.picture.mockResolvedValue({ bytes: Buffer.from("p"), contentType: "image/png" })
    answers = [...upload(1), created]
    await post({ action: "post-text", caption: "read", linkUrl: "https://news.test/a" })
    expect(jsonBody(calls.at(-1)!)).toMatchObject({
      content: { article: { source: "https://news.test/a", title: "News", description: "About", thumbnail: "urn:li:image:1" } },
    })
  })

  it("still posts the card without a picture LinkedIn did not take", async () => {
    card.page.mockResolvedValue({ title: "news.test", pictureUrl: "https://news.test/p.png" })
    card.picture.mockResolvedValue({ bytes: Buffer.from("p"), contentType: "image/png" })
    answers = [{ match: "images?action=initializeUpload", status: 400, json: { message: "no" } }, created]
    await post({ action: "post-text", caption: "read", linkUrl: "https://news.test/a" })
    expect(jsonBody(calls.at(-1)!).content).toEqual({ article: { source: "https://news.test/a", title: "news.test" } })
  })

  it("shows no card beside a picture, and refuses a link that is not a page", async () => {
    answers = [...upload(1), created]
    await post({ action: "post-image", caption: "p", mediaUrl: "https://cdn.test/a.png", linkUrl: "https://news.test/a" })
    expect(jsonBody(calls.at(-1)!).content).toEqual({ media: { id: "urn:li:image:1" } })
    calls.length = 0
    await expect(post({ action: "post-text", caption: "p", linkUrl: "ftp://news.test/a" })).rejects.toBeInstanceOf(BadBodyError)
    expect(calls).toHaveLength(0)
  })

  it("adds a first comment under the post it created", async () => {
    const comment = (metadata: Record<string, unknown> = me) => linkedinPublisher.comment!("tok", { postId: "urn:li:share:7", text: "a (b) #c" }, metadata)
    answers = [{ match: "/rest/socialActions/", status: 201, headers: { "x-restli-id": "5" } }]
    await expect(comment()).resolves.toEqual({ success: true, platformPostId: "5" })
    expect(calls[0].url).toBe("https://api.linkedin.com/rest/socialActions/urn%3Ali%3Ashare%3A7/comments")
    expect(jsonBody(calls[0])).toEqual({ actor: me.person_urn, object: "urn:li:share:7", message: { text: "a (b) #c" } })
    const refusedBody = { status: 403, serviceErrorCode: 100, code: "ACCESS_DENIED", message: "Not enough permissions to access: partnerApiSocialActions.CREATE" }
    answers = [{ match: "/rest/socialActions/", status: 403, json: refusedBody }]
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const refused = await comment({ ...me, scheduledPostId: "sp-1", connectionId: "conn-1" }).catch((err: unknown) => err)
      expect(refused).toBeInstanceOf(BadBodyError)
      // Our sentence, then LinkedIn's own status, code and words, for whoever reads the stored failure.
      expect((refused as Error).message).toBe(
        "LinkedIn did not let this app add the comment. The post itself is up: add the comment there yourself." +
          " (LinkedIn 403: 100 ACCESS_DENIED Not enough permissions to access: partnerApiSocialActions.CREATE)",
      )
      // One server line with the status, the answer and the ids; never the token.
      expect(warn).toHaveBeenCalledTimes(1)
      const line = String(warn.mock.calls[0]![0])
      expect(line).toContain("LinkedIn did not take the comment (HTTP 403) [scheduledPostId=sp-1 connectionId=conn-1]")
      expect(line).toContain('"serviceErrorCode":100')
      expect(line).not.toContain("tok")

      // An answer that is not JSON keeps the status alone, and a long one is cut short in the log.
      warn.mockClear()
      globalThis.fetch = vi.fn(async () => new Response("<html>" + "x".repeat(2000), { status: 403 })) as typeof fetch
      const plain = await comment().catch((err: unknown) => err)
      expect((plain as Error).message).toMatch(/yourself\. \(LinkedIn 403\)$/)
      expect(String(warn.mock.calls[0]![0]).length).toBeLessThan(700)
    } finally {
      warn.mockRestore()
    }
    await expect(comment({})).rejects.toBeInstanceOf(BadBodyError)
    await expect(post({ action: "first-comment", caption: "x" })).rejects.toBeInstanceOf(BadBodyError)
  })

  it("connects without PKCE, which LinkedIn does not document for apps with a secret", async () => {
    const url = new URL(await generateAuthUrl(linkedinProvider, "u1"))
    expect(url.searchParams.has("code_challenge")).toBe(false)
  })
})

describe("YouTube", () => {
  const post = (request: object) => youtubePublisher.publish("tok", { action: "upload-video", mediaUrl: "https://cdn.test/a.mp4", ...request }, {})

  it("keeps the title within YouTube's rules", () => {
    expect(youtubeTitle({ action: "upload-video", title: "a <b> c" })).toBe("a b c")
    expect(youtubeTitle({ action: "upload-video" })).toBe("Untitled")
    const short = youtubeTitle({ action: "upload-short", title: "x".repeat(100) })
    expect(short).toBe("x".repeat(100))
  })

  it.each([
    ["the defaults", {}, "22", false, true],
    ["the person's choices", { categoryId: "27", madeForKids: true, aiGenerated: false }, "27", true, false],
  ])("tells YouTube %s", async (_what, choices, categoryId, kids, ai) => {
    answers = [
      { match: "uploadType=resumable", headers: { location: "https://up.test/yt" } },
      { match: "up.test/yt", json: { id: "vid" } },
    ]
    await post({ title: "T", ...choices })
    expect(jsonBody(calls[0])).toMatchObject({
      snippet: { categoryId },
      status: { selfDeclaredMadeForKids: kids, containsSyntheticMedia: ai },
    })
  })

  it.each([[true, true], [false, false], [undefined, false]])("discloses a paid promotion only when it is one (%s)", async (paidPromotion, said) => {
    answers = [
      { match: "uploadType=resumable", headers: { location: "https://up.test/yt" } },
      { match: "up.test/yt", json: { id: "vid" } },
    ]
    await post({ title: "T", paidPromotion })
    expect(calls[0].url.endsWith("part=snippet,status,paidProductPlacementDetails")).toBe(said)
    expect(jsonBody(calls[0]).paidProductPlacementDetails).toEqual(said ? { hasPaidProductPlacement: true } : undefined)
  })

  it("opens an upload, private unless told otherwise, and sends the video", async () => {
    answers = [
      { match: "uploadType=resumable", headers: { location: "https://up.test/yt" } },
      { match: "up.test/yt", json: { id: "vid" } },
    ]
    const result = await post({ title: "T", description: "ש".repeat(3000) })
    expect(result.platformPostUrl).toBe("https://www.youtube.com/watch?v=vid")
    const { snippet, status } = jsonBody(calls[0]) as { snippet: { description: string }; status: { privacyStatus: string } }
    expect(status.privacyStatus).toBe("private")
    expect(snippet.description).toBe("ש".repeat(2500))
  })

  it("sends a large video in parts, and goes on from what YouTube has stored", async () => {
    const part = 16 * 1024 * 1024
    Object.assign(media, { bytes: Buffer.alloc(part + 100), contentType: "video/mp4" })
    answers = [
      { match: "uploadType=resumable", headers: { location: "https://up.test/yt" } },
      { match: "up.test/yt", status: 308, headers: { range: `bytes=0-${part / 2 - 1}` } },
      { match: "up.test/yt", json: { id: "vid" } },
    ]
    await expect(post({ title: "T" })).resolves.toMatchObject({ platformPostId: "vid" })
    const ranges = callsTo("up.test").map((c) => (c.init.headers as Record<string, string>)["Content-Range"])
    expect(ranges).toEqual([`bytes 0-${part - 1}/${part + 100}`, `bytes ${part / 2}-${part + 99}/${part + 100}`])
  })

  it("says nothing was posted when the upload never opened", async () => {
    answers = [{ match: "uploadType=resumable", status: 403, json: { error: { message: "Quota exceeded" } } }]
    await expect(post({ title: "T" })).rejects.toThrow(/YouTube refused the post: Quota exceeded/)
    answers = [{ match: "uploadType=resumable" }]
    await expect(post({ title: "T" })).rejects.toBeInstanceOf(NotPublishedError)
  })
})
