import { describe, it, expect } from "vitest"
import { placeFramesAfterReferences } from "../frame-reference-slots.js"
import { mediaOrdinalsFor } from "../ref-binding.js"

const R = (n: number) => Array.from({ length: n }, (_, i) => `r${i + 1}`)

describe("placeFramesAfterReferences", () => {
  it("puts the caller's references first and the frames after them, bound by seat", () => {
    const r = placeFramesAfterReferences({ firstFrameUrl: "F", lastFrameUrl: "L", refImageUrls: R(2), imageCap: 9 })
    expect(r.imageUrls).toEqual(["r1", "r2", "F", "L"])
    expect(r.firstFrameOrdinal).toBe(3)
    expect(r.lastFrameOrdinal).toBe(4)
    expect(r.promptSuffix).toBe("Use @image_3 as the opening (first) frame and @image_4 as the closing (last) frame of the video.")
    expect(r.droppedRefImages).toBe(0)
  })

  it("keeps the frames at the cap and drops trailing caller references", () => {
    const r = placeFramesAfterReferences({ firstFrameUrl: "F", lastFrameUrl: "L", refImageUrls: R(3), imageCap: 3 })
    expect(r.imageUrls).toEqual(["r1", "F", "L"])
    expect(r.droppedRefImages).toBe(2)
  })

  it("writes the binding in the provider's own syntax", () => {
    const grok = placeFramesAfterReferences({ firstFrameUrl: "F", refImageUrls: R(2), imageCap: 7, syntax: "@image(n)", bindIdentities: true })
    expect(grok.promptSuffix).toBe(
      "Use @image(3) as the opening (first) frame of the video. @image(1) through @image(2) are identity references for this shot's subjects — match each subject's exact appearance; they are not frames.",
    )
    const hh = placeFramesAfterReferences({ firstFrameUrl: "F", refImageUrls: R(1), imageCap: 9, syntax: "[Image N]", bindIdentities: true })
    expect(hh.promptSuffix).toBe(
      "Use [Image 2] as the opening (first) frame of the video. [Image 1] is an identity reference for this shot's subjects — match its subject's exact appearance; it is not a frame.",
    )
  })

  it("writes Muse Video 2.0's @ImageN form: the frame after the caller's images, named by its seat", () => {
    const r = placeFramesAfterReferences({ firstFrameUrl: "F", refImageUrls: R(2), imageCap: 20, syntax: "@ImageN" })
    expect(r.imageUrls).toEqual(["r1", "r2", "F"])
    expect(r.promptSuffix).toBe("Use @Image3 as the opening (first) frame of the video.")
    const alone = placeFramesAfterReferences({ firstFrameUrl: "F", imageCap: 20, syntax: "@ImageN" })
    expect(alone.imageUrls).toEqual(["F"])
    expect(alone.promptSuffix).toBe("Use @Image1 as the opening (first) frame of the video.")
  })

  it("writes plain `image N` sentences that say what each image is", () => {
    const start = placeFramesAfterReferences({ firstFrameUrl: "F", refImageUrls: R(2), imageCap: 6, syntax: "image N", bindIdentities: true })
    expect(start.promptSuffix).toBe(
      "image 3 is the opening (first) frame of the video. image 1 and image 2 are references for the subject; they are not frames.",
    )
    const both = placeFramesAfterReferences({ firstFrameUrl: "F", lastFrameUrl: "L", refImageUrls: R(3), imageCap: 6, syntax: "image N", bindIdentities: true })
    expect(both.promptSuffix).toBe(
      "image 4 is the opening (first) frame and image 5 is the closing (last) frame of the video. image 1, image 2 and image 3 are references for the subject; they are not frames.",
    )
    const one = placeFramesAfterReferences({ lastFrameUrl: "L", refImageUrls: R(1), imageCap: 6, syntax: "image N", bindIdentities: true })
    expect(one.promptSuffix).toBe("image 2 is the closing (last) frame of the video. image 1 is a reference for the subject; it is not a frame.")
    // Never the platform's `@image_N` duplicate check: a prompt carrying it is not this syntax's binding.
    const prompted = placeFramesAfterReferences({ prompt: "use @image_2 as the first frame", firstFrameUrl: "F", refImageUrls: R(1), imageCap: 6, syntax: "image N" })
    expect(prompted.promptSuffix).toBe("image 2 is the opening (first) frame of the video.")
  })

  it("skips the opening sentence when the prompt already binds it (@image_N form)", () => {
    const r = placeFramesAfterReferences({ prompt: "use @image_2 as the first frame", firstFrameUrl: "F", refImageUrls: R(1), imageCap: 9 })
    expect(r.promptSuffix).toBe("")
  })

  it("binds nothing with no frame, and emits no identity sentence without one", () => {
    const r = placeFramesAfterReferences({ refImageUrls: R(2), imageCap: 9, bindIdentities: true })
    expect(r.imageUrls).toEqual(["r1", "r2"])
    expect(r.promptSuffix).toBe("")
  })
})

describe("mediaOrdinalsFor", () => {
  it("names every kind in the platform's form and in Muse Video 2.0's", () => {
    const platform = mediaOrdinalsFor("@image_N")
    expect([platform.image(2), platform.video?.(1), platform.audio?.(3)]).toEqual(["@image_2", "@video_1", "@audio_3"])
    const muse = mediaOrdinalsFor("@ImageN")
    expect([muse.image(2), muse.video?.(1), muse.audio?.(3)]).toEqual(["@Image2", "@Video1", "@Audio3"])
  })

  it("names images only for a syntax that documents nothing else", () => {
    const grok = mediaOrdinalsFor("@image(n)")
    expect(grok.image(1)).toBe("@image(1)")
    expect(grok.video).toBeUndefined()
    expect(grok.audio).toBeUndefined()
  })
})
