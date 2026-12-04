import type { ReactNode } from "react"
import { SelectItem, SelectItemWithMeta } from "@/components/ui/select"
import { HIDDEN_ROUTE_ROW } from "@/lib/route-choice-options"

/**
 * A Select row that can be LOCKED: still listed, greyed and unpickable, with
 * the reason written under it (a disabled Radix row takes no pointer events,
 * so a hover tooltip would never show). Used for the free-credit video limits
 * (`lib/free-video-locks.ts`) and for a choice the node's model is not offered
 * right now that the node still holds (`lib/route-choice-options.ts`); an
 * unlocked row is a plain `SelectItem`. A row locked as `HIDDEN_ROUTE_ROW` (a
 * choice the model is not offered, which the node does not hold) is not
 * rendered at all.
 */
export function LockableSelectItem({ value, locked, className, children }: { value: string; locked: string | null | undefined; className?: string; children: ReactNode }) {
  if (locked === HIDDEN_ROUTE_ROW) return null
  if (!locked) return <SelectItem value={value} className={className}>{children}</SelectItem>
  return (
    <SelectItemWithMeta value={value} disabled className={className} description={locked} descriptionClassName="text-amber-600 dark:text-amber-400">
      {children}
    </SelectItemWithMeta>
  )
}
