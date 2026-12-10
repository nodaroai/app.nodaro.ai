import { longestClipOfVideoModels } from "@nodaro/render-rules"
import type { PluginUgcService } from "./types.js"

/**
 * LEAF module (a type and a pure catalog rule): the longest clip UGC Clip
 * renders on this deployment, from the video models the UGC plugin registers
 * (`PluginUgcService.clipModels`, decided 2026-12-09). Read by the planned
 * length of a UGC Clip — the run estimate's measured walk and the app
 * listing (`ee/billing/credits.ts`, `lib/video-output-length.ts`) — and
 * served to the editor (`GET /v1/surface/availability`), so a quote before a
 * run counts each clip at what this deployment's clips can be, not at the
 * longest clip of any catalog model. Holds and charges never read it: they
 * measure the real clip.
 *
 * Set by every `loadPrivatePlugins()` outcome (load.ts): adopted after a
 * load, cleared on community/business, a failed load or an optional-mode
 * skip. `undefined` means nothing is registered, and the length rule reads
 * the catalog's longest clip. A process that never loads the plugins (the
 * standalone orchestrator) has none either: its quotes read that fallback,
 * which never quotes below a run.
 */
let ceilingSec: number | undefined

/** The longest clip of the registered UGC clip models, in seconds; `undefined` when none is registered. */
export function registeredUgcClipCeilingSec(): number | undefined {
  return ceilingSec
}

/**
 * Read the UGC plugin's clip models once, at load: the longest clip of those
 * that are catalog video models declaring a clip length. Every other id is
 * ignored with ONE warning naming them all. A member that is absent, throws,
 * or answers no list, and a list with no usable id, register nothing. Never
 * throws (a load must not fail on it). Returns what it registered.
 */
export function adoptUgcClipModels(ugc: Pick<PluginUgcService, "clipModels"> | undefined): number | undefined {
  ceilingSec = undefined
  if (!ugc?.clipModels) return undefined
  let ids: unknown
  try {
    ids = ugc.clipModels()
  } catch (err) {
    console.warn(`[private-plugins] ugc.clipModels() threw (${err instanceof Error ? err.message : String(err)}); no UGC clip models are registered`)
    return undefined
  }
  if (!Array.isArray(ids)) {
    console.warn("[private-plugins] ugc.clipModels() did not return a list; no UGC clip models are registered")
    return undefined
  }
  const { sec, ignored } = longestClipOfVideoModels(ids)
  if (ignored.length > 0) {
    console.warn(`[private-plugins] ugc.clipModels(): ignored ${ignored.map((id) => JSON.stringify(id)).join(", ")} (not a catalog video model that declares a clip length)`)
  }
  ceilingSec = sec
  return sec
}

/** Nothing registered: every failed or empty plugin load, and tests. */
export function clearUgcClipCeiling(): void {
  ceilingSec = undefined
}
