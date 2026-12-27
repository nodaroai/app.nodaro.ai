"use client"

import { SeedanceDraftResultBadge } from "./seedance-draft-result-badge"
import { useVideoUnplayable, VideoUnplayableNotice } from "./video-unplayable-notice"
import { useT } from "@/lib/i18n"
import { memo, useState, useEffect, useMemo, useRef, useCallback } from "react"
import { Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react"
import { Clapperboard, Film, Type, Minus, Images, Music, Loader2, AlertCircle, X, Download, LayoutGrid, Expand, Link, Settings, Aperture } from "lucide-react"
import { EditVideoButton } from "./edit-video-button"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "./handle-with-popover"
import { isValidVideoToVideoConnection } from "@/lib/video-producer-handles"
import { getHandleConnectionLimit } from "@/lib/handle-limits"
import type { WorkflowNode } from "@/types/nodes"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { NodeJobProgress } from "./node-job-progress"
import { BaseNode } from "./base-node"
import { NodeQuickStrip } from "./node-quick-strip"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { CachedImage } from "@/components/ui/cached-image"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { isSeedanceDraftCapable } from "@nodaro/shared/model-catalog"
import { isSeedanceVideoEditProvider, videoToVideoProviderOf, wanRun } from "@nodaro/shared/models"
import { seedanceVideoEditCreditId } from "@nodaro/shared/credits"
import { useNodeVideoPrice } from "@/hooks/use-seedance-ref-price"
import { useExactUnitQuote } from "@/hooks/use-unit-quote-credits"
import { videoToVideoQuote } from "@/lib/video-utility-estimate"
import { videoToVideoClipRowOf } from "@/components/editor/workflow-editor/types"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { videoNodeSizing } from "./video-node-defaults"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { EditableNodeLabel } from "./editable-node-label"
import { computeDeleteResultUpdates, copyToClipboard } from "@/lib/utils"
import type { VideoToVideoData } from "@/types/nodes"
import { downloadVideoFile } from "@/lib/video-result-download"

const isPickerType = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_VIDEO          = (t: string) => isValidVideoToVideoConnection("video",          t, isPickerType)
const ACCEPTS_CINEMATOGRAPHY = (t: string) => isValidVideoToVideoConnection("cinematography", t, isPickerType)
const ACCEPTS_PROMPT         = (t: string) => isValidVideoToVideoConnection("prompt",         t, isPickerType)
const ACCEPTS_NEGATIVE       = (t: string) => isValidVideoToVideoConnection("negative",       t, isPickerType)
const ACCEPTS_IMAGE_REFS     = (t: string) => isValidVideoToVideoConnection("imageReferences", t, isPickerType)
const ACCEPTS_AUDIO_REFS     = (t: string) => isValidVideoToVideoConnection("audioReferences", t, isPickerType)

/** One vertical ladder for the six target pips — bottom-up, 32px apart, so the
 *  BaseNode `handles` array and the HandleWithPopover row below can never
 *  disagree about a position. */
const HANDLE_TOP = {
  video:           "calc(100% - 24px)",
  cinematography:  "calc(100% - 56px)",
  prompt:          "calc(100% - 88px)",
  negative:        "calc(100% - 120px)",
  imageReferences: "calc(100% - 152px)",
  audioReferences: "calc(100% - 184px)",
} as const

function VideoToVideoNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as VideoToVideoData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  useWorkflowStore((s) => s.runSingleNode)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const isSettingsOpen = useWorkflowStore((s) => s.selectedNodeId === id)
  const videoAutoplay = useWorkflowStore((s) => s.videoAutoplay)
  const videoRef = useRef<HTMLVideoElement>(null)
  const playState = nodeData.videoPlayState ?? "loop"
  const shouldPlay = videoAutoplay && playState === "loop"
  const openFreeCut = useWorkflowStore((s) => s.openFreeCut)
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? nodeData.generatedVideoUrl
  // A kept original this browser cannot decode: a message and Download (decided 2026-11-22).
  const unplayableVideo = useVideoUnplayable(activeUrl)
  const activeThumbnail = activeResult?.thumbnailUrl
  const [previewOpen, setPreviewOpen] = useState(false)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const v2vProvider = videoToVideoProviderOf(nodeData.provider)
  // The Seedance lane reserves on the reference-video ladder at the model's
  // LONGEST clip (Auto duration) — the exact identifier payload-builder.ts
  // builds, a draft at 480p — so the pill quotes what the run will actually
  // hold. Every route provider keeps its flat per-provider key.
  // HappyHorse Edit and Wan 2.7 VideoEdit are priced by their clip's length
  // (decided 2026-11-18): the row and units of the length the graph gives
  // (the wire-length walk), else of the model's longest clip, shown as an
  // estimate (≈) — the server reads the clip before it holds anything. A rate
  // is quoted as the whole run (`<rate>:<units>u`), as the server prices it.
  const clipCreditId = useWorkflowStore((s) => {
    const node = s.nodes.find((n) => n.id === id) as WorkflowNode | undefined
    return node ? videoToVideoQuote(node, s.nodes, s.edges, videoToVideoClipRowOf)?.creditId : undefined
  })
  const clipUnits = useWorkflowStore((s) => {
    const node = s.nodes.find((n) => n.id === id) as WorkflowNode | undefined
    return node ? videoToVideoQuote(node, s.nodes, s.edges, videoToVideoClipRowOf)?.units : undefined
  })
  const clipLengthKnown = useWorkflowStore((s) => {
    const node = s.nodes.find((n) => n.id === id) as WorkflowNode | undefined
    return node ? videoToVideoQuote(node, s.nodes, s.edges, videoToVideoClipRowOf)?.lengthKnown : undefined
  })
  const creditIdentifier = isSeedanceVideoEditProvider(v2vProvider)
    ? seedanceVideoEditCreditId(v2vProvider, nodeData.v2vResolution, nodeData.draft === true)
    : clipCreditId
      ?? wanRun(v2vProvider, "video-to-video", { duration: nodeData.v2vDuration, resolution: nodeData.v2vResolution, audio: nodeData.audio })?.creditId
      ?? v2vProvider
  const flatCredits = useModelCredits(clipUnits === undefined ? creditIdentifier : undefined, v2vProvider === "luma-modify" ? 32 : 25)
  const rateCredits = useExactUnitQuote(clipUnits !== undefined ? clipCreditId : undefined, clipUnits ?? 1)
  const rowCredits = clipUnits !== undefined ? (rateCredits ?? 0) : flatCredits
  const creditsEstimate = clipLengthKnown === false
  // The Seedance lane is billed input + output seconds: the server prices it
  // from the probed source clip — exactly what the run reserves.
  const price = useNodeVideoPrice(id, rowCredits)

  // Per-provider "this handle has cap 0" set — drives the muted pip styling on
  // the two Seedance-edit-lane reference rails (the same
  // getHandleConnectionLimit source the popover reads, so they can't drift).
  const disabledHandles = useMemo(() => {
    const fakeNode = { type: "video-to-video", data: { provider: v2vProvider } } as unknown as WorkflowNode
    const set = new Set<string>()
    for (const hid of ["imageReferences", "audioReferences"] as const) {
      if (getHandleConnectionLimit(fakeNode, hid)?.limit === 0) set.add(hid)
    }
    return set
  }, [v2vProvider])

  // React Flow v12 doesn't re-measure handles on its own — re-register when the
  // pip set's enabled/disabled shape changes so new edges render reliably.
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => { updateNodeInternals(id) }, [id, disabledHandles, updateNodeInternals])
  const { aspectRatio: mediaAspectRatio, onLoadDimensions: handleLoadDimensions } =
    useResultAspectRatio(id, results, activeIndex)

  useEffect(() => {
    const v = videoRef.current
    if (!v || !activeUrl) return
    if (playState === "paused") {
      v.pause()
      if (nodeData.pausedAtTime !== undefined) v.currentTime = nodeData.pausedAtTime
    } else if (playState === "stopped") {
      v.pause()
      v.currentTime = 0
    } else if (shouldPlay) {
      v.play().catch(() => {})
    }
  }, [playState, shouldPlay, activeUrl, nodeData.pausedAtTime])

  const handleVideoStateChange = useCallback((state: { playState: "loop" | "paused" | "stopped"; currentTime: number }) => {
    updateNodeData(id, { videoPlayState: state.playState, pausedAtTime: state.currentTime })
  }, [id, updateNodeData])

  const listTotal = (nodeData as Record<string, unknown>).__listTotal as number | undefined
  const listCompleted = (nodeData as Record<string, unknown>).__listCompleted as number | undefined
  const isNodeRunning = nodeData.executionStatus === "running"
  const listProgressPercent = (listTotal && listTotal > 0 && listCompleted !== undefined)
    ? Math.round((listCompleted / listTotal) * 100)
    : undefined

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedVideoUrl"))
  }

  return (
    <div className="relative" style={{ width: "100%", height: "100%" }}>
    <EditableNodeLabel
      label={nodeData.label}
      icon={<Clapperboard className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<Clapperboard className="h-4 w-4" />}
      category="ai"
      credits={price.credits}
      creditsEstimate={creditsEstimate}
      creditsRange={price.creditsRange}
      creditsRangeBasis="length"
      selected={selected}
      isRunning={status === "running"}
      {...videoNodeSizing(mediaAspectRatio)}
      listCount={listTotal}
      listProgress={isNodeRunning && listTotal ? `${listCompleted ?? 0}/${listTotal}` : undefined}
      listProgressPercent={isNodeRunning ? listProgressPercent : undefined}
      hideHeader
      bottomToolbarContent={
        showThumbnails && results.length > 1 ? (
          <div className="flex gap-2 px-2 py-1.5 bg-black/60 backdrop-blur-sm rounded-xl border border-white/10">
            {results.slice(0, 8).map((r, i) => (
              <div key={`${r.jobId}-${i}`} className="relative shrink-0">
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
      topToolbarContent={
                  <NodeQuickStrip nodeId={id} credits={price.runCredits} creditsEstimate={creditsEstimate} isRunning={status === "running"} />
      }
      handles={[
        { id: "video",           type: "target", position: Position.Left,  customStyle: { top: HANDLE_TOP.video,           left: '-29px' }, external: true },
        { id: "cinematography",  type: "target", position: Position.Left,  customStyle: { top: HANDLE_TOP.cinematography,  left: '-29px' }, external: true },
        { id: "prompt",          type: "target", position: Position.Left,  customStyle: { top: HANDLE_TOP.prompt,          left: '-29px' }, external: true },
        { id: "negative",        type: "target", position: Position.Left,  customStyle: { top: HANDLE_TOP.negative,        left: '-29px' }, external: true },
        { id: "imageReferences", type: "target", position: Position.Left,  customStyle: { top: HANDLE_TOP.imageReferences, left: '-29px' }, external: true },
        { id: "audioReferences", type: "target", position: Position.Left,  customStyle: { top: HANDLE_TOP.audioReferences, left: '-29px' }, external: true },
        { id: "video",           type: "source", position: Position.Right, customStyle: { top: '24px',                     right: '-29px' }, external: true },
      ]}
    >
      <div className="relative w-full h-full group/video">
        {/* Video / thumbnail */}
        {activeUrl && status !== "running" && (
          <>
            <video
              ref={videoRef}
              src={activeUrl}
              onError={unplayableVideo.onError}
              crossOrigin="anonymous"
              poster={activeThumbnail || undefined}
              className="w-full h-full object-cover rounded-xl cursor-pointer"
              onClick={() => selectNode(id)}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget
                if (v.videoWidth > 0) handleLoadDimensions({ width: v.videoWidth, height: v.videoHeight })
                if (shouldPlay) v.play().catch(() => {})
              }}
              autoPlay={shouldPlay}
              muted
              loop={shouldPlay}
              playsInline
            />
            {unplayableVideo.unplayable && activeUrl && <VideoUnplayableNotice url={activeUrl} />}
            {/* Only a draft-capable model's result can be a draft — no job
                lookup per result for a Wan / Runway / Aleph run. */}
            <SeedanceDraftResultBadge result={activeResult} lookup={isSeedanceDraftCapable(v2vProvider)} />
          </>
        )}

        {/* Empty state */}
        {!activeUrl && status !== "running" && status !== "failed" && (
          <div className="flex items-center justify-center rounded-xl bg-muted/10 text-muted-foreground h-[160px]">
            <Clapperboard className="w-10 h-10" />
          </div>
        )}

        {/* Running state */}
        {status === "running" && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl bg-muted/10 h-[180px]">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress} />
          </div>
        )}

        {/* Failed state */}
        {status === "failed" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl bg-red-500/5 text-red-500 h-[180px]">
            <AlertCircle className="w-6 h-6" />
            {nodeData.errorMessage && (
              <p className="text-[11px] text-center text-red-400 px-2 line-clamp-2">{nodeData.errorMessage}</p>
            )}
          </div>
        )}

        {/* Version badge - top left */}
        {results.length > 1 && (
          <button
            type="button"
            className="absolute top-2 left-2 flex items-center gap-1 px-1.5 py-0.5 bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white text-[11px] rounded-md opacity-0 group-hover/video:opacity-100 transition-opacity"
            onClick={(e) => { e.stopPropagation(); setShowThumbnails(v => !v) }}
          >
            <LayoutGrid className="w-3 h-3" />
            <span>{results.length}</span>
          </button>
        )}

        {/* Delete - top right */}
        {activeUrl && results.length > 0 && (
          <div className="absolute top-2 right-2 opacity-0 group-hover/video:opacity-100 transition-opacity">
            <button
              type="button"
              className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              aria-label={t("node.removeResult")}
              onClick={(e) => { e.stopPropagation(); setDeleteConfirm(activeIndex) }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Bottom left: fullscreen + download */}
        {activeUrl && (
          <div className="absolute bottom-2 left-2 flex gap-1 opacity-0 group-hover/video:opacity-100 transition-opacity">
            <button
              type="button"
              className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              aria-label={t("node.expandPreview")}
              onClick={(e) => { e.stopPropagation(); setPreviewOpen(true) }}
            >
              <Expand className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              aria-label={t("common.download")}
              onClick={(e) => { e.stopPropagation(); downloadVideoFile(activeUrl!) }}
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label={t("cfgshared.copyUrl")}
              className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              onClick={(e) => {
                e.stopPropagation()
                copyToClipboard(activeUrl!, t("node.urlCopied"))
              }}
            >
              <Link className="w-3.5 h-3.5" />
            </button>
            <EditVideoButton onEdit={() => openFreeCut(id, activeUrl!, activeResult?.freecutProjectUrl)} />
          </div>
        )}

        {/* Bottom right: settings */}
        {activeUrl && (
          <div className="absolute bottom-2 right-2 opacity-0 group-hover/video:opacity-100 transition-opacity">
            <button
              type="button"
              aria-label={t("common.settings")}
              className={`w-7 h-7 flex items-center justify-center bg-black/50 hover:bg-black/70 border border-white/10 text-white rounded-full shadow-sm${isSettingsOpen ? " ring-1 ring-white/30" : ""}`}
              onClick={(e) => { e.stopPropagation(); selectNode(isSettingsOpen ? null : id) }}
              title={t("common.settings")}
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </BaseNode>
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="video"          type="target" position={Position.Left}  label="Video"          color={HANDLE_COLORS.video} icon={<Film />}     side="left"  top={HANDLE_TOP.video}  accepts={ACCEPTS_VIDEO} />
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="cinematography" type="target" position={Position.Left}  label="Cinematography" color={HANDLE_COLORS.look} icon={<Aperture />} side="left"  top={HANDLE_TOP.cinematography}  accepts={ACCEPTS_CINEMATOGRAPHY} />
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="prompt"         type="target" position={Position.Left}  label="Prompt"         color={TEXT_HANDLE_COLOR} icon={<Type />}     side="left"  top={HANDLE_TOP.prompt}  accepts={ACCEPTS_PROMPT} />
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="negative"       type="target" position={Position.Left}  label="Negative"       color={HANDLE_COLORS.negative} icon={<Minus />}    side="left"  top={HANDLE_TOP.negative} accepts={ACCEPTS_NEGATIVE} />
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="imageReferences" type="target" position={Position.Left} label="Image Refs"    color={HANDLE_COLORS.imageRef} icon={<Images />}   side="left"  top={HANDLE_TOP.imageReferences} orderMatters accepts={ACCEPTS_IMAGE_REFS} disabled={disabledHandles.has("imageReferences")} />
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="audioReferences" type="target" position={Position.Left} label="Audio Refs"    color={HANDLE_COLORS.audioRef} icon={<Music />}    side="left"  top={HANDLE_TOP.audioReferences} orderMatters accepts={ACCEPTS_AUDIO_REFS} disabled={disabledHandles.has("audioReferences")} />
    <HandleWithPopover nodeId={id} nodeType="video-to-video" handleId="video"          type="source" position={Position.Right} label="Video"          color={HANDLE_COLORS.video} icon={<Film />}     side="right" top="24px" />

    <DeleteConfirmationDialog
      isOpen={deleteConfirm !== null}
      onClose={() => setDeleteConfirm(null)}
      onConfirm={() => {
        if (deleteConfirm !== null) handleDeleteResult(deleteConfirm)
      }}
    />
    {activeUrl && (
      <MediaPreviewModal
        isOpen={previewOpen}
        onClose={() => setPreviewOpen(false)}
        type="video"
        url={activeUrl}
        results={results}
        initialIndex={activeIndex}
        onVideoStateChange={handleVideoStateChange}
        initialVideoPlayState={nodeData.videoPlayState}
        initialPausedAtTime={nodeData.pausedAtTime}
      />
    )}
    </div>
  )
}

export const VideoToVideoNode = memo(VideoToVideoNodeComponent)
