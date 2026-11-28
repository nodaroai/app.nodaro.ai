import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import type { FirstTouch } from "@/ee/components/admin/journey/source-api"
import { SourceBadge } from "@/ee/components/admin/journey/source-badge"
import { UNKNOWN_SOURCE_KEY } from "@/ee/components/admin/journey/sources"
import { money } from "@/ee/components/admin/journey/format"
import { formatBytes, unitsOrDash } from "../user-admin-helpers"
import { shortDate, shortDateTime } from "./format"
import type { JobCounts, ProfitResponse, PurchasesResponse } from "./types"

function Glance({ label, children, footer }: { readonly label: string; readonly children: ReactNode; readonly footer?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="flex-1 space-y-1.5">{children}</div>
      {footer && <div className="text-xs">{footer}</div>}
    </div>
  )
}

const Big = ({ children }: { readonly children: ReactNode }) => <p className="text-2xl font-semibold tabular-nums">{children}</p>
const Line = ({ children }: { readonly children: ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>

export interface GlanceProps {
  readonly user: AdminUser
  readonly payerMode: boolean
  /** Undefined while loading; null when the journey has no touches for this account. */
  readonly touch: { readonly first: FirstTouch | null; readonly last: string | null } | null | undefined
  readonly touchesUnavailable: boolean
  /** All-time money; null outside Cloud. */
  readonly profitAll: ProfitResponse | undefined | null
  readonly purchases: PurchasesResponse | undefined | null
  readonly sameDevice: number
  readonly jobs: JobCounts | undefined
  readonly jobsPath: string | null
  readonly onShowCluster?: () => void
}

export function GlanceCards(p: GlanceProps) {
  const showMoney = p.profitAll !== null
  return (
    <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${showMoney ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
      <Glance label="Where they came from">
        {p.touchesUnavailable ? (
          <Line>Tracking is not on this database yet.</Line>
        ) : p.touch === undefined ? (
          <Line>Loading…</Line>
        ) : (
          <>
            <SourceBadge sourceKey={p.touch?.first?.key ?? UNKNOWN_SOURCE_KEY} />
            <Line>
              Last touch: {p.touch?.last ? <SourceBadge sourceKey={p.touch.last} short /> : "none recorded"}
            </Line>
          </>
        )}
      </Glance>

      {showMoney && (
        <Glance label="Paid">
          {p.profitAll === undefined ? (
            <Line>Loading…</Line>
          ) : (
            <>
              <Big>{money(p.profitAll.revenue, p.profitAll.currency)}</Big>
              <Line>
                {paymentCount(p.purchases)} payment{paymentCount(p.purchases) === 1 ? "" : "s"}
                {p.purchases?.subscription ? ` · plan since ${shortDate(p.purchases.subscription.boughtAt)}` : ""}
              </Line>
            </>
          )}
        </Glance>
      )}

      <Glance label={p.payerMode ? "Allowance left" : "Credits left"}>
        {p.payerMode ? (
          <Big>{unitsOrDash(p.user.sai_remaining)}</Big>
        ) : (
          <>
            <Big>{((p.user.subscription_credits ?? 0) + (p.user.topup_credits ?? 0)).toLocaleString("en-US")}</Big>
            <CreditSplit sub={p.user.subscription_credits ?? 0} topup={p.user.topup_credits ?? 0} />
            <Line>{(p.user.daily_spent_credits ?? 0).toLocaleString("en-US")} spent today</Line>
          </>
        )}
        <Line>
          Storage {formatBytes(p.user.storage_used_bytes)} of {formatBytes(p.user.storage_limit_bytes)}
        </Line>
      </Glance>

      <Glance
        label="Risk"
        footer={
          p.sameDevice > 0 && p.onShowCluster ? (
            <button type="button" className="underline underline-offset-2" onClick={p.onShowCluster}>
              Show the cluster on the map
            </button>
          ) : null
        }
      >
        <Big>{p.sameDevice}</Big>
        <Line>
          {p.sameDevice === 1 ? "other account on the same device" : "other accounts on the same device"}
        </Line>
      </Glance>

      <Glance
        label="Jobs"
        footer={
          p.jobsPath ? (
            <Link to={p.jobsPath} className="underline underline-offset-2">
              Open in Jobs →
            </Link>
          ) : null
        }
      >
        {p.jobs ? (
          <>
            <Big>{p.jobs.total.toLocaleString("en-US")}</Big>
            <Line>
              {p.jobs.failed.toLocaleString("en-US")} failed · last {shortDateTime(p.jobs.lastAt)}
            </Line>
          </>
        ) : (
          <Line>Loading…</Line>
        )}
      </Glance>
    </div>
  )
}

/** Payments that brought money in (refunds are not payments). */
function paymentCount(p: PurchasesResponse | undefined | null): number {
  return p ? p.purchases.filter((x) => x.kind !== "refund").length : 0
}

function CreditSplit({ sub, topup }: { readonly sub: number; readonly topup: number }) {
  const total = sub + topup
  const subPct = total > 0 ? (sub / total) * 100 : 0
  return (
    <div className="space-y-1">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full bg-purple-500" style={{ width: `${subPct}%` }} />
        <div className="h-full bg-pink-500" style={{ width: `${total > 0 ? 100 - subPct : 0}%` }} />
      </div>
      <Line>
        {sub.toLocaleString("en-US")} subscription · {topup.toLocaleString("en-US")} top-up
      </Line>
    </div>
  )
}
