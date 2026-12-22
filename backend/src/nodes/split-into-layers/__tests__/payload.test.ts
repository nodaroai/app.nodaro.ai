import { describe, it, expect } from "vitest"
import type { UnitPayloadKit } from "../../kit.js"
import { payload } from "../payload.js"

/** The workflow payload holds the row the route holds for the same settings, and prefers the wired image. */
function kitOf(data: Record<string, unknown>, imageUrl?: string): UnitPayloadKit {
  return {
    node: { id: "n1", type: "split-into-layers", data },
    data,
    resolvedInputs: imageUrl ? { imageUrl } : {},
    jobId: "job-1",
    usageLogId: "ul-1",
    ffmpegResult: (jobName: string, p: Record<string, unknown>, modelIdentifier = jobName) => ({ jobName, queueName: "video-generation", payload: p, modelIdentifier }),
  } as unknown as UnitPayloadKit
}

describe("split-into-layers payload", () => {
  it("the wired image, the defaults, and the default hold", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png" }, "https://wired.png"))
    expect(r.jobName).toBe("split-into-layers")
    expect(r.modelIdentifier).toBe("split-into-layers:1k:10")
    expect(r.payload).toEqual({ jobId: "job-1", imageUrl: "https://wired.png", maxLayers: 9, size: "1K", model: "seedream-5-5-layer-decomposition", usageLogId: "ul-1" })
  })

  it("the node's own settings: its image when none is wired, its size's tier, its description", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", maxLayers: 5, size: "2K", prompt: " the logo " }))
    expect(r.modelIdentifier).toBe("split-into-layers:2k:6")
    expect(r.payload).toMatchObject({ imageUrl: "https://own.png", maxLayers: 5, size: "2K", prompt: "the logo" })
  })

  it("Nano Banana 3: the layer controls set, holding one image per layer asked for; a saved aspect ratio is not sent (decided 2026-12-21)", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", resolution: "8K", aspectRatio: "9:16", numLayers: "auto", layerPrompts: ["the sky", "the tree", "the bird", "the cat"] }))
    expect(r.modelIdentifier).toBe("nano-banana-3-layers:8K:x4")
    expect(r.payload).toEqual({
      jobId: "job-1",
      imageUrl: "https://own.png",
      provider: "nano-banana-3",
      resolution: "8K",
      numLayers: 4,
      layerPrompts: ["the sky", "the tree", "the bird", "the cat"],
      model: "nano-banana-3-layer-decomposition",
      usageLogId: "ul-1",
    })
  })

  it("Nano Banana 3 with only an aspect ratio saved: the request with nothing set, at the same hold", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", aspectRatio: "16:9" }))
    expect(r.modelIdentifier).toBe("nano-banana-3-layers:1K:x10")
    expect(r.payload).toEqual({ jobId: "job-1", imageUrl: "https://own.png", provider: "nano-banana-3", resolution: "1K", model: "nano-banana-3-layer-decomposition", usageLogId: "ul-1" })
  })

  it("Nano Banana 3 with nothing set: the request it always sent, holding 10 images", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3" }))
    expect(r.modelIdentifier).toBe("nano-banana-3-layers:1K:x10")
    expect(r.payload).toEqual({ jobId: "job-1", imageUrl: "https://own.png", provider: "nano-banana-3", resolution: "1K", model: "nano-banana-3-layer-decomposition", usageLogId: "ul-1" })
  })

  it("Nano Banana 3 layer descriptions the route would refuse fail the node with the route's sentence, before any hold", () => {
    expect(() => payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", layerPrompts: ["bg", "a"] }))).toThrow(/give 3 to 6/)
    expect(() => payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", layerPrompts: ["bg", "", "b"] }))).toThrow(/description 2 is empty/)
    expect(() => payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", numLayers: 5, layerPrompts: ["bg", "a", "b"] }))).toThrow(/set Layers to auto or to 3/)
  })

  it.each([
    [2, 3],
    [4.7, 4],
    [9, 6],
    [0, 3],
    ["5", 5],
  ])("Nano Banana 3 Layers %j written straight into the node holds what it sends: %i", (numLayers, sent) => {
    const r = payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", numLayers }))
    expect(r.modelIdentifier).toBe(`nano-banana-3-layers:1K:x${sent}`)
    expect(r.payload).toMatchObject({ numLayers: sent })
  })

  it("Nano Banana 3 Layers past 6 beside 6 layer descriptions: both say 6", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", provider: "nano-banana-3", numLayers: 9, layerPrompts: ["bg", "a", "b", "c", "d", "e"] }))
    expect(r.modelIdentifier).toBe("nano-banana-3-layers:1K:x6")
    expect(r.payload).toMatchObject({ numLayers: 6 })
  })

  it("a Seedream node carrying Nano Banana 3's layer controls runs as before (they are not read)", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", maxLayers: 2, aspectRatio: "16:9", numLayers: 9, layerPrompts: ["x"] }))
    expect(r.modelIdentifier).toBe("split-into-layers:1k:3")
    expect(r.payload).toEqual({ jobId: "job-1", imageUrl: "https://own.png", maxLayers: 2, size: "1K", model: "seedream-5-5-layer-decomposition", usageLogId: "ul-1" })
  })
})
