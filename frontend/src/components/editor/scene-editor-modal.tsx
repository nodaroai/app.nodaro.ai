"use client"

import { pressable } from "@/lib/pressable"
import { useEffect, useCallback, useState } from "react"
import { createPortal } from "react-dom"
import { X, Play, Loader2, AlertCircle, Eye, Scissors, BookOpen, Palette, Mic, Clapperboard, Check, ChevronLeft, ChevronRight, Video } from "lucide-react"
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { SceneConfig } from "./scene-config"
import { buildScenePrompt, buildVideoPrompt, PROMPT_MAX_LENGTH } from "@/lib/prompt-builder"
import { textToSpeech, generateVideo, getJobStatusLean } from "@/lib/api"
import { useAuth } from "@/hooks/use-auth"
import { MediaPreviewModal } from "./media-preview-modal"
import { DeleteConfirmationDialog } from "@/components/ui/delete-confirmation-dialog"
import { ExtractReferencesModal } from "./extract-references-modal"
import type { SceneNodeDataType, ExtractedReference, GenerateScriptData } from "@/types/nodes"
import { mapScriptSceneToNodeData } from "@/types/nodes"
import { CachedImage } from "@/components/ui/cached-image"
import { useT, type MessageKey } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"

type WizardStep = 1 | 2 | 3 | 4

const STEPS: readonly { readonly step: WizardStep; readonly labelKey: MessageKey; readonly icon: React.ElementType }[] = [
  { step: 1, labelKey: "scene.stepStory", icon: BookOpen },
  { step: 2, labelKey: "common.image", icon: Palette },
  { step: 3, labelKey: "field.audio", icon: Mic },
  { step: 4, labelKey: "common.video", icon: Clapperboard },
]

interface SceneEditorModalProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly nodeId: string
}

