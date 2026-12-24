/**
 * The default provider's sends and the content check's request hook
 * (decided 2026-12-10; lib/content-check-send.ts).
 *
 * Every send to KIE states what it sends ({@link KieSendCheck}): the fields
 * that carry its texts, its input pictures and its input videos, or that it is
 * exempt and why. A send point runs
 * `kieSendInert(contentCheck) ? input : await checkKieSend(...)`, so an
 * exempt send, or any send with no checker installed, goes out with its own
 * request and no `await` of the check's. Its results are never checked.
 *
 * The lane declarations below name the fields of a KIE image or video request
 * under every key the models of the lane take. A key a request does not have
 * is skipped, so one declaration serves a lane's every model. Never read: a
 * mask, a voice or any other sound, an id of a task or of a character (a task
 * of the job's own account, checked when it was made).
 *
 * Light on purpose (the send seam and types only): the recovery lanes read it
 * without loading a lane, and a test that stands in for the client keeps it.
 */
import { KLING_IMAGE_4_SUBJECT_DESCRIPTION_MAX } from "@nodaro/shared/model-catalog"
import { sendJobIdOf, type SendCheckContext, type SupplierSendCheck } from "../../lib/content-check-send.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { KLING3_ELEMENT_DESCRIPTION_MAX, KLING_4_SUBJECT_DESCRIPTION_MAX } from "./kling-limits.js"

/** What a send to KIE states it sends (`SupplierSendCheck`). */
export type KieSendCheck = SupplierSendCheck

/**
 * A send that makes sound only (speech, dialogue, music, song words, a voice):
 * not checked (decided 2026-12-10), as on every other supplier. The check
 * reads pictures and videos, and the texts that make them.
 */
export const SOUND_ONLY_SEND: KieSendCheck = { exempt: "sound only: not checked (decided 2026-12-10)" }

/**
 * The create of a lane that checked its request itself, once, before its
 * first send (`kieSendInert(…) ? input : await checkKieSend(…)` ahead of its
 * resend loop): a resend after a task the provider timed out sends that same
 * request, never asked again.
 */
export const CHECKED_BY_CALLER_SEND: KieSendCheck = { exempt: "checked once by its caller, before its first send: a resend sends the same request" }

/**
 * The content check's context for a send to KIE: the job a send's options
 * name, else the running job's (its context); our model key when the caller
 * knows it (the catalog's, what an answered text is fitted to), else KIE's.
 */
export function kieSendContext(modelKey: string | null | undefined, wireModel: string, opts: { readonly reconcileOpts?: ReconcileOpts; readonly jobId?: string | null } = {}): SendCheckContext {
  return { jobId: opts.jobId ?? sendJobIdOf(opts.reconcileOpts), model: modelKey ?? wireModel }
}

/**
 * A default send whose texts are the ones the alternate route's check
 * answered for this request (a fallback after it, in this process or the one
 * that saved them; a re-pick; the image route's own copies of its pictures):
 * the lane's pictures and videos are declared, never its texts, which are
 * never asked again. In the process whose route check saw the same media the
 * kept request matches and nothing is asked (`content-check-prepared.ts`);
 * anywhere else (another process, a picture the route's check never saw) the
 * media alone is checked as the default provider's request. Its names
 * (`fixedTexts`), which the route's request never carries, are read too, and
 * never replaced. A lane that carries no picture, video or name declares none,
 * and is exempt.
 */
export function routeAnsweredSend(own: KieSendCheck): KieSendCheck {
  if ("exempt" in own) return own
  const { images, videos, fixedTexts } = own.check
  if (!images?.length && !videos?.length && !fixedTexts?.length) return { exempt: "carries the texts the alternate route's check answered for this request, and no picture or video: checked once, as the route's" }
  return {
    check: {
      ...(images?.length ? { images } : {}),
      ...(videos?.length ? { videos } : {}),
      // A name the route's request never carried is read here, and never replaced.
      ...(fixedTexts?.length ? { texts: fixedTexts, fixedTexts } : {}),
    },
    ...(own.model ? { model: own.model } : {}),
  }
}

