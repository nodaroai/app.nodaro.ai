import { useId, type ReactNode } from "react"
import type { PricingPageComparison, PricingPagePlan } from "@nodaro/shared/pricing-page"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { PRICING_PAGE_CONTENT_LIMITS as LIMITS, type ComparisonContent, type LackingRow, type RivalRow } from "@/ee/lib/pricing-page-admin-types"
import { CMP } from "./copy"

const INPUT = "min-h-10 w-full rounded-md border bg-background px-2.5 py-1.5 text-sm text-foreground"
const BUTTON = "min-h-10 rounded-md border px-3 text-sm hover:bg-muted disabled:opacity-50"

export const EMPTY_COMPARISON: ComparisonContent = { ours: "", priceId: "", planId: "", checkedAt: "", methodUrl: "", rivals: [], lacking: [] }

const patched = <T extends { readonly key: string }>(rows: readonly T[], key: string, patch: Partial<T>): readonly T[] => rows.map((row) => (row.key === key ? { ...row, ...patch } : row))
const without = <T extends { readonly key: string }>(rows: readonly T[], key: string): readonly T[] => rows.filter((row) => row.key !== key)

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm text-muted-foreground">
      {label}
      {children}
    </label>
  )
}

export interface ComparisonSectionProps {
  readonly value: ComparisonContent | undefined
  readonly plans: readonly PricingPagePlan[]
  /** The models on the cards: what the comparison may count in. */
  readonly units: readonly { readonly priceId: string; readonly name: string }[]
  /** What the page shows of it now; undefined while it shows none. */
  readonly shown: PricingPageComparison | null | undefined
  readonly onChange: (value: ComparisonContent) => void
}

