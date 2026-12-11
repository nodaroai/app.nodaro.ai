import { useId, useState, type FormEvent } from "react"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import type { ChargedSheetRow, NearestPrices } from "@/ee/lib/price-sheet-types"
import { EDITOR, boxUnit, chargedNow, credits, nearestLead, notChargeable, pickNearest } from "./copy"
import { unitOf } from "./logic"
import { LockBox, PriceBox, type Said } from "./price-editor"
import { SheetSection } from "./section"
import { NotChargeableError, useSaveChargedPrice } from "./use-charged-price"

/** A save refused for its price: the price sent, and the nearest prices that can be charged. */
interface Refused {
  readonly price: number
  readonly nearest: NearestPrices
}

/**
 * The nearest prices to a price that cannot be charged exactly, each a button
 * that puts it in the box (nothing is saved by it). `said`: the sentence that
 * the price cannot be charged is already said beside the save, so it is not
 * said twice.
 */
function NearestOffer({
  price,
  nearest,
  said,
  onPick,
}: {
  readonly price: number
  readonly nearest: NearestPrices
  readonly said: boolean
  readonly onPick: (price: number) => void
}) {
  const { say } = useNumbersLanguage()
  const offered = [nearest.below, nearest.above].filter((n): n is number => n !== null)
  return (
    <div role="status" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30">
      {!said && <p className="font-medium text-amber-900 dark:text-amber-200">{say(notChargeable(price))}</p>}
      {offered.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span>{say(nearestLead(offered.length))}</span>
          {offered.map((n) => (
            <button
              key={n}
              type="button"
              aria-label={say(pickNearest(n))}
              onClick={() => onPick(n)}
              className="min-h-9 rounded-md border border-blue-700 bg-background px-3 py-1.5 text-sm tabular-nums text-blue-800 hover:bg-blue-50 dark:border-blue-400 dark:text-blue-300 dark:hover:bg-blue-950/40"
            >
              {say(credits(n))}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The open price in the sheet in charged prices: the price the customer pays,
 * typed and saved as it is (the server stores the price that charges it), and
 * its lock. A price that cannot be charged exactly is told as soon as the
 * server weighs it (`nearest`), or when a save is refused for it, with the
 * nearest prices that can be charged offered to put in the box.
 */
export function ChargedPriceEditor({
  row,
  saved,
  draft,
  onDraft,
  nearest,
}: {
  readonly row: ChargedSheetRow
  /** The saved price: what a run is charged now. */
  readonly saved: number
  readonly draft: number
  readonly onDraft: (draft: number) => void
  /** What the server said of the price in the box as it was typed: the nearest prices, where it cannot be charged exactly; null otherwise or not yet known. */
  readonly nearest: NearestPrices | null
}) {
  const { say } = useNumbersLanguage()
  const inputId = useId()
  const save = useSaveChargedPrice()
  const [said, setSaid] = useState<Said | null>(null)
  const [refused, setRefused] = useState<Refused | null>(null)
  /** How many times a save was asked for: each one ends the typing in the box. */
  const [asked, setAsked] = useState(0)
  const isSaved = draft === saved
  const typed = (price: number) => {
    setSaid(null)
    onDraft(price)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setAsked((n) => n + 1)
    if (save.isPending || isSaved) return
    setSaid(null)
    save.mutate(
      { identifier: row.id, chargedCredits: draft },
      {
        onSuccess: () => {
          setRefused(null)
          setSaid({ words: EDITOR.savedNow, failed: false })
        },
        onError: (err) => {
          if (err instanceof NotChargeableError) setRefused({ price: err.price, nearest: err.nearest })
          setSaid({ words: errorWords(err), failed: true })
        },
      },
    )
  }
  const unlocked = (price: number | null, outcome: Said) => {
    if (price !== null) onDraft(price)
    setSaid(outcome)
  }
  // The nearest prices for the price in the box: the save's refusal of it, else what the server said of it as it was typed.
  const refusedNow = refused !== null && refused.price === draft
  const offer = refusedNow ? refused.nearest : nearest
  return (
    <SheetSection title={say(EDITOR.heading)}>
      <form onSubmit={submit} className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor={inputId}>{say(EDITOR.label)}</label>
        <PriceBox id={inputId} price={draft} settled={asked} onPrice={typed} />
        <span>{say(boxUnit(unitOf(row)))}</span>
        <button
          type="submit"
          aria-disabled={save.isPending}
          className="min-h-10 rounded-md bg-blue-700 px-5 py-2 font-medium text-white hover:bg-blue-800 aria-disabled:opacity-60 dark:bg-blue-500 dark:hover:bg-blue-600"
        >
          {say(save.isPending ? EDITOR.saving : EDITOR.save)}
        </button>
        <span className={isSaved ? "text-green-700 dark:text-green-400" : "text-amber-800 dark:text-amber-300"}>{say(isSaved ? EDITOR.saved : EDITOR.notSaved)}</span>
      </form>
      {offer && <NearestOffer price={draft} nearest={offer} said={refusedNow && said?.failed === true} onPick={typed} />}
      <p className="text-sm text-muted-foreground">{say(chargedNow(saved))}</p>
      <p className="text-sm text-muted-foreground">{say(EDITOR.plainNote)}</p>
      <LockBox row={row} seeded={row.seededChargedCredits} onUnlocked={unlocked} />
      <p role="status" className="text-sm text-green-700 empty:hidden dark:text-green-400">
        {said && !said.failed && say(said.words)}
      </p>
      <p role="alert" className="text-sm text-destructive empty:hidden">
        {said?.failed && say(said.words)}
      </p>
    </SheetSection>
  )
}
