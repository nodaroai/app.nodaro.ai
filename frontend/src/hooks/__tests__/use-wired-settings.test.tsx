/**
 * What a node with a Settings input runs with, on the canvas. Its chips and its
 * fixed controls show what is wired into Settings, straight or through a
 * Teleport pair. Its price also reads what its run takes from another node: a
 * setting mapped onto the node, or wired into the field's own input.
 */
import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { useWiredSettings } from "@/hooks/use-wired-settings"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const VIDEO = "video"
const SAVED = { provider: "kling-turbo", duration: 5 }
const TEN = workflowNode("ten", "duration", { label: "Ten seconds", seconds: 10 })
const FIVE = workflowNode("five", "duration", { seconds: 5 })
const intoSettings = (source: string) => workflowEdge(source, VIDEO, { id: `${source}-settings`, targetHandle: "settings" })
const intoLength = (source: string) => workflowEdge(source, VIDEO, { id: `${source}-length`, targetHandle: "field-duration" })
const pair = [workflowNode("send", "teleport-send"), workflowNode("receive", "teleport-receive")]
const throughPair = (source: string) => [workflowEdge(source, "send"), workflowEdge("send", "receive", { data: { teleporter: true } })]
const mapped = (source: string) => ({ fieldMappings: { duration: { sourceNodeId: source } } })

/** The hook on a canvas, with how often its component has rendered. */
function settingsOn(nodes: WorkflowNode[], edges: WorkflowEdge[], data: Record<string, unknown> = SAVED) {
  useWorkflowStore.setState({ nodes: [...nodes, workflowNode(VIDEO, "generate-video", data)], edges })
  const renders = { count: 0 }
  const { result } = renderHook(() => {
    renders.count += 1
    return useWiredSettings(VIDEO, "generate-video", data)
  })
  return { view: () => result.current, renders }
}

afterEach(() => {
  cleanup()
  useWorkflowStore.setState({ nodes: [], edges: [] })
})

describe("what the node shows as set by a wire, and what its price reads", () => {
  it.each([
    ["a wire into Settings", [TEN], [intoSettings("ten")]],
    ["a Teleport pair into Settings", [TEN, ...pair], [...throughPair("ten"), intoSettings("receive")]],
  ] as const)("%s sets both", (_name, nodes, edges) => {
    const { view } = settingsOn([...nodes], [...edges])
    expect(view().data).toMatchObject({ duration: 10 })
    expect(view().priced).toMatchObject({ duration: 10 })
    expect(view().wired).toMatchObject([{ field: "duration", sourceId: "ten" }])
    expect(view().labels).toEqual({ ten: "Ten seconds" })
  })

  it.each([
    ["mapped onto it", [TEN], [], { ...SAVED, ...mapped("ten") }],
    ["wired into the length's own input", [TEN], [intoLength("ten")], SAVED],
    ["wired there through a Teleport pair", [TEN, ...pair], [...throughPair("ten"), intoLength("receive")], SAVED],
  ] as const)("a length %s moves the price alone", (_name, nodes, edges, data) => {
    const { view } = settingsOn([...nodes], [...edges], data)
    expect(view().data).toMatchObject({ duration: 5 })
    expect(view().wired).toEqual([])
    expect(Number(view().priced.duration)).toBe(10)
  })

  it.each([
    ["Settings over a mapping", [intoSettings("ten")], mapped("five"), 10],
    ["the field's own input over Settings", [intoSettings("ten"), intoLength("five")], {}, 5],
  ] as const)("reads two sources in the order the run does: %s", (_name, edges, more, length) => {
    const { view } = settingsOn([TEN, FIVE], [...edges], { ...SAVED, ...more })
    expect(Number(view().priced.duration)).toBe(length)
  })

  it("a skipped Teleport brings nothing: the node runs what it stores", () => {
    const [send, receive] = pair
    const { view } = settingsOn([TEN, workflowNode("send", send!.type!, { skipped: true }), receive!], [...throughPair("ten"), intoSettings("receive")])
    expect(view()).toEqual({ data: SAVED, priced: SAVED, wired: [], labels: {} })
  })

  it("a skipped Teleport into the field's own input is read behind it, as the run reads a field", () => {
    const [send, receive] = pair
    const { view } = settingsOn([TEN, workflowNode("send", send!.type!, { skipped: true }), receive!], [...throughPair("ten"), intoLength("receive")])
    expect(view().data).toEqual(SAVED)
    expect(Number(view().priced.duration)).toBe(10)
  })

  it("a node type without a Settings input reads its own data, whatever is mapped", () => {
    const data = { ...SAVED, ...mapped("ten") }
    useWorkflowStore.setState({ nodes: [TEN, workflowNode(VIDEO, "video-to-video", data)], edges: [intoSettings("ten")] })
    expect(renderHook(() => useWiredSettings(VIDEO, "video-to-video", data)).result.current.priced).toBe(data)
  })
})

describe("when the node renders again", () => {
  const change = (id: string, data: Record<string, unknown>) => act(() => {
    useWorkflowStore.setState((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, ...data } } as WorkflowNode) : n)) }))
  })

  it.each([
    ["wired into Settings", [intoSettings("ten")], {}],
    ["mapped", [], mapped("ten")],
  ] as const)("on a new value of a length %s, and on nothing else", (_name, edges, more) => {
    const { view, renders } = settingsOn([TEN, workflowNode("note", "text-prompt", { text: "a fox" })], [...edges], { ...SAVED, ...more })
    const before = renders.count
    change("note", { text: "a hare" })
    act(() => useWorkflowStore.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, position: { x: 9, y: 9 } })) })))
    expect(renders.count).toBe(before)
    change("ten", { seconds: 5 })
    expect(renders.count).toBeGreaterThan(before)
    expect(Number(view().priced.duration)).toBe(5)
  })
})
