import { useState } from "react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import type { PriceSheet, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { categoryWords } from "./copy"
import { FloorSection } from "./floor-section"
import { categoryOf, parsePrice } from "./logic"
import { PlanCounts } from "./plan-counts"
import { PriceEditor } from "./price-editor"
import { PriceHistory } from "./price-history"

/**
 * The open price, below the list: its price to type and save with its lock,
 * the floor beside it, what each plan's credits give, and its history. The
 * price typed is shared by the sections: the mark follows it as it is typed.
 * Mounted once per price (keyed by its id), so a price opened starts at its
 * saved price.
 */
export function PriceDetail({ row, sheet }: { readonly row: PriceSheetRow; readonly sheet: PriceSheet }) {
  const { say } = useNumbersLanguage()
  const [draft, setDraft] = useState(() => String(row.baseCredits))
  const typed = parsePrice(draft)
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-bold">
        <span dir="ltr" className="font-mono">
          {row.id}
        </span>{" "}
        <span className="text-muted-foreground">· {say(categoryWords(categoryOf(row)))}</span>
      </h2>
      <PriceEditor row={row} draft={draft} onDraft={setDraft} />
      <FloorSection row={row} typed={typed} />
      <PlanCounts row={row} plans={sheet.plans} plansFrom={sheet.plansFrom} draftPending={typed !== row.baseCredits} />
      <PriceHistory row={row} onPriceSet={(price) => setDraft(String(price))} />
    </div>
  )
}
