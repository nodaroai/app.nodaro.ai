import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { uploadFailureText } from "@/lib/api"
import { pressable } from "@/lib/pressable"
import { CoverButton } from "@/components/ui/cover-button"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { WaveformAudioPlayer } from "@/components/audio-player"
import { toast } from "sonner"
import { spliceDelimitedRows, NO_SPLIT_DELIMITER } from "@nodaro/shared/workflow"
import { keepUnchangedRows } from "@/lib/keep-unchanged-rows"
import { Plus, X, Upload, Film, Maximize2, Download, Link, Link2, GripVertical } from "lucide-react"
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { useShallow } from "zustand/react/shallow"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { isUploadCancelled, uploadTracked, useFileUpload } from "@/hooks/use-file-upload"
import { useAuth } from "@/hooks/use-auth"
import { UploadStatus } from "@/components/upload/upload-status"
import { indexOfKey, listKeys } from "@/lib/list-keys"
import type { UploadTarget } from "@/lib/upload-tracker"
import { CachedImage } from "@/components/ui/cached-image"
import { GlassButton, copyUrl, downloadFile } from "../output-cards/shared"
import { isStoredVideoAddress, openVideoDownload } from "@/lib/video-result-download"
import { MediaPreviewModal } from "@/components/editor/media-preview-modal"
import { PromptHelperButton } from "@/components/editor/config-panels/prompt-helper-button"
import type { PromptContext } from "@/lib/prompt-context"
import { type WorkflowNode, type LoopColumn, type PresentationDisplay } from "@/types/nodes"
import { resolveDisplay, type ResolvedPresentationDisplay, ELEMENT_SIZES, isMediaColumn, colTypeToMimePrefix } from "@/lib/presentation-display"
import { useT, tx } from "@/lib/i18n"

interface LoopInputCardProps {
  node: WorkflowNode
  isFullscreen: boolean
  inputValues: Record<string, Record<string, unknown>>
  onUpdateInput: (nodeId: string, key: string, value: unknown) => void
  readOnly?: boolean
  maxItems: number
  display?: PresentationDisplay
  promptHelper?: PromptContext
}

const POINTER_SENSOR_OPTS = { activationConstraint: { distance: 5 } }
const TOUCH_SENSOR_OPTS = { activationConstraint: { delay: 150, tolerance: 5 } }

const TEXTAREA_CLS = "w-full min-h-[56px] bg-muted/30 border border-border rounded-lg px-3 py-2 text-[14px] text-foreground placeholder:text-muted-foreground/50 resize-none focus:outline-none focus:border-[#ff0073]/50 focus:ring-1 focus:ring-[#ff0073]/30 transition-all duration-200"

function getFilenameFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname
    const segments = pathname.split("/")
    return segments[segments.length - 1] || "file"
  } catch {
    return "file"
  }
}

/** Shared overlay buttons for media cells (Enlarge, Download, Copy URL, Remove) */
function MediaOverlayButtons({
  url,
  onPreview,
  onRemove,
  readOnly,
}: {
  url: string
  onPreview: () => void
  onRemove: () => void
  readOnly?: boolean
}) {
  const t = useT()
  return (
    <div className="media-overlay-controls absolute top-1.5 end-1.5 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
      <GlassButton onClick={onPreview} title={t("common.enlarge")}>
        <Maximize2 className="w-3.5 h-3.5" />
      </GlassButton>
      <GlassButton onClick={() => (isStoredVideoAddress(url) ? openVideoDownload(url, () => downloadFile(url, getFilenameFromUrl(url))) : downloadFile(url, getFilenameFromUrl(url)))} title={t("common.download")}>
        <Download className="w-3.5 h-3.5" />
      </GlassButton>
      <GlassButton onClick={() => copyUrl(url)} title={t("cfgshared.copyUrl")}>
        <Link className="w-3.5 h-3.5" />
      </GlassButton>
      {!readOnly && (
        <GlassButton onClick={onRemove} title={t("common.remove")}>
          <X className="w-3.5 h-3.5" />
        </GlassButton>
      )}
    </div>
  )
}

