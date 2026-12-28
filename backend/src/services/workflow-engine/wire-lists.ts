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
import { extractAllGeneratedResults, splitGeneratedItems } from "@nodaro/shared/workflow"
import { listResultsServeHandle, ownsItsList, rendersLatestBatch } from "@nodaro/shared/nodes"
import { isUseCaseNodeType, savedStringList, scenePicturesOnWire, type ListRead } from "@nodaro/render-rules"
import { heldOutputOf, unitListPipItemsFor, unitLookPipJsonFor, unitTakeBatchFor } from "./output-extractor.js"
import { jsonArrayItems, listFor, savedDataAllowed, savedListFor, seededFromSavedData, splitMediaPartsFor } from "./saved-data.js"
import type { NodeExecutionState, SimpleNode } from "./types.js"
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
