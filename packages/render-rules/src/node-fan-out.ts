/**
 * What the settings of one node say about runs: how many items one run of it
 * hands on (a Content Ideas' ideas, a clips plan's clips, a Social Search's
 * posts, a split image's layers, …), how often its Repeat runs it, and which
 * providers it names. How often a node runs in a graph is `run-counter.ts`'s
 * answer, which reads these.
 */
import {
  clampContentIdeasCount,
} from "@nodaro/shared/credits"
import {
  COLLECTION_READ_LIMIT_MAX,
} from "@nodaro/shared/nodes"
import {
  decodeProviderItem,
  expandItemsWithRepeat,
  getEffectiveRepeatCount,
  REPEATABLE_NODE_TYPES,
  type SelectorFields,
} from "@nodaro/shared/workflow"
import {
  editPlanSavedOutput,
} from "@nodaro/shared/edl"
import {
  isSocialSearchPickFrozen,
  SOCIAL_READ_DEFAULT_LIMIT,
  SOCIAL_READ_LIMIT_MAX,
  socialPostsFrom,
  socialSearchPickTop,
  TELEGRAM_FEED_DEFAULT_LIMIT,
  TELEGRAM_FEED_LIMIT_MAX,
  telegramPostsFrom,
} from "@nodaro/shared/social"
import { mediaLengthSecOf, type EditPlanOutputReader, type EstimateGraphNode } from "./apply-edl-estimate"
import { wiresInto } from "./graph-index"
import { editPlanClipFanOut, selectedFanOutCount, type FanOutGraphEdge } from "./clip-fan-out"
import { SPLIT_MEDIA_ASSUMED_SOURCE_SEC, SPLIT_SHOTS_ASSUMED_SHOT_SEC, splitMediaPartCount, splitMediaParts } from "./split-media-parts"
import { runWireLengthSec } from "./utility-wire-length"
import { UNIT_LIST_OUTPUTS } from "./unit-list-outputs.generated"
import { UNIT_LIST_RULES } from "./unit-list-rules"
import { listCountIsOpen } from "./open-list-count"
import { unitSideFieldOf } from "./unit-batch-side-outputs"
import { usecaseResultItems } from "./use-case-registry"
import { withSettingsWired } from "./wired-settings"

/** Downstream runs one run of a producer makes the node after it run. */
export type ProducerFanOut = (
  data: Record<string, unknown>,
  reruns: boolean,
  selector?: SelectorFields,
  planOutputOf?: EditPlanOutputReader,
) => number

const dataOf = (n: EstimateGraphNode): Record<string, unknown> => (n.data as Record<string, unknown> | undefined) ?? {}
const edgeDataOf = (e: FanOutGraphEdge): Record<string, unknown> | undefined =>
  e.data && typeof e.data === "object" ? (e.data as Record<string, unknown>) : undefined

/** `n` items, of which the selector keeps; at least 1. */
function keptOrOne(n: number, selector: SelectorFields | undefined): number {
  const kept = selectedFanOutCount(n, selector)
  return kept > 0 ? kept : 1
}

/**
 * Downstream executions one Content Ideas run fans out: one per idea. Not
 * re-running → its saved briefs are what iterate (exact). Running → it writes
 * `count` ideas, clamped the way the run clamps it (1–10, default 5).
 */
function contentIdeasFanOut(data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields): number {
  const saved = Array.isArray(data.ideaBriefs)
    ? data.ideaBriefs.filter((b) => typeof b === "string" && b.trim() !== "").length
    : 0
  return keptOrOne(!reruns && saved > 0 ? saved : clampContentIdeasCount(data.count), selector)
}

/**
 * Downstream executions one Social Search fans out on an Each wire: one per
 * post it passes on. Not re-running, or picks kept → the posts it holds now
 * (exact). Running a fresh search → the first `pickTop` posts (default 5).
 */
