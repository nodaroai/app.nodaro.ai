"use client"

import { memo, useEffect, useMemo, useState } from "react"
import { Position, type NodeProps } from "@xyflow/react"
import { Users, Braces, Film, Loader2, AlertCircle, ScanFace } from "lucide-react"
import { SPEAKER_VIEW_PRICED, SPEAKER_VIEW_TRACKED_DEFAULT_MOTION, speakerViewAspectOf, speakerViewDefaultsFor, type SpeakerViewNodeSettings } from "@nodaro/render-rules"
import { BaseNode } from "./base-node"
import { NodeQuickStrip } from "./node-quick-strip"
import { NodeJobProgress } from "./node-job-progress"
import { EditableNodeLabel } from "./editable-node-label"
import { HandleWithPopover, HANDLE_COLORS } from "./handle-with-popover"
import { videoNodeSizing } from "./video-node-defaults"
import { SPEAKER_LAYOUT_LABEL_KEYS, SPEAKER_SWITCH_LABEL_KEYS } from "./speaker-view-quick-configs"
import { EdlValidityBadge } from "@/components/inspector/edl-validity-badge"
import { PreviewBadge, isPreviewQuality } from "@/components/render/preview-badge"
import { RenderReviewBar } from "@/components/render/render-review-bar"
import { ReviewCutButton } from "@/components/render/review-cut-button"
import { EditedSincePreviewNote } from "@/components/render/edited-since-note"
import { ACCEPTS_JSON, ACCEPTS_SPEAKER_TRACKS, DATA_HANDLE_COLORS } from "@/lib/data-handles"
import { ACCEPTS_VIDEO } from "@/lib/ffmpeg-handles"
import { speakerViewContextOf, speakerViewEdits, speakerViewTracksOf, speakerViewTracksWired, speakerViewTranscript } from "@/lib/speaker-view-context"
import { speakerViewInputState } from "@/lib/speaker-view-input-state"
import { speakerViewBatchValidity } from "@/lib/speaker-view-validity"
import { speakerViewVideoExtras, withSpeakerViewVideoExtras } from "@/lib/speaker-view-video"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useResultAspectRatio } from "@/hooks/use-result-aspect-ratio"
import { useRenderNodeCredits } from "@/hooks/use-render-node-credits"
import { useT } from "@/lib/i18n"
import type { SpeakerViewData } from "@/types/nodes"

/** The settings a person can set; any of them present means defaults are not ours to write. */
const SETTING_KEYS = ["layout", "switchType", "switchDurationMs", "emphasisStyle", "emphasisDurationMs", "targetAspect"] as const

