/**
 * MiniMax Hailuo 3 (`minimax-h3`) request bodies — pure, no I/O.
 *
 * The shared Image to Video / Text to Video runner (providers/kie/video.ts)
 * builds its body and hands it to {@link applyMinimaxH3Params} and
 * {@link minimaxH3TaskModel}; admission builds the same body from the request
 * it is asked about (ee/billing/video-route-request.ts), so what an alternate
 * route is asked about and what it is sent come from these functions alone.
 */
import { normalizeMinimaxH3Resolution } from "@nodaro/shared/models"
import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import type { ProviderOptions } from "../provider.interface.js"

/**
 * MiniMax Hailuo 3 fixed aspect enum. t2v REQUIRES one of these (no adaptive);
 * r2v additionally accepts "adaptive" (its default); i2v has NO aspect param
 * at all (inferred from the frame). docs.kie.ai/market/minimax-h3.
 */
const MINIMAX_H3_FIXED_ASPECTS = new Set(["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"])

/** The references and shape a body is completed with (the runner's options, or the request admission is asked about). */
export type MinimaxH3Options = Pick<ProviderOptions, "referenceImageUrls" | "referenceVideoUrls" | "referenceAudioUrls" | "aspectRatio">

/**
 * Merge MiniMax Hailuo 3 options into the KIE payload (I2V + T2V entry paths).
 *
 * Reuses the shared Seedance-2 input resolver — H3's three KIE endpoints map
 * 1:1 onto the resolver's modes (identical 9/3/3 reference caps and the same
 * frames-fold-into-references semantics), but unlike Seedance each mode is a
 * DIFFERENT KIE task model; the swap happens in {@link minimaxH3TaskModel}
 * right before runKieTask:
 *   first-frame / first-last-frame → minimax-h3/image-to-video
 *   reference (any ref present)    → minimax-h3/reference-to-video
 *   neither (t2v entry path)       → minimax-h3/text-to-video
 *
 * Param hygiene per H3's per-endpoint schemas:
 *   - `resolution` IS an H3 param on all three endpoints (enum 768P | 2K,
 *     default 2K — lever added 2026-08-03): normalized via the shared
 *     normalizeMinimaxH3Resolution and ALWAYS sent, so the render is pinned
 *     to exactly the tier billing collapsed to (anything not 768P → 2K).
 *   - `web_search` / `nsfw_checker` / `generate_audio` are NOT H3 params on
 *     any endpoint — always dropped (audio is always on, there is no toggle).
 *   - `aspect_ratio`: i2v has none (inferred from frame) → dropped; r2v is
 *     optional with an "adaptive" default → forwarded only when documented;
 *     t2v REQUIRES a member of the fixed enum → adaptive/unknown coerce to
 *     "16:9".
 *   - `duration` must be an integer 4-15 (the generic path stringifies).
 */
export function applyMinimaxH3Params(
  input: Record<string, unknown>,
  options: MinimaxH3Options | undefined,
): void {
  // Two-rate resolution lever: normalize and ALWAYS send the KIE enum value —
  // "768P" only for a verified selection, anything else pins the "2K" default
  // explicitly, so the render can never drift from the billed tier (billing
  // collapses through the SAME shared normalize).
  input.resolution = normalizeMinimaxH3Resolution(
    typeof input.resolution === "string" ? input.resolution : undefined,
  )
  delete input.web_search
  delete input.nsfw_checker
  delete input.generate_audio
  if (input.duration !== undefined) input.duration = Number(input.duration)

  const resolved = resolveSeedance2Inputs({
    prompt: typeof input.prompt === "string" ? input.prompt : undefined,
    firstFrameUrl: typeof input.first_frame_url === "string" ? input.first_frame_url : undefined,
    lastFrameUrl: typeof input.last_frame_url === "string" ? input.last_frame_url : undefined,
    refImageUrls: options?.referenceImageUrls,
    refVideoUrls: options?.referenceVideoUrls,
    refAudioUrls: options?.referenceAudioUrls,
  })

  if (resolved.firstFrameUrl) input.first_frame_url = resolved.firstFrameUrl
  else delete input.first_frame_url
  if (resolved.lastFrameUrl) input.last_frame_url = resolved.lastFrameUrl
  else delete input.last_frame_url

  if (resolved.referenceImageUrls.length > 0) input.reference_image_urls = resolved.referenceImageUrls
  else delete input.reference_image_urls
  if (resolved.referenceVideoUrls.length > 0) input.reference_video_urls = resolved.referenceVideoUrls
  else delete input.reference_video_urls
  if (resolved.referenceAudioUrls.length > 0) input.reference_audio_urls = resolved.referenceAudioUrls
  else delete input.reference_audio_urls

  if (resolved.promptSuffix) {
    const base = typeof input.prompt === "string" ? input.prompt : ""
    input.prompt = base ? `${base}\n\n${resolved.promptSuffix}` : resolved.promptSuffix
  }

  // Aspect is normalized AFTER the mode is known (see docstring). The request
  // value can arrive on the input (t2v generic path) or in options (i2v path).
  const raw = (typeof input.aspect_ratio === "string" ? input.aspect_ratio : undefined) ?? options?.aspectRatio
  const rawAspect = raw?.trim()
  const hasFrames = Boolean(input.first_frame_url || input.last_frame_url)
  if (resolved.mode === "reference") {
    const ar = rawAspect === "Auto" || rawAspect === "auto" ? "adaptive" : rawAspect
    if (ar && (ar === "adaptive" || MINIMAX_H3_FIXED_ASPECTS.has(ar))) input.aspect_ratio = ar
    else delete input.aspect_ratio // KIE defaults r2v to adaptive
  } else if (hasFrames) {
    delete input.aspect_ratio // i2v: no aspect param — inferred from the frame
  } else {
    // Pure t2v: aspect_ratio is REQUIRED and the enum has no adaptive member.
    input.aspect_ratio = rawAspect && MINIMAX_H3_FIXED_ASPECTS.has(rawAspect) ? rawAspect : "16:9"
  }
}

