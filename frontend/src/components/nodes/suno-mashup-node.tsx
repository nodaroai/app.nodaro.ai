"use client"

import { useT } from "@/lib/i18n"
import { memo, useEffect, useState } from "react"
import { Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react"
import { Combine, Loader2, AlertCircle, Volume2, LayoutGrid, Music, Merge, Type } from "lucide-react"
import { sunoMashupVocalsOf } from "@nodaro/shared/models"
import { sunoMashupCreditId } from "@nodaro/shared/credits"
import { BaseNode } from "./base-node"
import { NodeJobProgress } from "./node-job-progress"
import { NodeQuickStrip } from "./node-quick-strip"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "./handle-with-popover"
import { isValidSunoMashupConnection } from "@/lib/audio-text-handles"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { computeDeleteResultUpdates } from "@/lib/utils"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { AudioResultOverlay } from "./audio-result-overlay"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import type { SunoMashupData } from "@/types/nodes"

const ACCEPTS_AUDIO1 = (t: string) => isValidSunoMashupConnection("audio1", t)
const ACCEPTS_AUDIO2 = (t: string) => isValidSunoMashupConnection("audio2", t)
const ACCEPTS_LYRICS = (t: string) => isValidSunoMashupConnection("field-lyrics", t)

function SunoMashupNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as SunoMashupData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  useWorkflowStore((s) => s.runSingleNode)
  // The Lyrics pip shows with "My own lyrics", and stays while a text is wired
  // to it (a live connection is never hidden). The handles array and the pip
  // below read the same flag, so the node is sized for what it draws.
  const lyricsWired = useWorkflowStore((s) => s.edges.some((e) => e.target === id && e.targetHandle === "field-lyrics"))
  const showLyricsPip = sunoMashupVocalsOf(nodeData.vocals) === "lyrics" || lyricsWired
  const updateNodeInternals = useUpdateNodeInternals()
  // React Flow v12 does not see an added or removed handle by itself.
  useEffect(() => { updateNodeInternals(id) }, [showLyricsPip, id, updateNodeInternals])
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? nodeData.generatedAudioUrl
  // Priced by its Vocals choice, the row the run is charged.
  const credits = useModelCredits(sunoMashupCreditId(sunoMashupVocalsOf(nodeData.vocals), nodeData.maxMode))
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedAudioUrl"))
  }

  return (
    <div className="relative" style={{ maxWidth: '220px' }}>
    <EditableNodeLabel
      label={nodeData.label}
      icon={<Combine className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<Combine className="h-4 w-4" />}
      category="ai"
      credits={credits}
      selected={selected}
      isRunning={status === "running"}
      hideHeader
      topToolbarContent={
        <NodeQuickStrip nodeId={id} credits={credits} isRunning={status === "running"} />
      }
      bottomToolbarContent={
        showThumbnails && results.length > 1 ? (
          <div className="flex gap-2 px-2 py-1.5 bg-black/60 backdrop-blur-sm rounded-xl border border-white/10">
            {results.slice(0, 8).map((r, i) => (
              <button
                key={`${r.jobId}-${i}`}
                type="button"
                aria-label={t("node.resultN", { n: i + 1 })}
                className={`w-10 h-10 flex items-center justify-center rounded-lg cursor-pointer transition-all ${
                  i === activeIndex
                    ? "ring-2 ring-[#ff0073] bg-[#ff0073]/20"
                    : "opacity-50 hover:opacity-80 bg-white/10"
                }`}
                onClick={(e) => {
                  e.stopPropagation()
                  updateNodeData(id, { activeResultIndex: i, generatedAudioUrl: r.url })
                }}
              >
                <Volume2 className="w-4 h-4 text-white" />
              </button>
            ))}
          </div>
        ) : undefined
      }
      handles={[
        { id: "audio1", type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
        { id: "audio2", type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 56px)', left: '-29px' }, external: true },
        ...(showLyricsPip ? [{ id: "field-lyrics", type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 88px)', left: '-29px' }, external: true }] : []),
        { id: "audio",  type: "source", position: Position.Right, customStyle: { top: '24px',              right: '-29px' }, external: true },
      ]}
    >
      <div className="flex flex-col gap-2 p-3" style={{ minHeight: 180 }}>
        {status === "running" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-2 h-12 rounded-md bg-muted/30">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress} />
          </div>
        )}

        {activeUrl && results.length > 0 && (
          <div className="flex justify-end px-3">
            <button
              type="button"
              className="flex items-center gap-1 px-1.5 py-0.5 bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white text-[11px] rounded-md"
              onClick={(e) => { e.stopPropagation(); setShowThumbnails(v => !v) }}
            >
              <LayoutGrid className="w-3 h-3" />
              <span>{results.length}</span>
            </button>
          </div>
        )}
        {activeUrl && (
          <div className="px-3 py-2">
            <AudioResultOverlay
              url={activeUrl}
              label={nodeData.label}
              hasResults={results.length > 0}
              onExpand={() => setPreviewOpen(true)}
              onDelete={() => setDeleteConfirm(activeIndex)}
            />
          </div>
        )}

        {status === "failed" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-1 h-12 rounded-md bg-red-500/5 text-red-500 p-2">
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
          <div className="flex items-center justify-center rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground" style={{ minHeight: 120, flex: 1 }}>
            <Combine className="w-5 h-5" />
          </div>
        )}

        <span className="text-xs text-muted-foreground">
          {t("node.mashup")}
        </span>
      </div>
    </BaseNode>
    <HandleWithPopover nodeId={id} nodeType="suno-mashup" handleId="audio1" type="target" position={Position.Left}  label={t("node.audio1")} color={HANDLE_COLORS.audio} icon={<Music />} side="left"  top="calc(100% - 24px)" orderMatters accepts={ACCEPTS_AUDIO1} />
    <HandleWithPopover nodeId={id} nodeType="suno-mashup" handleId="audio2" type="target" position={Position.Left}  label={t("node.audio2")} color={HANDLE_COLORS.audio} icon={<Music />} side="left"  top="calc(100% - 56px)" orderMatters accepts={ACCEPTS_AUDIO2} />
    {showLyricsPip && (
      <HandleWithPopover nodeId={id} nodeType="suno-mashup" handleId="field-lyrics" type="target" position={Position.Left} label="Lyrics" color={TEXT_HANDLE_COLOR} icon={<Type />} side="left" top="calc(100% - 88px)" accepts={ACCEPTS_LYRICS} />
    )}
    <HandleWithPopover nodeId={id} nodeType="suno-mashup" handleId="audio"  type="source" position={Position.Right} label="Audio"   color={HANDLE_COLORS.audio} icon={<Merge />} side="right" top="24px" />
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
        type="audio"
        url={activeUrl}
        results={results}
        initialIndex={activeIndex}
      />
    )}
    </div>
  )
}

export const SunoMashupNode = memo(SunoMashupNodeComponent)