/** Rich media cell with fullscreen preview, hover overlay, and full-width display */
function RichMediaCell({
  value,
  onChange,
  mimePrefix,
  readOnly,
  place,
}: {
  value: string
  onChange: (val: string) => void
  mimePrefix: string
  readOnly?: boolean
  /** The cell's place (`CellPlace`): its upload, and a drop of several files into its row, show here, and land there. */
  place?: CellPlace
}) {
  const { upload, uploadId: statusId, isUploading } = useFileUpload(place?.uploadId)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const t = useT()

  const handleFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith(mimePrefix)) return
      // The cell is fixed when the file is picked: the result lands in its row wherever that row has moved.
      const at = place?.capture()
      try {
        const result = await upload(file, at ? { target: at.target } : {})
        if (at) at.write(result.url)
        else onChange(result.url)
      } catch (err) {
        if (isUploadCancelled(err)) return
        toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
      }
    },
    [mimePrefix, upload, onChange, place],
  )

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragOver(false)
      const file = e.dataTransfer.files[0]
      if (file) handleFile(file)
    },
    [handleFile],
  )

  const mediaType = mimePrefix === "image/" ? "image" : mimePrefix === "video/" ? "video" : "audio"

  if (value) {
    return (
      <>
        {mimePrefix === "image/" && (
          <div role="presentation" className="relative group rounded-lg overflow-hidden cursor-pointer" onClick={() => setPreviewOpen(true)}>
            <CachedImage
              src={value}
              alt={t("present.uploadAlt")}
              className="w-full object-contain rounded-lg"
            />
            <MediaOverlayButtons url={value} onPreview={() => setPreviewOpen(true)} onRemove={() => onChange("")} readOnly={readOnly} />
            <CoverButton label={t("common.preview")} onActivate={() => setPreviewOpen(true)} />
          </div>
        )}
        {mimePrefix === "video/" && (
          <div role="presentation" className="relative group rounded-lg overflow-hidden cursor-pointer" onClick={() => setPreviewOpen(true)}>
            <video
              src={value}
              className="w-full object-contain rounded-lg"
              muted
              playsInline
            />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-10 h-10 rounded-full bg-black/50 flex items-center justify-center">
                <Film className="w-4 h-4 text-white ms-0.5" />
              </div>
            </div>
            <MediaOverlayButtons url={value} onPreview={() => setPreviewOpen(true)} onRemove={() => onChange("")} readOnly={readOnly} />
            <CoverButton label={t("common.preview")} onActivate={() => setPreviewOpen(true)} />
          </div>
        )}
        {mimePrefix === "audio/" && (
          <div className="relative group flex items-center gap-2 rounded-lg p-2">
            <WaveformAudioPlayer url={value} variant="compact" className="flex-1" />
            <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
              <GlassButton /* download-site: a sound */ onClick={() => downloadFile(value, getFilenameFromUrl(value))} title={t("common.download")}>
                <Download className="w-3.5 h-3.5" />
              </GlassButton>
              {!readOnly && (
                <GlassButton onClick={() => onChange("")} title={t("common.remove")}>
                  <X className="w-3.5 h-3.5" />
                </GlassButton>
              )}
            </div>
          </div>
        )}
        <MediaPreviewModal
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          type={mediaType}
          url={value}
        />
      </>
    )
  }

  if (readOnly) {
    return (
      <div className="flex items-center justify-center h-14 bg-muted/10 rounded-lg text-xs text-muted-foreground">
        {t("present.noFile")}
      </div>
    )
  }

  // While the file goes up, its progress with Cancel stands in the drop zone's place; a failure shows
  // under the zone with Retry. The status keeps its position so a failure is never unmounted.
  return (
    <div className="flex flex-col gap-1.5">
      {!isUploading && (
        <div
          className={`relative flex items-center justify-center h-14 border-2 border-dashed rounded-lg transition-all duration-200 cursor-pointer ${
            isDragOver
              ? "border-[#ff0073]/60 bg-[#ff0073]/5"
              : "border-muted-foreground/20 hover:border-[#ff0073]/50 bg-muted/10"
          }`}
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragOver(true)
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          {...pressable(() => fileInputRef.current?.click())}
        >
          <div className="flex items-center gap-1.5">
            <Upload className="w-4 h-4 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">{t("present.dropOrClick")}</span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept={`${mimePrefix}*`}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleFile(file)
              e.target.value = ""
            }}
          />
        </div>
      )}
      <UploadStatus uploadId={statusId} compact className={isUploading ? "min-h-14 px-2" : undefined} />
    </div>
  )
}

/**
 * A table cell's upload, by its row's key (`list-keys`, kept in memory only)
 * and its column: `uploadId` is what its progress and failure show under, and
 * `capture`, called when a file is picked, fixes where the result lands — the
 * same row wherever it has moved, and nowhere once it is removed or the card
 * is gone.
 */
