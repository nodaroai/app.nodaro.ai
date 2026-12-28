import type { WanRun } from "@nodaro/shared/models"

import { kieCreditsUsd } from "./billed-cost.js"

type Rate = Readonly<Partial<Record<WanRun["resolution"], number>>>

const WAN_26: Rate = { "720p": 14, "1080p": 21 }
const WAN_22_TURBO: Rate = { "480p": 8, "720p": 16 }

/**
 * What KIE bills per second of each Wan 2.6 / Wan 2.2 Turbo render, in KIE
 * credits, by price head and resolution (KIE's price list, read 2026-12-25).
 * The credit rows (ee/billing/credits.ts) are built from the same figures.
 */
const WAN_KIE_CREDITS_PER_SEC: Readonly<Record<string, { silent: Rate; audio?: Rate }>> = {
  "wan-i2v": { silent: WAN_26 },
  "wan-t2v": { silent: WAN_26 },
  "wan": { silent: WAN_26 },
  "wan-flash": { silent: { "720p": 4, "1080p": 6 }, audio: { "720p": 8, "1080p": 12 } },
  "wan-turbo": { silent: WAN_22_TURBO },
  "wan-turbo-t2v": { silent: WAN_22_TURBO },
}

/** The KIE credits KIE lists for a run (`wanRun`). */
export function wanListedKieCredits(run: WanRun): number {
  const rates = WAN_KIE_CREDITS_PER_SEC[run.creditId.split(":")[0]!]!
  return (run.audio ? rates.audio! : rates.silent)[run.resolution]! * run.durationSec
}

/** …in USD: what a job records as its provider cost when the task's own record states no `creditsConsumed`. */
export function wanListedCostUsd(run: WanRun): number {
  return kieCreditsUsd(wanListedKieCredits(run))
}
