/**
 * THE save of one row of the price list (`model_pricing`): what Admin → Models
 * does (`PUT /v1/admin/models/:identifier/pricing`, ee/routes/admin-credits.ts)
 * and what a private plugin does for an admin (`tk.adminPricing.set`,
 * ee/billing/admin-pricing.ts). One function, so the two can never differ:
 *
 *   - the same rule for what may be saved (`modelPricingUpdateSchema`);
 *   - the row is updated in place, never created (an id with no row is not
 *     on the price list the admin edits);
 *   - through the one write of the admin routes (model-pricing-write.ts): the
 *     row's history (`model_pricing_changes`, source `admin`, with who and an
 *     optional reason) and, when the save changes the price, the admin's lock
 *     against later seeds;
 *   - this process's price caches are dropped at once (others within about a
 *     second, through the price list's version), and a switch off or on hides
 *     or shows the model here at once (lib/model-switch.ts);
 *   - every save is filed in the admin audit trail (`admin_actions`) with who
 *     made it and the row before and after. Best effort: the save has already
 *     happened when it is filed, so a failed audit write is logged loudly and
 *     never turns a done save into a reported failure (as lib admin-actions.ts).
 *
 * Who may save is the caller's gate: the admin route's `requirePlatformOperator`,
 * the toolkit's `isPlatformOperator` on the actor it names.
 */
import { z } from "zod"
import { supabase } from "../../lib/supabase.js"
import { noteModelSwitch } from "../../lib/model-switch.js"
import { writeModelPricing, type ModelPricingFields } from "./model-pricing-write.js"
import { MAX_CREDIT_COST } from "../../lib/credit-column-limit.js"

/** The most a price may be: `model_pricing.credit_cost` is a Postgres integer (`lib/credit-column-limit.ts`). */
export { MAX_CREDIT_COST }

/** A price as the price list keeps it: a whole number of credits, 0 up to the column's limit (a larger one is a clear 400, never a database error). */
export const creditCostSchema = z
  .number()
  .int("A price is a whole number of credits")
  .min(0, "A price is 0 credits or more")
  .max(MAX_CREDIT_COST, `A price is at most ${MAX_CREDIT_COST.toLocaleString("en-US")} credits`)

/** What one save may change on a row. */
export const modelPricingUpdateSchema = z.object({
  creditCost: creditCostSchema.optional(),
  isEnabled: z.boolean().optional(),
  tierRestriction: z.string().nullable().optional(),
})
export type ModelPricingUpdate = z.infer<typeof modelPricingUpdateSchema>

/** Why a change was made, as the price list's history keeps it. */
export const modelPricingReasonSchema = z.string().trim().max(500)

/** The `admin_actions.action` of a save of the price list. */
export const MODEL_PRICING_AUDIT_ACTION = "model_pricing_update"

export type ModelPricingSave =
  | { readonly ok: true; readonly row: Record<string, unknown> }
  | { readonly ok: false; readonly error: string }

const AUDITED = "id, credit_cost, is_enabled, tier_restriction"

/**
 * Saves `update` on the row of `identifier`, as `actorUserId` (null: unknown),
 * with an optional `reason` for the history. A save that changes the price
 * locks the row against later seeds. Never throws for a database answer.
 */
export async function updateModelPricing(
  identifier: string,
  update: ModelPricingUpdate,
  actorUserId: string | null,
  options: { readonly reason?: string | null } = {},
): Promise<ModelPricingSave> {
  const fields: ModelPricingFields = {
    ...(update.creditCost !== undefined ? { credit_cost: update.creditCost } : {}),
    ...(update.isEnabled !== undefined ? { is_enabled: update.isEnabled } : {}),
    ...(update.tierRestriction !== undefined ? { tier_restriction: update.tierRestriction } : {}),
  }

  // The row as it was: what the audit row says the save replaced.
  const { data: before } = await supabase.from("model_pricing").select(AUDITED).eq("model_identifier", identifier).maybeSingle()

  const saved = await writeModelPricing({
    op: "update",
    target: { identifier },
    fields,
    lockOnPriceChange: true,
    actorUserId,
    source: "admin",
    reason: options.reason ?? null,
  })
  if (!saved.ok) return { ok: false, error: saved.error }
  if (!saved.row) return { ok: false, error: `No price-list row for "${identifier}"` }
  // The switch also hides the model (lib/model-switch.ts): this process
  // answers at once, sibling instances within the TTL.
  if (update.isEnabled !== undefined) noteModelSwitch(identifier, update.isEnabled)
  await auditModelPricing(identifier, (before ?? null) as Record<string, unknown> | null, saved.row, actorUserId)
  return { ok: true, row: saved.row }
}

/** One `admin_actions` row for a save: who, which row, and its priced fields before and after. Never throws. */
async function auditModelPricing(identifier: string, before: Record<string, unknown> | null, after: Record<string, unknown>, actorUserId: string | null): Promise<void> {
  const targetId = typeof before?.id === "string" ? before.id : typeof after.id === "string" ? after.id : null
  if (!targetId) {
    console.error(`[model-pricing] the save of "${identifier}" by ${actorUserId ?? "an unknown admin"} was not audited: its row has no id`)
    return
  }
  const priced = (row: Record<string, unknown> | null) =>
    row ? { credit_cost: row.credit_cost ?? null, is_enabled: row.is_enabled ?? null, tier_restriction: row.tier_restriction ?? null } : null
  try {
    const { error } = await supabase.from("admin_actions").insert({
      admin_user_id: actorUserId,
      action: MODEL_PRICING_AUDIT_ACTION,
      target_type: "model_pricing",
      target_id: targetId,
      payload: { identifier, before: priced(before), after: priced(after) },
    })
    if (error) console.error(`[model-pricing] the save of "${identifier}" was not audited: ${error.message}`)
  } catch (err) {
    console.error(`[model-pricing] the save of "${identifier}" was not audited: ${err instanceof Error ? err.message : String(err)}`)
  }
}
