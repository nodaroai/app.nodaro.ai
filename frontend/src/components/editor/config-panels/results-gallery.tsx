"use client"

import { useT, type MessageKey } from "@/lib/i18n"
import { useCallback, useEffect, useRef, useState } from "react"
import { Copy, Check, Download, ImageIcon, Play, Music } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CachedImage } from "@/components/ui/cached-image"
import { SaveToLibraryButton } from "@/components/editor/save-to-library-button"
import { downloadFile } from "@/components/presentation/output-cards/shared"
import { openVideoDownload } from "@/lib/video-result-download"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { PreviewBadge, isPreviewQuality } from "@/components/render/preview-badge"
import { restorePickedTakeTranscript } from "@/lib/apply-edl-take-transcript"
import { isRenderNodeType } from "@nodaro/shared/nodes"
import { cn } from "@/lib/utils"
import { JobConfigDisplay } from "./job-config-display"
import { ResultsGalleryNodeActions } from "./results-gallery-actions"
import { resultsGalleryPickPatch, resultsGalleryPickRefusal, resultsGalleryTakeMedium } from "./results-gallery-media"

const EXTENSION_MAP = { video: "mp4", audio: "mp3", image: "png" } as const

type GalleryResult = { url?: string; jobId?: string; quality?: unknown }

const NO_RESULTS: ReadonlyArray<GalleryResult> = []

/** A take is a Preview by its OWN stamped quality — never the node's Quality
 *  setting — and only on a render: another node's `quality` means something else. */
const isPreviewTake = (nodeType: string, r: GalleryResult | undefined): boolean =>
  isRenderNodeType(nodeType) && isPreviewQuality(r)

/** Why a take of the other medium cannot be picked, by that take's medium
 *  (one whole sentence per medium, so no locale splices in a noun). */
const PICK_REFUSAL: Readonly<Record<"video" | "audio", MessageKey>> = {
  audio: "cfgshared.applyEdlTakeIsAudio",
  video: "cfgshared.applyEdlTakeIsVideo",
}

interface ResultsGalleryProps {
  /** The node the gallery belongs to: a pick's late write (Apply EDL's
   *  Transcript, read back from the take's job) goes to it, not to whichever
   *  node is selected by then. */
  readonly nodeId: string | null
  readonly nodeType: string
  /** The node's data: its results, the selected one, and (for a node whose
   *  medium is a setting, like Apply EDL's `output`) what it produces. */
  readonly nodeData: Readonly<Record<string, unknown>>
  readonly onUpdate: (data: Record<string, unknown>) => void
}

