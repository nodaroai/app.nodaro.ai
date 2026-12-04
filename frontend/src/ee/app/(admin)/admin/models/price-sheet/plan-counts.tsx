import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import type { PlansFrom, PriceSheetPlan, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { NO_DATA, PLANS, planCount, planCredits, planName, plansHeading, type Yielded } from "./copy"
import { categoryOf } from "./logic"
import { SheetSection } from "./section"

const yieldedOf = (row: PriceSheetRow): Yielded => {
  const category = categoryOf(row)
  return category === "video" || category === "image" ? category : "other"
}

/**
 * How many results at this price each paid plan's monthly credits give, as
 * the server counts them at the saved price the customer pays. A price typed
 * and not yet saved has no count until it is saved: what a run is charged for
 * it is the server's to say.
 */
export function PlanCounts({
  row,
  plans,
  plansFrom,
  draftPending,
}: {
  readonly row: PriceSheetRow
  readonly plans: readonly PriceSheetPlan[]
  readonly plansFrom: PlansFrom
  readonly draftPending: boolean
}) {
  const { say } = useNumbersLanguage()
  const what = yieldedOf(row)
  const countOf = (plan: PriceSheetPlan): string => {
    if (row.chargedCredits === 0) return say(PLANS.free)
    const n = row.yields[plan.id]
    return typeof n === "number" ? say(planCount(n, what)) : say(NO_DATA)
  }
  return (
    <SheetSection title={say(plansHeading(what))} sub={say(PLANS.sub)}>
      {plansFrom === "tiers" && <p className="text-sm text-amber-800 dark:text-amber-300">{say(PLANS.fromTiers)}</p>}
      {draftPending && <p className="text-sm text-amber-800 dark:text-amber-300">{say(PLANS.draftPending)}</p>}
      {plans.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say(PLANS.none)}</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
          {plans.map((plan) => (
            <li key={plan.id} className="flex flex-col gap-1 rounded-lg border bg-muted/40 p-3">
              <span className="font-medium">{say(planName(plan.id, plan.name))}</span>
              <span className="text-2xl font-semibold tabular-nums">{countOf(plan)}</span>
              <span className="text-xs text-muted-foreground">{say(planCredits(plan.monthlyCredits))}</span>
            </li>
          ))}
        </ul>
      )}
    </SheetSection>
  )
}
