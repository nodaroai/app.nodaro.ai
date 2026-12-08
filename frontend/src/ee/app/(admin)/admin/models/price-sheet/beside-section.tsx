import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Waiting } from "@/ee/components/admin/numbers/parts"
import type { PriceSheetRow, PriceSheetTone } from "@/ee/lib/price-sheet-types"
import type { OpenView } from "./beside"
import { FLOOR } from "./copy"
import { Figure, SheetSection } from "./section"

/** The mark's box by its tone: a red one framed thick, as the drawing has it. */
const MARK_BOX: Readonly<Record<PriceSheetTone, string>> = {
  bad: "border-2 border-red-700 bg-red-50 dark:border-red-500 dark:bg-red-950/30",
  warn: "border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30",
  good: "border border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-950/30",
  none: "border bg-muted/40",
}

const TITLE_TONE: Readonly<Record<PriceSheetTone, string>> = {
  bad: "text-red-800 dark:text-red-300",
  warn: "text-amber-800 dark:text-amber-300",
  good: "text-green-800 dark:text-green-300",
  none: "text-foreground",
}

/**
 * The open price's second section (`openViewOf`): "Customer pays" and the
 * boxes after it in one row, and the mark. The words are an installed
 * plugin's where it handed them, else the floor's. The mark is only shown;
 * the save goes through as typed. `waiting`: the words are not yet those of
 * the price in the box, and are dimmed until they are.
 */
export function BesideSection({ row, view, waiting }: { readonly row: PriceSheetRow; readonly view: OpenView; readonly waiting: boolean }) {
  const { say } = useNumbersLanguage()
  return (
    <SheetSection title={say(view.title)} sub={view.sub ? say(view.sub) : undefined}>
      <Waiting on={waiting}>
        <dl className="grid gap-3 sm:grid-cols-3">
          {view.boxes.map((box, i) => (
            <Figure key={i} label={say(box.label)} value={say(box.value)} note={box.note ? say(box.note) : undefined} />
          ))}
        </dl>
        {view.mark && (
          <div role="status" className={`flex flex-col gap-1.5 rounded-lg p-4 ${MARK_BOX[view.mark.tone]}`}>
            <strong className={`font-medium ${TITLE_TONE[view.mark.tone]}`}>{say(view.mark.title)}</strong>
            {view.mark.text && <span className="text-sm">{say(view.mark.text)}</span>}
            {row.routed && <span className="text-sm">{say(FLOOR.routedMark)}</span>}
            <span className="text-sm text-muted-foreground">{say(FLOOR.onlyMark)}</span>
          </div>
        )}
      </Waiting>
    </SheetSection>
  )
}
