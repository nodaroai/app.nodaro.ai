/**
 * The lists a node hands on to the wires that leave it, read off its state:
 * this run's output, else its saved data where that may stand in
 * (saved-data.ts). One reading for what a wire brings a node and for a List's
 * column it fills (input-resolver.ts), and for a price asked before the run
 * (video-run-start.ts).
 */

import { unitDescriptorOf } from "../../lib/unit-descriptors.js"
import { unitTakePipOf } from "../../lib/unit-compose.js"
// @registry-enumerates isUnitTakePip asks the output pip of the one source type it is given (unitDescriptorOf)
import { extractAllGeneratedResults, liveRowColumn, parseGroupHandle, selectListItems, splitByLoopDelimiter, splitGeneratedItems } from "@nodaro/shared/workflow"
import { isRenderNodeType, listResultsServeHandle, ownsItsList, rendersLatestBatch } from "@nodaro/shared/nodes"
import { featuredInstagramOutputs, featuredMetaAdOutputs } from "@nodaro/shared/social"
import { columnRows, isUseCaseNodeType, listWireDefault, namesOneValue, readWire, savedListRows, savedStringList, scenePicturesOnWire, scriptSceneList, splitMediaPartAt, type ListRead, type OutputList, type WirePick } from "@nodaro/render-rules"
import { isSourceNode } from "./execution-graph.js"
import { aggregateBuckets, extractSourceNodeOutput, getPrimaryOutput, heldOutputOf, memberOutput, savedOutputFor, unitListPipItemsFor, unitLookPipJsonFor, unitTakeBatchFor, type ExtractContext } from "./output-extractor.js"
import { jsonArrayItems, listFor, savedDataAllowed, savedListFor, seededFromSavedData, splitMediaPartsFor } from "./saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "./types.js"
import { usecaseSavedNodeOutput } from "./use-case-output.js"

/** What one output lists. */
export interface WireLists {
  /** By position: what an item pick, a range or a Bundle addresses. */
  readonly items: string[] | undefined
  /**
   * By row, what a fan-out iteration indexes: the row-aligned twin when the
   * source publishes one (Extract Field), else the list itself.
   */
  readonly rows: string[] | undefined
}

const NO_LISTS: WireLists = { items: undefined, rows: undefined }

/** The lists a wire from this pip reads. */
export function wireListsFor(source: SimpleNode, sourceHandle: string | null | undefined, state: NodeExecutionState | undefined): WireLists {
  // Generate Text (llm-chat) `items` handle MUST resolve via the current
  // ===NEXT=== split (resolveLlmChatItems), NEVER via a stale
  // `data.generatedResults` snapshot persisted from a prior browser run: the
  // frontend's `items` handle ALWAYS splits the current text.
  if (source.type === "llm-chat" && sourceHandle === "items") return NO_LISTS
  // A handle the per-iteration results do not serve (Camera Switch's
  // transcript beside its per-clip EDLs) reads its single value, in every mode.
  if (!listResultsServeHandle(source.type, sourceHandle)) return NO_LISTS
  // A render's `json` hands on the transcript of its edit, never the files it made.
  if (isRenderNodeType(source.type) && sourceHandle === "json") return NO_LISTS
  const items = listedItemsFor(source, sourceHandle, state)
  return { items, rows: state?.output?.alignedListResults ?? items }
}

