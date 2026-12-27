"use client"

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useReactFlow } from "@xyflow/react"
import { Plus, Unlink2, Link2, Crosshair, Image as ImageIcon } from "lucide-react"
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { useHandleConnections, type HandleConnection } from "@/hooks/use-handle-connections"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { getNodeThumbnailUrl, getNodeVideoUrl, getNodePickerVisual, getNodeConfigSummary, type NodeConfigChip } from "@/lib/node-thumbnail"
import { focusNodeInViewport } from "@/lib/focus-node-in-viewport"
import { collectTargetCandidates, isValidWorkflowConnection, resolveEffectiveSourceType } from "@/lib/connection-validation"
import { resolveTeleportOrigin } from "@nodaro/render-rules"
import { optimizedImageUrl } from "@/lib/image"
import { getHandleConnectionLimit, seedance2ImagePoolSlotsConsumed, wiredEndFrames } from "@/lib/handle-limits"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { nodeIsMasked } from "@nodaro/shared/workflow"
import { TARGET_HANDLE_ACCEPTS, getTargetHandlesAccepting } from "@/lib/target-handle-registry"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { isTileGridPickerType } from "@/lib/picker-handles"
import { Workflow } from "lucide-react"
import type { ReactNode } from "react"
import { NODE_DEF_MAP, type WorkflowNode, type WorkflowEdge } from "@/types/nodes"
import type { CharacterDef } from "@nodaro/shared/types"
import { carriedEdges } from "@/components/editor/workflow-editor/carried-edges"
import { modifyImageSentImages } from "@/components/editor/workflow-editor/modify-image-sent-images"
import { cn } from "@/lib/utils"
import { audioReferencesLabel } from "@/lib/audio-reference-handles"
import { useT } from "@/lib/i18n"

const SENSOR_OPTIONS = { activationConstraint: { distance: 4 } } as const

interface HandlePopoverProps {
  readonly nodeId: string
  readonly handleId: string
  readonly direction: "source" | "target"
  readonly label: string
  readonly orderMatters?: boolean
  /** Predicate returning true when a source node TYPE is a valid upstream
   *  for this handle. Used to populate the "Optional" candidates list at
   *  the bottom of the popover. */
  readonly accepts?: (sourceNodeType: string) => boolean
  readonly onAddNew?: () => void
  readonly onClose?: () => void
  /** Hex color of this handle (its `--pip-color`). Tints the popover title so
   *  the menu header matches the pip it belongs to. */
  readonly color?: string
}

interface EnrichedConnection extends HandleConnection {
  readonly thumbnailUrl: string | undefined
  readonly videoUrl: string | undefined
  readonly pickerVisual: ReactNode | undefined
  readonly configSummary: ReadonlyArray<NodeConfigChip>
}

interface CandidateNode {
  /** The OTHER node — i.e. the one shown in the row. For target-direction
   *  popovers this is the candidate SOURCE (upstream producer); for
   *  source-direction popovers this is the candidate TARGET (downstream
   *  consumer). The row UI displays this node's label/thumbnail/type. */
  readonly nodeId: string
  readonly nodeLabel: string
  readonly nodeType: string
  readonly thumbnailUrl: string | undefined
  readonly videoUrl: string | undefined
  readonly pickerVisual: ReactNode | undefined
  readonly configSummary: ReadonlyArray<NodeConfigChip>
  /** Human-readable chip label for source-direction rows — e.g. "Start state"
   *  rather than the raw handleId "startState". Falls back to the raw
   *  `targetHandle` in the UI when undefined (kept optional so target-
   *  direction rows don't need it). */
  readonly targetHandleLabel?: string
  /** Full connection args for the Connect button — passed verbatim to
   *  `onConnect`. Source = upstream producer node + its output handle;
   *  Target = downstream consumer node + its input handle. For
   *  target-direction popovers, target is the popover's own (nodeId,
   *  handleId); for source-direction popovers, source is the popover's
   *  own (nodeId, handleId). Carrying the full shape keeps the connect
   *  handler direction-agnostic. */
  readonly source: string
  readonly sourceHandle: string
  readonly target: string
  readonly targetHandle: string
}

/**
 * Popover content for a typed handle.
 *
 * Top section: connected nodes with thumbnails. Click the thumbnail to
 * jump-and-focus the upstream node; hover the thumbnail to see a larger
 * preview. Unlink button per row, plus a "Disconnect all" affordance in
 * the header when there are ≥2 connections. For order-sensitive handles
 * (`orderMatters`), rows are drag-to-reorder via @dnd-kit.
 *
 * Bottom section: grayed-out candidate nodes that are NOT yet connected
 * but pass the `accepts` predicate. Each row has a Connect button that
 * creates the edge on click. Skipped when no `accepts` was provided.
 */
