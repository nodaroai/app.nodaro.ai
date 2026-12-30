// @test-watches packages/shared/src/__tests__/fixtures/video-picture-sources.json
// @test-units-by-name prices Generate Video behind each source its fixture wires into the frame inputs
/**
 * With no resolution set, Seedance v1 Lite and Pro render 480p from a picture
 * and 720p from text, at two prices. The run goes from the picture that
 * ARRIVES: an empty upload, or an image no node has made yet, is a wire with
 * nothing on it. So the workflow estimate counts a wired frame only when its
 * source holds a picture, or makes one in the same run. Held here to what the
 * run reserves — the graph seeded as the orchestrator seeds it, the engine's own
 * inputs for every row it runs, its own payload — for each source a frame can be
 * wired to. The editor's half: video-picture-sources.test.ts, over the same
 * fixture.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { bypassTeleports } from "@nodaro/render-rules"
import { IMAGE_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"

import { NODE_HANDLES } from "../../../lib/mcp/generated/node-handles.js"
import { isSourceNode } from "../../../services/workflow-engine/execution-graph.js"
import { getListFanOutForNode, resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../../../services/workflow-engine/output-extractor.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

interface SourceCase {
  readonly name: string
  readonly pip: string | null
  readonly nodes: readonly SimpleNode[]
  readonly edges?: readonly Omit<SimpleEdge, "id">[]
  readonly made?: Readonly<Record<string, Record<string, unknown>>>
  readonly mixed?: boolean
}
const { cases: SOURCES, held: HELD } = JSON.parse(
  readFileSync(join(__dirname, "../../../../../packages/shared/src/__tests__/fixtures/video-picture-sources.json"), "utf8"),
) as { cases: SourceCase[]; held: Array<{ name: string; data: Record<string, unknown> }> }
const sourceCase = (name: string): SourceCase => SOURCES.find((c) => c.name === name)!

const RUN_BY_A_WRITTEN_LIST = "a List with a row that has no picture, run by a Generate Text list"

type Run = "alone" | "whole"
const PRICED = { base: (id: string) => STATIC_CREDIT_COSTS[id], charge: (_id: string, base: number) => base }
const video = (provider: string, settings: Record<string, unknown> = {}): SimpleNode =>
  ({ id: "v", type: "generate-video", data: { prompt: "a fox in the snow", provider, ...settings } })
const wiresOf = ({ pip, edges = [] }: SourceCase, handle: string): SimpleEdge[] =>
  [...edges, { source: "src", target: "v", sourceHandle: pip, targetHandle: handle }].map((edge, i) => ({ id: `e${i}`, ...edge }) as SimpleEdge)

/** What the run reserves for the video node: one price for each time it runs it. */
function reserved(source: SourceCase, node: SimpleNode, handle: string, run: Run): number[] {
  const nodes = [...source.nodes, node]
  const edges = bypassTeleports(nodes, wiresOf(source, handle))
  const states: Record<string, NodeExecutionState> = {}
  for (const n of source.nodes) {
    const made = run === "whole" ? source.made?.[n.id] : undefined
    const held = isSourceNode(n.type) ? extractSourceNodeOutput(n) : extractSavedNodeOutput(n) ?? extractSourceNodeOutput(n)
    if (made) states[n.id] = { status: "completed", output: extractSavedNodeOutput({ ...n, data: { ...n.data, ...made } }) }
    else if (held) states[n.id] = seededFromSavedData(held)
  }
  const plan = planFanOut(getListFanOutForNode(node, edges, states, nodes), node.type, node.data)
  const inputs = plan
    ? plan.items.map((_, k) => resolveFanOutIterationInputs(node, plan, k, edges, states, nodes))
    : [resolveNodeInputs(node, edges, states, nodes)]
  return inputs.map((row) => STATIC_CREDIT_COSTS[buildPayload(node, "job", row).modelIdentifier ?? ""]!)
}

/** The video node's own line of the workflow estimate: one price, times the runs it counts. */
function quoted(source: SourceCase, node: SimpleNode, handle: string, run: Run): number {
  let credits = 0
  CreditsService.estimateWorkflowCreditsAt(
    PRICED, [...source.nodes, node] as EstimateNode[], wiresOf(source, handle) as EstimateEdge[],
    run === "alone" ? { runNodeIds: new Set(["v"]) } : undefined,
    (id, figure) => { if (id === "v") credits = figure },
  )
  return credits
}

