import { faceMaskingSent, type FaceMasking } from "../../../lib/cast-swap-face-masking.js"
import type { PluginSupports } from "../../../lib/private-plugins/types.js"
import { listEngineEnvironments, platformOf, TREND_PUBLISH_ENVIRONMENTS, type EngineEnvironment } from "../engine-environments.js"

export function trendMaskEffectNeeds(masking: FaceMasking | undefined): string[] {
  if (!masking || masking.mode === "off") return []
  const sent = faceMaskingSent(masking)
  return [
    ...(sent.depthBlur ? [sent.source === "full-depth" ? "depthBlur" : "trendDepthFillBlur"] : []),
    ...(sent.faceMeshParts ? [`faceMeshParts:${sent.faceMeshParts}`] : []),
    ...(sent.faceMeshLayers ? ["trendFaceMeshLayers"] : []),
  ]
}

/** Undefined means the need belongs to a different feature. */
export function supportsTrendMaskEffect(need: string, engine: PluginSupports["castSwap"]): boolean | undefined {
  if (need === "depthBlur") return engine?.depthBlur === true
  if (need === "trendDepthFillBlur") return engine?.trendDepthFillBlur === true
  if (need === "trendFaceMeshLayers") return engine?.trendFaceMeshLayers === true
  if (need.startsWith("faceMeshParts:")) return engine?.faceMeshParts?.some((part) => need === `faceMeshParts:${part}`) === true
  return undefined
}

export function unsupportedTrendMaskEffect(masking: FaceMasking | undefined, engine: PluginSupports["castSwap"]): string | undefined {
  return trendMaskEffectNeeds(masking).find((need) => supportsTrendMaskEffect(need, engine) === false)
}

export function carriesTrendMaskEffects(masking: FaceMasking | undefined): boolean {
  return masking?.depthBlur !== undefined || masking?.faceMeshParts !== undefined || masking?.faceMeshLayers !== undefined
}

export async function trendMaskEffectsPlatformHold(masking: FaceMasking | undefined, environments?: readonly EngineEnvironment[]) {
  if (!carriesTrendMaskEffects(masking)) return null
  const records = environments ?? await listEngineEnvironments()
  const envs = TREND_PUBLISH_ENVIRONMENTS.filter((name) => platformOf(records.find((record) => record.env === name))?.trendMaskEffects !== true)
  if (envs.length === 0) return null
  return {
    code: "platform_unsupported",
    envs,
    message: `The platform in ${envs.join(" and ")} does not yet support depth blur and custom face mesh lines on trends.`,
  }
}
