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

import { computeLiveRunEstimate } from "../use-live-run-estimate"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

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

  it("in the editor, where Run waits for no input, it is priced as the editor prices it", () => {
    expect(rowsOf(appOf({ url: "", presentationInput: true }))).toEqual([FROM_TEXT])
  })
})
