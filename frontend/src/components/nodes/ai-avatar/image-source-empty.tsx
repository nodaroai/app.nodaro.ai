"use client"

// Empty state of the AI Avatar node in image-source mode: "START WITH AN
// IMAGE" — upload a portrait right on the card, wire one into the Image input,
// or paste a URL in the settings panel; plus the way back to a catalog avatar.

import { useT } from "@/lib/i18n"
import { useCallback, type ChangeEvent, type MouseEvent } from "react"
import { Upload, User } from "lucide-react"
import { cn } from "@/lib/utils"
import { useFileUpload } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { FIELD_SURFACE, GHOST_BUTTON, KICKER, PINK_LINK } from "./styles"
import { UPLOAD_FOCUS_RING, UPLOAD_INPUT, openPickerOnKey } from "./upload-input"

interface ImageSourceEmptyProps {
  /** The id the portrait's upload is tracked under (shown here with its progress, or its failure with Retry). */
  readonly uploadId: string
  readonly onUploaded: (url: string) => void
  /** Open the settings panel (URL field lives there). */
  readonly onOpenSettings: () => void
  /** Switch the node back to catalog-avatar mode. */
  readonly onUseCatalog: () => void
}

function stop(e: MouseEvent) {
  e.stopPropagation()
}

export function ImageSourceEmpty({ uploadId, onUploaded, onOpenSettings, onUseCatalog }: ImageSourceEmptyProps) {
  const t = useT()
  const { upload, isUploading, uploadError } = useFileUpload(uploadId)

  const handleFile = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      e.target.value = "" // re-selecting the same file must fire onChange again
      if (!file) return
      try {
        const result = await upload(file)
        onUploaded(result.url)
      } catch {
        // A cancel says nothing; a failure shows below (the status with Retry, or uploadError for a final one).
      }
    },
    [upload, onUploaded],
  )

  return (
    <div className="flex flex-col gap-3 h-full min-h-0 px-3.5 pt-3.5 pb-3" data-testid="ai-avatar-image-empty">
      <div className="flex items-center gap-2.5 shrink-0">
        <span className={KICKER}>{t("node.startWithAnImage")}</span>
        <span className="flex-1 h-px bg-border/60" />
        <button type="button" className={PINK_LINK} onClick={(e) => { stop(e); onOpenSettings() }}>
          {t("node.pasteAUrl")}
        </button>
      </div>

      {/* Keeps the label's clicks (and its file input's) from the node; `contents` draws no box of its own. */}
      <div role="presentation" className="contents" onClick={stop}>
        <label
          className={cn(
            "nodrag nopan flex-1 min-h-0 flex flex-col items-center justify-center gap-1.5 text-center px-6",
            FIELD_SURFACE, "border-dashed cursor-pointer transition-colors",
            "hover:border-[#ff0073]/60 hover:bg-muted/40", UPLOAD_FOCUS_RING,
            isUploading && "opacity-70 cursor-progress",
          )}
        >
          <Upload className="size-6 text-muted-foreground" />
          <span className="text-[12px] text-foreground/85">
            {isUploading ? t("pipe.uploading") : t("node.uploadAPortrait")}
          </span>
          <span className="text-[11px] text-muted-foreground leading-snug">
            {t("node.orWireImageIntoInput")}
          </span>
          {uploadError && (
            <span className="text-[11px] text-red-500 leading-snug" role="alert">{uploadError}</span>
          )}
          <input
            type="file"
            accept="image/*"
            className={UPLOAD_INPUT}
            disabled={isUploading}
            aria-label={t("node.uploadAPortrait")}
            onChange={handleFile}
            onKeyDown={openPickerOnKey}
          />
        </label>
      </div>

      {/* The upload's progress with Cancel, or its failure with Retry: outside the label, so its buttons never open the picker */}
      <UploadStatus uploadId={uploadId} compact className="shrink-0" />

      <div className="flex items-center gap-2.5 shrink-0">
        <span className="text-[11px] text-muted-foreground">{t("node.preferAReadyMadeAvatar")}</span>
        <button type="button" className={GHOST_BUTTON} onClick={(e) => { stop(e); onUseCatalog() }}>
          <User className="size-3 opacity-70" />
          {t("node.chooseAnAvatar")}
        </button>
      </div>
    </div>
  )
}
