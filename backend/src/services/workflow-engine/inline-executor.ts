/**
 * Inline executors for nodes that don't need a BullMQ job.
 * These run synchronously in the orchestrator process.
 */

import { listWireDefault, type WireDefault, type WirePick } from "@nodaro/render-rules"
import { ASPECT_RATIO_DIMENSIONS } from "@nodaro/shared/models"
import { resolveSeparator, evaluateJsonPath, stringifyPathResults, alignedFieldList, evaluateJsonExpression, buildExpressionFromVisual, jsonResultToList, type JsonFilter, tryParseJson, evaluateCondition, evaluateConditionGroup, resolveConditionValue, type FilterListCondition, type RouterConditionGroup, sortListItems, type SortType, type SortDirection, runSelector, resolveSelectorRefs, type SelectorConfig, spreadJsonArrayIfSingleton, zipMergeLists, resolveSourceThroughConnectedList, buildConditionVariables, isDefaultSelectorConfig, VARIABLES_HANDLE_ID } from "@nodaro/shared/workflow"
import { LEGACY_SOURCE_HANDLE_ALIASES } from "@nodaro/shared/nodes"

// Re-export for tests and downstream consumers.
export type { FilterListCondition }
import type { SimpleNode, SimpleEdge, ResolvedInputs, NodeOutput, NodeExecutionState, OrchestratorContext } from "./types.js"
import { isUnitLookPip, structuredJsonOf, unitListOf, unitLookPipJsonFor } from "./output-extractor.js"
import { behindTeleports, gatheredOnWire, pickOf, readsItsWire, valueOnWire, wireReader } from "./wire-in-run.js"
import { getNodeOutput, shownOutput, wireGraph, type WireGraph } from "./wire-lists.js"
import { savedDataAllowed } from "./saved-data.js"
import { IMAGE_SOURCE_TYPES, VIDEO_SOURCE_TYPES, AUDIO_SOURCE_TYPES } from "./execution-graph.js"
import { supabase } from "../../lib/supabase.js"
import { insertInternalJob } from "../../lib/insert-job.js"
import { JobBlockedError } from "../../lib/job-policy.js"
import { safeFetch } from "../../lib/safe-fetch.js"
import { HttpCredentialError, resolveHttpAuthHeaders, type ResolvedHttpAuth } from "../../lib/http-credentials.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { completedJobColumns } from "../../lib/job-status.js"

/**
 * A wire on a source's TEXT pip asks for the text the node makes of its
 * structured result — a feed's digest, a collection's headlines — never one
 * JSON row per item. Those nodes carry `json` beside a per-item `listResults`
 * (the fan-out view), and expanding the list here handed Combine Text raw JSON
 * posts off a `text` wire (the Telegram news flow, 2026-10-06). A fan-out's
 * per-iteration values are not that view, so they still expand. The legacy spelling of the
 * pip (`out` on the feed) is read through the same alias table as the canvas.
 */
function wantsTextOfStructuredOutput(output: NodeOutput, sourceType: string, sourceHandle: string | null | undefined): boolean {
  if (!sourceHandle || !Array.isArray(output.json)) return false
  const handle = LEGACY_SOURCE_HANDLE_ALIASES[sourceType]?.[sourceHandle] ?? sourceHandle
  if (handle !== "text") return false
  // Only the node's OWN per-item view of its rows. A fan-out spreads iteration
  // 0's output (its json included) beside one value PER ITERATION — those must
  // still expand, so the list has to be exactly the rows, stringified.
  const rows = output.json
  const list = output.listResults
  return list !== undefined && list.length === rows.length && list.every((item, i) => item === JSON.stringify(rows[i]))
}

/** Whether a wire names a part of what its source holds: an item of it, or a range. */
const namesAPart = (pick: WirePick | undefined): boolean =>
  pick?.outputMode === "item" || pick?.outputMode?.startsWith("item:") === true || !isDefaultSelectorConfig(pick)

/** The texts one wire hands a step that joins or splits what it gathers: every one of a list, or what the wire names. */
function textsOnWire(edge: SimpleEdge, graph: WireGraph, targetType: string, unset: WireDefault): readonly string[] {
  const gathered = gatheredOnWire(edge, graph, targetType, unset)
  if (!gathered) return []
  const { source, sourceHandle, taken } = gathered
  const output = graph.nodeStates[source.id]?.output
  const isDigest = output !== undefined && wantsTextOfStructuredOutput(output, source.type, sourceHandle) && !namesAPart(pickOf(edge))
  if (taken.kind === "values" && !isDigest) return taken.values
  const shown = taken.kind === "none" ? undefined : shownOutput(source, sourceHandle, graph)
  return shown ? [shown] : []
}

/**
 * Execute combine-text node: joins upstream text outputs with a separator, in one
 * run: every row of a List's wired column, every member of a Group, or what the
 * wire names of them.
 */
