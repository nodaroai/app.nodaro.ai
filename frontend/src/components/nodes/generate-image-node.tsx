"use client"

import { useT } from "@/lib/i18n"
import { memo, useState, Suspense } from "react"
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry"
import { Position, type NodeProps } from "@xyflow/react"
import { ImageIcon, Loader2, AlertCircle, ShieldAlert, X, Scissors, LayoutGrid, Expand, Download, Link, Type, Pencil, Aperture, Minus, Users, Sparkles, RotateCcw, SlidersHorizontal, Film } from "lucide-react"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "./handle-with-popover"
import { isValidGenerateImageConnection } from "@/lib/generate-image-handles"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import { useCatalogModelLabel } from "@/lib/catalog-model-text"

// Stable, module-level `accepts` predicates for each typed handle. Defining
// these outside the component avoids creating fresh arrow refs on every
// render — HandleWithPopover's `useMemo([..., accepts])` would otherwise
// bust every render, cascading to O(N×6) re-computes on every drag frame.
const isPickerType = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_PROMPT     = (t: string) => isValidGenerateImageConnection("prompt",     t, isPickerType)
const ACCEPTS_NEGATIVE   = (t: string) => isValidGenerateImageConnection("negative",   t, isPickerType)
const ACCEPTS_REFERENCES = (t: string) => isValidGenerateImageConnection("references", t, isPickerType)
const ACCEPTS_VIDEO_REF  = (t: string) => isValidGenerateImageConnection("videoReference", t, isPickerType)
const ACCEPTS_ASSETS     = (t: string) => isValidGenerateImageConnection("assets",     t, isPickerType)
const ACCEPTS_ELEMENTS   = (t: string) => isValidGenerateImageConnection("elements",   t, isPickerType)
const ACCEPTS_LOOK       = (t: string) => isValidGenerateImageConnection("look",       t, isPickerType)
const ACCEPTS_SETTINGS   = (t: string) => isValidGenerateImageConnection(SETTINGS_INPUT_HANDLE, t, isPickerType)
import { computeDeleteResultUpdates, copyToClipboard } from "@/lib/utils"
import { listFieldsAfterResultDelete } from "@/lib/list-result-delete"
import { NodeJobProgress } from "./node-job-progress"
import { BaseNode } from "./base-node"
import { imageNodeSizing } from "./video-node-defaults"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
const ExtractReferencesModal = lazy(() => import("@/components/editor/extract-references-modal").then(m => ({ default: m.ExtractReferencesModal })))
import { CachedImage } from "@/components/ui/cached-image"
import { ResultsThumbnailsPanel } from "./results-thumbnails-panel"
import { GenerateImageQuickToolbar } from "./generate-image-quick-toolbar"
import { GenerateImageResultInfo } from "./generate-image-result-info"
import { useInlinePromptActive } from "./inline-node-prompt/use-inline-prompt-active"
import { useFullResolution } from "@/hooks/use-full-resolution"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { useUpstreamImageAspect } from "@/hooks/use-upstream-image-aspect"
import { useSeveralModelsPriceIds } from "@/hooks/use-several-models-price-ids"
import { useImageInputGraph, useWiredImageRefCount } from "@/hooks/use-wired-image-ref-count"
import { imageDownloadExtension } from "@/lib/image"

import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { useProvidersCreditsSum } from "@/ee/hooks/use-providers-credits-sum"
import { buildCreditModelIdentifier } from "@/components/editor/config-panels/helpers"
import { EditableNodeLabel } from "./editable-node-label"
import { SETTINGS_INPUT_HANDLE } from "@nodaro/shared/nodes"
import { useWiredSettings } from "@/hooks/use-wired-settings"
import { SettingsChips } from "./settings-chips"
import type { GenerateImageData, ExtractedReference } from "@/types/nodes"

function GenerateImageNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as GenerateImageData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  // When a dropdown inside the bottom quick-toolbar is open, pin the
  // toolbar visible so the cursor moving into the portaled menu doesn't
  // dismiss it via the node-hover timer.
  const [toolbarDropdownOpen, setToolbarDropdownOpen] = useState(false)
  // Inline-mode state. The editor itself, its measurement, and the per-toggle
  // height reset now live in BaseNode (centralized for every inline node). This
  // node keeps `showInline` (pure, shared hook) for preview rounding, and a
  // local `chromeHeight` fed by BaseNode via `onChromeHeightChange` so the
  // bottom-anchored input pips can offset below the aspect-locked preview.
  const showInline = useInlinePromptActive("generate-image")
  const [chromeHeight, setChromeHeight] = useState(0)

  // When inline, the prompt "chrome" sits below the aspect-locked preview, so the
  // bottom-anchored input pips must offset by the chrome height to stay beside the
  // PREVIEW (not spread down beside the prompt). `100% - chrome` = preview bottom.
  const handleTop = (px: number) =>
    showInline ? `calc(100% - ${chromeHeight}px - ${px}px)` : `calc(100% - ${px}px)`
  const isSettingsOpen = useWorkflowStore((s) => s.selectedNodeId === id)
  // What the node runs with once its Settings input is read (a wired Aspect
  // Ratio / Provider — a Provider also makes a several-model node one model):
  // its chips and run strip show it. Its price is the run's, so it also reads a
  // setting mapped onto the node, in the order the engines do.
  const settings = useWiredSettings(id, "generate-image", nodeData as unknown as Record<string, unknown>)
  const runData = settings.priced as unknown as GenerateImageData
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  // Check multiple possible URL fields for robustness (match Image to Video thumbnail logic)
  const rawUrl = activeResult?.url ?? nodeData.generatedImageUrl ?? (nodeData as Record<string, unknown>).url as string | undefined
  // Treat empty strings as undefined (falsy check)
  const activeUrl = rawUrl && rawUrl.trim() ? rawUrl : undefined
  const hint = nodeData.errorHint
  // NODARO's own verdict, decided FIRST. BaseNode's <NodePolicyOverlay> renders
  // it; this card must stay out of the way (and must not claim a provider did it).
  const isPolicyBlock = status === "failed" && hint?.kind === "policy-block"
  // The legacy string sniff survives ONLY for untagged PROVIDER blocks. It must
  // not swallow a policy block, whose reason text may also say "content policy"
  // but is our decision — no other provider would accept it, so "Try on X" is a
  // dead end and "the provider's safety filter blocked this" is a lie.
  const isContentPolicy =
    status === "failed" && !isPolicyBlock &&
    nodeData.errorMessage?.toLowerCase().includes("content policy")
  // Structured safety-block detail (backend-attached after its automatic
  // retry) supersedes the legacy string-sniff above when present, but the
  // sniff stays as a fallback for jobs the backend hasn't tagged yet.
  const isSafetyBlock = status === "failed" && (hint?.kind === "safety-block" || isContentPolicy)
  // Narrowed once, here: only the safety-block arm of the union carries a
  // fallback model. Captured as a plain string so the click handler below needs
  // no non-null assertions (a policy block has no other provider to try).
  const suggestedProvider =
    hint?.kind === "safety-block" ? hint.suggestedProvider : undefined
  const catalogLabel = useCatalogModelLabel()
  const suggestedProviderLabel = suggestedProvider ? catalogLabel(suggestedProvider) : undefined
  const openImageEdit = useWorkflowStore((s) => s.openImageEdit)
  const addCharacterDefinition = useWorkflowStore((s) => s.addCharacterDefinition)
  useWorkflowStore((s) => s.characterDefinitions)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [extractOpen, setExtractOpen] = useState(false)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const [extractedRefs, setExtractedRefs] = useState<readonly ExtractedReference[]>([])
  const useFull = useFullResolution(id)
  const { aspectRatio: imgAspectRatio, onLoadDimensions: handleLoadDimensions } =
    useResultAspectRatio(id, results, activeIndex)
  const upstreamImageAspect = useUpstreamImageAspect(id)
  // Node sizing (floor-clamp to handle-derived minHeight + aspect-fit when
  // an image is present + handle bounds re-measure) is owned by BaseNode —
  // see the unified sizing effect in `base-node.tsx`. No per-node sizing
  // logic needed here.
  const wiredImageRefs = useWiredImageRefCount(id)
  const imageInputGraph = useImageInputGraph(id, runData.provider ?? IMAGE_MODEL_ROLE_DEFAULTS.general)
  const creditModelId = buildCreditModelIdentifier(
    runData.provider ?? IMAGE_MODEL_ROLE_DEFAULTS.general,
    runData as unknown as Record<string, unknown>,
    wiredImageRefs,
    undefined,
    imageInputGraph,
    "generate-image",
  )
  // Single-provider primary cost (also primes the cache). Multi-provider total
  // is the SUM across the models the run reads — `RunNodeButton` will further
  // multiply by repeatCount and any upstream-list fan-out, so we just supply
  // the per-press cost here.
  const primaryCredits = useModelCredits(creditModelId, 1)
  const severalModelsIds = useSeveralModelsPriceIds(id)
  const isMultiProvider = severalModelsIds.length > 0
  const providerSum = useProvidersCreditsSum(severalModelsIds)
  // While the multi-provider queries are still loading, providerSum is 0 — pass
  // 0 so RunNodeButton hides the credit pill rather than flashing a stale value.
  const credits = isMultiProvider ? providerSum : primaryCredits
  const listTotal = (nodeData as Record<string, unknown>).__listTotal as number | undefined
  const listCompleted = (nodeData as Record<string, unknown>).__listCompleted as number | undefined
  const isNodeRunning = nodeData.executionStatus === "running"
  const listProgressPercent = (listTotal && listTotal > 0 && listCompleted !== undefined)
    ? Math.round((listCompleted / listTotal) * 100)
    : undefined

  function handleDeleteResult(indexToDelete: number) {
    const updates = computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedImageUrl")
    // Keep the node's list in sync: its rows, and what a wallet said about each (lib/list-result-delete.ts).
    updateNodeData(id, { ...updates, ...listFieldsAfterResultDelete(nodeData as Record<string, unknown>, results[indexToDelete]?.url) })
  }

  // Media preview (running / result / failed / idle) + ALL absolute hover
  // controls + the LayoutGrid versions toggle. Reused by BOTH the inline and
  // non-inline branches so the ~130 lines never get duplicated. The caller is
  // responsible for the `group` wrapper (hover controls use
  // `group-hover:opacity-100`).
  function renderPreview() {
    // When inline, the prompt sits directly below the preview, so square the
    // preview's BOTTOM corners (top stays rounded) — it connects flush to the
    // prompt instead of leaving a rounded notch. Non-inline keeps full rounding.
    const previewRounding = showInline ? "rounded-t-xl" : "rounded-xl"
    return (
      <>
        {/* Running state — fills the node instead of forcing 180px, so the
            loader stays visible when the user resizes the node smaller. */}
        {status === "running" && (
          <div className={`flex flex-col items-center justify-center gap-2 bg-muted/30 ${previewRounding} w-full h-full min-h-[80px]`}>
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress} />
          </div>
        )}

        {/* Image state */}
        {status !== "running" && activeUrl && (
          <>
            {results.length > 1 && (
              <button
                type="button"
                className={`absolute top-2 left-2 flex items-center gap-1 px-1.5 py-0.5 backdrop-blur-sm border rounded-md z-10 transition-opacity ${
                  showThumbnails
                    // Active: brand pink + always visible so the user
                    // sees it's the toggle and can press to turn off.
                    ? "bg-cta hover:bg-cta-hover border-[#ff0073] text-white opacity-100"
                    // Idle: hover-revealed dark chip, default state.
                    : "bg-black/40 hover:bg-black/60 border-white/10 text-white opacity-0 group-hover:opacity-100"
                }`}
                onClick={(e) => { e.stopPropagation(); setShowThumbnails(v => !v) }}
                title={showThumbnails ? t("node.hideVersions") : t("node.showVersions")}
                aria-pressed={showThumbnails}
              >
                <LayoutGrid className="w-3 h-3" />
                <span className="text-[11px] font-medium">{results.length}</span>
              </button>
            )}
            <CachedImage
              src={activeUrl}
              alt={t("node.generatedAlt")}
              className={`w-full h-full object-cover ${previewRounding}`}
              thumbnail={!useFull}
              thumbnailWidth={320}
              onLoadDimensions={handleLoadDimensions}
            />
            <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                aria-label={t("node.extractReferences")}
                className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  setExtractOpen(true)
                }}
                title={t("node.extractReferences")}
              >
                <Scissors className="w-3.5 h-3.5" />
              </button>
              {results.length > 0 && (
                <button
                  type="button"
                  aria-label={t("node.removeResult")}
                  className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                  onClick={(e) => {
                    e.stopPropagation()
                    setDeleteConfirm(activeIndex)
                  }}
                  title={t("node.deleteThisResult")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="absolute bottom-2 left-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button type="button" aria-label={t("node.editImage")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => { e.stopPropagation(); openImageEdit(id, activeUrl!, activeResult?.filerobotDesignStateUrl) }} title={t("node.editImage")}>
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button type="button" aria-label={t("node.refineFromThisResult")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  // Refine from this result: full-image i2i on the current result (no mask).
                  updateNodeData(id, { baseImageUrl: activeUrl, maskUrl: undefined })
                }} title={t("node.refineFromThisResult")}>
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button type="button" aria-label={t("node.expandPreview")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => { e.stopPropagation(); setPreviewOpen(true) }} title={t("node.fullscreen")}>
                <Expand className="w-3.5 h-3.5" />
              </button>
              <button type="button" aria-label={t("cfgshared.download")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  const a = document.createElement('a')
                  // download-site: an image result
                  a.href = `/v1/image-proxy?url=${encodeURIComponent(activeUrl!)}&download=1`
                  a.download = `${nodeData.label || 'image'}.${imageDownloadExtension(activeUrl)}`
                  a.click()
                }} title={t("cfgshared.download")}>
                <Download className="w-3.5 h-3.5" />
              </button>
              <button type="button" aria-label={t("cfgshared.copyUrl")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  copyToClipboard(activeUrl!, t("node.urlCopied"))
                }} title={t("cfgshared.copyUrl")}>
                <Link className="w-3.5 h-3.5" />
              </button>
            </div>
            {/* Hover-revealed by default; pinned always-on while the versions
                panel is open (showThumbnails) so each result's settings stay
                visible as the user switches between versions. */}
            <div className={`absolute bottom-2 right-2 transition-opacity ${showThumbnails ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
              <GenerateImageResultInfo nodeId={id} result={activeResult} data={nodeData} />
            </div>
          </>
        )}

        {/* Failed by OUR policy: BaseNode's overlay is the whole story. Keep an
            empty preview box so the card holds its height — the idle block below
            is gated on `status !== "failed"`, so without this the card collapses
            to its header and the overlay has no room to render. */}
        {status === "failed" && !activeUrl && isPolicyBlock && (
          <div className={`${previewRounding} h-[180px] bg-amber-500/5`} />
        )}

        {/* Failed state */}
        {status === "failed" && !activeUrl && !isPolicyBlock && (
          <div className={`flex flex-col items-center justify-center gap-1 ${previewRounding} p-2 h-[180px] ${isSafetyBlock ? "bg-amber-500/10 text-amber-500" : "bg-red-500/5 text-red-500"}`}>
            <div className="flex items-center gap-1.5">
              {isSafetyBlock ? <ShieldAlert className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span className="font-medium">{isSafetyBlock ? t("node.prohibited") : t("node.failed")}</span>
            </div>
            {(isSafetyBlock || nodeData.errorMessage) && (
              <p className={`text-[11px] text-center line-clamp-2 ${isSafetyBlock ? "text-amber-400" : "text-red-400"}`} title={nodeData.errorMessage}>
                {isSafetyBlock
                  ? (hint?.kind === "safety-block" && hint.retried
                      ? t("node.safetyBlockRetried")
                      : t("node.blockedBySafetyFilter"))
                  : nodeData.errorMessage}
              </p>
            )}
            {isSafetyBlock && suggestedProviderLabel && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  // Narrowed at `suggestedProvider` above; the button only
                  // renders when it is a non-empty string.
                  const provider = suggestedProvider!
                  updateNodeData(id, {
                    provider,
                    errorMessage: undefined,
                    errorHint: undefined,
                    executionStatus: "idle",
                  })
                  runSingleNode?.(id)
                }}
                className="mt-0.5 px-2 py-0.5 text-[11px] font-medium rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-300 border border-amber-500/30 transition-colors"
              >
                {t("node.tryOnProvider", { label: suggestedProviderLabel })}
              </button>
            )}
          </div>
        )}

        {/* Idle/empty state */}
        {status !== "running" && !activeUrl && status !== "failed" && (
          <div className={`flex items-center justify-center ${previewRounding} bg-muted/10 text-muted-foreground h-[160px]`}>
            <ImageIcon className="w-10 h-10" />
          </div>
        )}
      </>
    )
  }

  return (
    <div className="relative" style={{ width: "100%", height: "100%", minHeight: 220 }}>
    {/* Floating label above node */}
    <EditableNodeLabel
      label={nodeData.label}
      icon={<ImageIcon className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<ImageIcon className="h-4 w-4" />}
      category="ai"
      credits={credits}
      selected={selected}
      isRunning={status === "running"}
      {...imageNodeSizing(imgAspectRatio, upstreamImageAspect)}
      onChromeHeightChange={setChromeHeight}
      listCount={listTotal}
      listProgress={isNodeRunning && listTotal ? `${listCompleted ?? 0}/${listTotal}` : undefined}
      listProgressPercent={isNodeRunning ? listProgressPercent : undefined}
      hideHeader
      rawToolbarContent={
        <GenerateImageQuickToolbar
          nodeId={id}
          data={nodeData}
          settings={settings}
          credits={credits}
          isRunning={status === "running"}
          onAnyOpenChange={setToolbarDropdownOpen}
        />
      }
      // The hover pill behaves exactly as before: visible on hover, and (via
      // BaseNode's internal promptFocused) while the inline prompt is edited.
      keepTopToolbarVisible={toolbarDropdownOpen}
      bottomToolbarContent={
        showThumbnails && results.length > 1 ? (
          <ResultsThumbnailsPanel
            results={results}
            activeIndex={activeIndex}
            // Either React Flow's `selected` (single-click in canvas) OR
            // the settings panel being open (gear icon — sets
            // `selectedNodeId` in Zustand independently of React Flow's
            // selection state). Both signal "user is currently
            // interacting with this node" → arrow keys browse results.
            nodeSelected={!!selected || isSettingsOpen}
            onSelect={(i) => updateNodeData(id, { activeResultIndex: i, generatedImageUrl: results[i].url })}
          />
        ) : undefined
      }
      handles={[
        { id: "prompt",     type: "target", position: Position.Left,  customStyle: { top: handleTop(24),  left: '-29px' }, external: true },
        { id: "negative",   type: "target", position: Position.Left,  customStyle: { top: handleTop(56),  left: '-29px' }, external: true },
        { id: "references", type: "target", position: Position.Left,  customStyle: { top: handleTop(88),  left: '-29px' }, external: true },
        { id: "videoReference", type: "target", position: Position.Left, customStyle: { top: handleTop(120), left: '-29px' }, external: true },
        { id: "assets",     type: "target", position: Position.Left,  customStyle: { top: handleTop(152), left: '-29px' }, external: true },
        { id: "elements",   type: "target", position: Position.Left,  customStyle: { top: handleTop(184), left: '-29px' }, external: true },
        { id: "look",       type: "target", position: Position.Left,  customStyle: { top: handleTop(216), left: '-29px' }, external: true },
        { id: SETTINGS_INPUT_HANDLE, type: "target", position: Position.Left, customStyle: { top: handleTop(248), left: '-29px' }, external: true },
        { id: "image",      type: "source", position: Position.Right, customStyle: { top: '24px',          right: '-29px' }, external: true },
      ]}
    >
      {/* Body is just the aspect-locked preview; when inline mode is on, BaseNode
          appends the InlineNodePrompt editor below it as measured chrome. The
          `group` scope stays tight to the preview so result-hover controls work. */}
      <div className="relative w-full h-full group">
        {renderPreview()}
        {/* The wired settings, always visible; over a result they give way to
            its hover controls. */}
        <SettingsChips
          view={settings}
          className={`absolute top-2 left-2 z-10 max-w-[calc(100%-16px)] transition-opacity ${activeUrl ? "group-hover:opacity-0 group-hover:pointer-events-none" : ""}`}
        />
      </div>
    </BaseNode>
    {/* Generate Image v2.1 — typed handle pips stacked from bottom-up:
        Prompt → Negative → References → Video Reference → Assets → Elements → Look → Settings.
        Video Reference: one video the model reads (Nano Banana 3); a run on a
        model that takes none is refused before anything is held. 
        Prompt is the primary (closest to bottom-left). "Look" + "Elements"
        replace the single legacy "Style"; "Assets" replaces "Subjects" —
        accepts split by registry family so the popup mirrors the picker
        structure users already know. Distinct icons: Users (Assets,
        identity entities) vs Sparkles (Elements, atomic descriptors). */}
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="prompt"     type="target" position={Position.Left}  label="Prompt"     color={TEXT_HANDLE_COLOR} icon={<Type />}      side="left"  top={handleTop(24)}  accepts={ACCEPTS_PROMPT} />
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="negative"   type="target" position={Position.Left}  label="Negative"   color={HANDLE_COLORS.negative} icon={<Minus />}     side="left"  top={handleTop(56)}  accepts={ACCEPTS_NEGATIVE} />
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="references" type="target" position={Position.Left}  label="References" color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left"  top={handleTop(88)}  orderMatters accepts={ACCEPTS_REFERENCES} />
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="videoReference" type="target" position={Position.Left} label="Video Reference" color={HANDLE_COLORS.video} icon={<Film />} side="left" top={handleTop(120)} accepts={ACCEPTS_VIDEO_REF} />
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="assets"     type="target" position={Position.Left}  label="Assets"     color={HANDLE_COLORS.identity} icon={<Users />}     side="left"  top={handleTop(152)} orderMatters accepts={ACCEPTS_ASSETS} />
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="elements"   type="target" position={Position.Left}  label="Elements"   color={HANDLE_COLORS.look} icon={<Sparkles />}  side="left"  top={handleTop(184)} accepts={ACCEPTS_ELEMENTS} />
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="look"       type="target" position={Position.Left}  label="Look"       color={HANDLE_COLORS.look} icon={<Aperture />}  side="left"  top={handleTop(216)} accepts={ACCEPTS_LOOK} />
    {/* Settings: the Aspect Ratio / Provider nodes, one input for all; the node lists what is wired as chips. */}
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId={SETTINGS_INPUT_HANDLE} type="target" position={Position.Left} label="Settings" color={HANDLE_COLORS.look} icon={<SlidersHorizontal />} side="left" top={handleTop(248)} accepts={ACCEPTS_SETTINGS} />
    {/* Output image shares the References color (#22D3EE) — both are "image" type. */}
    <HandleWithPopover nodeId={id} nodeType="generate-image" handleId="image"      type="source" position={Position.Right} label="Image"      color={HANDLE_COLORS.image} icon={<ImageIcon />} side="right" top="24px" />
    {activeUrl && (
      <MediaPreviewModal
        isOpen={previewOpen}
        onClose={() => setPreviewOpen(false)}
        type="image"
        url={activeUrl}
        results={results}
        initialIndex={activeIndex}
      />
    )}
    <DeleteConfirmationDialog
      isOpen={deleteConfirm !== null}
      onClose={() => setDeleteConfirm(null)}
      onConfirm={() => {
        if (deleteConfirm !== null) handleDeleteResult(deleteConfirm)
      }}
    />
    {activeUrl && extractOpen && (
      <Suspense fallback={null}>
        <ExtractReferencesModal
          isOpen={extractOpen}
          onClose={() => setExtractOpen(false)}
          imageUrl={activeUrl}
          sceneIndex={0}
          sceneCharacters={[]}
          existingReferences={extractedRefs}
          onSave={(refs) => {
            setExtractedRefs(refs)
            for (const ref of refs) {
              if (!ref.imageUrl) continue
              addCharacterDefinition({
                id: crypto.randomUUID(),
                name: ref.name,
                type: "reference",
                category: ref.type,
                referenceImageUrl: ref.imageUrl,
              })
            }
          }}
        />
      </Suspense>
    )}
    </div>
  )
}

export const GenerateImageNode = memo(GenerateImageNodeComponent)
