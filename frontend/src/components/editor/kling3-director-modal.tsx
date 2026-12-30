"use client"

import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { toast } from "sonner"
import { pressable } from "@/lib/pressable"
import { useEffect, useCallback, useState, useRef, useMemo } from "react"
import { createPortal } from "react-dom"
import {
  X, Play, Loader2, Image as ImageIcon, Volume2, ChevronUp, ChevronDown,
  Trash2, Plus, Film, Settings, ChevronDown as ChevronDownIcon, Users,
  Upload, GitBranch,
} from "lucide-react"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useAuth } from "@/hooks/use-auth"
import { useClickOutside } from "@/hooks/use-click-outside"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { useNodeVideoPrice } from "@/hooks/use-seedance-ref-price"
import { uploadFailureText } from "@/lib/api"
import { elementUploadId as elementUploadIdOf, uploadIntoElement } from "@/components/editor/kling3-element-upload"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { kling3NodeRun, kling3SizePatch, klingSoundPatch } from "@/components/editor/config-panels/kling-settings"
import { carriedEdges } from "@/components/editor/workflow-editor/carried-edges"
import { nodeRunCount } from "@/components/editor/workflow-editor/node-run-count"
import { useUnlikeRunsOf } from "@/hooks/use-unlike-runs-credits"
import { isUploadCancelled, useUploadTracker } from "@/lib/upload-tracker"
import { UploadStatus } from "@/components/upload/upload-status"
import { formatCreditUnits } from "@/lib/credit-units"
import { hasCredits } from "@/lib/edition"
import { optimizedImageUrl } from "@/lib/image"
import type { Kling3Mode } from "@nodaro/shared/models"
import type { GeneratedResult, NodeDataByType, WorkflowNode } from "@/types/nodes"
import { isNodeOf } from "@/lib/workflow-node"
import { useT } from "@/lib/i18n"

// ─── MentionTextarea ─────────────────────────────────────────────────────────

interface MentionTextareaProps {
  value: string
  onChange: (value: string) => void
  elements: Array<{ name: string }>
  placeholder?: string
  rows?: number
  className?: string
}

