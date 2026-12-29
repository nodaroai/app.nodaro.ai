import type { WorkflowNode } from "@/types/nodes"
import { getNodeResult, getOutputType } from "@/lib/presentation-utils"
import { isMultiColumnList } from "@/lib/list-loop-migration"
import type { MessageKey } from "@/lib/i18n"
import type { AppRunFinalExecution } from "@/lib/api"

export const ORIGINAL_SLOT_ID = "original"

/**
 * What the header's secondary run button does for the active slot. A mode, not
 * a label: the button's look keys off it, so it must not depend on the
 * language the label is shown in.
 */
export type NewRunAction = "new" | "clear" | "retry"

const NEW_RUN_ACTION_LABEL: Record<NewRunAction, MessageKey> = {
  new: "runner.newRun",
  clear: "common.clear",
  retry: "common.retry",
}

/** The dictionary key naming a new-run action; no action reads as "new". */
export function newRunActionLabel(action: NewRunAction | undefined): MessageKey {
  return NEW_RUN_ACTION_LABEL[action ?? "new"]
}

/** Clear and Retry reset the current slot rather than opening a new one. */
export function isResetAction(action: NewRunAction | undefined): boolean {
  return action === "clear" || action === "retry"
}

export interface RunSlotNodeState {
  status: "pending" | "running" | "completed" | "failed" | "skipped"
  output?: Record<string, unknown>
  error?: string
  /** The failure's stable code, when the server recorded one (`external_wallet_denied`, …). */
  errorCode?: string
  /** With `errorCode` `external_wallet_denied`: what a deployment's wallet said (read again by the shared rules). */
  walletRefusal?: unknown
}

export interface RunSlot {
  id: string
  name: string | null
  inputValues: Record<string, Record<string, unknown>>
  nodeStates: Record<string, RunSlotNodeState>
  executionId: string | null
  executionStatus: "idle" | "running" | "completed" | "failed"
  /** How a completed run ended ("nothing_new" when a node was skipped for want of input). */
  outcome?: "succeeded" | "nothing_new"
  completedNodes: number
  totalNodes: number
  creditsUsed: number
  createdAt: number
  version: number | null
  thumbnailUrl: string | null
  hiddenNodes?: string[]
  /** The run's Render final (a continuation outside the run), when one was asked for. */
  finalExecution?: AppRunFinalExecution | null
  /** The runner's own edits of the run's results (`app_runs.node_states`). */
  nodeStateEdits?: Record<string, unknown> | null
}

export function makeEmptyInputs(inputNodes: WorkflowNode[]): Record<string, Record<string, unknown>> {
  const empty: Record<string, Record<string, unknown>> = {}
  for (const node of inputNodes) {
    const t = node.type ?? ""
    const d = node.data as Record<string, unknown>
    if (t === "text-prompt") {
      // Preserve the original value for readonly prompts — they can't be edited
      empty[node.id] = { text: d.presentationReadOnly ? (d.text as string) ?? "" : "" }
    } else if (t === "upload-image" || t === "upload-video" || t === "upload-audio") empty[node.id] = { url: "" }
    // A Video URL input: the runner brings their own link (the creator's is only a sample).
    else if (t === "youtube-video") empty[node.id] = { youtubeUrl: "" }
    else if (t === "list") {
      // Empty shape by column count (see isMultiColumnList): multi-column → `rows`
      // grid (LoopInputCard), single-column → `items` (ListInputCard).
      if (isMultiColumnList(d)) {
        const columns = (d.columns as Array<Record<string, unknown>>) ?? []
        const minRows = (d.minRows as number) ?? 0
        const defaultRows = Math.max((d.defaultRows as number) ?? 1, minRows)
        const emptyRow = columns.map(() => "")
        empty[node.id] = { rows: Array.from({ length: defaultRows }, () => [...emptyRow]) }
      } else {
        empty[node.id] = { items: [""] }
      }
    }
  }
  return empty
}

export function toSlotStatus(s: string): RunSlot["executionStatus"] {
  if (s === "loading" || s === "running") return "running"
  if (s === "completed") return "completed"
  if (s === "failed") return "failed"
  return "idle"
}

export function dbStatusToSlotStatus(s: string): RunSlot["executionStatus"] {
  if (s === "running" || s === "pending") return "running"
  if (s === "completed") return "completed"
  if (s === "failed" || s === "cancelled") return "failed"
  return "idle" // "draft"
}

