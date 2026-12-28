/**
 * The list one output of a node holds, as the editor's runner reads it off the
 * node's data. Every reader of a wire asks `outputListOf`: the count of a node's
 * runs, a run's own row, a List's column and a step that gathers its list. What a
 * wire hands on of it is `@nodaro/render-rules` (`readWire`), one rule with the
 * server.
 */
import { jsonListItems, unitOutputPip } from "@/lib/unit-compose"
// @registry-enumerates unitDefinitionOf asks the output pip of the one node unit a wire leaves
import { unitDefinitionOf } from "@/lib/unit-definitions"
import { editPlanOutputOf, unitSourceJsonOf, unitSourceListOf, usecaseJsonOf } from "@/lib/edit-plan-saved-output"
import { loopColInputHandle, type LoopNodeData, type WorkflowEdge, type WorkflowNode } from "@/types/nodes"
import { columnRows, isUseCaseNodeType, namesOneValue, savedListRows, savedStringList, scriptSceneList, splitMediaParts, type ListRead, type OutputList, type WirePick } from "@nodaro/render-rules"
import { FAN_OUT_EACH_HANDLES, FAN_OUT_EACH_TYPES, isRenderDataHandle, listResultsServeHandle, ownsItsList, rendersLatestBatch, savedRenderBatchUrls } from "@nodaro/shared/nodes"
import { featuredInstagramOutputs, featuredMetaAdOutputs } from "@nodaro/shared/social"
import { ugcClipSavedList } from "@nodaro/shared/ugc"
import { extractAllGeneratedResults, extractGeneratedJsonAsList, liveRowColumn, parseGroupHandle, resolveIndex, selectListItems, splitByLoopDelimiter, splitGeneratedItems, type SelectorFields } from "@nodaro/shared/workflow"
import { readMembers, readNodeOutput, type CanvasGraph } from "@/lib/node-output-reader"

type EdgeLike = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: unknown };
type NodeLike = { id: string; type?: string; data: Record<string, unknown> };
type SplitColumns = ReadonlyArray<{ id: string; handleId: string; type?: string; splitDelimiter?: string }> | undefined;

/** Extract-field emits structured __listResults only when configured as "list". */
function isExtractFieldListMode(node: { type?: string; data: Record<string, unknown> }): boolean {
  return node.type === "extract-field" && (node.data.outputType ?? "text") === "list"
}

/** Node types whose output is already a structured list — downstream consumers
 *  must NOT re-split items by their own delimiter. Includes the manual rows
 *  of loop/list (which materialise per-row) and split-text / list-transform
 *  variants (which materialise via __listResults). */
const STRUCTURED_LIST_TYPES = new Set([
  "list",
  "split-text",
  "json-process",
  "filter-list",
  "deduplicate",
  "merge-lists",
  "sort-list",
  "group",
  "collect",
])

function isStructuredListNode(node: { type?: string; data: Record<string, unknown> }): boolean {
  return STRUCTURED_LIST_TYPES.has(node.type ?? "") || isExtractFieldListMode(node)
}

/** Handle-aware variant: the Generate Text (llm-chat) `items` handle emits a
 *  ===NEXT===-split list which is ALREADY structured — downstream loop/list
 *  consumers must NOT re-chop each block by their own column delimiter (a block
 *  may legitimately contain commas/newlines). Every other handle/type defers to
 *  the plain `isStructuredListNode`. */
function isStructuredListSource(
  node: { type?: string; data: Record<string, unknown> },
  sourceHandle: string | null | undefined,
): boolean {
  if (node.type === "llm-chat" && sourceHandle === "items") return true
  return isStructuredListNode(node)
}

/**
 * Resolve values flowing through `edge` for a loop/list table UI cell. Honors
 * the edge's outputMode AND selector (range/list). Returns a single-item array
 * for item/last modes, a filtered list for each/all, or a delimiter split when
 * upstream is a single text. Used by loop-node and table config panels so they
 * stay in sync with runtime resolution.
 */
