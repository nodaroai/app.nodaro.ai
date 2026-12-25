import { describe, it, expect } from "vitest"
import { extractPresetData } from "@nodaro/shared/nodes"
import { stripExportContent } from "@nodaro/shared/workflow"
import { seedanceRefQuoteKeyFor, seedanceRefQuoteRequest } from "../seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/**
 * What a node remembers of the retired model it was saved on
 * (`__retiredChoices`) is display memory only: the editor's quote of a node
 * is the same with it as without it, a preset never carries it, and a
 * workflow exported as a template carries it as it is (harmless where it
 * lands). The server's own checks (payload, estimate, load rewrite, MCP
 * normalization) are in backend/src/services/workflow-engine/__tests__/retired-video-provider.test.ts
 * and backend/src/ee/billing/__tests__/retired-choices-estimate.test.ts.
 */

const node = (id: string, type: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data } }) as unknown as WorkflowNode
const CLIP = "https://cdn.example/clip.mp4"
const clip = node("clip", "upload-video", { url: CLIP })
const wire = [{ id: "clip->gv", source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }] as WorkflowEdge[]

/** A Generate Video node on Seedance 2 Mini (what Seedance 1.5 Pro runs as), with and without the memory. */
const plain = node("gv", "generate-video", { provider: "seedance-2-mini", duration: 8, resolution: "720p", aspectRatio: "9:16" })
const remembering = node("gv", "generate-video", { ...(plain.data as Record<string, unknown>), __retiredChoices: { provider: "seedance" } })

describe("the memory of a retired model changes nothing the editor prices", () => {
  it("the reference-video quote (its request, its run quote and its cache key) is the same", () => {
    for (const forRun of [false, true]) {
      const a = seedanceRefQuoteRequest(plain, [clip, plain], wire, undefined, forRun)
      expect(a).toBeDefined()
      expect(seedanceRefQuoteRequest(remembering, [clip, remembering], wire, undefined, forRun)).toEqual(a)
    }
    expect(seedanceRefQuoteKeyFor(remembering, [clip, remembering], wire)).toBe(seedanceRefQuoteKeyFor(plain, [clip, plain], wire))
  })

  it("a preset saved from the node is the same", () => {
    expect(extractPresetData(remembering.data as Record<string, unknown>, "generate-video")).toEqual(extractPresetData(plain.data as Record<string, unknown>, "generate-video"))
  })

  it("an exported template carries it as it is, junk included", () => {
    expect((stripExportContent([remembering as never])[0]!.data as Record<string, unknown>).__retiredChoices).toEqual({ provider: "seedance" })
    const junk = node("gv", "generate-video", { provider: "veo3_lite", __retiredChoices: 42 })
    expect((stripExportContent([junk as never])[0]!.data as Record<string, unknown>).__retiredChoices).toBe(42)
  })
})
