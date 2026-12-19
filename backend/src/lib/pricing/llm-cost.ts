/**
 * LLM provider-cost formula — CORE (not ee/): `backend/src/lib/llm-client.ts`
 * needs the real USD cost for internal cost logging regardless of edition,
 * and `ee/billing/credits.ts` needs it to price nodes. (`video-analysis-cost.ts`
 * is gone — that formula moved into the private analysis plugin in 2026-07.) The model-id enum, capabilities, and tier/feature
 * registries stay in `@nodaro/shared` (`llm-models.ts`) — this file holds
 * only the provider-$ per-token rate table and the cost formula derived
 * from it.
 *
 * Moved out of `packages/shared` (published Apache-2.0 on npm — an
 * irrevocable grant) per the 2026-07-06 public-flip IP audit, S5: keep the
 * model-id enum in the shared package; strip provider rates into this file.
 *
 * ─── Derivation notes (gemini-3-flash) ──────────────────────────────────────
 * Rates are pinned to actual provider billing. Video ingestion bills at the
 * SAME per-token rate as text.
 *
 * ─── Derivation notes (gemini-3.1-pro) ──────────────────────────────────────
 * Rates are pinned to actual provider billing on prompt/completion tokens.
 * The previous 3.50/10.50 rates (an earlier, less current price point) no
 * longer matched provider billing and mispriced the video-analysis pro
 * buckets; reconciled to the current rates via a convergence migration (see
 * `supabase/migrations/248_video_analysis_pro_reprice.sql`), which derived
 * [2,3,7,11].
 * ────────────────────────────────────────────────────────────────────────────
 */
import { effectiveReasoningEffort, getLlmModel, llmServesDirect, type LlmModelDef } from "@nodaro/shared/llm-models"
import { claudeMustServeDirect } from "../llm/claude-direct.js"
import type { LlmRequest } from "../llm/types.js"

/**
 * Which upstream actually served the call. The SAME model id bills at very
 * different rates per lane — Google's list price for Gemini runs ~3.3–4× what
 * KIE resells it for — so a rate row is meaningless without one of these.
 */
export type LlmServingLane = "kie" | "direct"

interface LlmModelRateUsd {
  /** Cost per million input tokens (USD) */
  inputPricePerM: number
  /** Cost per million output tokens (USD) */
  outputPricePerM: number
  /**
   * Some vendors step up to a second price band once the PROMPT crosses a
   * token count (Gemini 3.1 Pro doubles at 200k). When set, `longContext`
   * rates apply to the whole call as soon as `inputTokens` exceeds this.
   * Absent = one flat band, which is the common case.
   */
  longContextThresholdTokens?: number
  longContext?: { inputPricePerM: number; outputPricePerM: number }
}

// KIE list price 45/225 KIE-credits per M ($0.005/credit) — ~15% of Google's
// STANDARD list (the convention the 3.6 row's "~30%" also uses); it reads as
// 30% against the intro rate the direct row below carries through 2026-12-31,
// so compare the two rows with that in mind (confirmed 2026-09-06).
const GEMINI_3_8_FLASH_KIE_RATE: LlmModelRateUsd = { inputPricePerM: 0.225, outputPricePerM: 1.125 }

// GPT-6.1 Sol's KIE row (its list price: see the GPT-6 rows below).
const GPT_6_1_SOL_KIE_RATE: LlmModelRateUsd = { inputPricePerM: 0.60, outputPricePerM: 3.00 }

