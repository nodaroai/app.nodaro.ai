import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactElement } from "react"

const { mockUploadFile } = vi.hoisted(() => ({ mockUploadFile: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  uploadFile: (...args: unknown[]) => mockUploadFile(...args),
}))
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", async (io) => {
  const actual = await io<typeof import("sonner")>()
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { error: toastError }) }
})
vi.mock("@/hooks/use-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-auth")>()),
  useAuth: () => ({ user: { id: "u" } }),
}))

import { LoopConfig } from "../input-configs"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { resetListKeys } from "@/lib/list-keys"
import { useLocaleStore } from "@/lib/locale-store"
import { UploadNotSentError } from "@/lib/upload-limits"
import { useUploadTracker } from "@/lib/upload-tracker"
import type { LoopColumn, LoopNodeData, WorkflowNode } from "@/types/nodes"
import { isNodeOf } from "@/lib/workflow-node"

const columns: LoopColumn[] = [
  { id: "img", name: "Image", handleId: "col_img", type: "image-url" },
  { id: "txt", name: "Text", handleId: "col_txt", type: "text", splitDelimiter: "\n" },
]
const node = (id: string, rows: string[][]): WorkflowNode =>
  ({ id, type: "list", position: { x: 0, y: 0 }, data: { label: id, columns, rows } }) as unknown as WorkflowNode
const rowsOf = (id: string) => {
  const node = useWorkflowStore.getState().nodes.find((n) => n.id === id)
  return isNodeOf(node, "list", "loop") ? node.data.rows! : []
}

/** The panel for `id`, re-rendered on every store change as the editor's is. */
function Panel({ id }: { id: string }): ReactElement {
  const data = useWorkflowStore((s) => s.nodes.find((n) => n.id === id)!.data) as LoopNodeData
  return <LoopConfig nodeId={id} data={data} onUpdate={(patch) => useWorkflowStore.getState().updateNodeData(id, patch)} />
}

/** Upload tries the test settles by hand. */
function tries() {
  const list: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = []
  mockUploadFile.mockImplementation(
    () => new Promise((resolve, reject) => list.push({ resolve, reject })),
  )
  return list
}

const pickInRow = (container: HTMLElement, row: number) => {
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]')
  fireEvent.change(inputs[row]!, { target: { files: [new File(["x"], "pic.png", { type: "image/png" })] } })
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

