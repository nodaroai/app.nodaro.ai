// frontend/src/components/editor/media-editor/use-media-editor.ts
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { planUpload, processMedia, uploadFailureText, type UploadResult } from "@/lib/api"
import { useFileUpload } from "@/hooks/use-file-upload"
import { isUploadCancelled } from "@/lib/upload-tracker"
import {
  detectMediaType,
  isBrowserPlayable,
  cropImageCanvas,
  DEFAULT_EDITOR_STATE,
  type MediaEditorState,
  type MediaCategory,
} from "./utils"

export interface MediaEditorFile {
  file: File
  objectUrl: string
  mediaType: MediaCategory
  needsConversion: boolean  // true if video is not browser-playable
  convertedUrl?: string     // R2 URL after auto-conversion
  naturalWidth: number
  naturalHeight: number
  duration: number
}

export interface MediaEditorResult {
  uploadResult: UploadResult
  processedUrl?: string
  processedThumbnailUrl?: string
}

interface UseMediaEditorOptions {
  onComplete: (results: MediaEditorResult[]) => void
  onCancel?: () => void
}

export function useMediaEditor({ onComplete, onCancel }: UseMediaEditorOptions) {
  const [isOpen, setIsOpen] = useState(false)
  const [files, setFiles] = useState<MediaEditorFile[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [editorState, setEditorState] = useState<MediaEditorState>(DEFAULT_EDITOR_STATE)
  const [isProcessing, setIsProcessing] = useState(false)
  const [isConverting, setIsConverting] = useState(false)
  const [completedResults, setCompletedResults] = useState<MediaEditorResult[]>([])
  const { upload, uploadId } = useFileUpload()
  // The work Upload (or the automatic conversion) started: the crop or
  // conversion, the upload and the server's processing. Cancel stops all of it.
  const workRef = useRef<AbortController | null>(null)
  const startWork = useCallback((): AbortSignal => {
    workRef.current?.abort()
    const controller = new AbortController()
    workRef.current = controller
    return controller.signal
  }, [])
  const endWork = useCallback((signal: AbortSignal) => {
    if (workRef.current?.signal === signal) workRef.current = null
  }, [])

  // Use ref for files so cleanup always sees the latest array
  const filesRef = useRef(files)
  filesRef.current = files

  const currentFile = files[currentIndex] ?? null
  const totalFiles = files.length
  const remainingFiles = totalFiles - currentIndex

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      filesRef.current.forEach((f) => URL.revokeObjectURL(f.objectUrl))
    }
  }, [])

  const cleanup = useCallback(() => {
    filesRef.current.forEach((f) => URL.revokeObjectURL(f.objectUrl))
    setFiles([])
    setCurrentIndex(0)
    setEditorState(DEFAULT_EDITOR_STATE)
    setCompletedResults([])
  }, [])

  const handleAutoConvert = useCallback(async (editorFile: MediaEditorFile) => {
    setIsConverting(true)
    const signal = startWork()
    try {
      const uploadResult = await upload(editorFile.file, { signal })
      const processed = await processMedia({
        sourceUrl: uploadResult.url,
        type: "video",
        format: "mp4",
      }, signal)
      const meta = await getVideoMetadata(processed.url)
      setFiles((prev) =>
        prev.map((f) =>
          f === editorFile
            ? { ...f, convertedUrl: processed.url, naturalWidth: meta.width, naturalHeight: meta.height, duration: meta.duration }
            : f,
        ),
      )
    } catch (err) {
      if (!stoppedByCancel(err, signal)) toast.error(uploadFailureText(err, editorFile.file.name), ...walletOfferToastArgs(err))
      setIsOpen(false)
      cleanup()
    } finally {
      endWork(signal)
      setIsConverting(false)
    }
  }, [upload, cleanup, startWork, endWork])

  const openEditor = useCallback(async (inputFiles: File[]) => {
    if (inputFiles.length === 0) return

    const editorFiles: MediaEditorFile[] = []

    // A video or audio file is sent as it is (its trim and crop are applied
    // on the server), so one too large to upload is refused now, before any
    // editing, not after it. An image is cropped here first, so it is checked
    // when it is sent. The files are checked together (one limits request).
    const plans = await Promise.all(
      inputFiles.map((file) => (detectMediaType(file) === "image" ? null : planUpload(file))),
    )

    for (const [index, file] of inputFiles.entries()) {
      const mediaType = detectMediaType(file)
      const plan = plans[index]
      if (plan?.route === "refused") {
        toast.error(plan.error.message)
        continue
      }
      const objectUrl = URL.createObjectURL(file)
      const needsConversion = mediaType === "video" && !isBrowserPlayable(file)

      const info: MediaEditorFile = {
        file,
        objectUrl,
        mediaType,
        needsConversion,
        naturalWidth: 0,
        naturalHeight: 0,
        duration: 0,
      }

      // A probe failure must never stop the editor from opening — degrade to
      // the panels that don't need the missing dimension.
      try {
        if (mediaType === "image") {
          const dims = await getImageDimensions(objectUrl)
          info.naturalWidth = dims.width
          info.naturalHeight = dims.height
        } else if (mediaType === "video" && !needsConversion) {
          const meta = await getVideoMetadata(objectUrl)
          info.naturalWidth = meta.width
          info.naturalHeight = meta.height
          info.duration = meta.duration
        } else if (mediaType === "audio") {
          // Without this the modal renders only the format dropdown: TrimPanel
          // is gated on duration > 0.
          info.duration = await getAudioDuration(objectUrl)
        }
      } catch {
        // keep the zero defaults
      }

      editorFiles.push(info)
    }
    if (editorFiles.length === 0) return

    setFiles(editorFiles)
    setCurrentIndex(0)
    setEditorState(DEFAULT_EDITOR_STATE)
    setCompletedResults([])
    setIsOpen(true)

    if (editorFiles[0]?.needsConversion) {
      await handleAutoConvert(editorFiles[0])
    }
  }, [handleAutoConvert])

  const handleUploadCurrent = useCallback(async () => {
    if (!currentFile) return
    setIsProcessing(true)
    const signal = startWork()

    try {
      let result: MediaEditorResult

      if (currentFile.mediaType === "image") {
        const { crop } = editorState
        const dw = editorState.displayWidth
        const dh = editorState.displayHeight
        // Crop is "edited" if it doesn't cover the full display image
        const cropEdited = crop && dw > 0 && dh > 0 && (
          crop.x > 1 || crop.y > 1 ||
          crop.width < dw - 2 || crop.height < dh - 2
        )

        if (cropEdited && crop && dw > 0) {
          const blob = await cropImageCanvas(
            currentFile.objectUrl,
            { x: crop.x, y: crop.y, width: crop.width, height: crop.height },
            currentFile.naturalWidth,
            currentFile.naturalHeight,
            dw,
            dh,
            editorState.format ?? undefined,
          )
          signal.throwIfAborted()
          const croppedFile = new File([blob], currentFile.file.name, { type: blob.type })
          const uploadResult = await upload(croppedFile, { edited: true, signal })
          result = { uploadResult }
        } else if (editorState.format) {
          const blob = await cropImageCanvas(
            currentFile.objectUrl,
            { x: 0, y: 0, width: currentFile.naturalWidth, height: currentFile.naturalHeight },
            currentFile.naturalWidth,
            currentFile.naturalHeight,
            currentFile.naturalWidth,
            currentFile.naturalHeight,
            editorState.format,
          )
          signal.throwIfAborted()
          const convertedFile = new File([blob], currentFile.file.name, { type: blob.type })
          const uploadResult = await upload(convertedFile, { edited: true, signal })
          result = { uploadResult }
        } else {
          const uploadResult = await upload(currentFile.file, { signal })
          result = { uploadResult }
        }
      } else {
        const uploadResult = await upload(currentFile.file, { signal })
        const dw = editorState.displayWidth
        const dh = editorState.displayHeight
        const { crop } = editorState
        const cropEdited = crop && dw > 0 && dh > 0 && (
          crop.x > 1 || crop.y > 1 ||
          crop.width < dw - 2 || crop.height < dh - 2
        )
        const hasEdits = cropEdited || editorState.trim || editorState.format

        if (hasEdits) {
          const processParams: Parameters<typeof processMedia>[0] = {
            sourceUrl: uploadResult.url,
            type: currentFile.mediaType as "video" | "audio",
          }
          if (cropEdited && crop && currentFile.mediaType === "video") {
            const scaleX = currentFile.naturalWidth / dw
            const scaleY = currentFile.naturalHeight / dh
            processParams.crop = {
              x: Math.round(crop.x * scaleX),
              y: Math.round(crop.y * scaleY),
              width: Math.round(crop.width * scaleX),
              height: Math.round(crop.height * scaleY),
            }
          }
          if (editorState.trim) {
            processParams.trim = editorState.trim
          }
          if (editorState.format) {
            processParams.format = editorState.format
          }

          const processed = await processMedia(processParams, signal)
          result = { uploadResult, processedUrl: processed.url, processedThumbnailUrl: processed.thumbnailUrl ?? undefined }
        } else {
          result = { uploadResult }
        }
      }

      const newResults = [...completedResults, result]

      if (currentIndex + 1 < totalFiles) {
        setCompletedResults(newResults)
        const nextIdx = currentIndex + 1
        setCurrentIndex(nextIdx)
        setEditorState(DEFAULT_EDITOR_STATE)

        const nextFile = files[nextIdx]
        if (nextFile?.needsConversion && !nextFile.convertedUrl) {
          await handleAutoConvert(nextFile)
        }
      } else {
        setIsOpen(false)
        cleanup()
        onComplete(newResults)
      }
    } catch (err) {
      if (!stoppedByCancel(err, signal)) {
        console.error("[media-editor] Upload failed:", err)
        toast.error(uploadFailureText(err, currentFile.file.name), ...walletOfferToastArgs(err))
      }
    } finally {
      endWork(signal)
      setIsProcessing(false)
    }
  }, [currentFile, editorState, currentIndex, totalFiles, files, completedResults, upload, onComplete, cleanup, handleAutoConvert, startWork, endWork])

  const handleApplyAll = useCallback(async () => {
    if (!currentFile) return
    setIsProcessing(true)
    const signal = startWork()

    try {
      const allResults = [...completedResults]

      for (let i = currentIndex; i < totalFiles; i++) {
        const file = files[i]
        if (!file) continue

        if (file.mediaType === "image") {
          const { crop } = editorState
          if (crop) {
            const blob = await cropImageCanvas(
              file.objectUrl,
              { x: crop.x, y: crop.y, width: crop.width, height: crop.height },
              file.naturalWidth,
              file.naturalHeight,
              crop.width / (crop.zoom || 1),
              crop.height / (crop.zoom || 1),
              editorState.format ?? undefined,
            )
            signal.throwIfAborted()
            const croppedFile = new File([blob], file.file.name, { type: blob.type })
            const uploadResult = await upload(croppedFile, { edited: true, signal })
            allResults.push({ uploadResult })
          } else {
            const uploadResult = await upload(file.file, { signal })
            allResults.push({ uploadResult })
          }
        } else {
          const uploadResult = await upload(file.file, { signal })
          const { crop: applyCrop } = editorState
          const adw = editorState.displayWidth
          const adh = editorState.displayHeight
          const applyCropEdited = applyCrop && adw > 0 && adh > 0 && (
            applyCrop.x > 1 || applyCrop.y > 1 ||
            applyCrop.width < adw - 2 || applyCrop.height < adh - 2
          )
          const hasEdits = applyCropEdited || editorState.trim || editorState.format
          if (hasEdits) {
            const processParams: Parameters<typeof processMedia>[0] = {
              sourceUrl: uploadResult.url,
              type: file.mediaType as "video" | "audio",
            }
            if (applyCropEdited && applyCrop && file.mediaType === "video") {
              const scaleX = file.naturalWidth / adw
              const scaleY = file.naturalHeight / adh
              processParams.crop = {
                x: Math.round(applyCrop.x * scaleX),
                y: Math.round(applyCrop.y * scaleY),
                width: Math.round(applyCrop.width * scaleX),
                height: Math.round(applyCrop.height * scaleY),
              }
            }
            if (editorState.trim) processParams.trim = editorState.trim
            if (editorState.format) processParams.format = editorState.format
            const processed = await processMedia(processParams, signal)
            allResults.push({ uploadResult, processedUrl: processed.url, processedThumbnailUrl: processed.thumbnailUrl ?? undefined })
          } else {
            allResults.push({ uploadResult })
          }
        }
      }

      setIsOpen(false)
      cleanup()
      onComplete(allResults)
    } catch (err) {
      if (!stoppedByCancel(err, signal)) {
        console.error("[media-editor] Apply all failed:", err)
        toast.error(uploadFailureText(err), ...walletOfferToastArgs(err))
      }
    } finally {
      endWork(signal)
      setIsProcessing(false)
    }
  }, [currentFile, editorState, currentIndex, totalFiles, files, completedResults, upload, onComplete, cleanup, startWork, endWork])

  // Closing the editor stops what Upload started: the crop or conversion, the upload and its processing.
  const handleCancel = useCallback(() => {
    workRef.current?.abort()
    workRef.current = null
    setIsOpen(false)
    cleanup()
    onCancel?.()
  }, [onCancel, cleanup])

  // Leaving the page part that holds the editor stops its work too.
  useEffect(() => () => workRef.current?.abort(), [])

  const handleReset = useCallback(() => {
    setEditorState(DEFAULT_EDITOR_STATE)
  }, [])

  const allSameType =
    remainingFiles > 1 &&
    files
      .slice(currentIndex)
      .every((f) => f.mediaType === currentFile?.mediaType)

  return {
    isOpen,
    currentFile,
    currentIndex,
    totalFiles,
    remainingFiles,
    editorState,
    setEditorState,
    isProcessing,
    isConverting,
    allSameType,
    openEditor,
    handleUploadCurrent,
    handleApplyAll,
    handleCancel,
    handleReset,
    /** The upload's id, for `<UploadStatus>` in the editor. */
    uploadId,
  }
}

