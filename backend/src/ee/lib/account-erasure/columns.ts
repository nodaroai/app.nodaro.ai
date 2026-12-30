/**
 * What erasing an account does to every table column that names it.
 *
 * The columns themselves are never listed here: the database answers them
 * when asked (`admin_user_erasure_inventory`, migration 999125), so a table
 * added tomorrow is found tomorrow. This file only says what to do with a
 * column whose default is wrong. The default follows from what deleting the
 * auth user does to the column:
 *
 *   - cascade      the row goes with the account;
 *   - set_null     the row stays, no longer naming the account;
 *   - no_action / restrict / set_default
 *                  the deletion would be refused while such a row exists, so
 *                  the erase refuses first (a blocker), unless an override
 *                  below handles the rows;
 *   - name         an account-named column with no foreign key: its rows must
 *                  be gone once the account is (a parent row or a trigger takes
 *                  them), unless an override says otherwise.
 *
 * After the erase every column must count zero rows for the account, except a
 * column marked `retained` (kept on purpose, by account id only, for the
 * reason given). A count that cannot be read fails the erase, never passes it.
 */

export type ColumnPlan =
  /** Deleting the auth user deletes these rows. */
  | { readonly kind: "cascade" }
  /** Deleting the auth user keeps these rows and clears the link to the account. */
  | { readonly kind: "unlinked"; readonly reason: string }
  /** Deleted by the erase before the auth user is. */
  | { readonly kind: "delete_first"; readonly reason: string }
  /** The column is set to null by the erase before the auth user is deleted. */
  | { readonly kind: "unlink_first"; readonly reason: string }
  /** The record stays; its personal fields (and the link) are scrubbed first. */
  | { readonly kind: "scrub_first"; readonly reason: string; readonly fields: readonly string[] }
  /** Expected gone with the account; whatever a parent row left behind is deleted after it. */
  | { readonly kind: "sweep_after"; readonly reason: string }
  /** Gone with the account through a parent row or a trigger; a row left is a failure. */
  | { readonly kind: "expected_gone" }
  /** Kept on purpose, naming the account by id only. */
  | { readonly kind: "retained"; readonly reason: string }
  /** While such a row exists the account is not erased. */
  | { readonly kind: "blocker"; readonly reason: string }

export type OnDelete = "cascade" | "set_null" | "set_default" | "restrict" | "no_action"

/** One line of the database's answer (migration 999125). */
export interface InventoryRow {
  readonly table_schema: string
  readonly table_name: string
  readonly column_name: string
  /** `auth.users` / `profiles` for a foreign key, `name` for a column with none. */
  readonly link: string
  readonly on_delete: OnDelete | null
  /** Null when it could not be counted; `error` says why. */
  readonly row_count: number | null
  readonly error: string | null
}

export const columnKey = (schema: string, table: string, column: string): string => `${schema}.${table}.${column}`

const ADMIN_ATTRIBUTION = "Who last changed an admin setting. Cleared, the setting stays."
const RETAINED_COPY = "Bytes kept for a workflow that outlives the account (a shared workspace); the cleanup deletes the rest."
const RETAINED_GC = "A deletion task for stored bytes. Account id only, no personal data; it must run to remove the bytes."
const LEDGER = "Settlement ledger of a paid run. Account id only."