export function executeCombineText(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const separator = resolveSeparator(
    node.data.separator as string | undefined,
    node.data.customSeparator as string | undefined,
    { combineSpacing: true },
  )

  const graph = wireGraph(allNodes, edges, nodeStates)
  const texts = graph.wiresInto(node.id).flatMap((edge) => textsOnWire(edge, graph, "combine-text", "each"))
  // Trim each text part before combining (matches frontend logic)
  const trimmedTexts = texts.map((t) => t.trim()).filter((t) => t.length > 0)
  const combined = trimmedTexts.join(separator)
  return { text: combined, combinedText: combined }
}

/**
 * Execute split-text node: splits text by delimiter, in one run. Several texts of
 * one wire (the rows of a List, a Bundle) are split each on its own, their parts in
 * order; a wire that hands on one text is joined to the text before it.
 * Default delimiter is "newline"; trimWhitespace and removeEmpty flags are respected.
 */
export function executeSplitText(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const graph = wireGraph(allNodes, edges, nodeStates)
  const texts: string[] = []
  let isOpen = false
  for (const edge of graph.wiresInto(node.id)) {
    const origin = behindTeleports(edge, graph)
    const taken = origin ? textsOnWire(edge, graph, "split-text", listWireDefault(origin.source.type, origin.sourceHandle)) : []
    if (taken.length === 0) continue
    if (taken.length === 1 && isOpen) texts.push(texts.pop()! + taken[0]!)
    else texts.push(...taken)
    isOpen = taken.length === 1
  }
  if (texts.length === 0) texts.push(resolvedInputs.prompt || (node.data.text as string) || "")
  const delimiter = resolveSeparator(
    (node.data.separator as string | undefined) ?? (node.data.delimiter as string | undefined),
    node.data.customSeparator as string | undefined,
  )
  const trimWhitespace = (node.data.trimWhitespace as boolean) !== false
  const removeEmpty = (node.data.removeEmpty as boolean) !== false

  let splitResults = texts.flatMap((text) => (delimiter ? text.split(delimiter) : [text]))

  if (trimWhitespace) {
    splitResults = splitResults.map((s) => s.trim())
  }
  if (removeEmpty) {
    splitResults = splitResults.filter((s) => s.length > 0)
  }

  return {
    text: splitResults[0] || "",
    splitResults,
    listResults: splitResults,
  }
}

/**
 * Execute extract-field node: parse JSON from upstream, apply dot-path,
 * emit newline-joined list of values. In List mode over an array it also emits
 * the row-aligned twin of the list — see the `alignedListResults` note below.
 *
 * Input source precedence:
 *   1. `output.json` — already-structured input (web-scrape). Arrays auto-iterate.
 *   2. `output.listResults` — list-producing upstream (filter-list, deduplicate,
 *      merge-lists, split-text). Every item is parsed individually so the path
 *      evaluates across the WHOLE list, not just `listResults[0]`. Without this
 *      branch Extract Field would silently read only the first item and produce
 *      inconsistent counts whenever upstream order shifted. An Item or a range on
 *      the wire picks among the items, and among the records of (1); a step that
 *      ran once per item is read as the one list its runs made.
 *   3. `output.text` (or saved fallback) — scalar text parsed as JSON.
 *
 * Values:
 *   - null/undefined → skipped
 *   - string → as-is
 *   - number/boolean → String(value)
 *   - object/array at leaf → JSON.stringify
 */
export function executeExtractField(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const path = ((node.data.field as string) ?? "").trim()

  const rawIncoming = edges.find((e) => e.target === node.id)
  if (!rawIncoming) {
    return { extractedText: "", text: "", listResults: [] }
  }
  const incoming = resolveSourceThroughConnectedList(rawIncoming, allNodes, edges)
  const src = allNodes.find((n) => n.id === incoming.source)
  if (!src) {
    return { extractedText: "", text: "", listResults: [] }
  }
  const state = nodeStates[src.id]

  let value: unknown
  // The JSON of the pip the wire leaves from (a node unit's look pip: its own output).
  const json = structuredJsonOf(state?.output, src.type, incoming.sourceHandle)
  // Of a step that ran several times that is the first run's: its batch is read instead.
  const isBatch = Array.isArray(json) && state?.output?.listResultStamps !== undefined && (state.output.listResults?.length ?? 0) > 1
  const gathered = gatheredOnWire(rawIncoming, wireGraph(allNodes, edges, nodeStates), "extract-field")
  const items = gathered?.taken.kind === "values" ? gathered.taken.values : undefined
  if (json !== undefined && !isBatch && !(items && namesAPart(pickOf(rawIncoming)))) {
    value = json
  } else if (isUnitLookPip(src.type, incoming.sourceHandle)) {
    // A node unit's look pip is read as a plain wire reads it — the active
    // take's own JSON — and nothing else: a take that holds none extracts
    // nothing, never the batch's takes on `listResults` (the editor stops there too).
    return { extractedText: "", text: "", listResults: [] }
  } else if (items) {
    // Treat the list as a structured array input. Parse each item so object
    // paths like "url" or "authorMeta.name" resolve per-element; non-JSON
    // strings pass through as-is (whole-item mode with empty path still works).
    const spread = spreadJsonArrayIfSingleton([...items]).map((item) => tryParseJson(item))
    value = isBatch ? spread.flat() : spread
  } else {
    const text = state?.output?.text ?? (savedDataAllowed(state) ? extractSavedTextFallback(src) : undefined)
    if (typeof text !== "string" || text.length === 0) {
      return { extractedText: "", text: "", listResults: [] }
    }
    try {
      value = JSON.parse(text)
    } catch {
      throw new Error("Input is not valid JSON")
    }
  }

  const raw = evaluateJsonPath(value, path)
  const strings = stringifyPathResults(raw)
  const joined = strings.join("\n")
  const outputType = (node.data.outputType as string | undefined) ?? "text"
  return {
    extractedText: joined,
    text: joined,
    listResults: outputType === "list" ? strings : undefined,
    // The same list with ONE ENTRY PER ARRAY ELEMENT ("" where the element has no
    // value), so two Extract Field lists cut from the same array stay row-aligned
    // in a fan-out. A separate channel on purpose: `listResults` is the public
    // list every item:N / range / Bundle / list node indexes, and must not grow
    // holes (see @nodaro/shared fan-out-rows).
    alignedListResults: outputType === "list" ? alignedFieldList(value, path) : undefined,
    json: outputType === "json" ? raw : undefined,
  }
}

