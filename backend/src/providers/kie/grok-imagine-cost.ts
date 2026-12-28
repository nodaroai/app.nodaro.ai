import type { GrokImagineResolution } from "@nodaro/shared/models"

import { kieCreditsUsd } from "./billed-cost.js"

/**
 * What KIE bills per second of a Grok Imagine render, in KIE credits, by size:
 * text-to-video, image-to-video and Grok Extend (the seconds it adds, at its
 * source's size) alike. kie.ai/grok-imagine and KIE's price list, read
 * 2026-12-25. The credit rows (`grok-i2v:<N>s:<res>`, `grok-extend:<N>s:<res>`,
 * ee/billing/credits.ts) are built from the same figures.
 */
export const GROK_IMAGINE_KIE_CREDITS_PER_SEC: Readonly<Record<GrokImagineResolution, number>> = {
  "480p": 2.4,
  "720p": 4.5,
  "1080p": 8,
}

/** What KIE lists, in KIE credits, for `seconds` of Grok Imagine at `resolution`. */
export function grokImagineKieCredits(resolution: GrokImagineResolution, seconds: number): number {
  return GROK_IMAGINE_KIE_CREDITS_PER_SEC[resolution] * seconds
}

/** The same in USD: what a Grok Extend job records when its task's own record states no bill. */
export function grokImagineCostUsd(resolution: GrokImagineResolution, seconds: number): number {
  return kieCreditsUsd(grokImagineKieCredits(resolution, seconds))
}
