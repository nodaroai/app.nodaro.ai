import { useId, useState } from "react"
import type { PricingPagePlan, PricingPageStartingValues } from "@nodaro/shared/pricing-page"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { useAdminUsersByIds } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { ModelOption, PricingPageChange, PricingPageContent } from "@/ee/lib/pricing-page-admin-types"
import { whenWords } from "../models/price-sheet/logic"
import {
  HIDE_A_MODEL,
  HISTORY_EMPTY,
  HISTORY_H,
  IMAGES_MONTH,
  KIND,
  MAKES,
  MAKES_OPTIONS,
  NONE_HIDDEN,
  PICK_H,
  PICK_SUB,
  SEARCH,
  SEARCH_PH,
  SHOW_AGAIN,
  SOMEONE,
  START_H,
  START_NOW,
  START_SUB,
  TABLE_H,
  TABLE_SUB,
  VIDEOS_MONTH,
  hideAria,
  showAgainAria,
} from "./copy"
import { searchModels } from "./logic"

const BOX = "space-y-3 rounded-xl border bg-card p-6"
const INPUT = "min-h-10 rounded-md border bg-background px-2.5 py-1.5 text-sm"
const SEARCH_LIMIT = 30

/** The models hidden in the full table, and a search to hide another. */
export function TableHiddenSection({ hidden, models, onHidden }: { readonly hidden: readonly string[]; readonly models: readonly ModelOption[]; readonly onHidden: (hidden: readonly string[]) => void }) {
  const { say } = useNumbersLanguage()
  const [query, setQuery] = useState("")
  const headingId = useId()
  const nameOf = new Map(models.map((m) => [m.id, m.name]))
  const hiddenSet = new Set(hidden)
  const found = query.trim() === "" ? [] : searchModels(models, query).filter((m) => !hiddenSet.has(m.id)).slice(0, SEARCH_LIMIT)
  return (
    <section aria-labelledby={headingId} className={BOX}>
      <h2 id={headingId} className="text-lg font-medium">{say(TABLE_H)}</h2>
      <p className="text-sm text-muted-foreground">{say(TABLE_SUB)}</p>
      {hidden.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say(NONE_HIDDEN)}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {hidden.map((id) => (
            <li key={id} className="flex items-center gap-2 rounded-full border bg-muted/40 py-1 pe-1 ps-3 text-sm">
              {nameOf.get(id) ?? id}
              <button type="button" className="min-h-8 rounded-full border bg-background px-2.5 text-xs" onClick={() => onHidden(hidden.filter((h) => h !== id))} aria-label={say(showAgainAria(nameOf.get(id) ?? id))}>
                {say(SHOW_AGAIN)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {`${say(HIDE_A_MODEL)} · ${say(SEARCH)}`}
        <input type="search" className={`${INPUT} w-64 max-w-full text-foreground`} value={query} placeholder={say(SEARCH_PH)} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {found.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {found.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-1.5 text-sm">
              <span>
                {m.name} <span className="text-xs text-muted-foreground">{say(KIND[m.kind])}</span>
              </span>
              <button type="button" className="min-h-9 rounded-md border px-3 text-xs" onClick={() => onHidden([...hidden, m.id])} aria-label={say(hideAria(m.name))}>
                {say(HIDE_A_MODEL)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The plan marked "Our pick". */
export function RecommendedSection({ value, plans, onChange }: { readonly value: string; readonly plans: readonly PricingPagePlan[]; readonly onChange: (id: string) => void }) {
  const { say } = useNumbersLanguage()
  const headingId = useId()
  // A choice that is no longer on sale stays visible (and saved) until another is picked.
  const choices = plans.some((p) => p.id === value) ? plans.map((p) => ({ id: p.id, name: p.name })) : [{ id: value, name: value }, ...plans.map((p) => ({ id: p.id, name: p.name }))]
  return (
    <section aria-labelledby={headingId} className={BOX}>
      <h2 id={headingId} className="text-lg font-medium">{say(PICK_H)}</h2>
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        {say(PICK_SUB)}
        <select className={`${INPUT} w-56 text-foreground`} value={value} onChange={(e) => onChange(e.target.value)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>
    </section>
  )
}

/** The fixed start of "What do you make?", used while the customers' usage cannot say. */
export function StartSection({ start, now, onStart }: { readonly start: PricingPageContent["start"]; readonly now: PricingPageStartingValues | null; readonly onStart: (start: PricingPageContent["start"]) => void }) {
  const { say } = useNumbersLanguage()
  const headingId = useId()
  const count = (text: string): number => Math.max(0, Math.min(100_000, Math.floor(Number(text) || 0)))
  return (
    <section aria-labelledby={headingId} className={BOX}>
      <h2 id={headingId} className="text-lg font-medium">{say(START_H)}</h2>
      <p className="text-sm text-muted-foreground">{say(START_SUB)}</p>
      <fieldset className="flex flex-wrap items-center gap-3">
        <legend className="mb-1 text-sm">{say(MAKES)}</legend>
        {(Object.keys(MAKES_OPTIONS) as Array<keyof typeof MAKES_OPTIONS>).map((makes) => (
          <label key={makes} className="flex min-h-10 items-center gap-1.5 text-sm">
            <input type="radio" name="pricing-page-makes" checked={start.makes === makes} onChange={() => onStart({ ...start, makes })} />
            {say(MAKES_OPTIONS[makes])}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1 text-sm">
          {say(IMAGES_MONTH)}
          <input type="number" min={0} max={100000} className={`${INPUT} w-32`} value={start.images} onChange={(e) => onStart({ ...start, images: count(e.target.value) })} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {say(VIDEOS_MONTH)}
          <input type="number" min={0} max={100000} className={`${INPUT} w-32`} value={start.videos} onChange={(e) => onStart({ ...start, videos: count(e.target.value) })} />
        </label>
      </div>
      {now && <p className="text-sm text-muted-foreground">{say(START_NOW[now.source])}</p>}
    </section>
  )
}

/** The saves, newest first, with who saved each. */
export function HistorySection({ changes }: { readonly changes: readonly PricingPageChange[] }) {
  const { say } = useNumbersLanguage()
  const headingId = useId()
  const users = useAdminUsersByIds(changes.flatMap((c) => (c.changedBy ? [c.changedBy] : [])))
  const people = new Map(users.data.map((u) => [u.id, u.fullName?.trim() || u.email]))
  return (
    <section aria-labelledby={headingId} className={BOX}>
      <h2 id={headingId} className="text-lg font-medium">{say(HISTORY_H)}</h2>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say(HISTORY_EMPTY)}</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {changes.map((c) => (
            <li key={c.id}>
              <span dir="ltr">{whenWords(c.changedAt)}</span>
              {" · "}
              {(c.changedBy && people.get(c.changedBy)) || say(SOMEONE)}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
