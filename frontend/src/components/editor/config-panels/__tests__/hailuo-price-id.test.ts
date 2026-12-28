import { describe, it, expect } from "vitest"
import { getModelIdentifier } from "../helpers"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/**
 * Hailuo in the editor: the Run button and the run estimate name the row the
 * run reserves (backend hailuo-pricing.test.ts holds the reservation and the
 * request sent to the same ids).
 */
const node = (type: string, data: Record<string, unknown>) =>
  ({ id: "v", type, position: { x: 0, y: 0 }, data: { label: "Video", prompt: "waves", ...data } }) as unknown as WorkflowNode
const still = { id: "img", type: "upload-image", position: { x: 0, y: 0 }, data: { label: "Photo", url: "https://cdn.example/a.png" } } as unknown as WorkflowNode
const wire = (targetHandle: string) =>
  ({ id: `img-${targetHandle}`, source: "img", target: "v", sourceHandle: "image", targetHandle }) as unknown as WorkflowEdge

describe("Hailuo: the editor names the row the run reserves", () => {
  it.each([
    ["hailuo-2.3", undefined, undefined, "hailuo-2.3:6s"],
    ["hailuo-2.3", 10, "768P", "hailuo-2.3:10s"],
    ["hailuo-2.3", 6, "1080P", "hailuo-2.3:6s:1080p"],
    ["hailuo-2.3", 10, "1080P", "hailuo-2.3:6s:1080p"],
    ["hailuo-2.3-pro", 6, undefined, "hailuo-2.3-pro:6s"],
    ["hailuo-2.3-pro", 10, "768P", "hailuo-2.3-pro:10s"],
    ["hailuo-2.3-pro", 10, "1080P", "hailuo-2.3-pro:6s:1080p"],
    ["hailuo-standard", undefined, undefined, "hailuo-standard:6s"],
    ["hailuo-standard", 10, "768P", "hailuo-standard:10s"],
    ["hailuo-standard", 6, "512P", "hailuo-standard:6s:512p"],
    ["hailuo-standard", 10, "512P", "hailuo-standard:10s:512p"],
  ])("%s, %s s, %s: %s", (provider, duration, resolution, id) => {
    for (const type of ["generate-video", "image-to-video"]) {
      expect(getModelIdentifier(node(type, { provider, duration, resolution }), [wire("startFrame")], [still]), type).toBe(id)
    }
  })

  // What counts as a frame, source by source: video-frame-quote-parity.test.ts.
  it("Hailuo 02 Standard at 512P: its own row given a frame, else the 768P it renders from text", () => {
    const at512 = node("generate-video", { provider: "hailuo-standard", duration: 6, resolution: "512P" })
    for (const handle of ["startFrame", "endFrame", "image"]) {
      expect(getModelIdentifier(at512, [wire(handle)], [still]), handle).toBe("hailuo-standard:6s:512p")
    }
    expect(getModelIdentifier(at512, [], [still])).toBe("hailuo-standard:6s")
    // The graph not given: quoted at the dearer clip, never below it.
    expect(getModelIdentifier(at512)).toBe("hailuo-standard:6s")
    expect(getModelIdentifier(at512, [wire("startFrame")])).toBe("hailuo-standard:6s")
  })
})