/** Per-model USD/M-token provider rates, keyed by the shared LLM_MODEL_IDS enum. */
const LLM_MODEL_RATES_USD_PER_M: Record<string, LlmModelRateUsd> = {
  "gemini-3-flash":    { inputPricePerM: 0.15,  outputPricePerM: 0.90 },
  // KIE list price 90/450 KIE-credits per M ($0.005/credit) — ~30% of the
  // official vendor price (confirmed 2026-07-26). 3× the 3-flash rate.
  "gemini-3.6-flash":  { inputPricePerM: 0.45,  outputPricePerM: 2.25 },
  // KIE answers 3.7's lane with 3.8 (registry `kieServedAs`), so the row IS
  // 3.8's — the same object, so the two cannot drift.
  "gemini-3.7-flash":  GEMINI_3_8_FLASH_KIE_RATE,
  "gemini-3.8-flash":  GEMINI_3_8_FLASH_KIE_RATE,
  "claude-haiku-4.5":  { inputPricePerM: 0.80,  outputPricePerM: 4.00 },
  // KIE list price 12/60 KIE-credits per M ($0.005/credit), as given at add
  // time (2026-10-10) — 60% of Anthropic's $0.10/$0.50 short-prompt card. One
  // flat band: no step-up past 100k was given for this lane (the direct row
  // below has one). The stream's `credits_consumed` could not confirm these
  // figures: in the 2026-10-10 probe it did not track tokens (two identical
  // calls reported 0.01 and 0.15 credits; a 140k-token prompt reported 0.15).
  "claude-haiku-5.5":  { inputPricePerM: 0.06,  outputPricePerM: 0.30 },
  "claude-sonnet-4.6": { inputPricePerM: 3.00,  outputPricePerM: 15.00 },
  "gpt-5.2":           { inputPricePerM: 2.50,  outputPricePerM: 10.00 },
  "gemini-3.1-pro":    { inputPricePerM: 0.50,  outputPricePerM: 3.50 },
  // gemini-4-argon has NO row here on purpose: it is `directOnly` (no call
  // reaches KIE — see its registry entry), so it is costed on the direct table
  // below only. A re-enable of its KIE lane adds the row with the re-probe.
  // KIE list price 160/800 KIE-credits per M ($0.005/credit), read 2026-11-12
  // (api.kie.ai model-pricing; its product page agrees). No cached-input tier
  // listed. Its stream's last chunk and the non-stream reply both carry
  // `credits_consumed`, which matched these rates × the reported counts in the
  // probe (KIE does not bill the reasoning `total_tokens` adds on top).
  "gemini-4-carbon":   { inputPricePerM: 0.80,  outputPricePerM: 4.00 },
  // KIE list price 120/600 KIE-credits per M ($0.005/credit), read
  // 2026-11-16. KIE also lists cached input at 6 credits/M ($0.03), but no
  // probe reply reported `cached_tokens`, so the lane cannot be seen to apply
  // it: the flat uncached band is what this row models, as Carbon's.
  // `credits_consumed` came back on every probe call and matched these rates
  // × the reported counts. Unlike Carbon, its `completion_tokens` INCLUDES the
  // reasoning (`completion_tokens_details.reasoning_tokens` is a part of it,
  // total = prompt + completion), so the reported output count is the billed
  // output — nothing adds the reasoning on top, nothing subtracts it.
  "gemini-4-hydrogen": { inputPricePerM: 0.60,  outputPricePerM: 3.00 },
  // KIE list price 240/1200 KIE-credits per M ($0.005/credit), read
  // 2026-11-22; cached input 12 credits/M, unmodelled as for Hydrogen (no
  // probe reply reported `cached_tokens`). `credits_consumed` came back on
  // every probe call, the stream's last chunk included, and matched these
  // rates × the reported counts. Its `completion_tokens` INCLUDES the
  // reasoning, as Hydrogen's. KIE only: no direct row (no direct lane).
  "gemini-4-neon":     { inputPricePerM: 1.20,  outputPricePerM: 6.00 },
  // KIE-routed models below are pinned to KIE's published list prices
  // (kie.ai/claude-opus-4-7, kie.ai/gpt-5-6, kie.ai/claude-sonnet-5,
  // kie.ai/claude-opus-4-8).
  "claude-opus-4.7":   { inputPricePerM: 1.425, outputPricePerM: 7.15 },
  // KIE answers GPT-5.4 and GPT-5.5 with GPT-6.1 Sol since 2026-12-14
  // (registry `kieServedAs`), so their row IS 6.1 Sol's — the same object, so
  // the three cannot drift.
  "gpt-5.4":           GPT_6_1_SOL_KIE_RATE,
  "gpt-5.5":           GPT_6_1_SOL_KIE_RATE,
  "gpt-5.6-luna":      { inputPricePerM: 0.28,  outputPricePerM: 1.68 },
  "gpt-5.6-terra":     { inputPricePerM: 0.70,  outputPricePerM: 4.20 },
  "gpt-5.6-sol":       { inputPricePerM: 1.40,  outputPricePerM: 8.40 },
  // KIE list price 560/2800 KIE-credits per M ($0.005/credit), confirmed
  // 2026-09-06. KIE additionally bills cached input at 56 and cache WRITES at
  // 700 credits/M — the flat uncached band is what this table models, per the
  // `LlmCostUsage` warning below: this is an OpenAI-shape lane, which reports
  // cached tokens INSIDE the prompt total, so feeding the cache fields here
  // would double-count them. (KIE's 0.1x read / 1.25x write multipliers happen
  // to equal the Anthropic ones the formula applies.) `credits_consumed`
  // capture keeps provider_cost honest.
  "gpt-6-astra":       { inputPricePerM: 2.80,  outputPricePerM: 14.00 },
  // GPT-6 Luna / Sol / 6.1 Sol — KIE list prices ($0.005/credit), confirmed
  // 2026-10-08. Flat uncached band only, exactly as astra's row and for the
  // same reason (OpenAI-shape usage counts cached tokens INSIDE the prompt
  // total). KIE's cache tiers, for reference — Luna: cached 0.6, cache write
  // 7.5 credits/M; Sol: cached 12, write 150; 6.1 Sol: cached 6, write 150.
  // All three are served non-stream, so `credits_consumed` is the billed cost
  // and this row is the estimate it is compared against. NOTE: this endpoint
  // reports top-level `usage.input_tokens: 0` (measured 2026-10-08 — the real
  // counts sit in `usage.attribution`), so the estimate here is output-only
  // and the drift warning will read low on input.
  "gpt-6-luna":        { inputPricePerM: 0.03,  outputPricePerM: 0.15 },
  "gpt-6-sol":         { inputPricePerM: 0.60,  outputPricePerM: 3.00 },
  "gpt-6.1-sol":       GPT_6_1_SOL_KIE_RATE,
  // GPT-6.1 Terra — KIE list price 60/300 KIE-credits per M ($0.005/credit),
  // read 2026-11-12; cached input 3, cache writes 75 credits/M (unmodelled, as
  // for the rows above). Unlike the three above it reports REAL top-level
  // `usage.input_tokens`, and those include the instructions KIE adds to every
  // call (see KIE_ADDED_INPUT_TOKENS below), which KIE bills.
  "gpt-6.1-terra":     { inputPricePerM: 0.30,  outputPricePerM: 1.50 },
  // GPT-6.2 Sol / Astra — KIE list prices ($0.005/credit), read 2026-11-22.
  // Sol: 120/600 credits per M, cached input 6, cache writes 150. Astra:
  // 480/2400, cached input 24, cache writes 600. Flat uncached band only, as
  // for the rows above (cache tiers unmodelled). Both reported REAL top-level
  // `usage.input_tokens` (2026-11-22), and `credits_consumed` matched these
  // rates × the reported counts on the probe calls, the streamed ones
  // included. On 2026-12-14 a document call to Astra on the serving path that
  // reports `input_tokens: 0` was charged for its output alone.
  "gpt-6.2-sol":       { inputPricePerM: 0.60,  outputPricePerM: 3.00 },
  "gpt-6.2-astra":     { inputPricePerM: 2.40,  outputPricePerM: 12.00 },
  // GPT-6.3 Astra — KIE list prices ($0.005/credit), read 2026-12-14: 480/2400
  // credits per M, cached input 24, cache writes 600, the same as 6.2 Astra.
  // Flat uncached band only. Where a reply reported its input uncached,
  // `credits_consumed` matched these rates × the reported counts, streamed
  // replies included; a short prompt on the serving path that reports
  // `input_tokens: 0` was charged for its output alone, and a repeated long
  // prompt there at the cached-input rate.
  "gpt-6.3-astra":     { inputPricePerM: 2.40,  outputPricePerM: 12.00 },
  // KIE list price 160/480 KIE-credits per M ($0.005/credit) — 40% of xAI's
  // official $2/$6 (confirmed 2026-08-18, docs.kie.ai/market/grok/grok-4-6).
  // Cached input reprices to $0.20/M on KIE's side; the table models the flat
  // uncached band and `credits_consumed` capture keeps provider_cost honest.
  "grok-4.6":          { inputPricePerM: 0.80,  outputPricePerM: 2.40 },
  // KIE list price 160/480 KIE-credits per M (cached input 40) — confirmed
  // 2026-10-08, docs.kie.ai/market/grok/grok-4-7. Same band as 4.6.
  "grok-4.7":          { inputPricePerM: 0.80,  outputPricePerM: 2.40 },
  "claude-sonnet-5":   { inputPricePerM: 0.85,  outputPricePerM: 4.275 },
  // KIE list price 160/800 KIE-credits per M ($0.005/credit) — 40% of
  // Anthropic's $2/$10 (confirmed 2026-10-08).
  "claude-sonnet-5.5": { inputPricePerM: 0.80,  outputPricePerM: 4.00 },
  "claude-opus-4.8":   { inputPricePerM: 2.00,  outputPricePerM: 10.00 },
  // KIE list price 400/2000 KIE-credits per M ($0.005/credit) — ~40% of the
  // official vendor price (confirmed 2026-07-27).
  "claude-opus-5":     { inputPricePerM: 2.00,  outputPricePerM: 10.00 },
  // KIE list price 320/1600 KIE-credits per M ($0.005/credit) — 40% of
  // Anthropic's $4/$20 (confirmed 2026-10-08).
  "claude-opus-5.5":   { inputPricePerM: 1.60,  outputPricePerM: 8.00 },
  // KIE list price 800/4000 KIE-credits per M ($0.005/credit) — ~40% of the
  // official vendor price (confirmed 2026-07-26).
  "claude-fable-5":    { inputPricePerM: 4.00,  outputPricePerM: 20.00 },
  // KIE openai/v1/responses lane, list prices confirmed 2026-10-08 ($0.005 per
  // KIE credit). Kimi: 480/2400 credits per M (cached input 48). DeepSeek V4.1
  // Flash: 24/95 (cached input 0.5). Flat uncached band, as for every
  // OpenAI-shape lane above; both reported real `usage.input_tokens` and
  // `credits_consumed` in the probe.
  "kimi-k3":           { inputPricePerM: 2.40,  outputPricePerM: 12.00 },
  // Kimi K3.1 Pro — KIE list price 160/800 KIE-credits per M (cached input 16),
  // read 2026-11-12. Flat uncached band; real `usage.input_tokens` and
  // `credits_consumed` in the probe, as K3.
  "kimi-k3.1-pro":     { inputPricePerM: 0.80,  outputPricePerM: 4.00 },
  "deepseek-v4.1-flash": { inputPricePerM: 0.12, outputPricePerM: 0.475 },
}

