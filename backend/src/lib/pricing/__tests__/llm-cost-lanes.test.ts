/**
 * Lane-aware LLM pricing.
 *
 * The same model id bills very differently depending on who served the call —
 * Google's list price for Gemini runs 3.3–4× what KIE resells it for. These
 * tests pin that separation, and the invariant that a model which CAN route
 * direct always has a direct rate row to be costed against.
 */
import { describe, it, expect } from "vitest"
import { LLM_MODELS } from "@nodaro/shared/llm-models"
import {
  LlmRateMissingError,
  calculateLlmCost,
  directRatedModelIds,
  hasLlmRate,
  kieAnsweringModelId,
  llmLaneAddedInputTokens,
  llmLaneStopEstimateAddedInputTokens,
} from "../llm-cost.js"
import { kieInputCheckedWhenUnstated, kieInputUntrusted } from "../../llm/kie-cost.js"

describe("serving lane selects the rate band", () => {
  it("defaults to the KIE band so every pre-existing call site is unchanged", () => {
    const withoutLane = calculateLlmCost("gemini-3.6-flash", { inputTokens: 1000, outputTokens: 500 })
    const explicitKie = calculateLlmCost("gemini-3.6-flash", { inputTokens: 1000, outputTokens: 500 }, "kie")
    // (1000 * 0.45 + 500 * 2.25) / 1e6
    expect(withoutLane).toBeCloseTo(0.001575, 10)
    expect(explicitKie).toBe(withoutLane)
  })

  it("costs the direct lane at Google list price, not KIE's resale", () => {
    // (1000 * 1.50 + 500 * 7.50) / 1e6 = 0.00525
    const direct = calculateLlmCost("gemini-3.6-flash", { inputTokens: 1000, outputTokens: 500 }, "direct")
    expect(direct).toBeCloseTo(0.00525, 10)
  })

  it("costs gemini-3.8-flash at Google's INTRO list price on the direct lane", () => {
    // Direct row is the launch INTRO rate ($0.75/$3.75) running through
    // 2026-12-31; standard $1.50/$7.50 lands 2027-01-01 and this expectation
    // is what will fail if the row is bumped without updating the KIE-vs-direct
    // story. (1000 * 0.75 + 500 * 3.75) / 1e6 = 0.002625
    const direct = calculateLlmCost("gemini-3.8-flash", { inputTokens: 1000, outputTokens: 500 }, "direct")
    expect(direct).toBeCloseTo(0.002625, 10)
    // ...and the KIE resale band is exactly 30% of that intro rate (15% of the
    // standard rate that lands 2027-01-01), which is why this model is
    // registered KIE-first with no `preferDirect`.
    expect(calculateLlmCost("gemini-3.8-flash", { inputTokens: 1000, outputTokens: 500 })).toBeCloseTo(0.0007875, 10)
  })

  it("costs gemini-4-argon at Google's STANDARD list price on the direct lane, not the intro", () => {
    // Pinned to the standard $4/$20 rather than the $2/$10 intro running
    // through 2026-11-30: a six-week promo is too short to trust a remembered
    // bump, and over-reporting during it is the safe direction.
    // (1000 * 4.00 + 500 * 20.00) / 1e6 = 0.014
    expect(calculateLlmCost("gemini-4-argon", { inputTokens: 1000, outputTokens: 500 }, "direct")).toBeCloseTo(0.014, 10)
  })

  it("costs gemini-4-carbon on both lanes: KIE's list price first, Google's STANDARD list price on its fallback", () => {
    // KIE: 160/800 KIE credits per M @ $0.005 = $0.80/$4.00 → (1000 * 0.80 + 500 * 4.00) / 1e6 = 0.0028.
    expect(calculateLlmCost("gemini-4-carbon", { inputTokens: 1000, outputTokens: 500 }, "kie")).toBeCloseTo(0.0028, 10)
    // Direct: Argon's card, pinned to the standard $4/$20 for the same reason → 0.014.
    expect(calculateLlmCost("gemini-4-carbon", { inputTokens: 1000, outputTokens: 500 }, "direct")).toBeCloseTo(0.014, 10)
  })

  it("costs gemini-4-hydrogen on both lanes: KIE's list price first, Google's list price on its fallback", () => {
    // KIE: 120/600 KIE credits per M @ $0.005 = $0.60/$3.00 → (1000 * 0.60 + 500 * 3.00) / 1e6 = 0.0021.
    expect(calculateLlmCost("gemini-4-hydrogen", { inputTokens: 1000, outputTokens: 500 }, "kie")).toBeCloseTo(0.0021, 10)
    // Direct: Google's $1.50/$7.50 (thinking billed as output) → (1000 * 1.50 + 500 * 7.50) / 1e6 = 0.00525.
    expect(calculateLlmCost("gemini-4-hydrogen", { inputTokens: 1000, outputTokens: 500 }, "direct")).toBeCloseTo(0.00525, 10)
  })

  it("costs Neon separately for KIE and native analysis", () => {
    // KIE: 240/1200 KIE credits per M @ $0.005 = $1.20/$6.00 → (1000 * 1.20 + 500 * 6.00) / 1e6 = 0.0042.
    expect(calculateLlmCost("gemini-4-neon", { inputTokens: 1000, outputTokens: 500 }, "kie")).toBeCloseTo(0.0042, 10)
    expect(calculateLlmCost("gemini-4-neon", { inputTokens: 1000, outputTokens: 500 }, "direct")).toBeCloseTo(0.0105, 10)
  })

  it("never prices the direct lane BELOW the aggregator", () => {
    // A direct row cheaper than its KIE row would mean the two bands got
    // swapped — a vendor's own list price is never the discounted one.
    // Equality is legitimate: KIE resells claude-sonnet-4.6 at exactly
    // Anthropic list, with no markdown.
    for (const id of directRatedModelIds()) {
      // A directOnly model (gemini-4-argon) has no KIE row to undercut.
      if (!hasLlmRate(id, "kie")) continue
      const usage = { inputTokens: 10_000, outputTokens: 2_000 }
      expect(
        calculateLlmCost(id, usage, "direct"),
        `${id} direct must not undercut KIE`,
      ).toBeGreaterThanOrEqual(calculateLlmCost(id, usage, "kie"))
    }
  })

  it("prices every Gemini model strictly above KIE on the direct lane", () => {
    // The Gemini gap is the entire reason lane routing is a per-model
    // decision. If a copy-paste ever made these equal, the cost case for
    // KIE-first routing would vanish and nothing else would catch it.
    // gemini-3.7-flash's KIE lane is answered by 3.8 and costed as 3.8 (see
    // the KIE-redirect block below), so its gap is 3.8's.
    for (const id of ["gemini-3-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-3.1-pro"]) {
      const usage = { inputTokens: 10_000, outputTokens: 2_000 }
      expect(
        calculateLlmCost(id, usage, "direct"),
        `${id} direct must exceed KIE`,
      ).toBeGreaterThan(calculateLlmCost(id, usage, "kie"))
    }
  })
})

