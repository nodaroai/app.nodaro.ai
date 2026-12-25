import { curatedNodeDefaults } from "@/lib/curated-node-defaults"
import { forgetNewNodesAwaitingAvailability, newNodeModelsOf, noteNewNodesFromDefaults, onNewNodesAvailabilityLanded, withOfferedNewNodeModels } from "@/components/editor/config-panels/new-node-models"
import { adoptedAsStored, type WorkflowWrite } from "./workflow-store-adopted"
import { subscribeSurfaceAvailability } from "@/lib/surface-availability"
import { create } from "zustand"
import {
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  type NodeChange,
  type EdgeChange,
  type Connection,
} from "@xyflow/react"
import type { WorkflowNode, WorkflowEdge, SceneNodeData, SceneNodeType, CharacterDefinition, LoopColumn, PreviewItem, TeleportSendData, TeleportReceiveData } from "@/types/nodes"
import type { PresentationDisplay, InputMode } from "@/types/nodes"
import { NODE_DEFINITIONS, NODE_DEF_MAP, TELEPORTER_CHANNEL_COLORS, LOOP_COL_ADD_HANDLE, loopColInputHandle, loopColBaseHandle } from "@/types/nodes"
import { HANDLE_OUTPUT_TYPES } from "@/lib/handle-output-types"
import type { WorkflowSnapshot } from "./use-undo-redo-store"
import { setSkipUndoCapture } from "./undo-flags"
import { followNodeIdMoves, type NodeIdMove } from "@/lib/presentation-node-id"
import {
  LEGACY_SOURCE_HANDLE_ALIASES,
  LEGACY_TARGET_HANDLE_ALIASES,
  classifyLegacyTargetHandle,
  renderedSourceHandle,
  withListedReferenceTaskTypes,
  withRunOverrides,
} from "@nodaro/shared/nodes"
import { filterCloneNodes, EXECUTION_DATA_KEYS, TRANSIENT_RUNTIME_KEYS, isCollectInEdge, TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE, isExecutionDataKey, nodeDataWithoutWalletRefusals } from "@nodaro/shared/workflow"
import { migrateToItems, validateNoNestedGroups, cleanOrphanedItems } from "@nodaro/shared/apps"
import { overlayVariantIdFromHandle } from "@nodaro/shared/media"
import { isTelegramAccountTriggerNamedHandle, telegramAccountTriggerOutputs } from "@nodaro/shared/social"
import { outputPipSourceType } from "@nodaro/shared/entities"
import { savedDesignedVoiceId, splitMediaPickedPart } from "@nodaro/render-rules"
import type { PresentationItem } from "@nodaro/shared/types"
import type { PipelineStatus } from "@nodaro/shared/pipeline"
import type { VariableDisplayMode } from "@/components/editor/config-panels/types"
import type { NodeDoubleClickAction } from "@/lib/node-double-click-action"
import { buildPreviewItemKey, getPreviewItemKey } from "@/lib/preview-items"
import { previewTypeOfNodeType, previewTypeOfPip } from "@/lib/preview-node-types"
import { videoOverlayConnectPatch } from "@/lib/video-overlay-connect"
import { videoOverlayEdgeMedium } from "@/lib/video-overlay-wire-kind"
import { videoOverlaySlotOfHandle } from "@nodaro/shared/video"
import { initialEdgeData } from "@/lib/initial-edge-data"
import { ensureNodePositions } from "@/lib/node-position"
import { usecaseNodeInvariantsGraph } from "@/lib/use-case-cameras-invariant"
import { usecaseMulticamOffered } from "@/lib/use-case-multicam-viewer"
import { findNonOverlappingPosition, nodeRect, DEFAULT_PLACEMENT_SIZE } from "@/lib/find-free-position"
import { autoExecuteNode } from "@/components/editor/workflow-editor/auto-execute"
import { refreshEntityNodes } from "@/lib/entity-node-data"
import { createWorkflowNode, isNodeOf, nodeOf, patchNodeData, withNodeData, withNodeFields, type WorkflowNodeFields, type WorkflowNodeUpdate } from "@/lib/workflow-node"
import { discardUnsavedAccountTriggerIntents } from "@/lib/account-trigger-intent"
import { orderNodesParentFirst, localToWorld } from "@/components/editor/workflow-editor/group-coords"
import { MAIN_TEXT_HANDLE, TEXT_PRODUCING_SOURCE_TYPES } from "@/lib/main-text-handle"
import { resolveNodeDefaults, rememberSelection, pickRelevantFields, isNodeDefaultType, readMemory, type AdminDefault } from "@/lib/node-defaults"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { preferredAnalysisMode } from "@/lib/analysis-mode"
import { getCachedUserId } from "@/hooks/use-auth"
import type { LoadedWorkflowAccess } from "@/lib/workflow-content"
import { withLiveRunsInFlight } from "@/lib/run-in-flight-mark"
import { getStickyLookPreviewStyle, getStickyParameterDisplayMode } from "@/lib/parameter-node-prefs"
import { getInlinePromptMode, setInlinePromptMode as persistInlinePromptMode } from "@/lib/inline-prompt-pref"
import type { GenerateTextTemplate } from "@/lib/generate-text-templates"
import { migrateGenerateImageHandles } from "@/lib/generate-image-handle-migration"
import { migrateGenerateVideoNodes } from "@/lib/generate-video-handle-migration"
import { migrateListLoopNodes } from "@/lib/list-loop-migration"
import { migrateRetiredVeoExtendTiers, migrateRetiredVideoProviders } from "@/lib/retired-video-provider-migration"
import { rememberRetiredChoices } from "@/lib/retired-choices"
import { migrateGenerateVideoAudioInput } from "@/lib/generate-video-audio-migration"
import { migratePersonNodes } from "@/lib/person-value-migration"
import { migrateDescribeToPickerNodes } from "@/lib/describe-to-picker-migration"
import { migrateRetiredImageNodes } from "@/lib/retired-image-node-migration"
import { migratePickerSourceHandle, isTileGridPickerType } from "@/lib/picker-handles"
import { videoEditorOffered } from "@/lib/runtime-config"
import { tx } from "@/lib/i18n"
import { planReframeVideoFanOut } from "@/lib/reframe-macro"

/**
 * Fields that are purely execution-related (job status, progress, results).
 * When an `updateNodeData` call only touches these keys, the undo system
 * will NOT capture a snapshot — preventing job polling from polluting the
 * undo history and clearing the redo stack.
 *
 * Canonical source is `@nodaro/shared` (also consumed by the node-preset
 * extractor + backend); imported above and re-exported here for the many
 * modules that import it from the store.
 */
export { EXECUTION_DATA_KEYS }

/** Detect loop column type from upstream node's output handle. */
function detectLoopColumnType(
  sourceNode: WorkflowNode,
  sourceHandle: string | null | undefined,
  allNodes?: WorkflowNode[],
  allEdges?: WorkflowEdge[],
): LoopColumn["type"] {
  // Upstream list node — inherit the source column's type directly
  if (sourceNode.type === "list" && sourceHandle) {
    const srcColumns = ((sourceNode.data as Record<string, unknown>).columns ?? []) as Array<{ handleId: string; type?: string }>
    const srcCol = srcColumns.find((c) => c.handleId === sourceHandle)
    if (srcCol?.type) return srcCol.type as LoopColumn["type"]
  }
  // Teleport nodes: follow upstream edges to detect actual source type
  // Matches resolveTeleportOrigin pattern in node-input-resolver.ts
  if ((sourceNode.type === "teleport-send" || sourceNode.type === "teleport-receive") && allNodes && allEdges) {
    const inEdge = allEdges.find((e) => e.target === sourceNode.id)
    if (inEdge) {
      const upstream = allNodes.find((n) => n.id === inEdge.source)
      if (upstream) return detectLoopColumnType(upstream, inEdge.sourceHandle, allNodes, allEdges)
    }
  }
  // Authoritative per-(nodeType, handle) output type — covers typed pips whose
  // handle id isn't literally image/video/audio (e.g. reference-sheet `sheet`,
  // `panels`). Falls back to the legacy handle-name / outputs heuristic below.
  if (sourceHandle) {
    // image-overlay's variant:<platformId> pips are dynamic (one per ticked
    // platform), so they cannot sit in the static registry — every one is an image.
    if (sourceNode.type === "image-overlay" && overlayVariantIdFromHandle(sourceHandle)) return "image-url"
    const handleType = HANDLE_OUTPUT_TYPES[sourceNode.type ?? ""]?.[sourceHandle]
    if (handleType === "image" || handleType === "imageRef" || handleType === "reference") return "image-url"
    if (handleType === "video") return "video-url"
    if (handleType === "audio" || handleType === "audioRef") return "audio-url"
  }
  const def = NODE_DEF_MAP.get(sourceNode.type ?? "")
  if (!def) return "text"
  const outputs = def.outputs ?? []
  if (sourceHandle === "image" || (sourceHandle === "out" && outputs.includes("image"))) return "image-url"
  if (sourceHandle === "video" || outputs.includes("video")) return "video-url"
  if (sourceHandle === "audio" || outputs.includes("audio")) return "audio-url"
  return "text"
}

/**
 * The preview type of a value the store auto-fills a Preview with (a Preview
 * wired to a source that already has results). Twin of detectPreviewItemType
 * in execution-graph.ts: a recognised extension decides first here (the run
 * path decides by node type first — that disagreement is left deliberately,
 * decided 2026-10-19); with no recognised extension both decide by the same
 * node-type rule, previewTypeOfNodeType, and an undecided type is text.
 */
export function classifyPreviewValue(
  nodeType: string,
  value: string,
  sourceHandle?: string | null,
): PreviewItem["type"] {
  // A JSON output beside a node unit's media take is data — before the extension checks (its JSON may name an image).
  const byPip = previewTypeOfPip(nodeType, sourceHandle)
  if (byPip) return byPip
  if (nodeType === "voice-design" && sourceHandle === "voiceId") return "text"
  if (nodeType === "forced-alignment") return "data"
  // Must precede the extension checks below — video-analysis (and
  // video-audit, which re-emits the corrected analysis) emit a JSON scene
  // breakdown, not a video URL.
  if (nodeType === "video-analysis" || nodeType === "video-audit") return "data"
  if (/\.(png|jpe?g|gif|webp|svg|bmp)/i.test(value)) return "image"
  if (/\.(mp4|mov|webm)/i.test(value)) return "video"
  if (/\.(mp3|wav|ogg|aac|flac|m4a)/i.test(value)) return "audio"
  return previewTypeOfNodeType(nodeType) ?? "text"
}

/**
 * Simplified output extraction for preview auto-populate (avoids circular import
 * with execution-graph.ts). Returns null if the node has no results yet.
 */
function getNodeOutputForPreview(
  node: WorkflowNode,
  sourceHandle?: string | null,
): { type: PreviewItem["type"]; value: string } | null {
  const d = node.data as Record<string, unknown>
  const t = node.type ?? ""

  if (t === "list") {
    const columns = d.columns as Array<{ handleId: string; type?: string }> | undefined
    const rows = d.rows as string[][] | undefined
    if (columns && sourceHandle) {
      const colIndex = columns.findIndex((col) => col.handleId === sourceHandle)
      const value = rows?.[0]?.[colIndex]?.trim()
      if (value) {
        const colType = columns[colIndex]?.type ?? "text"
        if (colType === "image-url") return { type: "image", value }
        if (colType === "video-url") return { type: "video", value }
        if (colType === "audio-url") return { type: "audio", value }
        if (colType === "json") return { type: "data", value }
        return { type: "text", value }
      }
    }
    // Superset of the backend extractNodeOutput ordering: when the typed-column
    // lookup above misses (no columns, or a stale/legacy sourceHandle like "in"
    // that matches no column), fall back to the first row's first cell BEFORE
    // the legacy `items` string. Without this a columns+rows list previewed via
    // a non-matching handle returned null instead of rows[0][0].
    const rowValue = rows?.[0]?.[0]?.trim()
    if (rowValue) return { type: "text", value: rowValue }
    const first = ((d.items as string | undefined) ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean)
    return first ? { type: "text", value: first } : null
  }

  if (t === "webhook-trigger") {
    const params = d.params as Array<{ id: string; name: string }> | undefined
    const triggerData = d.__triggerData as Record<string, unknown> | undefined
    if (params && params.length > 0 && triggerData) {
      if (sourceHandle) {
        const param = params.find((p) => p.id === sourceHandle)
        const value = param ? triggerData[param.name] : undefined
        if (value != null) return { type: classifyPreviewValue(t, String(value), sourceHandle), value: String(value) }
      }
      for (const param of params) {
        const value = triggerData[param.name]
        if (value != null) return { type: classifyPreviewValue(t, String(value), sourceHandle), value: String(value) }
      }
    }
    const value = (d.text as string | undefined)?.trim()
    return value ? { type: "text", value } : null
  }

  if (t === "schedule-trigger") {
    const value =
      (d.text as string | undefined)?.trim() ||
      (d.__triggerData as Record<string, unknown> | undefined)?.timestamp as string | undefined
    return value ? { type: "text", value: value.trim() } : null
  }

  if (t === "telegram-trigger" || t === "telegram-account-trigger") {
    const triggerData = d.__triggerData as Record<string, unknown> | undefined
    const fields: Record<string, string> = {
      text: String((triggerData?.text ?? d.text) || ""),
      imageUrl: String((triggerData?.imageUrl ?? d.imageUrl) || ""),
      videoUrl: String((triggerData?.videoUrl ?? d.videoUrl) || ""),
      audioUrl: String((triggerData?.audioUrl ?? d.audioUrl) || ""),
      chatId: String((triggerData?.chatId ?? d.chatId) || ""),
      messageId: String((triggerData?.messageId ?? d.messageId) || ""),
      senderId: String((triggerData?.senderId ?? d.senderId) || ""),
      chatType: String((triggerData?.chatType ?? d.chatType) || ""),
    }
    // The account trigger's named outputs show what they carry, never the message.
    if (t === "telegram-account-trigger" && isTelegramAccountTriggerNamedHandle(sourceHandle)) {
      const value = telegramAccountTriggerOutputs(triggerData)[sourceHandle]
      return value ? { type: classifyPreviewValue(t, value, sourceHandle), value } : null
    }
    const value = sourceHandle ? fields[sourceHandle] : fields.text
    return value ? { type: classifyPreviewValue(t, value, sourceHandle), value } : null
  }

  // The saved voice of the result the node shows; a preview id is never shown as a voice.
  if (t === "voice-design" && sourceHandle === "voiceId") {
    const value = savedDesignedVoiceId(d)
    return value ? { type: "text", value } : null
  }

  if (t === "split-media") {
    // The part a plain wire hands on: "Output Chunk"'s, on the wire's pip.
    const value = splitMediaPickedPart({ videoUrls: d.generatedVideoUrls, audioUrls: d.generatedAudioUrls }, sourceHandle, d.outputChunkIndex)
    return value ? { type: classifyPreviewValue(t, value, sourceHandle), value } : null
  }

  if (t === "qa-check") {
    if (d.approved == null) return null
    const approved = d.approved as boolean
    const reason = ((d.reason as string | undefined) ?? (approved ? "approved" : "rejected")).trim()
    if (sourceHandle === "approved") return approved ? { type: "text", value: reason } : null
    if (sourceHandle === "rejected") return !approved ? { type: "text", value: reason } : null
    return { type: "text", value: reason }
  }

  if (t === "router") {
    const routeOutputs = d.routeOutputs as Record<string, string | undefined> | undefined
    const value = sourceHandle
      ? routeOutputs?.[sourceHandle]
      : (d.result as string | undefined)
    return value ? { type: classifyPreviewValue(t, value, sourceHandle), value } : null
  }

  if (t === "sub-workflow" || t === "component") {
    const outputResults = d.outputResults as Record<string, string> | undefined
    if (!outputResults) return null
    let value: string | undefined
    if (sourceHandle) {
      value = outputResults[sourceHandle.replace(/^out_/, "")]
    }
    if (!value && t === "component") {
      const metadata = d.componentMetadata as { outputs?: Array<{ id: string; mediaPreview?: boolean }> } | undefined
      const previewHandle = metadata?.outputs?.find((output) => output.mediaPreview)
      if (previewHandle) value = outputResults[previewHandle.id]
    }
    if (!value) {
      const visiblePortId = (d.routeSnapshot as Record<string, unknown> | undefined)?.visibleOutputPortId as string | undefined
      value = (visiblePortId ? outputResults[visiblePortId] : undefined) ?? Object.values(outputResults)[0]
    }
    return value ? { type: classifyPreviewValue(t, value, sourceHandle), value } : null
  }

  if (t === "sub-workflow-input") {
    const injected = d.__injectedPortValues as Record<string, string> | undefined
    if (!injected) return null
    const value = sourceHandle ? injected[sourceHandle] : Object.values(injected)[0]
    return value ? { type: classifyPreviewValue(t, value, sourceHandle), value } : null
  }

  // Text source nodes
  if (t === "text-prompt") {
    const v = (d.text as string)?.trim()
    return v ? { type: "text", value: v } : null
  }

  // Text output nodes
  if (t === "suno-lyrics" || t === "suno-style-boost" || (t as string) === "ai-writer" || t === "llm-chat" || t === "generate-script") {
    const v = (d.generatedText as string)?.trim()
    return v ? { type: "text", value: v } : null
  }

  // Upload nodes
  if (t === "upload-image") {
    const v = ((d.r2Url || d.url || d.externalUrl) as string)?.trim()
    return v ? { type: "image", value: v } : null
  }
  if (t === "upload-video") {
    const v = ((d.r2Url || d.url || d.externalUrl) as string)?.trim()
    return v ? { type: "video", value: v } : null
  }
  if (t === "upload-audio") {
    const v = ((d.r2Url || d.url || d.externalUrl) as string)?.trim()
    return v ? { type: "audio", value: v } : null
  }

  // Nodes with generatedResults array
  const results = d.generatedResults as Array<{ url?: string; text?: string }> | undefined
  const idx = (d.activeResultIndex as number) ?? 0
  const result = results?.[idx]
  if (result?.url) {
    const url = result.url.trim()
    return { type: classifyPreviewValue(t, url, sourceHandle), value: url }
  }

  // Fallback URL fields
  const imgUrl = (d.generatedImageUrl as string)?.trim()
  if (imgUrl) return { type: "image", value: imgUrl }
  const vidUrl = (d.generatedVideoUrl as string)?.trim()
  if (vidUrl) return { type: "video", value: vidUrl }
  const audUrl = (d.generatedAudioUrl as string)?.trim()
  if (audUrl) return { type: "audio", value: audUrl }

  const textUrl = (d.generatedText as string)?.trim()
  if (textUrl) return { type: "text", value: textUrl }

  return null
}

export type SaveStatus = "idle" | "saving" | "saved" | "error"

export type PresentationViewMode = "horizontal" | "vertical" | "gallery" | "fullscreen" | "compare" | "chat"

/**
 * How one node's ▶ runs, for that run only — never written on the node.
 * `redrawCreator`: UGC Creator's re-draw, the one run its waiting options let
 * through. `usecaseContinue`: a use-case node's Continue — this run continues
 * the node's failed run it names (decided 2026-10-13).
 */
export interface SingleNodeRunOptions {
  readonly redrawCreator?: boolean
  readonly usecaseContinue?: { readonly mode: "from-failed"; readonly jobId: string }
}

export interface PresentationSettings {
  runTarget: "workflow" | "sub-workflow" | "route"
  subWorkflowNodeId?: string
  selectedRouteId?: string
  splitRatio?: number // 20-80, default 50
  inputOrder?: string[] // node IDs in display order (legacy)
  outputOrder?: string[] // node IDs in display order (legacy)
  inputItems?: PresentationItem[] // rich ordered items (groups, fields, richtext)
  outputItems?: PresentationItem[] // rich ordered items (groups, fields, richtext)
  cardMeta?: Record<string, { title?: string; description?: string; display?: Partial<PresentationDisplay>; inputMode?: InputMode; minLines?: number; pickerMode?: "inline" | "modal" | "compact"; pickerAllowedValues?: string[]; pickerAllowedValuesByField?: Record<string, string[]> }>
  viewMode?: PresentationViewMode // defaults to "horizontal"
  compareLeft?: string // node ID for left compare item
  compareRight?: string // node ID for right compare item
  shareReadOnly?: boolean // default false — pure viewing, no inputs/run
  shareAllowedModes?: PresentationViewMode[] // default all 5 — subset viewer can use
  shareDefaultMode?: PresentationViewMode // default "horizontal" — initial mode for viewer
  outputDisplayModes?: Record<string, "gallery" | "individual"> // per-output-node display mode, default "individual"
  /** Node IDs hidden by the viewer */
  hiddenNodes?: string[]
}

export const DEFAULT_PRESENTATION_SETTINGS: PresentationSettings = { runTarget: "workflow" }

