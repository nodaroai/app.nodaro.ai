import type { SourceRow, SourcesResponse } from "@/ee/components/admin/journey/source-api"
import { SourceDot } from "@/ee/components/admin/journey/source-badge"
import { isUnknownSource, sourceColor, sourceFullLabel, sourceShortLabel } from "@/ee/components/admin/journey/sources"

/** A share as the chips print it: "12%", "<1%", "0%". */
export function shareText(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return "0%"
  const pct = (part / whole) * 100
  return pct < 1 ? "<1%" : `${Math.round(pct)}%`
}

function SourceChip({
  row,
  total,
  selected,
  onSelect,
}: {
  readonly row: SourceRow
  readonly total: number
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const unknown = isUnknownSource(row.key)
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      title={sourceFullLabel(row.key)}
      data-source={row.key}
      className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[7px] border px-2.5 text-[12.5px] transition-colors ${
        unknown ? "border-dashed text-muted-foreground" : "text-foreground"
      } ${selected ? "border-foreground bg-muted font-semibold" : "bg-card hover:bg-muted"}`}
    >
      {!unknown && <SourceDot sourceKey={row.key} />}
      <span>{sourceShortLabel(row.key)}</span>
      <span className="tabular-nums font-semibold">{row.users.toLocaleString()}</span>
      <span className="tabular-nums text-muted-foreground">{shareText(row.users, total)}</span>
    </button>
  )
}

/**
 * "Where they came from": one chip per source of the accounts that signed up
 * in the range (colour, count, share) over a thin stacked bar. A chip filters
 * the table to that source; clicking it again clears the filter.
 */
export function SourceBar({
  data,
  selectedKey,
  onSelect,
}: {
  readonly data: SourcesResponse | undefined
  readonly selectedKey: string | null
  readonly onSelect: (key: string | null) => void
}) {
  if (!data) {
    return (
      <section className="mb-3 space-y-2" aria-busy="true" aria-label="Where they came from">
        <div className="h-4 w-40 animate-pulse rounded bg-muted" />
        <div className="h-7 w-full animate-pulse rounded bg-muted" />
      </section>
    )
  }
  if (data.unavailable) {
    return (
      <p className="mb-3 text-xs text-muted-foreground">
        Where they came from: the source counts are not on this database yet.
      </p>
    )
  }
  const { total, sources } = data
  return (
    <section className="mb-3 space-y-2" aria-label="Where they came from">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold">Where they came from</h2>
        <span className="text-xs text-muted-foreground">{total.toLocaleString()} signed up</span>
      </div>
      {total === 0 ? (
        <p className="text-xs text-muted-foreground">Nobody signed up in this range.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {sources.map((row) => (
              <SourceChip
                key={row.key}
                row={row}
                total={total}
                selected={selectedKey === row.key}
                onSelect={() => onSelect(selectedKey === row.key ? null : row.key)}
              />
            ))}
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden data-testid="source-bar">
            {sources.map((row) => (
              <span
                key={row.key}
                className={isUnknownSource(row.key) ? "opacity-40" : ""}
                style={{ width: `${(row.users / total) * 100}%`, background: sourceColor(row.key) }}
              />
            ))}
          </div>
        </>
      )}
      {selectedKey && (
        <p className="text-xs text-muted-foreground">
          Showing <span className="font-medium text-foreground">{sourceShortLabel(selectedKey)}</span> ·{" "}
          <button type="button" className="underline" onClick={() => onSelect(null)}>
            Clear
          </button>
        </p>
      )}
    </section>
  )
}
