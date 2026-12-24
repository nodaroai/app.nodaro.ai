/**
 * Per-node typed-handle predicates for image-producer nodes:
 * edit-image, modify-image, image-to-image, generate-mask,
 * upscale-image, remove-background, face-swap (video producer),
 * image-to-text (text producer from an image input).
 *
 * Each `isValid<Node>Connection(targetHandleId, sourceType, isPickerType)`
 * returns true iff a source node type is allowed on the given target
 * handle. The same predicates are called from `connection-validation.ts`
 * (drag-to-connect) AND `HandlePopover` (one-click Connect button), so
 * routing and visual-candidate highlight always agree.
 *
 * Convention: every typed image/video/audio/text target handle OR's in
 * `DYNAMIC_PRODUCER_TYPES` (loop / list / sub-workflow / reduce /
 * adjust-volume) — without that escape hatch, the canvas validator hard-
 * rejects edges the backend resolver would happily route at runtime
 * (same drift fix #2823 / #2827 applied to image/video/audio).
 */
import { VIDEO_PRODUCER_TYPES, DYNAMIC_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { VIDEO_OVERLAY_HANDLE_IDS } from "@nodaro/shared/video"
import { TEXT_PRODUCER_TYPES, IMAGE_PRODUCER_TYPES, IDENTITY_TYPES } from "./generate-image-handles"
import { OVERLAY_HANDLE_IDS } from "@/types/nodes"
import { ACCEPTS_JSON } from "./data-handles"
import { ugcMayFeedPlanInput } from "./ugc-plan-inputs"

/** An image input's rule: any image producer, or a dynamic producer whose lane is decided at run time. */
export const ACCEPTS_IMAGE_OR_DYN = (s: string): boolean =>
  IMAGE_PRODUCER_TYPES.has(s) || DYNAMIC_PRODUCER_TYPES.has(s)
const ACCEPTS_VIDEO_OR_DYN = (s: string): boolean =>
  VIDEO_PRODUCER_TYPES.has(s) || DYNAMIC_PRODUCER_TYPES.has(s)
const ACCEPTS_TEXT_OR_DYN = (s: string): boolean =>
  TEXT_PRODUCER_TYPES.has(s) || DYNAMIC_PRODUCER_TYPES.has(s)

/** Sources that can supply a picker prompt-fragment to the `cinematography`
 *  legacy target on edit/modify/image-to-image. Mirrors getCompatibleNodes'
 *  cinematography branch (accepts any visual picker). */
const ACCEPTS_CINEMATOGRAPHY = (
  sourceType: string,
  isVisualPicker: (t: string) => boolean,
): boolean => isVisualPicker(sourceType)

// ─── edit-image ────────────────────────────────────────────────────────
// Inputs: image, mask, cinematography. Source: image (renamed from `out`).
export function isValidEditImageConnection(
  targetHandleId: string,
  sourceType: string,
  isVisualPicker: (t: string) => boolean,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "mask":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "cinematography":
      return ACCEPTS_CINEMATOGRAPHY(sourceType, isVisualPicker)
    default:
      return false
  }
}

// ─── modify-image ──────────────────────────────────────────────────────
// Inputs: image, mask (conditional on provider — predicate accepts it
// unconditionally so a connection saved with a mask-supporting provider
// stays valid if the user later switches providers; the config panel
// hides the pip via supportsMask). videoReference: one video the model reads
// as a reference (Nano Banana 3, decided 2026-12-23) — accepted on every model
// so a saved wire stays valid; a run that cannot use it is refused before
// anything is held. Source: image (renamed from `out`).
export function isValidModifyImageConnection(
  targetHandleId: string,
  sourceType: string,
  isVisualPicker: (t: string) => boolean,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "mask":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "videoReference":
      return ACCEPTS_VIDEO_OR_DYN(sourceType)
    case "cinematography":
      return ACCEPTS_CINEMATOGRAPHY(sourceType, isVisualPicker)
    default:
      return false
  }
}

// ─── image-to-image ────────────────────────────────────────────────────
// Same shape as modify-image.
export function isValidImageToImageConnection(
  targetHandleId: string,
  sourceType: string,
  isVisualPicker: (t: string) => boolean,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "mask":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "cinematography":
      return ACCEPTS_CINEMATOGRAPHY(sourceType, isVisualPicker)
    default:
      return false
  }
}

// ─── generate-mask ─────────────────────────────────────────────────────
// Single image input. Outputs are static (image + mask) — no validator
// needed on the source side.
export function isValidGenerateMaskConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── paint-mask ────────────────────────────────────────────────────────
// Source node (never executes): `image` is the painting substrate, `mask`
// seeds the painter with an existing mask (generate-mask → hand-refine).
// Both accept any image producer — mask is not a gated type today.
export function isValidPaintMaskConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "image":
    case "mask":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── image-collage ─────────────────────────────────────────────────────
