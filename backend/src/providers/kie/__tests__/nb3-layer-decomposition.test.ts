import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("../client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../client.js")>()
  return {
    createKieTask: vi.fn(),
    pollKieTask: vi.fn(),
    createSanitizedError: (msg: string) => new Error(msg),
    retryOnProviderTaskTimeout: actual.retryOnProviderTaskTimeout,
    createUpstreamFailureError: actual.createUpstreamFailureError,
  }
})
const probe = vi.hoisted(() => ({ size: vi.fn() }))
vi.mock("../../../lib/image-source-size.js", () => ({ probeImageDisplaySize: probe.size }))

import { LAYER_SPLIT_NB3_RESOLUTIONS, LAYER_SPLIT_PROMPT_MAX, layerSplitNb3Resolution } from "@nodaro/render-rules"
import { createKieTask, pollKieTask } from "../client.js"
import { nb3LayersCostUsd } from "../image-cost.js"
import { KIE_CREDIT_USD } from "../models.js"
import {
  FULL_CANVAS_NORMALIZED,
  nb3LayerDecompositionInput,
  nb3LayerDecompositionResultOf,
  nb3ResultUrls,
  parseNb3LayerDecompositionResult,
  runNb3LayerDecomposition,
} from "../nb3-layer-decomposition.js"

/** A finished task: the background (a JPEG behind a .png name) first, then three full-canvas layers. */
const URLS = ["https://kie/bg.png", "https://kie/l1.png", "https://kie/l2.png", "https://kie/l3.png"]
const RESULT = { resultUrls: URLS }

beforeEach(() => {
  vi.clearAllMocks()
  probe.size.mockResolvedValue({ width: 1536, height: 1024 })
})

describe("NB3 layer decomposition — the request", () => {
  it("image and resolution; the prompt only when there is one; nothing else when no layer control is set", () => {
    expect(nb3LayerDecompositionInput({ imageUrl: "https://in.png", resolution: "1K" })).toEqual({ image_url: "https://in.png", resolution: "1K" })
    expect(nb3LayerDecompositionInput({ imageUrl: "https://in.jpg", resolution: "8K", prompt: "the logo" })).toEqual({ image_url: "https://in.jpg", resolution: "8K", prompt: "the logo" })
  })

  it("the layer count and the layer descriptions, each only when set; an empty list is never sent", () => {
    const layers = ["the street behind the window", "the baker", "the tray of croissants"]
    expect(nb3LayerDecompositionInput({ imageUrl: "https://in.png", resolution: "2K", numLayers: 3, layerPrompts: layers })).toEqual({
      image_url: "https://in.png",
      resolution: "2K",
      num_layers: 3,
      layer_prompts: layers,
    })
    expect(nb3LayerDecompositionInput({ imageUrl: "https://in.png", resolution: "1K", layerPrompts: [] })).toEqual({ image_url: "https://in.png", resolution: "1K" })
    expect(nb3LayerDecompositionInput({ imageUrl: "https://in.png", resolution: "1K", numLayers: 5 })).toEqual({ image_url: "https://in.png", resolution: "1K", num_layers: 5 })
  })

  it("never an aspect ratio, even one a caller slips in (decided 2026-12-21: with one, the model returned the background alone)", () => {
    const req = { imageUrl: "https://in.png", resolution: "2K", aspectRatio: "16:9", aspect_ratio: "16:9", numLayers: 3 } as unknown as Parameters<typeof nb3LayerDecompositionInput>[0]
    expect(nb3LayerDecompositionInput(req)).toEqual({ image_url: "https://in.png", resolution: "2K", num_layers: 3 })
  })

  it("the resolution enum: 1K, 2K, 4K, 8K; anything else is 1K, any case is read", () => {
    expect(LAYER_SPLIT_NB3_RESOLUTIONS).toEqual(["1K", "2K", "4K", "8K"])
    expect(layerSplitNb3Resolution("4k")).toBe("4K")
    expect(layerSplitNb3Resolution("1.5K")).toBe("1K")
    expect(layerSplitNb3Resolution(undefined)).toBe("1K")
  })

  it("the prompt limit is 2,000 characters (the shared Split into Layers limit)", () => {
    expect(LAYER_SPLIT_PROMPT_MAX).toBe(2000)
  })

  it("creates the task on the NB3 model and polls it to a parsed result", async () => {
    vi.mocked(createKieTask).mockResolvedValue({ taskId: "t9" } as never)
    vi.mocked(pollKieTask).mockResolvedValue({ resultJson: RESULT, providerMs: 1200, rawRecordInfo: { data: { creditsConsumed: 16 } } } as never)
    const r = await runNb3LayerDecomposition({ imageUrl: "https://in.png", resolution: "2K", prompt: "the fox" })
    expect(vi.mocked(createKieTask).mock.calls[0]![0]).toBe("nano-banana-3-layer-decomposition")
    expect(vi.mocked(createKieTask).mock.calls[0]![1]).toEqual({ image_url: "https://in.png", resolution: "2K", prompt: "the fox" })
    expect(vi.mocked(createKieTask).mock.calls[0]![3]).toMatchObject({ modelKey: "nano-banana-3-layer-decomposition" })
    expect(r).toMatchObject({ taskId: "t9", baseUrl: URLS[0], baseWidth: 1536, baseHeight: 1024, kieCredits: 16, providerMs: 1200 })
    expect(r.layers).toHaveLength(3)
  })

  it("sends the layer controls it is given on the task", async () => {
    vi.mocked(createKieTask).mockResolvedValue({ taskId: "t10" } as never)
    vi.mocked(pollKieTask).mockResolvedValue({ resultJson: RESULT } as never)
    await runNb3LayerDecomposition({ imageUrl: "https://in.png", resolution: "4K", numLayers: 4, layerPrompts: ["bg", "a", "b", "c"] })
    expect(vi.mocked(createKieTask).mock.calls[0]![1]).toEqual({ image_url: "https://in.png", resolution: "4K", num_layers: 4, layer_prompts: ["bg", "a", "b", "c"] })
    expect(vi.mocked(createKieTask).mock.calls[0]![3]).toMatchObject({ dimensions: { resolution: "4K" } })
  })
})

