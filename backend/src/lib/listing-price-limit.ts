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

/**
 * What lifts the price past the limit: the workflow's own estimate (`"estimate"`),
 * or the creator's fee on an estimate that fits (`"fee"`). It words the message only.
 */
export type ListingPriceTooLargeCause = "estimate" | "fee"

const LIMIT_IN_WORDS = `${MAX_CREDIT_COST.toLocaleString("en-US")} credits, the most a price can be`
const RUN_FEWER_TIMES = "its nodes run fewer times (fewer list items, layers or objects)"

function tooLargeMessage(liftedBy: ListingPriceTooLargeCause): string {
  return liftedBy === "fee"
    ? `The creator's fee lifts this workflow's listed price past ${LIMIT_IN_WORDS}, so it cannot be listed at that fee. Lower the fee, or make ${RUN_FEWER_TIMES}.`
    : `This workflow's listed price would be more than ${LIMIT_IN_WORDS}, so it cannot be published. Make ${RUN_FEWER_TIMES}.`
}

export class ListingPriceTooLargeError extends Error {
  readonly code = "listing_price_too_large" as const
  /** The most a listed price may be, in credits. */
  readonly maxCredits = MAX_CREDIT_COST

  /** What lifts the price past the limit (it words the message). */
  readonly liftedBy: ListingPriceTooLargeCause

  constructor(liftedBy: ListingPriceTooLargeCause = "estimate") {
    super(tooLargeMessage(liftedBy))
    this.liftedBy = liftedBy
    this.name = "ListingPriceTooLargeError"
  }
}

/**
 * Whether any figure cannot be stored as a price: past what a price column holds, or not a finite
 * number at all (NaN, ±Infinity: a write would store it as nothing). A missing figure (null,
 * undefined) and a column that is not a figure (the estimate flag) are none.
 */
function aboveCreditLimit(figures: ReadonlyArray<unknown>): boolean {
  return figures.some((credits) => typeof credits === "number" && !(Number.isFinite(credits) && credits <= MAX_CREDIT_COST))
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
 * The estimate these columns come from already fits, so the refusal names the fee.
 */
export function listedColumnsRefusal(columns: Readonly<Record<string, unknown>>): ListingPriceTooLargeError | null {
  return aboveCreditLimit(Object.values(columns)) ? new ListingPriceTooLargeError("fee") : null
}

/**
 * The columns as given, or `ListingPriceTooLargeError` thrown when `listedColumnsRefusal` refuses
 * them: for a caller that prices inside a guarded step (a listing backfill's skip wrapper).
 */
export function refuseListedColumnsAboveCreditLimit<T extends Readonly<Record<string, unknown>>>(columns: T): T {
  const refusal = listedColumnsRefusal(columns)
  if (refusal) throw refusal
  return columns
}