function listedItemsFor(source: SimpleNode, sourceHandle: string | null | undefined, state: NodeExecutionState | undefined): string[] | undefined {
  const channel = source.type === "selector" ? selectorChannelFor(source, sourceHandle, state) : undefined
  if (channel) return channel
  // Split into Chunks: its parts on this wire's pip (video or audio) — what
  // an Each wire iterates and an item / Bundle wire addresses.
  const parts = source.type === "split-media" ? splitMediaPartsFor(source, state, sourceHandle) : undefined
  if (parts) return parts
  // A node unit's list pip lists the files that one run made on it — nothing
  // when it holds none, never the node's take history (unitListPipItemsFor).
  const unitList = unitListPipItemsFor(source, state, sourceHandle)
  if (unitList) return unitList.items?.slice()
  // A node unit's look pip lists its own output (an array is its list), never
  // another output's (unitLookPipJsonFor; the editor's extractNodeOutputAsList).
  const unitPipJson = unitLookPipJsonFor(source, state, sourceHandle)
  if (unitPipJson) return jsonArrayItems(unitPipJson.value)
  if (isUseCaseNodeType(source.type) && sourceHandle === "json") return usecasePlanListFor(source, state, sourceHandle)
  // The take pip of a unit whose takes carry side outputs lists only this
  // run's takes, never its saved take history (isUnitTakePip).
  return isUnitTakePip(source.type, sourceHandle) ? unitTakeBatchFor(source, state) : listFor(source, state)
}

/**
 * The list a List's column takes in through a wire from any node but another
 * List, or the few whose items come whole (resolveLlmChatItems). `keepEmpty`:
 * row-aligned, an empty item kept in its place.
 */
export function columnListFor(
  source: SimpleNode,
  sourceHandle: string | null | undefined,
  state: NodeExecutionState | undefined,
  keepEmpty: boolean,
): string[] | undefined {
  // As on every other wire: a render's `json`, or any pip a node's batch does not serve, lists nothing.
  if (!listResultsServeHandle(source.type, sourceHandle) || (isRenderNodeType(source.type) && sourceHandle === "json")) return undefined
  const isValue = (v: unknown): v is string => typeof v === "string" && (keepEmpty || v.length > 0)
  // Selector emits picked/rest channels keyed by sourceHandle: it never
  // populates listResults, so the generic branch below would miss it.
  if (source.type === "selector") return selectorChannelFor(source, sourceHandle, state)?.filter(isValue)
  // Split into Chunks: its parts on the pip the column is wired to (this
  // run's, else its saved ones) — not a generic list, so the branch below
  // would read only the first part.
  if (source.type === "split-media") return splitMediaPartsFor(source, state, sourceHandle)
  // Any other node: prefer completed state's listResults (fan-out output),
  // fall back to the node's accumulated generatedResults.
  const output = state?.output
  if (output?.listResults && output.listResults.length > 0) {
    return (keepEmpty ? (output.alignedListResults ?? output.listResults) : output.listResults).filter(isValue)
  }
  if (!savedDataAllowed(state)) return undefined
  // Extract Field / JSON Process: their own saved list, never a history.
  return ownsItsList(source.type) ? savedListFor(source, state) : extractAllGeneratedResults(source.data as Record<string, unknown>)
}

/**
 * The list a node the run does not execute hands on from this pip, by row, for
 * a price asked before the run: read off the state the orchestrator seeds that
 * node with (`state`: the one an earlier run left it, in a run that goes on from
 * there), as the resolver reads it for `read`. The list half of
 * `heldNodeOutput` (output-extractor.ts). Undefined where the one value is what
 * counts: a node that holds no list, or, in a List's column, no more than one
 * item, which the column splits.
 */
export function heldNodeList(
  node: SimpleNode,
  sourceHandle: string | null | undefined,
  read: ListRead,
  state: NodeExecutionState = seededFromSavedData(heldOutputOf(node)),
): readonly string[] | undefined {
  // A list step takes in what the node's state lists, never what it saved in runs before that one (collectItemsForEdge, inline-executor.ts).
  if (read === "gathered") return gatheredListFor(node, sourceHandle, { ...state, fromSavedData: undefined })
  const items = resolveLlmChatItems(node, sourceHandle, { [node.id]: state })
  if (items) return items
  if (read === "column") {
    const list = columnListFor(node, sourceHandle, state, true)
    return list && list.length > 1 ? list : undefined
  }
  if (read === "runs" && node.type === "generate-script" && sourceHandle === "images") return scenePromptsFor(state)
  if (read === "runs" && node.type === "split-text") return state.output?.splitResults
  // The JSON of a render left out of the run is listed by every result the node holds (getListFanOutForNode, input-resolver.ts).
  if (read === "runs" && rendersLatestBatch(node.type) && sourceHandle === "json" && savedDataAllowed(state)) {
    return extractAllGeneratedResults(node.data) ?? jsonArrayItems(node.data.generatedJson)
  }
  const { rows } = wireListsFor(node, sourceHandle, state)
  // Runs that left JSON alone (a web scrape's) have no value in their rows: the list is then the JSON they hold. A plan's blank rows are the clips dropped from it.
  const isJson = read === "runs" && node.type !== "edit-plan" && !savedDataAllowed(state) && rows?.every((row) => row === "")
  return isJson ? (jsonArrayItems(state.output?.json) ?? rows) : rows
}

