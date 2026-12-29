import { memo, useMemo, useState } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { AlertCircle, Braces, Combine, Expand, Image as ImageIcon, Loader2, RotateCcw, X } from "lucide-react"
import { layerMergeFileBox, layerMergePlacement, layerMergePlan, layerMergeRunSettings, type LayerMergeLayer } from "@nodaro/render-rules"
import { BaseNode } from "@/components/nodes/base-node"
import { EditableNodeLabel } from "@/components/nodes/editable-node-label"
import { HandleWithPopover, HANDLE_COLORS } from "@/components/nodes/handle-with-popover"
import { NodeJobProgress } from "@/components/nodes/node-job-progress"
import { RunNodeButton } from "@/components/nodes/run-node-button"
import { useUnitNodeKit } from "@/components/nodes/use-unit-node-kit"
import { useUnitUpstreamOutput } from "@/components/nodes/use-unit-upstream-output"
import { imageNodeSizing } from "@/components/nodes/video-node-defaults"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { CachedImage } from "@/components/ui/cached-image"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { useUpstreamImageAspect } from "@/hooks/use-upstream-image-aspect"
import { DATA_HANDLE_COLORS } from "@/lib/data-handles"
import { unitInputConnectionAccepted } from "@/lib/ffmpeg-handles"
import { useT } from "@/lib/i18n"
import { computeDeleteResultUpdates } from "@/lib/utils"
import type { UnitNodeComponent } from "../kit"
import { useRunCredits } from "./config"
import { definition } from "./definition.generated"
import type { MergeLayersData } from "./types"

// The pip glow follows the manifest's declared inputs — the same rule the canvas
// and the add-node popup judge a wire into them by (unit-connections.ts).
const ACCEPTS_BASE = (t: string) => unitInputConnectionAccepted(definition, "base", t)
const ACCEPTS_LAYER_DATA = (t: string) => unitInputConnectionAccepted(definition, "layerData", t)

/** The most layers the card's own preview stacks; a run draws every one. */
const PREVIEW_MAX_LAYERS = 24

/**
 * The layers a run with these wires would draw, bottom to top (the shared
 * plan); none while the base or the layer data is missing or is refused.
 */
export function previewLayers(baseUrl: string | undefined, layerData: string | undefined, data: Readonly<Record<string, unknown>>): readonly LayerMergeLayer[] {
  if (!baseUrl || !layerData) return []
  const plan = layerMergePlan({ baseUrl, layerData, layersToMerge: layerMergeRunSettings(data).layersToMerge })
  return "layers" in plan ? plan.layers : []
}

/** A layer's box as CSS percentages of the base, by the rule the run places it with (a fitted layer's whole file, by its fit); null when no part of it is on the base. */
export function previewBox(layer: LayerMergeLayer, base: { readonly w: number; readonly h: number }): { left: string; top: string; width: string; height: string } | null {
  const rect = layerMergePlacement(layer, base)
  if (!rect) return null
  const pct = (v: number, of: number) => `${(v / of) * 100}%`
  // A fitted layer that draws a part of its file: the whole file goes where that part lands in the layer's box (the preview clips the rest).
  const file = layer.sourceNormalized ? layerMergeFileBox(layer) : undefined
  if (file) return { left: pct(file.x1, 1000), top: pct(file.y1, 1000), width: pct(file.x2 - file.x1, 1000), height: pct(file.y2 - file.y1, 1000) }
  return { left: pct(rect.left, base.w), top: pct(rect.top, base.h), width: pct(rect.width, base.w), height: pct(rect.height, base.h) }
}

/** The preview's pictures are small renditions: the card is a few hundred pixels wide. */
const PREVIEW_WIDTH = 480

/**
 * Whether a preview must load the base at its own pixel size: some layer is
 * placed by a pixel box alone, which is measured on the base as it was sent.
 * A box in shares of the base (what a split gives) needs only the base's shape.
 */
export function previewNeedsBasePixels(layers: readonly LayerMergeLayer[]): boolean {
  return layers.some((layer) => layer.box !== undefined && layer.boxNormalized === undefined)
}

/**
 * The merge as the wires stand, before a run: the base with each layer over it
 * at its box, in stacking order. The browser draws it; the run draws the file.
 * Every picture loads through the shared image component (no referrer to an
 * outside host, the proxy where a host refuses the browser), as a small
 * rendition where the storage offers one.
 */
