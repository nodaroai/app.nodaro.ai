"use client"

import { useEffect, useCallback, useState, useRef } from "react"
import { createPortal } from "react-dom"
import { X, Scissors, User, MapPin, Box, Loader2, AlertTriangle, Square, Pen, Check } from "lucide-react"
import { CachedImage } from "@/components/ui/cached-image"
import { cropImageElementToBlob, cropPolygonToBlob, polygonBoundingBox } from "@/lib/image-utils"
import type { Point } from "@/lib/image-utils"
import { getImageProxyUrl, saveCharacter, saveObject, saveLocation } from "@/lib/api"
import { isUploadCancelled, useFileUpload } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { createClient } from "@/lib/supabase"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { ExtractedReference } from "@/types/nodes"
import { useT, tx } from "@/lib/i18n"
import { useWalletNotedState } from "@/hooks/use-wallet-refusal-note"
import { WalletRefusalNote } from "@/components/wallet-refusal-note"

type SelectionMode = "rectangle" | "lasso"

interface DrawRect {
  startX: number
  startY: number
  endX: number
  endY: number
}

interface PendingExtraction {
  mode: SelectionMode
  rect?: DrawRect
  lassoPoints?: Point[]
  name: string
  type: "character" | "location" | "object"
}

interface ExtractReferencesModalProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly imageUrl: string
  readonly sceneIndex: number
  readonly sceneCharacters: readonly string[]
  readonly existingReferences: readonly ExtractedReference[]
  readonly onSave: (references: readonly ExtractedReference[]) => void
  readonly suggestedMessage?: string
}

