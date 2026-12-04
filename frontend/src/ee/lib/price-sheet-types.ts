/**
 * Admin → Models (the price sheet), as the server answers it. A mirror of
 * backend/src/ee/billing/price-sheet.ts and plan-yields.ts (the sheet) and
 * model-pricing-history.ts (the history): keep them in step.
 *
 * Every price here is in credits. `baseCredits`, `seededBaseCredits` and
 * `floorCredits` are the price as an admin edits it; `chargedCredits` is what a
 * run is charged for it, as the Run button shows.
 */

/** A paid plan and the credits it grants each month. */
export interface PriceSheetPlan {
  readonly id: string
  readonly name: string
  readonly monthlyCredits: number
}

/** Where the plans were read from: the plans on sale, or the plan tiers' own credits. */
export type PlansFrom = "on-sale" | "tiers"

export interface PriceSheetRow {
  readonly id: string
  readonly category: string | null
  readonly isEnabled: boolean
  readonly baseCredits: number
  /** What a run is charged; null when it cannot be priced. For a routed model, the price the route charges. */
  readonly chargedCredits: number | null
  /** The model is on the alternate route: the route sets what is charged, not this row. */
  readonly routed: boolean
  /** For a routed model, the route's price in the same credits as the row's own (what the floor is weighed against); null otherwise. */
  readonly routeBaseCredits: number | null
  /** The price the platform sets for the row, which "follow the seeded price again" returns it to; null when it sets none. */
  readonly seededBaseCredits: number | null
  /** An admin set this price: a later update of the platform leaves it alone. */
  readonly adminLocked: boolean
  /** A reference figure an installed plugin may report for the row; null when none is reported. */
  readonly floorCredits: number | null
  /** By plan id: how many results the plan's monthly credits give at the charged price; null when there is no count. */
  readonly yields: Readonly<Record<string, number | null>>
}

export interface PriceSheet {
  readonly plans: readonly PriceSheetPlan[]
  readonly plansFrom: PlansFrom
  readonly rows: readonly PriceSheetRow[]
}

/** Where a recorded change came from. */
export type PriceChangeSource = "admin" | "revert" | "unlock" | "seed" | "system"

/** One recorded change of a price-list row, as the history stores it. */
export interface PriceChange {
  readonly id: string
  readonly model_identifier: string
  readonly change_kind: "created" | "updated" | "deleted"
  readonly old_credit_cost: number | null
  readonly new_credit_cost: number | null
  readonly old_is_enabled: boolean | null
  readonly new_is_enabled: boolean | null
  readonly old_tier_restriction: string | null
  readonly new_tier_restriction: string | null
  readonly old_admin_locked: boolean | null
  readonly new_admin_locked: boolean | null
  readonly category: string | null
  readonly source: PriceChangeSource
  readonly changed_by: string | null
  readonly reason: string | null
  readonly reverts: string | null
  readonly changed_at: string
}

/** A page of the history, newest first; `next` asks for the page after it. */
export interface PriceChangesPage {
  readonly data: readonly PriceChange[]
  readonly next: string | null
}

/** A row of the price list after a write, as the writes answer it. */
export interface PriceListRowWritten {
  readonly credit_cost?: number
  readonly admin_locked?: boolean
}

/**
 * What an undo did: `reverted` (what the change moved went back, but for
 * `kept`), `recreated` (the row was deleted since, and was created again as it
 * was before the change), `exists` (it was deleted since, and somebody created
 * it again meanwhile: nothing changed) or `nothing` (the change moved nothing
 * an undo puts back; with `kept`, every part it moved changed again since).
 */
export interface PriceRevertOutcome {
  readonly row: PriceListRowWritten | null
  readonly outcome: "reverted" | "recreated" | "exists" | "nothing"
  readonly kept: readonly string[]
}
