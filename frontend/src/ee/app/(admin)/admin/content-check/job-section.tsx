/**
 * The admin job page's "Content check" section: the job's checks, oldest
 * first (hook, decision, level, the checker's verdict, why a check could not
 * answer, the checker's signals as small "key: value" chips, how many items
 * it read, when, and how long it took). Nothing while they load, when the
 * read fails, or when the job has none: most jobs were never checked.
 */
import { useJobContentChecks } from "@/ee/hooks/queries/use-content-check"
import type { ContentCheckJobRow } from "@/ee/lib/content-check-api"
import { DECISION_LABELS, HOOK_LABELS, SUPPLIER_LABELS, checkErrorNote, decisionTone, formatCount, formatMs, formatWhen } from "./format"

const CELL = "whitespace-nowrap p-2 align-top"
const NONE = "—"

function Signals({ signals }: { signals: ContentCheckJobRow["signals"] }) {
  const entries = signals ? Object.entries(signals) : []
  if (entries.length === 0) return <>{NONE}</>
  return (
    <ul aria-label="Signals" className="flex max-w-80 flex-wrap gap-1 whitespace-normal">
      {entries.map(([key, value]) => (
        <li key={key} className="rounded border border-border bg-muted/30 px-1.5 py-0.5 font-mono text-xs">{`${key}: ${value}`}</li>
      ))}
    </ul>
  )
}

export function ContentCheckJobSection({ jobId }: { jobId: string }) {
  const checks = useJobContentChecks(jobId)
  const rows = checks.data ?? []
  if (rows.length === 0) return null
  return (
    <section className="flex flex-col gap-2" aria-label="Content check">
      <h2 className="text-sm font-semibold">Content check</h2>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label="This job's content checks" className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/30">
              {["Time", "Hook", "Supplier", "Decision", "Level", "Checker verdict", "Signals", "Items checked", "Took"].map((c) => (
                <th key={c} scope="col" className="whitespace-nowrap p-2 text-start font-medium text-muted-foreground">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border/50 last:border-0">
                <td className={`${CELL} tabular-nums`}>{formatWhen(row.createdAt)}</td>
                <td className={CELL}>{HOOK_LABELS[row.hook]}</td>
                <td className={CELL}>{SUPPLIER_LABELS[row.supplier]}</td>
                <td className={CELL}>
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${decisionTone(row.decision)}`}>
                    {DECISION_LABELS[row.decision]}
                  </span>
                  {row.severe && <span className="ms-1 text-xs font-semibold text-red-700 dark:text-red-400">Severe</span>}
                  {row.checkError && <div className="text-xs text-muted-foreground">{checkErrorNote(row.checkError)}</div>}
                </td>
                <td className={CELL}>{row.level ?? NONE}</td>
                <td className={CELL}>{row.checkerVerdict ?? NONE}</td>
                <td className={CELL}><Signals signals={row.signals} /></td>
                <td className={`${CELL} tabular-nums`}>{row.itemsChecked === null ? NONE : formatCount(row.itemsChecked)}</td>
                <td className={`${CELL} tabular-nums`}>{formatMs(row.latencyMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