describe("NB3 layer decomposition — the result", () => {
  it("the first url is the background; every other one a layer in list order, covering the whole canvas", () => {
    const r = parseNb3LayerDecompositionResult(RESULT, "t1", { width: 1536, height: 1024 })
    expect(r.baseUrl).toBe(URLS[0])
    expect(r.layers).toEqual([
      { url: URLS[1], zIndex: 1, width: 1536, height: 1024, box: { x1: 0, y1: 0, x2: 1536, y2: 1024 }, boxNormalized: FULL_CANVAS_NORMALIZED },
      { url: URLS[2], zIndex: 2, width: 1536, height: 1024, box: { x1: 0, y1: 0, x2: 1536, y2: 1024 }, boxNormalized: FULL_CANVAS_NORMALIZED },
      { url: URLS[3], zIndex: 3, width: 1536, height: 1024, box: { x1: 0, y1: 0, x2: 1536, y2: 1024 }, boxNormalized: FULL_CANVAS_NORMALIZED },
    ])
    // No name or description: the model returns none.
    expect(r.layers.every((l) => l.name === undefined && l.description === undefined)).toBe(true)
  })

  it("the canvas unknown: each layer keeps the 0–1000 whole-canvas box alone", () => {
    const r = parseNb3LayerDecompositionResult(RESULT, "t1")
    expect(r.baseWidth).toBeUndefined()
    expect(r.layers[0]).toEqual({ url: URLS[1], zIndex: 1, boxNormalized: FULL_CANVAS_NORMALIZED })
  })

  it("resultJson still a JSON string, a repeated url and a non-url are read as the list says", () => {
    expect(nb3ResultUrls(JSON.stringify({ resultUrls: [URLS[0], "nope", URLS[1], URLS[1]] }))).toEqual([URLS[0], URLS[1]])
    expect(nb3ResultUrls("{not json")).toEqual([])
  })

  it("the background alone is a base-only result; no image at all fails", () => {
    expect(parseNb3LayerDecompositionResult({ resultUrls: [URLS[0]] }, "t1").layers).toEqual([])
    expect(() => parseNb3LayerDecompositionResult({ resultUrls: [] }, "t1")).toThrow(/no image/)
    expect(() => parseNb3LayerDecompositionResult("garbage", "t1")).toThrow(/no image/)
  })

  it("the canvas is read from the background's own header (never its extension), fail-open", async () => {
    const r = await nb3LayerDecompositionResultOf({ taskId: "t1", resultJson: RESULT })
    expect(probe.size).toHaveBeenCalledWith(URLS[0])
    expect(r.layers[0]!.box).toEqual({ x1: 0, y1: 0, x2: 1536, y2: 1024 })
    probe.size.mockResolvedValueOnce(undefined)
    const unread = await nb3LayerDecompositionResultOf({ taskId: "t1", resultJson: RESULT })
    expect(unread.layers[0]!.box).toBeUndefined()
    expect(unread.layers[0]!.boxNormalized).toEqual(FULL_CANVAS_NORMALIZED)
  })
})

describe("NB3 layer decomposition — the recorded provider cost", () => {
  it("each returned image at Nano Banana 3's figure for the resolution sent", () => {
    expect(nb3LayersCostUsd("1K", 4)).toBeCloseTo(4 * 4 * KIE_CREDIT_USD)
    expect(nb3LayersCostUsd("2K", 4)).toBeCloseTo(4 * 6 * KIE_CREDIT_USD)
    expect(nb3LayersCostUsd("4K", 10)).toBeCloseTo(10 * 9 * KIE_CREDIT_USD)
    expect(nb3LayersCostUsd("8K", 1)).toBeCloseTo(18 * KIE_CREDIT_USD)
    expect(nb3LayersCostUsd(undefined, 2)).toBeCloseTo(2 * 4 * KIE_CREDIT_USD)
  })
})
