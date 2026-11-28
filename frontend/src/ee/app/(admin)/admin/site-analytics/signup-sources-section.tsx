import { useMemo } from "react"
import { Link, useNavigate } from "react-router-dom"
import { useJourneySources, type SignupRange } from "@/ee/components/admin/journey/source-api"
import { SourceBar } from "../users/source-bar"
import { useDeploymentPayerMode } from "../users/user-admin-helpers"
import type { SiteAnalyticsDays } from "./types"

const DAY_MS = 86_400_000

/** The Users page filtered to one source, from the same start as this report. */
export function usersBySourcePath(range: SignupRange, key: string | null): string {
  const params = new URLSearchParams()
  if (key) params.set("source", key)
  if (range.from) params.set("from", range.from)
  const query = params.toString()
  return query ? `/admin/users?${query}` : "/admin/users"
}

/**
 * Sign-ups of the period by where they came from: our own records (the
 * acquisition journey), not Google's. A source opens the Users table filtered
 * to the people it brought.
 */
export function SignupSourcesSection({ days }: { readonly days: SiteAnalyticsDays }) {
  const navigate = useNavigate()
  const { payerMode, ready } = useDeploymentPayerMode()
  // Fixed for the chosen period while the page is open, so the query key stays put.
  const range = useMemo<SignupRange>(() => ({ from: new Date(Date.now() - days * DAY_MS).toISOString(), to: null }), [days])
  const sources = useJourneySources(range, ready && !payerMode)
  if (payerMode) return null

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Sign-ups by source">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Sign-ups by source</h2>
          <p className="text-xs text-muted-foreground">
            Who signed up in the last {days} days and where they first came from, from our own records. Pick a source to see those people.
          </p>
        </div>
        <Link to={usersBySourcePath(range, null)} className="text-xs underline-offset-4 hover:underline">
          Open in Users →
        </Link>
      </div>
      <SourceBar data={sources.data} selectedKey={null} onSelect={(key) => navigate(usersBySourcePath(range, key))} />
    </section>
  )
}
