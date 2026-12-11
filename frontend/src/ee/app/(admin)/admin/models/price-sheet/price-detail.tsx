import { useState } from "react"
import type { Words } from "@/ee/components/admin/numbers/language"
import { useOpenPrice } from "@/ee/hooks/queries/use-admin-price-sheet"
import { useDebouncedValue } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { PriceSheet, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { openShown, openViewOf, type SheetView } from "./beside"
import { BesideSection } from "./beside-section"
import { plansShown } from "./logic"
import { PlanCounts } from "./plan-counts"
import { PriceEditor } from "./price-editor"
import { PriceHistory } from "./price-history"
import { PriceHeading } from "./price-name"

/** How long the typing rests before the server is asked to weigh the price in the box. */
export const TYPED_PRICE_PAUSE_MS = 200

/**
 * The open price, below the list, under its name: its price to type and save
 * with its lock, what stands beside it (an installed plugin's words, or the
 * floor), what each plan's credits give, and its history. The price typed is
 * kept as a number and shared by the sections: the mark follows it as it is
 * typed, and so do the plan counts and the plugin's words, which the server
 * gives for the price in the box once the typing rests (a save sends what is
 * in the box, never the rested value). Mounted once per price (keyed by its
 * id), so a price opened starts at its saved price.
 */
export function PriceDetail({
  row,
  sheet,
  view,
  name,
  withId,
}: {
  readonly row: PriceSheetRow
  readonly sheet: PriceSheet
  readonly view: SheetView
  /** The name an installed plugin hands for the price; absent: the catalog's. */
  readonly name: Words | undefined
  readonly withId: boolean
}) {
  const [draft, setDraft] = useState(row.baseCredits)
  // A price typed and not saved is one that differs from the saved price: only an undo that puts a price back replaces it.
  const saved = row.baseCredits
  const rested = useDebouncedValue(draft, TYPED_PRICE_PAUSE_MS)
  // The saved price is counted by the sheet already: only another price is asked for, unless a plugin has words for the saved one too.
  const weighed = useOpenPrice(row.id, rested, view.drawn || rested !== row.baseCredits)
  // A failure is of the price that was asked: it is told only while that is still the price in the box.
  const failed = weighed.isError && rested === draft
  const shown = plansShown({ saved: row, savedBase: row.baseCredits, typed: draft, answer: weighed.data, failed })
  const beside = openShown({ answer: weighed.data, typed: draft, failed })
  // A bare view (the provider details hidden) has no section beside the price: nothing of it is reckoned.
  const open = view.bare ? null : openViewOf({ view, open: beside.open, row, typed: draft, charged: shown.figures.chargedCredits })
  // The floor's section is the screen's own reckoning of the price typed: it never waits.
  const waiting = open !== null && view.drawn && beside.open !== null && (beside.waiting || shown.waiting)
  return (
    <div className="space-y-5">
      <PriceHeading row={row} name={name} withId={withId} />
      <PriceEditor row={row} draft={draft} onDraft={setDraft} pays={open?.pays} waiting={waiting} bare={view.bare === true} />
      {open && <BesideSection row={row} view={open} waiting={waiting} />}
      <PlanCounts row={row} plans={sheet.plans} plansFrom={sheet.plansFrom} shown={shown} error={failed ? weighed.error : null} />
      <PriceHistory row={row} onPriceSet={(price, putBack) => setDraft((typed) => (putBack || typed === saved ? price : typed))} />
    </div>
  )
}