describe("table panel: a cell's upload", () => {
  beforeEach(() => {
    resetListKeys()
    useLocaleStore.setState({ locale: "en" })
    useWorkflowStore.getState().clearWorkflow()
  })
  afterEach(() => {
    cleanup()
    useUploadTracker.setState({ uploads: {}, views: {} })
  })

  it("lands in the node it was picked on after the panel switched to another node", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "a0"], ["", "a1"]]), node("B", [["", "b0"], ["", "b1"]])], isReadOnly: false })
    const t = tries()
    const { container, rerender } = render(<Panel id="A" />)
    pickInRow(container, 1)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    rerender(<Panel id="B" />)
    await act(async () => {
      t[0]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["", "a0"], ["https://files/pic.png", "a1"]])
    expect(rowsOf("B")).toEqual([["", "b0"], ["", "b1"]])
  })

  it("Retry after a row above was removed lands in the row it was picked for, among identical empty rows", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", ""], ["", ""], ["", ""]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 2)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await act(async () => {
      t[0]!.reject(new UploadNotSentError("pic.png"))
      await new Promise((r) => setTimeout(r, 0))
    })
    const retry = screen.getByRole("button", { name: "Retry the upload of pic.png" })
    // The first row is removed while the failure waits; the row picked for is now the second.
    const [, r1, r2] = rowsOf("A")
    act(() => useWorkflowStore.getState().updateNodeData("A", { rows: [r1!, r2!] }))
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    expect(retry).toBeTruthy()
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["", ""], ["https://files/pic.png", ""]])
  })

  it("follows its row when the rows are reordered while a failure waits", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"], ["", "second"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 0)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await act(async () => {
      t[0]!.reject(new UploadNotSentError("pic.png"))
      await new Promise((r) => setTimeout(r, 0))
    })
    const [r0, r1] = rowsOf("A")
    act(() => useWorkflowStore.getState().updateNodeData("A", { rows: [r1!, r0!] }))
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["", "second"], ["https://files/pic.png", "first"]])
  })

  it("drops the waiting failure, and writes nothing, when its row is removed", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"], ["", "second"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 1)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await act(async () => {
      t[0]!.reject(new UploadNotSentError("pic.png"))
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(screen.getByRole("button", { name: "Retry the upload of pic.png" })).toBeTruthy()
    const [r0] = rowsOf("A")
    act(() => useWorkflowStore.getState().updateNodeData("A", { rows: [r0!] }))
    await settle()
    expect(screen.queryByRole("button", { name: "Retry the upload of pic.png" })).toBeNull()
    expect(Object.keys(useUploadTracker.getState().uploads)).toEqual([])
    expect(rowsOf("A")).toEqual([["", "first"]])
  })

  const failFirst = async (t: ReturnType<typeof tries>) => {
    await act(async () => {
      t[0]!.reject(new UploadNotSentError("pic.png"))
      await new Promise((r) => setTimeout(r, 0))
    })
  }
  const pasteInto = (value: string, text: string) =>
    fireEvent.paste(screen.getByDisplayValue(value), { clipboardData: { getData: () => text } })

  it("a text pasted and split into new rows above keeps an upload going in a row below", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"], ["", "second"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 1)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    pasteInto("first", "one\ntwo\nthree")
    expect(rowsOf("A").map((r) => r[1])).toEqual(["one", "two", "three", "second"])
    await act(async () => {
      t[0]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")[3]).toEqual(["https://files/pic.png", "second"])
  })

  it("a text pasted and split in the row itself keeps its waiting failure, and Retry lands there", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"], ["", "second"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 0)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await failFirst(t)
    pasteInto("first", "one\ntwo")
    await settle()
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["https://files/pic.png", "one"], ["", "two"], ["", "second"]])
  })

  it("typing in the row itself keeps its waiting failure, and Retry lands there", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"], ["", "second"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 1)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await failFirst(t)
    fireEvent.change(screen.getByDisplayValue("second"), { target: { value: "second!" } })
    await settle()
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["", "first"], ["https://files/pic.png", "second!"]])
  })

  it("is cancelled, and writes nothing, when its column is removed while it uploads", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 0)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    const signal = (mockUploadFile.mock.lastCall![2] as { signal: AbortSignal }).signal
    act(() => useWorkflowStore.getState().updateNodeData("A", { columns: [columns[1]!], rows: [["first"]] }))
    expect(signal.aborted).toBe(true)
  })

  it("drops the waiting failure when its column is removed", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "first"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 0)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await act(async () => {
      t[0]!.reject(new UploadNotSentError("pic.png"))
      await new Promise((r) => setTimeout(r, 0))
    })
    act(() => useWorkflowStore.getState().updateNodeData("A", { columns: [columns[1]!], rows: [["first"]] }))
    await settle()
    expect(Object.keys(useUploadTracker.getState().uploads)).toEqual([])
  })

  it("tells once where a failure waits when the panel closes, and Retry is there when it reopens", async () => {
    useWorkflowStore.setState({ nodes: [node("Shots", [["", "first"]])], isReadOnly: false })
    toastError.mockClear()
    const t = tries()
    const view = render(<Panel id="Shots" />)
    pickInRow(view.container, 0)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await act(async () => {
      t[0]!.reject(new UploadNotSentError("pic.png"))
      await new Promise((r) => setTimeout(r, 0))
    })
    view.unmount()
    await settle()
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0]![0])).toMatch(/pic\.png.*It waits in the settings of Shots: open it again to retry\./)
    render(<Panel id="Shots" />)
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("Shots")).toEqual([["https://files/pic.png", "first"]])
  })

  it("a pasted part equal to a row below still leaves that row's waiting failure with it", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "a"], ["", "b"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 1)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await failFirst(t)
    pasteInto("a", "a\nb")
    await settle()
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["", "a"], ["", "b"], ["https://files/pic.png", "b"]])
  })

  it("a new row equal to the edited row's old text does not take the edited row's waiting failure", async () => {
    useWorkflowStore.setState({ nodes: [node("A", [["", "x"]])], isReadOnly: false })
    const t = tries()
    const { container } = render(<Panel id="A" />)
    pickInRow(container, 0)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    await failFirst(t)
    pasteInto("x", "y\nx")
    await settle()
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf("A")).toEqual([["https://files/pic.png", "y"], ["", "x"]])
  })
})
