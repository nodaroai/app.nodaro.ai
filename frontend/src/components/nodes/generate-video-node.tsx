"use client"

import { useT, tx } from "@/lib/i18n"
import { useVideoUnplayable, VideoUnplayableNotice } from "./video-unplayable-notice"
import { memo, useState, useMemo, useEffect, useRef, useCallback } from "react"
import { Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react"
import {
  Clapperboard,
  Loader2,
  AlertCircle,
  X,
  Image as ImageIcon,
  Images,
  Music,
  Download,
  LayoutGrid,
  Expand,
  Link,
  Aperture,
  Sparkles,
  Users,
  Type,
  Minus,
  Film,
  SlidersHorizontal,
} from "lucide-react"
import { EditVideoButton } from "./edit-video-button"
import { BaseNode } from "./base-node"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "./handle-with-popover"
import { EditableNodeLabel } from "./editable-node-label"
import { GenerateVideoQuickToolbar } from "./generate-video-quick-toolbar"
import { GenerateVideoResultInfo } from "./generate-video-result-info"
import { SeedanceDraftResultBadge } from "./seedance-draft-result-badge"
import { useInlinePromptActive } from "./inline-node-prompt/use-inline-prompt-active"
import { NodeJobProgress } from "./node-job-progress"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { CachedImage } from "@/components/ui/cached-image"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { hdrAddonCreditIdOf } from "@/lib/video-hdr"
import { useNodeVideoPrice } from "@/hooks/use-seedance-ref-price"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { videoNodeSizing } from "./video-node-defaults"
import { isValidGenerateVideoConnection } from "@/lib/generate-video-handles"
import { useWiredSettings } from "@/hooks/use-wired-settings"
import { SettingsChips } from "./settings-chips"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { getHandleConnectionLimit } from "@/lib/handle-limits"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { drivingAudioQuotedCreditId } from "@/lib/video-utility-estimate"
import { applyDefaultVideoSelection } from "@nodaro/shared/models"
import { generateVideoQuoteLane } from "@nodaro/render-rules"
import { audioReferencesLabel, sendsReferenceVideo } from "@/lib/audio-reference-handles"
import { seedanceTaskTypeRunDuration } from "@/lib/seedance-task-type"
import { sendsPricedReferenceVideo } from "@/lib/seedance-ref-quote"
import { SETTINGS_INPUT_HANDLE } from "@nodaro/shared/nodes"
import { isQuotedForFramesWithReferences, videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { copyToClipboard, computeDeleteResultUpdates } from "@/lib/utils"
import type { GenerateVideoNodeData, GeneratedResult, WorkflowNode } from "@/types/nodes"
import { downloadVideoFile } from "@/lib/video-result-download"

// Stable, module-level `accepts` predicates for each typed handle. Defining
// these outside the component avoids creating fresh arrow refs on every
// render — HandleWithPopover's `useMemo([..., accepts])` would otherwise
// bust every render. See generate-image-node.tsx for the same pattern.
const isPickerType = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_PROMPT          = (t: string) => isValidGenerateVideoConnection("prompt", t, isPickerType)
const ACCEPTS_NEGATIVE        = (t: string) => isValidGenerateVideoConnection("negative", t, isPickerType)
const ACCEPTS_STARTFRAME      = (t: string) => isValidGenerateVideoConnection("startFrame", t, isPickerType)
const ACCEPTS_ENDFRAME        = (t: string) => isValidGenerateVideoConnection("endFrame", t, isPickerType)
const ACCEPTS_IMAGE_REFS      = (t: string) => isValidGenerateVideoConnection("imageReferences", t, isPickerType)
const ACCEPTS_VIDEO_REFS      = (t: string) => isValidGenerateVideoConnection("videoReferences", t, isPickerType)
const ACCEPTS_AUDIO_REFS      = (t: string) => isValidGenerateVideoConnection("audioReferences", t, isPickerType)
const ACCEPTS_ASSETS          = (t: string) => isValidGenerateVideoConnection("assets", t, isPickerType)
const ACCEPTS_LOOK            = (t: string) => isValidGenerateVideoConnection("look", t, isPickerType)
const ACCEPTS_ELEMENTS        = (t: string) => isValidGenerateVideoConnection("elements", t, isPickerType)
const ACCEPTS_SETTINGS        = (t: string) => isValidGenerateVideoConnection(SETTINGS_INPUT_HANDLE, t, isPickerType)

// Grouped vertical positions: 28px within a cluster; 40px between clusters.
// Anchored 24px from the BOTTOM of the node, mirroring the output pip's 24px
// top inset for visual symmetry. Clusters stack upward so additional pips
// never disturb the primary "Prompt" pip at the visual bottom-left.
//
//   Text:    prompt(24) → negative(52)
//   Image:   start(92) → end(120) → imgRefs(148) → vidRefs(176)   (gap 40 → 92)
//   Audio:   audioRefs(216)                                       (gap 40 → 216)
//   Pickers: assets(284) → elements(312) → look(340)              (gap 40 → 284)
//   Settings: settings(380)                                        (gap 40 → 380)
//
// Stored as bottom-inset pixel offsets and routed through the per-node
// `handleTop(px)` helper so inline mode can add the prompt-chrome height
// (keeping the pips beside the PREVIEW, not the prompt below it).
const HANDLE_OFFSET = {
  prompt: 24,
  negative: 52,
  startFrame: 92,
  endFrame: 120,
  imageReferences: 148,
  videoReferences: 176,
  audioReferences: 216,
  assets: 284,
  elements: 312,
  look: 340,
  settings: 380,
} as const

function GenerateVideoNodeComponent({ id, type, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as GenerateVideoNodeData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const openFreeCut = useWorkflowStore((s) => s.openFreeCut)
  const videoAutoplay = useWorkflowStore((s) => s.videoAutoplay)

  // Inline-mode state. The editor, its measurement, and the per-toggle height
  // reset now live in BaseNode (centralized for every inline node). This node
  // keeps `showInline` (pure, shared hook) for preview rounding + the result-
  // fill card-chrome strip, and a local `chromeHeight` fed by BaseNode via
  // `onChromeHeightChange` so the bottom-anchored input pips offset below the
  // aspect-locked preview.
  const showInline = useInlinePromptActive("generate-video")
  const [chromeHeight, setChromeHeight] = useState(0)

  const [toolbarDropdownOpen, setToolbarDropdownOpen] = useState(false)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)

  const status = (nodeData.executionStatus as string | undefined) ?? "idle"
  const results = (nodeData.generatedResults as GeneratedResult[] | undefined) ?? []
  const activeIndex = (nodeData.activeResultIndex as number | undefined) ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? (nodeData.generatedVideoUrl as string | undefined)
  // A kept original this browser cannot decode: a message and Download (decided 2026-11-22).
  const unplayableVideo = useVideoUnplayable(activeUrl)
  const activeThumbnail = activeResult?.thumbnailUrl
  // What the node runs with once its Settings input is read (the wired Aspect
  // Ratio / Duration / Provider): its chips, run strip and pips show it. Its
  // price is the run's, so it also reads a setting mapped onto the node, in the
  // order the run engines do. The older video nodes drawn here have no Settings input.
  const settings = useWiredSettings(id, type, nodeData)
  const runData = settings.priced
  // A provider-less node is what the routes and the orchestrator will run under
  // `applyDefaultVideoSelection`, NOT "kling" — the hardcoded fallback made this
  // pill quote a different model than both the run total (getModelIdentifier)
  // and the reserve. Same authority everywhere, so a node written straight into
  // workflow JSON without a provider shows the price it will actually be charged.
  const providerSelection = applyDefaultVideoSelection({
    provider: runData.provider as string | undefined,
    duration: runData.duration as number | string | undefined,
  })
  const provider = providerSelection.provider
  const shownProvider = applyDefaultVideoSelection({ provider: settings.data.provider as string | undefined }).provider
  const playState = (nodeData.videoPlayState as "loop" | "paused" | "stopped" | undefined) ?? "loop"
  const shouldPlay = videoAutoplay && playState === "loop"
  const videoRef = useRef<HTMLVideoElement>(null)

  // A wired reference video moves the price to the reference-video ladder. It
  // is a GRAPH fact (a videoReferences edge) — nothing writes
  // `referenceVideoUrls` into this node's data.
  // A Kling 4.0 soundtrack is sent as a reference video too; a wire that is
  // only a character's video subject is not one on Kling 4.0 / Flash
  // (sendsPricedReferenceVideo — the id the run estimate quotes).
  const audioSoundtrack = typeof runData.audioSoundtrack === "boolean" ? runData.audioSoundtrack : undefined
  const hasVideoRef = useWorkflowStore((s) => {
    if (!sendsReferenceVideo(id, provider, audioSoundtrack, s.edges)) return false
    const self = s.nodes.find((n) => n.id === id)
    return self ? sendsPricedReferenceVideo(self, s.nodes, s.edges, provider, audioSoundtrack) : true
  })
  // The length the run is priced at once a Seedance reference task type is
  // resolved (Edit: automatic length; Extend at automatic length: the model's
  // default) — the same helper the run estimate reads. A primitive, so the
  // store selector is stable; a node without the setting gets its own length.
  const runDuration = useWorkflowStore((s) => seedanceTaskTypeRunDuration({
    nodeId: id, provider, duration: providerSelection.duration, data: runData as Record<string, unknown>, nodes: s.nodes as WorkflowNode[], edges: s.edges,
  }))
  // Credit identifier — quoted on the lane the node's wiring runs (from an image
  // or from text), read by the run's own rule (`generateVideoQuoteLane`). The
  // shared builder applies the resolution fill and Seedance Draft the run
  // applies — the same id the run estimate quotes, and the one Video to Video's
  // Seedance edit lane quotes for the same call.
  // Audio-to-video (LTX 2.5 Fast with an audio clip wired): the row of the clip's length, as the Run quotes it.
  const drivingAudioId = useWorkflowStore((s) => drivingAudioQuotedCreditId({ id, data: runData as Record<string, unknown> }, s.nodes as WorkflowNode[], s.edges))
  const runStart = useWorkflowStore((s) => videoRunStart(id, s.nodes, s.edges))
  const framesWithReferences = useWorkflowStore((s) => isQuotedForFramesWithReferences(provider, { id, type, data: runData }, s.nodes, s.edges))
  const creditIdentifier = drivingAudioId ?? videoGenerationCreditId({
    provider,
    duration: runDuration,
    // The audio fields the run reserves from (payload-builder: `sound ?? kling3Sound`, then `generateAudio`).
    sound: (runData.sound ?? runData.kling3Sound) as boolean | undefined,
    generateAudio: runData.generateAudio as boolean | undefined,
    nodeType: generateVideoQuoteLane(provider, runStart),
    mode: (runData.mode ?? runData.kling3Mode ?? runData.videoSize) as string | undefined,
    resolution: runData.resolution as string | undefined,
    draft: runData.draft === true,
    hasVideoRef,
    fps: runData.fps,
    multiShot: runData.multiShot,
    shots: runData.shots,
    framesWithReferences,
  })
  // Kling 4.0 HDR: its add-on's own row on top of the clip's, as the run holds both.
  const hdrAddonCredits = useModelCredits(hdrAddonCreditIdOf({ type, data: runData }), 0)
  const rowCredits = useModelCredits(creditIdentifier, 25) + (drivingAudioId ? 0 : hdrAddonCredits)
  // A Seedance run with reference video(s) is priced by the server from the
  // probed clips — exactly what the run reserves (see useNodeVideoPrice).
  const price = useNodeVideoPrice(id, rowCredits)

  // When inline, the prompt "chrome" sits below the aspect-locked preview, so the
  // bottom-anchored input pips must offset by the chrome height to stay beside the
  // PREVIEW (not spread down beside the prompt). `100% - chrome` = preview bottom.
  const handleTop = (px: number) =>
    showInline ? `calc(100% - ${chromeHeight}px - ${px}px)` : `calc(100% - ${px}px)`

  // Result-aspect-ratio for the BaseNode minHeight calc + video-element sizing.
  const { aspectRatio: mediaAspectRatio, onLoadDimensions: handleLoadDimensions } =
    useResultAspectRatio(id, results, activeIndex)

  // Video playback effects (loop / paused / stopped) — mirror i2v exactly.
  useEffect(() => {
    const v = videoRef.current
    if (!v || !activeUrl) return
    if (playState === "paused") {
      v.pause()
      if (nodeData.pausedAtTime !== undefined) v.currentTime = nodeData.pausedAtTime as number
    } else if (playState === "stopped") {
      v.pause()
      v.currentTime = 0
    } else if (shouldPlay) {
      v.play().catch(() => {})
    }
  }, [playState, shouldPlay, activeUrl, nodeData.pausedAtTime])

  const handleVideoStateChange = useCallback(
    (state: { playState: "loop" | "paused" | "stopped"; currentTime: number }) => {
      updateNodeData(id, { videoPlayState: state.playState, pausedAtTime: state.currentTime })
    },
    [id, updateNodeData],
  )

  // BaseNode handles array. `external: true` so BaseNode counts the handle
  // toward node sizing (handleMinHeight) but does NOT render a duplicate
  // <Handle> — the HandleWithPopover instances below own DOM rendering.
  const handles = useMemo(
    () => [
      { id: "prompt",          type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.prompt),          left: "-29px" }, external: true },
      { id: "negative",        type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.negative),        left: "-29px" }, external: true },
      { id: "startFrame",      type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.startFrame),      left: "-29px" }, external: true },
      { id: "endFrame",        type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.endFrame),        left: "-29px" }, external: true },
      { id: "imageReferences", type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.imageReferences), left: "-29px" }, external: true },
      { id: "videoReferences", type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.videoReferences), left: "-29px" }, external: true },
      { id: "audioReferences", type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.audioReferences), left: "-29px" }, external: true },
      { id: "assets",          type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.assets),          left: "-29px" }, external: true },
      { id: "look",            type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.look),            left: "-29px" }, external: true },
      { id: "elements",        type: "target" as const, position: Position.Left,  customStyle: { top: handleTop(HANDLE_OFFSET.elements),        left: "-29px" }, external: true },
      { id: SETTINGS_INPUT_HANDLE, type: "target" as const, position: Position.Left, customStyle: { top: handleTop(HANDLE_OFFSET.settings), left: "-29px" }, external: true },
      { id: "video",           type: "source" as const, position: Position.Right, customStyle: { top: "24px",                     right: "-29px" }, external: true },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showInline, chromeHeight],
  )

  // Re-register handles with React Flow on changes — edges to new handles
  // render unreliably otherwise.
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    updateNodeInternals(id)
  }, [id, handles, updateNodeInternals])

  // Per-provider "this handle has cap 0" set — drives the muted pip styling
  // below. Edges connecting to these handles are independently grayed/dashed
  // in the canvas's edge enricher (workflow-canvas.tsx). Gated only by the
  // provider's capability now (Seedance 2's input mode is resolved at run
  // time by the backend, so all its handles stay enabled).
  const disabledHandles = useMemo(() => {
    const fakeNode = {
      type: "generate-video",
      data: { provider: shownProvider },
    } as unknown as WorkflowNode
    const set = new Set<string>()
    for (const hid of ["startFrame", "endFrame", "imageReferences", "videoReferences", "audioReferences"] as const) {
      const lim = getHandleConnectionLimit(fakeNode, hid)
      if (lim?.limit === 0) set.add(hid)
    }
    return set
  }, [shownProvider])

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedVideoUrl"))
  }

  // Media preview (running / result / failed / idle) + ALL absolute hover
  // controls + the LayoutGrid versions toggle. Reused by BOTH the inline and
  // non-inline branches. The caller owns the `group/video` wrapper (hover
  // controls use `group-hover/video:opacity-100`).
  function renderPreview() {
    // When inline, square the preview's BOTTOM corners (top stays rounded) so it
    // connects flush to the prompt below. Non-inline keeps full rounding.
    const previewRounding = showInline ? "rounded-t-xl" : "rounded-xl"
    return (
      <>
        {/* Running state */}
        {status === "running" && (
          <div className={`flex flex-col items-center justify-center gap-2 bg-muted/30 ${previewRounding} w-full h-full min-h-[80px]`}>
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress as number | undefined} />
          </div>
        )}

        {/* Video result */}
        {status !== "running" && activeUrl && (
          <>
            {results.length > 1 && (
              <button
                type="button"
                className="absolute top-2 left-2 z-10 flex items-center gap-1 px-1.5 py-0.5 bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white text-[11px] rounded-md opacity-0 group-hover/video:opacity-100 transition-opacity"
                onClick={(e) => {
                  e.stopPropagation()
                  setShowThumbnails((v) => !v)
                }}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>{results.length}</span>
              </button>
            )}
            <video
              ref={videoRef}
              src={activeUrl}
              onError={unplayableVideo.onError}
              crossOrigin="anonymous"
              autoPlay={shouldPlay}
              loop={shouldPlay}
              muted
              playsInline
              poster={activeThumbnail}
              className={`w-full h-full object-cover ${previewRounding}`}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget
                if (v.videoWidth > 0) {
                  handleLoadDimensions({ width: v.videoWidth, height: v.videoHeight })
                }
                if (shouldPlay) v.play().catch(() => {})
              }}
            />
            {unplayableVideo.unplayable && activeUrl && <VideoUnplayableNotice url={activeUrl} />}
            {/* Top-right: delete */}
            {results.length > 0 && (
              <div className="absolute top-2 right-2 opacity-0 group-hover/video:opacity-100 transition-opacity">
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
              </div>
            )}
            {/* Bottom-left: expand, download, copy, freecut */}
            <div className="absolute bottom-2 left-2 flex gap-1 opacity-0 group-hover/video:opacity-100 transition-opacity">
              <button
                type="button"
                aria-label={t("node.expandPreview")}
                className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  setPreviewOpen(true)
                }}
                title={t("node.fullscreen")}
              >
                <Expand className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("cfgshared.download")}
                className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  downloadVideoFile(activeUrl)
                }}
                title={t("cfgshared.download")}
              >
                <Download className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("cfgshared.copyUrl")}
                className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => {
                  e.stopPropagation()
                  copyToClipboard(activeUrl, tx("apps.urlCopied"))
                }}
                title={t("cfgshared.copyUrl")}
              >
                <Link className="w-3.5 h-3.5" />
              </button>
              <EditVideoButton onEdit={() => openFreeCut(id, activeUrl, activeResult?.freecutProjectUrl)} />
            </div>
            {/* Bottom-right: result-info pill (model · aspect · resolution ·
                duration + audio), read from this result's job. Replaces the
                old Settings gear — open config by selecting the node, same as
                Generate Image. Hover-revealed by default; pinned while the
                versions panel is open so each result's settings stay visible
                as the user switches versions. */}
            <div
              className={`absolute bottom-2 right-2 transition-opacity ${
                showThumbnails ? "opacity-100" : "opacity-0 group-hover/video:opacity-100"
              }`}
            >
              <GenerateVideoResultInfo nodeId={id} result={activeResult} data={nodeData} />
            </div>
            <SeedanceDraftResultBadge result={activeResult} />
          </>
        )}

        {/* Failed state */}
        {status === "failed" && !activeUrl && (
          <div className={`flex flex-col items-center justify-center gap-1 ${previewRounding} p-2 h-[180px] bg-red-500/5 text-red-500`}>
            <div className="flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-medium">{t("node.failed")}</span>
            </div>
            {nodeData.errorMessage ? (
              <p
                className="text-[11px] text-center line-clamp-2 text-red-400"
                title={nodeData.errorMessage as string}
              >
                {nodeData.errorMessage as string}
              </p>
            ) : null}
          </div>
        )}

        {/* Idle state */}
        {status !== "running" && !activeUrl && status !== "failed" && (
          <div className={`flex items-center justify-center ${previewRounding} bg-muted/10 text-muted-foreground h-[160px]`}>
            <Clapperboard className="w-10 h-10" />
          </div>
        )}
      </>
    )
  }

  return (
    <div className="relative" style={{ width: "100%", height: "100%" }}>
      <EditableNodeLabel
        label={(nodeData.label as string) ?? "Generate Video"}
        icon={<Clapperboard className="w-3.5 h-3.5" />}
        onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
      />
      <BaseNode
        id={id}
        label={(nodeData.label as string) ?? "Generate Video"}
        icon={<Clapperboard className="h-4 w-4" />}
        category="i2v"
        credits={price.credits}
        creditsRange={price.creditsRange}
        creditsRangeBasis="length"
        selected={selected}
        isRunning={status === "running"}
        // Result fills the node transparently (no card chrome) ONLY in the
        // non-inline layout. In inline mode the prompt editor + run strip sit
        // below the preview inside the card, so the card border/background must
        // stay to back that chrome.
        className={!showInline && activeUrl ? "!border-0 !shadow-none !bg-transparent" : undefined}
        hideHeader
        // Shared video-node sizing: 16:9 @ VIDEO_NODE_MIN_HEIGHT (≈654×368) when
        // idle, snaps to the real result aspect once a result loads. BaseNode
        // grows it to fit the 12-pip handle stack (handleMinHeight).
        {...videoNodeSizing(mediaAspectRatio)}
        onChromeHeightChange={setChromeHeight}
        handles={handles}
        rawToolbarContent={
          <GenerateVideoQuickToolbar
            nodeId={id}
            data={nodeData}
            settings={settings}
            credits={price.runCredits}
            isRunning={status === "running"}
            onAnyOpenChange={setToolbarDropdownOpen}
          />
        }
        // The hover pill behaves exactly as before: visible on hover, and (via
        // BaseNode's internal promptFocused) while the inline prompt is edited.
        keepTopToolbarVisible={toolbarDropdownOpen}
        bottomToolbarContent={
          showThumbnails && results.length > 1 ? (
            <div className="flex gap-2 px-2 py-1.5 bg-black/60 backdrop-blur-sm rounded-xl border border-white/10">
              {results.slice(0, 8).map((r, i) => (
                <div key={`${r.jobId ?? "r"}-${i}`} className="relative shrink-0">
                  {r.thumbnailUrl ? (
                    <button type="button" onClick={(e) => {
                        e.stopPropagation()
                        updateNodeData(id, { activeResultIndex: i, generatedVideoUrl: r.url })
                      }} aria-label={t("node.switchToResultN", { n: i + 1 })} className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                      src={r.thumbnailUrl}
                      alt={t("node.resultN", { n: i + 1 })}
                      className={`w-16 h-16 object-cover rounded-lg cursor-pointer transition-all ${
                        i === activeIndex ? "ring-2 ring-[#ff0073]" : "opacity-60 hover:opacity-100"
                      }`}
                      thumbnail
                      thumbnailWidth={128}
                    /></button>
                  ) : (
                    <video
                      src={r.url}
                      crossOrigin="anonymous"
                      className={`w-16 h-16 object-cover rounded-lg cursor-pointer transition-all ${
                        i === activeIndex ? "ring-2 ring-[#ff0073]" : "opacity-60 hover:opacity-100"
                      }`}
                      onClick={(e) => {
                        e.stopPropagation()
                        updateNodeData(id, { activeResultIndex: i, generatedVideoUrl: r.url })
                      }}
                      muted
                      playsInline
                    />
                  )}
                </div>
              ))}
            </div>
          ) : undefined
        }
      >
        {/* Body is just the aspect-locked preview; when inline mode is on,
            BaseNode appends the InlineNodePrompt editor below it as measured
            chrome. The `group/video` scope stays tight to the preview so the
            result-hover controls still reveal. */}
        <div className="relative w-full h-full group/video">
          {renderPreview()}
          {/* The wired settings, always visible; over a result they give way
              to its hover controls. */}
          <SettingsChips
            view={settings}
            className={`absolute top-2 left-2 z-10 max-w-[calc(100%-16px)] transition-opacity ${activeUrl ? "group-hover/video:opacity-0 group-hover/video:pointer-events-none" : ""}`}
          />
        </div>
      </BaseNode>

      {/* 12 typed input pips + 1 output pip — bottom-up clusters:
          text → image → audio → pickers → settings. Colors mirror the source node's
          category color so the wire endpoint reads as the source's brand:
            prompt   → brand pink   (#ff0073, text producers)
            negative → red          (negation)
            startFrame/endFrame → cyan (location/image family)
            imgRefs/vidRefs → emerald/purple (images vs videos)
            audioRefs → yellow (audio family)
            assets   → character pink (identity entities)
            look/elements/settings → indigo (parameter nodes) */}
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="prompt"          type="target" position={Position.Left}  label="Prompt"      color={TEXT_HANDLE_COLOR} icon={<Type />}      side="left"  top={handleTop(HANDLE_OFFSET.prompt)}          accepts={ACCEPTS_PROMPT} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="negative"        type="target" position={Position.Left}  label="Negative"    color={HANDLE_COLORS.negative} icon={<Minus />}     side="left"  top={handleTop(HANDLE_OFFSET.negative)}        accepts={ACCEPTS_NEGATIVE} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="startFrame"      type="target" position={Position.Left}  label="Start Frame" color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left"  top={handleTop(HANDLE_OFFSET.startFrame)}      accepts={ACCEPTS_STARTFRAME} disabled={disabledHandles.has("startFrame")} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="endFrame"        type="target" position={Position.Left}  label="End Frame"   color={HANDLE_COLORS.endFrame} icon={<ImageIcon />} side="left"  top={handleTop(HANDLE_OFFSET.endFrame)}        accepts={ACCEPTS_ENDFRAME} disabled={disabledHandles.has("endFrame")} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="imageReferences" type="target" position={Position.Left}  label="Image Refs"  color={HANDLE_COLORS.imageRef} icon={<Images />}    side="left"  top={handleTop(HANDLE_OFFSET.imageReferences)} orderMatters accepts={ACCEPTS_IMAGE_REFS} disabled={disabledHandles.has("imageReferences")} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="videoReferences" type="target" position={Position.Left}  label="Video Refs"  color={HANDLE_COLORS.video} icon={<Film />}      side="left"  top={handleTop(HANDLE_OFFSET.videoReferences)} orderMatters accepts={ACCEPTS_VIDEO_REFS} disabled={disabledHandles.has("videoReferences")} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="audioReferences" type="target" position={Position.Left}  label={audioReferencesLabel(shownProvider, audioSoundtrack)}  color={HANDLE_COLORS.audioRef} icon={<Music />}     side="left"  top={handleTop(HANDLE_OFFSET.audioReferences)} orderMatters accepts={ACCEPTS_AUDIO_REFS} disabled={disabledHandles.has("audioReferences")} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="assets"          type="target" position={Position.Left}  label="Assets"      color={HANDLE_COLORS.identity} icon={<Users />}     side="left"  top={handleTop(HANDLE_OFFSET.assets)}          orderMatters accepts={ACCEPTS_ASSETS} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="look"            type="target" position={Position.Left}  label="Look"        color={HANDLE_COLORS.look} icon={<Aperture />}  side="left"  top={handleTop(HANDLE_OFFSET.look)}            accepts={ACCEPTS_LOOK} />
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="elements"        type="target" position={Position.Left}  label="Elements"    color={HANDLE_COLORS.look} icon={<Sparkles />}  side="left"  top={handleTop(HANDLE_OFFSET.elements)}        accepts={ACCEPTS_ELEMENTS} />
      {/* Settings: the Aspect Ratio / Duration / Provider nodes, one input for all; the node lists what is wired as chips. */}
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId={SETTINGS_INPUT_HANDLE}   type="target" position={Position.Left}  label="Settings"    color={HANDLE_COLORS.look} icon={<SlidersHorizontal />} side="left" top={handleTop(HANDLE_OFFSET.settings)} accepts={ACCEPTS_SETTINGS} />
      {/* Output pip — video. Shares Film + purple (videoReferences color) for type identification. */}
      <HandleWithPopover nodeId={id} nodeType="generate-video" handleId="video"           type="source" position={Position.Right} label="Video"       color={HANDLE_COLORS.video} icon={<Film />}      side="right" top="24px" />

      {activeUrl && (
        <MediaPreviewModal
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          type="video"
          url={activeUrl}
          results={results}
          initialIndex={activeIndex}
          onVideoStateChange={handleVideoStateChange}
          initialVideoPlayState={nodeData.videoPlayState as "loop" | "paused" | "stopped" | undefined}
          initialPausedAtTime={nodeData.pausedAtTime as number | undefined}
        />
      )}

      <DeleteConfirmationDialog
        isOpen={deleteConfirm !== null}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={() => {
          if (deleteConfirm !== null) handleDeleteResult(deleteConfirm)
        }}
      />
    </div>
  )
}

export const GenerateVideoNode = memo(GenerateVideoNodeComponent)
