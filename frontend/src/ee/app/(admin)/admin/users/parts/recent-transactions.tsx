import { Link } from "react-router-dom"
import { History, Loader2 } from "lucide-react"
import { useAdminUserTransactions } from "@/ee/hooks/queries/use-admin-queries"

export interface CreditTransaction {
  readonly id: string
  readonly amount: number
  readonly credit_type: "subscription" | "topup"
  readonly source: string
  readonly description: string | null
  /** The job the line was charged for (usage, refunds); null for a grant or a purchase. */
  readonly job_id?: string | null
  readonly balance_after: number
  readonly created_at: string
}

/**
 * A ledger line's description. A line charged for a job links to that job's
 * own page (its id is in the text, which the narrow column cuts); the whole
 * text shows on hover either way. (The address is `adminJobPath`'s, written
 * here so the Users page does not load the Jobs page's detail view.)
 */
export function TransactionDescription({ tx }: { tx: Pick<CreditTransaction, "description" | "job_id"> }) {
  const text = tx.description ?? "-"
  if (!tx.job_id) return <span title={tx.description ?? undefined}>{text}</span>
  return (
    <Link
      to={`/admin/job/${encodeURIComponent(tx.job_id)}`}
      title={tx.description ?? undefined}
      className="text-foreground underline-offset-2 hover:underline"
    >
      {text}
    </Link>
  )
}

const SOURCE_COLORS: Record<string, string> = {
  usage: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
  refund: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  admin_adjustment: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  subscription_renewal: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  one_time_purchase: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  expiry: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
}

/** The user's newest ledger lines (Recent Transactions). Shared by the opened row and the dashboard. */
export function RecentTransactions({ userId }: { readonly userId: string }) {
  const { data: txResult, isLoading: txLoading } = useAdminUserTransactions(userId)
  const transactions = (Array.isArray(txResult) ? txResult : (txResult?.data ?? [])) as ReadonlyArray<CreditTransaction>

  return (
    <>
      <div className="flex items-center gap-2 text-xs font-medium">
        <History className="h-4 w-4" />
        Recent Transactions
      </div>

      <div className="border rounded-lg overflow-hidden bg-card">
        {txLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : transactions.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">No transactions yet.</div>
        ) : (
          <div className="max-h-[300px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-1.5 font-medium">Date</th>
                  <th className="text-right px-3 py-1.5 font-medium">Amount</th>
                  <th className="text-left px-3 py-1.5 font-medium">Type</th>
                  <th className="text-left px-3 py-1.5 font-medium">Source</th>
                  <th className="text-left px-3 py-1.5 font-medium">Description</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id} className="border-t">
                    <td className="px-3 py-1.5 text-muted-foreground whitespace-nowrap">
                      {new Date(tx.created_at).toLocaleDateString()}{" "}
                      {new Date(tx.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </td>
                    <td
                      className={`px-3 py-1.5 text-right font-mono font-medium ${tx.amount > 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}
                    >
                      {tx.amount > 0 ? "+" : ""}
                      {tx.amount}
                    </td>
                    <td className="px-3 py-1.5">
                      <span className="capitalize">{tx.credit_type}</span>
                    </td>
                    <td className="px-3 py-1.5">
                      <span
                        className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-medium ${SOURCE_COLORS[tx.source] ?? "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"}`}
                      >
                        {tx.source.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-muted-foreground max-w-[200px] truncate">
                      <TransactionDescription tx={tx} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
