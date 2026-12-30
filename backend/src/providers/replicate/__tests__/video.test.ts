import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => {
  const mockCreate = vi.fn()
  const mockWait = vi.fn()
  const mockExtractUrl = vi.fn((v: unknown) => String(v))
  const mockExtractCost = vi.fn().mockReturnValue(0.05)
  return { mockCreate, mockWait, mockExtractUrl, mockExtractCost }
})

vi.mock("../client.js", () => ({
  replicate: {
    predictions: { create: mocks.mockCreate },
    wait: mocks.mockWait,
  },
  extractUrl: mocks.mockExtractUrl,
  extractCost: mocks.mockExtractCost,
  // Faithful stand-in for the real client.ts helper: same create → fire →
  // wait → extractCost envelope, driven by the same low-level mocks so the
  // assertions on mockCreate / mockWait / mockExtractCost still hold.
  runReplicatePrediction: async (opts: {
    version?: string
    model?: string
    input: Record<string, unknown>
    label: string
    reconcileOpts?: { onTaskCreated?: (id: string) => Promise<void> }
    costModelKey?: string
  }) => {
    const createOptions =
      opts.version !== undefined
        ? { version: opts.version, input: opts.input }
        : { model: opts.model, input: opts.input }
    const prediction = await mocks.mockCreate(createOptions)
    if (opts.reconcileOpts?.onTaskCreated) {
      try {
        await opts.reconcileOpts.onTaskCreated(prediction.id)
      } catch {
        /* fireOnTaskCreated swallows */
      }
    }
    const completed = await mocks.mockWait(prediction)
    const cost = mocks.mockExtractCost(completed.metrics, opts.costModelKey)
    return { output: completed.output, cost, predictionId: prediction.id }
  },
}))

import { ReplicateVideoProvider } from "../video.js"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"

let provider: ReplicateVideoProvider

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockCreate.mockResolvedValue({ id: "pred-1" })
  mocks.mockWait.mockResolvedValue({
    output: "https://replicate.example.com/video.mp4",
    metrics: { predict_time: 30 },
  })
  provider = new ReplicateVideoProvider()
})

describe("ReplicateVideoProvider.imageToVideo", () => {
  it("happy path with default model (minimax)", async () => {
    const result = await provider.imageToVideo("https://example.com/image.png", "smooth motion")
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      model: "minimax/video-01",
      input: expect.objectContaining({
        prompt: "smooth motion",
        first_frame_image: "https://example.com/image.png",
        prompt_optimizer: true,
      }),
    }))
    expect(result.url).toBe("https://replicate.example.com/video.mp4")
    expect(result.cost).toBe(0.05)
  })

  it("uses end frame when supported", async () => {
    await provider.imageToVideo("https://start.png", "motion", "kling", undefined, "https://end.png")
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({
        start_image: "https://start.png",
        end_image: "https://end.png",
      }),
    }))
  })

  it("ignores end frame for models that don't support it", async () => {
    await provider.imageToVideo("https://start.png", "motion", "minimax", undefined, "https://end.png")
    const callArgs = mocks.mockCreate.mock.calls[0][0].input
    expect(callArgs.end_image).toBeUndefined()
  })

  it("passes duration parameter", async () => {
    await provider.imageToVideo("https://img.png", "motion", "minimax", 10)
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ length: 10 }),
    }))
  })

  it("clamps duration for veo3.1 to valid values", async () => {
    await provider.imageToVideo("https://img.png", "motion", "veo3.1", 5)
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ duration: 4 }),
    }))
  })

  it("uses default prompt when none provided", async () => {
    await provider.imageToVideo("https://img.png")
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ prompt: "smooth cinematic motion" }),
    }))
  })
})