export function executeJsonProcess(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  /** The row of the list that makes this run: it processes that item alone. */
  row?: number,
): NodeOutput {
  const data = node.data as Record<string, unknown>
  const mode = (data.mode as string) ?? "visual"

  const expression = mode === "advanced"
    ? ((data.expression as string) ?? ".")
    : buildExpressionFromVisual({
        inputPath: (data.inputPath as string) ?? "",
        filters: (data.filters as JsonFilter[]) ?? [],
        projections: (data.projections as string[]) ?? [],
      })

  const rawIncoming = edges.find((e) => e.target === node.id)
  if (!rawIncoming) return { text: "", processedResult: null, listResults: [] }
  const incoming = resolveSourceThroughConnectedList(rawIncoming, allNodes, edges)

  const src = allNodes.find((n) => n.id === incoming.source)
  if (!src) return { text: "", processedResult: null, listResults: [] }

  const state = nodeStates[src.id]
  let input: unknown

  // The JSON of the pip the wire leaves from (a node unit's look pip: its own output).
  const ownWire = row !== undefined || readsItsWire(rawIncoming, allNodes.find((n) => n.id === rawIncoming.source))
  const json = !ownWire || pickOf(rawIncoming) === undefined && row === undefined ? structuredJsonOf(state?.output, src.type, incoming.sourceHandle) : undefined
  if (json !== undefined) {
    input = json
  } else {
    const text = !ownWire
      ? state?.output?.text ?? (savedDataAllowed(state) ? extractSavedTextFallback(src) : undefined)
      : wireReader(allNodes, edges, nodeStates, row)(rawIncoming)
    if (typeof text !== "string" || text.length === 0) {
      return { text: "", processedResult: null, listResults: [] }
    }
    try {
      input = JSON.parse(text)
    } catch {
      input = text
    }
  }

  const result = evaluateJsonExpression(input, expression)
  if (!result.ok) throw new Error(result.error)

  const processedResult = result.value
  const listResults = jsonResultToList(processedResult)

  return { text: listResults[0] ?? "", processedResult, listResults }
}

/** Cheap fallback for source nodes that stash text on data. */
function extractSavedTextFallback(src: SimpleNode): string | undefined {
  const data = src.data as Record<string, unknown>
  const candidates = [data.text, data.generatedText, data.combinedText]
  for (const c of candidates) {
    if (typeof c === "string" && c.length > 0) return c
  }
  return undefined
}

// ---------------------------------------------------------------------------
// List-processing inline nodes: filter-list, deduplicate, merge-lists
// ---------------------------------------------------------------------------

/**
 * The items one wire hands a list step: every one, whatever is set on the wire
 * (`gatherWire`) — the rows of the List's column it leaves, the members of a Group,
 * a selector's channel, a node unit's list or look pip (that pip's own, never the
 * take batch), what a step that ran per item made. A source without a list hands on
 * its structured JSON — an array spread, so that each element is an item of its own
 * (web-scrape: `{ json: [{post}, {post}, …] }`), anything else as one — and else its
 * primary output.
 */
