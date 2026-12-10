/**
 * Admin → Content Check: the vocabularies, the settings view and the save
 * helpers (`ee/routes/admin-content-check.ts` serves them; the reports'
 * answers are `content-check-reports.ts`).
 *
 * Content-free like the seam (`lib/content-check.ts`): the platform names the
 * hooks' modes and the suppliers' switches; the checker's own settings are
 * drawn from the fields the registered checker declares, and read against
 * them, never named here.
 *
 */
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { updateSettingsRowAt } from "../../lib/video-route-policy-store.js"
import {
  CONTENT_CHECK_SETTING_MODES,
  fitsSettingField,
  getContentChecker,
  resolveCheckerSettings,
  type ContentCheckDecision,
  type ContentCheckFailureEffect,
  type ContentCheckHook,
  type ContentCheckSettingField,
  type ContentCheckSettingMode,
  type ContentCheckSupplier,
} from "../../lib/content-check.js"
import { CONTENT_CHECK_REPLACEMENTS_KEY, contentCheckSettingsApplyReplacement, contentCheckSettingsKey, parseContentCheckSettings, type ContentCheckSettings } from "../../lib/content-check-settings.js"

/** Every save of this per-environment setting is filed under this fixed id. */
export const CONTENT_CHECK_AUDIT_TARGET = "00000000-0000-4000-8000-00000000cc01"

// ---------------------------------------------------------------------------
// The vocabularies, each total over its contract type
// ---------------------------------------------------------------------------

const DECISION_SET: Record<ContentCheckDecision, true> = {
  pass: true,
  would_block: true,
  would_rewrite: true,
  rewritten: true,
  blocked: true,
  skipped: true,
}
export const CONTENT_CHECK_DECISIONS = Object.keys(DECISION_SET) as [ContentCheckDecision, ...ContentCheckDecision[]]

/** The decisions that flag a run: the list's default, and what the Accounts card counts (migration 929 holds the same four). */
export const FLAGGED_DECISIONS: readonly ContentCheckDecision[] = ["would_block", "would_rewrite", "rewritten", "blocked"]

const HOOK_SET: Record<ContentCheckHook, true> = { request: true, result: true }
export const CONTENT_CHECK_HOOKS = Object.keys(HOOK_SET) as [ContentCheckHook, ...ContentCheckHook[]]

const SUPPLIER_SET: Record<ContentCheckSupplier, true> = { "alternate-route": true, fal: true, replicate: true }
export const CONTENT_CHECK_SUPPLIERS = Object.keys(SUPPLIER_SET) as [ContentCheckSupplier, ...ContentCheckSupplier[]]

/**
 * What the page says of each mode a hook can be set to. Total over the modes
 * the settings take: a mode added to the seam does not typecheck until it has
 * its words here.
 */
const MODE_WORDS: { readonly [M in ContentCheckSettingMode]: { readonly label: string; readonly consequence: string } } = {
  off: { label: "Off", consequence: "Nothing is checked." },
  record: {
    label: "Record only",
    consequence:
      "Every check is recorded. Content that fails it is recorded as would block, and the run goes on. "
      + "Two cases still stop the run: a finding the checker marks severe, and a check that cannot answer "
      + "when the installed checker says such a check stops the run.",
  },
  enforce: {
    label: "Enforce",
    consequence:
      "A failing request is refused before it is sent and not charged, or sent with its text adjusted; "
      + "a failing result is withheld, and on a deployment with credits its charge is kept (a check that "
      + "could not answer is refunded). Every check is recorded, and a text sent adjusted "
      + "is shown to admins on the job's page.",
  },
}

export interface ContentCheckModeOption {
  value: ContentCheckSettingMode
  label: string
  consequence: string
}

