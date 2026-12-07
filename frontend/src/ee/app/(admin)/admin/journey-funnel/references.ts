import { useMemo } from "react"
import { useAccountChains, useSiteStepsOf } from "@/ee/components/admin/journey/api"
import type { AccountChainView, AccountWindow, SiteStepsDays, SiteStepsView } from "@/ee/components/admin/journey/types"
import { referencesOf, type Reference } from "./compare"

/** The earlier readings move with the clock, so they are read at a moment fixed to five minutes. */
const NOW_STEP_MS = 5 * 60_000

/**
 * The same days 7, 14 and 21 days earlier. `now` is fixed when the days
 * change, so the references (and the answers cached under them) hold still
 * while the page is read.
 */
export function useReferences(days: SiteStepsDays | null, range: { readonly from: string; readonly to: string } | null): Reference[] {
  const fromDay = days?.fromDay
  const toDay = days?.toDay
  const from = range?.from
  const to = range?.to
  return useMemo(() => {
    if (!fromDay || !toDay || !from || !to) return []
    return referencesOf({ fromDay, toDay }, { from, to }, Math.floor(Date.now() / NOW_STEP_MS) * NOW_STEP_MS)
  }, [fromDay, toDay, from, to])
}

export interface EarlierSite {
  readonly offset: number
  /** Null while it loads or when it cannot be read. */
  readonly view: SiteStepsView | null
}

/** The visitor steps of each reference's days. */
export function useEarlierSites(references: readonly Reference[]): EarlierSite[] {
  const answers = useSiteStepsOf(references.map((r) => r.days))
  return references.map((r, i) => {
    const data = answers[i]?.data
    return { offset: r.offset, view: data && !data.unavailable ? data : null }
  })
}

export interface EarlierChain {
  readonly offset: number
  /** Null while it loads or when it cannot be read. */
  readonly view: AccountChainView | null
}

/**
 * The accounts of each reference's days, read as they stood `offset` days ago:
 * with the same time behind them as the accounts of the days picked have now.
 */
export function useEarlierChains(references: readonly Reference[], window: AccountWindow, product: string): EarlierChain[] {
  const answers = useAccountChains(references.map((r) => ({ ...r.range, window, product, asOf: r.asOf })))
  return references.map((r, i) => {
    const data = answers[i]?.data
    return { offset: r.offset, view: data && !data.unavailable ? data : null }
  })
}
