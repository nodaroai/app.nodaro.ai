import { useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useConsentCounts, type CountsEnv, type CountsRange } from "@/ee/components/admin/consent/popup-api"
import {
  compareRates,
  countsByPopup,
  measurementYes,
  rate,
  SHOWS_TO_READ,
  type PopupMode,
  type PopupVersionCounts,
} from "@/ee/components/admin/consent/popup-rates"
import { countText, percentText } from "./format"
import { NUMBER_CELL, NUMBER_HEAD } from "./parts"
import type { SiteAnalyticsDays } from "./types"

const DAY_MS = 86_400_000

/** Today's wording (the yardstick) and the new one: the pair every table compares. */
const COMPARED: readonly [number, number] = [1, 2]

const VERSION_LABELS: Readonly<Record<number, string>> = {
  1: "1 · Your choice about tracking",
  2: "2 · Help us make Nodaro better",
}

const versionLabel = (version: number): string => VERSION_LABELS[version] ?? `Version ${version}`

const NONE: PopupVersionCounts = { shown: 0, accept: 0, reject: 0, customMeasure: 0, customNone: 0, browsed: 0, welcome: 0 }

/** The last `days` UTC days, today included. */
export function countsRangeOf(days: number, now: number = Date.now()): CountsRange {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  return { from: day(now - (days - 1) * DAY_MS), to: day(now) }
}

interface Popup {
  readonly mode: PopupMode
  readonly title: string
  readonly note: string
  /** The rate that picks the winner: the banner's accepts (higher wins), the notice's rejects (lower wins). */
  readonly decides: "accept" | "reject"
}

const POPUPS: readonly Popup[] = [
  {
    mode: "in",
    title: "EU banner",
    note: "Asks first, where a yes is needed before measuring (the EU, the UK and the other places that ask first). The accept rate decides: higher wins.",
    decides: "accept",
  },
  {
    mode: "no",
    title: "Israel notice",
    note: "A notice: browsing on turns measurement on. The reject rate decides: lower wins.",
    decides: "reject",
  },
]

/** A rate in percentage points with its sign: 0.1 → "+10.0". */
const pointsText = (ratio: number): string => `${ratio < 0 ? "-" : "+"}${Math.abs(ratio * 100).toFixed(1)}`

const rateText = (part: number, shown: number): string => {
  const r = rate(part, shown)
  return r === null ? "–" : percentText(r)
}

function Decides({ on, children }: { on: boolean; children: string }) {
  return on ? <strong>{children}</strong> : <>{children}</>
}

/** The difference in the deciding rate, version 2 against 1; none where `compareRates` gives none. */
function comparisonText(popup: Popup, a: PopupVersionCounts, b: PopupVersionCounts): string | null {
  const part = (c: PopupVersionCounts) => (popup.decides === "accept" ? c.accept : c.reject)
  const result = compareRates({ part: part(a), shown: a.shown }, { part: part(b), shown: b.shown })
  if (!result) return null
  return `Version ${COMPARED[1]} vs ${COMPARED[0]}: ${pointsText(result.diff)} points (95%: ${pointsText(result.low)} to ${pointsText(result.high)})`
}

