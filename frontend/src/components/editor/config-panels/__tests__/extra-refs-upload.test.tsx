// Extra references uploaded from a node's settings: each picture lands in the
// references of the node the files were picked for, as they are when it
// lands, even when the panel shows another node by then; and nothing lands
// once another workflow is open (node ids repeat across workflows). The real
// hook, tracker and status run; only the network call is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { UploadOptions, UploadResult } from "@/lib/api"
import type { ExtraRef, WorkflowNode } from "@/types/nodes"

const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", async (io) => {
  const actual = await io<typeof import("sonner")>()
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { error: toastError }) }
})

import { ExtraRefsSection } from "../extra-refs-section"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useUploadTracker } from "@/lib/upload-tracker"
import { UploadNotSentError } from "@/lib/upload-limits"

const node = (id: string, extraRefs: readonly ExtraRef[]): WorkflowNode =>
  ({ id, type: "generate-image", position: { x: 0, y: 0 }, data: { extraRefs } }) as unknown as WorkflowNode

const refsOf = (id: string): readonly ExtraRef[] | undefined =>
  (useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as { extraRefs?: readonly ExtraRef[] } | undefined)?.extraRefs

const stored = (url: string): UploadResult => ({
  url, thumbnailUrl: null, assetId: "a", category: "image", filename: "p.png", sizeBytes: 1, mimeType: "image/png", metadata: {}, r2Key: "k",
})

function pending(): { promise: Promise<UploadResult>; resolve: (r: UploadResult) => void; reject: (e: unknown) => void } {
  let resolve: (r: UploadResult) => void = () => {}
  let reject: (e: unknown) => void = () => {}
  const promise = new Promise<UploadResult>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function Panel({ nodeId }: { readonly nodeId: string }) {
  const nodes = useWorkflowStore((s) => s.nodes)
  const refs = refsOf(nodeId)
  return (
    <ExtraRefsSection
      extraRefs={refs}
      onChange={(next) => useWorkflowStore.getState().updateNodeData(nodeId, { extraRefs: next })}
      consumerNodeId={nodeId}
      nodes={nodes}
      edges={[]}
    />
  )
}

async function pickFile(...names: string[]): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /add/i }))
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')
  expect(input).not.toBeNull()
  await act(async () => {
    fireEvent.change(input!, { target: { files: names.map((name) => new File([new Uint8Array(4)], name, { type: "image/png" })) } })
  })
}

beforeEach(() => {
  useWorkflowStore.getState().clearWorkflow()
  useWorkflowStore.setState({ nodes: [node("node_1", [{ url: "a0.png", description: "" }]), node("node_2", [])], isReadOnly: false })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

describe("Extra references: an upload lands in the node it was picked for", () => {
  it("adds the picture to that node's references as they are then, though the panel now shows another node", async () => {
    const first = pending()
    uploadFile.mockReturnValueOnce(first.promise)
    const view = render(<Panel nodeId="node_1" />)
    await pickFile("late.png")

    // Meanwhile: that node gains a reference, and the panel moves to node_2.
    act(() => useWorkflowStore.getState().updateNodeData("node_1", { extraRefs: [...refsOf("node_1")!, { url: "a1.png", description: "" }] }))
    view.rerender(<Panel nodeId="node_2" />)

    await act(async () => { first.resolve(stored("late.png")) })
    expect(refsOf("node_1")?.map((r) => r.url)).toEqual(["a0.png", "a1.png", "late.png"])
    expect(refsOf("node_2")).toEqual([])
  })

  it("keeps a failure with Retry, and Retry adds the picture to the same node", async () => {
    const first = pending()
    uploadFile.mockReturnValueOnce(first.promise).mockResolvedValueOnce(stored("retried.png"))
    render(<Panel nodeId="node_1" />)
    await pickFile("pic.png")
    await act(async () => { first.reject(new UploadNotSentError("no answer")) })

    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /retry the upload of pic\.png/i })) })
    expect(refsOf("node_1")?.map((r) => r.url)).toEqual(["a0.png", "retried.png"])
  })

  it("writes nothing once another workflow is open, even into a node there with the same id", async () => {
    const first = pending()
    uploadFile.mockReturnValueOnce(first.promise)
    render(<Panel nodeId="node_1" />)
    await pickFile("old.png")

    act(() => {
      useWorkflowStore.getState().clearWorkflow()
      useWorkflowStore.setState({ nodes: [node("node_1", [])] })
    })
    await act(async () => { first.resolve(stored("old.png")) })
    expect(refsOf("node_1")).toEqual([])
  })

  it("sends the next pictures while a failure waits for Retry", async () => {
    const first = pending()
    uploadFile.mockReturnValueOnce(first.promise).mockResolvedValueOnce(stored("second.png"))
    render(<Panel nodeId="node_1" />)
    await pickFile("first.png", "second.png")
    await act(async () => { first.reject(new UploadNotSentError("no answer")) })
    await vi.waitFor(() => expect(refsOf("node_1")?.map((r) => r.url)).toEqual(["a0.png", "second.png"]))
    expect(screen.getByRole("button", { name: /retry the upload of first\.png/i })).toBeTruthy()
  })

  it("tells once where a failure waits when the panel closes, and shows it again when it reopens", async () => {
    useWorkflowStore.getState().updateNodeData("node_1", { label: "Hero shot" })
    const first = pending()
    uploadFile.mockReturnValueOnce(first.promise).mockResolvedValueOnce(stored("retried.png"))
    const view = render(<Panel nodeId="node_1" />)
    await pickFile("pic.png")
    await act(async () => { first.reject(new UploadNotSentError("pic.png")) })
    expect(toastError).not.toHaveBeenCalled()
    view.unmount()
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0]![0])).toMatch(/pic\.png.*It waits in the settings of Hero shot: open it again to retry\./)
    render(<Panel nodeId="node_1" />)
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /retry the upload of pic\.png/i })) })
    expect(refsOf("node_1")?.map((r) => r.url)).toEqual(["a0.png", "retried.png"])
  })
})

