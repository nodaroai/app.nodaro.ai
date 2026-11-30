import { useId, useState } from "react"
import { Input } from "@/components/ui/input"
import type { SignupRange } from "@/ee/components/admin/journey/source-api"
import { customRange, localDayOf, presetRange, SIGNUP_PRESETS, type SignupPreset } from "./signup-range"

/** Today / 7 days / 30 days / All time, or From and To dates: the sign-up range of the table and its counts. */
export function SignupRangeFilter({
  preset,
  initialFrom = null,
  onChange,
}: {
  readonly preset: SignupPreset
  /** The start (ISO) a link opened the page with: shown in the From field. */
  readonly initialFrom?: string | null
  readonly onChange: (preset: SignupPreset, range: SignupRange) => void
}) {
  const [fromDay, setFromDay] = useState(() => (initialFrom ? localDayOf(initialFrom) : ""))
  const [toDay, setToDay] = useState("")
  const [invalid, setInvalid] = useState(false)
  const fieldId = useId()

  const pickDays = (nextFrom: string, nextTo: string) => {
    setFromDay(nextFrom)
    setToDay(nextTo)
    const range = customRange(nextFrom, nextTo)
    setInvalid(range === null)
    if (!range) return
    if (range.from === null && range.to === null) onChange("all", range)
    else onChange("custom", range)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-[12.5px]" role="group" aria-label="Signed up">
      <span className="text-muted-foreground">Signed up</span>
      <div className="inline-flex overflow-hidden rounded-[7px] border">
        {SIGNUP_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={preset === p.id}
            onClick={() => {
              setFromDay("")
              setToDay("")
              setInvalid(false)
              onChange(p.id, presetRange(p.id, Date.now()))
            }}
            className={`h-7 border-e px-2.5 font-medium last:border-e-0 transition-colors ${
              preset === p.id ? "bg-foreground text-background" : "bg-card text-foreground/80 hover:bg-muted"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <label htmlFor={`${fieldId}-from`} className="flex items-center gap-1.5 text-muted-foreground">
        From
        <Input
          id={`${fieldId}-from`}
          type="date"
          value={fromDay}
          onChange={(e) => pickDays(e.target.value, toDay)}
          className="h-7 w-[140px] text-xs"
          aria-label="Signed up from"
        />
      </label>
      <label htmlFor={`${fieldId}-to`} className="flex items-center gap-1.5 text-muted-foreground">
        To
        <Input
          id={`${fieldId}-to`}
          type="date"
          value={toDay}
          onChange={(e) => pickDays(fromDay, e.target.value)}
          className="h-7 w-[140px] text-xs"
          aria-label="Signed up to"
        />
      </label>
      {invalid && <span className="text-destructive">To comes before From.</span>}
    </div>
  )
}