export interface WorkflowState {
  readonly workflowId: string | null
  readonly projectId: string | null
  readonly workflowName: string
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
  readonly selectedNodeId: string | null
  /** The node the user last focused — kept in sync with the canvas's primary
   *  selection (see `onNodesChange` + `focusPatch`) so Enter / Alt+Arrow / Alt+B
   *  never act on a stale node. Separate from `selectedNodeId` (which means the
   *  config panel is OPEN for that node). */
  readonly focusedNodeId: string | null
  readonly setFocusedNodeId: (id: string | null) => void
  /** The node focused immediately BEFORE `focusedNodeId`; drives the Alt+B
   *  toggle-back. Maintained by `focusPatch` on every focus change. */
  readonly previousFocusedNodeId: string | null
  /** True when the config panel is in fullscreen (modal) mode. UI-only flag —
   *  used to gate workflow keyboard shortcuts and the global Execute button. */
  readonly configPanelFullscreen: boolean
  readonly setConfigPanelFullscreen: (open: boolean) => void
  /** One-shot flag: the next selectedNodeId change should NOT trigger the
   *  canvas viewport animation (zoom-to-fit). Set by openFullscreenSettings;
   *  consumed and cleared by the viewport effect in workflow-canvas. */
  readonly skipNextViewportAnimation: boolean
  /** Whether the sidebar was open when openFullscreenSettings was called.
   *  closeFullscreenSettings uses this to restore the sidebar on close. */
  readonly _sidebarWasOpenBeforeFullscreen: boolean
  /** Close fullscreen settings and optionally restore the sidebar if it was
   *  open before the fullscreen was triggered (via openFullscreenSettings). */
  readonly closeFullscreenSettings: () => void
  readonly isDirty: boolean
  /**
   * Advances on every patch that raises `isDirty` (see the `set` wrapper at
   * the store's creation). A save reads it together with the graph it is
   * about to send and hands it back to `applySaveSuccess`, which clears
   * `isDirty` only if the epoch is unchanged — an edit made while the save
   * was in flight was never sent, so it must stay dirty for the next one.
   */
  readonly dirtyEpoch: number
  readonly loadGeneration: number
  /**
   * Advances each time another workflow is opened or the open one is closed
   * (`loadWorkflow`, `clearWorkflow`) — never on a save or a remote update of
   * the same workflow. Work started for one workflow (an upload that lands
   * later) checks it to drop its result: node ids repeat across workflows.
   */
  readonly openGeneration: number
  readonly saveStatus: SaveStatus
  readonly saveError: string | null
  /**
   * `workflows.updated_at` of the row this tab's local state was last
   * synced from. Used for optimistic locking on save (sent as
   * `expected_updated_at`) and to skip own-broadcast echoes in the
   * realtime sync. Set on load, after a successful save, and after a
   * full reconcile from a remote broadcast. Null when no workflow is
   * loaded.
   */
  readonly loadedUpdatedAt: string | null
  /**
   * Monotonic content-version of the loaded snapshot (workflows.version,
   * bumped by a DB trigger on every content change — migration 218).
   * Preferred over `loadedUpdatedAt` for save-time CAS: integer compare,
   * immune to timestamp precision. Null before the first load on rows
   * predating the rollout (save falls back to the updated_at lock).
   */
  readonly loadedVersion: number | null
  /**
   * The access the canvas loaded this workflow with (`own` / `edit` / `view`),
   * keyed by the workflow it was answered for (T86), and kept current while
   * the workflow stays open: each re-check of the access writes its answer
   * here too, `none` included (T97, `applyWorkflowAccess`). Decides how the
   * canvas hears about writes made elsewhere: a canvas whose access is `own`
   * or `edit` subscribes to the row's Realtime broadcasts, anything else —
   * `view`, `none`, or no answer yet — polls a content-free stamp and re-reads
   * through the server (`mayHoldStoredRow`, lib/workflow-content.ts). Null
   * until the load answers; `loadWorkflow` and `clearWorkflow` reset it, so a
   * failed load or a reload stays unknown, and unknown fails closed.
   */
  readonly loadedAccess: LoadedWorkflowAccess | null
  /**
   * References (NOT copies) to the graph + meta handed to the last
   * successful save / load / remote-reconcile. The delta-save builder
   * reference-diffs against this (store immutability makes `ref !==
   * snapshot` a correct changed-detector). Null → delta saves fall back
   * to the full-save path.
   */
  readonly lastSavedSnapshot: {
    readonly nodes: WorkflowNode[]
    readonly edges: WorkflowEdge[]
    readonly name: string
    readonly characterDefinitions: CharacterDefinition[]
    readonly flowPromptTemplates: Record<string, string>
    readonly presentationSettings: PresentationSettings
    readonly savedViewport: { x: number; y: number; zoom: number } | null
    /**
     * The row's whole `settings` column as the server holds it at
     * `loadedVersion` — the editor's four keys AND every key another writer
     * owns (an assistant's `mcpConversation` / `mcpHub`, Studio's `studio`).
     * A full save replaces the column, so it writes this with the editor's
     * keys over it (`editorSettingsPayload`); refreshed wherever a stored row
     * is adopted (load, remote reconcile, conflict rebase, a save's own write).
     */
    readonly storedSettings: Record<string, unknown>
  } | null
  /**
   * Most recent `updated_at` observed on a realtime broadcast that did
   * NOT come from this tab. When this diverges from `loadedUpdatedAt`,
   * another device wrote a newer version while this tab had unsaved
   * edits — drives the "workflow updated elsewhere" banner.
   */
  readonly remoteUpdatedAt: string | null
  readonly videoAutoplay: boolean
  readonly inlinePromptMode: boolean
  readonly freecutEdit: { nodeId: string; videoUrl: string; freecutProjectUrl?: string } | null
  readonly openFreeCut: (nodeId: string, videoUrl: string, freecutProjectUrl?: string) => void
  readonly closeFreeCut: () => void
  readonly imageEdit: { nodeId: string; imageUrl: string; designStateUrl?: string } | null
  readonly openImageEdit: (nodeId: string, imageUrl: string, designStateUrl?: string) => void
  readonly closeImageEdit: () => void
  readonly variableDisplayMode: VariableDisplayMode
  readonly setVariableDisplayMode: (mode: VariableDisplayMode) => void
  /** What double-clicking a canvas node does. Per-user, persisted via
   *  /v1/user/settings; this field is the in-memory read path. */
  readonly nodeDoubleClickAction: NodeDoubleClickAction
  readonly setNodeDoubleClickAction: (action: NodeDoubleClickAction) => void
  readonly newNodeIds: Set<string>
  readonly characterDefinitions: CharacterDefinition[]
  readonly userPromptTemplates: Record<string, string>
  /** User-defined Generate Text templates (loaded from profiles.text_templates
   *  via useLoadUserSettings). User-level, not per-workflow. */
  readonly userTextTemplates: GenerateTextTemplate[]
  readonly flowPromptTemplates: Record<string, string>
  readonly presentationSettings: PresentationSettings

  readonly setWorkflowId: (id: string | null) => void
  readonly setProjectId: (id: string | null) => void
  readonly setWorkflowName: (name: string) => void
  readonly onNodesChange: (changes: NodeChange<WorkflowNode>[]) => void
  readonly onEdgesChange: (changes: EdgeChange<WorkflowEdge>[]) => void
  readonly onConnect: (connection: Connection) => void
  readonly addNode: (type: SceneNodeType, position: { x: number; y: number }, initialData?: Record<string, unknown>) => string | undefined
  /**
   * Select a node and open its config panel in fullscreen — but only for
   * tile-grid picker node types. No-op for non-pickers (text-prompt / tone /
   * generate-image / etc.). Use after `addNode` returns a fresh node id when
   * the caller wants the picker UX without bundling the create + open into
   * one step (e.g., the add-node popup's connectionContext branch needs to
   * create the node, wire the edge, THEN open the picker so the panel mounts
   * with the upstream context already present).
   */
  readonly openPickerForNode: (nodeId: string, type: SceneNodeType) => void
  /**
   * `addNode` + `openPickerForNode`, in one call. Returns the new node id
   * (or undefined if creation failed). Convenience combo for add-node entry
   * points that don't need to wire an edge between create and open (popup
   * `handleAddNode` in workflow-canvas, sidebar `handleAddNode` in
   * node-toolbar). The popup's connectionContext branch uses the two
   * actions separately so the edge lands before the picker mounts.
   */
  readonly addNodeAndOpenPicker: (type: SceneNodeType, position: { x: number; y: number }, initialData?: Record<string, unknown>) => string | undefined
  /** Select a node and open its config panel in fullscreen WITHOUT triggering
   *  the canvas zoom-to-fit animation. Used by the node icon click so the
   *  viewport stays where it is. */
  readonly openFullscreenSettings: (nodeId: string) => void
  /**
   * Writes over a node's own fields (position, size, parent) and, given
   * `data`, its data whole: never its type. No undo skip and nothing dirty,
   * unlike `updateNodeData`; a zoom drag writes its data through here for its
   * one undo step.
   */
  readonly updateNode: (nodeId: string, updates: WorkflowNodeUpdate) => void
  readonly updateNodeData: (
    nodeId: string,
    data: Record<string, unknown>,
    opts?: {
      /**
       * Re-derived from the database, not edited by anyone — so it must not
       * mark the workflow dirty. Two things go wrong if it does: an autosave
       * fires for data the server can re-derive at any time, and the copilot's
       * `ensureCanvasVersion` sees a dirty canvas and REFUSES to adopt its own
       * next edit, leaving the user looking at a stale graph mid-turn.
       */
      readonly fromDatabase?: boolean
    },
  ) => void
  /**
   * Batched optimistic execution-status flip for many nodes in ONE store
   * update. Sets `data.executionStatus` on every matched id (to `undefined`,
   * which reads back as idle, when `status` is undefined) in a single
   * `nodes.map()` — used by the Run
   * handlers so the "pending" border appears the instant Run is clicked
   * without K separate `updateNodeData` calls. `executionStatus` is an
   * EXECUTION_DATA_KEY so this is wrapped in `setSkipUndoCapture` and never
   * registers an undo snapshot (same exemption rationale as
   * `syncNodeStatesToStore`). Unmatched nodes keep object identity.
   */
  readonly markNodesStatus: (
    ids: ReadonlyArray<string>,
    status: "pending" | "running" | "failed" | "completed" | undefined,
  ) => void
  /**
   * Phase 1B.4 — patch `data` on every node whose
   * `data.pipeline_entity_id === entityId`. Used by the pipeline SSE handler
   * to apply `entity:state_change` / `entity:stale` events without needing to
   * know each node's React Flow `id`. No-op when no match. Bypasses the
   * label-rename / `{Ref}` sync logic since pipeline lifecycle patches never
   * touch the node label.
   */
  readonly updateNodeDataByEntityId: (
    entityId: string,
    data: Record<string, unknown>,
  ) => void
  readonly updateNodeWithData: (
    nodeId: string,
    nodeUpdates: Partial<WorkflowNodeFields>,
    dataUpdates: Record<string, unknown>,
  ) => void
  readonly deleteNode: (nodeId: string) => void
  readonly deleteEdge: (edgeId: string) => void
  readonly updateEdgeData: (edgeId: string, data: Record<string, unknown>) => void
  readonly duplicateNode: (nodeId: string, position?: { x: number; y: number }) => void
  readonly duplicateNodes: (ids: string[]) => void
  readonly selectNode: (nodeId: string | null) => void
  /** Focus a node ON THE CANVAS (set `focusedNodeId` + RF `node.selected`,
   *  deselecting others) WITHOUT opening the config panel. Used by Alt+Arrow
   *  neighbour-nav and the node-search modal's Alt+Arrow re-target so focus
   *  moves without a panel popping over the canvas. */
  readonly focusNodeOnCanvas: (nodeId: string) => void
  /** Node id whose quick-edit Prompt modal is open, or null. Set by any prompt
   *  entry point (per-node button, ⌘/Ctrl+E, prompt-handle popover). */
  readonly promptEditNodeId: string | null
  readonly openPromptEditor: (nodeId: string) => void
  readonly closePromptEditor: () => void
  /** Node id whose bottom-strip config dropdown is open. Keeps that node's
   *  hover toolbar pinned while a Radix Select/Popover portal (rendered outside
   *  the node) has focus, so the dropdown doesn't vanish mid-pick. */
  readonly quickStripPinnedNodeId: string | null
  readonly setQuickStripPinned: (nodeId: string | null) => void
  readonly setUserPromptTemplates: (templates: Record<string, string>) => void
  readonly setUserTextTemplates: (templates: GenerateTextTemplate[]) => void
  readonly setFlowPromptTemplates: (templates: Record<string, string>) => void
  readonly savedViewport: { x: number; y: number; zoom: number } | null
  readonly setSavedViewport: (vp: { x: number; y: number; zoom: number } | null) => void
  readonly isWorkflowLoading: boolean
  readonly setIsWorkflowLoading: (loading: boolean) => void
  readonly isReadOnly: boolean
  /**
   * WHY the canvas is read-only, when there is something worth saying.
   *
   * A disabled Run button with no explanation reads as a bug — and the case
   * this exists for is the one people cannot guess: a collaborator granted
   * EDIT on work that lives in a class they do not belong to can change the
   * canvas and cannot start a run, because the class pays for runs. Null when
   * read-only for a reason the UI already makes obvious, or not read-only.
   */
  readonly readOnlyReason: string | null
  /**
   * Why RUN is refused, while editing is not.
   *
   * A separate field from `readOnlyReason` because it is a separate state:
   * the canvas is writable, saves land, and only starting a run is refused —
   * running spends the workspace's credits, so it asks for active membership
   * on top of edit. Somebody in that state has no way to work it out from the
   * UI, which is the whole reason this is carried at all.
   */
  readonly runBlockedReason: string | null
  /**
   * The id of the workflow whose SAVE the server refused, or null.
   *
   * A third state beside the two above: the canvas stays interactive and
   * nodes still run and paint their results, but nothing is persisted —
   * the row policy turned the write away (a platform admin looking at
   * somebody else's workflow). Deliberately NOT `isReadOnly`: that flag
   * makes `updateNodeData` a no-op, so raising it mid-run would drop the
   * result of a job already paid for and leave the node spinning.
   *
   * Also set the moment the server answers `view` or `none` for the open
   * workflow, at load or on a re-check while it stays open (T97,
   * `applyWorkflowAccess`), so nothing more is sent. That answer raises
   * `isReadOnly` too, but only once no node shows a run in flight
   * (`showsARunInFlight`: a job's id, a Run over a list, a node marked
   * running or queued, a variant loop's own status, a scene's image, a paid
   * run outside the executors (`withRunInFlight`)), for the reason above;
   * until then this is what stops the saves.
   *
   * An id rather than a flag so a verdict can only apply to the workflow
   * it was reached for — read it through `isSaveRefused()`, never bare.
   * See `workflow-save-refusal.ts`.
   */
  readonly saveRefusedFor: string | null
  readonly needsAutoLayout: boolean
  readonly setNeedsAutoLayout: (v: boolean) => void
  /** `storedSettings`: the row's whole `settings` column (see `lastSavedSnapshot.storedSettings`); left out, an empty column. */
  readonly loadWorkflow: (id: string, name: string, nodes: WorkflowNode[], edges: WorkflowEdge[], characterDefinitions?: CharacterDefinition[], flowPromptTemplates?: Record<string, string>, presentationSettings?: PresentationSettings, viewport?: { x: number; y: number; zoom: number } | null, storedSettings?: Record<string, unknown>) => void
  readonly clearWorkflow: () => void
  readonly markClean: () => void
  readonly setSaveStatus: (status: SaveStatus, error?: string | null) => void
  readonly setLoadedUpdatedAt: (updatedAt: string | null) => void
  readonly setLoadedVersion: (version: number | null) => void
  readonly setRemoteUpdatedAt: (updatedAt: string | null) => void
  /**
   * Atomically apply post-save state changes in a single Zustand `set()`.
   * Replaces the previous sequence of `setLoadedUpdatedAt → setRemoteUpdatedAt
   * → markClean → setSaveStatus`, which the realtime subscription could
   * observe mid-sequence — e.g., seeing `isDirty=false` plus a still-stale
   * `loadedUpdatedAt` and triggering a redundant full reconcile on our own
   * save echo. Batching closes that window.
   */
  readonly applySaveSuccess: (
    updatedAt: string,
    version?: number | null,
    snapshot?: WorkflowState["lastSavedSnapshot"],
    /** `dirtyEpoch` as read together with the graph that was saved. */
    dirtyEpoch?: number,
  ) => void
  /**
   * Multi-tab/multi-device sync: snap local state to a remote broadcast.
   * Replaces nodes/edges (and persisted settings fields:
   * characterDefinitions, flowPromptTemplates, presentationSettings)
   * with the payload, marks the workflow clean, and advances
   * `loadedUpdatedAt` to the broadcast version. Used by the realtime
   * sync when local state had no unsaved edits.
   *
   * Tab-local UI state (configPanelFullscreen, savedViewport, etc.)
   * is preserved — those aren't workflow content. `selectedNodeId` is
   * cleared if the selected node was removed in the remote snapshot,
   * to avoid leaving a phantom selection pointing at a deleted id.
   */
  readonly reconcileFromRemote: (args: {
    nodes: WorkflowNode[]
    edges: WorkflowEdge[]
    updatedAt: string
    version?: number | null
    settings?: Record<string, unknown> | null
  }) => void
  readonly setVideoAutoplay: (autoplay: boolean) => void
  readonly setInlinePromptMode: (enabled: boolean) => void
  readonly clearNewNode: (id: string) => void
  /** Run one node (see `SingleNodeRunOptions`). */
  readonly runSingleNode: ((nodeId: string, opts?: SingleNodeRunOptions) => void) | null
  readonly setRunSingleNode: (fn: ((nodeId: string, opts?: SingleNodeRunOptions) => void) | null) => void
  readonly runFromHere: ((nodeId: string) => void) | null
  readonly setRunFromHere: (fn: ((nodeId: string) => void) | null) => void
  /** "Run up to here": the not-yet-run upstream nodes of a node, never the node itself. */
  readonly runUpToHere: ((nodeId: string) => void) | null
  readonly setRunUpToHere: (fn: ((nodeId: string) => void) | null) => void
  readonly runSelected: (() => void) | null
  readonly setRunSelected: (fn: (() => void) | null) => void
  /** Render final (`"final"`) or Update preview (`"proxy"`) on a render node:
   *  a run of the review's render set with the render's quality overridden for
   *  that run only (`render-final-handler.ts`). Null while the canvas is read-only.
   *  Returns the handler's promise, which settles once the run has started or
   *  been given up on. */
  readonly renderFinal: ((renderId: string, kind: "final" | "proxy") => void | Promise<unknown>) | null
  readonly setRenderFinal: (fn: ((renderId: string, kind: "final" | "proxy") => void | Promise<unknown>) | null) => void
  /** The Render final / Update preview click whose newer-run check is out
   *  (at most 15 s, decided 2026-10-07): that button shows it is busy. */
  readonly renderCheck: { readonly renderId: string; readonly kind: "final" | "proxy" } | null
  readonly setRenderCheck: (check: { readonly renderId: string; readonly kind: "final" | "proxy" } | null) => void
  /** Opens the canvas add-node popup anchored to a specific handle. Wired
   *  by `workflow-canvas.tsx` at mount; consumed by HandleWithPopover's
   *  "Add new" affordance. Null when the canvas isn't mounted. */
  readonly openAddNodePopupForHandle:
    | ((args: { nodeId: string; handleId: string; direction: "source" | "target"; nodeType: string; prefillName?: string }) => void)
    | null
  readonly setOpenAddNodePopupForHandle: (
    fn: ((args: { nodeId: string; handleId: string; direction: "source" | "target"; nodeType: string; prefillName?: string }) => void) | null,
  ) => void
  /** Canvas-registered hook invoked after addNode creates a node (sticky
   *  notes excluded) — the canvas centers the viewport on it at the current
   *  zoom, so every add-node entry point inherits the behavior. */
  readonly onNodeCreated: ((nodeId: string) => void) | null
  readonly setOnNodeCreated: (fn: ((nodeId: string) => void) | null) => void
  /** Edge id currently being hovered in a HandlePopover row — drives the
   *  edge highlight visual via `AnimatedFlowEdge`. Null when no row is
   *  hovered. */
  readonly hoveredEdgeId: string | null
  readonly setHoveredEdgeId: (id: string | null) => void
  /** Reorders edges connected to a specific (node, handle, direction).
   *  Used by HandlePopover for handles where order is semantically
   *  meaningful (e.g., Generate Image References). */
  readonly reorderHandleEdges: (
    nodeId: string,
    handleId: string,
    direction: "source" | "target",
    fromIndex: number,
    toIndex: number,
  ) => void
  /** Disconnects ALL edges from a specific (node, handle, direction).
   *  Used by HandlePopover's disconnect-all affordance. */
  readonly disconnectAllHandleEdges: (
    nodeId: string,
    handleId: string,
    direction: "source" | "target",
  ) => void
  readonly generateSceneImage: ((scriptNodeId: string, sceneIndex: number) => Promise<void>) | null
  readonly setGenerateSceneImage: (fn: ((scriptNodeId: string, sceneIndex: number) => Promise<void>) | null) => void
  readonly addCharacterDefinition: (char: CharacterDefinition) => void
  readonly updateCharacterDefinition: (id: string, updates: Partial<Omit<CharacterDefinition, "id">>) => void
  readonly removeCharacterDefinition: (id: string) => void
  readonly toggleSkipNode: (nodeId: string) => void
  readonly skipSelectedNodes: (nodeIds: string[]) => void
  readonly unskipSelectedNodes: (nodeIds: string[]) => void
  readonly restoreSnapshot: (snapshot: WorkflowSnapshot) => void
  /**
   * Every node swapped for another in this editing session, as [old id, new
   * id] (`lib/replace-render-node.ts`). The published app's items are not part
   * of an undo step, so a restore re-points them at whichever id of a swap
   * chain is on the canvas again (`followNodeIdMoves`). Cleared on load.
   */
  readonly nodeIdMoves: readonly NodeIdMove[]
  /**
   * Rewrite the graph in ONE store update — one undo step, one dirty epoch.
   *
   * For a bulk edit computed outside the store (Clear results). `edit` reads
   * the live graph and returns the next one, or null to change nothing; it
   * runs inside the update, so nothing can interleave between its read and
   * its write. Unlike `updateNodeData`, this NEVER takes the execution-only
   * undo exemption: the caller is making a user edit even when every key it
   * touches is run state — which is exactly what makes clearing undoable.
   * Returns whether anything changed.
   */
  readonly editGraph: (
    edit: (graph: {
      readonly nodes: WorkflowNode[]
      readonly edges: WorkflowEdge[]
      readonly presentationSettings: PresentationSettings
    }) =>
      | {
          readonly nodes: WorkflowNode[]
          readonly edges: WorkflowEdge[]
          /** The app's settings, when the edit re-points them (a swap). */
          readonly presentationSettings?: PresentationSettings
          /** A node the edit replaced with another, as [old id, new id]. */
          readonly nodeIdMove?: NodeIdMove
        }
      | null,
  ) => boolean
  readonly batchAddNodesAndEdges: (nodes: WorkflowNode[], edges: WorkflowEdge[]) => void
  readonly expandStoryboard: ((scriptNodeId: string, options: { layout: "horizontal" | "vertical"; autoRun: boolean; includeCombine: boolean; narrationSource?: "visualDescription" | "action" | "imagePrompt"; nodeType?: "pipeline" | "scene" }) => void) | null
  readonly setExpandStoryboard: (fn: ((scriptNodeId: string, options: { layout: "horizontal" | "vertical"; autoRun: boolean; includeCombine: boolean; narrationSource?: "visualDescription" | "action" | "imagePrompt"; nodeType?: "pipeline" | "scene" }) => void) | null) => void
  readonly autoOpenEditorNodeId: string | null
  readonly setAutoOpenEditorNodeId: (id: string | null) => void
  /**
   * Phase 1B.4 — id of the freshest pipeline-owned canvas node that just
   * transitioned into `pipeline_owned_running`. Written by the pipeline SSE
   * handler in `usePipelineEvents`; read by the canvas auto-pan hook so the
   * viewport can follow the build live. Cleared when the panel unmounts
   * or a new pipeline is opened.
   */
  readonly lastAddedPipelineNodeId: string | null
  readonly setLastAddedPipelineNodeId: (id: string | null) => void
  /**
   * Phase 1B.4 — pipeline status snapshot mirrored from the SSE stream. Used
   * by the canvas to decide whether the live-build hooks (ELK auto-layout,
   * auto-pan) are active. Distinct from the per-node `data.status` on the
   * generative-pipeline node so a closed pipeline panel doesn't lose this.
   * `null` when no pipeline is active.
   */
  readonly activePipelineStatus: PipelineStatus | null
  readonly setActivePipelineStatus: (status: PipelineStatus | null) => void
  /** Node ID whose Character Studio modal is open (null = closed). UI-only. */
  readonly characterStudioNodeId: string | null
  readonly setCharacterStudioNodeId: (id: string | null) => void
  /** Node ID whose Location Studio modal is open (null = closed). UI-only. */
  readonly locationStudioNodeId: string | null
  readonly setLocationStudioNodeId: (id: string | null) => void
  /** Node ID whose Object Studio modal is open (null = closed). UI-only. */
  readonly objectStudioNodeId: string | null
  readonly setObjectStudioNodeId: (id: string | null) => void
  /** Node ID whose Creature Studio modal is open (null = closed). UI-only.
   *  Backs the creature node's "Open Studio" button; the render block lives in
   *  workflow-editor-main.tsx and the modal in creature-studio/. */
  readonly creatureStudioNodeId: string | null
  readonly setCreatureStudioNodeId: (id: string | null) => void
  readonly createSceneNodeFromScript: ((scriptNodeId: string, sceneIndex: number) => void) | null
  readonly setCreateSceneNodeFromScript: (fn: ((scriptNodeId: string, sceneIndex: number) => void) | null) => void
  readonly generateCharacterAssetFn: ((nodeId: string, assetType: "expressions" | "poses" | "lighting" | "angles") => Promise<void>) | null
  readonly setGenerateCharacterAssetFn: (fn: ((nodeId: string, assetType: "expressions" | "poses" | "lighting" | "angles") => Promise<void>) | null) => void
  readonly generateObjectAssetFn: ((nodeId: string, assetType: "angles" | "materials" | "variations") => Promise<void>) | null
  readonly setGenerateObjectAssetFn: (fn: ((nodeId: string, assetType: "angles" | "materials" | "variations") => Promise<void>) | null) => void
  readonly generateLocationAssetFn: ((nodeId: string, assetType: "timeOfDay" | "weather" | "angles") => Promise<void>) | null
  readonly setGenerateLocationAssetFn: (fn: ((nodeId: string, assetType: "timeOfDay" | "weather" | "angles") => Promise<void>) | null) => void
  readonly createNodesFromWriter: ((writerNodeId: string) => void) | null
  readonly setCreateNodesFromWriter: (fn: ((writerNodeId: string) => void) | null) => void
  readonly runAllWriterImageNodes: ((writerNodeId: string) => void) | null
  readonly setRunAllWriterImageNodes: (fn: ((writerNodeId: string) => void) | null) => void
  /** Resolves true once the workflow row holds the new thumbnail. */
  readonly setWorkflowThumbnail: (url: string) => Promise<boolean>
  readonly updatePresentationSettings: (settings: Partial<PresentationSettings>) => void
  readonly syncTeleporterEdges: (channel: string) => void
  readonly replaceEdgeWithTeleporter: (edgeId: string) => void
}

