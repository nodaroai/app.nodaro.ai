import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { supabase } from "../../lib/supabase.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { noteModelSwitch } from "../../lib/model-switch.js"
import { writeModelPricing } from "../billing/model-pricing-write.js"
import { PROVIDER_LANE_RUNGS } from "../billing/model-pricing-served.js"
import {
  LLM_MODELS,
  LLM_FEATURE_DEFAULTS,
  LLM_CREDIT_RUNGS,
  llmCreditIdForRung,
  llmTierCreditIds,
  type LlmCreditRung,
  type LlmFeature
} from "@nodaro/shared/llm-models"
/** Derive credit features from the shared LlmFeature type (single source of truth) */
const LLM_CREDIT_FEATURES = Object.keys(LLM_FEATURE_DEFAULTS) as LlmFeature[]

/** The rungs this deployment shows its admins, in ladder order. */
function servedRungs(): readonly LlmCreditRung[] {
  return providerDetailsHidden() ? LLM_CREDIT_RUNGS.filter((rung) => !PROVIDER_LANE_RUNGS.includes(rung)) : LLM_CREDIT_RUNGS
}

/**
 * The price list in charged prices (ee/billing/charged-price-entry.ts), loaded
 * only where provider details are hidden: there a rung's price is what a call
 * is charged, never the list's own price before the markup, from which the
 * markup could be worked out. A deployment that shows them never loads it, so
 * its answer is as it was.
 */
const chargedPrices = () => import("../billing/charged-price-entry.js")

const toggleBody = z.object({
  isEnabled: z.boolean(),
})

export async function adminLlmModelsRoutes(app: FastifyInstance) {
  // GET /v1/admin/llm-models — list all LLM models merged with DB pricing
  app.get("/v1/admin/llm-models", { preHandler: requireAdmin }, async (_req, reply) => {
    const modelIds = LLM_MODELS.map((m) => m.id)
    const featurePatterns = LLM_CREDIT_FEATURES.flatMap((f) => llmTierCreditIds(f))
    const allIdentifiers = [...modelIds, ...featurePatterns]

    const { data: pricingRows, error } = await supabase
      .from("model_pricing")
      .select("model_identifier, credit_cost, is_enabled, tier_restriction, category")
      .in("model_identifier", allIdentifiers)

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: error.message },
      })
    }

    const pricingMap = new Map(
      (pricingRows ?? []).map((r) => [r.model_identifier, r])
    )

    // Build per-feature credit cost map — one entry per credit rung served
    // (economy / standard / premium / premium-direct), from the shared list.
    const rungs = servedRungs()
    const charged = providerDetailsHidden() ? await (await chargedPrices()).loadChargedPricing() : null
    const featureCosts: Record<string, Partial<Record<LlmCreditRung, number | null>>> = {}
    for (const feature of LLM_CREDIT_FEATURES) {
      featureCosts[feature] = Object.fromEntries(
        rungs.map((rung) => {
          const id = llmCreditIdForRung(feature, rung)
          const stored = pricingMap.get(id)?.credit_cost ?? null
          return [rung, charged && stored !== null ? charged.charged(id, stored) : stored]
        }),
      ) as Partial<Record<LlmCreditRung, number | null>>
    }

    // Average credit cost per rung
    const tierCosts = Object.fromEntries(rungs.map((rung) => [rung, null])) as Partial<Record<LlmCreditRung, number | null>>
    for (const tier of rungs) {
      const values = Object.values(featureCosts)
        .map((fc) => fc[tier])
        .filter((v): v is number => v !== null && v !== undefined)
      if (values.length > 0) {
        tierCosts[tier] = Math.round(values.reduce((a, b) => a + b, 0) / values.length)
      }
    }

    // Models array (without duplicated featureCosts/tierCosts)
    const models = LLM_MODELS.map((m) => {
      const dbRow = pricingMap.get(m.id)
      return {
        id: m.id,
        displayName: m.displayName,
        tier: m.tier,
        vendor: m.vendor,
        isEnabled: dbRow?.is_enabled ?? true,
      }
    })

    return { data: { models, tierCosts, featureCosts } }
  })

  // PATCH /v1/admin/llm-models/:modelId — toggle enabled/disabled
  app.patch("/v1/admin/llm-models/:modelId", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const { modelId } = req.params as { modelId: string }

    const bodyResult = toggleBody.safeParse(req.body)
    if (!bodyResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: bodyResult.error.issues[0]?.message ?? "Invalid body",
        },
      })
    }

    const model = LLM_MODELS.find((m) => m.id === modelId)
    if (!model) {
      return reply.status(404).send({
        error: { code: "not_found", message: `LLM model '${modelId}' not found` },
      })
    }

    const { isEnabled } = bodyResult.data

    // A model's switch row (its price lives on the feature rows): the one write of the
    // admin routes (ee/billing/model-pricing-write.ts) keeps its history and never locks it.
    const saved = await writeModelPricing({
      op: "upsert",
      target: { identifier: modelId },
      fields: { credit_cost: 0, is_enabled: isEnabled, category: "llm" },
      actorUserId: req.userId ?? null,
      source: "admin",
    })

    if (!saved.ok) {
      return reply.status(500).send({
        error: { code: "internal_error", message: saved.error },
      })
    }

    // The switch also hides the model (lib/model-switch.ts).
    noteModelSwitch(modelId, isEnabled)
    return { data: { model_identifier: modelId, is_enabled: saved.row?.is_enabled ?? isEnabled } }
  })
}