export function resolveEdgeValuesForTableColumn(
  edge: EdgeLike,
  upstream: NodeLike,
  edges: ReadonlyArray<EdgeLike>,
  nodes: ReadonlyArray<NodeLike>,
  columns: SplitColumns,
): string[] | null {
  const ed = edge.data as Record<string, unknown> | undefined;
  const selector = ed as SelectorFields | undefined;
  const outputMode = (ed?.outputMode as string | undefined) ?? "each";

  // Each / Bundle SHOW rows, so they read row-aligned like the run does (an empty
  // cell sits in ITS row). Item / Selected pick ONE value by position and keep
  // indexing the compact list — the same list the run indexes for them.
  const showsRows = outputMode === "each" || outputMode === "all";
  const allOutputs = upstream.type === "list"
    ? resolveLoopColumnValues(upstream, edge.sourceHandle ?? undefined, edges, nodes, showsRows)
    : ((showsRows ? alignedListOf(upstream) : undefined)
        ?? extractNodeOutputAsList(upstream as WorkflowNode, edge.sourceHandle ?? undefined)
        ?? []);

  // Already-structured upstreams (loop/list/split-text/json-process/etc.) emit
  // logical items — downstream consumers must NOT re-chop them by the target
  // column's delimiter. Plain text upstreams DO get split. The Generate Text
  // `items` handle is structured too (handle-aware check below), so its
  // ===NEXT===-split blocks pass through whole.
  const isStructured = isStructuredListSource(upstream, edge.sourceHandle)
  const splitOrPassthrough = (single: string): string[] =>
    isStructured ? [single] : splitByLoopDelimiter(single, columns)

  if (outputMode === "item") {
    const itemIndex = ed?.itemIndex as string | undefined;
    if (allOutputs.length > 0) {
      const idx = resolveIndex(itemIndex ?? "1", allOutputs.length);
      return splitOrPassthrough(allOutputs[idx] ?? allOutputs[0]);
    }
    const single = readNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
    return single ? splitOrPassthrough(single) : null;
  }
  if (outputMode.startsWith("item:")) {
    const idx = parseInt(outputMode.split(":")[1], 10);
    if (allOutputs.length > 0) return splitOrPassthrough(allOutputs[idx] ?? allOutputs[0]);
    const single = readNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
    return single ? splitOrPassthrough(single) : null;
  }
  if (outputMode === "last") {
    // "last" here = the source's currently *selected* result (activeResultIndex),
    // NOT the array tail. The word "last" inside range/list expressions DOES mean
    // the final array index — handled separately by resolveIndex/selectListItems.
    const single = readNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
    return single ? splitOrPassthrough(single) : null;
  }
  if (outputMode === "each" || outputMode === "all") {
    const items = isStructured
      ? allOutputs
      : (allOutputs.length > 0
          ? allOutputs.flatMap((item) => splitByLoopDelimiter(item, columns))
          : ((): string[] => {
              const single = readNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
              return single ? splitByLoopDelimiter(single, columns) : [];
            })());
    if (items.length > 0) return selectListItems(items, selector);
    return null;
  }
  const single = readNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
  if (!single) return null;
  return splitByLoopDelimiter(single, columns);
}

/** The row-aligned twin a source publishes beside its list (Extract Field, List
 *  output): one entry per array element, "" where the element has no value. Read
 *  ONLY by fan-out paths; addressing by position keeps using the public list. */
function alignedListOf(node: { data: Record<string, unknown> }): string[] | undefined {
  const aligned = savedStringList(node.data.__alignedListResults);
  return aligned && aligned.length > 0 ? aligned : undefined;
}

/** The list a List's column takes in whole through a wire from any node but
 *  another List; undefined where the column splits the node's one value.
 *  Already-structured sources produce logical items — preserve them even when
 *  there's a single item, so downstream doesn't re-split by newline. Matches
 *  resolveEdgeValuesForTableColumn. The Generate Text `items` handle is
 *  structured too (handle-aware), so a single ===NEXT=== block survives. */
