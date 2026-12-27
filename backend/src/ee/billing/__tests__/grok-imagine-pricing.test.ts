// @test-units-by-name prices the node types it names (generate-video, text-to-video, image-to-video, provider)
import { describe, it, expect, vi } from "vitest"

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))

import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { CreditsService, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

/**
 * Grok Imagine (`grok` from text, `grok-i2v` from an image) is priced by the
 * length it renders (6 or 10 s) and its size, on rows both modes share. A run
 * that names no size is priced at the one its mode renders: 720p from text,
 * 480p from an image. Base credits, as the price table holds them.
 */
const ROWS: Record<string, number> = {
  "grok-i2v:6s:480p": 40,
  "grok-i2v:6s:720p": 70,
  "grok-i2v:6s:1080p": 120,
  "grok-i2v:10s:480p": 60,
  "grok-i2v:10s:720p": 120,
  "grok-i2v:10s:1080p": 200,
}
/** Ids from before the size was priced: nothing here builds them, but saved work and older clients still name them. */
const WITHOUT_A_SIZE: Record<string, number> = {
  "grok-i2v": 40,
  "grok-i2v:6s": 40,
  "grok-i2v:10s": 60,
  "grok-i2v:15s": 60,
}

describe("the Grok Imagine rows", () => {
  it("one row per length and size, the ids without a size still priced, and nothing else", () => {
    const rows = Object.fromEntries(Object.entries(STATIC_CREDIT_COSTS).filter(([id]) => id === "grok-i2v" || id.startsWith("grok-i2v:")))
    expect(rows).toEqual({ ...ROWS, ...WITHOUT_A_SIZE })
  })

  it("an id without a size costs what an image run that names none does; 15 s is the 10 s clip it renders", () => {
    expect(WITHOUT_A_SIZE["grok-i2v"]).toBe(ROWS["grok-i2v:6s:480p"])
    expect(WITHOUT_A_SIZE["grok-i2v:6s"]).toBe(ROWS["grok-i2v:6s:480p"])
    expect(WITHOUT_A_SIZE["grok-i2v:10s"]).toBe(ROWS["grok-i2v:10s:480p"])
    expect(WITHOUT_A_SIZE["grok-i2v:15s"]).toBe(ROWS["grok-i2v:10s:480p"])
  })

  it("the model list states the same prices", () => {
    for (const { identifier, credits } of MODEL_CATALOG["grok-i2v"]!.pricing) {
      expect(STATIC_CREDIT_COSTS[identifier], identifier).toBe(credits)
    }
  })

  it("adding seconds costs what a clip of that length and size costs (Grok Extend)", () => {
    for (const seconds of ["6s", "10s"]) {
      for (const size of ["480p", "720p"]) {
        expect(STATIC_CREDIT_COSTS[`grok-extend:${seconds}:${size}`], `${seconds} ${size}`).toBe(ROWS[`grok-i2v:${seconds}:${size}`])
      }
    }
  })
})

describe("a workflow estimate", () => {
  const picture: EstimateNode = { id: "pic", type: "upload-image", data: { url: "https://r2/picture.png" } }
  const wire = (targetHandle: string, source = "pic"): EstimateEdge[] => [{ source, target: "gv", targetHandle }]
  const quote = (type: string, data: Record<string, unknown>, edges: EstimateEdge[] = [], more: EstimateNode[] = [picture]) =>
    CreditsService.estimateWorkflowBaseCredits([{ id: "gv", type, data }, ...more], edges)

  // Which wires bring a picture, and which do not: generate-video-picture-quote.test.ts.
  it("Generate Video names no size: a text run is quoted at 720p, one with a picture at 480p", () => {
    for (const provider of ["grok", "grok-i2v"]) {
      expect(quote("generate-video", { provider }), provider).toBe(70)
      expect(quote("generate-video", { provider, duration: 10 }), provider).toBe(120)
      for (const handle of ["startFrame", "endFrame", "imageReferences"]) {
        expect(quote("generate-video", { provider }, wire(handle)), `${provider} ${handle}`).toBe(40)
        expect(quote("generate-video", { provider, duration: 10 }, wire(handle)), `${provider} ${handle}`).toBe(60)
      }
    }
  })

  it("a size the node names is quoted as named, in both modes; an image run has no 1080p", () => {
    for (const [resolution, six, ten] of [["480p", 40, 60], ["720p", 70, 120]] as const) {
      for (const edges of [[], wire("startFrame")]) {
        expect(quote("generate-video", { provider: "grok-i2v", resolution, duration: 6 }, edges), resolution).toBe(six)
        expect(quote("generate-video", { provider: "grok-i2v", resolution, duration: 10 }, edges), resolution).toBe(ten)
      }
    }
    expect(quote("generate-video", { provider: "grok-i2v", resolution: "1080p" })).toBe(120)
    expect(quote("generate-video", { provider: "grok-i2v", resolution: "1080p" }, wire("startFrame"))).toBe(70)
  })

  it("the older one-mode nodes are quoted in their own mode", () => {
    expect(quote("text-to-video", { provider: "grok" })).toBe(70)
    expect(quote("image-to-video", { provider: "grok-i2v" })).toBe(40)
  })

  it("with no wiring to read, the quote is the text run's, the dearer of the two", () => {
    expect(CreditsService.estimateWorkflowBaseCredits([{ id: "gv", type: "generate-video", data: { provider: "grok-i2v" } }])).toBe(70)
  })

  it("the model a wired Provider sets decides, not the one saved on the node", () => {
    const grok: EstimateNode = { id: "model", type: "provider", data: { category: "video", provider: "grok-i2v" } }
    expect(quote("generate-video", { provider: "seedance-2-fast" }, wire("settings", "model"), [grok])).toBe(70)
    expect(quote("generate-video", { provider: "seedance-2-fast" }, [...wire("settings", "model"), ...wire("startFrame")], [grok, picture])).toBe(40)
  })
})
