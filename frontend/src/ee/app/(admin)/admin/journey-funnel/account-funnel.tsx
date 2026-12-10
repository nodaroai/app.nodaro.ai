import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAccountFunnel } from "@/ee/components/admin/journey/api"
import { money } from "@/ee/components/admin/journey/format"
import type { AccountFunnelView, AccountStep, AccountWindow } from "@/ee/components/admin/journey/types"
import { AccountWeeks } from "./account-weeks"
import type { Reference } from "./compare"
import { Deltas, type EarlierCompare, type EarlierValue } from "./deltas"
import { useEarlierChains, type EarlierChain } from "./references"
import { BAR_TONES } from "./funnel-chart"
import { ACCOUNT_DROP_AFTER, ACCOUNT_STEP_LABELS, accountStepRows, barWidths, coverageText, rateText } from "./funnel-copy"

const WINDOWS: readonly AccountWindow[] = [7, 14, 30]

const fmt = (n: number) => n.toLocaleString("en-US")

/** The two side numbers on the free credits. They can overlap, so they are never added up. */
function CreditsSide({ step, days }: { readonly step: AccountStep; readonly days: number }) {
  return (
    <div className="flex flex-col items-center text-xs text-muted-foreground">
      <span>{fmt(step.withheld ?? 0)} held back by the abuse check</span>
      <span>{fmt(step.offerNotTaken ?? 0)} saw the offer and had not taken it by day {days}</span>
    </div>
  )
}

/** The revenue line: what was paid, and from when payments with an amount are counted. */
function RevenueLine({ view }: { readonly view: AccountFunnelView }) {
  const note = coverageText(view.revenueMeasured)
  const paid = view.revenue.map((r) => money(r.amount, r.currency)).join(" + ")
  if (view.revenue.length === 0 && !note) return null
  return (
    <p className="pt-2 text-center text-base font-semibold text-green-700 dark:text-green-400">
      {view.revenue.length > 0 ? `${paid} paid within ${view.window} days of signing up` : `Revenue within ${view.window} days of signing up: none recorded`}
      {note && <span className="block text-xs font-normal text-muted-foreground">Revenue is {note}.</span>}
    </p>
  )
}

/** A step's count on the same days earlier, each step on its own; null where it is not counted over every day. */
function earlierOf(chains: readonly EarlierChain[], key: AccountStep["key"]): EarlierValue[] {
  return chains.map((c) => {
    const step = c.view?.own.find((s) => s.key === key)
    return { offset: c.offset, value: step && step.coverage === "whole" ? step.count : null }
  })
}

/** A step's rate on the earlier days, each step on its own; null where it was a share of another step, or of none. */
function earlierRatesOf(chains: readonly EarlierChain[], key: AccountStep["key"], of: AccountStep["key"] | null): EarlierValue[] {
  return chains.map((c) => {
    const row = c.view ? accountStepRows(c.view.own).find((r) => r.step.key === key) : undefined
    return { offset: c.offset, value: row && of !== null && row.of === of ? row.rate : null }
  })
}

function AccountSteps({ view, earlier, compare }: { readonly view: AccountFunnelView; readonly earlier: readonly EarlierChain[]; readonly compare: EarlierCompare }) {
  const rows = accountStepRows(view.steps)
  const widths = barWidths(
    rows.map((r) => r.barCount),
    undefined,
    rows.map((r) => r.coverage === "whole"),
  )
  return (
    <div className="rounded-lg border bg-card p-6 flex flex-col items-center gap-3" role="list" aria-label="Account steps">
      {rows.map(({ step, coverage, rate, of }, i) => {
        const ever = view.ever.find((e) => e.key === step.key)
        const note = coverageText(step)
        const whole = coverage === "whole"
        return (
          <div key={step.key} role="listitem" className="w-full flex flex-col items-center gap-1" style={{ width: `${widths[i]}%`, minWidth: "14rem" }}>
            <div
              className={`w-full h-14 rounded-md flex items-center justify-between px-4 ${whole ? `text-white ${BAR_TONES[i] ?? "bg-blue-400"}` : "border border-dashed text-muted-foreground"}`}
            >
              <span className="text-sm font-semibold truncate">{ACCOUNT_STEP_LABELS[step.key]}</span>
              {coverage === "none" ? (
                <span className="text-sm italic">not measured yet</span>
              ) : (
                <span className="text-xl font-bold tabular-nums">{fmt(step.count)}</span>
              )}
            </div>
            {i > 0 && coverage !== "none" && (
              <p className="flex flex-wrap justify-center gap-x-3 text-sm text-muted-foreground">
                {rate !== null && <span>{rateText(rate)}</span>}
                {note && <span className="italic">{note}</span>}
                {ever && <span className="text-xs">ever: {fmt(ever.count)}</span>}
              </p>
            )}
            <Deltas
              current={whole ? step.count : null}
              earlier={earlierOf(earlier, step.key)}
              rate={{ current: rate, earlier: earlierRatesOf(earlier, step.key, of) }}
              compare={compare}
              className="justify-center"
            />
            {step.key === "credits_granted" && <CreditsSide step={step} days={view.window} />}
          </div>
        )
      })}
      <RevenueLine view={view} />
    </div>
  )
}

