/**
 * Ideogram 4.6 Dev's request body (decided 2026-12-27).
 *
 * The provider takes a pixel size (`image_size`), not a ratio and a size name,
 * bills by the pixels it renders, and answers 422 for a field it does not
 * take. So the body is built whole here, from the ratio and size the run was
 * priced at, and the model's field list (models.ts) removes everything else:
 *
 *  - a ratio and a size go as the one pixel size the catalog lists for them
 *    (`ideogram46DevOutputSize`), which is below the provider's billing line
 *    at 1K and 2K and above it at 4K, so the size sent is the size charged;
 *  - an edit on "auto" sends the provider's own "auto", the source image's
 *    size, the one setting that keeps what nobody asked to change. Whoever
 *    priced the run, the image's size is read here, the last mile, and "auto"
 *    goes only for a source seen to render at or below the size the run was
 *    priced at (a larger one goes as its nearest ratio at the size priced),
 *    so no caller's run is billed above its price. A run priced at 4K whose
 *    source turns out small still sends "auto": its charge is settled on the
 *    picture it made;
 *  - an edit naming no ratio at all asked for its size, so it sends "auto"
 *    only when the source is seen to render at the rate of the size priced
 *    (a small source on a run priced at 4K goes as its nearest ratio at 4K);
 *  - a source that cannot be measured (its header, then the whole picture
 *    decoded, twice) is sent only as the "auto"
 *    of a run that named "auto" and was priced at 4K, which no picture can
 *    exceed. Every other such run fails with its reason, and is refunded,
 *    before anything is sent: no square is made up and no "auto" goes out
 *    unpriced (decided 2026-12-27);
 *  - "auto" is the size of whatever the provider fetches, so it is sent only
 *    for a file of this install's own storage, whose bytes do not change
 *    after the read (`isOwnStoredFileUrl`: a stored file itself, never a
 *    transform address on our host, which can name another host's picture).
 *    Every lane stores the picture first (lib/auto-source-input.ts: the
 *    routes and the workflow where the price is decided, any other lane at
 *    the worker), so a run that follows its source and reaches this point
 *    with any other link is a lane that skipped the copy: it fails, and
 *    nothing is sent;
 *  - after "auto" is sent the returned picture is always read: one above the
 *    size priced (a source just under the line that the provider rounded up)
 *    is recorded at its real cost, with an alert. A picture is placed
 *    against the line by its sides rounded up to 32;
 *  - the edit's images: the first is the one edited (`image_url`), up to 4
 *    more are `reference_image_urls`;
 *  - `seed` goes as an integer, also when it arrived as text;
 *  - prompt expansion is a switch on text to image only (the edit refuses it):
 *    sent when the run chose, left to the provider's default (on) otherwise.
 */
import {
  IDEOGRAM_4_6_DEV_MAX_REFERENCE_IMAGES,
  ideogram46DevIsLarge,
  ideogram46DevOutputSize,
  ideogram46DevPricedLarge,
  ideogram46DevResolution,
  isAutoAspectToken,
  isIdeogram46Dev,
  isIdeogram46DevI2i,
  nearestCatalogAspectRatio,
  IDEOGRAM_4_6_DEV_RATIOS,
  IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION,
  IDEOGRAM_4_6_DEV_LARGE_RESOLUTION,
  type Ideogram46DevResolution,
  type SourceImageSize,
} from "@nodaro/shared/model-catalog"
import { probeImageDisplaySize } from "../../lib/image-source-size.js"
import { ownImageSize } from "../../lib/auto-source-input.js"
import { isOwnStoredFileUrl } from "../../lib/own-storage-url.js"
import { createSanitizedError } from "./client.js"

/** The size an Ideogram 4.6 Dev request is billed at, and whether that was seen or assumed. */
export interface Ideogram46DevBilled {
  readonly resolution: Ideogram46DevResolution
  /** The size the run was priced at. */
  readonly priced: Ideogram46DevResolution
  /**
   * False only for an "auto" sent for a source nobody could read (a run
   * priced at 4K): `resolution` is then the dearer case, and only the picture
   * made says which it was.
   */
  readonly measured: boolean
  /** True when "auto" was sent: the picture made is read (`ideogram46DevRendered`). */
  readonly sentAuto: boolean
}

type Probe = (url: string) => Promise<SourceImageSize | undefined>

const usable = (size: SourceImageSize | undefined): size is SourceImageSize => size !== undefined && size.width > 0 && size.height > 0

/** One read, and one more when the first gives nothing. */
async function measured(url: string, probe: Probe): Promise<SourceImageSize | undefined> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const size = await probe(url).catch(() => undefined)
    if (usable(size)) return size
  }
  return undefined
}

const urlOf = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)

/**
 * Builds the body of an Ideogram 4.6 Dev request in `input` (mutated) and
 * answers the size the provider bills it at, for the job's recorded cost.
 * `undefined`, and `input` untouched, for every other model.
 */
