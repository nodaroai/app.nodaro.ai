import { describe, it, expect } from "vitest"
import { MODEL_CATALOG } from "../model-catalog.js"
import {
  IMAGE_VIDEO_REFERENCE_MAX,
  imageVideoReferenceLimit,
  imageVideoReferenceModels,
  imageVideoReferenceOf,
  imageVideoReferenceProblem,
} from "../image-video-reference.js"

/**
 * A video as a reference for Nano Banana 3 images (decided 2026-12-23): one
 * MP4, MOV or WebM file of up to 100 MB and 10 minutes that records its
 * length, never with the model's own mask, and only on the models whose
 * catalog entry declares `videoReference`. A run that cannot use the video it
 * is given is refused, with one sentence, before anything is held.
 */
describe("a video as a reference for an image model", () => {
  const MP4 = { formatNames: ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"], durationSec: 12.5, sizeBytes: 8_000_000, hasPicture: true }

  it("is declared on Nano Banana 3 from its provider's schema", () => {
    expect(MODEL_CATALOG["nano-banana-3"]!.videoReference).toEqual({ maxVideos: 1, maxBytes: 100_000_000, maxSec: 600, formats: ["mp4", "mov", "webm"], noMask: true })
    expect(MODEL_CATALOG["nano-banana-3"]!.maskedEdit?.noVideo).toBe(true)
  })

  it("is declared only on image models", () => {
    const declaring = Object.values(MODEL_CATALOG).filter((m) => m.videoReference !== undefined)
    expect(declaring.filter((m) => m.kind !== "image").map((m) => m.id)).toEqual([])
    expect(imageVideoReferenceModels()).toEqual(declaring.map((m) => m.id))
    expect(imageVideoReferenceModels()).toContain("nano-banana-3")
  })

  it("never on the provider's other ids of the same family", () => {
    for (const id of Object.keys(MODEL_CATALOG).filter((k) => k.startsWith("nano-banana-3") && k !== "nano-banana-3")) {
      expect(imageVideoReferenceOf(id), id).toBeUndefined()
    }
  })

  it("a model that takes no mask beside a video declares it both ways", () => {
    for (const m of Object.values(MODEL_CATALOG)) {
      if (m.videoReference?.noMask && m.maskedEdit) expect(m.maskedEdit.noVideo, m.id).toBe(true)
      if (m.maskedEdit?.noVideo) expect(m.videoReference?.noMask, m.id).toBe(true)
    }
  })

  it("bounds a request's list at the most any model takes", () => {
    expect(IMAGE_VIDEO_REFERENCE_MAX).toBe(1)
  })

  it("limits each model to its own count, and to none with a mask it refuses a video beside", () => {
    expect(imageVideoReferenceLimit("nano-banana-3")).toBe(1)
    expect(imageVideoReferenceLimit("nano-banana-3", { masked: true })).toBe(0)
    expect(imageVideoReferenceLimit("nano-banana-2")).toBe(0)
    expect(imageVideoReferenceLimit(undefined)).toBe(0)
  })

  it("judges nothing when no video is given", () => {
    expect(imageVideoReferenceProblem({ models: ["nano-banana-2"], videoCount: 0, masked: true })).toBeUndefined()
  })

  it("takes one readable video on Nano Banana 3", () => {
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1 })).toBeUndefined()
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: MP4 })).toBeUndefined()
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { formatNames: ["matroska", "webm"], durationSec: 600, hasPicture: true } })).toBeUndefined()
  })

  it("refuses a model that takes no video, naming it and the model that does", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-2"], videoCount: 1, file: MP4 })
    expect(p?.code).toBe("video_reference_not_supported")
    expect(p?.message).toBe("Nano Banana 2 takes no video reference; only Nano Banana 3 does. Remove the video or choose Nano Banana 3. Nothing was charged.")
  })

  it("refuses a run on several models when one takes no video, naming that one", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3", "gpt-image-2"], videoCount: 1 })
    expect(p?.code).toBe("video_reference_not_supported")
    expect(p?.message).toContain(`${MODEL_CATALOG["gpt-image-2"]!.label} takes no video reference`)
    expect(p?.message).toContain("run Nano Banana 3 alone")
    // The model it is about, for an interface that phrases it in its own language.
    expect(p?.model).toBe("gpt-image-2")
  })

  it("refuses more than one video", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 2 })
    expect(p).toEqual({ code: "too_many_video_references", model: "nano-banana-3", max: 1, given: 2, message: "Nano Banana 3 takes one video reference; 2 are given. Keep one. Nothing was charged." })
  })

  it("refuses a video beside the model's own mask", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, masked: true })
    expect(p).toEqual({ code: "video_reference_with_mask", model: "nano-banana-3", message: "Nano Banana 3 cannot use a video together with a mask. Remove the mask or the video. Nothing was charged." })
  })

  it("refuses a YouTube or other video site's page, pointing to the Video URL node", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoUrls: ["https://www.youtube.com/watch?v=abc123"] })
    expect(p).toEqual({
      code: "video_reference_page_link",
      model: "nano-banana-3",
      message: "Nano Banana 3 takes a video file, not a YouTube or other video site's page. Put the link in a Video URL node and wire that in (it saves the video as a file), or upload the video. Nothing was charged.",
    })
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoUrls: ["https://youtu.be/abc123"] })?.code).toBe("video_reference_page_link")
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoUrls: ["https://media.example.com/clip.mp4"] })).toBeUndefined()
    // The links count as the videos given.
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoUrls: ["https://a.example/1.mp4", "https://a.example/2.mp4"] })?.code).toBe("too_many_video_references")
  })

  it("refuses a file without a picture", () => {
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, hasPicture: false } })?.code).toBe("video_reference_no_picture")
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { formatNames: ["mp3"], durationSec: 30, sizeBytes: 1 } })?.code).toBe("video_reference_no_picture")
  })

  it("refuses another kind of file", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { formatNames: ["avi"], durationSec: 30, hasPicture: true } })
    expect(p).toEqual({ code: "video_reference_format", model: "nano-banana-3", message: "Nano Banana 3 takes an MP4, MOV or WebM video as its reference; this file is not one. Save it as MP4 and use that. Nothing was charged." })
  })

  it("refuses a file that does not record its length", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { formatNames: ["matroska", "webm"], hasPicture: true } })
    expect(p?.code).toBe("video_reference_no_duration")
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, durationSec: 0 } })?.code).toBe("video_reference_no_duration")
  })

  it("refuses a video over 10 minutes, saying how long it runs", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, durationSec: 725.2 } })
    expect(p).toEqual({ code: "video_reference_too_long", model: "nano-banana-3", message: "Nano Banana 3 takes a video of up to 10 minutes; this one runs 12:06. Trim it first. Nothing was charged." })
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, durationSec: 600 } })).toBeUndefined()
  })

  it("refuses a file over 100 MB, and judges no size it could not read", () => {
    const p = imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, sizeBytes: 140_500_000 } })
    expect(p).toEqual({ code: "video_reference_too_large", model: "nano-banana-3", message: "Nano Banana 3 takes a video of up to 100 MB; this one is 141 MB. Nothing was charged." })
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, sizeBytes: 100_000_000 } })).toBeUndefined()
    expect(imageVideoReferenceProblem({ models: ["nano-banana-3"], videoCount: 1, file: { ...MP4, sizeBytes: undefined } })).toBeUndefined()
  })
})
