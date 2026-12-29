/**
 * MobileAppShell — tab-based mobile orchestrator for the app runner.
 * Replaces the desktop PresentationView on mobile breakpoints.
 * Reads from existing stores and wires them to mobile-specific sub-components.
 */

import { model3dOutputOf } from "@nodaro/shared/media"
import { pressable } from "@/lib/pressable"
import { withListedReferenceTaskTypes } from "@nodaro/shared/nodes"
import { useState, useMemo, useCallback, useRef, useEffect } from "react"
import { useSearchParams, useNavigate } from "react-router-dom"
import { Play, PenLine, Loader2, Square } from "lucide-react"
import { useAuth, refreshAuth, setAuthFromTokens } from "@/hooks/use-auth"
import { selectActiveRunWalletRefusal, useAppRunnerStore } from "@/hooks/use-app-runner-store"
import { useRepairedVideoStates } from "@/hooks/use-repaired-video"
import { usePresentationStore } from "@/hooks/use-presentation-store"
import { appFieldValueOf, appOfferedValues } from "@/lib/app-left-out-choices"
import { useUserCredits, getCachedCredits, prefetchModelCredits, isModelUnpriced } from "@/ee/hooks/queries/use-credits-queries"
import { runGraphOf, useLiveRunFigure } from "@/hooks/use-live-run-estimate"
import { useChosenRecordingLengths } from "@/hooks/use-chosen-recording-lengths"
import { recordingLengthPending, runCostLabel } from "@/lib/run-price"
import { hasCredits } from "@/lib/edition"
import { spendableCredits } from "@/lib/spendable-credits"
import { useBillingSurface } from "@/hooks/use-billing-surface"
import { AUTH_REDIRECT_KEY } from "@/lib/storage-keys"
import { readLoginPopupSession } from "@/lib/popup-message"
import {
  getInputNodes,
  getOutputNodes,
  getOutputType,
  getNodeResult,
} from "@/lib/presentation-utils"
import { createClient } from "@/lib/supabase"
import { getActiveWorkspaceId } from "@/lib/workspace-context"
import { toast } from "sonner"
import { useT, tx } from "@/lib/i18n"
import { isVideoUrl } from "@/lib/media-type"
import { optimizedImageUrl } from "@/lib/image"
import type { WorkflowNode, PresentationDisplay } from "@/types/nodes"
import type { PublishedApp } from "@/lib/api"
import type { PresentationViewMode, PresentationSettings } from "@/hooks/use-workflow-store"

import { MobileAppHeader } from "./mobile-app-header"
import { MobileTabBar, type MobileTab } from "./mobile-tab-bar"
import { MobileStickyAction } from "./mobile-sticky-action"
import { RunSlotItem } from "./run-slot-item"
import { ORIGINAL_SLOT_ID } from "./types"
import type { useRunSlots } from "./use-run-slots"

