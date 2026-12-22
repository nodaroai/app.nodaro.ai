import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { mockUploadFile } = vi.hoisted(() => ({ mockUploadFile: vi.fn() }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", async (io) => {
  const actual = await io<typeof import("sonner")>()
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { error: toastError }) }
})
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  uploadFile: (...args: unknown[]) => mockUploadFile(...args),
}))

import { elementUploadId, uploadIntoElement } from "../kling3-element-upload"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { resetListKeys } from "@/lib/list-keys"
import { UploadNotSentError } from "@/lib/upload-limits"
import { isUploadCancelled, showUpload, useUploadTracker } from "@/lib/upload-tracker"
import type { WorkflowNode } from "@/types/nodes"

type El = { name: string; description: string; type: "image" | "video"; urls: string[] }
const el = (name: string, urls: string[] = []): El => ({ name, description: "", type: "image", urls })
const node = (id: string, elements: El[]): WorkflowNode =>
  ({ id, type: "image-to-video", position: { x: 0, y: 0 }, data: { elements } }) as unknown as WorkflowNode
const elementsOf = (id: string): El[] =>
  (useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as { elements: El[] }).elements

/** Upload tries the test settles by hand. */
function tries() {
  const list: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = []
  mockUploadFile.mockImplementation(
    (_f: File, _u: unknown, o: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        list.push({ resolve, reject })
        o.signal.addEventListener("abort", () => reject(o.signal.reason), { once: true })
      }),
  )
  return list
}

const file = new File(["x"], "ref.png", { type: "image/png" })
const flush = () => new Promise((r) => setTimeout(r, 0))
let hides: (() => void)[] = []

describe("an upload into a Kling element", () => {
  beforeEach(() => {
    resetListKeys()
    useWorkflowStore.getState().clearWorkflow()
    useWorkflowStore.setState({ nodes: [node("node_1", [el("a"), el("b")]), node("node_2", [el("x"), el("y")])], isReadOnly: false })
  })
  afterEach(() => {
    for (const hide of hides) hide()
    hides = []
    useUploadTracker.setState({ uploads: {}, views: {} })
  })

  it("lands in the node it was picked for, though the panel shows another node by then", async () => {
    const t = tries()
    const done = uploadIntoElement("node_1", 1, file, "u")
    await vi.waitFor(() => expect(t).toHaveLength(1))
    // The person selects node 2 and edits its elements meanwhile.
    useWorkflowStore.getState().updateNodeData("node_2", { elements: [el("x"), el("y"), el("z")] })
    t[0]!.resolve({ url: "https://files/ref.png" })
    await done
    expect(elementsOf("node_1")[1]!.urls).toEqual(["https://files/ref.png"])
    expect(elementsOf("node_2").map((e) => e.urls)).toEqual([[], [], []])
  })

  it("on Retry after the element above it was removed, lands in that same element", async () => {
    const t = tries()
    const id = elementUploadId("node_1", elementsOf("node_1"), 1)
    hides.push(showUpload(id))
    const done = uploadIntoElement("node_1", 1, file, "u")
    await vi.waitFor(() => expect(t).toHaveLength(1))
    t[0]!.reject(new UploadNotSentError("ref.png"))
    await flush()
    const [, b] = elementsOf("node_1")
    useWorkflowStore.getState().updateNodeData("node_1", { elements: [b!] })
    // Its status moved with it.
    expect(elementUploadId("node_1", elementsOf("node_1"), 0)).toBe(id)
    const failed = useUploadTracker.getState().uploads[id]
    if (failed?.phase !== "failed") throw new Error("expected a failure waiting")
    failed.retry()
    await vi.waitFor(() => expect(t).toHaveLength(2))
    t[1]!.resolve({ url: "https://files/ref.png" })
    await done
    expect(elementsOf("node_1")).toEqual([el("b", ["https://files/ref.png"])])
  })

  it("writes nothing and drops the waiting failure when its element is removed", async () => {
    const t = tries()
    const id = elementUploadId("node_1", elementsOf("node_1"), 1)
    hides.push(showUpload(id))
    const done = uploadIntoElement("node_1", 1, file, "u").catch((e: unknown) => e)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    t[0]!.reject(new UploadNotSentError("ref.png"))
    await flush()
    const [a] = elementsOf("node_1")
    // Removed, then another added in its place: the upload's element stays gone.
    useWorkflowStore.getState().updateNodeData("node_1", { elements: [a!] })
    useWorkflowStore.getState().updateNodeData("node_1", { elements: [a!, el("new")] })
    expect(isUploadCancelled(await done)).toBe(true)
    expect(useUploadTracker.getState().uploads[id]).toBeUndefined()
    expect(elementsOf("node_1").map((e) => e.urls)).toEqual([[], []])
  })

  it("writes nothing into a node of the same id in another workflow opened meanwhile", async () => {
    const t = tries()
    const done = uploadIntoElement("node_1", 0, file, "u").catch((e: unknown) => e)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    useWorkflowStore.getState().loadWorkflow("wf-b", "B", [node("node_1", [el("other")])], [])
    expect(isUploadCancelled(await done)).toBe(true)
    expect(elementsOf("node_1")).toEqual([el("other")])
  })

  it("tells once, naming the node's elements, of a failure left waiting when the director and the panel close", async () => {
    useWorkflowStore.getState().updateNodeData("node_1", { label: "Chase" })
    toastError.mockClear()
    const t = tries()
    const hide = showUpload(elementUploadId("node_1", elementsOf("node_1"), 0))
    void uploadIntoElement("node_1", 0, file, "u").catch(() => {})
    await vi.waitFor(() => expect(t).toHaveLength(1))
    t[0]!.reject(new UploadNotSentError("ref.png"))
    await flush()
    hide()
    await flush()
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0]![0])).toMatch(/ref\.png.*It waits in the elements of Chase: open it again to retry\./)
  })
})

