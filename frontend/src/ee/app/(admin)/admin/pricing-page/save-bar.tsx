import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { errorWords } from "@/ee/components/admin/numbers/errors"
import { useAdminUsersByIds } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { PricingPageSaved } from "@/ee/lib/pricing-page-admin-types"
import { whenWords } from "../models/price-sheet/logic"
import { NEVER_SAVED, NONE_SHOWN, SAVE, SAVED_NOW, SAVING, SOMEONE, UNSAVED, lastSaved, replacedWords } from "./copy"
import { savedWhen } from "./logic"

export interface SaveBarProps {
  readonly dirty: boolean
  readonly saving: boolean
  readonly savedNow: boolean
  readonly noneShown: boolean
  readonly saved: PricingPageSaved | null
  readonly error: Error | null
  readonly onSave: () => void
  /** The bar that announces (one per page: a second copy shows the same words silently). */
  readonly announce?: boolean
  /** The save the last save replaced (another admin saved meanwhile); null when it replaced none. */
  readonly replaced?: PricingPageSaved | null
}

/** Unsaved, just saved, who saved last and when — and the save, which nothing ever blocks. */
export function SaveBar({ dirty, saving, savedNow, noneShown, saved, error, onSave, announce = true, replaced = null }: SaveBarProps) {
  const { say } = useNumbersLanguage()
  const users = useAdminUsersByIds([...(saved?.by ? [saved.by] : []), ...(replaced?.by ? [replaced.by] : [])])
  const nameOf = (id: string | null | undefined): string => {
    const person = id ? users.data.find((u) => u.id === id) : undefined
    return person?.fullName?.trim() || person?.email || say(SOMEONE)
  }
  const who = nameOf(saved?.by)
  const chip = "self-start rounded-full px-2.5 py-0.5 text-sm"
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3.5">
      <div className="flex flex-col gap-1.5">
        {dirty && <span className={`${chip} bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100`}>{say(UNSAVED)}</span>}
        <span role={announce ? "status" : undefined} className="flex flex-col gap-1.5">
          {savedNow && !dirty && <span className={`${chip} bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100`}>{say(SAVED_NOW)}</span>}
          {savedNow && replaced && <span className={`${chip} bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100`}>{say(replacedWords(nameOf(replaced.by), whenWords(replaced.at)))}</span>}
        </span>
        {noneShown && <span className={`${chip} bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100`}>{say(NONE_SHOWN)}</span>}
        {error && <span role={announce ? "alert" : undefined} className="text-sm text-destructive">{say(errorWords(error))}</span>}
        <span className="text-sm text-muted-foreground">{saved ? say(lastSaved(savedWhen(saved.at), who)) : say(NEVER_SAVED)}</span>
      </div>
      <button type="button" className="min-h-12 rounded-md bg-blue-800 px-7 text-base font-medium text-white disabled:opacity-60" onClick={onSave} disabled={saving} aria-busy={saving}>
        {say(saving ? SAVING : SAVE)}
      </button>
    </div>
  )
}
