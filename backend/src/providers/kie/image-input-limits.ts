/**
 * The size limits a model's API sets on an input picture. Declared once on the
 * model's config (`KieModelConfig.inputImageLimits`) and read where the picture
 * is prepared, on its size as the provider sees it (EXIF rotation applied).
 * Decided 2026-12-19, with Nano Banana 3 Upscale: a picture over the longest
 * side or the pixel count, or outside the shape, fails with a sentence that
 * names the limit, before it is sent. A picture under the shortest side is
 * enlarged to it instead, its shape kept, like every model's minimum
 * (`planImageSize`, lib/image-min-size.ts, decided 2026-11-22).
 */

/** A model's limits on an input picture, each optional. Pixels. */
export interface ImageInputLimits {
  /** The shortest side the API takes: a smaller picture is enlarged to it (`inputImageFileRules` hands it to the input step as `minDimension`), never refused here. */
  readonly minSide?: number
  /** The longest side the API takes. */
  readonly maxSide?: number
  /** The most pixels in all (width × height) the API takes. */
  readonly maxPixels?: number
  /** The narrowest shape, width / height (1:8 is 0.125). */
  readonly minAspectRatio?: number
  /** The widest shape, width / height (8:1 is 8). */
  readonly maxAspectRatio?: number
}

const fmt = (n: number): string => n.toLocaleString("en-US")

/** A pixel count as the provider names it: a square's sides where it is one (8,192×8,192), with the exact count. */
function pixelLimit(maxPixels: number): string {
  const side = Math.sqrt(maxPixels)
  return Number.isInteger(side) ? `${fmt(side)}×${fmt(side)} pixels in all (${fmt(maxPixels)})` : `${fmt(maxPixels)} pixels in all`
}

/**
 * Why a `width`×`height` picture is over the longest side or the pixel count
 * of `limits`, as a sentence for the person running it (`label` is the model's
 * name), or undefined when it is inside. The shortest side is not judged here
 * (the input step enlarges to it), nor the shape (`minAspectRatio`,
 * `maxAspectRatio`): `ensureImageForProvider` refuses that with its own
 * sentence. Pure.
 */
export function imageInputSizeProblem(width: number, height: number, limits: ImageInputLimits, label: string): string | undefined {
  const size = `${fmt(width)}×${fmt(height)}`
  if (limits.maxSide !== undefined && Math.max(width, height) > limits.maxSide) {
    return `${label} takes a picture up to ${fmt(limits.maxSide)} pixels on each side; this one is ${size}. Use a smaller picture.`
  }
  if (limits.maxPixels !== undefined && width * height > limits.maxPixels) {
    return `${label} takes a picture of at most ${pixelLimit(limits.maxPixels)}; this one is ${size}, ${fmt(width * height)} pixels. Use a smaller picture.`
  }
  return undefined
}