describe("KIE-redirected models", () => {
  const usage = { inputTokens: 10_000, outputTokens: 2_000 }

  it("costs gemini-3.7-flash's KIE lane exactly as 3.8 — the model that answers it", () => {
    expect(calculateLlmCost("gemini-3.7-flash", usage, "kie")).toBe(calculateLlmCost("gemini-3.8-flash", usage, "kie"))
  })

  it("leaves gemini-3.7-flash's direct lane on its own Google row", () => {
    // Its own direct row, exactly as before the KIE remap.
    expect(calculateLlmCost("gemini-3.7-flash", { inputTokens: 1000, outputTokens: 500 }, "direct")).toBeCloseTo(0.002625, 10)
  })

  it("every model whose KIE lane another model answers is costed on that model's KIE row", () => {
    for (const m of LLM_MODELS.filter((x) => x.kieServedAs)) {
      expect(calculateLlmCost(m.id, usage, "kie"), m.id).toBe(calculateLlmCost(m.kieServedAs!, usage, "kie"))
    }
  })

  it("costs GPT-5.4 and GPT-5.5 exactly as GPT-6.1 Sol, the model that answers them (2026-12-14)", () => {
    for (const id of ["gpt-5.4", "gpt-5.5"]) {
      expect(LLM_MODELS.find((m) => m.id === id)?.kieServedAs, id).toBe("gpt-6.1-sol")
      expect(calculateLlmCost(id, usage, "kie"), id).toBe(calculateLlmCost("gpt-6.1-sol", usage, "kie"))
    }
  })

  it("every id-keyed fact about the KIE lane is the answering model's: the input KIE adds, and whether its input count is billed from", () => {
    for (const m of LLM_MODELS.filter((x) => x.kieServedAs)) {
      const target = m.kieServedAs!
      expect(kieAnsweringModelId(m), m.id).toBe(target)
      expect(kieInputUntrusted(m.id), m.id).toBe(kieInputUntrusted(target))
      expect(kieInputCheckedWhenUnstated(m.id), m.id).toBe(kieInputCheckedWhenUnstated(target))
      for (const effort of [undefined, "none", "low", "high", "max"]) {
        expect(llmLaneAddedInputTokens(m.id, "kie", effort), `${m.id} @ ${effort}`).toBe(llmLaneAddedInputTokens(target, "kie", effort))
        expect(llmLaneStopEstimateAddedInputTokens(m.id, "kie", effort), `${m.id} @ ${effort}`).toBe(llmLaneStopEstimateAddedInputTokens(target, "kie", effort))
      }
    }
    // GPT-6.1 Sol's endpoint reports no input count, so the two it answers are costed from the request's size too.
    expect(kieInputUntrusted("gpt-5.4")).toBe(true)
    expect(kieInputUntrusted("gpt-5.5")).toBe(true)
  })
})

