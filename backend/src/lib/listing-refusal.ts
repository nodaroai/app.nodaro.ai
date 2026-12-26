/**
 * A listing refused rather than priced (a publish, a republish, a listing backfill): a metered LLM
 * model with no price (`llm_model_unpriced`, R49 — `llm-unpriced-refusal.ts`), or a UGC video whose
 * estimate failed for the saved settings or a choice the app's user can make
 * (`ugc_listing_unpriced`, `ee/billing/ugc-listing-unpriced.ts`), or a video node whose model's selected
 * route cannot take its request (`route_cannot_take_request`, `video-route-refusal.ts`) — never listed as free;
 * or a listing with a figure past what a listed price can be stored at (`listing_price_too_large`,
 * `listing-price-limit.ts`) — never a database error at the write; or a listing with a freely typed
 * model and more combinations than can be priced exactly (`listing_too_many_choices`,
 * `listing-too-many-choices.ts`) — never an "up to" that could be below a run.
 *
 * Core: the errors are recognised by their names (core never imports `ee/` statically).
 */
import type { FastifyReply } from "fastify"
import { replyIfEstimateRefused } from "./estimate-refusal.js"
import { isLlmUnpricedError } from "./llm-unpriced-refusal.js"
import { isRouteCannotTakeRequestError } from "./video-route-refusal.js"
import { ListingPriceTooLargeError } from "./listing-price-limit.js"
import { ListingTooManyChoicesError } from "./listing-too-many-choices.js"

/** The listing's refusal of a UGC video it could not price, recognised without importing `ee/`. */
export interface UgcListingUnpricedError extends Error {
  readonly code: "ugc_listing_unpriced"
  /** The choice that could not be priced, in words. */
  readonly choice: string
}

export function isUgcListingUnpricedError(err: unknown): err is UgcListingUnpricedError {
  return err instanceof Error && err.name === "UgcListingUnpricedError"
}

/** The listing's refusal of a price past what its columns hold (`listing-price-limit.ts`). */
export function isListingPriceTooLargeError(err: unknown): err is ListingPriceTooLargeError {
  return err instanceof ListingPriceTooLargeError
}

/** The listing's refusal of more choices than it can price exactly (`listing-too-many-choices.ts`). */
export function isListingTooManyChoicesError(err: unknown): err is ListingTooManyChoicesError {
  return err instanceof ListingTooManyChoicesError
}

/**
 * Answer a listing's refusal: an unpriced LLM model's 400, a listed price past its columns' limit
 * (`400 validation_error`, `reason: "listing_price_too_large"`, worded as the unpriced model's), more choices than can be priced exactly
 * (`400 validation_error`, `reason: "listing_too_many_choices"`, with `counted` and `maxCombinations`), a routed video request's
 * `route_cannot_take_request` (422, or 503 when the model cannot run at all), or `503 ugc_listing_unpriced`
 * for a UGC video whose estimate failed (`{ error: { code, reason, choice, message } }` — try again). False
 * (nothing sent) for any other error.
 */
export async function replyIfListingRefused(reply: FastifyReply, err: unknown): Promise<boolean> {
  // An estimate's refusal (lib/estimate-refusal.ts): an unpriced LLM model, or a video node whose model's
  // selected route cannot take its request for the saved settings or for any choice the app's user can make
  // (never listed without that choice: an "up to" that left it out could be charged above if it ran later).
  if (await replyIfEstimateRefused(reply, err, "listing")) return true
  if (isListingPriceTooLargeError(err)) {
    reply.status(400).send({ error: { code: "validation_error", reason: err.code, maxCredits: err.maxCredits, message: err.message } })
    return true
  }
  if (isListingTooManyChoicesError(err)) {
    reply.status(400).send({ error: { code: "validation_error", reason: err.code, counted: err.counted, maxCombinations: err.maxCombinations, message: err.message } })
    return true
  }
  if (!isUgcListingUnpricedError(err)) return false
  // `reason` names it as the unpriced-model refusal names its own, for a client keyed on `error.reason`.
  reply.status(503).send({ error: { code: err.code, reason: err.code, choice: err.choice, message: err.message } })
  return true
}

/** Why a backfill leaves a row as stored (a listing refusal), or null when `err` is not one. */
export function listingRefusalSkip(err: unknown): string | null {
  if (isLlmUnpricedError(err)) return `llm_model_unpriced: ${err.modelId}`
  if (isUgcListingUnpricedError(err)) return `ugc_listing_unpriced: ${err.choice}`
  if (isListingPriceTooLargeError(err)) return `${err.code}: more than ${err.maxCredits} credits`
  if (isListingTooManyChoicesError(err)) return `${err.code}: a freely typed model with more than ${err.maxCombinations} combinations${err.counted === "offered" ? " of the other settings" : " in all"}`
  if (isRouteCannotTakeRequestError(err)) return `${err.code}: ${err.reason} (${err.priceId})`
  return null
}
