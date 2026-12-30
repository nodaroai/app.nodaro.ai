import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { MapPin } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAdminUserSubscription, type AdminUser } from "@/ee/hooks/queries/use-admin-queries"
import { UserAccessPanel } from "@/ee/components/admin/user-access/user-access-panel"
import { EraseAccountSection } from "@/ee/components/admin/user-access/erase-account-section"
import { SignalsDetail } from "@/ee/components/admin/users-linkage/signals-detail"
import type { LinkageCluster, LinkageUser } from "@/ee/components/admin/users-linkage/types"
import { hasCredits } from "@/lib/edition"
import { AdjustCreditsCard, ChangeTierCard, CreditBalanceCard, SubscriptionStatusCard } from "../parts/credit-cards"
import { StorageManagementCard } from "../parts/storage-card"
import { RecentTransactions } from "../parts/recent-transactions"
import { Section } from "./section"

/** One control of a tab with the plain sentence that says what it does. */
function Explained({ text, children }: { readonly text: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs text-muted-foreground">{text}</p>
      {children}
    </div>
  )
}

export interface PanelUser {
  readonly user: AdminUser
  readonly payerMode: boolean
  readonly adminUserId: string
  readonly onChanged: () => void
}

export function CreditsPanel({ user, payerMode, adminUserId, onChanged }: PanelUser) {
  const { data: subInfo } = useAdminUserSubscription(user.id)
  return (
    <Section id="credits" title={payerMode ? "Allowance & plan" : "Credits & plan"}>
      <div className="grid grid-cols-1 gap-5 text-xs md:grid-cols-2 xl:grid-cols-4">
        <Explained text={payerMode ? "What the deployment granted them, read-only." : "What they have left, by where it came from."}>
          <CreditBalanceCard user={user} payerMode={payerMode} />
        </Explained>
        {subInfo && (
          <Explained text="Their subscription in billing, and when it renews or ends.">
            <SubscriptionStatusCard subInfo={subInfo} />
          </Explained>
        )}
        <Explained text="Moves them to another plan and resets their plan credits to it.">
          <ChangeTierCard user={user} onChanged={onChanged} />
        </Explained>
        {!payerMode && (
          <Explained text="Adds or takes away credits; the description goes on their ledger.">
            <AdjustCreditsCard user={user} adminUserId={adminUserId} onChanged={onChanged} />
          </Explained>
        )}
      </div>
    </Section>
  )
}

export function StoragePanel({ user, onChanged }: Pick<PanelUser, "user" | "onChanged">) {
  return (
    <Section id="storage" title="Storage">
      <div className="max-w-md text-xs">
        <Explained text="How much of their storage is used, and its limit.">
          <StorageManagementCard user={user} onChanged={onChanged} />
        </Explained>
      </div>
    </Section>
  )
}

export function TransactionsPanel({ userId, jobsPath }: { readonly userId: string; readonly jobsPath: string | null }) {
  return (
    <Section
      id="transactions"
      title="Transactions"
      aside={
        jobsPath ? (
          <Link to={jobsPath} className="text-sm underline underline-offset-2">
            See all their jobs in Jobs →
          </Link>
        ) : null
      }
    >
      <div className="space-y-2 text-xs">
        <RecentTransactions userId={userId} />
      </div>
    </Section>
  )
}

export interface AccessProps {
  readonly user: AdminUser
  readonly isSuperAdmin: boolean
  readonly payerMode: boolean
  readonly onChanged: () => void
  readonly linkage: { readonly mark: LinkageUser; readonly cluster: LinkageCluster | null; readonly partial: boolean } | null
  readonly sameDevice: number
  readonly onShowOnMap?: () => void
}

export function AccessPanel({ user, isSuperAdmin, payerMode, onChanged, linkage, sameDevice, onShowOnMap }: AccessProps) {
  return (
    <Section id="access" title="Access & risk">
      <div className="grid grid-cols-1 gap-5 text-xs lg:grid-cols-2">
        <div className="space-y-3">
          <UserAccessPanel user={user} isSuperAdmin={isSuperAdmin} showFreeCredits={hasCredits() && !payerMode} onChanged={onChanged} />
          <EraseAccountSection userId={user.id} email={user.email || null} />
        </div>
        <div className="space-y-3">
          <p className="text-sm font-medium">
            {sameDevice === 0
              ? "No other account was opened from the same device."
              : sameDevice === 1
                ? "1 other account was opened from the same device."
                : `${sameDevice} other accounts were opened from the same device.`}
          </p>
          {linkage?.cluster && (
            <p className="text-xs text-muted-foreground">
              Cluster #{linkage.cluster.id}: {linkage.cluster.size} linked accounts.
            </p>
          )}
          {onShowOnMap && (
            <Button size="sm" variant="outline" onClick={onShowOnMap}>
              <MapPin className="me-1 h-3 w-3" />
              Show the cluster on the map
            </Button>
          )}
        </div>
      </div>
    </Section>
  )
}

/** The device / browser / network / gate cards and "Show on map", as the table's opened row shows them. */
export function SignalsBlock({
  linkage,
  onShowOnMap,
}: {
  readonly linkage: AccessProps["linkage"]
  readonly onShowOnMap?: () => void
}) {
  if (!linkage && !onShowOnMap) return null
  return (
    <div>
      {linkage && <SignalsDetail user={linkage.mark} cluster={linkage.cluster} partial={linkage.partial} />}
      {onShowOnMap && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={onShowOnMap}>
            <MapPin className="me-1 h-3 w-3" />
            Show on map
          </Button>
        </div>
      )}
    </div>
  )
}