function MentionTextarea({ value, onChange, elements, placeholder, rows, className }: MentionTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [mention, setMention] = useState<{ query: string; atPos: number } | null>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)

  const candidates = elements.filter((el) => el.name.trim())
  const filtered = mention
    ? candidates.filter((el) => el.name.startsWith(mention.query))
    : []

  function detectMention(val: string, cursor: number) {
    const before = val.slice(0, cursor)
    const m = before.match(/@([a-z0-9_]*)$/)
    if (m) {
      setMention({ query: m[1], atPos: cursor - m[0].length })
      setSelectedIdx(0)
    } else {
      setMention(null)
    }
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    onChange(e.target.value)
    detectMention(e.target.value, e.target.selectionStart)
  }

  function insert(name: string) {
    if (!mention || !ref.current) return
    const cursor = ref.current.selectionStart
    const next = value.slice(0, mention.atPos) + `@${name} ` + value.slice(cursor)
    onChange(next)
    setMention(null)
    const newPos = mention.atPos + name.length + 2
    setTimeout(() => {
      if (!ref.current) return
      ref.current.focus()
      ref.current.setSelectionRange(newPos, newPos)
    }, 0)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!mention || filtered.length === 0) return
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setSelectedIdx((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setSelectedIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (filtered[selectedIdx]) {
        e.preventDefault()
        insert(filtered[selectedIdx].name)
      }
    } else if (e.key === "Escape") {
      setMention(null)
    }
  }

  return (
    <div className="relative">
      <textarea
        ref={ref}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={() => setTimeout(() => setMention(null), 150)}
        placeholder={placeholder}
        rows={rows}
        className={className}
      />
      {mention && filtered.length > 0 && (
        <div className="absolute start-0 top-full mt-1 z-50 bg-card border border-border rounded-lg shadow-xl overflow-hidden min-w-[160px]">
          {filtered.map((el, i) => (
            <button
              key={el.name}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); insert(el.name) }}
              className={`flex items-center gap-2 w-full px-3 py-2 text-sm text-start transition-colors ${
                i === selectedIdx
                  ? "bg-[#ff0073]/10 text-primary-ink"
                  : "hover:bg-muted/50 text-foreground"
              }`}
            >
              <span className="font-mono text-primary-ink text-xs">@</span>
              <span>{el.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Types ──────────────────────────────────────────────────────────────────

type DirectorTab = "scene" | "shots" | "elements"

/** The data of a node the Director opens on (`KLING_VIDEO_NODE_TYPES`). */
type DirectorData = NodeDataByType["image-to-video" | "text-to-video" | "generate-video"]

function directorData(node: WorkflowNode | undefined): DirectorData | undefined {
  return isNodeOf(node, "image-to-video", "text-to-video", "generate-video") ? node.data : undefined
}

interface Kling3DirectorModalProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly nodeId: string
}

// Node types that output images
const IMAGE_OUTPUT_TYPES = new Set([
  "generate-image", "upload-image", "scene",
  "character", "object", "location",
  "edit-image", "image-to-image",
])

function getNodeThumbnail(srcData: Record<string, unknown>, nodeType: string): string | undefined {
  if (!IMAGE_OUTPUT_TYPES.has(nodeType)) return undefined
  const results = (srcData.generatedResults as readonly GeneratedResult[] | undefined) ?? []
  const activeIdx = (srcData.activeResultIndex as number | undefined) ?? 0
  return (
    results[activeIdx]?.url ??
    (srcData.generatedImageUrl as string | undefined) ??
    (srcData.url as string | undefined) ??
    (srcData.portraitUrl as string | undefined) ??
    (srcData.mainImageUrl as string | undefined)
  )
}

// ─── Component ──────────────────────────────────────────────────────────────

export function Kling3DirectorModal({ isOpen, onClose, nodeId }: Kling3DirectorModalProps) {
  const { user } = useAuth()
  const t = useT()
  const nodes = useWorkflowStore((s) => s.nodes)
  const edges = useWorkflowStore((s) => s.edges)
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)

  const [activeTab, setActiveTab] = useState<DirectorTab>("scene")
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Each element's upload is tracked under its own id (the same the node's settings panel uses), shown under its buttons.
  const elementUploadId = (index: number) => elementUploadIdOf(nodeId, directorData(useWorkflowStore.getState().nodes.find((n) => n.id === nodeId))?.elements ?? [], index)
  const uploadingIds = useUploadTracker((s) =>
    Object.keys(s.uploads).filter((k) => s.uploads[k]?.phase === "uploading").join("\n"),
  )
  const isElementUploading = (index: number) => uploadingIds.split("\n").includes(elementUploadId(index))
  const [workflowDropdownIndex, setWorkflowDropdownIndex] = useState<number | null>(null)
  const [copiedName, setCopiedName] = useState<string | null>(null)
  const workflowDropdownRef = useRef<HTMLDivElement | null>(null)
  const fileInputRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const elementNameRefs = useRef<Record<number, HTMLInputElement | null>>({})

  const node = nodes.find((n) => n.id === nodeId)
  const data = directorData(node)

  // The price on the node's own Run button: the run's credit id, times the runs one press makes. Like that button,
  // this one names none on an install without credits, or while no price is known.
  const rowCredits = useModelCredits(node && data ? getModelIdentifier(node, carriedEdges(nodes, edges), nodes) : undefined, 25)
  const oneRunCredits = useNodeVideoPrice(nodeId, rowCredits).runCredits
  const credits = useUnlikeRunsOf(nodeId)?.credits ?? oneRunCredits * (node ? nodeRunCount(node, nodes, edges) : 1)

  // ── Resolve connected start frame ──
  const startFrameUrl = useMemo(() => {
    const edge = edges.find((e) => e.target === nodeId && e.targetHandle === "startFrame")
    if (!edge) return undefined
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (!srcNode) return undefined
    return getNodeThumbnail(srcNode.data as Record<string, unknown>, String(srcNode.type ?? ""))
  }, [edges, nodes, nodeId])

  // ── Resolve connected end frame ──
  const endFrameUrl = useMemo(() => {
    const edge = edges.find((e) => e.target === nodeId && e.targetHandle === "endFrame")
    if (!edge) return undefined
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (!srcNode) return undefined
    return getNodeThumbnail(srcNode.data as Record<string, unknown>, String(srcNode.type ?? ""))
  }, [edges, nodes, nodeId])

  // ── Resolve connected audio ──
  const audioLabel = useMemo(() => {
    const edge = edges.find((e) => e.target === nodeId && e.targetHandle === "audio")
    if (!edge) return undefined
    const srcNode = nodes.find((n) => n.id === edge.source)
    if (!srcNode) return undefined
    const srcData = srcNode.data as Record<string, unknown>
    return (srcData.label as string | undefined) ?? String(srcNode.type ?? t("field.audio"))
  }, [edges, nodes, nodeId, t])

  // ── Escape key ──
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape") onClose()
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [isOpen, handleKeyDown])

  // Reset tab on open
  useEffect(() => {
    if (isOpen) setActiveTab("scene")
  }, [isOpen])

  // Auto-focus empty element name input
  useEffect(() => {
    const els = data?.elements ?? []
    const lastIdx = els.length - 1
    if (lastIdx >= 0 && els[lastIdx]?.name === "") {
      elementNameRefs.current[lastIdx]?.focus()
    }
  }, [data?.elements?.length])

  // ── Workflow image nodes for "From Workflow" picker ──
  const IMAGE_NODE_TYPES = useMemo(() => new Set([
    "generate-image", "upload-image", "scene", "character", "object", "location", "edit-image", "image-to-image",
  ]), [])

  const workflowImageNodes = useMemo(() => {
    return nodes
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
        return { id: n.id, type: String(n.type), label: (nd.label as string) ?? String(n.type), thumbUrl }
      })
  }, [nodes, IMAGE_NODE_TYPES])

  // Close workflow dropdown on outside click
  useClickOutside(workflowDropdownRef, () => setWorkflowDropdownIndex(null), workflowDropdownIndex !== null)

  if (!isOpen || !data) return null

  const status = data.executionStatus ?? "idle"
  const videoResults = data.generatedResults ?? []
  const activeIndex = data.activeResultIndex ?? 0
  const activeVideoUrl = videoResults[activeIndex]?.url ?? data.generatedVideoUrl

  // ── Helpers (immutable updates) ──
  function handleUpdate(updates: Record<string, unknown>) {
    updateNodeData(nodeId, updates)
  }

  // A workflow written outside the editor can hold shots that are not a list: its run is refused, and they are written anew here.
  const shots = Array.isArray(data.shots) ? data.shots : []
  // What the node's run renders: its size, its length and its sound.
  const { mode, clip } = kling3NodeRun(data)
  const elements = data.elements ?? []

  function handleAddShot() {
    handleUpdate({ shots: [...shots, { prompt: "", duration: 3 }] })
  }
  function handleRemoveShot(index: number) {
    handleUpdate({ shots: shots.filter((_, i) => i !== index) })
  }
  function handleUpdateShot(index: number, field: "prompt" | "duration", value: string | number) {
    handleUpdate({ shots: shots.map((s, i) => i === index ? { ...s, [field]: value } : s) })
  }
  function handleMoveShot(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= shots.length) return
    const next = [...shots]
    const temp = next[index]
    next[index] = next[target]!
    next[target] = temp!
    handleUpdate({ shots: next })
  }

  function handleAddElement() {
    handleUpdate({ elements: [...elements, { name: "", description: "", type: "image" as const, urls: [] }] })
  }
  function handleRemoveElement(index: number) {
    handleUpdate({ elements: elements.filter((_, i) => i !== index) })
  }
  function handleUpdateElement(index: number, field: string, value: unknown) {
    handleUpdate({ elements: elements.map((el, i) => i === index ? { ...el, [field]: value } : el) })
  }
  function handleRemoveElementUrl(elementIndex: number, urlIndex: number) {
    handleUpdate({
      elements: elements.map((el, i) =>
        i === elementIndex ? { ...el, urls: el.urls.filter((_, ui) => ui !== urlIndex) } : el
      ),
    })
  }

  async function handleElementUpload(elementIndex: number, file: File) {
    try {
      await uploadIntoElement(nodeId, elementIndex, file, user?.id)
    } catch (err) {
      if (isUploadCancelled(err)) return
      toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
    }
  }

  function handleAddFromWorkflow(elementIndex: number, url: string) {
    handleUpdate({
      elements: elements.map((el, i) =>
        i === elementIndex ? { ...el, urls: [...el.urls, url] } : el
      ),
    })
    setWorkflowDropdownIndex(null)
  }

  // ── Tab button styling (pill style like SceneEditorModal) ──
  const tabClass = (tab: DirectorTab) =>
    `flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium transition-all ${
      activeTab === tab
        ? "bg-cta text-white shadow-md"
        : "text-gray-500 dark:text-[#94A3B8] bg-gray-100 dark:bg-[#2D2D2D] hover:bg-gray-200 dark:hover:bg-[#3D3D3D] hover:text-gray-700 dark:hover:text-white"
    }`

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
        {/* ═══ Header ═══ */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] shrink-0">
          <div className="flex items-center gap-3">
            <Film className="w-4 h-4 text-primary-ink" />
            <h2 className="text-sm font-semibold uppercase tracking-widest text-gray-700 dark:text-[#ff0073]">
              {t("kling3.title")}
            </h2>
            {/* Status badges */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-purple-500/15 text-purple-400 font-medium">
                {mode === "std" ? "Std" : mode === "4K" ? "4K" : "Pro"}
              </span>
              <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-400 font-medium">
                {data.aspectRatio ?? "16:9"}
              </span>
              {clip.sound && (
                <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-green-500/15 text-green-400 font-medium">
                  {t("kling3.soundBadge")}
                </span>
              )}
            </div>
          </div>
          <button aria-label={t("common.close")}
            type="button"
            className="p-1.5 text-gray-400 dark:text-[#64748B] hover:text-gray-700 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-[#2D2D2D] transition-colors"
            onClick={onClose}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* ═══ Body ═══ */}
        <div className="flex flex-1 overflow-hidden">
          {/* ─── Left Panel: Preview ─── */}
          <div className="w-[35%] flex flex-col border-e border-gray-200 dark:border-[#2D2D2D] overflow-y-auto bg-white dark:bg-[#1E1E1E]">
            <div className="p-4 flex flex-col gap-4">
              {/* Start Frame */}
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-2 block">
                  {t("vidcfg.startFrame")}
                </span>
                {startFrameUrl ? (
                  <img
                    src={startFrameUrl}
                    alt={t("kling3.startFrameAlt")}
                    className="w-full rounded-xl object-contain max-h-[30vh] bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D]"
                  />
                ) : (
                  <div className="flex items-center justify-center h-32 rounded-xl border-2 border-dashed border-gray-300 dark:border-[#2D2D2D] bg-[#F8FAFC] dark:bg-[#121212] text-gray-400 dark:text-[#64748B]">
                    <div className="flex flex-col items-center gap-1.5">
                      <ImageIcon className="w-6 h-6" />
                      <span className="text-[11px] font-mono">{t("kling3.connectStartFrame")}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* End Frame */}
              {data.multiShot ? (
                <p className="text-[11px] text-muted-foreground italic">{t("kling3.endFrameUnavailable")}</p>
              ) : (
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-2 block">
                    {t("kling3.endFrame")}
                  </span>
                  {endFrameUrl ? (
                    <img
                      src={endFrameUrl}
                      alt={t("kling3.endFrameAlt")}
                      className="w-full rounded-xl object-contain max-h-[30vh] bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D]"
                    />
                  ) : (
                    <div className="flex items-center justify-center h-32 rounded-xl border-2 border-dashed border-gray-300 dark:border-[#2D2D2D] bg-[#F8FAFC] dark:bg-[#121212] text-gray-400 dark:text-[#64748B]">
                      <div className="flex flex-col items-center gap-1.5">
                        <ImageIcon className="w-6 h-6" />
                        <span className="text-[11px] font-mono">{t("kling3.connectEndFrame")}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Video Player / Loading / Placeholder */}
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-2 block">
                  {t("kling3.generatedVideo")}
                </span>
                {status === "running" && (
                  <div className="flex items-center justify-center h-48 rounded-xl bg-[#F8FAFC] dark:bg-[#121212] border border-gray-200 dark:border-[#2D2D2D]">
                    <div className="flex flex-col items-center gap-2">
                      <Loader2 className="w-8 h-8 animate-spin text-primary-ink" />
                      <span className="text-xs text-gray-500 dark:text-[#94A3B8] font-mono">{t("kling3.generatingVideo")}</span>
                      {data.currentJobProgress != null && data.currentJobProgress > 0 && (
                        <div className="w-32 h-1.5 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#ff0073] transition-all duration-300 ease-out"
                            style={{ width: `${data.currentJobProgress}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {status !== "running" && activeVideoUrl && (
                  // eslint-disable-next-line jsx-a11y/media-has-caption -- the video Kling generated; no captions exist for it
                  <video
                    key={activeVideoUrl}
                    src={activeVideoUrl}
                    controls
                    className="w-full rounded-xl max-h-[40vh] bg-black border border-gray-200 dark:border-[#2D2D2D]"
                  />
                )}

                {status !== "running" && !activeVideoUrl && (
                  <div className="flex items-center justify-center h-36 rounded-xl border-2 border-dashed border-gray-300 dark:border-[#2D2D2D] bg-[#F8FAFC] dark:bg-[#121212] text-gray-400 dark:text-[#64748B]">
                    <div className="flex flex-col items-center gap-1.5">
                      <Film className="w-6 h-6" />
                      <span className="text-[11px] font-mono">{t("kling3.noVideoYet")}</span>
                    </div>
                  </div>
                )}

                {/* Video version history */}
                {videoResults.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto mt-2 pb-1">
                    {videoResults.map((r, i) => (
                      <div key={`${r.jobId}-${i}`} className="relative group/thumb shrink-0">
                        <div
                          className={`w-14 h-14 rounded-md cursor-pointer transition-opacity flex items-center justify-center bg-muted ${
                            i === activeIndex
                              ? "opacity-100 ring-2 ring-primary"
                              : "opacity-50 hover:opacity-80"
                          }`}
                          {...pressable(() => updateNodeData(nodeId, { activeResultIndex: i, generatedVideoUrl: r.url }))}
                        >
                          <Film className="w-4 h-4 text-muted-foreground" />
                          <span className="text-[11px] text-muted-foreground ms-0.5">{i + 1}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Audio indicator */}
              {audioLabel && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-green-500/5 border border-green-500/20">
                  <Volume2 className="w-4 h-4 text-green-500" />
                  <span className="text-xs text-green-700 dark:text-green-400">{audioLabel}</span>
                </div>
              )}

              {/* Element Thumbnails Grid */}
              {elements.length > 0 && elements.some((el) => el.urls.length > 0) && (
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-2 block">
                    {t("kling3.elementReferences")}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {elements.filter((el) => el.urls.length > 0).map((el) => (
                      <div key={el.name} className="flex flex-col items-center gap-1">
                        <div className="w-16 h-16 rounded-lg overflow-hidden border border-border">
                          <img src={optimizedImageUrl(el.urls[0]!)} alt={el.name} className="w-full h-full object-cover" />
                        </div>
                        <span className="text-[11px] text-muted-foreground font-mono">@{el.name}</span>
                        {el.urls.length > 1 && (
                          <span className="text-[11px] text-muted-foreground">{t("kling3.moreCount", { n: el.urls.length - 1 })}</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ─── Right Panel: Config Tabs ─── */}
          <div className="w-[65%] flex flex-col overflow-hidden bg-white dark:bg-[#1E1E1E]">
            {/* Tab Bar (pill style) */}
            <div className="px-5 pt-5 pb-3 shrink-0">
              <div className="flex items-center gap-2">
                <button type="button" className={tabClass("scene")} onClick={() => setActiveTab("scene")}>
                  {t("cfgshared.badgeScene")}
                </button>
                <button type="button" className={tabClass("shots")} onClick={() => setActiveTab("shots")}>
                  {t("pipe.stageShots")} {data.multiShot && shots.length > 0 ? `(${shots.length})` : ""}
                </button>
                <button type="button" className={tabClass("elements")} onClick={() => setActiveTab("elements")}>
                  {t("cfgext.kling3TabElements")} {elements.length > 0 ? `(${elements.length})` : ""}
                </button>
              </div>
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto px-6 pb-4">

              {/* ═══ SCENE TAB ═══ */}
              {activeTab === "scene" && (
                <div className="flex flex-col gap-4">
                  {/* Scene Name */}
                  <div>
                    <label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-1.5 block">
                      {t("scenecfg.sceneName")}
                    </label>
                    <input
                      type="text"
                      value={(data as Record<string, unknown>).sceneName as string ?? ""}
                      onChange={(e) => handleUpdate({ sceneName: e.target.value })}
                      placeholder={t("kling3.sceneNamePlaceholder")}
                      className="w-full h-10 px-3 text-base font-medium rounded-lg border border-border bg-muted/30 focus:border-[#ff0073] focus:ring-1 focus:ring-[#ff0073]/20 outline-none transition-colors"
                    />
                  </div>

                  {/* Master Prompt */}
                  <div>
                    <label className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B] mb-1.5 block">
                      {t("kling3.masterPrompt")}
                    </label>
                    <MentionTextarea
                      value={(data.motionPrompt as string) ?? ""}
                      onChange={(v) => handleUpdate({ motionPrompt: v })}
                      elements={elements}
                      placeholder={t("cfgext.kling3PhSceneDescription")}
                      rows={5}
                      className="w-full p-3 text-sm min-h-[150px] rounded-lg border border-border bg-muted/30 focus:border-[#ff0073] focus:ring-1 focus:ring-[#ff0073]/20 outline-none resize-none leading-relaxed transition-colors"
                    />
                    <p className="text-[11px] text-muted-foreground mt-1">
                      {t("kling3.mentionTipPre")} <code className="font-mono text-primary-ink">@name</code> {t("kling3.mentionTipPost")}
                    </p>
                  </div>

                  {/* Generation Settings (collapsible) */}
                  <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(!settingsOpen)}
                      className="flex items-center justify-between w-full px-4 py-3 text-start hover:bg-muted/30 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <Settings className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 dark:text-[#64748B]">
                          {t("cfgext.kling3GenerationSettings")}
                        </span>
                      </div>
                      <ChevronDownIcon className={`w-4 h-4 text-muted-foreground transition-transform ${settingsOpen ? "rotate-180" : ""}`} />
                    </button>
                    {settingsOpen && (
                      <div className="px-4 pb-4 pt-1 space-y-3 border-t border-border">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-[11px] text-muted-foreground mb-1 block">{t("field.mode")}</label>
                            <select
                              value={mode}
                              onChange={(e) => handleUpdate(kling3SizePatch(e.target.value as Kling3Mode))}
                              className="w-full h-8 px-2 text-xs rounded-md border border-border bg-muted/30 outline-none"
                            >
                              <option value="pro">{t("vidcfg.pro1080p")}</option>
                              <option value="std">{t("vidcfg.standard720p")}</option>
                              <option value="4K">{t("cfgext.kling3Mode4k")}</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[11px] text-muted-foreground mb-1 block">{t("field.aspectRatio")}</label>
                            <select
                              value={data.aspectRatio ?? "16:9"}
                              onChange={(e) => handleUpdate({ aspectRatio: e.target.value })}
                              className="w-full h-8 px-2 text-xs rounded-md border border-border bg-muted/30 outline-none"
                            >
                              <option value="16:9">16:9</option>
                              <option value="9:16">9:16</option>
                              <option value="1:1">1:1</option>
                            </select>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 py-1" title={data.multiShot ? t("cfgext.kling3SoundRequiredTitle") : undefined}>
                          <input
                            type="checkbox"
                            id="directorSound"
                            checked={clip.sound}
                            onChange={(e) => handleUpdate(klingSoundPatch(e.target.checked))}
                            disabled={!!data.multiShot}
                            className="rounded border-muted-foreground/40 accent-[#ff0073] disabled:opacity-50"
                          />
                          <label htmlFor="directorSound" className={`text-xs ${data.multiShot ? "text-muted-foreground" : ""}`}>{t("cfgext.kling3SoundEffects")}</label>
                          {data.multiShot ? (
                            <span className="text-[11px] text-muted-foreground ms-auto italic">{t("cfgext.kling3RequiredForMultiShot")}</span>
                          ) : (
                            <span className="text-[11px] text-muted-foreground ms-auto">{t("cfgext.kling3LipSyncSfx")}</span>
                          )}
                        </div>

                        <div>
                          <label className="text-[11px] text-muted-foreground mb-1 block">{t("field.duration")}</label>
                          {clip.fromShots ? (
                            <div className="flex items-center gap-2 h-8 px-3 rounded-md border border-border bg-muted/30 text-xs text-muted-foreground">
                              {t("cfgext.kling3DurationFromShots", { n: clip.durationSec })}
                            </div>
                          ) : (
                            <select
                              value={String(data.duration || 5)}
                              onChange={(e) => handleUpdate({ duration: parseInt(e.target.value, 10) })}
                              className="w-full h-8 px-2 text-xs rounded-md border border-border bg-muted/30 outline-none"
                            >
                              {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((d) => (
                                <option key={d} value={String(d)}>{d}s</option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Info */}
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {t("cfgext.kling3Blurb")}
                  </p>
                </div>
              )}

              {/* ═══ SHOTS TAB ═══ */}
              {activeTab === "shots" && (
                <div className="flex flex-col gap-4">
                  {/* Toggle */}
                  <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id="directorMultiShot"
                          checked={data.multiShot ?? false}
                          onChange={(e) => {
                            const checked = e.target.checked
                            if (checked && shots.length === 0) {
                              handleUpdate({ multiShot: true, shots: [{ prompt: "", duration: 3 }] })
                            } else {
                              handleUpdate({ multiShot: checked })
                            }
                          }}
                          className="rounded border-muted-foreground/40 accent-[#ff0073]"
                        />
                        <label htmlFor="directorMultiShot" className="text-sm font-medium">{t("cfgext.kling3MultiShotMode")}</label>
                      </div>
                      {data.multiShot && (
                        <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${clip.problem ? "bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400" : "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400"}`}>
                          {t("kling3.durationOfMax", { n: clip.durationSec })}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-2">
                      {t("kling3.splitHint")}
                    </p>
                  </div>

                  {data.multiShot ? (
                    <div className="flex flex-col gap-3">
                      {/* Director Tips */}
                      <div className="rounded-xl border border-border bg-gradient-to-br from-[#ff0073]/5 to-purple-500/5 p-4 space-y-2">
                        <span className="text-xs font-semibold text-foreground">{t("cfgext.kling3DirectorTips")}</span>
                        <div className="grid grid-cols-1 gap-1">
                          <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipDialogue")}</span>
                          <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipVoiceTone")}</span>
                          <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipCamera")}</span>
                          <span className="text-[11px] text-muted-foreground">{t("cfgext.kling3TipLanguages")}</span>
                        </div>
                      </div>

                      {/* Shot Cards */}
                      {shots.map((shot, i) => (
                        <div key={i} className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3">
                          <div className="flex items-center gap-2">
                            <span className="text-base font-bold text-foreground shrink-0">{t("cfgext.kling3ShotN", { n: i + 1 })}</span>
                            <select
                              value={String(shot.duration)}
                              onChange={(e) => handleUpdateShot(i, "duration", parseInt(e.target.value, 10))}
                              className="h-8 w-24 text-sm rounded-md border border-border bg-muted/30 px-2 outline-none"
                            >
                              {Array.from({ length: 12 }, (_, k) => k + 1).map((d) => (
                                <option key={d} value={String(d)}>{d}s</option>
                              ))}
                            </select>
                            <div className="flex-1" />
                            <button
                              type="button"
                              onClick={() => handleMoveShot(i, -1)}
                              disabled={i === 0}
                              className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors"
                              title={t("preset.moveUp")}
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveShot(i, 1)}
                              disabled={i === shots.length - 1}
                              className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors"
                              title={t("preset.moveDown")}
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                            {shots.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveShot(i)}
                                className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground hover:text-red-500 transition-colors"
                                title={t("cfgext.kling3DeleteShot")}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                          <MentionTextarea
                            value={shot.prompt}
                            onChange={(v) => handleUpdateShot(i, "prompt", v)}
                            elements={elements}
                            placeholder={t("kling3.shotPromptPlaceholder")}
                            rows={4}
                            className="w-full p-3 text-sm min-h-[100px] rounded-lg border border-border bg-muted/30 focus:border-[#ff0073] focus:ring-1 focus:ring-[#ff0073]/20 outline-none resize-none leading-relaxed transition-colors"
                          />
                          <p className="text-[11px] text-muted-foreground">
                            {t("kling3.shotHint")}
                          </p>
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

                      {/* Add Shot */}
                      <button
                        type="button"
                        onClick={handleAddShot}
                        disabled={shots.length >= 6}
                        className="w-full py-3 rounded-xl border-2 border-dashed border-border hover:border-[#ff0073]/50 hover:bg-[#ff0073]/5 text-sm font-medium text-muted-foreground hover:text-primary-ink transition-colors disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground disabled:hover:bg-transparent flex items-center justify-center gap-2"
                      >
                        <Plus className="w-4 h-4" /> {t("cfgext.kling3AddShot")} {shots.length < 6 && `(${shots.length}/6)`}
                      </button>

                      {/* Total Duration */}
                      {clip.fromShots && clip.durationSec > 15 && (
                        <p className="text-xs text-red-500 text-center font-medium">
                          {t("kling3.durationExceeds", { n: clip.durationSec })}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center justify-center h-32 text-muted-foreground">
                      <p className="text-sm">{t("kling3.enableMultiShotHint")}</p>
                    </div>
                  )}
                </div>
              )}

              {/* ═══ ELEMENTS TAB ═══ */}
              {activeTab === "elements" && (
                <div className="flex flex-col gap-4">
                  {elements.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-12 gap-3">
                      <Users className="w-12 h-12 text-muted-foreground" />
                      <span className="text-sm font-medium text-foreground">{t("cfgext.kling3NoElements")}</span>
                      <p className="text-xs text-muted-foreground max-w-[300px] text-center">
                        {t("kling3.elementsHint")}
                      </p>
                    </div>
                  )}

                  {elements.map((el, i) => (
                    <div key={i} className="rounded-xl border-2 border-border hover:border-[#ff0073]/30 bg-gradient-to-b from-card to-card/80 p-5 shadow-lg space-y-4 transition-colors">
                      {/* HEADER ROW */}
                      <div className="flex items-center gap-3">
                        <span className="text-2xl text-primary-ink font-black shrink-0">@</span>
                        <input
                          ref={(ref) => { elementNameRefs.current[i] = ref }}
                          type="text"
                          value={el.name}
                          onChange={(e) => handleUpdateElement(i, "name", e.target.value.toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, ""))}
                          placeholder={t("cfgext.kling3PhElementName")}
                          className={`h-9 min-w-[150px] max-w-[200px] px-1 text-base font-semibold bg-transparent border-b-2 font-mono outline-none transition-all ${el.name === "" ? "border-red-500" : "border-[#ff0073]"} focus:border-[#ff0073] focus:shadow-[0_2px_8px_rgba(255,0,115,0.15)]`}
                        />
                        <button
                          type="button"
                          onClick={() => handleUpdateElement(i, "type", el.type === "image" ? "video" : "image")}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors shrink-0 ${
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
                          className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground hover:text-red-500 transition-colors shrink-0"
                          title={t("cfgext.kling3DeleteElement")}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* DESCRIPTION */}
                      <div>
                        <div className="flex items-baseline gap-1 mb-1">
                          <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{t("common.description")}</span>
                          <span className="text-[11px] text-primary-ink">*</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground mb-1.5 leading-relaxed">
                          {t("kling3.elementDescPre")} <span className="font-mono">@{el.name || t("utilcfg.phParamName")}</span> {t("kling3.elementDescPost")}
                        </p>
                        <textarea
                          value={el.description}
                          onChange={(e) => handleUpdateElement(i, "description", e.target.value.slice(0, 100))}
                          maxLength={100}
                          placeholder={t("kling3.elementDescPlaceholder")}
                          className="w-full min-h-[60px] px-3 py-2 text-sm rounded-xl border-2 border-border bg-background outline-none focus:border-[#ff0073] resize-none leading-relaxed transition-colors"
                        />
                        <span className={`text-[11px] mt-0.5 block text-end ${el.description.length >= 100 ? "text-red-500" : el.description.length > 80 ? "text-yellow-500" : "text-muted-foreground"}`}>
                          {el.description.length}/100
                        </span>
                      </div>

                      {/* REFERENCE IMAGES */}
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-1.5 block">{el.type === "video" ? t("kling3.referenceVideos") : t("kling3.referenceImages")}</span>
                        {el.urls.length > 0 ? (
                          <div className="flex items-center gap-3 flex-wrap">
                            {el.urls.map((url, ui) => (
                              <div key={ui} className="relative group/thumb w-20 h-20 shrink-0">
                                <img src={optimizedImageUrl(url)} alt={`${el.name} ${ui + 1}`} className="w-20 h-20 rounded-lg object-cover border border-border" />
                                <button
                                  type="button"
                                  aria-label={t("common.remove")}
                                  className="absolute -top-1.5 -end-1.5 w-6 h-6 flex items-center justify-center bg-red-500 text-white rounded-full opacity-0 group-hover/thumb:opacity-100 transition-opacity shadow-sm"
                                  onClick={() => handleRemoveElementUrl(i, ui)}
                                  title={t("common.remove")}
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center h-[100px] rounded-xl border-2 border-dashed border-[#ff0073]/30 bg-[#ff0073]/5 text-primary-ink">
                            <ImageIcon className="w-8 h-8 mb-1.5" />
                            <span className="text-xs">{t("kling3.dropMedia")}</span>
                          </div>
                        )}
                      </div>

                      {/* Row 4: Add media buttons */}
                      <div className="flex items-center gap-2.5 relative">
                        <button
                          type="button"
                          className="h-9 px-4 rounded-lg border border-dashed border-border hover:border-[#ff0073]/50 text-xs text-muted-foreground hover:text-primary-ink transition-colors flex items-center gap-1.5"
                          onClick={() => alert(t("common.comingSoon"))}
                        >
                          <ImageIcon className="w-3.5 h-3.5" /> {t("toolbar.library")}
                        </button>
                        <button
                          type="button"
                          className="h-9 px-4 rounded-lg border border-dashed border-border hover:border-[#ff0073]/50 text-xs text-muted-foreground hover:text-primary-ink transition-colors disabled:opacity-40 flex items-center gap-1.5"
                          disabled={isElementUploading(i)}
                          onClick={() => fileInputRefs.current[i]?.click()}
                        >
                          {isElementUploading(i) ? (
                            t("cfgext.kling3Uploading")
                          ) : (
                            <><Upload className="w-3.5 h-3.5" /> {t("common.upload")}</>
                          )}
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
                          className="h-9 px-4 rounded-lg border border-dashed border-border hover:border-[#ff0073]/50 text-xs text-muted-foreground hover:text-primary-ink transition-colors flex items-center gap-1.5"
                          onClick={() => setWorkflowDropdownIndex(workflowDropdownIndex === i ? null : i)}
                        >
                          <GitBranch className="w-3.5 h-3.5" /> {t("apps.workflow")}
                        </button>

                        {/* From Workflow dropdown */}
                        {workflowDropdownIndex === i && (
                          <div
                            ref={workflowDropdownRef}
                            className="absolute top-full start-0 mt-1 w-64 max-h-52 overflow-y-auto z-50 rounded-xl border border-border bg-card shadow-lg"
                          >
                            {workflowImageNodes.length === 0 ? (
                              <p className="text-[11px] text-muted-foreground p-3 text-center">{t("cfgext.kling3NoImageNodes")}</p>
                            ) : (
                              workflowImageNodes.map((wfNode) => (
                                <button
                                  key={wfNode.id}
                                  type="button"
                                  className="flex items-center gap-2 w-full px-3 py-2.5 text-start hover:bg-muted/50 transition-colors"
                                  disabled={!wfNode.thumbUrl}
                                  onClick={() => wfNode.thumbUrl && handleAddFromWorkflow(i, wfNode.thumbUrl)}
                                >
                                  {wfNode.thumbUrl ? (
                                    <img src={optimizedImageUrl(wfNode.thumbUrl, { width: 64 })} alt={wfNode.label} className="w-8 h-8 rounded-lg object-cover border border-border shrink-0" />
                                  ) : (
                                    <div className="w-8 h-8 rounded-lg bg-muted/30 border border-dashed border-muted-foreground/20 flex items-center justify-center shrink-0">
                                      <ImageIcon className="w-3.5 h-3.5 text-muted-foreground" />
                                    </div>
                                  )}
                                  <div className="flex flex-col min-w-0">
                                    <span className="text-xs font-medium truncate">{wfNode.label}</span>
                                    <span className="text-[11px] text-muted-foreground">{wfNode.type}</span>
                                  </div>
                                  {!wfNode.thumbUrl && <span className="text-[11px] text-muted-foreground ms-auto">{t("cfgext.kling3NoOutput")}</span>}
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                      <UploadStatus uploadId={elementUploadId(i)} />

                      {/* VOICE HINT */}
                      {el.type === "image" && (
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          {t("kling3.voiceTip")}
                        </p>
                      )}
                    </div>
                  ))}

                  {/* Add Element */}
                  <button
                    type="button"
                    onClick={handleAddElement}
                    disabled={elements.length >= 5}
                    className="w-full py-3 rounded-xl border-2 border-dashed border-border hover:border-[#ff0073]/50 hover:bg-[#ff0073]/5 text-sm font-medium text-muted-foreground hover:text-primary-ink transition-colors disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground disabled:hover:bg-transparent flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4" /> {t("cfgext.kling3AddElement")} {elements.length < 5 && `(${elements.length}/5)`}
                  </button>

                  {/* Example */}
                  <div className="rounded-xl border border-border bg-gradient-to-br from-[#ff0073]/5 to-transparent p-4 space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">{t("kling3.useMentionHint")}</p>
                    <p className="font-mono text-[11px] text-foreground">{t("kling3.mentionExample")}</p>
                  </div>
                </div>
              )}
            </div>

            {/* ═══ Bottom Bar ═══ */}
            <div className="px-5 py-4 border-t border-gray-200 dark:border-[#2D2D2D] shrink-0 flex items-center justify-between bg-white dark:bg-[#1E1E1E]">
              <button
                type="button"
                disabled={status === "running"}
                className="flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium bg-cta hover:bg-cta-hover disabled:opacity-50 text-white rounded-lg transition-all shadow-md hover:shadow-lg"
                onClick={() => runSingleNode?.(nodeId)}
              >
                {status === "running" ? (
                  <><Loader2 className="w-4 h-4 animate-spin" /> {t("cfgext.entGenerating")}</>
                ) : (
                  <><Play className="w-4 h-4" /> {hasCredits() && credits > 0 ? t("kling3.runThisNode", { credits: formatCreditUnits(credits) }) : t("configPanel.runThisNode")}</>
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 text-sm font-medium rounded-lg border border-border hover:bg-muted/50 transition-colors"
              >
                {t("common.done")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