function columnListOf(source: WorkflowNode, sourceHandle: string | null | undefined, keepEmpty: boolean): string[] | undefined {
  const raw = (keepEmpty ? alignedListOf(source) : undefined) ?? extractNodeOutputAsList(source, sourceHandle ?? undefined);
  return raw && (isStructuredListSource(source, sourceHandle) || raw.length > 1) ? raw : undefined;
}

/** The rows of a List's column that a wire fills it with; undefined when the wire brings nothing. */
function columnFilledBy(source: WorkflowNode, edge: EdgeLike, graph: ListGraph, columns: SplitColumns): string[] | undefined {
  const pick = (edge.data ?? undefined) as WirePick | undefined
  const list = outputListOf(source, edge.sourceHandle, graph)
  // One value that is no item of a list is a text, which the column splits.
  const isOneText = list?.rows.length === 1 && !list.sceneOf && !isStructuredListSource(source, edge.sourceHandle)
  const reading = columnRows(isOneText ? undefined : list, pick)
  if (reading.kind === "none") return undefined
  if (reading.kind === "values") return reading.values.map((value) => value.trim())
  const shown = readNodeOutput(source, edge.sourceHandle ?? undefined)
  if (!shown) return undefined
  return (namesOneValue(pick) ? [shown] : splitByLoopDelimiter(shown, columns)).map((value) => value.trim())
}

/**
 * The values of a List's column: what the wire into it brings, else the older `in`
 * wire, else its typed cells. A wire that names no column of the List reads the first.
 *
 * `keepEmpty` returns the column by row: an empty cell stays in place as "", so two
 * columns of one table still pair by row; a row that is blank in every column is no
 * row. Every other caller gets the values that exist.
 *
 * `seen` holds what this reading has read: a chain of Lists is walked once, and one
 * that its own wires lead back to brings no list.
 */
export function resolveLoopColumnValues(
  loopNode: { id: string; data: Record<string, unknown> },
  sourceHandle: string | undefined,
  edges: ReadonlyArray<EdgeLike>,
  nodes: ReadonlyArray<NodeLike>,
  keepEmpty = false,
  seen: ListGraph["seen"] = new Map(),
): string[] {
  const graph = { nodes: nodes as readonly WorkflowNode[], edges: edges as readonly WorkflowEdge[], seen }
  const { rows } = outputListOf({ ...loopNode, type: "list" } as WorkflowNode, sourceHandle, graph)!
  return keepEmpty ? [...rows] : rows.filter((value) => value.trim().length > 0)
}

function columnOf(list: WorkflowNode, pip: string | null | undefined, graph: ListGraph): readonly string[] {
  const data = list.data as unknown as LoopNodeData
  // A List from before columns holds one column, or a line per item.
  if (!data.columns) return extractNodeOutputAsList(list) ?? []
  const place = Math.max(0, data.columns.findIndex(({ handleId }) => handleId === pip))
  const column = data.columns[place]
  for (const input of [...(column ? [loopColInputHandle(column.handleId)] : []), "in"]) {
    const edge = graph.edges.find((e) => e.target === list.id && e.targetHandle === input)
    const source = edge && graph.nodes.find((n) => n.id === edge.source)
    const filled = source && columnFilledBy(source, edge, graph, data.columns)
    if (filled) return filled
  }
  if (!column) return []
  const typed = liveRowColumn(savedListRows(data.rows), place)
  return typed.some((value) => value.length > 0) ? typed : []
}