function MergePreview({ baseUrl, layers, alt }: { readonly baseUrl: string; readonly layers: readonly LayerMergeLayer[]; readonly alt: string }) {
  const [base, setBase] = useState<{ w: number; h: number } | null>(null)
  const shown = layers.slice(0, PREVIEW_MAX_LAYERS)
  const size = previewNeedsBasePixels(shown) ? { raw: true } : { thumbnail: true, thumbnailWidth: PREVIEW_WIDTH }
  return (
    <div className="relative w-full overflow-hidden rounded-xl" data-testid="merge-layers-preview">
      <CachedImage src={baseUrl} alt={alt} className="block w-full h-auto" draggable={false} {...size}
        onLoadDimensions={({ width, height }) => setBase({ w: width || 1, h: height || 1 })} />
      {base && shown.map((layer) => {
        const box = previewBox(layer, base)
        return box
          ? <CachedImage key={`${layer.position}-${layer.url}`} src={layer.url} alt="" aria-hidden draggable={false} thumbnail thumbnailWidth={PREVIEW_WIDTH} className="absolute max-w-none" style={box} />
          : null
      })}
    </div>
  )
}

function MergeLayersNode({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as MergeLayersData
  // The workflow store's services, bound to this node (the unit kit — a unit never imports the store).
  const kit = useUnitNodeKit(id)
  const { updateNodeData } = kit
  const credits = useRunCredits()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)

  const status = nodeData.executionStatus ?? "idle"
  const isRunning = status === "running"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const rawUrl = activeResult?.url ?? nodeData.generatedImageUrl
  const activeUrl = rawUrl && rawUrl.trim() ? rawUrl : undefined
  const { aspectRatio: resultAspect, onLoadDimensions } = useResultAspectRatio(id, results, activeIndex)
  const upstreamAspect = useUpstreamImageAspect(id)
  const hasResult = !isRunning && !!activeUrl

  // What is wired now: the base picture and the layer data, for the preview before a run.
  const wiredBase = useUnitUpstreamOutput(id, "base") ?? nodeData.imageUrl
  const wiredLayerData = useUnitUpstreamOutput(id, "layerData")
  const layers = useMemo(() => previewLayers(wiredBase, wiredLayerData, nodeData), [wiredBase, wiredLayerData, nodeData])
  const showPreview = !isRunning && !activeUrl && status !== "failed" && !!wiredBase && layers.length > 0

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedImageUrl"))
  }

  return (
    <div className="relative group/node" style={{ width: "100%", height: "100%", overflow: "visible" }}>
      <EditableNodeLabel label={nodeData.label} icon={<Combine className="w-3.5 h-3.5" />} onSave={(label) => updateNodeData({ label })} />
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={<Combine className="h-4 w-4" />}
        category="processing"
        credits={credits}
        selected={selected}
        isRunning={isRunning}
        hideHeader
        {...imageNodeSizing(resultAspect, upstreamAspect)}
        topToolbarContent={<RunNodeButton nodeId={id} credits={credits} isRunning={isRunning} onRun={() => kit.run()} />}
        bottomToolbarContent={
          results.length > 1 ? (
            <div className="flex gap-2 px-2 py-1.5 bg-black/60 backdrop-blur-sm rounded-xl border border-white/10">
              {results.slice(0, 8).map((r, i) => (
                <button key={`${r.jobId}-${i}`} type="button" aria-label={t("node.switchToResultN", { n: i + 1 })}
                  className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"
                  onClick={(e) => { e.stopPropagation(); updateNodeData({ activeResultIndex: i, generatedImageUrl: r.url }) }}>
                  <CachedImage src={r.url} alt={t("node.resultN", { n: i + 1 })} thumbnail thumbnailWidth={128}
                    className={`w-14 h-14 object-cover rounded-lg ${i === activeIndex ? "ring-2 ring-[#ff0073]" : "opacity-60 hover:opacity-100"}`} />
                </button>
              ))}
            </div>
          ) : undefined
        }
        handles={[
          { id: "base", type: "target", position: Position.Left, customStyle: { top: "24px", left: "-29px" }, external: true },
          { id: "layerData", type: "target", position: Position.Left, customStyle: { top: "calc(100% - 24px)", left: "-29px" }, external: true },
          { id: "image", type: "source", position: Position.Right, customStyle: { top: "24px", right: "-29px" }, external: true },
        ]}
      >
        <div className="relative w-full h-full group">
          {hasResult && (
            <CachedImage src={activeUrl} alt={nodeData.label} className="w-full h-full object-contain rounded-xl" thumbnail thumbnailWidth={480} onLoadDimensions={onLoadDimensions} />
          )}

          {/* Running: the job's progress */}
          {isRunning && (
            <div className="h-full min-h-24 flex flex-col items-center justify-center gap-2 rounded-xl bg-muted/30">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              <NodeJobProgress progress={nodeData.currentJobProgress} />
            </div>
          )}

          {/* Failed */}
          {status === "failed" && !activeUrl && (
            <div className="h-full min-h-24 flex flex-col items-center justify-center gap-1.5 rounded-xl bg-red-500/5 p-3 text-center">
              <AlertCircle className="w-5 h-5 text-red-500" />
              <span className="text-[11px] text-red-400 font-medium">{t("node.failed")}</span>
              {nodeData.errorMessage && <p className="text-[11px] text-muted-foreground line-clamp-3" title={nodeData.errorMessage}>{nodeData.errorMessage}</p>}
              <button type="button" className="nodrag mt-1 h-7 px-3 rounded-lg border border-red-500/50 bg-red-500/10 text-red-400 text-xs hover:bg-red-500/20 flex items-center gap-1.5"
                onClick={(e) => { e.stopPropagation(); kit.run() }}>
                <RotateCcw className="w-3 h-3" /> {t("editor.retry")}
              </button>
            </div>
          )}

          {/* Before a run: the merge as the wires stand */}
          {showPreview && wiredBase && (
            <div className="flex flex-col gap-1">
              <MergePreview baseUrl={wiredBase} layers={layers} alt={t("mergeLayers.previewAlt")} />
              <span className="text-[11px] text-muted-foreground text-center">{t("mergeLayers.previewNote", { n: layers.length })}</span>
            </div>
          )}

          {/* Idle, nothing to show yet */}
          {!isRunning && !activeUrl && status !== "failed" && !showPreview && (
            <div className="h-full min-h-24 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-muted-foreground/20 p-3 text-center">
              <Combine className="w-6 h-6 text-muted-foreground" />
              <span className="text-[11px] text-muted-foreground">{t("mergeLayers.emptyHint")}</span>
            </div>
          )}

          {/* On the picture: open it whole, or delete this take */}
          {hasResult && (
            <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button type="button" aria-label={t("node.expandPreview")} title={t("node.expandPreview")}
                className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full"
                onClick={(e) => { e.stopPropagation(); setPreviewOpen(true) }}>
                <Expand className="w-3.5 h-3.5" />
              </button>
              {results.length > 0 && (
                <button type="button" aria-label={t("node.removeResult")} title={t("node.deleteThisResult")}
                  className="w-7 h-7 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full"
                  onClick={(e) => { e.stopPropagation(); setDeleteConfirm(activeIndex) }}>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </BaseNode>

      <HandleWithPopover nodeId={id} nodeType="merge-layers" handleId="base" type="target" position={Position.Left} label="Base" color={HANDLE_COLORS.image} icon={<ImageIcon />} side="left" top="24px" accepts={ACCEPTS_BASE} />
      <HandleWithPopover nodeId={id} nodeType="merge-layers" handleId="layerData" type="target" position={Position.Left} label="Layer data" color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="left" top="calc(100% - 24px)" accepts={ACCEPTS_LAYER_DATA} />
      <HandleWithPopover nodeId={id} nodeType="merge-layers" handleId="image" type="source" position={Position.Right} label="Image" color={HANDLE_COLORS.image} icon={<ImageIcon />} side="right" top="24px" />

      {activeUrl && <MediaPreviewModal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} type="image" url={activeUrl} results={results} initialIndex={activeIndex} />}
      <DeleteConfirmationDialog isOpen={deleteConfirm !== null} onClose={() => setDeleteConfirm(null)} onConfirm={() => { if (deleteConfirm !== null) handleDeleteResult(deleteConfirm) }} />
    </div>
  )
}

export const NodeComponent: UnitNodeComponent = memo(MergeLayersNode)
