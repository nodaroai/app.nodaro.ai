import { cn } from "@/lib/utils"
import type { PanelButton } from "@/ee/lib/admin-panels-types"
import { FOCUS_RING, buttonLookOf, buttonToneOf } from "./panel-style"

/**
 * One button of a buttons block or a sentence line: pressed, it sends its
 * action; while a request is in flight it waits (a double press is one press),
 * and keeps its focus. Its look is its `style` ("link" reads as a link), and an
 * outlined button's `tone` colours its border and words.
 */
export function PanelActionButton({
  button,
  busy,
  onAction,
  size = "base",
}: {
  readonly button: PanelButton
  readonly busy: boolean
  readonly onAction: (action: string) => void
  readonly size?: "base" | "sm"
}) {
  return (
    <button
      type="button"
      data-tone={buttonToneOf(button)}
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) onAction(button.action)
      }}
      className={cn("min-h-11 rounded-[10px] aria-disabled:cursor-wait aria-disabled:opacity-70", size === "base" ? "text-base" : "text-[15px]", buttonLookOf(button), FOCUS_RING)}
    >
      {button.label}
    </button>
  )
}
