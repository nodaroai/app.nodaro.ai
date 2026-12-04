import { useId, type ReactNode } from "react"

/** A titled block of the open price, named by its own heading. */
export function SheetSection({ title, sub, children }: { readonly title: string; readonly sub?: ReactNode; readonly children: ReactNode }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="space-y-4 rounded-xl border bg-card p-5">
      <div className="space-y-1">
        <h3 id={headingId} className="text-lg font-medium">
          {title}
        </h3>
        {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
      </div>
      {children}
    </section>
  )
}

/** A figure in a box: what it is, the figure, and what it is in. */
export function Figure({ label, value, note }: { readonly label: string; readonly value: string; readonly note?: string }) {
  return (
    <div className="min-w-0 space-y-1 rounded-lg border bg-muted/40 p-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  )
}
