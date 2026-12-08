/**
 * Admin → Models (the price sheet), as the server answers it. A mirror of
 * backend/src/ee/billing/price-sheet.ts, price-sheet-what.ts and
 * plan-yields.ts (the sheet) and model-pricing-history.ts (the history): keep
 * them in step.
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

/**
 * What a price id prices, as the server reads it from the id's own parts and
 * the model catalog: the model, and the request (a field the id does not fix
 * is null or false).
 */
export interface PriceSheetWhat {
  readonly modelId: string
  /** The model's name as the catalog writes it. */
  readonly modelName: string
  readonly kind: "video" | "image" | "voice" | "music" | "other"
  readonly seconds: number | null
  /** As the model names its sizes: "720p", "1080p", "2K", "4K", "2MP". */
  readonly resolution: string | null
  readonly quality: string | null
  readonly withReference: boolean
  readonly withAudio: boolean
  /** What one price buys: one result, or a unit of a rate. */
  readonly unit: { readonly kind: "result" } | { readonly kind: "characters" | "seconds" | "minutes"; readonly per: number }
  /** Every part of the id was read. */
  readonly clean: boolean
}

export interface PriceSheetRow {
  readonly id: string
  readonly category: string | null
  /** What the id prices; null for an id of no model in the catalog. */
  readonly what: PriceSheetWhat | null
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

/** Words in the admin's two languages, as an installed plugin hands them. */
export interface PriceSheetWords {
  readonly en: string
  readonly he: string
}

/** The tone of a mark an installed plugin hands: drawn red, amber, green or grey. */
export type PriceSheetTone = "bad" | "warn" | "good" | "none"

/** What an installed plugin shows beside one price of the list. Every part is optional. */
export interface PriceSheetLine {
  /** The row's name in each language; absent: the catalog's name. */
  readonly name?: PriceSheetWords
  /** Under the credits in "Customer pays". */
  readonly pays?: PriceSheetWords
  /** By column key: the figure, and a smaller line under it. A column with no entry reads "No data". */
  readonly cells?: Readonly<Record<string, { readonly value: PriceSheetWords; readonly note?: PriceSheetWords }>>
  /** The mark's chip; absent: "No data". */
  readonly mark?: { readonly tone: PriceSheetTone; readonly label: PriceSheetWords }
}

/**
 * What an installed plugin shows beside the list (`beside` of the sheet):
 * words the screen draws as they are handed, never reads. A mirror of
 * `PluginPriceSheetList` in backend/src/lib/private-plugins/types.ts.
 */
export interface PriceSheetBeside {
  /** The columns drawn between "State" and "Mark", in order (at most 4 are drawn). */
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: PriceSheetWords }>
  /** Under the list; `link` is placed at the text's `{link}` mark (an admin path or an https address). */
  readonly note?: { readonly text: PriceSheetWords; readonly link?: { readonly href: string; readonly label: PriceSheetWords } }
  /** The heading of the open price's second section. */
  readonly openTitle: PriceSheetWords
  /** By price id; an id left out reads "No data". */
  readonly lines: Readonly<Record<string, PriceSheetLine>>
}

/**
 * What an installed plugin shows beside the price opened, at the price typed
 * (`open` of the open price). A mirror of `PluginPriceSheetOpen`.
 */
export interface PriceSheetOpen {
  /** Under the section's heading. */
  readonly sub?: PriceSheetWords
  /** Beside the price box, after the unit. */
  readonly pays?: PriceSheetWords
  /** The figure of the "Customer pays" box (the screen adds the credits under it). */
  readonly paysFigure?: PriceSheetWords
  /** The boxes after "Customer pays", in order (at most 3 are drawn). */
  readonly figures: ReadonlyArray<{ readonly label: PriceSheetWords; readonly value: PriceSheetWords; readonly note?: PriceSheetWords }>
  readonly mark?: { readonly tone: PriceSheetTone; readonly title: PriceSheetWords; readonly text?: PriceSheetWords }
}

export interface PriceSheet {
  readonly plans: readonly PriceSheetPlan[]
  readonly plansFrom: PlansFrom
  readonly rows: readonly PriceSheetRow[]
  /** What an installed plugin shows beside the list; null (or absent, from an older server) where there is none: the screen then shows its own figures. */
  readonly beside?: PriceSheetBeside | null
}

/**
 * One price weighed at a price being typed (`GET /v1/admin/model-pricing/sheet/price`):
 * what a run would be charged at it, and what each plan's credits would give.
 * A mirror of backend/src/ee/billing/price-sheet-read.ts `OpenPrice`.
 */
export interface OpenPrice {
  readonly id: string
  /** The price weighed: the one typed, not the saved one. */
  readonly baseCredits: number
  /** What a run would be charged at it; for a routed model, the route's price whatever is typed; null when it cannot be priced. */
  readonly chargedCredits: number | null
  readonly routed: boolean
  readonly yields: Readonly<Record<string, number | null>>
  /** What an installed plugin shows beside the price at this price; null (or absent) where there is none. */
  readonly open?: PriceSheetOpen | null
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
 * an undo puts back; with `kept`, every part it moved changed again since, or,
 * for an undo of the price alone, the price is no longer the one the screen
 * showed: `row` is then the row as it is now).
 */
export interface PriceRevertOutcome {
  readonly row: PriceListRowWritten | null
  readonly outcome: "reverted" | "recreated" | "exists" | "nothing"
  readonly kept: readonly string[]
}
