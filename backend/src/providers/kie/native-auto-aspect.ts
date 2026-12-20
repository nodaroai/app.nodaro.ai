/**
 * The KIE image provider's last check of a ratio the model's own "auto" does
 * not take at the size sent (catalog `nativeAutoAspect`: Seedream 5.5's edit
 * at 3K, which the provider refuses with "auto" or no ratio; decided
 * 2026-12-19). The image routes and the workflow run resolve "auto" before
 * anything is held (`normalizeModelInput`, with the photo size they read), so
 * this answers only what still reaches a send as "auto" or with no ratio: a
 * lane that names a size but no ratio (an entity route, a pipeline pin), or an
 * edit's own default ratio. The ratio never moves the size or the price.
 */
import { isAutoAspectToken, nativeAutoAspectRefusedAt, ratioForRefusedNativeAuto, type SourceImageSize } from "@nodaro/shared/model-catalog"
import { probeImageDisplaySize } from "../../lib/image-source-size.js"

/**
 * On a request to `provider` at `size` (the size as sent) where the model's own
 * "auto" is refused, an `aspect_ratio` that is "auto" or unset becomes the
 * listed ratio nearest the first input image (`firstImageUrl`, read from its
 * header: bounded, and a failed read is no size), else the model's fallback
 * (1:1 on Seedream 5.5's edit). A ratio the request names, any other size and
 * any other model are left as they are, with no read. Mutates `input`.
 */
export async function applyNativeAutoAspect(
  provider: string,
  input: Record<string, unknown>,
  size: unknown,
  firstImageUrl: string | undefined,
  probe: (url: string) => Promise<SourceImageSize | undefined> = probeImageDisplaySize,
): Promise<void> {
  const asked = input.aspect_ratio
  if (typeof asked === "string" && asked.trim() !== "" && !isAutoAspectToken(asked)) return
  if (!nativeAutoAspectRefusedAt(provider, size)) return
  const photo = firstImageUrl ? await probe(firstImageUrl) : undefined
  const ratio = ratioForRefusedNativeAuto(provider, photo)
  if (ratio === undefined) return
  console.info(
    `[KIE.ai] ${provider} takes no "auto" aspect ratio at ${String(size)}: sending ${ratio}` +
      (photo ? ` (the first input image is ${photo.width}x${photo.height})` : " (the first input image's size is not known)"),
  )
  input.aspect_ratio = ratio
}