export function HandlePopover({
  nodeId,
  handleId,
  direction,
  label,
  orderMatters,
  accepts,
  onAddNew,
  onClose,
  color,
}: HandlePopoverProps) {
  const t = useT()
  const connections = useHandleConnections(nodeId, handleId, direction)
  const nodes = useWorkflowStore((s) => s.nodes)
  const edges = useWorkflowStore((s) => s.edges)
  const onConnect = useWorkflowStore((s) => s.onConnect)
  const { setCenter, getNode } = useReactFlow()
  const deleteEdge = useWorkflowStore((s) => s.deleteEdge)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const setHoveredEdgeId = useWorkflowStore((s) => s.setHoveredEdgeId)
  const reorderHandleEdges = useWorkflowStore((s) => s.reorderHandleEdges)
  const disconnectAllHandleEdges = useWorkflowStore((s) => s.disconnectAllHandleEdges)
  const characterDefinitions = useWorkflowStore((s) => s.characterDefinitions)
  const userPromptTemplates = useWorkflowStore((s) => s.userPromptTemplates)
  const flowPromptTemplates = useWorkflowStore((s) => s.flowPromptTemplates)
  // Roving tabindex for sortable grips. When a user keyboard-reorders a
  // row, focus stays on the moved grip (React preserves DOM via key=
  // edgeId) — we move the tab-stop with it instead of having it return
  // to the array-index-0 grip. Initial value `null` means "no grip has
  // been focused yet"; first-row falls back to tabIndex=0 so Tab can
  // still enter the list cold.
  const [focusedGripEdgeId, setFocusedGripEdgeId] = useState<string | null>(null)

  // Clear any sticky hovered-edge highlight when the popover unmounts.
  // mouseleave doesn't fire on rows that unmount while the cursor is still
  // over them (e.g., user clicks Focus → onClose → popover unmounts) — so
  // without this cleanup the canvas edge stays pink forever.
  useEffect(() => {
    return () => setHoveredEdgeId(null)
  }, [setHoveredEdgeId])

  // Build a `nodesById` Map ONCE per `nodes` change for O(1) lookups
  // across both the `enriched` memo and the `candidates` memo. Cost is
  // O(N) per nodes change (typically once per store update, often on
  // every drag frame for a small subset of nodes); previously each memo
  // built its own scoped Map by walking ALL nodes — same cost, but the
  // enriched-inner loop also called `nodes.find` for the candidates path
  // which is O(N) per candidate. Hoisting once keeps both memos O(1)
  // per access without changing the dep shape.
  const nodesById = useMemo(() => {
    const m = new Map<string, WorkflowNode>()
    for (const n of nodes) m.set(n.id, n)
    return m
  }, [nodes])

  // Enrich connected rows with the upstream node's thumbnail URL (image
  // nodes) OR picker visual (parameter pickers).
  //
  // Direction-aware visual heuristic — mirrors the candidate-row logic
  // below: for source-direction popovers (this node is the upstream,
  // the row shows the DOWNSTREAM consumer), if the consumer is itself
  // a picker, its picker-value glyph is misleading because that glyph
  // represents the consumer's OUTPUT, not its INPUT — and we're showing
  // it as an INPUT here. Use a generic Workflow icon instead, matching
  // what `candidates` does.
  //
  // text-prompt and tone are registered as pickers for handle-coloring
  // purposes but don't have tile-grid value glyphs (their visuals are
  // content-driven), so they're allowed through the heuristic via
  // `isTileGridPickerType`.
  //
  // PERF: depends on `nodesById` (rebuilt only when `nodes` changes),
  // NOT directly on the full `nodes` array. Per-connection cost is O(1)
  // via Map.get instead of the previous O(connections × N) inner walk
  // through every node looking for `c.otherNodeId`. On a drag frame
  // that mutates an unrelated node, nodesById's identity DOES change
  // (Map rebuilt) but the cost is bounded by node count, not by the
  // number of connections × nodes.
  const enriched: EnrichedConnection[] = useMemo(() => {
    if (connections.length === 0) return []
    return connections.map((c) => {
      const n = nodesById.get(c.otherNodeId)
      const consumerIsTileGridPicker =
        direction === "source" && isTileGridPickerType(n?.type ?? "")
      return {
        ...c,
        thumbnailUrl: consumerIsTileGridPicker ? undefined : getNodeThumbnailUrl(n),
        videoUrl: consumerIsTileGridPicker ? undefined : getNodeVideoUrl(n),
        pickerVisual: consumerIsTileGridPicker
          ? <Workflow className="w-4 h-4 text-muted-foreground" aria-hidden />
          : getNodePickerVisual(n),
        configSummary: getNodeConfigSummary(n),
      }
    })
  }, [connections, nodesById, direction])

  // Candidate nodes: type-valid AND globally-valid, not yet connected on
  // this handle. No render cap — the popover scrolls within
  // `max-h-[420px]`, image thumbnails are served from CDN-resized
  // variants (~5KB each), and hover-previews are portaled on demand. If
  // real-world workflows ever cross thousands of candidates and start to
  // judder, add row virtualization (react-virtuoso) — a hard cap is the
  // wrong tool because it hides legitimate connect candidates.
  //
  // Source-direction popovers enumerate candidates by reversing
  // `TARGET_HANDLE_ACCEPTS`: walk every in-graph target node, find handles
  // whose accepts(sourceType) returns true, surface each as a Connect row.
  // See lib/target-handle-registry.ts.
  //
  // Performance: builds `nodeTypeMap` ONCE for O(1) type lookups inside
  // `isValidWorkflowConnection` calls — without it the validator would
  // do an O(N) `nodes.find` per candidate.
  //
  // Iteration order: REVERSE so newer nodes (appended at the end of the
  // store array) appear first — most-recently-created sources are far
  // more likely targets when the user is actively building.
  // An input withheld with the node it exists for is never a candidate
  // (target-handle-availability.ts), and the viewer's answer lands after first
  // paint — the memo below re-reads it when it does.
  const availability = useSurfaceAvailability()
  const { candidates, hasDynamicOutputCandidates } = useMemo(() => {
    const nodeTypeMap = new Map<string, string>()
    for (const n of nodes) {
      if (n.type) nodeTypeMap.set(n.id, n.type)
    }
    const nodeTypeById = (id: string) => nodeTypeMap.get(id)

    if (direction === "source") {
      // Source-direction: walk TARGET_HANDLE_ACCEPTS reverse map for this
      // picker's node type. Each (consumer-node-type, target-handle) pair
      // that accepts becomes a candidate consumer ROW per in-graph node of
      // that type. Dedup by already-wired (target-node-id, target-handle).
      const sourceNode = nodes.find((n) => n.id === nodeId)
      if (!sourceNode) {
        return { candidates: [] as CandidateNode[], hasDynamicOutputCandidates: false }
      }
      const sourceType = sourceNode.type ?? ""
      if (!sourceType) {
        return { candidates: [] as CandidateNode[], hasDynamicOutputCandidates: false }
      }
      // Enumerate candidates by the handle's EFFECTIVE output type, not the raw
      // node type: an entity's `image` handle emits a plain image producer
      // ("upload-image"), so it must surface image-input consumers — the same
      // remap the drop validator + drag-glow use. The per-candidate
      // isValidWorkflowConnection check below re-validates with the real
      // sourceHandle, so enumeration and drop stay consistent.
      // A Teleport Receive offers what its Send carries (@nodaro/render-rules teleport-bypass.ts).
      const origin = resolveTeleportOrigin(nodeId, nodeTypeById, edges)
      const effectiveSourceType = origin
        ? resolveEffectiveSourceType(nodeTypeById(origin.nodeId), origin.sourceHandle)
        : resolveEffectiveSourceType(sourceType, handleId)
      const matches = getTargetHandlesAccepting(effectiveSourceType)
      if (matches.length === 0) {
        return { candidates: [] as CandidateNode[], hasDynamicOutputCandidates: false }
      }
      // Group accepted handle ids by consumer node type. `labelByHandle`
      // is keyed "<consumerType>:<handleId>" so the per-row lookup below
      // is O(1).
      //
      // Build the label map in TWO PASSES instead of looking up each
      // match's label via an inner `find` on the consumer-type's entries:
      //
      //   Pass A — group handle ids by consumer type AND collect unique
      //            matched consumer types into `seenTypes`.
      //   Pass B — for each unique matched consumer type, iterate its
      //            full entries[] ONCE and write every (type, handleId)
      //            label.
      //
      // Cost: O(matches + unique-matched-types × handles-per-type).
      // Previous per-match `find` was O(matches × handles-per-type),
      // which is worse when a single consumer type is matched many
      // times (e.g., several picker→generate-image candidates).
      const handlesByType = new Map<string, string[]>()
      const seenTypes = new Set<string>()
      for (const m of matches) {
        const list = handlesByType.get(m.nodeType)
        if (list) list.push(m.handleId)
        else handlesByType.set(m.nodeType, [m.handleId])
        seenTypes.add(m.nodeType)
      }
      const labelByHandle = new Map<string, string>()
      for (const t of seenTypes) {
        const entries = TARGET_HANDLE_ACCEPTS[t] ?? []
        for (const e of entries) {
          if (e.label) labelByHandle.set(`${t}:${e.handleId}`, e.label)
        }
      }
      // Per-(target-node-id, target-handle) dedup. Walk store edges
      // directly for the (source-pip) → (target-node, target-handle)
      // pairs. A node-only dedup would suppress legitimate candidate rows
      // when a single picker matches MULTIPLE handles on the same consumer
      // (e.g. mood → generate-image's `look` AND `prompt`).
      //
      // SKIP malformed edges with null/undefined targetHandle entirely:
      // their dedup key `"<target>:"` would NOT match candidate keys with
      // real handleIds (`"<target>:look"`) anyway, but excluding them
      // documents that malformed edges shouldn't suppress legitimate
      // candidates.
      const connectedPairs = new Set<string>()
      for (const e of edges) {
        if (e.source !== nodeId) continue
        // Legacy edges can have sourceHandle=null/undefined/"" from pre-
        // typed-handles workflows (some persisters round-trip null as
        // empty string). Treat ANY falsy sourceHandle as wildcard against
        // this popover's own handleId so we don't surface the SAME legacy
        // edge as both a connected row AND a candidate. (Edges with an
        // explicit, different sourceHandle are still excluded — only
        // falsy values match.)
        if (e.sourceHandle && e.sourceHandle !== handleId) continue
        if (!e.targetHandle) continue
        connectedPairs.add(`${e.target}:${e.targetHandle}`)
      }
      const rendered: CandidateNode[] = []
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i]
        if (n.id === nodeId) continue                     // skip self
        const t = n.type ?? ""
        // Same-type wiring is ALLOWED here for symmetry with the other
        // three paths that already permit it (target-direction popover,
        // drag-glow `isValidCandidate`, canvas validator). Cycle safety
        // for picker→same-type-picker chains is enforced at runtime by
        // `getParameterPromptHint(src)` in
        // `packages/shared/src/parameter-prompt-hint.ts` — the nested
        // resolution is called WITHOUT `ctx`, so a self-cycle short-
        // circuits at the bare hint and never recurses further.
        const acceptedHandles = handlesByType.get(t)
        if (!acceptedHandles) continue                    // type not a consumer
        for (const targetHandleId of acceptedHandles) {
          if (connectedPairs.has(`${n.id}:${targetHandleId}`)) continue   // already wired on this handle
          const wouldBeConnection = {
            source: nodeId,
            sourceHandle: handleId,
            target: n.id,
            targetHandle: targetHandleId,
          }
          if (!isValidWorkflowConnection(wouldBeConnection, nodeTypeById, undefined, edges)) continue
          // For source-direction rows, the consumer is the candidate. If the
          // candidate is itself a TILE-GRID picker (e.g. camera-motion's
          // startState), showing the candidate's picker-value glyph
          // (dolly-zoom Film, etc.) is misleading — that visual belongs to
          // the OUTPUT of the candidate, not its INPUT. Use a simple
          // consumer-handle glyph instead so the row's icon reflects the
          // wiring direction.
          //
          // `isTileGridPickerType` excludes tone + text-prompt which are
          // registered as pickers (for typed-pip coloring) but have
          // content-driven visuals, not tile-grid value glyphs. Those
          // SHOULD show their actual content thumbnail when they appear
          // as candidates.
          const candidateIsTileGridPicker = isTileGridPickerType(t)
          const pickerVisual = candidateIsTileGridPicker
            ? <Workflow className="w-3.5 h-3.5 text-muted-foreground" aria-hidden />
            : getNodePickerVisual(n)
          rendered.push({
            nodeId: n.id,
            nodeLabel: ((n.data as { label?: string } | undefined)?.label ?? t) as string,
            nodeType: t,
            thumbnailUrl: candidateIsTileGridPicker ? undefined : getNodeThumbnailUrl(n),
            videoUrl: candidateIsTileGridPicker ? undefined : getNodeVideoUrl(n),
            pickerVisual,
            configSummary: getNodeConfigSummary(n),
            targetHandleLabel: targetHandleId === "audioReferences"
              ? audioReferencesLabel(
                  (n.data as { provider?: string } | undefined)?.provider,
                  // Generate Video Pro keeps its clips as voice samples (no soundtrack lane).
                  t === "generate-video-pro" ? false : (n.data as { audioSoundtrack?: boolean } | undefined)?.audioSoundtrack,
                )
              : labelByHandle.get(`${t}:${targetHandleId}`),
            source: nodeId,
            sourceHandle: handleId,
            target: n.id,
            targetHandle: targetHandleId,
          })
        }
      }
      return { candidates: rendered, hasDynamicOutputCandidates: false }
    }

    // Target-direction: enumerate the upstream producer candidates for this
    // input handle. collectTargetCandidates owns the rules (cycle + dedup +
    // per-output-handle accept scan, including the entity `image` passthrough
    // that isn't declared in NODE_DEFINITIONS.outputs); here we only enrich each
    // resolved candidate with its node's thumbnail / picker visual for the row.
    if (!accepts) {
      return { candidates: [] as CandidateNode[], hasDynamicOutputCandidates: false }
    }
    const connectedIds = new Set(connections.map((c) => c.otherNodeId))
    const { candidates: coreCandidates, hasDynamicOutputCandidates } = collectTargetCandidates({
      nodes,
      edges,
      consumerId: nodeId,
      consumerHandleId: handleId,
      alreadyConnectedIds: connectedIds,
      accepts,
      nodeTypeById,
      outputsOf: (t) => NODE_DEF_MAP.get(t as never)?.outputs,
    })
    const rendered: CandidateNode[] = coreCandidates.map((c) => {
      const n = nodesById.get(c.nodeId)
      return {
        nodeId: c.nodeId,
        nodeLabel: ((n?.data as { label?: string } | undefined)?.label ?? c.nodeType) as string,
        nodeType: c.nodeType,
        thumbnailUrl: getNodeThumbnailUrl(n),
        videoUrl: getNodeVideoUrl(n),
        pickerVisual: getNodePickerVisual(n),
        configSummary: getNodeConfigSummary(n),
        source: c.nodeId,
        sourceHandle: c.sourceHandle,
        target: nodeId,
        targetHandle: handleId,
      }
    })
    return { candidates: rendered, hasDynamicOutputCandidates }
  }, [accepts, connections, edges, nodes, nodesById, nodeId, handleId, direction, availability])

  const handleJump = useCallback(
    (otherNodeId: string) => {
      focusNodeInViewport(getNode, setCenter, selectNode, otherNodeId)
      onClose?.()
    },
    [getNode, setCenter, selectNode, onClose],
  )

  const handleDisconnectAll = useCallback(() => {
    disconnectAllHandleEdges(nodeId, handleId, direction)
  }, [disconnectAllHandleEdges, nodeId, handleId, direction])

  const handleConnectCandidate = useCallback(
    (cand: CandidateNode) => {
      // The row carries its full (source, sourceHandle, target,
      // targetHandle) tuple — direction-agnostic. Target-direction rows
      // set source = candidate, target = popover-owner; source-direction
      // rows set source = popover-owner, target = candidate.
      onConnect({
        source: cand.source,
        sourceHandle: cand.sourceHandle,
        target: cand.target,
        targetHandle: cand.targetHandle,
      })
    },
    [onConnect],
  )

  // DnD sensors — small distance threshold so quick clicks on inner buttons
  // / thumbnails don't accidentally start a drag. Options literal hoisted
  // (`SENSOR_OPTIONS`) so its identity is stable across renders — otherwise
  // useSensor's deps bust on every parent render and DndContext re-renders.
  // KeyboardSensor + sortableKeyboardCoordinates pairs with the activator
  // ref on the grip span (see SortableConnectionRow) so keyboard users can
  // tab to a grip, press Space/Enter to pick up, then arrow up/down to
  // reorder and Space/Enter to drop.
  const sensors = useSensors(
    useSensor(PointerSensor, SENSOR_OPTIONS),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = useCallback(
    (e: DragEndEvent) => {
      const { active, over } = e
      if (!over || active.id === over.id) return
      const from = enriched.findIndex((c) => c.edgeId === active.id)
      const to = enriched.findIndex((c) => c.edgeId === over.id)
      if (from < 0 || to < 0) return
      reorderHandleEdges(nodeId, handleId, direction, from, to)
    },
    [enriched, reorderHandleEdges, nodeId, handleId, direction],
  )

  // Stable reference for SortableContext's `items` prop. Without this,
  // every render of HandlePopover allocates a new array, busting
  // SortableContext's identity check and re-mounting the sortable tree.
  const sortableItems = useMemo(() => enriched.map((c) => c.edgeId), [enriched])

  // Model-effective limit for this (consumer, handle) pair — e.g.,
  // generate-image's `references` handle is capped at the selected
  // provider's max (REF_IMAGE_MAX_LIMITS). Connections past `limit` are
  // still wired in the workflow but the runtime silently drops them — we
  // surface that in the count label and gray out overflow rows so the
  // user can see (and reorder) which refs will actually be used.
  const consumerNode = getNode(nodeId)
  // Seedance 2 / MiniMax H3 / Wan 3.0 / Vidu Q4 share one `imageReferences`
  // budget: the start/end frame and wired identity assets consume slots in the
  // same `reference_image_urls` pool (all four run resolveSeedance2Inputs, which
  // folds frames into that pool), so subtract those from the user-ref cap. The
  // count is derived from the live edge list here (the cap fn stays pure /
  // graph-unaware). No-op for every other handle/provider —
  // `seedance2ImagePoolSlotsConsumed` only sums the frame + asset handles, and
  // the cap fn only applies it for the folding families.
  // The limit of the model the node RUNS: a Provider wired into its Settings
  // input sets it, so the caps follow that model rather than the stored one.
  // Memoized on the graph: for a node that takes wired settings
  // `withWiredSettings` returns a new object on every call, and the Modify
  // Image count below (the whole request assembly) keys on it, so it reruns
  // only when the graph changes, never on a plain re-render. React Flow's
  // `getNode` returns the node object itself, which changes with the graph.
  const consumerAsRun = useMemo(
    () => (consumerNode ? withWiredSettings(consumerNode as WorkflowNode, nodes, carriedEdges(nodes, edges)) : undefined),
    [consumerNode, nodes, edges],
  )
  const consumerMasked = consumerAsRun ? nodeIsMasked(nodeId, consumerAsRun.data as Record<string, unknown>, edges) : false
  // Modify Image's image input with a mask: the images its run sends beyond
  // one per row, read from the run's own request (the shared assembly), so an
  // attached character or the several images of a wired Character count as
  // the route counts them. Only computed while the popover is open on it.
  const imagesBesideRows = useMemo(() => {
    if (direction !== "target" || handleId !== "image" || consumerAsRun?.type !== "modify-image" || !consumerMasked) return undefined
    const sent = modifyImageSentImages(consumerAsRun, nodes as WorkflowNode[], edges as WorkflowEdge[], characterDefinitions as readonly CharacterDef[], { userPromptTemplates, flowPromptTemplates })
    return sent - enriched.length
  }, [direction, handleId, consumerAsRun, consumerMasked, nodes, edges, characterDefinitions, userPromptTemplates, flowPromptTemplates, enriched.length])
  const handleLimit = direction === "target"
    ? getHandleConnectionLimit(consumerAsRun, handleId, {
        seedance2ImagePoolConsumed:
          handleId === "imageReferences"
            ? seedance2ImagePoolSlotsConsumed(edges, nodeId)
            : 0,
        ...(handleId === "imageReferences" ? { wiredEndFrames: wiredEndFrames(edges, nodeId) } : {}),
        ...(consumerAsRun ? { masked: consumerMasked } : {}),
        ...(imagesBesideRows !== undefined ? { imagesBesideRows } : {}),
      })
    : null
  const overflowFrom = handleLimit && enriched.length > handleLimit.limit ? handleLimit.limit : null
  const countLabel = enriched.length === 0
    ? t("handle.nothingConnected")
    : handleLimit
      ? t("handle.ofMax", { n: enriched.length, max: handleLimit.limit })
      : t("handle.connected", { n: enriched.length })

  const showCandidates = candidates.length > 0

  // Boundary stopPropagation: when the popover sits visually over a canvas
  // node, an unbounded click can bubble through React's delegated event
  // system and select the underlying node. Only stop CLICK / MOUSEDOWN —
  // POINTER events are left alone so @dnd-kit's sortable drag-tracking
  // (which uses pointerdown/move/up under the hood) still works correctly.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <div role="presentation"
      className="min-w-[280px] max-w-[340px] max-h-[420px] overflow-y-auto"
      onClick={stop}
      onMouseDown={stop}
    >
        <div className="px-1 pb-2 flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-foreground truncate" style={color ? { color } : undefined}>{label}</div>
            <div className="text-[12px] text-muted-foreground">{countLabel}</div>
          </div>
          <div className="flex items-center gap-0.5">
            {onAddNew && (
              <button
                type="button"
                aria-label={t("handle.addNewNode")}
                title={t("handle.addNewNode")}
                className="px-2 py-1 rounded hover:bg-accent text-sm font-medium flex items-center gap-1"
                onClick={() => {
                  onAddNew()
                  onClose?.()
                }}
              >
                <Plus className="w-3 h-3" />
                {t("handle.add")}
              </button>
            )}
            {enriched.length > 1 && (
              <button
                type="button"
                aria-label={t("handle.disconnectAll")}
                title={t("handle.disconnectAll")}
                className="p-1 rounded hover:bg-accent hover:text-destructive opacity-70 hover:opacity-100"
                onClick={handleDisconnectAll}
              >
                <Unlink2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {enriched.length > 0 && (
          // Only render the sortable + drag-handle UI when ordering matters
          // AND there's more than one row to reorder. A single connection
          // can't be reordered, so the drag affordance is meaningless.
          orderMatters && enriched.length > 1 ? (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={sortableItems} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col gap-0.5">
                  {enriched.map((c, i) => (
                    <Fragment key={c.edgeId}>
                      {overflowFrom !== null && i === overflowFrom && (
                        <OverflowDivider providerLabel={handleLimit!.providerLabel} refused={handleLimit!.overflowRefused === true} />
                      )}
                      <SortableConnectionRow
                        connection={c}
                        position={i + 1}
                        isTabStop={
                          focusedGripEdgeId === c.edgeId ||
                          (focusedGripEdgeId === null && i === 0)
                        }
                        isOverflow={overflowFrom !== null && i >= overflowFrom}
                        onGripFocus={setFocusedGripEdgeId}
                        onJump={() => handleJump(c.otherNodeId)}
                        onDisconnect={() => deleteEdge(c.edgeId)}
                        onHoverEdge={setHoveredEdgeId}
                      />
                    </Fragment>
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {enriched.map((c, i) => (
                <Fragment key={c.edgeId}>
                  {overflowFrom !== null && i === overflowFrom && (
                    <OverflowDivider providerLabel={handleLimit!.providerLabel} refused={handleLimit!.overflowRefused === true} />
                  )}
                  <ConnectionRow
                    connection={c}
                    isOverflow={overflowFrom !== null && i >= overflowFrom}
                    onJump={() => handleJump(c.otherNodeId)}
                    onDisconnect={() => deleteEdge(c.edgeId)}
                    onHoverEdge={setHoveredEdgeId}
                  />
                </Fragment>
              ))}
            </ul>
          )
        )}

        {showCandidates && (
          <>
            {enriched.length > 0 && <div className="border-t border-border my-2" />}
            <div className="px-1.5 pb-1 text-[12px] uppercase tracking-wide text-muted-foreground">
              {t("handle.optionalCount", { n: candidates.length })}
            </div>
            <ul className="flex flex-col gap-0.5">
              {candidates.map((c) => (
                <CandidateRow
                  // Source-direction rows can emit multiple candidates per
                  // target node (one per accepted handle on the same
                  // consumer — e.g. mood → generate-image's `look` AND
                  // `prompt`), so include targetHandle in the key.
                  key={`${c.nodeId}:${c.targetHandle}`}
                  candidate={c}
                  direction={direction}
                  onJump={() => handleJump(c.nodeId)}
                  onConnect={() => handleConnectCandidate(c)}
                />
              ))}
            </ul>
            {hasDynamicOutputCandidates && (
              <div className="px-1.5 pt-1.5 text-[12px] text-muted-foreground italic">
                {t("handle.dragForColumnOutputs")}
              </div>
            )}
          </>
        )}
    </div>
  )
}

// ─── Row components ─────────────────────────────────────────────────────────

/** The compact secondary line under a row's label: the node type, plus its
 *  config summary (picker selected values, provider/model, aspect, …) joined
 *  with `·`. Same data the canvas search modal shows — rendered as one muted
 *  truncating line to keep the menu rows compact. */
export function NodeMetaLine({
  nodeType,
  configSummary,
}: {
  readonly nodeType: string
  readonly configSummary: ReadonlyArray<NodeConfigChip>
}) {
  const summary = configSummary.map((c) => c.value).join(" · ")
  return (
    <div className="text-[12px] text-muted-foreground truncate" title={summary ? `${nodeType} · ${summary}` : nodeType}>
      {nodeType}
      {summary ? ` · ${summary}` : ""}
    </div>
  )
}

interface ConnectionRowProps {
  readonly connection: EnrichedConnection
  readonly onJump: () => void
  readonly onDisconnect: () => void
  readonly onHoverEdge: (edgeId: string | null) => void
  /** When sortable, the parent supplies the grip element (with the dnd-kit
   *  listeners). Putting the listeners ONLY on a dedicated handle — not the
   *  whole row — keeps thumbnail clicks routed correctly: spreading
   *  pointer-down listeners on the whole row causes `preventDefault` to
   *  re-route synthetic click events away from inner buttons. */
  readonly dragHandle?: React.ReactNode
  /** True when this row sits past the consumer model's effective limit
   *  for the handle — the edge is still in the workflow, but the runtime
   *  silently drops it for the currently-selected model. We dim the row
   *  and add a hover hint so the user can reorder or switch models. */
  readonly isOverflow?: boolean
}

function ConnectionRow({ connection, onJump, onDisconnect, onHoverEdge, dragHandle, isOverflow }: ConnectionRowProps) {
  const t = useT()
  return (
    <li
      className={cn(
        "group flex items-center gap-2 px-1.5 py-1 text-sm rounded hover:bg-accent",
        isOverflow && "opacity-50",
      )}
      title={isOverflow ? t("handle.pastModelMax") : undefined}
      onMouseEnter={() => onHoverEdge(connection.edgeId)}
      onMouseLeave={() => onHoverEdge(null)}
    >
      {dragHandle}
      <ThumbnailButton
        thumbnailUrl={connection.thumbnailUrl}
        videoUrl={connection.videoUrl}
        pickerVisual={connection.pickerVisual}
        label={connection.otherNodeLabel}
        onJump={onJump}
      />
      <div className="flex-1 min-w-0">
        <div className="truncate text-foreground" title={connection.otherNodeLabel}>
          {connection.otherNodeLabel}
        </div>
        <NodeMetaLine nodeType={connection.otherNodeType} configSummary={connection.configSummary} />
      </div>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          type="button"
          aria-label={t("handle.focusNode", { label: connection.otherNodeLabel })}
          title={t("handle.focus")}
          className="p-1 hover:bg-background rounded"
          onClick={(e) => {
            e.stopPropagation()
            onJump()
          }}
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("handle.disconnectNode", { label: connection.otherNodeLabel })}
          title={t("handle.disconnect")}
          className="p-1 hover:bg-background hover:text-destructive rounded"
          onClick={(e) => {
            e.stopPropagation()
            onDisconnect()
          }}
        >
          <Unlink2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </li>
  )
}

function SortableConnectionRow(
  props: ConnectionRowProps & {
    position: number
    isTabStop: boolean
    onGripFocus: (edgeId: string) => void
  },
) {
  const t = useT()
  const { position, isTabStop, onGripFocus, ...rowProps } = props
  // `rowProps` already includes `isOverflow` via ConnectionRowProps spread.
  const edgeId = props.connection.edgeId
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: edgeId })
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
    >
      <ConnectionRow
        {...rowProps}
        dragHandle={
          // The grip carries BOTH the dnd-kit listeners AND the
          // accessibility attributes — that pairs the announceable
          // `role=button` + aria-roledescription="draggable" with the
          // element that actually responds to Space/Enter activation.
          // `setActivatorNodeRef` tells the KeyboardSensor which element
          // is the keyboard activator (lets focus stay on the grip after
          // pickup so arrow keys move the row).
          //
          // ROVING TABINDEX: exactly one grip in the list is tab-stoppable
          // at a time, and the tab-stop FOLLOWS focus rather than being
          // pinned to index 0. After a keyboard reorder (React preserves
          // DOM identity via key=edgeId so focus stays on the moved grip),
          // that grip keeps tabIndex=0 instead of dropping to -1. Without
          // this, the user would lose tab-entry to the row they just
          // moved.
          //
          // PROP ORDER: spread `attributes` FIRST so our explicit
          // `aria-label` (with the position number) wins over any future
          // generic aria-label dnd-kit might ship in attributes. `role` is
          // dnd-kit's own default, written out so the a11y lint sees a button.
          <span
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            role="button"
            tabIndex={isTabStop ? 0 : -1}
            onFocus={() => onGripFocus(edgeId)}
            aria-label={t("handle.dragToReorder", { n: position })}
            className="flex items-center gap-0.5 text-[12px] leading-none text-muted-foreground group-hover:text-muted-foreground shrink-0 cursor-grab active:cursor-grabbing select-none px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 rounded"
          >
            <span className="font-medium tabular-nums">{position}</span>
            <span aria-hidden className="opacity-60">⋮⋮</span>
          </span>
        }
      />
    </div>
  )
}

