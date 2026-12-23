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
  type HiddenRouteChoice,
  type RouteChoiceSetting,
  type RouteChoiceWiring,
  type RouteChoiceWiringEdge,
  type RouteHiddenChoices,
} from "@nodaro/render-rules"
import { seedanceDraftFinalizeResolutionOf } from "@nodaro/shared/model-catalog"
import { klingPreviewOffered, routeHiddenChoicesOf, seedanceDraftFinish4kWithheld } from "./surface-availability"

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
  const { provider, draft, generateAudio } = node.data
  if (provider !== "kling-4-5-preview" || (draft !== true && generateAudio !== false)) return hidden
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
 * The props a sound switch takes for `node` (its `generateAudio` is the value
 * shown): disabled (with why) when the value it would switch to is not offered
 * right now; the reason alone when the node holds a value that is not. Nothing
 * where both are offered, or where the node's run is not judged on its sound.
 * Never moves the value.
 */
export function routeSoundSwitch(node: RouteChoiceNode, unavailableText: string): { disabled?: true; title?: string } {
  const hidden = hiddenForControl(node, "sound")
  const on = node.data.generateAudio !== false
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

/**
 * The row lock of a Seedance 2.5 draft's finish size (Video Upscale's
 * Seedance 2.5 HD, decided 2026-12-22), read like {@link routeChoiceRowLock}:
 * 4K where it is withheld here (`seedanceDraftFinish4kWithheld`: this
 * deployment's alternate route makes the Seedance 2.5 drafts and does not
 * finish them at 4K, so the server refuses such a finish by name before
 * anything is held) — {@link HIDDEN_ROUTE_ROW} when the node does not hold it,
 * `unavailableText` when it does (kept, greyed, never moved). Null for 1080p,
 * and for 4K wherever it is offered.
 */
export function seedanceDraftFinishRowLock(size: unknown, stored: unknown, unavailableText: string): string | null {
  if (seedanceDraftFinalizeResolutionOf(size) !== "4k" || !seedanceDraftFinish4kWithheld()) return null
  return seedanceDraftFinalizeResolutionOf(stored) === "4k" ? unavailableText : HIDDEN_ROUTE_ROW
}
