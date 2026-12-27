import { useWorkflowStore } from "@/hooks/use-workflow-store";
import { runGraph } from "./run-graph";
import { UNIT_NODE_DEFINITIONS, unitDefinitionOf } from "@/lib/unit-definitions";
import { composeSet, jsonListItems, unitOutputPip, unitPipIsImage, unitsWith } from "@/lib/unit-compose";
// @registry-enumerates ENTITY_SUBJECT_TARGET_TYPES carries every node unit with the "input:entity-subject" capability
// (it also routes a wire by the pip of the one node unit it leaves — unitDefinitionOf(src.type): an image pip as an image, a list pip's Bundle item by item)
import { proShotStills } from "@/lib/scene3d/pro-media-result";
import { readSunoIds } from "@/lib/suno-ids";
import { getParameterPromptHint, PICKER_CATALOGS } from "@nodaro/prompts/picker-catalogs"
import { promptPlacementField } from "@nodaro/prompts/prompt-fields"
import { PERSON_FIELD_BY_DIMENSION } from "@nodaro/prompts/person"
import { SUBJECT_CUSTOM_AGE_KEY } from "@nodaro/prompts/prompt-builder"
import { UGC_CREATOR_PICKER_TYPES, UGC_NODE_TYPES, ugcClipSavedList } from "@nodaro/shared/ugc"
import { outputPipSourceType, wiredCharacterNamesOf, wiredCharacterKey, type EntityKind } from "@nodaro/shared/entities"
import { bypassTeleports, editPlanProducerKind, handedOnTaskOf, outputMedium, promptWiresLeftOut, savedListRows, savedStringList, scenePicturesOnWire, scenesOnWire, splitMediaParts, type ListRead } from "@nodaro/render-rules"
import {
  DYNAMIC_PRODUCER_TYPES,
  VIDEO_PRODUCER_TYPES,
  FAN_OUT_EACH_TYPES,
  FAN_OUT_EACH_HANDLES,
  defaultEdgeOutputMode,
  listResultsServeHandle,
  isFanInEdge,
  isFanInNodeType,
  ownsItsList,
  savedRenderBatchUrls,
  isRenderNodeType,
  isRenderDataHandle,
  renderNodeOf,
  rendersLatestBatch,
  clipNotesFrom,
  fanOutItemMeta,
  loneMediaUrlKind,
  isLoneMediaLinkSource,
  type ClipNote,
  type FanOutItemMeta
} from "@nodaro/shared/nodes"
import { DEFAULT_CHARACTER_FACET, PARAMETER_NODE_TYPES, getParameterValue, OBJECT_PICKER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { IMAGE_VIDEO_REFERENCE_NODE_TYPES, parseGroupHandle, resolveIndex, selectListItems, type SelectorFields, splitByLoopDelimiter, compactWithRows, pickHeldRow, liveRowColumn, resolveListFanOut, type FanOutCandidate, type ListFanOut, extractAllGeneratedResults, extractGeneratedJsonAsList, splitGeneratedItems, resolveSourceThroughConnectedList, VARIABLES_HANDLE_ID, referenceModalityForHandle } from "@nodaro/shared/workflow"
import {
  editPlanSourceDurationSec,
  videoLinkPageUrl,
  VIDEO_OVERLAY_LAYER_PLAN_HANDLE,
  videoOverlaySlotOfHandle
} from "@nodaro/shared/video"
import { SOCIAL_POST_NODE_TYPES, socialSearchPostVideo } from "@nodaro/shared/social"
import { SUNO_TRACK_SOURCE_TYPES, sunoSeparateHandleIds } from "@nodaro/shared/models"
import { hasFeature } from "@nodaro/shared/model-catalog"
import type { ConnectedReference } from "@nodaro/shared/types"
import { editPlanTranscriptOrigin } from "@nodaro/shared/edl"
import { CAMERA_SWITCH_SPEAKER_MAP_HANDLE, cameraSwitchSpeakerMapLanding, isUseCaseNodeType } from "@nodaro/render-rules"
import { buildNodeRefMap, resolveTextRefs } from "@/lib/node-refs";
import { editPlanOutputOf, unitSourceJsonOf, unitSourceListOf, usecaseJsonOf } from "@/lib/edit-plan-saved-output";
import type {
  WorkflowNode,
  WorkflowEdge,
  LoopNodeData,
} from "@/types/nodes";
import { loopColInputHandle, OVERLAY_HANDLE_IDS } from "@/types/nodes";
import { isNodeOf, savedNodeType } from "@/lib/workflow-node";
import { extractNodeOutput, IMAGE_URL_RE, VIDEO_URL_RE, AUDIO_URL_RE, computeGroupBuckets, computeCollectBuckets } from "./execution-graph";
import { TEXT_PRODUCER_TYPES, IDENTITY_TYPES } from "@/lib/generate-image-handles";
import { ANALYSIS_PRODUCER_TYPES } from "@/lib/data-handles";
import { isVisualPickerType } from "@/lib/parameter-picker-types";
import { applyMediaOrder } from "@/lib/media-order";
import { appendVideoAsMixTrack } from "./mix-audio-video-track";
import { routeUseCaseInput, usecaseHandsOnEpisode, usecaseHoldsVideo, type UseCaseResolvedInputs } from "./use-case-io";
import { routeUnitInput, type UnitResolvedInputs } from "./unit-inputs";
import { videoOverlayWireKindOf, withVideoOverlayWireKind } from "@/lib/video-overlay-wire-kind";
import { REPLACE_AUDIO_MUSIC_HANDLE, REPLACE_AUDIO_VIDEO_HANDLE } from "@/lib/replace-audio-handles";
export { resolveSourceThroughConnectedList };

/** Empty picker-type set — reused for location/character branches until they
 *  ship their own *_PICKER_NODE_TYPES exports. Hoisted to avoid allocating
 *  a fresh Set on every resolveSeedPromptHint call. */
const EMPTY_PICKER_SET: ReadonlySet<string> = new Set<string>();

/**
 * Resolve the composed prompt-hint fragment from wired picker nodes for an
 * entity. Walks upstream connections on the entity node's `type` input handle,
 * filters to entity-specific picker types (currently only the object family:
 * animal / vehicle / furniture / weapon / material), and concatenates their
 * `getParameterPromptHint` outputs as a comma-joined string.
 *
 * Returns `""` when no picker is wired — the route's Studio-gated LLM draft
 * then falls back to the entity's `canonical_description` per spec Pass 7
 * F-77 + F-78.
 *
 * The function is generic on `entityType`: today only `"object"` has a
 * picker set; `"location"` and `"character"` are accepted parameters but
 * currently resolve to an empty hint set. Once
 * LOCATION_PICKER_NODE_TYPES / CHARACTER_PICKER_NODE_TYPES ship, the
 * switch fills in automatically.
 */
export function resolveSeedPromptHint(
  entityNode: { id: string },
  edges: ReadonlyArray<{ source: string; target: string; targetHandle?: string | null }>,
  nodes: ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>,
  entityType: "object" | "creature" | "location" | "character",
): string {
  const typeConnections = edges.filter(
    (e) => e.target === entityNode.id && e.targetHandle === "type",
  );
  if (typeConnections.length === 0) return "";

  let pickerNodeTypes: ReadonlySet<string>;
  switch (entityType) {
    case "object":
    // Creature's `type` handle accepts the same object-type pickers (animal
    // is the relevant family), so it resolves seed hints from the same set.
    // falls through
    case "creature":
      pickerNodeTypes = OBJECT_PICKER_NODE_TYPES;
      break;
    case "location":
    case "character":
      // Reserved for future LOCATION_PICKER_NODE_TYPES +
      // CHARACTER_PICKER_NODE_TYPES — currently no pickers in either family.
      pickerNodeTypes = EMPTY_PICKER_SET;
      break;
  }
  // No picker types for this entity → no hint can resolve. Short-circuit
  // BEFORE the nodesById Map allocation so location/character branches don't
  // pay the unconditional nodes.map() cost.
  if (pickerNodeTypes.size === 0) return "";

  // O(1) source lookup vs O(N) find-per-connection. Cheap when connections > 1.
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const hints: string[] = [];
  for (const conn of typeConnections) {
    const source = nodesById.get(conn.source);
    if (!source || !source.type || !pickerNodeTypes.has(source.type)) continue;
    // getParameterPromptHint accepts a HintNodeLike — { type, data, id? }.
    // The optional graph context (for camera-motion / transition) is not
    // needed here: object pickers (animal/vehicle/material/etc.) are
    // single-dim and resolve purely from their own `data`.
    const hint = getParameterPromptHint({ type: source.type, data: source.data ?? {}, id: source.id });
    if (hint && hint.trim()) hints.push(hint.trim());
  }

  return hints.join(", ");
}

/** Per-connection facet extraction request for the backend (P2). */
export interface CharacterFacetInjection {
  /** The source character/asset's description — the facet-extraction input. */
  sourceText: string;
  /** Chosen facet id ("full" | "hair" | "skin-tone" | …). */
  facet: string;
}

/** Resolved Assets-handle wiring for a character generation. */
export interface ResolvedCharacterAssets {
  /** Pre-resolved text from text/picker sources (P1, whole fragment). */
  injectedAssets: string;
  /** Identity/character sources needing server-side facet extraction (P2). */
  facetInjections: CharacterFacetInjection[];
}

/**
 * Resolve everything wired into a character node's injection handles into the
 * two channels the `generate-character` route consumes (element/asset injection).
 *
 * BOTH input handles inject — the `assets` handle AND the legacy `in`/Prompt
 * handle (which historically accepted connections but dropped them at gen time).
 * Whatever a handle's `accepts` predicate lets through is resolved by source type:
 *
 *  - **injectedAssets** — ANY visual picker (`getParameterPromptHint`) + text /
 *    dynamic producers (`extractNodeOutput`), each contributing its whole
 *    fragment, comma-joined. (`in` accepts the full visual-picker set incl.
 *    camera/look; `assets` accepts the element-picker subset — both resolve here.)
 *  - **facetInjections** — identity/character sources (object/location/creature/
 *    face/character; only acceptable on `assets`). Each emits `{ sourceText,
 *    facet }`; the backend extracts the chosen facet from `sourceText` at
 *    generation time. The facet comes from the consumer character's
 *    `assetInjections` (default "full"). A source with no description yet
 *    (ungenerated likeness) is skipped.
 *
 * Connections are processed in deterministic source-id order. Wiring is the
 * source of truth — resolved at character-generation time; no stored description
 * (consumer or source) is ever mutated.
 */
export function resolveCharacterAssets(
  charNode: { id: string },
  edges: ReadonlyArray<{ source: string; target: string; targetHandle?: string | null }>,
  nodes: ReadonlyArray<{ id: string; type?: string; data?: Record<string, unknown> }>,
): ResolvedCharacterAssets {
  const conns = (edges ?? [])
    .filter((e) => e.target === charNode.id && (e.targetHandle === "assets" || e.targetHandle === "in"))
    .sort((a, b) => a.source.localeCompare(b.source));
  if (conns.length === 0) return { injectedAssets: "", facetInjections: [] };
  const nodesById = new Map((nodes ?? []).map((n) => [n.id, n]));
  // Per-connection facet selection lives on the CONSUMER character's data.
  const charData = nodesById.get(charNode.id)?.data as Record<string, unknown> | undefined;
  const assetInjections =
    (charData?.assetInjections as Array<{ sourceNodeId: string; facet?: string }> | undefined) ?? [];
  const facetBySource = new Map(assetInjections.map((a) => [a.sourceNodeId, a.facet]));

  const frags: string[] = [];
  const facetInjections: CharacterFacetInjection[] = [];
  for (const conn of conns) {
    const source = nodesById.get(conn.source);
    if (!source || !source.type) continue;
    if (IDENTITY_TYPES.has(source.type)) {
      // Identity/character source → inject a chosen facet. The source's
      // canonical likeness (or user description) is the extraction input; skip
      // when it has no likeness yet (e.g. an ungenerated character).
      const d = source.data as Record<string, unknown> | undefined;
      const sourceText = (
        (d?.canonicalDescription as string) || (d?.description as string) || ""
      ).trim();
      if (!sourceText) continue;
      const facet = facetBySource.get(conn.source) ?? DEFAULT_CHARACTER_FACET;
      facetInjections.push({ sourceText, facet });
    } else if (isVisualPickerType(source.type)) {
      const hint = getParameterPromptHint({ type: source.type, data: source.data ?? {}, id: source.id });
      if (hint && hint.trim()) frags.push(hint.trim());
    } else if (TEXT_PRODUCER_TYPES.has(source.type) || DYNAMIC_PRODUCER_TYPES.has(source.type)) {
      const text = extractNodeOutput(source as WorkflowNode);
      if (text && text.trim()) frags.push(text.trim());
    }
  }
  return { injectedAssets: frags.join(", "), facetInjections };
}

/**
 * Map of `characterSlug → resolved element-injection fragment` for every
 * Character node wired into `consumerNodeId`. The fragment is the character
 * node's OWN Assets/Prompt wiring resolved via {@link resolveCharacterAssets}
 * (`injectedAssets` — held-prop / styling / text / pickers). Keyed by the
 * character's mention slug so it can be stamped onto the matching
 * `ConnectedReference` entries (which carry the same slug).
 *
 * This REPLACES the old flat `collectCinematographyHints` character fold, which
 * appended the fragment to the prompt BODY (the global tail). Routing it through
 * the per-character ref instead lets the shared `buildImagePrompt` /
 * `resolveVideoPromptMentions` weave it INTO that character's identity bullet.
 * Deduped per character node; merges when two nodes share a typed name (the
 * same character), never two unnamed nodes (each is its own "Character N").
 */
export function collectCharacterElementInjections(
  consumerNodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  rawEdges: ReadonlyArray<WorkflowEdge>,
): Map<string, string> {
  const edges = bypassTeleports(nodes, rawEdges);
  const bySlug = new Map<string, string>();
  const seen = new Set<string>();
  const names = wiredCharacterNamesOf(consumerNodeId, nodes, edges);
  for (const edge of edges) {
    if (edge.target !== consumerNodeId) continue;
    const srcNode = nodes.find((n) => n.id === edge.source);
    if (!srcNode || srcNode.type !== "character" || seen.has(srcNode.id)) continue;
    seen.add(srcNode.id);
    const injected = resolveCharacterAssets({ id: srcNode.id }, edges, nodes).injectedAssets.trim();
    if (!injected) continue;
    // Filed under the character's wired slug (the workflow run's rule too).
    const slug = wiredCharacterKey(names, srcNode.id, srcNode.data);
    const prev = bySlug.get(slug);
    bySlug.set(slug, prev ? `${prev}, ${injected}` : injected);
  }
  return bySlug;
}

/**
 * Stamp `elementInjection` onto every character `ConnectedReference` whose slug
 * has wired elements (see {@link collectCharacterElementInjections}). Non-
 * character refs and characters with no wired elements pass through unchanged.
 * The shared `buildImagePrompt` / `resolveVideoPromptMentions` then weave the
 * fragment INTO that character's identity bullet (not the prompt tail).
 */
export function stampElementInjections(
  refs: ReadonlyArray<ConnectedReference>,
  consumerNodeId: string,
  nodes: ReadonlyArray<WorkflowNode>,
  edges: ReadonlyArray<WorkflowEdge>,
): ConnectedReference[] {
  // "Inject Elements" off switch (config-panel Prompt Injection section).
  // Default is ON: only an explicit `injectElements === false` on the CONSUMER
  // node skips character-element stamping for this consumer.
  const consumer = nodes.find((n) => n.id === consumerNodeId);
  if ((consumer?.data as { injectElements?: boolean } | undefined)?.injectElements === false) {
    return refs as ConnectedReference[];
  }
  const bySlug = collectCharacterElementInjections(consumerNodeId, nodes, edges);
  if (bySlug.size === 0) return refs as ConnectedReference[];
  return refs.map((r) => {
    const inj = r.characterSlug ? bySlug.get(r.characterSlug) : undefined;
    return inj ? { ...r, elementInjection: inj } : r;
  });
}

/**
 * Follow the teleport chain to find the original non-teleport source node AND
 * the sourceHandle on the FIRST non-teleport edge feeding that node. The
 * caller-supplied edge to the teleport-send/receive uses generic "in"/"out"
 * handles, so consumers that need to discriminate between source-side
 * channels (e.g. selector's `picked` vs `rest`) must read the handle from
 * the source-side edge, not from the teleport edge.
 *
 * Returns `{ node, sourceHandle }` — `node` is the resolved origin (input
 * node if the chain terminates cleanly), and `sourceHandle` is the
 * sourceHandle of the last edge walked when its source is NOT a teleport
 * (i.e. the edge that connects the underlying producer to a teleport-send).
 * Returns `sourceHandle: undefined` when the chain is degenerate (no
 * upstream edges, or the origin node itself is a teleport with no input).
 */
function resolveTeleportOrigin(
  node: WorkflowNode,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): { node: WorkflowNode; sourceHandle: string | undefined } {
  let current = node
  let sourceSideHandle: string | undefined
  const visited = new Set<string>()
  while ((current.type === "teleport-send" || current.type === "teleport-receive") && !visited.has(current.id)) {
    visited.add(current.id)
    const inEdge = edges.find((e) => e.target === current.id)
    if (!inEdge) break
    const upstream = nodes.find((n) => n.id === inEdge.source)
    if (!upstream) break
    // Remember the sourceHandle of THIS edge — when the next iteration finds
    // `upstream` is non-teleport, this is the edge whose sourceHandle is the
    // real channel id (picked/rest/items/etc.), not the teleport-side
    // "in"/"out".
    sourceSideHandle = inEdge.sourceHandle ?? undefined
    current = upstream
  }
  return { node: current, sourceHandle: sourceSideHandle }
}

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
    const single = extractNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
    return single ? splitOrPassthrough(single) : null;
  }
  if (outputMode.startsWith("item:")) {
    const idx = parseInt(outputMode.split(":")[1], 10);
    if (allOutputs.length > 0) return splitOrPassthrough(allOutputs[idx] ?? allOutputs[0]);
    const single = extractNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
    return single ? splitOrPassthrough(single) : null;
  }
  if (outputMode === "last") {
    // "last" here = the source's currently *selected* result (activeResultIndex),
    // NOT the array tail. The word "last" inside range/list expressions DOES mean
    // the final array index — handled separately by resolveIndex/selectListItems.
    const single = extractNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
    return single ? splitOrPassthrough(single) : null;
  }
  if (outputMode === "each" || outputMode === "all") {
    const items = isStructured
      ? allOutputs
      : (allOutputs.length > 0
          ? allOutputs.flatMap((item) => splitByLoopDelimiter(item, columns))
          : ((): string[] => {
              const single = extractNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
              return single ? splitByLoopDelimiter(single, columns) : [];
            })());
    if (items.length > 0) return selectListItems(items, selector);
    return null;
  }
  const single = extractNodeOutput(upstream as WorkflowNode, edge.sourceHandle ?? undefined);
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

