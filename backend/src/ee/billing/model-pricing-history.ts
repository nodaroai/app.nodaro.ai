/**
 * The price list's history (`model_pricing_changes`, migration 901): reading
 * it, and turning one recorded change back.
 *
 * Every change of a row's price, switch, tier restriction or lock, and every
 * row created or deleted, is written by a database trigger whoever writes,
 * filed under its source: `admin` (an admin's save), `revert` (a change turned
 * back), `unlock` (an admin chose to follow the seeded price again), `seed` (a
 * release's `seed_model_price`) or `system` (anything else: a plain migration
 * statement, the cost-shortfall sweep, a hand edit).
 *
 * A revert turns back what the change did, through the one write of the
 * admin routes (model-pricing-write.ts), and is itself recorded (source
 * `revert`, naming the change it reverts):
 *   - a change that created the row: the row is deleted;
 *   - a change that deleted the row: the row is created again whole, as it
 *     was (price, switch, tier restriction, category, lock);
 *   - an update: only the columns that change moved go back, and each only
 *     while it still holds what the change left (the database checks it under
 *     the row's lock, `expected`); a column changed again since is kept, and
 *     the answer names it. A model switched off since (by an admin or
 *     automatically), or limited to a plan since, stays so. A row deleted
 *     since is created again with the values it had before the change (an
 *     insert: a row somebody created meanwhile is left as it is, and the
 *     answer says so). A change that moved nothing an
 *     undo puts back (one that only locked the row), or whose every part
 *     changed again since, has nothing to undo.
 * A revert is an admin's price decision, so it locks the row when it changes
 * the price, and puts back a lock the change cleared; it never clears one
 * (only "follow the seeded price again" does).
 *
 * An undo of the price alone (`priceRevertPlanOf`, the price sheet's "Undo")
 * is a narrower thing: of a change that moved the price, at any depth of the
 * history, it puts the price back to what it was BEFORE that change, whatever
 * the price was changed to since, and writes nothing else of the row. Its
 * guard is not what the change left but the price the admin saw on the
 * screen: the database writes only while the price is still that one.
 */
import { supabase } from "../../lib/supabase.js"
import { isMissingColumnError, isMissingTableError } from "../../lib/postgrest-errors.js"
import type { ModelPricingFields, ModelPricingWrite } from "./model-pricing-write.js"

/** The table migration 901 creates. */
export const MODEL_PRICING_CHANGES_TABLE = "model_pricing_changes"

export type ModelPricingChangeSource = "admin" | "revert" | "unlock" | "seed" | "system"

/** One recorded change, as the table stores it. */
export interface ModelPricingChange {
  readonly id: string
  readonly model_identifier: string
  readonly change_kind: "created" | "updated" | "deleted"
  readonly old_credit_cost: number | null
  readonly new_credit_cost: number | null
  readonly old_is_enabled: boolean | null
  readonly new_is_enabled: boolean | null
  readonly old_tier_restriction: string | null
  readonly new_tier_restriction: string | null
  readonly old_admin_locked: boolean | null
  readonly new_admin_locked: boolean | null
  readonly category: string | null
  readonly source: ModelPricingChangeSource
  readonly changed_by: string | null
  readonly reason: string | null
  readonly reverts: string | null
  readonly changed_at: string
}

/** A page of the history: newest first. */
export type ModelPricingChangesRead =
  | { readonly ok: true; readonly data: ReadonlyArray<ModelPricingChange>; readonly next: string | null }
  | { readonly ok: false; readonly reason: "not_available" | "invalid_cursor" | "read_failed"; readonly message: string }

const NOT_AVAILABLE = "The price list's history is not in this database yet."

/** A page cursor: the last row's time and id (rows written by one transaction share their time). */
function cursorOf(row: ModelPricingChange): string {
  return `${row.changed_at}|${row.id}`
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}(?::?\d{2})?))\|([0-9a-f-]{36})$/i

/** The changes, newest first: of one id or of every id, `limit` at a time, after `cursor` (the previous page's `next`). */
export async function readModelPricingChanges(options: { readonly identifier?: string; readonly limit: number; readonly cursor?: string }): Promise<ModelPricingChangesRead> {
  let query = supabase
    .from(MODEL_PRICING_CHANGES_TABLE)
    .select("*")
    .order("changed_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(options.limit)
  if (options.identifier) query = query.eq("model_identifier", options.identifier)
  if (options.cursor) {
    const at = CURSOR.exec(options.cursor)
    if (!at) return { ok: false, reason: "invalid_cursor", message: "cursor must be the `next` of a previous page" }
    const [, time, id] = at
    query = query.or(`changed_at.lt."${time}",and(changed_at.eq."${time}",id.lt.${id})`)
  }
  const { data, error } = await query
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return { ok: false, reason: "not_available", message: NOT_AVAILABLE }
    return { ok: false, reason: "read_failed", message: error.message }
  }
  const rows = (data ?? []) as ModelPricingChange[]
  const last = rows[rows.length - 1]
  return { ok: true, data: rows, next: rows.length === options.limit && last ? cursorOf(last) : null }
}

