import { useId } from "react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Choices, Pager, Table, type Column } from "@/ee/components/admin/numbers/parts"
import { PanelLinkText, splitAtLink } from "@/ee/components/admin/panels/panel-link"
import { PANEL_CHROME } from "@/ee/components/admin/panels/panel-style"
import { isChargedRow, type PriceSheetTone, type ServedSheetRow } from "@/ee/lib/price-sheet-types"
import { cellOf, markChipOf, nameOf, paysOf, type SheetNote, type SheetView } from "./beside"
import { COLUMNS, FILTERS, LIST_LABEL, NO_ROWS, OPEN, OPENED, ROUTED, STATE, creditsFor, creditsOrNone, inPanel, shownOf } from "./copy"
import { unitOf, type KindFilter } from "./logic"
import { PriceName, priceTitle } from "./price-name"

/** How many prices one page of the list shows. */
export const LIST_PAGE_SIZE = 100

const CHIP = "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium"

export const LOCK_TONE = {
  locked: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-100",
  free: "bg-muted text-foreground",
} as const

/** A routed price: told in words, the tone only beside them. */
export const ROUTED_TONE = "bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100"

/** A mark's chip by its tone: bad red, warn amber, good green, none grey. */
export const MARK_TONE: Readonly<Record<PriceSheetTone, string>> = {
  bad: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  good: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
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

const UNDER = "mt-0.5 block text-xs text-muted-foreground"

/** A row's state: its lock; in the sheet in charged prices, a price the platform sets says it cannot be changed here. */
function StateChip({ row }: { readonly row: ServedSheetRow }) {
  const { say } = useNumbersLanguage()
  if (isChargedRow(row) && !row.priceEditable) return <span className={`${CHIP} ${LOCK_TONE.free}`}>{say(STATE.fixed)}</span>
  return <span className={`${CHIP} ${row.adminLocked ? LOCK_TONE.locked : LOCK_TONE.free}`}>{say(row.adminLocked ? STATE.locked : STATE.systemSets)}</span>
}

/**
 * One price's line: its name, what the customer pays for what one price buys,
 * its lock, the columns shown beside it and the mark. A row of the sheet in
 * charged prices has no price in the panel to show beside what is charged,
 * and no route.
 */
function PriceLine({
  row,
  view,
  withId,
  selected,
  onOpen,
}: {
  readonly row: ServedSheetRow
  readonly view: SheetView
  /** The price reads the same as another: its id is shown too. */
  readonly withId: boolean
  readonly selected: boolean
  readonly onOpen: () => void
}) {
  const { say } = useNumbersLanguage()
  const name = nameOf(view, row.id) ?? undefined
  const pays = paysOf(view, row.id)
  const mark = markChipOf(view, row.id)
  const cell = "px-3 py-3 align-top"
  const named = `${priceTitle(row, say, name)}${withId ? ` (${row.id})` : ""}`
  return (
    <tr className={`border-t ${selected ? "bg-blue-50 dark:bg-blue-950/30" : ""}`}>
      <th scope="row" className={`${cell} text-start font-medium`}>
        <PriceName row={row} name={name} withId={withId} />
      </th>
      <td className={cell}>
        {say(row.chargedCredits === null ? creditsOrNone(null) : creditsFor(row.chargedCredits, unitOf(row)))}
        {pays && <span className={UNDER}>{say(pays)}</span>}
        {!isChargedRow(row) && row.chargedCredits !== row.baseCredits && <span className={UNDER}>{say(inPanel(row.baseCredits))}</span>}
        {!view.bare && !isChargedRow(row) && row.routed && <span className={`${CHIP} mt-1 ${ROUTED_TONE}`}>{say(ROUTED)}</span>}
      </td>
      <td className={cell}>
        <StateChip row={row} />
      </td>
      {view.columns.map((column) => {
        const shown = cellOf(view, row.id, column.key)
        return (
          <td key={column.key} className={cell}>
            {say(shown.value)}
            {shown.note && <span className={UNDER}>{say(shown.note)}</span>}
          </td>
        )
      })}
      {!view.bare && (
        <td className={cell}>
          <span className={`${CHIP} ${MARK_TONE[mark.tone]}`}>{say(mark.label)}</span>
        </td>
      )}
      <td className={`${cell} text-end`}>
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`${say(selected ? OPENED : OPEN)}: ${named}`}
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

/**
 * The words under the list, with their link at the text's `{link}` mark (at
 * the end where there is none). A link goes only to an admin page or an
 * https address (`PanelLinkText`); any other is its label alone.
 */
function ListNote({ note }: { readonly note: SheetNote }) {
  const { say, lang } = useNumbersLanguage()
  const { before, after } = splitAtLink(say(note.text))
  const link = note.link
  return (
    <p className="text-sm text-muted-foreground">
      {before}
      {link && <PanelLinkText link={{ href: link.href, label: say(link.label) }} newTab={PANEL_CHROME[lang].newTab} />}
      {after}
    </p>
  )
}

/** The prices the filters show, a page at a time, with the one open marked. */
export function PriceList({
  rows,
  view,
  sameReading,
  page,
  selectedId,
  onOpen,
  onPage,
}: {
  readonly rows: readonly ServedSheetRow[]
  /** What is shown beside the prices (`sheetViewOf`): an installed plugin's words, or the floor; nothing (`BARE_VIEW`) for the sheet in charged prices. */
  readonly view: SheetView
  /** The ids of the prices that read the same as another of the sheet (`sameReadingIds`). */
  readonly sameReading: ReadonlySet<string>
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
    // A plugin's keys are its own: kept apart from the screen's.
    ...view.columns.map((column) => ({ key: `beside-${column.key}`, label: say(column.label) })),
    // Nothing is marked where nothing stands beside the prices.
    ...(view.bare ? [] : [{ key: "mark", label: say(COLUMNS.mark) }]),
    { key: "action", label: say(COLUMNS.action), end: true, hidden: true },
  ]
  const pageRows = rows.slice(page * LIST_PAGE_SIZE, (page + 1) * LIST_PAGE_SIZE)
  return (
    <div className="space-y-3">
      <Table head={head} label={say(LIST_LABEL)}>
        {pageRows.map((row) => (
          <PriceLine key={row.id} row={row} view={view} withId={sameReading.has(row.id)} selected={row.id === selectedId} onOpen={() => onOpen(row.id)} />
        ))}
      </Table>
      {rows.length === 0 && <p className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">{say(NO_ROWS)}</p>}
      <Pager page={page} pageSize={LIST_PAGE_SIZE} total={rows.length} onPage={onPage} />
      {view.note && <ListNote note={view.note} />}
    </div>
  )
}
