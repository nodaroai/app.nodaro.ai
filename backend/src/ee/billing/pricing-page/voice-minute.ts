/**
 * A voice model priced by length, as the pricing page shows it: per minute of
 * voice (decided on 6 December 2026). A run is charged by the characters it is
 * sent (every started 100, at least 8 hundreds); a minute is
 * `PRICING_PAGE_VOICE_CHARS_PER_MINUTE` characters (1,000: more than the
 * script estimate's 720, so the page never states a minute cheaper than one
 * really is), and its price is exactly what a request of that many characters
 * is charged: its whole-request quote, read from the one speech pricing reader
 * (`speechRequestQuote`, lib/speech-credits.ts), the id
 * `GET /v1/credits/model-cost` prices such a request at. The row keeps its
 * rate's price id, so a saved card row naming it stays valid.
 */
import { PRICING_PAGE_VOICE_CHARS_PER_MINUTE, type PricingPageUnit } from "@nodaro/shared/pricing-page"
import { speechRequestQuote } from "../../../lib/speech-credits.js"

/** The unit of a voice row shown per minute: a minute, estimated from characters. */
export const VOICE_MINUTE_UNIT = {
  kind: "minutes",
  per: 1,
  estimate: { from: "characters", charactersPerMinute: PRICING_PAGE_VOICE_CHARS_PER_MINUTE },
} as const satisfies PricingPageUnit

/**
 * The id a minute of `modelId`'s voice is charged under, where `priceId` is the
 * model's own rate in characters: a whole request of
 * {@link PRICING_PAGE_VOICE_CHARS_PER_MINUTE} characters. Null for any other row, and for a
 * model that is not a speech model (no request of it is priced so).
 */
export function voiceMinuteQuoteId(modelId: string, priceId: string, unit: PricingPageUnit): string | null {
  if (unit.kind !== "characters") return null
  const quote = speechRequestQuote(modelId, PRICING_PAGE_VOICE_CHARS_PER_MINUTE)
  return quote && quote.rowId === priceId ? quote.quoteId : null
}
