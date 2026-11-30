import { useEffect, useId, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { useAmounts, useSaveAmount, type AmountBook, type AmountToSave } from "./api"
import { ApiError } from "./errors"
import { monthWords, usd } from "./format"
import { useNumbersLanguage, type Words } from "./language"
import { Loaded, Table } from "./parts"
import { PROVIDER_LANES, providerWords } from "./provider-names"
import { sourceWords } from "./source-names"
import type { MonthAmount } from "./types"

/** Channels money is usually spent on, offered before anybody came from them. */
const PAID_CHANNELS = ["paid-search:google", "paid-search:bing", "paid-social:facebook", "paid-social:linkedin", "paid-social:tiktok", "paid-video:youtube", "affiliates", "email"] as const

const TITLES: Readonly<Record<AmountBook, { readonly title: Words; readonly hint: Words; readonly of: Words }>> = {
  "ad-spend": {
    title: { en: "Ad spend", he: "הוצאות פרסום" },
    hint: { en: "What was spent on a channel in a month, in dollars. Zero means nothing was spent.", he: "כמה הוצא על ערוץ בחודש, בדולרים. אפס אומר שלא הוצא כלום." },
    of: { en: "Channel", he: "ערוץ" },
  },
  "provider-invoices": {
    title: { en: "Provider invoices", he: "חשבוניות של ספקים" },
    hint: { en: "What a provider invoiced for a month, in dollars: our own count is checked against it every night.", he: "הסכום בחשבונית של ספק על חודש, בדולרים. הספירה שלנו נבדקת מול זה כל לילה." },
    of: { en: "Provider", he: "ספק" },
  },
}

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/
/** Dollars and cents: a comma only between thousands, so "12,50" is not twelve hundred and fifty. */
const AMOUNT = /^\$?\s*(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/
const MOST = 99_999_999

/** The month before this one: what is usually entered. */
function lastMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  return d.toISOString().slice(0, 7)
}

/** The amount typed; undefined when it is no amount, null when it is empty. */
export function amountOf(text: string): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === "") return null
  if (!AMOUNT.test(trimmed)) return undefined
  const n = Number(trimmed.replace(/[$,\s]/g, ""))
  return n <= MOST ? n : undefined
}

interface NotSaved {
  readonly amount: AmountToSave
  /** Null where no answer came: it may have been. */
  readonly why: Words | null
  /** How often it was tried: what is said again in the same words is still said again. */
  readonly tries: number
}

interface Saving {
  /** Whether it was saved. */
  readonly send: (amount: AmountToSave) => Promise<boolean>
  /** What is being saved, or taken away, now. */
  readonly now: AmountToSave | null
  /** What could not be, each until it is. */
  readonly failed: readonly NotSaved[]
}

/** Saves amounts one after another, and remembers those that could not be: another that is saved does not make up for them. */
function useSaving(book: AmountBook): Saving {
  const save = useSaveAmount(book)
  const [failed, setFailed] = useState<readonly NotSaved[]>([])
  const isOf = (f: NotSaved, a: AmountToSave) => f.amount.month === a.month && f.amount.of === a.of
  const others = (all: readonly NotSaved[], a: AmountToSave) => all.filter((f) => !isOf(f, a))
  const triesOf = (all: readonly NotSaved[], a: AmountToSave) => all.find((f) => isOf(f, a))?.tries ?? 0
  const send = async (amount: AmountToSave): Promise<boolean> => {
    try {
      await save.mutateAsync(amount)
      setFailed((all) => others(all, amount))
      return true
    } catch (err) {
      setFailed((all) => [...others(all, amount), { amount, why: err instanceof ApiError ? err.words : null, tries: triesOf(all, amount) + 1 }])
      return false
    }
  }
  return { send, now: save.isPending ? save.variables : null, failed }
}

function notSavedWords({ amount: { usd: amount }, why }: NotSaved, what: string): Words {
  if (amount === null) {
    return why === null
      ? { en: `No answer came about taking away ${what}: the list says whether it is still there.`, he: `לא הגיעה תשובה על המחיקה של ${what}: ברשימה רואים אם הסכום עוד שם.` }
      : { en: `Not taken away: ${what}. ${why.en}`, he: `לא נמחק: ${what}. ${why.he}` }
  }
  return why === null
    ? { en: `No answer came about ${what}, ${usd(amount)}: the list says whether it was saved.`, he: `לא הגיעה תשובה על ${what}, ${usd(amount)}: ברשימה רואים אם הסכום נשמר.` }
    : { en: `Not saved: ${what}, ${usd(amount)}. ${why.en}`, he: `לא נשמר: ${what}, ${usd(amount)}. ${why.he}` }
}

