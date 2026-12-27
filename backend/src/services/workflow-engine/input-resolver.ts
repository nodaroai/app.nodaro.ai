/**
 * Input resolver — wires upstream node outputs into downstream node inputs.
 * Backend equivalent of frontend resolveNodeInputs().
 * Stateless function with no React/Zustand dependencies.
 */

import { UNIT_NODE_DESCRIPTORS, unitDescriptorOf } from "../../lib/unit-descriptors.js"
import { composeSet, unitPipKindOf, unitsWith, unitTakePipOf } from "../../lib/unit-compose.js"
// @registry-enumerates ENTITY_SUBJECT_TARGET_TYPES carries every node unit with the "input:entity-subject" capability
// @registry-enumerates TEXT_SOURCE_NODE_TYPES carries every node unit whose primary output is text
// @registry-enumerates routedAs and isUnitTakePip also ask the output pip of the one source type they are given (unitDescriptorOf)
import type {
  SimpleNode,
  SimpleEdge,
  NodeExecutionState,
  ResolvedInputs,
} from "./types.js"
import { extractSourceNodeOutput, extractSourceNodeOutputAsList, extractSavedNodeOutput, extractAllGeneratedResults, getPrimaryOutput, savedOutputFor, unitListPipItemsFor, unitLookPipJsonFor, unitTakeBatchFor, ANALYSIS_PRODUCER_TYPES, type ExtractContext } from "./output-extractor.js"
import {
  pro3DRenderShotStills
} from "@nodaro/shared/scene3d"
import {
  extractGeneratedJsonAsList,
  splitGeneratedItems,
  resolveNodeRefs,
  RESOLVED_AT_MOST,
  resolveIndex,
  selectListItems,
  type SelectorFields,
  splitByLoopDelimiter,
  compactWithRows,
  pickHeldRow,
  liveRowColumn,
  resolveListFanOut,
  type FanOutCandidate,
  type ListFanOut,
  extractReferencedLabels,
  canonicalVarName,
  REFERENCE_HANDLE_MAP,
  IMAGE_VIDEO_REFERENCE_NODE_TYPES,
  referenceModalityForHandle,
  parseGroupHandle
} from "@nodaro/shared/workflow"
import {
  SOCIAL_POST_NODE_TYPES,
  socialSearchPostVideo,
  isTelegramAccountTriggerNamedHandle,
} from "@nodaro/shared/social"
import {
  PARAMETER_NODE_TYPES,
  getParameterValue
} from "@nodaro/shared/catalogs"
import {
  FAN_OUT_EACH_TYPES,
  FAN_OUT_EACH_HANDLES,
  defaultEdgeOutputMode,
  listResultsServeHandle,
  VIDEO_PRODUCER_TYPES,
  AUDIO_PRODUCER_TYPES,
  DYNAMIC_PRODUCER_TYPES,
  isFanInEdge,
  isFanInNodeType,
  ownsItsList,
  clipNotesFrom,
  fanOutItemMeta,
  isRenderNodeType,
  isRenderDataHandle,
  rendersLatestBatch,
  loneMediaUrlKind,
  isLoneMediaLinkSource,
} from "@nodaro/shared/nodes"
import {
  editPlanSourceDurationSec,
  videoLinkPageUrl,
  VIDEO_OVERLAY_LAYER_PLAN_HANDLE,
  videoOverlaySlotOfHandle,
  videoOverlayWiredLayerKind,
  declaredOutputMediaType,
  listColumnMediaType,
} from "@nodaro/shared/video"
import {
  SUNO_TRACK_SOURCE_TYPES,
  sunoSeparateHandleIds,
} from "@nodaro/shared/models"
import { isSourceNode } from "./execution-graph.js"
import { overlayHandleIndex } from "../../providers/image/overlay-contract.js"
import { editPlanTranscriptOrigin } from "@nodaro/shared/edl"
import { editPlanProducerKind, handedOnTaskOf, runForwardedVideoLengthSec, splitMediaPartAt, type UpstreamTaskGraph } from "@nodaro/render-rules"
import { UGC_CREATOR_PICKER_TYPES, UGC_NODE_TYPES } from "@nodaro/shared/ugc"
import { outputPipSourceType } from "@nodaro/shared/entities"
import { PERSON_FIELD_BY_DIMENSION } from "@nodaro/prompts/person"
import { PICKER_CATALOGS } from "@nodaro/prompts/picker-catalogs"
import { SUBJECT_CUSTOM_AGE_KEY } from "@nodaro/prompts/prompt-builder"
import { promptPlacementField } from "@nodaro/prompts/prompt-fields"
import { CAMERA_SWITCH_SPEAKER_MAP_HANDLE, cameraSwitchSpeakerMapLanding, isUseCaseNodeType, usecaseResultIsText } from "@nodaro/render-rules"
import { usecaseSavedNodeOutput } from "./use-case-output.js"
import { routeUseCaseInput } from "./use-case-inputs.js"
import { routeUnitInput } from "./unit-inputs.js"
import { buildNodeRefMap } from "./payload-builder.js"
import { jsonArrayItems, listFor, savedDataAllowed, savedListFor, splitMediaPartsFor } from "./saved-data.js"
import { IMAGE_URL_RE, VIDEO_URL_RE, AUDIO_URL_RE } from "./inline-executor.js"

/**
 * Resolve a node's primary output from execution state or source node data.
 * Shared helper — deduplicates the check-state-then-source pattern used in
 * resolveNodeInputs, getListInputForNode, and loop column routing.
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
    const srcOutput = extractSourceNodeOutput(node, triggerData, sourceHandle, context && { nodes: context.nodes, edges: context.edges, nodeStates })
    if (srcOutput) return getPrimaryOutput(srcOutput, node.type, sourceHandle)
  }
  return undefined
}

/** An empty cell of a row-aligned list: the row has no value for this wire. */
const isBlankCell = (v: unknown): boolean => typeof v !== "string" || v.trim().length === 0

/** Does `sourceHandle` name a column of this List other than its first one? */
function isNonFirstListColumn(node: SimpleNode, sourceHandle: string | null | undefined): boolean {
  if (node.type !== "list" || !sourceHandle) return false
  const columns = node.data.columns as Array<{ handleId: string }> | undefined
  return Array.isArray(columns) && columns.findIndex((c) => c.handleId === sourceHandle) > 0
}

/**
 * The fields a picker node sets, by its catalog: the value field and every
 * dimension's field — and beside the Person catalog's age, the literal age in
 * years an `age-custom` pick reads (`SUBJECT_CUSTOM_AGE_KEY`), which a sampled
 * creator's adult floor reads too. Undefined for a node with no catalog. The
 * editor's resolver holds the same rule (node-input-resolver.ts); the two
 * resolvers' tests pin the same records.
 */
function pickerFieldsOf(type: string): readonly string[] | undefined {
  const catalog = PICKER_CATALOGS.find((c) => c.nodeType === type)
  if (!catalog) return undefined
  const fields = [...(catalog.valueField ? [catalog.valueField] : []), ...(catalog.dimensions ?? []).map((d) => d.field)]
  return fields.includes(PERSON_FIELD_BY_DIMENSION.age) ? [...fields, SUBJECT_CUSTOM_AGE_KEY] : fields
}

/** A picker node's own set fields: the fields its catalog names, an empty value (blank, none, an empty list) dropped. */
function pickerOwnFields(data: Readonly<Record<string, unknown>>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.flatMap((field) => {
    const value = data[field]
    const empty = value === undefined || value === null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0)
    return empty ? [] : [[field, value] as const]
  }))
}

/** The source type a node unit's image pip routes as (routedAs): the plain image source. */
const UNIT_IMAGE_PIP_ROUTES_AS = "upload-image"

/**
 * Whether a wire from `sourceHandle` reads the media take of a node unit whose
 * takes carry side outputs (unit-compose.ts unitTakePipOf): such a pip lists
 * only this run's takes (a run once per upstream item), never the node's saved
 * take history — each take carries its own side outputs. Mirrors the editor's
 * extractNodeOutputAsList.
 */
function isUnitTakePip(type: string, sourceHandle: string | null | undefined): boolean {
  const unit = unitDescriptorOf(type)
  return unit !== undefined && unitTakePipOf(unit, sourceHandle)
}

/**
 * The node a wire is routed as. A pip that emits a plain medium although its
 * node is no producer of it (`OUTPUT_PIP_EFFECTIVE_TYPES`: UGC Creator's
 * `image`, the UGC text pips) routes as the producer it behaves as — the type
 * the editor's validators judge the wire by — so it reaches every input it
 * connects to. Its value was read from the node itself. A node unit's image
 * pip (the pip the wire leaves; an edge naming none reads its first output)
 * routes as an image source — an Upload Image, the plain image every image
 * input takes — whatever the unit's type (decided 2026-11-11); its video and
 * audio pips route as the unit, by its producer set. Every other wire routes
 * as its node. Mirrors the frontend node-input-resolver.
 */
function routedAs(node: SimpleNode, sourceHandle: string | null | undefined): SimpleNode {
  const unit = unitDescriptorOf(node.type)
  if (unit && unitPipKindOf(unit, sourceHandle) === "image") return { ...node, type: UNIT_IMAGE_PIP_ROUTES_AS }
  const type = outputPipSourceType(node.type, sourceHandle)
  return type === node.type ? node : { ...node, type }
}

/**
 * Resolve all inputs for a target node from its upstream connected nodes.
 *
 * `listIterationIndex` is the ROW a fan-out iteration reads (`FanOutPlan.rows`),
 * not its iteration number: with Repeat xN the copies of a row share it, and a
 * row whose driving cell is empty keeps its number for the other wires. Every
 * "each" wire contributes the value of THAT row; an empty cell contributes
 * nothing — it never falls back to the list's first value.
 */
