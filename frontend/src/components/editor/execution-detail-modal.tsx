"use client"

import { useState } from "react"
import { X, Download, Copy, Check, ChevronDown, ChevronRight, Loader2, Clock, Zap, Share2, Trash2, Sliders, Coins, DollarSign } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { Job } from "@/lib/api"
import { deleteJob } from "@/lib/api"
import { isCloud } from "@/lib/edition"
import { useAuth } from "@/hooks/use-auth"
import { useProviderDetailsHiddenFromCache } from "@/lib/provider-details-cache"
import { formatCreditUnits, creditUnits } from "@/lib/credit-units"
import { jobCreditsShown } from "@/lib/job-credits"
import { toast } from "sonner"
import { labelOf, useT, tx } from "@/lib/i18n"
import { IMAGE_CRITIC_MODE_LABEL } from "@/lib/image-critic-mode-copy"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { openVideoDownload } from "@/lib/video-result-download"
import { CachedImage } from "@/components/ui/cached-image"
import { WaveformAudioPlayer } from "@/components/audio-player"
import { PreviewBadge, isPreviewOutput } from "@/components/render/preview-badge"
import { type NodeState, formatNodeType } from "./execution-utils"
import { shownJobRecord, shownNodeState } from "./execution-detail-json"
import { formatDate } from "@/lib/i18n/format"
import { walletReasonOfJob, walletReasonText, walletRefusalOf, walletRefusalOfJobHint } from "@/lib/wallet-refusal-copy"
import { cancelledRunText } from "@/lib/execution-error-text"
import { WalletOfferLink } from "@/components/wallet-refusal-note"

const STATUS_COLORS: Record<string, string> = {
  completed: "bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400",
  failed: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-400",
  processing: "bg-yellow-100 text-yellow-700 dark:bg-yellow-500/20 dark:text-yellow-400",
  pending: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400",
  queued: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400",
  cancelled: "bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-400",
}

function getCostDisplayForModal(job: Job, showDollars: boolean): string {
  if (showDollars) {
    const cost = job.cost ?? job.display_cost ?? job.provider_cost
    if (cost == null) return "-"
    if (cost < 0.01) return `$${cost.toFixed(4)}`
    return `$${cost.toFixed(3)}`
  }
  // The run's charge once it settled, its hold until then (`jobCreditsShown`;
  // a run's figures include its steps). A run settled below its hold shows
  // both, and what went back once every hold in it settled. A job row carries
  // RAW Nodaro credits — converted here, at render.
  const { shown, held, charged, released, open } = jobCreditsShown(job)
  if (shown == null) return "-"
  // "Held N" only while the hold is open; a job with no charge recorded (a
  // free run, no usage log) shows its figure as it always did.
  if (open && held != null) return tx("exec.heldOnly", { held: formatCreditUnits(held) })
  if (charged != null && held != null && charged < held) {
    if (released != null) {
      return tx("exec.chargedHeldReleased", {
        charged: formatCreditUnits(charged),
        held: creditUnits(held),
        released: creditUnits(released),
      })
    }
    return tx("exec.chargedOfHeld", { charged: formatCreditUnits(charged), held: creditUnits(held) })
  }
  if (charged != null && held != null && charged !== held) {
    return tx("exec.costWithEstimate", { actual: formatCreditUnits(charged), estimated: creditUnits(held) })
  }
  return formatCreditUnits(shown)
}

interface ExecutionDetailModalProps {
  readonly job: Job | null
  readonly open: boolean
  readonly onClose: () => void
  readonly onDeleted?: (jobId: string) => void
  readonly showDollars?: boolean
  readonly nodeInfo?: { nodeId: string; state: NodeState }
}

type InputTabType = "form" | "json"
type OutputTabType = "preview" | "json"

function getOutputUrl(outputData: Job["output_data"]): string | null {
  if (!outputData) return null
  // Check for direct URL fields in our output_data structure
  if (outputData.imageUrl) return outputData.imageUrl
  if (outputData.videoUrl) return outputData.videoUrl
  if (outputData.audioUrl) return outputData.audioUrl
  // Fallback: check for generic url or output field
  if (typeof outputData.url === "string") return outputData.url
  if (typeof outputData.output === "string") return outputData.output
  if (Array.isArray(outputData.output) && outputData.output.length > 0 && typeof outputData.output[0] === "string") {
    return outputData.output[0]
  }
  // Component jobs: output_data is { nodeId: "url" } — find first URL value
  for (const val of Object.values(outputData)) {
    if (typeof val === "string" && (val.startsWith("https://") || val.startsWith("http://"))) return val
  }
  return null
}

function isVideoUrl(url: string): boolean {
  const lower = url.toLowerCase()
  return lower.includes(".mp4") || lower.includes(".webm") || lower.includes(".mov") || lower.includes("video")
}

function isImageUrl(url: string): boolean {
  const lower = url.toLowerCase()
  return lower.includes(".png") || lower.includes(".jpg") || lower.includes(".jpeg") || lower.includes(".webp") || lower.includes(".gif") || lower.includes(".svg") || lower.includes(".avif") || lower.includes(".heic") || lower.includes(".heif")
}