function itemsOnWire(edge: SimpleEdge, targetType: string, graph: WireGraph): readonly string[] {
  if (edge.targetHandle === VARIABLES_HANDLE_ID) return []
  const gathered = gatheredOnWire(edge, graph, targetType)
  if (!gathered) return []
  const { source, sourceHandle, taken } = gathered
  if (taken.kind === "values") return taken.values
  if (taken.kind === "none" || source.type === "selector") return []
  const state = graph.nodeStates[source.id]
  // A node unit's list or look pip hands on its own list, none when it holds none.
  const { output } = state ?? {}
  if (output && unitListOf(output, source.type, sourceHandle)) return []
  const unitJson = unitLookPipJsonFor(source, state, sourceHandle)
  if (unitJson) return jsonListItems(unitJson.value)
  // Handle-aware: a DUAL text+json producer (transcribe) must NOT surface its
  // structured `json` on the TEXT handle — that wire carries the plain text,
  // matching the frontend collector (extractNodeOutputAsList). Explicit
  // `json: null` means "no items", never the literal "null".
  const json = structuredJsonOf(output, source.type, sourceHandle)
  if (json !== undefined && sourceHandle !== "text") return jsonListItems(json)
  const shown = shownOutput(source, sourceHandle, graph)
  return shown ? [shown] : []
}

/**
 * A structured JSON value as list items: an array's elements (a string as it
 * is, anything else serialised; null and undefined skipped), an object one
 * serialised item, any other value its text, nothing for null or undefined.
 * The editor's twin is `jsonListItems` (frontend/src/lib/unit-compose.ts).
 */
function jsonListItems(json: unknown): string[] {
  if (json === undefined || json === null) return []
  if (Array.isArray(json)) {
    return json
      .filter((element) => element !== undefined && element !== null)
      .map((element) => (typeof element === "string" ? element : JSON.stringify(element)))
  }
  return [typeof json === "object" ? JSON.stringify(json) : String(json)]
}

/** What each wire into a list step hands it, wire by wire: Merge Lists zips them. */
function listsIntoStep(node: SimpleNode, edges: SimpleEdge[], allNodes: SimpleNode[], nodeStates: Record<string, NodeExecutionState>): string[][] {
  const graph = wireGraph(allNodes, edges, nodeStates)
  return graph.wiresInto(node.id).map((edge) => [...itemsOnWire(edge, node.type, graph)])
}

function itemsIntoStep(node: SimpleNode, edges: SimpleEdge[], allNodes: SimpleNode[], nodeStates: Record<string, NodeExecutionState>): string[] {
  return spreadJsonArrayIfSingleton(listsIntoStep(node, edges, allNodes, nodeStates).flat())
}

function stringifyListKey(value: unknown): string {
  if (value === undefined || value === null) return ""
  if (typeof value === "string") return value
  return JSON.stringify(value)
}

/**
 * Execute filter-list node: filter an upstream list using AND/OR-joined
 * field/operator/value conditions. Operates on stringified or JSON items;
 * string items are parsed when a field path is supplied.
 */
export function executeFilterList(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData?: Record<string, unknown>,
): NodeOutput {
  const data = node.data as Record<string, unknown>
  const conditions = (data.conditions as FilterListCondition[] | undefined) ?? []
  const logic = ((data.conditionLogic as string) ?? "AND").toUpperCase() === "OR" ? "OR" : "AND"

  const items = itemsIntoStep(node, edges, allNodes, nodeStates)

  const effectiveConditions = conditions.filter((c) => c && c.operator)
  const variables = buildConditionVariables(node.id, edges, allNodes, (n) =>
    getNodeOutput(n, undefined, nodeStates),
  )
  // Condition values depend only on the node config + triggerData + variables
  // — all constant across list items. Hoist the substitution so we don't
  // re-run resolveNodeRefs / {{token}} passes N times per execution.
  const resolvedConditions = effectiveConditions.map((c) => ({
    ...c,
    value: resolveConditionValue(c.value ?? "", c.valueType, triggerData, variables),
  }))
  const opts = { caseSensitive: data.caseSensitive as boolean | undefined }
  const filtered = resolvedConditions.length === 0
    ? items
    : items.filter((item) => {
      const parsed = tryParseJson(item)
      const results = resolvedConditions.map((c) => evaluateCondition(parsed, item, c, undefined, opts))
      return logic === "OR" ? results.some(Boolean) : results.every(Boolean)
    })

  return { text: filtered[0] ?? "", listResults: filtered }
}

/**
 * Execute deduplicate node: remove duplicates from an upstream list,
 * keeping the first occurrence. Uniqueness is computed from the item
 * (via the optional dot-path field) stringified.
 */
export function executeDeduplicateList(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const path = ((node.data.field as string | undefined) ?? "").trim()
  const items = itemsIntoStep(node, edges, allNodes, nodeStates)

  const seen = new Set<string>()
  const deduped: string[] = []

  for (const item of items) {
    let key: string
    if (path === "") {
      key = item
    } else {
      const parsed = tryParseJson(item)
      const matches = evaluateJsonPath(parsed, path)
      key = stringifyListKey(matches.length > 0 ? matches[0] : undefined)
    }
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(item)
  }

  return { text: deduped[0] ?? "", listResults: deduped }
}

