import type { ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import type { Lang } from "@/ee/components/admin/numbers/language"
import { FROM_BEFORE } from "@/ee/components/admin/numbers/parts"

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
  dir,
  lang,
  children,
}: {
  readonly id?: string
  readonly title: string
  readonly tone?: SectionTone
  /** Of a section read in the customer numbers' own language. */
  readonly dir?: "ltr" | "rtl"
  readonly lang?: string
  /** Shown at the end of the title row (period buttons, a pill). */
  readonly aside?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <section id={id} aria-label={title} dir={dir} lang={lang} className={`scroll-mt-6 rounded-xl border-2 bg-card p-5 space-y-4 ${TONES[tone].border}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={`text-lg font-semibold ${TONES[tone].title}`}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

const STATE_WORDS = {
  loading: { en: "Loading…", he: "טוען…" },
  unavailable: { en: "Tracking is not on this database yet.", he: "המעקב עוד לא קיים במסד הנתונים הזה." },
} as const

function Loading({ lang }: { readonly lang: Lang }) {
  return (
    <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {STATE_WORDS.loading[lang]}
    </div>
  )
}

/**
 * The loading / error / not-on-this-database states every section shares; renders
 * children once there is data. With something to show, a read that failed takes
 * nothing off the screen, and says so. What is of another period is never shown
 * under this one's name; it keeps the section's place until this one's is here.
 */
export function SectionState({
  isLoading,
  error,
  ready,
  isOtherPeriod = false,
  unavailable,
  lang = "en",
  children,
}: {
  readonly isLoading: boolean
  readonly error: Error | null
  /** There is something to show. */
  readonly ready: boolean
  /** What there is answers the period before. */
  readonly isOtherPeriod?: boolean
  readonly unavailable?: boolean
  /** Of a section read in the customer numbers' own language. */
  readonly lang?: Lang
  readonly children: ReactNode
}) {
  if (isLoading) return <Loading lang={lang} />
  if (error && !ready) return <p className="py-4 text-sm text-destructive">{errorWords(error)[lang]}</p>
  if (unavailable) return <p className="py-4 text-sm text-muted-foreground">{STATE_WORDS.unavailable[lang]}</p>
  return (
    <>
      {error && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {FROM_BEFORE[lang]}
        </p>
      )}
      <div aria-busy={isOtherPeriod} className="relative">
        {isOtherPeriod && (
          <div className="absolute inset-x-0 top-0">
            <Loading lang={lang} />
          </div>
        )}
        <div className="space-y-4" style={isOtherPeriod ? { visibility: "hidden" } : undefined}>
          {children}
        </div>
      </div>
    </>
  )
}

/** A big number with its label, and an optional line under it. */
export function Stat({ label, value, hint, tone }: { readonly label: string; readonly value: string; readonly hint?: ReactNode; readonly tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-green-700 dark:text-green-400" : tone === "bad" ? "text-red-700 dark:text-red-400" : ""
  return (
    <div className="rounded-lg border bg-background p-4 space-y-1 min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums break-words ${color}`}>
        {/* A negative amount reads left to right in Hebrew too. */}
        <bdi>{value}</bdi>
      </p>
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
