import { CoverButton } from "@/components/ui/cover-button"
import { CachedImage } from "@/components/ui/cached-image"
import { useT } from "@/lib/i18n"
import { IterationProgress, type GalleryOutputProps } from "./shared"

interface ImageGridOutputProps extends GalleryOutputProps {
  columns?: number
}

export function ImageGridOutput({
  results,
  status,
  iterationTotal,
  iterationCompleted,
  onOpenMedia,
  columns,
}: ImageGridOutputProps) {
  const t = useT()
  return (
    <div>
      <IterationProgress status={status} iterationTotal={iterationTotal} iterationCompleted={iterationCompleted} />
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns ?? 3}, 1fr)` }}>
        {results.filter(Boolean).map((url, i) => (
          <div role="presentation"
            key={i}
            className="aspect-square rounded-md overflow-hidden cursor-pointer relative group"
            onClick={() => onOpenMedia?.(url)}
          >
            <CachedImage
              src={url}
              alt={t("present.resultN", { n: i + 1 })}
              className="w-full h-full object-cover"
              thumbnail
              thumbnailWidth={240}
            />
            <div className="absolute bottom-0 start-0 end-0 px-1.5 py-0.5 bg-gradient-to-t from-black/50 text-white text-[11px]">
              #{i + 1}
            </div>
            <CoverButton label={t("common.preview")} onActivate={() => onOpenMedia?.(url)} />
          </div>
        ))}
      </div>
    </div>
  )
}