// The run that comes here by default (KIE's `takesRun`): frames and reference
// images together, priced under an id of its own. An install with a Replicate
// key alone sends every other run here too, at the same settings.
describe("Kling 3 Omni is sent the length, mode and sound its credit identifier names", () => {
  /** USD per second Replicate lists, by mode and sound. */
  const RATE = { standard: { silent: 0.168, audio: 0.224 }, pro: { silent: 0.224, audio: 0.28 } } as const
  const run = async (duration: number | undefined, options?: { resolution?: string; sound?: boolean; generateAudio?: boolean }) => {
    const result = await provider.imageToVideo("https://img.png", "she turns", "kling-3-omni", duration, undefined, { ...options, referenceImageUrls: ["https://coat.png"] })
    const { model, input } = mocks.mockCreate.mock.calls.at(-1)![0] as { model: string; input: { mode: "standard" | "pro"; duration: number; generate_audio: boolean } }
    expect(model).toBe("kwaivgi/kling-v3-omni-video")
    expect(input).toMatchObject({ start_image: "https://img.png", reference_images: ["https://coat.png"] })
    return { result, input }
  }

  it("at every length, resolution and sound setting, a left-out one included; and records Replicate's rate for that render", async () => {
    for (const duration of [undefined, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 30]) {
      for (const resolution of [undefined, "720p", "1080p", "1080P", "480p"]) {
        for (const sound of [undefined, false, true]) {
          for (const generateAudio of [undefined, false, true]) {
            const { result, input } = await run(duration, { resolution, sound, generateAudio })
            const id = buildVideoCreditModelIdentifier("kling-3-omni", duration, { sound, generateAudio }, "image-to-video", undefined, resolution, false, true)
            expect(`kling-3-omni:frame-refs:${input.duration}s:${input.mode === "pro" ? "1080p" : "720p"}${input.generate_audio ? ":audio" : ""}`).toBe(id)
            expect(result.cost, id).toBeCloseTo(RATE[input.mode][input.generate_audio ? "audio" : "silent"] * input.duration, 10)
            expect(result.costBasis).toBe("formula")
          }
        }
      }
    }
  })

  it("its task is saved as a Replicate prediction; another model's under the kind its handler names", async () => {
    const saved: unknown[][] = []
    const onTaskCreated = async (...args: unknown[]) => { saved.push(args) }
    await provider.imageToVideo("https://img.png", "she turns", "kling-3-omni", 5, undefined, undefined, { onTaskCreated })
    await provider.imageToVideo("https://img.png", "she turns", "kling", 5, undefined, undefined, { onTaskCreated })
    expect(saved).toEqual([["pred-1", "replicate-prediction"], ["pred-1"]])
  })

  it("a request with no settings renders 5 s at 720p with sound", async () => {
    expect((await run(undefined)).input).toMatchObject({ mode: "standard", duration: 5, generate_audio: true })
  })
})

describe("ReplicateVideoProvider.textToVideo", () => {
  it("happy path with default model", async () => {
    const result = await provider.textToVideo("a sunset over the ocean")
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      model: "minimax/video-01",
      input: expect.objectContaining({ prompt: "a sunset over the ocean", prompt_optimizer: true }),
    }))
    expect(result.url).toBe("https://replicate.example.com/video.mp4")
  })

  it("uses custom model", async () => {
    await provider.textToVideo("a sunset", "veo3")
    expect(mocks.mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      model: "google/veo-3",
    }))
  })

  it("extracts cost from metrics", async () => {
    mocks.mockExtractCost.mockReturnValueOnce(0.10)
    const result = await provider.textToVideo("test")
    expect(result.cost).toBe(0.10)
  })
})

// ---------------------------------------------------------------------------
// Phase 1C.3 — Method 8: Frame interpolation (stubbed pending hosted provider)
// ---------------------------------------------------------------------------

import { replicateInterpolateFrames } from "../video.js"

describe("replicateInterpolateFrames (Method 8 stub)", () => {
  it("rife always throws provider_not_available", async () => {
    await expect(
      replicateInterpolateFrames({
        keyframeUrls: ["https://kf1.png", "https://kf2.png"],
        timeline: [0, 1],
        model: "rife",
      }),
    ).rejects.toThrow(/provider_not_available:rife/)
  })

  it("topaz-apollo always throws provider_not_available", async () => {
    await expect(
      replicateInterpolateFrames({
        keyframeUrls: ["https://kf1.png", "https://kf2.png"],
        timeline: [0, 1],
        model: "topaz-apollo",
      }),
    ).rejects.toThrow(/provider_not_available:topaz-apollo/)
  })
})

// ---------------------------------------------------------------------------
// Phase 1C.3 — Method 10: Stable Video 3D camera path (stubbed; no Replicate host)
// ---------------------------------------------------------------------------

import { replicateSV3D } from "../video.js"

describe("replicateSV3D (Method 10 stub)", () => {
  it("always throws provider_not_available:stable-video-3d", async () => {
    await expect(
      replicateSV3D({
        imageUrl: "https://seed.png",
        cameraPath: { path_kind: "orbit", parameters: { degrees: 360 } },
      }),
    ).rejects.toThrow(/provider_not_available:stable-video-3d/)
  })
})
