// Saving what the image editor or the video editor made: the result lands in
// the node the editor was opened for, a cancel keeps the editor open (nothing
// written, nothing said), nothing is written once another workflow is open,
// and closing the editor gives up the upload. The real tracker and workflow
// store run; only the network calls are mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { UploadOptions, UploadResult } from "@/lib/api"
import type { WorkflowNode } from "@/types/nodes"

const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
const toastError = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))
vi.mock("@/lib/probe-media-metadata", () => ({ probeMediaMetadata: async () => ({ width: 640, height: 360, duration: 2 }) }))
vi.mock("@/lib/record-image-edit", async (io) => ({ ...(await io<object>()), recordImageEdit: async () => "job-1" }))
vi.mock("sonner", () => ({ toast: { error: toastError } }))

import { discardMediaEditUpload, saveImageEdit, saveVideoEdit, type MediaEditSaveEnv } from "@/lib/media-edit-save"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useUploadTracker } from "@/lib/upload-tracker"
import { UploadCancelledError } from "@/lib/upload-tracker"
import { UploadRefusedError } from "@/lib/upload-limits"

const node = (id: string, type: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type, position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode

const dataOf = (id: string): Record<string, unknown> | undefined =>
  useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined

const stored = (url: string): UploadResult => ({
  url, thumbnailUrl: null, assetId: "asset-1", category: "image", filename: "f", sizeBytes: 4, mimeType: "image/png", metadata: {}, r2Key: "k",
})

/** An upload that waits, and ends when it is aborted, as a real one does. */
function waitingUpload(): { finish: (r: UploadResult) => void } {
  const handle = { finish: (_r: UploadResult): void => {} }
  uploadFile.mockImplementationOnce((_file, _user, options) => new Promise<UploadResult>((resolve, reject) => {
    handle.finish = resolve
    options?.signal?.addEventListener("abort", () => reject(options.signal?.reason ?? new DOMException("aborted", "AbortError")))
  }))
  return handle
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let close = vi.fn<() => void>()
let env: MediaEditSaveEnv
const BLOB = new Blob([new Uint8Array(4)], { type: "image/png" })

beforeEach(() => {
  useWorkflowStore.getState().clearWorkflow()
  useWorkflowStore.setState({
    nodes: [node("node_1", "generate-image", { generatedResults: [{ url: "old.png", jobId: "j0", timestamp: "t" }] }), node("node_2", "generate-video", {})],
    isReadOnly: false,
  })
  close = vi.fn<() => void>()
  env = { userId: "user-1", close, onStorageExceeded: vi.fn<MediaEditSaveEnv["onStorageExceeded"]>() }
})

afterEach(() => {
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

describe("saving an edited picture", () => {
  it("adds the result to the node the editor was opened for, as its data is when the upload ends, then closes", async () => {
    const upload = waitingUpload()
    const saving = saveImageEdit({ nodeId: "node_1", blob: BLOB, sourceUrl: "old.png" }, env)
    await flush()
    useWorkflowStore.getState().updateNodeData("node_1", { label: "renamed" })
    upload.finish(stored("edited.png"))
    await saving

    const data = dataOf("node_1")
    expect(data?.generatedImageUrl).toBe("edited.png")
    expect((data?.generatedResults as { url: string }[]).map((r) => r.url)).toEqual(["edited.png", "old.png"])
    expect(data?.label).toBe("renamed")
    expect(dataOf("node_2")?.generatedResults).toBeUndefined()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it("hands a cancel back to the editor: nothing written, nothing said, the editor stays open", async () => {
    waitingUpload()
    const saving = saveImageEdit({ nodeId: "node_1", blob: BLOB, sourceUrl: "old.png" }, env)
    await flush()
    const tracked = useUploadTracker.getState().uploads["node_1:image-edit"]
    expect(tracked?.phase).toBe("uploading")
    if (tracked?.phase === "uploading") tracked.cancel()

    await expect(saving).rejects.toBeInstanceOf(UploadCancelledError)
    expect(dataOf("node_1")?.generatedImageUrl).toBeUndefined()
    expect(close).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  })

  it("writes nothing once another workflow is open, even into a node there with the same id", async () => {
    waitingUpload()
    const saving = saveImageEdit({ nodeId: "node_1", blob: BLOB, sourceUrl: "old.png" }, env)
    await flush()
    useWorkflowStore.getState().clearWorkflow()
    useWorkflowStore.setState({ nodes: [node("node_1", "generate-image", {})] })

    await expect(saving).rejects.toBeInstanceOf(UploadCancelledError)
    expect(dataOf("node_1")?.generatedImageUrl).toBeUndefined()
  })

  it("tells a final failure and closes, as before", async () => {
    uploadFile.mockRejectedValueOnce(new UploadRefusedError("This type of file is not accepted.", 415))
    await saveImageEdit({ nodeId: "node_1", blob: BLOB, sourceUrl: "old.png" }, env)
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it("closing the editor gives up the upload still going", async () => {
    waitingUpload()
    const saving = saveImageEdit({ nodeId: "node_1", blob: BLOB, sourceUrl: "old.png" }, env)
    await flush()
    discardMediaEditUpload("node_1", "image")
    await expect(saving).rejects.toBeInstanceOf(UploadCancelledError)
    expect(useUploadTracker.getState().uploads).toEqual({})
  })
})

describe("saving an edited video", () => {
  it("adds the result to the node the editor was opened for and closes", async () => {
    uploadFile.mockResolvedValueOnce(stored("edit.mp4"))
    await saveVideoEdit({ nodeId: "node_2", blob: BLOB }, env)
    expect(dataOf("node_2")?.generatedVideoUrl).toBe("edit.mp4")
    expect(dataOf("node_1")?.generatedVideoUrl).toBeUndefined()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it("hands a cancel back to the editor: nothing written, the editor stays open", async () => {
    waitingUpload()
    const saving = saveVideoEdit({ nodeId: "node_2", blob: BLOB }, env)
    await flush()
    discardMediaEditUpload("node_2", "video")
    await expect(saving).rejects.toBeInstanceOf(UploadCancelledError)
    expect(dataOf("node_2")?.generatedVideoUrl).toBeUndefined()
    expect(close).not.toHaveBeenCalled()
  })
})
