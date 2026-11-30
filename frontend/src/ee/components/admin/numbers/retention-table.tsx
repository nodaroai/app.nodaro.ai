import { useState } from "react"
import { useSourcesValue } from "./api"
import { count, monthWords, percent, sureWords, type Share } from "./format"
import { useNumbersLanguage } from "./language"
import { Choices, Loaded, Panel, Table } from "./parts"
import { sourceWords } from "./source-names"
import type { Retention, RetentionRow } from "./types"

/** How strong a cell's green is, by its share: told by the number as well, never by colour alone. */
const tint = (share: number): string => `color-mix(in srgb, #22c55e ${Math.round(8 + share * 55)}%, transparent)`

/** Whether enough of a row's people lived through a stretch to speak for it: half of them. */
const isAsked = (share: Share | undefined, people: number): boolean => share !== undefined && share.of > 0 && share.of * 2 >= people

function Cell({ share, people }: { readonly share: Share | undefined; readonly people: number }) {
  const { say } = useNumbersLanguage()
  if (!share || share.share === null || !isAsked(share, people)) return <td className="px-3 py-2" aria-label={say({ en: "Too early to say", he: "מוקדם לומר" })} />
  const sure = sureWords(share)
  return (
    <td className="px-3 py-2 text-center font-mono tabular-nums" style={{ background: tint(share.share) }} title={sure ? say(sure) : undefined}>
      {percent(share.share)}
      {/* What is under the pointer is out of a screen reader's reach. */}
      {sure && <span className="sr-only">{say(sure)}</span>}
    </td>
  )
}

/** More channels than this are a list to choose from, not buttons. */
const MOST_BUTTONS = 6

function Channels({ channels, value, onChange }: { readonly channels: readonly string[]; readonly value: string; readonly onChange: (source: string) => void }) {
  const { say } = useNumbersLanguage()
  const label = say({ en: "Channel", he: "ערוץ" })
  const options = [{ value: "all", label: say({ en: "All channels", he: "כל הערוצים" }) }, ...channels.map((c) => ({ value: c, label: say(sourceWords(c)) }))]
  if (channels.length <= MOST_BUTTONS) return <Choices label={label} value={value} onChange={onChange} options={options} />
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

function rowsOf(retention: Retention | null, source: string): readonly RetentionRow[] {
  if (!retention) return []
  return source === "all" ? retention.byMonth : (retention.monthsOfSource[source] ?? [])
}

/** The months a row can have: as many as any row was asked about. */
const columnsOf = (rows: readonly RetentionRow[]): number => Math.max(1, ...rows.map((r) => r.stretches.filter((s) => isAsked(s, r.people)).length))

/**
 * "Still active, by signup month": of the people who signed up in each month,
 * the share who ran something in each 30 days after. Asked of those who lived
 * through all of it, so a month that just began never looks worse than it is,
 * and shown once half of them did.
 */
export function RetentionPanel() {
  const { say, lang } = useNumbersLanguage()
  const { data, isLoading, error } = useSourcesValue()
  const [source, setSource] = useState("all")
  const retention = data?.retention ?? null
  const channels = (retention?.bySource ?? []).filter((r) => retention?.monthsOfSource[r.key]).map((r) => r.key)
  const rows = rowsOf(retention, source)
  const columns = columnsOf(rows)
  return (
    <Panel
      title={say({ en: "Still active, by signup month", he: "עדיין פעילים, לפי חודש ההרשמה" })}
      hint={say({
        en: "Of the people who signed up in each month, the share who ran something in each 30 days after.",
        he: "מתוך מי שנרשמו בכל חודש, כמה הריצו משהו בכל 30 יום אחרי ההרשמה.",
      })}
      aside={<Channels channels={channels} value={source} onChange={setSource} />}
    >
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{say({ en: "The numbers have not been counted yet: they are counted every night.", he: "המספרים עוד לא חושבו. הם מחושבים כל לילה." })}</p>
        ) : (
          <Table
            label={say({ en: "Still active, by signup month", he: "עדיין פעילים, לפי חודש ההרשמה" })}
            head={[
              { key: "month", label: say({ en: "Signed up", he: "חודש ההרשמה" }) },
              { key: "people", label: say({ en: "People", he: "אנשים" }), end: true },
              ...Array.from({ length: columns }, (_, i) => ({ key: `m${i}`, label: say({ en: `Month ${i + 1}`, he: `חודש ${i + 1}` }) })),
            ]}
          >
            {rows.map((row) => (
              <tr key={row.key} className="border-t">
                <th scope="row" className="whitespace-nowrap px-3 py-2 text-start font-medium">
                  {monthWords(row.key, lang)}
                </th>
                <td className="px-3 py-2 text-end font-mono tabular-nums">{count(row.people)}</td>
                {Array.from({ length: columns }, (_, i) => (
                  <Cell key={i} share={row.stretches[i]} people={row.people} />
                ))}
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
    </Panel>
  )
}
