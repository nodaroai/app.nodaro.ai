/**
 * Kling 3 Omni on KIE: ONE Nodaro id (`kling-3-omni`) over two endpoints, both
 * `additionalProperties: false`, chosen by the pictures of the run:
 *   - its frames → `kling-3.0-omni/image-to-video`: exactly one picture (the
 *     first frame) or two (the first and the last). The ratio is always `auto`:
 *     a single-shot clip takes the shape of its first frame;
 *   - its reference images alone → `kling-3.0-omni/reference-to-video`: up to
 *     seven, at 16:9 (the default), 9:16 or 1:1.
 * No endpoint takes frames and reference images together. Such a run is made on
 * Replicate (`KIE_PROVIDER_INFO.takesRun`), and reaching this file with one is
 * refused, so a picture is never dropped.
 *
 * Neither schema has a seed, a negative prompt (the caller words it into the
 * prompt) or a prompt scale. A shot list, subjects and a reference clip exist
 * there and are not offered on this model, so none is ever sent.
 *
 * docs.kie.ai/market/kling/v3-omni-image-to-video, v3-omni-reference-to-video
 */
import { KLING_3_OMNI_PROVIDER, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import type { Kling3OmniRender } from "../kling3-omni-render.js"
import { KLING_3_OMNI_IMAGE_MODEL, KLING_3_OMNI_REFERENCE_MODEL } from "./models.js"

/** The most reference images one run takes. */
export const KLING_3_OMNI_MAX_REFERENCE_IMAGES = VIDEO_REF_LIMITS_BY_PROVIDER[KLING_3_OMNI_PROVIDER]!.images

const REFERENCE_RATIOS: readonly string[] = ["16:9", "9:16", "1:1"]

export interface Kling3OmniPictures {
  readonly startFrameUrl?: string
  readonly endFrameUrl?: string
  readonly referenceImageUrls?: readonly string[]
}

/** Why no KIE endpoint of this model takes these pictures; undefined when one does. */
export function kling3OmniPictureProblem(pictures: Kling3OmniPictures): string | undefined {
  const references = pictures.referenceImageUrls?.length ?? 0
  if (references > 0 && (pictures.startFrameUrl || pictures.endFrameUrl)) return "frames and reference images are not taken together"
  if (pictures.endFrameUrl && !pictures.startFrameUrl) return "an end frame needs a start frame"
  if (!pictures.startFrameUrl && references === 0) return "a start frame or at least one reference image is required"
  return undefined
}

/** The endpoint and the exact body of a run whose pictures {@link kling3OmniPictureProblem} accepts. */
export function buildKling3OmniRequest(run: Kling3OmniPictures & {
  readonly prompt: string
  readonly aspectRatio?: string
  readonly render: Kling3OmniRender
}): { readonly model: string; readonly input: Record<string, unknown> } {
  const { startFrameUrl, endFrameUrl, referenceImageUrls = [], aspectRatio, render } = run
  const shared = {
    prompt: run.prompt,
    // An INTEGER: the schemas refuse the string the generic path sends.
    duration: render.seconds,
    resolution: render.resolution,
    audio: render.sound,
    customize_multi_shots: false,
    prefer_multi_shots: false,
  }
  if (startFrameUrl) {
    return {
      model: KLING_3_OMNI_IMAGE_MODEL,
      input: { ...shared, image_urls: endFrameUrl ? [startFrameUrl, endFrameUrl] : [startFrameUrl], aspect_ratio: "auto" },
    }
  }
  return {
    model: KLING_3_OMNI_REFERENCE_MODEL,
    input: {
      ...shared,
      image_urls: referenceImageUrls.slice(0, KLING_3_OMNI_MAX_REFERENCE_IMAGES),
      aspect_ratio: aspectRatio && REFERENCE_RATIOS.includes(aspectRatio) ? aspectRatio : "16:9",
    },
  }
}
