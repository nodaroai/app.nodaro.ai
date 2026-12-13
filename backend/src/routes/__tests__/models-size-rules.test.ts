import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

/**
 * GET /v1/models — the size rules of a capability sheet: the sizes a ratio
 * renders (`resolutionsByAspectRatio`), the one size a transparent background
 * renders at (`transparentResolution`) and whether a background setting is
 * taken only at that size (`backgroundOnlyAtTransparentResolution`). Each is
 * served exactly as the catalog declares it, on the models that declare it,
 * and left out everywhere else, so a client that reads only the SDK knows
 * that GPT Image 2.5 renders 27:16, 16:27, 9:8 and 8:9 at 1K only, and that
 * GPT Image 2 renders every ratio it offers at every size. The reference task
 * types a model takes (`referenceTaskTypes`, Seedance 2.5) and the size a
 * request naming none lands on (`defaultResolution`) follow the same rule.
 */

// Not about prices or marks: both read the database, which this test has none of.
vi.mock("../../lib/pricing/charged-prices.js", () => ({
  loadChargedPrices: async () => ({ credits: () => undefined, rate: () => undefined }),
}))
vi.mock("../../lib/maker-logos.js", () => ({ makerLogoUrls: async () => new Map() }))
vi.mock("../../lib/supabase.js", () => ({
  supabase: { from: () => ({ select: async () => ({ data: [], error: null }) }) },
}))

const { modelsRoutes } = await import("../models.js")

interface ServedModel {
  id: string
  referenceTaskTypes?: string[]
  resolutions?: string[]
  defaultResolution?: string
  resolutionsByAspectRatio?: Record<string, string[]>
  transparentResolution?: string
  backgroundOnlyAtTransparentResolution?: true
}

let app: FastifyInstance
let served: ServedModel[]

beforeAll(async () => {
  app = Fastify({ logger: false })
  await app.register(modelsRoutes)
  await app.ready()
  const res = await app.inject({ method: "GET", url: "/v1/models" })
  expect(res.statusCode).toBe(200)
  const body = res.json() as { sections: { families: { models: ServedModel[] }[] }[] }
  served = body.sections.flatMap((s) => s.families.flatMap((f) => f.models))
})

afterAll(async () => {
  await app.close()
})

const byId = (id: string) => {
  const m = served.find((x) => x.id === id)
  if (!m) throw new Error(`${id} is not listed`)
  return m
}

const GPT_IMAGE_2_5 = ["gpt-image-2-5-flare", "gpt-image-2-5-sunburst", "gpt-image-2-5-flare-i2i", "gpt-image-2-5-sunburst-i2i"]
const GPT_IMAGE_2_6_TRANSPARENT_1K = ["gpt-image-2-6-flare", "gpt-image-2-6-sunburst", "gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i"]

describe("GET /v1/models — the sizes a ratio renders", () => {
  it.each(GPT_IMAGE_2_5)("%s renders 27:16, 16:27, 9:8 and 8:9 at 1K only", (id) => {
    const m = byId(id)
    expect(m.resolutionsByAspectRatio).toEqual({ "27:16": ["1K"], "16:27": ["1K"], "9:8": ["1K"], "8:9": ["1K"] })
    expect(m.resolutions).toEqual(["1K", "2K", "4K"])
  })

  it.each(["gpt-image-2", "gpt-image-2-i2i"])("%s carries no size rule: every ratio renders 1K, 2K and 4K", (id) => {
    const m = byId(id)
    expect(m).not.toHaveProperty("resolutionsByAspectRatio")
    expect(m.resolutions).toEqual(["1K", "2K", "4K"])
  })

  it("GPT Image 2's edit is served its six ratios, not the wider set 'auto' may resolve to", () => {
    // `autoAspectRatios` is read only where "auto" is resolved from a photo:
    // a client offers exactly the ratios it offered before.
    const m = byId("gpt-image-2-i2i") as ServedModel & { aspectRatios?: string[] }
    expect(MODEL_CATALOG["gpt-image-2-i2i"]?.autoAspectRatios).toBeDefined()
    expect(m.aspectRatios).toEqual(["auto", "1:1", "16:9", "9:16", "4:3", "3:4"])
    for (const model of served) expect(model, model.id).not.toHaveProperty("autoAspectRatios")
  })

  it("is served exactly as the catalog declares it, and left out on every other model", () => {
    expect(served.length).toBeGreaterThan(50)
    const carrying = served.filter((m) => m.resolutionsByAspectRatio !== undefined).map((m) => m.id)
    expect(carrying.sort()).toEqual(
      served.filter((m) => MODEL_CATALOG[m.id]?.resolutionsByAspectRatio !== undefined).map((m) => m.id).sort(),
    )
    expect(carrying).toEqual(expect.arrayContaining(GPT_IMAGE_2_5))
    for (const m of served) {
      const declared = MODEL_CATALOG[m.id]?.resolutionsByAspectRatio
      if (declared) expect(m.resolutionsByAspectRatio, m.id).toEqual(declared)
      else expect(m, m.id).not.toHaveProperty("resolutionsByAspectRatio")
    }
  })

  it("a model with no such rule (GPT Image 2.6, Nano Banana Pro) carries no field", () => {
    for (const id of ["gpt-image-2-6-flare", "gpt-image-2-6-flare-i2i", "nano-banana-pro"]) {
      expect(byId(id), id).not.toHaveProperty("resolutionsByAspectRatio")
    }
  })
})