/**
 * Execute merge-lists node.
 *
 * Concat mode (default): append all upstream items in edge order. Optional
 * deduplicate flag removes duplicate items by stringified value.
 *
 * Zip mode: element-wise merge with modulo-wrap. For two lists of objects
 * the result has `max(len)` items where position i is the object-spread of
 * each source at index `i % srcLen`. A single-item upstream (e.g. one JSON
 * object) is thus injected into every element of a longer list. Deduplicate
 * still applies to the zipped output.
 */
export function executeMergeLists(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const mode = (node.data.mode as string | undefined) === "zip" ? "zip" : "concat"
  const shouldDedupe = node.data.deduplicate === true

  const items = mode === "zip"
    ? zipMergeLists(listsIntoStep(node, edges, allNodes, nodeStates).map(spreadJsonArrayIfSingleton))
    : itemsIntoStep(node, edges, allNodes, nodeStates)

  if (!shouldDedupe) {
    return { text: items[0] ?? "", listResults: items }
  }

  const seen = new Set<string>()
  const merged: string[] = []
  for (const item of items) {
    if (seen.has(item)) continue
    seen.add(item)
    merged.push(item)
  }
  return { text: merged[0] ?? "", listResults: merged }
}

/**
 * Execute sort-list node: sort items from the upstream list by an optional
 * dot-path field, with Auto/Text/Number/Date comparison and asc/desc
 * direction. Missing/invalid values always appear last regardless of
 * direction.
 */
export function executeSortList(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const data = node.data as Record<string, unknown>
  const items = itemsIntoStep(node, edges, allNodes, nodeStates)
  const sorted = sortListItems(items, {
    field: typeof data.field === "string" ? data.field : "",
    sortType: (data.sortType as SortType) ?? "auto",
    direction: (data.direction as SortDirection) ?? "asc",
  })
  return { text: sorted[0] ?? "", listResults: sorted }
}

/**
 * Execute selector node: pick item(s) from an upstream list using the
 * configured mode. Emits two output channels: pickedResults + restResults.
 * Mirrors frontend execute-node.ts — both call the shared runSelector /
 * resolveSelectorRefs so semantics are identical.
 */
export function executeSelector(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData?: Record<string, unknown>,
): NodeOutput {
  const data = node.data as Record<string, unknown>
  const config = (data.config ?? { mode: "item" }) as SelectorConfig
  const items = itemsIntoStep(node, edges, allNodes, nodeStates)
  const variables = buildConditionVariables(node.id, edges, allNodes, (n) =>
    getNodeOutput(n, undefined, nodeStates),
  )
  const resolvedConfig = resolveSelectorRefs(config, triggerData, variables)
  const { picked, rest } = runSelector(items, resolvedConfig)
  return {
    text: picked[0] ?? "",
    pickedResults: picked,
    restResults: rest,
  }
}

/**
 * Execute composite node: build composite plan from layer config + upstream video URLs.
 * The composite plan is sent to the render queue by the render-video node downstream.
 *
 * Matches frontend logic: layers are matched by inputHandle (targetHandle on edge),
 * not by array index. This ensures consistent layer ordering between frontend DAG
 * and backend orchestrator execution.
 */
export function executeComposite(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  /** The row of the list that makes this run. */
  row?: number,
): NodeOutput {
  const data = node.data
  const layout = (data.layout as string) ?? "custom"
  const fps = (data.fps as number) ?? 30

  const aspectRatio = data.aspectRatio as string | undefined
  const dims = aspectRatio ? ASPECT_RATIO_DIMENSIONS[aspectRatio] : undefined
  const width = dims?.width ?? (data.width as number) ?? 1920
  const height = dims?.height ?? (data.height as number) ?? 1080

  // Collect incoming video URLs keyed by targetHandle (matches frontend logic)
  const valueOf = wireReader(allNodes, edges, nodeStates, row)
  const incomingEdges = edges.filter((e) => e.target === node.id)
  const handleVideoMap = new Map<string, string>()

  for (const edge of incomingEdges) {
    const url = valueOf(edge)
    if (!url) continue
    // Skip "plan-ready" sentinel values (matches frontend logic)
    if (url === "plan-ready") continue
    const handle = edge.targetHandle ?? `video${handleVideoMap.size + 1}`
    handleVideoMap.set(handle, url)
  }

  // Build layer config map keyed by inputHandle (same as frontend)
  const layerConfigs = (data.layers as Array<Record<string, unknown>>) ?? []
  const existingLayerMap = new Map(
    layerConfigs.map((l, i) => [(l.inputHandle as string) || `__unkeyed_${i}`, l]),
  )

  const layers: Array<Record<string, unknown>> = []

  for (const [handle, videoUrl] of handleVideoMap) {
    const existing = existingLayerMap.get(handle)
    if (existing) {
      layers.push({
        id: existing.id ?? `layer-${handle}`,
        sourceVideo: videoUrl,
        position: existing.position ?? "fullscreen",
        x: (existing.x as number) ?? 0,
        y: (existing.y as number) ?? 0,
        width: (existing.width as number) ?? 100,
        height: (existing.height as number) ?? 100,
        startFrame: (existing.startFrame as number) ?? 0,
        durationInFrames: existing.durationInFrames,
        opacity: (existing.opacity as number) ?? 1,
        blendMode: existing.blendMode ?? "normal",
        zIndex: (existing.zIndex as number) ?? layers.length,
      })
    } else {
      layers.push({
        id: `layer-${handle}`,
        sourceVideo: videoUrl,
        position: "fullscreen",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        startFrame: 0,
        opacity: 1,
        blendMode: "normal",
        zIndex: layers.length,
      })
    }
  }

  // Sort layers by zIndex (matches frontend logic)
  layers.sort((a, b) => ((a.zIndex as number) ?? 0) - ((b.zIndex as number) ?? 0))

  // Compute durationInFrames: prefer explicit durationSeconds (matches frontend logic)
  const durationSeconds = data.durationSeconds as number | undefined
  let maxDurationInFrames = durationSeconds ? Math.round(durationSeconds * fps) : 0

  // Fallback: infer from longest layer
  if (maxDurationInFrames === 0) {
    for (const layer of layers) {
      const layerDur = (layer.durationInFrames as number) ?? 0
      const layerStart = (layer.startFrame as number) ?? 0
      if (layerDur > 0) {
        maxDurationInFrames = Math.max(maxDurationInFrames, layerStart + layerDur)
      }
    }
  }
  // Final fallback: 10 seconds at configured fps
  if (maxDurationInFrames === 0) {
    maxDurationInFrames = fps * 10
  }

  const compositePlan = {
    planType: "composite",
    layout,
    width,
    height,
    fps,
    durationInFrames: maxDurationInFrames,
    backgroundColor: (data.backgroundColor as string) ?? "#000000",
    layers,
  }

  return { plan: compositePlan }
}

