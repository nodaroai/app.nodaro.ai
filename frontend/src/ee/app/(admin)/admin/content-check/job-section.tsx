/**
 * The admin job page's "Content check" section: the job's checks, oldest
 * first (hook, decision, level, the checker's verdict, why a check could not
 * answer, the checker's signals as small "key: value" chips, how many items
 * it read, which item decided it (deciding-item.tsx), when, and how long it
 * took). Nothing while they load, when the
 * read fails, or when the job has none: most jobs were never checked.
 *
 * Under them, "Text prepared to send": the texts a request was prepared with
 * after the check adjusted its text (`enforce`, decision Rewritten), each with
 * the request field it goes in and whether the check changed it. Every send of
 * that request carries them, a fallback to another provider included; a send
 * that never happened (the job failed first) leaves them as they were
 * prepared. Admins only; the job keeps the text its owner wrote (the page's
 * Input).
 *
 * Where the deployment hides its provider details, no check names its
 * supplier and the note says nothing of another provider.
 */
import { HeldFilesButton } from "./held-files-dialog"
import { useJobContentChecks } from "@/ee/hooks/queries/use-content-check"
import type { ContentCheckJobRow, ContentCheckSentTexts } from "@/ee/lib/content-check-api"
import { DECIDING_ITEM_NOTE, DECISION_LABELS, HOOK_LABELS, checkErrorNote, decisionTone, formatCount, formatMs, formatWhen } from "./format"
import { DecidingItem } from "./deciding-item"
import { useSupplierLabel, useSuppliersNamed } from "./supplier-labels"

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

/** The texts each rewritten request was prepared with; a note where a rewritten request's texts were not kept or could not be read. */
function SentTexts({ rows, sentTexts, providersNamed }: { rows: readonly ContentCheckJobRow[]; sentTexts: readonly ContentCheckSentTexts[] | null; providersNamed: boolean }) {
  const rewritten = rows.filter((row) => row.hook === "request" && row.decision === "rewritten")
  const kept = sentTexts ?? []
  if (rewritten.length === 0 && kept.length === 0) return null
  const notKept = sentTexts === null ? 0 : rewritten.filter((row) => !kept.some((s) => s.checkId === row.id)).length
  return (
    <section aria-label="Text prepared to send" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Text prepared to send</h3>
      <p className="text-xs text-muted-foreground">
        {providersNamed
          ? "Admins only. The request was prepared with these texts, and any send of it carries them, a fallback to another provider included. The job keeps the text its owner wrote (Input)."
          : "Admins only. The request was prepared with these texts, and any send of it carries them. The job keeps the text its owner wrote (Input)."}
      </p>
      {sentTexts === null && <p role="status" className="text-sm text-muted-foreground">The text prepared to send could not be read.</p>}
      {kept.map((entry) => (
        <div key={entry.checkId} className="flex flex-col gap-2 rounded-lg border p-3">
          <p className="text-xs tabular-nums text-muted-foreground">{formatWhen(entry.createdAt)}</p>
          {entry.texts.map((t, i) => (
            <figure key={`${entry.checkId}-${i}`} className="flex flex-col gap-1">
              <figcaption className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono">{t.role === "" ? NONE : t.role}</span>
                {t.replaced ? (
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 font-medium ${decisionTone("rewritten")}`}>Adjusted by the check</span>
                ) : (
                  <span className="text-muted-foreground">Unchanged</span>
                )}
                {t.cut && <span className="text-muted-foreground">Cut to fit before it was kept</span>}
              </figcaption>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-xs">{t.text}</pre>
            </figure>
          ))}
        </div>
      ))}
      {notKept > 0 && (
        <p className="text-sm text-muted-foreground">
          {notKept === 1 ? "A request was prepared with its text adjusted, and its text was not kept." : `${formatCount(notKept)} requests were prepared with their text adjusted, and their texts were not kept.`}
        </p>
      )}
    </section>
  )
}

export function ContentCheckJobSection({ jobId }: { jobId: string }) {
  const checks = useJobContentChecks(jobId)
  const supplierLabel = useSupplierLabel()
  const suppliersNamed = useSuppliersNamed()
  const rows = checks.data?.rows ?? []
  if (rows.length === 0) return null
  const columns = ["Time", "Hook", ...(suppliersNamed ? ["Supplier"] : []), "Decision", "Level", "Checker verdict", "Signals", "Items checked", "Deciding item", "Took"]
  return (
    <section className="flex flex-col gap-2" aria-label="Content check">
      <h2 className="text-sm font-semibold">Content check</h2>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label="This job's content checks" className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/30">
              {columns.map((c) => (
                <th key={c} scope="col" className="whitespace-nowrap p-2 text-start font-medium text-muted-foreground">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border/50 last:border-0">
                <td className={`${CELL} tabular-nums`}>{formatWhen(row.createdAt)}</td>
                <td className={CELL}>{HOOK_LABELS[row.hook]}</td>
                {suppliersNamed && <td className={CELL}>{supplierLabel(row.supplier)}</td>}
                <td className={CELL}>
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${decisionTone(row.decision)}`}>
                    {DECISION_LABELS[row.decision]}
                  </span>
                  {row.hook === "result" && row.decision === "blocked" && row.heldState === "held" && (row.heldCount ?? 0) > 0 && (
                    <HeldFilesButton checkId={row.id} flaggedAtSec={row.flaggedAtSec} />
                  )}
                  {row.severe && <span className="ms-1 text-xs font-semibold text-red-700 dark:text-red-400">Severe</span>}
                  {row.checkError && <div className="text-xs text-muted-foreground">{checkErrorNote(row.checkError)}</div>}
                </td>
                <td className={CELL}>{row.level ?? NONE}</td>
                <td className={CELL}>{row.checkerVerdict ?? NONE}</td>
                <td className={CELL}><Signals signals={row.signals} /></td>
                <td className={`${CELL} tabular-nums`}>{row.itemsChecked === null ? NONE : formatCount(row.itemsChecked)}</td>
                <td className={CELL}><DecidingItem item={row.decidingItem} /></td>
                <td className={`${CELL} tabular-nums`}>{formatMs(row.latencyMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.some((row) => row.decidingItem) && <p className="text-xs text-muted-foreground">{DECIDING_ITEM_NOTE}</p>}
      <SentTexts rows={rows} sentTexts={checks.data ? checks.data.sentTexts : []} providersNamed={suppliersNamed} />
    </section>
  )
}
