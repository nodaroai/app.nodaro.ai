import { useState } from "react"
import { ApiError, errorWords } from "@/ee/components/admin/numbers/errors"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Loaded, Table, type Column } from "@/ee/components/admin/numbers/parts"
import { usePriceChanges, useRevertChange } from "@/ee/hooks/queries/use-admin-price-sheet"
import { useAdminUsersByIds, type AdminUserLite } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { PriceChange, PriceRevertOutcome, PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { HISTORY, HOW, credits, keptWords, relockName, revertName } from "./copy"
import { isPriceChange, isSystemChange, undoStateOf, whenWords } from "./logic"
import { SheetSection } from "./section"

const NONE = "—"

const HOW_TONE = {
  system: "bg-muted text-foreground",
  admin: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-100",
} as const

/** Who made a change: the system, or the admin by name where the account can be read. */
function whoWords(change: PriceChange, people: ReadonlyMap<string, AdminUserLite>): Words {
  if (isSystemChange(change)) return HISTORY.system
  const person = change.changed_by ? people.get(change.changed_by) : undefined
  const name = person?.fullName?.trim() || person?.email
  return name ? { he: name, en: name } : HISTORY.admin
}

/** What an undo that went through did, said beside the history. */
function outcomeWords(outcome: PriceRevertOutcome): Words {
  // Nothing undone because every part the change moved changed again since (another admin's undo of it, a later save).
  if (outcome.outcome === "nothing") return outcome.kept.length > 0 ? HISTORY.nothingUndone : HISTORY.nothingToUndo
  if (outcome.outcome === "recreated") return HISTORY.recreated
  if (outcome.outcome === "exists") return HISTORY.createdMeanwhile
  return outcome.kept.length > 0 ? keptWords(outcome.kept) : HISTORY.undone
}

function ChangeLine({
  change,
  row,
  people,
  busyId,
  onRevert,
}: {
  readonly change: PriceChange
  readonly row: PriceSheetRow
  readonly people: ReadonlyMap<string, AdminUserLite>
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
  // A change that moved the price is undone to the price before it; one that cleared a lock, by locking again.
  const name = before !== null && before !== change.new_credit_cost ? revertName(before) : relockName
  return (
    <tr className="border-t">
      <th scope="row" dir="ltr" className={`${cell} whitespace-nowrap text-start font-normal tabular-nums`}>
        {whenWords(change.changed_at)}
      </th>
      <td className={cell}>{say(whoWords(change, people))}</td>
      <td className={cell}>{before === null ? NONE : say(credits(before))}</td>
      <td className={cell}>{to}</td>
      <td className={cell}>
        <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{say(HOW[change.source])}</span>
        {change.reason && <span className="mt-1 block text-xs text-muted-foreground">{change.reason}</span>}
      </td>
      <td className={`${cell} text-end`}>
        {state === "undo" && (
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
        {state === "changed-since" && <span className="text-xs text-muted-foreground">{say(HISTORY.changedSince)}</span>}
      </td>
    </tr>
  )
}

/**
 * The open price's history, newest first: who, when, from what to what, and
 * how. "Undo" puts back only what a change moved, each only while it still
 * holds what the change left (what changed since, such as a switch-off or a
 * plan limit, stays); a row deleted since is created again. The undo is a new
 * change of its own, recorded here too, and what it did is said beside the
 * list. Changes that moved neither the price nor its lock (a switch, a plan
 * limit) are not this page's: the Models table makes them.
 */
export function PriceHistory({ row, onPriceSet }: { readonly row: PriceSheetRow; readonly onPriceSet: (price: number) => void }) {
  const { say } = useNumbersLanguage()
  const read = usePriceChanges(row.id)
  const revert = useRevertChange()
  const [failed, setFailed] = useState<Words | null>(null)
  const [done, setDone] = useState<Words | null>(null)
  const changes = (read.data?.pages ?? []).flatMap((page) => page.data).filter(isPriceChange)
  const users = useAdminUsersByIds(changes.flatMap((c) => (c.changed_by && !isSystemChange(c) ? [c.changed_by] : [])))
  const people = new Map(users.data.map((u) => [u.id, u]))
  const notReady = read.error instanceof ApiError && read.error.status === 503
  const busyId = revert.isPending ? (revert.variables?.changeId ?? null) : null
  const onRevert = (change: PriceChange) => {
    setFailed(null)
    setDone(null)
    revert.mutate(
      { identifier: row.id, changeId: change.id },
      {
        onSuccess: (outcome) => {
          if (typeof outcome.row?.credit_cost === "number") onPriceSet(outcome.row.credit_cost)
          setDone(outcomeWords(outcome))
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
    { key: "action", label: say(HISTORY.action), end: true },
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
                <ChangeLine key={change.id} change={change} row={row} people={people} busyId={busyId} onRevert={onRevert} />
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
    </SheetSection>
  )
}