function PopupTable({ popup, byVersion }: { popup: Popup; byVersion: Readonly<Record<number, PopupVersionCounts>> }) {
  const versions = [...new Set([...COMPARED, ...Object.keys(byVersion).map(Number)])].sort((a, b) => a - b)
  const countsOf = (version: number) => byVersion[version] ?? NONE
  const notice = popup.mode === "no"
  const [first, second] = COMPARED.map(countsOf) as [PopupVersionCounts, PopupVersionCounts]
  const ready = first.shown >= SHOWS_TO_READ && second.shown >= SHOWS_TO_READ
  const comparison = comparisonText(popup, first, second)

  return (
    <section aria-label={popup.title} className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">{popup.title}</h3>
        <p className="text-xs text-muted-foreground">{popup.note}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label={`${popup.title} by version`}>
          <thead>
            <tr className="text-muted-foreground border-b">
              <th className="text-start py-2 font-medium">Version</th>
              <th className={NUMBER_HEAD}>Shows</th>
              <th className={NUMBER_HEAD}>Accept</th>
              <th className={NUMBER_HEAD}>Reject</th>
              <th className={NUMBER_HEAD}>Custom</th>
              {notice && <th className={NUMBER_HEAD}>Browsed on</th>}
              <th className={NUMBER_HEAD}>Welcome</th>
              <th className={NUMBER_HEAD}>
                <Decides on={popup.decides === "accept"}>Accept rate</Decides>
              </th>
              <th className={NUMBER_HEAD}>
                <Decides on={popup.decides === "reject"}>Reject rate</Decides>
              </th>
              <th className={NUMBER_HEAD}>Custom rate</th>
              {!notice && <th className={NUMBER_HEAD}>Measurement yes</th>}
            </tr>
          </thead>
          <tbody>
            {versions.map((version) => {
              const c = countsOf(version)
              const custom = c.customMeasure + c.customNone
              return (
                <tr key={version} className="border-b border-border/50">
                  <th scope="row" className="text-start py-1.5 pe-3 font-normal whitespace-nowrap">
                    {versionLabel(version)}
                  </th>
                  <td className={NUMBER_CELL}>{countText(c.shown)}</td>
                  <td className={NUMBER_CELL}>{countText(c.accept)}</td>
                  <td className={NUMBER_CELL}>{countText(c.reject)}</td>
                  <td className={NUMBER_CELL}>{countText(custom)}</td>
                  {notice && <td className={NUMBER_CELL}>{countText(c.browsed)}</td>}
                  <td className={NUMBER_CELL}>{countText(c.welcome)}</td>
                  <td className={NUMBER_CELL}>
                    <Decides on={popup.decides === "accept"}>{rateText(c.accept, c.shown)}</Decides>
                  </td>
                  <td className={NUMBER_CELL}>
                    <Decides on={popup.decides === "reject"}>{rateText(c.reject, c.shown)}</Decides>
                  </td>
                  <td className={NUMBER_CELL}>{rateText(custom, c.shown)}</td>
                  {!notice && <td className={NUMBER_CELL}>{rateText(measurementYes(c), c.shown)}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="text-xs text-muted-foreground space-y-0.5">
        {comparison && <p>{comparison}</p>}
        {ready ? (
          <p className="font-medium text-foreground">Ready to read</p>
        ) : (
          COMPARED.map((version) => {
            const shown = countsOf(version).shown
            return shown >= SHOWS_TO_READ ? null : (
              <p key={version}>
                Version {version}: {countText(shown)} of {countText(SHOWS_TO_READ)} shows
              </p>
            )
          })
        )}
      </div>
    </section>
  )
}

/**
 * The privacy popup's wordings side by side (our own anonymous counts:
 * backend/src/ee/routes/consent-count.ts): a table per popup, a row per
 * version, the rate that decides each popup in bold, the difference between
 * the versions with its 95% interval, and whether each version has been shown
 * often enough to read. Production's counts, or staging's on the switch: the
 * two share one database and are kept apart.
 */
export function PrivacyPopupSection({ days }: { readonly days: SiteAnalyticsDays }) {
  const [env, setEnv] = useState<CountsEnv>("production")
  // Fixed for the chosen period while the page is open, so the query key stays put.
  const range = useMemo(() => countsRangeOf(days), [days])
  const counts = useConsentCounts(range, env)
  const data = counts.data
  const byPopup = data && !data.unavailable && Array.isArray(data.rows) ? countsByPopup(data.rows) : null

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4" aria-label="Privacy popup">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Privacy popup</h2>
          <p className="text-xs text-muted-foreground">
            How each wording of the privacy popup is answered in the last {days} days (UTC), from anonymous counts: no visitor is identified.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {counts.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
          {(["production", "staging"] as const).map((e) => (
            <Button key={e} size="sm" variant={env === e ? "default" : "outline"} aria-pressed={env === e} onClick={() => setEnv(e)}>
              {e === "production" ? "Production" : "Staging"}
            </Button>
          ))}
        </div>
      </div>

      {counts.error ? (
        <p className="text-sm text-destructive">{counts.error.message}</p>
      ) : data?.unavailable ? (
        <p className="text-sm text-muted-foreground">Not counted yet: the table arrives with the next platform release.</p>
      ) : byPopup ? (
        POPUPS.map((popup) => <PopupTable key={popup.mode} popup={popup} byVersion={byPopup[popup.mode]} />)
      ) : null}
    </section>
  )
}
