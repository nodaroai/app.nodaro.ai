// @test-watches packages/shared/src/__tests__/fixtures/video-frame-quote-parity.json
/**
 * Hailuo 02 Standard at 512P: the editor quotes the clip the run renders. A
 * frame input that is wired but hands no picture on (an empty Upload Image, an
 * image nobody made) is no frame: the run goes from text, at 768P. An image
 * the same run makes first is one; for the node's own Run, which makes none,
 * only a picture there already is. The server half is
 * backend/src/ee/billing/__tests__/video-frame-quote-parity.test.ts, over the
 * same fixture.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, describe, expect, it } from "vitest"
import { getModelIdentifier } from "../helpers"
import { isExecutableNode } from "@/components/editor/workflow-editor/types"
import { resolveNodeInputs } from "@/components/editor/workflow-editor/node-input-resolver"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

interface ParityCase {
  readonly name: string
  readonly nodes: ReadonlyArray<{ id: string; type: string; parentId?: string; data: Record<string, unknown> }>
  readonly edges: ReadonlyArray<{ source: string; target: string; sourceHandle: string; targetHandle: string }>
  readonly run?: readonly string[]
  readonly frame: boolean
  readonly rows?: number
}

const F = JSON.parse(
  readFileSync(join(__dirname, "../../../../../../packages/shared/src/__tests__/fixtures/video-frame-quote-parity.json"), "utf8"),
) as { cases: ParityCase[] }

function graphOf(c: ParityCase, duration: number) {
  const nodes = [...c.nodes, { id: "v", type: "generate-video", data: { provider: "hailuo-standard", resolution: "512P", duration, prompt: "waves" } }]
    .map((n) => ({ ...n, position: { x: 0, y: 0 }, data: { label: n.id, ...n.data } })) as unknown as WorkflowNode[]
  const edges = c.edges.map((e, i) => ({ ...e, id: `e${i}` })) as unknown as WorkflowEdge[]
  const run = new Set(c.run ?? nodes.filter(isExecutableNode).map((n) => n.id))
  return { video: nodes[nodes.length - 1]!, nodes, edges, run }
}

beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

describe("Hailuo 02 Standard at 512P: the editor quotes the clip the run renders", () => {
  it.each(F.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    for (const duration of [6, 10]) {
      const { video, nodes, edges, run } = graphOf(c, duration)
      useWorkflowStore.setState({ nodes, edges })
      expect(getModelIdentifier(video, edges, nodes, run), `${duration} s`).toBe(c.frame ? `hailuo-standard:${duration}s:512p` : `hailuo-standard:${duration}s`)
    }
  })

  // Where nothing before the video runs, the engine's own inputs say it too: every run of it finds a frame, or not.
  const held = F.cases.filter((c) => {
    const { nodes, run } = graphOf(c, 6)
    return !nodes.some((n) => n.id !== "v" && run.has(n.id) && (n.data as Record<string, unknown>).skipped !== true)
  })
  it.each(held.map((c) => [c.name, c] as const))("the run finds it so: %s", (_name, c) => {
    const { video, nodes, edges } = graphOf(c, 6)
    useWorkflowStore.setState({ nodes, edges })
    const rows = c.rows ? Array.from({ length: c.rows }, (_, i) => i) : [undefined]
    const framed = rows.map((row) => {
      const inputs = resolveNodeInputs(video, nodes, edges, row)
      return Boolean(inputs.startFrameUrl || inputs.imageUrl || inputs.endFrameUrl)
    })
    expect(framed.every(Boolean)).toBe(c.frame)
  })

  it("the node's own Run makes no image first: one not made yet is quoted at 768P, whatever a whole run is quoted", () => {
    const unmade = F.cases.find((c) => c.name === "an image this run makes first")!
    const { video, nodes, edges, run } = graphOf(unmade, 6)
    expect(getModelIdentifier(video, edges, nodes, run)).toBe("hailuo-standard:6s:512p")
    expect(getModelIdentifier(video, edges, nodes)).toBe("hailuo-standard:6s")
  })
})
