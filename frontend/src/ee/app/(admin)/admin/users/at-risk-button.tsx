import type { Ref } from "react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"

/**
 * "At risk of leaving": turns the table into the list of customers whose
 * health score says they may leave, the ones worth most first.
 */
export function AtRiskButton({
  on,
  total,
  onToggle,
  buttonRef,
}: {
  readonly on: boolean
  /** How many there are; null while it is not known. */
  readonly total: number | null
  readonly onToggle: () => void
  readonly buttonRef?: Ref<HTMLButtonElement>
}) {
  const { say } = useNumbersLanguage()
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={on}
      aria-label={total === null ? undefined : `${say({ en: "At risk of leaving", he: "בסיכון לעזוב" })}, ${total.toLocaleString("en-US")}`}
      onClick={onToggle}
      className={`inline-flex h-7 flex-none items-center gap-1.5 rounded-[7px] border px-2.5 text-[12.5px] font-semibold transition-colors ${
        on ? "border-red-500 bg-red-500/15 text-red-700 dark:text-red-300" : "bg-card text-foreground hover:bg-muted"
      }`}
    >
      {say({ en: "At risk of leaving", he: "בסיכון לעזוב" })}
      {total !== null && <span className="tabular-nums">{total.toLocaleString("en-US")}</span>}
    </button>
  )
}