/** What a node's own state lists on this pip, for a node that takes in all of it: the items of Generate Text only where nothing else is listed, and no JSON on a wire that asks for the text. */
function gatheredListFor(node: SimpleNode, sourceHandle: string | null | undefined, state: NodeExecutionState): string[] | undefined {
  const { output } = state
  if (output?.listResults?.length) return listedItemsFor(node, sourceHandle, state)
  if (node.type === "split-media" || sourceHandle === "text") return undefined
  return resolveLlmChatItems(node, sourceHandle, { [node.id]: state }) ?? listedItemsFor(node, sourceHandle, state)
}

/** A script's scenes as its `images` pip hands them on: each scene's picture prompt. */
export function scenePromptsFor(state: NodeExecutionState | undefined): string[] {
  const scenes: unknown = (state?.output?.script as Record<string, unknown> | undefined)?.scenes
  if (!Array.isArray(scenes)) return []
  return scenes.map((scene: { imagePrompt?: unknown } | null) => (typeof scene?.imagePrompt === "string" ? scene.imagePrompt : ""))
}

/** The pictures made for the scenes a wire hands on, the one each of them shows: the `images` pip hands them on together, beside the prompts. */
export function scenePicturesFor(state: NodeExecutionState | undefined, wire: { readonly data?: unknown }): string[] {
  const scenes: unknown = (state?.output?.script as Record<string, unknown> | undefined)?.scenes
  return Array.isArray(scenes) ? scenePicturesOnWire(scenes, wire) : []
}

/**
 * Selector emits two channels (pickedResults + restResults) keyed by the wire's
 * sourceHandle. The "rest" handle returns the unselected remainder; any other
 * handle (typically "picked", or omitted) returns the picked items. Mirrors the
 * frontend — without this, selector outputs are invisible to the generic
 * listResults path (selector never populates state.output.listResults). Saved
 * data stands in only for a node this run did not run or gate (saved-data.ts):
 * a node that ran contributes what THIS run produced.
 */
export function selectorChannelFor(node: SimpleNode, sourceHandle: string | null | undefined, state: NodeExecutionState | undefined): string[] | undefined {
  const savedOk = savedDataAllowed(state)
  return sourceHandle === "rest"
    ? (state?.output?.restResults ?? (savedOk ? savedStringList(node.data.restResults) : undefined))
    : (state?.output?.pickedResults ?? (savedOk ? savedStringList(node.data.pickedResults) : undefined))
}

/**
 * Resolve the Generate Text (llm-chat) `items` handle into its fan-out list —
 * the LLM result split on `===NEXT===` via the shared `splitGeneratedItems`
 * helper (identical to the backend output-extractor + frontend resolver, so
 * single-node and DAG runs produce the SAME items — design REQ B parity).
 *
 * Prefers the completed-state `output.items` (already split at extraction time)
 * and falls back to splitting the source node's `data.generatedText`. Returns
 * `undefined` for any handle other than `items` (the default/`text` handle is a
 * scalar source — no fan-out) so callers only fan out on the explicit handle.
 *
 * The list is ALREADY structured: each block may legitimately contain commas /
 * newlines, so loop/list consumers must NOT re-chop it by their own column
 * delimiter (callers route through this instead of `splitByLoopDelimiter`).
 */
