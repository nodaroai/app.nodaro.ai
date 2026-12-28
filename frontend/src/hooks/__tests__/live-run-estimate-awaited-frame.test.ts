/**
 * An app whose start frame is a photo its user adds: the page keeps Run
 * disabled until the photo is there, so the price beside it is that run's
 * (Hailuo 02 Standard at 512P), not the dearer run from text (768P) the graph
 * alone would tell. An empty upload the user is never asked for stays empty,
 * and its run goes from text.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/use-model-credit-cost", () => ({
  isModelRefused: () => false,
  isModelEstimate: () => false,
  refusedModelMessage: () => undefined,
  getCachedModelCredits: () => undefined,
  prefetchModelCreditCosts: vi.fn(async () => {}),
  isModelUnpriced: () => false,
  useModelCreditCost: vi.fn(),
  useModelCredits: () => 0,
  fetchModelCredits: vi.fn(),
}))

import { videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { componentRunGraphOf, computeLiveRunEstimate, runGraphOf } from "../use-live-run-estimate"
import type { ComponentNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"

const AT_512P = "hailuo-standard:6s:512p"
const FROM_TEXT = "hailuo-standard:6s"

const appOf = (photo: Record<string, unknown>) => ({
  nodes: [
    { id: "u", type: "upload-image", position: { x: 0, y: 0 }, data: { label: "Photo", ...photo } },
    { id: "v", type: "generate-video", position: { x: 0, y: 0 }, data: { label: "Video", provider: "hailuo-standard", resolution: "512P", duration: 6, prompt: "waves" } },
  ] as unknown as WorkflowNode[],
  edges: [{ id: "e", source: "u", target: "v", sourceHandle: "image", targetHandle: "startFrame" }] as unknown as WorkflowEdge[],
})
/** The price rows the page asks for. */
const rowsOf = (app: ReturnType<typeof appOf>, inputValues?: Record<string, Record<string, unknown>>) =>
  computeLiveRunEstimate({ ...app, inputValues }, () => undefined).uncachedModelIds

describe("an app's live price, before its user adds the start frame", () => {
  it("is the price of the run that starts once it is added, and does not move when it is", () => {
    const app = appOf({ url: "", presentationInput: true })
    expect(rowsOf(app, {})).toEqual([AT_512P])
    expect(rowsOf(app, { u: { url: "https://cdn.example/mine.png" } })).toEqual([AT_512P])
    expect(app.nodes[0]!.data).toEqual({ label: "Photo", url: "", presentationInput: true })
  })

  it("the creator's sample taken out leaves the page waiting for another", () => {
    expect(rowsOf(appOf({ url: "https://cdn.example/sample.png", presentationInput: true }), { u: { url: "" } })).toEqual([AT_512P])
  })

  it("an empty upload the user is not asked for is priced as the run from text it is", () => {
    expect(rowsOf(appOf({ url: "" }), {})).toEqual([FROM_TEXT])
  })

  it("the page's cards read the same run: 512P is offered while the photo is awaited, and not on a run from text", () => {
    const startOf = (photo: Record<string, unknown>, inputValues?: Record<string, Record<string, unknown>>) => {
      const { nodes, edges, rerunIds } = runGraphOf({ ...appOf(photo), inputValues })
      return videoRunStart("v", nodes, edges, rerunIds)
    }
    expect(startOf({ url: "", presentationInput: true }, {})).toBe("frame")
    expect(startOf({ url: "", presentationInput: true }, { u: { url: "https://cdn.example/mine.png" } })).toBe("frame")
    expect(startOf({ url: "" }, {})).toBe("text")
  })

  it("a start frame the app makes itself is there when the video runs: the cards read a run from a picture, priced as one", () => {
    const { nodes, edges } = appOf({})
    const app = { nodes: [{ ...nodes[0]!, type: "generate-image", data: { label: "Photo", prompt: "a beach", provider: "nano-banana-2" } } as WorkflowNode, nodes[1]!], edges }
    const run = runGraphOf({ ...app, inputValues: {} })
    expect(run.rerunIds).toEqual(new Set(["u", "v"]))
    expect(videoRunStart("v", run.nodes, run.edges, run.rerunIds)).toBe("frame")
    expect(rowsOf(app, {})).toContain(AT_512P)
    expect(rowsOf(app, {})).not.toContain(FROM_TEXT)
  })

  it("a List keeps the picture a wire brought it before, while the wire brings none: only the editor clears it as it starts a run", () => {
    const { nodes, edges } = appOf({ url: "" })
    const scenes = {
      id: "l", type: "list", position: { x: 0, y: 0 },
      data: { label: "Scenes", columns: [{ id: "c1", handleId: "c1", name: "Picture", type: "image-url", connectedSourceId: "u" }], rows: [["https://cdn.example/before.png"]] },
    } as unknown as WorkflowNode
    const app = {
      nodes: [...nodes, scenes],
      edges: [{ ...edges[0]!, target: "l", targetHandle: "c1_in" }, { ...edges[0]!, id: "f", source: "l", sourceHandle: "c1" }] as WorkflowEdge[],
    }
    expect(rowsOf(app, {})).toEqual([AT_512P])
    expect(rowsOf(app)).toEqual([FROM_TEXT])
    // A component's run is an app's: made by the server, from its published version.
    const component = { id: "c", data: { label: "Component" } as unknown as ComponentNodeData }
    const run = componentRunGraphOf(app, component, [])
    expect(videoRunStart("v", run.nodes, run.edges, run.rerunIds)).toBe("frame")
  })

  it("in the editor, where Run waits for no input, it is priced as the editor prices it", () => {
    expect(rowsOf(appOf({ url: "", presentationInput: true }))).toEqual([FROM_TEXT])
  })
})
