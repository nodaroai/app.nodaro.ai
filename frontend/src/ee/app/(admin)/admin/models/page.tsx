import { useSearchParams } from "react-router-dom"
import { hasCredits } from "@/lib/edition"
import { ModelsTable } from "./models-table"
import { PriceSheetPage } from "./price-sheet/price-sheet-page"

/** `?view=table`: the Models table (on/off switch, plan limit) instead of the price sheet. */
const TABLE_VIEW = "table"

const PAGE = "/admin/models"

/**
 * Admin → Models. Where there are credits it opens on the price sheet (every
 * price with its lock, floor, plan counts and history); the table of every
 * row, where a model is switched on or off and limited to a plan, is a link
 * away. Without credits there is no price sheet, and the table is the page.
 */
export default function AdminModelsPage() {
  const [params] = useSearchParams()
  if (!hasCredits()) return <ModelsTable />
  if (params.get("view") === TABLE_VIEW) return <ModelsTable priceSheetHref={PAGE} />
  return <PriceSheetPage tableHref={`${PAGE}?view=${TABLE_VIEW}`} />
}
