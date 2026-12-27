// @registry-lookup reads the price rows a Pro run is priced from, each by its id (a rate a second, the run's fee)
import { STATIC_CREDIT_COSTS } from "./credits.js"
import { editVideoProPricingFrom, probeEditedVideo, type EditVideoProPricing } from "./edit-video-pro-credits.js"
import { generateVideoProContinuationPricingFrom, generateVideoProPricingFrom, type GenerateVideoProPricing, type GenerateVideoProPricingArgs } from "./generate-video-pro-credits.js"
import { pricedWithStoredRows, type RefVideoRowBase } from "./seedance2-ref-video-credits.js"

/**
 * What a Generate Video Pro or an Edit Video Pro run reserves: the closed forms
 * of generate-video-pro-credits.ts and edit-video-pro-credits.ts over the price
 * rows, and over the video an edit cuts into, read off its file. A module of
 * its own, so credits.ts can price a workflow with those closed forms
 * (video-pro-node-estimate.ts) without an import cycle.
 */

const code: RefVideoRowBase = (id) => STATIC_CREDIT_COSTS[id]

/** A Generate Video Pro run's price. */
export function computeGenerateVideoProPricing(args: GenerateVideoProPricingArgs): Promise<GenerateVideoProPricing> {
  return pricedWithStoredRows((stored) => generateVideoProPricingFrom(args, { code, stored }))
}

/** The price of a run that renders a stopped or finished one again from a segment on, or some of its segments. */
export function computeGenerateVideoProContinuationPricing(args: Parameters<typeof generateVideoProContinuationPricingFrom>[0]): Promise<GenerateVideoProPricing> {
  return pricedWithStoredRows((stored) => generateVideoProContinuationPricingFrom(args, { code, stored }))
}

/** An Edit Video Pro run's price. */
export async function computeEditVideoProPricing(args: {
  provider: string
  sourceUrl?: string
  spanStart: number
  spanEnd: number
}): Promise<EditVideoProPricing> {
  // Priced without the file first: a model that is not offered, or has no price, is refused before the file is read.
  const unread = editVideoProPricingFrom(args, null, code)
  const probe = args.sourceUrl ? await probeEditedVideo(args.sourceUrl) : null
  return probe ? editVideoProPricingFrom(args, probe, code) : unread
}
