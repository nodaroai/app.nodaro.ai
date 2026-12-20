import type { ReactNode } from "react"
import { CreditCard, ShoppingCart } from "lucide-react"
import type { BillingPlansResult } from "@nodaro/sdk/billing"
import { figuresFromPlans, priceText, type PlanFigures } from "@/app/pricing/pricing-figures"
import { useBillingPlans } from "@/ee/hooks/queries/use-billing-queries"

/**
 * The plans and packs this deployment sells, and the plans that only renew,
 * read from its own list (`GET /v1/billing/plans`): no price or credit count is
 * written here, so the admin never reads figures that are no longer sold.
 */

const HEAD = "px-4 py-2.5 font-medium text-xs uppercase tracking-wider text-muted-foreground"
const FIGURE = "px-4 py-2.5 text-end font-mono text-xs"

const dollars = (amount: number | undefined): string => (amount === undefined ? "--" : `$${priceText(amount)}`)
const perCredit = (price: number | undefined, credits: number | null): string => (price && credits ? `$${(price / credits).toFixed(4)}` : "--")

interface SectionProps {
  readonly icon: ReactNode
  readonly title: string
  readonly note?: string
  readonly columns: readonly string[]
  readonly children: ReactNode
}

function Section({ icon, title, note, columns, children }: SectionProps) {
  return (
    <div className="border rounded-lg bg-card overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-4 border-b">
        {icon}
        <h2 className="text-sm font-semibold uppercase tracking-wider">{title}</h2>
        {note && <span className="text-xs text-muted-foreground ms-2">{note}</span>}
      </div>
      <div className="overflow-x-auto">
        <table aria-label={title} className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              {columns.map((column, i) => (
                <th key={column} scope="col" className={`${HEAD} ${i === 0 ? "text-start" : "text-end"}`}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  )
}

function PlanRow({ plan, sold }: { readonly plan: PlanFigures; readonly sold: string }) {
  return (
    <tr className="border-t hover:bg-muted/30 transition-colors">
      <td className="px-4 py-2.5 font-medium">{plan.name}</td>
      <td className={FIGURE}>{dollars(plan.monthly?.price)}</td>
      <td className={FIGURE}>{dollars(plan.yearly?.price)}</td>
      <td className={FIGURE}>{plan.credits?.toLocaleString() ?? "--"}</td>
      <td className={FIGURE}>{perCredit(plan.monthly?.price, plan.credits)}</td>
      <td className="px-4 py-2.5 text-end text-xs text-muted-foreground">{sold}</td>
    </tr>
  )
}

function PlansSection({ plans }: { readonly plans: BillingPlansResult }) {
  const onSale = figuresFromPlans(plans).plans
  const renewing = figuresFromPlans({ ...plans, data: plans.offSale ?? [] }).plans
  return (
    <Section
      icon={<CreditCard className="h-4 w-4 text-primary-ink" />}
      title="Subscription Plans"
      columns={["Plan", "Monthly", "Yearly", "Credits / month", "$/Credit", "Sold"]}
    >
      {onSale.map((plan) => (
        <PlanRow key={plan.id} plan={plan} sold="On sale" />
      ))}
      {renewing.map((plan) => (
        <PlanRow key={plan.id} plan={plan} sold="Renewals only" />
      ))}
    </Section>
  )
}

function PacksSection({ plans }: { readonly plans: BillingPlansResult }) {
  const { min, max } = plans.topUpRange
  return (
    <Section
      icon={<ShoppingCart className="h-4 w-4 text-primary-ink" />}
      title="Top-Up Credits"
      note={`Any whole amount from $${min} to $${max.toLocaleString()}, at the packs' rate`}
      columns={["Price", "Credits", "$/Credit"]}
    >
      {figuresFromPlans(plans).packs.map((pack) => (
        <tr key={pack.price} className="border-t hover:bg-muted/30 transition-colors">
          <td className="px-4 py-2.5 font-medium">{dollars(pack.price)}</td>
          <td className={FIGURE}>{pack.credits.toLocaleString()}</td>
          <td className={FIGURE}>{perCredit(pack.price, pack.credits)}</td>
        </tr>
      ))}
    </Section>
  )
}

export function SoldSections() {
  const { data: plans, isLoading } = useBillingPlans({ when: true })
  if (!plans) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {isLoading ? "Loading the plans and packs on sale…" : "The plans and packs on sale could not be read."}
      </p>
    )
  }
  return (
    <>
      <PlansSection plans={plans} />
      <PacksSection plans={plans} />
    </>
  )
}