describe("long-context price bands", () => {
  it("uses the base band at or below the threshold", () => {
    // 200_000 input is exactly AT the threshold — still the base band.
    const cost = calculateLlmCost("gemini-3.1-pro", { inputTokens: 200_000, outputTokens: 1_000 }, "direct")
    // (200000 * 2.00 + 1000 * 12.00) / 1e6 = 0.412
    expect(cost).toBeCloseTo(0.412, 10)
  })

  it("steps up to the long-context band once the prompt clears the threshold", () => {
    const cost = calculateLlmCost("gemini-3.1-pro", { inputTokens: 200_001, outputTokens: 1_000 }, "direct")
    // (200001 * 4.00 + 1000 * 18.00) / 1e6 = 0.818004
    expect(cost).toBeCloseTo(0.818004, 10)
  })

  it("never applies a long-context band on the KIE lane (KIE bills one flat rate)", () => {
    const small = calculateLlmCost("gemini-3.1-pro", { inputTokens: 1_000, outputTokens: 0 }, "kie")
    const huge = calculateLlmCost("gemini-3.1-pro", { inputTokens: 1_000_000, outputTokens: 0 }, "kie")
    expect(huge / small).toBeCloseTo(1000, 6)
  })
})

describe("rate-table / registry invariants", () => {
  it("every model declaring directGeminiModel has a direct rate row", () => {
    const directCapable = LLM_MODELS.filter((m) => m.directGeminiModel).map((m) => m.id)
    const rated = new Set(directRatedModelIds())
    // Without this, a newly direct-enabled model would silently fall back to
    // the KIE rate and under-report provider_cost by ~3-4x on every call.
    expect(directCapable.filter((id) => !rated.has(id))).toEqual([])
  })

  it("falls back to the KIE rate rather than $0 when a direct row is missing", () => {
    // gpt-5.2 has no direct row and no direct lane; asking for one must not
    // zero out a real spend.
    const usage = { inputTokens: 1_000, outputTokens: 500 }
    expect(calculateLlmCost("gpt-5.2", usage, "direct")).toBe(calculateLlmCost("gpt-5.2", usage, "kie"))
  })

  it("throws for a model that is in no table at all", () => {
    expect(() => calculateLlmCost("not-a-real-model", { inputTokens: 1_000, outputTokens: 1 }, "direct")).toThrow(LlmRateMissingError)
  })
})

