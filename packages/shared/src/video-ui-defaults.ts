/**
 * UI-default fills for the unified video nodes — the ONE source of truth shared
 * by the backend DAG payload builder, the config-panel fail-safe snaps and the
 * node's hover/run strip.
 *
 * Several config panels RENDER a default without persisting it to node data, so
 * an untouched node submits `aspectRatio` / `resolution` undefined and the
 * enqueued job row (and the /v1/jobs echo) then disagrees with what actually
 * renders. Worse, the panels' generic snap writes `resolutions[0]` for a stale
 * value, which is the CHEAPEST tier under the repo's ascending-resolution
 * convention — not necessarily the tier the model renders and bills.
 *
 * These helpers were local to `backend/src/services/workflow-engine/payload-builder.ts`
 * until the Wan 3.0 launch gave the platform its first provider whose declared
 * billing default differs from `resolutions[0]`; three surfaces then had to
 * agree, so they live here.
 *
 * The resolution fill is per-family ON PURPOSE. Wan 3.0 (and Vidu Q4, whose
 * ascending list starts at 540p) reads its DECLARED
 * billing default (PRICING_DEFAULT_RESOLUTION = 720p) because its catalog list
 * is ascending, so an index-0 fill would write 480p — a tier both `runWan3`
 * (which renders 720P) and the credit identifier (which bills the 720p row)
 * disagree with. The Seedance family keeps its historical first-catalog-tier
 * fill, deliberately: an untouched Seedance node shows, sends and pays 480p,
 * while a request that names no resolution renders and pays the declared 720p
 * default. Switching this fill to PRICING_DEFAULT_RESOLUTION would change what
 * live nodes render and cost: do not "align" the two without deciding that.
 */

import {
  PRICING_DEFAULT_RESOLUTION,
  isSeedance2Provider,
  isMinimaxH3Provider,
  speaksWan3Request,
  isViduQ4Provider,
  isKling4RunnerProvider,
  isGeminiOmniProvider,
  isGeminiOmniPerSecondProvider,
  isPixverseV6MaxProvider,
  isLtx25Provider,
  isMagi2Provider,
  isMuseVideo2Provider,
  isWan27VideoProvider,
  isHailuoSizedProvider,
} from "./model-constants.js"
import { MODEL_CATALOG } from "./model-catalog.js"

/** `adaptive` is the aspect default for Seedance 2, MiniMax H3, Wan 3.0 and HappyWan. */
export function uiAspectRatioFill(provider: string): string | undefined {
  if (isSeedance2Provider(provider) || isMinimaxH3Provider(provider) || speaksWan3Request(provider)) return "adaptive"
  // Kling 4.0 (and Flash): `auto` follows the materials (frames / references)
  // and renders 16:9 with none — KIE's own default when the field is omitted.
  // Flash's keyframe endpoint has no `auto`, but it runs only with a start
  // frame, where the ratio is never sent (the clip follows the frame).
  if (isKling4RunnerProvider(provider)) return "auto"
  return undefined
}

/** See the file docstring — per-family on purpose; never a generic
 *  PRICING_DEFAULT_RESOLUTION read (that would move live Seedance nodes from
 *  480p to 720p, in what they render and what they cost). */
export function uiResolutionFill(provider: string): string | undefined {
  if (provider === "kling-4-5-preview" || isWan27VideoProvider(provider) || speaksWan3Request(provider) || isViduQ4Provider(provider) || isKling4RunnerProvider(provider) || isGeminiOmniPerSecondProvider(provider) || provider === "pixverse-v7" || isPixverseV6MaxProvider(provider) || isLtx25Provider(provider) || isMagi2Provider(provider) || isMuseVideo2Provider(provider) || isHailuoSizedProvider(provider)) return PRICING_DEFAULT_RESOLUTION[provider]
  if (isSeedance2Provider(provider)) return MODEL_CATALOG[provider]?.resolutions?.[0]
  return undefined
}

/**
 * Duration the node RENDERS and BILLS when `data.duration` is unset, for the
 * families whose credit identifier declares a duration fallback that is NOT
 * `durations[0]`. Wan 3.0's and HappyWan's bare identifier is the 5s tier while
 * their ladder starts at 2s, and so is Wan 2.7's; Vidu Q4's is the 5s tier while its ladder starts at 3s;
 * PixVerse V6 Max's is the 5s tier while its ladder starts at 1s; MAGI-2's is the 5s tier while its ladder starts at 4s; LTX 2.5's
 * is the 10s tier (the schemas' default) while its ladder starts at 6s; Muse
 * Video 2.0's is the 10s tier while its ladder starts at 4s; the
 * Gemini Omni family's is the 8s tier while its ladder starts at 4s. Everyone else falls back to the first listed duration, so this returns
 * undefined and the caller keeps `durations[0]`.
 */
export function uiDurationFill(provider: string): number | undefined {
  if (provider === "pixverse-v7") return 10
  if (provider === "kling-4-5-preview" || isWan27VideoProvider(provider) || speaksWan3Request(provider) || isViduQ4Provider(provider) || isKling4RunnerProvider(provider) || isPixverseV6MaxProvider(provider) || isMagi2Provider(provider)) return 5
  if (isGeminiOmniProvider(provider)) return 8
  if (isLtx25Provider(provider) || isMuseVideo2Provider(provider)) return MODEL_CATALOG[provider]?.defaultDuration
  return undefined
}
