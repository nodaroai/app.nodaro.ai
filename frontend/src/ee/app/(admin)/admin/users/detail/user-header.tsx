import { useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, Mail } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { DecisionChip, FlagBadge } from "@/ee/components/admin/users-linkage/linkage-marker"
import { SignalPills } from "@/ee/components/admin/users-linkage/signal-pills"
import { FreeGrantActions } from "@/ee/components/admin/user-access/free-grant-actions"
import type { ActiveTarget, LinkageCluster, LinkageUser } from "@/ee/components/admin/users-linkage/types"
import { QuietBadge, RoleControl } from "../parts/role-control"
import { TIER_COLORS } from "../parts/tier-colors"
import { consentLabel, initials, shortDate, shortDateTime } from "./format"

export interface HeaderLinkage {
  readonly mark: LinkageUser
  readonly cluster: LinkageCluster | null
}

/**
 * Free-credit states an admin is asked to decide about. Here the header offers
 * the decision itself (give, take back or restore), so it is not buried in the
 * Access tab at the bottom of the page.
 */
const GRANT_STATES_TO_DECIDE: ReadonlySet<string> = new Set(["withheld", "revoked"])

/** The page's top: who this is, their state, and the role. */
export function UserHeader({
  user,
  lastSeenAt,
  linkage,
  isBlocked,
  isQuietStopped,
  consentStatus,
  currentUserRole,
  currentUserId,
  showFreeCredits,
  onChanged,
  onOpenMessages,
}: {
  readonly user: AdminUser
  readonly lastSeenAt: string | null
  readonly linkage: HeaderLinkage | null
  readonly isBlocked: boolean
  readonly isQuietStopped: boolean
  /** The marketing-email answer; undefined while it loads. */
  readonly consentStatus: string | undefined
  readonly currentUserRole: string
  readonly currentUserId: string
  /** Free signup credits exist on this deployment (Cloud, not a single payer). */
  readonly showFreeCredits: boolean
  readonly onChanged: () => void
  readonly onOpenMessages: () => void
}) {
  const [pointer, setPointer] = useState<ActiveTarget | null>(null)
  const mark = linkage?.mark ?? null
  const clusterId = mark?.clusterId ?? null
  const decision = user.free_grant_state ?? null
  const grantToDecide = showFreeCredits && decision !== null && GRANT_STATES_TO_DECIDE.has(decision)

  return (
    <header className="space-y-4">
      <Link to="/admin/users" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        All users
      </Link>
      <div className="flex flex-wrap items-start gap-4">
        <div
          aria-hidden
          className="flex h-14 w-14 flex-none items-center justify-center rounded-full bg-primary/15 text-lg font-semibold text-primary-ink"
        >
          {initials(user.full_name, user.email)}
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold break-words">{user.full_name || user.email}</h1>
            {clusterId !== null && <FlagBadge clusterId={clusterId} tier={linkage?.cluster?.tier ?? "small"} />}
            {decision && <DecisionChip decision={decision} />}
          </div>
          <p className="text-sm text-muted-foreground break-all">{user.email}</p>
          <p className="text-sm text-muted-foreground">
            Joined {shortDate(user.created_at)} · Last seen {shortDateTime(lastSeenAt)}
          </p>
          {mark?.signals && (
            <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
              <span>Signals</span>
              <SignalPills
                userId={user.id}
                user={mark}
                users={{ [user.id]: mark }}
                active={pointer}
                onActive={setPointer}
                onPin={() => undefined}
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <StatusPill isBlocked={isBlocked} isQuietStopped={isQuietStopped} />
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${TIER_COLORS[user.subscription_tier] ?? TIER_COLORS.free}`}
            >
              {user.subscription_tier} plan
            </span>
            <button
              type="button"
              onClick={onOpenMessages}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted"
            >
              <Mail className="h-3 w-3" />
              Marketing emails: {consentStatus === undefined ? "…" : consentLabel(consentStatus)}
            </button>
          </div>
          {grantToDecide && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="text-muted-foreground">Free credits</span>
              <FreeGrantActions userId={user.id} state={decision} size="xs" onChanged={onChanged} />
              <Link to="/admin/free-grants" className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                All free grants
              </Link>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Role</span>
          <RoleControl
            user={user}
            currentUserRole={currentUserRole}
            currentUserId={currentUserId}
            onChanged={onChanged}
            triggerClassName="h-8 w-[150px] text-sm"
          />
        </div>
      </div>
    </header>
  )
}

function StatusPill({ isBlocked, isQuietStopped }: { readonly isBlocked: boolean; readonly isQuietStopped: boolean }) {
  if (isBlocked) return <Badge variant="destructive">Blocked</Badge>
  if (isQuietStopped) return <QuietBadge />
  return (
    <span className="inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/40 dark:text-green-300">
      Active
    </span>
  )
}
