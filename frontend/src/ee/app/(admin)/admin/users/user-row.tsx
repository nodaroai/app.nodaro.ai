import { ChevronRight } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { DecisionChip, FlagBadge, SharedChip } from "@/ee/components/admin/users-linkage/linkage-marker"
import { SignalPills } from "@/ee/components/admin/users-linkage/signal-pills"
import {
  isActiveAccount,
  isFlagged,
  isLinked,
  rowTone,
  sharedAxes,
  sharedLabel,
  shouldDim,
} from "@/ee/components/admin/users-linkage/linkage-model"
import { tierVar } from "@/ee/components/admin/users-linkage/linkage-styles"
import type {
  ActiveTarget,
  LinkageCluster,
  LinkageUser,
  UsersById,
} from "@/ee/components/admin/users-linkage/types"
import { SourceBadge } from "@/ee/components/admin/journey/source-badge"
import { UNKNOWN_SOURCE_KEY } from "@/ee/components/admin/journey/sources"
import type { FirstTouch } from "@/ee/components/admin/journey/source-api"
import { unitsOrDash, useDeploymentPayerMode } from "./user-admin-helpers"
import { QuietBadge } from "./parts/role-control"
import { TIER_COLORS } from "./parts/tier-colors"

/** Rows that are not part of what the admin points at step back this far — legible, not gone. */
const DIMMED_OPACITY = 0.75

/** What the page knows about this row's place among the linked-account clusters. */
export interface RowLinkage {
  readonly users: UsersById
  readonly mark: LinkageUser | undefined
  readonly cluster: LinkageCluster | null
  /** The walk was cut short: a lone key is "not checked", not "unique". */
  readonly partial: boolean
  readonly pointer: ActiveTarget | null
  readonly onPoint: (target: ActiveTarget | null) => void
  readonly onPin: (target: ActiveTarget) => void
}

// ---------------------------------------------------------------------------
// User Row Component
// ---------------------------------------------------------------------------

