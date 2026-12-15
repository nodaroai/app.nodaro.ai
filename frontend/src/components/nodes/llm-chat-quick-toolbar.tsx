"use client"

import { TIER_LABELS } from "@/components/editor/config-panels/llm-model-select"
import { useT } from "@/lib/i18n"
import { useLocalizeModelDescription } from "@/lib/i18n/labels"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useStore } from "@xyflow/react"
import { Sparkles, LayoutTemplate, Repeat2, Settings2, Gauge } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectItemWithMeta,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { RunNodeButton } from "./run-node-button"
import { llmPickerPriceLabel, useLlmModelPrices } from "@/hooks/use-llm-price"
import { useLlmPricingMode } from "@/hooks/use-llm-pricing-mode"
import { PromptEditButton } from "./prompt-edit-button"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { NODE_VISUAL_SCALE_FLOOR } from "@/lib/zoom-floor"
import { isModelUnavailable, useSurfaceAvailability } from "@/lib/surface-availability"
import { llmModelShownName } from "@/lib/llm-model-shown-name"
import {
  supportsAdvancedMode,
  availableReasoningEfforts,
  LLM_MODELS,
  LLM_FEATURE_DEFAULTS,
  groupLlmModelsByVendor,
  type LlmReasoningEffort
} from "@nodaro/shared/llm-models"
import { GENERATE_TEXT_TEMPLATES } from "@/lib/generate-text-templates"
import { EFFORT_LABELS } from "@/components/editor/config-panels/reasoning-effort-select"
import type { LLMChatData } from "@/types/nodes"

const AUTO_EFFORT = "__auto__"
const LLM_MODEL_IDS: readonly string[] = LLM_MODELS.map((m) => m.id)

// Tier labels come from the LLM select's live table so they follow the locale.

/**
 * Pure patch-builder behind the Model select's `onValueChange`. Exported so
 * this can be unit-tested directly — driving the real Radix Select through
 * jsdom isn't practical in this suite (no PointerEvent/hasPointerCapture
 * polyfill), matching the precedent in `node-quick-configs.test.tsx`.
 *
 * Clears a stale `reasoningEffort` in the SAME patch when the newly-selected
 * model doesn't declare that level (mirrors ReasoningEffortSelect's
 * clear-on-model-switch `useEffect` in the config panel — this toolbar
 * renders its own Select rather than that shared component, so it doesn't
 * get that effect for free and must self-clear here instead). One atomic
 * `updateNodeData` call either way.
 */
export function buildModelChangePatch(data: LLMChatData, nextModelId: string): Partial<LLMChatData> {
  // Lane-aware: the ladder the next model offers depends on whether this node
  // runs advanced, so a value valid on one lane can be invalid on the other.
  // Advanced mode is cleared FIRST, because it narrows the effort ladder: a
  // model with no direct lane can't run advanced, and leaving the flag set
  // strands the node — the badge stays correct while an orchestrated run
  // hard-400s `advanced_mode_unsupported` with no visible cause.
  const nextAdvanced = data.advancedMode === true && supportsAdvancedMode(nextModelId)
  const nextLevels = availableReasoningEfforts(nextModelId, nextAdvanced)
  const currentEffort = data.reasoningEffort
  return {
    llmModel: nextModelId,
    ...(data.advancedMode === true && !nextAdvanced ? { advancedMode: undefined } : {}),
    ...(currentEffort && !nextLevels.includes(currentEffort) ? { reasoningEffort: undefined } : {}),
  }
}

interface LlmChatQuickToolbarProps {
  readonly nodeId: string
  readonly data: LLMChatData
  readonly credits: number | undefined
  /** `credits` is an estimate (metered pricing): the Run button shows `≈`. */
  readonly creditsEstimate?: boolean
  readonly isRunning: boolean
  /** Fires whenever a select / popover opens or closes, so the parent can
   *  keep the NodeToolbar pinned while a portaled dropdown is active. */
  readonly onAnyOpenChange?: (open: boolean) => void
}

/**
 * Hover-revealed toolbar below a Generate Text (`llm-chat`) node
 * (`topToolbarContent` slot). Exposes the four most-used controls inline —
 * AI Model, Template, # of runs, and the Run button — mirroring
 * GenerateImageQuickToolbar. Collapses to a single pill + popover when the
 * node is zoomed out / narrow.
 */