import { InputCard } from "@/components/presentation/input-card"
import { useAppCloneInputs } from "@/components/presentation/use-app-clone-inputs"
import { appCloneTargetId } from "@/lib/app-clone-inputs"
import { OutputCard, type FieldBadgeEntry } from "@/components/presentation/output-card"
import { RunWalletNotice } from "@/components/wallet-refusal-note"
import { walletOfferToastArgs, walletRefusalOf } from "@/lib/wallet-refusal-copy"
import { useAppRunGatedIds } from "@/components/render/app-render-review"
import { anyOutputIsPreview, outputIsPreview } from "@/components/presentation/render-preview"
import { ConfigFieldRenderer } from "@/components/presentation/config-field-renderer"
import { RichtextBlock } from "@/components/presentation/richtext-block"
import { GroupCard } from "@/components/presentation/group-card"
import { getCardTitle as getCardTitleHelper, orderNodesByIds, getNodeResultWithInputFallback, type CardResult, areAllInputsFilled, resolveInputItems, resolveOutputItems, findExposableField, exposedFieldValue, exposedFieldDataKey } from "@/components/presentation/helpers"
import { mergeNodeInputOverrides } from "@nodaro/shared/apps"
import { calculateMonetizedCost } from "@nodaro/shared/credits"
import type { PresentationItem } from "@nodaro/shared/types"
import { patchAsRunValues } from "@/components/presentation/helpers"
import { useVideoLinkRightsVersion } from "@/lib/video-link-rights"
import { NodeConfigModal, CONFIG_INPUT_TYPES } from "@/components/presentation/node-config-modal"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { GetCreditsModal } from "@/ee/components/credits/GetCreditsModal"
import { PlatformPreview, PLATFORM_COLORS } from "@/components/nodes/platform-preview"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"
import { StatusBadge } from "@/components/presentation/output-cards/shared"
import { resolveAllowedModes, resolveViewMode } from "@/components/presentation/resolve-view-mode"
import {
  GalleryView,
  FullscreenView,
  CompareView,
  ChatView,
} from "@/components/presentation/views"
import { formatDate } from "@/lib/i18n/format"
import { SkipToContent } from "@/components/layout/skip-to-content"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// orderNodesByIds, getNodeResultWithInputFallback, areAllInputsFilled — imported from helpers

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface MobileAppShellProps {
  app: PublishedApp
  user: ReturnType<typeof useAuth>["user"]
  runSlots: ReturnType<typeof useRunSlots>
  cancel: () => void
  initialRunId?: string
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MobileAppShell({
  app,
  user,
  runSlots,
  cancel,
  initialRunId,
}: MobileAppShellProps) {
  useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const t = useT()

  // ---- Stores ----
  const presNodes = usePresentationStore((s) => s.nodes)
  const presEdges = usePresentationStore((s) => s.edges)
  const presNodeStates = useRepairedVideoStates(usePresentationStore((s) => s.nodeStates))
  const presInputValues = usePresentationStore((s) => s.inputValues)
  const leftOutChoices = usePresentationStore((s) => s.leftOutChoices)
  const presUpdateInput = usePresentationStore((s) => s.updateInputValue)
  const presRun = usePresentationStore((s) => s.run)
  const presEstimatedCost = usePresentationStore((s) => s.estimatedCost)
  const presPresentationSettings = usePresentationStore((s) => s.presentationSettings)
  const presExecutionStatus = usePresentationStore((s) => s.executionStatus)
  const presCompletedNodes = usePresentationStore((s) => s.completedNodes)
  const presTotalNodes = usePresentationStore((s) => s.totalNodes)

  const appRunnerInsufficientCredits = useAppRunnerStore((s) => s.insufficientCredits)
  const runStartWalletRefusal = useAppRunnerStore(selectActiveRunWalletRefusal)
  const appSupportsRemix = useAppRunnerStore((s) => s.app?.supportsRemix ?? false)
  const monetizationEnabled = useAppRunnerStore((s) => s.app?.monetizationEnabled ?? false)
  const monetizationFlatFee = useAppRunnerStore((s) => s.app?.monetizationFlatFee ?? 0)
  const monetizationPercent = useAppRunnerStore((s) => s.app?.monetizationPercent ?? 0)
  const combinedProgress = useAppRunnerStore((s) => s.combinedProgress)

  const { data: userCredits } = useUserCredits(user?.id)
  // Track A — does this DEPLOYMENT have a payer (not "am I the payer")? It is
  // what tells a `null` allowance apart from mainline's absent one: under a
  // payer, null is either the payer's own exemption (D13) or a figure the
  // server could not read, and `total` is the requester's FROZEN signup grant
  // in both — never a number this shell may refuse a run on.
  const { surface: billingSurface } = useBillingSurface()
  const deploymentPayer = billingSurface.deploymentPayer === true

  // ---- Derived node lists ----
  const inputNodes = useMemo(() => getInputNodes(presNodes, true), [presNodes])
  const outputNodes = useMemo(() => getOutputNodes(presNodes, presEdges, true), [presNodes, presEdges])

  const settings = presPresentationSettings
  const orderedInputNodes = useMemo(
    () => orderNodesByIds(inputNodes, settings.inputOrder),
    [inputNodes, settings.inputOrder],
  )
  const orderedOutputNodes = useMemo(
    () => orderNodesByIds(outputNodes, settings.outputOrder),
    [outputNodes, settings.outputOrder],
  )
  const inputNodeIdSet = useMemo(() => new Set(inputNodes.map((n) => n.id)), [inputNodes])

  const nodeMap = useMemo(() => new Map(presNodes.map((n) => [n.id, n])), [presNodes])

  // ---- Items-based input rendering (field items, groups, richtext) ----
  const inputItems = useMemo(() => resolveInputItems(settings), [settings.inputItems, settings.inputOrder])
  const outputItems = useMemo(() => resolveOutputItems(settings), [settings.outputItems, settings.outputOrder])

  // A clone node's "Your voice" card, appended to the inputs whatever the author
  // curated (decided 2026-11-13) — the same hook as the desktop runner: the app
  // ships its clones emptied, so the runner's own recordings and tick are inputs.
  const appClones = useAppCloneInputs({
    enabled: true,
    nodes: presNodes,
    inputValues: presInputValues,
    orderedInputNodes,
    inputItems,
    userId: user?.id,
    edges: presEdges,
    settings,
  })
  const runnerInputNodes = appClones.inputNodes
  const runnerInputItems = appClones.inputItems
  const useItemsRendering = runnerInputItems && runnerInputItems.length > 0
  const useOutputItemsRendering = outputItems && outputItems.length > 0

  const findFieldDef = useCallback(
    (nodeId: string, fieldKey: string) => {
      return findExposableField(nodeMap.get(nodeId), fieldKey)
    },
    [nodeMap],
  )

  // ---- Execution derived state ----
  const isRunning = presExecutionStatus === "running"
  const suppressOutputFallback = runSlots.activeSlotId !== null && runSlots.activeSlotId !== ORIGINAL_SLOT_ID
  const inputsReadOnly = runSlots.inputsReadOnlyValue
  // The SAME live estimate the desktop runner prices (fan-out, per-minute
  // renders, the user's own input values) — never only the store's seeded
  // figure, which is the server's static, edge-less estimate and under-quoted a
  // per-minute render as one minute. The live figure is BASE credits; the seeded
  // one is already marked up, so it is used as-is until the first compute.
  // The recordings the user chose, read for their length (decided 2026-10-07).
  const chosenRecordingLengths = useChosenRecordingLengths(inputNodes, presInputValues)
  const liveFigure = useLiveRunFigure(
    { nodes: presNodes, edges: presEdges, inputValues: presInputValues, enabled: hasCredits(), signedIn: !!user, mediaLengths: chosenRecordingLengths },
    { getCachedCredits, prefetchModelCredits, isModelUnpriced },
  )
  const liveBaseEstimate = liveFigure.total
  // The run's graph, for the cards whose choices follow what the run starts from.
  const runGraph = useMemo(() => runGraphOf({ nodes: presNodes, edges: presEdges, inputValues: presInputValues }), [presNodes, presEdges, presInputValues])
  // The live figure holds a metered LLM call's estimate: the Run label reads
  // `≈N` (spec §8.5), marked up or not. Until the live figure is in, the
  // seeded server figure says itself whether it is one (`estimatedCostIsEstimate`, Task 12).
  const seededIsEstimate = usePresentationStore((s) => s.estimatedCostIsEstimate)
  const estimateIsApprox = liveBaseEstimate > 0 ? liveFigure.estimate : seededIsEstimate
  const estimatedCost = useMemo(() => {
    if (liveBaseEstimate <= 0) return presEstimatedCost
    return monetizationEnabled
      ? calculateMonetizedCost(liveBaseEstimate, monetizationFlatFee ?? 0, monetizationPercent ?? 0)
      : liveBaseEstimate
  }, [liveBaseEstimate, presEstimatedCost, monetizationEnabled, monetizationFlatFee, monetizationPercent])

  // Track A (D12, ruling R-A) — the gate figure, not `total`: under a
  // deployment payer that field is the runner's FROZEN signup grant. The
  // allowance binds only once the server says `enforced`, and until then this
  // precheck STANDS DOWN (`gateApplies`) rather than falling back to a grant
  // nothing debits — the payer's pool is what pays, and the server is what
  // refuses. So does a null allowance on a payer instance, which is the payer
  // itself or a read that failed. Mainline and the post-flip instance gate
  // exactly as before.
  const needsMoreCredits = useMemo(() => {
    if (!user || !hasCredits() || !userCredits || estimatedCost <= 0) return false
    const { figure, gateApplies } = spendableCredits(userCredits, deploymentPayer)
    return gateApplies && figure < estimatedCost
  }, [user, userCredits, estimatedCost, deploymentPayer])

  // The app's listing until the user's recording and its length are known,
  // then the exact figure (decided 2026-10-07).
  const listedPrice = usePresentationStore((s) => s.listedPrice)
  const costLabel = hasCredits()
    ? runCostLabel({
        exact: estimatedCost,
        estimate: estimateIsApprox,
        listing: listedPrice,
        pending: recordingLengthPending(inputNodes, presInputValues, chosenRecordingLengths),
        plusPerMinute: (n) => t("credits.plusPerMinute", { n }),
        plusPerItem: (n) => t("credits.plusPerItem", { n }),
      })
    : ""

  // A Video URL input's content rights box is read inside (`isVideoLinkRightsTicked`): its version re-reads on a tick.
  const rightsVersion = useVideoLinkRightsVersion()
  // Run waits for every clone's recordings and the runner's own tick too (the card says so).
  const allInputsFilled = useMemo(
    () => areAllInputsFilled(orderedInputNodes, presInputValues, { nodes: presNodes, edges: presEdges }) && appClones.ready,
    [orderedInputNodes, presInputValues, presNodes, presEdges, rightsVersion, appClones.ready],
  )

  // ---- Local state ----
  const [activeTab, setActiveTab] = useState<MobileTab>(initialRunId ? "outputs" : "inputs")
  const [hasUnseenOutputs, setHasUnseenOutputs] = useState(false)
  const [showGetCreditsModal, setShowGetCreditsModal] = useState(false)
  const [configNode, setConfigNode] = useState<WorkflowNode | null>(null)
  const [lightboxNodeId, setLightboxNodeId] = useState<string | null>(null)
  const [isRemixing, setIsRemixing] = useState(false)

  // Auto-create new run after login redirect (?newrun=1)
  const newRunHandled = useRef(false)
  useEffect(() => {
    if (newRunHandled.current) return
    if (!user) return
    const params = new URLSearchParams(window.location.search)
    if (params.get("newrun") === "1") {
      newRunHandled.current = true
      runSlots.handleCreateNew()
      setActiveTab("inputs")
      // Clean up the URL param
      params.delete("newrun")
      const clean = params.toString()
      window.history.replaceState({}, "", window.location.pathname + (clean ? `?${clean}` : ""))
    }
  }, [user, runSlots])

  // Scroll position preservation per tab
  const scrollPositions = useRef<Record<string, number>>({ inputs: 0, outputs: 0, runs: 0 })
  const contentRef = useRef<HTMLElement>(null)

  // ---- Swipe between runs on outputs tab ----
  const touchStartY = useRef<number | null>(null)
  const swipeHandled = useRef(false)

  const handleOutputTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY
    swipeHandled.current = false
  }, [])

  const handleOutputTouchEnd = useCallback((e: React.TouchEvent) => {
    if (touchStartY.current === null || swipeHandled.current) return
    const deltaY = e.changedTouches[0].clientY - touchStartY.current
    touchStartY.current = null
    if (Math.abs(deltaY) < 80) return // threshold

    const slots = runSlots.slots
    if (slots.length < 2) return
    const currentIdx = slots.findIndex((s) => s.id === runSlots.activeSlotId)
    if (currentIdx === -1) return

    if (deltaY > 0 && currentIdx > 0) {
      // Swipe down → previous run
      swipeHandled.current = true
      runSlots.handleSelectSlot(slots[currentIdx - 1].id)
    } else if (deltaY < 0 && currentIdx < slots.length - 1) {
      // Swipe up → next run
      swipeHandled.current = true
      runSlots.handleSelectSlot(slots[currentIdx + 1].id)
    }
  }, [runSlots])

  // ---- View mode (URL-synced) ----
  const urlViewMode = searchParams.get("view") as PresentationViewMode | null
  const allowedModes = resolveAllowedModes(settings, true)
  const viewMode: PresentationViewMode = resolveViewMode(settings, urlViewMode, true)
  // Non-standard views (gallery/fullscreen/compare) override the tab content
  const isViewOverride = viewMode === "gallery" || viewMode === "fullscreen" || viewMode === "compare" || viewMode === "chat"

  const handleViewModeChange = useCallback((newMode: PresentationViewMode) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (newMode === "horizontal" || newMode === "vertical") {
        next.delete("view")
      } else {
        next.set("view", newMode)
      }
      return next
    }, { replace: true })
  }, [setSearchParams])

  const handleExitViewOverride = useCallback(
    () => handleViewModeChange("horizontal"),
    [handleViewModeChange],
  )

  const updatePresPresentationSettings = useCallback(
    (patch: Partial<PresentationSettings>) => {
      usePresentationStore.setState((prev) => ({
        presentationSettings: { ...prev.presentationSettings, ...patch },
      }))
    },
    [],
  )

  // ---- Auto-tab-switch on execution complete ----
  const prevStatus = useRef(presExecutionStatus)
  useEffect(() => {
    if (prevStatus.current === "running" && presExecutionStatus === "completed") {
      setActiveTab("outputs")
      setHasUnseenOutputs(false)
    } else if (
      prevStatus.current !== presExecutionStatus &&
      presExecutionStatus === "completed" &&
      activeTab !== "outputs"
    ) {
      // Only set badge on actual status transitions, not on tab switches
      setHasUnseenOutputs(true)
    }
    prevStatus.current = presExecutionStatus
  }, [presExecutionStatus, activeTab])

  // Clear badge on manual switch to outputs
  useEffect(() => {
    if (activeTab === "outputs") setHasUnseenOutputs(false)
  }, [activeTab])

  // ---- Auto-open credits modal on insufficient credits ----
  useEffect(() => {
    if (appRunnerInsufficientCredits) {
      setShowGetCreditsModal(true)
    }
  }, [appRunnerInsufficientCredits])


  // ---- Scroll position save/restore ----
  const handleTabChange = useCallback((tab: MobileTab) => {
    // Save current scroll
    if (contentRef.current) {
      scrollPositions.current[activeTab] = contentRef.current.scrollTop
    }
    setActiveTab(tab)
    // Restore after paint
    requestAnimationFrame(() => {
      if (contentRef.current) {
        contentRef.current.scrollTop = scrollPositions.current[tab] ?? 0
      }
    })
  }, [activeTab])

  // ---- Node status / result callbacks (replicate PresentationView fullscreen logic) ----
  const getNodeStatus = useCallback(
    (nodeId: string): "idle" | "waiting" | "running" | "completed" | "failed" => {
      const state = presNodeStates[nodeId]
      if (!state) return "idle"
      if (state.status === "running") return "running"
      if (state.status === "completed") return "completed"
      if (state.status === "failed") return "failed"
      if (state.status === "pending") return "waiting"
      return "idle"
    },
    [presNodeStates],
  )

  // Nodes that waited for Render final in the run on show: their cards say so
  // (OutputCard) and never fall back to the snapshot's output.
  const gatedNodeIds = useAppRunGatedIds()

  const getFullscreenResult = useCallback(
    (nodeId: string): CardResult => {
      if (gatedNodeIds?.has(nodeId)) return { url: undefined, text: undefined }
      const state = presNodeStates[nodeId]
      if (state?.output) {
        const output = state.output as Record<string, unknown>
        const url = (output.url ?? output.imageUrl ?? output.videoUrl ?? output.audioUrl ?? output.resultUrl) as string | undefined
        const text = output.text as string | undefined
        if (url || text) return { url, text }
        // A 3D model result: a file, named apart from url (nothing shows it as a medium).
        const model = model3dOutputOf(output)
        if (model) return { url: undefined, text: undefined, model }
      }
      // Check input values — only for input nodes
      if (inputNodeIdSet.has(nodeId)) {
        const inputUrl = presInputValues[nodeId]?.url as string | undefined
        if (inputUrl) return { url: inputUrl, text: undefined }
      }
      if (suppressOutputFallback) return { url: undefined, text: undefined }
      const node = nodeMap.get(nodeId)
      if (!node) return { url: undefined, text: undefined }
      return getNodeResultWithInputFallback(node)
    },
    [presNodeStates, presInputValues, nodeMap, suppressOutputFallback, inputNodeIdSet, gatedNodeIds],
  )

  const getCardTitle = useCallback(
    (node: WorkflowNode) => getCardTitleHelper(node, settings.cardMeta),
    [settings.cardMeta],
  )

  const handleOpenMedia = setLightboxNodeId

  // Extract listResults for gallery/individual display (mirrors PresentationView)
  const getListResults = useCallback(
    (node: WorkflowNode): { listResults?: string[]; iterationTotal?: number; iterationCompleted?: number } => {
      const nodeState = presNodeStates[node.id]
      if (nodeState?.output) {
        const output = nodeState.output as Record<string, unknown>
        const listResults = output.listResults as string[] | undefined
        if (listResults && listResults.length > 0) {
          const stateRecord = nodeState as unknown as Record<string, unknown>
          return {
            listResults,
            iterationTotal: stateRecord.iterationTotal as number | undefined,
            iterationCompleted: stateRecord.iterationCompleted as number | undefined,
          }
        }
        // Check generatedResults array
        const results = output.generatedResults as Array<{ url?: string; text?: string }> | undefined
        if (results && results.length > 1) {
          const allOutputs = results.map((r) => r.url || r.text || "").filter((v) => v.length > 0)
          if (allOutputs.length > 1) return { listResults: allOutputs }
        }
      }
      return {}
    },
    [presNodeStates],
  )

  // Per-node single-key `inputValues` slice + merged `display`, both with stable
  // identity so the memoized InputCard bails out: a keystroke only changes the
  // touched node's slice identity, leaving every other card's props equal.
  const inputSliceCache = useRef(new Map<string, { slice: unknown; map: Record<string, Record<string, unknown>> }>())
  const getInputSliceMap = useCallback((cardId: string): Record<string, Record<string, unknown>> => {
    // A "Your voice" card reads (and writes) its clone node's values.
    const nodeId = appCloneTargetId(cardId) ?? cardId
    const slice = presInputValues[nodeId]
    const cached = inputSliceCache.current.get(nodeId)
    if (cached && cached.slice === slice) return cached.map
    const map = slice !== undefined ? { [nodeId]: slice } : {}
    inputSliceCache.current.set(nodeId, { slice, map })
    return map
  }, [presInputValues])

  const displayCache = useRef(new Map<string, { node: unknown; card: unknown; merged: PresentationDisplay }>())
  const getMergedDisplay = useCallback((node: WorkflowNode): PresentationDisplay => {
    const nodeDisplay = (node.data as Record<string, unknown>).presentationDisplay as PresentationDisplay | undefined
    const cardDisplay = settings.cardMeta?.[node.id]?.display
    const cached = displayCache.current.get(node.id)
    if (cached && cached.node === nodeDisplay && cached.card === cardDisplay) return cached.merged
    const merged = { ...nodeDisplay, ...cardDisplay }
    displayCache.current.set(node.id, { node: nodeDisplay, card: cardDisplay, merged })
    return merged
  }, [settings.cardMeta])

  // ---- Item-based input renderer (mirrors PresentationView renderInputItem) ----
  const renderInputItem = useCallback(
    (item: PresentationItem): React.ReactNode => {
      switch (item.type) {
        case "node": {
          const node = nodeMap.get(item.nodeId) ?? appClones.cloneNodeMap.get(item.nodeId)
          if (!node) return null
          return (
            <InputCard
              node={node}
              nodes={presNodes}
              edges={presEdges}
              isFullscreen
              inputValues={getInputSliceMap(node.id)}
              onUpdateInput={presUpdateInput}
              readOnly={inputsReadOnly || isRunning}
              onOpenMedia={handleOpenMedia}
              onOpenConfig={setConfigNode}
              display={getMergedDisplay(node)}
              maxLength={item.maxLength}
            />
          )
        }
        case "field": {
          const node = nodeMap.get(item.nodeId)
          if (!node) return null
          const fieldDef = findFieldDef(item.nodeId, item.field)
          if (!fieldDef) return null
          const nodeData = (node.data ?? {}) as Record<string, unknown>
          const inputVals = presInputValues[item.nodeId]
          const mergedNodeData = inputVals ? mergeNodeInputOverrides(node.type, nodeData, inputVals) : nodeData
          const dataKey = exposedFieldDataKey(node, item.field)
          const currentValue = exposedFieldValue(node, item.field, inputVals, fieldDef)
          const customTitle = settings.cardMeta?.[item.id]?.title
          return (
            <ConfigFieldRenderer
              nodeType={node.type ?? ""}
              field={dataKey}
              value={currentValue}
              nodeData={mergedNodeData}
              nodeId={item.nodeId}
              runGraph={runGraph}
              onChange={(v) => presUpdateInput(item.nodeId, dataKey, v)}
              onPatch={(patch) => {
                for (const [k, v] of Object.entries(patchAsRunValues(patch))) presUpdateInput(item.nodeId, k, v)
              }}
              // The choices the app left out at publish are not offered (lib/app-left-out-choices.ts).
              allowedValues={appOfferedValues(leftOutChoices, item.nodeId, dataKey, item.allowedValues, appFieldValueOf(presNodes, presInputValues))}
              maxLength={item.maxLength}
              readOnly={inputsReadOnly || isRunning}
              customLabel={customTitle}
            />
          )
        }
        case "richtext":
          return <RichtextBlock content={item.content} />
        case "group":
          return (
            <GroupCard
              title={item.title}
              showTitle={item.showTitle ?? true}
              showBackground={item.showBackground ?? true}
            >
              {item.items.map((child) => (
                <div key={child.type === "node" ? child.nodeId : child.id}>
                  {renderInputItem(child)}
                </div>
              ))}
            </GroupCard>
          )
        default:
          return null
      }
    },
    [nodeMap, appClones.cloneNodeMap, presNodes, presEdges, presInputValues, runGraph, presUpdateInput, inputsReadOnly, isRunning, handleOpenMedia, setConfigNode, findFieldDef, settings.cardMeta, getInputSliceMap, getMergedDisplay, leftOutChoices],
  )

  // ---- Media lightbox ----
  // Only compute media items when lightbox is open — avoids recalculating on every nodeStates poll
  const mediaItems = useMemo(() => {
    if (!lightboxNodeId) return []
    const items: { nodeId: string; type: "image" | "video"; url: string; quality?: "proxy" }[] = []
    for (const node of [...orderedInputNodes, ...orderedOutputNodes]) {
      const outputType = getOutputType(node.type)
      if (outputType !== "image" && outputType !== "video") continue
      const result = getFullscreenResult(node.id)
      if (!result.url) continue
      // A render's take says it is a Preview: the same read the output card
      // makes, by the url on show (render-preview.ts).
      const runOutput = presNodeStates[node.id]?.output as Record<string, unknown> | undefined
      const preview = outputIsPreview(node.type, node.data as Record<string, unknown>, runOutput, result.url)
      items.push({ nodeId: node.id, type: outputType, url: result.url, ...(preview ? { quality: "proxy" as const } : {}) })
    }
    return items
  }, [lightboxNodeId, orderedInputNodes, orderedOutputNodes, getFullscreenResult, presNodeStates])

  const lightboxIndex = lightboxNodeId ? mediaItems.findIndex((m) => m.nodeId === lightboxNodeId) : -1
  const lightboxItem = lightboxIndex >= 0 ? mediaItems[lightboxIndex] : null

  const handleLightboxPrev = useCallback(() => {
    if (lightboxIndex > 0) setLightboxNodeId(mediaItems[lightboxIndex - 1].nodeId)
  }, [lightboxIndex, mediaItems])
  const handleLightboxNext = useCallback(() => {
    if (lightboxIndex < mediaItems.length - 1) setLightboxNodeId(mediaItems[lightboxIndex + 1].nodeId)
  }, [lightboxIndex, mediaItems])

  // ---- Run click ----
  const handleRunClick = useCallback(() => {
    if (!user) {
      openLoginPopup()
      return
    }
    presRun()
    setActiveTab("outputs")
  }, [user, presRun, navigate])

  // ---- Remix ----
  const handleRemix = useCallback(async () => {
    if (!user) {
      openLoginPopup()
      return
    }
    const appData = useAppRunnerStore.getState().app
    if (!appData) return

    setIsRemixing(true)
    try {
      const supabase = createClient()
      const REMIX_PROJECT_NAME = "Remixed Apps"
      const { data: existing } = await supabase
        .from("projects")
        .select("id")
        .eq("user_id", user.id)
        .eq("name", REMIX_PROJECT_NAME)
        .limit(1)

      let projectId: string
      if (existing && existing.length > 0) {
        projectId = existing[0].id
      } else {
        const { data: newProject, error: projErr } = await supabase
          .from("projects")
          // The remix lands where the person is working, not always in
          // their private space.
          .insert({ user_id: user.id, name: REMIX_PROJECT_NAME, workspace_id: getActiveWorkspaceId() })
          .select("id")
          .single()
        if (projErr || !newProject) throw new Error(tx("runner.failedCreateProject"))
        projectId = newProject.id
      }

      // The remix starts with no thumbnail: the app's preview is its author's pick, never the
      // remixer's, and a template published from the remix reads its preview from what ships.
      const { data: wf, error: wfErr } = await supabase
        .from("workflows")
        .insert({
          project_id: projectId,
          user_id: user.id,
          name: `${appData.name} (Remix)`,
          nodes: JSON.parse(JSON.stringify(withListedReferenceTaskTypes(appData.snapshotNodes))),
          edges: JSON.parse(JSON.stringify(appData.snapshotEdges)),
          settings: JSON.parse(JSON.stringify(appData.snapshotSettings)),
          thumbnail_url: null,
        })
        .select("id")
        .single()

      if (wfErr || !wf) throw new Error(tx("runner.failedCreateWorkflow"))
      window.open(`/projects/${projectId}/workflows/${wf.id}`, "_blank")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tx("runner.failedRemixApp"), ...walletOfferToastArgs(err))
    } finally {
      setIsRemixing(false)
    }
  }, [user, navigate])

  // ---- Login popup (stays on app page) ----
  const openLoginPopup = useCallback((onSuccess?: () => void) => {
    const w = 500, h = 650
    const left = window.screenX + (window.outerWidth - w) / 2
    const top = window.screenY + (window.outerHeight - h) / 2
    const popup = window.open(
      `${window.location.origin}/login`,
      "nodaro-login",
      `width=${w},height=${h},left=${left},top=${top},popup=1`,
    )
    if (!popup) {
      // Popup blocked — fall back to redirect
      const returnUrl = window.location.pathname + window.location.search
      localStorage.setItem(AUTH_REDIRECT_KEY, returnUrl)
      navigate(`/login?redirect=${encodeURIComponent(returnUrl)}`)
      return
    }
    // Only the pop-up opened above, on this origin, may hand over a session.
    const handleAuthMessage = (event: MessageEvent) => {
      const session = readLoginPopupSession(event, popup, window.location.origin)
      if (!session) return
      window.removeEventListener("message", handleAuthMessage)
      clearInterval(interval)
      setAuthFromTokens(session.accessToken, session.refreshToken)
      onSuccess?.()
    }
    window.addEventListener("message", handleAuthMessage)
    const interval = setInterval(() => {
      if (popup.closed) {
        clearInterval(interval)
        window.removeEventListener("message", handleAuthMessage)
        refreshAuth()
      }
    }, 500)
  }, [navigate])

  const handleSignIn = useCallback(() => openLoginPopup(), [openLoginPopup])

  // ---- Pre-compute field badges for output nodes ----
  const fieldBadgesByNode = useMemo(() => {
    if (!outputItems) return new Map<string, FieldBadgeEntry[]>()
    const map = new Map<string, FieldBadgeEntry[]>()
    const walkItems = (items: PresentationItem[]) => {
      for (const item of items) {
        if (item.type === "field") {
          const fieldDef = findFieldDef(item.nodeId, item.field)
          const fieldNode = nodeMap.get(item.nodeId)
          if (fieldDef && fieldNode) {
            const value = exposedFieldValue(fieldNode, item.field, presInputValues[item.nodeId], fieldDef)
            const nodeData = mergeNodeInputOverrides(fieldNode.type, (fieldNode.data ?? {}) as Record<string, unknown>, presInputValues[item.nodeId] ?? {})
            const existing = map.get(item.nodeId)
            if (existing) {
              existing.push({ id: item.id, fieldDef, value, nodeData })
            } else {
              map.set(item.nodeId, [{ id: item.id, fieldDef, value, nodeData }])
            }
          }
        }
        if (item.type === "group") walkItems(item.items)
      }
    }
    walkItems(outputItems)
    return map
  }, [outputItems, findFieldDef, nodeMap, presInputValues])

  // ---- Render output card (replicate PresentationView logic) ----
  const renderOutputCard = useCallback((node: WorkflowNode) => {
    // Social media format: show PlatformPreview with platform badge
    if (node.type === "social-media-format") {
      const nodeData = node.data as Record<string, unknown>
      const result = getFullscreenResult(node.id)
      const status = getNodeStatus(node.id)
      const platform = (nodeData.platform as string) ?? "instagram"
      return (
        <div
          key={node.id}
          className="rounded-lg border border-border bg-card overflow-hidden cursor-pointer"
          {...pressable(() => setConfigNode(node))}
        >
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-xs font-medium text-foreground">{getCardTitle(node)}</span>
            <div className="flex items-center gap-2">
              <span
                className="text-[11px] px-1.5 py-0.5 rounded-full font-medium"
                style={{
                  backgroundColor: (PLATFORM_COLORS[platform as keyof typeof PLATFORM_COLORS] ?? "#888") + "20",
                  color: PLATFORM_COLORS[platform as keyof typeof PLATFORM_COLORS] ?? "#888",
                }}
              >
                {PLATFORM_LABELS[platform as keyof typeof PLATFORM_LABELS] ?? platform}
              </span>
              <StatusBadge status={status} />
            </div>
          </div>
          <div className="flex items-center justify-center py-2 scale-75 origin-center" style={{ height: "200px" }}>
            <PlatformPreview
              platform={platform as "instagram"}
              specKey={(nodeData.specKey as string) ?? ""}
              mediaUrl={result.url}
              isVideo={result.url ? isVideoUrl(result.url) : undefined}
              caption={(nodeData.formattedText as string) ?? ""}
              size="sm"
            />
          </div>
        </div>
      )
    }

    // Config-type output nodes open a modal
    if (node.type && CONFIG_INPUT_TYPES.has(node.type)) {
      const label = getCardTitle(node)
      const resultData = getNodeResult(node.data as Record<string, unknown>)
      const mediaType = getOutputType(node.type)
      return (
        <button
          key={node.id}
          type="button"
          onClick={() => setConfigNode(node)}
          className="w-full text-start rounded-lg border border-border bg-card hover:bg-accent/50 transition-colors cursor-pointer overflow-hidden"
        >
          {resultData.url && mediaType === "image" && (
            <img src={optimizedImageUrl(resultData.url)} alt={label} className="w-full h-32 object-cover" />
          )}
          {resultData.url && mediaType === "video" && (
            <video src={resultData.url} muted playsInline className="w-full h-32 object-cover" />
          )}
          <div className="p-3">
            <p className="text-sm font-medium text-foreground">{label}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t("present.clickToEditSettings")}</p>
          </div>
        </button>
      )
    }

    // Standard output card
    const outputType = getOutputType(node.type)
    const status = getNodeStatus(node.id)
    const result = getFullscreenResult(node.id)
    const progress = combinedProgress[node.id]
    const nodeDisplay = (node.data as Record<string, unknown>).presentationDisplay as PresentationDisplay | undefined
    const cardDisplay = settings.cardMeta?.[node.id]?.display
    const elementSize = cardDisplay?.elementSize ?? nodeDisplay?.elementSize ?? "md"
    const fieldBadges = fieldBadgesByNode.get(node.id)
    const displayMode = settings.outputDisplayModes?.[node.id] ?? "individual"
    const { listResults, iterationTotal, iterationCompleted } = getListResults(node)
    // A render's take says it is a Preview (F1): from the run on show, else the
    // node's saved take (render-preview.ts).
    const nodeData = node.data as Record<string, unknown>
    const runOutput = presNodeStates[node.id]?.output as Record<string, unknown> | undefined

    // Gallery mode: single card with all results
    if (listResults && listResults.length > 1 && displayMode === "gallery") {
      return (
        <OutputCard
          key={node.id}
          nodeId={node.id} nodeType={node.type}
          label={getCardTitle(node)}
          outputType={outputType}
          status={status}
          url={result.url}
          text={result.text}
          onOpenMedia={handleOpenMedia}
          progress={progress}
          listResults={listResults}
          displayMode="gallery"
          iterationTotal={iterationTotal}
          iterationCompleted={iterationCompleted}
          elementSize={elementSize}
          fieldBadges={fieldBadges}
          clipOutput={runOutput}
          preview={anyOutputIsPreview(node.type, nodeData, runOutput, listResults)}
          walletRefusal={walletRefusalOf(presNodeStates[node.id])}
        />
      )
    }

    // Individual mode with listResults: render multiple OutputCard instances
    if (listResults && listResults.length > 1 && displayMode === "individual") {
      return (
        <div className="flex flex-col gap-2">
          {listResults.filter(Boolean).map((resultUrl, i) => (
            <OutputCard
              key={`${node.id}-${i}`}
              nodeId={node.id} nodeType={node.type}
              label={`${getCardTitle(node)} #${i + 1}`}
              outputType={outputType}
              status={status}
              url={outputType !== "text" ? resultUrl : undefined}
              text={outputType === "text" ? resultUrl : undefined}
              onOpenMedia={handleOpenMedia}
              elementSize={elementSize}
              fieldBadges={i === 0 ? fieldBadges : undefined}
              clipOutput={(runOutput?.listResultStamps as unknown[] | undefined)?.[i] ?? (resultUrl === runOutput?.videoUrl ? runOutput : undefined)}
              preview={outputIsPreview(node.type, nodeData, runOutput, resultUrl)}
              walletRefusal={walletRefusalOf(presNodeStates[node.id])}
            />
          ))}
        </div>
      )
    }

    return (
      <OutputCard
        key={node.id}
        nodeId={node.id} nodeType={node.type}
        label={getCardTitle(node)}
        outputType={outputType}
        status={status}
        url={result.url}
        text={result.text}
        model={result.model}
        onOpenMedia={handleOpenMedia}
        progress={progress}
        elementSize={elementSize}
        fieldBadges={fieldBadges}
        clipOutput={runOutput}
        preview={outputIsPreview(node.type, nodeData, runOutput)}
        walletRefusal={walletRefusalOf(presNodeStates[node.id])}
      />
    )
  }, [getNodeStatus, getFullscreenResult, getCardTitle, handleOpenMedia, combinedProgress, settings.cardMeta, fieldBadgesByNode, settings.outputDisplayModes, getListResults, presNodeStates, t])

  // ---- Item-based output renderer (mirrors PresentationView renderOutputItem) ----
  const renderOutputItem = useCallback(
    (item: PresentationItem): React.ReactNode => {
      switch (item.type) {
        case "node":
        case "output": {
          const node = nodeMap.get(item.nodeId)
          if (!node) return null
          return renderOutputCard(node)
        }
        case "field":
          return null
        case "richtext":
          return <RichtextBlock content={item.content} />
        case "group":
          return (
            <GroupCard
              title={item.title}
              showTitle={item.showTitle ?? true}
              showBackground={item.showBackground ?? true}
            >
              {item.items.map((child) => (
                <div key={child.type === "node" ? child.nodeId : child.id}>
                  {renderOutputItem(child)}
                </div>
              ))}
            </GroupCard>
          )
        default:
          return null
      }
    },
    [nodeMap, renderOutputCard],
  )

  // ---- View props for override views (gallery/fullscreen/compare) ----
  // A render's take says it is a Preview (F1): the run on show, else the node's saved take.
  const isPreview = useCallback((nodeId: string, url?: string) => {
    const node = [...orderedInputNodes, ...orderedOutputNodes].find((n) => n.id === nodeId)
    if (!node) return false
    const runOutput = presNodeStates[nodeId]?.output as Record<string, unknown> | undefined
    return outputIsPreview(node.type, node.data as Record<string, unknown>, runOutput, url)
  }, [orderedInputNodes, orderedOutputNodes, presNodeStates])

  const viewProps = useMemo(() => ({
    orderedInputNodes,
    orderedOutputNodes,
    getNodeStatus,
    getResult: getFullscreenResult,
    getCardTitle,
    isPreview,
    onOpenMedia: handleOpenMedia,
    onOpenConfig: setConfigNode,
  }), [orderedInputNodes, orderedOutputNodes, getNodeStatus, getFullscreenResult, getCardTitle, isPreview, handleOpenMedia])

  // ---- Version data ----
  const versions = runSlots.versions
  const hasMultipleVersions = versions.length > 1

  // ---- Header ----
  const executionStatusForHeader = presExecutionStatus === "loading" ? "idle" : presExecutionStatus

  // ---- Content height accounting for header + tab bar + sticky action ----
  // Header ~48px, tab bar ~56px, sticky action ~56px
  const showStickyAction = activeTab === "inputs" && !inputsReadOnly && !isViewOverride
  const bottomPadding = showStickyAction ? "calc(112px + var(--safe-area-bottom, 0px))" : "calc(56px + var(--safe-area-bottom, 0px))"

  // Input-card renderer for the chat composer (the shell otherwise inlines InputCard).
  const renderChatInputCard = useCallback((node: WorkflowNode, variant?: "composer") => (
    <InputCard
      node={node}
      variant={variant}
      isFullscreen
      inputValues={getInputSliceMap(node.id)}
      onUpdateInput={presUpdateInput}
      readOnly={inputsReadOnly || isRunning}
      onOpenMedia={handleOpenMedia}
      onOpenConfig={setConfigNode}
      display={getMergedDisplay(node)}
      nodes={presNodes}
      edges={presEdges}
    />
  ), [getInputSliceMap, presUpdateInput, inputsReadOnly, isRunning, handleOpenMedia, setConfigNode, getMergedDisplay, presNodes, presEdges])

  return (
    <div className="h-[100dvh] flex flex-col bg-background text-foreground">
      <SkipToContent />
      {/* Header */}
      <MobileAppHeader
        appName={app.name}
        completedNodes={presCompletedNodes}
        totalNodes={presTotalNodes}
        executionStatus={executionStatusForHeader}
        userId={user?.id}
        userEmail={user?.email ?? undefined}
        onSignIn={handleSignIn}
        onSignOut={async () => {
          const supabase = (await import("@/lib/supabase")).createClient()
          await supabase.auth.signOut()
          // Stay on the app page instead of redirecting to /login
        }}
        onGetCredits={() => setShowGetCreditsModal(true)}
        onNewRun={() => {
          if (!user) {
            openLoginPopup(() => {
              runSlots.handleCreateNew()
              setActiveTab("inputs")
            })
            return
          }
          runSlots.handleCreateNew()
          setActiveTab("inputs")
        }}
        supportsRemix={appSupportsRemix}
        onRemix={handleRemix}
        isRemixing={isRemixing}
        nodes={presNodes}
        presentationSettings={settings}
        onUpdateSettings={updatePresPresentationSettings}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        allowedModes={allowedModes}
        versions={versions}
        selectedVersion={runSlots.selectedVersion}
        onSelectVersion={runSlots.setSelectedVersion}
        latestVersion={runSlots.latestVersion}
      />

      {/* Content area */}
      <main
        id="main"
        tabIndex={-1}
        ref={contentRef}
        className="flex-1 overflow-y-auto focus:outline-none"
        style={{
          paddingTop: "calc(48px + var(--safe-area-top, 0px))",
          paddingBottom: isViewOverride ? "0px" : bottomPadding,
        }}
      >
        {runSlots.isLoadingRun ? (
          <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
            <Loader2 className="h-8 w-8 animate-spin opacity-40" />
            <p className="mt-3 text-sm">{t("runner.loadingRun")}</p>
          </div>
        ) : isViewOverride ? (
          // View mode override: render the full view component
          viewMode === "gallery" ? (
            <GalleryView {...viewProps} />
          ) : viewMode === "fullscreen" ? (
            <div onTouchStart={handleOutputTouchStart} onTouchEnd={handleOutputTouchEnd}>
              <FullscreenView {...viewProps} onBack={handleExitViewOverride} runSlots={runSlots} />
            </div>
          ) : viewMode === "compare" ? (
            <CompareView
              {...viewProps}
              initialLeft={settings.compareLeft}
              initialRight={settings.compareRight}
            />
          ) : viewMode === "chat" ? (
            <ChatView
              {...viewProps}
              orderedInputNodes={runnerInputNodes}
              renderInputCard={renderChatInputCard}
              runSlots={runSlots}
              appName={app.name}
              launch={runSlots.launch}
              costLabel={costLabel}
              needsMoreCredits={needsMoreCredits}
              allInputsFilled={allInputsFilled}
            />
          ) : null
        ) : activeTab === "inputs" ? (
          // Inputs tab
          <div className="space-y-4 p-4">
            {runnerInputNodes.length === 0 && !useItemsRendering ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                <Play className="h-8 w-8 mb-3 opacity-40" />
                <p className="text-sm">{t("runner.runsAutomatically")}</p>
              </div>
            ) : useItemsRendering ? (
              runnerInputItems!.map((item) => {
                const key = item.type === "node" ? item.nodeId : item.id
                return <div key={key}>{renderInputItem(item)}</div>
              })
            ) : (
              runnerInputNodes.map((node) => (
                <InputCard
                  key={node.id}
                  node={node}
                  isFullscreen
                  inputValues={getInputSliceMap(node.id)}
                  onUpdateInput={presUpdateInput}
                  readOnly={inputsReadOnly || isRunning}
                  onOpenMedia={handleOpenMedia}
                  onOpenConfig={setConfigNode}
                  display={getMergedDisplay(node)}
                  nodes={presNodes}
                  edges={presEdges}
                />
              ))
            )}
          </div>
        ) : activeTab === "outputs" ? (
          // Outputs tab
          <div className="space-y-4 p-4">
            {isRunning && (
              <button
                type="button"
                className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm font-medium text-destructive hover:bg-destructive/20 transition-colors"
                onClick={cancel}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                {t("common.stop")}
              </button>
            )}
            {/* A run a deployment's wallet stopped: its reason and its offered step, once for the run */}
            <RunWalletNotice nodeStates={presNodeStates} failed={presExecutionStatus === "failed"} refusal={runStartWalletRefusal} />
            {presExecutionStatus === "idle" && !isRunning ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                {allInputsFilled ? (
                  <>
                    <Play className="h-8 w-8 mb-3 opacity-40" />
                    <p className="text-sm">{t("runner.inputsReady")}</p>
                    <button
                      type="button"
                      className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-cta px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-cta-hover"
                      onClick={handleRunClick}
                    >
                      <Play className="h-3.5 w-3.5" />
                      {t("present.run")}{costLabel}
                    </button>
                  </>
                ) : (
                  <>
                    <PenLine className="h-8 w-8 mb-3 opacity-40" />
                    <p className="text-sm">{t("runner.fillInputsFirst")}</p>
                    <button
                      type="button"
                      className="mt-3 text-xs text-primary-ink hover:underline"
                      onClick={() => setActiveTab("inputs")}
                    >
                      {t("runner.goToInputs")}
                    </button>
                  </>
                )}
              </div>
            ) : useOutputItemsRendering ? (
              outputItems!.map((item) => {
                const key = item.type === "node" ? item.nodeId : item.id
                const rendered = renderOutputItem(item)
                if (!rendered) return null
                return <div key={key}>{rendered}</div>
              })
            ) : (
              orderedOutputNodes.map((node) => renderOutputCard(node))
            )}
          </div>
        ) : activeTab === "runs" ? (
          // Runs tab
          <div className="flex flex-col">
            {/* Version picker (if multiple versions) */}
            {hasMultipleVersions && (
              <div className="px-4 pb-2">
                <select
                  value={runSlots.selectedVersion ?? ""}
                  onChange={(e) => runSlots.setSelectedVersion(e.target.value ? Number(e.target.value) : null)}
                  className="w-full h-9 rounded-md border border-border bg-card px-3 text-sm text-foreground"
                >
                  <option value="">{t("runner.versionLatest", { n: runSlots.latestVersion })}</option>
                  {versions
                    .filter((v) => v.version !== runSlots.latestVersion)
                    .map((v) => (
                      <option key={v.id} value={v.version}>
                        v{v.version} - {formatDate(v.createdAt)}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {/* Slot list */}
            <div className="flex-1">
              {runSlots.slots.map((slot) => (
                <RunSlotItem
                  key={slot.id}
                  slot={slot}
                  isActive={slot.id === runSlots.activeSlotId}
                  hasMultipleVersions={hasMultipleVersions}
                  onSelect={() => {
                    runSlots.handleSelectSlot(slot.id)
                    setActiveTab("outputs")
                  }}
                  onDuplicate={() => runSlots.handleDuplicateSlot(slot.id)}
                  onDelete={() => runSlots.handleRequestDelete(slot.id)}
                  onRename={(name) => runSlots.handleRenameSlot(slot.id, name)}
                />
              ))}
            </div>
          </div>
        ) : null}
      </main>

      {/* Sticky action bar (inputs tab only) */}
      {!isViewOverride && (
        <MobileStickyAction
          isRunning={isRunning}
          isAuthenticated={!!user}
          allInputsFilled={allInputsFilled}
          needsMoreCredits={needsMoreCredits}
          costLabel={costLabel}
          onRun={handleRunClick}
          onCancel={cancel}
          onNewRun={user ? () => { runSlots.handleHeaderAction(); setActiveTab("inputs") } : undefined}
          newRunAction={runSlots.newRunAction}
          onGetCredits={() => setShowGetCreditsModal(true)}
          inputsReadOnly={inputsReadOnly}
          hidden={activeTab !== "inputs"}
          waitReason={appClones.ready ? "" : t(appClones.withheld ? "audiocfg.cloneUnavailable" : "appClone.runWaits")}
        />
      )}

      {/* Tab bar */}
      {!isViewOverride && (
        <MobileTabBar
          activeTab={activeTab}
          onTabChange={handleTabChange}
          showRunsTab={!!user}
          hasUnseenOutputs={hasUnseenOutputs}
          runCount={runSlots.slots.length}
        />
      )}

      {/* Config modal for config-type nodes */}
      <NodeConfigModal
        node={configNode}
        open={configNode !== null}
        onOpenChange={(open) => { if (!open) setConfigNode(null) }}
      />

      {/* Media lightbox */}
      <MediaPreviewModal
        isOpen={!!lightboxItem}
        onClose={() => setLightboxNodeId(null)}
        type={lightboxItem?.type ?? "image"}
        url={lightboxItem?.url ?? ""}
        quality={lightboxItem?.quality}
        currentIndex={lightboxIndex >= 0 ? lightboxIndex : undefined}
        totalCount={mediaItems.length > 0 ? mediaItems.length : undefined}
        onPrev={lightboxIndex > 0 ? handleLightboxPrev : undefined}
        onNext={lightboxIndex < mediaItems.length - 1 ? handleLightboxNext : undefined}
      />

      {/* Get Credits modal */}
      {hasCredits() && (
        <GetCreditsModal
          open={showGetCreditsModal}
          onClose={() => setShowGetCreditsModal(false)}
          tier={userCredits?.effectiveTier ?? "free"}
          /* `displayFigure`, which IS the gate's own number whenever the gate
             can fire — and stays honest when this modal is opened by the
             server's 402 instead, in the window where no client gate runs. */
          balance={userCredits ? spendableCredits(userCredits, deploymentPayer).displayFigure : 0}
          required={estimatedCost}
        />
      )}

      {/* Delete confirmation dialog is hoisted to AppRunnerPage — shared by both layouts */}
    </div>
  )
}
