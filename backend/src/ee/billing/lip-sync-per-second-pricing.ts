/**
 * Base credits of Volcengine lip sync and InfiniTalk: one row per whole second of
 * the audio that drives the run (Kling AI Avatar's are in kling-pricing.ts).
 *   - `volcengine-lipsync:<N>s`: every second, 1–300;
 *   - `infinitalk:<480p|720p>:<N>s`: every second, 1–15, at each size it renders.
 * An id with no length is the longest audio its model takes, what a run whose
 * audio nobody measured is quoted at: `volcengine-lipsync` (5 minutes),
 * `infinitalk:<480p|720p>` (15 s), and `infinitalk`, which names no size either
 * (720p, its default).
 *
 * Migration 999117 seeds the same figures (static-costs-match-migrations.test.ts).
 */
import { infinitalkCreditId, lipSyncPricedLengths, usdToCredits } from "@nodaro/shared/credits"
import { KIE_CREDIT_USD, KIE_LIP_SYNC_MODELS } from "../../providers/kie/models.js"

/** The rows of one model at one size: `<id>:<N>s` for every length it is priced at, and `<id>` at the longest. */
function rowsBySecond(id: string, provider: string, kieCreditsPerSecond: number): Record<string, number> {
  const at = (seconds: number) => Math.ceil(usdToCredits(kieCreditsPerSecond * seconds * KIE_CREDIT_USD) / 10) * 10
  const lengths = lipSyncPricedLengths(provider)
  return {
    [id]: at(lengths[lengths.length - 1]!),
    ...Object.fromEntries(lengths.map((seconds) => [`${id}:${seconds}s`, at(seconds)])),
  }
}

/** Every price row of the two models named above. */
export function lipSyncPerSecondStaticCosts(): Record<string, number> {
  const infinitalk = KIE_LIP_SYNC_MODELS["infinitalk"]!
  const at720p = rowsBySecond(infinitalkCreditId("720p"), "infinitalk", infinitalk.kieCreditsPerAudioSecond!)
  return {
    ...rowsBySecond("volcengine-lipsync", "volcengine-lipsync", KIE_LIP_SYNC_MODELS["volcengine-lipsync"]!.kieCreditsPerAudioSecond!),
    infinitalk: at720p[infinitalkCreditId("720p")]!,
    ...at720p,
    ...rowsBySecond(infinitalkCreditId("480p"), "infinitalk", infinitalk.lowResolutionCreditsPerAudioSecond!),
  }
}
