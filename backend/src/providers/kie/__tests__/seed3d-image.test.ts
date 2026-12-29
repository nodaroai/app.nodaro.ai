import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  created: [] as Array<{ model: string; input: Record<string, unknown>; check: unknown; opts: unknown }>,
  polls: [] as Array<{ taskId: string; maxAttempts: number | undefined }>,
  pollResult: { resultJson: { resultUrls: ["https://provider.test/out/model.zip"] }, providerMs: 180_000, rawRecordInfo: { creditsConsumed: 90.72 } } as Record<string, unknown>,
  failWith: undefined as undefined | { code: string; msg: string },
  checked: [] as Array<{ input: Record<string, unknown>; send: unknown }>,
  inert: true,
}))

vi.mock("../client.js", () => ({
  createKieTask: vi.fn(async (model: string, input: Record<string, unknown>, check: unknown, opts: unknown) => {
    m.created.push({ model, input, check, opts })
    return { taskId: "task-1" }
  }),
  pollKieTask: vi.fn(async (taskId: string, maxAttempts: number | undefined, _onProgress: unknown, opts?: { onFail?: (code: string, msg: string) => Error | undefined }) => {
    m.polls.push({ taskId, maxAttempts })
    if (m.failWith) {
      const typed = opts?.onFail?.(m.failWith.code, m.failWith.msg)
      throw typed ?? new Error(`generic: ${m.failWith.msg}`)
    }
    return m.pollResult
  }),
  retryOnProviderTaskTimeout: vi.fn(async (_label: string, run: () => Promise<unknown>) => run()),
  createSanitizedError: (message: string, context: string) => new Error(`${context} failed: ${message}`),
  createUpstreamFailureError: (internal: string, context: string, options: Record<string, unknown>) =>
    Object.assign(new Error(String(options.userMessage ?? internal)), { context, isUpstreamFailure: true, ...options }),
}))
vi.mock("../../../lib/content-check-send.js", () => ({
  kieSendInert: () => m.inert,
  checkKieSend: vi.fn(async (input: Record<string, unknown>, send: unknown) => {
    m.checked.push({ input, send })
    return input
  }),
  sendJobIdOf: () => null,
}))
vi.mock("../../../lib/reconcile/fire-on-task-created.js", () => ({ fireOnTaskCreated: vi.fn(async () => {}) }))
vi.mock("../image-cost.js", () => ({ kieTaskCreditsConsumed: (raw: { creditsConsumed?: number } | undefined) => raw?.creditsConsumed }))

import {
  SEED3D_IMAGE_POLL_ATTEMPTS,
  runSeed3dImage,
  seed3dImageCostUsd,
  seed3dImageInput,
  seed3dImageResultOf,
  type Seed3dImageRequest,
} from "../seed3d-image.js"
import { SEED3D_IMAGE_MODEL_KEY, SEED3D_IMAGE_WIRE_MODEL } from "../models.js"

const FRONT = "https://cdn.test/front.png"
const base: Seed3dImageRequest = { images: { front: FRONT }, quality: "medium", texture: "4k", format: "glb" }

beforeEach(() => {
  m.created = []
  m.polls = []
  m.failWith = undefined
  m.checked = []
  m.inert = true
  m.pollResult = { resultJson: { resultUrls: ["https://provider.test/out/model.zip"] }, providerMs: 180_000, rawRecordInfo: { creditsConsumed: 90.72 } }
})

describe("seed3dImageInput (the wire body, allow-listed)", () => {
  it("sends the defaults as the model names them", () => {
    expect(seed3dImageInput(base)).toEqual({
      front_image_url: FRONT,
      geometry_quality: "medium",
      texture: true,
      texture_resolution: "4k",
      file_format: "glb",
    })
  })

  it("sends each extra view under its own key, and only the ones given", () => {
    const input = seed3dImageInput({ ...base, images: { front: FRONT, back: "https://cdn.test/b.png", left: "https://cdn.test/l.png", right: "https://cdn.test/r.png", top: "https://cdn.test/t.png", bottom: "https://cdn.test/u.png" } })
    expect(input).toMatchObject({
      front_image_url: FRONT,
      back_image_url: "https://cdn.test/b.png",
      left_image_url: "https://cdn.test/l.png",
      right_image_url: "https://cdn.test/r.png",
      top_image_url: "https://cdn.test/t.png",
      bottom_image_url: "https://cdn.test/u.png",
    })
    expect(Object.keys(seed3dImageInput({ ...base, images: { front: FRONT, top: "https://cdn.test/t.png" } })).sort()).toEqual(["file_format", "front_image_url", "geometry_quality", "texture", "texture_resolution", "top_image_url"])
  })

  it("turns the three-way texture choice into the model's two fields: none sends no resolution", () => {
    expect(seed3dImageInput({ ...base, texture: "none" })).toEqual({ front_image_url: FRONT, geometry_quality: "medium", texture: false, file_format: "glb" })
    expect(seed3dImageInput({ ...base, texture: "8k" })).toMatchObject({ texture: true, texture_resolution: "8k" })
  })

  it("sends a face count and a geometry detail only when set", () => {
    expect(seed3dImageInput({ ...base, quality: "high", faceCount: 250_000, geometryDetail: "smooth" })).toMatchObject({ geometry_quality: "high", face_count: 250_000, geometry_detail: "smooth" })
    expect(seed3dImageInput(base)).not.toHaveProperty("face_count")
    expect(seed3dImageInput(base)).not.toHaveProperty("geometry_detail")
  })

  it("never sends a key the model does not take, whatever rides on the request", () => {
    const loose = { ...base, mesh_url: "https://x.test/m.glb", preserve_uv: true, prompt: "a chair", jobId: "j", usageLogId: "u" } as unknown as Seed3dImageRequest
    const allowed = new Set(["front_image_url", "back_image_url", "left_image_url", "right_image_url", "top_image_url", "bottom_image_url", "geometry_quality", "face_count", "geometry_detail", "texture", "texture_resolution", "file_format"])
    for (const key of Object.keys(seed3dImageInput(loose))) expect(allowed.has(key), key).toBe(true)
  })
})