/** Other makers' plans beside ours: their names and prices are written here and nowhere else. Nothing typed is refused. */
export function ComparisonSection({ value = EMPTY_COMPARISON, plans, units, shown, onChange }: ComparisonSectionProps) {
  const { say } = useNumbersLanguage()
  const headingId = useId()
  const set = (patch: Partial<ComparisonContent>) => onChange({ ...value, ...patch })
  const rival = (key: string, patch: Partial<RivalRow>) => set({ rivals: patched(value.rivals, key, patch) })
  const lack = (key: string, patch: Partial<LackingRow>) => set({ lacking: patched(value.lacking, key, patch) })
  // A choice no longer offered stays visible until another is picked.
  const keep = (options: readonly { readonly id: string; readonly name: string }[], id: string) => (id === "" || options.some((o) => o.id === id) ? options : [{ id, name: id }, ...options])
  const picker = (id: string, options: readonly { readonly id: string; readonly name: string }[], label: string, onPick: (id: string) => void) => (
    <select className={INPUT} aria-label={label} value={id} onChange={(e) => onPick(e.target.value)}>
      <option value="">{say(CMP.choose)}</option>
      {keep(options, id).map((o) => (
        <option key={o.id} value={o.id}>{o.name}</option>
      ))}
    </select>
  )
  const text = (current: string, label: string, max: number, onText: (text: string) => void, figure = false) => (
    <input type="text" dir={figure ? "ltr" : undefined} inputMode={figure ? "decimal" : undefined} className={INPUT} aria-label={label} maxLength={max} value={current} onChange={(e) => onText(e.target.value)} />
  )
  const planOptions = plans.map((p) => ({ id: p.id, name: p.name }))
  const empty = value === EMPTY_COMPARISON

  return (
    <section aria-labelledby={headingId} className="space-y-4 rounded-xl border bg-card p-6">
      <div className="space-y-1">
        <h2 id={headingId} className="text-lg font-medium">{say(CMP.heading)}</h2>
        <p className="text-sm text-muted-foreground">{say(CMP.sub)}</p>
        {!empty && <p role="status" className="text-sm font-medium">{say(shown ? CMP.on : CMP.off)}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={say(CMP.ours)}>{text(value.ours, say(CMP.ours), LIMITS.rivalText, (ours) => set({ ours }))}</Field>
        <Field label={say(CMP.plan)}>{picker(value.planId, planOptions, say(CMP.plan), (planId) => set({ planId }))}</Field>
        <Field label={say(CMP.unit)}>{picker(value.priceId, units.map((u) => ({ id: u.priceId, name: `${u.name} · ${u.priceId}` })), say(CMP.unit), (priceId) => set({ priceId }))}</Field>
        <Field label={say(CMP.checkedAt)}>
          <input type="date" className={INPUT} value={value.checkedAt} onChange={(e) => set({ checkedAt: e.target.value })} />
        </Field>
        <Field label={say(CMP.method)}>{text(value.methodUrl, say(CMP.method), LIMITS.url, (methodUrl) => set({ methodUrl }))}</Field>
      </div>

      <h3 className="text-base font-medium">{say(CMP.rivals)}</h3>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label={say(CMP.rivals)} className="w-full min-w-[900px] border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-xs text-muted-foreground">
              {[CMP.maker, CMP.theirPlan, CMP.price, CMP.results, CMP.logo, CMP.band].map((words) => (
                <th key={words.en} scope="col" className="p-2.5 text-start font-medium">{say(words)}</th>
              ))}
              <th scope="col" className="p-2.5"><span className="sr-only">{say(CMP.remove)}</span></th>
            </tr>
          </thead>
          <tbody>
            {value.rivals.map((row) => (
              <tr key={row.key} className="border-t">
                <td className="p-2">{text(row.maker, say(CMP.maker), LIMITS.rivalText, (maker) => rival(row.key, { maker }))}</td>
                <td className="p-2">{text(row.plan, say(CMP.theirPlan), LIMITS.rivalText, (plan) => rival(row.key, { plan }))}</td>
                <td className="p-2">{text(row.price, say(CMP.price), LIMITS.typedPrice, (price) => rival(row.key, { price }), true)}</td>
                <td className="p-2">{text(row.results, say(CMP.results), LIMITS.typedPrice, (results) => rival(row.key, { results }), true)}</td>
                <td className="p-2">
                  <input type="url" dir="ltr" className={INPUT} aria-label={say(CMP.logo)} maxLength={LIMITS.url} value={row.logoUrl ?? ""} onChange={(e) => rival(row.key, { logoUrl: e.target.value })} />
                </td>
                <td className="p-2"><input type="checkbox" className="h-5 w-5" aria-label={say(CMP.band)} checked={row.band} onChange={(e) => rival(row.key, { band: e.target.checked })} /></td>
                <td className="p-2"><button type="button" className={BUTTON} onClick={() => set({ rivals: without(value.rivals, row.key) })}>{say(CMP.remove)}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className={BUTTON} disabled={value.rivals.length >= LIMITS.rivals} onClick={() => set({ rivals: [...value.rivals, { key: crypto.randomUUID(), maker: "", plan: "", price: "", results: "", band: false, logoUrl: "" }] })}>
        {say(CMP.add)}
      </button>

      <div className="space-y-1">
        <h3 className="text-base font-medium">{say(CMP.lacking)}</h3>
        <p className="text-sm text-muted-foreground">{say(CMP.lackingSub)}</p>
      </div>
      {value.lacking.map((row) => (
        <div key={row.key} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <Field label={say(CMP.plan)}>{picker(row.planId, planOptions, say(CMP.plan), (planId) => lack(row.key, { planId }))}</Field>
          <Field label={say(CMP.maker)}>{text(row.maker, say(CMP.maker), LIMITS.rivalText, (maker) => lack(row.key, { maker }))}</Field>
          <Field label={say(CMP.theirPlan)}>{text(row.plan, say(CMP.theirPlan), LIMITS.rivalText, (plan) => lack(row.key, { plan }))}</Field>
          <button type="button" className={BUTTON} onClick={() => set({ lacking: without(value.lacking, row.key) })}>{say(CMP.remove)}</button>
        </div>
      ))}
      <button type="button" className={BUTTON} disabled={value.lacking.length >= LIMITS.rivals} onClick={() => set({ lacking: [...value.lacking, { key: crypto.randomUUID(), planId: "", maker: "", plan: "" }] })}>
        {say(CMP.add)}
      </button>
    </section>
  )
}
