import { lazy, Suspense, useId, useState } from "react"
import { SUNO_MIDI_MAX_BYTES, SUNO_MIDI_MODELS, validSunoMidi } from "@nodaro/shared/models"
import { useFileUpload } from "@/hooks/use-file-upload"
import { useT } from "@/lib/i18n"

const StorageExceededModal = lazy(async () => {
  const { StorageExceededModal } = await import("@/ee/components/credits/StorageExceededModal")
  return { default: StorageExceededModal }
})

export function SunoMidiField({ value, model, custom, onChange }: {
  value?: string
  model?: string
  custom: boolean
  onChange: (url: string) => void
}) {
  const t = useT()
  const id = useId()
  const { upload, storageExceeded, clearStorageExceeded } = useFileUpload()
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
      const result = await upload(file)
      onChange(result.url)
    } catch {
      setError(t("pipe.uploadFailed"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1 text-xs">
      <input type="file" aria-label={t("audiocfg.midiLabel")} aria-describedby={id} accept=".mid,.midi" disabled={busy}
        className="block w-full cursor-pointer text-xs file:me-2 file:rounded file:bg-muted file:px-2 file:py-1"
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
      {storageExceeded.exceeded ? (
        <Suspense fallback={null}>
          <StorageExceededModal open onClose={clearStorageExceeded} usedBytes={storageExceeded.usedBytes}
            quotaBytes={storageExceeded.quotaBytes} tier={storageExceeded.tier} />
        </Suspense>
      ) : error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  )
}