export function resolveLlmChatItems(
  node: SimpleNode,
  sourceHandle: string | null | undefined,
  nodeStates: Record<string, NodeExecutionState>,
): string[] | undefined {
  if (node.type !== "llm-chat" || sourceHandle !== "items") return undefined
  const state = nodeStates[node.id]
  const stateItems = state?.output?.items
  if (stateItems && stateItems.length > 0) return stateItems
  // The saved text stands in only for a node this run did not run or gate.
  if (!savedDataAllowed(state)) return undefined
  const items = splitGeneratedItems(
    (node.data as Record<string, unknown>).generatedText as string | undefined,
  )
  return items.length > 0 ? items : undefined
}

/**
 * A use-case node's `json` pip as a list: its plan as the person's review leaves
 * it — this run's output, else (when its saved data may stand in) its saved,
 * reviewed output — one item per kept element. Undefined for any other node or
 * pip, and for a plan that is not a list. What filter-list's collector reads
 * off it too; the editor's extractNodeOutputAsList mirrors it.
 */
export function usecasePlanListFor(node: SimpleNode, state: NodeExecutionState | undefined, sourceHandle: string | null | undefined): string[] | undefined {
  if (!isUseCaseNodeType(node.type) || sourceHandle !== "json") return undefined
  const output = state?.output ?? (savedDataAllowed(state) ? usecaseSavedNodeOutput(node.data as Record<string, unknown>, node.type) : undefined)
  return jsonArrayItems(output?.json)
}

/**
 * Whether a wire from `sourceHandle` reads the media take of a node unit whose
 * takes carry side outputs (unit-compose.ts unitTakePipOf): such a pip lists
 * only this run's takes (a run once per upstream item), never the node's saved
 * take history — each take carries its own side outputs. Mirrors the editor's
 * extractNodeOutputAsList.
 */
export function isUnitTakePip(type: string, sourceHandle: string | null | undefined): boolean {
  const unit = unitDescriptorOf(type)
  return unit !== undefined && unitTakePipOf(unit, sourceHandle)
}

// ---------------------------------------------------------------------------
// The list one output holds
// ---------------------------------------------------------------------------

/** The graph a list is read in. One per reading of a node: what has been read of it is not read again. */
export interface WireGraph {
  readonly nodes: SimpleNode[]
  readonly edges: SimpleEdge[]
  readonly nodeStates: Record<string, NodeExecutionState>
  readonly triggerData?: Record<string, unknown>
  readonly nodeById: ReadonlyMap<string, SimpleNode>
  readonly wiresInto: (id: string) => readonly SimpleEdge[]
  readonly seen: Map<string, OutputList | undefined>
}

export function wireGraph(nodes: SimpleNode[], edges: SimpleEdge[], nodeStates: Record<string, NodeExecutionState>, triggerData?: Record<string, unknown>): WireGraph {
  let into: Map<string, SimpleEdge[]> | undefined
  const wiresInto = (id: string): readonly SimpleEdge[] => {
    if (!into) {
      into = new Map()
      for (const edge of edges) {
        const group = into.get(edge.target)
        if (group) group.push(edge)
        else into.set(edge.target, [edge])
      }
    }
    return into.get(id) ?? []
  }
  return { nodes, edges, nodeStates, triggerData, nodeById: new Map(nodes.map((n) => [n.id, n] as const)), wiresInto, seen: new Map() }
}

const listed = (rows: readonly string[] | undefined, selected: OutputList["selected"], alone: OutputList["alone"], itemCounts: OutputList["itemCounts"] = "values"): OutputList | undefined =>
  rows && rows.length > 0 ? { rows, selected, alone, itemCounts } : undefined
const severalShown = (rows: readonly string[] | undefined): OutputList | undefined => (rows && rows.length > 1 ? listed(rows, "shown", "shown") : undefined)
const ofAList = (rows: readonly string[]): OutputList => ({ rows, selected: "last", alone: "first", itemCounts: "values" })

