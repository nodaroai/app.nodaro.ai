/**
 * Where the server prices a video node's Run itself (`seedanceRefQuoteKeyFor`:
 * the Seedance 2 family and every model a deployment can switch to its other
 * route), the question must be the request the Run then sends. A length stored
 * as text ("10") or longer than the model makes, a size spelled another way,
 * the HDR setting and the older name of the sound switch were each read by the
 * Run and not by the question: the node then showed no price, or one the Run
 * was not charged.
 *
 * Presses the real Run beside the real question; only the store and the
 * request are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const sentFromPicture = vi.fn()
const sentFromText = vi.fn()
let mockNodes: WorkflowNode[] = []
let mockEdges: WorkflowEdge[] = []

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({ updateNodeData: vi.fn(), nodes: mockNodes, edges: mockEdges, characterDefinitions: [], userPromptTemplates: {}, flowPromptTemplates: {} }),
  },
}))
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))
vi.mock("../node-executors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../node-executors")>()),
  runVideoGeneration: (...args: unknown[]) => sentFromPicture(...args),
  runTextToVideoGeneration: (...args: unknown[]) => sentFromText(...args),
}))

import { isRoutableVideoModel } from "@nodaro/render-rules"
import { isAutoVideoDuration, normalizeVideoRequestParams, videoRunLevers } from "@nodaro/shared/model-catalog"
import { getVideoAudioCapability, isSeedance2Provider, isSeedanceVideoEditProvider, VIDEO_GEN_PROVIDERS, videoAudioIntent, videoTakesHdr } from "@nodaro/shared/models"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { nodeOf, workflowNode } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import { parseSeedanceRefQuoteKey, seedanceRefQuoteKeyFor } from "@/lib/seedance-ref-quote"
import { executeNode } from "../execute-node"

type Levers = { provider?: unknown; duration?: unknown; resolution?: unknown; dynamicRange?: unknown; sound?: unknown; generateAudio?: unknown }
type From = "picture" | "text"

const ASKED = VIDEO_GEN_PROVIDERS.filter((id) => isSeedance2Provider(id) || isRoutableVideoModel(id))
const EDITED = VIDEO_GEN_PROVIDERS.filter((id) => isSeedanceVideoEditProvider(id) && isRoutableVideoModel(id))
const leversOf = ({ provider, duration, resolution, dynamicRange, sound, generateAudio }: Levers): Levers => ({ provider, duration, resolution, dynamicRange, sound, generateAudio })

/** Presses Run on one node: what it sent, what the price was asked for, and the sound its prompt-free fallback was asked with. */
async function run(node: WorkflowNode, from: From | "clip"): Promise<{ sent: Levers; asked: Levers; fallbackSound: unknown }> {
  mockNodes = [node]
  mockEdges = []
  if (from === "picture") {
    mockNodes.push(nodeOf("start", "upload-image", { label: "start", url: "https://cdn.example/start.png" }))
    mockEdges.push({ id: "start->v", source: "start", target: "v", sourceHandle: null, targetHandle: "startFrame" })
  } else if (from === "clip") {
    mockNodes.push(nodeOf("clip", "upload-video", { label: "clip", url: "https://cdn.example/clip.mp4" }))
    mockEdges.push({ id: "clip->v", source: "clip", target: "v", sourceHandle: "video", targetHandle: "video" })
  }
  sentFromPicture.mockClear()
  sentFromText.mockClear()
  await executeNode(node, executionContext())
  const question = parseSeedanceRefQuoteKey(seedanceRefQuoteKeyFor(node, mockNodes, mockEdges) ?? "")
  const asked = leversOf(question?.runQuote?.params ?? {})
  const fallbackSound = question?.generateAudio
  if (from !== "picture") {
    const [, , , provider, options] = sentFromText.mock.calls[0] as [unknown, unknown, unknown, string, Levers]
    return { sent: leversOf({ ...options, provider }), asked, fallbackSound }
  }
  const args = sentFromPicture.mock.calls[0] as unknown[]
  const more = args[24] as Levers
  return { sent: { provider: args[5], generateAudio: args[6], duration: args[7], sound: args[10], resolution: args[17], dynamicRange: more.dynamicRange }, asked, fallbackSound }
}
const video = (provider: string, data: Record<string, unknown> = {}) =>
  workflowNode("v", "generate-video", { label: "Video", prompt: "she walks to the window", provider, ...data })

