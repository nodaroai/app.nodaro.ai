import { useId } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FUNNEL_CHANNEL_CHIPS } from "@/ee/components/admin/journey/channels"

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

/** The range both sections of the page read, both days included. */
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
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label htmlFor={`${fieldId}-from`} className="flex flex-col gap-1 text-xs text-muted-foreground">
        From
        <Input id={`${fieldId}-from`} type="date" value={fromDay} max={toDay} onChange={(e) => onChange({ fromDay: e.target.value, toDay })} className="h-8 w-[150px] text-sm" />
      </label>
      <label htmlFor={`${fieldId}-to`} className="flex flex-col gap-1 text-xs text-muted-foreground">
        To
        <Input id={`${fieldId}-to`} type="date" value={toDay} min={fromDay} onChange={(e) => onChange({ fromDay, toDay: e.target.value })} className="h-8 w-[150px] text-sm" />
      </label>
    </div>
  )
}
