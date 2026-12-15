import {
  LLM_MODELS,
  LLM_MODEL_IDS,
  LLM_FEATURE_DEFAULTS,
  DESCRIBE_TO_PICKER_FALLBACK_MODEL,
  DESCRIBE_TO_PICKER_MODELS,
  DESCRIBE_TO_PICKER_WITHHELD_MODELS,
  LLM_STRUCTURED_WITHHELD_MODELS,
  LLM_FEATURE_DEFAULT_EFFORTS,
  defaultReasoningEffort,
  STRUCTURED_VISION_MODELS,
  LLM_REASONING_EFFORTS,
  getLlmModel,
  getLlmTier,
  getLlmModalityCaps,
  VIDEO_ANALYSIS_LLM_MODELS,
  VIDEO_ANALYSIS_TIERS,
  VIDEO_ANALYSIS_LEGACY_MODELS,
  resolveVideoAnalysisModel,
  LLM_NODE_ONLY_MEDIA_MODELS,
  readsMediaOnLlmNodesOnly,
  readsVideoOutsideLlmNodes,
  readsAudioOutsideLlmNodes,
  buildLlmCreditIdentifier,
  resolveLlmCreditId,
  motionGraphicsFeature,
  effectiveReasoningEffort,
  supportsAdvancedMode,
  availableReasoningEfforts,
  LLM_VENDOR_ORDER,
  LLM_VENDOR_LABELS,
  groupLlmModelsByVendor,
  orderedLlmModels,
  PICKABLE_LLM_MODELS,
  pickableLlmModels,
  isLlmModelRetired,
  isLlmModelNoLongerServed,
  llmNoLongerServedMessage,
  REASONING_OUTPUT_FLOOR,
  reasoningOutputFloor,
  llmServesDirect,
  llmTierCreditIds,
  LLM_CREDIT_RUNGS,
  LLM_MODALITY_CAPS,
  LLM_FILE_MODELS,
  llmMaxAttachments,
  LLM_REFERENCE_FILES_MAX,
  LLM_REFERENCE_FILES_MAX_TOTAL_BYTES,
  LLM_REFERENCE_FILES_MAX_PAGES,
  LLM_REFERENCE_FILE_MIME_TYPES,
  llmAcceptsFiles,
  llmFileWire,
  llmSendsSchema,
} from "../llm-models.js"
import type { LlmModelDef, LlmTier, LlmFeature } from "../llm-models.js"
import { PIPELINE_ACCEPTED_SCRIPT_LLMS, PIPELINE_LEGACY_PINNED_SCRIPT_LLMS, PIPELINE_PINNABLE_SCRIPT_LLMS, PipelineConfigSchema } from "../pipeline-types.js"

// The provider-$ per-token rate table and `calculateLlmCost` moved to
// backend/src/lib/pricing/llm-cost.ts (S5) — its tests live in
// backend/src/lib/pricing/__tests__/llm-cost.test.ts. This file covers only
// the NON-monetary model registry (ids, capabilities, tiers, feature
// defaults) that stays in the published package.

/** The registry's expected membership, in order — the single list both the
 *  count guard and the id-order guard below assert against, so a model
 *  addition can never leave one of them stale. */
const EXPECTED_MODEL_IDS = [
  "gemini-3-flash",
  "gemini-3.6-flash",
  "gemini-3.7-flash",
  "gemini-3.8-flash",
  "claude-haiku-4.5",
  "claude-haiku-5.5",
  "claude-sonnet-4.6",
  "gpt-5.2",
  "gemini-3.1-pro",
  "gemini-4-argon",
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-hydrogen",
  "claude-opus-4.7",
  "gpt-5.4",
  "gpt-5.5",
  "gpt-5.6-luna",
  "gpt-5.6-terra",
  "gpt-5.6-sol",
  "gpt-6.3-astra",
  "gpt-6.2-astra",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6-sol",
  "gpt-6.2-sol",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "grok-4.6",
  "grok-4.7",
  "claude-sonnet-5",
  "claude-sonnet-5.5",
  "claude-opus-4.8",
  "claude-opus-5",
  "claude-opus-5.5",
  "claude-fable-5",
  "kimi-k3",
  "kimi-k3.1-pro",
  "deepseek-v4.1-flash",
]

