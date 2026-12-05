import { useId } from "react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Choices, Pager, Table, type Column } from "@/ee/components/admin/numbers/parts"
import type { PriceSheetRow } from "@/ee/lib/price-sheet-types"
import {
  COLUMNS,
  FILTERS,
  LIST_LABEL,
  LIST_NOTE,
  MARK_SHORT,
  NO_ROWS,
  OPEN,
  OPENED,
  ROUTED,
  STATE,
  categoryWords,
  creditsOrNone,
  inPanel,
  shownOf,
} from "./copy"
import { categoryOf, markOf, markedPrice, type KindFilter, type Mark } from "./logic"

/** How many prices one page of the list shows. */
export const LIST_PAGE_SIZE = 100

const CHIP = "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium"

export const LOCK_TONE = {
  locked: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-100",
  free: "bg-muted text-foreground",
} as const

/** A routed price: told in words, the tone only beside them. */
export const ROUTED_TONE = "bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100"

export const MARK_TONE: Readonly<Record<Mark["level"], string>> = {
  below: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  above: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  none: "bg-muted text-muted-foreground",
}

export interface ListFilters {
  readonly query: string
  readonly kind: KindFilter
  readonly page: number
}

/** The search, the type filter, and how many of all the prices they show. */
export function PriceFilters({
  filters,
  shown,
  all,
  onChange,
}: {
  readonly filters: ListFilters
  readonly shown: number
  readonly all: number
  readonly onChange: (filters: ListFilters) => void
}) {
  const { say } = useNumbersLanguage()
  const searchId = useId()
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor={searchId} className="text-sm text-muted-foreground">
        {say(FILTERS.search)}
      </label>
      <input
        id={searchId}
        type="search"
        dir="ltr"
        value={filters.query}
        placeholder={say(FILTERS.searchPlaceholder)}
        onChange={(e) => onChange({ ...filters, query: e.target.value, page: 0 })}
        className="h-9 w-56 rounded-md border bg-background px-3 text-sm"
      />
      <Choices<KindFilter>
        label={say(FILTERS.type)}
        value={filters.kind}
        options={[
          { value: "all", label: say(FILTERS.all) },
          { value: "video", label: say(FILTERS.video) },
          { value: "image", label: say(FILTERS.image) },
        ]}
        onChange={(kind) => onChange({ ...filters, kind, page: 0 })}
      />
      <span className="text-sm text-muted-foreground">{say(shownOf(shown, all))}</span>
    </div>
  )
}

/** One price's line: what the customer pays, its lock, the floor beside it and the mark. */
function PriceLine({ row, selected, onOpen }: { readonly row: PriceSheetRow; readonly selected: boolean; readonly onOpen: () => void }) {
  const { say } = useNumbersLanguage()
  const mark = markOf(markedPrice(row, row.baseCredits), row.floorCredits)
  const cell = "px-3 py-3 align-top"
  return (
    <tr className={`border-t ${selected ? "bg-blue-50 dark:bg-blue-950/30" : ""}`}>
      <th scope="row" className={`${cell} text-start font-medium`}>
        <span dir="ltr" className="break-all font-mono text-sm">{row.id}</span>
        <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{say(categoryWords(categoryOf(row)))}</span>
      </th>
      <td className={cell}>
        {say(creditsOrNone(row.chargedCredits))}
        {row.chargedCredits !== row.baseCredits && <span className="mt-0.5 block text-xs text-muted-foreground">{say(inPanel(row.baseCredits))}</span>}
        {row.routed && <span className={`${CHIP} mt-1 ${ROUTED_TONE}`}>{say(ROUTED)}</span>}
      </td>
      <td className={cell}>
        <span className={`${CHIP} ${row.adminLocked ? LOCK_TONE.locked : LOCK_TONE.free}`}>{say(row.adminLocked ? STATE.locked : STATE.systemSets)}</span>
      </td>
      <td className={cell}>{say(creditsOrNone(row.floorCredits))}</td>
      <td className={cell}>
        <span className={`${CHIP} ${MARK_TONE[mark.level]}`}>{say(MARK_SHORT[mark.level])}</span>
      </td>
      <td className={`${cell} text-end`}>
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`${say(selected ? OPENED : OPEN)}: ${row.id}`}
          onClick={onOpen}
          className={`min-h-9 whitespace-nowrap rounded-md border border-blue-700 px-3 py-1.5 text-sm dark:border-blue-400 ${
            selected ? "bg-blue-700 text-white dark:bg-blue-500" : "bg-background text-blue-800 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
          }`}
        >
          {say(selected ? OPENED : OPEN)}
        </button>
      </td>
    </tr>
  )
}

/** The prices the filters show, a page at a time, with the one open marked. */
export function PriceList({
  rows,
  page,
  selectedId,
  onOpen,
  onPage,
}: {
  readonly rows: readonly PriceSheetRow[]
  readonly page: number
  readonly selectedId: string | null
  readonly onOpen: (id: string) => void
  readonly onPage: (page: number) => void
}) {
  const { say } = useNumbersLanguage()
  const head: Column[] = [
    { key: "price", label: say(COLUMNS.price) },
    { key: "customer", label: say(COLUMNS.customer) },
    { key: "state", label: say(COLUMNS.state) },
    { key: "floor", label: say(COLUMNS.floor) },
    { key: "mark", label: say(COLUMNS.mark) },
    { key: "action", label: say(COLUMNS.action), end: true },
  ]
  const pageRows = rows.slice(page * LIST_PAGE_SIZE, (page + 1) * LIST_PAGE_SIZE)
  return (
    <div className="space-y-3">
      <Table head={head} label={say(LIST_LABEL)}>
        {pageRows.map((row) => (
          <PriceLine key={row.id} row={row} selected={row.id === selectedId} onOpen={() => onOpen(row.id)} />
        ))}
      </Table>
      {rows.length === 0 && <p className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">{say(NO_ROWS)}</p>}
      <Pager page={page} pageSize={LIST_PAGE_SIZE} total={rows.length} onPage={onPage} />
      <p className="text-sm text-muted-foreground">{say(LIST_NOTE)}</p>
    </div>
  )
}