/** Whether `err` ends work the person cancelled (nothing to tell them). */
function stoppedByCancel(err: unknown, signal: AbortSignal): boolean {
  return signal.aborted || isUploadCancelled(err)
}

// --- Helpers ---

function getImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = reject
    img.src = url
  })
}

/**
 * Duration of an audio file, in seconds. Resolves 0 rather than rejecting so a
 * file we cannot probe still opens the editor (minus the trim panel).
 */
function getAudioDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = document.createElement("audio")
    audio.preload = "metadata"

    let settled = false
    const done = (d: number) => {
      if (settled) return
      settled = true
      audio.onloadedmetadata = null
      audio.ontimeupdate = null
      audio.onerror = null
      resolve(Number.isFinite(d) && d > 0 ? d : 0)
    }

    audio.onloadedmetadata = () => {
      // Chrome/Safari report Infinity for VBR MP3s that carry no duration
      // header until the element is forced to seek past the end.
      if (audio.duration === Infinity) {
        audio.ontimeupdate = () => {
          audio.ontimeupdate = null
          audio.currentTime = 0
          done(audio.duration)
        }
        audio.currentTime = Number.MAX_SAFE_INTEGER
        return
      }
      done(audio.duration)
    }
    audio.onerror = () => done(0)
    setTimeout(() => done(0), 5000)

    audio.src = url
  })
}

function getVideoMetadata(url: string): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video")
    video.preload = "metadata"
    video.onloadedmetadata = () => {
      resolve({
        width: video.videoWidth,
        height: video.videoHeight,
        duration: video.duration,
      })
    }
    video.onerror = reject
    video.src = url
  })
}