/** Every column whose plan is not its default. Keyed `schema.table.column`. */
export const COLUMN_OVERRIDES: Readonly<Record<string, ColumnPlan>> = {
  // Refused by the database while rows exist (no action / restrict).
  "public.app_earnings.runner_id": { kind: "delete_first", reason: "Their runs of other people's monetized apps, in credits." },
  "public.app_earnings.creator_id": { kind: "delete_first", reason: "What their own monetized apps earned, in credits." },
  "public.workflow_templates.creator_id": { kind: "delete_first", reason: "Templates they published." },
  "public.app_settings.updated_by": { kind: "unlink_first", reason: ADMIN_ATTRIBUTION },
  "public.credit_anomalies.resolved_by": { kind: "unlink_first", reason: ADMIN_ATTRIBUTION },
  "public.llm_prompt_versions.created_by": { kind: "unlink_first", reason: ADMIN_ATTRIBUTION },
  "public.node_defaults.updated_by": { kind: "unlink_first", reason: ADMIN_ATTRIBUTION },
  "public.organizations.owner_user_id": {
    kind: "blocker",
    reason: "They own an organization. Transfer it to another member or delete it first.",
  },
  "storage.objects.owner": { kind: "blocker", reason: "Supabase Storage objects they own. This deployment does not use Supabase Storage; look before erasing." },
  "storage.buckets.owner": { kind: "blocker", reason: "A Supabase Storage bucket they own." },
  "public.deployment_payer_settings.payer_user_id": { kind: "blocker", reason: "The deployment's billing account." },

  // Kept by the database without the link, but holding the person's own words or address.
  "public.admin_messages.user_id": { kind: "delete_first", reason: "Messages the team sent them, with their email address." },
  "public.app_runs.runner_id": { kind: "delete_first", reason: "Their runs of published apps, with what they put in." },
  "public.app_earnings.app_creator_id_snapshot": { kind: "unlink_first", reason: "Who made the app when it was run." },
  "public.deployment_allowance_pending.applied_user_id": { kind: "unlink_first", reason: "Which account a pending allowance went to." },
  "public.content_rights_confirmations.user_id": {
    kind: "scrub_first",
    reason: "A rights declaration is a legal record: it stays, without their email, address and browser.",
    fields: ["user_id", "email", "ip", "user_agent"],
  },
  "public.content_rights_authorizations.user_id": {
    kind: "scrub_first",
    reason: "A standing rights authorization is a legal record: it stays, without their email, address and browser.",
    fields: ["user_id", "email", "ip", "user_agent"],
  },

  // Account-named columns without a foreign key.
  "public.content_rights_confirmations.runner_user_id": {
    kind: "retained",
    reason: "A rights declaration they made in someone else's app: a legal record the database keeps unchangeable.",
  },
  "public.content_restrictions.owner_user_id": { kind: "retained", reason: "A restriction an admin placed on their content: a legal record." },
  "public.retained_images.user_id": { kind: "retained", reason: RETAINED_COPY },
  "public.retained_videos.user_id": { kind: "retained", reason: RETAINED_COPY },
  "public.retained_image_copies.user_id": { kind: "retained", reason: RETAINED_COPY },
  "public.retained_video_copies.user_id": { kind: "retained", reason: RETAINED_COPY },
  "public.retained_job_images.user_id": { kind: "retained", reason: RETAINED_COPY },
  "public.retained_job_videos.user_id": { kind: "retained", reason: RETAINED_COPY },
  "public.retained_image_gc.user_id": { kind: "retained", reason: RETAINED_GC },
  "public.retained_video_gc.user_id": { kind: "retained", reason: RETAINED_GC },
  "public.video_route_debts.user_id": { kind: "retained", reason: LEDGER },
  "public.video_route_deferred_repayments.user_id": { kind: "retained", reason: LEDGER },
  "public.copilot_messages.user_id": { kind: "sweep_after", reason: "Their assistant messages, also on workflows a shared workspace keeps." },
  "public.copilot_turns.user_id": { kind: "sweep_after", reason: "Their assistant turns, also on workflows a shared workspace keeps." },
  "public.llm_side_holds.user_id": { kind: "sweep_after", reason: "Credit holds of their text runs." },
  "public.recast_audio_bases.user_id": { kind: "sweep_after", reason: "Audio analysis of their recast runs." },
  "public.run_releases.user_id": { kind: "sweep_after", reason: "Release records of their runs." },
  "public.webhook_deliveries.user_id": { kind: "sweep_after", reason: "Deliveries of their webhooks." },
}

/** What erasing does with this column, its override first. */
export function planFor(row: Pick<InventoryRow, "table_schema" | "table_name" | "column_name" | "link" | "on_delete">): ColumnPlan {
  const override = COLUMN_OVERRIDES[columnKey(row.table_schema, row.table_name, row.column_name)]
  if (override) return override
  if (row.link === "name") return { kind: "expected_gone" }
  switch (row.on_delete) {
    case "cascade":
      return { kind: "cascade" }
    case "set_null":
      return { kind: "unlinked", reason: "Kept without the link to the account." }
    default:
      return {
        kind: "blocker",
        reason: `The database refuses to delete the account while ${row.table_name}.${row.column_name} names it, and the erase does not know these rows yet.`,
      }
  }
}

/** Whether rows of this column may still name the account after a finished erase. */
export function mayRemain(plan: ColumnPlan): boolean {
  return plan.kind === "retained"
}
