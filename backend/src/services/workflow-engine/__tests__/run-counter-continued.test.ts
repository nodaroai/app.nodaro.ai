// @test-units-by-name names the nodes whose results an earlier run left
/**
 * A run that goes on from an earlier one (Render final, Continue, an app's
 * Retry) takes what that run left the nodes it does not make, and the saved
 * graph need not hold it: an app keeps no result on its nodes. Each node it
 * runs is counted for the runs the server makes of it (`server-run-plan.ts`),
 * seeded as the orchestrator seeds it (`continuationSeeds`).
 */
import { describe, expect, it } from "vitest"

import { randomRunGraph } from "../../../../../packages/render-rules/fixtures/run-count-graphs.js"
import { seeded, type StartGraph, type StartGraphNode, type StartGraphWire } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { continuationSeeds, type ContinuationSource } from "../run-continuation.js"
import type { NodeExecutionState, SimpleNode } from "../types.js"
import { serverRunsOf, type HandedOn } from "../video-run-start.js"
import { countedAndMade, loaded, pickingOfFound, statesOf } from "./server-run-plan.js"

const GRAPHS = 3000

/** What a run of `rerunIds` is given that goes on from one which left these states. */
const seededBy = (nodes: readonly { readonly id: string; readonly type?: string; readonly data?: unknown }[], nodeStates: Readonly<Record<string, NodeExecutionState>>, rerunIds: ReadonlySet<string>): HandedOn => {
  const source: ContinuationSource = { id: "earlier", userId: "u", workflowId: "w", status: "failed", appVersionId: null, nodeStates }
  return continuationSeeds(nodes as readonly SimpleNode[], source, rerunIds)
}

it(`over ${GRAPHS} random graphs, of which an earlier run made every node`, () => {
  const apart: string[] = []
  let fromIt = 0
  for (let seed = 1; seed <= GRAPHS; seed++) {
    const graph = randomRunGraph(seed)
    const random = seeded(seed)
    const all = new Set(graph.nodes.map((n) => n.id))
    const rerunIds = new Set([...all].filter(() => random() < 0.5))
    const handedOn = seededBy(graph.nodes, statesOf(graph, loaded(graph), all), rerunIds)
    const { nodeRuns } = serverRunsOf(graph.nodes, graph.wires, rerunIds)
    const mayBeFewer = new Set(pickingOfFound(graph))
    for (const { id, type, counted, open, made } of countedAndMade(graph, rerunIds, handedOn)) {
      if (open || (counted > made && mayBeFewer.has(id))) continue
      if (counted !== made) apart.push(`seed ${seed}, ${id} ${type}: ${counted} counted, ${made} made`)
      if (nodeRuns(id)!.count !== made) fromIt++
    }
  }
  expect(apart.length ? [apart.length, ...apart.slice(0, 60)] : []).toEqual([])
  // What the saved graph alone says is another number for some of them.
  expect(fromIt).toBeGreaterThan(GRAPHS / 20)
})

describe("what the earlier run left counts, not what the graph asks for or holds", () => {
  const node = (id: string, type: string, data: Record<string, unknown> = {}): StartGraphNode => ({ id, type, data })
  const wire = (source: string, sourceHandle: string | null, target: string, targetHandle: string, data?: Record<string, unknown>): StartGraphWire =>
    ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle, ...(data && { data }) })
  const picture = (i: number) => `https://cdn.example/${i}.png`
  const pictures = [1, 2, 3].map(picture)
  const clips = [1, 2, 3].map((i) => ({ version: 1, segments: [{ sourceId: "s", inMs: 0, outMs: i * 1000 }] }))

  const LIST = node("list", "list", { items: "a\nb\nc" })
  const IMAGE_WIRES = [wire("list", "output", "image", "prompt"), wire("image", "image", "video", "image", { outputMode: "each" })]
  const shot = (data: Record<string, unknown> = {}): Pick<StartGraph, "nodes" | "wires"> => ({ nodes: [LIST, node("image", "generate-image", data), node("video", "image-to-video")], wires: IMAGE_WIRES })
  const plan: Pick<StartGraph, "nodes" | "wires"> = { nodes: [node("plan", "edit-plan", { mode: "clips", count: 8 }), node("render", "apply-edl")], wires: [wire("plan", "edl", "render", "edl")] }
  const HELD = { generatedImageUrl: picture(8), generatedResults: [8, 9].map((i) => ({ url: picture(i) })), __listResults: [8, 9].map(picture) }

  const CASES: ReadonlyArray<readonly [string, Pick<StartGraph, "nodes" | "wires">, string, NodeExecutionState, number]> = [
    ["a picture per item of a List", shot(), "video", { status: "completed", output: { imageUrl: picture(3), listResults: pictures } }, 3],
    ["a single picture, though the node holds two of another run", shot(HELD), "video", { status: "completed", output: { imageUrl: picture(1) } }, 1],
    ["nothing, where it did not come to the node", shot(), "video", { status: "skipped" }, 1],
    ["three clips, of a plan that asks for eight", plan, "render", { status: "completed", output: { json: clips, listResults: clips.map((clip) => JSON.stringify(clip)) } }, 3],
  ]

  it.each(CASES)("%s", (_, graph, runs, left, times) => {
    const before = graph.nodes.at(-2)!
    const rerunIds = new Set([runs])
    const [step] = countedAndMade({ ...graph, made: {} }, rerunIds, seededBy(graph.nodes, { [before.id]: left }, rerunIds))
    expect(step).toMatchObject({ id: runs, counted: times, made: times, open: false })
  })
})
