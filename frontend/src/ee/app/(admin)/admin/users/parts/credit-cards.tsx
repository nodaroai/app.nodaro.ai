import { useState } from "react"
import { Loader2, Plus, Minus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  useAdminAdjustCreditsMutation,
  useAdminChangeTierMutation,
  type AdminUser,
  type AdminUserSubscription,
} from "@/ee/hooks/queries/use-admin-queries"
import { getScheduledCancelDate } from "@/ee/lib/subscription"
import { unitsOrDash } from "../user-admin-helpers"

/**
 * The credit pieces of a user's admin view, shared by the Users table's opened
 * row and the per-user dashboard: the balance, the subscription, Change Tier
 * and Adjust Credits. Behaviour and mutations are the same in both places.
 */

/** The balance breakdown. Under a payer the deployment's credits are not this
 *  admin's business and the server does not send them; the user's deployment
 *  allowance takes their place, read-only. */
export function CreditBalanceCard({ user, payerMode }: { readonly user: AdminUser; readonly payerMode: boolean }) {
  if (payerMode) {
    return (
      <div className="border rounded-lg p-2.5 bg-card space-y-2">
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">Granted</span>
          <span className="font-mono font-medium">{unitsOrDash(user.sai_granted)}</span>
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">Remaining</span>
          <span className="font-mono font-medium">{unitsOrDash(user.sai_remaining)}</span>
        </div>
        <div className="flex justify-between text-xs border-t pt-2">
          <span className="text-muted-foreground">Spent</span>
          <span className="font-mono font-medium">{unitsOrDash(user.sai_spent)}</span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Read-only. Allowances are granted by the deployment&apos;s billing account.
        </p>
      </div>
    )
  }
  const total = (user.subscription_credits ?? 0) + (user.topup_credits ?? 0)
  const subPercent = total > 0 ? ((user.subscription_credits ?? 0) / total) * 100 : 0
  return (
    <div className="border rounded-lg p-2.5 bg-card space-y-2">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">Subscription</span>
        <span className="font-mono font-medium">{user.subscription_credits}</span>
      </div>
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">Top-up</span>
        <span className="font-mono font-medium">{user.topup_credits}</span>
      </div>
      <div className="flex justify-between text-xs border-t pt-2">
        <span className="font-medium">Total</span>
        <span className="font-mono font-bold">{total}</span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-purple-500 to-pink-500 transition-all"
          style={{ width: `${Math.min(subPercent, 100)}%` }}
        />
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>Subscription ({Math.round(subPercent)}%)</span>
        <span>Top-up ({Math.round(100 - subPercent)}%)</span>
      </div>
    </div>
  )
}

/** The subscription's tier and status, with a scheduled cancellation or the renewal date. */
export function SubscriptionStatusCard({ subInfo }: { readonly subInfo: AdminUserSubscription | null | undefined }) {
  if (!subInfo) return null
  const scheduledCancelDate = getScheduledCancelDate(subInfo)
  return (
    <div className="border rounded-lg p-2.5 bg-card space-y-2">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">Subscription</span>
        <span className="font-medium capitalize">
          {subInfo.tier} · {subInfo.status}
        </span>
      </div>
      {scheduledCancelDate ? (
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">Cancels on</span>
          <span className="font-medium text-amber-600 dark:text-amber-400">
            {new Date(scheduledCancelDate).toLocaleDateString()}
          </span>
        </div>
      ) : subInfo.status === "active" && subInfo.current_period_end ? (
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">Renews</span>
          <span className="font-medium">{new Date(subInfo.current_period_end).toLocaleDateString()}</span>
        </div>
      ) : null}
    </div>
  )
}