export function extractNodeOutputAsList(
  node: WorkflowNode,
  sourceHandle?: string,
): string[] | undefined {
  // Group + Collect: lazy bucket computation, handle-aware.
  if (node.type === "group" || node.type === "collect") {
    const requestedType = parseGroupHandle(sourceHandle);
    return requestedType ? readMembers(node)?.[requestedType] : undefined;
  }
  const data = node.data as Record<string, unknown>;
  // A node unit's look pip lists its own output (an array spreads, an object is
  // one item) — never another output's. Mirror of the backend collector.
  const unitJson = unitSourceJsonOf(node, sourceHandle);
  if (unitJson) {
    const items = jsonListItems(unitJson.value);
    return items.length > 0 ? items : undefined;
  }
  // A node unit whose media take carries side outputs: its list pip lists one
  // run's items (the active take's), and its media take's pip lists nothing —
  // never its take history. Mirror of the backend collector.
  const unitList = unitSourceListOf(node, sourceHandle);
  if (unitList) return unitList.items.length > 0 ? [...unitList.items] : undefined;
  // A use-case node's `json` pip lists its plan as the person's review leaves
  // it (usecaseJsonOf — a dropped chapter is not listed, a kept one carries its
  // hook): what filter-list and an Each fan-out read alike. Mirror of the
  // backend's fan-out and list collector.
  if (sourceHandle === "json" && isUseCaseNodeType(node.type)) {
    const items = jsonListItems(usecaseJsonOf(node.type, data));
    return items.length > 0 ? items : undefined;
  }
  // A render whose descriptor says so (Apply EDL) on its media handle: its
  // LATEST batch only — never its accumulated history, which holds earlier
  // runs' clips too (TA6, decided 2026-10-04). None after a single run: the
  // edge reads its one result. Mirror of the backend's savedListFor /
  // getListFanOutForNode branch.
  if (rendersLatestBatch(node.type) && sourceHandle !== "json") return savedRenderBatchUrls(data);
  // A node that ran once per upstream item (Camera Switch per clip): its "each"
  // handle lists the LAST batch's per-item results — never its accumulated
  // history, which holds earlier runs' items too; its other handles never list.
  // Mirror of the backend's savedListFor / getListInputForNode branch.
  if (Object.prototype.hasOwnProperty.call(FAN_OUT_EACH_HANDLES, node.type ?? "")) {
    if (!listResultsServeHandle(node.type, sourceHandle)) return undefined;
    const batch = data.__listResults as string[] | undefined;
    return Array.isArray(batch) && batch.length > 0 ? batch : undefined;
  }
  // UGC Clip runs once per clip: it lists its last run's clips; one that ran
  // once lists exactly the take it shows, never every take it has held. One
  // reader for both engines (`ugcClipSavedList`; the backend's savedListFor).
  if (node.type === "ugc-clip") return ugcClipSavedList(data);
  // An Edit Plan lists its clips as the person's review leaves them (TA13): the
  // PLAN's rows, "" at every dropped clip (TA16) — never the raw plan, and never
  // a `__listResults` an older server run persisted. A Tighten or Chapters plan
  // lists nothing. The server reads it the same way (saved-data.ts savedListFor).
  if (node.type === "edit-plan") {
    const list = editPlanOutputOf(data)?.listResults;
    return list && list.length > 0 ? list : undefined;
  }
  // Generate Text (llm-chat) `items` handle: fan-out list = the LLM result
  // split on the ===NEXT=== delimiter (shared splitGeneratedItems, identical to
  // the backend output-extractor). The default/`text` handle is intentionally
  // NOT split — it falls through to extractAllGeneratedResults below and stays
  // scalar-honest (one item per accumulated result), matching the scalar
  // extractNodeOutput which returns the full generatedText for every handle.
  if (node.type === "llm-chat" && sourceHandle === "items") {
    const items = splitGeneratedItems(data.generatedText as string | undefined);
    return items.length > 0 ? items : undefined;
  }
  if (node.type === "split-text") {
    const splitResults = savedStringList(data.splitResults);
    if (splitResults && splitResults.length > 0) return splitResults;
  }
  // Split into Chunks: its parts on the wire's pip — video parts on `video`,
  // audio parts on `audio` (shared splitMediaParts, the backend's reader too).
  if (node.type === "split-media") {
    const parts = splitMediaParts({ videoUrls: data.generatedVideoUrls, audioUrls: data.generatedAudioUrls }, sourceHandle);
    return parts.length > 0 ? parts : undefined;
  }
  // Content Ideas: one brief per idea — what the next node runs once per idea
  // on. Read before the generic `generatedJson` list, which would hand it the
  // idea's raw JSON instead. Mirror of the backend saved-state branch.
  if (node.type === "content-ideas") {
    const briefs = Array.isArray(data.ideaBriefs)
      ? (data.ideaBriefs as unknown[]).filter((b): b is string => typeof b === "string" && b.trim() !== "")
      : [];
    return briefs.length > 0 ? briefs : undefined;
  }
  // Selector emits dual-output lists keyed by edge sourceHandle. The "rest"
  // handle returns the unselected remainder; any other handle (typically
  // "picked", or omitted) returns the picked items. Falls back to the in-store
  // mirrors when the runtime `__*` arrays are absent (matches extractNodeOutput).
  if (node.type === "selector") {
    const results = selectorChannelOf(data, sourceHandle);
    if (results && results.length > 0) return results;
    return undefined;
  }
  if (node.type === "list") {
    // New format: columns + rows (same as loop)
    const cols = data.columns as Array<{ handleId: string }> | undefined;
    if (cols) {
      const values = savedListRows(data.rows).map((r) => r[0]?.trim()).filter((v) => v && v.length > 0);
      return values.length > 0 ? values : undefined;
    }
    // Rows-only shape (rows present, columns absent): the loop→list rename does
    // NOT backfill columns, so a renamed rows-only loop lands here. Mirror the
    // backend extractors + execution-graph.ts::extractNodeOutput by mapping
    // column-0 values, BEFORE the legacy `items` fallback — otherwise the FE
    // returns undefined while the backend reads the rows (FE/BE parity bug).
    if (data.rows) {
      const values = savedListRows(data.rows).map((r) => r[0]?.trim()).filter((v) => v && v.length > 0);
      return values.length > 0 ? values : undefined;
    }
    // Legacy format: items string
    const items = (data.items as string | undefined) || "";
    const lines = items.split("\n").filter((l: string) => l.trim().length > 0).map((l: string) => l.trim());
    return lines.length > 0 ? lines : undefined;
  }
  // Explicit `json` handle of a DUAL text+json producer (transcribe): surface
  // the structured object as list items — an array spreads, a non-array object
  // (a Transcript) becomes one stringified item — mirroring the backend
  // collectItemsForEdge's `output.json` branch. Without this a Transcript OBJECT
  // skips the Array-gated extractGeneratedJsonAsList below and falls to
  // extractAllGeneratedResults (the plain .text), so the json handle would
  // diverge from the backend (which stringifies the object). The `text`/default
  // handle is deliberately NOT intercepted — it stays scalar-text-honest.
  if (sourceHandle === "json" && data.generatedJson !== undefined && data.generatedJson !== null) {
    const gj = data.generatedJson;
    if (Array.isArray(gj)) {
      const items = gj
        .filter((e) => e !== undefined && e !== null)
        .map((e) => (typeof e === "string" ? e : JSON.stringify(e)));
      return items.length > 0 ? items : undefined;
    }
    if (typeof gj === "object") return [JSON.stringify(gj)];
  }
  // JSON array output (e.g. web-scrape generatedJson) — each element is one list item.
  const jsonItems = extractGeneratedJsonAsList(data);
  if (jsonItems) return jsonItems;
  // Extract Field / JSON Process: the list the node produced, or none — never
  // a history in generatedResults, which no run of theirs writes (an earlier
  // build's server runs left one; ownsItsList in @nodaro/shared).
  if (ownsItsList(node.type)) {
    const own = data.__listResults as string[] | undefined;
    return Array.isArray(own) && own.length > 0 ? own : undefined;
  }
  // Prefer the node's accumulated generatedResults (persistent, ordered).
  const accumulated = extractAllGeneratedResults(data);
  if (accumulated) return accumulated;
  // Fall back to in-flight listResults (current fan-out batch, mid-execution).
  const listResults = savedStringList(data.__listResults);
  if (listResults && listResults.length > 0) return listResults;
  return undefined;
}

