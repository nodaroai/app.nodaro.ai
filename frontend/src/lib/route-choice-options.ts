/**
 * The editor's side of the choices a model is not offered right now (backend
 * lib/route-choices.ts: no path of the model's routing can serve them), read
 * from the viewer's availability answer (`routeHiddenChoicesOf`,
 * surface-availability.ts) by the shared rule (`@nodaro/render-rules`
 * route-choices.ts).
 *
 * What a control may hide follows the ONE decision the server reads too
 * (`routeChoiceJudgedSettings`, through `nodeSettingHiddenChoices`): only a
 * generation node (Generate Video, Image to Video, Text to Video) filters the
 * values of the settings its run is judged on. A lane judged by its mode alone
 * (a Video to Video edit, an Extend Video, a Lip Sync, a voiced run, a declared
 * edit or extend for its size, length, shape and sound; Generate Video Pro)
 * never hides or greys a value of its settings.
 *
 * A hidden value is not offered: a dropdown leaves it out. A node that already
 * holds one KEEPS it — never moved to another value by a fail-safe — and shows
 * it as unavailable; its run is refused by the server, which names the choice.
 * With nothing hidden (no answer yet, a server that predates it, Community,
 * Business, a model the default provider serves) every function here leaves
 * the options as they are.
 *
 * Readers that draw subscribe with `useSurfaceAvailability()`: the answer
 * arrives after the first paint, and is fetched again (surface-availability.ts).
 */
import {
  isRouteChoiceHidden,
  nodeHiddenRouteChoice,
  nodeSettingHiddenChoices,
  offeredRouteChoiceOptions,
  routeChoiceKey,
  routeChoiceModelOfNode,
  routeChoiceWiringOfNode,
  routeDraftOffered,
  alternateRouteTaskRefOf,
  seedanceFinalizeDraftQuote,
  type EstimateGraphEdge,
  type EstimateGraphNode,
  type HiddenRouteChoice,
  type RouteChoiceSetting,
  type RouteChoiceWiring,
  type RouteChoiceWiringEdge,
  type RouteHiddenChoices,
  routeTakesReferencePictures,
} from "@nodaro/render-rules"
import { seedanceDraftFinalizeResolutionOf } from "@nodaro/shared/model-catalog"
import { VIDEO_REF_LIMITS_BY_PROVIDER, countVideoReferencePictureWires } from "@nodaro/shared/models"
import { klingPreviewOffered, routeHiddenChoicesOf, seedanceDraftFinish4kMaxSec, seedanceDraftFinish4kWithheld } from "./surface-availability"
import { videoSoundOn } from "./video-sound"

/** The setting a node-data field writes (one table, shared with the server's app input lists). */
export { ROUTE_CHOICE_FIELD_SETTINGS, routeSettingOfField } from "@nodaro/render-rules"

/**
 * A node as a control reads it: its type (undefined: a generation panel's own
 * control) and its data, with `provider` set to the model the panel shows.
 */
export interface RouteChoiceNode {
  readonly nodeType: string | undefined
  readonly data: Readonly<Record<string, unknown>>
}

const hiddenOf = (model: string): RouteHiddenChoices | null => routeHiddenChoicesOf(model)

/** The hidden values of `setting` a node's control leaves out: null where its run is not judged on it. */
function hiddenForControl(node: RouteChoiceNode, setting: RouteChoiceSetting): RouteHiddenChoices | null {
  const hidden = nodeSettingHiddenChoices(node.nodeType, node.data, setting, hiddenOf)
  const { provider, draft } = node.data
  if (provider !== "kling-4-5-preview" || (draft !== true && videoSoundOn(provider, node.data))) return hidden
  const blocked = setting === "duration" ? "3" : setting === "aspectRatio" ? "auto"
    : setting === "resolution" && draft !== true ? "480p" : undefined
  return blocked ? { ...hidden, [setting]: [...(hidden?.[setting] ?? []), blocked] } : hidden
}

