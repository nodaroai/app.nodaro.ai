/**
 * The sizes a video node may choose while its HDR or its Draft is on: the ONE reading the editor's menus, the cards
 * of an app's page and an app's run take (`app-setting-choices.ts`).
 */
import { videoRunsHdr } from "@nodaro/shared/models"
import { getModel, isSeedanceDraftCapable, SEEDANCE_DRAFT_RESOLUTION } from "@nodaro/shared/model-catalog"
import { uiResolutionFill } from "@nodaro/shared/video"

interface HdrSettings {
  readonly dynamicRange?: unknown
  readonly resolution?: unknown
}

/**
 * Whether a node's HDR holds: HDR on, on a model with the setting, at a size
 * HDR renders at (catalog `hdr.resolutions`; none stored: the size it renders).
 */
function hdrHoldsAt(provider: string, data: HdrSettings): boolean {
  if (!videoRunsHdr(provider, data.dynamicRange)) return false
  const size = typeof data.resolution === "string" ? data.resolution : uiResolutionFill(provider)
  return size !== undefined && (getModel(provider)?.hdr?.resolutions ?? []).includes(size)
}

/**
 * A model's resolution options with HDR on at a size HDR renders: only those
 * sizes (catalog `hdr.resolutions`), so a menu never offers the pair the run
 * refuses. The list unchanged with HDR off, on a model without the setting,
 * and on a node whose HDR is stale (on at a size HDR does not render: a model
 * switch made with the panel closed, an import): there the HDR choice is what
 * gives way ({@link staleVideoHdrPatch}), never the stored size (decided
 * 2026-12-19): a menu filtered to the HDR sizes would snap the size up.
 */
export function hdrResolutionOptions<O extends { value: string }>(provider: string, data: HdrSettings, opts: readonly O[] | undefined): readonly O[] | undefined {
  if (!opts || !hdrHoldsAt(provider, data)) return opts
  const sizes = getModel(provider)?.hdr?.resolutions ?? []
  return opts.filter((o) => sizes.includes(o.value))
}

/**
 * The patch that turns a stale HDR off, keeping the size: `{ dynamicRange:
 * undefined }` on a node with HDR on at a size HDR does not render (or on a
 * model without the setting), else undefined. The one rule the menus' fail-safes
 * and a size picked from the run strip apply, what a workflow or MCP write
 * does (`normalizeModelInput`): nothing the person did not choose raises the size.
 */
export function staleVideoHdrPatch(provider: string, data: HdrSettings): { dynamicRange: undefined } | undefined {
  // Unset, cleared (an app run's values carry a cleared field as null) or SDR: nothing to turn off.
  if (data.dynamicRange == null || data.dynamicRange === "" || data.dynamicRange === "sdr") return undefined
  return hdrHoldsAt(provider, data) ? undefined : { dynamicRange: undefined }
}

/** A Seedance draft renders at 480p only: while Draft is on, just that size of `opts`. */
export function draftLockedResolutions<O extends { value: string }>(provider: string, draft: unknown, opts: readonly O[]): readonly O[] {
  return draft === true && isSeedanceDraftCapable(provider) ? opts.filter((o) => o.value === SEEDANCE_DRAFT_RESOLUTION) : opts
}
