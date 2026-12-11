import { useId, useState, type FormEvent } from "react"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { useFollowSeeded, useSavePrice } from "@/ee/hooks/queries/use-admin-price-sheet"
import type { PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { EDITOR, ROUTED, boxUnit, chargedNow, lockedText, unlockedTo } from "./copy"
import { readPriceBox, unitOf } from "./logic"
import { LOCK_TONE, ROUTED_TONE } from "./price-list"
import { SheetSection } from "./section"

/** What became of the last thing done here: said once, as news or as a failure. */
export interface Said {
  readonly words: Words
  readonly failed: boolean
}

/**
 * The lock: whether a system update may move this price, and the one way back
 * to the system's price. `seeded` is the price the system sets for the row, in
 * the price the box holds (null: it sets none).
 */
export function LockBox({
  row,
  seeded,
  onUnlocked,
}: {
  readonly row: { readonly id: string; readonly adminLocked: boolean }
  readonly seeded: number | null
  readonly onUnlocked: (price: number | null, said: Said) => void
}) {
  const { say } = useNumbersLanguage()
  const follow = useFollowSeeded()
  const unlock = () => {
    if (follow.isPending) return
    follow.mutate(
      { identifier: row.id },
      {
        onSuccess: (r) => {
          const price = typeof r.row?.credit_cost === "number" ? r.row.credit_cost : null
          onUnlocked(price, { words: r.seededCredits === null ? EDITOR.unlockedKept : unlockedTo(r.seededCredits), failed: false })
        },
        onError: (err) => onUnlocked(null, { words: errorWords(err), failed: true }),
      },
    )
  }
  return (
    <div className={`space-y-3 rounded-lg border p-4 ${row.adminLocked ? "border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30" : "bg-muted/40"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${row.adminLocked ? LOCK_TONE.locked : LOCK_TONE.free}`}>
          {say(row.adminLocked ? EDITOR.lockedChip : EDITOR.freeChip)}
        </span>
        <span className="text-sm">{say(row.adminLocked ? lockedText(seeded) : EDITOR.freeText)}</span>
      </div>
      {row.adminLocked && (
        <button
          type="button"
          aria-disabled={follow.isPending}
          onClick={unlock}
          className="min-h-10 rounded-md border border-blue-700 bg-background px-4 py-2 text-sm text-blue-800 hover:bg-blue-50 aria-disabled:opacity-60 dark:border-blue-400 dark:text-blue-300 dark:hover:bg-blue-950/40"
        >
          {say(follow.isPending ? EDITOR.unlocking : EDITOR.unlock)}
        </button>
      )}
    </div>
  )
}

/**
 * The box a price is typed in. What is typed is kept as a number
 * (`readPriceBox`: a whole number of credits, 0 or more) and the box reads
 * that number: a digit typed after "0" reads "5", never "05". A point and the
 * digits typed after it stay in the box while they are typed, so they are
 * never read as more digits of the price, and are dropped when the typing
 * ends (the box is left, or `settled` changes: a save). A text box, not a
 * number one: what a browser reports of a number half typed ("12.") differs
 * between browsers. It keeps a number box's ways: a spin button to a screen
 * reader, with the number held as its value, and the arrow keys move it by one.
 */
export function PriceBox({
  id,
  price,
  settled,
  onPrice,
}: {
  readonly id: string
  readonly price: number
  /** Changes when the typing has ended from outside the box (a save was sent). */
  readonly settled: number
  readonly onPrice: (price: number) => void
}) {
  // The point and the fraction's digits, with the price and the moment they were typed at: shown only while both still hold.
  const [typing, setTyping] = useState({ price, settled, tail: "" })
  const tail = typing.price === price && typing.settled === settled ? typing.tail : ""
  const hold = (next: number, nextTail: string) => {
    setTyping({ price: next, settled, tail: nextTail })
    onPrice(next)
  }
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      role="spinbutton"
      aria-valuenow={price}
      aria-valuemin={0}
      dir="ltr"
      value={`${price}${tail}`}
      onChange={(e) => {
        // Not a number (a letter, an "e", a sign): the box keeps the price it held.
        const read = readPriceBox(e.target.value)
        if (read) hold(read.price, read.tail)
      }}
      onBlur={() => setTyping({ price, settled, tail: "" })}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return
        e.preventDefault()
        hold(Math.max(0, Math.min(price + (e.key === "ArrowUp" ? 1 : -1), Number.MAX_SAFE_INTEGER)), "")
      }}
      className="h-10 w-28 rounded-md border bg-background px-3 tabular-nums"
    />
  )
}

