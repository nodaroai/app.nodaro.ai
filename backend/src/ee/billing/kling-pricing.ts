/**
 * Base credits of Kling 2.5 Turbo Pro, Kling 2.6, Kling AI Avatar (and Pro) and
 * Kling 3 Omni: one row per clip, as the run renders it.
 *   - `kling-turbo:<5|10>s`, `kling:<5|10>s[:audio]`: the two lengths they render;
 *   - `kling-avatar:<N>s`, `kling-avatar-pro:<N>s`: every whole second of audio, 1–300;
 *   - `kling-3-omni:<N>s:<720p|1080p>[:audio]`: every length, 3–15 s;
 *   - `kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`: the same lengths for a
 *     run with frames and reference images together, which is made on another
 *     provider (`KIE_PROVIDER_INFO.takesRun`) and keeps its own price.
 * A bare id is the model's default render (Kling AI Avatar's: 15 s of audio).
 * `kling-3-omni:<5|10|15>s` are the ids an older client still builds, which name
 * neither resolution nor sound: priced at the default render, 720p with audio.
 *
 * Migrations 999012, 999118 and 999132 seed the same figures (static-costs-match-migrations.test.ts).
 */
import { lipSyncPricedLengths, usdToCredits } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { FRAME_REFS_PRICE_PART, KLING_3_OMNI_PROVIDER } from "@nodaro/shared/models"
import { KLING_AVATAR_KIE_TENTHS_PER_SEC, kling2KieCredits, kling3OmniKieCredits } from "../../providers/kie/kling-cost.js"
import { KIE_CREDIT_USD } from "../../providers/kie/models.js"
import { kling3OmniCostUsd } from "../../providers/replicate/kling-omni-cost.js"

const row = (usd: number): number => Math.ceil(usdToCredits(usd) / 10) * 10
const kieRow = (kieCredits: number): number => row(kieCredits * KIE_CREDIT_USD)

/** Every price row of the Kling models named above. */
export function klingStaticCosts(): Record<string, number> {
  const out: Record<string, number> = {}

  for (const provider of ["kling-turbo", "kling"] as const) {
    out[provider] = kieRow(kling2KieCredits(provider, 5, false))
    for (const seconds of [5, 10]) {
      out[`${provider}:${seconds}s`] = kieRow(kling2KieCredits(provider, seconds, false))
      if (provider === "kling") out[`${provider}:${seconds}s:audio`] = kieRow(kling2KieCredits(provider, seconds, true))
    }
  }

  for (const provider of ["kling-avatar", "kling-avatar-pro"] as const) {
    const at = (seconds: number) => kieRow((KLING_AVATAR_KIE_TENTHS_PER_SEC[provider] * seconds) / 10)
    out[provider] = at(15)
    for (const seconds of lipSyncPricedLengths(provider)) out[`${provider}:${seconds}s`] = at(seconds)
  }

  const omni = KLING_3_OMNI_PROVIDER
  out[omni] = kieRow(kling3OmniKieCredits("720p", true, 5))
  for (const seconds of [5, 10, 15]) out[`${omni}:${seconds}s`] = kieRow(kling3OmniKieCredits("720p", true, seconds))
  for (const seconds of MODEL_CATALOG[omni]?.durations ?? []) {
    for (const resolution of ["720p", "1080p"] as const) {
      for (const sound of [false, true]) {
        const clip = `${seconds}s:${resolution}${sound ? ":audio" : ""}`
        out[`${omni}:${clip}`] = kieRow(kling3OmniKieCredits(resolution, sound, seconds))
        out[`${omni}:${FRAME_REFS_PRICE_PART}:${clip}`] = row(kling3OmniCostUsd(resolution, sound, seconds))
      }
    }
  }
  return out
}
