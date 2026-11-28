import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export const AT_RISK_HINT = "Coming with the health score"

/**
 * "At risk of leaving": a switch of the table's, offered here but off until
 * the health score has a list of its own to filter by (the per-user score is
 * the user dashboard's). The tooltip rides on a wrapper: a disabled button
 * sends no pointer events.
 */
export function AtRiskButton() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex flex-none" aria-label={`At risk of leaving: ${AT_RISK_HINT}`}>
          <button
            type="button"
            disabled
            aria-pressed={false}
            className="pointer-events-none h-7 rounded-[7px] border bg-card px-2.5 text-[12.5px] font-semibold text-foreground/50"
          >
            At risk of leaving
          </button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{AT_RISK_HINT}</TooltipContent>
    </Tooltip>
  )
}
