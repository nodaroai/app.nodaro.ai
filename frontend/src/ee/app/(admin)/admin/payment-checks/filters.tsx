import { useId, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Choices } from "@/ee/components/admin/numbers/parts"
import type { OutcomeFilter, PurchaseCounts } from "@/ee/lib/payment-checks-types"
import { FILTERS, OUTCOME_FILTER_WORDS, PRESET_WORDS, type PeriodPreset } from "./copy"
import { isMeantDay, presetOf, presetRange, withFromDay, withToDay } from "./period"

/** What the page is filtered by. The days are date-input values, "" for none. */
export interface FilterState {
  readonly q: string
  readonly fromDay: string
  readonly toDay: string
  readonly outcome: OutcomeFilter
}

/** The longest search the route reads. */
const SEARCH_MAX = 120

const PRESETS: readonly PeriodPreset[] = ["day", "week", "all"]
const OUTCOMES: readonly OutcomeFilter[] = ["all", "paid", "locked", "refused", "declined"]

const LABEL = "text-xs font-semibold text-muted-foreground"

/**
 * One day of the period. A day picked from the calendar is taken at once. A
 * day TYPED is taken when the field is left or Enter is pressed: while it is
 * typed the input reports half-typed dates (day 2 on the way to 28), and
 * acting on those would move the other day and ask the server each keystroke.
 */
function DayInput({ id, value, onCommit }: { readonly id: string; readonly value: string; readonly onCommit: (day: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const typing = useRef(false)
  const commit = (day: string) => {
    typing.current = false
    setDraft(null)
    if (day !== value && isMeantDay(day)) onCommit(day)
  }
  return (
    <Input
      id={id}
      type="date"
      value={draft ?? value}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit(draft ?? value)
        else typing.current = true
      }}
      onChange={(e) => (typing.current ? setDraft(e.target.value) : commit(e.target.value))}
      onBlur={() => commit(draft ?? value)}
      className="w-[160px] text-foreground"
    />
  )
}

/**
 * Search, period and outcome. A quick period sets both days; the two date
 * inputs set any other, and one date alone picks a single day. Each outcome
 * says how many purchases of the search and the period ended that way.
 */
export function PaymentCheckFilters({
  state,
  counts,
  now,
  onChange,
}: {
  readonly state: FilterState
  /** Undefined until the first answer has come. */
  readonly counts: PurchaseCounts | undefined
  /** The moment "Today" and "7 days" are counted from. */
  readonly now: Date
  readonly onChange: (next: FilterState) => void
}) {
  const { say, dir } = useNumbersLanguage()
  const fieldId = useId()
  const range = { fromDay: state.fromDay, toDay: state.toDay }
  const outcomeLabel = (outcome: OutcomeFilter) => {
    const words = say(OUTCOME_FILTER_WORDS[outcome])
    return counts ? `${words} · ${(counts[outcome] ?? 0).toLocaleString("en-US")}` : words
  }
  return (
    <div className="space-y-2 rounded-xl border bg-card p-4">
      <div role="search" aria-label={say(FILTERS.aria)} className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <label htmlFor={`${fieldId}-search`} className={`flex min-w-0 flex-[1_1_220px] flex-col gap-1 ${LABEL}`}>
          {say(FILTERS.search)}
          <Input
            id={`${fieldId}-search`}
            type="search"
            dir="ltr"
            maxLength={SEARCH_MAX}
            value={state.q}
            placeholder={say(FILTERS.searchPlaceholder)}
            onChange={(e) => onChange({ ...state, q: e.target.value })}
            // What is typed (an email, an amount) reads left to right; the Hebrew hint still sits at the Hebrew start.
            className={`text-foreground ${dir === "rtl" ? "placeholder:text-end" : ""}`}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className={LABEL}>{say(FILTERS.period)}</span>
          <Choices<PeriodPreset | "custom">
            label={say(FILTERS.period)}
            value={presetOf(range, now)}
            options={PRESETS.map((preset) => ({ value: preset, label: say(PRESET_WORDS[preset]) }))}
            onChange={(preset) => {
              if (preset !== "custom") onChange({ ...state, ...presetRange(preset, now) })
            }}
          />
        </div>
        <label htmlFor={`${fieldId}-from`} className={`flex flex-col gap-1 ${LABEL}`}>
          {say(FILTERS.from)}
          <DayInput id={`${fieldId}-from`} value={state.fromDay} onCommit={(day) => onChange({ ...state, ...withFromDay(range, day) })} />
        </label>
        <label htmlFor={`${fieldId}-to`} className={`flex flex-col gap-1 ${LABEL}`}>
          {say(FILTERS.to)}
          <DayInput id={`${fieldId}-to`} value={state.toDay} onCommit={(day) => onChange({ ...state, ...withToDay(range, day) })} />
        </label>
        <div className="flex flex-col gap-1">
          <span className={LABEL}>{say(FILTERS.outcome)}</span>
          <Choices<OutcomeFilter>
            label={say(FILTERS.outcome)}
            value={state.outcome}
            options={OUTCOMES.map((outcome) => ({ value: outcome, label: outcomeLabel(outcome) }))}
            onChange={(outcome) => onChange({ ...state, outcome })}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{say(FILTERS.dayHint)}</p>
    </div>
  )
}
