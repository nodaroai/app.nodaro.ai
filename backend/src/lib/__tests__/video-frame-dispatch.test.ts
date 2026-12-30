import { describe, it, expect, vi, beforeEach } from "vitest"
import { applyVideoNegativePrompt, getMaxVideoPromptChars } from "@nodaro/shared/models"

const prepareVideoFrames = vi.fn()
vi.mock("../video-frame-fit.js", () => ({
  prepareVideoFrames: (...args: unknown[]) => prepareVideoFrames(...args),
}))

const { applyFrameFitAndDelivery } = await import("../video-frame-dispatch.js")

/** The fit is exercised in its own suite; here it is a pass-through by default. */
beforeEach(() => {
  prepareVideoFrames.mockReset()
  prepareVideoFrames.mockImplementation(async (args: { imageUrl?: string; endFrameUrl?: string }) => ({
    imageUrl: args.imageUrl,
    endFrameUrl: args.endFrameUrl,
    applied: [],
  }))
})

describe("applyFrameFitAndDelivery — frameless requests (the characterReferences lane)", () => {
  it("hands the options through untouched when there is no frame, so characterReferences survive the router hop", async () => {
    const characterReferences = [{ imageUrl: "https://cdn.example/a.png", description: "A woman with silver hair" }]
    const options = { characterReferences, aspectRatio: "16:9" as const }
    const out = await applyFrameFitAndDelivery({
      model: "gemini-omni-video", imageUrl: undefined, endFrameUrl: undefined, prompt: "she speaks", options,
    })
    expect(prepareVideoFrames).not.toHaveBeenCalled()
    expect(out.imageUrl).toBeUndefined()
    expect(out.options?.characterReferences).toEqual(characterReferences)
  })
})

describe("applyFrameFitAndDelivery — fit", () => {
  it("asks for the fit with the request's own provider, resolution and aspect", async () => {
    await applyFrameFitAndDelivery({
      model: "seedance-2-5",
      imageUrl: "https://cdn.example/start.png",
      endFrameUrl: "https://cdn.example/end.png",
      prompt: "a walk",
      options: { resolution: "720p", aspectRatio: "9:16" },
    })
    expect(prepareVideoFrames).toHaveBeenCalledWith({
      provider: "seedance-2-5",
      resolution: "720p",
      aspectRatio: "9:16",
      imageUrl: "https://cdn.example/start.png",
      endFrameUrl: "https://cdn.example/end.png",
      fit: undefined,
    })
  })

  it("passes the fitted urls on to the provider", async () => {
    prepareVideoFrames.mockResolvedValue({
      imageUrl: "https://cdn.example/fitted-start.jpg",
      endFrameUrl: "https://cdn.example/fitted-end.jpg",
      applied: [{ role: "start", from: { width: 940, height: 1672 }, to: { width: 720, height: 1280 }, cropped: false, reason: "resolution", url: "https://cdn.example/fitted-start.jpg" }],
    })
    const out = await applyFrameFitAndDelivery({
      model: "seedance-2-5",
      imageUrl: "https://cdn.example/start.png",
      endFrameUrl: "https://cdn.example/end.png",
      options: { resolution: "720p", aspectRatio: "9:16" },
    })
    expect(out.imageUrl).toBe("https://cdn.example/fitted-start.jpg")
    expect(out.endFrameUrl).toBe("https://cdn.example/fitted-end.jpg")
    expect(out.applied).toHaveLength(1)
  })

  it("skips the fit entirely when there are no frames", async () => {
    const out = await applyFrameFitAndDelivery({ model: "seedance-2-5", prompt: "text to video" })
    expect(prepareVideoFrames).not.toHaveBeenCalled()
    expect(out.applied).toEqual([])
  })
})

