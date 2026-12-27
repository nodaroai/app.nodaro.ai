/**
 * The canvas Run of a VEO video node with a start frame wired beside reference
 * pictures (decided 2026-12-27): the request keeps the frame and the pictures
 * and declares no reference mode, so the server seats the pictures first and
 * the frame after them, named in the prompt as the opening frame — what a
 * direct request and a workflow run of the same wiring send. Declared, the
 * frame would be left out of the run. With no start frame, or on a node set
 * to reference mode itself, the request declares the mode as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

const api = vi.hoisted(() => ({ generateVideo: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  generateVideo: api.generateVideo,
}))
const wired = vi.hoisted(() => ({ inputs: {} as Record<string, unknown> }))
vi.mock("../node-input-resolver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../node-input-resolver")>()),
  resolveNodeInputs: vi.fn(() => wired.inputs),
}))

import type { WorkflowNode } from "@/types/nodes"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { videoRunDeclaresReferenceMode } from "@nodaro/shared/models"
import { executeNode } from "../execute-node"

const START = "https://media.example.test/start.png"
const END = "https://media.example.test/end.png"
const REFS = ["https://media.example.test/r1.png", "https://media.example.test/r2.png", "https://media.example.test/r3.png"]

const ctx = {
  userId: "u1",
  projectId: "p1",
  trackInterval: (i: unknown) => i,
  untrackInterval: (i: unknown) => clearInterval(i as ReturnType<typeof setInterval>),
  save: vi.fn(),
  setIsRunning: vi.fn(),
  isWorkflowStale: () => false,
  isStorageError: () => false,
  setShowStorageExceeded: vi.fn(),
  setStorageExceededData: vi.fn(),
  setShowInsufficientCredits: vi.fn(),
} as never

interface SentRequest { startFrameUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[]; generationType?: string; frameDelivery?: string }

/** Run one video node on VEO 3.1 Lite; resolves with the request its Run sends. */
async function run(type: "image-to-video" | "generate-video", inputs: Record<string, unknown>, data: Record<string, unknown> = {}): Promise<SentRequest> {
  wired.inputs = inputs
  const node = { id: "vid", type, position: { x: 0, y: 0 }, data: { label: "Clip", provider: "veo3_lite", duration: 4, prompt: "a slow push-in", ...data } } as unknown as WorkflowNode
  act(() => useWorkflowStore.setState({ nodes: [node], edges: [] } as never))
  const p = executeNode(useWorkflowStore.getState().nodes[0]!, ctx).catch(() => undefined)
  await vi.advanceTimersByTimeAsync(2_100)
  await p
  expect(api.generateVideo).toHaveBeenCalledTimes(1)
  return api.generateVideo.mock.calls[0]![0] as SentRequest
}

beforeEach(() => {
  vi.useFakeTimers()
  api.generateVideo.mockReset()
  api.generateVideo.mockRejectedValue(new Error("sent-sentinel"))
})
afterEach(() => {
  vi.useRealTimers()
})

describe.each(["image-to-video", "generate-video"] as const)("a VEO %s Run with reference pictures", (type) => {
  it.each([[1], [2], [3]])("a start frame beside %i picture(s) is sent with them, and no mode is declared", async (count) => {
    const refs = REFS.slice(0, count)
    const sent = await run(type, { startFrameUrl: START, referenceImageUrls: refs })
    expect(sent.startFrameUrl).toBe(START)
    expect(sent.referenceImageUrls).toEqual(refs)
    expect(sent.generationType).toBeUndefined()
  })

  it("a start and an end frame beside a picture are all sent, and no mode is declared", async () => {
    const sent = await run(type, { startFrameUrl: START, endFrameUrl: END, referenceImageUrls: REFS.slice(0, 1) })
    expect(sent.startFrameUrl).toBe(START)
    expect(sent.endFrameUrl).toBe(END)
    expect(sent.referenceImageUrls).toEqual(REFS.slice(0, 1))
    expect(sent.generationType).toBeUndefined()
  })

  // Delivery = Reference: the Run sends the frame, the pictures and the
  // setting, and names no mode. The server moves the frame into the pictures
  // and its runner sends them in reference mode (backend
  // veo-frame-beside-references.test.ts sends this same request on).
  it.each([[0], [1], [2]])("Delivery = Reference with a start frame beside %i picture(s) sends the setting and no mode", async (count) => {
    const refs = REFS.slice(0, count)
    const sent = await run(type, { startFrameUrl: START, ...(count > 0 ? { referenceImageUrls: refs } : {}) }, { frameDelivery: "reference" })
    expect(sent.startFrameUrl).toBe(START)
    expect(sent.referenceImageUrls).toEqual(count > 0 ? refs : undefined)
    expect(sent.frameDelivery).toBe("reference")
    expect(sent.generationType).toBeUndefined()
  })

  it("a start frame alone declares no mode", async () => {
    const sent = await run(type, { startFrameUrl: START })
    expect(sent.startFrameUrl).toBe(START)
    expect(sent.generationType).toBeUndefined()
  })

  it("a node set to reference mode itself keeps declaring it, beside a start frame too", async () => {
    const sent = await run(type, { startFrameUrl: START, referenceImageUrls: REFS.slice(0, 2) }, { veoMode: "reference" })
    expect(sent.generationType).toBe("REFERENCE_2_VIDEO")
  })
})

