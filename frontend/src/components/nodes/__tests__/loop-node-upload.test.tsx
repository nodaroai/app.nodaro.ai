import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import type { ComponentProps, ReactElement } from "react"
import type * as BaseNodeModule from "../base-node"

const { mockUploadFile } = vi.hoisted(() => ({ mockUploadFile: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  uploadFile: (...args: unknown[]) => mockUploadFile(...args),
}))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-auth")>()),
  useAuth: () => ({ user: { id: "u" } }),
}))
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  Handle: () => null,
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "A"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
}))
vi.mock("../base-node", () => ({
  BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{children}</div>,
}))
vi.mock("../editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("../handle-with-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../handle-with-popover")>()),
  HandleWithPopover: () => null,
}))
vi.mock("../run-node-button", () => ({ RunNodeButton: () => null }))
vi.mock("@/ee/components/credits/StorageExceededModal", () => ({ StorageExceededModal: () => null }))

import { LoopNode } from "../loop-node"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { resetListKeys } from "@/lib/list-keys"
import { useLocaleStore } from "@/lib/locale-store"
import { useUploadTracker } from "@/lib/upload-tracker"
import { nodeProps } from "@/test-utils/typed-mocks"
import type { LoopColumn, WorkflowNode } from "@/types/nodes"
import { isNodeOf } from "@/lib/workflow-node"

const columns: LoopColumn[] = [
  { id: "img", name: "Image", handleId: "col_img", type: "image-url" },
  { id: "txt", name: "Text", handleId: "col_txt", type: "text" },
]
const node = (rows: string[][]): WorkflowNode =>
  ({ id: "A", type: "list", position: { x: 0, y: 0 }, data: { label: "Table", columns, rows } }) as unknown as WorkflowNode
const rowsOf = () => {
  const node = useWorkflowStore.getState().nodes.find((n) => n.id === "A")
  return isNodeOf(node, "list", "loop") ? node.data.rows : undefined
}

function Canvas(): ReactElement | null {
  const data = useWorkflowStore((s) => s.nodes.find((n) => n.id === "A")?.data)
  return data ? <LoopNode {...nodeProps({ id: "A", type: "list", data, selected: false })} /> : null
}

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

const png = (name: string) => new File(["x"], name, { type: "image/png" })
const drop = (container: HTMLElement, files: File[]) => {
  const target = container.querySelector<HTMLElement>('[data-testid="base-node"] > div')!
  fireEvent.drop(target, { dataTransfer: { files } })
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

describe("table node: images dropped on it", () => {
  beforeEach(() => {
    resetListKeys()
    useLocaleStore.setState({ locale: "en" })
    useWorkflowStore.getState().clearWorkflow()
    useWorkflowStore.setState({ nodes: [node([["", "kept"]])], isReadOnly: false })
  })
  afterEach(() => {
    cleanup()
    useUploadTracker.setState({ uploads: {}, views: {} })
  })

  it("each lands in its own new row, though rows were removed and reordered meanwhile", async () => {
    const t = tries()
    const { container } = render(<Canvas />)
    drop(container, [png("one.png"), png("two.png")])
    await vi.waitFor(() => expect(t).toHaveLength(1))
    // Rows now: kept, one, two. The person moves "two"'s row to the top and removes "kept".
    const [kept, one, two] = rowsOf()!
    act(() => useWorkflowStore.getState().updateNodeData("A", { rows: [two!, one!] }))
    void kept
    await act(async () => {
      t[0]!.resolve({ url: "https://files/one.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/two.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsOf()).toEqual([["https://files/two.png", ""], ["https://files/one.png", ""]])
  })

  it("stops when another workflow is opened: nothing is written into its node of the same id", async () => {
    const t = tries()
    const { container } = render(<Canvas />)
    drop(container, [png("one.png"), png("two.png")])
    await vi.waitFor(() => expect(t).toHaveLength(1))
    act(() => useWorkflowStore.getState().loadWorkflow("wf-b", "B", [node([["", "other"], ["", ""], ["", ""]])], []))
    // The answer for the first file comes back anyway.
    await act(async () => {
      t[0]!.resolve({ url: "https://files/one.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    await settle()
    expect(t).toHaveLength(1)
    expect(rowsOf()).toEqual([["", "other"], ["", ""], ["", ""]])
  })
})
