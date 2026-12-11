import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { getAuthHeaders } from "@/lib/api"
import { hasAdmin, hasCredits } from "@/lib/edition"
import { queryKeys } from "@/lib/query-keys"
import { apiError, saidOnScreen } from "@/ee/components/admin/numbers/errors"
import type { Words } from "@/ee/components/admin/numbers/language"
import type { OpenPrice, PriceChangesPage, PriceListRowWritten, PriceRevertOutcome, ServedPriceSheet } from "@/ee/lib/price-sheet-types"

/**
 * Admin → Models, the price sheet (backend/src/ee/routes/admin-price-sheet.ts):
 * every price with what an admin weighs beside it, one price weighed at a
 * price being typed, a price's history, saving a price, turning a recorded change back, and going back to the price the
 * system sets. Cloud only: there are no prices to charge without credits.
 * Nothing here refuses a price for what it is; the server saves what is sent.
 *
 * The sheet comes in either form a server answers (`ServedPriceSheet`): in
 * stored prices, or, where the deployment hides its provider details, in
 * charged prices. The screen reads which from the answer.
 */

export const priceSheetKeys = {
  all: ["admin", "price-sheet"] as const,
  sheet: ["admin", "price-sheet", "sheet"] as const,
  changes: (identifier: string) => ["admin", "price-sheet", "changes", identifier] as const,
  /** Every typed price of one row that was weighed. */
  prices: (identifier: string) => ["admin", "price-sheet", "price", identifier] as const,
  price: (identifier: string, baseCredits: number) => ["admin", "price-sheet", "price", identifier, baseCredits] as const,
}

/** How many changes one page of a price's history holds. */
export const CHANGES_PAGE_SIZE = 50

export const priceSheetOn = (): boolean => hasAdmin() && hasCredits()

async function send(url: string, tried: Words, init: RequestInit = {}): Promise<Response> {
  const headers = { ...(await getAuthHeaders()), ...(init.body ? { "Content-Type": "application/json" } : {}) }
  const res = await fetch(url, { ...init, headers })
  if (!res.ok) throw await apiError(res, tried)
  return res
}

const NOT_READ: Words = { en: "Failed to load the price list", he: "לא ניתן לטעון את המחירון." }
const HISTORY_NOT_READ: Words = { en: "Failed to load the price's history", he: "לא ניתן לטעון את ההיסטוריה של המחיר." }

export function usePriceSheet() {
  return useQuery<ServedPriceSheet>({
    queryKey: priceSheetKeys.sheet,
    queryFn: async ({ signal }) => ((await (await send("/v1/admin/model-pricing/sheet", NOT_READ, { signal })).json()) as { data: ServedPriceSheet }).data,
    enabled: priceSheetOn(),
    staleTime: 30_000,
  })
}

const PRICE_NOT_WEIGHED: Words = { en: "Failed to count the plans at this price", he: "לא ניתן לספור את המנויים במחיר הזה." }

/**
 * One price weighed at `baseCredits`, a price being typed: what a run would be
 * charged at it and what each plan's credits would give, as the server prices
 * and counts them (the screen marks nothing up itself). Nothing is saved by
 * asking. `on` false asks nothing (the price in the box is the saved one, which
 * the sheet already counts). While another price is asked, the answer for the
 * one before stays as `data`: its `baseCredits` says which price it is for.
 */
export function useOpenPrice(identifier: string, baseCredits: number, on: boolean) {
  return useQuery<OpenPrice>({
    queryKey: priceSheetKeys.price(identifier, baseCredits),
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ identifier, baseCredits: String(baseCredits) })
      return ((await (await send(`/v1/admin/model-pricing/sheet/price?${params}`, PRICE_NOT_WEIGHED, { signal })).json()) as { data: OpenPrice }).data
    },
    enabled: priceSheetOn() && on && identifier.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
}

