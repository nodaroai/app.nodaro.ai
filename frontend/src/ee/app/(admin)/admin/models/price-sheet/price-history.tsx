import { useState } from "react"
import { ApiError, errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Loaded, Table, type Column } from "@/ee/components/admin/numbers/parts"
import { usePriceChanges, useRevertChange } from "@/ee/hooks/queries/use-admin-price-sheet"
import { useAdminUsersByIds, type AdminUserLite } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { PriceChange, PriceRevertOutcome, ServedSheetRow } from "@/ee/lib/price-sheet-types"
import { HISTORY, HOW, credits, keptWords, relockName, revertName } from "./copy"
import { isJustNow, isPriceChange, isSystemChange, savedPriceOf, undoStateOf, whenWords, whoNameOf } from "./logic"
import { SheetSection } from "./section"
import { useNowFor } from "./use-now"

const NONE = "—"

const HOW_TONE = {
  system: "bg-muted text-foreground",
  admin: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-100",
} as const

/** Who made a change: the system, or the admin by first name (an account with no name, by its address) where the account can be read. */
function whoWords(change: PriceChange, people: ReadonlyMap<string, AdminUserLite>): Words {
  if (isSystemChange(change)) return HISTORY.system
  const name = whoNameOf(change.changed_by ? people.get(change.changed_by) : undefined)
  return name ? { he: name, en: name } : HISTORY.admin
}

/** What an undo that went through did, said beside the history. `ofPrice`: it was an undo of the price alone. */
function outcomeWords(outcome: PriceRevertOutcome, ofPrice: boolean): Words {
  if (outcome.outcome === "nothing") {
    // The price was no longer the one this screen showed (another admin's save or undo): it was left, and the screen reads it again.
    if (ofPrice && outcome.kept.length > 0) return HISTORY.changedMeanwhile
    // Nothing undone because every part the change moved changed again since.
    return outcome.kept.length > 0 ? HISTORY.nothingUndone : HISTORY.nothingToUndo
  }
  if (outcome.outcome === "recreated") return HISTORY.recreated
  if (outcome.outcome === "exists") return HISTORY.createdMeanwhile
  return outcome.kept.length > 0 ? keptWords(outcome.kept) : HISTORY.undone
}

function ChangeLine({
  change,
  row,
  people,
  now,
  busyId,
  onRevert,
}: {
  readonly change: PriceChange
  readonly row: ServedSheetRow
  readonly people: ReadonlyMap<string, AdminUserLite>
  /** The moment "just now" is read by. */
  readonly now: number
  readonly busyId: string | null
  readonly onRevert: (change: PriceChange) => void
}) {
  const { say } = useNumbersLanguage()
  const cell = "px-3 py-2.5 align-top"
  const tone = change.source === "admin" || change.source === "revert" ? HOW_TONE.admin : HOW_TONE.system
  const to = change.change_kind === "deleted" ? say(HISTORY.deleted) : change.new_credit_cost === null ? NONE : say(credits(change.new_credit_cost))
  const busy = busyId !== null
  const state = undoStateOf(change, row)
  const before = change.old_credit_cost
  // A change that moved the price is undone to the price before it; one that only cleared a lock, by locking again.
  const name = state === "undo" && before !== null ? revertName(before) : relockName
  return (
    <tr className="border-t">
      {isJustNow(change.changed_at, now) ? (
        <th scope="row" className={`${cell} whitespace-nowrap text-start font-normal`}>
          {say(HISTORY.now)}
        </th>
      ) : (
        <th scope="row" dir="ltr" className={`${cell} whitespace-nowrap text-start font-normal tabular-nums`}>
          {whenWords(change.changed_at)}
        </th>
      )}
      <td className={cell}>{say(whoWords(change, people))}</td>
      <td className={cell}>{before === null ? NONE : say(credits(before))}</td>
      <td className={cell}>{to}</td>
      <td className={cell}>
        <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{say(HOW[change.source])}</span>
        {change.reason && <span className="mt-1 block text-xs text-muted-foreground">{change.reason}</span>}
      </td>
      <td className={`${cell} text-end`}>
        {(state === "undo" || state === "relock") && (
          <button
            type="button"
            aria-disabled={busy}
            aria-label={say(name)}
            onClick={() => (busy ? undefined : onRevert(change))}
            className="min-h-9 whitespace-nowrap rounded-md border border-blue-700 bg-background px-3 py-1.5 text-sm text-blue-800 hover:bg-blue-50 aria-disabled:opacity-60 dark:border-blue-400 dark:text-blue-300 dark:hover:bg-blue-950/40"
          >
            {say(busyId === change.id ? HISTORY.reverting : HISTORY.revert)}
          </button>
        )}
        {state === "at-price" && <span className="text-xs text-muted-foreground">{say(HISTORY.isCurrent)}</span>}
      </td>
    </tr>
  )
}

