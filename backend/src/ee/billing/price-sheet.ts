/**
 * The admin price sheet (`GET /v1/admin/model-pricing/sheet`): every row of the
 * price list with what an admin weighs beside its price. Data only; the panel
 * blocks nothing: no figure here ever refuses or changes a save.
 *
 * Per row:
 *   - `what`: what the id prices, read from the id and the model catalog
 *     (price-sheet-what.ts): the model by name and the request (seconds,
 *     size, …) with what one price buys; null for an id of no model there;
 *   - `baseCredits`: the row's price (before markup), as an admin edits it;
 *   - `chargedCredits`: what a run is charged for it, as the Run button: the
 *     row marked up once (`getChargedPriceTable`); for a model the admin put on
 *     the alternate route (`routed`), the price the route charges for the id
 *     (null where the route lists none), never the row's;
 *   - `routed`: the model runs on the alternate route, which sets what is
 *     charged; the row keeps its own price, and saving it is never refused;
 *   - `seededBaseCredits`: the price the platform's own price list seeds the
 *     id with (`STATIC_CREDIT_COSTS`, held to the latest seed migration),
 *     which "follow the seeded price again" returns the row to;
 *   - `adminLocked`: an admin set this price, and a later seed leaves it alone;
 *   - `floorCredits`: a reference figure a loaded plugin may report for the id
 *     (`PluginAlternateRoutesService.priceFloor`), in base credits; null when
 *     none is reported;
 *   - `yields`: per paid plan, how many of this result its monthly credits
 *     give at the charged price (plan-yields.ts).
 */
import { getPluginServices } from "../../lib/private-plugins/services-registry.js"
import type { ChargedPriceTable } from "./credits.js"
import { planYields, type PlanMonthlyCredits } from "./plan-yields.js"
import type { PriceSheetWhat } from "./price-sheet-what.js"

export interface PriceSheetRow {
  readonly id: string
  readonly category: string | null
  /** What the id prices: its model and request; null for an id of no model in the catalog. */
  readonly what: PriceSheetWhat | null
  readonly isEnabled: boolean
  readonly baseCredits: number
  readonly chargedCredits: number | null
  /** The model is on the alternate route: `chargedCredits` is the route's price, not this row's. */
  readonly routed: boolean
  /** For a routed model, the route's price before the deployment's own pricing (what the floor is weighed against); null otherwise. */
  readonly routeBaseCredits: number | null
  readonly seededBaseCredits: number | null
  readonly adminLocked: boolean
  readonly floorCredits: number | null
  readonly yields: Readonly<Record<string, number | null>>
}

/** The figure a loaded plugin reports for `priceId`, or null. Never throws. */
export function priceFloorOf(priceId: string): number | null {
  const service = getPluginServices().alternateRoutes
  if (!service || typeof service.priceFloor !== "function") return null
  try {
    const floor = service.priceFloor(priceId)
    return typeof floor === "number" && Number.isFinite(floor) && floor >= 0 ? floor : null
  } catch {
    return null
  }
}

/**
 * What a run of `id` is charged: for a model on the alternate route the route's
 * price (null where the route lists none for the id); else `base` marked up as
 * a run is. `base` is the row as read now (never a cached copy of it), or a
 * price an admin is typing (price-sheet-read.ts `readOpenPrice`): nothing is
 * saved or cached by asking.
 */
export function chargedOf(prices: ChargedPriceTable, id: string, base: number): { readonly charged: number | null; readonly routed: boolean; readonly routeBase: number | null } {
  if (prices.routes?.(id) === true) {
    const routeBase = prices.base(id)
    return { charged: routeBase === undefined ? null : prices.charge(id, routeBase), routed: true, routeBase: routeBase ?? null }
  }
  return { charged: (prices.unrouted ?? prices).charge(id, base), routed: false, routeBase: null }
}

/**
 * The sheet's rows, from the price list's rows as read (`select("*")`), in
 * their order. `prices` is the charged table as a run is priced, routing
 * included (`getChargedPriceTable()`).
 */
export function priceSheetRows(input: {
  readonly rows: ReadonlyArray<Record<string, unknown>>
  readonly prices: ChargedPriceTable
  readonly seeded: (id: string) => number | undefined
  readonly floor: (id: string) => number | null
  /** What an id prices (`priceSheetWhatOf`). */
  readonly what: (id: string) => PriceSheetWhat | null
  readonly plans: ReadonlyArray<PlanMonthlyCredits>
}): PriceSheetRow[] {
  return input.rows.flatMap((row): PriceSheetRow[] => {
    const id = row.model_identifier
    const base = row.credit_cost
    if (typeof id !== "string" || typeof base !== "number") return []
    const { charged, routed, routeBase } = chargedOf(input.prices, id, base)
    const seeded = input.seeded(id)
    return [{
      id,
      category: typeof row.category === "string" ? row.category : null,
      what: input.what(id),
      isEnabled: row.is_enabled !== false,
      baseCredits: base,
      chargedCredits: charged,
      routed,
      routeBaseCredits: routeBase,
      seededBaseCredits: typeof seeded === "number" ? seeded : null,
      // A database without migration 901 has no lock: nothing is locked there.
      adminLocked: row.admin_locked === true,
      floorCredits: input.floor(id),
      yields: planYields(charged, input.plans),
    }]
  })
}
