/**
 * An app whose video starts from a photo its user adds: the page keeps Run off
 * until the photo is there, so the price beside it is that run's (Seedance v1
 * renders 480p from a picture when no size is named), not the dearer run from
 * text (720p) the empty upload alone would tell. An empty upload the user is
 * never asked for stays empty, and its run goes from text.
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

import { computeLiveRunEstimate } from "../use-live-run-estimate"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const FROM_PHOTO = "bytedance-pro:5s:480p"
const FROM_TEXT = "bytedance-pro:5s:720p"
const MINE = "https://cdn.example.com/mine.png"

const appOf = (type: string, data: Record<string, unknown>, sourceHandle: string) => ({
  nodes: [
    { id: "u", type, position: { x: 0, y: 0 }, data: { label: "Photo", ...data } },
    { id: "v", type: "generate-video", position: { x: 0, y: 0 }, data: { label: "Video", provider: "bytedance-pro", prompt: "waves" } },
  ] as unknown as WorkflowNode[],
  edges: [{ id: "e", source: "u", target: "v", sourceHandle, targetHandle: "startFrame" }] as unknown as WorkflowEdge[],
})
const photo = (data: Record<string, unknown>) => appOf("upload-image", data, "image")
/** The price rows the page asks for. */
const rowsOf = (app: ReturnType<typeof appOf>, inputValues?: Record<string, Record<string, unknown>>) =>
  computeLiveRunEstimate({ ...app, inputValues }, () => undefined).uncachedModelIds

describe("an app's live price, before its user adds the photo its video starts from", () => {
  it("is the price of the run that starts once the photo is added, and does not move when it is", () => {
    const app = photo({ url: "", presentationInput: true })
    expect(rowsOf(app, {})).toEqual([FROM_PHOTO])
    expect(rowsOf(app, { u: { url: MINE } })).toEqual([FROM_PHOTO])
    expect(app.nodes[0]!.data).toEqual({ label: "Photo", url: "", presentationInput: true })
  })

  it("the creator's sample taken out leaves the page waiting for another photo", () => {
    expect(rowsOf(photo({ url: "https://cdn.example.com/sample.png", presentationInput: true }), { u: { url: "" } })).toEqual([FROM_PHOTO])
  })

  it("a list of photos still to fill is priced the same way", () => {
    const list = appOf("list", { presentationInput: true, columns: [{ id: "c1", handleId: "c1", name: "Photo", type: "image-url" }], rows: [] }, "c1")
    expect(rowsOf(list, {})).toEqual([FROM_PHOTO])
  })

  it("an empty upload the user is not asked for is priced as the run from text it is", () => {
    expect(rowsOf(photo({ url: "" }), {})).toEqual([FROM_TEXT])
  })

  it("in the editor, where Run waits for no input, it is priced as the editor's run is", () => {
    expect(rowsOf(photo({ url: "", presentationInput: true }))).toEqual([FROM_TEXT])
  })
})