function SpeakerViewNodeComponent({ id, data, selected }: NodeProps) {
  const nodeData = data as SpeakerViewData
  const t = useT()
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const nodes = useWorkflowStore((s) => s.nodes)
  const edges = useWorkflowStore((s) => s.edges)
  const status = nodeData.executionStatus ?? "idle"
  const results = nodeData.generatedResults ?? []
  const activeIndex = nodeData.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? nodeData.generatedVideoUrl
  // The take on show is a Preview (a private 720p render) — from what the take
  // IS, never from the node's Quality setting.
  const showsPreview = isPreviewQuality(activeResult)
  const [mediaError, setMediaError] = useState(false)
  useEffect(() => { setMediaError(false) }, [activeUrl])

  // What is wired in, read once: the edits (a pack in clips mode), the
  // transcript, and the facts the face states.
  const ctx = useMemo(() => speakerViewContextOf(id, nodes, edges), [id, nodes, edges])
  // A wire whose producer has not run has nothing to summarise: say so, once.
  const inputState = useMemo(() => speakerViewInputState(id, nodes, edges), [id, nodes, edges])
  const verdict = useMemo(
    () => withSpeakerViewVideoExtras(
      speakerViewBatchValidity(speakerViewEdits(id, nodes, edges), speakerViewTranscript(id, nodes, edges), nodeData, speakerViewTracksOf(id, nodes, edges)),
      speakerViewVideoExtras(id, nodes, edges),
    ),
    [id, nodes, edges, nodeData],
  )
  const tracksWired = useMemo(() => speakerViewTracksWired(id, edges), [id, edges])
  const settings = nodeData as SpeakerViewNodeSettings
  const layout = typeof nodeData.layout === "string" && SPEAKER_LAYOUT_LABEL_KEYS[nodeData.layout] ? nodeData.layout : "auto"
  const switchKey = typeof nodeData.switchType === "string" ? SPEAKER_SWITCH_LABEL_KEYS[nodeData.switchType] : SPEAKER_SWITCH_LABEL_KEYS.cut
  const summary = [speakerViewAspectOf(settings, ctx), t(SPEAKER_LAYOUT_LABEL_KEYS[layout]!), switchKey ? t(switchKey) : t("speakerView.switch.crossfade")].join(" · ")

  // SV20: a node that has never been set takes its defaults from the topology
  // of the first edit that is known for it (one camera: Single + Pan; two or
  // more: Auto + Cut; emphasis Scale 300 ms; the edit's aspect). Set ONCE — any
  // setting already on the node, however it got there, is a person's choice and
  // is never overwritten by re-wiring. A convenience, not the invariant: the
  // normalizer at run is what keeps a node valid.
  const hasSettings = SETTING_KEYS.some((k) => nodeData[k] !== undefined)
  useEffect(() => {
    if (ctx && !hasSettings) updateNodeData(id, speakerViewDefaultsFor(ctx))
  }, [ctx, hasSettings, id, updateNodeData])

  // P3-10 (a): Glide once face tracks are first wired — set ONCE, never over a
  // motion a person chose (the SV20 rule). Without tracks nothing is written:
  // Static is v1 framing and Glide is greyed until Speaker Frames is wired.
  useEffect(() => {
    if (tracksWired && nodeData.motion === undefined) updateNodeData(id, { motion: SPEAKER_VIEW_TRACKED_DEFAULT_MOTION })
  }, [tracksWired, nodeData.motion, id, updateNodeData])

  // Result aspect drives node sizing (shared media-node-sizing invariant) —
  // 16:9 until a video result lands, then snaps to the real aspect.
  const { aspectRatio: mediaAspectRatio, onLoadDimensions } = useResultAspectRatio(id, results, activeIndex)
  // Priced per OUTPUT MINUTE in its tier (C4): the rate of the row the run
  // reserves on × the minutes it can render — what the run's estimate quotes.
  // No figure while the price is withdrawn (`SPEAKER_VIEW_PRICED` off).
  const credits = useRenderNodeCredits(id)
  const priced = SPEAKER_VIEW_PRICED ? { credits } : {}
  const hasResult = status !== "running" && !!activeUrl && !mediaError

  return (
    <div className="relative group/node" style={{ width: "100%", height: "100%", overflow: "visible" }}>
      <EditableNodeLabel label={nodeData.label} icon={<Users className="w-3.5 h-3.5" />} onSave={(newLabel) => updateNodeData(id, { label: newLabel })} />
      <BaseNode
        id={id}
        label={nodeData.label}
        icon={<Users className="h-4 w-4" />}
        category="processing"
        selected={selected}
        isRunning={status === "running"}
        hideHeader
        {...videoNodeSizing(mediaAspectRatio)}
        {...priced}
        topToolbarContent={
          <NodeQuickStrip
            nodeId={id}
            {...priced}
            isRunning={status === "running"}
            disabled={!SPEAKER_VIEW_PRICED}
            disabledReason={!SPEAKER_VIEW_PRICED ? t("speakerView.notPriced") : undefined}
          />
        }
        handles={[
          { id: "edl",        type: "target", position: Position.Left,  customStyle: { top: "24px",              left: "-29px" },  external: true },
          { id: "video",      type: "target", position: Position.Left,  customStyle: { top: "52px",              left: "-29px" },  external: true },
          { id: "transcript", type: "target", position: Position.Left,  customStyle: { top: "80px",              left: "-29px" },  external: true },
          { id: "tracks",     type: "target", position: Position.Left,  customStyle: { top: "108px",             left: "-29px" },  external: true },
          { id: "video",      type: "source", position: Position.Right, customStyle: { top: "calc(100% - 24px)", right: "-29px" }, external: true },
          { id: "json",       type: "source", position: Position.Right, customStyle: { top: "24px",              right: "-29px" }, external: true },
        ]}
      >
        <div className="relative flex flex-col gap-1 p-2 h-full" style={{ minHeight: 120 }}>
          {hasResult && showsPreview && <PreviewBadge className="absolute start-3 top-3 z-10 pointer-events-none" />}
          {status === "running" && (
            <div className="flex flex-col items-center justify-center gap-2 flex-1 rounded-md bg-muted/30">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              <NodeJobProgress progress={nodeData.currentJobProgress} />
            </div>
          )}

          {hasResult && (
            // eslint-disable-next-line jsx-a11y/media-has-caption -- the rendered speaker view of the user's recording; no captions exist for it
            <video
              src={activeUrl}
              controls
              className="w-full flex-1 rounded-md bg-black object-contain"
              onLoadedMetadata={(e) => onLoadDimensions({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
              onError={() => setMediaError(true)}
            />
          )}

          {/* Review on Speaker View (C3.4), as on Apply EDL's face: "Edited since
              this preview" and Render final / Update preview while the take on show
              is a Preview, and Review cut for any take or none. The bar reads the
              render's own refusal (not priced yet, should its price be withdrawn) and shows no price then. */}
          {hasResult && showsPreview && <EditedSincePreviewNote renderId={id} />}
          <ReviewCutButton renderId={id} />
          {hasResult && showsPreview && (
            // "pending" is the runtime-only queued state (markNodesStatus), not in the narrower data type.
            <RenderReviewBar renderId={id} busy={(status as string) === "pending"} />
          )}

          {status === "failed" && !activeUrl && (
            <div className="flex flex-col items-center justify-center gap-1 flex-1 rounded-md bg-red-500/5 text-red-500 p-2">
              <div className="flex items-center gap-1.5"><AlertCircle className="w-4 h-4 shrink-0" /><span className="font-medium">{t("node.failed")}</span></div>
              {nodeData.errorMessage && (
                <p className="text-[11px] text-center text-red-400 line-clamp-2" title={nodeData.errorMessage}>{nodeData.errorMessage}</p>
              )}
            </div>
          )}

          {status !== "running" && !hasResult && status !== "failed" && (
            <div className="flex flex-col items-center justify-center gap-1.5 flex-1 rounded-md border-2 border-dashed border-muted-foreground/20 text-muted-foreground p-2">
              <Users className="w-5 h-5" />
              {ctx ? (
                <>
                  <span className="text-[11px] text-center px-2" data-testid="speaker-view-summary">{summary}</span>
                  <span className="text-[11px] text-center px-2">{t("speakerView.inputSummary", { speakers: ctx.clips[0]!.speakerCount, cameras: ctx.clips[0]!.cameras })}</span>
                  <EdlValidityBadge verdict={verdict} />
                </>
              ) : inputState.kind === "not-run" ? (
                <span className="text-[11px] text-center px-2" data-testid="speaker-view-waiting">{t("speakerView.state.notRun", { producer: inputState.producer })}</span>
              ) : (
                <span className="text-[11px] text-center px-2">{t("speakerView.connect")}</span>
              )}
              {!SPEAKER_VIEW_PRICED && (
                <span data-testid="speaker-view-not-priced" className="text-[11px] text-center px-2 text-amber-700 dark:text-amber-400">{t("speakerView.notPriced")}</span>
              )}
            </div>
          )}
        </div>
      </BaseNode>

      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="edl"        type="target" position={Position.Left}  label={t("node.applyEdlEdlIn")}    color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="left"  top="24px"              accepts={ACCEPTS_JSON} />
      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="video"      type="target" position={Position.Left}  label={t("speakerFrames.videoIn")}  color={HANDLE_COLORS.video}     icon={<Film />}   side="left"  top="52px"              accepts={ACCEPTS_VIDEO} />
      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="transcript" type="target" position={Position.Left}  label={t("node.transcript")}       color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="left"  top="80px"              accepts={ACCEPTS_JSON} />
      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="tracks"     type="target" position={Position.Left}  label={t("speakerFrames.tracksOut")} color={DATA_HANDLE_COLORS.json} icon={<ScanFace />} side="left"  top="108px"             accepts={ACCEPTS_SPEAKER_TRACKS} />
      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="video"      type="source" position={Position.Right} label={t("node.applyEdlVideoOut")} color={HANDLE_COLORS.video}     icon={<Film />}   side="right" top="calc(100% - 24px)" />
      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="json"       type="source" position={Position.Right} label={t("node.applyEdlEdlIn")}    color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="right" top="24px" />
      <HandleWithPopover nodeId={id} nodeType="speaker-view" handleId="transcript" type="source" position={Position.Right} label={t("node.transcript")}       color={DATA_HANDLE_COLORS.json} icon={<Braces />} side="right" top="52px" />
    </div>
  )
}

export const SpeakerViewNode = memo(SpeakerViewNodeComponent)
