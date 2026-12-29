import { useOwnedClipDelivery } from "@/hooks/use-repaired-video"
import { CoverButton } from "@/components/ui/cover-button"
import { useCallback, useEffect, useMemo, useState, memo } from "react"
import { hasCredits } from "@/lib/edition"
import { surfaceBillingSelfServe } from "@/lib/surface-selectors"
import { Link } from "react-router-dom"
import {
  HardDrive,
  Trash2,
  Loader2,
  ImageIcon,
  Film,
  Box,
  Download,
  Music,
  Play,
  ArrowUpRight,
  FolderOpen,
  CheckSquare,
  Square,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import {
  useLibraryInfinite,
  useDeleteLibraryAssetMutation,
} from "@/hooks/queries/use-assets-queries"
import { useStorageProfile } from "@/ee/hooks/queries/use-billing-queries"
import { CachedImage } from "@/components/ui/cached-image"
import { PreviewBadge, isPreviewQuality, qualityOf } from "@/components/render/preview-badge"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { useBackToClose } from "@/hooks/use-back-to-close"
import { useVirtualGrid, rowItems, GRID_BREAKPOINTS } from "@/hooks/use-virtual-grid"
import { useT } from "@/lib/i18n"
import type { LibraryAsset } from "@/lib/api"
import type { Model3dResult } from "@nodaro/shared/media"
import { model3dFileFacts } from "@/components/model3d/model3d-file-card"
import { isPreviewableAsset, libraryModel3d, nextPreviewableIndex } from "./library-model3d"
import { model3dDownloadLinkProps } from "@/components/model3d/model3d-download"
import { model3dPreviewOffer } from "@/components/model3d/model3d-preview"
import { Model3dPreviewDialog } from "@/components/model3d/model3d-preview-dialog"
import { uiLocale } from "@/lib/i18n/format"
import { useLibraryDeepLink } from "./use-library-deep-link"
import { walletOfferToastOptions } from "@/lib/wallet-refusal-copy"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString(uiLocale(), { month: "short", day: "numeric", year: "numeric" })
}

const TYPE_FILTERS = ["all", "image", "video", "audio", "model3d"] as const
type TypeFilter = (typeof TYPE_FILTERS)[number]

function TypeIcon({ type }: { type: string }) {
  if (type === "image") return <ImageIcon className="h-4 w-4 text-blue-400" />
  if (type === "video") return <Film className="h-4 w-4 text-purple-400" />
  if (type === "model3d") return <Box className="h-4 w-4 text-lime-500" />
  return <Music className="h-4 w-4 text-green-400" />
}

interface LibraryAssetCardProps {
  readonly asset: LibraryAsset
  readonly index: number
  readonly isSelected: boolean
  /** The file a `?job=` / `?asset=` link pointed at: marked, not selected. */
  readonly isHighlighted: boolean
  readonly onOpenPreview: (index: number) => void
  readonly onToggleSelect: (id: string) => void
  readonly onDelete: (id: string) => void
}

