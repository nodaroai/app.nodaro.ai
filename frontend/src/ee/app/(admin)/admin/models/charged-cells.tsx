import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { NearestPrices } from "@/ee/lib/price-sheet-types"

/**
 * The cells of the price-list tables (Admin → Models, the table, and Admin →
 * Pricing) where the server answers in charged prices (a deployment that hides
 * its provider details): every price is what a run is charged, a price the
 * platform sets is shown without a way to change it, and a price that cannot
 * be charged exactly is refused with the nearest prices that can be, offered
 * to put in its place.
 */

/** A row of the price list as the admin answers send it: `price_editable` comes only from a server that answers in charged prices. */
interface PricedRow {
  readonly price_editable?: boolean
}

/** Whether the row is in charged prices: read from the row the server sent, never from a setting. */
export const inChargedPrices = (row: PricedRow): boolean => typeof row.price_editable === "boolean"

/** A price the platform sets (charged prices only): shown, never typed. */
export const priceSetByPlatform = (row: PricedRow): boolean => row.price_editable === false

/** A save refused for its price: the price sent, and the nearest prices that can be charged. */
export interface PriceRefusal {
  readonly price: number
  readonly nearest: NearestPrices
}

/** A refusal is shown while the price it refused is still the one in the cell (`typed`); another price typed or picked ends it. */
export function refusalShown(refusal: PriceRefusal | undefined, typed: number | undefined): PriceRefusal | undefined {
  return refusal !== undefined && typed === refusal.price ? refusal : undefined
}

/** A price the platform sets: what a run is charged ("—" where it cannot be priced) and a neutral note. Names no route and no supplier. */
export function FixedPriceCell({ value }: { readonly value: number | null }) {
  const t = useT()
  return (
    <div className="flex flex-col gap-0.5">
      <span className="px-2 py-1 font-mono text-sm">{value === null ? "—" : value}</span>
      <span className="max-w-56 text-xs text-muted-foreground">{t("adminModels.priceFixed")}</span>
    </div>
  )
}

/** The refusal of a price, with each nearest price a button that puts it in the cell (nothing is saved by it). */
export function NearestPriceOffer({ refusal, onPick }: { readonly refusal: PriceRefusal; readonly onPick: (price: number) => void }) {
  const t = useT()
  const offered = [refusal.nearest.below, refusal.nearest.above].filter((n): n is number => n !== null)
  return (
    <div role="alert" className="mt-1 max-w-64 space-y-1 text-xs">
      <p className="text-destructive">{t("adminModels.notChargeable", { n: refusal.price })}</p>
      {offered.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground">{t(offered.length === 1 ? "adminModels.nearestOne" : "adminModels.nearestMany")}</span>
          {offered.map((n) => (
            <Button
              key={n}
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 font-mono text-xs"
              aria-label={t("adminModels.useNearest", { n })}
              onClick={() => onPick(n)}
            >
              {t("adminModels.nearestCredits", { n })}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Above the table, where its prices are charged prices. `className`: its spacing where it stands (under the page's heading by default). */
export function ChargedPricesNote({ className = "mb-4" }: { readonly className?: string }) {
  const t = useT()
  return <p className={cn("text-sm text-muted-foreground", className)}>{t("adminModels.chargedNote")}</p>
}
