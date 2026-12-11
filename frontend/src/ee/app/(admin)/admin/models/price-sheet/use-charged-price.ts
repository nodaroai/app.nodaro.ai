import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { queryKeys } from "@/lib/query-keys"
import { ApiError, apiError, saidOnScreen } from "@/ee/components/admin/numbers/errors"
import type { Words } from "@/ee/components/admin/numbers/language"
import { priceSheetKeys, priceSheetOn } from "@/ee/hooks/queries/use-admin-price-sheet"
import { nearestPricesOf, type ChargedOpenPrice, type NearestPrices, type PriceListRowWritten } from "@/ee/lib/price-sheet-types"
import { notChargeable } from "./copy"

/**
 * The price sheet in charged prices (a deployment that hides its provider
 * details, backend/src/ee/routes/admin-price-sheet.ts): one price weighed at a
 * charged price being typed, and the save of a charged price. The server
 * stores the price that charges exactly what is typed, and refuses a price
 * that none charges, naming the nearest prices that can be charged. The sheet,
 * its history, an undo and "go back to the price the system sets" are the
 * hooks of the sheet in stored prices (use-admin-price-sheet.ts), which there
 * answer in charged prices.
 */

const PRICE_NOT_WEIGHED: Words = { en: "Failed to count the plans at this price", he: "לא ניתן לספור את המנויים במחיר הזה." }
const NOT_SAVED: Words = { en: "Failed to save the price", he: "השמירה לא הצליחה." }

/** A charged price that no saved price is charged exactly: refused, with the nearest prices that can be charged. */
export class NotChargeableError extends ApiError {
  readonly price: number
  readonly nearest: NearestPrices
  constructor(price: number, nearest: NearestPrices, status: number) {
    super(notChargeable(price), status)
    this.name = "NotChargeableError"
    this.price = price
    this.nearest = nearest
  }
}

/**
 * One price weighed at `chargedCredits`, a charged price being typed: what each
 * plan's credits would give at it, or, where it cannot be charged exactly, the
 * nearest prices that can be (`nearest`). Nothing is saved by asking. `on`
 * false asks nothing (the saved price, which the sheet already counts). While
 * another price is asked, the answer for the one before stays as `data`: its
 * `chargedCredits` says which price it is for. Kept under the row's typed
 * prices (`priceSheetKeys.prices`), so a write reads it again.
 */
export function useChargedOpenPrice(identifier: string, chargedCredits: number, on: boolean) {
  return useQuery<ChargedOpenPrice>({
    queryKey: [...priceSheetKeys.prices(identifier), "charged", chargedCredits],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ identifier, chargedCredits: String(chargedCredits) })
      const res = await fetch(`/v1/admin/model-pricing/sheet/price?${params}`, { headers: await getAuthHeaders(), signal })
      if (!res.ok) throw await apiError(res, PRICE_NOT_WEIGHED)
      return ((await res.json()) as { data: ChargedOpenPrice }).data
    },
    enabled: priceSheetOn() && on && identifier.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}

/** A refused save: `NotChargeableError` where the server names the nearest prices, else what it said of the refusal. */
async function refusalOf(res: Response, price: number): Promise<ApiError> {
  const body: unknown = await res.json().catch(() => null)
  const nearest = nearestPricesOf(body)
  if (nearest) return new NotChargeableError(price, nearest, res.status)
  // Any other refusal is told as every write of the sheet tells it; its body is read once, so it is handed on as read.
  return apiError(new Response(JSON.stringify(body), { status: res.status }), NOT_SAVED)
}

/**
 * Saves a charged price as typed: the server stores the price that charges it
 * exactly, and a save that changes it locks it against later updates of the
 * platform. Afterwards everything the price sheet shows, and the Models table,
 * is read again.
 */
export function useSaveChargedPrice() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (p: { readonly identifier: string; readonly chargedCredits: number }): Promise<PriceListRowWritten> => {
      const res = await fetch(`/v1/admin/models/${encodeURIComponent(p.identifier)}/pricing`, {
        method: "PUT",
        headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
        body: JSON.stringify({ creditCost: p.chargedCredits }),
      })
      if (!res.ok) throw await refusalOf(res, p.chargedCredits)
      return (await res.json()) as PriceListRowWritten
    },
    onError: saidOnScreen,
    onSettled: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: priceSheetKeys.all }), client.invalidateQueries({ queryKey: queryKeys.admin.models() })])
    },
  })
}
