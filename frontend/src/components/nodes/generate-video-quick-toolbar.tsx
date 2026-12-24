"use client"

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { InlineGluedStripContext } from "./inline-glued-strip-context"
import { useStore } from "@xyflow/react"
import { Sparkles, Ratio, Maximize2, Clock, Settings2, Copy, Gauge } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  getVideoModelCapabilitiesTooltip,
} from "@/components/editor/config-panels/model-options"
import { ModelSearchSelect } from "@/components/editor/config-panels/model-search-select"
import { LockableSelectItem } from "@/components/editor/config-panels/lockable-select-item"
import { AspectRatioItem } from "@/components/editor/config-panels/aspect-ratio-selector"
import { RunNodeButton } from "./run-node-button"
import { PromptEditButton } from "./prompt-edit-button"
import { NodeRunStripControls } from "./node-run-strip-controls"
import { QuickConfigSelect, readQuickConfigValue } from "./node-quick-configs"
import { useGenerateVideoStripModel } from "./use-generate-video-strip-model"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { NODE_VISUAL_SCALE_FLOOR } from "@/lib/zoom-floor"
import { videoImageGateBlocked } from "@/lib/video-image-gate"
import { useT } from "@/lib/i18n"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { useCatalogModelLabel } from "@/lib/catalog-model-text"
import { wiredFieldSources, type WiredSettingsView } from "@/hooks/use-wired-settings"
import { SettingsPriceNote } from "./settings-chips"
import type { GenerateVideoNodeData } from "@/types/nodes"

interface GenerateVideoQuickToolbarProps {
  readonly nodeId: string
  readonly data: GenerateVideoNodeData
  readonly credits: number
  readonly isRunning: boolean
  /** Fires whenever a select / popover inside the toolbar opens or closes.
   *  The parent uses this to keep the toolbar visible while a dropdown is
   *  active (the dropdown items render in a portal outside the node's
   *  hover area, which would otherwise trigger NodeToolbar's hide). */
  readonly onAnyOpenChange?: (open: boolean) => void
  /** The node's Settings input as read by the node: the strip shows the values
   *  the node runs with, a wired field is fixed (its node sets it), and a Run
   *  the Settings input refuses is disabled with the reason. */
  readonly settings?: WiredSettingsView
}

/**
 * Hover-revealed toolbar that sits below a Generate Video node
 * (`topToolbarContent` position). Exposes the most-tweaked settings as
 * inline dropdowns alongside the Run button: model, aspect ratio,
 * duration, resolution, versions.
 *
 * Two visual modes, switched on the visible (post-zoom) node width:
 *  - Default (wide enough): ghost selects with icon prefixes, separated
 *    from the Run CTA by a 4px pink dot.
 *  - Compact (narrow node OR zoomed out): collapses to a single
 *    "VEO3.1 · 16:9 · 8s · 1080p"-style pill that opens a Popover with the
 *    same controls grouped — the popover renders at its own fixed-DOM scale
 *    so the user can still read/click the dropdowns.
 */
