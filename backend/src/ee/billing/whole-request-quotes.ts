/**
 * Whole-request price ids — ids that name the price of ONE request, priced
 * from the rows that request's own route reserves from, never a row of their
 * own.
 *
 * Every such request is charged as a whole: its base is computed from its
 * rows (summed, multiplied, rounded) and the total is marked up ONCE at the
 * route's identifier. A client that adds up served (already marked-up,
 * already rounded) prices cannot reach that figure, so the price lookups —
 * `getModelCreditBaseCost` (the single GET, `CreditsService.getModelCreditCost`)
 * and `getChargedPriceTable().base` (the batch endpoint, the run estimates) —
 * answer these ids through this ONE registry, with the route's own pricing
 * function. The kinds today:
 *
 *   - `<rateId>:<units>u`: N units of a per-unit rate, a speech request's
 *     quote included — lib/unit-quote-rates.ts;
 *   - `<provider>:<res>:sent-<S>s:added-<A>s` on a provider priced on a rate
 *     row by the seconds it sends: that row at the units the run is charged
 *     (lib/unit-quote-rates.ts `pricedExtendRunQuote`). Where the model's
 *     price is another provider's, the listing answers both kinds first
 *     (video-route-listing.ts `routedListedPrice`);
 *   - `voice-changer-pro:<slots>`: a whole Voice Changer Pro convert, priced by
 *     `priceVoiceChangerProFromUnits` — the function the convert route's
 *     reservation prices through (`computeVoiceChangerProPricing`);
 *   - `voice-changer-pro-analyze:<seconds>s`: a Voice Changer Pro analyze of a
 *     clip that long, priced by `priceVoiceChangerProAnalyze` — the function
 *     the analyze route's reservation prices through
 *     (`computeVoiceChangerProAnalyzePricing`);
 *   - `gemini-omni-flash-1-2-extend:<res>:sent-<S>s:added-<A>s`: a whole
 *     Gemini Omni Flash 1.2 Extend run, priced from its two rows by
 *     `geminiOmniExtendQuoteBase` — the rule its hold reads (decided 2026-11-17).
 *
 * The id is marked up at `priceMarginKey(id)` (lib/speech-credits.ts): the id
 * the request's guard marks up at.
 */
import { smartAnalysisSpan, parseVoiceChangerProAnalyzeQuoteCreditId, parseVoiceChangerProQuoteCreditId, type VoiceChangerProQuoteCreditIdParts } from "@nodaro/shared/credits"
import { speechLengthPricingEnabled } from "../../lib/config.js"
import { parseQuoteCreditId, quoteBaseCredits } from "../../lib/unit-quote-rates.js"
import {
  GEMINI_OMNI_EXTEND_SOURCE_CREDIT_ID,
  geminiOmniExtendAddedCreditId,
  geminiOmniExtendQuoteBase,
  pricedGeminiOmniExtendQuote,
} from "@nodaro/render-rules"
import {
  VOICE_CHANGER_PRO_ANALYZE_MODEL,
  VOICE_CHANGER_PRO_MINUTE_MODEL,
  VOICE_CHANGER_PRO_UNIT_ROWS,
  priceVoiceChangerProAnalyze,
  priceVoiceChangerProFromUnits,
  voiceChangerProUnitKeys,
  type VoiceChangerProUnits,
} from "./voice-changer-pro-pricing.js"

/** A whole-request price id, read: the rows it is priced from and the price. */
export interface WholeRequestQuote {
  /** Every row the price reads — a lookup reads each through its own row reader first. */
  readonly rows: readonly string[]
  /** The row whose switches (enabled, tier restriction) the quote carries: the id the request's guard checks. */
  readonly gateRow: string
  /** BASE credits from the rows, or undefined when a row is priced nowhere. */
  base(rowOf: (id: string) => number | undefined): number | undefined
}

/**
 * The most changed speakers a convert prices — the convert route's speaker
 * cap (the Voice Changer Pro plugin's `VOICE_RECAST_SPEAKER_CAP`); a quote
 * naming more lands in `missing`.
 */
export const VOICE_CHANGER_PRO_QUOTE_MAX_SLOTS = 8
/** The longest stem a quote prices: an hour, far past any convertible clip. */
export const VOICE_CHANGER_PRO_QUOTE_MAX_STS_SECONDS = 3600
/** The most transcript characters a quote prices for one Re-speak slot (before a translated slot's allowance): far past an hour of speech. */
export const VOICE_CHANGER_PRO_QUOTE_MAX_RESPEAK_CHARS = 200_000

