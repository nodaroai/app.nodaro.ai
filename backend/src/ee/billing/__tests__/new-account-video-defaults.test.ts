// @test-watches frontend/src/types/nodes.ts frontend/src/nodes/** packages/shared/src/** packages/prompts/src/** backend/src/ee/billing/docs-price-settings.json
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { resolve } from "node:path"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { lowestResolution } from "@nodaro/shared/free-video-limits"
import { uiResolutionFill } from "@nodaro/shared/video"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * A brand-new account can afford every video it meets first. The welcome
 * grant is `TIER_CREDITS.free`; the Generate Video node's defaults (read from
 * NODE_DEFINITIONS itself) and each product's first video setting
 * (`NEW_ACCOUNT_VIDEO_DEFAULTS`) are priced the way `/v1/generate-video`
 * prices them — its pre-checks, its own model resolver and its computed cost —
 * and charged through `statedPrices()`, the price the account pays. A default
 * that costs more than the grant fails here, before an account meets it.
 */

vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit", "in", "is", "not", "gt", "lt"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
// Route modules that reach the queue must not open a Redis connection.
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: vi.fn() }, redis: {} }))
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => true,
}))
// The route's base cost is the price table's row for the id it resolves (the
// database holds the same row, seeded by migration); what it adds on top is
// what this guard reads from `computeCredits`.
vi.mock("../credits.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../credits.js")>()
  return {
    ...actual,
    getModelCreditBaseCost: async (id: string) => {
      const row = actual.STATIC_CREDIT_COSTS[id]
      if (typeof row !== "number") throw new Error(`no price row for ${id}`)
      return { creditCost: row }
    },
  }
})

import { STATIC_CREDIT_COSTS } from "../credits.js"
import { statedPrices } from "../stated-prices.js"
import { TIER_CREDITS } from "../stripe-config.js"
import { NEW_ACCOUNT_VIDEO_DEFAULTS, NEW_ACCOUNT_VIDEO_EXEMPT } from "../new-account-video-defaults.js"
import { generateVideoPricing } from "../../../routes/generate-video.js"
import { parseNodeDefinitions, type NodeDef } from "../../../../scripts/lib/gen-skills/parse-node-definitions.js"

const NODES_TS = resolve(__dirname, "../../../../../frontend/src/types/nodes.ts")

let definitions: NodeDef[]
let app: FastifyInstance

beforeAll(async () => {
  definitions = parseNodeDefinitions(NODES_TS)
  app = Fastify({ logger: false })
  app.post("/price", { preHandler: [...generateVideoPricing.prechecks] }, async (req) => {
    const identifier = generateVideoPricing.modelResolver(req)
    const computed = await generateVideoPricing.opts!.computeCredits!(req.body, req)
    return { identifier, computed }
  })
  await app.ready()
}, scaledTimeout(30_000))
afterAll(async () => {
  await app?.close()
})

/** What a run of this body is charged: the id the route resolves, charged as the account pays it. */
async function charged(body: Record<string, unknown>): Promise<{ identifier: string; credits: number }> {
  const res = await app.inject({ method: "POST", url: "/price", payload: { prompt: "a new account's first video", ...body } })
  expect(res.statusCode, res.body).toBe(200)
  const { identifier, computed } = res.json() as { identifier: string; computed: number }
  // Nothing on top of the id's own row (no reference video, loop trim or voiced audio step):
  // the id alone is the price. A default that gains an add-on must be priced with it here.
  expect(computed, `${identifier}: the route adds to the row`).toBe(STATIC_CREDIT_COSTS[identifier])
  const credits = statedPrices().credits(identifier)
  expect(credits, `${identifier} is priced`).toBeDefined()
  return { identifier, credits: credits! }
}

/** What each surface's first video is charged today. A reprice moves these on purpose. */
const TODAYS_FIGURES: Record<string, { identifier: string; credits: number }> = {
  "Create Video": { identifier: "seedance-2-fast:4s:480p", credits: 128 },
  "Studio shot": { identifier: "seedance-2-5-flash:4s:480p", credits: 209 },
  "Studio emotion clip": { identifier: "seedance-2-fast:4s:480p", credits: 128 },
}

describe("a new account can afford every video it meets first", () => {
  it("the welcome grant is what this guard holds them to", () => {
    expect(TIER_CREDITS.free).toBe(300)
  })

  it("the Generate Video node's defaults, sent as the node sends them", async () => {
    const defaults = definitions.find((d) => d.type === "generate-video")?.defaultData as { provider?: string; duration?: number; resolution?: string }
    expect(defaults?.provider, "the node names a default model").toBeTruthy()
    const body = {
      provider: defaults.provider,
      duration: defaults.duration,
      // A node that stores no size sends the one its menu shows, never none (a request naming none pays the model's own default).
      resolution: defaults.resolution ?? uiResolutionFill(defaults.provider!),
    }
    const { identifier, credits } = await charged(body)
    expect({ identifier, credits }).toEqual({ identifier: "seedance-2-fast:4s:480p", credits: 128 })
    expect(credits).toBeLessThanOrEqual(TIER_CREDITS.free)
  })

  it.each(NEW_ACCOUNT_VIDEO_DEFAULTS.map((d) => [d.surface, d] as const))("%s", async (_surface, d) => {
    const entry = MODEL_CATALOG[d.model]
    expect(entry, `${d.model} is a catalog model`).toBeDefined()
    expect(entry!.durations, `${d.model} renders ${d.seconds} s`).toContain(d.seconds)
    const resolution = d.resolution === "lowest" ? lowestResolution(entry!) : d.resolution
    expect(entry!.resolutions, `${d.model} renders ${resolution}`).toContain(resolution)
    const { credits } = await charged({ provider: d.model, duration: d.seconds, resolution })
    expect(credits, `${d.surface} at ${credits} credits`).toBeLessThanOrEqual(TIER_CREDITS.free)
  })

  it("today's figures, per surface", async () => {
    const figures: Record<string, { identifier: string; credits: number }> = {}
    for (const d of NEW_ACCOUNT_VIDEO_DEFAULTS) {
      const resolution = d.resolution === "lowest" ? lowestResolution(MODEL_CATALOG[d.model]!) : d.resolution
      figures[d.surface] = await charged({ provider: d.model, duration: d.seconds, resolution })
    }
    expect(figures).toEqual(TODAYS_FIGURES)
  })

  it("each exemption says why, and a node it names exists", () => {
    const types = new Set(definitions.map((d) => d.type))
    for (const e of NEW_ACCOUNT_VIDEO_EXEMPT) {
      expect(e.reason.length, e.id).toBeGreaterThan(20)
      if (e.kind === "node") expect(types.has(e.id), `${e.id} is a node type`).toBe(true)
    }
    // Generate Video is priced above, never exempt.
    expect(NEW_ACCOUNT_VIDEO_EXEMPT.map((e) => e.id)).not.toContain("generate-video")
  })
})
