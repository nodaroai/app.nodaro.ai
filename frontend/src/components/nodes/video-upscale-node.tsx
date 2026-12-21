"use client"

import { isDraftFinalizeProvider } from "@nodaro/shared/model-catalog"
import { isTopazVideoResolution, NODARO_VIDEO_UPSCALE_PROVIDER } from "@nodaro/shared/models"
import { nodaroVideoUpscaleModeCreditId, nodaroVideoUpscaleModeTierOf, seedanceFinalizeResolutionOfNode, TOPAZ_VIDEO_UNIT_CREDIT_ID } from "@nodaro/render-rules"
import { useT } from "@/lib/i18n"
import { memo, useState } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { ArrowUpFromLine, Film, Loader2, AlertCircle, X } from "lucide-react"
import { NodeJobProgress } from "./node-job-progress"
import { BaseNode } from "./base-node"
import { RunNodeButton } from "./run-node-button"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS } from "./handle-with-popover"
import { isValidVideoUpscaleConnection } from "@/lib/video-producer-handles"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { CachedImage } from "@/components/ui/cached-image"
import { useModelCredits, useSeedanceHdDraftCredits, useSeedanceHdMinimumCredits } from "@/ee/hooks/use-model-credits"
import { useExactUnitQuote, useUnitQuoteCredits } from "@/hooks/use-unit-quote-credits"
import { useNodaroVideoUpscaleEstimatedMode, useNodaroVideoUpscaleRefusedSec, useVideoUpscaleQuotedUnits } from "@/hooks/use-video-upscale-quoted-units"
import { isTopazVideoUpscaleProvider } from "@/lib/video-utility-estimate"
import { topazVideoResolutionLabel } from "@/lib/topaz-video-labels"
import { resolveUpstreamKieTaskId } from "@/components/editor/workflow-editor/upstream-kie-task-id"
import { VideoResultOverlay } from "./video-result-overlay"
import { SeedanceHdAudioWarning } from "./seedance-draft-result-badge"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { videoNodeSizing } from "./video-node-defaults"
import { computeDeleteResultUpdates } from "@/lib/utils"
import type { VideoUpscaleData } from "@/types/nodes"

const ACCEPTS_VIDEO = (t: string) => isValidVideoUpscaleConnection("video", t)

