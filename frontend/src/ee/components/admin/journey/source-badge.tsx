import { isUnknownSource, sourceColor, sourceFullLabel, sourceShortLabel } from "./sources"

/** A source's coloured marker. */
export function SourceDot({ sourceKey, className = "" }: { readonly sourceKey: string; readonly className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-2 w-2 flex-none rounded-full ${className}`}
      style={{ background: sourceColor(sourceKey) }}
    />
  )
}

/**
 * A source as a small pill: its colour as a dot, its name in the foreground.
 * An account from before tracking reads "Unknown", grey and dashed, with no dot.
 */
export function SourceBadge({ sourceKey, short = false }: { readonly sourceKey: string; readonly short?: boolean }) {
  const label = short ? sourceShortLabel(sourceKey) : sourceFullLabel(sourceKey)
  if (isUnknownSource(sourceKey)) {
    return (
      <span
        className="inline-flex items-center whitespace-nowrap rounded-full border border-dashed border-muted-foreground/50 px-2 py-0.5 text-xs text-muted-foreground"
        title="No first visit was tracked for this account"
      >
        Unknown
      </span>
    )
  }
  return (
    <span
      className="inline-flex max-w-[190px] items-center gap-1.5 whitespace-nowrap rounded-full border bg-card px-2 py-0.5 text-xs text-foreground"
      title={sourceFullLabel(sourceKey)}
      data-source={sourceKey}
    >
      <SourceDot sourceKey={sourceKey} />
      <span className="truncate">{label}</span>
    </span>
  )
}
