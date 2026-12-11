import { errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Waiting } from "@/ee/components/admin/numbers/parts"
import type { PlansFrom, PriceSheetPlan, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { NO_DATA, PLANS, planBefore, planCount, planCredits, planName, plansHeading, type Yielded } from "./copy"
import { categoryOf, planCountOf, type PlanFigures } from "./logic"
import { SheetSection } from "./section"

/** What the counts read of a row, in either form of the sheet: what it makes, and its figures at the saved price. */
type CountedRow = Pick<PriceSheetRow, "id" | "category"> & PlanFigures

const yieldedOf = (row: CountedRow): Yielded => {
  const category = categoryOf(row)
  return category === "video" || category === "image" ? category : "other"
}

/**
 * How many results at the price in the box each paid plan's monthly credits
 * give, as the server counts them (`shown`, from `plansShown`): at the saved
 * price the sheet's own count; at a price typed, the server's count for it,
 * with the count at the saved price beside each. While that count is on its
 * way the counts from before stay, dimmed: the screen never counts a typed
 * price itself. A price of 0 gives 0 of them.
 */
export function PlanCounts({
  row,
  plans,
  plansFrom,
  shown,
  error,
  sub = PLANS.sub,
}: {
  readonly row: CountedRow
  readonly plans: readonly PriceSheetPlan[]
  readonly plansFrom: PlansFrom
  readonly shown: { readonly figures: PlanFigures; readonly differs: boolean; readonly waiting: boolean }
  /** Why the count for the price in the box could not be read; null when it could, or none was asked. */
  readonly error: Error | null
  /** The line under the heading: by default, that the counts follow the price in the box. */
  readonly sub?: Words
}) {
  const { say } = useNumbersLanguage()
  const what = yieldedOf(row)
  const countAt = (figures: PlanFigures, plan: PriceSheetPlan): number | null => planCountOf(figures, plan.id)
  const countWords = (n: number | null): string => (n === null ? say(NO_DATA) : say(planCount(n, what)))
  return (
    <SheetSection title={say(plansHeading(what))} sub={say(sub)}>
      {plansFrom === "tiers" && <p className="text-sm text-amber-800 dark:text-amber-300">{say(PLANS.fromTiers)}</p>}
      {plans.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say(PLANS.none)}</p>
      ) : (
        <Waiting on={shown.waiting}>
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
            {plans.map((plan) => (
              <li key={plan.id} className="flex flex-col gap-1 rounded-lg border bg-muted/40 p-3">
                <span className="font-medium">{say(planName(plan.id, plan.name))}</span>
                <span className="text-2xl font-semibold tabular-nums">{countWords(countAt(shown.figures, plan))}</span>
                <span className="text-xs text-muted-foreground">{say(planCredits(plan.monthlyCredits))}</span>
                {shown.differs && <span className="text-xs text-amber-800 dark:text-amber-300">{say(planBefore(countAt(row, plan)))}</span>}
              </li>
            ))}
          </ul>
        </Waiting>
      )}
      <p role="alert" className="text-sm text-destructive empty:hidden">
        {error && say(errorWords(error))}
      </p>
    </SheetSection>
  )
}
