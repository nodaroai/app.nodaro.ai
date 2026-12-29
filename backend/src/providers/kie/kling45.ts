/**
 * Kling 4.5 Preview request bodies — pure, no I/O.
 *
 * One Nodaro id over three KIE requests, picked by what the run carries:
 *   - `kling-4.5-preview/text-to-video`: nothing wired;
 *   - `kling-4.5-preview/image-to-video`: a start frame (and an end frame),
 *     which replace `aspect_ratio`;
 *   - `kling-4.5-preview/reference-to-video` (decided 2026-12-27,
 *     docs.kie.ai/market/kling/v4-5-preview-reference-to-video): any reference
 *     picture. It takes 1-9 pictures and no frame field, so a wired start or
 *     end frame joins the pictures after the caller's own and is named in the
 *     prompt as the opening or closing frame (`placeFramesAfterReferences`, the
 *     platform's one rule); at 9 the frames are kept and trailing pictures are
 *     left out. Its ratio is one of six (no `auto`), its prompt at most 20000
 *     characters, and it refuses a prompt that names a picture it was not sent.
 *
 * A draft and a silent run exist only through the alternate route, which takes
 * no reference picture for this model: neither is built beside pictures.
 */
import { KLING_45_PREVIEW_REFERENCE_PROMPT_MAX, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import { FRAME_SENTENCE_JOIN, placeFramesAfterReferences } from "@nodaro/prompts/assembly"
import { KLING_45_PREVIEW_REFERENCE_MODEL } from "./models.js"

/** The most pictures the reference request takes, frames among them. */
export const KLING_45_PREVIEW_MAX_PICTURES = VIDEO_REF_LIMITS_BY_PROVIDER["kling-4-5-preview"]?.images ?? 9

/** The ratios the reference request takes (it has no `auto`). */
const REFERENCE_ASPECTS: ReadonlySet<string> = new Set(["16:9", "9:16", "1:1", "21:9", "4:3", "3:4"])
/** The ratio a reference run is sent when it names none the request takes: the request's own default. */
const REFERENCE_DEFAULT_ASPECT = "16:9"

const isAuto = (aspect: string | undefined) => /^(auto|adaptive)$/i.test(aspect ?? "")

/** The reference pictures of a run that carry something: blank entries take no seat. */
export function kling45ReferencePictures(urls: readonly (string | undefined)[] | undefined): string[] {
  return (urls ?? []).filter((u): u is string => typeof u === "string" && u.trim().length > 0)
}

/**
 * `prompt` with the `@` dropped from every `@image_N` the request does not
 * carry (N outside 1..`pictures`): the reference request refuses a prompt that
 * names a picture it was not sent. Anything else that starts with `@` is plain
 * text to it and is left alone.
 */
function neutralizeMissingPictures(prompt: string, pictures: number): string {
  return prompt.replace(/@image_(\d+)(?![A-Za-z0-9_])/g, (whole, digits: string) => {
    const n = Number(digits)
    return n >= 1 && n <= pictures ? whole : whole.slice(1)
  })
}

export interface Kling45RequestArgs {
  prompt: string
  durationSec?: number
  resolution?: string
  aspectRatio?: string
  firstFrameUrl?: string
  lastFrameUrl?: string
  /** The caller's own reference pictures, in order. Any of them makes the run a reference run. */
  referenceImageUrls?: readonly (string | undefined)[]
  draft?: boolean
  generateAudio?: boolean
}

/** The reference request's body, and what was left out of it. */
function kling45ReferenceRequest(args: Kling45RequestArgs, pictures: readonly string[], duration: number, resolution: string) {
  const placed = placeFramesAfterReferences({
    prompt: args.prompt,
    firstFrameUrl: args.firstFrameUrl,
    lastFrameUrl: args.lastFrameUrl,
    refImageUrls: pictures,
    imageCap: KLING_45_PREVIEW_MAX_PICTURES,
  })
  const own = args.prompt.trim() ? neutralizeMissingPictures(args.prompt, placed.imageUrls.length) : ""
  // The composers size the prompt to this request's length less the frame sentence
  // (`effectiveVideoPromptCeiling` with the run), so this cut is the backstop for a
  // caller that composed none: the sentence that names a wired frame is kept.
  const suffix = placed.promptSuffix ? `${FRAME_SENTENCE_JOIN}${placed.promptSuffix}` : ""
  const room = Math.max(0, KLING_45_PREVIEW_REFERENCE_PROMPT_MAX - (own ? suffix.length : placed.promptSuffix.length))
  const prompt = own ? `${own.slice(0, room)}${suffix}` : placed.promptSuffix
  if (!prompt.trim()) throw new Error("A prompt is required with reference pictures")
  const asked = args.aspectRatio?.trim()
  const body = {
    prompt,
    image_urls: placed.imageUrls,
    aspect_ratio: asked && REFERENCE_ASPECTS.has(asked) ? asked : REFERENCE_DEFAULT_ASPECT,
    resolution,
    duration,
  }
  return { body, droppedReferenceImages: placed.droppedRefImages }
}

/**
 * The request of a Kling 4.5 Preview run: its default body (`body`) and the KIE
 * model it is sent to (`taskModel`, absent: the lane's own, text or frames),
 * and the same request in the alternate route's words (`routed`). The two frame
 * fields replace `aspect_ratio` on the image request.
 */
export function kling45Request(args: Kling45RequestArgs) {
  const { firstFrameUrl, lastFrameUrl, prompt, draft } = args
  const duration = args.durationSec ?? 5
  const resolution = draft ? "480p" : args.resolution ?? "1080p"
  const requiresRoute = draft === true || args.generateAudio === false
  const aspect = isAuto(args.aspectRatio) ? "auto" : args.aspectRatio ?? "16:9"
  if (!Number.isInteger(duration) || duration < (requiresRoute ? 4 : 3) || duration > 45) throw new Error("Invalid Kling 4.5 Preview duration")
  if (!["480p", "1080p"].includes(resolution)) throw new Error("Invalid Kling 4.5 Preview resolution")
  const pictures = kling45ReferencePictures(args.referenceImageUrls)
  if (pictures.length > 0) {
    if (requiresRoute) throw new Error("Draft and silent generation take no reference pictures")
    const { body, droppedReferenceImages } = kling45ReferenceRequest(args, pictures, duration, resolution)
    // In the route's words the pictures are its reference images and the run declares itself a
    // reference run, the type the route takes none of for this model (`routeTakesReferenceTaskTypes`).
    const { image_urls, ...rest } = body
    return {
      body, requiresRoute: false, taskModel: KLING_45_PREVIEW_REFERENCE_MODEL, droppedReferenceImages,
      routed: { ...rest, reference_image_urls: image_urls, omni_reference_task_type: "reference", generate_audio: true, draft: false },
    }
  }
  if (lastFrameUrl && !firstFrameUrl) throw new Error("An end frame needs a start frame")
  if ((!firstFrameUrl || requiresRoute) && !prompt.trim()) throw new Error("A prompt is required for this run")
  if (requiresRoute && (aspect === "auto" || (!draft && resolution === "480p"))) throw new Error("Choose a fixed aspect ratio and either Draft or 1080p")
  const body = {
    duration, resolution,
    ...(prompt.trim() ? { prompt } : {}),
    ...(firstFrameUrl ? { first_frame_url: firstFrameUrl } : { aspect_ratio: aspect }),
    ...(lastFrameUrl ? { last_frame_url: lastFrameUrl } : {}),
  }
  return {
    body, requiresRoute, taskModel: undefined, droppedReferenceImages: 0,
    routed: { ...body, aspect_ratio: aspect, generate_audio: args.generateAudio !== false, draft: draft === true },
  }
}

/**
 * A default body of Kling 4.5 Preview in the alternate route's words, by the
 * KIE model it was built for: the reference request's pictures as the route's
 * reference images, declared a reference run (the type the default send's gate
 * reads, and the route takes none of for this model, so the route is never
 * asked about it); the text and frame requests as they are.
 */
export function kling45RoutedBody(taskModel: string, body: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (taskModel !== KLING_45_PREVIEW_REFERENCE_MODEL) return { ...body }
  const { image_urls, ...rest } = body
  return { ...rest, reference_image_urls: image_urls, omni_reference_task_type: "reference" }
}
