/** Every picture of a TikTok post is sent as a JPEG copy TikTok takes, on our own domain. */
import sharp from "sharp"
import { beforeEach, expect, it, vi } from "vitest"

const net = vi.hoisted(() => ({ chunks: vi.fn() }))
vi.mock("../../../lib/safe-fetch-bytes.js", () => ({ boundedPublicChunks: net.chunks }))
const scratch = vi.hoisted(() => ({ upload: vi.fn(), discard: vi.fn() }))
vi.mock("../../../lib/job-scratch.js", () => ({ uploadJobScratchBuffer: scratch.upload, discardJobScratchFile: scratch.discard }))

import { BadBodyError, NotPublishedError } from "../providers/types.js"
import { isTiktokPhotoPost, tiktokPhotoCopies, tiktokPhotoUrls } from "../tiktok-photos.js"

const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 20, b: 20, alpha: 0.5 } } }).png().toBuffer()
const files: Record<string, Buffer> = {}
const request = (...names: string[]) => ({ action: "post-image", mediaItems: names.map((url) => ({ type: "photo" as const, url })) })

beforeEach(async () => {
  Object.assign(files, { wide: await picture(4000, 2000), tall: await picture(1500, 3000), small: await picture(300, 200) })
  net.chunks.mockReset().mockImplementation(async function* (url: string) {
    if (!files[url]) throw new Error("404")
    yield files[url]
  })
  let n = 0
  scratch.upload.mockReset().mockImplementation(async () => `https://cdn.test/copy-${(n += 1)}.jpg`)
  scratch.discard.mockReset().mockResolvedValue(undefined)
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

it("fits each picture into 1080p whichever way it stands, in order, and never enlarges one", async () => {
  const { request: sent, copies } = await tiktokPhotoCopies(request("wide", "tall", "small"), "job-1")
  expect(copies).toEqual([1, 2, 3].map((n) => `https://cdn.test/copy-${n}.jpg`))
  expect(sent.mediaItems).toEqual(copies.map((url) => ({ type: "photo", url })))
  const sizes = await Promise.all(scratch.upload.mock.calls.map(async ([bytes]) => {
    const { format, width, height } = await sharp(bytes as Buffer).metadata()
    return [format, width, height]
  }))
  expect(sizes).toEqual([["jpeg", 1920, 960], ["jpeg", 960, 1920], ["jpeg", 300, 200]])
})

it("deletes the copies already made when one picture fails, and sends nothing", async () => {
  await expect(tiktokPhotoCopies(request("small", "missing"), "job-1")).rejects.toBeInstanceOf(NotPublishedError)
  expect(scratch.discard).toHaveBeenCalledWith("https://cdn.test/copy-1.jpg", "job-1")
  files.text = Buffer.from("not a picture")
  await expect(tiktokPhotoCopies(request("text"), "job-1")).rejects.toBeInstanceOf(BadBodyError)
})

it("refuses none, and more than 35", async () => {
  await expect(tiktokPhotoCopies(request(), "job-1")).rejects.toBeInstanceOf(BadBodyError)
  await expect(tiktokPhotoCopies(request(...Array<string>(36).fill("small")), "job-1")).rejects.toThrow(/up to 35/)
  expect(scratch.upload).not.toHaveBeenCalled()
})

it("is a picture post only when every file is a picture", () => {
  expect(isTiktokPhotoPost(request("a", "b"))).toBe(true)
  expect(isTiktokPhotoPost({ action: "post-image", mediaItems: [{ type: "video", url: "a" }] })).toBe(false)
  expect(isTiktokPhotoPost({ action: "post-video", mediaUrl: "a" })).toBe(false)
  expect(tiktokPhotoUrls({ action: "post-image", mediaUrl: "a" })).toEqual(["a"])
})