function VideoUpscaleNodeComponent({ id, data, selected }: NodeProps) {
  const t = useT()
  const nodeData = data as VideoUpscaleData
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const videoAutoplay = useWorkflowStore((s) => s.videoAutoplay)
  const openFreeCut = useWorkflowStore((s) => s.openFreeCut)
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? nodeData.generatedVideoUrl
  // Result aspect drives node sizing — 16:9 until a result lands, then snaps to
  // the real video aspect (raw dims fed in via the overlay's onRawDimensions).
  const { aspectRatio: mediaAspectRatio, onLoadDimensions: handleLoadDimensions } =
    useResultAspectRatio(id, results, activeIndex)
  const [previewOpen, setPreviewOpen] = useState(false)
  const upscaleProvider = (nodeData.provider as string | undefined) || "topaz"
  const isTopaz = isTopazVideoUpscaleProvider(nodeData.provider)
  const isDraftHd = isDraftFinalizeProvider(upscaleProvider)
  // VEO upscales are a flat row each (the backend's upscaleCreditModel()).
  const veoIdentifier = upscaleProvider === "veo-1080p" || upscaleProvider === "veo-4k" ? upscaleProvider : undefined
  const veoCredits = useModelCredits(veoIdentifier, veoIdentifier === "veo-4k" ? 38 : 2)
  // Topaz is metered: the server's price for the Topaz units its target needs
  // at the length the graph gives (`videoUpscalePricingUnits`, the reading the
  // confirm and the workflow badge price it by). The run measures the clip,
  // holds what it needs and is charged the units Topaz reports, so the figure
  // is an estimate (≈).
  const quotedUnits = useVideoUpscaleQuotedUnits(id)
  const topazCredits = useUnitQuoteCredits(isTopaz ? TOPAZ_VIDEO_UNIT_CREDIT_ID : undefined, quotedUnits, isTopaz ? 40 : 0)
  // Nodaro Video Upscale is priced per second of the clip: its tier's
  // four-second row × the billed seconds ÷ 4 at the length the graph gives
  // (else 10 s), rounded up once and marked up once — the server's whole-run
  // quote, and no figure until it arrives (never a one-unit price × whole
  // units, which reads above the charge). The run measures the clip and holds
  // exactly its price, so the figure is an estimate (≈). A clip the graph
  // knows is past the 60-second limit shows no figure: that run is refused
  // before anything is held (the confirm says it is not priced).
  const isNodaro = upscaleProvider === NODARO_VIDEO_UPSCALE_PROVIDER
  // The mode it is priced in, decided from its wired clip as the run decides it.
  const nodaroMode = useNodaroVideoUpscaleEstimatedMode(id)
  const nodaroTier = nodaroVideoUpscaleModeTierOf(nodaroMode, nodeData.targetResolution)
  const nodaroRefused = useNodaroVideoUpscaleRefusedSec(id) !== undefined
  const nodaroCredits = useExactUnitQuote(isNodaro && !nodaroRefused ? nodaroVideoUpscaleModeCreditId(nodaroMode, nodaroTier) : undefined, quotedUnits)
  // The Seedance draft finalize is priced by the DRAFT (its length, its
  // reference video), so the server prices it: once a draft is wired, the
  // exact credits its run reserves (named by the same task id the run sends —
  // one request per draft); before that, or while the draft is refused, the
  // lowest any draft costs, shown as "from N". Both at the size the finalize
  // renders at: a Seedance 2.5 HD node at 4K is priced as a 4K finish.
  const draftTaskId = useWorkflowStore((s) =>
    isDraftHd ? resolveUpstreamKieTaskId(id, s.nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined, s.nodes, s.edges) : undefined,
  )
  const finishSize = seedanceFinalizeResolutionOfNode(nodeData)
  const draftCredits = useSeedanceHdDraftCredits(draftTaskId, isDraftHd, finishSize)
  const minimumCredits = useSeedanceHdMinimumCredits(isDraftHd && draftCredits === undefined, upscaleProvider === "kling-4-5-preview-hd", finishSize)
  const creditsFrom = isDraftHd && draftCredits === undefined
  const credits = isDraftHd ? draftCredits ?? minimumCredits : isTopaz ? topazCredits : isNodaro ? nodaroCredits : veoCredits
  const creditsEstimate = isTopaz || isNodaro

  const hasResult = status !== "running" && !!activeUrl

  function handleDeleteResult(indexToDelete: number) {
    updateNodeData(id, computeDeleteResultUpdates(results, activeIndex, indexToDelete, "generatedVideoUrl"))
  }

  return (
    <div
      className="relative group/node"
      style={{ width: '100%', height: '100%', overflow: 'visible' }}
    >
      <EditableNodeLabel
        label={nodeData.label}
        icon={<ArrowUpFromLine className="w-3.5 h-3.5" />}
        onSave={(newLabel) => updateNodeData(id, { label: newLabel })}
      />
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={<ArrowUpFromLine className="h-4 w-4" />}
        category="processing"
        credits={creditsFrom ? undefined : credits}
        creditsEstimate={creditsEstimate}
        selected={selected}
        isRunning={status === "running"}
        hideHeader
        {...videoNodeSizing(mediaAspectRatio)}
        className={hasResult ? "!border-0 !shadow-none !bg-transparent" : undefined}
        topToolbarContent={
                      <RunNodeButton nodeId={id} credits={credits} creditsFrom={creditsFrom} creditsEstimate={creditsEstimate} isRunning={status === "running"} onRun={(nid) => runSingleNode?.(nid)} />
        }
        handles={[
          { id: "video", type: "target", position: Position.Left,  customStyle: { top: 'calc(100% - 24px)', left: '-29px' }, external: true },
          { id: "video", type: "source", position: Position.Right, customStyle: { top: '24px',              right: '-29px' }, external: true },
        ]}
      >
        {hasResult ? null : (
          <div className="flex flex-col gap-1">
            {status === "running" && (
              <div className="flex flex-col items-center justify-center h-28 rounded-md bg-muted/30 gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                <NodeJobProgress progress={nodeData.currentJobProgress} />
              </div>
            )}

            {status === "failed" && !activeUrl && (
              <div className="flex flex-col items-center justify-center gap-1 h-28 rounded-md bg-red-500/5 text-red-500 p-2">
                <div className="flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="font-medium">{t("node.failed")}</span>
                </div>
                {nodeData.errorMessage && (
                  <p className="text-[11px] text-center text-red-400 line-clamp-2" title={nodeData.errorMessage}>
                    {nodeData.errorMessage}
                  </p>
                )}
              </div>
            )}

            {status !== "running" && !activeUrl && status !== "failed" && (
              <div className="flex items-center justify-center h-28 rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground">
                <ArrowUpFromLine className="w-6 h-6" />
              </div>
            )}

            {results.length > 1 && (
              <div className="flex gap-1 overflow-x-auto">
                {results.slice(0, 5).map((r, i) => (
                  <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                    {r.thumbnailUrl ? (
                      <button type="button" onClick={(e) => {
                          e.stopPropagation()
                          updateNodeData(id, { activeResultIndex: i, generatedVideoUrl: r.url })
                        }} aria-label={t("node.switchToResultN", { n: i + 1 })} className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                        src={r.thumbnailUrl}
                        alt=""
                        className={`w-10 h-10 object-cover rounded cursor-pointer transition-opacity ${
                          i === activeIndex
                            ? "opacity-100 ring-2 ring-primary"
                            : "opacity-50 hover:opacity-80"
                        }`}
                        thumbnail
                        thumbnailWidth={80}
                      /></button>
                    ) : (
                      <video
                        src={r.url}
                        crossOrigin="anonymous"
                        className={`w-10 h-10 object-cover rounded cursor-pointer transition-opacity ${
                          i === activeIndex
                            ? "opacity-100 ring-2 ring-primary"
                            : "opacity-50 hover:opacity-80"
                        }`}
                        onClick={(e) => {
                          e.stopPropagation()
                          updateNodeData(id, { activeResultIndex: i, generatedVideoUrl: r.url })
                        }}
                        muted
                        playsInline
                      />
                    )}
                    <button
                      type="button"
                      aria-label={t("common.remove")} className="absolute -top-1 -right-1 w-4 h-4 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDeleteResult(i)
                      }}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-center text-muted-foreground text-xs">
              {/* Name the provider that will actually run — this read "Topaz" for every
                  provider, so a node set to VEO looked like Topaz and its "connect a
                  VEO node" refusal made no sense (2026-09-09). */}
              <span>
                {upscaleProvider === "veo-1080p"
                  ? t("node.veo1080pUpscale")
                  : upscaleProvider === "veo-4k"
                    ? t("node.veo4kUpscale")
                    : isDraftFinalizeProvider(upscaleProvider)
                      ? upscaleProvider === "kling-4-5-preview-hd"
                        ? t("node.klingPreviewHdUpscale")
                        // A 4K finish names its size; 1080p (the default) reads as it always did.
                        : finishSize === "4k" ? t("node.seedanceHdUpscaleTo", { resolution: topazVideoResolutionLabel(finishSize) }) : t("node.seedanceHdUpscale")
                      : isNodaro
                        ? t("node.nodaroUpscaleTo", { resolution: topazVideoResolutionLabel(nodaroTier) })
                        : !isTopazVideoResolution(nodeData.targetResolution) && nodeData.upscaleFactor
                        // A saved node that still holds only the old factor: the run maps it over the source.
                        ? t("node.topazUpscale", { factor: nodeData.upscaleFactor })
                        : t("node.topazUpscaleTo", { resolution: topazVideoResolutionLabel(nodeData.targetResolution ?? "1080p") })}
              </span>
            </div>
          </div>
        )}
      </BaseNode>
      {hasResult && (
        <VideoResultOverlay
          url={activeUrl}
          onEdit={() => openFreeCut(id, activeUrl!, activeResult?.freecutProjectUrl)}
          videoAutoplay={videoAutoplay}
          label={nodeData.label}
          hasResults={results.length > 0}
          onExpand={() => setPreviewOpen(true)}
          onDelete={() => handleDeleteResult(activeIndex)}
          onRawDimensions={handleLoadDimensions}
        />
      )}
      {/* Read from the result's own job — looked up only while the node is a
          Seedance 2.5 HD finalize: a Topaz/VEO upscale never carries the
          warning, so it never pays a job lookup for it. */}
      {hasResult && isDraftHd && <SeedanceHdAudioWarning result={activeResult} />}
      <HandleWithPopover nodeId={id} nodeType="video-upscale" handleId="video" type="target" position={Position.Left}  label="Video" color={HANDLE_COLORS.video} icon={<Film />} side="left"  top="calc(100% - 24px)" accepts={ACCEPTS_VIDEO} />
      <HandleWithPopover nodeId={id} nodeType="video-upscale" handleId="video" type="source" position={Position.Right} label="Video" color={HANDLE_COLORS.video} icon={<Film />} side="right" top="24px" />
      {activeUrl && (
        <MediaPreviewModal
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          type="video"
          url={activeUrl}
          results={results}
          initialIndex={activeIndex}
        />
      )}
    </div>
  )
}

export const VideoUpscaleNode = memo(VideoUpscaleNodeComponent)
