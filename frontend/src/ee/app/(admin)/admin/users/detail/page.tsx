import { Link, useParams } from "react-router-dom"
import { ArrowLeft, Loader2 } from "lucide-react"
import { useAdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { useAuth } from "@/hooks/use-auth"
import { useDeploymentPayerMode } from "../user-admin-helpers"
import { UserDashboard } from "./dashboard"

/**
 * One user's admin dashboard (`/admin/users/:id`), opened from the Users
 * table's "Open" link. The account is read like the table's direct link reads
 * it (`useAdminUser`): under a payer, through the route.
 */
export default function AdminUserDashboardPage() {
  const { id = "" } = useParams<{ id: string }>()
  const { user: currentUser, role } = useAuth()
  const { payerMode, ready } = useDeploymentPayerMode()
  const account = useAdminUser(id, { viaRoute: payerMode, ready })

  if (!ready || account.isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    )
  }

  if (!account.data) {
    return (
      <div className="mx-auto max-w-[1280px] space-y-4 p-6">
        <Link to="/admin/users" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          All users
        </Link>
        <p className="text-sm text-muted-foreground">
          {account.error instanceof Error ? account.error.message : "No user with that id, or not one you may see."}
        </p>
      </div>
    )
  }

  return (
    <UserDashboard
      user={account.data}
      payerMode={payerMode}
      currentUserRole={role ?? "user"}
      currentUserId={currentUser?.id ?? ""}
      onChanged={() => void account.refetch()}
    />
  )
}
