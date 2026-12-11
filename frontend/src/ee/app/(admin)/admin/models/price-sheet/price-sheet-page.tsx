import { useState } from "react"
import { Link } from "react-router-dom"
import { useBillingSurface } from "@/hooks/use-billing-surface"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Loaded, NumbersPage } from "@/ee/components/admin/numbers/parts"
import { usePriceSheet } from "@/ee/hooks/queries/use-admin-price-sheet"
import { isChargedRow, type ChargedPriceSheet, type PriceSheet, type ServedPriceSheet, type ServedSheetRow } from "@/ee/lib/price-sheet-types"
import { BARE_VIEW, namesOf, sheetViewOf } from "./beside"
import { ChargedPriceDetail } from "./charged-detail"
import { SUBTITLE, TABLE_LINK, TITLE } from "./copy"
import { filterRows, sameReadingIds } from "./logic"
import { PriceDetail } from "./price-detail"
import { PriceFilters, PriceList, type ListFilters } from "./price-list"

/** The sheet as the server answered it, told apart by its `prices`: in charged prices (a deployment that hides its provider details), or in stored prices. */
function formOf(sheet: ServedPriceSheet | undefined): { readonly charged: ChargedPriceSheet | null; readonly stored: PriceSheet | null } {
  if (sheet === undefined) return { charged: null, stored: null }
  return sheet.prices === "charged" ? { charged: sheet, stored: null } : { charged: null, stored: sheet }
}

/**
 * Admin → Models, the price sheet (Cloud): every price the customer pays, named
 * by its model and request, its lock, what an installed plugin shows beside it (or the floor it reports) and a mark, and for
 * the price opened: the price to save, what each plan's credits give, and its
 * history with an undo of any change. Nothing here refuses a save: a mark is
 * only shown. In Hebrew or English, like the admin's other numbers.
 *
 * Where the deployment hides its provider details, the server answers the
 * sheet in charged prices: the admin sees and types the price the customer
 * pays, nothing stands beside it, a price that cannot be charged exactly is
 * told with the nearest prices that can, and a price the platform sets is
 * shown without a box. Which form a sheet is in is read from the answer.
 *
 * DIRECTION: logical Tailwind properties only; ids and figures are kept left to right.
 */
export function PriceSheetPage({ tableHref }: { readonly tableHref: string }) {
  const { say } = useNumbersLanguage()
  const { data, isLoading, error } = usePriceSheet()
  // Whether the deployment hides its provider details decides what stands beside the prices: the sheet waits for it,
  // so a deployment that hides them never shows a floor or a mark for a moment, nor one that shows them a bare list.
  const { isLoading: surfaceLoading } = useBillingSurface()
  const providerDetailsHidden = useProviderDetailsHidden()
  const [filters, setFilters] = useState<ListFilters>({ query: "", kind: "all", page: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { charged, stored } = formOf(data)
  const rows: readonly ServedSheetRow[] = charged?.rows ?? stored?.rows ?? []
  // What stands beside the prices: an installed plugin's words where it hands them, else the floor; nothing where hidden, nor beside charged prices.
  const view = charged ? BARE_VIEW : stored ? sheetViewOf(stored, providerDetailsHidden) : null
  const names = view ? namesOf(view) : {}
  const shown = filterRows(rows, filters.kind, filters.query, names)
  // The price opened, while the sheet still has it; otherwise the first the filters show.
  const opened = rows.find((r) => r.id === selectedId) ?? shown[0] ?? null
  // The prices that read the same as another of the sheet: each shows its id, in the list and when it is the one open.
  const sameReading = sameReadingIds(rows)
  const actions = (
    <Link to={tableHref} className="text-sm text-blue-800 underline-offset-2 hover:underline dark:text-blue-300">
      {say(TABLE_LINK)}
    </Link>
  )
  return (
    <NumbersPage title={say(TITLE)} subtitle={say(SUBTITLE)} actions={actions}>
      <Loaded isLoading={isLoading || surfaceLoading} error={error} ready={data !== undefined}>
        {data && view && (
          <div className="space-y-6">
            <PriceFilters filters={filters} shown={shown.length} all={rows.length} onChange={setFilters} />
            <PriceList
              rows={shown}
              view={view}
              sameReading={sameReading}
              page={filters.page}
              selectedId={opened?.id ?? null}
              onOpen={setSelectedId}
              onPage={(page) => setFilters((f) => ({ ...f, page }))}
            />
            {opened && stored && !isChargedRow(opened) && (
              <PriceDetail key={opened.id} row={opened} sheet={stored} view={view} name={names[opened.id]} withId={sameReading.has(opened.id)} />
            )}
            {opened && charged && isChargedRow(opened) && (
              <ChargedPriceDetail key={opened.id} row={opened} sheet={charged} name={names[opened.id]} withId={sameReading.has(opened.id)} />
            )}
          </div>
        )}
      </Loaded>
    </NumbersPage>
  )
}
