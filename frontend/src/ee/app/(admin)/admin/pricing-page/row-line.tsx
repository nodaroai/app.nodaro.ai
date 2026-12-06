import { useId, useState } from "react"
import { ChevronDown, ChevronUp, Lock, Trash2 } from "lucide-react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { PRICING_PAGE_CONTENT_LIMITS as LIMITS, type ContentRow, type ModelOption, type RowReport } from "@/ee/lib/pricing-page-admin-types"
import {
  COL,
  HEADLINE,
  HIDDEN,
  KIND,
  KIND_TONE,
  LANGS_HELP,
  LOCALE_NAMES,
  NAME_LABEL,
  NOTE_LABEL,
  NOTE_PH,
  NOT_PRICED_NOW,
  PROBLEM,
  READ_ONLY,
  REQUEST_LABEL,
  SCREEN_LOCALES,
  SHOWN,
  creditsPer,
  downAria,
  langsButton,
  nameIn,
  noteIn,
  removeAria,
  shownAria,
  upAria,
} from "./copy"
import { amount, overrides, requestWords, withLocale, type RowPlace } from "./logic"

const INPUT = "min-h-10 rounded-md border bg-background px-2.5 py-1.5 text-sm"
const SMALL_BUTTON = "flex h-8 w-8 items-center justify-center rounded-md border bg-background aria-disabled:opacity-40"

export interface RowLineProps {
  readonly row: ContentRow
  readonly index: number
  readonly count: number
  readonly model: ModelOption | undefined
  readonly report: RowReport | undefined
  readonly place: RowPlace
  readonly plans: ReadonlyArray<{ readonly id: string; readonly name: string }>
  readonly onChange: (patch: Partial<ContentRow>) => void
  readonly onMove: (by: -1 | 1) => void
  readonly onRemove: () => void
}

/**
 * One row of the cards' list: shown or not, its place, the model and its
 * request, its wording, and its live figures. A move past an end does nothing,
 * and its button is never disabled, so it keeps the focus.
 */