/**
 * Google list prices for the DIRECT lane (`GEMINI_API_KEY` →
 * generativelanguage), keyed by our model id — NOT by the `-preview`-suffixed
 * Google id, so callers never have to translate. Verified against
 * ai.google.dev/gemini-api/docs/pricing on 2026-07-28.
 *
 * These sit 3.3–4× above the KIE rows above, which is the whole reason lane
 * routing is a per-model decision (`preferDirect` in the shared registry)
 * rather than a global switch.
 *
 * The Anthropic rows below cover the direct-SDK lane (`ANTHROPIC_API_KEY` →
 * api.anthropic.com), which every model carrying `directFallbackModel` can
 * reach. Two of them — `claude-haiku-4.5` and `claude-sonnet-4.6` — declare no
 * `preferKie`, so they are served DIRECT by default whenever the key is set,
 * not just on fallback. Anthropic list prices verified 2026-07-28.
 *
 * `claude-sonnet-5` is pinned to its standard $3/$15 rather than the
 * introductory $2/$10 running through 2026-08-31: the intro rate would make
 * this table silently wrong the day it lapses, and over-reporting cost during
 * the promo is the safe direction to be wrong in.
 */
const LLM_DIRECT_RATES_USD_PER_M: Record<string, LlmModelRateUsd> = {
  "gemini-3-flash": { inputPricePerM: 0.50, outputPricePerM: 3.00 },
  "gemini-3.6-flash": { inputPricePerM: 1.50, outputPricePerM: 7.50 },
  // INTRO pricing through 2026-12-31 ($0.75/$3.75); standard $1.50/$7.50
  // applies 2027-01-01 — bump this row then (Google launch pricing,
  // verified 2026-08-18).
  "gemini-3.7-flash": { inputPricePerM: 0.75, outputPricePerM: 3.75 },
  // Same launch schedule as 3.7: INTRO pricing through 2026-12-31
  // ($0.75/$3.75), standard $1.50/$7.50 from 2027-01-01 — bump this row then
  // (Google launch pricing, verified 2026-09-06).
  "gemini-3.8-flash": { inputPricePerM: 0.75, outputPricePerM: 3.75 },
  "gemini-4-neon": { inputPricePerM: 3, outputPricePerM: 15 },
  "gemini-3.1-pro": {
    inputPricePerM: 2.00,
    outputPricePerM: 12.00,
    // Google doubles the input band and steps output to $18 once the prompt
    // clears 200k. Video-analysis on long inputs reaches this routinely, so
    // it is modelled rather than averaged away.
    longContextThresholdTokens: 200_000,
    longContext: { inputPricePerM: 4.00, outputPricePerM: 18.00 },
  },
  // Pinned to Google's STANDARD $4/$20, not the INTRO $2/$10 running through
  // 2026-11-30 (verified 2026-10-17; thinking billed as output, no long-context
  // band). The 3.7/3.8 rows carry their intro rate with a bump date, but this
  // window is six weeks: a missed bump would under-report every direct call
  // from 2026-12-01, while over-reporting during the promo is the safe
  // direction — the `claude-sonnet-5` reasoning above.
  "gemini-4-argon": { inputPricePerM: 4.00, outputPricePerM: 20.00 },
  // Its FALLBACK lane (KIE is primary). Google's card is Argon's exactly
  // (verified 2026-11-12): INTRO $2/$10 through 2026-11-30, STANDARD $4/$20
  // from 2026-12-01, thinking billed as output, no long-context band. Pinned
  // to the standard rate for Argon's reason above.
  "gemini-4-carbon": { inputPricePerM: 4.00, outputPricePerM: 20.00 },
  // Its FALLBACK lane (KIE is primary), as Carbon. Google's list price
  // (2026-11-16): $1.50/$7.50, thinking billed as output, cached input
  // $0.075 (not modelled: Google reports cached tokens inside the prompt
  // count — see `LlmCostUsage`), no long-context band.
  "gemini-4-hydrogen": { inputPricePerM: 1.50, outputPricePerM: 7.50 },
  // Anthropic direct-SDK lane.
  "claude-haiku-4.5": { inputPricePerM: 1.00, outputPricePerM: 5.00 },
  // Anthropic list prices, 2026-10-10: two rate cards chosen by prompt length —
  // $0.10/$0.50 up to 100k prompt tokens, $0.50/$2.50 above. Cache reads are
  // 0.1x input (exact); a 1-hour cache write is 2x where the formula applies
  // 1.25x, so a call that writes one is under-reported (nothing here does).
  "claude-haiku-5.5": {
    inputPricePerM: 0.10,
    outputPricePerM: 0.50,
    longContextThresholdTokens: 100_000,
    longContext: { inputPricePerM: 0.50, outputPricePerM: 2.50 },
  },
  "claude-sonnet-4.6": { inputPricePerM: 3.00, outputPricePerM: 15.00 },
  "claude-opus-4.7": { inputPricePerM: 5.00, outputPricePerM: 25.00 },
  "claude-sonnet-5": { inputPricePerM: 3.00, outputPricePerM: 15.00 },
  "claude-opus-4.8": { inputPricePerM: 5.00, outputPricePerM: 25.00 },
  "claude-opus-5": { inputPricePerM: 5.00, outputPricePerM: 25.00 },
  // Anthropic list prices, verified 2026-10-08. Opus 5.5's cache READ is $0.20
  // (0.05× input) where the formula applies 0.1× — the direct estimate
  // over-reports its cache reads 2×, the safe direction. Sonnet 5.5 reads at
  // $0.20 = 0.1×, exact.
  "claude-sonnet-5.5": { inputPricePerM: 2.00, outputPricePerM: 10.00 },
  "claude-opus-5.5": { inputPricePerM: 4.00, outputPricePerM: 20.00 },
  "claude-fable-5": { inputPricePerM: 10.00, outputPricePerM: 50.00 },
}

