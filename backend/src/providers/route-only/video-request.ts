/**
 * The request a run of a video model served only by a route (`routeOnly`,
 * decided 2026-12-21) is sent with, in the words of the route request
 * (lib/alternate-route-request.ts, its body table). Pure, no I/O.
 *
 * Such a model has no default provider, so no default request exists to
 * mirror: the body is built straight from the call, the way admission builds
 * the request it asks the route about (ee/billing/video-route-request.ts
 * `admissionRouteRequest`, then `seatedLikeTheProvider`):
 *   - the call's settings are judged by the ONE table admission reads
 *     (lib/route-only-levers.ts): one the model does not offer (another
 *     model's setting left on the node) is dropped; one it offers that the
 *     request cannot carry fails the run (admission refused such a run before
 *     its hold, so a send meets one only if admission was skipped);
 *   - every setting the call leaves unset is filled by the ONE rule admission
 *     reads (`routeRequestSettings`, @nodaro/render-rules), from the model's
 *     own row (`ROUTE_ONLY_VIDEO_ROUTES`), with the length an unset request is
 *     priced at, the voiced reading admission makes, and the pictures it
 *     sends (a ratio the model renders only from a picture, on a call with
 *     none, is the one it renders: `pictureOnlyAspectRatios`);
 *   - a negative prompt is folded into the prompt as the default request
 *     folds it (`applyVideoNegativePrompt`);
 *   - frames and references are seated as the Seedance input resolver seats
 *     them (`resolveSeedance2Inputs`, the resolver admission reads), with the
 *     aspect ratio it is then sent at (`seedanceSentAspect`).
 */
import { routeRequestSettings } from "@nodaro/render-rules"
import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { applyVideoNegativePrompt, pricedOutputDurationSec, SEEDANCE_2_REF_LIMITS, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import { seedanceSentAspect } from "../../lib/seedance-request-shape.js"
import { videoRequestSendsPicture } from "../../lib/video-request-norm.js"
import { routeOnlyEntryOf, routeOnlyVideoOptions } from "../../lib/route-only-levers.js"
import type { ProviderOptions } from "../provider.interface.js"

/** A video call as the router hands it to the provider. */
export interface RouteOnlyVideoCall {
  readonly model: string
  readonly prompt: string | undefined
  /** The start frame (image-to-video); absent on a text-to-video call. */
  readonly imageUrl?: string
  readonly endFrameUrl?: string
  readonly duration?: number
  /** The text-to-video call's own aspect ratio argument (an option's wins). */
  readonly aspectRatio?: string
  readonly options?: ProviderOptions
  /**
   * The call is a voiced run's voice send (the voiced-video lane's first
   * send, its sound the dialogue track in its reference audio): read as
   * admission reads the job (`routeRequestVoiced`), so sound is off.
   */
  readonly voiced?: boolean
}

const urls = (v: unknown): string[] => (Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && u.length > 0) : [])

/**
 * The routed body of a call (see the module doc), or the settings it carries
 * that the route request cannot (`uncarried`, never empty then).
 */
export function routeOnlyVideoBody(call: RouteOnlyVideoCall): { body: Record<string, unknown> } | { uncarried: string[] } {
  const entry = routeOnlyEntryOf(call.model)
  if (!entry) return { uncarried: ["model"] }
  const judged = routeOnlyVideoOptions(entry, call.options)
  if (judged.refused.length > 0) return { uncarried: judged.refused }
  const o = judged.options
  // Whether the call sends a picture, as admission reads the job: a ratio the
  // model renders only from one (Seedance 2.6's "adaptive", decided 2026-12-21)
  // is sent as the one it renders with none (16:9).
  const pictured = videoRequestSendsPicture({ imageUrl: call.imageUrl, endFrameUrl: call.endFrameUrl, referenceImageUrls: o.referenceImageUrls })
  const asked = routeRequestSettings({
    model: call.model,
    resolution: o.resolution,
    duration: call.duration,
    aspectRatio: o.aspectRatio ?? call.aspectRatio,
    generateAudio: o.generateAudio,
    sound: o.sound,
    draft: o.draft,
    referenceTaskType: o.referenceTaskType,
    voiced: call.voiced === true,
    // The seconds its price id names, read as the hold read them: what an unset length is asked at.
    pricedSec: pricedOutputDurationSec(call.model, call.duration),
    pictured,
  })
  const limits = { ...SEEDANCE_2_REF_LIMITS, ...(VIDEO_REF_LIMITS_BY_PROVIDER[call.model] ?? {}) }
  const prompt = applyVideoNegativePrompt(call.prompt ?? "", o.negativePrompt, call.model).prompt ?? ""
  const seated = resolveSeedance2Inputs({
    prompt,
    firstFrameUrl: call.imageUrl,
    lastFrameUrl: call.endFrameUrl,
    refImageUrls: urls(o.referenceImageUrls),
    refVideoUrls: urls(o.referenceVideoUrls),
    refAudioUrls: urls(o.referenceAudioUrls),
    limits,
  })
  const aspectRatio = seedanceSentAspect(call.model, asked.aspectRatio, {
    ...(seated.firstFrameUrl ? { firstFrameUrl: seated.firstFrameUrl } : {}),
    ...(seated.lastFrameUrl ? { lastFrameUrl: seated.lastFrameUrl } : {}),
    referenceImageCount: seated.referenceImageUrls.length,
    referenceVideoCount: seated.referenceVideoUrls.length,
  })
  const body: Record<string, unknown> = {
    prompt: seated.promptSuffix ? [prompt, seated.promptSuffix].filter(Boolean).join("\n\n") : prompt,
    ...(asked.resolution !== undefined ? { resolution: asked.resolution } : {}),
    ...(asked.durationSec !== undefined ? { duration: asked.durationSec } : {}),
    ...(aspectRatio !== undefined ? { aspect_ratio: aspectRatio } : {}),
    ...(asked.generateAudio !== undefined ? { generate_audio: asked.generateAudio } : {}),
    ...(o.draft === true ? { draft: true } : {}),
    ...(o.outputFormat === "mov" ? { output_format: "mov" } : {}),
    ...(o.referenceTaskType ? { omni_reference_task_type: o.referenceTaskType } : {}),
    ...(seated.firstFrameUrl ? { first_frame_url: seated.firstFrameUrl } : {}),
    ...(seated.lastFrameUrl ? { last_frame_url: seated.lastFrameUrl } : {}),
    ...(seated.referenceImageUrls.length > 0 ? { reference_image_urls: seated.referenceImageUrls } : {}),
    ...(seated.referenceVideoUrls.length > 0 ? { reference_video_urls: seated.referenceVideoUrls } : {}),
    ...(seated.referenceAudioUrls.length > 0 ? { reference_audio_urls: seated.referenceAudioUrls } : {}),
  }
  return { body }
}
