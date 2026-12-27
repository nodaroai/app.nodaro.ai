import { pricedOutputDurationSec, seedanceV1RenderResolution, type SeedanceV1Provider, type SeedanceV1Resolution } from "@nodaro/shared/models"

import { kieCreditsUsd } from "./billed-cost.js"

/**
 * What KIE bills per second of a Seedance v1 render, in KIE credits, by
 * resolution, the same from text and from an image (kie.ai/bytedance/seedance-v1,
 * read 2026-12-25). Pro Fast is listed per clip, its 10 s clip at exactly twice
 * its 5 s one, so it is stated per second here too.
 */
const KIE_CREDITS_PER_SEC: Readonly<Record<SeedanceV1Provider, Partial<Record<SeedanceV1Resolution, number>>>> = {
  "bytedance-lite": { "480p": 2, "720p": 4.5, "1080p": 10 },
  "bytedance-pro": { "480p": 4.62, "720p": 10.26, "1080p": 23.26 },
  "bytedance-pro-fast": { "720p": 4.104, "1080p": 9.302 },
}

/**
 * The length and resolution a Seedance v1 request is sent with: always both,
 * each read through the function its credit identifier is built from, so the
 * clip that is rendered is the clip that was priced.
 */
export function seedanceV1Levers(
  provider: SeedanceV1Provider,
  nodeType: "image-to-video" | "text-to-video",
  duration: number | undefined,
  resolution: string | undefined,
): { duration: string; resolution: SeedanceV1Resolution } {
  return {
    duration: String(pricedOutputDurationSec(provider, duration)),
    resolution: seedanceV1RenderResolution(provider, nodeType, resolution),
  }
}

/** The KIE credits listed for a request sent with `levers`. */
export function seedanceV1KieCredits(provider: SeedanceV1Provider, levers: { duration?: unknown; resolution?: unknown }): number {
  const rate = KIE_CREDITS_PER_SEC[provider][levers.resolution as SeedanceV1Resolution]
  if (rate === undefined) throw new Error(`${provider} has no listed rate at ${String(levers.resolution)}`)
  return rate * Number(levers.duration)
}

/** The USD listed for that request: what the job records as its provider cost when the task's own record states no bill. */
export function seedanceV1CostUsd(provider: SeedanceV1Provider, levers: { duration?: unknown; resolution?: unknown }): number {
  return kieCreditsUsd(seedanceV1KieCredits(provider, levers))
}
