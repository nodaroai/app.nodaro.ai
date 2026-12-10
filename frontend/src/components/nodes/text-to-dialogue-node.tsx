"use client"

import { useT } from "@/lib/i18n"
import { memo, useState } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { Users, Loader2, AlertCircle, Volume2, Type, LayoutGrid, Braces, Music, Image as ImageIcon } from "lucide-react"
import { BaseNode } from "./base-node"
import { NodeJobProgress } from "./node-job-progress"
import { NodeQuickStrip } from "./node-quick-strip"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "./handle-with-popover"
import { isValidTextToDialogueConnection } from "@/lib/audio-text-handles"
import { DATA_HANDLE_COLORS } from "@/lib/data-handles"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { computeDeleteResultUpdates } from "@/lib/utils"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { useSpeechPricing } from "@/ee/hooks/use-speech-pricing"
import { AudioResultOverlay } from "./audio-result-overlay"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import type { TextToDialogueData } from "@/types/nodes"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { SEED_AUDIO_DIALOGUE_ID, SEED_AUDIO_LADDERS, seedAudioCreditId } from "@nodaro/shared/models"

const isVisualPicker = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_PROMPT = (t: string) => isValidTextToDialogueConnection("prompt", t, isVisualPicker)
const ACCEPTS_AUDIO_REFS = (t: string) => isValidTextToDialogueConnection("audioReferences", t, isVisualPicker)
const ACCEPTS_IMAGE_REFS = (t: string) => isValidTextToDialogueConnection("imageReferences", t, isVisualPicker)
/** The row a Seed Audio 1.5 scene holds: 60 seconds (charged for what it delivers). */
const SEED_AUDIO_HOLD_ID = seedAudioCreditId(SEED_AUDIO_DIALOGUE_ID, SEED_AUDIO_LADDERS[SEED_AUDIO_DIALOGUE_ID].defaultSec)

function TextToDialogueNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as TextToDialogueData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  useWorkflowStore((s) => s.runSingleNode)
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? nodeData.generatedAudioUrl
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  // The badge reads the row the run reserves on: the node's model (v3 dialogue
  // when unset) — flat, or by the script's length when the server serves that
  // model's per-100-characters row. A script that arrives at run time shows a
  // range and runs at its ceiling.
  const speechPrice = useSpeechPricing(id, "text-to-dialogue", nodeData as unknown as Record<string, unknown>)
  // Seed Audio 1.5: one prompt for the scene, held at its 60-second row.
  const seedAudio = nodeData.provider === SEED_AUDIO_DIALOGUE_ID
  const seedCredits = useModelCredits(SEED_AUDIO_HOLD_ID, 1)
  const price = seedAudio ? { credits: seedCredits, range: undefined } : speechPrice

  const dialogue = nodeData.dialogue ?? []
  const uniqueVoices = new Set(dialogue.map((l) => l.voice))
  const summary = seedAudio ? "Seed Audio 1.5" : `${t(dialogue.length === 1 ? "node.lineCountOne" : "node.lineCountMany", { n: dialogue.length })}${t("common.listComma")}${t(uniqueVoices.size === 1 ? "node.speakerCountOne" : "node.speakerCountMany", { n: uniqueVoices.size })}`

  function handleDeleteResult(indexToDelete: number) {
    const updates = computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedAudioUrl")
    // Keep the bare json field (the json handle's) in step with the new active result, as the url is.
    const nextResults = updates.generatedResults as typeof results
    const nextActive = updates.activeResultIndex as number
    updates.generatedJson = nextResults[nextActive]?.transcript
    updateNodeData(id, updates)
  }

  return (
    <div className="relative" style={{ maxWidth: '220px' }}>
    {/* Floating label above node */}
    <EditableNodeLabel
      label={nodeData.label}
      icon={<Users className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<Users className="h-4 w-4" />}
      category="ai"
      credits={price.range ? undefined : price.credits}
      creditsRange={price.range}
      selected={selected}
      isRunning={status === "running"}
      hideHeader
      topToolbarContent={
                  <NodeQuickStrip nodeId={id} credits={price.range?.max ?? price.credits} isRunning={status === "running"} />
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
                  updateNodeData(id, { activeResultIndex: i, generatedAudioUrl: r.url, generatedJson: r.transcript })
                }}
              >
                <Volume2 className="w-4 h-4 text-white" />
              </button>
            ))}
          </div>
        ) : undefined
      }
      handles={[
        { id: "prompt", type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
        { id: "audioReferences", type: "target", position: Position.Left, customStyle: { top: 'calc(100% - 64px)', left: '-29px' }, external: true },
        { id: "imageReferences", type: "target", position: Position.Left, customStyle: { top: 'calc(100% - 92px)', left: '-29px' }, external: true },
        { id: "audio",  type: "source", position: Position.Right, customStyle: { top: '24px',              right: '-29px' }, external: true },
        { id: "json",   type: "source", position: Position.Right, customStyle: { top: '52px',              right: '-29px' }, external: true },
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
            <button type="button"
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
            <Users className="w-5 h-5" />
          </div>
        )}

        <div className="flex justify-between text-muted-foreground">
          <span>{summary}</span>
        </div>
      </div>
    </BaseNode>
    <HandleWithPopover nodeId={id} nodeType="text-to-dialogue" handleId="prompt" type="target" position={Position.Left}  label="Prompt" color={TEXT_HANDLE_COLOR} icon={<Type />}  side="left"  top="calc(100% - 24px)" accepts={ACCEPTS_PROMPT} />
    {/* Seed Audio 1.5 only: up to 6 reference voices OR one scene image (never both); the dialogue models take neither. */}
    <HandleWithPopover nodeId={id} nodeType="text-to-dialogue" handleId="audioReferences" type="target" position={Position.Left} label="Audio Refs" color={HANDLE_COLORS.audioRef} icon={<Music />} side="left" top="calc(100% - 64px)" orderMatters accepts={ACCEPTS_AUDIO_REFS} disabled={!seedAudio} />
    <HandleWithPopover nodeId={id} nodeType="text-to-dialogue" handleId="imageReferences" type="target" position={Position.Left} label="Scene Image" color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top="calc(100% - 92px)" accepts={ACCEPTS_IMAGE_REFS} disabled={!seedAudio} />
    <HandleWithPopover nodeId={id} nodeType="text-to-dialogue" handleId="audio"  type="source" position={Position.Right} label="Audio"  color={HANDLE_COLORS.audio} icon={<Users />} side="right" top="24px" />
    <HandleWithPopover nodeId={id} nodeType="text-to-dialogue" handleId="json"   type="source" position={Position.Right} label={t("audiocfg.transcript")} color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="right" top="52px" />
    <DeleteConfirmationDialog
      isOpen={deleteConfirm !== null}
      onClose={() => setDeleteConfirm(null)}
      onConfirm={() => {
        if (deleteConfirm !== null) handleDeleteResult(deleteConfirm)
      }}
    />
    {activeUrl && (
      <MediaPreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} type="audio" url={activeUrl} results={results} initialIndex={activeIndex} />
    )}
    </div>
  )
}

export const TextToDialogueNode = memo(TextToDialogueNodeComponent)
