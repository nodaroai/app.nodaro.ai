/**
 * Admin → Content Check: one page of the range's checks, newest first (the
 * server's order), and the pager. No text and no media anywhere: the job's
 * own page (a new tab, `JobPageLink`) is where an admin sees what was run.
 *
 * - A check that could not answer says why under its decision ("No answer:
 *   timed out").
 * - Review: "Correct" and "Wrong" per row (on every decision: was the
 *   decision right?), each a toggle (pressing the pressed one clears the
 *   call). The page shows the call at once.
 * - Account: its address (else the start of its id), linked to its admin
 *   page, with a button that keeps the list to it.
 * - Charge kept: shown only where credits exist.
 * - Held files: on a blocked result with at least one file held for review
 *   (its hold's state and held count, read by the server with the page),
 *   opened in a dialog (held-files-dialog.tsx).
 * - Deciding item: what the item the check's record points at was, and its
 *   place among the items the check read (deciding-item.tsx), with a note
 *   under the table on how items are counted.
 * - Supplier: shown only where the page names suppliers (never where the
 *   deployment hides its provider details).
 * - In its own scroll box, so a phone scrolls the table and never the page.
 */
import { Link } from "react-router-dom"
import { Filter } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ContentCheckListRow, ContentCheckReviewValue } from "@/ee/lib/content-check-api"
import { JobPageLink } from "../jobs/job-detail-view"
import { DECIDING_ITEM_NOTE, DECISION_LABELS, HOOK_LABELS, checkErrorNote, decisionTone, formatCount, formatWhen } from "./format"
import { DecidingItem } from "./deciding-item"
import { useSupplierLabel } from "./supplier-labels"
import { HeldFilesButton } from "./held-files-dialog"

const CELL = "whitespace-nowrap p-2 align-top"
const NONE = "—"

const REVIEWS: ReadonlyArray<{ value: ContentCheckReviewValue; label: string }> = [
  { value: "correct", label: "Correct" },
  { value: "wrong", label: "Wrong" },
]

function chargeText(kept: boolean | null): string {
  if (kept === true) return "Kept"
  if (kept === false) return "Refunded"
  return NONE
}

function accountLabel(row: ContentCheckListRow): string {
  if (row.email) return row.email
  return row.userId ? `${row.userId.slice(0, 8)}…` : NONE
}

