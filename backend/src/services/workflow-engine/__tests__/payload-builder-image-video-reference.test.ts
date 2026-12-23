/**
 * A video wired into Generate Image's or Modify Image's Video Reference input
 * in a workflow run (decided 2026-12-23): the payload carries it for the
 * worker, and a run that cannot use it — a model that takes none (on a node
 * set to several, any of them), more than one video, a mask beside it on
 * Modify Image, a YouTube page — fails the node before anything is reserved,
 * with the routes' own sentence and code. The file itself is read by the node
 * executor, before its reservation. The price is the image's own.
 */
import { describe, it, expect } from "vitest"
import { buildPayload } from "../payload-builder.js"
import type { SimpleNode } from "../types.js"

const CLIP = "https://media.nodaro.ai/clip.mp4"
const SRC = "https://media.nodaro.ai/src.png"
const MASK = "https://media.nodaro.ai/mask.png"
const node = (type: string, data: Record<string, unknown>): SimpleNode => ({ id: "n1", type, data })

function thrown(fn: () => unknown): { message: string; errorCode?: string } | undefined {
  try {
    fn()
  } catch (err) {
    return { message: (err as Error).message, errorCode: (err as { errorCode?: string }).errorCode }
  }
  return undefined
}

describe("Generate Image with a wired video reference", () => {
  it("on Nano Banana 3 the payload carries it, priced as the same image without one", () => {
    const withVideo = buildPayload(node("generate-image", { prompt: "a dancer", provider: "nano-banana-3", resolution: "1K" }), "j", { referenceVideoUrls: [CLIP] }, "u")
    const without = buildPayload(node("generate-image", { prompt: "a dancer", provider: "nano-banana-3", resolution: "1K" }), "j", {}, "u")
    expect(withVideo.payload.referenceVideoUrls).toEqual([CLIP])
    expect(without.payload).not.toHaveProperty("referenceVideoUrls")
    expect(withVideo.modelIdentifier).toBe(without.modelIdentifier)
  })

  it("a model that takes no video fails the node, naming it", () => {
    const err = thrown(() => buildPayload(node("generate-image", { prompt: "a dancer", provider: "nano-banana-2" }), "j", { referenceVideoUrls: [CLIP] }, "u"))
    expect(err?.errorCode).toBe("video_reference_not_supported")
    expect(err?.message).toBe("Nano Banana 2 takes no video reference; only Nano Banana 3 does. Remove the video or choose Nano Banana 3. Nothing was charged.")
  })

  it("a node set to several models fails when any of them takes no video, naming it", () => {
    const err = thrown(() => buildPayload(node("generate-image", { prompt: "a dancer", provider: "nano-banana-3", providers: ["nano-banana-3", "nano-banana-2"] }), "j", { referenceVideoUrls: [CLIP] }, "u"))
    expect(err?.errorCode).toBe("video_reference_not_supported")
    expect(err?.message).toContain("Nano Banana 2 takes no video reference")
    expect(err?.message).toContain("run Nano Banana 3 alone")
  })

  it("two videos, or a YouTube page, fail the node", () => {
    expect(thrown(() => buildPayload(node("generate-image", { prompt: "a", provider: "nano-banana-3" }), "j", { referenceVideoUrls: [CLIP, CLIP] }, "u"))?.errorCode).toBe("too_many_video_references")
    expect(thrown(() => buildPayload(node("generate-image", { prompt: "a", provider: "nano-banana-3" }), "j", { referenceVideoUrls: ["https://youtu.be/abc123def45"] }, "u"))?.errorCode).toBe("video_reference_page_link")
  })
})

describe("Modify Image with a wired video reference", () => {
  it("on Nano Banana 3 the payload carries it", () => {
    const r = buildPayload(node("modify-image", { prompt: "the pose of the clip", provider: "nano-banana-3" }), "j", { imageUrl: SRC, referenceVideoUrls: [CLIP] }, "u")
    expect(r.payload.referenceVideoUrls).toEqual([CLIP])
  })

  it("a mask beside it, wired or painted, fails the node", () => {
    const wired = thrown(() => buildPayload(node("modify-image", { prompt: "x", provider: "nano-banana-3" }), "j", { imageUrl: SRC, maskUrl: MASK, referenceVideoUrls: [CLIP] }, "u"))
    const painted = thrown(() => buildPayload(node("modify-image", { prompt: "x", provider: "nano-banana-3", maskUrl: MASK }), "j", { imageUrl: SRC, referenceVideoUrls: [CLIP] }, "u"))
    for (const err of [wired, painted]) {
      expect(err?.errorCode).toBe("video_reference_with_mask")
      expect(err?.message).toBe("Nano Banana 3 cannot use a video together with a mask. Remove the mask or the video. Nothing was charged.")
    }
  })

  it("Nano Banana Edit (its own endpoint, which takes no video) fails the node rather than drop it", () => {
    const err = thrown(() => buildPayload(node("modify-image", { prompt: "x", provider: "nano-banana-edit" }), "j", { imageUrl: SRC, referenceVideoUrls: [CLIP] }, "u"))
    expect(err?.errorCode).toBe("video_reference_not_supported")
  })
})
