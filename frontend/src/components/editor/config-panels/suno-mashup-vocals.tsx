"use client"

/**
 * Song Mashup's Vocals choice and its lines-per-turn setting (decided
 * 2026-12-05). The five choices are visible rows, each with its own price
 * (`sunoMashupCreditId`): a run is charged the row of the choice it sings.
 * Lines per turn is an advanced setting, shown only when the two songs' own
 * words take turns.
 */
import { useId, useState } from "react"
import { sunoMashupCreditId } from "@nodaro/shared/credits"
import {
  DEFAULT_SUNO_MASHUP_LINES_PER_TURN,
  SUNO_MASHUP_LINES_PER_TURN,
  SUNO_MASHUP_VOCALS,
  type SunoMashupLinesPerTurn,
  type SunoMashupVocals,
} from "@nodaro/shared/models"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { formatCreditUnits } from "@/lib/credit-units"
import { hasCredits } from "@/lib/edition"
import { useT, type MessageKey } from "@/lib/i18n"

const VOCALS_LABEL: Record<SunoMashupVocals, MessageKey> = {
  songs: "audiocfg.mashupVocalsSongs",
  song1: "audiocfg.mashupVocalsSong1",
  song2: "audiocfg.mashupVocalsSong2",
  "music-only": "audiocfg.mashupVocalsMusicOnly",
  lyrics: "audiocfg.mashupVocalsLyrics",
}

/** One line under each row. */
const VOCALS_SHORT: Record<SunoMashupVocals, MessageKey> = {
  songs: "audiocfg.mashupVocalsSongsShort",
  song1: "audiocfg.mashupVocalsSong1Short",
  song2: "audiocfg.mashupVocalsSong2Short",
  "music-only": "audiocfg.mashupVocalsMusicOnlyShort",
  lyrics: "audiocfg.mashupVocalsLyricsShort",
}

/** The chosen row's full explanation, under the rows. */
const VOCALS_HINT: Record<SunoMashupVocals, MessageKey> = {
  songs: "audiocfg.mashupVocalsSongsHint",
  song1: "audiocfg.mashupVocalsSong1Hint",
  song2: "audiocfg.mashupVocalsSong2Hint",
  "music-only": "audiocfg.mashupVocalsMusicOnlyHint",
  lyrics: "audiocfg.mashupVocalsLyricsHint",
}

function VocalsRow({ vocals, id, maxMode }: { readonly maxMode?: boolean; readonly vocals: SunoMashupVocals; readonly id: string }) {
  const t = useT()
  const credits = useModelCredits(sunoMashupCreditId(vocals, maxMode))
  const price = hasCredits() && credits > 0 ? formatCreditUnits(credits) : undefined
  return (
    <div className="flex items-start gap-2">
      <RadioGroupItem value={vocals} id={id} className="mt-0.5" aria-describedby={`${id}-short`} />
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5">
        <span className="flex items-baseline justify-between gap-2 text-xs font-medium">
          <span>{t(VOCALS_LABEL[vocals])}</span>
          {price && <span className="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground">{price}</span>}
        </span>
        <span id={`${id}-short`} className="text-[11px] leading-snug text-muted-foreground">{t(VOCALS_SHORT[vocals])}</span>
      </label>
    </div>
  )
}

/**
 * The five choices as rows. `unknown`: the stored value is none of the five,
 * so no row is checked (the run refuses it) and picking any row replaces it.
 */
export function MashupVocalsChoice({
  maxMode,
  value,
  unknown,
  onChange,
}: {
  readonly maxMode?: boolean
  readonly value: SunoMashupVocals
  readonly unknown: boolean
  readonly onChange: (vocals: SunoMashupVocals) => void
}) {
  const t = useT()
  const baseId = useId()
  const labelId = `${baseId}-label`
  return (
    <div className="flex flex-col gap-1.5">
      <Label id={labelId} className="text-xs">{t("audiocfg.mashupVocals")}</Label>
      <RadioGroup
        value={unknown ? "" : value}
        onValueChange={(v) => onChange(v as SunoMashupVocals)}
        aria-labelledby={labelId}
        className="gap-2"
      >
        {SUNO_MASHUP_VOCALS.map((v) => (
          <VocalsRow maxMode={maxMode} key={v} vocals={v} id={`${baseId}-${v}`} />
        ))}
      </RadioGroup>
      {!unknown && <p className="text-xs text-muted-foreground">{t(VOCALS_HINT[value])}</p>}
    </div>
  )
}

/** Lines per turn, behind the advanced-settings toggle. */
export function MashupAdvancedSettings({
  linesPerTurn,
  onChange,
}: {
  readonly linesPerTurn: SunoMashupLinesPerTurn
  readonly onChange: (linesPerTurn: SunoMashupLinesPerTurn) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const labelId = useId()
  return (
    <>
      <button
        type="button"
        className="text-start text-xs text-muted-foreground transition-colors hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? t("vidcfg.hideAdvancedSettings") : t("vidcfg.showAdvancedSettings")}
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 border-t border-muted-foreground/10 pt-3">
          <Label id={labelId} className="text-xs">{t("audiocfg.mashupLinesPerTurn")}</Label>
          <Select value={String(linesPerTurn)} onValueChange={(v) => onChange(Number(v) as SunoMashupLinesPerTurn)}>
            <SelectTrigger aria-labelledby={labelId}><SelectValue /></SelectTrigger>
            <SelectContent>
              {SUNO_MASHUP_LINES_PER_TURN.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {t(n === DEFAULT_SUNO_MASHUP_LINES_PER_TURN ? "audiocfg.mashupLinesNDefault" : "audiocfg.mashupLinesN", { n })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{t("audiocfg.mashupLinesPerTurnHint")}</p>
        </div>
      )}
    </>
  )
}