/** The declaration of a send after a route hook: the route's answer when it gave one (`answeredByRoute`: the lane's media only), else the lane's own. */
export function afterRouteSend(take: { readonly answeredByRoute?: boolean }, own: KieSendCheck): KieSendCheck {
  return take.answeredByRoute === true ? routeAnsweredSend(own) : own
}

/** A Flux Kontext send: its prompt, and the picture it edits (camelCase on this endpoint). */
export const KONTEXT_SEND: KieSendCheck = { check: { texts: ["prompt"], images: ["inputImage"] } }

/** A Luma Modify send: its prompt and the video it changes. */
export const LUMA_MODIFY_SEND: KieSendCheck = { check: { texts: ["prompt"], videos: ["videoUrl"] } }

/** A Runway generation: its prompt and its start frame. */
export const RUNWAY_GENERATE_SEND: KieSendCheck = { check: { texts: ["prompt"], images: ["imageUrl"] } }

/** A Runway Aleph send: its prompt, the video it changes and its reference picture. */
export const ALEPH_SEND: KieSendCheck = { check: { texts: ["prompt"], images: ["referenceImage"], videos: ["videoUrl"] } }

/** An image request: its prompt and negative prompt, each subject's description; every input picture, and the video a model reads as a reference. */
export const KIE_IMAGE_SEND: KieSendCheck = {
  check: {
    // A subject's name goes to the provider too: read, never replaced (an answer that would refuses the request).
    texts: ["prompt", "negative_prompt", "elements[].description", "elements[].name"],
    fixedTexts: ["elements[].name"],
    // A subject's description is cut to its own limit, never to the prompt's (Kling Image 4.0's).
    maxChars: { "elements[].description": KLING_IMAGE_4_SUBJECT_DESCRIPTION_MAX },
    images: [
      "image", "image_url", "image_urls", "input_urls", "image_input", "inputImage",
      "reference_image", "reference_image_url", "reference_image_urls",
      "elements[].image_urls",
      // A task-chained model's own picture field: a task id is no address and is skipped, an address is read.
      "task_id",
    ],
    // Nano Banana 3's video reference (decided 2026-12-23).
    videos: ["video_url"],
  },
}

/**
 * A video request: its prompt and negative prompt, each shot's prompt and each
 * subject's description; its frames, keyframes and reference pictures, every
 * subject's pictures; the videos it is given (a source, references, a subject's clip).
 */
export const KIE_VIDEO_SEND: KieSendCheck = {
  check: {
    texts: [
      "prompt", "negative_prompt", "multi_prompt[].prompt",
      "image_references[].ref_name", "video_references[].ref_name", "audio_references[].ref_name",
      "elements[].description", "elements[].name", "kling_elements[].description", "kling_elements[].name",
    ],
    // A subject's or an element's name: read, never replaced (the prompt mentions it, KIE holds it to a pattern).
    fixedTexts: ["elements[].name", "kling_elements[].name", "image_references[].ref_name", "video_references[].ref_name", "audio_references[].ref_name"],
    // A subject's or an element's description is cut to its own limit. A shot's prompt has no limit of
    // its own declared anywhere in the repo: it is held to its model's prompt limit, as the prompt is.
    maxChars: { "elements[].description": KLING_4_SUBJECT_DESCRIPTION_MAX, "kling_elements[].description": KLING3_ELEMENT_DESCRIPTION_MAX },
    images: [
      "image", "image_url", "image_urls", "input_urls", "image_input",
      "first_frame_url", "last_frame_url", "end_frame", "end_image_url", "tail_image_url", "loop_url",
      "reference_image", "reference_image_url", "reference_image_urls", "reference_images",
      "image_references[].image_url",
      "keyframe_urls", "keyframes[].url",
      "elements[].image_urls", "kling_elements[].element_input_urls",
    ],
    videos: [
      "video_references[].video_url",
      "video_url", "video_urls", "reference_video_urls", "reference_videos", "previous_video", "video_list", "video_list[].url",
      "elements[].video_url", "kling_elements[].element_input_video_urls",
    ],
  },
}