interface CandidateRowProps {
  readonly candidate: CandidateNode
  readonly direction: "source" | "target"
  readonly onJump: () => void
  readonly onConnect: () => void
}

function CandidateRow({ candidate, direction, onJump, onConnect }: CandidateRowProps) {
  const t = useT()
  return (
    <li className="group flex items-center gap-2 px-1.5 py-1 text-sm rounded hover:bg-accent/60 opacity-60 hover:opacity-100 transition-opacity">
      <ThumbnailButton
        thumbnailUrl={candidate.thumbnailUrl}
        videoUrl={candidate.videoUrl}
        pickerVisual={candidate.pickerVisual}
        label={candidate.nodeLabel}
        onJump={onJump}
      />
      <div className="flex-1 min-w-0">
        <div className="truncate text-foreground flex items-baseline gap-1" title={`${candidate.nodeLabel}${direction === "source" ? ` → ${candidate.targetHandleLabel ?? candidate.targetHandle}` : ""}`}>
          <span className="truncate">{candidate.nodeLabel}</span>
          {direction === "source" && candidate.targetHandle && (
            // Source-direction rows can produce multiple candidates for
            // the same consumer node (one per accepted target handle).
            // Without this chip the rows are visually identical and the
            // user can't tell which handle a given Connect button will
            // wire to. Prefer the registry's friendly label (e.g. "Start
            // state", "Look"); fall back to the raw handle id when the
            // entry has no label.
            <span className="shrink-0 text-[12px] text-muted-foreground">
              → {candidate.targetHandleLabel ?? candidate.targetHandle}
            </span>
          )}
        </div>
        <NodeMetaLine nodeType={candidate.nodeType} configSummary={candidate.configSummary} />
      </div>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          type="button"
          aria-label={t("handle.focusNode", { label: candidate.nodeLabel })}
          title={t("handle.focus")}
          className="p-1 hover:bg-background rounded"
          onClick={(e) => {
            e.stopPropagation()
            onJump()
          }}
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("handle.connectNode", { label: candidate.nodeLabel })}
          title={t("handle.connect")}
          className="p-1 hover:bg-background hover:text-primary-ink rounded"
          onClick={(e) => {
            e.stopPropagation()
            onConnect()
          }}
        >
          <Link2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </li>
  )
}

