import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  created: [] as Array<{ model: string; input: Record<string, unknown>; check: unknown; opts: unknown }>,
  polls: [] as Array<{ taskId: string; maxAttempts: number | undefined }>,
  pollResult: { resultJson: { resultUrls: ["https://provider.test/out/model.zip"] }, providerMs: 180_000, rawRecordInfo: { creditsConsumed: 51.84 } } as Record<string, unknown>,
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

import { SEED3D_TEXTURE_POLL_ATTEMPTS, runSeed3dTexture, seed3dTextureCostUsd, seed3dTextureInput, type Seed3dTextureRequest } from "../seed3d-texture.js"
import { KIE_CREDIT_USD, SEED3D_TEXTURE_MODEL_KEY, SEED3D_TEXTURE_WIRE_MODEL } from "../models.js"

const MESH = "https://cdn.test/models/job-0.glb"
const FRONT = "https://cdn.test/front.png"
const base: Seed3dTextureRequest = { meshUrl: MESH, images: { front: FRONT }, resolution: "4k", format: "glb" }

/** Every key the model's schema declares for `input` (docs.kie.ai, seed3d-3-0-mesh-to-texture, read 2026-12-27). */
const SCHEMA_KEYS = ["mesh_url", "front_image_url", "back_image_url", "left_image_url", "right_image_url", "top_image_url", "bottom_image_url", "texture_resolution", "preserve_uv", "file_format"]

beforeEach(() => {
  m.created = []
  m.polls = []
  m.failWith = undefined
  m.checked = []
  m.inert = true
  m.pollResult = { resultJson: { resultUrls: ["https://provider.test/out/model.zip"] }, providerMs: 180_000, rawRecordInfo: { creditsConsumed: 51.84 } }
})

describe("seed3dTextureInput (the wire body, allow-listed)", () => {
  it("names the model as the schema names it", () => {
    expect(SEED3D_TEXTURE_WIRE_MODEL).toBe("bytedance/seed3d-3-0-mesh-to-texture")
  })

  it("sends the defaults as the model names them, with both required fields", () => {
    expect(seed3dTextureInput(base)).toEqual({ mesh_url: MESH, front_image_url: FRONT, texture_resolution: "4k", file_format: "glb" })
  })

  it("sends each extra view under its own key, and only the ones given", () => {
    const input = seed3dTextureInput({ ...base, images: { front: FRONT, back: "https://cdn.test/b.png", left: "https://cdn.test/l.png", right: "https://cdn.test/r.png", top: "https://cdn.test/t.png", bottom: "https://cdn.test/u.png" } })
    expect(input).toMatchObject({ back_image_url: "https://cdn.test/b.png", left_image_url: "https://cdn.test/l.png", right_image_url: "https://cdn.test/r.png", top_image_url: "https://cdn.test/t.png", bottom_image_url: "https://cdn.test/u.png" })
    expect(Object.keys(seed3dTextureInput({ ...base, images: { front: FRONT, top: "https://cdn.test/t.png" } })).sort()).toEqual(["file_format", "front_image_url", "mesh_url", "texture_resolution", "top_image_url"])
  })

  it("sends the UV setting only when set, as a boolean", () => {
    expect(seed3dTextureInput(base)).not.toHaveProperty("preserve_uv")
    expect(seed3dTextureInput({ ...base, preserveUv: true }).preserve_uv).toBe(true)
    expect(seed3dTextureInput({ ...base, preserveUv: false }).preserve_uv).toBe(false)
  })

  it("sends every texture size and file format the schema lists", () => {
    for (const resolution of ["4k", "8k"] as const) {
      for (const format of ["glb", "obj", "usd", "usdz", "fbx", "3mf"] as const) {
        expect(seed3dTextureInput({ ...base, resolution, format })).toMatchObject({ texture_resolution: resolution, file_format: format })
      }
    }
  })

  it("never sends a key the schema does not declare, whatever rides on the request", () => {
    const loose = { ...base, preserveUv: true, images: { front: FRONT, back: FRONT, left: FRONT, right: FRONT, top: FRONT, bottom: FRONT }, geometry_quality: "ultra", face_count: 9, geometry_detail: "micro", texture: true, prompt: "a chair", jobId: "j", usageLogId: "u" } as unknown as Seed3dTextureRequest
    const sent = Object.keys(seed3dTextureInput(loose))
    for (const key of sent) expect(SCHEMA_KEYS.includes(key), key).toBe(true)
    // With every field set, the body is exactly the schema's keys.
    expect(sent.sort()).toEqual([...SCHEMA_KEYS].sort())
  })
})

describe("runSeed3dTexture", () => {
  it("creates the task on the model's own name and returns its package link", async () => {
    const result = await runSeed3dTexture(base)
    expect(m.created).toHaveLength(1)
    expect(m.created[0]!.model).toBe(SEED3D_TEXTURE_WIRE_MODEL)
    expect(m.created[0]!.input).toEqual(seed3dTextureInput(base))
    expect(m.created[0]!.opts).toMatchObject({ modelKey: SEED3D_TEXTURE_MODEL_KEY, dimensions: { texture: "4k" } })
    expect(m.polls).toEqual([{ taskId: "task-1", maxAttempts: SEED3D_TEXTURE_POLL_ATTEMPTS }])
    expect(result).toEqual({ taskId: "task-1", packageUrl: "https://provider.test/out/model.zip", kieCredits: 51.84, providerMs: 180_000 })
  })

  it("asks the content check about its photos, never its model file, when one is installed", async () => {
    m.inert = false
    await runSeed3dTexture({ ...base, images: { front: FRONT, back: "https://cdn.test/b.png" } })
    expect(m.checked).toHaveLength(1)
    const send = m.checked[0]!.send as { check: { texts: string[]; images: string[] } }
    expect(send.check.texts).toEqual([])
    expect(send.check.images).toEqual(["front_image_url", "back_image_url", "left_image_url", "right_image_url", "top_image_url", "bottom_image_url"])
    expect(send.check.images).not.toContain("mesh_url")
  })

  it("a moderation refusal is a content refusal in our own words", async () => {
    m.failWith = { code: "400", msg: "The input image or the generated model was flagged by content moderation (for example, a real person). Please try another image." }
    const err = await runSeed3dTexture(base).then(() => undefined, (e: unknown) => e) as Error & { contentPolicy?: boolean }
    expect(err.contentPolicy).toBe(true)
    expect(err.message).toMatch(/flagged by content moderation/)
  })

  it("any other failure is the client's own error", async () => {
    m.failWith = { code: "500", msg: "mesh_url must be a direct link to a GLB file. ZIP archives and other 3D formats are not supported." }
    await expect(runSeed3dTexture(base)).rejects.toThrow(/generic/)
  })

  it("a task that names no package fails, never an empty success", async () => {
    m.pollResult = { resultJson: { resultUrls: [] } }
    await expect(runSeed3dTexture(base)).rejects.toThrow(/returned no model/)
  })
})

describe("the listed figure", () => {
  it("is the texture size's own, an 8K texture above a 4K one", () => {
    expect(seed3dTextureCostUsd("4k")).toBeCloseTo(51.84 * KIE_CREDIT_USD, 10)
    expect(seed3dTextureCostUsd("8k")).toBeCloseTo(77.76 * KIE_CREDIT_USD, 10)
  })
})
