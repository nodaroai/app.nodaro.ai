/**
 * Admin -> Content Check as served where the deployment hides its provider
 * details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): no supplier is
 * named, by id, label or switch, nothing says what the checks cost upstream,
 * and no kept charge says it waits on the alternate route. The check runs the
 * same either way, on every supplier its stored switches name: only what the
 * page is told changes. Off, every function here returns what it was given,
 * the same object.
 *
 * The save takes no supplier either (`contentCheckSettingsBodyWithoutSuppliers`
 * in ee/routes/admin-content-check.ts): a body naming one is refused as a key
 * the settings do not have, and the stored switches are kept.
 */
import { providerDetailsHidden } from "../../lib/provider-details.js"
import type { ContentCheckSettings } from "../../lib/content-check-settings.js"
import type { ContentCheckSettingsView } from "./content-check-admin.js"
import type { ContentCheckJobRow, ContentCheckList, ContentCheckListRow, ContentCheckSummary } from "./content-check-reports.js"
import type { StuckCharge } from "./content-check-stuck-charges.js"

type CheckerView = NonNullable<ContentCheckSettingsView["checker"]>

/** The view's keys that name suppliers: not served where provider details are hidden. */
type SupplierKeys = "suppliers" | "notJudged" | "resultSuppliers" | "supplierLabels"

/**
 * The settings view without suppliers: the hooks' modes, the checker's own
 * settings and fields, who may save. Every other key of the view is required
 * here, so a key added to the view fails to typecheck below until it is served.
 */
export type ContentCheckSettingsViewWithoutSuppliers = Omit<ContentCheckSettingsView, SupplierKeys | "settings" | "checker"> & {
  settings: Omit<ContentCheckSettings, "suppliers">
  checker: Omit<CheckerView, "suppliers"> | null
}

/** The installed checker without the suppliers it judges. */
function checkerWithoutSuppliers(checker: CheckerView): Omit<CheckerView, "suppliers"> {
  const { suppliers: _judged, ...shown } = checker
  return shown
}

/**
 * The settings view as served. Where provider details are hidden it is built
 * key by key: a key added to the view is served there only once it is listed
 * here, after someone decided it names no supplier.
 */
export function contentCheckSettingsViewServed(view: ContentCheckSettingsView): ContentCheckSettingsView | ContentCheckSettingsViewWithoutSuppliers {
  if (!providerDetailsHidden()) return view
  const { suppliers: _switches, ...settings } = view.settings
  return {
    settings,
    updatedAt: view.updatedAt,
    environment: view.environment,
    checker: view.checker ? checkerWithoutSuppliers(view.checker) : null,
    checkerSettings: view.checkerSettings,
    modes: view.modes,
    canSave: view.canSave,
  }
}

/** The range's counts as served: without what the checks cost upstream where provider details are hidden. */
export function contentCheckSummaryServed(summary: ContentCheckSummary): ContentCheckSummary | Omit<ContentCheckSummary, "providerCredits"> {
  if (!providerDetailsHidden()) return summary
  const { providerCredits: _credits, ...shown } = summary
  return shown
}

function withoutSupplier<R extends { readonly supplier: unknown }>(row: R): Omit<R, "supplier"> {
  const { supplier: _supplier, ...shown } = row
  return shown
}

/** The range's checks as served: each without its supplier where provider details are hidden. */
export function contentCheckListServed(list: ContentCheckList): ContentCheckList | { total: number; rows: Array<Omit<ContentCheckListRow, "supplier">> } {
  if (!providerDetailsHidden()) return list
  return { total: list.total, rows: list.rows.map(withoutSupplier) }
}

/** One job's checks as served: each without its supplier where provider details are hidden. */
export function contentCheckJobRowsServed(rows: ContentCheckJobRow[]): ContentCheckJobRow[] | Array<Omit<ContentCheckJobRow, "supplier">> {
  return providerDetailsHidden() ? rows.map(withoutSupplier) : rows
}

/**
 * The list's query as read. Where provider details are hidden it has no
 * `supplier`: the key is dropped before the query is read, as any key the list
 * does not have is, so the filter neither applies nor answers which suppliers
 * there are.
 */
export function contentCheckListQueryServed(query: unknown): unknown {
  if (typeof query !== "object" || query === null || !("supplier" in query) || !providerDetailsHidden()) return query
  const { supplier: _supplier, ...rest } = query as Record<string, unknown>
  return rest
}

/** The refusal below, in words that name no supplier. */
const DATABASE_UPDATE_PENDING_HIDDEN = "The database does not take these settings yet: apply the pending database update first."

/**
 * The refusal of a save the database cannot record yet (migration 943), as
 * served: where provider details are hidden, the same code in words that name
 * no supplier. A save there carries the stored switches as they are, so it
 * never changes a supplier's mode and is never refused for one; the words
 * stand for any path that ever is.
 */
export function databaseUpdatePendingServed<R extends { readonly code: string; readonly message: string }>(
  refusal: R,
): R | { readonly code: R["code"]; readonly message: string } {
  return providerDetailsHidden() ? { code: refusal.code, message: DATABASE_UPDATE_PENDING_HIDDEN } : refusal
}

/** Why a kept charge stayed open, as served: waiting on the alternate route reads as the settle not landed yet. */
const ROUTED: StuckCharge["lastReason"] = "routed_pending"
const ROUTED_SERVED: StuckCharge["lastReason"] = "settle_not_landed"

/** The stuck charges as served: none says it waits on the alternate route where provider details are hidden. */
export function stuckChargesServed(rows: StuckCharge[]): StuckCharge[] {
  if (!providerDetailsHidden() || !rows.some((row) => row.lastReason === ROUTED)) return rows
  return rows.map((row) => (row.lastReason === ROUTED ? { ...row, lastReason: ROUTED_SERVED } : row))
}
