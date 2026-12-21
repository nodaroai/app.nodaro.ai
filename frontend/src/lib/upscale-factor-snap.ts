import { NANO_BANANA_3_UPSCALE_MODEL_ID, snappedUpscaleFactor } from "@nodaro/shared/credits"

/** The Upscale Image node fields a model switch reads. */
export interface UpscaleFactorSnapFields {
  provider?: unknown
  upscaleFactor?: unknown
  targetResolution?: unknown
}

/**
 * What a switch writes besides the model: the snapped factor, or `undefined`
 * to clear it, and a cleared target size (`undefined` removes the key on merge).
 */
export type UpscaleFactorSnapPatch = {
  upscaleFactor?: string | undefined
  targetResolution?: undefined
}

/**
 * What to write next to `{ provider: next }` when an Upscale Image node moves
 * to another model, or undefined when its stored levers stand:
 *  - a factor the new model does not take snaps to the one its run renders
 *    (`snappedUpscaleFactor`, @nodaro/shared: a Nodaro Image Upscale 8x on
 *    Topaz: 2), and an "8" — which only the house model takes — is cleared
 *    from a model with no factor list (Recraft). Any other factor on such a
 *    model stands, as it always did;
 *  - a stored target size (`targetResolution`) is cleared when the node moves
 *    to or from Nano Banana 3 Upscale, whose own lever it is: its 8K would
 *    otherwise become Topaz's legacy 4x on the way out, and a Topaz node's
 *    legacy size its priced size on the way in, where a moved node starts at
 *    its default, 2K.
 * The config panel's dropdown, its fail-safe and the quick strip all write this.
 */
export function upscaleFactorSnapPatch(next: unknown, data: UpscaleFactorSnapFields): UpscaleFactorSnapPatch | undefined {
  const snapped = snappedUpscaleFactor(next, data)
  const crossesTargetSize = next !== data.provider
    && (next === NANO_BANANA_3_UPSCALE_MODEL_ID || data.provider === NANO_BANANA_3_UPSCALE_MODEL_ID)
    && data.targetResolution !== undefined
  if (snapped === undefined && !crossesTargetSize) return undefined
  return {
    ...(snapped !== undefined ? { upscaleFactor: snapped ?? undefined } : {}),
    ...(crossesTargetSize ? { targetResolution: undefined } : {}),
  }
}
