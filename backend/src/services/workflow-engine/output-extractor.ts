import { usecaseJobOutput, usecaseSavedNodeOutput } from "./use-case-output.js"
import {
  collectionRecordHeadline,
  siteCaptureNodeOutputs,
  FAN_OUT_EACH_HANDLES,
  isRenderNodeType,
  renderResultStamp,
  renderTranscriptOutputOf,
  RENDER_JSON_HANDLE,
  savedRenderOutput,
  type FanOutItemMeta
} from "@nodaro/shared/nodes"
import {
  telegramFeedDigest,
  telegramPostsFrom,
  SOCIAL_POST_NODE_TYPES,
  featuredMetaAdOutputs,
  featuredInstagramOutputs,
  telegramAccountTriggerOutputs,
  isTelegramAccountTriggerNamedHandle,
  pickSocialPosts,
  socialPostsFrom,
  socialPostsDigest,
  isSocialPostReaderNodeType
} from "@nodaro/shared/social"
import { drawnSourceId, isUseCaseNodeType, RECORDED_OUTPUT_LENGTH_NODE_TYPES, splitMediaParts, usecaseResultIsText } from "@nodaro/render-rules"
/**
 * Extract output from completed node execution or source node data.
 * Backend equivalent of frontend extractNodeOutput().
 *
 * In the backend, outputs come from two sources:
 * 1. Job `output_data` (for executed nodes) — stored in nodeStates[nodeId].output
 * 2. Node `data` fields (for source nodes like text-prompt, upload-*)
 */

import { collectionReadOutputText, deliveredVideoClips, drivingLinkMedium, firstListCell, savedDesignedVoiceId, savedListRows, savedStringList, sceneOutput } from "@nodaro/render-rules"
import type { SimpleNode, SimpleEdge, NodeOutput, NodeExecutionState } from "./types.js"
import { savedDataAllowed } from "./saved-data.js"
import {
  IMAGE_SOURCE_TYPES,
  VIDEO_SOURCE_TYPES,
  AUDIO_SOURCE_TYPES,
  TEXT_SOURCE_TYPES,
  isSourceNode,
} from "./execution-graph.js"
import {
  pro3DRenderShotStills
} from "@nodaro/shared/scene3d"
import {
  COMPOSER_PLAN_MAP,
  COMPOSER_PLAN_FIELDS,
  SUNO_SEPARATE_META_FIELDS,
  SUNO_SEPARATE_ID_FIELDS,
  SUNO_SEPARATE_RESULT_FIELDS,
  sunoSeparateHandleUrl
} from "@nodaro/shared/models"
import {
  extractAllGeneratedResults,
  splitGeneratedItems,
  aggregateByType,
  isAggregateableType,
  isCollectInEdge,
  parseGroupHandle,
  type AggregationBuckets,
  type Member
} from "@nodaro/shared/workflow"
import {
  getOutputType
} from "@nodaro/shared/apps"
import {
  overlayVariantIdFromHandle
} from "@nodaro/shared/media"
import {
  unwrapEditPlanOutput,
  editPlanSavedOutput,
  type Transcript
} from "@nodaro/shared/edl"
import {
  resolveVideoLinkOutput
} from "@nodaro/shared/video"
import type { SceneData } from "@nodaro/shared/types"
import { entityImageUrl } from "@nodaro/shared/entities"
import { UGC_NODE_TYPES, ugcClipOutputs, ugcPipValue, ugcScriptOutputs, ugcScriptResult, type UgcOutputs } from "@nodaro/shared/ugc"
import { buildScenePrompt } from "@nodaro/prompts/prompt-builder"
import { unitDescriptorOf } from "../../lib/unit-descriptors.js"
import { isUnitJsonWorker, unitHasSideOutputs, unitJobOutput, unitListPipItems, unitListPipOf, unitLookPipOf, unitPipJson, unitPipValue, unitSavedOutput } from "../../lib/unit-compose.js"
export { extractVideoDurationFromNode } from "@nodaro/shared/video"
export { extractAllGeneratedResults }

/** Triggers whose handles name values in `output.paramOutputs` (see getPrimaryOutput). */
const NAMED_OUTPUT_TRIGGER_TYPES: ReadonlySet<string> = new Set([
  "webhook-trigger",
  "telegram-trigger",
  "telegram-account-trigger",
])

/**
 * Workflow context required by extractors to compute group/collect bucket
 * outputs. Group buckets read members from `nodes` filtered by `parentId`;
 * Collect buckets read members from incoming `edges` (sorted by data.order).
 *
 * The context itself is optional — callers that don't have access pass
 * `undefined`, in which case the group/collect cases return `undefined` / `[]`.
 * Its `nodeStates` is not: a context without them would read every member's
 * saved data, so a caller outside a run passes `{}` on purpose.
 */
export interface ExtractContext {
  nodes: SimpleNode[]
  edges: SimpleEdge[]
  /** This run's node states: a Group / Collect member that ran or was gated
   *  is read from here, never from its saved data (saved-data.ts). */
  nodeStates: Record<string, NodeExecutionState>
  /** What a wire into a Collect hands on, by its own pip and mode (wire-lists.ts); without it, the value its source shows. */
  valuesOn?: (edge: SimpleEdge, source: SimpleNode) => readonly string[]
}

/** What a Group or a Collect holds of each kind, in order. */
export function aggregateBuckets(node: SimpleNode, context: ExtractContext): AggregationBuckets {
  return node.type === "group"
    ? computeBackendGroupBuckets(node, context.nodes, context.nodeStates)
    : computeBackendCollectBuckets(node, context)
}

/**
 * Compute backend Group output buckets by reading children (parentId ===
 * group.id), classifying each by getOutputType, and reading values via the
 * child's primary NodeOutput field. Skips "data"-typed children (multi-output
 * + parameter pickers) — mirrors the frontend `computeGroupBuckets`.
 *
 * Sort order: index in `allNodes`. The backend has no `position.y` to mirror
 * the frontend's top-to-bottom rule, so we use array order as a stable
 * approximation — the frontend persists nodes in the order the user added /
 * arranged them, which is the same order that ends up here.
 */
function computeBackendGroupBuckets(
  group: SimpleNode,
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
): AggregationBuckets {
  const children = allNodes.filter((n) => n.parentId === group.id)
  const members: Member[] = []
  for (const child of children) {
    const t = getOutputType(child.type)
    if (!isAggregateableType(t)) continue
    const out = memberOutput(child, nodeStates)
    if (!out) continue
    const val = out.text ?? out.imageUrl ?? out.videoUrl ?? out.audioUrl
    if (!val) continue
    members.push({ nodeId: child.id, type: t, value: val })
  }
  return aggregateByType(members)
}

/**
 * Compute backend Collect output buckets by reading upstream connections to
 * the "in" handle, sorted by `data.order` (with arrival-order fallback for
 * unrecorded entries), classifying each by getOutputType, and reading values
 * via the source's primary NodeOutput field.
 */
function computeBackendCollectBuckets(
  collect: SimpleNode,
  { nodes: allNodes, edges, nodeStates, valuesOn }: ExtractContext,
): AggregationBuckets {
  const incoming = edges.filter(
    (e) => e.target === collect.id && isCollectInEdge(e),
  )
  const order = ((collect.data as { order?: string[] })?.order) ?? []
  const rankMap = new Map(order.map((id, i) => [id, i]))
  const rank = (sid: string): number => rankMap.get(sid) ?? Infinity
  // `order` holds the ids the wires were DRAWN from (a Teleport Receive's).
  const sorted = [...incoming].sort((a, b) => rank(drawnSourceId(a)) - rank(drawnSourceId(b)))
  const nodesById = new Map(allNodes.map((n) => [n.id, n]))
  const members: Member[] = []
  for (const e of sorted) {
    const src = nodesById.get(e.source)
    if (!src) continue
    const t = getOutputType(src.type)
    if (!isAggregateableType(t)) continue
    const out = valuesOn ? undefined : memberOutput(src, nodeStates)
    const shown = out && (out.text ?? out.imageUrl ?? out.videoUrl ?? out.audioUrl)
    for (const value of valuesOn?.(e, src) ?? (shown ? [shown] : [])) members.push({ nodeId: src.id, type: t, value })
  }
  return aggregateByType(members)
}

/**
 * Read a node's primary output from its static data. Tries source-node data
 * first (text-prompt, upload-*, list, loop, etc.), then falls back to saved
 * job-output data (generatedResults, generatedImageUrl, etc.). Used by the
 * backend group/collect bucket helpers to resolve member values without
 * needing a nodeStates map. Group/collect themselves are not resolved here
 * (they require a context) — the bucket helpers skip them via getOutputType
 * returning "data" for group, and Collect's recursive case is handled by the
 * surrounding execution wiring (a Collect inside a Group is rare and not a
 * v1 requirement).
 */
function extractPrimaryNodeOutput(node: SimpleNode): NodeOutput | undefined {
  return extractSourceNodeOutput(node) ?? extractSavedNodeOutput(node)
}

/** A Group / Collect member's value in this run: its state's output, else (only when allowed) its saved one. */
export function memberOutput(node: SimpleNode, nodeStates: Record<string, NodeExecutionState>): NodeOutput | undefined {
  const state = nodeStates[node.id]
  if (state?.output) return state.output
  return savedDataAllowed(state) ? extractPrimaryNodeOutput(node) : undefined
}

/** The node's saved output, unless this run ran or gated it (saved-data.ts). */
export function savedOutputFor(node: SimpleNode, state: NodeExecutionState | undefined): NodeOutput | undefined {
  return savedDataAllowed(state) ? extractSavedNodeOutput(node) : undefined
}

/**
 * What a node the run does not execute holds, for a price asked before the run
 * (a run estimate: no states, no trigger): the output the orchestrator seeds it
 * with — a source's own data, any other node's saved output.
 */
export function heldOutputOf(node: SimpleNode): NodeOutput | undefined {
  return isSourceNode(node.type) ? extractSourceNodeOutput(node) : extractSavedNodeOutput(node) ?? extractSourceNodeOutput(node)
}

/** The value such a node hands on from this pip, read as a wire reads it (its list: `heldNodeList`, wire-lists.ts). */
export function heldNodeOutput(node: SimpleNode, sourceHandle: string | null | undefined): string | undefined {
  const output = heldOutputOf(node)
  return output ? getPrimaryOutput(output, node.type, sourceHandle) : undefined
}

/**
 * Split into Chunks' output from its part lists (a job's `videoUrls` /
 * `audioUrls`, or the node's saved `generatedVideoUrls` / `generatedAudioUrls`):
 * both lists, and the first part of each as the node's single output.
 */
function splitMediaOutput(lists: { videoUrls?: unknown; audioUrls?: unknown }): NodeOutput {
  const videoUrls = splitMediaParts(lists, "video")
  const audioUrls = splitMediaParts(lists, "audio")
  const out: NodeOutput = {}
  if (videoUrls.length > 0) {
    out.videoUrls = videoUrls
    out.videoUrl = videoUrls[0]
  }
  if (audioUrls.length > 0) {
    out.audioUrls = audioUrls
    out.audioUrl = audioUrls[0]
  }
  return out
}

/** A UGC node's saved outputs, by pip: the pips that hold a string (anything else is no wire), or nothing. */
function savedUgcOutputs(value: unknown): UgcOutputs | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const pips = Object.entries(value).filter((pip): pip is [string, string] => typeof pip[1] === "string")
  return pips.length > 0 ? Object.fromEntries(pips) : undefined
}

/**
 * A UGC node's saved output, read exactly as the editor reads the node. Its outputs by pip
 * (`ugcOutputs`, what the editor and a server run wrote there). UGC Creator's image is also
 * `imageUrl`: the image its creator wire names, never a separate field, so a creator whose
 * options wait for a pick (it holds no outputs) hands nothing on. UGC Clips' tickets are its
 * last run's list. UGC Clip is a video node: the take it shows (its active result), with its
 * warnings, real length and per-clip rows for UGC Cards' notes, and its last run's clips.
 */
function savedUgcNodeOutput(type: string, data: Record<string, unknown>): NodeOutput | undefined {
  const ugcOutputs = savedUgcOutputs(data.ugcOutputs)
  if (type === "ugc-clip") {
    const videoUrl = getActiveResultUrl(data) ?? (data.generatedVideoUrl as string | undefined) ?? ugcPipValue(ugcOutputs, type, null)
    if (!videoUrl) return undefined
    const out: NodeOutput = { videoUrl }
    if (ugcOutputs) out.ugcOutputs = ugcOutputs
    const clipWarnings = savedStringList(data.clipWarnings)
    if (clipWarnings) out.clipWarnings = clipWarnings
    if (typeof data.durationSec === "number") out.durationSec = data.durationSec
    if (Array.isArray(data.__listResultMeta)) out.listResultMeta = data.__listResultMeta as FanOutItemMeta[]
    // Its last run's clips, one per ticket — what an "all" edge (Combine
    // Videos) reads when the node sits outside the run — never every take the
    // node has held. None when it never fanned out.
    const batch = savedStringList(data.__listResults)
    if (batch && batch.length > 0) out.listResults = batch
    return out
  }
  // UGC Finish: its last run's finished clips, in clip order (what a Bundle edge into Combine Videos reads),
  // with their notes. Never a history of earlier runs. Its video — what a wire that is not a Bundle carries —
  // is the clip the node shows (its active result), exactly as the editor reads it (decided 2026-10-13):
  // a clip deleted from the node is never handed on.
  if (type === "ugc-finish-clips") {
    const batch = savedStringList(data.__listResults)
    const videoUrl = getActiveResultUrl(data) ?? (data.generatedVideoUrl as string | undefined)
    if (!videoUrl && (!batch || batch.length === 0)) return undefined
    const out: NodeOutput = { ...(videoUrl ? { videoUrl } : {}), ...(batch && batch.length > 0 ? { listResults: batch } : {}) }
    if (Array.isArray(data.__listResultMeta)) out.listResultMeta = data.__listResultMeta as FanOutItemMeta[]
    return out
  }
  if (!ugcOutputs) return undefined
  const out: NodeOutput = { ugcOutputs }
  const image = type === "ugc-creator" ? ugcPipValue(ugcOutputs, type, "image") : undefined
  if (image) out.imageUrl = image
  // UGC Cards' Notes are its text, as a run of it hands them on (`runUgcCards`).
  const notes = type === "ugc-cards" ? ugcPipValue(ugcOutputs, type, "report") : undefined
  if (notes !== undefined) out.text = notes
  const tickets = type === "ugc-clips" ? savedStringList(data.__listResults) : undefined
  if (tickets && tickets.length > 0) out.listResults = tickets
  return out
}

function processedResultToText(r: unknown): string | undefined {
  if (r === null || r === undefined) return undefined
  if (Array.isArray(r)) {
    if (r.length === 0) return undefined
    return typeof r[0] === "string" ? r[0] : JSON.stringify(r[0])
  }
  return typeof r === "string" ? r : JSON.stringify(r)
}

// Node types that output a plan (not a media URL) — derived from COMPOSER_PLAN_MAP
const PLAN_NODE_TYPES = new Set(Object.keys(COMPOSER_PLAN_MAP))

