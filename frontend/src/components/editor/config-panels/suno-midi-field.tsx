import { useId, useState } from "react"
import { SUNO_MIDI_MAX_BYTES, SUNO_MIDI_MODELS, validSunoMidi } from "@nodaro/shared/models"
import { uploadFile } from "@/lib/api"
import { useT } from "@/lib/i18n"

export function SunoMidiField({ value, model, custom, onChange }: {
  value?: string
  model?: string
  custom: boolean
  onChange: (url: string) => void
}) {
  const t = useT()
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const incompatible = !!value && (custom || !SUNO_MIDI_MODELS.some((v) => v === model))
  async function attach(file: File) {
    setBusy(true)
    setError("")
    try {
      if (!/\.midi?$/i.test(file.name) || file.size > SUNO_MIDI_MAX_BYTES || !validSunoMidi(new Uint8Array(await file.arrayBuffer()))) {
        setError(t("audiocfg.midiInvalid"))
        return
      }
      const result = await uploadFile(file)
      onChange(result.url)
    } catch {
      setError(t("pipe.uploadFailed"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1 text-xs">
      <input type="file" aria-label="MIDI" aria-describedby={id} accept=".mid,.midi" disabled={busy}
        className="block w-full cursor-pointer text-xs file:mr-2 file:rounded file:bg-muted file:px-2 file:py-1"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void attach(file)
        }} />
      {value && <div className="flex items-center gap-2">
        <span className="truncate" title={value}>{value.split("/").pop()?.split("?")[0]}</span>
        <button type="button" disabled={busy} className="underline" onClick={() => { setError(""); onChange("") }}>{t("common.remove")}</button>
      </div>}
      <p id={id} className={incompatible ? "text-destructive" : "text-muted-foreground"}>{t("audiocfg.midiHelp")}</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  )
}
