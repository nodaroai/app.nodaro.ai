/**
 * An estimate's refusal: the run it prices would be refused, so the estimate
 * is refused too, saying why — never a price for a run that cannot happen,
 * never a 500. Two errors, the set `POST /v1/credits/estimate-workflow`
 * answers:
 *
 *   - a metered LLM model with no price on its lane (`llm_model_unpriced`,
 *     R49 — `llm-unpriced-refusal.ts`);
 *   - a routed video request its model's route cannot take
 *     (`route_cannot_take_request` — `video-route-refusal.ts`), which a run
 *     estimate throws for what the node's own settings decide (a routed model
 *     at Auto length, an edit clip shorter than an edit takes).
 *
 * Every caller of a workflow or node estimate answers them through this
 * module, in one of two ways (`__tests__/estimate-refusal-sites.test.ts`
 * fails a call site that does neither):
 *
 *   - an estimate, a quote, or a check that guards a run:
 *     `replyIfEstimateRefused` — the refusal's own status and body (400 for
 *     the unpriced model; 422, or 503 when the model cannot run at all, for
 *     the route);
 *   - a surface that describes a workflow and shows its price beside it (a
 *     shared page, the API schema): `describeEstimate` — the surface is served
 *     without the price, and a field says why (`UnpricedEstimate`); the run is
 *     what is refused.
 *
 * Core: both errors are recognised by their names, so nothing here imports
 * `ee/` statically.
 */
import type { FastifyReply } from "fastify"
import { isLlmUnpricedError, llmUnpricedMessage, replyIfLlmUnpriced } from "./llm-unpriced-refusal.js"
import {
  ROUTE_CANNOT_TAKE_REQUEST,
  isRouteCannotTakeRequestError,
  replyIfRouteRefused,
  type RouteRefusalReason,
} from "./video-route-refusal.js"

/** Whether `err` is an estimate's refusal (the two errors above), as opposed to a failure. */
export function isEstimateRefusal(err: unknown): boolean {
  return isLlmUnpricedError(err) || isRouteCannotTakeRequestError(err)
}

/**
 * Answer an estimate's refusal as its run would be refused (the set and the
 * bodies `POST /v1/credits/estimate-workflow` answers); false (nothing sent)
 * for any other error. `routeName` names the surface in the server log.
 */
export async function replyIfEstimateRefused(reply: FastifyReply, err: unknown, routeName: string): Promise<boolean> {
  if (await replyIfLlmUnpriced(reply, err)) return true
  return replyIfRouteRefused(reply, err, routeName)
}

/** Why a described surface carries no price: the refusal its run would get, in the run's own words. */
export type UnpricedEstimate =
  | { readonly reason: "llm_model_unpriced"; readonly modelId: string; readonly message: string }
  | {
      readonly reason: typeof ROUTE_CANNOT_TAKE_REQUEST
      /** The route refusal's reason, as `error.reason` of the run's own refusal says it. */
      readonly refusal: RouteRefusalReason
      /** The price id the request was priced under, as the run's refusal names it. */
      readonly identifier: string
      readonly message: string
    }

/** The "no price" an estimate's refusal leaves on a described surface; null for any other error. */
export async function unpricedEstimateOf(err: unknown, routeName: string): Promise<UnpricedEstimate | null> {
  if (isLlmUnpricedError(err)) return { reason: "llm_model_unpriced", modelId: err.modelId, message: await llmUnpricedMessage(err) }
  if (isRouteCannotTakeRequestError(err)) {
    // What the answer leaves out (the decision's reason, the route's code) stays in the log.
    console.warn(`[video-route] ${routeName}: no price — "${err.priceId}" refused (${err.reason}${err.internalWhy ? `; ${err.internalWhy}` : ""})`)
    return { reason: ROUTE_CANNOT_TAKE_REQUEST, refusal: err.reason, identifier: err.priceId, message: err.message }
  }
  return null
}

/**
 * A described surface's price: the estimate, or — when the estimate is
 * refused — why there is none, so the surface is still served. Any other
 * error is thrown, as before.
 */
export async function describeEstimate<T>(
  estimate: () => Promise<T>,
  routeName: string,
): Promise<{ readonly estimate: T; readonly unpriced?: undefined } | { readonly estimate?: undefined; readonly unpriced: UnpricedEstimate }> {
  try {
    return { estimate: await estimate() }
  } catch (err) {
    const unpriced = await unpricedEstimateOf(err, routeName)
    if (!unpriced) throw err
    return { unpriced }
  }
}
