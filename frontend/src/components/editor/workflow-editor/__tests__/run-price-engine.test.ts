/**
 * A node's own Run is made by the browser. The toolbar's Run, Run selected, Run
 * from here, Run up to here and Continue are made by the server, also when the
 * video is the only node they execute. The two read a Group, a Collect and a
 * pick into a List's column another way, so a run is quoted, and checked against
 * the balance, for the clips of the engine that makes it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const CLIP = 44
const api = vi.hoisted(() => ({ balance: vi.fn(), run: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getUserCredits: api.balance,
  runWorkflow: api.run,
  streamWorkflowExecution: () => () => {},
}))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/hooks/use-auth")>()), getCachedUserId: () => "u1" }))
vi.mock("@/ee/hooks/use-model-credits", () => ({ getCachedCredits: () => CLIP }))
vi.mock("../execute-node", () => ({ executeNode: vi.fn(), rejectAllManualEdits: vi.fn() }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { queryClient } from "@/lib/query-client"
import { executionContext, pollIntervals } from "@/test-utils/typed-mocks-workflow-editor"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

import { executeNode } from "../execute-node"
import { getListFanOutForNode } from "../node-input-resolver"
import { nodeRunCount } from "../node-run-count"
import { confirmRunOrAbort, detachActiveWorkflowStream, handleRun, handleRunSingleNode } from "../run-handlers"
import type { RunConfirmInfo } from "../types"
import { ugcRunCredits, ugcRunFigureNow } from "../ugc-run-estimate"

const node = (id: string, type: string, data: Record<string, unknown> = {}, more: object = {}) =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data }, ...more }) as unknown as WorkflowNode
const wire = (source: string, sourceHandle: string | null, target: string, targetHandle: string, data?: Record<string, unknown>) =>
  ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle, ...(data && { data }) }) as unknown as WorkflowEdge

const video = node("video", "generate-video", { provider: "kling-3.0", prompt: "a fox in the snow" })
const urls = (count: number) => Array.from({ length: count }, (_, i) => `https://cdn.example/${i}.png`)
const uploads = (parentId?: string) => urls(3).map((url, i) => node(`photo${i}`, "upload-image", { url }, parentId ? { parentId } : {}))
const list = (id: string, rows: readonly string[], data: Record<string, unknown> = {}) =>
  node(id, "list", { columns: [{ id: "c1", handleId: "c1", name: "Picture", type: "image-url", ...data }], rows: rows.map((row) => [row]) })
const EACH = { outputMode: "each" }

// The server read these another way (one run of a Group or a Collect, four of the picked list) until both engines read a wire alike.
const CASES = [
  {
    name: "a Group's three pictures on Each",
    nodes: [node("group", "group"), ...uploads("group"), video],
    edges: [wire("group", "out-image", "video", "startFrame", EACH)],
    browser: 3, server: 3,
  },
  {
    name: "a Group's three pictures through a List's column",
    nodes: [node("group", "group"), ...uploads("group"), list("scenes", [""]), video],
    edges: [wire("group", "out-image", "scenes", "c1_in"), wire("scenes", "c1", "video", "startFrame")],
    browser: 3, server: 3,
  },
  {
    name: "a Collect of three pictures on Each",
    nodes: [...uploads(), node("collect", "collect"), video],
    edges: [...[0, 1, 2].map((i) => wire(`photo${i}`, null, "collect", "in")), wire("collect", "out-image", "video", "startFrame", EACH)],
    browser: 3, server: 3,
  },
  {
    name: "one of a List's four pictures picked into another List's column",
    nodes: [list("shots", urls(4)), list("scenes", [""]), video],
    edges: [wire("shots", "c1", "scenes", "c1_in", { outputMode: "item", itemIndex: "2" }), wire("scenes", "c1", "video", "startFrame")],
    browser: 1, server: 1,
  },
] as const

type Case = (typeof CASES)[number]
/** The case's graph on the canvas, where a Group's and a Collect's pictures are read. */
const draw = ({ nodes, edges }: Case) => {
  const graph = { nodes: [...nodes] as WorkflowNode[], edges: [...edges] as WorkflowEdge[] }
  useWorkflowStore.setState({ ...graph, workflowId: "wf-1", isDirty: false, isReadOnly: false })
  return graph
}