/**
 * Calculate provider cost in USD from token usage and model pricing.
 *
 * `lane` selects the rate table — it defaults to `"kie"` so every pre-existing
 * call site keeps its exact previous behaviour. Pass `"direct"` only when the
 * vendor's own API served the call.
 */
/**
 * Token usage for one call. The cache fields follow ANTHROPIC's shape and
 * rates: the three prompt counts are DISJOINT (`input_tokens` excludes the
 * cached portions) and caching is billed as a multiple of the input rate.
 * Do not feed OpenAI / Google usage here with cache fields set — both report
 * cached tokens INSIDE the prompt total and price caching differently; for
 * those lanes pass `inputTokens` / `outputTokens` only (the pre-existing
 * behavior), which is what every caller outside the Anthropic direct lane
 * does.
 */
export interface LlmCostUsage {
  /** Non-cached prompt tokens (Anthropic's `input_tokens` is this portion only). */
  inputTokens: number
  outputTokens: number
  /** Prompt-cache WRITE tokens (`cache_creation_input_tokens`) — billed at 1.25× the input rate. */
  cacheWriteTokens?: number
  /** Prompt-cache READ tokens (`cache_read_input_tokens`) — billed at 0.10× the input rate. */
  cacheReadTokens?: number
}

/** Anthropic's published multipliers on the input rate for prompt caching. */
const CACHE_WRITE_INPUT_MULTIPLIER = 1.25
const CACHE_READ_INPUT_MULTIPLIER = 0.1