/**
 * Resolve a list of values flowing through `edge` from `upstreamNode`, applying
 * the edge's selector filter. Recurses into upstream loop/list so chained
 * filters compose. Falls back to delimiter-split when upstream has no list.
 */
function resolveUpstreamWithEdgeFilter(
  upstreamNode: WorkflowNode,
  edge: { sourceHandle?: string | null; data?: unknown },
  edges: ReadonlyArray<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }>,
  nodes: ReadonlyArray<{ id: string; type?: string; data: Record<string, unknown> }>,
  splitColumns: ReadonlyArray<{ id: string; handleId: string; type?: string; splitDelimiter?: string }> | undefined,
  keepEmpty: boolean,
  filling: ReadonlySet<string>,
): string[] | undefined {
  const edgeData = edge.data as Record<string, unknown> | undefined;
  const selector = edgeData as SelectorFields | undefined;
  const outputMode = edgeData?.outputMode as string | undefined;

  // Single-value edge modes short-circuit before list expansion so chained
  // list/loop columns don't silently fan back out. "last" = "Selected" (reads
  // activeResultIndex), "item" = pick a specific index. The word "last" inside
  // range/list expressions is handled separately by resolveIndex below.
  if (outputMode === "last") {
    const single = extractNodeOutput(upstreamNode, edge.sourceHandle ?? undefined);
    return single ? [single.trim()] : undefined;
  }
  if (outputMode === "item" || outputMode?.startsWith("item:")) {
    const raw = upstreamNode.type === "list"
      ? resolveLoopColumnValues(
          { id: upstreamNode.id, data: upstreamNode.data as Record<string, unknown> },
          edge.sourceHandle ?? undefined,
          edges,
          nodes,
          false,
          filling,
        )
      : (extractNodeOutputAsList(upstreamNode, edge.sourceHandle ?? undefined) ?? []);
    if (raw.length === 0) {
      const single = extractNodeOutput(upstreamNode, edge.sourceHandle ?? undefined);
      return single ? [single.trim()] : undefined;
    }
    let idx = 0;
    if (outputMode === "item") {
      const itemIndex = edgeData?.itemIndex as string | undefined;
      idx = resolveIndex(itemIndex ?? "1", raw.length);
    } else {
      idx = parseInt(outputMode.split(":")[1], 10);
    }
    const picked = raw[idx] ?? raw[0];
    return picked ? [picked.trim()] : undefined;
  }

  let upstreamVals: string[] | undefined;
  if (upstreamNode.type === "list") {
    upstreamVals = resolveLoopColumnValues(
      { id: upstreamNode.id, data: upstreamNode.data as Record<string, unknown> },
      edge.sourceHandle ?? undefined,
      edges,
      nodes,
      keepEmpty,
      filling,
    );
  } else {
    upstreamVals = columnListOf(upstreamNode, edge.sourceHandle, keepEmpty);
  }

  if (upstreamVals && upstreamVals.length > 0) {
    const filtered = selectListItems(upstreamVals, selector);
    if (filtered.length > 0) return filtered.map((v) => v.trim());
  }

  const upstreamOutput = extractNodeOutput(upstreamNode, edge.sourceHandle ?? undefined);
  if (upstreamOutput) {
    return splitByLoopDelimiter(upstreamOutput, splitColumns).map((v) => v.trim());
  }
  return undefined;
}

/** Resolve raw values for a loop column: per-column connected edge -> legacy "in" edge -> manual rows.
 *
 *  `keepEmpty` (fan-out callers) returns the column ROW-ALIGNED: an empty cell
 *  stays in place as "" instead of pulling the rows below it up, so two columns
 *  of one table still pair by row. A row that is blank in EVERY column is not a
 *  row. Every other caller keeps the compact "values that exist" list.
 *
 *  `filling` are the columns that wait for this one: one that its own wires lead
 *  back to (Lists that fill each other) brings no list. */
export function resolveLoopColumnValues(
  loopNode: { id: string; data: Record<string, unknown> },
  sourceHandle: string | undefined,
  edges: ReadonlyArray<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }>,
  nodes: ReadonlyArray<{ id: string; type?: string; data: Record<string, unknown> }>,
  keepEmpty = false,
  filling: ReadonlySet<string> = new Set(),
): string[] {
  const column = `${loopNode.id} ${sourceHandle}`;
  if (filling.has(column)) return [];
  const waiting = new Set([...filling, column]);
  const loopData = loopNode.data as LoopNodeData;
  const cols = loopData.columns ?? [];
  const colIndex = cols.findIndex((c) => c.handleId === sourceHandle);
  const col = colIndex >= 0 ? cols[colIndex] : undefined;

  // 1. Per-column connected edge
  if (col) {
    const targetHandle = loopColInputHandle(col.handleId);
    const colInEdge = edges.find(
      (e) => e.target === loopNode.id && e.targetHandle === targetHandle,
    );
    if (colInEdge) {
      const upstreamNode = nodes.find((n) => n.id === colInEdge.source);
      if (upstreamNode) {
        const result = resolveUpstreamWithEdgeFilter(
          upstreamNode as WorkflowNode,
          colInEdge,
          edges,
          nodes,
          loopData.columns,
          keepEmpty,
          waiting,
        );
        if (result) return result;
      }
    }
  }

  // 2. Legacy "in" handle
  const loopInEdges = edges.filter(
    (e) => e.target === loopNode.id && e.targetHandle === "in",
  );
  if (loopInEdges.length > 0) {
    const upstreamNode = nodes.find((n) => n.id === loopInEdges[0].source);
    if (upstreamNode) {
      const result = resolveUpstreamWithEdgeFilter(
        upstreamNode as WorkflowNode,
        loopInEdges[0],
        edges,
        nodes,
        loopData.columns,
        false,
        waiting,
      );
      if (result) return result;
    }
  }

  // 3. Manual rows (only when a column was matched)
  if (colIndex >= 0) {
    if (keepEmpty) {
      const aligned = liveRowColumn(savedListRows(loopData.rows), colIndex);
      return aligned.some((v) => v.length > 0) ? aligned : [];
    }
    return savedListRows(loopData.rows).map((row) => row[colIndex]).filter((v) => v?.trim());
  }

  return [];
}

/** Node types whose edges default to "each" output mode (fan-out).
 *  Aliased from the shared FAN_OUT_EACH_TYPES single source of truth (was a
 *  hand-maintained duplicate that the backend copy had drifted from). */
const DEFAULT_EACH_TYPES = FAN_OUT_EACH_TYPES;

/** Node types that accept multiple audio inputs (accumulate to audioUrls array).
 *  "assemble-narrated-video" reuses this ordered accumulator for its `audio`
 *  target handle — execute-node.ts index-pairs it against MULTI_VIDEO_INPUT_TYPES'
 *  videoUrls (block i = videoUrls[i] + audioUrls[i], trailing video-only blocks
 *  are valid when audioUrls is shorter). */
const MULTI_AUDIO_INPUT_TYPES = new Set(["mix-audio", "combine-audio", "assemble-narrated-video"]);

/** Suno Separate's output handle → the node-data field it carries (old spellings included). */
const SUNO_SEPARATE_FIELD_BY_HANDLE: ReadonlyMap<string, string> = new Map([
  ["vocals", "vocalUrl"], ["vocal", "vocalUrl"], ["vocal-out", "vocalUrl"],
  ["instrumental", "instrumentalUrl"], ["instrumental-out", "instrumentalUrl"],
  ["isolated", "isolatedUrl"], ["without", "withoutUrl"],
]);

/** Node types that accept multiple video inputs (accumulate to videoUrls array).
 *  Single source of truth for the video-accumulation branches below — mirrors
 *  MULTI_AUDIO_INPUT_TYPES so combine-videos (unordered "in" handle) and
 *  assemble-narrated-video (ordered "video" handle, paired against audioUrls
 *  above) share the same routing instead of drifting per-site hardcoded checks. */
const MULTI_VIDEO_INPUT_TYPES = new Set(["combine-videos", "assemble-narrated-video"]);

/** Consumers that take an incoming plain image as a REFERENCE (accumulated
 *  into referenceImageUrls[]) rather than as the single subject imageUrl —
 *  the same set the per-source image branches below spell out inline. Used by
 *  lane-routed aggregate sources (group / collect). Mirrors the backend
 *  input-resolver.ts IMAGE_REFERENCE_TARGET_TYPES. */
const IMAGE_REFERENCE_TARGET_TYPES = new Set([
  "generate-image",
  "reference-board",
  "edit-image",
  "image-to-image",
  "modify-image",
  "video-to-video",
  "switchx",
]);

/** The nodes that generate a video, which take reference clips and sounds. */
const VIDEO_GENERATION_TYPES: ReadonlySet<string> = new Set(["generate-video", "generate-video-pro", "image-to-video", "text-to-video"]);

const REFERENCE_HANDLE_MAP: Record<string, "referenceImageUrls" | "referenceVideoUrls" | "referenceAudioUrls"> = {
  // Legacy / i2v single-name handle ids (kept for un-migrated workflows)
  "references": "referenceImageUrls",
  "reference-videos": "referenceVideoUrls",
  "reference-audio": "referenceAudioUrls",
  // New canonical typed-handle ids (Generate Video — Task 6.1). Share the
  // resolved-input keys with the legacy ids so downstream consumers don't
  // fork. Mirrors backend REFERENCE_HANDLE_MAP in input-resolver.ts.
  "imageReferences": "referenceImageUrls",
  "videoReferences": "referenceVideoUrls",
  "audioReferences": "referenceAudioUrls",
  // Generate Image's and Modify Image's one video reference (decided 2026-12-23).
  "videoReference": "referenceVideoUrls",
};

/** VIDEO_OUTPUT_NODE_TYPES — used for kieTaskId passthrough.
 *
 * Derived from the shared VIDEO_PRODUCER_TYPES single source of truth (mirrors
 * the backend input-resolver) so a new video producer can never silently drift
 * out of the frontend resolver again. upload-video / youtube-video are handled
 * by their own dedicated source branch above, so they're excluded here. */
export const VIDEO_OUTPUT_NODE_TYPES = new Set(
  [...VIDEO_PRODUCER_TYPES].filter(
    (t) => t !== "upload-video" && t !== "youtube-video",
  ),
);

/** Resolved inputs from upstream node outputs — shared return type for resolveNodeInputs */
/** A use-case node's recordings (`useCaseMedia`), music bed (`useCaseMusic`), intro card
 *  (`useCaseIntroCard`) and master audio (`useCaseMasterAudio`) — use-case-io.ts;
 *  a node unit's JSON and many-wire inputs (`unitInputs`) — unit-inputs.ts. */
export interface FrontendResolvedInputs extends UseCaseResolvedInputs, UnitResolvedInputs {
  /** Slideshow: transition pick from a wired transition PARAMETER node
   *  (value routing — the suno-voice personaId precedent). */
  transition?: string;
  prompt?: string;
  /** Negative prompt wired via the `negative` typed handle (Generate Video).
   *  Without this, text-prompt sources wired to the Negative handle silently
   *  fall into `inputs.prompt` (positive slot). Mirrors backend
   *  FrontendResolvedInputs.negativePrompt added in Task 3.2. */
  negativePrompt?: string;
  imageUrl?: string;
  videoUrl?: string;
  /** Mask Composite: the video wired into its `background` handle (the
   *  foreground rides `videoUrl`, the mask `maskUrl`). Mirrors the backend
   *  ResolvedInputs.backgroundVideoUrl. */
  backgroundVideoUrl?: string;
  faceImageUrl?: string;
  videoUrls?: string[];
  videoUrlsWithSourceIds?: Array<{ nodeId: string; url: string }>;
  /** Images accumulated from every upstream image producer (image-collage). */
  imageUrls?: string[];
  /** Lockstep sibling of imageUrls with the contributing source node id —
   *  lets execute-node align the collage's per-source size hints
   *  (imageSizeBySource) into the wire's index-aligned imageSizes array.
   *  Mirrors videoUrlsWithSourceIds / backend ResolvedInputs. */
  imageUrlsWithSourceIds?: Array<{ nodeId: string; url: string }>;
  /** Image Overlay: overlay image URLs keyed by HANDLE index — overlay → [0],
   *  overlay2 → [1], … overlay12 → [11]. Sparse when a middle handle is unwired.
   *  Mirrors backend ResolvedInputs.overlayImageUrls. */
  overlayImageUrls?: (string | undefined)[];
  /** Text wired into an image-overlay node's "qrText" handle. Mirrors backend ResolvedInputs.overlayQrText. */
  overlayQrText?: string;
  /** Video Overlay's JSON layer-plan input — read by the assembly (plan layers first). Mirrors backend ResolvedInputs.layerPlan. */
  layerPlan?: string;
  /** Video Overlay: the 1-based layer slots whose wired source is a video (the
   *  assembly's `wiredVideoSlots`), sorted; absent when every wired layer is an
   *  image. Mirrors backend ResolvedInputs.overlayVideoSlots. */
  overlayVideoSlots?: number[];
  audioUrl?: string;
  audioUrl2?: string;
  audioUrls?: string[];
  audioUrlsWithSourceIds?: Array<{ nodeId: string; url: string }>;
  audioSources?: {
    url: string;
    sourceNodeId: string;
    sourceType?: "audio" | "video";
  }[];
  /** Replace Audio: every music source wired into its `music` handle (an audio,
   *  or a video whose sound is used), in edge order. Its body takes exactly one
   *  (`replaceAudioNodeBody`, @nodaro/render-rules), so a second one is refused
   *  rather than dropped. */
  musicUrls?: string[];
  referenceImageUrls?: string[];
  /** The part of `referenceImageUrls` that arrived through an Image References
   *  handle (`imageReferences` / `references`), in edge order — without the
   *  images a wired asset adds. A `keyframes` model takes exactly these as its
   *  in-between frames. Mirrors backend ResolvedInputs. */
  imageReferenceHandleUrls?: string[];
  referenceVideoUrls?: string[];
  referenceAudioUrls?: string[];
  /** Singular reference image, used by image-critic which takes a single
   *  reference via the "reference" target handle (distinct from the
   *  multi-reference array used by image-to-image, etc.). */
  referenceImageUrl?: string;
  /** Multi-media payload for social carousel posts — accumulated by
   *  resolveNodeInputs when target.data.action === "post-carousel". */
  mediaItems?: Array<{ type: "photo" | "video"; url: string }>;
  /** Cinematic-avatar reference inputs — one upstream producer per handle,
   *  wired via the `ref-video` / `ref-audio` / `ref-image` target handles.
   *  Kept distinct from videoUrl/audioUrl/imageUrl so a cinematic node's
   *  reference wires never collide with a generic media input slot. Matches
   *  the backend FrontendResolvedInputs refVideoUrl/refAudioUrl/refImageUrl. */
  refVideoUrl?: string;
  refAudioUrl?: string;
  refImageUrl?: string;
  /** Verbatim spoken script for the ai-avatar node — wired via the `script` handle. */
  script?: string;
  scriptData?: unknown;
  dialogueLines?: Array<{ speaker: string; text: string; emotion?: string }>;
  scriptCharacters?: Array<{ name: string; description: string; mood?: string; action?: string; position?: string }>;
  scriptLocations?: Array<{ name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }>;
  sunoTrackId?: string;
  sunoTaskId?: string;
  /**
   * Suno Convert to WAV, wired from a Suno Separate stem that has no Suno ids
   * to convert by: Demucs made the separation, or it kept none. The Run refuses
   * on it, as the server's payload does, and never converts ids typed into the node.
   */
  sunoStemUnavailable?: "demucs" | "no-ids";
  /** Custom Suno voice persona id wired from an upstream suno-voice node. */
  personaId?: string;
  /** Persona kind, defaults to "voice_persona" when personaId is set. */
  personaModel?: string;
  uploadUrl?: string;
  startFrameUrl?: string;
  endFrameUrl?: string;
  maskUrl?: string;
  kieTaskId?: string;
  componentInputMap?: Record<string, string>;
  systemPrompt?: string;
  inputAssets?: Array<{ nodeId: string; url: string; type: "video" | "image" | "audio" }>;
  /** When a character upstream has injectIdentityInPrompts enabled AND has a
   *  characterDbId, the resolver sets this to true. The downstream executor
   *  (execute-node.ts) then forwards injectCharacterContext + attachToCharacterId
   *  on the API call, and the backend route appends canonical_description to
   *  the prompt. Only meaningful for generate-image / image-to-image /
   *  image-to-video targets. */
  injectCharacterContext?: boolean;
  attachToCharacterId?: string;
  /** Reference Sheet node — carries the connected upstream entity's kind + DB id
   *  so the executor can call POST /v1/reference-sheet in entity mode. NOT a
   *  standard graph output (a sheet composes from the entity's stored panels,
   *  not from a single wired image URL). Generalizes the attachToCharacterId
   *  precedent across all three composable entity kinds. Mirror of backend
   *  ResolvedInputs.entityKind / entityDbId. */
  entityKind?: EntityKind;
  entityDbId?: string;
  /** The upstream analysis wired into video-audit's `analysis` target — the
   *  canonical VideoAnalysisResult OBJECT (not the stringified form every other
   *  consumer gets), because the audit route forwards it verbatim to the
   *  plugin's schema. Left `undefined` when nothing is wired: presence is what
   *  picks the credit family (wired → `video-audit`, absent → the pricier
   *  `video-audit:auto`, where the node runs its own fast analysis first), so
   *  it must never be coerced to null/{}. */
  analysis?: unknown;
  /** apply-edl: the EDL (stringified json) wired into the required `edl`
   *  handle; the optional Transcript (stringified json) wired into `transcript`;
   *  and positional `EdlSource.url` overrides wired into `sources`. Mirror of
   *  backend ResolvedInputs.edl / transcript / sources. */
  edl?: string;
  transcript?: string;
  /** speaker-view (P3.9): Speaker Frames' face-track descriptor on `tracks`
   *  (stringified json; "" when the wire is there but Speaker Frames has no
   *  output) and the corrections its node holds (P3-18 (a)).
   *  Mirror of backend ResolvedInputs.tracks / trackAssignments. */
  tracks?: string;
  trackAssignments?: unknown;
  /** camera-switch: a Speaker Map result wired into `speakerMap` ("" when the
   *  wire is there but its upstream produced nothing). Mirror of backend
   *  ResolvedInputs.speakerMapResult. */
  speakerMapResult?: string;
  /** add-captions: a wired CaptionPlan (stringified json). Wins over text, segments and transcript.
   *  Mirrors backend ResolvedInputs.captionPlan. */
  captionPlan?: string;
  /** UGC Cards' `notes` input: each clip's warnings and real length. Mirrors backend ResolvedInputs.clipNotes. */
  clipNotes?: ClipNote[];
  /** A UGC node's inputs, by target handle: each edge's resolved value; `pickers` (UGC Creator's
   *  look) is `{ [pickerType]: its own set fields }`. Mirrors backend ResolvedInputs.ugc. */
  ugc?: Record<string, unknown>;
  sources?: string[];
  /** edit-plan: the optional silence-ranges (stringified json) wired into the
   *  `silence` handle, and the wired media sources (node id + url + kind) from
   *  the `sources` handle. Mirror of backend ResolvedInputs.silence /
   *  editPlanSources. */
  silence?: string;
  editPlanSources?: Array<{ nodeId: string; url: string; kind: "video" | "audio"; duration?: number; label?: string }>;
  /** edit-plan: audio-sync's result (stringified json) from the `offsets`
   *  handle. Mirror of backend ResolvedInputs.editPlanOffsets. */
  editPlanOffsets?: string;
  /** edit-plan: the node the transcript was made from, when the canvas shows
   *  it. Mirror of backend ResolvedInputs.editPlanTranscriptOrigin. */
  editPlanTranscriptOrigin?: string;
  /** audio-sync: the recordings wired into the `sources` handle, in wire
   *  order, each with its source NODE id (the result's `sourceId`). Mirror of
   *  backend ResolvedInputs.audioSyncSources. */
  audioSyncSources?: Array<{ nodeId: string; url: string }>;
  /** Fan-in input list — populated by the resolver for reduce-style targets.
   *  Carries the full upstream list (or `[singleOutput]` when upstream wasn't
   *  fanned out) so the reduce strategy can fold it into a single value.
   *  Mirror of backend FrontendResolvedInputs.inputs. */
  inputs?: string[];
  /** content-recipe: the post's own link from a wire into the `link` handle —
   *  a Video URL node's PAGE link (never its downloaded file) or a text node's
   *  text. Mirror of backend ResolvedInputs.sourceLink (named so it is not
   *  read as a media URL slot). */
  sourceLink?: string;
  /** video-analysis: a post's link from a TEXT output wired into the `video`
   *  handle (the Telegram Account Trigger's Video link, a Text node). Read
   *  like the node's own link field, and before it; a wired video file still
   *  wins over both. Mirror of backend ResolvedInputs.videoPageUrl. */
  videoPageUrl?: string;
  /** video-analysis: the wired Social Search post's video link has expired,
   *  so there is nothing to analyze until the search runs again. Mirror of
   *  backend ResolvedInputs.socialPostVideoExpired. */
  socialPostVideoExpired?: boolean;
  /** video-analysis: the wired Social Search post is an image or a text post.
   *  Mirror of backend ResolvedInputs.socialPostNoVideo. */
  socialPostNoVideo?: boolean;
}

