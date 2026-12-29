/**
 * PresentationView — clean theme-aware presentation mode.
 * Orchestrator that delegates to view-specific components.
 *
 * Works in both "tab" mode (inside editor) and "fullscreen" mode (shared link).
 */

import { model3dOutputOf } from "@nodaro/shared/media"
import { pressable } from "@/lib/pressable"
import { withListedReferenceTaskTypes } from "@nodaro/shared/nodes"
import { useState, useMemo, useCallback, useRef, useEffect, lazy, Suspense } from "react"
import { useSearchParams, useNavigate } from "react-router-dom"
import { Play, Loader2, ExternalLink, Pencil, Eye, LogIn, LogOut, RotateCcw, Plus, Maximize2, Minimize2, Sparkles, LayoutGrid, Copy } from "lucide-react"
import { ThemeToggle } from "@/components/theme-toggle"
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  sortableKeyboardCoordinates,
  arrayMove,
} from "@dnd-kit/sortable"
import { Button } from "@/components/ui/button"
import { WorkflowThumbnailButton } from "./workflow-thumbnail-button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { CreditBalance } from "@/ee/components/credits/CreditBalance"
import { GetCreditsModal } from "@/ee/components/credits/GetCreditsModal"
import { getCreditsCtaKey } from "./get-credits-cta"
import { useUserCredits } from "@/ee/hooks/queries/use-credits-queries"
import { selectActiveRunWalletRefusal, useAppRunnerStore } from "@/hooks/use-app-runner-store"
import { isResetAction, newRunActionLabel, type NewRunAction } from "@/components/app-runner/types"
import { hasCredits } from "@/lib/edition"
import { spendableCredits } from "@/lib/spendable-credits"
import { useBillingSurface } from "@/hooks/use-billing-surface"
import { useAuth, refreshAuth, setAuthFromTokens } from "@/hooks/use-auth"
import { useWorkflowStore, type PresentationViewMode, type PresentationSettings } from "@/hooks/use-workflow-store"
import { useRepairedVideoStates } from "@/hooks/use-repaired-video"
import { usePresentationStore } from "@/hooks/use-presentation-store"
import { appFieldValueOf, appOfferedValues } from "@/lib/app-left-out-choices"
import { runningAllowedValues } from "@nodaro/shared/models"
import type { WorkflowNode, PresentationDisplay, GeneratedResult } from "@/types/nodes"
import {
  getInputNodes,
  getOutputNodes,
  getOutputType,
  getNodeResult,
} from "@/lib/presentation-utils"
import { runGraphOf, useLiveRunFigure } from "@/hooks/use-live-run-estimate"
import { useChosenRecordingLengths } from "@/hooks/use-chosen-recording-lengths"
import { recordingLengthPending, runCostLabel } from "@/lib/run-price"
import { useVideoLinkRightsVersion } from "@/lib/video-link-rights"
import { getCachedCredits, prefetchModelCredits, isModelUnpriced } from "@/ee/hooks/use-model-credits"
import { calculateMonetizedCost } from "@nodaro/shared/credits"
import { getItemSortId, mergeNodeInputOverrides } from "@nodaro/shared/apps"
import type { PresentationItem, ExposableField } from "@nodaro/shared/types"
import { shareWorkflow } from "@/lib/api"
import { createClient } from "@/lib/supabase"
import { getActiveWorkspaceId } from "@/lib/workspace-context"
import { AUTH_REDIRECT_KEY } from "@/lib/storage-keys"
import { readLoginPopupSession } from "@/lib/popup-message"
import { toast } from "sonner"
import { useT, tx } from "@/lib/i18n"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { ShareDialog } from "./share-dialog"
import { PublishDialog } from "./publish-dialog"
import { PublishTemplateDialog } from "@/components/templates/publish-template-dialog"
import { NodePickerDialog } from "./node-picker-dialog"
import { NodeConfigModal, CONFIG_INPUT_TYPES } from "./node-config-modal"
import { PlatformPreview, PLATFORM_COLORS } from "@/components/nodes/platform-preview"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"
import { isVideoUrl } from "@/lib/media-type"
import { optimizedImageUrl } from "@/lib/image"
import { responsiveColumns } from "@/lib/presentation-display"
import { useIsMobile } from "@/hooks/use-is-mobile"
import { StatusBadge, cardEditOffered } from "./output-cards/shared"
import type { OutputCardActions } from "./output-cards/shared"
import { HiddenNodesPill } from "./hidden-nodes-pill"
import { getCardTitle as getCardTitleHelper, orderNodesByIds, getNodeResultWithInputFallback, type CardResult, getLoopFirstMedia, areAllInputsFilled, resolveInputItems, resolveOutputItems, findExposableField, patchAsRunValues, choiceOnSavedNode, exposedFieldValue, exposedFieldDataKey } from "./helpers"
import { buildNodeRefMap } from "@/lib/node-refs"
import { RunTargetSelector } from "./run-target-selector"
import { ViewModeSelector } from "./view-mode-selector"
import { resolveAllowedModes, resolveViewMode } from "./resolve-view-mode"
import { InputCard } from "./input-card"
import { useAppCloneInputs } from "./use-app-clone-inputs"
import { appCloneTargetId } from "@/lib/app-clone-inputs"
import { OutputCard, type FieldBadgeEntry } from "./output-card"
import { RunWalletNotice } from "@/components/wallet-refusal-note"
import { walletOfferToastArgs, walletRefusalOf } from "@/lib/wallet-refusal-copy"
import { anyOutputIsPreview, outputIsPreview } from "./render-preview"
import { useAppRunGatedIds } from "@/components/render/app-render-review"
import { ConfigFieldRenderer } from "./config-field-renderer"
import { RichtextBlock } from "./richtext-block"
import { RichtextEditor } from "./richtext-editor"
import { GroupCard } from "./group-card"
import {
  HorizontalView,
  SPLIT_MIN,
  SPLIT_MAX,
  VerticalView,
  GalleryView,
  FullscreenView,
  CompareView,
  ChatView,
  type RunSlotsApi,
} from "./views"

const FreeCutEditorModal = lazy(() =>
  import("../editor/freecut-editor-modal").then((m) => ({ default: m.FreeCutEditorModal })),
)
const FilerobotEditorModal = lazy(() =>
  import("../editor/filerobot-editor-modal").then((m) => ({ default: m.FilerobotEditorModal })),
)
const AudiomassEditorModal = lazy(() =>
  import("../editor/audiomass-editor-modal").then((m) => ({ default: m.AudiomassEditorModal })),
)

const POINTER_ACTIVATION = { activationConstraint: { distance: 5 } } as const
const EDITOR_META: Record<string, { filename: string; mime: string; outputKey: string }> = {
  video: { filename: "edited-video.mp4", mime: "video/mp4", outputKey: "videoUrl" },
  image: { filename: "edited-image.png", mime: "image/png", outputKey: "imageUrl" },
  audio: { filename: "edited-audio.mp3", mime: "audio/mpeg", outputKey: "audioUrl" },
}

const MIME_EXTENSIONS: Record<string, string> = {
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
  "audio/wave": "wav", "audio/flac": "flac", "audio/x-flac": "flac", "audio/mp4": "m4a",
  "audio/aac": "aac", "audio/ogg": "ogg", "audio/webm": "weba",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
}

/**
 * Name the edited file after what the editor actually produced. AudioMass can
 * export wav/flac as well as mp3, so trusting EDITOR_META alone would upload a
 * wav under a .mp3 name and an audio/mpeg content-type.
 */
function editedFile(type: "image" | "video" | "audio", blob: Blob): File {
  const meta = EDITOR_META[type]
  const mime = blob.type || meta.mime
  const ext = MIME_EXTENSIONS[mime.toLowerCase()]
  return new File([blob], ext ? `edited-${type}.${ext}` : meta.filename, { type: mime })
}

/** Extract generatedResults into a flat string[] for gallery display (shared by both fullscreen and tab branches). */
function extractGeneratedListResults(
  source: Record<string, unknown>,
): { listResults: string[] } | undefined {
  const results = source.generatedResults as Array<{ url?: string; text?: string }> | undefined
  if (!results || results.length <= 1) return undefined
  const allOutputs = results.map((r) => r.url || r.text || "").filter((v) => v.length > 0)
  if (allOutputs.length <= 1) return undefined
  return { listResults: allOutputs }
}

/** Recursively update a richtext item's content by id */
function updateItemContent(items: PresentationItem[], id: string, content: string): PresentationItem[] {
  return items.map((item) => {
    if (item.type === "richtext" && item.id === id) return { ...item, content }
    if (item.type === "group") return { ...item, items: updateItemContent(item.items, id, content) }
    return item
  })
}

/** Recursively update a group field by id */
function updateGroupField(items: PresentationItem[], id: string, field: string, value: unknown): PresentationItem[] {
  return items.map((item) => {
    if (item.type === "group" && item.id === id) return { ...item, [field]: value }
    return item
  })
}

interface PresentationViewProps {
  mode: "tab" | "fullscreen"
  isOwner: boolean
  onExitFullscreen?: () => void
  onRun?: () => void
  onCancel?: () => void
  onNewRun?: () => void
  newRunAction?: NewRunAction
  inputsReadOnly?: boolean
  suppressOutputFallback?: boolean
  isRunning?: boolean
  /** Show a native fullscreen toggle button in the header */
  showFullscreenToggle?: boolean
  /** Optional element rendered left of the title (e.g. Runs button) */
  headerLeft?: React.ReactNode
  /** Optional element rendered between the title and the right-side controls (e.g. active-run actions menu) */
  headerActions?: React.ReactNode
  /** Called when hidden nodes change (for external persistence -- e.g., app runner) */
  onHiddenNodesChange?: (nodeIds: string[]) => void
  /** Called when node states change due to media edits (for external persistence -- e.g., app runner) */
  onNodeStatesChange?: (nodeStates: Record<string, unknown>) => void
  /** Run-history slots (app runner only); omitted in editor tab mode. */
  runSlots?: RunSlotsApi
}

