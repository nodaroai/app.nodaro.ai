import type { HailuoSizedProvider } from "@nodaro/shared/models"

/**
 * What KIE bills for one Hailuo clip, in KIE credits, by resolution and
 * seconds (kie.ai/hailuo-2-3 and kie.ai/hailuo-api, read 2026-12-25). 1080P
 * renders 6 s only; 512P is image-to-video only. The credit rows
 * (ee/billing/credits.ts) are built from the same figures.
 */
export const HAILUO_KIE_CREDITS_PER_CLIP: Readonly<Record<HailuoSizedProvider, Readonly<Record<string, number>>>> = {
  "hailuo-2.3": { "768P:6": 30, "768P:10": 50, "1080P:6": 50 },
  "hailuo-2.3-pro": { "768P:6": 45, "768P:10": 90, "1080P:6": 80 },
  "hailuo-standard": { "512P:6": 12, "512P:10": 20, "768P:6": 30, "768P:10": 50 },
}

/** The KIE credits listed for the clip `hailuoRender` answered (every clip it can answer has a row). */
export function hailuoKieCredits(provider: HailuoSizedProvider, clip: { resolution: string; durationSec: number }): number {
  return HAILUO_KIE_CREDITS_PER_CLIP[provider][`${clip.resolution}:${clip.durationSec}`]!
}