/**
 * The open price: type a price, save it as typed, and its lock. What is typed
 * is kept as a number (`PriceBox`), so nothing typed is refused for what it
 * is: a price below the floor, and a 0, save like any other. After the unit
 * stands what an installed plugin says of the price typed, as it is typed.
 */
export function PriceEditor({
  row,
  draft,
  onDraft,
  pays,
  waiting,
  bare = false,
}: {
  readonly row: PriceSheetRow
  readonly draft: number
  readonly onDraft: (draft: number) => void
  /** What an installed plugin says the price typed is, after the unit; absent where it says nothing. */
  readonly pays?: Words
  /** `pays` is not yet for the price in the box: dimmed until it is. */
  readonly waiting: boolean
  /** Nothing stands beside the price (the provider details hidden): the note speaks of no mark, and no route is named. */
  readonly bare?: boolean
}) {
  const { say } = useNumbersLanguage()
  const inputId = useId()
  const save = useSavePrice()
  const [said, setSaid] = useState<Said | null>(null)
  /** How many times a save was asked for: each one ends the typing in the box. */
  const [asked, setAsked] = useState(0)
  const isSaved = draft === row.baseCredits
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setAsked((n) => n + 1)
    if (save.isPending || isSaved) return
    setSaid(null)
    save.mutate(
      { identifier: row.id, creditCost: draft },
      {
        onSuccess: () => setSaid({ words: EDITOR.savedNow, failed: false }),
        onError: (err) => setSaid({ words: errorWords(err), failed: true }),
      },
    )
  }
  const unlocked = (price: number | null, outcome: Said) => {
    if (price !== null) onDraft(price)
    setSaid(outcome)
  }
  return (
    <SheetSection title={say(EDITOR.heading)}>
      <form onSubmit={submit} className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor={inputId}>{say(EDITOR.label)}</label>
        <PriceBox
          id={inputId}
          price={draft}
          settled={asked}
          onPrice={(price) => {
            setSaid(null)
            onDraft(price)
          }}
        />
        <span>
          {say(boxUnit(unitOf(row)))}
          {pays && (
            <span aria-busy={waiting} className={`transition-opacity ${waiting ? "opacity-50" : ""}`}>
              {", "}
              {say(pays)}
            </span>
          )}
        </span>
        <button
          type="submit"
          aria-disabled={save.isPending}
          className="min-h-10 rounded-md bg-blue-700 px-5 py-2 font-medium text-white hover:bg-blue-800 aria-disabled:opacity-60 dark:bg-blue-500 dark:hover:bg-blue-600"
        >
          {say(save.isPending ? EDITOR.saving : EDITOR.save)}
        </button>
        <span className={isSaved ? "text-green-700 dark:text-green-400" : "text-amber-800 dark:text-amber-300"}>{say(isSaved ? EDITOR.saved : EDITOR.notSaved)}</span>
      </form>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {say(chargedNow(row.chargedCredits))}
        {!bare && row.routed && <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${ROUTED_TONE}`}>{say(ROUTED)}</span>}
      </p>
      <p className="text-sm text-muted-foreground">{say(bare ? EDITOR.plainNote : EDITOR.note)}</p>
      <LockBox row={row} seeded={row.seededBaseCredits} onUnlocked={unlocked} />
      <p role="status" className="text-sm text-green-700 empty:hidden dark:text-green-400">
        {said && !said.failed && say(said.words)}
      </p>
      <p role="alert" className="text-sm text-destructive empty:hidden">
        {said?.failed && say(said.words)}
      </p>
    </SheetSection>
  )
}
