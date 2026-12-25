/**
 * A listing (a publish, a republish, a fee change, a listing backfill) with a
 * price past what a listed price can be stored at (`MAX_CREDIT_COST`, the
 * integer columns' own limit): refused, saying so, before anything is written
 * — never a database error at the write (decided 2026-12-24).
 * `lib/listing-refusal.ts` answers it. A run's estimate is not refused: it
 * answers its finite figure, however large.
 *
 * One rule, read at two points: the listing estimate (`refuseListingAboveCreditLimit`,
 * every publish path and backfill lists through it) and the columns an app or
 * component writes once its creator's fee is added (`listedColumnsRefusal`),
 * which can raise a figure the estimate let through.
 */
import { MAX_CREDIT_COST } from "./credit-column-limit.js"

/** A listing's parts, as the listing estimate returns them (structurally: no import of the estimator). */
interface ListingParts {
  readonly preview: number
  readonly final: number
  readonly previewPerMinute: number
  readonly finalPerMinute: number
  readonly previewPerItem?: number
  readonly finalPerItem?: number
}

export class ListingPriceTooLargeError extends Error {
  readonly code = "listing_price_too_large" as const
  /** The most a listed price may be, in credits. */
  readonly maxCredits = MAX_CREDIT_COST

  constructor() {
    super(
      `This workflow's listed price would be more than ${MAX_CREDIT_COST.toLocaleString("en-US")} credits, the most a price can be, so it cannot be published. Make its nodes run fewer times (fewer list items, layers or objects).`,
    )
    this.name = "ListingPriceTooLargeError"
  }
}

/** Whether any figure is past what a price column holds. */
function aboveCreditLimit(figures: ReadonlyArray<number | null | undefined>): boolean {
  return figures.some((credits) => typeof credits === "number" && credits > MAX_CREDIT_COST)
}

/**
 * Every figure a listing stores, from its parts: each part alone (an app's fee
 * base) and the listed totals (the parts added), fixed, per minute and per
 * further item.
 */
function storedFigures(l: ListingParts): number[] {
  const previewPerItem = l.previewPerItem ?? 0
  const finalPerItem = l.finalPerItem ?? 0
  return [
    l.preview, l.final, l.preview + l.final,
    l.previewPerMinute, l.finalPerMinute, l.previewPerMinute + l.finalPerMinute,
    previewPerItem, finalPerItem, previewPerItem + finalPerItem,
  ]
}

/**
 * The listing as given, or `ListingPriceTooLargeError` when any figure it (or
 * its "up to") stores is more than `MAX_CREDIT_COST`. The listing estimate
 * returns through it.
 */
export function refuseListingAboveCreditLimit<T extends ListingParts & { readonly ceiling?: ListingParts }>(listing: T): T {
  if (aboveCreditLimit([...storedFigures(listing), ...(listing.ceiling ? storedFigures(listing.ceiling) : [])])) throw new ListingPriceTooLargeError()
  return listing
}

/**
 * The refusal for the price columns an app or component is about to write
 * (its listed prices with the creator's fee, and their "up to"), or null when
 * every one fits. Read before the first write of a publish or a fee change.
 */
export function listedColumnsRefusal(columns: Readonly<Record<string, number | null | undefined>>): ListingPriceTooLargeError | null {
  return aboveCreditLimit(Object.values(columns)) ? new ListingPriceTooLargeError() : null
}