function getNextChannel(nodes: WorkflowNode[], forType?: "teleport-send" | "teleport-receive"): { channel: string; channelColor: string } {
  if (forType === "teleport-receive") {
    const recvChannels = new Set(
      nodes.filter((n) => isNodeOf(n, "teleport-receive")).map((n) => n.data.channel)
    )
    const unmatchedSend = nodes
      .filter((n) => isNodeOf(n, "teleport-send"))
      .find((n) => !recvChannels.has(n.data.channel))
    if (unmatchedSend) {
      const d = unmatchedSend.data
      return { channel: d.channel, channelColor: d.channelColor }
    }
  }
  const usedChannels = new Set(
    nodes
      .filter((n) => isNodeOf(n, "teleport-send"))
      .map((n) => n.data.channel)
  )
  for (let i = 0; i < 702; i++) {
    const letter = i < 26
      ? String.fromCharCode(65 + i)
      : String.fromCharCode(65 + Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26))
    if (!usedChannels.has(letter)) {
      const colorIndex = i % TELEPORTER_CHANNEL_COLORS.length
      return { channel: letter, channelColor: TELEPORTER_CHANNEL_COLORS[colorIndex] }
    }
  }
  return { channel: "A", channelColor: TELEPORTER_CHANNEL_COLORS[0] }
}

let nextNodeId = 1

/**
 * Self-correcting node-id mint. Always returns an id strictly above BOTH the
 * prior counter AND the max `node_<n>` suffix actually present in the live
 * node set passed in. This makes id generation drift-proof: the four
 * node-set-replacement paths still reseed `nextNodeId` (loadWorkflow,
 * clearWorkflow, restoreSnapshot, batchAddNodesAndEdges), but the realtime
 * paths that adopt a remote graph WITHOUT reseeding (reconcileFromRemote,
 * onAppendNodes) can no longer cause a duplicate id — the mint re-derives the
 * floor from the actual ids every call. Behavior is unchanged in the normal
 * (no-drift) case: with the counter synced, this mints the same sequential
 * `node_<n>` it did before.
 */
function generateNodeId(existingIds: Iterable<string>): string {
  let maxSuffix = nextNodeId - 1
  for (const id of existingIds) {
    const m = /^node_(\d+)$/.exec(id)
    if (m) {
      const n = Number(m[1])
      if (Number.isFinite(n) && n > maxSuffix) maxSuffix = n
    }
  }
  const next = maxSuffix + 1
  nextNodeId = next + 1
  return `node_${next}`
}

/** A fresh `node_<n>` id for a node added outside `addNode` (a node swapped in
 *  place, `lib/replace-render-node.ts`): the same drift-proof mint. */
export function mintNodeId(existingIds: Iterable<string>): string {
  return generateNodeId(existingIds)
}

/**
 * The data a new node of `type` starts with, as `addNode` resolves it — the
 * factory defaults under the admin's and then the user's saved defaults, then
 * the curated ones, then on models the deployment offers (a withheld model a
 * restricted deployment would refuse moves to the first row of the node's own
 * menu, `components/editor/config-panels/new-node-models.ts`). `undefined` for
 * a type with no definition.
 * A caller that adds the node also notes it (`noteNewNodesFromDefaults`), so a
 * node made before availability lands is judged again when it does.
 */
export function newNodeDefaultData(type: SceneNodeType): Record<string, unknown> | undefined {
  const definition = NODE_DEFINITIONS.find((d) => d.type === type)
  if (!definition) return undefined
  // Three-layer default resolution: factory ← admin DB ← user localStorage.
  // No-op for node types not in NODE_DEFAULT_TYPES.
  const adminDefaults = queryClient.getQueryData<AdminDefault[]>(queryKeys.nodeDefaults.all) ?? []
  const resolvedDefaults = resolveNodeDefaults({
    nodeType: type,
    factory: definition.defaultData as Record<string, unknown>,
    adminDefaults,
    userId: getCachedUserId(),
  })
  if (type === "video-analysis") {
    const id = getCachedUserId()
    const balance = id ? queryClient.getQueryData<{ smartAnalysis?: boolean }>(queryKeys.credits.balance(id)) : undefined
    return { ...resolvedDefaults, llmModel: preferredAnalysisMode(id, balance?.smartAnalysis !== false) }
  }
  return { ...withOfferedNewNodeModels(type, curatedNodeDefaults(type, resolvedDefaults)) }
}

/**
 * Per-(nodeType, handleId) parallel-order field name. Several consumers
 * keep a separate `data.<field>Order: string[]` populated by their
 * config-panel's ConnectedMediaList drag UI; the runtime preferentially
 * reads from this array ahead of edge-array order (see execute-node.ts
 * applyMediaOrder call sites + payload-builder.ts for generate-image's
 * `references`). When the typed popover reorders edges, we must clear
 * the parallel field or the user's reorder is silently no-op.
 *
 * Returns the data field name to clear, or undefined when no parallel
 * field exists for this (type, handle, direction) tuple.
 */
function getParallelOrderField(
  nodeType: string | undefined,
  handleId: string,
  direction: "source" | "target",
): string | undefined {
  if (direction !== "target") return undefined
  if (!nodeType) return undefined
  if (handleId !== "references" && handleId !== "in" && handleId !== "sources") return undefined
  switch (`${nodeType}:${handleId}`) {
    case "generate-image:references":   return "referenceImageOrder"
    case "combine-videos:in":           return "clipOrder"
    case "mix-audio:in":                return "trackOrder"
    case "combine-audio:in":            return "segmentOrder"
    case "image-collage:in":            return "imageOrder"
    // audio-sync's order decides the default reference (the first source).
    case "audio-sync:sources":          return "sourceOrder"
    // merge-video-audio is INTENTIONALLY OMITTED. Its `data.trackSettings`
    // is keyed by sourceNodeId (object), not order — the backend
    // (payload-builder.ts) and frontend runtime (execute-node.ts:4401)
    // iterate `audioSources` (edge-array order) and read trackSettings
    // per-sourceNodeId. There is no parallel order array to clear.
    default:                            return undefined
  }
}

/**
 * Build the cloned `data` for a duplicated node: strips live execution state
 * and regenerates per-type fresh UUIDs (sub-workflow ports/routeId, router
 * route ids, loop/list column ids + handleIds). When `handleMap` is supplied,
 * loop/list column handle remappings (old handleId → new) are recorded into it
 * so a multi-node duplicate can re-point cloned edges that reference those
 * regenerated handles. When `idMap` is supplied (multi-node duplicate), a
 * loop/list column's `connectedSourceId` is re-pointed to the cloned source if
 * that source is also in the duplicated set, otherwise cleared — mirroring the
 * paste path so the column's "connected" UI stays in sync with the recreated
 * edge. With no `idMap` (single duplicate) connections are always cleared.
 * Shared by `duplicateNode` (single), `duplicateNodes`, and the Ctrl+V paste
 * handler so all three clone node data identically.
 */
export function buildDuplicatedNodeData<N extends WorkflowNode>(
  source: N,
  handleMap?: Record<string, string>,
  idMap?: Record<string, string>,
): N["data"] {
  // What a deployment's wallet said about the source's run is never saved
  // either, so the copy starts without it wherever a run wrote it (a Clip
  // Pack's take, a row's stamp, the job's credits hint):
  // `nodeDataWithoutWalletRefusals`, the same reference when the data holds none.
  const clonedData: N["data"] = { ...nodeDataWithoutWalletRefusals(source.data) }
  const d = clonedData as Record<string, unknown>
  // A copy has run nothing, so no key of a run in flight comes with it: the
  // whole of TRANSIENT_RUNTIME_KEYS, by the set itself rather than a list kept
  // beside it. A paid run's `__runsInFlight` token on a copy, for one, would
  // hold a read-only freeze back for good: nothing ever releases it there. The
  // copy starts as a reload would show it, since none of these is saved.
  for (const key of TRANSIENT_RUNTIME_KEYS) delete d[key]
  // Nor the last run's error and list results, which are saved with the row.
  delete d.errorMessage
  delete d.__listResults
  delete d.__alignedListResults
  delete d.__listResultStamps
  // Clear "owns DB row X" pointers so the clone creates its own entity row on
  // first save. Otherwise editing/deleting the clone mutates the original's
  // row (object-page-modal passes the id to UPDATE-instead-of-INSERT) and the
  // asset→node reverse lookup (unified-asset-library) becomes ambiguous.
  for (const dbIdField of ["characterDbId", "objectDbId", "locationDbId", "faceDbId"]) {
    if (dbIdField in d) d[dbIdField] = ""
  }
  // A copy of a Telegram account trigger starts stopped: listening is turned
  // on in the panel, by the trigger's owner, for each trigger.
  if (source.type === TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE) d.isActive = false

  // Generate fresh UUIDs for sub-workflow port IDs and routeIds
  if (source.type === "sub-workflow-input" || source.type === "sub-workflow-output") {
    if (source.type === "sub-workflow-input") d.routeId = crypto.randomUUID()
    const ports = d.ports as Array<{ id: string; name: string; mediaType: string }> | undefined
    if (ports) {
      d.ports = ports.map((p) => ({ ...p, id: crypto.randomUUID() }))
      if (source.type === "sub-workflow-output" && (d.ports as unknown[]).length > 0) {
        d.visibleOutputPortId = (d.ports as Array<{ id: string }>)[0].id
      }
    }
    // Clear paired routeId on output so user must re-pair
    if (source.type === "sub-workflow-output") d.routeId = ""
  }

  // Generate fresh UUIDs for router route IDs
  if (source.type === "router") {
    const routes = d.routes as Array<{ id: string; name: string; active: boolean }> | undefined
    if (routes) {
      d.routes = routes.map((r) => ({ ...r, id: crypto.randomUUID() }))
    }
  }

  // Generate fresh UUIDs for list column IDs and handleIds; re-point or clear
  // the column's connected-source reference (see idMap note above).
  if (source.type === "list") {
    const cols = d.columns as LoopColumn[] | undefined
    if (cols) {
      d.columns = cols.map((c) => {
        const newId = crypto.randomUUID()
        const newHandleId = `col_${newId}`
        if (handleMap) {
          handleMap[c.handleId] = newHandleId
          handleMap[`${c.handleId}_in`] = `${newHandleId}_in`
        }
        const mappedSource = c.connectedSourceId ? idMap?.[c.connectedSourceId] : undefined
        return {
          ...c,
          id: newId,
          handleId: newHandleId,
          connectedSourceId: mappedSource ?? undefined,
          connectedSourceHandle: mappedSource ? c.connectedSourceHandle : undefined,
        }
      })
    }
  }

  return clonedData
}

/**
 * Single source of truth for the "previous focus" rule: move `focusedNodeId` to
 * `next`, recording the prior focus in `previousFocusedNodeId` whenever it
 * actually changes. Every focus writer spreads this so `focusedNodeId` never
 * drifts from intent and Alt+B can toggle between the last two focused nodes.
 */
export function focusPatch(
  state: Pick<WorkflowState, "focusedNodeId" | "previousFocusedNodeId">,
  next: string | null,
): { focusedNodeId: string | null; previousFocusedNodeId: string | null } {
  return next === state.focusedNodeId
    ? { focusedNodeId: next, previousFocusedNodeId: state.previousFocusedNodeId }
    : { focusedNodeId: next, previousFocusedNodeId: state.focusedNodeId }
}

/**
 * A store write with the audio lock and the Cameras settings of every
 * use-case node applied to the graph it leaves (see `set` in the store). A graph adopted as stored — a load or a remote change (a new
 * `loadGeneration`), a save conflict's merge (marked `adoptedAsStored`, which
 * is stripped here and never reaches state) — is taken as it is: its changes
 * are never a local edit. Any other write of the graph is locked, whatever
 * else it carries (a save's new baseline included).
 */
function withAudioLock(state: WorkflowState, marked: WorkflowWrite): Partial<WorkflowState> {
  const { adoptedAsStored, ...patch } = marked
  if ((!patch.nodes && !patch.edges) || patch.loadGeneration !== undefined || adoptedAsStored === true) return patch
  const nodes = patch.nodes ?? state.nodes
  // The audio lock and the Cameras settings (lib/use-case-cameras-invariant.ts), on what this viewer's run reads.
  const locked = usecaseNodeInvariantsGraph(state.nodes, state.edges, nodes, patch.edges ?? state.edges, { multicam: usecaseMulticamOffered() })
  return locked === nodes ? patch : { ...patch, nodes: locked as WorkflowNode[] }
}

