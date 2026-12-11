"use client"

import { useT } from "@/lib/i18n"
import { useLocalizeModelDescription } from "@/lib/i18n/labels"
import { useMemo, useState, type ReactNode } from "react"
import { Check, ChevronsUpDown, Lock } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { useModelCreditRange } from "@/hooks/use-model-credit-range"
import { formatCreditBadge } from "@/components/editor/config-panels/model-options"
import { modelSearchHaystack, modelMatchesQuery, modelMakerIdFor } from "@/lib/model-search"
import { useProviderSafeLabel } from "@/lib/provider-details-cache"
import { MakerMark } from "./maker-mark"

export type ModelOption = {
  value: string
  label: string
  desc?: string
  tooltip?: string
  /** Why the option cannot be picked (already localized). The row stays listed,
   *  greyed, with the reason under it, and picking it does nothing. */
  locked?: string | null
}

interface ModelSearchSelectProps {
  value: string
  onChange: (value: string) => void
  options: readonly ModelOption[]
  /** Computes a hover tooltip for a row when the option itself carries none. */
  getTooltip?: (value: string) => string | undefined
  /** Controlled-open plumbing (the canvas quick toolbars use this). Falls back
   *  to internal state when omitted. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  triggerClassName?: string
  /** Merged into PopoverContent — e.g. "z-[9999]" for pickers inside a modal. */
  contentClassName?: string
  /** Overrides the trigger's displayed label (e.g. "3 models"). */
  triggerLabel?: ReactNode
  triggerIcon?: ReactNode
  align?: "start" | "center" | "end"
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  /** Locks rows by value (e.g. the free-credit video limits): the reason, or null. */
  lockFor?: (value: string) => string | null
}

export function ModelSearchSelect({
  value,
  onChange,
  options,
  getTooltip,
  open,
  onOpenChange,
  triggerClassName,
  contentClassName,
  triggerLabel,
  triggerIcon,
  align = "start",
  ariaLabel,
  placeholder,
  disabled,
  lockFor,
}: ModelSearchSelectProps) {
  const t = useT()
  const [internalOpen, setInternalOpen] = useState(false)
  const isOpen = open ?? internalOpen
  const [query, setQuery] = useState("")

  const setOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next)
    onOpenChange?.(next)
    if (!next) setQuery("")
  }

  const selected = options.find((o) => o.value === value)
  const display = triggerLabel ?? selected?.label ?? value
  // Resolved per render (NOT a module-scope const / param default): the search
  // hint is chrome copy, so it has to follow a live language switch instead of
  // freezing on whatever locale the store held when this module was imported.
  const inputPlaceholder = placeholder ?? t("cfgshared.modelSearchPlaceholder")

  // A row is found by its description as the row shows it: where the
  // deployment hides its provider details, a provider's name the line leaves
  // out finds nothing either.
  const shownDescription = useProviderSafeLabel()
  const filtered = useMemo(() => {
    const q = query.trim()
    if (!q) return options
    return options.filter((o) => modelMatchesQuery(searchedText(o, shownDescription), q))
  }, [options, query, shownDescription])

  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={isOpen}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn("w-full justify-between font-normal", triggerClassName)}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {triggerIcon ?? (selected && triggerLabel === undefined ? <MakerMark modelId={selected.value} /> : null)}
            <span className="truncate">{display}</span>
          </span>
          <ChevronsUpDown className="ms-1 size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align={align} className={cn("w-[350px] p-0", contentClassName)}>
        {/* Command ships its own `bg-popover`; make it transparent so it
            inherits the PopoverContent surface — that's #101010 when the caller
            passes `node-menu-surface` (node bottom-toolbar) and the default
            popover color elsewhere (config panel). Single fix for both. */}
        <Command shouldFilter={false} className="bg-transparent">
          {/* Keep the search hint quiet: it's a placeholder, so dim it to
              `muted-foreground/50` so it reads clearly below the model names
              and their descriptions rather than competing with them. */}
          <CommandInput value={query} onValueChange={setQuery} placeholder={inputPlaceholder} className="placeholder:text-muted-foreground/50" />
          <CommandList>
            {filtered.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">{t("cfgshared.noModelsMatch")}</div>
            ) : (
              filtered.map((o) => (
                <ModelCommandItem
                  key={o.value}
                  option={o}
                  selected={o.value === value}
                  tooltip={o.tooltip ?? getTooltip?.(o.value)}
                  locked={o.locked ?? lockFor?.(o.value) ?? null}
                  onSelect={() => {
                    if (o.locked ?? lockFor?.(o.value)) return
                    onChange(o.value)
                    setOpen(false)
                  }}
                />
              ))
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/**
 * What a row is found by: the catalog's search words for its model (its id,
 * its name, its maker, what it offers) and its English description as `shown`
 * gives it, the description the row shows before it is translated. The
 * description never goes into the shared haystack, whose cache keeps the
 * first text it is given for a model for the whole session.
 */
function searchedText(option: ModelOption, shown: (text: string) => string): string {
  const words = modelSearchHaystack(option.value, option.label)
  return option.desc ? `${words} ${shown(option.desc).toLowerCase()}` : words
}

/**
 * Fresh reimplementation of ModelSelectOption's look as a cmdk row.
 * NOT a reuse of SelectItemWithMeta — that is a Radix Select.Item and throws
 * outside a <Select> context.
 */
function ModelCommandItem({
  option,
  selected,
  tooltip,
  locked,
  onSelect,
}: {
  option: ModelOption
  selected: boolean
  tooltip?: string
  locked: string | null
  onSelect: () => void
}) {
  const badge = formatCreditBadge(option.value, useModelCredits(option.value), useModelCreditRange(option.value))
  const localizeDesc = useLocalizeModelDescription()
  // The description and lock lines start under the label: past the check (14px)
  // and, when the row draws a maker mark, the mark (16px), each with an 8px gap.
  const indent = modelMakerIdFor(option.value) ? "ps-[2.875rem]" : "ps-[1.375rem]"

  const item = (
    <CommandItem
      value={option.value}
      onSelect={onSelect}
      aria-disabled={locked ? true : undefined}
      className={cn("flex-col items-start gap-0.5 py-2", locked && "cursor-not-allowed opacity-60")}
    >
      <span className="flex w-full items-center gap-2">
        {locked ? (
          <Lock className="size-3.5 shrink-0" />
        ) : (
          <Check className={cn("size-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")} />
        )}
        <MakerMark modelId={option.value} />
        <span className="truncate">{option.label}</span>
        {badge && (
          <span className="ms-auto text-[11px] tabular-nums text-muted-foreground">{badge}</span>
        )}
      </span>
      {option.desc && (
        <span className={cn(indent, "text-[11px] leading-tight text-muted-foreground")}>
          {localizeDesc(option.desc)}
        </span>
      )}
      {locked && (
        <span className={cn(indent, "text-[11px] leading-tight text-amber-600 dark:text-amber-400")}>{locked}</span>
      )}
    </CommandItem>
  )

  const tip = tooltip ? localizeDesc(tooltip) : option.desc ? localizeDesc(option.desc) : undefined
  if (!tip) return item

  return (
    <TooltipProvider delayDuration={2000}>
      <Tooltip>
        <TooltipTrigger asChild>{item}</TooltipTrigger>
        <TooltipContent side="right" className="max-w-[260px] whitespace-pre-line">
          {tip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
