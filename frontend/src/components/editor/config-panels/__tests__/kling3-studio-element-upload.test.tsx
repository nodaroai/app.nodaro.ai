import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"

const { mockUploadFile } = vi.hoisted(() => ({ mockUploadFile: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  uploadFile: (...args: unknown[]) => mockUploadFile(...args),
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u" } }) }))

import { Kling3StudioConfig } from "../kling3-studio-config"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { resetListKeys } from "@/lib/list-keys"
import { useLocaleStore } from "@/lib/locale-store"
import { useUploadTracker } from "@/lib/upload-tracker"
import type { ImageToVideoData, WorkflowNode } from "@/types/nodes"

type El = NonNullable<ImageToVideoData["elements"]>[number]
const el = (name: string): El => ({ name, description: "", type: "image", urls: [] })
const node = (id: string, elements: El[]): WorkflowNode =>
  ({ id, type: "image-to-video", position: { x: 0, y: 0 }, data: { provider: "kling-3", elements } }) as unknown as WorkflowNode
const dataOf = (id: string) => useWorkflowStore.getState().nodes.find((n) => n.id === id)!.data as unknown as ImageToVideoData

describe("Kling 3 studio panel: an element upload", () => {
  beforeEach(() => {
    resetListKeys()
    useLocaleStore.setState({ locale: "en" })
    useWorkflowStore.getState().clearWorkflow()
    useWorkflowStore.setState({ nodes: [node("node_1", [el("a"), el("b")]), node("node_2", [el("x"), el("y")])], isReadOnly: false })
  })
  afterEach(() => useUploadTracker.setState({ uploads: {}, views: {} }))

  it("lands in the node it was picked on after the panel switched to another node", async () => {
    let finish: (v: unknown) => void = () => {}
    mockUploadFile.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const client = new QueryClient()
    const wrap = (child: ReactNode) => <QueryClientProvider client={client}>{child}</QueryClientProvider>
    const panel = (id: string, onUpdate: (u: Partial<ImageToVideoData>) => void) => wrap(
      <Kling3StudioConfig nodeId={id} data={dataOf(id)} onUpdate={onUpdate} sources={[]} fieldMappings={{}} onMapField={() => {}} nodes={useWorkflowStore.getState().nodes} edges={[]} />
    )
    const onUpdateA = vi.fn((u: Partial<ImageToVideoData>) => useWorkflowStore.getState().updateNodeData("node_1", u))
    const onUpdateB = vi.fn((u: Partial<ImageToVideoData>) => useWorkflowStore.getState().updateNodeData("node_2", u))
    const { container, rerender } = render(panel("node_1", onUpdateA))
    fireEvent.click(screen.getByRole("button", { name: /elements/i }))
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]')
    fireEvent.change(inputs[1]!, { target: { files: [new File(["x"], "ref.png", { type: "image/png" })] } })
    await vi.waitFor(() => expect(mockUploadFile).toHaveBeenCalledTimes(1))

    // The same panel now shows node 2 (it is not remounted on a node change).
    rerender(panel("node_2", onUpdateB))
    await act(async () => {
      finish({ url: "https://files/ref.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(dataOf("node_1").elements!.map((e) => e.name)).toEqual(["a", "b"])
    expect(dataOf("node_1").elements!.map((e) => e.urls)).toEqual([[], ["https://files/ref.png"]])
    expect(dataOf("node_2").elements!.map((e) => e.name)).toEqual(["x", "y"])
    expect(dataOf("node_2").elements!.map((e) => e.urls)).toEqual([[], []])
  })
})