// Pro Fast runs only from a picture, at one size: nothing here changes its price.
describe.each(["bytedance-lite", "bytedance-pro"])("%s, no resolution set: the estimate prices a run at what it reserves", (provider) => {
  it.each(SOURCES)("$name", (source) => {
    for (const settings of [{}, { duration: 10 }]) for (const handle of ["startFrame", "endFrame"]) for (const run of ["alone", "whole"] as const) {
      const label = `${run}, ${handle}, ${JSON.stringify(settings)}`
      const due = reserved(source, video(provider, settings), handle, run)
      // The runs the estimate counts, read where the size is named: how many is not this test's question.
      const runs = quoted(source, video(provider, { resolution: "1080p" }), handle, run) / STATIC_CREDIT_COSTS[`${provider}:5s:1080p`]!
      expect(new Set(due).size, label).toBe(source.mixed ? 2 : 1)
      // Where one row runs from a picture and another from text, each is priced at its own: the
      // quote used to say the dearer for both, more than the runs hold together.
      // Which rows a list the run writes again will have nobody knows: each of its runs may be the dearer.
      const isWrittenAgain = run === "whole" && source.name === RUN_BY_A_WRITTEN_LIST
      const sum = due.reduce((total, credits) => total + credits, 0)
      expect(quoted(source, video(provider, settings), handle, run), label).toBe(source.mixed && !isWrittenAgain ? sum : Math.max(...due) * runs)
    }
  })
})

describe("every output of every picture node, whatever is left on it", () => {
  const OUTPUTS = [...IMAGE_PRODUCER_TYPES].map((type) => ({ type, pips: [null, ...(NODE_HANDLES[type]?.outputs ?? []), ...(type === "image-overlay" ? ["variant:instagram-story"] : [])] }))

  it.each(OUTPUTS)("$type is quoted as the run it gives", ({ type, pips }) => {
    const apart: string[] = []
    for (const pip of pips) for (const { name, data } of HELD) {
      const source: SourceCase = { name, pip, nodes: [{ id: "src", type, data }] }
      const [due] = reserved(source, video("bytedance-pro"), "startFrame", "alone")
      const asked = quoted(source, video("bytedance-pro"), "startFrame", "alone")
      if (asked !== due) apart.push(`${pip}, holding ${name}: quoted ${asked}, reserved ${due}`)
    }
    expect(apart).toEqual([])
  })
})

describe("the rows it lands on (base credits, 5 s)", () => {
  const quotes = (name: string, provider: string, run: Run) => quoted(sourceCase(name), video(provider), "startFrame", run)

  it("an empty upload is a 720p run from text, alone and in a whole run", () => {
    for (const run of ["alone", "whole"] as const) {
      expect(quotes("an upload with no file", "bytedance-lite", run)).toBe(STATIC_CREDIT_COSTS["bytedance-lite:5s:720p"])
      expect(quotes("an upload with no file", "bytedance-pro", run)).toBe(STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"])
    }
  })

  it("an image not made yet is a 720p run from text alone, and a 480p run from it once the same run makes it first", () => {
    expect(quotes("a picture not made yet", "bytedance-pro", "alone")).toBe(STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"])
    expect(quotes("a picture not made yet", "bytedance-pro", "whole")).toBe(STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"])
  })

  it("a resolution the node names is the price whatever arrives", () => {
    for (const name of ["an upload with no file", "an upload with its file"]) {
      expect(quoted(sourceCase(name), video("bytedance-pro", { resolution: "1080p" }), "startFrame", "alone"), name).toBe(STATIC_CREDIT_COSTS["bytedance-pro:5s:1080p"])
    }
  })
})

describe("a published workflow whose start frame is left for its user", () => {
  const listed = (publishType: "app" | "template") => {
    const source = sourceCase("an upload with no file")
    return estimateWorkflowListingRange([...source.nodes, video("bytedance-pro")] as EstimateNode[], wiresOf(source, "startFrame") as EstimateEdge[], {
      publishType, ...(publishType === "app" && { replaceableMediaNodeIds: new Set(["src"]) }),
    })
  }

  it("an app is listed from the run with the picture, up to the dearer run without it", async () => {
    const { floor, ceiling } = await listed("app")
    expect({ from: floor.preview, upTo: ceiling.preview }).toEqual({ from: STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"], upTo: STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"] })
  })

  it("a template has one price, with the picture its cloner uploads", async () => {
    const { floor, ceiling } = await listed("template")
    expect({ from: floor.preview, upTo: ceiling.preview }).toEqual({ from: STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"], upTo: STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"] })
  })

  it("an app whose user writes a List's rows is listed up to the price of rows with no picture; the creator's own rows have one price", async () => {
    const source = sourceCase("a List whose words run rows that all have a picture")
    const range = async (exposed: string[]) => {
      const { floor, ceiling } = await estimateWorkflowListingRange([...source.nodes, video("bytedance-pro")] as EstimateNode[], wiresOf(source, "startFrame") as EstimateEdge[], {
        publishType: "app", replaceableMediaNodeIds: new Set(), exposedListNodeIds: new Set(exposed),
      })
      return { from: floor.preview, upTo: ceiling.preview }
    }
    const [withPicture, without] = [2 * STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, 2 * STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]
    expect(await range(["src"])).toEqual({ from: withPicture, upTo: without })
    expect(await range([])).toEqual({ from: withPicture, upTo: withPicture })
  })
})
