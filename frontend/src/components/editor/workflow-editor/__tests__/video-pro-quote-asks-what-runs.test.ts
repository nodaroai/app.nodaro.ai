/**
 * The price of a Generate Video Pro run is the server's answer to a question,
 * and the question must name the run that is then made. A node's own Run and a
 * workflow's run of the same node are priced apart in one case, a node saved
 * without the segment mode new ones carry.
 *
 * Presses the real Run beside the real question; only the request is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>)
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  generateVideoPro: async (run: Record<string, unknown>) => (sent.push(run), { jobId: "job" }),
}))
vi.mock("../poll-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../poll-job")>()),
  pollJobWithNodeUpdate: async (_nodeId: string, send: () => Promise<unknown>) => (await send(), "https://cdn.example/clip.mp4"),
}))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { parseVideoProQuoteKey, videoProQuoteKey } from "@/lib/video-pro-quote"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import type { GenerateVideoProNodeData, WorkflowEdge } from "@/types/nodes"

import { estimateRunCreditLines, runModelIds } from "../estimate-run-credits"
import { executeNode } from "../execute-node"

const pro = (data: Record<string, unknown>) => workflowNode("v", "generate-video-pro", { prompt: "a fox in the snow", ...data })
const keyOf = (data: object, workflowRun = false, hasOpeningVideo = false) => videoProQuoteKey(data as GenerateVideoProNodeData, hasOpeningVideo, workflowRun)
const asked = (data: object, workflowRun = false) => parseVideoProQuoteKey(keyOf(data, workflowRun))!

/** What the price of a run follows; a setting left out is the one the run then has. */
const LEVERS = ["provider", "resolution", "duration", "segmentMode", "preferredSegmentSec", "segmentDurations", "sourceSegmentDurations", "anchorMode", "contextTailSec", "generateAudio", "planOnly"] as const
const priced = (run: object) => {
  const read = run as Record<string, unknown>
  return { ...Object.fromEntries(LEVERS.map((lever) => [lever, read[lever]])), renderMethod: read.renderMethod ?? "extend", aspectRatio: read.aspectRatio ?? "adaptive" }
}

beforeEach(() => {
  sent.length = 0
})

describe("a node's own Run is asked for as it is sent", () => {
  it.each([
    ["no model saved", { duration: 24 }],
    ["no model saved, on Extend and pinned to its references", { duration: 24, renderMethod: "extend", anchorMode: "reference" }],
    ["a model that extends", { provider: "seedance-2", duration: 24, contextTailSec: 4 }],
    ["the same on Keyframes", { provider: "seedance-2", duration: 24, renderMethod: "keyframes", anchorMode: "start-only" }],
    ["a model that cannot extend, saved on Extend", { provider: "kling-4", duration: 24, aspectRatio: "16:9", renderMethod: "extend", anchorMode: "start-end" }],
    ["a segment mode", { provider: "kling-4", duration: 24, segmentMode: "long", generateAudio: false }],
    ["segment lengths of its own", { provider: "seedance-2-5", duration: 24, resolution: "1080p", segmentDurations: [8, 8, 8] }],
    ["a length another node gives as text", { provider: "veo3_lite", duration: "24 seconds", preferredSegmentSec: 6 }],
  ])("%s", async (_name, data) => {
    const node = pro(data)
    useWorkflowStore.setState({ nodes: [node], edges: [] })
    await executeNode(node, executionContext())
    expect(sent).toHaveLength(1)
    expect(priced(asked(data))).toEqual(priced(sent[0]!))
  })
})

describe("a workflow's run of it is asked for as that run is priced", () => {
  it("no model saved: on the default model, by the method that model runs", () => {
    expect(asked({ duration: 24 }, true)).toMatchObject({ provider: "seedance-2", renderMethod: "extend" })
    // The own Run now names the default model too, and so runs by the same method; it sent keyframes before.
    expect(asked({ duration: 24 })).toMatchObject({ provider: "seedance-2", renderMethod: "extend" })
  })

  it("no segment mode saved: it says whose run it is, for the server to price it so", () => {
    const data = { provider: "kling-4", duration: 24, aspectRatio: "16:9" }
    expect(asked(data, true)).toEqual({ ...asked(data), workflowRun: true })
    expect(asked(data)).not.toHaveProperty("workflowRun")
  })

  it("a model and a segment mode saved, as on every new node: both runs share one price", () => {
    const data = { provider: "kling-4", duration: 24, aspectRatio: "16:9", segmentMode: "long" }
    expect(keyOf(data, true)).toBe(keyOf(data))
  })
})

describe("a total reads the price of the run it is for", () => {
  const data = { provider: "kling-4", duration: 24, resolution: "720p" }
  const node = pro(data)

  it.each([
    ["the node's own Run", "browser", 2000],
    ["a workflow's run", "server", 3000],
  ] as const)("%s", (_name, engine, credits) => {
    const prices: Record<string, number> = { [keyOf(data)]: 2000, [keyOf(data, true)]: 3000, "kling-4": 7 }
    expect(estimateRunCreditLines([node], [node], [], (id) => prices[id], engine)[0]!.credits).toBe(credits)
  })

  it("the prices fetched for a workflow's run name it, on the settings other nodes give it", () => {
    const ten = workflowNode("ten", "duration", { seconds: 10 })
    const clip = workflowNode("clip", "upload-video", { url: "https://cdn.example/clip.mp4" })
    const wires: WorkflowEdge[] = [workflowEdge("ten", "v", { targetHandle: "settings" }), workflowEdge("clip", "v", { sourceHandle: "video", targetHandle: "videoReferences" })]
    const ids = runModelIds([node], [node, ten, clip], wires).map(parseVideoProQuoteKey).filter((run) => run !== undefined)
    expect(ids).toEqual([expect.objectContaining({ provider: "kling-4", duration: 10, hasOpeningVideo: true, workflowRun: true })])
  })
})