/**
 * Thrown by {@link calculateLlmCost} for a model with no rate on the lane
 * asked — an unpriced model is never costed at $0. Billing refuses such a
 * call before it runs; callers that only LOG cost use {@link llmCostOrZero}.
 */
export class LlmRateMissingError extends Error {
  readonly modelId: string
  readonly lane: LlmServingLane

  constructor(modelId: string, lane: LlmServingLane) {
    super(`No ${lane}-lane rate for LLM model "${modelId}" — add it to backend/src/lib/pricing/llm-cost.ts`)
    this.name = "LlmRateMissingError"
    this.modelId = modelId
    this.lane = lane
  }
}

/**
 * The rate row for `id` on `lane` as COST is computed: a missing direct row
 * falls back to the KIE row rather than to nothing — for logging a spend that
 * already happened, a stale-but-nonzero estimate beats an under-report. Pricing
 * never relies on that fallback: {@link hasLlmRate} (the fail-closed guard, and
 * what the metered hold checks before it prices) asks for the lane's OWN row.
 */
function rateFor(id: string, lane: LlmServingLane): LlmModelRateUsd | undefined {
  return (lane === "direct" ? LLM_DIRECT_RATES_USD_PER_M[id] : undefined) ?? LLM_MODEL_RATES_USD_PER_M[id]
}