export async function applyIdeogram46DevBody(
  provider: string,
  input: Record<string, unknown>,
  probe: Probe = ownImageSize,
): Promise<Ideogram46DevBilled | undefined> {
  if (!isIdeogram46Dev(provider)) return undefined
  const edit = isIdeogram46DevI2i(provider)
  const priced = ideogram46DevResolution(input.resolution)
  const ratio = input.aspect_ratio
  let billed: Ideogram46DevResolution = priced

  // The edit's images: the generic builder put the first in `image_url` and
  // the rest in `image_input`.
  const references = edit && Array.isArray(input.image_input)
    ? input.image_input.filter((u): u is string => typeof u === "string" && u.length > 0).slice(0, IDEOGRAM_4_6_DEV_MAX_REFERENCE_IMAGES)
    : []
  delete input.image_input
  delete input.reference_image_urls
  if (references.length > 0) input.reference_image_urls = references

  const namesAuto = isAutoAspectToken(ratio)
  const namesNone = ratio === undefined || ratio === null || ratio === ""
  const source = edit ? urlOf(input.image_url) : undefined
  let seen = true
  let sentAuto = false
  if (source !== undefined && (namesAuto || namesNone)) {
    // Only a file of our own storage may be followed: its bytes are the ones
    // read here. Every lane stores the picture first; one that did not is
    // stopped here, before anything is sent.
    if (!isOwnStoredFileUrl(source)) {
      throw createSanitizedError(
        `${provider}: a run that follows its source's size was handed a source that is not a file of this install's storage (${namesAuto ? 'naming "auto"' : "naming no ratio"}): nothing sent`,
        "Image editing",
        false,
        false,
        { userSafeMessage: "The source image could not be prepared for an edit that keeps its size. Choose an aspect ratio for it." },
      )
    }
    const size = await measured(source, probe)
    const pricedLarge = ideogram46DevPricedLarge(priced)
    if (size === undefined) {
      // Nothing says what "auto" would render, or what shape to send in its
      // place. Only a run that named "auto" and was priced at 4K can go: no
      // picture costs more than that, and its charge settles on what it made.
      if (!(namesAuto && pricedLarge)) {
        throw createSanitizedError(
          `${provider}: the source image's size could not be read (two tries), on a run priced at ${priced} ${namesAuto ? 'naming "auto"' : "naming no ratio"}: nothing sent`,
          "Image editing",
          false,
          false,
          { userSafeMessage: "The size of the source image could not be read, so this edit was not started. Use a PNG, JPEG or WebP image, or choose an aspect ratio for it." },
        )
      }
      input.image_size = "auto"
      billed = IDEOGRAM_4_6_DEV_LARGE_RESOLUTION
      seen = false
      sentAuto = true
    } else {
      const large = ideogram46DevIsLarge(size.width, size.height)
      // "auto" goes when the picture it renders is not above the size priced.
      // A run naming no ratio asked for its size: "auto" goes only when the
      // source renders at that size's rate.
      const fits = namesAuto ? !large || pricedLarge : large === pricedLarge
      if (fits) {
        input.image_size = "auto"
        sentAuto = true
        billed = large ? IDEOGRAM_4_6_DEV_LARGE_RESOLUTION : pricedLarge ? IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION : priced
      } else {
        input.image_size = ideogram46DevOutputSize(nearestCatalogAspectRatio(size.width, size.height, IDEOGRAM_4_6_DEV_RATIOS), priced)
        console.warn(
          `[KIE.ai] ${provider}: the source image's own size (${size.width}x${size.height}) is not billed as the size this run was priced at (${priced}); sending ${JSON.stringify(input.image_size)} instead of "auto"`,
        )
      }
    }
  } else {
    input.image_size = ideogram46DevOutputSize(ratio, priced)
  }

  // The provider's `seed` is an integer. One that arrived as text (a form
  // field, a FieldMapping) and passed the range check goes as its number.
  if (typeof input.seed === "string") {
    const seed = input.seed.trim() === "" ? Number.NaN : Number(input.seed)
    if (Number.isInteger(seed)) input.seed = seed
    else delete input.seed
  }

  if (!edit && typeof input.expand_prompt === "boolean") input.enable_prompt_expansion = input.expand_prompt
  else delete input.enable_prompt_expansion
  delete input.expand_prompt
  delete input.aspect_ratio
  delete input.resolution
  return { resolution: billed, priced, measured: seen, sentAuto }
}

/**
 * The size the picture a request made is billed at, for the job's recorded
 * cost and for the settle of its charge (`renderedSizeTier` on the result).
 * A request that sent a listed pixel size renders that size. One that sent
 * "auto" renders whatever the provider made of the source, so the returned
 * picture is read: above the size priced, it is recorded at the larger size
 * with an alert. When the returned picture cannot be read, the size seen at
 * the send stands; for an "auto" sent for a source nobody could read, `known`
 * is then false: the dearer rate is recorded and no size is claimed.
 */
export async function ideogram46DevRendered(
  provider: string,
  billed: Ideogram46DevBilled | undefined,
  resultUrl: string,
  probe: Probe = probeImageDisplaySize,
): Promise<{ resolution: Ideogram46DevResolution; known: boolean } | undefined> {
  if (billed === undefined) return undefined
  if (!billed.sentAuto) return { resolution: billed.resolution, known: true }
  const size = await measured(resultUrl, probe)
  if (size === undefined) return { resolution: billed.resolution, known: billed.measured }
  const large = ideogram46DevIsLarge(size.width, size.height)
  if (large && !ideogram46DevPricedLarge(billed.priced)) {
    console.error(
      `[ALERT] [KIE.ai] ${provider}: the picture returned (${size.width}x${size.height}) is above the size this run was priced at (${billed.priced}); its cost is recorded at the larger size`,
    )
  }
  // A picture at or below the line costs what the size sent costs: keep its name.
  return { resolution: large ? IDEOGRAM_4_6_DEV_LARGE_RESOLUTION : ideogram46DevPricedLarge(billed.resolution) ? IDEOGRAM_4_6_DEV_DEFAULT_RESOLUTION : billed.resolution, known: true }
}
