import { describe, it, expect } from "vitest"
import {
  objectSegmentProblem,
  objectSegmentProblemPath,
  objectSegmentProblemText,
  objectSegmentRunSettings,
  objectSegmentWiredMarkedImage,
} from "@nodaro/render-rules"

/** Segment Objects' run rules (@nodaro/render-rules object-segment), read alike by the editor, the route and the workflow payload. */
describe("segment-objects run rules", () => {
  it("normalizes the settings a run sends: names trimmed in order, the defaults, a prompt only when set", () => {
    expect(objectSegmentRunSettings({})).toEqual({ placement: "original", resolution: "1K" })
    expect(objectSegmentRunSettings({ objects: [" the mug ", "the lamp"], placement: "CENTERED", resolution: "4k", prompt: "  keep the shadow " }))
      .toEqual({ objects: ["the mug", "the lamp"], placement: "centered", resolution: "4K", prompt: "keep the shadow" })
    expect(objectSegmentRunSettings({ objects: [], placement: "left", resolution: "3K", prompt: "   " })).toEqual({ placement: "original", resolution: "1K" })
  })

  it.each([
    ["no names and no marked image", {}, false, "nothing-to-cut", "objects"],
    ["an empty list and no marked image", { objects: [] }, false, "nothing-to-cut", "objects"],
    ["seven names", { objects: ["a", "b", "c", "d", "e", "f", "g"] }, false, "object-count", "objects"],
    ["a blank name (never dropped)", { objects: ["a", "  "] }, false, "object-blank", "objects.1"],
    ["a name that is not text", { objects: ["a", 3] }, true, "object-blank", "objects.1"],
    ["a name over 200 characters", { objects: ["x".repeat(201)] }, false, "object-too-long", "objects.0"],
    ["a prompt over 500 characters", { objects: ["a"], prompt: "x".repeat(501) }, false, "prompt-too-long", "prompt"],
  ])("refuses %s", (_name, data, marked, code, path) => {
    const problem = objectSegmentProblem(data, marked)
    expect(problem?.code).toBe(code)
    expect(objectSegmentProblemPath(problem!)).toBe(path)
    expect(objectSegmentProblemText(problem!).length).toBeGreaterThan(0)
  })

  it("takes names, a marked image alone, or both", () => {
    expect(objectSegmentProblem({ objects: ["the mug"] }, false)).toBeNull()
    expect(objectSegmentProblem({ objects: ["x".repeat(200)], prompt: "y".repeat(500) }, false)).toBeNull()
    expect(objectSegmentProblem({}, true)).toBeNull()
    expect(objectSegmentProblem({ objects: ["a", "b", "c", "d", "e", "f"] }, true)).toBeNull()
  })

  it("reads a wired marked image off the image lane; wired to nothing or to text is a problem, unwired is none", () => {
    expect(objectSegmentWiredMarkedImage(undefined, "marked")).toEqual({})
    expect(objectSegmentWiredMarkedImage({ image: "https://x/a.png" }, "marked")).toEqual({})
    expect(objectSegmentWiredMarkedImage({ marked: " https://x/m.png " }, "marked")).toEqual({ url: "https://x/m.png" })
    expect(objectSegmentWiredMarkedImage({ marked: "" }, "marked").problem).toMatch(/made no picture/)
    expect(objectSegmentWiredMarkedImage({ marked: "a red mug" }, "marked").problem).toMatch(/not a picture/)
  })
})