/**
 * Producers of a canonical `VideoAnalysisResult` payload — backend mirror of
 * the frontend `ANALYSIS_PRODUCER_TYPES` (frontend/src/lib/data-handles.ts).
 *
 * `video-audit` sits alongside `video-analysis` on purpose: an AUDITED analysis
 * IS an analysis (same schema, same `json` field, same `json`/`text` handle
 * pair), so audits chain and no downstream consumer may be able to tell the two
 * apart. Every extractor branch below that names one MUST name both, or the
 * two emitters diverge on the orchestrated path.
 *
 * Deliberately narrow (not "any json producer"): the audit hands whatever is
 * wired into its `analysis` input straight to the plugin's schema, so a loose
 * json source would buy a failed job at full price.
 */
export const ANALYSIS_PRODUCER_TYPES: ReadonlySet<string> = new Set<string>([
  "video-analysis",
  "video-audit",
])

// All NodeOutput keys that map 1:1 from job output_data
// (a Set: the shared Suno Separate lists at the end repeat stems listed earlier)
const DIRECT_OUTPUT_KEYS: Array<keyof NodeOutput> = [...new Set<keyof NodeOutput>([
  "imageUrl",
  // generate-mask emits { imageUrl, maskUrl }. Without maskUrl here the live DAG
  // path drops it, so the "mask" source handle resolves to the passthrough image
  // and downstream inpaint/edit masks the whole frame.
  "maskUrl",
  // image-overlay emits { imageUrl, maskUrl, variants[] } — one platform
  // render per "export also for" platform, routed to the variant:<platformId>
  // source handles. Without this key the live DAG dropped them and every
  // variant handle resolved to nothing (execution 1180e15d, 2026-09-08).
  "variants",
  "videoUrl",
  "audioUrl",
  // motion-graphics (lottie engine) emits { motionPlan, lottieUrl }. lottieUrl
  // flows on the `lottie` source handle into lottie-overlay's lottieAssets; the
  // default `composition` handle resolves to the plan marker. Without this key
  // the live DAG path drops the URL and the handle output is empty.
  "lottieUrl",
  "imageUrls",
  "audioUrls",
  "text",
  "json",
  "extractedText",
  "processedResult",
  "thumbnailUrl",
  "sunoTrackId",
  "sunoTaskId",
  // Every track's id — `sunoTrackId` alone is always track #1, and the
  // orchestrator result path stamps each variant with its own id (#819).
  "sunoTracks",
  "generatedVoiceId",
  "alignment",
  "script",
  "vocalUrl",
  "instrumentalUrl",
  // audio-separation (Demucs) full-stems outputs — without these the live DAG
  // path drops stems 3-7 and their source handles fall back to the primary audio.
  "drumsUrl",
  "bassUrl",
  "otherUrl",
  "guitarUrl",
  "pianoUrl",
  "splitResults",
  "combinedText",
  "kieTaskId",
  // The resolution the job recorded beside its task (job-finalize 3c): a
  // server run's take carries it onto its result row, where a Grok Extend's
  // quote reads it.
  "recordedResolution",
  "listResults",
  "brandLessons",
  "approved",
  "reason",
  "score",
  "feedback",
  "details",
  // reference-sheet emits { imageUrl, panelUrls }. imageUrl flows on the `sheet`
  // handle; panelUrls (this key) is spread into downstream referenceImageUrls by
  // routeOutput when wired via the `panels` handle.
  "panelUrls",
  // pro-3d-render emits { videoUrl, scenePlan, shotStills[] }. shotStills is
  // spread into downstream referenceImageUrls by the input resolver when the
  // edge leaves the `stills` handle; without this key the live DAG path drops
  // it and the handle resolves to nothing.
  "shotStills",
  // suno-separate: every stem / take URL and how the run ran (one shared list
  // with the worker and the editor) — without these the live DAG drops the
  // isolated / without takes and every full-stems stem it has no key for.
  ...SUNO_SEPARATE_RESULT_FIELDS,
  ...SUNO_SEPARATE_META_FIELDS,
  // The separation's task id and each stem's id, for Suno Convert to WAV.
  ...SUNO_SEPARATE_ID_FIELDS,
])]

// Job output_data keys that all map to NodeOutput.plan — derived from COMPOSER_PLAN_MAP + generic "plan"
const PLAN_OUTPUT_KEYS = [...COMPOSER_PLAN_FIELDS, "plan"]

/**
 * Extract output from a source node's static data (no execution needed).
 *
 * `sourceHandle` is honoured for nodes whose output varies by handle (group /
 * collect — `out-text` / `out-image` / `out-video` / `out-audio`). For other
 * source types the handle is ignored at this extraction level — handle-based
 * routing happens downstream in `getPrimaryOutput`.
 *
 * `context` is required for group/collect to read children / incoming
 * upstreams. When omitted, group/collect return `undefined` — the caller
 * accepts the gap (e.g., single-node Run with no graph access).
 *
 * Both new params are appended (sourceHandle, context) so existing callers
 * that pass only `(node, triggerData?)` continue to typecheck unchanged.
 */
export function extractSourceNodeOutput(
  node: SimpleNode,
  triggerData?: Record<string, unknown>,
  sourceHandle?: string | null,
  context?: ExtractContext,
): NodeOutput | undefined {
  const data = node.data
  const type = node.type

  if (type === "group" || type === "collect") {
    if (!context) return undefined
    const buckets = aggregateBuckets(node, context)
    const requestedType = parseGroupHandle(sourceHandle)
    if (!requestedType) return undefined
    const firstItem = buckets[requestedType][0]
    if (!firstItem) return undefined
    if (requestedType === "text") return { text: firstItem }
    if (requestedType === "image") return { imageUrl: firstItem }
    if (requestedType === "video") return { videoUrl: firstItem }
    if (requestedType === "audio") return { audioUrl: firstItem }
    return undefined
  }

  switch (type) {
    case "text-prompt": {
      const text = (data.text as string | undefined)?.trim()
      return text ? { text } : undefined
    }

    case "upload-image": {
      // User-provided URL (data.url) takes priority over stale generatedResults.
      // In app-runner / presentation mode, inputOverrides set data.url to the
      // user's uploaded image — generatedResults is a stale workflow snapshot.
      const directUrl = (data.url as string | undefined)?.trim()
      const url = directUrl || getActiveResultUrl(data)
      return url ? { imageUrl: url } : undefined
    }

    case "paint-mask": {
      // Hand-painted mask — durable user config on node data (never a job
      // output). Exposed as maskUrl so the `mask` source handle resolves it.
      const url = (data.maskUrl as string | undefined)?.trim()
      return url ? { maskUrl: url } : undefined
    }

    case "upload-video": {
      const url = (data.url as string | undefined)?.trim()
      return url ? { videoUrl: url } : undefined
    }

    case "upload-audio": {
      const url =
        (data.r2Url as string | undefined)?.trim() ||
        (data.url as string | undefined)?.trim()
      return url ? { audioUrl: url } : undefined
    }

    case "suno-voice": {
      // Source node — voiceId stored on data after one-time setup. Consumer
      // routing reads `voiceId` and maps it to `personaId` on suno-generate /
      // cover / extend (see input-resolver.ts).
      const voiceId = (data.voiceId as string | undefined)?.trim()
      return voiceId ? { voiceId } : undefined
    }

    case "youtube-video": {
      // One rule for both engines (`@nodaro/shared`): the downloaded file when
      // it belongs to the node's CURRENT link, else the link itself — a direct
      // file url is a legitimate value of the field and passes through.
      const url = resolveVideoLinkOutput(data)
      return url ? { videoUrl: url } : undefined
    }

    case "reference-audio": {
      const url = (data.extractedAudioUrl as string | undefined)?.trim()
      return url ? { audioUrl: url } : undefined
    }

    case "list": {
      // Modern format: columns + rows (same as loop). Without this the backend
      // saw modern lists as empty sources, so the first-item fallback used by
      // routeOutput couldn't resolve a default value.
      const cols = data.columns as Array<{ handleId: string }> | undefined
      if (cols) {
        const first = firstListCell(data.rows)
        return first ? { text: first } : undefined
      }
      // Rows-only shape (rows present, columns absent) — the loop→list rename
      // does NOT backfill columns, so a renamed rows-only loop lands here. Read
      // the first row's first cell (as the retired `loop` case did), BEFORE the
      // legacy `items` fallback, so `list` is a true superset of `loop`.
      const firstRowVal = firstListCell(data.rows)
      if (firstRowVal) return { text: firstRowVal }
      // Legacy format: newline-separated items string
      const items = (data.items as string | undefined) || ""
      const lines = items
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
      if (lines.length === 0) return undefined
      // Always return first item; per-edge output mode routing is in input-resolver
      return { text: lines[0] }
    }

    case "webhook-trigger": {
      if (!triggerData) return undefined

      // Dynamic params: output keyed by param.id with values from triggerData[param.name]
      const params = data.params as Array<{ id: string; name: string; type: string }> | undefined
      if (params && params.length > 0) {
        const output: NodeOutput = {}
        const paramOutputs: Record<string, string> = {}
        for (const p of params) {
          const val = triggerData[p.name]
          if (val == null) continue
          const strVal = String(val)
          paramOutputs[p.id] = strVal
          // Also set top-level fields for getPrimaryOutput compatibility
          if (p.type === "text") output.text = strVal
          else if (p.type === "imageUrl") output.imageUrl = strVal
          else if (p.type === "videoUrl") output.videoUrl = strVal
          else if (p.type === "audioUrl") output.audioUrl = strVal
        }
        output.paramOutputs = paramOutputs
        return Object.keys(paramOutputs).length > 0 ? output : { text: JSON.stringify(triggerData) }
      }

      // Legacy fallback: hardcoded field extraction
      const output: NodeOutput = {}
      if (triggerData.prompt) output.text = triggerData.prompt as string
      if (triggerData.imageUrl) output.imageUrl = triggerData.imageUrl as string
      if (triggerData.videoUrl) output.videoUrl = triggerData.videoUrl as string
      if (triggerData.audioUrl) output.audioUrl = triggerData.audioUrl as string
      return Object.keys(output).length > 0 ? output : { text: JSON.stringify(triggerData) }
    }

    case "schedule-trigger": {
      // Prefer user-configured text (matches frontend), fall back to trigger timestamp
      const scheduleText = (data.text as string | undefined)?.trim()
      if (scheduleText) return { text: scheduleText }
      if (!triggerData) return undefined
      return { text: (triggerData.timestamp as string) ?? new Date().toISOString() }
    }

    case "telegram-trigger": {
      const td = triggerData || {}
      const output: NodeOutput = {}
      if (td.text) output.text = td.text as string
      if (td.imageUrl) output.imageUrl = td.imageUrl as string
      if (td.videoUrl) output.videoUrl = td.videoUrl as string
      if (td.audioUrl) output.audioUrl = td.audioUrl as string
      // Store Telegram-specific fields in paramOutputs for downstream access
      const paramOutputs: Record<string, string> = {}
      if (td.chatId) paramOutputs["chatId"] = td.chatId as string
      if (td.messageId) paramOutputs["messageId"] = td.messageId as string
      if (td.senderId) paramOutputs["senderId"] = td.senderId as string
      if (td.chatType) paramOutputs["chatType"] = td.chatType as string
      if (Object.keys(paramOutputs).length > 0) output.paramOutputs = paramOutputs
      return Object.keys(output).length > 0 ? output : { text: JSON.stringify(td) }
    }

    // The account lane: the message, plus its named outputs (@nodaro/shared
    // telegram-account-trigger). Every post field is present even when empty,
    // so a wire from one carries "" — never the message text in its place.
    case "telegram-account-trigger": {
      const td = triggerData || {}
      const output: NodeOutput = { paramOutputs: telegramAccountTriggerOutputs(td) }
      if (td.text) output.text = td.text as string
      if (td.imageUrl) output.imageUrl = td.imageUrl as string
      if (td.videoUrl) output.videoUrl = td.videoUrl as string
      if (td.audioUrl) output.audioUrl = td.audioUrl as string
      // No message and no message facts (a Run with no Telegram message behind
      // it): the message output stays the raw trigger data, as it always was.
      const hasMessage = output.text !== undefined || output.imageUrl !== undefined || output.videoUrl !== undefined || output.audioUrl !== undefined
      const hasFacts = ["chatId", "messageId", "senderId", "chatType"].some((key) => !!td[key])
      if (!hasMessage && !hasFacts) output.text = JSON.stringify(td)
      return output
    }

    case "sub-workflow-input": {
      // Source node when this workflow is invoked as a sub-workflow OR
      // published as a component — inputOverrides set data.__injectedPortValues
      // upstream and getPrimaryOutput(..., sourceHandle) then routes the right
      // port value to each downstream edge.  Without this case, getNodeOutput
      // returns undefined and downstream nodes execute with no inputs.
      const injected = data.__injectedPortValues as Record<string, string> | undefined
      if (!injected) return undefined
      const output: NodeOutput = { _injectedPortValues: injected }
      const firstValue = Object.values(injected)[0]
      if (firstValue) output.text = firstValue
      return output
    }

    default:
      return undefined
  }
}

/**
 * Extract the full list of items from a list-producing source node.
 * Returns string[] if the node produces multiple items, undefined otherwise.
 * Used by the orchestrator to detect fan-out scenarios.
 *
 * `sourceHandle` is required for group/collect — selects which type bucket
 * (`out-text` / `out-image` / `out-video` / `out-audio`) to read. `context`
 * is required for group/collect to read children / incoming upstreams.
 * Both new params are appended after `triggerData` so existing callers that
 * pass only `(node, triggerData?)` continue to typecheck unchanged.
 */
export function extractSourceNodeOutputAsList(
  node: SimpleNode,
  triggerData?: Record<string, unknown>,
  sourceHandle?: string | null,
  context?: ExtractContext,
): string[] | undefined {
  const data = node.data
  const type = node.type

  if (type === "group" || type === "collect") {
    if (!context) return undefined
    const buckets = aggregateBuckets(node, context)
    const requestedType = parseGroupHandle(sourceHandle)
    if (!requestedType) return undefined
    const items = buckets[requestedType]
    // Mirror existing semantics: only return when there's more than one item
    // (single-item lists are scalar; fan-out detectors filter on length > 1).
    return items.length > 1 ? [...items] : undefined
  }

  // Generate Text (llm-chat) `items` handle: fan-out list = the LLM result
  // split on the ===NEXT=== delimiter via the shared splitGeneratedItems helper
  // (identical to extractSavedNodeOutput's `items` field and the frontend
  // extractNodeOutputAsList). This is the ONLY handle that splits — the
  // default/`text` handle stays scalar (falls through to the switch default →
  // undefined, no fan-out). Matches frontend node-input-resolver §items.
  if (type === "llm-chat" && sourceHandle === "items") {
    const items = splitGeneratedItems(data.generatedText as string | undefined)
    return items.length > 0 ? items : undefined
  }

  switch (type) {
    case "list": {
      // Modern format: columns + rows (matches frontend extractNodeOutputAsList)
      // Without this the backend orchestrator (Run from here) couldn't fan out
      // over list nodes built in the modern UI, since the default column is
      // just a single-column grid — its data lives in rows, not `items`.
      const cols = data.columns as Array<{ handleId: string }> | undefined
      if (cols) {
        const values = savedListRows(data.rows).map((r) => r[0]?.trim()).filter((v): v is string => !!v && v.length > 0)
        return values.length > 1 ? values : undefined
      }
      // Rows-only shape (rows present, columns absent) — the loop→list rename
      // does NOT backfill columns, so a renamed rows-only loop lands here. Fan
      // out over the first column (as the retired `loop` case did), BEFORE the
      // legacy `items` fallback, so `list` is a true superset of `loop`.
      const rows = savedListRows(data.rows)
      if (rows.length > 1) {
        const values = rows.map((row) => row[0]?.trim()).filter((v): v is string => !!v && v.length > 0)
        return values.length > 1 ? values : undefined
      }
      // Legacy format: newline-separated items string
      const items = (data.items as string | undefined) || ""
      const lines = items
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
      return lines.length > 1 ? lines : undefined
    }

    default:
      return undefined
  }
}