/** Steps whose output is a list of items they made, each a value of its own. */
const MAKES_ITEMS: ReadonlySet<string> = new Set(["filter-list", "sort-list", "merge-lists", "deduplicate", "content-ideas"])
/** The list steps. They take the typed cells of a List ahead of its older `in` wire. */
const LIST_STEPS: ReadonlySet<string> = new Set(["filter-list", "sort-list", "merge-lists", "deduplicate", "selector"])
/** Steps that join what they gather, and take a script's words scene by scene. */
const JOINS_WHAT_IT_GATHERS: ReadonlySet<string> = new Set(["combine-text", "split-text", "extract-field"])
/** The part of a post or an ad that a pip hands on. */
const PART_OF_A_POST: ReadonlyMap<string, "imageUrl" | "videoUrl" | "text"> = new Map([["image", "imageUrl"], ["video", "videoUrl"], ["text", "text"]])
const FEATURED_PARTS_OF: ReadonlyMap<string, typeof featuredMetaAdOutputs> = new Map([["meta-ads-scrape", featuredMetaAdOutputs], ["instagram-scrape", featuredInstagramOutputs]])
/** Whole sets of pictures, which a wire hands on together in every mode. */
const isOneSet = (type: string, pip: string | null | undefined): boolean =>
  (type === "reference-sheet" && pip === "panels") || (type === "pro-3d-render" && pip === "stills")

/**
 * The list `pip` of `source` holds in this run; undefined for an output that holds
 * one value, which the reader then takes as it is shown (`shownOutput`). Every reader
 * of a wire asks here: the count of a node's runs, a run's own row, a List's column
 * and a step that gathers its list. What a wire hands on of it is `readWire`, one
 * rule with the editor. `gatheredBy` is the type of a step that takes a whole list in
 * one run: posts and ads hand it their records, on every pip, and a script hands a
 * list step what it shows.
 */
export function outputListOf(source: SimpleNode, pip: string | null | undefined, graph: WireGraph, gatheredBy?: string): OutputList | undefined {
  const key = JSON.stringify([source.id, pip ?? null, gatheredBy ?? null])
  if (graph.seen.has(key)) return graph.seen.get(key)
  // While it is read, a List that leads back to itself holds nothing.
  graph.seen.set(key, source.type === "list" ? ofAList([]) : undefined)
  const list = readOutputList(source, pip, graph, gatheredBy)
  graph.seen.set(key, list)
  return list
}

function readOutputList(source: SimpleNode, pip: string | null | undefined, graph: WireGraph, gatheredBy: string | undefined): OutputList | undefined {
  const { type } = source
  const state = graph.nodeStates[source.id]
  if (type === "list") return ofAList(columnOf(source, pip, graph, LIST_STEPS.has(gatheredBy ?? "")))
  if (type === "group" || type === "collect") {
    const lane = parseGroupHandle(pip)
    return lane ? listed(aggregateBuckets(source, aggregateContext(graph))[lane], "shown", "first") : undefined
  }
  if (isOneSet(type, pip)) return undefined
  if (type === "generate-script" && pip === "images") {
    if (gatheredBy && !JOINS_WHAT_IT_GATHERS.has(gatheredBy)) return undefined
    return scriptSceneList(scenesOf(state), wordsOfScene)
  }
  if (type === "llm-chat" && pip === "items") return listed(resolveLlmChatItems(source, pip, graph.nodeStates), "last", "shown")
  if (type === "edit-plan") return listed(listFor(source, state), "shown", "first", "rows")
  if (type === "split-media") return listed(splitMediaPartsFor(source, state, pip), "shown", "shown")
  if (type === "selector") return listed(selectorChannelFor(source, pip, state), "shown", "first")
  if (type === "split-text") return listed(state?.output?.alignedListResults ?? state?.output?.splitResults ?? listFor(source, state), "shown", "first")
  if (MAKES_ITEMS.has(type) || ownsItsList(type)) return listed(state?.output?.alignedListResults ?? listFor(source, state), "shown", "first")

  const featured = FEATURED_PARTS_OF.get(type)
  const part = PART_OF_A_POST.get(pip ?? "")
  if (featured && part && !gatheredBy) {
    const posts = (state?.output ?? savedOutputFor(source, state))?.json
    return Array.isArray(posts) && posts.length > 1 ? listed(posts.map((post) => featured([post], 0)[part] ?? ""), "shown", "shown") : undefined
  }
  const files = unitListPipItemsFor(source, state, pip)
  if (files) return listed(files.items, "shown", "first")
  const look = unitLookPipJsonFor(source, state, pip)
  if (look) return listed(jsonArrayItems(look.value), "shown", "shown")
  // The structured half of a step that also writes a text is one object, not a list of its takes.
  const json = (state?.output ?? savedOutputFor(source, state))?.json
  if (!gatheredBy && pip === "json" && json !== undefined && json !== null && !Array.isArray(json) && !isUseCaseNodeType(type)) return undefined
  // Records, batches and takes: one is what the source shows. A step that gathers them takes that one as a record too.
  const rows = byRow(source, state, wireListsFor(source, pip, state).rows)
  // So does a wire from a step that this run neither ran nor seeded, which shows nothing: its one saved result is its list.
  return gatheredBy || (!state && !isSourceNode(type)) ? listed(rows, "shown", "shown") : severalShown(rows)
}