// ─── Model-max overflow divider ────────────────────────────────────────────

function OverflowDivider({ providerLabel, refused }: { providerLabel: string; refused: boolean }) {
  const t = useT()
  return (
    <li
      aria-hidden
      className="pointer-events-none px-1.5 py-1 text-[11px] uppercase tracking-wide text-muted-foreground border-t border-dashed border-border/70 mt-1"
    >
      {t(refused ? "handle.beyondProviderMaxRefused" : "handle.beyondProviderMax", { provider: providerLabel })}
    </li>
  )
}

// ─── Thumbnail w/ hover-preview + click-to-jump ────────────────────────────

function ThumbnailButton({
  thumbnailUrl,
  videoUrl,
  pickerVisual,
  label,
  onJump,
}: {
  thumbnailUrl: string | undefined
  videoUrl: string | undefined
  pickerVisual: ReactNode | undefined
  label: string
  onJump: () => void
}) {
  const t = useT()
  // Preview only shows while the cursor is OVER the thumbnail itself; moving
  // anywhere else (including over the preview image — it's pointer-events-none)
  // hides it. The preview is portaled to document.body and positioned with
  // `fixed` so it escapes any ancestor `overflow: auto` clipping (e.g., the
  // popover scroll container when the row is near the bottom of the list).
  const [previewAnchor, setPreviewAnchor] = useState<DOMRect | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  // Coalesce scroll/resize re-anchoring into one rAF per frame so a fast
  // scroll doesn't fire getBoundingClientRect + setState on every event.
  const rafIdRef = useRef<number | null>(null)

  // The popover wrapper has its own overflow-y-auto. If the user scrolls
  // within the popover (or the window resizes) while a preview is showing,
  // the captured anchor.top/left drifts and the preview floats over the
  // wrong row. Install document-wide scroll (capture phase catches any
  // ancestor scroll container) + window resize listeners while the preview
  // is up; tear them down on hide. Listener identity is stable across
  // re-renders so we don't churn add/removeEventListener every frame.
  useEffect(() => {
    if (!previewAnchor) return
    const update = () => {
      // Skip if a frame is already queued — the latest rect wins at flush.
      if (rafIdRef.current !== null) return
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null
        const rect = btnRef.current?.getBoundingClientRect()
        if (rect) setPreviewAnchor(rect)
      })
    }
    document.addEventListener("scroll", update, true)
    window.addEventListener("resize", update)
    return () => {
      document.removeEventListener("scroll", update, true)
      window.removeEventListener("resize", update)
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
    }
    // Run once on open / once on close — we don't want to reinstall the
    // listener on every rect mutation, which is why we depend on the
    // "is the preview open?" boolean rather than the rect itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewAnchor === null])
  return (
    <div className="relative shrink-0">
      <button
        ref={btnRef}
        type="button"
        aria-label={t("handle.focusNode", { label })}
        title={t("handle.clickToFocus")}
        className={cn(
          "w-8 h-8 rounded overflow-hidden bg-muted flex items-center justify-center",
          "ring-0 hover:ring-2 hover:ring-primary/60 transition-shadow cursor-pointer",
        )}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          onJump()
        }}
        onMouseEnter={() => {
          // Only show preview when there's actual visual content to preview.
          if (!thumbnailUrl && !videoUrl && !pickerVisual) return
          const rect = btnRef.current?.getBoundingClientRect()
          if (rect) setPreviewAnchor(rect)
        }}
        onMouseLeave={() => setPreviewAnchor(null)}
      >
        {videoUrl ? (
          <video
            src={videoUrl}
            poster={thumbnailUrl}
            className="w-full h-full object-cover pointer-events-none"
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
          />
        ) : thumbnailUrl ? (
          // Cloudflare image-resize transform for cdn.nodaro.ai URLs.
          // Logical 32px × 3 (retina) = 96px wide variant; pass-through
          // for non-R2 URLs (e.g., http(s) uploads still hosted directly).
          <img
            src={optimizedImageUrl(thumbnailUrl, { width: 96, quality: 80 })}
            alt=""
            className="w-full h-full object-cover pointer-events-none"
          />
        ) : pickerVisual ? (
          <div className="w-full h-full pointer-events-none flex items-center justify-center [&>*]:max-w-full [&>*]:max-h-full">
            {pickerVisual}
          </div>
        ) : (
          <ImageIcon className="w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
        )}
      </button>
      {previewAnchor && (thumbnailUrl || videoUrl || pickerVisual) && typeof document !== "undefined" &&
        createPortal(
          <ThumbnailPreview
            anchor={previewAnchor}
            url={thumbnailUrl}
            videoUrl={videoUrl}
            pickerVisual={pickerVisual}
            alt={label}
          />,
          document.body,
        )}
    </div>
  )
}

