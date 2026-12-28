import { GROK_IMAGINE_RESOLUTIONS } from "@nodaro/shared/model-catalog"
import { hailuoRender, isGrokExtendSourceModel, isHailuoSizedProvider, isSeedanceV1Provider, isWan27VideoProvider, wanRun } from "@nodaro/shared/models"

import { grokImagineKieCredits } from "./grok-imagine-cost.js"
import { hailuoKieCredits } from "./hailuo-cost.js"
import { kling2SendKieCredits } from "./kling-cost.js"
import { seedanceV1KieCredits } from "./seedance-v1.js"
import { wan27VideoKieCredits } from "./wan-2-7-video.js"
import { wanListedKieCredits } from "./wan-cost.js"

/**
 * What KIE lists, in KIE credits, for the clip a request asks for: its seconds,
 * size and sound, one line per model family it bills by the clip. Read from the
 * body that was SENT, so it is the clip that was rendered. A job records it as
 * its cost when the task's own record states no bill, and the credit audit
 * expects it. Undefined for a model with one flat figure (its models.ts entry).
 */
export function listedClipKieCredits(provider: string, sent: Readonly<Record<string, unknown>>): number | undefined {
  const credits = clipKieCredits(provider, sent)
  // Rates have two decimals at most: whole products are kept free of float noise.
  return credits === undefined ? undefined : Math.round(credits * 10_000) / 10_000
}

function clipKieCredits(provider: string, sent: Readonly<Record<string, unknown>>): number | undefined {
  if (isWan27VideoProvider(provider)) return wan27VideoKieCredits(sent.resolution, Number(sent.duration))
  if (isSeedanceV1Provider(provider)) return seedanceV1KieCredits(provider, sent)
  if (isHailuoSizedProvider(provider)) return hailuoKieCredits(provider, hailuoRender(provider, { resolution: sent.resolution, duration: Number(sent.duration) }))
  const grokSize = isGrokExtendSourceModel(provider) ? GROK_IMAGINE_RESOLUTIONS.find((r) => r === sent.resolution) : undefined
  if (grokSize) return grokImagineKieCredits(grokSize, Number(sent.duration))
  // `wan` runs from text and `wan-i2v` from an image; Wan Turbo costs the same from either.
  const wan = wanRun(provider, provider === "wan" ? "text-to-video" : "image-to-video", { duration: sent.duration, resolution: sent.resolution })
  if (wan) return wanListedKieCredits(wan)
  return kling2SendKieCredits(provider, sent)
}
