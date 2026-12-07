import type { MarkCoverage, ServiceRow, ServiceStep, SiteMark } from "@/ee/components/admin/journey/types"
import { Deltas } from "./deltas"
import { markNote } from "./funnel-copy"
import type { EarlierSite } from "./references"

/** The Tools services by name; an id without one is shown as it is. */
const SERVICE_NAMES: Readonly<Record<string, string>> = {
  "create-image": "Create Image",
  "create-video": "Create Video",
  "create-music": "Create Music",
  "create-speech": "Create Speech",
  "video-remake": "Remake",
  "video-dub": "Dub",
  trends: "Trends",
  apps: "Apps",
  explore: "Explore",
  account: "Account",
  image: "Image",
  video: "Video",
  music: "Music",
  speech: "Speech",
  "speech-studio": "Voice Studio",
  "speech-dialogue": "Dialogue",
  ads: "Ads",
  share: "Share",
  other: "Other (not on the list)",
}

export const serviceName = (id: string): string => SERVICE_NAMES[id] ?? id

const COLUMNS: ReadonlyArray<{ readonly key: ServiceStep; readonly label: string; readonly mark: SiteMark }> = [
  { key: "opened", label: "Opened", mark: "service_open" },
  { key: "touched", label: "Touched", mark: "service_touch" },
  { key: "blocked", label: "Asked to sign in", mark: "generate_blocked" },
  { key: "signedUpAfterBlocked", label: "Signed up after", mark: "signup" },
  { key: "ranAfterSignIn", label: "Ran after sign-in", mark: "resumed_run" },
]

const fmt = (n: number) => n.toLocaleString("en-US")

/** The last column: the runs of the range's new accounts, or where a service's runs are counted instead. */
function RanCell({ row }: { readonly row: ServiceRow }) {
  if (row.newAccountsRan === null) {
    const why =
      row.newAccountsRanMissing === "counted-under" && row.ranCountedUnder
        ? `counted under ${serviceName(row.ranCountedUnder)}`
        : "no runs of its own: its runs carry another service's name, or none"
    return <td className="px-3 py-2 text-end text-xs italic text-muted-foreground">{why}</td>
  }
  return (
    <td className="px-3 py-2 text-end tabular-nums">
      {fmt(row.newAccountsRan)}
      {row.ranIncludes.length > 0 && (
        <span className="block text-xs italic text-muted-foreground">includes {row.ranIncludes.map(serviceName).join(", ")}&rsquo;s runs</span>
      )}
    </td>
  )
}

/**
 * One row per Tools service: how many signed-out visitor-days opened it,
 * touched it and were asked to sign in by it, how many new accounts signed up
 * after being blocked on it, how many ran the kept draft after signing in, and
 * how many of the range's new accounts ran it within 7 days. The step each row
 * loses the most at is marked; a service whose visitors were asked to sign in
 * and none signed up after is flagged.
 */
export function ServiceTable({
  services,
  coverage,
  earlier = [],
}: {
  readonly services: readonly ServiceRow[]
  readonly coverage: Readonly<Record<SiteMark, MarkCoverage>>
  /** The same days earlier, which each step of each service is set against. */
  readonly earlier?: readonly EarlierSite[]
}) {
  if (services.length === 0) return <p className="text-sm text-muted-foreground">No service was opened in this range.</p>
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">Each service</caption>
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="px-3 py-2 text-start font-medium">Service</th>
              {COLUMNS.map((c) => {
                const note = markNote(coverage[c.mark])
                return (
                  <th key={c.key} scope="col" className="px-3 py-2 text-end font-medium">
                    {c.label}
                    {note && <span className="block text-xs font-normal italic">{note}</span>}
                  </th>
                )
              })}
              <th scope="col" className="px-3 py-2 text-end font-medium">New accounts ran it *</th>
            </tr>
          </thead>
          <tbody>
            {services.map((row) => (
              <tr key={row.service} data-flagged={row.flagged ? "true" : undefined} className="border-b last:border-b-0">
                <th scope="row" className="px-3 py-2 text-start font-medium whitespace-nowrap">
                  {serviceName(row.service)}
                  {row.flagged && <span className="ms-2 text-xs font-normal text-destructive">nobody signed up after</span>}
                </th>
                {COLUMNS.map((c) => {
                  const drop = row.biggestDrop?.to === c.key
                  return (
                    <td
                      key={c.key}
                      data-biggest-drop={drop ? "true" : undefined}
                      title={drop && row.biggestDrop ? `The biggest drop: ${fmt(row.biggestDrop.lost)} fewer than the step before` : undefined}
                      className={`px-3 py-2 text-end tabular-nums ${drop ? "bg-destructive/10 font-semibold text-destructive" : ""}`}
                    >
                      {fmt(row[c.key])}
                      <Deltas
                        current={coverage[c.mark].coverage === "whole" ? row[c.key] : null}
                        earlier={earlier.map((e) => ({
                          offset: e.offset,
                          // A service nobody opened on the earlier days was opened by none: a zero, not a gap.
                          value: e.view && e.view.markCoverage[c.mark].coverage === "whole" ? (e.view.services.find((s) => s.service === row.service)?.[c.key] ?? 0) : null,
                        }))}
                      />
                    </td>
                  )
                })}
                <RanCell row={row} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Opened, touched and asked to sign in are signed-out visitor-days; asked to sign in is for any action that needs an account. Signed up after counts new accounts blocked on the service the day they signed up. Ran after sign-in is signed-in visitor-days that ran the draft kept for them. The last column is accounts that signed up in the range and ran the service within 7 days, the company&rsquo;s own left out. The marked number in each row is where it loses the most people.
      </p>
      <p className="text-xs text-muted-foreground">
        * New accounts ran it: sign-ups are taken by UTC day, and an account younger than 7 days can still add to it. It is not set against earlier days, whose accounts have had longer to run.
      </p>
    </div>
  )
}
