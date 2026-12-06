import { useId, useState, type ReactNode } from "react"
import { PRICING_PAGE_LOCALES, pricingPageTextIn, type PricingPagePack, type PricingPagePlan, type PricingPageStruck } from "@nodaro/shared/pricing-page"
import { useNumbersLanguage, type Lang } from "@/ee/components/admin/numbers/language"
import { PRICING_PAGE_CONTENT_LIMITS as LIMITS, type Localized, type PackStruck, type PlanStruck, type PricingPageContent } from "@/ee/lib/pricing-page-admin-types"
import {
  EMPTY,
  LABEL,
  LOCALE_NAMES,
  MONTHLY,
  NOT_SHOWN,
  ON_PAGE,
  PACKS_H,
  PER_MONTH,
  PLANS_H,
  STRUCK,
  STRUCK_H,
  STRUCK_MONTHLY,
  STRUCK_SUB,
  STRUCK_YEARLY,
  YEARLY,
  labelIn,
  labelsButton,
  packCredits,
  struckMonthlyAria,
  struckPackAria,
  struckYearlyAria,
} from "./copy"
import { amount, usd, withLocale } from "./logic"

const INPUT = "min-h-10 w-24 rounded-md border bg-background px-2.5 py-1.5 text-sm"
const EMPTY_PLAN: PlanStruck = { monthly: "", yearly: "", label: {} }
const EMPTY_PACK: PackStruck = { price: "", label: {} }

/** The label as the page shows it in the screen's language. */
const labelOf = (struck: PricingPageStruck | null, lang: Lang): string => (struck ? pricingPageTextIn(struck.label, lang) : "").trim()

/** "Not shown": something was typed, and the page shows no price of the admin's for it. */
const notShown = (typed: string, struck: PricingPageStruck | null): boolean => typed.trim() !== "" && struck?.source !== "admin"

