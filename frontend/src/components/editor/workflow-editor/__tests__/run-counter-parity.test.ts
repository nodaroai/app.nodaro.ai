// @test-units-by-name EXECUTABLE_TYPES is asked only of the node types the random graphs name
/**
 * How often a node's own Run executes it, as every price in the editor counts
 * it, held to the browser's own plan of that Run (`getListFanOutForNode` and
 * `planFanOut`, what `runSingleNode` starts): over random graphs of the nodes
 * that make, hold or hand on a list, and over the canvases a price used to
 * count wrong. The server's half is run-counter.test.ts, over the same graphs.
 */
import { describe, expect, it } from "vitest"
import { providersOfRun } from "@nodaro/render-rules"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import serverAnswers from "../../../../../../backend/src/services/workflow-engine/__tests__/fixtures/run-count-server-answers.json"
import { ANSWERED, answerOfRun, randomRunGraph, someOf } from "../../../../../../packages/render-rules/fixtures/run-count-graphs"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { runCounter } from "@/lib/run-counts"
import { carriedEdges } from "../carried-edges"
import { getListFanOutForNode } from "../node-input-resolver"
import { nodeRunCount } from "../node-run-count"
import { withSavedCells } from "../priced-run"
import { EXECUTABLE_TYPES, getFanOutMultiplier, NO_RERUNS } from "../types"

const GRAPHS = 3_000

/** The runs one press of Run makes of a node. */
function madeByRun(node: WorkflowNode, nodes: WorkflowNode[], drawn: WorkflowEdge[]): number {
  const edges = carriedEdges(nodes, drawn)
  const data = withWiredSettings(node, nodes, edges).data as Record<string, unknown>
  return planFanOut(getListFanOutForNode(node, nodes, edges), node.type ?? "", data)?.items.length ?? 1
}

/** The runs a price counts: once for each model the node runs on. */
function counted(node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): number {
  const runs = nodeRunCount(node, nodes, edges)
  return runs * (providersOfRun(node, nodes, carriedEdges(nodes, edges), runs)?.length ?? 1)
}

/**
 * A step that cuts the clips of an Edit Plan which has none yet. Pressed now, its
 * Run fails for want of a plan and is charged nothing, so it is priced as it
 * will run: at the clips the plan is set to make.
 */
const awaitsAPlan = (node: WorkflowNode, nodes: WorkflowNode[], edges: WorkflowEdge[]): boolean =>
  carriedEdges(nodes, edges).some((wire) => {
    const plan = wire.target === node.id && wire.targetHandle === "edl" ? nodes.find(({ id }) => id === wire.source) : undefined
    return plan?.type === "edit-plan" && (plan.data as Record<string, unknown>).generatedJson === undefined
  })

