import { describe, it, expect } from "vitest"
import { resolveNodeInputs, getNodeOutput } from "../input-resolver.js"
import { extractSavedNodeOutput } from "../output-extractor.js"
import { buildPayload } from "../payload-builder.js"
import { seededFromSavedData } from "../saved-data.js"
import type { SimpleNode, SimpleEdge, NodeExecutionState } from "../types.js"

function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id, type, data: { label: id, ...data } }
}
function edge(
  source: string,
  target: string,
  sourceHandle?: string | null,
  targetHandle?: string | null,
): SimpleEdge {
  return { id: `${source}->${target}`, source, target, sourceHandle: sourceHandle ?? null, targetHandle: targetHandle ?? null }
}

describe("reference-sheet panels → downstream referenceImageUrls", () => {
  it("spreads the panel set into referenceImageUrls when wired via the `panels` handle (live job output)", () => {
    const sheet = node("rs", "reference-sheet")
    const target = node("gi", "generate-image")
    const edges = [edge("rs", "gi", "panels", "references")]
    const states: Record<string, NodeExecutionState> = {
      rs: { status: "completed", output: { imageUrl: "https://sheet.png", panelUrls: ["https://a.png", "https://b.png"] } },
    }

    const result = resolveNodeInputs(target, edges, states, [sheet, target])
    expect(result.referenceImageUrls).toEqual(["https://a.png", "https://b.png"])
  })

  it("routes the `sheet` handle to a single image (NOT the panel spread)", () => {
    const sheet = node("rs", "reference-sheet")
    const target = node("iv", "image-to-video")
    const edges = [edge("rs", "iv", "sheet")]
    const states: Record<string, NodeExecutionState> = {
      rs: { status: "completed", output: { imageUrl: "https://sheet.png", panelUrls: ["https://a.png", "https://b.png"] } },
    }

    const result = resolveNodeInputs(target, edges, states, [sheet, target])
    expect(result.imageUrl).toBe("https://sheet.png")
    expect(result.referenceImageUrls ?? []).not.toContain("https://a.png")
  })

  it("getNodeOutput resolves the panels handle to the first panel URL", () => {
    const sheet = node("rs", "reference-sheet")
    const states: Record<string, NodeExecutionState> = {
      rs: { status: "completed", output: { imageUrl: "https://sheet.png", panelUrls: ["https://a.png", "https://b.png"] } },
    }
    expect(getNodeOutput(sheet, "panels", states)).toBe("https://a.png")
    expect(getNodeOutput(sheet, "sheet", states)).toBe("https://sheet.png")
  })

  it("appends panels to any pre-existing references on the consumer (multi-ref)", () => {
    const upload = node("up", "upload-image", { url: "https://up.png" })
    const sheet = node("rs", "reference-sheet")
    const target = node("gi", "generate-image")
    const edges = [edge("up", "gi", null, "references"), edge("rs", "gi", "panels", "references")]
    const states: Record<string, NodeExecutionState> = {
      rs: { status: "completed", output: { panelUrls: ["https://a.png"] } },
    }

    const result = resolveNodeInputs(target, edges, states, [upload, sheet, target])
    expect(result.referenceImageUrls).toContain("https://up.png")
    expect(result.referenceImageUrls).toContain("https://a.png")
  })
})

describe("a saved sheet the run does not make (outside the run, or frozen)", () => {
  const saved = node("rs", "reference-sheet", {
    generatedResults: [{ url: "https://older.png" }, { url: "https://sheet.png" }],
    activeResultIndex: 1,
    panelUrls: ["https://a.png", "https://b.png"],
  })
  /** What a node of `type` reads from the sheet, seeded as the orchestrator seeds a node it does not run. */
  const inputsOf = (type: string, sourceHandle: string | null, targetHandle: string | null, sheet: SimpleNode = saved) => {
    const target = node("t", type)
    return resolveNodeInputs(target, [edge("rs", "t", sourceHandle, targetHandle)], { rs: seededFromSavedData(extractSavedNodeOutput(sheet)) }, [sheet, target])
  }

  it("hands on the sheet it shows", () => {
    // On a video's Start Frame it is the start frame, as a picture of any other node is.
    expect(inputsOf("generate-video", "sheet", "startFrame").startFrameUrl).toBe("https://sheet.png")
    expect(inputsOf("image-to-video", "sheet", null).imageUrl).toBe("https://sheet.png")
    expect(inputsOf("generate-image", "sheet", "references").referenceImageUrls).toEqual(["https://sheet.png"])
    expect(inputsOf("remove-background", null, "in").imageUrl).toBe("https://sheet.png")
  })

  it("hands on its whole panel set", () => {
    for (const type of ["generate-video", "generate-image"]) {
      expect(inputsOf(type, "panels", "references").referenceImageUrls, type).toEqual(["https://a.png", "https://b.png"])
    }
  })

  it("hands a motion sheet on as the clip it is", () => {
    const clip = "https://cdn.example.com/sheet-motion.mp4"
    const motion = node("rs", "reference-sheet", { flavour: { outputFormat: "motion" }, generatedResults: [{ url: clip }], panelUrls: ["https://cdn.example.com/walk.mp4"] })
    // As its worker's own output does (workers/handlers/reference-sheet.ts).
    expect(extractSavedNodeOutput(motion)).toEqual({ videoUrl: clip, imageUrl: clip, panelUrls: ["https://cdn.example.com/walk.mp4"] })
    expect(extractSavedNodeOutput(saved)).not.toHaveProperty("videoUrl")

    const referencesOf = (sheet: SimpleNode) => {
      const scene = node("t", "generate-3d-scene", { scenePrompt: "Match the sheet" })
      const nodes = [sheet, scene]
      const edges = [edge("rs", "t", "sheet", "references")]
      const nodeStates = { rs: seededFromSavedData(extractSavedNodeOutput(sheet)) }
      const { payload } = buildPayload(scene, "job", resolveNodeInputs(scene, edges, nodeStates, nodes), undefined, { nodes, edges, nodeStates })
      return (payload as { references: unknown }).references
    }
    expect(referencesOf(motion)).toEqual([{ id: "rs", url: clip, kind: "video", role: "motion" }])
    expect(referencesOf(saved)).toEqual([{ id: "rs", url: "https://sheet.png", kind: "image", role: "appearance" }])
  })

  it("hands on nothing before it was ever made", () => {
    const empty = node("rs", "reference-sheet", { generatedResults: [], panelUrls: [] })
    expect(extractSavedNodeOutput(empty)).toBeUndefined()
    for (const pip of ["sheet", "panels"]) {
      const { imageUrl, referenceImageUrls } = inputsOf("generate-video", pip, "startFrame", empty)
      expect({ imageUrl, referenceImageUrls }).toEqual({ imageUrl: undefined, referenceImageUrls: undefined })
    }
  })
})
