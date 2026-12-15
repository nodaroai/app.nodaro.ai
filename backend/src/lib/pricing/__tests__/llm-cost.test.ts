import { describe, it, expect } from "vitest"
import { LLM_MODELS, getLlmModel } from "@nodaro/shared/llm-models"
import { LlmRateMissingError, calculateLlmCost } from "../llm-cost.js"

describe("calculateLlmCost", () => {
  it("calculates cost for gemini-3-flash by model ID string", () => {
    // (1000 * 0.15 + 500 * 0.90) / 1_000_000 = (150 + 450) / 1_000_000 = 0.0006
    const cost = calculateLlmCost("gemini-3-flash", { inputTokens: 1000, outputTokens: 500 })
    expect(cost).toBeCloseTo(0.0006, 10)
  })

  it("calculates cost for claude-sonnet-4.6 by model ID string", () => {
    // (1000 * 3.00 + 500 * 15.00) / 1_000_000 = (3000 + 7500) / 1_000_000 = 0.0105
    const cost = calculateLlmCost("claude-sonnet-4.6", { inputTokens: 1000, outputTokens: 500 })
    expect(cost).toBeCloseTo(0.0105, 10)
  })

  it("calculates cost when model def object is passed directly", () => {
    const model = getLlmModel("gpt-5.2")!
    // (2000 * 2.50 + 1000 * 10.00) / 1_000_000 = (5000 + 10000) / 1_000_000 = 0.015
    const cost = calculateLlmCost(model, { inputTokens: 2000, outputTokens: 1000 })
    expect(cost).toBeCloseTo(0.015, 10)
  })

  it("throws for an unknown model ID — an unpriced model is never costed at $0", () => {
    expect(() => calculateLlmCost("nonexistent-model", { inputTokens: 5000, outputTokens: 5000 })).toThrow(LlmRateMissingError)
  })

  it("returns 0 for zero tokens", () => {
    const cost = calculateLlmCost("claude-opus-4.7", { inputTokens: 0, outputTokens: 0 })
    expect(cost).toBe(0)
  })

  it("handles large token counts (1M input + 1M output for claude-opus-4.7)", () => {
    // (1_000_000 * 1.425 + 1_000_000 * 7.15) / 1_000_000 = 1.425 + 7.15 = 8.575
    const cost = calculateLlmCost("claude-opus-4.7", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    })
    expect(cost).toBeCloseTo(8.575, 10)
  })

  it("handles input-only usage", () => {
    // (10_000 * 0.15) / 1_000_000 = 0.0015
    const cost = calculateLlmCost("gemini-3-flash", { inputTokens: 10_000, outputTokens: 0 })
    expect(cost).toBeCloseTo(0.0015, 10)
  })

  it("handles output-only usage", () => {
    // (10_000 * 0.90) / 1_000_000 = 0.009
    const cost = calculateLlmCost("gemini-3-flash", { inputTokens: 0, outputTokens: 10_000 })
    expect(cost).toBeCloseTo(0.009, 10)
  })

  it("produces consistent results between model ID string and model def object", () => {
    const usage = { inputTokens: 12345, outputTokens: 6789 }
    for (const model of LLM_MODELS) {
      // A directOnly model has no KIE row; cost it on the lane it runs on.
      const lane = model.directOnly ? "direct" : "kie"
      const costById = calculateLlmCost(model.id, usage, lane)
      const costByDef = calculateLlmCost(model, usage, lane)
      expect(costById).toBe(costByDef)
    }
  })

  it("has a rate entry for every model in LLM_MODELS (no silent 0-cost gap)", () => {
    for (const model of LLM_MODELS) {
      // A directOnly model is only ever costed on the direct lane, the one it runs on.
      const cost = calculateLlmCost(model.id, { inputTokens: 1000, outputTokens: 1000 }, model.directOnly ? "direct" : "kie")
      expect(cost, `${model.id} should have a positive computed cost`).toBeGreaterThan(0)
    }
  })

  it("prices gpt-5.6-luna at KIE list rates", () => {
    // (1000 * 0.28 + 500 * 1.68) / 1_000_000 = 0.00112
    expect(calculateLlmCost("gpt-5.6-luna", { inputTokens: 1000, outputTokens: 500 })).toBeCloseTo(0.00112, 10)
  })
  it("prices claude-opus-4.8 at KIE list rates", () => {
    // 1M/1M: 2.00 + 10.00 = 12.00
    expect(calculateLlmCost("claude-opus-4.8", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(12.0, 10)
  })
  it("prices claude-opus-5 at KIE list rates", () => {
    // 1M/1M: 2.00 + 10.00 = 12.00 (400/2000 KIE credits @ $0.005)
    expect(calculateLlmCost("claude-opus-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(12.0, 10)
  })
  it("prices gpt-5.5 at GPT-6.1 Sol's KIE list rates — the model that answers it since 2026-12-14", () => {
    // (1000 * 0.60 + 500 * 3.00) / 1_000_000 = 0.0021
    expect(calculateLlmCost("gpt-5.5", { inputTokens: 1000, outputTokens: 500 })).toBeCloseTo(0.0021, 10)
  })
  it("prices gemini-3.8-flash at KIE list rates", () => {
    // 45/225 KIE credits per M @ $0.005 = $0.225/$1.125.
    // (1000 * 0.225 + 500 * 1.125) / 1_000_000 = 0.0007875
    expect(calculateLlmCost("gemini-3.8-flash", { inputTokens: 1000, outputTokens: 500 })).toBeCloseTo(0.0007875, 10)
  })
  it("carries no KIE row for gemini-4-argon — it is directOnly, so no KIE call is ever costed", () => {
    expect(getLlmModel("gemini-4-argon")?.directOnly).toBe(true)
    expect(() => calculateLlmCost("gemini-4-argon", { inputTokens: 1000, outputTokens: 500 }, "kie")).toThrow(LlmRateMissingError)
  })
  it("prices gpt-6-astra at KIE list rates", () => {
    // 560/2800 KIE credits per M @ $0.005 = $2.80/$14.00. 1M/1M: 2.80 + 14.00 = 16.80
    expect(calculateLlmCost("gpt-6-astra", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(16.8, 10)
  })
  // 2026-10-08 additions — KIE list credits/M × $0.005, as given at add time.
  it.each([
    ["claude-sonnet-5.5", 0.80, 4.00],
    ["claude-opus-5.5", 1.60, 8.00],
    ["gpt-6-luna", 0.03, 0.15],
    ["gpt-6-sol", 0.60, 3.00],
    ["gpt-6.1-sol", 0.60, 3.00],
    ["grok-4.7", 0.80, 2.40],
    ["kimi-k3", 2.40, 12.00],
    ["deepseek-v4.1-flash", 0.12, 0.475],
    // 2026-11-12 additions — KIE list credits/M × $0.005, read that day.
    ["kimi-k3.1-pro", 0.80, 4.00],
    ["gpt-6.1-terra", 0.30, 1.50],
    ["gemini-4-carbon", 0.80, 4.00],
    // 2026-11-16 addition — KIE list credits/M × $0.005, read that day.
    ["gemini-4-hydrogen", 0.60, 3.00],
    // 2026-11-22 additions — KIE list credits/M × $0.005, read that day.
    ["gemini-4-neon", 1.20, 6.00],
    ["gpt-6.2-sol", 0.60, 3.00],
    ["gpt-6.2-astra", 2.40, 12.00],
    // 2026-12-14 addition — KIE list credits/M × $0.005, read that day.
    ["gpt-6.3-astra", 2.40, 12.00],
  ])("prices %s at KIE list rates ($%s / $%s per M)", (id, inUsd, outUsd) => {
    expect(calculateLlmCost(id, { inputTokens: 1_000_000, outputTokens: 0 })).toBeCloseTo(inUsd, 10)
    expect(calculateLlmCost(id, { inputTokens: 0, outputTokens: 1_000_000 })).toBeCloseTo(outUsd, 10)
  })

  it("prices claude-haiku-5.5 at KIE list rates, one flat band", () => {
    // 12/60 KIE credits per M @ $0.005 = $0.06/$0.30, as given 2026-10-10.
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 1_000_000, outputTokens: 0 })).toBeCloseTo(0.06, 10)
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 0, outputTokens: 1_000_000 })).toBeCloseTo(0.30, 10)
    // No step-up on this lane: a 150k prompt costs 150k × the same rate.
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 150_000, outputTokens: 0 })).toBeCloseTo(0.009, 10)
  })

  it("prices gpt-6-astra on ONE flat input band (KIE's cached/cache-write rows are deliberately unmodelled)", () => {
    // KIE bills cached input at 56 and cache writes at 700 credits/M, but this
    // is an OpenAI-shape lane: it reports cached tokens INSIDE the prompt
    // total, so the table carries the uncached band only and callers pass
    // input/output alone. Doubling the prompt must therefore exactly double the
    // input charge — no band switch, no threshold hiding in the row.
    const small = calculateLlmCost("gpt-6-astra", { inputTokens: 100_000, outputTokens: 0 })
    const big = calculateLlmCost("gpt-6-astra", { inputTokens: 200_000, outputTokens: 0 })
    expect(big / small).toBeCloseTo(2, 10)
  })
})

describe("calculateLlmCost — prompt-cache tokens", () => {
  it("bills cache writes at 1.25x and cache reads at 0.10x of the input rate (direct lane)", () => {
    const base = calculateLlmCost("claude-sonnet-5", { inputTokens: 1_000_000, outputTokens: 0 }, "direct")
    const write = calculateLlmCost("claude-sonnet-5", { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }, "direct")
    const read = calculateLlmCost("claude-sonnet-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, "direct")
    expect(base).toBeGreaterThan(0)
    expect(write).toBeCloseTo(base * 1.25, 6)
    expect(read).toBeCloseTo(base * 0.1, 6)
  })

  it("is unchanged for callers that pass only input/output tokens", () => {
    const a = calculateLlmCost("claude-sonnet-5", { inputTokens: 1234, outputTokens: 567 }, "direct")
    const b = calculateLlmCost("claude-sonnet-5", { inputTokens: 1234, outputTokens: 567, cacheWriteTokens: 0, cacheReadTokens: 0 }, "direct")
    expect(a).toBe(b)
  })
})