// URL-based media type detection (matches frontend regex patterns)
export const IMAGE_URL_RE = /^https?:\/\/.*\.(png|jpe?g|gif|webp|svg|bmp)/i
export const VIDEO_URL_RE = /^https?:\/\/.*\.(mp4|mov|webm|avi|mkv)/i
export const AUDIO_URL_RE = /^https?:\/\/.*\.(mp3|wav|ogg|aac|flac|m4a)/i

/**
 * Detect preview item type from source node type and value (matches frontend detectPreviewItemType).
 */
function detectPreviewItemType(
  nodeType: string,
  value?: string,
  sourceHandle?: string,
): "image" | "video" | "audio" | "data" | "text" {
  if (nodeType === "voice-design" && sourceHandle === "voiceId") return "text"
  if (IMAGE_SOURCE_TYPES.has(nodeType)) return "image"
  if (VIDEO_SOURCE_TYPES.has(nodeType)) return "video"
  if (AUDIO_SOURCE_TYPES.has(nodeType)) return "audio"
  if (nodeType === "forced-alignment") return "data"
  // Both analysis emitters: a JSON scene breakdown, never a media URL. Must
  // stay paired — video-audit's type string contains "video", so dropping it
  // here would classify an audited analysis as a video by the URL fallthrough.
  // Mirrors the frontend detectPreviewItemType.
  if (nodeType === "video-analysis" || nodeType === "video-audit") return "data"
  if (value) {
    if (IMAGE_URL_RE.test(value)) return "image"
    if (VIDEO_URL_RE.test(value)) return "video"
    if (AUDIO_URL_RE.test(value)) return "audio"
  }
  return "text"
}

/**
 * Execute preview node: collect ALL upstream outputs with types (matches frontend
 * rich preview). It runs once and shows what each wire names of a list.
 */
export function executePreview(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): NodeOutput {
  const graph = wireGraph(allNodes, edges, nodeStates)
  const { nodeById } = graph
  const incomingEdges = edges.filter((e) => e.target === node.id)
  const previewItems: Array<{
    type: "image" | "video" | "audio" | "data" | "text"
    value: string
    sourceNodeId: string
    sourceNodeLabel: string
  }> = []

  for (const edge of incomingEdges) {
    const srcNode = nodeById.get(edge.source)
    if (!srcNode) continue
    const trimmed = valueOnWire(edge, graph, undefined)?.trim()
    if (!trimmed) continue

    const srcType = srcNode.type ?? ""
    const srcLabel = (srcNode.data.label as string) || srcType
    const itemType = detectPreviewItemType(srcType, trimmed, edge.sourceHandle ?? undefined)

    previewItems.push({
      type: itemType,
      value: trimmed,
      sourceNodeId: srcNode.id,
      sourceNodeLabel: srcLabel,
    })
  }

  // Also set text to first value for backwards compatibility
  const firstValue = previewItems.length > 0 ? previewItems[0].value : undefined
  return { text: firstValue, previewItems }
}

/**
 * Execute teleport-send or teleport-receive node: pass through the upstream value unchanged.
 * The teleporter acts as a transparent wire — it forwards whatever media type it receives.
 */
