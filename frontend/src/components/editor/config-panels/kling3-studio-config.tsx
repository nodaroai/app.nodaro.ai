"use client"

import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { pressable } from "@/lib/pressable"
import { useState, useCallback, useRef, useEffect, useMemo, useId } from "react"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import { ImageIcon, FileText, Plus, Trash2, ChevronUp, ChevronDown, Users, X } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useAuth } from "@/hooks/use-auth"
import { useClickOutside } from "@/hooks/use-click-outside"
import { ImageLightbox } from "@/components/ui/image-lightbox"
import { prefetchModelCredits } from "@/ee/hooks/use-model-credits"
import { toast } from "sonner"
import { uploadFailureText } from "@/lib/api"
import { elementUploadId as elementUploadIdOf, uploadIntoElement } from "@/components/editor/kling3-element-upload"
import { isUploadCancelled, useUploadTracker } from "@/lib/upload-tracker"
import { UploadStatus } from "@/components/upload/upload-status"
import { optimizedImageUrl } from "@/lib/image"
import type { ImageToVideoData } from "@/types/nodes"
import { VIDEO_I2V_MODELS, PROVIDERS_WITH_END_FRAME, VIDEO_RATIOS, withoutDeniedModels } from "./model-options"
import { AspectRatioSelector } from "./aspect-ratio-selector"
import { ModelSearchSelect } from "./model-search-select"
import { ModelDescriptionHint } from "./model-description-hint"
import { MappableField } from "./mappable-field"
import { PromptFieldFinalView, PromptFieldModeToggle } from "./prompt-field-final-view"
import { useFinalPromptSegments } from "./use-final-prompt-segments"
import { usePromptFieldMode } from "@/hooks/use-prompt-field-mode"
import { SnippetMenuButton } from "./snippet-menu-button"
import { useSnippetPool } from "@/hooks/queries/use-prompt-snippets-queries"
import type { ConfigProps } from "./types"
import { kling3NodeRun, kling3SizePatch, klingSoundPatch } from "./kling-settings"
import type { Kling3Mode } from "@nodaro/shared/models"
import { useT, tx } from "@/lib/i18n"
import { withPickedChoice } from "@/lib/retired-choices"
import { useLocalizeNodeLabel, useLocalizeHandleLabel } from "@/lib/i18n/labels"
import { nodeTypeDefaultLabel } from "@/components/editor/config-panel-label"

type Kling3Tab = "scene" | "shots" | "elements"

