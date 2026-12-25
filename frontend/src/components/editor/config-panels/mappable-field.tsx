"use client"

import { useT, tx } from "@/lib/i18n"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { useId, memo } from "react"
import { Link2 } from "lucide-react"
import { Label } from "@/components/ui/label"
import {
  MappableFieldCtx,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { FieldMappings } from "@/types/nodes"
import { CompareModelsLink } from "@/components/editor/node-docs/compare-models-link"
import { getCompatibleSources } from "./helpers"
import { useWiredSettingField } from "./wired-settings-context"
import type { SourceNodeInfo } from "./types"

/**
 * Wraps a config input with a "Manual / <source>" source picker so the user
 * can bind the field to any upstream text node without wiring its output via
 * the prompt textarea. When mapped, the inline control is swapped for a
 * read-only preview and the underlying input is disabled via context — this
 * prevents typing into a field whose value comes from a source the user
 * explicitly selected.
 */
export const MappableField = memo(function MappableField({
  field,
  label,
  sources,
  fieldMappings,
  onMapField,
  providerCategory,
  labelAction,
  wiredHandleId,
  note,
  children,
}: {
  readonly field: string
  readonly label: string
  readonly sources: ReadonlyArray<SourceNodeInfo>
  readonly fieldMappings: FieldMappings
  readonly onMapField: (field: string, sourceNodeId: string | null) => void
  readonly providerCategory?: string
  readonly labelAction?: React.ReactNode
  /** The node's own input pip for this field (e.g. `field-tone`). A wire into
   *  it sets the field at run time and wins over the source menu, so while it
   *  is wired the field shows that source, read-only, and the menu is hidden. */
  readonly wiredHandleId?: string
  /** A note under the field about the value its own control holds (the model a
   *  retired one runs as). While a source sets the field, that value is not
   *  what runs, so the note goes with the control. */
  readonly note?: React.ReactNode
  readonly children: React.ReactNode
}) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const baseId = useId()
  const labelId = `${baseId}-label`
  const triggerId = `${baseId}-trigger`
  const compatible = getCompatibleSources(field, sources, providerCategory)
  const wired = wiredHandleId ? sources.find((s) => s.targetHandle === wiredHandleId) : undefined
  // A Generation Settings node wired into the node's Settings input sets this
  // field at run time over the menu and the typed value (as a field pip does).
  const settingsField = useWiredSettingField(field)
  const settingsWire = wired ? undefined : settingsField
  const wiredLabel = wired?.label ?? settingsWire?.label
  const mapping = fieldMappings[field]
  const mappedSource = wired ?? (!settingsWire && mapping ? compatible.find((s) => s.id === mapping.sourceNodeId) : undefined)
  const mappedValue = settingsWire ? settingsWire.value : mappedSource?.value
  const isMapped = !!mappedSource || !!settingsWire

  const card = (
    <div className="rounded-xl border border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2 mb-1.5 min-h-[22px]">
        <div className="flex items-center gap-1.5">
          <Label id={labelId} htmlFor={triggerId} className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{label}</Label>
        </div>
        <div className="flex items-center gap-1">
          {/* The node's model picker: "Compare models ↗" to its docs page's
              #models (self-hides without that section or outside the panel). */}
          {field === "provider" && <CompareModelsLink />}
          {labelAction}
          {wiredLabel !== undefined && (
            <span className="inline-flex h-5 max-w-[160px] items-center gap-1 rounded-md bg-[#ff0073]/10 px-1.5 text-[11px] font-medium text-primary-ink dark:bg-[#ff0073]/15 dark:text-[#ff6aa5]">
              <Link2 className="size-2.5 shrink-0" />
              <span className="truncate">{localizeNode(wiredLabel)}</span>
            </span>
          )}
          {wiredLabel === undefined && compatible.length > 0 && (
            <Select
              value={mapping?.sourceNodeId ?? "__manual__"}
              onValueChange={(v) => onMapField(field, v === "__manual__" ? null : v)}
            >
              <SelectTrigger
                aria-label={t("cfgshared.fieldSourceAria", { label })}
                className={`h-5 text-[11px] leading-none w-auto max-w-[160px] px-1.5 py-0 gap-1 shrink-0 rounded-md border-0 font-medium transition-colors ${
                  isMapped
                    ? "bg-[#ff0073]/10 text-primary-ink hover:bg-[#ff0073]/15 dark:bg-[#ff0073]/15 dark:text-[#ff6aa5]"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-[#2D2D2D] dark:text-[#94A3B8] dark:hover:bg-[#3a3a3a]"
                }`}
              >
                {isMapped && <Link2 className="size-2.5 shrink-0" />}
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-white dark:bg-[#1E1E1E] border-gray-200 dark:border-[#2D2D2D] min-w-[160px]">
                <SelectItem value="__manual__" className="text-[11px]">{tx("audiocfg.manual")}</SelectItem>
                {compatible.map((s) => (
                  <SelectItem key={s.id} value={s.id} className="text-[11px]">
                    {localizeNode(s.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      {isMapped ? (
        <div className="flex items-start gap-1.5 rounded-lg bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D] px-2.5 py-2">
          <Link2 className="size-3 mt-0.5 shrink-0 text-primary-ink" />
          <p className={`text-xs break-words whitespace-pre-wrap flex-1 min-w-0 ${settingsWire?.refused ? "text-red-600 dark:text-red-400" : "text-gray-600 dark:text-[#94A3B8]"}`}>
            {mappedValue || <span className="italic text-gray-400">{tx("cfgshared.sourceNoValueYet")}</span>}
            {settingsWire?.refused && (
              <span className="mt-1 block text-[11px]">
                {t("node.settingsProviderRefused", { model: settingsWire.value, source: localizeNode(settingsWire.label) })}
              </span>
            )}
          </p>
        </div>
      ) : (
        <MappableFieldCtx.Provider value={{ labelId, triggerId, title: label }}>
          {children}
        </MappableFieldCtx.Provider>
      )}
    </div>
  )
  return (
    <>
      {card}
      {!isMapped && note}
    </>
  )
})
