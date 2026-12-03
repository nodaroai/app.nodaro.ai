import { useState } from "react"
import { Gift, Loader2, RotateCcw, Undo2, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useGiveFreeGrant, useRestoreFreeGrant, useRevokeFreeGrant } from "@/ee/hooks/queries/use-admin-access"

/** What an admin can do to an account's free signup credits. */
export type FreeGrantAction = "give" | "revoke" | "restore"

/**
 * The actions each grant state offers, in button order:
 *  - withheld (the abuse check held the credits back) → Give, or Take back so
 *    a first purchase no longer releases them;
 *  - granted → Take back;
 *  - revoked (an admin, or the shared-machine rule, took them back) → Restore.
 * Any other state (not claimed yet, unknown) offers nothing.
 */
export function freeGrantActionsFor(state: string | null | undefined): readonly FreeGrantAction[] {
  if (state === "withheld") return ["give", "revoke"]
  if (state === "granted") return ["revoke"]
  if (state === "revoked") return ["restore"]
  return []
}

interface ActionCopy {
  readonly button: string
  readonly icon: LucideIcon
  readonly title: string
  readonly confirm: string
}

const ACTION_COPY: Record<FreeGrantAction, ActionCopy> = {
  give: { button: "Give free credits", icon: Gift, title: "Give the free credits?", confirm: "Give" },
  revoke: { button: "Take back free credits", icon: Undo2, title: "Take back the free credits?", confirm: "Take back" },
  restore: { button: "Restore free credits", icon: RotateCcw, title: "Restore the free credits?", confirm: "Restore" },
}

function describe(action: FreeGrantAction, state: string | null | undefined): string {
  if (action === "give") {
    return "The abuse check held this account's free signup credits back (another account was opened on the same device or network). They will be added to its balance now."
  }
  if (action === "restore") return "Exactly the credits that were taken back will be returned to this account."
  return state === "withheld"
    ? "This account's free signup credits were held back and never given. Taking them back means it will not get them later, not even with a first purchase."
    : "What is left of this account's free signup credits will be removed. Credits it bought are not touched, and it cannot get the free credits back by itself."
}

function successMessage(action: FreeGrantAction, credits: number | undefined): string {
  const n = credits ? credits.toLocaleString() : null
  if (action === "give") return n ? `Gave ${n} free credits` : "Free credits given"
  if (action === "restore") return n ? `Restored ${n} free credits` : "Free credits restored"
  return n ? `Took back ${n} free credits` : "Free credits taken back"
}

/**
 * Give / take back / restore an account's free signup credits — ONE component
 * for the user page, the user panel and the free-grants table, so they never
 * disagree.
 *
 * Money moves only after the admin confirms. The server is the judge (a paid
 * account, or one with work still running, is refused with a sentence that is
 * shown as is).
 */
export function FreeGrantActions({
  userId,
  state,
  size = "sm",
  onChanged,
}: {
  readonly userId: string
  readonly state: string | null | undefined
  readonly size?: "sm" | "xs"
  readonly onChanged?: () => void
}) {
  // The action stays set while the dialog closes, so its text does not blank
  // out during the exit animation; `open` alone says whether it is showing.
  const [dialog, setDialog] = useState<{ readonly open: boolean; readonly action: FreeGrantAction }>({
    open: false,
    action: "revoke",
  })
  const give = useGiveFreeGrant()
  const revoke = useRevokeFreeGrant()
  const restore = useRestoreFreeGrant()
  const mutations = { give, revoke, restore } as const
  const busy = give.isPending || revoke.isPending || restore.isPending

  const actions = freeGrantActionsFor(state)
  if (actions.length === 0) return null

  const close = () => setDialog((d) => ({ ...d, open: false }))

  const run = async () => {
    const action = dialog.action
    close()
    try {
      const out = await mutations[action].mutateAsync({ userId })
      toast.success(successMessage(action, out.credits))
      onChanged?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed")
    }
  }

  const buttonClass = size === "xs" ? "h-7 px-2 text-xs" : undefined

  return (
    <>
      <div className="inline-flex flex-wrap items-center justify-end gap-2">
        {actions.map((action) => {
          const copy = ACTION_COPY[action]
          const Icon = copy.icon
          return (
            <Button
              key={action}
              variant="outline"
              size="sm"
              className={buttonClass}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                setDialog({ open: true, action })
              }}
            >
              {mutations[action].isPending ? (
                <Loader2 className="me-1 h-3 w-3 animate-spin" />
              ) : (
                <Icon className="me-1 h-3 w-3" />
              )}
              {copy.button}
            </Button>
          )
        })}
      </div>

      <AlertDialog open={dialog.open} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>{ACTION_COPY[dialog.action].title}</AlertDialogTitle>
            <AlertDialogDescription>{describe(dialog.action, state)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={run}>{ACTION_COPY[dialog.action].confirm}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
