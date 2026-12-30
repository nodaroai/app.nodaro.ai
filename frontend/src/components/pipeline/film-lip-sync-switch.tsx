import { useId } from "react"
import { filmLipSyncLineCost } from "@nodaro/shared/credits"
import { Switch } from "@/components/ui/switch"
import { useModelCreditCost } from "@/hooks/use-model-credit-cost"
import { creditUnitLabel, creditUnits } from "@/lib/credit-units"
import { hasCredits } from "@/lib/edition"
import { useT } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"

/**
 * The lip sync choice of a film about to be started, on the film page and in
 * the Generative Pipeline panel: off until someone turns it on, with the most a
 * spoken line costs beside it. The figure is the charged price of the id such a
 * line is held under (`filmLipSyncLineCost`), as the server answers it. It
 * also says what a line costs without lip sync: a model that says the lines has
 * them given the character's voice, and on any other the speech is made even
 * when no clip takes it.
 */
export function FilmLipSyncSwitch({ videoModel, checked, onChange, className }: {
  /** The model the film's shots are made with; undefined or "" when the engine picks. */
  readonly videoModel: string | undefined
  readonly checked: boolean
  readonly onChange: (on: boolean) => void
  readonly className?: string
}) {
  const t = useT()
  const id = useId()
  const line = filmLipSyncLineCost(videoModel || undefined)
  const { data: credits } = useModelCreditCost(line.creditId)

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">{t("pipe.lipSync")}</label>
        <Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={`${id}-hint`} />
      </div>
      <div id={`${id}-hint`} className="mt-1 space-y-1 text-xs text-muted-foreground">
        <p>{t("pipe.lipSyncHint")}</p>
        {line.lines === "none" && <p>{t("pipe.lipSyncModelSpeaks")}</p>}
        {line.lines === "unvoiced" && <p>{t("pipe.lipSyncModelTakesVoice")}</p>}
        {hasCredits() && line.lines === "none" && <p>{t("pipe.lipSyncRevoiceCharged")}</p>}
        {hasCredits() && line.lines !== "none" && (
          <p>
            {credits === undefined
              ? t("pipe.lipSyncCharged")
              : t("pipe.lipSyncPrice", {
                  credits: formatNumber(creditUnits(credits)),
                  unit: creditUnitLabel(t("credits.unit.other")),
                  n: line.seconds,
                })}
          </p>
        )}
        {hasCredits() && line.lines !== "none" && !checked && <p>{t("pipe.lipSyncOffCharged")}</p>}
      </div>
    </div>
  )
}