/**
 * What is wired into a node, as the choices read it (the shared reading the
 * server's checks use, `routeChoiceWiringOfNode`): its start and end frames
 * (wired, picked or by URL), and its reference images, clips and audio by the
 * reference handle map the run reads.
 */
export function routeChoiceWiringOf(
  node: { readonly id?: string; readonly type?: string | null; readonly data?: unknown },
  edges: ReadonlyArray<RouteChoiceWiringEdge> | null | undefined,
): RouteChoiceWiring {
  return routeChoiceWiringOfNode(node, edges)
}

/**
 * The props a sound switch takes for `node` (it shows the sound its run has,
 * `videoSoundOn`): disabled (with why) when the value it would switch to is not
 * offered right now; the reason alone when the node holds a value that is not.
 * Nothing where both are offered, or where the node's run is not judged on its
 * sound. Never moves the value.
 */
export function routeSoundSwitch(node: RouteChoiceNode, unavailableText: string): { disabled?: true; title?: string } {
  const hidden = hiddenForControl(node, "sound")
  const on = videoSoundOn(node.data.provider as string | undefined, node.data)
  if (isRouteChoiceHidden(hidden, "sound", !on)) return { disabled: true, title: unavailableText }
  if (isRouteChoiceHidden(hidden, "sound", on)) return { title: unavailableText }
  return {}
}

/** The routable model whose settings a node's own fields choose, from its type and data (null for every other node). */
export function routeModelOfNode(nodeType: string | undefined, data: Readonly<Record<string, unknown>> | null | undefined): string | null {
  return routeChoiceModelOfNode(nodeType, data)
}

/** Whether `value` of `setting` is not offered right now on the model a node of `nodeType` with `data` runs (false where its run is not judged on it). */
export function isRouteChoiceUnavailable(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
  setting: RouteChoiceSetting,
  value: unknown,
): boolean {
  return isRouteChoiceHidden(hiddenForControl({ nodeType, data: data ?? {} }, setting), setting, value)
}

/**
 * A dropdown's options for one setting of a node: the hidden values left out,
 * except the one the node holds (`stored`), kept and marked `routeHidden` so the
 * control shows it as unavailable instead of moving it. The options as they are
 * where the node's run is not judged on the setting.
 */
export function offeredRouteOptions<T extends { readonly value: unknown }>(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
  setting: RouteChoiceSetting,
  options: readonly T[],
  stored?: unknown,
): ReadonlyArray<T & { readonly routeHidden?: true }> {
  return offeredRouteChoiceOptions(hiddenForControl({ nodeType, data: data ?? {} }, setting), setting, options, stored)
}

/**
 * The hidden choice a node makes, or null (what its panel shows as unavailable
 * before Run): what its run is judged on, its unset settings as the run fills
 * them, and — given what is wired into it — the kinds of input it sends and the
 * mode they make. The server reads the same.
 */
export function nodeUnavailableRouteChoice(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>> | null | undefined,
  wiring?: RouteChoiceWiring,
): HiddenRouteChoice | null {
  return nodeHiddenRouteChoice(nodeType, data, hiddenOf, wiring)
}

/**
 * The row lock `LockableSelectItem` reads (`locked`), for a panel's select over
 * a node's setting: {@link HIDDEN_ROUTE_ROW} for a hidden value the node does
 * not hold (the row is not rendered), `unavailableText` for the hidden value it
 * holds (listed, greyed, never picked again), null for a value that is offered
 * or a setting the node's run is not judged on.
 */
export function routeChoiceRowLock(
  node: RouteChoiceNode,
  setting: RouteChoiceSetting,
  value: unknown,
  stored: unknown,
  unavailableText: string,
): string | null {
  const hidden = hiddenForControl(node, setting)
  if (!isRouteChoiceHidden(hidden, setting, value)) return null
  const key = routeChoiceKey(setting, value)
  return key !== undefined && key === routeChoiceKey(setting, stored) ? unavailableText : HIDDEN_ROUTE_ROW
}

