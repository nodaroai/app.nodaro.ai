// The Reference Audio node's file upload: a new upload clears an earlier
// "failed", the upload's status shows on the node's card as well as in its
// panel, and the file lands in the node it was picked for. The real hook,
// tracker, status and workflow store run; only the network call is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { UploadOptions, UploadResult } from "@/lib/api"
import type { ReferenceAudioData, WorkflowNode } from "@/types/nodes"

const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))

import { ReferenceAudioConfig } from "../input-configs"
import { configProps } from "@/test-utils/typed-mocks"
import { UploadStatus } from "@/components/upload/upload-status"
import { referenceAudioUploadId } from "@/lib/reference-audio-upload"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useUploadTracker } from "@/lib/upload-tracker"

const node = (id: string, data: Record<string, unknown>): WorkflowNode =>
  ({ id, type: "reference-audio", position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode

const dataOf = (id: string): Record<string, unknown> | undefined =>
  useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined

beforeEach(() => {
  useWorkflowStore.getState().clearWorkflow()
  useWorkflowStore.setState({ nodes: [node("node_1", { sourceType: "upload", extractionStatus: "failed" }), node("node_2", { sourceType: "upload" })], isReadOnly: false })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

describe("Reference Audio: the file upload", () => {
  it("clears an earlier failure at once, shows on the card, and lands in the node it was picked for", async () => {
    let finish: (r: UploadResult) => void = () => {}
    uploadFile.mockImplementationOnce((_file, _user, options) => {
      options?.onProgress?.(10, 100)
      return new Promise<UploadResult>((resolve) => { finish = resolve })
    })
    const panel = (id: string) => (
      <ReferenceAudioConfig {...configProps((dataOf(id) ?? {}) as unknown as ReferenceAudioData, { onUpdate: (patch) => useWorkflowStore.getState().updateNodeData(id, patch) })} nodeId={id} />
    )
    const view = render(
      <>
        {panel("node_1")}
        <div data-testid="card"><UploadStatus uploadId={referenceAudioUploadId("node_1")} compact /></div>
      </>,
    )
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    await act(async () => {
      fireEvent.change(input!, { target: { files: [new File([new Uint8Array(4)], "voice.mp3", { type: "audio/mpeg" })] } })
    })

    expect(dataOf("node_1")?.extractionStatus).toBe("idle")
    expect(screen.getAllByRole("progressbar")).toHaveLength(2)

    // The panel moves to another node before the upload ends.
    view.rerender(
      <>
        {panel("node_2")}
        <div data-testid="card"><UploadStatus uploadId={referenceAudioUploadId("node_1")} compact /></div>
      </>,
    )
    await act(async () => {
      finish({ url: "https://r2.test/voice.mp3", thumbnailUrl: null, assetId: "a", category: "audio", filename: "voice.mp3", sizeBytes: 4, mimeType: "audio/mpeg", metadata: {}, r2Key: "k" })
    })
    expect(dataOf("node_1")?.uploadedFileUrl).toBe("https://r2.test/voice.mp3")
    expect(dataOf("node_2")?.uploadedFileUrl).toBeUndefined()
  })

  it("writes nothing once another workflow is open, even into a node there with the same id", async () => {
    let finish: (r: UploadResult) => void = () => {}
    uploadFile.mockImplementationOnce(() => new Promise<UploadResult>((resolve) => { finish = resolve }))
    render(<ReferenceAudioConfig {...configProps((dataOf("node_1") ?? {}) as unknown as ReferenceAudioData, { onUpdate: (patch) => useWorkflowStore.getState().updateNodeData("node_1", patch) })} nodeId="node_1" />)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    await act(async () => {
      fireEvent.change(input!, { target: { files: [new File([new Uint8Array(4)], "voice.mp3", { type: "audio/mpeg" })] } })
    })

    act(() => {
      useWorkflowStore.getState().clearWorkflow()
      useWorkflowStore.setState({ nodes: [node("node_1", { sourceType: "upload" })] })
    })
    await act(async () => {
      finish({ url: "https://r2.test/voice.mp3", thumbnailUrl: null, assetId: "a", category: "audio", filename: "voice.mp3", sizeBytes: 4, mimeType: "audio/mpeg", metadata: {}, r2Key: "k" })
    })
    expect(dataOf("node_1")?.uploadedFileUrl).toBeUndefined()
  })
})
