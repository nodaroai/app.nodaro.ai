import { Button } from "@/components/ui/button"
import { changeOf, changeText, offsetLabel, type Comparable } from "./compare"
import { rateText } from "./funnel-copy"

const fmt = (n: number) => n.toLocaleString("en-US")

/** Up is green and down is red: every number of the page is one where more is better. */
export function changeTone(change: number | null): string {
  if (change === null || Math.round(change * 100) === 0) return "text-muted-foreground"
  return change > 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"
}

/** What the page sets against the earlier days: each step's percentage of the step before, or its count. */
export type EarlierCompare = "share" | "count"

/** The one switch of the page for what is compared with the earlier days. */
export function CompareControls({ compare, onChange }: { readonly compare: EarlierCompare; readonly onChange: (compare: EarlierCompare) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Earlier days">
      <span className="text-sm text-muted-foreground me-1">Against earlier days, compare:</span>
      <Button size="sm" variant={compare === "share" ? "default" : "outline"} className="rounded-full" aria-pressed={compare === "share"} onClick={() => onChange("share")}>
        Percentages
      </Button>
      <Button size="sm" variant={compare === "count" ? "default" : "outline"} className="rounded-full" aria-pressed={compare === "count"} onClick={() => onChange("count")}>
        Counts
      </Button>
    </div>
  )
}

export interface EarlierValue {
  readonly offset: number
  /** Null while it loads, or when it is not counted over every day of its range. */
  readonly value: Comparable
}

/** A step's rate on the step before it (0–1), now and on the earlier days; null where there is none of the same step. */
export interface EarlierRate {
  readonly current: number | null
  readonly earlier: readonly EarlierValue[]
}

/**
 * One small line under a number: its change on the same days 7, 14 and 21 days
 * before, side by side. The earlier number itself is in each one's title.
 * Comparing percentages, a number that has a rate on the step before gives the
 * change of that rate instead, and the line starts with "rate"; a number with
 * no rate keeps the change of its count.
 */
export function Deltas({
  current,
  earlier,
  rate,
  rateBase,
  compare = "count",
  className,
}: {
  readonly current: Comparable
  readonly earlier: readonly EarlierValue[]
  readonly rateBase?: string
  readonly rate?: EarlierRate
  readonly compare?: EarlierCompare
  readonly className?: string
}) {
  if (earlier.length === 0) return null
  const rated = compare === "share" && rate !== undefined && rate.current !== null ? { current: rate.current, earlier: rate.earlier } : null
  return (
    <span className={`flex flex-wrap justify-end gap-x-2 text-xs font-normal tabular-nums ${className ?? ""}`} data-testid="deltas">
      {rated && <span className="text-muted-foreground">rate</span>}
      {earlier.map((e) => {
        const then = rated ? (rated.earlier.find((r) => r.offset === e.offset)?.value ?? null) : e.value
        const change = changeOf(rated ? rated.current : current, then)
        const count = e.value === null ? "not counted over these days" : fmt(e.value)
        const title = rated ? `${offsetLabel(e.offset)}: ${then === null ? "no rate of the same step" : rateText(then, rateBase)}; count ${count}` : `${offsetLabel(e.offset)}: ${count}`
        return (
          <span key={e.offset} className={changeTone(change)} title={title}>
            <span className="text-muted-foreground">{e.offset}d </span>
            {changeText(change)}
          </span>
        )
      })}
    </span>
  )
}
