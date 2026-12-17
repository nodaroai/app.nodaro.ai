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
import {
  generateCharacterAsset,
  getJobStatusLean,
  deleteCharacter,
  generateImage,
  saveCharacter,
} from "@/lib/api"
import { TrainingSection } from "@/components/editor/training-section"
import { useAuth } from "@/hooks/use-auth"
import { createClient } from "@/lib/supabase"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { useT, tx, type MessageKey } from "@/lib/i18n"
import { entityGenderLabel, entityStyleLabel } from "@/lib/entity-profile-labels"
import type { CharacterNodeData, CharacterAssetItem } from "@/types/nodes"
import { CachedImage } from "@/components/ui/cached-image"
import { CharacterAssetVideoGrid } from "@/components/editor/character-asset-video-grid"
import { walletOfferToastOptions } from "@/lib/wallet-refusal-copy"

type TabType = "main" | "expressions" | "poses" | "lighting" | "angles" | "sheets" | "videos" | "voice" | "custom"

const TABS: readonly { readonly id: TabType; readonly labelKey: MessageKey }[] = [
  { id: "main", labelKey: "entity.tabMain" },
  { id: "expressions", labelKey: "entity.tabExpressions" },
  { id: "poses", labelKey: "entity.tabPoses" },
  { id: "lighting", labelKey: "entity.tabLighting" },
  { id: "angles", labelKey: "entity.tabAngles" },
  { id: "sheets", labelKey: "entity.tabSheets" },
  { id: "videos", labelKey: "assetlib.tabVideos" },
  { id: "voice", labelKey: "entity.tabVoice" },
  { id: "custom", labelKey: "common.custom" },
]

interface CharacterPageModalProps {
  readonly characterNodeId: string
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
          alt={label ?? t("entity.characterImageAlt")}
          draggable
          onDragStart={(e) => startDrag(e, src, onDragStarted)}
          onDragEnd={() => onDragEnded?.()}
          className={cn(
            "w-full rounded-lg cursor-pointer border border-border hover:border-primary/50 transition-colors",
            isMainImage ? "max-h-[400px] object-contain" : "aspect-square object-cover"
          )}
          thumbnail
          thumbnailWidth={800}
        /></button>
        {/* Add to canvas button */}
        {onAddToCanvas && (
          <button
            type="button"
            className="absolute bottom-1 end-1 w-6 h-6 flex items-center justify-center bg-cta text-primary-foreground rounded-full opacity-0 group-hover:opacity-100 transition-opacity shadow-md hover:bg-cta-hover"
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
  readonly items: readonly CharacterAssetItem[]
  readonly onEnlarge: (url: string) => void
  readonly onAddToCanvas?: (url: string) => void
  readonly onDragStarted?: () => void
  readonly onDragEnded?: () => void
  readonly emptyMessage: string
  // Delete affordance is optional: when `onRequestDelete` is omitted the grid is
  // read-only and DraggableImage renders no trash button (it gates on onRequestDelete).
  readonly confirmingIndex?: number | null
  readonly onRequestDelete?: (index: number) => void
  readonly onCancelDelete?: () => void
  readonly onConfirmDelete?: (index: number) => void
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-12">
        {emptyMessage}
      </p>
    )
  }
  const deletable = !!onRequestDelete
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
          confirmingDelete={deletable ? confirmingIndex === i : false}
          onRequestDelete={deletable ? () => onRequestDelete!(i) : undefined}
          onCancelDelete={deletable ? onCancelDelete : undefined}
          onConfirmDelete={deletable ? () => onConfirmDelete?.(i) : undefined}
        />
      ))}
    </div>
  )
}

