import { useEffect, useId } from "react"
import { Loader2 } from "lucide-react"
import { useSiteSteps } from "@/ee/components/admin/journey/api"
import { ratioSentence } from "@/ee/components/admin/journey/format"
import type { CountryConsent, MarkCoverage, SiteMark, SiteStepsDays, SiteStepsView } from "@/ee/components/admin/journey/types"
import { BAR_TONES } from "./funnel-chart"
import { barWidths, dayAfter, dayLabel, markNote } from "./funnel-copy"
import { Deltas, type EarlierCompare, type EarlierRate, type EarlierValue } from "./deltas"
import type { EarlierSite } from "./references"
import { ServiceTable } from "./service-table"
import { UniquePeople } from "./unique-people"

const fmt = (n: number) => n.toLocaleString("en-US")

/** Why a sign-in was offered, in words. */
const SIGNIN_REASONS: Readonly<Record<string, string>> = {
  gift: "Gift",
  "login-button": "Log in button",
  "signup-button": "Sign up button",
  "product-action": "An action in a product",
  header: "Header",
  "app-login-page": "The app's login page",
}

/** A number of the earlier days, where its mark is counted over every one of them. */
function earlierOf(earlier: readonly EarlierSite[], mark: SiteMark, pick: (view: SiteStepsView) => number): EarlierValue[] {
  return earlier.map((e) => ({ offset: e.offset, value: e.view && e.view.markCoverage[mark].coverage === "whole" ? pick(e.view) : null }))
}

/** A bar's rate on the bar before it, now and on the earlier days, where both are counted over every day. */
function rateOf(earlier: readonly EarlierSite[], step: VisitorBar, before: VisitorBar): EarlierRate {
  const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null)
  return {
    current: rate(step.count, before.count),
    earlier: earlier.map((e) => {
      const whole = e.view && e.view.markCoverage[step.mark].coverage === "whole" && e.view.markCoverage[before.mark].coverage === "whole"
      return { offset: e.offset, value: e.view && whole ? rate(step.pick(e.view), before.pick(e.view)) : null }
    }),
  }
}

interface VisitorBar {
  readonly label: string
  readonly count: number
  /** The unit, said in the bar: visitor-days, or accounts. */
  readonly unit: string
  /** The verb of the sentence under it; null when it has no rate on the bar before. */
  readonly verb: string | null
  readonly coverage: MarkCoverage
  readonly mark: SiteMark
  readonly pick: (view: SiteStepsView) => number
}

/**
 * signed-out visitor-days → offered a sign-in → signed up (the new accounts
 * whose browser was counted that day). Like the account funnel, a bar not
 * counted over the whole range narrows nothing after it and gets no rate; the
 * last bar is in accounts, so it gets no rate on the visitor-days before it.
 */
