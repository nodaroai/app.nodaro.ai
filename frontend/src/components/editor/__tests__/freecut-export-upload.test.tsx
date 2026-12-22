// The video editor's export, while it saves: the upload's progress and Cancel
// show over the editor, and Cancel keeps the editor open with the edit (to
// export again or close), never closing it as a finished save would. The
// real save, tracker and status run; only the network calls are mocked.
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { UploadOptions, UploadResult } from "@/lib/api"

vi.mock("@nodaro/shared/media", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/shared/media")>()),
  FREECUT_EXPORT_COMPLETE: "FREECUT_EXPORT_COMPLETE",
}))
const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))
vi.mock("@/lib/probe-media-metadata", () => ({ probeMediaMetadata: async () => undefined }))

import { FreeCutEditorModal } from "../freecut-editor-modal"
import { saveVideoEdit } from "@/lib/media-edit-save"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowNode } from "@/types/nodes"
import { useUploadTracker } from "@/lib/upload-tracker"
import { mediaEditUploadId } from "@/lib/media-edit-upload"

const EDITOR = "https://freecut.example.internal"
const UPLOAD_ID = mediaEditUploadId("node_1", "video")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  delete window.__NODARO_RUNTIME__
  useUploadTracker.setState({ uploads: {}, views: {} })
})

describe("FreeCutEditorModal: the export's upload", () => {
  it("shows the progress with Cancel, and Cancel keeps the editor open", async () => {
    window.__NODARO_RUNTIME__ = { freecutUrl: EDITOR }
    vi.stubGlobal("fetch", vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) })))
    uploadFile.mockImplementationOnce((_file, _user, options) => {
      options?.onProgress?.(30, 100)
      return new Promise<UploadResult>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
      })
    })
    useWorkflowStore.getState().clearWorkflow()
    useWorkflowStore.setState({ nodes: [{ id: "node_1", type: "generate-video", position: { x: 0, y: 0 }, data: {} } as unknown as WorkflowNode] })
    const onClose = vi.fn()
    // The workflow editor's own save: the upload is tracked under the node's id, and a cancel is handed back to the editor.
    const onExportComplete = (blob: Blob): Promise<void> =>
      saveVideoEdit({ nodeId: "node_1", blob }, { userId: "user-1", onStorageExceeded: vi.fn(), close: onClose })
    render(<FreeCutEditorModal videoUrl="https://cdn.example.internal/x.mp4" onExportComplete={onExportComplete} uploadId={UPLOAD_ID} onClose={onClose} />)
    const frame = document.querySelector("iframe") as HTMLIFrameElement

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "FREECUT_EXPORT_COMPLETE", payload: { videoBuffer: new ArrayBuffer(8) } },
        origin: EDITOR,
        source: frame.contentWindow,
      }))
    })
    expect(await screen.findByRole("progressbar")).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /cancel the upload of freecut-edit\.mp4/i })) })

    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(onClose).not.toHaveBeenCalled()
    expect(useWorkflowStore.getState().nodes[0]?.data).toEqual({})
  })
})
