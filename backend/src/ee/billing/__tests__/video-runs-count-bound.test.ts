// @test-units-by-name prices the node types it names (list, split-into-layers, collect, teleport-send, teleport-receive, generate-video)
/**
 * A video runs once per item of the lists before it, and a list made of lists
 * is long: a List of two pictures through four chained Split into Layers at Max
 * layers 99 hands it 2 × 99⁴ = 192,119,202 pictures. The run estimate, the
 * price of a run of the video alone and every listing count them: none writes a
 * list of that length, so each answers at once, and with the exact count. One
 * more split (19 billion) is past what a list can hold at all.
 *
 * The editor's figure for the same graphs is held in its own test
 * (`workflow-editor/__tests__/video-runs-count-bound.test.ts`), and the count
 * itself, wherever the runs can be written out, in `video-run-start.test.ts`.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { exposedListNodeIds, exposedMediaNodeIds } from "../../../lib/exposed-text-caps.js"
import { serverRunsOf, serverVideoRunsOf } from "../../../services/workflow-engine/video-run-start.js"
import { VIDEO_ID } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { layersIntoVideo, WAYS_TO_A_VIDEO, type WayToAVideo } from "../../../../../packages/render-rules/fixtures/video-start-layers.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

/** Bounded in time: the lists used to be written out, which took seconds and gigabytes at four splits and failed at five. */
const AT_ONCE_MS = 5_000

async function timed<T>(answer: () => T | Promise<T>): Promise<T> {
  const started = performance.now()
  const value = await answer()
  expect(performance.now() - started).toBeLessThan(AT_ONCE_MS)
  return value
}

const graphOf = (way: WayToAVideo, splits: number) => {
  const { nodes, wires, clips } = layersIntoVideo(way, splits, 99)
  return { nodes: [...nodes], edges: [...wires], clips }
}
/** What the video adds to a price of the graph. */
const ofTheVideo = (price: (nodes: readonly EstimateNode[]) => number, nodes: readonly EstimateNode[]): number =>
  price(nodes) - price(nodes.filter((n) => n.id !== VIDEO_ID))

describe.each(Object.keys(WAYS_TO_A_VIDEO) as WayToAVideo[])("the layers of chained splits, %s, into a video", (way) => {
  it.each([1, 2, 4, 5])("%i splits: every price counts its clips, at once", async (splits) => {
    const { nodes, edges, clips } = graphOf(way, splits)
    const ids = new Set(nodes.map((n) => n.id))

    const runs = await timed(() => serverVideoRunsOf(nodes, edges, ids)(VIDEO_ID))
    expect(runs).toEqual({ start: "frame", count: clips, open: false })

    const oneClip = CreditsService.estimateWorkflowBaseCredits(nodes.filter((n) => n.id === VIDEO_ID), [], { runNodeIds: new Set([VIDEO_ID]) })
    const run = await timed(() => ofTheVideo((all) => CreditsService.estimateWorkflowBaseCredits(all, edges, { runNodeIds: ids }), nodes))
    expect(run).toBe(clips * oneClip)
    for (const publishType of ["template", "app", "component"] as const) {
      expect(await timed(() => ofTheVideo((all) => CreditsService.estimateWorkflowBaseListing(all, edges, publishType).preview, nodes)), publishType).toBe(clips * oneClip)
    }
  })

  it("five splits, on a model that charges frames with reference images apart: what its runs send is known at once", async () => {
    const { nodes, edges, clips } = graphOf(way, 5)
    const video = nodes.map((n) => (n.id === VIDEO_ID ? { ...n, data: { ...n.data, provider: "kling-3-omni" } } : n))
    const ids = new Set(video.map((n) => n.id))
    expect(await timed(() => serverRunsOf(video, edges, ids).picturesSent(VIDEO_ID))).toEqual([{ frames: 1, referenceImages: 0 }])
    const run = await timed(() => ofTheVideo((all) => CreditsService.estimateWorkflowBaseCredits(all, edges, { runNodeIds: ids }), video))
    expect(run).toBe(clips * STATIC_CREDIT_COSTS["kling-3-omni:5s:720p:audio"]!)
  })

  it.each(["app", "component"] as const)("an %s that asks its user for the pictures, and for a List of prompts beside them, is listed at once", async (publishType) => {
    const { nodes, edges } = graphOf(way, 5)
    const prompts: EstimateNode = { id: "prompts", type: "list", data: { columns: [{ id: "t", handleId: "t", name: "Prompt" }], rows: [["a fox"], ["a hare"]] } }
    const upload: EstimateNode = { id: "end", type: "upload-image", data: { url: "https://cdn.example.com/end.png" } }
    const all = [...nodes.filter((n) => n.id !== "prompts"), prompts, upload]
    const wires: EstimateEdge[] = [
      ...edges.filter((e) => e.source !== "prompts"),
      { source: "prompts", sourceHandle: "t", target: VIDEO_ID, targetHandle: "prompt" },
      { source: "end", sourceHandle: "image", target: VIDEO_ID, targetHandle: "endFrame" },
    ]
    const settings = { presentationSettings: { inputItems: ["pictures", "prompts", "end"].map((nodeId) => ({ type: "node", nodeId })) } }
    const { floor, ceiling } = await timed(() => estimateWorkflowListingRange(all, wires, {
      publishType,
      replaceableMediaNodeIds: exposedMediaNodeIds(settings, all),
      exposedListNodeIds: exposedListNodeIds(settings, all),
      ...(publishType === "component" ? { pictureInputNodeIds: new Set(["end"]) } : {}),
      snapshotSettings: settings,
    }))
    expect(Number.isFinite(floor.preview)).toBe(true)
    expect(ceiling.preview).toBeGreaterThanOrEqual(floor.preview)
  })
})