function NotSavedLines({ failed, nameOf }: { readonly failed: readonly NotSaved[]; readonly nameOf: (of: string) => string }) {
  const { say, lang } = useNumbersLanguage()
  return failed.map((f) => (
    <p key={`${f.amount.month} ${f.amount.of} ${f.tries}`} role="alert" className="text-sm text-destructive">
      {say(notSavedWords(f, `${nameOf(f.amount.of)}, ${monthWords(f.amount.month, lang)}`))}
    </p>
  ))
}

/** Takes an entered amount away, once it was asked about. The question takes the keyboard's place, and gives it back. */
function RemoveAmount({ what, busy, onRemove }: { readonly what: string; readonly busy: boolean; readonly onRemove: () => void }) {
  const { say } = useNumbersLanguage()
  const [asking, setAsking] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const question = useRef<HTMLSpanElement>(null)
  const wasAsking = useRef(false)
  useEffect(() => {
    if (asking) question.current?.focus()
    else if (wasAsking.current) button.current?.focus()
    wasAsking.current = asking
  }, [asking])
  if (!asking) {
    return (
      <button ref={button} type="button" aria-label={say({ en: `Take away ${what}`, he: `מחיקה של ${what}` })} onClick={() => setAsking(true)} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
        {say({ en: "Take away", he: "מחיקה" })}
      </button>
    )
  }
  return (
    <span ref={question} role="group" tabIndex={-1} aria-label={say({ en: `Take away ${what}?`, he: `למחוק את ${what}?` })} className="inline-flex items-center gap-2 text-xs">
      <span>{say({ en: "Sure?", he: "למחוק?" })}</span>
      <button type="button" aria-disabled={busy} onClick={() => !busy && onRemove()} className="font-medium text-destructive underline underline-offset-2 aria-disabled:opacity-50">
        {say({ en: "Yes", he: "כן" })}
      </button>
      <button type="button" onClick={() => setAsking(false)} className="underline underline-offset-2">
        {say({ en: "No", he: "לא" })}
      </button>
    </span>
  )
}

function Entered({ amounts, nameOf, busy, onRemove }: { readonly amounts: readonly MonthAmount[]; readonly nameOf: (of: string) => string; readonly busy: boolean; readonly onRemove: (amount: MonthAmount) => void }) {
  const { say, lang } = useNumbersLanguage()
  if (amounts.length === 0) return <p className="text-sm text-muted-foreground">{say({ en: "Nothing entered yet.", he: "עוד לא הוזן כלום." })}</p>
  return (
    <div className="max-h-64 overflow-y-auto">
      <Table
        label={say({ en: "Entered", he: "הוזן" })}
        head={[
          { key: "month", label: say({ en: "Month", he: "חודש" }) },
          { key: "of", label: say({ en: "For", he: "עבור" }) },
          { key: "usd", label: say({ en: "Amount", he: "סכום" }), end: true },
          { key: "remove", label: say({ en: "Change", he: "שינוי" }), end: true },
        ]}
      >
        {amounts.map((a) => (
          <tr key={`${a.month} ${a.of}`} className="border-t">
            <td className="px-3 py-1.5">{monthWords(a.month, lang)}</td>
            <td className="px-3 py-1.5">{nameOf(a.of)}</td>
            <td className="px-3 py-1.5 text-end font-mono tabular-nums">{usd(a.usd)}</td>
            <td className="whitespace-nowrap px-3 py-1.5 text-end">
              <RemoveAmount what={`${nameOf(a.of)}, ${monthWords(a.month, lang)}`} busy={busy} onRemove={() => onRemove(a)} />
            </td>
          </tr>
        ))}
      </Table>
    </div>
  )
}

/** The box of the dollars; `wrong` is the id of what says why it is no amount. */
function AmountInput({ text, wrong, onType }: { readonly text: string; readonly wrong: string | undefined; readonly onType: (text: string) => void }) {
  const { say } = useNumbersLanguage()
  return (
    <label className="space-y-1 text-sm">
      <span>{say({ en: "Dollars", he: "דולרים" })}</span>
      <Input dir="ltr" inputMode="decimal" value={text} onChange={(e) => onType(e.target.value)} placeholder="0.00" aria-invalid={wrong !== undefined} aria-describedby={wrong} />
    </label>
  )
}

