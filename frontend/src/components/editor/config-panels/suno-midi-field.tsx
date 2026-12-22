import { lazy, Suspense, useId, useState } from "react"
import { SUNO_MIDI_MAX_BYTES, SUNO_MIDI_MODELS, validSunoMidi } from "@nodaro/shared/models"
import { useFileUpload } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { uploadRefusalText } from "@/lib/api"
import { useT } from "@/lib/i18n"
import { isUploadCancelled } from "@/lib/upload-tracker"

const StorageExceededModal = lazy(async () => {
  const { StorageExceededModal } = await import("@/ee/components/credits/StorageExceededModal")
  return { default: StorageExceededModal }
})

export function SunoMidiField({ value, model, custom, onChange, uploadId }: {
  value?: string
  model?: string
  custom: boolean
  onChange: (url: string) => void
  /** The place's upload id (the node's id and this field), for its progress and a failure with Retry. */
  uploadId?: string
}) {
  const t = useT()
  const id = useId()
  const { upload, uploadId: trackedId, isUploading, storageExceeded, clearStorageExceeded } = useFileUpload(uploadId)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState("")
  // Busy while the file is checked and while it goes up; a failed upload waiting for Retry is not busy.
  const busy = checking || isUploading
  const incompatible = !!value && (custom || !SUNO_MIDI_MODELS.some((v) => v === model))
  async function attach(file: File) {
    setError("")
    setChecking(true)
    let valid: boolean
    try {
      valid = /\.midi?$/i.test(file.name) && file.size <= SUNO_MIDI_MAX_BYTES && validSunoMidi(new Uint8Array(await file.arrayBuffer()))
    } catch {
      setError(t("pipe.uploadFailed"))
      return
    } finally {
      setChecking(false)
    }
    if (!valid) {
      setError(t("audiocfg.midiInvalid"))
      return
    }
    try {
      const result = await upload(file)
      onChange(result.url)
    } catch (err) {
      if (isUploadCancelled(err)) return
      setError(uploadRefusalText(err) ?? t("pipe.uploadFailed"))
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
      <UploadStatus uploadId={trackedId} compact />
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