// ---------------------------------------------------------------------------
// LLM_MODELS data integrity
// ---------------------------------------------------------------------------
describe("LLM_MODELS data integrity", () => {
  it("model count matches the enumerated id list", () => {
    // Bound to the id list asserted below rather than a hand-typed number, so
    // the count and the title can never disagree after a model addition.
    expect(LLM_MODELS).toHaveLength(EXPECTED_MODEL_IDS.length)
  })

  it("each model has all required fields", () => {
    const requiredKeys: (keyof LlmModelDef)[] = [
      "id",
      "displayName",
      "tier",
      "kieFormat",
      "kieSlugOrModel",
      "vendor",
      "supportsImages",
      "maxOutputTokens",
    ]

    for (const model of LLM_MODELS) {
      for (const key of requiredKeys) {
        expect(model).toHaveProperty(key)
        expect(model[key]).toBeDefined()
      }
    }
  })

  it("each model id is a non-empty string", () => {
    for (const model of LLM_MODELS) {
      expect(typeof model.id).toBe("string")
      expect(model.id.length).toBeGreaterThan(0)
    }
  })

  it("model ids are unique", () => {
    const ids = LLM_MODELS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("has 9 economy, 8 standard, 21 premium models", () => {
    const tierCounts: Record<LlmTier, number> = { economy: 0, standard: 0, premium: 0 }
    for (const model of LLM_MODELS) {
      tierCounts[model.tier]++
    }
    expect(tierCounts.economy).toBe(9)
    expect(tierCounts.standard).toBe(8)
    expect(tierCounts.premium).toBe(21)
  })

  it("all three kieFormats are represented", () => {
    const formats = new Set(LLM_MODELS.map((m) => m.kieFormat))
    expect(formats).toContain("chat-completions")
    expect(formats).toContain("messages")
    expect(formats).toContain("responses")
  })

  it("every vendor in LLM_VENDOR_ORDER is represented", () => {
    const vendors = new Set(LLM_MODELS.map((m) => m.vendor))
    for (const v of LLM_VENDOR_ORDER) expect(vendors).toContain(v)
    expect(vendors).toContain("anthropic")
    expect(vendors).toContain("google")
    expect(vendors).toContain("openai")
    expect(vendors).toContain("xai")
  })

  it("all models support images", () => {
    for (const model of LLM_MODELS) {
      expect(model.supportsImages).toBe(true)
    }
  })

  it("all models have positive maxOutputTokens", () => {
    for (const model of LLM_MODELS) {
      expect(model.maxOutputTokens).toBeGreaterThan(0)
    }
  })

  // `series` is the product line a person filters by ("Claude", "GPT") — one
  // name per line, so a line never spans two vendors.
  it("every LLM model has a non-empty series", () => {
    const missing = LLM_MODELS.filter((m) => typeof m.series !== "string" || !m.series.trim()).map((m) => m.id)
    expect(missing).toEqual([])
  })

  it("every model of one LLM vendor+series pair is consistent (no series spans two vendors)", () => {
    const vendorsBySeries = new Map<string, Set<string>>()
    for (const m of LLM_MODELS) {
      const vendors = vendorsBySeries.get(m.series) ?? new Set<string>()
      vendors.add(m.vendor)
      vendorsBySeries.set(m.series, vendors)
    }
    const spanning = [...vendorsBySeries].filter(([, v]) => v.size > 1).map(([s, v]) => `${s}: ${[...v].join(", ")}`)
    expect(spanning).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// LLM_MODEL_IDS
// ---------------------------------------------------------------------------
describe("LLM_MODEL_IDS", () => {
  it("matches model ids from LLM_MODELS in same order", () => {
    expect(LLM_MODEL_IDS).toEqual(LLM_MODELS.map((m) => m.id))
  })

  it("contains all expected model ids", () => {
    expect(LLM_MODEL_IDS).toEqual(EXPECTED_MODEL_IDS)
  })
})

// ---------------------------------------------------------------------------
// getLlmModel
// ---------------------------------------------------------------------------
describe("getLlmModel", () => {
  // Dash-alias resolution: wire contracts (PIPELINE_PINNABLE_SCRIPT_LLMS,
  // provider slugs, persisted configs) carry dash forms while LLM_MODELS keys
  // canonical dot ids — getLlmModel must accept both or the film pipeline's
  // own script default throws "Unknown LLM model" at run time.
  it("resolves dash-form aliases to their canonical dot-form models", () => {
    expect(getLlmModel("claude-sonnet-4-6")?.id).toBe("claude-sonnet-4.6")
    expect(getLlmModel("claude-opus-4-7")?.id).toBe("claude-opus-4.7")
    expect(getLlmModel("claude-haiku-4-5")?.id).toBe("claude-haiku-4.5")
  })

  it("resolves every script LLM a pipeline config may name (the film pipeline's pin surface)", () => {
    for (const id of PIPELINE_ACCEPTED_SCRIPT_LLMS) {
      expect(getLlmModel(id), `pinnable script llm ${id} must resolve`).toBeDefined()
    }
  })

  it("Claude Haiku 5.5 is the offered Haiku pin; a saved Haiku 4.5 pin is still accepted", () => {
    expect(PIPELINE_PINNABLE_SCRIPT_LLMS).toContain("claude-haiku-5-5")
    expect(PIPELINE_PINNABLE_SCRIPT_LLMS).not.toContain("claude-haiku-4-5")
    expect(PIPELINE_LEGACY_PINNED_SCRIPT_LLMS).toEqual(["claude-haiku-4-5"])
    expect(getLlmModel("claude-haiku-5-5")?.id).toBe("claude-haiku-5.5")
    for (const id of ["claude-haiku-5-5", "claude-haiku-4-5"] as const) {
      expect(PipelineConfigSchema.safeParse({ script_llm: id }).success, id).toBe(true)
      expect(PipelineConfigSchema.safeParse({ stage_models: { script_llm: id } }).success, `stage ${id}`).toBe(true)
    }
    expect(PipelineConfigSchema.safeParse({ script_llm: "claude-haiku-3" }).success).toBe(false)
  })

  it("resolves provider slugs as historical aliases", () => {
    const dated = LLM_MODELS.find((m) => m.directFallbackModel && m.directFallbackModel !== m.id)
    if (dated) expect(getLlmModel(dated.directFallbackModel!)?.id).toBe(dated.id)
  })

  it("still returns undefined for a genuinely unknown id", () => {
    expect(getLlmModel("claude-sonnet-9-9")).toBeUndefined()
    expect(getLlmModel("not-a-model")).toBeUndefined()
  })

  it('returns model def for "gemini-3-flash"', () => {
    const model = getLlmModel("gemini-3-flash")
    expect(model).toBeDefined()
    expect(model!.id).toBe("gemini-3-flash")
    expect(model!.tier).toBe("economy")
    expect(model!.vendor).toBe("google")
    expect(model!.kieFormat).toBe("chat-completions")
  })

  it('returns model def for "claude-opus-4.7" with directFallbackModel', () => {
    const model = getLlmModel("claude-opus-4.7")
    expect(model).toBeDefined()
    expect(model!.id).toBe("claude-opus-4.7")
    expect(model!.tier).toBe("premium")
    expect(model!.vendor).toBe("anthropic")
    expect(model!.directFallbackModel).toBe("claude-opus-4-7")
  })

  it('returns model def for "claude-haiku-4.5" with directFallbackModel', () => {
    const model = getLlmModel("claude-haiku-4.5")
    expect(model).toBeDefined()
    expect(model!.directFallbackModel).toBe("claude-haiku-4-5-20251001")
  })

  it("returns undefined for unknown model id", () => {
    expect(getLlmModel("nonexistent-model")).toBeUndefined()
  })

  it("returns undefined for empty string", () => {
    expect(getLlmModel("")).toBeUndefined()
  })

  it("returns correct model for every id in LLM_MODEL_IDS", () => {
    for (const id of LLM_MODEL_IDS) {
      const model = getLlmModel(id)
      expect(model).toBeDefined()
      expect(model!.id).toBe(id)
    }
  })
})

// ---------------------------------------------------------------------------
// getLlmTier
// ---------------------------------------------------------------------------
describe("getLlmTier", () => {
  it.each([
    ["gemini-3-flash", "economy"],
    ["claude-haiku-4.5", "economy"],
    ["claude-haiku-5.5", "economy"],
  ] as const)("%s -> %s", (id, expected) => {
    expect(getLlmTier(id)).toBe(expected)
  })

  it.each([
    ["claude-sonnet-4.6", "standard"],
    ["gpt-5.2", "standard"],
  ] as const)("%s -> %s", (id, expected) => {
    expect(getLlmTier(id)).toBe(expected)
  })

  it.each([
    ["gemini-3.1-pro", "premium"],
    ["claude-opus-4.7", "premium"],
    ["gpt-5.4", "premium"],
  ] as const)("%s -> %s", (id, expected) => {
    expect(getLlmTier(id)).toBe(expected)
  })

  it('defaults to "standard" for unknown model id', () => {
    expect(getLlmTier("totally-fake-model")).toBe("standard")
  })

  it('defaults to "standard" for empty string', () => {
    expect(getLlmTier("")).toBe("standard")
  })
})

// ---------------------------------------------------------------------------
// buildLlmCreditIdentifier
// ---------------------------------------------------------------------------
describe("buildLlmCreditIdentifier", () => {
  it("returns bare feature name when no modelId provided", () => {
    expect(buildLlmCreditIdentifier("ai-writer")).toBe("ai-writer")
  })

  it("returns bare feature name when modelId is undefined", () => {
    expect(buildLlmCreditIdentifier("scene-graph-ai", undefined)).toBe("scene-graph-ai")
  })

  it('appends ":economy" for economy-tier models', () => {
    expect(buildLlmCreditIdentifier("ai-writer", "gemini-3-flash")).toBe("ai-writer:economy")
    expect(buildLlmCreditIdentifier("prompt-helper", "claude-haiku-4.5")).toBe(
      "prompt-helper:economy",
    )
  })

  it("returns bare feature name for standard-tier models (backward compat)", () => {
    expect(buildLlmCreditIdentifier("ai-writer", "claude-sonnet-4.6")).toBe("ai-writer")
    expect(buildLlmCreditIdentifier("scene-graph-ai", "gpt-5.2")).toBe("scene-graph-ai")
  })

  it('appends ":premium" for premium-tier models', () => {
    expect(buildLlmCreditIdentifier("scene-graph-ai", "claude-opus-4.7")).toBe(
      "scene-graph-ai:premium",
    )
    expect(buildLlmCreditIdentifier("ai-writer", "gpt-5.4")).toBe("ai-writer:premium")
    expect(buildLlmCreditIdentifier("after-effects", "gemini-3.1-pro")).toBe(
      "after-effects:premium",
    )
  })

  it("treats unknown model as standard tier (no suffix)", () => {
    // getLlmTier defaults to "standard" for unknown models
    expect(buildLlmCreditIdentifier("ai-writer", "fake-model")).toBe("ai-writer")
  })

  it("works with all LLM feature names", () => {
    const features: LlmFeature[] = [
      "ai-writer",
      "llm-chat",
      "prompt-helper",
      "scene-graph-ai",
      "after-effects",
      "motion-graphics",
      "lottie-overlay",
      "3d-title",
      "image-to-text",
      "qa-check",
      "generate-script",
      "translate",
      "image-critic",
    ]

    for (const feature of features) {
      // economy
      const economy = buildLlmCreditIdentifier(feature, "gemini-3-flash")
      expect(economy).toBe(`${feature}:economy`)

      // standard
      const standard = buildLlmCreditIdentifier(feature, "claude-sonnet-4.6")
      expect(standard).toBe(feature)

      // premium
      const premium = buildLlmCreditIdentifier(feature, "claude-opus-4.7")
      expect(premium).toBe(`${feature}:premium`)
    }
  })
})

// ---------------------------------------------------------------------------
// resolveLlmCreditId
// ---------------------------------------------------------------------------
describe("resolveLlmCreditId", () => {
  it("uses llmModel from body when present (economy)", () => {
    expect(resolveLlmCreditId("ai-writer", { llmModel: "gemini-3-flash" })).toBe(
      "ai-writer:economy",
    )
  })

  it("uses llmModel from body when present (standard)", () => {
    expect(resolveLlmCreditId("ai-writer", { llmModel: "claude-sonnet-4.6" })).toBe("ai-writer")
  })

  it("uses llmModel from body when present (premium)", () => {
    expect(resolveLlmCreditId("ai-writer", { llmModel: "claude-opus-4.7" })).toBe(
      "ai-writer:premium",
    )
  })

  it("returns bare feature when body has no llmModel", () => {
    expect(resolveLlmCreditId("ai-writer", { prompt: "hello" })).toBe("ai-writer")
  })

  it("returns bare feature when body is empty object", () => {
    expect(resolveLlmCreditId("prompt-helper", {})).toBe("prompt-helper")
  })

  it("returns bare feature when body is null", () => {
    expect(resolveLlmCreditId("scene-graph-ai", null)).toBe("scene-graph-ai")
  })

  it("returns bare feature when body is undefined", () => {
    expect(resolveLlmCreditId("after-effects", undefined)).toBe("after-effects")
  })

  it("handles body with llmModel set to undefined", () => {
    expect(resolveLlmCreditId("translate", { llmModel: undefined })).toBe("translate")
  })

  it("works across different features", () => {
    const body = { llmModel: "gpt-5.4" }
    expect(resolveLlmCreditId("3d-title", body)).toBe("3d-title:premium")
    expect(resolveLlmCreditId("motion-graphics", body)).toBe("motion-graphics:premium")
    expect(resolveLlmCreditId("lottie-overlay", body)).toBe("lottie-overlay:premium")
  })
})

// ---------------------------------------------------------------------------
// LLM_FEATURE_DEFAULTS
// ---------------------------------------------------------------------------
describe("LLM_FEATURE_DEFAULTS", () => {
  const ALL_FEATURES: LlmFeature[] = [
    "ai-writer",
    "llm-chat",
    "prompt-helper",
    "scene-graph-ai",
    "after-effects",
    "motion-graphics",
    "motion-graphics-lottie",
    "lottie-overlay",
    "3d-title",
    "image-to-text",
    "meta-ads-analysis",
    "describe-to-picker",
    "qa-check",
    "generate-script",
    "translate",
    "image-critic",
    "pick-best-llm",
    "workflow-copilot",
    // Scene3D previz authoring — generate-3d-scene AND edit-3d-scene share it.
    "3d-scene",
    // "Steal the format" — Content Recipe and Content Ideas.
    "content-recipe",
    "content-ideas",
  ]

  it("has entries for all 21 features", () => {
    expect(Object.keys(LLM_FEATURE_DEFAULTS)).toHaveLength(21)
    for (const feature of ALL_FEATURES) {
      expect(LLM_FEATURE_DEFAULTS).toHaveProperty(feature)
    }
  })

  it("all default values are valid model IDs", () => {
    for (const [feature, modelId] of Object.entries(LLM_FEATURE_DEFAULTS)) {
      const model = getLlmModel(modelId)
      expect(model).toBeDefined()
    }
  })

  it('"prompt-helper" defaults to "gemini-3.6-flash" (economy)', () => {
    expect(LLM_FEATURE_DEFAULTS["prompt-helper"]).toBe("gemini-3.6-flash")
    expect(getLlmTier(LLM_FEATURE_DEFAULTS["prompt-helper"])).toBe("economy")
  })

  it('"ai-writer" defaults to "claude-sonnet-5.5" (standard)', () => {
    expect(LLM_FEATURE_DEFAULTS["ai-writer"]).toBe("claude-sonnet-5.5")
    expect(getLlmTier(LLM_FEATURE_DEFAULTS["ai-writer"])).toBe("standard")
  })

  // Decided 2026-10-16: no feature defaults to Sonnet 4.6 any more (it stays
  // pickable). The move keeps the standard tier, so no feature's credit rung
  // changed: a default call with no effort still bills the bare feature id.
  it("no feature defaults to claude-sonnet-4.6; the Sonnet 5.5 defaults bill the same rung", () => {
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("claude-sonnet-4.6")
    expect(getLlmModel("claude-sonnet-4.6")).toBeDefined()
    for (const [feature, model] of Object.entries(LLM_FEATURE_DEFAULTS)) {
      if (model !== "claude-sonnet-5.5") continue
      expect(buildLlmCreditIdentifier(feature, model), feature).toBe(buildLlmCreditIdentifier(feature, "claude-sonnet-4.6"))
      expect(buildLlmCreditIdentifier(feature, model), feature).toBe(feature)
    }
  })

  it('"describe-to-picker" defaults to "gemini-3.8-flash" (economy vision; decided 2026-10-20 from a production cost audit)', () => {
    expect(LLM_FEATURE_DEFAULTS["describe-to-picker"]).toBe("gemini-3.8-flash")
    expect(getLlmTier(LLM_FEATURE_DEFAULTS["describe-to-picker"])).toBe("economy")
    // The default MUST be an accepted analyzer model (vision + structured output, offered by the node).
    expect(DESCRIBE_TO_PICKER_MODELS.map((m) => m.id)).toContain("gemini-3.8-flash")
    // And it bills the cheapest rung on the aggregator: no effort, no direct lane.
    const effort = defaultReasoningEffort("describe-to-picker", undefined)
    expect(effort).toBeUndefined()
    expect(llmServesDirect("gemini-3.8-flash", effort)).toBe(false)
    expect(buildLlmCreditIdentifier("describe-to-picker", "gemini-3.8-flash", effort)).toBe("describe-to-picker:economy")
  })

  it("the describe-to-picker fallback is an accepted analyzer from another vendor, billed on the cheapest rung", () => {
    expect(DESCRIBE_TO_PICKER_FALLBACK_MODEL).toBe("gemini-3.8-flash")
    expect(STRUCTURED_VISION_MODELS.map((m) => m.id)).toContain(DESCRIBE_TO_PICKER_FALLBACK_MODEL)
    expect(getLlmModel(DESCRIBE_TO_PICKER_FALLBACK_MODEL)?.vendor).not.toBe("anthropic")
    expect(buildLlmCreditIdentifier("describe-to-picker", DESCRIBE_TO_PICKER_FALLBACK_MODEL)).toBe("describe-to-picker:economy")
  })

  it('"generate-script" defaults to "gemini-3.6-flash" (economy)', () => {
    expect(LLM_FEATURE_DEFAULTS["generate-script"]).toBe("gemini-3.6-flash")
  })

  it('"qa-check" defaults to "gemini-3.6-flash" (economy)', () => {
    expect(LLM_FEATURE_DEFAULTS["qa-check"]).toBe("gemini-3.6-flash")
    expect(getLlmTier(LLM_FEATURE_DEFAULTS["qa-check"])).toBe("economy")
  })

  it('"translate" defaults to "gemini-3.6-flash" (economy)', () => {
    expect(LLM_FEATURE_DEFAULTS["translate"]).toBe("gemini-3.6-flash")
  })

  it("composition features default to claude-sonnet-5.5", () => {
    const compositionFeatures: LlmFeature[] = [
      "scene-graph-ai",
      "after-effects",
      "motion-graphics",
      "motion-graphics-lottie",
      "lottie-overlay",
      "3d-title",
    ]
    for (const feature of compositionFeatures) {
      expect(LLM_FEATURE_DEFAULTS[feature]).toBe("claude-sonnet-5.5")
    }
  })
})

// ---------------------------------------------------------------------------
// defaultReasoningEffort — a feature's default effort rides its default model
// ---------------------------------------------------------------------------
describe("defaultReasoningEffort", () => {
  it('"describe-to-picker" on Claude Opus 5.5 runs at "high" when named (the 2026-10-09 recipe stays with the model)', () => {
    expect(LLM_FEATURE_DEFAULT_EFFORTS["describe-to-picker"]).toEqual({ model: "claude-opus-5.5", effort: "high" })
    expect(defaultReasoningEffort("describe-to-picker", "claude-opus-5.5")).toBe("high")
  })

  it("names the recipe model by any of its accepted ids", () => {
    // The dash alias getLlmModel resolves to the canonical claude-opus-5.5.
    expect(defaultReasoningEffort("describe-to-picker", "claude-opus-5-5")).toBe("high")
  })

  it("the feature's default model, omitted or named, gets no effort: it is not the recipe's model (decided 2026-10-20)", () => {
    expect(defaultReasoningEffort("describe-to-picker", undefined)).toBeUndefined()
    // An unset model in node data can be "" — the same "use the default" the
    // `llmModel || LLM_FEATURE_DEFAULTS[…]` reads give it.
    expect(defaultReasoningEffort("describe-to-picker", "")).toBeUndefined()
    expect(defaultReasoningEffort("describe-to-picker", LLM_FEATURE_DEFAULTS["describe-to-picker"])).toBeUndefined()
  })

  it("a caller who picked another model and no effort keeps that model's Auto", () => {
    expect(defaultReasoningEffort("describe-to-picker", "gemini-3.8-flash")).toBeUndefined()
    expect(defaultReasoningEffort("describe-to-picker", "claude-opus-5")).toBeUndefined()
  })

  it("a feature with no default effort, or an unknown feature, has none", () => {
    expect(defaultReasoningEffort("llm-chat", undefined)).toBeUndefined()
    expect(defaultReasoningEffort("llm-chat", LLM_FEATURE_DEFAULTS["llm-chat"])).toBeUndefined()
    expect(defaultReasoningEffort("no-such-feature", undefined)).toBeUndefined()
  })

  it("every declared recipe effort is a level its model offers, on the aggregator lane and direct, and that model is a registered one", () => {
    // The effort pickers show this level as selected — one the model does not
    // offer would leave them blank (and the quick strip's fail-safe snapping).
    for (const [feature, recipe] of Object.entries(LLM_FEATURE_DEFAULT_EFFORTS)) {
      expect(getLlmModel(recipe.model)?.id, feature).toBe(recipe.model)
      expect(availableReasoningEfforts(recipe.model), feature).toContain(recipe.effort)
      expect(availableReasoningEfforts(recipe.model, true), feature).toContain(recipe.effort)
    }
  })

  it("describe-to-picker on Opus 5.5 runs and bills direct: its effort only works on Anthropic's API", () => {
    const model = LLM_FEATURE_DEFAULT_EFFORTS["describe-to-picker"]!.model
    const effort = defaultReasoningEffort("describe-to-picker", model)
    expect(llmServesDirect(model, effort)).toBe(true)
    expect(buildLlmCreditIdentifier("describe-to-picker", model, effort)).toBe("describe-to-picker:premium-direct")
  })
})

// ---------------------------------------------------------------------------
// DESCRIBE_TO_PICKER_MODELS — what the node offers and its route accepts
// ---------------------------------------------------------------------------
describe("DESCRIBE_TO_PICKER_MODELS", () => {
  it("is the whole structured vision list: nothing is withheld, Claude Fable 5 is offered again (metered pricing, 2026-10-20)", () => {
    // Metered pricing charges a legend-sized read what it really costs, so the
    // cost-audit withholding is gone; the deprecated set stays exported, empty.
    expect(DESCRIBE_TO_PICKER_WITHHELD_MODELS.size).toBe(0)
    const ids = DESCRIBE_TO_PICKER_MODELS.map((m) => m.id)
    expect(ids).toContain("claude-fable-5")
    expect(ids.sort()).toEqual(STRUCTURED_VISION_MODELS.map((m) => m.id).sort())
  })

  it("every withheld id is a registered model (a typo would withhold nothing)", () => {
    for (const id of DESCRIBE_TO_PICKER_WITHHELD_MODELS) expect(getLlmModel(id)?.id, id).toBe(id)
  })

  it("the other legend-sized structured reads (text-to-picker, llm-structured) withhold nothing either", () => {
    expect(LLM_STRUCTURED_WITHHELD_MODELS).toBe(DESCRIBE_TO_PICKER_WITHHELD_MODELS)
    expect(LLM_STRUCTURED_WITHHELD_MODELS.has("claude-fable-5")).toBe(false)
  })

  it("offers the default, the fallback and the Opus 5.5 recipe model", () => {
    const ids = DESCRIBE_TO_PICKER_MODELS.map((m) => m.id)
    expect(ids).toContain(LLM_FEATURE_DEFAULTS["describe-to-picker"])
    expect(ids).toContain(DESCRIBE_TO_PICKER_FALLBACK_MODEL)
    expect(ids).toContain(LLM_FEATURE_DEFAULT_EFFORTS["describe-to-picker"]!.model)
  })
})

// ---------------------------------------------------------------------------
// motionGraphicsFeature
// ---------------------------------------------------------------------------
describe("motionGraphicsFeature", () => {
  it.each([
    [undefined, "motion-graphics"],
    ["elements", "motion-graphics"],
    ["lottie", "motion-graphics-lottie"],
    ["junk", "motion-graphics"],
  ] as const)("%s -> %s", (engine, expected) => {
    expect(motionGraphicsFeature(engine)).toBe(expected)
  })
})

// ---------------------------------------------------------------------------
// STRUCTURED_VISION_MODELS — describe-to-picker's single source of truth
// (the model picker AND the backend route gate both derive from this list)
// ---------------------------------------------------------------------------
describe("STRUCTURED_VISION_MODELS", () => {
  it("is exactly the vision models with a guaranteed structured-output mode", () => {
    const ids = STRUCTURED_VISION_MODELS.map((m) => m.id).sort()
    expect(ids).toEqual(
      [
        "claude-haiku-4.5",
        // Vision + a forced tool both live-probed 2026-10-10 (KIE and direct).
        "claude-haiku-5.5",
        "claude-opus-4.7",
        "claude-sonnet-4.6",
        "gemini-3-flash",
        "gemini-3.6-flash",
        "gemini-3.7-flash",
        "gemini-3.8-flash",
        "gemini-3.1-pro",
        "claude-sonnet-5",
        "claude-opus-4.8",
        "claude-opus-5",
        "claude-fable-5",
        // responses-format GPTs — KIE text.format json_schema live-verified
        // 2026-07-14 (text AND vision inputs).
        "gpt-5.4",
        "gpt-5.5",
        "gpt-5.6-luna",
        "gpt-5.6-terra",
        "gpt-5.6-sol",
        // responses-format GPT-6 — text.format json_schema enforced (server
        // echoed strict:true), live-verified 2026-09-06.
        "gpt-6-astra",
        // responses-format Grok — vision + text.format live-verified 2026-08-18.
        "grok-4.6",
        // 2026-10-08 additions — vision (data URI) + text.format json_schema
        // live-probed per model; the two Claude 5.5s via auto + strict tool.
        "gpt-6-luna",
        "gpt-6-sol",
        "gpt-6.1-sol",
        "grok-4.7",
        "claude-sonnet-5.5",
        "claude-opus-5.5",
        "kimi-k3",
        "deepseek-v4.1-flash",
        // directOnly; the direct lane enforced responseJsonSchema (2026-10-17).
        "gemini-4-argon",
        // 2026-11-12 — text.format json_schema enforced on KIE, vision read.
        // gemini-4-carbon is NOT here: KIE did not enforce its schema, so it
        // declares no structured mode (parse, validate and re-ask instead).
        "gpt-6.1-terra",
        "kimi-k3.1-pro",
        // 2026-11-22 — text.format json_schema enforced on KIE, vision read.
        // gemini-4-neon is NOT here: KIE did not enforce its schema.
        "gpt-6.2-sol",
        "gpt-6.2-astra",
        // 2026-12-14 — text.format json_schema on KIE, as 6.2 Astra; vision read.
        "gpt-6.3-astra",
      ].sort(),
    )
  })

  it("includes Anthropic (forced-tool), Gemini (response_format), and OpenAI/xAI (responses text.format) vendors", () => {
    const vendors = new Set(STRUCTURED_VISION_MODELS.map((m) => m.vendor))
    expect(vendors).toContain("anthropic")
    expect(vendors).toContain("google")
    expect(vendors).toContain("openai")
    expect(vendors).toContain("xai")
  })

  it("excludes chat-completions GPT models — no native structured mode there (parse+retry only)", () => {
    const ids = STRUCTURED_VISION_MODELS.map((m) => m.id)
    expect(ids).not.toContain("gpt-5.2")
  })

  it("every member is vision-capable and has a structuredOutputMode", () => {
    for (const m of STRUCTURED_VISION_MODELS) {
      expect(m.supportsImages).toBe(true)
      expect(m.structuredOutputMode).toBeDefined()
    }
  })
})

// ---------------------------------------------------------------------------
// Reasoning effort registry (GPT-5.6 / Claude Sonnet 5 / Claude Opus 4.8 /
// Grok 4.6 — grok-4.5 was deferred on 2026-07-13 because its chat endpoint
// wasn't live; grok-4.6 is its activation, live-verified 2026-08-18.)
// ---------------------------------------------------------------------------
describe("reasoning effort registry", () => {
  it("every reasoningEfforts list is a subset of the superset, in ascending order", () => {
    const rank = Object.fromEntries(LLM_REASONING_EFFORTS.map((e, i) => [e, i]))
    for (const m of LLM_MODELS) {
      for (const e of m.reasoningEfforts ?? []) expect(LLM_REASONING_EFFORTS).toContain(e)
      const ranks = (m.reasoningEfforts ?? []).map((e) => rank[e])
      expect([...ranks].sort((a, b) => a - b)).toEqual(ranks)
    }
  })
  it("new models exist with expected tiers", () => {
    expect(getLlmTier("gpt-5.6-luna")).toBe("economy")
    expect(getLlmTier("gpt-5.6-terra")).toBe("standard")
    expect(getLlmTier("gpt-5.6-sol")).toBe("premium")
    expect(getLlmTier("gpt-6-astra")).toBe("premium")
    expect(getLlmTier("gemini-3.8-flash")).toBe("economy")
    expect(getLlmTier("gemini-4-argon")).toBe("premium")
    expect(getLlmTier("grok-4.6")).toBe("standard")
    expect(getLlmTier("claude-sonnet-5")).toBe("standard")
    expect(getLlmTier("claude-opus-4.8")).toBe("premium")
    expect(getLlmTier("gpt-5.5")).toBe("premium")
    expect(getLlmTier("gemini-3.6-flash")).toBe("economy")
    expect(getLlmTier("claude-fable-5")).toBe("premium")
    expect(getLlmTier("claude-opus-5")).toBe("premium")
  })

  it("claude-opus-5 carries the full ladder, its own direct fallback, and thinkingDefaultOn", () => {
    const m = getLlmModel("claude-opus-5")
    expect(m?.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(m?.directFallbackModel).toBe("claude-opus-5")
    // Load-bearing: consumers floor max_tokens off this flag, because Opus 5
    // reasons even with NO thinking param sent. Dropping it silently
    // reintroduces truncated answers at Effort=Auto on a premium model.
    expect(m?.thinkingDefaultOn).toBe(true)
  })

  it("claude-haiku-5.5 is the economy Claude with an effort ladder that reasons by default", () => {
    const m = getLlmModel("claude-haiku-5.5")!
    expect(m.tier).toBe("economy")
    expect(m.kieFormat).toBe("messages")
    expect(m.kieSlugOrModel).toBe("claude-haiku-5-5")
    expect(m.directFallbackModel).toBe("claude-haiku-5-5")
    expect(m.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(m.effortRequiresDirect).toBe(true)
    expect(m.preferKie).toBe(true)
    // Anthropic 400s `temperature` on this model (probed 2026-10-10).
    expect(m.supportsTemperature).toBe(false)
    // Load-bearing: measured 2026-10-10, a no-effort call spent ~2,000 output
    // tokens on a ~350-token answer on BOTH lanes. Unflagged, a node's small
    // cap (qa-check's 1,024) is eaten by reasoning and the answer is cut.
    expect(m.thinkingDefaultOn).toBe(true)
    expect(reasoningOutputFloor(m)).toBe(REASONING_OUTPUT_FLOOR)
    expect(getLlmModalityCaps(m.id)).toEqual({ image: true, video: false, audio: false })
    // Haiku 4.5 stays as it was: no ladder, no default reasoning, its own cap.
    const old = getLlmModel("claude-haiku-4.5")!
    expect(old.reasoningEfforts).toBeUndefined()
    expect(old.thinkingDefaultOn).toBeUndefined()
    expect(old.maxOutputTokens).toBe(8192)
  })

  it("every model whose thinking cannot be turned off carries thinkingDefaultOn", () => {
    // Vendor docs: Claude Fable 5 always has thinking enabled, and Claude Opus
    // 5.5 rejects `disabled` at every effort. Nothing in the registry says
    // "cannot be turned off", so the list is pinned here. Consumers floor
    // max_tokens off this flag; unflagged, such a model's reasoning shares the
    // plain 16384 cap with its answer on every call.
    for (const id of ["claude-fable-5", "claude-opus-5.5"]) {
      expect(getLlmModel(id)?.thinkingDefaultOn, id).toBe(true)
    }
  })

  it("thinkingDefaultOn is set only where the vendor default actually reasons", () => {
    // Opus 4.8 / 4.7 and Sonnet 5 do NOT reason when `thinking` is omitted —
    // flagging them would inflate every call's cap for no reason.
    for (const id of ["claude-opus-4.8", "claude-opus-4.7", "claude-sonnet-5", "claude-sonnet-4.6"]) {
      expect(getLlmModel(id)?.thinkingDefaultOn, id).toBeUndefined()
    }
  })

  it("every Gemini 3 model reasons by default and is floored within what its lanes take (#1588)", () => {
    // Measured on 3.6 (#1588): with no thinking param sent, the direct lane
    // spent ~1,060 of a node's 1,100-token cap reasoning and returned 120
    // characters. Unflagged, the node's small cap reaches the wire untouched.
    // The floor is the model's own, never the 32768 default: it rides the KIE
    // endpoint too, and the flash ones are only known to take 8192.
    const expected: Record<string, number> = {
      "gemini-3-flash": 8192,
      "gemini-3.6-flash": 8192,
      "gemini-3.7-flash": 8192,
      "gemini-3.8-flash": 16384,
      "gemini-3.1-pro": 16384,
    }
    for (const [id, floor] of Object.entries(expected)) {
      const m = getLlmModel(id)!
      expect(m.thinkingDefaultOn, id).toBe(true)
      expect(reasoningOutputFloor(m), id).toBe(floor)
      expect(reasoningOutputFloor(m), `${id} floor above its KIE-safe cap`).toBeLessThanOrEqual(m.maxOutputTokens)
    }
  })

  it("a reasoning floor never sits below the model's default cap, and is declared only below the default", () => {
    for (const m of LLM_MODELS) {
      // A floor under maxOutputTokens would LOWER a call's cap — not a floor.
      expect(reasoningOutputFloor(m), m.id).toBeGreaterThanOrEqual(m.maxOutputTokens)
      // Declaring the default is noise that hides which models are lane-limited.
      if (m.reasoningOutputFloor !== undefined) {
        expect(m.reasoningOutputFloor, m.id).toBeLessThan(REASONING_OUTPUT_FLOOR)
      }
    }
  })

  it("gemini-3.6-flash exposes the KIE low/high thinking levels; claude-fable-5 the full Claude ladder", () => {
    expect(getLlmModel("gemini-3.6-flash")?.reasoningEfforts).toEqual(["low", "high"])
    expect(getLlmModel("claude-fable-5")?.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(getLlmModel("claude-fable-5")?.directFallbackModel).toBe("claude-fable-5")
  })

  it("grok-4.6: responses format on the grok family path, KIE's documented effort enum, no sampling params, reasons by default", () => {
    const m = getLlmModel("grok-4.6")
    expect(m?.vendor).toBe("xai")
    expect(m?.kieFormat).toBe("responses")
    expect(m?.kieSlugOrModel).toBe("grok-4-6")
    expect(m?.structuredOutputMode).toBe("responses-json-schema")
    // KIE's enum is low..xhigh with NO `none` — the endpoint reasons
    // unconditionally (thinkingDefaultOn), so `none` would be a lie.
    expect(m?.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh"])
    // Live-probed 2026-08-18: temperature is silently ignored — never send it.
    expect(m?.supportsTemperature).toBe(false)
    // Load-bearing: consumers floor max_tokens off this flag (a trivial probe
    // spent 169/170 output tokens on reasoning with no reasoning param sent).
    expect(m?.thinkingDefaultOn).toBe(true)
    // KIE-only: no direct lane on either vendor SDK.
    expect(m?.directFallbackModel).toBeUndefined()
    expect(m?.directGeminiModel).toBeUndefined()
  })

  it("grok-4.6 resolves from its dash-form wire slug", () => {
    expect(getLlmModel("grok-4-6")?.id).toBe("grok-4.6")
  })
})

// ---------------------------------------------------------------------------
// gemini-3.7-flash exposure (both lanes live-verified 2026-08-18: KIE
// chat-completions with reasoning_effort + enforced response_format, and the
// direct Google id resolving on generativelanguage)
// ---------------------------------------------------------------------------
describe("gemini-3.7-flash exposure", () => {
  it("KIE-first chat-completions with a direct lane — 3.6-flash's proven shape", () => {
    const m = getLlmModel("gemini-3.7-flash")
    expect(m?.tier).toBe("economy")
    expect(m?.vendor).toBe("google")
    expect(m?.kieFormat).toBe("chat-completions")
    // Its KIE lane is served by 3.8's endpoint (see the retirement block below).
    expect(m?.kieSlugOrModel).toBe("gemini-3-8-flash-openai")
    // KIE-first on purpose (no preferDirect): the cheap lane serves Generate
    // Text; the direct lane is Advanced mode + the reliability fallback.
    expect(m?.preferDirect).toBeUndefined()
    expect(m?.directGeminiModel).toBe("gemini-3.7-flash")
    expect(m?.reasoningEfforts).toEqual(["low", "high"])
    expect(m?.structuredOutputMode).toBe("kie-response-format")
    expect(supportsAdvancedMode("gemini-3.7-flash")).toBe(true)
    expect(availableReasoningEfforts("gemini-3.7-flash", true)).toEqual(["none", "low", "medium", "high"])
  })

  it("stays OUT of video-analysis — image-only modality caps by decision, not omission", () => {
    // Full video+audio caps would auto-enroll it in VIDEO_ANALYSIS_LLM_MODELS
    // and force a VA tier + pricing decision that is deliberately deferred
    // while the smart-family A/B routes this model internally (2026-08-18).
    // If this test goes red, someone flipped the caps — that flip is only
    // valid TOGETHER with the VA-side tier/pricing decision.
    expect(getLlmModalityCaps("gemini-3.7-flash")).toEqual({ image: true, video: false, audio: false })
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gemini-3.7-flash")
  })
})

// ---------------------------------------------------------------------------
// gemini-3.7-flash retirement (2026-10-19): the aggregator answers 3.7's own
// endpoint with 3.8, so the KIE lane says so explicitly, and the id leaves the
// pickers while every saved node / API call that names it keeps running.
// ---------------------------------------------------------------------------
describe("gemini-3.7-flash retirement", () => {
  it("its KIE lane sends 3.8's slug and declares that 3.8 answers it", () => {
    const m37 = getLlmModel("gemini-3.7-flash")
    const m38 = getLlmModel("gemini-3.8-flash")
    expect(m37?.kieSlugOrModel).toBe(m38?.kieSlugOrModel)
    expect(m37?.kieServedAs).toBe("gemini-3.8-flash")
  })

  it("the direct Google lane is unchanged — real 3.7, Advanced mode included", () => {
    const m = getLlmModel("gemini-3.7-flash")
    expect(m?.directGeminiModel).toBe("gemini-3.7-flash")
    expect(supportsAdvancedMode("gemini-3.7-flash")).toBe(true)
    expect(llmServesDirect("gemini-3.7-flash", undefined, true)).toBe(true)
    expect(availableReasoningEfforts("gemini-3.7-flash", true)).toEqual(["none", "low", "medium", "high"])
  })

  it("a lookup by 3.8's KIE slug resolves to 3.8, never to the retired id registered before it", () => {
    expect(getLlmModel("gemini-3-8-flash-openai")?.id).toBe("gemini-3.8-flash")
  })

  it("3.7's old KIE slug still resolves to 3.7 (stored configs and job rows carry it)", () => {
    expect(getLlmModel("gemini-3-7-flash-openai")?.id).toBe("gemini-3.7-flash")
  })

  it("is retired: still registered, accepted and resolvable, but never offered", () => {
    expect(isLlmModelRetired("gemini-3.7-flash")).toBe(true)
    expect(isLlmModelRetired("gemini-3.8-flash")).toBe(false)
    expect(LLM_MODEL_IDS).toContain("gemini-3.7-flash")
    // The structured-vision list doubles as a backend route gate.
    expect(STRUCTURED_VISION_MODELS.map((m) => m.id)).toContain("gemini-3.7-flash")
    expect(getLlmModel("gemini-3.7-flash")?.id).toBe("gemini-3.7-flash")
    expect(PICKABLE_LLM_MODELS.map((m) => m.id)).not.toContain("gemini-3.7-flash")
    expect(orderedLlmModels().map((m) => m.id)).not.toContain("gemini-3.7-flash")
    expect(orderedLlmModels(STRUCTURED_VISION_MODELS).map((m) => m.id)).not.toContain("gemini-3.7-flash")
    expect(groupLlmModelsByVendor(LLM_MODELS).flatMap((g) => g.models.map((m) => m.id))).not.toContain("gemini-3.7-flash")
  })

  it("bills exactly as before — same rung as 3.8, no credit-id change", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "gemini-3.7-flash")).toBe(buildLlmCreditIdentifier("llm-chat", "gemini-3.8-flash"))
  })

  it("a stored value keeps its slot in a picker that must show it selected", () => {
    expect(pickableLlmModels("gemini-3.7-flash").map((m) => m.id)).toContain("gemini-3.7-flash")
    expect(pickableLlmModels("gemini-3.8-flash").map((m) => m.id)).not.toContain("gemini-3.7-flash")
    expect(pickableLlmModels().map((m) => m.id)).toEqual(PICKABLE_LLM_MODELS.map((m) => m.id))
  })
})

describe("retired / KIE-redirect invariants", () => {
  it("a KIE redirect names a registered, live model that owns the slug it borrows", () => {
    for (const m of LLM_MODELS.filter((x) => x.kieServedAs)) {
      const target = LLM_MODELS.find((x) => x.id === m.kieServedAs)
      expect(target, `${m.id} → ${m.kieServedAs}`).toBeDefined()
      expect(target!.kieSlugOrModel, m.id).toBe(m.kieSlugOrModel)
      expect(target!.kieServedAs, m.id).toBeUndefined()
      expect(target!.retired, m.id).toBeUndefined()
      // Every lookup by the borrowed slug lands on its owner.
      expect(getLlmModel(m.kieSlugOrModel)?.id, m.id).toBe(target!.id)
    }
  })

  it("no default points at a retired model", () => {
    const retired = new Set(LLM_MODELS.filter((m) => m.retired).map((m) => m.id))
    for (const [feature, id] of Object.entries(LLM_FEATURE_DEFAULTS)) {
      expect(retired.has(id), `LLM_FEATURE_DEFAULTS["${feature}"]`).toBe(false)
    }
    expect(retired.has(DESCRIBE_TO_PICKER_FALLBACK_MODEL)).toBe(false)
  })

  // What decides how a call on the KIE lane is built and read. A model the
  // aggregator answers with another model (`kieServedAs`) sends that model's
  // call, so each of these is the answering model's.
  const KIE_LANE_KEYS = [
    "kieFormat", "kieSlugOrModel", "kieSchemaInPrompt", "kieSchemaAlsoInPrompt", "kieCollapseStream",
    "structuredOutputMode", "structuredOutputHint", "fileWire", "reasoningEfforts", "thinkingDefaultOn",
    "supportsTemperature", "effortBelowLowestSendsLowest", "effortPriced", "vendor", "supportsImages",
  ] as const satisfies readonly (keyof LlmModelDef)[]
  // A model's names, and the flags that say it is retired and by whom it is
  // answered: everything a served-as model may differ in from the model that
  // answers it when it has no lane of its own.
  const NAME_KEYS: ReadonlySet<string> = new Set(["id", "displayName", "series", "desc", "retired", "kieServedAs"])
  const hasDirectLane = (m: LlmModelDef) => m.directGeminiModel !== undefined || m.directFallbackModel !== undefined

  it("a model another model answers sends that model's KIE call: every lane flag is the answering model's", () => {
    for (const m of LLM_MODELS.filter((x) => x.kieServedAs)) {
      const target = getLlmModel(m.kieServedAs!)!
      for (const key of KIE_LANE_KEYS) expect(m[key], `${m.id}.${key} (answered by ${target.id})`).toEqual(target[key])
    }
  })

  it("one with no lane of its own is the answering model in all but its names: wire, effort ladder, caps, tier and media", () => {
    const servedOnlyAs = LLM_MODELS.filter((x) => x.kieServedAs && !hasDirectLane(x))
    expect(servedOnlyAs.map((m) => m.id).sort()).toEqual(["gpt-5.4", "gpt-5.5"])
    for (const m of servedOnlyAs) {
      const target = getLlmModel(m.kieServedAs!)!
      const keys = new Set([...Object.keys(m), ...Object.keys(target)].filter((k) => !NAME_KEYS.has(k)))
      for (const key of keys) {
        expect((m as unknown as Record<string, unknown>)[key], `${m.id}.${key} (answered by ${target.id})`).toEqual((target as unknown as Record<string, unknown>)[key])
      }
      expect(getLlmModalityCaps(m.id), m.id).toEqual(getLlmModalityCaps(target.id))
      expect(LLM_MODALITY_CAPS[m.id], m.id).toEqual(LLM_MODALITY_CAPS[target.id])
    }
  })

  it("a model nothing serves is retired, answered by no other model, and no model's redirect target", () => {
    for (const m of LLM_MODELS.filter((x) => x.noLongerServed)) {
      expect(m.retired, m.id).toBe(true)
      expect(m.kieServedAs, m.id).toBeUndefined()
      expect(LLM_MODELS.some((x) => x.kieServedAs === m.id), m.id).toBe(false)
    }
  })

  it("no default points at a model nothing serves", () => {
    for (const [feature, id] of Object.entries(LLM_FEATURE_DEFAULTS)) {
      expect(isLlmModelNoLongerServed(id), `LLM_FEATURE_DEFAULTS["${feature}"]`).toBe(false)
    }
    expect(isLlmModelNoLongerServed(DESCRIBE_TO_PICKER_FALLBACK_MODEL)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// GPT-5.4 and GPT-5.5 retirement (2026-12-14): the aggregator refuses both old
// ids as retired, and GPT-6.1 Sol answers them (decided 2026-12-14). The ids
// leave the pickers; every saved node and API call that names them keeps
// running, on GPT-6.1 Sol's call and rate.
// ---------------------------------------------------------------------------
describe("GPT-5.4 and GPT-5.5 retirement (answered by GPT-6.1 Sol)", () => {
  it.each(["gpt-5.4", "gpt-5.5"])("%s sends GPT-6.1 Sol's id and declares that GPT-6.1 Sol answers it", (id) => {
    const m = getLlmModel(id)
    expect(m?.kieSlugOrModel).toBe("gpt-6-1-sol")
    expect(m?.kieServedAs).toBe("gpt-6.1-sol")
  })

  it("a lookup by GPT-6.1 Sol's id resolves to GPT-6.1 Sol, never to a retired id registered before it", () => {
    expect(getLlmModel("gpt-6-1-sol")?.id).toBe("gpt-6.1-sol")
  })

  it("the old wire ids still resolve to the retired ids (stored configs and job rows carry them)", () => {
    expect(getLlmModel("gpt-5-4")?.id).toBe("gpt-5.4")
    expect(getLlmModel("gpt-5-5")?.id).toBe("gpt-5.5")
  })

  it.each(["gpt-5.4", "gpt-5.5"])("%s is retired: still registered, accepted and resolvable, but never offered", (id) => {
    expect(isLlmModelRetired(id)).toBe(true)
    expect(isLlmModelNoLongerServed(id)).toBe(false)
    expect(llmNoLongerServedMessage(id)).toBeUndefined()
    expect(LLM_MODEL_IDS).toContain(id)
    // The structured-vision list doubles as a backend route gate.
    expect(STRUCTURED_VISION_MODELS.map((m) => m.id)).toContain(id)
    expect(PICKABLE_LLM_MODELS.map((m) => m.id)).not.toContain(id)
    expect(orderedLlmModels().map((m) => m.id)).not.toContain(id)
    expect(pickableLlmModels(id).map((m) => m.id)).toContain(id)
  })

  it("a saved effort becomes what GPT-6.1 Sol does with it: `none` runs at Auto, `xhigh`/`max` are kept", () => {
    for (const id of ["gpt-5.4", "gpt-5.5"]) {
      expect(availableReasoningEfforts(id)).toEqual(availableReasoningEfforts("gpt-6.1-sol"))
      for (const effort of LLM_REASONING_EFFORTS) {
        expect(effectiveReasoningEffort(id, effort), `${id} @ ${effort}`).toBe(effectiveReasoningEffort("gpt-6.1-sol", effort))
      }
    }
    expect(effectiveReasoningEffort("gpt-5.5", "none")).toBeUndefined()
    expect(effectiveReasoningEffort("gpt-5.4", "max")).toBe("max")
  })

  it("bills on GPT-6.1 Sol's rung, at every effort", () => {
    for (const id of ["gpt-5.4", "gpt-5.5"]) {
      for (const effort of [undefined, ...LLM_REASONING_EFFORTS]) {
        expect(buildLlmCreditIdentifier("llm-chat", id, effort), `${id} @ ${effort}`).toBe(buildLlmCreditIdentifier("llm-chat", "gpt-6.1-sol", effort))
      }
    }
  })
})

// ---------------------------------------------------------------------------
// GPT-6 Luna (2026-12-14): its provider retired it and nothing serves it, so a
// call naming it is refused with a clear message before anything is held
// (decided 2026-12-14). The id stays registered so a saved node still loads.
// ---------------------------------------------------------------------------
describe("GPT-6 Luna (retired, no longer served)", () => {
  it("is retired and no longer served, while its id stays accepted and resolvable", () => {
    expect(isLlmModelRetired("gpt-6-luna")).toBe(true)
    expect(isLlmModelNoLongerServed("gpt-6-luna")).toBe(true)
    expect(LLM_MODEL_IDS).toContain("gpt-6-luna")
    expect(getLlmModel("gpt-6-luna")?.id).toBe("gpt-6-luna")
    expect(PICKABLE_LLM_MODELS.map((m) => m.id)).not.toContain("gpt-6-luna")
    expect(groupLlmModelsByVendor(LLM_MODELS).flatMap((g) => g.models.map((m) => m.id))).not.toContain("gpt-6-luna")
  })

  it("its refusal is written from its own name, and no other value has one", () => {
    expect(llmNoLongerServedMessage("gpt-6-luna")).toBe("GPT-6 Luna was retired by its provider. Pick another model.")
    expect(llmNoLongerServedMessage("gpt-6.1-sol")).toBeUndefined()
    expect(llmNoLongerServedMessage("no-such-model")).toBeUndefined()
    expect(llmNoLongerServedMessage(undefined)).toBeUndefined()
    expect(llmNoLongerServedMessage({ id: "gpt-6-luna" })).toBeUndefined()
    expect(isLlmModelNoLongerServed(42)).toBe(false)
  })

  it("is the only model nothing serves", () => {
    expect(LLM_MODELS.filter((m) => m.noLongerServed).map((m) => m.id)).toEqual(["gpt-6-luna"])
  })
})

// ---------------------------------------------------------------------------
// gemini-3.8-flash exposure (KIE lane live-verified 2026-09-06: enforced
// response_format json_schema, reasoning_tokens in usage, and a 20k max_tokens
// request honored for 14,892 completion tokens with finish_reason "stop")
// ---------------------------------------------------------------------------
describe("gemini-3.8-flash exposure", () => {
  it("KIE-first chat-completions with a direct lane — 3.7-flash's proven shape", () => {
    const m = getLlmModel("gemini-3.8-flash")
    expect(m?.tier).toBe("economy")
    expect(m?.vendor).toBe("google")
    expect(m?.kieFormat).toBe("chat-completions")
    expect(m?.kieSlugOrModel).toBe("gemini-3-8-flash-openai")
    // KIE-first on purpose (no preferDirect): the cheap lane serves the A/B,
    // the direct lane is Advanced mode + the reliability fallback.
    expect(m?.preferDirect).toBeUndefined()
    expect(m?.directGeminiModel).toBe("gemini-3.8-flash")
    expect(m?.reasoningEfforts).toEqual(["low", "high"])
    expect(m?.structuredOutputMode).toBe("kie-response-format")
    expect(supportsAdvancedMode("gemini-3.8-flash")).toBe(true)
    expect(availableReasoningEfforts("gemini-3.8-flash")).toEqual(["low", "high"])
    expect(availableReasoningEfforts("gemini-3.8-flash", true)).toEqual(["none", "low", "medium", "high"])
  })

  it("carries a 16384 output cap — measured, not inherited from its 8192 siblings", () => {
    // 3.6 / 3.7 sit at 8192 as the KIE-safe intersection because nobody
    // measured their endpoints past it. 3.8's WAS measured (2026-09-06:
    // max_tokens 20000 honored, 14,892 completion tokens, finish_reason
    // "stop"), so it is not pinned to its siblings' unmeasured floor.
    expect(getLlmModel("gemini-3.8-flash")?.maxOutputTokens).toBe(16384)
  })

  it("resolves by canonical id and by its KIE slug (cost reconciliation reads whatever the wire used)", () => {
    expect(getLlmModel("gemini-3.8-flash")?.id).toBe("gemini-3.8-flash")
    expect(getLlmModel("gemini-3-8-flash-openai")?.id).toBe("gemini-3.8-flash")
  })

  it("backs the video-analysis fast tier — full video + audio caps (decided 2026-11-13)", () => {
    // Full caps are what enrol it in VIDEO_ANALYSIS_LLM_MODELS; the fast tier
    // moved here when KIE dropped gemini-3-flash's channel.
    expect(getLlmModalityCaps("gemini-3.8-flash")).toEqual({ image: true, video: true, audio: true })
    expect(VIDEO_ANALYSIS_LLM_MODELS).toContain("gemini-3.8-flash")
    expect(VIDEO_ANALYSIS_TIERS.fast).toBe("gemini-3.8-flash")
  })
})

// ---------------------------------------------------------------------------
// gemini-4-argon exposure (2026-10-17: DIRECT-ONLY — its KIE lane failed the
// probe; the direct lane enforced responseJsonSchema and rejected MINIMAL)
// ---------------------------------------------------------------------------
describe("gemini-4-argon exposure", () => {
  it("premium Gemini served only on Google's own API — no KIE lane, no lane preference", () => {
    const m = getLlmModel("gemini-4-argon")
    expect(m?.tier).toBe("premium")
    expect(m?.vendor).toBe("google")
    expect(m?.directGeminiModel).toBe("gemini-4-argon")
    expect(m?.directOnly).toBe(true)
    expect(m?.preferDirect).toBeUndefined()
    // Kept for the record and a re-enable after a re-probe; nothing sends to it.
    expect(m?.kieSlugOrModel).toBe("gemini-4-argon-openai")
    expect(m?.structuredOutputMode).toBe("kie-response-format")
    expect(m?.thinkingDefaultOn).toBe(true)
    expect(supportsAdvancedMode("gemini-4-argon")).toBe(true)
  })

  it("offers the direct ladder on every call — never `none`, which Google 400s on this model", () => {
    // Every call runs direct, so the ladder is the direct one with or without
    // Advanced mode; `none` maps to MINIMAL in the direct client.
    expect(availableReasoningEfforts("gemini-4-argon")).toEqual(["low", "medium", "high"])
    expect(availableReasoningEfforts("gemini-4-argon", true)).toEqual(["low", "medium", "high"])
    expect(getLlmModel("gemini-4-argon")?.directReasoningEfforts).toBeUndefined()
  })

  it("floors reasoning calls at the default 32768 — its one lane is Google's, whose cap that is", () => {
    const m = getLlmModel("gemini-4-argon")!
    expect(m.reasoningOutputFloor).toBeUndefined()
    expect(reasoningOutputFloor(m)).toBe(REASONING_OUTPUT_FLOOR)
    expect(m.maxOutputTokens).toBe(16384)
  })

  it("resolves by canonical id and by its KIE slug", () => {
    expect(getLlmModel("gemini-4-argon")?.id).toBe("gemini-4-argon")
    expect(getLlmModel("gemini-4-argon-openai")?.id).toBe("gemini-4-argon")
  })

  it("is the default of no feature (decided 2026-10-17)", () => {
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("gemini-4-argon")
  })

  it("stays OUT of video-analysis — image-only modality caps by decision, not omission", () => {
    // The model reads video and audio; full caps here would auto-enroll it in
    // VIDEO_ANALYSIS_LLM_MODELS and force a VA tier + pricing decision that
    // waits on a Video Analysis bake-off. If this goes red, someone flipped the
    // caps — only valid TOGETHER with that decision.
    expect(getLlmModalityCaps("gemini-4-argon")).toEqual({ image: true, video: false, audio: false })
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gemini-4-argon")
  })
})

// ---------------------------------------------------------------------------
// 2026-11-12 additions: Kimi K3.1 Pro, GPT-6.1 Terra, Gemini 4 Carbon (KIE
// lanes probed that day; Carbon's Google lane checked too)
// ---------------------------------------------------------------------------
describe("gemini-4-carbon exposure", () => {
  it("premium Gemini, KIE first with Google's own API as the fallback — never direct-only or direct-first", () => {
    const m = getLlmModel("gemini-4-carbon")!
    expect(m.tier).toBe("premium")
    expect(m.vendor).toBe("google")
    expect(m.kieFormat).toBe("chat-completions")
    expect(m.kieSlugOrModel).toBe("gemini-4-carbon-openai")
    expect(m.directGeminiModel).toBe("gemini-4-carbon")
    expect(m.directOnly).toBeUndefined()
    expect(m.preferDirect).toBeUndefined()
    expect(supportsAdvancedMode("gemini-4-carbon")).toBe(true)
    // Only Advanced mode moves it to Google's API — no effort does.
    expect(llmServesDirect("gemini-4-carbon")).toBe(false)
    expect(llmServesDirect("gemini-4-carbon", "high")).toBe(false)
    expect(llmServesDirect("gemini-4-carbon", undefined, true)).toBe(true)
  })

  it("declares NO structured mode — KIE left an off-enum value in a schema field, so callers parse and re-ask", () => {
    expect(getLlmModel("gemini-4-carbon")?.structuredOutputMode).toBeUndefined()
    expect(STRUCTURED_VISION_MODELS.map((m) => m.id)).not.toContain("gemini-4-carbon")
    expect(DESCRIBE_TO_PICKER_MODELS.map((m) => m.id)).not.toContain("gemini-4-carbon")
  })

  it("offers low / medium / high on both lanes — never `none`, which Google 400s as MINIMAL", () => {
    expect(availableReasoningEfforts("gemini-4-carbon")).toEqual(["low", "medium", "high"])
    expect(availableReasoningEfforts("gemini-4-carbon", true)).toEqual(["low", "medium", "high"])
    expect(effectiveReasoningEffort("gemini-4-carbon", "none")).toBeUndefined()
    expect(effectiveReasoningEffort("gemini-4-carbon", "max")).toBe("high")
  })

  it("reasons by default, floored at the default 32768 on the registry's usual 16384 cap", () => {
    const m = getLlmModel("gemini-4-carbon")!
    expect(m.thinkingDefaultOn).toBe(true)
    expect(m.reasoningOutputFloor).toBeUndefined()
    expect(reasoningOutputFloor(m)).toBe(REASONING_OUTPUT_FLOOR)
    expect(m.maxOutputTokens).toBe(16384)
  })

  it("resolves by its id and its KIE slug, and backs no feature default", () => {
    expect(getLlmModel("gemini-4-carbon-openai")?.id).toBe("gemini-4-carbon")
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("gemini-4-carbon")
  })

  it("reads video + audio and backs the video-analysis `ultra` tier (decided 2026-11-13)", () => {
    // Full caps are what enrol it in VIDEO_ANALYSIS_LLM_MODELS; the `ultra`
    // tier is the decision that comes with them.
    expect(getLlmModalityCaps("gemini-4-carbon")).toEqual({ image: true, video: true, audio: true })
    expect(VIDEO_ANALYSIS_LLM_MODELS).toContain("gemini-4-carbon")
    expect(VIDEO_ANALYSIS_TIERS.ultra).toBe("gemini-4-carbon")
    expect(resolveVideoAnalysisModel("ultra")).toBe("gemini-4-carbon")
  })
})

// ---------------------------------------------------------------------------
// 2026-11-16 addition: Gemini 4 Hydrogen (KIE lane and Google lane probed that
// day). Carbon's lane shape, with an xhigh level on both lanes.
// ---------------------------------------------------------------------------
describe("gemini-4-hydrogen exposure", () => {
  it("premium Gemini, KIE first with Google's own API as the fallback — never direct-only or direct-first", () => {
    const m = getLlmModel("gemini-4-hydrogen")!
    expect(m.displayName).toBe("Gemini 4 Hydrogen")
    expect(m.series).toBe("Gemini")
    expect(m.tier).toBe("premium")
    expect(m.vendor).toBe("google")
    expect(m.kieFormat).toBe("chat-completions")
    expect(m.kieSlugOrModel).toBe("gemini-4-hydrogen-openai")
    expect(m.directGeminiModel).toBe("gemini-4-hydrogen")
    expect(m.directOnly).toBeUndefined()
    expect(m.preferDirect).toBeUndefined()
    expect(supportsAdvancedMode("gemini-4-hydrogen")).toBe(true)
    // Only Advanced mode moves it to Google's API — no effort does.
    expect(llmServesDirect("gemini-4-hydrogen")).toBe(false)
    expect(llmServesDirect("gemini-4-hydrogen", "xhigh")).toBe(false)
    expect(llmServesDirect("gemini-4-hydrogen", undefined, true)).toBe(true)
  })

  it("declares NO trusted structured mode, only the response_format hint — callers parse and re-ask", () => {
    const m = getLlmModel("gemini-4-hydrogen")!
    expect(m.structuredOutputMode).toBeUndefined()
    expect(m.structuredOutputHint).toBe("kie-response-format")
    expect(STRUCTURED_VISION_MODELS.map((x) => x.id)).not.toContain("gemini-4-hydrogen")
    expect(DESCRIBE_TO_PICKER_MODELS.map((x) => x.id)).not.toContain("gemini-4-hydrogen")
  })

  it("offers low / medium / high / xhigh on both lanes — `none` runs at Auto, `max` clamps to xhigh", () => {
    expect(availableReasoningEfforts("gemini-4-hydrogen")).toEqual(["low", "medium", "high", "xhigh"])
    expect(availableReasoningEfforts("gemini-4-hydrogen", true)).toEqual(["low", "medium", "high", "xhigh"])
    for (const advanced of [false, true]) {
      expect(effectiveReasoningEffort("gemini-4-hydrogen", "none", advanced)).toBeUndefined()
      expect(effectiveReasoningEffort("gemini-4-hydrogen", "max", advanced)).toBe("xhigh")
      expect(effectiveReasoningEffort("gemini-4-hydrogen", "xhigh", advanced)).toBe("xhigh")
      expect(effectiveReasoningEffort("gemini-4-hydrogen", "medium", advanced)).toBe("medium")
    }
    expect(getLlmModel("gemini-4-hydrogen")?.effortBelowLowestSendsLowest).toBeUndefined()
  })

  it("takes XHIGH on Google's API (`directXhighThinking`)", () => {
    expect(getLlmModel("gemini-4-hydrogen")?.directXhighThinking).toBe(true)
  })

  it("reasons by default, floored at the default 32768 on the registry's usual 16384 cap", () => {
    const m = getLlmModel("gemini-4-hydrogen")!
    expect(m.thinkingDefaultOn).toBe(true)
    expect(m.reasoningOutputFloor).toBeUndefined()
    expect(reasoningOutputFloor(m)).toBe(REASONING_OUTPUT_FLOOR)
    expect(m.maxOutputTokens).toBe(16384)
  })

  it("resolves by its id and its KIE slug, and backs no feature default", () => {
    expect(getLlmModel("gemini-4-hydrogen-openai")?.id).toBe("gemini-4-hydrogen")
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("gemini-4-hydrogen")
    expect(getLlmTier("gemini-4-hydrogen")).toBe("premium")
  })

  it("reads images, video, audio and PDF files on the LLM nodes (decided 2026-11-16 and 2026-11-17)", () => {
    expect(getLlmModalityCaps("gemini-4-hydrogen")).toEqual({ image: true, video: true, audio: true, file: true })
    expect(llmAcceptsFiles("gemini-4-hydrogen")).toBe(true)
    // The shape probed on its aggregator lane (2026-11-17), and an inline part on Google's own API.
    expect(llmFileWire("gemini-4-hydrogen")).toEqual({ kie: "image-url", direct: "inline-data" })
  })

  it("the file cap enrols it in nothing outside the LLM nodes", () => {
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gemini-4-hydrogen")
    expect(readsVideoOutsideLlmNodes("gemini-4-hydrogen")).toBe(false)
    expect(readsAudioOutsideLlmNodes("gemini-4-hydrogen")).toBe(false)
  })

  it("its media caps are for the LLM nodes only: no Video Analysis list, tier, legacy row or passthrough", () => {
    expect(LLM_NODE_ONLY_MEDIA_MODELS).toEqual(["gemini-4-hydrogen", "gemini-4-neon"])
    expect(readsMediaOnLlmNodesOnly("gemini-4-hydrogen")).toBe(true)
    expect(readsMediaOnLlmNodesOnly("gemini-4-carbon")).toBe(false)
    expect(readsMediaOnLlmNodesOnly(undefined)).toBe(false)
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gemini-4-hydrogen")
    expect(Object.values(VIDEO_ANALYSIS_TIERS)).not.toContain("gemini-4-hydrogen")
    expect(Object.keys(VIDEO_ANALYSIS_LEGACY_MODELS)).not.toContain("gemini-4-hydrogen")
    // A stored raw `llmModel: "gemini-4-hydrogen"` on a Video Analysis node is
    // not passed through: it resolves like any unknown value.
    expect(resolveVideoAnalysisModel("gemini-4-hydrogen")).toBe(resolveVideoAnalysisModel("not-a-model"))
  })

  it("reads no video or audio outside the LLM nodes (readsVideoOutsideLlmNodes / readsAudioOutsideLlmNodes); Carbon does", () => {
    expect(readsVideoOutsideLlmNodes("gemini-4-hydrogen")).toBe(false)
    expect(readsAudioOutsideLlmNodes("gemini-4-hydrogen")).toBe(false)
    expect(readsVideoOutsideLlmNodes("gemini-4-carbon")).toBe(true)
    expect(readsAudioOutsideLlmNodes("gemini-4-carbon")).toBe(true)
    expect(readsVideoOutsideLlmNodes("gemini-4-argon")).toBe(false)
    expect(readsVideoOutsideLlmNodes(undefined)).toBe(false)
    // The Video Analysis list is exactly the models that read both outside the LLM nodes.
    expect(VIDEO_ANALYSIS_LLM_MODELS).toEqual(LLM_MODELS.filter((m) => readsVideoOutsideLlmNodes(m.id) && readsAudioOutsideLlmNodes(m.id)).map((m) => m.id))
  })

  it("every LLM-node-only media model really reads video and audio (else the list is stale)", () => {
    for (const id of LLM_NODE_ONLY_MEDIA_MODELS) {
      expect(getLlmModalityCaps(id), id).toMatchObject({ video: true, audio: true })
    }
  })
})

describe("directXhighThinking is declared only where the direct lane can send it", () => {
  it("sits only on a model with a Google lane and an xhigh level on that lane's ladder", () => {
    const declared = LLM_MODELS.filter((m) => m.directXhighThinking)
    expect(declared.map((m) => m.id)).toEqual(["gemini-4-hydrogen"])
    for (const m of declared) {
      expect(m.directGeminiModel, m.id).toBeTruthy()
      expect(availableReasoningEfforts(m.id, true), m.id).toContain("xhigh")
    }
  })
})

describe("gpt-6.1-terra exposure", () => {
  it("standard GPT-6.1 on the codex responses wire with an enforced schema, KIE only", () => {
    const m = getLlmModel("gpt-6.1-terra")!
    expect(m.tier).toBe("standard")
    expect(m.vendor).toBe("openai")
    expect(m.kieFormat).toBe("responses")
    expect(m.kieSlugOrModel).toBe("gpt-6-1-terra")
    expect(m.structuredOutputMode).toBe("responses-json-schema")
    expect(m.supportsImages).toBe(true)
    expect(m.supportsTemperature).toBe(false)
    expect(m.kieCollapseStream).toBeUndefined()
    expect(supportsAdvancedMode("gpt-6.1-terra")).toBe(false)
    // Reads documents (PDF): the one model whose caps say `file` (2026-11-13).
    expect(getLlmModalityCaps("gpt-6.1-terra")).toEqual({ image: true, video: false, audio: false, file: true })
  })

  it("offers low…max but never `none`: a `none` request clamps to Auto (nothing sent)", () => {
    expect(availableReasoningEfforts("gpt-6.1-terra")).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(effectiveReasoningEffort("gpt-6.1-terra", "none")).toBeUndefined()
    expect(effectiveReasoningEffort("gpt-6.1-terra", "medium")).toBe("medium")
  })

  it("does not reason by default (0 reasoning tokens with no effort) — no floor on an Auto call", () => {
    expect(getLlmModel("gpt-6.1-terra")?.thinkingDefaultOn).toBeUndefined()
  })

  it("is the default of no feature, and the GPT-5.6 Terra entry is untouched", () => {
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("gpt-6.1-terra")
    expect(getLlmModel("gpt-5.6-terra")?.reasoningEfforts).toEqual(["none", "low", "medium", "high", "xhigh", "max"])
  })
})

describe("the `file` modality cap (documents, decided 2026-11-13)", () => {
  it("is declared on GPT-6.1 Terra, GPT-6.2 Sol and Astra, GPT-6.3 Astra, Gemini 4 Hydrogen and Neon, and never derived for another model", () => {
    const readers = ["gemini-4-neon", "gemini-4-hydrogen", "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra"]
    expect(LLM_FILE_MODELS.map((m) => m.id)).toEqual(readers)
    expect(Object.entries(LLM_MODALITY_CAPS).filter(([, c]) => c.file).map(([id]) => id).sort()).toEqual([...readers].sort())
    for (const m of LLM_MODELS) expect(llmAcceptsFiles(m.id), m.id).toBe(readers.includes(m.id))
    expect(llmAcceptsFiles(undefined)).toBe(false)
    expect(llmAcceptsFiles("no-such-model")).toBe(false)
    // Its siblings on the same endpoint do not read files here.
    expect(llmAcceptsFiles("gpt-6.1-sol")).toBe(false)
    expect(llmAcceptsFiles("gpt-5.6-terra")).toBe(false)
  })

  // Every declaration, by model. A shape is never derived from a model's
  // dialect: a new model gets a row here only with its own probe, whose date
  // goes on its registry entry.
  const FILE_WIRES: Record<string, unknown> = {
    // Probed 2026-11-13: an inline `input_file` part on the responses dialect.
    "gpt-6.1-terra": { kie: "input-file" },
    // Probed 2026-11-17 on both lanes: an `image_url` part on the aggregator's
    // chat-completions dialect, an inline part on Google's own API.
    "gemini-4-hydrogen": { kie: "image-url", direct: "inline-data" },
    // Probed 2026-11-22: an inline `input_file` part on the responses dialect.
    "gpt-6.2-sol": { kie: "input-file" },
    "gpt-6.2-astra": { kie: "input-file" },
    // Probed 2026-12-14: an inline `input_file` part on the responses dialect.
    "gpt-6.3-astra": { kie: "input-file" },
    // Probed 2026-11-22: an `image_url` part on the aggregator's
    // chat-completions dialect. No direct lane.
    "gemini-4-neon": { kie: "image-url" },
  }

  it("a model reads files exactly when it is listed with how each of its lanes is sent one (`fileWire`)", () => {
    for (const m of LLM_MODELS) {
      expect(m.fileWire, m.id).toEqual(FILE_WIRES[m.id])
      expect(llmAcceptsFiles(m.id), m.id).toBe(m.id in FILE_WIRES)
      expect(llmFileWire(m.id), m.id).toEqual(FILE_WIRES[m.id])
    }
    expect(Object.keys(FILE_WIRES).sort()).toEqual(LLM_FILE_MODELS.map((m) => m.id).sort())
    // A sibling on the same dialect has no shape of its own.
    for (const id of ["gemini-4-carbon", "gemini-4-argon", "gemini-3.8-flash", "gpt-6.1-sol", "gpt-5.6-terra"]) expect(llmFileWire(id), id).toBeUndefined()
    expect(llmFileWire(undefined)).toBeUndefined()
  })

  it("a declared shape fits the lanes its model has", () => {
    for (const m of LLM_FILE_MODELS) {
      // The aggregator's shape is one its dialect can carry.
      expect(m.kieFormat, m.id).toBe(m.fileWire!.kie === "input-file" ? "responses" : "chat-completions")
      // A direct Google lane is declared a shape, and only a model with one has it.
      expect(Boolean(m.fileWire!.direct), m.id).toBe(Boolean(m.directGeminiModel))
      expect(m.directFallbackModel, m.id).toBeUndefined()
    }
  })

  it("PDF only, up to 5 files, 6 MB in all and 100 pages in all", () => {
    expect(LLM_REFERENCE_FILE_MIME_TYPES).toEqual(["application/pdf"])
    expect(LLM_REFERENCE_FILES_MAX).toBe(5)
    expect(LLM_REFERENCE_FILES_MAX_TOTAL_BYTES).toBe(6 * 1024 * 1024)
    expect(LLM_REFERENCE_FILES_MAX_PAGES).toBe(100)
  })

  it("a document never enrolls a model in video analysis", () => {
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gpt-6.1-terra")
  })
})

// ---------------------------------------------------------------------------
// 2026-11-22 addition: Gemini 4 Neon (KIE lane probed that day). Hydrogen's
// KIE lane shape, with no direct Google lane.
// ---------------------------------------------------------------------------
describe("gemini-4-neon exposure", () => {
  it("premium Gemini on KIE only — no direct lane, so no Advanced mode", () => {
    const m = getLlmModel("gemini-4-neon")!
    expect(m.displayName).toBe("Gemini 4 Neon")
    expect(m.series).toBe("Gemini")
    expect(m.tier).toBe("premium")
    expect(m.vendor).toBe("google")
    expect(m.kieFormat).toBe("chat-completions")
    expect(m.kieSlugOrModel).toBe("gemini-4-neon-openai")
    expect(m.directGeminiModel).toBeUndefined()
    expect(m.directOnly).toBeUndefined()
    expect(m.preferDirect).toBeUndefined()
    expect(supportsAdvancedMode("gemini-4-neon")).toBe(false)
    expect(llmServesDirect("gemini-4-neon", "xhigh", true)).toBe(false)
  })

  it("sits between Gemini 4 Carbon and Gemini 4 Hydrogen in the registry", () => {
    const ids = LLM_MODELS.map((m) => m.id)
    expect(ids.indexOf("gemini-4-neon")).toBe(ids.indexOf("gemini-4-carbon") + 1)
    expect(ids.indexOf("gemini-4-hydrogen")).toBe(ids.indexOf("gemini-4-neon") + 1)
  })

  it("declares NO trusted structured mode, only the response_format hint — callers parse and re-ask", () => {
    const m = getLlmModel("gemini-4-neon")!
    expect(m.structuredOutputMode).toBeUndefined()
    expect(m.structuredOutputHint).toBe("kie-response-format")
    expect(STRUCTURED_VISION_MODELS.map((x) => x.id)).not.toContain("gemini-4-neon")
    expect(DESCRIBE_TO_PICKER_MODELS.map((x) => x.id)).not.toContain("gemini-4-neon")
  })

  it("offers low / medium / high / xhigh — `none` runs at Auto, `max` clamps to xhigh", () => {
    expect(availableReasoningEfforts("gemini-4-neon")).toEqual(["low", "medium", "high", "xhigh"])
    expect(effectiveReasoningEffort("gemini-4-neon", "none")).toBeUndefined()
    expect(effectiveReasoningEffort("gemini-4-neon", "max")).toBe("xhigh")
    expect(effectiveReasoningEffort("gemini-4-neon", "xhigh")).toBe("xhigh")
    expect(getLlmModel("gemini-4-neon")?.directXhighThinking).toBeUndefined()
  })

  it("takes no temperature, reasons by default, floored at the default 32768", () => {
    const m = getLlmModel("gemini-4-neon")!
    expect(m.supportsTemperature).toBe(false)
    expect(m.thinkingDefaultOn).toBe(true)
    expect(reasoningOutputFloor(m)).toBe(REASONING_OUTPUT_FLOOR)
    expect(m.maxOutputTokens).toBe(16384)
  })

  it("resolves by its id and its KIE slug, and backs no feature default", () => {
    expect(getLlmModel("gemini-4-neon-openai")?.id).toBe("gemini-4-neon")
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("gemini-4-neon")
  })

  it("reads images, video, audio and PDF files on the LLM nodes only", () => {
    expect(getLlmModalityCaps("gemini-4-neon")).toEqual({ image: true, video: true, audio: true, file: true })
    expect(llmFileWire("gemini-4-neon")).toEqual({ kie: "image-url" })
    expect(readsMediaOnLlmNodesOnly("gemini-4-neon")).toBe(true)
    expect(readsVideoOutsideLlmNodes("gemini-4-neon")).toBe(false)
    expect(readsAudioOutsideLlmNodes("gemini-4-neon")).toBe(false)
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gemini-4-neon")
    expect(Object.values(VIDEO_ANALYSIS_TIERS)).not.toContain("gemini-4-neon")
    expect(resolveVideoAnalysisModel("gemini-4-neon")).toBe(resolveVideoAnalysisModel("not-a-model"))
  })

  it("takes at most 10 attachments in one call (`maxAttachments`); no other model declares a limit", () => {
    expect(llmMaxAttachments("gemini-4-neon")).toBe(10)
    expect(LLM_MODELS.filter((m) => m.maxAttachments !== undefined).map((m) => m.id)).toEqual(["gemini-4-neon"])
    expect(llmMaxAttachments("gemini-4-hydrogen")).toBeUndefined()
    expect(llmMaxAttachments(undefined)).toBeUndefined()
    expect(llmMaxAttachments("no-such-model")).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// 2026-11-22 addition: GPT-6.2 Sol and GPT-6.2 Astra (KIE codex responses lane
// probed that day). Placed new-first: each directly above the model it leads.
// ---------------------------------------------------------------------------
describe("gpt-6.2 sol / astra exposure", () => {
  it("are listed directly above GPT-6.1 Sol and GPT-6 Astra", () => {
    const ids = LLM_MODELS.map((m) => m.id)
    expect(ids.indexOf("gpt-6.1-sol")).toBe(ids.indexOf("gpt-6.2-sol") + 1)
    expect(ids.indexOf("gpt-6-astra")).toBe(ids.indexOf("gpt-6.2-astra") + 1)
  })

  // Sol is served non-stream; Astra collapsed since 2026-12-14 (its
  // non-stream wire answered a PDF call with an empty `output`).
  it.each([
    ["gpt-6.2-sol", "gpt-6-2-sol", "GPT-6.2 Sol", undefined],
    ["gpt-6.2-astra", "gpt-6-2-astra", "GPT-6.2 Astra", true],
  ])("%s: premium GPT on the codex responses wire with an enforced schema, KIE only", (id, slug, name, collapsed) => {
    const m = getLlmModel(id)!
    expect(m.displayName).toBe(name)
    expect(m.series).toBe("GPT")
    expect(m.tier).toBe("premium")
    expect(m.vendor).toBe("openai")
    expect(m.kieFormat).toBe("responses")
    expect(m.kieSlugOrModel).toBe(slug)
    expect(getLlmModel(slug)?.id).toBe(id)
    expect(m.structuredOutputMode).toBe("responses-json-schema")
    expect(STRUCTURED_VISION_MODELS.map((x) => x.id)).toContain(id)
    expect(m.supportsTemperature).toBe(false)
    expect(m.kieCollapseStream).toBe(collapsed)
    expect(m.effortPriced).toBeUndefined()
    expect(m.thinkingDefaultOn).toBe(true)
    expect(supportsAdvancedMode(id)).toBe(false)
    expect(getLlmModalityCaps(id)).toEqual({ image: true, video: false, audio: false, file: true })
    expect(llmFileWire(id)).toEqual({ kie: "input-file" })
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain(id)
  })

  it.each(["gpt-6.2-sol", "gpt-6.2-astra"])("%s offers low…max with medium inside, never `none`", (id) => {
    expect(availableReasoningEfforts(id)).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(effectiveReasoningEffort(id, "none")).toBeUndefined()
    expect(effectiveReasoningEffort(id, "max")).toBe("max")
  })

  // 6.2 Astra held the flagship copy from 2026-11-22 until GPT-6.3 Astra took
  // it (2026-12-14); its line now names it the previous flagship.
  it("Sol bills at GPT-6.1 Sol's tier; Astra is the previous flagship, and neither it nor GPT-6 Astra claims the flagship copy", () => {
    expect(getLlmTier("gpt-6.2-sol")).toBe(getLlmTier("gpt-6.1-sol"))
    expect(getLlmModel("gpt-6.2-astra")?.desc).toBe("Previous flagship GPT-6.2, deep reasoning")
    expect(getLlmModel("gpt-6.2-astra")?.desc).not.toMatch(/^Flagship/)
    expect(getLlmModel("gpt-6-astra")?.desc).not.toMatch(/^Flagship/)
    expect(getLlmModel("gpt-6.1-sol")?.desc).not.toMatch(/Newest/)
    expect(LLM_MODELS.filter((m) => m.vendor === "openai" && m.desc.startsWith("Flagship")).map((m) => m.id)).toEqual(["gpt-6.3-astra"])
  })
})

// ---------------------------------------------------------------------------
// 2026-12-14 addition: GPT-6.3 Astra (KIE codex responses lane probed that
// day). Placed new-first, directly above the model it leads.
// ---------------------------------------------------------------------------
describe("gpt-6.3-astra exposure", () => {
  it("is listed directly above GPT-6.2 Astra", () => {
    const ids = LLM_MODELS.map((m) => m.id)
    expect(ids.indexOf("gpt-6.2-astra")).toBe(ids.indexOf("gpt-6.3-astra") + 1)
  })

  it("premium GPT on the codex responses wire with a schema mode, KIE only, served collapsed", () => {
    const m = getLlmModel("gpt-6.3-astra")!
    expect(m.displayName).toBe("GPT-6.3 Astra")
    expect(m.series).toBe("GPT")
    expect(m.tier).toBe("premium")
    expect(m.vendor).toBe("openai")
    expect(m.kieFormat).toBe("responses")
    expect(m.kieSlugOrModel).toBe("gpt-6-3-astra")
    expect(getLlmModel("gpt-6-3-astra")?.id).toBe("gpt-6.3-astra")
    // Never resolves to its sibling, nor the sibling to it.
    expect(getLlmModel("gpt-6-2-astra")?.id).toBe("gpt-6.2-astra")
    expect(m.structuredOutputMode).toBe("responses-json-schema")
    expect(STRUCTURED_VISION_MODELS.map((x) => x.id)).toContain("gpt-6.3-astra")
    expect(m.supportsTemperature).toBe(false)
    // Its non-stream wire answered a PDF call with an empty `output` on one
    // serving path, so it is served over the streaming wire and collapsed,
    // as 6.2 Astra is since the same day.
    expect(m.kieCollapseStream).toBe(true)
    expect(getLlmModel("gpt-6.2-astra")?.kieCollapseStream).toBe(true)
    expect(m.effortPriced).toBeUndefined()
    expect(m.thinkingDefaultOn).toBe(true)
    expect(m.maxOutputTokens).toBe(16384)
    expect(supportsAdvancedMode("gpt-6.3-astra")).toBe(false)
    expect(getLlmModalityCaps("gpt-6.3-astra")).toEqual({ image: true, video: false, audio: false, file: true })
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gpt-6.3-astra")
    expect(llmFileWire("gpt-6.3-astra")).toEqual({ kie: "input-file" })
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("gpt-6.3-astra")
  })

  it("offers low…max with medium inside, never `none` (KIE refuses it): a `none` request runs at Auto", () => {
    expect(availableReasoningEfforts("gpt-6.3-astra")).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(effectiveReasoningEffort("gpt-6.3-astra", "none")).toBeUndefined()
    expect(effectiveReasoningEffort("gpt-6.3-astra", "max")).toBe("max")
    expect(effectiveReasoningEffort("gpt-6.3-astra", undefined)).toBeUndefined()
  })

  it("bills at 6.2 Astra's tier, and holds the only flagship copy among the GPTs", () => {
    expect(getLlmTier("gpt-6.3-astra")).toBe(getLlmTier("gpt-6.2-astra"))
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-6.3-astra")).toBe("llm-chat:premium")
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-6.3-astra", "max")).toBe("llm-chat:premium")
    expect(getLlmModel("gpt-6.3-astra")?.desc).toBe("Flagship GPT-6.3, deepest reasoning")
    expect(LLM_MODELS.filter((m) => m.vendor === "openai" && m.desc.startsWith("Flagship")).map((m) => m.id)).toEqual(["gpt-6.3-astra"])
  })

  it("every previous-flagship GPT line is distinct, so the picker tells them apart", () => {
    const previous = LLM_MODELS.filter((m) => m.vendor === "openai" && m.desc.startsWith("Previous flagship")).map((m) => m.desc)
    expect(previous).toContain("Previous flagship GPT-6.2, deep reasoning")
    expect(new Set(previous).size).toBe(previous.length)
  })
})

describe("kimi-k3.1-pro exposure", () => {
  it("premium Kimi on the openai responses wire with an enforced schema, KIE only", () => {
    const m = getLlmModel("kimi-k3.1-pro")!
    expect(m.tier).toBe("premium")
    expect(m.vendor).toBe("moonshot")
    expect(m.series).toBe("Kimi")
    expect(m.kieFormat).toBe("responses")
    expect(m.kieSlugOrModel).toBe("kimi-k3-1-pro")
    expect(m.structuredOutputMode).toBe("responses-json-schema")
    expect(m.supportsTemperature).toBe(false)
    expect(supportsAdvancedMode("kimi-k3.1-pro")).toBe(false)
    expect(getLlmModalityCaps("kimi-k3.1-pro")).toEqual({ image: true, video: false, audio: false })
  })

  it("offers KIE's low / high / max — `none` and `medium` send low, `xhigh` high", () => {
    expect(availableReasoningEfforts("kimi-k3.1-pro")).toEqual(["low", "high", "max"])
    expect(effectiveReasoningEffort("kimi-k3.1-pro", "medium")).toBe("low")
    expect(effectiveReasoningEffort("kimi-k3.1-pro", "xhigh")).toBe("high")
    // Below `low` it sends `low`, never nothing (with none sent KIE runs it at `max`).
    expect(effectiveReasoningEffort("kimi-k3.1-pro", "none")).toBe("low")
    expect(effectiveReasoningEffort("kimi-k3.1-pro", undefined)).toBeUndefined()
  })

  it("reasons by default, so every call is floored at 32768", () => {
    const m = getLlmModel("kimi-k3.1-pro")!
    expect(m.thinkingDefaultOn).toBe(true)
    expect(reasoningOutputFloor(m)).toBe(REASONING_OUTPUT_FLOOR)
  })

  it("never resolves to kimi-k3, and kimi-k3 keeps its own ladder", () => {
    expect(getLlmModel("kimi-k3-1-pro")?.id).toBe("kimi-k3.1-pro")
    expect(getLlmModel("kimi-k3")?.id).toBe("kimi-k3")
    expect(getLlmModel("kimi-k3")?.reasoningEfforts).toEqual(["low", "medium", "high"])
    expect(Object.values(LLM_FEATURE_DEFAULTS)).not.toContain("kimi-k3.1-pro")
  })
})

// ---------------------------------------------------------------------------
// gpt-6-astra exposure (KIE responses lane live-verified 2026-09-06 on the
// streaming path: enforced text.format json_schema with strict:true, the
// documented effort enum, temperature silently ignored, reasoning on by default)
// ---------------------------------------------------------------------------
describe("gpt-6-astra exposure", () => {
  it("responses-format OpenAI premium — the GPT-5.6 family's proven shape", () => {
    const m = getLlmModel("gpt-6-astra")
    expect(m?.tier).toBe("premium")
    expect(m?.vendor).toBe("openai")
    expect(m?.kieFormat).toBe("responses")
    expect(m?.structuredOutputMode).toBe("responses-json-schema")
    expect(m?.maxOutputTokens).toBe(16384)
    expect(m?.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh"])
    // Temperature is accepted-and-ignored by this endpoint (echo stayed at 1.0
    // for a sent 0.2), so the registry must say "don't send it".
    expect(m?.supportsTemperature).toBe(false)
    // Reasons with NO reasoning param sent (server echoed effort "medium") —
    // consumers floor max_tokens off this flag or the answer truncates.
    expect(m?.thinkingDefaultOn).toBe(true)
    // No direct lane: OpenAI models route through KIE only, so Advanced mode
    // (a Gemini-lane capability) must stay off.
    expect(supportsAdvancedMode("gpt-6-astra")).toBe(false)
  })

  it("resolves from its own slug — the slug is the body `model`, the path comes from vendor", () => {
    // llm-client derives codex/v1/responses from vendor "openai" (the same
    // derivation that keeps Grok on grok/v1/responses), so kieSlugOrModel is
    // sent as the request body's `model` and doubles as a lookup alias.
    const m = getLlmModel("gpt-6-astra")
    expect(m?.kieSlugOrModel).toBe("gpt-6-astra")
    expect(getLlmModel(m!.kieSlugOrModel)?.id).toBe("gpt-6-astra")
  })

  it("is an accepted structured-vision analyzer", () => {
    expect(STRUCTURED_VISION_MODELS.map((m) => m.id)).toContain("gpt-6-astra")
    expect(STRUCTURED_VISION_MODELS.map((m) => m.id)).toContain("gemini-3.8-flash")
  })

  it("is image-only — KIE's GPT-6 doc lists text + image + file inputs, no video/audio", () => {
    expect(getLlmModalityCaps("gpt-6-astra")).toEqual({ image: true, video: false, audio: false })
    expect(VIDEO_ANALYSIS_LLM_MODELS).not.toContain("gpt-6-astra")
  })

  it("bills premium, and xhigh cannot bump past it", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-6-astra")).toBe("llm-chat:premium")
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-6-astra", "xhigh")).toBe("llm-chat:premium")
  })

  it("names EXACTLY the models KIE's non-stream responses lane fails for — the condition is per model, not per lane", () => {
    // KIE's non-stream responses endpoint 500s ~2 calls in 3 for astra
    // (measured 2026-09-06: 2/6 non-stream vs 5/6 streaming), and on
    // 2026-09-17 a live gpt-5.6-sol call returned the same `server_error`,
    // retiring the 2026-07-14 "the GPT-5.6 family is fine non-stream" reading.
    // So llm-client collapses the streaming wire for THESE models only. Adding
    // one is a deliberate act, never copy-paste: on those two models' streams
    // KIE states no `credits_consumed`, so the flag moves their provider cost
    // onto the rate-table estimate. gpt-6.3-astra and gpt-6.2-astra joined
    // (decided 2026-12-14) because their non-stream wire answered a PDF call
    // `completed` with an empty `output`, still charged (6.2 Astra: 3 of 7
    // plain calls, 4 of 4 streamed ones answered); their streams do state
    // `credits_consumed` on the last frame, so their provider cost stays the
    // stated charge. gpt-6.2-sol is not collapsed.
    const collapsed = LLM_MODELS.filter((m) => m.kieCollapseStream !== undefined).map((m) => m.id)
    expect(collapsed.sort()).toEqual(["gpt-5.6-sol", "gpt-6-astra", "gpt-6.2-astra", "gpt-6.3-astra"])
    expect(getLlmModel("gpt-6-astra")?.kieCollapseStream).toBe(true)
    expect(getLlmModel("gpt-5.6-sol")?.kieCollapseStream).toBe(true)
    expect(getLlmModel("gpt-6.3-astra")?.kieCollapseStream).toBe(true)
    expect(getLlmModel("gpt-6.2-astra")?.kieCollapseStream).toBe(true)
    expect(getLlmModel("gpt-6.2-sol")?.kieCollapseStream).toBeUndefined()
  })
})

describe("effectiveReasoningEffort", () => {
  it("passes through a supported level", () => {
    expect(effectiveReasoningEffort("claude-sonnet-5", "max")).toBe("max")
  })
  it("clamps down to the highest supported level ≤ requested", () => {
    expect(effectiveReasoningEffort("kimi-k3", "xhigh")).toBe("high")
  })
  it("returns undefined when the model has no levels", () => {
    expect(effectiveReasoningEffort("gemini-3-flash", "high")).toBeUndefined()
  })
  it("returns undefined for none on Claude (below its lowest level)", () => {
    expect(effectiveReasoningEffort("claude-sonnet-5", "none")).toBeUndefined()
  })
  it("returns undefined for undefined/garbage input", () => {
    expect(effectiveReasoningEffort("claude-sonnet-5", undefined)).toBeUndefined()
    expect(effectiveReasoningEffort("claude-sonnet-5", "turbo")).toBeUndefined()
  })
})

describe("buildLlmCreditIdentifier effort bump (xhigh/max only)", () => {
  it("economy + max → standard (bare feature)", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-5.6-luna", "max")).toBe("llm-chat")
  })
  it("standard + xhigh → premium", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-5.6-terra", "xhigh")).toBe("llm-chat:premium")
    expect(buildLlmCreditIdentifier("llm-chat", "grok-4.6", "xhigh")).toBe("llm-chat:premium")
  })
  it("premium + max stays premium", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-5.6-sol", "max")).toBe("llm-chat:premium")
  })
  it("high never bumps for the effort itself", () => {
    // A model whose effort works on the aggregator: no bump at all.
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-5.6-terra", "high")).toBe("llm-chat")
    // Claude: `high` adds no EFFORT bump, but any effort runs direct (+1 rung).
    expect(buildLlmCreditIdentifier("llm-chat", "claude-sonnet-5", "high")).toBe("llm-chat:premium")
  })
  it("clamp on a partial-list standard model never bumps for effort (sonnet-4.6 @ xhigh → high)", () => {
    // Clamped to `high`: no effort bump; the direct bump alone lands premium.
    expect(buildLlmCreditIdentifier("llm-chat", "claude-sonnet-4.6", "xhigh")).toBe("llm-chat:premium")
  })
  it("bump uses the CLAMPED effort (xhigh on a low/medium/high model clamps to high → no bump)", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "kimi-k3", "xhigh")).toBe("llm-chat:premium")
    // kimi-k3 is premium anyway; the real clamp case:
    expect(buildLlmCreditIdentifier("llm-chat", "gemini-3-flash", "max")).toBe("llm-chat:economy")
    // gemini-3.6-flash tops out at "high" — max clamps to high, never bumps.
    expect(effectiveReasoningEffort("gemini-3.6-flash", "max")).toBe("high")
    expect(buildLlmCreditIdentifier("llm-chat", "gemini-3.6-flash", "max")).toBe("llm-chat:economy")
  })
  it("back-compat: no effort arg → identical to today for every model", () => {
    // A directOnly model runs direct on every call, so it bills its direct
    // rung even with no effort (pinned in "direct-vendor lane declarations").
    for (const m of LLM_MODELS.filter((x) => !x.directOnly)) {
      const before = m.tier === "standard" ? "x" : `x:${m.tier}`
      expect(buildLlmCreditIdentifier("x", m.id)).toBe(before)
    }
  })
  it("resolveLlmCreditId reads reasoningEffort from the raw body", () => {
    expect(resolveLlmCreditId("llm-chat", { llmModel: "gpt-5.6-terra", reasoningEffort: "max" })).toBe("llm-chat:premium")
  })
})

describe("direct-vendor lane declarations", () => {
  it("directOnly sits on a Gemini direct lane, alone — never with preferDirect or preferKie", () => {
    // The router serves a directOnly model from `directGeminiModel` and builds
    // no KIE leg; a lane preference beside it would be dead config that reads
    // like a live fallback.
    const bad = LLM_MODELS.filter((m) => m.directOnly && (!m.directGeminiModel || m.preferDirect || m.preferKie)).map((m) => m.id)
    expect(bad).toEqual([])
  })

  it("a directOnly model is served direct on every call — the bill follows (llmServesDirect)", () => {
    for (const m of LLM_MODELS.filter((x) => x.directOnly)) {
      for (const effort of [undefined, ...LLM_REASONING_EFFORTS]) {
        expect(llmServesDirect(m.id, effort, false), `${m.id} ${effort}`).toBe(true)
      }
      // A premium model's direct rung is premium-direct, Advanced or not.
      if (m.tier === "premium") {
        expect(buildLlmCreditIdentifier("llm-chat", m.id)).toBe("llm-chat:premium-direct")
        expect(buildLlmCreditIdentifier("llm-chat", m.id, "high", true)).toBe("llm-chat:premium-direct")
      }
    }
  })

  it("no model declares BOTH preferKie and preferDirect", () => {
    // They are the two halves of one idea (which lane goes first). Declaring
    // both is meaningless and would make routing depend on branch order in
    // llm-client rather than on the registry.
    const conflicted = LLM_MODELS.filter((m) => m.preferKie && m.preferDirect).map((m) => m.id)
    expect(conflicted).toEqual([])
  })

  it("preferDirect is only meaningful alongside a directGeminiModel", () => {
    const orphaned = LLM_MODELS.filter((m) => m.preferDirect && !m.directGeminiModel).map((m) => m.id)
    expect(orphaned).toEqual([])
  })

  it("every direct-lane model id is a non-empty, non-placeholder string", () => {
    for (const m of LLM_MODELS.filter((x) => x.directGeminiModel)) {
      expect(m.directGeminiModel!.length, m.id).toBeGreaterThan(0)
      expect(m.directGeminiModel, m.id).not.toContain(" ")
    }
  })

  it("only google-vendor models carry a Gemini direct lane", () => {
    const misvendored = LLM_MODELS.filter((m) => m.directGeminiModel && m.vendor !== "google").map((m) => m.id)
    expect(misvendored).toEqual([])
  })

  it("getLlmModel resolves a model by its direct Google id", () => {
    // The `-preview`-suffixed Google ids differ from our canonical ids, and
    // cost/usage reconciliation looks models up by whatever id the wire used.
    expect(getLlmModel("gemini-3.1-pro-preview")?.id).toBe("gemini-3.1-pro")
    expect(getLlmModel("gemini-3-flash-preview")?.id).toBe("gemini-3-flash")
  })
})

describe("advanced mode", () => {
  it("is available exactly on models with a direct lane (Gemini or Anthropic)", () => {
    for (const m of LLM_MODELS) {
      expect(supportsAdvancedMode(m.id), m.id).toBe(Boolean(m.directGeminiModel || m.directFallbackModel))
    }
  })

  it("is unavailable for an unknown or missing model id", () => {
    expect(supportsAdvancedMode(undefined)).toBe(false)
    expect(supportsAdvancedMode("not-a-real-model")).toBe(false)
  })

  it("bumps the credit tier one step", () => {
    // gemini-3-flash is economy → standard (standard renders as the bare feature)
    expect(buildLlmCreditIdentifier("llm-chat", "gemini-3-flash")).toBe("llm-chat:economy")
    expect(buildLlmCreditIdentifier("llm-chat", "gemini-3-flash", undefined, true)).toBe("llm-chat")
  })

  it("is independent of the effort bump — advanced adds exactly one step", () => {
    // No Gemini model declares xhigh/max today (their KIE-safe ceiling is
    // `high`, which never bumps), so the two bumps cannot currently stack in
    // practice — `max` clamps to `high` first. What must hold regardless is
    // that advanced adds exactly one step on top of whatever the
    // effort-clamped tier already is.
    for (const effort of [undefined, "low", "high", "max"]) {
      const plain = buildLlmCreditIdentifier("llm-chat", "gemini-3.6-flash", effort)
      const advanced = buildLlmCreditIdentifier("llm-chat", "gemini-3.6-flash", effort, true)
      expect(plain, `effort=${effort}`).toBe("llm-chat:economy")
      expect(advanced, `effort=${effort}`).toBe("llm-chat")
    }
  })

  it("the effort and direct bumps stack — the UI copy says so", () => {
    // `EFFORT_LABELS` (reasoning-effort-select.tsx) says xhigh/max "may bill one
    // tier up", and the Claude hint under the picker says any effort runs direct
    // and bills one tier more. Both apply to a Claude xhigh/max call (decided
    // 2026-10-08: effort = Advanced, and the two bumps stack as Advanced's did).
    expect(buildLlmCreditIdentifier("llm-chat", "claude-sonnet-5.5", "low")).toBe("llm-chat:premium")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-sonnet-5.5", "xhigh")).toBe("llm-chat:premium-direct")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-4.5", "xhigh")).toBe("llm-chat:economy") // no ladder
    // Haiku 5.5 is the economy Claude WITH a ladder: no effort stays economy on
    // KIE, any effort runs direct (one rung), and xhigh/max stack the effort bump.
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-5.5")).toBe("llm-chat:economy")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-5.5", "low")).toBe("llm-chat")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-5.5", "high")).toBe("llm-chat")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-5.5", "xhigh")).toBe("llm-chat:premium")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-5.5", "max")).toBe("llm-chat:premium")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-haiku-5.5", undefined, true)).toBe("llm-chat")
  })

  it("a premium model served direct lands on premium-direct, and nothing goes past it", () => {
    expect(buildLlmCreditIdentifier("llm-chat", "gemini-3.1-pro", "max", true)).toBe("llm-chat:premium-direct")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-opus-5.5", "max", true)).toBe("llm-chat:premium-direct")
    expect(buildLlmCreditIdentifier("llm-chat", "claude-opus-5.5", "medium")).toBe("llm-chat:premium-direct")
    // No effort, no Advanced: a premium Claude runs on the aggregator at premium.
    expect(buildLlmCreditIdentifier("llm-chat", "claude-opus-5.5")).toBe("llm-chat:premium")
  })

  it("ignores the flag on a model that cannot run advanced (no silent overcharge)", () => {
    // gpt-5.2 / kimi-k3 have no direct lane — a stale advancedMode flag must not inflate them.
    expect(buildLlmCreditIdentifier("llm-chat", "gpt-5.2", undefined, true))
      .toBe(buildLlmCreditIdentifier("llm-chat", "gpt-5.2"))
    expect(buildLlmCreditIdentifier("llm-chat", "kimi-k3", "high", true))
      .toBe(buildLlmCreditIdentifier("llm-chat", "kimi-k3", "high"))
  })

  it("back-compat: omitting the 4th arg is identical to before for every model", () => {
    for (const m of LLM_MODELS) {
      expect(buildLlmCreditIdentifier("x", m.id, "high", false)).toBe(buildLlmCreditIdentifier("x", m.id, "high"))
    }
  })

  it("resolveLlmCreditId reads advancedMode from the raw body", () => {
    expect(resolveLlmCreditId("llm-chat", { llmModel: "gemini-3-flash", advancedMode: true })).toBe("llm-chat")
    expect(resolveLlmCreditId("llm-chat", { llmModel: "gemini-3-flash" })).toBe("llm-chat:economy")
    // Only a real boolean true counts — a truthy string must not bump.
    expect(resolveLlmCreditId("llm-chat", { llmModel: "gemini-3-flash", advancedMode: "yes" })).toBe("llm-chat:economy")
  })
})

describe("lane-aware reasoning efforts", () => {
  it("widens the ladder on the direct lane where the vendor accepts more", () => {
    expect(availableReasoningEfforts("gemini-3.6-flash")).toEqual(["low", "high"])
    expect(availableReasoningEfforts("gemini-3.6-flash", true)).toEqual(["none", "low", "medium", "high"])
  })

  it("exposes an effort lever on models that have none via KIE", () => {
    // gemini-3-flash declares no reasoningEfforts at all — Advanced is the
    // only way its effort picker appears.
    expect(availableReasoningEfforts("gemini-3-flash")).toEqual([])
    expect(availableReasoningEfforts("gemini-3-flash", true)).toEqual(["none", "low", "medium", "high"])
  })

  it("respects a shorter direct ladder (3.1 Pro has no minimal tier)", () => {
    expect(availableReasoningEfforts("gemini-3.1-pro", true)).toEqual(["low", "medium", "high"])
  })

  it("ignores the advanced flag on a model with no direct lane", () => {
    const claude = availableReasoningEfforts("claude-sonnet-4.6")
    expect(availableReasoningEfforts("claude-sonnet-4.6", true)).toEqual(claude)
  })

  it("clamps against the lane's ladder, not the other lane's", () => {
    // `medium` is not on 3.6-flash's KIE ladder → clamps down to `low`.
    expect(effectiveReasoningEffort("gemini-3.6-flash", "medium")).toBe("low")
    // On the direct lane `medium` is a real level → survives.
    expect(effectiveReasoningEffort("gemini-3.6-flash", "medium", true)).toBe("medium")
  })

  it("every directReasoningEfforts entry is a valid effort, ascending", () => {
    for (const m of LLM_MODELS.filter((x) => x.directReasoningEfforts)) {
      const levels = m.directReasoningEfforts!
      for (const l of levels) expect(LLM_REASONING_EFFORTS, m.id).toContain(l)
      const ranks = levels.map((l) => LLM_REASONING_EFFORTS.indexOf(l))
      expect(ranks, `${m.id} must be ascending`).toEqual([...ranks].sort((a, b) => a - b))
    }
  })

  it("only advanced-capable models declare a direct ladder", () => {
    const bad = LLM_MODELS.filter((m) => m.directReasoningEfforts && !supportsAdvancedMode(m.id)).map((m) => m.id)
    expect(bad).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Vendor grouping — the ONE ordering every LLM model menu renders
// ---------------------------------------------------------------------------
describe("groupLlmModelsByVendor / orderedLlmModels", () => {
  it("every vendor in the union has an order slot AND a label (totality)", () => {
    // A new vendor added to LlmVendor without a menu decision would silently
    // sort its models to the end of every picker unlabeled — fail here instead.
    const vendorsInUse = new Set(LLM_MODELS.map((m) => m.vendor))
    for (const v of vendorsInUse) {
      expect(LLM_VENDOR_ORDER, `vendor "${v}" missing from LLM_VENDOR_ORDER`).toContain(v)
      expect(LLM_VENDOR_LABELS[v], `vendor "${v}" missing from LLM_VENDOR_LABELS`).toBeTruthy()
    }
    for (const v of LLM_VENDOR_ORDER) {
      expect(LLM_VENDOR_LABELS[v]).toBeTruthy()
    }
  })

  it("covers every model a picker may offer exactly once, in vendor order — retired ones never", () => {
    const groups = groupLlmModelsByVendor()
    const flattened = groups.flatMap((g) => g.models.map((m) => m.id))
    expect(flattened.sort()).toEqual(LLM_MODELS.filter((m) => !m.retired).map((m) => m.id).sort())
    expect(new Set(flattened).size).toBe(flattened.length)
    const groupVendors = groups.map((g) => g.vendor)
    expect(groupVendors).toEqual(LLM_VENDOR_ORDER.filter((v) => groupVendors.includes(v)))
  })

  it("inside each group models are tier-ordered economy → standard → premium", () => {
    const rank = { economy: 0, standard: 1, premium: 2 } as const
    for (const g of groupLlmModelsByVendor()) {
      const ranks = g.models.map((m) => rank[m.tier])
      expect(ranks, g.vendor).toEqual([...ranks].sort((a, b) => a - b))
    }
  })

  it("groups carry their display label and omit empty groups after a filter", () => {
    const groups = groupLlmModelsByVendor(LLM_MODELS.filter((m) => m.vendor === "xai"))
    expect(groups).toHaveLength(1)
    expect(groups[0].label).toBe("xAI")
    expect(groups[0].models.map((m) => m.id)).toEqual(["grok-4.6", "grok-4.7"])
  })

  it("does not mutate the registry (registry order is load-bearing for LLM_MODEL_IDS)", () => {
    const before = LLM_MODELS.map((m) => m.id)
    groupLlmModelsByVendor()
    orderedLlmModels()
    expect(LLM_MODELS.map((m) => m.id)).toEqual(before)
  })

  it("orders the new vendors alphabetically with their labels", () => {
    expect(LLM_VENDOR_ORDER).toEqual(["anthropic", "deepseek", "google", "moonshot", "openai", "xai"])
    expect(LLM_VENDOR_LABELS.deepseek).toBe("DeepSeek")
    expect(LLM_VENDOR_LABELS.moonshot).toBe("Moonshot AI")
  })

  it("orderedLlmModels is the flattened grouping", () => {
    expect(orderedLlmModels().map((m) => m.id)).toEqual(
      groupLlmModelsByVendor().flatMap((g) => g.models.map((m) => m.id)),
    )
  })
})

// ---------------------------------------------------------------------------
// Forced tool choice + conversation-bound thinking (Claude 5.5 generation)
// ---------------------------------------------------------------------------
describe("supportsForcedToolChoice / conversationBoundThinking", () => {
  it("are declared exactly on the Claude 5.5 models — Haiku 5.5 binds its thinking but still takes a forced tool", () => {
    const noForce = LLM_MODELS.filter((m) => m.supportsForcedToolChoice === false).map((m) => m.id)
    const bound = LLM_MODELS.filter((m) => m.conversationBoundThinking).map((m) => m.id)
    // Haiku 5.5 is NOT here: Anthropic's API served it a forced tool_choice
    // (probed 2026-10-10), where Sonnet 5.5 and Opus 5.5 answer 400.
    expect(noForce.sort()).toEqual(["claude-opus-5.5", "claude-sonnet-5.5"])
    expect(bound.sort()).toEqual(["claude-haiku-5.5", "claude-opus-5.5", "claude-sonnet-5.5"])
  })

  it("only an anthropic-tool model can decline a forced tool choice (the flag has no reader elsewhere)", () => {
    for (const m of LLM_MODELS.filter((x) => x.supportsForcedToolChoice === false)) {
      expect(m.structuredOutputMode).toBe("anthropic-tool")
    }
  })

  it("never offers `none` where the endpoint was measured to fail or override it", () => {
    expect(getLlmModel("gpt-6.1-sol")?.reasoningEfforts).not.toContain("none")
    expect(getLlmModel("grok-4.7")?.reasoningEfforts).not.toContain("none")
  })

  // The film pipeline's callLLM (backend/src/ee/pipelines/llms/call-llm.ts)
  // reads `supportsForcedToolChoice` and asks such a model with tool_choice auto
  // (pinned in call-llm.test.ts), so a model that 400s on forcing may be a pin.
  it("Claude Sonnet 5.5 is an offered Script LLM pin, though it refuses a forced tool choice", () => {
    expect(PIPELINE_PINNABLE_SCRIPT_LLMS).toContain("claude-sonnet-5-5")
    expect(getLlmModel("claude-sonnet-5-5")?.supportsForcedToolChoice).toBe(false)
    expect(PipelineConfigSchema.safeParse({ script_llm: "claude-sonnet-5-5" }).success).toBe(true)
    expect(PipelineConfigSchema.safeParse({ stage_models: { script_llm: "claude-sonnet-5-5" } }).success).toBe(true)
  })

  it("resolves the KIE / Anthropic dash-form ids of the new models", () => {
    expect(getLlmModel("claude-opus-5-5")?.id).toBe("claude-opus-5.5")
    expect(getLlmModel("claude-sonnet-5-5")?.id).toBe("claude-sonnet-5.5")
    expect(getLlmModel("claude-haiku-5-5")?.id).toBe("claude-haiku-5.5")
    expect(getLlmModel("gpt-6-1-sol")?.id).toBe("gpt-6.1-sol")
    expect(getLlmModel("deepseek-v4-1-flash")?.id).toBe("deepseek-v4.1-flash")
    expect(getLlmModel("grok-4-7")?.id).toBe("grok-4.7")
  })
})

describe("llmServesDirect (decided 2026-10-08: priced on the lane it runs on)", () => {
  it("Advanced mode serves direct on any model with a direct lane", () => {
    expect(llmServesDirect("gemini-3.6-flash", undefined, true)).toBe(true)
    expect(llmServesDirect("claude-haiku-4.5", undefined, true)).toBe(true)
    expect(llmServesDirect("gpt-6-sol", "high", true)).toBe(false)
  })
  it("an effort serves direct only where the aggregator ignores it (Claude)", () => {
    expect(llmServesDirect("claude-opus-5.5", "low")).toBe(true)
    expect(llmServesDirect("gemini-3.6-flash", "high")).toBe(false)
    expect(llmServesDirect("gpt-6-sol", "max")).toBe(false)
    // Haiku 4.5 has no effort ladder: an effort clamps to nothing, so it stays on KIE.
    expect(llmServesDirect("claude-haiku-4.5", "high")).toBe(false)
    // Haiku 5.5 has one, and KIE ignores it like every other Claude effort.
    expect(llmServesDirect("claude-haiku-5.5", "low")).toBe(true)
  })
  it("no effort and no Advanced: every model runs on the aggregator — except one served nowhere else", () => {
    for (const m of LLM_MODELS) expect(llmServesDirect(m.id), m.id).toBe(m.directOnly === true)
  })
  it("every Claude model with an effort ladder declares effortRequiresDirect, and is KIE-first", () => {
    for (const m of LLM_MODELS.filter((x) => x.vendor === "anthropic")) {
      expect(m.preferKie, m.id).toBe(true)
      expect(Boolean(m.effortRequiresDirect), m.id).toBe(Boolean(m.reasoningEfforts?.length))
    }
  })
  it("no model is direct-first any more", () => {
    expect(LLM_MODELS.filter((m) => m.preferDirect).map((m) => m.id)).toEqual([])
  })
  it("llmTierCreditIds lists the four rungs in order", () => {
    expect(llmTierCreditIds("llm-chat")).toEqual(["llm-chat:economy", "llm-chat", "llm-chat:premium", "llm-chat:premium-direct"])
    expect(LLM_CREDIT_RUNGS).toEqual(["economy", "standard", "premium", "premium-direct"])
  })
})

// A GPT structured call on the aggregator's responses lane also carries its
// JSON Schema in the developer message (decided 2026-12-14): the endpoint did
// not apply `text.format` on every serving path (measured 2026-12-14, 77
// calls), while the same call with the schema written into the instructions
// fit the schema on every model measured.
describe("kieSchemaAlsoInPrompt (the schema in the instructions as well as `text.format`)", () => {
  /**
   * GPT models on the aggregator's responses lane that do NOT declare the
   * flag, each with its reason. A new GPT on this connection either declares
   * the flag or is named here: it states its case. Empty since 2026-12-14:
   * the three GPTs once named here were retired that day, two of them are now
   * answered by GPT-6.1 Sol (and take its flag) and the third is never sent.
   */
  const NOT_MEASURED: Readonly<Record<string, string>> = {}
  const gptOnResponses = LLM_MODELS.filter((m) => m.vendor === "openai" && m.kieFormat === "responses")

  it("is declared by exactly the ten GPT models measured and the two retired ids GPT-6.1 Sol answers", () => {
    expect(LLM_MODELS.filter((m) => m.kieSchemaAlsoInPrompt).map((m) => m.id).sort()).toEqual([
      "gpt-5.4", "gpt-5.5",
      "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra",
      "gpt-6-astra", "gpt-6-sol", "gpt-6.1-sol", "gpt-6.1-terra",
      "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra",
    ])
  })

  it("a model another model answers declares exactly what that model declares", () => {
    for (const m of gptOnResponses.filter((x) => x.kieServedAs)) {
      expect(m.kieSchemaAlsoInPrompt, m.id).toBe(getLlmModel(m.kieServedAs!)?.kieSchemaAlsoInPrompt)
    }
  })

  it("only on a responses-lane model whose structured mode is `responses-json-schema`, which it keeps", () => {
    for (const m of LLM_MODELS.filter((x) => x.kieSchemaAlsoInPrompt)) {
      expect(m.kieFormat, m.id).toBe("responses")
      expect(m.structuredOutputMode, m.id).toBe("responses-json-schema")
      // `text.format` is still sent: the schema is counted, and trust is unchanged.
      expect(llmSendsSchema(m.id), m.id).toBe(true)
      // Distinct from the flag that REPLACES the request field.
      expect(m.kieSchemaInPrompt, m.id).toBeUndefined()
    }
  })

  it("every GPT on the responses lane declares it or is named with its reason — retired ones included, unless nothing serves them", () => {
    // A retired GPT still runs (on its own endpoint or on the one that answers
    // it), so it states its case like any other; only a model no call is ever
    // sent for (`noLongerServed`) has none to state.
    for (const m of gptOnResponses.filter((x) => !x.noLongerServed)) {
      const declared = m.kieSchemaAlsoInPrompt === true
      const exempt = Object.hasOwn(NOT_MEASURED, m.id)
      expect(declared || exempt, `${m.id}: declare kieSchemaAlsoInPrompt or name it in NOT_MEASURED with its reason`).toBe(true)
    }
  })

  it("every exemption names a registered GPT on the responses lane that does not declare it", () => {
    for (const [id, reason] of Object.entries(NOT_MEASURED)) {
      const m = getLlmModel(id)
      expect(m?.id, id).toBe(id)
      expect(gptOnResponses.map((x) => x.id), id).toContain(id)
      expect(m?.kieSchemaAlsoInPrompt, id).toBeUndefined()
      expect(reason.length, id).toBeGreaterThan(0)
    }
  })

  it("no other vendor on the responses lane declares it (they were not measured)", () => {
    for (const m of LLM_MODELS.filter((x) => x.kieFormat === "responses" && x.vendor !== "openai")) {
      expect(m.kieSchemaAlsoInPrompt, m.id).toBeUndefined()
    }
  })
})