/**
 * Does `modelId` carry its own rate on `lane`? A direct lane needs a DIRECT row
 * — a model that can be served direct is never priced from its (cheaper) KIE
 * row, which {@link calculateLlmCost} falls back to for cost logging only.
 */
export function hasLlmRate(modelId: string, lane: LlmServingLane): boolean {
  return (lane === "direct" ? LLM_DIRECT_RATES_USD_PER_M : LLM_MODEL_RATES_USD_PER_M)[modelId] !== undefined
}

/** The router serves this model direct FIRST even with no effort or pin: a Claude without `preferKie`, a Gemini with `preferDirect`. */
function servesDirectFirst(model: LlmModelDef): boolean {
  return Boolean((model.directFallbackModel && !model.preferKie) || (model.directGeminiModel && model.preferDirect))
}

/**
 * Every lane a call on `model` may be served — and so billed — on, PRIMARY
 * lane first (`[0]` is {@link llmPrimaryLane} for an unpinned call — a test
 * holds the two together):
 *
 * - `directOnly` → `["direct"]` — KIE is never called.
 * - served direct first → `["direct", "kie"]`: by {@link llmServesDirect} (an
 *   effort the aggregator ignores, or Advanced mode), or by the registry's own
 *   preference (a Claude without `preferKie`, a Gemini with `preferDirect`). A
 *   direct failure is retried on KIE serving the same model.
 * - otherwise → `["kie"]`, plus `"direct"` when the model has a direct lane
 *   (`directGeminiModel` or `directFallbackModel`) — the router's reliability
 *   fallback when KIE fails.
 */
export function llmPossibleLanes(modelOrId: string | LlmModelDef, reasoningEffort?: string, advancedMode?: boolean): LlmServingLane[] {
  const model = typeof modelOrId === "string" ? getLlmModel(modelOrId) : modelOrId
  if (!model) return ["kie"]
  if (model.directOnly) return ["direct"]
  if (llmServesDirect(model.id, reasoningEffort, advancedMode) || servesDirectFirst(model)) return ["direct", "kie"]
  return model.directGeminiModel || model.directFallbackModel ? ["kie", "direct"] : ["kie"]
}

/**
 * The lane the router serves one built request on FIRST — what a metered hold
 * prices (D1: the primary lane, one attempt; a fallback is collected at
 * settle). Restates `llmComplete`'s choice with every provider key set (the
 * production posture), in order:
 *
 * 1. a pin (`requireLane`, which is how Advanced mode reaches the router) wins;
 * 2. `directOnly` → direct;
 * 3. a Claude with a direct lane → direct unless it prefers KIE, or KIE cannot
 *    honour the call ({@link claudeMustServeDirect});
 * 4. a Gemini preferring its direct lane → direct;
 * 5. an effort {@link llmServesDirect} bills direct → direct;
 * 6. otherwise KIE.
 *
 * `cheapLanesOnly` is accepted and deliberately NOT read: it only removes the
 * direct fallback (`lane-fallback.ts`, `structured.ts`) and never moves the
 * primary lane — a call that runs direct by its own settings still does — so it
 * cannot change what a primary-lane hold prices.
 */
export function llmPrimaryLane(
  model: LlmModelDef,
  req: Pick<LlmRequest, "requireLane" | "jsonSchema" | "reasoningEffort" | "cheapLanesOnly">,
): LlmServingLane {
  if (req.requireLane) return req.requireLane
  if (model.directOnly) return "direct"
  if (model.directFallbackModel && (!model.preferKie || claudeMustServeDirect(model, req))) return "direct"
  if (model.directGeminiModel && model.preferDirect) return "direct"
  if (llmServesDirect(model.id, req.reasoningEffort)) return "direct"
  return "kie"
}