// Memoized so toggling one card's selection re-renders only that card, not the
// entire (non-virtualized, growing) "My Files" grid.
const LibraryAssetCard = memo(function LibraryAssetCard({
  asset,
  index,
  isSelected,
  isHighlighted,
  onOpenPreview,
  onToggleSelect,
  onDelete,
}: LibraryAssetCardProps) {
  const t = useT()
  // A 3D model is a file to download: it has no picture. A GLB a viewer may open has a rotatable preview, opened from its tile.
  const model = libraryModel3d(asset)
  const modelPreview = model !== null && model3dPreviewOffer(model) !== "none"
  const previewable = isPreviewableAsset(asset) || modelPreview
  return (
    <div
      data-asset-card
      aria-current={isHighlighted ? "true" : undefined}
      className={`group relative rounded-lg border transition-colors overflow-hidden ${
        isSelected
          ? "border-[#ff0073] bg-[#ff0073]/5"
          : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700"
      } ${isHighlighted ? "ring-2 ring-[#ff0073] ring-offset-2 ring-offset-background" : ""}`}
    >
      {/* Thumbnail / Preview */}
      <div
        role="presentation"
        className={`h-32 bg-muted/30 flex items-center justify-center relative ${previewable ? "cursor-pointer" : ""}`}
        onClick={() => previewable && asset.url && onOpenPreview(index)}
      >
        {model ? (
          <div className="flex flex-col items-center justify-center gap-1.5" data-testid="library-model3d">
            <Box className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
            <span className="text-[11px] text-muted-foreground tabular-nums">{model3dFileFacts({ ...model, bytes: undefined })}</span>
          </div>
        ) : asset.type === "image" && asset.url ? (
          <CachedImage
            src={asset.thumbnailUrl ?? asset.url}
            alt={asset.filename}
            className="w-full h-full object-cover"
            thumbnail
            thumbnailWidth={320}
          />
        ) : asset.type === "video" ? (
          asset.thumbnailUrl ? (
            <div className="relative w-full h-full">
              <CachedImage
                src={asset.thumbnailUrl}
                alt={asset.filename}
                className="w-full h-full object-cover"
                thumbnail
                thumbnailWidth={320}
              />
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="rounded-full bg-black/50 p-2">
                  <Play className="h-5 w-5 text-white" fill="white" />
                </div>
              </div>
            </div>
          ) : (
            <div className="relative flex items-center justify-center">
              <Film className="h-10 w-10 text-muted-foreground" />
              <div className="absolute inset-0 flex items-center justify-center">
                <Play className="h-4 w-4 text-muted-foreground" />
              </div>
            </div>
          )
        ) : (
          <div className="relative flex items-center justify-center">
            <Music className="h-10 w-10 text-muted-foreground" />
            <div className="absolute inset-0 flex items-center justify-center mt-6">
              <Play className="h-4 w-4 text-muted-foreground" />
            </div>
          </div>
        )}

        {/* Checkbox overlay */}
        <button aria-label={t("common.select")} aria-pressed={isSelected}
          type="button"
          className={`absolute top-2 start-2 transition-opacity ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
          onClick={(e) => {
            e.stopPropagation()
            onToggleSelect(asset.id)
          }}
        >
          {isSelected ? (
            <CheckSquare className="h-5 w-5 text-primary-ink" />
          ) : (
            <Square className="h-5 w-5 text-muted-foreground" />
          )}
        </button>
        {previewable && asset.url && <CoverButton label={modelPreview ? t("model3d.openPreview") : t("common.preview")} onActivate={() => onOpenPreview(index)} />}
      </div>

      {/* Info */}
      <div className="p-3 space-y-1.5">
        <p className="text-xs font-medium truncate" title={asset.filename}>
          {asset.filename || t("exec.untitled")}
        </p>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary" className="text-[11px] px-1.5 py-0 h-4 capitalize flex items-center gap-1">
              <TypeIcon type={asset.type} />
              {model ? t("lib.typeModel3d") : asset.type}
            </Badge>
            {/* A render made at proxy quality: a private 720p Preview (F1). */}
            {isPreviewQuality(asset.metadata) && <PreviewBadge />}
            {asset.sizeBytes > 0 && (
              <span className="text-[11px] text-muted-foreground">{formatBytes(asset.sizeBytes)}</span>
            )}
          </div>
          <span className="text-[11px] text-muted-foreground">{formatDate(asset.createdAt)}</span>
        </div>

        {/* Download (a 3D model has no preview to open it from) and Delete */}
        <div className={`flex items-center ${model ? "justify-between" : "justify-end opacity-0 group-hover:opacity-100 transition-opacity"}`}>
          {model && (
            // download-site: a 3D model file (or its ZIP package), through model3dDownloadLinkProps
            <a
              href={model3dDownloadLinkProps(model).href}
              download={model3dDownloadLinkProps(model).download}
              target={model3dDownloadLinkProps(model).target}
              rel={model3dDownloadLinkProps(model).rel}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-accent"
              onClick={(e) => e.stopPropagation()}
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              {t("common.download")}
            </a>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
            onClick={(e) => {
              e.stopPropagation()
              onDelete(asset.id)
            }}
          >
            <Trash2 className="h-3 w-3 me-1" />
            {t("lib.delete")}
          </Button>
        </div>
      </div>
    </div>
  )
})

export default function LibraryPage() {
  const t = useT()
  const { user } = useAuth()
  const [filter, setFilter] = useState<TypeFilter>("all")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [pendingScrollIndex, setPendingScrollIndex] = useState<number | null>(null)
  const closePreview = useCallback(() => setPreviewIndex(null), [])
  // The 3D model whose rotatable preview is open (a model never opens the media viewer).
  const [modelPreview, setModelPreview] = useState<Model3dResult | null>(null)
  const closeModelPreview = useCallback(() => setModelPreview(null), [])
  useBackToClose(previewIndex !== null, closePreview)

  // Storage profile (auto-refreshes after delete via query invalidation)
  const { data: storageData } = useStorageProfile(user?.id)
  const storageUsed = storageData?.storageUsed ?? 0
  const storageLimit = storageData?.storageLimit ?? 0
  // A deployment with a payer enforces no per-user ceiling: the limit is null,
  // and the summary shows the usage alone (useStorageProfile).
  const storageUncapped = storageData?.storageLimit === null

  // Infinite asset list (auto-refetches when filter changes via query key)
  const {
    data,
    status: listStatus,
    isLoading: loading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage: loadingMore,
  } = useLibraryInfinite({
    userId: user?.id,
    type: filter !== "all" ? filter : undefined,
    owned: true,
    limit: 40,
  })

  // Memoized so selection toggles don't re-derive the whole list and force the
  // (non-virtualized, growing) grid to reconcile every card.
  const assets: LibraryAsset[] = useMemo(
    () => data?.pages.flatMap((p) => p.data) ?? [],
    [data],
  )
  const totalCount = data?.pages[0]?.totalCount ?? assets.length
  const previewAsset = previewIndex !== null ? assets[previewIndex] ?? null : null
  // The preview steps over what has no preview (a 3D model file).
  const prevPreviewIndex = previewIndex !== null ? nextPreviewableIndex(assets, previewIndex, -1) : null
  const nextPreviewIndex = previewIndex !== null ? nextPreviewableIndex(assets, previewIndex, 1) : null
  const videoJobId = previewAsset?.type === "video" && previewAsset.metadata?.separateClipCount ? previewAsset.jobId : undefined
  const videoOutput = useOwnedClipDelivery(videoJobId ?? undefined)

  // Auto-fetch next page when previewing near the end of loaded items
  useEffect(() => {
    if (previewIndex !== null && previewIndex >= assets.length - 3 && hasNextPage && !loadingMore) {
      fetchNextPage()
    }
  }, [previewIndex, assets.length, hasNextPage, loadingMore, fetchNextPage])

  const handlePreviewPrev = useCallback(() => {
    setPreviewIndex((i) => (i === null ? i : nextPreviewableIndex(assets, i, -1) ?? i))
  }, [assets])

  const handlePreviewNext = useCallback(() => {
    // Up to the last loaded item that has a preview; the auto-fetch effect loads more.
    setPreviewIndex((i) => (i === null ? i : nextPreviewableIndex(assets, i, 1) ?? i))
  }, [assets])

  // Reset selection (and a link's mark) when filter changes
  useEffect(() => {
    setSelected(new Set())
    setHighlightedId(null)
    setPendingScrollIndex(null)
  }, [filter])

  const deleteMutation = useDeleteLibraryAssetMutation()

  const handleDelete = useCallback(async (assetId: string) => {
    if (!user?.id) return
    try {
      await deleteMutation.mutateAsync({ assetId, userId: user.id })
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(assetId)
        return next
      })
      toast.success(t("lib.fileDeleted"))
    } catch (err) {
      const description = err instanceof Error ? err.message : t("lib.unknownError")
      toast.error(t("lib.deleteFailed"), {
        description,
        ...walletOfferToastOptions(err, description),
      })
    }
  }, [user?.id, deleteMutation, t])

  const handleDeleteSelected = useCallback(async () => {
    if (!user?.id || selected.size === 0) return
    setDeleting(true)
    const ids = [...selected]
    let deletedCount = 0

    for (const id of ids) {
      try {
        await deleteMutation.mutateAsync({ assetId: id, userId: user.id })
        deletedCount++
      } catch {
        // continue deleting others
      }
    }

    setSelected(new Set())
    setDeleting(false)
    toast.success(t(deletedCount === 1 ? "lib.deletedFilesOne" : "lib.deletedFiles", { n: deletedCount }))
  }, [user?.id, selected, deleteMutation, t])

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleSelectAll = useCallback(() => {
    setSelected((prev) => (prev.size === assets.length ? new Set() : new Set(assets.map((a) => a.id))))
  }, [assets])

  // Stable preview-open callback for memoized cards
  const handleOpenPreview = useCallback((index: number) => {
    const asset = assets[index]
    if (!asset) return
    if (isPreviewableAsset(asset)) setPreviewIndex(index)
    // A 3D model opens its own rotatable preview, never the media viewer.
    else setModelPreview(libraryModel3d(asset))
  }, [assets])

  // Row-virtualize the (window-scrolled) "My Files" grid. The hook auto-fetches
  // the next page when the last rendered row nears the end, so the "Load More"
  // button below is kept only as a manual fallback. The flat `assets` array
  // stays complete — preview indexing into assets[i] is unaffected.
  const {
    gridRef,
    virtualRows,
    totalSize,
    columns,
    scrollMargin,
    gridTemplateColumns,
    scrollToRow,
  } = useVirtualGrid({
    itemCount: assets.length,
    breakpoints: GRID_BREAKPOINTS.library,
    // Fixed-height cards: h-32 thumbnail + info/actions section.
    estimateRowHeight: 224,
    gap: 12, // gap-3
    overscan: 3,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage: loadingMore,
  })

  // A `?job=` / `?asset=` link (what a client app sends its user to): mark the
  // file, bring its row into view and open its preview.
  const handleDeepLinkFound = useCallback((index: number, asset: LibraryAsset) => {
    setHighlightedId(asset.id)
    setPendingScrollIndex(index)
    setPreviewIndex(index)
  }, [])

  // Scrolled in an effect, not in the handler: on the render the first page
  // lands, the grid has not yet found its scroll container (the dashboard's
  // inner <main>), and a scroll issued then moves the window instead. The
  // effect re-issues it once `scrollToRow` is bound to the real scroller, and
  // once the grid's offset under the page header (`scrollMargin`) is measured —
  // a scroll issued before that lands off by the header's height.
  useEffect(() => {
    if (pendingScrollIndex === null) return
    scrollToRow(Math.floor(pendingScrollIndex / Math.max(1, columns)))
  }, [pendingScrollIndex, scrollToRow, columns, scrollMargin])

  // Once the preview is closed the person is browsing: stop holding the view.
  useEffect(() => {
    if (previewIndex === null) setPendingScrollIndex(null)
  }, [previewIndex])

  const deepLink = useLibraryDeepLink({
    assets,
    pageCount: data?.pages.length ?? 0,
    listStatus,
    hasNextPage: !!hasNextPage,
    isFetchingNextPage: loadingMore,
    fetchNextPage,
    onFound: handleDeepLinkFound,
  })
  const { cancel: cancelDeepLink } = deepLink

  // Changing the filter is the person choosing another view: a link still
  // being followed is dropped rather than opened on top of it.
  const changeFilter = useCallback((next: TypeFilter) => {
    cancelDeepLink()
    setFilter(next)
  }, [cancelDeepLink])

  const usagePercent = !storageUncapped && storageLimit > 0 ? Math.min(100, Math.round((storageUsed / storageLimit) * 100)) : 0

  const FILTER_LABELS: Record<string, string> = {
    all: t("lib.filterAll"),
    image: t("lib.filterImage"),
    video: t("lib.filterVideo"),
    audio: t("lib.filterAudio"),
    model3d: t("lib.filterModel3d"),
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FolderOpen className="h-6 w-6 text-primary-ink" />
          <h1 className="text-2xl font-bold">{t("lib.title")}</h1>
        </div>
      </div>

      {/* Storage Summary — quotas are a billing feature; without it the query
          never runs and this rendered "0 B / 0 B · 0% used", with an
          upgrade-for-more-space CTA one config change from surfacing
          (community grind, 2026-08-13). */}
      {hasCredits() && (
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-6 space-y-4">
        <div className="flex items-center gap-3">
          <HardDrive className="h-5 w-5 text-primary-ink" />
          <h2 className="text-lg font-semibold">{t("lib.storage")}</h2>
          <span className="text-sm text-muted-foreground ms-auto">
            {storageUncapped ? formatBytes(storageUsed) : `${formatBytes(storageUsed)} / ${formatBytes(storageLimit)}`}
          </span>
        </div>

        {!storageUncapped && (
        <div className="space-y-1.5">
          <div className="w-full h-2.5 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${usagePercent}%`,
                backgroundColor: usagePercent >= 90 ? "#ef4444" : usagePercent >= 70 ? "#f59e0b" : "#3b82f6",
              }}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("lib.used", { percent: usagePercent })}</span>
            <span>{t("lib.available", { size: formatBytes(Math.max(0, storageLimit - storageUsed)) })}</span>
          </div>
        </div>
        )}

        {usagePercent > 70 && (
          <div className="flex items-center justify-between p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
            <p className="text-sm text-amber-700 dark:text-amber-400">
              {usagePercent >= 90 ? t("lib.storageWarningFull") : t("lib.storageWarningLow")}
            </p>
            {/* A prepaid deployment has no self-serve pricing page to send users to. */}
            {surfaceBillingSelfServe() && (
              <Link to="/pricing">
                <Button size="sm" variant="outline" className="border-amber-500/30 text-amber-700 dark:text-amber-400">
                  <ArrowUpRight className="h-3 w-3 me-1" />
                  {t("lib.upgrade")}
                </Button>
              </Link>
            )}
          </div>
        )}
      </section>
      )}

      {/* Filter Tabs + Actions */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex gap-1 p-1 bg-muted rounded-lg">
          {TYPE_FILTERS.map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => changeFilter(type)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                filter === type
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {FILTER_LABELS[type]}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {deepLink.looking && (
            <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("lib.deepLinkLooking")}
            </span>
          )}
          {assets.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleSelectAll}
              className="text-xs"
            >
              {selected.size === assets.length ? t("lib.deselectAll") : t("lib.selectAll")}
            </Button>
          )}
          {selected.size > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={handleDeleteSelected}
              disabled={deleting}
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin me-1" />
              ) : (
                <Trash2 className="h-3.5 w-3.5 me-1" />
              )}
              {t("lib.deleteSelected", { n: selected.size })}
            </Button>
          )}
        </div>
      </div>

      {/* File Grid */}
      {loading ? (
        <div className="flex items-center justify-center h-48">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : assets.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 text-muted-foreground gap-2">
          <FolderOpen className="h-10 w-10 opacity-40" />
          <p className="text-sm">{t("lib.noFiles")}</p>
          {filter !== "all" && (
            <Button variant="ghost" size="sm" onClick={() => changeFilter("all")}>
              {t("lib.showAllTypes")}
            </Button>
          )}
        </div>
      ) : (
        // Windowed grid: only rows in (viewport + overscan) are mounted.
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
              {rowItems(assets, virtualRow.index, columns).map(({ item: asset, index: assetIndex }) => (
                <LibraryAssetCard
                  key={asset.id}
                  asset={asset}
                  index={assetIndex}
                  isSelected={selected.has(asset.id)}
                  isHighlighted={asset.id === highlightedId}
                  onOpenPreview={handleOpenPreview}
                  onToggleSelect={toggleSelect}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Load More */}
      {hasNextPage && !loading && (
        <div className="flex justify-center pt-2">
          <Button
            variant="outline"
            onClick={() => fetchNextPage()}
            disabled={loadingMore}
          >
            {loadingMore ? (
              <Loader2 className="h-4 w-4 animate-spin me-2" />
            ) : null}
            {t("lib.loadMore")}
          </Button>
        </div>
      )}

      <Model3dPreviewDialog model={modelPreview} onClose={closeModelPreview} />

      <MediaPreviewModal
        isOpen={previewAsset !== null && isPreviewableAsset(previewAsset)}
        onClose={closePreview}
        type={previewAsset && previewAsset.type !== "model3d" ? previewAsset.type : "image"}
        url={videoOutput?.videoUrl ?? previewAsset?.url ?? ""}
        clips={videoOutput?.unassembledClips}
        quality={qualityOf(previewAsset?.metadata)}
        currentIndex={previewIndex ?? 0}
        totalCount={totalCount}
        onPrev={prevPreviewIndex !== null ? handlePreviewPrev : undefined}
        onNext={nextPreviewIndex !== null || (previewIndex !== null && assets.length < totalCount) ? handlePreviewNext : undefined}
      />
    </div>
  )
}
