import { describe, it, expect, vi } from "vitest"

/**
 * A published app's listed price is a RANGE: "from" the saved settings (the
 * listing as it always was), "up to" the most expensive combination the app's
 * user can choose over the app's exposed fields — the publisher's restricted
 * values (`allowedValues`) where set, else every value the field takes. Each
 * combination is normalized per model the way the run normalizes it
 * (`normalizeNodeModelParams`), so a value one model does not take is priced as
 * what that model would run. Above LISTING_RANGE_MAX_COMBINATIONS the "up to" is
 * found per model by taking each other field at its priciest value.
 */
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { estimateWorkflowListingCredits, estimateWorkflowListingRange, type EstimateNode } from "../credits.js"
import { LISTING_RANGE_MAX_COMBINATIONS } from "../listing-range.js"

const field = (nodeId: string, f: string, allowedValues?: unknown[]) =>
  ({ type: "field", id: `${nodeId}-${f}`, nodeId, field: f, ...(allowedValues ? { allowedValues } : {}) })
const settings = (items: unknown[]) => ({ presentationSettings: { inputItems: items } })
const listing = (nodes: EstimateNode[]) => estimateWorkflowListingCredits(nodes, [], { publishType: "app", replaceableMediaNodeIds: new Set() })
const range = (nodes: EstimateNode[], items: unknown[]) =>
  estimateWorkflowListingRange(nodes, [], { publishType: "app", replaceableMediaNodeIds: new Set(), snapshotSettings: settings(items) })

const gv = (data: Record<string, unknown>): EstimateNode => ({ id: "gv", type: "generate-video", data: { provider: "seedance-2-5", duration: 8, resolution: "480p", ...data } })

describe("estimateWorkflowListingRange", () => {
  it("no exposed field: the ceiling is the floor", async () => {
    const r = await range([gv({})], [])
    expect(r.ceiling).toEqual(r.floor)
    expect(r.floor).toEqual(await listing([gv({})]))
  })

  it("a restricted field: up to its priciest allowed value", async () => {
    const r = await range([gv({})], [field("gv", "resolution", ["480p", "720p"])])
    expect(r.floor).toEqual(await listing([gv({})]))
    expect(r.ceiling.preview).toBe((await listing([gv({ resolution: "720p" })])).preview)
  })

  it("a value the node's model does not take is priced as the model runs it (normalized)", async () => {
    // Seedance 2.5 has no 2k: a run snaps it to its nearest band below 4K, 1080p.
    const r = await range([gv({})], [field("gv", "resolution", ["480p", "2k"])])
    expect(r.ceiling.preview).toBe((await listing([gv({ resolution: "1080p" })])).preview)
  })

  it("a Generate Video node that names no model lists the clip its run makes: an app's, a component's and a template's", async () => {
    const clip = [gv({ provider: "seedance-2-fast", duration: 4, resolution: "480p" })]
    for (const provider of [undefined, null, ""]) for (const publishType of ["app", "component", "template"] as const) {
      const options = { publishType, replaceableMediaNodeIds: new Set<string>() }
      const r = await estimateWorkflowListingRange([gv({ provider, duration: undefined, resolution: undefined })], [], options)
      expect(r, `${publishType} ${provider}`).toEqual(await estimateWorkflowListingRange(clip, [], options))
      expect(r.floor.preview).toBeGreaterThan(0)
    }
  })

  it("a size of Kling 3.0 is priced as the size the app's user gets, whatever quality the publisher saved", async () => {
    const kling = (data: Record<string, unknown>) => gv({ provider: "kling-3.0", duration: 5, ...data })
    const saved = [kling({ resolution: "720P", mode: "std" })]
    const r = await range(saved, [field("gv", "resolution", ["720P", "1080P"])])
    expect(r.floor).toEqual(await listing(saved))
    expect(r.ceiling.preview).toBe((await listing([kling({ resolution: "1080P", mode: "pro" })])).preview)
    expect(r.ceiling.preview).toBeGreaterThan(r.floor.preview)
  })

  it("per allowed model: the model field and a model-dependent field are priced together", async () => {
    const r = await range([gv({})], [field("gv", "provider", ["seedance-2-5", "seedance-2-mini"]), field("gv", "resolution", ["480p", "1080p"])])
    const best = Math.max(
      (await listing([gv({ resolution: "1080p" })])).preview,
      (await listing([gv({ provider: "seedance-2-mini", resolution: "720p" })])).preview, // mini tops out at 720p
    )
    expect(r.ceiling.preview).toBe(best)
  })

  it("past the combination cap, each field is taken at its priciest value (exact for independent nodes)", async () => {
    const clip = (id: string): EstimateNode => ({ id, type: "generate-video", data: { provider: "seedance-2-5", duration: 4, resolution: "480p" } })
    const nodes = [clip("a"), clip("b"), clip("c")]
    const r = await range(nodes, [field("a", "duration"), field("b", "duration"), field("c", "duration")])
    // 3 × 31 durations is far past the cap: the per-field path ran.
    expect(31 ** 3).toBeGreaterThan(LISTING_RANGE_MAX_COMBINATIONS)
    const longest = (await listing([{ id: "a", type: "generate-video", data: { provider: "seedance-2-5", duration: 30, resolution: "480p" } }])).preview
    expect(r.ceiling.preview).toBe(3 * longest)
    expect(r.floor.preview).toBeLessThan(r.ceiling.preview)
  })

  it("a field left as saved takes no room from the values the app offers: a longer clip that only the smaller size renders is found", async () => {
    // Ten seconds at 768P cost more than 1080P, which renders six whatever is asked. 2 x 2 x 4 x 4 x 4 offered values are the most priced one by one; each shape may also be left unset.
    const clip = (data: Record<string, unknown> = {}): EstimateNode => ({ id: "v", type: "generate-video", data: { prompt: "a fox", provider: "hailuo-2.3-pro", resolution: "768P", duration: 6, ...data } })
    const image = (id: string): EstimateNode => ({ id, type: "generate-image", data: { prompt: "a fox", provider: "nano-banana" } })
    const graph = (data?: Record<string, unknown>) => [{ id: "pic", type: "upload-image", data: { url: "https://cdn.example/picture.png" } }, clip(data), image("a"), image("b"), image("c")]
    const wires = [{ source: "pic", target: "v", sourceHandle: "image", targetHandle: "startFrame" }]
    const app = { publishType: "app", replaceableMediaNodeIds: new Set<string>() } as const
    const cost = async (data: Record<string, unknown>) => (await estimateWorkflowListingCredits(graph(data), wires, app)).preview
    expect(await cost({ duration: 10 })).toBeGreaterThan(await cost({ resolution: "1080P", duration: 10 }))
    const shapes = ["1:1", "16:9", "9:16", "4:3"]
    const offered = [field("v", "resolution", ["768P", "1080P"]), field("v", "duration", [6, 10]), ...["a", "b", "c"].map((id) => field(id, "aspectRatio", shapes))]
    expect((await estimateWorkflowListingRange(graph(), wires, { ...app, snapshotSettings: settings(offered) })).ceiling.preview).toBe(await cost({ duration: 10 }))
  })

  it("a toggle is priced both ways", async () => {
    const t2v: EstimateNode = { id: "t", type: "text-to-video", data: { provider: "kling-3.0", duration: 5, sound: false, generateAudio: false } }
    const r = await range([t2v], [field("t", "generateAudio")])
    expect(r.ceiling.preview).toBeGreaterThanOrEqual(r.floor.preview)
  })
})