describe("runSeed3dImage", () => {
  it("creates the task on the model's own name and returns its package link", async () => {
    const result = await runSeed3dImage(base)
    expect(m.created).toHaveLength(1)
    expect(m.created[0]!.model).toBe(SEED3D_IMAGE_WIRE_MODEL)
    expect(m.created[0]!.input).toEqual(seed3dImageInput(base))
    expect(m.created[0]!.opts).toMatchObject({ modelKey: SEED3D_IMAGE_MODEL_KEY })
    expect(result).toEqual({ taskId: "task-1", packageUrl: "https://provider.test/out/model.zip", kieCredits: 90.72, providerMs: 180_000 })
  })

  it("waits longer for an ultra model than for any other", async () => {
    await runSeed3dImage(base)
    await runSeed3dImage({ ...base, quality: "ultra" })
    expect(m.polls.map((p) => p.maxAttempts)).toEqual([SEED3D_IMAGE_POLL_ATTEMPTS.standard, SEED3D_IMAGE_POLL_ATTEMPTS.ultra])
    expect(SEED3D_IMAGE_POLL_ATTEMPTS.ultra).toBeGreaterThan(SEED3D_IMAGE_POLL_ATTEMPTS.standard)
  })

  it("asks the content check about the photos, once, when one is installed", async () => {
    m.inert = false
    await runSeed3dImage({ ...base, images: { front: FRONT, back: "https://cdn.test/b.png" } })
    expect(m.checked).toHaveLength(1)
    expect(m.checked[0]!.send).toEqual({ check: { texts: [], images: ["front_image_url", "back_image_url", "left_image_url", "right_image_url", "top_image_url", "bottom_image_url"] } })
  })

  it("turns the model's moderation refusal into a content refusal with a sentence about the photos", async () => {
    m.failWith = { code: "501", msg: "The input image or the generated model was flagged by content moderation (for example, a real person, or copyrighted or sensitive content). Please try another image." }
    const err = await runSeed3dImage(base).catch((e: unknown) => e) as Error & Record<string, unknown>
    expect(err.contentPolicy).toBe(true)
    expect(err.contentPolicyClass).toBe("safety")
    expect(err.isUpstreamFailure).toBe(true)
    expect(err.message).toBe("The photos or the 3D model made from them were flagged by content moderation (for example a real person, or copyrighted or sensitive content). Try other photos.")
    expect(err.message).not.toMatch(/prompt/i)
  })

  it("leaves every other failure to the client's own error", async () => {
    m.failWith = { code: "500", msg: "Service is busy, please try again later." }
    const err = await runSeed3dImage(base).catch((e: unknown) => e) as Error
    expect(err.message).toBe("generic: Service is busy, please try again later.")
  })
})

describe("seed3dImageResultOf", () => {
  it("reads the package link off a finished task, as the worker's poll and a recovery both hand it", () => {
    expect(seed3dImageResultOf({ taskId: "t", resultJson: { resultUrls: ["https://provider.test/a.zip"] } })).toEqual({ taskId: "t", packageUrl: "https://provider.test/a.zip" })
    expect(seed3dImageResultOf({ taskId: "t", resultJson: JSON.stringify({ resultUrls: ["https://provider.test/a.zip"] }), kieCredits: 30.24 })).toEqual({ taskId: "t", packageUrl: "https://provider.test/a.zip", kieCredits: 30.24 })
  })

  it("fails a finished task that names no package (never an empty success)", () => {
    expect(() => seed3dImageResultOf({ taskId: "t", resultJson: { resultUrls: [] } })).toThrow(/returned no model/)
    expect(() => seed3dImageResultOf({ taskId: "t", resultJson: null })).toThrow(/returned no model/)
  })
})

describe("seed3dImageCostUsd", () => {
  it("has a figure for every quality and texture, rising with both", () => {
    const qualities = ["low", "medium", "high", "xhigh", "ultra"] as const
    const textures = ["none", "4k", "8k"] as const
    for (const t of textures) {
      const row = qualities.map((q) => seed3dImageCostUsd(q, t))
      expect(row.every((v) => v > 0)).toBe(true)
      expect([...row].sort((a, b) => a - b)).toEqual(row)
    }
    for (const q of qualities) {
      const col = textures.map((t) => seed3dImageCostUsd(q, t))
      expect([...col].sort((a, b) => a - b)).toEqual(col)
    }
  })
})
