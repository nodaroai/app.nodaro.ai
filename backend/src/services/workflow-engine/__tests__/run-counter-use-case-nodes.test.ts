// @test-units-by-name the use-case nodes whose chains the counter reads are the subject of this test
/**
 * A use-case node is read as the chain it builds (`expandUseCaseNodes`), and
 * counted as the one node it is: its steps run in each run of the node, and
 * the steps after it run on what the node hands on. So the counts read off the
 * chain are those of the graph as drawn, and those are the runs the server
 * makes.
 */
import { describe, it, expect, vi } from "vitest"

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))

import { expandUseCaseNodes, withUseCaseMembers, type UseCaseExpansion } from "@nodaro/render-rules"
import type { StartGraphNode, StartGraphWire } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"

import type { NodeOutput } from "../types.js"
import { usecaseJobOutput } from "../use-case-output.js"
import { serverRunsOf } from "../video-run-start.js"
import { countedAndMade } from "./server-run-plan.js"

const files = (count: number, name: string) => Array.from({ length: count }, (_, i) => `https://made/${name}-${i}.mp4`)
const recording = (id: string): StartGraphNode => ({ id, type: "upload-video", data: { url: `https://given/${id}.mp4`, metadata: { durationSeconds: 1200 } } })
const list = (id: string, count: number): StartGraphNode => ({
  id, type: "list", data: { columns: [{ handleId: "text", type: "text", label: "Items" }], rows: files(count, id).map((url) => [url]) },
})
const wire = (source: string, sourceHandle: string | null, target: string, targetHandle: string, outputMode?: string): StartGraphWire => ({
  id: `${source}.${sourceHandle}->${target}.${targetHandle}`, source, sourceHandle, target, targetHandle, ...(outputMode && { data: { outputMode } }),
})
const step: StartGraphNode = { id: "step", type: "video-sfx", data: {} }

/** What one run of each node leaves, as its job reports it. */
/** The edit of one clip: 20 seconds of the recording. */
const edit = (i: number) => ({
  version: 1, clock: "master", sources: [{ id: "uc-source", url: "https://given/recording.mp4", kind: "video" }],
  segments: [{ id: `c${i}`, inMs: i * 60_000, outMs: i * 60_000 + 20_000, video: "uc-source" }], dropped: [], meta: { title: `Clip ${i + 1}` },
})
const edits = (count: number) => Array.from({ length: count }, (_, i) => edit(i))
const clipPack = (clips: number): NodeOutput => usecaseJobOutput({ videoUrl: files(1, "clip")[0], clips: files(clips, "clip").map((url, i) => ({ clipId: `c${i}`, url })), json: edits(clips) }, "job")
const trailer = (formats: readonly string[]): NodeOutput => usecaseJobOutput({ videoUrl: files(1, "format")[0], formats: files(formats.length, "format").map((url, i) => ({ format: formats[i], url })), json: edit(0) }, "job")
const episode: NodeOutput = usecaseJobOutput({ videoUrl: files(1, "episode")[0], json: edit(0) }, "job")
const FORMATS = ["9:16", "16:9"]
/** A Clip Pack that holds the clips of an earlier run. */
const holding = (count: number, data: Record<string, unknown> = {}): StartGraphNode => ({
  id: "useCase", type: "clip-pack", data: { count: 5, generatedVideoUrl: files(1, "held")[0], generatedResults: files(count, "held").map((url) => ({ url })), __listResults: files(count, "held"), ...data },
})

interface Drawn {
  readonly nodes: readonly StartGraphNode[]
  readonly wires: readonly StartGraphWire[]
  readonly outputs?: Readonly<Record<string, NodeOutput>>
  /** The nodes the run executes, when it is not all of them. */
  readonly run?: readonly string[]
}

/** The counts of a graph as drawn and as its use-case nodes' chains, each by node. */
function countsOf({ nodes, wires, run }: Drawn) {
  const expansion = expandUseCaseNodes(nodes, wires) as UseCaseExpansion<StartGraphNode, StartGraphWire>
  const idsOf = (graph: readonly { readonly id: string }[]) => new Set(graph.map(({ id }) => id))
  const drawn = serverRunsOf(nodes, wires, run ? new Set(run) : idsOf(nodes))
  const chain = serverRunsOf(expansion.nodes, expansion.edges, run ? withUseCaseMembers(new Set(run), expansion.members) : idsOf(expansion.nodes))
  const inChain = (id: string) => [...expansion.members.get(id)!].map((member) => [member.split("::")[1]!, chain.nodeRuns(member)?.count] as const)
  return { drawn, chain, expansion, inChain: (id: string) => Object.fromEntries(inChain(id)) }
}

