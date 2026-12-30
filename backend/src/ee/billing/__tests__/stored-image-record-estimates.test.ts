// @test-units-by-name prices only the Upload Image and Generate Image nodes it builds by name
/**
 * The estimate of an edit priced by its source picture's size reads that size
 * from no workflow's own data (decided 2026-12-29). (A masked edit and an
 * image upscale still read the size a wired node states where the server has
 * answered none; they are not this file's subject.) A `storedImage`, or any other size a node carries, is whatever
 * its writer put there, and a listed price or a runner's balance check
 * describes a run whose first picture may not be the one on the canvas. The
 * estimates the server makes are handed no lookup of stored files' sizes, so
 * an edit on Auto priced by its source is quoted at the larger size on every
 * one of them: a published app's, template's or component's listing, the
 * figure a presentation and an API token's schema show, and the balance check
 * of a run. The editor asks the server for the size by address; a size
 * written into the workflow moves its estimate no more than theirs.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { settings } = vi.hoisted(() => ({ settings: { cost_markup_percent: 0, service_margin_percent: {} as Record<string, number> } }))

// No model_pricing rows: every price falls back to STATIC_CREDIT_COSTS.
function modelPricingQuery() {
  const query = {
    select: () => query,
    order: () => query,
    eq: () => query,
    single: async () => ({ data: null, error: { code: "PGRST116" } }),
    range: async () => ({ data: [], error: null }),
  }
  return query
}
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "model_pricing") throw new Error(`unexpected table ${table}`)
      return modelPricingQuery()
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => settings }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/config.js")>()
  return { ...orig, hasCredits: () => true }
})

import { firstSentImageSize } from "@nodaro/shared/workflow"
import { serverRunsOf } from "../../../services/workflow-engine/video-run-start.js"
import {
  STATIC_CREDIT_COSTS,
  estimateRunSetFigures,
  estimateWorkflowCredits,
  estimateWorkflowCreditsDetailed,
  estimateWorkflowListingCredits,
  getNodeModelIdentifier,
  imageNodeGraphFacts,
  invalidateModelPricingCache,
} from "../credits.js"

const PHOTO = "https://media.nodaro.ai/sample.png"
const SMALL = { url: PHOTO, width: 1024, height: 768 }
const TWO_K = STATIC_CREDIT_COSTS["ideogram-4-6-dev-i2i:2K"]
const FOUR_K = STATIC_CREDIT_COSTS["ideogram-4-6-dev-i2i:4K"]

type Node = { id: string; type: string; data: Record<string, unknown> }
const gen = (): Node => ({ id: "gen", type: "generate-image", data: { prompt: "the same poster in snow", provider: "ideogram-4-6-dev", resolution: "2K" } })
const edges = [{ id: "e", source: "up", target: "gen", targetHandle: "references" }]
/** The author's sample, or a record written by hand: a small size, wherever a record can sit. */
const SOURCES: ReadonlyArray<readonly [string, Node]> = [
  ["a fresh upload, exposed as the app's input", { id: "up", type: "upload-image", data: { url: PHOTO, r2Url: PHOTO, presentationInput: true, metadata: { width: 1024, height: 768 }, generatedResults: [{ url: PHOTO, jobId: "upload-1", storedImage: SMALL }], activeResultIndex: 0 } }],
  ["a Library picture, exposed as the app's input", { id: "up", type: "upload-image", data: { url: PHOTO, r2Url: PHOTO, presentationInput: true, assetId: "asset-1", storedImage: SMALL } }],
  ["an upload that is no input", { id: "up", type: "upload-image", data: { url: PHOTO, r2Url: PHOTO, storedImage: SMALL, generatedResults: [{ url: PHOTO, storedImage: SMALL }] } }],
  ["a picture another node made", { id: "up", type: "modify-image", data: { generatedImageUrl: PHOTO, generatedResults: [{ url: PHOTO, jobId: "job-0", storedImage: SMALL }], activeResultIndex: 0 } }],
]

beforeEach(() => {
  settings.cost_markup_percent = 0
  settings.service_margin_percent = {}
  invalidateModelPricingCache()
})

describe("a size written into a workflow never lowers an estimate", () => {
  it("the two sizes have different prices, so a lowered estimate would show", () => {
    expect(TWO_K).toBeGreaterThan(0)
    expect(FOUR_K).toBeGreaterThan(TWO_K)
  })

  describe.each(SOURCES)("%s", (_name, source) => {
    const nodes = [source, gen()]
    /** What the edit alone is listed at: the whole figure less the source's own (an upload's is 0). */
    const ofEdit = async (total: number) => total - (source.type === "upload-image" ? 0 : await estimateWorkflowCredits([source], []))

    it("the figure a presentation and an API token's schema show", async () => {
      const detailed = await estimateWorkflowCreditsDetailed(nodes, edges, {})
      expect(detailed.perNode.gen?.credits).toBe(FOUR_K)
      expect(await ofEdit(detailed.credits)).toBe(FOUR_K)
      expect(await ofEdit(await estimateWorkflowCredits(nodes, edges))).toBe(FOUR_K)
    })

    it.each(["app", "template", "component"] as const)("the listing of a published %s", async (publishType) => {
      for (const replaceableMediaNodeIds of [undefined, new Set<string>(), new Set(["up"])]) {
        const listed = await estimateWorkflowListingCredits(nodes, edges, { publishType, ...(replaceableMediaNodeIds ? { replaceableMediaNodeIds } : {}) })
        expect(await ofEdit(listed.preview)).toBe(FOUR_K)
      }
    })

    it("the balance check of a run of the edit", async () => {
      const figures = await estimateRunSetFigures(nodes, edges, new Set(["gen"]))
      expect(figures.credits).toBe(FOUR_K)
    })

    it("the facts the estimate reads carry no first-picture size, with or without the run's set", () => {
      for (const reruns of [undefined, new Set(["gen"]), new Set(["up", "gen"])]) {
        const facts = imageNodeGraphFacts(nodes[1] as never, nodes as never, edges as never, serverRunsOf(nodes as never, edges as never, reruns ?? new Set(["gen"])).itemsOnWire, reruns)
        expect(facts.firstSentImage).toBeUndefined()
        expect(getNodeModelIdentifier(nodes[1] as never, facts as never)).toBe("ideogram-4-6-dev-i2i:4K")
      }
    })

    it("the editor's estimate reads the server's answer for the address, never the size the workflow carries", () => {
      const facts = imageNodeGraphFacts(nodes[1] as never, nodes as never, edges as never, serverRunsOf(nodes as never, edges as never, new Set(["gen"])).itemsOnWire)
      const idWith = (sizeOf: Parameters<typeof firstSentImageSize>[5]) =>
        getNodeModelIdentifier(nodes[1] as never, { ...facts, firstSentImage: firstSentImageSize("gen", nodes[1].data, nodes, edges, undefined, sizeOf) } as never)
      // The file is a 4K one, whatever the workflow says of it.
      expect(idWith((url) => (url === PHOTO ? { width: 3840, height: 2160 } : undefined))).toBe("ideogram-4-6-dev-i2i:4K")
      // Not answered yet, or no lookup at all: the larger size.
      expect(idWith(() => undefined)).toBe("ideogram-4-6-dev-i2i:4K")
      expect(idWith(undefined)).toBe("ideogram-4-6-dev-i2i:4K")
      // The server answered a small file: exact.
      expect(idWith((url) => (url === PHOTO ? { width: 1024, height: 768 } : undefined))).toBe("ideogram-4-6-dev-i2i:2K")
    })
  })
})
