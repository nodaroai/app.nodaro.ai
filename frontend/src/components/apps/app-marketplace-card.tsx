import { CoverButton } from "@/components/ui/cover-button"
import { Heart, Play, Sparkles } from "lucide-react"
import { CreditCost } from "@/components/ui/credit-cost"
import { PreviewVideo } from "@/components/ui/preview-video"
import { CachedImage } from "@/components/ui/cached-image"
import { useNavigate } from "react-router-dom"
import { cn } from "@/lib/utils"
import type { AppBrowseCard } from "@/lib/api"
import { OUTPUT_TYPE_COLORS, CATEGORY_COLORS, getCategoryLabelKey, outputTypeLabel } from "@/lib/app-categories"
import { useT } from "@/lib/i18n"

interface AppMarketplaceCardProps {
  app: AppBrowseCard
  isFavorited: boolean
  onToggleFavorite: (appId: string) => void
  videoAutoplay?: boolean
  onSelect?: (app: AppBrowseCard) => void
  /**
   * When provided, single click fires `onPreview` instead of `onSelect`/navigate;
   * `onDoubleClick` still fires `onSelect`. Used by the component marketplace to
   * open a preview modal on single click and add on double click.
   */
  onPreview?: (app: AppBrowseCard) => void
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

export function AppMarketplaceCard({ app, isFavorited, onToggleFavorite, videoAutoplay = true, onSelect, onPreview }: AppMarketplaceCardProps) {
  const t = useT()
  const navigate = useNavigate()
  const categoryLabelKey = getCategoryLabelKey(app.category)
  const categoryColor = CATEGORY_COLORS[app.category] ?? CATEGORY_COLORS.other

  return (
    <div
      role="presentation"
      className="group relative bg-card border border-border rounded-xl overflow-hidden hover:border-zinc-400 dark:hover:border-zinc-600 transition-all cursor-pointer"
      onClick={() => onPreview ? onPreview(app) : onSelect ? onSelect(app) : navigate(`/app/${app.slug}`)}
      onDoubleClick={() => { if (onPreview && onSelect) onSelect(app) }}
    >
      {/* Preview media (16:9) */}
      <div className="relative aspect-video bg-gradient-to-br from-zinc-100 to-zinc-200 dark:from-zinc-800 dark:to-zinc-900 overflow-hidden">
        {app.previewMediaUrl ? (
          app.previewMediaType === "video" ? (
            <PreviewVideo src={app.previewMediaUrl} autoplay={videoAutoplay} />
          ) : (
            <CachedImage
              src={app.previewMediaUrl}
              alt={app.name}
              className="w-full h-full object-cover"
              loading="lazy"
              thumbnail
            />
          )
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Sparkles className="h-8 w-8 text-zinc-300 dark:text-zinc-600" />
          </div>
        )}

        {/* RemX badge */}
        {app.supportsRemix && (
          <span className="absolute top-2 start-2 text-[11px] px-1.5 py-0.5 rounded bg-cta text-white font-medium">
            RemX
          </span>
        )}

      </div>

      {/* Default: name + description */}
      <div className="p-3">
        <h3 className="text-sm font-semibold text-foreground truncate">{app.name}</h3>
        {app.description && (
          <p dir="auto" className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{app.description}</p>
        )}
      </div>

      {/* Hover overlay */}
      <div className="absolute inset-0 bg-black/80 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col justify-end p-3 space-y-2">
        <h3 className="text-sm font-semibold text-white truncate">{app.name}</h3>

        {app.description && (
          <p dir="auto" className="text-xs text-white/70 line-clamp-2">{app.description}</p>
        )}

        {/* Category + output type badges */}
        <div className="flex items-center gap-1 flex-wrap">
          <span className={cn("text-[11px] px-1.5 py-0.5 rounded-full font-medium", categoryColor)}>
            {t(categoryLabelKey)}
          </span>
          {app.outputTypes.slice(0, 3).map((outType) => (
            <span
              key={outType}
              className={cn(
                "text-[11px] px-1.5 py-0.5 rounded-full border font-medium capitalize",
                OUTPUT_TYPE_COLORS[outType] ?? "bg-zinc-500/10 text-zinc-500 border-zinc-500/20",
              )}
            >
              {outputTypeLabel(outType, t)}
            </span>
          ))}
        </div>

        {/* Credits + runs */}
        <div className="flex items-center gap-3 text-xs text-white/70">
          <CreditCost credits={app.estimatedCredits} approx={app.estimatedCreditsIsEstimate === true} perMinute={app.perMinuteCredits} perItem={app.perItemCredits} upTo={{ credits: app.maxEstimatedCredits, perMinute: app.maxPerMinuteCredits, perItem: app.maxPerItemCredits }} icon="sm" />
          <span className="flex items-center gap-1">
            <Play className="h-3 w-3" />
            {formatCount(app.totalRunCount)}
          </span>
          {app.favoriteCount > 0 && (
            <span className="flex items-center gap-1">
              <Heart className="h-3 w-3" />
              {formatCount(app.favoriteCount)}
            </span>
          )}
        </div>

        {/* Creator */}
        {app.creatorDisplayName && (
          <p className="text-[11px] text-white/50 truncate">
            {t("preview.by", { name: app.creatorDisplayName })}
          </p>
        )}
      </div>

      {/* Favorite button — after overlay in DOM so it receives clicks on hover */}
      <button aria-label={t("templates.favorite")} aria-pressed={isFavorited}
        type="button"
        className="absolute top-2 end-2 z-10 p-1 rounded-full bg-black/40 hover:bg-black/60 transition-colors"
        onClick={(e) => {
          e.stopPropagation()
          onToggleFavorite(app.id)
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Heart
          className={cn(
            "h-4 w-4 transition-colors",
            isFavorited ? "fill-[#ff0073] text-primary-ink" : "text-white",
          )}
        />
      </button>
      <CoverButton label={t("common.open")} onActivate={() => onPreview ? onPreview(app) : onSelect ? onSelect(app) : navigate(`/app/${app.slug}`)} />
    </div>
  )
}

/** Skeleton card for loading state */
export function AppMarketplaceCardSkeleton() {
  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden animate-pulse">
      <div className="aspect-video bg-zinc-200 dark:bg-zinc-800" />
      <div className="p-3 space-y-2">
        <div className="h-4 bg-zinc-200 dark:bg-zinc-800 rounded w-3/4" />
        <div className="h-3 bg-zinc-200 dark:bg-zinc-800 rounded w-full" />
        <div className="flex gap-1">
          <div className="h-4 w-16 bg-zinc-200 dark:bg-zinc-800 rounded-full" />
          <div className="h-4 w-12 bg-zinc-200 dark:bg-zinc-800 rounded-full" />
        </div>
        <div className="h-3 bg-zinc-200 dark:bg-zinc-800 rounded w-1/2" />
      </div>
    </div>
  )
}
