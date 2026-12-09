/**
 * Admin → Content Check: the accounts with the most flagged checks in the
 * range (would block, would rewrite, rewritten, blocked), with their runs
 * checked in all, the share of those runs with a flagged check (a run checked
 * at both hooks counts once, so it never passes 100%), and the last flagged
 * one. Each links to the account's admin
 * page and to Admin → Blocks, where blocking an account stays a manual act,
 * and can keep the Checks card to that account.
 */
import { Link } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { useContentCheckAccounts } from "@/ee/hooks/queries/use-content-check"
import type { ContentCheckAccount, ContentCheckRange } from "@/ee/lib/content-check-api"
import { formatCount, formatShare, formatWhen } from "./format"

const CELL = "whitespace-nowrap p-2 align-top"

const labelOf = (a: ContentCheckAccount): string => a.email ?? `${a.userId.slice(0, 8)}…`
/** Flagged runs over runs checked, at most 1; null with no runs. */
export const flaggedShareOf = (a: ContentCheckAccount): number | null => (a.runs > 0 ? Math.min(1, a.flaggedRuns / a.runs) : null)
const messageOf = (error: unknown): string => (error instanceof Error && error.message !== "" ? error.message : "Something went wrong.")

export function AccountsCard({ range, onShowChecks }: { range: ContentCheckRange | null; onShowChecks(user: { id: string; label: string }): void }) {
  const accounts = useContentCheckAccounts(range)
  return (
    <section aria-labelledby="content-check-accounts" className="space-y-4 rounded-lg border p-4">
      <header className="space-y-1">
        <h2 id="content-check-accounts" className="text-lg font-semibold">Accounts</h2>
        <p className="text-sm text-muted-foreground">
          The accounts with the most flagged checks in the range. Blocking an account is done in{" "}
          <Link to="/admin/blocks" className="underline underline-offset-4">Blocks</Link>.
        </p>
      </header>
      {range === null ? null : accounts.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">{messageOf(accounts.error)}</p>
      ) : accounts.data === undefined ? (
        <p className="text-sm text-muted-foreground">Loading the accounts…</p>
      ) : accounts.data.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">No account has a flagged check in this range.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table aria-label="Accounts with flagged checks" className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/30">
                {["Account", "Flagged checks", "Runs checked", "Share", "Last flagged", ""].map((c, i) => (
                  <th key={c || i} scope="col" className="whitespace-nowrap p-2 text-start font-medium text-muted-foreground">
                    {c || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.data.map((a) => (
                <tr key={a.userId} className="border-b border-border/50 last:border-0">
                  <td className={CELL}>
                    <Link to={`/admin/users/${a.userId}`} className="inline-block max-w-64 truncate align-bottom underline-offset-4 hover:underline" title={a.email ?? a.userId}>
                      {labelOf(a)}
                    </Link>
                  </td>
                  <td className={`${CELL} tabular-nums`}>{formatCount(a.flagged)}</td>
                  <td className={`${CELL} tabular-nums`}>{formatCount(a.runs)}</td>
                  <td className={`${CELL} tabular-nums`}>{formatShare(flaggedShareOf(a))}</td>
                  <td className={`${CELL} tabular-nums`}>{formatWhen(a.lastAt)}</td>
                  <td className={CELL}>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => onShowChecks({ id: a.userId, label: labelOf(a) })}>
                        Show checks
                      </Button>
                      <Button asChild variant="ghost" size="sm" className="min-h-11">
                        <Link to="/admin/blocks">Blocks</Link>
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
