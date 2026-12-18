/**
 * A quote read off the graph can depend on the deployment's availability
 * answer, which is not part of the graph: a step after a UGC Clip is quoted at
 * the ceiling the answer serves (`servedUgcClipCeilingSec`, decided
 * 2026-12-09). When the answer lands, the workflow store re-issues the graph
 * (the same nodes and edges in new arrays), so a pill shows the served figure
 * at once — with no graph change and no subscription of the pill's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useMemo } from "react"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC, MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC, longestCatalogVideoSec } from "@nodaro/render-rules"
import { useWorkflowStore } from "../use-workflow-store"
import { useVideoSfxClipSec } from "../use-video-sfx-clip-sec"
import { flushPendingUndoSnapshot, useUndoRedoSubscription } from "../use-undo-redo"
import { useUndoRedoStore } from "../use-undo-redo-store"
import { __resetSurfaceAvailabilityForTests, loadSurfaceAvailability } from "@/lib/surface-availability"
import { videoDepthQuotedSec, videoSfxQuotedSec } from "@/lib/video-utility-estimate"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const longestOf = (id: string) => Math.max(0, ...(MODEL_CATALOG[id]?.durations ?? []))
/** The deployment's ceiling the server serves here: 30 s, the longest clip of a catalog video model, beside the catalog's 60 s (PixVerse V7's). */
const SHORT = 30
/** How far past the ceiling Video Depth reads a UGC clip: its slack, or the quarter second a UGC clip declares. */
const DEPTH_SLACK = Math.max(MEASURED_INPUT_PLANNED_CLIP_SLACK_SEC["video-depth"], LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC)

const node = (id: string, type: string) => ({ id, type, position: { x: 0, y: 0 }, data: {} }) as unknown as WorkflowNode
const wire = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, targetHandle: "video" }) as unknown as WorkflowEdge

const initialState = useWorkflowStore.getState()
const st = () => useWorkflowStore.getState()

/** The server's answer, landing as it does in the editor. */
async function answerLands(ugcClipCeilingSec?: number): Promise<void> {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ nodes: { denied: [] }, models: { denied: [], ugcClipCeilingSec } }) })))
  await act(async () => {
    await loadSurfaceAvailability(async () => ({ Authorization: "Bearer t" }), "viewer-1")
  })
}

beforeEach(() => {
  __resetSurfaceAvailabilityForTests(null)
  useWorkflowStore.setState(initialState, true)
})

afterEach(() => {
  __resetSurfaceAvailabilityForTests(null)
  useWorkflowStore.setState(initialState, true)
  vi.unstubAllGlobals()
})

describe("a quote after a UGC Clip follows the availability answer, with no graph change", () => {
  it("the case: a 30 s model's ceiling served, a 60 s model in the catalog", () => {
    expect(Object.keys(MODEL_CATALOG).some((id) => MODEL_CATALOG[id]!.kind === "video" && longestOf(id) === SHORT)).toBe(true)
    expect(longestCatalogVideoSec()).toBe(60)
    expect(DEPTH_SLACK).toBe(LONG_OVERSHOOT_PLANNED_CLIP_SLACK_SEC)
  })

  it("a Depth pill (its selector over the graph) moves from the fallback to the served ceiling", async () => {
    useWorkflowStore.setState({ nodes: [node("k", "ugc-clip"), node("c", "video-depth")], edges: [wire("k", "c")] })
    const { result } = renderHook(() =>
      useWorkflowStore((s) => {
        const self = s.nodes.find((n) => n.id === "c")
        return self ? videoDepthQuotedSec(self, s.nodes, s.edges) : null
      }),
    )
    expect(result.current).toBeCloseTo(60 + DEPTH_SLACK, 9)
    await answerLands(SHORT)
    expect(result.current).toBeCloseTo(30 + DEPTH_SLACK, 9)
  })

  it("a Video SFX pill's hook moves too, with no subscription of its own", async () => {
    useWorkflowStore.setState({ nodes: [node("k", "ugc-clip"), node("s", "video-sfx")], edges: [wire("k", "s")] })
    const { result } = renderHook(() => useVideoSfxClipSec("s"))
    const before = result.current
    await answerLands(SHORT)
    expect(result.current).toBe(videoSfxQuotedSec({ id: "s" }, st().nodes, st().edges))
    expect(result.current).not.toBe(before)
  })

  it("a figure memoised on the graph (a config panel's) is computed again", async () => {
    useWorkflowStore.setState({ nodes: [node("k", "ugc-clip"), node("c", "video-depth")], edges: [wire("k", "c")] })
    const { result } = renderHook(() => {
      const nodes = useWorkflowStore((s) => s.nodes)
      const edges = useWorkflowStore((s) => s.edges)
      return useMemo(() => {
        const self = nodes.find((n) => n.id === "c")
        return self ? videoDepthQuotedSec(self, nodes, edges) : null
      }, [nodes, edges])
    })
    expect(result.current).toBeCloseTo(60 + DEPTH_SLACK, 9)
    await answerLands(SHORT)
    expect(result.current).toBeCloseTo(30 + DEPTH_SLACK, 9)
  })
})

describe("the re-issue is not an edit", () => {
  it("the same nodes and edges, in new arrays; not dirtied", async () => {
    const nodes = [node("k", "ugc-clip"), node("c", "video-depth")]
    const edges = [wire("k", "c")]
    useWorkflowStore.setState({ nodes, edges, isDirty: false })
    const epoch = st().dirtyEpoch
    await answerLands(SHORT)
    expect(st().nodes).not.toBe(nodes)
    expect(st().edges).not.toBe(edges)
    expect(st().nodes).toEqual(nodes)
    st().nodes.forEach((n, i) => expect(n).toBe(nodes[i]))
    st().edges.forEach((e, i) => expect(e).toBe(edges[i]))
    expect(st().isDirty).toBe(false)
    expect(st().dirtyEpoch).toBe(epoch)
  })

  it("no undo step, with the undo history listening (an edit, the control, adds one)", async () => {
    useWorkflowStore.setState({ nodes: [node("k", "ugc-clip"), node("c", "video-depth")], edges: [wire("k", "c")] })
    useUndoRedoStore.getState().clear()
    const undo = renderHook(() => useUndoRedoSubscription())
    try {
      await answerLands(SHORT)
      flushPendingUndoSnapshot()
      expect(useUndoRedoStore.getState().past).toHaveLength(0)
      // The same subscriber captures an edit: the assertion above is not vacuous.
      act(() => st().updateNodeData("c", { label: "Depth" }))
      flushPendingUndoSnapshot()
      expect(useUndoRedoStore.getState().past).toHaveLength(1)
    } finally {
      undo.unmount()
      useUndoRedoStore.getState().clear()
    }
  })

  it("an empty canvas is left alone", async () => {
    const { nodes, edges } = st()
    await answerLands(SHORT)
    expect(st().nodes).toBe(nodes)
    expect(st().edges).toBe(edges)
  })
})