/** One price's history, newest first, a page at a time. */
export function usePriceChanges(identifier: string) {
  return useInfiniteQuery({
    queryKey: priceSheetKeys.changes(identifier),
    queryFn: async ({ pageParam, signal }): Promise<PriceChangesPage> => {
      const params = new URLSearchParams({ identifier, limit: String(CHANGES_PAGE_SIZE) })
      if (pageParam) params.set("cursor", pageParam)
      const res = await send(`/v1/admin/model-pricing/changes?${params}`, HISTORY_NOT_READ, { signal })
      const body = (await res.json()) as { data?: PriceChangesPage["data"]; next?: string | null }
      return { data: body.data ?? [], next: body.next ?? null }
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: priceSheetOn() && identifier.length > 0,
    staleTime: 15_000,
    // A database without the history answers 503: asking again will not change that.
    retry: false,
  })
}

/** After any write: the sheet, the price's history, what was weighed for it as typed and the Models table are read again. Settles when they are. */
function useRefreshAfterWrite(): (identifier: string) => Promise<void> {
  const client = useQueryClient()
  return async (identifier) => {
    await Promise.all([
      client.invalidateQueries({ queryKey: priceSheetKeys.sheet }),
      client.invalidateQueries({ queryKey: priceSheetKeys.changes(identifier) }),
      client.invalidateQueries({ queryKey: priceSheetKeys.prices(identifier) }),
      client.invalidateQueries({ queryKey: queryKeys.admin.models() }),
    ])
  }
}

const pricingPath = (identifier: string): string => `/v1/admin/models/${encodeURIComponent(identifier)}/pricing`

/** Saves a price as typed. A save that changes it locks it against later updates of the platform. */
export function useSavePrice() {
  const refresh = useRefreshAfterWrite()
  return useMutation({
    mutationFn: async (p: { readonly identifier: string; readonly creditCost: number }): Promise<PriceListRowWritten> => {
      const res = await send(pricingPath(p.identifier), { en: "Failed to save the price", he: "השמירה לא הצליחה." }, {
        method: "PUT",
        body: JSON.stringify({ creditCost: p.creditCost }),
      })
      return (await res.json()) as PriceListRowWritten
    },
    onError: saidOnScreen,
    onSettled: (_data, _error, p) => refresh(p.identifier),
  })
}

/**
 * Undoes one recorded change (recorded as an undo of it).
 *
 * With `ifCurrentCredits` (the price the screen shows): the price alone goes
 * back to what it was before the change, and only while the price is still that
 * one; when it is not, nothing is written (`nothing`, with `kept`) and the row
 * is answered as it is now. Without it: what the change moved goes back, but
 * for the columns changed again since (`kept`). Either way a row deleted since
 * is created again (`recreated`), and a change with nothing to put back says
 * so (`nothing`).
 */
export function useRevertChange() {
  const refresh = useRefreshAfterWrite()
  return useMutation({
    mutationFn: async (p: { readonly identifier: string; readonly changeId: string; readonly ifCurrentCredits?: number }): Promise<PriceRevertOutcome> => {
      const res = await send(`/v1/admin/model-pricing/changes/${encodeURIComponent(p.changeId)}/revert`, { en: "Failed to undo the change", he: "ההחזרה לא הצליחה." }, {
        method: "POST",
        body: JSON.stringify(p.ifCurrentCredits === undefined ? {} : { scope: "price", ifCurrentCredits: p.ifCurrentCredits }),
      })
      const body = (await res.json()) as { data?: PriceListRowWritten | null; outcome?: unknown; kept?: unknown }
      const outcome = body.outcome === "recreated" || body.outcome === "exists" || body.outcome === "nothing" ? body.outcome : "reverted"
      const kept = Array.isArray(body.kept) ? body.kept.filter((k): k is string => typeof k === "string") : []
      return { row: body.data ?? null, outcome, kept }
    },
    onError: saidOnScreen,
    onSettled: (_data, _error, p) => refresh(p.identifier),
  })
}

/** Clears the lock and returns the row to the price the system sets; a row the system sets no price for keeps its price. */
export function useFollowSeeded() {
  const refresh = useRefreshAfterWrite()
  return useMutation({
    mutationFn: async (p: { readonly identifier: string }): Promise<{ readonly row: PriceListRowWritten; readonly seededCredits: number | null }> => {
      const res = await send(`${pricingPath(p.identifier)}/follow-seeded`, { en: "Failed to go back to the system's price", he: "החזרה למחיר של המערכת לא הצליחה." }, {
        method: "POST",
        body: JSON.stringify({}),
      })
      const body = (await res.json()) as { data: PriceListRowWritten; seededCredits?: number | null }
      return { row: body.data, seededCredits: body.seededCredits ?? null }
    },
    onError: saidOnScreen,
    onSettled: (_data, _error, p) => refresh(p.identifier),
  })
}
