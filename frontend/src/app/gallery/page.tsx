import { useState, useEffect, useCallback, useRef, useMemo } from "react"
import { hasAdmin } from "@/lib/edition"
import { Link, useLocation } from "react-router-dom"
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Maximize2, Minimize2, X, Image as ImageIcon, Video, Music, Loader2, Copy, Check, Flag, Trash2, Heart } from "lucide-react"
import { NodaroLogo } from "@/components/nodaro-logo"
import { cn } from "@/lib/utils"
import { isStoredVideoAddress, videoDownloadHref } from "@/lib/video-result-download"
import { CachedImage } from "@/components/ui/cached-image"
import { WaveformAudioPlayer } from "@/components/audio-player"
import { ThemeToggle } from "@/components/theme-toggle"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { useGalleryInfinite, useGalleryFavorites, useToggleFavoriteMutation, useReportGalleryItemMutation, useDeleteGalleryItemMutation } from "@/hooks/queries/use-gallery-queries"
import { useBackToClose } from "@/hooks/use-back-to-close"
import { useVirtualGrid, rowItems, GRID_BREAKPOINTS } from "@/hooks/use-virtual-grid"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import type { GalleryItem } from "@/hooks/queries/use-gallery-queries"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { GalleryGridCard } from "@/components/gallery/gallery-grid-card"
import { TypeBadge, formatGalleryDate } from "@/components/gallery/gallery-media"
import { PreviewBadge } from "@/components/render/preview-badge"
import { GallerySelectButton, GallerySelectionBar } from "@/components/gallery/gallery-admin-bar"
import { GalleryBlockCreatorButton } from "@/components/gallery/gallery-block-creator-button"
import { SkipToContent } from "@/components/layout/skip-to-content"
import { useDocumentTitle } from "@/components/layout/page-title"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

type FilterType = "all" | "image" | "video" | "audio"

const FILTERS: readonly { readonly value: FilterType; readonly labelKey: MessageKey; readonly icon: React.ComponentType<{ className?: string }> | null }[] = [
  { value: "all", labelKey: "common.all", icon: null },
  { value: "image", labelKey: "assetlib.tabImages", icon: ImageIcon },
  { value: "video", labelKey: "assetlib.tabVideos", icon: Video },
  { value: "audio", labelKey: "assetlib.tabAudio", icon: Music },
]

const REPORT_REASONS = [
  { value: "inappropriate", labelKey: "gallery.reasonInappropriate" },
  { value: "copyright", labelKey: "gallery.reasonCopyright" },
  { value: "spam", labelKey: "gallery.reasonSpam" },
  { value: "other", labelKey: "cat.other" },
] as const

function CopyPromptButton({ prompt }: { readonly prompt: string }) {
  const [copied, setCopied] = useState(false)
  const t = useT()

  async function handleCopy() {
    await navigator.clipboard.writeText(prompt)
    setCopied(true)
    toast.success(tx("gallery.promptCopied"))
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <button
      onClick={handleCopy}
      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-green-500" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {copied ? t("common.copied") : t("gallery.copyPrompt")}
    </button>
  )
}

