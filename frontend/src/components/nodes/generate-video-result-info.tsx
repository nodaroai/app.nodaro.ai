"use client"

import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import { KLING_3_PROVIDER, kling3SettingsAsRun } from "@nodaro/shared/models"
import { useT } from "@/lib/i18n"
import { Volume2, VolumeX } from "lucide-react"
import { toast } from "sonner"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import {
  useResultGenerationSettings,
  buildAppliedConfigPatch,
} from "@/hooks/use-result-generation-settings"
import {
  VIDEO_I2V_MODELS,
  VIDEO_T2V_MODELS,
} from "@/components/editor/config-panels/model-options"
import { KLING_3_SIZE_LABEL, kling3NodeRun } from "@/components/editor/config-panels/kling-settings"
import { ResultSettingsInfo, type ResultSummaryRow } from "./result-settings-info"
import { nonEmptyString } from "@/lib/utils"
import type { GeneratedResult, GenerateVideoNodeData } from "@/types/nodes"

interface GenerateVideoResultInfoProps {
  readonly nodeId: string
  /** The active result whose generation settings to surface. */
  readonly result: GeneratedResult | undefined
  /** Current node data — fallback for display when the job is unavailable. */
  readonly data: GenerateVideoNodeData
}

// value → label across the FULL i2v ∪ t2v union, built once at module load.
// I2V is inserted first and wins on id collisions (mirrors VIDEO_GEN_MODELS'
// "I2V entries win" rule), so a provider present in both lists keeps its i2v
// label. `VIDEO_GEN_MODELS` (the picker list) collapses split-id t2v twins
// (grok, wan, wan-2.7-t2v), so a job that recorded a collapsed id would miss
// there — this union always resolves.
const VIDEO_MODEL_LABELS: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>()
  for (const m of [...VIDEO_I2V_MODELS, ...VIDEO_T2V_MODELS]) {
    if (!map.has(m.value)) map.set(m.value, m.label)
  }
  return map
})()

/** Resolve a video provider id to its display label; falls back to the raw id. */
export function videoModelLabelFor(provider: string | undefined): string {
  if (!provider) return "—"
  return VIDEO_MODEL_LABELS.get(provider) ?? provider
}

/**
 * Hover-revealed pill at the bottom-right of a Generate Video result — the
 * video sibling of `GenerateImageResultInfo`. Shows the model / aspect /
 * resolution / duration (+ an audio indicator) that produced THIS output and
 * offers to re-apply those settings to the node. Thin wrapper over the shared
 * `ResultSettingsInfo`.
 */
export function GenerateVideoResultInfo({
  nodeId,
  result,
  data,
}: GenerateVideoResultInfoProps) {
  const t = useT()
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)
  const jobId = result?.jobId && result.jobId.length > 0 ? result.jobId : undefined
  const { data: settings, isLoading } = useResultGenerationSettings(jobId)

  // Prefer the job's actual settings (drift-proof, per-result); fall back to
  // the node's current config for legacy/purged jobs. `aspectRatio`/`resolution`
  // are coerced via `nonEmptyString` because `GenerateVideoNodeData`'s string-
  // index signature widens them to `unknown` (a truthy `unknown` narrows to
  // `{}`, which isn't assignable to `string`) — unlike GenerateImageData, where
  // they're concretely typed.
  const provider = settings?.provider ?? data.provider
  const aspect = settings?.aspectRatio ?? nonEmptyString(data.aspectRatio)
  // A Kling 3.0 clip is shown at the size it rendered: its run reads the mode
  // before the resolution.
  const ranSize = settings?.kling3Size ? KLING_3_SIZE_LABEL[settings.kling3Size] : settings?.resolution
  // The node's own size is its next run's: it may have been picked since, for
  // another model. It stands in only while no job says which model ran.
  const nodeSize = data.provider === KLING_3_PROVIDER ? KLING_3_SIZE_LABEL[kling3NodeRun(data).mode] : nonEmptyString(data.resolution)
  const resolution = ranSize ?? (settings?.provider ? undefined : nodeSize)
  const duration = settings?.duration ?? kling3SettingsAsRun(data.provider, data).duration
  // Audio is special: its ABSENCE is meaningful (many providers have no audio
  // lever at all). Show it only when THIS job recorded it — never fall back to
  // the node's current config, which would paint a misleading on/off for a
  // result whose provider never produced audio. A Kling run has a sound setting
  // of its own and never reads `generateAudio`, which its job can still carry
  // from the model the node ran before.
  const recordedAudio = settings?.klingSound ?? settings?.generateAudio
  const model = videoModelLabelFor(provider)
  const durationLabel = typeof duration === "number" ? (duration === VIDEO_DURATION_AUTO ? t("common.auto") : `${duration}s`) : undefined
  const summary = [model, aspect, resolution, durationLabel].filter(Boolean).join(" · ")

  const rows: ResultSummaryRow[] = [{ label: t("field.model"), value: model }]
  if (aspect) rows.push({ label: t("node.aspect"), value: aspect })
  if (resolution) rows.push({ label: t("field.resolution"), value: resolution })
  if (durationLabel) rows.push({ label: t("field.duration"), value: durationLabel })
  if (typeof recordedAudio === "boolean")
    rows.push({ label: t("field.audio"), value: recordedAudio ? t("common.stateOn") : t("common.stateOff") })

  const audioIcon =
    typeof recordedAudio === "boolean" ? (
      recordedAudio ? (
        <Volume2 className="w-3 h-3 shrink-0 opacity-80" aria-label={t("node.audioOn")} />
      ) : (
        <VolumeX className="w-3 h-3 shrink-0 opacity-60" aria-label={t("node.audioOff")} />
      )
    ) : undefined

  return (
    <ResultSettingsInfo
      summary={summary}
      summaryTrailing={audioIcon}
      rows={rows}
      settings={settings}
      isLoading={isLoading}
      mediaNoun="video"
      onApply={(includePrompt) => {
        if (!settings) return
        updateNodeData(nodeId, buildAppliedConfigPatch(settings, { includePrompt }))
        toast.success(includePrompt ? t("node.appliedSettingsAndPrompt") : t("node.appliedSettings"))
      }}
    />
  )
}
