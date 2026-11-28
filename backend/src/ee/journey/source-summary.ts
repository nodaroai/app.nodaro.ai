import { touchKey, touchOf, type TouchFacts } from "./touch-source.js"

/**
 * The Users page's "Where they came from" and "What each source is worth",
 * from journey_source_groups() (migration 797): accounts that signed up in a
 * range, grouped by their raw first-touch facts, merged here into one row per
 * source key (touch-source.ts) so the counts, the filter and the rows agree.
 * Pure: no I/O.
 */

export interface RevenueRow {
  readonly currency: string
  readonly amount: number
  /** Accounts that paid in this currency. */
  readonly customers: number
}

/** One row of journey_source_groups(). */
export interface SourceGroupRow extends TouchFacts {
  readonly signed_up: number
  readonly paid: number
  /** Signed up 30 days ago or more: the accounts "still active after 30 days" can be asked of. */
  readonly eligible: number
  /** Of those, the ones with a visit to a live site 30 days or more after signing up. */
  readonly active: number
  readonly revenue?: ReadonlyArray<{ readonly currency?: unknown; readonly amount?: unknown; readonly customers?: unknown }> | null
}

export interface SourceSummaryRow {
  readonly key: string
  /** Null for accounts from before tracking. */
  readonly channel: string | null
  readonly source: string | null
  readonly users: number
  readonly paid: number
  readonly eligible: number
  readonly active: number
  readonly revenue: readonly RevenueRow[]
}

export interface SourceSummary {
  readonly total: number
  readonly sources: readonly SourceSummaryRow[]
}

function count(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : value
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0
}

function revenueOf(rows: SourceGroupRow["revenue"]): RevenueRow[] {
  return (rows ?? [])
    .filter((r) => typeof r.currency === "string" && /^[a-z]{3}$/.test(r.currency))
    .map((r) => ({
      currency: r.currency as string,
      amount: Number.isFinite(Number(r.amount)) ? Number(r.amount) : 0,
      customers: count(r.customers),
    }))
}

function mergeRevenue(a: readonly RevenueRow[], b: readonly RevenueRow[]): RevenueRow[] {
  const merged = new Map<string, RevenueRow>()
  for (const row of [...a, ...b]) {
    const prev = merged.get(row.currency)
    merged.set(
      row.currency,
      prev ? { currency: row.currency, amount: prev.amount + row.amount, customers: prev.customers + row.customers } : row,
    )
  }
  return [...merged.values()].sort((x, y) => y.amount - x.amount)
}

/** The group rows of the same source, summed; the sources by size, "unknown" last. */
export function buildSourceSummary(groups: readonly SourceGroupRow[]): SourceSummary {
  const byKey = new Map<string, SourceSummaryRow>()
  for (const group of groups) {
    const touch = touchOf(group)
    const key = touchKey(touch)
    const row: SourceSummaryRow = {
      key,
      channel: touch?.channel ?? null,
      source: touch?.source ?? null,
      users: count(group.signed_up),
      paid: count(group.paid),
      eligible: count(group.eligible),
      active: count(group.active),
      revenue: revenueOf(group.revenue),
    }
    const prev = byKey.get(key)
    byKey.set(
      key,
      prev
        ? {
            ...prev,
            users: prev.users + row.users,
            paid: prev.paid + row.paid,
            eligible: prev.eligible + row.eligible,
            active: prev.active + row.active,
            revenue: mergeRevenue(prev.revenue, row.revenue),
          }
        : row,
    )
  }
  const sources = [...byKey.values()]
    .filter((s) => s.users > 0)
    .sort((a, b) => {
      if ((a.channel === null) !== (b.channel === null)) return a.channel === null ? 1 : -1
      return b.users - a.users || a.key.localeCompare(b.key)
    })
  return { total: sources.reduce((sum, s) => sum + s.users, 0), sources }
}

/** The raw groups that make up one source key: what journey_source_members() is asked for. */
export function groupsOfKey(groups: readonly SourceGroupRow[], key: string): TouchFacts[] {
  return groups
    .filter((g) => touchKey(touchOf(g)) === key)
    .map((g) => ({ slug: g.slug ?? null, visit_channel: g.visit_channel ?? null, visit_source: g.visit_source ?? null }))
}
