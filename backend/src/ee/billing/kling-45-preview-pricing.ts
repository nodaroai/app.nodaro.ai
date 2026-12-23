/**
 * Kling 4.5 Preview: base credits per length and size (decided 2026-12-23).
 *
 * KIE bills it by the second of output, at one rate per size
 * (`KLING_45_PREVIEW_KIE_TENTHS_PER_SEC` in providers/kie/models.ts, the figure
 * the job's provider cost records). Each row is KIE's bill for its length and
 * size in credits (`usdToCredits`), rounded UP to the next 10: one row per whole
 * second, 3–45 s at 480p and 1080p, and the 1080p finish of a draft
 * (`kling-4-5-preview-hd:{N}s`, on the id the finish reserves) at the 1080p row
 * of the draft's length. The bare ids are the default render, 5 s at 1080p.
 *
 * Migration 986 seeds the same figures (static-costs-match-migrations.test.ts).
 */
import { usdToCredits } from "@nodaro/shared/credits"
import { KLING_DRAFT_FINALIZE_PROVIDER, MODEL_CATALOG, seedanceDraftFinalizeCreditId } from "@nodaro/shared/model-catalog"
import { KIE_CREDIT_USD, KLING_45_PREVIEW_KIE_TENTHS_PER_SEC } from "../../providers/kie/models.js"

const PROVIDER = "kling-4-5-preview"
type Kling45PreviewSize = keyof typeof KLING_45_PREVIEW_KIE_TENTHS_PER_SEC
const SIZES: readonly Kling45PreviewSize[] = ["480p", "1080p"]

/** The base credits of `seconds` of Kling 4.5 Preview at `size`. */
export function kling45PreviewBaseCredits(size: Kling45PreviewSize, seconds: number): number {
  const kieCredits = (KLING_45_PREVIEW_KIE_TENTHS_PER_SEC[size] * seconds) / 10
  return Math.ceil(usdToCredits(kieCredits * KIE_CREDIT_USD) / 10) * 10
}

/** Every price row of Kling 4.5 Preview and of its draft's HD finish. */
export function kling45PreviewStaticCosts(): Record<string, number> {
  const durations = MODEL_CATALOG[PROVIDER]?.durations ?? []
  const out: Record<string, number> = {
    [PROVIDER]: kling45PreviewBaseCredits("1080p", 5),
    [KLING_DRAFT_FINALIZE_PROVIDER]: kling45PreviewBaseCredits("1080p", 5),
  }
  for (const seconds of durations) {
    for (const size of SIZES) out[`${PROVIDER}:${seconds}s:${size}`] = kling45PreviewBaseCredits(size, seconds)
    // A draft is 4–45 s: a length the finish's id does not name as itself (3 s) has no finish row.
    const finishId = seedanceDraftFinalizeCreditId(seconds, false, PROVIDER)
    if (finishId === `${KLING_DRAFT_FINALIZE_PROVIDER}:${seconds}s`) out[finishId] = kling45PreviewBaseCredits("1080p", seconds)
  }
  return out
}