beforeEach(() => {
  vi.clearAllMocks()
  api.run.mockResolvedValue({ executionId: "exec-1" })
})
afterEach(() => {
  detachActiveWorkflowStream()
  queryClient.clear()
})

describe.each(CASES)("$name", (example) => {
  const { browser, server } = example

  it("the node's own Run makes as many clips as the browser's lists hold, and its button says so", () => {
    const { nodes, edges } = draw(example)
    expect(getListFanOutForNode(video, nodes, edges)?.items.length ?? 1).toBe(browser)
    expect(nodeRunCount(video, nodes, edges)).toBe(browser)
  })

  it.each([
    ["single", browser],
    ["all", server], ["selected", server], ["from-here", server], ["up-to-here", server], ["continue-failed", server],
  ] as const)("the confirmation of a %s run asks about %i clips", async (trigger, clips) => {
    const { nodes, edges } = draw(example)
    const confirmRun = vi.fn(async (_info: RunConfirmInfo) => true)
    expect(await confirmRunOrAbort(executionContext({ confirmRun }), [video], nodes, edges, trigger, true)).toBe(true)
    expect(confirmRun.mock.calls[0]![0].estimatedCredits).toBe(clips * CLIP)
  })

  it("the toolbar's Run is held to the balance for the clips the server makes", async () => {
    draw(example)
    api.balance.mockResolvedValue({ total: server * CLIP - 1, tier: "free" })
    const ctx = executionContext()
    await handleRun(ctx, "p1", "wf-1", vi.fn(async () => undefined), vi.fn())
    expect(ctx.setInsufficientCreditsData).toHaveBeenCalledWith(expect.objectContaining({ required: server * CLIP }))
    expect(api.run).not.toHaveBeenCalled()
  })

  it("a run button's figure is the server's, the Copilot's card for one node the browser's", () => {
    const { nodes, edges } = draw(example)
    expect(ugcRunCredits([video], nodes, edges, () => CLIP, () => undefined).credits).toBe(server * CLIP)
    expect(ugcRunFigureNow([video], nodes, edges, () => CLIP, "browser").figure.credits).toBe(browser * CLIP)
  })
})

describe("an image node that names two models, with a Provider of a third", () => {
  const image = node("image", "generate-image", { prompt: "a fox", provider: "nano-banana", providers: ["nano-banana", "nano-banana-pro"] })
  const provider = node("provider", "provider", { provider: "seedream" })

  it.each([
    ["not wired: a run on each model it names", [], 2],
    ["wired into its Settings: one run", [wire("provider", "out", "image", "settings")], 1],
    ["wired there through a Teleport pair: one run", [wire("provider", "out", "send", "in"), wire("send", "out", "receive", "in", { teleporter: true }), wire("receive", "out", "image", "settings")], 1],
  ])("%s", async (_name, edges, runs) => {
    vi.mocked(executeNode).mockResolvedValue("https://cdn.example/fox.png")
    useWorkflowStore.setState({ nodes: [provider, node("send", "teleport-send"), node("receive", "teleport-receive"), image], edges, workflowId: "wf-1", isDirty: false, isReadOnly: false })
    const setIsRunning = vi.fn()
    await handleRunSingleNode("image", executionContext(), undefined, vi.fn(async () => undefined), setIsRunning, pollIntervals())
    await vi.waitFor(() => expect(setIsRunning).toHaveBeenLastCalledWith(false))
    expect(executeNode).toHaveBeenCalledTimes(runs)
  })
})