function Labels({ label, of, onChange }: { readonly label: Localized; readonly of: string; readonly onChange: (label: Localized) => void }) {
  const { say } = useNumbersLanguage()
  const [open, setOpen] = useState(false)
  const id = useId()
  const written = PRICING_PAGE_LOCALES.filter((l) => (label[l] ?? "") !== "").length
  return (
    <div className="flex flex-col gap-1.5">
      <button type="button" className="min-h-9 self-start rounded-md border bg-background px-2.5 text-xs text-blue-800 dark:text-blue-300" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {say(labelsButton(written))}
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-1 rounded-md border bg-muted/40 p-2">
          {PRICING_PAGE_LOCALES.map((locale) => (
            <label key={locale} className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="w-24">{say(LOCALE_NAMES[locale])}</span>
              <input type="text" className="min-h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" value={label[locale] ?? ""} maxLength={LIMITS.label} aria-label={say(labelIn(LOCALE_NAMES[locale], of))} onChange={(e) => onChange(withLocale(label, locale, e.target.value))} />
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

function PriceField({ value, aria, onChange, children }: { readonly value: string; readonly aria: string; readonly onChange: (v: string) => void; readonly children?: ReactNode }) {
  const { say } = useNumbersLanguage()
  return (
    <div className="flex flex-col gap-1">
      <span dir="ltr" className="flex items-center gap-1 self-start">
        <span aria-hidden className="text-muted-foreground">$</span>
        <input inputMode="decimal" className={INPUT} value={value} placeholder={say(EMPTY)} maxLength={LIMITS.typedPrice} aria-label={aria} onChange={(e) => onChange(e.target.value)} />
      </span>
      {children}
    </div>
  )
}

function Look({ mode, now, struck, lang }: { readonly mode?: string; readonly now: number; readonly struck: PricingPageStruck | null; readonly lang: Lang }) {
  const label = labelOf(struck, lang)
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 py-0.5">
      {mode && <span className="text-muted-foreground">{mode}</span>}
      {struck && <s dir="ltr" className="text-muted-foreground">{usd(struck.price)}</s>}
      <strong dir="ltr" className="font-semibold">{usd(now)}</strong>
      {label && <span className="rounded-full bg-pink-100 px-2 py-0.5 text-xs text-pink-900 dark:bg-pink-900/40 dark:text-pink-100">{label}</span>}
    </span>
  )
}

const Warn = ({ children }: { readonly children: ReactNode }) => <span className="self-start rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{children}</span>

export interface StruckSectionProps {
  readonly content: PricingPageContent
  readonly plans: readonly PricingPagePlan[]
  readonly packs: readonly PricingPagePack[]
  readonly onStruck: (struck: PricingPageContent["struck"]) => void
  readonly footer: ReactNode
}

/** Struck prices per plan (monthly and yearly) and per pack, each with its label, and how each will look. */
export function StruckSection({ content, plans, packs, onStruck, footer }: StruckSectionProps) {
  const { say, lang } = useNumbersLanguage()
  const headingId = useId()
  const setPlan = (id: string, patch: Partial<PlanStruck>) => onStruck({ ...content.struck, plans: { ...content.struck.plans, [id]: { ...(content.struck.plans[id] ?? EMPTY_PLAN), ...patch } } })
  const setPack = (id: string, patch: Partial<PackStruck>) => onStruck({ ...content.struck, packs: { ...content.struck.packs, [id]: { ...(content.struck.packs[id] ?? EMPTY_PACK), ...patch } } })
  const th = "p-2.5 text-start font-medium"
  return (
    <section aria-labelledby={headingId} className="space-y-3.5 rounded-xl border bg-card p-6">
      <div className="space-y-1">
        <h2 id={headingId} className="text-lg font-medium">{say(STRUCK_H)}</h2>
        <p className="text-sm text-muted-foreground">{say(STRUCK_SUB)}</p>
      </div>
      <h3 className="text-base font-medium">{say(PLANS_H)}</h3>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label={say(PLANS_H)} className="w-full min-w-[840px] border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-xs text-muted-foreground">
              <th scope="col" className={`${th} w-36`}>{say(PLANS_H)}</th>
              <th scope="col" className={th}>{say(STRUCK_MONTHLY)}</th>
              <th scope="col" className={th}>{say(STRUCK_YEARLY)}</th>
              <th scope="col" className={th}>{say(LABEL)}</th>
              <th scope="col" className={th}>{say(ON_PAGE)}</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => {
              const typed = content.struck.plans[plan.id] ?? EMPTY_PLAN
              return (
                <tr key={plan.id}>
                  <th scope="row" className="border-t p-3 text-start align-top font-normal">
                    <span className="block font-semibold">{plan.name}</span>
                    {plan.monthly && <span className="block text-xs">{`${say(MONTHLY)}: ${usd(plan.monthly.price)}`}</span>}
                    {plan.yearly && <span className="block text-xs">{`${say(YEARLY)}: ${usd(plan.yearly.perMonth)} ${say(PER_MONTH)}`}</span>}
                  </th>
                  <td className="border-t p-3 align-top">
                    <PriceField value={typed.monthly} aria={say(struckMonthlyAria(plan.name))} onChange={(monthly) => setPlan(plan.id, { monthly })}>
                      {notShown(typed.monthly, plan.monthly?.struck ?? null) && <Warn>{say(NOT_SHOWN)}</Warn>}
                    </PriceField>
                  </td>
                  <td className="border-t p-3 align-top">
                    <PriceField value={typed.yearly} aria={say(struckYearlyAria(plan.name))} onChange={(yearly) => setPlan(plan.id, { yearly })}>
                      {notShown(typed.yearly, plan.yearly?.struck ?? null) && <Warn>{say(NOT_SHOWN)}</Warn>}
                    </PriceField>
                  </td>
                  <td className="border-t p-3 align-top">
                    <Labels label={typed.label} of={plan.name} onChange={(label) => setPlan(plan.id, { label })} />
                  </td>
                  <td className="border-t p-3 align-top text-sm">
                    {plan.monthly && <Look mode={`${say(MONTHLY)}:`} now={plan.monthly.price} struck={plan.monthly.struck} lang={lang} />}
                    {plan.yearly && <Look mode={`${say(YEARLY)}:`} now={plan.yearly.perMonth} struck={plan.yearly.struck} lang={lang} />}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <h3 className="text-base font-medium">{say(PACKS_H)}</h3>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label={say(PACKS_H)} className="w-full min-w-[700px] border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-xs text-muted-foreground">
              <th scope="col" className={`${th} w-36`}>{say(PACKS_H)}</th>
              <th scope="col" className={th}>{say(STRUCK)}</th>
              <th scope="col" className={th}>{say(LABEL)}</th>
              <th scope="col" className={th}>{say(ON_PAGE)}</th>
            </tr>
          </thead>
          <tbody>
            {packs.map((pack) => {
              const typed = content.struck.packs[pack.id] ?? EMPTY_PACK
              return (
                <tr key={pack.id}>
                  <th scope="row" className="border-t p-3 text-start align-top font-normal">
                    <span dir="ltr" className="block font-semibold">{usd(pack.price)}</span>
                    <span className="block text-xs">{say(packCredits(amount(pack.credits)))}</span>
                  </th>
                  <td className="border-t p-3 align-top">
                    <PriceField value={typed.price} aria={say(struckPackAria(usd(pack.price)))} onChange={(price) => setPack(pack.id, { price })}>
                      {notShown(typed.price, pack.struck) && <Warn>{say(NOT_SHOWN)}</Warn>}
                    </PriceField>
                  </td>
                  <td className="border-t p-3 align-top">
                    <Labels label={typed.label} of={usd(pack.price)} onChange={(label) => setPack(pack.id, { label })} />
                  </td>
                  <td className="border-t p-3 align-top text-sm">
                    <Look now={pack.price} struck={pack.struck} lang={lang} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {footer}
    </section>
  )
}
