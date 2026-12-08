import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react"
import { Link } from "react-router-dom"
import { Check, Copy, Loader2 } from "lucide-react"
import { errorWords } from "./errors"
import { LanguageToggle, useNumbersLanguage, type Words } from "./language"
import { shortId } from "./format"
import type { Risk } from "./types"

/** Pieces the customer numbers' screens share: the page frame, a tile, a card, health, a run's id. */

/** A page of the numbers, in the language chosen; the toggle sits at the end of its header. */
export function NumbersPage({
  title,
  subtitle,
  crumbs,
  actions,
  children,
}: {
  readonly title: string
  readonly subtitle?: ReactNode
  readonly crumbs?: ReactNode
  readonly actions?: ReactNode
  readonly children: ReactNode
}) {
  const { dir, lang } = useNumbersLanguage()
  return (
    <div dir={dir} lang={lang} className="mx-auto w-full max-w-[1280px] space-y-6 p-6">
      <div className="space-y-3">
        {crumbs && <div className="text-sm text-muted-foreground">{crumbs}</div>}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl font-bold">{title}</h1>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {actions}
            <LanguageToggle />
          </div>
        </div>
      </div>
      {children}
    </div>
  )
}

/** A titled block of a page. */
export function Panel({ title, hint, aside, children }: { readonly title: string; readonly hint?: ReactNode; readonly aside?: ReactNode; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function Tile({ label, value, note, tone }: { readonly label: string; readonly value: string; readonly note?: ReactNode; readonly tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-green-700 dark:text-green-400" : tone === "bad" ? "text-red-700 dark:text-red-400" : ""
  return (
    <div className="min-w-0 space-y-1 rounded-lg border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={`text-2xl font-semibold tabular-nums ${color}`}>{value}</dd>
      {note && <dd className="text-sm text-muted-foreground">{note}</dd>}
    </div>
  )
}

/** Said of what is on the screen when only the next read of it failed. */
export const FROM_BEFORE: Words = { en: "It could not be read again just now: this is from before.", he: "לא ניתן היה לקרוא שוב עכשיו: זה מלפני כן." }

/** Loading, failed, or the children; with something to show, a read that failed takes nothing off the screen. */
export function Loaded({
  isLoading,
  error,
  ready,
  children,
}: {
  readonly isLoading: boolean
  readonly error: Error | null
  /** There is something to show. */
  readonly ready: boolean
  readonly children: ReactNode
}) {
  const { say } = useNumbersLanguage()
  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {say({ en: "Loading…", he: "טוען…" })}
      </div>
    )
  }
  if (error && !ready) return <p role="alert" className="py-6 text-sm text-destructive">{say(errorWords(error))}</p>
  return (
    <>
      {error && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {say(FROM_BEFORE)}
        </p>
      )}
      {children}
    </>
  )
}

/** Rows of the question asked before, until the new one's come: they are not its answer. */
export function Waiting({ on, children }: { readonly on: boolean; readonly children: ReactNode }) {
  return (
    <div aria-busy={on} className={`space-y-3 transition-opacity ${on ? "opacity-50" : ""}`}>
      {children}
    </div>
  )
}

const RISK_TONES: Readonly<Record<Risk, string>> = {
  high: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  medium: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  low: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
}

export const RISK_WORDS: Readonly<Record<Risk, Words>> = {
  high: { en: "High", he: "גבוה" },
  medium: { en: "Medium", he: "בינוני" },
  low: { en: "Low", he: "נמוך" },
}

/** The risk beside a score: a word of its own, so "82" and "low" are not read as one thing. */
const RISK_BESIDE: Readonly<Record<Risk, Words>> = {
  high: { en: "high risk", he: "סיכון גבוה" },
  medium: { en: "medium risk", he: "סיכון בינוני" },
  low: { en: "low risk", he: "סיכון נמוך" },
}