/** One recorded change by its id. */
export async function readModelPricingChange(
  changeId: string,
): Promise<{ readonly ok: true; readonly change: ModelPricingChange | null } | { readonly ok: false; readonly reason: "not_available" | "read_failed"; readonly message: string }> {
  const { data, error } = await supabase.from(MODEL_PRICING_CHANGES_TABLE).select("*").eq("id", changeId).maybeSingle()
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return { ok: false, reason: "not_available", message: NOT_AVAILABLE }
    return { ok: false, reason: "read_failed", message: error.message }
  }
  return { ok: true, change: (data ?? null) as ModelPricingChange | null }
}

/**
 * How `change` is turned back (see the module comment): one write, with the
 * write that creates the row again when an update's row is gone (`ifGone`),
 * or nothing to undo.
 */
export type RevertPlan =
  /** `why: "at-price"`: an undo of the price alone, and the price the admin saw is already the one it would put back. */
  | { readonly kind: "nothing"; readonly why?: "at-price" }
  | { readonly kind: "write"; readonly write: ModelPricingWrite; readonly ifGone?: ModelPricingWrite }

/** The columns an update moved that an undo puts back, with the values the change left in them. */
function movedByUpdate(change: ModelPricingChange): { readonly fields: ModelPricingFields; readonly expected: ModelPricingFields } {
  const priceMoved = change.old_credit_cost !== change.new_credit_cost && change.old_credit_cost !== null
  const switchMoved = change.old_is_enabled !== change.new_is_enabled && change.old_is_enabled !== null
  const tierMoved = change.old_tier_restriction !== change.new_tier_restriction
  const lockCleared = change.old_admin_locked === true && change.new_admin_locked !== true
  return {
    fields: {
      ...(priceMoved ? { credit_cost: change.old_credit_cost as number } : {}),
      ...(switchMoved ? { is_enabled: change.old_is_enabled as boolean } : {}),
      ...(tierMoved ? { tier_restriction: change.old_tier_restriction } : {}),
      ...(lockCleared ? { admin_locked: true } : {}),
    },
    expected: {
      ...(priceMoved && change.new_credit_cost !== null ? { credit_cost: change.new_credit_cost } : {}),
      ...(switchMoved && change.new_is_enabled !== null ? { is_enabled: change.new_is_enabled } : {}),
      ...(tierMoved ? { tier_restriction: change.new_tier_restriction } : {}),
      // The change cleared the lock: it is locked again only while it is still unlocked.
      ...(lockCleared ? { admin_locked: false } : {}),
    },
  }
}

/** The row as it was before `change`, whole: what a revert creates when the row is gone. */
function rowBefore(change: ModelPricingChange): ModelPricingFields {
  const price = change.old_credit_cost ?? change.new_credit_cost
  return {
    ...(price !== null ? { credit_cost: price } : {}),
    is_enabled: change.old_is_enabled ?? true,
    tier_restriction: change.old_tier_restriction,
    ...(change.category !== null ? { category: change.category } : {}),
    ...(change.old_admin_locked === true ? { admin_locked: true } : {}),
  }
}

export function revertPlanOf(change: ModelPricingChange, actorUserId: string | null, reason: string | null): RevertPlan {
  const common = { target: { identifier: change.model_identifier }, actorUserId, source: "revert" as const, reason, reverts: change.id }
  if (change.change_kind === "created") return { kind: "write", write: { ...common, op: "delete" } }
  if (change.change_kind === "deleted") return { kind: "write", write: { ...common, op: "upsert", fields: rowBefore(change), lockOnPriceChange: true } }
  const { fields, expected } = movedByUpdate(change)
  if (Object.keys(fields).length === 0) return { kind: "nothing" }
  // A row deleted since is created again, never written over: one somebody created meanwhile is left as it is.
  const recreate: ModelPricingWrite = { ...common, op: "insert", fields: rowBefore(change), lockOnPriceChange: true }
  return { kind: "write", write: { ...common, op: "update", fields, expected, lockOnPriceChange: true }, ifGone: recreate }
}

/**
 * How the price alone is put back to what it was before `change` (see the
 * module comment): one write of `credit_cost`, made only while the price is
 * still `seenCredits`, the price the admin saw. The switch, the tier
 * restriction and the category are never written; the lock is set as any
 * save of a price sets it, and never cleared. Nothing to undo for a change
 * that moved no price (a switch, a lock, a row created or deleted), or when
 * the price seen is already the one before the change. A row deleted since is
 * created again as it was before the change, as any undo of that change does
 * (`ifGone`).
 */
export function priceRevertPlanOf(change: ModelPricingChange, seenCredits: number, actorUserId: string | null, reason: string | null): RevertPlan {
  const before = change.old_credit_cost
  if (change.change_kind !== "updated" || before === null || change.new_credit_cost === null || before === change.new_credit_cost) return { kind: "nothing" }
  if (seenCredits === before) return { kind: "nothing", why: "at-price" }
  const common = { target: { identifier: change.model_identifier }, actorUserId, source: "revert" as const, reason, reverts: change.id }
  const recreate: ModelPricingWrite = { ...common, op: "insert", fields: rowBefore(change), lockOnPriceChange: true }
  return {
    kind: "write",
    write: { ...common, op: "update", fields: { credit_cost: before }, expected: { credit_cost: seenCredits }, lockOnPriceChange: true },
    ifGone: recreate,
  }
}
