/**
 * The price list's own admin routes (`model_pricing`): list it, create or
 * update a row, switch a model on or off, delete a row. Every write goes
 * through the one write of the admin routes (ee/billing/model-pricing-write.ts),
 * which records it in the price list's history; each takes an optional
 * `reason` kept there. Reads answer an admin (`requireAdmin`); writes move a
 * price or a switch, so they take the money gate (`requirePlatformOperator`).
 * The price sheet's routes are ee/routes/admin-price-sheet.ts; Admin -> Models'
 * save is ee/routes/admin-credits.ts. A failure the admin cannot act on
 * answers a general sentence; the database's own message is logged.
 *
 * Where the deployment hides its provider details these routes answer in
 * charged prices, and a price sent is a charged price
 * (ee/billing/charged-price-entry.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { formatZodError } from "../../lib/zod-error.js"
import { noteModelSwitch } from "../../lib/model-switch.js"
import { providerDetailsHidden } from "../../lib/provider-details.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { writeModelPricing } from "../billing/model-pricing-write.js"
import { creditCostSchema, modelPricingReasonSchema } from "../billing/model-pricing-save.js"
import { LANE_PRICE_ID_PATTERNS, chargedPricingRow, chargedPricingRows, servedPricingRow, servedPricingRows } from "../billing/model-pricing-served.js"

/**
 * The price list in charged prices (ee/billing/charged-price-entry.ts), loaded
 * only where provider details are hidden: a deployment that shows them never
 * loads it, so its answers are as they were.
 */
const chargedPrices = () => import("../billing/charged-price-entry.js")

const upsertModelPricingBody = z.object({
  modelIdentifier: z.string().min(1),
  displayName: z.string().min(1),
  category: z.enum(["image", "video", "tts", "music", "audio", "processing", "script"]),
  // model_pricing.credit_cost is a whole number of credits, within its column.
  creditCost: creditCostSchema,
  isEnabled: z.boolean().optional().default(true),
  tierRestriction: z.string().optional().default("free"),
  /** Why, as the price list's history keeps it. */
  reason: modelPricingReasonSchema.optional(),
})

const modelIdParams = z.object({
  id: z.string().uuid(),
})

const toggleModelBody = z.object({
  isEnabled: z.boolean(),
  reason: modelPricingReasonSchema.optional(),
})

const deleteModelBody = z
  .object({ reason: modelPricingReasonSchema.optional() })
  .nullish()

/** What a failure the admin cannot act on says; the database's own message is logged. */
const INTERNAL = "The price list could not be read or written just now. Try again."

/** Logs `detail` and answers the general sentence. */
function logged(req: FastifyRequest, what: string, detail: string): string {
  req.log.error({ detail }, `[admin-model-pricing] ${what}`)
  return INTERNAL
}