/**
 * Build input values from published snapshot nodes (the demo values captured at publish time).
 */
export function makeSnapshotInputs(inputNodes: WorkflowNode[]): Record<string, Record<string, unknown>> {
  const inputs: Record<string, Record<string, unknown>> = {}
  for (const node of inputNodes) {
    const t = node.type ?? ""
    if (t === "text-prompt") {
      inputs[node.id] = { text: (node.data.text as string) ?? "" }
    } else if (t === "upload-image" || t === "upload-video" || t === "upload-audio") {
      inputs[node.id] = { url: (node.data.url as string) ?? "" }
    } else if (t === "youtube-video") {
      // The creator's link and the file made from it — nothing else the node holds (title, picture, audio track).
      const d = node.data as Record<string, unknown>
      inputs[node.id] = {
        youtubeUrl: typeof d.youtubeUrl === "string" ? d.youtubeUrl : "",
        ...(typeof d.downloadedVideoUrl === "string" && d.downloadedVideoUrl ? { downloadedVideoUrl: d.downloadedVideoUrl } : {}),
        ...(typeof d.downloadedFromUrl === "string" && d.downloadedFromUrl ? { downloadedFromUrl: d.downloadedFromUrl } : {}),
      }
    } else if (t === "list") {
      // Snapshot shape by column count (see isMultiColumnList).
      const d = node.data as Record<string, unknown>
      if (isMultiColumnList(d)) {
        // Multi-column: preserve the full string[][] grid so every column survives.
        const rows = (d.rows as string[][]) ?? []
        const columns = (d.columns as Array<Record<string, unknown>>) ?? []
        inputs[node.id] = { rows: rows.length > 0 ? rows : [columns.map(() => "")] }
      } else {
        // Single-column: collapse column 0 to string[] for ListInputCard
        // (modern columns+rows wins over the legacy items string).
        let items: string[] = []
        if (d.columns) {
          const rows = (d.rows as string[][] | undefined) ?? []
          items = rows.map((r) => r[0]?.trim() ?? "").filter(Boolean)
        } else {
          const raw = d.items
          if (Array.isArray(raw)) {
            items = raw.map(String).filter(Boolean)
          } else {
            items = (String(raw || "")).split("\n").map((s: string) => s.trim()).filter(Boolean)
          }
        }
        inputs[node.id] = { items: items.length > 0 ? items : [""] }
      }
    }
  }
  return inputs
}

/**
 * Build node states from published snapshot output nodes (completed results captured at publish time).
 */
export function makeSnapshotNodeStates(outputNodes: WorkflowNode[]): Record<string, RunSlotNodeState> {
  const states: Record<string, RunSlotNodeState> = {}
  for (const node of outputNodes) {
    const result = getNodeResult(node.data as Record<string, unknown>)
    if (result.model) {
      // A 3D model result: the model fields a run's output carries, so the card reads both alike (model3dOutputOf).
      const { model } = result
      states[node.id] = {
        status: "completed",
        output: { ...(model.modelUrl !== undefined ? { modelUrl: model.modelUrl } : { modelArchiveUrl: model.modelArchiveUrl }), modelFormat: model.format, modelFileName: model.fileName, ...(model.bytes !== undefined ? { modelBytes: model.bytes } : {}), ...(model.format === "glb" ? { modelPreviewable: model.previewable } : {}) },
      }
      continue
    }
    if (result.url || result.text) {
      // getFullscreenResult expects typed keys (imageUrl/videoUrl/audioUrl), not generic "url"
      const output: Record<string, unknown> = {}
      if (result.url) {
        const outputType = getOutputType(node.type)
        if (outputType === "image") output.imageUrl = result.url
        else if (outputType === "video") output.videoUrl = result.url
        else if (outputType === "audio") output.audioUrl = result.url
        else output.imageUrl = result.url // fallback
      }
      if (result.text) output.text = result.text
      states[node.id] = { status: "completed", output }
    }
  }
  return states
}

export function isMediaUrl(url: string): "image" | "video" | null {
  const lower = url.toLowerCase()
  if (/\.(jpg|jpeg|png|gif|webp|svg|bmp|avif|heic|heif)(\?|$)/.test(lower)) return "image"
  if (/\.(mp4|webm|mov|avi|mkv)(\?|$)/.test(lower)) return "video"
  return null
}