function VisitorSteps({ view, earlier, compare }: { readonly view: SiteStepsView; readonly earlier: readonly EarlierSite[]; readonly compare: EarlierCompare }) {
  const c = view.markCoverage
  const steps: readonly VisitorBar[] = [
    { label: "Signed-out visitor-days", count: view.visitors, unit: "visitor-days", verb: null, coverage: c.visit, mark: "visit", pick: (v) => v.visitors },
    { label: "Reached sign-in", count: view.reachedSignIn, unit: "visitor-days", verb: "reached sign-in", coverage: c.signin_shown, mark: "signin_shown", pick: (v) => v.reachedSignIn },
    { label: "Signed up", count: view.signups.countedVisitor, unit: "accounts", verb: null, coverage: c.signup, mark: "signup", pick: (v) => v.signups.countedVisitor },
  ]
  const whole = steps.map((s) => s.coverage.coverage === "whole")
  const widths = barWidths(
    steps.map((s) => s.count),
    22,
    whole,
  )
  const pricingNote = markNote(c.pricing_open)
  return (
    <div className="rounded-lg border bg-card p-6 flex flex-col items-center" role="list" aria-label="Visitor steps">
      {steps.map((step, i) => {
        const before = steps[i - 1]
        const note = markNote(step.coverage)
        const rated = before && step.verb && whole[i] && whole[i - 1]
        return (
          <div key={step.label} role="listitem" className="w-full flex flex-col items-center" style={{ width: `${widths[i]}%`, minWidth: "14rem" }}>
            {before && (
              <p className="py-2 text-sm text-muted-foreground">
                {rated ? ratioSentence(step.count, before.count, step.verb ?? "") : step.unit === before.unit ? "No rate: one of the two is not counted over the whole range." : "In accounts, not visitor-days: no rate on the step before."}
              </p>
            )}
            <div className={`w-full h-14 rounded-md flex items-center justify-between px-4 text-white ${BAR_TONES[i] ?? "bg-blue-400"}`}>
              <span className="text-sm font-semibold truncate">
                {step.label} <span className="font-normal opacity-90">({step.unit})</span>
              </span>
              <span className="text-xl font-bold tabular-nums">{fmt(step.count)}</span>
            </div>
            <Deltas
              current={whole[i] ? step.count : null}
              earlier={earlierOf(earlier, step.mark, step.pick)}
              rate={rated && before ? rateOf(earlier, step, before) : undefined}
              compare={compare}
              className="justify-center pt-1"
            />
            {note && <p className="pt-1 text-xs italic text-muted-foreground">{note}</p>}
            {step.label === "Reached sign-in" && (
              <p className="pt-1 text-sm text-muted-foreground" data-testid="pricing-opened">
                Opened pricing: {fmt(view.pricingOpened)} signed-out visitor-days{pricingNote ? ` (${pricingNote})` : ""}.
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Said once above everything, only when no mark has been counted at all (never above a count). */
const nothingCounted = (view: SiteStepsView): boolean => Object.values(view.markCoverage).every((m) => m.coverage === "none")

/** One plain line: consented visitor-days against every visitor-day, or why there is no such line. */
function consentLine(view: SiteStepsView): string {
  if (view.consentRateMissing === "not-read") return "How many visitors allow tracking cannot be estimated right now: the consented visits could not be counted."
  if (view.consentRate === null) return "Too few visitor-days to estimate how many visitors allow tracking."
  const from = view.consentFromDay ? ` Taken from ${dayLabel(view.consentFromDay)}, the first whole day counted without cookies.` : ""
  return `About ${Math.round(view.consentRate * 100)}% as many visitor-days allowed tracking as there were visitor-days, signed out and signed in (an estimate; can pass 100%: a visitor who allows tracking is one per browser, while the count without cookies is one per network address and browser).${from}`
}

/**
 * The first whole UTC day the visitor counter has, when it started inside the
 * range: the day after its first day, which is never a whole one. Null when the
 * range is counted from its first day, or from when is not known.
 */
export function firstWholeDayOf(view: SiteStepsView): string | null {
  const visit = view.markCoverage.visit
  return visit.coverage === "since" && visit.countedFrom ? dayAfter(visit.countedFrom) : null
}

/** The countries listed by name; the rest are summed into one row. */
const COUNTRY_ROWS = 12

const regionNames = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null

function countryName(code: string): string {
  if (code === "??") return "Unknown"
  try {
    return regionNames?.of(code) ?? code
  } catch {
    return code
  }
}

const pct = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`)

/**
 * The consent estimate per country: where people decline tracking most, the
 * consented numbers below miss the most. A country with under 50 visitor-days
 * gets no rate.
 */
function ConsentByCountry({ rows }: { readonly rows: readonly CountryConsent[] | null }) {
  if (rows === null) return <p className="text-sm text-muted-foreground">The estimate per country cannot be read right now.</p>
  if (rows.length === 0) return null
  const named = rows.slice(0, COUNTRY_ROWS)
  const rest = rows.slice(COUNTRY_ROWS)
  const restVisitors = rest.reduce((n, r) => n + r.visitorDays, 0)
  const restConsented = rest.reduce((n, r) => n + r.consentedDays, 0)
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">Visitors who allowed tracking, per country</caption>
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="px-3 py-2 text-start font-medium">Country</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">Visitor-days</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">Allowed tracking</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">Estimate</th>
            </tr>
          </thead>
          <tbody>
            {named.map((r) => (
              <tr key={r.country} className="border-b last:border-b-0">
                <th scope="row" className="px-3 py-2 text-start font-medium">{countryName(r.country)}</th>
                <td className="px-3 py-2 text-end tabular-nums">{fmt(r.visitorDays)}</td>
                <td className="px-3 py-2 text-end tabular-nums">{fmt(r.consentedDays)}</td>
                <td className="px-3 py-2 text-end tabular-nums">{pct(r.rate)}</td>
              </tr>
            ))}
            {rest.length > 0 && (
              <tr className="text-muted-foreground">
                <th scope="row" className="px-3 py-2 text-start font-medium">{rest.length} more countries</th>
                <td className="px-3 py-2 text-end tabular-nums">{fmt(restVisitors)}</td>
                <td className="px-3 py-2 text-end tabular-nums">{fmt(restConsented)}</td>
                <td className="px-3 py-2 text-end tabular-nums">—</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Per country: visitor-days counted without cookies, signed out and signed in, beside the visitor-days that allowed tracking (each in the country of its first visit that day). No estimate under 50 visitor-days.
      </p>
    </div>
  )
}

function Body({ view, earlier, compare }: { readonly view: SiteStepsView; readonly earlier: readonly EarlierSite[]; readonly compare: EarlierCompare }) {
  const signedInNote = markNote(view.markCoverage.visit)
  return (
    <>
      {nothingCounted(view) && <p className="text-sm italic text-muted-foreground">Nothing is counted yet.</p>}
      <VisitorSteps view={view} earlier={earlier} compare={compare} />
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>
          {fmt(view.signups.total)} new accounts in all; {fmt(view.signups.countedVisitor)} of them were counted as visitors the same day.
        </p>
        <p>
          {fmt(view.returning.visitors)} signed-in visitor-days{signedInNote ? ` (${signedInNote})` : ""}.
        </p>
        {view.heldBack > 0 && (
          <p>
            {fmt(view.heldBack)} visitor-days held back by the per-network cap (more than 50 new visitors from one network in a day)
            {markNote(view.markCoverage.held_back) ? ` (${markNote(view.markCoverage.held_back)})` : ""}.
            {view.heldBackClaimedSignedIn > 0 && ` ${fmt(view.heldBackClaimedSignedIn)} of them from pages that said their visitor was signed in, with no session.`}
          </p>
        )}
        {view.signInReasons.length > 0 && (
          <p>
            Why a sign-in was offered (summed over the sites, so one visitor can count under more than one):{" "}
            {view.signInReasons.map((r) => `${SIGNIN_REASONS[r.reason] ?? r.reason} ${fmt(r.count)}`).join(" · ")}
          </p>
        )}
      </div>
      <UniquePeople unique={view.unique} />
      <ServiceTable services={view.services} coverage={view.markCoverage} earlier={earlier} />
      <p className="text-sm">{consentLine(view)}</p>
      <ConsentByCountry rows={view.consentByCountry ?? null} />
    </>
  )
}

/**
 * Every visitor of the production sites, whether or not they allowed tracking:
 * counted once a day per step without knowing who they are (UTC days), so
 * every number is of visitor-days. Then each Tools service, step by step.
 */
export function VisitorStepsSection({
  days,
  onFirstWholeDay,
  earlier = [],
  compare = "share",
}: {
  readonly days: SiteStepsDays | null
  /** The same days earlier, which the steps and each service are set against. */
  readonly earlier?: readonly EarlierSite[]
  /** What each bar's line compares with the earlier days: the page's one choice. */
  readonly compare?: EarlierCompare
  /** Told the counter's first whole day when it started inside the range asked for. */
  readonly onFirstWholeDay?: (day: string) => void
}) {
  const { data, isLoading, isFetching, isPlaceholderData, error } = useSiteSteps(days)
  const view = data && !data.unavailable ? data : null
  const headingId = useId()
  const firstWholeDay = view && !isPlaceholderData ? firstWholeDayOf(view) : null
  useEffect(() => {
    if (firstWholeDay) onFirstWholeDay?.(firstWholeDay)
  }, [firstWholeDay, onFirstWholeDay])

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-semibold">Visitors (every visitor, no cookies)</h2>
          <p className="text-sm text-muted-foreground">
            Every visitor of the sites in the range above, counted without cookies and without knowing who they are.
          </p>
          <p className="text-sm text-muted-foreground">A visitor-day is one person on one day; a person who comes on three days counts three times.</p>
          <p className="text-sm text-muted-foreground">The steps below are of signed-out visitors; signed-in visitors are on their own line.</p>
        </div>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      </div>

      {isLoading && !data ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
        </div>
      ) : error && !data ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : data?.unavailable ? (
        <p className="text-sm text-muted-foreground">Visitor counting is not on this database yet.</p>
      ) : view ? (
        // An earlier answer shown while the new one loads is dimmed, so it is never read as the new range's.
        <div aria-busy={isPlaceholderData} className={`space-y-4 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
          <Body view={view} earlier={earlier} compare={compare} />
        </div>
      ) : null}
    </section>
  )
}