/** Under the funnel: the accounts whose window has not ended, whose steps can still grow. */
function Unfinished({ view }: { readonly view: AccountFunnelView }) {
  if (view.unfinished <= 0) return null
  return (
    <p className="text-sm text-muted-foreground">
      {fmt(view.unfinished)} of these accounts signed up less than {view.window} days ago; their steps can still grow.
    </p>
  )
}

function AccountDrop({ view }: { readonly view: AccountFunnelView }) {
  const drop = view.biggestDrop
  if (!drop) return null
  return (
    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 space-y-1">
      <p className="font-semibold text-destructive">The biggest drop: {ACCOUNT_DROP_AFTER[drop.from]}</p>
      <p className="text-sm">
        {fmt(drop.lost)} accounts reached &ldquo;{ACCOUNT_STEP_LABELS[drop.from]}&rdquo; and not &ldquo;{ACCOUNT_STEP_LABELS[drop.to]}&rdquo; within {view.window} days of signing up. This is the step to fix first.
      </p>
    </div>
  )
}

/** The days after sign-up every account step of the page is counted within. */
export function WindowButtons({ days, onWindow }: { readonly days: AccountWindow; readonly onWindow: (w: AccountWindow) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Days after sign-up">
      <span className="text-sm text-muted-foreground me-1">Within:</span>
      {WINDOWS.map((w) => (
        <Button key={w} size="sm" variant={days === w ? "default" : "outline"} className="rounded-full" aria-pressed={days === w} onClick={() => onWindow(w)}>
          {w} days
        </Button>
      ))}
    </div>
  )
}

function ProductSelect({
  product,
  products,
  onProduct,
}: {
  readonly product: string
  readonly products: readonly string[]
  readonly onProduct: (p: string) => void
}) {
  const productId = useId()
  // A product the range no longer lists stays selectable, so the choice never vanishes from under the admin.
  const listed = product && !products.includes(product) ? [product, ...products] : products
  return (
    <label htmlFor={productId} className="flex flex-col gap-1 text-xs text-muted-foreground">
      Product
      <select id={productId} value={product} onChange={(e) => onProduct(e.target.value)} className="h-8 w-[180px] rounded-md border bg-background px-2 text-sm text-foreground">
        <option value="">Every product</option>
        {listed.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Every account that signed up in the range, and how many of them reached each
 * step within N days of signing up: from the account records themselves, so
 * nobody is missing for having declined tracking.
 */
export function AccountFunnelSection({
  range,
  days,
  references = [],
  compare = "share",
}: {
  readonly range: { from: string; to: string } | null
  /** The days after sign-up the steps are counted within: one choice for the whole page. */
  readonly days: AccountWindow
  /** The same days earlier, which each step is set against. */
  readonly references?: readonly Reference[]
  /** What each step's line compares with the earlier days: the page's one choice. */
  readonly compare?: EarlierCompare
}) {
  const [product, setProduct] = useState("")
  const { data, isLoading, isFetching, isPlaceholderData, error } = useAccountFunnel(range ? { ...range, window: days, product } : null)
  const view = data && !data.unavailable ? data : null
  const headingId = useId()
  const earlier = useEarlierChains(references, days, product)

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-semibold">From sign-up to payment: every account</h2>
          <p className="text-sm text-muted-foreground">
            Every account that signed up in the range, and how many of them reached each step within {view?.window ?? days} days of signing up. &ldquo;ever&rdquo; is at any time since.
          </p>
        </div>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <ProductSelect product={product} products={view?.products ?? []} onProduct={setProduct} />
      </div>

      {isLoading && !data ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
        </div>
      ) : error && !data ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : data?.unavailable ? (
        <p className="text-sm text-muted-foreground">The account funnel is not on this database yet.</p>
      ) : view ? (
        // An earlier answer shown while the new one loads is dimmed, so it is never read as the new range's.
        <div aria-busy={isPlaceholderData} className={`space-y-4 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
          <AccountSteps view={view} earlier={earlier} compare={compare} />
          <Unfinished view={view} />
          <p className="text-xs text-muted-foreground">
            The two numbers under the free credits can overlap, so they are never added up. A step recorded only from some day on says so, &ldquo;counted since&rdquo; that day or &ldquo;not measured yet&rdquo;; it gets no rate, and the step after it is compared with the last step counted over the whole range.
          </p>
          <AccountDrop view={view} />
          <AccountWeeks weeks={view.weeks} days={view.window} measured={view.weeksMeasured} />
        </div>
      ) : null}
    </section>
  )
}
