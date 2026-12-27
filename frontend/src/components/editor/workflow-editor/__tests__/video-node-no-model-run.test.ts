/**
 * The editor's Run of a video node that stores no model (written by an agent or
 * imported; a node added on the canvas stores one). The node shows, and is
 * quoted at, the platform's default model at its paired length and 480p, so its
 * Run sends exactly that. Left out of the request, each is the server's own
 * choice instead: 720p, and 8 s once a model is named without a length, a clip
 * the node does not show and one free credits do not cover.
 *
 * Runs the real input resolver and the real estimate; only the store and the
 * request are stubbed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mockRunVideoGeneration = vi.fn()
const mockRunTextToVideoGeneration = vi.fn()
let mockNodes: WorkflowNode[] = []
let mockEdges: WorkflowEdge[] = []

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({
      updateNodeData: vi.fn(),
      nodes: mockNodes,
      edges: mockEdges,
      characterDefinitions: [],
      userPromptTemplates: {},
      flowPromptTemplates: {},
    }),
  },
}))
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))
vi.mock("../node-executors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../node-executors")>()),
  runVideoGeneration: (...args: unknown[]) => mockRunVideoGeneration(...args),
  runTextToVideoGeneration: (...args: unknown[]) => mockRunTextToVideoGeneration(...args),
}))

import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { applyDefaultVideoSelection } from "@nodaro/shared/models"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { nodeOf, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import { getModelIdentifier } from "../../config-panels/helpers"
import { executeNode } from "../execute-node"

type VideoNodeType = "generate-video" | "image-to-video" | "text-to-video"
interface Sent { provider?: string; duration?: number; aspectRatio?: string; resolution?: string }

/** Presses Run on one node, from a picture or from its prompt alone: what was sent, and the id the node is quoted at. */
async function run(type: VideoNodeType, from: "image" | "text", data: Record<string, unknown> = {}): Promise<{ sent: Sent; quoted: string }> {
  const node = workflowNode("v", type, { label: "Video", prompt: "she walks to the window", ...data })
  mockNodes = [node]
  mockEdges = []
  if (from === "image") {
    mockNodes.push(nodeOf("start", "upload-image", { label: "start", url: "https://cdn.example/start.png" }))
    mockEdges.push({ id: "start->v", source: "start", target: "v", sourceHandle: null, targetHandle: "startFrame" })
  }
  await executeNode(node, executionContext())
  const quoted = getModelIdentifier(node, mockEdges, mockNodes)
  if (from === "text") {
    expect(mockRunVideoGeneration).not.toHaveBeenCalled()
    const [, , , provider, options] = mockRunTextToVideoGeneration.mock.calls[0] as [string, string, unknown, string | undefined, Omit<Sent, "provider">]
    return { sent: { provider, duration: options.duration, aspectRatio: options.aspectRatio, resolution: options.resolution }, quoted }
  }
  expect(mockRunTextToVideoGeneration).not.toHaveBeenCalled()
  const args = mockRunVideoGeneration.mock.calls[0] as unknown[]
  return {
    sent: { provider: args[5] as string | undefined, duration: args[7] as number | undefined, aspectRatio: args[11] as string | undefined, resolution: args[17] as string | undefined },
    quoted,
  }
}

/** The id the server prices a request on: what the request leaves out is the server's own default. */
const chargedId = (sent: Sent) => {
  const { provider, duration } = applyDefaultVideoSelection(sent)
  return buildVideoCreditModelIdentifier(provider, duration, undefined, "image-to-video", undefined, sent.resolution, false)
}

const LANES: ReadonlyArray<[VideoNodeType, "image" | "text"]> = [
  ["generate-video", "image"],
  ["generate-video", "text"],
  ["image-to-video", "image"],
  ["text-to-video", "text"],
]

beforeEach(() => {
  vi.clearAllMocks()
  mockRunVideoGeneration.mockResolvedValue(undefined)
  mockRunTextToVideoGeneration.mockResolvedValue(undefined)
})

describe("the Run of a video node that stores no model sends what the node shows", () => {
  it.each(LANES)("%s from %s: the default model at 4 s and 480p, the clip it is quoted at", async (type, from) => {
    const { sent, quoted } = await run(type, from)
    expect(sent).toEqual({ provider: "seedance-2-fast", duration: 4, aspectRatio: "adaptive", resolution: "480p" })
    expect(quoted).toBe("seedance-2-fast:4s:480p")
    expect(chargedId(sent)).toBe(quoted)
  })

  it.each(LANES)("%s from %s: a length and a size the node stores are kept", async (type, from) => {
    const { sent, quoted } = await run(type, from, { duration: 6, resolution: "720p", aspectRatio: "9:16" })
    expect(sent).toEqual({ provider: "seedance-2-fast", duration: 6, aspectRatio: "9:16", resolution: "720p" })
    expect(chargedId(sent)).toBe(quoted)
  })

  it.each(LANES)("%s from %s: a stored model with no length keeps its own, as it is quoted", async (type, from) => {
    const { sent, quoted } = await run(type, from, { provider: "seedance-2" })
    expect(sent).toEqual({ provider: "seedance-2", duration: undefined, aspectRatio: "adaptive", resolution: "480p" })
    expect(quoted).toBe("seedance-2:8s:480p")
    expect(chargedId(sent)).toBe(quoted)
  })
})
