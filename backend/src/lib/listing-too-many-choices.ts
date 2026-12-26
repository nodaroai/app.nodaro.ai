/**
 * A listing (a publish, a republish, a listing backfill) whose "up to" cannot
 * be priced exactly: the app's user types a node's model freely, so every
 * combination of the settings the app offers has to be priced under every such
 * model, and there are more combinations than a listing prices
 * (`LISTING_RANGE_MAX_TYPED_COMBINATIONS`, `ee/billing/listing-range.ts`). Refused,
 * saying so, before anything is priced or written (decided 2026-12-25): an "up
 * to" that is not exact there could be below what a run costs.
 * `lib/listing-refusal.ts` answers it. A run's estimate is not refused.
 */
export class ListingTooManyChoicesError extends Error {
  readonly code = "listing_too_many_choices" as const

  constructor(
    /**
     * What is too many: `"all"`, the combinations of the typed models and the other settings the
     * app offers together; `"offered"`, the combinations of those other settings alone.
     */
    readonly counted: "all" | "offered",
    /** The most combinations of that kind a listing with a freely typed model prices. */
    readonly maxCombinations: number,
  ) {
    const most = maxCombinations.toLocaleString("en-US")
    super(
      `This workflow offers too many choices to price, so it cannot be published: its user types a node's model freely, and ${
        counted === "all"
          ? `the models and the other settings it offers make more than ${most} combinations in all`
          : `the other settings it offers make more than ${most} combinations on their own`
      }. Expose fewer settings, restrict their values, or offer the model as a fixed list of choices.`,
    )
    this.name = "ListingTooManyChoicesError"
  }
}