/** What a node shows, by the rows of its last batch while that is all it shows: a run that failed keeps its place. */
function byRow({ data }: SimpleNode, state: NodeExecutionState | undefined, rows: readonly string[] | undefined): readonly string[] | undefined {
  if (!rows || !savedDataAllowed(state) || state?.output?.alignedListResults) return rows
  const batch = savedStringList(data.__alignedListResults) ?? savedStringList(data.__listResults)
  const made = batch?.filter((value) => value.trim().length > 0)
  return batch && made?.length === rows.length && made.every((value) => rows.includes(value)) ? batch : rows
}

/** The scenes of the script a node made. */
function scenesOf(state: NodeExecutionState | undefined): ReadonlyArray<{ readonly imagePrompt?: unknown } | null> {
  const scenes: unknown = (state?.output?.script as Record<string, unknown> | undefined)?.scenes
  return Array.isArray(scenes) ? scenes : []
}
const wordsOfScene = (scene: { readonly imagePrompt?: unknown } | null): string => (typeof scene?.imagePrompt === "string" ? scene.imagePrompt : "")
/** One scene of it, by its place. */
export const sceneAt = (state: NodeExecutionState | undefined, place: number): Readonly<Record<string, unknown>> | undefined =>
  (scenesOf(state)[place] ?? undefined) as Readonly<Record<string, unknown>> | undefined

/** A Collect reads each of its wires by that wire's own pip and mode; a Group gives what its members show. */
function aggregateContext(graph: Pick<WireGraph, "nodes" | "edges" | "nodeStates"> & Partial<WireGraph>): ExtractContext {
  const { nodes, edges, nodeStates } = graph
  const full = graph.seen ? (graph as WireGraph) : wireGraph(nodes, edges, nodeStates, graph.triggerData)
  return {
    nodes, edges, nodeStates,
    valuesOn: (edge, source) => {
      const reading = readWire(outputListOf(source, edge.sourceHandle, full), (edge.data ?? undefined) as WirePick | undefined, listWireDefault(source.type, edge.sourceHandle), undefined)
      if (reading.kind === "values") return reading.values
      if (reading.kind === "none") return []
      const output = memberOutput(source, nodeStates)
      const shown = output && getPrimaryOutput(output, source.type, edge.sourceHandle)
      return shown ? [shown] : []
    },
  }
}

/**
 * Resolve a node's primary output from execution state or source node data.
 *
 * `context` (allNodes + edges) is required when the source is a group or
 * collect node — they compute their output dynamically from children /
 * upstream edges, not from static `data`. When omitted, group/collect emit
 * nothing. Their members are read through `nodeStates` — the same states
 * this call reads — never through a context's own.
 */
