/**
 * Settling an edit on "auto" of a model whose "auto" renders the source image
 * at its own size and is billed by the pixels rendered (Ideogram 4.6 Dev's
 * edit, catalog `autoRendersSourceSize`; decided 2026-12-27).
 *
 * Such a run is priced by its source image. When that image is above the
 * provider's billing line, or its size could not be read when the run was
 * planned, the run is HELD at the larger size's row. It is charged for the
 * picture it really made: one at or below the line settles at the standard
 * size's row. The set precedent (lib/image-set-settle.ts): hold for the most,
 * settle on what was stored, reading the ROW (`creditIdBaseCredits`) so an
 * administrator's reprice holds for both.
 *
 * The held id is recorded on the job when it is planned (`input_data.
 * autoSizeHoldCreditId`: the routes' planners and the workflow payload
 * builder), so the worker, the reconcile cron and a held job's approve replay
 * all settle from the row, never from a request rebuilt later.
 */
import { autoSizeSettledCreditId, getModel } from "@nodaro/shared/model-catalog"
import { creditIdBaseCredits } from "./credit-id-base.js"
import { probeImageDisplaySize } from "./image-source-size.js"

export { autoSizeHold } from "./auto-size-hold.js"

/** One read of the stored picture, and one more when the first gives nothing. */
async function storedPictureSize(url: string): Promise<{ width: number; height: number } | undefined> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const size = await probeImageDisplaySize(url).catch(() => undefined)
    if (size && size.width > 0 && size.height > 0) return size
  }
  return undefined
}

/**
 * The id a hold settles on from the size the run is known to have rendered
 * (`ProviderResult.renderedSizeTier`): the standard size's row for one of the
 * model's sizes below its large one. `undefined` for the large size, a value
 * that is no size of the model, or none.
 */
function settledIdFromTier(heldId: string, tier: unknown): string | undefined {
  const modelId = heldId.slice(0, Math.max(0, heldId.indexOf(":")))
  const model = getModel(modelId)
  const rule = model?.autoRendersSourceSize
  if (!rule || heldId !== `${modelId}:${rule.large}` || typeof tier !== "string") return undefined
  return tier !== rule.large && (model?.resolutions ?? []).includes(tier) ? `${modelId}:${rule.standard}` : undefined
}

/**
 * The BASE credits such a job settles at, from its recorded hold and the
 * picture it stored, or `undefined` (commit the hold; community and business
 * have no credits). Handed to the commit as `meteredBaseCredits`.
 *
 * The stored picture decides (read twice before giving up on it). When it
 * cannot be read, the size the run is known to have rendered does
 * (`renderedSizeTier`: seen at the send, or on the picture the provider
 * returned), so a small picture is not charged the larger size because one
 * read timed out. With neither, the hold commits, which is said out loud.
 */
export async function autoSizeSettledBase(
  inputData: Record<string, unknown> | null | undefined,
  storedImageUrl: string | undefined,
  renderedSizeTier?: unknown,
): Promise<number | undefined> {
  const heldId = inputData?.autoSizeHoldCreditId
  if (typeof heldId !== "string" || !storedImageUrl) return undefined
  const size = await storedPictureSize(storedImageUrl)
  if (!size) {
    const fromTier = settledIdFromTier(heldId, renderedSizeTier)
    if (fromTier !== undefined) {
      console.warn(`[auto-size-settle] the picture of a run held at ${heldId} could not be measured; it is known to have rendered at ${String(renderedSizeTier)}: settling at ${fromTier}`)
      return creditIdBaseCredits(fromTier)
    }
    if (typeof renderedSizeTier !== "string" || !(getModel(heldId.slice(0, heldId.indexOf(":")))?.resolutions ?? []).includes(renderedSizeTier)) {
      console.error(`[ALERT] auto-size-settle: the picture of a run held at ${heldId} could not be measured and the size it rendered is not known, so it commits its hold`)
    }
    return undefined
  }
  const settled = autoSizeSettledCreditId(heldId, size)
  if (settled === undefined) return undefined
  console.warn(`[auto-size-settle] a run held at ${heldId} made a ${size.width}x${size.height} picture: settling at ${settled}`)
  return creditIdBaseCredits(settled)
}