/** The list a Selector holds on one of its two pips. */
function selectorChannelOf(data: Record<string, unknown>, sourceHandle: string | null | undefined): string[] | undefined {
  return sourceHandle === "rest"
    ? savedStringList(data.__restResults) ?? savedStringList(data.restResults)
    : savedStringList(data.__pickedResults) ?? savedStringList(data.pickedResults);
}

/** The scenes of the script a node shows. */
export function scenesOf(script: WorkflowNode): ReadonlyArray<Record<string, unknown>> {
  const scenes: unknown = getActiveScriptFromData(script.data as Record<string, unknown>)?.scenes;
  return Array.isArray(scenes) ? scenes : [];
}
const wordsOfScene = (scene: { readonly imagePrompt?: unknown } | null): string => (typeof scene?.imagePrompt === "string" ? scene.imagePrompt : "");

/** A script's scenes as its `images` handle hands them on: each scene's picture prompt. */
const scenePromptsOf = (script: WorkflowNode): string[] => scenesOf(script).map(wordsOfScene);

/** Extract the active GeneratedScript from generate-script node data. */
export function getActiveScriptFromData(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const results = data.generatedResults as Array<{ script: unknown }> | undefined;
  const activeIndex = (data.activeResultIndex as number | undefined) ?? 0;
  return (results?.[activeIndex]?.script ?? data.generatedScript) as Record<string, unknown> | undefined;
}