/** The box of the month. Where there is no month picker it is a box to type in: "2026-11". */
function MonthInput({ month, wrong, onType }: { readonly month: string; readonly wrong: string | undefined; readonly onType: (month: string) => void }) {
  const { say } = useNumbersLanguage()
  return (
    <label className="space-y-1 text-sm">
      <span>{say({ en: "Month", he: "חודש" })}</span>
      <Input dir="ltr" type="month" value={month} onChange={(e) => onType(e.target.value)} placeholder="2026-11" aria-invalid={wrong !== undefined} aria-describedby={wrong} />
    </label>
  )
}

/** A month, what for, and how much. The button that does nothing keeps the keyboard: one that was disabled would lose it. */
function AmountForm({ of: ofWords, options, nameOf, saving }: { readonly of: Words; readonly options: readonly string[]; readonly nameOf: (of: string) => string; readonly saving: Saving }) {
  const { say } = useNumbersLanguage()
  const id = useId()
  const [month, setMonth] = useState(() => lastMonth(new Date()))
  const [of, setOf] = useState(options[0] ?? "")
  const [text, setText] = useState("")
  /** How often the amount was typed at: what is typed while another is being saved stays. */
  const typed = useRef(0)
  const type = (next: string) => {
    typed.current += 1
    setText(next)
  }
  const amount = amountOf(text)
  const badMonth = MONTH.test(month) ? undefined : `${id}-month`
  const badAmount = amount === undefined ? `${id}-amount` : undefined
  // Only an amount is saved here; one is taken away on its own line.
  const ready = badMonth === undefined && of !== "" && amount !== undefined && amount !== null && saving.now === null
  const submit = async () => {
    if (!ready || amount === undefined || amount === null) return
    const sent = typed.current
    const saved = await saving.send({ month, of, usd: amount })
    if (saved && typed.current === sent) setText("")
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MonthInput month={month} wrong={badMonth} onType={setMonth} />
        <label className="space-y-1 text-sm">
          <span>{say(ofWords)}</span>
          <select value={of} onChange={(e) => setOf(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
            {options.map((o) => (
              <option key={o} value={o}>
                {nameOf(o)}
              </option>
            ))}
          </select>
        </label>
        <AmountInput text={text} wrong={badAmount} onType={type} />
      </div>
      {badMonth && <p id={badMonth} className="text-sm text-destructive">{say({ en: "A month is a year and a month: 2026-11.", he: "חודש הוא שנה וחודש: 2026-11." })}</p>}
      {badAmount && <p id={badAmount} className="text-sm text-destructive">{say({ en: "That is not an amount: write it as 1250.50.", he: "זה לא סכום. כותבים כך: 1250.50." })}</p>}
      <NotSavedLines failed={saving.failed} nameOf={nameOf} />
      <Button type="submit" aria-disabled={!ready} className="aria-disabled:opacity-50">
        {say(saving.now !== null && saving.now.usd !== null ? { en: "Saving…", he: "נשמר…" } : { en: "Save", he: "שמירה" })}
      </Button>
    </form>
  )
}

/** Enters a month's amount: ad spend of a channel, or a provider's invoice. While one is being saved it stays open: what became of it is said here and nowhere else. */
export function AmountsDialog({ book, known, onClose }: { readonly book: AmountBook; /** Channels there are, for the list. */ readonly known?: readonly string[]; readonly onClose: () => void }) {
  const { say, dir, lang } = useNumbersLanguage()
  const words = TITLES[book]
  const options: readonly string[] = book === "ad-spend" ? [...new Set([...(known ?? []).filter((s) => s !== "unknown"), ...PAID_CHANNELS])] : PROVIDER_LANES
  const nameOf = (of: string): string => say(book === "ad-spend" ? sourceWords(of) : providerWords(of))
  const amounts = useAmounts(book)
  const saving = useSaving(book)
  /** Where the keyboard was: the dialog has no button of its own to give it back to. */
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  return (
    <Dialog open onOpenChange={(open) => !open && saving.now === null && onClose()}>
      <DialogContent
        dir={dir}
        lang={lang}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          opener?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{say(words.title)}</DialogTitle>
          <DialogDescription>{say(words.hint)}</DialogDescription>
        </DialogHeader>
        <AmountForm of={words.of} options={options} nameOf={nameOf} saving={saving} />
        <Loaded isLoading={amounts.isLoading} error={amounts.error} ready={amounts.data !== undefined}>
          <Entered amounts={amounts.data ?? []} nameOf={nameOf} busy={saving.now !== null} onRemove={(a) => void saving.send({ month: a.month, of: a.of, usd: null })} />
        </Loaded>
        <p className="text-xs text-muted-foreground">{say({ en: "The numbers take it into account from the next nightly run.", he: "המספרים יתחשבו בזה מההרצה הלילית הבאה." })}</p>
      </DialogContent>
    </Dialog>
  )
}
