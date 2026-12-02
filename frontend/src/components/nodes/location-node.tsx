"use client"

import { imageDownloadExtension } from "@/lib/image"
import { useT, type MessageKey } from "@/lib/i18n"
import { memo, useState } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { MapPin, Loader2, AlertCircle, X, ImageIcon, Maximize2, Type, Download, Link, Pencil, Aperture } from "lucide-react"
import { BaseNode } from "./base-node"
import { RunNodeButton } from "./run-node-button"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS } from "./handle-with-popover"
import { isValidLocationConnection } from "@/lib/identity-handles"
import { VISUAL_PARAMETER_PICKER_NODE_TYPES } from "@/lib/parameter-picker-types"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useLocationDataSubscription } from "@/hooks/use-location-data-subscription"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { CachedImage } from "@/components/ui/cached-image"
import { useFullResolution } from "@/hooks/use-full-resolution"
import { SaveToLibraryButton } from "@/components/editor/save-to-library-button"
import { AssetPickerNodeButton } from "@/components/editor/asset-picker/asset-picker-node-button"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { NodeJobProgress } from "./node-job-progress"
import { PipelineStateOverlay } from "./pipeline-state-overlay"
import { computeDeleteResultUpdates, copyToClipboard } from "@/lib/utils"
import type { LocationNodeData } from "@/types/nodes"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"

const isPickerType = (s: string) => VISUAL_PARAMETER_PICKER_NODE_TYPES.has(s)
const ACCEPTS_PROMPT         = (t: string) => isValidLocationConnection("in",             t, isPickerType)
const ACCEPTS_CINEMATOGRAPHY = (t: string) => isValidLocationConnection("cinematography", t, isPickerType)

/** Same keys the entity config panel's style select reads. */
const STYLE_LABEL_KEYS: Record<string, MessageKey> = {
  realistic: "imgcfg.styleRealistic",
  anime: "cfgext.entStyleAnime",
  "3d-pixar": "cfgext.entStyle3dPixar",
  illustration: "cfgext.entStyleIllustration",
}

const CATEGORY_LABEL_KEYS: Record<string, MessageKey> = {
  indoor: "node.locCatIndoor",
  outdoor: "node.locCatOutdoor",
  urban: "node.locCatUrban",
  nature: "entity.objCatNature",
  fantasy: "node.locCatFantasy",
  "sci-fi": "node.locCatSciFi",
  historical: "node.locCatHistorical",
  futuristic: "node.locCatFuturistic",
  other: "cat.other",
}

function LocationNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as LocationNodeData
  const credits = useModelCredits((nodeData.provider as string | undefined) ?? IMAGE_MODEL_ROLE_DEFAULTS.character, 2)
  const useFull = useFullResolution(id)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const openImageEdit = useWorkflowStore((s) => s.openImageEdit)
  const setLocationStudioNodeId = useWorkflowStore((s) => s.setLocationStudioNodeId)
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  // Per-canvas-node thumbnail override (mirrors character-node.tsx). A
  // Studio-selected default asset or a generated reference sheet wins over the
  // active result, falling back to `sourceImageUrl`.
  const activeUrl = nodeData.defaultAssetUrl || activeResult?.url || nodeData.sourceImageUrl
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)

  const counts = {
    timeOfDay: (nodeData.timeOfDay ?? []).length,
    weather: (nodeData.weather ?? []).length,
    seasons: (nodeData.seasons ?? []).length,
    angles: (nodeData.angles ?? []).length,
    lighting: (nodeData.lighting ?? []).length,
    atmosphereMotions: (nodeData.atmosphereMotions ?? []).length,
  }
  const anyAssetRunning =
    nodeData.timeOfDayStatus === "running" ||
    nodeData.weatherStatus === "running" ||
    nodeData.seasonsStatus === "running" ||
    nodeData.anglesStatus === "running" ||
    nodeData.lightingStatus === "running" ||
    nodeData.atmosphereStatus === "running"

  // Background polling while the studio is closed — keeps badge counts +
  // running-status fields in sync with worker-appended assets. Self-throttling
  // (only polls when anyAssetRunning) and self-stopping (clears running
  // status when no matching pendingJobs remain). See the hook for details.
  useLocationDataSubscription({
    nodeId: id,
    locationDbId: nodeData.locationDbId || undefined,
    anyAssetRunning,
    currentNodeData: nodeData,
  })

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete))
  }

  return (
    <div className="relative animate-fade-in-scale" style={{ maxWidth: '220px' }}>
    <PipelineStateOverlay
      state={nodeData.pipeline_state}
      isStale={nodeData.is_stale}
    />
    <EditableNodeLabel
      label={nodeData.label}
      icon={<MapPin className="w-3.5 h-3.5" />}
      onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
    />
    <BaseNode
      id={id}
      label={nodeData.label}
      icon={<MapPin className="h-4 w-4" />}
      category="location"
      credits={credits}
      selected={selected}
      isRunning={status === "running" || anyAssetRunning}
      hideHeader
      topToolbarContent={
                  <RunNodeButton nodeId={id} credits={credits} isRunning={status === "running"} onRun={(nid) => runSingleNode?.(nid)} />
      }
      handles={[
        { id: "in",             type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
        { id: "cinematography", type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 56px)', left: '-29px' }, external: true },
        { id: "locationRef",    type: "source", position: Position.Right, customStyle: { top: '24px',              right: '-29px' }, external: true },
        { id: "image",          type: "source", position: Position.Right, customStyle: { top: '56px',              right: '-29px' }, external: true },
      ]}
    >
      <div className="flex flex-col gap-1.5">
        {/* Location name */}
        {nodeData.locationName && (
          <div className="text-xs font-medium truncate">
            {nodeData.locationName}
          </div>
        )}

        {/* Image preview / status */}
        {status === "running" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-2 h-24 rounded-md bg-muted/30">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            <NodeJobProgress progress={nodeData.currentJobProgress} />
          </div>
        )}

        {activeUrl && (
          <div className="relative group">
            <div className="w-full aspect-square rounded-md overflow-hidden bg-muted/30">
              {status === "running" && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/50 rounded-md z-10">
                  <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
                </div>
              )}
              <button type="button" onClick={(e) => {
                  e.stopPropagation()
                  setLightboxSrc(activeUrl)
                }} aria-label={t("common.preview")} className="block w-full h-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                src={activeUrl}
                alt={nodeData.locationName || t("assetlib.typeLocation")}
                className="w-full h-full object-cover cursor-pointer"
                thumbnail={!useFull}
                thumbnailWidth={320}
              /></button>
            </div>
            {/* Save to library button */}
            <div className="absolute bottom-1 left-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <SaveToLibraryButton url={activeUrl} type="image" />
            </div>
            {/* Edit image button */}
            <button
              type="button"
              aria-label={t("node.editImage")}
              className="absolute bottom-1 right-[73px] w-5 h-5 flex items-center justify-center bg-black/50 hover:bg-black/70 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={(e) => {
                e.stopPropagation()
                openImageEdit(id, activeUrl!, activeResult?.filerobotDesignStateUrl)
              }}
              title={t("node.editImage")}
            >
              <Pencil className="w-3 h-3" />
            </button>
            {/* Download button */}
            <button
              type="button"
              aria-label={t("node.downloadImage")}
              className="absolute bottom-1 right-[49px] w-5 h-5 flex items-center justify-center bg-black/50 hover:bg-black/70 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={(e) => {
                e.stopPropagation()
                const a = document.createElement('a')
                // download-site: an image result
                a.href = `/v1/image-proxy?url=${encodeURIComponent(activeUrl ?? '')}&download=1`
                a.download = `${nodeData.label || 'image'}.${imageDownloadExtension(activeUrl)}`
                a.click()
              }}
              title={t("common.download")}
            >
              <Download className="w-3 h-3" />
            </button>
            {/* Copy URL button */}
            <button
              type="button"
              aria-label={t("cfgshared.copyUrl")}
              className="absolute bottom-1 right-[25px] w-5 h-5 flex items-center justify-center bg-black/50 hover:bg-black/70 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={(e) => {
                e.stopPropagation()
                copyToClipboard(activeUrl ?? '', t("node.urlCopied"))
              }}
              title={t("cfgshared.copyUrl")}
            >
              <Link className="w-3 h-3" />
            </button>
            {/* Enlarge button */}
            <button
              type="button"
              className="absolute bottom-1 right-1 w-5 h-5 flex items-center justify-center bg-black/50 hover:bg-black/70 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={(e) => {
                e.stopPropagation()
                setLightboxSrc(activeUrl)
              }}
              title={t("common.enlarge")}
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            {results.length > 0 && (
              <button
                type="button"
                aria-label={t("common.remove")} className="absolute -top-1 -right-1 w-6 h-6 flex items-center justify-center bg-red-500/80 hover:bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={(e) => {
                  e.stopPropagation()
                  setDeleteConfirm(activeIndex)
                }}
                title={t("node.deleteThisResult")}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {status === "failed" && !activeUrl && (
          <div className="flex flex-col items-center justify-center gap-1 h-16 rounded-md bg-red-500/5 text-red-500 p-2">
            <div className="flex items-center gap-1.5">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span className="text-xs font-medium">{t("node.failed")}</span>
            </div>
            {nodeData.errorMessage && (
              <p className="text-[11px] text-center text-red-400 line-clamp-1" title={nodeData.errorMessage}>
                {nodeData.errorMessage}
              </p>
            )}
          </div>
        )}

        {status !== "running" && !activeUrl && status !== "failed" && (
          <div className="flex items-center justify-center h-16 rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground">
            <ImageIcon className="w-5 h-5" />
          </div>
        )}

        {/* Version history thumbnails */}
        {results.length > 1 && (
          <div className="flex gap-1 overflow-x-auto">
            {results.slice(0, 5).map((r, i) => (
              <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                <button
                  type="button"
                  className={`w-8 h-8 rounded overflow-hidden cursor-pointer transition-opacity ${
                    i === activeIndex
                      ? "opacity-100 ring-2 ring-primary"
                      : "opacity-50 hover:opacity-80"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateNodeData(id, { activeResultIndex: i })
                  }}
                >
                  <CachedImage src={r.url} alt={`v${i + 1}`} className="w-full h-full object-cover" thumbnail thumbnailWidth={80} />
                </button>
                <button
                  type="button"
                  aria-label={t("common.remove")} className="absolute -top-1 -right-1 w-4 h-4 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity"
                  onClick={(e) => {
                    e.stopPropagation()
                    setDeleteConfirm(i)
                  }}
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Compact 6-bucket asset grid (5 image buckets + 1 video bucket for atmosphere motions) */}
        <div className="grid grid-cols-6 gap-1 text-[11px]">
          <AssetBadge icon="🌅" label={t("node.assetBadgeTod")} count={counts.timeOfDay} status={nodeData.timeOfDayStatus ?? "idle"} />
          <AssetBadge icon="🌧" label={t("node.assetBadgeWeather")} count={counts.weather} status={nodeData.weatherStatus ?? "idle"} />
          <AssetBadge icon="🍁" label={t("node.assetBadgeSeasons")} count={counts.seasons} status={nodeData.seasonsStatus ?? "idle"} />
          <AssetBadge icon="📐" label={t("node.assetBadgeAngles")} count={counts.angles} status={nodeData.anglesStatus ?? "idle"} />
          <AssetBadge icon="💡" label={t("paramcfg.lighting")} count={counts.lighting} status={nodeData.lightingStatus ?? "idle"} />
          <AssetBadge icon="🎬" label={t("field.motion")} count={counts.atmosphereMotions} status={nodeData.atmosphereStatus ?? "idle"} variant="video" />
        </div>

        {/* Choose existing / replace from library or gallery */}
        <AssetPickerNodeButton kind="location" nodeId={id} currentDbId={nodeData.locationDbId || null} />

        {/* Open Studio button */}
        <button
          type="button"
          aria-label={t("cfgext.entOpenLocationStudio")}
          className="w-full flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#0e3a4a] border border-[#22D3EE44] text-[#67e8f9] rounded hover:bg-[#114b5f] transition-colors"
          onClick={(e) => {
            e.stopPropagation()
            setLocationStudioNodeId(id)
          }}
        >
          <span>⬡</span>
          <span>{t("node.openStudio")}</span>
        </button>

        {/* Metadata */}
        <div className="flex justify-between text-muted-foreground text-[11px]">
          <span>{nodeData.style in STYLE_LABEL_KEYS ? t(STYLE_LABEL_KEYS[nodeData.style]) : nodeData.style}</span>
          <span>{nodeData.category in CATEGORY_LABEL_KEYS ? t(CATEGORY_LABEL_KEYS[nodeData.category]) : nodeData.category}</span>
        </div>
      </div>
    </BaseNode>

    <HandleWithPopover nodeId={id} nodeType="location" handleId="in"             type="target" position={Position.Left}  label="Prompt"         color={HANDLE_COLORS.text} icon={<Type />}     side="left"  top="calc(100% - 24px)" accepts={ACCEPTS_PROMPT} />
    <HandleWithPopover nodeId={id} nodeType="location" handleId="cinematography" type="target" position={Position.Left}  label="Cinematography" color={HANDLE_COLORS.look} icon={<Aperture />} side="left"  top="calc(100% - 56px)" accepts={ACCEPTS_CINEMATOGRAPHY} />
    <HandleWithPopover nodeId={id} nodeType="location" handleId="locationRef"    type="source" position={Position.Right} label="Location"       color={HANDLE_COLORS.image} icon={<MapPin />}   side="right" top="24px" />
    <HandleWithPopover nodeId={id} nodeType="location" handleId="image"          type="source" position={Position.Right} label="Image"          color={HANDLE_COLORS.image} icon={<ImageIcon />} side="right" top="56px" />

    <DeleteConfirmationDialog
      isOpen={deleteConfirm !== null}
      onClose={() => setDeleteConfirm(null)}
      onConfirm={() => {
        if (deleteConfirm !== null) handleDeleteResult(deleteConfirm)
      }}
    />

    <ImageLightbox
      src={lightboxSrc}
      alt={nodeData.locationName || t("assetlib.typeLocation")}
      onClose={() => setLightboxSrc(null)}
    />
    </div>
  )
}

function AssetBadge({
  icon,
  label,
  count,
  status,
  variant = "image",
}: {
  readonly icon: string
  readonly label: string
  readonly count: number
  readonly status: string
  readonly variant?: "image" | "video"
}) {
  const t = useT()
  if (status === "running") {
    return (
      <span
        title={t("node.labelGenerating", { label })}
        className="flex flex-col items-center gap-0 px-0.5 py-0.5 rounded bg-muted/40"
      >
        <Loader2 className="w-2.5 h-2.5 animate-spin" />
        <span className="text-[11px] text-muted-foreground">{label}</span>
      </span>
    )
  }
  const hasItems = count > 0
  const display = count > 99 ? "99+" : String(count)
  // Image buckets use cyan (matching the location node accent); video buckets
  // use amber to visually distinguish motion clips from still images.
  const filledClass = variant === "video" ? "bg-amber-500/10 text-amber-600" : "bg-cyan-500/10 text-cyan-600"
  return (
    <span
      title={`${label}${hasItems ? ` — ${count}` : ""}`}
      className={`flex flex-col items-center gap-0 px-0.5 py-0.5 rounded ${
        hasItems ? filledClass : "bg-muted/30 text-muted-foreground"
      }`}
    >
      <span className="leading-none">{icon}</span>
      <span className="text-[11px] leading-tight">{hasItems ? `${label} ${display}` : label}</span>
    </span>
  )
}

export const LocationNode = memo(LocationNodeComponent)
