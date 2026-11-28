import type { ReactNode } from "react"
import { Loader2 } from "lucide-react"

/** Each section's accent: a border and a title colour that read in light and dark. */
const TONES = {
  amber: { border: "border-amber-500/60", title: "text-amber-700 dark:text-amber-300" },
  pink: { border: "border-pink-500/60", title: "text-pink-700 dark:text-pink-300" },
  blue: { border: "border-blue-500/60", title: "text-blue-700 dark:text-blue-300" },
  green: { border: "border-green-500/60", title: "text-green-700 dark:text-green-300" },
  teal: { border: "border-teal-500/60", title: "text-teal-700 dark:text-teal-300" },
  purple: { border: "border-purple-500/60", title: "text-purple-700 dark:text-purple-300" },
  plain: { border: "border-border", title: "" },
} as const
export type SectionTone = keyof typeof TONES

export function Section({
  id,
  title,
  tone = "plain",
  aside,
  children,
}: {
  readonly id?: string
  readonly title: string
  readonly tone?: SectionTone
  /** Shown at the end of the title row (period buttons, a pill). */
  readonly aside?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <section id={id} aria-label={title} className={`scroll-mt-6 rounded-xl border-2 bg-card p-5 space-y-4 ${TONES[tone].border}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={`text-lg font-semibold ${TONES[tone].title}`}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** The loading / error / not-on-this-database states every section shares; renders children once there is data. */
export function SectionState({
  isLoading,
  error,
  unavailable,
  children,
}: {
  readonly isLoading: boolean
  readonly error: Error | null
  readonly unavailable?: boolean
  readonly children: ReactNode
}) {
  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading" />
        Loading…
      </div>
    )
  }
  if (error) return <p className="py-4 text-sm text-destructive">{error.message}</p>
  if (unavailable) return <p className="py-4 text-sm text-muted-foreground">Tracking is not on this database yet.</p>
  return <>{children}</>
}

/** A big number with its label, and an optional line under it. */
export function Stat({ label, value, hint, tone }: { readonly label: string; readonly value: string; readonly hint?: ReactNode; readonly tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-green-700 dark:text-green-400" : tone === "bad" ? "text-red-700 dark:text-red-400" : ""
  return (
    <div className="rounded-lg border bg-background p-4 space-y-1 min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums break-words ${color}`}>{value}</p>
      {hint && <div className="text-xs text-muted-foreground break-words">{hint}</div>}
    </div>
  )
}

/** A row of toggle buttons (the periods). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  readonly value: T
  readonly options: readonly { readonly value: T; readonly label: string }[]
  readonly onChange: (value: T) => void
  readonly label: string
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap rounded-lg border bg-background p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-3 py-1 text-sm transition-colors ${o.value === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
