/**
 * Admin → Content Check: the summary of the range. The counts per decision
 * and hook, the skipped share, the skipped checks that could not answer, what
 * the checks cost upstream (provider
 * credits, as the checker recorded it), the median time each hook added, the
 * reviewed calls, and the per-day chart. A banner opens the card when the
 * range has checks marked severe, with a button that lists them.
 *
 * What the checks cost upstream is shown only where the deployment shows its
 * provider details (the server serves no such figure elsewhere).
 */
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useProviderDetailsShown } from "@/ee/components/admin/provider-detail-page"
import { useContentCheckDaily, useContentCheckSummary } from "@/ee/hooks/queries/use-content-check"
import { CONTENT_CHECK_DECISIONS, CONTENT_CHECK_HOOKS, type ContentCheckDecision, type ContentCheckRange } from "@/ee/lib/content-check-api"
import { LineChart, type ChartSeries } from "../site-analytics/line-chart"
import { DECISION_LABELS, HOOK_LABELS, formatCount, formatCredits, formatDayLabel, formatMs, formatShare } from "./format"

/** Each decision's line on the chart. */
const LINE_CLASS: Readonly<Record<ContentCheckDecision, string>> = {
  pass: "text-emerald-500",
  would_block: "text-amber-500",
  would_rewrite: "text-sky-500",
  rewritten: "text-violet-500",
  blocked: "text-red-500",
  skipped: "text-slate-400",
}

const messageOf = (error: unknown): string => (error instanceof Error && error.message !== "" ? error.message : "Something went wrong.")

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}

export function SummaryCard({ range, timeZone, onShowSevere }: { range: ContentCheckRange | null; timeZone: string; onShowSevere(): void }) {
  const summary = useContentCheckSummary(range)
  const daily = useContentCheckDaily(range === null ? null : { ...range, tz: timeZone })
  const costShown = useProviderDetailsShown()
  const s = summary.data

  return (
    <section aria-labelledby="content-check-summary" className="space-y-4 rounded-lg border p-4">
      {s !== undefined && s.severe > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-400">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {s.severe === 1 ? "1 check in this range was marked severe." : `${formatCount(s.severe)} checks in this range were marked severe.`}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={onShowSevere}>
            Show them
          </Button>
        </div>
      )}

      <h2 id="content-check-summary" className="text-lg font-semibold">Summary</h2>

      {range === null ? null : summary.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">{messageOf(summary.error)}</p>
      ) : s === undefined ? (
        <p className="text-sm text-muted-foreground">Loading the summary…</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Figure label="Checks run" value={formatCount(s.total)} />
            <Figure label="Skipped" value={formatCount(s.skipped)} hint={`${formatShare(s.skippedShare)} of checks`} />
            <Figure label="Skipped with an error" value={formatCount(s.skippedWithError)} hint="the check could not answer" />
            {/* Not where the server served no such figure either, so a surface that could not be read never brings it back. */}
            {costShown && s.providerCredits !== undefined && <Figure label="Provider credits" value={formatCredits(s.providerCredits)} hint="spent on the checks" />}
            <Figure label="Reviewed" value={`${formatCount(s.reviewed.correct)} correct · ${formatCount(s.reviewed.wrong)} wrong`} />
          </dl>

          <div className="overflow-x-auto rounded-md border">
            <table aria-label="Checks per decision and hook" className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/30">
                  <th scope="col" className="p-2 text-start font-medium text-muted-foreground">Decision</th>
                  {CONTENT_CHECK_HOOKS.map((hook) => (
                    <th key={hook} scope="col" className="p-2 text-end font-medium text-muted-foreground">{HOOK_LABELS[hook]}</th>
                  ))}
                  <th scope="col" className="p-2 text-end font-medium text-muted-foreground">Total</th>
                </tr>
              </thead>
              <tbody>
                {CONTENT_CHECK_DECISIONS.map((decision) => (
                  <tr key={decision} className="border-b border-border/50">
                    <th scope="row" className="p-2 text-start font-normal">{DECISION_LABELS[decision]}</th>
                    {CONTENT_CHECK_HOOKS.map((hook) => (
                      <td key={hook} className="p-2 text-end tabular-nums">{formatCount(s.byHook[hook].byDecision[decision])}</td>
                    ))}
                    <td className="p-2 text-end tabular-nums">{formatCount(s.byDecision[decision])}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row" className="p-2 text-start font-normal">Median added time</th>
                  {CONTENT_CHECK_HOOKS.map((hook) => (
                    <td key={hook} className="p-2 text-end tabular-nums">{formatMs(s.byHook[hook].medianLatencyMs)}</td>
                  ))}
                  <td className="p-2" />
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      {range !== null && daily.data !== undefined && !daily.isError && (
        <LineChart
          ariaLabel="Checks per day, per decision"
          labels={daily.data.map((d) => formatDayLabel(d.day))}
          series={CONTENT_CHECK_DECISIONS.map((decision): ChartSeries => ({
            label: DECISION_LABELS[decision],
            values: daily.data.map((d) => d.counts[decision]),
            className: LINE_CLASS[decision],
          }))}
        />
      )}
      {range !== null && daily.isError && !summary.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{messageOf(daily.error)}</p>}
    </section>
  )
}