/**
 * The KIE task model for a prepared minimax-h3 `input`: any reference array
 * swaps the call onto the reference-to-video endpoint; frames stay on
 * image-to-video; neither (t2v entry path) keeps the map default. Audio refs
 * never appear alone (the resolver pairs them with an image/video ref), but
 * they're checked anyway so a future resolver change can't mis-route.
 */
export function minimaxH3TaskModel(defaultModel: string, input: Record<string, unknown>): string {
  const has = (k: string) => Array.isArray(input[k]) && (input[k] as unknown[]).length > 0
  if (has("reference_image_urls") || has("reference_video_urls") || has("reference_audio_urls")) {
    return "minimax-h3/reference-to-video"
  }
  if (input.first_frame_url || input.last_frame_url) return "minimax-h3/image-to-video"
  return defaultModel
}

/**
 * What the provider bills for a MiniMax H3 render, in its credits
 * (`KIE_CREDIT_USD` each), per second of output plus reference video, at the
 * size it renders (models.ts, the `minimax-h3` entries).
 */
export const MINIMAX_H3_KIE_CREDITS_PER_SEC: Readonly<Record<"2K" | "768P", number>> = { "2K": 36.5, "768P": 22.5 }

/** The input images a run sends free; each one past them is billed {@link MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS}. */
export const MINIMAX_H3_FREE_INPUT_IMAGES = 5

/** What the provider bills for each input image past the first {@link MINIMAX_H3_FREE_INPUT_IMAGES}, in its credits. */
export const MINIMAX_H3_EXTRA_IMAGE_KIE_CREDITS = 11

/** The length the runner sends when none is asked (its default request's `duration`). */
export const MINIMAX_H3_DEFAULT_DURATION_SEC = 6

/**
 * The body the runner sends for a request (the same builder, after the same
 * normalizations): the length as an integer (snapped by the caller), the size,
 * the shape asked and the frames, completed with the references by
 * {@link applyMinimaxH3Params}. A new object: nothing passed in is changed.
 */
export function buildMinimaxH3Body(args: {
  readonly prompt: string
  readonly durationSec: number
  readonly resolution?: string
  readonly aspectRatio?: string
  readonly firstFrameUrl?: string
  readonly lastFrameUrl?: string
  readonly referenceImageUrls: readonly string[]
  readonly referenceVideoUrls: readonly string[]
  readonly referenceAudioUrls: readonly string[]
}): Record<string, unknown> {
  const input: Record<string, unknown> = {
    prompt: args.prompt,
    duration: args.durationSec,
    ...(args.resolution ? { resolution: args.resolution } : {}),
    ...(args.firstFrameUrl ? { first_frame_url: args.firstFrameUrl } : {}),
    ...(args.lastFrameUrl ? { last_frame_url: args.lastFrameUrl } : {}),
  }
  applyMinimaxH3Params(input, {
    referenceImageUrls: [...args.referenceImageUrls],
    referenceVideoUrls: [...args.referenceVideoUrls],
    referenceAudioUrls: [...args.referenceAudioUrls],
    ...(args.aspectRatio ? { aspectRatio: args.aspectRatio } : {}),
  })
  return input
}
