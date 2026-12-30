import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const probeMock = vi.fn()
vi.mock("../../../../providers/video/ffmpeg-utils.js", () => ({
  probeMediaDuration: (...args: unknown[]) => probeMock(...args),
}))

import { BadBodyError, NotPublishedError, RefreshTokenError } from "../../providers/types.js"
import type { PublishRequest } from "../index.js"
import { publicPostId, tiktokPublisher } from "../tiktok.js"

const POST_ID = "7345678901234567890" // above Number.MAX_SAFE_INTEGER

const CREATOR = {
  creator_username: "maker",
  creator_nickname: "The Maker",
  privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  comment_disabled: false,
  duet_disabled: true,
  stitch_disabled: false,
  max_video_post_duration_sec: 180,
}

const ok = (data: unknown) => new Response(JSON.stringify({ data, error: { code: "ok", message: "" } }))
const refuse = (status: number, code: string) =>
  new Response(JSON.stringify({ data: {}, error: { code, message: code } }), { status })
const posted = () =>
  new Response(
    `{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[${POST_ID}]},"error":{"code":"ok","message":""}}`,
  )

let replies: Record<string, Array<() => Response>>
const calls: Array<{ path: string; body: Record<string, unknown> | undefined }> = []

beforeEach(() => {
  vi.useFakeTimers()
  calls.length = 0
  probeMock.mockReset().mockResolvedValue(30)
  replies = {
    "/creator_info/query/": [() => ok(CREATOR)],
    "/video/init/": [() => ok({ publish_id: "pub-1" })],
    "/content/init/": [() => ok({ publish_id: "pub-2" })],
    "/status/fetch/": [() => ok({ status: "PROCESSING_DOWNLOAD" }), posted],
  }
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.split("/post/publish")[1]!
    calls.push({ path, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined })
    const queue = replies[path]!
    return (queue.length > 1 ? queue.shift()! : queue[0]!)()
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const REQUEST: PublishRequest = { action: "post-video", mediaUrl: "https://media.example.com/a.mp4", caption: "Hi", tiktok: { privacy: "public" } }

async function publish(over: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}) {
  const outcome = tiktokPublisher.publish("tok", { ...REQUEST, ...over }, metadata).then(
    (value) => ({ value, error: undefined }),
    (error: unknown) => ({ value: undefined, error: error as Error }),
  )
  await vi.runAllTimersAsync()
  return outcome
}
const sentPost = () => calls.find((c) => c.path === "/video/init/")?.body?.post_info

describe("tiktokPublisher", () => {
  it("posts with everything off by default, labeled AI-generated, and links the exact post", async () => {
    const { value } = await publish()
    expect(sentPost()).toEqual({
      title: "Hi",
      privacy_level: "PUBLIC_TO_EVERYONE",
      disable_comment: true,
      disable_duet: true,
      disable_stitch: true,
      brand_organic_toggle: false,
      brand_content_toggle: false,
      is_aigc: true,
    })
    expect(value).toEqual({
      success: true,
      platformPostId: POST_ID,
      platformPostUrl: `https://www.tiktok.com/@maker/video/${POST_ID}`,
    })
  })

  it("sends the person's choices, but never turns on what the account switched off", async () => {
    await publish({
      tiktok: {
        privacy: "public", allowComment: true, allowDuet: true, allowStitch: true,
        discloseContent: true, yourBrand: true, brandedContent: true, aiGenerated: false,
      },
    })
    expect(sentPost()).toMatchObject({
      disable_comment: false,
      disable_duet: true,
      disable_stitch: false,
      brand_organic_toggle: true,
      brand_content_toggle: true,
      is_aigc: false,
    })
  })

  it("keeps a caption up to TikTok's limit of 2,200 characters", async () => {
    await publish({ caption: "x".repeat(3000) })
    expect((sentPost() as { title: string }).title).toHaveLength(2200)
  })

  it.each([
    ["no visibility chosen", { tiktok: {} }, /who can see/],
    ["a visibility chosen for another network", { privacy: "public", tiktok: undefined }, /who can see/],
    ["a visibility this account does not offer", { tiktok: { privacy: "followers" } }, /visibility/],
    ["a disclosure that names nobody", { tiktok: { privacy: "public", discloseContent: true } }, /promotes/],
    ["private branded content", { tiktok: { privacy: "private", discloseContent: true, brandedContent: true } }, /Branded/],
    ["no video", { mediaUrl: undefined }, /needs a video/],
  ])("refuses %s before anything is sent", async (_name, over, message) => {
    const { error } = await publish(over)
    expect(error).toBeInstanceOf(BadBodyError)
    expect(error?.message).toMatch(message)
    expect(sentPost()).toBeUndefined()
  })

  it("refuses a video longer than the account may post, and lets TikTok judge one it cannot read", async () => {
    probeMock.mockResolvedValueOnce(200)
    const { error } = await publish()
    expect(error).toBeInstanceOf(BadBodyError)
    expect(error?.message).toContain("180 seconds")
    expect(sentPost()).toBeUndefined()

    probeMock.mockRejectedValueOnce(new Error("unreadable"))
    expect((await publish()).value?.success).toBe(true)
  })

  it("reads a refusal that arrives with HTTP 200", async () => {
    replies["/creator_info/query/"] = [() => refuse(200, "spam_risk_too_many_posts")]
    const { error } = await publish()
    expect(error).toBeInstanceOf(BadBodyError)
    expect(error?.message).toContain("daily limit")
  })

  it("explains the private-only rule of an app still in review", async () => {
    replies["/video/init/"] = [() => refuse(403, "unaudited_client_can_only_post_to_private_accounts")]
    const { error } = await publish()
    expect(error).toBeInstanceOf(BadBodyError)
    expect(error?.message).toContain("Only me")
  })

  it("marks a rate limit as safe to retry", async () => {
    replies["/video/init/"] = [() => refuse(429, "rate_limit_exceeded")]
    expect((await publish()).error).toBeInstanceOf(NotPublishedError)
  })

  it("reports a failed post with TikTok's reason", async () => {
    replies["/status/fetch/"] = [() => ok({ status: "FAILED", fail_reason: "frame_rate_check_failed" })]
    const { error } = await publish()
    expect(error).toBeInstanceOf(BadBodyError)
    expect(error?.message).toContain("frames per second")
  })

  it.each([
    ["an error", () => refuse(500, "internal_error")],
    ["a page that is not an answer", () => new Response("<html>")],
  ])("leaves the outcome open when TikTok answers the post with %s", async (_name, reply) => {
    replies["/video/init/"] = [reply]
    const { error } = await publish()
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(BadBodyError)
    expect(error).not.toBeInstanceOf(NotPublishedError)
  })

  it.each([
    ["TikTok stops answering", () => refuse(500, "internal_error")],
    ["processing outlasts the wait", () => ok({ status: "PROCESSING_DOWNLOAD" })],
  ])("reports a post TikTok took as sent, never as failed, when %s", async (_name, reply) => {
    replies["/status/fetch/"] = [reply]
    expect((await publish()).value).toEqual({ success: true, platformPostId: "pub-1", processing: true })
  })

  it("asks for a new sign-in when TikTok refuses this one", async () => {
    replies["/creator_info/query/"] = [() => refuse(401, "access_token_invalid")]
    expect((await publish()).error).toBeInstanceOf(RefreshTokenError)
  })

  it("hands out the id as soon as TikTok took the post, and follows a post already sent instead of sending it again", async () => {
    const onSubmitted = vi.fn(async () => {})
    await publish({}, { onSubmitted })
    expect(onSubmitted).toHaveBeenCalledWith("pub-1")

    calls.length = 0
    const { value } = await publish({}, { submittedPostId: "pub-0" })
    expect(sentPost()).toBeUndefined()
    expect(calls.find((c) => c.path === "/status/fetch/")?.body).toEqual({ publish_id: "pub-0" })
    expect(value?.platformPostUrl).toContain(POST_ID)
  })

  it("survives a blip while following the post", async () => {
    replies["/status/fetch/"] = [() => refuse(500, "internal_error"), posted]
    expect((await publish()).value?.platformPostId).toBe(POST_ID)
  })

  it("answers an open request well before proxies drop it", async () => {
    replies["/status/fetch/"] = [() => ok({ status: "PROCESSING_DOWNLOAD" })]
    const started = Date.now()
    const outcome = tiktokPublisher
      .publish("tok", REQUEST, { publishDeadlineMs: started + 250_000 })
      .then(() => Date.now() - started)
    await vi.runAllTimersAsync()
    expect(await outcome).toBeLessThan(80_000)
  })

  it("has no link for a post that is not public", async () => {
    replies["/status/fetch/"] = [() => ok({ status: "PUBLISH_COMPLETE" })]
    expect((await publish({ tiktok: { privacy: "private" } })).value).toEqual({ success: true, platformPostId: "pub-1" })
  })
})

describe("publicPostId", () => {
  it("keeps every digit of a 64-bit id", () => {
    expect(publicPostId(`{"data":{"publicaly_available_post_id": [ ${POST_ID} ]}}`)).toBe(POST_ID)
    expect(publicPostId(`{"data":{"publicaly_available_post_id":[]}}`)).toBeUndefined()
  })
})

describe("a picture post", () => {
  const mediaItems = [1, 2].map((n) => ({ type: "photo" as const, url: `https://media.example.com/${n}.jpg` }))
  const pictures = (over: Record<string, unknown> = {}) => publish({ action: "post-image", mediaUrl: undefined, mediaItems, ...over })
  const sent = () => calls.find((c) => c.path === "/content/init/")?.body

  it("is sent with the first picture as its cover, no duet or stitch, and the label beside the post's own fields", async () => {
    const { value } = await pictures()
    expect(sent()).toEqual({
      media_type: "PHOTO", post_mode: "DIRECT_POST", is_aigc: true,
      post_info: {
        description: "Hi", privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: true, auto_add_music: false,
        brand_organic_toggle: false, brand_content_toggle: false,
      },
      source_info: { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: mediaItems.map((m) => m.url) },
    })
    expect(value?.platformPostUrl).toBe(`https://www.tiktok.com/@maker/photo/${POST_ID}`)
    expect(probeMock).not.toHaveBeenCalled()
  })

  it("takes its own title and description over the caption", async () => {
    await pictures({ tiktok: { privacy: "private", title: "T", description: "D", allowComment: true, aiGenerated: false } })
    expect(sent()).toMatchObject({ is_aigc: false, post_info: { title: "T", description: "D", disable_comment: false, privacy_level: "SELF_ONLY" } })
  })

  it("asks for the same choices as a video", async () => {
    const { error } = await pictures({ tiktok: { privacy: "public", discloseContent: true } })
    expect(error).toBeInstanceOf(BadBodyError)
    expect(sent()).toBeUndefined()
  })

  it("says which file failed in a picture's words", async () => {
    replies["/status/fetch/"] = [() => ok({ status: "FAILED", fail_reason: "picture_size_check_failed" })]
    const { error } = await pictures()
    expect(error?.message).toBe("TikTok did not accept the size of one of the pictures.")
  })
})

it("sends the moment chosen for a video's cover, the first one included", async () => {
  await publish({ tiktok: { privacy: "public", coverMs: 0 } })
  expect(sentPost()).toMatchObject({ video_cover_timestamp_ms: 0 })
})
