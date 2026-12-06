import { Fragment, useId, useRef, useState, type ReactNode } from "react"
import { Plus } from "lucide-react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import type { ContentRow, ModelOption, RowReport } from "@/ee/lib/pricing-page-admin-types"
import {
  ADD,
  ADD_ONE,
  CLOSE,
  COL,
  DEFAULT_CONTENT,
  DIVIDER_ABOVE,
  DIVIDER_BELOW,
  IN_TABLE,
  KIND,
  KIND_TONE,
  LIVE_LINE,
  NO_PICK,
  NO_ROWS,
  PICKER_H,
  PICKER_SUB,
  ROWS_H,
  ROWS_SUB,
  ROWS_TABLE,
  SEARCH,
  SEARCH_PH,
  addAria,
  pickerShown,
  requestCount,
} from "./copy"
import { firstUnderMore, freshKey, moveRow, newRow, placesOf, removeRow, searchModels, updateRow } from "./logic"
import { RowLine } from "./row-line"

/** How many models the picker lists at once; past it, it says how many were found and asks for a search. */
export const PICKER_LIMIT = 60

/** "Add a model": every model the price list prices, searchable; a model already listed says so and can be added again. */
function ModelPicker({ models, rows, onAdd, onClose }: { readonly models: readonly ModelOption[]; readonly rows: readonly ContentRow[]; readonly onAdd: (model: ModelOption) => void; readonly onClose: () => void }) {
  const { say } = useNumbersLanguage()
  const [query, setQuery] = useState("")
  const found = searchModels(models, query)
  const listed = new Set(rows.map((r) => r.modelId))
  // A dialog, as the drawing has it; not modal (it sits in the page), so no aria-modal and no focus trap.
  return (
    <div role="dialog" aria-label={say(PICKER_H)} className="space-y-2.5 rounded-lg border bg-muted/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h3 className="text-base font-medium">{say(PICKER_H)}</h3>
        <button type="button" className="min-h-10 rounded-md border bg-background px-3 text-sm" onClick={onClose}>{say(CLOSE)}</button>
      </div>
      <p className="text-sm text-muted-foreground">{say(PICKER_SUB)}</p>
      <label className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {say(SEARCH)}
        <input type="search" className="min-h-10 w-64 max-w-full rounded-md border bg-background px-3 text-sm text-foreground" value={query} placeholder={say(SEARCH_PH)} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {/* Always present, so a screen reader hears it when a search changes how many are found. */}
      <p role="status" className={found.length > PICKER_LIMIT ? "text-sm text-muted-foreground" : "sr-only"}>
        {found.length > PICKER_LIMIT ? say(pickerShown(PICKER_LIMIT, found.length)) : ""}
      </p>
      {found.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say(NO_PICK)}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {found.slice(0, PICKER_LIMIT).map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm font-medium">{m.name}</strong>
                <span className={`rounded-full px-2 py-0.5 text-xs ${KIND_TONE[m.kind]}`}>{say(KIND[m.kind])}</span>
                <span className="text-xs text-muted-foreground">{say(requestCount(m.requests.length))}</span>
                {listed.has(m.id) && <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{say(IN_TABLE)}</span>}
              </div>
              <button type="button" className="min-h-10 rounded-md bg-blue-800 px-3 text-sm font-medium text-white" onClick={() => onAdd(m)} aria-label={say(addAria(m.name))}>
                {say(ADD_ONE)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export interface RowsSectionProps {
  readonly rows: readonly ContentRow[]
  readonly models: readonly ModelOption[]
  readonly reports: readonly RowReport[]
  readonly plans: ReadonlyArray<{ readonly id: string; readonly name: string }>
  readonly onRows: (rows: readonly ContentRow[]) => void
  readonly footer: ReactNode
  /** The rows are the default ones: nothing is saved yet. */
  readonly isDefault?: boolean
}

/** The list on every card, in order: the admin's rows, with the line between "shown at first" and "under more". */
export function RowsSection({ rows, models, reports, plans, onRows, footer, isDefault = false }: RowsSectionProps) {
  const { say } = useNumbersLanguage()
  const [picking, setPicking] = useState(false)
  const headingId = useId()
  // Where focus goes when the control that had it goes away (the picker closes, a row is removed): a control that always stays.
  const addRef = useRef<HTMLButtonElement>(null)
  const focusAdd = () => addRef.current?.focus()
  const places = placesOf(rows, reports)
  const divider = firstUnderMore(rows, places)
  const modelOf = new Map(models.map((m) => [m.id, m]))
  const reportOf = new Map(reports.map((r) => [r.key, r]))
  const add = (model: ModelOption) => {
    const row = newRow(model, freshKey(rows))
    if (row) onRows([...rows, row])
    setPicking(false)
    focusAdd()
  }
  const close = () => {
    setPicking(false)
    focusAdd()
  }
  return (
    <section aria-labelledby={headingId} className="space-y-3.5 rounded-xl border bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id={headingId} className="text-lg font-medium">{say(ROWS_H)}</h2>
          {isDefault && <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{say(DEFAULT_CONTENT)}</span>}
          <p className="text-sm text-muted-foreground">{say(ROWS_SUB)}</p>
          <p className="text-xs text-muted-foreground">{say(LIVE_LINE)}</p>
        </div>
        <button ref={addRef} type="button" className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-blue-800 bg-background px-4 text-sm font-medium text-blue-800 dark:border-blue-300 dark:text-blue-300" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
          <Plus className="h-4 w-4" aria-hidden />
          {say(ADD)}
        </button>
      </div>
      {picking && <ModelPicker models={models} rows={rows} onAdd={add} onClose={close} />}
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label={say(ROWS_TABLE)} className="w-full min-w-[900px] border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-xs text-muted-foreground">
              <th scope="col" className="w-20 p-2.5 text-start font-medium">{say(COL.shown)}</th>
              <th scope="col" className="w-24 p-2.5 text-start font-medium">{say(COL.order)}</th>
              <th scope="col" className="p-2.5 text-start font-medium">{say(COL.model)}</th>
              <th scope="col" className="p-2.5 text-start font-medium">{say(COL.text)}</th>
              <th scope="col" className="p-2.5 text-start font-medium">{say(COL.live)}</th>
              <th scope="col" className="w-20 p-2.5 text-start font-medium"><span className="sr-only">{say(COL.remove)}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <Fragment key={row.key}>
                {row.key === divider && (
                  <tr>
                    <td colSpan={6} className="border-t-2 border-dashed bg-muted/50 px-3 py-2 text-xs font-semibold">
                      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1.5">
                        <span>{say(DIVIDER_ABOVE)}</span>
                        <span>{say(DIVIDER_BELOW)}</span>
                      </div>
                    </td>
                  </tr>
                )}
                <RowLine
                  row={row}
                  index={i}
                  count={rows.length}
                  model={modelOf.get(row.modelId)}
                  report={reportOf.get(row.key)}
                  place={places.get(row.key) ?? "hidden"}
                  plans={plans}
                  onChange={(patch) => onRows(updateRow(rows, row.key, patch))}
                  onMove={(by) => onRows(moveRow(rows, i, by))}
                  onRemove={() => {
                    onRows(removeRow(rows, row.key))
                    focusAdd()
                  }}
                />
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p className="rounded-lg bg-muted/50 px-4 py-3 text-sm text-muted-foreground">{say(NO_ROWS)}</p>}
      {footer}
    </section>
  )
}
