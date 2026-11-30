import { CoverButton } from "@/components/ui/cover-button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useState, useMemo } from "react"
import { ImageIcon, VideoIcon, Music, FileText, Play, Settings } from "lucide-react"
import { CachedImage } from "@/components/ui/cached-image"
import { getOutputType } from "@/lib/presentation-utils"
import { CONFIG_INPUT_TYPES } from "../node-config-modal"
import { PlatformPreview, PLATFORM_COLORS } from "@/components/nodes/platform-preview"
import { PLATFORM_LABELS } from "@/lib/social-media-specs"
import { isVideoUrl } from "@/lib/media-type"
import { GlassCard, StatusBadge, type OutputStatus } from "../output-cards/shared"
import { WaveformBars } from "../input-cards/shared"
import { useT, type MessageKey } from "@/lib/i18n"
import { PreviewBadge } from "@/components/render/preview-badge"
import type { WorkflowNode } from "@/types/nodes"
import type { ViewProps } from "./types"

type Tab = "all" | "outputs" | "inputs"

const TABS: { key: Tab; labelKey: MessageKey }[] = [
  { key: "all", labelKey: "common.all" },
  { key: "inputs", labelKey: "preview.inputs" },
  { key: "outputs", labelKey: "preview.outputs" },
]

export function GalleryView({
  orderedInputNodes,
  orderedOutputNodes,
  getNodeStatus,
  getResult,
  getCardTitle,
  isPreview,
  onOpenMedia,
  onOpenConfig,
}: ViewProps) {
  const [activeTab, setActiveTab] = useState<Tab>("all")
  const [textPreview, setTextPreview] = useState<{ title: string; text: string } | null>(null)
  const t = useT()

  const outputItems = useMemo(() => {
    return orderedOutputNodes.map((node) => {
      const outputType = getOutputType(node.type)
      const status = getNodeStatus(node.id)
      const result = getResult(node.id)
      return { node, outputType, status, result, title: getCardTitle(node) }
    })
  }, [orderedOutputNodes, getNodeStatus, getResult, getCardTitle])

  const inputItems = useMemo(() => {
    return orderedInputNodes.map((node) => {
      const result = getResult(node.id)
      return { node, result, title: getCardTitle(node) }
    })
  }, [orderedInputNodes, getResult, getCardTitle])

  const showOutputs = activeTab === "all" || activeTab === "outputs"
  const showInputs = activeTab === "all" || activeTab === "inputs"

  return (
    <div className="flex-1 overflow-auto p-3 sm:p-6" style={{ paddingBottom: 'max(1rem, var(--safe-area-bottom))' }}>
      <div className="max-w-6xl mx-auto">
        {/* Tab toggle */}
        <div className="flex items-center justify-center mb-6">
          <div className="flex items-center gap-0.5 bg-muted/50 rounded-lg p-0.5">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeTab === tab.key
                    ? "bg-[#ff0073]/10 text-primary-ink"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {/* Inputs section */}
        {showInputs && (
          <>
            {activeTab === "all" && inputItems.length > 0 && (
              <h3 className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-3">{t("preview.inputs")}</h3>
            )}
            {inputItems.length === 0 && activeTab !== "all" ? (
              <div className="text-sm text-muted-foreground text-center py-16">{t("present.noInputsConfigured")}</div>
            ) : inputItems.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
                {inputItems.map(({ node, result, title }) => (
                  <GlassCard key={node.id}>
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-2 truncate">
                      {title}
                    </span>
                    <div className="flex items-center justify-center h-24 rounded-lg bg-muted/30 text-muted-foreground">
                      {result.url && isVideoUrl(result.url) ? (
                        <div role="presentation" className="relative w-full h-full cursor-pointer" onClick={() => onOpenMedia?.(node.id)}>
                          <video src={result.url} className="w-full h-full object-cover rounded-lg" muted playsInline />
                          <div className="absolute inset-0 flex items-center justify-center">
                            <div className="w-8 h-8 rounded-full bg-black/50 flex items-center justify-center">
                              <Play className="w-3.5 h-3.5 text-white ms-0.5" fill="white" />
                            </div>
                          </div>
                          <CoverButton label={t("common.preview")} onActivate={() => onOpenMedia?.(node.id)} />
                        </div>
                      ) : result.url ? (
                        <button type="button" onClick={() => onOpenMedia?.(node.id)} aria-label={t("common.preview")} className="block w-full h-full rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]">
                          <CachedImage
                            src={result.url}
                            alt=""
                            thumbnail
                            thumbnailWidth={320}
                            className="w-full h-full object-cover rounded-lg cursor-pointer"
                          />
                        </button>
                      ) : result.text ? (
                        <p className="text-xs px-2 line-clamp-4">{result.text}</p>
                      ) : (
                        <span className="text-xs">{t("present.inputLabel")}</span>
                      )}
                    </div>
                  </GlassCard>
                ))}
              </div>
            ) : null}
          </>
        )}

        {/* Outputs section */}
        {showOutputs && (
          <>
            {activeTab === "all" && outputItems.length > 0 && (
              <h3 className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-3">{t("preview.outputs")}</h3>
            )}
            {outputItems.length === 0 && activeTab !== "all" ? (
              <div className="text-sm text-muted-foreground text-center py-16">{t("present.noOutputsConfigured")}</div>
            ) : outputItems.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {outputItems.map(({ node, outputType, status, result, title }) => (
                  <GalleryCard
                    key={node.id}
                    node={node}
                    title={title}
                    outputType={outputType}
                    status={status}
                    url={result.url}
                    text={result.text}
                    preview={Boolean(result.url) && isPreview?.(node.id, result.url) === true}
                    onClickMedia={onOpenMedia}
                    onClickText={(text) => setTextPreview({ title, text })}
                    onOpenConfig={onOpenConfig}
                  />
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* Text preview dialog */}
      {/* A real dialog: Escape and its close button work, focus stays inside and returns on close. */}
      <Dialog open={textPreview !== null} onOpenChange={(open) => { if (!open) setTextPreview(null) }}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogTitle className="text-sm font-medium text-foreground">{textPreview?.title}</DialogTitle>
          <DialogDescription asChild>
            <p className="text-sm text-foreground/80 whitespace-pre-wrap leading-relaxed">{textPreview?.text}</p>
          </DialogDescription>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function GalleryCard({
  node,
  title,
  outputType,
  status,
  url,
  text,
  preview,
  onClickMedia,
  onClickText,
  onOpenConfig,
}: {
  node: WorkflowNode
  title: string
  outputType: string
  status: OutputStatus
  url?: string
  text?: string
  /** The take is a Preview (a render at proxy quality) — labelled so (F1). */
  preview?: boolean
  onClickMedia?: (nodeId: string) => void
  onClickText: (text: string) => void
  onOpenConfig?: (node: WorkflowNode) => void
}) {
  const isConfigType = !!(node.type && CONFIG_INPUT_TYPES.has(node.type))
  const t = useT()

  const handleClick = () => {
    if (isConfigType) {
      onOpenConfig?.(node)
      return
    }
    if ((outputType === "image" || outputType === "video" || outputType === "audio") && url) {
      onClickMedia?.(node.id)
    } else if (text) {
      onClickText(text)
    }
  }

  const hasContent = url || text || isConfigType

  return (
    <GlassCard className={hasContent ? "cursor-pointer hover:border-[#ff0073]/30 transition-colors" : ""}>
      <div className="flex items-center justify-between mb-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
          <span className="truncate">{title}</span>
          {preview && <PreviewBadge className="shrink-0" />}
        </span>
        <StatusBadge status={status} />
      </div>
      <div role="presentation" className="relative aspect-square rounded-lg overflow-hidden bg-muted/30 flex items-center justify-center" onClick={handleClick}>
        {status === "running" ? (
          <div className="w-6 h-6 border-2 border-[#ff0073]/40 border-t-[#ff0073] rounded-full animate-spin" />
        ) : node.type === "social-media-format" ? (
          (() => {
            const nodeData = node.data as Record<string, unknown>
            const platform = (nodeData.platform as string) ?? "instagram"
            return (
              <div className="flex flex-col items-center w-full h-full">
                <div className="flex items-center gap-1.5 py-1.5">
                  <span
                    className="text-[11px] px-1.5 py-0.5 rounded-full font-medium"
                    style={{
                      backgroundColor: (PLATFORM_COLORS[platform as keyof typeof PLATFORM_COLORS] ?? "#888") + "20",
                      color: PLATFORM_COLORS[platform as keyof typeof PLATFORM_COLORS] ?? "#888",
                    }}
                  >
                    {PLATFORM_LABELS[platform as keyof typeof PLATFORM_LABELS] ?? platform}
                  </span>
                </div>
                <div className="flex-1 flex items-center justify-center scale-[0.55] origin-center">
                  <PlatformPreview
                    platform={platform as "instagram"}
                    specKey={(nodeData.specKey as string) ?? ""}
                    mediaUrl={url}
                    isVideo={url ? isVideoUrl(url) : undefined}
                    caption={(nodeData.formattedText as string) ?? ""}
                    size="sm"
                  />
                </div>
              </div>
            )
          })()
        ) : outputType === "image" && url ? (
          <CachedImage src={url} alt={title} thumbnail thumbnailWidth={480} className="w-full h-full object-cover" />
        ) : outputType === "video" && url ? (
          <div className="relative w-full h-full">
            <video src={url} className="w-full h-full object-cover" muted playsInline />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center">
                <Play className="w-4 h-4 text-white ms-0.5" fill="white" />
              </div>
            </div>
          </div>
        ) : outputType === "audio" && url ? (
          <div className="flex flex-col items-center gap-2">
            <WaveformBars />
            <Music className="w-6 h-6 text-muted-foreground" />
          </div>
        ) : text ? (
          <p className="text-xs text-muted-foreground px-3 line-clamp-6 text-center">{text}</p>
        ) : isConfigType ? (
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <Settings className="w-8 h-8" />
            <span className="text-[11px]">{t("present.clickToEdit")}</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            {outputType === "image" ? <ImageIcon className="w-8 h-8" /> :
             outputType === "video" ? <VideoIcon className="w-8 h-8" /> :
             outputType === "audio" ? <Music className="w-8 h-8" /> :
             <FileText className="w-8 h-8" />}
            <span className="text-[11px]">
              {status === "failed" ? t("common.failed") : t("present.pending")}
            </span>
          </div>
        )}
        {hasContent && <CoverButton label={t("common.preview")} onActivate={handleClick} />}
      </div>
    </GlassCard>
  )
}
