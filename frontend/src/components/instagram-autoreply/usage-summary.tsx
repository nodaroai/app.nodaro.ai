import { useT, formatNumber } from "@/lib/i18n"
import type { AutoReplyStats, AutoReplyStatus } from "@/lib/instagram-autoreply-api"

interface UsageSummaryProps {
  readonly status: AutoReplyStatus
  /** The selected account's stats; until they load, the status's month figures stand in. */
  readonly stats: AutoReplyStats | undefined
}

/** The month's private messages against the plan's allowance, plus the other counts. */
export function UsageSummary({ status, stats }: UsageSummaryProps) {
  const t = useT()
  const used = stats?.dmsSent ?? status.usage.dmsThisMonth
  const allowance = stats?.allowance ?? status.allowance.monthlyDms
  const paused = stats?.paused ?? status.paused
  const pct = allowance && allowance > 0 ? Math.min(100, Math.round((used / allowance) * 100)) : null

  return (
    <section aria-labelledby="ig-auto-usage" className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2 id="ig-auto-usage" className="text-sm font-semibold">
        {t("igAuto.usageTitle")}
      </h2>
      <p className="text-sm">
        {allowance === null
          ? t("igAuto.usageDmsUnlimited", { used: formatNumber(used) })
          : t("igAuto.usageDms", { used: formatNumber(used), allowance: formatNumber(allowance) })}
      </p>
      {pct !== null && (
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={t("igAuto.usageTitle")}
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
      )}
      {stats && (
        <p className="text-xs text-muted-foreground">
          {[
            t("igAuto.usagePublic", { n: formatNumber(stats.publicReplies) }),
            t("igAuto.usageFailed", { n: formatNumber(stats.failed) }),
            t("igAuto.usageSkipped", { n: formatNumber(stats.skipped) }),
          ].join(t("common.listComma"))}
        </p>
      )}
      {paused && (
        <p role="status" className="text-sm font-medium text-destructive">
          {t("igAuto.paused")}
        </p>
      )}
      {status.mode === "testers" && <p className="text-xs text-muted-foreground">{t("igAuto.testersOnly")}</p>}
    </section>
  )
}
