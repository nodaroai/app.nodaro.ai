import { toast } from "sonner"
import { StorageExceededError, uploadFailureText } from "@/lib/api"
import { isUploadCancelled, uploadTracked } from "@/hooks/use-file-upload"
import { useUploadTracker } from "@/lib/upload-tracker"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { nodeDataNow, nodeTarget, nodeUploadTarget, writeNodeData } from "@/lib/upload-target"
import { mediaEditUploadId } from "@/lib/media-edit-upload"
import { imageEditSource, recordImageEdit } from "@/lib/record-image-edit"
import { probeMediaMetadata } from "@/lib/probe-media-metadata"
import type { GeneratedResult } from "@/types/nodes"

/**
 * Saving what the image editor or the video editor made: the file goes up
 * tracked under the node's id (`mediaEditUploadId`), so the editor shows its
 * progress with Cancel, and a failure with Retry, while it saves. The result
 * is written only into the node the editor was opened for, in the workflow
 * open then (node ids repeat across workflows).
 *
 * A cancel (or a dismissed failure) is handed back to the editor, which stays
 * open with the edit; nothing is written and nothing is said. Any other
 * failure is told and the editor closes, as before.
 */
export interface MediaEditSaveEnv {
  readonly userId: string | undefined
  /** A full storage: the editor's caller shows its storage dialog. */
  readonly onStorageExceeded: (err: StorageExceededError) => void
  /** Closes the editor. */
  readonly close: () => void
}

/** Stores a JSON document (an editor's project or design state) for a later edit; undefined when it cannot be stored. */
async function storeJson(value: unknown): Promise<string | undefined> {
  try {
    const headers = await import("@/lib/api").then((m) => m.getAuthHeaders())
    const res = await fetch("/v1/upload-json", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(value),
    })
    if (!res.ok) return undefined
    const data = (await res.json()) as { url?: string }
    return data.url
  } catch {
    return undefined
  }
}

const resultsOf = (data: Record<string, unknown>): readonly GeneratedResult[] =>
  (data.generatedResults as readonly GeneratedResult[] | undefined) ?? []

export interface VideoEditSave {
  readonly nodeId: string
  readonly blob: Blob
  readonly projectJson?: unknown
  /** The editor was opened by a run waiting for a manual edit: the node records the outcome and the run goes on. */
  readonly manualEdit?: { readonly resolve: (nodeId: string) => void }
}

export async function saveVideoEdit({ nodeId, blob, projectJson, manualEdit }: VideoEditSave, env: MediaEditSaveEnv): Promise<void> {
  const target = nodeTarget(nodeId)
  try {
    const file = new File([blob], "freecut-edit.mp4", { type: "video/mp4" })
    // Probe the video in parallel with the upload, so its size and length are in the result on first render.
    const [result, mediaMeta] = await Promise.all([
      uploadTracked(mediaEditUploadId(nodeId, "video"), file, env.userId, { target: nodeUploadTarget(target) }),
      probeMediaMetadata(blob),
    ])
    // The project, for a later edit; the video is saved even when this is not.
    const projectUrl = projectJson ? await storeJson(projectJson) : undefined
    const newResult: GeneratedResult = {
      url: result.url,
      jobId: `freecut-edit-${Date.now()}`,
      timestamp: new Date().toISOString(),
      freecutProjectUrl: projectUrl,
      ...(mediaMeta?.width && mediaMeta?.height ? { width: mediaMeta.width, height: mediaMeta.height } : {}),
      ...(mediaMeta?.duration !== undefined ? { duration: mediaMeta.duration } : {}),
    }
    writeNodeData(target, (data) => ({
      executionStatus: "completed",
      generatedVideoUrl: result.url,
      generatedResults: [newResult, ...resultsOf(data)],
      activeResultIndex: 0,
      ...(manualEdit ? { isEditorOpen: false } : {}),
    }))
    if (manualEdit) manualEdit.resolve(nodeId)
    else env.close()
  } catch (err) {
    if (isUploadCancelled(err)) throw err
    if (err instanceof StorageExceededError) env.onStorageExceeded(err)
    if (manualEdit) {
      writeNodeData(target, () => ({ executionStatus: "failed", errorMessage: uploadFailureText(err), isEditorOpen: false }))
    } else {
      // The editor closes: the reason must not close with it (a full storage has its dialog).
      if (!(err instanceof StorageExceededError)) toast.error(uploadFailureText(err))
      env.close()
    }
  }
}

export interface ImageEditSave {
  readonly nodeId: string
  readonly blob: Blob
  readonly designState?: unknown
  /** The picture the editor was opened on. */
  readonly sourceUrl: string
}

const ENTITY_TYPES: ReadonlySet<string> = new Set(["character", "face", "object", "location"])

export async function saveImageEdit({ nodeId, blob, designState, sourceUrl }: ImageEditSave, env: MediaEditSaveEnv): Promise<void> {
  const target = nodeTarget(nodeId)
  try {
    const file = new File([blob], "edited-image.png", { type: "image/png" })
    const [imageResult, designStateUrl, mediaMeta] = await Promise.all([
      uploadTracked(mediaEditUploadId(nodeId, "image"), file, env.userId, { target: nodeUploadTarget(target) }),
      designState ? storeJson(designState) : Promise.resolve(undefined),
      probeMediaMetadata(blob),
    ])
    // A real job (history, gallery, a source to edit again), linked to the
    // picture it was made from; a local id when it cannot be recorded.
    const recordedJobId = await recordImageEdit({
      assetId: imageResult.assetId,
      source: imageEditSource(nodeDataNow(target) ?? undefined, sourceUrl),
      editStateUrl: designStateUrl,
    })
    const newResult: GeneratedResult = {
      url: imageResult.url,
      jobId: recordedJobId ?? `image-edit-${Date.now()}`,
      timestamp: new Date().toISOString(),
      filerobotDesignStateUrl: designStateUrl,
      ...(mediaMeta?.width && mediaMeta?.height ? { width: mediaMeta.width, height: mediaMeta.height } : {}),
    }
    const nodeType = nodeDataNow(target) ? (useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.type ?? "") : ""
    const legacyUrlField = ENTITY_TYPES.has(nodeType) ? "sourceImageUrl" : "generatedImageUrl"
    writeNodeData(target, (data) => ({
      executionStatus: "completed",
      [legacyUrlField]: imageResult.url,
      generatedResults: [newResult, ...resultsOf(data)],
      activeResultIndex: 0,
    }))
    env.close()
  } catch (err) {
    if (isUploadCancelled(err)) throw err
    if (err instanceof StorageExceededError) env.onStorageExceeded(err)
    else toast.error(uploadFailureText(err))
    env.close()
  }
}

/**
 * Closing an editor gives up its save's upload: one still going is cancelled,
 * a failure waiting for Retry is dismissed (only the editor shows it, so it
 * would otherwise wait unseen for as long as the node exists).
 */
export function discardMediaEditUpload(nodeId: string, kind: "image" | "video"): void {
  const tracked = useUploadTracker.getState().uploads[mediaEditUploadId(nodeId, kind)]
  if (tracked?.phase === "uploading") tracked.cancel()
  else if (tracked?.phase === "failed") tracked.dismiss()
}