export function PresentationView({ mode, isOwner, onRun, onCancel, onNewRun, newRunAction, inputsReadOnly, suppressOutputFallback, isRunning: externalIsRunning, showFullscreenToggle, headerLeft, headerActions, onHiddenNodesChange, onNodeStatesChange, runSlots }: PresentationViewProps) {
  const { user, signOut: globalSignOut } = useAuth()
  const navigate = useNavigate()
  const t = useT()
  const [isEditMode, setIsEditMode] = useState(false)
  const [pickerSection, setPickerSection] = useState<"inputs" | "outputs" | null>(null)
  const [isOpeningNewTab, setIsOpeningNewTab] = useState(false)
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false)
  const [showGetCreditsModal, setShowGetCreditsModal] = useState(false)
  const [isRemixing, setIsRemixing] = useState(false)
  const [showPublishTemplate, setShowPublishTemplate] = useState(false)
  const [configNode, setConfigNode] = useState<WorkflowNode | null>(null)
  const isMobile = useIsMobile()

  // Hidden nodes -- seeded from settings
  const [hiddenNodeIds, setHiddenNodeIds] = useState<Set<string>>(new Set())
  // Hidden individual results (keys: "nodeId:index") for per-result hiding in list mode
  const [hiddenResultKeys, setHiddenResultKeys] = useState<Set<string>>(new Set())
  const [isRevealingHidden, setIsRevealingHidden] = useState(false)

  // Editor state (fullscreen mode only -- tab mode delegates to workflow store)
  const [editState, setEditState] = useState<{
    nodeId: string
    type: "image" | "video" | "audio"
    url: string
  } | null>(null)

  // Native fullscreen toggle (browser Fullscreen API)
  const toggleNativeFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {})
    } else {
      document.exitFullscreen().catch(() => {})
    }
  }, [])

  useEffect(() => {
    const handler = () => setIsNativeFullscreen(!!document.fullscreenElement)
    document.addEventListener("fullscreenchange", handler)
    return () => document.removeEventListener("fullscreenchange", handler)
  }, [])

  // Tab mode: read from the editor store
  const editorNodes = useWorkflowStore((s) => s.nodes)
  const editorEdges = useWorkflowStore((s) => s.edges)
  const editorName = useWorkflowStore((s) => s.workflowName)
  const workflowId = useWorkflowStore((s) => s.workflowId)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const presentationSettings = useWorkflowStore((s) => s.presentationSettings)
  const updatePresentationSettings = useWorkflowStore((s) => s.updatePresentationSettings)

  // Fullscreen mode: read from presentation store
  const presNodes = usePresentationStore((s) => s.nodes)
  const presEdges = usePresentationStore((s) => s.edges)
  const presName = usePresentationStore((s) => s.workflowName)
  const presStatus = usePresentationStore((s) => s.executionStatus)
  const presNodeStates = useRepairedVideoStates(usePresentationStore((s) => s.nodeStates))
  const presRun = usePresentationStore((s) => s.run)
  const presInputValues = usePresentationStore((s) => s.inputValues)
  const presUpdateInput = usePresentationStore((s) => s.updateInputValue)
  const presEstimatedCost = usePresentationStore((s) => s.estimatedCost)
  const presPresentationSettings = usePresentationStore((s) => s.presentationSettings)
  const leftOutChoices = usePresentationStore((s) => s.leftOutChoices)

  // Allow fullscreen mode to update run target locally (e.g. sub-workflow selector in app runner)
  const updatePresPresentationSettings = useCallback(
    (patch: Partial<PresentationSettings>) => {
      usePresentationStore.setState((prev) => ({
        presentationSettings: { ...prev.presentationSettings, ...patch },
      }))
    },
    [],
  )

  const isFullscreen = mode === "fullscreen"
  const nodes = isFullscreen ? presNodes : editorNodes
  const edges = isFullscreen ? presEdges : editorEdges
  const workflowName = isFullscreen ? presName : editorName
  const settings = isFullscreen ? presPresentationSettings : presentationSettings

  // Seed hidden nodes from settings once available
  const seededHiddenRef = useRef<readonly string[] | undefined>(undefined)
  useEffect(() => {
    const saved = settings.hiddenNodes
    if (saved === seededHiddenRef.current) return
    seededHiddenRef.current = saved
    setHiddenNodeIds(new Set(saved ?? []))
  }, [settings.hiddenNodes])

  // View mode — synced with URL ?view= param, constrained by allowed modes for shared viewers
  const [searchParams, setSearchParams] = useSearchParams()
  const urlViewMode = searchParams.get("view") as PresentationViewMode | null

  // Shared viewers get constrained to allowed modes; chat is always offered (universal).
  const allowedModes = resolveAllowedModes(settings, isFullscreen)
  const viewMode: PresentationViewMode = resolveViewMode(settings, urlViewMode, isFullscreen)
  const canEdit = viewMode === "horizontal" || viewMode === "vertical"
  const isEditing = isEditMode && mode === "tab" && canEdit

  // Read-only enforcement for shared viewers (not app runner — app runner provides onNewRun)
  const isAppRunner = isFullscreen && !!onNewRun
  const isShareReadOnly = isFullscreen && !!settings.shareReadOnly && !isAppRunner

  // App runner / shared pages: sign out without navigating away
  const signOut = useCallback(async () => {
    if (isAppRunner || isFullscreen) {
      const supabase = createClient()
      await supabase.auth.signOut()
    } else {
      globalSignOut()
    }
  }, [isAppRunner, isFullscreen, globalSignOut])

  // Credit check for app runner "Get Credits" button (hooks must be unconditional)
  const appRunnerInsufficientCredits = useAppRunnerStore((s) => s.insufficientCredits)
  const runStartWalletRefusal = useAppRunnerStore(selectActiveRunWalletRefusal)
  // A shared presentation's own run: the start its store's `run` asked for.
  const presStartWalletRefusal = usePresentationStore((s) => s.walletRefusal)
  const appSupportsRemix = useAppRunnerStore((s) => s.app?.supportsRemix ?? false)
  const combinedProgress = useAppRunnerStore((s) => s.combinedProgress)
  const monetizationEnabled = useAppRunnerStore((s) => s.app?.monetizationEnabled ?? false)
  const monetizationFlatFee = useAppRunnerStore((s) => s.app?.monetizationFlatFee ?? 0)
  const monetizationPercent = useAppRunnerStore((s) => s.app?.monetizationPercent ?? 0)
  const { data: userCredits } = useUserCredits(user?.id)
  // Track A — does this DEPLOYMENT have a payer (not "am I the payer")? It is
  // what tells a `null` allowance apart from mainline's absent one: under a
  // payer, null is either the payer's own exemption (D13) or a figure the
  // server could not read, and `total` is the runner's FROZEN signup grant in
  // both — never a number this view may refuse a run on.
  const { surface: billingSurface } = useBillingSurface()
  const deploymentPayer = billingSurface.deploymentPayer === true

  const handleViewModeChange = useCallback((newMode: PresentationViewMode) => {
    // Update URL param
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (newMode === "horizontal") {
        next.delete("view")
      } else {
        next.set("view", newMode)
      }
      return next
    }, { replace: true })
    // Persist in settings
    if (!isFullscreen) {
      updatePresentationSettings({ viewMode: newMode })
    }
    // Exit edit mode when switching to non-editable view
    if (newMode !== "horizontal" && newMode !== "vertical") {
      setIsEditMode(false)
    }
  }, [isFullscreen, updatePresentationSettings, setSearchParams])

  const handleExitFullscreenView = useCallback(
    () => handleViewModeChange("horizontal"),
    [handleViewModeChange],
  )

  // Curated nodes, ordered by saved order
  const inputNodes = useMemo(() => getInputNodes(nodes, true), [nodes])
  const outputNodes = useMemo(() => getOutputNodes(nodes, edges, true), [nodes, edges])
  const orderedInputNodes = useMemo(() => orderNodesByIds(inputNodes, settings.inputOrder), [inputNodes, settings.inputOrder])
  const orderedOutputNodes = useMemo(() => orderNodesByIds(outputNodes, settings.outputOrder), [outputNodes, settings.outputOrder])
  const inputNodeIdSet = useMemo(() => new Set(inputNodes.map((n) => n.id)), [inputNodes])

  // Filter hidden output nodes (reveal toggle shows them temporarily)
  const visibleOutputNodes = useMemo(
    () => isRevealingHidden
      ? orderedOutputNodes
      : orderedOutputNodes.filter((n) => !hiddenNodeIds.has(n.id)),
    [orderedOutputNodes, hiddenNodeIds, isRevealingHidden],
  )

  // Rich items-based ordering (groups, fields, richtext alongside nodes)
  const inputItems = useMemo(() => resolveInputItems(settings), [settings.inputItems, settings.inputOrder])
  const outputItems = useMemo(() => resolveOutputItems(settings), [settings.outputItems, settings.outputOrder])

  // A clone node's "Your voice" card, appended to the runner's inputs whatever the
  // author curated (decided 2026-11-13): the app ships its clones emptied, so the
  // runner's own recordings and tick are inputs, and Run waits for them.
  const appClones = useAppCloneInputs({
    enabled: isFullscreen,
    nodes,
    inputValues: presInputValues,
    orderedInputNodes,
    inputItems,
    userId: user?.id,
    edges,
    settings,
  })

  // Estimate credit cost — mirrors workflow-editor-main.tsx logic:
  // uses composite model identifiers, dynamic DB costs, and fan-out multipliers.
  // In fullscreen/app mode, inputValues contains live loop rows that affect fan-out,
  // so we merge them into node data for accurate cost calculation.
  const inputValues = isFullscreen ? presInputValues : undefined
  // The recordings the app user chose, read for their length (decided
  // 2026-10-07): the live estimate prices each at its own length.
  const chosenRecordingLengths = useChosenRecordingLengths(inputNodes, inputValues)
  // ONE live estimate for every runner surface (the mobile shell prices the same
  // hook), so desktop and phone cannot quote different numbers for one run. Base
  // figure; the app's monetization markup is applied below.
  const liveFigure = useLiveRunFigure(
    { nodes, edges, inputValues, enabled: hasCredits(), signedIn: !!user, mediaLengths: chosenRecordingLengths },
    { getCachedCredits, prefetchModelCredits, isModelUnpriced },
  )
  const dynamicEstimatedCost = liveFigure.total
  // The run's graph, for the cards whose choices follow what the run starts from.
  const runGraph = useMemo(() => runGraphOf({ nodes, edges, inputValues }), [nodes, edges, inputValues])
  // The live figure holds a metered LLM call's estimate: the Run label reads
  // `≈N` (spec §8.5). Until the live figure is in, the seeded server figure
  // says itself whether it is one (`estimatedCostIsEstimate`, Task 12).
  const seededIsEstimate = usePresentationStore((s) => s.estimatedCostIsEstimate)
  const estimateIsApprox = dynamicEstimatedCost > 0 ? liveFigure.estimate : isFullscreen && seededIsEstimate
  // Mirror the live base figure into the presentation store so other consumers
  // see it (it was seeded with the server's static figure at load).
  useEffect(() => {
    if (isFullscreen && dynamicEstimatedCost > 0) {
      usePresentationStore.setState({ estimatedCost: dynamicEstimatedCost })
    }
  }, [isFullscreen, dynamicEstimatedCost])

  const rawEstimatedCost = dynamicEstimatedCost || (isFullscreen ? presEstimatedCost : 0)
  const estimatedCost = useMemo(() => {
    if (!rawEstimatedCost || !isAppRunner || !monetizationEnabled) return rawEstimatedCost
    return calculateMonetizedCost(rawEstimatedCost, monetizationFlatFee ?? 0, monetizationPercent ?? 0)
  }, [rawEstimatedCost, isAppRunner, monetizationEnabled, monetizationFlatFee, monetizationPercent])

  // Pre-check: does the user need more credits to run this app?
  // Track A (D12, ruling R-A) — the gate figure, not `total`: under a
  // deployment payer that field is the runner's FROZEN signup grant. The
  // allowance binds only once the server says `enforced`, and until then this
  // precheck STANDS DOWN (`gateApplies`) rather than falling back to a grant
  // nothing debits — the payer's pool is what pays, and the server is what
  // refuses. So does a null allowance on a payer instance, which is the payer
  // itself or a read that failed. Mainline and the post-flip instance gate
  // exactly as before.
  const needsMoreCredits = useMemo(() => {
    if (!user || !isAppRunner || !hasCredits() || !userCredits || estimatedCost <= 0) return false
    const { figure, gateApplies } = spendableCredits(userCredits, deploymentPayer)
    return gateApplies && figure < estimatedCost
  }, [user, isAppRunner, userCredits, estimatedCost, deploymentPayer])

  // Auto-open modal when a 402 insufficient credits error occurs
  useEffect(() => {
    if (isAppRunner && appRunnerInsufficientCredits) {
      setShowGetCreditsModal(true)
    }
  }, [isAppRunner, appRunnerInsufficientCredits])

  // Running state
  const isEditorRunning = useWorkflowStore((s) => {
    if (isFullscreen || externalIsRunning !== undefined) return false
    return s.nodes.some((n) => {
      const data = n.data as Record<string, unknown>
      return data.executionStatus === "running" || data.executionStatus === "loading"
    })
  })
  const isRunning = isFullscreen ? presStatus === "running" : (externalIsRunning ?? isEditorRunning)
  const isTerminal = isFullscreen && (presStatus === "completed" || presStatus === "failed")

  // Check if all required inputs are filled (fullscreen app/embed mode only). A Video URL
  // input's content rights box is read inside (`isVideoLinkRightsTicked`): its version re-reads on a tick.
  const rightsVersion = useVideoLinkRightsVersion()
  const allInputsFilled = useMemo(() => {
    if (!isFullscreen) return true
    return areAllInputsFilled(orderedInputNodes, presInputValues, { nodes, edges }) && appClones.ready
  }, [isFullscreen, orderedInputNodes, presInputValues, nodes, edges, rightsVersion, appClones.ready])
  // Why Run waits on a clone: said beside Run (the card says it too).
  const cloneWarning = isFullscreen && !!user && !appClones.ready ? t(appClones.withheld ? "audiocfg.cloneUnavailable" : "appClone.runWaits") : ""

  const underMinTables = useMemo(() => {
    if (!isFullscreen) return []
    return orderedInputNodes
      .filter((n) => {
        if (n.type !== "list") return false
        const minRows = ((n.data as Record<string, unknown>).minRows as number) ?? 0
        if (minRows === 0) return false
        const inputVals = presInputValues[n.id] as Record<string, unknown> | undefined
        const rows = (inputVals?.rows as string[][] | undefined) ?? ((n.data as Record<string, unknown>).rows as string[][]) ?? []
        return rows.length < minRows
      })
      .map((n) => ({
        label: (n.data as Record<string, unknown>).label as string || t("present.tableFallback"),
        minRows: ((n.data as Record<string, unknown>).minRows as number) ?? 0,
        currentRows: ((presInputValues[n.id] as Record<string, unknown>)?.rows as string[][] | undefined)?.length ?? 0,
      }))
  }, [isFullscreen, orderedInputNodes, presInputValues, t])

  const underMinWarning = useMemo(() => {
    if (underMinTables.length === 0) return ""
    const msgs = underMinTables.slice(0, 2).map((tbl) =>
      tbl.minRows === 1
        ? t("present.needsOneRow", { label: tbl.label })
        : t("present.needsRows", { label: tbl.label, n: tbl.minRows }),
    )
    return msgs.join("; ") + (underMinTables.length > 2 ? ` ${t("present.plusMore", { n: underMinTables.length - 2 })}` : "")
  }, [underMinTables, t])
  // What Run waits for, said beside it: a table's rows, a clone's recordings and tick.
  const runWarning = [underMinWarning, cloneWarning].filter(Boolean).join(" ")

  const handleRunClick = useCallback(() => {
    if (isFullscreen) {
      if (!user) {
        // Open login as popup so user stays on the app/share page.
        // Required for iframes (OAuth blocks inside iframes) and also
        // better UX for app runner pages (avoids redirect to /projects).
        const w = 500, h = 650
        const left = window.screenX + (window.outerWidth - w) / 2
        const top = window.screenY + (window.outerHeight - h) / 2
        const popup = window.open(
          `${window.location.origin}/login`,
          "nodaro-login",
          `width=${w},height=${h},left=${left},top=${top},popup=1`,
        )
        if (popup) {
          // Only the pop-up opened above, on this origin, may hand over a session.
          const handleAuthMessage = (event: MessageEvent) => {
            const session = readLoginPopupSession(event, popup, window.location.origin)
            if (!session) return
            window.removeEventListener("message", handleAuthMessage)
            clearInterval(interval)
            setAuthFromTokens(session.accessToken, session.refreshToken)
          }
          window.addEventListener("message", handleAuthMessage)
          const interval = setInterval(() => {
            if (popup.closed) {
              clearInterval(interval)
              window.removeEventListener("message", handleAuthMessage)
              refreshAuth()
            }
          }, 500)
          return
        }
        // Fallback if popup blocked: redirect
        localStorage.setItem(AUTH_REDIRECT_KEY, window.location.pathname + window.location.search)
        navigate("/login")
        return
      }
      presRun()
    } else if (onRun) onRun()
  }, [isFullscreen, user, presRun, onRun, navigate])

  const handleRemoveNode = useCallback(
    (nodeId: string) => {
      updateNodeData(nodeId, { presentationVisible: false, presentationInput: false, presentationOutput: false })
    },
    [updateNodeData],
  )

  // Hide/unhide/reveal handlers for output cards
  const handleHideNode = useCallback((nodeId: string) => {
    if (hiddenNodeIds.has(nodeId)) return
    const next = new Set(hiddenNodeIds)
    next.add(nodeId)
    setHiddenNodeIds(next)
    const arr = [...next]
    if (!isFullscreen) updatePresentationSettings({ hiddenNodes: arr })
    onHiddenNodesChange?.(arr)
  }, [hiddenNodeIds, isFullscreen, onHiddenNodesChange, updatePresentationSettings])

  const handleUnhideNode = useCallback((nodeId: string) => {
    if (!hiddenNodeIds.has(nodeId)) return
    const next = new Set(hiddenNodeIds)
    next.delete(nodeId)
    setHiddenNodeIds(next)
    const arr = [...next]
    if (!isFullscreen) updatePresentationSettings({ hiddenNodes: arr })
    onHiddenNodesChange?.(arr)
    if (next.size === 0) setIsRevealingHidden(false)
  }, [hiddenNodeIds, isFullscreen, onHiddenNodesChange, updatePresentationSettings])

  // Per-result hide/unhide for individual list results
  const handleHideResult = useCallback((key: string) => {
    setHiddenResultKeys((prev) => {
      if (prev.has(key)) return prev
      const next = new Set(prev)
      next.add(key)
      return next
    })
  }, [])

  const handleUnhideResult = useCallback((key: string) => {
    setHiddenResultKeys((prev) => {
      if (!prev.has(key)) return prev
      const next = new Set(prev)
      next.delete(key)
      return next
    })
  }, [])

  const handleToggleReveal = useCallback(() => {
    setIsRevealingHidden((prev) => !prev)
  }, [])

  // Edit handler — fullscreen renders editors locally; tab mode delegates to workflow store.
  // A card offers Edit only where its editor is not switched off (resolveCardActions);
  // the same check here is the backstop, in both modes.
  const handleEditNode = useCallback((nodeId: string, type: "image" | "video" | "audio", url: string) => {
    if (!cardEditOffered(type)) return
    if (isFullscreen) {
      setEditState({ nodeId, type, url })
    } else {
      if (type === "video") {
        useWorkflowStore.getState().openFreeCut(nodeId, url)
      } else if (type === "image") {
        useWorkflowStore.getState().openImageEdit(nodeId, url)
      } else if (type === "audio") {
        // Audio: open locally even in tab mode (no workflow store equivalent).
        // With no editor set, the modal explains what to set, as in fullscreen.
        setEditState({ nodeId, type, url })
      }
    }
  }, [isFullscreen])

  // Shared upload handler for all editor modals
  const handleEditorSave = useCallback(async (blob: Blob) => {
    if (!editState) return
    const meta = EDITOR_META[editState.type]
    const file = editedFile(editState.type, blob)
    const { uploadFile: doUpload } = await import("@/lib/api")
    const { probeMediaMetadata } = await import("@/lib/probe-media-metadata")
    const [result, mediaMeta] = await Promise.all([doUpload(file), probeMediaMetadata(blob)])

    const store = usePresentationStore.getState()
    const prevOutput = (store.nodeStates[editState.nodeId]?.output ?? {}) as Record<string, unknown>
    const existing = (prevOutput.generatedResults as readonly GeneratedResult[] | undefined) ?? []
    // Seed with the original URL so first edit preserves the pre-edit result
    const newEntry: GeneratedResult = {
      url: result.url,
      jobId: `edit-${Date.now()}`,
      timestamp: new Date().toISOString(),
      ...(mediaMeta?.width && mediaMeta?.height ? { width: mediaMeta.width, height: mediaMeta.height } : {}),
      ...(mediaMeta?.duration !== undefined ? { duration: mediaMeta.duration } : {}),
    }
    const generatedResults: GeneratedResult[] = existing.length === 0 && editState.url
      ? [{ url: editState.url, jobId: `original-${Date.now()}`, timestamp: new Date().toISOString() }, newEntry]
      : [...existing, newEntry]

    store.updateNodeOutput(editState.nodeId, {
      [meta.outputKey]: result.url,
      url: result.url,
      generatedResults,
      activeResultIndex: generatedResults.length - 1,
    })
    // Persist edited node state for app runner
    if (onNodeStatesChange) {
      const currentStates = usePresentationStore.getState().nodeStates
      const editedNode = currentStates[editState.nodeId]
      if (editedNode) {
        onNodeStatesChange({ [editState.nodeId]: editedNode })
      }
    }
    setEditState(null)
  }, [editState, onNodeStatesChange])

  /** Remove a specific item from an items list by sortId */
  const handleRemoveItem = useCallback(
    (sortId: string, section: "inputs" | "outputs") => {
      const key = section === "inputs" ? "inputItems" : "outputItems"
      // Use resolved items (handles legacy inputOrder/outputOrder migration)
      const resolved = section === "inputs" ? inputItems : outputItems
      const items: PresentationItem[] = resolved ?? settings[key] ?? []
      const item = items.find((i) => getItemSortId(i) === sortId)
      if (!item) return
      const filtered = items.filter((i) => getItemSortId(i) !== sortId)
      // Check if this was the last item referencing the node
      if (item.type === "node" || item.type === "field" || item.type === "output") {
        const nodeId = item.nodeId
        const hasOtherItems = filtered.some((i) => i.type !== "richtext" && i.type !== "group" && i.nodeId === nodeId)
        if (!hasOtherItems) {
          if (item.type === "node") {
            // Removing the whole node — clear the presentation flag
            const flag = section === "inputs" ? "presentationInput" : "presentationOutput"
            updateNodeData(nodeId, { [flag]: false })
          } else {
            // Removing the last field/output sub-item — re-add as a whole-node item
            // so the node stays visible (matches handleFieldToggle/handleOutputToggle behavior)
            const nodeData = nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined
            const flag = section === "inputs" ? "presentationInput" : "presentationOutput"
            if (nodeData?.[flag]) {
              filtered.push({ type: "node" as const, nodeId })
            }
          }
        }
      }
      updatePresentationSettings({ [key]: filtered })
    },
    [settings, inputItems, outputItems, nodes, updateNodeData, updatePresentationSettings],
  )

  // Remix: create a workflow from the app's snapshot and open in a new tab
  const handleRemix = useCallback(async () => {
    if (!user) {
      localStorage.setItem(AUTH_REDIRECT_KEY, window.location.pathname + window.location.search)
      navigate("/login")
      return
    }
    const appData = useAppRunnerStore.getState().app
    if (!appData) return

    setIsRemixing(true)
    try {
      const supabase = createClient()

      // Get or create a "Remixed Apps" project for this user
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

      // Create workflow from app snapshot (JSON round-trip satisfies Supabase Json type)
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

  // O(1) node lookup map for tab mode
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

  // Node execution status
  const getNodeStatus = useCallback(
    (nodeId: string): "idle" | "waiting" | "running" | "completed" | "failed" | "skipped" => {
      if (isFullscreen) {
        const state = presNodeStates[nodeId]
        if (!state) return "idle"
        if (state.status === "running") return "running"
        if (state.status === "completed") return "completed"
        if (state.status === "failed") return "failed"
        if (state.status === "pending") return "waiting"
        // The run skipped it for want of input: "nothing new this run" — a router-gated skip stays idle.
        if (state.status === "skipped" && state.skipReason) return "skipped"
        return "idle"
      }
      const node = nodeMap.get(nodeId)
      if (!node) return "idle"
      const data = node.data as Record<string, unknown>
      const status = data.executionStatus as string | undefined
      if (status === "running" || status === "loading") return "running"
      if (status === "complete" || status === "completed") return "completed"
      if (status === "error") return "failed"
      return "idle"
    },
    [isFullscreen, presNodeStates, nodeMap],
  )

  // A deployment wallet's decline of a node of the run on show: its card says the
  // wallet's reason. The runner's only: the editor's tab follows the editor's run.
  const nodeWalletRefusal = useCallback(
    (nodeId: string) => (isFullscreen ? walletRefusalOf(presNodeStates[nodeId]) : undefined),
    [isFullscreen, presNodeStates],
  )

  // The app runner's run on show: nodes that waited for Render final. Their
  // cards say so (OutputCard) and never fall back to the snapshot's output.
  const gatedNodeIds = useAppRunGatedIds()

  const getFullscreenResult = useCallback(
    (nodeId: string): CardResult => {
      if (gatedNodeIds?.has(nodeId)) return { url: undefined, text: undefined }
      // Check execution state first (from a recent run)
      const state = presNodeStates[nodeId]
      if (state?.output) {
        const output = state.output as Record<string, unknown>
        // Preview node: delegate to getNodeResult which handles previewItems
        if (output.previewItems) {
          const result = getNodeResult(output)
          if (result.url || result.text) return result
        }
        const url = (output.url ?? output.imageUrl ?? output.videoUrl ?? output.audioUrl ?? output.resultUrl) as string | undefined
        const text = output.text as string | undefined
        if (url || text) return { url, text }
        // A 3D model result: a file, named apart from url (nothing shows it as a medium).
        const model = model3dOutputOf(output)
        if (model) return { url: undefined, text: undefined, model }
      }
      // Check input values (upload nodes in fullscreen store URLs here)
      if (inputNodeIdSet.has(nodeId)) {
        const inputUrl = presInputValues[nodeId]?.url as string | undefined
        if (inputUrl) return { url: inputUrl, text: undefined }
      }
      // List/table node (loop→list-unified): user-edited rows are inputs (always shown), but snapshot rows respect suppressOutputFallback
      const node = nodeMap.get(nodeId)
      if (node?.type === "list") {
        const loopRows = presInputValues[nodeId]?.rows as string[][] | undefined
        if (loopRows) return getLoopFirstMedia(node.data as Record<string, unknown>, loopRows)
        if (suppressOutputFallback) return { url: undefined, text: undefined }
        return getLoopFirstMedia(node.data as Record<string, unknown>)
      }
      // When outputs are explicitly cleared (e.g. Create New), don't fall back to snapshot
      if (suppressOutputFallback) return { url: undefined, text: undefined }
      // Fall back to node data (results already saved in workflow)
      if (!node) return { url: undefined, text: undefined }
      return getNodeResultWithInputFallback(node)
    },
    [presNodeStates, presInputValues, nodeMap, suppressOutputFallback, inputNodeIdSet, gatedNodeIds],
  )

  const getResult = useCallback(
    (nodeId: string): CardResult => {
      if (isFullscreen) return getFullscreenResult(nodeId)
      const node = nodeMap.get(nodeId)
      if (!node) return { url: undefined, text: undefined }
      return getNodeResultWithInputFallback(node)
    },
    [isFullscreen, getFullscreenResult, nodeMap],
  )

  // Resizable split — with cleanup on unmount
  const splitRatio = settings.splitRatio ?? 30
  const containerRef = useRef<HTMLDivElement>(null)
  const isDraggingDivider = useRef(false)
  const dividerCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => { dividerCleanupRef.current?.() }
  }, [])

  const handleDividerMouseDown = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return
    e.preventDefault()
    isDraggingDivider.current = true

    // Cache the container rect once at drag-start instead of measuring on every
    // mousemove, and RAF-coalesce the setState so we commit at most once per frame.
    const rect = containerRef.current.getBoundingClientRect()
    let rafId: number | null = null
    let pendingClamped: number | null = null

    const flush = () => {
      rafId = null
      if (pendingClamped !== null) {
        updatePresentationSettings({ splitRatio: pendingClamped })
        pendingClamped = null
      }
    }

    const handleMouseMove = (ev: MouseEvent) => {
      if (!isDraggingDivider.current) return
      const ratio = Math.round(((ev.clientX - rect.left) / rect.width) * 100)
      pendingClamped = Math.max(SPLIT_MIN, Math.min(SPLIT_MAX, ratio))
      if (rafId === null) rafId = requestAnimationFrame(flush)
    }

    const handleMouseUp = () => {
      isDraggingDivider.current = false
      document.removeEventListener("mousemove", handleMouseMove)
      document.removeEventListener("mouseup", handleMouseUp)
      // Commit the final position immediately and drop any queued frame.
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      if (pendingClamped !== null) {
        updatePresentationSettings({ splitRatio: pendingClamped })
        pendingClamped = null
      }
      dividerCleanupRef.current = null
    }

    document.addEventListener("mousemove", handleMouseMove)
    document.addEventListener("mouseup", handleMouseUp)
    dividerCleanupRef.current = handleMouseUp
  }, [updatePresentationSettings])
  const handleSplitRatioChange = useCallback(
    (ratio: number) => updatePresentationSettings({ splitRatio: ratio }),
    [updatePresentationSettings],
  )

  // Drag-to-reorder
  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_ACTIVATION),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const makeDragEndHandler = useCallback(
    (orderedNodes: WorkflowNode[], settingsKey: "inputOrder" | "outputOrder") =>
      (event: DragEndEvent) => {
        const { active, over } = event
        if (!over || active.id === over.id) return
        const ids = orderedNodes.map((n) => n.id)
        const oldIndex = ids.indexOf(active.id as string)
        const newIndex = ids.indexOf(over.id as string)
        if (oldIndex === -1 || newIndex === -1) return
        updatePresentationSettings({ [settingsKey]: arrayMove(ids, oldIndex, newIndex) })
      },
    [updatePresentationSettings],
  )

  const handleInputDragEnd = useMemo(
    () => makeDragEndHandler(orderedInputNodes, "inputOrder"),
    [makeDragEndHandler, orderedInputNodes],
  )
  const handleOutputDragEnd = useMemo(
    () => makeDragEndHandler(orderedOutputNodes, "outputOrder"),
    [makeDragEndHandler, orderedOutputNodes],
  )

  // Compare selection persistence
  const handleCompareSelectionChange = useCallback((left: string, right: string) => {
    if (!isFullscreen) {
      updatePresentationSettings({ compareLeft: left, compareRight: right })
    }
  }, [isFullscreen, updatePresentationSettings])

  // Shared media lightbox — navigable across all media items
  const [lightboxNodeId, setLightboxNodeId] = useState<string | null>(null)

  const mediaItems = useMemo(() => {
    const items: { nodeId: string; type: "image" | "video"; url: string; quality?: "proxy" }[] = []
    for (const node of [...orderedInputNodes, ...visibleOutputNodes]) {
      const outputType = getOutputType(node.type)
      if (outputType !== "image" && outputType !== "video") continue
      const result = getResult(node.id)
      if (!result.url) continue
      // A render's take says it is a Preview: the same read the output card
      // makes, by the url on show (render-preview.ts).
      const runOutput = isFullscreen ? (presNodeStates[node.id]?.output as Record<string, unknown> | undefined) : undefined
      const preview = outputIsPreview(node.type, node.data as Record<string, unknown>, runOutput, result.url)
      items.push({ nodeId: node.id, type: outputType, url: result.url, ...(preview ? { quality: "proxy" as const } : {}) })
    }
    return items
  }, [orderedInputNodes, visibleOutputNodes, getResult, isFullscreen, presNodeStates])

  const lightboxIndex = lightboxNodeId ? mediaItems.findIndex((m) => m.nodeId === lightboxNodeId) : -1
  const lightboxItem = lightboxIndex >= 0 ? mediaItems[lightboxIndex] : null

  // setLightboxNodeId is stable (React guarantee), no useCallback needed
  const handleOpenMedia = setLightboxNodeId

  const handleLightboxPrev = useCallback(() => {
    if (lightboxIndex > 0) setLightboxNodeId(mediaItems[lightboxIndex - 1].nodeId)
  }, [lightboxIndex, mediaItems])

  const handleLightboxNext = useCallback(() => {
    if (lightboxIndex < mediaItems.length - 1) setLightboxNodeId(mediaItems[lightboxIndex + 1].nodeId)
  }, [lightboxIndex, mediaItems])

  // Card meta helpers
  const getCardTitle = useCallback(
    (node: WorkflowNode) => getCardTitleHelper(node, settings.cardMeta),
    [settings.cardMeta],
  )

  const updateCardMeta = useCallback((nodeId: string, field: string, value: unknown) => {
    const current = settings.cardMeta ?? {}
    const nodeMeta = current[nodeId] ?? {}
    updatePresentationSettings({
      cardMeta: { ...current, [nodeId]: { ...nodeMeta, [field]: value } },
    })
  }, [settings.cardMeta, updatePresentationSettings])

  const getNodeColumns = useCallback((nodeId: string) => {
    const node = nodeMap.get(nodeId)
    if (!node) return 1
    const nodeDisplay = (node.data as Record<string, unknown>).presentationDisplay as PresentationDisplay | undefined
    const cardDisplay = settings.cardMeta?.[nodeId]?.display
    const merged = { ...nodeDisplay, ...cardDisplay }
    return responsiveColumns(merged.columns ?? 1, isMobile)
  }, [nodeMap, settings.cardMeta, isMobile])

  // Memoize refMaps only for readOnly input nodes (only they need resolved values)
  const inputRefMaps = useMemo(() => {
    const maps = new Map<string, Map<string, string>>()
    for (const node of orderedInputNodes) {
      if ((node.data as Record<string, unknown>).presentationReadOnly) {
        maps.set(node.id, buildNodeRefMap(node.id, nodes, edges))
      }
    }
    return maps
  }, [orderedInputNodes, nodes, edges])

  // Per-node single-key `inputValues` slice with stable identity. Lets the
  // memoized InputCard bail out: a keystroke only changes the touched node's
  // slice identity (updateInputValue copies per-node), so every other card's
  // slice map stays referentially equal and skips re-render.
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

  // Per-node merged `display` object with stable identity (memo would otherwise
  // break on the fresh object literal each render). Recomputed only when the
  // node-level or card-level display source identities change.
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

  // Render helpers for input/output cards
  const renderInputCard = useCallback((node: WorkflowNode, variant?: "composer", maxLength?: number) => {
    const meta = settings.cardMeta?.[node.id]
    return (
      <InputCard
        node={node}
        variant={variant}
        nodes={nodes}
        edges={edges}
        isFullscreen={isFullscreen}
        inputValues={getInputSliceMap(node.id)}
        onUpdateInput={presUpdateInput}
        readOnly={inputsReadOnly ?? (isShareReadOnly || isRunning || isTerminal)}
        onOpenMedia={handleOpenMedia}
        onOpenConfig={setConfigNode}
        refMap={inputRefMaps.get(node.id)}
        display={getMergedDisplay(node)}
        inputMode={meta?.inputMode}
        minLines={meta?.minLines}
        maxLength={maxLength}
      />
    )
  }, [nodes, edges, isFullscreen, getInputSliceMap, getMergedDisplay, presUpdateInput, inputsReadOnly, isShareReadOnly, isRunning, isTerminal, handleOpenMedia, inputRefMaps, settings.cardMeta])

  // Extract listResults for a node from either fullscreen nodeStates or tab-mode node data
  const getListResults = useCallback(
    (node: WorkflowNode): { listResults?: string[]; iterationTotal?: number; iterationCompleted?: number } => {
      if (isFullscreen) {
        const nodeState = presNodeStates[node.id]
        if (nodeState?.output) {
          const output = nodeState.output as Record<string, unknown>
          const listResults = output.listResults as string[] | undefined
          if (listResults && listResults.length > 0) {
            // iterationTotal/iterationCompleted come from the backend orchestrator
            // but are not part of the typed NodeState interface
            const stateRecord = nodeState as unknown as Record<string, unknown>
            return {
              listResults,
              iterationTotal: stateRecord.iterationTotal as number | undefined,
              iterationCompleted: stateRecord.iterationCompleted as number | undefined,
            }
          }
          const fromEdits = extractGeneratedListResults(output)
          if (fromEdits) return fromEdits
        }
      } else {
        const data = node.data as Record<string, unknown>
        const listResults = data.__listResults as string[] | undefined
        if (listResults && listResults.length > 0) {
          return {
            listResults,
            iterationTotal: data.__listTotal as number | undefined,
            iterationCompleted: data.__listCompleted as number | undefined,
          }
        }
        const fromResults = extractGeneratedListResults(data)
        if (fromResults) return fromResults
      }
      return {}
    },
    [isFullscreen, presNodeStates],
  )

  // Look up an exposable field definition (static NODE_DEFINITIONS fields, plus
  // dynamic lottie slot fields derived from a motion-graphics plan).
  const findFieldDef = useCallback(
    (nodeId: string, fieldKey: string): ExposableField | undefined => {
      return findExposableField(nodeMap.get(nodeId), fieldKey)
    },
    [nodeMap],
  )

  // Pre-compute field badges for all output nodes from outputItems
  const fieldBadgesByNode = useMemo(() => {
    if (!outputItems) return new Map<string, FieldBadgeEntry[]>()
    const map = new Map<string, FieldBadgeEntry[]>()
    const walkItems = (items: PresentationItem[]) => {
      for (const item of items) {
        if (item.type === "field") {
          const fieldDef = findFieldDef(item.nodeId, item.field)
          const fieldNode = nodeMap.get(item.nodeId)
          if (fieldDef && fieldNode) {
            const inputVals = isFullscreen ? presInputValues[item.nodeId] : undefined
            const value = exposedFieldValue(fieldNode, item.field, inputVals, fieldDef)
            const nodeData = mergeNodeInputOverrides(fieldNode.type, (fieldNode.data ?? {}) as Record<string, unknown>, inputVals ?? {})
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
  }, [outputItems, findFieldDef, nodeMap, isFullscreen, presInputValues])

  // Stable per-node OutputCardActions factory. Memoizing the object identity per
  // node id (instead of rebuilding it inline on every render) lets React.memo'd
  // output cards skip reconciliation on poll-driven `nodes` replacements — the
  // returned object only changes when hide-state or the (stable) handlers change.
  const getNodeActions = useMemo(() => {
    const cache = new Map<string, OutputCardActions>()
    return (nodeId: string): OutputCardActions => {
      const cached = cache.get(nodeId)
      if (cached) return cached
      const isNodeHidden = hiddenNodeIds.has(nodeId)
      const actions: OutputCardActions = {
        onEdit: handleEditNode,
        onHide: isNodeHidden ? undefined : handleHideNode,
        onUnhide: isNodeHidden ? handleUnhideNode : undefined,
        isRevealed: isNodeHidden && isRevealingHidden,
      }
      cache.set(nodeId, actions)
      return actions
    }
  }, [hiddenNodeIds, isRevealingHidden, handleEditNode, handleHideNode, handleUnhideNode])

  // Stable per-result OutputCardActions factory (individual list-result hiding).
  // Caches both the object and the per-key callbacks so memo'd cards stay stable
  // across poll ticks; recreated only when result hide-state or handlers change.
  const getResultActions = useMemo(() => {
    const cache = new Map<string, OutputCardActions>()
    return (key: string): OutputCardActions => {
      const cached = cache.get(key)
      if (cached) return cached
      const isResultHidden = hiddenResultKeys.has(key)
      const actions: OutputCardActions = {
        onEdit: handleEditNode,
        onHide: isResultHidden ? undefined : () => handleHideResult(key),
        onUnhide: isResultHidden ? () => handleUnhideResult(key) : undefined,
        isRevealed: isResultHidden && isRevealingHidden,
      }
      cache.set(key, actions)
      return actions
    }
  }, [hiddenResultKeys, isRevealingHidden, handleEditNode, handleHideResult, handleUnhideResult])

  const renderOutputCard = useCallback((node: WorkflowNode) => {
    // Resolve element size from node-level + card-level overrides
    const nodeDisplay = (node.data as Record<string, unknown>).presentationDisplay as PresentationDisplay | undefined
    const cardDisplay = settings.cardMeta?.[node.id]?.display
    const elementSize = cardDisplay?.elementSize ?? nodeDisplay?.elementSize ?? "lg"
    const fieldBadges = fieldBadgesByNode.get(node.id)

    // Build per-node action callbacks for share/edit/hide (stable object identity)
    const nodeActions = getNodeActions(node.id)

    // Preview node: show all visible items with their actual values
    if (node.type === "preview") {
      const nodeData = node.data as Record<string, unknown>
      // Tab mode: read from node data; fullscreen mode: prefer execution state
      let previewItems = (nodeData.previewItems as
        | Array<{ type: string; value: string; sourceNodeLabel: string; visible?: boolean }>
        | undefined) ?? []
      if (isFullscreen) {
        const execState = presNodeStates[node.id]
        const execItems = (execState?.output as Record<string, unknown> | undefined)?.previewItems as typeof previewItems | undefined
        if (execItems && execItems.length > 0) previewItems = execItems
      }
      const visibleItems = previewItems.filter((item) => item.visible !== false)
      const status = getNodeStatus(node.id)
      if (visibleItems.length === 0) {
        return <OutputCard nodeId={node.id} nodeType={node.type} label={getCardTitle(node)} outputType="text" status={status} elementSize={elementSize} actions={nodeActions} walletRefusal={nodeWalletRefusal(node.id)} />
      }
      return (
        <div className="flex flex-col gap-2">
          {visibleItems.map((item, i) => (
            <OutputCard
              key={`${node.id}-preview-${i}`}
              nodeId={node.id} nodeType={node.type}
              label={item.sourceNodeLabel || getCardTitle(node)}
              outputType={item.type === "data" ? "text" : item.type}
              status={status}
              url={["image", "video", "audio"].includes(item.type) ? item.value : undefined}
              text={["text", "data"].includes(item.type) ? item.value : undefined}
              onOpenMedia={handleOpenMedia}
              elementSize={elementSize}
              actions={nodeActions}
              walletRefusal={nodeWalletRefusal(node.id)}
            />
          ))}
        </div>
      )
    }
    // Social media format: show PlatformPreview with platform badge
    if (node.type === "social-media-format") {
      const nodeData = node.data as Record<string, unknown>
      const result = getResult(node.id)
      const status = getNodeStatus(node.id)
      const platform = (nodeData.platform as string) ?? "instagram"
      return (
        <div className="rounded-lg border border-border bg-card overflow-hidden cursor-pointer" {...pressable(() => setConfigNode(node))}>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-xs font-medium text-foreground">{getCardTitle(node)}</span>
            <div className="flex items-center gap-2">
              <span
                className="text-[11px] px-1.5 py-0.5 rounded-full font-medium"
                style={{ backgroundColor: (PLATFORM_COLORS[platform as keyof typeof PLATFORM_COLORS] ?? "#888") + "20", color: PLATFORM_COLORS[platform as keyof typeof PLATFORM_COLORS] ?? "#888" }}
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
    // Config-type output nodes open a modal with their full config panel
    if (node.type && CONFIG_INPUT_TYPES.has(node.type)) {
      const label = getCardTitle(node)
      const resultData = getNodeResult(node.data as Record<string, unknown>)
      const mediaType = getOutputType(node.type)
      return (
        <button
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
    const outputType = getOutputType(node.type)
    const status = getNodeStatus(node.id)
    const result = getResult(node.id)
    const progress = combinedProgress[node.id]
    const displayMode = settings.outputDisplayModes?.[node.id] ?? "individual"
    const { listResults, iterationTotal, iterationCompleted } = getListResults(node)
    // A render's take says it is a Preview (F1): from the run on show, else the
    // node's saved take (render-preview.ts).
    const nodeData = node.data as Record<string, unknown>
    const runOutput = isFullscreen ? (presNodeStates[node.id]?.output as Record<string, unknown> | undefined) : undefined

    // Gallery mode: single card with all results
    if (listResults && listResults.length > 1 && displayMode === "gallery") {
      return (
        <OutputCard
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
          actions={nodeActions}
          clipOutput={runOutput}
          preview={anyOutputIsPreview(node.type, nodeData, runOutput, listResults)}
          walletRefusal={nodeWalletRefusal(node.id)}
        />
      )
    }

    // Individual mode with listResults: render multiple OutputCard instances
    // Each result gets its own hide/unhide action keyed by "nodeId:index"
    if (listResults && listResults.length > 1 && displayMode === "individual") {
      const visibleResults = listResults
        .map((resultUrl, i) => ({ resultUrl, i }))
        .filter(({ resultUrl, i }) => {
          if (!resultUrl) return false
          const key = `${node.id}:${i}`
          return isRevealingHidden || !hiddenResultKeys.has(key)
        })
      if (visibleResults.length === 0) return null
      return (
        <div className="flex flex-col gap-2">
          {visibleResults.map(({ resultUrl, i }) => {
            const key = `${node.id}:${i}`
            const resultActions = getResultActions(key)
            return (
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
                actions={resultActions}
                clipOutput={(runOutput?.listResultStamps as unknown[] | undefined)?.[i] ?? (resultUrl === runOutput?.videoUrl ? runOutput : undefined)}
                preview={outputIsPreview(node.type, nodeData, runOutput, resultUrl)}
                walletRefusal={nodeWalletRefusal(node.id)}
              />
            )
          })}
        </div>
      )
    }

    // Single result (default)
    return (
      <OutputCard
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
        actions={nodeActions}
        clipOutput={runOutput}
        preview={outputIsPreview(node.type, nodeData, runOutput)}
        walletRefusal={nodeWalletRefusal(node.id)}
      />
    )
  }, [getNodeStatus, getResult, getCardTitle, handleOpenMedia, combinedProgress, settings.outputDisplayModes, getListResults, isFullscreen, presNodeStates, settings.cardMeta, fieldBadgesByNode, hiddenResultKeys, isRevealingHidden, getNodeActions, getResultActions, nodeWalletRefusal, t])

  // Render a single PresentationItem — dispatches by type for input side
  const renderInputItem = useCallback(
    (item: PresentationItem): React.ReactNode => {
      switch (item.type) {
        case "node": {
          const node = nodeMap.get(item.nodeId) ?? appClones.cloneNodeMap.get(item.nodeId)
          if (!node) return null
          return renderInputCard(node, undefined, item.maxLength)
        }
        case "field": {
          const node = nodeMap.get(item.nodeId)
          if (!node) return null
          const fieldDef = findFieldDef(item.nodeId, item.field)
          if (!fieldDef) return null
          const nodeData = (node.data ?? {}) as Record<string, unknown>
          const inputVals = isFullscreen ? presInputValues[item.nodeId] : undefined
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
              onChange={(v) => {
                if (isFullscreen) {
                  presUpdateInput(item.nodeId, dataKey, v)
                } else {
                  updateNodeData(item.nodeId, choiceOnSavedNode(node, { [dataKey]: v }))
                }
              }}
              // Outside full screen a write lands in the saved node: corrections stay a run's business.
              autoCorrect={isFullscreen}
              onPatch={(patch) => {
                if (isFullscreen) {
                  for (const [k, v] of Object.entries(patchAsRunValues(patch))) presUpdateInput(item.nodeId, k, v)
                } else {
                  updateNodeData(item.nodeId, choiceOnSavedNode(node, patch))
                }
              }}
              // An app's choices left out at publish are not offered (lib/app-left-out-choices.ts).
              allowedValues={isFullscreen ? appOfferedValues(leftOutChoices, item.nodeId, dataKey, item.allowedValues, appFieldValueOf(nodes, presInputValues)) : runningAllowedValues(dataKey, item.allowedValues)}
              maxLength={item.maxLength}
              readOnly={inputsReadOnly ?? (isShareReadOnly || isRunning || isTerminal)}
              customLabel={customTitle}
            />
          )
        }
        case "richtext": {
          if (isEditing) {
            return (
              <RichtextEditor
                content={item.content}
                onChange={(html) => {
                  const key = inputItems ? "inputItems" : undefined
                  if (!key) return
                  const items = settings[key] ?? []
                  const updatedItems = updateItemContent(items, item.id, html)
                  updatePresentationSettings({ [key]: updatedItems })
                }}
                placeholder={t("present.typeSomething")}
              />
            )
          }
          return <RichtextBlock content={item.content} />
        }
        case "group": {
          return (
            <GroupCard
              title={item.title}
              isEditing={isEditing}
              showTitle={item.showTitle ?? true}
              showBackground={item.showBackground ?? true}
              onTitleChange={(title) => {
                const items = settings.inputItems ?? []
                const updated = updateGroupField(items, item.id, "title", title)
                updatePresentationSettings({ inputItems: updated })
              }}
              onShowTitleChange={(v) => {
                const items = settings.inputItems ?? []
                updatePresentationSettings({ inputItems: updateGroupField(items, item.id, "showTitle", v) })
              }}
              onShowBackgroundChange={(v) => {
                const items = settings.inputItems ?? []
                updatePresentationSettings({ inputItems: updateGroupField(items, item.id, "showBackground", v) })
              }}
              onDelete={() => {
                const items = settings.inputItems ?? []
                updatePresentationSettings({ inputItems: items.filter((i) => !(i.type === "group" && i.id === item.id)) })
              }}
              onAddRichtext={() => addRichtextToGroup("inputItems", item.id)}
            >
              {item.items.map((child) => (
                <div key={child.type === "node" ? child.nodeId : child.id}>
                  {renderInputItem(child)}
                </div>
              ))}
            </GroupCard>
          )
        }
        default:
          return null
      }
    },
    [nodeMap, appClones.cloneNodeMap, renderInputCard, findFieldDef, isFullscreen, presInputValues, runGraph, presUpdateInput, updateNodeData, inputsReadOnly, isShareReadOnly, isRunning, isTerminal, isEditing, inputItems, settings, updatePresentationSettings, t, leftOutChoices, nodes],
  )

  // Render a single PresentationItem — dispatches by type for output side
  const renderOutputItem = useCallback(
    (item: PresentationItem): React.ReactNode => {
      switch (item.type) {
        case "node": {
          const node = nodeMap.get(item.nodeId)
          if (!node) return null
          if (!isRevealingHidden && hiddenNodeIds.has(node.id)) return null
          return renderOutputCard(node)
        }
        case "field": {
          // Field items are already rendered as inline badges on the output card
          // via fieldBadgesByNode — skip standalone rendering to avoid duplicates
          return null
        }
        case "output": {
          const node = nodeMap.get(item.nodeId)
          if (!node) return null
          if (!isRevealingHidden && hiddenNodeIds.has(node.id)) return null
          return renderOutputCard(node)
        }
        case "richtext": {
          if (isEditing) {
            return (
              <RichtextEditor
                content={item.content}
                onChange={(html) => {
                  const items = settings.outputItems ?? []
                  const updatedItems = updateItemContent(items, item.id, html)
                  updatePresentationSettings({ outputItems: updatedItems })
                }}
                placeholder={t("present.typeSomething")}
              />
            )
          }
          return <RichtextBlock content={item.content} />
        }
        case "group": {
          return (
            <GroupCard
              title={item.title}
              isEditing={isEditing}
              showTitle={item.showTitle ?? true}
              showBackground={item.showBackground ?? true}
              onTitleChange={(title) => {
                const items = settings.outputItems ?? []
                const updated = updateGroupField(items, item.id, "title", title)
                updatePresentationSettings({ outputItems: updated })
              }}
              onShowTitleChange={(v) => {
                const items = settings.outputItems ?? []
                updatePresentationSettings({ outputItems: updateGroupField(items, item.id, "showTitle", v) })
              }}
              onShowBackgroundChange={(v) => {
                const items = settings.outputItems ?? []
                updatePresentationSettings({ outputItems: updateGroupField(items, item.id, "showBackground", v) })
              }}
              onDelete={() => {
                const items = settings.outputItems ?? []
                updatePresentationSettings({ outputItems: items.filter((i) => !(i.type === "group" && i.id === item.id)) })
              }}
              onAddRichtext={() => addRichtextToGroup("outputItems", item.id)}
            >
              {item.items.map((child) => (
                <div key={child.type === "node" ? child.nodeId : child.id}>
                  {renderOutputItem(child)}
                </div>
              ))}
            </GroupCard>
          )
        }
        default:
          return null
      }
    },
    [nodeMap, renderOutputCard, findFieldDef, isFullscreen, presInputValues, isEditing, settings, updatePresentationSettings, hiddenNodeIds, isRevealingHidden, t],
  )

  // Add a group item to the specified side
  const addGroup = useCallback(
    (side: "input" | "output") => {
      const key = side === "input" ? "inputItems" : "outputItems"
      const current = settings[key] ?? []
      updatePresentationSettings({
        [key]: [...current, { type: "group" as const, id: crypto.randomUUID(), title: t("present.newGroup"), items: [] }],
      })
    },
    [settings, updatePresentationSettings, t],
  )

  // Add a richtext item inside a group
  const addRichtextToGroup = useCallback(
    (settingsKey: "inputItems" | "outputItems", groupId: string) => {
      const items = settings[settingsKey] ?? []
      const updated = items.map((item) => {
        if (item.type === "group" && item.id === groupId) {
          return {
            ...item,
            items: [...item.items, { type: "richtext" as const, id: crypto.randomUUID(), content: "" }],
          }
        }
        return item
      })
      updatePresentationSettings({ [settingsKey]: updated })
    },
    [settings, updatePresentationSettings],
  )

  // Items-based drag-end handler (reorders within the flat items list)
  const makeItemsDragEndHandler = useCallback(
    (items: PresentationItem[], settingsKey: "inputItems" | "outputItems") =>
      (event: DragEndEvent) => {
        const { active, over } = event
        if (!over || active.id === over.id) return
        const ids = items.map((item) => item.type === "node" ? item.nodeId : item.id)
        const oldIndex = ids.indexOf(active.id as string)
        const newIndex = ids.indexOf(over.id as string)
        if (oldIndex === -1 || newIndex === -1) return
        updatePresentationSettings({ [settingsKey]: arrayMove([...items], oldIndex, newIndex) })
      },
    [updatePresentationSettings],
  )

  const handleInputItemsDragEnd = useMemo(
    () => inputItems ? makeItemsDragEndHandler(inputItems, "inputItems") : handleInputDragEnd,
    [inputItems, makeItemsDragEndHandler, handleInputDragEnd],
  )
  const handleOutputItemsDragEnd = useMemo(
    () => outputItems ? makeItemsDragEndHandler(outputItems, "outputItems") : handleOutputDragEnd,
    [outputItems, makeItemsDragEndHandler, handleOutputDragEnd],
  )

  // An app (app page or embed, both full screen) priced per minute shows its
  // listing — never in the editor tab, which may hold a store left by an app —
  // until the user's recording and its length are known, then the exact
  // figure (decided 2026-10-07).
  const listedPrice = usePresentationStore((s) => s.listedPrice)
  const costLabel = hasCredits()
    ? runCostLabel({
        exact: estimatedCost,
        estimate: estimateIsApprox,
        listing: isFullscreen ? listedPrice : null,
        pending: recordingLengthPending(inputNodes, inputValues, chosenRecordingLengths),
        plusPerMinute: (n) => t("credits.plusPerMinute", { n }),
        plusPerItem: (n) => t("credits.plusPerItem", { n }),
      })
    : ""

  // Stable reference for ShareDialog nodes prop
  const allPresentationNodes = useMemo(
    () => [...orderedInputNodes, ...visibleOutputNodes],
    [orderedInputNodes, visibleOutputNodes],
  )

  // Whether the take a view shows is a Preview (F1): the same read the output
  // cards make, from the run on show, else the node's saved take.
  const isPreview = useCallback(
    (nodeId: string, url?: string) => {
      const node = nodeMap.get(nodeId)
      if (!node) return false
      const runOutput = isFullscreen ? (presNodeStates[nodeId]?.output as Record<string, unknown> | undefined) : undefined
      return outputIsPreview(node.type, node.data as Record<string, unknown>, runOutput, url)
    },
    [nodeMap, isFullscreen, presNodeStates],
  )

  // Shared props for all views
  const viewProps = {
    orderedInputNodes,
    orderedOutputNodes: visibleOutputNodes,
    getNodeStatus,
    getResult,
    getCardTitle,
    isPreview,
    onOpenMedia: handleOpenMedia,
    onOpenConfig: setConfigNode,
  }

  // The views that take inputs (horizontal, vertical, the chat composer) get the
  // runner's inputs with each clone node's "Your voice" card; the result views
  // (gallery, compare, full screen) show what the inputs hold, which it is not.
  const editableProps = {
    ...viewProps,
    orderedInputNodes: appClones.inputNodes,
    isEditing,
    sensors,
    handleInputDragEnd: handleInputItemsDragEnd,
    handleOutputDragEnd: handleOutputItemsDragEnd,
    handleRemoveNode,
    handleRemoveItem,
    settings,
    updateCardMeta,
    setPickerSection: setPickerSection as (section: "inputs" | "outputs") => void,
    renderInputCard,
    renderOutputCard,
    getNodeColumns,
    inputItems: appClones.inputItems,
    outputItems,
    renderInputItem,
    renderOutputItem,
    addGroup,
  }

  return (
    <div className="h-full flex flex-col bg-background text-foreground">
      {/* Header */}
      <div className="relative flex flex-col md:flex-row md:items-center md:justify-between px-3 md:px-6 border-b border-border bg-card shrink-0" style={{ paddingTop: 'max(0.5rem, var(--safe-area-top))' }}>
        {/* Top row: title + right-side controls */}
        <div className="flex items-center justify-between h-11 md:h-14 w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {headerLeft}
            <h1 className="text-sm md:text-lg font-semibold truncate text-foreground min-w-[3rem]">
              {workflowName || t("common.untitled")}
            </h1>
            {headerActions}
          </div>
          {/* Mobile-only: compact right-side controls */}
          <div className="flex items-center gap-1 md:hidden shrink-0">
            {isFullscreen && <ThemeToggle />}
            {user && hasCredits() && (
              isAppRunner ? (
                <TooltipProvider delayDuration={0}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div><CreditBalance userId={user.id} onClick={() => setShowGetCreditsModal(true)} /></div>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{t("present.viewCreditsPlans")}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : (
                <CreditBalance userId={user.id} />
              )
            )}
            {user && isAppRunner && (
              <TooltipProvider delayDuration={0}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button aria-label={t("nav.signOut")} variant="ghost" size="sm" onClick={signOut} className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground touch-manipulation">
                      <LogOut className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{user.email}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            {(mode === "tab" || (isFullscreen && !isShareReadOnly)) && (
              <RunTargetSelector
                nodes={nodes}
                presentationSettings={settings}
                onUpdate={isFullscreen ? updatePresPresentationSettings : updatePresentationSettings}
              />
            )}
            {isFullscreen && allowedModes.length > 1 && (
              <ViewModeSelector viewMode={viewMode} onChange={handleViewModeChange} allowedModes={allowedModes} />
            )}
          </div>
        </div>

        {/* App runner: action buttons — desktop only in header, mobile uses fixed bottom bar */}
        {isAppRunner && (
          <div className="hidden md:flex items-center gap-2 md:absolute md:left-1/2 md:-translate-x-1/2">
            {user && viewMode !== "chat" && (
              <button
                type="button"
                onClick={onNewRun}
                className={`shrink-0 whitespace-nowrap h-8 px-4 rounded-full text-sm font-medium flex items-center gap-2 transition-all duration-200 ${
                  isResetAction(newRunAction)
                    ? "text-foreground bg-muted hover:bg-muted/80 border border-border"
                    : "text-white bg-cta hover:bg-cta-hover"
                }`}
              >
                {isResetAction(newRunAction)
                  ? <RotateCcw className="h-4 w-4" />
                  : <Plus className="h-4 w-4" />}
                <span className="hidden sm:inline">{t(newRunActionLabel(newRunAction))}</span>
              </button>
            )}

            {/* In chat, the composer's Launch + per-message Stop replace the header Run/Stop. */}
            {viewMode !== "chat" && (isRunning ? (
              <button
                type="button"
                onClick={onCancel}
                className="shrink-0 whitespace-nowrap h-8 px-4 rounded-full text-sm font-medium text-white bg-red-600 hover:bg-red-700 flex items-center gap-2 transition-all duration-200"
                disabled={!onCancel}
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("common.stop")}
              </button>
            ) : (
              inputsReadOnly !== true && (
                needsMoreCredits ? (
                  <button
                    type="button"
                    onClick={() => setShowGetCreditsModal(true)}
                    className="shrink-0 whitespace-nowrap h-8 px-4 rounded-full text-sm font-medium text-white bg-cta hover:bg-cta-hover flex items-center gap-2 transition-all duration-200"
                  >
                    <Sparkles className="h-4 w-4" />
                    {t(getCreditsCtaKey(userCredits?.freeGrantState === "unclaimed" ? userCredits.tier : undefined, deploymentPayer))}
                  </button>
                ) : (
                  <>
                    {runWarning && (
                      <p className="text-xs text-amber-400 mb-1" data-testid="run-warning">{runWarning}</p>
                    )}
                    <button
                      type="button"
                      onClick={handleRunClick}
                      className="shrink-0 whitespace-nowrap h-8 px-4 rounded-full text-sm font-medium text-white bg-cta hover:bg-cta-hover flex items-center gap-2 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                      disabled={!!user && !allInputsFilled}
                    >
                      {!user ? (
                        <><LogIn className="h-4 w-4" />{t("present.signInToRun")}</>
                      ) : (
                        <><Play className="h-4 w-4" />{t("present.run")}{costLabel}</>
                      )}
                    </button>
                  </>
                )
              )
            ))}

            {/* Remix: create editable copy (only when app creator enabled it) */}
            {appSupportsRemix && (
              <>
                <div className="w-px h-5 bg-border shrink-0" />
                <button
                  type="button"
                  onClick={handleRemix}
                  disabled={isRemixing}
                  title={t("present.remixThisApp")}
                  className="shrink-0 whitespace-nowrap h-8 px-4 rounded-full text-sm font-medium text-foreground bg-muted hover:bg-muted/80 border border-border flex items-center gap-2 transition-all duration-200 disabled:opacity-50"
                >
                  {isRemixing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                  {t("present.remix")}
                </button>
              </>
            )}

            {/* More Apps */}
            <button
              type="button"
              onClick={() => window.open("/apps", "_blank")}
              title={t("present.exploreMoreApps")}
              className="shrink-0 whitespace-nowrap h-8 px-4 rounded-full text-sm font-medium text-foreground bg-muted hover:bg-muted/80 border border-border flex items-center gap-2 transition-all duration-200"
            >
              <LayoutGrid className="h-4 w-4" />
              {t("present.moreApps")}
            </button>
          </div>
        )}

        {/* Desktop-only right-side controls */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          {showFullscreenToggle && (
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleNativeFullscreen}
              title={isNativeFullscreen ? t("common.exitFullscreen") : t("common.fullscreen")}
              className="text-muted-foreground hover:text-foreground"
            >
              {isNativeFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          )}
          {isFullscreen && <ThemeToggle />}
          {user && hasCredits() && (
            isAppRunner ? (
              <TooltipProvider delayDuration={0}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div><CreditBalance userId={user.id} onClick={() => setShowGetCreditsModal(true)} /></div>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{t("present.viewCreditsPlans")}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : (
              <CreditBalance userId={user.id} />
            )
          )}
          {user && isAppRunner && (
            <TooltipProvider delayDuration={0}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button aria-label={t("nav.signOut")}
                    variant="ghost"
                    size="sm"
                    onClick={signOut}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <LogOut className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{user.email}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}

          {/* Edit/View toggle — only for editable view modes */}
          {isOwner && mode === "tab" && canEdit && (
            <Button
              variant={isEditMode ? "default" : "outline"}
              size="sm"
              onClick={() => setIsEditMode(!isEditMode)}
              className={isEditMode ? "" : "border-border text-muted-foreground hover:text-foreground hover:bg-muted"}
              title={isEditMode ? t("present.switchToViewMode") : t("present.editPresentation")}
            >
              {isEditMode ? (
                <><Eye className="h-4 w-4 me-1" />{t("common.view")}</>
              ) : (
                <><Pencil className="h-4 w-4 me-1" />{t("common.edit")}</>
              )}
            </Button>
          )}

          {(mode === "tab" || (isFullscreen && !isShareReadOnly)) && (
            <RunTargetSelector
              nodes={nodes}
              presentationSettings={settings}
              onUpdate={isFullscreen ? updatePresPresentationSettings : updatePresentationSettings}
            />
          )}

          {/* View mode selector — owner sees all, shared viewers see allowed subset */}
          {isOwner && mode === "tab" && (
            <ViewModeSelector viewMode={viewMode} onChange={handleViewModeChange} />
          )}
          {isFullscreen && allowedModes.length > 1 && (
            <ViewModeSelector viewMode={viewMode} onChange={handleViewModeChange} allowedModes={allowedModes} />
          )}

          {isOwner && mode === "tab" && workflowId && (
            <>
              <ShareDialog
                workflowId={workflowId}
                workflowName={workflowName}
                presentationSettings={settings}
                updatePresentationSettings={updatePresentationSettings}
                nodes={allPresentationNodes}
              />
              <PublishDialog
                workflowId={workflowId}
                presentationSettings={settings}
                updatePresentationSettings={updatePresentationSettings}
                // Full canvas nodes — NOT allPresentationNodes — because
                // PublishDialog auto-derives component handles from
                // sub-workflow-input / sub-workflow-output nodes, and those
                // types live in ALWAYS_EXCLUDED_TYPES (filtered out of the
                // presentation node list). ShareDialog above stays on the
                // curated list.
                nodes={nodes}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowPublishTemplate(true)}
                className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <LayoutGrid className="h-4 w-4 me-1" />
                {t("present.templateButton")}
              </Button>
              <PublishTemplateDialog
                workflowId={workflowId}
                nodes={nodes.map((n) => ({ id: n.id, type: n.type ?? "", data: (n.data ?? {}) as Record<string, unknown> }))}
                edges={edges.map((e) => ({ id: e.id, source: e.source, target: e.target }))}
                open={showPublishTemplate}
                onOpenChange={setShowPublishTemplate}
              />
              <WorkflowThumbnailButton workflowId={workflowId} />
            </>
          )}

          {mode === "tab" && workflowId && (
            <Button
              variant="outline"
              size="sm"
              disabled={isOpeningNewTab}
              onClick={async () => {
                if (isOpeningNewTab) return
                setIsOpeningNewTab(true)
                try {
                  const { shareToken } = await shareWorkflow(workflowId)
                  window.open(`/present/${shareToken}`, "_blank")
                } catch {
                  toast.error(tx("present.failedOpenNewTab"))
                } finally {
                  setIsOpeningNewTab(false)
                }
              }}
              title={t("present.openInNewTab")}
              className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              <ExternalLink className="h-4 w-4" />
            </Button>
          )}

          {/* Run / Stop button — tab/share mode only (app runner uses centered buttons above) */}
          {!isAppRunner && !isShareReadOnly && (
            isRunning ? (
              <button
                type="button"
                onClick={onCancel}
                className="h-8 px-4 rounded-full text-sm font-medium text-white bg-red-600 hover:bg-red-700 flex items-center gap-2 transition-all duration-200"
                disabled={!onCancel}
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("common.stop")}
              </button>
            ) : (
              <>
                {runWarning && (
                  <p className="text-xs text-amber-400 mb-1" data-testid="run-warning">{runWarning}</p>
                )}
                <button
                  type="button"
                  onClick={handleRunClick}
                  className="h-8 px-4 rounded-full text-sm font-medium text-white bg-cta hover:bg-cta-hover flex items-center gap-2 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={(!isFullscreen && mode === "tab" && !onRun) || (isFullscreen && !allInputsFilled && !!user)}
                >
                  {isFullscreen && !user ? (
                    <><LogIn className="h-4 w-4" />{t("present.signInToRun")}</>
                  ) : (
                    <><Play className="h-4 w-4" />{t("present.run")}{costLabel}</>
                  )}
                </button>
              </>
            )
          )}
        </div>
      </div>

      {/* Hidden nodes pill */}
      {(hiddenNodeIds.size > 0 || hiddenResultKeys.size > 0) && (
        <div className="flex justify-center mb-3">
          <HiddenNodesPill
            count={hiddenNodeIds.size + hiddenResultKeys.size}
            isRevealing={isRevealingHidden}
            onToggleReveal={handleToggleReveal}
          />
        </div>
      )}

      {/* A run a deployment's wallet stopped: its reason and its offered step, once for the run */}
      {isFullscreen && viewMode !== "chat" && (
        <RunWalletNotice nodeStates={presNodeStates} failed={presStatus === "failed"} refusal={runStartWalletRefusal ?? presStartWalletRefusal} className="mx-3 md:mx-6 mb-3" />
      )}

      {/* Content: view-specific layout */}
      {viewMode === "horizontal" && (
        <HorizontalView
          {...editableProps}
          splitRatio={splitRatio}
          containerRef={containerRef}
          handleDividerMouseDown={handleDividerMouseDown}
          onSplitRatioChange={handleSplitRatioChange}
        />
      )}
      {viewMode === "vertical" && <VerticalView {...editableProps} />}
      {viewMode === "gallery" && <GalleryView {...viewProps} />}
      {viewMode === "fullscreen" && (
        <FullscreenView {...viewProps} onBack={handleExitFullscreenView} runSlots={runSlots} />
      )}
      {viewMode === "compare" && (
        <CompareView
          {...viewProps}
          initialLeft={settings.compareLeft}
          initialRight={settings.compareRight}
          onSelectionChange={handleCompareSelectionChange}
        />
      )}
      {viewMode === "chat" && (
        <ChatView
          {...editableProps}
          runSlots={runSlots}
          appName={workflowName}
          launch={runSlots?.launch}
          costLabel={costLabel}
          needsMoreCredits={needsMoreCredits}
          allInputsFilled={allInputsFilled}
        />
      )}

      {/* Node picker dialog */}
      {pickerSection && (
        <NodePickerDialog
          open
          onOpenChange={(open) => { if (!open) setPickerSection(null) }}
          section={pickerSection}
        />
      )}

      {/* Shared media lightbox with prev/next navigation */}
      {lightboxItem && (
        <MediaPreviewModal
          isOpen
          onClose={() => setLightboxNodeId(null)}
          type={lightboxItem.type}
          url={lightboxItem.url}
          quality={lightboxItem.quality}
          currentIndex={lightboxIndex}
          totalCount={mediaItems.length}
          onPrev={lightboxIndex > 0 ? handleLightboxPrev : undefined}
          onNext={lightboxIndex < mediaItems.length - 1 ? handleLightboxNext : undefined}
        />
      )}

      {/* Config modal for config-type input nodes */}
      <NodeConfigModal
        node={configNode}
        open={!!configNode}
        onOpenChange={(o) => { if (!o) setConfigNode(null) }}
      />

      {/* Get Credits modal for app runner */}
      {isAppRunner && userCredits && (
        <GetCreditsModal
          open={showGetCreditsModal}
          onClose={() => setShowGetCreditsModal(false)}
          tier={userCredits.effectiveTier}
          /* `displayFigure`, which IS the gate's own number whenever the gate
             can fire — and stays honest when this modal is opened by the
             server's 402 instead, in the window where no client gate runs. */
          balance={spendableCredits(userCredits, deploymentPayer).displayFigure}
          required={estimatedCost}
        />
      )}

      {/* Editor modals (fullscreen renders locally; tab mode for audio only) */}
      {editState && (
        <Suspense fallback={null}>
          {editState.type === "video" && (
            <FreeCutEditorModal
              videoUrl={editState.url}
              onExportComplete={(blob) => handleEditorSave(blob)}
              onClose={() => setEditState(null)}
            />
          )}
          {editState.type === "image" && (
            <FilerobotEditorModal
              imageUrl={editState.url}
              onSaveComplete={(blob: Blob) => handleEditorSave(blob)}
              onClose={() => setEditState(null)}
            />
          )}
          {editState.type === "audio" && (
            <AudiomassEditorModal
              audioUrl={editState.url}
              onExportComplete={(blob) => handleEditorSave(blob)}
              onClose={() => setEditState(null)}
            />
          )}
        </Suspense>
      )}

      {/* Mobile fixed bottom action bar for app runner — stays above keyboard */}
      {isAppRunner && (
        <div className="md:hidden fixed bottom-0 start-0 end-0 z-50 flex items-center justify-center gap-2 px-3 py-2 bg-card/95 backdrop-blur-lg border-t border-border" style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
          {user && viewMode !== "chat" && (
            <button
              type="button"
              onClick={onNewRun}
              className={`shrink-0 whitespace-nowrap h-10 px-4 rounded-full text-sm font-medium flex items-center gap-2 transition-all duration-200 touch-manipulation ${
                isResetAction(newRunAction)
                  ? "text-foreground bg-muted hover:bg-muted/80 border border-border"
                  : "text-white bg-cta hover:bg-cta-hover"
              }`}
            >
              {isResetAction(newRunAction)
                ? <RotateCcw className="h-4 w-4" />
                : <Plus className="h-4 w-4" />}
              {t(newRunActionLabel(newRunAction))}
            </button>
          )}

          {viewMode !== "chat" && (isRunning ? (
            <button
              type="button"
              onClick={onCancel}
              className="shrink-0 whitespace-nowrap h-10 px-4 rounded-full text-sm font-medium text-white bg-red-600 hover:bg-red-700 flex items-center gap-2 transition-all duration-200 touch-manipulation"
              disabled={!onCancel}
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("common.stop")}
            </button>
          ) : (
            inputsReadOnly !== true && (
              needsMoreCredits ? (
                <button
                  type="button"
                  onClick={() => setShowGetCreditsModal(true)}
                  className="shrink-0 whitespace-nowrap h-10 px-4 rounded-full text-sm font-medium text-white bg-cta hover:bg-cta-hover flex items-center gap-2 transition-all duration-200 touch-manipulation"
                >
                  <Sparkles className="h-4 w-4" />
                  {t(getCreditsCtaKey(userCredits?.freeGrantState === "unclaimed" ? userCredits.tier : undefined, deploymentPayer))}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleRunClick}
                  className="shrink-0 whitespace-nowrap h-10 px-4 rounded-full text-sm font-medium text-white bg-cta hover:bg-cta-hover flex items-center gap-2 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed touch-manipulation"
                  disabled={!!user && !allInputsFilled}
                >
                  {!user ? (
                    <><LogIn className="h-4 w-4" />{t("present.signInToRun")}</>
                  ) : (
                    <><Play className="h-4 w-4" />{t("present.run")}{costLabel}</>
                  )}
                </button>
              )
            )
          ))}

          {appSupportsRemix && (
            <button
              type="button"
              onClick={handleRemix}
              disabled={isRemixing}
              title={t("present.remixThisApp")}
              className="shrink-0 whitespace-nowrap h-10 px-3 rounded-full text-sm font-medium text-foreground bg-muted hover:bg-muted/80 border border-border flex items-center gap-2 transition-all duration-200 disabled:opacity-50 touch-manipulation"
            >
              {isRemixing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => window.open("/apps", "_blank")}
            title={t("present.exploreMoreApps")}
            className="shrink-0 whitespace-nowrap h-10 px-3 rounded-full text-sm font-medium text-foreground bg-muted hover:bg-muted/80 border border-border flex items-center gap-2 transition-all duration-200 touch-manipulation"
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  )
}