function hasCriticOutput(outputData: Job["output_data"]): boolean {
  if (!outputData) return false
  return (
    typeof outputData.score === "number" ||
    typeof outputData.approved === "boolean" ||
    typeof outputData.feedback === "string" ||
    typeof outputData.reason === "string"
  )
}

type CriticPerModeEntry = { score: number; feedback: string }
type CriticIssue = { category: string; severity: "blocking" | "warning" | "info"; description: string }

function CriticOutputPreview({ outputData }: { outputData: Record<string, unknown> }) {
  const score = typeof outputData.score === "number" ? outputData.score : undefined
  const approved = typeof outputData.approved === "boolean" ? outputData.approved : undefined
  const feedback = (outputData.feedback as string | undefined) ?? (outputData.reason as string | undefined) ?? ""
  const details = outputData.details as { perMode?: Record<string, CriticPerModeEntry | undefined>; issues?: CriticIssue[] } | undefined
  const mode = outputData.mode as string | undefined
  const perModeEntries = details?.perMode
    ? (Object.entries(details.perMode).filter(([, v]) => v != null) as Array<[string, CriticPerModeEntry]>)
    : []
  const issues = details?.issues ?? []
  const t = useT()

  return (
    <div className="rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D] p-4 space-y-4">
      <div className="flex items-baseline gap-3">
        {score !== undefined && (
          <span className={`text-3xl font-bold ${approved ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
            {score.toFixed(2)}
          </span>
        )}
        {approved !== undefined && (
          <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${
            approved
              ? "bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400"
              : "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-400"
          }`}>
            {approved ? t("exec.criticApproved") : t("exec.criticRejected")}
          </span>
        )}
        {mode && (
          <span className="text-xs text-gray-500 dark:text-[#94A3B8]">
            {t("exec.criticMode", { mode: labelOf(IMAGE_CRITIC_MODE_LABEL, mode, t) })}
          </span>
        )}
      </div>
      {feedback && (
        <div>
          <div className="text-xs font-semibold text-gray-500 dark:text-[#94A3B8] uppercase tracking-wider mb-1">{t("node.feedback")}</div>
          <p className="text-sm text-gray-700 dark:text-[#E2E8F0] whitespace-pre-wrap break-words">{feedback}</p>
        </div>
      )}
      {perModeEntries.length > 0 && (
        <div>
          <div className="text-xs font-semibold text-gray-500 dark:text-[#94A3B8] uppercase tracking-wider mb-1">{t("exec.perModeBreakdown")}</div>
          <ul className="space-y-1">
            {perModeEntries.map(([m, r]) => (
              <li key={m} className="text-xs text-gray-700 dark:text-[#E2E8F0]">
                <span className="font-semibold">{labelOf(IMAGE_CRITIC_MODE_LABEL, m, t)}</span>
                <span className="mx-2 text-gray-400 dark:text-[#64748B]">{r.score.toFixed(2)}</span>
                <span>{r.feedback}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {issues.length > 0 && (
        <div>
          <div className="text-xs font-semibold text-gray-500 dark:text-[#94A3B8] uppercase tracking-wider mb-1">{t("node.issues")}</div>
          <ul className="space-y-1">
            {issues.map((i, idx) => (
              <li key={idx} className="text-xs">
                <span className={
                  i.severity === "blocking" ? "text-red-500 dark:text-red-400" :
                  i.severity === "warning" ? "text-orange-500 dark:text-orange-400" :
                  "text-gray-500 dark:text-[#94A3B8]"
                }>[{i.severity}]</span>
                <span className="ms-1 font-mono text-gray-700 dark:text-[#E2E8F0]">{i.category}:</span>
                <span className="ms-1 text-gray-700 dark:text-[#E2E8F0]">{i.description}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function isAudioUrl(url: string): boolean {
  const lower = url.toLowerCase()
  return lower.includes(".mp3") || lower.includes(".wav") || lower.includes(".ogg") || lower.includes(".aac") || lower.includes(".m4a") || lower.includes("audio")
}

function formatDuration(startedAt: string | undefined, completedAt: string | undefined): string {
  if (!startedAt || !completedAt) return "-"
  const start = new Date(startedAt).getTime()
  const end = new Date(completedAt).getTime()
  const seconds = (end - start) / 1000
  if (seconds < 1) return `${(seconds * 1000).toFixed(0)}ms`
  return `${seconds.toFixed(1)}s`
}

function formatRelativeTime(dateString: string): string {
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffSecs = Math.floor(diffMs / 1000)
  const diffMins = Math.floor(diffSecs / 60)
  const diffHours = Math.floor(diffMins / 60)
  const diffDays = Math.floor(diffHours / 24)

  if (diffSecs < 60) return tx("time.justNow")
  if (diffMins < 60) return diffMins === 1 ? tx("exec.minuteAgo") : tx("exec.minutesAgo", { n: diffMins })
  if (diffHours < 24) return diffHours === 1 ? tx("exec.hourAgo") : tx("exec.hoursAgo", { n: diffHours })
  if (diffDays < 7) return diffDays === 1 ? tx("exec.dayAgo") : tx("exec.daysAgo", { n: diffDays })
  return formatDate(date)
}

function getValueType(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  return typeof value
}

function isUrlArray(value: unknown): boolean {
  if (!Array.isArray(value)) return false
  return value.every(item => typeof item === "string" && (item.startsWith("http://") || item.startsWith("https://")))
}

function extractJobType(inputData: Job["input_data"], job?: Job): string {
  if (inputData.type) return inputData.type
  if (job?.provider === "component") return inputData.componentName as string || "Component"
  if (inputData.imageUrl && inputData.prompt) return "image-to-video"
  if (inputData.videoUrl) return "video-to-video"
  if (inputData.prompt) return "generate-image"
  if (inputData.text) return "text-to-speech"
  return "unknown"
}

function extractProvider(inputData: Job["input_data"], job: Job): string | null {
  // Backend strips provider field for non-admin users, so check for its existence
  if (!job.provider) {
    return null
  }
  // Admin users: show provider from job record or input data
  return job.provider || inputData.provider || "replicate"
}

interface InputFieldProps {
  readonly name: string
  readonly value: unknown
}

function InputField({ name, value }: InputFieldProps) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const [expanded, setExpanded] = useState(false)
  const valueType = getValueType(value)
  const isUrl = typeof value === "string" && (value.startsWith("http://") || value.startsWith("https://"))
  const isUrlList = isUrlArray(value)
  const isImage = isUrl && isImageUrl(value)
  const isImageList = isUrlList && (value as string[]).some(url => isImageUrl(url))

  return (
    <div className="border-b border-gray-200 dark:border-[#2D2D2D] last:border-b-0 py-3">
      <div className="flex items-start gap-3">
        <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{name}</span>
        <div className="flex-1 min-w-0">
          {/* Image thumbnails for URL arrays */}
          {isImageList && (
            <div className="flex flex-wrap gap-2 mb-2">
              {(value as string[]).map((url, idx) => (
                <a key={idx} href={url} target="_blank" rel="noopener noreferrer">
                  <CachedImage
                    src={url}
                    alt={t("exec.inputAlt", { n: idx + 1 })}
                    className="w-10 h-10 rounded object-cover border border-gray-200 dark:border-[#2D2D2D] hover:border-[#ff0073] transition-colors"
                    thumbnail
                    thumbnailWidth={80}
                  />
                </a>
              ))}
            </div>
          )}

          {/* Single image thumbnail */}
          {isImage && (
            <a href={value as string} target="_blank" rel="noopener noreferrer" className="inline-block mb-2">
              <CachedImage
                src={value as string}
                alt={t("exec.input")}
                className="w-10 h-10 rounded object-cover border border-gray-200 dark:border-[#2D2D2D] hover:border-[#ff0073] transition-colors"
                thumbnail
                thumbnailWidth={80}
              />
            </a>
          )}

          {/* Value display */}
          <div className="text-sm text-gray-500 dark:text-[#94A3B8] font-mono break-all">
            {typeof value === "string" ? (
              value.length > 150 ? (
                <>
                  {expanded ? value : `${value.slice(0, 150)}...`}
                  <button
                    type="button"
                    onClick={() => setExpanded(!expanded)}
                    className="ms-2 text-primary-ink hover:underline"
                  >
                    {expanded ? t("templates.readLess") : t("exec.showMore")}
                  </button>
                </>
              ) : (
                value
              )
            ) : Array.isArray(value) ? (
              <div className="space-y-1">
                {(value as unknown[]).map((item, idx) => (
                  <div key={idx} className="truncate">
                    {typeof item === "string" && item.length > 80 ? `${item.slice(0, 80)}...` : JSON.stringify(item)}
                  </div>
                ))}
              </div>
            ) : (
              JSON.stringify(value)
            )}
          </div>

          {/* More details */}
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1 mt-2 text-xs text-gray-400 dark:text-[#64748B] hover:text-gray-600 dark:hover:text-[#94A3B8] transition-colors"
          >
            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className={cn("w-3 h-3", isRtl && "rotate-180")} />}
            {t("exec.moreDetails")}
          </button>

          {expanded && (
            <div className="mt-2 p-2 rounded bg-gray-100 dark:bg-[#0D0D0D] text-xs text-gray-500 dark:text-[#64748B] font-mono">
              <div>{t("exec.valueType", { type: valueType })}</div>
              {Array.isArray(value) && <div>{t("exec.valueLength", { n: value.length })}</div>}
              {isUrlList && <div>{t("exec.valueTypeFile")}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function ExecutionDetailModal({ job, open, onClose, onDeleted, showDollars = !isCloud(), nodeInfo }: ExecutionDetailModalProps) {
  // Same single rule as the Cost tab (A3, D4): a dollar figure is shown
  // to an admin who asked for it, and to nobody else. `showDollars` stays the
  // caller's REQUEST (a self-hoster's own provider cost is the right figure for
  // the operator, so off-cloud it defaults on); `isAdmin` decides whether the
  // request is honoured — a non-admin on a shared instance never sees USD.
  const { isAdmin } = useAuth()
  const t = useT()
  // A deployment that hides its provider details shows nobody, its admins included,
  // which provider ran a job, what it cost the platform, or the provider's own words.
  const providerDetailsHidden = useProviderDetailsHiddenFromCache()
  const dollars = showDollars && isAdmin && !providerDetailsHidden
  const [inputTab, setInputTab] = useState<InputTabType>("form")
  const [outputTab, setOutputTab] = useState<OutputTabType>("preview")
  const [copiedId, setCopiedId] = useState(false)
  const [copiedJson, setCopiedJson] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)

  const handleCopyJson = (json: string) => {
    navigator.clipboard.writeText(json)
    setCopiedJson(true)
    setTimeout(() => setCopiedJson(false), 2000)
  }

  if (!open) return null

  // Node-only view (no job record yet — pending, cancelled, or failed without job)
  // Uses same full two-column layout as the job modal
  if (!job && nodeInfo) {
    const { nodeId, state } = nodeInfo
    const nodeLabel = state.nodeType ? formatNodeType(state.nodeType) : nodeId.slice(0, 12)

    // Extract output media URL from state.output (if available)
    const stateOutputUrl = (() => {
      const out = state.output
      if (!out) return null
      if (typeof out.videoUrl === "string" && out.videoUrl) return out.videoUrl
      if (typeof out.imageUrl === "string" && out.imageUrl) return out.imageUrl
      if (typeof out.audioUrl === "string" && out.audioUrl) return out.audioUrl
      return null
    })()
    const stateOutputText = typeof state.output?.text === "string" ? state.output.text : null
    // A render's output says it is a Preview (a private 720p cut).
    const stateIsPreview = isPreviewOutput(state.nodeType, state.output)

    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
        <div aria-hidden="true" className="absolute inset-0 bg-black/50 dark:bg-black/80 backdrop-blur-sm" onClick={onClose} />
        <div role="dialog" aria-modal="true" className="relative w-full max-w-6xl max-h-[90vh] bg-white dark:bg-[#121212] rounded-xl border border-gray-200 dark:border-[#2D2D2D] shadow-2xl overflow-hidden flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-[#2D2D2D] bg-gray-50 dark:bg-[#1E1E1E]">
            <div className="flex items-center gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{nodeLabel}</h2>
                  <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${STATUS_COLORS[state.status] || "bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-400"}`}>
                    {state.status}
                  </span>
                </div>
                <div className="text-sm text-gray-500 dark:text-[#94A3B8] font-mono">{nodeId}</div>
              </div>
            </div>
            <div className="flex items-center gap-6">
              {state.nodeType && (
                <span className="text-sm text-primary-ink font-mono">{state.nodeType}</span>
              )}
              {state.startedAt && state.completedAt && (
                <div className="flex items-center gap-1.5 text-sm text-gray-500 dark:text-[#94A3B8]">
                  <Zap className="w-4 h-4" />
                  {formatDuration(state.startedAt, state.completedAt)}
                </div>
              )}
              {state.creditsUsed != null && state.creditsUsed > 0 && (
                <div className="flex items-center gap-1.5 text-sm text-primary-ink font-mono">
                  <Coins className="w-4 h-4" />
                  {formatCreditUnits(state.creditsUsed)}
                </div>
              )}
              <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")} className="text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]">
                <X className="w-5 h-5" />
              </Button>
            </div>
          </div>

          {/* Content - Two Columns */}
          <div className="flex-1 overflow-auto bg-gray-50 dark:bg-[#121212]">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 p-6">
              {/* Left Column - Details + Input */}
              <div className="space-y-6">
                <div className="bg-white dark:bg-[#1E1E1E] rounded-xl border border-gray-200 dark:border-[#2D2D2D] overflow-hidden">
                  <div className="px-4 py-3 border-b border-gray-200 dark:border-[#2D2D2D]">
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t("common.details")}</h3>
                  </div>
                  <div className="p-4">
                    {state.nodeType && (
                      <div className="border-b border-gray-200 dark:border-[#2D2D2D] py-3">
                        <div className="flex items-start gap-3">
                          <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{t("cost.col.type")}</span>
                          <span className="text-sm text-gray-500 dark:text-[#94A3B8] font-mono">{state.nodeType}</span>
                        </div>
                      </div>
                    )}
                    <div className="border-b border-gray-200 dark:border-[#2D2D2D] py-3">
                      <div className="flex items-start gap-3">
                        <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{t("exec.colStatus")}</span>
                        <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${STATUS_COLORS[state.status] || "bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-400"}`}>
                          {state.status}
                        </span>
                      </div>
                    </div>
                    {state.startedAt && (
                      <div className="border-b border-gray-200 dark:border-[#2D2D2D] py-3">
                        <div className="flex items-start gap-3">
                          <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{t("exec.started")}</span>
                          <span className="text-sm text-gray-500 dark:text-[#94A3B8] font-mono">{formatRelativeTime(state.startedAt)}</span>
                        </div>
                      </div>
                    )}
                    {state.completedAt && (
                      <div className="border-b border-gray-200 dark:border-[#2D2D2D] py-3">
                        <div className="flex items-start gap-3">
                          <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{t("exec.statusCompleted")}</span>
                          <span className="text-sm text-gray-500 dark:text-[#94A3B8] font-mono">{formatRelativeTime(state.completedAt)}</span>
                        </div>
                      </div>
                    )}
                    {state.startedAt && state.completedAt && (
                      <div className="border-b border-gray-200 dark:border-[#2D2D2D] py-3">
                        <div className="flex items-start gap-3">
                          <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{t("exec.colDuration")}</span>
                          <span className="text-sm text-gray-500 dark:text-[#94A3B8] font-mono">{formatDuration(state.startedAt, state.completedAt)}</span>
                        </div>
                      </div>
                    )}
                    {state.creditsUsed != null && state.creditsUsed > 0 && (
                      <div className="py-3">
                        <div className="flex items-start gap-3">
                          <span className="text-sm font-medium text-gray-700 dark:text-[#E2E8F0] shrink-0 w-32">{t("exec.colCredits")}</span>
                          <span className="text-sm text-primary-ink font-mono">{formatCreditUnits(state.creditsUsed)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                {/* Input JSON (resolved inputs fed to the node) */}
                {state.inputs && Object.keys(state.inputs).length > 0 && (
                  <div className="bg-white dark:bg-[#1E1E1E] rounded-xl border border-gray-200 dark:border-[#2D2D2D] overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-[#2D2D2D]">
                      <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t("exec.input")}</h3>
                      <button aria-label={t("common.copy")}
                        type="button"
                        onClick={() => handleCopyJson(JSON.stringify(state.inputs, null, 2))}
                        className="p-1.5 rounded bg-gray-100 dark:bg-[#2D2D2D] hover:bg-gray-200 dark:hover:bg-[#3D3D3D] transition-colors"
                      >
                        {copiedJson ? (
                          <Check className="w-4 h-4 text-green-500 dark:text-green-400" />
                        ) : (
                          <Copy className="w-4 h-4 text-gray-500 dark:text-[#94A3B8]" />
                        )}
                      </button>
                    </div>
                    <div className="p-4 max-h-[300px] overflow-auto">
                      <pre className="p-4 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] text-gray-700 dark:text-[#E2E8F0] font-mono text-sm overflow-auto">
                        {JSON.stringify(state.inputs, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column - Output */}
              <div className="bg-white dark:bg-[#1E1E1E] rounded-xl border border-gray-200 dark:border-[#2D2D2D] overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-[#2D2D2D]">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                    {t("node.output")}
                    {stateIsPreview && <PreviewBadge />}
                  </h3>
                  <div role="tablist" className="flex items-center gap-1">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={outputTab === "preview"}
                      onClick={() => setOutputTab("preview")}
                      className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                        outputTab === "preview"
                          ? "text-gray-900 dark:text-white border-b-2 border-[#ff0073]"
                          : "text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white"
                      }`}
                    >
                      {t("common.preview")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={outputTab === "json"}
                      onClick={() => setOutputTab("json")}
                      className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                        outputTab === "json"
                          ? "text-gray-900 dark:text-white border-b-2 border-[#ff0073]"
                          : "text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white"
                      }`}
                    >
                      JSON
                    </button>
                  </div>
                </div>
                <div className="p-4 max-h-[500px] overflow-auto">
                  {outputTab === "preview" ? (
                    <div>
                      {state.error ? (
                        <div className="rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 p-4">
                          <p className="text-sm font-medium text-red-600 dark:text-red-400 mb-1">{t("common.error")}</p>
                          {/* A node a deployment's wallet declined giving a reason says the reason, and offers its step. */}
                          <p className="text-sm text-red-500 dark:text-red-300/70">{walletReasonText(walletRefusalOf(state)) ?? state.error}</p>
                          <WalletOfferLink refusal={walletRefusalOf(state)} className="mt-2" />
                          {/* The provider's own words about the failure, under the sentence. */}
                          {!providerDetailsHidden && typeof state.errorDetail === "string" && state.errorDetail !== "" && (
                            <p data-testid="node-state-provider-words" className="mt-2 text-[11px] leading-snug text-red-700 dark:text-red-200 break-words">
                              {state.errorDetail}
                            </p>
                          )}
                        </div>
                      ) : state.status === "running" ? (
                        <div className="flex flex-col items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          <Loader2 className="w-8 h-8 animate-spin text-primary-ink mb-3" />
                          <p className="text-sm text-gray-500 dark:text-[#94A3B8]">{t("credits.processing")}</p>
                        </div>
                      ) : state.status === "pending" ? (
                        <div className="flex flex-col items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          <Clock className="w-8 h-8 text-blue-400 mb-3" />
                          <p className="text-sm text-gray-500 dark:text-[#94A3B8]">{t("exec.waitingToStart")}</p>
                        </div>
                      ) : state.status === "skipped" ? (
                        <div className="flex flex-col items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          <p className="text-sm text-gray-400 dark:text-[#64748B]">
                            {t(state.skipReason === "empty_input" ? "exec.nodeSkippedEmptyInput" : "exec.statusSkipped")}
                          </p>
                        </div>
                      ) : state.status === "cancelled" ? (
                        <div className="flex flex-col items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          <p className="text-sm text-gray-400 dark:text-[#64748B]">{t("exec.nodeCancelled")}</p>
                        </div>
                      ) : stateOutputUrl && isVideoUrl(stateOutputUrl) ? (
                        <div className="rounded-lg overflow-hidden bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          {/* eslint-disable-next-line jsx-a11y/media-has-caption -- the video a node generated; no captions exist for it */}
                          <video src={stateOutputUrl} controls className="w-full max-h-[400px]" />
                        </div>
                      ) : stateOutputUrl && isImageUrl(stateOutputUrl) ? (
                        <div className="rounded-lg overflow-hidden bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          <CachedImage src={stateOutputUrl} alt={t("node.output")} className="w-full max-h-[400px] object-contain" />
                        </div>
                      ) : stateOutputUrl && isAudioUrl(stateOutputUrl) ? (
                        <div className="rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D] p-6">
                          <WaveformAudioPlayer url={stateOutputUrl} variant="compact" className="w-full" />
                        </div>
                      ) : stateOutputText ? (
                        <div className="rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D] p-4">
                          <pre dir="auto" className="text-sm text-gray-700 dark:text-[#E2E8F0] whitespace-pre-wrap break-words">{stateOutputText}</pre>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                          <p className="text-sm text-gray-400 dark:text-[#64748B]">{t("exec.noOutput")}</p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="relative">
                      <button aria-label={t("common.copy")}
                        type="button"
                        onClick={() => handleCopyJson(JSON.stringify(shownNodeState(state, providerDetailsHidden), null, 2))}
                        className="absolute top-2 end-2 p-1.5 rounded bg-gray-100 dark:bg-[#2D2D2D] hover:bg-gray-200 dark:hover:bg-[#3D3D3D] transition-colors"
                      >
                        {copiedJson ? (
                          <Check className="w-4 h-4 text-green-500 dark:text-green-400" />
                        ) : (
                          <Copy className="w-4 h-4 text-gray-500 dark:text-[#94A3B8]" />
                        )}
                      </button>
                      <pre className="p-4 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] text-gray-700 dark:text-[#E2E8F0] font-mono text-sm overflow-auto max-h-[450px]">
                        {JSON.stringify(shownNodeState(state, providerDetailsHidden), null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (!job) return null

  const outputUrl = getOutputUrl(job.output_data)
  const isVideo = outputUrl ? isVideoUrl(outputUrl) : false
  const isAudio = outputUrl ? isAudioUrl(outputUrl) : false
  // How a run that had already stopped responding ended when it was cancelled, and what became of its credits.
  // provider-words-ok: only ever one of our own two sentences; any other cancelled job shows none of its text
  const deadRunText = job.status === "cancelled" ? cancelledRunText(job.error_message) : null
  // A render's output says it is a Preview (a private 720p cut). The job read
  // fills the stamp from the order for a render recorded before it was stored.
  const jobIsPreview = isPreviewOutput(job.job_type, job.output_data)
  const jobType = extractJobType(job.input_data, job)
  const provider = providerDetailsHidden ? null : extractProvider(job.input_data, job)

  const handleCopyId = () => {
    navigator.clipboard.writeText(job.id)
    setCopiedId(true)
    setTimeout(() => setCopiedId(false), 2000)
  }

  const handleDownload = () => {
    if (!outputUrl) return
    // A video: its kept original when it has one (lib/video-result-download.ts).
    if (isVideo) openVideoDownload(outputUrl, () => downloadOutputAsBefore(outputUrl))
    else downloadOutputAsBefore(outputUrl)
  }

  const downloadOutputAsBefore = (url: string) => {
    const a = document.createElement("a")
    a.href = url
    const ext = isVideo ? ".mp4" : isAudio ? ".mp3" : ".png"
    a.download = `job-${job.id}${ext}`
    a.target = "_blank"
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const handleDelete = async () => {
    if (isDeleting) return
    setIsDeleting(true)
    try {
      await deleteJob(job.id)
      onDeleted?.(job.id)
      onClose()
    } catch {
      toast.error(tx("exec.deleteJobFailed"))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div aria-hidden="true"
        className="absolute inset-0 bg-black/50 dark:bg-black/80 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div role="dialog" aria-modal="true" className="relative w-full max-w-6xl max-h-[90vh] bg-white dark:bg-[#121212] rounded-xl border border-gray-200 dark:border-[#2D2D2D] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-[#2D2D2D] bg-gray-50 dark:bg-[#1E1E1E]">
          <div className="flex items-center gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t("exec.job")}</h2>
                <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${STATUS_COLORS[job.status] || "bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-400"}`}>
                  {job.status}
                </span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="flex items-center gap-1.5 text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white transition-colors font-mono"
                >
                  {job.id.slice(0, 8)}...
                  {copiedId ? (
                    <Check className="w-3.5 h-3.5 text-green-500 dark:text-green-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-6">
            {/* Type & Provider (provider hidden in cloud edition for regular users) */}
            <span className="text-sm text-primary-ink font-mono">
              {provider ? `${jobType} (${provider})` : jobType}
            </span>

            {/* Cost */}
            <div className="flex items-center gap-1.5 text-sm text-primary-ink font-mono">
              {dollars ? <DollarSign className="w-4 h-4" /> : <Coins className="w-4 h-4" />}
              {getCostDisplayForModal(job, dollars)}
            </div>

            {/* Duration */}
            <div className="flex items-center gap-1.5 text-sm text-gray-500 dark:text-[#94A3B8]">
              <Zap className="w-4 h-4" />
              {formatDuration(job.started_at, job.completed_at)}
            </div>

            {/* Created */}
            <div className="flex items-center gap-1.5 text-sm text-gray-500 dark:text-[#94A3B8]">
              <Clock className="w-4 h-4" />
              {formatRelativeTime(job.created_at)}
            </div>

            {/* Close button */}
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label={t("common.close")}
              className="text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]"
            >
              <X className="w-5 h-5" />
            </Button>
          </div>
        </div>

        {/* Content - Two Columns */}
        <div className="flex-1 overflow-auto bg-gray-50 dark:bg-[#121212]">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 p-6">
            {/* Left Column - Input */}
            <div className="bg-white dark:bg-[#1E1E1E] rounded-xl border border-gray-200 dark:border-[#2D2D2D] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-[#2D2D2D]">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t("exec.input")}</h3>
                <div role="tablist" className="flex items-center gap-1">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputTab === "form"}
                    onClick={() => setInputTab("form")}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                      inputTab === "form"
                        ? "text-gray-900 dark:text-white border-b-2 border-[#ff0073]"
                        : "text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white"
                    }`}
                  >
                    {t("exec.tabForm")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputTab === "json"}
                    onClick={() => setInputTab("json")}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                      inputTab === "json"
                        ? "text-gray-900 dark:text-white border-b-2 border-[#ff0073]"
                        : "text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white"
                    }`}
                  >
                    JSON
                  </button>
                </div>
              </div>

              <div className="p-4 max-h-[500px] overflow-auto">
                {inputTab === "form" ? (
                  <div>
                    {job.input_data && Object.keys(job.input_data).length > 0 ? (
                      Object.entries(job.input_data).map(([key, value]) => (
                        <InputField key={key} name={key} value={value} />
                      ))
                    ) : (
                      <p className="text-sm text-gray-400 dark:text-[#64748B]">{t("exec.noInputParams")}</p>
                    )}
                  </div>
                ) : (
                  <div className="relative">
                    <button aria-label={t("common.copy")}
                      type="button"
                      onClick={() => handleCopyJson(JSON.stringify(job.input_data, null, 2))}
                      className="absolute top-2 end-2 p-1.5 rounded bg-gray-100 dark:bg-[#2D2D2D] hover:bg-gray-200 dark:hover:bg-[#3D3D3D] transition-colors"
                    >
                      {copiedJson ? (
                        <Check className="w-4 h-4 text-green-500 dark:text-green-400" />
                      ) : (
                        <Copy className="w-4 h-4 text-gray-500 dark:text-[#94A3B8]" />
                      )}
                    </button>
                    <pre className="p-4 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] text-gray-700 dark:text-[#E2E8F0] font-mono text-sm overflow-auto">
                      {JSON.stringify(job.input_data, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column - Output */}
            <div className="bg-white dark:bg-[#1E1E1E] rounded-xl border border-gray-200 dark:border-[#2D2D2D] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-[#2D2D2D]">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                  {t("node.output")}
                  {jobIsPreview && <PreviewBadge />}
                </h3>
                <div role="tablist" className="flex items-center gap-1">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={outputTab === "preview"}
                    onClick={() => setOutputTab("preview")}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                      outputTab === "preview"
                        ? "text-gray-900 dark:text-white border-b-2 border-[#ff0073]"
                        : "text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white"
                    }`}
                  >
                    {t("common.preview")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={outputTab === "json"}
                    onClick={() => setOutputTab("json")}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                      outputTab === "json"
                        ? "text-gray-900 dark:text-white border-b-2 border-[#ff0073]"
                        : "text-gray-500 dark:text-[#94A3B8] hover:text-gray-700 dark:hover:text-white"
                    }`}
                  >
                    JSON
                  </button>
                </div>
              </div>

              <div className="p-4 max-h-[500px] overflow-auto">
                {outputTab === "preview" ? (
                  <div>
                    {outputUrl ? (
                      <div className="rounded-lg overflow-hidden bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                        {isVideo ? (
                          // eslint-disable-next-line jsx-a11y/media-has-caption -- the video the run generated; no captions exist for it
                          <video
                            src={outputUrl}
                            controls
                            className="w-full max-h-[400px] object-contain cursor-pointer"
                            onClick={() => setLightboxOpen(true)}
                          />
                        ) : isAudio ? (
                          <div className="p-4 flex items-center justify-center">
                            <WaveformAudioPlayer url={outputUrl} variant="compact" className="w-full" />
                          </div>
                        ) : (
                          <button type="button" onClick={() => setLightboxOpen(true)} aria-label={t("common.preview")} className="block w-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff0073]"><CachedImage
                            src={outputUrl}
                            alt={t("node.output")}
                            className="w-full max-h-[400px] object-contain cursor-pointer"
                          /></button>
                        )}
                      </div>
                    ) : job.status === "processing" || job.status === "pending" || job.status === "queued" ? (
                      <div className="flex flex-col items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                        <Loader2 className="w-8 h-8 animate-spin text-primary-ink mb-3" />
                        <p className="text-sm text-gray-500 dark:text-[#94A3B8]">{t("credits.processing")}</p>
                        {job.progress > 0 && (
                          <p className="text-xs text-gray-400 dark:text-[#64748B] mt-1">{t("exec.percentComplete", { n: job.progress })}</p>
                        )}
                      </div>
                    ) : job.status === "failed" ? (
                      <div className="flex flex-col items-center justify-center h-64 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 p-4">
                        <p className="text-sm text-red-600 dark:text-red-400 mb-2 font-medium">{t("run.jobFailed")}</p>
                        {job.error_message && (
                          // A step a deployment's wallet declined with a reason says it (the job's credits hint).
                          <p className="text-xs text-red-500 dark:text-red-300/70 text-center">{walletReasonOfJob(job) ?? job.error_message}</p>
                        )}
                        <WalletOfferLink refusal={walletRefusalOfJobHint(job.error_hint)} className="mt-2" />
                        {/* The provider's own words about the failure, under the sentence: the owner's own job. */}
                        {job.error_detail && !providerDetailsHidden && (
                          <p data-testid="job-provider-words" className="mt-2 max-w-full text-[11px] leading-snug text-red-700 dark:text-red-200 text-center break-words">
                            {job.error_detail}
                          </p>
                        )}
                      </div>
                    ) : hasCriticOutput(job.output_data) ? (
                      <CriticOutputPreview outputData={job.output_data!} />
                    ) : deadRunText ? (
                      <div className="flex items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D] p-4">
                        <p className="text-sm text-gray-600 dark:text-[#94A3B8] text-center">{deadRunText}</p>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center h-64 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] border border-gray-200 dark:border-[#2D2D2D]">
                        <p className="text-sm text-gray-400 dark:text-[#64748B]">{t("exec.noOutput")}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="relative">
                    <button aria-label={t("common.copy")}
                      type="button"
                      onClick={() => handleCopyJson(JSON.stringify(shownJobRecord(job, providerDetailsHidden), null, 2))}
                      className="absolute top-2 end-2 p-1.5 rounded bg-gray-100 dark:bg-[#2D2D2D] hover:bg-gray-200 dark:hover:bg-[#3D3D3D] transition-colors"
                    >
                      {copiedJson ? (
                        <Check className="w-4 h-4 text-green-500 dark:text-green-400" />
                      ) : (
                        <Copy className="w-4 h-4 text-gray-500 dark:text-[#94A3B8]" />
                      )}
                    </button>
                    <pre className="p-4 rounded-lg bg-gray-100 dark:bg-[#0D0D0D] text-gray-700 dark:text-[#E2E8F0] font-mono text-sm overflow-auto max-h-[450px]">
                      {JSON.stringify(shownJobRecord(job, providerDetailsHidden), null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-gray-200 dark:border-[#2D2D2D] bg-gray-50 dark:bg-[#1E1E1E]">
          <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-[#64748B]">
            {job.status === "completed" && job.started_at && job.completed_at && (
              <span>{t("exec.generatedIn", { duration: formatDuration(job.started_at, job.completed_at) })}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleDelete}
              disabled={isDeleting}
              className="border-gray-200 dark:border-[#2D2D2D] text-gray-600 dark:text-[#94A3B8] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 hover:border-red-200 dark:hover:border-red-500/30"
            >
              {isDeleting ? (
                <Loader2 className="w-4 h-4 me-1.5 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4 me-1.5" />
              )}
              {t("common.delete")}
            </Button>

            {outputUrl && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownload}
                className="border-gray-200 dark:border-[#2D2D2D] text-gray-600 dark:text-[#94A3B8] hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]"
              >
                <Download className="w-4 h-4 me-1.5" />
                {t("common.download")}
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              className="border-gray-200 dark:border-[#2D2D2D] text-gray-600 dark:text-[#94A3B8] hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]"
            >
              <Share2 className="w-4 h-4 me-1.5" />
              {t("common.share")}
            </Button>

            <Button
              variant="outline"
              size="sm"
              className="border-gray-200 dark:border-[#2D2D2D] text-gray-600 dark:text-[#94A3B8] hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-[#2D2D2D]"
            >
              <Sliders className="w-4 h-4 me-1.5" />
              {t("exec.tweakIt")}
            </Button>
          </div>
        </div>
      </div>

      {/* Fullscreen lightbox */}
      {lightboxOpen && outputUrl && (
        <div role="presentation"
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/90 backdrop-blur-sm cursor-pointer"
          onClick={() => setLightboxOpen(false)}
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setLightboxOpen(false)}
            aria-label={t("exec.closeFullscreen")}
            className="absolute top-4 end-4 text-white/70 hover:text-white hover:bg-white/10 z-10"
          >
            <X className="w-6 h-6" />
          </Button>
          {jobIsPreview && <PreviewBadge className="absolute top-5 start-4 z-10 px-2 py-1 text-[11px]" />}
          {isVideo ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption -- the video the run generated; no captions exist for it
            <video
              src={outputUrl}
              controls
              autoPlay
              className="max-w-[95vw] max-h-[95vh] object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- only stops a click on the picture from closing the lightbox; not a control
            <img
              src={outputUrl}
              alt={t("exec.outputFullscreenAlt")}
              className="max-w-[95vw] max-h-[95vh] object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          )}
        </div>
      )}
    </div>
  )
}
