import { changeOf, changeText, offsetLabel, type Comparable } from "./compare"

const fmt = (n: number) => n.toLocaleString("en-US")

/** Up is green and down is red: every number of the page is one where more is better. */
export function changeTone(change: number | null): string {
  if (change === null || Math.round(change * 100) === 0) return "text-muted-foreground"
  return change > 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"
}

export interface EarlierValue {
  readonly offset: number
  /** Null while it loads, or when it is not counted over every day of its range. */
  readonly value: Comparable
}

/**
 * One small line under a number: its change on the same days 7, 14 and 21 days
 * before, side by side. The earlier number itself is in each one's title.
 */
export function Deltas({ current, earlier, className }: { readonly current: Comparable; readonly earlier: readonly EarlierValue[]; readonly className?: string }) {
  if (earlier.length === 0) return null
  return (
    <span className={`flex flex-wrap justify-end gap-x-2 text-xs font-normal tabular-nums ${className ?? ""}`} data-testid="deltas">
      {earlier.map((e) => {
        const change = changeOf(current, e.value)
        return (
          <span key={e.offset} className={changeTone(change)} title={`${offsetLabel(e.offset)}: ${e.value === null ? "not counted over these days" : fmt(e.value)}`}>
            <span className="text-muted-foreground">{e.offset}d </span>
            {changeText(change)}
          </span>
        )
      })}
    </span>
  )
}