export default function GalleryPage() {
  const { user, isAdmin } = useAuth()
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const location = useLocation()
  const isEmbedded = location.pathname.startsWith("/_")
  // Inside the dashboard (/_gallery) the layout names the page and skips to it.
  useDocumentTitle(isEmbedded ? null : t("gallery.title"))
  const [filter, setFilter] = useState<FilterType>("all")
  const [myItemsOnly, setMyItemsOnly] = useState(() => {
    try { return localStorage.getItem("gallery:myItemsOnly") === "true" } catch { return false }
  })
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  // Admin selection mode: cards are picked, not opened, and the bar acts on them.
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set())

  const toggleMyItems = useCallback((checked: boolean) => {
    setMyItemsOnly(checked)
    try { localStorage.setItem("gallery:myItemsOnly", String(checked)) } catch { /* noop */ }
  }, [])

  const toggleFavorites = useCallback((checked: boolean) => {
    setFavoritesOnly(checked)
  }, [])

  // React Query hooks
  const { data, isLoading: loading, isFetchingNextPage: loadingMore, hasNextPage: hasMore, fetchNextPage } = useGalleryInfinite(
    filter,
    (myItemsOnly || favoritesOnly) && user?.id ? user.id : undefined,
    favoritesOnly,
    // An admin sees the effect of a removal or a block at once.
    { fresh: isAdmin },
  )
  const { data: favoriteIds } = useGalleryFavorites(user?.id)
  const favoritesSet = useMemo(() => new Set(favoriteIds ?? []), [favoriteIds])
  const favoriteMutation = useToggleFavoriteMutation(user?.id)
  const reportMutation = useReportGalleryItemMutation()
  const deleteMutation = useDeleteGalleryItemMutation()

  // Derive flat items list from infinite query pages (memoized so the grid
  // doesn't reconcile every card on unrelated re-renders)
  const items: readonly GalleryItem[] = useMemo(
    () => data?.pages.flatMap((p) => p.data) ?? [],
    [data],
  )
  const totalCount = data?.pages[0]?.totalCount ?? items.length

  // A page can come back empty while older items remain (everything in it was
  // hidden by the gallery's moderation). The grid asks for more only once it
  // shows a row, so ask here until something shows or the list ends.
  const emptyButMore = !loading && items.length === 0 && !!hasMore
  useEffect(() => {
    if (emptyButMore && !loadingMore) void fetchNextPage()
  }, [emptyButMore, loadingMore, fetchNextPage])

  const selectedItem = selectedIndex !== null ? items[selectedIndex] ?? null : null

  const toggleSelecting = useCallback(() => {
    setSelecting((on) => !on)
    setSelectedIds(new Set())
  }, [])
  const toggleSelected = useCallback((item: GalleryItem) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(item.id)) next.delete(item.id)
      else next.add(item.id)
      return next
    })
  }, [])
  const selectAllShown = useCallback(() => setSelectedIds(new Set(items.map((item) => item.id))), [items])
  const clearSelection = useCallback(() => setSelectedIds(new Set()), [])
  // A different list is a different selection.
  useEffect(() => {
    setSelectedIds(new Set())
  }, [filter, myItemsOnly, favoritesOnly])

  // Mobile back button closes modal instead of navigating away
  const closeModal = useCallback(() => setSelectedIndex(null), [])
  useBackToClose(selectedIndex !== null, closeModal)

  // Report dialog state
  const [reportItem, setReportItem] = useState<GalleryItem | null>(null)
  const [reportReason, setReportReason] = useState<string>("inappropriate")
  const [reportDetails, setReportDetails] = useState("")

  // Admin delete confirm state
  const [deleteItem, setDeleteItem] = useState<GalleryItem | null>(null)

  // Row-virtualize the (window-scrolled, unbounded) grid. Replaces the old
  // IntersectionObserver sentinel — the hook auto-fetches the next page when the
  // last rendered row nears the end. The flat `items` array stays complete (no
  // maxPages), so lightbox indexing into items[i] is unaffected.
  const {
    gridRef,
    virtualRows,
    totalSize,
    columns,
    scrollMargin,
    gridTemplateColumns,
  } = useVirtualGrid({
    itemCount: items.length,
    breakpoints: GRID_BREAKPOINTS.gallery,
    // aspect-square tiles, no info section below the tile → row height ≈ width.
    squareTiles: true,
    estimateRowHeight: 240,
    gap: 16, // gap-4
    overscan: 3,
    fetchNextPage,
    hasNextPage: hasMore,
    isFetchingNextPage: loadingMore,
  })

  async function handleReport() {
    if (!reportItem) return
    try {
      await reportMutation.mutateAsync({
        jobId: reportItem.id,
        reason: reportReason,
        details: reportDetails || undefined,
      })
      toast.success(tx("gallery.reportSubmitted"))
      setReportItem(null)
      setReportDetails("")
      setReportReason("inappropriate")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tx("gallery.reportFailed"), ...walletOfferToastArgs(err))
    }
  }

  async function handleAdminDelete() {
    if (!deleteItem || !user?.id) return
    try {
      await deleteMutation.mutateAsync({ itemId: deleteItem.id, userId: user.id })
      toast.success(tx("gallery.itemRemoved"))
      setDeleteItem(null)
      setSelectedIndex(null)
    } catch {
      toast.error(tx("gallery.removeFailed"))
    }
  }

  // Track when user tried to advance past loaded items
  const wantsNextRef = useRef(false)

  // Auto-fetch next page when previewing near the end of loaded items
  useEffect(() => {
    if (selectedIndex !== null && selectedIndex >= items.length - 3 && hasMore && !loadingMore) {
      fetchNextPage()
    }
  }, [selectedIndex, items.length, hasMore, loadingMore, fetchNextPage])

  // Auto-advance once new items load after user tried to go next at boundary
  useEffect(() => {
    if (wantsNextRef.current && selectedIndex !== null && selectedIndex < items.length - 1) {
      wantsNextRef.current = false
      setSelectedIndex((i) => (i !== null ? i + 1 : i))
    }
  }, [items.length, selectedIndex])

  // Lightbox navigation
  const goToPrev = useCallback(() => {
    setSelectedIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev))
  }, [])

  const goToNext = useCallback(() => {
    setSelectedIndex((prev) => {
      if (prev === null) return prev
      if (prev < items.length - 1) return prev + 1
      // At the end of loaded items but more exist — trigger fetch
      if (hasMore) {
        wantsNextRef.current = true
        fetchNextPage()
      }
      return prev
    })
  }, [items.length, hasMore, fetchNextPage])

  // Download handler (backend proxy streams with Content-Disposition: attachment)
  // A video: its kept original when it has one (lib/video-result-download.ts), the same stream.
  const handleDownload = useCallback(() => {
    if (!selectedItem) return
    const href = selectedItem.type === "video" && isStoredVideoAddress(selectedItem.outputUrl)
      ? videoDownloadHref(selectedItem.outputUrl)
      : `/v1/download?url=${encodeURIComponent(selectedItem.outputUrl)}`
    window.open(href, "_blank")
  }, [selectedItem])

  // Fullscreen (separate overlay div, completely independent of Dialog)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // Touch swipe for mobile navigation
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  // Keyboard navigation: arrows for gallery, ESC exits fullscreen
  useEffect(() => {
    if (selectedIndex === null) return

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "ArrowLeft") {
        e.preventDefault()
        goToPrev()
      } else if (e.key === "ArrowRight") {
        e.preventDefault()
        goToNext()
      } else if (e.key === "Escape" && isFullscreen) {
        e.preventDefault()
        e.stopPropagation()
        setIsFullscreen(false)
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [selectedIndex, goToPrev, goToNext, isFullscreen])

  function handleTouchStart(e: React.TouchEvent) {
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (!touchStartRef.current) return
    const deltaX = e.changedTouches[0].clientX - touchStartRef.current.x
    const deltaY = e.changedTouches[0].clientY - touchStartRef.current.y
    touchStartRef.current = null
    if (Math.abs(deltaX) > 50 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
      if (deltaX > 0) goToPrev()
      else goToNext()
    }
  }

  const handleToggleFavorite = useCallback(async (item: GalleryItem, e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (!user) {
      toast.error(tx("gallery.signInToFavorite"))
      return
    }
    try {
      const result = await favoriteMutation.mutateAsync({ jobId: item.id })
      toast.success(result.favorited ? tx("gallery.addedToFavorites") : tx("gallery.removedFromFavorites"))
    } catch {
      toast.error(tx("gallery.favoriteFailed"))
    }
  }, [user, favoriteMutation])

  const openReportDialog = useCallback((item: GalleryItem, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setReportItem(item)
    setReportReason("inappropriate")
    setReportDetails("")
  }, [])

  const openDeleteDialog = useCallback((item: GalleryItem, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setDeleteItem(item)
  }, [])

  // Stable selection callback for memoized grid cards
  const handleSelectIndex = useCallback((index: number) => {
    setSelectedIndex(index)
  }, [])

  return (
    <div className="min-h-screen bg-background">
      {!isEmbedded && <SkipToContent />}
      {/* Header — hidden when rendered inside DashboardLayout (/_gallery) */}
      {!isEmbedded && (
        <header className="border-b border-zinc-200 dark:border-zinc-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between">
            <Link
              to="/projects"
              className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className={cn("h-4 w-4", isRtl && "rotate-180")} />
              {t("gallery.backToApp")}
            </Link>
            <Link to="/" className="flex items-center">
              <NodaroLogo size="md" />
            </Link>
            <ThemeToggle />
          </div>
        </header>
      )}

      {/* Hero */}
      <main id={isEmbedded ? undefined : "main"} tabIndex={isEmbedded ? undefined : -1} className="outline-none">
      <section className="py-12 text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          {t("gallery.title")}
        </h1>
        <p className="mt-3 text-muted-foreground max-w-xl mx-auto">
          {t("gallery.subtitle")}
        </p>
      </section>

      {/* Filter Tabs */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-center gap-3">
        <div className="flex items-center gap-1 rounded-full border border-zinc-200 dark:border-zinc-800 p-1 bg-card w-fit">
          {FILTERS.map(({ value, labelKey, icon: Icon }) => (
            <button
              key={value}
              className={cn(
                "rounded-full px-4 py-1.5 text-sm font-medium transition-colors flex items-center gap-1.5",
                filter === value
                  ? "bg-cta text-white"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setFilter(value)}
            >
              {Icon && <Icon className="h-3.5 w-3.5" />}
              {t(labelKey)}
            </button>
          ))}
        </div>
        {user && (
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch id="my-items" checked={myItemsOnly} onCheckedChange={toggleMyItems} />
              <Label htmlFor="my-items" className="text-sm text-muted-foreground cursor-pointer select-none">
                {t("gallery.myItems")}
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="favorites" checked={favoritesOnly} onCheckedChange={toggleFavorites} />
              <Label htmlFor="favorites" className="text-sm text-muted-foreground cursor-pointer select-none flex items-center gap-1">
                <Heart className="h-3.5 w-3.5" />
                {t("explore.favorites")}
              </Label>
            </div>
          </div>
        )}
        {isAdmin && <GallerySelectButton selecting={selecting} onToggle={toggleSelecting} />}
      </div>

      {/* Gallery Grid */}
      <section className={cn("max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8", selecting && "pb-28")}>
        {loading || emptyButMore ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-24 text-muted-foreground">
            <p className="text-lg">{t("gallery.noItemsYet")}</p>
            <p className="text-sm mt-1">{t("gallery.beFirst")}</p>
          </div>
        ) : (
          <>
            {/* Windowed grid: only rows in (viewport + overscan) are mounted.
                Container height = totalSize so the scrollbar reflects the full
                list; each row is absolutely positioned at its virtual offset. */}
            <div ref={gridRef} style={{ height: totalSize, position: "relative" }}>
              {virtualRows.map((virtualRow) => (
                <div
                  key={virtualRow.key}
                  className="absolute top-0 start-0 w-full"
                  style={{
                    transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                    display: "grid",
                    gridTemplateColumns,
                    gap: 16,
                  }}
                >
                  {rowItems(items, virtualRow.index, columns).map(({ item, index }) => (
                    <GalleryGridCard
                      key={`${item.id}-${index}`}
                      item={item}
                      index={index}
                      isFavorited={favoritesSet.has(item.id)}
                      showFavorite={!!user}
                      isAdmin={isAdmin}
                      selecting={selecting}
                      selected={selectedIds.has(item.id)}
                      onSelect={handleSelectIndex}
                      onToggleSelected={toggleSelected}
                      onToggleFavorite={handleToggleFavorite}
                      onReport={openReportDialog}
                      onDelete={openDeleteDialog}
                    />
                  ))}
                </div>
              ))}
            </div>

            {/* Loading indicator while fetching the next page */}
            {loadingMore && (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            )}

            {!hasMore && items.length > 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">
                {t("gallery.reachedEnd")}
              </p>
            )}
          </>
        )}
      </section>

      {/* Preview Dialog — windowed card on desktop, or full-viewport when
          isFullscreen. The Dialog stays mounted across the fullscreen toggle so
          the SAME media element keeps playing (no restart) — only its size changes. */}
      <Dialog open={selectedIndex !== null} onOpenChange={(open) => { if (!open) { setIsFullscreen(false); setSelectedIndex(null) } }}>
        <DialogContent
          showCloseButton={false}
          className={cn(
            "p-0 overflow-hidden gap-0 top-0 start-0 translate-x-0 translate-y-0 max-w-full h-[100dvh] w-full rounded-none border-0",
            !isFullscreen && "sm:top-[50%] sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-w-3xl sm:h-auto sm:rounded-lg sm:border",
          )}
        >
          <DialogTitle className="sr-only">{t("common.preview")}</DialogTitle>
          {selectedItem && selectedIndex !== null && (
            <div className="flex flex-col h-full sm:h-auto">
              {/* Media section with swipe support */}
              <div
                className={cn(
                  "relative bg-black flex items-center justify-center flex-1 min-h-0",
                  !isFullscreen && "sm:flex-none sm:min-h-[300px] sm:max-h-[70vh]",
                )}
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
              >
                {selectedItem.type === "image" ? (
                  <CachedImage src={selectedItem.outputUrl} alt="" className="max-w-full max-h-full object-contain" />
                ) : selectedItem.type === "video" ? (
                  // eslint-disable-next-line jsx-a11y/media-has-caption -- a video a user generated and shared to the gallery; no captions exist for it
                  <video key={selectedItem.id} src={selectedItem.outputUrl} controls autoPlay playsInline className="max-w-full max-h-full" />
                ) : (
                  <div className="p-8 w-full">
                    <WaveformAudioPlayer key={selectedItem.id} url={selectedItem.outputUrl} variant="full" autoPlay className="w-full" />
                  </div>
                )}

                {/* Left/Right arrows — fixed to viewport center on mobile, absolute to media center on desktop */}
                {selectedIndex > 0 && (
                  <button onClick={goToPrev} className="fixed sm:absolute start-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 hover:bg-black/70 p-2.5 transition-colors z-20 sm:z-10" aria-label={t("common.previous")}>
                    <ChevronLeft className={cn("h-6 w-6 text-white", isRtl && "rotate-180")} />
                  </button>
                )}
                {selectedIndex < totalCount - 1 && (
                  <button onClick={goToNext} className="fixed sm:absolute end-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 hover:bg-black/70 p-2.5 transition-colors z-20 sm:z-10" aria-label={t("common.next")}>
                    <ChevronRight className={cn("h-6 w-6 text-white", isRtl && "rotate-180")} />
                  </button>
                )}

                {/* Top-right buttons: download, fullscreen, close */}
                <div className="absolute top-2 end-2 flex gap-2 z-10">
                  <button onClick={handleDownload} className="rounded-full bg-black/50 hover:bg-black/70 p-2 transition-colors" aria-label={t("common.download")}>
                    <Download className="h-4 w-4 text-white" />
                  </button>
                  <button onClick={() => setIsFullscreen((v) => !v)} className="rounded-full bg-black/50 hover:bg-black/70 p-2 transition-colors" aria-label={isFullscreen ? t("common.exitFullscreen") : t("common.fullscreen")}>
                    {isFullscreen ? <Minimize2 className="h-4 w-4 text-white" /> : <Maximize2 className="h-4 w-4 text-white" />}
                  </button>
                  <button onClick={() => { setIsFullscreen(false); setSelectedIndex(null) }} className="rounded-full bg-black/50 hover:bg-black/70 p-2 transition-colors" aria-label={t("common.close")}>
                    <X className="h-4 w-4 text-white" />
                  </button>
                </div>

                {/* Position indicator */}
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs text-white/80 font-medium z-10">
                  {selectedIndex + 1} / {totalCount}
                </span>
              </div>

              {/* Info section (hidden in fullscreen) — scrollable on mobile, static on desktop */}
              {!isFullscreen && (
              <div className="flex-shrink-0 max-h-[40dvh] sm:max-h-none overflow-y-auto p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TypeBadge type={selectedItem.type} />
                    {selectedItem.preview && <PreviewBadge />}
                    {selectedItem.model && (
                      <span className="text-xs text-muted-foreground bg-zinc-100 dark:bg-zinc-800 rounded px-2 py-0.5">
                        {selectedItem.model}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {user && (
                      <button
                        onClick={() => handleToggleFavorite(selectedItem)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                          favoritesSet.has(selectedItem.id)
                            ? "border-[#ff0073] text-primary-ink hover:bg-[#ff0073]/10"
                            : "border-zinc-200 dark:border-zinc-700 text-muted-foreground hover:text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800",
                        )}
                        title={favoritesSet.has(selectedItem.id) ? t("templates.unfavorite") : t("templates.favorite")}
                      >
                        <Heart className={cn("h-3.5 w-3.5", favoritesSet.has(selectedItem.id) && "fill-current")} />
                        <span className="hidden sm:inline">{favoritesSet.has(selectedItem.id) ? t("gallery.favorited") : t("preview.favorite")}</span>
                      </button>
                    )}
                    <button
                      onClick={() => openReportDialog(selectedItem)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                      title={t("gallery.report")}
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t("gallery.report")}</span>
                    </button>
                    {isAdmin && (
                      <button
                        onClick={() => openDeleteDialog(selectedItem)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-300 dark:border-red-800 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                        title={t("gallery.removeFromGallery")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">{t("common.remove")}</span>
                      </button>
                    )}
                    {isAdmin && hasAdmin() && <GalleryBlockCreatorButton item={selectedItem} onBlocked={closeModal} />}
                    <span className="text-xs text-muted-foreground">
                      {formatGalleryDate(selectedItem.createdAt)}
                    </span>
                  </div>
                </div>

                {selectedItem.prompt && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                        {t("node.prompt")}
                      </span>
                      <CopyPromptButton prompt={selectedItem.prompt} />
                    </div>
                    <p className="text-sm text-foreground leading-relaxed bg-zinc-50 dark:bg-zinc-900 rounded-md p-3 border border-zinc-200 dark:border-zinc-800">
                      {selectedItem.prompt}
                    </p>
                  </div>
                )}
              </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {isAdmin && selecting && (
        <GallerySelectionBar
          selectedIds={selectedIds}
          shownCount={items.length}
          canBlock={hasAdmin()}
          onSelectAllShown={selectAllShown}
          onClear={clearSelection}
          onDone={clearSelection}
        />
      )}

      {/* Report Dialog */}
      <Dialog open={reportItem !== null} onOpenChange={(open) => !open && setReportItem(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>{t("gallery.reportContent")}</DialogTitle>
          {reportItem && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {t("gallery.reportWhy")}
              </p>

              <div className="space-y-2">
                {REPORT_REASONS.map(({ value, labelKey }) => (
                  <label
                    key={value}
                    className={cn(
                      "flex items-center gap-3 rounded-lg border px-4 py-3 cursor-pointer transition-colors",
                      reportReason === value
                        ? "border-[#ff0073] bg-[#ff0073]/5"
                        : "border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900",
                    )}
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      value={value}
                      checked={reportReason === value}
                      onChange={() => setReportReason(value)}
                      className="accent-[#ff0073]"
                    />
                    <span className="text-sm">{t(labelKey)}</span>
                  </label>
                ))}
              </div>

              <textarea
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder={t("gallery.reportDetailsPlaceholder")}
                maxLength={1000}
                rows={3}
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[#ff0073]/30 resize-none"
              />

              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReportItem(null)}
                  disabled={reportMutation.isPending}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  size="sm"
                  onClick={handleReport}
                  disabled={reportMutation.isPending}
                  className="bg-cta hover:bg-cta-hover text-white"
                >
                  {reportMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    t("gallery.submitReport")
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Admin Delete Confirmation Dialog */}
      <Dialog open={deleteItem !== null} onOpenChange={(open) => !open && setDeleteItem(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogTitle>{t("gallery.removeFromGalleryTitle")}</DialogTitle>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t("gallery.removeDesc")}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeleteItem(null)}
                disabled={deleteMutation.isPending}
              >
                {t("common.cancel")}
              </Button>
              <Button
                size="sm"
                onClick={handleAdminDelete}
                disabled={deleteMutation.isPending}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                {deleteMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  t("common.remove")
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      </main>
    </div>
  )
}
