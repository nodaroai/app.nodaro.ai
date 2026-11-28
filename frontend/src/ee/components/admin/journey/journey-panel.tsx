import type { ReactNode } from "react"
import { ExternalLink, Loader2, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { LinkageUser } from "@/ee/components/admin/users-linkage/types"
import { useUserJourney } from "./api"
import { channelLabel } from "./channels"
import { clarityRecordingsUrl, countryName, deviceLabel, duration, journeySummary } from "./format"
import { JourneyTimeline } from "./journey-timeline"
import type { UserJourney } from "./types"

const CLARITY_PROJECT_ID = import.meta.env.VITE_CLARITY_ID as string | undefined

function Card({ label, value, hint, children }: { readonly label: string; readonly value: string; readonly hint?: string | null; readonly children?: ReactNode }) {
  return (
    <div className="rounded-lg border bg-background p-3 space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-base font-semibold break-words">{value}</p>
      {hint && <p className="text-xs text-muted-foreground break-words">{hint}</p>}
      {children}
    </div>
  )
}

function ArrivalCard({ j }: { readonly j: UserJourney }) {
  if (!j.arrival) {
    return <Card label="Where they came from" value={channelLabel(j.user.firstTouch?.channel)} hint="No tracked visit before signing up" />
  }
  const a = j.arrival
  const hint = [a.campaign ? `Campaign "${a.campaign}"` : null, a.source ?? a.referrerHost, a.landingPath].filter(Boolean).join(" · ")
  return <Card label="Where they came from" value={channelLabel(a.channel)} hint={hint || null} />
}

function SearchCard({ j }: { readonly j: UserJourney }) {
  if (j.search) {
    return (
      <Card label="What they searched" value={j.search.term}>
        <p className={`text-xs font-medium ${j.search.fromAd ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>
          {j.search.fromAd ? "Exact, from the ad" : "From the link's search tag"}
        </p>
      </Card>
    )
  }
  return <Card label="What they searched" value="Not known" hint={j.estimatedQueries ? "See the estimate below" : "The visit did not carry a search term"} />
}

function WhereCard({ j }: { readonly j: UserJourney }) {
  const country = countryName(j.where?.country ?? null)
  const device = deviceLabel(j.where?.device ?? null)
  const value = [country, device].filter(Boolean).join(" · ")
  return <Card label="Where and on what" value={value || "Not known"} />
}

function TimingCard({ j }: { readonly j: UserJourney }) {
  const t = j.timing
  const parts = [
    t.signupAfterMs !== null ? `Signed up after ${duration(t.signupAfterMs)}` : null,
    t.paidAfterMs !== null ? `paid after ${duration(t.paidAfterMs)}` : j.paid ? null : "not paid yet",
  ].filter(Boolean)
  return <Card label="How long it took" value={`${t.visits} visit${t.visits === 1 ? "" : "s"}`} hint={parts.join(", ") || null} />
}

function EstimatedQueries({ queries }: { readonly queries: readonly string[] }) {
  return (
    <div className="rounded-lg border border-dashed border-amber-400/70 bg-amber-50/60 dark:bg-amber-950/20 p-3 space-y-2">
      <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Estimated searches (an estimate only)</p>
      <p className="text-xs text-muted-foreground">
        Google does not tell us what this person searched. These are the top Google searches that led to the same landing page in the week of the visit, from Search Console.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {queries.map((q) => (
          <span key={q} className="rounded-md bg-amber-100 dark:bg-amber-900/40 px-2 py-0.5 text-xs">
            {q}
          </span>
        ))}
      </div>
    </div>
  )
}

/** "1 more account was opened from the same device", from the claim-time signals the Users page already has. */
export function sameDeviceCount(linkage: LinkageUser | null | undefined): number {
  const device = linkage?.signals?.device
  return device ? Math.max(0, device.count - 1) : 0
}

export function JourneyPanel({
  userId,
  email,
  linkage,
  onShowOnMap,
}: {
  readonly userId: string
  readonly email: string
  /** The account's linked-account mark, when the Users page has one. */
  readonly linkage?: LinkageUser | null
  /** Opens the map on this account, which lights its cluster; absent when the map is not offered. */
  readonly onShowOnMap?: (email: string) => void
}) {
  const { data, isLoading, error } = useUserJourney(userId)
  const others = sameDeviceCount(linkage)

  return (
    <section className="rounded-lg border bg-card p-4 space-y-4 text-sm" aria-label="Acquisition journey">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">How they found us</h3>
        {isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
        {error && <p className="text-xs text-destructive">{error.message}</p>}
        {data?.unavailable && <p className="text-xs text-muted-foreground">Journey tracking is not on this database yet.</p>}
        {data && !data.unavailable && <p className="text-base leading-relaxed">{journeySummary(data)}</p>}
      </div>

      {data && !data.unavailable && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <ArrivalCard j={data} />
            <SearchCard j={data} />
            <WhereCard j={data} />
            <TimingCard j={data} />
          </div>
          {!data.search && data.estimatedQueries && <EstimatedQueries queries={data.estimatedQueries} />}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" asChild>
          <a href={clarityRecordingsUrl(CLARITY_PROJECT_ID, userId)} target="_blank" rel="noopener noreferrer">
            <Video className="h-4 w-4 me-1.5" />
            Watch their recordings
            <ExternalLink className="h-3.5 w-3.5 ms-1.5" />
          </a>
        </Button>
        {others > 0 &&
          (onShowOnMap ? (
            <Button size="sm" variant="outline" onClick={() => onShowOnMap(email)}>
              {others === 1 ? "1 more account opened from the same device" : `${others} more accounts opened from the same device`}
            </Button>
          ) : (
            <span className="self-center text-xs text-muted-foreground">
              {others === 1 ? "1 more account opened from the same device" : `${others} more accounts opened from the same device`}
            </span>
          ))}
      </div>

      {data && !data.unavailable && (
        <div>
          <h3 className="text-sm font-semibold mb-1">What they did, in order</h3>
          <JourneyTimeline visits={data.visits} truncated={data.truncated} />
        </div>
      )}
    </section>
  )
}
