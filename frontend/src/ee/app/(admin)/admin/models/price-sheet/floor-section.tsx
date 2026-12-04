import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import type { PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { FLOOR, NO_DATA, aboveBy, belowBy, credits, creditsOrNone } from "./copy"
import { markOf, markedPrice, type Mark } from "./logic"
import { Figure, SheetSection } from "./section"

const BOX: Readonly<Record<Mark["level"], string>> = {
  below: "border-2 border-red-700 bg-red-50 dark:border-red-500 dark:bg-red-950/30",
  above: "border border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-950/30",
  none: "border bg-muted/40",
}

const TITLE_TONE: Readonly<Record<Mark["level"], string>> = {
  below: "text-red-800 dark:text-red-300",
  above: "text-green-800 dark:text-green-300",
  none: "text-foreground",
}

/**
 * The typed price beside the floor an installed plugin may report, and the
 * mark: below the floor or not. No floor is "No data", never 0. The mark is
 * only shown; the save goes through as typed.
 */
export function FloorSection({ row, typed }: { readonly row: PriceSheetRow; readonly typed: number | null }) {
  const { say } = useNumbersLanguage()
  // A routed model is weighed at the route's price, which is what is charged; the price typed is the row's own.
  const mark = markOf(markedPrice(row, typed), row.floorCredits)
  const title = mark.level === "below" ? FLOOR.belowTitle : mark.level === "above" ? FLOOR.aboveTitle : FLOOR.noneTitle
  const detail = mark.level === "below" ? belowBy(mark.gap) : mark.level === "above" ? (mark.gap === 0 ? FLOOR.atFloor : aboveBy(mark.gap)) : FLOOR.noneText
  return (
    <SheetSection title={say(FLOOR.heading)} sub={say(FLOOR.sub)}>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Figure label={say(FLOOR.typed)} value={typed === null ? say(NO_DATA) : say(credits(typed))} />
        <Figure label={say(FLOOR.charged)} value={say(creditsOrNone(row.chargedCredits))} />
        <Figure label={say(FLOOR.floor)} value={say(creditsOrNone(row.floorCredits))} />
      </dl>
      <div role="status" className={`flex flex-col gap-1.5 rounded-lg p-4 ${BOX[mark.level]}`}>
        <strong className={`font-medium ${TITLE_TONE[mark.level]}`}>{say(title)}</strong>
        <span className="text-sm">{say(detail)}</span>
        {row.routed && <span className="text-sm">{say(FLOOR.routedMark)}</span>}
        <span className="text-sm text-muted-foreground">{say(FLOOR.onlyMark)}</span>
      </div>
    </SheetSection>
  )
}