describe("GET /v1/models — the transparent background's size", () => {
  it.each([...GPT_IMAGE_2_5, ...GPT_IMAGE_2_6_TRANSPARENT_1K])("%s renders a transparent background at 1K", (id) => {
    expect(byId(id).transparentResolution).toBe("1K")
  })

  it("GPT Image 2.5 takes a background setting only at that size; GPT Image 2.6 at every size", () => {
    for (const id of GPT_IMAGE_2_5) expect(byId(id).backgroundOnlyAtTransparentResolution, id).toBe(true)
    for (const id of GPT_IMAGE_2_6_TRANSPARENT_1K) expect(byId(id), id).not.toHaveProperty("backgroundOnlyAtTransparentResolution")
  })

  it("both are served exactly as the catalog declares them, and left out on every other model", () => {
    for (const m of served) {
      const entry = MODEL_CATALOG[m.id]
      if (entry?.transparentResolution !== undefined) expect(m.transparentResolution, m.id).toBe(entry.transparentResolution)
      else expect(m, m.id).not.toHaveProperty("transparentResolution")
      if (entry?.backgroundOnlyAtTransparentResolution) expect(m.backgroundOnlyAtTransparentResolution, m.id).toBe(true)
      else expect(m, m.id).not.toHaveProperty("backgroundOnlyAtTransparentResolution")
    }
  })
})

describe("GET /v1/models — the reference task types a model takes", () => {
  it("Seedance 2.5 lists reference, edit and extend", () => {
    expect(byId("seedance-2-5").referenceTaskTypes).toEqual(["reference", "edit", "extend"])
  })

  it("is served exactly as the catalog declares it, and left out on every other model", () => {
    const carrying = served.filter((m) => m.referenceTaskTypes !== undefined).map((m) => m.id)
    expect(carrying.sort()).toEqual(
      served.filter((m) => (MODEL_CATALOG[m.id]?.referenceTaskTypes?.length ?? 0) > 0).map((m) => m.id).sort(),
    )
    expect(byId("seedance-2")).not.toHaveProperty("referenceTaskTypes")
    for (const m of served) {
      const declared = MODEL_CATALOG[m.id]?.referenceTaskTypes
      if (declared?.length) expect(m.referenceTaskTypes, m.id).toEqual([...declared])
      else expect(m, m.id).not.toHaveProperty("referenceTaskTypes")
    }
  })
})

describe("GET /v1/models — the size a request naming none lands on", () => {
  it.each([
    ["flux-3-klein", "1K"],
    ["flux-3-klein-i2i", "1K"],
    ["seedream-5-5", "2K"],
    ["seedream-5-5-i2i", "2K"],
    ["minimax-h3-image", "2K"],
    ["minimax-h3-image-i2i", "2K"],
    ["pixverse-v6-max", "720p"],
  ])("%s declares %s, one of the sizes it lists", (id, size) => {
    const m = byId(id)
    expect(m.defaultResolution).toBe(size)
    expect(m.resolutions).toContain(size)
  })

  it("is served exactly as the catalog declares it, and left out on every other model", () => {
    const carrying = served.filter((m) => m.defaultResolution !== undefined).map((m) => m.id)
    expect(carrying.sort()).toEqual(
      served.filter((m) => MODEL_CATALOG[m.id]?.defaultResolution !== undefined).map((m) => m.id).sort(),
    )
    for (const m of served) {
      const declared = MODEL_CATALOG[m.id]?.defaultResolution
      if (declared !== undefined) expect(m.defaultResolution, m.id).toBe(declared)
      else expect(m, m.id).not.toHaveProperty("defaultResolution")
    }
  })

  it("is never derived: a Flux 2 model, whose size menu snaps to a mid default, declares none", () => {
    expect(byId("flux-2-pro")).not.toHaveProperty("defaultResolution")
    expect(byId("nano-banana-pro")).not.toHaveProperty("defaultResolution")
  })
})