export const useWorkflowStore = create<WorkflowState>((rawSet, get) => {
  // Every patch that raises `isDirty` also advances `dirtyEpoch`, whichever
  // of the ~30 editing actions produced it. That is what lets a save tell
  // "the edits I sent" from "edits made while I was in flight" without each
  // action having to remember a counter.
  //
  // Every graph write also keeps a use-case node's audio lock (lib/use-case-
  // audio-lock.ts) in the SAME write — one undo step, panel open or not — on
  // whichever path changed a wire's kind. A graph adopted as stored (a load,
  // a remote change, a save conflict's merge) is taken as it is.
  const set = ((partial: unknown, replace?: boolean) =>
    rawSet(
      (state: WorkflowState): Partial<WorkflowState> => {
        const raw = (
          typeof partial === "function" ? (partial as (s: WorkflowState) => Partial<WorkflowState>)(state) : partial
        ) as Partial<WorkflowState> | null | undefined
        if (!raw) return {}
        const patch = withAudioLock(state, raw)
        return patch.isDirty === true ? { ...patch, dirtyEpoch: state.dirtyEpoch + 1 } : patch
      },
      replace as false | undefined,
    )) as typeof rawSet

  return {
  workflowId: null,
  projectId: null,
  workflowName: "Untitled Workflow",
  nodes: [],
  edges: [],
  selectedNodeId: null,
  focusedNodeId: null,
  previousFocusedNodeId: null,
  setFocusedNodeId: (id) => set((s) => focusPatch(s, id)),
  promptEditNodeId: null,
  quickStripPinnedNodeId: null,
  configPanelFullscreen: false,
  setConfigPanelFullscreen: (open) => set({ configPanelFullscreen: open }),
  skipNextViewportAnimation: false,
  _sidebarWasOpenBeforeFullscreen: false,
  isDirty: false,
  dirtyEpoch: 0,
  isReadOnly: false,
  readOnlyReason: null,
  runBlockedReason: null,
  saveRefusedFor: null,
  needsAutoLayout: false,
  setNeedsAutoLayout: (v) => set({ needsAutoLayout: v }),
  loadGeneration: 0,
  openGeneration: 0,
  nodeIdMoves: [],
  saveStatus: "idle" as SaveStatus,
  saveError: null,
  loadedUpdatedAt: null,
  loadedVersion: null,
  loadedAccess: null,
  lastSavedSnapshot: null,
  remoteUpdatedAt: null,
  videoAutoplay: typeof window !== "undefined" && typeof localStorage !== "undefined" && typeof localStorage.getItem === "function" && localStorage.getItem("videoAutoplay") !== null
    ? localStorage.getItem("videoAutoplay") === "true"
    : true,
  inlinePromptMode: getInlinePromptMode(),
  savedViewport: null,
  setSavedViewport: (vp) => set({ savedViewport: vp }),
  freecutEdit: null,
  imageEdit: null,
  variableDisplayMode: "raw" as const,
  nodeDoubleClickAction: "settings" as NodeDoubleClickAction,
  newNodeIds: new Set<string>(),
  characterDefinitions: [],
  userPromptTemplates: {},
  userTextTemplates: [],
  flowPromptTemplates: {},
  presentationSettings: DEFAULT_PRESENTATION_SETTINGS,

  setWorkflowId: (id) => set({ workflowId: id }),

  setProjectId: (id) => set({ projectId: id }),

  setWorkflowName: (name) => {
    if (get().isReadOnly) return
    set({ workflowName: name, isDirty: true })
  },

  onNodesChange: (rawChanges) =>
    set((state) => {
      const changes = state.isReadOnly ? rawChanges.filter((c) => c.type !== "remove") : rawChanges
      let newNodes = applyNodeChanges(changes, state.nodes)
      // Only mark dirty for content changes (position, add, remove, replace)
      // NOT for selection or dimension measurements from React Flow
      // Single pass: detect content changes and collect selection info
      let hasContentChange = false
      let hasSelectionChange = false
      const resizedNodeIds: string[] = []
      for (const c of changes) {
        if (c.type === "select") {
          hasSelectionChange = true
        } else if (c.type === "dimensions") {
          // User-initiated resize (NodeResizer) sets resizing flag — treat as content change
          // so the resized dimensions get auto-saved. Auto-measurement events don't have resizing.
          if ("resizing" in c && c.resizing) {
            hasContentChange = true
            resizedNodeIds.push(c.id)
          }
        } else {
          hasContentChange = true
        }
      }

      // Mark resized nodes with className so CSS can override hardcoded maxWidth/width
      // constraints in node wrapper divs, allowing content to fill the resized area on reload.
      if (resizedNodeIds.length > 0) {
        newNodes = newNodes.map((n) =>
          resizedNodeIds.includes(n.id) && !n.className?.includes("rf-resized")
            ? { ...n, className: ((n.className ?? "") + " rf-resized").trim() }
            : n,
        )
      }

      // Don't sync selectedNodeId from React Flow selection events here.
      // Only explicit selectNode() calls (from handleNodeClick with drag guard)
      // should open the config panel. This prevents drag-start from opening settings.
      // However, if the currently selected node was deselected (e.g. removed), clear it.
      let selectedNodeId = state.selectedNodeId
      if (hasSelectionChange && selectedNodeId) {
        const stillExists = newNodes.find((n) => n.id === selectedNodeId)
        if (!stillExists) {
          selectedNodeId = null
        } else {
          // Enforce our selectedNodeId as the only selected node.
          // React Flow's internal focus may try to re-select a previously
          // clicked node, overriding programmatic selection (e.g. arrow nav).
          const wrongSelection = newNodes.some((n) =>
            (n.id === selectedNodeId && !n.selected) || (n.id !== selectedNodeId && n.selected)
          )
          if (wrongSelection) {
            newNodes = newNodes.map((n) => ({
              ...n,
              selected: n.id === selectedNodeId,
            }))
          }
        }
      }

      // Keep `focusedNodeId` tracking the canvas's primary selection so Enter /
      // Alt+Arrow / Alt+B never act on a stale node — the root of the recurring
      // dual-focus desync. Sync only when exactly one node is selected;
      // multi-select and full deselect persist the last single focus so the
      // panel-reopen / Alt+B targets stay meaningful.
      let focusFields: { focusedNodeId: string | null; previousFocusedNodeId: string | null } | undefined
      if (hasSelectionChange) {
        const selectedNow = newNodes.filter((n) => n.selected)
        if (selectedNow.length === 1 && selectedNow[0].id !== state.focusedNodeId) {
          focusFields = focusPatch(state, selectedNow[0].id)
        }
      }

      return {
        nodes: newNodes,
        ...(hasContentChange ? { isDirty: true } : {}),
        ...(selectedNodeId !== state.selectedNodeId ? { selectedNodeId } : {}),
        ...focusFields,
      }
    }),

  onEdgesChange: (rawChanges) =>
    set((state) => {
      const changes = state.isReadOnly ? rawChanges.filter((c) => c.type !== "remove") : rawChanges
      const newEdges = applyEdgeChanges(changes, state.edges)
      // Only mark dirty for content changes, not selection
      const hasContentChange = changes.some((c) => c.type !== "select")
      const removedEdges = changes
        .filter((c): c is EdgeChange<WorkflowEdge> & { type: "remove" } => c.type === "remove")
        .map((c) => state.edges.find((e) => e.id === c.id))
        .filter((e): e is WorkflowEdge => e !== undefined)

      if (removedEdges.length === 0) {
        return { edges: newEdges, ...(hasContentChange ? { isDirty: true } : {}) }
      }

      const nodes = state.nodes.map((node) => {
        const edgesRemovedFromThisTarget = removedEdges.filter((e) => e.target === node.id)
        if (edgesRemovedFromThisTarget.length === 0) return node

        const nodeData = node.data as Record<string, unknown>
        const fieldMappings = (nodeData.fieldMappings ?? {}) as Record<string, { sourceNodeId: string }>
        if (Object.keys(fieldMappings).length === 0) return node

        const removedSourceIds = new Set(edgesRemovedFromThisTarget.map((e) => e.source))
        const stillConnectedSources = new Set(
          newEdges.filter((e) => e.target === node.id).map((e) => e.source)
        )
        const trulyRemovedSources = [...removedSourceIds].filter((s) => !stillConnectedSources.has(s))
        if (trulyRemovedSources.length === 0) return node

        const trulyRemovedSet = new Set(trulyRemovedSources)
        const cleanedMappings = Object.fromEntries(
          Object.entries(fieldMappings).filter(([, v]) => !trulyRemovedSet.has(v.sourceNodeId))
        )

        return patchNodeData(node, { fieldMappings: cleanedMappings })
      })

      return { nodes, edges: newEdges, isDirty: true }
    }),

  onConnect: (connection) => {
    if (get().isReadOnly) return
    set((state) => {
      const edgeData = initialEdgeData(
        state.nodes.find((n) => n.id === connection.source)?.type,
        connection.sourceHandle,
        state.nodes.find((n) => n.id === connection.target)?.type,
        connection.targetHandle,
      )
      let newEdges = addEdge(
        { ...connection, id: `edge_${Date.now()}`, ...(edgeData ? { data: edgeData } : {}) },
        state.edges,
      )

      // --- List node: quick-add handle or per-column-target handle ---
      let newNodes = state.nodes
      const targetNode = state.nodes.find((n) => n.id === connection.target)
      if (targetNode?.type === "list") {
        const loopData = targetNode.data
        const sourceNode = state.nodes.find((n) => n.id === connection.source)

        if (connection.targetHandle === LOOP_COL_ADD_HANDLE && sourceNode) {
          const colType = detectLoopColumnType(sourceNode, connection.sourceHandle, state.nodes as WorkflowNode[], newEdges as WorkflowEdge[])

          // Reuse sole empty column if it exists (e.g. default "Items" column on a new List node)
          const soleEmptyCol = (loopData.columns ?? []).length === 1 && !(loopData.columns![0].connectedSourceId)
            ? loopData.columns![0]
            : undefined

          if (soleEmptyCol) {
            const sourceLabel = (sourceNode.data as Record<string, unknown>).label as string || sourceNode.type || "Column"
            const colType = detectLoopColumnType(sourceNode, connection.sourceHandle, state.nodes as WorkflowNode[], newEdges as WorkflowEdge[])
            const updatedColumns = (loopData.columns ?? []).map((col) =>
              col.id === soleEmptyCol.id
                ? { ...col, type: colType, connectedSourceId: connection.source!, name: sourceLabel }
                : col
            )
            newNodes = newNodes.map((n) =>
              n.id === connection.target && n.type === "list"
                ? patchNodeData(n, { columns: updatedColumns })
                : n
            )
            newEdges = newEdges.map((e) =>
              e.source === connection.source &&
              e.target === connection.target &&
              e.targetHandle === LOOP_COL_ADD_HANDLE
                ? { ...e, targetHandle: loopColInputHandle(soleEmptyCol.handleId) }
                : e
            )
            return { nodes: newNodes, edges: newEdges, isDirty: true }
          }

          // If a column of the same type already exists (with a connected source),
          // route the new edge to that column instead of creating a new one.
          // This makes multiple same-type sources appear as rows, not columns.
          const existingCol = (loopData.columns ?? []).find(
            (c) => c.type === colType && c.connectedSourceId,
          )
          if (existingCol) {
            newEdges = newEdges.map((e) =>
              e.source === connection.source &&
              e.target === connection.target &&
              e.targetHandle === LOOP_COL_ADD_HANDLE
                ? { ...e, targetHandle: loopColInputHandle(existingCol.handleId) }
                : e,
            )
            return { nodes: newNodes, edges: newEdges, isDirty: true }
          }

          // Quick-add: create a new column from the upstream node
          const colId = crypto.randomUUID()
          const handleId = `col_${colId}`
          const sourceLabel = (sourceNode.data as Record<string, unknown>).label as string || sourceNode.type || "Column"
          const newCol: LoopColumn = {
            id: colId,
            name: sourceLabel,
            handleId,
            type: colType,
            connectedSourceId: connection.source!,
            connectedSourceHandle: connection.sourceHandle ?? undefined,
          }
          const updatedColumns = [...(loopData.columns ?? []), newCol]
          let updatedRows = (loopData.rows ?? []).map((row) => [...row, ""])
          if (updatedRows.length === 0) updatedRows = [updatedColumns.map(() => "")]

          newNodes = newNodes.map((n) =>
            n.id === connection.target && n.type === "list"
              ? patchNodeData(n, { columns: updatedColumns, rows: updatedRows })
              : n,
          )

          // Rewire: the edge was just added targeting "col_add" — update to target the new column
          newEdges = newEdges.map((e) =>
            e.source === connection.source &&
            e.target === connection.target &&
            e.targetHandle === LOOP_COL_ADD_HANDLE
              ? { ...e, targetHandle: loopColInputHandle(handleId) }
              : e,
          )

          return { nodes: newNodes, edges: newEdges, isDirty: true }
        }

        // Per-column target: set connectedSourceId on the matching column
        const targetHandle = connection.targetHandle ?? ""
        if (targetHandle.endsWith("_in") && sourceNode) {
          const baseHandleId = loopColBaseHandle(targetHandle)
          const updatedColumns = (loopData.columns ?? []).map((col) =>
            col.handleId === baseHandleId
              ? {
                  ...col,
                  connectedSourceId: connection.source!,
                  connectedSourceHandle: connection.sourceHandle ?? undefined,
                  name: (sourceNode.data as Record<string, unknown>).label as string || col.name,
                  type: detectLoopColumnType(sourceNode, connection.sourceHandle, state.nodes as WorkflowNode[], newEdges as WorkflowEdge[]),
                }
              : col,
          )
          newNodes = newNodes.map((n) =>
            n.id === connection.target && n.type === "list"
              ? patchNodeData(n, { columns: updatedColumns })
              : n,
          )
        }
      }

      // Auto-populate Preview node when connecting to a source that already has results
      const previewTarget = nodeOf(newNodes.find((n) => n.id === connection.target), "preview")
      if (previewTarget) {
        const allIncoming = newEdges.filter((e) => e.target === previewTarget.id)
        const items: PreviewItem[] = []
        for (const edge of allIncoming) {
          const src = newNodes.find((n) => n.id === edge.source)
          if (!src) continue
          const output = getNodeOutputForPreview(src, edge.sourceHandle ?? undefined)
          if (!output) continue
          const itemKey = buildPreviewItemKey(src.id, edge.sourceHandle)
          items.push({
            type: output.type,
            value: output.value,
            itemKey,
            sourceNodeId: src.id,
            sourceHandle: edge.sourceHandle ?? undefined,
            sourceNodeLabel: (src.data as Record<string, unknown>).label as string || src.type || "",
            visible: true,
          })
        }
        if (items.length > 0) {
          const prevData = previewTarget.data
          const prevItems = prevData.previewItems ?? []
          const prevVisibility = new Map(prevItems.map((item) => [getPreviewItemKey(item), item.visible]))
          const normalizedItems = items.map((item) => ({
            ...item,
            visible: prevVisibility.get(getPreviewItemKey(item)) ?? item.visible,
          }))
          // Merge: keep existing items, add/update from fresh data
          const merged = new Map(prevItems.map((it) => [getPreviewItemKey(it), it]))
          for (const item of normalizedItems) merged.set(getPreviewItemKey(item), item)
          const mergedItems = [...merged.values()]
          newNodes = newNodes.map((n) =>
            n.id === previewTarget.id && n.type === "preview"
              ? patchNodeData(n, {
                  previewItems: mergedItems,
                  itemOrder: mergedItems.map((item) => getPreviewItemKey(item)),
                  executionStatus: "completed",
                })
              : n,
          )
        }
      }

      // Auto-fill {SourceLabel} on the target's main text field when it's
      // empty at connect time. Makes `{Label}` injection discoverable —
      // one drag, and the user sees the placeholder they can edit/wrap.
      // Skipped when the field already has text (no overwrite, ever), the
      // field is already mapped via the dropdown (don't bury an active
      // mapping behind a literal `{Label}` the user can't see), or the
      // source doesn't produce text (no `{Upload Image}` leaks).
      const targetMain = newNodes.find((n) => n.id === connection.target)
      const sourceMain = newNodes.find((n) => n.id === connection.source)
      if (targetMain && sourceMain) {
        const mappings = MAIN_TEXT_HANDLE[targetMain.type ?? ""]
        const srcType = sourceMain.type ?? ""
        const matched = mappings?.find((m) => m.handle === connection.targetHandle)
        if (matched && TEXT_PRODUCING_SOURCE_TYPES.has(srcType)) {
          const targetData = targetMain.data as Record<string, unknown>
          const current = targetData[matched.field]
          const hasText = typeof current === "string" && current.trim().length > 0
          const fm = targetData.fieldMappings as Record<string, { sourceNodeId: string }> | undefined
          const alreadyMapped = !!fm?.[matched.field]?.sourceNodeId
          if (!hasText && !alreadyMapped) {
            const srcData = sourceMain.data as Record<string, unknown>
            const srcLabel =
              (typeof srcData.label === "string" && srcData.label.trim()) ||
              srcType ||
              "Source"
            newNodes = newNodes.map((n) =>
              n.id === targetMain.id
                ? patchNodeData(n, { [matched.field]: `{${srcLabel}}` })
                : n,
            )
          }
        }
      }

      // Video Overlay (D3): a wire into a layer handle CLEARS that layer's own
      // imageUrl / videoUrl — the wire replaces it, so a stored layer never
      // carries both and disconnecting later empties the slot instead of
      // resurfacing a hidden URL — and, when the wire changes the slot's kind
      // (image ↔ video), drops the other kind's fade setting and sound. Here,
      // not in the panel: the panel may not be mounted.
      const videoOverlayTarget = newNodes.find((n) => n.id === connection.target && n.type === "video-overlay")
      if (videoOverlayTarget && videoOverlaySlotOfHandle(connection.targetHandle) > 0 && connection.source) {
        const onHandle = state.edges.filter((e) => e.target === connection.target && e.targetHandle === connection.targetHandle)
        const last = onHandle[onHandle.length - 1]
        const wire = { source: connection.source, target: connection.target, sourceHandle: connection.sourceHandle, targetHandle: connection.targetHandle }
        const patch = videoOverlayConnectPatch(videoOverlayTarget.data as { layers?: unknown }, connection.targetHandle, {
          ...(last ? { previous: videoOverlayEdgeMedium(state.nodes, state.edges, last) } : {}),
          next: videoOverlayEdgeMedium(state.nodes, state.edges, wire),
        })
        if (patch) {
          newNodes = newNodes.map((n) => (n.id === videoOverlayTarget.id ? patchNodeData(n, patch) : n))
        }
      }

      // Collect node (spec §5.2.1): when a new edge connects to a Collect's
      // "in" handle, append the source node id to data.order so the Collect's
      // output preserves connection order (and the config panel reflects it).
      const collectTarget = newNodes.find((n) => n.id === connection.target && n.type === "collect")
      if (collectTarget && isCollectInEdge(connection) && connection.source) {
        const collectData = collectTarget.data as { order?: string[] }
        const currentOrder = collectData.order ?? []
        if (!currentOrder.includes(connection.source)) {
          const nextOrder = [...currentOrder, connection.source]
          newNodes = newNodes.map((n) =>
            n.id === collectTarget.id && n.type === "collect"
              ? patchNodeData(n, { order: nextOrder })
              : n,
          )
        }
      }

      // Reframe (decided 2026-10-11): the FIRST video wired into any one of the
      // macro's three video inputs wires the other two to the same source, in
      // this same update (one undo step). `state.edges` is the graph before this
      // connection, which is what "first" is judged against.
      const reframeFanOut = planReframeVideoFanOut(state.nodes as WorkflowNode[], state.edges as WorkflowEdge[], connection)
      if (reframeFanOut.length > 0) newEdges = [...newEdges, ...(reframeFanOut as unknown as typeof newEdges)]

      return { nodes: newNodes, edges: newEdges, isDirty: true }
    })

    // Trigger auto-execute on the newly-connected target (combine-text, filter-list,
    // router, etc.). The function no-ops for non-auto-execute types and for targets
    // whose upstream has no output yet, so this is safe for every connection.
    autoExecuteNode(connection.target)
  },

  addNode: (type, position, initialData) => {
    if (get().isReadOnly) return undefined
    const definition = NODE_DEFINITIONS.find((d) => d.type === type)
    if (!definition) return undefined

    const id = generateNodeId(get().nodes.map((n) => n.id))

    const defaults = newNodeDefaultData(type) ?? {}
    const nodeData = { ...defaults, ...initialData }

    // Parameter nodes: seed displayMode from the user's per-device preference
    // so a new node opens in whatever mode (picks/prompt/both) they last used.
    // Only applied when the caller hasn't passed an explicit displayMode; this
    // keeps the store-level seeding decoupled from the picker UI's render-time
    // resolution (which always trusts the saved data on existing nodes).
    if (definition.category === "parameter" && nodeData.displayMode === undefined) {
      nodeData.displayMode = getStickyParameterDisplayMode()
    }
    // Look pickers: seed the real / illustration choice from the last one the
    // user made on this TYPE. Only types the user has switched have an entry;
    // everything else stays absent (= real), exactly as before the choice.
    if (definition.category === "parameter" && nodeData.previewStyle === undefined) {
      const previewStyle = getStickyLookPreviewStyle(type)
      if (previewStyle !== undefined) nodeData.previewStyle = previewStyle
    }

    // Generate fresh UUIDs for sub-workflow port IDs and routeIds
    if (type === "sub-workflow-input" || type === "sub-workflow-output") {
      const d = nodeData as Record<string, unknown>
      if (!d.routeId && type === "sub-workflow-input") d.routeId = crypto.randomUUID()
      const ports = d.ports as Array<{ id: string; name: string; mediaType: string }> | undefined
      if (ports) {
        d.ports = ports.map((p) => ({ ...p, id: p.id || crypto.randomUUID() }))
        if (type === "sub-workflow-output" && !d.visibleOutputPortId && (d.ports as unknown[]).length > 0) {
          d.visibleOutputPortId = (d.ports as Array<{ id: string }>)[0].id
        }
      }
    }

    // Generate fresh UUIDs for router route IDs
    if (type === "router") {
      const d = nodeData as Record<string, unknown>
      const routes = d.routes as Array<{ id: string; name: string; active: boolean }> | undefined
      if (routes) {
        d.routes = routes.map((r) => ({ ...r, id: crypto.randomUUID() }))
      }
    }

    // Collision-free placement: land on the closest spot (with a margin of
    // air) that doesn't overlap an existing node. Sticky notes are background
    // annotations — they neither dodge nodes nor count as obstacles.
    const resolvedPosition = type === "sticky-note"
      ? position
      : findNonOverlappingPosition(
          position,
          {
            width: definition.width ?? DEFAULT_PLACEMENT_SIZE.width,
            height: definition.height ?? DEFAULT_PLACEMENT_SIZE.height,
          },
          get().nodes.filter((n) => n.type !== "sticky-note" && !n.hidden).map(nodeRect),
        )

    let newNode: WorkflowNode = createWorkflowNode(type, nodeData as SceneNodeData, {
      id,
      position: resolvedPosition,
      ...(definition.width ? { width: definition.width } : {}),
      ...(definition.height ? { height: definition.height } : {}),
      // Sticky notes should appear behind other nodes
      ...(type === "sticky-note" ? { zIndex: -1 } : {}),
      // New nodes take React Flow focus (blue glow, keyboard target) without
      // opening the config sidebar (selectedNodeId stays untouched).
      ...(type !== "sticky-note" ? { selected: true } : {}),
    })

    if (type === "teleport-send" || type === "teleport-receive") {
      const { channel, channelColor } = getNextChannel(get().nodes, type)
      const matchedSend = type === "teleport-receive"
        ? get().nodes.filter((n) => isNodeOf(n, "teleport-send")).find((n) => n.data.channel === channel)
        : null
      const label = matchedSend ? matchedSend.data.label : channel
      newNode = patchNodeData(newNode, { channel, channelColor, label })
    }

    set((state) => ({
      nodes: [
        ...(newNode.selected
          ? state.nodes.map((n) => (n.selected ? withNodeFields(n, { selected: false }) : n))
          : state.nodes),
        newNode,
      ],
      newNodeIds: new Set([...state.newNodeIds, id]),
      isDirty: true,
      ...(newNode.selected ? focusPatch(state, id) : {}),
    }))
    // Made before availability landed: judged again once it does (on what the
    // defaults gave it — a model the caller passed is its own and stays).
    noteNewNodesFromDefaults([{ id, type, data: defaults }])

    if (isNodeOf(newNode, "teleport-send", "teleport-receive")) {
      get().syncTeleporterEdges(newNode.data.channel)
    }

    // Let the canvas center the viewport on the new node (current zoom).
    if (type !== "sticky-note") get().onNodeCreated?.(id)

    return id
  },

  openPickerForNode: (nodeId, type) => {
    if (!isTileGridPickerType(type)) return
    // Reuse the canonical selectNode so React Flow's `node.selected` flags
    // and `selectedNodeId` stay in lockstep (selectNode is the only place
    // that handles already-selected fast-path + clears other selections).
    // Subsequent set() for the fullscreen flag is intentionally a separate
    // transition — Zustand subscribers in this codebase already tolerate
    // selectNode emitting its own update, and inlining the logic would
    // duplicate the very contract we're trying to reuse.
    get().selectNode(nodeId)
    set({ configPanelFullscreen: true })
  },

  addNodeAndOpenPicker: (type, position, initialData) => {
    const id = get().addNode(type, position, initialData)
    if (id) get().openPickerForNode(id, type)
    return id
  },

  openPromptEditor: (nodeId) => {
    // Only set the prompt modal — don't open the config sidebar.
    // The AI wizard reads context via promptEditNodeId (prompt-helper-button.tsx
    // falls back to promptEditNodeId when selectedNodeId is null).
    set((s) => ({ promptEditNodeId: nodeId, ...focusPatch(s, nodeId) }))
  },
  closePromptEditor: () => set({ promptEditNodeId: null }),
  setQuickStripPinned: (nodeId) => set({ quickStripPinnedNodeId: nodeId }),

  openFullscreenSettings: (nodeId) => {
    const prev = get()
    // Record whether the sidebar was already open so closeFullscreenSettings
    // can restore it when the user dismisses the fullscreen modal.
    const sidebarWasOpen = prev.selectedNodeId !== null && !prev.configPanelFullscreen
    set({
      skipNextViewportAnimation: true,
      _sidebarWasOpenBeforeFullscreen: sidebarWasOpen,
    })
    set((state) => ({
      selectedNodeId: nodeId,
      configPanelFullscreen: true,
      ...focusPatch(state, nodeId),
      nodes: state.nodes.map((n) => ({ ...n, selected: n.id === nodeId })),
    }))
  },

  closeFullscreenSettings: () => {
    const state = get()
    // If the sidebar was open before we entered fullscreen, keep selectedNodeId
    // so the sidebar re-appears; otherwise clear it entirely.
    // Always clear skipNextViewportAnimation: openFullscreenSettings sets it to
    // prevent the zoom-to-fit on open, but when the panel is opened from an
    // already-selected node (selectedNodeId doesn't change) the viewport effect
    // never fires and never consumes the flag. Without this clear, the NEXT
    // arrow-key navigation after closing fullscreen skips its zoom animation.
    set({
      configPanelFullscreen: false,
      selectedNodeId: state._sidebarWasOpenBeforeFullscreen ? state.selectedNodeId : null,
      _sidebarWasOpenBeforeFullscreen: false,
      skipNextViewportAnimation: false,
    })
  },

  updateNode: (nodeId, updates) => {
    if (get().isReadOnly) return
    const { data, ...fields } = updates
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.id === nodeId ? withNodeFields(data === undefined ? node : withNodeData(node, data), fields) : node,
      ),
    }))
  },

  // Batched optimistic execution-status flip — see interface JSDoc. One
  // nodes.map(); only matched ids get a fresh data reference (object identity
  // preserved for the rest). executionStatus is execution-only, so undo
  // capture is suppressed (mirrors syncNodeStatesToStore).
  markNodesStatus: (ids, status) => {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    // One patch for every matched node, written untyped as updateNodeData and
    // syncNodeStatesToStore write theirs. Every status here is one each node
    // data type declares (RunWrittenExecutionStatus, types/nodes.ts).
    const patch: Record<string, unknown> = { executionStatus: status }
    setSkipUndoCapture(true)
    try {
      // executionStatus is TRANSIENT run-state: no isDirty (it isn't saved),
      // so optimistic status flips can't phantom-dirty the workflow.
      set((state) => ({
        nodes: state.nodes.map((node) =>
          idSet.has(node.id)
            ? patchNodeData(node, patch)
            : node,
        ),
      }))
    } finally {
      setSkipUndoCapture(false)
    }
  },

  // Phase 1B.4 — see interface JSDoc. Skips undo capture (lifecycle is
  // backend-driven, not a user action) and skips label-rename / ref-sync.
  // Shallow-equal skip: SSE handlers re-fire on reconnect; suppress no-op
  // patches so React Flow doesn't re-render every entity card on every event.
  updateNodeDataByEntityId: (entityId, data) => {
    setSkipUndoCapture(true)
    try {
      set((state) => {
        let touched = false
        const patchKeys = Object.keys(data)
        const nodes = state.nodes.map((node) => {
          const d = node.data as Record<string, unknown>
          if (d.pipeline_entity_id !== entityId) return node
          const dataRec = data as Record<string, unknown>
          const noChange = patchKeys.every((k) => d[k] === dataRec[k])
          if (noChange) return node
          touched = true
          return patchNodeData(node, data)
        })
        if (!touched) return state
        return { nodes }
      })
    } finally {
      setSkipUndoCapture(false)
    }
  },

  updateNodeData: (nodeId, data, opts) => {
    if (get().isReadOnly) return
    // If every key in the update is execution-related, tell the undo system
    // to skip snapshot capture so job polling doesn't pollute undo history.
    const keys = Object.keys(data)
    // Judged by the node's type: a run result under a generic name (UGC Clips' `quote`) is one only there.
    const nodeType = get().nodes.find((n) => n.id === nodeId)?.type
    const isExecOnly = keys.every((k) => isExecutionDataKey(k, nodeType))
    // Pure run-state (status/jobId/progress) must not dirty the workflow —
    // phantom dirt from polling is what produced spurious autosaves, false
    // "changed in another tab" banners, and the frozen-autosave latch.
    // Result keys (generated*, errorMessage, …) still dirty: they persist.
    const isTransientOnly = keys.every((k) => TRANSIENT_RUNTIME_KEYS.has(k))
    if (isExecOnly) setSkipUndoCapture(true)
    set((state) => {
      // Detect label rename for {Node Label} ref sync
      let oldRef: string | undefined
      let newRef: string | undefined
      if (typeof data.label === "string") {
        const existing = state.nodes.find((n) => n.id === nodeId)
        if (!existing) return state // node doesn't exist — stale callback
        const prev = (existing.data as Record<string, unknown>).label as string | undefined
        if (prev && prev !== data.label) {
          oldRef = `{${prev}}`
          newRef = `{${data.label}}`
        }
      } else if (!state.nodes.some((n) => n.id === nodeId)) {
        return state // stale polling callback — node not in current workflow
      }

      // Single pass: update target node + propagate label renames
      const REF_TEXT_FIELDS = ["text", "prompt", "directText", "motionPrompt", "lyrics", "description", "transcript"] as const
      const nodes = state.nodes.map((node) => {
        if (node.id === nodeId) {
          return patchNodeData(node, data)
        }
        if (!oldRef || !newRef) return node
        const d = node.data as Record<string, unknown>
        let changed = false
        const patch: Record<string, unknown> = {}
        for (const field of REF_TEXT_FIELDS) {
          const val = d[field]
          if (typeof val === "string" && val.includes(oldRef)) {
            patch[field] = val.replaceAll(oldRef, newRef)
            changed = true
          }
        }
        if (!changed) return node
        return patchNodeData(node, patch)
      })

      return isTransientOnly || opts?.fromDatabase ? { nodes } : { nodes, isDirty: true }
    })
    if (isExecOnly) setSkipUndoCapture(false)

    // Capture user memory snapshot for AI nodes (factory ← admin ← memory).
    // Skip exec-only updates (polling/results) and unchanged snapshots so a held
    // slider doesn't thrash localStorage.
    if (!isExecOnly) {
      const userId = getCachedUserId()
      if (userId) {
        const node = get().nodes.find((n) => n.id === nodeId)
        if (node && isNodeDefaultType(node.type)) {
          const snapshot = pickRelevantFields(node.type, node.data as Record<string, unknown>)
          if (Object.keys(snapshot).length > 0) {
            const existing = readMemory(userId)[node.type]
            if (!existing || JSON.stringify(existing) !== JSON.stringify(snapshot)) {
              rememberSelection(userId, node.type, snapshot)
            }
          }
        }
      }
    }
  },

  updateNodeWithData: (nodeId, nodeUpdates, dataUpdates) => {
    if (get().isReadOnly) return
    if (!get().nodes.some((n) => n.id === nodeId)) return

    const dataKeys = Object.keys(dataUpdates)
    const nodeType = get().nodes.find((n) => n.id === nodeId)?.type
    const isExecOnly =
      dataKeys.length > 0 && dataKeys.every((k) => isExecutionDataKey(k, nodeType))
    // Stricter than updateNodeData's `every()` (vacuously true on empty) —
    // empty dataUpdates must NOT suppress undo capture.

    if (isExecOnly) setSkipUndoCapture(true)
    try {
      set((state) => ({
        nodes: state.nodes.map((n) =>
          n.id === nodeId
            ? withNodeFields(dataKeys.length > 0 ? patchNodeData(n, dataUpdates) : n, nodeUpdates)
            : n,
        ),
        isDirty: true,
      }))
    } finally {
      if (isExecOnly) setSkipUndoCapture(false)
    }
  },

  duplicateNode: (nodeId, position) => {
    if (get().isReadOnly) return
    set((state) => {
      const source = state.nodes.find((n) => n.id === nodeId)
      if (!source) return state

      // Spread the full source node (preserves measured, style, width, height,
      // className — same as copy+paste) then override id, position, data.
      const newId = generateNodeId(state.nodes.map((n) => n.id))

      // If the source node is a child of a group (has parentId) and the parent
      // is NOT also being duplicated, drop parentId and convert local→world
      // coords so the duplicate lands beside the original on the canvas. See
      // spec §4.4 (copy/paste paragraph).
      let parentId = source.parentId
      let sourcePosition = source.position
      if (parentId) {
        const parentNode = state.nodes.find((n) => n.id === parentId)
        if (parentNode) {
          sourcePosition = {
            x: source.position.x + parentNode.position.x,
            y: source.position.y + parentNode.position.y,
          }
        }
        parentId = undefined
      }

      const newNode = withNodeFields(withNodeData(source, buildDuplicatedNodeData(source)), {
        id: newId,
        parentId,
        position: position ?? {
          x: sourcePosition.x + 50,
          y: sourcePosition.y + 50,
        },
        selected: false,
      })

      return {
        nodes: [...state.nodes, newNode],
        newNodeIds: new Set([...state.newNodeIds, newId]),
        isDirty: true,
      }
    })
  },

  duplicateNodes: (ids) => {
    if (get().isReadOnly) return
    set((state) => {
      const idSet = new Set(ids)
      const sources = state.nodes.filter((n) => idSet.has(n.id))
      if (sources.length === 0) return state

      // Map old id → new id (and loop/list column handle remappings) so edges
      // BETWEEN the duplicated nodes can be recreated pointing at the clones.
      // Build the full id map FIRST (before cloning) so a loop/list column's
      // connectedSourceId can be re-pointed even when its source appears later
      // in the selection than the loop node.
      const idMap: Record<string, string> = {}
      // Pass the live ids each call. The mint also advances the module
      // counter, so consecutive calls in this loop produce strictly
      // increasing, distinct ids — each above the live max — even though
      // `state.nodes` doesn't yet contain the not-yet-committed clones.
      const liveIds = state.nodes.map((n) => n.id)
      for (const source of sources) idMap[source.id] = generateNodeId(liveIds)
      const handleMap: Record<string, string> = {}
      const clones: WorkflowNode[] = sources.map((source) =>
        withNodeFields(withNodeData(source, buildDuplicatedNodeData(source, handleMap, idMap)), {
          id: idMap[source.id],
          position: { x: source.position.x + 50, y: source.position.y + 50 },
          selected: true,
        }),
      )

      // Only recreate edges whose BOTH endpoints are in the duplicated set.
      // Node ids remap via idMap; loop/list column handles via handleMap (other
      // handle ids like "out"/"image"/"characterRef" are stable and pass through).
      //
      // Picker source-handle migration: a legacy null/undefined sourceHandle
      // on an edge originating from a picker node would otherwise carry
      // through to the clone as-is — the load-time migration only runs in
      // `loadWorkflow`, not on duplicate/Ctrl+V, so an in-memory legacy
      // edge stays uncleanable after duplication. Run the same
      // backfill here using the source node's type (read from the
      // ORIGINAL source, which is what idMap was keyed off — the clone has
      // the same type). `migratePickerSourceHandle` is a no-op when
      // sourceHandle is already set, so it's safe to call unconditionally.
      const sourceTypeById = new Map(sources.map((s) => [s.id, s.type ?? ""]))
      const lookupSourceType = (cloneId: string): string | undefined => {
        // Reverse-lookup: cloneId → original id → type.
        for (const [origId, mappedId] of Object.entries(idMap)) {
          if (mappedId === cloneId) return sourceTypeById.get(origId)
        }
        return undefined
      }
      const newEdges: WorkflowEdge[] = state.edges
        .filter((e) => idSet.has(e.source) && idSet.has(e.target))
        .map((e) => {
          const cloned: WorkflowEdge = {
            ...e,
            id: `edge-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            source: idMap[e.source],
            target: idMap[e.target],
            sourceHandle: e.sourceHandle && handleMap[e.sourceHandle] ? handleMap[e.sourceHandle] : e.sourceHandle,
            targetHandle: e.targetHandle && handleMap[e.targetHandle] ? handleMap[e.targetHandle] : e.targetHandle,
          }
          return migratePickerSourceHandle(cloned, lookupSourceType)
        })

      return {
        // Deselect the originals and select the clones, so the new copies become
        // the active selection — a repeated Ctrl+D then cascades (next copies at
        // +50 from the clones, not stacked on the originals) and the user can
        // drag the copies immediately. selectedNodeId is cleared since a
        // multi-selection has no single config-panel target.
        nodes: [
          ...state.nodes.map((n) => (n.selected ? withNodeFields(n, { selected: false }) : n)),
          ...clones,
        ],
        edges: [...state.edges, ...newEdges],
        newNodeIds: new Set([...state.newNodeIds, ...clones.map((c) => c.id)]),
        selectedNodeId: null,
        isDirty: true,
      }
    })
  },

  deleteNode: (nodeId) => {
    if (get().isReadOnly) return
    set((state) => {
      const deletedNode = state.nodes.find((n) => n.id === nodeId)
      let remainingNodes = state.nodes.filter((n) => n.id !== nodeId)

      // Deleting a group must detach its children (clear parentId + restore
      // world coords) — otherwise they keep a dangling parentId and React Flow
      // logs "parent not found" + teleports them to origin. The RF-native
      // onNodesDelete path (handleNodesDelete) already does this, but the
      // context-menu / config-panel / programmatic delete routes call
      // deleteNode directly and bypass it.
      if (deletedNode?.type === "group") {
        remainingNodes = remainingNodes.map((n) =>
          n.parentId === nodeId
            ? { ...n, parentId: undefined, position: localToWorld(n.position, deletedNode.position) }
            : n,
        )
      }

      // Clear connectedSourceId on list columns that referenced the deleted node
      remainingNodes = remainingNodes.map((n) => {
        if (n.type !== "list") return n
        const loopData = n.data
        const hasConnected = (loopData.columns ?? []).some((c) => c.connectedSourceId === nodeId)
        if (!hasConnected) return n
        const updatedColumns = (loopData.columns ?? []).map((col) =>
          col.connectedSourceId === nodeId
            ? { ...col, connectedSourceId: undefined, connectedSourceHandle: undefined }
            : col,
        )
        return patchNodeData(n, { columns: updatedColumns })
      })

      const remainingNodeIds = new Set(remainingNodes.map((n) => n.id))
      const ps = state.presentationSettings
      const updatedPs = {
        ...ps,
        ...(ps.inputItems ? { inputItems: cleanOrphanedItems(ps.inputItems, remainingNodeIds) } : {}),
        ...(ps.outputItems ? { outputItems: cleanOrphanedItems(ps.outputItems, remainingNodeIds) } : {}),
      }
      return {
        nodes: remainingNodes,
        edges: state.edges.filter(
          (e) => e.source !== nodeId && e.target !== nodeId,
        ),
        selectedNodeId:
          state.selectedNodeId === nodeId ? null : state.selectedNodeId,
        presentationSettings: updatedPs,
        isDirty: true,
      }
    })
  },

  updateEdgeData: (edgeId, data) => {
    if (get().isReadOnly) return
    set((state) => ({
      edges: state.edges.map((e) =>
        e.id === edgeId ? { ...e, data: { ...e.data, ...data } } : e
      ),
      isDirty: true,
    }))
  },

  deleteEdge: (edgeId) => {
    if (get().isReadOnly) return
    set((state) => {
      const removedEdge = state.edges.find((e) => e.id === edgeId)
      const newEdges = state.edges.filter((e) => e.id !== edgeId)

      if (!removedEdge) return { edges: newEdges, isDirty: true }

      // BOTH cleanups can apply in the same delete and they MUST compose:
      //  1. Loop-column cleanup (clears `connectedSourceId` on the column
      //     whose `_in` edge we just removed). Handle-specific — runs
      //     regardless of any parallel edges between the same node pair on
      //     OTHER handles.
      //  2. fieldMappings cleanup (strips entries whose `sourceNodeId`
      //     equals the now-disconnected source). Node-pair scoped — only
      //     runs when the (source, target) pair has no other surviving
      //     wires, since fieldMappings are keyed by sourceNodeId.
      //
      // A previous version early-returned after loop cleanup, which dropped
      // fieldMappings cleanup when both arms applied to the same node
      // (e.g. a single edge that's both the last wire AND a `_in` handle).
      // The unified body below applies both edits to a single `mutated`
      // node-data object so we touch the node at most once.
      const isLoopColumnEdge =
        removedEdge.targetHandle?.endsWith("_in") ?? false

      const stillConnected = newEdges.some(
        (e) => e.target === removedEdge.target && e.source === removedEdge.source,
      )

      // (3) Parallel-order field cleanup. combine-videos / combine-audio /
      // mix-audio / merge-video-audio / generate-image carry a parallel
      // `data.<field>Order` of source nodeIds that the runtime honors at
      // execution. When we delete an edge AND no other edge between the
      // same (source, target) survives on the same handle, the deleted
      // source's nodeId becomes a stale entry — handled gracefully at
      // runtime (skipped), but if enough entries become stale the
      // resulting ordered list may drop below the 2-entry minimum and
      // fall back to default order. Filter the nodeId out proactively.
      const targetNode = state.nodes.find((n) => n.id === removedEdge.target)
      const parallelOrderField = removedEdge.targetHandle
        ? getParallelOrderField(targetNode?.type, removedEdge.targetHandle, "target")
        : undefined
      const shouldStripParallelOrderEntry =
        parallelOrderField !== undefined && !stillConnected

      // Fast path: neither arm applies — no node mutation needed.
      if (!isLoopColumnEdge && stillConnected && !shouldStripParallelOrderEntry) {
        return { edges: newEdges, isDirty: true }
      }

      const nodes = state.nodes.map((node) => {
        if (node.id !== removedEdge.target) return node

        let mutated: typeof node.data | null = null

        // (1) List column cleanup — unconditional when this is an `_in` edge.
        if (node.type === "list" && isLoopColumnEdge && removedEdge.targetHandle) {
          const loopData = node.data
          const baseHandleId = loopColBaseHandle(removedEdge.targetHandle)
          const updatedColumns = (loopData.columns ?? []).map((col) =>
            col.handleId === baseHandleId
              ? { ...col, connectedSourceId: undefined, connectedSourceHandle: undefined }
              : col,
          )
          mutated = { ...node.data, columns: updatedColumns } as SceneNodeData
        }

        // (2) fieldMappings cleanup — only when the node pair is fully
        // disconnected (no parallel wires remain). Reads from `mutated`
        // if loop cleanup already ran so the two edits compose.
        if (!stillConnected) {
          const nodeData = (mutated ?? node.data) as Record<string, unknown>
          const fieldMappings = (nodeData.fieldMappings ?? {}) as Record<string, { sourceNodeId: string }>
          if (Object.keys(fieldMappings).length > 0) {
            const cleanedMappings = Object.fromEntries(
              Object.entries(fieldMappings).filter(([, v]) => v.sourceNodeId !== removedEdge.source)
            )
            mutated = { ...nodeData, fieldMappings: cleanedMappings } as SceneNodeData
          }
        }

        // (3) Parallel-order entry strip — array is sourceNodeId[]; drop
        // the deleted edge's source from it. Preserves the relative order
        // of surviving entries (unlike reorderHandleEdges which clears
        // the whole field because edge-array order becomes authoritative).
        if (shouldStripParallelOrderEntry && parallelOrderField) {
          const nodeData = (mutated ?? node.data) as Record<string, unknown>
          const existingOrder = nodeData[parallelOrderField]
          if (Array.isArray(existingOrder)) {
            const filtered = (existingOrder as string[]).filter((id) => id !== removedEdge.source)
            if (filtered.length !== existingOrder.length) {
              mutated = { ...nodeData, [parallelOrderField]: filtered } as SceneNodeData
            }
          }
        }

        return mutated ? withNodeData(node, mutated) : node
      })

      return { nodes, edges: newEdges, isDirty: true }
    })
  },

  selectNode: (nodeId) =>
    set((state) => {
      if (nodeId === null) {
        // Deselect all and clear focused tracking
        const anySelected = state.nodes.some((n) => n.selected)
        return {
          selectedNodeId: null,
          ...focusPatch(state, null),
          ...(anySelected ? { nodes: state.nodes.map((n) => n.selected ? { ...n, selected: false } : n) } : {}),
        }
      }

      const target = state.nodes.find((n) => n.id === nodeId)
      if (target?.selected) {
        // Target already selected. When called from React Flow's
        // onNodesChange handler, the batch already deselected siblings, so
        // a scalar-id sync is enough (fast path). But for programmatic
        // callers (openPickerForNode, scripts, future entry points) that
        // bypass React Flow's selection batching, sibling nodes may still
        // carry `selected: true` from a prior shift-multi-select.
        // selectNode's contract is "select THIS node, deselect all others"
        // — so when other nodes are still selected, we have to clear them
        // even on the already-selected branch.
        const othersSelected = state.nodes.some((n) => n.id !== nodeId && n.selected)
        if (!othersSelected) return { selectedNodeId: nodeId, ...focusPatch(state, nodeId) }
        return {
          selectedNodeId: nodeId,
          ...focusPatch(state, nodeId),
          nodes: state.nodes.map((n) => (n.id === nodeId ? n : n.selected ? { ...n, selected: false } : n)),
        }
      }

      // Target not yet selected (e.g. stopPropagation prevented React Flow) — select it, deselect others
      return {
        selectedNodeId: nodeId,
        ...focusPatch(state, nodeId),
        nodes: state.nodes.map((n) => ({
          ...n,
          selected: n.id === nodeId,
        })),
      }
    }),

  focusNodeOnCanvas: (nodeId) =>
    set((state) => ({
      ...focusPatch(state, nodeId),
      nodes: state.nodes.map((n) =>
        n.selected === (n.id === nodeId) ? n : { ...n, selected: n.id === nodeId },
      ),
    })),

  setUserPromptTemplates: (templates) => set({ userPromptTemplates: templates }),

  setUserTextTemplates: (templates) => set({ userTextTemplates: templates }),

  setFlowPromptTemplates: (templates) => {
    if (get().isReadOnly) return
    set({ flowPromptTemplates: templates, isDirty: true })
  },

  loadWorkflow: (id, name, loadedNodes, edges, characterDefinitions, flowPromptTemplates, presentationSettings, viewport, storedSettings) => {
    // A saved graph as a plain run reads it (the shared funnel, no overrides):
    // a run-only field saved before it was stripped on save (a use-case node's
    // continuation) is stale, so the editor's estimates and preview gate never
    // read one — as the server's engine drops it.
    // A stored reference task type no model its node runs lists (one stored
    // before every write held the rule) is removed too — the rule every
    // workflow write runs (`withListedReferenceTaskTypes`) — so it can never
    // come back on a later switch to Seedance 2.5. In memory here; the load
    // writes it back (use-workflow-persistence), never on a read-only document.
    // First of all, on the graph as stored: a node saved on a retired video
    // model, or a VEO Extend node on a retired tier, remembers it in its own
    // data (`__retiredChoices`), before any migration below gives it what it
    // runs as (Generate Video's already does); the migrations spread a node's
    // data, so the memory rides through.
    // The note under its model reads it, and the first ordinary save stores it.
    const nodes = withListedReferenceTaskTypes(withRunOverrides(rememberRetiredChoices(loadedNodes), undefined))
    // What was set in an unsaved workflow's trigger panels never carries over.
    discardUnsavedAccountTriggerIntents()
    // Node ids name other nodes in another workflow.
    forgetNewNodesAwaitingAvailability()
    nextNodeId =
      nodes.reduce((max, n) => {
        const num = parseInt(n.id.replace("node_", ""), 10)
        return isNaN(num) ? max : Math.max(max, num)
      }, 0) + 1

    // Retired image node types (edit-image, image-to-image) load as the node that runs them.
    const migratedImageNodes = migrateRetiredImageNodes(nodes)

    // Clean up stale loop expansion artifacts.
    const cleaned = filterCloneNodes(migratedImageNodes, edges)
    const cleanedNodes = cleaned.nodes
    // Also drop edges referencing nodes that no longer exist
    const cleanedNodeIds = new Set(cleanedNodes.map((n) => n.id))
    const cleanedEdges = cleaned.edges.filter((e) => cleanedNodeIds.has(e.source) && cleanedNodeIds.has(e.target))

    // Migrate legacy "in" target handles on list nodes (incl. loop-origin
    // migrated nodes) to per-column handles
    // pre-migration block: runs BEFORE migrateListLoopNodes, so must still recognize the legacy "loop" type
    const loopNodeMap = new Map(
      cleanedNodes.filter((n) => isNodeOf(n, "loop", "list")).map((n) => [n.id, n])
    )
    let migratedNodes = cleanedNodes
    let migratedEdges = cleanedEdges

    for (const [loopId, loopNode] of loopNodeMap) {
      const inEdges = migratedEdges.filter((e) => e.target === loopId && e.targetHandle === "in")
      if (inEdges.length === 0) continue

      const loopData = loopNode.data
      const cols = loopData.columns ?? []

      if (cols.length > 0) {
        // Rewire to first column's target handle
        const firstCol = cols[0]
        migratedEdges = migratedEdges.map((e) =>
          e.target === loopId && e.targetHandle === "in"
            ? { ...e, targetHandle: loopColInputHandle(firstCol.handleId) }
            : e,
        )
        // Set connectedSourceId on first column
        const sourceId = inEdges[0].source
        const sourceHandle = inEdges[0].sourceHandle
        const updatedCols = cols.map((c, i) =>
          i === 0 ? { ...c, connectedSourceId: sourceId, connectedSourceHandle: sourceHandle ?? undefined } : c,
        )
        migratedNodes = migratedNodes.map((n) =>
          n.id === loopId && (n.type === "list" || n.type === "loop") ? patchNodeData(n, { columns: updatedCols }) : n,
        )
      } else {
        // No columns — just drop the "in" edges
        migratedEdges = migratedEdges.filter((e) => !(e.target === loopId && e.targetHandle === "in"))
      }
    }

    // Validate: drop edges with stale loop column handles
    migratedEdges = migratedEdges.filter((e) => {
      const targetLoop = loopNodeMap.get(e.target)
      if (targetLoop && e.targetHandle?.startsWith("col_") && e.targetHandle !== LOOP_COL_ADD_HANDLE) {
        const baseHandle = loopColBaseHandle(e.targetHandle)
        const cols = (targetLoop.data.columns ?? [])
        return cols.some((c) => c.handleId === baseHandle)
      }
      const sourceLoop = loopNodeMap.get(e.source)
      if (sourceLoop && e.sourceHandle?.startsWith("col_")) {
        const cols = (sourceLoop.data.columns ?? [])
        return cols.some((c) => c.handleId === e.sourceHandle)
      }
      return true
    })

    // Migrate legacy trim-video silent-video sidecar handle: rewrite edges
    // sourcing from "silent-video" to the main "video-out" handle and flip
    // outputSilentVideo on the source node so the main output is silent.
    const trimVideoIdsWithSilentEdge = new Set<string>()
    migratedEdges = migratedEdges.map((e) => {
      if (e.sourceHandle !== "silent-video") return e
      const src = migratedNodes.find((n) => n.id === e.source)
      if (src?.type !== "trim-video") return e
      trimVideoIdsWithSilentEdge.add(e.source)
      return { ...e, sourceHandle: "video-out" }
    })
    if (trimVideoIdsWithSilentEdge.size > 0) {
      migratedNodes = migratedNodes.map((n) =>
        trimVideoIdsWithSilentEdge.has(n.id) && n.type === "trim-video"
          ? patchNodeData(n, { outputSilentVideo: true })
          : n,
      )
    }

    // Migrate legacy ImageToVideoData.autoLoopTrim → loopTrim shape.
    // autoLoopTrim was a VEO-3.1-only boolean; loopTrim is a generic config
    // shape. Default-on for legacy nodes maps to framesToTest=8 (matches the
    // old fixed 8-frame behavior). New users get the new default of 16.
    migratedNodes = migratedNodes.map((n) => {
      if (n.type !== "image-to-video") return n
      const data = n.data as Record<string, unknown>
      if (!("autoLoopTrim" in data)) return n
      // From here: autoLoopTrim present. If loopTrim ALSO present, prefer
      // loopTrim and just drop the orphan autoLoopTrim field. Otherwise
      // synthesize a loopTrim from the boolean.
      const wasOn = data.autoLoopTrim !== false
      const existingLoopTrim = data.loopTrim as
        | { enabled: boolean; framesToTest?: number; quality?: "lossless" | "precise" }
        | undefined
      const newData = { ...n.data } as Record<string, unknown>
      delete newData.autoLoopTrim
      newData.loopTrim = existingLoopTrim ?? (wasOn
        ? { enabled: true, framesToTest: 8, quality: "precise" as const }
        : { enabled: false })
      return { ...n, data: newData as typeof n.data }
    })

    // Migrate legacy ai-writer ("AI Agent") → llm-chat ("Generate Text").
    // One-way, non-destructive. ai-writer defaulted to claude-sonnet-4.6 while
    // llm-chat defaults to gemini-flash, so the effective model is preserved
    // (fallback to claude-sonnet-4.6 when no explicit llmModel was saved) — a
    // migrated node must NOT silently switch to a cheaper/different model. The
    // deprecated `provider`/`model` fields are dropped. ai-writer's text input
    // handle was "in"; llm-chat's is "prompt", so edges targeting a migrated
    // node's "in" handle are remapped. The output handle is "text" on both, so
    // no source-handle remap is needed. templateId/generatedItems/
    // createdNodeIds/generatedResults carry over via the data spread.
    const aiWriterIds = new Set(migratedNodes.filter((n) => (n.type as string) === "ai-writer").map((n) => n.id))
    if (aiWriterIds.size > 0) {
      migratedNodes = migratedNodes.map((n) => {
        if ((n.type as string) !== "ai-writer") return n
        const data = n.data as Record<string, unknown>
        const newData = { ...data } as Record<string, unknown>
        newData.llmModel = (data.llmModel as string | undefined) ?? "claude-sonnet-4.6"
        delete newData.provider
        delete newData.model
        // ai-writer's data, carried over as saved: a node of any type until it
        // is read as llm-chat's (SceneNodeType, not "llm-chat").
        return createWorkflowNode<SceneNodeType>("llm-chat", newData, n)
      })
      migratedEdges = migratedEdges.map((e) =>
        aiWriterIds.has(e.target) && e.targetHandle === "in" ? { ...e, targetHandle: "prompt" } : e,
      )
    }

    // ============================================================
    // Migration ordering invariant: type renames MUST run before any
    // migration that reads `node.type`. The picker null-sourceHandle
    // backfill below reads node.type to dispatch to
    // `getPickerDefaultSourceHandle`, so it MUST run AFTER:
    //   1. ai-writer → llm-chat (type rename, ~L1631 above)
    //   2. Image-to-video field renames (data-only, no type read)
    //   3. Generate Image handles v2 (edge-only, but reads node.type for
    //      source classification — runs AFTER the picker backfill below
    //      because its picker classification relies on the backfilled
    //      sourceHandle).
    // Do not reorder this block without auditing the chain. Keep these
    // comments here next to the migration that depends on the ordering.
    // ============================================================
    //
    // Migrate legacy null/undefined sourceHandle on picker outputs.
    // Before typed source pips landed, picker nodes (tone, mood, lens,
    // text-prompt, etc.) rendered an unidentified <Handle> — outgoing
    // edges saved with `sourceHandle = null`. After the typed-pip
    // migration the source is identified by an explicit handleId
    // (`"prompt"` for text-prompt, `"tone"` for tone, `"out"` for most
    // other pickers — see `getPickerDefaultSourceHandle`).
    //
    // The shared `useHandleConnections` hook does a strict handleId
    // match, so a legacy null-sourceHandle edge would render on the
    // canvas but be INVISIBLE to the popover's connected-rows list
    // (uncleanable via the row's Disconnect button). Backfill the
    // handle id here so every downstream consumer sees a uniform shape.
    //
    // The popover dedup (handle-popover.tsx) keeps a wildcard match for
    // null as a safety net in case any path reaches it before the
    // migration runs.
    //
    // Uses the shared `migratePickerSourceHandle` util — same backfill
    // logic runs in `duplicateNodes` so Ctrl+D doesn't silently
    // re-introduce null-sourceHandle edges that the load-time pass
    // would have cleaned up.
    {
      const nodeTypeById = new Map(migratedNodes.map((n) => [n.id, n.type ?? ""]))
      const lookup = (id: string): string | undefined => nodeTypeById.get(id)
      migratedEdges = migratedEdges.map((e) => migratePickerSourceHandle(e, lookup))
    }

    // Migrate Generate Image handles v2: re-route legacy `in` / `cinematography`
    // / null edges to the new typed handles (`prompt`, `references`, `subjects`,
    // `style`). Zero runtime behavior change — backend resolver classifies by
    // source type regardless of handle ID.
    {
      const result = migrateGenerateImageHandles(migratedNodes, migratedEdges)
      migratedEdges = result.edges
      if (result.pickerEdgesMigrated > 0) {
        try {
          const shown = typeof window !== "undefined" && window.localStorage.getItem("genimg-handles-v2-picker-toast")
          if (!shown) {
            void import("sonner").then(({ toast }) => {
              toast.info(tx("toastMsg.generateImagePickerHandlesSplit"), {
                description: tx("toastMsg.pickersNowRouteByFamily"),
                duration: 12000,
              })
            }).catch(() => {})
            window.localStorage.setItem("genimg-handles-v2-picker-toast", "1")
          }
        } catch { /* SSR or localStorage unavailable — silently skip */ }
      }
    }

    // Migrate image-to-video + text-to-video → generate-video (Task 4.2).
    // One-way, idempotent: renames node.type, normalizes legacy data fields
    // (connectedRefImageOrder, seedance2InputMode, kling3Mode/Sound), and
    // renames target handle ids (references / in / etc → imageReferences /
    // prompt / etc). Runs AFTER migrateGenerateImageHandles so its edge
    // updates compose on top of the image-handle migration result.
    {
      const result = migrateGenerateVideoNodes(migratedNodes, migratedEdges)
      migratedNodes = result.nodes
      migratedEdges = result.edges
    }
    // A retired video model (Seedance 1.5) loads as the model it runs as, and a
    // VEO Extend node's retired tier (fast, quality) as Lite, the tier it runs as.
    migratedNodes = migrateRetiredVeoExtendTiers(migrateRetiredVideoProviders(migratedNodes))
    // Generate Video's retired "Audio" input loads as what it did: a Merge
    // Video & Audio node after the clip (LTX 2.3 Pro: its Audio Refs).
    {
      const result = migrateGenerateVideoAudioInput(migratedNodes, migratedEdges)
      migratedNodes = result.nodes
      migratedEdges = result.edges
    }

    // Unify legacy `loop` ("Table") nodes into the canonical `list` type and
    // normalize legacy `items` strings. Idempotent; edges unchanged.
    {
      const result = migrateListLoopNodes(migratedNodes, migratedEdges)
      migratedNodes = result.nodes
      migratedEdges = result.edges
    }

    // Relocate legacy Person values onto the post-split facial-geometry fields
    // (eyeShape → eyelidType/canthalTilt/eyeSpacing; lips → lipFullness/lipShape).
    // UI hygiene only — prompt output is identical pre/post (id-based hints).
    migratedNodes = migratePersonNodes(migratedNodes)

    // Multi-picker era: flat person JSON → { person: … }; drop dead targetPicker.
    migratedNodes = migrateDescribeToPickerNodes(migratedNodes)

    // Migrate legacy audio/text output handle ids to the normalized
    // single-word form, AND rewrite target ids for audio nodes whose
    // primary input was the overloaded `in`. Idempotent. Runs after the
    // generate-video pass so its edge updates compose on top.
    //
    // Source rewrites are gated on the SOURCE node's type so we don't
    // rewrite ids for nodes whose execution-graph reader still expects the
    // legacy id. Target rewrites are gated on the TARGET node's type so
    // renaming an unrelated future node's `in` handle never collides with
    // this pass.
    //
    // NOTE: the ffmpeg-overlapping nodes (merge-video-audio, mix-audio,
    // combine-audio, adjust-volume, trim-video, …) keep their `in` target and
    // their `video-out` / `audio-out` pips from the #2809 ffmpeg migration
    // (trim-audio keeps its `in` and renders `audio`).
    // Never alias THOSE ids away — that would rewrite a live edge a second
    // time. Their table entries (#1877) only move the id the definitions used
    // to declare (`video` / `audio`) onto the pip that draws.
    {
      // The two alias tables AND the classifiers that follow them live in
      // @nodaro/shared (handle-aliases.ts): the server rewires an MCP-written
      // edge with the SAME rules, so the two readers cannot drift.
      const SOURCE_REWRITES_BY_TYPE = LEGACY_SOURCE_HANDLE_ALIASES
      const TARGET_REWRITES = LEGACY_TARGET_HANDLE_ALIASES
      const nodeTypeById = new Map(migratedNodes.map((n) => [n.id, n.type ?? ""]))
      migratedEdges = migratedEdges.map((e) => {
        let next = e
        const sourceType = nodeTypeById.get(e.source) ?? ""
        const sourceRewrites = SOURCE_REWRITES_BY_TYPE[sourceType]
        if (sourceRewrites) {
          const sh = next.sourceHandle ?? ""
          const newSh = sourceRewrites[sh]
          if (newSh) next = { ...next, sourceHandle: newSh }
        }
        // A declared-only id on a node whose component still renders another
        // pip (the burn-down table, RENDERED_OUTPUT_HANDLES): the pip that
        // draws — the same move the server makes when it writes such an edge.
        const renderedPip = renderedSourceHandle(sourceType, next.sourceHandle, NODE_DEF_MAP.get(sourceType)?.outputs)
        if (renderedPip) next = { ...next, sourceHandle: renderedPip }
        const targetType = nodeTypeById.get(e.target) ?? ""
        const targetRewrites = TARGET_REWRITES[targetType]
        if (targetRewrites) {
          const th = next.targetHandle ?? ""
          const newTh = targetRewrites[th]
          if (newTh) next = { ...next, targetHandle: newTh }
        }
        // The classifiers that follow the table — suno-voice → `voice`, a Suno
        // continuation node's `in` → audio / prompt, motion-transfer /
        // video-to-video / extend-video `video` by source type, a dual-mode
        // revoice node's `in` by source lane — from the shared rule. The source
        // is judged by what its pip emits (an output pip that is a plain medium,
        // UGC Creator's `image`, counts as one), as the server's normalizer does.
        const classified = classifyLegacyTargetHandle(targetType, next.targetHandle, outputPipSourceType(sourceType, next.sourceHandle), e.targetHandle)
        if (classified !== next.targetHandle) next = { ...next, targetHandle: classified }
        return next
      })
    }

    // Migrate legacy CharacterNodeData:
    //  - Backfill the Phase-1 Character Studio fields (motions / motionStatus /
    //    voice / personality) on character nodes saved before they existed.
    //  - One-way, non-destructive migration of the deprecated `customVariations`
    //    array into `expressions`: each `{ prompt, url }` whose url is not
    //    already an expression becomes `{ name: prompt.substring(0,50), url }`,
    //    then `customVariations` is emptied. The field itself stays for compat.
    migratedNodes = migratedNodes.map((n) => {
      if (n.type !== "character") return n
      const data = n.data as Record<string, unknown>
      const newData = { ...data } as Record<string, unknown>
      newData.motions = (data.motions as unknown[] | undefined) ?? []
      newData.motionStatus = (data.motionStatus as string | undefined) ?? "idle"
      newData.voice = (data.voice as unknown) ?? null
      newData.personality = (data.personality as unknown) ?? null
      const cv = (data.customVariations ?? []) as Array<{ prompt: string; url: string }>
      if (cv.length > 0) {
        const existing = (data.expressions ?? []) as Array<{ name: string; url: string }>
        const existingUrls = new Set(existing.map((e) => e.url))
        const migrated = cv
          .filter((item) => !existingUrls.has(item.url))
          .map((item) => ({ name: item.prompt.substring(0, 50), url: item.url }))
        newData.expressions = [...existing, ...migrated]
        newData.customVariations = []
      }
      return { ...n, data: newData as typeof n.data }
    })

    // Migrate legacy LocationNodeData:
    //  - Backfill the Phase-2 Location Studio fields (lighting / lightingStatus
    //    / seasons / seasonsStatus / atmosphereMotions / atmosphereStatus /
    //    referencePhotos / canonicalDescription / styleLock) on location nodes
    //    saved before they existed.
    //  - One-way, non-destructive migration of the deprecated `customVariations`
    //    array into `angles`: each `{ prompt, url }` whose url is not already
    //    an angle becomes `{ name: prompt.substring(0,50), url }`, then
    //    `customVariations` is emptied. The field itself stays for compat.
    //  - In-store only — never written back to the DB (the locations table
    //    already has its own canonical columns).
    migratedNodes = migratedNodes.map((n) => {
      if (n.type !== "location") return n
      const data = n.data as Record<string, unknown>
      const newData = { ...data } as Record<string, unknown>
      newData.lighting = (data.lighting as unknown[] | undefined) ?? []
      newData.lightingStatus = (data.lightingStatus as string | undefined) ?? "idle"
      newData.seasons = (data.seasons as unknown[] | undefined) ?? []
      newData.seasonsStatus = (data.seasonsStatus as string | undefined) ?? "idle"
      newData.atmosphereMotions = (data.atmosphereMotions as unknown[] | undefined) ?? []
      newData.atmosphereStatus = (data.atmosphereStatus as string | undefined) ?? "idle"
      newData.referencePhotos = (data.referencePhotos as unknown[] | undefined) ?? []
      newData.canonicalDescription = (data.canonicalDescription as string | undefined) ?? ""
      newData.styleLock = (data.styleLock as boolean | undefined) ?? true
      const cv = (data.customVariations ?? []) as Array<{ prompt: string; url: string }>
      if (cv.length > 0) {
        const existing = (data.angles ?? []) as Array<{ name: string; url: string }>
        const existingUrls = new Set(existing.map((e) => e.url))
        const migrated = cv
          .filter((item) => !existingUrls.has(item.url))
          .map((item) => ({ name: item.prompt.substring(0, 50), url: item.url }))
        newData.angles = [...existing, ...migrated]
        newData.customVariations = []
      }
      return { ...n, data: newData as typeof n.data }
    })

    // Migrate legacy ObjectNodeData (spec Pass 12 F-97 + Pass 6 F-74):
    //  - Backfill the Phase-A Object Studio fields (motionClips / motionStatus
    //    / referencePhotos / canonicalDescription / styleLock) on object
    //    nodes saved before they existed.
    //  - One-way breadcrumb of the deprecated *Id picker fields (animalId /
    //    vehicleId / furnitureId / weaponId) into legacyPickerSelection.
    //    Original *Id fields cleared from data once migrated. Studio
    //    Appearance tab shows a banner until the user wires a picker node OR
    //    dismisses (sets legacyPickerSelection to null).
    //  - Re-migration prevention: the breadcrumb check uses
    //    `legacyPickerSelection === undefined` (NOT `!legacyPickerSelection`)
    //    so an explicit null (user dismissed the banner) is preserved across
    //    loads. A `null` value means "user opted out"; re-migrating would
    //    resurrect a dismissed banner.
    //  - In-store only — workflow JSON carries legacyPickerSelection forward;
    //    the objects DB table has its own canonical columns (DB schema
    //    unaffected by this migration).
    migratedNodes = migratedNodes.map((n) => {
      if (n.type !== "object") return n
      const data = n.data as Record<string, unknown>
      const newData = { ...data } as Record<string, unknown>
      // Field backfill — mirror location's 9-field pattern, scoped to the
      // 5 fields Phase A added to ObjectNodeData.
      newData.motionClips = (data.motionClips as unknown[] | undefined) ?? []
      newData.motionStatus = (data.motionStatus as string | undefined) ?? "idle"
      newData.referencePhotos = (data.referencePhotos as unknown[] | undefined) ?? []
      newData.canonicalDescription = (data.canonicalDescription as string | undefined) ?? ""
      newData.styleLock = (data.styleLock as boolean | undefined) ?? true
      // legacyPickerSelection breadcrumb — first-pass-only, gated on:
      //   1. Field not already set (undefined). `null` is "user dismissed".
      //   2. *Id field non-empty AND matching category.
      if (newData.legacyPickerSelection === undefined) {
        if (data.animalId && data.category === "animal") {
          newData.legacyPickerSelection = { kind: "animal", id: data.animalId as string }
        } else if (data.vehicleId && data.category === "vehicle") {
          newData.legacyPickerSelection = { kind: "vehicle", id: data.vehicleId as string }
        } else if (data.furnitureId && data.category === "furniture") {
          newData.legacyPickerSelection = { kind: "furniture", id: data.furnitureId as string }
        } else if (data.weaponId && data.category === "weapon") {
          newData.legacyPickerSelection = { kind: "weapon", id: data.weaponId as string }
        }
        // Clear *Id fields once migrated so they don't get re-detected later.
        if (newData.legacyPickerSelection !== undefined) {
          newData.animalId = undefined
          newData.vehicleId = undefined
          newData.furnitureId = undefined
          newData.weaponId = undefined
        }
      }
      return { ...n, data: newData as typeof n.data }
    })

    // Strip fixed width from teleport nodes so they auto-size
    migratedNodes = migratedNodes.map((n) =>
      (n.type === "teleport-send" || n.type === "teleport-receive") && n.width
        ? { ...n, width: undefined }
        : n
    )

    // Heal persisted ordering: a group node saved AFTER its children (the order
    // produced when a group is drawn around existing nodes) makes React Flow
    // render the children at ~origin. Reorder parent-first so the store's
    // source of truth — and the next save — is correct.
    migratedNodes = orderNodesParentFirst(migratedNodes)

    // Guarantee every node has a position — Studio exports omit it and React
    // Flow crashes reading node.position.x. Flag for a one-shot auto-layout.
    const positioned = ensureNodePositions(migratedNodes)
    migratedNodes = positioned.nodes

    set((state) => ({
      workflowId: id,
      workflowName: name,
      nodes: migratedNodes,
      edges: migratedEdges,
      lastSavedSnapshot: {
        nodes: migratedNodes,
        edges: migratedEdges,
        name,
        characterDefinitions: characterDefinitions ?? [],
        flowPromptTemplates: flowPromptTemplates ?? {},
        presentationSettings: presentationSettings ?? DEFAULT_PRESENTATION_SETTINGS,
        savedViewport: viewport ?? null,
        storedSettings: storedSettings ?? {},
      },
      selectedNodeId: null,
      isDirty: false,
      isReadOnly: false,
      readOnlyReason: null,
      runBlockedReason: null,
      saveRefusedFor: null,
      needsAutoLayout: positioned.filledCount > 0,
      loadGeneration: state.loadGeneration + 1,
      openGeneration: state.openGeneration + 1,
      // A swap's id moves belong to the graph they were made on.
      nodeIdMoves: [],
      saveStatus: "idle" as SaveStatus,
      saveError: null,
      loadedUpdatedAt: null,
      loadedVersion: null,
      loadedAccess: null,
      remoteUpdatedAt: null,
      characterDefinitions: characterDefinitions ?? [],
      flowPromptTemplates: flowPromptTemplates ?? {},
      presentationSettings: presentationSettings ?? DEFAULT_PRESENTATION_SETTINGS,
      savedViewport: viewport ?? null,
    }))
  },

  isWorkflowLoading: false,
  setIsWorkflowLoading: (loading) => set({ isWorkflowLoading: loading }),

  clearWorkflow: () => {
    discardUnsavedAccountTriggerIntents()
    forgetNewNodesAwaitingAvailability()
    nextNodeId = 1
    set((state) => ({
      workflowId: null,
      workflowName: "Untitled Workflow",
      nodes: [],
      edges: [],
      selectedNodeId: null,
      isDirty: false,
      loadGeneration: state.loadGeneration + 1,
      openGeneration: state.openGeneration + 1,
      // A swap's id moves belong to the graph they were made on.
      nodeIdMoves: [],
      saveStatus: "idle" as SaveStatus,
      saveError: null,
      loadedUpdatedAt: null,
      loadedVersion: null,
      loadedAccess: null,
      lastSavedSnapshot: null,
      remoteUpdatedAt: null,
      characterDefinitions: [],
      flowPromptTemplates: {},
      presentationSettings: DEFAULT_PRESENTATION_SETTINGS,
    }))
  },

  markClean: () => set({ isDirty: false }),

  setSaveStatus: (status, error = null) => set({ saveStatus: status, saveError: error }),

  setLoadedUpdatedAt: (updatedAt) => set({ loadedUpdatedAt: updatedAt }),

  setLoadedVersion: (version) => set({ loadedVersion: version }),

  setRemoteUpdatedAt: (updatedAt) => set({ remoteUpdatedAt: updatedAt }),

  applySaveSuccess: (updatedAt, version, snapshot, dirtyEpoch) =>
    set((state) => ({
      loadedUpdatedAt: updatedAt,
      // Only advance when the caller actually has the new version — an
      // `undefined` (older callers/tests) must not wipe a known token.
      ...(version !== undefined ? { loadedVersion: version } : {}),
      ...(snapshot !== undefined ? { lastSavedSnapshot: snapshot } : {}),
      remoteUpdatedAt: null,
      // Clean only if nothing was edited while the save was in flight: the
      // caller passes the epoch it read the graph at, and any edit since has
      // advanced `state.dirtyEpoch`. Those edits were never sent — staying
      // dirty is what makes the next autosave carry them, instead of the
      // canvas showing "Saved" over work that exists only in this tab.
      isDirty: dirtyEpoch !== undefined && dirtyEpoch !== state.dirtyEpoch ? state.isDirty : false,
      saveStatus: "saved" as SaveStatus,
      saveError: null,
    })),

  reconcileFromRemote: ({ nodes: remoteNodes, edges, updatedAt, version, settings }) => {
    // The saved graph as a plain run reads it, as on a load (`loadWorkflow`),
    // stored reference task types held to the node's models included.
    const nodes = withListedReferenceTaskTypes(withRunOverrides(remoteNodes, undefined))
    // Never adopt a snapshot that is not newer than what this tab already
    // holds. A late realtime echo of this tab's OWN older save would
    // otherwise rewind the canvas and `loadedVersion` — the next save then
    // sends a stale CAS token and fails as "updated on another device".
    // Guarded only when both sides carry a version; versionless callers
    // keep the unconditional adopt.
    const knownVersion = get().loadedVersion
    if (typeof version === "number" && typeof knownVersion === "number" && version <= knownVersion) return
    // Unify legacy `loop` ("Table") nodes into the canonical `list` type and
    // normalize legacy `items` strings, exactly as `loadWorkflow` does — a raw
    // `loop` node arriving via realtime would otherwise be mishandled by the
    // now-`list`-only type-sets until a full reload. Idempotent; null/empty-safe.
    // A node the remote graph stores on a retired video model (or VEO Extend
    // tier) remembers it first, as `loadWorkflow` does; one already remembering
    // keeps it.
    const migrated = migrateListLoopNodes(migrateRetiredVeoExtendTiers(migrateRetiredVideoProviders(migrateRetiredImageNodes(rememberRetiredChoices(nodes)))), edges)
    // Defense-in-depth: a realtime snapshot (e.g. a Studio write) can carry
    // positionless nodes just like a fresh load. Guarantee finite positions
    // so React Flow doesn't crash reading node.position.x on adoption.
    const orderedNodes = ensureNodePositions(orderNodesParentFirst(migrated.nodes)).nodes
    const migratedEdges = migrated.edges
    set((state) => {
      // `WorkflowState`'s fields are `readonly` for consumers, but
      // Zustand's `set` accepts a partial-state object — collect the
      // patch in a plain record and cast on return.
      const next: Record<string, unknown> = {
        nodes: orderedNodes,
        edges: migratedEdges,
        isDirty: false,
        loadedUpdatedAt: updatedAt,
        ...(version !== undefined ? { loadedVersion: version } : {}),
        remoteUpdatedAt: null,
        loadGeneration: state.loadGeneration + 1,
        // A swap's id moves belong to the graph they were made on.
        nodeIdMoves: [],
      }
      // The adopted remote graph becomes the next delta base. Meta fields
      // mirror what this reconcile leaves in the store (settings fields are
      // overwritten below when present on the broadcast). The stored settings
      // column is the broadcast's whole column: the version moved with it, so
      // a full save pinned to that version must write what the row holds now
      // (an assistant's conversation record that moved on, Studio's document)
      // — a broadcast without the column keeps the one this tab holds.
      const broadcastSettings =
        settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : null
      next.lastSavedSnapshot = {
        nodes: orderedNodes,
        edges: migratedEdges,
        name: state.workflowName,
        characterDefinitions: state.characterDefinitions,
        flowPromptTemplates: state.flowPromptTemplates,
        presentationSettings: state.presentationSettings,
        savedViewport: state.savedViewport,
        storedSettings: broadcastSettings ?? state.lastSavedSnapshot?.storedSettings ?? {},
      }

      // Clear the selection if the selected node id no longer exists
      // in the remote snapshot — otherwise the config panel renders
      // for a node that was deleted on another device.
      if (state.selectedNodeId) {
        const stillExists = orderedNodes.some((n) => n.id === state.selectedNodeId)
        if (!stillExists) next.selectedNodeId = null
      }

      // Apply persisted settings fields. Tab-local fields (viewport)
      // are intentionally NOT reconciled — each tab keeps its own
      // pan/zoom. Missing fields are left unchanged on this tab.
      // `typeof === "object"` matches arrays too, so each non-array
      // field also rejects arrays explicitly — without that, a payload
      // shaped `{ flowPromptTemplates: [] }` would be cast to
      // `Record<string, string>` and silently overwrite the store.
      if (settings && typeof settings === "object" && !Array.isArray(settings)) {
        const cd = (settings as Record<string, unknown>).characterDefinitions
        if (Array.isArray(cd)) next.characterDefinitions = cd as CharacterDefinition[]
        const ft = (settings as Record<string, unknown>).flowPromptTemplates
        if (ft && typeof ft === "object" && !Array.isArray(ft)) {
          next.flowPromptTemplates = ft as Record<string, string>
        }
        const ps = (settings as Record<string, unknown>).presentationSettings
        if (ps && typeof ps === "object" && !Array.isArray(ps)) {
          next.presentationSettings = ps as PresentationSettings
        }
      }

      return next as Partial<WorkflowState>
    })
    // A graph written without a browser in the loop (the Copilot, an MCP
    // client, an import) carries entity ids with no media on them. The run
    // engine hydrates those server-side, so the RUN is right either way — this
    // is what stops the canvas from showing an empty character card until the
    // user reloads. Only the empty ones, because this fires on every remote
    // write. Studio owns its own writes.
    if (!get().isReadOnly) refreshEntityNodes(orderedNodes, { onlyMissingMedia: true })
  },

  setVideoAutoplay: (autoplay) => {
    if (typeof window !== "undefined") localStorage.setItem("videoAutoplay", String(autoplay))
    set({ videoAutoplay: autoplay })
  },

  setInlinePromptMode: (enabled) => {
    persistInlinePromptMode(enabled)
    set({ inlinePromptMode: enabled })
  },

  // The backstop: on an install with the editor switched off (FREECUT_URL=off)
  // no surface offers "Edit video" (EditVideoButton, resolveCardActions), and
  // nothing that reaches this anyway opens a shell around a frame that cannot
  // load (#767).
  openFreeCut: (nodeId, videoUrl, freecutProjectUrl) => {
    if (!videoEditorOffered()) return
    set({ freecutEdit: { nodeId, videoUrl, freecutProjectUrl } })
  },
  closeFreeCut: () => set({ freecutEdit: null }),

  openImageEdit: (nodeId, imageUrl, designStateUrl) => set({ imageEdit: { nodeId, imageUrl, designStateUrl } }),
  closeImageEdit: () => set({ imageEdit: null }),

  setVariableDisplayMode: (mode) => set({ variableDisplayMode: mode }),
  setNodeDoubleClickAction: (action) => set({ nodeDoubleClickAction: action }),

  clearNewNode: (id) =>
    set((state) => {
      const next = new Set(state.newNodeIds)
      next.delete(id)
      return { newNodeIds: next }
    }),

  runSingleNode: null,
  setRunSingleNode: (fn) => set({ runSingleNode: fn }),
  runFromHere: null,
  setRunFromHere: (fn) => set({ runFromHere: fn }),
  runUpToHere: null,
  setRunUpToHere: (fn) => set({ runUpToHere: fn }),
  runSelected: null,
  setRunSelected: (fn) => set({ runSelected: fn }),
  renderFinal: null,
  setRenderFinal: (fn) => set({ renderFinal: fn }),
  renderCheck: null,
  setRenderCheck: (check) => set({ renderCheck: check }),
  openAddNodePopupForHandle: null,
  setOpenAddNodePopupForHandle: (fn) => set({ openAddNodePopupForHandle: fn }),
  onNodeCreated: null,
  setOnNodeCreated: (fn) => set({ onNodeCreated: fn }),
  hoveredEdgeId: null,
  setHoveredEdgeId: (id) => set({ hoveredEdgeId: id }),
  reorderHandleEdges: (nodeId, handleId, direction, fromIndex, toIndex) => {
    if (get().isReadOnly) return
    set((state) => {
      // Collect indices of edges connected to this handle in original
      // store order. Reorder them according to from/to; leave all other
      // edges in place.
      const matchingIndices: number[] = []
      state.edges.forEach((e, i) => {
        if (direction === "target" && e.target === nodeId && e.targetHandle === handleId) matchingIndices.push(i)
        else if (direction === "source" && e.source === nodeId && e.sourceHandle === handleId) matchingIndices.push(i)
      })
      if (fromIndex < 0 || fromIndex >= matchingIndices.length) return state
      if (toIndex < 0 || toIndex >= matchingIndices.length) return state
      if (fromIndex === toIndex) return state
      const reorderedMatching = matchingIndices.slice()
      const [moved] = reorderedMatching.splice(fromIndex, 1)
      reorderedMatching.splice(toIndex, 0, moved)
      const newEdges = state.edges.slice()
      matchingIndices.forEach((originalIdx, slot) => {
        newEdges[originalIdx] = state.edges[reorderedMatching[slot]]
      })

      // Side-effect: several consumers carry parallel "order" arrays
      // (populated by their per-node config panel's ConnectedMediaList UI)
      // that the runtime honors FIRST, ahead of edge-array order. If we
      // reorder edges without clearing the parallel array, the popover-
      // reordered sequence is silently ignored at execution. Clear the
      // relevant array so edge-array order (which we just updated)
      // becomes authoritative again.
      let newNodes = state.nodes
      const target = state.nodes.find((n) => n.id === nodeId)
      const parallelOrderField = getParallelOrderField(target?.type, handleId, direction)
      if (parallelOrderField && target) {
        const data = target.data as Record<string, unknown> | undefined
        if (data && parallelOrderField in data) {
          const next = { ...data }
          delete next[parallelOrderField]
          newNodes = state.nodes.map((n) =>
            n.id === nodeId ? withNodeData(n, next) : n,
          )
        }
      }

      return { edges: newEdges, nodes: newNodes, isDirty: true }
    })
  },
  disconnectAllHandleEdges: (nodeId, handleId, direction) => {
    if (get().isReadOnly) return
    // Batched mirror of `deleteEdge`'s per-edge cleanup. Previously this
    // called `get().deleteEdge(e.id)` in a loop — N sequential `set()`s
    // re-running React Flow's subscriptions N times per click. We replicate
    // deleteEdge's three responsibilities in ONE set:
    //   1. Filter the matching edges out of `state.edges`.
    //   2. For each removed edge, populate the target's cleanup bucket.
    //      Loop-column refs (cleared when `targetHandle.endsWith("_in")`)
    //      are ALWAYS scheduled — the column is no longer wired through
    //      that handle even if a parallel non-column wire from the same
    //      source survives. fieldMappings entries (keyed by sourceNodeId)
    //      are scheduled ONLY when the (source, target) pair is fully
    //      disconnected by the batch — otherwise a still-valid mapping
    //      would get dropped when one of several parallel wires is removed.
    //   3. Mark dirty.
    // The `stillConnected` check is computed against the FINAL newEdges
    // (not the original edges or any intermediate state), so it stays
    // consistent regardless of which edges we drop in this batch.
    set((state) => {
      const isMatch = (e: WorkflowEdge): boolean =>
        direction === "target"
          ? e.target === nodeId && e.targetHandle === handleId
          : e.source === nodeId && e.sourceHandle === handleId
      const removedEdges = state.edges.filter(isMatch)
      if (removedEdges.length === 0) return state
      const removedIds = new Set(removedEdges.map((e) => e.id))
      const newEdges = state.edges.filter((e) => !removedIds.has(e.id))

      // For each removed edge: collect loop-column cleanups unconditionally
      // (handle-specific), and source-ids for fieldMappings cleanup only
      // when the (source, target) pair is now fully disconnected.
      // Group by target so we touch each node at most once.
      //
      // Cache node-type-by-id lookup so the loop-column heuristic below
      // can gate its `_in` suffix check on the actual loop/list type
      // instead of trusting that any "_in" suffix is a loop column.
      // Without this gate, a future non-loop node that happens to expose
      // a handle id ending in "_in" (e.g., a debug "data_in" handle)
      // would have its handleId passed to loopColBaseHandle and added
      // to the wrong-type cleanup set — silent no-op today but a sharp
      // edge for the next person who defines such a handle.
      const nodeTypeById = new Map(state.nodes.map((n) => [n.id, n.type]))
      const targetCleanups = new Map<string, { sources: Set<string>; loopHandles: Set<string> }>()
      // Helper: get-or-create-and-store the cleanup bucket for `target`.
      // Only invoked from the two branches that actually have cleanup
      // work to add — keeping the create+store paired with the
      // first-write path eliminates the previous orphan-bucket pattern
      // (allocate, maybe-store) that wasted GC on benign-disconnect
      // batches where neither cleanup applied.
      const bucketFor = (target: string) => {
        let b = targetCleanups.get(target)
        if (!b) {
          b = { sources: new Set<string>(), loopHandles: new Set<string>() }
          targetCleanups.set(target, b)
        }
        return b
      }
      for (const removed of removedEdges) {
        // List column cleanup is handle-specific — schedule even if the
        // node pair survives via another (non-column) wire. Gated on the
        // target being an actual list node so the `_in` suffix
        // can't false-positive on other node types.
        if (removed.targetHandle?.endsWith("_in")) {
          const targetType = nodeTypeById.get(removed.target)
          if (targetType === "list") {
            bucketFor(removed.target).loopHandles.add(loopColBaseHandle(removed.targetHandle))
          }
        }
        // fieldMappings cleanup is node-pair scoped — only when nothing
        // else remains between this (source, target).
        const stillConnected = newEdges.some(
          (e) => e.target === removed.target && e.source === removed.source,
        )
        if (!stillConnected) {
          bucketFor(removed.target).sources.add(removed.source)
        }
      }

      // Parallel-order field cleanup — when the disconnected handle has a
      // clipOrder / trackOrder / segmentOrder / referenceImageOrder field
      // on its consumer, force the target into the cleanups map so the
      // post-loop node walk applies the field-clear branch below. Without
      // this, the early-return at targetCleanups.size === 0 would skip
      // disconnects that ONLY need parallel-order cleanup.
      if (direction === "target") {
        const targetType = nodeTypeById.get(nodeId)
        const parallelOrderField = getParallelOrderField(targetType, handleId, direction)
        if (parallelOrderField) {
          bucketFor(nodeId) // ensure cleanup pass visits this node
        }
      }

      if (targetCleanups.size === 0) {
        return { edges: newEdges, isDirty: true }
      }

      const newNodes = state.nodes.map((node) => {
        const cleanup = targetCleanups.get(node.id)
        if (!cleanup) return node

        // BOTH cleanups can apply to the same node in a mixed-batch case:
        // disconnecting a target's "in" handles strips loop column refs
        // AND fieldMappings (the latter for the non-loop handles in the
        // same batch). Track changes to a single `mutated` object so we
        // touch each field at most once and return the same node identity
        // when no cleanup applies.
        let mutated: typeof node.data | null = null

        // List column refs — clear `connectedSourceId` /
        // `connectedSourceHandle` for any column whose handle was in this
        // batch's removed _in edges.
        if (node.type === "list" && cleanup.loopHandles.size > 0) {
          const loopData = node.data
          const updatedColumns = (loopData.columns ?? []).map((col) =>
            cleanup.loopHandles.has(col.handleId)
              ? { ...col, connectedSourceId: undefined, connectedSourceHandle: undefined }
              : col,
          )
          mutated = { ...node.data, columns: updatedColumns } as SceneNodeData
        }

        // fieldMappings cleanup — strip every mapping whose sourceNodeId
        // matches one of the removed-and-now-fully-disconnected sources.
        // Reads from `mutated` if loop cleanup already ran so the two
        // edits compose without overwriting each other. Empty `sources`
        // (e.g. when only loop-column cleanup applies for this target)
        // skips this branch entirely.
        if (cleanup.sources.size > 0) {
          const nodeData = (mutated ?? node.data) as Record<string, unknown>
          const fieldMappings = (nodeData.fieldMappings ?? {}) as Record<string, { sourceNodeId: string }>
          if (Object.keys(fieldMappings).length > 0) {
            const cleanedMappings = Object.fromEntries(
              Object.entries(fieldMappings).filter(([, v]) => !cleanup.sources.has(v.sourceNodeId)),
            )
            mutated = { ...nodeData, fieldMappings: cleanedMappings } as SceneNodeData
          }
        }

        // Parallel-order field cleanup — when this disconnect targeted a
        // handle whose consumer carries a clipOrder / trackOrder /
        // segmentOrder / referenceImageOrder array, the array is now
        // entirely stale (no edges left on the handle). Clear the field
        // so the next time edges land, fresh edge-array order is
        // authoritative.
        if (direction === "target") {
          const parallelOrderField = getParallelOrderField(node.type, handleId, direction)
          if (parallelOrderField) {
            const nodeData = (mutated ?? node.data) as Record<string, unknown>
            if (parallelOrderField in nodeData) {
              const next = { ...nodeData }
              delete next[parallelOrderField]
              mutated = next as SceneNodeData
            }
          }
        }

        return mutated ? withNodeData(node, mutated) : node
      })

      return { nodes: newNodes, edges: newEdges, isDirty: true }
    })
  },
  generateSceneImage: null,
  setGenerateSceneImage: (fn) => set({ generateSceneImage: fn }),

  addCharacterDefinition: (char) => {
    if (get().isReadOnly) return
    set((state) => ({
      characterDefinitions: [...state.characterDefinitions, char],
      isDirty: true,
    }))
  },

  updateCharacterDefinition: (id, updates) => {
    if (get().isReadOnly) return
    set((state) => ({
      characterDefinitions: state.characterDefinitions.map((c) =>
        c.id === id ? { ...c, ...updates } : c
      ),
      isDirty: true,
    }))
  },

  removeCharacterDefinition: (id) => {
    if (get().isReadOnly) return
    set((state) => ({
      characterDefinitions: state.characterDefinitions.filter((c) => c.id !== id),
      isDirty: true,
    }))
  },

  toggleSkipNode: (nodeId) =>
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.id === nodeId
          ? patchNodeData(node, { skipped: !(node.data as Record<string, unknown>).skipped })
          : node,
      ),
      isDirty: true,
    })),

  skipSelectedNodes: (nodeIds) =>
    set((state) => {
      const idSet = new Set(nodeIds)
      return {
        nodes: state.nodes.map((node) =>
          idSet.has(node.id)
            ? patchNodeData(node, { skipped: true })
            : node,
        ),
        isDirty: true,
      }
    }),

  unskipSelectedNodes: (nodeIds) =>
    set((state) => {
      const idSet = new Set(nodeIds)
      return {
        nodes: state.nodes.map((node) =>
          idSet.has(node.id)
            ? patchNodeData(node, { skipped: false })
            : node,
        ),
        isDirty: true,
      }
    }),

  restoreSnapshot: (snapshot) => {
    if (get().isReadOnly) return
    // Ensure nextNodeId never goes backwards
    const maxId = snapshot.nodes.reduce((max, n) => {
      const num = parseInt(n.id.replace("node_", ""), 10)
      return isNaN(num) ? max : Math.max(max, num)
    }, 0)
    if (maxId >= nextNodeId) {
      nextNodeId = maxId + 1
    }
    // The snapshot is a graph the store already wrote, its audio lock as it
    // stood: restored as it is (no lock pass, which would read the undo
    // itself as an edit) — `rawSet`, with the dirty epoch `set` would add.
    rawSet((state) => ({
      dirtyEpoch: state.dirtyEpoch + 1,
      // A paid run's mark follows the runs this tab has out now, not the
      // snapshot: Undo neither started nor stopped one (`withLiveRunsInFlight`).
      nodes: withLiveRunsInFlight(snapshot.nodes, get().nodes),
      edges: snapshot.edges,
      characterDefinitions: snapshot.characterDefinitions,
      flowPromptTemplates: snapshot.flowPromptTemplates,
      workflowName: snapshot.workflowName,
      // A swapped node coming back (or going again) takes the app's items with it.
      presentationSettings: followNodeIdMoves(
        get().presentationSettings,
        new Set(snapshot.nodes.map((n) => n.id)),
        get().nodeIdMoves,
      ),
      isDirty: true,
    }))
  },

  editGraph: (edit) => {
    if (get().isReadOnly) return false
    let changed = false
    set((state) => {
      const next = edit({ nodes: state.nodes, edges: state.edges, presentationSettings: state.presentationSettings })
      if (!next) return {}
      changed = true
      return {
        nodes: next.nodes,
        edges: next.edges,
        ...(next.presentationSettings ? { presentationSettings: next.presentationSettings } : {}),
        ...(next.nodeIdMove ? { nodeIdMoves: [...state.nodeIdMoves, next.nodeIdMove] } : {}),
        isDirty: true,
      }
    })
    return changed
  },

  batchAddNodesAndEdges: (newNodes, newEdges) => {
    if (get().isReadOnly) return
    // Update nextNodeId to avoid collisions
    for (const n of newNodes) {
      const num = parseInt(n.id.replace("node_", ""), 10)
      if (!isNaN(num) && num >= nextNodeId) {
        nextNodeId = num + 1
      }
    }
    set((state) => ({
      nodes: [...state.nodes, ...newNodes],
      edges: [...state.edges, ...newEdges],
      newNodeIds: new Set([...state.newNodeIds, ...newNodes.map((n) => n.id)]),
      isDirty: true,
    }))
  },

  expandStoryboard: null,
  setExpandStoryboard: (fn) => set({ expandStoryboard: fn }),
  autoOpenEditorNodeId: null,
  setAutoOpenEditorNodeId: (id) => set({ autoOpenEditorNodeId: id }),
  // Phase 1B.4 — live-build pipeline lifecycle (see interface JSDoc).
  lastAddedPipelineNodeId: null,
  setLastAddedPipelineNodeId: (id) => set({ lastAddedPipelineNodeId: id }),
  activePipelineStatus: null,
  setActivePipelineStatus: (status) => set({ activePipelineStatus: status }),
  characterStudioNodeId: null,
  setCharacterStudioNodeId: (id) => set({ characterStudioNodeId: id }),
  locationStudioNodeId: null,
  setLocationStudioNodeId: (id) => set({ locationStudioNodeId: id }),
  objectStudioNodeId: null,
  setObjectStudioNodeId: (id) => set({ objectStudioNodeId: id }),
  creatureStudioNodeId: null,
  setCreatureStudioNodeId: (id) => set({ creatureStudioNodeId: id }),
  createSceneNodeFromScript: null,
  setCreateSceneNodeFromScript: (fn) => set({ createSceneNodeFromScript: fn }),
  generateCharacterAssetFn: null,
  setGenerateCharacterAssetFn: (fn) => set({ generateCharacterAssetFn: fn }),
  generateObjectAssetFn: null,
  setGenerateObjectAssetFn: (fn) => set({ generateObjectAssetFn: fn }),
  generateLocationAssetFn: null,
  setGenerateLocationAssetFn: (fn) => set({ generateLocationAssetFn: fn }),
  createNodesFromWriter: null,
  setCreateNodesFromWriter: (fn) => set({ createNodesFromWriter: fn }),
  runAllWriterImageNodes: null,
  setRunAllWriterImageNodes: (fn) => set({ runAllWriterImageNodes: fn }),

  setWorkflowThumbnail: async (url) => {
    const { workflowId } = useWorkflowStore.getState()
    if (!workflowId) return false

    // Update DB directly (thumbnail is independent of main workflow save)
    const { createClient } = await import("@/lib/supabase")
    const { error } = await createClient()
      .from("workflows")
      .update({ thumbnail_url: url })
      .eq("id", workflowId)
    const { toast } = await import("sonner")
    if (error) {
      // Said, not swallowed: the person clicked for a picture and must know
      // it did not stick.
      toast.error(tx("toastMsg.thumbnailSetFailed"))
      return false
    }
    // Also update the projects store so the card shows the thumbnail immediately
    const { useProjectsStore } = await import("@/hooks/use-projects-store")
    useProjectsStore.setState((s) => ({
      workflowMetas: s.workflowMetas.map((w) =>
        w.id === workflowId ? { ...w, thumbnailUrl: url } : w,
      ),
    }))
    toast.success(tx("toastMsg.thumbnailSet"))
    return true
  },

  updatePresentationSettings: (settings) => {
    if (get().isReadOnly) return
    set((state) => {
      const current = state.presentationSettings
      const merged = { ...current, ...settings }
      // Auto-migrate legacy string[] order to PresentationItem[] on first edit
      if (!merged.inputItems && merged.inputOrder) {
        merged.inputItems = migrateToItems(merged.inputOrder)
      }
      if (!merged.outputItems && merged.outputOrder) {
        merged.outputItems = migrateToItems(merged.outputOrder)
      }
      // Validate no nested groups (only when the incoming update touches items)
      if (settings.inputItems && merged.inputItems) {
        merged.inputItems = validateNoNestedGroups(merged.inputItems)
      }
      if (settings.outputItems && merged.outputItems) {
        merged.outputItems = validateNoNestedGroups(merged.outputItems)
      }
      return { presentationSettings: merged, isDirty: true }
    })
  },

  syncTeleporterEdges: (channel) => {
    if (get().isReadOnly) return
    set((state) => {
      const sendNode = state.nodes.find(
        (n) => n.type === "teleport-send" && (n.data as Record<string, unknown>).channel === channel
      )
      if (!sendNode) return state

      const recvNodes = state.nodes.filter(
        (n) => n.type === "teleport-receive" && (n.data as Record<string, unknown>).channel === channel
      )

      // Remove existing teleporter edges from this send
      const cleanedEdges = state.edges.filter(
        (e) => !(e.source === sendNode.id && (e.data as Record<string, unknown> | undefined)?.teleporter)
      )

      // Create new hidden edges
      const newEdges = recvNodes.map((recv) => ({
        id: `teleport_${sendNode.id}_${recv.id}`,
        source: sendNode.id,
        sourceHandle: "out",
        target: recv.id,
        targetHandle: "in",
        data: { teleporter: true },
      }))

      return { edges: [...cleanedEdges, ...newEdges], isDirty: true }
    })
  },

  replaceEdgeWithTeleporter: (edgeId) => {
    if (get().isReadOnly) return
    set((state) => {
      const edge = state.edges.find((e) => e.id === edgeId)
      if (!edge) return state
      const sourceNode = state.nodes.find((n) => n.id === edge.source)
      const targetNode = state.nodes.find((n) => n.id === edge.target)
      if (!sourceNode || !targetNode) return state

      const { channel, channelColor } = getNextChannel(state.nodes)
      // Two consecutive mints: the first advances the module counter, so the
      // second is guaranteed above the first (and both above the live max).
      const liveIds = state.nodes.map((n) => n.id)
      const sendId = generateNodeId(liveIds)
      const recvId = generateNodeId(liveIds)

      const sendNode: WorkflowNode = {
        id: sendId,
        type: "teleport-send",
        position: {
          x: (sourceNode.position?.x ?? 0) + (sourceNode.measured?.width ?? 200) + 30,
          y: sourceNode.position?.y ?? 0,
        },
        data: { label: channel, channel, channelColor } as TeleportSendData,
      }

      const recvNode: WorkflowNode = {
        id: recvId,
        type: "teleport-receive",
        position: {
          x: (targetNode.position?.x ?? 0) - 180,
          y: targetNode.position?.y ?? 0,
        },
        data: { label: channel, channel, channelColor } as TeleportReceiveData,
      }

      const newEdges = state.edges
        .filter((e) => e.id !== edgeId)
        .concat([
          { id: `edge_${Date.now()}_1`, source: edge.source, sourceHandle: edge.sourceHandle ?? null, target: sendId, targetHandle: "in", data: {} },
          { id: `edge_${Date.now()}_2`, source: recvId, sourceHandle: "out", target: edge.target, targetHandle: edge.targetHandle ?? null, data: {} },
          { id: `teleport_${sendId}_${recvId}`, source: sendId, sourceHandle: "out", target: recvId, targetHandle: "in", data: { teleporter: true } },
        ])

      return {
        nodes: [...state.nodes, sendNode, recvNode],
        edges: newEdges,
        isDirty: true,
      }
    })
  },
  }
})

// The writes made straight on the store (a paste, a cut, an import — and
// tests) keep the audio lock as the store's own actions do: whichever path
// changes the wires, the lock is part of that same write.
{
  const direct = useWorkflowStore.setState
  useWorkflowStore.setState = ((partial: unknown, replace?: boolean) =>
    // A whole-state replace (a reset) is the graph as given.
    replace === true ? (direct as (p: unknown, r: true) => void)(partial, true) : direct(
      (state: WorkflowState): Partial<WorkflowState> => {
        const raw = (typeof partial === "function" ? (partial as (s: WorkflowState) => Partial<WorkflowState>)(state) : partial) as Partial<WorkflowState> | null | undefined
        return raw ? withAudioLock(state, raw) : {}
      },
      replace as false | undefined,
    )) as typeof direct
}

/**
 * A node made from its defaults before the availability answer landed was
 * judged against the static profile alone. When the answer lands, each such
 * node still on the canvas on the models it was made with is put on offered
 * models exactly as it would have been at creation
 * (`components/editor/config-panels/new-node-models.ts`).
 * A system correction, not an edit: no undo step and no remembered selection,
 * but the workflow is dirtied so the save carries it.
 */
onNewNodesAvailabilityLanded((waiting) => {
  const state = useWorkflowStore.getState()
  if (state.isReadOnly) return
  let moved = false
  const nodes = state.nodes.map((node) => {
    const made = waiting.get(node.id)
    if (!made || node.type !== made.type) return node
    const data = node.data as Record<string, unknown>
    const models = newNodeModelsOf(made.type, data)
    if (models.length !== made.models.length || models.some((m, i) => m !== made.models[i])) return node
    const next = withOfferedNewNodeModels(made.type, data)
    if (next === data) return node
    moved = true
    return withNodeData(node, next)
  })
  if (!moved) return
  setSkipUndoCapture(true)
  try {
    useWorkflowStore.setState({ nodes, isDirty: true })
  } finally {
    setSkipUndoCapture(false)
  }
})

/**
 * Figures read off the graph can also depend on what the deployment offers the
 * viewer, which is not part of the graph: a step after a UGC Clip is quoted at
 * the ceiling the server's availability answer serves (`servedUgcClipCeilingSec`,
 * decided 2026-12-09), a mode the answer refuses changes a quote. So whenever
 * availability changes (the answer lands, or a sign-out drops it), the graph is
 * re-issued: the same nodes and edges in new arrays. Every selector, memo and
 * render that reads the graph then computes its figure again — a quote site
 * needs no subscription of its own. Not an edit: no undo step, not dirtied, and
 * taken as it is (the audio lock is not applied again).
 */
subscribeSurfaceAvailability(() => {
  const { nodes, edges } = useWorkflowStore.getState()
  if (nodes.length === 0 && edges.length === 0) return
  setSkipUndoCapture(true)
  try {
    useWorkflowStore.setState(adoptedAsStored({ nodes: [...nodes], edges: [...edges] }))
  } finally {
    setSkipUndoCapture(false)
  }
})
