import { useContext, useEffect, useMemo, useRef, useState } from "react"
import { AutoCorrectContext } from "./auto-correct-context"
import {
  allQuickConfigOptions,
  isInQuickConfigRange,
  quickConfigChoicePatch,
  quickConfigRetainedOption,
  quickConfigSnapPatch,
  quickConfigSnapWrite,
  readQuickConfigValue,
  resolveQuickConfigOptions,
  type NodeQuickConfigControl,
  type QuickConfigContext,
  type QuickConfigOption,
} from "@/components/nodes/node-quick-configs"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { repickForgets } from "@/lib/retired-choices"
import { GlassCard } from "./output-cards/shared"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { ClampedNumberInput } from "@/components/ui/clamped-number-input"
import { useT } from "@/lib/i18n"
import { useLocalizeOptionLabel } from "@/lib/i18n/labels"
import { cn } from "@/lib/utils"

const LABEL_CLS = "text-xs font-medium text-muted-foreground uppercase tracking-wider"
/** The Select value of the "Custom…" item: it opens the number editor and never writes. */
const CUSTOM = "__custom__"

/** The graph a whole run executes and the nodes it makes, as an app's page starts it (`runGraphOf`, hooks/use-live-run-estimate.ts). */
export type RunGraph = Omit<QuickConfigContext, "nodeId">

export interface QuickFieldCardProps {
  readonly control: NodeQuickConfigControl
  /** The node's data with this run's values on top — the options are the ones the node can take NOW. */
  readonly nodeData: Record<string, unknown>
  /** The node the card sets and the graph of its run, where the page has one: read by a control whose options follow what the run starts from (`readsRunStart`), by no other. */
  readonly nodeId?: string
  readonly runGraph?: RunGraph
  /** The publisher's restriction (node-data values), if any. */
  readonly allowedValues?: ReadonlyArray<string | number | boolean>
  readonly readOnly?: boolean
  readonly customLabel?: string
  /** Applies a node-data patch: a choice may write more than the field itself (Draft also pins 480p). */
  readonly onPatch: (patch: Record<string, unknown>) => void
}

/**
 * A published app's card for a field derived from a quick-strip control (presentation/exposable-fields.ts).
 * It is the strip's dropdown in app form, through the same functions: the option list for the node's current
 * data, `quickConfigChoicePatch` for a choice and `quickConfigSnapPatch` for a value the current model cannot
 * take — so changing the model on the app never leaves the previous model's resolution or aspect behind for the
 * route to reject. Two app-only rules:
 *  - a restriction filters the options, and an UNSET field whose run value (the strip's `defaultValue`) is not
 *    allowed is moved onto the first allowed option — otherwise the run would quietly use a model the publisher
 *    ruled out (nothing is submitted, so the server has nothing to check) — onto an OPEN option only, never a
 *    greyed one; with none open it stays unset;
 *  - when every allowed value is unavailable here (withheld from this deployment or greyed) the card stays,
 *    showing the value with why, so the user sees which field stops the run;
 *  - read-only never writes.
 */