export function calculateLlmCost(
  modelOrId: string | LlmModelDef,
  usage: LlmCostUsage,
  lane: LlmServingLane = "kie",
): number {
  const id = typeof modelOrId === "string" ? modelOrId : modelOrId.id
  const rate = rateFor(id, lane)
  if (!rate) throw new LlmRateMissingError(id, lane)
  const cacheWrite = usage.cacheWriteTokens ?? 0
  const cacheRead = usage.cacheReadTokens ?? 0
  // The usage fields are disjoint; the long-context band keys off the WHOLE
  // prompt (uncached + cached), which is what the vendor's threshold counts.
  const promptTokens = usage.inputTokens + cacheWrite + cacheRead
  const band =
    rate.longContext && rate.longContextThresholdTokens !== undefined &&
    promptTokens > rate.longContextThresholdTokens
      ? rate.longContext
      : rate
  const inputUsd =
    (usage.inputTokens +
      cacheWrite * CACHE_WRITE_INPUT_MULTIPLIER +
      cacheRead * CACHE_READ_INPUT_MULTIPLIER) *
    band.inputPricePerM
  return (inputUsd + usage.outputTokens * band.outputPricePerM) / 1_000_000
}

/**
 * {@link calculateLlmCost} for callers that only LOG or REPORT cost, after
 * billing has already guarded the call: a missing rate is warned about and
 * reported as 0 instead of failing a call that has already run. Only
 * {@link LlmRateMissingError} is caught — any other error propagates.
 */
export function llmCostOrZero(
  modelOrId: string | LlmModelDef,
  usage: LlmCostUsage,
  lane: LlmServingLane = "kie",
): number {
  try {
    return calculateLlmCost(modelOrId, usage, lane)
  } catch (err) {
    if (!(err instanceof LlmRateMissingError)) throw err
    console.warn(`[llm-rate-missing] model=${err.modelId} lane=${err.lane} — cost reported as 0`)
    return 0
  }
}

/** One lane's rate card for a model, USD per million tokens — see {@link llmRateCard}. */
export interface LlmRateCardUsd {
  inputPerM: number
  outputPerM: number
  /** The second band, applied to the whole call once the prompt exceeds `thresholdTokens`. */
  longContext?: { thresholdTokens: number; inputPerM: number; outputPerM: number }
}

/**
 * The lane's OWN rate card for `modelId` (never the KIE row a missing direct
 * row falls back to for cost logging — the {@link hasLlmRate} rule), or
 * undefined. Read by the generated per-model rate table in the public docs
 * (`scripts/gen-llm-rate-table.ts`), which states every figure as charged
 * credits, never as these USD rates.
 */
export function llmRateCard(modelId: string, lane: LlmServingLane): LlmRateCardUsd | undefined {
  const rate = (lane === "direct" ? LLM_DIRECT_RATES_USD_PER_M : LLM_MODEL_RATES_USD_PER_M)[modelId]
  if (!rate) return undefined
  return {
    inputPerM: rate.inputPricePerM,
    outputPerM: rate.outputPricePerM,
    ...(rate.longContext && rate.longContextThresholdTokens !== undefined
      ? {
          longContext: {
            thresholdTokens: rate.longContextThresholdTokens,
            inputPerM: rate.longContext.inputPricePerM,
            outputPerM: rate.longContext.outputPricePerM,
          },
        }
      : {}),
  }
}

/** Test/introspection hook: model ids carrying a direct-lane rate row. */
export function directRatedModelIds(): string[] {
  return Object.keys(LLM_DIRECT_RATES_USD_PER_M)
}

/** Input tokens a lane adds to every call of one model, by whether the call sends a reasoning effort. */
interface LaneAddedInput {
  /** No effort on the wire (Auto, or a request that clamps to none). */
  withoutEffort: number
  /** Any effort on the wire. */
  withEffort: number
  /**
   * What a stopped stream's estimate counts, when it differs from the figure
   * the quote and the hold count: that estimate IS the charge (no usage was
   * reported), so it takes the most frequent reading, never a ceiling.
   * Absent = the same as the quote's.
   */
  stopEstimate?: number
}

/**
 * Input tokens KIE adds to a call on its own side — instructions of its own
 * placed above the caller's prompt — and bills as input, per model. The call's
 * reported `usage.input_tokens` (what it is charged on) already includes them;
 * a hold or an estimate, which sizes the call from the request alone, adds them
 * through {@link llmLaneAddedInputTokens} so the quote matches the charge.
 *
 * The GPT-6 / 6.1 Sol models on the same endpoint report `input_tokens: 0`
 * (`kieInputUntrusted`), so nothing is known to add there; GPT-5.6 Terra
 * carries about 5,300 either way, unmodelled. GPT-6.2 Sol and Astra report
 * real counts and no row (probed 2026-11-22): Sol's 9 calls counted the
 * prompt alone; one of Astra's 12 counted 26,903 tokens for a 53-token prompt,
 * and KIE's stated charge for it was far below what that count would imply.
 * Nothing is added to the quote or the hold (decided 2026-11-22): a reply that
 * states a charge, a stream's last frame included, is charged that statement;
 * a reply that states none is charged its reported input unless that count is
 * implausible (over `KIE_INPUT_IMPLAUSIBLE_FACTOR` times the request's size),
 * when the size is charged instead (`kieInputCheckedWhenUnstated`,
 * backend/src/lib/llm/kie-cost.ts).
 *
 * A model whose two figures differ is `effortPriced` in the registry (its
 * price key names the effort), and only such a model — a backend test holds
 * the two together.
 */