function socialSearchFanOut(data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields): number {
  const held = socialPostsFrom(data.generatedJson).length
  const posts = (!reruns || isSocialSearchPickFrozen("social-search", data)) && held > 0 ? held : socialSearchPickTop(data.pickTop)
  return keptOrOne(posts, selector)
}

/** Telegram Channel Feed on an Each wire: one run per post the node holds, else per post its limit allows. */
function telegramFeedFanOut(data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields): number {
  const held = telegramPostsFrom(data.generatedJson).length
  const posts = !reruns && held > 0 ? held : Math.max(1, Math.min(TELEGRAM_FEED_LIMIT_MAX, Number(data.limit) || TELEGRAM_FEED_DEFAULT_LIMIT))
  return keptOrOne(posts, selector)
}

/** Read Collection on an Each wire: the records it holds, else its limit. */
function collectionReadFanOut(data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields): number {
  const held = Array.isArray(data.generatedJson) ? data.generatedJson.length : 0
  const records = !reruns && held > 0 ? held : Math.max(1, Math.min(COLLECTION_READ_LIMIT_MAX, Number(data.limit) || 50))
  return keptOrOne(records, selector)
}

/** A post reader (Read Inspiration, Read Competitor) on an Each wire: the posts it holds, else its limit. */
function socialReaderFanOut(data: Record<string, unknown>, reruns: boolean, selector?: SelectorFields): number {
  const held = Array.isArray(data.generatedJson) ? data.generatedJson.length : 0
  const posts = !reruns && held > 0 ? held : Math.max(1, Math.min(SOCIAL_READ_LIMIT_MAX, Number(data.limit) || SOCIAL_READ_DEFAULT_LIMIT))
  return keptOrOne(posts, selector)
}

/**
 * Split into Chunks on an Each wire: one run per part on the wire's pip (its
 * video parts on `video`, its audio parts on `audio`). Not re-running, it
 * holds its parts: their count (exact). Running, it makes as many as its
 * input's length at its part length allows (`splitMediaPartCount`), the input
 * being the one the pip splits (video, else audio when the wire names no
 * pip); a length nothing records is quoted at a typical source length
 * (`SPLIT_MEDIA_ASSUMED_SOURCE_SEC`). Split at the shots (`mode: "shots"`), its
 * parts are quoted at one per `SPLIT_SHOTS_ASSUMED_SHOT_SEC` of the input.
 * A pip with no input wired carries nothing and multiplies nothing.
 */
function splitMediaFanOut(
  source: EstimateGraphNode,
  edge: FanOutGraphEdge,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader,
  clipsOnWire: ((wire: FanOutGraphEdge) => number) | undefined,
): number {
  const data = dataOf(source)
  const selector = edgeDataOf(edge) as SelectorFields | undefined
  const held = splitMediaParts({ videoUrls: data.generatedVideoUrls, audioUrls: data.generatedAudioUrls }, edge.sourceHandle)
  if (!rerunIds.has(source.id) && held.length > 0) return keptOrOne(held.length, selector)
  const inputs = wiresInto(edges)(source.id)
  const pip = edge.sourceHandle === "audio" || edge.sourceHandle === "audio-out" ? "audio"
    : edge.sourceHandle === "video" || edge.sourceHandle === "video-out" ? "video"
    : undefined
  const isAudioIn = (e: FanOutGraphEdge) => e.targetHandle === "audio" || e.targetHandle === "audio-in"
  const input = pip === "audio" ? inputs.find(isAudioIn)
    : pip === "video" ? inputs.find((e) => !isAudioIn(e))
    : inputs.find((e) => !isAudioIn(e)) ?? inputs.find(isAudioIn)
  if (!input) return 1
  // At the shots, the parts are the video's shots: quoted at the assumed shot length.
  const chunkSec = data.mode === "shots" ? SPLIT_SHOTS_ASSUMED_SHOT_SEC
    : typeof data.chunkDuration === "number" && data.chunkDuration > 0 ? data.chunkDuration : 10
  const lengthSec = runWireLengthSec(input.source, nodes, edges, rerunIds, {
    planOutputOf,
    otherSec: (origin) => mediaLengthSecOf(dataOf(origin)),
    clipsOnWire,
  })
  return keptOrOne(splitMediaPartCount(lengthSec ?? SPLIT_MEDIA_ASSUMED_SOURCE_SEC, chunkSec), selector)
}

