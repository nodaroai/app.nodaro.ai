// @test-units-by-name wires a Reference Sheet into the image nodes it names, and reads the image price rows their runs reserve
import { describe, expect, it } from "vitest"

import { heldOutputOf } from "../../../services/workflow-engine/output-extractor.js"
import { resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../../services/workflow-engine/saved-data.js"
import type { SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

/**
 * A model priced per input image is charged for every panel of a Reference
 * Sheet wired to its references, so its estimate counts the panels the sheet
 * holds: the same figure as for that many pictures wired one by one.
 */
describe("a saved Reference Sheet's panels are quoted as the run sends them", () => {
  const link = (name: string) => `https://cdn.example.com/${name}.png`
  const PANELS = Array.from({ length: 8 }, (_, i) => link(`panel-${i}`))
  const sheet: SimpleNode = { id: "sheet", type: "reference-sheet", data: { generatedResults: [{ url: link("sheet") }], panelUrls: PANELS } }
  const uploads: SimpleNode[] = PANELS.map((url, i) => ({ id: `up${i}`, type: "upload-image", data: { url } }))
  const photo: SimpleNode = { id: "photo", type: "upload-image", data: { url: link("photo") } }
  const wire = (source: string, sourceHandle: string | null, targetHandle: string): SimpleEdge => ({ id: `${source}-${targetHandle}`, source, sourceHandle, target: "n", targetHandle }) as SimpleEdge

  /** What the run of the image node alone reserves, and what it is quoted. */
  function pricesOf(node: SimpleNode, sources: SimpleNode[], wires: SimpleEdge[]): { charged: number | undefined; quoted: number } {
    const nodes = [...sources, node]
    const nodeStates = Object.fromEntries(sources.map((source) => [source.id, seededFromSavedData(heldOutputOf(source))]))
    const { modelIdentifier } = buildPayload(node, "job", resolveNodeInputs(node, wires, nodeStates, nodes), undefined, { nodes, edges: wires, nodeStates })
    const quoted = CreditsService.estimateWorkflowCreditsAt(
      { base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => base },
      nodes as EstimateNode[], wires as EstimateEdge[], { runNodeIds: new Set(["n"]) },
    )
    return { charged: modelIdentifier === undefined ? undefined : STATIC_CREDIT_COSTS[modelIdentifier], quoted }
  }

  it.each([
    { type: "modify-image" },
    { type: "generate-image", provider: "gpt-image-2-6-flare" },
    { type: "generate-image", provider: "seedream-5-5" },
    { type: "generate-image", provider: "kling-image-4" },
    { type: "generate-image", provider: "minimax-h3-image" },
  ])("$type on $provider", ({ type, provider }) => {
    const node: SimpleNode = { id: "n", type, data: { prompt: "a portrait", ...(provider && { provider }) } }
    const edits = type === "modify-image" ? [photo] : []
    const source = edits.map(() => wire("photo", null, "image"))
    const panels = pricesOf(node, [...edits, sheet], [...source, wire("sheet", "panels", "references")])
    expect(panels.quoted).toBe(panels.charged)
    expect(panels).toEqual(pricesOf(node, [...edits, ...uploads], [...source, ...uploads.map((up) => wire(up.id, null, "references"))]))
  })
})
