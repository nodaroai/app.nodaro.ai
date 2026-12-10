// @registry-enumerates prices the model identifier it is given by getModelCreditBaseCost — a credit id, not a node type, so not a @registry-lookup
import { hasCredits } from "./config.js"

/**
 * Base (pre-markup) credit cost of a priced identifier — the admin-editable
 * `model_pricing` row, else the static table — for a core route that settles
 * a count-based reservation (`commitJobCredits(..., baseActual, true)`).
 * Core-safe: `ee/` is reached by dynamic import, exactly like the commit /
 * refund helpers in credits-job-lifecycle.ts. 0 when credits are off.
 */
export async function baseCreditCostFor(modelIdentifier: string): Promise<number> {
  if (!hasCredits()) return 0
  const { getModelCreditBaseCost } = await import("../ee/billing/credits.js")
  return (await getModelCreditBaseCost(modelIdentifier)).creditCost
}

/** Below any real fraction of a credit, above a product's binary noise. */
const FLOAT_NOISE_CREDITS = 1e-9

/**
 * The base of `units` of a rate whose row is `unitBase`: rounded up once, as a
 * route reserves it. `rowUnits` is how many units one row prices — 10 for a
 * speech model's per-1,000-characters row read in started hundreds
 * (`speechRowUnits`, @nodaro/shared) — computed in whole numbers then.
 */
export function quoteBaseCredits(unitBase: number, units: number, rowUnits: number = 1): number {
  const exact = rowUnits === 1 ? unitBase * units : (unitBase * units) / rowUnits
  // Binary noise (100 × 2.2 = 220.00000000000003) must not round up a whole
  // credit: the product is ceiled as written, as docs-pricing.ts ceils it.
  return Math.ceil(exact - FLOAT_NOISE_CREDITS)
}

/**
 * What a run of `units` of a per-unit rate is CHARGED, before the markup: the
 * rate's row — `model_pricing`, else `STATIC_CREDIT_COSTS`, read through
 * `getModelCreditBaseCost`, the lookup that prices the run's whole-run quote
 * id (`<rateId>:<units>u`, lib/unit-quote-rates.ts) — times the units, rounded
 * up once ({@link quoteBaseCredits}). Every lane that charges such a run
 * reserves through this (the routes' guards, the workflow run's overrides), so
 * an administrator's retune of a rate's row moves the charge and the quote
 * together. Never a code constant: a rate priced nowhere throws
 * `PriceNotConfiguredError`, as its quote does. 0 when credits are off.
 */
export async function unitRateBaseCredits(rateId: string, units: number): Promise<number> {
  return (await unitRatePrice(rateId, units)).baseCredits
}

/** A per-unit rate's one-unit row and the base of `units` of it, from ONE read. */
export interface UnitRatePrice {
  /** The rate's row (pre-markup, per unit) — what a job stamps so its commit prices at the reserve's rate. */
  readonly unitBaseCredits: number
  /** `units` of it, rounded up once ({@link quoteBaseCredits}) — what the run reserves before the markup. */
  readonly baseCredits: number
}

/**
 * {@link unitRateBaseCredits} with the row it read: one lookup through
 * `getModelCreditBaseCost` (the whole-run quote's), so a lane that also stamps
 * the per-unit rate for a later commit (Speaker View) stamps the rate its
 * reserve used. The cloud plugin reads it through `tk.http.unitRatePrice`.
 */
export async function unitRatePrice(rateId: string, units: number): Promise<UnitRatePrice> {
  const unitBaseCredits = await baseCreditCostFor(rateId)
  return { unitBaseCredits, baseCredits: quoteBaseCredits(unitBaseCredits, units) }
}
