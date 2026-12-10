"use client"

import { useT } from "@/lib/i18n"
import { useCallback, useEffect, useRef, useState } from "react"
import { useStore } from "@xyflow/react"
import { Copy, Music2 } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { RunNodeButton } from "./run-node-button"
import { PromptEditButton } from "./prompt-edit-button"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useVideoSfxClipSec } from "@/hooks/use-video-sfx-clip-sec"
import { videoSfxQuoteCreditId } from "@nodaro/shared/credits"
import { SEED_AUDIO_V2A_ID, seedAudioQuoteCreditId } from "@nodaro/shared/models"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { NODE_VISUAL_SCALE_FLOOR } from "@/lib/zoom-floor"
import type { VideoSfxNodeData } from "@/types/nodes"

interface VideoSfxQuickToolbarProps {
  readonly nodeId: string
  readonly data: VideoSfxNodeData
  readonly isRunning: boolean
  /** Fires whenever a select / popover inside the toolbar opens or closes.
   *  The parent uses this to keep the toolbar visible while a dropdown is
   *  active (the dropdown items render in a portal outside the node's
   *  hover area, which would otherwise trigger NodeToolbar's hide). */
  readonly onAnyOpenChange?: (open: boolean) => void
}

/**
 * Hover-revealed toolbar that sits below a Video SFX node
 * (`topToolbarContent` position). The video-sfx node has a single
 * fixed model (Replicate MMAudio — `provider` is a literal type), so the
 * model selector collapses to a static pill. The only inline lever is
 * `versions` (1-4 takes per run); everything else (prompt, negative,
 * CFG, steps, seed) lives in the full config panel.
 *
 * Credit display is duration-dependent: we read the length the graph gives
 * the video wire (`useVideoSfxClipSec`: a render's output at its estimated
 * minutes, a chain of length-priced steps, else the producer's reported
 * duration), map it to its price row
 * (`replicate-mmaudio:8s` … `replicate-mmaudio:300s` — `videoSfxQuoteCreditId`:
 * the row the route and the workflow run charge for a known length; an
 * unknown length is the 300s row, the most a run is charged), look up its
 * credits via `useModelCredits()`, and multiply by `versions`.
 *
 * Note: this is best-effort UI accuracy. The run ffprobes the resolved file
 * and reserves the row for THAT length, so a wrong-by-one-bucket display here
 * is corrected before any credits are spent.
 */
