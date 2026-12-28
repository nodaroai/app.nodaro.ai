"use client"

import { useT } from "@/lib/i18n"
import { memo, useState, useEffect } from "react"
import { Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react"
import { Layers, Loader2, AlertCircle, X, Settings, LayoutGrid, Expand, Download, ImageIcon, Link, Pencil, Aperture, Film } from "lucide-react"
import { HandleWithPopover, HANDLE_COLORS } from "./handle-with-popover"
import { isValidModifyImageConnection } from "@/lib/image-producer-handles"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { computeDeleteResultUpdates, copyToClipboard } from "@/lib/utils"
import { NodeJobProgress } from "./node-job-progress"
import { BaseNode } from "./base-node"
import { imageNodeSizing } from "./video-node-defaults"
import { NodeQuickStrip } from "./node-quick-strip"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { CachedImage } from "@/components/ui/cached-image"
import { useFullResolution } from "@/hooks/use-full-resolution"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { useUpstreamImageAspect } from "@/hooks/use-upstream-image-aspect"
import { useImageInputGraph, useWiredImageRefCount } from "@/hooks/use-wired-image-ref-count"
import { useMaskedEditPhoto } from "@/hooks/use-masked-edit-photo"
import { imageDownloadExtension } from "@/lib/image"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { buildCreditModelIdentifier } from "@/components/editor/config-panels/helpers"
import { EditableNodeLabel } from "./editable-node-label"
import { I2I_MASK_SUPPORT } from "@nodaro/shared/models"
import type { ModifyImageData } from "@/types/nodes"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"

const isPickerType = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_IMAGE          = (t: string) => isValidModifyImageConnection("image",          t, isPickerType)
const ACCEPTS_MASK           = (t: string) => isValidModifyImageConnection("mask",           t, isPickerType)
const ACCEPTS_VIDEO_REF      = (t: string) => isValidModifyImageConnection("videoReference", t, isPickerType)
const ACCEPTS_CINEMATOGRAPHY = (t: string) => isValidModifyImageConnection("cinematography", t, isPickerType)

function ModifyImageNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as ModifyImageData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  useWorkflowStore((s) => s.runSingleNode)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const isSettingsOpen = useWorkflowStore((s) => s.selectedNodeId === id)
  const openImageEdit = useWorkflowStore((s) => s.openImageEdit)
  const supportsMask = !!nodeData.provider && nodeData.provider !== "nano-banana-edit" && I2I_MASK_SUPPORT.has(nodeData.provider)
  // supportsMask flips the `mask` handle on/off AND shifts the `cinematography`
  // handle's top by 32px. React Flow caches handle bounds, so without an explicit
  // remeasure an edge on the moved/added handle renders detached until an
  // unrelated interaction (resize/zoom/drag) forces a recompute.
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    updateNodeInternals(id)
  }, [id, supportsMask, updateNodeInternals])
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const rawUrl = activeResult?.url ?? nodeData.generatedImageUrl
  const activeUrl = rawUrl && rawUrl.trim() ? rawUrl : undefined
  const [previewOpen, setPreviewOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [showThumbnails, setShowThumbnails] = useState(false)
  const wiredImageRefs = useWiredImageRefCount(id)
  const imageInputGraph = useImageInputGraph(id, nodeData.provider ?? IMAGE_MODEL_ROLE_DEFAULTS.edit)
  const maskedEditPhoto = useMaskedEditPhoto(id)
  const creditModelId = buildCreditModelIdentifier(
    nodeData.provider ?? IMAGE_MODEL_ROLE_DEFAULTS.edit,
    nodeData as unknown as Record<string, unknown>,
    wiredImageRefs,
    maskedEditPhoto,
    imageInputGraph,
    "modify-image",
  )
  const credits = useModelCredits(creditModelId, 1)
  const useFull = useFullResolution(id)
  const { aspectRatio: imgAspectRatio, onLoadDimensions: handleLoadDimensions } =
    useResultAspectRatio(id, results, activeIndex)
  const upstreamImageAspect = useUpstreamImageAspect(id)

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedImageUrl"))
  }

  return (
    <div className="relative" style={{ width: "100%", height: "100%" }}>
    <EditableNodeLabel
      label={nodeData.label}
      icon={<Layers className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<Layers className="h-4 w-4" />}
      category="ai"
      credits={credits}
      selected={selected}
      isRunning={status === "running"}
      {...imageNodeSizing(imgAspectRatio, upstreamImageAspect)}
      hideHeader
      bottomToolbarContent={
        showThumbnails && results.length > 1 ? (
          <div className="flex gap-2 px-2 py-1.5 bg-black/60 backdrop-blur-sm rounded-xl border border-white/10">
            {results.slice(0, 8).map((r, i) => (
              <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                <button type="button" onClick={(e) => {
                    e.stopPropagation()
                    updateNodeData(id, { activeResultIndex: i, generatedImageUrl: r.url })
                  }} aria-label={t("node.switchToResultN", { n: i + 1 })} className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                  src={r.url}
                  alt={t("node.resultN", { n: i + 1 })}
                  className={`w-16 h-16 object-cover rounded-lg cursor-pointer transition-all ${
                    i === activeIndex ? "ring-2 ring-[#ff0073]" : "opacity-60 hover:opacity-100"
                  }`}
                  thumbnail
                  thumbnailWidth={128}
                /></button>
              </div>
            ))}
          </div>
        ) : undefined
      }
      topToolbarContent={
                  <NodeQuickStrip nodeId={id} credits={credits} isRunning={status === "running"} />
      }
      handles={[
        { id: "image",          type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
        ...(supportsMask ? [{ id: "mask", type: "target" as const, position: Position.Left, customStyle: { top: 'calc(100% - 56px)', left: '-29px' }, external: true }] : []),
        { id: "videoReference", type: "target", position: Position.Left,  customStyle: { top: `calc(100% - ${supportsMask ? 88 : 56}px)`, left: '-29px' }, external: true },
        { id: "cinematography", type: "target", position: Position.Left,  customStyle: { top: `calc(100% - ${supportsMask ? 120 : 88}px)`, left: '-29px' }, external: true },
        { id: "image",          type: "source", position: Position.Right, customStyle: { top: '24px', right: '-29px' }, external: true },
      ]}
    >
      <div className="relative w-full h-full group">
        {/* Image fills entire node */}
        {activeUrl && status !== "running" && (
          <CachedImage
            src={activeUrl}
            alt={t("node.overlayResult")}
            className="w-full h-full object-cover rounded-xl"
            thumbnail={!useFull}
            thumbnailWidth={320}
            onLoadDimensions={handleLoadDimensions}
          />
        )}

        {/* Empty state */}
        {!activeUrl && status !== "running" && status !== "failed" && (
          <div className="flex items-center justify-center rounded-xl bg-muted/10 text-muted-foreground" style={{ minHeight: 180 }}>
            <Layers className="w-10 h-10" />
          </div>
        )}

        {/* Running state */}
        {status === "running" && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl bg-muted/10" style={{ minHeight: 180 }}>
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress} />
          </div>
        )}

        {/* Failed state */}
        {status === "failed" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl bg-red-500/5 text-red-500" style={{ minHeight: 180 }}>
            <AlertCircle className="w-6 h-6" />
            {nodeData.errorMessage && <p className="text-[11px] text-center text-red-400 px-2 line-clamp-2">{nodeData.errorMessage}</p>}
          </div>
        )}

        {/* Top-left: version badge */}
        {results.length > 1 && (
          <button
            type="button"
            className="absolute top-2 left-2 flex items-center gap-1 px-1.5 py-0.5 bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white text-[11px] rounded-md z-10 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.stopPropagation(); setShowThumbnails(v => !v) }}
            title={t("node.showVersions")}
          >
            <LayoutGrid className="w-3 h-3" />
            <span className="text-[11px] font-medium">{results.length}</span>
          </button>
        )}

        {/* Top-right: delete */}
        {activeUrl && (
          <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            {results.length > 0 && (
              <button type="button" aria-label={t("node.removeResult")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
                onClick={(e) => { e.stopPropagation(); setDeleteConfirm(activeIndex) }} title={t("node.deleteThisResult")}>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Bottom-left: edit + fullscreen + download + copy URL */}
        {activeUrl && (
          <div className="absolute bottom-2 left-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button type="button" aria-label={t("node.editImage")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              onClick={(e) => { e.stopPropagation(); openImageEdit(id, activeUrl!, activeResult?.filerobotDesignStateUrl) }} title={t("node.editImage")}>
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button type="button" aria-label={t("node.expandPreview")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              onClick={(e) => { e.stopPropagation(); setPreviewOpen(true) }} title={t("node.fullscreen")}>
              <Expand className="w-3.5 h-3.5" />
            </button>
            <button type="button" aria-label={t("common.download")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              onClick={(e) => { /* download-site: an image result */ e.stopPropagation(); const a = document.createElement('a'); a.href = `/v1/image-proxy?url=${encodeURIComponent(activeUrl!)}&download=1`; a.download = `${nodeData.label || 'image'}.${imageDownloadExtension(activeUrl)}`; a.click() }} title={t("common.download")}>
              <Download className="w-3.5 h-3.5" />
            </button>
            <button type="button" aria-label={t("cfgshared.copyUrl")} className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              onClick={(e) => { e.stopPropagation(); copyToClipboard(activeUrl!, t("node.urlCopied")) }} title={t("cfgshared.copyUrl")}>
              <Link className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Bottom-right: settings */}
        {activeUrl && (
          <div className="absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
            <button type="button" aria-label={t("common.settings")} className={`w-7 h-7 flex items-center justify-center bg-black/50 hover:bg-black/70 border border-white/10 text-white rounded-full shadow-sm${isSettingsOpen ? " ring-1 ring-white/30" : ""}`}
              onClick={(e) => { e.stopPropagation(); selectNode(isSettingsOpen ? null : id) }} title={t("common.settings")}>
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </BaseNode>
    <HandleWithPopover nodeId={id} nodeType="modify-image" handleId="image"          type="target" position={Position.Left}  label="Image"          color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left"  top="calc(100% - 24px)" accepts={ACCEPTS_IMAGE} />
    {supportsMask && (
      <HandleWithPopover nodeId={id} nodeType="modify-image" handleId="mask"         type="target" position={Position.Left}  label="Mask"           color={HANDLE_COLORS.mask} icon={<Layers />}    side="left"  top="calc(100% - 56px)" accepts={ACCEPTS_MASK} />
    )}
    {/* One video the model reads as a reference (Nano Banana 3, decided 2026-12-23); a run that cannot use it is refused before anything is held. */}
    <HandleWithPopover nodeId={id} nodeType="modify-image" handleId="videoReference" type="target" position={Position.Left}  label="Video Reference" color={HANDLE_COLORS.video} icon={<Film />} side="left"  top={`calc(100% - ${supportsMask ? 88 : 56}px)`} accepts={ACCEPTS_VIDEO_REF} />
    <HandleWithPopover nodeId={id} nodeType="modify-image" handleId="cinematography" type="target" position={Position.Left}  label="Cinematography" color={HANDLE_COLORS.look} icon={<Aperture />}  side="left"  top={`calc(100% - ${supportsMask ? 120 : 88}px)`} accepts={ACCEPTS_CINEMATOGRAPHY} />
    <HandleWithPopover nodeId={id} nodeType="modify-image" handleId="image"          type="source" position={Position.Right} label="Image"          color={HANDLE_COLORS.image} icon={<ImageIcon />} side="right" top="24px" />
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
    </div>
  )
}

export const ModifyImageNode = memo(ModifyImageNodeComponent)