export function ExtractReferencesModal({
  isOpen,
  onClose,
  imageUrl,
  sceneIndex,
  sceneCharacters,
  existingReferences,
  onSave,
  suggestedMessage,
}: ExtractReferencesModalProps) {
  const t = useT()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgElRef = useRef<HTMLImageElement>(null)
  // Cache the canvas bounding rect for the duration of a drag (mousedown →
  // mouseup) so handleMouseMove avoids a layout read on every event.
  const canvasRectRef = useRef<DOMRect | null>(null)
  // Coalesce setState + canvas redraw into a single rAF per frame; null means
  // no frame is queued. `pendingDrawRef` carries the latest geometry to flush.
  const rafIdRef = useRef<number | null>(null)
  const pendingDrawRef = useRef<{ rect: DrawRect | null; lasso: Point[] } | null>(null)
  // Authoritative in-progress lasso points — accumulated synchronously on each
  // move so multiple moves between rAF flushes don't drop samples. The
  // lassoPoints state is updated (from this ref) only inside the rAF.
  const lassoPointsRef = useRef<Point[]>([])

  // Get projectId for saving to database
  const projectId = useWorkflowStore((s) => s.projectId)

  const [imageLoaded, setImageLoaded] = useState(false)
  const [savedToDb, setSavedToDb] = useState<Set<string>>(new Set()) // Track which refs are saved to DB
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null)
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("lasso")
  const [drawing, setDrawing] = useState(false)
  const [currentRect, setCurrentRect] = useState<DrawRect | null>(null)
  const [lassoPoints, setLassoPoints] = useState<Point[]>([])
  const [pending, setPending] = useState<PendingExtraction | null>(null)
  const [references, setReferences] = useState<readonly ExtractedReference[]>(existingReferences)
  const [saving, setSaving] = useState(false)
  // The cut-out's upload: its progress with Cancel, or a failure with Retry, shows under the form.
  const { upload, uploadId, discard } = useFileUpload()
  // Closed: an upload still going is given up, so nothing is added after the dialog is gone.
  useEffect(() => {
    if (!isOpen) discard()
  }, [isOpen, discard])
  const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState<string | null>(null)
  const [nameInput, setNameInput] = useState("")
  const [typeInput, setTypeInput] = useState<"character" | "location" | "object">("character")

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setReferences(existingReferences)
      setPending(null)
      setCurrentRect(null)
      setLassoPoints([])
      lassoPointsRef.current = []
      setError(null)
      setImageLoaded(false)
      setImgSize(null)
      setSavedToDb(new Set())
    }
  }, [isOpen, existingReferences])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape") {
      if (pending) {
        setPending(null)
        setCurrentRect(null)
        setLassoPoints([])
        lassoPointsRef.current = []
      } else {
        onClose()
      }
    }
  }, [onClose, pending])

  useEffect(() => {
    if (!isOpen) return
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [isOpen, handleKeyDown])

  // Flush the pending selection geometry (state + canvas redraw) inside a
  // single rAF; skip scheduling if a frame is already queued so a burst of
  // mousemoves collapses to one paint per frame. Plain function (not
  // memoized) so the rAF callback always closes over the CURRENT drawOverlay
  // — that closure reads `drawing`/`references`, so a stale capture would
  // change the rendered overlay.
  function scheduleDraw() {
    if (rafIdRef.current !== null) return
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null
      const pending = pendingDrawRef.current
      if (!pending) return
      pendingDrawRef.current = null
      if (pending.rect) setCurrentRect(pending.rect)
      else setLassoPoints(pending.lasso)
      drawOverlay(pending.rect, pending.lasso)
    })
  }

  // Cancel any queued frame on unmount so it can't fire after teardown.
  useEffect(() => () => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
  }, [])

  function handleImageLoad() {
    const img = imgElRef.current
    if (!img) return
    setImageLoaded(true)
    setImgSize({ w: img.naturalWidth, h: img.naturalHeight })
  }

  // Sync canvas size to match displayed image
  useEffect(() => {
    if (!imageLoaded) return
    const raf = requestAnimationFrame(() => syncCanvasSize())
    return () => cancelAnimationFrame(raf)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageLoaded, imgSize])

  function syncCanvasSize() {
    const img = imgElRef.current
    const canvas = canvasRef.current
    if (!img || !canvas) return
    const { width, height } = img.getBoundingClientRect()
    canvas.width = width
    canvas.height = height
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    drawOverlay(null, [])
  }

  function getScale(): { scaleX: number; scaleY: number } {
    const img = imgElRef.current
    const canvas = canvasRef.current
    if (!img || !canvas) return { scaleX: 1, scaleY: 1 }
    return {
      scaleX: img.naturalWidth / canvas.width,
      scaleY: img.naturalHeight / canvas.height,
    }
  }

  function drawOverlay(rect: DrawRect | null, lasso: Point[]) {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    // Draw existing reference boxes
    const { scaleX, scaleY } = getScale()
    for (const ref of references) {
      if (ref.sourceSceneIndex === sceneIndex) {
        const x = ref.boundingBox.x / scaleX
        const y = ref.boundingBox.y / scaleY
        const bw = ref.boundingBox.width / scaleX
        const bh = ref.boundingBox.height / scaleY
        ctx.strokeStyle = ref.type === "character" ? "#a855f7" : "#3b82f6"
        ctx.lineWidth = 2
        ctx.setLineDash([])
        ctx.strokeRect(x, y, bw, bh)
        const label = ref.name
        ctx.font = "bold 11px sans-serif"
        const metrics = ctx.measureText(label)
        ctx.fillStyle = ref.type === "character" ? "rgba(168,85,247,0.85)" : "rgba(59,130,246,0.85)"
        ctx.fillRect(x, y - 16, metrics.width + 6, 16)
        ctx.fillStyle = "#fff"
        ctx.fillText(label, x + 3, y - 4)
      }
    }

    // Draw rectangle selection
    if (rect) {
      const x = Math.min(rect.startX, rect.endX)
      const y = Math.min(rect.startY, rect.endY)
      const rw = Math.abs(rect.endX - rect.startX)
      const rh = Math.abs(rect.endY - rect.startY)
      ctx.strokeStyle = "#ef4444"
      ctx.lineWidth = 2
      ctx.setLineDash([6, 3])
      ctx.strokeRect(x, y, rw, rh)
      ctx.setLineDash([])
      ctx.fillStyle = "rgba(0,0,0,0.25)"
      ctx.fillRect(0, 0, canvas.width, y)
      ctx.fillRect(0, y + rh, canvas.width, canvas.height - y - rh)
      ctx.fillRect(0, y, x, rh)
      ctx.fillRect(x + rw, y, canvas.width - x - rw, rh)
    }

    // Draw lasso path
    if (lasso.length > 0) {
      ctx.beginPath()
      ctx.moveTo(lasso[0].x, lasso[0].y)
      for (let i = 1; i < lasso.length; i++) {
        ctx.lineTo(lasso[i].x, lasso[i].y)
      }
      // If not actively drawing, close the path
      if (!drawing && lasso.length > 2) {
        ctx.closePath()
      }
      ctx.strokeStyle = "#ef4444"
      ctx.lineWidth = 2
      ctx.setLineDash([])
      ctx.stroke()

      // Fill with semi-transparent while drawing
      if (lasso.length > 2) {
        ctx.fillStyle = "rgba(239,68,68,0.1)"
        ctx.fill()
      }

      // Draw points
      for (const p of lasso) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2)
        ctx.fillStyle = "#ef4444"
        ctx.fill()
      }
    }
  }

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    if (pending) return
    const canvas = canvasRef.current
    if (!canvas) return
    const r = canvas.getBoundingClientRect()
    // Cache the rect for the duration of this drag — handleMouseMove reads it
    // from the ref instead of forcing a layout read every event.
    canvasRectRef.current = r
    const x = e.clientX - r.left
    const y = e.clientY - r.top

    if (selectionMode === "rectangle") {
      setDrawing(true)
      setCurrentRect({ startX: x, startY: y, endX: x, endY: y })
      setLassoPoints([])
      lassoPointsRef.current = []
    } else {
      // Lasso mode
      setDrawing(true)
      lassoPointsRef.current = [{ x, y }]
      setLassoPoints([{ x, y }])
      setCurrentRect(null)
    }
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    if (!drawing) return
    const canvas = canvasRef.current
    if (!canvas) return
    // Read the rect from the drag-scoped cache (set on mousedown) instead of
    // forcing a layout read on every event.
    const r = canvasRectRef.current ?? canvas.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top

    if (selectionMode === "rectangle" && currentRect) {
      const newRect = { ...currentRect, endX: x, endY: y }
      // Stash the latest geometry; setState + redraw happen once per rAF.
      pendingDrawRef.current = { rect: newRect, lasso: [] }
      scheduleDraw()
    } else if (selectionMode === "lasso") {
      // Sample points (skip if too close to last point). Accumulate
      // synchronously in the ref so samples aren't lost between rAF flushes.
      const points = lassoPointsRef.current
      const last = points[points.length - 1]
      if (last) {
        const dist = Math.sqrt((x - last.x) ** 2 + (y - last.y) ** 2)
        if (dist < 4) return
      }
      const newPoints = [...points, { x, y }]
      lassoPointsRef.current = newPoints
      pendingDrawRef.current = { rect: null, lasso: newPoints }
      scheduleDraw()
    }
  }

  function handleMouseUp() {
    if (!drawing) return
    setDrawing(false)
    // Drag is over — drop the cached rect and cancel any frame queued by the
    // last mousemove. We flush the pending geometry into state directly so the
    // final selection isn't a frame behind the latest move.
    canvasRectRef.current = null
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    const pending = pendingDrawRef.current
    pendingDrawRef.current = null
    // Use the authoritative geometry from the in-flight drag (refs/pending),
    // falling back to committed state when no frame was queued.
    const finalRect = pending?.rect ?? currentRect
    const finalLasso = selectionMode === "lasso" ? lassoPointsRef.current : lassoPoints
    if (finalRect !== currentRect) setCurrentRect(finalRect)
    if (selectionMode === "lasso" && finalLasso !== lassoPoints) setLassoPoints(finalLasso)

    if (selectionMode === "rectangle" && finalRect) {
      const w = Math.abs(finalRect.endX - finalRect.startX)
      const h = Math.abs(finalRect.endY - finalRect.startY)
      if (w < 20 || h < 20) {
        setCurrentRect(null)
        drawOverlay(null, [])
        return
      }
      finishSelection({ mode: "rectangle", rect: finalRect })
    } else if (selectionMode === "lasso" && finalLasso.length >= 3) {
      // Close the lasso and check size
      const { scaleX, scaleY } = getScale()
      const naturalPoints = finalLasso.map((p) => ({ x: p.x * scaleX, y: p.y * scaleY }))
      const bbox = polygonBoundingBox(naturalPoints)
      if (bbox.width < 20 || bbox.height < 20) {
        lassoPointsRef.current = []
        setLassoPoints([])
        drawOverlay(null, [])
        return
      }
      // Redraw with closed path
      drawOverlay(null, finalLasso)
      finishSelection({ mode: "lasso", lassoPoints: finalLasso })
    } else {
      lassoPointsRef.current = []
      setLassoPoints([])
      drawOverlay(null, [])
    }
  }

  function finishSelection(sel: { mode: SelectionMode; rect?: DrawRect; lassoPoints?: Point[] }) {
    const existingNames = new Set(references.map((r) => r.name))
    const suggestion = sceneCharacters.find((c) => !existingNames.has(c)) ?? ""

    setPending({
      ...sel,
      name: suggestion,
      type: "character",
    })
    setNameInput(suggestion)
    setTypeInput("character")
  }

  async function handleConfirmExtraction() {
    if (!pending || !nameInput.trim()) return
    const img = imgElRef.current
    if (!img) return
    setError(null)
    setSaving(true)

    try {
      const { scaleX, scaleY } = getScale()
      let blob: Blob
      let boundingBox: { x: number; y: number; width: number; height: number }

      if (pending.mode === "rectangle" && pending.rect) {
        const x = Math.min(pending.rect.startX, pending.rect.endX) * scaleX
        const y = Math.min(pending.rect.startY, pending.rect.endY) * scaleY
        const w = Math.abs(pending.rect.endX - pending.rect.startX) * scaleX
        const h = Math.abs(pending.rect.endY - pending.rect.startY) * scaleY

        if (w < 64 || h < 64) {
          setError(tx("editor.selectionTooSmall"))
          setSaving(false)
          return
        }

        boundingBox = { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) }
        blob = await cropImageElementToBlob(img, boundingBox)
      } else if (pending.mode === "lasso" && pending.lassoPoints) {
        const naturalPoints = pending.lassoPoints.map((p) => ({
          x: p.x * scaleX,
          y: p.y * scaleY,
        }))
        boundingBox = polygonBoundingBox(naturalPoints)

        if (boundingBox.width < 64 || boundingBox.height < 64) {
          setError(tx("editor.selectionTooSmall"))
          setSaving(false)
          return
        }

        blob = await cropPolygonToBlob(img, naturalPoints)
      } else {
        setSaving(false)
        return
      }

      const { url } = await upload(new File([blob], "crop.png", { type: blob.type || "image/png" }))

      // Get user ID for database save
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      const userId = user?.id

      const refId = crypto.randomUUID()
      const assetName = nameInput.trim()

      // Save to database based on type
      if (projectId) {
        const nodeId = `extracted-${refId}` // Generate a nodeId for the database

        if (typeInput === "character") {
          await saveCharacter({
            userId,
            nodeId,
            projectId,
            name: assetName,
            sourceImageUrl: url,
            description: `Extracted from scene ${sceneIndex + 1}`,
            style: "realistic",
          })
        } else if (typeInput === "object") {
          await saveObject({
            userId,
            nodeId,
            projectId,
            name: assetName,
            sourceImageUrl: url,
            description: `Extracted from scene ${sceneIndex + 1}`,
            category: "other",
            style: "realistic",
          })
        } else if (typeInput === "location") {
          await saveLocation({
            userId,
            nodeId,
            projectId,
            name: assetName,
            sourceImageUrl: url,
            description: `Extracted from scene ${sceneIndex + 1}`,
            category: "other",
            style: "realistic",
          })
        }

        // Track that this ref was saved to DB
        setSavedToDb(prev => new Set([...prev, refId]))
      }

      const newRef: ExtractedReference = {
        id: refId,
        name: assetName,
        type: typeInput,
        imageUrl: url,
        sourceSceneIndex: sceneIndex,
        boundingBox,
      }

      setReferences([...references, newRef])
      setPending(null)
      setCurrentRect(null)
      setLassoPoints([])
      lassoPointsRef.current = []
    } catch (err) {
      if (isUploadCancelled(err)) return
      setError(withWalletNote(err, err instanceof Error ? err.message : tx("editor.extractFailed")))
    } finally {
      setSaving(false)
    }
  }

  function handleDeleteReference(id: string) {
    setReferences(references.filter((r) => r.id !== id))
  }

  function handleSave() {
    onSave(references)
    onClose()
  }

  function handleCancelPending() {
    discard()
    setPending(null)
    setCurrentRect(null)
    setLassoPoints([])
    lassoPointsRef.current = []
    drawOverlay(null, [])
  }

  // Redraw overlay when references change
  useEffect(() => {
    if (imageLoaded) drawOverlay(currentRect, lassoPoints)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [references, imageLoaded])

  if (!isOpen) return null

  const characters = references.filter((r) => r.type === "character")
  const locations = references.filter((r) => r.type === "location")
  const objects = references.filter((r) => r.type === "object")

  return createPortal(
    <div role="presentation"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        className="relative w-[90vw] max-w-3xl max-h-[90vh] bg-background border rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <div className="flex items-center gap-2">
            <Scissors className="w-4 h-4 text-purple-500" />
            <h2 className="text-sm font-semibold">{t("editor.extractRefsTitle", { n: sceneIndex + 1 })}</h2>
          </div>
          {suggestedMessage && (
            <p className="text-xs text-orange-500 font-medium">{suggestedMessage}</p>
          )}
          <div className="flex items-center gap-2">
            {/* Selection mode toggle */}
            <div className="flex rounded-md border overflow-hidden">
              <button
                type="button"
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium transition-colors ${
                  selectionMode === "lasso" ? "bg-cta text-primary-foreground" : "bg-muted hover:bg-muted/80"
                }`}
                onClick={() => setSelectionMode("lasso")}
                title={t("editor.lassoSelectionTitle")}
              >
                <Pen className="w-3 h-3" /> {t("editor.lasso")}
              </button>
              <button
                type="button"
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium transition-colors ${
                  selectionMode === "rectangle" ? "bg-cta text-primary-foreground" : "bg-muted hover:bg-muted/80"
                }`}
                onClick={() => setSelectionMode("rectangle")}
                title={t("editor.rectSelectionTitle")}
              >
                <Square className="w-3 h-3" /> {t("editor.rect")}
              </button>
            </div>
            <button aria-label={t("common.close")} type="button" onClick={onClose} className="p-1 rounded-md hover:bg-muted">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Image + canvas overlay area */}
        <div className="flex-1 overflow-auto p-4">
          <div className="relative flex justify-center">
            <img
              ref={imgElRef}
              src={getImageProxyUrl(imageUrl)}
              crossOrigin="anonymous"
              alt={t("editor.sceneAlt", { n: sceneIndex + 1 })}
              className="max-w-full max-h-[500px] rounded-md border object-contain"
              onLoad={handleImageLoad}
            />
            {imageLoaded && (
              <canvas
                ref={canvasRef}
                className={`absolute top-0 left-1/2 -translate-x-1/2 rounded-md ${
                  pending ? "cursor-not-allowed" : selectionMode === "lasso" ? "cursor-crosshair" : "cursor-crosshair"
                }`}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={() => { if (drawing) handleMouseUp() }}
              />
            )}
          </div>

          {!pending && imageLoaded && (
            <p className="text-xs text-muted-foreground text-center mt-2">
              {selectionMode === "lasso"
                ? t("editor.lassoHint")
                : t("editor.rectHint")}
            </p>
          )}

          {!imageLoaded && (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          )}

          {/* Pending extraction form */}
          {pending && (
            <div className="mt-3 p-3 rounded-lg border bg-muted/30">
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  placeholder={t("editor.refNamePlaceholder")}
                  className="flex-1 h-8 px-3 text-sm rounded-md border bg-background outline-none focus:ring-1 focus:ring-purple-500"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleConfirmExtraction() }}
                  // eslint-disable-next-line jsx-a11y/no-autofocus -- the field appears when the user finishes marking a region to name it
                  autoFocus
                />
                <div className="flex rounded-md border overflow-hidden">
                  <button
                    type="button"
                    className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      typeInput === "character" ? "bg-purple-600 text-white" : "bg-muted hover:bg-muted/80"
                    }`}
                    onClick={() => setTypeInput("character")}
                  >
                    <User className="w-3 h-3" /> {t("assetlib.typeCharacter")}
                  </button>
                  <button
                    type="button"
                    className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      typeInput === "location" ? "bg-blue-600 text-white" : "bg-muted hover:bg-muted/80"
                    }`}
                    onClick={() => setTypeInput("location")}
                  >
                    <MapPin className="w-3 h-3" /> {t("assetlib.typeLocation")}
                  </button>
                  <button
                    type="button"
                    className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      typeInput === "object" ? "bg-emerald-600 text-white" : "bg-muted hover:bg-muted/80"
                    }`}
                    onClick={() => setTypeInput("object")}
                  >
                    <Box className="w-3 h-3" /> {t("assetlib.typeObject")}
                  </button>
                </div>
                <button
                  type="button"
                  className="h-8 px-4 text-xs font-medium rounded-md bg-cta text-primary-foreground hover:bg-cta-hover disabled:opacity-50"
                  disabled={!nameInput.trim() || saving}
                  onClick={handleConfirmExtraction}
                >
                  {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : t("common.add")}
                </button>
                <button
                  type="button"
                  className="h-8 px-3 text-xs rounded-md border hover:bg-muted"
                  onClick={handleCancelPending}
                >
                  {t("common.cancel")}
                </button>
              </div>
              <UploadStatus uploadId={uploadId} className="mt-2" />
              {error && (
                <div className="flex items-center gap-1.5 mt-2 text-xs text-amber-500">
                  <AlertTriangle className="w-3 h-3" /> {error}
                </div>
              )}
              <WalletRefusalNote refusal={walletRefusalFor(error)} className="mt-2" />
            </div>
          )}

          {/* Extracted references */}
          {characters.length > 0 && (
            <div className="mt-4">
              <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{t("assetlib.tabCharacters")}</span>
              <div className="flex flex-wrap gap-2 mt-1.5">
                {characters.map((ref) => (
                  <div key={ref.id} className="flex items-center gap-2 p-1.5 pe-2 rounded-lg border bg-muted/30">
                    <CachedImage src={ref.imageUrl} alt={ref.name} className="w-10 h-10 rounded object-cover" thumbnail thumbnailWidth={80} />
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">{ref.name}</span>
                      {savedToDb.has(ref.id) && (
                        <span className="text-[11px] text-emerald-600 flex items-center gap-0.5">
                          <Check className="w-2.5 h-2.5" /> {t("editor.savedToLibrary")}
                        </span>
                      )}
                    </div>
                    <button aria-label={t("common.remove")}
                      type="button"
                      className="p-0.5 rounded hover:bg-muted"
                      onClick={() => handleDeleteReference(ref.id)}
                    >
                      <X className="w-3 h-3 text-muted-foreground" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {locations.length > 0 && (
            <div className="mt-3">
              <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{t("assetlib.tabLocations")}</span>
              <div className="flex flex-wrap gap-2 mt-1.5">
                {locations.map((ref) => (
                  <div key={ref.id} className="flex items-center gap-2 p-1.5 pe-2 rounded-lg border bg-muted/30">
                    <CachedImage src={ref.imageUrl} alt={ref.name} className="w-10 h-10 rounded object-cover" thumbnail thumbnailWidth={80} />
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">{ref.name}</span>
                      {savedToDb.has(ref.id) && (
                        <span className="text-[11px] text-emerald-600 flex items-center gap-0.5">
                          <Check className="w-2.5 h-2.5" /> {t("editor.savedToLibrary")}
                        </span>
                      )}
                    </div>
                    <button aria-label={t("common.remove")}
                      type="button"
                      className="p-0.5 rounded hover:bg-muted"
                      onClick={() => handleDeleteReference(ref.id)}
                    >
                      <X className="w-3 h-3 text-muted-foreground" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {objects.length > 0 && (
            <div className="mt-3">
              <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{t("explore.tabObjects")}</span>
              <div className="flex flex-wrap gap-2 mt-1.5">
                {objects.map((ref) => (
                  <div key={ref.id} className="flex items-center gap-2 p-1.5 pe-2 rounded-lg border bg-muted/30">
                    <CachedImage src={ref.imageUrl} alt={ref.name} className="w-10 h-10 rounded object-cover" thumbnail thumbnailWidth={80} />
                    <div className="flex flex-col">
                      <span className="text-xs font-medium">{ref.name}</span>
                      {savedToDb.has(ref.id) && (
                        <span className="text-[11px] text-emerald-600 flex items-center gap-0.5">
                          <Check className="w-2.5 h-2.5" /> {t("editor.savedToLibrary")}
                        </span>
                      )}
                    </div>
                    <button aria-label={t("common.remove")}
                      type="button"
                      className="p-0.5 rounded hover:bg-muted"
                      onClick={() => handleDeleteReference(ref.id)}
                    >
                      <X className="w-3 h-3 text-muted-foreground" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t">
          <span className="text-xs text-muted-foreground">
            {references.length === 1
              ? t("editor.refsExtractedOne", { n: references.length })
              : t("editor.refsExtracted", { n: references.length })}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="h-8 px-4 text-xs rounded-md border hover:bg-muted"
              onClick={onClose}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="h-8 px-4 text-xs font-medium rounded-md bg-cta text-primary-foreground hover:bg-cta-hover"
              onClick={handleSave}
            >
              {t("editor.saveReferences")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
