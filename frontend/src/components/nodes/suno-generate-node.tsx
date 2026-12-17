"use client"

import { useT } from "@/lib/i18n"
import { memo, useState, useEffect, useMemo } from "react"
import { Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react"
import { Music, Loader2, AlertCircle, Volume2, Type, LayoutGrid, Sparkles, Mic, Copy, Check } from "lucide-react"
import { SUNO_FIELD_HANDLE_FIELDS } from "@nodaro/shared/nodes"
import { sunoCreditType } from "@nodaro/shared/credits"
import { DEFAULT_SUNO_MODEL } from "@nodaro/shared/models"
import { BaseNode } from "./base-node"
import { NodeJobProgress } from "./node-job-progress"
import { NodeQuickStrip } from "./node-quick-strip"
import { SunoMixPopover } from "./suno-mix-popover"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS, TEXT_HANDLE_COLOR } from "./handle-with-popover"
import { isValidSunoGenerateConnection } from "@/lib/audio-text-handles"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { computeDeleteResultUpdates } from "@/lib/utils"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { AudioResultOverlay } from "./audio-result-overlay"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { SunoFieldEditModal } from "./suno-field-edit-modal"
import { SUNO_FIELD_EDIT_META, type SunoEditField } from "@/components/editor/config-panels/suno-field-editor"
import type { SunoGenerateData } from "@/types/nodes"

/** One compact copyable Suno id line (Task / Track) shown under the result —
 *  downstream nodes (extend / replace / separate / …) take these ids, so the
 *  node surfaces them for manual reuse in a later session. */
function SunoIdRow({ label, value }: { readonly label: string; readonly value: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground font-mono max-w-full"
      title={t("node.sunoIdCopyTitle", { label, value })}
      onClick={(e) => {
        e.stopPropagation()
        void navigator.clipboard.writeText(value)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      }}
    >
      <span className="uppercase tracking-wide text-[11px] shrink-0">{label}</span>
      <span className="truncate">{value}</span>
      {copied ? <Check className="w-3 h-3 shrink-0 text-green-500" /> : <Copy className="w-3 h-3 shrink-0" />}
    </button>
  )
}

const isVisualPicker = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_PROMPT      = (t: string) => isValidSunoGenerateConnection("prompt",      t, isVisualPicker)
const ACCEPTS_AUDIO_STYLE = (t: string) => isValidSunoGenerateConnection("audio-style", t, isVisualPicker)
const ACCEPTS_VOICE       = (t: string) => isValidSunoGenerateConnection("voice",       t, isVisualPicker)
// All five field-* pips are text-only, so they share one predicate.
const ACCEPTS_FIELD       = (t: string) => isValidSunoGenerateConnection("field-style", t, isVisualPicker)

function SunoGenerateNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as SunoGenerateData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  useWorkflowStore((s) => s.runSingleNode)
  const openPromptEditor = useWorkflowStore((s) => s.openPromptEditor)
  const edges = useWorkflowStore((s) => s.edges)
  const updateNodeInternals = useUpdateNodeInternals()

  // The secondary field pips stay hidden
  // behind the `Advanced ▾` toggle so the default node is prompt-only. We
  // auto-reveal them when there's already a reason to: a secondary field has
  // content, OR a field-* pip is wired. `data.advancedOpen` is the explicit
  // user toggle and WINS over the auto-derivation (nullish-coalescing, not OR)
  // — so a user can collapse the section even with content present. This is
  // render-derived (no load effect writing data.advancedOpen, which would
  // dirty the workflow and trigger spurious saves).
  const anySecondaryContent = SUNO_FIELD_HANDLE_FIELDS.some(
    (f) => typeof nodeData[f] === "string" && (nodeData[f] as string).trim().length > 0,
  )
  const anySecondaryWired = edges.some(
    (e) => e.target === id && typeof e.targetHandle === "string" && e.targetHandle.startsWith("field-"),
  )
  const advancedOpen = nodeData.advancedOpen ?? (anySecondaryContent || anySecondaryWired)

  // Per-field "is this exact handle wired?" check. A wired field-* pip stays
  // visible even when Advanced is collapsed (so a live connection is never
  // hidden/orphaned). Used as `advancedOpen || isFieldWired(h.id)` in LOCKSTEP
  // by both the BaseNode `handles` array (sizing) and the HandleWithPopover JSX
  // (the visible pip) so the node is sized for exactly the pips it draws.
  const isFieldWired = (handleId: string) =>
    edges.some((e) => e.target === id && e.targetHandle === handleId)

  // Stable signature of which field-* pips are wired. The rendered handle set
  // depends on this (a wired pip stays shown even when collapsed), so the
  // re-measure effect below must re-run when it changes — e.g. a field-* edge
  // added/removed while Advanced is collapsed (undo/redo/paste), where
  // `advancedOpen` alone wouldn't tick.
  const wiredFieldSig = edges
    .filter((e) => e.target === id && typeof e.targetHandle === "string" && e.targetHandle.startsWith("field-"))
    .map((e) => e.targetHandle)
    .sort()
    .join(",")

  // React Flow v12 doesn't auto-detect added/removed handles — re-measure on
  // toggle so the new pips render measured + connectable (same gotcha as the
  // loop node's dynamic columns).
  useEffect(() => { updateNodeInternals(id) }, [advancedOpen, wiredFieldSig, id, updateNodeInternals])

  const fieldHandleDefs = useMemo(
    () => [
      { id: "field-style",         label: "Style",    accept: ACCEPTS_FIELD },
      { id: "field-lyrics",        label: "Lyrics",   accept: ACCEPTS_FIELD },
      { id: "field-title",         label: "Title",    accept: ACCEPTS_FIELD },
      { id: "field-negativeStyle", label: "Negative style", accept: ACCEPTS_FIELD },
      { id: "field-midiUrl", label: t("audiocfg.midiLink"), accept: ACCEPTS_FIELD },
    ],
    [t],
  )

  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? nodeData.generatedAudioUrl
  // Suno ids for the ACTIVE result (per-result wins so switching tracks shows
  // that track's ids), falling back to the node-level fields the run merges in.
  const sunoTaskId = activeResult?.sunoTaskId ?? (nodeData.sunoTaskId as string | undefined)
  const sunoTrackId = activeResult?.sunoTrackId ?? (nodeData.sunoTrackId as string | undefined)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [editField, setEditField] = useState<SunoEditField | null>(null)
  // Same contract the route reserves with (routes/suno.ts:247-249). No numeric
  // fallback: a hardcoded rate rots (these two were pre-redenomination 13/7 for
  // a 30-credit call), and useModelCredits' default 0 simply hides the badge
  // until the fetch resolves (RunNodeButton gates on credits > 0).
  const credits = useModelCredits(sunoCreditType(nodeData.model, "suno-generate", nodeData.maxMode))

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedAudioUrl"))
  }

  return (
    <div className="relative" style={{ width: 220, overflow: 'visible' }}>
    <EditableNodeLabel
      label={nodeData.label}
      icon={<Music className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<Music className="h-4 w-4" />}
      category="ai"
      credits={credits}
      selected={selected}
      isRunning={status === "running"}
      minHeight={advancedOpen ? 280 : 140}
      hideHeader
      topToolbarContent={
        <NodeQuickStrip nodeId={id} credits={credits} isRunning={status === "running"}>
          <SunoMixPopover nodeId={id} />
        </NodeQuickStrip>
      }
      bottomToolbarContent={
        showThumbnails && results.length > 1 ? (
          <div className="flex gap-2 px-2 py-1.5 bg-black/60 backdrop-blur-sm rounded-xl border border-white/10">
            {results.slice(0, 8).map((r, i) => (
              <button
                key={`${r.jobId}-${i}`}
                type="button"
                aria-label={t("cfgshared.resultN", { n: i + 1 })}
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
        { id: "prompt",      type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
        { id: "audio-style", type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 56px)', left: '-29px' }, external: true },
        { id: "voice",       type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 88px)', left: '-29px' }, external: true },
        // Secondary field pips — continue the 32px pitch above `voice` (88px).
        // Each renders when Advanced is open OR that exact field is wired, so a
        // live connection survives collapse. Per-handle (not one block) so the
        // condition matches the HandleWithPopover JSX below handle-for-handle —
        // this array drives BaseNode's handle-count sizing, the JSX draws the
        // pip, so they must stay in lockstep (guarded by suno-handle-array-parity).
        ...(advancedOpen || isFieldWired("field-style")         ? [{ id: "field-style",         type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 120px)', left: '-29px' }, external: true }] : []),
        ...(advancedOpen || isFieldWired("field-lyrics")        ? [{ id: "field-lyrics",        type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 152px)', left: '-29px' }, external: true }] : []),
        ...(advancedOpen || isFieldWired("field-title")         ? [{ id: "field-title",         type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 184px)', left: '-29px' }, external: true }] : []),
        ...(advancedOpen || isFieldWired("field-negativeStyle") ? [{ id: "field-negativeStyle", type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 216px)', left: '-29px' }, external: true }] : []),
        ...(advancedOpen || isFieldWired("field-midiUrl") ? [{ id: "field-midiUrl", type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 248px)', left: '-29px' }, external: true }] : []),
        { id: "audio",       type: "source", position: Position.Right, customStyle: { top: '24px',              right: '-29px' }, external: true },
      ]}
    >
      <div className="flex flex-col gap-2 p-3" style={{ minHeight: advancedOpen ? 280 : 140 }}>
        {status === "running" && !activeUrl && (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 min-h-[96px] rounded-md bg-muted/30">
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
          <div className="flex-1 flex flex-col items-center justify-center gap-1 min-h-[96px] rounded-md bg-red-500/5 text-red-500 p-2">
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
            <Music className="w-5 h-5" />
          </div>
        )}

        <div className="flex justify-between text-muted-foreground">
          <span className="text-xs">Suno {nodeData.model ?? DEFAULT_SUNO_MODEL}</span>
          {nodeData.title && <span className="text-xs truncate max-w-[120px]">{nodeData.title}</span>}
        </div>

        {(sunoTaskId || sunoTrackId) && (
          <div className="flex flex-col">
            {sunoTaskId && <SunoIdRow label={t("node.sunoTask")} value={sunoTaskId} />}
            {sunoTrackId && <SunoIdRow label={t("node.sunoTrack")} value={sunoTrackId} />}
          </div>
        )}

        <div className="flex items-center gap-3 self-start">
          <button type="button"
            className="text-[11px] text-muted-foreground hover:text-foreground"
            onClick={(e) => { e.stopPropagation(); updateNodeData(id, { advancedOpen: !advancedOpen }) }}>
            {t("utilcfg.modeAdvanced")} {advancedOpen ? "▴" : "▾"}
          </button>
          {/* Edit menu — opens the focused field-edit modal for a chosen
              secondary field. Shown only with Advanced open (the fields it edits
              are the ones revealed there). stopPropagation on trigger + content
              keeps the canvas from selecting/deselecting the node on click. */}
          {advancedOpen && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground" onClick={(e) => e.stopPropagation()}>{t("common.edit")} ▾</button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="node-menu-surface" onClick={(e) => e.stopPropagation()}>
                {/* Prompt is the primary field — it opens the node's prompt-edit
                    surface (openPromptEditor), NOT the secondary field-edit modal.
                    Prepended so it's the first item; the 4 secondary items stay. */}
                <DropdownMenuItem onSelect={() => openPromptEditor(id)}>{t("node.prompt")}</DropdownMenuItem>
                {(["title", "lyrics", "style", "negativeStyle"] as const).map((f) => (
                  <DropdownMenuItem key={f} onSelect={() => setEditField(f)}>{SUNO_FIELD_EDIT_META()[f].shortLabel}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </BaseNode>
    <HandleWithPopover nodeId={id} nodeType="suno-generate" handleId="prompt"      type="target" position={Position.Left}  label="Prompt"      color={TEXT_HANDLE_COLOR} icon={<Type />}     side="left"  top="calc(100% - 24px)" accepts={ACCEPTS_PROMPT} />
    <HandleWithPopover nodeId={id} nodeType="suno-generate" handleId="audio-style" type="target" position={Position.Left}  label="Audio style" color={HANDLE_COLORS.audio} icon={<Sparkles />} side="left"  top="calc(100% - 56px)" accepts={ACCEPTS_AUDIO_STYLE} />
    <HandleWithPopover nodeId={id} nodeType="suno-generate" handleId="voice"       type="target" position={Position.Left}  label="Voice"       color={HANDLE_COLORS.audio} icon={<Mic />}      side="left"  top="calc(100% - 88px)" accepts={ACCEPTS_VOICE} />
    {fieldHandleDefs
      .filter((h) => advancedOpen || isFieldWired(h.id))
      .map((h) => {
        // Offset from the FIXED slot index (indexOf), not the filtered
        // position — a lone wired pip (e.g. field-title at slot 2) keeps its
        // own 184px anchor and lines up with its handles-array entry above.
        const i = fieldHandleDefs.indexOf(h)
        return (
          <HandleWithPopover key={h.id} nodeId={id} nodeType="suno-generate" handleId={h.id} type="target" position={Position.Left}
            label={h.label} color={h.id === "field-negativeStyle" ? HANDLE_COLORS.negative : TEXT_HANDLE_COLOR}
            icon={<Type />} side="left" top={`calc(100% - ${120 + i * 32}px)`} accepts={h.accept} />
        )
      })}
    <HandleWithPopover nodeId={id} nodeType="suno-generate" handleId="audio"       type="source" position={Position.Right} label="Audio"       color={HANDLE_COLORS.audio} icon={<Music />}    side="right" top="24px" />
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
    {/* Mount the field-edit modal ONLY while a field is being edited.
        SunoFieldEditModal calls usePromptEditorRefs unconditionally (an active
        snippet subscription), so an always-mounted modal would put that
        subscription on every Suno node — gate it on editField (C3 review). */}
    {editField && (
      <SunoFieldEditModal nodeId={id} field={editField} onClose={() => setEditField(null)} />
    )}
    </div>
  )
}

export const SunoGenerateNode = memo(SunoGenerateNodeComponent)
