/**
 * Rules the image entry points apply to "auto", kept here so the callers of
 * each cannot answer differently: two for Generate Image (the route and the
 * workflow run), one for an image-to-image request (the route's credit check,
 * its handler and the MCP verb that sends no ratio of its own).
 */
import { isAutoAspectToken } from "@nodaro/shared/model-catalog"

const nonEmpty = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)

/**
 * The first image a generate-image job sends its provider — the photo "auto"
 * keeps the shape of. The worker's own precedence (`inpaintBase` in
 * workers/handlers/image-ai.ts): an inpaint / refine base when one is set, else
 * the first reference image, which is what the T2I→I2I swap sends.
 */
export function imageJobPhotoUrl(job: { baseImageUrl?: unknown; referenceImageUrls?: unknown }): string | undefined {
  const refs = Array.isArray(job.referenceImageUrls) ? job.referenceImageUrls : []
  return nonEmpty(job.baseImageUrl) ?? nonEmpty(refs[0])
}

/**
 * The ratio a trained character LoRA model is sent. That model has no catalog
 * entry and its adapter forwards `aspect_ratio` as is, so "auto" — which it
 * cannot take — is omitted and the adapter's default applies; any other value
 * passes through unchanged.
 */
export function aspectRatioForLoraModel(aspectRatio: unknown): string | undefined {
  if (isAutoAspectToken(aspectRatio)) return undefined
  return typeof aspectRatio === "string" ? aspectRatio : undefined
}

/**
 * The edit models on which an image-to-image request that names no aspect
 * ratio runs at "auto": GPT Image 2, 2.5 and 2.6. Their provider config sends
 * 16:9 when a request names no ratio (`providers/kie/models.ts`), so an edit
 * of a square photo came back wide. "Keep the photo's shape" is what such a
 * request means, so it runs exactly as a request that names "auto". GPT
 * Image 2.6, whose own auto renders a portrait square, gets the listed ratio
 * nearest the photo. GPT Image 2's edit, whose own auto kept a 3:4 photo at
 * 3:4 but turned a phone screenshot (about 9:19.5) into 3:4, gets the nearest
 * of the provider's fifteen ratios that renders at the size asked (9:21 at 1K,
 * 1:2 at 2K and 4K for that screenshot), so the size and the price never move
 * (`autoAspectFromSourceImage`, and `autoAspectRatios` on GPT Image 2's edit).
 * With no photo, or one whose size cannot be read, both send their own auto.
 * GPT Image 2.5 receives its own auto; it is measured keeping a 3:4 photo
 * only, not a taller or wider one.
 * MiniMax H3 Image's edit is here too: its own auto follows the first image.
 * Seedream 5.5's edit receives its own auto (KIE's default there) at 1K, 1.5K
 * and 2K; whether it keeps a portrait photo's shape is to be checked on a real
 * run. So does FLUX 3 Klein's edit, whose auto takes the first image's shape
 * by its schema (not yet measured on a real run). At 3K Seedream 5.5's
 * provider refuses "auto" and no ratio alike, so there "auto" goes as the
 * ratio nearest the first input image, or 1:1 when its size cannot be read
 * (catalog `nativeAutoAspect`, decided 2026-12-19). Muse Image 2's edit has no
 * "auto" of its own: "auto" goes as its listed ratio nearest the first input
 * image, or its first ratio (1:1) when that size cannot be read.
 *
 * Ideogram 4.6 Dev's edit is NOT listed (decided 2026-12-27): its "auto"
 * renders the source image at its own size and is billed by those pixels, so
 * "auto" there moves the price. A request that names it is priced by its
 * source; one that names no ratio keeps the price of the size it asked, and
 * the provider is sent "auto" only when the source renders at that size's
 * rate (providers/kie/ideogram-4-6-dev.ts).
 *
 * Every listed model prices by quality, size and input images, never by
 * ratio, and renders every size at "auto" or at the ratio sent in its place
 * (Seedream 5.5's 3K), so the default never moves a size or a price (pinned
 * in the tests).
 */
export const UNSET_RATIO_IS_AUTO_EDIT_MODELS: ReadonlySet<string> = new Set([
  "gpt-image-2-i2i",
  "gpt-image-2-5-flare-i2i",
  "gpt-image-2-5-sunburst-i2i",
  "gpt-image-2-6-flare-i2i",
  "gpt-image-2-6-sunburst-i2i",
  "gpt-image-2-6-economy-i2i",
  "minimax-h3-image-i2i",
  "seedream-5-5-i2i",
  "flux-3-klein-i2i",
  // Muse Image 2's edit (served only by a route, decided 2026-12-21): no "auto" of its own, and its
  // route takes no edit without a ratio, so an unset one runs at the listed ratio nearest the photo.
  "muse-image-2-i2i",
])

/**
 * The aspect ratio an image-to-image request asks for: the one it names, or
 * "auto" when it names none on a model of `UNSET_RATIO_IS_AUTO_EDIT_MODELS`.
 * Any other request comes back unchanged (undefined stays undefined, so the
 * other models keep their own default).
 */
export function imageToImageAspectRatio<T>(provider: unknown, aspectRatio: T): T | "auto" {
  const namesNone = aspectRatio === undefined || aspectRatio === null || aspectRatio === ""
  return namesNone && typeof provider === "string" && UNSET_RATIO_IS_AUTO_EDIT_MODELS.has(provider) ? "auto" : aspectRatio
}
