import { useState } from "react"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { creditUnits } from "@/lib/credit-units"
import { formatNumber } from "@/lib/i18n/format"
import type { WelcomePart, WelcomeParts } from "./welcome-offer-api"

/** The two parts, in the order they are shown. */
export const WELCOME_PARTS: readonly WelcomePart[] = ["email", "measurement"]

/** A browser that asks not to be tracked (Global Privacy Control) is never asked about measurement. */
function asksNotToBeTracked(): boolean {
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
}

/** The parts still to offer. */
export function openParts(parts: WelcomeParts): WelcomePart[] {
  return WELCOME_PARTS.filter((part) => !parts[part].granted && !(part === "measurement" && asksNotToBeTracked()))
}

export function openCredits(parts: WelcomeParts, of: readonly WelcomePart[] = openParts(parts)): number {
  return of.reduce((sum, part) => sum + parts[part].credits, 0)
}

const shown = (raw: number): string => formatNumber(creditUnits(raw))

interface WelcomePartsAskProps {
  readonly parts: WelcomeParts
  readonly pending: boolean
  readonly failed: boolean
  readonly onClaim: (parts: WelcomePart[]) => void
  /** Names the boxes apart where two asks may be on one page. */
  readonly idPrefix: string
  readonly compact?: boolean
}

/**
 * The welcome credits' two answers, each its own box and its own credits,
 * neither ticked for the person (the popup, the home banner and the
 * not-enough-credits dialog all show this one). "Accept all" claims every open
 * part; with only some ticked, a second button claims just those. A part
 * already received is shown as received.
 */
export function WelcomePartsAsk({ parts, pending, failed, onClaim, idPrefix, compact = false }: WelcomePartsAskProps) {
  const t = useT()
  const [ticked, setTicked] = useState<ReadonlySet<WelcomePart>>(new Set())
  const open = openParts(parts)
  const chosen = open.filter((part) => ticked.has(part))

  function toggle(part: WelcomePart) {
    setTicked((current) => {
      const next = new Set(current)
      if (!next.delete(part)) next.add(part)
      return next
    })
  }

  return (
    <div className="w-full text-start">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {WELCOME_PARTS.filter((part) => parts[part].granted || open.includes(part)).map((part) =>
          parts[part].granted ? (
            <li key={part} className="flex items-center gap-3 rounded-[14px] border border-[var(--welcome-line)] px-3.5 py-3 text-sm font-semibold text-foreground">
              <Check className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
              {t(`welcome.parts.${part}.received`, { credits: shown(parts[part].credits) })}
            </li>
          ) : (
            <li key={part}>
              <label htmlFor={`${idPrefix}-${part}`} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-[14px] border border-[var(--welcome-line)] px-3.5 py-2.5">
                <Checkbox id={`${idPrefix}-${part}`} checked={ticked.has(part)} onCheckedChange={() => toggle(part)} disabled={pending} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{t(`welcome.parts.${part}.title`)}</span>
                  <span className="block text-xs leading-snug text-[var(--welcome-muted)]">{t(`welcome.parts.${part}.body`)}</span>
                </span>
                <span className="text-sm font-bold text-foreground" dir="ltr">
                  +{shown(parts[part].credits)}
                </span>
              </label>
            </li>
          ),
        )}
      </ul>
      <Button
        onClick={() => onClaim(open)}
        disabled={pending}
        className={cn(
          "mt-4 h-auto w-full whitespace-normal rounded-full bg-[var(--welcome-accent)] px-6 py-2.5 font-bold text-white hover:bg-[var(--welcome-accent)] hover:brightness-110",
          compact ? "min-h-10 text-[13px]" : "min-h-12 text-[15px]",
        )}
      >
        {t(open.length > 1 ? "welcome.parts.acceptAll" : "welcome.parts.acceptOne", { credits: shown(openCredits(parts)) })}
      </Button>
      {chosen.length > 0 && chosen.length < open.length && (
        <Button variant="outline" onClick={() => onClaim(chosen)} disabled={pending} className="mt-2 h-auto min-h-10 w-full whitespace-normal rounded-full py-2 text-[13px] font-bold">
          {t("welcome.parts.onlyTicked", { credits: shown(openCredits(parts, chosen)) })}
        </Button>
      )}
      {failed && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {t("welcome.error")}
        </p>
      )}
    </div>
  )
}
