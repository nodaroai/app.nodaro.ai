import { useState } from "react"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { useDebouncedValue } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { ChargedPriceSheet, ChargedSheetRow } from "@/ee/lib/price-sheet-types"
import { ChargedPriceEditor } from "./charged-editor"
import { EDITOR, FIXED_PRICE, PLANS, chargedNow } from "./copy"
import { plansShown } from "./logic"
import { PlanCounts } from "./plan-counts"
import { TYPED_PRICE_PAUSE_MS } from "./price-detail"
import { PriceHistory } from "./price-history"
import { PriceHeading } from "./price-name"
import { SheetSection } from "./section"
import { useChargedOpenPrice } from "./use-charged-price"

/** A price the platform sets: what a run is charged, and that it cannot be changed here. Names no route and no supplier. */
function FixedPrice({ row, sheet }: { readonly row: ChargedSheetRow; readonly sheet: ChargedPriceSheet }) {
  const { say } = useNumbersLanguage()
  return (
    <>
      <SheetSection title={say(EDITOR.heading)}>
        <p className="text-sm">{say(chargedNow(row.chargedCredits))}</p>
        <p className="text-sm text-muted-foreground">{say(FIXED_PRICE)}</p>
      </SheetSection>
      <PlanCounts row={row} plans={sheet.plans} plansFrom={sheet.plansFrom} shown={{ figures: row, differs: false, waiting: false }} error={null} sub={PLANS.subSaved} />
    </>
  )
}

/**
 * A price typed here, in charged prices: its box and lock, what each plan's
 * credits give at the price in the box (the server's count once the typing
 * rests), and its history. Where the price in the box cannot be charged
 * exactly, the server's answer for it names the nearest prices that can be.
 */
function TypedPrice({ row, saved, sheet }: { readonly row: ChargedSheetRow; readonly saved: number; readonly sheet: ChargedPriceSheet }) {
  const [draft, setDraft] = useState(saved)
  const rested = useDebouncedValue(draft, TYPED_PRICE_PAUSE_MS)
  // The saved price is counted by the sheet already: only another price is asked for.
  const weighed = useChargedOpenPrice(row.id, rested, rested !== saved)
  // A failure is of the price that was asked: it is told only while that is still the price in the box.
  const failed = weighed.isError && rested === draft
  const shown = plansShown({ saved: row, savedBase: saved, typed: draft, answer: weighed.data, failed })
  // What the server said of the price in the box: only an answer for that price says it.
  const nearest = weighed.data !== undefined && weighed.data.chargedCredits === draft ? weighed.data.nearest : null
  return (
    <>
      <ChargedPriceEditor row={row} saved={saved} draft={draft} onDraft={setDraft} nearest={nearest} />
      <PlanCounts row={row} plans={sheet.plans} plansFrom={sheet.plansFrom} shown={shown} error={failed ? weighed.error : null} />
      <PriceHistory row={row} onPriceSet={(price, putBack) => setDraft((typed) => (putBack || typed === saved ? price : typed))} />
    </>
  )
}

/**
 * The open price in the sheet in charged prices (a deployment that hides its
 * provider details): the price the customer pays, typed and saved as it is,
 * what each plan's credits give at it, and its history, every price of which
 * is a charged price. A price the platform sets is shown with what is charged
 * and a neutral note, and nothing to type. Mounted once per price (keyed by
 * its id), so a price opened starts at its saved price.
 */
export function ChargedPriceDetail({
  row,
  sheet,
  name,
  withId,
}: {
  readonly row: ChargedSheetRow
  readonly sheet: ChargedPriceSheet
  /** The name an installed plugin hands for the price; absent: the catalog's. */
  readonly name: Words | undefined
  readonly withId: boolean
}) {
  const saved = row.chargedCredits
  return (
    <div className="space-y-5">
      <PriceHeading row={row} name={name} withId={withId} />
      {row.priceEditable && saved !== null ? <TypedPrice row={row} saved={saved} sheet={sheet} /> : <FixedPrice row={row} sheet={sheet} />}
    </div>
  )
}
