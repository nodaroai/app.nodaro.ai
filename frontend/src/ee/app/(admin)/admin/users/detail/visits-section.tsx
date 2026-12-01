import { useState } from "react"
import { Link } from "react-router-dom"
import { ExternalLink } from "lucide-react"
import { SourceBadge } from "@/ee/components/admin/journey/source-badge"
import { sourceKeyOf } from "@/ee/components/admin/journey/sources"
import { useUserVisits } from "./api"
import { madeLine, madeTotal, seconds, shortDateTime, VISIT_PERIOD_LABELS } from "./format"
import { Section, SectionState, Segmented, Stat } from "./section"
import { VISIT_PERIODS, type VisitPeriod, type VisitsResponse } from "./types"

const PERIOD_OPTIONS = VISIT_PERIODS.map((value) => ({ value, label: VISIT_PERIOD_LABELS[value] }))

export function VisitsSection({
  userId,
  jobsPath,
  recordingUrlFor,
}: {
  readonly userId: string
  readonly jobsPath: string | null
  /** The recording of one visit (its own time in Clarity). */
  readonly recordingUrlFor: (visit: { readonly startedAt: string; readonly endedAt: string }) => string
}) {
  const [days, setDays] = useState<VisitPeriod>("30")
  const q = useUserVisits(userId, days)
  return (
    <Section
      id="visits"
      title="When they were here"
      tone="teal"
      aside={<Segmented label="Visits period" value={days} options={PERIOD_OPTIONS} onChange={setDays} />}
    >
      <SectionState isLoading={q.isLoading} error={q.error} ready={q.data !== undefined} isOtherPeriod={q.isPlaceholderData} unavailable={q.data?.unavailable}>
        {q.data && <VisitsBody v={q.data} jobsPath={jobsPath} recordingUrlFor={recordingUrlFor} />}
      </SectionState>
    </Section>
  )
}

function VisitsBody({
  v,
  jobsPath,
  recordingUrlFor,
}: {
  readonly v: VisitsResponse
  readonly jobsPath: string | null
  readonly recordingUrlFor: (visit: { readonly startedAt: string; readonly endedAt: string }) => string
}) {
  const s = v.summary
  const longest = Math.max(1, ...v.visits.map((x) => x.durationSeconds))
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Visits" value={s.visits.toLocaleString("en-US")} />
        <Stat label="Time on site" value={seconds(s.totalSeconds)} />
        <Stat label="Average visit" value={seconds(s.averageSeconds)} />
        <Stat
          label="Made"
          value={madeTotal(s.made).toLocaleString("en-US")}
          hint={[madeLine(s.made), s.madeOutsideVisits > 0 ? `${s.madeOutsideVisits} started outside a visit (API or MCP)` : null].filter(Boolean).join(" · ")}
        />
        <Stat label="Credits spent" value={s.creditsSpent.toLocaleString("en-US")} />
      </div>

      {v.visits.length === 0 ? (
        <p className="text-sm text-muted-foreground">No visits in this period.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">When</th>
                <th className="px-3 py-2 text-start font-medium">How long</th>
                <th className="px-3 py-2 text-start font-medium">Came from</th>
                <th className="px-3 py-2 text-start font-medium">Where</th>
                <th className="px-3 py-2 text-start font-medium">What they made</th>
                <th className="px-3 py-2 text-end font-medium">Credits</th>
                <th className="px-3 py-2"><span className="sr-only">Links</span></th>
              </tr>
            </thead>
            <tbody>
              {v.visits.map((x) => (
                <tr key={x.id} className="border-t align-top">
                  <td className="px-3 py-2 whitespace-nowrap">{shortDateTime(x.startedAt)}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="w-14 tabular-nums">{seconds(x.durationSeconds)}</span>
                      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <span className="block h-full bg-teal-500" style={{ width: `${(x.durationSeconds / longest) * 100}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {x.channel ? <SourceBadge sourceKey={sourceKeyOf({ channel: x.channel, source: x.source })} short /> : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-3 py-2 max-w-[240px]">
                    <span className="block truncate" title={[x.site, x.landingPath].filter(Boolean).join("")}>
                      {[x.site, x.landingPath].filter(Boolean).join("") || "—"}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {x.pageCount} page{x.pageCount === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className="px-3 py-2">{madeLine(x.made)}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums">{x.creditsSpent.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-xs">
                    {jobsPath && madeTotal(x.made) > 0 && (
                      <Link to={jobsPath} className="me-3 underline underline-offset-2">
                        Jobs
                      </Link>
                    )}
                    <a href={recordingUrlFor(x)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                      Recording
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {v.truncated && <p className="text-xs text-muted-foreground">More visits or jobs exist than one answer reads; only the newest are listed.</p>}
    </div>
  )
}