const n = (id: string, type: string, data: Record<string, unknown> = {}, parentId?: string): WorkflowNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data }, ...(parentId && { parentId }) }) as WorkflowNode
const e = (source: string, sourceHandle: string | null, target: string, targetHandle: string, data?: Record<string, unknown>): WorkflowEdge =>
  ({ id: `${source}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle, ...(data && { data }) }) as WorkflowEdge
const list = (id: string, ...rows: string[][]): WorkflowNode =>
  n(id, "list", { columns: (rows[0] ?? [""]).map((_, i) => ({ id: `c${i + 1}`, handleId: `c${i + 1}`, name: `Column ${i + 1}`, type: "text" })), rows })
const pictures = (count: number) => Array.from({ length: count }, (_, i) => ({ url: `https://m.test/${i}.png` }))
const EACH = { outputMode: "each" }
const image = n("image", "generate-image")

describe("a node's own Run is priced for the runs the browser makes of it", () => {
  it(`over ${GRAPHS} random graphs`, () => {
    const apart: string[] = []
    let several = 0
    for (let seed = 1; seed <= GRAPHS; seed++) {
      const graph = randomRunGraph(seed)
      const nodes = graph.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })) as unknown as WorkflowNode[]
      const edges = graph.wires as unknown as WorkflowEdge[]
      // The browser reads the members of a Group and of a Collect off the canvas itself.
      useWorkflowStore.setState({ nodes, edges })
      for (const node of nodes.filter(({ type }) => EXECUTABLE_TYPES.has(type ?? ""))) {
        const [price, made] = [counted(node, nodes, edges), madeByRun(node, nodes, edges)]
        if (made > 1) several++
        if (price !== made && !awaitsAPlan(node, nodes, edges)) apart.push(`seed ${seed}, ${node.id} (${node.type}): ${price} counted, ${made} made`)
      }
    }
    expect(apart.slice(0, 20).join("\n")).toBe("")
    expect(several).toBeGreaterThan(GRAPHS / 4)
  })

  it.each<[string, WorkflowNode[], WorkflowEdge[], number]>([
    ["the longer of two lists, wired second", [list("a", ["x"], ["y"]), list("b", ["1"], ["2"], ["3"], ["4"]), image], [e("a", "c1", "image", "prompt"), e("b", "c1", "image", "style")], 4],
    ["a list of one before a longer one", [list("a", ["x"]), list("b", ["1"], ["2"], ["3"]), image], [e("a", "c1", "image", "prompt"), e("b", "c1", "image", "style")], 3],
    ["a list with a blank row", [list("a", ["x"], [""], ["y"], ["z"]), image], [e("a", "c1", "image", "prompt")], 3],
    ["a later column that holds two of three", [list("a", ["x", "1"], ["y", ""], ["z", "3"]), image], [e("a", "c2", "image", "prompt")], 2],
    ["the results a step holds, on Each", [n("before", "generate-image", { generatedResults: pictures(3) }), n("image", "image-to-video")], [e("before", null, "image", "image", EACH)], 3],
    ["the same through a Teleport pair", [n("before", "generate-image", { generatedResults: pictures(3) }), n("send", "teleport-send", { channel: "a" }), n("receive", "teleport-receive", { channel: "a" }), n("image", "image-to-video")], [e("before", null, "send", "in"), e("send", "out", "receive", "in"), e("receive", "out", "image", "image", EACH)], 3],
    ["Camera Switch's transcript on Each: never a list", [n("cut", "camera-switch", { __listResults: ["a", "b", "c"], generatedResults: [{ url: "a" }, { url: "b" }] }), n("image", "llm-chat")], [e("cut", "transcript", "image", "prompt", EACH)], 1],
  ])("%s", (_, nodes, edges, runs) => {
    const node = nodes.at(-1)!
    expect(madeByRun(node, nodes, edges)).toBe(runs)
    expect(nodeRunCount(node, nodes, edges)).toBe(runs)
    expect(getFanOutMultiplier(node, nodes, carriedEdges(nodes, edges), NO_RERUNS)).toBe(runs)
  })
})

describe("a run the server makes is priced for the runs the server counts", () => {
  it(`over ${ANSWERED} random graphs, each run whole and in part (run-counter.test.ts)`, () => {
    const apart: string[] = []
    for (let seed = 1; seed <= ANSWERED; seed++) {
      const graph = randomRunGraph(seed)
      const nodes = graph.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })) as unknown as WorkflowNode[]
      const edges = graph.wires as unknown as WorkflowEdge[]
      useWorkflowStore.setState({ nodes, edges })
      const ids = nodes.map(({ id }) => id)
      const answer = [ids, someOf(graph, seed)].map((run) => answerOfRun(runCounter(withSavedCells(nodes), edges, new Set(run)), ids)).join(" | ")
      if (answer !== serverAnswers[seed - 1]) apart.push(`seed ${seed}: ${answer} here, ${serverAnswers[seed - 1]} on the server`)
    }
    expect(apart.slice(0, 20).join("\n")).toBe("")
  })
})

describe("the figures of one canvas", () => {
  it("a workflow's run counts through the steps after a list, and a Bundle's items", () => {
    const nodes = [list("a", ["1"], ["2"], ["3"], ["4"]), image, n("video", "image-to-video"), n("join", "combine-videos")]
    const edges = [e("a", "c1", "image", "prompt"), e("image", null, "video", "image", EACH), e("video", null, "join", "in", { outputMode: "all" })]
    const everyNode = new Set(nodes.map(({ id }) => id))
    expect(nodes.slice(1).map((node) => getFanOutMultiplier(node, nodes, edges, everyNode))).toEqual([4, 4, 1])
    expect(runCounter(nodes, edges, everyNode).itemsOnWire(edges[2]!)).toBe(4)
  })

  it("is read again when a node changes, and not when one only moves", () => {
    const rows = list("a", ["1"], ["2"])
    const edges = [e("a", "c1", "image", "prompt")]
    const nodes = [rows, image]
    const counter = runCounter(nodes, edges, NO_RERUNS)
    expect(runCounter(nodes.map((node) => ({ ...node, position: { x: 9, y: 9 }, selected: true })), edges, NO_RERUNS)).toBe(counter)
    const longer = [list("a", ["1"], ["2"], ["3"]), image]
    expect(runCounter(longer, edges, NO_RERUNS)).not.toBe(counter)
    expect(nodeRunCount(image, longer, edges)).toBe(3)
    expect(nodeRunCount(image, nodes, [e("a", "c1", "image", "prompt", { outputMode: "last" })])).toBe(1)
  })
})