beforeEach(() => {
  sentFromPicture.mockReset().mockResolvedValue(undefined)
  sentFromText.mockReset().mockResolvedValue(undefined)
})

describe("the price of a Generate Video node's Run is asked at what the Run sends", () => {
  it.each(ASKED)("%s: whatever its length is stored as", async (provider) => {
    const lengths = videoRunLevers(provider).durations ?? []
    for (const from of ["picture", "text"] as const) {
      for (const duration of ["10", 5.5, 0, 99, "10s", "Auto", null, undefined, lengths.at(-1)]) {
        const { sent, asked } = await run(video(provider, { duration }), from)
        expect(asked.duration, `${from}, stored ${JSON.stringify(duration)}`).toBe(sent.duration)
        if (asked.duration !== undefined) expect(lengths.includes(asked.duration as number) || isAutoVideoDuration(asked.duration as number)).toBe(true)
      }
    }
  })

  it.each([
    ["seedance-2-5", "10", 10],
    ["seedance-2-5", 99, 30],
    ["kling-4", 99, 30],
    ["minimax-h3", "10", 10],
    ["grok-imagine-video-1.5", 0, 8],
  ])("%s stored at %j is asked at %d seconds", async (provider, duration, seconds) => {
    expect((await run(video(provider, { duration }), "text")).asked.duration).toBe(seconds)
  })

  it.each(ASKED.filter(videoTakesHdr))("%s: HDR, whose add-on the Run holds beside the clip", async (provider) => {
    for (const from of ["picture", "text"] as const) {
      const hdr = await run(video(provider, { duration: 5, resolution: "4k", dynamicRange: "hdr" }), from)
      expect(hdr.sent.dynamicRange).toBe("hdr")
      expect(hdr.asked.dynamicRange).toBe("hdr")
      expect((await run(video(provider, { duration: 5, resolution: "4k", dynamicRange: "sdr" }), from)).asked.dynamicRange).toBeUndefined()
    }
  })

  it("HDR left by another model is no part of the question", async () => {
    const { sent, asked } = await run(video("seedance-2-5", { duration: 5, dynamicRange: "hdr" }), "text")
    expect([sent.dynamicRange, asked.dynamicRange]).toEqual([undefined, undefined])
  })

  it.each([
    [{ sound: false }],
    [{ kling3Sound: false }],
    [{ kling3Sound: false, sound: true }],
    [{ generateAudio: false }],
    [{ generateAudio: true, kling3Sound: false }],
  ])("the sound, under each name it was stored: %j", async (stored) => {
    for (const from of ["picture", "text"] as const) {
      const { sent, asked } = await run(video("kling-4-5-preview", { duration: 5, ...stored }), from)
      expect({ sound: asked.sound, generateAudio: asked.generateAudio }).toEqual({ sound: sent.sound, generateAudio: sent.generateAudio })
    }
  })
})

describe("the prompt-free estimate, asked where the run's own question fails, names the sound the Run has", () => {
  const STORED = [{}, { sound: true }, { sound: false }, { kling3Sound: false }, { generateAudio: false }, { generateAudio: true, sound: false }, { generateAudio: false, sound: true }]
  it.each(ASKED.filter((id) => isRoutableVideoModel(id) && getVideoAudioCapability(id).field))("%s", async (provider) => {
    for (const from of ["picture", "text"] as const) {
      for (const stored of STORED) {
        const { sent, fallbackSound } = await run(video(provider, { duration: 5, ...stored }), from)
        const asks = videoAudioIntent(provider, { sound: sent.sound as boolean | undefined, generateAudio: sent.generateAudio as boolean | undefined })
        expect(fallbackSound ?? true, `${from}, ${JSON.stringify(stored)}`).toBe(asks ?? true)
      }
    }
  })
})

describe("the price of a Video to Video edit's Run is asked at the size the Run renders", () => {
  it.each(EDITED)("%s: however its size is spelled", async (provider) => {
    for (const v2vResolution of ["720P", "1080P", "480P", "720p", "2k", undefined]) {
      for (const draft of [undefined, true]) {
        const { sent, asked } = await run(workflowNode("v", "video-to-video", { label: "Edit", prompt: "make it snow", provider, v2vResolution, draft }), "clip")
        if (asked.provider === undefined) continue // An edit its route does not take: asked at its own price, below.
        const rendered = normalizeVideoRequestParams(provider, { resolution: sent.resolution as string, draft }).resolution
        expect(asked.resolution, `${v2vResolution}, draft ${draft}`).toBe(rendered)
      }
    }
  })
})
