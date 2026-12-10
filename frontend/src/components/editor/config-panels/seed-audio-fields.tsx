// @registry-lookup localizes the label of each dubbing language option it shows, one option at a time
/**
 * Seed Audio 1.5's own fields on the four audio nodes it joined (Text to
 * Dialogue, Video SFX, Dubbing, Audio Separation): the engine choice, the
 * prompt with its spoken-line rule, the file format and the dubbing language.
 * Each node's panel shows them only when its `provider` is a Seed Audio id.
 */
import { SEED_AUDIO_DUBBING_LANGUAGES, SEED_AUDIO_OUTPUT_FORMATS, type SeedAudioOutputFormat } from "@nodaro/shared/models"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useT, type MessageKey } from "@/lib/i18n"
import { useLocalizeOptionLabel } from "@/lib/i18n/labels"

/** An engine a node can run on: its id and its name (a product name, never translated). */
export interface EngineChoice<T extends string> {
  readonly value: T
  readonly label: string
}

export function EngineSelect<T extends string>({ value, choices, onChange }: {
  readonly value: T
  readonly choices: readonly EngineChoice<T>[]
  readonly onChange: (value: T) => void
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-muted-foreground">{t("field.model")}</label>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger aria-label={t("field.model")}><SelectValue /></SelectTrigger>
        <SelectContent>
          {choices.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

export function SeedAudioPromptField({ value, onChange, labelKey, hintKey, placeholderKey }: {
  readonly value: string | undefined
  readonly onChange: (value: string) => void
  readonly labelKey: MessageKey
  readonly hintKey?: MessageKey
  readonly placeholderKey?: MessageKey
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-muted-foreground">{t(labelKey)}</label>
      <Textarea
        aria-label={t(labelKey)}
        value={value ?? ""}
        maxLength={10_000}
        rows={6}
        placeholder={placeholderKey ? t(placeholderKey) : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hintKey && <p className="text-xs text-muted-foreground">{t(hintKey)}</p>}
    </div>
  )
}

export function SeedAudioOutputFormatSelect({ value, onChange }: {
  readonly value: SeedAudioOutputFormat | undefined
  readonly onChange: (value: SeedAudioOutputFormat) => void
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-muted-foreground">{t("field.outputFormat")}</label>
      <Select value={value ?? "mp3"} onValueChange={(v) => onChange(v as SeedAudioOutputFormat)}>
        <SelectTrigger aria-label={t("field.outputFormat")}><SelectValue /></SelectTrigger>
        <SelectContent>
          {SEED_AUDIO_OUTPUT_FORMATS.map((f) => <SelectItem key={f} value={f}>{f.toUpperCase()}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

export function SeedAudioDubbingLanguageSelect({ value, onChange }: {
  readonly value: string | undefined
  readonly onChange: (value: string) => void
}) {
  const t = useT()
  const localizeOption = useLocalizeOptionLabel()
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-muted-foreground">{t("field.targetLanguage")}</label>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger aria-label={t("field.targetLanguage")}><SelectValue /></SelectTrigger>
        <SelectContent>
          {SEED_AUDIO_DUBBING_LANGUAGES.map((l) => <SelectItem key={l.code} value={l.code}>{localizeOption(l.label)}</SelectItem>)}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{t("audiocfg.seedDubSource")}</p>
    </div>
  )
}
