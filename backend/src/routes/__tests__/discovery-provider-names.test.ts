// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * GET /v1/models and GET /v1/nodes on a deployment that hides its provider
 * details (`HIDE_PROVIDER_DETAILS`, lib/discovery-text.ts): no word they serve
 * names a provider — a model's label, description, prompt tips and price
 * notes, a recommendation, a node's label, description and rate note — and a
 * phrase that only said where a model runs is gone rather than reading "via
 * the provider". Ids stay ids. With the variable unset both answer byte for
 * byte what they answered before.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

// Not about prices or marks: both read the database, which this test has none of.
vi.mock("../../lib/pricing/charged-prices.js", () => ({
  loadChargedPrices: async () => ({ credits: () => undefined, rate: () => undefined }),
}))
vi.mock("../../lib/maker-logos.js", () => ({ makerLogoUrls: async () => new Map() }))
vi.mock("../../lib/supabase.js", () => ({
  supabase: { from: () => ({ select: async () => ({ data: [], error: null }) }) },
}))

const { modelsRoutes } = await import("../models.js")
const { nodesRoutes } = await import("../nodes.js")
const { replaceProviderNames } = await import("../../lib/provider-names.js")
const { getEnrichedRegistry } = await import("../../lib/node-registry.js")

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
let app: FastifyInstance

beforeAll(async () => {
  app = Fastify({ logger: false })
  await app.register(modelsRoutes)
  await app.register(async (instance) => nodesRoutes(instance))
  await app.ready()
})

afterAll(async () => {
  await app.close()
})

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

async function body(url: string): Promise<string> {
  const res = await app.inject({ method: "GET", url })
  expect(res.statusCode).toBe(200)
  return res.body
}

interface ServedModel {
  id: string
  label: string
  description: string
}
function models(text: string): ServedModel[] {
  const parsed = JSON.parse(text) as { sections: { families: { models: ServedModel[] }[] }[] }
  return parsed.sections.flatMap((s) => s.families.flatMap((f) => f.models))
}

interface ServedNode {
  type: string
  description: string
}
function nodes(text: string): ServedNode[] {
  return (JSON.parse(text) as { data: ServedNode[] }).data
}

const URLS = ["/v1/models", "/v1/models?kind=video", "/v1/nodes", "/v1/nodes/audio-separation", "/v1/nodes/video-sfx"]

describe("with the variable unset", () => {
  it("serves the catalog's and the registry's own words", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const listed = models(await body("/v1/models"))
    for (const m of listed) {
      expect(m.label).toBe(MODEL_CATALOG[m.id]!.label)
      expect(m.description).toBe(MODEL_CATALOG[m.id]!.description)
    }
    const registry = new Map(getEnrichedRegistry().map((n) => [n.type, n.description]))
    for (const n of nodes(await body("/v1/nodes"))) {
      if (n.type === "web-scrape") continue // its sources follow the deployment (nodes-web-scrape-description.test.ts)
      expect(n.description).toBe(registry.get(n.type))
    }
  })

  it("answers the same bytes whether the variable is unset, false or 0", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const unset = await Promise.all(URLS.map(body))
    for (const value of ["false", "0"]) {
      process.env.HIDE_PROVIDER_DETAILS = value
      expect(await Promise.all(URLS.map(body))).toEqual(unset)
    }
  })
})

describe("where the details are hidden", () => {
  it("no answer names a provider outside an id", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    for (const url of URLS) {
      const text = await body(url)
      expect(replaceProviderNames(text), url).toBe(text)
      expect(text, url).not.toMatch(/\b(?:via|through)\s+the provider\b|\(the provider\)/i)
    }
  })

  it("drops the phrase and keeps the rest of the sentence, and every id", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const listed = models(await body("/v1/models"))
    expect(listed.find((m) => m.id === "runway-kie")).toMatchObject({ label: "Runway", description: "Runway Gen-3. 5/10s at 720p/1080p." })
    const separation = (JSON.parse(await body("/v1/nodes/audio-separation")) as { data: ServedNode }).data
    expect(separation.description).toContain("full stems (drums, bass, other, guitar, piano), using Demucs. Works on any uploaded")
    const sfx = (JSON.parse(await body("/v1/nodes/video-sfx")) as { data: ServedNode }).data
    expect(sfx.description).toContain("for a video clip using mmaudio, or (`provider` seed-audio-1-5-v2a)")
    expect(sfx.description).toContain("`replicate-mmaudio:<bucket>s`")
  })

  it("changes only words: the same models, nodes and figures as with the variable unset", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const before = await Promise.all(URLS.map(body))
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const after = await Promise.all(URLS.map(body))
    const withoutWords = (text: string): unknown =>
      JSON.parse(text, (key, value) => (["label", "description", "note", "intent", "promptTips"].includes(key) ? undefined : value))
    for (let i = 0; i < URLS.length; i++) expect(withoutWords(after[i]!), URLS[i]).toEqual(withoutWords(before[i]!))
  })
})