/** The list a wire from this pip reads. */
function wireListOf(src: WorkflowNode, resolvedSourceHandle: string | null | undefined): string[] | undefined {
  const srcData = src.data as Record<string, unknown>;
  // Split into Chunks: its parts on the wire's pip (extractNodeOutputAsList);
  // a wire in no list mode reads the part its "Output Chunk" names.
  // Group + Collect: route through extractNodeOutputAsList (no __listResults on data).
  // Selector: dual-output list — picked vs rest channel selected by edge.sourceHandle.
  //   Falls back to the in-store mirrors (pickedResults/restResults) if the
  //   runtime `__*` arrays aren't populated yet.
  // A per-handle fan-out node (Camera Switch): its "each" handle reads the
  // LAST batch only and its other handles never read a list, in any mode —
  // both decided in extractNodeOutputAsList, NOT the generic `__listResults`
  // read below, which would hand the transcript handle the clips' EDLs.
  return Object.prototype.hasOwnProperty.call(FAN_OUT_EACH_HANDLES, src.type ?? "")
    ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
    // A render lists its latest batch only, on every handle — the backend's
    // listFor (savedListFor) reads it the same way.
    : rendersLatestBatch(src.type)
    ? savedRenderBatchUrls(srcData)
    : src.type === "group" || src.type === "collect"
    ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
    : src.type === "split-media"
      ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
      // A node unit whose media take carries side outputs: its list pip lists
      // its items, its media take's pip nothing — never the take history.
      : unitSourceListOf(src, resolvedSourceHandle ?? undefined)
      ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
      // A node unit's look pip lists its own output, never another output's
      // (the backend's unitLookPipJsonFor).
      : unitSourceJsonOf(src, resolvedSourceHandle ?? undefined)
      ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
      // An Edit Plan's list is its reviewed clips (extractNodeOutputAsList),
      // read BEFORE the generic `__listResults` below, which may still hold
      // the planner's clips from an older server run.
      : src.type === "edit-plan"
      ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
      // A use-case node's `json` pip: its reviewed plan's items (the
      // backend's usecasePlanListFor), in every list mode.
      : isUseCaseNodeType(src.type) && resolvedSourceHandle === "json"
      ? extractNodeOutputAsList(src, "json")
      : src.type === "selector"
        ? selectorChannelOf(srcData, resolvedSourceHandle)
        : (() => {
            // UGC Clip: its last batch, else exactly the take it shows —
            // never its earlier takes (the shared reader both engines use).
            if (src.type === "ugc-clip") return ugcClipSavedList(srcData);
            // Extract Field / JSON Process: their own list only, never a
            // stale history (ownsItsList, @nodaro/shared).
            const fromState = savedStringList(srcData.__listResults)
              ?? (ownsItsList(src.type) ? undefined : extractAllGeneratedResults(srcData));
            if (fromState && fromState.length > 0) return fromState;
            // Data-only list-family sources (rows typed straight into the
            // table, node never "ran"): an explicit edge mode (Bundle) must
            // still see every row — slideshow/image-collage accumulate from
            // it. Without this, a data list under Bundle degraded to its
            // first row via the single-value fallback.
            return FAN_OUT_EACH_TYPES.has(src.type ?? "")
              ? extractNodeOutputAsList(src, resolvedSourceHandle ?? undefined)
              : fromState;
          })();
}