export function VideoSfxQuickToolbar({
  nodeId,
  data,
  isRunning,
  onAnyOpenChange,
}: VideoSfxQuickToolbarProps) {
  const t = useT()
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)

  // The clip length the graph gives the video (a render's output, a chain of
  // length-priced steps), else the upstream node's own reported length —
  // null when neither is known, in which case the bucket key is `:300s` and
  // the Run button shows the most the run can cost.
  const clipSec = useVideoSfxClipSec(nodeId)
  // Seed Audio 1.5: its per-second row for the clip (the 360 s row when unknown), one take a run.
  const seedAudio = data.provider === SEED_AUDIO_V2A_ID
  const creditModelId = seedAudio ? seedAudioQuoteCreditId(SEED_AUDIO_V2A_ID, clipSec) : videoSfxQuoteCreditId(clipSec)
  const baseCredits = useModelCredits(creditModelId, 1)
  const versions = seedAudio ? 1 : Math.min(Math.max(1, data.versions ?? 1), 4)
  const credits = baseCredits * versions

  // NodeToolbar renders at fixed DOM scale (its portal sits outside the
  // React Flow zoom transform), so its visual size doesn't track zoom by
  // default. We want the toolbar to grow when the user zooms in (matches
  // the node's growth) while staying readable when zoomed out — so apply
  // `scale(max(MIN, zoom))`. transformOrigin top-center keeps the toolbar
  // anchored to the node's bottom edge as it scales.
  const zoom = useStore((s) => s.transform[2])
  const toolbarScale = Math.max(NODE_VISUAL_SCALE_FLOOR, zoom)
  const toolbarTransform = {
    transform: `scale(${toolbarScale})`,
    transformOrigin: "50% 0%",
  } as const

  // Open-state tracking: increment on each select/popover open, decrement
  // on close. While count > 0 we report `open=true` upward so the parent
  // can pin the NodeToolbar visible past the cursor leaving the node
  // (Radix Select items render in a portal outside the node's hover
  // boundary — without this the bar disappears mid-pick).
  //
  // Closes are deferred to the next macrotask so that clicking directly
  // from one open dropdown's trigger onto another's trigger keeps the
  // count net positive. Without the defer, the close → open sequence
  // produces two separate renders (count 1 → 0 → 1); the intermediate
  // 0 fires the useEffect with `open=false`, the parent unpins the
  // NodeToolbar, and since the cursor sits over the portaled menu
  // (outside the node's hover boundary) the toolbar disappears mid-pick.
  //
  // The video-sfx toolbar currently has a single Select, so the
  // close→open swap can't happen between two dropdowns inside this
  // toolbar — but we keep the pattern for symmetry with the other quick
  // toolbars and forward-compatibility (future MMAudio variants would add
  // a Model dropdown alongside Versions, restoring the swap risk).
  const [openCount, setOpenCount] = useState(0)
  const pendingCloseRef = useRef<number | null>(null)
  useEffect(() => {
    onAnyOpenChange?.(openCount > 0)
  }, [openCount, onAnyOpenChange])
  useEffect(() => () => {
    if (pendingCloseRef.current !== null) {
      clearTimeout(pendingCloseRef.current)
    }
  }, [])
  const handleOpenChange = useCallback((open: boolean) => {
    if (open) {
      setOpenCount((c) => c + 1)
    } else {
      pendingCloseRef.current = window.setTimeout(() => {
        pendingCloseRef.current = null
        setOpenCount((c) => Math.max(0, c - 1))
      }, 0)
    }
  }, [])

  const handleVersionsChange = (value: string) => {
    const n = parseInt(value, 10)
    updateNodeData(nodeId, { versions: Number.isFinite(n) ? Math.min(Math.max(1, n), 4) : 1 })
  }

  // Ghost select trigger — no border, no background by default, subtle
  // hover only. Icon prefix + value + small chevron. `!` modifiers beat
  // shadcn's data-[size]:* attribute defaults. Light + dark mode variants:
  // light mode is dark text on a near-transparent base with a faint hover;
  // dark mode is light text on the same. Matches the other quick toolbars
  // so the editor's hover-bar aesthetic stays uniform across node types.
  const ghostTriggerClass =
    "!h-6 !px-1.5 !gap-1 !border-0 !bg-transparent text-[11px] " +
    "text-neutral-900/85 hover:!bg-black/10 dark:text-white/85 dark:hover:!bg-white/10 " +
    "rounded-md min-w-0 w-auto whitespace-nowrap [&_svg]:!size-3 [&_svg]:opacity-70 " +
    "[&[data-state=open]]:bg-black/10 dark:[&[data-state=open]]:bg-white/10"

  // Container colors — bright translucent surface in light mode, dark
  // translucent in dark mode. Matches the rest of the editor's surface
  // hierarchy.
  const containerClass =
    "flex items-center px-1.5 py-1 backdrop-blur-sm rounded-xl border " +
    "bg-white/85 border-black/10 text-neutral-900 " +
    "node-menu-surface dark:border-white/10 dark:text-white"

  return (
    <div role="presentation"
      className={`${containerClass} gap-0.5`}
      style={toolbarTransform}
      onClick={(e) => e.stopPropagation()}
    >
      <PromptEditButton nodeId={nodeId} />
      {/* Provider pill — Replicate MMAudio is the only supported model.
          Renders as a static chip (not a dropdown) so the visual rhythm
          matches other quick toolbars without misleading the user into
          thinking they can switch providers here. Reserved as a slot so
          future MMAudio variants can join without disrupting the layout. */}
      <span
        className="flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] whitespace-nowrap text-neutral-900/85 dark:text-white/85"
        title={t("node.mmaudioReplicate")}
      >
        <Music2 className="w-3 h-3 opacity-70" />
        {seedAudio ? "Seed Audio 1.5" : "MMAudio"}
      </span>

      {/* Versions (×1–×4): how many distinct SFX takes to generate per run.
          Linear credit multiplier — applied client-side here, mirrored by
          `creditGuard.computeCredits` on the route (the clip's row ×
          versions). */}
      {!seedAudio && <Select disabled={isRunning} value={String(versions)} onValueChange={handleVersionsChange} onOpenChange={handleOpenChange}>
        <SelectTrigger className={ghostTriggerClass} title={t("node.versionsPerRun")}>
          <Copy className="opacity-70" />
          <SelectValue>× {versions}</SelectValue>
        </SelectTrigger>
        <SelectContent className="node-menu-surface">
          {[1, 2, 3, 4].map((n) => (
            <SelectItem key={n} value={String(n)} className="text-xs">
              × {n}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>}


      {/* Run button — credits already include the upstream-duration bucket
          and the versions multiplier. RunNodeButton's own fanOut/repeat
          math is a no-op here because `video-sfx` is NOT in
          REPEATABLE_NODE_TYPES (it uses `versions`, not `repeatCount`),
          so multiplying versions into `credits` ourselves is correct and
          doesn't double-count. */}
      <RunNodeButton
        nodeId={nodeId}
        credits={credits}
        isRunning={isRunning}
        onRun={(nid) => runSingleNode?.(nid)}
      />
    </div>
  )
}

