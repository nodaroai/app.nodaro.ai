import { useId } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FUNNEL_CHANNEL_CHIPS } from "@/ee/components/admin/journey/channels"
import { inputDay } from "./funnel-copy"
import { daysIn, presetOf, presetRange, RANGE_PRESETS, stepRange } from "./range-presets"

const ANY = "__any__"

export interface FunnelFilterState {
  readonly chip: string
  readonly fromDay: string
  readonly toDay: string
  readonly source: string
  readonly campaign: string
  readonly landing: string
}

function OptionSelect({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string
  readonly value: string
  readonly options: readonly string[]
  readonly onChange: (value: string) => void
}) {
  // A value the range no longer lists stays selectable, so the filter never vanishes from under the admin.
  const listed = value && !options.includes(value) ? [value, ...options] : options
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Select value={value || ANY} onValueChange={(v) => onChange(v === ANY ? "" : v)}>
        <SelectTrigger className="h-8 w-[180px] text-sm text-foreground" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="z-[9999] max-h-72">
          <SelectItem value={ANY}>Any</SelectItem>
          {listed.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  )
}

export function FunnelFilters({
  state,
  options,
  onChange,
}: {
  readonly state: FunnelFilterState
  readonly options: { readonly sources: readonly string[]; readonly campaigns: readonly string[]; readonly landings: readonly string[] }
  readonly onChange: (next: FunnelFilterState) => void
}) {
  const set = (patch: Partial<FunnelFilterState>) => onChange({ ...state, ...patch })
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Channel">
        <span className="text-sm text-muted-foreground me-1">Came from:</span>
        {FUNNEL_CHANNEL_CHIPS.map((chip) => (
          <Button
            key={chip.id}
            size="sm"
            variant={state.chip === chip.id ? "default" : "outline"}
            className="rounded-full"
            aria-pressed={state.chip === chip.id}
            onClick={() => set({ chip: chip.id })}
          >
            {chip.label}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <OptionSelect label="Source" value={state.source} options={options.sources} onChange={(source) => set({ source })} />
        <OptionSelect label="Campaign" value={state.campaign} options={options.campaigns} onChange={(campaign) => set({ campaign })} />
        <OptionSelect label="Landing page" value={state.landing} options={options.landings} onChange={(landing) => set({ landing })} />
      </div>
    </div>
  )
}

/**
 * The days every section of the page reads, both included: one press for the
 * usual ranges, arrows that step the range by its own length, and two dates
 * for anything else. A single day is a range of one.
 */
export function RangeInputs({
  fromDay,
  toDay,
  onChange,
}: {
  readonly fromDay: string
  readonly toDay: string
  readonly onChange: (next: { readonly fromDay: string; readonly toDay: string }) => void
}) {
  const fieldId = useId()
  const today = inputDay(new Date())
  const range = { fromDay, toDay }
  const pressed = presetOf(range, today)
  const length = daysIn(range)
  const earlier = stepRange(range, -1, today)
  const later = stepRange(range, 1, today)
  const lengthText = length === 1 ? "1 day" : `${length} days`
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Days">
        {RANGE_PRESETS.map((p) => (
          <Button key={p.id} size="sm" variant={pressed === p.id ? "default" : "outline"} className="rounded-full" aria-pressed={pressed === p.id} onClick={() => onChange(presetRange(p.id, today))}>
            {p.label}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={!earlier} aria-label={`The ${lengthText} before`} onClick={() => earlier && onChange(earlier)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <label htmlFor={`${fieldId}-from`} className="flex flex-col gap-1 text-xs text-muted-foreground">
          From
          <Input id={`${fieldId}-from`} type="date" value={fromDay} max={toDay} onChange={(e) => onChange({ fromDay: e.target.value, toDay })} className="h-8 w-[150px] text-sm" />
        </label>
        <label htmlFor={`${fieldId}-to`} className="flex flex-col gap-1 text-xs text-muted-foreground">
          To
          <Input id={`${fieldId}-to`} type="date" value={toDay} min={fromDay} onChange={(e) => onChange({ fromDay, toDay: e.target.value })} className="h-8 w-[150px] text-sm" />
        </label>
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={!later} aria-label={`The ${lengthText} after`} onClick={() => later && onChange(later)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        {length > 0 && <span className="pb-1.5 text-sm text-muted-foreground">{lengthText}</span>}
      </div>
    </div>
  )
}
