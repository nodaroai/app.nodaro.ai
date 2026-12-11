/**
 * GET /v1/admin/llm-models where provider details are hidden
 * (HIDE_PROVIDER_DETAILS, lib/provider-details.ts): the rung that prices a call
 * by the lane serving it (`premium-direct`) is left out of every feature and of
 * the averages, and every price is what a call is charged, never the price
 * list's own price before the markup (ee/billing/charged-price-entry.ts).
 * Unset, the answer is the one served before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { LLM_CREDIT_RUNGS, LLM_FEATURE_DEFAULTS, LLM_MODELS, llmCreditIdForRung } from "@nodaro/shared/llm-models"

const h = vi.hoisted(() => ({ rows: [] as { model_identifier: string; credit_cost: number | null; is_enabled: boolean; tier_restriction: null; category: string }[], tableReads: 0 }))

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ in: async () => ({ data: h.rows, error: null }) }) }) },
}))
vi.mock("@/ee/middleware/require-admin.js", () => ({ requireAdmin: async () => {} }))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({ requirePlatformOperator: async () => {} }))
vi.mock("@/ee/billing/credits.js", () => ({
  invalidateModelPricingCache: () => {},
  // Charged at the stored price + 10%, rounded up.
  getChargedPriceTable: async () => {
    h.tableReads += 1
    return { base: () => undefined, charge: (_id: string, base: number) => Math.ceil((base * 110) / 100) }
  },
  chargedPriceTableFrom: (rows: ReadonlyMap<string, number>) => ({ base: (id: string) => rows.get(id), charge: (_id: string, base: number) => base }),
}))

import { adminLlmModelsRoutes } from "../admin-llm-models.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

const FEATURE = Object.keys(LLM_FEATURE_DEFAULTS)[0]!
const PRICES = { economy: 10, standard: 20, premium: 40, "premium-direct": 80 } as const

let app: FastifyInstance

async function answer(hidden: boolean) {
  if (hidden) process.env.HIDE_PROVIDER_DETAILS = "true"
  else delete process.env.HIDE_PROVIDER_DETAILS
  app = Fastify()
  await app.register(adminLlmModelsRoutes)
  await app.ready()
  const res = await app.inject({ method: "GET", url: "/v1/admin/llm-models" })
  expect(res.statusCode).toBe(200)
  return res.json().data as { models: unknown[]; tierCosts: Record<string, number | null>; featureCosts: Record<string, Record<string, number | null>> }
}

beforeEach(() => {
  h.rows = LLM_CREDIT_RUNGS.map((rung) => ({ model_identifier: llmCreditIdForRung(FEATURE, rung), credit_cost: PRICES[rung], is_enabled: true, tier_restriction: null, category: "llm" }))
  h.tableReads = 0
})

afterEach(async () => {
  await app.close()
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
})

describe("GET /v1/admin/llm-models", () => {
  it("unset: every rung, the lane's included, for each feature and on average, at the stored prices", async () => {
    const data = await answer(false)
    expect(Object.keys(data)).toEqual(["models", "tierCosts", "featureCosts"])
    expect(data.featureCosts[FEATURE]).toEqual(PRICES)
    expect(Object.keys(data.featureCosts[FEATURE]!)).toEqual([...LLM_CREDIT_RUNGS])
    expect(data.tierCosts).toEqual(PRICES)
    expect(data.models).toHaveLength(LLM_MODELS.length)
    // The charged prices are never loaded.
    expect(h.tableReads).toBe(0)
  })

  it("hidden: no rung that prices a call by its lane, and every price as a call is charged", async () => {
    const shown = await answer(false)
    await app.close()
    const data = await answer(true)
    const charged = { economy: 11, standard: 22, premium: 44 }
    expect(data.featureCosts[FEATURE]).toEqual(charged)
    expect(data.tierCosts).toEqual(charged)
    for (const costs of Object.values(data.featureCosts)) expect(costs).not.toHaveProperty("premium-direct")
    expect(data.models).toEqual(shown.models)
    expect(JSON.stringify(data)).not.toContain("direct")
  })

  it("hidden: a rung with no stored price is served without one, and left out of the average", async () => {
    h.rows = h.rows.map((row) => (row.model_identifier === llmCreditIdForRung(FEATURE, "standard") ? { ...row, credit_cost: null } : row))
    const data = await answer(true)
    expect(data.featureCosts[FEATURE]).toEqual({ economy: 11, standard: null, premium: 44 })
    expect(data.tierCosts).toEqual({ economy: 11, standard: null, premium: 44 })
  })
})
