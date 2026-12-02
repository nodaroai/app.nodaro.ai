import { imageDownloadExtension } from "@/lib/image"
import { CoverButton } from "@/components/ui/cover-button"
import { X, Download, Copy } from "lucide-react"
import { CachedImage } from "@/components/ui/cached-image"
import { MediaEditorModal } from "@/components/editor/media-editor"
import { GlassCard, GlassButton, copyUrl, downloadFile } from "../output-cards/shared"
import { ActionMenu } from "../output-cards/action-menu"
import { ActionBar } from "../output-cards/action-bar"
import { shareMedia } from "../output-cards/share-utils"
import { useMediaUpload, FileDropZone, UrlInputRow } from "./shared"
import { useT } from "@/lib/i18n"

interface ImageUploadCardProps {
  label: string
  url?: string
  nodeId: string
  isFullscreen: boolean
  inputValues: Record<string, Record<string, unknown>>
  onUpdateInput: (nodeId: string, key: string, value: unknown) => void
  readOnly?: boolean
  onOpenMedia?: (nodeId: string) => void
  /** "composer" renders a compact thumbnail + drop button for the chat composer. */
  variant?: "composer"
}

export function ImageUploadCard({ label, url, nodeId, isFullscreen, inputValues, onUpdateInput, readOnly, onOpenMedia, variant }: ImageUploadCardProps) {
  const media = useMediaUpload({ mimePrefix: "image/", nodeId, isFullscreen, inputValues, onUpdateInput, url })
  const t = useT()

  const handleOpen = () => onOpenMedia?.(nodeId)

  if (variant === "composer") {
    return (
      <>
        <div className="flex flex-col gap-1">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground truncate">{label}</span>
          {media.effectiveUrl ? (
            <div className="relative w-fit">
              <button type="button" onClick={handleOpen} aria-label={t("common.preview")} className="block w-full h-full rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]">
                <CachedImage
                  src={media.effectiveUrl}
                  alt={label}
                  thumbnail
                  thumbnailWidth={128}
                  className="h-16 w-16 rounded-md object-cover bg-black/20 cursor-pointer"
                />
              </button>
              {!readOnly && (
                <button
                  type="button"
                  onClick={media.handleRemove}
                  aria-label={t("present.removeImage")}
                  className="absolute -end-1.5 -top-1.5 rounded-full bg-background p-0.5 text-muted-foreground ring-1 ring-border hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          ) : readOnly ? (
            <span className="text-xs text-muted-foreground">{t("present.noImage")}</span>
          ) : (
            <FileDropZone
              isDragOver={media.isDragOver}
              setIsDragOver={media.setIsDragOver}
              onDrop={media.handleDrop}
              onClick={() => media.fileInputRef.current?.click()}
              isUploading={media.isUploading}
              accept="image/*"
              fileInputRef={media.fileInputRef}
              onFileChange={media.handleFile}
              label={t("present.addImage")}
              height="h-16"
              onShowUrl={() => media.setShowUrlInput(true)}
            />
          )}
          {media.showUrlInput && !media.effectiveUrl && (
            <UrlInputRow urlValue={media.urlValue} onChange={media.setUrlValue} onSubmit={media.handleUrlSubmit} rights={media.rights} />
          )}
        </div>
        <MediaEditorModal editor={media.mediaEditor} />
      </>
    )
  }

  return (
    <>
      <GlassCard>
        <label className="block text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">
          {label}
        </label>

        {media.effectiveUrl ? (
          <>
            <div role="presentation" className="relative group rounded-lg overflow-hidden cursor-pointer" onClick={handleOpen}>
              <CachedImage
                src={media.effectiveUrl}
                alt={label}
                className="w-full max-h-[70vh] object-contain rounded-lg bg-black/20"
              />
              {/* Desktop toolbar — top-right, visible on hover */}
              <div role="presentation" className="media-overlay-controls absolute top-2 end-2 hidden md:flex gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity duration-200" onClick={(e) => e.stopPropagation()}>
                <GlassButton /* download-site: an image result */ onClick={() => downloadFile(media.effectiveUrl!, `${label.replace(/\s+/g, "-").toLowerCase()}.${imageDownloadExtension(media.effectiveUrl)}`)} title={t("common.download")}>
                  <Download className="w-3.5 h-3.5" />
                </GlassButton>
                <GlassButton onClick={() => copyUrl(media.effectiveUrl!)} title={t("cfgshared.copyUrl")}>
                  <Copy className="w-3.5 h-3.5" />
                </GlassButton>
                {!readOnly && (
                  <GlassButton onClick={media.handleRemove} title={t("common.remove")}>
                    <X className="w-3.5 h-3.5" />
                  </GlassButton>
                )}
                <ActionMenu
                  mediaType="image"
                  onShare={() => shareMedia({ url: media.effectiveUrl!, title: label, type: "image" })}
                />
              </div>
              <CoverButton label={t("common.preview")} onActivate={handleOpen} />
            </div>
            {/* Mobile action bar */}
            <ActionBar
              mediaType="image"
              url={media.effectiveUrl}
              label={label}
              onShare={() => shareMedia({ url: media.effectiveUrl!, title: label, type: "image" })}
            />
          </>
        ) : readOnly ? (
          <div className="flex items-center justify-center h-32 bg-muted/30 rounded-lg border border-border text-sm text-muted-foreground">
            {t("present.noImage")}
          </div>
        ) : (
          <FileDropZone
            isDragOver={media.isDragOver}
            setIsDragOver={media.setIsDragOver}
            onDrop={media.handleDrop}
            onClick={() => media.fileInputRef.current?.click()}
            isUploading={media.isUploading}
            accept="image/*"
            fileInputRef={media.fileInputRef}
            onFileChange={media.handleFile}
            label={t("present.dropImageOrClick")}
            onShowUrl={() => media.setShowUrlInput(true)}
          />
        )}

        {media.showUrlInput && !media.effectiveUrl && (
          <UrlInputRow
            urlValue={media.urlValue}
            onChange={media.setUrlValue}
            onSubmit={media.handleUrlSubmit}
            rights={media.rights}
          />
        )}
      </GlassCard>
      <MediaEditorModal editor={media.mediaEditor} />
    </>
  )
}
