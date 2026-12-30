/**
 * What a Generate Video Pro or an Edit Video Pro run is priced on, read off the
 * node's data as a workflow run sends it. The payload builder writes these
 * levers on the job, the executor prices the job's payload, and a workflow's
 * estimate prices the same levers off the saved node, so none of them can read
 * a setting, or its default, another way.
 */
import { videoProSeconds } from "@nodaro/render-rules"
import { GVP_DEFAULT_PROVIDER } from "@nodaro/shared/models"

type Fields = Readonly<Record<string, unknown>>

/**
 * A run its price refuses (segments the model cannot render, a model the node
 * does not offer): it stops there, before anything is held. A route answers it
 * as a 400 with its sentence (`lib/http-errors.ts`, which knows it by this name).
 */
export class VideoProRunRefusedError extends Error {
  override readonly name = "VideoProRunRefusedError"
}

/** The size a Generate Video Pro run that names none renders at. */
const GENERATE_VIDEO_PRO_DEFAULT_RESOLUTION = "720p"

// The levers and what its price is asked are one with the editor's own Run (@nodaro/render-rules).
export { generateVideoProLevers, generateVideoProPricingArgs } from "@nodaro/render-rules"

/** The base credits a priced Generate Video Pro run reserves. */
export function generateVideoProReserveBase(payload: Fields, pricing: { readonly feeBase: number; readonly reserveBase: number }): number {
  // PLAN-ONLY reserves the plan fee only (mirror of the plugin route's own
  // computeCredits: max(2, feeBase)) — the engine makes zero provider calls in
  // this mode and commits the reserved amount at completion, so reserving
  // reserveBase here would bill the full video price for a plan.
  return payload.planOnly === true ? Math.max(2, pricing.feeBase) : pricing.reserveBase
}

/** What the run's routed price reads of its payload, for a model an admin routed for the service. */
export function generateVideoProRouteArgs(payload: Fields) {
  return {
    ...(payload.extendVideoUrl ? { hasOpeningVideo: true } : {}),
    provider: String(payload.provider ?? GVP_DEFAULT_PROVIDER),
    resolution: String(payload.resolution ?? GENERATE_VIDEO_PRO_DEFAULT_RESOLUTION),
    renderMethod: String(payload.renderMethod ?? "extend"),
    generateAudio: typeof payload.generateAudio === "boolean" ? payload.generateAudio : undefined,
  }
}

/** The levers of an Edit Video Pro node its price reads, as the run's payload carries them. */
export function editVideoProLevers(data: Fields) {
  return {
    mode: (data.mode as string | undefined) ?? "replace",
    spanStart: videoProSeconds(data.spanStart),
    spanEnd: videoProSeconds(data.spanEnd),
    provider: (data.provider as string | undefined) ?? GVP_DEFAULT_PROVIDER,
  }
}

/** What `computeEditVideoProPricing` is asked for an Edit Video Pro payload, its source aside; undefined for a mode it does not price. */
export function editVideoProPricingArgs(payload: Fields): { provider: string; spanStart: number; spanEnd: number } | undefined {
  if (((payload.mode as string | undefined) ?? "replace") !== "replace") return undefined
  const spanStart = Number(payload.spanStart ?? 0)
  return {
    provider: String(payload.provider ?? GVP_DEFAULT_PROVIDER),
    spanStart,
    spanEnd: Number(payload.spanEnd ?? spanStart + 8),
  }
}