/**
 * The list a node hands on now from this pip, by row, for a price asked before
 * the run: read as the fan-out counts its runs, as an iteration takes its row,
 * or as a List's column takes it in. Undefined where the one value is what
 * counts (extractNodeOutput).
 */
export function heldNodeList(node: WorkflowNode, sourceHandle: string | null | undefined, read: ListRead): readonly string[] | undefined {
  if (node.type === "llm-chat" && sourceHandle === "items") return extractNodeOutputAsList(node, sourceHandle);
  if (read === "column") return columnListOf(node, sourceHandle, true);
  if (read === "runs" && node.type === "generate-script" && sourceHandle === "images") return scenePromptsOf(node);
  return alignedListOf(node) ?? (read === "row" ? wireListOf(node, sourceHandle) : extractNodeOutputAsList(node, sourceHandle ?? undefined));
}

/** The canvas a list is read on. */
export interface ListGraph extends CanvasGraph {
  /** One per reading of a node: what has been read is not read again. */
  readonly seen: Map<string, OutputList | undefined>
}

const holds = (value: string): boolean => value.trim().length > 0
const listed = (rows: readonly string[] | undefined, selected: OutputList["selected"], alone: OutputList["alone"], itemCounts: OutputList["itemCounts"] = "values"): OutputList | undefined =>
  rows && rows.length > 0 ? { rows, selected, alone, itemCounts } : undefined
const severalShown = (rows: readonly string[] | undefined): OutputList | undefined => (rows && rows.length > 1 ? listed(rows, "shown", "shown") : undefined)

/** Steps whose output is a list of items they made, each a value of its own. */
const MAKES_ITEMS: ReadonlySet<string> = new Set(["filter-list", "sort-list", "merge-lists", "deduplicate"])
/** Steps that join what they gather, and take a script's words scene by scene. */
const JOINS_WHAT_IT_GATHERS: ReadonlySet<string> = new Set(["combine-text", "split-text", "extract-field"])
/** The part of a post or an ad that a pip hands on. */
const PART_OF_A_POST: Readonly<Record<string, "imageUrl" | "videoUrl" | "text">> = { image: "imageUrl", video: "videoUrl", text: "text" }
const FEATURED_PARTS_OF: Readonly<Record<string, typeof featuredMetaAdOutputs>> = { "meta-ads-scrape": featuredMetaAdOutputs, "instagram-scrape": featuredInstagramOutputs }

/** Whole sets of pictures, which a wire hands on together in every mode. */
const isOneSet = (type: string, pip: string | null | undefined): boolean =>
  (type === "reference-sheet" && pip === "panels") || (type === "pro-3d-render" && pip === "stills")

/** The last batch by its rows while it is all the node shows; else every take its card steps through. */
function takesOf(data: Record<string, unknown>): readonly string[] | undefined {
  const batch = savedStringList(data.__alignedListResults) ?? savedStringList(data.__listResults)
  const takes = extractAllGeneratedResults(data)
  return batch && batch.filter(holds).length >= (takes?.length ?? 0) ? batch : takes
}

/**
 * The list `pip` of `source` holds; undefined for an output that holds one value,
 * which the reader then takes as it is shown. `gatheredBy` is the type of a step
 * that takes a whole list in one run: posts and ads hand it their records, on every
 * pip, and a script hands a list step what it shows.
 */
export function outputListOf(source: WorkflowNode, pip: string | null | undefined, graph: ListGraph, gatheredBy?: string): OutputList | undefined {
  const key = JSON.stringify([source.id, pip ?? null, gatheredBy ?? null])
  if (graph.seen.has(key)) return graph.seen.get(key)
  // While it is read, a List that leads back to itself holds nothing.
  graph.seen.set(key, source.type === "list" ? { rows: [], selected: "last", alone: "first", itemCounts: "values" } : undefined)
  const list = readOutputList(source, pip, graph, gatheredBy)
  graph.seen.set(key, list)
  return list
}

