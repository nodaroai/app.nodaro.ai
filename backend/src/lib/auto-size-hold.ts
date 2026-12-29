/**
 * The hold an edit on "auto" records when its run may settle below it
 * (lib/auto-size-settle.ts settles it). A leaf: it reads the model catalog
 * alone, so a route's planner can name the hold without loading the price
 * reader the settlement needs.
 */
import { autoRendersSourceSize, getModel } from "@nodaro/shared/model-catalog"

/**
 * What a planned job records beside its input when its run may settle below
 * its hold: `{ autoSizeHoldCreditId }` for a run on "auto" of such a model
 * held at the larger size, `{}` for every other run.
 */
export function autoSizeHold(modelId: string | undefined, aspectRatio: unknown, creditId: string): { autoSizeHoldCreditId?: string } {
  if (!autoRendersSourceSize(modelId, aspectRatio)) return {}
  const rule = getModel(modelId!)?.autoRendersSourceSize
  return rule && creditId === `${modelId}:${rule.large}` ? { autoSizeHoldCreditId: creditId } : {}
}
