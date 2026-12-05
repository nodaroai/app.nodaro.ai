/**
 * Whether the price list (`model_pricing`) changed since this process read it:
 * the check credits.ts's price caches make before trusting what they hold, so
 * a price saved through one process (an admin route, a plugin's save for an
 * admin, the cost-shortfall sweep, a migration, a hand edit) reaches every
 * other process within about a second instead of their 60 s TTL.
 *
 * `model_pricing_version` (migration 901) is one row the database moves on
 * every statement that writes model_pricing, so no writer can forget it. Read
 * as app_settings' version is (lib/row-version.ts): memoized per process for
 * a second, and unreadable (staging ahead of the migration, an error, a hang)
 * means the caches keep their TTL, exactly as before the version existed.
 * Read in the background: a price lookup is answered with the last version
 * known at once, and a stale one is read again behind it (the lookup after
 * that read sees a save made elsewhere). Only the first read, and the one
 * after a save in this process, is waited for.
 */
import { createRowVersion } from "../../lib/row-version.js"

/** The table migration 901 creates. */
export const MODEL_PRICING_VERSION_TABLE = "model_pricing_version"

const modelPricing = createRowVersion({ table: MODEL_PRICING_VERSION_TABLE, logTag: "[model-pricing]", caches: "price caches", readInBackground: true })

/** The current price-list version, or null when it cannot be read. Never throws. */
export async function modelPricingVersion(): Promise<number | null> {
  return modelPricing.version()
}

/** This process wrote the price list: the next check reads the version at once. */
export function forgetModelPricingVersion(): void {
  modelPricing.forget()
}
