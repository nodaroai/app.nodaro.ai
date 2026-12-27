// @test-units-by-name prices a Generate Video node by the steps wired into it as its picture
import { describe, it, expect } from "vitest"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { estimateRunCredits, estimateWholeRun, runModelIds } from "../estimate-run-credits"

/**
 * A Generate Video node on Grok Imagine that names no size is made from text at
 * 720p or from an image at 480p, and the two are priced apart. The editor checks
 * the balance against this estimate, so it follows the pictures the run gets,
 * not the wires: a run whose picture never arrives is charged the text price.
 */
const PRICES: Readonly<Record<string, number>> = { "grok-i2v:6s:480p": 44, "grok-i2v:6s:720p": 77 }
/** Every other step is free here, so a total is the video's own price. */
const cached = (id: string) => PRICES[id] ?? 0

const video = workflowNode("gv", "generate-video", { provider: "grok-i2v", duration: 6 })
const image = (data: Record<string, unknown> = {}) => workflowNode("img", "generate-image", { prompt: "A dog", ...data })
const upload = (data: Record<string, unknown> = {}) => workflowNode("img", "upload-image", data)
const frame = workflowEdge("img", "gv", { sourceHandle: "image", targetHandle: "startFrame" })

const wholeRun = (nodes: WorkflowNode[], edges: WorkflowEdge[] = [frame]) => estimateWholeRun([...nodes, video], edges, cached).total
const videoAlone = (nodes: WorkflowNode[], edges: WorkflowEdge[] = [frame]) => estimateRunCredits([video], [...nodes, video], edges, cached)

describe("the run estimate of a Grok Imagine video with a picture wired in", () => {
  it("a whole run that makes the picture first is priced from an image, and asks for that price", () => {
    expect(wholeRun([image()])).toBe(44)
    expect(runModelIds([image(), video], [image(), video], [frame])).toContain("grok-i2v:6s:480p")
    expect(runModelIds([image(), video], [image(), video], [frame])).not.toContain("grok-i2v:6s:720p")
  })

  it("the video alone is priced by the picture the step holds, or from text while it holds none", () => {
    expect(videoAlone([image()])).toBe(77)
    expect(videoAlone([image({ generatedResults: [{ url: "https://cdn.example/made.png" }], activeResultIndex: 0 })])).toBe(44)
  })

  it("an Upload Image is priced by the file it holds, in both runs", () => {
    for (const estimate of [wholeRun, videoAlone]) {
      expect(estimate([upload({ url: "https://cdn.example/photo.png" })])).toBe(44)
      expect(estimate([upload()])).toBe(77)
      expect(estimate([], [])).toBe(77)
    }
  })

  it("a step after a feed is counted as made, as every estimate counts it", () => {
    const feed = workflowNode("feed", "rss-feed")
    expect(wholeRun([feed, image()], [workflowEdge("feed", "img", { targetHandle: "prompt" }), frame])).toBe(44)
  })
})