/** "38 high risk": the score, and the risk of leaving where there is one. */
export function HealthPill({ score, risk }: { readonly score: number | null; readonly risk: Risk | null }) {
  const { say } = useNumbersLanguage()
  if (score === null) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="font-mono font-semibold tabular-nums">{score}</span>
      {risk && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${RISK_TONES[risk]}`}>{say(RISK_BESIDE[risk])}</span>}
    </span>
  )
}

/** The question of a button that asks first. */
function Question({ words, labelledBy, onYes, onNo, ref }: { readonly words: Words; readonly labelledBy: string; readonly onYes: () => void; readonly onNo: () => void; readonly ref: Ref<HTMLDivElement> }) {
  const { say } = useNumbersLanguage()
  return (
    <div ref={ref} role="group" aria-labelledby={labelledBy} tabIndex={-1} className="space-y-3 rounded-lg border border-amber-500/60 p-3 text-sm">
      <p id={labelledBy}>{say(words)}</p>
      <div className="flex gap-2">
        <button type="button" onClick={onYes} className="rounded-md bg-foreground px-3 py-1.5 font-medium text-background">
          {say({ en: "Yes", he: "כן" })}
        </button>
        <button type="button" onClick={onNo} className="rounded-md border px-3 py-1.5">
          {say({ en: "No", he: "לא" })}
        </button>
      </div>
    </div>
  )
}

/**
 * A button that asks before it acts; without a question it acts at once. The
 * question takes the keyboard's place, and gives it back. While what was asked for
 * goes on the button does nothing, and keeps the keyboard: one that was disabled
 * would lose it.
 */
export function AskFirst({
  words,
  name,
  ask,
  busy,
  busyWords = words,
  onYes,
}: {
  readonly words: Words
  /** What the button is called where several say the same; it begins with what it says. */
  readonly name?: Words
  /** Null asks nothing. */
  readonly ask: Words | null
  readonly busy: boolean
  /** What the button says while it goes on. */
  readonly busyWords?: Words
  readonly onYes: () => void
}) {
  const { say } = useNumbersLanguage()
  const [pressed, setPressed] = useState(false)
  const asked = useId()
  const button = useRef<HTMLButtonElement>(null)
  const question = useRef<HTMLDivElement>(null)
  const wasAsking = useRef(false)
  const asking = pressed && ask !== null && !busy
  useEffect(() => {
    if (asking) question.current?.focus()
    else if (wasAsking.current) button.current?.focus()
    wasAsking.current = asking
  }, [asking])
  if (asking && ask !== null) {
    const yes = () => {
      setPressed(false)
      onYes()
    }
    return <Question ref={question} words={ask} labelledBy={asked} onYes={yes} onNo={() => setPressed(false)} />
  }
  return (
    <button
      ref={button}
      type="button"
      aria-disabled={busy}
      aria-label={name && !busy ? say(name) : undefined}
      onClick={() => {
        if (busy) return
        if (ask === null) onYes()
        else setPressed(true)
      }}
      className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted aria-disabled:opacity-50"
    >
      {say(busy ? busyWords : words)}
    </button>
  )
}

const COPIED: Words = { en: "Copied.", he: "הועתק." }
const NOT_COPIED: Words = { en: "It could not be copied: select the line and copy it.", he: "ההעתקה לא הצליחה. אפשר לסמן את השורה ולהעתיק." }

/** A line of text to copy whole. What became of it is said: it may be one that is shown once. */
export function CopyLine({ text }: { readonly text: string }) {
  const { say } = useNumbersLanguage()
  const [said, setSaid] = useState<Words | null>(null)
  const copy = async () => {
    try {
      // Where the page is not a secure one there is no clipboard to write to.
      await navigator.clipboard.writeText(text)
      setSaid(COPIED)
    } catch {
      setSaid(NOT_COPIED)
    }
  }
  return (
    <div className="space-y-1">
      <div dir="ltr" className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2">
        <code className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap text-xs">{text}</code>
        <button type="button" aria-label={say({ en: "Copy", he: "העתקה" })} onClick={() => void copy()} className="flex-none text-muted-foreground hover:text-foreground">
          {said === COPIED ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
        </button>
      </div>
      <p role="status" className={`text-xs ${said === NOT_COPIED ? "text-destructive" : "text-muted-foreground"}`}>
        {said && say(said)}
      </p>
    </div>
  )
}

/** A run's id: a link to its page in the admin, and a button that copies the whole id. */
export function RunId({ id }: { readonly id: string }) {
  const { say } = useNumbersLanguage()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }
  return (
    <span dir="ltr" className="inline-flex items-center gap-1.5 font-mono text-xs">
      <Link to={`/admin/job/${encodeURIComponent(id)}`} title={id} className="text-blue-600 underline-offset-2 hover:underline dark:text-blue-400" onClick={(e) => e.stopPropagation()}>
        {shortId(id)}
      </Link>
      <button
        type="button"
        aria-label={`${say({ en: "Copy run ID", he: "העתקת מספר ההרצה" })} ${id}`}
        onClick={(e) => {
          e.stopPropagation()
          void copy()
        }}
        className="text-muted-foreground transition-colors hover:text-foreground"
      >
        {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
      </button>
    </span>
  )
}

/** Buttons of which one is on. */
export function Choices<T extends string>({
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

/** Whether a box has more than fits in it, so it can be reached with the keyboard only where it scrolls. */
function useScrolls() {
  const box = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === "undefined") return
    const look = () => setScrolls(el.scrollWidth > el.clientWidth + 1)
    const watch = new ResizeObserver(look)
    watch.observe(el)
    if (el.firstElementChild) watch.observe(el.firstElementChild)
    look()
    return () => watch.disconnect()
  }, [])
  return { box, scrolls }
}

export interface Column {
  readonly key: string
  readonly label: string
  readonly end?: boolean
  readonly hint?: string
  /** The heading is for a screen reader alone: it names the column's cells, and shows no words (a column of buttons that say what they do). */
  readonly hidden?: boolean
}

/** What the columns say, in words: what is under the pointer is out of reach of a touch or a keyboard. */
function ColumnHints({ head }: { readonly head: readonly Column[] }) {
  const { say } = useNumbersLanguage()
  const told = head.filter((h) => h.hint)
  if (told.length === 0) return null
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{say({ en: "What the columns say", he: "מה אומרת כל עמודה" })}</summary>
      <ul className="mt-1 space-y-0.5 ps-4">
        {told.map((h) => (
          <li key={h.key}>
            <strong>{h.label}</strong>: <span>{h.hint}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** A table that scrolls in its own box when the screen is narrow. Words for a screen reader alone are placed by the box, not by the page, which they would widen. */
export function Table({ head, children, label }: { readonly head: readonly Column[]; readonly children: ReactNode; readonly label: string }) {
  const { box, scrolls } = useScrolls()
  return (
    <div className="space-y-2">
      <div ref={box} className="relative overflow-x-auto rounded-lg border" {...(scrolls ? { role: "group", "aria-label": label, tabIndex: 0 } : {})}>
        <table aria-label={label} className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              {head.map((h) => (
                <th key={h.key} scope="col" title={h.hint} className={`px-3 py-2 align-bottom font-medium ${h.end ? "text-end" : "text-start"}`}>
                  {h.hidden ? <span className="sr-only">{h.label}</span> : h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      <ColumnHints head={head} />
    </div>
  )
}

/** One that has nowhere to go does nothing, and keeps the keyboard. */
function PageButton({ words, off, onPress }: { readonly words: string; readonly off: boolean; readonly onPress: () => void }) {
  return (
    <button type="button" aria-disabled={off} onClick={() => (off ? undefined : onPress())} className="rounded-md border px-3 py-1 aria-disabled:opacity-50">
      {words}
    </button>
  )
}

/** The pages of a list: none where one page is all there is, and the last there is for one past the end. */
export function Pager({
  page,
  pageSize,
  total,
  waiting = false,
  onPage,
}: {
  readonly page: number
  readonly pageSize: number
  readonly total: number
  /** The count is of the question before: it is not said, and no page is turned by it. */
  readonly waiting?: boolean
  readonly onPage: (page: number) => void
}) {
  const { say } = useNumbersLanguage()
  const last = Math.max(0, Math.ceil(total / pageSize) - 1)
  const isPast = !waiting && page > last
  useEffect(() => {
    if (isPast) onPage(last)
  }, [isPast, last, onPage])
  if (total <= pageSize && page === 0) return null
  const still = waiting || isPast
  const from = page * pageSize + 1
  const to = Math.min(total, (page + 1) * pageSize)
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted-foreground">
        {still
          ? "…"
          : say({ en: `Showing ${from.toLocaleString("en-US")}–${to.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`, he: `מוצגים ${from.toLocaleString("en-US")} עד ${to.toLocaleString("en-US")} מתוך ${total.toLocaleString("en-US")}` })}
      </p>
      <div className="flex gap-2">
        <PageButton words={say({ en: "Previous", he: "הקודמים" })} off={still || page === 0} onPress={() => onPage(page - 1)} />
        <PageButton words={say({ en: "Next", he: "הבאים" })} off={still || page >= last} onPress={() => onPage(page + 1)} />
      </div>
    </div>
  )
}
