// @test-watches packages/shared/src/__tests__/fixtures/video-frame-quote-parity.json
// @test-units-by-name prices the node types its fixture names (generate-video, upload-image, generate-image, reference-sheet, list, group, collect, teleport-send, teleport-receive)
/**
 * Hailuo 02 Standard at 512P: the run estimate quotes the clip the run
 * renders and charges. A frame input that is wired but hands no picture on (an
 * empty Upload Image, an image nobody made) is no frame: the run goes from
 * text, at 768P. An image the same run makes first is one. Each case is held
 * to the run itself: the engine's own inputs and price id, over states seeded
 * as the orchestrator seeds them. The editor half is
 * frontend/src/components/editor/config-panels/__tests__/video-frame-quote-parity.test.ts,
 * over the same fixture.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { bypassTeleports } from "@nodaro/render-rules"
import { planFanOut } from "@nodaro/shared/workflow"
import { CreditsService, STATIC_CREDIT_COSTS } from "../credits.js"
import { isSourceNode } from "../../../services/workflow-engine/execution-graph.js"
import { getListFanOutForNode, resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../../../services/workflow-engine/output-extractor.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, NodeOutput, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"

interface ParityCase {
  readonly name: string
  readonly nodes: SimpleNode[]
  readonly edges: ReadonlyArray<Omit<SimpleEdge, "id">>
  readonly run?: readonly string[]
  readonly frame: boolean
  readonly rows?: number
  /** Some of its rows have a frame and some have none. */
  readonly hasUnlikeRows?: boolean
}

const F = JSON.parse(
  readFileSync(join(__dirname, "../../../../../packages/shared/src/__tests__/fixtures/video-frame-quote-parity.json"), "utf8"),
) as { cases: ParityCase[] }

const MADE = "https://cdn.example/made.png"
/** What each node the run executes makes; a Teleport left with nothing to send forwards nothing. */
const MADE_BY: Record<string, NodeOutput> = {
  "generate-image": { imageUrl: MADE },
  "reference-sheet": { imageUrl: MADE, panelUrls: [MADE] },
  "teleport-send": { text: "" },
  "teleport-receive": { text: "" },
}

function graphOf(c: ParityCase, duration: number) {
  const video: SimpleNode = { id: "v", type: "generate-video", data: { provider: "hailuo-standard", resolution: "512P", duration, prompt: "waves" } }
  const nodes = [...c.nodes, video]
  const edges: SimpleEdge[] = c.edges.map((e, i) => ({ ...e, id: `e${i}` }))
  return { video, nodes, edges, run: new Set(c.run ?? nodes.map((n) => n.id)) }
}

/** The video's part of the run estimate: the graph with it, less the graph without it (base credits). */
function quoted({ nodes, edges, run }: ReturnType<typeof graphOf>): number {
  const estimate = (keep: (id: string) => boolean) =>
    CreditsService.estimateWorkflowBaseCredits(nodes.filter((n) => keep(n.id)), edges.filter((e) => keep(e.target)), { runNodeIds: run })
  return estimate(() => true) - estimate((id) => id !== "v")
}

/** The price rows the run reserves for the video: one per run of it. */
function reserved({ video, nodes, edges: drawn, run }: ReturnType<typeof graphOf>): string[] {
  const edges = bypassTeleports(nodes, drawn)
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    if (n.id === "v" || n.type === "group" || n.type === "collect") continue
    if (isSourceNode(n.type)) {
      const output = extractSourceNodeOutput(n)
      if (output) states[n.id] = seededFromSavedData(output)
    } else if (n.data.skipped === true || !run.has(n.id)) {
      states[n.id] = seededFromSavedData(extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n))
    } else {
      states[n.id] = { status: "completed", output: MADE_BY[n.type] }
    }
  }
  const plan = planFanOut(getListFanOutForNode(video, edges, states, nodes), video.type, video.data)
  const runs = plan
    ? plan.items.map((_, k) => resolveFanOutIterationInputs(video, plan, k, edges, states, nodes))
    : [resolveNodeInputs(video, edges, states, nodes)]
  return runs.map((inputs) => buildPayload(video, "job", inputs, undefined, { nodes, edges, nodeStates: states }).modelIdentifier)
}

describe("Hailuo 02 Standard at 512P: the run estimate is the price of the clip the run renders", () => {
  it.each(F.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    for (const duration of [6, 10]) {
      const graph = graphOf(c, duration)
      const row = c.frame ? `hailuo-standard:${duration}s:512p` : `hailuo-standard:${duration}s`
      const rows = reserved(graph)
      expect(rows, `${duration} s, runs`).toHaveLength(c.rows ?? 1)
      // Each run at its own price: rows with a picture and rows without were once all quoted at the dearer clip.
      expect(quoted(graph), `${duration} s, quoted`).toBe(rows.reduce((sum, id) => sum + STATIC_CREDIT_COSTS[id]!, 0))
      if (c.hasUnlikeRows) expect(new Set(rows), `${duration} s, reserved`).toEqual(new Set([row, `hailuo-standard:${duration}s:512p`]))
      else expect(rows, `${duration} s, reserved`).toEqual(rows.map(() => row))
    }
  })

  it("without its wires, or without the node its wire comes from, it is quoted at the dearer clip", () => {
    const { nodes, edges } = graphOf({ name: "", frame: true, nodes: [{ id: "u", type: "upload-image", data: { url: MADE } }], edges: [{ source: "u", target: "v", sourceHandle: "image", targetHandle: "startFrame" }] }, 6)
    expect(CreditsService.estimateWorkflowBaseCredits(nodes, edges)).toBe(30)
    expect(CreditsService.estimateWorkflowBaseCredits(nodes)).toBe(80)
    expect(CreditsService.estimateWorkflowBaseCredits(nodes.filter((n) => n.id === "v"), edges)).toBe(80)
  })
})

describe("Hailuo 02 Standard at 512P in a listing", () => {
  const empty = graphOf({ name: "", frame: false, nodes: [{ id: "u", type: "upload-image", data: { url: "" } }], edges: [{ source: "u", target: "v", sourceHandle: "image", targetHandle: "startFrame" }] }, 6)
  const listed = (publishType: "app" | "template", replaceable?: readonly string[]) =>
    CreditsService.estimateWorkflowBaseListing(empty.nodes, empty.edges, publishType, replaceable ? { replaceableMediaNodeIds: new Set(replaceable) } : undefined).preview

  it("a picture the app's user adds is given; one nobody can add is not", () => {
    expect(listed("app", ["u"])).toBe(30)
    expect(listed("app", [])).toBe(80)
  })

  it("a template's empty upload is its user's to fill", () => {
    expect(listed("template")).toBe(30)
  })
})