function ThumbnailPreview({
  anchor,
  url,
  videoUrl,
  pickerVisual,
  alt,
}: {
  anchor: DOMRect
  url: string | undefined
  videoUrl: string | undefined
  pickerVisual: ReactNode | undefined
  alt: string
}) {
  // Render to the right of the thumbnail by default; flip to the left if
  // there isn't enough room before the viewport edge. Clamp vertically so
  // tall previews stay on screen. Renders an autoplaying <video> for media
  // nodes whose result is a video, otherwise an image, otherwise the
  // picker's in-node visual scaled up (for parameter pickers).
  const PREVIEW_MAX = 240
  const GAP = 8
  const fitsRight = anchor.right + GAP + PREVIEW_MAX <= window.innerWidth
  const left = fitsRight ? anchor.right + GAP : Math.max(8, anchor.left - GAP - PREVIEW_MAX)
  const top = Math.max(8, Math.min(anchor.top, window.innerHeight - PREVIEW_MAX - 8))
  return (
    <div
      className="fixed pointer-events-none z-[9999] bg-popover border border-border shadow-lg rounded p-1"
      style={{ left, top }}
    >
      {videoUrl ? (
        <video
          src={videoUrl}
          poster={url}
          className="rounded object-contain block"
          style={{ maxWidth: PREVIEW_MAX, maxHeight: PREVIEW_MAX }}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
        />
      ) : url ? (
        // Cloudflare image-resize transform for cdn.nodaro.ai URLs.
        // Logical 240px max × 2 (retina) = 480px wide variant; pass-through
        // for non-R2 URLs. Quality 85 (slight bump over thumb's 80) for the
        // larger preview surface.
        <img
          src={optimizedImageUrl(url, { width: 480, quality: 85 })}
          alt={alt}
          className="rounded object-contain block"
          style={{ maxWidth: PREVIEW_MAX, maxHeight: PREVIEW_MAX }}
        />
      ) : pickerVisual ? (
        <div
          className="flex items-center justify-center [&>*]:max-w-full [&>*]:max-h-full"
          style={{ width: PREVIEW_MAX, height: PREVIEW_MAX }}
        >
          {pickerVisual}
        </div>
      ) : null}
    </div>
  )
}
