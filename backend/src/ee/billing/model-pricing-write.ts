/**
 * THE write of a price-list row (`model_pricing`) by the admin routes: Admin →
 * Models' save (and a plugin's save for an admin, model-pricing-save.ts), the
 * price list's create / switch / delete routes (ee/routes/admin-model-pricing.ts), the LLM
 * models' switch (ee/routes/admin-llm-models.ts), and the price sheet's
 * revert and "follow the seeded price again" (ee/routes/admin-price-sheet.ts).
 *
 * One database function does it (`admin_write_model_pricing`, migration 901):
 *   - the row's history (`model_pricing_changes`) is written by a trigger with
 *     the write's source, the admin it is for, a reason and the change it
 *     reverts, in the same transaction as the write;
 *   - the admin's lock (`admin_locked`): set when the write changes the price
 *     and `lockOnPriceChange` is asked for (or set or cleared explicitly), so a
 *     later seed (`seed_model_price`) leaves the admin's price alone.
 *
 * Staging runs this code on the production database before the migration
 * reaches main: while the function is not there, the same write is made as
 * before (no history row, no lock) and `recorded` says so.
 *
 * This process's price caches are dropped after every write; other processes
 * follow through the price list's version (model-pricing-version.ts).
 */
import { supabase } from "../../lib/supabase.js"
import { isMissingFunctionError } from "../../lib/postgrest-errors.js"
import { invalidateModelPricingCache } from "./credits.js"

/** The database function of migration 901. */
export const MODEL_PRICING_WRITE_FN = "admin_write_model_pricing"

/** Who a write is filed under in the history. */
export type ModelPricingWriteSource = "admin" | "revert" | "unlock"

/** The columns a write may set; a key left out leaves its column as it is. */
export interface ModelPricingFields {
  readonly credit_cost?: number
  readonly is_enabled?: boolean
  readonly tier_restriction?: string | null
  readonly category?: string | null
  readonly display_name?: string | null
  readonly admin_locked?: boolean
}

/** The row a write names: by its identifier, or by its row id (the routes that address `model_pricing.id`). */
export type ModelPricingTarget = { readonly identifier: string } | { readonly rowId: string }

export interface ModelPricingWrite {
  /**
   * `update`: an existing row (none: `row` null). `upsert`: created when absent (by identifier only).
   * `insert`: created only when absent, never an update of a row that exists (that answers `row` null;
   * by identifier only). `delete`.
   */
  readonly op: "update" | "upsert" | "insert" | "delete"
  readonly target: ModelPricingTarget
  readonly fields?: ModelPricingFields
  /** Lock the row when this write changes its price (a created row counts as changed). An explicit `admin_locked` wins. */
  readonly lockOnPriceChange?: boolean
  readonly actorUserId: string | null
  readonly source: ModelPricingWriteSource
  readonly reason?: string | null
  /** The history row this write reverts. */
  readonly reverts?: string | null
  /**
   * An undo: per column of `fields`, the value the undone change left there.
   * The database sets a column only while it still holds that value (checked
   * under the row's lock); one changed again since is left, and named in `kept`.
   */
  readonly expected?: ModelPricingFields
}

export type ModelPricingWriteResult =
  /**
   * `row`: the row after the write (the deleted row for a delete); null when no row was named.
   * `recorded`: false on a database without migration 901. `kept`: the columns of an undo
   * (`expected`) left as they are because they changed again since; empty otherwise.
   */
  | { readonly ok: true; readonly row: Record<string, unknown> | null; readonly recorded: boolean; readonly kept: readonly string[] }
  | { readonly ok: false; readonly error: string }

/** The key the database adds to an undo's answer: the columns it left. */
const KEPT_KEY = "_kept"

/** The function itself is not in the database (staging ahead of the migration): never another function's error. */
function writeFunctionMissing(error: unknown): boolean {
  if (!isMissingFunctionError(error)) return false
  const record = error as { message?: unknown; hint?: unknown }
  const message = typeof record.message === "string" ? record.message : ""
  const hint = typeof record.hint === "string" ? record.hint : ""
  // PostgREST also answers PGRST202 for an EXISTING function called with arguments no signature
  // matches, and then offers that same function in its hint: a real error, never the fallback.
  return message.includes(MODEL_PRICING_WRITE_FN) && !hint.includes(MODEL_PRICING_WRITE_FN)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Writes one row (see the module comment). Never throws for a database answer. */
export async function writeModelPricing(write: ModelPricingWrite): Promise<ModelPricingWriteResult> {
  if ((write.op === "upsert" || write.op === "insert") && !("identifier" in write.target)) {
    return { ok: false, error: "an upsert or an insert names its row by identifier" }
  }
  const { data, error } = await supabase.rpc(MODEL_PRICING_WRITE_FN, {
    p_op: write.op,
    p_identifier: "identifier" in write.target ? write.target.identifier : null,
    p_row_id: "rowId" in write.target ? write.target.rowId : null,
    p_fields: write.fields ?? {},
    p_lock_on_price_change: write.lockOnPriceChange === true,
    // History names an account by its id; anything else is filed with no actor, never a failed save.
    p_actor: write.actorUserId && UUID.test(write.actorUserId) ? write.actorUserId : null,
    p_source: write.source,
    p_reason: write.reason ?? null,
    p_reverts: write.reverts ?? null,
    // Sent only for an undo: every other write calls the function as it always has.
    ...(write.expected ? { p_expected: write.expected } : {}),
  })
  if (!error) {
    invalidateModelPricingCache()
    const answer = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null
    if (!answer) return { ok: true, row: null, recorded: true, kept: [] }
    const { [KEPT_KEY]: kept, ...row } = answer
    return { ok: true, row, recorded: true, kept: Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : [] }
  }
  if (!writeFunctionMissing(error)) return { ok: false, error: error.message }
  return writeWithoutHistory(write)
}

/**
 * The write as the routes made it before migration 901: the same columns
 * (the lock has no column yet), no history row. Only while the database has
 * no `admin_write_model_pricing`.
 */
async function writeWithoutHistory(write: ModelPricingWrite): Promise<ModelPricingWriteResult> {
  const { admin_locked: _lock, ...fields } = write.fields ?? {}
  const stamped = { ...fields, updated_at: new Date().toISOString() }
  const [column, value] = "identifier" in write.target ? ["model_identifier", write.target.identifier] : ["id", write.target.rowId]

  let answer: { data: unknown; error: { message: string } | null }
  if (write.op === "delete") {
    answer = await supabase.from("model_pricing").delete().eq(column, value).select("*").maybeSingle()
  } else if (write.op === "upsert") {
    answer = await supabase
      .from("model_pricing")
      .upsert({ model_identifier: value, ...stamped }, { onConflict: "model_identifier" })
      .select()
      .single()
  } else if (write.op === "insert") {
    // A row that exists is left as it is: no row answers.
    answer = await supabase
      .from("model_pricing")
      .upsert({ model_identifier: value, ...stamped }, { onConflict: "model_identifier", ignoreDuplicates: true })
      .select()
      .maybeSingle()
  } else {
    answer = await supabase.from("model_pricing").update(stamped).eq(column, value).select().maybeSingle()
  }
  if (answer.error) return { ok: false, error: answer.error.message }
  invalidateModelPricingCache()
  const row = answer.data && typeof answer.data === "object" ? (answer.data as Record<string, unknown>) : null
  // There is no history to undo from before the migration: nothing is checked, nothing kept.
  return { ok: true, row, recorded: false, kept: [] }
}