const KIE_ADDED_INPUT_TOKENS: Readonly<Record<string, LaneAddedInput>> = {
  // GPT-6.1 Terra (KIE codex/v1/responses). KIE's own instructions are not a
  // stable size, so this is the CEILING it has been seen at, both ways
  // (decided 2026-11-13), and the quote and hold are never below the charge:
  //  - 2026-11-12 10:45 IST: a 20-token prompt reported 4,400 input tokens
  //    with no effort sent and 25,477 with any effort sent (`none` included);
  //  - 2026-11-12 16:30 IST: the same requests reported 4,400–4,423 either way;
  //  - 2026-11-13: a plain prompt with no effort sent reported 25,451 (KIE's
  //    stated charge matched it), and calls in production reported 0.
  // The charge still follows what KIE states or reports (llm-spend.ts). Both
  // figures equal, so Terra stays not `effortPriced`. A stopped stream reports
  // nothing, so its estimate is the charge: it counts 4,400, the most frequent
  // reading (`stopEstimate`, decided 2026-11-13), never the ceiling.
  // Re-measure if KIE's reported input settles.
  "gpt-6.1-terra": { withoutEffort: 25_500, withEffort: 25_500, stopEstimate: 4_400 },
}

/**
 * The input tokens `lane` adds to a call on `model` (see
 * {@link KIE_ADDED_INPUT_TOKENS}): 0 on the direct lanes and for every model
 * with no entry. Whether an effort is sent is decided exactly as the wire does
 * (`deriveParams`): the request's effort clamped to the model's ladder on that
 * lane, so a level the model does not offer (Terra's `none`) counts as no
 * effort, and nothing is sent.
 */
export function llmLaneAddedInputTokens(
  modelOrId: string | LlmModelDef,
  lane: LlmServingLane,
  reasoningEffort?: string,
): number {
  if (lane !== "kie") return 0
  const model = typeof modelOrId === "string" ? getLlmModel(modelOrId) : modelOrId
  const added = model ? KIE_ADDED_INPUT_TOKENS[kieAnsweringModelId(model)] : undefined
  if (!added) return 0
  // The KIE lane clamps against the aggregator's ladder (`advanced = false`).
  return effectiveReasoningEffort(model!.id, reasoningEffort) === undefined ? added.withoutEffort : added.withEffort
}

/**
 * The input tokens a stopped stream's estimate counts for what `lane` adds to
 * a call on `model`: the entry's `stopEstimate` when it has one (the most
 * frequent reading, where the quote and the hold count a ceiling), else
 * {@link llmLaneAddedInputTokens}. That estimate is the charge of a stream
 * stopped before its usage was reported.
 */
export function llmLaneStopEstimateAddedInputTokens(
  modelOrId: string | LlmModelDef,
  lane: LlmServingLane,
  reasoningEffort?: string,
): number {
  if (lane !== "kie") return 0
  const model = typeof modelOrId === "string" ? getLlmModel(modelOrId) : modelOrId
  const stop = model ? KIE_ADDED_INPUT_TOKENS[kieAnsweringModelId(model)]?.stopEstimate : undefined
  return stop ?? llmLaneAddedInputTokens(modelOrId, lane, reasoningEffort)
}

/**
 * The registry id whose call `model`'s KIE lane sends: the model it is served
 * as (`kieServedAs`), else itself. Every per-model fact about that lane that is
 * keyed by id (the input KIE adds here, the input KIE leaves out of its count
 * in `kie-cost.ts`) is read through it, so a model another model answers takes
 * that model's facts by construction. Its rate row is shared outright instead
 * (the same object), as `calculateLlmCost` takes a bare id.
 */
export function kieAnsweringModelId(model: Pick<LlmModelDef, "id" | "kieServedAs">): string {
  return model.kieServedAs ?? model.id
}

/** Test/introspection hook: model ids whose KIE lane adds input of its own. */
export function laneAddedInputModelIds(): string[] {
  return Object.keys(KIE_ADDED_INPUT_TOKENS)
}
