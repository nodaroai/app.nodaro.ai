import { LLM_PRICE_KEY_DIRECT, parseLlmPriceKeyModel, type LlmCreditRung } from "@nodaro/shared/llm-models"
import { providerDetailsHidden } from "./provider-details.js"

/**
 * The rungs that price a call by the lane that serves it rather than by its
 * model, each with the rung of the model it serves: `premium-direct` is a
 * premium model served on its maker's own API. A lane is a provider detail, so
 * where those are hidden (lib/provider-details.ts) the admin screens leave these
 * rungs out, and the price ids named for them (`<feature>:premium-direct`), and
 * a served id named for one reads as its model's rung (`priceIdShown`); what a
 * call is charged is unchanged. Migration 947 serves the admin usage read by
 * the same pairs (ee/billing/__tests__/model-pricing-served.test.ts holds the two
 * together). In core so a person's own reads (lib/credit-history.ts) serve ids
 * by the same rule as the admin and billing screens.
 */
const LANE_RUNG_MODEL_RUNGS = { "premium-direct": "premium" } as const satisfies Partial<Record<LlmCreditRung, LlmCreditRung>>

type LaneRung = keyof typeof LANE_RUNG_MODEL_RUNGS

/** Each lane rung, and the rung of the model a call on it runs: what an id named for the lane reads as where provider details are hidden. */
export const PROVIDER_LANE_MODEL_RUNGS: Readonly<Record<LaneRung, LlmCreditRung>> = Object.freeze(LANE_RUNG_MODEL_RUNGS)

const LANE_RUNGS: readonly LaneRung[] = Object.keys(LANE_RUNG_MODEL_RUNGS) as LaneRung[]

/** The lane rungs (the keys of {@link PROVIDER_LANE_MODEL_RUNGS}). */
export const PROVIDER_LANE_RUNGS: readonly LlmCreditRung[] = LANE_RUNGS

/** The lane rung a price id is named for (`<feature>:<lane rung>`), if any. */
function laneRungOf(id: string): LaneRung | undefined {
  return LANE_RUNGS.find((rung) => id.endsWith(`:${rung}`))
}

/**
 * Whether `id` is a metered LLM price key that names the direct lane:
 * `<feature>:<model>:direct` (`llmPriceKey`, @nodaro/shared), which a price
 * surface lists for a call served on the model maker's own API. Never a stored
 * price id: the price list holds no metered key.
 */
function namesDirectLane(id: string): boolean {
  if (!id.endsWith(LLM_PRICE_KEY_DIRECT)) return false
  const head = id.slice(0, -LLM_PRICE_KEY_DIRECT.length)
  const at = head.lastIndexOf(":")
  return at > 0 && parseLlmPriceKeyModel(`${head.slice(at + 1)}${LLM_PRICE_KEY_DIRECT}`)?.lane === "direct"
}

/**
 * Whether a price id is named for a lane: a lane rung's (`<feature>:premium-direct`),
 * or a metered LLM price key on the direct lane (`<feature>:<model>:direct`).
 * Left out of the price lists where provider details are hidden.
 */
export function priceIdNamesLane(id: string): boolean {
  return laneRungOf(id) !== undefined || namesDirectLane(id)
}

/**
 * A price id as served. Where provider details are hidden, one named for a lane
 * reads as the id of the same call with no lane named: a lane rung's as its
 * model's rung (`<feature>:premium-direct` → `<feature>:premium`, as migration
 * 947 serves the admin usage read, get_admin_usage_logs), and a metered key on
 * the direct lane as the id the call is charged under (`<feature>:<model>:direct`
 * → `<feature>:<model>`, llmChargeId: a usage row never holds the lane's key, so
 * the database read needs no such rule). The id itself where the details are
 * shown, and for every id not named for a lane.
 */
export function priceIdShown(id: string): string {
  if (!providerDetailsHidden()) return id
  const rung = laneRungOf(id)
  if (rung !== undefined) return `${id.slice(0, -rung.length)}${PROVIDER_LANE_MODEL_RUNGS[rung]}`
  return namesDirectLane(id) ? id.slice(0, -LLM_PRICE_KEY_DIRECT.length) : id
}

/**
 * A PostgREST `like` pattern for each lane rung's price id, for a list query of
 * the price list that leaves the ids named for a lane out: the only such ids it
 * stores (it holds no metered key, `namesDirectLane`).
 */
export const LANE_PRICE_ID_PATTERNS: readonly string[] = LANE_RUNGS.map((rung) => `%:${rung}`)
