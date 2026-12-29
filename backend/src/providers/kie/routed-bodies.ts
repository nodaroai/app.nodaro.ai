/**
 * A bespoke runner's prepared default request, in the words of the alternate
 * route's request (lib/alternate-route-request.ts, its request table): what a
 * ROUTED send of Wan 3.0, HappyWan, Kling 4.0, Gemini Omni Flash 1.2, Grok
 * Imagine Video 1.5 or Muse Video 2.0 is built from. Pure, no I/O; the default body is read, never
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
import { isGeminiOmniPerSecondProvider, isGrokVideo15Provider, isHappyWanProvider, isKling4RunnerProvider, isMuseVideo2Provider, speaksWan3Request } from "@nodaro/shared/models"
import { KLING_4_FLASH_KEYFRAME_MODEL } from "./models.js"
import { neutralizeUndeclaredMentions } from "./kling4.js"
import { kling45RoutedBody } from "./kling45.js"
import { platformMediaMentions } from "./image-mentions.js"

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
 * A generation (`reference`, or no type) and Extend Video's `extend` are sent
 * on the route wherever it is chosen; an edit only in the environments whose
 * switch says so (`routeSwitchableTaskTypes`, @nodaro/render-rules), and on
 * the default provider everywhere else, whatever the routing says. The type is
 * carried here either way, because the default send's gate
 * (lib/default-run-gate.ts) reads the routed form of the body it is about to
 * send ({@link defaultSendGateBody}), and an edit the route does not take here
 * is never asked about the route.
 */
export function happywanRoutedBody(body: Body): Record<string, unknown> {
  const out = without(wan3RoutedBody(body), "reference_task_type")
  if (body.reference_task_type !== undefined) out.omni_reference_task_type = body.reference_task_type
  return out
}

/**
 * A default body of the Wan 3.0 request (`speaksWan3Request`: Wan 3.0 and
 * HappyWan, each with Prime) in the route request's words, as its runner
 * (`runWan3`, providers/kie/video.ts) hands the route: HappyWan's words for a
 * HappyWan model, Wan 3.0's for the others.
 */
export function wan3RequestRoutedBody(modelKey: string, body: Body): Record<string, unknown> {
  return isHappyWanProvider(modelKey) ? happywanRoutedBody(body) : wan3RoutedBody(body)
}

/**
 * The view of a default request of `modelKey` that THE default send's gate
 * (lib/default-run-gate.ts) is handed, from the body as it is sent and the
 * task model (endpoint) it was built for. One function for both places a
 * routed run's saved default request is sent from — the worker's lane (each
 * bespoke runner below) and the recovery's resend
 * (lib/reconcile/alternate-route.ts `sendSavedDefault`, with the task model
 * saved beside the body) — so the two can never judge one request apart.
 *
 * Each model whose runner builds a routed form of its own is handed that form,
 * picked by the same tests the runners' dispatch uses: the Wan 3.0 request
 * family ({@link wan3RequestRoutedBody}, which names a HappyWan request's
 * reference task type where the gate reads it, `omni_reference_task_type`),
 * Kling 4.5 Preview (`kling45RoutedBody`, by the endpoint: a run with reference
 * pictures is named a reference run, a type the route takes none of for it),
 * Kling 4.0 and Flash ({@link kling4RoutedBody}, by the endpoint), Gemini Omni
 * Flash 1.2 ({@link geminiOmni12RoutedBody}) and Grok Imagine Video 1.5
 * ({@link grokVideo15RoutedBody}): the keys the gate builds the route service's
 * question from. Every other model: the body as it is (its runner hands its
 * gate the body it sends).
 */
export function defaultSendGateBody(modelKey: string, taskModel: string, body: Body): Readonly<Record<string, unknown>> {
  if (modelKey === "pixverse-v7") return pixverseV7RoutedBody(body)
  if (modelKey === "kling-4-5-preview") return kling45RoutedBody(taskModel, body)
  if (speaksWan3Request(modelKey)) return wan3RequestRoutedBody(modelKey, body)
  if (isKling4RunnerProvider(modelKey)) return kling4RoutedBody(taskModel, body)
  if (isGeminiOmniPerSecondProvider(modelKey)) return geminiOmni12RoutedBody(body)
  if (isGrokVideo15Provider(modelKey)) return grokVideo15RoutedBody(body)
  if (isMuseVideo2Provider(modelKey)) return museVideo2RoutedBody(body)
  return body
}

/**
 * Muse Video 2.0 (`muse-video-2`, muse-video-2.ts): the reference lists under
 * the route request's names (`reference_images` / `reference_videos` /
 * `reference_audios` as `reference_image_urls` / `reference_video_urls` /
 * `reference_audio_urls`; a start frame is already one of the images, named in
 * the prompt), `ratio` as `aspect_ratio` ("auto" as "adaptive"), the prompt's
 * mentions in the platform's spelling (`@image_N` / `@video_N` / `@audio_N`:
 * the model's `@Image1` is the route's `@image_1`), and the sound the clip
 * always carries (`generate_audio: true`; the model has no lever). Extend
 * Video's previous video (`previous_video`) is the request's declared
 * extension: `omni_reference_task_type: "extend"` with the clip as the first
 * reference video. The route takes no extension of this model (its entry
 * lists only `reference`, decided 2026-12-20), so the default send's gate
 * reads that type and never asks the route about it. Every other key is
 * carried over as it is.
 */
export function museVideo2RoutedBody(body: Body): Record<string, unknown> {
  const out = without(body, "reference_images", "reference_videos", "reference_audios", "previous_video", "ratio", "prompt")
  if (body.reference_images !== undefined) out.reference_image_urls = body.reference_images
  const previous = typeof body.previous_video === "string" && body.previous_video ? [body.previous_video] : []
  if (previous.length > 0) out.omni_reference_task_type = "extend"
  if (body.reference_videos !== undefined || previous.length > 0) {
    out.reference_video_urls = [...previous, ...(Array.isArray(body.reference_videos) ? body.reference_videos : [])]
  }
  if (body.reference_audios !== undefined) out.reference_audio_urls = body.reference_audios
  if (body.ratio !== undefined) out.aspect_ratio = followInput(body.ratio)
  if (body.prompt !== undefined) out.prompt = typeof body.prompt === "string" ? platformMediaMentions(body.prompt) : body.prompt
  out.generate_audio = true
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

/** Translate the named media in the prepared request to ordered route references.
 * The same translation feeds the default send guard and the alternate send. */
export function pixverseV7RoutedBody(body: Body): Record<string, unknown> {
  const out = without(body, "quality", "generate_audio_switch", "image_urls", "image_references", "video_references", "audio_references")
  out.resolution = body.quality
  out.generate_audio = body.generate_audio_switch
  if (Array.isArray(body.image_urls) && body.image_urls.length === 1) {
    out.first_frame_url = body.image_urls[0]
    out.aspect_ratio = "adaptive"
  } else if (body.aspect_ratio === "auto") out.aspect_ratio = "adaptive"
  const tokens = new Map<string, string>()
  for (const kind of ["image", "video", "audio"] as const) {
    const refs = body[kind + "_references"]
    if (!Array.isArray(refs)) continue
    out["reference_" + kind + "_urls"] = refs.map((ref, i) => {
      tokens.set(ref.ref_name, "@" + kind + "_" + (i + 1))
      return ref[kind + "_url"]
    })
  }
  if (typeof body.prompt === "string" && tokens.size) {
    out.prompt = body.prompt.replace(/@([a-zA-Z][a-zA-Z0-9]*)\b/g, (token, name: string) => tokens.get(name) ?? token)
  }
  return out
}