export async function adminModelPricingRoutes(app: FastifyInstance) {
  /**
   * GET /v1/admin/model-pricing
   * List all model pricing entries
   */
  app.get("/v1/admin/model-pricing", { preHandler: requireAdmin }, async (req, reply) => {
    const query = req.query as Record<string, string | undefined>
    const limit = Math.min(200, Math.max(1, parseInt(query.limit ?? "100", 10) || 100))
    const offset = Math.max(0, parseInt(query.offset ?? "0", 10) || 0)

    const listed = supabase.from("model_pricing").select("*", { count: "exact" })
    // Where provider details are hidden, a price id named for a lane is neither listed nor counted (model-pricing-served.ts).
    const kept = providerDetailsHidden() ? LANE_PRICE_ID_PATTERNS.reduce((query, pattern) => query.not("model_identifier", "like", pattern), listed) : listed
    const { data, error, count } = await kept
      .order("category", { ascending: true })
      // A total order: `category` alone ties, and offset pages over tied rows
      // can repeat one row and never return another.
      .order("model_identifier", { ascending: true })
      .range(offset, offset + limit - 1)

    if (error) {
      return reply.status(500).send({
        error: { code: "internal_error", message: logged(req, "the price list could not be read", error.message) },
      })
    }

    // Where provider details are hidden, in charged prices only.
    if (providerDetailsHidden()) return { data: chargedPricingRows(data ?? [], await (await chargedPrices()).loadChargedPricing()), total: count ?? 0, limit, offset }
    return { data: servedPricingRows(data ?? []), total: count ?? 0, limit, offset }
  })

  /**
   * POST /v1/admin/model-pricing
   * Create or update model pricing (upsert on model_identifier)
   */
  app.post("/v1/admin/model-pricing", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const parsed = upsertModelPricingBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { modelIdentifier, displayName, category, creditCost, isEnabled, tierRestriction, reason } = parsed.data

    // Where provider details are hidden `creditCost` is the price a run is charged: stored as the price whose charge
    // it is exactly, refused (400) where none is or where the platform sets the price and it is not sent as it is.
    const charged = providerDetailsHidden() ? await chargedPrices() : null
    const pricing = charged ? await charged.loadChargedPricing() : null
    const save = charged && pricing ? await charged.chargedSaveOf(pricing, modelIdentifier, creditCost) : null
    if (save?.kind === "unread") {
      return reply.status(500).send({
        error: { code: "internal_error", message: logged(req, "a price-list row could not be read", save.message) },
      })
    }
    if (save?.kind === "refuse") return reply.status(400).send(save.body)
    // The price written: as sent; where provider details are hidden the one whose charge was sent, or none (left as it is).
    const stored = save === null ? creditCost : save.base

    // The one write of the admin routes (ee/billing/model-pricing-write.ts): the row's
    // history, and the admin's lock when this sets or changes its price.
    const saved = await writeModelPricing({
      op: "upsert",
      target: { identifier: modelIdentifier },
      fields: {
        display_name: displayName,
        category,
        ...(stored !== undefined ? { credit_cost: stored } : {}),
        is_enabled: isEnabled,
        tier_restriction: tierRestriction,
      },
      lockOnPriceChange: true,
      actorUserId: req.userId ?? null,
      source: "admin",
      reason: reason || null,
    })

    if (!saved.ok) {
      return reply.status(500).send({
        error: { code: "internal_error", message: logged(req, "a price-list row could not be written", saved.error) },
      })
    }

    // The switch also hides the model (lib/model-switch.ts).
    noteModelSwitch(modelIdentifier, isEnabled)
    if (pricing) return { data: chargedPricingRow(saved.row, pricing) }
    return { data: servedPricingRow(saved.row) }
  })

  /**
   * PUT /v1/admin/model-pricing/:id/toggle
   * Enable or disable a model
   */
  app.put<{
    Params: { id: string }
  }>("/v1/admin/model-pricing/:id/toggle", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const paramsResult = modelIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid ID",
        },
      })
    }

    const bodyResult = toggleModelBody.safeParse(req.body)
    if (!bodyResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: bodyResult.error.issues[0]?.message ?? "Invalid request",
        },
      })
    }

    const { id } = paramsResult.data
    const { isEnabled, reason } = bodyResult.data

    // A switch, not a price: it never locks the row (ee/billing/model-pricing-write.ts).
    const saved = await writeModelPricing({
      op: "update",
      target: { rowId: id },
      fields: { is_enabled: isEnabled },
      actorUserId: req.userId ?? null,
      source: "admin",
      reason: reason || null,
    })

    if (!saved.ok) {
      return reply.status(500).send({
        error: { code: "internal_error", message: logged(req, "a price-list row could not be written", saved.error) },
      })
    }
    if (!saved.row) {
      return reply.status(404).send({
        error: { code: "not_found", message: "Model pricing entry not found" },
      })
    }

    // The switch also hides the model (lib/model-switch.ts); the row is
    // addressed by its id, so the identifier comes back with it.
    const identifier = saved.row.model_identifier
    if (typeof identifier === "string") noteModelSwitch(identifier, isEnabled)
    // Where provider details are hidden, in charged prices.
    if (providerDetailsHidden()) return { data: chargedPricingRow(saved.row, await (await chargedPrices()).loadChargedPricing()) }
    return { data: servedPricingRow(saved.row) }
  })

  /**
   * DELETE /v1/admin/model-pricing/:id
   * Delete a model pricing entry
   */
  app.delete<{
    Params: { id: string }
  }>("/v1/admin/model-pricing/:id", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const paramsResult = modelIdParams.safeParse(req.params)
    if (!paramsResult.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsResult.error.issues[0]?.message ?? "Invalid ID",
        },
      })
    }

    const { id } = paramsResult.data
    const body = deleteModelBody.safeParse(req.body)
    const reason = body.success ? body.data?.reason : undefined

    // The deleted row is kept in the price list's history, so it can be put back (revert).
    const saved = await writeModelPricing({
      op: "delete",
      target: { rowId: id },
      actorUserId: req.userId ?? null,
      source: "admin",
      reason: reason || null,
    })

    if (!saved.ok) {
      return reply.status(500).send({
        error: { code: "internal_error", message: logged(req, "a price-list row could not be written", saved.error) },
      })
    }

    // A deleted row has no switch any more (lib/model-switch.ts): a model
    // whose row was off stops being hidden here at once, not after the TTL.
    const identifier = saved.row?.model_identifier
    if (typeof identifier === "string") noteModelSwitch(identifier, true)
    return { success: true }
  })
}
