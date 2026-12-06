/**
 * How long credits bought separately (a pack, a custom amount, an automatic
 * top-up) stay valid: this many days from the purchase.
 *
 * The database is what applies it: every function that writes a top-up grant
 * sets the grant's expiry to the purchase time plus this interval (migration
 * 906). This constant is what the platform STATES (the pricing page's facts),
 * and `__tests__/topup-validity-days.test.ts` holds it to the interval those
 * functions write as the database runs them, so the two cannot drift.
 */
export const TOPUP_VALIDITY_DAYS = 90
