import { SortHeader } from "@/components/ui/sort-header"
import type { SortDir, UserSortBy } from "@/ee/hooks/queries/use-admin-queries"

/** The columns that sort, in order; the Name column sits between the first two. */
const SORTED: ReadonlyArray<{ readonly label: string; readonly field: UserSortBy; readonly align?: "right" }> = [
  { label: "Tier", field: "tier" },
  { label: "Sub CR", field: "subscription_credits", align: "right" },
  { label: "Topup CR", field: "topup_credits", align: "right" },
  { label: "Total", field: "total_credits", align: "right" },
  { label: "Daily Spent", field: "daily_spent_credits", align: "right" },
  { label: "Signed up", field: "created_at" },
]

const LEFT = "text-left px-3 py-2 font-medium"
const RIGHT = "text-right px-3 py-2 font-medium"

export function UsersTableHead({
  payerMode,
  markedLayout,
  sortBy,
  sortDir,
  onSort,
}: {
  readonly payerMode: boolean
  /** The linked-account marks are here or on their way: the Signals column keeps its place. */
  readonly markedLayout: boolean
  readonly sortBy: UserSortBy
  readonly sortDir: SortDir
  readonly onSort: (field: UserSortBy) => void
}) {
  if (payerMode) {
    /* Under a payer the rows come from GET /v1/admin/users, which
       orders by join date and takes no sort parameter — so these are
       plain headers, not arrows that would do nothing when clicked.
       The three allowance columns replace the four credit columns. */
    return (
      <thead className="bg-muted/50">
        <tr>
          <th className="w-8 px-2 py-2" />
          <th className={LEFT}>Email</th>
          <th className={LEFT}>Name</th>
          <th className={LEFT}>Tier</th>
          <th className={RIGHT}>Granted</th>
          <th className={RIGHT}>Remaining</th>
          <th className={RIGHT}>Spent</th>
          <th className={LEFT}>Signed up</th>
        </tr>
      </thead>
    )
  }
  const sorted = (label: string, field: UserSortBy, align?: "right") => (
    <SortHeader key={field} label={label} field={field} {...(align ? { align } : {})} active={sortBy === field} dir={sortDir} onSort={onSort} />
  )
  return (
    <thead className="bg-muted/50">
      <tr>
        <th className="w-8 px-2 py-2" />
        {sorted("Email", "email")}
        <th className={LEFT}>Name</th>
        {SORTED.map((c) => sorted(c.label, c.field, c.align))}
        <th className={LEFT + " whitespace-nowrap"}>Source</th>
        <th className={LEFT + " whitespace-nowrap"}>Last visit from</th>
        {markedLayout && <th className="text-left px-2 py-2 font-medium">Signals</th>}
      </tr>
    </thead>
  )
}
