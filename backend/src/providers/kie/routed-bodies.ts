/**
 * A bespoke runner's prepared default request, in the words of the alternate
 * route's request (lib/alternate-route-request.ts, its request table): what a
 * ROUTED send of Wan 3.0, HappyWan, Kling 4.0, Gemini Omni Flash 1.2 or Grok
 * Imagine Video 1.5 is built from. Pure, no I/O; the default body is read, never
 * changed.
 *
 * One rule for every model here: a key the route's request has under its own
 * name is carried as it is; a key with a plain equivalent there is renamed (an
 * image list, a reference video list, the audio lever, "auto" as "adaptive");
 * every other key is carried over unchanged, so the request table, which maps
 * only the keys it knows, finds the run "not offered" (fail closed): a setting
 * the route's request cannot carry never goes missing on the route.
 *
 * Admission builds the same bodies from the request it is asked about
 * (ee/billing/video-route-request.ts), through the same functions, so the
 * request a route decides and prices is the request it is sent.
 */
import { KLING_4_FLASH_KEYFRAME_MODEL } from "./models.js"
import { neutralizeUndeclaredMentions } from "./kling4.js"

type Body = Readonly<Record<string, unknown>>

/** A shape the default provider names "auto", in the route request's word for it ("follow the input"). */
function followInput(aspect: unknown): unknown {
  return aspect === "auto" || aspect === "Auto" ? "adaptive" : aspect
}

/** `body` without `keys`, as a new object. */
function without(body: Body, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !keys.includes(key)))
}

/**
 * Wan 3.0 (`wan-3`, `wan-3-prime`): the default body is already in the route
 * request's shape (frames or reference lists, `aspect_ratio`, an integer
 * `duration`) except the resolution's case (`720P`) and the audio lever's name
 * (`audio`). A seed is carried as it is (the route's request has none).
 */
export function wan3RoutedBody(body: Body): Record<string, unknown> {
  const out = without(body, "audio")
  if (typeof body.resolution === "string") out.resolution = body.resolution.toLowerCase()
  if (typeof body.audio === "boolean") out.generate_audio = body.audio
  return out
}

/**
 * HappyWan (`happywan`, `happywan-prime`): Wan 3.0's request words (its body
 * is built by the same builder), plus its declared reference task type under
 * the route request's name for it. An automatic length (`duration: -1`) is
 * carried as it is.
 *
 * Only a generation (`reference`, or no type) and Extend Video's `extend` are
 * ever sent on the route: an edit runs on the default provider whatever the
 * routing says (decided 2026-12-10, `routeTakesReferenceTaskTypes`). The
 * edit's type is still carried here, because the default send's gate
 * (lib/default-run-gate.ts) reads the routed form of the body it is about to
 * send, and an edit there is never asked about the route.
 */
export function happywanRoutedBody(body: Body): Record<string, unknown> {
  const out = without(wan3RoutedBody(body), "reference_task_type")
  if (body.reference_task_type !== undefined) out.omni_reference_task_type = body.reference_task_type
  return out
}

/**
 * Kling 4.0 (`kling-4`) and Flash (`kling-4-flash`), by the endpoint the body
 * was built for (`taskModel`):
 *   - reference-to-video: the images (`image_urls`, frames among them, named
 *     in the prompt) and reference videos (`video_urls`) as the route's
 *     reference lists; a reference video's sound not kept (`keep_original_sound:
 *     false`, the default) says nothing more. Subjects (`elements`), voices,
 *     HDR (`dynamic_range`) and a kept original sound are carried as they are.
 *   - Flash's keyframe endpoint (a start frame alone): the frame stays the
 *     exact first frame, the shape follows it ("adaptive"), and the prompt's
 *     name for it loses its `@` (the route names no frame).
 * A shape of "auto" is "adaptive". The sound is Kling's own (always on): no
 * lever is sent.
 */
export function kling4RoutedBody(taskModel: string, body: Body): Record<string, unknown> {
  const out = without(body, "image_urls", "video_urls", "keep_original_sound", "aspect_ratio")
  if (Array.isArray(body.image_urls)) out.reference_image_urls = body.image_urls
  if (Array.isArray(body.video_urls)) out.reference_video_urls = body.video_urls
  if (body.keep_original_sound !== undefined && body.keep_original_sound !== false) out.keep_original_sound = body.keep_original_sound
  if (taskModel === KLING_4_FLASH_KEYFRAME_MODEL) {
    out.aspect_ratio = "adaptive"
    if (typeof body.prompt === "string") out.prompt = neutralizeUndeclaredMentions(body.prompt, [])
  } else if (body.aspect_ratio !== undefined) {
    out.aspect_ratio = followInput(body.aspect_ratio)
  }
  return out
}

/**
 * Gemini Omni Flash 1.2, in each of its modes: real frames as they are; the
 * reference images (`image_urls`, frames among them when anything else is
 * wired) as the route's reference images; a video edit's source (`video_list`)
 * as the route's first reference video with the edit task type, its shape
 * left to the source (no `aspect_ratio`). A shape of "auto" is "adaptive".
 * Character ids and a seed (`seeds`) are carried as they are.
 */
export function geminiOmni12RoutedBody(body: Body): Record<string, unknown> {
  const out = without(body, "image_urls", "video_list", "aspect_ratio")
  if (Array.isArray(body.image_urls)) out.reference_image_urls = body.image_urls
  if (Array.isArray(body.video_list)) {
    out.reference_video_urls = body.video_list
    out.omni_reference_task_type = "edit"
  } else if (body.aspect_ratio !== undefined) {
    out.aspect_ratio = followInput(body.aspect_ratio)
  }
  return out
}

/**
 * Grok Imagine Video 1.5: the start and end frames as they are; a loop
 * (`loop_url`, one picture at both ends) as that picture as both frames; the
 * in-between frames (`keyframes`, each a link and its second) as they are. The
 * start image riding `image_urls` too (the second start-frame transport) is the
 * first frame already: dropped from the list. A shape of "auto" is "adaptive".
 */
export function grokVideo15RoutedBody(body: Body): Record<string, unknown> {
  const out = without(body, "loop_url", "image_urls", "aspect_ratio")
  if (typeof body.loop_url === "string") {
    out.first_frame_url = body.loop_url
    out.last_frame_url = body.loop_url
  }
  const start = out.first_frame_url
  if (Array.isArray(body.image_urls) && !(body.image_urls.length === 1 && body.image_urls[0] === start)) out.image_urls = body.image_urls
  if (body.aspect_ratio !== undefined) out.aspect_ratio = followInput(body.aspect_ratio)
  return out
}