interface CellPlace {
  readonly uploadId: string
  readonly capture: () => { readonly target: UploadTarget; readonly write: (url: string) => void }
}

function BottomDropZone({
  onDrop,
  mimePrefix,
}: {
  onDrop: (files: File[]) => void
  mimePrefix: string
}) {
  const [isDragOver, setIsDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const t = useT()

  return (
    <div
      className={`mt-3 flex items-center justify-center py-3 border-2 border-dashed rounded-lg transition-all duration-200 cursor-pointer ${
        isDragOver
          ? "border-[#ff0073]/60 bg-[#ff0073]/5"
          : "border-muted-foreground/15 hover:border-[#ff0073]/40"
      }`}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = "copy"
        setIsDragOver(true)
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setIsDragOver(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length > 0) onDrop(files)
      }}
      {...pressable(() => fileInputRef.current?.click())}
    >
      <div className="flex items-center gap-1.5">
        <Upload className="w-4 h-4 text-muted-foreground" />
        <span className="text-xs text-muted-foreground">{t("present.dropFilesAddRows")}</span>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept={`${mimePrefix}*`}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          if (files.length > 0) onDrop(files)
          e.target.value = ""
        }}
      />
    </div>
  )
}

export function LoopInputCard({
  node,
  isFullscreen,
  inputValues,
  onUpdateInput,
  readOnly,
  maxItems,
  display,
  promptHelper,
}: LoopInputCardProps) {
  const t = useT()
  const columns: LoopColumn[] = useMemo(
    () => (node.data.columns as LoopColumn[]) ?? [],
    [node.data.columns],
  )

  // Narrow store subscription: only extract labels for connected source nodes (avoids re-render on unrelated node changes)
  const connectedIds = useMemo(
    () => columns.map((c) => c.connectedSourceId).filter(Boolean) as string[],
    [columns],
  )
  const sourceLabels = useWorkflowStore(
    useShallow((s: { nodes: ReadonlyArray<WorkflowNode> }) => {
      const map: Record<string, string> = {}
      for (const id of connectedIds) {
        const n = s.nodes.find((nd) => nd.id === id)
        if (n) map[id] = (n.data as Record<string, unknown>).label as string || ""
      }
      return map
    }),
  )

  const resolved = useMemo(
    () => resolveDisplay(
      node.data.presentationDisplay as PresentationDisplay | undefined,
      display,
      "loop",
      columns,
    ),
    [node.data.presentationDisplay, display, columns],
  )

  const defaultRowCount = (node.data.defaultRows as number) ?? 1
  const minRowCount = (node.data.minRows as number) ?? 0
  const nodeInputVals = inputValues[node.id]

  const rows: string[][] = useMemo(() => {
    if (isFullscreen) {
      const stored = nodeInputVals?.rows
      if (Array.isArray(stored) && stored.length > 0) return stored as string[][]
    } else {
      const raw = node.data.rows as string[][] | undefined
      if (Array.isArray(raw) && raw.length > 0) return raw
    }
    if (defaultRowCount === 0) return []
    return Array.from({ length: defaultRowCount }, () => columns.map(() => ""))
  }, [isFullscreen, nodeInputVals, node.data.rows, columns, defaultRowCount])

  const updateRows = useCallback(
    (newRows: string[][]) => {
      if (isFullscreen) {
        onUpdateInput(node.id, "rows", newRows)
      } else {
        useWorkflowStore.getState().updateNodeData(node.id, { rows: newRows })
      }
    },
    [isFullscreen, node.id, onUpdateInput],
  )

  // Use a ref to always get fresh rows (avoids stale closure in async uploads: a failed one may
  // finish on Retry long after the rows changed)
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  // Each row's key, kept in memory only: a cell's upload follows its row by it (`CellPlace`).
  const rowListId = `app-input:${node.id}:rows`
  const rowKeys = listKeys(rowListId, rows)
  const rowsChanged = useRef(new Set<() => void>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    for (const notify of [...rowsChanged.current]) notify()
  }, [rows])

  const handleCellChange = useCallback(
    (rowIndex: number, colIndex: number, value: string) => {
      const next = rowsRef.current.map((row, ri) =>
        ri === rowIndex ? row.map((cell, ci) => (ci === colIndex ? value : cell)) : row,
      )
      rowsRef.current = next
      updateRows(next)
    },
    [updateRows],
  )

  /** Where the upload into the cell of the row keyed `rowKey` goes (see `CellPlace`). */
  const placeOf = useCallback(
    (rowKey: string, colIndex: number): CellPlace => {
      const rowIndexNow = (): number => (mounted.current ? indexOfKey(rowListId, rowsRef.current, rowKey) : -1)
      return {
        uploadId: `app-input:${node.id}:${rowKey}:c${colIndex}`,
        capture: () => ({
          target: {
            exists: () => mounted.current,
            gone: () => rowIndexNow() < 0,
            subscribe: (onChange) => {
              rowsChanged.current.add(onChange)
              return () => rowsChanged.current.delete(onChange)
            },
          },
          write: (url) => {
            const at = rowIndexNow()
            if (at >= 0) handleCellChange(at, colIndex, url)
          },
        }),
      }
    },
    [node.id, rowListId, handleCellChange],
  )
  const cellPlace = useCallback(
    (rowIndex: number, colIndex: number): CellPlace => placeOf(rowKeys[rowIndex] ?? `new-${rowIndex}`, colIndex),
    [placeOf, rowKeys],
  )

  const handleAddRow = useCallback(() => {
    if (rows.length >= maxItems) return
    updateRows([...rows, columns.map(() => "")])
  }, [rows, maxItems, columns, updateRows])

  const handleRemoveRow = useCallback(
    (index: number) => {
      if (rows.length <= minRowCount) return
      updateRows(rows.filter((_, i) => i !== index))
    },
    [rows, minRowCount, updateRows],
  )

  const rowIds = useMemo(
    () => rows.map((_, i) => `row-${i}`),
    [rows],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_SENSOR_OPTS),
    useSensor(TouchSensor, TOUCH_SENSOR_OPTS),
  )

  const handleReorderRows = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id) return
      const oldIndex = rowIds.indexOf(active.id as string)
      const newIndex = rowIds.indexOf(over.id as string)
      if (oldIndex === -1 || newIndex === -1) return
      const next = [...rows]
      const [moved] = next.splice(oldIndex, 1)
      next.splice(newIndex, 0, moved)
      updateRows(next)
    },
    [rowIds, rows, updateRows],
  )

  const { user } = useAuth()

  const handleMultiFileDrop = useCallback(
    async (files: File[], targetColIndex: number) => {
      const col = columns[targetColIndex]
      if (!col) return
      const mimePrefix = colTypeToMimePrefix(col.type ?? "text")
      const validFiles = Array.from(files).filter((f) => f.type.startsWith(mimePrefix))
      const slotsAvailable = maxItems - rowsRef.current.length
      const filesToProcess = validFiles.slice(0, slotsAvailable)
      if (filesToProcess.length === 0) return

      // Create new rows immediately with empty values, then fill as uploads complete
      const baseRowIndex = rowsRef.current.length
      const newRows = filesToProcess.map(() => columns.map(() => ""))
      const combined = [...rowsRef.current, ...newRows]
      rowsRef.current = combined
      updateRows(combined)

      // Upload in parallel, each in its own row's cell (its progress, or its failure with Retry,
      // shows there), and fill each cell as its upload completes: a failed one waits for Retry.
      // Each new row is fixed now, by its key: later edits of the rows move it, never retarget it.
      const keys = listKeys(rowListId, combined)
      await Promise.allSettled(
        filesToProcess.map(async (file, i) => {
          const at = placeOf(keys[baseRowIndex + i]!, targetColIndex)
          const { target, write } = at.capture()
          try {
            const result = await uploadTracked(at.uploadId, file, user?.id, { target })
            write(result.url)
          } catch (err) {
            if (isUploadCancelled(err)) return
            toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
          }
        }),
      )
    },
    [columns, maxItems, updateRows, placeOf, rowListId, user?.id],
  )

  const handlePasteSplit = useCallback(
    (e: React.ClipboardEvent, rowIndex: number, colIndex: number, delimiter: string | undefined) => {
      if (!delimiter || delimiter === NO_SPLIT_DELIMITER) return
      const pasted = e.clipboardData.getData("text/plain")
      if (!pasted.includes(delimiter)) return
      e.preventDefault()
      const currentRows: string[][] = (nodeInputVals?.rows as string[][]) ?? (node.data.rows as string[][]) ?? []
      const { newRows, truncated, totalProduced } = spliceDelimitedRows(currentRows, rowIndex, colIndex, pasted, delimiter, columns.length, maxItems)
      if (truncated) toast.warning(tx("present.pasteTruncated", { produced: totalProduced, max: maxItems }))
      // Untouched rows stay the same objects: an upload or a failure waiting in them keeps its row.
      onUpdateInput(node.id, "rows", keepUnchangedRows(currentRows, newRows, rowIndex, totalProduced))
    },
    [node.id, nodeInputVals, node.data.rows, columns.length, maxItems, onUpdateInput],
  )

  const firstMediaColIndex = useMemo(
    () => columns.findIndex((col) => isMediaColumn(col.type ?? "text")),
    [columns],
  )

  const atMax = rows.length >= maxItems
  const label = (node.data.label as string) || t("present.tableFallback")

  const { mediaColIndices, textColIndices } = useMemo(() => {
    const media: number[] = []
    const text: number[] = []
    columns.forEach((col, i) => {
      if (isMediaColumn(col.type)) media.push(i)
      else text.push(i)
    })
    return { mediaColIndices: media, textColIndices: text }
  }, [columns])

  return (
    <div>
      {/* Shared header */}
      <div className="flex items-center justify-between mb-3">
        <label className="block text-xs font-medium text-muted-foreground uppercase tracking-wider">
          {label}
        </label>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {t("present.ofMax", { n: rows.length, max: maxItems })}
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={handleAddRow}
              disabled={atMax}
              className="flex items-center justify-center w-6 h-6 rounded-md bg-cta text-white transition-opacity duration-150 disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90"
              title={t("node.addRow")}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* View mode: cards or table */}
      {resolved.viewMode === "table" ? (
        <TableView
          cellPlace={cellPlace}
          columns={columns}
          rows={rows}
          readOnly={readOnly}
          handleCellChange={handleCellChange}
          handleRemoveRow={handleRemoveRow}
          minRowCount={minRowCount}
          rowIds={rowIds}
          sensors={sensors}
          onReorder={handleReorderRows}
          onMultiFileDrop={handleMultiFileDrop}
          promptHelper={promptHelper}
          onPasteSplit={handlePasteSplit}
          sourceLabels={sourceLabels}
        />
      ) : (
        <CardsView
          cellPlace={cellPlace}
          columns={columns}
          rows={rows}
          readOnly={readOnly}
          resolved={resolved}
          mediaColIndices={mediaColIndices}
          textColIndices={textColIndices}
          handleCellChange={handleCellChange}
          handleRemoveRow={handleRemoveRow}
          minRowCount={minRowCount}
          rowIds={rowIds}
          sensors={sensors}
          onReorder={handleReorderRows}
          promptHelper={promptHelper}
          onPasteSplit={handlePasteSplit}
          sourceLabels={sourceLabels}
        />
      )}

      {/* Multi-file drop zone */}
      {!readOnly && !atMax && firstMediaColIndex >= 0 && (
        <BottomDropZone
          onDrop={(files) => handleMultiFileDrop(files, firstMediaColIndex)}
          mimePrefix={colTypeToMimePrefix(columns[firstMediaColIndex].type ?? "text")}
        />
      )}

      {/* Mobile-only full-width add button */}
      {!readOnly && !atMax && (
        <button
          type="button"
          onClick={handleAddRow}
          className="sm:hidden w-full mt-3 py-2 border-2 border-dashed border-muted-foreground/20 rounded-lg text-xs text-muted-foreground hover:border-[#ff0073]/40 hover:text-muted-foreground transition-colors"
        >
          {t("present.addRowButton")}
        </button>
      )}

    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Shared View Types                                                  */
