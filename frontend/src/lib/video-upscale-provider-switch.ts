import { SEEDANCE_DRAFT_FINALIZE_PROVIDER, SEEDANCE_DRAFT_FINALIZE_RESOLUTION } from "@nodaro/shared/model-catalog"

/** What a Video Upscale switch writes besides the provider. */
export type VideoUpscaleProviderSwitchPatch = {
  targetResolution: typeof SEEDANCE_DRAFT_FINALIZE_RESOLUTION
}

/**
 * What to write next to `{ provider: next }` when a PERSON moves a Video
 * Upscale node to provider `next` (the config panel's dropdown, the quick strip
 * and a published app's card), or undefined when nothing else moves.
 *
 * Moving INTO Seedance 2.5 HD (from draft) starts its finish at 1080p, the
 * decided default (decided 2026-12-19): a size left from another provider
 * (Topaz's or Nodaro Video Upscale's 4K) is never carried into a 4K finish
 * unseen, at the 4K price. A node that already finishes on Seedance 2.5 HD keeps
 * its size, and a node written at 4K by an agent, an import or the API is never
 * moved: the fail-safes do not call this.
 */
export function videoUpscaleProviderSwitchPatch(
  next: unknown,
  data: { readonly provider?: unknown },
): VideoUpscaleProviderSwitchPatch | undefined {
  // An unset provider runs on Topaz, the node's default.
  const from = typeof data.provider === "string" && data.provider !== "" ? data.provider : "topaz"
  if (next !== SEEDANCE_DRAFT_FINALIZE_PROVIDER || from === SEEDANCE_DRAFT_FINALIZE_PROVIDER) return undefined
  return { targetResolution: SEEDANCE_DRAFT_FINALIZE_RESOLUTION }
}
