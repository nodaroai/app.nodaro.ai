"use client"

import { CoverButton } from "@/components/ui/cover-button"
import { useState, useCallback, useEffect, useRef } from "react"
import { createPortal } from "react-dom"
import { X, Loader2, Trash2, Plus, Maximize2, Sparkles, Expand } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { withRunInFlight } from "@/hooks/run-in-flight"
import { generateObjectAsset, getJobStatusLean, deleteObject, generateImage, saveObject } from "@/lib/api"
import { useAuth } from "@/hooks/use-auth"
import { createClient } from "@/lib/supabase"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { entityStyleLabel } from "@/lib/entity-profile-labels"
import type { ObjectNodeData, ObjectAssetItem } from "@/types/nodes"
import { CachedImage } from "@/components/ui/cached-image"
import { walletOfferToastOptions } from "@/lib/wallet-refusal-copy"

type TabType = "main" | "angles" | "materials" | "variations" | "custom"

const TABS: readonly { readonly id: TabType; readonly labelKey: MessageKey }[] = [
  { id: "main", labelKey: "entity.tabMain" },
  { id: "angles", labelKey: "entity.tabAngles" },
  { id: "materials", labelKey: "entity.tabMaterials" },
  { id: "variations", labelKey: "entity.tabVariations" },
  { id: "custom", labelKey: "common.custom" },
]

const CATEGORY_LABEL_KEYS: Record<string, MessageKey> = {
  furniture: "entity.objCatFurniture",
  vehicle: "entity.objCatVehicle",
  weapon: "entity.objCatWeapon",
  food: "entity.objCatFood",
  clothing: "entity.objCatClothing",
  electronics: "entity.objCatElectronics",
  nature: "entity.objCatNature",
  tool: "entity.objCatTool",
  animal: "entity.objCatAnimal",
  other: "entity.objCatOther",
}

interface ObjectPageModalProps {
  readonly objectNodeId: string
  readonly onClose: () => void
}

function startDrag(e: React.DragEvent, imageUrl: string, onDragStart?: () => void) {
  e.dataTransfer.setData("application/nodaro-image", imageUrl)
  e.dataTransfer.effectAllowed = "copy"
  onDragStart?.()
}

function InlineDeleteConfirm({
  onCancel,
  onConfirm,
}: {
  readonly onCancel: () => void
  readonly onConfirm: () => void
}) {
  const t = useT()
  return (
    <span className="flex items-center gap-1 text-[11px]">
      <span className="text-red-500 font-medium">{t("entity.deleteQuestion")}</span>
      <button
        type="button"
        className="px-1.5 py-0.5 rounded text-[11px] bg-muted hover:bg-muted/80 text-muted-foreground"
        onClick={(e) => { e.stopPropagation(); onCancel() }}
      >
        {t("common.cancel")}
      </button>
      <button
        type="button"
        className="px-1.5 py-0.5 rounded text-[11px] bg-red-500/90 hover:bg-red-500 text-white"
        onClick={(e) => { e.stopPropagation(); onConfirm() }}
      >
        {t("common.delete")}
      </button>
    </span>
  )
}

