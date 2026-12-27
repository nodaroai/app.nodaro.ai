// @test-units-by-name prices the image node types it names (generate-image, modify-image, character, location)
/**
 * What an estimate says an image node costs is what its run holds, on every
 * model, with the pictures wired into it. The hold is read off the payload the
 * run builds; the estimate is the server's own.
 */
import { describe, expect, it } from "vitest"

import { IMAGE_GEN_PROVIDERS, IMAGE_I2I_PROVIDERS, imageReferenceLimit } from "@nodaro/shared/models"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import type { ResolvedInputs, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

const ID = "made"
const url = (n: number) => `https://cdn.example.com/pic-${n}.png`
const uploads = (count: number): SimpleNode[] => Array.from({ length: count }, (_, i) => ({ id: `p${i + 1}`, type: "upload-image", data: { url: url(i + 1) } }))
const wire = (source: string, targetHandle: string): SimpleEdge => ({ id: `${source}-${targetHandle}`, source, sourceHandle: "image", target: ID, targetHandle })

/** A node on a model with `pictures` on References, and its source on a Modify Image. */
function graph(type: string, data: Record<string, unknown>, pictures: number) {
  const node: SimpleNode = { id: ID, type, data: { prompt: "a cat on a red sofa", ...data } }
  const edits = type === "modify-image"
  const source: SimpleNode[] = edits ? [{ id: "source", type: "upload-image", data: { url: url(0) } }] : []
  const refs = uploads(pictures)
  const inputs: ResolvedInputs = {
    ...(edits ? { imageUrl: url(0) } : {}),
    ...(pictures > 0 ? { referenceImageUrls: refs.map((p) => p.data.url as string) } : {}),
  }
  return {
    node, inputs,
    nodes: [...source, ...refs, node],
    edges: [...source.map((s) => wire(s.id, "image")), ...refs.map((p) => wire(p.id, "references"))],
  }
}

const PRICES = { base: (id: string) => STATIC_CREDIT_COSTS[id], charge: (_id: string, base: number) => base }

function estimated(nodes: readonly SimpleNode[], edges: readonly SimpleEdge[]): number {
  let credits = 0
  CreditsService.estimateWorkflowCreditsAt(PRICES, nodes as EstimateNode[], [...edges] as EstimateEdge[], undefined, (id, figure) => { if (id === ID) credits = figure })
  return credits
}

function held({ node, inputs, nodes, edges }: ReturnType<typeof graph>): number {
  const id = buildPayload(node, "job", inputs, "usage", { nodes, edges, nodeStates: {} }).modelIdentifier!
  return STATIC_CREDIT_COSTS[id]!
}

/** Every size the model lists, and none named. */
const sizesOf = (provider: string): (string | undefined)[] => [undefined, ...(MODEL_CATALOG[provider]?.resolutions ?? [])]
/** Muse Image 2 is refused here, before any price (`providers/__tests__/config.test.ts`). */
const RUNS = (provider: string) => !provider.startsWith("muse-image-2")

describe.each([
  ["generate-image", IMAGE_GEN_PROVIDERS as readonly string[]],
  ["modify-image", IMAGE_I2I_PROVIDERS as readonly string[]],
] as const)("%s is estimated at what its run holds", (type, providers) => {
  it.each([...new Set(providers)].filter(RUNS))("%s", (provider) => {
    for (const resolution of sizesOf(provider)) {
      for (const pictures of [0, 1, 3, 4]) {
        const made = graph(type, { provider, ...(resolution ? { resolution } : {}) }, pictures)
        const hold = held(made)
        expect(hold, `${resolution} with ${pictures}`).toBeGreaterThan(0)
        expect(estimated(made.nodes, made.edges), `${resolution} with ${pictures}`).toBe(hold)
      }
    }
  })
})

describe("the pictures move the price", () => {
  const price = (type: string, data: Record<string, unknown>, pictures: number) => {
    const made = graph(type, data, pictures)
    return estimated(made.nodes, made.edges)
  }

  it("of a model that goes to a dearer edit with one", () => {
    expect([0, 1, 3].map((n) => price("generate-image", { provider: "flux-flex" }, n))).toEqual([35, 60, 60])
    expect([0, 1].map((n) => price("generate-image", { provider: "seedream-5-pro" }, n))).toEqual([18, 19])
  })

  it("of FLUX.2 by each reference, and by its source on a Modify Image", () => {
    const at = (type: string, pictures: number) => price(type, { provider: "flux-2-pro", resolution: "2 MP" }, pictures)
    const [none, one, two] = [0, 1, 2].map((n) => at("generate-image", n))
    expect(one).toBeGreaterThan(none!)
    expect(two).toBeGreaterThan(one!)
    expect([0, 1].map((n) => at("modify-image", n))).toEqual([one, two])
  })

  it("of a FLUX.2 image with a base image alone stays, as its run sends no reference", () => {
    const base = { provider: "flux-2-pro", baseImageUrl: url(9) }
    expect(price("generate-image", base, 0)).toBe(price("generate-image", { provider: "flux-2-pro" }, 0))
    expect(price("generate-image", base, 0)).toBe(held(graph("generate-image", base, 0)))
  })

  it("of a moodboard's pictures, up to the places the node's own leave free", () => {
    const moodboard = { provider: "flux-2-pro", direction: { style: "moodboard:mine" } }
    const places = imageReferenceLimit("flux-2-pro")
    expect(places).toBeGreaterThan(2)
    for (const own of [0, 2, places + 4]) {
      expect(price("generate-image", moodboard, own), `${own}`).toBe(price("generate-image", { provider: "flux-2-pro" }, Math.max(own, places)))
    }
  })

  it.each(["character", "location"])("of a %s on FLUX.2 with a source image", (type) => {
    for (const data of [{}, { sourceImageUrl: url(1) }]) {
      const node: SimpleNode = { id: ID, type, data: { provider: "flux-2-pro", name: "Kira", description: "a tall woman", ...data } }
      const id = buildPayload(node, "job", {}, "usage", { nodes: [node], edges: [], nodeStates: {} }).modelIdentifier!
      expect(estimated([node], [])).toBe(STATIC_CREDIT_COSTS[id])
    }
  })
})