function CheckRow({
  row,
  showCharge,
  showSupplier,
  reviewing,
  onReview,
  onOnlyAccount,
}: {
  row: ContentCheckListRow
  showCharge: boolean
  showSupplier: boolean
  reviewing: boolean
  onReview(review: ContentCheckReviewValue | null): void
  onOnlyAccount(user: { id: string; label: string }): void
}) {
  const supplierLabel = useSupplierLabel()
  return (
    <tr className="border-b border-border/50 last:border-0 hover:bg-muted/20" data-check-id={row.id}>
      <td className={`${CELL} tabular-nums`}>{formatWhen(row.createdAt)}</td>
      <td className={CELL}>{HOOK_LABELS[row.hook]}</td>
      <td className={CELL}>
        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${decisionTone(row.decision)}`}>
          {DECISION_LABELS[row.decision]}
        </span>
        {row.severe && <span className="ms-1 text-xs font-semibold text-red-700 dark:text-red-400">Severe</span>}
        {row.checkError && <div className="text-xs text-muted-foreground">{checkErrorNote(row.checkError)}</div>}
        {row.skipReason && <div className="max-w-48 truncate text-xs text-muted-foreground" title={row.skipReason}>{row.skipReason}</div>}
      </td>
      <td className={CELL}>{row.level ?? NONE}</td>
      <td className={CELL}>{row.checkerVerdict ?? NONE}</td>
      <td className={CELL}><DecidingItem item={row.decidingItem} /></td>
      {showSupplier && <td className={CELL}>{supplierLabel(row.supplier)}</td>}
      <td className={CELL}>
        <span className="inline-block max-w-40 truncate align-bottom" title={row.model ?? undefined}>{row.model ?? NONE}</span>
      </td>
      <td className={CELL}>
        {row.userId ? (
          <span className="inline-flex items-center gap-1">
            <Link to={`/admin/users/${row.userId}`} className="inline-block max-w-48 truncate align-bottom underline-offset-4 hover:underline" title={row.email ?? row.userId}>
              {accountLabel(row)}
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 min-w-11"
              aria-label={`Only checks of ${accountLabel(row)}`}
              title="Only this account's checks"
              onClick={() => onOnlyAccount({ id: row.userId!, label: accountLabel(row) })}
            >
              <Filter className="size-4" aria-hidden="true" />
            </Button>
          </span>
        ) : NONE}
      </td>
      <td className={CELL}>
        <span className="inline-flex items-center gap-2">
          {row.jobId ? (
            <JobPageLink jobId={row.jobId} className="inline-flex min-h-11 min-w-11 items-center gap-1 text-sm underline-offset-4 hover:underline">
              Open
            </JobPageLink>
          ) : NONE}
          {row.hook === "result" && row.decision === "blocked" && row.heldState === "held" && (row.heldCount ?? 0) > 0 && <HeldFilesButton checkId={row.id} flaggedAtSec={row.flaggedAtSec} />}
        </span>
      </td>
      {showCharge && <td className={CELL}>{chargeText(row.chargeKept)}</td>}
      <td className={CELL}>
        <div role="group" aria-label="Review" className="flex gap-1">
          {REVIEWS.map(({ value, label }) => {
            const pressed = row.review === value
            return (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={pressed ? "default" : "outline"}
                className="min-h-11"
                aria-pressed={pressed}
                disabled={reviewing}
                onClick={() => onReview(pressed ? null : value)}
              >
                {label}
              </Button>
            )
          })}
        </div>
      </td>
    </tr>
  )
}

export function ChecksTable({
  rows,
  total,
  offset,
  limit,
  showCharge,
  showSupplier,
  reviewingId,
  onPage,
  onReview,
  onOnlyAccount,
}: {
  rows: readonly ContentCheckListRow[]
  total: number
  offset: number
  limit: number
  showCharge: boolean
  /** Whether to show each check's supplier: never where the deployment hides its provider details. */
  showSupplier: boolean
  /** The check whose review is being saved, if any. */
  reviewingId: string | null
  onPage(offset: number): void
  onReview(id: string, review: ContentCheckReviewValue | null): void
  onOnlyAccount(user: { id: string; label: string }): void
}) {
  const columns = ["Time", "Hook", "Decision", "Level", "Checker verdict", "Deciding item", ...(showSupplier ? ["Supplier"] : []), "Model", "User", "Job", ...(showCharge ? ["Charge kept"] : []), "Review"]
  const last = Math.min(offset + limit, total)
  return (
    <div className="space-y-2">
      {rows.length === 0 ? (
        <p className="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">No check matches these filters.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table aria-label="Checks" className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                {columns.map((c) => (
                  <th key={c} scope="col" className="whitespace-nowrap p-2 text-start font-medium text-muted-foreground">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <CheckRow
                  key={row.id}
                  row={row}
                  showCharge={showCharge}
                  showSupplier={showSupplier}
                  reviewing={reviewingId === row.id}
                  onReview={(review) => onReview(row.id, review)}
                  onOnlyAccount={onOnlyAccount}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.some((row) => row.decidingItem) && <p className="text-xs text-muted-foreground">{DECIDING_ITEM_NOTE}</p>}
      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm tabular-nums text-muted-foreground">{`${formatCount(Math.min(offset + 1, last))}–${formatCount(last)} of ${formatCount(total)}`}</p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-11 min-w-11" disabled={offset === 0} onClick={() => onPage(Math.max(0, offset - limit))}>
              Prev
            </Button>
            <Button type="button" variant="outline" size="sm" className="min-h-11 min-w-11" disabled={offset + limit >= total} onClick={() => onPage(offset + limit)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