/** The convert's pricing inputs of a `voice-changer-pro:<slots>` id the server prices, or undefined (out of range). */
export function parsePricedVoiceChangerProQuote(id: string): VoiceChangerProQuoteCreditIdParts | undefined {
  const parts = parseVoiceChangerProQuoteCreditId(id)
  if (!parts) return undefined
  if (parts.stsSlotSeconds.length + parts.respeakChars.length > VOICE_CHANGER_PRO_QUOTE_MAX_SLOTS) return undefined
  if (parts.stsSlotSeconds.some((s) => s !== null && s > VOICE_CHANGER_PRO_QUOTE_MAX_STS_SECONDS)) return undefined
  if (parts.respeakChars.some((c) => c !== null && c > VOICE_CHANGER_PRO_QUOTE_MAX_RESPEAK_CHARS)) return undefined
  return parts
}

function voiceChangerProQuote(parts: VoiceChangerProQuoteCreditIdParts): WholeRequestQuote {
  const lengthPricing = speechLengthPricingEnabled()
  const keys = voiceChangerProUnitKeys(lengthPricing)
  return {
    rows: keys.map((k) => VOICE_CHANGER_PRO_UNIT_ROWS[k]),
    gateRow: VOICE_CHANGER_PRO_MINUTE_MODEL,
    base: (rowOf) => {
      const units: Partial<Record<keyof VoiceChangerProUnits, number>> = {}
      for (const k of keys) {
        const row = rowOf(VOICE_CHANGER_PRO_UNIT_ROWS[k])
        if (row === undefined) return undefined
        units[k] = row
      }
      // Each Re-speak slot on its engine (an unnamed one is the default, v3 —
      // what the convert route reserves a slot sent without one at), a
      // translated one on its reserved characters: exactly the arguments the
      // convert route's reservation passes, so the quote is that charge.
      return priceVoiceChangerProFromUnits(
        { minute: units.minute!, respeak: units.respeak!, v3: units.v3, v4: units.v4 },
        lengthPricing,
        {
          stsSlotSeconds: parts.stsSlotSeconds,
          respeakChars: parts.respeakChars,
          respeakEngines: parts.respeakEngines,
          respeakTranslated: parts.respeakTranslated,
        },
      ).reserveBase
    },
  }
}

/** The longest clip an analyze quote prices: four hours, far past any clip sent for detection. */
export const VOICE_CHANGER_PRO_ANALYZE_QUOTE_MAX_SECONDS = 14_400

/** The clip's seconds of a `voice-changer-pro-analyze:<seconds>s` id the server prices, or undefined (out of range). */
export function parsePricedVoiceChangerProAnalyzeQuote(id: string): number | undefined {
  const seconds = parseVoiceChangerProAnalyzeQuoteCreditId(id)
  return seconds !== undefined && seconds <= VOICE_CHANGER_PRO_ANALYZE_QUOTE_MAX_SECONDS ? seconds : undefined
}

/** The whole-request quote `id` names, or undefined for every other id. */
export function wholeRequestQuoteOf(id: string): WholeRequestQuote | undefined {
  const smart = smartAnalysisSpan(id)
  if (smart) return smart
  const rate = parseQuoteCreditId(id)
  if (rate) {
    return {
      rows: [rate.rateId],
      gateRow: rate.rateId,
      base: (rowOf) => {
        const unit = rowOf(rate.rateId)
        return unit === undefined ? undefined : quoteBaseCredits(unit, rate.units, rate.rowUnits)
      },
    }
  }
  const convert = parsePricedVoiceChangerProQuote(id)
  if (convert) return voiceChangerProQuote(convert)
  const analyzeSec = parsePricedVoiceChangerProAnalyzeQuote(id)
  if (analyzeSec !== undefined) {
    return {
      rows: [VOICE_CHANGER_PRO_ANALYZE_MODEL],
      gateRow: VOICE_CHANGER_PRO_ANALYZE_MODEL,
      // The reservation of a clip whose length was read: the measured length at the per-minute row, never below the minimum.
      base: (rowOf) => {
        const unit = rowOf(VOICE_CHANGER_PRO_ANALYZE_MODEL)
        return unit === undefined ? undefined : priceVoiceChangerProAnalyze(unit, analyzeSec).reserveBase
      },
    }
  }
  const extend = pricedGeminiOmniExtendQuote(id)
  if (extend) {
    const added = geminiOmniExtendAddedCreditId(extend.resolution)
    return {
      rows: [GEMINI_OMNI_EXTEND_SOURCE_CREDIT_ID, added],
      // The id the route's guard and a workflow run hold the run at.
      gateRow: added,
      base: (rowOf) => geminiOmniExtendQuoteBase(extend, rowOf),
    }
  }
  return undefined
}
