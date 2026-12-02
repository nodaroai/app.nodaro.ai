import type { Kling3Mode } from "@nodaro/shared/models"

import { kieCreditsUsd } from "./billed-cost.js"

/**
 * What KIE bills per second of a Kling 3.0 render (`kling-3.0/video`), in KIE
 * credits, by mode and sound: kie.ai/kling-3-0, read 2026-12-02 (a 5 s 1080p
 * run without audio billed 101). 4K is one rate with or without audio. The
 * credit rows (`kling-3.0:<N>s:<res>[:audio]`, ee/billing/credits.ts) are built
 * from the same figures.
 */
export const KLING_3_KIE_CREDITS_PER_SEC: Readonly<Record<Kling3Mode, { silent: number; audio: number }>> = {
  std: { silent: 15.1, audio: 22.7 },
  pro: { silent: 20.2, audio: 30.2 },
  "4K": { silent: 75.5, audio: 75.5 },
}

/**
 * The USD KIE lists for a Kling 3.0 render of `seconds` at `mode`, with or
 * without sound: what a job records as its provider cost when the task's own
 * record states no `creditsConsumed` (`kieBilledCostUsd`'s fallback).
 */
export function kling3CostUsd(mode: Kling3Mode, sound: boolean, seconds: number): number {
  const rate = KLING_3_KIE_CREDITS_PER_SEC[mode]
  return kieCreditsUsd((sound ? rate.audio : rate.silent) * seconds)
}
