// @test-units-by-name prices the node types it names (split-into-layers, generate-video)
/**
 * The editor's figure for a video behind a list made of lists, the twin of the
 * server's (`backend/src/ee/billing/__tests__/video-runs-count-bound.test.ts`):
 * the runs are counted, never written out, so a run of 192 million clips is
 * priced at once, and exactly, on every edit of the canvas.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { VIDEO_ID } from "../../../../../../packages/render-rules/fixtures/video-start-graphs"
import { layersIntoVideo, WAYS_TO_A_VIDEO, type WayToAVideo } from "../../../../../../packages/render-rules/fixtures/video-start-layers"

import { estimateRunCreditLines, estimateWholeRun, wholeRunExecutable } from "../estimate-run-credits"
import { videoRuns } from "../video-run-start"

const AT_ONCE_MS = 5_000
const CLIP = 44

function timed<T>(answer: () => T): T {
  const started = performance.now()
  const value = answer()
  expect(performance.now() - started).toBeLessThan(AT_ONCE_MS)
  return value
}

beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

describe.each(Object.keys(WAYS_TO_A_VIDEO) as WayToAVideo[])("the layers of chained splits, %s, into a video", (way) => {
  it.each([1, 2, 4, 5])("%i splits: the run's figure counts its clips, at once", (splits) => {
    const graph = layersIntoVideo(way, splits, 99)
    const nodes = graph.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })) as unknown as WorkflowNode[]
    const edges = graph.wires as unknown as WorkflowEdge[]
    useWorkflowStore.setState({ nodes, edges })

    const executable = wholeRunExecutable(nodes)
    expect(timed(() => videoRuns(VIDEO_ID, nodes, edges, new Set(executable.map((node) => node.id))))).toEqual({ start: "frame", count: graph.clips, open: false })

    const lines = timed(() => estimateRunCreditLines(executable, nodes, edges, () => CLIP))
    expect(lines.find((line) => line.nodeId === VIDEO_ID)).toMatchObject({ quantity: { fanOut: graph.clips }, credits: graph.clips * CLIP })
    // The figure on the toolbar's Run, and an app's while its inputs are filled in: the whole run, with the ids to fetch prices for.
    expect(timed(() => estimateWholeRun(nodes, edges, () => CLIP)).total).toBe(lines.reduce((sum, line) => sum + line.credits, 0))
  })
})
