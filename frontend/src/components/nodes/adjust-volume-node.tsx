"use client"

import { useT } from "@/lib/i18n"
import { memo, useEffect, useState } from "react"
import { Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react"
import { Volume1, Loader2, AlertCircle, X, AudioLines, Video, Film } from "lucide-react"
import { BaseNode } from "./base-node"
import { NodeJobProgress } from "./node-job-progress"
import { RunNodeButton } from "./run-node-button"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover } from "./handle-with-popover"
import { ACCEPTS_MEDIA, FFMPEG_COLORS } from "@/lib/ffmpeg-handles"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { computeDeleteResultUpdates } from "@/lib/utils"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { AudioResultOverlay } from "./audio-result-overlay"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import type { AdjustVolumeData } from "@/types/nodes"

function AdjustVolumeNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as AdjustVolumeData
  // The id its route reserves (its own row), not the generic "ffmpeg" one.
  const credits = useModelCredits("adjust-volume", 10)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const isVideoOutput = nodeData.lastInputType === "video"
  const activeUrl = activeResult?.url ?? (isVideoOutput ? nodeData.generatedVideoUrl : nodeData.generatedAudioUrl)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, isVideoOutput ? "generatedVideoUrl" : "generatedAudioUrl"))
  }

  // Output handle label adapts to what was last produced
  const outputLabel = isVideoOutput ? "Video" : "Audio"
  const outputHandleId = isVideoOutput ? "video-out" : "audio-out"

  // When lastInputType flips between audio↔video, the source pip's
  // HandleWithPopover unmounts (with the old id) and a new one mounts
  // (with the new id). React Flow caches handle bounds — without this
  // ping it doesn't re-measure on the swap, leaving downstream edges
  // anchored to the OLD handle position. The deps include outputHandleId
  // so the call only fires on actual id transitions.
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    updateNodeInternals(id)
  }, [id, outputHandleId, updateNodeInternals])

  return (
    <div className="relative" style={{ maxWidth: '220px' }}>
    <EditableNodeLabel label={nodeData.label} icon={<Volume1 className="w-3.5 h-3.5" />} onSave={(newLabel) => updateNodeData(id, { label: newLabel })} />
    <BaseNode id={id} label={nodeData.label} icon={<Volume1 className="h-4 w-4" />} category="processing" credits={credits} selected={selected} isRunning={status === "running"} hideHeader minWidth={220}
      topToolbarContent={(<RunNodeButton nodeId={id} credits={credits} isRunning={status === "running"} onRun={(nid) => runSingleNode?.(nid)} />)}
      handles={[
        { id: "in", type: "target", position: Position.Left, label: "Input", external: true, customStyle: { top: 'calc(100% - 24px)', left: '-29px' } },
        { id: outputHandleId, type: "source", position: Position.Right, label: outputLabel, external: true, customStyle: { top: '24px', right: '-29px' } },
      ]}
    >
      <div className="flex flex-col gap-1">
        {status === "running" && (
          <div className="flex flex-col items-center justify-center gap-2 h-16 rounded-md bg-muted/30"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress} /></div>
        )}
        {status !== "running" && activeUrl && isVideoOutput && (
          <div className="relative group">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption -- the volume-adjusted video of the user's media; no captions exist for it */}
            <video src={activeUrl} crossOrigin="anonymous" controls className="w-full rounded-md max-h-28 object-contain bg-black" />
            {results.length > 0 && (
              <button type="button" aria-label={t("common.remove")} className="absolute top-1 right-1 w-6 h-6 flex items-center justify-center bg-red-500/80 hover:bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => { e.stopPropagation(); setDeleteConfirm(activeIndex) }}><X className="w-3 h-3" /></button>
            )}
          </div>
        )}
        {status !== "running" && activeUrl && !isVideoOutput && (
          <AudioResultOverlay
            url={activeUrl}
            label={nodeData.label}
            hasResults={results.length > 0}
            onExpand={() => setPreviewOpen(true)}
            onDelete={() => setDeleteConfirm(activeIndex)}
          />
        )}
        {status === "failed" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-1 h-16 rounded-md bg-red-500/5 text-red-500 p-2">
            <div className="flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-medium">{t("node.failed")}</span>
            </div>
            {nodeData.errorMessage && (
              <p className="text-[11px] text-center text-red-400 line-clamp-1" title={nodeData.errorMessage}>
                {nodeData.errorMessage}
              </p>
            )}
          </div>
        )}
        {status !== "running" && !activeUrl && status !== "failed" && (
          <div className="flex items-center justify-center h-16 rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground"><Volume1 className="w-5 h-5" /></div>
        )}
        {results.length > 1 && (
          <div className="flex gap-1 overflow-x-auto">
            {results.slice(0, 5).map((r, i) => (
              <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                <div role="button" aria-label={t("node.playAudioResult")} tabIndex={0} className={`w-10 h-10 flex items-center justify-center rounded cursor-pointer transition-opacity bg-muted ${i === activeIndex ? "opacity-100 ring-2 ring-primary" : "opacity-50 hover:opacity-80"}`} onClick={(e) => {
                  e.stopPropagation()
                  const urlUpdate = isVideoOutput
                    ? { generatedVideoUrl: r.url }
                    : { generatedAudioUrl: r.url }
                  updateNodeData(id, { activeResultIndex: i, ...urlUpdate })
                }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); const urlUpdate = isVideoOutput ? { generatedVideoUrl: r.url } : { generatedAudioUrl: r.url }; updateNodeData(id, { activeResultIndex: i, ...urlUpdate }) } }}>
                  {isVideoOutput ? <Video className="w-4 h-4" /> : <AudioLines className="w-4 h-4" />}
                </div>
                <button type="button" aria-label={t("common.remove")} className="absolute -top-1 -right-1 w-4 h-4 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity" onClick={(e) => { e.stopPropagation(); setDeleteConfirm(i) }}><X className="w-2.5 h-2.5" /></button>
              </div>
            ))}
          </div>
        )}
        <p className="text-muted-foreground">{nodeData.volume}%{nodeData.normalize ? `${t("common.fragmentGap")}${t("node.normalized")}` : ""}</p>
      </div>
    </BaseNode>
    <HandleWithPopover nodeId={id} nodeType="adjust-volume" handleId="in" type="target" position={Position.Left} label="Media" color={FFMPEG_COLORS.media} icon={<AudioLines />} side="left" top="calc(100% - 24px)" accepts={ACCEPTS_MEDIA} />
    {isVideoOutput ? (
      <HandleWithPopover nodeId={id} nodeType="adjust-volume" handleId="video-out" type="source" position={Position.Right} label="Video" color={FFMPEG_COLORS.video} icon={<Film />}       side="right" top="24px" />
    ) : (
      <HandleWithPopover nodeId={id} nodeType="adjust-volume" handleId="audio-out" type="source" position={Position.Right} label="Audio" color={FFMPEG_COLORS.audio} icon={<AudioLines />} side="right" top="24px" />
    )}
    <DeleteConfirmationDialog isOpen={deleteConfirm !== null} onClose={() => setDeleteConfirm(null)} onConfirm={() => { if (deleteConfirm !== null) handleDeleteResult(deleteConfirm) }} />
    {activeUrl && !isVideoOutput && (
      <MediaPreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} type="audio" url={activeUrl} results={results} initialIndex={activeIndex} />
    )}
    </div>
  )
}

export const AdjustVolumeNode = memo(AdjustVolumeNodeComponent)
