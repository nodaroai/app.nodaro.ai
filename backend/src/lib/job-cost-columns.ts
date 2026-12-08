/**
 * The two cost columns of a `jobs` row, from ONE cost.
 *
 * `provider_cost` is what the provider billed for the job, in USD.
 * `display_cost` is that same figure with the platform markup applied once
 * (`cost_markup_percent`, `calculateDisplayCost`). It is never computed from
 * anything else: a handler that replaces a run's cost after the router priced
 * it (a per-second model measured from the video it returned, a two-step run
 * whose second step adds to the first) used to carry the router's figure in
 * `display_cost` beside the measured one in `provider_cost`, so the admin view
 * showed one model-wide number for every run of a per-second model.
 *
 * Every write of `provider_cost` goes through here or through the completion
 * and failure funnels (`markJobCompletedDetailed`, `markJobFailedDetailed`),
 * which pair it with {@link withPairedDisplayCost}. `display_cost` has no other
 * writer. `lib/__tests__/job-cost-columns-guard.test.ts` holds the source tree
 * to both rules.
 *
 * `provider_cost_basis` says where that cost came from (a stated bill, a list
 * figure, a formula: `job-cost-basis.ts`). It rides with the cost the same way:
 * every write of `provider_cost` writes it too, as the caller stated it or null
 * (not stated), so a basis never outlives the figure it describes; a basis with
 * no cost beside it is dropped. It is left out entirely until this process has
 * seen the column (`costBasisColumnReady`), so a write never names a column the
 * database does not have yet.
 *
 * Recorded only: no column here is read by any charge. A run's credits are
 * settled from its reservation or its own metered base (`commitJobCredits`).
 */

import { calculateDisplayCost, getAppSettings, settingsReadFailed } from "./app-settings.js"
import { costBasisColumnReady, isProviderCostBasis, type ProviderCostBasis } from "./job-cost-basis.js"

export interface JobCostColumns {
  provider_cost?: number | null
  display_cost?: number | null
  provider_cost_basis?: ProviderCostBasis | null
}

/**
 * The markup the display figure is computed at, or undefined when the settings
 * could not be read. `getAppSettings` does not throw on a failed read: it hands
 * out stand-in defaults (markup 0) that `settingsReadFailed` flags, and those
 * are no markup at all. Undefined writes `display_cost: null`: a display figure
 * at a guessed markup would be the drift this module exists to stop.
 */
async function markupPercent(): Promise<number | undefined> {
  try {
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return undefined
    const value = settings.cost_markup_percent
    return typeof value === "number" && Number.isFinite(value) ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * The columns for a markup. A finite cost writes both — with an unknown markup
 * the display figure is written as null, so an earlier pair cannot survive
 * beside the new cost; `null` writes both as null (the caller states the job
 * has no provider cost); `undefined` or a non-finite number writes neither, so
 * the row keeps what it had.
 */
export function jobCostColumnsAt(cost: number | null | undefined, markup: number | undefined): JobCostColumns {
  if (cost === null) return { provider_cost: null, display_cost: null }
  if (typeof cost !== "number" || !Number.isFinite(cost)) return {}
  return markup === undefined
    ? { provider_cost: cost, display_cost: null }
    : { provider_cost: cost, display_cost: calculateDisplayCost(cost, markup) }
}

/**
 * The basis column beside a cost write: the stated basis (null when none is
 * stated, or for a null cost), or nothing when the cost is not written or the
 * column is not known to exist yet.
 */
export function costBasisColumn(cost: number | null | undefined, basis: unknown): Pick<JobCostColumns, "provider_cost_basis"> {
  if (cost === undefined || (typeof cost === "number" && !Number.isFinite(cost))) return {}
  if (!costBasisColumnReady()) return {}
  return { provider_cost_basis: cost !== null && isProviderCostBasis(basis) ? basis : null }
}

/**
 * {@link jobCostColumnsAt} at the platform's current markup, with the cost's
 * basis beside it ({@link costBasisColumn}; absent = not stated).
 */
export async function jobCostColumns(cost: number | null | undefined, basis?: ProviderCostBasis | null): Promise<JobCostColumns> {
  if (cost === undefined || (typeof cost === "number" && !Number.isFinite(cost))) return {}
  const basisColumn = costBasisColumn(cost, basis)
  if (cost === null) return { ...jobCostColumnsAt(null, undefined), ...basisColumn }
  try {
    return { ...jobCostColumnsAt(cost, await markupPercent()), ...basisColumn }
  } catch {
    // Never throws (the failure funnel must not): the cost, with no display figure.
    return { provider_cost: cost, display_cost: null, ...basisColumn }
  }
}

/**
 * A row write with its `display_cost` derived from its own `provider_cost`.
 * A caller's `display_cost` is never kept: with a `provider_cost` it is
 * replaced by the derived figure, and without one it is dropped (a display
 * figure with no cost beside it has no source). The caller's
 * `provider_cost_basis` is kept only beside a cost, as {@link costBasisColumn}
 * writes it. Fields with none of the three keys come back as the same object.
 */
export async function withPairedDisplayCost<T extends Record<string, unknown>>(fields: T): Promise<T> {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(fields, key)
  const hasCost = has("provider_cost")
  if (!hasCost && !has("display_cost") && !has("provider_cost_basis")) return fields
  const { display_cost: _dropped, provider_cost: cost, provider_cost_basis: basis, ...rest } = fields as Record<string, unknown>
  void _dropped
  if (!hasCost) return rest as T
  const columns = typeof cost === "number" || cost === null ? await jobCostColumns(cost, isProviderCostBasis(basis) ? basis : null) : {}
  // A cost that is not a number (never written by a typed caller) is written
  // as it came, with no display figure beside it.
  return { ...rest, ...(typeof cost === "number" || cost === null ? columns : { provider_cost: cost }) } as T
}
