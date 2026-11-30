"use client"

import { CoverButton } from "@/components/ui/cover-button"
import { useState, useEffect, useRef, useCallback, memo } from "react"
import {
  Search,
  Image as ImageIcon,
  Video,
  Music,
  BookmarkMinus,
  Download,
  Loader2,
  FileQuestion,
  Globe,
  Plus,
} from "lucide-react"
import { toast } from "sonner"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { PreviewBadge, isPreviewQuality, qualityOf } from "@/components/render/preview-badge"
import { useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/hooks/use-auth"
import {
  useLibraryInfinite,
  useRemoveLibraryAssetMutation,
} from "@/hooks/queries/use-assets-queries"
import {
  promoteToLibrary,
  demoteFromLibrary,
  type LibraryAsset,
} from "@/lib/api"
import { queryKeys } from "@/lib/query-keys"
import { cn } from "@/lib/utils"
import { openVideoDownload } from "@/lib/video-result-download"
import { CachedImage } from "@/components/ui/cached-image"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { useVirtualGrid, rowItems, GRID_BREAKPOINTS } from "@/hooks/use-virtual-grid"
import { uiLocale } from "@/lib/i18n/format"

// ============================================================
// Types
// ============================================================

type FilterType = "all" | "image" | "video" | "audio"

const FILTER_OPTIONS: ReadonlyArray<{ value: FilterType; labelKey: MessageKey }> = [
  { value: "all", labelKey: "assetlib.tabAll" },
  { value: "image", labelKey: "assetlib.tabImages" },
  { value: "video", labelKey: "assetlib.tabVideos" },
  { value: "audio", labelKey: "assetlib.tabAudio" },
]

export interface LibraryMediaBrowserProps {
  /** When provided, each card shows an "add to canvas" affordance. */
  readonly onAddToCanvas?: (asset: LibraryAsset) => void
  /** Focus the search box on mount (modal use-case). */
  readonly autoFocusSearch?: boolean
  /** Extra content rendered at the right of the footer (e.g. a shortcut hint). */
  readonly footerHint?: React.ReactNode
  readonly className?: string
  /** Controlled type filter. When set, the host owns the type selection and the
   *  internal type pills are not used. */
  readonly type?: FilterType
  /** Controlled search string supplied by the host (overrides the internal box). */
  readonly search?: string
  /** Hide the internal chrome (search box, type pills, footer) so the host can
   *  provide its own — used when embedded in the My Library tabs. */
  readonly hideChrome?: boolean
  /** Show ALL of the user's assets (everything they own) rather than only the
   *  curated "saved to library + shared" subset. */
  readonly owned?: boolean
}

// ============================================================
// Helpers
// ============================================================

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString(uiLocale(), {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function typeBadgeColor(type: string): string {
  switch (type) {
    case "image":
      return "bg-blue-500/20 text-blue-400"
    case "video":
      return "bg-purple-500/20 text-purple-400"
    case "audio":
      return "bg-amber-500/20 text-amber-400"
    default:
      return "bg-gray-500/20 text-gray-400"
  }
}

function typeIcon(type: string) {
  switch (type) {
    case "image":
      return <ImageIcon className="w-5 h-5 text-blue-400" />
    case "video":
      return <Video className="w-5 h-5 text-purple-400" />
    case "audio":
      return <Music className="w-5 h-5 text-amber-400" />
    default:
      return <FileQuestion className="w-5 h-5 text-gray-400" />
  }
}

// ============================================================
// Browser — the user's media (images / videos / audio). Owns search, type
// filter, pagination and per-asset actions, but each can be controlled by the
// host: the Media Library modal uses the internal chrome, while the My Library
// Images/Videos/Audio tabs pass `hideChrome` + controlled `type`/`search`.
// ============================================================

export function LibraryMediaBrowser({
  onAddToCanvas,
  autoFocusSearch,
  footerHint,
  className,
  type: controlledType,
  search: controlledSearch,
  hideChrome,
  owned,
}: LibraryMediaBrowserProps) {
  const t = useT()
  const { user, isAdmin } = useAuth()
  const queryClient = useQueryClient()
  const [filterType, setFilterType] = useState<FilterType>("all")
  const [searchText, setSearchText] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [previewAsset, setPreviewAsset] = useState<LibraryAsset | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Type/search can be controlled by the host (My Library tabs) or owned
  // internally (Media Library modal).
  const resolvedType = controlledType ?? filterType
  const effectiveType = resolvedType !== "all" ? resolvedType : undefined
  const searchSource = controlledSearch !== undefined ? controlledSearch : searchText

  const {
    data,
    isLoading: loading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage: loadingMore,
  } = useLibraryInfinite({
    userId: user?.id,
    type: effectiveType,
    search: debouncedSearch || undefined,
    owned,
    limit: 40,
  })

  const assets = data?.pages.flatMap((p) => p.data) ?? []
  const removeMutation = useRemoveLibraryAssetMutation()

  // Debounce the active search source (host-controlled or internal)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchSource), 300)
    return () => clearTimeout(timer)
  }, [searchSource])

  // Focus search on mount (opt-in)
  useEffect(() => {
    if (autoFocusSearch) {
      setTimeout(() => searchRef.current?.focus(), 100)
    }
  }, [autoFocusSearch])

  // Stable handlers so the memoized AssetCard only re-renders when its own
  // props (selection / delete-confirm state) change, not on every parent render.
  const handleRemove = useCallback(async (asset: LibraryAsset) => {
    if (!user?.id) return
    setDeletingId(asset.id)
    try {
      await removeMutation.mutateAsync({ assetId: asset.id, userId: user.id })
      setConfirmDeleteId(null)
    } catch {
      toast.error(tx("assetlib.removeFailed"))
    } finally {
      setDeletingId(null)
    }
  }, [user?.id, removeMutation])

  const handleDownload = useCallback((asset: LibraryAsset) => {
    const asBefore = () => {
      const a = document.createElement("a")
      a.href = asset.url
      a.download = asset.filename
      a.target = "_blank"
      a.rel = "noopener noreferrer"
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    }
    // A video item: the original kept beside it when its job names one (lib/video-result-download.ts).
    if (asset.type === "video") openVideoDownload(asset.url, asBefore)
    else asBefore()
  }, [])

  const handlePromote = useCallback(async (asset: LibraryAsset) => {
    if (!user?.id) return
    try {
      await promoteToLibrary(asset.id, user.id)
      queryClient.invalidateQueries({ queryKey: queryKeys.library.all })
    } catch {
      toast.error(tx("assetlib.saveFailed"))
    }
  }, [user?.id, queryClient])

  const handleDemote = useCallback(async (asset: LibraryAsset) => {
    if (!user?.id) return
    try {
      await demoteFromLibrary(asset.id, user.id)
      queryClient.invalidateQueries({ queryKey: queryKeys.library.all })
    } catch {
      toast.error(tx("assetlib.removeFailed"))
    }
  }, [user?.id, queryClient])

  const handleConfirmDelete = useCallback((asset: LibraryAsset) => {
    setConfirmDeleteId(asset.id)
  }, [])

  const handleCancelDelete = useCallback(() => {
    setConfirmDeleteId(null)
  }, [])

  const handlePreview = useCallback((asset: LibraryAsset) => {
    setPreviewAsset(asset)
  }, [])

  // Row-virtualize the modal grid. Unlike gallery/library this scrolls an inner
  // `overflow-y-auto` container (not the window), so the virtualizer is driven
  // by `scrollElementRef`. The flat `assets` array stays complete.
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const {
    gridRef,
    virtualRows,
    totalSize,
    columns,
    scrollMargin,
    gridTemplateColumns,
  } = useVirtualGrid({
    itemCount: assets.length,
    breakpoints: GRID_BREAKPOINTS.mediaLibrary,
    // aspect-square thumbnail + small info section below.
    squareTiles: true,
    extraRowHeight: 56,
    estimateRowHeight: 220,
    gap: 12, // gap-3
    overscan: 3,
    scrollElementRef: scrollRef,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage: loadingMore,
  })

  return (
    <div className={cn("flex flex-col min-h-0 flex-1", className)}>
      {/* Search + Filters — hidden when the host (My Library tabs) drives type/search */}
      {!hideChrome && (
      <div className="px-5 py-3 border-b border-border space-y-3">
        <div className="relative">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            ref={searchRef}
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            aria-label={t("assetlib.searchFiles")}
            placeholder={t("assetlib.searchByFilename")}
            className="w-full ps-9 pe-3 py-2 text-sm bg-muted/30 border border-border rounded-lg outline-none focus:border-[#ff0073]/50 transition-colors placeholder:text-muted-foreground/40"
          />
        </div>

        <div className="flex gap-1.5">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setFilterType(opt.value)}
              className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                filterType === opt.value
                  ? "bg-cta text-white"
                  : "bg-muted/50 text-muted-foreground hover:bg-muted"
              }`}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Content — inner scroll container drives the row virtualizer */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-5">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("assetlib.loading")}</p>
          </div>
        ) : assets.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <FileQuestion className="w-10 h-10 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("lib.noFiles")}</p>
            <p className="text-xs text-muted-foreground">
              {t("assetlib.uploadHint")}
            </p>
          </div>
        ) : (
          <>
            {/* Windowed grid: only rows in (viewport + overscan) are mounted. */}
            <div ref={gridRef} style={{ height: totalSize, position: "relative" }}>
              {virtualRows.map((virtualRow) => (
                <div
                  key={virtualRow.key}
                  className="absolute top-0 start-0 w-full"
                  style={{
                    transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                    display: "grid",
                    gridTemplateColumns,
                    gap: 12,
                  }}
                >
                  {rowItems(assets, virtualRow.index, columns).map(({ item: asset }) => (
                    <AssetCard
                      key={asset.id}
                      asset={asset}
                      isAdmin={isAdmin}
                      isDeleting={deletingId === asset.id}
                      isConfirmingDelete={confirmDeleteId === asset.id}
                      onDelete={handleRemove}
                      onConfirmDelete={handleConfirmDelete}
                      onCancelDelete={handleCancelDelete}
                      onDownload={handleDownload}
                      onAddToCanvas={onAddToCanvas}
                      onPromote={handlePromote}
                      onDemote={handleDemote}
                      onPreview={handlePreview}
                    />
                  ))}
                </div>
              ))}
            </div>

            {/* Auto-fetch handles loading the next page; the button stays as a
                manual fallback. */}
            {hasNextPage && (
              <div className="flex justify-center mt-4">
                <button
                  type="button"
                  onClick={() => fetchNextPage()}
                  disabled={loadingMore}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-muted/50 hover:bg-muted text-muted-foreground transition-colors disabled:opacity-50"
                >
                  {loadingMore ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      {t("common.loading")}
                    </span>
                  ) : (
                    t("lib.loadMore")
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer — only with internal chrome */}
      {!hideChrome && (
      <div className="px-5 py-3 border-t border-border flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {assets.length === 1 ? t("assetlib.fileCountOne", { n: assets.length }) : t("assetlib.fileCount", { n: assets.length })}
        </p>
        {footerHint}
      </div>
      )}

      {previewAsset && (previewAsset.type === "image" || previewAsset.type === "video" || previewAsset.type === "audio") && (
        <MediaPreviewModal
          isOpen={Boolean(previewAsset)}
          onClose={() => setPreviewAsset(null)}
          type={previewAsset.type as "image" | "video" | "audio"}
          url={previewAsset.url}
          quality={qualityOf(previewAsset.metadata)}
        />
      )}
    </div>
  )
}

// ============================================================
// Asset Card
// ============================================================

interface AssetCardProps {
  asset: LibraryAsset
  isAdmin: boolean
  isDeleting: boolean
  isConfirmingDelete: boolean
  onDelete: (asset: LibraryAsset) => void
  onConfirmDelete: (asset: LibraryAsset) => void
  onCancelDelete: () => void
  onDownload: (asset: LibraryAsset) => void
  onAddToCanvas?: (asset: LibraryAsset) => void
  onPromote: (asset: LibraryAsset) => void
  onDemote: (asset: LibraryAsset) => void
  onPreview: (asset: LibraryAsset) => void
}

// Memoized so toggling one card's selection / delete-confirm state re-renders
// only that card, not every card in the (windowed) grid. Pairs with the stable
// asset-parameterized callbacks from LibraryMediaBrowser.
const AssetCard = memo(function AssetCard({
  asset,
  isAdmin,
  isDeleting,
  isConfirmingDelete,
  onDelete,
  onConfirmDelete,
  onCancelDelete,
  onDownload,
  onAddToCanvas,
  onPromote,
  onDemote,
  onPreview,
}: AssetCardProps) {
  const t = useT()
  return (
    <div className="group relative rounded-lg border border-border bg-muted/20 overflow-hidden hover:border-[#ff0073]/30 transition-colors">
      {/* Thumbnail area */}
      <div
        role="presentation"
        className="aspect-square bg-muted/30 flex items-center justify-center relative overflow-hidden cursor-pointer"
        onClick={(e) => {
          e.stopPropagation()
          if ((asset.type === "image" || asset.type === "video") && asset.url) {
            onPreview(asset)
          }
        }}
      >
        {asset.type === "image" && asset.thumbnailUrl ? (
          <CachedImage
            src={asset.thumbnailUrl}
            alt={asset.filename}
            className="w-full h-full object-cover"
            thumbnail
            thumbnailWidth={320}
          />
        ) : asset.type === "image" && asset.url ? (
          <CachedImage
            src={asset.url}
            alt={asset.filename}
            className="w-full h-full object-cover"
            thumbnail
            thumbnailWidth={320}
          />
        ) : asset.type === "video" && asset.thumbnailUrl ? (
          <div className="relative w-full h-full">
            <CachedImage
              src={asset.thumbnailUrl}
              alt={asset.filename}
              className="w-full h-full object-cover"
              thumbnail
              thumbnailWidth={320}
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-8 h-8 rounded-full bg-black/50 flex items-center justify-center">
                <Video className="w-4 h-4 text-white" />
              </div>
            </div>
          </div>
        ) : asset.type === "video" && asset.url ? (
          <div className="relative w-full h-full">
            <video
              src={asset.url}
              preload="metadata"
              muted
              playsInline
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-8 h-8 rounded-full bg-black/50 flex items-center justify-center">
                <Video className="w-4 h-4 text-white" />
              </div>
            </div>
          </div>
        ) : (
          typeIcon(asset.type)
        )}

        {/* Type badge, and the Preview label of a render made at proxy quality (F1) */}
        <span className="absolute top-1.5 start-1.5 flex items-center gap-1">
          <span className={`px-1.5 py-0.5 text-[11px] font-medium rounded ${typeBadgeColor(asset.type)}`}>
            {asset.type}
          </span>
          {isPreviewQuality(asset.metadata) && <PreviewBadge />}
        </span>

        {/* Shared library badge */}
        {asset.isLibraryItem && (
          <span className="absolute top-1.5 end-1.5 px-1.5 py-0.5 text-[11px] font-medium rounded-full bg-[#ff0073]/20 text-primary-ink flex items-center gap-0.5">
            <Globe className="w-3 h-3" />
            {t("assetlib.sharedBadge")}
          </span>
        )}

        {/* Hover actions overlay */}
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
          {onAddToCanvas && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onAddToCanvas(asset)
              }}
              className="w-8 h-8 rounded-lg bg-cta hover:bg-cta flex items-center justify-center text-white transition-colors"
              title={t("assetlib.addToCanvasTitle")}
            >
              <Plus className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onDownload(asset)
            }}
            className="w-8 h-8 rounded-lg bg-white/20 hover:bg-white/30 flex items-center justify-center text-white transition-colors"
            title={t("common.download")}
          >
            <Download className="w-4 h-4" />
          </button>
          {isConfirmingDelete ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(asset)
                }}
                disabled={isDeleting}
                className="px-2 py-1 text-[11px] font-medium rounded bg-red-500 text-white hover:bg-red-600 transition-colors disabled:opacity-50"
              >
                {isDeleting ? <Loader2 className="w-3 h-3 animate-spin" /> : t("common.remove")}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onCancelDelete()
                }}
                className="px-2 py-1 text-[11px] font-medium rounded bg-white/20 text-white hover:bg-white/30 transition-colors"
              >
                {t("common.cancel")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onConfirmDelete(asset)
              }}
              className="w-8 h-8 rounded-lg bg-white/20 hover:bg-red-500/80 flex items-center justify-center text-white transition-colors"
              title={t("assetlib.removeFromLibrary")}
            >
              <BookmarkMinus className="w-4 h-4" />
            </button>
          )}
        </div>
        {(asset.type === "image" || asset.type === "video") && asset.url && (
          <CoverButton label={t("common.preview")} onActivate={() => onPreview(asset)} />
        )}
      </div>

      {/* Info */}
      <div className="px-2.5 py-2">
        <p className="text-xs text-foreground truncate" title={asset.filename}>
          {asset.filename}
        </p>
        <div className="flex items-center gap-2 mt-0.5">
          <span className="text-[11px] text-muted-foreground">
            {formatBytes(asset.sizeBytes)}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {formatDate(asset.createdAt)}
          </span>
        </div>

        {/* Admin: Promote / Demote */}
        {isAdmin && (
          <div className="mt-1.5">
            {asset.isLibraryItem ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onDemote(asset)
                }}
                className="w-full px-2 py-1 text-[11px] font-medium rounded bg-muted/50 hover:bg-muted text-muted-foreground flex items-center justify-center gap-1 transition-colors"
              >
                <Globe className="w-3 h-3" />
                {t("assetlib.removeFromShared")}
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onPromote(asset)
                }}
                className="w-full px-2 py-1 text-[11px] font-medium rounded bg-[#ff0073]/10 hover:bg-[#ff0073]/20 text-primary-ink flex items-center justify-center gap-1 transition-colors"
              >
                <Globe className="w-3 h-3" />
                {t("assetlib.addToSharedLibrary")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
})
