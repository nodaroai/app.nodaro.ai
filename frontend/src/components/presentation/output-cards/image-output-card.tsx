import { CoverButton } from "@/components/ui/cover-button"
import { memo } from "react"
import { Download, Copy, ImageIcon } from "lucide-react"
import { CachedImage } from "@/components/ui/cached-image"
import { StatusBadge, GlassCard, GlassButton, ShimmerPlaceholder, copyUrl, downloadFile, UnhideBanner, resolveCardActions, type OutputStatus, type OutputCardActions } from "./shared"
import { ActionMenu } from "./action-menu"
import { ActionBar } from "./action-bar"
import { shareMedia } from "./share-utils"
import { ELEMENT_SIZES } from "@/lib/presentation-display"
import { imageDownloadExtension } from "@/lib/image"
import { useT } from "@/lib/i18n"

interface ImageOutputCardProps {
  label: string
  status: OutputStatus
  url?: string
  nodeId?: string
  onOpenMedia?: (nodeId: string) => void
  elementSize?: "sm" | "md" | "lg"
  actions?: OutputCardActions
  /** What a failed card says in place of "generation failed" (a deployment wallet's reason); absent: as before. */
  failedText?: string
}

const THUMBNAIL_WIDTHS: Record<string, number> = { sm: 480, md: 800, lg: 1200 }

function ImageOutputCardImpl({ label, status, url, nodeId, onOpenMedia, elementSize, actions, failedText }: ImageOutputCardProps) {
  const t = useT()
  const size = elementSize ?? "md"
  const maxHClass = ELEMENT_SIZES.imageOutput[size]
  const thumbWidth = THUMBNAIL_WIDTHS[size] ?? 800
  const bound = resolveCardActions(actions, nodeId, "image", url)
  const handleClick = () => {
    if (nodeId && onOpenMedia) onOpenMedia(nodeId)
  }

  return (
    <GlassCard>
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{label}</span>
        <StatusBadge status={status} />
      </div>

      {status === "running" || status === "waiting" ? (
        <ShimmerPlaceholder />
      ) : url ? (
        <>
          <div role="presentation" className="relative group rounded-lg overflow-hidden cursor-pointer" onClick={handleClick}>
            <CachedImage
              src={url}
              alt={label}
              className={`w-full ${maxHClass} object-contain rounded-lg`}
              thumbnail
              thumbnailWidth={thumbWidth}
            />
            {/* Toolbar — top-right, visible on hover/touch */}
            <div role="presentation" className="media-overlay-controls absolute top-2 end-2 hidden md:flex gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity duration-200" onClick={(e) => e.stopPropagation()}>
              <GlassButton /* download-site: an image result */ onClick={() => downloadFile(url, `${label.replace(/\s+/g, "-").toLowerCase()}.${imageDownloadExtension(url)}`)} title={t("common.download")}>
                <Download className="w-3.5 h-3.5" />
              </GlassButton>
              <GlassButton onClick={() => copyUrl(url)} title={t("cfgshared.copyUrl")}>
                <Copy className="w-3.5 h-3.5" />
              </GlassButton>
              <ActionMenu
                mediaType="image"
                onShare={() => shareMedia({ url, title: label, type: "image" })}
                onEdit={bound.onEdit}
                onHide={bound.onHide}
              />
            </div>
            <CoverButton label={t("common.preview")} onActivate={handleClick} />
          </div>
          <ActionBar
            mediaType="image"
            url={url}
            label={label}
            onShare={() => shareMedia({ url, title: label, type: "image" })}
            onEdit={bound.onEdit}
            onHide={bound.onHide}
          />
          {bound.isRevealed && bound.onUnhide && (
            <UnhideBanner onUnhide={bound.onUnhide} />
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center h-32 sm:h-48 rounded-lg bg-muted/30 text-muted-foreground">
          <ImageIcon className="w-10 h-10 mb-2 animate-pulse" />
          <span className="text-xs">
            {status === "failed" ? (failedText ?? t("present.generationFailed")) : t("present.awaitingGeneration")}
          </span>
        </div>
      )}
    </GlassCard>
  )
}

export const ImageOutputCard = memo(ImageOutputCardImpl)