export function UserRow({
  user,
  onOpen,
  onCreditsAdjusted,
  currentUserRole,
  currentUserId,
  isBlocked,
  isQuietStopped = false,
  columnCount,
  linkage,
  signalsPending = false,
  onShowOnMap,
  touch,
}: {
  readonly user: AdminUser
  /** Opens the account's dashboard page. */
  readonly onOpen: () => void
  readonly onCreditsAdjusted: () => void
  readonly currentUserRole: string
  readonly currentUserId: string
  readonly isBlocked: boolean
  /** Quietly stopped (runs accepted and never started) — shown in the row, not only in the expanded panel. */
  readonly isQuietStopped?: boolean
  readonly columnCount: number
  /** null while the page is unmarked (no credits, a payer, or the RPC is not there yet). */
  readonly linkage: RowLinkage | null
  /** The marks are still loading: keep the Signals cell's place so the row does not jump when they land. */
  readonly signalsPending?: boolean
  /** Opens the map on this account (the page switches view and searches its address); absent when the map is not offered. */
  readonly onShowOnMap?: (email: string) => void
  /** First touch (channel, source, key) and last-touch channel; undefined when the page shows no such columns, null while unknown. */
  readonly touch?: { readonly first: FirstTouch | null; readonly last: string | null } | null
}) {
  const { payerMode } = useDeploymentPayerMode()
  const total = (user.subscription_credits ?? 0) + (user.topup_credits ?? 0)
  const tierClass = TIER_COLORS[user.subscription_tier] ?? TIER_COLORS.free

  const isSuperAdmin = currentUserRole === "super_admin"

  // The marking. A flagged row is tinted in its cluster's colour and carries a
  // 3px bar, a "#n" flag and the grant's state; pointing at it (or at a key, or
  // at a cluster pill) lights every row linked to it and steps the others back.
  const flagged = linkage !== null && isFlagged(linkage.mark)
  const pointer = linkage?.pointer ?? null
  const axes = linkage ? sharedAxes(pointer, user.id, linkage.users) : []
  const linked = linkage ? isLinked(pointer, user.id, linkage.users) : false
  const dim = linkage ? shouldDim(pointer, user.id, linkage.users) : false
  const tone = rowTone(flagged, linked, isActiveAccount(pointer, user.id))
  const tier = linkage?.cluster?.tier ?? "small"
  const clusterId = linkage?.mark?.clusterId ?? null

  return (
    <>
      <tr
        className={`border-t cursor-pointer transition-[background-color,opacity] ${tone === "none" ? "hover:bg-muted/30" : ""}`}
        style={{
          background: tone === "none" ? undefined : tierVar(tier, tone),
          opacity: dim ? DIMMED_OPACITY : undefined,
        }}
        onClick={onOpen}
        onMouseEnter={flagged && linkage ? () => linkage.onPoint({ type: "account", userId: user.id }) : undefined}
        onMouseLeave={flagged && linkage ? () => linkage.onPoint(null) : undefined}
      >
        <td className="relative px-2 py-2 text-muted-foreground">
          {flagged && (
            <span aria-hidden className="absolute inset-y-0 start-0 w-[3px]" style={{ background: tierVar(tier, "color") }} />
          )}
          <ChevronRight className="h-4 w-4" aria-hidden />
        </td>
        {flagged ? (
          /* A fixed two-line cell: the flag and the email on the first line,
             the chips on a second line that is ALWAYS reserved and positioned
             out of the flow. The "shares …" chip comes and goes with the
             pointer, and if it took part in the layout every row below would
             jump each time the mouse moved. Anything too long is clipped. */
          <td className="relative overflow-hidden px-3 pb-7 pt-2 align-top font-semibold">
            <div className="flex items-center gap-2 whitespace-nowrap">
              {clusterId !== null && <FlagBadge clusterId={clusterId} tier={tier} />}
              <span>{user.email}</span>
            </div>
            <div className="absolute bottom-1.5 start-3 flex items-center gap-1.5 whitespace-nowrap">
              {isBlocked && <Badge variant="destructive">Blocked</Badge>}
              {isQuietStopped && !isBlocked && <QuietBadge />}
              {user.free_grant_state && <DecisionChip decision={user.free_grant_state} />}
              {linked && pointer && <SharedChip axes={axes} label={sharedLabel(pointer, axes)} />}
            </div>
          </td>
        ) : (
          <td className="px-3 py-2 font-medium">
            <span>{user.email}</span>
            {isBlocked && (
              <Badge variant="destructive" className="ms-2">
                Blocked
              </Badge>
            )}
            {isQuietStopped && !isBlocked && <QuietBadge className="ms-2" />}
          </td>
        )}
        {/* Marked, the Name column caps at the mock's 130px so the Signals
            column fits without pushing Joined off the edge. */}
        <td
          className={`px-3 py-2 text-muted-foreground ${linkage ? "max-w-[130px] truncate" : ""}`}
          title={linkage ? (user.full_name ?? undefined) : undefined}
        >
          {user.full_name ?? "-"}
        </td>
        <td className="px-3 py-2">
          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tierClass}`}>
            {user.subscription_tier}
          </span>
        </td>
        {payerMode ? (
          <>
            <td className="px-3 py-2 text-right font-mono">{unitsOrDash(user.sai_granted)}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{unitsOrDash(user.sai_remaining)}</td>
            <td className="px-3 py-2 text-right font-mono text-muted-foreground">{unitsOrDash(user.sai_spent)}</td>
          </>
        ) : (
          <>
            <td className="px-3 py-2 text-right font-mono">{user.subscription_credits}</td>
            <td className="px-3 py-2 text-right font-mono">{user.topup_credits}</td>
            <td className="px-3 py-2 text-right font-mono font-bold">{total}</td>
            <td className="px-3 py-2 text-right font-mono text-muted-foreground">{user.daily_spent_credits}</td>
          </>
        )}
        <td className="px-3 py-2 text-muted-foreground whitespace-nowrap tabular-nums">
          {new Date(user.created_at).toLocaleDateString()}
          {/* The time, as the mock shows it, only on the marked page: unmarked, the page is its old self. */}
          {linkage && (
            <>
              {" "}
              <span className="text-muted-foreground">
                {new Date(user.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            </>
          )}
        </td>
        {touch !== undefined && (
          <>
            <td className="px-3 py-2">
              {touch ? <SourceBadge sourceKey={touch.first?.key ?? UNKNOWN_SOURCE_KEY} /> : <span className="text-muted-foreground">-</span>}
            </td>
            <td className="px-3 py-2">
              {touch?.last ? <SourceBadge sourceKey={touch.last} /> : <span className="text-muted-foreground">-</span>}
            </td>
          </>
        )}
        {!linkage && signalsPending && (
          <td className="px-2 py-2" aria-busy="true">
            <span className="inline-block h-4 w-20 animate-pulse rounded bg-muted" />
          </td>
        )}
        {linkage && (
          <td className="px-2 py-2">
            {flagged && linkage.mark && (
              <SignalPills
                userId={user.id}
                user={linkage.mark}
                users={linkage.users}
                active={pointer}
                onActive={linkage.onPoint}
                onPin={linkage.onPin}
              />
            )}
          </td>
        )}
      </tr>
    </>
  )
}