/**
 * Reconcile a published-app `items` input override against a columns-present
 * list node.
 *
 * The app-runtime `ListInputCard` (fullscreen) always writes the user's edited
 * values as an `items: string[]` override (see
 * `frontend/src/components/presentation/input-cards/list-input-card.tsx`),
 * regardless of whether the underlying list is the legacy newline-string shape
 * or the modern `columns`+`rows` shape. But both list extractors
 * (`extractSourceNodeOutput` / `extractSourceNodeOutputAsList`) check
 * `if (cols)` FIRST and read `rows` — so for a columns-present list the `items`
 * override was silently ignored and the workflow ran on the STALE snapshot
 * `rows`, not the user's input.
 *
 * This helper makes the `items` override authoritative: when the merged node
 * data carries BOTH `columns` and an array `items` (the override), it rewrites
 * `rows` to one single-cell row per item (`items.map(v => [v])`) — the exact
 * shape the modern single-column list reader/fan-out expects — and drops the
 * now-stale `items` key so no downstream reader is confused by two sources.
 *
 * Mutates `data` in place. No-op when there are no `columns`, when `items` is
 * not an array (legacy newline-string lists keep their `items` semantics), or
 * for non-list data. Idempotent. Also fixes the pre-existing native
 * single-column-list-as-app-input case, not just migrated former-`loop` nodes.
 */
export function coerceListItemsOverrideToRows(data: Record<string, unknown>): void {
  const cols = data.columns
  if (!Array.isArray(cols)) return
  const items = data.items
  if (!Array.isArray(items)) return
  data.rows = items.map((v) => [typeof v === "string" ? v : String(v ?? "")])
  delete data.items
}

/**
 * The value one fan-out iteration adds to its node's `listResults` (what a
 * downstream "each" edge then reads, one row per iteration): the media URL,
 * else the text. A per-handle fan-out node (`FAN_OUT_EACH_HANDLES`) adds its
 * PRIMARY output instead — Camera Switch's is each clip's switched EDL (JSON),
 * which has neither, so every row used to be "" and Apply EDL rendered clip 0.
 */
export function fanOutIterationValue(output: NodeOutput, nodeType: string | undefined): string {
  const perHandle = nodeType ? FAN_OUT_EACH_HANDLES[nodeType] : undefined
  if (nodeType && perHandle) return getPrimaryOutput(output, nodeType, perHandle.primary) ?? ""
  return output.imageUrl || output.videoUrl || output.audioUrl || output.text || ""
}

/**
 * The structured JSON a consumer that reads JSON (Extract Field, JSON Process,
 * the list operators) takes off a source's output, for the pip its wire leaves
 * from: a node unit's look pip its own output as a plain wire reads it — the
 * active take's own, after a run once per upstream item too (`unitPipJson`
 * "take"; a list operator reads a unit's look pip through unitLookPipJsonFor
 * first) — any other source `output.json`. Mirrors the editor's sourceJsonOf.
 */
export function structuredJsonOf(output: NodeOutput | undefined, sourceType: string | undefined, sourceHandle: string | null | undefined): unknown {
  const unit = output ? unitDescriptorOf(sourceType) : undefined
  // A consumer of one JSON value reads a plain wire: the active take's own (unitPipJson "take").
  if (output && unit && unitLookPipOf(unit, sourceHandle)) return unitPipJson(unit, output, sourceHandle, "take")
  return output?.json
}

/** Whether a wire from `sourceHandle` leaves a node unit's look (JSON) pip — the one it names, else the first output. */
export function isUnitLookPip(sourceType: string | undefined, sourceHandle: string | null | undefined): boolean {
  const unit = unitDescriptorOf(sourceType)
  return unit !== undefined && unitLookPipOf(unit, sourceHandle) !== undefined
}

/**
 * The files a wire from a node unit's LIST pip hands a consumer that takes a
 * list (the list operators): that pip's own list off `output` (`unitLists`),
 * empty when it holds none. Undefined for any other source or pip, which keep
 * their own reads. The twin of structuredJsonOf for list pips.
 */
export function unitListOf(output: NodeOutput | undefined, sourceType: string | undefined, sourceHandle: string | null | undefined): readonly string[] | undefined {
  const unit = output ? unitDescriptorOf(sourceType) : undefined
  if (!output || !unit || !unitListPipOf(unit, sourceHandle)) return undefined
  return unitListPipItems(unit, output, sourceHandle) ?? []
}

/**
 * What a wire from a node unit's look pip hands a fan-out: that output's own
 * JSON (`unitPipJson`) — this run's output, or the seeded saved one, else (no
 * state) its saved data. Undefined for any other source or pip, which keep the
 * generic list reads. Mirrors the editor's extractNodeOutputAsList, which lists
 * a unit's look pip ahead of every other read.
 */
export function unitLookPipJsonFor(
  node: SimpleNode,
  state: NodeExecutionState | undefined,
  sourceHandle: string | null | undefined,
): { readonly value: unknown } | undefined {
  const unit = unitDescriptorOf(node.type)
  if (!unit || !unitLookPipOf(unit, sourceHandle)) return undefined
  const output = unitPipOutputOf(node, state)
  return { value: output ? unitPipJson(unit, output, sourceHandle, "list") : undefined }
}

/**
 * What a wire from a node unit's LIST pip lists: the files that one run made on
 * that pip (`unitLists`) — this run's output, or the seeded saved one, else (no
 * state) its saved data; `items` undefined when it holds none (an empty list is
 * no value — never another output's, nor the node's take history). Undefined
 * for any other source or pip, which keep their own list reads. Mirrors the
 * editor's extractNodeOutputAsList.
 */
export function unitListPipItemsFor(
  node: SimpleNode,
  state: NodeExecutionState | undefined,
  sourceHandle: string | null | undefined,
): { readonly items: readonly string[] | undefined } | undefined {
  const unit = unitDescriptorOf(node.type)
  if (!unit || !unitListPipOf(unit, sourceHandle)) return undefined
  const output = unitPipOutputOf(node, state)
  return { items: output ? unitListPipItems(unit, output, sourceHandle) : undefined }
}

/**
 * The batch a wire from the take pip of a node unit whose takes carry side
 * outputs lists: the takes of a run once per upstream item — this run's
 * (`listResults`), or with no state its saved last batch (`unitSavedOutput`,
 * from `__listResults`) — never its take history. Mirrors the editor's unitPipList.
 */
export function unitTakeBatchFor(node: SimpleNode, state: NodeExecutionState | undefined): string[] | undefined {
  return unitPipOutputOf(node, state)?.listResults
}

/**
 * The output a node unit's side pip (look or list) is read from: this run's
 * state's, or — with no state at all (savedDataAllowed's first case) — its
 * saved output. A seeded state carries its saved output already.
 */
function unitPipOutputOf(node: SimpleNode, state: NodeExecutionState | undefined): NodeOutput | undefined {
  return state ? state.output : extractSavedNodeOutput(node)
}

const SCENE_PIPS = ["last_frame", "audio_track", "composite_video", "video"] as const

/** What a Scene hands on once its production made it: its clip, its last frame and its sound, each by its pip. */
export function sceneNodeOutput(data: Record<string, unknown>): NodeOutput {
  const made = SCENE_PIPS.flatMap((pip): Array<[string, string]> => {
    const url = sceneOutput(data, pip)
    return url ? [[pip, url]] : []
  })
  return made.length > 0 ? { sceneOutputs: Object.fromEntries(made) } : {}
}

/**
 * Get the primary media URL or text from a NodeOutput, given the source node type.
 * Uses the media type sets from execution-graph.ts for consistency.
 */
