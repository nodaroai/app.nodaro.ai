/**
 * Ideogram 4.6 Dev: base credits per size, the same from a prompt and from an edit.
 *
 * KIE bills a flat price per picture by the pixels it renders: 5 KIE credits
 * up to 2048 x 2048 pixels (the 1K and 2K sizes offered here), 10 above (4K),
 * on both endpoints, with nothing per input image. The two figures are KIE's
 * price list rows for the model (the "model-pricing" list its pricing page
 * reads, four rows: text to image and image edit, each "2K (≤2048×2048)" and
 * "4K (>2048×2048)", per image; read 2026-12-27). The model's two docs pages
 * state the 2048 x 2048 line, not the figures.
 * base = ceil(KIE credits × 2.5), the credit conversion,
 * from hundredths of a KIE credit so the rounding is exact (as
 * `flux-3-klein-pricing.ts`). The KIE figures are
 * `IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS` in providers/kie/models.ts, the ones the
 * job's provider cost records.
 *
 * 1K → 13, 2K → 13, 4K → 25 (decided 2026-12-27).
 */
import {
  IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
  IDEOGRAM_4_6_DEV_I2I,
  IDEOGRAM_4_6_DEV_RESOLUTIONS,
  IDEOGRAM_4_6_DEV_T2I,
  ideogram46DevCreditId,
  type Ideogram46DevResolution,
} from "@nodaro/shared/model-catalog"
import { IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS } from "../../providers/kie/models.js"

/** ceil(KIE credits × 2.5), from hundredths of a KIE credit. */
function toBaseCredits(hundredths: number): number {
  return Math.ceil((hundredths * 25) / 1000)
}

/** The base credits of one Ideogram 4.6 Dev picture at `resolution`, from a prompt or an edit. */
export function ideogram46DevBaseCredits(resolution: Ideogram46DevResolution): number {
  return toBaseCredits(IDEOGRAM_4_6_DEV_KIE_HUNDREDTHS[resolution])
}

/**
 * Every price row of Ideogram 4.6 Dev, under the ids `ideogram46DevCreditId`
 * builds: one per size on each id, and the bare ids at the default size, 2K,
 * which is what a caller that names the model alone is quoted (the catalog's
 * default row, `/v1/credits/model-cost` for the bare id).
 */
export function ideogram46DevStaticCosts(): Record<string, number> {
  const out: Record<string, number> = {
    [IDEOGRAM_4_6_DEV_T2I]: ideogram46DevBaseCredits(IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION),
    [IDEOGRAM_4_6_DEV_I2I]: ideogram46DevBaseCredits(IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION),
  }
  for (const resolution of IDEOGRAM_4_6_DEV_RESOLUTIONS) {
    out[ideogram46DevCreditId(IDEOGRAM_4_6_DEV_T2I, resolution, 0)] = ideogram46DevBaseCredits(resolution)
    out[ideogram46DevCreditId(IDEOGRAM_4_6_DEV_I2I, resolution, 1)] = ideogram46DevBaseCredits(resolution)
  }
  return out
}