/** Append an asset to the manual-edit inputAssets accumulator. */
function appendManualEditAsset(inputs: FrontendResolvedInputs, nodeId: string, url: string, type: "video" | "image" | "audio"): void {
  inputs.inputAssets = [...(inputs.inputAssets ?? []), { nodeId, url, type }]
}

/**
 * The fields a picker node sets, by its catalog: the value field and every
 * dimension's field — and beside the Person catalog's age, the literal age in
 * years an `age-custom` pick reads (`SUBJECT_CUSTOM_AGE_KEY`), which a sampled
 * creator's adult floor reads too. Undefined for a node with no catalog.
 * Mirrors the backend input-resolver; the two resolvers' tests pin the same
 * records.
 */
function pickerFieldsOf(type: string): readonly string[] | undefined {
  const catalog = PICKER_CATALOGS.find((c) => c.nodeType === type);
  if (!catalog) return undefined;
  const fields = [...(catalog.valueField ? [catalog.valueField] : []), ...(catalog.dimensions ?? []).map((d) => d.field)];
  return fields.includes(PERSON_FIELD_BY_DIMENSION.age) ? [...fields, SUBJECT_CUSTOM_AGE_KEY] : fields;
}

/** A picker node's own set fields: the fields its catalog names, an empty value (blank, none, an empty list) dropped. */
function pickerOwnFields(data: Readonly<Record<string, unknown>>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.flatMap((field) => {
    const value = data[field];
    const empty = value === undefined || value === null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);
    return empty ? [] : [[field, value] as const];
  }));
}

/**
 * The node a wire is routed as. A pip that emits a plain medium although its
 * node is no producer of it (`OUTPUT_PIP_EFFECTIVE_TYPES`: UGC Creator's
 * `image`, the UGC text pips) routes as the producer it behaves as — the type
 * the connection validator judged the wire by — so it reaches every input it
 * connects to. Its value was read from the node itself. A node unit's image
 * pip (the pip the wire leaves; an edge naming none reads its first output)
 * routes as an Upload Image — every image input takes it as it takes one, a
 * list pip's item included. Every other wire routes as its node. Mirrors the
 * backend input-resolver.
 */
function routedAs(node: WorkflowNode, sourceHandle: string | null | undefined): WorkflowNode {
  const unit = unitDefinitionOf(node.type);
  const type = unit && unitPipIsImage(unit, sourceHandle) ? "upload-image" : outputPipSourceType(node.type, sourceHandle);
  return type === node.type ? node : ({ ...node, type } as WorkflowNode);
}

/**
 * A social post set to post a carousel: a Bundle wire into it makes each item a
 * media item (`mediaItems`), its own Bundle branch. Mirrors the backend
 * input-resolver's carousel branch.
 */
function isCarouselPostTarget(node: WorkflowNode): boolean {
  return SOCIAL_POST_NODE_TYPES.has(node.type ?? "") && (node.data as Record<string, unknown> | undefined)?.action === "post-carousel";
}

/**
 * A Bundle wire from a node unit's list pip hands on EVERY item it selects, each
 * as its own wire in order (`item:<i>`), so each lands where an image wire into
 * that input lands — never one joined string. Every other wire, and a list pip
 * holding nothing, stays as it is. So does a Bundle into a target whose own
 * Bundle branch the backend input-resolver runs ahead of its per-item one: a
 * fan-in input folds the whole list, a carousel post makes each item a media
 * item (isCarouselPostTarget).
 */
function expandUnitListBundles(
  incoming: WorkflowEdge[],
  nodes: ReadonlyArray<WorkflowNode>,
  target: WorkflowNode,
): WorkflowEdge[] {
  return incoming.flatMap((edge) => {
    const edgeData = edge.data as Record<string, unknown> | undefined;
    if (edgeData?.outputMode !== "all" || isFanInEdge(target.type, edge.targetHandle) || isCarouselPostTarget(target)) return [edge];
    const src = nodes.find((n) => n.id === edge.source);
    const unit = src ? unitDefinitionOf(src.type) : undefined;
    if (!src || !unit || unitOutputPip(unit, edge.sourceHandle)?.list !== true) return [edge];
    const items = unitSourceListOf(src, edge.sourceHandle)?.items ?? [];
    if (items.length === 0) return [edge];
    const picked = selectListItems(items.map((_, i) => String(i)), edgeData as SelectorFields | undefined);
    return picked.map((i) => ({ ...edge, data: { ...edgeData, outputMode: `item:${i}` } }) as WorkflowEdge);
  });
}

/**
 * Route audio to suno-mashup's two songs (audioUrl + audioUrl2) by the pip the
 * wire enters, whatever order the wires were made in: the Vocals choice "Song
 * 1's words" names the pip. A wire on neither (an older graph) fills the first
 * free song, as before. Mirrors the server's `routeAudioOutput`.
 */
function routeSunoMashupAudio(inputs: FrontendResolvedInputs, output: string, targetHandle?: string | null): void {
  if (targetHandle === "audio2") {
    inputs.audioUrl2 = output;
  } else if (targetHandle === "audio1" || !inputs.audioUrl) {
    inputs.audioUrl = output;
  } else {
    inputs.audioUrl2 = output;
  }
}

/**
 * Inject a location upstream's image reference into the consumer's `referenceImageUrls`.
 *
 * Mirrors the character injection pattern at the upstream-routing call-site below.
 * Behavior:
 *  - If the consumer's `fieldMappings` selects a specific variant of this location
 *    (e.g. `lighting[0]`, `weather[2]`), resolve that bucket's entry by index and
 *    use its `url`.
 *  - Otherwise (no mapping, malformed mapping, or out-of-range index), fall back
 *    to the location's `sourceImageUrl` (the canonical anchor image).
 *  - When neither produces a URL, the helper is a no-op — keeps the
 *    referenceImageUrls list stable for callers.
 *
 * `consumerFieldKey` is the key in `consumerFieldMappings` that holds the
 * bucket-path string. Callers default it to `"locationRef"` (the consumer
 * input-handle id) which is the natural pairing for the location ref handle.
 *
 * The plan's spec uses `"lighting[0]"` style string paths. The current
 * `FieldMappings` type is `Record<string, { sourceNodeId: string }>`, so this
 * helper accepts the more general `unknown` shape and discriminates at runtime
 * — when the field-mappings UI extension lands, the same helper accepts it
 * without changes.
 */
function injectLocationContext(
  inputs: FrontendResolvedInputs,
  srcNode: WorkflowNode,
  consumerFieldMappings: Readonly<Record<string, unknown>> | undefined,
  consumerFieldKey: string,
): void {
  const data = srcNode.data as Record<string, unknown>;

  let urlToInject: string | undefined = typeof data.sourceImageUrl === "string" && data.sourceImageUrl.length > 0
    ? data.sourceImageUrl
    : undefined;

  const mapping = consumerFieldMappings?.[consumerFieldKey];
  if (mapping && typeof mapping === "string") {
    const match = mapping.match(/^(\w+)\[(\d+)\]$/);
    if (match) {
      const bucket = match[1];
      const idx = parseInt(match[2], 10);
      const arr = data[bucket];
      if (Array.isArray(arr)) {
        const entry = arr[idx] as { url?: unknown } | undefined;
        if (entry && typeof entry.url === "string" && entry.url.length > 0) {
          urlToInject = entry.url;
        }
      }
    }
  }

  if (urlToInject) {
    inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), urlToInject];
  }
}

/** Targets whose wired entity (Character / Face / Object / Creature / Location)
 *  is the node's SUBJECT — it lands in `imageUrl` — rather than one more
 *  reference image (`referenceImageUrls`, every other target). Legacy rows ∪
 *  every node unit declaring the "input:entity-subject" capability
 *  (tools/units/capabilities.mjs), so a migrated node is never named here.
 *  The server's twin is `ENTITY_SUBJECT_TARGET_TYPES` in
 *  backend/src/services/workflow-engine/input-resolver.ts, composed from the
 *  same capability. */
export const ENTITY_SUBJECT_TARGET_TYPES: ReadonlySet<string> = composeSet(
  "ENTITY_SUBJECT_TARGET_TYPES",
  new Set<string>(["lip-sync", "speech-to-video", "motion-transfer", "ai-avatar", "still-to-video"]),
  unitsWith(UNIT_NODE_DEFINITIONS, "input:entity-subject"),
)

// Node types that produce a Suno track/task ID for downstream passthrough:
// `SUNO_TRACK_SOURCE_TYPES` from @nodaro/shared — one set with the orchestrator
// resolver and the config panels' "Inherited" hint (#819).

/** Node types whose primary output is an image URL — used to route media into
 *  llm-chat reference arrays. Names must match SceneNodeType in types/nodes.ts.
 *  No node unit is listed: a unit's image pip reaches this routing as an
 *  "upload-image" (routedAs), while its other pips — a JSON output beside the
 *  image — keep their own lane rather than land among the reference images. */
const LLM_REF_IMAGE_NODE_TYPES = new Set<string>([
  "generate-image", "reference-board", "modify-image", "upscale-image", "remove-background",
  "upload-image", "extract-frame", "generate-mask", "paint-mask",
]);
/** Node types whose primary output is a video URL — used to route media into
 *  llm-chat reference arrays: every video producer (@nodaro/shared), plus the
 *  composition renderers whose output reaches this routing as a rendered video. */
const LLM_REF_VIDEO_NODE_TYPES: ReadonlySet<string> = new Set<string>([
  ...VIDEO_PRODUCER_TYPES,
  "after-effects", "motion-graphics", "video-composer",
]);
/** Node types whose primary output is an audio URL. */
const LLM_REF_AUDIO_NODE_TYPES = new Set<string>([
  "generate-music", "text-to-speech", "text-to-audio",
  "voice-changer", "voice-changer-pro", "voice-design", "voice-remix", "dubbing",
  "trim-audio", "combine-audio", "mix-audio", "audio-fx", "audio-isolation",
  "text-to-dialogue",
  "suno-generate", "suno-cover", "suno-extend", "suno-separate",
  "audio-separation",
  "suno-mashup", "suno-replace-section", "suno-add-instrumental",
  "suno-add-vocals", "suno-convert-wav", "suno-upload-extend",
  "upload-audio", "extract-audio",
]);

function nodeOutputKind(nodeType: string | undefined): "image" | "video" | "audio" | null {
  if (!nodeType) return null;
  if (LLM_REF_IMAGE_NODE_TYPES.has(nodeType)) return "image";
  if (LLM_REF_VIDEO_NODE_TYPES.has(nodeType)) return "video";
  if (LLM_REF_AUDIO_NODE_TYPES.has(nodeType)) return "audio";
  return null;
}