/**
 * Fan-out producers in FAN_OUT_EACH_TYPES that are not list operations: one
 * downstream run per item they emit. A producer missing here is estimated as
 * ONE run downstream, which under-quotes; the editor's cost-multiplier test
 * fails the build for any such producer.
 */
export const PRODUCER_FAN_OUT: Readonly<Record<string, ProducerFanOut>> = {
  "edit-plan": (data, reruns, selector, planOutputOf) => editPlanClipFanOut(data, reruns, selector, planOutputOf ?? editPlanSavedOutput),
  "content-ideas": contentIdeasFanOut,
}

/**
 * Producers NOT in FAN_OUT_EACH_TYPES (a wire from them passes the whole list
 * by default) whose wire, once set to Each, runs the next node once per item
 * they emit. Sized the same way as PRODUCER_FAN_OUT.
 */
export const EACH_WIRE_FAN_OUT: Readonly<Record<string, ProducerFanOut>> = {
  "social-search": socialSearchFanOut,
  "telegram-channel-feed": telegramFeedFanOut,
  "collection-read": collectionReadFanOut,
  "inspiration-read": socialReaderFanOut,
  "competitor-read": socialReaderFanOut,
}

const producerOf = (type: string | null | undefined): ProducerFanOut | undefined =>
  PRODUCER_FAN_OUT[type ?? ""] ?? EACH_WIRE_FAN_OUT[type ?? ""]

/** How a node unit's list output is sized before a first run: its manifest's `listRule` and `listLimit`, as generated. */
export type UnitListSizing = Pick<(typeof UNIT_LIST_OUTPUTS)[number], "rule" | "limit">

/**
 * The most items one run of a node unit makes on a list output, as its
 * manifest sizes it before the run (`sizing`, from unit-list-outputs.generated.ts),
 * for the node's settings (`data`): the unit's own run rule (`listRule`, a key
 * of `UNIT_LIST_RULES`) — the same reading of its settings the run makes, so
 * a hostile or mistyped value is counted as the run counts it (decided
 * 2026-12-24) — and never above `listLimit`, the most any run makes.
 * Undefined for an output with no rule: the estimate then counts the list the
 * node holds, else one run.
 */
export function unitListMost(sizing: UnitListSizing, data: Readonly<Record<string, unknown>>): number | undefined {
  const rule = sizing.rule === undefined ? undefined : UNIT_LIST_RULES[sizing.rule]
  if (!rule) return undefined
  const made = rule(data)
  const most = Number.isFinite(made) && made > 0 ? Math.floor(made) : 0
  return sizing.limit === undefined ? most : Math.min(most, sizing.limit)
}

/**
 * The settings (data keys) of a node unit of `type` that decide how many items
 * one run makes on a list output: the keys its manifest says the output's run
 * rule reads (`listReads`), for every output sized by a rule with a limit — one
 * an open count can be counted at. Empty for any other node.
 */
export function unitListCountSettings(type: string | null | undefined): readonly string[] {
  return [...new Set(UNIT_LIST_OUTPUTS.flatMap((r) => (r.type === type && r.rule !== undefined && r.limit !== undefined ? r.reads ?? [] : [])))]
}

/**
 * The items one run of a node unit makes on a LIST output (each layer of a
 * split image, each object cut out), before that run: the most its own rule
 * says (`unitListMost`), or the output's limit where the count of its settings
 * is open (`withOpenListCount`). An output with no rule is taken to make as
 * many as it holds (`unitSideFieldOf` "list"). At least 1; undefined for any
 * other output. Rows from the manifests, so no unit is named here.
 */