// The editor's Run reads a Generate Video node's own reference mode for every
// wiring (a workflow run of that node reads it beside wired pictures only; see
// backend veo-frame-beside-references.test.ts). Pinned as it is today.
describe("a VEO Generate Video Run on a node set to reference mode", () => {
  it("declares it with a start frame and no pictures, and with both frames and a picture", async () => {
    expect((await run("generate-video", { startFrameUrl: START }, { veoMode: "reference" })).generationType).toBe("REFERENCE_2_VIDEO")
    api.generateVideo.mockClear()
    expect((await run("generate-video", { startFrameUrl: START, endFrameUrl: END, referenceImageUrls: REFS.slice(0, 1) }, { veoMode: "reference" })).generationType).toBe("REFERENCE_2_VIDEO")
  })
})

describe("a VEO Image to Video Run with reference pictures and no start frame", () => {
  it("declares reference mode, as before", async () => {
    const sent = await run("image-to-video", { referenceImageUrls: REFS.slice(0, 2) })
    expect(sent.referenceImageUrls).toEqual(REFS.slice(0, 2))
    expect(sent.generationType).toBe("REFERENCE_2_VIDEO")
  })
})

// A mentioned picture that fills the empty start slot is not a start frame the
// person wired: beside a wired reference picture the Run still declares
// reference mode, so the reference pictures alone are sent (as the workflow
// run of the same node sends them).
describe("a VEO Image to Video Run whose start slot is filled from a mention", () => {
  it("still declares reference mode beside a wired reference picture", async () => {
    wired.inputs = { referenceImageUrls: REFS.slice(0, 1) }
    const character = {
      id: "char-kira", type: "character", position: { x: 0, y: 0 },
      data: {
        label: "kira", characterName: "kira", sourceImageUrl: "https://media.example.test/kira.png", defaultAssetUrl: "https://media.example.test/kira.png",
        canonicalDescription: "young woman, brown eyes", expressions: [{ name: "smile", url: "https://media.example.test/kira-smile.png" }],
        poses: [], motions: [], angles: [], bodyAngles: [], lightingVariations: [],
      },
    } as unknown as WorkflowNode
    const node = { id: "vid", type: "image-to-video", position: { x: 0, y: 0 }, data: { label: "Clip", provider: "veo3_lite", duration: 4, prompt: "@kira:1:smile dances in a forest" } } as unknown as WorkflowNode
    act(() => useWorkflowStore.setState({ nodes: [character, node], edges: [{ id: "e1", source: "char-kira", target: "vid", sourceHandle: null, targetHandle: null }] } as never))
    const p = executeNode(useWorkflowStore.getState().nodes[1]!, ctx).catch(() => undefined)
    await vi.advanceTimersByTimeAsync(2_100)
    await p
    expect(api.generateVideo).toHaveBeenCalledTimes(1)
    const sent = api.generateVideo.mock.calls[0]![0] as SentRequest
    expect(sent.startFrameUrl).toBe("https://media.example.test/kira-smile.png")
    expect(sent.referenceImageUrls).toEqual(REFS.slice(0, 1))
    expect(sent.generationType).toBe("REFERENCE_2_VIDEO")
  })
})

// The Run takes the rule the server's builders take: what it declares for a
// wiring is the shared rule's answer for it.
describe("the Run declares what the shared rule says", () => {
  it.each([
    [true, 0, false], [true, 2, false], [false, 2, false], [true, 2, true], [true, 0, true],
  ] as const)("start frame %s, %i picture(s), node reference mode %s", async (hasStartFrame, count, nodeMode) => {
    const sent = await run(
      "image-to-video",
      { ...(hasStartFrame ? { startFrameUrl: START } : {}), ...(count > 0 ? { referenceImageUrls: REFS.slice(0, count) } : {}) },
      nodeMode ? { veoMode: "reference" } : {},
    )
    const declares = videoRunDeclaresReferenceMode({ hasStartFrame, referenceImageCount: count, asksForReferenceMode: nodeMode })
    expect(sent.generationType).toBe(declares ? "REFERENCE_2_VIDEO" : undefined)
  })
})