export function getNodeOutput(
  node: SimpleNode,
  sourceHandle: string | null | undefined,
  nodeStates: Record<string, NodeExecutionState>,
  triggerData?: Record<string, unknown>,
  context?: Pick<ExtractContext, "nodes" | "edges">,
): string | undefined {
  const state = nodeStates[node.id]
  if (state?.output) {
    return getPrimaryOutput(state.output, node.type, sourceHandle)
  }
  if (isSourceNode(node.type) || node.type === "group" || node.type === "collect") {
    const srcOutput = extractSourceNodeOutput(node, triggerData, sourceHandle, context && aggregateContext({ ...context, nodeStates, triggerData }))
    if (srcOutput) return getPrimaryOutput(srcOutput, node.type, sourceHandle)
  }
  return undefined
}

/** The one value an output shows: what a wire that names no value of a list hands on. */
export function shownOutput(source: SimpleNode, pip: string | null | undefined, graph: WireGraph): string | undefined {
  if (source.type === "split-media") {
    const parts = splitMediaPartsFor(source, graph.nodeStates[source.id], pip)
    if (parts) return splitMediaPartAt(parts, source.data.outputChunkIndex)
  }
  return getNodeOutput(source, pip, graph.nodeStates, graph.triggerData, graph)
}

type Column = { readonly handleId: string; readonly splitDelimiter?: string }

/** The rows of a List's column that a wire fills it with; undefined when the wire brings nothing. */
function columnFilledBy(edge: SimpleEdge, columns: readonly Column[], graph: WireGraph): readonly string[] | undefined {
  const source = graph.nodeById.get(edge.source)
  if (!source) return undefined
  const pick = (edge.data ?? undefined) as WirePick | undefined
  const reading = columnRows(outputListOf(source, edge.sourceHandle, graph), pick)
  if (reading.kind === "none") return undefined
  if (reading.kind === "values") return reading.values.map((value) => value.trim())
  const shown = shownOutput(source, edge.sourceHandle, graph)
  if (!shown) return undefined
  // One text: its parts are the rows, and a range on the wire counts those.
  const parts = namesOneValue(pick) ? [shown] : selectListItems(splitByLoopDelimiter(shown, columns), pick)
  return parts.length > 0 ? parts.map((value) => value.trim()) : undefined
}

/**
 * The column of a List that a wire leaves, by row: what the wire into the column
 * brings, else the older `in` wire, else its typed cells, an empty one kept in its
 * place as "" so that two columns of one table pair by row. A wire that names no
 * column reads the first. `cellsBeforeIn`: typed cells come ahead of the `in` wire.
 */
function columnOf(list: SimpleNode, pip: string | null | undefined, graph: WireGraph, cellsBeforeIn = false): readonly string[] {
  const columns = list.data.columns as readonly Column[] | undefined
  if (!columns) {
    // A List from before columns holds one column, or a line per item.
    const rows = savedListRows(list.data.rows)
    if (rows.length > 0) return liveRowColumn(rows, 0)
    const { items } = list.data
    const lines = typeof items === "string" ? items.split("\n").map((line) => line.trim()).filter((line) => line.length > 0) : []
    return lines.length > 0 ? lines : listFor(list, graph.nodeStates[list.id]) ?? []
  }
  const place = Math.max(0, columns.findIndex(({ handleId }) => handleId === pip))
  const column = columns[place]
  if (!column) return []
  const typed = liveRowColumn(savedListRows(list.data.rows), place)
  const cells = typed.some((value) => value.length > 0) ? typed : undefined
  for (const input of [`${column.handleId}_in`, "in"]) {
    if (input === "in" && cellsBeforeIn && cells) return cells
    const edge = graph.wiresInto(list.id).find(({ targetHandle }) => targetHandle === input)
    const filled = edge && columnFilledBy(edge, columns, graph)
    if (filled) return filled
  }
  return cells ?? []
}
