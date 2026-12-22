import { useCallback, useEffect, useRef, useState, useMemo, Suspense } from "react";
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry";
import { RUN_BUTTON_GLASS_CLASS } from "@/lib/run-button-style";
import { useNavigate, useSearchParams } from "react-router-dom";
import { VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { filterCloneNodes } from "@nodaro/shared/workflow"
import { getOutputType } from "@nodaro/shared/apps"
import { ReactFlowProvider } from "@xyflow/react";
import { useSurfaceAvailability } from "@/lib/surface-availability";
import { useQuery } from "@tanstack/react-query";
import {
  Play,
  Loader2,
  Square,
  DollarSign,
  Layers,
  History,
  Monitor,
  ChevronDown,
  Trash2,
  RotateCcw,
  StepForward,
  ExternalLink,
  Copy,
} from "lucide-react";
import { WorkflowCanvas } from "../workflow-canvas";
import { NodeToolbar } from "../node-toolbar";
import { ConfigPanel } from "../config-panel";
import { PipelinePanel } from "../pipeline-panel/pipeline-panel";
import { EditorToolbar } from "../editor-toolbar";
import { EditorErrorBoundary } from "../editor-error-boundary";
import { UnsavedChangesDialog } from "../unsaved-changes-dialog";
import { NavigateWithGuardContext } from "@/hooks/use-navigate-with-guard";
import { ExecutionsTab } from "../executions-tab";
import { useTriggeredRunFollow } from "./use-triggered-run-follow";
import { useLaneSizesPrefetch } from "./use-lane-sizes-prefetch";
import { followTriggeredRun, paintEndedTriggeredRun } from "./follow-triggered-run";
import { ExecutionStatusBar } from "../execution-status-bar";
import { CostTab } from "../cost-tab";
import { SubWorkflowBreadcrumb } from "../sub-workflow-breadcrumb";
import { McpConversationBanner } from "../mcp-conversation-banner";
import { useSubWorkflowStack } from "@/hooks/use-sub-workflow-stack";
import { jumpToBreadcrumb, jumpToBreadcrumbRoot } from "@/lib/sub-workflow-navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { shouldConfirmDiscard, suppressDiscardConfirm } from "@/lib/run-confirm-pref";
import { useWorkflowPersistence } from "@/hooks/use-workflow-persistence";
import { useWorkflowStore, type SingleNodeRunOptions } from "@/hooks/use-workflow-store";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { useUndoRedoSubscription } from "@/hooks/use-undo-redo";
import { useSyncEditorPreferences } from "@/hooks/use-sync-editor-preferences";
import { useAltKeyTracker } from "@/hooks/use-alt-key";
import { useProjectsStore } from "@/hooks/use-projects-store";
import { useAuth } from "@/hooks/use-auth";
import { useNodeDefaults } from "@/hooks/use-node-defaults";
import { createClient } from "@/lib/supabase";
import { imageEditSource, recordImageEdit } from "@/lib/record-image-edit";
import { StorageExceededError, uploadFile, uploadFailureText, setCurrentWorkflowId, cancelJob, discardWorkflowExecution } from "@/lib/api";
import { toast } from "sonner";
import { probeMediaMetadata } from "@/lib/probe-media-metadata";
import { matchShortcut, SHORTCUTS } from "@/lib/shortcuts";
import { queryClient } from "@/lib/query-client";
import { hasCredits } from "@/lib/edition";
import { formatCreditsSuffix } from "@/hooks/use-llm-price";
import { useBillingSurface } from "@/hooks/use-billing-surface";
import { getCachedCredits, prefetchModelCredits, isModelUnpriced } from "@/ee/hooks/use-model-credits";
import { useStats } from "@/hooks/queries/use-stats-queries";
import { InsufficientCreditsModal } from "@/ee/components/credits/InsufficientCreditsModal";
import { StorageExceededModal } from "@/ee/components/credits/StorageExceededModal";
import { SubscriptionRequiredModal } from "@/ee/components/credits/SubscriptionRequiredModal";
import { useRunConfirm } from "./run-confirm-dialog";
import { openInsufficientCreditsDialog } from "./credits-shortfall";
import { handleRenderFinal } from "./render-final-handler";
import { handleContinueFailedRun } from "./continue-failed-run";
import { continuableFailedRun } from "./continuable-failed-run";
import { executionsPageQuery } from "../executions-query";
import { previewSingleRunRefusal } from "./preview-gate";
import { estimateWholeRun, wholeRunExecutable } from "./estimate-run-credits";
import type { RunUnpriced } from "./run-unpriced";
import { ugcPriceNoteKey, ugcRunCredits, ugcRunFigureNow, ugcRunParts, type UgcPriceState } from "./ugc-run-estimate";
import { runSetPriceState, useUgcRunAnswers } from "@/hooks/use-run-from-here-credits";
import { PromptQuickEditModal } from "@/components/nodes/prompt-quick-edit-modal";
import {
  isExecutableNode,
  SERVER_RUN_ONLY_TYPES,
  type ExecutionContext,
} from "./types";
import {
  handleRun,
  handleRunSingleNode,
  handleRunFromHere,
  handleRunUpToHere,
  handleRunSelected,
  restorePollingForRunningJobs,
  streamBackendExecution,
  teardownActiveWorkflowStream,
  detachActiveWorkflowStream,
  releaseSingleRunGuards,
  hasActiveWorkflowStream,
} from "./run-handlers";
import { handleGenerateSceneImage as generateSceneImage, handleExpandStoryboard as expandStoryboard, handleCreateSceneNode as createSceneNode } from "./scene-story-handlers";
import { handleGenerateCharacterAsset, handleGenerateObjectAsset, handleGenerateLocationAsset } from "./asset-executors";
import { handleCreateNodesFromWriter as createNodesFromWriter, handleRunAllWriterImageNodes as runAllWriterImageNodes } from "./ai-writer-handlers";
import { resolveManualEdit } from "./execute-node";
import { extractNodeOutput } from "./execution-graph";
import { orderNodesParentFirst } from "./group-coords";
import { unloadNeedsPrompt, unloadSaveRequest } from "./unload-save";
import { FreeCutImportPicker } from "../freecut-import-picker";
import { studioWorkflowUrl } from "@/lib/studio";
import { hasSavableChanges, isSaveRefused } from "@/hooks/workflow-save-refusal";
import { RemixProjectDialog } from "@/components/editor/remix-project-dialog";
import type { GeneratedResult } from "@/types/nodes";
import { nodeOf } from "@/lib/workflow-node";
import { runtimeSupabaseAnonKey, runtimeSupabaseUrl } from "@/lib/runtime-config";
import { ConnectProviderWatcher } from "./connect-provider-watcher"
import { CopilotPanelSlot, CopilotToolbarButton, type CopilotNodeEstimate } from "./copilot-panel-slot"
import { useT } from "@/lib/i18n";
import { surfaceFeatureHidden } from "@/lib/surface-selectors"
const FreeCutEditorModal = lazy(() => import("../freecut-editor-modal").then(m => ({ default: m.FreeCutEditorModal })));
const FilerobotEditorModal = lazy(() => import("../filerobot-editor-modal").then(m => ({ default: m.FilerobotEditorModal })));
const PresentationViewLazy = lazy(() => import("../../presentation/presentation-view").then(m => ({ default: m.PresentationView })));
const CharacterStudioModal = lazy(() => import("../character-studio"));
const LocationStudioModal = lazy(() => import("../location-studio/location-studio-modal"));
const ObjectStudioModal = lazy(() => import("../object-studio/object-studio-modal"));
const CreatureStudioModal = lazy(() => import("../creature-studio/creature-studio-modal"));

interface WorkflowEditorProps {
  readonly projectId?: string;
  readonly workflowId?: string;
}

export function WorkflowEditor({ projectId, workflowId }: WorkflowEditorProps) {
  const t = useT();
  const { user } = useAuth();
  // B2: the Cost tab trigger mounts whenever a metering authority is registered
  // (nodaro-cloud, or an external overlay provider), not only under hasCredits().
  const { surface: billingSurface } = useBillingSurface();
  const { save, load, saving, loading } = useWorkflowPersistence(projectId);
  const fetchProjects = useProjectsStore((s) => s.fetchProjects);
  const createWorkflowWithContent = useProjectsStore((s) => s.createWorkflowWithContent);
  useUndoRedoSubscription();
  useAltKeyTracker();
  // Fills the store's per-user editor preferences (variable display mode, node
  // double-click action) from their saved values. The editor is the only reader
  // — presentation's ReadOnlyPromptBlock pins "resolved" and never consults the
  // store — so this is the only mount needed.
  useSyncEditorPreferences();
  // Hydrate admin node defaults into React Query cache so addNode() can read them
  // synchronously. Cache key matches what use-workflow-store.addNode() reads.
  useNodeDefaults();
  const navigate = useNavigate();
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);
  const [remixOpen, setRemixOpen] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(null);
  // A link may open the editor on its Executions tab — `?tab=executions&execution=<id>`
  // is how a collection record links to the run that saved it. Only that tab is
  // reachable this way (Present and Cost are gated per deployment), and both
  // parameters are read once and then dropped from the address bar, so a reload
  // or a later tab switch does not open the run again.
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<"editor" | "present" | "executions" | "cost">(() =>
    searchParams.get("tab") === "executions" ? "executions" : "editor",
  );
  const [linkedExecutionId, setLinkedExecutionId] = useState<string | null>(() => searchParams.get("execution"));
  useEffect(() => {
    if (!searchParams.has("tab") && !searchParams.has("execution")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("tab");
    next.delete("execution");
    setSearchParams(next, { replace: true });
    // Once, on arrival: both values were captured into state above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A run the editor did not start (Telegram, MCP, API, a schedule, a webhook)
  // is followed on the canvas (wired below, after ctx). onExecutionStarted
  // (defined before that) reaches the watch through this ref.
  const followHandledRef = useRef<(executionId: string) => void>(() => {});
  const followWorkflowId = useWorkflowStore((s) => s.workflowId);
  /** "Continue from failed", wired below once the run callbacks exist. */
  const continueFailedRef = useRef<(executionId: string) => void>(() => {});
  // Not before the nodes are in: `load()` sets the workflow id first, and a
  // look at an empty canvas would paint nothing and lose the run's marks.
  const isWorkflowLoading = useWorkflowStore((s) => s.isWorkflowLoading);
  const [sidebarVisible, setSidebarVisible] = useState(false);
  // Confirm dialog for the fallback single-node discard control. Holds the
  // action to run on confirm (or null when closed); mirrors run-node-button.tsx.
  const [singleDiscardConfirm, setSingleDiscardConfirm] = useState<(() => void) | null>(null);
  const [singleDiscardDontAsk, setSingleDiscardDontAsk] = useState(false);
  const isMobile = useIsMobile();
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId);
  const isReadOnly = useWorkflowStore((s) => s.isReadOnly);
  // The server refused this caller's write to the open workflow: the canvas
  // stays live, nothing is kept, and a copy is the only way to keep working.
  const saveRefused = useWorkflowStore(isSaveRefused);
  const selectedPipelineId = useWorkflowStore((s) => {
    if (!s.selectedNodeId) return undefined;
    const node = s.nodes.find((n) => n.id === s.selectedNodeId);
    if (!node || node.type !== "generative-pipeline") return undefined;
    const data = node.data as { pipeline_id?: string } | undefined;
    return data?.pipeline_id;
  });
  const configPanelFullscreen = useWorkflowStore((s) => s.configPanelFullscreen);
  const pendingNavRef = useRef<string | null>(null);
  const pollIntervalsRef = useRef<Set<ReturnType<typeof setInterval>>>(
    new Set(),
  );
  const ownerWorkflowIdRef = useRef<string | null>(workflowId ?? null);
  /** Every workflow the editor loads in place counts one: a run click taken before it is no longer live (run-handlers.ts). */
  const workflowSwitchesRef = useRef(0);
  const [showInsufficientCredits, setShowInsufficientCredits] = useState(false);
  const [insufficientCreditsData, setInsufficientCreditsData] = useState<{
    required: number;
    available: number;
    tier: string;
    note?: string;
  } | null>(null);
  const [workflowCreditEstimate, setWorkflowCreditEstimate] =
    useState<number>(0);
  const [workflowCreditEstimateVersion, setWorkflowCreditEstimateVersion] = useState<number | null>(null);
  // The figure holds a metered LLM call's ESTIMATE (any metered node in the
  // run): the Execute button reads `≈N` (spec §8.5).
  const [workflowCreditEstimateIsApprox, setWorkflowCreditEstimateIsApprox] = useState(false);
  // A node of the run is a metered LLM call the server refuses to price: the
  // figure leaves it out (and the run would be refused), so the badge says
  // "not priced yet" with the server's sentence instead of quoting it.
  const [workflowCreditUnpriced, setWorkflowCreditUnpriced] = useState<RunUnpriced | undefined>(undefined);
  const [estimateLoading, setEstimateLoading] = useState(false);
  // What a whole run can hold while its clips render: the balance check's figure, and the Copilot's auto limit's.
  const [workflowCreditHold, setWorkflowCreditHold] = useState<number>(0);
  // Why the published figure is not the server's checked one for its UGC part (on its way, not to be had, ...):
  // marked on the badge, and handed to the Copilot.
  const [ugcPriceState, setUgcPriceState] = useState<UgcPriceState | undefined>(undefined);
  const [showStorageExceeded, setShowStorageExceeded] = useState(false);
  const [storageExceededData, setStorageExceededData] = useState<{
    usedBytes: number;
    quotaBytes: number;
    tier: string;
  } | null>(null);
  const [showSubscriptionRequired, setShowSubscriptionRequired] = useState(false);

  // ---------------------------------------------------------------------------
  // FreeCut modal (manual-edit node + universal edit from any video node)
  // ---------------------------------------------------------------------------

  const storeNodes = useWorkflowStore((s) => s.nodes);
  const storeEdges = useWorkflowStore((s) => s.edges);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const freecutEdit = useWorkflowStore((s) => s.freecutEdit);
  const closeFreeCut = useWorkflowStore((s) => s.closeFreeCut);

  const manualEditNode = useMemo(
    () => storeNodes.find((n) => n.type === "manual-edit" && n.data.isEditorOpen),
    [storeNodes],
  );

  const meData = nodeOf(manualEditNode, "manual-edit")?.data;
  const freecutNodeId = manualEditNode ? manualEditNode.id : freecutEdit?.nodeId;
  const isFreeCutOpen = !!manualEditNode || !!freecutEdit;

  // Collect all media assets from every node in the workflow for the import picker
  const allWorkflowAssets = useMemo(() => {
    if (!isFreeCutOpen) return undefined;
    const assets: Array<{ nodeId: string; url: string; type: "video" | "image" | "audio"; label?: string; thumbnailUrl?: string }> = [];
    for (const node of storeNodes) {
      if (!node.type) continue;
      const outputType = getOutputType(node.type);
      if (outputType !== "video" && outputType !== "image" && outputType !== "audio") continue;
      const url = extractNodeOutput(node);
      if (!url) continue;
      const srcData = node.data as Record<string, unknown>;
      const label = (srcData.label as string) ?? node.type;
      let thumbnailUrl: string | undefined;
      if (outputType === "image") {
        thumbnailUrl = url;
      } else {
        const results = (srcData.generatedResults as Array<{ thumbnailUrl?: string }> | undefined) ?? [];
        const activeIdx = (srcData.activeResultIndex as number | undefined) ?? 0;
        thumbnailUrl = results[activeIdx]?.thumbnailUrl ?? (srcData.thumbnailUrl as string | undefined);
      }
      assets.push({ nodeId: node.id, url, type: outputType, label, thumbnailUrl });
    }
    return assets.length > 0 ? assets : undefined;
  }, [isFreeCutOpen, storeNodes]);

  // For manual-edit nodes: collect assets from directly connected upstream nodes
  const manualEditConnectedAssets = useMemo(() => {
    if (!manualEditNode) return undefined;
    // Every video producer (@nodaro/shared) — a new one is a Manual Edit source with no edit here.
    const VIDEO_TYPES = VIDEO_PRODUCER_TYPES;
    const IMAGE_TYPES = new Set([
      "generate-image", "upload-image", "image-to-image", "edit-image",
      "scene", "character", "object", "location", "face", "extract-frame",
    ]);
    const AUDIO_TYPES = new Set([
      "text-to-speech", "generate-music", "text-to-audio", "upload-audio",
      "reference-audio", "trim-audio", "adjust-volume", "mix-audio",
      "audio-isolation", "suno-generate", "suno-cover",
    ]);
    const assets: Array<{ nodeId: string; url: string; type: "video" | "image" | "audio"; label?: string }> = [];
    const inEdges = storeEdges.filter((e) => e.target === manualEditNode.id);
    for (const edge of inEdges) {
      const src = storeNodes.find((n) => n.id === edge.source);
      if (!src?.type) continue;
      const url = extractNodeOutput(src);
      if (!url) continue;
      const srcData = src.data as Record<string, unknown>;
      const label = (srcData.label as string) ?? src.type;
      let type: "video" | "image" | "audio" | undefined;
      if (VIDEO_TYPES.has(src.type)) type = "video";
      else if (IMAGE_TYPES.has(src.type)) type = "image";
      else if (AUDIO_TYPES.has(src.type)) type = "audio";
      if (type) assets.push({ nodeId: src.id, url, type, label });
    }
    return assets.length > 0 ? assets : undefined;
  }, [manualEditNode, storeNodes, storeEdges]);

  const freecutPrimaryAsset = manualEditNode
    ? manualEditConnectedAssets?.find(a => a.type === "video")
    : undefined;
  const freecutVideoUrl = manualEditNode
    ? (freecutPrimaryAsset?.url ?? meData?.inputVideoUrl ?? "")
    : (freecutEdit?.videoUrl ?? "");
  const freecutAdditionalAssets = manualEditNode
    ? manualEditConnectedAssets?.filter((a) => a.nodeId !== freecutPrimaryAsset?.nodeId)
    : undefined;
  const freecutProjectUrl = manualEditNode
    ? (meData?.generatedResults?.[meData?.activeResultIndex ?? 0]?.freecutProjectUrl)
    : freecutEdit?.freecutProjectUrl;

  // ---------------------------------------------------------------------------
  // Filerobot image editor modal (universal edit from any image node)
  // ---------------------------------------------------------------------------

  const imageEdit = useWorkflowStore((s) => s.imageEdit);
  const closeImageEdit = useWorkflowStore((s) => s.closeImageEdit);

  // ---------------------------------------------------------------------------
  // Character Studio modal (full-screen entity editor opened from character node)
  // ---------------------------------------------------------------------------

  const characterStudioNodeId = useWorkflowStore((s) => s.characterStudioNodeId);
  const setCharacterStudioNodeId = useWorkflowStore((s) => s.setCharacterStudioNodeId);
  const locationStudioNodeId = useWorkflowStore((s) => s.locationStudioNodeId);
  const setLocationStudioNodeId = useWorkflowStore((s) => s.setLocationStudioNodeId);
  const objectStudioNodeId = useWorkflowStore((s) => s.objectStudioNodeId);
  const setObjectStudioNodeId = useWorkflowStore((s) => s.setObjectStudioNodeId);
  const creatureStudioNodeId = useWorkflowStore((s) => s.creatureStudioNodeId);
  const setCreatureStudioNodeId = useWorkflowStore((s) => s.setCreatureStudioNodeId);

  const imageEditUrl = imageEdit?.imageUrl ?? "";
  const imageEditDesignStateUrl = imageEdit?.designStateUrl;
  const imageEditNodeId = imageEdit?.nodeId;
  const isImageEditOpen = !!imageEdit;

  const handleFreeCutExport = useCallback(
    async (blob: Blob, projectJson?: unknown) => {
      const nodeId = freecutNodeId;
      if (!nodeId) return;
      const isManualEdit = !!manualEditNode;
      try {
        const file = new File([blob], "freecut-edit.mp4", { type: "video/mp4" });
        // Probe video metadata in parallel with upload — by the time the upload
        // resolves, dimensions/duration are ready to embed in the result so the
        // node sizes correctly on first render.
        const [result, mediaMeta] = await Promise.all([
          uploadFile(file, user?.id),
          probeMediaMetadata(blob),
        ]);
        const url = result.url;

        // Upload project JSON to R2 for future restore
        let projectUrl: string | undefined;
        if (projectJson) {
          try {
            const headers = await import("@/lib/api").then((m) => m.getAuthHeaders());
            const res = await fetch("/v1/upload-json", {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              body: JSON.stringify(projectJson),
            });
            if (res.ok) {
              const data = await res.json();
              projectUrl = data.url;
            }
          } catch {
            // Project save failed — video still saved successfully
          }
        }

        const newResult: GeneratedResult = {
          url,
          jobId: `freecut-edit-${Date.now()}`,
          timestamp: new Date().toISOString(),
          freecutProjectUrl: projectUrl,
          ...(mediaMeta?.width && mediaMeta?.height ? { width: mediaMeta.width, height: mediaMeta.height } : {}),
          ...(mediaMeta?.duration !== undefined ? { duration: mediaMeta.duration } : {}),
        };
        const freshNode = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
        const prev = freshNode ? ((freshNode.data as Record<string, unknown>).generatedResults as readonly GeneratedResult[] ?? []) : [];
        updateNodeData(nodeId, {
          executionStatus: "completed",
          generatedVideoUrl: url,
          generatedResults: [newResult, ...prev],
          activeResultIndex: 0,
          ...(isManualEdit ? { isEditorOpen: false } : {}),
        });
        if (isManualEdit) resolveManualEdit(nodeId);
        if (!isManualEdit) closeFreeCut();
      } catch (err) {
        if (err instanceof StorageExceededError) {
          setShowStorageExceeded(true);
          setStorageExceededData({ usedBytes: err.usedBytes, quotaBytes: err.quotaBytes, tier: err.tier });
        }
        if (isManualEdit) {
          updateNodeData(nodeId, {
            executionStatus: "failed",
            errorMessage: uploadFailureText(err),
            isEditorOpen: false,
          });
        } else if (!(err instanceof StorageExceededError)) {
          // The editor closes: the reason must not close with it (a full storage has its dialog).
          toast.error(uploadFailureText(err));
        }
        if (!isManualEdit) closeFreeCut();
      }
    },
    [freecutNodeId, manualEditNode, user?.id, updateNodeData, closeFreeCut],
  );

  const handleFreeCutClose = useCallback(() => {
    if (manualEditNode) {
      updateNodeData(manualEditNode.id, { isEditorOpen: false });
    }
    if (freecutEdit) {
      closeFreeCut();
    }
  }, [manualEditNode, freecutEdit, updateNodeData, closeFreeCut]);

  // ---------------------------------------------------------------------------
  // FreeCut import picker (workflow assets + library + file system)
  // ---------------------------------------------------------------------------

  const [importPickerOpen, setImportPickerOpen] = useState(false);
  const [importPickerAccept, setImportPickerAccept] = useState("video/*,audio/*,image/*");
  const [importPickerMultiple, setImportPickerMultiple] = useState(true);
  const sendImportFilesRef = useRef<((files: Array<{ name: string; type: string; size: number; buffer: ArrayBuffer }>) => void) | null>(null);

  const handleImportRequest = useCallback((accept: string, multiple: boolean) => {
    setImportPickerAccept(accept);
    setImportPickerMultiple(multiple);
    setImportPickerOpen(true);
  }, []);

  const handleImportFiles = useCallback((files: Array<{ name: string; type: string; size: number; buffer: ArrayBuffer }>) => {
    sendImportFilesRef.current?.(files);
    setImportPickerOpen(false);
  }, []);

  const handleImageEditSave = useCallback(
    async (blob: Blob, designState: unknown) => {
      const nodeId = imageEditNodeId;
      if (!nodeId) return;
      try {
        const file = new File([blob], "edited-image.png", { type: "image/png" });

        // Upload image, designState, and probe dimensions all in parallel.
        const uploadImagePromise = uploadFile(file, user?.id);
        const uploadDesignStatePromise = designState
          ? import("@/lib/api")
              .then((m) => m.getAuthHeaders())
              .then((headers) =>
                fetch("/v1/upload-json", {
                  method: "POST",
                  headers: { ...headers, "Content-Type": "application/json" },
                  body: JSON.stringify(designState),
                }),
              )
              .then((res) => (res.ok ? res.json() : undefined))
              .then((data) => data?.url as string | undefined)
              .catch(() => undefined)
          : Promise.resolve(undefined);

        const [imageResult, designStateUrl, mediaMeta] = await Promise.all([
          uploadImagePromise,
          uploadDesignStatePromise,
          probeMediaMetadata(blob),
        ]);
        const url = imageResult.url;

        // A real job (history, gallery, a source to edit again), linked to the
        // picture it was made from; a local id when it cannot be recorded.
        const recordedJobId = await recordImageEdit({
          assetId: imageResult.assetId,
          source: imageEditSource(
            useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined,
            imageEditUrl,
          ),
          editStateUrl: designStateUrl,
        });

        const newResult: GeneratedResult = {
          url,
          jobId: recordedJobId ?? `image-edit-${Date.now()}`,
          timestamp: new Date().toISOString(),
          filerobotDesignStateUrl: designStateUrl,
          ...(mediaMeta?.width && mediaMeta?.height ? { width: mediaMeta.width, height: mediaMeta.height } : {}),
        };

        const freshNode = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
        const freshData = freshNode?.data as Record<string, unknown> | undefined;
        const prev = (freshData?.generatedResults as readonly GeneratedResult[] | undefined) ?? [];

        const nodeType = freshNode?.type ?? "";
        const isEntity = ["character", "face", "object", "location"].includes(nodeType);
        const legacyUrlField = isEntity ? "sourceImageUrl" : "generatedImageUrl";

        updateNodeData(nodeId, {
          executionStatus: "completed",
          [legacyUrlField]: url,
          generatedResults: [newResult, ...prev],
          activeResultIndex: 0,
        });

        closeImageEdit();
      } catch (err) {
        if (err instanceof StorageExceededError) {
          setShowStorageExceeded(true);
          setStorageExceededData({ usedBytes: err.usedBytes, quotaBytes: err.quotaBytes, tier: err.tier });
        } else {
          toast.error(uploadFailureText(err));
        }
        closeImageEdit();
      }
    },
    [imageEditNodeId, imageEditUrl, user?.id, updateNodeData, closeImageEdit],
  );

  const handleImageEditClose = useCallback(() => {
    closeImageEdit();
  }, [closeImageEdit]);

  // ---------------------------------------------------------------------------
  // Credit estimate: the run's own (`estimateWholeRun` — the confirm and the
  // precheck price the same graph through the same function), so the badge
  // counts fan-out, output minutes and each of several providers as they do.
  // A run holding UGC nodes is priced with the server's figure for its UGC
  // part (an editor run draws every creator option): the cached answers, one
  // per UGC video, the confirm and the balance check read too. The badge never
  // waits for them: until they land, or when one cannot be had or checked, it
  // shows its figure marked as an estimate. The Copilot is handed the same
  // published figure.
  // ---------------------------------------------------------------------------
  const wholeRunNodes = useMemo(() => wholeRunExecutable(storeNodes), [storeNodes]);
  const ugcAnswers = useUgcRunAnswers(wholeRunNodes, storeNodes, storeEdges);
  // What this install runs prices some nodes (Nodaro Video Upscale with no mode): re-price once its answer lands.
  const surfaceAvailability = useSurfaceAvailability();
  useEffect(() => {
    if (!hasCredits()) return;
    const publish = ({ total, estimate, unpriced }: { total: number; estimate: boolean; unpriced?: RunUnpriced }) => {
      const figure = ugcRunParts(wholeRunNodes, storeNodes, storeEdges)
        ? ugcRunCredits(wholeRunNodes, storeNodes, storeEdges, getCachedCredits, ugcAnswers.answerOf, ugcAnswers.ticketAnswerOf)
        : null;
      setWorkflowCreditEstimate(figure ? figure.credits : total);
      // `≈` exactly when the server's figure is an estimate: with a UGC part, the server's own part
      // flags (`estimateParts`) folded with every other node's line; otherwise the lines alone.
      setWorkflowCreditEstimateIsApprox(figure ? figure.approx : estimate);
      setWorkflowCreditUnpriced(figure ? figure.unpriced : unpriced);
      setWorkflowCreditHold(figure ? figure.hold : total);
      setUgcPriceState(figure ? runSetPriceState(figure, ugcAnswers) : undefined);
      // Stamp it with the graph it describes. A consumer that must not spend
      // against a stale price compares versions rather than racing a boolean.
      setWorkflowCreditEstimateVersion(useWorkflowStore.getState().loadedVersion);
    };

    // The ids still to fetch: every provider's own and a speech node's unit
    // row (`runModelIds`); one the server reported priced nowhere is not asked again.
    const first = estimateWholeRun(storeNodes, storeEdges, getCachedCredits, isModelUnpriced);

    if (first.uncachedModelIds.length > 0) {
      // Wait for real costs before showing estimate
      setEstimateLoading(true);
      let cancelled = false;
      prefetchModelCredits(first.uncachedModelIds).then(() => {
        if (!cancelled) {
          publish(estimateWholeRun(storeNodes, storeEdges, getCachedCredits));
          setEstimateLoading(false);
        }
      });
      return () => { cancelled = true; };
    }

    // All costs cached — publish immediately
    setEstimateLoading(false);
    publish(first);
  }, [storeNodes, storeEdges, wholeRunNodes, ugcAnswers, surfaceAvailability]);

  // Only poll /v1/stats while there is local activity worth watching: a
  // workflow/single-node run in progress, store nodes still running/pending,
  // or the last server snapshot still reporting active jobs (so we keep
  // polling until the backend confirms the count has drained to zero).
  // Otherwise the interval returns `false` and stops — no idle background
  // polling. The displayed value stays correct because the query still
  // refetches on the activity transitions that flip this gate.
  const hasLocalActivity =
    isRunning ||
    storeNodes.some((n) => {
      const s = (n.data as Record<string, unknown>).executionStatus;
      return s === "running" || s === "pending";
    });
  const { data: statsData } = useStats("user", user?.id, {
    refetchInterval: (query) => {
      const data = query.state.data;
      const serverActive = (data?.pending ?? 0) + (data?.processing ?? 0);
      return hasLocalActivity || serverActive > 0 ? 30_000 : false;
    },
  });
  const activeJobCount =
    (statsData?.pending ?? 0) + (statsData?.processing ?? 0);

  // ---------------------------------------------------------------------------
  // Workflow loading and lifecycle
  // ---------------------------------------------------------------------------

  // The concurrency line sizes a List fan-out reads, cached before any run
  // (not read-only: no run can start there, as the executions query below).
  useLaneSizesPrefetch(followWorkflowId, !isReadOnly);

  // Set the active workflow ID so single-node runs tag their jobs with it
  useEffect(() => {
    setCurrentWorkflowId(workflowId ?? null);
    return () => setCurrentWorkflowId(null);
  }, [workflowId]);

  useEffect(() => {
    if (workflowId) {
      detachActiveWorkflowStream();
      for (const interval of pollIntervalsRef.current) {
        clearInterval(interval);
      }
      pollIntervalsRef.current.clear();
      setIsRunning(false);
      // The left workflow's run must not stay on the bar (Discard there would discard IT).
      setActiveExecutionId(null);
      // No node keeps an in-flight ▶ of the left workflow: its click ends where it waits
      // (run-handlers.ts), and the ▶ of a node with the same id here starts its own. Counted, so a
      // click taken before is never live again, back on the same workflow included.
      releaseSingleRunGuards();
      workflowSwitchesRef.current += 1;

      ownerWorkflowIdRef.current = workflowId;
      load(workflowId).then((result) => {
        // Check if any loaded nodes are still in running/pending state
        // and show the "Executing workflow" button immediately.
        const { nodes: loadedNodes } = useWorkflowStore.getState();
        const hasRunningNodes = loadedNodes.some((n) => {
          const s = (n.data as Record<string, unknown>).executionStatus;
          return s === "running" || s === "pending";
        });
        if (hasRunningNodes) {
          setIsRunning(true);
        }

        if (result.stillRunningJobs && result.stillRunningJobs.length > 0) {
          restorePollingForRunningJobs(
            result.stillRunningJobs,
            ctx,
            setIsRunning,
          );
        }
        // Restore polling for active backend orchestrator execution
        if (result.activeBackendExecution) {
          streamBackendExecution(
            result.activeBackendExecution.executionId,
            ctx,
            setIsRunning,
            undefined,
            { isRestore: true },
          );
        }

        // If nodes appeared running but no polling was restored (e.g. no
        // jobId was persisted, or backend execution already finished),
        // reset those stale running nodes to idle so they don't stay stuck.
        if (
          hasRunningNodes &&
          !hasActiveWorkflowStream() &&
          (!result.stillRunningJobs || result.stillRunningJobs.length === 0) &&
          !result.activeBackendExecution
        ) {
          const { nodes: currentNodes, updateNodeData: update } =
            useWorkflowStore.getState();
          for (const n of currentNodes) {
            const s = (n.data as Record<string, unknown>).executionStatus;
            if (s === "running" || s === "pending") {
              update(n.id, { executionStatus: "idle" });
            }
          }
          setIsRunning(false);
        }
      });
    }
  }, [workflowId, load]);

  const cachedAccessTokenRef = useRef<string | null>(null);
  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      cachedAccessTokenRef.current = data.session?.access_token ?? null;
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      cachedAccessTokenRef.current = session?.access_token ?? null;
    });
    return () => subscription.unsubscribe();
  }, []);

  // Flush save on page unload
  const executionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    function handleBeforeUnload() {
      // Writes the review inspector's pending edit first, then reads the store.
      const request = unloadSaveRequest({
        projectId,
        supabaseUrl: runtimeSupabaseUrl() || undefined,
        supabaseKey: runtimeSupabaseAnonKey() || undefined,
        token: cachedAccessTokenRef.current,
      });
      if (request) fetch(request.url, request.init).catch(() => {});
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      ownerWorkflowIdRef.current = null;
      if (executionSaveTimerRef.current) {
        clearTimeout(executionSaveTimerRef.current);
        executionSaveTimerRef.current = null;
      }
      detachActiveWorkflowStream();
      // No node keeps an in-flight ▶ past its editor (run-handlers.ts).
      releaseSingleRunGuards();
      for (const interval of pollIntervalsRef.current) {
        clearInterval(interval);
      }
      pollIntervalsRef.current.clear();
    };
  }, [projectId]);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  useEffect(() => {
    useWorkflowStore.getState().setProjectId(projectId ?? null);
  }, [projectId]);

  // ---------------------------------------------------------------------------
  // Save / auto-save
  // ---------------------------------------------------------------------------

  // Resolves to the save's result so a caller that reports on it (the
  // top-bar schedule switch) can tell "saved" from "refused" instead of
  // guessing.
  const handleSave = useCallback(async () => {
    if (projectId) {
      return await save(projectId);
    }
    return undefined;
  }, [projectId, save]);

  useEffect(() => {
    if (!projectId || loading) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;

    // Multi-tab safety: when a realtime broadcast tells us another
    // device wrote a newer version while local state was dirty, the
    // optimistic-lock cursor (`loadedUpdatedAt`) is now stale. Letting
    // the autosave keep firing here would just hit the .eq("updated_at")
    // mismatch every 3 seconds and spam toasts — pause the loop until
    // the user reloads (clears `remoteUpdatedAt`) or saves over (which
    // advances `loadedUpdatedAt` past the divergence).
    function remoteIsAhead() {
      const s = useWorkflowStore.getState();
      return s.remoteUpdatedAt != null && s.remoteUpdatedAt !== s.loadedUpdatedAt;
    }

    function doSave() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (maxTimer) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }
      const current = useWorkflowStore.getState();
      if (
        current.isDirty &&
        current.saveStatus !== "saving" &&
        current.nodes.length > 0 &&
        !remoteIsAhead()
      ) {
        save(projectId);
      }
    }

    const unsub = useWorkflowStore.subscribe((state) => {
      const remoteAhead =
        state.remoteUpdatedAt != null &&
        state.remoteUpdatedAt !== state.loadedUpdatedAt;
      if (state.isDirty && state.saveStatus !== "saving" && !remoteAhead) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(doSave, 3000);

        if (!maxTimer) {
          maxTimer = setTimeout(doSave, 10_000);
        }
      } else if (!state.isDirty || remoteAhead) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (maxTimer) {
          clearTimeout(maxTimer);
          maxTimer = null;
        }
      }
    });

    return () => {
      unsub();
      if (timer) clearTimeout(timer);
      if (maxTimer) clearTimeout(maxTimer);
    };
  }, [projectId, loading, save]);

  // ---------------------------------------------------------------------------
  // Execution context + interval tracking
  // ---------------------------------------------------------------------------

  function isWorkflowStale(): boolean {
    const currentId = useWorkflowStore.getState().workflowId;
    return currentId !== ownerWorkflowIdRef.current;
  }

  function trackInterval(
    interval: ReturnType<typeof setInterval>,
  ): ReturnType<typeof setInterval> {
    const wasEmpty = pollIntervalsRef.current.size === 0;
    pollIntervalsRef.current.add(interval);

    if (wasEmpty && projectId && !executionSaveTimerRef.current) {
      executionSaveTimerRef.current = setTimeout(() => {
        executionSaveTimerRef.current = null;
        save(projectId);
      }, 500);
    }

    return interval;
  }

  function untrackInterval(interval: ReturnType<typeof setInterval>): void {
    clearInterval(interval);
    pollIntervalsRef.current.delete(interval);
    if (pollIntervalsRef.current.size === 0) {
      setIsRunning(false);
      if (projectId) {
        save(projectId);
      }
    }
  }

  function isStorageError(err: unknown): boolean {
    return err instanceof StorageExceededError;
  }

  // A confirmation asked for this workflow is answered "no" once the editor leaves it.
  const { confirmRun, askConfirm, isConfirming, dialog: runConfirmDialog } = useRunConfirm(workflowId);

  const ctx: ExecutionContext = {
    userId: user?.id,
    projectId,
    trackInterval,
    untrackInterval,
    save: async (pid: string) => { await save(pid); },
    setIsRunning,
    isWorkflowStale,
    workflowSwitches: () => workflowSwitchesRef.current,
    isStorageError,
    setShowStorageExceeded,
    setStorageExceededData,
    setShowInsufficientCredits,
    setInsufficientCreditsData,
    // This editor mounts the not-enough-credits dialog: a node's run refused for a credits shortfall opens it.
    openCreditsDialog: (shortfall) => openInsufficientCreditsDialog({ setInsufficientCreditsData, setShowInsufficientCredits }, shortfall),
    setShowSubscriptionRequired,
    confirmRun,
    askConfirm,
    // Read at click time through the ref: a stream keeps the ctx of the run it follows.
    continueFailedRun: isReadOnly ? undefined : (id: string) => continueFailedRef.current(id),
  };

  // ---------------------------------------------------------------------------
  // Execution lifecycle
  // ---------------------------------------------------------------------------

  const onExecutionStarted = useCallback((id: string) => {
    followHandledRef.current(id);
    setActiveExecutionId(id);
    queryClient.invalidateQueries({ queryKey: ["workflow-executions"] });
  }, []);

  const onExecutionEnded = useCallback((endedId?: string) => {
    setIsRunning(false);
    // A stream handed off to a newer run names its own run: the newer run keeps the bar.
    setActiveExecutionId((current) => (endedId !== undefined && current !== null && current !== endedId ? current : null));
    queryClient.invalidateQueries({ queryKey: ["workflow-executions"] });
  }, []);

  // "Continue from failed": the failure toast's action and the button beside Run.
  continueFailedRef.current = (id: string) => {
    void handleContinueFailedRun(id, {
      ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded,
      renderFinal: (renderId, continueFrom) =>
        handleRenderFinal(renderId, "final", ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded, { continueFrom }),
    });
  };
  // The newest run of the workflow, when it failed (the Executions tab's cache entry, polled by the run follow).
  const { data: firstRunsPage } = useQuery({
    ...executionsPageQuery(followWorkflowId ?? ""),
    enabled: Boolean(followWorkflowId) && !isReadOnly,
  });
  const failedRunId = continuableFailedRun(firstRunsPage?.data);

  // A run the editor did not start: followed live on the nodes like a Run
  // (status bar, spinners, results) when a person started it (Telegram, MCP,
  // the API), or painted at once when it ended unseen (those, and schedules
  // and webhooks). Never while a Run is being confirmed, never while the
  // workflow is still loading, and never on a flow this person may only view.
  const { markHandled: markFollowHandled } = useTriggeredRunFollow(followWorkflowId, !isReadOnly && !isWorkflowLoading, isRunning || isConfirming, {
    follow: (run) => {
      setActiveExecutionId(run.id);
      followTriggeredRun(run, ctx, setIsRunning, onExecutionEnded);
    },
    paintEnded: paintEndedTriggeredRun,
  });
  useEffect(() => {
    followHandledRef.current = markFollowHandled;
  }, [markFollowHandled]);

  // Pure UI cleanup for a whole-workflow discard. CRITICAL: this NEVER calls a
  // workflow-level API cancel — the discard API call (discardWorkflowExecution,
  // mode:"discard") already happened in the status bar (or in handleRunInstead).
  // Calling cancelWorkflowExecution here would double-cancel and KILL the
  // in-flight jobs — the exact opposite of discard. This only detaches the
  // canvas: reverts in-flight/queued nodes to idle (clearing currentJobId so the
  // per-node poll guard bails) and clears local polling/run state.
  function handleExecutionDiscarded(): void {
    // FIRST: fully stop the OLD whole-workflow stream — abort its SSE connection
    // and set its `finished` flag — BEFORE we do any canvas cleanup or start a
    // subsequent run. Without this, the old stream stays live; when the OLD
    // execution reaches `discarded` server-side seconds later, its still-open SSE
    // would fire onDiscarded and revert the NEW run's running/pending nodes to
    // idle, wiping the freshly-started "Run instead" run. Tearing the stream down
    // here also means its onDiscarded never fires for a bar-initiated discard, so
    // only one "Run discarded…" toast shows (the bar's).
    teardownActiveWorkflowStream();
    for (const interval of pollIntervalsRef.current) clearInterval(interval);
    pollIntervalsRef.current.clear();
    setIsRunning(false);
    setActiveExecutionId(null);
    const { nodes, updateNodeData } = useWorkflowStore.getState();
    for (const node of nodes) {
      const d = node.data as Record<string, unknown>;
      if (d.executionStatus === "running" || d.executionStatus === "pending") {
        updateNodeData(node.id, { executionStatus: "idle", currentJobId: undefined, currentJobProgress: undefined });
      }
    }
    setTimeout(() => queryClient.invalidateQueries({ queryKey: ["workflow-executions"] }), 500);
  }

  // The Copilot flushes the canvas before every message. An emptied canvas is
  // saved too: the Copilot builds on the saved graph, so the nodes someone
  // removed would otherwise come back to life under it (SaveOptions.allowEmpty).
  function saveForCopilot(pid: string) {
    return save(pid, { allowEmpty: true });
  }

  // The Copilot needs to know whether a run actually STARTED — it decides
  // between showing progress and handing the decision back. `handleRun` already
  // announces a start through `onExecutionStarted`; observing that callback is
  // a pass-through, where reading `isRunning` afterwards would be a guess (React
  // has not flushed a bail's `setIsRunning(false)` by the time this resolves).
  async function runForCopilot(opts?: { skipConfirm?: boolean }): Promise<{ executionId: string | null }> {
    let started: string | null = null;
    await handleRun(
      ctx,
      projectId,
      useWorkflowStore.getState().workflowId,
      save,
      setIsRunning,
      (id) => {
        started = id;
        onExecutionStarted(id);
      },
      onExecutionEnded,
      opts,
    );
    return { executionId: started };
  }

  /**
   * Run ONE node for the Copilot's card.
   *
   * `handleRunSingleNode` creates no workflow execution — it runs a job, and
   * the canvas owns its progress and its Stop — so this answers only whether
   * it started, and the panel does not pretend to follow it.
   *
   * `started` is false when the node is gone or is not individually runnable
   * (`reason: "unrunnable"`): the panel says so instead of leaving the user
   * waiting for a run that was never going to happen. It is false too when the
   * run never got under way (`reason: "declined"`): the person declined the
   * confirmation a price that could not be checked brings up, a check refused
   * it, or the click was one already being priced — the panel then offers its
   * card again rather than say a run started.
   */
  async function runNodeForCopilot(nodeId: string, opts?: { skipConfirm?: boolean }): Promise<{ started: boolean; reason?: "unrunnable" | "declined" }> {
    const node = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
    // A server-only node (one that sends as the person) is never run on the
    // Copilot's say-so; the person runs it from the canvas.
    if (!node || !isExecutableNode(node) || SERVER_RUN_ONLY_TYPES.has(node.type ?? "")) return { started: false, reason: "unrunnable" };
    // A node a Preview render gates runs only after Render final: the run
    // would be refused, so the panel must not wait for it.
    const { nodes: graphNodes, edges: graphEdges } = useWorkflowStore.getState();
    if (previewSingleRunRefusal(nodeId, graphNodes, graphEdges)) return { started: false, reason: "unrunnable" };
    const started = await handleRunSingleNode(nodeId, ctx, projectId, save, setIsRunning, pollIntervalsRef, opts);
    return started ? { started: true } : { started: false, reason: "declined" };
  }

  /**
   * What running ONE node would cost — the single run's own confirm estimate
   * (the editor's figure over that one node, each of several providers at its
   * own price, and the server's figure for a UGC part it executes), so the
   * Copilot's single-node card cannot quote a number computed for a different
   * set of nodes or providers. Read from the cache, never asked: `unchecked`
   * says why a UGC part's figure is not the server's checked one.
   */
  function estimateNodeForCopilot(nodeId: string): CopilotNodeEstimate | null {
    const { nodes: storeNodes, edges: storeEdges } = useWorkflowStore.getState();
    const node = storeNodes.find((n) => n.id === nodeId);
    if (!node || !isExecutableNode(node)) return null;
    // Gated by a Preview render: a single run of it is refused, so it has no price.
    if (previewSingleRunRefusal(nodeId, storeNodes, storeEdges)) return null;
    // One node's own cost: nothing upstream re-runs, so its inputs are what they are.
    const { figure, unchecked } = ugcRunFigureNow([node], storeNodes, storeEdges, getCachedCredits);
    return { credits: figure.credits, unchecked };
  }

  // Stop, from the Copilot's run card. `handleExecutionDiscarded` is only the
  // LOCAL teardown — without the discard call the orchestrator keeps running
  // every remaining node and bills them, while the panel shows idle.
  function handleCopilotStopRun(): void {
    const id = activeExecutionId;
    if (id) discardWorkflowExecution(id).catch(() => {});
    handleExecutionDiscarded();
  }

  // "Run instead" for the whole-workflow bar: discard the active run (in-flight
  // jobs finish → Library, off canvas), detach the canvas, then start a fresh
  // run. Order matters — discard old → UI cleanup → handleRun new.
  function handleRunInstead(): void {
    const id = activeExecutionId;
    if (id) discardWorkflowExecution(id).catch(() => {});
    handleExecutionDiscarded();
    handleRun(ctx, projectId, useWorkflowStore.getState().workflowId, save, setIsRunning, onExecutionStarted, onExecutionEnded);
  }

  // Discard for the fallback single-node control (no whole-workflow execution).
  // Uses the phase-aware per-job cancelJob: a job that hasn't been dispatched to
  // the provider yet is cancelled+refunded; one already in flight finishes and
  // lands in My Library (off the canvas). Clears currentJobId FIRST so the
  // per-node poll guard abandons it before any re-run writes a new key.
  function handleSingleNodeDiscard(): void {
    const { nodes, updateNodeData } = useWorkflowStore.getState();
    const jobIds: string[] = [];
    for (const node of nodes) {
      const d = node.data as Record<string, unknown>;
      if (d.executionStatus === "running" || d.executionStatus === "pending") {
        if (d.currentJobId) jobIds.push(d.currentJobId as string);
        updateNodeData(node.id, { executionStatus: "idle", currentJobId: undefined, currentJobProgress: undefined });
      }
    }
    for (const jobId of jobIds) cancelJob(jobId).catch(() => {});
    detachActiveWorkflowStream();
    for (const interval of pollIntervalsRef.current) clearInterval(interval);
    pollIntervalsRef.current.clear();
    setIsRunning(false);
    setTimeout(() => queryClient.invalidateQueries({ queryKey: ["workflow-executions"] }), 500);
  }

  // Gate a single-node discard action behind the shared confirm dialog unless
  // the user opted out (same preference key as run-node-button.tsx).
  function withSingleDiscardConfirm(action: () => void): void {
    if (shouldConfirmDiscard()) {
      setSingleDiscardDontAsk(false);
      // Wrap in an arrow so React's functional setState doesn't *call* it.
      setSingleDiscardConfirm(() => action);
    } else {
      action();
    }
  }

  // ---------------------------------------------------------------------------
  // Register store callbacks
  // ---------------------------------------------------------------------------

  /**
   * "Run this node": a server-only node runs from here on the server; every other node runs on
   * its own, with that run's options (`SingleNodeRunOptions`: UGC Creator's re-draw, a use-case
   * node's Continue).
   */
  function runOneNode(nodeId: string, opts?: SingleNodeRunOptions): Promise<unknown> {
    const type = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.type ?? "";
    if (SERVER_RUN_ONLY_TYPES.has(type)) return handleRunFromHere(nodeId, ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded);
    if (opts?.redrawCreator === true) return handleRunSingleNode(nodeId, ctx, projectId, save, setIsRunning, pollIntervalsRef, { ugcRedraw: true });
    if (opts?.usecaseContinue) return handleRunSingleNode(nodeId, ctx, projectId, save, setIsRunning, pollIntervalsRef, { usecaseContinue: opts.usecaseContinue });
    return handleRunSingleNode(nodeId, ctx, projectId, save, setIsRunning, pollIntervalsRef);
  }

  useEffect(() => {
    useWorkflowStore.getState().setRunSingleNode(
      isReadOnly ? null : (nodeId: string, opts?: SingleNodeRunOptions) => runOneNode(nodeId, opts)
        .finally(() => {
          // Invalidate execution history so the single-node run appears immediately
          if (workflowId) {
            queryClient.invalidateQueries({ queryKey: ["workflow-executions", workflowId] });
          }
        }),
    );
    return () => useWorkflowStore.getState().setRunSingleNode(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setRunFromHere(
      isReadOnly ? null : (nodeId: string) => handleRunFromHere(nodeId, ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded),
    );
    return () => useWorkflowStore.getState().setRunFromHere(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setRunUpToHere(
      isReadOnly ? null : (nodeId: string) => handleRunUpToHere(nodeId, ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded),
    );
    return () => useWorkflowStore.getState().setRunUpToHere(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setRenderFinal(
      isReadOnly ? null : (renderId: string, kind: "final" | "proxy") => handleRenderFinal(renderId, kind, ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded),
    );
    return () => useWorkflowStore.getState().setRenderFinal(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setRunSelected(
      isReadOnly ? null : () => handleRunSelected(ctx, projectId, save, setIsRunning, onExecutionStarted, onExecutionEnded),
    );
    return () => useWorkflowStore.getState().setRunSelected(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setGenerateSceneImage(
      isReadOnly ? null : (scriptNodeId: string, sceneIndex: number) => generateSceneImage(scriptNodeId, sceneIndex, ctx),
    );
    return () => useWorkflowStore.getState().setGenerateSceneImage(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setExpandStoryboard(isReadOnly ? null : expandStoryboard);
    return () => useWorkflowStore.getState().setExpandStoryboard(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setCreateSceneNodeFromScript(isReadOnly ? null : createSceneNode);
    return () => useWorkflowStore.getState().setCreateSceneNodeFromScript(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setGenerateCharacterAssetFn(
      isReadOnly ? null : (nodeId: string, assetType: "expressions" | "poses" | "lighting" | "angles") => handleGenerateCharacterAsset(nodeId, assetType, ctx),
    );
    return () => useWorkflowStore.getState().setGenerateCharacterAssetFn(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setGenerateObjectAssetFn(
      isReadOnly ? null : (nodeId: string, assetType: "angles" | "materials" | "variations") => handleGenerateObjectAsset(nodeId, assetType, ctx),
    );
    return () => useWorkflowStore.getState().setGenerateObjectAssetFn(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setGenerateLocationAssetFn(
      isReadOnly ? null : (nodeId: string, assetType: "timeOfDay" | "weather" | "angles") => handleGenerateLocationAsset(nodeId, assetType, ctx),
    );
    return () => useWorkflowStore.getState().setGenerateLocationAssetFn(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setCreateNodesFromWriter(isReadOnly ? null : createNodesFromWriter);
    return () => useWorkflowStore.getState().setCreateNodesFromWriter(null);
  });

  useEffect(() => {
    useWorkflowStore.getState().setRunAllWriterImageNodes(
      isReadOnly ? null : (writerNodeId: string) => runAllWriterImageNodes(writerNodeId, ctx, pollIntervalsRef),
    );
    return () => useWorkflowStore.getState().setRunAllWriterImageNodes(null);
  });

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts and navigation guards
  // ---------------------------------------------------------------------------

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (matchShortcut(e, SHORTCUTS.save)) {
        e.preventDefault();
        handleSave();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleSave]);

  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      // Plain `isDirty` with the pending review written (unload-save.ts).
      if (!unloadNeedsPrompt()) return;
      e.preventDefault();
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  const navigateWithGuard = useCallback(
    (href: string) => {
      // The dialog offers to Save before leaving; when saves are refused that
      // is an offer it cannot honour, so it does not make it.
      if (!hasSavableChanges(useWorkflowStore.getState())) {
        navigate(href);
        return;
      }
      pendingNavRef.current = href;
      setShowUnsavedDialog(true);
    },
    [navigate],
  );

  // Clone a read-only (Studio) workflow into an editable copy in the chosen
  // project. The `studio` marker is intentionally omitted from settings so the
  // copy is editable. Temporary clone/sub-workflow nodes are filtered out and
  // nodes are persisted parent-first (same invariant as the regular save path).
  const handleRemix = useCallback(async (targetProjectId: string) => {
    const st = useWorkflowStore.getState();
    const cleaned = filterCloneNodes(st.nodes, st.edges, { filterSubWorkflow: true });
    const nodes = orderNodesParentFirst(cleaned.nodes);
    const settings = {
      characterDefinitions: st.characterDefinitions,
      flowPromptTemplates: st.flowPromptTemplates,
      presentationSettings: st.presentationSettings,
      viewport: st.savedViewport,
      // NOTE: `studio` marker intentionally omitted → the copy is editable.
    };
    const wf = await createWorkflowWithContent(targetProjectId, {
      name: `${st.workflowName} (Remix)`.slice(0, 200),
      nodes: JSON.parse(JSON.stringify(nodes)),
      edges: JSON.parse(JSON.stringify(cleaned.edges)),
      settings: JSON.parse(JSON.stringify(settings)),
    });
    if (wf) navigate(`/projects/${targetProjectId}/workflows/${wf.id}`);
  }, [createWorkflowWithContent, navigate]);

  function handleDialogSave(): void {
    setShowUnsavedDialog(false);
    handleSave().then(() => {
      if (pendingNavRef.current) {
        navigate(pendingNavRef.current);
        pendingNavRef.current = null;
      }
    });
  }

  function handleDialogDiscard(): void {
    setShowUnsavedDialog(false);
    useWorkflowStore.getState().markClean();
    if (pendingNavRef.current) {
      navigate(pendingNavRef.current);
      pendingNavRef.current = null;
    }
  }

  function handleDialogCancel(): void {
    setShowUnsavedDialog(false);
    pendingNavRef.current = null;
  }

  // ---------------------------------------------------------------------------
  // Sub-workflow breadcrumb wiring
  // ---------------------------------------------------------------------------

  const subWfStack = useSubWorkflowStack((s) => s.stack);
  const subWfRootFrame = useSubWorkflowStack((s) => s.rootFrame);

  const handleBreadcrumbJumpTo = useCallback(
    (targetWorkflowId: string) => {
      jumpToBreadcrumb({
        workflowId: targetWorkflowId,
        projectId: projectId ?? "",
        navigate: navigateWithGuard,
      });
    },
    [projectId, navigateWithGuard],
  );

  const handleBreadcrumbJumpToRoot = useCallback(() => {
    if (!subWfRootFrame) return;
    jumpToBreadcrumbRoot({
      rootFrame: subWfRootFrame,
      projectId: projectId ?? "",
      navigate: navigateWithGuard,
    });
  }, [subWfRootFrame, projectId, navigateWithGuard]);

  // When the user lands on the root workflow (URL matches rootFrame), clear
  // the stack so the breadcrumb disappears. This handles browser back/forward
  // and direct navigation without leaving a stale breadcrumb.
  const clearSubWfStack = useSubWorkflowStack((s) => s.clear);
  useEffect(() => {
    if (subWfRootFrame && workflowId === subWfRootFrame.workflowId) {
      clearSubWfStack();
    }
  }, [workflowId, subWfRootFrame, clearSubWfStack]);

  // ---------------------------------------------------------------------------
  // JSX
  // ---------------------------------------------------------------------------

  return (
    <NavigateWithGuardContext.Provider value={navigateWithGuard}>
    <div className="flex flex-col h-[calc(100vh_-_var(--ns-header-h,0px))]">
      <EditorToolbar
        projectId={projectId}
        workflowId={workflowId}
        onSave={handleSave}
        saving={saving}
        onNavigate={navigateWithGuard}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <McpConversationBanner workflowId={workflowId ?? ""} />

      {subWfStack.length > 0 && subWfRootFrame && (
        <SubWorkflowBreadcrumb
          onJumpTo={handleBreadcrumbJumpTo}
          onJumpToRoot={handleBreadcrumbJumpToRoot}
        />
      )}

      <div className="flex-1 relative">
        <div className="absolute -top-5 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
          <div className="flex items-center gap-0 bg-white dark:bg-[#1E1E1E] rounded-lg px-1 border border-gray-200 dark:border-[#2D2D2D] shadow-lg">
            <button
              type="button"
              onClick={() => setActiveTab("editor")}
              className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors border-b-2 ${
                activeTab === "editor"
                  ? "text-primary-ink border-[#ff0073]"
                  : "text-[#64748B] dark:text-gray-400 border-transparent hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <Layers className="w-4 h-4" />
              {t("editorTab.editor")}
            </button>
            {/* Hiding this tab also removes the only UI for minting a share
                link and for publishing a workflow as an app or template —
                ShareDialog and PublishDialog live inside the presentation
                view and are reachable from nowhere else. Links and apps
                already published keep working; only the mint path goes. */}
            {!surfaceFeatureHidden("presentation") && (
            <button
              type="button"
              onClick={() => setActiveTab("present")}
              className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors border-b-2 ${
                activeTab === "present"
                  ? "text-primary-ink border-[#ff0073]"
                  : "text-[#64748B] dark:text-gray-400 border-transparent hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <Monitor className="w-4 h-4" />
              {t("editorTab.present")}
            </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab("executions")}
              className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors border-b-2 ${
                activeTab === "executions"
                  ? "text-primary-ink border-[#ff0073]"
                  : "text-[#64748B] dark:text-gray-400 border-transparent hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <History className="w-4 h-4" />
              {t("nav.executions")}
              {activeJobCount > 0 && (
                <span className="ms-1 px-1.5 py-0.5 text-xs font-medium bg-cta text-white rounded-full">
                  {activeJobCount}
                </span>
              )}
            </button>
            {/* Gated on the deployment billing surface: the tab (and its query)
                mount iff a metering authority is registered, so without billing
                it never shows "No Executions Yet" forever after dozens of runs. */}
            {billingSurface.mountCostTab && (
            <button
              type="button"
              onClick={() => setActiveTab("cost")}
              className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors border-b-2 ${
                activeTab === "cost"
                  ? "text-primary-ink border-[#ff0073]"
                  : "text-[#64748B] dark:text-gray-400 border-transparent hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <DollarSign className="w-4 h-4" />
              {t("editorTab.cost")}
            </button>
            )}
            <CopilotToolbarButton />
          </div>
        </div>

        {activeTab === "editor" && (
          /* Flex row: the Copilot rail is a real sibling of the canvas, not an
             overlay, so the canvas keeps its full usable width when the rail is
             open. Everything absolutely positioned (run strip, config panel,
             empty state) lives inside the canvas wrapper below and therefore
             anchors to the canvas, not to canvas+rail. */
          <div className="absolute inset-0 overflow-hidden flex">
            <CopilotPanelSlot
              projectId={projectId}
              save={isReadOnly ? null : saveForCopilot}
              run={isReadOnly ? null : runForCopilot}
              runNode={isReadOnly ? null : runNodeForCopilot}
              estimateNode={estimateNodeForCopilot}
              onStopRun={handleCopilotStopRun}
              creditEstimate={workflowCreditEstimate}
              creditHold={workflowCreditHold}
              estimateUnchecked={ugcPriceState ?? null}
              estimateStale={estimateLoading}
              estimateVersion={workflowCreditEstimateVersion}
              isRunning={isRunning}
              activeExecutionId={activeExecutionId}
            />
            <div className="relative flex-1 min-w-0">
            <ReactFlowProvider>
              <EditorErrorBoundary label={t("editor.boundaryCanvas")}>
                <WorkflowCanvas
                  sidebarVisible={sidebarVisible}
                  onToggleSidebar={() => setSidebarVisible((v) => !v)}
                />
              </EditorErrorBoundary>
              <NodeToolbar visible={sidebarVisible} />
              <EditorErrorBoundary label={t("editor.boundaryConfigPanel")}>
                <ConfigPanel />
              </EditorErrorBoundary>
              {selectedPipelineId && (
                <EditorErrorBoundary label={t("editor.boundaryPipelinePanel")}>
                  <PipelinePanel
                    pipelineId={selectedPipelineId}
                    onClose={() => useWorkflowStore.setState({ selectedNodeId: null })}
                  />
                </EditorErrorBoundary>
              )}
            </ReactFlowProvider>
            <div className={`absolute bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 max-w-[calc(100%-2rem)]${isMobile && selectedNodeId ? " hidden" : ""}${configPanelFullscreen ? " hidden" : ""}`}>
              {isRunning && activeExecutionId ? (
                <ExecutionStatusBar
                  executionId={activeExecutionId}
                  onStopped={handleExecutionDiscarded}
                  onRunInstead={handleRunInstead}
                />
              ) : isRunning ? (
                <>
                  <Button
                    size="lg"
                    disabled
                    className="rounded-full px-6 text-white"
                    style={{ backgroundColor: "#ff0073" }}
                  >
                    <Loader2 className="w-4 h-4 me-2 animate-spin" />
                    {t("run.executingWorkflowBtn")}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        className="rounded-lg bg-background h-9 px-2 gap-1"
                        title={t("run.stopCurrentExecution")}
                        aria-label={t("run.stopCurrentExecution")}
                      >
                        <Square className="w-3.5 h-3.5" />
                        <ChevronDown className="w-3 h-3" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-64">
                      <DropdownMenuItem
                        onClick={() => withSingleDiscardConfirm(handleSingleNodeDiscard)}
                      >
                        <Trash2 className="w-4 h-4 me-2" />
                        {t("run.discardMenu")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => withSingleDiscardConfirm(() => {
                          handleSingleNodeDiscard();
                          handleRun(ctx, projectId, useWorkflowStore.getState().workflowId, save, setIsRunning, onExecutionStarted, onExecutionEnded, { skipConfirm: true });
                        })}
                      >
                        <RotateCcw className="w-4 h-4 me-2" />
                        {t("node.runInstead")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : isReadOnly ? (
                <>
                  <Button
                    size="lg"
                    variant="outline"
                    className="rounded-full px-5"
                    onClick={() => window.open(studioWorkflowUrl(useWorkflowStore.getState().workflowId ?? ""), "_blank", "noopener")}
                  >
                    <ExternalLink className="w-4 h-4 me-2" />
                    {t("run.openInStudio")}
                  </Button>
                  <Button
                    size="lg"
                    onClick={() => setRemixOpen(true)}
                    className={`rounded-full px-6 ${RUN_BUTTON_GLASS_CLASS}`}
                  >
                    <Copy className="w-4 h-4 me-2" />
                    {t("run.cloneRemix")}
                  </Button>
                </>
              ) : (
                <>
                {saveRefused && (
                  <Button
                    size="lg"
                    variant="outline"
                    className="rounded-full px-5 bg-background"
                    title={t("editor.notWritableReason")}
                    onClick={() => setRemixOpen(true)}
                  >
                    <Copy className="w-4 h-4 me-2" />
                    {t("run.cloneRemix")}
                  </Button>
                )}
                {failedRunId && (
                  <Button
                    size="lg"
                    variant="outline"
                    className="rounded-full px-5 bg-background"
                    title={t("continueFailed.actionTitle")}
                    disabled={isConfirming}
                    onClick={() => continueFailedRef.current(failedRunId)}
                  >
                    <StepForward className="w-4 h-4 me-2" />
                    {t("continueFailed.action")}
                  </Button>
                )}
                <Button
                  size="lg"
                  disabled={(hasCredits() && estimateLoading) || isConfirming}
                  onClick={() => handleRun(ctx, projectId, useWorkflowStore.getState().workflowId, save, setIsRunning, onExecutionStarted, onExecutionEnded)}
                  className={`rounded-full px-6 ${RUN_BUTTON_GLASS_CLASS}`}
                >
                  {hasCredits() && estimateLoading ? (
                    <Loader2 className="w-4 h-4 me-2 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 me-2" />
                  )}
                  {t("run.executeWorkflow")}
                  {hasCredits() && !estimateLoading && workflowCreditUnpriced && (
                    // The figure would leave out a node the server refuses to price: no figure, the server's sentence on hover.
                    <span className="ms-2 opacity-80" title={workflowCreditUnpriced.message}>
                      {t("node.creditsSuffixUnpriced")}
                    </span>
                  )}
                  {hasCredits() && !estimateLoading && !workflowCreditUnpriced && workflowCreditEstimate > 0 && (
                    <span className="ms-2 opacity-80" title={ugcPriceState ? t(ugcPriceNoteKey(ugcPriceState)) : undefined}>
                      {/* `≈` before every estimate, the one convention of every run price
                          (Run from here, Run up to here): a UGC figure the server has not
                          checked (the hover says why), or a run holding a metered LLM node. */}
                      {formatCreditsSuffix(t, workflowCreditEstimate, ugcPriceState !== undefined || workflowCreditEstimateIsApprox)}
                    </span>
                  )}
                </Button>
                </>
              )}
            </div>
            </div>
          </div>
        )}

        {activeTab === "present" && (
          <div className="absolute inset-0">
            <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
              <PresentationViewLazy
                mode="tab"
                isOwner={true}
                onRun={isReadOnly ? undefined : () => handleRun(ctx, projectId, useWorkflowStore.getState().workflowId, save, setIsRunning, onExecutionStarted, onExecutionEnded)}
                isRunning={isRunning}
              />
            </Suspense>
          </div>
        )}

        {activeTab === "executions" && (
          <div className="absolute inset-0">
            <ExecutionsTab
              className="h-full"
              workflowId={useWorkflowStore.getState().workflowId}
              initialExpandedId={linkedExecutionId}
              onLinkedRunShown={() => setLinkedExecutionId(null)}
            />
          </div>
        )}

        {activeTab === "cost" && (
          <div className="absolute inset-0">
            <CostTab className="h-full" />
          </div>
        )}
      </div>

      <UnsavedChangesDialog
        open={showUnsavedDialog}
        onSave={handleDialogSave}
        onDiscard={handleDialogDiscard}
        onCancel={handleDialogCancel}
      />

      <RemixProjectDialog open={remixOpen} onOpenChange={setRemixOpen} onConfirm={handleRemix} />

      {runConfirmDialog}
      <InsufficientCreditsModal
        open={showInsufficientCredits}
        onClose={() => setShowInsufficientCredits(false)}
        required={insufficientCreditsData?.required ?? 0}
        available={insufficientCreditsData?.available ?? 0}
        tier={insufficientCreditsData?.tier ?? "free"}
        note={insufficientCreditsData?.note}
      />

      <StorageExceededModal
        open={showStorageExceeded}
        onClose={() => setShowStorageExceeded(false)}
        usedBytes={storageExceededData?.usedBytes ?? 0}
        quotaBytes={storageExceededData?.quotaBytes ?? 0}
        tier={storageExceededData?.tier ?? "free"}
      />

      <SubscriptionRequiredModal
        open={showSubscriptionRequired}
        onClose={() => setShowSubscriptionRequired(false)}
      />

      {/* Quick-edit Prompt modal — opens for store.promptEditNodeId. Mounted at
          root so it survives a node's hover-toolbar unmounting mid-edit. */}
      <PromptQuickEditModal />

      {/* Confirm dialog for the fallback single-node discard / run-instead. */}
      <AlertDialog
        open={singleDiscardConfirm !== null}
        onOpenChange={(open) => { if (!open) setSingleDiscardConfirm(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("node.discardRunTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("run.discardRunDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
            <Checkbox
              checked={singleDiscardDontAsk}
              onCheckedChange={(v) => setSingleDiscardDontAsk(v === true)}
            />
            {t("node.dontAskAgain")}
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setSingleDiscardConfirm(null)}>{t("run.keepRunning")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (singleDiscardDontAsk) suppressDiscardConfirm();
                const action = singleDiscardConfirm;
                setSingleDiscardConfirm(null);
                action?.();
              }}
            >
              {t("run.discardAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {isFreeCutOpen && (
        <Suspense fallback={null}>
          <FreeCutEditorModal
            videoUrl={freecutVideoUrl}
            freecutProjectUrl={freecutProjectUrl}
            additionalAssets={freecutAdditionalAssets}
            onExportComplete={handleFreeCutExport}
            onClose={handleFreeCutClose}
            onImportRequest={handleImportRequest}
            sendImportFilesRef={sendImportFilesRef}
          />
        </Suspense>
      )}

      {importPickerOpen && (
        <FreeCutImportPicker
          workflowAssets={allWorkflowAssets}
          accept={importPickerAccept}
          multiple={importPickerMultiple}
          onImport={handleImportFiles}
          onClose={() => setImportPickerOpen(false)}
        />
      )}

      {isImageEditOpen && (
        <Suspense fallback={null}>
          <FilerobotEditorModal
            imageUrl={imageEditUrl}
            designStateUrl={imageEditDesignStateUrl}
            onSaveComplete={handleImageEditSave}
            onClose={handleImageEditClose}
          />
        </Suspense>
      )}

      {characterStudioNodeId && (
        <Suspense fallback={null}>
          <CharacterStudioModal
            nodeId={characterStudioNodeId}
            onClose={() => setCharacterStudioNodeId(null)}
          />
        </Suspense>
      )}

      {locationStudioNodeId && (
        <Suspense fallback={null}>
          <LocationStudioModal
            nodeId={locationStudioNodeId}
            onClose={() => setLocationStudioNodeId(null)}
          />
        </Suspense>
      )}

      {objectStudioNodeId && (
        <Suspense fallback={null}>
          <ObjectStudioModal
            nodeId={objectStudioNodeId}
            onClose={() => setObjectStudioNodeId(null)}
          />
        </Suspense>
      )}

      {creatureStudioNodeId && (
        <Suspense fallback={null}>
          <CreatureStudioModal
            nodeId={creatureStudioNodeId}
            onClose={() => setCreatureStudioNodeId(null)}
          />
        </Suspense>
      )}
      <ConnectProviderWatcher />
    </div>
    </NavigateWithGuardContext.Provider>
  );
}
