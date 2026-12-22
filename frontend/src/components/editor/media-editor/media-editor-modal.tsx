import { useMemo, useRef } from "react"
import { createPortal } from "react-dom"
import { X, Loader2 } from "lucide-react"
import { AspectRatioSelector } from "../config-panels/aspect-ratio-selector"
import { CropPanel } from "./crop-panel"
import { TrimPanel } from "./trim-panel"
import { FormatPanel } from "./format-panel"
import { ASPECT_RATIO_OPTIONS, type MediaEditorState } from "./utils"
import type { useMediaEditor } from "./use-media-editor"
import { useT } from "@/lib/i18n"
import { UploadStatus } from "@/components/upload/upload-status"

type MediaEditorReturn = ReturnType<typeof useMediaEditor>

interface MediaEditorModalProps {
  editor: MediaEditorReturn
}

export function MediaEditorModal({ editor }: MediaEditorModalProps) {
  const t = useT()
  const {
    isOpen,
    currentFile,
    currentIndex,
    totalFiles,
    editorState,
    setEditorState,
    isProcessing,
    isConverting,
    allSameType,
    handleUploadCurrent,
    handleApplyAll,
    handleCancel,
    handleReset,
    uploadId,
  } = editor

  const videoRef = useRef<HTMLVideoElement>(null)

  // Compute output info — must be before early return (Rules of Hooks)
  const outputInfo = useMemo(() => {
    if (!currentFile) return null
    const dw = editorState.displayWidth
    const dh = editorState.displayHeight
    const { crop } = editorState
    const nw = currentFile.naturalWidth
    const nh = currentFile.naturalHeight

    let outW = nw
    let outH = nh
    if (crop && dw > 0 && dh > 0) {
      const scaleX = nw / dw
      const scaleY = nh / dh
      outW = Math.round(crop.width * scaleX)
      outH = Math.round(crop.height * scaleY)
    }
    const isCropped = outW !== nw || outH !== nh

    const origExt = currentFile.file.name.split(".").pop()?.toLowerCase() ?? currentFile.file.type.split("/").pop() ?? "unknown"
    const outFormat = (editorState.format ?? origExt).toUpperCase()

    const trim = editorState.trim
    const origDuration = currentFile.duration
    const outDuration = trim ? trim.endTime - trim.startTime : origDuration
    const isTrimmed = trim && (trim.startTime > 0.05 || trim.endTime < origDuration - 0.05)

    const origSize = currentFile.file.size
    const pixelRatio = (outW * outH) / Math.max(nw * nh, 1)
    const durationRatio = origDuration > 0 ? outDuration / origDuration : 1
    const mt = currentFile.mediaType
    const estimatedSize = mt === "audio"
      ? Math.round(origSize * durationRatio)
      : Math.round(origSize * pixelRatio * durationRatio)

    return { outW, outH, outFormat, outDuration, isCropped, isTrimmed, origSize, estimatedSize, nw, nh, origDuration }
  }, [editorState, currentFile])

  if (!isOpen || !currentFile || !outputInfo) return null

  const { mediaType } = currentFile
  const isMultiFile = totalFiles > 1
  const isLastFile = currentIndex === totalFiles - 1

  const mediaUrl = currentFile.convertedUrl ?? currentFile.objectUrl

  const title =
    mediaType === "image"
      ? t("mediaed.adjustImage")
      : mediaType === "video"
        ? t("mediaed.adjustVideo")
        : t("mediaed.adjustAudio")

  const originalFormat =
    currentFile.file.name.split(".").pop()?.toLowerCase() ??
    currentFile.file.type.split("/").pop() ??
    "unknown"

  const updateState = (partial: Partial<MediaEditorState>) => {
    setEditorState((prev: MediaEditorState) => ({ ...prev, ...partial }))
  }

  // Build header info chips
  const headerChips: string[] = []
  if (mediaType === "image" || mediaType === "video") {
    headerChips.push(outputInfo.isCropped ? `${outputInfo.outW}x${outputInfo.outH}` : `${outputInfo.nw}x${outputInfo.nh}`)
  }
  if ((mediaType === "video" || mediaType === "audio") && outputInfo.origDuration > 0) {
    headerChips.push(formatDurationCompact(outputInfo.isTrimmed ? outputInfo.outDuration : outputInfo.origDuration))
  }
  headerChips.push(outputInfo.outFormat)
  if (outputInfo.isCropped || outputInfo.isTrimmed) {
    headerChips.push(`~${formatBytes(outputInfo.estimatedSize)}`)
  } else {
    headerChips.push(formatBytes(outputInfo.origSize))
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm">
      <div className="flex flex-col bg-[#0d0d0d] border border-white/10 rounded-2xl shadow-2xl max-h-[90vh] max-w-[90vw] w-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-3 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            {isMultiFile && (
              <span className="text-[11px] text-white/40 bg-white/8 px-2 py-0.5 rounded-full">
                {t("mediaed.fileIndex", { current: currentIndex + 1, total: totalFiles })}
              </span>
            )}
            {/* Output info chips */}
            <div className="flex items-center gap-1.5">
              {headerChips.map((chip, i) => (
                <span key={i} className="text-[11px] text-white/35 bg-white/5 px-2 py-0.5 rounded">
                  {chip}
                </span>
              ))}
            </div>
          </div>
          <button aria-label={t("common.close")}
            type="button"
            onClick={handleCancel}
            className="text-white/50 hover:text-white transition-colors p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 min-w-[320px]">
          {isConverting ? (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <Loader2 className="w-10 h-10 animate-spin text-primary-ink" />
              <span className="text-sm text-white/60">{t("mediaed.convertingVideo")}</span>
            </div>
          ) : (
            <div className="space-y-5">
              {(mediaType === "image" || mediaType === "video") && (
                <CropPanel
                  mediaUrl={mediaUrl}
                  mediaType={mediaType}
                  naturalWidth={currentFile.naturalWidth}
                  naturalHeight={currentFile.naturalHeight}
                  aspectRatio={editorState.aspectRatio}
                  crop={editorState.crop}
                  onCropChange={(crop) => updateState({ crop })}
                  onDisplaySizeChange={(w, h) => updateState({ displayWidth: w, displayHeight: h })}
                  onAspectRatioChange={(ratio) => updateState({ aspectRatio: ratio })}
                  videoRef={videoRef}
                />
              )}

              {(mediaType === "video" || mediaType === "audio") && currentFile.duration > 0 && (
                <TrimPanel
                  mediaUrl={mediaUrl}
                  mediaType={mediaType}
                  duration={currentFile.duration}
                  trim={editorState.trim ?? { startTime: 0, endTime: currentFile.duration }}
                  onTrimChange={(trim) => updateState({ trim })}
                  videoRef={videoRef}
                />
              )}

              {(mediaType === "image" || mediaType === "video") && (
                <div>
                  <div className="text-xs text-white/50 mb-2">{t("field.aspectRatio")}</div>
                  <AspectRatioSelector
                    options={ASPECT_RATIO_OPTIONS}
                    value={editorState.aspectRatio}
                    onValueChange={(v) => updateState({ aspectRatio: v })}
                  />
                </div>
              )}

              <FormatPanel
                mediaType={mediaType}
                format={editorState.format}
                onFormatChange={(format) => updateState({ format })}
                originalFormat={originalFormat}
              />
            </div>
          )}
        </div>

        <div className="px-6 pb-3 empty:hidden">
          <UploadStatus uploadId={uploadId} />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/10 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            disabled={isProcessing || isConverting}
            className="px-4 py-2 text-sm text-white/50 border border-white/20 rounded-lg hover:text-white hover:border-white/40 transition-colors disabled:opacity-40"
          >
            {t("common.reset")}
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCancel}
              className="px-4 py-2 text-sm text-white border border-white/20 rounded-lg hover:bg-white/10 transition-colors disabled:opacity-40"
            >
              {t("common.cancel")}
            </button>

            {isMultiFile && !isLastFile && allSameType && (
              <button
                type="button"
                onClick={handleApplyAll}
                disabled={isProcessing || isConverting}
                className="px-4 py-2 text-sm text-primary-ink border border-[#ff0073]/50 rounded-lg hover:bg-[#ff0073]/10 transition-colors disabled:opacity-40"
              >
                {isProcessing && <Loader2 className="w-3.5 h-3.5 animate-spin inline me-1.5" />}
                {t("mediaed.applyUploadAll")}
              </button>
            )}

            <button
              type="button"
              onClick={handleUploadCurrent}
              disabled={isProcessing || isConverting}
              className="px-5 py-2 text-sm text-white bg-cta rounded-lg hover:bg-cta-hover transition-colors disabled:opacity-40 font-medium"
            >
              {isProcessing && <Loader2 className="w-3.5 h-3.5 animate-spin inline me-1.5" />}
              {isMultiFile && !isLastFile ? `${t("common.upload")} \u2192` : t("common.upload")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function formatDurationCompact(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 100)
  if (m > 0) return `${m}m${String(s).padStart(2, "0")}s`
  return ms > 0 ? `${s}.${String(ms).padStart(2, "0")}s` : `${s}s`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