describe("video-analysis tiers can be served direct-only", () => {
  it("every VIDEO_ANALYSIS_TIERS model declares a direct Google lane", async () => {
    const { VIDEO_ANALYSIS_TIERS, getLlmModel } = await import("@nodaro/shared/llm-models")
    // The plugin toolkit pins video-analysis to `requireLane: "direct"` with NO
    // fallback, so a tier pointed at a model without a direct lane is not a
    // degraded run — it is a hard outage on every analysis job.
    for (const [tier, modelId] of Object.entries(VIDEO_ANALYSIS_TIERS)) {
      const model = getLlmModel(modelId)
      expect(model, `${tier} → ${modelId} must resolve`).toBeDefined()
      expect(model!.directGeminiModel, `${tier} → ${modelId} needs a direct lane`).toBeTruthy()
    }
  })

  it("every VIDEO_ANALYSIS_TIERS model has a direct rate row", async () => {
    const { VIDEO_ANALYSIS_TIERS } = await import("@nodaro/shared/llm-models")
    const rated = new Set(directRatedModelIds())
    for (const modelId of Object.values(VIDEO_ANALYSIS_TIERS)) {
      expect(rated.has(modelId), `${modelId} must be costed on the direct band`).toBe(true)
    }
  })
})

describe("direct-Anthropic lane costing", () => {
  it("costs Claude models above the KIE band on the direct lane", () => {
    // Every Claude model with a direct-SDK fallback must have a direct row —
    // otherwise a fallback call silently bills at KIE's resale rate.
    for (const m of LLM_MODELS.filter((x) => x.directFallbackModel)) {
      const usage = { inputTokens: 10_000, outputTokens: 2_000 }
      const kie = calculateLlmCost(m.id, usage, "kie")
      const direct = calculateLlmCost(m.id, usage, "direct")
      expect(direct, `${m.id} needs a direct rate row`).toBeGreaterThanOrEqual(kie)
    }
  })

  it("every model with a direct-SDK fallback has a direct rate row", () => {
    const rated = new Set(directRatedModelIds())
    const missing = LLM_MODELS.filter((m) => m.directFallbackModel && !rated.has(m.id)).map((m) => m.id)
    expect(missing).toEqual([])
  })

  it("prices claude-opus-5 at Anthropic list on the direct lane", () => {
    // (10000 * 5.00 + 2000 * 25.00) / 1e6 = 0.10
    expect(calculateLlmCost("claude-opus-5", { inputTokens: 10_000, outputTokens: 2_000 }, "direct"))
      .toBeCloseTo(0.10, 10)
  })
})

describe("Claude Haiku 5.5 direct-lane row (Anthropic list, 2026-10-10) — two rate cards by prompt length", () => {
  it("costs $0.10/$0.50 per M up to a 100k-token prompt", () => {
    // (100_000 * 0.10 + 10_000 * 0.50) / 1e6 = 0.015
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 100_000, outputTokens: 10_000 }, "direct")).toBeCloseTo(0.015, 10)
  })

  it("costs $0.50/$2.50 per M for the WHOLE call once the prompt passes 100k", () => {
    // (100_001 * 0.50 + 10_000 * 2.50) / 1e6 = 0.0750005
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 100_001, outputTokens: 10_000 }, "direct")).toBeCloseTo(0.0750005, 10)
  })

  it("counts cached prompt tokens toward the 100k threshold", () => {
    // 60k uncached + 50k cache-read = a 110k prompt → the long card:
    // (60_000 + 50_000 * 0.1) * 0.50 / 1e6 = 0.0325
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 60_000, outputTokens: 0, cacheReadTokens: 50_000 }, "direct")).toBeCloseTo(0.0325, 10)
  })

  it("the KIE lane keeps its one flat band at the same prompt length", () => {
    // (150_000 * 0.06 + 10_000 * 0.30) / 1e6 = 0.012
    expect(calculateLlmCost("claude-haiku-5.5", { inputTokens: 150_000, outputTokens: 10_000 }, "kie")).toBeCloseTo(0.012, 10)
  })
})

describe("Claude 5.5 direct-lane rows (Anthropic list, verified 2026-10-08)", () => {
  it("costs Sonnet 5.5 at $2/$10 and Opus 5.5 at $4/$20 per M on the direct lane", () => {
    expect(calculateLlmCost("claude-sonnet-5.5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }, "direct")).toBeCloseTo(12, 10)
    expect(calculateLlmCost("claude-opus-5.5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }, "direct")).toBeCloseTo(24, 10)
  })
})