export function Kling3StudioConfig({ data, onUpdate, sources, fieldMappings, onMapField, onUpdateNode, nodes, edges, nodeId }: ConfigProps<ImageToVideoData> & { nodeId?: string }) {
  // Re-render when the deployment's availability sets arrive: they land
  // after the first paint, and without a subscription this dropdown would
  // keep showing every model for the rest of the session.
  useSurfaceAvailability()
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const localizeHandle = useLocalizeHandleLabel()
  useEffect(() => { prefetchModelCredits(VIDEO_I2V_MODELS.map((m) => m.value)) }, [])
  const { user } = useAuth()
  const promptSnippets = useSnippetPool("video", "prompt")
  // Edit⇄Final toggle for the manual motion prompt (the node's primary prompt
  // field is `motionPrompt`). Provider-less path — the prior preview here was
  // provider-less. Persistence key = the real data field "motionPrompt".
  const promptFieldMode = usePromptFieldMode(nodeId ?? "", "motionPrompt")
  const finalPrompt = useFinalPromptSegments({
    userPrompt: (data.motionPrompt as string) || "",
    promptField: "motionPrompt",
    negativePrompt: data.negativePrompt,
    consumerNodeId: nodeId,
    nodes,
    edges: edges ?? [],
    snippets: promptSnippets,
    // Predict the video provider's negative routing via the shared helper —
    // matches the panel's effective provider (the Model select below defaults
    // the same way). Kling/Wan families take the negative natively; others fold
    // it into the prompt as `Avoid: …`.
    videoProvider: data.provider || "seedance-2-fast",
  })
  const allNodes = useWorkflowStore((s) => s.nodes)
  const [activeTab, setActiveTab] = useState<Kling3Tab>("scene")
  const [lightboxImage, setLightboxImage] = useState<string | null>(null)
  // Each element's upload is tracked under its own id, shown (progress, a failure with Retry) under its buttons.
  const ownUploadId = useId()
  const uploadingIds = useUploadTracker((s) =>
    Object.keys(s.uploads).filter((k) => s.uploads[k]?.phase === "uploading").join("\n"),
  )
  const isElementUploading = (index: number) => uploadingIds.split("\n").includes(elementUploadId(index))
  const [workflowDropdownIndex, setWorkflowDropdownIndex] = useState<number | null>(null)
  const [copiedName, setCopiedName] = useState<string | null>(null)
  const workflowDropdownRef = useRef<HTMLDivElement | null>(null)
  const fileInputRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const elementNameRefs = useRef<Record<number, HTMLInputElement | null>>({})

  const supportsEndFrame = PROVIDERS_WITH_END_FRAME.includes(data.provider || "seedance-2-fast")

  const connectedTextPrompts = useMemo(() => {
    return sources.filter((s) => s.type === "text-prompt").map((s) => ({
      id: s.id,
      label: localizeNode(s.label),
      text: (s.nodeData?.text as string) || "",
      targetHandle: s.targetHandle,
    }))
  }, [sources, localizeNode])

  const connectedImages = useMemo(() => {
    const imageTypes = ["generate-image", "upload-image", "character", "object", "location", "edit-image", "image-to-image", "scene"]
    return sources.filter((s) => imageTypes.includes(s.type)).map((s) => {
      let imageUrl: string | undefined
      const nodeData = s.nodeData || {}
      if (s.type === "upload-image") {
        imageUrl = (nodeData.url as string) || undefined
      } else if (s.type === "generate-image" || s.type === "edit-image" || s.type === "image-to-image" || s.type === "scene") {
        const results = nodeData.generatedResults as Array<{ url?: string }> | undefined
        const activeIndex = (nodeData.activeResultIndex as number) ?? 0
        if (results && results.length > 0) {
          imageUrl = results[activeIndex]?.url || results[0]?.url
        }
        if (!imageUrl) {
          imageUrl = (nodeData.generatedImageUrl as string) || undefined
        }
      } else if (s.type === "character" || s.type === "object" || s.type === "location") {
        imageUrl = (nodeData.sourceImageUrl as string) || undefined
      }
      const nodeLabel = localizeNode(s.label)
      let displayLabel = nodeLabel
      if (s.targetHandle === "startFrame") displayLabel = t("vidcfg.frameStartPrefix", { label: nodeLabel })
      else if (s.targetHandle === "endFrame") displayLabel = t("vidcfg.frameEndPrefix", { label: nodeLabel })
      return { id: s.id, type: s.type, label: displayLabel, imageUrl, targetHandle: s.targetHandle }
    })
  }, [sources, t, localizeNode])

  const handleTextPromptChange = useCallback((nodeId: string, newText: string) => {
    if (onUpdateNode) onUpdateNode(nodeId, { text: newText })
  }, [onUpdateNode])

  // Shot helpers
  // A workflow written outside the editor can hold shots that are not a list: its run is refused, and they are written anew here.
  const shots = Array.isArray(data.shots) ? data.shots : []
  // What the node's run renders: its size, its length and its sound.
  const { mode, clip } = kling3NodeRun(data)

  const handleAddShot = useCallback(() => {
    onUpdate({ shots: [...shots, { prompt: "", duration: 3 }] })
  }, [shots, onUpdate])

  const handleRemoveShot = useCallback((index: number) => {
    onUpdate({ shots: shots.filter((_, i) => i !== index) })
  }, [shots, onUpdate])

  const handleUpdateShot = useCallback((index: number, field: "prompt" | "duration", value: string | number) => {
    onUpdate({ shots: shots.map((s, i) => i === index ? { ...s, [field]: value } : s) })
  }, [shots, onUpdate])

  const handleMoveShot = useCallback((index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= shots.length) return
    const next = [...shots]
    const temp = next[index]
    next[index] = next[target]!
    next[target] = temp!
    onUpdate({ shots: next })
  }, [shots, onUpdate])

  // Element helpers
  const elements = data.elements ?? []
  const elementUploadId = (index: number) =>
    nodeId ? elementUploadIdOf(nodeId, elements, index) : `kling3${ownUploadId}:element-${index}`

  const handleAddElement = useCallback(() => {
    onUpdate({ elements: [...elements, { name: "", description: "", type: "image" as const, urls: [] }] })
  }, [elements, onUpdate])

  const handleRemoveElement = useCallback((index: number) => {
    onUpdate({ elements: elements.filter((_, i) => i !== index) })
  }, [elements, onUpdate])

  const handleUpdateElement = useCallback((index: number, field: string, value: unknown) => {
    onUpdate({ elements: elements.map((el, i) => i === index ? { ...el, [field]: value } : el) })
  }, [elements, onUpdate])

  const handleRemoveElementUrl = useCallback((elementIndex: number, urlIndex: number) => {
    onUpdate({
      elements: elements.map((el, i) =>
        i === elementIndex ? { ...el, urls: el.urls.filter((_, ui) => ui !== urlIndex) } : el
      ),
    })
  }, [elements, onUpdate])

  // The element's node is the one shown when the file is picked: the upload writes there, whichever node the panel shows when it lands.
  const handleElementUpload = async (elementIndex: number, file: File) => {
    if (!nodeId) return
    try {
      await uploadIntoElement(nodeId, elementIndex, file, user?.id)
    } catch (err) {
      if (isUploadCancelled(err)) return
      toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
    }
  }

  const IMAGE_NODE_TYPES = useMemo(() => new Set([
    "generate-image", "upload-image", "scene", "character", "object", "location", "edit-image", "image-to-image",
  ]), [])

  const workflowImageNodes = useMemo(() => {
    return allNodes
      .filter((n) => IMAGE_NODE_TYPES.has(String(n.type ?? "")))
      .map((n) => {
        const nd = n.data as Record<string, unknown>
        const results = nd.generatedResults as Array<{ url?: string }> | undefined
        const activeIdx = (nd.activeResultIndex as number) ?? 0
        const thumbUrl =
          results?.[activeIdx]?.url ??
          (nd.generatedImageUrl as string | undefined) ??
          (nd.url as string | undefined) ??
          (nd.portraitUrl as string | undefined) ??
          (nd.mainImageUrl as string | undefined)
        return { id: n.id, type: String(n.type), label: localizeNode((nd.label as string) ?? String(n.type)), thumbUrl }
      })
  }, [allNodes, IMAGE_NODE_TYPES, localizeNode])

  const handleAddFromWorkflow = useCallback((elementIndex: number, url: string) => {
    onUpdate({
      elements: elements.map((el, i) =>
        i === elementIndex ? { ...el, urls: [...el.urls, url] } : el
      ),
    })
    setWorkflowDropdownIndex(null)
  }, [elements, onUpdate])

  useClickOutside(workflowDropdownRef, () => setWorkflowDropdownIndex(null), workflowDropdownIndex !== null)

  useEffect(() => {
    const lastIdx = elements.length - 1
    if (lastIdx >= 0 && elements[lastIdx]?.name === "") {
      elementNameRefs.current[lastIdx]?.focus()
    }
  }, [elements.length])

  const hasEndFrame = connectedImages.some((img) => img.targetHandle === "endFrame")

  const tabClass = (tab: Kling3Tab) =>
    `px-3 py-2 text-xs font-medium transition-colors ${
      activeTab === tab
        ? "border-b-2 border-[#ff0073] text-primary-ink font-semibold"
        : "text-muted-foreground hover:text-foreground"
    }`

  return (
    <div className="flex flex-col gap-4">
      {/* Connected Images */}
      {connectedImages.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-2 block">
            {t("cfgshared.connectedImages", { count: connectedImages.length })}
          </Label>
          <div className="flex flex-col gap-2">
            {connectedImages.map((img) => (
              <div key={img.id} className="flex items-center gap-2">
                <span className="text-[11px] text-gray-500 dark:text-[#64748B] font-medium w-16 shrink-0 leading-tight truncate" title={img.label}>
                  {img.label}
                </span>
                <div
                  className="flex-1 h-16 rounded-lg border border-border overflow-hidden cursor-pointer hover:ring-2 hover:ring-[#ff0073] transition-all bg-muted/30"
                  {...pressable(() => img.imageUrl && setLightboxImage(img.imageUrl))}
                  title={t("cfgext.kling3ClickToView", { label: img.label })}
                >
                  {img.imageUrl ? (
                    <img src={optimizedImageUrl(img.imageUrl)} alt={img.label} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <ImageIcon className="w-6 h-6 text-muted-foreground" />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground mt-2">{t("cfgext.kling3ClickFullSize")}</p>
        </div>
      )}

      {/* Connected Text Prompts */}
      {connectedTextPrompts.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-2 block">
            {t("cfgext.kling3MotionPromptConnected")}
          </Label>
          {connectedTextPrompts.map((prompt, idx) => (
            <div key={`${prompt.id}-${idx}`} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 mb-1">
                <FileText className="w-3 h-3 text-primary-ink" />
                <span className="text-[11px] text-primary-ink font-medium">{prompt.label}</span>
              </div>
              <Textarea
                value={prompt.text}
                onChange={(e) => handleTextPromptChange(prompt.id, e.target.value)}
                placeholder={t("cfgext.kling3PhEnterMotionPrompt")}
                rows={3}
                className="text-xs bg-muted/30 border-border resize-none"
              />
            </div>
          ))}
        </div>
      )}

      {/* Manual Motion Prompt */}
      {connectedTextPrompts.length === 0 && (
        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-2">
            <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] block">
              {t("cfgext.kling3MotionPrompt")}
            </Label>
            <span className="inline-flex items-center gap-0.5">
              <PromptFieldModeToggle mode={promptFieldMode.mode} onToggle={promptFieldMode.toggle} />
              <SnippetMenuButton pool={promptSnippets} value={(data.motionPrompt as string) || ""} onInsert={(v) => onUpdate({ motionPrompt: v })} target="prompt" media="video" />
            </span>
          </div>
          {promptFieldMode.mode === "final" ? (
            <PromptFieldFinalView
              segments={finalPrompt.promptSegments}
              plainText={finalPrompt.promptText}
              placeholder={t("cfgext.kling3PhFinalMotionPreview")}
              minHeightRem={3 * 1.5}
            />
          ) : (
            <Textarea
              value={(data.motionPrompt as string) || ""}
              onChange={(e) => onUpdate({ motionPrompt: e.target.value })}
              placeholder={t("cfgext.kling3PhSceneDescription")}
              rows={3}
              className="text-xs bg-muted/30 border-border resize-none"
            />
          )}
          <p className="text-[11px] text-muted-foreground mt-1.5">
            {t("cfgext.kling3TipTextPromptNode", { node: localizeNode(nodeTypeDefaultLabel("text-prompt")) })}
          </p>
        </div>
      )}

      {/* Tab Bar */}
      <div className="flex border-b border-gray-200 dark:border-[#2D2D2D]">
        <button type="button" className={tabClass("scene")} onClick={() => setActiveTab("scene")}>{t("cfgshared.badgeScene")}</button>
        <button type="button" className={tabClass("shots")} onClick={() => setActiveTab("shots")}>{t("pipe.stageShots")}</button>
        <button type="button" className={tabClass("elements")} onClick={() => setActiveTab("elements")}>{t("cfgext.kling3TabElements")}</button>
      </div>

      {/* SCENE TAB */}
      {activeTab === "scene" && (
        <div className="flex flex-col gap-4">
          <div className="space-y-2">
            <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgshared.provider")}</Label>
            <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
              <MappableField field="provider" label={t("field.model")} sources={sources} fieldMappings={fieldMappings} onMapField={onMapField} providerCategory="video">
                <ModelSearchSelect
                  value={data.provider || "seedance-2-fast"}
                  // A pick, on a Generate Video node too: it forgets the retired model the node was saved on
                  // (a preset may have moved the node to Kling 3.0 since, which keeps that memory).
                  onChange={(v) => onUpdate(withPickedChoice(data, "provider", { provider: v as ImageToVideoData["provider"] }))}
                  options={withoutDeniedModels(VIDEO_I2V_MODELS, { nodeType: "image-to-video" })}
                  ariaLabel={t("field.model")}
                />
              </MappableField>
              <ModelDescriptionHint modelId={data.provider} />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.kling3GenerationSettings")}</Label>
            <div className="rounded-xl border border-border bg-card p-3 shadow-sm space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-[11px] text-muted-foreground mb-1 block">{t("field.mode")}</Label>
                  <Select
                    value={mode}
                    onValueChange={(v) => onUpdate(kling3SizePatch(v as Kling3Mode))}
                  >
                    <SelectTrigger aria-label={t("field.mode")} className="h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pro">{t("vidcfg.pro1080p")}</SelectItem>
                      <SelectItem value="std">{t("vidcfg.standard720p")}</SelectItem>
                      <SelectItem value="4K">{t("cfgext.kling3Mode4k")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground mb-1 block">{t("field.aspectRatio")}</Label>
                  <AspectRatioSelector
                    options={VIDEO_RATIOS}
                    value={data.aspectRatio ?? "16:9"}
                    onValueChange={(v) => onUpdate({ aspectRatio: v })}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 py-1" title={data.multiShot ? t("cfgext.kling3SoundRequiredTitle") : undefined}>
                <input
                  type="checkbox"
                  id="kling3Sound"
                  checked={clip.sound}
                  onChange={(e) => onUpdate(klingSoundPatch(e.target.checked))}
                  disabled={!!data.multiShot}
                  className="rounded border-muted-foreground/40 accent-[#ff0073] disabled:opacity-50"
                />
                <label htmlFor="kling3Sound" className={`text-xs ${data.multiShot ? "text-muted-foreground" : ""}`}>{t("cfgext.kling3SoundEffects")}</label>
                {data.multiShot ? (
                  <span className="text-[11px] text-muted-foreground ms-auto italic">{t("cfgext.kling3RequiredForMultiShot")}</span>
                ) : (
                  <span className="text-[11px] text-muted-foreground ms-auto">{t("cfgext.kling3LipSyncSfx")}</span>
                )}
              </div>

              <div>
                <Label className="text-[11px] text-muted-foreground mb-1 block">{t("field.duration")}</Label>
                {clip.fromShots ? (
                  <div className="flex items-center gap-2 h-8 px-3 rounded-md border border-border bg-muted/30 text-xs text-muted-foreground">
                    {t("cfgext.kling3DurationFromShots", { n: clip.durationSec })}
                  </div>
                ) : (
                  <Select
                    value={String(data.duration || 5)}
                    onValueChange={(v) => onUpdate({ duration: parseInt(v, 10) })}
                  >
                    <SelectTrigger aria-label={t("field.duration")} className="h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((d) => (
                        <SelectItem key={d} value={String(d)}>{t("proccfg.s2", { n: d })}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>
          </div>

          {supportsEndFrame && !data.multiShot && (
            <p className="text-[11px] text-muted-foreground px-1">
              {t("cfgext.kling3EndFrameHint", { handle: localizeHandle("End Frame") })}
            </p>
          )}

          <p className="text-[11px] text-muted-foreground px-1 leading-relaxed">
            {t("cfgext.kling3Blurb")}
          </p>
        </div>
      )}

      {/* SHOTS TAB */}
      {activeTab === "shots" && (
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="multiShotToggle"
                  checked={data.multiShot ?? false}
                  onChange={(e) => {
                    const checked = e.target.checked
                    if (checked && shots.length === 0) {
                      onUpdate({ multiShot: true, shots: [{ prompt: "", duration: 3 }] })
                    } else {
                      onUpdate({ multiShot: checked })
                    }
                  }}
                  className="rounded border-muted-foreground/40 accent-[#ff0073]"
                />
                <label htmlFor="multiShotToggle" className="text-xs font-medium">{t("cfgext.kling3MultiShotMode")}</label>
              </div>
              {data.multiShot && (
                <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${clip.problem ? "bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400" : "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400"}`}>
                  {t("proccfg.s2", { n: clip.durationSec })} / {t("proccfg.s2", { n: 15 })}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">
              {t("cfgext.kling3SplitHint")}
            </p>
          </div>

          {data.multiShot ? (
            <div className="flex flex-col gap-3">
              {hasEndFrame && (
                <p className="text-[11px] text-amber-500 px-1">{t("cfgext.kling3EndFrameUnsupported")}</p>
              )}

              {shots.map((shot, i) => (
                <div key={i} className="rounded-xl border border-border bg-card p-3 shadow-sm space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-foreground shrink-0">{t("cfgext.kling3ShotN", { n: i + 1 })}</span>
                    <Select
                      value={String(shot.duration)}
                      onValueChange={(v) => handleUpdateShot(i, "duration", parseInt(v, 10))}
                    >
                      <SelectTrigger aria-label={t("cfgext.kling3ShotNDuration", { n: i + 1 })} className="h-7 w-20 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Array.from({ length: 12 }, (_, k) => k + 1).map((d) => (
                          <SelectItem key={d} value={String(d)}>{t("proccfg.s2", { n: d })}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="flex-1" />
                    <button
                      type="button"
                      onClick={() => handleMoveShot(i, -1)}
                      disabled={i === 0}
                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors"
                      title={t("preset.moveUp")}
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveShot(i, 1)}
                      disabled={i === shots.length - 1}
                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors"
                      title={t("preset.moveDown")}
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    {shots.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveShot(i)}
                        className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground hover:text-red-500 transition-colors"
                        title={t("cfgext.kling3DeleteShot")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <Textarea
                    value={shot.prompt}
                    onChange={(e) => handleUpdateShot(i, "prompt", e.target.value)}
                    placeholder={t("cfgext.kling3PhShotPrompt")}
                    rows={2}
                    className="text-xs bg-muted/30 border-border resize-none"
                  />
                  {elements.some((el) => el.name.trim()) && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3ReferenceColon")}</span>
                      {copiedName && <span className="text-[11px] text-green-400 animate-pulse">{t("cfgext.kling3Copied")}</span>}
                      {elements.filter((el) => el.name.trim()).map((el) => (
                        <span
                          key={el.name}
                          className="text-[11px] px-1.5 py-0.5 rounded bg-pink-500/10 text-pink-400 cursor-pointer hover:bg-pink-500/20 transition-colors"
                          title={t("cfgext.kling3ClickCopyName")}
                          {...pressable(() => {
                            navigator.clipboard.writeText(`@${el.name}`)
                            setCopiedName(el.name)
                            setTimeout(() => setCopiedName(null), 1500)
                          })}
                        >
                          @{el.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              <div className="rounded-xl border border-border bg-gradient-to-br from-[#ff0073]/5 to-purple-500/5 p-3 space-y-1.5">
                <span className="text-[11px] font-semibold text-foreground">{t("cfgext.kling3DirectorTips")}</span>
                <div className="grid grid-cols-1 gap-1">
                  <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipDialogue")}</span>
                  <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipVoiceTone")}</span>
                  <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipCamera")}</span>
                  <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipLanguages")}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleAddShot}
                disabled={shots.length >= 6}
                className="w-full py-2.5 rounded-xl border-2 border-dashed border-border hover:border-[#ff0073]/50 text-xs text-muted-foreground hover:text-primary-ink transition-colors disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> {t("cfgext.kling3AddShot")} {shots.length < 6 && `(${shots.length}/6)`}
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground px-1">
              {t("cfgext.kling3SingleShotHint")}
            </p>
          )}
        </div>
      )}

      {/* ELEMENTS TAB */}
      {activeTab === "elements" && (
        <div className="flex flex-col gap-4">
          {elements.length === 0 && (
            <div className="flex flex-col items-center justify-center py-8 gap-2.5">
              <Users className="w-10 h-10 text-muted-foreground" />
              <span className="text-xs font-medium text-foreground">{t("cfgext.kling3NoElements")}</span>
              <p className="text-[11px] text-muted-foreground max-w-[220px] text-center">
                {t("cfgext.kling3ElementsHint")}
              </p>
            </div>
          )}

          {elements.map((el, i) => (
            <div key={i} className="rounded-xl border border-border bg-card p-3 shadow-sm space-y-3">
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-primary-ink font-bold shrink-0">@</span>
                <input
                  ref={(ref) => { elementNameRefs.current[i] = ref }}
                  type="text"
                  value={el.name}
                  onChange={(e) => handleUpdateElement(i, "name", e.target.value.toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, ""))}
                  placeholder={t("cfgext.kling3PhElementName")}
                  className={`h-7 w-28 px-1 text-xs font-medium bg-transparent border-b-2 font-mono outline-none transition-colors ${el.name === "" ? "border-red-500" : "border-[#ff0073]"} focus:border-[#ff0073]`}
                />
                <button
                  type="button"
                  onClick={() => handleUpdateElement(i, "type", el.type === "image" ? "video" : "image")}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors shrink-0 ${
                    el.type === "image"
                      ? "bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400"
                      : "bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400"
                  }`}
                >
                  {el.type === "image" ? t("common.image") : t("common.video")}
                </button>
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={() => handleRemoveElement(i)}
                  className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground hover:text-red-500 transition-colors shrink-0"
                  title={t("cfgext.kling3DeleteElement")}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-1 block">
                  {t("settings.descriptionTab")} <span className="text-red-500">*</span>
                </span>
                <input
                  type="text"
                  value={el.description}
                  onChange={(e) => handleUpdateElement(i, "description", e.target.value.slice(0, 100))}
                  maxLength={100}
                  placeholder={t("cfgext.kling3PhElementDescription")}
                  className={`w-full h-8 px-2.5 text-xs rounded-lg border-2 bg-background outline-none focus:border-[#ff0073] transition-colors ${el.description === "" ? "border-red-500/60" : "border-border"}`}
                />
                {el.description === "" ? (
                  <span className="text-[11px] mt-0.5 block text-red-500">{t("cfgext.kling3DescriptionRequired")}</span>
                ) : (
                  <span className={`text-[11px] mt-0.5 block text-end ${el.description.length >= 100 ? "text-red-500" : el.description.length > 80 ? "text-yellow-500" : "text-muted-foreground"}`}>
                    {el.description.length}/100
                  </span>
                )}
              </div>

              <div>
                <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-1 block">{t("cfgext.kling3ReferencesRecommended")}</span>
                {el.urls.length > 0 ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {el.urls.map((url, ui) => (
                      <div key={ui} className="relative group/thumb w-12 h-12 shrink-0">
                        <img src={optimizedImageUrl(url)} alt={`${el.name} ${ui + 1}`} className="w-12 h-12 rounded-lg object-cover border border-border" />
                        <button
                          type="button"
                          className="absolute -top-1.5 -end-1.5 w-4 h-4 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity shadow-sm"
                          onClick={() => handleRemoveElementUrl(i, ui)}
                          title={t("imgcfg.remove")}
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-14 rounded-lg border-2 border-dashed border-border bg-muted/20 text-muted-foreground">
                    <ImageIcon className="w-5 h-5 mb-0.5" />
                    <span className="text-[11px]">{t("cfgext.kling3DropImages")}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 relative">
                <button
                  type="button"
                  className="h-7 px-2.5 rounded-lg border border-dashed border-border hover:border-[#ff0073]/50 text-[11px] text-muted-foreground hover:text-primary-ink transition-colors"
                  onClick={() => alert(tx("dash.comingSoon"))}
                >
                  {t("cfgext.kling3AddLibrary")}
                </button>
                <button
                  type="button"
                  className="h-7 px-2.5 rounded-lg border border-dashed border-border hover:border-[#ff0073]/50 text-[11px] text-muted-foreground hover:text-primary-ink transition-colors disabled:opacity-40"
                  disabled={isElementUploading(i)}
                  onClick={() => fileInputRefs.current[i]?.click()}
                >
                  {isElementUploading(i) ? t("cfgext.kling3Uploading") : t("cfgext.kling3AddUpload")}
                </button>
                <input
                  ref={(ref) => { fileInputRefs.current[i] = ref }}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleElementUpload(i, file)
                    e.target.value = ""
                  }}
                />
                <button
                  type="button"
                  className="h-7 px-2.5 rounded-lg border border-dashed border-border hover:border-[#ff0073]/50 text-[11px] text-muted-foreground hover:text-primary-ink transition-colors"
                  onClick={() => setWorkflowDropdownIndex(workflowDropdownIndex === i ? null : i)}
                >
                  {t("cfgext.kling3AddWorkflow")}
                </button>

                {workflowDropdownIndex === i && (
                  <div
                    ref={workflowDropdownRef}
                    className="absolute top-full start-0 mt-1 w-56 max-h-48 overflow-y-auto z-50 rounded-xl border border-border bg-card shadow-lg"
                  >
                    {workflowImageNodes.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground p-3 text-center">{t("cfgext.kling3NoImageNodes")}</p>
                    ) : (
                      workflowImageNodes.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          className="flex items-center gap-2 w-full px-3 py-2 text-start hover:bg-muted/50 transition-colors"
                          disabled={!node.thumbUrl}
                          onClick={() => node.thumbUrl && handleAddFromWorkflow(i, node.thumbUrl)}
                        >
                          {node.thumbUrl ? (
                            <img src={optimizedImageUrl(node.thumbUrl, { width: 64 })} alt={node.label} className="w-7 h-7 rounded-lg object-cover border border-border shrink-0" />
                          ) : (
                            <div className="w-7 h-7 rounded-lg bg-muted/30 border border-dashed border-muted-foreground/20 flex items-center justify-center shrink-0">
                              <ImageIcon className="w-3 h-3 text-muted-foreground" />
                            </div>
                          )}
                          <div className="flex flex-col min-w-0">
                            <span className="text-[11px] font-medium truncate">{node.label}</span>
                            <span className="text-[11px] text-muted-foreground">{node.type}</span>
                          </div>
                          {!node.thumbUrl && <span className="text-[11px] text-muted-foreground ms-auto">{t("cfgext.kling3NoOutput")}</span>}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              <UploadStatus uploadId={elementUploadId(i)} compact />

              {el.type === "image" && (
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {t("cfgext.kling3TipVoiceDescription")}
                </p>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={handleAddElement}
            disabled={elements.length >= 5}
            className="w-full py-2.5 rounded-xl border-2 border-dashed border-border hover:border-[#ff0073]/50 text-xs text-muted-foreground hover:text-primary-ink transition-colors disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> {t("cfgext.kling3AddElement")} {elements.length < 5 && `(${elements.length}/5)`}
          </button>

          <div className="rounded-xl border border-border bg-gradient-to-br from-[#ff0073]/5 to-transparent p-3">
            <p className="text-[11px] text-muted-foreground">
              {t("cfgext.kling3ExampleLabel")}{t("common.fragmentGap")}<span className="font-mono text-foreground">{t("cfgext.kling3ExamplePrompt")}</span>
            </p>
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage}
          alt={t("vidcfg.connectedImage")}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  )
}
