import { explicitFourKOf } from "@nodaro/shared/models"
import { KIE_CREDIT_USD } from "./models.js"

/**
 * What KIE bills for a Seedance 2.5 render, recorded as the job's provider
 * cost (`jobs.provider_cost`). Recorded only: it reaches the commit as
 * `result.cost`, and the charge — the reserved tier, or the measured count of
 * a run settled from its delivered clip — never reads it.
 *
 * A render's real length is known only once it is delivered, so the worker
 * computes this from the seconds it measures for the charge (the same seconds),
 * not the adapter, which reports the model entry's nominal figure.
 */

/**
 * Seedance 2.5's per-second rate, in KIE credits (each `KIE_CREDIT_USD`), by
 * the resolution it renders at: `plain` without a reference video (billed on
 * the output seconds), `ref` with one (billed on input + output seconds). The
 * figures the `seedance-2-5` model entry (models.ts) carries.
 */
export const SEEDANCE_25_KIE_CREDITS_PER_SEC: Readonly<Record<"480p" | "720p" | "1080p" | "4k", { plain: number; ref: number }>> = {
  "480p": { plain: 28, ref: 17 },
  "720p": { plain: 63, ref: 38 },
  "1080p": { plain: 158, ref: 95 },
  // Native 4K (KIE, 2026-11-19; a 4 s probe consumed exactly 251 × 4).
  "4k": { plain: 251, ref: 155 },
}

type Seedance25Resolution = keyof typeof SEEDANCE_25_KIE_CREDITS_PER_SEC

const isSeedance25Resolution = (resolution: string | undefined): resolution is Seedance25Resolution =>
  resolution === "480p" || resolution === "720p" || resolution === "1080p" || resolution === "4k"

/**
 * The USD KIE bills for a Seedance 2.5 render: a draft renders (and bills) at
 * 480p, whatever resolution it was sent with; an unknown resolution renders at
 * the model's default, 720p. With a reference video the `ref` rate covers
 * `inputSec + outputSec`; without one the `plain` rate covers `outputSec`.
 */
export function seedance25CostUsd(o: {
  resolution: string | undefined
  draft: boolean
  hasVideoRef: boolean
  outputSec: number
  inputSec: number
}): number {
  // A 4K spelling (`2160p`, `UHD`, any case) rendered 4K (decided 2026-11-27).
  const asked = explicitFourKOf("seedance-2-5", o.resolution) ?? o.resolution
  const tier: Seedance25Resolution = o.draft ? "480p" : isSeedance25Resolution(asked) ? asked : "720p"
  const rate = SEEDANCE_25_KIE_CREDITS_PER_SEC[tier]
  const kieCredits = o.hasVideoRef ? rate.ref * (o.inputSec + o.outputSec) : rate.plain * o.outputSec
  return kieCredits * KIE_CREDIT_USD
}

/**
 * Seedance 2.5 Flash's per-second rate, in KIE credits, by resolution — its
 * own figures (the `seedance-2-5-flash` model entry in models.ts), never 2.5's:
 * `plain` without a reference video (billed on the output seconds), `ref` with
 * one (billed on input + output seconds). 480p and 720p only.
 */
export const SEEDANCE_25_FLASH_KIE_CREDITS_PER_SEC: Readonly<Record<"480p" | "720p", { plain: number; ref: number }>> = {
  "480p": { plain: 18.5, ref: 11.5 },
  "720p": { plain: 41, ref: 25.5 },
}

/**
 * The USD KIE bills for a Seedance 2.5 Flash render. Flash has no draft mode;
 * any resolution but 480p renders (and bills) at 720p, its default and top
 * tier. With a reference video the `ref` rate covers `inputSec + outputSec`;
 * without one the `plain` rate covers `outputSec`.
 */
export function seedance25FlashCostUsd(o: {
  resolution: string | undefined
  hasVideoRef: boolean
  outputSec: number
  inputSec: number
}): number {
  const rate = SEEDANCE_25_FLASH_KIE_CREDITS_PER_SEC[o.resolution === "480p" ? "480p" : "720p"]
  const kieCredits = o.hasVideoRef ? rate.ref * (o.inputSec + o.outputSec) : rate.plain * o.outputSec
  return kieCredits * KIE_CREDIT_USD
}

/**
 * The 1080p HD finalize of a Seedance 2.5 draft (`bytedance/seedance-2-5-draft`):
 * its per-second rate, in KIE credits — `plain` for a draft made without a
 * reference video (billed on the draft's output seconds), `ref` for one made
 * with one (billed on input + output seconds): the 1080p generation rate. The
 * figures the `seedance-2-5-hd` credit rows (ee/billing/credits.ts) carry.
 */
export const SEEDANCE_DRAFT_FINALIZE_KIE_CREDITS_PER_SEC = SEEDANCE_25_KIE_CREDITS_PER_SEC["1080p"]

/**
 * The finalize's per-second rate by the size it renders at (decided
 * 2026-12-19): the generation's rate at that size. A 4K finish of a 4 s draft
 * with no reference video consumed exactly 251 × 4 (paid probe, 2026-12-21);
 * the 4K `ref` rate is the generation's, not measured on a finish.
 */
export const SEEDANCE_DRAFT_FINALIZE_KIE_CREDITS_PER_SEC_BY_SIZE: Readonly<Record<"1080p" | "4k", { plain: number; ref: number }>> = {
  "1080p": SEEDANCE_DRAFT_FINALIZE_KIE_CREDITS_PER_SEC,
  "4k": SEEDANCE_25_KIE_CREDITS_PER_SEC["4k"],
}

/**
 * The USD KIE bills for a draft's finalize: the rate of its size (1080p
 * unless named) × the seconds the finalize's charge bills (`billedSec`,
 * computed where the finalize is priced). Recorded as the finalize job's
 * provider cost only.
 */
export function seedanceDraftFinalizeCostUsd(billedSec: number, hasRefVideo: boolean, resolution: "1080p" | "4k" = "1080p"): number {
  const rates = SEEDANCE_DRAFT_FINALIZE_KIE_CREDITS_PER_SEC_BY_SIZE[resolution]
  const rate = hasRefVideo ? rates.ref : rates.plain
  return rate * billedSec * KIE_CREDIT_USD
}