function DraggableImage({
  src,
  label,
  onEnlarge,
  onAddToCanvas,
  onDragStarted,
  onDragEnded,
  confirmingDelete,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  isMainImage,
}: {
  readonly src: string
  readonly label?: string
  readonly onEnlarge: (url: string) => void
  readonly onAddToCanvas?: (url: string) => void
  readonly onDragStarted?: () => void
  readonly onDragEnded?: () => void
  readonly confirmingDelete?: boolean
  readonly onRequestDelete?: () => void
  readonly onCancelDelete?: () => void
  readonly onConfirmDelete?: () => void
  readonly isMainImage?: boolean
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative group">
        <button type="button" onClick={() => onEnlarge(src)} aria-label={t("common.select")} className="block w-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
          src={src}
          alt={label ?? t("entity.objectImageAlt")}
          draggable
          onDragStart={(e) => startDrag(e, src, onDragStarted)}
          onDragEnd={() => onDragEnded?.()}
          className={cn(
            "w-full rounded-lg cursor-pointer border border-border hover:border-emerald-500/50 transition-colors",
            isMainImage ? "max-h-[400px] object-contain" : "aspect-square object-cover"
          )}
          thumbnail
          thumbnailWidth={800}
        /></button>
        {/* Add to canvas button */}
        {onAddToCanvas && (
          <button
            type="button"
            className="absolute bottom-1 end-1 w-6 h-6 flex items-center justify-center bg-emerald-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity shadow-md hover:bg-emerald-600"
            onClick={(e) => { e.stopPropagation(); onAddToCanvas(src) }}
            aria-label={t("entity.addToCanvas")}
            title={t("entity.addToCanvas")}
          >
            <Plus className="w-4 h-4" />
          </button>
        )}
        {/* Enlarge button */}
        <button
          type="button"
          className="absolute bottom-1 start-1 p-1 rounded bg-black/60 hover:bg-black/80 text-white opacity-0 group-hover:opacity-100 transition-opacity"
          onClick={(e) => { e.stopPropagation(); onEnlarge(src) }}
          aria-label={t("entity.enlargeImage")}
          title={t("common.enlarge")}
        >
          <Maximize2 className="w-3 h-3" />
        </button>
        {onRequestDelete && !confirmingDelete && (
          <button
            type="button"
            className="absolute top-1 end-1 p-1 rounded bg-black/60 hover:bg-red-500/90 text-white opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.stopPropagation(); onRequestDelete() }}
            aria-label={t("entity.deleteImage")}
            title={t("common.delete")}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
      {confirmingDelete ? (
        <InlineDeleteConfirm onCancel={onCancelDelete!} onConfirm={onConfirmDelete!} />
      ) : (
        label && <p className="text-xs text-muted-foreground text-center truncate">{label}</p>
      )}
    </div>
  )
}

function AssetGrid({
  items,
  onEnlarge,
  onAddToCanvas,
  onDragStarted,
  onDragEnded,
  emptyMessage,
  confirmingIndex,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  readonly items: readonly ObjectAssetItem[]
  readonly onEnlarge: (url: string) => void
  readonly onAddToCanvas?: (url: string) => void
  readonly onDragStarted?: () => void
  readonly onDragEnded?: () => void
  readonly emptyMessage: string
  readonly confirmingIndex: number | null
  readonly onRequestDelete: (index: number) => void
  readonly onCancelDelete: () => void
  readonly onConfirmDelete: (index: number) => void
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-12">
        {emptyMessage}
      </p>
    )
  }
  return (
    <div className="grid grid-cols-3 gap-4">
      {items.map((item, i) => (
        <DraggableImage
          key={`${item.name}-${i}`}
          src={item.url}
          label={item.name}
          onEnlarge={onEnlarge}
          onAddToCanvas={onAddToCanvas}
          onDragStarted={onDragStarted}
          onDragEnded={onDragEnded}
          confirmingDelete={confirmingIndex === i}
          onRequestDelete={() => onRequestDelete(i)}
          onCancelDelete={onCancelDelete}
          onConfirmDelete={() => onConfirmDelete(i)}
        />
      ))}
    </div>
  )
}

export function ObjectPageModal({ objectNodeId, onClose }: ObjectPageModalProps) {
  const t = useT()
  const { user } = useAuth()
  const [activeTab, setActiveTab] = useState<TabType>("main")
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [customPrompt, setCustomPrompt] = useState("")
  const [generating, setGenerating] = useState(false)
  const [confirmingAssetDelete, setConfirmingAssetDelete] = useState<number | null>(null)
  const [confirmingObjectDelete, setConfirmingObjectDelete] = useState(false)
  const [deletingObject, setDeletingObject] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [isRefining, setIsRefining] = useState(false)
  const [refinedResults, setRefinedResults] = useState<string[]>([])
  const [showRefinePicker, setShowRefinePicker] = useState(false)
  const [selectedRefinedIndex, setSelectedRefinedIndex] = useState<number | null>(null)
  const [refineLightboxSrc, setRefineLightboxSrc] = useState<string | null>(null)
  const [refinementCompleted, setRefinementCompleted] = useState(false)
  const [generatingAllAssets, setGeneratingAllAssets] = useState(false)

  const nodes = useWorkflowStore((s) => s.nodes)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const deleteNode = useWorkflowStore((s) => s.deleteNode)
  const addNode = useWorkflowStore((s) => s.addNode)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const projectId = useWorkflowStore((s) => s.projectId)

  // Refine's images wait on the person, and only the pick writes the node, so
  // the run's mark stays until an image is picked or the picker is closed
  // (T100: a read-only freeze waits for it). Closing the page leaves nobody to
  // pick, so it lets the mark go too.
  const refineMark = useRef<(() => void) | null>(null)
  const pageOpen = useRef(true)
  const releaseRefineMark = useCallback(() => {
    refineMark.current?.()
    refineMark.current = null
  }, [])
  useEffect(() => {
    pageOpen.current = true
    return () => {
      pageOpen.current = false
      releaseRefineMark()
    }
  }, [releaseRefineMark])
  const closeRefinePicker = useCallback(() => {
    setShowRefinePicker(false)
    releaseRefineMark()
  }, [releaseRefineMark])

  // Find node and derive data (used by hooks below)
  const node = nodes.find((n) => n.id === objectNodeId)
  const data = (node?.type === "object" ? node.data : null) as ObjectNodeData | null
  const activeResult = data ? (data.generatedResults ?? [])[data.activeResultIndex ?? 0] : null
  const mainImageUrl = activeResult?.url ?? data?.sourceImageUrl ?? null

  // Add image to canvas as generate-image node with result already set
  const handleAddImageToCanvas = useCallback((imageUrl: string) => {
    // Position to the right of existing nodes
    const maxX = nodes.length > 0
      ? Math.max(...nodes.map((n) => n.position.x)) + 300
      : 200
    const avgY = nodes.length > 0
      ? nodes.reduce((sum, n) => sum + n.position.y, 0) / nodes.length
      : 200

    // Create generate-image node with the image already set as a result
    const nodeId = addNode("generate-image", { x: maxX, y: avgY }, {
      generatedResults: [{
        url: imageUrl,
        timestamp: new Date().toISOString(),
        jobId: `imported-${Date.now()}`,
      }],
      activeResultIndex: 0,
      executionStatus: "completed",
      generatedImageUrl: imageUrl,
    })
    if (nodeId) {
      selectNode(nodeId)
      toast.success(tx("entity.imageAddedToCanvas"))
      onClose()
    }
  }, [nodes, addNode, selectNode, onClose])

  // Refine object image - generate 4 clean versions
  const handleRefine = useCallback(() => withRunInFlight(objectNodeId, async (mark) => {
    if (!mainImageUrl || !data) {
      toast.error(tx("entity.noImageToRefine"))
      return
    }

    setIsRefining(true)
    setRefinedResults([])

    try {
      const objectName = data.objectName || "object"
      const description = data.description || ""

      const refinePrompt = `${objectName}${description ? `, ${description}` : ""}
Product photo, centered, clean white background,
studio lighting, front view, high quality,
no shadows, professional product photography`

      toast.info(tx("entity.generatingRefined"))

      // Generate 4 variations
      const results: string[] = []
      for (let i = 0; i < 4; i++) {
        try {
          const { jobId } = await generateImage(refinePrompt, [mainImageUrl], undefined, undefined, undefined, user?.id)

          // Poll for result
          const imageUrl = await new Promise<string>((resolve, reject) => {
            const interval = setInterval(async () => {
              try {
                const job = await getJobStatusLean(jobId)
                if (job.status === "completed") {
                  clearInterval(interval)
                  resolve(job.output_data?.imageUrl ?? "")
                } else if (job.status === "failed") {
                  clearInterval(interval)
                  reject(new Error(job.error_message ?? tx("common.failed")))
                }
              } catch (err) {
                clearInterval(interval)
                reject(err)
              }
            }, 2000)
          })

          if (imageUrl) {
            results.push(imageUrl)
            setRefinedResults([...results])
          }
        } catch {
          // Silently skip — continues generating remaining images
        }
      }

      if (results.length === 0) {
        throw new Error(tx("entity.noRefinedGenerated"))
      }

      // The node stays marked while the images wait to be picked.
      if (pageOpen.current) {
        releaseRefineMark()
        refineMark.current = mark.keep()
      }
      setShowRefinePicker(true)
      setSelectedRefinedIndex(null)
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : tx("lib.unknownError")
      // Check for content moderation error (E005)
      if (errorMessage.includes("E005") || errorMessage.toLowerCase().includes("flagged as sensitive")) {
        toast.error(tx("entity.moderationErrorTitle"), {
          description: tx("entity.moderationErrorObjectDesc"),
        })
      } else {
        toast.error(tx("entity.refineObjectFailed"), {
          description: errorMessage,
          ...walletOfferToastOptions(err, errorMessage),
        })
      }
    } finally {
      setIsRefining(false)
    }
  }), [objectNodeId, mainImageUrl, data, user?.id, releaseRefineMark])

  // Handle selecting a refined image
  const handleSelectRefined = useCallback(async (imageUrl: string) => {
    if (!data) return

    // Add to generatedResults
    const newResult = {
      url: imageUrl,
      timestamp: new Date().toISOString(),
      jobId: `refined-${Date.now()}`,
    }

    const updatedResults = [...(data.generatedResults ?? []), newResult]
    const newIndex = updatedResults.length - 1

    updateNodeData(objectNodeId, {
      generatedResults: updatedResults,
      activeResultIndex: newIndex,
      sourceImageUrl: imageUrl,
    })
    // The pick is on the node: Refine's run is over.
    releaseRefineMark()

    // Update in database if persisted
    if (data.objectDbId && projectId) {
      try {
        // Get user ID to ensure it's preserved in the update
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()

        await saveObject({
          id: data.objectDbId, // Pass ID to trigger UPDATE instead of INSERT
          userId: user?.id, // CRITICAL: Must pass userId to preserve ownership
          nodeId: objectNodeId,
          projectId,
          name: data.objectName,
          sourceImageUrl: imageUrl,
          description: data.description,
          category: data.category,
          style: data.style,
        })
        // Saved successfully
      } catch {
        toast.error(tx("entity.saveRefinedFailed"))
      }
    }

    setShowRefinePicker(false)
    setRefinedResults([])
    setRefinementCompleted(true)
    toast.success(tx("entity.refinedSelected"))
  }, [data, objectNodeId, projectId, updateNodeData, releaseRefineMark])

  // Generate all object assets (angles, materials, variations)
  const handleGenerateAllAssets = useCallback(() => withRunInFlight(objectNodeId, async () => {
    if (!mainImageUrl || !data) {
      toast.error(tx("entity.noImageAvailable"))
      return
    }
    const imageUrl = mainImageUrl

    setGeneratingAllAssets(true)
    setRefinementCompleted(false)
    toast.info(tx("entity.generatingAllObjectAssets"))

    const ASSET_TYPES = [
      { type: "angles" as const, variants: ["front", "side", "top", "back", "three-quarter"], names: ["Front", "Side", "Top", "Back", "Three-Quarter"], dataKey: "angles" },
      { type: "materials" as const, variants: ["wood", "metal", "glass", "plastic", "fabric", "stone"], names: ["Wood", "Metal", "Glass", "Plastic", "Fabric", "Stone"], dataKey: "materials" },
      { type: "variations" as const, variants: ["clean", "weathered", "damaged", "ornate", "minimal"], names: ["Clean", "Weathered", "Damaged", "Ornate", "Minimal"], dataKey: "variations" },
    ]

    // Track accumulated assets locally (since data from closure doesn't update between iterations)
    const accumulatedAssets: Record<string, ObjectAssetItem[]> = {
      angles: [...(data.angles ?? [])],
      materials: [...(data.materials ?? [])],
      variations: [...(data.variations ?? [])],
    }

    try {
      for (const assetConfig of ASSET_TYPES) {
        for (let i = 0; i < assetConfig.variants.length; i++) {
          const variant = assetConfig.variants[i]
          const variantName = assetConfig.names[i]

          try {
            const { jobId } = await generateObjectAsset({
              assetType: assetConfig.type,
              variant,
              name: data.objectName || "Object",
              description: data.description,
              category: data.category,
              style: data.style,
              sourceImageUrl: imageUrl,
              userId: user?.id,
            })

            // Poll for result
            const resultUrl = await new Promise<string>((resolve, reject) => {
              const interval = setInterval(async () => {
                try {
                  const job = await getJobStatusLean(jobId)
                  if (job.status === "completed") {
                    clearInterval(interval)
                    resolve(job.output_data?.imageUrl ?? "")
                  } else if (job.status === "failed") {
                    clearInterval(interval)
                    reject(new Error(job.error_message ?? tx("common.failed")))
                  }
                } catch (err) {
                  clearInterval(interval)
                  reject(err)
                }
              }, 2000)
            })

            if (resultUrl) {
              // Add to local accumulator and update node data
              const newAsset = { name: variantName, url: resultUrl }
              accumulatedAssets[assetConfig.dataKey].push(newAsset)
              updateNodeData(objectNodeId, {
                [assetConfig.dataKey]: [...accumulatedAssets[assetConfig.dataKey]],
              })
            }
          } catch {
            // Silently skip — continues generating remaining assets
          }
        }
      }

      toast.success(tx("entity.allObjectAssetsGenerated"))
    } catch (err) {
      const failureText = err instanceof Error ? err.message : tx("lib.unknownError")
      toast.error(tx("entity.someAssetsFailed"), {
        description: failureText,
        ...walletOfferToastOptions(err, failureText),
      })
    } finally {
      setGeneratingAllAssets(false)
    }
  }), [mainImageUrl, data, objectNodeId, updateNodeData, user?.id])

  // Map tab to data key for asset deletion
  const ASSET_DATA_KEYS: Record<string, string> = {
    angles: "angles",
    materials: "materials",
    variations: "variations",
    custom: "customVariations",
  }

  function handleDeleteAsset(index: number) {
    const dataKey = ASSET_DATA_KEYS[activeTab]
    if (!dataKey || !data) return

    if (activeTab === "custom") {
      const items = [...(data.customVariations ?? [])]
      items.splice(index, 1)
      updateNodeData(objectNodeId, { customVariations: items })
    } else {
      const items = [...((data as Record<string, unknown>)[dataKey] as ObjectAssetItem[])]
      items.splice(index, 1)
      updateNodeData(objectNodeId, { [dataKey]: items })
    }
    setConfirmingAssetDelete(null)
    toast.success(tx("entity.assetDeleted"))
  }

  async function handleDeleteObject() {
    if (!data) return
    setDeletingObject(true)
    try {
      // Delete from database if persisted
      if (data.objectDbId) {
        await deleteObject(data.objectDbId)
      }
      // Remove node from canvas
      deleteNode(objectNodeId)
      toast.success(tx("entity.objectPermanentlyDeleted", { name: data.objectName || tx("cfgext.entUnnamed") }))
      onClose()
    } catch (err) {
      const description = err instanceof Error ? err.message : tx("lib.unknownError")
      toast.error(tx("entity.deleteObjectFailed"), {
        description,
        ...walletOfferToastOptions(err, description),
      })
    } finally {
      setDeletingObject(false)
    }
  }

  const handleGenerateCustom = useCallback(() => withRunInFlight(objectNodeId, async () => {
    if (!customPrompt.trim()) return
    if (!mainImageUrl || !data) {
      toast.error(tx("entity.mainImageFirst"))
      return
    }

    setGenerating(true)
    try {
      const { jobId } = await generateObjectAsset({
        assetType: "custom",
        variant: customPrompt.trim(),
        name: data.objectName,
        description: data.description || undefined,
        category: data.category || undefined,
        style: data.style || undefined,
        sourceImageUrl: mainImageUrl,
        userId: user?.id,
      })

      toast.info(tx("entity.generatingCustomVariation"))

      const imageUrl = await new Promise<string>((resolve, reject) => {
        const interval = setInterval(async () => {
          try {
            const job = await getJobStatusLean(jobId)
            if (job.status === "completed") {
              clearInterval(interval)
              resolve(job.output_data?.imageUrl ?? "")
            } else if (job.status === "failed") {
              clearInterval(interval)
              reject(new Error(job.error_message ?? tx("common.failed")))
            }
          } catch (err) {
            clearInterval(interval)
            reject(err)
          }
        }, 2000)
      })

      const newVariation = {
        prompt: customPrompt.trim(),
        url: imageUrl,
        createdAt: new Date().toISOString(),
      }

      const updated = [...(data.customVariations ?? []), newVariation]
      updateNodeData(objectNodeId, { customVariations: updated })
      toast.success(tx("entity.customVariationGenerated"))
      setCustomPrompt("")
    } catch (err) {
      const failureText = err instanceof Error ? err.message : tx("lib.unknownError")
      toast.error(tx("entity.customVariationFailed"), {
        description: failureText,
        ...walletOfferToastOptions(err, failureText),
      })
    } finally {
      setGenerating(false)
    }
  }), [customPrompt, mainImageUrl, data, objectNodeId, updateNodeData, user?.id])

  // Reset confirming state when switching tabs
  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab)
    setConfirmingAssetDelete(null)
  }

  // Early return AFTER all hooks have been called (React hooks rule)
  if (!node || !data) return null

  return createPortal(
    <>
      <div role="presentation"
        className={cn(
          "fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm transition-opacity",
          isDragging && "pointer-events-none opacity-30"
        )}
        onClick={onClose}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- only stops a click inside the dialog from reaching the backdrop, which closes it; not a control */}
        <div
          role="dialog"
          aria-modal="true"
          className={cn(
            "bg-card rounded-xl w-[800px] max-w-[92vw] max-h-[88vh] flex flex-col shadow-2xl border",
            isDragging && "pointer-events-none"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="border-b px-6 py-4 flex items-center justify-between shrink-0">
            <div>
              <h2 className="text-lg font-semibold">
                {data.objectName || t("entity.unnamedObject")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {entityStyleLabel(data.style, t)} | {CATEGORY_LABEL_KEYS[data.category] ? t(CATEGORY_LABEL_KEYS[data.category]) : data.category}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {confirmingObjectDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-500 max-w-[260px]">
                    {data.objectName
                      ? t("entity.permanentDeleteConfirm", { name: data.objectName })
                      : t("entity.permanentDeleteConfirmThisObject")}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => setConfirmingObjectDelete(false)}
                    disabled={deletingObject}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleDeleteObject}
                    disabled={deletingObject}
                  >
                    {deletingObject ? (
                      <Loader2 className="w-4 h-4 animate-spin me-1.5" />
                    ) : (
                      <Trash2 className="w-4 h-4 me-1.5" />
                    )}
                    {t("entity.deleteForever")}
                  </Button>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-red-500 hover:text-red-600 hover:bg-red-500/10"
                  onClick={() => setConfirmingObjectDelete(true)}
                >
                  <Trash2 className="w-4 h-4 me-1.5" />
                  {t("entity.deleteObject")}
                </Button>
              )}
              <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
                <X className="w-5 h-5" />
              </Button>
            </div>
          </div>

          {/* Tabs */}
          <div role="tablist" className="border-b px-6 flex gap-1 shrink-0 overflow-x-auto">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={cn(
                  "px-3 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap",
                  activeTab === tab.id
                    ? "border-emerald-500 text-emerald-600"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                {t(tab.labelKey)}
                {tab.id === "angles" && (data.angles ?? []).length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({(data.angles ?? []).length})</span>
                )}
                {tab.id === "materials" && (data.materials ?? []).length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({(data.materials ?? []).length})</span>
                )}
                {tab.id === "variations" && (data.variations ?? []).length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({(data.variations ?? []).length})</span>
                )}
                {tab.id === "custom" && (data.customVariations ?? []).length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({(data.customVariations ?? []).length})</span>
                )}
              </button>
            ))}
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-6">
            {/* Main Tab */}
            {activeTab === "main" && (
              <div>
                {mainImageUrl ? (
                  <div className="mb-6">
                    <DraggableImage
                      src={mainImageUrl}
                      onEnlarge={setLightboxSrc}
                      onAddToCanvas={handleAddImageToCanvas}
                      onDragStarted={() => setIsDragging(true)}
                      onDragEnded={() => setIsDragging(false)}
                      isMainImage
                    />
                    {/* Refine Button */}
                    <Button
                      onClick={handleRefine}
                      disabled={isRefining}
                      className="w-full mt-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600"
                    >
                      {isRefining ? (
                        <>
                          <Loader2 className="w-4 h-4 me-2 animate-spin" />
                          {t("entity.refiningProgress", { n: refinedResults.length })}
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4 me-2" />
                          {t("entity.refineObject")}
                        </>
                      )}
                    </Button>
                    <p className="text-xs text-muted-foreground text-center mt-1.5">
                      {t("entity.refineObjectHint")}
                    </p>

                    {/* Prominent CTA after refinement */}
                    {refinementCompleted && (
                      <div className="mt-4 p-4 bg-gradient-to-r from-emerald-500/20 to-teal-500/20 rounded-lg border border-emerald-500/50">
                        <div className="flex items-center gap-3">
                          <Sparkles className="w-6 h-6 text-emerald-400 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-white">{t("entity.objectRefined")}</p>
                            <p className="text-sm text-gray-400">{t("entity.objectRefinedNext")}</p>
                          </div>
                          <Button
                            onClick={handleGenerateAllAssets}
                            disabled={generatingAllAssets}
                            className="bg-gradient-to-r from-emerald-500 to-teal-500 text-white font-medium hover:from-emerald-600 hover:to-teal-600 shrink-0"
                          >
                            {generatingAllAssets ? (
                              <>
                                <Loader2 className="w-4 h-4 me-2 animate-spin" />
                                {t("cfgext.entGenerating")}
                              </>
                            ) : (
                              <>
                                <Sparkles className="w-4 h-4 me-2" />
                                {t("entity.generateAllAssets")}
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-12">
                    {t("entity.noImageYet")}
                  </p>
                )}

                {(data.generatedResults ?? []).length > 1 && (
                  <div>
                    <h3 className="text-sm font-medium mb-3">{t("entity.versionHistory")}</h3>
                    <div className="grid grid-cols-4 gap-3">
                      {(data.generatedResults ?? []).map((r, i) => (
                        <DraggableImage
                          key={r.jobId ?? i}
                          src={r.url}
                          label={t("entity.versionShort", { n: i + 1 })}
                          onEnlarge={setLightboxSrc}
                          onAddToCanvas={handleAddImageToCanvas}
                          onDragStarted={() => setIsDragging(true)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Angles Tab */}
            {activeTab === "angles" && (
              <AssetGrid
                items={data.angles ?? []}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptyAngles")}
                confirmingIndex={confirmingAssetDelete}
                onRequestDelete={setConfirmingAssetDelete}
                onCancelDelete={() => setConfirmingAssetDelete(null)}
                onConfirmDelete={handleDeleteAsset}
              />
            )}

            {/* Materials Tab */}
            {activeTab === "materials" && (
              <AssetGrid
                items={data.materials ?? []}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptyMaterials")}
                confirmingIndex={confirmingAssetDelete}
                onRequestDelete={setConfirmingAssetDelete}
                onCancelDelete={() => setConfirmingAssetDelete(null)}
                onConfirmDelete={handleDeleteAsset}
              />
            )}

            {/* Variations Tab */}
            {activeTab === "variations" && (
              <AssetGrid
                items={data.variations ?? []}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptyStyleVariations")}
                confirmingIndex={confirmingAssetDelete}
                onRequestDelete={setConfirmingAssetDelete}
                onCancelDelete={() => setConfirmingAssetDelete(null)}
                onConfirmDelete={handleDeleteAsset}
              />
            )}

            {/* Custom Tab */}
            {activeTab === "custom" && (
              <div>
                <div className="mb-6">
                  <label className="text-sm font-medium mb-2 block">
                    {t("entity.describeNewVariation")}
                  </label>
                  <div className="flex gap-2">
                    <Input
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                      placeholder={t("entity.objectVariationPlaceholder")}
                      disabled={generating}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !generating && customPrompt.trim()) {
                          handleGenerateCustom()
                        }
                      }}
                    />
                    <Button
                      onClick={handleGenerateCustom}
                      disabled={!customPrompt.trim() || generating}
                      className="shrink-0 bg-emerald-500 hover:bg-emerald-600"
                    >
                      {generating ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        t("common.generate")
                      )}
                    </Button>
                  </div>
                </div>

                {(data.customVariations ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-12">
                    {t("entity.noCustomVariationsObject")}
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-4">
                    {(data.customVariations ?? []).map((v, i) => (
                      <DraggableImage
                        key={`${v.createdAt}-${i}`}
                        src={v.url}
                        label={v.prompt}
                        onEnlarge={setLightboxSrc}
                        onAddToCanvas={handleAddImageToCanvas}
                        onDragStarted={() => setIsDragging(true)}
                        onDragEnded={() => setIsDragging(false)}
                        confirmingDelete={confirmingAssetDelete === i}
                        onRequestDelete={() => setConfirmingAssetDelete(i)}
                        onCancelDelete={() => setConfirmingAssetDelete(null)}
                        onConfirmDelete={() => handleDeleteAsset(i)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />

      {/* Refine Picker Modal */}
      {showRefinePicker && refinedResults.length > 0 && (
        <div role="presentation"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={closeRefinePicker}
        >
          <div
            role="presentation"
            className="bg-card rounded-xl p-6 max-w-md w-full mx-4 shadow-2xl border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">{t("entity.selectRefinedImage")}</h3>
              <Button variant="ghost" size="icon" onClick={closeRefinePicker} aria-label={t("common.close")}>
                <X className="w-5 h-5" />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground mb-4">
              {t("entity.selectRefinedHint")}
            </p>
            <div className="grid grid-cols-2 gap-3 max-h-[400px] overflow-y-auto">
              {refinedResults.map((url, i) => (
                <div
                  key={i}
                  role="presentation"
                  className={cn(
                    "relative cursor-pointer rounded-lg border-2 transition-all group",
                    selectedRefinedIndex === i
                      ? "border-emerald-500 ring-2 ring-emerald-500/30"
                      : "border-border hover:border-emerald-500/50"
                  )}
                  onClick={() => setSelectedRefinedIndex(i)}
                >
                  <CachedImage
                    src={url}
                    alt={t("entity.refinedAlt", { n: i + 1 })}
                    className="w-full h-36 object-cover rounded-lg"
                    thumbnail
                    thumbnailWidth={320}
                  />
                  {/* Expand button */}
                  <button aria-label={t("common.expand")}
                    type="button"
                    className="absolute bottom-2 start-2 p-1.5 rounded-md bg-black/60 hover:bg-black/80 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={(e) => {
                      e.stopPropagation()
                      setRefineLightboxSrc(url)
                    }}
                  >
                    <Expand className="w-4 h-4" />
                  </button>
                  {selectedRefinedIndex === i && (
                    <div className="absolute top-2 end-2 w-6 h-6 bg-emerald-500 rounded-full flex items-center justify-center">
                      <span className="text-white text-xs font-bold">✓</span>
                    </div>
                  )}
                  <CoverButton label={t("common.select")} onActivate={() => (() => setSelectedRefinedIndex(i))()} />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <Button variant="outline" onClick={closeRefinePicker}>
                {t("common.cancel")}
              </Button>
              <Button
                onClick={() => selectedRefinedIndex !== null && handleSelectRefined(refinedResults[selectedRefinedIndex])}
                disabled={selectedRefinedIndex === null}
                className="bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600"
              >
                {t("entity.useThisImage")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Refine Lightbox */}
      {refineLightboxSrc && (
        <div role="presentation"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90"
          onClick={() => setRefineLightboxSrc(null)}
        >
          <button aria-label={t("common.close")}
            type="button"
            className="absolute top-4 end-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white"
            onClick={() => setRefineLightboxSrc(null)}
          >
            <X className="w-6 h-6" />
          </button>
          <CachedImage
            src={refineLightboxSrc}
            alt={t("entity.fullSizePreviewAlt")}
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg"
          />
        </div>
      )}
    </>,
    document.body,
  )
}