export function GenerateVideoQuickToolbar({
  nodeId,
  data,
  credits,
  isRunning,
  onAnyOpenChange,
  settings,
}: GenerateVideoQuickToolbarProps) {
  // The values the node runs with (wired settings applied); the strip's
  // handlers still write the node's own fields.
  const stripData = (settings?.data ?? data) as GenerateVideoNodeData
  // Compact threshold = (toolbar natural width) > 1.5 × (visible node width).
  // The toolbar renders at fixed DOM scale (NodeToolbar's portal isn't
  // zoom-scaled), while the node IS scaled by the canvas zoom. So when
  // the canvas zooms out far OR the user resizes the node narrow, the
  // toolbar visually dwarfs the node — collapse to the single pill.
  // TOOLBAR_NATURAL_WIDTH is wider than the gen-image variant because
  // generate-video adds a Duration dropdown to the strip (5 ghost selects
  // + dot + run button vs 4 + dot + run on the image side).
  const TOOLBAR_NATURAL_WIDTH = 460
  const nodeWidth = useWorkflowStore((s) => {
    const n = s.nodes.find((nn) => nn.id === nodeId)
    const w = (n?.width as number | undefined) ?? (n?.measured?.width as number | undefined)
    return typeof w === "number" && w > 0 ? w : 320
  })
  const zoom = useStore((s) => s.transform[2])
  const visibleNodeWidth = nodeWidth * zoom
  const isCompact = TOOLBAR_NATURAL_WIDTH > visibleNodeWidth * 1.5

  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  // Primitive selector: one boolean, so an unrelated edge change can't
  // re-render the toolbar.
  const imageGateBlocked = useWorkflowStore((s) =>
    videoImageGateBlocked({ id: nodeId, type: "generate-video", data: stripData as Record<string, unknown> }, s.edges),
  )
  // A field its Settings input sets → the wired node's label (the control is fixed).
  const wiredFrom = wiredFieldSources(settings, localizeNode)
  const catalogLabel = useCatalogModelLabel()
  const refused = settings?.problem
  const runDisabledReason = refused
    ? t("node.settingsProviderRefused", {
        model: catalogLabel(refused.value),
        source: localizeNode(settings?.labels[refused.sourceId] ?? "provider"),
      })
    : imageGateBlocked
      ? t("node.imageRequiredHint", { model: (stripData.provider as string | undefined) ?? "" })
      : undefined
  const runDisabled = imageGateBlocked || !!refused

  // NodeToolbar renders at fixed DOM scale (its portal sits outside the
  // React Flow zoom transform), so its visual size doesn't track zoom by
  // default. We want the toolbar to grow when the user zooms in (matches
  // the node's growth) while staying readable when zoomed out — so apply
  // `scale(max(MIN, zoom))`. transformOrigin top-center keeps the toolbar
  // anchored to the node's bottom edge as it scales.
  const toolbarScale = Math.max(NODE_VISUAL_SCALE_FLOOR, zoom)
  // When glued inside the node (inline mode), the viewport already applies
  // scale(zoom), so self-scaling here would double-scale — drop the transform.
  const glued = useContext(InlineGluedStripContext)
  const toolbarTransform = glued
    ? undefined
    : ({ transform: `scale(${toolbarScale})`, transformOrigin: "50% 0%" } as const)
  // With a wired Settings input the pill carries the approved price note
  // underneath; the pair then scales as one.
  const priceNote = settings && settings.wired.length > 0 ? <SettingsPriceNote /> : null
  const pillStyle = priceNote ? undefined : toolbarTransform
  const withPriceNote = (pill: ReactNode) =>
    priceNote ? (
      <div className="flex flex-col items-center" style={toolbarTransform}>
        {pill}
        {priceNote}
      </div>
    ) : (
      pill
    )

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

  // Single source for the model / aspect / duration / resolution / versions
  // derivation + the Seedance-2 input-mode lever + handlers + run action —
  // SHARED with the inline in-body run strip via this hook so the two
  // surfaces can never disagree (provider-enum-sync hazard). The compact
  // branch below still reads the `*Short` pill labels from here.
  const {
    modelLabel,
    modelShort,
    currentProvider,
    modelOptions,
    getModelTooltip,
    aspectOptions,
    currentAspect,
    aspectShort,
    durationOptions,
    currentDuration,
    durationShort,
    fixedFields,
    resolutionOptions,
    currentResolution,
    resolutionShort,
    draftControl,
    fpsControl,
    repeatCount,
    onModelChange: handleModelChange,
    onAspectChange: handleAspectChange,
    onDurationChange: handleDurationChange,
    onResolutionChange: handleResolutionChange,
    onRepeatChange: handleRepeatChange,
    runSingleNode,
  } = useGenerateVideoStripModel(nodeId, stripData)

  // Seedance Draft lever — the registry's own control (one definition shared
  // with every other strip), shown only for a draft-capable model.
  const draftSelect = draftControl ? (
    <QuickConfigSelect
      nodeId={nodeId}
      control={draftControl}
      value={readQuickConfigValue(draftControl, stripData as Record<string, unknown>)}
      data={stripData as Record<string, unknown>}
      disabled={isRunning}
      onOpenChange={handleOpenChange}
      wiredFrom={wiredFrom.get("draft")}
    />
  ) : null
  // The frame-rate lever (LTX 2.5), the registry's own control: its choice also
  // moves a length the new rate does not render.
  const fpsSelect = fpsControl ? (
    <QuickConfigSelect
      nodeId={nodeId}
      control={fpsControl}
      value={readQuickConfigValue(fpsControl, stripData as Record<string, unknown>)}
      data={stripData as Record<string, unknown>}
      disabled={isRunning}
      onOpenChange={handleOpenChange}
      wiredFrom={wiredFrom.get("fps")}
    />
  ) : null
  const afterResolution = draftSelect || fpsSelect ? <>{fpsSelect}{draftSelect}</> : null

  // Ghost select trigger — no border, no background by default, subtle
  // hover only. Icon prefix + value + small chevron. `!` modifiers beat
  // shadcn's data-[size]:* attribute defaults. Light + dark mode variants:
  // light mode is dark text on a near-transparent base with a faint hover;
  // dark mode is light text on the same.
  const ghostTriggerClass =
    "!h-6 !px-1.5 !gap-1 !border-0 !bg-transparent text-[11px] " +
    "text-neutral-900/85 hover:!bg-black/10 dark:text-white/85 dark:hover:!bg-white/10 " +
    "rounded-md min-w-0 w-auto whitespace-nowrap [&_svg]:!size-3 [&_svg]:opacity-70 " +
    "[&[data-state=open]]:bg-black/10 dark:[&[data-state=open]]:bg-white/10"

  // Popover variant — same ghost look but taller + full-width so the
  // touch target inside the floating panel is comfortable. Used by the
  // compact-mode Popover's rows.
  const ghostPopoverTriggerClass =
    "!h-8 !px-2 !gap-1.5 !border-0 !bg-transparent text-xs w-full " +
    "text-foreground hover:!bg-black/5 dark:hover:!bg-white/10 " +
    "rounded-md whitespace-nowrap [&_svg]:!size-3.5 [&_svg]:opacity-70 " +
    "[&[data-state=open]]:bg-black/5 dark:[&[data-state=open]]:bg-white/10"

  // Container colors — bright translucent surface in light mode, dark
  // translucent in dark mode. Matches the rest of the editor's surface
  // hierarchy.
  const containerClass =
    "flex items-center px-1.5 py-1 backdrop-blur-sm rounded-xl border " +
    "bg-white/85 border-black/10 text-neutral-900 " +
    "node-menu-surface dark:border-white/10 dark:text-white"

  // ── Compact mode (low zoom): one pill that opens a popover ─────────────
  if (isCompact) {
    const summary = [
      modelShort,
      aspectShort || currentAspect,
      durationShort,
      resolutionShort,
    ].filter(Boolean).join(" · ")
    return withPriceNote(
      <div role="presentation"
        className={`${containerClass} gap-1.5`}
        style={pillStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <PromptEditButton nodeId={nodeId} compact />
        <Popover onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1 h-6 px-2 text-[11px] rounded-md whitespace-nowrap text-neutral-900/85 hover:bg-black/10 dark:text-white/85 dark:hover:bg-white/10"
              title={t("common.settings")}
            >
              <Settings2 className="w-3 h-3 opacity-70" />
              <span className="font-medium">{summary}</span>
              {repeatCount > 1 && (
                <span className="font-medium opacity-80">× {repeatCount}</span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="bottom"
            align="start"
            sideOffset={8}
            className="w-[240px] p-2 space-y-2 node-menu-surface"
            onClick={(e) => e.stopPropagation()}
          >
            <ToolbarSetting label={t("node.model")} icon={<Sparkles className="w-3 h-3" />}>
              <ModelSearchSelect disabled={isRunning || wiredFrom.has("provider")}
                value={currentProvider}
                onChange={handleModelChange}
                onOpenChange={handleOpenChange}
                options={modelOptions}
                getTooltip={getVideoModelCapabilitiesTooltip}
                triggerClassName={ghostPopoverTriggerClass}
                contentClassName="node-menu-surface"
                ariaLabel={t("field.model")}
              />
            </ToolbarSetting>
            {aspectOptions.length > 0 && (
              <ToolbarSetting label={t("node.aspect")} icon={<Ratio className="w-3 h-3" />}>
                <Select disabled={isRunning || wiredFrom.has("aspectRatio") || fixedFields.has("aspectRatio")} value={currentAspect} onValueChange={handleAspectChange} onOpenChange={handleOpenChange}>
                  <SelectTrigger className={ghostPopoverTriggerClass} title={wiredFrom.has("aspectRatio") ? t("node.fromSource", { source: wiredFrom.get("aspectRatio") ?? "" }) : fixedFields.get("aspectRatio")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="node-menu-surface">
                    {aspectOptions.map((opt) => (
                      <AspectRatioItem key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </SelectContent>
                </Select>
              </ToolbarSetting>
            )}
            {durationOptions.length > 0 && (
              <ToolbarSetting label={t("field.duration")} icon={<Clock className="w-3 h-3" />}>
                <Select
                  disabled={wiredFrom.has("duration") || fixedFields.has("duration")}
                  value={currentDuration !== undefined ? String(currentDuration) : ""}
                  onValueChange={handleDurationChange}
                  onOpenChange={handleOpenChange}
                >
                  <SelectTrigger className={ghostPopoverTriggerClass} title={wiredFrom.has("duration") ? t("node.fromSource", { source: wiredFrom.get("duration") ?? "" }) : fixedFields.get("duration")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="node-menu-surface">
                    {durationOptions.map((opt) => (
                      <LockableSelectItem key={opt.value} value={String(opt.value)} locked={opt.locked} className="text-xs">
                        {opt.label}
                      </LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ToolbarSetting>
            )}
            {resolutionOptions && resolutionOptions.length > 0 && (
              <ToolbarSetting label={t("field.resolution")} icon={<Maximize2 className="w-3 h-3" />}>
                <Select disabled={isRunning} value={currentResolution} onValueChange={handleResolutionChange} onOpenChange={handleOpenChange}>
                  <SelectTrigger className={ghostPopoverTriggerClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="node-menu-surface">
                    {resolutionOptions.map((opt) => (
                      <LockableSelectItem key={opt.value} value={opt.value} locked={opt.locked} className="text-xs">
                        {opt.label}
                      </LockableSelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ToolbarSetting>
            )}
            {fpsSelect && (
              <ToolbarSetting label={t("field.fps")} icon={<Gauge className="w-3 h-3" />}>
                {fpsSelect}
              </ToolbarSetting>
            )}
            {draftSelect && (
              <ToolbarSetting label={t("vidcfg.seedanceDraft")} icon={<Gauge className="w-3 h-3" />}>
                {draftSelect}
              </ToolbarSetting>
            )}
            <ToolbarSetting label={t("node.versions")} icon={<Copy className="w-3 h-3" />}>
              <Select disabled={isRunning} value={String(repeatCount)} onValueChange={handleRepeatChange} onOpenChange={handleOpenChange}>
                <SelectTrigger className={ghostPopoverTriggerClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="node-menu-surface">
                  {[1, 2, 3, 4].map((n) => (
                    <SelectItem key={n} value={String(n)} className="text-xs">
                      × {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </ToolbarSetting>
          </PopoverContent>
        </Popover>
        <RunNodeButton
          nodeId={nodeId}
          credits={credits}
          isRunning={isRunning}
          onRun={(nid) => runSingleNode?.(nid)}
          disabled={runDisabled}
          disabledReason={runDisabledReason}
        />
      </div>,
    )
  }

  // ── Default mode: ghost selects with icon prefixes ─────────────────────
  // The PILL presentation (container/zoom transform/click isolation/open
  // tracking) stays here; the inner control row is the shared
  // <NodeRunStripControls>. Video's provider-specific Duration select is
  // threaded as `afterAspect` (rendered between aspect and resolution in the
  // shared row). The model-row capability tooltip is threaded via
  // `modelGetTooltip`.
  return withPriceNote(
    <div role="presentation"
      className={`${containerClass} gap-0.5`}
      style={pillStyle}
      onClick={(e) => e.stopPropagation()}
    >
      <NodeRunStripControls
        nodeId={nodeId}
        isRunning={isRunning}
        credits={credits}
        onRun={(nid) => runSingleNode?.(nid)}
        runDisabled={runDisabled}
        runDisabledReason={runDisabledReason}
        lockedFields={wiredFrom}
        fixedFields={fixedFields}
        onOpenChange={handleOpenChange}
        isMulti={false}
        modelLabel={modelLabel}
        currentProvider={currentProvider}
        modelOptions={modelOptions}
        modelGetTooltip={getModelTooltip}
        onModelChange={handleModelChange}
        aspectOptions={aspectOptions}
        currentAspect={currentAspect}
        aspectShort={aspectShort}
        onAspectChange={handleAspectChange}
        resolutionOptions={resolutionOptions}
        currentResolution={currentResolution}
        resolutionShort={resolutionShort}
        onResolutionChange={handleResolutionChange}
        afterResolution={afterResolution}
        repeatCount={repeatCount}
        onRepeatChange={handleRepeatChange}
        ghostTriggerClass={ghostTriggerClass}
        afterAspect={
          /* Duration selector (only when the provider exposes one) — right after
             aspect, matching the original order. */
          durationOptions.length > 0 ? (
            <Select
              disabled={wiredFrom.has("duration") || fixedFields.has("duration")}
              value={currentDuration !== undefined ? String(currentDuration) : ""}
              onValueChange={handleDurationChange}
              onOpenChange={handleOpenChange}
            >
              <SelectTrigger className={ghostTriggerClass} title={wiredFrom.has("duration") ? t("node.fromSource", { source: wiredFrom.get("duration") ?? "" }) : fixedFields.get("duration")}>
                <Clock className="opacity-70" />
                <SelectValue>{durationShort}</SelectValue>
              </SelectTrigger>
              <SelectContent className="node-menu-surface">
                {durationOptions.map((opt) => (
                  <LockableSelectItem key={opt.value} value={String(opt.value)} locked={opt.locked} className="text-xs">
                    {opt.label}
                  </LockableSelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null
        }
      />
    </div>,
  )
}

/** Row inside the compact-mode popover: small icon + label on top, full-
 *  width select underneath. Mirrors the config-panel field rhythm. */
function ToolbarSetting({
  label,
  icon,
  children,
}: {
  label: string
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      {children}
    </div>
  )
}