function unitListItems(source: EstimateGraphNode, sourceHandle: string | null | undefined): number | undefined {
  const row = UNIT_LIST_OUTPUTS.find((r) => r.type === source.type && r.pip === sourceHandle)
  if (!row) return undefined
  const data = dataOf(source)
  const most = listCountIsOpen(data) && row.rule !== undefined && row.limit !== undefined ? row.limit : unitListMost(row, data)
  if (most !== undefined) return Math.max(1, most)
  const held = unitSideFieldOf(data, row.from, "list")
  return Math.max(1, Array.isArray(held) ? held.filter((v) => typeof v === "string" && v !== "").length : 0)
}

/**
 * How many items one run of `source` hands on from this pip, where its settings
 * say it: a clips plan's clips, a Content Ideas' ideas, a feed's posts, a split
 * recording's parts, a Trailer's formats, a Clip Pack's clips, a node unit's
 * list at the most a run makes. Undefined for any other output.
 */
export function itemsOfOneRun(
  source: EstimateGraphNode,
  sourceHandle: string | null | undefined,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader = editPlanSavedOutput,
  /** How many clips a wire hands a Combine Videos before it, whose length decides how many parts a recording is split into. */
  clipsOnWire?: (wire: FanOutGraphEdge) => number,
): number | undefined {
  const producer = producerOf(source.type)
  if (producer) return producer(dataOf(source), true)
  if (source.type === "split-media") return splitMediaFanOut(source, { source: source.id, sourceHandle, target: "" }, nodes, edges, rerunIds, planOutputOf, clipsOnWire)
  const delivered = usecaseResultItems(source.type, dataOf(source))
  if (delivered !== undefined) return delivered
  return unitListItems(source, sourceHandle)
}

/** How often a node runs with no list, and for each item of one: its Repeat count, for a type the run repeats (`REPEATABLE_NODE_TYPES`). */
export const nodeRepeats = (type: string | null | undefined, data: Record<string, unknown> | undefined): number =>
  REPEATABLE_NODE_TYPES.has(type ?? "") ? getEffectiveRepeatCount(data ?? {}) : 1

/**
 * The providers a node names when it names two or more (`data.providers`), in
 * order and once per entry: the run's own expansion (`expandItemsWithRepeat`,
 * which runs each entry once per repeat). `undefined` for a single-provider
 * node. Which of them a run reads is {@link providersOfRun}'s answer.
 */
export function nodeProviders(type: string | undefined, data: Record<string, unknown> | undefined): readonly string[] | undefined {
  const d = data ?? {}
  const items = expandItemsWithRepeat(undefined, type ?? "", d)
  if (!items) return undefined
  const repeat = nodeRepeats(type, d)
  const providers = items.filter((_, i) => i % repeat === 0).map(decodeProviderItem)
  return providers.length >= 2 && providers.every((p): p is string => p !== undefined) ? providers : undefined
}

/** A node and the graph its wired Settings are read from. */
type SettingsGraph = Parameters<typeof withSettingsWired>

/**
 * The providers of a node counted to run `runs` times (`run-counter.ts`):
 * the caller prices each at its own row and multiplies by `runs`. `undefined`
 * where the run reads the node's own model alone: a list of more than one item
 * runs it once per item on that one, whatever else the node names
 * (`expandItemsWithRepeat`), and a Provider wired into its Settings leaves one.
 */
export function providersOfRun(
  node: SettingsGraph[0],
  nodes: SettingsGraph[1],
  edges: SettingsGraph[2],
  runs: number,
): readonly string[] | undefined {
  const type = node.type ?? undefined
  const providersIn = ({ data }: SettingsGraph[0]) => nodeProviders(type, data as Record<string, unknown> | undefined)
  if (!providersIn(node) || runs > nodeRepeats(type, node.data as Record<string, unknown> | undefined)) return undefined
  return providersIn(withSettingsWired(node, nodes, edges))
}