export function contentCheckModeOptions(): ContentCheckModeOption[] {
  return CONTENT_CHECK_SETTING_MODES.map((value) => ({ value, ...MODE_WORDS[value] }))
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** The stored row, read fresh (never the cache): its settings, and the `updated_at` a save pins. Throws on a database error. */
export async function readContentCheckSettingsRow(): Promise<{ settings: ContentCheckSettings; updatedAt: string | null; saved: boolean }> {
  const key = contentCheckSettingsKey()
  const { data, error } = await supabase.from("app_settings").select("value, updated_at").eq("key", key).maybeSingle()
  if (error) throw new Error(`Could not read ${key}: ${error.message}`)
  const row = data as { value?: unknown; updated_at?: string | null } | null
  return { settings: parseContentCheckSettings(row?.value ?? null), updatedAt: row?.updated_at ?? null, saved: row !== null }
}

export interface ContentCheckSettingsView {
  settings: ContentCheckSettings
  /** null = never saved in this environment (everything off). */
  updatedAt: string | null
  /** The environment the settings belong to. */
  environment: string
  /**
   * The checker this deployment registered: the settings it declares, what a
   * check that cannot answer does to the run (`onFailure`), and the longest
   * the platform waits for an answer (`maxWaitMs`, as registered); null when
   * none is installed.
   */
  checker: { id: string; settingFields: ContentCheckSettingField[]; onFailure: ContentCheckFailureEffect; maxWaitMs: number } | null
  /** The checker's settings as a run reads them: each declared field's saved value when it fits, else its default. */
  checkerSettings: Record<string, unknown>
  /** The modes a hook can be set to, with what each does. */
  modes: ContentCheckModeOption[]
  /** Whether the caller may save (a platform operator). */
  canSave: boolean
}

/** The view of the settings read now. Throws on a database error. */
export async function contentCheckSettingsView(canSave: boolean): Promise<ContentCheckSettingsView> {
  const { settings, updatedAt } = await readContentCheckSettingsRow()
  return contentCheckSettingsViewOf(settings, updatedAt, canSave)
}

/** The view of `settings` as of `updatedAt` (a save answers with what it wrote, never a second read). */
export function contentCheckSettingsViewOf(settings: ContentCheckSettings, updatedAt: string | null, canSave: boolean): ContentCheckSettingsView {
  const checker = getContentChecker()
  const fields = checker ? [...checker.settingFields] : []
  return {
    settings,
    updatedAt,
    environment: getRuntimeEnv(),
    checker: checker ? { id: checker.id, settingFields: fields, onFailure: checker.onFailure, maxWaitMs: checker.maxWaitMs } : null,
    checkerSettings: resolveCheckerSettings(fields, settings.checker),
    modes: contentCheckModeOptions(),
    canSave,
  }
}

/** Why `values` cannot be saved as the checker's settings, or null: every key a declared field's, every value fitting it. */
export function checkerValuesProblem(fields: readonly ContentCheckSettingField[], values: Readonly<Record<string, unknown>>): string | null {
  for (const [key, value] of Object.entries(values)) {
    const field = fields.find((f) => f.key === key)
    if (!field) return `"${key}" is not a setting of the installed content checker`
    if (!fitsSettingField(field, value)) return `"${field.label}" does not take that value`
  }
  return null
}

/** Whether two `updated_at` values name the same instant (a read and a write spell one differently); null only matches null. */
export function sameRevision(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const x = Date.parse(a)
  const y = Date.parse(b)
  return Number.isFinite(x) && Number.isFinite(y) ? x === y : a === b
}

/**
 * The one write of the content check's settings: a compare-and-set on the
 * row's `updated_at` against the one the page read (`expected`). Answers the
 * new `updated_at`, or null when the row has moved since (nothing written).
 * Throws on a database error.
 */
export async function saveContentCheckSettingsRow(after: ContentCheckSettings, expected: string | null): Promise<{ updatedAt: string } | null> {
  // First, and required: no hook can send answered texts before the database says one may have.
  if (contentCheckSettingsApplyReplacement(after)) await markReplacementsApplied()
  const written = await updateSettingsRowAt(contentCheckSettingsKey(), (_raw, rowUpdatedAt) => (sameRevision(rowUpdatedAt, expected) ? after : undefined))
  return written ? { updatedAt: written.updatedAt } : null
}

/**
 * Sets the database's one record that a hook was saved in a mode that sends
 * answered texts (CONTENT_CHECK_REPLACEMENTS_KEY). Only ever written `true`;
 * nothing clears it. Throws on a database error, so the save that needs it
 * stops before the mode is written.
 */
async function markReplacementsApplied(): Promise<void> {
  const { error } = await supabase.from("app_settings").upsert({ key: CONTENT_CHECK_REPLACEMENTS_KEY, value: true }, { onConflict: "key" })
  if (error) throw new Error(`Could not save ${CONTENT_CHECK_REPLACEMENTS_KEY}: ${error.message}`)
}

export type ContentCheckSettingsAction = "update_content_check_settings" | "update_content_check_settings_failed"

/** One `admin_actions` row. Throws when it cannot be written, so a caller can refuse rather than let a change stand unaudited. */
export async function recordContentCheckSettingsChange(
  adminId: string,
  action: ContentCheckSettingsAction,
  payload: { before: ContentCheckSettings | null; after: ContentCheckSettings; reason?: "stale" | "error" },
): Promise<void> {
  const { error } = await supabase.from("admin_actions").insert({
    admin_user_id: adminId,
    action,
    target_type: "app_setting",
    target_id: CONTENT_CHECK_AUDIT_TARGET,
    payload: { key: contentCheckSettingsKey(), env: getRuntimeEnv(), ...payload },
  })
  if (error) throw new Error(`Could not write the audit row: ${error.message}`)
}
