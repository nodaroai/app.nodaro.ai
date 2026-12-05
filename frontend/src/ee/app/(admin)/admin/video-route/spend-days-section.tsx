import type { VideoRouteSpendDay } from "@/ee/lib/video-route-api"
import { money, signedMoney, usd } from "./money"

/** The gap column's own caveat (its header's title). */
const OTHER_SPEND_NOTE =
  "What the account spent beyond everything every environment recorded (bills and routed images). The known other spend on the account (set in the settings) is not taken off here; the account check takes it off."

/** What every environment recorded, one figure each ("dev $27.25 · production $3.12"). */
function envSplit(byEnv: Record<string, number> | undefined): string {
  return Object.entries(byEnv ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([env, n]) => `${env} ${money(n)}`)
    .join(" · ")
}

/** This environment's routed images of the day: the billed figure and how many had one, then any not billed yet and any lost. */
function ImagesCell({ d }: { d: VideoRouteSpendDay }) {
  const pending = d.imagePendingUsd ?? 0
  const unpriced = d.imageUnpriced ?? 0
  const lost = d.imageLossJobs ?? 0
  if ((d.imageJobs ?? 0) === 0 && (d.imagesUsd ?? 0) === 0 && pending === 0 && unpriced === 0) return <td className="pe-4 tabular-nums">-</td>
  return (
    <td className="pe-4 tabular-nums">
      {`${money(d.imagesUsd)} (${d.imageJobs ?? 0})`}
      {pending > 0 && <span className="block text-muted-foreground">{`+${money(pending)} not billed yet, at quote`}</span>}
      {unpriced > 0 && <span className="block text-muted-foreground">{`+${unpriced} with no figure`}</span>}
      {lost > 0 && <span className="block text-amber-600 dark:text-amber-400">{`lost ${money(d.imageLossUsd)} (${lost}): did not complete`}</span>}
    </td>
  )
}

/**
 * Admin → Video route, "Daily spend check" (backend/src/ee/billing/video-route-watch.ts):
 * what this environment recorded each day (its bills and its routed images)
 * beside what every environment recorded, and the shared account's spend set
 * against the sum of every environment's, never this one's alone. A day kept
 * before a figure was recorded shows "-" there.
 */
export function SpendDaysSection({ days }: { days: VideoRouteSpendDay[] }) {
  return (
    <section className="flex flex-col gap-2" aria-label="Daily spend check">
      <h2 className="font-medium">Daily spend check</h2>
      <p className="text-sm text-muted-foreground">
        Each day, the bills this environment recorded (counted on the day the route billed each, and corrected for nine days as late
        bills arrive), on charged runs and as known losses (runs that failed, replaced sends, sends given up on and billed later), and
        what the route billed for its routed image jobs (on the day the route reported each done; one that did not complete after is
        shown as lost, one with no billed figure at its quote or as having none), beside what every environment recorded for the same day
        and what the route's account reports it spent. The account is shared by every environment on this database, so its spend is set
        against everything they all recorded, never against this environment's alone. What it spent beyond that is shown for context and
        raises no alert here: the account check below alerts, with the sends still to be billed, the unrouted jobs and the known other
        spend counted too. This column does not take the known other spend set in the settings off the account's spend.
      </p>
      {days.length === 0 ? (
        <p className="text-sm text-muted-foreground">No day checked yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th className="pe-4 text-start">Day</th>
                <th className="pe-4 text-start">Jobs (this environment)</th>
                <th className="pe-4 text-start">Recorded (this environment)</th>
                <th className="pe-4 text-start">Known losses (this environment)</th>
                <th className="pe-4 text-start">Routed images (this environment)</th>
                <th className="pe-4 text-start">Recorded (all environments)</th>
                <th className="pe-4 text-start">Route reports</th>
                <th className="text-start" title={OTHER_SPEND_NOTE}>Account beyond all environments</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => {
                const split = envSplit(d.byEnv)
                // A day kept before every environment's bills were recorded measured its gap against this environment alone.
                const gap = typeof d.allEnvironmentsUsd === "number" ? d.unexplainedUsd : null
                return (
                  <tr key={d.day}>
                    <td className="pe-4 font-mono">{d.day}</td>
                    <td className="pe-4 tabular-nums">{d.jobs}</td>
                    <td className="pe-4 tabular-nums">{usd(d.recordedUsd)}</td>
                    <td className="pe-4 tabular-nums">{d.failedJobs > 0 ? `${usd(d.lossesUsd)} (${d.failedJobs})` : "-"}</td>
                    <ImagesCell d={d} />
                    <td className="pe-4 tabular-nums">
                      {money(d.allEnvironmentsUsd)}
                      {split && <span className="block text-muted-foreground">{split}</span>}
                    </td>
                    <td className="pe-4 tabular-nums">{money(d.actualUsd)}</td>
                    <td className="tabular-nums" title={typeof gap === "number" && gap < 0 ? "Everything every environment recorded comes to more than the account spent" : undefined}>
                      {signedMoney(gap)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