// Multi-image input on the `in` handle → one composited image out. Accepts
// image producers (and dynamic sources — a list of image URLs is the primary
// multi-image use case).
export function isValidImageCollageConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "in":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── image-overlay ─────────────────────────────────────────────────────
// Base image on `image`; up to twelve layers on `overlay`..`overlay12` — every
// handle takes one image producer (or a dynamic source). Output: image.
export function isValidImageOverlayConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  if (targetHandleId === "image" || (OVERLAY_HANDLE_IDS as readonly string[]).includes(targetHandleId)) {
    return ACCEPTS_IMAGE_OR_DYN(sourceType)
  }
  // The QR link handle takes text (a Text node, a List column, any text output).
  if (targetHandleId === "qrText") return ACCEPTS_TEXT_OR_DYN(sourceType)
  return false
}

// ─── video-overlay ─────────────────────────────────────────────────────
// Base video on `video`; up to twelve layers on `overlay`..`overlay12` (the
// same ids Image Overlay renders), each an image or a video. Two rules in one
// predicate: the base takes a video producer, every layer handle an image or
// a video producer — each OR'd with the dynamic sources; an audio-only source
// reaches neither. What a wired layer draws as is the run's wired-kind rule
// (`videoOverlayWiredLayerKind`). The `layerPlan` pip takes a list of layers:
// any JSON producer (or a list) — of the UGC nodes, only UGC Cards, whose
// layer plan is made for it (ugc-plan-inputs.ts). Output: video.
export function isValidVideoOverlayConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  if (targetHandleId === "video") return ACCEPTS_VIDEO_OR_DYN(sourceType)
  if ((VIDEO_OVERLAY_HANDLE_IDS as readonly string[]).includes(targetHandleId)) {
    return ACCEPTS_IMAGE_OR_DYN(sourceType) || VIDEO_PRODUCER_TYPES.has(sourceType)
  }
  if (targetHandleId === "layerPlan") return ACCEPTS_JSON(sourceType) && ugcMayFeedPlanInput("video-overlay", "layerPlan", sourceType)
  return false
}

// ─── upscale-image ─────────────────────────────────────────────────────
// Single image input. Source: image (renamed from `out`).
export function isValidUpscaleImageConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── remove-background ─────────────────────────────────────────────────
// Single image input. Source: image (renamed from `out`).
export function isValidRemoveBackgroundConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── face-swap ─────────────────────────────────────────────────────────
// Inputs: face (image producer — a face image), video (renamed from `in`).
// Source: video (renamed from `out`).
//
// `face` also accepts identity refs (character/face) — both extract a face
// image at execution time. Both resolvers route the `face` handle by handle
// into `faceImageUrl` (the image producer's file or the entity's portrait),
// whatever the source type.
const ACCEPTS_FACE_OR_IDENTITY = (sourceType: string): boolean =>
  ACCEPTS_IMAGE_OR_DYN(sourceType) || IDENTITY_TYPES.has(sourceType)

export function isValidFaceSwapConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "face":
      return ACCEPTS_FACE_OR_IDENTITY(sourceType)
    case "video":
      return ACCEPTS_VIDEO_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── image-to-text ─────────────────────────────────────────────────────
// Single image input. Source: text (already `text` — no rename needed).
export function isValidImageToTextConnection(
  targetHandleId: string,
  sourceType: string,
): boolean {
  switch (targetHandleId) {
    case "image":
      return ACCEPTS_IMAGE_OR_DYN(sourceType)
    case "video":
      // Backend will pull the first frame from a video input (frame-extract
      // fallback). Accept video producers as image-to-text sources.
      return ACCEPTS_VIDEO_OR_DYN(sourceType)
    case "text":
      // image-to-text can also accept a text prompt for guided captioning
      // via the `customPrompt` field (LLM_FEATURE_DEFAULTS["image-to-text"]).
      return ACCEPTS_TEXT_OR_DYN(sourceType)
    default:
      return false
  }
}

// ─── Friendly labels for source-direction popover candidate rows ──────

export const IMAGE_PRODUCER_HANDLE_LABELS: Record<string, Record<string, string>> = {
  "edit-image":        { image: "Image", mask: "Mask", cinematography: "Cinematography" },
  "modify-image":      { image: "Image", mask: "Mask", videoReference: "Video Reference", cinematography: "Cinematography" },
  "image-to-image":    { image: "Image", mask: "Mask", cinematography: "Cinematography" },
  "generate-mask":     { image: "Image" },
  "paint-mask":        { image: "Image", mask: "Mask seed" },
  "image-collage":     { in: "Image" },
  // qrText: the QR link handle (text) — rendered only while a QR layer reads its link from the workflow.
  "image-overlay":     { image: "Base", ...Object.fromEntries(OVERLAY_HANDLE_IDS.map((h, i) => [h, `Layer ${i + 1}`])), qrText: "QR link" },
  "video-overlay":     { video: "Video", ...Object.fromEntries(VIDEO_OVERLAY_HANDLE_IDS.map((h, i) => [h, `Layer ${i + 1}`])), layerPlan: "Layer plan" },
  "upscale-image":     { image: "Image" },
  "remove-background": { image: "Image" },
  "face-swap":         { face: "Face", video: "Video" },
  "image-to-text":     { image: "Image", video: "Video", text: "Prompt" },
}
