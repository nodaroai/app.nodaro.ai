import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import { isRunning, numbersKeys, useNumbers } from "@/ee/components/admin/numbers/api"
import { momentWords, monthWords } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { Choices, Loaded, NumbersPage } from "@/ee/components/admin/numbers/parts"
import { RetentionPanel } from "@/ee/components/admin/numbers/retention-table"
import { SourceValueTable } from "@/ee/components/admin/numbers/source-value-table"
import type { NumbersResponse } from "@/ee/components/admin/numbers/types"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { countedAt, type Period } from "./derive"
import { AssistantPanel } from "./assistant-panel"
import { MoneyFromBefore, MoneyTiles, NetByMonth, RevenueKept } from "./money-panels"
import { ChecksPanel, ExperimentPanel, RunsPanel } from "./operations-panels"
import { PeoplePanels, PeopleTiles } from "./people-panels"
import { WhereOffered } from "./where-offered"

/**
 * The company's numbers as of the last night: what they were checked against,
 * the money, the people, what each channel is worth, who is still here, the
 * experiment, and how the nightly runs went. Counts and sums; nobody is named.
 */

const TITLE: Words = { en: "Numbers", he: "מספרים" }

function Body({ data, period }: { readonly data: NumbersResponse; readonly period: Period }) {
  const { say } = useNumbersLanguage()
  const { numbers } = data
  // What runs cost is told nowhere where the deployment hides its provider
  // details. The server then sends no cost at all, so an answer without it is
  // read the same way, should the deployment's own answer not have come.
  const withCost = !useProviderDetailsHidden() && numbers.costs !== undefined
  if (numbers.asOf === null) {
    return (
      <>
        <p className="text-sm">
          {say(
            data.setup.runsHere
              ? { en: "The numbers have not been counted yet. They are counted every night; the first run can be started here.", he: "המספרים עוד לא חושבו. הם מחושבים כל לילה; את ההרצה הראשונה אפשר להפעיל כאן." }
              : { en: "The numbers have not been counted yet. They are counted every night, in production.", he: "המספרים עוד לא חושבו. הם מחושבים כל לילה, בסביבה האמיתית." },
          )}
        </p>
        <RunsPanel runs={data.runs} setup={data.setup} />
      </>
    )
  }
  return (
    <>
      <ChecksPanel checks={data.checks} asOf={numbers.asOf} withCost={withCost} />
      <MoneyFromBefore numbers={numbers} />
      <MoneyTiles numbers={numbers} period={period} withCost={withCost} />
      {numbers.overview && <PeopleTiles overview={numbers.overview} />}
      <NetByMonth numbers={numbers} />
      <RevenueKept numbers={numbers} />
      <SourceValueTable />
      <RetentionPanel />
      <PeoplePanels numbers={numbers} />
      <ExperimentPanel settings={data.experiment} numbers={numbers} />
      <RunsPanel runs={data.runs} setup={data.setup} />
      <AssistantPanel />
    </>
  )
}

/** The periods to choose from. "This month" is the month the numbers were counted in: named, once that is not the one that runs. */
function periodWords(asOf: string | null, now: Date): Readonly<Record<Period, Words>> {
  const counted = countedAt(asOf).toISOString().slice(0, 7)
  if (counted === now.toISOString().slice(0, 7)) {
    return { "1": { en: "This month", he: "החודש" }, "3": { en: "Last 3 months", he: "3 חודשים" }, "12": { en: "Last 12 months", he: "12 חודשים" } }
  }
  const en = monthWords(counted, "en")
  const he = monthWords(counted, "he")
  return { "1": { en, he }, "3": { en: `3 months to ${en}`, he: `3 חודשים עד ${he}` }, "12": { en: `12 months to ${en}`, he: `12 חודשים עד ${he}` } }
}

const PERIODS: readonly Period[] = ["1", "3", "12"]

function NumbersOfCompany() {
  const { say, lang } = useNumbersLanguage()
  const [period, setPeriod] = useState<Period>("1")
  const { data, isLoading, error } = useNumbers()
  // When a run ends, what it counted is read again everywhere.
  const client = useQueryClient()
  const running = isRunning(data?.runs)
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) void client.invalidateQueries({ queryKey: numbersKeys.all })
    wasRunning.current = running
  }, [running, client])
  const periods = periodWords(data?.numbers.asOf ?? null, new Date())
  return (
    <NumbersPage
      title={say(TITLE)}
      subtitle={data?.numbers.computedAt ? say({ en: `Counted ${momentWords(data.numbers.computedAt, "en")}, Israel time`, he: `חושבו ב־${momentWords(data.numbers.computedAt, lang)}, שעון ישראל` }) : undefined}
      actions={
        <>
          <Link to="/admin/weekly" className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
            {say({ en: "Weekly summary", he: "סיכום שבועי" })}
          </Link>
          <Choices
            label={say({ en: "Period", he: "תקופה" })}
            value={period}
            onChange={setPeriod}
            options={PERIODS.map((p) => ({ value: p, label: say(periods[p]) }))}
          />
        </>
      }
    >
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        {data && <Body data={data} period={period} />}
      </Loaded>
    </NumbersPage>
  )
}

export default function AdminNumbersPage() {
  const { say } = useNumbersLanguage()
  return (
    <WhereOffered title={say(TITLE)}>
      <NumbersOfCompany />
    </WhereOffered>
  )
}
