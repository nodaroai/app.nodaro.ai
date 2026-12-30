import { lazy, Suspense, useId, useState } from "react"
import { UploadStatus } from "@/components/upload/upload-status"
import { CachedImage } from "@/components/ui/cached-image"
import { Label } from "@/components/ui/label"
import { useFileUpload } from "@/hooks/use-file-upload"
import { uploadRefusalText } from "@/lib/api"
import { useT } from "@/lib/i18n"
import { isUploadCancelled } from "@/lib/upload-tracker"

const StorageExceededModal = lazy(async () => {
  const { StorageExceededModal } = await import("@/ee/components/credits/StorageExceededModal")
  return { default: StorageExceededModal }
})

interface Props {
  readonly value: string | undefined
  readonly onChange: (url: string | undefined) => void
  /** The place's upload id (the node's id and this field), for its progress and a failure with Retry. */
  readonly uploadId?: string
}

/** The picture YouTube shows for the video. Without one, YouTube picks a frame. */
export function YoutubeThumbnailField({ value, onChange, uploadId }: Props) {
  const t = useT()
  const id = useId()
  const { upload, uploadId: trackedId, isUploading, storageExceeded, clearStorageExceeded } = useFileUpload(uploadId)
  const [error, setError] = useState("")

  const attach = async (file: File) => {
    setError("")
    try {
      onChange((await upload(file)).url)
    } catch (err) {
      if (!isUploadCancelled(err)) setError(uploadRefusalText(err) ?? t("pipe.uploadFailed"))
    }
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
        {t("cfgext.ytThumbnail")}
      </Label>
      {value && (
        <div className="flex items-center gap-2">
          <CachedImage src={value} alt="" className="aspect-video w-28 rounded-md object-cover" />
          <button type="button" disabled={isUploading} className="text-xs underline" onClick={() => onChange(undefined)}>
            {t("common.remove")}
          </button>
        </div>
      )}
      <input
        id={id}
        type="file"
        accept="image/*"
        aria-describedby={`${id}-hint`}
        disabled={isUploading}
        className="block w-full cursor-pointer text-xs file:me-2 file:rounded file:bg-muted file:px-2 file:py-1"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void attach(file)
        }}
      />
      <UploadStatus uploadId={trackedId} compact />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("cfgext.ytThumbnailHint")}</p>
      {storageExceeded.exceeded ? (
        <Suspense fallback={null}>
          <StorageExceededModal open onClose={clearStorageExceeded} usedBytes={storageExceeded.usedBytes}
            quotaBytes={storageExceeded.quotaBytes} tier={storageExceeded.tier} />
        </Suspense>
      ) : error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