export function CharacterPageModal({ characterNodeId, onClose }: CharacterPageModalProps) {
  const t = useT()
  const { user } = useAuth()
  const [activeTab, setActiveTab] = useState<TabType>("main")
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [customPrompt, setCustomPrompt] = useState("")
  const [generating, setGenerating] = useState(false)
  const [confirmingAssetDelete, setConfirmingAssetDelete] = useState<number | null>(null)
  const [confirmingCharacterDelete, setConfirmingCharacterDelete] = useState(false)
  const [deletingCharacter, setDeletingCharacter] = useState(false)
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
  const node = nodes.find((n) => n.id === characterNodeId)
  const data = (node?.type === "character" ? node.data : null) as CharacterNodeData | null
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

  // Refine character image - generate 4 clean versions
  const handleRefine = useCallback(() => withRunInFlight(characterNodeId, async (mark) => {
    if (!mainImageUrl || !data) {
      toast.error(tx("entity.noImageToRefine"))
      return
    }

    setIsRefining(true)
    setRefinedResults([])

    try {
      const characterName = data.characterName || "character"
      const description = data.description || ""

      const refinePrompt = `${characterName}${description ? `, ${description}` : ""}
Full body portrait, facing camera, neutral standing pose,
clean white background, studio lighting, looking at viewer,
centered composition, high quality, single character`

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
          description: tx("entity.moderationErrorCharacterDesc"),
        })
      } else {
        toast.error(tx("entity.refineCharacterFailed"), {
          description: errorMessage,
          ...walletOfferToastOptions(err, errorMessage),
        })
      }
    } finally {
      setIsRefining(false)
    }
  }), [characterNodeId, mainImageUrl, data, user?.id, releaseRefineMark])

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

    updateNodeData(characterNodeId, {
      generatedResults: updatedResults,
      activeResultIndex: newIndex,
      sourceImageUrl: imageUrl,
    })
    // The pick is on the node: Refine's run is over.
    releaseRefineMark()

    // Update in database if persisted
    if (data.characterDbId && projectId) {
      try {
        // Get user ID to ensure it's preserved in the update
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()

        await saveCharacter({
          id: data.characterDbId, // Pass ID to trigger UPDATE instead of INSERT
          userId: user?.id, // CRITICAL: Must pass userId to preserve ownership
          nodeId: characterNodeId,
          projectId,
          name: data.characterName,
          sourceImageUrl: imageUrl,
          description: data.description,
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
  }, [data, characterNodeId, projectId, updateNodeData, releaseRefineMark])

  // Generate all character assets (expressions, poses, lighting, angles)
  const handleGenerateAllAssets = useCallback(() => withRunInFlight(characterNodeId, async () => {
    if (!mainImageUrl || !data) {
      toast.error(tx("entity.noPortraitAvailable"))
      return
    }
    const imageUrl = mainImageUrl

    setGeneratingAllAssets(true)
    setRefinementCompleted(false)
    toast.info(tx("entity.generatingAllCharacterAssets"))

    const ASSET_TYPES = [
      { type: "angles" as const, variants: ["front", "side", "back"], names: ["Front View", "Side View", "Back View"], dataKey: "angles" },
      { type: "expressions" as const, variants: ["neutral", "smile", "angry", "surprised", "sad", "talking"], names: ["Neutral", "Smile", "Angry", "Surprised", "Sad", "Talking"], dataKey: "expressions" },
      { type: "poses" as const, variants: ["standing", "walking", "sitting", "running"], names: ["Standing", "Walking", "Sitting", "Running"], dataKey: "poses" },
      { type: "lighting" as const, variants: ["daylight", "night", "dramatic"], names: ["Daylight", "Night", "Dramatic"], dataKey: "lightingVariations" },
    ]

    // Track accumulated assets locally (since data from closure doesn't update between iterations)
    const accumulatedAssets: Record<string, CharacterAssetItem[]> = {
      angles: [...(data.angles ?? [])],
      expressions: [...(data.expressions ?? [])],
      poses: [...(data.poses ?? [])],
      lightingVariations: [...(data.lightingVariations ?? [])],
    }

    try {
      for (const assetConfig of ASSET_TYPES) {
        for (let i = 0; i < assetConfig.variants.length; i++) {
          const variant = assetConfig.variants[i]
          const variantName = assetConfig.names[i]

          try {
            const { jobId } = await generateCharacterAsset({
              assetType: assetConfig.type,
              variant,
              name: data.characterName || "Character",
              description: data.description,
              gender: data.gender,
              style: data.style,
              baseOutfit: data.baseOutfit,
              sourceImageUrl: imageUrl,
              userId: user?.id,
              characterNodeAspectRatio: data.defaultAssetAspectRatio,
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
              updateNodeData(characterNodeId, {
                [assetConfig.dataKey]: [...accumulatedAssets[assetConfig.dataKey]],
              })
            }
          } catch {
            // Silently skip — continues generating remaining assets
          }
        }
      }

      toast.success(tx("entity.allCharacterAssetsGenerated"))
    } catch (err) {
      const failureText = err instanceof Error ? err.message : tx("lib.unknownError")
      toast.error(tx("entity.someAssetsFailed"), {
        description: failureText,
        ...walletOfferToastOptions(err, failureText),
      })
    } finally {
      setGeneratingAllAssets(false)
    }
  }), [mainImageUrl, data, characterNodeId, updateNodeData, user?.id])

  // Map tab to data key for asset deletion
  const ASSET_DATA_KEYS: Record<string, string> = {
    expressions: "expressions",
    poses: "poses",
    lighting: "lightingVariations",
    angles: "angles",
    custom: "customVariations",
  }

  function handleDeleteAsset(index: number) {
    const dataKey = ASSET_DATA_KEYS[activeTab]
    if (!dataKey || !data) return

    if (activeTab === "custom") {
      const items = [...(data.customVariations ?? [])]
      items.splice(index, 1)
      updateNodeData(characterNodeId, { customVariations: items })
    } else {
      const items = [...((data as Record<string, unknown>)[dataKey] as CharacterAssetItem[])]
      items.splice(index, 1)
      updateNodeData(characterNodeId, { [dataKey]: items })
    }
    setConfirmingAssetDelete(null)
    toast.success(tx("entity.assetDeleted"))
  }

  async function handleDeleteCharacter() {
    if (!data) return
    setDeletingCharacter(true)
    try {
      // Delete from database if persisted
      if (data.characterDbId) {
        await deleteCharacter(data.characterDbId)
      }
      // Remove node from canvas
      deleteNode(characterNodeId)
      toast.success(tx("entity.characterPermanentlyDeleted", { name: data.characterName || tx("cfgext.entUnnamed") }))
      onClose()
    } catch (err) {
      const description = err instanceof Error ? err.message : tx("lib.unknownError")
      toast.error(tx("entity.deleteCharacterFailed"), {
        description,
        ...walletOfferToastOptions(err, description),
      })
    } finally {
      setDeletingCharacter(false)
    }
  }

  const handleGenerateCustom = useCallback(() => withRunInFlight(characterNodeId, async () => {
    if (!customPrompt.trim()) return
    if (!mainImageUrl || !data) {
      toast.error(tx("entity.mainPortraitFirst"))
      return
    }

    setGenerating(true)
    try {
      const { jobId } = await generateCharacterAsset({
        assetType: "custom",
        variant: customPrompt.trim(),
        name: data.characterName,
        description: data.description || undefined,
        gender: data.gender || undefined,
        style: data.style || undefined,
        baseOutfit: data.baseOutfit || undefined,
        sourceImageUrl: mainImageUrl,
        userId: user?.id,
        characterNodeAspectRatio: data.defaultAssetAspectRatio,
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
      updateNodeData(characterNodeId, { customVariations: updated })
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
  }), [customPrompt, mainImageUrl, data, characterNodeId, updateNodeData, user?.id])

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
                {data.characterName || t("entity.unnamedCharacter")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {entityStyleLabel(data.style, t)} | {entityGenderLabel(data.gender, t)}
                {data.baseOutfit ? ` | ${data.baseOutfit}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {confirmingCharacterDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-500 max-w-[260px]">
                    {data.characterName
                      ? t("entity.permanentDeleteConfirm", { name: data.characterName })
                      : t("entity.permanentDeleteConfirmThisCharacter")}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => setConfirmingCharacterDelete(false)}
                    disabled={deletingCharacter}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleDeleteCharacter}
                    disabled={deletingCharacter}
                  >
                    {deletingCharacter ? (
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
                  onClick={() => setConfirmingCharacterDelete(true)}
                >
                  <Trash2 className="w-4 h-4 me-1.5" />
                  {t("entity.deleteCharacter")}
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
                    ? "border-primary text-primary-ink"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                {t(tab.labelKey)}
                {tab.id === "expressions" && data.expressions.length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({data.expressions.length})</span>
                )}
                {tab.id === "poses" && data.poses.length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({data.poses.length})</span>
                )}
                {tab.id === "lighting" && data.lightingVariations.length > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({data.lightingVariations.length})</span>
                )}
                {tab.id === "angles" && (data.angles.length + (data.bodyAngles?.length ?? 0)) > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({data.angles.length + (data.bodyAngles?.length ?? 0)})</span>
                )}
                {tab.id === "sheets" && ((data.sheets?.length ?? 0) + (data.detailCloseups?.length ?? 0) + (data.outfitVariations?.length ?? 0)) > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({(data.sheets?.length ?? 0) + (data.detailCloseups?.length ?? 0) + (data.outfitVariations?.length ?? 0)})</span>
                )}
                {tab.id === "videos" && ((data.motions?.length ?? 0) + Object.values(data.referenceVideosByVariant ?? {}).reduce((n, a) => n + (a?.length ?? 0), 0)) > 0 && (
                  <span className="ms-1 text-xs text-muted-foreground">({(data.motions?.length ?? 0) + Object.values(data.referenceVideosByVariant ?? {}).reduce((n, a) => n + (a?.length ?? 0), 0)})</span>
                )}
                {tab.id === "voice" && data.voice && (
                  <span className="ms-1 text-xs text-muted-foreground">✓</span>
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
                      className="w-full mt-3 bg-gradient-to-r from-violet-500 to-purple-500 hover:from-violet-600 hover:to-purple-600"
                    >
                      {isRefining ? (
                        <>
                          <Loader2 className="w-4 h-4 me-2 animate-spin" />
                          {t("entity.refiningProgress", { n: refinedResults.length })}
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4 me-2" />
                          {t("entity.refineCharacter")}
                        </>
                      )}
                    </Button>
                    <p className="text-xs text-muted-foreground text-center mt-1.5">
                      {t("entity.refineCharacterHint")}
                    </p>

                    {/* Prominent CTA after refinement */}
                    {refinementCompleted && (
                      <div className="mt-4 p-4 bg-gradient-to-r from-pink-500/20 to-rose-500/20 rounded-lg border border-pink-500/50">
                        <div className="flex items-center gap-3">
                          <Sparkles className="w-6 h-6 text-pink-400 shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="font-medium text-white">{t("entity.characterRefined")}</p>
                            <p className="text-sm text-gray-400">{t("entity.characterRefinedNext")}</p>
                          </div>
                          <Button
                            onClick={handleGenerateAllAssets}
                            disabled={generatingAllAssets}
                            className="bg-gradient-to-r from-pink-500 to-rose-500 text-white font-medium hover:from-pink-600 hover:to-rose-600 shrink-0"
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
                    {t("entity.noPortraitYet")}
                  </p>
                )}

                <TrainingSection characterNodeId={characterNodeId} data={data} />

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

            {/* Expressions Tab */}
            {activeTab === "expressions" && (
              <AssetGrid
                items={data.expressions}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptyExpressions")}
                confirmingIndex={confirmingAssetDelete}
                onRequestDelete={setConfirmingAssetDelete}
                onCancelDelete={() => setConfirmingAssetDelete(null)}
                onConfirmDelete={handleDeleteAsset}
              />
            )}

            {/* Poses Tab */}
            {activeTab === "poses" && (
              <AssetGrid
                items={data.poses}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptyPoses")}
                confirmingIndex={confirmingAssetDelete}
                onRequestDelete={setConfirmingAssetDelete}
                onCancelDelete={() => setConfirmingAssetDelete(null)}
                onConfirmDelete={handleDeleteAsset}
              />
            )}

            {/* Lighting Tab */}
            {activeTab === "lighting" && (
              <AssetGrid
                items={data.lightingVariations}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptyLighting")}
                confirmingIndex={confirmingAssetDelete}
                onRequestDelete={setConfirmingAssetDelete}
                onCancelDelete={() => setConfirmingAssetDelete(null)}
                onConfirmDelete={handleDeleteAsset}
              />
            )}

            {/* Angles Tab — head angles (deletable) + body angles (read-only) */}
            {activeTab === "angles" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-medium mb-3">{t("entity.anglesHead")}</h3>
                  <AssetGrid
                    items={data.angles}
                    onEnlarge={setLightboxSrc}
                    onAddToCanvas={handleAddImageToCanvas}
                    onDragStarted={() => setIsDragging(true)}
                    onDragEnded={() => setIsDragging(false)}
                    emptyMessage={t("entity.emptyHeadAngles")}
                    confirmingIndex={confirmingAssetDelete}
                    onRequestDelete={setConfirmingAssetDelete}
                    onCancelDelete={() => setConfirmingAssetDelete(null)}
                    onConfirmDelete={handleDeleteAsset}
                  />
                </div>
                <div>
                  <h3 className="text-sm font-medium mb-3">{t("entity.anglesBody")}</h3>
                  <AssetGrid
                    items={data.bodyAngles ?? []}
                    onEnlarge={setLightboxSrc}
                    onAddToCanvas={handleAddImageToCanvas}
                    onDragStarted={() => setIsDragging(true)}
                    onDragEnded={() => setIsDragging(false)}
                    emptyMessage={t("entity.emptyBodyAngles")}
                  />
                </div>
              </div>
            )}

            {/* Sheets Tab — composited sheets + detail closeups + outfit variations (read-only) */}
            {activeTab === "sheets" && (
              <AssetGrid
                items={[
                  ...((data.sheets ?? []).map((s) => ({ name: s.type ?? t("entity.sheetFallbackName"), url: s.url }))),
                  ...(data.detailCloseups ?? []),
                  ...(data.outfitVariations ?? []),
                ]}
                onEnlarge={setLightboxSrc}
                onAddToCanvas={handleAddImageToCanvas}
                onDragStarted={() => setIsDragging(true)}
                onDragEnded={() => setIsDragging(false)}
                emptyMessage={t("entity.emptySheets")}
              />
            )}

            {/* Videos Tab — motion clips + flattened reference videos (read-only) */}
            {activeTab === "videos" && (
              <CharacterAssetVideoGrid
                items={[
                  ...(data.motions ?? []),
                  ...Object.entries(data.referenceVideosByVariant ?? {}).flatMap(([variant, urls]) =>
                    (urls ?? []).map((url, i) => ({ name: `${variant} ${i + 1}`, url })),
                  ),
                ]}
                emptyMessage={t("entity.emptyVideos")}
              />
            )}

            {/* Voice Tab */}
            {activeTab === "voice" && (
              <div>
                {data.voice ? (
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-medium">{data.voice.voiceName}</h3>
                      {data.voice.voiceType && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {data.voice.voiceType}
                        </span>
                      )}
                    </div>
                    {data.voice.traits && (
                      <p className="text-sm text-muted-foreground mt-1">{data.voice.traits}</p>
                    )}
                    {data.voice.previewUrl && (
                      // eslint-disable-next-line jsx-a11y/media-has-caption -- the chosen voice's preview sample; no captions exist for it
                      <audio controls src={data.voice.previewUrl} className="w-full mt-3" />
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-12">
                    {t("entity.noVoiceSelected")}
                  </p>
                )}
              </div>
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
                      placeholder={t("entity.characterVariationPlaceholder")}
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
                      className="shrink-0"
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
                    {t("entity.noCustomVariationsCharacter")}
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
                      ? "border-primary ring-2 ring-primary/30"
                      : "border-border hover:border-primary/50"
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
                    <div className="absolute top-2 end-2 w-6 h-6 bg-primary rounded-full flex items-center justify-center">
                      <span className="text-primary-foreground text-xs font-bold">✓</span>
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
                className="bg-gradient-to-r from-violet-500 to-purple-500 hover:from-violet-600 hover:to-purple-600"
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