export function getPrimaryOutput(
  output: NodeOutput,
  sourceType: string,
  sourceHandle?: string | null,
): string | undefined {
  // Group / Collect: aggregation is dynamic — getPrimaryOutput operates on a
  // pre-built NodeOutput and cannot recompute buckets without nodes/edges.
  // Callers that need the value go through extractSourceNodeOutput with a
  // context, which builds a NodeOutput populated for the requested handle
  // (e.g., { text: firstItem } for `out-text`). When that NodeOutput is
  // passed back in here, fall through to the standard text/url routing.
  if (sourceType === "group" || sourceType === "collect") {
    const requestedType = parseGroupHandle(sourceHandle)
    if (requestedType === "text") return output.text
    if (requestedType === "image") return output.imageUrl
    if (requestedType === "video") return output.videoUrl
    if (requestedType === "audio") return output.audioUrl
    return output.text || output.imageUrl || output.videoUrl || output.audioUrl
  }

  // The UGC nodes hand on each pip's own value (`ugcOutputs`); an edge with no
  // pip reads the node's primary output. UGC Clip is a video node: its one
  // output is the clip it holds (`videoUrl` — the job's, or the take the node
  // shows), its pip value as the fallback. UGC Finish is one too: a wire that
  // is not a Bundle reads its video, the finished clip the node shows (its
  // active result; it holds no `ugcOutputs`). Ahead of every media set below, which would answer a UGC
  // node by its type alone. Mirrors the frontend execution-graph.ts
  // extractNodeOutput.
  if (UGC_NODE_TYPES.has(sourceType)) {
    const value = ugcPipValue(output.ugcOutputs, sourceType, sourceHandle)
    return sourceType === "ugc-clip" || sourceType === "ugc-finish-clips" ? output.videoUrl || value : value
  }

  // A node unit's JSON (look) pip hands on its own JSON string (unitOutputs), a
  // list pip its first file (unitLists) — nothing when it holds none, never the
  // take; its media and text pips take the paths below. Mirrors the editor's unitOutputValue.
  const unit = unitDescriptorOf(sourceType)
  if (unit && (unitLookPipOf(unit, sourceHandle) || unitListPipOf(unit, sourceHandle))) return unitPipValue(unit, output, sourceHandle)

  // Sub-workflow / component output routing by handle (matches frontend)
  if (sourceType === "sub-workflow" || sourceType === "component") {
    const outputResults = output._outputResults
    if (sourceHandle && outputResults) {
      const portId = sourceHandle.replace(/^out_/, "")
      if (outputResults[portId]) return outputResults[portId]
    }
    // Fall back to visible output port (matches frontend routeSnapshot.visibleOutputPortId)
    if (outputResults) {
      const visiblePortId = output._visibleOutputPortId
      if (visiblePortId && outputResults[visiblePortId]) return outputResults[visiblePortId]
      // Fall back to first result value
      const firstValue = Object.values(outputResults)[0]
      if (firstValue) return firstValue
    }
    return output.text || output.imageUrl || output.videoUrl || output.audioUrl
  }

  // Sub-workflow-input handle routing (matches frontend: look up specific port value)
  if (sourceType === "sub-workflow-input") {
    if (sourceHandle && output._injectedPortValues) {
      const val = output._injectedPortValues[sourceHandle]
      if (val) return val
    }
    // Fall back to first value
    if (output._injectedPortValues) {
      const firstValue = Object.values(output._injectedPortValues)[0]
      if (firstValue) return firstValue
    }
    return output.text
  }

  // Triggers with named outputs (a webhook's params, a Telegram message's
  // fields): a wire from a named handle carries THAT value in every reader —
  // routers, connected Lists, field pips and {Label} refs read here, not
  // through routeOutput. An account trigger's named output that is empty
  // answers "", never the message text in its place. Mirrors the frontend
  // execution-graph.ts trigger branches.
  if (sourceType === "telegram-account-trigger" && isTelegramAccountTriggerNamedHandle(sourceHandle)) {
    return output.paramOutputs?.[sourceHandle] ?? ""
  }
  if (
    NAMED_OUTPUT_TRIGGER_TYPES.has(sourceType) &&
    sourceHandle &&
    output.paramOutputs &&
    Object.prototype.hasOwnProperty.call(output.paramOutputs, sourceHandle)
  ) {
    return output.paramOutputs[sourceHandle]
  }

  // motion-graphics (lottie engine): the `lottie` source handle emits the
  // authored Lottie JSON's R2 URL (Phase 4), routed into lottie-overlay's
  // lottieAssets by input-resolver's `lottie` targetHandle case. Every other
  // handle (default `composition`) keeps the plan-marker path below. Must
  // precede the generic PLAN_NODE_TYPES check, which returns "plan-ready" for
  // every handle. Mirrors frontend execution-graph.ts extractNodeOutput.
  if (sourceType === "motion-graphics" && sourceHandle === "lottie") {
    return output.lottieUrl
  }

  // 3D Render Pro emits BOTH halves of one operation: the `video` source handle
  // carries the exported MP4, every other handle (default `composition`) the
  // scene revision. Must precede the PLAN_NODE_TYPES check below, which would
  // otherwise answer "plan-ready" on the video handle too and hand a downstream
  // video consumer a marker instead of a URL. Mirrors the frontend
  // execution-graph.ts branch of the same name.
  if (sourceType === "pro-3d-render") {
    if (sourceHandle === "video") return output.videoUrl
    // `stills` → the FIRST still, so the edge carries a real image URL; the
    // whole ordered set is spread into referenceImageUrls by the input
    // resolver. Mirrors the frontend execution-graph.ts branch.
    if (sourceHandle === "stills") return output.shotStills?.[0]?.url
  }

  // Plan nodes return a marker
  if (PLAN_NODE_TYPES.has(sourceType)) {
    return output.plan ? "plan-ready" : undefined
  }

  // Selector: route by sourceHandle. "rest" → restResults[0], default + explicit
  // "picked" handle → pickedResults[0] with output.text as fallback. Mirrors the
  // frontend execution-graph.ts selector branch. Empty arrays return "" (not
  // undefined) so resolveNodeInputs' `if (!output) continue` doesn't silently
  // drop the edge — picked already does this via `output.text` ("" set by
  // executeSelector when picked is empty); rest mirrors that to keep behavior
  // symmetric (e.g. selector picked everything → restResults = [] → "" emitted
  // so downstream sees an empty string, not a dropped edge).
  if (sourceType === "selector") {
    if (sourceHandle === "rest") {
      return output.restResults?.[0] ?? ""
    }
    // Default + explicit "picked" handle
    return output.pickedResults?.[0] ?? output.text
  }

  // Suno-separate: support stem routing via sourceHandle. The Batch 2 rename
  // normalized `vocal-out` → `vocals` and `instrumental-out` → `instrumental`;
  // the load-time edge migration rewrites legacy ids on workflow load. Both
  // the new (`vocals`/`instrumental`) AND the singular pre-migration form
  // (`vocal`/`instrumental`) are accepted here as a safety net for any edge
  // that bypassed the migration (e.g. an MCP-built workflow that didn't go
  // through `loadWorkflow`).
  // A stem that did not come back is empty, never the main audio (only an
  // output of the pre-stems shape, `audioUrl` alone, feeds vocals/instrumental)
  // — the shared rule the editor's engine applies too.
  if (sourceType === "suno-separate" && sourceHandle) {
    return sunoSeparateHandleUrl(output as Readonly<Record<string, unknown>>, sourceHandle)
  }

  // Audio-separation (Demucs): route each of the 7 stem handles; fall back to
  // the primary audio. Handle id = stem name (only vocals→vocalUrl is irregular).
  if (sourceType === "audio-separation" && sourceHandle) {
    switch (sourceHandle) {
      case "vocals": return output.vocalUrl || output.audioUrl
      case "instrumental": return output.instrumentalUrl || output.audioUrl
      case "drums": return output.drumsUrl || output.audioUrl
      case "bass": return output.bassUrl || output.audioUrl
      case "other": return output.otherUrl || output.audioUrl
      case "guitar": return output.guitarUrl || output.audioUrl
      case "piano": return output.pianoUrl || output.audioUrl
    }
  }

  // Scene: each pip hands on its own file. An older scene holds a picture and a clip of its own.
  if (sourceType === "scene") {
    const made = output.sceneOutputs?.[sourceHandle || "composite_video"]
    if (made) return made
    if (sourceHandle === "last_frame") return output.imageUrl
    if (sourceHandle === "audio_track") return undefined
    if (sourceHandle === "video" || sourceHandle === "composite_video") return output.videoUrl
  }

  // Voice-design: the voiceId handle hands on the SAVED voice of the result the
  // node shows, and nothing for a result that was not saved. Never the run's
  // `generatedVoiceId`: that is a preview id no speech or voice changer call
  // accepts (@nodaro/render-rules saved-designed-voice.ts, the editor's rule too).
  if (sourceType === "voice-design" && sourceHandle === "voiceId") {
    return output.savedVoiceId
  }

  // Suno-voice: primary output is the voice persona id. Without this case the
  // orchestrator's `if (!output) continue` in resolveNodeInputs skips the
  // suno-voice → personaId routing block (input-resolver.ts), so workflow runs
  // would silently omit personaId. Frontend single-node Run is unaffected (it
  // pulls data.voiceId from extractNodeOutput in execution-graph.ts).
  if (sourceType === "suno-voice") {
    return output.voiceId
  }

  // Reference Sheet: dual-output. `panels` → first clean panel URL (the full set
  // is spread into referenceImageUrls by routeOutput); `sheet`/default → the
  // composited sheet. Motion sheets carry both videoUrl + imageUrl (same MP4
  // URL); still sheets carry only imageUrl — so prefer videoUrl so a downstream
  // video consumer gets a video URL. Mirrors the frontend execution-graph.ts branch.
  if (sourceType === "reference-sheet") {
    if (sourceHandle === "panels") return output.panelUrls?.[0]
    return output.videoUrl ?? output.imageUrl
  }

  // Web-scrape: single `json` output handle. Stringify here so non-Extract-Field
  // text consumers receive a JSON string; Extract Field reads state.output.json
  // directly (it bypasses getPrimaryOutput).
  if (sourceType === "web-scrape" && sourceHandle === "json") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Silence-detect: single `json` output handle carrying { version, ranges,
  // durationMs }. Stringify for generic text consumers; Extract Field / an EDL
  // consumer read state.output.json directly (bypassing getPrimaryOutput).
  // Mirrors the web-scrape json branch.
  if (sourceType === "silence-detect") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Audio-sync: single `json` output handle carrying { version, reference,
  // offsets, notes }. Stringified for generic text/json consumers, exactly like
  // silence-detect's ranges.
  if (sourceType === "audio-sync") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Site Capture: `image` (or no handle) → the first still (an Each / Bundle wire reads every
  // still through listResults); `json` → the whole capture, stringified for text consumers.
  // Mirrors the frontend execution-graph.ts branch; both read siteCaptureNodeOutputs.
  if (sourceType === "site-capture") {
    if (sourceHandle === "json") return output.json === undefined ? undefined : JSON.stringify(output.json)
    if (sourceHandle === "image" || !sourceHandle) return output.imageUrl
    return undefined
  }

  // Meta Ads scraper: `json` (the whole ad array, stringified for text
  // consumers) plus the FEATURED ad's `text` / `image` / `video` — the route
  // writes those three onto output_data, and extractSavedNodeOutput re-derives
  // them from the saved ad. Unknown handles return nothing rather than
  // falling through to the generic url/text catch-all.
  if (sourceType === "meta-ads-scrape" || sourceType === "instagram-scrape") {
    if (sourceHandle === "text") return output.text
    if (sourceHandle === "image") return output.imageUrl
    if (sourceHandle === "video") return output.videoUrl
    if (sourceHandle === "json" || !sourceHandle) {
      return output.json === undefined ? undefined : JSON.stringify(output.json)
    }
    return undefined
  }

  // Telegram Channel Feed: `json` → the posts (stringified for text consumers;
  // Extract Field and List read state.output.json directly); `text`, the
  // legacy `out`, or no handle → their digest.
  if (sourceType === "telegram-channel-feed") {
    // An idle tick is NOTHING on the json pip too — the route writes `json: []`,
    // and "[]" would run a paid model on two brackets, save a junk record and
    // publish a reply to nothing (the canvas returns undefined here as well).
    if (sourceHandle === "json") return Array.isArray(output.json) && output.json.length > 0 ? JSON.stringify(output.json) : undefined
    return output.text
  }

  // Collections: Read Collection's `json` → the records (stringified for text
  // consumers; Extract Field and List read state.output.json directly), `text`
  // or no handle → their digest. Save to Collection's one handle `json` → the
  // saved record; a text consumer gets its headline.
  if (sourceType === "collection-read") {
    // An empty window is NOTHING on both pips — "[]" would run a paid model on
    // two brackets and save a junk record (the canvas returns undefined too).
    if (sourceHandle === "json") return Array.isArray(output.json) && output.json.length > 0 ? JSON.stringify(output.json) : undefined
    return output.text
  }
  if (sourceType === "collection-write") {
    if (sourceHandle === "json" || !sourceHandle) return output.json === undefined ? output.text : JSON.stringify(output.json)
    return output.text
  }
  // Read Inspiration / Read Competitor: `json` → the posts (stringified for
  // text consumers), `text` or no handle → their digest. An empty read is
  // NOTHING on both pips, as for Read Collection.
  if (isSocialPostReaderNodeType(sourceType)) {
    if (sourceHandle === "json") return Array.isArray(output.json) && output.json.length > 0 ? JSON.stringify(output.json) : undefined
    return output.text
  }

  // Social Search: `json` → the posts the node passes on (stringified for text
  // consumers; Extract Field and List read state.output.json directly), `text`
  // → the same posts as a digest. Unknown handles return nothing.
  if (sourceType === "social-search") {
    if (sourceHandle === "text") return output.text
    if (sourceHandle === "json" || !sourceHandle) {
      return output.json === undefined ? undefined : JSON.stringify(output.json)
    }
    return undefined
  }

  // Video-analysis / video-audit: `json` + `text` output handles carry the SAME
  // stringified scene-segmented analysis (text is the prompt-typed alias).
  // Mirrors the web-scrape json branch — stringify for generic text consumers;
  // Extract Field reads state.output.json directly.
  //
  // ONE branch for both emitters (ANALYSIS_PRODUCER_TYPES): the audit's output
  // is the CORRECTED analysis in the same field on the same handles, so a
  // downstream consumer must not be able to tell an audited analysis from a raw
  // one. Mirrors the frontend extractNodeOutput branch.
  if (ANALYSIS_PRODUCER_TYPES.has(sourceType) && (sourceHandle === "json" || sourceHandle === "text")) {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Edit Plan: single `edl` (json) output handle carrying the EDL plan — an
  // `Edl` for tighten, a bare `Edl[]` for clips, a `{version, chapters}` for
  // chapters (already unwrapped onto output.json / data.generatedJson). The clips
  // FAN-OUT (the primary path, >1 clip) reads the array per-item via
  // getListInputForNode, so this SCALAR path is only hit for N=1, an empty clip
  // set, or an explicit "last"/first edge. It must NEVER stringify the ARRAY — a
  // downstream `edl` input's normalizeEdl would treat `[edl]` as an EDL with no
  // sources/segments → validateEdl 400. Emit the FIRST clip (one valid EDL), or
  // nothing for an empty set. A saved plan's `json` is already the person's
  // review (`editPlanSavedOutput`, TA13): the kept clips only, so this is the
  // first KEPT clip. Mirrors the frontend extractNodeOutput branch.
  // Camera Switch (B5): output.json is the pair { edl, transcript } — the
  // `transcript` handle carries the renamed transcript, the `edl` handle (and
  // the default) the switched edit. Mirrors the frontend extractNodeOutput.
  // Speaker Frames (P3.6): output.json is the stored track file's descriptor
  // (P3-22), on its one `tracks` handle. Mirrors the frontend extractNodeOutput.
  if (sourceType === "speaker-frames") {
    return output.json === undefined || output.json === null ? undefined : JSON.stringify(output.json)
  }

  if (sourceType === "camera-switch") {
    const pair = output.json as { edl?: unknown; transcript?: unknown } | undefined
    const value = sourceHandle === "transcript" ? pair?.transcript : pair?.edl
    return value === undefined || value === null ? undefined : JSON.stringify(value)
  }

  if (sourceType === "edit-plan") {
    const plan = output.json
    if (plan === undefined || plan === null) return undefined
    if (Array.isArray(plan)) return plan.length > 0 ? JSON.stringify(plan[0]) : undefined
    return JSON.stringify(plan)
  }

  // Content Recipe: `json` → the recipe object, stringified for generic
  // consumers (Extract Field reads state.output.json directly). `text` / no
  // handle fall through to TEXT_SOURCE_TYPES below (the readable recipe).
  if (sourceType === "content-recipe" && sourceHandle === "json") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Describe-to-picker: single `picker-json` output (a structured catalog JSON
  // object). Stringify for generic text consumers; Extract Field / the picker
  // consumer read state.output.json directly (bypassing getPrimaryOutput).
  // Mirrors the web-scrape `json` branch — it is a data/JSON producer, not text.
  if (sourceType === "describe-to-picker") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Transcribe: dual output. `json` handle → the normalized `Transcript`
  // (stringified for generic consumers; Extract Field reads state.output.json
  // directly). `text` / no-handle fall through to TEXT_SOURCE_TYPES below and
  // return output.text UNCHANGED — the `text` handle and `{Label}` refs keep
  // resolving the plain transcript exactly as before. Mirrors web-scrape's json
  // branch and the frontend execution-graph.ts transcribe branch.
  if (sourceType === "transcribe" && sourceHandle === "json") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Text to Dialogue: dual output. `json` → the Transcript the model's timings
  // built (stringified for generic consumers; Extract Field reads
  // state.output.json directly); `audio` / no handle fall through to the audio
  // set below and return output.audioUrl UNCHANGED. Mirrors transcribe.
  if (sourceType === "text-to-dialogue" && sourceHandle === "json") {
    return output.json === undefined ? undefined : JSON.stringify(output.json)
  }

  // Extract Field: single `text` output.
  if (sourceType === "extract-field") {
    return output.extractedText
  }

  // JSON Process: stringify processedResult for text consumers.
  if (sourceType === "json-process") {
    return processedResultToText(output.processedResult)
  }

  // QA-check: route by approved/rejected handle.
  // Strict equality on boolean — truthy checks would conflate `undefined`
  // (unexecuted) with `false` (rejected), causing unexecuted qa-check nodes
  // to silently fire the rejected branch. Matches frontend execution-graph.ts.
  if (sourceType === "qa-check" && sourceHandle) {
    if (output.approved === undefined) return undefined
    if (sourceHandle === "approved" && output.approved === true) return output.reason
    if (sourceHandle === "rejected" && output.approved === false) return output.reason
    return undefined
  }

  if (sourceType === "image-critic") {
    if (output.approved === undefined) return undefined
    if (sourceHandle === "approved" && output.approved === true) return output.feedback ?? ""
    if (sourceHandle === "rejected" && output.approved === false) return output.feedback ?? ""
    if (!sourceHandle) return output.feedback ?? ""
    return undefined
  }

  // Router: route by handle ID matching route UUID
  if (sourceType === "router" && sourceHandle) {
    return output.routeOutputs?.[sourceHandle]
  }
  if (sourceType === "router") {
    return output.text
  }

  // Reduce (fan-in): returns the single aggregated `result` string.
  // Without this case the fallback below would return undefined (reduce
  // doesn't populate any of imageUrl/videoUrl/audioUrl/text), so downstream
  // text consumers would silently see no value from a fan-in node.
  if (sourceType === "reduce") {
    return output.result
  }

  // Pitch & Tempo makes exactly one medium per run (audio in → audio, video in
  // → video), so whichever URL it produced is its output.
  if (sourceType === "pitch-tempo") {
    return output.videoUrl || output.audioUrl
  }

  // Adjust-volume can output either audio or video — respect lastInputType (matches frontend)
  if (sourceType === "adjust-volume") {
    if (output._lastInputType === "video") return output.videoUrl || output.audioUrl
    return output.audioUrl || output.videoUrl
  }

  // Voice-changer is dual-mode: audio in → audio out; video in → video out (+
  // revoiced audio). Route by the tapped output handle; default prefers video
  // when the node ran in video mode. Matches frontend extractNodeOutput.
  if (sourceType === "voice-changer") {
    if (sourceHandle === "audio") return output.audioUrl
    if (sourceHandle === "video") return output.videoUrl
    return output.videoUrl || output.audioUrl
  }

  // Voice-recast is dual-mode (same pattern as voice-changer): each detected
  // speaker is independently re-voiced. Route by the tapped output handle;
  // default prefers video when the node produced one.
  if (sourceType === "voice-changer-pro") {
    if (sourceHandle === "audio") return output.audioUrl
    if (sourceHandle === "video") return output.videoUrl
    return output.videoUrl || output.audioUrl
  }

  // Dubbing is dual-mode (same pattern as voice-changer): audio in → dubbed
  // audio; video in / video sourceUrl → dubbed video (+ audio sidecar).
  if (sourceType === "dubbing") {
    if (sourceHandle === "audio") return output.audioUrl
    if (sourceHandle === "video") return output.videoUrl
    return output.videoUrl || output.audioUrl
  }

  // Split-media ("Split into Chunks"): dual-output time chunker. Route by the
  // tapped handle so an audio-handle wire gets the audio chunk and a video-
  // handle wire gets the video chunk. Accepts the legacy "*-out" handle ids as
  // a safety net for edges that bypassed the load-time handle migration
  // (use-workflow-store.ts) — mirrors the suno-separate dual-handle case.
  if (sourceType === "split-media") {
    if (sourceHandle === "audio" || sourceHandle === "audio-out") return output.audioUrl
    if (sourceHandle === "video" || sourceHandle === "video-out") return output.videoUrl
    return output.videoUrl || output.audioUrl
  }

  // A render (RENDER_NODE_TYPES; apply-edl): dual-handle. The `json` handle
  // carries its json output — Apply EDL's is the remapped Transcript
  // (stringify for generic consumers; Extract Field reads state.output.json
  // directly). The DEFAULT (media) handle is the rendered cut — video OR audio
  // per the node's `output` setting. Without this branch the json edge resolves
  // to the video URL via the generic tail (the C4 audit-dag parity break).
  // Mirrors the frontend extractNodeOutput apply-edl branch.
  // A render whose transcript comes out on its OWN pip (Speaker View's
  // `transcript`, decided 2026-10-08) hands it there — absent (an older plugin,
  // or no transcript wired) is nothing, never the media.
  if (isRenderNodeType(sourceType)) {
    if (sourceHandle === RENDER_JSON_HANDLE) {
      return output.json === undefined ? undefined : JSON.stringify(output.json)
    }
    const transcriptPip = renderTranscriptOutputOf(sourceType)!.handle
    if (transcriptPip !== RENDER_JSON_HANDLE && sourceHandle === transcriptPip) {
      return output.transcript === undefined || output.transcript === null ? undefined : JSON.stringify(output.transcript)
    }
    return output.videoUrl || output.audioUrl
  }

  // A use-case node: `json` is its plan (Chapters: its chapter list), `text`
  // its text (Chapters' show notes — also what an unnamed pip of such a type
  // reads), any other pip the episode — video or audio.
  if (isUseCaseNodeType(sourceType)) {
    if (sourceHandle === "json") return output.json === undefined || output.json === null ? undefined : JSON.stringify(output.json)
    if (sourceHandle === "text" || (sourceHandle == null && usecaseResultIsText(sourceType))) return output.text
    return output.videoUrl || output.audioUrl
  }

  // Social-media-format: prefer video, fall back to image (matches frontend)
  if (sourceType === "social-media-format") {
    return output.videoUrl || output.imageUrl
  }

  // Preview node: route by the actual media type of the first item (matches frontend)
  if (sourceType === "preview") {
    return output.imageUrl || output.videoUrl || output.audioUrl || output.text
  }

  // Forced-alignment outputs alignment data, not text — serialize to match frontend
  if (sourceType === "forced-alignment") {
    if (output.alignment) return JSON.stringify(output.alignment)
    return output.text
  }

  // Teleporter passthrough — return the stored text value
  if (sourceType === "teleport-send" || sourceType === "teleport-receive") {
    return output.text
  }

  // Generate-script: prefer text (first scene imagePrompt), fall back to script existence
  if (sourceType === "generate-script") {
    return output.text
  }

  // Generate-mask: dual output. "mask" handle → the generated mask PNG;
  // default/"image" handle → the passthrough source image. Must precede the
  // IMAGE_SOURCE_TYPES / final fallback (which return output.imageUrl for every
  // handle). Mirrors frontend execution-graph.ts extractNodeOutput.
  if (sourceType === "generate-mask") {
    if (sourceHandle === "mask") return output.maskUrl
    return output.imageUrl
  }

  // Image Overlay: the composite on `image`, its mask on `mask` (the layers'
  // silhouette / a ring around it / the outside — the node's maskMode).
  if (sourceType === "image-overlay") {
    if (sourceHandle === "mask") return output.maskUrl
    const variantId = overlayVariantIdFromHandle(sourceHandle)
    if (variantId) return output.variants?.find((v) => v.id === variantId)?.url
    return output.imageUrl
  }

  // Paint-mask: single `mask` source handle — the hand-painted mask PNG is the
  // node's only output regardless of handle. Mirrors frontend execution-graph.ts.
  if (sourceType === "paint-mask") {
    return output.maskUrl
  }

  if (IMAGE_SOURCE_TYPES.has(sourceType)) return output.imageUrl
  if (VIDEO_SOURCE_TYPES.has(sourceType)) return output.videoUrl
  if (AUDIO_SOURCE_TYPES.has(sourceType)) return output.audioUrl
  if (TEXT_SOURCE_TYPES.has(sourceType)) return output.text

  // Fallback: return first available URL/text
  return output.imageUrl || output.videoUrl || output.audioUrl || output.text
}

// ---------------------------------------------------------------------------
// Helper to read generatedResults from node data (common pattern)
// ---------------------------------------------------------------------------

interface GeneratedResult {
  url?: string
  text?: string
  [key: string]: unknown
}

interface ScriptScene {
  imagePrompt?: string
  [key: string]: unknown
}

interface ScriptData {
  scenes: ScriptScene[]
  [key: string]: unknown
}

function getActiveResultUrl(data: Record<string, unknown>): string | undefined {
  const results = (data.generatedResults as GeneratedResult[] | undefined) ?? []
  const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
  return results[activeIndex]?.url
}

function getActiveResultText(data: Record<string, unknown>): string | undefined {
  const results = (data.generatedResults as Array<{ text?: string }> | undefined) ?? []
  const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
  return results[activeIndex]?.text
}

/** Extract the first scene's imagePrompt from script data (matches frontend extractNodeOutput). */
function getFirstSceneImagePrompt(data: Record<string, unknown>): { text?: string; script?: ScriptData } | undefined {
  const scriptResults = (data.generatedResults as Array<{ script?: ScriptData }> | undefined) ?? []
  const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
  const activeScript =
    scriptResults[activeIndex]?.script ??
    (data.generatedScript as ScriptData | undefined)
  if (!activeScript || !activeScript.scenes?.length) return undefined
  const text = activeScript.scenes[0]?.imagePrompt
  return text ? { text, script: activeScript } : { script: activeScript }
}

// ---------------------------------------------------------------------------
// Extract saved output from node data (for previously-executed nodes)
// ---------------------------------------------------------------------------

/** Image-generating node types that store results in generatedImageUrl / generatedResults */
const IMAGE_RESULT_TYPES = new Set([
  "generate-image",
  "reference-board",
  "edit-image",
  "image-to-image",
  "modify-image",
  "upscale-image",
  "remove-background",
  "extract-frame",
  "upload-image",
  // Image Collage: composites N images → one image (generatedImageUrl +
  // generatedResults[].url like every other image producer).
  "image-collage",
  // Image Overlay: base + up to 12 layers → one image (same result shape).
  "image-overlay",
])


/** Video-generating node types that store results in generatedVideoUrl / generatedResults */
const VIDEO_RESULT_TYPES = new Set([
  "image-to-video",
  "video-to-video",
  // Beeble SwitchX relight/composite — writes generatedVideoUrl + per-result url
  // like the other video producers, so DAG resume / "Run from here" hydrates a
  // downstream consumer from a previously-executed switchx without re-running.
  "switchx",
  "text-to-video",
  // Unified video node — its payload-builder case dispatches dynamically to the
  // i2v/t2v worker handlers, which write the same `generatedVideoUrl` / per-result
  // `url` fields back onto node.data. extractSavedNodeOutput must therefore
  // recognise the type so "Run from here" / DAG resume hydrates downstream nodes
  // from a previously-executed generate-video without re-running.
  "generate-video",
  // Generate Video Pro — multi-segment Seedance-2-family stitch (private-plugin
  // engine, see ee/billing/generate-video-pro-credits.ts). Writes the same
  // generatedVideoUrl / per-result `url` fields as every other video producer, so
  // "Run from here" / DAG resume can hydrate a downstream consumer from a
  // previously-executed generate-video-pro without re-running it.
  "generate-video-pro",
  // Edit Video Pro — replace-span Seedance-2 bridge (private-plugin engine,
  // see ee/billing/edit-video-pro-credits.ts). Writes the same
  // generatedVideoUrl / per-result `url` fields as every other video
  // producer, so "Run from here" / DAG resume can hydrate a downstream
  // consumer from a previously-executed edit-video-pro without re-running it.
  "edit-video-pro",
  "lip-sync",
  "speech-to-video",
  "motion-transfer",
  "video-upscale",
  "video-depth",
  "extend-video",
  // face-swap writes generatedVideoUrl + per-result `url` like the other video
  // producers. Without this entry, the "Run from here" path can't hydrate a
  // downstream consumer from a previously-executed face-swap without re-running.
  "face-swap",
  "video-retake",
  // video-sfx (adds an SFX track to a video) writes generatedVideoUrl + per-result
  // `url` like other video producers. Without this entry, "Run from here" / skip
  // resume can't hydrate a downstream consumer from a previously-executed
  // video-sfx (the live full-run path survived only via getPrimaryOutput's fallback).
  "video-sfx",
  "ai-avatar",
  "cinematic-avatar",
  "suno-music-video",
  "render-video",
  "combine-videos",
  // Assemble Narrated Video: fits N (clip, voice) blocks into one MP4, writes
  // generatedVideoUrl + per-result `url` like every other video producer.
  // Without this, "Run from here" / DAG resume can't hydrate a downstream
  // consumer from a previously-executed assemble-narrated-video without
  // re-running it.
  "assemble-narrated-video",
  "merge-video-audio",
  "add-captions",
  "resize-video",
  "social-media-format",
  "trim-video",
  "speed-ramp",
  "loop-video",
  "fade-video",
  // Video Mask (the mask video) and Mask Composite (the composite): generatedVideoUrl + per-result `url`.
  "video-mask",
  "mask-composite",
  // Video Overlay: timed image layers over a video — generatedVideoUrl + per-result `url`.
  "video-overlay",
  "transcode-video",
  "manual-edit",
])

/** Audio-generating node types that store results in generatedAudioUrl / generatedResults.
 *  NOTE: suno-separate, voice-design, and voice-changer are handled separately
 *  (they have extra output fields — voice-changer can emit video). */
const AUDIO_RESULT_TYPES = new Set([
  "text-to-speech",
  "generate-music",
  "text-to-audio",
  "suno-generate",
  "suno-cover",
  "suno-extend",
  "suno-mashup",
  "suno-replace-section",
  "suno-add-instrumental",
  "suno-add-vocals",
  "suno-convert-wav",
  "suno-upload-extend",
  "text-to-dialogue",
  // dubbing has its own dual-mode case above (video + audio sidecar).
  "voice-remix",
  "audio-isolation",
  "trim-audio",
  "mix-audio",
  "combine-audio",
  // Extract Audio: video in → audio out (stores generatedAudioUrl).
  "extract-audio",
])

/** Entity node types that store sourceImageUrl / generatedResults */
const ENTITY_RESULT_TYPES = new Set([
  "character",
  "face",
  "object",
  "creature",
  "location",
])

/**
 * Extract saved output from a node's data fields (for previously-executed nodes).
 * Backend port of frontend extractNodeOutput().
 * Used by the orchestrator to pre-populate out-of-subset nodes for "run from here".
 */
export function extractSavedNodeOutput(node: SimpleNode): NodeOutput | undefined {
  const data = node.data
  const type = node.type

  // A use-case node (legacy or a unit): the episode it shows, its plan with the
  // review applied, and its text. Ahead of the unit branch (decided 2026-10-18),
  // whose generic `from` read would save the wrong value, and of the media sets.
  if (isUseCaseNodeType(type)) return usecaseSavedNodeOutput(data, type)

  // A node unit's saved output is what its manifest declares (handles.outputs[].from,
  // the active result first for media) — never a legacy type below. Mirrors the
  // editor's extractNodeOutput (unit-compose.ts unitOutputValue).
  const unit = unitDescriptorOf(type)
  if (unit) return unitSavedOutput(unit, data)

  // The UGC nodes, by pip (savedUgcNodeOutput). Ahead of the media sets below:
  // UGC Clip is a video producer and would otherwise be read as a bare video.
  if (UGC_NODE_TYPES.has(type)) return savedUgcNodeOutput(type, data)

  // Generate-mask → { imageUrl, maskUrl } from the bespoke per-result shape
  // (generatedResults[i] = { imageUrl, maskUrl }, NOT GeneratedResult.url).
  // Image Overlay: expose BOTH outputs so the `mask` source handle hydrates
  // on a skipped / "Run from here" node too. Precedes IMAGE_RESULT_TYPES.
  if (type === "image-overlay") {
    const results = (data.generatedResults as Array<{ url?: string }> | undefined) ?? []
    const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
    const imageUrl = results[activeIndex]?.url ?? (data.generatedImageUrl as string | undefined)
    const maskUrl = data.generatedMaskUrl as string | undefined
    const out: NodeOutput = {}
    if (imageUrl) out.imageUrl = imageUrl
    if (maskUrl) out.maskUrl = maskUrl
    // The platform renders of the last run (the canvas stores them as overlayVariants).
    const variants = Array.isArray(data.overlayVariants)
      ? (data.overlayVariants as Array<{ id?: unknown; url?: unknown; label?: unknown; width?: unknown; height?: unknown }>)
          .filter((v) => typeof v.id === "string" && typeof v.url === "string")
          .map((v) => ({ id: v.id as string, url: v.url as string, ...(typeof v.label === "string" ? { label: v.label } : {}), ...(typeof v.width === "number" ? { width: v.width } : {}), ...(typeof v.height === "number" ? { height: v.height } : {}) }))
      : []
    if (variants.length) out.variants = variants
    return out.imageUrl || out.maskUrl ? out : undefined
  }

  // Must precede IMAGE_RESULT_TYPES so a skipped / "Run from here" generate-mask
  // still hydrates the mask handle instead of returning only the image.
  if (type === "generate-mask") {
    const results = (data.generatedResults as Array<{ imageUrl?: string; maskUrl?: string }> | undefined) ?? []
    const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
    const active = results[activeIndex]
    const imageUrl = active?.imageUrl ?? (data.generatedImageUrl as string | undefined)
    const maskUrl = active?.maskUrl ?? (data.generatedMaskUrl as string | undefined)
    const out: NodeOutput = {}
    if (imageUrl) out.imageUrl = imageUrl
    if (maskUrl) out.maskUrl = maskUrl
    return out.imageUrl || out.maskUrl ? out : undefined
  }

  // Reference Sheet → the sheet it shows and its clean panels, by pip
  // (getPrimaryOutput), so a sheet outside the run still hands both on. Mirrors
  // the editor's extractNodeOutput. A motion sheet is a clip, handed on as its
  // worker does: under `videoUrl` too, by which a consumer tells it from a picture.
  if (type === "reference-sheet") {
    const imageUrl = getActiveResultUrl(data)
    const panelUrls = savedStringList(data.panelUrls)
    const out: NodeOutput = {}
    if (imageUrl) out.imageUrl = imageUrl
    if (imageUrl && drivingLinkMedium(imageUrl) === "video") out.videoUrl = imageUrl
    if (panelUrls && panelUrls.length > 0) out.panelUrls = panelUrls
    return out.imageUrl || out.panelUrls ? out : undefined
  }

  // Content Recipe → the recipe object + its readable text, so a skipped /
  // "Run from here" recipe still feeds Content Ideas. NEVER generatedResults:
  // a run history there would be read as a LIST of recipes by the fan-in.
  if (type === "content-recipe") {
    const out: NodeOutput = {}
    if (data.generatedJson && typeof data.generatedJson === "object") out.json = data.generatedJson
    if (typeof data.generatedText === "string" && data.generatedText.trim()) out.text = data.generatedText
    return out.json !== undefined || out.text ? out : undefined
  }

  // Content Ideas → the ideas array, the digest, and one brief per idea on
  // listResults — the per-item value a downstream fan-out runs on (the
  // generic generatedJson list would hand it raw JSON instead of the brief).
  if (type === "content-ideas") {
    const briefs = Array.isArray(data.ideaBriefs)
      ? (data.ideaBriefs as unknown[]).filter((b): b is string => typeof b === "string" && b.trim() !== "")
      : []
    if (briefs.length === 0) return undefined
    const out: NodeOutput = { listResults: briefs }
    if (Array.isArray(data.generatedJson)) out.json = data.generatedJson
    out.text = typeof data.generatedText === "string" && data.generatedText.trim() ? data.generatedText : briefs.join("\n\n")
    return out
  }

  // Reduce (fan-in) → the aggregated string persisted on data.result. Without
  // this, a skipped / out-of-subset reduce can't hydrate downstream text
  // consumers (getPrimaryOutput("reduce") reads NodeOutput.result). Mirrors
  // frontend execution-graph.ts extractNodeOutput case "reduce".
  if (type === "reduce") {
    const result = (data.result as string | undefined)?.trim()
    return result ? { result } : undefined
  }

  // Image-generating nodes → imageUrl from generatedResults or generatedImageUrl.
  // upload-image: prefer data.url (user input) over stale generatedResults,
  // same rationale as extractSourceNodeOutput — user input must win.
  if (IMAGE_RESULT_TYPES.has(type)) {
    const directUrl = type === "upload-image"
      ? (data.url as string | undefined)?.trim()
      : undefined
    const url =
      directUrl ??
      getActiveResultUrl(data) ??
      (data.generatedImageUrl as string | undefined) ??
      (data.url as string | undefined)
    return url ? { imageUrl: url } : undefined
  }

  // Video-generating nodes → videoUrl from generatedResults or generatedVideoUrl
  if (VIDEO_RESULT_TYPES.has(type)) {
    const url =
      getActiveResultUrl(data) ??
      (data.generatedVideoUrl as string | undefined)
    if (url) return { videoUrl: url }
    // social-media-format can also produce images (matches frontend fallback)
    if (type === "social-media-format") {
      const imageUrl = data.generatedImageUrl as string | undefined
      if (imageUrl) return { imageUrl }
    }
    return undefined
  }

  // Split media (UI: "Split into Chunks") → BOTH part lists plus the first
  // video and the first audio part, so getPrimaryOutput can route by the
  // tapped handle (a wire from the video handle must not get the audio part,
  // and vice versa) and the input resolver can read every part, or the one a
  // wire picks. The same shape a run's job output builds.
  if (type === "split-media") {
    const out = splitMediaOutput({ videoUrls: data.generatedVideoUrls, audioUrls: data.generatedAudioUrls })
    return out.videoUrl || out.audioUrl ? out : undefined
  }

  // Text to Dialogue: the ACTIVE result's url plus its transcript (the json
  // handle), stored per result like transcribe's; `generatedJson` is the bare
  // active-result field every json consumer reads. Above the generic audio
  // set, which would answer `{ audioUrl }` alone.
  if (type === "text-to-dialogue") {
    const audioUrl = getActiveResultUrl(data) ?? (data.generatedAudioUrl as string | undefined)
    if (!audioUrl) return undefined
    const results = (data.generatedResults as Array<{ transcript?: Transcript }> | undefined) ?? []
    const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
    const transcript = results[activeIndex]?.transcript ?? (data.generatedJson as Transcript | undefined)
    return transcript !== undefined ? { audioUrl, json: transcript } : { audioUrl }
  }

  // Dubbing is dual-mode (voice-changer pattern): prefer the video result so
  // "Run from here" hydrates downstream video consumers; expose the dubbed
  // audio sidecar for the audio handle.
  if (type === "dubbing") {
    const videoUrl = data.generatedVideoUrl as string | undefined
    if (videoUrl) {
      const out: NodeOutput = { videoUrl }
      const audioUrl = data.generatedAudioUrl as string | undefined
      if (audioUrl) out.audioUrl = audioUrl
      return out
    }
    const audioUrl =
      (data.generatedAudioUrl as string | undefined) ?? getActiveResultUrl(data)
    return audioUrl ? { audioUrl } : undefined
  }

  // A render (RENDER_NODE_TYPES; apply-edl), dual-handle: expose the rendered media (video OR audio per the
  // node's `output` setting) AND the remapped Transcript (data.generatedJson)
  // so a skipped / "Run from here" apply-edl hydrates BOTH handles from saved
  // node data without re-running. getPrimaryOutput then routes the media on the
  // default handle and the transcript on `json`. Mirrors the frontend
  // extractNodeOutput apply-edl branch and the live getPrimaryOutput branch.
  if (isRenderNodeType(type)) {
    // The SELECTED take, as the node's medium, with its stamps — the one reader
    // the editor uses too (`savedRenderOutput`). It used to take
    // `generatedVideoUrl` first, so a picked older take reached the canvas but
    // never a workflow run, and a pick saved before #1804 kept them apart.
    const out: NodeOutput = {}
    const saved = savedRenderOutput(data)
    if (saved) {
      if (saved.medium === "audio") out.audioUrl = saved.url
      else out.videoUrl = saved.url
      if (saved.thumbnailUrl) out.thumbnailUrl = saved.thumbnailUrl
      if (saved.quality) out.quality = saved.quality
      if (saved.clipKey) out.clipKey = saved.clipKey
      if (saved.planBasis) out.planBasis = saved.planBasis
      if (saved.renderBasis) out.renderBasis = saved.renderBasis
    }
    const json = data.generatedJson
    if (json !== undefined) out.json = json
    // Its remapped transcript, when it has its own pip and saved field (Speaker
    // View's `generatedTranscript`); Apply EDL's is `generatedJson` above.
    const remapped = renderTranscriptOutputOf(type)!
    if (remapped.handle !== RENDER_JSON_HANDLE && data[remapped.dataField] !== undefined) out.transcript = data[remapped.dataField]
    return out.videoUrl || out.audioUrl || out.json !== undefined || out.transcript !== undefined ? out : undefined
  }

  // Voice-changer is dual-mode: audio in → audio out; video in → video out (+
  // the revoiced audio). Prefer the video result so "Run from here" hydrates
  // downstream video consumers; expose audioUrl too for the audio handle.
  if (type === "voice-changer") {
    const videoUrl = data.generatedVideoUrl as string | undefined
    if (videoUrl) {
      const out: NodeOutput = { videoUrl }
      const audioUrl = data.generatedAudioUrl as string | undefined
      if (audioUrl) out.audioUrl = audioUrl
      return out
    }
    const audioUrl =
      (data.generatedAudioUrl as string | undefined) ?? getActiveResultUrl(data)
    return audioUrl ? { audioUrl } : undefined
  }

  // Voice-recast is dual-mode (same pattern as voice-changer): each detected
  // speaker is independently re-voiced. Prefer the video result so downstream
  // video consumers hydrate on "Run from here"; expose audioUrl for the audio
  // handle (the revoiced audio track).
  if (type === "voice-changer-pro") {
    const videoUrl = data.generatedVideoUrl as string | undefined
    if (videoUrl) {
      const out: NodeOutput = { videoUrl }
      const audioUrl = data.generatedAudioUrl as string | undefined
      if (audioUrl) out.audioUrl = audioUrl
      return out
    }
    const audioUrl =
      (data.generatedAudioUrl as string | undefined) ?? getActiveResultUrl(data)
    return audioUrl ? { audioUrl } : undefined
  }

  // Audio-generating nodes → audioUrl from generatedResults or generatedAudioUrl
  if (AUDIO_RESULT_TYPES.has(type)) {
    const url =
      getActiveResultUrl(data) ??
      (data.generatedAudioUrl as string | undefined)
    return url ? { audioUrl: url } : undefined
  }

  // Adjust-volume → could be audio or video; carry _lastInputType for getPrimaryOutput routing
  if (type === "adjust-volume") {
    const lastInputType = (data.lastInputType as string | undefined) ?? "audio"
    const url =
      getActiveResultUrl(data) ??
      (lastInputType === "video"
        ? (data.generatedVideoUrl as string | undefined)
        : (data.generatedAudioUrl as string | undefined))
    if (lastInputType === "video") {
      return url ? { videoUrl: url, _lastInputType: "video" } : undefined
    }
    return url ? { audioUrl: url, _lastInputType: "audio" } : undefined
  }

  // Pitch & Tempo → audio or video, by the input the editor last ran it on
  // (`lastInputType`, set by its single-node run, as for adjust-volume).
  if (type === "pitch-tempo") {
    const isVideo = data.lastInputType === "video"
    const url =
      getActiveResultUrl(data) ??
      (isVideo ? (data.generatedVideoUrl as string | undefined) : (data.generatedAudioUrl as string | undefined))
    if (!url) return undefined
    return isVideo ? { videoUrl: url, _lastInputType: "video" } : { audioUrl: url, _lastInputType: "audio" }
  }

  // Entity nodes → imageUrl mirrors the node's displayed thumbnail: the
  // user-selected default asset (starred in the Studio) wins, else the active
  // generated result, else the persisted source image — the shared
  // `entityImageUrl`, which the editor reads too and which is a wired
  // Character's portrait on both paths.
  if (ENTITY_RESULT_TYPES.has(type)) {
    const url = entityImageUrl(data)
    return url ? { imageUrl: url } : undefined
  }

  // Scene → what its production made, by pip; else imageUrl + videoUrl from
  // generatedResults/generatedVideoResults, with text fallback
  if (type === "scene") {
    const output: NodeOutput = sceneNodeOutput(data)
    const imageUrl =
      getActiveResultUrl(data) ??
      (data.generatedImageUrl as string | undefined)
    if (imageUrl) output.imageUrl = imageUrl
    // Extract video URL from scene video results
    const videoResults = (data.generatedVideoResults as GeneratedResult[] | undefined) ?? []
    const videoActiveIdx = (data.activeVideoResultIndex as number | undefined) ?? 0
    const videoUrl = videoResults[videoActiveIdx]?.url ?? (data.generatedVideoUrl as string | undefined)
    if (videoUrl) output.videoUrl = videoUrl
    if (output.imageUrl || output.videoUrl || output.sceneOutputs) return output
    // Fall back to buildScenePrompt (shared with frontend) — without character
    // definitions the character names will default to "a figure", but all other
    // scene fields (shot type, camera angle, locations, mood, etc.) are preserved.
    try {
      const sceneText = buildScenePrompt(data as unknown as SceneData, [])
      return sceneText ? { text: sceneText } : undefined
    } catch {
      // If data doesn't match SceneData shape, fall back to raw fields
      const summary = (data.summary as string | undefined)?.trim()
      const prompt = (data.prompt as string | undefined)?.trim()
      return (summary || prompt) ? { text: (summary ?? prompt)! } : undefined
    }
  }

  // Suno-separate → audioUrl + every stem / take URL the run saved
  if (type === "suno-separate") {
    const url =
      getActiveResultUrl(data) ??
      (data.generatedAudioUrl as string | undefined)
    const output: NodeOutput = {}
    if (url) output.audioUrl = url
    for (const key of SUNO_SEPARATE_RESULT_FIELDS) {
      const v = data[key]
      if (typeof v === "string" && v !== "") output[key] = v
    }
    // The ids Suno Convert to WAV takes a stem by, as the run saved them.
    if (typeof data.sunoTaskId === "string" && data.sunoTaskId !== "") output.sunoTaskId = data.sunoTaskId
    if (typeof data.sunoStemIds === "object" && data.sunoStemIds !== null) output.sunoStemIds = data.sunoStemIds as Record<string, string>
    return Object.keys(output).length > 0 ? output : undefined
  }

  // Audio-separation (Demucs) → audioUrl + all 7 stem URLs from node data
  if (type === "audio-separation") {
    const url =
      getActiveResultUrl(data) ??
      (data.generatedAudioUrl as string | undefined)
    const output: NodeOutput = {}
    if (url) output.audioUrl = url
    const stemKeys = ["vocalUrl", "instrumentalUrl", "drumsUrl", "bassUrl", "otherUrl", "guitarUrl", "pianoUrl"] as const
    for (const key of stemKeys) {
      const v = data[key] as string | undefined
      if (v) output[key] = v
    }
    return Object.keys(output).length > 0 ? output : undefined
  }

  // Voice-design → audioUrl, the run's preview id, and the voice the shown
  // result was saved as (what the voiceId handle hands on — getPrimaryOutput).
  if (type === "voice-design") {
    const url =
      getActiveResultUrl(data) ??
      (data.generatedAudioUrl as string | undefined)
    const voiceId = data.generatedVoiceId as string | undefined
    const savedVoiceId = savedDesignedVoiceId(data)
    const output: NodeOutput = {}
    if (url) output.audioUrl = url
    if (voiceId) output.generatedVoiceId = voiceId
    if (savedVoiceId) output.savedVoiceId = savedVoiceId
    return Object.keys(output).length > 0 ? output : undefined
  }

  // Generate-script → extract first scene imagePrompt as text (matches frontend)
  if (type === "generate-script") {
    const result = getFirstSceneImagePrompt(data)
    return result ? { text: result.text, script: result.script } : undefined
  }

  // Text-generating nodes
  if (type === "ai-writer" || type === "llm-chat" || type === "suno-lyrics" || type === "suno-style-boost") {
    const text = data.generatedText as string | undefined
    if (!text) return undefined
    return type === "llm-chat" ? { text, items: splitGeneratedItems(text) } : { text }
  }

  // Web-scrape: single `json` output (object/array from the actor).
  if (type === "web-scrape") {
    const json = data.generatedJson
    return json === undefined ? undefined : { json }
  }

  // Silence-detect: single `json` output (the { version, ranges, durationMs }
  // object, persisted on data.generatedJson). Mirrors web-scrape's json branch
  // so a skipped / "Run from here" node hydrates the json handle from saved
  // node data without re-running the ffmpeg pass.
  if (type === "silence-detect") {
    const json = data.generatedJson
    return json === undefined ? undefined : { json }
  }

  // Audio-sync: the same single `json` output, persisted on data.generatedJson,
  // so a skipped / "Run from here" node hydrates its offsets without re-running.
  if (type === "audio-sync") {
    const json = data.generatedJson
    return json === undefined ? undefined : { json }
  }

  // Site Capture: its last good capture (data.generatedJson) — the capture on `json`, its first
  // still on `image`, every still as its list. The same reader the live run uses.
  if (type === "site-capture") {
    const out = siteCaptureNodeOutputs(data.generatedJson)
    return out.json === undefined ? undefined : out
  }

  // Meta Ads scraper: `json` (the normalized ad array persisted on
  // data.generatedJson) plus the featured ad's text / image / video, derived
  // from `data.featuredIndex` so picking another thumb re-hydrates the typed
  // handles without a re-scrape. Mirrors web-scrape's json branch for the
  // skipped / "Run from here" path.
  if (type === "meta-ads-scrape") {
    const json = data.generatedJson
    if (json === undefined) return undefined
    return { json, ...featuredMetaAdOutputs(json, data.featuredIndex) }
  }

  if (type === "instagram-scrape") {
    const json = data.generatedJson
    if (json === undefined) return undefined
    return { json, ...featuredInstagramOutputs(json, data.featuredIndex) }
  }

  // Telegram Channel Feed → the posts its last run saved (data.generatedJson),
  // their digest and one item per post — what a skipped / "Run from here" node
  // passes on without fetching again. A node saved before the json pip existed
  // carries only the digest text.
  if (type === "telegram-channel-feed") {
    const posts = telegramPostsFrom(data.generatedJson)
    if (posts.length > 0) {
      return { json: posts, text: telegramFeedDigest(posts), listResults: posts.map((p) => JSON.stringify(p)) }
    }
    const text = data.generatedText
    return typeof text === "string" && text.trim() ? { text } : undefined
  }

  // Read Collection → the records its last run saved (data.generatedJson),
  // their digest (data.generatedText, in the format the node was set to) and
  // one item per record — what a skipped / "Run from here" node passes on
  // without reading again. Save to Collection → the record its last run saved.
  if (type === "collection-read") {
    const records = Array.isArray(data.generatedJson) ? (data.generatedJson as unknown[]) : []
    if (records.length > 0) {
      // The saved digest, else the records' in the node's own format — the job row's rule.
      const text = collectionReadOutputText({ json: records, generatedText: data.generatedText, textFormat: data.textFormat })
      return { json: records, text, listResults: records.map((r) => JSON.stringify(r)) }
    }
    const text = data.generatedText
    return typeof text === "string" && text.trim() ? { text } : undefined
  }
  // Read Inspiration / Read Competitor → the posts their last run read
  // (data.generatedJson), their digest and one item per post — what a skipped
  // / "Run from here" node passes on without reading again.
  if (isSocialPostReaderNodeType(type)) {
    const posts = socialPostsFrom(data.generatedJson)
    if (posts.length === 0) return undefined
    return { json: posts, text: socialPostsDigest(posts), listResults: posts.map((p) => JSON.stringify(p)) }
  }
  if (type === "collection-write") {
    const record = data.generatedJson
    if (record && typeof record === "object" && !Array.isArray(record)) {
      const text = typeof data.generatedText === "string" ? data.generatedText : collectionRecordHeadline(record as never)
      return { json: record, text }
    }
    return undefined
  }

  // Social Search → the posts the editor saved as the node's choice
  // (data.generatedJson: a person's picks, else the first few), their digest,
  // and one item per post. This is what a skipped node, and a node keeping its
  // picks (isSocialSearchPickFrozen), passes on without searching again.
  if (type === "social-search") {
    const posts = socialPostsFrom(data.generatedJson)
    if (posts.length === 0) return undefined
    return { json: posts, text: socialPostsDigest(posts), listResults: posts.map((p) => JSON.stringify(p)) }
  }

  // Video-analysis / video-audit: single `json` output (the scene-segmented
  // analysis object — for the audit, the CORRECTED one — persisted on
  // data.generatedJson). Mirrors web-scrape's json branch so a skipped / "Run
  // from here" node hydrates the json handle from saved node data without
  // re-running. Both emitters share ONE branch (ANALYSIS_PRODUCER_TYPES) —
  // same field, same shape, so the saved-data path can't diverge from the live
  // one. The audit's `lastAuditReport` is deliberately NOT read here: the
  // disclosure strip is node-local UI, never a graph output.
  if (ANALYSIS_PRODUCER_TYPES.has(type)) {
    const json = data.generatedJson
    return json === undefined ? undefined : { json }
  }

  // Edit Plan: the EDL plan is persisted (already unwrapped) on
  // data.generatedJson — the `Edl` for tighten, the bare `Edl[]` for clips, the
  // `{version, chapters}` for chapters — with a person's review of it beside
  // it (`editedEdl`). Expose the resolved plan on the `json` output so a
  // skipped / "Run from here" node hydrates the `edl` handle without
  // re-running; for a clip set, ALSO expose listResults so the fan-out has its
  // per-item list off saved state. Mirrors the analysis json branch + the live
  // buildNodeOutputFromJobData path (a plan this run made carries no review).
  // Camera Switch: data.generatedJson is the { edl, transcript } pair.
  // Speaker Frames: data.generatedJson is the track file's descriptor.
  if (type === "speaker-frames") {
    const json = data.generatedJson
    return json === undefined || json === null ? undefined : { json }
  }
  if (type === "camera-switch") {
    const json = data.generatedJson
    return json === undefined ? undefined : { json }
  }

  // The person's review wins (`editedEdl`, TA13): `editPlanSavedOutput` is the
  // one read of a saved plan on both engines. With no edit it is the plan as
  // planned. A clip set keeps the PLAN's rows, with "" at every dropped clip
  // (TA16), so a fan-out skips them and the scalar read (`getPrimaryOutput`,
  // the first item of `json`) is the first kept clip.
  // When the review applies, `json` is no longer the plan as planned, so the
  // state also carries the plan (`plannedJson`): a run continued from this
  // execution judges a newer review against it (run-continuation.ts). The
  // resolver hands the plan object back unchanged when no review applies; were
  // it ever to copy it, `plannedJson` would only be set needlessly, never wrong.
  if (type === "edit-plan") {
    const saved = editPlanSavedOutput(data)
    if (!saved) return undefined
    const out: NodeOutput = { json: saved.json }
    if (saved.listResults) out.listResults = saved.listResults
    if (saved.json !== data.generatedJson) out.plannedJson = data.generatedJson
    return out
  }

  // Describe-to-picker: single `json` output (the emitted catalog picker JSON,
  // persisted on data.generatedPickerJson). Mirrors web-scrape's json branch so
  // a skipped / "Run from here" describe-to-picker hydrates the picker-json
  // handle from saved node data without re-running.
  if (type === "describe-to-picker") {
    const json = data.generatedPickerJson
    return json === undefined ? undefined : { json }
  }

  // Extract Field: stores its output in `extractedText`. Also populate `text` so
  // downstream text consumers (split-text, generate-image, llm prompts, etc.)
  // receive the extracted value via the standard text-routing path without
  // needing a new branch in input-resolver.
  //
  // Extract Field and JSON Process also hand on the list their run produced
  // (`__listResults`, Extract Field's row-aligned twin `__alignedListResults`),
  // as their live output does — never a `generatedResults` history
  // (`ownsItsList`, @nodaro/shared).
  if (type === "extract-field") {
    const extractedText = data.extractedText as string | undefined
    if (extractedText === undefined) return undefined
    const json = data.generatedJson as unknown
    const out: NodeOutput = json !== undefined
      ? { extractedText, text: extractedText, json }
      : { extractedText, text: extractedText }
    const listResults = savedStringList(data.__listResults)
    if (listResults) out.listResults = listResults
    const alignedListResults = savedStringList(data.__alignedListResults)
    if (alignedListResults) out.alignedListResults = alignedListResults
    return out
  }

  if (type === "json-process") {
    const processedResult = data.processedResult
    if (processedResult === undefined) return undefined
    const out: NodeOutput = { processedResult, text: processedResultToText(processedResult) ?? "", json: processedResult }
    const listResults = savedStringList(data.__listResults)
    if (listResults) out.listResults = listResults
    return out
  }

  if (type === "combine-text") {
    const text = data.combinedText as string | undefined
    return text ? { text } : undefined
  }

  if (type === "preview") {
    // Check previewItems for saved output (matches frontend: first visible item's value)
    const items = (data.previewItems as Array<{ type: string; value: string; visible: boolean }> | undefined) ?? []
    const first = items.find((item) => item.visible !== false)
    if (first?.value) {
      // Route by media type so downstream nodes receive correctly-typed output
      if (first.type === "image") return { imageUrl: first.value }
      if (first.type === "video") return { videoUrl: first.value }
      if (first.type === "audio") return { audioUrl: first.value }
      return { text: first.value }
    }
    return undefined
  }

  if (type === "split-text") {
    const results = savedStringList(data.splitResults) ?? []
    return results.length > 0 ? { text: results[0], splitResults: results } : undefined
  }

  if (type === "selector") {
    const pickedResults = savedStringList(data.pickedResults) ?? []
    const restResults = savedStringList(data.restResults) ?? []
    if (pickedResults.length === 0 && restResults.length === 0) return undefined
    return {
      text: pickedResults[0] ?? "",
      pickedResults,
      restResults,
    }
  }

  if (type === "filter-list" || type === "deduplicate" || type === "merge-lists" || type === "sort-list") {
    const listResults = savedStringList(data.listResults)
    if (!listResults || listResults.length === 0) return undefined
    return { text: listResults[0], listResults }
  }

  // Transcribe: `text` (the transcript) + `json` (the normalized `Transcript`).
  // The transcript is stored per-result on `generatedResults[i].transcript` (so
  // switching the active result carries its own json, exactly like `text`);
  // `generatedJson` is the bare active-result field (the name every json
  // producer uses). Mirrors web-scrape's saved-json branch and the frontend
  // extractNodeOutput transcribe branch.
  if (type === "transcribe") {
    const text =
      getActiveResultText(data) ??
      (data.generatedText as string | undefined)
    const results = (data.generatedResults as Array<{ transcript?: Transcript }> | undefined) ?? []
    const activeIndex = (data.activeResultIndex as number | undefined) ?? 0
    const transcript = results[activeIndex]?.transcript ?? (data.generatedJson as Transcript | undefined)
    const out: NodeOutput = {}
    if (text) out.text = text
    if (transcript !== undefined) out.json = transcript
    return out.text !== undefined || out.json !== undefined ? out : undefined
  }

  if (type === "image-to-text") {
    const text =
      getActiveResultText(data) ??
      (data.generatedText as string | undefined)
    return text ? { text } : undefined
  }

  if (type === "forced-alignment") {
    const alignment = data.alignmentResults as unknown
    return alignment ? { alignment } : undefined
  }

  if (type === "qa-check") {
    if (data.approved == null) return undefined
    const approved = data.approved as boolean
    const reason = (data.reason as string | undefined) ?? (approved ? "approved" : "rejected")
    return { approved, reason }
  }

  if (type === "image-critic") {
    if (data.approved == null) return undefined
    return {
      approved: data.approved as boolean,
      score: data.score as number | undefined,
      feedback: data.feedback as string | undefined,
      details: data.details as NodeOutput["details"],
    }
  }

  // 3D Render Pro settles ONE operation with TWO halves — the exported MP4 and
  // the scene revision it was rendered from — and BOTH must survive a resume.
  // It is a COMPOSER_PLAN_MAP member, so without this branch the mapping below
  // answers with the plan only: a downstream consumer wired from the `video`
  // handle of a node that ran EARLIER (skip resume, "Run from here", or a
  // `references` edge resolved by payload-builder's scene3DGraphReferences)
  // would resolve to no URL and be silently dropped. Must therefore precede
  // the COMPOSER_PLAN_MAP branch. `getPrimaryOutput` routes the two halves by
  // sourceHandle; this mirrors the frontend execution-graph.ts branch of the
  // same name.
  //
  // Deliberately NOT a VIDEO_RESULT_TYPES entry: that branch returns
  // `{ videoUrl }` and stops, which would strand the `composition` handle —
  // the same one-handle-only failure in the other direction.
  if (type === "pro-3d-render") {
    const out: NodeOutput = {}
    // Active result first, exactly like every other video producer: picking a
    // result in the node writes BOTH activeResultIndex and generatedVideoUrl,
    // so the two agree, and the active one is what the canvas shows.
    const videoUrl =
      getActiveResultUrl(data) ??
      (data.generatedVideoUrl as string | undefined)
    // The node's ACTIVE revision — the same field its `composition` output
    // paints from, so the scene a resume hands downstream is the exact one on
    // screen, not an archived history entry.
    const plan = data.scenePlan as Record<string, unknown> | undefined
    // The ACTIVE result's stills — the same result the video came from, so the
    // two halves of one run stay together across a resume.
    const results = (data.generatedResults as Array<Record<string, unknown>> | undefined) ?? []
    const stills = pro3DRenderShotStills(results[(data.activeResultIndex as number | undefined) ?? 0])
    if (videoUrl) out.videoUrl = videoUrl
    if (plan) out.plan = plan
    if (stills.length > 0) out.shotStills = stills
    return out.videoUrl || out.plan ? out : undefined
  }

  // Plan nodes — use COMPOSER_PLAN_MAP to find the correct data field
  const composerMapping = COMPOSER_PLAN_MAP[type]
  if (composerMapping) {
    let plan = data[composerMapping.planField] as Record<string, unknown> | undefined
    // video-composer: frontend stores in data.plan, legacy in data.sceneGraph
    if (!plan && type === "video-composer") {
      plan = (data.plan as Record<string, unknown> | undefined) ??
        (data.sceneGraph as Record<string, unknown> | undefined)
    }
    return plan ? { plan } : undefined
  }

  // Sub-workflow / component — support handle-based routing (matches frontend)
  if (type === "sub-workflow" || type === "component") {
    const outputResults = data.outputResults as Record<string, string> | undefined
    if (!outputResults) return undefined
    // Return all port values so getPrimaryOutput can route by handle
    const output: NodeOutput = {}
    const firstValue = Object.values(outputResults)[0]
    if (firstValue) output.text = firstValue
    // Store full outputResults for handle-based routing in getPrimaryOutput
    output._outputResults = outputResults
    // Store visibleOutputPortId for fallback routing (matches frontend routeSnapshot)
    const routeSnapshot = data.routeSnapshot as Record<string, unknown> | undefined
    const visiblePortId = routeSnapshot?.visibleOutputPortId as string | undefined
    if (visiblePortId) output._visibleOutputPortId = visiblePortId
    return output
  }

  // Sub-workflow-input — return all injected port values for handle-based routing (matches frontend)
  if (type === "sub-workflow-input") {
    const injected = data.__injectedPortValues as Record<string, string> | undefined
    if (!injected) return undefined
    const output: NodeOutput = {}
    const firstValue = Object.values(injected)[0]
    if (firstValue) output.text = firstValue
    // Store full injected values so getPrimaryOutput can route by sourceHandle
    output._injectedPortValues = injected
    return output
  }

  return undefined
}

/**
 * A finished UGC Script or UGC Clip job → the node's output, through the shared
 * UGC wires (the editor writes the same). UGC Script: its outputs by pip, the
 * plan on `json`, and its `result` (`ugcResult`). UGC Clip: the clip as a video
 * (`videoUrl`, its real length and its warnings — a fan-out reads both into
 * each row's notes) and its `video-out` pip. No plan / no video → no output.
 */
function ugcJobOutput(outputData: Record<string, unknown>, nodeType: "ugc-script" | "ugc-clip"): NodeOutput {
  if (nodeType === "ugc-script") {
    const ugcResult = ugcScriptResult(outputData)
    if (!ugcResult) return {}
    return { ugcOutputs: ugcScriptOutputs(outputData), json: ugcResult.plan, ugcResult }
  }
  const clip = ugcClipOutputs(outputData)
  if (!clip.videoUrl) return {}
  return {
    videoUrl: clip.videoUrl,
    ...(clip.durationSec !== null ? { durationSec: clip.durationSec } : {}),
    clipWarnings: clip.clipWarnings,
    ugcOutputs: clip.outputs,
  }
}

/**
 * Build a NodeOutput from a completed job's output_data from the jobs table.
 *
 * Note on `video-audit`: its job writes `{ json, report }`. `json` (the
 * CORRECTED analysis) is a DIRECT_OUTPUT_KEY and lands on the node output
 * exactly like video-analysis's — that is the whole graph contract, so an
 * audited analysis is indistinguishable from a raw one downstream. `report`
 * (the fix-and-disclose strip) is deliberately NOT promoted: it is node-local
 * UI the frontend reads straight off `job.output_data`, never a graph output,
 * and an unknown key is simply ignored by the copy loop below.
 */
export function buildNodeOutputFromJobData(
  outputData: Record<string, unknown>,
  nodeType: string,
  /** The job the row is, when the caller has it (a use-case node's list rows name it). */
  jobId?: string,
): NodeOutput {
  // The UGC jobs read through the shared UGC wires only, ahead of the generic
  // copy below: their rows are not read for any other key (a script's plan is
  // not a composer plan). A row missing the one thing the node hands on is no
  // output, so the poll fails the node rather than hand nothing on.
  if (nodeType === "ugc-script" || nodeType === "ugc-clip") return ugcJobOutput(outputData, nodeType)
  // The two plugin jobs of a UGC video cut from one recorded speech — child steps of UGC Clips (the split) and
  // UGC Finish (the finish): their whole row, read by the shared UGC lane wires only.
  if (nodeType === "ugc-segments" || nodeType === "ugc-finish") return { json: outputData }
  // A use-case wrapper's row (Tighten Episode): read by its own mapping only,
  // each row of a list result naming the job it was rebuilt from.
  if (isUseCaseNodeType(nodeType)) return usecaseJobOutput(outputData, jobId)
  // Site Capture: the job's output IS the capture (its route's public shape) — on `json`, with its
  // first still on `image` and every still, in page order, as its list. A capture with no still hands
  // on its json only.
  if (nodeType === "site-capture") return siteCaptureNodeOutputs(outputData)
  // A JSON worker unit (look outputs only): each output's value under its id, read by its manifest alone.
  const unit = unitDescriptorOf(nodeType)
  if (unit && isUnitJsonWorker(unit)) return unitJobOutput(unit, outputData)

  const output: NodeOutput = {}

  // Copy direct 1:1 fields
  for (const key of DIRECT_OUTPUT_KEYS) {
    if (outputData[key] != null) {
      ;(output as Record<string, unknown>)[key] = outputData[key]
    }
  }

  if ((nodeType === "generate-video-pro" || nodeType === "edit-video-pro") && Array.isArray(outputData.unassembledClips)) {
    const clips = deliveredVideoClips(outputData)
    if (clips.length) {
      output.unassembledClips = clips
      if (jobId) output.clipJobId = jobId
    }
  }

  // Edit Plan: the plugin/relay writes the EDL plan at the TOP LEVEL of
  // output_data (an `Edl` for tighten, an `EdlClipSet` for clips, a
  // `{version, chapters}` for chapters) + `viaNodaroCloud` — NOT under a `json`
  // key, so the DIRECT_OUTPUT_KEYS loop above never picks it up. Unwrap it into
  // `output.json` (what getPrimaryOutput stringifies on the `edl` handle) and,
  // for the clips array, into `output.listResults` (the live fan-out reads
  // `state.output.listResults`). ONE unwrap rule shared with every save-side site
  // (`unwrapEditPlanOutput` in @nodaro/shared) so DAG and single-node runs agree.
  // Camera Switch: the plugin writes { json: <Edl>, transcript: <Transcript> };
  // the node's output is the pair on `json` (one slot, two handles).
  if (nodeType === "camera-switch") {
    const edl = outputData.json
    const transcript = outputData.transcript
    if (edl !== undefined) output.json = { edl, ...(transcript !== undefined ? { transcript } : {}) }
  }

  // Split into Chunks: its parts, one list per pip. `videoUrls` is no DIRECT
  // key (too generic), so without this a split of a video handed nothing on
  // and the poll failed the node ("completed but produced no output"). The
  // first part of each list is the node's single output; a wire reads the
  // part it picks (or every part, on Each) in the input resolver.
  if (nodeType === "split-media") Object.assign(output, splitMediaOutput(outputData))

  // Text to Dialogue: the worker writes the timings as `transcript` (the public
  // job-output key); the node's json handle reads output.json.
  if (nodeType === "text-to-dialogue" && outputData.transcript !== undefined) output.json = outputData.transcript

  // A render (RENDER_NODE_TYPES; Apply EDL): its identity — its quality ("proxy" is a Preview) and
  // the plan clip it cut — read only off a render's output (another node's
  // `quality` is something else entirely).
  if (isRenderNodeType(nodeType)) Object.assign(output, renderResultStamp(outputData))
  // …and the length of the cut, which the step after it is charged by
  // (`runForwardedVideoLengthSec`). A job from before it was recorded has none.
  // A video generation node's job records the same key when its run followed
  // its own length (an automatic length, a Seedance Edit / Extend): the length
  // its video really is (finalize, lib/generated-video-recorded-length.ts); and
  // a Trim's, the length of the file it cut (workers/handlers/ffmpeg.ts).
  if ((isRenderNodeType(nodeType) || RECORDED_OUTPUT_LENGTH_NODE_TYPES.has(nodeType)) && typeof outputData.durationSec === "number") output.durationSec = outputData.durationSec
  // …and its remapped transcript, when it comes out on its own pip (Speaker
  // View's `transcript`, decided 2026-10-08). A job from an older plugin
  // carries none: the pip then hands nothing.
  if (isRenderNodeType(nodeType)) {
    const remapped = renderTranscriptOutputOf(nodeType)!
    if (remapped.handle !== RENDER_JSON_HANDLE && outputData[remapped.handle] != null) output.transcript = outputData[remapped.handle]
  }

  if (nodeType === "edit-plan") {
    const plan = unwrapEditPlanOutput(outputData)
    if (plan !== undefined) {
      output.json = plan
      if (Array.isArray(plan)) output.listResults = plan.map((c) => JSON.stringify(c))
    }
  }

  // A social post (telegram-post, instagram-post, …, publish-social): the
  // publish worker writes { platformPostId, platformPostUrl, scheduledPostId }
  // — none a DIRECT key above, so the live DAG read an EMPTY output, threw
  // "completed but produced no output" and failed the run AFTER the post had
  // gone out (Telegram message 4 in a test channel, 2026-10-07). The post's
  // address is its output: the URL when the platform gives one, else the
  // platform's own id; both ride on `json` for a consumer that wants them.
  if (SOCIAL_POST_NODE_TYPES.has(nodeType)) {
    const postId = typeof outputData.platformPostId === "string" && outputData.platformPostId ? outputData.platformPostId : undefined
    const postUrl = typeof outputData.platformPostUrl === "string" && outputData.platformPostUrl ? outputData.platformPostUrl : undefined
    if (postUrl !== undefined || postId !== undefined) {
      output.text = postUrl ?? postId
      output.json = { platformPostId: postId ?? null, platformPostUrl: postUrl ?? null }
    }
  }

  // Video Overlay: the worker's warnings, output canvas, length and the DAG
  // run's freshness key ride on the node output, so a backend run (Execute All, Run from here, schedule,
  // webhook, app) paints the same "Last run" line the single-node Run does.
  // Type-gated: `width` / `height` / `warnings` are too generic to promote
  // into DIRECT_OUTPUT_KEYS for every node.
  // Social Search: the plugin returns EVERY post found, with the node's
  // picking settings echoed back (`pickedIds`, `pickTop` — sent by the
  // payload builder). The node passes on only the chosen ones: a person's
  // picks still among the results, else the first `pickTop`. Applied HERE so
  // every path that rebuilds the output from the job row (live, adopted after
  // a cancel race, a resumed fan-out) agrees. `listResults` carries one post
  // per item for an "each" wire.
  // Telegram Channel Feed: the route writes the posts on `json` and one item
  // per post on `listResults`; both ride onto the node output as written (the
  // digest comes through generatedText below).
  if (nodeType === "telegram-channel-feed") {
    const posts = telegramPostsFrom(outputData.json)
    if (posts.length > 0) {
      output.json = posts
      output.listResults = posts.map((p) => JSON.stringify(p))
    }
  }

  // Collections: Read Collection's route writes the records on `json` (one per
  // `listResults` item) and the digest format; its text is derived from them
  // (an older row keeps the text it stored — `collectionReadOutputText`).
  // Save to Collection's writes the one record on `json` and its headline on
  // text / generatedText (through the generic branch below).
  if (nodeType === "collection-read" && Array.isArray(outputData.json)) {
    output.json = outputData.json
    output.listResults = (outputData.json as unknown[]).map((r) => JSON.stringify(r))
    const text = collectionReadOutputText(outputData)
    if (text !== undefined) output.text = text
  }
  // Read Inspiration / Read Competitor: the routes write the posts on `json`
  // (one `listResults` item each, derived here as for Read Collection) and the
  // digest on text / generatedText.
  if (isSocialPostReaderNodeType(nodeType) && Array.isArray(outputData.json)) {
    output.json = outputData.json
    output.listResults = (outputData.json as unknown[]).map((p) => JSON.stringify(p))
  }
  if (nodeType === "collection-write" && outputData.json && typeof outputData.json === "object" && !Array.isArray(outputData.json)) {
    output.json = outputData.json
  }

  if (nodeType === "social-search") {
    const pickedIds = Array.isArray(outputData.pickedIds)
      ? (outputData.pickedIds as unknown[]).filter((id): id is string => typeof id === "string")
      : undefined
    const all = socialPostsFrom(outputData.json)
    const picked = pickSocialPosts(all, pickedIds, outputData.pickTop)
    output.json = picked
    output.text = socialPostsDigest(picked)
    output.listResults = picked.map((p) => JSON.stringify(p))
    output.searchResults = all
  }

  if (nodeType === "video-overlay") {
    if (Array.isArray(outputData.warnings)) output.warnings = outputData.warnings as NodeOutput["warnings"]
    if (typeof outputData.width === "number" && typeof outputData.height === "number") {
      output.width = outputData.width
      output.height = outputData.height
    }
    if (typeof outputData.durationSec === "number") output.durationSec = outputData.durationSec
    // The freshness key a DAG run stamped — the node compares it with its
    // current settings' key, so this run's result reads fresh, not "Result (old)".
    if (typeof outputData.resultCompositionKey === "string") output.resultCompositionKey = outputData.resultCompositionKey
  }

  // Normalize generatedText -> text (image-to-text, ai-writer store output as generatedText)
  if (!output.text && outputData.generatedText) {
    output.text = outputData.generatedText as string
  }

  // Generate Text (llm-chat) `items`: the route stores only `generatedText` in
  // job.output_data (no items), so the LIVE orchestration path — node-executor's
  // pollJobToCompletion → buildNodeOutputFromJobData → state.output — would have
  // NO items and the `items`-handle fan-out (resolveLlmChatItems / getListInputForNode)
  // would find neither state.output.items nor data.generatedText and produce zero
  // fan-out. Derive items here, mirroring extractSavedNodeOutput's llm-chat branch
  // (output-extractor.ts:876) so DAG and single-node runs split identically.
  // Gated on nodeType === "llm-chat" ONLY — no other text node fans out on items.
  if (nodeType === "llm-chat" && output.text) {
    output.items = splitGeneratedItems(output.text)
  }

  // Reduce (fan-in): the route stores its aggregated string under `output`
  // in jobs.output_data (Task 13's response shape: `{ jobId, output, meta }`),
  // and getPrimaryOutput("reduce") reads NodeOutput.result. Map the two.
  // Narrowly scoped to nodeType === "reduce" because `output` is too generic
  // a key name to safely promote into DIRECT_OUTPUT_KEYS.
  if (nodeType === "reduce" && !output.result && typeof outputData.output === "string") {
    output.result = outputData.output
  }
  // The strategy's `meta` rides along so an orchestrated run paints the same
  // reasoning / winner highlight the single-node Run gets from the response.
  if (nodeType === "reduce" && outputData.meta && typeof outputData.meta === "object" && !Array.isArray(outputData.meta)) {
    output.reduceMeta = outputData.meta as Record<string, unknown>
  }

  // Normalize suno-lyrics: worker stores { lyrics: [{text, title}, ...] }
  if (!output.text && outputData.lyrics) {
    const lyrics = outputData.lyrics
    if (Array.isArray(lyrics)) {
      const first = lyrics[0] as { text?: string } | undefined
      if (first?.text) output.text = first.text
    } else if (typeof lyrics === "string") {
      output.text = lyrics
    }
  }

  // Normalize generate-script: extract first scene imagePrompt as text (matches frontend)
  if (!output.text && output.script) {
    const scriptData = output.script as ScriptData
    if (scriptData.scenes?.[0]?.imagePrompt) {
      output.text = scriptData.scenes[0].imagePrompt
    }
  }

  // Plan nodes store their plan under various keys
  for (const key of PLAN_OUTPUT_KEYS) {
    if (outputData[key]) {
      output.plan = outputData[key] as Record<string, unknown>
      break
    }
  }

  // Transcribe (and other word-timestamp emitters): expose words[] as
  // typed captions so downstream add-captions nodes can pick them up via
  // the orchestrator wiring rule.
  if (Array.isArray(outputData.words) && outputData.words.length > 0) {
    output.captions = outputData.words as NodeOutput["captions"]
  }

  // Normalize save-to-storage: worker stores { url, filename, type } where
  // `type` is "image" | "video" | "audio" and `url` is the R2 URL. Route those
  // to the matching media URL field so downstream nodes see a typed URL rather
  // than an opaque "url" value (which none of them read).
  if (!output.imageUrl && !output.videoUrl && !output.audioUrl) {
    const storageUrl = outputData.url as string | undefined
    const storageType = outputData.type as string | undefined
    if (storageUrl) {
      if (storageType === "video") output.videoUrl = storageUrl
      else if (storageType === "audio") output.audioUrl = storageUrl
      else if (storageType === "image") output.imageUrl = storageUrl
    }
  }

  // A node unit whose media take carries side outputs (decided 2026-11-11): the
  // take is read above as for any media node; beside it each list output's files
  // (`unitLists`) and each JSON output's string (`unitOutputs`), under the
  // output's id in the row. Never `json`, which is a JSON-only unit's first output.
  if (unit && unitHasSideOutputs(unit)) {
    const side = unitJobOutput(unit, outputData)
    if (side.unitLists) output.unitLists = side.unitLists
    if (side.unitOutputs) output.unitOutputs = side.unitOutputs
    // How many items a list output's run could not store (its `<id>NotSaved`), so every lane can say so.
    if (side.unitListsNotSaved) output.unitListsNotSaved = side.unitListsNotSaved
  }

  return output
}