/**
 * The open price's history, newest first: who, when ("just now" for a change
 * of the last minute), from what to what, and how. "Undo" is offered on every
 * change whose price before it is not the price now, however old: it puts the
 * price back to what it was before that change, and nothing else of the row (a
 * switch-off or a plan limit stays as it is). It goes through only while the
 * price is still the one shown here; when somebody changed it meanwhile the
 * price is left, the screen says so and reads it again. A change that moved no
 * price and cleared a lock is undone by locking again. A row deleted since is
 * created again. An undo is a new change of its own, recorded here too, and
 * what it did is said beside the list. Changes that moved neither the price
 * nor its lock (a switch, a plan limit) are not this page's: the Models table
 * makes them. In the sheet in charged prices every price of the history is
 * what it charges today, and the screen says so.
 */
export function PriceHistory({
  row,
  onPriceSet,
}: {
  readonly row: ServedSheetRow
  /** `putBack`: an undo put this price back, and the box shows it; otherwise it is the price as it is now, for a box nothing is typed in. */
  readonly onPriceSet: (price: number, putBack: boolean) => void
}) {
  const { say } = useNumbersLanguage()
  const read = usePriceChanges(row.id)
  const revert = useRevertChange()
  const [failed, setFailed] = useState<Words | null>(null)
  const [done, setDone] = useState<Words | null>(null)
  const changes = (read.data?.pages ?? []).flatMap((page) => page.data).filter(isPriceChange)
  const users = useAdminUsersByIds(changes.flatMap((c) => (c.changed_by && !isSystemChange(c) ? [c.changed_by] : [])))
  const people = new Map(users.data.map((u) => [u.id, u]))
  const now = useNowFor(changes.map((c) => c.changed_at))
  const notReady = read.error instanceof ApiError && read.error.status === 503
  const busyId = revert.isPending ? (revert.variables?.changeId ?? null) : null
  // The changes' prices are what each charges today (the sheet in charged prices), not what was charged then.
  const atToday = changes.some((c) => c.charged_at_current_rule === true)
  const onRevert = (change: PriceChange) => {
    setFailed(null)
    setDone(null)
    // An undo of a price goes with the price shown here: the server writes only while it is still that one.
    // ("Undo" is offered only where the row has a price now: `undoStateOf`.)
    const shownPrice = savedPriceOf(row)
    const ofPrice = undoStateOf(change, row) === "undo" && shownPrice !== null
    revert.mutate(
      { identifier: row.id, changeId: change.id, ...(ofPrice ? { ifCurrentCredits: shownPrice } : {}) },
      {
        onSuccess: (outcome) => {
          // The price as the server answers it: the one put back, or, when it was left, the one it is now.
          // Only an undo that put a price back replaces a price typed and not saved; anything else leaves it.
          const putBack = ofPrice && (outcome.outcome === "reverted" || outcome.outcome === "recreated") && !outcome.kept.includes("credit_cost")
          if (typeof outcome.row?.credit_cost === "number") onPriceSet(outcome.row.credit_cost, putBack)
          setDone(outcomeWords(outcome, ofPrice))
        },
        onError: (err) => setFailed(errorWords(err)),
      },
    )
  }
  const head: Column[] = [
    { key: "when", label: say(HISTORY.when) },
    { key: "who", label: say(HISTORY.who) },
    { key: "from", label: say(HISTORY.from) },
    { key: "to", label: say(HISTORY.to) },
    { key: "how", label: say(HISTORY.how) },
    { key: "action", label: say(HISTORY.action), end: true, hidden: true },
  ]
  return (
    <SheetSection title={say(HISTORY.heading)} sub={say(HISTORY.sub)}>
      {notReady ? (
        <p className="text-sm">{say(HISTORY.notReady)}</p>
      ) : (
        <Loaded isLoading={read.isLoading} error={read.error} ready={read.data !== undefined}>
          {changes.length > 0 ? (
            <Table head={head} label={say(HISTORY.label)}>
              {changes.map((change) => (
                <ChangeLine key={change.id} change={change} row={row} people={people} now={now} busyId={busyId} onRevert={onRevert} />
              ))}
            </Table>
          ) : (
            !read.hasNextPage && <p className="text-sm text-muted-foreground">{say(HISTORY.none)}</p>
          )}
          {read.hasNextPage && (
            <button
              type="button"
              aria-disabled={read.isFetchingNextPage}
              onClick={() => (read.isFetchingNextPage ? undefined : void read.fetchNextPage())}
              className="min-h-9 rounded-md border px-3 py-1.5 text-sm hover:bg-muted aria-disabled:opacity-60"
            >
              {say(HISTORY.more)}
            </button>
          )}
        </Loaded>
      )}
      <p role="status" className="text-sm empty:hidden">
        {done && say(done)}
      </p>
      <p role="alert" className="text-sm text-destructive empty:hidden">
        {failed && say(failed)}
      </p>
      <p className="text-sm text-muted-foreground">{say(HISTORY.note)}</p>
      {atToday && <p className="text-sm text-muted-foreground">{say(HISTORY.atToday)}</p>}
    </SheetSection>
  )
}