const CASES: ReadonlyArray<readonly [what: string, graph: Drawn, runsOfStep: number]> = [
  ["a List of 3 runs a Tighten Episode, and each episode a step", {
    nodes: [list("list", 3), { id: "useCase", type: "tighten-episode", data: { captions: true } }, step],
    wires: [wire("list", "text", "useCase", "media", "each"), wire("useCase", "media", "step", "video", "each")],
    outputs: { useCase: episode },
  }, 3],
  ["one episode runs a step once", {
    nodes: [recording("recording"), { id: "useCase", type: "tighten-episode", data: {} }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "media", "step", "video", "each")],
    outputs: { useCase: episode },
  }, 1],
  ["a Clip Pack hands on every clip it is asked for", {
    nodes: [recording("recording"), { id: "useCase", type: "clip-pack", data: { count: 5 } }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "clips", "step", "video")],
    outputs: { useCase: clipPack(5) },
  }, 5],
  ["and their edits as one value, whatever the wire's mode", {
    nodes: [recording("recording"), { id: "useCase", type: "clip-pack", data: { count: 5 } }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "json", "step", "prompt", "each")],
    outputs: { useCase: clipPack(5) },
  }, 1],
  ["a Trailer hands on every format", {
    nodes: [recording("recording"), { id: "useCase", type: "episode-trailer", data: { formats: FORMATS } }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", null, "step", "video", "each")],
    outputs: { useCase: trailer(FORMATS) },
  }, 2],
  ["all cut by one edit", {
    nodes: [recording("recording"), { id: "useCase", type: "episode-trailer", data: { formats: FORMATS } }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "json", "step", "prompt", "each")],
    outputs: { useCase: trailer(FORMATS) },
  }, 1],
  ["a Clip Pack left out of the run hands on the clips it holds", {
    nodes: [recording("recording"), holding(3), step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "clips", "step", "video")],
    run: ["step"],
  }, 3],
  ["and so does one that is frozen", {
    nodes: [recording("recording"), holding(3, { skipped: true }), step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "clips", "step", "video")],
  }, 3],
  ["one that holds none hands on nothing, and the step runs once", {
    nodes: [recording("recording"), { id: "useCase", type: "clip-pack", data: { count: 5 } }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "clips", "step", "video")],
    run: ["step"],
  }, 1],
  ["through a Teleport pair", {
    nodes: [recording("recording"), { id: "useCase", type: "clip-pack", data: { count: 4 } }, { id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} }, step],
    wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "clips", "send", "in"), wire("send", "out", "receive", "in"), wire("receive", "out", "step", "video", "each")],
    outputs: { useCase: clipPack(4) },
  }, 4],
]

describe("a use-case node is counted as one node, whichever way the graph names it", () => {
  it.each(CASES)("%s", (_, graph, runsOfStep) => {
    const { drawn, chain } = countsOf(graph)
    for (const { id } of graph.nodes) {
      const counted = drawn.nodeRuns(id)
      if (chain.nodeRuns(id) !== undefined) expect(chain.nodeRuns(id), id).toEqual(counted)
    }
    expect(chain.nodeRuns("step")).toEqual({ count: runsOfStep, open: false })
    // The server's own plan of the run.
    const made = countedAndMade({ nodes: graph.nodes, wires: graph.wires, made: {}, outputs: graph.outputs }, graph.run && new Set(graph.run))
    expect(made.find(({ id }) => id === "step")).toMatchObject({ counted: runsOfStep, made: runsOfStep })
  })

  it("each step of a chain runs in every run of its node", () => {
    const [, tighten] = CASES[0]!
    expect(countsOf(tighten).inChain("useCase")).toEqual({ "uc-transcribe": 3, "uc-silence": 3, "uc-plan": 3, "uc-render": 3, "uc-captions": 3 })
    const [, pack] = CASES[2]!
    expect(countsOf(pack).inChain("useCase")).toEqual({ "uc-transcribe": 1, "uc-plan": 1, "uc-render": 5, "uc-captions": 5 })
  })

  it("a Bundle wire hands on what the node does: every clip of a pack, every episode of a list", () => {
    const bundled = (graph: Drawn): number => {
      const { chain, expansion } = countsOf({ ...graph, wires: graph.wires.map((w) => (w.source === "useCase" ? { ...w, data: { outputMode: "all" } } : w)) })
      return chain.itemsOnWire(expansion.edges.find((e) => e.target === "step") as StartGraphWire)
    }
    expect(CASES.slice(0, 9).map(([, graph]) => bundled(graph))).toEqual([3, 1, 5, 1, 2, 1, 3, 3, 1])
  })

  it("a run of a use-case node takes one item of a Bundle, whichever of its steps reads it", () => {
    const { chain, expansion } = countsOf({ nodes: [list("list", 4), { id: "useCase", type: "tighten-episode", data: {} }], wires: [wire("list", "text", "useCase", "media", "all")] })
    for (const into of expansion.edges.filter((e) => e.source === "list")) expect(chain.itemsOnWire(into as StartGraphWire)).toBe(1)
  })

  it("a Clip Pack that runs its Render final renders the clips its plan keeps, and so do the steps after it", () => {
    const { chain, expansion } = countsOf({
      nodes: [recording("recording"), { id: "useCase", type: "clip-pack", data: { count: 8, reviewBeforeRender: true, generatedJson: edits(4), useCaseContinue: { mode: "render-final", jobId: "job", settings: { count: 8 } } } }, step],
      wires: [wire("recording", "video", "useCase", "media"), wire("useCase", "clips", "step", "video")],
    })
    const plans = expansion.nodes.find((n) => n.type === "edit-plan")!
    expect(plans).not.toHaveProperty("partOf")
    const { nodeRuns } = serverRunsOf(expansion.nodes, expansion.edges, new Set([...expansion.members.get("useCase")!, "step"]))
    expect([nodeRuns("useCase::uc-render")?.count, nodeRuns("step")?.count]).toEqual([4, 4])
    expect(chain.nodeRuns("useCase")).toBeUndefined()
  })
})