function readOutputList(source: WorkflowNode, pip: string | null | undefined, graph: ListGraph, gatheredBy: string | undefined): OutputList | undefined {
  const type: string = source.type ?? ""
  const data = source.data as Record<string, unknown>
  if (type === "list") return { rows: columnOf(source, pip, graph), selected: "last", alone: "first", itemCounts: "values" }
  if (type === "group" || type === "collect") {
    const lane = parseGroupHandle(pip)
    return lane ? listed(readMembers(source, graph)?.[lane], "shown", "first") : undefined
  }
  if (isOneSet(type, pip)) return undefined
  // A render's transcript or edit is one value, and never the list of its cuts.
  if (isRenderDataHandle(type, pip) && !Array.isArray(data.generatedJson)) return undefined
  if (type === "generate-script" && pip === "images") {
    if (gatheredBy && !JOINS_WHAT_IT_GATHERS.has(gatheredBy)) return undefined
    return scriptSceneList(scenesOf(source), wordsOfScene)
  }
  if (type === "llm-chat" && pip === "items") return listed(splitGeneratedItems(data.generatedText as string | undefined), "last", "shown")
  if (type === "edit-plan") return listed(editPlanOutputOf(data)?.listResults, "shown", "first", "rows")
  if (type === "split-media") return listed(extractNodeOutputAsList(source, pip ?? undefined), "shown", "shown")
  if (type === "content-ideas") return listed(extractNodeOutputAsList(source), "shown", "first")
  if (type === "split-text") return listed(savedStringList(data.__alignedListResults) ?? savedStringList(data.splitResults) ?? savedStringList(data.__listResults), "shown", "first")
  if (type === "selector") return listed(selectorChannelOf(data, pip), "shown", "first")
  if (MAKES_ITEMS.has(type) || ownsItsList(type)) return listed(alignedListOf(source) ?? savedStringList(data.__listResults) ?? (ownsItsList(type) ? undefined : extractNodeOutputAsList(source, pip ?? undefined)), "shown", "first")

  const featured = FEATURED_PARTS_OF[type]
  const part = PART_OF_A_POST[pip ?? ""]
  if (featured && part && !gatheredBy) {
    const posts = Array.isArray(data.generatedJson) ? data.generatedJson : []
    return posts.length > 1 ? listed(posts.map((post) => featured([post], 0)[part] ?? ""), "shown", "shown") : undefined
  }
  const unit = unitDefinitionOf(type)
  if (unit && unitOutputPip(unit, pip)?.list === true) return listed(unitSourceListOf(source, pip)?.items, "shown", "first")
  // Outputs of which only the last run counts, never an earlier take.
  const isLastBatchOnly = type === "ugc-clip" || rendersLatestBatch(type) || Object.hasOwn(FAN_OUT_EACH_HANDLES, type) || Boolean(unit && unitSourceListOf(source, pip))
  if (isLastBatchOnly) return severalShown(extractNodeOutputAsList(source, pip ?? undefined))
  const isRecords = Array.isArray(data.generatedJson) || Boolean(unit && unitSourceJsonOf(source, pip)) || (pip === "json" && isUseCaseNodeType(type))
  if (isRecords) {
    // Behind a step that ran once per item, a gathering step takes the records of every run.
    const batch = gatheredBy === "extract-field" ? savedStringList(data.__listResults) : undefined
    const records = batch && batch.length > 1 ? batch : extractNodeOutputAsList(source, pip ?? undefined)
    // A unit's output that holds no records brings a gathering step none, not the text of an empty list.
    if (gatheredBy && unit && !records) return { rows: [], selected: "last", alone: "first", itemCounts: "values" }
    return gatheredBy ? listed(records, "shown", "shown") : severalShown(records)
  }
  // The structured half of a step that also writes a text is one object.
  if (pip === "json" && data.generatedJson !== undefined && data.generatedJson !== null) return undefined
  return severalShown(takesOf(data))
}
