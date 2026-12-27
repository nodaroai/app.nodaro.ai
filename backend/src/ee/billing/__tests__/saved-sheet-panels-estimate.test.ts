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

  /** The request a run of the image node alone sends. */
  function requestOf(node: SimpleNode, sources: SimpleNode[], wires: SimpleEdge[]) {
    const nodes = [...sources, node]
    const nodeStates = Object.fromEntries(sources.map((source) => [source.id, seededFromSavedData(heldOutputOf(source))]))
    return buildPayload(node, "job", resolveNodeInputs(node, wires, nodeStates, nodes), undefined, { nodes, edges: wires, nodeStates })
  }

  /** What that run reserves, and what it is quoted. */
  function pricesOf(node: SimpleNode, sources: SimpleNode[], wires: SimpleEdge[]): { charged: number | undefined; quoted: number } {
    const nodes = [...sources, node]
    const { modelIdentifier } = requestOf(node, sources, wires)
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

  it("beside a photo, the media put in an order: the sheet itself goes in place of its panels", () => {
    const node: SimpleNode = { id: "n", type: "modify-image", data: { prompt: "at dusk", resolution: "2K", provider: "kling-image-4-i2i", connectedMediaOrder: ["photo", "sheet"] } }
    const [panels, picture] = [wire("sheet", "panels", "image"), wire("photo", "image", "image")]
    for (const wires of [[panels, picture], [picture, panels]]) {
      expect(requestOf(node, [sheet, photo], wires).payload).toMatchObject({ imageUrl: link("photo"), referenceImageUrls: [link("sheet")] })
      const { charged, quoted } = pricesOf(node, [sheet, photo], wires)
      expect(quoted).toBe(charged)
    }
  })

  describe.each([undefined, "gpt-image-2-6-sunburst-i2i", "seedream-5-5-i2i", "minimax-h3-image-i2i", "kling-image-4-i2i", "nano-banana-edit"])("the sheet is all a Modify Image is given to edit, on %s", (provider) => {
    const node: SimpleNode = { id: "n", type: "modify-image", data: { prompt: "at dusk", resolution: "2K", ...(provider && { provider }) } }
    it.each([
      { output: "sheet", input: "image", pictures: [link("sheet")] },
      { output: "sheet", input: "references", pictures: [link("sheet")] },
      { output: "panels", input: "image", pictures: PANELS },
      { output: "panels", input: "references", pictures: PANELS },
    ])("its $output on $input: the first picture is the one edited, once, and the price is the quote", ({ output, input, pictures }) => {
      const wires = [wire("sheet", output, input)]
      const { imageUrl, referenceImageUrls } = requestOf(node, [sheet], wires).payload as { imageUrl?: string; referenceImageUrls?: string[] }
      expect([imageUrl, ...(referenceImageUrls ?? [])]).toEqual(pictures)
      const { charged, quoted } = pricesOf(node, [sheet], wires)
      if (input === "image") expect(quoted).toBe(charged)
      // Nothing on the source input: the quote counts one there, and may be above the run, never below.
      else expect(quoted).toBeGreaterThanOrEqual(charged!)
    })

    it("wired to both inputs, the picture edited is not sent again as a reference", () => {
      const { payload } = requestOf(node, [sheet], [wire("sheet", "sheet", "image"), wire("sheet", "sheet", "references")])
      expect(payload.imageUrl).toBe(link("sheet"))
      expect(payload.referenceImageUrls ?? []).not.toContain(link("sheet"))
    })
  })
})