export function SceneEditorModal({ isOpen, onClose, nodeId }: SceneEditorModalProps) {
  const { user } = useAuth()
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const nodes = useWorkflowStore((s) => s.nodes)
  const allAssets = useWorkflowStore((s) => s.characterDefinitions)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const addCharacterDefinition = useWorkflowStore((s) => s.addCharacterDefinition)

  const [currentStep, setCurrentStep] = useState<WizardStep>(1)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null)
  const [extractOpen, setExtractOpen] = useState(false)
  const [extractedRefs, setExtractedRefs] = useState<readonly ExtractedReference[]>([])
  const [generatingAllAudio, setGeneratingAllAudio] = useState(false)
  const [audioProgress, setAudioProgress] = useState({ current: 0, total: 0 })
  const [generatingVideo, setGeneratingVideo] = useState(false)
  const [videoError, setVideoError] = useState<string | null>(null)
  const [mediaTab, setMediaTab] = useState<"image" | "video">("image")


  const node = nodes.find((n) => n.id === nodeId)
  const data = node?.data as SceneNodeDataType | undefined

  const linkedScriptNode = data?.sourceScriptNodeId
    ? nodes.find((n) => n.id === data.sourceScriptNodeId)
    : undefined
  const linkedScriptData = linkedScriptNode?.data as GenerateScriptData | undefined
  const linkedActiveScript = linkedScriptData
    ? (linkedScriptData.generatedResults?.[linkedScriptData.activeResultIndex ?? 0]?.script ?? linkedScriptData.generatedScript)
    : undefined
  const linkedSceneName = data && linkedActiveScript && data.sourceSceneIndex >= 0
    ? linkedActiveScript.scenes[data.sourceSceneIndex]?.sceneName
    : undefined

  function handleSyncFromScript() {
    if (!data || !linkedActiveScript || data.sourceSceneIndex < 0) return
    const scene = linkedActiveScript.scenes[data.sourceSceneIndex]
    if (!scene) return
    const mapped = mapScriptSceneToNodeData(scene)
    updateNodeData(nodeId, { ...mapped, sceneNumber: data.sourceSceneIndex + 1 })
  }

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape") onClose()
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [isOpen, handleKeyDown])

  // Reset step when modal opens
  useEffect(() => {
    if (isOpen) setCurrentStep(1)
  }, [isOpen])

  if (!isOpen || !data) return null

  const status = data.executionStatus ?? "idle"
  const results = data.generatedResults ?? []
  const activeIndex = data.activeResultIndex ?? 0
  const activeResult = results[activeIndex]
  const activeUrl = activeResult?.url ?? data.generatedImageUrl
  const videoResults = data.generatedVideoResults ?? []
  const activeVideoIndex = data.activeVideoResultIndex ?? 0
  const activeVideoResult = videoResults[activeVideoIndex]
  const activeVideoUrl = activeVideoResult?.url ?? data.generatedVideoUrl
  const generatedPrompt = buildScenePrompt(data, allAssets)
  const displayPrompt = buildScenePrompt(data, allAssets, { forDisplay: true })

  function handleUpdate(updates: Record<string, unknown>) {
    updateNodeData(nodeId, updates)
  }

  function handleDeleteResult(indexToDelete: number) {
    const newResults = results.filter((_, i) => i !== indexToDelete)
    let newActiveIndex = activeIndex
    if (indexToDelete === activeIndex) {
      newActiveIndex = 0
    } else if (indexToDelete < activeIndex) {
      newActiveIndex = activeIndex - 1
    }
    updateNodeData(nodeId, {
      generatedResults: newResults,
      activeResultIndex: newActiveIndex,
      generatedImageUrl: newResults[newActiveIndex]?.url ?? "",
    })
  }

  async function handleGenerateAllAudio() {
    if (!data) return
    const dialogue = data.dialogue ?? []
    const linesToGenerate = dialogue
      .map((d, i) => ({ entry: d, index: i }))
      .filter((item) => item.entry.text.trim() && !(item.entry.generatedAudioResults?.length))
    if (linesToGenerate.length === 0) return

    setGeneratingAllAudio(true)
    setAudioProgress({ current: 0, total: linesToGenerate.length })

    for (let idx = 0; idx < linesToGenerate.length; idx++) {
      const { entry, index } = linesToGenerate[idx]
      setAudioProgress({ current: idx + 1, total: linesToGenerate.length })
      try {
        const { jobId } = await textToSpeech(entry.text, entry.voiceId ?? "Rachel", undefined, user?.id)
        // Poll until done
        await new Promise<void>((resolve, reject) => {
          const poll = setInterval(async () => {
            try {
              const job = await getJobStatusLean(jobId)
              if (job.status === "completed") {
                clearInterval(poll)
                const currentData = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as SceneNodeDataType | undefined
                const currentDialogue = currentData?.dialogue ?? []
                const audioUrl = job.output_data?.audioUrl ?? ""
                const voiceId = entry.voiceId ?? "Rachel"
                const newResult = { url: audioUrl, jobId, voiceId, createdAt: new Date().toISOString() }
                const existingResults = currentDialogue[index]?.generatedAudioResults ?? []
                const updatedResults = [...existingResults, newResult]
                const updated = currentDialogue.map((d, di) =>
                  di === index ? { ...d, generatedAudioResults: updatedResults, activeAudioIndex: updatedResults.length - 1 } : d
                )
                updateNodeData(nodeId, { dialogue: updated })
                resolve()
              } else if (job.status === "failed") {
                clearInterval(poll)
                reject(new Error("TTS failed"))
              }
            } catch (err) {
              clearInterval(poll)
              reject(err)
            }
          }, 2000)
        })
      } catch {
        // Continue to next line on failure
      }
    }
    setGeneratingAllAudio(false)
  }

  async function handleGenerateVideo() {
    if (!activeUrl || generatingVideo) return
    setGeneratingVideo(true)
    setVideoError(null)
    updateNodeData(nodeId, { videoExecutionStatus: "running" })
    try {
      const provider = data?.videoProvider ?? "minimax"
      const generateAudio = provider === "veo3" ? true : undefined
      const videoPrompt = data ? buildVideoPrompt(data) : "smooth cinematic motion"
      const duration = data?.duration ?? 5
      const { jobId } = await generateVideo(activeUrl, videoPrompt, provider, generateAudio, duration, user?.id)
      await new Promise<void>((resolve, reject) => {
        const poll = setInterval(async () => {
          try {
            const job = await getJobStatusLean(jobId)
            if (job.status === "completed") {
              clearInterval(poll)
              const currentData = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data as SceneNodeDataType | undefined
              const videoUrl = job.output_data?.videoUrl ?? ""
              const newResult = { url: videoUrl, timestamp: new Date().toISOString(), jobId }
              const existing = currentData?.generatedVideoResults ?? []
              const updated = [...existing, newResult]
              updateNodeData(nodeId, {
                generatedVideoResults: updated,
                activeVideoResultIndex: updated.length - 1,
                generatedVideoUrl: videoUrl,
                videoExecutionStatus: "completed",
              })
              setMediaTab("video")
              resolve()
            } else if (job.status === "failed") {
              clearInterval(poll)
              updateNodeData(nodeId, { videoExecutionStatus: "failed" })
              reject(new Error(job.error_message ?? t("scene.videoGenerationFailed")))
            }
          } catch (err) {
            clearInterval(poll)
            updateNodeData(nodeId, { videoExecutionStatus: "failed" })
            reject(err)
          }
        }, 2000)
      })
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : t("scene.videoGenerationFailed"))
      updateNodeData(nodeId, { videoExecutionStatus: "failed" })
    } finally {
      setGeneratingVideo(false)
    }
  }

  function handleDeleteVideoResult(indexToDelete: number) {
    const newResults = videoResults.filter((_, i) => i !== indexToDelete)
    let newIndex = activeVideoIndex
    if (indexToDelete === activeVideoIndex) {
      newIndex = 0
    } else if (indexToDelete < activeVideoIndex) {
      newIndex = activeVideoIndex - 1
    }
    updateNodeData(nodeId, {
      generatedVideoResults: newResults,
      activeVideoResultIndex: newIndex,
      generatedVideoUrl: newResults[newIndex]?.url ?? "",
    })
  }

  function isStepComplete(s: WizardStep): boolean {
    if (!data) return false
    if (s === 1) return !!data.summary.trim() || (data.dialogue ?? []).length > 0
    if (s === 2) return !!activeUrl
    return true
  }

  return createPortal(
    <div role="presentation"
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 backdrop-blur-sm dark:bg-black/70 dark:backdrop-blur-md"
      onClick={onClose}
    >
      <div
        role="presentation"
        className="relative bg-background dark:bg-[#1E1E1E] border border-border dark:border-[#2D2D2D] rounded-xl w-[90vw] h-[85vh] max-w-6xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header - Premium subtle style */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-700 dark:text-[#ff0073]">
              {data.sceneName ? t("scene.titleWithName", { name: data.sceneName }) : t("scene.editorTitle")}
            </h2>
            {linkedActiveScript && data.sourceSceneIndex >= 0 && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground dark:text-[#64748B] bg-muted dark:bg-[#2D2D2D] px-2 py-0.5 rounded-full">
                  {t("scene.linkedTo", { script: linkedActiveScript?.title ?? linkedScriptData?.label ?? t("scene.scriptFallback"), scene: linkedSceneName ? `${data.sourceSceneIndex + 1}. ${linkedSceneName}` : t("cfgext.sceneNumbered", { index: data.sourceSceneIndex + 1 }) })}
                </span>
                <button type="button" onClick={handleSyncFromScript} className="text-[11px] text-primary-ink hover:text-primary-ink transition-colors">{t("scene.sync")}</button>
              </div>
            )}
          </div>
          <button aria-label={t("common.close")}
            type="button"
            className="p-1.5 text-gray-400 dark:text-[#64748B] hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-[#2D2D2D] transition-colors"
            onClick={onClose}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body - side by side */}
        <div className="flex flex-1 overflow-hidden">
          {/* Left: Image/Video + Prompt Preview */}
          <div className="w-1/2 flex flex-col border-e border-gray-200 dark:border-[#2D2D2D] overflow-y-auto bg-white dark:bg-[#1E1E1E]">
            {/* Tab toggle when videos exist */}
            {videoResults.length > 0 && (
              <div className="px-4 pt-4 pb-0 shrink-0">
                <div className="flex gap-1.5 bg-gray-100 dark:bg-[#121212] rounded-full p-1">
                  <button
                    type="button"
                    onClick={() => setMediaTab("image")}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-full transition-all ${
                      mediaTab === "image"
                        ? "bg-cta text-white shadow-md"
                        : "text-gray-500 dark:text-[#94A3B8] hover:text-foreground dark:hover:text-white hover:bg-gray-200 dark:hover:bg-[#2D2D2D]"
                    }`}
                  >
                    <Palette className="w-3.5 h-3.5" /> {t("common.image")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMediaTab("video")}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-full transition-all ${
                      mediaTab === "video"
                        ? "bg-cta text-white shadow-md"
                        : "text-gray-500 dark:text-[#94A3B8] hover:text-foreground dark:hover:text-white hover:bg-gray-200 dark:hover:bg-[#2D2D2D]"
                    }`}
                  >
                    <Video className="w-3.5 h-3.5" /> {t("common.video")}
                  </button>
                </div>
              </div>
            )}

            {/* Media area */}
            <div className="p-4 flex flex-col gap-3">
              {mediaTab === "image" && (
                <>
                  {status === "running" && (
                    <div className="flex items-center justify-center h-64 rounded-xl bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D]">
                      <Loader2 className="w-8 h-8 animate-spin text-primary-ink" />
                    </div>
                  )}

                  {status !== "running" && activeUrl && (
                    <div className="relative group">
                      <button type="button" onClick={() => setPreviewOpen(true)} aria-label={t("common.preview")} className="block w-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                        src={activeUrl}
                        alt={t("cfgshared.badgeScene")}
                        className="w-full rounded-xl object-contain max-h-[50vh] cursor-pointer hover:opacity-90 transition-opacity bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D]"
                        thumbnail
                        thumbnailWidth={800}
                      /></button>
                      <div className="absolute top-3 end-3 flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          className="p-2 bg-black/70 hover:bg-black/90 text-white rounded-lg backdrop-blur-sm transition-colors"
                          onClick={() => setPreviewOpen(true)}
                          title={t("scene.fullPreview")}
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          className="p-2 bg-cta hover:bg-cta text-white rounded-lg backdrop-blur-sm transition-colors"
                          onClick={() => setExtractOpen(true)}
                          title={t("node.extractReferences")}
                        >
                          <Scissors className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          className="p-2 bg-red-500/80 hover:bg-red-500 text-white rounded-lg backdrop-blur-sm transition-colors"
                          onClick={() => setDeleteConfirm(activeIndex)}
                          title={t("node.deleteThisResult")}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {status === "failed" && !activeUrl && (
                    <div className="flex items-center justify-center gap-2 h-48 rounded-lg bg-red-500/5 text-red-500">
                      <AlertCircle className="w-6 h-6" />
                      <span className="text-sm">{t("cfgext.phdGenerationFailed")}</span>
                    </div>
                  )}

                  {status !== "running" && !activeUrl && status !== "failed" && (
                    <div className="flex items-center justify-center h-48 rounded-xl border-2 border-dashed border-gray-300 dark:border-[#2D2D2D] bg-[#F8FAFC] dark:bg-[#121212] text-gray-400 dark:text-[#64748B]">
                      <span className="text-sm font-mono">{t("scene.noImageYet")}</span>
                    </div>
                  )}

                  {/* Image version history */}
                  {results.length > 1 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {results.map((r, i) => (
                        <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                          <button type="button" onClick={() => updateNodeData(nodeId, { activeResultIndex: i, generatedImageUrl: r.url })} aria-label={t("node.switchToResultN", { n: i + 1 })} className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                            src={r.url}
                            alt={t("node.resultN", { n: i + 1 })}
                            className={`w-14 h-14 object-cover rounded-md cursor-pointer transition-opacity ${
                              i === activeIndex
                                ? "opacity-100 ring-2 ring-primary"
                                : "opacity-50 hover:opacity-80"
                            }`}
                            thumbnail
                            thumbnailWidth={120}
                          /></button>
                          <button
                            type="button"
                            aria-label={t("common.remove")} className="absolute -top-1 -end-1 w-4 h-4 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity"
                            onClick={() => setDeleteConfirm(i)}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {mediaTab === "video" && (
                <>
                  {generatingVideo && (
                    <div className="flex items-center justify-center h-64 rounded-xl bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D]">
                      <div className="flex flex-col items-center gap-2">
                        <Loader2 className="w-8 h-8 animate-spin text-primary-ink" />
                        <span className="text-xs text-gray-500 dark:text-[#94A3B8] font-mono">{t("kling3.generatingVideo")}</span>
                      </div>
                    </div>
                  )}

                  {!generatingVideo && activeVideoUrl && (
                    <div className="relative">
                      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- the video generated for the scene; no captions exist for it */}
                      <video
                        key={activeVideoUrl}
                        src={activeVideoUrl}
                        controls
                        className="w-full rounded-xl max-h-[50vh] bg-black border border-gray-200 dark:border-[#2D2D2D]"
                      />
                    </div>
                  )}

                  {!generatingVideo && !activeVideoUrl && (
                    <div className="flex items-center justify-center h-48 rounded-xl border-2 border-dashed border-gray-300 dark:border-[#2D2D2D] bg-[#F8FAFC] dark:bg-[#121212] text-gray-400 dark:text-[#64748B]">
                      <span className="text-sm font-mono">{t("kling3.noVideoYet")}</span>
                    </div>
                  )}

                  {/* Video version history */}
                  {videoResults.length > 1 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {videoResults.map((r, i) => (
                        <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                          <div
                            className={`w-14 h-14 rounded-md cursor-pointer transition-opacity flex items-center justify-center bg-muted ${
                              i === activeVideoIndex
                                ? "opacity-100 ring-2 ring-primary"
                                : "opacity-50 hover:opacity-80"
                            }`}
                            {...pressable(() => updateNodeData(nodeId, { activeVideoResultIndex: i, generatedVideoUrl: r.url }))}
                          >
                            <Video className="w-4 h-4 text-muted-foreground" />
                            <span className="text-[11px] text-muted-foreground ms-0.5">{i + 1}</span>
                          </div>
                          <button
                            type="button"
                            aria-label={t("common.remove")} className="absolute -top-1 -end-1 w-4 h-4 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity"
                            onClick={() => handleDeleteVideoResult(i)}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Prompt Preview */}
            <div className="px-4 pb-4">
              <Accordion type="single" collapsible>
                <AccordionItem value="prompt" className="border border-gray-200 dark:border-[#2D2D2D] rounded-xl bg-[#F8FAFC] dark:bg-[#121212] overflow-hidden">
                  <AccordionTrigger className="px-4 py-3 text-xs hover:no-underline hover:bg-gray-100 dark:hover:bg-[#1E1E1E] transition-colors">
                    <span className="flex items-center gap-2">
                      <span className="font-semibold text-[11px] uppercase tracking-widest text-gray-500 dark:text-[#64748B]">{t("cfgext.phdGeneratedPrompt")}</span>
                      <span className={`text-[11px] font-mono ${
                        generatedPrompt.length > PROMPT_MAX_LENGTH
                          ? "text-red-500 font-medium"
                          : generatedPrompt.length > PROMPT_MAX_LENGTH * 0.9
                            ? "text-amber-500"
                            : "text-gray-400 dark:text-[#64748B]"
                      }`}>
                        ({generatedPrompt.length}/{PROMPT_MAX_LENGTH})
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="px-4 pb-4 pt-0">
                    <p className="text-xs leading-relaxed whitespace-pre-wrap break-words text-gray-700 dark:text-[#E2E8F0] font-mono">
                      {displayPrompt || t("scene.configurePromptHint")}
                    </p>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          </div>

          {/* Right: Wizard */}
          <div className="w-1/2 flex flex-col overflow-hidden bg-white dark:bg-[#1E1E1E]">
            {/* Stepper - Premium pill tabs */}
            <div className="px-5 pt-5 pb-3 shrink-0">
              <div className="flex items-center gap-2">
                {STEPS.map((s, idx) => {
                  const Icon = s.icon
                  const isActive = currentStep === s.step
                  const isComplete = isStepComplete(s.step) && currentStep > s.step
                  return (
                    <div key={s.step} className="flex items-center flex-1">
                      <button
                        type="button"
                        onClick={() => setCurrentStep(s.step)}
                        className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium transition-all ${
                          isActive
                            ? "bg-cta text-white shadow-md"
                            : isComplete
                              ? "text-green-600 dark:text-green-400 bg-green-500/10 hover:bg-green-500/20"
                              : "text-gray-500 dark:text-[#94A3B8] bg-gray-100 dark:bg-[#2D2D2D] hover:bg-gray-200 dark:hover:bg-[#3D3D3D] hover:text-gray-700 dark:hover:text-white"
                        }`}
                      >
                        {isComplete && !isActive ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Icon className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden sm:inline">{t(s.labelKey)}</span>
                      </button>
                      {idx < STEPS.length - 1 && (
                        <div className="flex-1 h-px bg-gray-200 dark:bg-[#2D2D2D] mx-2" />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Step Content */}
            <div className="flex-1 overflow-y-auto px-5 pb-3">
              <SceneConfig key={currentStep} data={data} onUpdate={handleUpdate} step={currentStep} nodeId={nodeId} />
            </div>

            {/* Step Action Button + Navigation */}
            <div className="px-5 py-4 border-t border-gray-200 dark:border-[#2D2D2D] shrink-0 flex flex-col gap-3 bg-white dark:bg-[#1E1E1E]">
              {/* Per-step action button */}
              {currentStep === 2 && (
                <button
                  type="button"
                  disabled={status === "running"}
                  className="w-full flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium bg-cta hover:bg-cta-hover disabled:opacity-50 text-white rounded-lg transition-all shadow-md hover:shadow-lg"
                  onClick={() => runSingleNode?.(nodeId)}
                >
                  {status === "running" ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> {t("cfgext.entGenerating")}</>
                  ) : activeUrl ? (
                    <><Play className="w-4 h-4" /> {t("scene.regenerateImage")}</>
                  ) : (
                    <><Play className="w-4 h-4" /> {t("scene.generateSceneImage")}</>
                  )}
                </button>
              )}
              {currentStep === 3 && (
                <button
                  type="button"
                  disabled={generatingAllAudio || !(data?.dialogue ?? []).some((d) => d.text.trim() && !(d.generatedAudioResults?.length))}
                  onClick={handleGenerateAllAudio}
                  className="w-full flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium bg-cta hover:bg-cta-hover disabled:opacity-50 text-white rounded-lg transition-all shadow-md hover:shadow-lg"
                >
                  {generatingAllAudio ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> {t("scene.generatingProgress", { current: audioProgress.current, total: audioProgress.total })}</>
                  ) : (
                    <><Mic className="w-4 h-4" /> {t("scene.generateAllAudio")}</>
                  )}
                </button>
              )}
              {currentStep === 4 && (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={!activeUrl || generatingVideo}
                    className="w-full flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium bg-cta hover:bg-cta-hover disabled:opacity-50 text-white rounded-lg transition-all shadow-md hover:shadow-lg"
                    onClick={handleGenerateVideo}
                    title={activeUrl ? t("scene.generateVideoFromImage") : t("scene.generateImageFirst")}
                  >
                    {generatingVideo ? (
                      <><Loader2 className="w-4 h-4 animate-spin" /> {t("scene.generatingVideoCap")}</>
                    ) : activeVideoUrl ? (
                      <><Video className="w-4 h-4" /> {t("scene.regenerateVideo")}</>
                    ) : (
                      <><Video className="w-4 h-4" /> {t("scene.generateVideo")}</>
                    )}
                  </button>
                  {videoError && (
                    <p className="text-xs text-red-500 text-center">{videoError}</p>
                  )}
                </div>
              )}

              {/* Navigation */}
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={currentStep === 1}
                  onClick={() => setCurrentStep((currentStep - 1) as WizardStep)}
                  className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white disabled:opacity-30 disabled:cursor-default transition-colors"
                >
                  <ChevronLeft className={cn("w-4 h-4", isRtl && "rotate-180")} /> {t("common.back")}
                </button>
                <span className="text-sm text-gray-400 dark:text-[#64748B]">
                  {t("scene.stepOf", { current: currentStep, total: STEPS.length })}
                </span>
                {currentStep < 4 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentStep((currentStep + 1) as WizardStep)}
                    className="flex items-center gap-1.5 px-6 py-2 text-sm font-medium rounded-lg bg-cta text-white hover:bg-cta-hover transition-all shadow-md hover:shadow-lg"
                  >
                    {t("common.next")} <ChevronRight className={cn("w-4 h-4", isRtl && "rotate-180")} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex items-center gap-1.5 px-6 py-2 text-sm font-medium rounded-lg bg-cta text-white hover:bg-cta-hover transition-all shadow-md hover:shadow-lg"
                  >
                    {t("common.done")} <Check className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {activeUrl && (
        <MediaPreviewModal
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          type="image"
          url={activeUrl}
        />
      )}
      <DeleteConfirmationDialog
        isOpen={deleteConfirm !== null}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={() => {
          if (deleteConfirm !== null) handleDeleteResult(deleteConfirm)
        }}
      />
      {activeUrl && (
        <ExtractReferencesModal
          isOpen={extractOpen}
          onClose={() => setExtractOpen(false)}
          imageUrl={activeUrl}
          sceneIndex={0}
          sceneCharacters={[]}
          existingReferences={extractedRefs}
          onSave={(refs) => {
            setExtractedRefs(refs)
            for (const ref of refs) {
              if (!ref.imageUrl) continue
              addCharacterDefinition({
                id: crypto.randomUUID(),
                name: ref.name,
                type: "reference",
                category: ref.type,
                referenceImageUrl: ref.imageUrl,
              })
            }
          }}
        />
      )}
    </div>,
    document.body
  )
}