export function extractNodeOutputAsList(
  node: WorkflowNode,
  sourceHandle?: string,
): string[] | undefined {
  // Group + Collect: lazy bucket computation, handle-aware.
  if (node.type === "group" || node.type === "collect") {
    const { nodes, edges } = runGraph();
    const buckets = node.type === "group"
      ? computeGroupBuckets(node, nodes)
      : computeCollectBuckets(node, nodes, edges);
    const requestedType = parseGroupHandle(sourceHandle);
    return requestedType ? buckets[requestedType] : undefined;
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

/**
 * Check if a node receives list input from any "each" source — the driving
 * items only (what every count / badge / legacy caller reads). See
 * `getListFanOutForNode` for the rows and the driving handle.
 */
export function getListInputForNode(
  node: WorkflowNode,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): string[] | undefined {
  return getListFanOutForNode(node, nodes, edges)?.items;
}

/**
 * The fan-out a node receives: the driving items, the ROW each came from, and
 * the handle the driving list is wired to (see `@nodaro/shared` fan-out-rows).
 *
 * The LONGEST "each" source is the primary (unchanged — shorter sources of
 * another length keep wrapping around per iteration). Nothing depends on the
 * order the wires were drawn in: among the lists that share the primary's rows —
 * two columns of one table — the one that feeds the prompt drives (its item is
 * what becomes the per-row prompt), and a row runs when any of them has a value
 * in it. Mirrors backend input-resolver.ts.
 */
export function getListFanOutForNode(
  node: WorkflowNode,
  nodes: WorkflowNode[],
  rawEdges: WorkflowEdge[],
): ListFanOut | undefined {
  // A Teleport pair passes on exactly what entered it: read every wire leaving
  // a Receive as the wire leaving the node feeding its Send (@nodaro/render-rules
  // teleport-bypass.ts — the orchestrator applies the same at graph load).
  const edges = bypassTeleports(nodes, rawEdges);

  // Fan-in targets (reduce) consume the upstream list — they are NOT fanned
  // out themselves. Returning undefined here prevents executeNodeForList from
  // running N redundant POST /v1/reduce calls (each charging credits) when a
  // user wires List → Reduce directly without an intermediate fanned-out
  // node. Mirrors backend input-resolver.ts FAN_IN_NODE_TYPES early-return.
  if (isFanInNodeType(node.type)) return undefined;

  const incomingEdges = edges.filter((e) => e.target === node.id && e.targetHandle !== VARIABLES_HANDLE_ID);

  // Every "each" list that could fan this node out, in wire order. A list
  // qualifies on the values it HOLDS (>1), not on its row count — an empty cell
  // is a row, but nothing runs for it.
  const candidates: FanOutCandidate[] = [];
  const consider = (edge: WorkflowEdge, aligned: readonly string[]): void => {
    if (compactWithRows(aligned).items.length > 1) candidates.push({ targetHandle: edge.targetHandle, aligned });
  };

  for (const edge of incomingEdges) {
    const sourceNode = nodes.find((n) => n.id === edge.source);
    if (!sourceNode) continue;

    // generate-script "images" handle → list of imagePrompts
    if (sourceNode.type === "generate-script" && edge.sourceHandle === "images") {
      const scenePrompts = scenePromptsOf(sourceNode);
      if (scenePrompts.length > 1) {
        consider(edge, selectListItems(scenePrompts, edge.data as SelectorFields | undefined));
        continue;
      }
    }

    // Generate Text (llm-chat) "items" handle → ===NEXT===-split list (fan-out).
    // This handle is NOT in DEFAULT_EACH_TYPES (so it would otherwise resolve to
    // "last" and be skipped) and the generic branch below ignores the source
    // handle — so it must be resolved here, handle-aware. The default/`text`
    // handle is left to the generic branch, where llm-chat is treated as a
    // scalar source (no fan-out). Honors the edge's range/list selector.
    if (sourceNode.type === "llm-chat" && edge.sourceHandle === "items") {
      const edgeData = edge.data as Record<string, unknown> | undefined;
      const loopEdgeMode = edgeData?.outputMode as string | undefined;
      // item/last/item:N pick a single value — no fan-out (matches loop/list).
      if (loopEdgeMode === "item" || loopEdgeMode === "last" || loopEdgeMode?.startsWith("item:")) {
        continue;
      }
      const raw = extractNodeOutputAsList(sourceNode, "items");
      if (raw && raw.length > 0) consider(edge, selectListItems(raw, edgeData as SelectorFields | undefined));
      continue;
    }

    if (sourceNode.type === "list") {
      const edgeData = edge.data as Record<string, unknown> | undefined;
      const loopEdgeMode = edgeData?.outputMode as string | undefined;
      // Only fan-out for "each" mode (default for list) — item/last/all produce single values.
      // ("all" was missing from this gate: a Bundle wire ran the node once per row
      // here, while the backend — which gates on `!== "each"` — ran it once.)
      if (loopEdgeMode === "item" || loopEdgeMode === "last" || loopEdgeMode === "all" || loopEdgeMode?.startsWith("item:")) {
        continue;
      }
      // Row-aligned (keepEmpty): an empty cell is a hole, not a missing row.
      const raw = resolveLoopColumnValues(sourceNode, edge.sourceHandle ?? undefined, edges, nodes, true);
      consider(edge, selectListItems(raw, edgeData as SelectorFields | undefined));
      continue;
    }

    // Check outputMode from edge data — only fan-out if mode is "each"
    const edgeOutputMode = (edge.data as Record<string, unknown> | undefined)?.outputMode as string | undefined;
    const outputMode = edgeOutputMode ?? defaultEdgeOutputMode(sourceNode.type, edge.sourceHandle);
    if (outputMode !== "each") continue;

    const edgeData = edge.data as Record<string, unknown> | undefined;
    // Pass sourceHandle so selector's picked vs rest channel is honored. A source
    // that publishes a row-aligned twin (Extract Field) is read through it, so
    // its holes keep the rows of a sibling list in place.
    const rawList = alignedListOf(sourceNode) ?? extractNodeOutputAsList(sourceNode, edge.sourceHandle ?? undefined);
    if (!rawList || rawList.length < 1) continue;
    consider(edge, selectListItems(rawList, edgeData as SelectorFields | undefined));
  }

  // The shared resolver picks the primary (the list holding the most values,
  // first among equals) and settles it with the lists that share its rows, so
  // the wire order decides neither which list supplies the prompt nor which
  // rows run — and the backend orchestrator applies the very same rule.
  const direct = resolveListFanOut(candidates, node.type);
  if (direct) return direct;

  // Transitive fan-out: text-prompt whose upstream is a list-like node
  let longest: ListFanOut | undefined;
  for (const edge of incomingEdges) {
    const sourceNode = nodes.find((n) => n.id === edge.source);
    if (!sourceNode || sourceNode.type !== "text-prompt") continue;

    const sourceIncoming = edges.filter((e) => e.target === sourceNode.id);
    for (const srcEdge of sourceIncoming) {
      const listNode = nodes.find((n) => n.id === srcEdge.source);
      if (!listNode || !DEFAULT_EACH_TYPES.has(listNode.type ?? "")) continue;

      const gpEdgeMode = (srcEdge.data as Record<string, unknown> | undefined)
        ?.outputMode as string | undefined;
      if ((gpEdgeMode ?? "each") !== "each") continue;

      const rawItems = extractNodeOutputAsList(listNode);
      if (!rawItems || rawItems.length < 1) continue;
      const gpEdgeData = srcEdge.data as Record<string, unknown> | undefined;
      const listItems = selectListItems(rawItems, gpEdgeData as SelectorFields | undefined);
      if (listItems.length <= 1) continue;

      const refMap = buildNodeRefMap(sourceNode.id, nodes, edges);
      const listData = listNode.data as Record<string, unknown>;
      const listLabel =
        (listData.label as string) || savedNodeType(listNode) || listNode.id;
      const sourceText =
        ((sourceNode.data as Record<string, unknown>).text as string) || "";

      const resolvedItems: string[] = [];
      for (const item of listItems) {
        const itemMap = new Map(refMap);
        itemMap.set(listLabel, item);
        resolvedItems.push(resolveTextRefs(sourceText, itemMap) || sourceText);
      }
      // A per-item TEMPLATE, not a column: no holes and no siblings to stay
      // aligned with, so its rows are simply 0..n-1. It drives through the
      // text-prompt's own wire into the target.
      if (resolvedItems.length > (longest?.items.length ?? 1)) {
        longest = { items: resolvedItems, rowIndices: resolvedItems.map((_, i) => i), targetHandle: edge.targetHandle };
      }
    }
  }

  return longest;
}

/** A script's scenes as its `images` handle hands them on: each scene's picture prompt. */
function scenePromptsOf(script: WorkflowNode): string[] {
  const scenes: unknown = getActiveScriptFromData(script.data as Record<string, unknown>)?.scenes;
  if (!Array.isArray(scenes)) return [];
  return scenes.map((scene: { imagePrompt?: unknown } | null) => (typeof scene?.imagePrompt === "string" ? scene.imagePrompt : ""));
}

/** Extract the active GeneratedScript from generate-script node data. */
function getActiveScriptFromData(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const results = data.generatedResults as Array<{ script: unknown }> | undefined;
  const activeIndex = (data.activeResultIndex as number | undefined) ?? 0;
  return (results?.[activeIndex]?.script ?? data.generatedScript) as Record<string, unknown> | undefined;
}

/** Deduplicate characters by lowercase name, first occurrence wins. Handles string[] fallback. */
function deduplicateCharacters(scenes: Array<Record<string, unknown>>): Array<{ name: string; description: string; mood?: string; action?: string; position?: string }> {
  const seen = new Map<string, { name: string; description: string; mood?: string; action?: string; position?: string }>();
  for (const scene of scenes) {
    const chars = scene.characters as Array<string | Record<string, unknown>> | undefined;
    if (!chars) continue;
    for (const c of chars) {
      if (typeof c === "string") {
        const key = c.toLowerCase();
        if (!seen.has(key)) seen.set(key, { name: c, description: "" });
      } else {
        const name = (c.name as string) ?? "";
        const key = name.toLowerCase();
        if (!seen.has(key)) seen.set(key, {
          name,
          description: (c.description as string) ?? "",
          mood: (c.mood as string) ?? undefined,
          action: (c.action as string) ?? undefined,
          position: (c.position as string) ?? undefined,
        });
      }
    }
  }
  return Array.from(seen.values());
}

/** Deduplicate locations by lowercase name, first occurrence wins. */
function deduplicateLocations(scenes: Array<Record<string, unknown>>): Array<{ name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }> {
  const seen = new Map<string, { name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }>();
  for (const scene of scenes) {
    const loc = scene.location as Record<string, unknown> | undefined;
    if (!loc) continue;
    const name = (loc.name as string) ?? "";
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, {
      name,
      description: (loc.description as string) ?? "",
      timeOfDay: (loc.timeOfDay as string) ?? "",
      weather: (loc.weather as string) ?? undefined,
      lighting: (loc.lighting as string) ?? undefined,
    });
  }
  return Array.from(seen.values());
}

/** An empty cell of a row-aligned list: the row has no value for this wire. */
const isBlankCell = (v: unknown): boolean => typeof v !== "string" || v.trim().length === 0;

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

/**
 * `listIterationIndex` is the ROW a fan-out iteration reads (`FanOutPlan.rows`),
 * not its iteration number: with Repeat xN the copies of a row share it, and a
 * row whose driving cell is empty keeps its number for the other wires. Every
 * "each" wire contributes the value of THAT row; an empty cell contributes
 * nothing — it never falls back to the list's first value. Mirrors backend
 * input-resolver.ts.
 */
export function resolveNodeInputs(
  node: WorkflowNode,
  nodes: WorkflowNode[],
  rawEdges: WorkflowEdge[],
  listIterationIndex?: number,
): FrontendResolvedInputs {
  // A Teleport pair passes on exactly what entered it: read every wire leaving
  // a Receive as the wire leaving the node feeding its Send (@nodaro/render-rules
  // teleport-bypass.ts — the orchestrator applies the same at graph load).
  const edges = bypassTeleports(nodes, rawEdges);
  // A Bundle from a node unit's list pip: one wire per item (expandUnitListBundles).
  const incomingEdges = expandUnitListBundles(edges.filter((e) => e.target === node.id), nodes, node);
  const inputs: FrontendResolvedInputs = {};
  // Compared as a plain string, for the same reason as `routedType` below.
  const consumerType: string = node.type;

  // Prompt-handle injection control: a source placed explicitly via {label} in
  // the consumer's prompt/negative — or when Inject Prompt is off — must NOT
  // also flow into inputs.prompt (no double). The one rule both engines read.
  const leavesOut = promptWiresLeftOut(node, promptPlacementField(node.type));

  // What each Image References edge added to `referenceImageUrls` — recorded
  // apart (`imageReferenceHandleUrls`) because a wired asset's images land in
  // the same list by source type. Flushed at the top of the next edge, so
  // every `continue` below is covered, and once after the loop. Mirrors the
  // orchestrator's input-resolver.ts.
  let imageRefEdgeStart: number | undefined;
  const flushImageRefEdge = (): void => {
    if (imageRefEdgeStart === undefined) return;
    const added = (inputs.referenceImageUrls ?? []).slice(imageRefEdgeStart);
    if (added.length > 0) inputs.imageReferenceHandleUrls = [...(inputs.imageReferenceHandleUrls ?? []), ...added];
    imageRefEdgeStart = undefined;
  };

  for (const srcEdge of incomingEdges) {
    flushImageRefEdge();
    if (referenceModalityForHandle(srcEdge.targetHandle) === "image") imageRefEdgeStart = inputs.referenceImageUrls?.length ?? 0;
    let src = nodes.find((n) => n.id === srcEdge.source);
    if (!src) continue;

    // Teleport transparency: resolve through the chain to the original source.
    // The original `srcEdge.sourceHandle` is the teleport-side "in"/"out"
    // handle — useless for source-side channel discrimination (selector
    // picked/rest, llm-chat items, etc.). Replace it with the sourceHandle
    // of the source-side edge that actually connects the producer to the
    // first teleport-send. For non-teleport edges this stays the original.
    let resolvedSourceHandle: string | null | undefined = srcEdge.sourceHandle
    if (src.type === "teleport-send" || src.type === "teleport-receive") {
      const origin = resolveTeleportOrigin(src, nodes, edges)
      src = origin.node
      if (origin.sourceHandle !== undefined) resolvedSourceHandle = origin.sourceHandle
    }

    // Prompt-handle suppression (promptWiresLeftOut above): drop a source the
    // author placed via {label}, or all of them when Inject Prompt / Negative is off.
    if (leavesOut(srcEdge.targetHandle, src)) continue;

    const edgeMode = (srcEdge.data as Record<string, unknown> | undefined)
      ?.outputMode as string | undefined;
    const srcData = src.data as Record<string, unknown>;
    // UGC Cards' notes: each clip's warnings and real length (spec §6.4.3) — never URLs.
    // (`ugc-cards` joins SceneNodeType when the UGC nodes register, Task C1; compared as a string until then.)
    if (consumerType === "ugc-cards" && srcEdge.targetHandle === "notes") {
      const hasRun = srcData.generatedVideoUrl !== undefined || srcData.clipWarnings !== undefined || srcData.durationSec !== undefined;
      inputs.clipNotes = clipNotesFrom(
        srcData.__listResultMeta as ReadonlyArray<FanOutItemMeta | null | undefined> | undefined,
        hasRun ? fanOutItemMeta({ clipWarnings: srcData.clipWarnings, durationSec: srcData.durationSec }) : undefined,
      );
      continue;
    }
    const srcListResults = wireListOf(src, resolvedSourceHandle);

    // Fan-in targets (reduce): consume the entire upstream list as a single
    // `inputs.inputs` array regardless of edgeOutputMode — reduce strategies
    // fold the list into one value, they are never fanned out per-item. When
    // upstream has no list (no fan-out happened), wrap its single output as
    // `[output]` so the strategy still has something to fold. Mirrors backend
    // input-resolver.ts fan-in branch. Per EDGE: Choose Best folds every wire,
    // Content Ideas only its `recipes` wire (FAN_IN_TARGETS in @nodaro/shared).
    if (isFanInEdge(node.type, srcEdge.targetHandle)) {
      const edgeData = srcEdge.data as Record<string, unknown> | undefined;
      const filtered: string[] = srcListResults && srcListResults.length > 0
        ? selectListItems(srcListResults, edgeData as SelectorFields | undefined)
        : [];
      const collected: string[] = [];
      for (const item of filtered) {
        if (typeof item === "string" && item.length > 0) collected.push(item);
      }
      if (collected.length > 0) {
        inputs.inputs = [...(inputs.inputs ?? []), ...collected];
        continue;
      }
      // Single-result fallback — upstream wasn't fanned out.
      const single = extractNodeOutput(src, resolvedSourceHandle ?? undefined);
      if (single) {
        inputs.inputs = [...(inputs.inputs ?? []), single];
      }
      continue;
    }

    let output: string | undefined;
    // Set when this wire's list HAS the current row and the cell is empty: the
    // wire then contributes nothing for the row (no scalar fallback below).
    let rowIsEmpty = false;
    // Set when `output` is the item of this wire's list that this run is for.
    let isRunsItem = false;
    // An Edit Plan's clips as the person's review leaves them hold "" at every
    // dropped clip (TA16). A wire that picks rows of them without iterating (a
    // selector that leaves one kept clip or none, an item pick) reads the kept
    // clip it selects, or nothing — never the scalar below, which is the plan's
    // FIRST kept clip, one this wire may not have selected. Shared with the
    // server engine (`pickHeldRow`, backend input-resolver.ts).
    if (src.type === "edit-plan" && srcListResults && srcListResults.length > 0) {
      const pick = pickHeldRow(srcListResults, srcEdge.data as SelectorFields | undefined, listIterationIndex !== undefined);
      if (pick.kind === "none") continue;
      if (pick.kind === "value") output = pick.value;
    }
    if (!output && edgeMode && srcListResults && srcListResults.length > 0) {
      if (edgeMode === "item") {
        // Structured item mode: use resolveIndex on itemIndex expression
        const itemIndex = (srcEdge.data as Record<string, unknown> | undefined)
          ?.itemIndex as string | undefined;
        const idx = resolveIndex(itemIndex ?? "1", srcListResults.length);
        output = srcListResults[idx] ?? srcListResults[0];
      } else if (edgeMode.startsWith("item:")) {
        const idx = parseInt(edgeMode.split(":")[1], 10);
        output = srcListResults[idx] ?? srcListResults[0];
      } else if (edgeMode === "last") {
        // "last" = "Selected" in the UI — leave output undefined so we fall
        // through to extractNodeOutput below, which reads activeResultIndex
        // (the result the user picked via the carousel). This is DIFFERENT
        // from the word "last" inside range/list expressions, where it means
        // the final array index.
      } else if (edgeMode === "all") {
        const edgeData = srcEdge.data as Record<string, unknown> | undefined;
        const filteredSrc = selectListItems(srcListResults, edgeData as SelectorFields | undefined);
        // For array-accumulating targets, spread items individually
        if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          for (const item of filteredSrc) {
            if (item) {
              inputs.videoUrls = [...(inputs.videoUrls ?? []), item];
              inputs.videoUrlsWithSourceIds = [
                ...((inputs.videoUrlsWithSourceIds as Array<{ nodeId: string; url: string }>) ?? []),
                { nodeId: src.id, url: item },
              ];
            }
          }
          continue;
        }
        if (consumerType === "image-collage" || consumerType === "slideshow") {
          // A List of image URLs (edgeMode "all") spreads into imageUrls[].
          // Every spread item carries the LIST node's id, so they all share
          // the list's size hint (imageSizeBySource is keyed by source id).
          for (const item of filteredSrc) {
            if (item) {
              inputs.imageUrls = [...(inputs.imageUrls ?? []), item];
              inputs.imageUrlsWithSourceIds = [
                ...(inputs.imageUrlsWithSourceIds ?? []),
                { nodeId: src.id, url: item },
              ];
            }
          }
          continue;
        }
        if (consumerType === "manual-edit") {
          for (const item of filteredSrc) {
            if (item) {
              appendManualEditAsset(inputs, src.id, item, "video");
            }
          }
          continue;
        }
        if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
          for (const item of filteredSrc) {
            if (item) {
              inputs.audioUrls = [...(inputs.audioUrls ?? []), item];
              inputs.audioUrlsWithSourceIds = [
                ...(inputs.audioUrlsWithSourceIds ?? []),
                { nodeId: src.id, url: item },
              ];
            }
          }
          continue;
        }
        if (isCarouselPostTarget(node)) {
          for (const item of filteredSrc) {
            if (!item) continue;
            const type = VIDEO_URL_RE.test(item) ? "video" : "photo";
            inputs.mediaItems = [...(inputs.mediaItems ?? []), { type, url: item }];
          }
          continue;
        }
        output = filteredSrc.join(", ");
      }
      // ("each" is resolved per ROW further down — ONE place for a hand-set Each
      // and a default one. It used to be resolved here from `srcListResults`,
      // which only knows a List's FIRST column, so a hand-set Each on a second-
      // column wire read the wrong column.)
    }
    if (!output && src.type === "list") {
      // In a fan-out the column is read ROW-ALIGNED (empty cells kept).
      const raw = resolveLoopColumnValues(src, resolvedSourceHandle ?? undefined, edges, nodes, listIterationIndex !== undefined);
      const edgeData = srcEdge.data as Record<string, unknown> | undefined;
      const ranged = selectListItems(raw, edgeData as SelectorFields | undefined);
      if (ranged.length > 0) {
        const loopEdgeMode = edgeData?.outputMode as string | undefined;
        let picked: string | undefined;
        if (loopEdgeMode === "item") {
          const itemIndex = edgeData?.itemIndex as string | undefined;
          picked = ranged[resolveIndex(itemIndex ?? "1", ranged.length)];
        } else if (loopEdgeMode?.startsWith("item:")) {
          const idx = parseInt(loopEdgeMode.split(":")[1], 10);
          picked = ranged[idx] ?? ranged[0];
        } else if (loopEdgeMode === "last") {
          picked = ranged[ranged.length - 1];
        } else if (listIterationIndex !== undefined) {
          picked = ranged[listIterationIndex % ranged.length];
          // The row's cell is empty — do NOT fall back to the column's first value.
          if (isBlankCell(picked)) rowIsEmpty = true;
        } else {
          picked = ranged[0];
        }
        if (picked) output = picked.trim();
      }
    }
    if (rowIsEmpty) continue;
    // Generate Text (llm-chat) `items` handle: the ===NEXT===-split list is a
    // fan-out source exactly like loop/list. Resolve the per-iteration value
    // from splitGeneratedItems(generatedText), honoring the edge's item/last/
    // item:N mode + range/list selector. Mirrors the loop/list block above.
    // Only the explicit `items` handle splits — the default/text handle stays
    // scalar and falls through to extractNodeOutput below (full generatedText).
    if (!output && src.type === "llm-chat" && resolvedSourceHandle === "items") {
      const raw = splitGeneratedItems(srcData.generatedText as string | undefined);
      const edgeData = srcEdge.data as Record<string, unknown> | undefined;
      const ranged = selectListItems(raw, edgeData as SelectorFields | undefined);
      if (ranged.length > 0) {
        const loopEdgeMode = edgeData?.outputMode as string | undefined;
        let picked: string | undefined;
        if (loopEdgeMode === "item") {
          const itemIndex = edgeData?.itemIndex as string | undefined;
          picked = ranged[resolveIndex(itemIndex ?? "1", ranged.length)];
        } else if (loopEdgeMode?.startsWith("item:")) {
          const idx = parseInt(loopEdgeMode.split(":")[1], 10);
          picked = ranged[idx] ?? ranged[0];
        } else if (loopEdgeMode === "last") {
          picked = ranged[ranged.length - 1];
        } else if (listIterationIndex !== undefined) {
          picked = ranged[listIterationIndex % ranged.length];
        }
        // Non-iteration / non-fan-out context (listIterationIndex undefined,
        // default mode): leave `output` unset so it falls through to
        // extractNodeOutput below — the full generatedText with its ===NEXT===
        // delimiters intact, preserving the pre-existing scalar prompt value.
        if (picked) output = picked.trim();
      }
    }

    // During fan-out: resolve per-iteration values from non-loop list sources
    if (!output && listIterationIndex != null && src.type !== "list") {
      if (srcListResults && srcListResults.length > 0) {
        const effectiveMode = edgeMode ?? defaultEdgeOutputMode(src.type, resolvedSourceHandle);
        if (effectiveMode === "each") {
          const edgeData = srcEdge.data as Record<string, unknown> | undefined;
          // Indexed BY ROW: the row-aligned twin when the source publishes one.
          const filtered = selectListItems(alignedListOf(src) ?? srcListResults, edgeData as SelectorFields | undefined);
          const picked = filtered.length > 0 ? filtered[listIterationIndex % filtered.length] : undefined;
          if (filtered.length > 0 && isBlankCell(picked)) rowIsEmpty = true;
          else output = picked;
          isRunsItem = picked !== undefined;
        }
      }
    }
    if (rowIsEmpty) continue;

    if (!output) {
      output = extractNodeOutput(src, resolvedSourceHandle ?? undefined);
    }
    // UGC inputs, by the edge's target handle. Here — after the fan-out pick and
    // the scalar read, before the parameter no-op and the empty-output skip
    // below — because the four creator pickers are parameter nodes. `output` is
    // this edge's already-resolved value: the fan-out iteration's item when one
    // was picked, never a fresh read of the source. Only a UGC output's empty
    // text is a value (an empty transcript is what UGC Clips said); any other
    // source's empty value is nothing wired. The Creator look (`pickers`) takes
    // each creator picker's own set fields, never its single-string value; a
    // pick that sets no field is skipped, so it never erases an earlier one,
    // and of two picks of one kind that set fields the later wins.
    // Mirror of the backend input-resolver.
    if (node.type && UGC_NODE_TYPES.has(node.type) && srcEdge.targetHandle) {
      if (srcEdge.targetHandle === "pickers") {
        const fields = src.type && UGC_CREATOR_PICKER_TYPES.has(src.type) ? pickerFieldsOf(src.type) : undefined;
        const own = fields ? pickerOwnFields(srcData, fields) : {};
        if (Object.keys(own).length > 0) {
          const pickers = { ...(inputs.ugc?.pickers as Record<string, unknown> | undefined), [src.type!]: own };
          inputs.ugc = { ...inputs.ugc, pickers };
        }
        continue;
      }
      if (src.type && UGC_NODE_TYPES.has(src.type) ? output !== undefined : Boolean(output)) inputs.ugc = { ...inputs.ugc, [srcEdge.targetHandle]: output };
      continue;
    }
    // Slideshow's transition input consumes the transition PARAMETER node as a
    // VALUE — parameter nodes produce no `output` here (they resolve at
    // field-mapping time), so this must run BEFORE the empty-output skip. The
    // suno-voice → personaId trap: the routing branch below existed, but this
    // guard swallowed the edge and the pick silently degraded to cut.
    if (consumerType === "slideshow" && src.type === "transition") {
      const pick = getParameterValue(src.data as Record<string, unknown>, "transition");
      if (pick) inputs.transition = pick;
      continue;
    }
    // A node unit's JSON and many-wire inputs, by the input they land on — before
    // the empty-output skip, so a wired JSON input that got nothing is recorded.
    // Mirror of the backend resolver (unit-inputs.ts).
    if (routeUnitInput(inputs, node.type, srcEdge.targetHandle, src, resolvedSourceHandle, output, TEXT_PRODUCER_TYPES)) continue;
    // camera-switch's `speakerMap`: before the empty-output skip, so a wired
    // Speaker Map that produced nothing is recorded ("") and refused. Mirror of the backend resolver.
    if (consumerType === "camera-switch" && srcEdge.targetHandle === CAMERA_SWITCH_SPEAKER_MAP_HANDLE) {
      const landed = cameraSwitchSpeakerMapLanding(inputs.speakerMapResult, output, { type: src.type, textSources: TEXT_PRODUCER_TYPES });
      if (landed !== undefined) inputs.speakerMapResult = landed;
      continue;
    }
    // edit-plan's `offsets` wired but carrying no audio-sync result: record the
    // wire ("") so the run fails rather than plan without the sync the user
    // wired (B4). Mirror of the backend resolver.
    if (!output && consumerType === "edit-plan" && srcEdge.targetHandle === "offsets") {
      inputs.editPlanOffsets = "";
      continue;
    }
    // speaker-view's `tracks` wired but its Speaker Frames has no output (it
    // failed, or never ran): record the wire ("") so the run is refused rather
    // than rendered as v1 (§5). Mirror of the backend resolver (null there).
    if (!output && consumerType === "speaker-view" && srcEdge.targetHandle === "tracks") {
      if (inputs.tracks === undefined) inputs.tracks = "";
      continue;
    }
    if (!output) continue;
    // A use-case node's inputs route by handle, ahead of any source-type
    // routing. Mirror of the backend resolver (use-case-inputs.ts).
    if (isUseCaseNodeType(node.type) && routeUseCaseInput(inputs, srcEdge.targetHandle, src.id, output)) continue;
    // Routed from here on as the producer its pip behaves as (routedAs); the value was read above.
    src = routedAs(src, resolvedSourceHandle);
    // Compared as a plain string: a chain of `src.type ===` narrows the node union
    // (every node type) at each test, which made this function the frontend
    // typecheck's costliest. No branch below relies on that narrowing.
    const routedType: string = src.type;

    // Image Collage accumulates EVERY connected image into imageUrls[] — the
    // single choke point (like combine-videos → videoUrls). Every valid input
    // is an image producer (connection-validation gate), so `output` is an
    // image URL here regardless of source type. MUST precede reference-sheet /
    // source-type routing so the accumulation wins.
    // Image Overlay routes by HANDLE, never by source type: "image" is the
    // base, "overlay".."overlay12" are the layers (index-aligned with
    // data.layers[]). An edge without a known handle fills the base slot only
    // while it is empty. Mirrors backend input-resolver.ts.
    if (consumerType === "image-overlay") {
      const handle = srcEdge?.targetHandle ?? "";
      // The QR link handle carries text — never an image slot.
      if (handle === "qrText") {
        inputs.overlayQrText = output;
        continue;
      }
      const idx = (OVERLAY_HANDLE_IDS as readonly string[]).indexOf(handle);
      if (idx >= 0) {
        const next = [...(inputs.overlayImageUrls ?? [])];
        next[idx] = output;
        inputs.overlayImageUrls = next;
      } else if (handle === "image" || !inputs.imageUrl) {
        inputs.imageUrl = output;
      }
      continue;
    }

    // Video Overlay routes by HANDLE too: "video" is the base, "overlay".."overlay12"
    // the layer sources (index-aligned with data.layers[]) — an image, or a
    // video when the shared wired-kind rule says so (its slot lands in
    // overlayVideoSlots, the assembly's wiredVideoSlots); the JSON id
    // "layerPlan" is read by the assembly (plan layers first). An edge with no known handle
    // fills the base only while it is empty. Mirrors backend input-resolver.ts.
    if (consumerType === "video-overlay") {
      const handle = srcEdge?.targetHandle ?? "";
      if (handle === VIDEO_OVERLAY_LAYER_PLAN_HANDLE) {
        inputs.layerPlan = output;
        continue;
      }
      const slot = videoOverlaySlotOfHandle(handle);
      if (slot > 0) {
        const next = [...(inputs.overlayImageUrls ?? [])];
        next[slot - 1] = output;
        inputs.overlayImageUrls = next;
        // The last wire on a slot decides its kind, as it decides its URL —
        // the routed source and the teleport origin's pip, as the server reads them.
        const videoSlots = withVideoOverlayWireKind(inputs.overlayVideoSlots, slot, videoOverlayWireKindOf(src, resolvedSourceHandle, output));
        if (videoSlots) inputs.overlayVideoSlots = videoSlots;
        else delete inputs.overlayVideoSlots;
      } else if (handle === "video" || !inputs.videoUrl) {
        inputs.videoUrl = output;
      }
      continue;
    }

    // Replace Audio's two media inputs route by HANDLE, never by source type:
    // every wire into `music` adds a music source (an audio, or a video whose
    // sound is used), and `in` is the video whose sound is replaced. Mirrors
    // backend input-resolver.ts (an edge on neither handle routes as any other).
    if (consumerType === "replace-audio" && (srcEdge.targetHandle === REPLACE_AUDIO_VIDEO_HANDLE || srcEdge.targetHandle === REPLACE_AUDIO_MUSIC_HANDLE)) {
      if (srcEdge.targetHandle === REPLACE_AUDIO_MUSIC_HANDLE) inputs.musicUrls = [...(inputs.musicUrls ?? []), output];
      else inputs.videoUrl = output;
      continue;
    }

    if (consumerType === "image-collage") {
      inputs.imageUrls = [...(inputs.imageUrls ?? []), output];
      inputs.imageUrlsWithSourceIds = [
        ...(inputs.imageUrlsWithSourceIds ?? []),
        { nodeId: src.id, url: output },
      ];
      continue;
    }

    // Slideshow: images ACCUMULATE (the image-collage lane) — but its `audio`
    // and `transition` handles route by handle id first, and a transition
    // PARAMETER node's pick lands as inputs.transition (value routing — the
    // suno-voice → personaId precedent, not a prompt hint).
    if (consumerType === "slideshow") {
      if (srcEdge?.targetHandle === "audio") {
        inputs.audioUrl = output;
        continue;
      }
      if (srcEdge?.targetHandle === "transition" || routedType === "transition") {
        inputs.transition = output;
        continue;
      }
      inputs.imageUrls = [...(inputs.imageUrls ?? []), output];
      inputs.imageUrlsWithSourceIds = [
        ...(inputs.imageUrlsWithSourceIds ?? []),
        { nodeId: src.id, url: output },
      ];
      continue;
    }

    // Group / Collect: route by the LANE the wire leaves (out-text / out-image
    // / out-video / out-audio), not by source node type — `output` is already
    // that lane's value (extractNodeOutput is handle-aware for aggregates).
    // Without this branch the aggregate matched no source-type branch below
    // and its value was silently dropped for every consumer except the
    // image-collage choke point above. Mirrors the sub-workflow mediaType
    // routing at the end of the chain and the backend input-resolver.ts.
    if (routedType === "group" || routedType === "collect") {
      const lane = parseGroupHandle(resolvedSourceHandle);
      // The clip or the sound a video's run is for is its reference, as a List's is.
      if (isRunsItem && lane !== "image" && lane === referenceModalityForHandle(srcEdge.targetHandle) && VIDEO_GENERATION_TYPES.has(consumerType)) {
        const references = lane === "video" ? "referenceVideoUrls" : "referenceAudioUrls";
        inputs[references] = [...(inputs[references] ?? []), output];
        continue;
      }
      if (lane === "image") {
        if (IMAGE_REFERENCE_TARGET_TYPES.has(node.type ?? "")) {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "image");
        } else {
          inputs.imageUrl = output;
        }
      } else if (lane === "video") {
        if (IMAGE_VIDEO_REFERENCE_NODE_TYPES.has(node.type ?? "") && srcEdge.targetHandle === "videoReference") {
          // Generate Image's / Modify Image's video reference, by its pip.
          inputs.referenceVideoUrls = [...(inputs.referenceVideoUrls ?? []), output];
        } else if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
          inputs.videoUrlsWithSourceIds = [
            ...(inputs.videoUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video");
        } else if (consumerType === "merge-video-audio") {
          if (!inputs.videoUrl) {
            inputs.videoUrl = output;
          } else {
            inputs.audioSources = [
              ...(inputs.audioSources ?? []),
              { url: output, sourceNodeId: src.id, sourceType: "video" as const },
            ];
          }
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output;
        }
      } else if (lane === "audio") {
        if (consumerType === "merge-video-audio") {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            { url: output, sourceNodeId: src.id },
          ];
        } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
          inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
          inputs.audioUrlsWithSourceIds = [
            ...(inputs.audioUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "audio");
        } else {
          inputs.audioUrl = output;
        }
      } else {
        inputs.prompt = output;
      }
      continue;
    }

    // Reference Sheet dual-output (MUST precede targetHandle routing, which
    // would otherwise push only the single `output` into referenceImageUrls when
    // the consumer handle is `references`/`image`).
    //   • `panels` → spread the FULL clean panel set into referenceImageUrls
    //     (multi-image consistency reference). Reads the live store node so a
    //     just-completed sheet's panels are visible before the snapshot persists.
    //   • `sheet` → single composited image; route like an image source
    //     (image-targets → referenceImageUrls, everything else → imageUrl).
    // Mirrors the backend input-resolver.ts reference-sheet block.
    // 3D Render Pro `stills` → the WHOLE ordered contact sheet, spread into
    // referenceImageUrls. One still per shot is a set, not a pick: handing a
    // downstream model only the first would silently drop the rest of the
    // composition. Mirrors the backend input-resolver.ts branch of the same
    // name, and the reference-sheet `panels` block below.
    if (routedType === "pro-3d-render" && resolvedSourceHandle === "stills") {
      // The live store node, so a just-settled run's stills are visible before
      // its snapshot persists (same reason as reference-sheet `panels`).
      const liveProNode = useWorkflowStore.getState().nodes.find((n) => n.id === src!.id);
      const stills = proShotStills((liveProNode?.data ?? src.data) as Record<string, unknown>);
      if (stills.length > 0) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...stills.map((s) => s.url)];
      }
      continue;
    }

    if (routedType === "reference-sheet") {
      if (resolvedSourceHandle === "panels") {
        const liveNode = useWorkflowStore.getState().nodes.find((n) => n.id === src!.id);
        const srcData = (liveNode?.data ?? src.data) as Record<string, unknown>;
        const urls = (srcData.panelUrls as string[] | undefined) ?? [];
        const clean = urls.filter((u): u is string => typeof u === "string" && u.length > 0);
        if (clean.length > 0) {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...clean];
        }
        continue;
      }
      // `sheet` (or any non-panels handle) — the composited sheet image.
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
      } else {
        inputs.imageUrl = output;
      }
      continue;
    }

    // Component-specific target routing — route by handle ID, not media type.
    // This MUST come before generic handle routing so each component input
    // gets its own distinct value even when multiple inputs share the same type.
    if (consumerType === "component" && srcEdge.targetHandle?.startsWith("in_")) {
      const handleId = srcEdge.targetHandle.replace(/^in_/, "")
      if (!inputs.componentInputMap) inputs.componentInputMap = {}
      inputs.componentInputMap[handleId] = output
      continue
    }

    // cinematic-avatar reference handles — one upstream producer per handle,
    // routed to dedicated ref* slots (NOT videoUrl/audioUrl/imageUrl) so a
    // cinematic node's reference wires never collide with a generic media
    // input. MUST come before source-type / generic-handle routing, which
    // would otherwise land a video producer in inputs.videoUrl, etc. Matches
    // backend input-resolver.ts (refVideoUrl/refAudioUrl/refImageUrl).
    //
    // GATED on consumerType === "cinematic-avatar": the `ref-*` handle names are
    // NOT exclusive to cinematic-avatar. generate-music ships a live "ref-audio"
    // handle whose value MUST land in inputs.audioUrl (execute-node reads
    // `inputs.audioUrl || d.referenceAudioUrl`, never refAudioUrl). Without this
    // guard a generic ref-audio interceptor diverts generate-music's reference
    // URL into the cinematic-only refAudioUrl slot and silently breaks the Suno
    // cover/reference feature. Only cinematic-avatar renders ref-video/ref-image,
    // but we gate all three for symmetry + future-safety.
    if (consumerType === "cinematic-avatar") {
      if (srcEdge.targetHandle === "ref-video") {
        inputs.refVideoUrl = output;
        continue;
      }
      if (srcEdge.targetHandle === "ref-audio") {
        inputs.refAudioUrl = output;
        continue;
      }
      if (srcEdge.targetHandle === "ref-image") {
        inputs.refImageUrl = output;
        continue;
      }
    }

    // video-audit `analysis` handle: the upstream analysis OBJECT, not the
    // stringified text every other consumer receives — the audit route hands it
    // straight to the plugin's schema. Read from the producer's own
    // `generatedJson` (the same field extractNodeOutput stringifies, so the two
    // can't disagree) instead of re-parsing the string. MUST precede the
    // source-type chain below, which would otherwise route a wired analysis
    // into inputs.prompt — a field this knob-free node has no use for.
    //
    // Gated on node.type (the cinematic-avatar lesson: a handle-name-only
    // interceptor hijacks same-named handles on other nodes) AND on the source
    // being an analysis producer, so a stale/hand-edited edge from some other
    // json producer can't buy a guaranteed schema failure at full price.
    if (consumerType === "video-audit" && srcEdge.targetHandle === "analysis") {
      if (ANALYSIS_PRODUCER_TYPES.has(src.type ?? "")) {
        const analysisJson = (src.data as { generatedJson?: unknown }).generatedJson;
        if (analysisJson !== undefined && analysisJson !== null) inputs.analysis = analysisJson;
      }
      continue;
    }

    // content-recipe `link` handle: the post's own address, cited on the
    // recipe and never fetched. A Video URL node is read for its PAGE link —
    // its `video` output is the downloaded FILE, which identifies nothing.
    // Any other source contributes its text. Gated on node.type. Mirror of
    // the backend input-resolver branch.
    if (consumerType === "content-recipe" && srcEdge.targetHandle === "link") {
      const link = routedType === "youtube-video" ? videoLinkPageUrl(src.data as Record<string, unknown>) : output;
      if (typeof link === "string" && link.trim() !== "") inputs.sourceLink = link.trim();
      continue;
    }

    // video-analysis `video` handle given a LINK: a text output (the Telegram
    // Account Trigger's Video link, a Text node) carries a post's address,
    // which the node fetches and analyzes — read like its own link field.
    // Only a lone http(s) link is kept; any other text contributes nothing,
    // so the node's own refusal names the missing source. A video or dynamic
    // producer is not a link: it falls through to the file routing below.
    // (The server also lets a trigger message that carries a video FILE fall
    // through; the editor never runs a trigger.) A Social Search source hands
    // over its posts (one post on an Each wire, the first of the list on any
    // other): a post that came with its own video file is analyzed from that
    // file — Instagram's page gives no length, so its page cannot be priced —
    // one without a file by its page, and one whose file link has expired is
    // refused by name. Gated on node.type. Mirror of the backend
    // input-resolver branch.
    if (consumerType === "video-analysis" && srcEdge.targetHandle === "video" && !VIDEO_PRODUCER_TYPES.has(src.type ?? "") && !DYNAMIC_PRODUCER_TYPES.has(src.type ?? "")) {
      if (routedType === "social-search") {
        const video = socialSearchPostVideo(output);
        if (video?.kind === "file") inputs.videoUrl = video.url;
        else if (video?.kind === "page") inputs.videoPageUrl = video.url;
        else if (video?.kind === "expired") inputs.socialPostVideoExpired = true;
        else if (video?.kind === "none") inputs.socialPostNoVideo = true;
        continue;
      }
      const link = output.trim();
      if (/^https?:\/\/\S+$/i.test(link)) inputs.videoPageUrl = link;
      continue;
    }

    // apply-edl inputs: routed by targetHandle BEFORE the source-type chain
    // (else the json `edl`/`transcript` edges fall into inputs.prompt and the
    // media `sources` edges into inputs.videoUrl). `output` is the value
    // extractNodeOutput already narrowed for that handle: a stringified
    // EDL/Transcript for the json inputs, a media URL for a `sources` override.
    // Gated on node.type so these handle names don't hijack same-named handles
    // elsewhere. Mirror of the backend input-resolver apply-edl branch.
    // camera-switch inputs: the edit (`edl`) and the diarized `transcript`,
    // routed by targetHandle before the source-type chain (like apply-edl's).
    // Mirror of the backend input-resolver camera-switch branch.
    if (consumerType === "camera-switch") {
      if (srcEdge.targetHandle === "edl") {
        inputs.edl = output;
        continue;
      }
      if (srcEdge.targetHandle === "transcript") {
        inputs.transcript = output;
        continue;
      }
    }

    // speaker-frames inputs (P3.6): the edit folds onto `inputs.inputs` above
    // (FAN_IN_TARGETS: a clip pack is ONE run); the diarized `transcript` is a
    // json lane, carried as given. A bare video takes the generic video lane.
    // Mirror of the backend resolver.
    if (consumerType === "speaker-frames" && srcEdge.targetHandle === "transcript") {
      inputs.transcript = output;
      continue;
    }

    // speaker-view inputs (C3.2): the same two json lanes as camera-switch's,
    // `edl` and the diarized `transcript`. Mirror of the backend resolver.
    if (consumerType === "speaker-view") {
      if (srcEdge.targetHandle === "edl") {
        inputs.edl = output;
        continue;
      }
      if (srcEdge.targetHandle === "transcript") {
        inputs.transcript = output;
        continue;
      }
      // P3.9: the face-track descriptor, and the corrections on its Speaker
      // Frames node (applied at read time). Mirror of the backend resolver.
      if (srcEdge.targetHandle === "tracks") {
        inputs.tracks = output;
        const assignments = (src.data as { trackAssignments?: unknown } | undefined)?.trackAssignments;
        if (assignments !== undefined) inputs.trackAssignments = assignments;
        continue;
      }
    }

    if (consumerType === "apply-edl") {
      if (srcEdge.targetHandle === "edl") {
        inputs.edl = output;
        continue;
      }
      if (srcEdge.targetHandle === "transcript") {
        inputs.transcript = output;
        continue;
      }
      if (srcEdge.targetHandle === "sources") {
        inputs.sources = [...(inputs.sources ?? []), output];
        continue;
      }
    }

    // edit-plan inputs: routed by targetHandle before the source-type chain
    // (else the json `transcript`/`silence` edges fall into inputs.prompt and the
    // media `sources` edges into inputs.videoUrl). Each `sources` row keeps its
    // source NODE id (the minted EdlSource id) + a kind derived from the producer
    // type. Mirror of the backend input-resolver edit-plan branch.
    if (consumerType === "edit-plan") {
      if (srcEdge.targetHandle === "transcript") {
        inputs.transcript = output;
        // The recording the transcript was made from (B4) — checked against
        // the master's clock at run. Mirror of the backend resolver.
        const origin = editPlanTranscriptOrigin(src.id, (id) => nodes.find((n) => n.id === id)?.type, edges);
        if (origin) inputs.editPlanTranscriptOrigin = origin;
        continue;
      }
      if (srcEdge.targetHandle === "silence") {
        inputs.silence = output;
        continue;
      }
      // audio-sync's result — folded into the sources' offsetMs at run (B4).
      if (srcEdge.targetHandle === "offsets") {
        inputs.editPlanOffsets = output;
        continue;
      }
      if (srcEdge.targetHandle === "sources") {
        const srcType = src.type ?? "";
        // The one rule the Speaker Frames estimate counts cameras by, too.
        const kind = editPlanProducerKind(srcType);
        // Carry the source's own duration (incl. the audio-master lane via
        // metadata.durationSeconds) for parity with the backend reserve.
        const duration = editPlanSourceDurationSec(src.data as Record<string, unknown>);
        // The node's label names the source in an offsets error.
        const label = (src.data as Record<string, unknown> | undefined)?.label;
        inputs.editPlanSources = [
          ...(inputs.editPlanSources ?? []),
          {
            nodeId: src.id, url: output, kind,
            ...(duration !== undefined ? { duration } : {}),
            ...(typeof label === "string" && label ? { label } : {}),
          },
        ];
        continue;
      }
    }

    // audio-sync `sources`: routed by targetHandle before the source-type chain
    // (else an audio edge lands in inputs.audioUrl and a video edge in
    // inputs.videoUrl, and the node loses which recording is which). Each row
    // keeps its source NODE id — the result's `sourceId`. Mirror of the backend
    // input-resolver audio-sync branch.
    if (consumerType === "audio-sync" && srcEdge.targetHandle === "sources") {
      if (typeof output === "string" && output) {
        inputs.audioSyncSources = [...(inputs.audioSyncSources ?? []), { nodeId: src.id, url: output }];
      }
      continue;
    }

    // add-captions `transcript` (json) input — routed by targetHandle before the
    // source-type chain (apply-edl is a dynamic media producer, so its
    // stringified Transcript would otherwise land in inputs.videoUrl). The `in`
    // (video) handle keeps its normal video routing below. Mirror of the backend
    // input-resolver add-captions branch.
    if (consumerType === "add-captions" && srcEdge.targetHandle === "transcript") {
      inputs.transcript = output;
      continue;
    }
    // add-captions `captionPlan` (json) input — a CaptionPlan from a creator node,
    // routed by handle like `transcript`. Mirror of the backend input-resolver.
    if (consumerType === "add-captions" && srcEdge.targetHandle === "captionPlan") {
      inputs.captionPlan = output;
      continue;
    }

    // --- Handle-specific routing takes priority (matches backend) ---
    if (consumerType === "face-swap") {
      if (srcEdge.targetHandle === "face") {
        inputs.faceImageUrl = output;
        continue;
      }
      // "in" handle → videoUrl (fall through to normal video routing below)
    }
    if (srcEdge.targetHandle === "startFrame") {
      inputs.startFrameUrl = output;
      continue;
    }
    if (srcEdge.targetHandle === "endFrame") {
      inputs.endFrameUrl = output;
      continue;
    }
    if (srcEdge.targetHandle === "mask") {
      inputs.maskUrl = output;
      continue;
    }
    // SwitchX custom-mode alpha matte video → the single alpha_uri slot (maskUrl);
    // Mask Composite's mask video lands in the same slot.
    if (srcEdge.targetHandle === "mask-video") {
      inputs.maskUrl = output;
      continue;
    }
    // Mask Composite: the `background` handle is the video the foreground goes
    // over (the foreground rides the ordinary `video` handle). Mirrors the
    // backend input-resolver.
    if (consumerType === "mask-composite" && srcEdge.targetHandle === "background-video") {
      inputs.backgroundVideoUrl = output;
      continue;
    }
    // SwitchX reference image (the "new look") → referenceImageUrls (the execute
    // block + backend resolver both read [0]).
    if (srcEdge.targetHandle === "image" && consumerType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
      continue;
    }
    if (srcEdge.targetHandle === "image" && consumerType === "image-critic") {
      inputs.imageUrl = output;
      continue;
    }
    if (srcEdge.targetHandle === "reference" && consumerType === "image-critic") {
      inputs.referenceImageUrl = output;
      continue;
    }
    // Generate-video exposes a `negative` typed handle alongside `prompt`.
    // The `prompt` handle is already handled by the default text-source path
    // below (text sources → inputs.prompt). `negative` diverts from that
    // path and MUST be routed here, otherwise text-prompt sources wired to
    // the Negative handle silently fall into `inputs.prompt` (positive slot).
    // Mirrors backend input-resolver.ts (Task 3.2, commit b75b2127).
    if (srcEdge.targetHandle === "negative") {
      inputs.negativePrompt = output;
      continue;
    }
    const refHandleKey = REFERENCE_HANDLE_MAP[srcEdge.targetHandle ?? ""];
    if (refHandleKey) {
      inputs[refHandleKey] = [...((inputs[refHandleKey] as string[] | undefined) ?? []), output];
      continue;
    }
    if (srcEdge.targetHandle === "system-prompt") {
      inputs.systemPrompt = output;
      continue;
    }
    // ai-avatar `script` handle: verbatim spoken text — route to inputs.script,
    // NOT inputs.prompt, so cinematography/identity hints in the generic prompt
    // chain never contaminate the TTS field.
    if (srcEdge.targetHandle === "script" && consumerType === "ai-avatar") {
      inputs.script = output;
      continue;
    }
    // Song Mashup's two song pips are audio pips too: by the pip, whatever the
    // source, or a Split into Chunks part lands on song 1 whichever pip it is
    // wired to. Mirrors the backend resolver.
    if (srcEdge.targetHandle === "audio" || (consumerType === "suno-mashup" && (srcEdge.targetHandle === "audio1" || srcEdge.targetHandle === "audio2"))) {
      if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else {
        inputs.audioUrl = output;
      }
      continue;
    }

    // Split into Chunks: `output` is this wire's part — the fan-out row's on an
    // Each wire, a picked item, or the part "Output Chunk" names
    // (extractNodeOutput). It goes in as the medium it is: an audio part as
    // audio, a video part as video. Mirrors the backend resolver.
    if (routedType === "split-media") {
      const audioParts = splitMediaParts({ audioUrls: srcData.generatedAudioUrls }, "audio");
      // Into Mix Audio a part of either medium is a track (the mix reads its
      // audio). Mirrors the backend resolver's split-media → mix-audio branch.
      if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) continue;
      if (audioParts.includes(output)) inputs.audioUrl = output;
      else inputs.videoUrl = output;
      continue;
    }

    // LLM Chat target: route upstream image/video/audio outputs to the
    // corresponding reference array. This MUST come before the per-source
    // chain below so generate-image / image-to-video / generate-music / etc.
    // don't set imageUrl/videoUrl/audioUrl (which the llm-chat route ignores).
    // Non-media upstream sources (text-prompt, ai-writer, combine-text, …)
    // fall through to the existing prompt-routing branches and land on
    // `inputs.prompt`, so the LLM can receive both refs and text via sibling
    // edges.
    if (consumerType === "llm-chat" && typeof output === "string" && output) {
      const kind = nodeOutputKind(src.type);
      if (kind === "image") {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
        continue;
      }
      if (kind === "video") {
        inputs.referenceVideoUrls = [...(inputs.referenceVideoUrls ?? []), output];
        continue;
      }
      if (kind === "audio") {
        inputs.referenceAudioUrls = [...(inputs.referenceAudioUrls ?? []), output];
        continue;
      }
      // Non-media upstream — fall through to existing chain.
    }

    // Social post targets: a text-shaped wire (Extract Field over a saved
    // record, a JSON field, a Generate Text answer) whose WHOLE value is one
    // media link carries the medium, not the caption — a publisher reading an
    // article's stored cover posts the picture (decided 2026-10-08). The rule
    // (`loneMediaUrlKind`, `isLoneMediaLinkSource`) is @nodaro/shared's, the
    // same pre-pass the backend input-resolver runs, so the two engines agree.
    // A sentence with a link in it stays the caption (`inputs.prompt`, below);
    // a text-only action keeps its text; a real media wire already in the
    // slot is never displaced.
    if (
      SOCIAL_POST_NODE_TYPES.has(node.type ?? "") &&
      typeof output === "string" &&
      isLoneMediaLinkSource(src.type) &&
      (node.data as { action?: unknown }).action !== "post-text"
    ) {
      const kind = loneMediaUrlKind(output);
      if (kind !== null) {
        const url = output.trim();
        if (kind === "video") {
          if (!inputs.videoUrl) inputs.videoUrl = url;
        } else if (!inputs.imageUrl) {
          inputs.imageUrl = url;
        }
        continue;
      }
    }

    if (routedType === "component") {
      // Component output routing — determine media type from the output handle metadata.
      const compMeta = (src.data as Record<string, unknown>).componentMetadata as
        { outputs?: Array<{ id: string; type: string }> } | undefined
      const handleId = resolvedSourceHandle?.replace(/^out_/, "")
      const handleType = compMeta?.outputs?.find((o) => o.id === handleId)?.type

      if (handleType === "image") {
        if (consumerType === "generate-image" || consumerType === "reference-board" || consumerType === "edit-image" || consumerType === "image-to-image" || consumerType === "modify-image") {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "image")
        } else {
          inputs.imageUrl = output
        }
      } else if (handleType === "video") {
        if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output]
          inputs.videoUrlsWithSourceIds = [
            ...((inputs.videoUrlsWithSourceIds as Array<{ nodeId: string; url: string }>) ?? []),
            { nodeId: src.id, url: output },
          ]
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video")
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output
        }
      } else if (handleType === "audio") {
        if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
          inputs.audioUrls = [...(inputs.audioUrls ?? []), output]
          inputs.audioUrlsWithSourceIds = [
            ...(inputs.audioUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ]
        } else if (consumerType === "merge-video-audio") {
          inputs.audioSources = [...(inputs.audioSources ?? []), { url: output, sourceNodeId: src.id }]
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "audio")
        } else {
          inputs.audioUrl = output
        }
      } else {
        inputs.prompt = output
      }
    } else if (routedType === "router") {
      // Router passthrough — detect media type from URL
      if (IMAGE_URL_RE.test(output)) {
        inputs.imageUrl = output
      } else if (VIDEO_URL_RE.test(output)) {
        if (!appendVideoAsMixTrack(inputs, node.type, src.id, output)) inputs.videoUrl = output
      } else if (AUDIO_URL_RE.test(output)) {
        inputs.audioUrl = output
      } else if (output === "gate") {
        // Gate mode — no data, just execution control
        inputs.prompt = ""
      } else {
        inputs.prompt = output
      }
    } else if (routedType === "text-prompt" || (isUseCaseNodeType(src.type) && !usecaseHandsOnEpisode(src.type, resolvedSourceHandle))) {
      // A use-case node's data pip (its plan on `json`, its text) is text,
      // whatever its episode is: ahead of the media branches below, which read
      // the node's type (Trailer is a video producer, and its plan would land
      // as a video). The server's text-source branch takes it the same way.
      inputs.prompt = output;
    } else if (src.type && PARAMETER_NODE_TYPES.has(src.type)) {
      // Parameter nodes (framing, camera-motion, person, mood, pose, styling,
      // setting, style, etc.) are additive enhancements — they append to the
      // manual prompt via `collectCinematographyHints` in the executor, so we
      // don't overwrite `inputs.prompt` here. Without this guard, wiring a
      // parameter into a node's prompt handle silently erased the user's
      // manual text.
    } else if (routedType === "list" && !(src.data as Record<string, unknown>).columns) {
      // Legacy list format — newline-separated items string, text-only routing.
      // Modern list nodes with columns fall through to the column-typed branch
      // below so image/video/audio columns route to the right input (e.g.
      // list → generate-image reference image needs referenceImageUrls, not prompt).
      const edgeMode = (srcEdge?.data as Record<string, unknown> | undefined)?.outputMode as string | undefined;
      const outputMode = edgeMode ?? "each"; // list edges default to "each"
      const items = ((src.data as Record<string, unknown>).items as string || "")
        .split("\n")
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0);
      if (outputMode === "all") {
        inputs.prompt = items.join(", ") || output;
      } else if (outputMode === "last") {
        // List sources have no user-selection concept, so "Selected" falls back
        // to the final row. This overlaps with the other meaning of "last" —
        // the final index in a range/list expression — but only because lists
        // don't support the Selected semantic that generic nodes use.
        inputs.prompt = items[items.length - 1] || output;
      } else if (outputMode === "item") {
        const itemIndex = (srcEdge.data as Record<string, unknown> | undefined)
          ?.itemIndex as string | undefined;
        const idx = resolveIndex(itemIndex ?? "1", items.length);
        inputs.prompt = items[idx] ?? items[0] ?? output;
      } else if (outputMode.startsWith("item:")) {
        const idx = parseInt(outputMode.split(":")[1], 10);
        inputs.prompt = items[idx] ?? items[0] ?? output;
      } else {
        // "each" mode — output first item; fan-out handled separately
        inputs.prompt = output;
      }
    } else if (routedType === "list") {
      // output already resolved per-iteration by the list handler above — route by column type
      const loopCols = (isNodeOf(src, "list") ? src.data.columns : undefined) ?? [];
      let loopCol = loopCols.find((c) => c.handleId === (resolvedSourceHandle ?? ""));
      // Natively-created list nodes use a fixed "list" output handle (not the
      // per-column handles that loop-origin migrated nodes keep), so the handleId
      // lookup above won't match any column. Fall back to the first column so the
      // user's column-type setting is honoured.
      if (!loopCol && loopCols.length > 0) {
        loopCol = loopCols[0];
      }
      const colType = loopCol?.type ?? "text";
      const isCarouselTarget = isCarouselPostTarget(node);
      if (colType === "image-url") {
        if (isCarouselTarget) {
          inputs.mediaItems = [...(inputs.mediaItems ?? []), { type: "photo", url: output }];
        } else if (consumerType === "generate-image" || consumerType === "reference-board" || consumerType === "edit-image" || consumerType === "image-to-image" || consumerType === "modify-image") {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "image");
        } else {
          inputs.imageUrl = output;
        }
      } else if (colType === "video-url") {
        if (isCarouselTarget) {
          inputs.mediaItems = [...(inputs.mediaItems ?? []), { type: "video", url: output }];
        } else if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
          inputs.videoUrlsWithSourceIds = [...((inputs.videoUrlsWithSourceIds as Array<{ nodeId: string; url: string }>) ?? []), { nodeId: src.id, url: output }];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video");
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output;
        }
      } else if (colType === "audio-url") {
        if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
          inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
          inputs.audioUrlsWithSourceIds = [...(inputs.audioUrlsWithSourceIds ?? []), { nodeId: src.id, url: output }];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "audio");
        } else {
          inputs.audioUrl = output;
        }
      } else {
        inputs.prompt = output;
      }
    } else if (routedType === "upload-image") {
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        // Multi-upload aware: every wired Upload Image piles into
        // `referenceImageUrls`. For modify-image / image-to-image the
        // execute-node then promotes index 0 to the primary `imageUrl` and
        // keeps the rest as refs. Without this branch, repeated upload-image
        // edges overwrote `inputs.imageUrl` and silently dropped all but the
        // last image — which broke multi-ref models like kontext-multi.
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (
      routedType === "character" ||
      routedType === "face" ||
      routedType === "object" ||
      routedType === "creature"
    ) {
      // The character node's "image" handle emits a PLAIN portrait — no entity
      // id and no identity injection. Both guards below skip it.
      const isPlainImageHandle = srcEdge?.sourceHandle === "image";
      if (ENTITY_SUBJECT_TARGET_TYPES.has(node.type ?? "")) {
        inputs.imageUrl = output;
      } else {
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      }
      // Reference Sheet — carry the connected entity's (kind, DB id). A sheet
      // composes from the entity's stored panels, so the executor needs the id,
      // not (only) the wired image URL. `face` has no panel buckets and is
      // excluded by the input-handle predicate, so guard it here too.
      if (!isPlainImageHandle && consumerType === "reference-sheet" && (routedType === "character" || routedType === "object")) {
        const d = src.data as Record<string, unknown>;
        const dbId = (d.characterDbId ?? d.objectDbId) as string | undefined;
        if (typeof dbId === "string" && dbId.length > 0) {
          inputs.entityKind = routedType === "character" ? "character" : "object";
          inputs.entityDbId = dbId;
        }
      }
      // Identity injection — when the upstream is a Character with its
      // injectIdentityInPrompts toggle on AND it has a characterDbId,
      // forward the flag + id so the downstream image / video route
      // appends canonical_description to the prompt. Only meaningful for
      // generate-image, image-to-image, modify-image, image-to-video, and
      // text-to-video targets — the executor reads these fields and
      // forwards them only on those API calls.
      if (!isPlainImageHandle && routedType === "character") {
        const charData = src.data as Record<string, unknown>;
        const dbId = typeof charData.characterDbId === "string" ? charData.characterDbId : "";
        if (dbId.length > 0) {
          // Carry the character id whenever a Character is wired in — it's
          // needed by BOTH the identity-injection forward AND the
          // reference-video auto-attach. The two are independent opt-ins:
          // `attachToCharacterId` alone never triggers injection (the
          // executor + backend both gate injection on injectCharacterContext)
          // nor an attach (that needs the node's attachReferenceVideoVariant).
          inputs.attachToCharacterId = dbId;
          if (charData.injectIdentityInPrompts === true) {
            inputs.injectCharacterContext = true;
          }
        }
      }
    } else if (routedType === "location") {
      // The location node's "image" handle emits a PLAIN portrait — no entity
      // id, no variant field-mapping, no identity injection. It routes as a
      // plain reference image, mirroring the character/object/creature branch
      // above (Phase 1). The richer location reference model below fires only
      // for the identity `locationRef` handle.
      const isPlainImageHandle = srcEdge?.sourceHandle === "image";
      // Locations have a richer reference model than character/face/object —
      // beyond the canonical `sourceImageUrl`, they expose 6 variant buckets
      // (timeOfDay/weather/seasons/angles/lighting/atmosphereMotions). The
      // consumer can field-map a specific variant via a `"bucket[idx]"`
      // string in its `fieldMappings`; otherwise the helper falls back to
      // the anchor image. See `injectLocationContext` above for details.
      if (ENTITY_SUBJECT_TARGET_TYPES.has(node.type ?? "")) {
        inputs.imageUrl = output;
      } else if (isPlainImageHandle) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
      } else {
        const consumerFieldMappings = (node.data as Record<string, unknown> | undefined)?.fieldMappings as Readonly<Record<string, unknown>> | undefined;
        injectLocationContext(inputs, src, consumerFieldMappings, "locationRef");
      }
      // Reference Sheet — carry the connected location's (kind, DB id), parallel
      // to the character/object branch above. The sheet composes from the
      // location's stored panel buckets. Skipped for the plain `image` handle.
      if (!isPlainImageHandle && consumerType === "reference-sheet") {
        const d = src.data as Record<string, unknown>;
        const dbId = d.locationDbId as string | undefined;
        if (typeof dbId === "string" && dbId.length > 0) {
          inputs.entityKind = "location";
          inputs.entityDbId = dbId;
        }
      }
    } else if (routedType === "upload-video" || routedType === "youtube-video") {
      if (consumerType === "suno-cover" && routedType === "youtube-video") {
        const srcData = src.data as Record<string, unknown>;
        const audioUrl = (
          srcData.downloadedAudioUrl as string | undefined
        )?.trim();
        inputs.uploadUrl = audioUrl || output;
      } else if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
        inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
        inputs.videoUrlsWithSourceIds = [
          ...((inputs.videoUrlsWithSourceIds as Array<{
            nodeId: string;
            url: string;
          }>) ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "video");
      } else if (consumerType === "merge-video-audio") {
        if (!inputs.videoUrl) {
          inputs.videoUrl = output;
        } else {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            {
              url: output,
              sourceNodeId: src.id,
              sourceType: "video" as const,
            },
          ];
        }
      } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
        // a Mix Audio track (its audio)
      } else {
        inputs.videoUrl = output;
      }
    } else if (routedType === "generate-image" || routedType === "reference-board") {
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        // Same multi-source split as the upload-image branch above —
        // execute-node promotes index 0 to the primary `imageUrl`.
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "text-to-audio") {
        inputs.prompt = (isNodeOf(src, "generate-image", "reference-board") ? src.data.prompt : undefined) ?? "";
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (routedType === "generate-mask") {
      // generate-mask emits a dual-handle image output: "image" = passthrough
      // source image, "mask" = generated PNG. The "mask" handle is wired to a
      // downstream "mask" target handle (routed earlier via
      // srcEdge.targetHandle === "mask" → inputs.maskUrl). The "image" handle
      // is a regular image source — route same as generate-image.
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (routedType === "paint-mask") {
      // paint-mask emits the hand-painted mask PNG. A "mask" target handle was
      // already routed earlier (srcEdge.targetHandle === "mask" → inputs.maskUrl);
      // reaching here means the mask is wired into a generic image input, where
      // it is just an image URL — route same as generate-mask's image handle.
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (routedType === "edit-image" || routedType === "modify-image" || routedType === "upscale-image" || routedType === "remove-background") {
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (routedType === "image-to-image") {
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (routedType === "image-overlay" || routedType === "image-collage") {
      // Compositors route like generate-image. `output` already carries the
      // handle's file — composite, mask, or a platform render
      // (variant:<platformId>) — via extractNodeOutput. Mirrors the backend.
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (routedType === "extract-frame") {
      if (
        consumerType === "generate-image" ||
        consumerType === "reference-board" ||
        consumerType === "edit-image" ||
        consumerType === "image-to-image" ||
        consumerType === "modify-image" ||
        consumerType === "video-to-video"
      ) {
        inputs.referenceImageUrls = [
          ...(inputs.referenceImageUrls ?? []),
          output,
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "image");
      } else {
        inputs.imageUrl = output;
      }
    } else if (VIDEO_OUTPUT_NODE_TYPES.has(src.type!)) {
      if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
        inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
        inputs.videoUrlsWithSourceIds = [
          ...((inputs.videoUrlsWithSourceIds as Array<{
            nodeId: string;
            url: string;
          }>) ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "video");
      } else if (consumerType === "merge-video-audio") {
        if (!inputs.videoUrl) {
          inputs.videoUrl = output;
        } else {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            {
              url: output,
              sourceNodeId: src.id,
              sourceType: "video" as const,
            },
          ];
        }
      } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
        // a Mix Audio track (its audio)
      } else {
        inputs.videoUrl = output;
      }
      // The source's own run's output task, to a node that works on that
      // model's task (`handedOnTaskOf`, the server's rule too): never the task
      // an Extend or Upscale Video node works ON, never across models.
      const handedTask = handedOnTaskOf(node, src, { nodes, edges });
      if (handedTask) inputs.kieTaskId = handedTask;
    } else if (routedType === "reference-audio") {
      if (consumerType === "generate-music") {
        inputs.audioUrl = output;
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        // Route to audioSources for multi-track handling (matches backend)
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (routedType === "scene") {
      // Phase 1B.2 pipeline-managed SceneNode — outputs are populated by the
      // pipeline orchestrator in Phase 1C. Three source handles:
      //   `video`       → composite_video.url  (default when no handle)
      //   `last_frame`  → last_frame.url       (image)
      //   `audio_track` → scene_audio_track.url
      // `output` was already routed through extractNodeOutput(src, sourceHandle)
      // above, so we route it here by source-handle kind.
      const sceneSourceHandle = resolvedSourceHandle as string | undefined;
      if (sceneSourceHandle === "last_frame") {
        // Treat as an image source — mirror upload-image routing below.
        if (
          consumerType === "generate-image" ||
          consumerType === "reference-board" ||
          consumerType === "edit-image" ||
          consumerType === "image-to-image" ||
          consumerType === "modify-image" ||
          consumerType === "video-to-video"
        ) {
          inputs.referenceImageUrls = [
            ...(inputs.referenceImageUrls ?? []),
            output,
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "image");
        } else {
          inputs.imageUrl = output;
        }
      } else if (sceneSourceHandle === "audio_track") {
        // Treat as an audio source — mirror upload-audio routing.
        if (consumerType === "suno-mashup") {
          routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
        } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
          inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
          inputs.audioUrlsWithSourceIds = [
            ...(inputs.audioUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "merge-video-audio") {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            { url: output, sourceNodeId: src.id },
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "audio");
        } else {
          inputs.audioUrl = output;
        }
      } else {
        // Default → video (composite_video). Mirror VIDEO_OUTPUT_NODE_TYPES routing.
        if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
          inputs.videoUrlsWithSourceIds = [
            ...((inputs.videoUrlsWithSourceIds as Array<{ nodeId: string; url: string }>) ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video");
        } else if (consumerType === "merge-video-audio") {
          if (!inputs.videoUrl) {
            inputs.videoUrl = output;
          } else {
            inputs.audioSources = [
              ...(inputs.audioSources ?? []),
              { url: output, sourceNodeId: src.id, sourceType: "video" as const },
            ];
          }
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output;
        }
      }
    } else if (routedType === "upload-audio") {
      if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (routedType === "adjust-volume" || routedType === "pitch-tempo") {
      // Pitch & Tempo shares adjust-volume's dual-mode contract (lastInputType).
      const adjustData = isNodeOf(src, "adjust-volume", "pitch-tempo") ? src.data : undefined;
      const lastInputType = adjustData?.lastInputType ?? "audio";
      if (lastInputType === "video") {
        if (!appendVideoAsMixTrack(inputs, node.type, src.id, output)) inputs.videoUrl = output;
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (routedType === "voice-changer") {
      // Dual-mode like adjust-volume: video mode → videoUrl; audio mode → the
      // usual audio routing. `output` was already narrowed by extractNodeOutput
      // via the source handle. Default prefers video when the node produced one.
      const vcData = isNodeOf(src, "voice-changer") ? src.data : undefined;
      const producedVideo = Boolean(vcData?.generatedVideoUrl);
      if (resolvedSourceHandle === "video" || (resolvedSourceHandle !== "audio" && producedVideo)) {
        // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
        if (!appendVideoAsMixTrack(inputs, node.type, src.id, output)) inputs.videoUrl = output;
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (routedType === "voice-changer-pro") {
      // Same dual-mode as voice-changer: audio-primary output, video output when
      // video was the input. Route by the edge's sourceHandle; default prefers
      // video when the node produced one.
      const vrData = isNodeOf(src, "voice-changer-pro") ? src.data : undefined;
      const producedVideo = Boolean(vrData?.generatedVideoUrl);
      if (resolvedSourceHandle === "video" || (resolvedSourceHandle !== "audio" && producedVideo)) {
        // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
        if (!appendVideoAsMixTrack(inputs, node.type, src.id, output)) inputs.videoUrl = output;
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (routedType === "dubbing") {
      // Dual-mode like voice-changer: video mode → videoUrl (the dubbed clip);
      // audio mode → the usual audio routing. Route by the edge's sourceHandle;
      // default prefers video when the node produced one.
      const dubData = isNodeOf(src, "dubbing") ? src.data : undefined;
      const producedVideo = Boolean(dubData?.generatedVideoUrl);
      if (resolvedSourceHandle === "video" || (resolvedSourceHandle !== "audio" && producedVideo)) {
        // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
        if (!appendVideoAsMixTrack(inputs, node.type, src.id, output)) inputs.videoUrl = output;
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (
      (isRenderNodeType(src.type) && !isRenderDataHandle(src.type, resolvedSourceHandle)) ||
      // A use-case node's episode (Tighten Episode): video OR audio by what it
      // holds, like a render's media; its data pips (`json`, the plan; `text`,
      // Chapters' show notes) took the text branch above. Mirror of the
      // backend resolver's use-case branch.
      usecaseHandsOnEpisode(src.type, resolvedSourceHandle)
    ) {
      // Dual-handle. The data pips (`json`, and a transcript pip of its own —
      // Speaker View's `transcript`) are handled by the
      // apply-edl / add-captions target interceptor above (or the generic json
      // routing) — never here. The DEFAULT (media) handle carries video OR audio
      // per the node's `output` setting; route it like the matching media source
      // so a combine-videos / mix-audio consumer accumulates it. Mirror of the
      // backend input-resolver render branch.
      // A render node (renderNodeOf, never a type written out here): its
      // generated video URL is read off its data as the registry reads the rest.
      const renderData: Readonly<Record<string, unknown>> = src.data;
      const producedVideo = isUseCaseNodeType(src.type)
        ? usecaseHoldsVideo(src.data as Record<string, unknown>)
        : Boolean(renderData.generatedVideoUrl) || renderNodeOf(src.type)!.mediumOf(src.data as Record<string, unknown>) === "video";
      if (producedVideo) {
        if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
          inputs.videoUrlsWithSourceIds = [
            ...(inputs.videoUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "merge-video-audio") {
          if (!inputs.videoUrl) inputs.videoUrl = output;
          else inputs.audioSources = [...(inputs.audioSources ?? []), { url: output, sourceNodeId: src.id, sourceType: "video" as const }];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video");
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output;
        }
      } else if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [...(inputs.audioSources ?? []), { url: output, sourceNodeId: src.id }];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
    } else if (routedType === "suno-voice") {
      // Suno Voice persona: route voiceId → personaId on downstream music nodes.
      // No-op for non-music targets so the edge stays valid but doesn't poison
      // an unrelated string input.
      if (
        consumerType === "suno-generate" ||
        consumerType === "suno-cover" ||
        consumerType === "suno-extend"
      ) {
        const srcData = src.data as Record<string, unknown>
        inputs.personaId = output
        inputs.personaModel =
          (srcData.personaModel as string | undefined) ?? "voice_persona"
      }
    } else if (
      routedType === "suno-separate" &&
      resolvedSourceHandle != null &&
      SUNO_SEPARATE_FIELD_BY_HANDLE.has(resolvedSourceHandle)
    ) {
      // Suno-separate emits two stems (vocals / instrumental) or, in "one
      // instrument" mode, two takes (isolated / without); route the one the
      // edge's sourceHandle names. Batch 2 rename normalized `vocal-out` →
      // `vocals` and `instrumental-out` → `instrumental` — both spellings
      // accepted here as a safety net for edges that bypass loadWorkflow's
      // migration (MCP-built / scripted workflows).
      const srcData = src.data as Record<string, unknown>;
      const stemUrl = srcData[SUNO_SEPARATE_FIELD_BY_HANDLE.get(resolvedSourceHandle)!] as string | undefined;
      if (stemUrl) {
        if (consumerType === "merge-video-audio") {
          inputs.audioSources = [...(inputs.audioSources ?? []), { url: stemUrl, sourceNodeId: src.id }];
        } else {
          inputs.audioUrl = stemUrl;
        }
      }
      // A stem into Suno Convert to WAV only: the separation's task and the
      // stem's own id (the server's resolver applies the same rule). Separate
      // is no track source, so no other Suno node chains off a stem.
      if (consumerType === "suno-convert-wav") {
        const stem = sunoSeparateHandleIds(srcData, resolvedSourceHandle);
        if (stem) {
          inputs.sunoTaskId = stem.taskId;
          inputs.sunoTrackId = stem.audioId;
        } else {
          inputs.sunoStemUnavailable = srcData.engineUsed === "demucs" ? "demucs" : "no-ids";
        }
      }
    } else if (routedType === "suno-separate" && consumerType === "suno-convert-wav") {
      // A wire with no handle, or one the node does not name: the separation's
      // main stem, as the server's resolver reads it (`sunoSeparateHandleIds`).
      const stem = sunoSeparateHandleIds(src.data as Record<string, unknown>, resolvedSourceHandle);
      if (stem) {
        inputs.sunoTaskId = stem.taskId;
        inputs.sunoTrackId = stem.audioId;
      } else {
        inputs.sunoStemUnavailable = (src.data as Record<string, unknown>).engineUsed === "demucs" ? "demucs" : "no-ids";
      }
    } else if (
      routedType === "audio-separation" &&
      resolvedSourceHandle != null &&
      ["vocals", "instrumental", "drums", "bass", "other", "guitar", "piano"].includes(resolvedSourceHandle)
    ) {
      // Audio-separation (Demucs) emits up to 7 stems; route the one matching
      // the edge's sourceHandle. Handle id = stem name (vocals→vocalUrl).
      const srcData = src.data as Record<string, unknown>;
      const fieldByHandle: Record<string, string> = {
        vocals: "vocalUrl", instrumental: "instrumentalUrl", drums: "drumsUrl",
        bass: "bassUrl", other: "otherUrl", guitar: "guitarUrl", piano: "pianoUrl",
      };
      const stemUrl = srcData[fieldByHandle[resolvedSourceHandle]] as string | undefined;
      if (stemUrl) {
        if (consumerType === "merge-video-audio") {
          inputs.audioSources = [...(inputs.audioSources ?? []), { url: stemUrl, sourceNodeId: src.id }];
        } else {
          inputs.audioUrl = stemUrl;
        }
      }
    } else if (
      routedType === "text-to-speech" ||
      routedType === "generate-music" ||
      routedType === "text-to-audio" ||
      routedType === "audio-isolation" ||
      routedType === "text-to-dialogue" ||
      routedType === "suno-generate" ||
      routedType === "suno-cover" ||
      routedType === "suno-extend" ||
      routedType === "suno-separate" ||
      routedType === "audio-separation" ||
      routedType === "suno-mashup" ||
      routedType === "suno-replace-section" ||
      routedType === "suno-add-instrumental" ||
      routedType === "suno-add-vocals" ||
      routedType === "suno-convert-wav" ||
      routedType === "suno-upload-extend" ||
      routedType === "trim-audio" ||
      routedType === "mix-audio" ||
      routedType === "combine-audio" ||
      routedType === "extract-audio" ||
      routedType === "audio-fx" ||
      routedType === "voice-remix" ||
      routedType === "voice-design"
    ) {
      if (consumerType === "suno-mashup") {
        routeSunoMashupAudio(inputs, output, srcEdge.targetHandle);
      } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
        inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
        inputs.audioUrlsWithSourceIds = [
          ...(inputs.audioUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: output },
        ];
      } else if (consumerType === "merge-video-audio") {
        inputs.audioSources = [
          ...(inputs.audioSources ?? []),
          { url: output, sourceNodeId: src.id },
        ];
      } else if (consumerType === "manual-edit") {
        appendManualEditAsset(inputs, src.id, output, "audio");
      } else {
        inputs.audioUrl = output;
      }
      if (SUNO_TRACK_SOURCE_TYPES.has(src.type!)) {
        // The ACTIVE result's ids first — the track the user selected — then
        // the node-level fields (always track #1). The old order was the
        // reverse, so selecting track 2 and extending still extended track 1
        // (#819). Same reader, gate and last-wins order as the config panels'
        // `findUpstreamSunoIds` — the hint must name the track the run sends.
        const ids = readSunoIds(src.data as Record<string, unknown>);
        if (ids.trackId) inputs.sunoTrackId = ids.trackId;
        if (ids.taskId) inputs.sunoTaskId = ids.taskId;
      }
    } else if (routedType === "transcribe" || routedType === "suno-lyrics" || routedType === "suno-style-boost" || routedType === "image-to-text" || routedType === "forced-alignment" || routedType === "qa-check" || routedType === "image-critic") {
      inputs.prompt = output;
    } else if (routedType === "ai-writer" || routedType === "llm-chat") {
      inputs.prompt = output;
    } else if (routedType === "combine-text") {
      inputs.prompt = output;
    } else if (routedType === "preview") {
      inputs.prompt = output;
    } else if (routedType === "split-text") {
      inputs.prompt = output;
    } else if (routedType === "extract-field") {
      inputs.prompt = output;
    } else if (routedType === "selector") {
      // Picked/rest channel was already resolved into `output` upstream via the
      // srcListResults ternary (sourceHandle-aware). Mirror filter-list family:
      // route the scalar result into `inputs.prompt` for text-shaped consumers.
      inputs.prompt = output;
    } else if (routedType === "filter-list" || routedType === "deduplicate" || routedType === "merge-lists" || routedType === "sort-list") {
      inputs.prompt = output;
    } else if (routedType === "generate-script") {
      const handle = resolvedSourceHandle;
      const scriptNodeData = src.data as Record<string, unknown>;
      const script = getActiveScriptFromData(scriptNodeData);
      const scenes = (script?.scenes as Array<Record<string, unknown>>) ?? [];

      if (handle === "images" && scenes.length > 0) {
        const picked = scenesOnWire(scenes, srcEdge);
        // Pass generated image URLs as referenceImageUrls
        const imageUrls = scenePicturesOnWire(scenes, srcEdge);
        if (imageUrls.length > 0) {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...imageUrls];
        }
        // Also pass imagePrompts as text for generate-image list mode
        if (picked.length > 0) inputs.prompt = picked.map((s) => (s.imagePrompt as string) ?? "").join("\n");
      } else if (handle === "dialogue") {
        const lines: Array<{ speaker: string; text: string; emotion?: string }> = [];
        for (const s of scenes) {
          const dlg = s.dialogue as Array<Record<string, unknown>> | undefined;
          if (dlg) {
            for (const d of dlg) {
              lines.push({
                speaker: (d.speaker as string) ?? "",
                text: (d.text as string) ?? "",
                emotion: (d.emotion as string) ?? undefined,
              });
            }
          }
        }
        if (lines.length > 0) inputs.dialogueLines = lines;
      } else if (handle === "music") {
        const moods = new Set<string>();
        for (const s of scenes) {
          const m = s.musicMood as string | undefined;
          if (m?.trim()) moods.add(m.trim());
        }
        if (moods.size > 0) inputs.prompt = Array.from(moods).join(", ");
      } else if (handle === "sfx") {
        const effects: string[] = [];
        for (const s of scenes) {
          const fx = s.soundEffects as string[] | undefined;
          if (fx) effects.push(...fx);
        }
        if (effects.length > 0) inputs.prompt = effects.join(", ");
      } else if (handle === "characters") {
        const chars = deduplicateCharacters(scenes);
        if (chars.length > 0) inputs.scriptCharacters = chars;
      } else if (handle === "locations") {
        const locs = deduplicateLocations(scenes);
        if (locs.length > 0) inputs.scriptLocations = locs;
      } else {
        // Default "scenes" handle or null — existing behavior
        inputs.prompt = output;
      }

    } else if (routedType === "webhook-trigger") {
      // Route by param type using sourceHandle (matches backend)
      const srcData = src.data as Record<string, unknown>;
      const params = srcData.params as Array<{ id: string; name: string; type: string }> | undefined;
      if (params && params.length > 0 && resolvedSourceHandle) {
        const param = params.find((p) => p.id === resolvedSourceHandle);
        if (param) {
          if (param.type === "imageUrl") {
            inputs.imageUrl = output;
          } else if (param.type === "videoUrl") {
            if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
              inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
              inputs.videoUrlsWithSourceIds = [
                ...(inputs.videoUrlsWithSourceIds ?? []),
                { nodeId: src.id, url: output },
              ];
            } else if (consumerType === "manual-edit") {
              appendManualEditAsset(inputs, src.id, output, "video");
            } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
              // a Mix Audio track (its audio)
            } else {
              inputs.videoUrl = output;
            }
          } else if (param.type === "audioUrl") {
            if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
              inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
              inputs.audioUrlsWithSourceIds = [
                ...(inputs.audioUrlsWithSourceIds ?? []),
                { nodeId: src.id, url: output },
              ];
            } else if (consumerType === "manual-edit") {
              appendManualEditAsset(inputs, src.id, output, "audio");
            } else {
              inputs.audioUrl = output;
            }
          } else {
            inputs.prompt = output;
          }
        } else {
          inputs.prompt = output;
        }
      } else {
        inputs.prompt = output;
      }
    } else if (routedType === "schedule-trigger") {
      inputs.prompt = output;
    } else if (routedType === "social-search") {
      // Both handles are text for the target: `json` the chosen posts
      // stringified, `text` their digest (extractNodeOutput narrowed it by
      // handle). Mirrors the backend input-resolver.
      inputs.prompt = output;
    } else if (routedType === "meta-ads-scrape" || routedType === "instagram-scrape" || routedType === "site-capture") {
      // Route by the HANDLE the wire leaves (Site Capture: a still on `image`, the capture on `json`): `output` is already the featured
      // item's copy / creative url (or the stringified json) — extractNodeOutput
      // narrowed it. Mirrors the group / collect lane branch and the backend
      // input-resolver's scraper branch.
      if (resolvedSourceHandle === "image" || (routedType === "site-capture" && !resolvedSourceHandle)) {
        if (IMAGE_REFERENCE_TARGET_TYPES.has(node.type ?? "")) {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "image");
        } else {
          inputs.imageUrl = output;
        }
      } else if (resolvedSourceHandle === "video") {
        if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
          inputs.videoUrlsWithSourceIds = [...(inputs.videoUrlsWithSourceIds ?? []), { nodeId: src.id, url: output }];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video");
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output;
        }
      } else {
        inputs.prompt = output;
      }
    } else if (routedType === "web-scrape") {
      // json handle output arrives pre-stringified from extractNodeOutput
      inputs.prompt = output;
    } else if (routedType === "video-analysis" || routedType === "video-audit") {
      // Scene-breakdown JSON arrives pre-stringified from extractNodeOutput.
      // Route to prompt for generic text consumers; Extract Field / JSON Process
      // read src.data.generatedJson directly. Mirrors web-scrape's json branch —
      // without this, the src.type chain has no catch-all else and the output
      // would be silently dropped.
      //
      // video-audit is handled by the SAME branch on purpose: an audited
      // analysis is the same payload in the same field on the same handles, so
      // no consumer may be able to tell the two apart. (The audit's own
      // `analysis` INPUT is intercepted by the handle-specific block above,
      // before this source-type chain.)
      inputs.prompt = output;
    } else if (routedType === "sub-workflow" || routedType === "sub-workflow-input") {
      // Route sub-workflow output by the sourceHandle to the correct media type
      const srcData = src!.data as Record<string, unknown>;
      const routeSnapshot = srcData.routeSnapshot as { outputPorts?: Array<{ id: string; mediaType: string }> } | undefined;
      const subEdge = incomingEdges.find((e) => e.source === src!.id);
      const sourceHandle = subEdge?.sourceHandle as string | undefined;

      // Determine media type from the output port (sourceHandle = "out_<portId>")
      let mediaType: string | undefined;
      if (sourceHandle && routeSnapshot?.outputPorts) {
        const portId = sourceHandle.replace(/^out_/, "");
        const port = routeSnapshot.outputPorts.find((p) => p.id === portId);
        mediaType = port?.mediaType;
      }

      // For sub-workflow-input, determine type from __injectedPortValues mapping
      if (routedType === "sub-workflow-input") {
        const ports = srcData.ports as Array<{ id: string; mediaType: string }> | undefined;
        if (sourceHandle && ports) {
          const port = ports.find((p) => p.id === sourceHandle);
          mediaType = port?.mediaType;
        }
      }

      // Route by media type, respecting target node expectations
      if (mediaType === "image") {
        if (consumerType === "generate-image" || consumerType === "reference-board" || consumerType === "edit-image" || consumerType === "image-to-image" || consumerType === "modify-image") {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "image");
        } else {
          inputs.imageUrl = output;
        }
      } else if (mediaType === "video") {
        if (MULTI_VIDEO_INPUT_TYPES.has(node.type!)) {
          inputs.videoUrls = [...(inputs.videoUrls ?? []), output];
          inputs.videoUrlsWithSourceIds = [
            ...(inputs.videoUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "video");
        } else if (consumerType === "merge-video-audio") {
          if (!inputs.videoUrl) {
            inputs.videoUrl = output;
          } else {
            inputs.audioSources = [
              ...(inputs.audioSources ?? []),
              { url: output, sourceNodeId: src.id, sourceType: "video" as const },
            ];
          }
        } else if (appendVideoAsMixTrack(inputs, node.type, src.id, output)) {
          // a Mix Audio track (its audio)
        } else {
          inputs.videoUrl = output;
        }
      } else if (mediaType === "audio") {
        if (consumerType === "merge-video-audio") {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            { url: output, sourceNodeId: src.id },
          ];
        } else if (MULTI_AUDIO_INPUT_TYPES.has(node.type!)) {
          inputs.audioUrls = [...(inputs.audioUrls ?? []), output];
          inputs.audioUrlsWithSourceIds = [
            ...(inputs.audioUrlsWithSourceIds ?? []),
            { nodeId: src.id, url: output },
          ];
        } else if (consumerType === "manual-edit") {
          appendManualEditAsset(inputs, src.id, output, "audio");
        } else {
          inputs.audioUrl = output;
        }
      } else {
        // Default to prompt for text or any
        inputs.prompt = output;
      }
    } else if (TEXT_PRODUCER_TYPES.has(src.type ?? "")) {
      // The catch-all for text. The chain above has none, so a node the
      // connection validator accepts as a text producer (TEXT_PRODUCER_TYPES)
      // but without a branch of its own was silently dropped: a Prompt node fed
      // by Content Ideas ran with no prompt, and Telegram's three nodes fed
      // nothing either. The server routes every text source this way (backend
      // input-resolver TEXT_SOURCE_NODE_TYPES → `inputs.prompt = output`, last
      // wire wins); a type with a branch above never reaches this one.
      inputs.prompt = output;
    }
  }
  flushImageRefEdge();

  return inputs;
}

/**
 * The start and the end frame a video node's own Run in the browser sends:
 * `driving`, the picture of the list that runs the node, or what the wires bring;
 * else what the node on the frame's own input shows, or the node chosen for it in
 * the panel; and as the start frame, at last, a picture on another input.
 */
export function framesOfOwnRun(
  node: WorkflowNode,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  inputs: FrontendResolvedInputs,
  driving: string | undefined,
): { readonly startFrameUrl: string | undefined; readonly endFrameUrl: string | undefined } {
  const { selectedStartFrameNodeId, selectedEndFrameNodeId } = node.data as { readonly selectedStartFrameNodeId?: string; readonly selectedEndFrameNodeId?: string };
  const shownBy = (id: string | undefined, pip?: string | null): string | undefined => {
    const source = id ? nodes.find((n) => n.id === id) : undefined;
    return source ? extractNodeOutput(source, pip ?? undefined) : undefined;
  };
  const wireInto = (handle: string) => edges.find((e) => e.target === node.id && e.targetHandle === handle);
  const [start, end] = [wireInto("startFrame"), wireInto("endFrame")];
  // A List's picture for the start frame is the one its wire brings, or none.
  const isFromList = nodes.some((n) => n.id === start?.source && n.type === "list");
  return {
    startFrameUrl: driving
      ?? (inputs.startFrameUrl
        || (isFromList ? undefined : shownBy(start?.source, start?.sourceHandle))
        || shownBy(selectedStartFrameNodeId)
        || inputs.imageUrl),
    endFrameUrl: inputs.endFrameUrl || shownBy(end?.source, end?.sourceHandle) || shownBy(selectedEndFrameNodeId),
  };
}

/**
 * The pictures the wires of a video node bring its run as references. The
 * in-between frames of a `keyframes` model are what is wired into its Image
 * References (decided 2026-11-11): a wired asset's image is none of them.
 */
export function wiredReferencePictures(inputs: FrontendResolvedInputs, provider: string | undefined): string[] | undefined {
  return provider && hasFeature(provider, "keyframes") ? inputs.imageReferenceHandleUrls : inputs.referenceImageUrls;
}

/** The nodes whose picture Text to Video lists for its user to put in order. */
const ORDERED_IN_TEXT_TO_VIDEO: ReadonlySet<string> = new Set([
  "generate-image", "upload-image", "character", "object", "creature", "location",
  "edit-image", "image-to-image", "scene",
]);

/**
 * The same pictures as a video node's own Run in the browser sends them once its
 * user has put them in order by dragging, one for each node they come from (the
 * picture it shows): those named in the order first, the others behind them.
 * Undefined with no order set, and where none of these nodes holds a picture: the
 * Run then sends what the wires bring. A Generate Video node keeps its order as
 * `referenceImageOrder`, the older nodes as `connectedRefImageOrder`.
 *
 * Image to Video orders its references, Text to Video, which has no frame, a
 * picture on any of its inputs.
 */
export function referencePicturesInHandOrder(
  node: WorkflowNode,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  lane: "image-to-video" | "text-to-video",
  provider: string | undefined,
): string[] | undefined {
  const { connectedRefImageOrder, referenceImageOrder } = node.data as HandOrders;
  const isKeyframes = !!provider && hasFeature(provider, "keyframes");
  const isOrdered = ({ targetHandle }: WorkflowEdge): boolean =>
    isKeyframes ? referenceModalityForHandle(targetHandle) === "image" : lane === "text-to-video" || targetHandle === "references";
  const wired = sourcesInto(node.id, nodes, edges, isOrdered);
  return shownInOrder(lane === "text-to-video" ? [...new Set(wired.filter((n) => ORDERED_IN_TEXT_TO_VIDEO.has(n.type ?? "")))] : wired, connectedRefImageOrder ?? referenceImageOrder);
}

/** The same in a workflow run, for its price: the server's rule is `picturesInHandOrder` (video-reference-pictures.ts). */
export function referencePicturesInServerOrder(
  node: WorkflowNode,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  provider: string | undefined,
): string[] | undefined {
  const { connectedRefImageOrder, referenceImageOrder } = node.data as HandOrders;
  const isAnyInput = node.type === "text-to-video" && !(provider && hasFeature(provider, "keyframes"));
  const wired = sourcesInto(node.id, nodes, edges, ({ targetHandle }) => isAnyInput || referenceModalityForHandle(targetHandle) === "image");
  // A List shows no picture of its own there, a writer its words and a 3D render its clip.
  const showsPicture = (source: WorkflowNode) => source.type !== "list" && ["image", "data"].includes(outputMedium(source, undefined));
  const ordered = wired.filter((source) => (isAnyInput ? source.type === "extract-frame" || ORDERED_IN_TEXT_TO_VIDEO.has(source.type ?? "") : showsPicture(source)));
  return shownInOrder([...new Set(ordered)], node.type === "generate-video" ? referenceImageOrder : connectedRefImageOrder);
}

interface HandOrders {
  readonly connectedRefImageOrder?: readonly string[];
  readonly referenceImageOrder?: readonly string[];
}

const sourcesInto = (nodeId: string, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], counts: (edge: WorkflowEdge) => boolean): WorkflowNode[] =>
  edges.filter((e) => e.target === nodeId && counts(e)).flatMap((e) => nodes.find((n) => n.id === e.source) ?? []);

/** The picture each of these nodes shows, in the order set by hand. */
function shownInOrder(sources: readonly WorkflowNode[], order: readonly string[] | undefined): string[] | undefined {
  if (!order?.length) return undefined;
  const pictures = applyMediaOrder(sources, order).flatMap((source) => extractNodeOutput(source) || []);
  return pictures.length > 0 ? pictures : undefined;
}