/**
 * Whether Kling 4.5 Preview's Draft and silent levers are offered beside
 * `referenceImages` wired reference pictures. Both exist only through the
 * route, and a run with pictures is never the route's for this model
 * (`routeTakesReferencePictures`, decided 2026-12-27), so with any picture
 * wired neither is offered; the server refuses a request that asks anyway.
 */
/**
 * How many wires bring a Kling 4.5 Preview node a reference picture, from the
 * handles its sources are wired into: its reference handles, and each
 * Character, Location, Object or Creature on its Assets handle that carries a
 * picture (`countVideoReferencePictureWires`, the count the server's estimate
 * takes too). What the Draft and silent levers and the prompt counter read.
 */
export function klingPreviewPictureWires(
  wires: ReadonlyArray<{ readonly id?: string; readonly source?: string | null; readonly targetHandle?: string | null; readonly nodeData?: unknown }>,
  nodes?: ReadonlyArray<{ readonly id?: string; readonly data?: unknown }>,
): number {
  // A panel's wires carry their source node's data (`id`, `nodeData`); a graph reader passes its edges and `nodes`.
  // Either way an asset with no picture yet is not counted: the run attaches nothing for it.
  // Per wire, not per id: two of a panel's wires can share the id they were drawn from.
  const edges = wires.map((w, i) => ({ source: nodes ? w.source : `wire-${i}`, target: "node", targetHandle: w.targetHandle }))
  const graph = nodes ?? wires.map((w, i) => ({ id: `wire-${i}`, data: w.nodeData }))
  return countVideoReferencePictureWires("kling-4-5-preview", edges, "node", graph)
}

/** The most images a Kling 4.5 Preview run sends, its frames included. */
export const KLING_PREVIEW_MAX_IMAGES = VIDEO_REF_LIMITS_BY_PROVIDER["kling-4-5-preview"]?.images ?? 9

/**
 * How many of a Kling 4.5 Preview node's reference pictures its run leaves
 * out: the frames keep their seats, so the trailing pictures past the rest of
 * the limit are not used (the request builder's own rule). What the panel says
 * before the run.
 */
export function klingPreviewPicturesNotUsed(referenceImages: number, frames: number): number {
  return Math.max(0, referenceImages - Math.max(0, KLING_PREVIEW_MAX_IMAGES - frames))
}

export function klingPreviewLeversOffered(referenceImages: number): boolean {
  return referenceImages === 0 || routeTakesReferencePictures("kling-4-5-preview")
}

/**
 * Whether a node's Draft lever is offered: not where the model is not offered
 * the draft's size or the 1080p its finalize renders at (the server refuses
 * such a draft up front). True with nothing hidden.
 */
export function routeDraftLeverOffered(provider: string | undefined): boolean {
  if (provider === "kling-4-5-preview" && !klingPreviewOffered("draft")) return false
  return routeDraftOffered(routeHiddenChoicesOf(routeChoiceModelOfNode(undefined, { provider })))
}

/**
 * The `locked` value that makes `LockableSelectItem` render nothing: a choice
 * the node's model is not offered right now, which the node does not hold.
 */
export const HIDDEN_ROUTE_ROW = "\u0000route-choice-hidden"

/** What a withheld 4K finish row says: the generic sentence, or the longest draft it is offered for. */
export interface SeedanceDraftFinishTexts {
  /** Why 4K is withheld for any reason but its draft's length (localized). */
  readonly unavailable: string
  /** Why 4K is withheld for a draft longer than `maxSec` (localized). */
  readonly tooLong: (maxSec: number) => string
}

/**
 * The draft a Seedance 2.5 HD finish is sent with, as far as the route's 4K
 * rules go ({@link seedanceFinishDraftOf}): `defaultTake` for a take the
 * default provider made, which the server finishes on that provider without
 * asking the route, so none of the route's rules applies to it; else `sec`,
 * its whole billed seconds where the graph knows them.
 */
export interface SeedanceFinishDraft {
  readonly defaultTake?: true
  readonly sec?: number
}

