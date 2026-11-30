import { supabase } from "../../lib/supabase.js"
import { moneyIn, type PeriodRange } from "../journey/profit.js"
import type { PaymentRow } from "../journey/dashboard-reads.js"
import type { LiveSet } from "../journey/payment-liveness.js"
import { BEING_WRITTEN_MS } from "./checks/compare.js"
import { round } from "./models/stats.js"
import { VALUE_CURRENCY } from "./models/value.js"

/**
 * What the payment provider itself says of one account's money: paid, returned,
 * its fees, what was left, as of the last nightly read (migration 869). It gives
 * the per-user dashboard the fees the app never stored, and says whether what
 * the app recorded for this account is what the provider has, to the cent.
 */

export interface PersonMoney {
  /** Dollars. */
  readonly paid: number
  readonly returned: number
  readonly fees: number
  readonly net: number
}

export interface ProviderMoney {
  /** When the provider was last read. */
  readonly until: string
  readonly period: PersonMoney
  readonly all: PersonMoney
}

interface MinorRow {
  readonly currency: string
  readonly paid_minor: number | string
  readonly returned_minor: number | string
  readonly fees_minor: number | string
  readonly net_minor: number | string
}

const NOTHING: PersonMoney = { paid: 0, returned: 0, fees: 0, net: 0 }
const dollars = (minor: number | string): number => round(Number(minor) / 100, 2)

/** Null where any of it is in another currency: a sum of two is no sum. */
function inDollars(rows: readonly MinorRow[]): PersonMoney | null {
  if (rows.some((r) => r.currency !== VALUE_CURRENCY)) return null
  const [row] = rows
  return row ? { paid: dollars(row.paid_minor), returned: dollars(row.returned_minor), fees: dollars(row.fees_minor), net: dollars(row.net_minor) } : NOTHING
}

/** Null while the provider was not read on this database yet. */
export async function readPersonMoney(userId: string, range: PeriodRange): Promise<ProviderMoney | null> {
  const { data, error } = await supabase.rpc("analytics_person_money" as never, { p_user: userId, p_from: range.from, p_to: range.to } as never)
  if (error) throw new Error(`[analytics] what the payment provider says of an account could not be read: ${error.message}`)
  const found = data as unknown as { until: string | null; period: readonly MinorRow[]; all: readonly MinorRow[] } | null
  if (!found?.until) return null
  const period = inDollars(found.period)
  const all = inDollars(found.all)
  return period && all ? { until: found.until, period, all } : null
}

/** Less than a cent apart. */
const CENT = 0.005

export interface ProviderMatch {
  readonly until: string
  /** What the app recorded and what the provider has, after what was returned, up to `until`. */
  readonly recorded: number
  readonly provider: number
  readonly matches: boolean
}

/** Null when there is nothing to compare: nobody paid, or the payments were too many to read whole. */
export function matchWithProvider(money: ProviderMoney, payments: { readonly rows: readonly PaymentRow[]; readonly truncated: boolean }, live: LiveSet): ProviderMatch | null {
  if (payments.truncated) return null
  const recordedTo = (to: string) => {
    const { revenue, refunds } = moneyIn(payments.rows, live, { from: null, to })
    return { paid: revenue, left: round(revenue - refunds, 2) }
  }
  const then = recordedTo(money.until)
  if (then.paid === 0 && money.all.paid === 0) return null
  const provider = round(money.all.paid - money.all.returned, 2)
  // What the provider had as it was read, the app may have written some moments later.
  const later = recordedTo(new Date(Date.parse(money.until) + BEING_WRITTEN_MS).toISOString())
  const same = [then.left, later.left].find((left) => Math.abs(left - provider) < CENT)
  return { until: money.until, recorded: same ?? then.left, provider, matches: same !== undefined }
}