describe("applyFrameFitAndDelivery — delivery", () => {
  const start = "https://cdn.example/start.png"

  it("keeps a frame as a frame on a model whose frame mode measured fine", async () => {
    const out = await applyFrameFitAndDelivery({ model: "seedance-2-5", imageUrl: start, prompt: "a walk" })
    expect(out.delivery).toBe("frame")
    expect(out.imageUrl).toBe(start)
    expect(out.options?.referenceImageUrls).toBeUndefined()
    expect(out.prompt).toBe("a walk")
  })

  it("sends the Seedance 2.0 family as a bound reference instead", async () => {
    const out = await applyFrameFitAndDelivery({ model: "seedance-2-fast", imageUrl: start, prompt: "a walk" })
    expect(out.delivery).toBe("reference")
    expect(out.imageUrl).toBeUndefined()
    expect(out.options?.referenceImageUrls).toEqual([start])
    expect(out.prompt).toBe("a walk\nUse @image_1 as the opening (first) frame of the video.")
  })

  it("a prompt as long as the model takes gives room to the sentence that names the frame", async () => {
    const max = getMaxVideoPromptChars("kling-3-omni")
    const out = await applyFrameFitAndDelivery({ model: "kling-3-omni", imageUrl: start, prompt: "a".repeat(max), options: { frameDelivery: "reference", negativePrompt: "blurry" } })
    expect(out.delivery).toBe("reference")
    const sent = applyVideoNegativePrompt(out.prompt, "blurry", "kling-3-omni").prompt!
    expect(sent).toMatch(/a\nUse .*as the opening \(first\) frame of the video\.\nAvoid: blurry$/)
    expect(sent.length).toBeLessThanOrEqual(max)
  })

  it("appends the frames AFTER the user's own references so their ordinals hold", async () => {
    const out = await applyFrameFitAndDelivery({
      model: "seedance-2-fast",
      imageUrl: start,
      endFrameUrl: "https://cdn.example/end.png",
      prompt: "the {image:1} turns",
      options: { referenceImageUrls: ["https://cdn.example/ref-a.png", "https://cdn.example/ref-b.png"] },
    })
    expect(out.options?.referenceImageUrls).toEqual([
      "https://cdn.example/ref-a.png",
      "https://cdn.example/ref-b.png",
      start,
      "https://cdn.example/end.png",
    ])
    expect(out.prompt).toContain("@image_3 as the opening (first) frame")
    expect(out.prompt).toContain("@image_4 as the closing (last) frame")
  })

  it("does not add a second opening-frame sentence when the prompt already binds one", async () => {
    const prompt = "Use @image_1 as the first frame, it is the last keyframe of @video_1"
    const out = await applyFrameFitAndDelivery({ model: "seedance-2-fast", imageUrl: start, prompt })
    expect(out.prompt).toBe(prompt)
    expect(out.options?.referenceImageUrls).toEqual([start])
  })

  it("names the references that were the frames (MAGI-2 follows their shape); a frame run names none", async () => {
    const end = "https://cdn.example/end.png"
    const out = await applyFrameFitAndDelivery({
      model: "magi-2", imageUrl: start, endFrameUrl: end, options: { frameDelivery: "reference", referenceImageUrls: ["https://cdn.example/ref-a.png"] },
    })
    expect(out.delivery).toBe("reference")
    expect(out.options?.referenceImageUrls).toEqual(["https://cdn.example/ref-a.png", start, end])
    expect(out.options?.deliveredFrameUrls).toEqual({ start, end })
    const lone = await applyFrameFitAndDelivery({ model: "magi-2", endFrameUrl: end, options: { frameDelivery: "reference" } })
    expect(lone.options?.deliveredFrameUrls).toEqual({ end })
    const kept = await applyFrameFitAndDelivery({ model: "magi-2", imageUrl: start })
    expect(kept.delivery).toBe("frame")
    expect(kept.options?.deliveredFrameUrls).toBeUndefined()
  })

  // Every model that takes reference delivery folds an end frame beside the
  // start frame, an end-frame field or not, as it always has (decided
  // 2026-12-20); only Muse Video 2.0, below, keeps its frames.
  it.each(["kling-4-flash", "vidu-q4"])("%s: the end frame is delivered as the closing reference image, as before", async (model) => {
    const end = "https://cdn.example/end.png"
    const out = await applyFrameFitAndDelivery({
      model, imageUrl: start, endFrameUrl: end, prompt: "a walk", options: { frameDelivery: "reference" },
    })
    expect(out.delivery).toBe("reference")
    expect(out.imageUrl).toBeUndefined()
    expect(out.endFrameUrl).toBeUndefined()
    expect(out.options?.referenceImageUrls).toEqual([start, end])
    expect(out.options?.deliveredFrameUrls).toEqual({ start, end })
    expect(out.prompt).toContain("@image_2 as the closing (last) frame")
  })

  it("Muse Video 2.0 (no frame field) keeps its frames for its own runner, whatever delivery is asked", async () => {
    const end = "https://cdn.example/end.png"
    const out = await applyFrameFitAndDelivery({
      model: "muse-video-2", imageUrl: start, endFrameUrl: end, prompt: "a walk", options: { frameDelivery: "reference" },
    })
    expect(out.delivery).toBe("frame")
    expect(out.imageUrl).toBe(start)
    expect(out.endFrameUrl).toBe(end)
    expect(out.prompt).toBe("a walk")
    expect(out.options?.deliveredFrameUrls).toBeUndefined()
  })

  it("honours an explicit frame request on a model that would otherwise switch", async () => {
    const out = await applyFrameFitAndDelivery({
      model: "seedance-2-fast", imageUrl: start, options: { frameDelivery: "frame" },
    })
    expect(out.delivery).toBe("frame")
    expect(out.imageUrl).toBe(start)
  })

  it("stays in frame mode on a model that takes no reference images", async () => {
    const out = await applyFrameFitAndDelivery({
      model: "wan-i2v", imageUrl: start, options: { frameDelivery: "reference" },
    })
    expect(out.delivery).toBe("frame")
    expect(out.imageUrl).toBe(start)
  })

  it("keeps frame mode rather than dropping a user's reference to fit the cap", async () => {
    // seedance-2-fast carries 9 images; 9 user refs + 1 frame is one too many.
    const refs = Array.from({ length: 9 }, (_, i) => `https://cdn.example/ref-${i}.png`)
    const out = await applyFrameFitAndDelivery({
      model: "seedance-2-fast", imageUrl: start, options: { referenceImageUrls: refs },
    })
    expect(out.delivery).toBe("frame")
    expect(out.imageUrl).toBe(start)
    expect(out.options?.referenceImageUrls).toEqual(refs)
  })
})