/**
 * Why a Seedance 2.5 draft's 4K finish is withheld here, or null where it is
 * offered. Nothing is withheld for a take the default provider made (decided
 * 2026-12-23: the server admits its 4K finish whatever the route does). Else:
 * `never` where this deployment's alternate route makes the drafts and does not
 * finish them at 4K (`seedanceDraftFinish4kWithheld`, decided 2026-12-22);
 * `too-long` where that route finishes at 4K only drafts up to `maxSec`
 * (`seedanceDraftFinish4kMaxSec`, decided 2026-12-23) and the draft is known to
 * be longer (an unknown length keeps 4K, the server deciding). No draft known
 * (no wire, an app's card) reads as a draft the route makes.
 */
export function seedanceDraftFinish4kWithholding(draft: SeedanceFinishDraft | undefined): { readonly kind: "never" } | { readonly kind: "too-long"; readonly maxSec: number } | null {
  if (draft?.defaultTake) return null
  if (seedanceDraftFinish4kWithheld()) return { kind: "never" }
  const maxSec = seedanceDraftFinish4kMaxSec()
  const sec = draft?.sec
  return maxSec !== undefined && sec !== undefined && sec > maxSec ? { kind: "too-long", maxSec } : null
}

/**
 * The row lock of a Seedance 2.5 draft's finish size (Video Upscale's
 * Seedance 2.5 HD), read like {@link routeChoiceRowLock}: 4K where it is
 * withheld here ({@link seedanceDraftFinish4kWithholding}) is
 * {@link HIDDEN_ROUTE_ROW} when the node does not hold it, and greyed with why
 * when it does (kept, never moved): the longest draft it is offered for when
 * its draft is too long, the generic sentence otherwise. Null for 1080p, and
 * for 4K wherever it is offered.
 */
export function seedanceDraftFinishRowLock(size: unknown, stored: unknown, texts: SeedanceDraftFinishTexts, draft?: SeedanceFinishDraft): string | null {
  if (seedanceDraftFinalizeResolutionOf(size) !== "4k") return null
  const withheld = seedanceDraftFinish4kWithholding(draft)
  if (!withheld) return null
  if (seedanceDraftFinalizeResolutionOf(stored) !== "4k") return HIDDEN_ROUTE_ROW
  return withheld.kind === "too-long" ? texts.tooLong(withheld.maxSec) : texts.unavailable
}

/**
 * The longest draft a 4K finish is offered for, where the size menu leaves 4K
 * out because the node's draft is longer (the node does not hold 4K: one that
 * does shows the same on its greyed row); undefined otherwise. What the note
 * under the menu names, so a node that never held 4K says why it is missing.
 */
export function seedanceDraftFinish4kLeftOutForLength(stored: unknown, draft: SeedanceFinishDraft | undefined): number | undefined {
  const withheld = seedanceDraftFinish4kWithholding(draft)
  return withheld?.kind === "too-long" && seedanceDraftFinalizeResolutionOf(stored) !== "4k" ? withheld.maxSec : undefined
}

const NO_RERUNS: ReadonlySet<string> = new Set()

/**
 * The draft a Video Upscale node finishes, as the route's 4K rules read it
 * (`seedanceFinalizeDraftQuote`, the node as it stands): a take the default
 * provider made (its task id is no route reference, `alternateRouteTaskRefOf`,
 * the reading the server's finish admission uses) is `defaultTake`, as the
 * server sends its finish to that provider at any size and length (decided
 * 2026-12-23); a take the route made, or the draft the node's run makes, carries
 * its whole billed seconds where the graph knows them. Undefined where no draft
 * is known.
 */
export function seedanceFinishDraftOf(node: EstimateGraphNode, nodes: readonly EstimateGraphNode[], edges: readonly EstimateGraphEdge[]): SeedanceFinishDraft | undefined {
  const quote = seedanceFinalizeDraftQuote(node, nodes, edges, NO_RERUNS)
  if (!quote) return undefined
  if (quote.kind === "existing" && alternateRouteTaskRefOf(quote.taskId) === undefined) return { defaultTake: true }
  return quote.draftSec !== undefined ? { sec: quote.draftSec } : {}
}