export function executeTeleporterPassthrough(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
): NodeOutput {
  const value = resolvedInputs.prompt || resolvedInputs.imageUrl || resolvedInputs.videoUrl || resolvedInputs.audioUrl || ""
  return { text: value }
}

/**
 * Execute router node: route upstream data to active output handles.
 * - Radio: exactly one active (user-toggled).
 * - Checkbox: any combination (user-toggled).
 * - Conditional: active set is the deduped union of routeIds from every
 *   condition group whose AND/OR conditions match the upstream input.
 *   `triggerData` (when provided) resolves `trigger.*` tokens inside rules.
 */
export function executeRouter(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData?: Record<string, unknown>,
  /** The row of the list that makes this run: that item is routed. */
  row?: number,
): NodeOutput {
  const data = node.data as Record<string, unknown>
  const mode = (data.mode as string) ?? "radio"
  const routes = (data.routes as Array<{ id: string; name: string; active: boolean }>) ?? []

  const valueOf = wireReader(allNodes, edges, nodeStates, row, triggerData)
  let inputValue: string | undefined
  for (const edge of edges) {
    if (edge.target !== node.id || edge.targetHandle === VARIABLES_HANDLE_ID) continue
    inputValue = valueOf(edge)
    if (inputValue) break
  }

  let activeRouteIds: string[]
  if (mode === "conditional") {
    const groups = (data.conditionGroups as RouterConditionGroup[] | undefined) ?? []
    if (groups.length === 0) {
      activeRouteIds = []
    } else {
      const parsed = tryParseJson(inputValue ?? "")
      const raw = inputValue ?? ""
      const variables = buildConditionVariables(node.id, edges, allNodes, (n, edge) =>
        row === undefined ? getNodeOutput(n, undefined, nodeStates) : valueOf(edge),
      )
      const opts = { variables }
      const union = new Set<string>()
      for (const group of groups) {
        if (!group?.routeIds?.length) continue
        const logic = group.conditionLogic === "OR" ? "OR" : "AND"
        if (evaluateConditionGroup(parsed, raw, group.conditions ?? [], logic, triggerData, opts)) {
          for (const id of group.routeIds) union.add(id)
        }
      }
      activeRouteIds = routes.filter((r) => union.has(r.id)).map((r) => r.id)
    }
  } else {
    activeRouteIds = routes.filter((r) => r.active).map((r) => r.id)
  }

  const routeOutputs: Record<string, string | undefined> = {}
  for (const route of routes) {
    routeOutputs[route.id] = activeRouteIds.includes(route.id) ? (inputValue ?? "gate") : undefined
  }

  return {
    text: activeRouteIds.length > 0 ? "routed" : undefined,
    activeRoutes: activeRouteIds,
    routeOutputs,
  }
}

/**
 * Execute webhook-output node: collect upstream outputs and POST to configured URL.
 *
 * Creates a `jobs` row with `status: completed|failed` and captures
 * statusCode + responseBody in `output_data`, matching the single-node route
 * (`/v1/webhook-output/send`). Without this, orchestrated runs left no audit
 * trail for webhook deliveries.
 */
