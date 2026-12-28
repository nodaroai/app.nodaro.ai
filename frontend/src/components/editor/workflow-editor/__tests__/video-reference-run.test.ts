/**
 * The canvas Run of Generate Image and Modify Image with a video wired into
 * the Video Reference input (decided 2026-12-23): a run that cannot use it —
 * a model that takes none (on a node set to several, any of them), more than
 * one video, a mask beside it on Modify Image, a video site's page — is
 * refused before anything is sent, with the route's own rule in the interface
 * language. A run that can use it sends the link.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act } from "@testing-library/react"

const sonner = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: sonner.error, info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

const api = vi.hoisted(() => ({ generateImage: vi.fn(), imageToImage: vi.fn(), modifyImage: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  generateImage: api.generateImage,
  imageToImage: api.imageToImage,
  modifyImage: api.modifyImage,
}))
const wired = vi.hoisted(() => ({ inputs: {} as Record<string, unknown> }))
vi.mock("../node-input-resolver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../node-input-resolver")>()),
  resolveNodeInputs: vi.fn(() => wired.inputs),
}))

import type { WorkflowNode } from "@/types/nodes"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { executeNode } from "../execute-node"
import { videoReferenceRunError } from "../node-run-message"
import { imageRunModels } from "@/lib/image-video-reference-text"

const CLIP = "https://media.example.test/clip.mp4"
const PHOTO = "https://media.example.test/photo.png"
/** The photo a Modify Image run edits, kept with the wire it came by. */
const EDITED = { imageUrl: PHOTO, wiredPictures: [{ wireId: "e", sourceId: "photo", targetHandle: "image", url: PHOTO }] }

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

/** Run one node; resolves with the rejection's message, or undefined when it went on to send. */
async function run(type: "generate-image" | "modify-image", data: Record<string, unknown>, inputs: Record<string, unknown>): Promise<string | undefined> {
  wired.inputs = inputs
  const node = { id: "img", type, position: { x: 0, y: 0 }, data: { label: "Still", prompt: "a dancer in the clip's pose", ...data } } as unknown as WorkflowNode
  act(() => useWorkflowStore.setState({ nodes: [node], edges: [] } as never))
  let refused: string | undefined
  const p = executeNode(useWorkflowStore.getState().nodes[0]!, ctx).catch((err: unknown) => {
    refused = err instanceof Error ? err.message : String(err)
  })
  await vi.advanceTimersByTimeAsync(2_100)
  await p
  return refused
}

beforeEach(() => {
  vi.useFakeTimers()
  sonner.error.mockReset()
  for (const fn of Object.values(api)) {
    fn.mockReset()
    fn.mockRejectedValue(new Error("sent-sentinel"))
  }
})
afterEach(() => {
  vi.useRealTimers()
})

describe("Generate Image Run with a wired video", () => {
  it("a model that takes no video is refused before anything is sent, naming it", async () => {
    expect(await run("generate-image", { provider: "nano-banana-2" }, { referenceVideoUrls: [CLIP] })).toBe("The wired video reference cannot be used")
    expect(sonner.error).toHaveBeenCalledWith(
      'Node "Still": Nano Banana 2 takes no video reference; only Nano Banana 3 does. Remove the video or choose Nano Banana 3 — nothing was charged.',
    )
    expect(api.generateImage).not.toHaveBeenCalled()
  })

  it("a node set to several models is refused whole when one takes none", async () => {
    await run("generate-image", { provider: "nano-banana-3", providers: ["nano-banana-3", "nano-banana-2"] }, { referenceVideoUrls: [CLIP] })
    expect(sonner.error.mock.calls[0]![0]).toContain("run Nano Banana 3 alone")
    expect(api.generateImage).not.toHaveBeenCalled()
  })

  it("two videos, or a YouTube page, are refused", async () => {
    await run("generate-image", { provider: "nano-banana-3" }, { referenceVideoUrls: [CLIP, CLIP] })
    expect(sonner.error.mock.calls[0]![0]).toContain("2 videos are wired as a reference; Nano Banana 3 takes 1.")
    await run("generate-image", { provider: "nano-banana-3" }, { referenceVideoUrls: ["https://www.youtube.com/watch?v=abc123def45"] })
    expect(sonner.error.mock.calls[1]![0]).toContain("Put the link in a Video URL node")
    expect(api.generateImage).not.toHaveBeenCalled()
  })

  it("one video on Nano Banana 3 is sent with the run", async () => {
    await run("generate-image", { provider: "nano-banana-3" }, { referenceVideoUrls: [CLIP] })
    expect(sonner.error).not.toHaveBeenCalledWith(expect.stringContaining("video"))
    expect(api.generateImage).toHaveBeenCalled()
    const inpaint = api.generateImage.mock.calls[0]!.at(-1) as { referenceVideoUrls?: readonly string[] } | undefined
    expect(inpaint?.referenceVideoUrls).toEqual([CLIP])
  })
})

describe("Modify Image Run with a wired video", () => {
  it("a mask beside it is refused before anything is sent", async () => {
    await run("modify-image", { provider: "nano-banana-3", maskUrl: "https://media.example.test/mask.png" }, { ...EDITED, referenceVideoUrls: [CLIP] })
    expect(sonner.error).toHaveBeenCalledWith(
      'Node "Still": Nano Banana 3 cannot use a video together with a mask. Remove the mask or the video — nothing was charged.',
    )
    expect(api.imageToImage).not.toHaveBeenCalled()
    expect(api.modifyImage).not.toHaveBeenCalled()
  })

  it("an edit model that takes no video is refused", async () => {
    await run("modify-image", { provider: "gpt-image-2-6-flare-i2i" }, { ...EDITED, referenceVideoUrls: [CLIP] })
    expect(sonner.error.mock.calls[0]![0]).toContain("takes no video reference")
    expect(api.imageToImage).not.toHaveBeenCalled()
    expect(api.modifyImage).not.toHaveBeenCalled()
  })
})

describe("the rule the Run and the input's limit share", () => {
  it("imageRunModels: the models of a node set to several, and the one it runs, once each", () => {
    expect(imageRunModels({ providers: ["nano-banana-3", "nano-banana-2"] }, "nano-banana-3")).toEqual(["nano-banana-3", "nano-banana-2"])
    expect(imageRunModels({ providers: ["nano-banana-2"] }, "nano-banana-3")).toEqual(["nano-banana-3"])
    expect(imageRunModels(undefined, undefined)).toEqual([])
  })

  it("videoReferenceRunError: nothing to say without a video, or for one video on Nano Banana 3", () => {
    expect(videoReferenceRunError("Still", { models: ["nano-banana-2"], videoUrls: undefined })).toBeUndefined()
    expect(videoReferenceRunError("Still", { models: ["nano-banana-3"], videoUrls: [CLIP] })).toBeUndefined()
  })
})