/* ------------------------------------------------------------------ */

interface ViewProps {
  /** A cell's upload place (see `CellPlace`). */
  cellPlace: (rowIndex: number, colIndex: number) => CellPlace
  columns: LoopColumn[]
  rows: string[][]
  readOnly?: boolean
  handleCellChange: (rowIndex: number, colIndex: number, value: string) => void
  handleRemoveRow: (index: number) => void
  minRowCount: number
  rowIds: string[]
  sensors: ReturnType<typeof useSensors>
  onReorder: (event: DragEndEvent) => void
  onMultiFileDrop?: (files: File[], colIndex: number) => void
  promptHelper?: PromptContext
  onPasteSplit?: (e: React.ClipboardEvent, rowIndex: number, colIndex: number, delimiter: string | undefined) => void
  sourceLabels?: Record<string, string>
}

interface CardsViewProps extends ViewProps {
  resolved: ResolvedPresentationDisplay
  mediaColIndices: number[]
  textColIndices: number[]
}

/* ------------------------------------------------------------------ */
/*  Sortable Row Components                                            */
/* ------------------------------------------------------------------ */

function SortableRow({
  id,
  readOnly,
  children,
}: {
  id: string
  readOnly?: boolean
  children: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  return (
    <div ref={setNodeRef} style={style} className="border-b border-border/10 last:border-b-0">
      <div className="flex items-center gap-2 py-2">
        {!readOnly && (
          <div
            {...attributes}
            {...listeners}
            className="shrink-0 w-6 h-6 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing"
          >
            <GripVertical className="w-4 h-4" />
          </div>
        )}
        {children}
      </div>
    </div>
  )
}

function SortableCardRow({
  id,
  readOnly,
  children,
}: {
  id: string
  readOnly?: boolean
  children: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  return (
    <div ref={setNodeRef} style={style} className="border-b border-border/10 last:border-b-0 pb-3 last:pb-0">
      <div className="flex items-start gap-2">
        {!readOnly && (
          <div
            {...attributes}
            {...listeners}
            className="shrink-0 mt-1 w-6 h-6 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing"
          >
            <GripVertical className="w-4 h-4" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          {children}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Cards View                                                         */
/* ------------------------------------------------------------------ */

function EmptyRowsPlaceholder() {
  const t = useT()
  return (
    <div className="flex flex-col items-center justify-center py-8 text-center">
      <p className="text-sm text-muted-foreground">{t("present.noRowsYet")}</p>
    </div>
  )
}

function CardsView({
  cellPlace,
  columns,
  rows,
  readOnly,
  resolved,
  mediaColIndices,
  textColIndices,
  handleCellChange,
  handleRemoveRow,
  minRowCount,
  rowIds,
  sensors,
  onReorder,
  promptHelper,
  onPasteSplit,
  sourceLabels,
}: CardsViewProps) {
  const t = useT()
  const hasMedia = mediaColIndices.length > 0
  const imgSize = ELEMENT_SIZES.cardsImage[resolved.elementSize]

  const gridStyle = resolved.columns > 1
    ? { display: "grid", gridTemplateColumns: `repeat(${resolved.columns}, 1fr)`, gap: "0.75rem" }
    : undefined

  if (rows.length === 0) return <EmptyRowsPlaceholder />

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onReorder}>
      <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
        <div style={gridStyle} className={resolved.columns <= 1 ? "flex flex-col gap-3" : undefined}>
          {rows.map((row, rowIndex) => (
            <SortableCardRow key={rowIds[rowIndex]} id={rowIds[rowIndex]} readOnly={readOnly}>
              {/* Row header */}
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                  {t("present.rowN", { n: rowIndex + 1 })}
                </span>
                {!readOnly && rows.length > minRowCount && (
                  <button
                    type="button"
                    onClick={() => handleRemoveRow(rowIndex)}
                    className="text-[11px] text-muted-foreground hover:text-red-400 transition-colors"
                  >
                    {t("common.remove")}
                  </button>
                )}
              </div>

              {/* Card body: media left, text right (or text-only stack) */}
              {hasMedia ? (
                <div className="flex gap-3">
                  {/* Media columns on the left */}
                  <div className="flex flex-col gap-2 shrink-0" style={{ width: imgSize }}>
                    {mediaColIndices.map((ci) => {
                      const col = columns[ci]
                      const colType = col.type ?? "text"
                      const cellVal = row[ci] ?? ""
                      return (
                        <div key={col.id}>
                          {col.connectedSourceId ? (
                            cellVal ? (
                              <RichMediaCell
                                value={cellVal}
                                onChange={() => {}}
                                mimePrefix={colTypeToMimePrefix(colType)}
                                readOnly
                              />
                            ) : (
                              <div className="w-full min-h-[56px] bg-muted/10 border border-border/50 rounded-lg px-3 py-2 text-[14px] text-muted-foreground italic flex items-center justify-center">
                                {t("present.waiting")}
                              </div>
                            )
                          ) : (
                            <RichMediaCell
                              value={cellVal}
                              onChange={(val) => handleCellChange(rowIndex, ci, val)}
                              mimePrefix={colTypeToMimePrefix(colType)}
                              readOnly={readOnly}
                              place={cellPlace(rowIndex, ci)}
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {/* Text columns on the right */}
                  {textColIndices.length > 0 && (
                    <div className="flex-1 min-w-0 flex flex-col gap-2">
                      {textColIndices.map((ci) => {
                        const col = columns[ci]
                        const cellVal = row[ci] ?? ""
                        return (
                          <div key={col.id} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between">
                              <span className={`text-[11px] text-muted-foreground inline-flex items-center gap-1${col.connectedSourceId ? " opacity-70" : ""}`}>
                                {col.name}
                                {col.connectedSourceId && (<><Link2 className="w-3 h-3 text-muted-foreground" /><span className="text-[11px] text-muted-foreground">{(col.connectedSourceId && sourceLabels?.[col.connectedSourceId]) || ""}</span></>)}
                              </span>
                              {!col.connectedSourceId && promptHelper && (
                                <PromptHelperButton
                                  nodeType={promptHelper.nodeType}
                                  currentPrompt={cellVal}
                                  provider={promptHelper.provider}
                                  aspectRatio={promptHelper.aspectRatio}
                                  duration={promptHelper.duration}
                                  onAccept={(text) => handleCellChange(rowIndex, ci, text)}
                                />
                              )}
                            </div>
                            {col.connectedSourceId ? (
                              <div className="w-full min-h-[56px] bg-muted/10 border border-border/50 rounded-lg px-3 py-2 text-[14px] text-muted-foreground italic">
                                {cellVal || t("present.waiting")}
                              </div>
                            ) : (
                              <textarea
                                value={cellVal}
                                onChange={(e) => handleCellChange(rowIndex, ci, e.target.value)}
                                onPaste={(e) => onPasteSplit?.(e, rowIndex, ci, col.splitDelimiter)}
                                readOnly={readOnly}
                                placeholder={`${col.name}...`}
                                className={`${TEXTAREA_CLS}${readOnly ? " opacity-70 cursor-default" : ""}`}
                              />
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : (
                /* No media — text-only vertical stack */
                <div className="flex flex-col gap-2">
                  {columns.map((col, colIndex) => {
                    const cellVal = row[colIndex] ?? ""
                    return (
                      <div key={col.id} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between">
                          <span className={`text-[11px] text-muted-foreground inline-flex items-center gap-1${col.connectedSourceId ? " opacity-70" : ""}`}>
                            {col.name}
                            {col.connectedSourceId && (<><Link2 className="w-3 h-3 text-muted-foreground" /><span className="text-[11px] text-muted-foreground">{(col.connectedSourceId && sourceLabels?.[col.connectedSourceId]) || ""}</span></>)}
                          </span>
                          {!col.connectedSourceId && promptHelper && (
                            <PromptHelperButton
                              nodeType={promptHelper.nodeType}
                              currentPrompt={cellVal}
                              provider={promptHelper.provider}
                              aspectRatio={promptHelper.aspectRatio}
                              duration={promptHelper.duration}
                              onAccept={(text) => handleCellChange(rowIndex, colIndex, text)}
                            />
                          )}
                        </div>
                        {col.connectedSourceId ? (
                          <div className="w-full min-h-[56px] bg-muted/10 border border-border/50 rounded-lg px-3 py-2 text-[14px] text-muted-foreground italic">
                            {cellVal || t("present.waiting")}
                          </div>
                        ) : (
                          <textarea
                            value={cellVal}
                            onChange={(e) => handleCellChange(rowIndex, colIndex, e.target.value)}
                            onPaste={(e) => onPasteSplit?.(e, rowIndex, colIndex, col.splitDelimiter)}
                            readOnly={readOnly}
                            placeholder={`${col.name}...`}
                            className={`${TEXTAREA_CLS}${readOnly ? " opacity-70 cursor-default" : ""}`}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </SortableCardRow>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

/* ------------------------------------------------------------------ */
/*  Table View (div-based layout for dnd-kit compat)                   */
/* ------------------------------------------------------------------ */

function TableView({
  cellPlace,
  columns,
  rows,
  readOnly,
  handleCellChange,
  handleRemoveRow,
  minRowCount,
  rowIds,
  sensors,
  onReorder,
  onMultiFileDrop,
  promptHelper,
  onPasteSplit,
  sourceLabels,
}: ViewProps) {
  const t = useT()
  if (rows.length === 0) return <EmptyRowsPlaceholder />

  return (
    <div className="w-full overflow-x-auto">
      {/* Header row — only shown when multiple columns */}
      {columns.length > 1 && (
        <div className="flex items-center gap-2 py-2 sticky top-0 z-10 bg-muted/60 backdrop-blur-sm">
          {!readOnly && <div className="shrink-0 w-6" />}
          {columns.map((col, colIndex) => {
            const colType = col.type ?? "text"
            const isMedia = isMediaColumn(colType)
            return (
              <div
                key={col.id}
                className={`flex-1 min-w-0 px-2${isMedia && !readOnly ? " cursor-copy" : ""}`}
                onDragOver={isMedia && !readOnly ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy" } : undefined}
                onDrop={isMedia && !readOnly ? (e) => {
                  e.preventDefault()
                  const files = Array.from(e.dataTransfer.files)
                  if (files.length > 0) onMultiFileDrop?.(files, colIndex)
                } : undefined}
              >
                <span className={`text-[11px] text-muted-foreground font-medium inline-flex items-center gap-1${col.connectedSourceId ? " opacity-70" : ""}`}>
                  {col.name}
                  {col.connectedSourceId && (<><Link2 className="w-3 h-3 text-muted-foreground" /><span className="text-[11px] text-muted-foreground">{(col.connectedSourceId && sourceLabels?.[col.connectedSourceId]) || ""}</span></>)}
                </span>
              </div>
            )
          })}
          {!readOnly && <div className="shrink-0 w-6" />}
        </div>
      )}

      {/* Sortable rows */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onReorder}>
        <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
          {rows.map((row, rowIndex) => (
            <SortableRow key={rowIds[rowIndex]} id={rowIds[rowIndex]} readOnly={readOnly}>
              {columns.map((col, colIndex) => {
                const colType = col.type ?? "text"
                const cellValue = row[colIndex] ?? ""
                const isMedia = isMediaColumn(colType)
                return (
                  <div key={col.id} className="flex-1 min-w-0 px-2">
                    {col.connectedSourceId ? (
                      isMedia ? (
                        cellValue ? (
                          <RichMediaCell
                            value={cellValue}
                            onChange={() => {}}
                            mimePrefix={colTypeToMimePrefix(colType)}
                            readOnly
                          />
                        ) : (
                          <div className="w-full min-h-[56px] bg-muted/10 border border-border/50 rounded-lg px-3 py-2 text-[14px] text-muted-foreground italic flex items-center">
                            {t("present.waiting")}
                          </div>
                        )
                      ) : (
                        <div className="w-full min-h-[32px] bg-muted/10 border border-border/50 rounded-lg px-3 py-2 text-[13px] text-muted-foreground italic truncate">
                          {cellValue || t("present.waiting")}
                        </div>
                      )
                    ) : isMedia ? (
                      <RichMediaCell
                        value={cellValue}
                        onChange={(val) => handleCellChange(rowIndex, colIndex, val)}
                        mimePrefix={colTypeToMimePrefix(colType)}
                        readOnly={readOnly}
                        place={cellPlace(rowIndex, colIndex)}
                      />
                    ) : (
                      <div className="relative group/cell">
                        <input
                          type="text"
                          value={cellValue}
                          onChange={(e) => handleCellChange(rowIndex, colIndex, e.target.value)}
                          onPaste={(e) => onPasteSplit?.(e, rowIndex, colIndex, col.splitDelimiter)}
                          readOnly={readOnly}
                          disabled={readOnly}
                          placeholder={`${col.name}...`}
                          className={`w-full bg-transparent border-none text-[13px] text-foreground placeholder:text-muted-foreground/50 focus:outline-none pe-8${readOnly ? " opacity-70 cursor-default" : ""}`}
                        />
                        {promptHelper && (
                          <div className="absolute end-0 top-1/2 -translate-y-1/2 opacity-0 group-hover/cell:opacity-100 focus-within:opacity-100 sm:opacity-0 max-sm:opacity-100 transition-opacity">
                            <PromptHelperButton
                              nodeType={promptHelper.nodeType}
                              currentPrompt={cellValue}
                              provider={promptHelper.provider}
                              aspectRatio={promptHelper.aspectRatio}
                              duration={promptHelper.duration}
                              onAccept={(text) => handleCellChange(rowIndex, colIndex, text)}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
              {!readOnly && (
                <div className="shrink-0 w-6 flex items-center justify-center">
                  {rows.length > minRowCount && (
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(rowIndex)}
                      className="flex items-center justify-center w-6 h-6 rounded-md text-muted-foreground hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      title={t("present.removeRow")}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </SortableRow>
          ))}
        </SortableContext>
      </DndContext>
    </div>
  )
}
