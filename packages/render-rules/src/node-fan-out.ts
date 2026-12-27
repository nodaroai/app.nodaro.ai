/**
 * How many times a node runs in one run of its workflow: the runs its incoming
 * Each wires fan it out to (a List's items, a Content Ideas' ideas, a clips
 * plan's clips, a Social Search's posts, …) times its Repeat count. The one
 * rule the editor's run estimate (`getFanOutMultiplier`) and the listing a
 * published app, component or template stores both read (decided 2026-10-07),
 * so a listed price counts every run the editor's estimate counts.
 *
 * Several providers on one node are counted by the caller, which prices each
 * provider at its own row ({@link nodeProviders}).
 */
import {
  clampContentIdeasCount,
} from "@nodaro/shared/credits"
import {
  COLLECTION_READ_LIMIT_MAX,
  defaultEdgeOutputMode,
  FAN_OUT_EACH_TYPES,
  isFanInEdge,
  listResultsServeHandle,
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
import { nodesOf, oncePerGraph, wiresInto } from "./graph-index"
import { bypassTeleports, isTeleportNodeType } from "./teleport-bypass"
import { editPlanClipFanOut, heldBatchFanOut, inheritedClipFanOut, selectedFanOutCount, type FanOutGraphEdge } from "./clip-fan-out"
import { SPLIT_MEDIA_ASSUMED_SOURCE_SEC, SPLIT_SHOTS_ASSUMED_SHOT_SEC, splitMediaPartCount, splitMediaParts } from "./split-media-parts"
import { runWireLengthSec } from "./utility-wire-length"
import { UNIT_LIST_OUTPUTS } from "./unit-list-outputs.generated"
import { UNIT_LIST_RULES } from "./unit-list-rules"
import { listCountIsOpen } from "./open-list-count"
import { unitHeldBatch, unitSideFieldOf } from "./unit-batch-side-outputs"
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

/** How many of `items` a selector keeps: 0 when it keeps one or none (counted by their number alone). */
function fanOutCount(items: readonly unknown[], selector: SelectorFields | undefined): number {
  return selectedFanOutCount(items.length, selector)
}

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

/** The mode an edge runs in: its own, else its producer's default. */
function edgeMode(edge: FanOutGraphEdge, source: EstimateGraphNode): string | undefined {
  return (edgeDataOf(edge)?.outputMode as string | undefined) ?? defaultEdgeOutputMode(source.type, edge.sourceHandle)
}

/** A List's items as a run iterates them (its single column, newline-separated). */
function listItemsOf(data: Record<string, unknown>): string[] {
  return (typeof data.items === "string" ? data.items : "").split("\n").map((s) => s.trim()).filter(Boolean)
}

/** A List's runs on a wire: its items, else (more than one) its rows. 0 when it fans nothing out. */
function listFanOut(data: Record<string, unknown>, selector: SelectorFields | undefined): number {
  const items = fanOutCount(listItemsOf(data), selector)
  if (items > 0) return items
  const rows = data.rows as unknown[] | undefined
  if (Array.isArray(rows) && rows.length > 1) return fanOutCount(rows, selector)
  return 0
}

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
 * The runs an Each wire from a node unit's LIST output makes (a list one run
 * produced on that pip — each layer of a split image, each object cut out):
 * before a first run, or when the source re-runs, the most items a run makes
 * (`unitListMost`: the unit's own run rule, at most its limit) times the runs
 * the source itself makes (`sourceRuns`: a source run once per upstream item
 * hands on every run's list, row by row — unit-batch-side-outputs.ts); after
 * one, the list an Each wire reads (`unitSideFieldOf` "list": while it holds
 * the batch of a run once per item, that whole list; else its active take's
 * own). An output with no rule counts the list it holds. 0 when it fans
 * nothing out. Settings whose list count is open (`withOpenListCount`) count
 * the output's limit in place of the rule's reading of them.
 * Rows from the manifests (unit-list-outputs.generated.ts), so no unit is
 * named here.
 */
function unitListFanOut(
  source: EstimateGraphNode,
  sourceHandle: string | null | undefined,
  rerun: boolean,
  selector: SelectorFields | undefined,
  sourceRuns: () => number,
): number | undefined {
  const row = UNIT_LIST_OUTPUTS.find((r) => r.type === source.type && r.pip === sourceHandle)
  if (!row) return undefined
  const data = dataOf(source)
  // The list an Each wire from the pip fans out over: every row's while the
  // node holds a batch, else the active take's own (unitSideFieldOf "list").
  const value = unitSideFieldOf(data, row.from, "list")
  const held = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v !== "") : []
  if (!rerun && held.length > 0) return fanOutCount(held, selector)
  // A count left open (`withOpenListCount`, a listing's "up to"): the most any run makes, where a rule sizes the output.
  const most = listCountIsOpen(data) && row.rule !== undefined && row.limit !== undefined ? row.limit : unitListMost(row, data)
  if (most === undefined) return fanOutCount(held, selector)
  // Counted, never built: `most` is at most the output's limit, and the runs
  // the source makes may themselves be a product of nested fan-outs.
  return selectedFanOutCount(most * Math.max(1, sourceRuns()), selector)
}

/**
 * The runs an Each wire from the media TAKE pip of a node unit whose take
 * carries a list (`take` of its UNIT_LIST_OUTPUTS row; an edge naming no pip
 * reads it) makes: the batch of a run once per upstream item — the one it
 * holds (`unitHeldBatch`) when it is not re-run, else one take per run it
 * makes (`sourceRuns`). 0 when it fans nothing out; undefined for any other
 * pip or source.
 */
function unitTakeBatchFanOut(
  source: EstimateGraphNode,
  sourceHandle: string | null | undefined,
  rerun: boolean,
  selector: SelectorFields | undefined,
  sourceRuns: () => number,
): number | undefined {
  const row = UNIT_LIST_OUTPUTS.find((r) => r.type === source.type && r.take !== undefined)
  if (!row || (sourceHandle != null && sourceHandle !== row.take)) return undefined
  if (!rerun) return fanOutCount(unitHeldBatch(dataOf(source)), selector)
  return selectedFanOutCount(Math.max(1, sourceRuns()), selector)
}

/** An Each wire whose producer emits nothing on it: 0 runs. */
function eachWireCarriesNothing(
  edge: FanOutGraphEdge,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader,
): boolean {
  const source = nodesOf(nodes)(edge.source)
  if (!source || edgeMode(edge, source) !== "each") return false
  const producer = producerOf(source.type)
  if (producer) return producer(dataOf(source), rerunIds.has(source.id), edgeDataOf(edge) as SelectorFields | undefined, planOutputOf) === 0
  if (!listResultsServeHandle(source.type, edge.sourceHandle) || heldBatchFanOut(source, rerunIds) > 1) return false
  return inheritedClipFanOut(source, nodes, edges, rerunIds, planOutputOf) === 0
}

/** The runs of the nodes behind one, by id. One that is missing leads back to itself: a cycle, which never runs, counted once. */
type RunsBehind = ReadonlyMap<string, number>

/**
 * How often the nodes run whose own runs decide what an Each wire of theirs
 * makes (`unitListFanOut`, `unitTakeBatchFanOut`), all the way up from `node`:
 * the farthest first and each once, however many paths lead to it, so a chain
 * of thousands is no call inside a call.
 */
function runsBehind(
  node: EstimateGraphNode,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader,
): RunsBehind {
  const [nodeOf, into] = [nodesOf(nodes), wiresInto(edges)]
  const behind = ({ id }: EstimateGraphNode) => into(id).flatMap((e) => {
    const source = nodeOf(e.source)
    return source && UNIT_LIST_OUTPUTS.some((r) => r.type === source.type) ? [{ source, behindIsCounted: false }] : []
  })
  const counted = new Map<string, number>()
  const met = new Set([node.id])
  const open = behind(node)
  for (let next = open.pop(); next; next = open.pop()) {
    const { source, behindIsCounted } = next
    if (behindIsCounted) {
      counted.set(source.id, eachWireRuns(source, nodes, edges, rerunIds, planOutputOf, counted) * nodeRepeats(source.type, dataOf(source)))
      continue
    }
    if (met.has(source.id)) continue
    met.add(source.id)
    open.push({ source, behindIsCounted: true })
    for (const further of behind(source)) open.push(further)
  }
  return counted
}

/** The runs `node`'s incoming Each wires make it (1 when none; 0 when one carries nothing). */
export function baseFanOut(
  node: EstimateGraphNode,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader = editPlanSavedOutput,
): number {
  return eachWireRuns(node, nodes, edges, rerunIds, planOutputOf, runsBehind(node, nodes, edges, rerunIds, planOutputOf))
}

/** {@link baseFanOut}, the runs behind the node counted. */
function eachWireRuns(
  node: EstimateGraphNode,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader,
  runs: RunsBehind,
): number {
  const [nodeOf, into] = [nodesOf(nodes), wiresInto(edges)]
  const incoming = into(node.id)
  // A wire that carries nothing (an Edit Plan whose review or selection keeps
  // no clip) means the node does not run, whatever another wire lists. Checked
  // over every wire BEFORE any count, so the answer never depends on the order
  // the wires were drawn in.
  if (incoming.some((e) => eachWireCarriesNothing(e, nodes, edges, rerunIds, planOutputOf))) return 0

  for (const edge of incoming) {
    // A wire a fan-in node folds (FAN_IN_TARGETS: Speaker Frames' edl, Choose Best, the list operators, …)
    // never fans it out: both engines run it once over everything the wire carries. The engines
    // run a fan-in node once on ANY wire (`isFanInNodeType`); counting its other Each wires here
    // over-quotes it, the safe side.
    if (isFanInEdge(node.type, edge.targetHandle)) continue
    const source = nodeOf(edge.source)
    if (!source) continue
    const mode = edgeMode(edge, source)
    if (mode !== "each") continue
    const selector = edgeDataOf(edge) as SelectorFields | undefined

    const producer = producerOf(source.type)
    if (producer) {
      const n = producer(dataOf(source), rerunIds.has(source.id), selector, planOutputOf)
      if (n > 1) return n
    }

    if (source.type === "list") {
      const n = listFanOut(dataOf(source), selector)
      if (n > 0) return n
    }

    if (source.type === "split-media") {
      const n = splitMediaFanOut(source, edge, nodes, edges, rerunIds, planOutputOf)
      if (n > 1) return n
    }

    // A node unit's list output (a split image's layers): its most items before a first run — every
    // run's, when the source itself runs once per upstream item — and its list after.
    const sourceRuns = () => runs.get(source.id) ?? 1
    const unitList = unitListFanOut(source, edge.sourceHandle, rerunIds.has(source.id), selector, sourceRuns)
    if (unitList !== undefined && unitList > 1) return unitList
    // …and its media take pip: the batch of a run once per upstream item (one take per picture).
    const takeBatch = unitTakeBatchFanOut(source, edge.sourceHandle, rerunIds.has(source.id), selector, sourceRuns)
    if (takeBatch !== undefined && takeBatch > 1) return takeBatch

    // Transitive: a Text node fed by a List on an Each wire.
    if (source.type === "text-prompt") {
      for (const upEdge of into(source.id)) {
        const list = nodeOf(upEdge.source)
        if (!list || !FAN_OUT_EACH_TYPES.has(list.type ?? "")) continue
        if (((edgeDataOf(upEdge)?.outputMode as string | undefined) ?? "each") !== "each") continue
        if (list.type !== "list") continue
        const n = listFanOut(dataOf(list), edgeDataOf(upEdge) as SelectorFields | undefined)
        if (n > 0) return n
      }
    }

    // Clip Pack: an Each wire (set by hand, or a per-handle default like
    // Camera Switch's EDL) from a node that is itself fanned out per clip.
    if (listResultsServeHandle(source.type, edge.sourceHandle)) {
      const held = heldBatchFanOut(source, rerunIds)
      if (held > 1) return held
      const inherited = inheritedClipFanOut(source, nodes, edges, rerunIds, planOutputOf)
      if (inherited > 1) return inherited
    }
  }
  return 1
}

const teleportsOf = oncePerGraph((nodes: readonly EstimateGraphNode[]) => nodes.filter((n) => isTeleportNodeType(n.type)))

/**
 * How many times `node` runs: {@link baseFanOut} times its Repeat count — for
 * a type the run repeats (`REPEATABLE_NODE_TYPES`, what both engines'
 * expansion reads). Any other node runs once per item whatever its data says:
 * Loop Video's `repeatCount` is how many times it loops the clip, not a Repeat.
 * `rerunIds` are the nodes about to execute: a producer among them makes a
 * fresh set (its count setting, or its default), one outside them hands on
 * the set it holds.
 */
export function nodeFanOut(
  node: EstimateGraphNode,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader = editPlanSavedOutput,
): number {
  // A Teleport pair passes on exactly what entered it — counted as the run
  // fans out through it (both engines read the bypassed graph).
  const carried = teleportsOf(nodes).length > 0 ? bypassTeleports(nodes, edges) : edges
  return baseFanOut(node, nodes, carried, rerunIds, planOutputOf) * nodeRepeats(node.type, dataOf(node))
}

/**
 * How many clips a Bundle wire (`outputMode: "all"`) hands its target in one
 * run — a fan-IN (decided 2026-10-13): every run of a fanned-out source (a
 * Trim run once per List item hands Combine Videos all its trims), or every
 * item a list source hands on (a List, a clips plan, a held batch), counted
 * the way that source would fan a consumer out on an Each wire. 1 for any
 * other wire. The run accumulates each of them into the target
 * (`ARRAY_ACCUMULATING_TYPES`), so an estimate prices the target with this
 * many inputs.
 */
export function fanInClipCount(
  edge: FanOutGraphEdge,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader = editPlanSavedOutput,
): number {
  const source = nodesOf(nodes)(edge.source)
  if (!source || edgeMode(edge, source) !== "all") return 1
  const runs = nodeFanOut(source, nodes, edges, rerunIds, planOutputOf)
  // The items the source itself hands on: what it would fan a consumer out to on an Each wire.
  const virtual = { id: `${edge.target}::fan-in::${edge.source}`, type: null }
  const eachWire = { ...edge, target: virtual.id, data: { ...(edgeDataOf(edge) ?? {}), outputMode: "each" } }
  const items = baseFanOut(virtual, [...nodes, virtual], [...edges, eachWire], rerunIds, planOutputOf)
  return Math.max(1, runs, items)
}

/**
 * How many items one run of `source` hands on from this pip, where its settings
 * say it: a clips plan's clips, a Content Ideas' ideas, a feed's posts, a split
 * recording's parts, a Trailer's formats, a Clip Pack's clips, a node unit's
 * list at the most a run makes. What {@link baseFanOut} counts behind its Each
 * wire when it runs, without the runs of its own. Undefined for any other output.
 */
export function itemsOfOneRun(
  source: EstimateGraphNode,
  sourceHandle: string | null | undefined,
  nodes: readonly EstimateGraphNode[],
  edges: readonly FanOutGraphEdge[],
  rerunIds: ReadonlySet<string>,
  planOutputOf: EditPlanOutputReader = editPlanSavedOutput,
): number | undefined {
  const producer = producerOf(source.type)
  if (producer) return producer(dataOf(source), true)
  if (source.type === "split-media") return splitMediaFanOut(source, { source: source.id, sourceHandle, target: "" }, nodes, edges, rerunIds, planOutputOf)
  const delivered = usecaseResultItems(source.type, dataOf(source))
  if (delivered !== undefined) return delivered
  const listed = unitListFanOut(source, sourceHandle, true, undefined, () => 1)
  return listed === undefined ? undefined : Math.max(1, listed)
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
 * The providers of a node counted to run `runs` times ({@link nodeFanOut}):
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
