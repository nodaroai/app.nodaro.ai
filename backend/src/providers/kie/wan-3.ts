/**
 * Wan 3.0 request bodies (`wan-3`, `wan-3-prime`) — pure, no I/O.
 *
 * One KIE id per model serves every mode, so the mode is expressed purely by
 * which input keys the body carries. The generic createTask builder cannot
 * serve Wan 3 on four axes, which is why this builder exists:
 *   - `duration` must be an INTEGER (the generic path sends `String(snapped)`,
 *     which the Wan schema rejects);
 *   - `resolution` is an UPPERCASE enum (480P/720P/1080P) while every Nodaro
 *     vocabulary — catalog, credit composites, config panels — is lowercase, so
 *     the case normalization lives HERE, at the wire, and nowhere else;
 *   - the native-audio lever is `audio`, not `sound`/`generate_audio`;
 *   - frames and reference arrays are mutually exclusive and need assembling.
 *
 * The runner (providers/kie/video.ts `runWan3`) normalizes the reference
 * images and snaps the length first; admission builds the same body from the
 * request it is asked about (ee/billing/video-route-request.ts), so what an
 * alternate route is asked about and what it is sent come from this one
 * builder.
 */
import { applyVideoAudioToggle, normalizeWan3Resolution, SEEDANCE_2_REF_LIMITS, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import { getModel } from "@nodaro/shared/model-catalog"
import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { snapAspectRatioToken } from "../video/aspect-ratio.js"

/** The length a Wan 3 run renders when it asks none (or 0, or the -1 "model chooses" sentinel). */
export const WAN_3_DEFAULT_DURATION_SEC = 5

/**
 * Resolve the aspect_ratio Wan 3 will accept.
 *
 * `adaptive` is the enum DEFAULT and the match-the-input option, and it is NOT
 * a ratio — `snapAspectRatioToken` returns undefined for non-ratio tokens and
 * `closestAspectRatio` skips unparseable candidates, so "adaptive" can never be
 * PRODUCED by a snap. It is therefore special-cased BEFORE any snapping: a
 * missing value, "Auto"/"auto" and "adaptive" itself all resolve to "adaptive".
 * A ratio the model declares passes through untouched; anything else (21:9,
 * 4:5, 5:4, 9:21 all pass the route's Zod enum) snaps to the nearest RATIO the
 * catalog declares — the non-ratio member is filtered out of the candidates so
 * the snap can only return a real ratio.
 */
export function resolveWan3Aspect(modelKey: string, requested: string | undefined): string {
  const token = requested?.trim()
  if (!token || token === "Auto" || token === "auto" || token === "adaptive") return "adaptive"
  const declared = getModel(modelKey)?.aspectRatios ?? []
  if (declared.includes(token)) return token
  return snapAspectRatioToken(token, declared.filter((r) => r !== "adaptive")) ?? "adaptive"
}

export interface Wan3RequestArgs {
  /** OUR Nodaro key (`wan-3` / `wan-3-prime`). */
  modelKey: string
  prompt: string
  /** Already snapped to the model's durations. */
  durationSec: number
  /** Any spelling; an unknown or absent value pins the 720P default tier. */
  resolution?: string
  aspectRatio?: string
  firstFrameUrl?: string
  lastFrameUrl?: string
  referenceImageUrls?: readonly string[]
  referenceVideoUrls?: readonly string[]
  referenceAudioUrls?: readonly string[]
  /** The caller's neutral audio intent (`applyVideoAudioToggle`); none keeps the explicit `audio: true`. */
  audio?: { sound?: boolean; generateAudio?: boolean }
  /** Forwarded only when it is a real seed (0 or more) and the model takes one. */
  seed?: number
  omitSeed?: boolean
}

export interface Wan3Request {
  input: Record<string, unknown>
  /** Trailing reference images dropped to fit the model's image cap. */
  droppedRefImages: number
  /** The cap that dropped them. */
  imageCap: number
}

export function buildWan3Request(args: Wan3RequestArgs): Wan3Request {
  const input: Record<string, unknown> = {
    prompt: args.prompt,
    // Case-insensitive normalize; an unknown or absent value pins the 720P
    // default tier, so the render can never exceed the tier the credit
    // identifier billed (billing collapses through the SAME shared default).
    resolution: normalizeWan3Resolution(args.resolution),
    aspect_ratio: resolveWan3Aspect(args.modelKey, args.aspectRatio),
    // INTEGER on purpose — see the module docstring.
    duration: args.durationSec,
    // KIE's own default is `true`; sent explicitly so the audit log and
    // deriveKieEgressDimensions see the value that actually rendered.
    audio: true,
  }
  // Neutral sound/generateAudio intent → Wan's own `audio` boolean, via the
  // single VIDEO_AUDIO_CAPABILITY dispatch point (field: "audio"). No intent
  // leaves the explicit `true` above in place.
  applyVideoAudioToggle(input, args.modelKey, args.audio)

  // Frames and the reference_* arrays are MUTUALLY EXCLUSIVE on the Wan wire —
  // exactly the contract resolveSeedance2Inputs already encodes. Reusing it
  // means a frame is DEMOTED into reference_image_urls (after the user's own
  // images, so their ordinals don't shift) and bound in prose, rather than the
  // run being rejected for combining the two.
  const limits = {
    ...SEEDANCE_2_REF_LIMITS,
    ...(VIDEO_REF_LIMITS_BY_PROVIDER[args.modelKey] ?? {}),
  }
  const resolved = resolveSeedance2Inputs({
    prompt: args.prompt,
    firstFrameUrl: args.firstFrameUrl,
    lastFrameUrl: args.lastFrameUrl,
    refImageUrls: args.referenceImageUrls,
    refVideoUrls: args.referenceVideoUrls,
    refAudioUrls: args.referenceAudioUrls,
    limits,
  })

  if (resolved.firstFrameUrl) input.first_frame_url = resolved.firstFrameUrl
  if (resolved.lastFrameUrl) input.last_frame_url = resolved.lastFrameUrl
  if (resolved.referenceImageUrls.length > 0) input.reference_image_urls = resolved.referenceImageUrls
  if (resolved.referenceVideoUrls.length > 0) input.reference_video_urls = resolved.referenceVideoUrls
  if (resolved.referenceAudioUrls.length > 0) input.reference_audio_urls = resolved.referenceAudioUrls
  if (resolved.promptSuffix) {
    const base = typeof input.prompt === "string" ? input.prompt : ""
    input.prompt = base ? `${base}\n\n${resolved.promptSuffix}` : resolved.promptSuffix
  }

  // Omit the -1 "random" sentinel (and any negative); only forward real seeds.
  if (!args.omitSeed && args.seed !== undefined && args.seed >= 0) {
    input.seed = args.seed
  }

  // `reference_file_urls`, `reference_link_urls` and `nsfw_checker` are
  // deliberately never emitted (declared out of scope for this launch).
  return { input, droppedRefImages: resolved.droppedRefImages, imageCap: limits.images }
}