export function resolveNodeInputs(
  targetNode: SimpleNode,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
  listIterationIndex?: number,
): ResolvedInputs {
  // Build an O(1) node index once (replaces per-edge linear `allNodes.find`
  // scans, including the teleport-chain walk below).
  const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))

  const incomingEdges = edges.filter((e) => e.target === targetNode.id)
  const inputs: ResolvedInputs = {}
  const ctx = { nodes: allNodes, edges, nodeStates }

  // Prompt-handle injection control (generate-image / generate-video): a source
  // placed via {label} in the consumer's prompt/negative — or when Inject Prompt
  // is off — must NOT also flow into inputs.prompt (no double). Mirror of FE
  // node-input-resolver.ts.
  const consumerData = targetNode.data as Record<string, unknown>
  // The typed field placements are read from: `prompt`, or the node's own
  // prompt field (Generate 3D Scene's `scenePrompt`) — mirrors the frontend.
  const referencedLabels = extractReferencedLabels(
    consumerData[promptPlacementField(targetNode.type)] as string | undefined,
    consumerData.negativePrompt as string | undefined,
  )
  const promptInjectOff = consumerData.injectPrompt === false
  const negativeInjectOff = consumerData.injectNegative === false
  // Negative auto-append (and its suppression) is generate-image / generate-video
  // only — standalone i2v/t2v keep legacy negative handling.
  const isGenImageOrVideo = targetNode.type === "generate-image" || targetNode.type === "generate-video"

  // What each Image References edge added to `referenceImageUrls` — recorded
  // apart (`imageReferenceHandleUrls`) because a wired asset's images land in
  // the same list by source type. Flushed at the top of the next edge, so
  // every `continue` below is covered, and once after the loop.
  let imageRefEdgeStart: number | undefined
  const flushImageRefEdge = (): void => {
    if (imageRefEdgeStart === undefined) return
    const added = (inputs.referenceImageUrls ?? []).slice(imageRefEdgeStart)
    if (added.length > 0) inputs.imageReferenceHandleUrls = [...(inputs.imageReferenceHandleUrls ?? []), ...added]
    imageRefEdgeStart = undefined
  }

  for (const edge of incomingEdges) {
    flushImageRefEdge()
    if (referenceModalityForHandle(edge.targetHandle) === "image") imageRefEdgeStart = inputs.referenceImageUrls?.length ?? 0
    let sourceNode = nodeById.get(edge.source)
    if (!sourceNode) continue

    // The effective sourceHandle for downstream resolution. Starts as the
    // consumer-side edge's sourceHandle. If we walk through teleport
    // send/receive pairs, the consumer's edge.sourceHandle refers to the
    // teleport node's "out" port (or similar) — NOT the underlying source's
    // handle. For handle-discriminated sources like selector (picked/rest),
    // llm-chat (items vs text), and loop/list (per-column handles), we MUST
    // surface the original upstream-of-teleport edge's sourceHandle instead,
    // or downstream channel routing collapses to the default channel
    // regardless of which channel was actually wired through the teleport pair.
    let effectiveSourceHandle: string | null | undefined = edge.sourceHandle

    // Teleport transparency: resolve through the chain to the original source
    if (sourceNode.type === "teleport-send" || sourceNode.type === "teleport-receive") {
      let current = sourceNode
      let lastInEdge: SimpleEdge | undefined
      const visited = new Set<string>()
      while ((current.type === "teleport-send" || current.type === "teleport-receive") && !visited.has(current.id)) {
        visited.add(current.id)
        const inEdge = edges.find((e) => e.target === current.id)
        if (!inEdge) break
        const upstream = nodeById.get(inEdge.source)
        if (!upstream) break
        // Remember the LAST edge whose source is the final non-teleport
        // upstream — its sourceHandle is the handle on the real source
        // (e.g. selector's "picked"/"rest", llm-chat's "items").
        lastInEdge = inEdge
        current = upstream
      }
      sourceNode = current
      if (lastInEdge) effectiveSourceHandle = lastInEdge.sourceHandle
    }

    // Prompt-handle suppression (see referencedLabels above).
    if (edge.targetHandle === "prompt") {
      const lbl = canonicalVarName(((sourceNode.data as Record<string, unknown>).label as string) || sourceNode.type || sourceNode.id)
      if (promptInjectOff || referencedLabels.has(lbl)) continue
    }
    // Negative-handle suppression (generate-image / generate-video only).
    if (isGenImageOrVideo && edge.targetHandle === "negative") {
      const lbl = canonicalVarName(((sourceNode.data as Record<string, unknown>).label as string) || sourceNode.type || sourceNode.id)
      if (negativeInjectOff || referencedLabels.has(lbl)) continue
    }

    // Get output from node state or source node data
    let output: string | undefined
    // Set when this wire's list HAS the current row and the cell is empty: the
    // wire then contributes nothing for the row (no scalar fallback below).
    let rowIsEmpty = false
    const state = nodeStates[sourceNode.id]

    const edgeData = edge.data as Record<string, unknown> | undefined
    const edgeOutputMode = edgeData?.outputMode as string | undefined

    // UGC Cards' notes: each clip's warnings and real length, from UGC Clip's
    // per-item notes channel (fan-out) or its single output — never URLs (spec §6.4.3).
    if (targetNode.type === "ugc-cards" && edge.targetHandle === "notes") {
      const out = state?.output
      inputs.clipNotes = clipNotesFrom(out?.listResultMeta, out ? fanOutItemMeta(out) : undefined)
      continue
    }

    // Generate Text (llm-chat) `items` handle MUST resolve via the current
    // ===NEXT=== split (resolveLlmChatItems below), NEVER via a stale
    // `data.generatedResults` snapshot persisted from a prior browser run. The
    // generic `effectiveListResults` fan-out blocks below read
    // extractAllGeneratedResults(data) and would intercept this edge first,
    // diverging from the frontend (whose `items` handle ALWAYS splits the
    // current text). Gate both blocks off for this exact edge so it falls
    // through to the handle-aware llm-chat block. Other handles/types untouched.
    const isLlmChatItemsEdge =
      sourceNode.type === "llm-chat" && effectiveSourceHandle === "items"

    // Selector emits two channels (pickedResults + restResults) keyed by
    // edge.sourceHandle. The "rest" handle returns the unselected remainder;
    // any other handle (typically "picked", or omitted) returns the picked
    // items. Mirrors the frontend node-input-resolver.ts srcListResults
    // ternary — without this, selector outputs are invisible to the generic
    // listResults fan-out path (selector never populates state.output.listResults)
    // and the resolver falls through to extractAllGeneratedResults which reads
    // data.generatedResults (not pickedResults/restResults).
    // Saved data stands in only for a node this run did not run or gate
    // (saved-data.ts): a node that ran contributes what THIS run produced.
    const savedOk = savedDataAllowed(state)
    const selectorListResults: string[] | undefined =
      sourceNode.type === "selector"
        ? (effectiveSourceHandle === "rest"
            ? (state?.output?.restResults
                ?? (savedOk ? (sourceNode.data.restResults as string[] | undefined) : undefined))
            : (state?.output?.pickedResults
                ?? (savedOk ? (sourceNode.data.pickedResults as string[] | undefined) : undefined)))
        : undefined

    // A handle the per-iteration results do not serve (Camera Switch's
    // transcript beside its per-clip EDLs) reads its single value, in every mode.
    // Split into Chunks: its parts on this wire's pip (video or audio) — what
    // an Each wire iterates and an item / Bundle wire addresses. A wire in no
    // list mode reads the part the node's "Output Chunk" names (below).
    const splitParts = sourceNode.type === "split-media"
      ? splitMediaPartsFor(sourceNode, state, effectiveSourceHandle)
      : undefined

    const servesList = listResultsServeHandle(sourceNode.type, effectiveSourceHandle)
    // A node unit's look pip lists its own output (an array is its list), never
    // another output's (unitLookPipJsonFor; the editor's extractNodeOutputAsList).
    const unitPipJson = unitLookPipJsonFor(sourceNode, state, effectiveSourceHandle)
    // A node unit's list pip lists the files that one run made on it — nothing
    // when it holds none, never the node's take history (unitListPipItemsFor).
    const unitList = unitListPipItemsFor(sourceNode, state, effectiveSourceHandle)
    // The take pip of a unit whose takes carry side outputs lists only this
    // run's takes, never its saved take history (isUnitTakePip).
    const takeOnly = isUnitTakePip(sourceNode.type, effectiveSourceHandle)
    const effectiveListResults = isLlmChatItemsEdge || !servesList
      ? undefined
      : selectorListResults ?? splitParts ?? (unitList ? unitList.items?.slice() : unitPipJson ? jsonArrayItems(unitPipJson.value) : isUseCaseNodeType(sourceNode.type) && effectiveSourceHandle === "json" ? usecasePlanListFor(sourceNode, state, effectiveSourceHandle) : takeOnly ? unitTakeBatchFor(sourceNode, state) : listFor(sourceNode, state))
    // What a fan-out iteration indexes BY ROW: the row-aligned twin when the
    // source publishes one (Extract Field), else the list itself. Addressing by
    // position (item / item:N / range / Bundle) keeps using the public list above.
    const rowAlignedResults = servesList ? state?.output?.alignedListResults ?? effectiveListResults : undefined

    // Fan-in targets (collect): consume the entire upstream list as a single
    // `inputs.inputs` array regardless of edgeOutputMode — collect strategies
    // fold the list into one value, they are never fanned out per-item. When
    // upstream has no list (no fan-out happened), wrap its single output as
    // `[output]` so the strategy still has something to fold. Per EDGE, not per
    // node: Choose Best folds every wire, Content Ideas only its `recipes` wire
    // (its `field-brand` wire is a field) — FAN_IN_TARGETS in @nodaro/shared.
    if (isFanInEdge(targetNode.type, edge.targetHandle)) {
      // llm-chat `items` edge: the fold source is the current ===NEXT=== split
      // (not the stale-generatedResults-derived effectiveListResults, which we
      // zeroed above), so a reduce over `items` folds the same blocks the
      // frontend would. Falls through to the single-result wrap if no items.
      // Group / Collect: the fold source is the LANE bucket (every value the
      // aggregate gathered on out-<type>), read live from the graph — an
      // aggregate never executes, so it has no state.output.listResults and
      // no generatedResults for effectiveListResults to find. Without this
      // the branch fell to the single-result fallback below, which called
      // getNodeOutput WITHOUT the graph context that group/collect need to
      // compute anything, and Choose Best received zero candidates on every
      // server-side run ("no_valid_inputs: All upstream iterations failed").
      // The bucket extractor returns undefined for ≤1 item (scalar), so the
      // context-aware single fallback below still covers the one-item case.
      const isAggregate = sourceNode.type === "group" || sourceNode.type === "collect"
      const fanInList: string[] | undefined = isLlmChatItemsEdge
        ? resolveLlmChatItems(sourceNode, effectiveSourceHandle, nodeStates)
        : isAggregate
          ? extractSourceNodeOutputAsList(sourceNode, triggerData, effectiveSourceHandle, ctx)
          : effectiveListResults
      const filtered: string[] = fanInList && fanInList.length > 0
        ? selectListItems(fanInList, edgeData as SelectorFields | undefined)
        : []
      const collected: string[] = []
      for (const item of filtered) {
        if (typeof item === "string" && item.length > 0) collected.push(item)
      }
      if (collected.length > 0) {
        inputs.inputs = [...(inputs.inputs ?? []), ...collected]
        continue
      }
      // Single-result fallback — upstream wasn't fanned out. Pass the graph
      // context so group/collect can resolve their lane's first value.
      const single = getNodeOutput(sourceNode, effectiveSourceHandle, nodeStates, triggerData, ctx)
      if (single) {
        inputs.inputs = [...(inputs.inputs ?? []), single]
      }
      continue
    }

    // An Edit Plan's clips as the person's review leaves them hold "" at every
    // dropped clip (TA16). A wire that picks rows of them without iterating (a
    // selector that leaves one kept clip or none, an item pick) reads the kept
    // clip it selects, or nothing — never the scalar below, which is the plan's
    // FIRST kept clip, one this wire may not have selected. Shared with the
    // browser engine (`pickHeldRow`).
    if (sourceNode.type === "edit-plan" && effectiveListResults && effectiveListResults.length > 0) {
      const pick = pickHeldRow(effectiveListResults, edgeData as SelectorFields | undefined, listIterationIndex != null)
      if (pick.kind === "none") continue
      if (pick.kind === "value") output = pick.value
    }

    if (!output && edgeOutputMode && effectiveListResults && effectiveListResults.length > 0) {
      if (edgeOutputMode === "item") {
        // Structured item mode: use resolveIndex on itemIndex expression
        const itemIndex = edgeData?.itemIndex as string | undefined
        const idx = resolveIndex(itemIndex ?? "1", effectiveListResults.length)
        output = effectiveListResults[idx] ?? effectiveListResults[0]
      } else if (edgeOutputMode.startsWith("item:")) {
        // Legacy item:N mode (0-based index baked into mode string)
        const idx = parseInt(edgeOutputMode.split(":")[1], 10)
        output = effectiveListResults[idx] ?? effectiveListResults[0]
      } else if (edgeOutputMode === "last") {
        // "last" = "Selected" in the UI — leave output undefined so we fall
        // through to getNodeOutput below, which reads state.output (this run's
        // latest execution) or activeResultIndex (the result the user picked
        // via the carousel on the frontend). This is DIFFERENT from the word
        // "last" inside range/list expressions, where it means the final
        // array index.
      } else if (edgeOutputMode === "all") {
        const filtered = selectListItems(
          effectiveListResults,
          edgeData as SelectorFields | undefined,
        )
        // For array-accumulating targets, route each item individually
        if (ARRAY_ACCUMULATING_TYPES.has(targetNode.type)) {
          const routed = routedAs(sourceNode, effectiveSourceHandle)
          for (const item of filtered) {
            if (item) routeOutput(inputs, routed, targetNode, item, edge, edges, allNodes, nodeStates, effectiveSourceHandle)
          }
          continue
        }
        // List sources have no intrinsic media type — items can be mixed
        // photo/video, so classify per-item via URL regex instead of srcType.
        if (
          SOCIAL_POST_NODE_TYPES.has(targetNode.type) &&
          (targetNode.data?.action as string | undefined) === "post-carousel"
        ) {
          for (const item of filtered) {
            if (!item) continue
            const type = VIDEO_URL_RE.test(item) ? "video" : "photo"
            inputs.mediaItems = [...(inputs.mediaItems ?? []), { type, url: item }]
          }
          continue
        }
        // A node unit's list pip hands EVERY file, each as its own — a Bundle
        // into Generate Image's references adds each as a reference — into any
        // other target, never one ", "-joined string (decided 2026-11-11). A
        // unit target's lane input (unit-inputs.ts) takes each first, as it
        // takes any wire.
        if (unitList) {
          const routed = routedAs(sourceNode, effectiveSourceHandle)
          // A UGC node reads each wire on its own handle (`inputs.ugc`, the UGC
          // block below), never the media routes: each item lands there as the
          // editor's per-item wires do (the last one is the handle's value).
          const ugcHandle = UGC_NODE_TYPES.has(targetNode.type) && edge.targetHandle && edge.targetHandle !== "pickers" ? edge.targetHandle : undefined
          for (const item of filtered) {
            if (!item) continue
            if (ugcHandle) { inputs.ugc = { ...inputs.ugc, [ugcHandle]: item }; continue }
            if (routeUnitInput(inputs, targetNode, edge, sourceNode, effectiveSourceHandle, item, TEXT_SOURCE_NODE_TYPES)) continue
            routeOutput(inputs, routed, targetNode, item, edge, edges, allNodes, nodeStates, effectiveSourceHandle)
          }
          continue
        }
        output = filtered.join(", ")
      }
      // ("each" is resolved by the fan-out block right below — ONE place for a
      // hand-set Each and a default one, so the two cannot drift apart.)
    }

    // During fan-out: "each" mode edges from list sources should advance per iteration
    if (!output && !rowIsEmpty && listIterationIndex != null && effectiveListResults && effectiveListResults.length > 0) {
      const effectiveMode = edgeOutputMode ?? defaultEdgeOutputMode(sourceNode.type, effectiveSourceHandle)
      if (effectiveMode === "each") {
        const filtered = selectListItems(
          rowAlignedResults ?? effectiveListResults,
          edgeData as SelectorFields | undefined,
        )
        // A list with fewer rows than the fan-out starts over from its first row —
        // the same rule as a List column below and as the in-browser engine. (A
        // hand-set Each used to repeat its LAST entry here and a default one fell
        // back to the source's scalar output, so the two engines disagreed.)
        const picked = filtered.length > 0 ? filtered[listIterationIndex % filtered.length] : undefined
        if (filtered.length > 0 && isBlankCell(picked)) rowIsEmpty = true
        else output = picked
      }
    }

    // Generate Text (llm-chat) `items` handle: the ===NEXT===-split list is a
    // fan-out source exactly like loop/list. Resolve the per-iteration value
    // from the split items, honoring the edge's item/last/item:N mode + range/
    // list selector. Mirrors the loop/list per-iteration blocks (and the
    // frontend node-input-resolver). Only the explicit `items` handle splits —
    // the default/`text` handle stays scalar and falls through to getNodeOutput
    // below (full generatedText with delimiters intact).
    if (!output && !rowIsEmpty && sourceNode.type === "llm-chat" && effectiveSourceHandle === "items") {
      const raw = resolveLlmChatItems(sourceNode, effectiveSourceHandle, nodeStates)
      if (raw && raw.length > 0) {
        const ranged = selectListItems(raw, edgeData as SelectorFields | undefined)
        if (ranged.length > 0) {
          if (edgeOutputMode === "item") {
            const itemIndex = edgeData?.itemIndex as string | undefined
            output = ranged[resolveIndex(itemIndex ?? "1", ranged.length)] ?? ranged[0]
          } else if (edgeOutputMode?.startsWith("item:")) {
            const idx = parseInt(edgeOutputMode.split(":")[1], 10)
            output = ranged[idx] ?? ranged[0]
          } else if (edgeOutputMode === "last") {
            output = ranged[ranged.length - 1]
          } else if (listIterationIndex != null) {
            output = ranged[listIterationIndex % ranged.length]
          }
          // Non-iteration / non-fan-out context (listIterationIndex undefined,
          // default/each mode): leave `output` unset so it falls through to
          // getNodeOutput below — the full generatedText with its ===NEXT===
          // delimiters intact, preserving the pre-existing scalar prompt value.
        }
      }
    }

    // The row exists and this wire's cell is empty — nothing to route for it.
    if (rowIsEmpty) continue

    if (!output) {
      // Loop/list column routing: resolve correct column value by sourceHandle
      // (matches frontend). Uses resolveListLoopColumnItems which recursively
      // follows connected-mode chains (list → list → image-source), applying
      // each intermediate edge's filter. Without recursion, chains of two or
      // more connected-mode lists couldn't propagate items through the
      // orchestrator — the downstream gen-image fell back to collectAncestorRefs
      // and bypassed every filter in between.
      if (sourceNode.type === "list") {
        const items = resolveListLoopColumnItems(
          sourceNode,
          effectiveSourceHandle,
          edges,
          allNodes,
          nodeStates,
          triggerData,
          new Set(),
          nodeById,
          // In a fan-out the column is read ROW-ALIGNED (empty cells kept).
          listIterationIndex != null,
        )
        if (items && items.length > 0) {
          const filtered = selectListItems(items, edgeData as SelectorFields | undefined)
          if (filtered.length > 0) {
            if (listIterationIndex != null) {
              const picked = filtered[listIterationIndex % filtered.length]
              if (isBlankCell(picked)) rowIsEmpty = true
              else output = picked
            } else {
              output = filtered[0]
            }
          }
        }
      }

      // The row's cell is empty — do NOT fall back to the column's first value.
      if (rowIsEmpty) continue

      // A wire from a table's second (third, …) column that resolved to nothing:
      // that column holds no values. The scalar fallback below only knows the
      // table's FIRST cell, so it would hand this wire the first column's value.
      if (!output && isNonFirstListColumn(sourceNode, effectiveSourceHandle)) continue

      // Split into Chunks on a wire that picks no part itself: the part its
      // "Output Chunk" names, on the wire's pip. Mirrors the editor resolver.
      if (!output && splitParts) {
        output = splitMediaPartAt(splitParts, sourceNode.data.outputChunkIndex)
      }

      if (!output) {
        output = getNodeOutput(sourceNode, effectiveSourceHandle, nodeStates, triggerData, ctx)
      }
    }

    // UGC inputs, by the edge's target handle. Here — after the fan-out pick
    // and the scalar read, before the parameter skip and the empty-output guard
    // below — because the four creator pickers are parameter nodes. `output` is
    // this edge's already-resolved value: the fan-out iteration's item when one
    // was picked, never a fresh read of the source. Only a UGC output's empty
    // text is a value (an empty transcript is what UGC Clips said); any other
    // source's empty value is nothing wired. The Creator look (`pickers`) takes
    // each creator picker's own set fields, never its single-string value; a
    // pick that sets no field is skipped, so it never erases an earlier one,
    // and of two picks of one kind that set fields the later wins.
    // Mirrors the frontend node-input-resolver.
    if (UGC_NODE_TYPES.has(targetNode.type) && edge.targetHandle) {
      if (edge.targetHandle === "pickers") {
        const fields = UGC_CREATOR_PICKER_TYPES.has(sourceNode.type) ? pickerFieldsOf(sourceNode.type) : undefined
        const own = fields ? pickerOwnFields(sourceNode.data, fields) : {}
        if (Object.keys(own).length > 0) {
          const pickers = { ...(inputs.ugc?.pickers as Record<string, unknown> | undefined), [sourceNode.type]: own }
          inputs.ugc = { ...inputs.ugc, pickers }
        }
        continue
      }
      if (UGC_NODE_TYPES.has(sourceNode.type) ? output !== undefined : Boolean(output)) inputs.ugc = { ...inputs.ugc, [edge.targetHandle]: output }
      continue
    }

    // Replace Audio's two media inputs, by the edge's target handle: the music
    // takes an audio or a video (its sound), so the source's type cannot say
    // which input it fills. Mirrors the frontend node-input-resolver.
    if (targetNode.type === "replace-audio" && (edge.targetHandle === "in" || edge.targetHandle === "music")) {
      if (typeof output === "string" && output !== "") {
        const held = inputs.replaceAudio ?? { music: [] }
        inputs.replaceAudio = edge.targetHandle === "in" ? { ...held, video: output } : { ...held, music: [...held.music, output] }
      }
      continue
    }

    // Parameter nodes (framing, camera-motion, person, mood, etc.) are
    // additive enhancements — payload-builder's `collectCinematographyHints`
    // appends their hint to the prompt. Short-circuit the edge here so we
    // don't overwrite `inputs.prompt` with the parameter hint, which would
    // silently erase the consumer's manual prompt.
    // Slideshow's transition input consumes the transition PARAMETER node as a
    // VALUE, not a prompt hint, so it must run BEFORE the parameter
    // short-circuit below. The suno-voice → personaId trap: the routing branch
    // existed, but an empty-output guard skipped the edge and the pick
    // silently degraded to the default.
    if (targetNode.type === "slideshow" && sourceNode.type === "transition") {
      const pick = getParameterValue(sourceNode.data, "transition")
      if (pick) inputs.transition = pick
      continue
    }

    // Unconditional — NOT `!output && …`. Parameter pickers DO carry output on
    // every server-side run: orchestrator-worker seeds each one with its prompt
    // hint as a completed state (`output: { text: hint }`) for {Label} ref
    // resolution, so an output-gated skip is a no-op and the hint falls through
    // to routeOutput's `inputs.prompt = output` fallback — last edge wins, and
    // the user's wired text-prompt is silently replaced by "shot on a Cooke S4
    // cinema prime". Mirrors the frontend resolver's unconditional parameter
    // skip. `text-prompt` is both a parameter type and a text source, so the
    // text-source carve-out keeps it routing into `inputs.prompt`.
    if (PARAMETER_NODE_TYPES.has(sourceNode.type) && !TEXT_SOURCE_NODE_TYPES.has(sourceNode.type)) continue

    // A node unit's JSON and many-wire inputs, by the input they land on — before
    // the empty-output skip, so a wired JSON input that got nothing is recorded.
    if (routeUnitInput(inputs, targetNode, edge, sourceNode, effectiveSourceHandle, output, TEXT_SOURCE_NODE_TYPES)) continue

    // camera-switch's `speakerMap`: before the empty-output skip, so a wired
    // Speaker Map that produced nothing is recorded ("") and refused.
    if (targetNode.type === "camera-switch" && edge.targetHandle === CAMERA_SWITCH_SPEAKER_MAP_HANDLE) {
      const landed = cameraSwitchSpeakerMapLanding(inputs.speakerMapResult, output, { type: sourceNode.type, textSources: TEXT_SOURCE_NODE_TYPES })
      if (landed !== undefined) inputs.speakerMapResult = landed
      continue
    }

    // edit-plan's `offsets` wired but carrying no audio-sync result: record the
    // wire (null) so the payload builder fails the run rather than plan without
    // the sync the user wired (B4).
    if (!output && targetNode.type === "edit-plan" && edge.targetHandle === "offsets") {
      inputs.editPlanOffsets = null
      continue
    }

    // speaker-view's `tracks` wired but its Speaker Frames has no output (it
    // failed, or never ran): record the wire (null) so the run is refused
    // rather than rendered as v1 (§5). A real descriptor on another wire wins.
    if (!output && targetNode.type === "speaker-view" && edge.targetHandle === "tracks") {
      if (inputs.tracks === undefined) inputs.tracks = null
      continue
    }

    if (!output) continue

    // Route the output to the correct input field based on source type + target
    // node type — the source as the producer its pip behaves as (routedAs).
    routeOutput(inputs, routedAs(sourceNode, effectiveSourceHandle), targetNode, output, edge, edges, allNodes, nodeStates, effectiveSourceHandle)
  }
  flushImageRefEdge()

  // --- Post-processing: selectedNodeId fallbacks (matches frontend) ---
  // The frontend supports dropdown-selected node IDs as a fallback for finding
  // inputs when no edge is wired. Replicate that here so backend execution
  // produces the same results.
  resolveSelectedNodeFallbacks(targetNode, inputs, allNodes, nodeStates, triggerData)

  // Entity voice → text-to-speech auto-fill. Read the upstream entity's stored
  // voice DIRECTLY (NOT output-gated — a voice has no rendered output, so
  // routeOutput above never runs for a voice-only entity: the edge is skipped
  // at `if (!output) continue`). Override-safe: skip if a voice was already
  // resolved from another edge. lip-sync is intentionally excluded (no voice
  // input; its `provider` is a different, cross-enum field).
  //
  // Fires for any entity in VOICE_SOURCE_NODE_TYPES — character AND creature
  // ("talking creature", migration 220) carry the IDENTICAL `data.voice` shape,
  // so the same read works for both. Data-driven over a hardcoded single type so
  // a future voice-carrying entity only needs adding to the set.
  if (targetNode.type === "text-to-speech" && !inputs.voice) {
    for (const e of incomingEdges) {
      const src = nodeById.get(e.source)
      if (!src || !VOICE_SOURCE_NODE_TYPES.has(src.type)) continue
      const voice = (src.data as { voice?: { voiceId?: string; voiceType?: "premade" | "library" | "custom"; ttsProvider?: string } }).voice
      if (voice?.voiceId) {
        inputs.voice = voice.voiceId
        inputs.voiceType = voice.voiceType ?? "premade"
        if (voice.ttsProvider) inputs.provider = voice.ttsProvider
        break
      }
    }
  }

  return inputs
}

