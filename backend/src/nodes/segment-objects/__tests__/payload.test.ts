import { describe, it, expect, afterEach } from "vitest"
import { clearPromptPolicies, registerPromptPolicy } from "../../../lib/prompt-policy.js"
import type { UnitPayloadKit } from "../../kit.js"
import { payload } from "../payload.js"

/** The workflow payload holds the row the route holds for the same settings, prefers the wired image and reads the marked copy off its input. */
function kitOf(data: Record<string, unknown>, inputs: { imageUrl?: string; marked?: unknown } = {}): UnitPayloadKit {
  return {
    node: { id: "n1", type: "segment-objects", data },
    data,
    resolvedInputs: {
      ...(inputs.imageUrl ? { imageUrl: inputs.imageUrl } : {}),
      ...("marked" in inputs ? { unitInputs: { marked: inputs.marked } } : {}),
    },
    jobId: "job-1",
    usageLogId: "ul-1",
    ffmpegResult: (jobName: string, p: Record<string, unknown>, modelIdentifier = jobName) => ({ jobName, queueName: "video-generation", payload: p, modelIdentifier }),
  } as unknown as UnitPayloadKit
}

afterEach(() => clearPromptPolicies())

describe("segment-objects payload", () => {
  it("the extra instructions pass the deployment's prompt policies; the names do not, and a run with no instructions gets none", () => {
    registerPromptPolicy({ id: "test", apply: (a) => ({ ...a, prompt: `${a.prompt} [policed]` }) })
    const r = payload(kitOf({ imageUrl: "https://own.png", objects: ["the mug"], placement: "centered", prompt: " keep the handle " }))
    expect(r.payload).toMatchObject({ objects: ["the mug"], prompt: "keep the handle [policed]" })
    const bare = payload(kitOf({ imageUrl: "https://own.png", objects: ["the mug"] }))
    expect(bare.payload).not.toHaveProperty("prompt")
  })

  it("the wired image, the names trimmed, the defaults, and one cutout held per name", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", objects: [" the mug ", "the lamp"] }, { imageUrl: "https://wired.png" }))
    expect(r.jobName).toBe("segment-objects")
    expect(r.modelIdentifier).toBe("segment-objects:1K:x2")
    expect(r.payload).toEqual({ jobId: "job-1", imageUrl: "https://wired.png", objects: ["the mug", "the lamp"], placement: "original", resolution: "1K", model: "nano-banana-3-segment", usageLogId: "ul-1" })
  })

  it("the node's own image when none is wired, its placement, resolution and prompt", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", objects: ["the mug"], placement: "centered", resolution: "4K", prompt: " keep the handle " }))
    expect(r.modelIdentifier).toBe("segment-objects:4K")
    expect(r.payload).toMatchObject({ imageUrl: "https://own.png", objects: ["the mug"], placement: "centered", resolution: "4K", prompt: "keep the handle" })
  })

  it("a wired marked copy alone: sent, and held for the most one run returns (6)", () => {
    const r = payload(kitOf({ imageUrl: "https://own.png", objects: [], resolution: "2K" }, { marked: "https://marked.png" }))
    expect(r.modelIdentifier).toBe("segment-objects:2K:x6")
    expect(r.payload).toEqual({ jobId: "job-1", imageUrl: "https://own.png", markedImageUrl: "https://marked.png", placement: "original", resolution: "2K", model: "nano-banana-3-segment", usageLogId: "ul-1" })
  })

  it("a run the route would refuse fails the node with the route's sentence, before any hold", () => {
    expect(() => payload(kitOf({ imageUrl: "https://own.png", objects: [] }))).toThrow(/Name at least one object/)
    expect(() => payload(kitOf({ imageUrl: "https://own.png", objects: ["a", ""] }))).toThrow(/object 2 is empty/)
    expect(() => payload(kitOf({ imageUrl: "https://own.png", objects: ["a", "b", "c", "d", "e", "f", "g"] }))).toThrow(/at most 6/)
    expect(() => payload(kitOf({ imageUrl: "https://own.png", objects: ["a"] }, { marked: "" }))).toThrow(/made no picture/)
  })
})
