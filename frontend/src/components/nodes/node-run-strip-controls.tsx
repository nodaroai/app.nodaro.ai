import type { ReactNode } from "react"
import { Sparkles, Ratio, Maximize2, Copy } from "lucide-react"
import { useT } from "@/lib/i18n"
import { PromptEditButton } from "./prompt-edit-button"
import { RunNodeButton } from "./run-node-button"
import { ModelSearchSelect } from "@/components/editor/config-panels/model-search-select"
import { LockableSelectItem } from "@/components/editor/config-panels/lockable-select-item"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
// AspectRatioItem is exported from aspect-ratio-selector.tsx (moved there from
// generate-image-quick-toolbar.tsx so the toolbar and this shared row render
// identical option rows). It needs only SelectItem + the local RatioIcon.
import { AspectRatioItem } from "@/components/editor/config-panels/aspect-ratio-selector"

export interface RunStripSelectOption {
  readonly value: string
  readonly label: string
  /** Why the option cannot be picked (already localized): listed greyed, with the reason. */
  readonly locked?: string | null
}

export interface NodeRunStripControlsProps {
  readonly nodeId: string
  readonly isRunning: boolean
  readonly credits?: number
  readonly onRun: (nodeId: string) => void
  /** Forwarded verbatim to the strip's RunNodeButton. */
  readonly runDisabled?: boolean
  readonly runDisabledReason?: string
  /** Optional dropdown open/close notifier — PILL presentation only (keeps the
   *  hover toolbar visible while a portaled menu is open). In-body omits it. */
  readonly onOpenChange?: (open: boolean) => void

  // Model
  readonly isMulti: boolean
  readonly modelLabel: string
  readonly currentProvider: string
  readonly modelOptions: readonly RunStripSelectOption[]
  readonly onModelChange: (v: string) => void
  /** Per-row capability tooltip for the model select (video threads
   *  `getVideoModelCapabilitiesTooltip`; image omits it). Preserves the
   *  existing per-toolbar model-row tooltip behavior byte-for-byte. */
  readonly modelGetTooltip?: (value: string) => string | undefined

  // Aspect / resolution / versions
  readonly aspectOptions: readonly RunStripSelectOption[]
  readonly currentAspect: string
  readonly aspectShort: string
  readonly onAspectChange: (v: string) => void
  readonly resolutionOptions?: readonly RunStripSelectOption[]
  readonly currentResolution: string
  readonly resolutionShort: string
  readonly onResolutionChange: (v: string) => void
  readonly repeatCount: number
  readonly onRepeatChange: (v: string) => void

  /** Provider-specific control rendered immediately AFTER the model select
   *  (e.g. video's Seedance-2 input-mode lever). Image omits it. Placed here so
   *  the in-strip order matches the original per-node toolbar exactly. */
  readonly afterModel?: ReactNode
  /** Provider-specific control rendered immediately AFTER the aspect select
   *  (e.g. video's Duration lever). Image omits it. */
  readonly afterAspect?: ReactNode
  /** Provider-specific control rendered immediately AFTER the resolution
   *  select (e.g. video's Seedance Draft lever, which locks resolution). */
  readonly afterResolution?: ReactNode

  /** Tailwind classes for the ghost select triggers (passed by the caller so
   *  pill and in-body can tune sizing). */
  readonly ghostTriggerClass: string

  /** Fields another node sets (a Settings input), → that node's label: their
   *  control shows the value but is fixed. */
  readonly lockedFields?: ReadonlyMap<string, string>
  /** Fields the run itself fixes (a Seedance edit keeps its clip's shape), →
   *  why, already localized: their control shows the run's value, fixed, and
   *  says why on hover. */
  readonly fixedFields?: ReadonlyMap<string, string>
}

export function NodeRunStripControls(props: NodeRunStripControlsProps) {
  const t = useT()
  const onOpen = props.onOpenChange
  const lockedBy = (field: string): string | undefined => props.lockedFields?.get(field)
  const fixedBy = (field: string): string | undefined => props.fixedFields?.get(field)
  const lockedTitle = (field: string): string | undefined => {
    const source = lockedBy(field)
    return source !== undefined ? t("node.fromSource", { source }) : fixedBy(field)
  }
  return (
    <>
      <PromptEditButton nodeId={props.nodeId} />

      {props.isMulti ? (
        <span
          className="flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] cursor-default whitespace-nowrap text-neutral-900/70 dark:text-white/70"
          title={t("node.multiProvider")}
        >
          <Sparkles className="w-3 h-3 opacity-70" />
          {props.modelLabel}
        </span>
      ) : (
        <ModelSearchSelect
          disabled={props.isRunning || lockedBy("provider") !== undefined}
          value={props.currentProvider}
          onChange={props.onModelChange}
          onOpenChange={onOpen}
          options={props.modelOptions as never}
          getTooltip={props.modelGetTooltip}
          triggerLabel={props.modelLabel}
          triggerIcon={<Sparkles className="opacity-70" />}
          triggerClassName={`${props.ghostTriggerClass} max-w-[180px]`}
          contentClassName="node-menu-surface"
          ariaLabel={t("node.model")}
        />
      )}

      {props.afterModel}

      {props.aspectOptions.length > 0 && (
        <Select disabled={props.isRunning || lockedBy("aspectRatio") !== undefined || fixedBy("aspectRatio") !== undefined} value={props.currentAspect} onValueChange={props.onAspectChange} onOpenChange={onOpen}>
          <SelectTrigger className={props.ghostTriggerClass} title={lockedTitle("aspectRatio")}>
            <Ratio className="opacity-70" />
            <SelectValue>{props.aspectShort}</SelectValue>
          </SelectTrigger>
          <SelectContent className="node-menu-surface">
            {props.aspectOptions.map((opt) => (
              <AspectRatioItem key={opt.value} value={opt.value} label={opt.label} />
            ))}
          </SelectContent>
        </Select>
      )}

      {props.afterAspect}

      {props.resolutionOptions && props.resolutionOptions.length > 0 && (
        <Select disabled={props.isRunning} value={props.currentResolution} onValueChange={props.onResolutionChange} onOpenChange={onOpen}>
          <SelectTrigger className={props.ghostTriggerClass}>
            <Maximize2 className="opacity-70" />
            <SelectValue>{props.resolutionShort}</SelectValue>
          </SelectTrigger>
          <SelectContent className="node-menu-surface">
            {props.resolutionOptions.map((opt) => (
              <LockableSelectItem key={opt.value} value={opt.value} locked={opt.locked} className="text-xs">{opt.label}</LockableSelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {props.afterResolution}

      <Select disabled={props.isRunning} value={String(props.repeatCount)} onValueChange={props.onRepeatChange} onOpenChange={onOpen}>
        <SelectTrigger className={props.ghostTriggerClass} title={t("node.versionsPerRun")}>
          <Copy className="opacity-70" />
          <SelectValue>× {props.repeatCount}</SelectValue>
        </SelectTrigger>
        <SelectContent className="node-menu-surface">
          {[1, 2, 3, 4].map((n) => (
            <SelectItem key={n} value={String(n)} className="text-xs">× {n}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <RunNodeButton
        nodeId={props.nodeId}
        credits={props.credits}
        isRunning={props.isRunning}
        onRun={props.onRun}
        disabled={props.runDisabled}
        disabledReason={props.runDisabledReason}
      />
    </>
  )
}
