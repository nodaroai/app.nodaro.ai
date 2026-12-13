import type { VideoMaskProvider } from "@nodaro/shared/media"

/**
 * Display names of the Video Mask (segmentation) models, brand names never
 * translated: the Video Mask node's model choice and Admin → Video Remake's
 * mask model. A model added to `VIDEO_MASK_PROVIDERS` fails typecheck here
 * until it is named.
 */
export const VIDEO_MASK_PROVIDER_LABELS: Readonly<Record<VideoMaskProvider, string>> = {
  "sam-3.1": "SAM 3.1",
  "sam-3": "SAM 3",
}
