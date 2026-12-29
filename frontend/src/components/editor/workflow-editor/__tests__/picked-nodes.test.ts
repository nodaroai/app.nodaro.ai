/**
 * The node picked in a panel says which of the wires the node's own Run reads; what it
 * reads is that wire's own, by the row of the run. The workflow run's half:
 * backend/src/services/workflow-engine/__tests__/picked-nodes.test.ts.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { SceneNodeType, WorkflowEdge, WorkflowNode } from "@/types/nodes"

import { framesOfRun, resolveNodeInputs } from "../node-input-resolver"

const url = (name: string) => `https://cdn.example.com/${name}`
const picture = (id: string) => workflowNode(id, "upload-image", { url: url(`${id}.png`) })
const sound = (id: string) => workflowNode(id, "upload-audio", { url: url(`${id}.mp3`) })
const pictures = (id: string, ...names: string[]) =>
  workflowNode(id, "list", { columns: [{ id: "c", handleId: "c", name: "c", type: "image-url" }, { id: "w", handleId: "w", name: "w", type: "text" }], rows: names.map((name) => [name && url(name), "words"]) })
const wire = (source: string, targetHandle: string, sourceHandle = "image"): WorkflowEdge => ({ ...workflowEdge(source, "run", { sourceHandle, targetHandle }), id: `${source}-${targetHandle}` })
const run = (type: SceneNodeType, data: Record<string, unknown> = {}) => workflowNode("run", type, data)
const read = (node: WorkflowNode, others: WorkflowNode[], edges: WorkflowEdge[], row?: number, driving: string[] = []) => resolveNodeInputs(node, [...others, node], edges, row, driving)

describe.each(["lip-sync", "speech-to-video"] as const)("the picture picked on %s", (type) => {
  const both = [wire("a", "image"), wire("b", "image")]

  it("is the one its own wire brings, whichever was drawn last", () => {
    expect(read(run(type, { selectedImageNodeId: "a" }), [picture("a"), picture("b")], both).imageUrl).toBe(url("a.png"))
    expect(read(run(type, { selectedImageNodeId: "b" }), [picture("a"), picture("b")], both).imageUrl).toBe(url("b.png"))
    expect(read(run(type), [picture("a"), picture("b")], both).imageUrl).toBe(url("b.png"))
  })
  it("is the row of a picked List, and nothing where that row is empty", () => {
    const L = pictures("L", "1.png", "", "3.png")
    const made = (row: number) => read(run(type, { selectedImageNodeId: "L" }), [L], [wire("L", "image", "c")], row, ["L-image"]).imageUrl
    expect([0, 1, 2].map(made)).toEqual([url("1.png"), undefined, url("3.png")])
  })
  it("fills the input when it is not wired and nothing else is, and never takes the place of a wire", () => {
    const node = run(type, { selectedImageNodeId: "a" })
    expect(read(node, [picture("a")], []).imageUrl).toBe(url("a.png"))
    expect(read(node, [picture("a"), picture("b")], [wire("b", "image")]).imageUrl).toBe(url("b.png"))
  })
  it("is read through a Teleport put between the two", () => {
    const pair = [workflowNode("s", "teleport-send"), workflowNode("r", "teleport-receive")]
    const edges = [{ ...workflowEdge("a", "s", { sourceHandle: "image", targetHandle: "in" }), id: "a-s" }, { ...workflowEdge("s", "r", { sourceHandle: "out", targetHandle: "in" }), id: "s-r", data: { teleporter: true } }, wire("r", "image", "out"), wire("b", "image")] as WorkflowEdge[]
    const taken = (picked: string) => read(run(type, { selectedImageNodeId: picked }), [picture("a"), picture("b"), ...pair], edges).imageUrl
    expect([taken("a"), taken("r"), taken("b")]).toEqual([url("a.png"), url("a.png"), url("b.png")])
  })
})

it("a picked node counts where an earlier wire already brought the same file", () => {
  const same = workflowNode("b", "upload-image", { url: url("a.png") })
  const edges = [wire("a", "image"), wire("b", "image"), wire("c", "image")]
  expect(read(run("lip-sync", { selectedImageNodeId: "b" }), [picture("a"), same, picture("c")], edges).imageUrl).toBe(url("a.png"))
})

describe.each(["lip-sync", "speech-to-video", "ai-avatar"] as const)("the sound picked on %s", (type) => {
  const both = [wire("a", "audio", "audio"), wire("b", "audio", "audio")]
  it("is the wired one that is picked, else the last wired, else the picked one", () => {
    const played = (picked: string | undefined, edges: WorkflowEdge[]) => read(run(type, { selectedAudioNodeId: picked }), [sound("a"), sound("b")], edges).audioUrl
    expect(played("a", both)).toBe(url("a.mp3"))
    expect(played(undefined, both)).toBe(url("b.mp3"))
    expect(played("a", [both[1]!])).toBe(url("b.mp3"))
    expect(played("a", [])).toBe(url("a.mp3"))
  })
})

describe("the first frame picked on Generate Video", () => {
  const node = run("generate-video", { selectedStartFrameNodeId: "a" })
  it("comes after the Start Frame wire and ahead of a picture on an input that names no place", () => {
    const start = read(node, [picture("a"), picture("b")], [wire("b", "startFrame")])
    expect(start.startFrameUrl).toBe(url("b.png"))
    expect(start.imageUrl).toBeUndefined()
    expect(framesOfRun(node, start, "kling-turbo").startFrameUrl).toBe(url("b.png"))
    expect(read(node, [picture("a"), picture("b")], [wire("b", "in")]).imageUrl).toBe(url("a.png"))
  })
  it("a List picked there keeps the row of the run", () => {
    const L = pictures("L", "1.png", "2.png")
    expect(read(run("generate-video", { selectedStartFrameNodeId: "L" }), [L], [wire("L", "in", "c")], 1, ["L-in"]).imageUrl).toBe(url("2.png"))
  })
})
