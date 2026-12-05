import { useState } from "react"
import { Link } from "react-router-dom"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Loaded, NumbersPage } from "@/ee/components/admin/numbers/parts"
import { usePriceSheet } from "@/ee/hooks/queries/use-admin-price-sheet"
import { SUBTITLE, TABLE_LINK, TITLE } from "./copy"
import { filterRows } from "./logic"
import { PriceDetail } from "./price-detail"
import { PriceFilters, PriceList, type ListFilters } from "./price-list"

/**
 * Admin → Models, the price sheet (Cloud): every price the customer pays, its
 * lock, the floor an installed plugin may report beside it and a mark, and for
 * the price opened: the price to save, what each plan's credits give, and its
 * history with an undo of any change. Nothing here refuses a save: a mark is
 * only shown. In Hebrew or English, like the admin's other numbers.
 *
 * DIRECTION: logical Tailwind properties only; ids and figures are kept left to right.
 */
export function PriceSheetPage({ tableHref }: { readonly tableHref: string }) {
  const { say } = useNumbersLanguage()
  const { data, isLoading, error } = usePriceSheet()
  const [filters, setFilters] = useState<ListFilters>({ query: "", kind: "all", page: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const rows = data?.rows ?? []
  const shown = filterRows(rows, filters.kind, filters.query)
  // The price opened, while the sheet still has it; otherwise the first the filters show.
  const opened = rows.find((r) => r.id === selectedId) ?? shown[0] ?? null
  const actions = (
    <Link to={tableHref} className="text-sm text-blue-800 underline-offset-2 hover:underline dark:text-blue-300">
      {say(TABLE_LINK)}
    </Link>
  )
  return (
    <NumbersPage title={say(TITLE)} subtitle={say(SUBTITLE)} actions={actions}>
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        {data && (
          <div className="space-y-6">
            <PriceFilters filters={filters} shown={shown.length} all={rows.length} onChange={setFilters} />
            <PriceList
              rows={shown}
              page={filters.page}
              selectedId={opened?.id ?? null}
              onOpen={setSelectedId}
              onPage={(page) => setFilters((f) => ({ ...f, page }))}
            />
            {opened && <PriceDetail key={opened.id} row={opened} sheet={data} />}
          </div>
        )}
      </Loaded>
    </NumbersPage>
  )
}