export function QuickFieldCard({ control, nodeData, nodeId, runGraph, allowedValues, readOnly, customLabel, onPatch }: QuickFieldCardProps) {
  const t = useT()
  const localizeOption = useLocalizeOptionLabel()
  const onPatchRef = useRef(onPatch)
  onPatchRef.current = onPatch
  const [customOpen, setCustomOpen] = useState(false)

  // The model menus hide what the deployment does not offer; the set lands
  // after the first paint, so the version is the memo's dependency.
  const availability = useSurfaceAvailability()
  const graph = control.readsRunStart ? runGraph : undefined
  const ctx = useMemo<QuickConfigContext | undefined>(() => (graph && nodeId !== undefined ? { ...graph, nodeId } : undefined), [graph, nodeId])
  const options = useMemo<ReadonlyArray<QuickConfigOption>>(() => {
    const all = resolveQuickConfigOptions(control, nodeData, ctx)
    if (!allowedValues) return all
    return all.filter((o) => allowedValues.some((av) => String(av) === o.value))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `availability` is the version the filter reads through
  }, [control, nodeData, ctx, allowedValues, availability])

  // Everything the control declares that the publisher allows, offered here or not.
  const allowedAll = useMemo<ReadonlyArray<QuickConfigOption>>(() => {
    const all = allQuickConfigOptions(control, nodeData, ctx)
    return allowedValues ? all.filter((o) => allowedValues.some((av) => String(av) === o.value)) : all
  }, [control, nodeData, ctx, allowedValues])
  // The options a run can take: offered here and not greyed.
  const open = useMemo(() => options.filter((o) => !o.disabled), [options])
  // The field has allowed values, but none this install can run.
  const blocked = open.length === 0 && allowedAll.length > 0

  const stored = readQuickConfigValue(control, nodeData)
  const heldValue = stored !== "" ? stored : (control.defaultFor?.(nodeData) ?? control.defaultValue ?? "")
  // What the run makes of it, where that differs (`shown`): displayed, as on the node's strip.
  const effective = control.shown ? control.shown(heldValue, nodeData, ctx) : heldValue

  const autoCorrect = useContext(AutoCorrectContext)

  // A retired value the node keeps (not listed, still runs) stays put — unless
  // the publisher's restriction rules it out, when it snaps like any other.
  const retained = quickConfigRetainedOption(control, stored)
  const keepRetained = retained !== undefined && (!allowedValues || allowedValues.some((av) => String(av) === stored))

  useEffect(() => {
    if (readOnly || !autoCorrect) return
    const snap = quickConfigSnapPatch(keepRetained ? control : { ...control, retainedOptions: undefined }, stored, options, nodeData, ctx)
    if (snap) {
      onPatchRef.current(snap)
      return
    }
    // Only ever onto an option the run can take: a greyed one would be refused.
    if (stored === "" && allowedValues && open.length > 0 && !open.some((o) => o.value === effective)) {
      // A field with a model's own default never lands on Auto by itself.
      const first = (control.defaultFor ? open.find((o) => o.value !== "auto") : undefined) ?? open[0]!
      onPatchRef.current(quickConfigSnapWrite(control, first.value))
    }
  }, [control, stored, effective, options, open, nodeData, ctx, allowedValues, readOnly, autoCorrect, keepRetained])

  const unavailableHere = t("vidcfg.nodaroModeTransparentUnavailable")
  if (blocked) {
    // The value the node holds, else the one it runs as when the publisher allows it, else the first allowed.
    const value = stored !== "" ? stored : allowedAll.some((o) => o.value === effective) ? effective : allowedAll[0]!.value
    const held = allowedAll.find((o) => o.value === value) ?? allQuickConfigOptions(control, nodeData, ctx).find((o) => o.value === value)
    const reasonOf = (o: QuickConfigOption) => (o.disabled && o.reason ? o.reason : unavailableHere)
    const label = customLabel ?? control.ariaLabel
    return (
      <GlassCard>
        <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
        <Select value={undefined} onValueChange={() => undefined} disabled={readOnly}>
          <SelectTrigger className={cn("w-full", readOnly && "opacity-70 cursor-default")} aria-label={label}>
            <SelectValue placeholder={held ? localizeOption(held.label) : value} />
          </SelectTrigger>
          <SelectContent>
            {allowedAll.map((o) => (
              <SelectItem key={o.value} value={o.value} className="opacity-60 cursor-not-allowed" aria-disabled title={reasonOf(o)}>
                <span>{localizeOption(o.label)}</span>
                <span className="ms-1.5 text-xs text-muted-foreground">- {reasonOf(o)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="mt-1.5 text-xs text-muted-foreground" role="note">
          {held?.disabled && held.reason ? held.reason : unavailableHere}
        </p>
      </GlassCard>
    )
  }
  if (options.length === 0) return null

  // An in-range custom value (a panel slider's 46s) is valid though no preset lists it: show it as it is.
  const listed = options.some((o) => o.value === effective)
  const shown: ReadonlyArray<QuickConfigOption> =
    !listed && effective !== "" && isInQuickConfigRange(control, effective)
      ? [...options, { value: effective, label: `${effective}${control.customRange?.unit ?? ""}` }]
      : options
  const current = shown.find((o) => o.value === effective)
  // Labels the trigger only; the menu still never lists it — a retired value,
  // a model the deployment hides that the node still holds, or what the run
  // makes with no row in the menu (Kling 3.0's 4K), named as it is.
  const shownCurrent =
    current ??
    (keepRetained ? retained : undefined) ??
    allQuickConfigOptions(control, nodeData, ctx).find((o) => o.value === effective) ??
    (control.shown && effective !== "" ? { value: effective, label: effective } : undefined)
  const label = customLabel ?? control.ariaLabel
  const range = control.customRange
  // The strip's "Custom…": any in-range number, through the same slider + clamped input pair.
  const showCustom = range !== undefined && (customOpen || (!listed && effective !== "" && isInQuickConfigRange(control, effective)))
  const customValue = isInQuickConfigRange(control, effective) ? Number(effective) : (range?.min ?? 0)
  const writeChoice = (v: string) => onPatchRef.current(quickConfigChoicePatch(control, v, nodeData))

  return (
    <GlassCard>
      <Label className={cn(LABEL_CLS, "mb-2 block")}>{label}</Label>
      <Select
        value={current ? effective : undefined}
        onValueChange={(v) => {
          if (v === CUSTOM) {
            setCustomOpen(true)
            return
          }
          if (shown.find((o) => o.value === v)?.disabled) return
          writeChoice(v)
        }}
        // The value it already holds, picked again: a pick as the strip's is,
        // so it forgets the retired value the node was saved on in this field.
        onRepick={(v) => {
          if (shown.find((o) => o.value === v)?.disabled) return
          repickForgets(nodeData, control.field, (patch) => onPatchRef.current(patch))()
        }}
        disabled={readOnly}
      >
        <SelectTrigger className={cn("w-full", readOnly && "opacity-70 cursor-default")} aria-label={label}>
          {/* An unlisted retained value leaves the Select without a value, so Radix shows the placeholder: name it there. */}
          <SelectValue placeholder={shownCurrent && !current ? localizeOption(shownCurrent.label) : t("present.selectFieldPlaceholder", { label: label.toLowerCase() })}>
            {shownCurrent ? localizeOption(shownCurrent.label) : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {shown.map((o) => {
            const note = o.disabled ? o.reason : o.description
            return (
              <SelectItem
                key={o.value}
                value={o.value}
                className={o.disabled ? "opacity-60 cursor-not-allowed" : undefined}
                {...(o.disabled ? { "aria-disabled": true, title: o.reason } : {})}
              >
                <span>{localizeOption(o.label)}</span>
                {note && <span className="ms-1.5 text-xs text-muted-foreground">- {note}</span>}
              </SelectItem>
            )
          })}
          {range && <SelectItem value={CUSTOM}>{t("node.customEllipsis")}</SelectItem>}
        </SelectContent>
      </Select>
      {showCustom && range && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="range"
            min={range.min}
            max={range.max}
            step={range.step ?? 1}
            value={customValue}
            disabled={readOnly}
            onChange={(e) => writeChoice(e.target.value)}
            className="flex-1 h-1.5 rounded-lg cursor-pointer accent-[#ff0073]"
            aria-label={t("node.customAria", { label })}
          />
          <ClampedNumberInput
            min={range.min}
            max={range.max}
            step={range.step ?? 1}
            value={customValue}
            disabled={readOnly}
            onCommit={(n) => {
              if (n !== undefined) writeChoice(String(n))
            }}
            className="w-20 h-8 text-xs shrink-0"
            aria-label={t("node.customValueAria", { label })}
          />
        </div>
      )}
    </GlassCard>
  )
}