export function RowLine({ row, index, count, model, report, place, plans, onChange, onMove, onRemove }: RowLineProps) {
  const { say, lang } = useNumbersLanguage()
  const [langsOpen, setLangsOpen] = useState(false)
  const langsId = useId()
  const name = model?.name ?? row.modelId
  const listed = model?.requests.some((r) => r.priceId === row.priceId) ?? false
  const problem = report?.problem ?? null
  return (
    <tr className={row.shown ? "" : "bg-muted/40"}>
      <td className="border-t p-3 align-top">
        <label className="flex cursor-pointer flex-col items-start gap-1.5 text-xs">
          <input type="checkbox" role="switch" checked={row.shown} onChange={() => onChange({ shown: !row.shown })} aria-label={say(shownAria(name))} className="h-5 w-5 accent-green-700" />
          <span className={row.shown ? "text-green-800 dark:text-green-300" : "text-muted-foreground"}>{say(row.shown ? SHOWN : HIDDEN)}</span>
        </label>
      </td>
      <td className="border-t p-3 align-top">
        <div className="flex items-center gap-1.5">
          <span className="min-w-4 text-center text-sm text-muted-foreground">{index + 1}</span>
          <div className="flex flex-col gap-1">
            <button type="button" className={SMALL_BUTTON} onClick={() => index > 0 && onMove(-1)} aria-disabled={index === 0} aria-label={say(upAria(name))}>
              <ChevronUp className="h-4 w-4" aria-hidden />
            </button>
            <button type="button" className={SMALL_BUTTON} onClick={() => index < count - 1 && onMove(1)} aria-disabled={index === count - 1} aria-label={say(downAria(name))}>
              <ChevronDown className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      </td>
      <td className="border-t p-3 align-top">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <strong className="text-base font-medium">{name}</strong>
            {model && <span className={`rounded-full px-2 py-0.5 text-xs ${KIND_TONE[model.kind]}`}>{say(KIND[model.kind])}</span>}
            {place === "headline" && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-900 dark:bg-blue-900/40 dark:text-blue-100">{say(HEADLINE)}</span>}
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {say(REQUEST_LABEL)}
            <select className={INPUT} value={row.priceId} onChange={(e) => onChange({ priceId: e.target.value })}>
              {!listed && <option value={row.priceId}>{row.priceId}</option>}
              {(model?.requests ?? []).map((r) => (
                <option key={r.priceId} value={r.priceId}>
                  {`${requestWords(r.setting, r.unit, lang, model?.kind) || r.priceId} · ${r.credits !== null && r.enabled ? say(creditsPer(amount(r.credits))) : say(NOT_PRICED_NOW)}`}
                </option>
              ))}
            </select>
          </label>
          <span dir="ltr" className="text-start font-mono text-xs text-muted-foreground">{row.priceId}</span>
        </div>
      </td>
      <td className="border-t p-3 align-top">
        <div className="flex min-w-56 flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {say(NAME_LABEL)}
            <input type="text" className={INPUT} value={row.name} placeholder={name} maxLength={LIMITS.name} onChange={(e) => onChange({ name: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {say(NOTE_LABEL)}
            <input type="text" className={INPUT} value={row.note} placeholder={say(NOTE_PH)} maxLength={LIMITS.note} onChange={(e) => onChange({ note: e.target.value })} />
          </label>
          <button type="button" className="min-h-9 self-start rounded-md border bg-background px-2.5 text-xs text-blue-800 dark:text-blue-300" aria-expanded={langsOpen} aria-controls={langsId} onClick={() => setLangsOpen((v) => !v)}>
            {say(langsButton(overrides(row)))}
          </button>
          {langsOpen && (
            <div id={langsId} className="flex flex-col gap-1.5 rounded-md border bg-muted/40 p-2">
              <span className="text-xs text-muted-foreground">{say(LANGS_HELP)}</span>
              {SCREEN_LOCALES.map((locale) => (
                <div key={locale} className="flex flex-wrap items-center gap-1.5">
                  <span className="w-24 text-xs">{say(LOCALE_NAMES[locale])}</span>
                  <input type="text" className={`${INPUT} min-w-0 flex-1`} value={row.names[locale] ?? ""} placeholder={row.name || name} maxLength={LIMITS.name} aria-label={say(nameIn(LOCALE_NAMES[locale]))} onChange={(e) => onChange({ names: withLocale(row.names, locale, e.target.value) })} />
                  <input type="text" className={`${INPUT} min-w-0 flex-1`} value={row.notes[locale] ?? ""} placeholder={row.note} maxLength={LIMITS.note} aria-label={say(noteIn(LOCALE_NAMES[locale]))} onChange={(e) => onChange({ notes: withLocale(row.notes, locale, e.target.value) })} />
                </div>
              ))}
            </div>
          )}
        </div>
      </td>
      <td className="border-t p-3 align-top">
        <div className="flex min-w-48 flex-col gap-1.5">
          {problem ? (
            <span className="text-sm text-amber-800 dark:text-amber-300">{say(PROBLEM[problem])}</span>
          ) : report?.credits != null ? (
            <>
              <span className="text-sm font-medium">{say(creditsPer(amount(report.credits)))}</span>
              <ul dir="ltr" className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-start text-xs">
                {plans.map((plan) => (
                  <li key={plan.id}>{`${plan.name} ≈ ${amount(report.perPlan[plan.id] ?? 0)}`}</li>
                ))}
              </ul>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">—</span>
          )}
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Lock className="h-3 w-3" aria-hidden />
            {say(READ_ONLY)}
          </span>
        </div>
      </td>
      <td className="border-t p-3 align-top">
        <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-md border border-red-300 bg-background px-2.5 text-xs text-red-700 dark:text-red-300" onClick={onRemove} aria-label={say(removeAria(name))}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
          {say(COL.remove)}
        </button>
      </td>
    </tr>
  )
}
