import { useState } from "react"
import { EyeOff, Shield } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAdminChangeRoleMutation, type AdminUser } from "@/ee/hooks/queries/use-admin-queries"

// Platform owner whose super_admin row is protected in the UI. Configured via
// VITE_PLATFORM_OWNER_EMAIL; empty (self-host default) means no protected owner.
const OWNER_EMAIL = (import.meta.env.VITE_PLATFORM_OWNER_EMAIL as string) || ""

const ROLE_COLORS: Record<string, string> = {
  user: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
  admin: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  super_admin: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
}

/**
 * The account's role: the protected owner's badge, the role select for a super
 * admin (never on their own account), or the role as a pill. Shared by the
 * Users table row and the per-user dashboard, with the same mutation.
 */
export function RoleControl({
  user,
  currentUserRole,
  currentUserId,
  onChanged,
  triggerClassName = "h-7 w-[130px] text-xs",
}: {
  readonly user: Pick<AdminUser, "id" | "email" | "role">
  readonly currentUserRole: string
  readonly currentUserId: string
  readonly onChanged: () => void
  readonly triggerClassName?: string
}) {
  const [changingRole, setChangingRole] = useState(false)
  const changeRoleMut = useAdminChangeRoleMutation()
  const isOwner = OWNER_EMAIL !== "" && user.email === OWNER_EMAIL
  const canChangeRole = currentUserRole === "super_admin" && !isOwner && currentUserId !== user.id

  const handleRoleChange = async (newRole: string) => {
    setChangingRole(true)
    try {
      await changeRoleMut.mutateAsync({ userId: user.id, role: newRole })
      toast.success(`Role changed to ${newRole}`)
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change role")
    } finally {
      setChangingRole(false)
    }
  }

  if (isOwner) {
    return (
      <Badge className="bg-red-600 text-white hover:bg-red-600">
        <Shield className="h-3 w-3 mr-1" />
        Owner
      </Badge>
    )
  }
  if (canChangeRole) {
    return (
      <Select value={user.role} onValueChange={handleRoleChange} disabled={changingRole}>
        <SelectTrigger className={triggerClassName} aria-label="Change role">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="z-[9999]">
          <SelectItem value="user">user</SelectItem>
          <SelectItem value="admin">admin</SelectItem>
          <SelectItem value="super_admin">super_admin</SelectItem>
        </SelectContent>
      </Select>
    )
  }
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${ROLE_COLORS[user.role] ?? ROLE_COLORS.user}`}>
      {user.role}
    </span>
  )
}

/** The mark for a quietly stopped account — the same words the Access panel uses. */
export function QuietBadge({ className = "" }: { readonly className?: string }) {
  return (
    <Badge
      variant="outline"
      className={`gap-1 border-purple-400/60 text-purple-700 dark:text-purple-300 ${className}`}
      title="Runs are accepted and charged and never start; the person is not told."
    >
      <EyeOff className="h-3 w-3" />
      Quietly stopped
    </Badge>
  )
}