export async function executeWebhookOutput(
  node: SimpleNode,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  ctx?: OrchestratorContext,
  // The fan-out row this iteration reads (`plan.rows[k]`); undefined when the node runs once.
  row?: number,
): Promise<NodeOutput> {
  const url = (node.data.url as string)?.trim()
  if (!url) {
    throw new Error("No webhook URL configured")
  }
  // SSRF gate: workflow node data is persisted unvalidated (`nodes: z.record(z.string(), z.unknown())`),
  // so this URL is attacker-controllable. safeUrlSchema rejects literal localhost/private
  // hosts at this boundary; safeFetch (below) re-validates the resolved IP at connect time
  // (and each redirect hop), defeating DNS-rebinding. This mirrors the hardened single-node
  // route (routes/webhook-output.ts), whose protection the orchestrator twin previously lacked.
  if (!safeUrlSchema.safeParse(url).success) {
    throw new Error("Webhook URL is invalid or resolves to a blocked address")
  }

  const params = (node.data.params as Array<{ id: string; name: string; type: string }>) ?? []
  const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))
  const incomingEdges = edges.filter((e) => e.target === node.id)

  const payload: Record<string, unknown> = {}

  // One request per item: run once per row of an "each" wire (a Filter List of
  // articles, the images made for them), every wire reads its value AT THAT
  // ROW — the rule resolveNodeInputs applies to every other node. Without a
  // row a wire reads its primary output. A wire on which nothing is set is read
  // by row too: the images made for the articles go out beside them.
  const valueOf = wireReader(allNodes, edges, nodeStates, row, ctx?.triggerData, "each")

  if (params.length > 0) {
    // Param-based: match each param to its connected edge by targetHandle
    for (const param of params) {
      const edge = incomingEdges.find((e) => e.targetHandle === param.id)
      if (!edge) continue
      const value = valueOf(edge)
      if (value) payload[param.name] = value
    }
  } else {
    // No params — collect all upstream data
    for (const edge of incomingEdges) {
      const srcNode = nodeById.get(edge.source)
      if (!srcNode || !nodeStates[srcNode.id]?.output) continue
      const value = valueOf(edge)
      if (value) payload[srcNode.type] = value
    }
  }

  // Create audit job row upfront when we have ctx (orchestrator run); direct
  // unit-test callers may omit ctx and skip the DB round-trip.
  let jobId: string | undefined
  if (ctx?.userId) {
    const { data: job, error } = await insertInternalJob("orchestrator", {
      workflow_id: null,
      workflow_execution_id: ctx.executionId,
      user_id: ctx.userId,
      status: "pending",
      provider: "webhook-output",
      job_type: "webhook-output",
      // `node_id` lets the reconcile cron map this row back to its node
      // when the orchestrator dies before persisting node_states[X].jobId.
      input_data: {
        url,
        payload,
        type: "webhook-output",
        node_id: node.id,
        ...(typeof node.data.credentialId === "string" && node.data.credentialId ? { credentialId: node.data.credentialId } : {}),
      },
    }, { billingContext: ctx.billingContext })
    // A request-gate BLOCK is not a failed audit row — it is the platform
    // refusing this delivery. Dropping it (as this line did) would POST the
    // payload anyway, with nothing to show for it. The throw becomes the node's
    // failure, and `stage-utils.ts` codes the reason from it.
    //
    // Any OTHER insert error stays non-fatal on purpose: the row is an audit
    // trail here, not a gate, and a webhook delivery has never depended on it.
    if (error?.blocked) throw new JobBlockedError(error.blocked)
    jobId = job?.id
    if (jobId) ctx.onJobCreated?.(node.id, jobId)
  }

  let statusCode = 0
  let responseBody = ""
  let success = false
  let errorMessage: string | undefined

  // A stored credential (plan D7): resolves for the WORKFLOW OWNER —
  // `ctx.workflowOwnerId`, never `ctx.userId` (the runner) — and a plain one
  // only on an OWNER-INITIATED run, a flag decided at enqueue (the editor's
  // own browser-session run, the owner's own schedule). Not uuid equality: a
  // public webhook trigger and an OAuth / API token both run AS the owner. No
  // ctx / no owner → the resolver fails closed; nothing is sent bare.
  const credentialId = typeof node.data.credentialId === "string" ? node.data.credentialId.trim() : ""
  let auth: ResolvedHttpAuth | null = null
  // A refusal is recorded through the SAME job write as a failed POST below —
  // one writer, so the node-state totality guard keeps seeing one site.
  let refusal: string | undefined
  if (credentialId) {
    try {
      const ownerId = ctx?.workflowOwnerId
      auth = await resolveHttpAuthHeaders(credentialId, ownerId, url, {
        ownerInitiated: ctx?.ownerInitiated === true,
      })
    } catch (err) {
      refusal = err instanceof HttpCredentialError || (err instanceof Error && err.name === "EncryptionKeyMissingError")
        ? err.message
        : "This webhook's credential could not be resolved"
    }
  }
  const credentialed = auth !== null

  if (refusal) {
    errorMessage = refusal
  } else try {
    const response = await safeFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: 30_000,
      // Auth rides the credential lane, never `headers` (plan D6).
      ...(auth ? { credentialHeaders: auth.headers, credentialBinding: auth.binding ?? undefined } : {}),
    })
    statusCode = response.status
    const rawBody = (await response.text().catch(() => "")).slice(0, 2000)
    // With a credential attached the body is NOT returned, stored or shown:
    // a target that reflects the request would hand the secret back (D10).
    responseBody = credentialed ? "" : rawBody
    success = response.ok
    if (!response.ok) {
      errorMessage = credentialed
        ? `Webhook POST failed (${statusCode})`
        : `Webhook POST failed (${statusCode}): ${responseBody.slice(0, 200)}`
    }
  } catch (err) {
    // A credentialed send never puts a transport error's own text into an
    // error column: safeFetch's refusals are fixed text of ours, anything
    // else is replaced (an undici error can embed the request it was building).
    errorMessage = credentialed
      ? (err instanceof Error && err.message.startsWith("safeFetch: blocked") ? err.message : "Webhook POST failed")
      : err instanceof Error ? err.message : "Webhook POST failed"
  }

  if (jobId) {
    await supabase
      .from("jobs")
      .update({
        status: success ? "completed" : "failed",
        error_message: success ? null : errorMessage,
        output_data: { success, statusCode, responseBody, ...(credentialed ? { credentialId } : {}) },
        ...(success ? completedJobColumns() : { completed_at: new Date().toISOString() }),
      })
      .eq("id", jobId)
  }

  if (!success) {
    // Throw so the orchestrator marks the node as failed and short-circuits.
    throw new Error(errorMessage ?? `Webhook POST failed (${statusCode})`)
  }

  return {
    text: "sent",
    webhookSuccess: true,
    webhookStatusCode: statusCode,
    webhookResponseBody: responseBody,
  }
}