export function ResultsGallery({
  nodeId,
  nodeType,
  nodeData,
  onUpdate,
}: ResultsGalleryProps) {
  const results = (nodeData.generatedResults as ReadonlyArray<GalleryResult> | undefined) ?? NO_RESULTS
  const activeIndex = (nodeData.activeResultIndex as number | undefined) ?? 0
  const t = useT()
  const setWorkflowThumbnail = useWorkflowStore((s) => s.setWorkflowThumbnail)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => { if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current) }
  }, [])

  const activeUrl = results[activeIndex]?.url
  const activeJobId = results[activeIndex]?.jobId

  const handleCopyUrl = useCallback((url: string, idx: number) => {
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    navigator.clipboard.writeText(url)
    setCopiedIdx(idx)
    copyTimeoutRef.current = setTimeout(() => setCopiedIdx(null), 2000)
  }, [])

  const handleSetActive = useCallback((idx: number) => {
    const result = results[idx]
    if (!result?.url) return
    // undefined: the pick is refused (its tile is disabled and says why).
    const patch = resultsGalleryPickPatch(nodeType, nodeData, result.url, idx)
    if (!patch) return
    onUpdate(patch)
    // A render: a take that kept no json output (Apply EDL's Transcript;
    // Speaker View's EDL or transcript) had the node's cleared by the pick;
    // read the take's own back from its job (once per pick, for all of them).
    if (isRenderNodeType(nodeType) && nodeId) void restorePickedTakeTranscript(nodeId, { ...result, url: result.url }, undefined, nodeType)
  }, [results, nodeId, nodeType, nodeData, onUpdate])

  if (results.length === 0 || !activeUrl) return null

  // Each result is shown as the medium of its own file: a node whose medium is a
  // setting (Apply EDL's Output) keeps results of both media across a change of
  // it, and one whose output follows its input (Social Media Format) makes both.
  const mediaType = resultsGalleryTakeMedium(nodeType, nodeData, activeUrl)
  const canSetThumbnail = mediaType !== "audio"

  return (
    <div className="rounded-xl border border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] p-3 shadow-sm">
      <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
        {t("cfgshared.latestResults")}
        {/* The take on show is a Preview: a private 720p cut (single takes have no tile). */}
        {isPreviewTake(nodeType, results[activeIndex]) && <PreviewBadge />}
      </div>

      {/* Thumbnail grid */}
      {results.length > 1 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {results.map((r, idx) => {
            if (!r.url) return null
            const tileMedium = resultsGalleryTakeMedium(nodeType, nodeData, r.url)
            const refusedMedium = resultsGalleryPickRefusal(nodeType, nodeData, r.url)
            const refusal = refusedMedium ? t(PICK_REFUSAL[refusedMedium]) : undefined
            const tilePreview = isPreviewTake(nodeType, r)
            const tileName = t("cfgshared.resultN", { n: idx + 1 })
            // A Preview is part of the NAME (a video or audio tile is only an
            // icon); so is the reason a tile cannot be picked, so assistive tech
            // hears why. aria-disabled (not `disabled`) keeps it focusable and
            // its tooltip reachable.
            const namedTile = tilePreview ? `${tileName}${t("common.fragmentGap")}${t("node.renderPreviewBadge")}` : tileName
            const accessibleName = refusal ? `${namedTile}${t("common.dashJoin")}${refusal}` : namedTile
            return (
              <button
                key={`${r.url}-${idx}`}
                type="button"
                // Video and audio tiles show only an icon, so the button names itself.
                aria-label={accessibleName}
                aria-disabled={refusal ? true : undefined}
                title={refusal}
                onClick={() => handleSetActive(idx)}
                className={cn(
                  "relative w-12 h-12 rounded-md overflow-hidden border-2 transition-colors",
                  idx === activeIndex
                    ? "border-[#ff0073]"
                    : refusal
                      ? "border-transparent"
                      : "border-transparent hover:border-gray-400 dark:hover:border-gray-500",
                  refusal && "opacity-40 cursor-not-allowed",
                )}
              >
                {tileMedium === "audio" ? (
                  <div className="w-full h-full flex items-center justify-center bg-gray-100 dark:bg-[#2D2D2D]">
                    <Music className="w-4 h-4 text-gray-400" />
                  </div>
                ) : tileMedium === "video" ? (
                  <div className="w-full h-full flex items-center justify-center bg-gray-100 dark:bg-[#2D2D2D]">
                    <Play className="w-4 h-4 text-gray-400" />
                  </div>
                ) : (
                  <CachedImage
                    src={r.url}
                    alt={t("cfgshared.resultN", { n: idx + 1 })}
                    className="w-full h-full object-cover"
                    thumbnail
                    thumbnailWidth={96}
                  />
                )}
                {tilePreview && (
                  <PreviewBadge className="absolute inset-x-0 bottom-0 justify-center rounded-none bg-amber-500/90 px-0 py-px text-[11px] text-black dark:text-black" />
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* Active result actions */}
      <div className="flex flex-col gap-1.5">
        {/* Copy URL + Download row */}
        <div className="flex gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 text-xs"
            onClick={() => handleCopyUrl(activeUrl, activeIndex)}
          >
            {copiedIdx === activeIndex ? (
              <Check className="w-3 h-3 me-1.5 text-green-500" />
            ) : (
              <Copy className="w-3 h-3 me-1.5" />
            )}
            {copiedIdx === activeIndex ? t("apiTok.copied") : t("cfgshared.copyUrl")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 text-xs"
            onClick={() => {
              const asBefore = () => downloadFile(activeUrl, `${nodeType}-result.${EXTENSION_MAP[mediaType]}`)
              if (mediaType === "video") openVideoDownload(activeUrl, asBefore)
              else asBefore()
            }}
          >
            <Download className="w-3 h-3 me-1.5" />
            {t("cfgshared.download")}
          </Button>
        </div>

        {/* Save to Library */}
        <SaveToLibraryButton url={activeUrl} type={mediaType} compact={false} className="w-full" />

        {/* What this node type adds for the result on show (a Voice Design node's Save voice) */}
        <ResultsGalleryNodeActions nodeId={nodeId} nodeType={nodeType} />

        {/* Set as Thumbnail */}
        {canSetThumbnail && (
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => void setWorkflowThumbnail(activeUrl)}
          >
            <ImageIcon className="w-3.5 h-3.5 me-2" />
            {t("cfgshared.setAsThumbnail")}
          </Button>
        )}

        {/* Config used to produce this result */}
        {activeJobId && (
          <details className="mt-1 rounded-md border border-gray-200 dark:border-[#2D2D2D] overflow-hidden group">
            <summary className="text-xs px-3 py-1.5 cursor-pointer select-none text-gray-600 dark:text-[#94A3B8] bg-gray-50 dark:bg-[#181818] hover:bg-gray-100 dark:hover:bg-[#2D2D2D]">
              {t("cfgshared.configUsed")}
            </summary>
            <JobConfigDisplay jobId={activeJobId} />
          </details>
        )}
      </div>
    </div>
  )
}
