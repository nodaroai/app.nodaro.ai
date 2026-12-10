import { useCallback, useId, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { useJourneyFunnel } from "@/ee/components/admin/journey/api"
import { israelDay } from "@/ee/components/admin/journey/format"
import { numbersOn } from "@/ee/components/admin/numbers/api"
import { LanguageToggle, useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { RetentionPanel } from "@/ee/components/admin/numbers/retention-table"
import { SourceValueTable } from "@/ee/components/admin/numbers/source-value-table"
import { channelLabel, FUNNEL_CHANNEL_CHIPS } from "@/ee/components/admin/journey/channels"
import type { AccountWindow, FunnelFilters as Filters, FunnelView } from "@/ee/components/admin/journey/types"
import { FunnelChart } from "./funnel-chart"
import { DROP_AFTER, DROP_TEXT, dayLabel, growthText, inputDay, rangeOfDays } from "./funnel-copy"
import { useDeploymentPayerMode } from "../users/user-admin-helpers"
import { FunnelFilters, RangeInputs, type FunnelFilterState } from "./funnel-filters"
import { AccountFunnelSection, WindowButtons } from "./account-funnel"
import { CompareControls, type EarlierCompare } from "./deltas"
import { FunnelChainSection } from "./funnel-chain"
import { useEarlierSites, useReferences } from "./references"
import { VisitorStepsSection } from "./visitor-funnel"

const DEFAULT_DAYS = 30

function initialState(now: Date): FunnelFilterState {
  const from = new Date(now.getTime() - (DEFAULT_DAYS - 1) * 86_400_000)
  return { chip: "all", fromDay: inputDay(from), toDay: inputDay(now), source: "", campaign: "", landing: "" }
}

function Card({ label, value, hint }: { readonly label: string; readonly value: string; readonly hint: string }) {
  return (
    <div className="rounded-lg border bg-card p-4 space-y-1">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      <p className="text-sm">{hint}</p>
    </div>
  )
}

function ChannelCards({ cards }: { readonly cards: FunnelView["cards"] }) {
  const { bestPaying, mostVisitors, fastestGrowing } = cards
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Card
        label="Pays the most"
        value={bestPaying ? channelLabel(bestPaying.channel) : "Not enough data"}
        hint={bestPaying ? `${bestPaying.paid.toLocaleString("en-US")} of ${bestPaying.visitors.toLocaleString("en-US")} visitors paid` : "No channel has paying visitors yet"}
      />
      <Card
        label="Brings the most people"
        value={mostVisitors ? channelLabel(mostVisitors.channel) : "Not enough data"}
        hint={mostVisitors ? `${Math.round(mostVisitors.share * 100)}% of all visitors` : "No visitors in this range"}
      />
      <Card
        label="Growing the fastest"
        value={fastestGrowing ? channelLabel(fastestGrowing.channel) : "Not enough data"}
        hint={fastestGrowing ? growthText(fastestGrowing.ratio) : "No channel grew on the period before"}
      />
    </div>
  )
}

function BiggestDrop({ view }: { readonly view: FunnelView }) {
  const drop = view.biggestDrop
  if (!drop) return null
  return (
    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 space-y-1">
      <p className="font-semibold text-destructive">The biggest drop: {DROP_AFTER[drop.from]}</p>
      <p className="text-sm">
        {DROP_TEXT[drop.to]} {drop.lost.toLocaleString("en-US")} people in this range. This is the step to fix first.
      </p>
    </div>
  )
}

/** From when visits are recorded, and for whom: an earlier range cannot show more. */
function visitsNote(visitsSince: string | null): string {
  const who = "only for visitors who said yes. A range that starts earlier shows the same numbers."
  return visitsSince ? `Visits are recorded from ${israelDay(visitsSince)} and ${who}` : `Visits are recorded ${who}`
}

/**
 * Where people stop. First every account, from sign-up to payment, from the
 * account records; then the visitors who allowed tracking: visitors → signed
 * up → free credits → first generation → checkout → paid, by channel, source,
 * campaign and landing page.
 */
export default function AdminJourneyFunnelPage() {
  const [state, setState] = useState<FunnelFilterState>(() => initialState(new Date()))
  const range = rangeOfDays(state.fromDay, state.toDay)
  const chip = FUNNEL_CHANNEL_CHIPS.find((c) => c.id === state.chip)
  const filters: Filters | null = range
    ? { ...range, channels: chip?.channels ?? [], source: state.source, campaign: state.campaign, landing: state.landing }
    : null
  const { data, isLoading, isFetching, isPlaceholderData, error } = useJourneyFunnel(filters)
  const view = data && !data.unavailable ? data : null
  const payer = useDeploymentPayerMode()
  const consentedId = useId()
  const [window, setWindow] = useState<AccountWindow>(7)
  const [compare, setCompare] = useState<EarlierCompare>("share")
  const days = range ? { fromDay: state.fromDay, toDay: state.toDay } : null
  // The same days 7, 14 and 21 days earlier, which every section sets its numbers against.
  const references = useReferences(days, range)
  const earlierSites = useEarlierSites(references)
  const endsToday = state.toDay >= inputDay(new Date())
  // The page opens on the days every section counts in full: where the visitor counter started inside the
  // default range, the range starts on its first whole day, once, unless the admin has already picked days.
  const pickedDays = useRef(false)
  const [startsAtCounter, setStartsAtCounter] = useState<string | null>(null)
  const onFirstWholeDay = useCallback((day: string) => {
    if (pickedDays.current) return
    pickedDays.current = true
    setState((s) => (day > s.fromDay && day <= s.toDay ? { ...s, fromDay: day } : s))
    setStartsAtCounter(day)
  }, [])

  return (
    <div className="p-6 space-y-6 max-w-6xl">
      <h1 className="text-xl font-bold">Where do people stop?</h1>

      <RangeInputs
        fromDay={state.fromDay}
        toDay={state.toDay}
        onChange={(days) => {
          pickedDays.current = true
          setState({ ...state, ...days })
        }}
      />
      {!range && <p className="text-sm text-destructive">The range must end on or after the day it starts.</p>}
      <p className="text-sm text-muted-foreground">
        Days are UTC days in every section.
        {startsAtCounter && state.fromDay === startsAtCounter && ` The range starts on ${dayLabel(startsAtCounter)}, the first whole day the visitor counter has; pick an earlier day to see the accounts before it.`}
      </p>

      <div className="space-y-1">
        <WindowButtons days={window} onWindow={setWindow} />
        <p className="text-xs text-muted-foreground">Every step after sign-up on this page is counted within these days of signing up.</p>
      </div>

      <p className="text-sm text-muted-foreground" data-testid="compare-note">
        Every number is set against the same days 7, 14 and 21 days before (&ldquo;7d +12%&rdquo; is 12% more than 7 days before). Comparing percentages, a step that has a rate on the step before it is compared by that rate, in a line that starts with &ldquo;rate&rdquo; (40% after 50% is −20%, even when the count doubled); a number with no rate is compared by its count. The earlier accounts are read as they stood 7, 14 and 21 days ago, so both sides have had the same time to take each step.
        {endsToday && " Today is not over yet, while the earlier days it is set against are whole days."}
      </p>
      {references.length > 0 && <CompareControls compare={compare} onChange={setCompare} />}

      <FunnelChainSection days={days} range={range} window={window} references={references} earlierSites={earlierSites} compare={compare} />

      <div className="border-t pt-6">
        <VisitorStepsSection days={days} onFirstWholeDay={onFirstWholeDay} earlier={earlierSites} compare={compare} />
      </div>

      <div className="border-t pt-6">
        <AccountFunnelSection range={range} days={window} references={references} compare={compare} />
      </div>

      <section aria-labelledby={consentedId} className="space-y-4 border-t pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id={consentedId} className="text-lg font-semibold">Visitors who allowed tracking</h2>
            <p className="text-sm text-muted-foreground">
              Everyone whose first visit in the range above matches the filters, and how many of them reached each step in it.
            </p>
            {view && <p className="text-sm text-muted-foreground">{visitsNote(view.visitsSince)}</p>}
          </div>
          {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
        </div>

        <FunnelFilters state={state} options={view?.options ?? { sources: [], campaigns: [], landings: [] }} onChange={setState} />

        {isLoading && !data ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
          </div>
        ) : error && !data ? (
          <p className="text-sm text-destructive">{error.message}</p>
        ) : data?.unavailable ? (
          <p className="text-sm text-muted-foreground">Journey tracking is not on this database yet.</p>
        ) : view ? (
          // An earlier answer shown while the new one loads is dimmed, so it is never read as the new range's.
          <div aria-busy={isPlaceholderData} className={`space-y-6 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
            <FunnelChart view={view} />
            <BiggestDrop view={view} />
            <ChannelCards cards={view.cards} />
            <p className="text-xs text-muted-foreground">
              A visitor counts under the channel of their first visit in the range. Each step is counted on its own, so a person who paid without taking the free credits still counts as paid. The cards compare every channel over the whole range, whatever the filters; growth is on the same number of days before it.
            </p>
          </div>
        ) : null}
      </section>

      {numbersOn() && payer.ready && !payer.payerMode && (
        <div className="space-y-6 border-t pt-6">
          <div className="flex justify-end">
            <LanguageToggle />
          </div>
          <SourceValueTable />
          <RetentionSection />
        </div>
      )}
    </div>
  )
}

/** In the language of the numbers, which may be another than the page's. */
function RetentionSection() {
  const { dir, lang } = useNumbersLanguage()
  return (
    <div dir={dir} lang={lang}>
      <RetentionPanel />
    </div>
  )
}
