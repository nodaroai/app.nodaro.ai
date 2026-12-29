import { describe, it, expect } from "vitest"
import type { UnitPayloadKit } from "../../kit.js"
import { payload } from "../payload.js"

/** The workflow payload holds the row the route holds for the same settings, reads the photos off their inputs, and refuses what the route refuses before anything is held. */
function kitOf(data: Record<string, unknown>, unitInputs?: Record<string, unknown>): UnitPayloadKit {
  return {
    node: { id: "n1", type: "image-to-3d", data },
    data,
    resolvedInputs: { ...(unitInputs ? { unitInputs } : {}) },
    jobId: "job-1",
    usageLogId: "ul-1",
    ffmpegResult: (jobName: string, p: Record<string, unknown>, modelIdentifier = jobName) => ({ jobName, queueName: "video-generation", payload: p, modelIdentifier }),
  } as unknown as UnitPayloadKit
}

const FRONT = "https://media.test/front.png"

describe("image-to-3d payload", () => {
  it("the wired front photo with the defaults, holding medium with a 4K texture", () => {
    const r = payload(kitOf({}, { front: FRONT }))
    expect(r.jobName).toBe("image-to-3d")
    expect(r.modelIdentifier).toBe("image-to-3d:medium:4k")
    expect(r.payload).toEqual({ jobId: "job-1", frontImageUrl: FRONT, geometryQuality: "medium", texture: "4k", fileFormat: "glb", model: "seed3d-3-image-to-3d", usageLogId: "ul-1" })
  })

  it("every wired view under its own key, and the node's settings", () => {
    const r = payload(kitOf(
      { geometryQuality: "ultra", texture: "8k", fileFormat: "fbx", faceCount: 2_500_000, geometryDetail: "micro" },
      { front: FRONT, back: "https://media.test/b.png", left: "https://media.test/l.png", right: "https://media.test/r.png", top: "https://media.test/t.png", bottom: "https://media.test/u.png" },
    ))
    expect(r.modelIdentifier).toBe("image-to-3d:ultra:8k")
    expect(r.payload).toEqual({
      jobId: "job-1", frontImageUrl: FRONT, backImageUrl: "https://media.test/b.png", leftImageUrl: "https://media.test/l.png", rightImageUrl: "https://media.test/r.png",
      topImageUrl: "https://media.test/t.png", bottomImageUrl: "https://media.test/u.png",
      geometryQuality: "ultra", texture: "8k", fileFormat: "fbx", faceCount: 2_500_000, geometryDetail: "micro", model: "seed3d-3-image-to-3d", usageLogId: "ul-1",
    })
  })

  it("a server run's own `quality` on the node changes neither the model nor the row held", () => {
    const r = payload(kitOf({ quality: "draft", geometryQuality: "low", texture: "none" }, { front: FRONT }))
    expect(r.modelIdentifier).toBe("image-to-3d:low:none")
    expect(r.payload).not.toHaveProperty("quality")
  })

  it.each([
    ["no front photo", {}, { back: "https://media.test/b.png" }, /Connect a front photo/],
    ["nothing wired at all", {}, undefined, /Connect a front photo/],
    ["a view wired to nothing", {}, { front: FRONT, left: "" }, /left photo is wired, but its input made no picture/],
    ["a view wired to text", {}, { front: FRONT, top: "a chair" }, /top photo is wired to something that is not a picture/],
    ["a geometry detail below high quality", { geometryQuality: "medium", geometryDetail: "micro" }, { front: FRONT }, /needs High quality or above/],
    ["STL with a texture", { fileFormat: "stl", texture: "4k" }, { front: FRONT }, /STL files carry no texture/],
    ["a face count out of range", { geometryQuality: "xhigh", faceCount: 100_000 }, { front: FRONT }, /between 1,500,000 and 2,500,000 at Extra high quality/],
  ])("%s fails the node with the route's sentence, before anything is held", (_name, data, inputs, message) => {
    expect(() => payload(kitOf(data, inputs))).toThrow(message)
  })
})