// ---------------------------------------------------------------------------
// Selected-node-ID fallback resolution (matches frontend execute-node.ts)
// ---------------------------------------------------------------------------

/** Mapping from selectedNodeId data field → ResolvedInputs field, per node type. */
const SELECTED_NODE_FALLBACKS: Record<string, Array<{ dataField: string; inputField: keyof ResolvedInputs; guard?: (inputs: ResolvedInputs) => boolean }>> = {
  "image-to-video": [
    { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", guard: (i) => !i.startFrameUrl && !i.imageUrl },
    { dataField: "selectedEndFrameNodeId", inputField: "endFrameUrl" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
  // Mirrors image-to-video — the generate-video node exposes the same
  // selectedStartFrame/EndFrame/Audio dropdown fallbacks. New typed-handle
  // edges (imageReferences, videoReferences, audioReferences, startFrame,
  // endFrame, audio) are handled by REFERENCE_HANDLE_MAP + the generic
  // targetHandle checks in routeOutput, so no extra entries here.
  "generate-video": [
    { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", guard: (i) => !i.startFrameUrl && !i.imageUrl },
    { dataField: "selectedEndFrameNodeId", inputField: "endFrameUrl" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
  // Trimmed sibling of generate-video's fallback above — Generate Video Pro has
  // no end frame / audio handles (see generate-video-pro-handles.ts), so only
  // the start-frame dropdown fallback applies. Mirrors the frontend's own
  // fallback in execute-node.ts (`gvpData.selectedStartFrameNodeId`).
  "generate-video-pro": [
    { dataField: "selectedStartFrameNodeId", inputField: "imageUrl", guard: (i) => !i.startFrameUrl && !i.imageUrl },
  ],
  // edit-video-pro deliberately has NO entry here (unlike its gvp sibling
  // above): it has no legacy dropdown-selected fields at all — `video` is a
  // required wired handle only. Its three payload inputs route entirely
  // through generic (non-node-type-gated) mechanisms already: `videoUrl` via
  // the default branch of routeVideoOutput, `prompt` via TEXT_SOURCE_NODE_TYPES
  // (edge.targetHandle === "prompt", handled above the edge loop), and
  // `referenceImageUrls` via REFERENCE_HANDLE_MAP's "imageReferences" key
  // (keyed by targetHandle, not targetType). Nothing to add here.
  "lip-sync": [
    { dataField: "selectedImageNodeId", inputField: "imageUrl" },
    { dataField: "selectedVideoNodeId", inputField: "videoUrl" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
  "speech-to-video": [
    { dataField: "selectedImageNodeId", inputField: "imageUrl" },
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
  // ai-avatar: audio-mode can be driven by a selected upstream audio node.
  // No selectedImageNodeId — the avatar identity comes from the avatarId
  // catalog picker, not from a wired image.
  "ai-avatar": [
    { dataField: "selectedAudioNodeId", inputField: "audioUrl" },
  ],
}

/**
 * For nodes with dropdown-selected source node IDs, resolve fallbacks when
 * no edge provides the input. Matches frontend execute-node.ts behavior.
 */
function resolveSelectedNodeFallbacks(
  targetNode: SimpleNode,
  inputs: ResolvedInputs,
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData?: Record<string, unknown>,
): void {
  const mappings = SELECTED_NODE_FALLBACKS[targetNode.type]
  if (!mappings) return

  const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))

  for (const { dataField, inputField, guard } of mappings) {
    // Skip if the input is already resolved (custom guard or simple truthy check)
    if (guard ? !guard(inputs) : inputs[inputField]) continue
    const selectedId = targetNode.data[dataField] as string | undefined
    if (!selectedId) continue
    const node = nodeById.get(selectedId)
    if (!node) continue
    // Reuse getNodeOutput, with saved-data fallback for a node this run did
    // not run or gate (saved-data.ts).
    const url = getNodeOutput(node, undefined, nodeStates, triggerData)
      ?? (savedDataAllowed(nodeStates[node.id]) ? getSavedNodeOutput(node) : undefined)
    if (url) (inputs as Record<string, unknown>)[inputField] = url
  }
}

/** Extract primary output from a node's saved data (for non-re-executed nodes). */
function getSavedNodeOutput(node: SimpleNode): string | undefined {
  const saved = extractSavedNodeOutput(node)
  return saved ? getPrimaryOutput(saved, node.type, undefined) : undefined
}

// ---------------------------------------------------------------------------
// Fan-out detection — check if a node has list input from upstream
// ---------------------------------------------------------------------------

/** Node types whose edges default to "each" output mode (fan-out). */
// Fan-out "each" default set: node types whose list output fans out one
// downstream run per element on a default (no explicit outputMode) edge.
// Single source of truth in @nodaro/shared so the backend can't drift from the
// frontend — it HAD drifted (the four list-transform types were missing here),
// silently dropping all-but-the-first item on server-side runs.
const DEFAULT_EACH_TYPES = FAN_OUT_EACH_TYPES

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
function resolveLlmChatItems(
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
 * Resolve the list of values flowing out of a list/loop column, recursively
 * following connected-mode chains and applying each edge's selector filter.
 *
 * Without this, chained connected-mode lists (e.g. gen-image → list1 → list2 →
 * gen-image2) couldn't propagate their items through the backend orchestrator,
 * because getNodeOutput on an intermediate list returned a single string with
 * no awareness of upstream accumulated results.
 *
 * Mirrors the frontend's resolveLoopColumnValues + resolveUpstreamWithEdgeFilter.
 */
/**
 * Resolve a legacy global "in" handle (connected mode) on a list/loop node.
 *
 * Old `loop` (Table) workflows wired a single upstream to a bare `"in"` target
 * handle instead of the per-column `${handleId}_in` handles; the node then
 * splits that upstream's output by the column delimiter and fans out. The
 * current list/loop node component (`loop-node.tsx::buildHandles`) no longer
 * emits an `"in"` handle, but un-migrated workflows can still carry such an
 * edge — `loop-node.tsx::connectedRows` and the frontend `resolveLoopColumnValues`
 * BOTH still resolve it. Without this, normalizing loop → list would silently
 * drop the connected-mode fan-out for those legacy nodes (the exact gap the
 * dedicated `loop` branch in `getListInputForNode` used to cover, case b).
 *
 * Applies the "in" edge's own selector internally, exactly like the per-column
 * branch; the caller's `selectListItems` then applies the consumer edge's
 * selector on top. Returns undefined when there is no "in" edge / no items.
 */
function resolveLegacyInHandleItems(
  sourceNode: SimpleNode,
  columns: Array<{ handleId: string; splitDelimiter?: string }> | undefined,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData: Record<string, unknown> | undefined,
  ctx: { nodes: SimpleNode[]; edges: SimpleEdge[] },
): string[] | undefined {
  const legacyInEdge = edges.find(
    (e) => e.target === sourceNode.id && e.targetHandle === "in",
  )
  if (!legacyInEdge) return undefined
  const upstreamNode = allNodes.find((n) => n.id === legacyInEdge.source)
  if (!upstreamNode) return undefined
  const inSelector = legacyInEdge.data as SelectorFields | undefined
  // Generate Text `items` handle is ALREADY ===NEXT===-split — pass it through
  // whole rather than re-chopping by the column delimiter.
  const llmItems = resolveLlmChatItems(upstreamNode, legacyInEdge.sourceHandle, nodeStates)
  if (llmItems) {
    const filtered = selectListItems(llmItems, inSelector)
    if (filtered.length > 0) return filtered
  }
  const upstreamText = getNodeOutput(upstreamNode, legacyInEdge.sourceHandle, nodeStates, triggerData, ctx)
  if (upstreamText) {
    const lines = splitByLoopDelimiter(upstreamText, columns)
    const filtered = selectListItems(lines, inSelector)
    if (filtered.length > 0) return filtered
  }
  return undefined
}

function resolveListLoopColumnItems(
  sourceNode: SimpleNode,
  sourceHandle: string | null | undefined,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  triggerData: Record<string, unknown> | undefined,
  visited: Set<string> = new Set(),
  // Threaded O(1) node index — built once by the top-level caller and reused
  // across recursion levels. Falls back to a local build for direct callers.
  nodeById: Map<string, SimpleNode> = new Map(allNodes.map((n) => [n.id, n] as const)),
  // Fan-out callers pass true: the column comes back ROW-ALIGNED — an empty cell
  // stays in place as "" instead of pulling the rows below it up, so two columns
  // of one table (or two Extract Field lists) still pair by row. Every other
  // caller keeps the compact "values that exist" list.
  keepEmpty = false,
): string[] | undefined {
  if (visited.has(sourceNode.id)) return undefined
  visited.add(sourceNode.id)
  const isValue = (v: unknown): v is string => typeof v === "string" && (keepEmpty || v.length > 0)

  const ctx: ExtractContext = { nodes: allNodes, edges, nodeStates }
  const columns = sourceNode.data.columns as
    | Array<{ id: string; handleId: string; type?: string; splitDelimiter?: string; connectedSourceId?: string; connectedSourceHandle?: string }>
    | undefined
  if (!columns || !sourceHandle) {
    // No typed column routing — fall back to legacy extraction.
    return extractSourceNodeOutputAsList(sourceNode, triggerData, sourceHandle, ctx)
  }
  const colIndex = columns.findIndex((c) => c.handleId === sourceHandle)
  if (colIndex < 0) {
    // The consumer's sourceHandle doesn't match a column. A legacy `"in"`
    // connected-mode edge still fans out the same split list regardless of
    // which column handle the consumer reads (the old `loop` branch checked
    // `loopInEdges` unconditionally too), so try it before legacy extraction.
    const legacyItems = resolveLegacyInHandleItems(sourceNode, columns, edges, allNodes, nodeStates, triggerData, ctx)
    if (legacyItems) return legacyItems
    return extractSourceNodeOutputAsList(sourceNode, triggerData, sourceHandle, ctx)
  }
  const col = columns[colIndex]

  // Per-column connected source: resolve upstream's items, applying this edge's filter.
  const colInEdge = edges.find(
    (e) => e.target === sourceNode.id && e.targetHandle === `${col.handleId}_in`,
  )
  if (colInEdge) {
    const upstreamNode = nodeById.get(colInEdge.source)
    if (upstreamNode) {
      const edgeSelector = colInEdge.data as SelectorFields | undefined
      let upstreamVals: string[] | undefined

      // Generate Text `items` handle: ===NEXT===-split list, ALREADY structured.
      // Return it whole (after the edge filter), bypassing the `length > 1` gate
      // and the splitByLoopDelimiter re-chop below — each block may contain
      // commas/newlines and must NOT be split by this column's delimiter.
      const llmItems = resolveLlmChatItems(upstreamNode, colInEdge.sourceHandle, nodeStates)
      if (llmItems) {
        const filtered = selectListItems(llmItems, edgeSelector)
        if (filtered.length > 0) return filtered
      }

      if (upstreamNode.type === "list") {
        // Recurse into chained lists.
        upstreamVals = resolveListLoopColumnItems(
          upstreamNode,
          colInEdge.sourceHandle,
          edges,
          allNodes,
          nodeStates,
          triggerData,
          visited,
          nodeById,
          keepEmpty,
        )
      } else if (upstreamNode.type === "selector") {
        // Selector emits picked/rest channels keyed by sourceHandle. Mirrors
        // the listResults branch below but routes by colInEdge.sourceHandle —
        // selector never populates listResults, so the generic branch would
        // miss it. Prefer state.output, fall back to data.* snapshots.
        const state = nodeStates[upstreamNode.id]
        const data = upstreamNode.data as Record<string, unknown>
        const savedOk = savedDataAllowed(state)
        const channel = colInEdge.sourceHandle === "rest"
          ? (state?.output?.restResults ?? (savedOk ? (data.restResults as string[] | undefined) : undefined))
          : (state?.output?.pickedResults ?? (savedOk ? (data.pickedResults as string[] | undefined) : undefined))
        if (channel && channel.length > 0) {
          upstreamVals = channel.filter(isValue)
        }
      } else if (upstreamNode.type === "split-media") {
        // Split into Chunks: its parts on the pip the column is wired to (this
        // run's, else its saved ones) — not a generic list, so the branch below
        // would read only the first part.
        upstreamVals = splitMediaPartsFor(upstreamNode, nodeStates[upstreamNode.id], colInEdge.sourceHandle)
      } else {
        // Non-list upstream: prefer completed state's listResults (fan-out
        // output), fall back to the node's accumulated generatedResults.
        const state = nodeStates[upstreamNode.id]
        if (state?.output?.listResults && state.output.listResults.length > 0) {
          upstreamVals = (keepEmpty ? (state.output.alignedListResults ?? state.output.listResults) : state.output.listResults).filter(isValue)
        } else if (savedDataAllowed(state)) {
          // Extract Field / JSON Process: their own saved list, never a history.
          const fromData = ownsItsList(upstreamNode.type)
            ? savedListFor(upstreamNode, state)
            : extractAllGeneratedResults(upstreamNode.data as Record<string, unknown>)
          if (fromData && fromData.length > 0) upstreamVals = fromData
        }
      }

      if (upstreamVals && upstreamVals.length > 1) {
        const filtered = selectListItems(upstreamVals, edgeSelector)
        if (filtered.length > 0) return filtered
      }

      // Single-output upstream (or no multi-item accumulation): split the
      // primary text output by this column's delimiter (default newline).
      const upstreamText = getNodeOutput(upstreamNode, colInEdge.sourceHandle, nodeStates, triggerData, ctx)
      if (upstreamText) {
        const lines = splitByLoopDelimiter(upstreamText, columns)
        if (lines.length > 0) return lines
      }
    }
  }

  // Legacy global "in" handle (connected mode), checked AFTER per-column and
  // BEFORE manual rows — mirroring the frontend `resolveLoopColumnValues`
  // ordering (per-column edge → legacy "in" → manual rows).
  const legacyItems = resolveLegacyInHandleItems(sourceNode, columns, edges, allNodes, nodeStates, triggerData, ctx)
  if (legacyItems) return legacyItems

  // Manual mode: extract column values directly from rows.
  const rows = (sourceNode.data.rows as string[][] | undefined) ?? []
  const items = keepEmpty
    ? liveRowColumn(rows, colIndex)
    : (rows.map((row) => row[colIndex]?.trim()).filter(Boolean) as string[])
  if (items.some((v) => v.length > 0)) return items

  // Legacy items-string fallback — FIRST column only. The legacy extractor reads
  // a table's first column whatever handle is asked for, so for any other column
  // it returned the WRONG column's values: a blank `negative` column wired to a
  // node's negative input received the prompts. An empty column is empty.
  if (colIndex > 0) return undefined
  return extractSourceNodeOutputAsList(sourceNode, triggerData, sourceHandle, ctx)
}

/**
 * Check if a node receives list input from any upstream source.
 * Returns the list items (string[]) if a fan-out source is found, undefined otherwise.
 * Mirrors frontend getListInputForNode() logic.
 */
export function getListInputForNode(
  targetNode: SimpleNode,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
): string[] | undefined {
  return getListFanOutForNode(targetNode, edges, nodeStates, allNodes, triggerData)?.items
}

/**
 * The fan-out a node receives: the driving items, the ROW each came from, and
 * the handle the driving list is wired to (see `@nodaro/shared` fan-out-rows).
 *
 * Nothing here depends on the order the wires were drawn in: the list holding
 * the most values sets the rows (same rule as the in-browser engine — both call
 * the shared `resolveListFanOut`); among the lists that share its rows — two
 * columns of one table — the one that feeds the prompt drives (its item is what
 * becomes the per-row prompt), and a row runs when any of them has a value in it.
 */
/**
 * A use-case node's `json` pip as a list: its plan as the person's review leaves
 * it — this run's output, else (when its saved data may stand in) its saved,
 * reviewed output — one item per kept element. Undefined for any other node or
 * pip, and for a plan that is not a list. What filter-list's collector reads
 * off it too; the editor's extractNodeOutputAsList mirrors it.
 */
function usecasePlanListFor(node: SimpleNode, state: NodeExecutionState | undefined, sourceHandle: string | null | undefined): string[] | undefined {
  if (!isUseCaseNodeType(node.type) || sourceHandle !== "json") return undefined
  const output = state?.output ?? (savedDataAllowed(state) ? usecaseSavedNodeOutput(node.data as Record<string, unknown>, node.type) : undefined)
  return jsonArrayItems(output?.json)
}

export function getListFanOutForNode(
  targetNode: SimpleNode,
  edges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
  allNodes: SimpleNode[],
  triggerData?: Record<string, unknown>,
): ListFanOut | undefined {
  // Fan-in targets consume the upstream list — they are NOT fanned out themselves.
  // Returning undefined here keeps the orchestrator from creating one execution
  // per upstream item and lets resolveNodeInputs populate `inputs.inputs` instead.
  if (isFanInNodeType(targetNode.type)) return undefined

  // Build O(1) lookup indexes once (replaces per-edge linear array scans).
  const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))
  const edgesByTarget = new Map<string, SimpleEdge[]>()
  for (const e of edges) {
    const list = edgesByTarget.get(e.target)
    if (list) list.push(e)
    else edgesByTarget.set(e.target, [e])
  }

  const ctx = { nodes: allNodes, edges, nodeStates }
  const incomingEdges = edgesByTarget.get(targetNode.id) ?? []

  // Every "each" list that could fan this node out, in wire order. A list
  // qualifies on the values it HOLDS (>1), not on its row count — an empty cell
  // is a row, but nothing runs for it.
  const candidates: FanOutCandidate[] = []
  const consider = (edge: SimpleEdge, aligned: readonly string[]): void => {
    if (compactWithRows(aligned).items.length > 1) candidates.push({ targetHandle: edge.targetHandle, aligned })
  }

  for (const edge of incomingEdges) {
    const sourceNode = nodeById.get(edge.source)
    if (!sourceNode) continue

    // Read range config from the edge
    const edgeData = edge.data as Record<string, unknown> | undefined
    const selectorArg = edgeData as SelectorFields | undefined

    // generate-script "images" handle fan-out — each scene imagePrompt becomes one item
    if (sourceNode.type === "generate-script" && edge.sourceHandle === "images") {
      const script = getActiveScriptFromState(nodeStates, edge.source)
      const scenesList = (script?.scenes as Array<Record<string, unknown>>) ?? []
      if (scenesList.length > 1) {
        const items = scenesList.map((s) => (s.imagePrompt as string) ?? "")
        consider(edge, selectListItems(items, selectorArg))
        continue
      }
    }

    // Generate Text (llm-chat) "items" handle → ===NEXT===-split list (fan-out).
    // This handle is NOT in DEFAULT_EACH_TYPES, so the generic outputMode gate
    // below would default it to "last" and `continue` (no fan-out) — it must be
    // resolved here, handle-aware. The default/`text` handle is left to the
    // generic path, where llm-chat is a scalar source (no fan-out). Mirrors the
    // frontend node-input-resolver getListInputForNode branch. Honors the edge's
    // range/list selector. item/last/item:N pick a single value → no fan-out.
    if (sourceNode.type === "llm-chat" && edge.sourceHandle === "items") {
      const llmEdgeMode = edgeData?.outputMode as string | undefined
      if (llmEdgeMode === "item" || llmEdgeMode === "last" || llmEdgeMode?.startsWith("item:")) {
        continue
      }
      const raw = resolveLlmChatItems(sourceNode, edge.sourceHandle, nodeStates)
      if (raw && raw.length > 0) consider(edge, selectListItems(raw, selectorArg))
      continue
    }

    // Check outputMode from edge data — only fan-out if mode is "each"
    // List/loop/split-text edges default to "each"; all other edges default to "last"
    const edgeOutputMode = edgeData?.outputMode as string | undefined
    const outputMode = edgeOutputMode ?? defaultEdgeOutputMode(sourceNode.type, edge.sourceHandle)
    if (outputMode !== "each") continue

    // 1. List node (also covers legacy `loop`, normalized to `list` upstream of
    //    this code) — use the recursive resolver for connected-mode chains.
    //    `resolveListLoopColumnItems` handles all three legacy loop modes:
    //    per-column `${handleId}_in` edges, the global `"in"` connected handle,
    //    and manual-mode column rows. See loop-list-fanout-parity.test.ts.
    //    Row-aligned (keepEmpty): an empty cell is a hole, not a missing row.
    if (sourceNode.type === "list") {
      const items = resolveListLoopColumnItems(
        sourceNode,
        edge.sourceHandle,
        edges,
        allNodes,
        nodeStates,
        triggerData,
        new Set(),
        nodeById,
        true,
      )
      if (items && items.length > 1) consider(edge, selectListItems(items, selectorArg))
      continue
    }

    // 2. Split-text node — read splitResults from completed state
    if (sourceNode.type === "split-text") {
      const state = nodeStates[sourceNode.id]
      if (state?.output?.splitResults && state.output.splitResults.length > 1) {
        consider(edge, selectListItems(state.output.splitResults, selectorArg))
      }
      continue
    }

    // 3. Selector — picked vs rest channel selected by edge.sourceHandle.
    //    Mirrors the filter-list family but routes by handle. Selector never
    //    populates listResults, so the generic block below would miss its
    //    output entirely. Prefer state.output, fall back to data.* snapshots
    //    for nodes that ran in a previous session.
    const state = nodeStates[sourceNode.id]
    const savedOk = savedDataAllowed(state)
    if (sourceNode.type === "selector") {
      const data = sourceNode.data as Record<string, unknown>
      const channel = edge.sourceHandle === "rest"
        ? (state?.output?.restResults ?? (savedOk ? (data.restResults as string[] | undefined) : undefined))
        : (state?.output?.pickedResults ?? (savedOk ? (data.pickedResults as string[] | undefined) : undefined))
      if (channel && channel.length > 1) consider(edge, selectListItems(channel, selectorArg))
      continue
    }

    // 3a. Split into Chunks on an Each wire: its parts on the wire's pip
    //     (video or audio), this run's or — when allowed — its saved ones.
    //     It never populates listResults (two lists, one per pip).
    if (sourceNode.type === "split-media") {
      const parts = splitMediaPartsFor(sourceNode, state, edge.sourceHandle)
      if (parts && parts.length > 1) consider(edge, selectListItems(parts, selectorArg))
      continue
    }

    // 3b. An Edit Plan: the clips it holds in this run, else its saved clips as
    //     the person's review leaves them (`listFor` → `editPlanSavedOutput`):
    //     the PLAN's rows, with "" at every dropped clip (TA13, TA16). Never the
    //     generic fallbacks below, which re-read the raw plan and would run the
    //     dropped clips too (one kept clip of four would fan out over all four).
    if (sourceNode.type === "edit-plan") {
      const items = listFor(sourceNode, state)
      if (items && items.length > 1) consider(edge, selectListItems(items, selectorArg))
      continue
    }

    // 4a. A node that ran once per upstream item (Camera Switch per clip): its
    //     "each" handle lists THIS run's per-item results, else its last saved
    //     batch — never its accumulated history; its other handles never list.
    if (Object.prototype.hasOwnProperty.call(FAN_OUT_EACH_HANDLES, sourceNode.type)) {
      if (!listResultsServeHandle(sourceNode.type, edge.sourceHandle)) continue
      const items = listFor(sourceNode, state)
      if (items && items.length > 1) consider(edge, selectListItems(items, selectorArg))
      continue
    }

    // 4b. A render whose descriptor reads its latest batch (Apply EDL) on its
    //     media handle: THIS run's per-clip results, else its LATEST saved
    //     batch only — never its accumulated history, which holds earlier runs'
    //     clips too (TA6, decided 2026-10-04). A render that ran once lists
    //     nothing: the edge reads its one result. Its `json` handle keeps the
    //     generic path below.
    if (rendersLatestBatch(sourceNode.type) && edge.sourceHandle !== "json") {
      const items = listFor(sourceNode, state)
      if (items && items.length > 1) consider(edge, selectListItems(items, selectorArg))
      continue
    }

    // 4b'. A use-case node's `json` pip: its plan's list as the person's review
    //     leaves it — this run's output, else its saved (reviewed) output —
    //     exactly what a list collector (filter-list) reads off it. Never the
    //     generic fallbacks below, which re-read the raw plan and would run a
    //     dropped chapter too. Mirrors the editor's extractNodeOutputAsList.
    if (isUseCaseNodeType(sourceNode.type) && edge.sourceHandle === "json") {
      const items = usecasePlanListFor(sourceNode, state, edge.sourceHandle)
      if (items) consider(edge, selectListItems(items, selectorArg))
      continue
    }

    // 4c. A node unit's list pip lists the files that one run made on it — never
    //     the node's take history, nor another output's (unitListPipItemsFor;
    //     the editor's extractNodeOutputAsList). An edge with no mode on it is
    //     an Each wire (defaultEdgeOutputMode, above).
    const unitList = unitListPipItemsFor(sourceNode, state, edge.sourceHandle)
    if (unitList) {
      if (unitList.items) consider(edge, selectListItems(unitList.items.slice(), selectorArg))
      continue
    }

    // 4c'. A node unit's look pip lists its own output (an array is its list) —
    //     never another output's (unitLookPipJsonFor; the editor's extractNodeOutputAsList).
    const unitJson = unitLookPipJsonFor(sourceNode, state, edge.sourceHandle)
    if (unitJson) {
      const items = jsonArrayItems(unitJson.value)
      if (items) consider(edge, selectListItems(items, selectorArg))
      continue
    }

    // 4. Any node with listResults from a prior fan-out execution — read through
    //    its row-aligned twin when it publishes one (Extract Field), so its holes
    //    keep the rows of a sibling list in place.
    if (state?.output?.listResults && state.output.listResults.length > 1) {
      const before = candidates.length
      consider(edge, selectListItems(state.output.alignedListResults ?? state.output.listResults, selectorArg))
      if (candidates.length > before) continue
    }

    // 4d. The take pip of a node unit whose takes carry side outputs lists only
    //     its batch of takes from a run once per upstream item — this run's
    //     (step 4), else its saved last batch — never its saved take history
    //     (steps 5–6), each take carrying its own side outputs (isUnitTakePip).
    if (isUnitTakePip(sourceNode.type, edge.sourceHandle)) {
      const batch = unitTakeBatchFor(sourceNode, state)
      if (batch && batch.length > 1) consider(edge, selectListItems(batch, selectorArg))
      continue
    }

    // A node this run ran (or gated) holds only what THIS run produced: a JSON
    // array it made (web-scrape) is its list; its saved results are not.
    if (!savedOk) {
      const runJson = jsonArrayItems(state?.output?.json)
      if (runJson) consider(edge, selectListItems(runJson, selectorArg))
      continue
    }

    // 5. Extract Field / JSON Process: their own saved list (or Extract Field's
    //    JSON value) — never a history in generatedResults (saved-data.ts).
    if (ownsItsList(sourceNode.type)) {
      const own = savedListFor(sourceNode, state)
      if (own) consider(edge, selectListItems(own, selectorArg))
      continue
    }

    // 5b. Fallback: accumulated generatedResults from multiple manual runs
    const savedResults = extractAllGeneratedResults(
      sourceNode.data as Record<string, unknown>,
    )
    if (savedResults) {
      const before = candidates.length
      consider(edge, selectListItems(savedResults, selectorArg))
      if (candidates.length > before) continue
    }

    // 6. JSON array output (e.g. web-scrape generatedJson) — each element is one list item
    const jsonItems = extractGeneratedJsonAsList(sourceNode.data as Record<string, unknown>)
    if (jsonItems) consider(edge, selectListItems(jsonItems, selectorArg))
  }

  // The shared resolver picks the primary (the list holding the most values —
  // this used to be "whichever wire came first", so the wire order decided how
  // many times the node ran, and the editor's xN badge disagreed with the run)
  // and settles it with the lists that share its rows.
  const direct = resolveListFanOut(candidates, targetNode.type)
  if (direct) return direct

  // Transitive fan-out: if a direct parent is a text-prompt whose own upstream
  // is a list-like node with "each" mode, resolve the text template per item.
  for (const edge of incomingEdges) {
    const sourceNode = nodeById.get(edge.source)
    if (!sourceNode || sourceNode.type !== "text-prompt") continue

    const sourceIncoming = edgesByTarget.get(sourceNode.id) ?? []
    for (const srcEdge of sourceIncoming) {
      const listNode = nodeById.get(srcEdge.source)
      if (!listNode || !DEFAULT_EACH_TYPES.has(listNode.type)) continue

      const gpEdgeMode = (srcEdge.data as Record<string, unknown> | undefined)
        ?.outputMode as string | undefined
      if ((gpEdgeMode ?? "each") !== "each") continue

      // Read range config from the upstream edge
      const gpData = srcEdge.data as Record<string, unknown> | undefined

      // Get list items — list routes through extractSourceNodeOutputAsList
      // (which handles its columns+rows); split-text reads its splitResults
      // from execution state.
      let listItems: string[] | undefined
      if (listNode.type === "list") {
        listItems = extractSourceNodeOutputAsList(listNode, triggerData, srcEdge.sourceHandle, ctx)
      } else if (listNode.type === "split-text") {
        const st = nodeStates[listNode.id]
        if (st?.output?.splitResults && st.output.splitResults.length > 1) {
          listItems = st.output.splitResults
        }
      }
      if (!listItems || listItems.length <= 1) continue

      // Apply range/list selection from the upstream edge
      const filtered = selectListItems(
        listItems,
        gpData as SelectorFields | undefined,
      )
      if (filtered.length <= 1) continue

      // Build ref map for the text-prompt to resolve nested refs
      const refMap = buildNodeRefMap(sourceNode.id, {
        nodes: allNodes,
        edges,
        nodeStates,
      })
      const listLabel = (listNode.data.label as string) || listNode.type || listNode.id
      const sourceText = (sourceNode.data.text as string) || ""

      const resolvedItems: string[] = []
      let length = 0
      for (const item of filtered) {
        const itemMap = new Map(refMap)
        itemMap.set(listLabel, item)
        const resolved = resolveNodeRefs(sourceText, itemMap)
        length += resolved.length
        if (length > 10 * RESOLVED_AT_MOST) throw new Error("The texts this list makes are too long together. Use fewer rows, or a shorter text.")
        resolvedItems.push(resolved)
      }
      // A per-item TEMPLATE, not a column: it has no holes and no siblings to
      // stay aligned with, so its rows are simply 0..n-1. It drives through the
      // text-prompt's own wire into the target.
      if (resolvedItems.length > 1) {
        return { items: resolvedItems, rowIndices: resolvedItems.map((_, i) => i), targetHandle: edge.targetHandle }
      }
    }
  }

  return undefined
}

// ---------------------------------------------------------------------------
// Routing helpers — reduce repetition for audio/video target routing
// ---------------------------------------------------------------------------

/** Consumers that take an incoming plain image as a REFERENCE (accumulated
 *  into referenceImageUrls[]) rather than as the single subject imageUrl.
 *  Same set the per-source image branches below spell out inline. */
const IMAGE_REFERENCE_TARGET_TYPES = new Set([
  "generate-image",
  "reference-board",
  "edit-image",
  "image-to-image",
  "modify-image",
  "video-to-video",
  "switchx",
])

/** Route an audio output to the correct input field based on target node type. */
function routeAudioOutput(
  inputs: ResolvedInputs,
  output: string,
  targetType: string,
  sourceNodeId: string,
  /** The pip the wire enters (Song Mashup: which song it is). */
  targetHandle?: string | null,
): void {
  if (targetType === "mix-audio" || targetType === "combine-audio" || targetType === "assemble-narrated-video") {
    inputs.audioUrls = [...(inputs.audioUrls ?? []), output]
    inputs.audioUrlsWithSourceIds = [...(inputs.audioUrlsWithSourceIds ?? []), { nodeId: sourceNodeId, url: output }]
  } else if (targetType === "merge-video-audio") {
    inputs.audioSources = [
      ...(inputs.audioSources ?? []),
      { url: output, sourceNodeId },
    ]
  } else if (targetType === "suno-mashup") {
    // Song 1 is the Audio 1 pip and song 2 the Audio 2 pip, whatever order the
    // wires were made in: the Vocals choice "Song 1's words" names the pip. A
    // wire on neither (an older graph) fills the first free song, as before.
    if (targetHandle === "audio2") {
      inputs.audioUrl2 = output
    } else if (targetHandle === "audio1" || !inputs.audioUrl) {
      inputs.audioUrl = output
    } else {
      inputs.audioUrl2 = output
    }
  } else {
    inputs.audioUrl = output
  }
}

/** Route a video output to the correct input field based on target node type.
 *  `duration` is the upstream node's video duration (seconds) when known —
 *  attached to `videoUrl` (single-input nodes like trim-video / loop-video)
 *  and to per-entry `videoUrlsWithSourceIds` rows (combine-videos), so the
 *  payload-builder can build aligned upstreamDurations / upstreamDuration.
 *  Required, so no video route can forget it: callers read it with
 *  `runForwardedVideoLengthSec` (@nodaro/render-rules) — the editor's run
 *  reads the same — so a chain, a list row and an upload are charged at the
 *  length the run estimates price them at. */
function routeVideoOutput(
  inputs: ResolvedInputs,
  output: string,
  targetType: string,
  sourceNodeId: string,
  duration: number | undefined,
  /** The pip the wire enters, where a lane decides by it (Generate Image's `videoReference`). */
  targetHandle?: string | null,
): void {
  if (targetType === "combine-videos" || targetType === "assemble-narrated-video") {
    inputs.videoUrls = [...(inputs.videoUrls ?? []), output]
    inputs.videoUrlsWithSourceIds = [
      ...(inputs.videoUrlsWithSourceIds ?? []),
      { nodeId: sourceNodeId, url: output, duration },
    ]
  } else if (targetType === "merge-video-audio") {
    if (!inputs.videoUrl) {
      inputs.videoUrl = output
      if (duration !== undefined) inputs.videoDuration = duration
    } else {
      inputs.audioSources = [
        ...(inputs.audioSources ?? []),
        { url: output, sourceNodeId, sourceType: "video" as const },
      ]
    }
  } else if (IMAGE_VIDEO_REFERENCE_NODE_TYPES.has(targetType) && targetHandle === "videoReference") {
    // Generate Image / Modify Image take a video only as a reference (their
    // `videoReference` handle, decided 2026-12-23): a group's, a scraper's or
    // a trigger's video lane on it lands where the direct wire does.
    inputs.referenceVideoUrls = [...(inputs.referenceVideoUrls ?? []), output]
  } else if (targetType === "mix-audio") {
    // A video into Mix Audio is a track: the mix reads its audio stream
    // (ffmpeg maps [i:a] on every input). Before this branch the URL landed on
    // `videoUrl`, which Mix Audio never reads, and the track was silently
    // dropped — the canvas has always allowed a render's media into `in`.
    inputs.audioUrls = [...(inputs.audioUrls ?? []), output]
    inputs.audioUrlsWithSourceIds = [
      ...(inputs.audioUrlsWithSourceIds ?? []),
      { nodeId: sourceNodeId, url: output },
    ]
  } else {
    inputs.videoUrl = output
    if (duration !== undefined) inputs.videoDuration = duration
  }
}

/** A social post's text-shaped wire (Extract Field over a saved record, a JSON
 *  field, a Generate Text answer) whose WHOLE value is one media link carries
 *  the medium, not a caption: a publisher reading an article's stored cover
 *  posts the picture (decided 2026-10-08). The rule — what counts as one media
 *  link, which sources are text-shaped — is `@nodaro/shared`'s, so the editor's
 *  resolver agrees by construction. A text-only action (`post-text`) keeps its
 *  text, and a real media wire already in the slot is never displaced. Returns
 *  whether the value was consumed as media. */
function routeLoneMediaLinkToSocialPost(inputs: ResolvedInputs, src: SimpleNode, target: SimpleNode, output: string): boolean {
  if (!isLoneMediaLinkSource(src.type) || target.data.action === "post-text") return false
  const kind = loneMediaUrlKind(output)
  if (kind === null) return false
  const url = output.trim()
  if (kind === "video") {
    if (!inputs.videoUrl) routeVideoOutput(inputs, url, target.type, src.id, undefined)
  } else if (!inputs.imageUrl) {
    inputs.imageUrl = url
  }
  return true
}

// ---------------------------------------------------------------------------
// Media type sets for source type classification
// ---------------------------------------------------------------------------

// The text sources: these, and a unit whose primary output (its first, what an
// edge naming no pip reads — the editor's unitOutputValue rule) is text.
export const TEXT_SOURCE_NODE_TYPES = composeSet("TEXT_SOURCE_NODE_TYPES", new Set([
  "text-prompt",
  "list",
  "transcribe",
  "suno-lyrics",
  "image-to-text",
  "ai-writer",
  "llm-chat",
  "combine-text",
  "split-text",
  "extract-field",
  "suno-style-boost",
  "forced-alignment",
  "qa-check",
  "image-critic",
  // Scene-breakdown JSON pre-stringified by getHandleOutput — routes into
  // inputs.prompt for text consumers (mirrors frontend TEXT_PRODUCER_TYPES).
  // video-audit is listed alongside on purpose: its output IS an analysis (the
  // corrected one) in the same field on the same handles, so it must reach a
  // text consumer exactly the way a raw analysis does. (The audit's own
  // `analysis` INPUT is intercepted in routeOutput before this set is consulted.)
  "video-analysis",
  "video-audit",
  // Incoming Telegram message (bot or connected account) — text is the primary output.
  "telegram-trigger",
  "telegram-account-trigger",
  // Telegram Channel Feed — the recent posts' text.
  "telegram-channel-feed",
  // Collections — Read Collection's digest, Save to Collection's headline.
  "collection-read",
  "collection-write",
  // Read Inspiration / Read Competitor — the posts' digest (or the posts as JSON).
  "inspiration-read",
  "competitor-read",
  // Content Recipe (the readable recipe) and Content Ideas (one brief per idea,
  // or the digest) — text is the primary output of both.
  "content-recipe",
  "content-ideas",
]), UNIT_NODE_DESCRIPTORS.filter((u) => u.handles.outputs[0]?.kind === "text").map((u) => u.type))

// Preview routes by actual media type, not always to text (handled in routeOutput)
// Social-media-format may produce images (handled in routeOutput)

/** Target node types that accumulate inputs into arrays (videoUrls, audioUrls,
 *  imageUrls). image-collage collects every upstream image into imageUrls[].
 *  assemble-narrated-video accumulates BOTH videoUrls (its "video" handle) and
 *  audioUrls (its "audio" handle) — per-item routing below dispatches each
 *  list element through routeOutput, which re-checks edge.targetHandle so a
 *  list wired to either handle lands in the right array instead of being
 *  joined into a single comma-separated string. */
const ARRAY_ACCUMULATING_TYPES = new Set(["combine-videos", "mix-audio", "combine-audio", "image-collage", "assemble-narrated-video", "slideshow"])

// REFERENCE_HANDLE_MAP now lives in `@nodaro/shared` (single source of truth):
// the same 6 legacy + canonical handle aliases drive BOTH this resolver's
// reference-URL routing (`inputs[refHandleKey]` below) AND the positional
// `{image:N}` token COUNTS in the FE preview / FE run / BE payload-builder. The
// object indexes identically, so `REFERENCE_HANDLE_MAP[edge.targetHandle ?? ""]`
// behavior is unchanged.

const ENTITY_NODE_TYPES = new Set(["character", "face", "object", "creature", "location"])

/** Targets whose wired entity is the node's SUBJECT — it lands in `imageUrl` —
 *  rather than one more reference image (`referenceImageUrls`, every other
 *  target). Legacy rows ∪ every node unit declaring the "input:entity-subject"
 *  capability (tools/units/capabilities.mjs), so a migrated node is never named
 *  here. The editor's twin is `ENTITY_SUBJECT_TARGET_TYPES` in
 *  frontend/src/components/editor/workflow-editor/node-input-resolver.ts,
 *  composed from the same capability. */
export const ENTITY_SUBJECT_TARGET_TYPES: ReadonlySet<string> = composeSet(
  "ENTITY_SUBJECT_TARGET_TYPES",
  new Set(["lip-sync", "speech-to-video", "motion-transfer", "ai-avatar", "still-to-video"]),
  unitsWith(UNIT_NODE_DESCRIPTORS, "input:entity-subject"),
)

// Entity node types that carry a stored `data.voice` (the character voice
// shape) which auto-fills a connected text-to-speech node. character + creature
// share the identical column/shape (migration 220 "talking creature"); object /
// location / face have no voice. Single source for the TTS auto-wire above.
const VOICE_SOURCE_NODE_TYPES = new Set(["character", "creature"])

// Derived from the shared VIDEO_PRODUCER_TYPES single source of truth, minus the
// two pure-source types (upload-video / youtube-video) which routeOutput handles
// via isVideoSourceType + dedicated source branches. Deriving — rather than a
// hand-maintained copy — keeps this in lock-step with the producer set; the
// prior copy had drifted, dropping face-swap / remove-audio video output into
// the `prompt` fallback on server-side DAG runs.
const VIDEO_OUTPUT_NODE_TYPES = new Set(
  [...VIDEO_PRODUCER_TYPES].filter((t) => t !== "upload-video" && t !== "youtube-video"),
)

// Derived from the shared AUDIO_PRODUCER_TYPES single source of truth, minus the
// pure-source types (upload-audio / reference-audio), adjust-volume (a
// dynamic passthrough routed by its runtime lastInputType in its own branch)
// and pitch-tempo (routed by what it produced, in its own branch).
// Deriving keeps it lock-step with the producer set; the prior hand-maintained
// copy had drifted, dropping extract-audio output into the `prompt` fallback.
const AUDIO_OUTPUT_NODE_TYPES = new Set(
  [...AUDIO_PRODUCER_TYPES].filter(
    (t) => t !== "upload-audio" && t !== "reference-audio" && t !== "adjust-volume" && t !== "pitch-tempo",
  ),
)

const IMAGE_SOURCE_NODE_TYPES = new Set([
  "generate-image", "reference-board", "edit-image", "image-to-image", "modify-image",
  "upscale-image", "remove-background", "upload-image", "extract-frame",
])

/**
 * The upstream node's provider task, handed on to the nodes that work on a
 * generation BY its task — Extend Video (VEO, Runway, Grok) and Upscale Video
 * (VEO, Seedance HD) — beside its video, whichever pip the wire lands on (the
 * canvas wires the `video` pip). Only the source's OWN run's output task —
 * its output's in this run, else as its data records it (a skipped or frozen
 * node: a generation's `kieTaskId`, an extension's `outputKieTaskId`, never
 * the task an Extend or Upscale node works on) — and only when what made it
 * fits the target (`handedOnTaskOf`, the editor's rule too): a mis-wired node
 * gets none and keeps the refusal it gives without one.
 */
function passUpstreamKieTaskId(
  inputs: ResolvedInputs,
  src: SimpleNode,
  target: SimpleNode,
  allNodes: SimpleNode[],
  allEdges: SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState>,
): void {
  const task = handedOnTaskOf(target, src, upstreamTaskGraph(allNodes, allEdges, nodeStates))
  if (task) inputs.kieTaskId = task
}

/** The graph an upstream task is read in on a server run: a node that ran in it hands on its output's task. */
export function upstreamTaskGraph(
  nodes: readonly SimpleNode[],
  edges: readonly SimpleEdge[],
  nodeStates: Record<string, NodeExecutionState> | undefined,
): UpstreamTaskGraph {
  return { nodes, edges, runOutputTaskOf: (id) => nodeStates?.[id]?.output?.kieTaskId }
}

function isVideoSourceType(srcType: string): boolean {
  return VIDEO_OUTPUT_NODE_TYPES.has(srcType) || srcType === "upload-video" || srcType === "youtube-video"
}

function isImageSourceType(srcType: string): boolean {
  return IMAGE_SOURCE_NODE_TYPES.has(srcType) || ENTITY_NODE_TYPES.has(srcType)
}

/** The ids stored on a Suno node: active result first, node-level fields as the fallback (mirrors frontend `readSunoIds`). */
function readSunoIdsFromData(data: Record<string, unknown>): { trackId?: string; taskId?: string } {
  const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
  const results = data.generatedResults as ReadonlyArray<Record<string, unknown>> | undefined
  const activeIndex = typeof data.activeResultIndex === "number" ? data.activeResultIndex : 0
  const active = activeIndex >= 0 ? results?.[activeIndex] : undefined
  return {
    trackId: str(active?.sunoTrackId) ?? str(data.sunoTrackId),
    taskId: str(active?.sunoTaskId) ?? str(data.sunoTaskId),
  }
}

/**
 * Did this dual-mode node (audio or video out) produce a video? What it made
 * in this run decides; its saved video counts only where saved data may stand
 * in — a node that ran in audio mode this run must never route its audio as
 * the video it made last time.
 */
function producedVideoIn(src: SimpleNode, nodeStates: Record<string, NodeExecutionState>): boolean {
  const state = nodeStates[src.id]
  if (state?.output?.videoUrl) return true
  return savedDataAllowed(state) && Boolean(src.data.generatedVideoUrl)
}

// Suno-id sources: `SUNO_TRACK_SOURCE_TYPES` from @nodaro/shared — one set with
// the canvas resolver and the config panels' "Inherited" hint (#819).

// ---------------------------------------------------------------------------
// Generate-script helpers
// ---------------------------------------------------------------------------

function getActiveScriptFromState(nodeStates: Record<string, NodeExecutionState>, nodeId: string): Record<string, unknown> | undefined {
  const state = nodeStates[nodeId]
  return state?.output?.script as Record<string, unknown> | undefined
}

function deduplicateCharacters(scenes: Array<Record<string, unknown>>): Array<{ name: string; description: string; mood?: string; action?: string; position?: string }> {
  const seen = new Map<string, { name: string; description: string; mood?: string; action?: string; position?: string }>()
  for (const scene of scenes) {
    const chars = scene.characters as Array<string | Record<string, unknown>> | undefined
    if (!chars) continue
    for (const c of chars) {
      if (typeof c === "string") {
        const key = c.toLowerCase()
        if (!seen.has(key)) seen.set(key, { name: c, description: "" })
      } else {
        const name = (c.name as string) ?? ""
        const key = name.toLowerCase()
        if (!seen.has(key)) seen.set(key, { name, description: (c.description as string) ?? "", mood: (c.mood as string) ?? undefined, action: (c.action as string) ?? undefined, position: (c.position as string) ?? undefined })
      }
    }
  }
  return Array.from(seen.values())
}

function deduplicateLocations(scenes: Array<Record<string, unknown>>): Array<{ name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }> {
  const seen = new Map<string, { name: string; description: string; timeOfDay: string; weather?: string; lighting?: string }>()
  for (const scene of scenes) {
    const loc = scene.location as Record<string, unknown> | undefined
    if (!loc) continue
    const name = (loc.name as string) ?? ""
    const key = name.toLowerCase()
    if (!seen.has(key)) seen.set(key, { name, description: (loc.description as string) ?? "", timeOfDay: (loc.timeOfDay as string) ?? "", weather: (loc.weather as string) ?? undefined, lighting: (loc.lighting as string) ?? undefined })
  }
  return Array.from(seen.values())
}

// ---------------------------------------------------------------------------
// Main routing function
// ---------------------------------------------------------------------------

function routeOutput(
  inputs: ResolvedInputs,
  src: SimpleNode,
  target: SimpleNode,
  output: string,
  edge: SimpleEdge,
  allEdges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  /** The handle the wire leaves on `src`, through any teleport (`edge.sourceHandle` is the teleport's). */
  sourceHandle: string | null | undefined,
): void {
  const srcType = src.type
  const targetType = target.type
  // The length the run hands a length-priced step for a video this wire
  // carries — the one read both engines charge Trim / Loop / Combine Videos
  // by (`runForwardedVideoLengthSec`): a chain's passed-on length, a list
  // row's own, a render's measured cut, an upload's recorded length.
  const lengthOf = (url: string): number | undefined =>
    runForwardedVideoLengthSec(src.id, url, allNodes, allEdges, (id) => nodeStates[id]?.output)

  // Component-specific target routing — route by handle ID, not media type.
  if (target.type === "component" && edge.targetHandle?.startsWith("in_")) {
    const handleId = edge.targetHandle.replace(/^in_/, "")
    if (!inputs.componentInputMap) inputs.componentInputMap = {}
    inputs.componentInputMap[handleId] = output
    return
  }

  // A use-case node's inputs route by handle, ahead of any source-type routing.
  if (isUseCaseNodeType(targetType) && routeUseCaseInput(inputs, edge, src.id, output)) return

  // --- Social post ← a text-shaped wire that IS one media link ---
  // Ahead of the per-source chain so every text-shaped source (a text branch,
  // the social fallback, a trigger's text, a component port) follows one rule;
  // the editor's resolver runs the same pre-pass on the same shared predicates.
  if (SOCIAL_POST_NODE_TYPES.has(targetType) && routeLoneMediaLinkToSocialPost(inputs, src, target, output)) return

  // --- Image Collage accumulates EVERY connected image into imageUrls[] ---
  // Single choke point (like combine-videos → videoUrls). Every valid input is
  // an image producer (frontend handle `accepts` gate + reference-sheet sheet
  // handle), so `output` is an image URL here regardless of source type. MUST
  // precede reference-sheet / source-type routing so the accumulation wins.
  // --- Slideshow: images ACCUMULATE (the image-collage lane) — but its
  // `audio` and `transition` handles route by handle id first. A transition
  // PARAMETER node's pick lands as inputs.transition (the suno-voice →
  // personaId precedent: value routing, not prompt-hint routing).
  if (targetType === "slideshow") {
    if (edge.targetHandle === "audio") {
      inputs.audioUrl = output
      return
    }
    if (edge.targetHandle === "transition" || srcType === "transition") {
      inputs.transition = output
      return
    }
    inputs.imageUrls = [...(inputs.imageUrls ?? []), output]
    inputs.imageUrlsWithSourceIds = [...(inputs.imageUrlsWithSourceIds ?? []), { nodeId: src.id, url: output }]
    return
  }

  // --- Image Overlay: routed by HANDLE, never by source type or accumulation.
  // "image" is the base; "overlay".."overlay12" are the layers, index-aligned
  // with data.layers[] (overlay → 0, overlay2 → 1, …). A wire on an unknown /
  // missing handle falls back to the base slot only when it is still empty,
  // so an API-authored edge without a targetHandle still produces a run.
  if (targetType === "image-overlay") {
    const handle = edge.targetHandle ?? ""
    // The QR link handle carries TEXT (a Text node, a List column, any text
    // output) — it never lands in an image slot.
    if (handle === "qrText") {
      inputs.overlayQrText = output
      return
    }
    const idx = overlayHandleIndex(handle)
    if (idx >= 0) {
      const next = [...(inputs.overlayImageUrls ?? [])]
      next[idx] = output
      inputs.overlayImageUrls = next
      return
    }
    if (handle === "image" || !inputs.imageUrl) {
      inputs.imageUrl = output
      return
    }
    return
  }

  // --- Video Overlay: routed by HANDLE like Image Overlay. "video" is the
  // base; "overlay".."overlay12" are the layer sources, index-aligned with
  // data.layers[] — an image, or a video when `videoOverlayWiredLayerKind`
  // says so (its slot lands in overlayVideoSlots, the assembly's
  // wiredVideoSlots); the JSON id "layerPlan" lands in inputs.layerPlan, read by
  // the assembly (plan layers first). A wire on an unknown / missing handle fills the
  // base only while it is still empty (an API-authored edge still runs).
  if (targetType === "video-overlay") {
    const handle = edge.targetHandle ?? ""
    if (handle === VIDEO_OVERLAY_LAYER_PLAN_HANDLE) {
      inputs.layerPlan = output
      return
    }
    const slot = videoOverlaySlotOfHandle(handle)
    if (slot > 0) {
      const next = [...(inputs.overlayImageUrls ?? [])]
      next[slot - 1] = output
      inputs.overlayImageUrls = next
      // The last wire on a slot decides its kind, as it decides its URL. The
      // kind is the shared rule's (the canvas calls the same one): this hands
      // it what is known here — the source, its handle, its declared port medium
      // and a List column's type (which ranks below the file's extension).
      const videoSlots = (inputs.overlayVideoSlots ?? []).filter((s) => s !== slot)
      const declaredMediaType = declaredOutputMediaType(srcType, src.data, sourceHandle)
      const columnMediaType = listColumnMediaType(srcType, src.data, sourceHandle)
      if (videoOverlayWiredLayerKind({ type: srcType, handle: sourceHandle, declaredMediaType, columnMediaType }, output) === "video") videoSlots.push(slot)
      if (videoSlots.length > 0) inputs.overlayVideoSlots = videoSlots.sort((a, b) => a - b)
      else delete inputs.overlayVideoSlots
      return
    }
    if (handle === "video" || !inputs.videoUrl) {
      inputs.videoUrl = output
    }
    return
  }

  if (targetType === "image-collage") {
    inputs.imageUrls = [...(inputs.imageUrls ?? []), output]
    // Lockstep sibling of imageUrls — the payload builder aligns the node's
    // per-source size hints (imageSizeBySource) to the wire order through it.
    // A list source contributes N entries all bearing the list node's id, so
    // its images share the list's size hint.
    inputs.imageUrlsWithSourceIds = [...(inputs.imageUrlsWithSourceIds ?? []), { nodeId: src.id, url: output }]
    return
  }

  // --- Group / Collect: route by the LANE the wire leaves (out-text /
  // out-image / out-video / out-audio), not by source node type. `output` was
  // already narrowed to that lane's value by getPrimaryOutput / the bucket
  // extractor. Without this branch the aggregate fell through every source-
  // type branch to the "treat as prompt" fallback, so a Collect image feeding
  // Combine Videos / lip-sync / etc. arrived as inputs.prompt on server-side
  // runs. Mirrors the sub-workflow mediaType routing below; the frontend
  // resolver has the same branch (node-input-resolver.ts).
  if (srcType === "group" || srcType === "collect") {
    const lane = parseGroupHandle(edge.sourceHandle)
    if (lane === "image") {
      if (IMAGE_REFERENCE_TARGET_TYPES.has(targetType)) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
    } else if (lane === "video") {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output), edge.targetHandle)
    } else if (lane === "audio") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Meta Ads scraper: route by the HANDLE the wire leaves. `output` is
  // already the featured ad's text / image url / video url (or the stringified
  // json) — getPrimaryOutput narrowed it by handle. Mirrors the group / collect
  // lane branch above and the frontend node-input-resolver.
  // Site Capture rides the same routing: a still on `image`, the capture (text) on `json`.
  if (srcType === "meta-ads-scrape" || srcType === "instagram-scrape" || srcType === "site-capture") {
    const handle = srcType === "site-capture" && !edge.sourceHandle ? "image" : edge.sourceHandle
    if (handle === "image") {
      if (IMAGE_REFERENCE_TARGET_TYPES.has(targetType)) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
    } else if (handle === "video") {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output), edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Social Search: both handles are text for the target — `json` the
  // posts stringified, `text` their digest (getPrimaryOutput narrowed it by
  // handle). Into Video Analysis's `video` input the `json` output is a post
  // to analyze: one post on an Each wire, the first of the list on any other.
  // A post that came with its own video file is analyzed from that file (its
  // length is read from the file before the reserve); one without a file, by
  // its page link; one whose file link has expired is refused by name (the
  // digest holds no post, so it brings nothing and the node's own refusal
  // names the missing source). Mirrors the frontend node-input-resolver. ---
  if (srcType === "social-search") {
    if (targetType === "video-analysis" && edge.targetHandle === "video") {
      const video = socialSearchPostVideo(output)
      if (video?.kind === "file") {
        inputs.videoUrl = video.url
        inputs.videoFromSocialPost = true
      } else if (video?.kind === "page") {
        inputs.videoPageUrl = video.url
        inputs.videoPageFromSocialPost = true
      } else if (video?.kind === "expired") {
        inputs.socialPostVideoExpired = true
      } else if (video?.kind === "none") {
        inputs.socialPostNoVideo = true
      }
      return
    }
    inputs.prompt = output
    return
  }

  // --- 3D Render Pro `stills` → the WHOLE ordered contact sheet, spread into
  // referenceImageUrls. One still per shot is a set, not a pick: handing a
  // downstream model only the first would silently drop the rest of the
  // composition. Prefers the live job output over the saved snapshot, and
  // MUST precede targetHandle routing for the same reason as reference-sheet.
  // Mirrors the frontend node-input-resolver.ts branch of the same name. ---
  if (srcType === "pro-3d-render" && edge.sourceHandle === "stills") {
    // The settled job's own output. There is no node-data fallback here on
    // purpose: `routeOutput` is only reached once `getNodeOutput` produced a
    // value, and 3D Render Pro is an EXECUTED node, so on this engine that
    // value always came from its execution state (a resumed run is seeded
    // from its persisted job row). The `video` handle has exactly the same
    // reachability.
    const stills = pro3DRenderShotStills(nodeStates[src.id]?.output)
    if (stills.length > 0) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...stills.map((still) => still.url)]
    }
    return
  }

  // --- Reference Sheet dual-output (MUST precede targetHandle routing, which
  // would otherwise push only the single `output` into referenceImageUrls when
  // the consumer handle is `references`/`image`). ---
  //   • `panels` → spread the FULL clean panel set into referenceImageUrls
  //     (multi-image consistency reference). Prefer the live job output over the
  //     saved snapshot. Mirrors the generate-script `images` block + the frontend
  //     node-input-resolver.ts reference-sheet branch.
  //   • `sheet` → single composited image; route like an image source
  //     (image-targets → referenceImageUrls, everything else → imageUrl).
  if (srcType === "reference-sheet") {
    if (edge.sourceHandle === "panels") {
      const liveUrls = nodeStates[src.id]?.output?.panelUrls
      const dataUrls = src.data.panelUrls as string[] | undefined
      const urls = (liveUrls && liveUrls.length > 0 ? liveUrls : dataUrls) ?? []
      const clean = urls.filter((u): u is string => typeof u === "string" && u.length > 0)
      if (clean.length > 0) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...clean]
      }
      return
    }
    // `sheet` (or any non-panels handle) — the composited sheet image.
    if (
      targetType === "generate-image" ||
      targetType === "reference-board" ||
      targetType === "edit-image" ||
      targetType === "image-to-image" ||
      targetType === "modify-image" ||
      targetType === "video-to-video" ||
      targetType === "switchx"
    ) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- video-audit `analysis` handle: pass the analysis OBJECT through ---
  // The audit forwards whatever is wired here verbatim to the plugin's schema,
  // so it needs the canonical VideoAnalysisResult OBJECT — not the stringified
  // text every other consumer receives. Read the raw value from the producer's
  // live job output; a skipped / "run from here" upstream reaches the same place
  // because the orchestrator pre-completes it from `extractSavedNodeOutput`
  // (whose analysis branch reads `data.generatedJson`). The direct read of that
  // same saved field is the fallback for callers that don't pre-populate state.
  //
  // MUST precede the source-type chain below, which would otherwise route the
  // stringified analysis into inputs.prompt — a field this knob-free node has
  // no use for — and leave `inputs.analysis` unset, silently buying the pricier
  // `video-audit:auto` family.
  //
  // Gated on targetType (a handle-name-only interceptor would hijack same-named
  // handles on other nodes) AND on the source being an analysis producer, so a
  // stale/hand-edited edge from some other json producer can't buy a guaranteed
  // schema failure at full price. Mirrors the frontend node-input-resolver.
  if (targetType === "video-audit" && edge.targetHandle === "analysis") {
    if (ANALYSIS_PRODUCER_TYPES.has(srcType)) {
      const analysis = nodeStates[src.id]?.output?.json ?? savedOutputFor(src, nodeStates[src.id])?.json
      if (analysis !== undefined && analysis !== null) inputs.analysis = analysis
    }
    return
  }

  // --- content-recipe `link` handle: the post's own address, cited on the
  // recipe and never fetched. A Video URL node is read for its PAGE link —
  // the `video` output it would otherwise route here is the downloaded FILE,
  // which identifies nothing. Any other source contributes its text. Gated on
  // the target type (a handle-name-only interceptor would hijack same-named
  // handles elsewhere). Mirrors the frontend node-input-resolver. ---
  if (targetType === "content-recipe" && edge.targetHandle === "link") {
    const link = srcType === "youtube-video" ? videoLinkPageUrl(src.data) : output
    if (typeof link === "string" && link.trim() !== "") inputs.sourceLink = link.trim()
    return
  }

  // --- video-analysis `video` handle given a LINK: a text output (the
  // Telegram Account Trigger's Video link, a Text node) carries a post's
  // address, which the node fetches and analyzes — read like its own link
  // field. Only a lone http(s) link is kept; any other text contributes
  // nothing, so the node's own refusal names the missing source. A video or
  // dynamic producer is not a link, and neither is a source whose output
  // carries a video FILE (a bot trigger's video message): those fall through
  // to the file routing below. Gated on the target type. Mirrors the frontend
  // node-input-resolver. ---
  if (
    targetType === "video-analysis" &&
    edge.targetHandle === "video" &&
    !VIDEO_PRODUCER_TYPES.has(srcType) &&
    !DYNAMIC_PRODUCER_TYPES.has(srcType) &&
    !nodeStates[src.id]?.output?.videoUrl
  ) {
    const link = output.trim()
    if (/^https?:\/\/\S+$/i.test(link)) inputs.videoPageUrl = link
    return
  }

  // --- face-swap: the `face` handle is the face photo. Routed by handle BEFORE
  // any source-type branch, which would put an image producer's file in
  // `imageUrl` and an entity's portrait in `referenceImageUrls`, where the
  // face-swap payload never looks (every server-run Face Swap then crashed at
  // the provider with no face). `output` is the source's image either way, as
  // it is for the lip-sync / motion-transfer entity routes below. The `video`
  // handle falls through to the normal video routing. Mirrors the frontend
  // node-input-resolver face-swap branch. ---
  if (targetType === "face-swap" && edge.targetHandle === "face") {
    inputs.faceImageUrl = output
    return
  }

  // --- edit-plan inputs: routed by targetHandle BEFORE any source-type branch
  // (same reason as apply-edl below — the json `transcript`/`silence` edges must
  // not fall into inputs.prompt, and the media `sources` edges must not fall into
  // inputs.videoUrl). `output` is the value getPrimaryOutput narrowed for the
  // handle: a stringified Transcript/SilenceRanges for the json inputs, a media
  // URL for a `sources` row. Each `sources` row keeps its source NODE id (minted
  // once as the EdlSource id) + a kind derived from the producer type. Gated on
  // targetType. Mirrors the frontend node-input-resolver edit-plan branch. ---
  if (targetType === "edit-plan") {
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      // The recording the transcript was made from (B4): the plan follows the
      // master's clock, so the payload builder refuses a transcript made from
      // an offset camera.
      const origin = editPlanTranscriptOrigin(src.id, (id) => allNodes.find((n) => n.id === id)?.type, allEdges)
      if (origin) inputs.editPlanTranscriptOrigin = origin
      return
    }
    if (edge.targetHandle === "silence") {
      inputs.silence = output
      return
    }
    // audio-sync's result (stringified json) — folded into the sources'
    // offsetMs by the payload builder (B4).
    if (edge.targetHandle === "offsets") {
      inputs.editPlanOffsets = output
      return
    }
    if (edge.targetHandle === "sources") {
      // The one rule the Speaker Frames estimate counts cameras by, too.
      const kind = editPlanProducerKind(srcType)
      // Carry the source's own duration (when the producer exposes it) so the
      // reserve buckets on the MASTER source's real length, not the 180m ceiling.
      // editPlanSourceDurationSec adds the AUDIO lane (metadata.durationSeconds) —
      // a podcast's upload-audio master has its length there ONLY.
      const duration = editPlanSourceDurationSec(src.data as Record<string, unknown>)
      // The node's label names the source in an offsets error.
      const label = (src.data as Record<string, unknown> | undefined)?.label
      inputs.editPlanSources = [
        ...(inputs.editPlanSources ?? []),
        {
          nodeId: src.id, url: output, kind,
          ...(duration !== undefined ? { duration } : {}),
          ...(typeof label === "string" && label ? { label } : {}),
        },
      ]
      return
    }
  }

  // --- audio-sync `sources`: routed by targetHandle BEFORE any source-type
  // branch (else an audio edge falls into inputs.audioUrl and a video edge into
  // inputs.videoUrl, and the node loses which recording is which). Each row
  // keeps its source NODE id — the result's `sourceId`, and the EdlSource id an
  // edit plan uses for the same recording. `output` is the media URL
  // getPrimaryOutput narrowed for the edge. Gated on targetType. Mirrors the
  // frontend node-input-resolver audio-sync branch. ---
  if (targetType === "audio-sync" && edge.targetHandle === "sources") {
    if (typeof output === "string" && output) {
      inputs.audioSyncSources = [...(inputs.audioSyncSources ?? []), { nodeId: src.id, url: output }]
    }
    return
  }

  // --- apply-edl inputs: routed by targetHandle BEFORE any source-type branch
  // (the same reason as the analysis interceptor above — otherwise the json
  // `edl`/`transcript` edges fall into inputs.prompt and the media `sources`
  // edges into inputs.videoUrl). `output` is already the value getPrimaryOutput
  // narrowed for that handle: a stringified EDL/Transcript for the json inputs,
  // a media URL for a `sources` override. Gated on targetType so these handle
  // names don't hijack same-named handles elsewhere. Mirrors the frontend
  // node-input-resolver apply-edl branch. ---
  // --- camera-switch inputs (B5): the edit (`edl`) and the diarized
  // `transcript`, both stringified json — routed by targetHandle before any
  // source-type branch, like apply-edl's. Mirrors the frontend resolver. ---
  if (targetType === "camera-switch") {
    if (edge.targetHandle === "edl") {
      inputs.edl = output
      return
    }
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      return
    }
  }

  // --- speaker-view inputs (C3.2): the edit (`edl`) and the diarized
  // `transcript`, both stringified json — the same two lanes as camera-switch,
  // routed by targetHandle before any source-type branch. The EDL lane is NOT a
  // Transcript wherever a render's `json` is concerned (`jsonKind: "edl"`).
  // Mirrors the frontend resolver. ---
  if (targetType === "speaker-view") {
    if (edge.targetHandle === "edl") {
      inputs.edl = output
      return
    }
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      return
    }
    // P3.9: Speaker Frames' face-track descriptor, and the corrections its
    // node holds (P3-18 (a): applied at read time, never baked in the file).
    if (edge.targetHandle === "tracks") {
      inputs.tracks = output
      const assignments = (src.data as { trackAssignments?: unknown } | undefined)?.trackAssignments
      if (assignments !== undefined) inputs.trackAssignments = assignments
      return
    }
  }

  // --- speaker-frames inputs (P3.6): the edit folds onto `inputs.inputs`
  // (FAN_IN_TARGETS: a clip pack is ONE run, P3-24 (a)) before this point; the
  // diarized `transcript` is a stringified json lane, carried as given (Camera
  // Switch's renamed transcript keeps its `speakerNames`). A bare video takes
  // the generic video lane. Mirrors the frontend resolver. ---
  if (targetType === "speaker-frames" && edge.targetHandle === "transcript") {
    inputs.transcript = output
    return
  }

  if (targetType === "apply-edl") {
    if (edge.targetHandle === "edl") {
      inputs.edl = output
      return
    }
    if (edge.targetHandle === "transcript") {
      inputs.transcript = output
      return
    }
    if (edge.targetHandle === "sources") {
      inputs.sources = [...(inputs.sources ?? []), output]
      return
    }
  }

  // --- add-captions `transcript` (json) input: routed by targetHandle BEFORE
  // source-type routing. apply-edl is a DYNAMIC media producer, so without this
  // gate its stringified Transcript would fall into inputs.videoUrl. `output` is
  // the value getPrimaryOutput narrowed for the json handle (stringified
  // Transcript). The `in` (video) handle keeps its normal video routing below.
  // Mirrors the frontend node-input-resolver add-captions branch. ---
  if (targetType === "add-captions" && edge.targetHandle === "transcript") {
    inputs.transcript = output
    return
  }
  // --- add-captions `captionPlan` (json) input: a CaptionPlan from a creator
  // node — the opening line is styled with Hook Plate, the rest with this node's
  // caption style (styleCaptionPlan). Routed by handle before source-type
  // routing, for the same reason as `transcript` above. ---
  if (targetType === "add-captions" && edge.targetHandle === "captionPlan") {
    inputs.captionPlan = output
    return
  }

  // --- Handle-specific routing takes priority for named input slots ---
  // These MUST be checked before source-type routing, otherwise source-type
  // handlers (e.g., generate-image → imageUrl) return early and these are
  // never reached.
  if (edge.targetHandle === "startFrame") {
    inputs.startFrameUrl = output
    return
  }
  if (edge.targetHandle === "endFrame") {
    inputs.endFrameUrl = output
    return
  }
  // Song Mashup's two song pips are audio pips too: by the pip, whatever the
  // source, or a source with no branch of its own here (Split into Chunks)
  // hands its audio part to neither song. Mirrors the editor resolver.
  if (edge.targetHandle === "audio" || (targetType === "suno-mashup" && (edge.targetHandle === "audio1" || edge.targetHandle === "audio2"))) {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }
  // cinematic-avatar reference handles — one upstream producer per handle.
  // Routed to dedicated ref* slots (NOT videoUrl/audioUrl/imageUrl) so a
  // cinematic node's reference wires never collide with a generic media input
  // and so payload-builder can assemble the typed references array. These MUST
  // be checked before source-type routing, which would otherwise land a video
  // producer in inputs.videoUrl, etc.
  //
  // GATED on targetType === "cinematic-avatar": the `ref-*` handle names are NOT
  // exclusive to cinematic-avatar. generate-music ships a live "ref-audio" handle
  // whose value MUST land in inputs.audioUrl (it reads referenceAudioUrl ←
  // resolvedInputs.audioUrl, never refAudioUrl). Without this guard a generic
  // ref-audio interceptor would divert generate-music's reference URL into the
  // cinematic-only refAudioUrl slot and silently break the Suno cover/reference
  // feature. Only cinematic-avatar renders ref-video/ref-image, but we gate all
  // three for symmetry + future-safety.
  if (targetType === "cinematic-avatar") {
    if (edge.targetHandle === "ref-video") {
      inputs.refVideoUrl = output
      return
    }
    if (edge.targetHandle === "ref-audio") {
      inputs.refAudioUrl = output
      return
    }
    if (edge.targetHandle === "ref-image") {
      inputs.refImageUrl = output
      return
    }
  }
  // ai-avatar `script` handle: routes a wired text-prompt directly into the
  // `script` field (verbatim TTS input — never folded into `prompt`).
  if (edge.targetHandle === "script") {
    inputs.script = output
    return
  }
  if (edge.targetHandle === "mask") {
    inputs.maskUrl = output
    return
  }
  // SwitchX custom-mode alpha matte VIDEO → the same alpha_uri slot as the
  // select-mode mask image (Beeble has a single alpha input regardless of mode).
  if (edge.targetHandle === "mask-video") {
    inputs.maskUrl = output
    return
  }
  // Mask Composite: the `background-video` handle is the video the foreground goes
  // over (the foreground rides the ordinary `video` handle, the mask the
  // `mask-video` one above). Mirrors the frontend node-input-resolver.
  if (targetType === "mask-composite" && edge.targetHandle === "background-video") {
    inputs.backgroundVideoUrl = output
    return
  }
  if (edge.targetHandle === "lottie") {
    if (output.startsWith("http") || output.startsWith("/")) {
      const name = (src.data.label as string | undefined) ?? "Lottie Asset"
      inputs.lottieAssets = [
        ...(inputs.lottieAssets ?? []),
        { id: src.id, url: output, name },
      ]
    }
    return
  }
  // --- Telegram trigger: route by the message's ACTUAL media kind, not by
  // the target handle's default. The trigger's primary `output` is the message
  // TEXT, so the generic REFERENCE_HANDLE_MAP path below would push that text
  // into referenceImageUrls → "Invalid URL". Instead: image message → image
  // lane, video → video lane, audio → audio lane, and text → prompt/caption
  // (never a fake image ref). A photo message thus feeds a References/image
  // input directly; a text message feeds a prompt. ---
  if (srcType === "telegram-trigger" || srcType === "telegram-account-trigger") {
    // An account trigger's NAMED output (a post field, a message fact) is text:
    // route the value this wire carries — `output` was resolved from the
    // edge's own handle — never the message in its place. An empty one routes
    // nothing. The message handle (`out`, an older `text`, or no handle) is
    // routed by the message's media kind below.
    if (srcType === "telegram-account-trigger" && isTelegramAccountTriggerNamedHandle(edge.sourceHandle)) {
      if (output) {
        if (SOCIAL_POST_NODE_TYPES.has(targetType)) inputs.caption = output
        else inputs.prompt = output
      }
      return
    }
    const out = nodeStates[src.id]?.output
    const refKey = REFERENCE_HANDLE_MAP[edge.targetHandle ?? ""]
    if (out?.imageUrl && (refKey === "referenceImageUrls" || edge.targetHandle === "image" || edge.targetHandle === "references")) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), out.imageUrl]
      return
    }
    if (out?.imageUrl) inputs.imageUrl = out.imageUrl
    if (out?.videoUrl) routeVideoOutput(inputs, out.videoUrl, targetType, src.id, lengthOf(out.videoUrl), edge.targetHandle)
    if (out?.audioUrl) routeAudioOutput(inputs, out.audioUrl, targetType, src.id, edge.targetHandle)
    // Text goes to prompt/caption context — never into an image-ref array.
    if (out?.text) {
      if (SOCIAL_POST_NODE_TYPES.has(targetType)) inputs.caption = out.text
      else inputs.prompt = out.text
    } else if (!out?.imageUrl && !out?.videoUrl && !out?.audioUrl) {
      // Empty trigger (e.g. a manual Run with no real message) — nothing to
      // route. Do NOT fall through and push the empty output into a ref array.
      if (!SOCIAL_POST_NODE_TYPES.has(targetType) && output) inputs.prompt = output
    }
    return
  }

  const refHandleKey = REFERENCE_HANDLE_MAP[edge.targetHandle ?? ""]
  if (refHandleKey) {
    inputs[refHandleKey] = [...((inputs[refHandleKey] as string[] | undefined) ?? []), output]
    return
  }
  if (edge.targetHandle === "system-prompt") {
    inputs.systemPrompt = output
    return
  }
  // Generate-video exposes a `negative` typed handle alongside `prompt`. The
  // `prompt` handle is already handled by the default text-source path below
  // (TEXT_SOURCE_NODE_TYPES → inputs.prompt). `negative` diverts from that
  // path and MUST be routed here, otherwise text-prompt sources wired to the
  // Negative handle silently fall into `inputs.prompt` (positive slot).
  if (edge.targetHandle === "negative") {
    inputs.negativePrompt = output
    return
  }
  if (edge.targetHandle === "image") {
    inputs.imageUrl = output
    return
  }
  // Video-sfx (and any future single-video-input node) exposes a typed
  // `video` handle for its input clip. Generic video-source routing
  // (VIDEO_OUTPUT_NODE_TYPES → routeVideoOutput → inputs.videoUrl) already
  // works for upload-video / generate-video / video-to-video upstreams, but
  // an explicit handle case bullet-proofs against sources whose default
  // routing doesn't land in `videoUrl` (e.g. a future media-producing
  // source-type that defaults elsewhere). Mirrors the `image` handle above.
  // Routed through routeVideoOutput (not a bare overwrite) so multi-input
  // targets that ALSO name their ordered clips handle "video" — currently
  // assemble-narrated-video's "Clips" handle — accumulate into videoUrls[]
  // instead of last-wins clobbering. Single-video targets (video-sfx,
  // face-swap, fade-video, …) are unaffected: routeVideoOutput's default
  // branch still does `inputs.videoUrl = output` for every other targetType.
  if (edge.targetHandle === "video") {
    routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    // The generation's task rides with its video, as on an unnamed wire below.
    if (VIDEO_OUTPUT_NODE_TYPES.has(srcType)) passUpstreamKieTaskId(inputs, src, target, allNodes, allEdges, nodeStates)
    return
  }
  if (edge.targetHandle === "reference") {
    inputs.referenceImageUrl = output
    return
  }

  // Carousel accumulation must run before srcType branches below, which
  // overwrite imageUrl/videoUrl (last-wins) and would hide fanned-in items.
  if (
    SOCIAL_POST_NODE_TYPES.has(targetType) &&
    (target.data.action as string | undefined) === "post-carousel"
  ) {
    const isVideo = isVideoSourceType(srcType)
    if (isVideo || isImageSourceType(srcType)) {
      inputs.mediaItems = [...(inputs.mediaItems ?? []), { type: isVideo ? "video" : "photo", url: output }]
    }
  }

  // --- List with typed column — route by column type ---
  // List nodes store columns with typed handles; the output should land in the
  // matching input slot (image → referenceImageUrls, etc.), not always in
  // `prompt`. Without this, list → generate-image (reference image) drops the
  // wired URL and the downstream node falls back to collectAncestorRefs, which
  // walks raw upstream and ignores edge filters.
  if (srcType === "list" && Array.isArray(src.data.columns) && edge.sourceHandle) {
    const columns = src.data.columns as Array<{ handleId: string; type?: string }>
    let col = columns.find((c) => c.handleId === edge.sourceHandle)
    // Natively-created list nodes use a fixed "list" output handle (not the
    // per-column handles that loop-origin migrated nodes keep), so the handleId
    // lookup won't match. Fall back to the first column so the user's
    // column-type setting is honoured.
    if (!col && columns.length > 0) {
      col = columns[0]
    }
    const colType = col?.type ?? "text"
    const targetAction = (target.data.action as string | undefined) ?? ""
    const isCarouselTarget = SOCIAL_POST_NODE_TYPES.has(targetType) && targetAction === "post-carousel"
    if (colType === "image-url") {
      if (isCarouselTarget) {
        inputs.mediaItems = [...(inputs.mediaItems ?? []), { type: "photo", url: output }]
      } else if (targetType === "generate-image" || targetType === "reference-board" || targetType === "edit-image" || targetType === "image-to-image" || targetType === "modify-image") {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
      return
    }
    if (colType === "video-url") {
      if (isCarouselTarget) {
        inputs.mediaItems = [...(inputs.mediaItems ?? []), { type: "video", url: output }]
      }
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      return
    }
    if (colType === "audio-url") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
      return
    }
    // text column falls through to the list text-routing / prompt fallback below
  }

  // --- List node output mode routing (reads mode from edge data) ---
  if (srcType === "list") {
    const edgeMode = (edge.data as Record<string, unknown> | undefined)?.outputMode as string | undefined
    const outputMode = edgeMode ?? "each" // list edges default to "each"
    // Prefer modern columns+rows format; fall back to legacy items string.
    // Without the modern branch, a list in All mode joined only the legacy
    // items string (empty for modern lists) and each/last/item hit their
    // `|| output` fallback — producing a single item instead of the full list.
    const cols = src.data.columns as Array<{ handleId: string }> | undefined
    const items = cols
      ? ((src.data.rows as string[][] | undefined) ?? [])
          .map((r) => r[0]?.trim() ?? "")
          .filter((v) => v.length > 0)
      : ((src.data.items as string | undefined) || "")
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l.length > 0)
    if (outputMode === "all") {
      inputs.prompt = items.join(", ") || output
    } else if (outputMode === "last") {
      // List sources have no user-selection concept, so "Selected" falls back
      // to the final row. This overlaps with the other meaning of "last" — the
      // final index in a range/list expression — but only because lists don't
      // support the Selected semantic that generic nodes use.
      inputs.prompt = items[items.length - 1] || output
    } else if (outputMode.startsWith("item:")) {
      const idx = parseInt(outputMode.split(":")[1], 10)
      inputs.prompt = items[idx] ?? items[0] ?? output
    } else {
      // "each" mode — output first item; fan-out handled separately
      inputs.prompt = output
    }
    return
  }

  // --- Preview node: route by actual item type (matches frontend) ---
  if (srcType === "preview") {
    const state = nodeStates[src.id]
    const previewItems = state?.output?.previewItems
    if (previewItems && previewItems.length > 0) {
      const first = previewItems.find((item) => item.value)
      if (first) {
        if (first.type === "image") {
          inputs.imageUrl = output
          return
        }
        if (first.type === "video") {
          routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
          return
        }
        if (first.type === "audio") {
          routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
          return
        }
      }
    }
    // Fallback: treat as prompt (default behavior)
    inputs.prompt = output
    return
  }

  // --- Generate-script: handle-based routing ---
  if (srcType === "generate-script") {
    const handle = edge.sourceHandle
    const script = getActiveScriptFromState(nodeStates, src.id)
    const scenes = (script?.scenes as Array<Record<string, unknown>>) ?? []

    if (handle === "images" && scenes.length > 0) {
      // Pass generated image URLs as referenceImageUrls
      const imageUrls: string[] = []
      for (const s of scenes) {
        const genImages = s.generatedImages as Array<{ url: string }> | undefined
        const activeIdx = (s.activeImageIndex as number | undefined) ?? 0
        const url = genImages?.[activeIdx]?.url
        if (url) imageUrls.push(url)
      }
      if (imageUrls.length > 0) {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), ...imageUrls]
      }
      // Also pass imagePrompts as text for generate-image list mode
      inputs.prompt = scenes.map((s) => (s.imagePrompt as string) ?? "").join("\n")
    } else if (handle === "dialogue") {
      const lines: Array<{ speaker: string; text: string; emotion?: string }> = []
      for (const s of scenes) {
        const dlg = s.dialogue as Array<Record<string, unknown>> | undefined
        if (dlg) {
          for (const d of dlg) {
            lines.push({
              speaker: (d.speaker as string) ?? "",
              text: (d.text as string) ?? "",
              emotion: (d.emotion as string) ?? undefined,
            })
          }
        }
      }
      if (lines.length > 0) inputs.dialogueLines = lines
    } else if (handle === "music") {
      const moods = new Set<string>()
      for (const s of scenes) {
        const m = s.musicMood as string | undefined
        if (m?.trim()) moods.add(m.trim())
      }
      if (moods.size > 0) inputs.prompt = Array.from(moods).join(", ")
    } else if (handle === "sfx") {
      const effects: string[] = []
      for (const s of scenes) {
        const fx = s.soundEffects as string[] | undefined
        if (fx) effects.push(...fx)
      }
      if (effects.length > 0) inputs.prompt = effects.join(", ")
    } else if (handle === "characters") {
      const chars = deduplicateCharacters(scenes)
      if (chars.length > 0) inputs.scriptCharacters = chars
    } else if (handle === "locations") {
      const locs = deduplicateLocations(scenes)
      if (locs.length > 0) inputs.scriptLocations = locs
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Router passthrough — detect media type from the resolved output value ---
  if (srcType === "router") {
    if (!output || output === "gate") {
      inputs.prompt = ""
      return
    }
    if (IMAGE_URL_RE.test(output)) {
      inputs.imageUrl = output
    } else if (VIDEO_URL_RE.test(output)) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else if (AUDIO_URL_RE.test(output)) {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // A use-case node's data pip (its plan on `json`, its text — an unnamed pip
  // of a type whose result is text too) is text, whatever its episode is: the
  // media branches below read the node's type (Trailer is a video producer, and
  // its plan would land as a video). Mirrors the editor's resolver.
  const usecaseDataPip = isUseCaseNodeType(srcType) && (edge.sourceHandle === "json" || edge.sourceHandle === "text" || (edge.sourceHandle == null && usecaseResultIsText(srcType)))

  // --- Text/prompt sources ---
  if (TEXT_SOURCE_NODE_TYPES.has(srcType) || usecaseDataPip) {
    // Transcribe → add-captions: wire word-timed captions through alongside the
    // text fallback. The kinetic-captions worker prefers `captions` when present
    // and falls back to `text` only for static styles.
    if (srcType === "transcribe" && targetType === "add-captions") {
      const state = nodeStates[src.id]
      if (state?.output?.captions && state.output.captions.length > 0) {
        inputs.captions = state.output.captions
      }
    }
    inputs.prompt = output
    return
  }

  // --- Upload image ---
  if (srcType === "upload-image") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Paint mask ---
  // A `mask` target handle was already routed above (edge.targetHandle ===
  // "mask" → inputs.maskUrl). Reaching here means the painted mask is wired
  // into a generic image input, where it is just an image URL — route like
  // upload-image.
  if (srcType === "paint-mask") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Entity nodes → reference images (or imageUrl for lip-sync / motion-transfer / ai-avatar image mode / still-to-video's still) ---
  if (ENTITY_NODE_TYPES.has(srcType)) {
    if (ENTITY_SUBJECT_TARGET_TYPES.has(targetType)) {
      inputs.imageUrl = output
    } else {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    }
    return
  }

  // --- Upload video / YouTube ---
  if (srcType === "upload-video" || srcType === "youtube-video") {
    if (targetType === "suno-cover" && srcType === "youtube-video") {
      const audioUrl = (src.data.downloadedAudioUrl as string | undefined)?.trim()
      inputs.uploadUrl = audioUrl || output
    } else {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    }
    return
  }

  // --- Generate image / Reference board → depends on target ---
  if (srcType === "generate-image" || srcType === "reference-board") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else if (targetType === "text-to-audio") {
      inputs.prompt = (src.data.prompt as string) ?? ""
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Compositors (image-overlay, image-collage) → image output (like generate-image).
  // `output` already carries the handle's file: the composite, its mask, or a
  // platform render (variant:<platformId>) — see getPrimaryOutput.
  if (srcType === "image-overlay" || srcType === "image-collage") {
    if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Extract frame → image output (like generate-image) ---
  if (srcType === "extract-frame") {
    if (
      targetType === "generate-image" ||
      targetType === "reference-board" ||
      targetType === "edit-image" ||
      targetType === "image-to-image" ||
      targetType === "modify-image" ||
      targetType === "video-to-video" ||
      targetType === "switchx"
    ) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Edit/I2I/Modify/Upscale/RemoveBG image → reference for image nodes, imageUrl for others ---
  if (srcType === "edit-image" || srcType === "image-to-image" || srcType === "modify-image" || srcType === "upscale-image" || srcType === "remove-background") {
    if (
      targetType === "generate-image" ||
      targetType === "reference-board" ||
      targetType === "edit-image" ||
      targetType === "image-to-image" ||
      targetType === "modify-image" ||
      targetType === "video-to-video" ||
      targetType === "switchx"
    ) {
      inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
    } else {
      inputs.imageUrl = output
    }
    return
  }

  // --- Video output nodes ---
  if (VIDEO_OUTPUT_NODE_TYPES.has(srcType)) {
    routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))

    passUpstreamKieTaskId(inputs, src, target, allNodes, allEdges, nodeStates)
    return
  }

  // --- Reference audio ---
  if (srcType === "reference-audio") {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Upload audio ---
  if (srcType === "upload-audio") {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Suno voice persona — voiceId → personaId on music-generation nodes ---
  if (srcType === "suno-voice") {
    if (
      targetType === "suno-generate" ||
      targetType === "suno-cover" ||
      targetType === "suno-extend"
    ) {
      const voiceId =
        (src.data.voiceId as string | undefined)?.trim() || output
      if (voiceId) {
        inputs.personaId = voiceId
        inputs.personaModel =
          (src.data.personaModel as string | undefined) ?? "voice_persona"
      }
    }
    return
  }

  // --- Adjust volume → could be audio or video ---
  if (srcType === "adjust-volume") {
    const lastInputType = (src.data.lastInputType as string | undefined) ?? "audio"
    if (lastInputType === "video") {
      // Route through routeVideoOutput (like every other video source) so a
      // combine-videos / merge-video-audio consumer accumulates this clip into
      // its videoUrls[] array. A bare `inputs.videoUrl = output` is last-wins and
      // silently dropped the clip from combine-videos (only the final input survived).
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Pitch & Tempo → audio (audio in) or video (video in) ---
  // One dynamic pip whose id follows the input's kind, so the handle a saved
  // edge carries can be stale; what the node produced decides. Video goes
  // through routeVideoOutput so combine-videos accumulates the clip.
  if (srcType === "pitch-tempo") {
    if (producedVideoIn(src, nodeStates)) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Split into Chunks → Mix Audio: the part on the wire, video or audio,
  // is a track (the mix reads its audio). Without this branch the part fell
  // through to the prompt fallback and the track was silently dropped. Other
  // targets keep their routing. Mirrors the editor resolver. ---
  if (srcType === "split-media" && targetType === "mix-audio") {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Voice-changer → audio (audio mode) or video (video mode) ---
  // Dual-mode like adjust-volume. `output` was already narrowed to the right URL
  // by getPrimaryOutput via the source handle; route it to the matching slot.
  // Default (no explicit handle) prefers video when the node produced one.
  if (srcType === "voice-changer") {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (edge.sourceHandle === "video" || (edge.sourceHandle !== "audio" && producedVideo)) {
      // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
      if (targetType === "mix-audio") routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      else inputs.videoUrl = output
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Voice-recast → audio (audio mode) or video (video mode) ---
  // Same dual-mode as voice-changer: the node re-voices each detected speaker
  // independently. Route by the tapped source handle; default prefers video
  // when the node produced one (mirrors the voice-changer pattern exactly).
  if (srcType === "voice-changer-pro") {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (edge.sourceHandle === "video" || (edge.sourceHandle !== "audio" && producedVideo)) {
      // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
      if (targetType === "mix-audio") routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      else inputs.videoUrl = output
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- Dubbing → audio (audio mode) or video (video mode) ---
  // Dual-mode like voice-changer since the full-surface upgrade: audio in →
  // dubbed audio; video in (or a video sourceUrl) → dubbed VIDEO (+ audio
  // sidecar). Route by the tapped source handle; default prefers video when
  // the node produced one (mirrors the voice-changer pattern exactly).
  if (srcType === "dubbing") {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (edge.sourceHandle === "video" || (edge.sourceHandle !== "audio" && producedVideo)) {
      // Into Mix Audio the video is a track (its audio); every other target keeps the single video slot.
      if (targetType === "mix-audio") routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
      else inputs.videoUrl = output
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- a render (RENDER_NODE_TYPES: apply-edl) → the DEFAULT (media) handle carries video OR audio, decided
  // at run time by the node's `output` setting. It is a DYNAMIC producer (not in
  // VIDEO/AUDIO_OUTPUT_NODE_TYPES), so without this branch its media output falls
  // through to the `prompt` fallback on server DAG runs — the exact drift its own
  // comments warn about. Route by what the run produced, through routeVideo/
  // AudioOutput so a combine-videos/mix-audio consumer accumulates it. Its data
  // pips (`json`, and a transcript pip of its own — Speaker View's
  // `transcript`) are NOT handled here — they were already caught
  // by the apply-edl / add-captions target interceptor, or falls through to the
  // generic json/text routing. Mirrors the frontend node-input-resolver. ---
  if (isRenderNodeType(srcType) && !isRenderDataHandle(srcType, edge.sourceHandle)) {
    const producedVideo = producedVideoIn(src, nodeStates)
    if (producedVideo) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    }
    return
  }

  // --- a use-case node's episode (Tighten Episode): video OR audio, by what
  // the run produced, for the render's reason above; its data pips (`json`,
  // the plan; `text`, Chapters' show notes) took the text branch above. ---
  if (isUseCaseNodeType(srcType) && !usecaseDataPip) {
    if (producedVideoIn(src, nodeStates)) routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    else routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    return
  }

  // --- Audio output nodes ---
  if (AUDIO_OUTPUT_NODE_TYPES.has(srcType)) {
    routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)

    // Suno track/task ID passthrough. A run in THIS execution has no
    // selection yet — its output is the source of truth. A skipped/frozen
    // node is read from its data the way the canvas reads it: the ACTIVE
    // result (the track the user picked) first, the node-level fields (always
    // track #1) as the fallback — the reverse order extended the wrong track
    // when track 2 was selected (#819).
    // The pair is taken from ONE place — a fresh output's track id must not
    // be joined to a stored (earlier run's) task id.
    if (SUNO_TRACK_SOURCE_TYPES.has(srcType)) {
      const fresh = nodeStates[src.id]?.output
      const ids: { trackId?: string; taskId?: string } = fresh?.sunoTrackId || fresh?.sunoTaskId
        ? { trackId: fresh.sunoTrackId, taskId: fresh.sunoTaskId }
        : savedDataAllowed(nodeStates[src.id])
          ? readSunoIdsFromData(src.data)
          : {}
      if (ids.trackId) inputs.sunoTrackId = ids.trackId
      if (ids.taskId) inputs.sunoTaskId = ids.taskId
    }
    // A stem of a Suno separation, into Suno Convert to WAV only: the
    // separation's task and the stem's own id behind the wire's pip
    // (`sunoSeparateHandleIds`). Separate is no track source, so Extend, Add
    // Vocals and the rest never chain off a stem. Read from one place, as above.
    if (srcType === "suno-separate" && targetType === "suno-convert-wav") {
      // This run's own result when the node ran in it (a Demucs run has no
      // ids, and must not borrow an earlier Suno run's saved ones), else its
      // saved data.
      const fresh = nodeStates[src.id]?.output
      const from = fresh ?? (savedDataAllowed(nodeStates[src.id]) ? src.data : undefined)
      const stem = from ? sunoSeparateHandleIds(from as Record<string, unknown>, sourceHandle) : undefined
      if (stem) {
        inputs.sunoTaskId = stem.taskId
        inputs.sunoTrackId = stem.audioId
      } else {
        // No ids to convert by: the payload refuses the run, before any hold.
        inputs.sunoStemUnavailable = (from as Record<string, unknown> | undefined)?.engineUsed === "demucs" ? "demucs" : "no-ids"
      }
    }
    return
  }

  // --- Scene node ---
  if (srcType === "scene") {
    const state = nodeStates[src.id]
    if (state?.output?.imageUrl) {
      if (targetType === "generate-image" || targetType === "reference-board" || targetType === "video-to-video" || targetType === "switchx") {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), state.output.imageUrl]
      } else {
        inputs.imageUrl = state.output.imageUrl
      }
    }
    if (state?.output?.videoUrl) {
      if (targetType === "combine-videos") {
        inputs.videoUrls = [...(inputs.videoUrls ?? []), state.output.videoUrl]
        inputs.videoUrlsWithSourceIds = [
          ...(inputs.videoUrlsWithSourceIds ?? []),
          { nodeId: src.id, url: state.output.videoUrl, duration: lengthOf(state.output.videoUrl) },
        ]
      } else if (targetType === "merge-video-audio") {
        if (!inputs.videoUrl) {
          inputs.videoUrl = state.output.videoUrl
        } else {
          inputs.audioSources = [
            ...(inputs.audioSources ?? []),
            { url: state.output.videoUrl, sourceNodeId: src.id, sourceType: "video" as const },
          ]
        }
      } else {
        inputs.videoUrl = state.output.videoUrl
      }
    }
    if (state?.output?.text) {
      inputs.prompt = state.output.text
    }
    // Extract character/object/location reference images from scene data (matches frontend)
    const sceneData = src.data
    const characters = (sceneData.characters as Array<{ assetId: string }> | undefined) ?? []
    const objects = (sceneData.objects as Array<{ assetId: string }> | undefined) ?? []
    const locations = (sceneData.locations as Array<{ assetId: string }> | undefined) ?? []
    const allAssetIds = [
      ...characters.map((c) => c.assetId),
      ...locations.map((l) => l.assetId),
      ...objects.map((o) => o.assetId),
    ].filter(Boolean)
    if (allAssetIds.length > 0) {
      // Look for character definition nodes in the workflow
      const nodeById = new Map(allNodes.map((n) => [n.id, n] as const))
      for (const assetId of allAssetIds) {
        const assetNode = nodeById.get(assetId)
        if (!assetNode) continue
        const assetState = nodeStates[assetId]
        const refUrl = assetState?.output?.imageUrl ||
          (assetNode.data.sourceImageUrl as string | undefined) ||
          (assetNode.data.referenceImageUrl as string | undefined)
        if (refUrl) {
          inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), refUrl]
        }
      }
    }
    return
  }

  // --- Sub-workflow / component output routing ---
  if (srcType === "sub-workflow" || srcType === "sub-workflow-input" || srcType === "component") {
    const routeSnapshot = src.data.routeSnapshot as {
      outputPorts?: Array<{ id: string; mediaType: string }>
    } | undefined
    const sourceHandle = edge.sourceHandle

    let mediaType: string | undefined
    if (sourceHandle && routeSnapshot?.outputPorts) {
      const portId = sourceHandle.replace(/^out_/, "")
      const port = routeSnapshot.outputPorts.find((p) => p.id === portId)
      mediaType = port?.mediaType
    }

    if (srcType === "sub-workflow-input") {
      const ports = src.data.ports as Array<{ id: string; mediaType: string }> | undefined
      if (sourceHandle && ports) {
        const port = ports.find((p) => p.id === sourceHandle)
        mediaType = port?.mediaType
      }
    }

    // Component nodes: read output type from componentMetadata.outputs
    if (!mediaType && srcType === "component" && sourceHandle) {
      const compMeta = src.data.componentMetadata as { outputs?: Array<{ id: string; type: string }> } | undefined
      const portId = sourceHandle.replace(/^out_/, "")
      const handleType = compMeta?.outputs?.find((o) => o.id === portId)?.type
      if (handleType) mediaType = handleType
    }

    if (mediaType === "image") {
      if (targetType === "generate-image" || targetType === "reference-board" || targetType === "edit-image" || targetType === "image-to-image" || targetType === "modify-image") {
        inputs.referenceImageUrls = [...(inputs.referenceImageUrls ?? []), output]
      } else {
        inputs.imageUrl = output
      }
    } else if (mediaType === "video") {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else if (mediaType === "audio") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.prompt = output
    }
    return
  }

  // --- Webhook trigger with dynamic params ---
  if (srcType === "webhook-trigger") {
    const state = nodeStates[src.id]
    const paramOutputs = state?.output?.paramOutputs
    const params = src.data.params as Array<{ id: string; name: string; type: string }> | undefined

    if (params && params.length > 0 && paramOutputs && edge.sourceHandle) {
      // Route by param type using the source handle ID
      const param = params.find((p) => p.id === edge.sourceHandle)
      if (param) {
        const val = paramOutputs[param.id]
        if (val) {
          if (param.type === "text") inputs.prompt = val
          else if (param.type === "imageUrl") inputs.imageUrl = val
          else if (param.type === "videoUrl") routeVideoOutput(inputs, val, targetType, src.id, lengthOf(val))
          else if (param.type === "audioUrl") routeAudioOutput(inputs, val, targetType, src.id)
        }
      }
    } else {
      // Legacy fallback
      inputs.prompt = output
    }
    return
  }

  // --- Schedule trigger ---
  if (srcType === "schedule-trigger") {
    inputs.prompt = output
    return
  }

  // --- Social post nodes: route by source type ---
  // Note: carousel accumulation runs at the top of routeOutput; this block
  // fills single-value fields used by post-image/reel/story/video actions.
  if (SOCIAL_POST_NODE_TYPES.has(targetType)) {
    if (isVideoSourceType(srcType)) {
      routeVideoOutput(inputs, output, targetType, src.id, lengthOf(output))
    } else if (isImageSourceType(srcType) && srcType !== "extract-frame") {
      inputs.imageUrl = output
    } else if (AUDIO_OUTPUT_NODE_TYPES.has(srcType) || srcType === "upload-audio" || srcType === "reference-audio") {
      routeAudioOutput(inputs, output, targetType, src.id, edge.targetHandle)
    } else {
      inputs.caption = output
    }
    return
  }

  // Fallback: treat as prompt
  inputs.prompt = output
}
