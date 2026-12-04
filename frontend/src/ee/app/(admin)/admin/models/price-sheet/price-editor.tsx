import { useId, useState, type FormEvent } from "react"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { useFollowSeeded, useSavePrice } from "@/ee/hooks/queries/use-admin-price-sheet"
import type { PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { EDITOR, ROUTED, chargedNow, lockedText, unlockedTo } from "./copy"
import { parsePrice } from "./logic"
import { LOCK_TONE, ROUTED_TONE } from "./price-list"
import { SheetSection } from "./section"

/** What became of the last thing done here: said once, as news or as a failure. */
interface Said {
  readonly words: Words
  readonly failed: boolean
}

/** The lock: whether a system update may move this price, and the one way back to the system's price. */
function LockBox({ row, onUnlocked }: { readonly row: PriceSheetRow; readonly onUnlocked: (price: number | null, said: Said) => void }) {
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
        <span className="text-sm">{say(row.adminLocked ? lockedText(row.seededBaseCredits) : EDITOR.freeText)}</span>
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
 * The open price: type a price, save it as typed, and its lock. Nothing typed
 * is refused for what it is: a price below the floor saves like any other.
 * Only what is not a price at all (empty, a fraction, a minus) is not sent.
 */
export function PriceEditor({ row, draft, onDraft }: { readonly row: PriceSheetRow; readonly draft: string; readonly onDraft: (draft: string) => void }) {
  const { say } = useNumbersLanguage()
  const inputId = useId()
  const save = useSavePrice()
  const [said, setSaid] = useState<Said | null>(null)
  const typed = parsePrice(draft)
  const isSaved = typed === row.baseCredits
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (save.isPending) return
    if (typed === null) {
      setSaid({ words: EDITOR.notAPrice, failed: true })
      return
    }
    if (isSaved) return
    setSaid(null)
    save.mutate(
      { identifier: row.id, creditCost: typed },
      {
        onSuccess: () => setSaid({ words: EDITOR.savedNow, failed: false }),
        onError: (err) => setSaid({ words: errorWords(err), failed: true }),
      },
    )
  }
  const unlocked = (price: number | null, outcome: Said) => {
    if (price !== null) onDraft(String(price))
    setSaid(outcome)
  }
  return (
    <SheetSection title={say(EDITOR.heading)}>
      <form onSubmit={submit} className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor={inputId}>{say(EDITOR.label)}</label>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          dir="ltr"
          value={draft}
          onChange={(e) => {
            setSaid(null)
            onDraft(e.target.value)
          }}
          className="h-10 w-28 rounded-md border bg-background px-3 tabular-nums"
        />
        <span>{say(EDITOR.unit)}</span>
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
        {row.routed && <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${ROUTED_TONE}`}>{say(ROUTED)}</span>}
      </p>
      <p className="text-sm text-muted-foreground">{say(EDITOR.note)}</p>
      <LockBox row={row} onUnlocked={unlocked} />
      <p role="status" className="text-sm text-green-700 empty:hidden dark:text-green-400">
        {said && !said.failed && say(said.words)}
      </p>
      <p role="alert" className="text-sm text-destructive empty:hidden">
        {said?.failed && say(said.words)}
      </p>
    </SheetSection>
  )
}