export function LlmChatQuickToolbar({
  nodeId,
  data,
  credits,
  creditsEstimate,
  isRunning,
  onAnyOpenChange,
}: LlmChatQuickToolbarProps) {
  const t = useT()
  const localizeDesc = useLocalizeModelDescription()
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const userTextTemplates = useWorkflowStore((s) => s.userTextTemplates)

  // Compact threshold: toolbar natural width vs visible node width (see
  // GenerateImageQuickToolbar for the rationale). Tuned for 3 ghost selects
  // + dot + run button.
  const TOOLBAR_NATURAL_WIDTH = 360
  const nodeWidth = useWorkflowStore((s) => {
    const n = s.nodes.find((nn) => nn.id === nodeId)
    const w = (n?.width as number | undefined) ?? (n?.measured?.width as number | undefined)
    return typeof w === "number" && w > 0 ? w : 260
  })
  const zoom = useStore((s) => s.transform[2])
  const visibleNodeWidth = nodeWidth * zoom
  const isCompact = TOOLBAR_NATURAL_WIDTH > visibleNodeWidth * 1.5

  const toolbarScale = Math.max(NODE_VISUAL_SCALE_FLOOR, zoom)
  const toolbarTransform = {
    transform: `scale(${toolbarScale})`,
    transformOrigin: "50% 0%",
  } as const

  // Open-state tracking — report open while any select/popover is active so
  // the parent pins the NodeToolbar past the cursor leaving the node. Closes
  // deferred a macrotask so trigger-to-trigger handoff stays net positive.
  const [openCount, setOpenCount] = useState(0)
  const pendingCloseRef = useRef<number | null>(null)
  useEffect(() => {
    onAnyOpenChange?.(openCount > 0)
  }, [openCount, onAnyOpenChange])
  useEffect(
    () => () => {
      if (pendingCloseRef.current !== null) clearTimeout(pendingCloseRef.current)
    },
    [],
  )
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

  const currentModel = data.llmModel || LLM_FEATURE_DEFAULTS["llm-chat"]
  const modelEntry = useMemo(() => LLM_MODELS.find((m) => m.id === currentModel), [currentModel])
  const modelLabel = modelEntry ? llmModelShownName(modelEntry) : currentModel

  // Reasoning effort — only rendered when the current model declares levels.
  // Options/labels are single-sourced from EFFORT_LABELS() (shared with
  // ReasoningEffortSelect, the config-panel counterpart) so wording can't drift.
  const effortLevels = availableReasoningEfforts(currentModel, data.advancedMode)
  const effortValue = data.reasoningEffort ?? AUTO_EFFORT
  // The pricing mode the server's answers last showed: the labels follow it (a mid-session rollback too).
  const pricingMode = useLlmPricingMode()
  const effortLabel = data.reasoningEffort ? EFFORT_LABELS(pricingMode)[data.reasoningEffort] : t("common.auto")

  const currentTemplateId = data.templateId ?? "custom"
  // Memoized to match the `modelEntry` precedent above — this toolbar is mounted
  // (and re-rendered) for every llm-chat node on the canvas, not only the hovered one.
  // `t` is in the deps on purpose: the built-in template labels resolve through
  // the live locale, so the cached label has to be invalidated on a language
  // switch (mirrors tag-textarea.tsx).
  const templateLabel = useMemo(
    () => [...GENERATE_TEXT_TEMPLATES(), ...userTextTemplates].find((tpl) => tpl.id === currentTemplateId)?.label ?? t("cfgshared.custom"),
    [userTextTemplates, currentTemplateId, t],
  )

  // # of runs — clamp 1–4 in this UI (execution honors any value via
  // expandItemsWithRepeat; we narrow the toolbar to a sensible range).
  const repeatCount = Math.min(Math.max(1, (data.repeatCount as number | undefined) ?? 1), 4)

  const handleModelChange = (value: string) => updateNodeData(nodeId, buildModelChangePatch(data, value))
  const handleEffortChange = (value: string) =>
    updateNodeData(nodeId, { reasoningEffort: value === AUTO_EFFORT ? undefined : (value as LlmReasoningEffort) })
  const handleTemplateChange = (value: string) => updateNodeData(nodeId, { templateId: value })
  const handleRepeatChange = (value: string) => {
    const n = parseInt(value, 10)
    updateNodeData(nodeId, { repeatCount: Number.isFinite(n) ? n : 1 })
  }

  const ghostTriggerClass =
    "!h-6 !px-1.5 !gap-1 !border-0 !bg-transparent text-[11px] " +
    "text-neutral-900/85 hover:!bg-black/10 dark:text-white/85 dark:hover:!bg-white/10 " +
    "rounded-md min-w-0 w-auto whitespace-nowrap [&_svg]:!size-3 [&_svg]:opacity-70 " +
    "[&[data-state=open]]:bg-black/10 dark:[&[data-state=open]]:bg-white/10"

  const ghostPopoverTriggerClass =
    "!h-8 !px-2 !gap-1.5 !border-0 !bg-transparent text-xs w-full " +
    "text-foreground hover:!bg-black/5 dark:hover:!bg-white/10 " +
    "rounded-md whitespace-nowrap [&_svg]:!size-3.5 [&_svg]:opacity-70 " +
    "[&[data-state=open]]:bg-black/5 dark:[&[data-state=open]]:bg-white/10"

  const containerClass =
    "flex items-center px-1.5 py-1 backdrop-blur-sm rounded-xl border " +
    "bg-white/85 border-black/10 text-neutral-900 " +
    "node-menu-surface dark:border-white/10 dark:text-white"

  // Each model's estimated price beside its tier — only while the server prices
  // them as estimates (metered pricing on, D7); the bare tier under rollback.
  const modelPrices = useLlmModelPrices("llm-chat", LLM_MODEL_IDS, data.reasoningEffort, data.advancedMode === true)
  // A model the deployment does not offer leaves the menu; the node's stored
  // model stays listed (never silently moved). Subscribed, so an admin's
  // switch on the LLM models page flips the menu while the strip is open.
  const availability = useSurfaceAvailability()
  const offeredModels = useMemo(
    () => LLM_MODELS.filter((m) => m.id === currentModel || !isModelUnavailable(m.id)),
    [currentModel, availability],
  )
  const unitShort = t("credits.unitShort")
  const modelBadge = (m: (typeof LLM_MODELS)[number]) => {
    const price = llmPickerPriceLabel(modelPrices.get(m.id), unitShort)
    return price ? `${TIER_LABELS()[m.tier]} · ${price}` : TIER_LABELS()[m.tier]
  }

  const modelItems = (
    <SelectContent className="node-menu-surface">
      {/* Vendor groups, tier-ordered inside each — the shared ordering every
          LLM menu renders (a flat registry dump was unscannable at 17 models). */}
      {groupLlmModelsByVendor(offeredModels).map((group) => (
        <SelectGroup key={group.vendor}>
          <SelectLabel>{group.label}</SelectLabel>
          {group.models.map((m) => (
            <SelectItemWithMeta key={m.id} value={m.id} badge={modelBadge(m)} description={localizeDesc(m.desc)} className="text-xs">
              {m.displayName}
            </SelectItemWithMeta>
          ))}
        </SelectGroup>
      ))}
    </SelectContent>
  )

  const effortItems = (
    <SelectContent className="node-menu-surface">
      <SelectItem value={AUTO_EFFORT} className="text-xs">{t("cfgshared.effortAutoModelDefault")}</SelectItem>
      {effortLevels.map((level) => (
        <SelectItem key={level} value={level} className="text-xs">
          {EFFORT_LABELS(pricingMode)[level]}
        </SelectItem>
      ))}
    </SelectContent>
  )

  const templateItems = (
    <SelectContent className="node-menu-surface">
      <SelectGroup>
        <SelectLabel>{t("txtcfg.builtIn")}</SelectLabel>
        {GENERATE_TEXT_TEMPLATES().map((t) => (
          <SelectItem key={t.id} value={t.id} className="text-xs">
            {t.label}
          </SelectItem>
        ))}
      </SelectGroup>
      {userTextTemplates.length > 0 && (
        <SelectGroup>
          <SelectLabel>{t("preset.myPresets")}</SelectLabel>
          {userTextTemplates.map((tpl) => (
            <SelectItem key={tpl.id} value={tpl.id} className="text-xs">
              {tpl.label || t("common.untitled")}
            </SelectItem>
          ))}
        </SelectGroup>
      )}
    </SelectContent>
  )

  const runsItems = (
    <SelectContent className="node-menu-surface">
      {[1, 2, 3, 4].map((n) => (
        <SelectItem key={n} value={String(n)} className="text-xs">
          × {n}
        </SelectItem>
      ))}
    </SelectContent>
  )

  // ── Compact mode (low zoom / narrow node) ──────────────────────────────
  if (isCompact) {
    return (
      <div role="presentation" className={`${containerClass} gap-1.5`} style={toolbarTransform} onClick={(e) => e.stopPropagation()}>
        <PromptEditButton nodeId={nodeId} compact />
        <Popover onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1 h-6 px-2 text-[11px] rounded-md whitespace-nowrap text-neutral-900/85 hover:bg-black/10 dark:text-white/85 dark:hover:bg-white/10"
              title={t("common.settings")}
            >
              <Settings2 className="w-3 h-3 opacity-70" />
              <span className="font-medium">
                {modelLabel} · {templateLabel}
              </span>
              {repeatCount > 1 && <span className="font-medium opacity-80">× {repeatCount}</span>}
            </button>
          </PopoverTrigger>
          <PopoverContent side="bottom" align="start" sideOffset={8} className="w-[240px] p-2 space-y-2 node-menu-surface" onClick={(e) => e.stopPropagation()}>
            <ToolbarSetting label={t("node.model")} icon={<Sparkles className="w-3 h-3" />}>
              <Select disabled={isRunning} value={currentModel} onValueChange={handleModelChange} onOpenChange={handleOpenChange}>
                <SelectTrigger className={ghostPopoverTriggerClass}>
                  {/* Named explicitly: a retired model a saved node keeps has no menu item to label it. */}
                  <SelectValue>{modelLabel}</SelectValue>
                </SelectTrigger>
                {modelItems}
              </Select>
            </ToolbarSetting>
            {effortLevels.length > 0 && (
              <ToolbarSetting label={t("node.effort")} icon={<Gauge className="w-3 h-3" />}>
                <Select disabled={isRunning} value={effortValue} onValueChange={handleEffortChange} onOpenChange={handleOpenChange}>
                  <SelectTrigger className={ghostPopoverTriggerClass}>
                    <SelectValue />
                  </SelectTrigger>
                  {effortItems}
                </Select>
              </ToolbarSetting>
            )}
            <ToolbarSetting label={t("txtcfg.preset")} icon={<LayoutTemplate className="w-3 h-3" />}>
              <Select disabled={isRunning} value={currentTemplateId} onValueChange={handleTemplateChange} onOpenChange={handleOpenChange}>
                <SelectTrigger className={ghostPopoverTriggerClass}>
                  <SelectValue />
                </SelectTrigger>
                {templateItems}
              </Select>
            </ToolbarSetting>
            <ToolbarSetting label={t("node.runs")} icon={<Repeat2 className="w-3 h-3" />}>
              <Select disabled={isRunning} value={String(repeatCount)} onValueChange={handleRepeatChange} onOpenChange={handleOpenChange}>
                <SelectTrigger className={ghostPopoverTriggerClass}>
                  <SelectValue />
                </SelectTrigger>
                {runsItems}
              </Select>
            </ToolbarSetting>
          </PopoverContent>
        </Popover>
        <RunNodeButton nodeId={nodeId} credits={credits} creditsEstimate={creditsEstimate} isRunning={isRunning} onRun={(nid) => runSingleNode?.(nid)} />
      </div>
    )
  }

  // ── Default mode: ghost selects ────────────────────────────────────────
  return (
    <div role="presentation" className={`${containerClass} gap-0.5`} style={toolbarTransform} onClick={(e) => e.stopPropagation()}>
      <PromptEditButton nodeId={nodeId} />
      {/* AI Model */}
      <Select disabled={isRunning} value={currentModel} onValueChange={handleModelChange} onOpenChange={handleOpenChange}>
        <SelectTrigger className={`${ghostTriggerClass} max-w-[150px]`} title={t("cfgshared.aiModel")}>
          <Sparkles className="opacity-70" />
          <SelectValue>{modelLabel}</SelectValue>
        </SelectTrigger>
        {modelItems}
      </Select>

      {/* Reasoning effort — only for models that declare levels */}
      {effortLevels.length > 0 && (
        <Select disabled={isRunning} value={effortValue} onValueChange={handleEffortChange} onOpenChange={handleOpenChange}>
          <SelectTrigger className={`${ghostTriggerClass} max-w-[130px]`} title={t("cfgshared.reasoningEffort")}>
            <Gauge className="opacity-70" />
            <SelectValue>{effortLabel}</SelectValue>
          </SelectTrigger>
          {effortItems}
        </Select>
      )}

      {/* Preset */}
      <Select disabled={isRunning} value={currentTemplateId} onValueChange={handleTemplateChange} onOpenChange={handleOpenChange}>
        <SelectTrigger className={`${ghostTriggerClass} max-w-[140px]`} title={t("txtcfg.preset")}>
          <LayoutTemplate className="opacity-70" />
          <SelectValue>{templateLabel}</SelectValue>
        </SelectTrigger>
        {templateItems}
      </Select>

      {/* # of runs */}
      <Select disabled={isRunning} value={String(repeatCount)} onValueChange={handleRepeatChange} onOpenChange={handleOpenChange}>
        <SelectTrigger className={ghostTriggerClass} title={t("txtcfg.numberOfRuns")}>
          <Repeat2 className="opacity-70" />
          <SelectValue>× {repeatCount}</SelectValue>
        </SelectTrigger>
        {runsItems}
      </Select>


      {/* Run button — credit × repeat multiplier baked in by RunNodeButton. */}
      <RunNodeButton nodeId={nodeId} credits={credits} creditsEstimate={creditsEstimate} isRunning={isRunning} onRun={(nid) => runSingleNode?.(nid)} />
    </div>
  )
}


/** Row inside the compact popover: small icon + label, full-width select under it. */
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