export function ChangeTierCard({ user, onChanged }: { readonly user: AdminUser; readonly onChanged: () => void }) {
  const [changingTier, setChangingTier] = useState(false)
  const changeTierMut = useAdminChangeTierMutation()

  const handleTierChange = async (newTier: string) => {
    setChangingTier(true)
    try {
      const result = await changeTierMut.mutateAsync({ userId: user.id, tier: newTier })
      toast.success(`Tier changed to ${newTier} (credits reset to ${(result as Record<string, unknown>).subscription_credits ?? newTier})`)
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change tier")
    } finally {
      setChangingTier(false)
    }
  }

  return (
    <div className="border rounded-lg p-2.5 bg-card space-y-2">
      <div className="text-xs font-medium">Change Tier</div>
      <Select value={user.subscription_tier} onValueChange={handleTierChange} disabled={changingTier}>
        <SelectTrigger className="w-full" aria-label="Change tier">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="z-[9999]">
          <SelectItem value="free">Free</SelectItem>
          <SelectItem value="basic">Basic</SelectItem>
          <SelectItem value="starter">Starter</SelectItem>
          <SelectItem value="standard">Standard</SelectItem>
          <SelectItem value="pro">Pro</SelectItem>
          <SelectItem value="business">Business</SelectItem>
        </SelectContent>
      </Select>
      {changingTier && (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          Updating...
        </div>
      )}
    </div>
  )
}

/**
 * The adjust form. Not offered under a payer: an admin cannot move the
 * deployment's credits, and cannot grant an allowance either —
 * `grant_deployment_allowance` refuses any actor that is not the billing
 * account. A control that always fails is worse than none.
 */
export function AdjustCreditsCard({
  user,
  adminUserId,
  onChanged,
}: {
  readonly user: AdminUser
  readonly adminUserId: string
  readonly onChanged: () => void
}) {
  const [adjustAmount, setAdjustAmount] = useState("")
  const [adjustType, setAdjustType] = useState<"subscription" | "topup">("topup")
  const [adjustDesc, setAdjustDesc] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const adjustCreditsMut = useAdminAdjustCreditsMutation()

  const handleAdjust = async () => {
    const amount = Number(adjustAmount)
    if (Number.isNaN(amount) || amount === 0) {
      toast.error("Amount must be a non-zero number")
      return
    }
    if (!adjustDesc.trim()) {
      toast.error("Description is required")
      return
    }
    setSubmitting(true)
    try {
      await adjustCreditsMut.mutateAsync({
        userId: user.id,
        amount,
        creditType: adjustType,
        description: adjustDesc.trim(),
        adminUserId,
      })
      toast.success(`Credits adjusted: ${amount > 0 ? "+" : ""}${amount} ${adjustType}`)
      setAdjustAmount("")
      setAdjustDesc("")
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to adjust credits")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="border rounded-lg p-2.5 bg-card space-y-3">
      <div className="text-xs font-medium">Adjust Credits</div>
      <div className="flex gap-2">
        <Input
          type="number"
          placeholder="Amount (+/-)"
          value={adjustAmount}
          onChange={(e) => setAdjustAmount(e.target.value)}
          className="flex-1"
        />
        <Select value={adjustType} onValueChange={(v) => setAdjustType(v as "subscription" | "topup")}>
          <SelectTrigger className="w-[130px]" aria-label="Credit adjustment type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="z-[9999]">
            <SelectItem value="subscription">Subscription</SelectItem>
            <SelectItem value="topup">Top-up</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Input placeholder="Description (required)" value={adjustDesc} onChange={(e) => setAdjustDesc(e.target.value)} />
      <Button size="sm" disabled={submitting || !adjustAmount || !adjustDesc.trim()} onClick={handleAdjust} className="w-full">
        {submitting ? (
          <Loader2 className="h-3 w-3 animate-spin mr-1" />
        ) : Number(adjustAmount) >= 0 ? (
          <Plus className="h-3 w-3 mr-1" />
        ) : (
          <Minus className="h-3 w-3 mr-1" />
        )}
        {submitting ? "Adjusting..." : "Apply"}
      </Button>
    </div>
  )
}
