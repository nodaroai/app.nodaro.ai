// @test-reads-none reads only the temporary files the store writes while it runs
/**
 * Texture a Mesh's one delivery (recover.ts `deliverTextureAMesh`), which the
 * worker and the reconcile both run: the provider's package handed to the
 * platform's completion as a 3D model job in the format the run asked for —
 * the same result kind and the same store as a model made from photos — with
 * the task's own bill as the recorded provider cost (else the listed figure of
 * the run's texture size). The hold is committed as it stands.
 *
 * The second half hands that delivery's package to the real store
 * (lib/model3d-store.ts) with crafted packages: a textured model is kept as
 * the file or the rebuilt package its format documents, and a package that is
 * not one is refused for good.
 */
import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { describe, it, expect, vi, beforeEach } from "vitest"
import { buildZip, type ZipFixtureEntry } from "@/lib/__tests__/zip-fixture.js"

const m = vi.hoisted(() => ({
  finalize: vi.fn(async (_input: Record<string, unknown>): Promise<unknown> => ({ ok: true })),
  body: Buffer.alloc(0) as Buffer,
  uploads: [] as Array<{ bytes: Buffer; jobId: string; format: string; userId: string | undefined }>,
}))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))
vi.mock("@/lib/safe-fetch-bytes.js", () => ({
  PublicDownloadTooLargeError: class PublicDownloadTooLargeError extends Error {},
  boundedPublicChunks: async function* () {
    for (let at = 0; at < m.body.length; at += 1000) yield m.body.subarray(at, at + 1000)
  },
}))
vi.mock("@/lib/storage.js", () => ({
  uploadModelFileToR2: async (filePath: string, jobId: string, format: string, userId?: string) => {
    m.uploads.push({ bytes: await readFile(filePath), jobId, format, userId })
    return `https://cdn.test/models/${jobId}.${format === "obj" || format === "fbx" || format === "usd" ? "zip" : format}`
  },
}))

import { isDeterministicJobError } from "@/lib/deterministic-job-error.js"
import { storeModel3dPackage } from "@/lib/model3d-store.js"
import { kieRecoveredCostUsd } from "@/providers/kie/billed-cost.js"
import { seed3dTextureCostUsd } from "@/providers/kie/seed3d-texture.js"
import { deliverTextureAMesh, recover } from "../recover.js"

type FinalizeInput = Record<string, unknown> & { result: Record<string, unknown>; model: { format: "glb" | "obj" | "usd" | "usdz" | "fbx" | "3mf" } }
const sent = () => m.finalize.mock.calls[0]![0] as unknown as FinalizeInput
const PACKAGE = "https://provider.test/out/model.zip"

beforeEach(() => {
  vi.clearAllMocks()
  m.body = Buffer.alloc(0)
  m.uploads = []
})

describe("texture-a-mesh delivery", () => {
  it("finalizes a 3D model job with the provider's package and the format asked for", async () => {
    await deliverTextureAMesh({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE, kieCredits: 51.84, providerMs: 181_000 }, settings: { textureResolution: "4k", fileFormat: "obj" }, claimant: "worker" })
    expect(sent()).toMatchObject({
      jobId: "job-1",
      jobType: "model-3d",
      claimant: "worker",
      model: { format: "obj" },
      result: { url: PACKAGE, providerUsed: "seed3d-3-mesh-to-texture", kieTaskId: "t-1", providerMs: 181_000, cost: kieRecoveredCostUsd(51.84) },
    })
  })

  it("commits the hold as it stands: no settle of its own, no extra pictures", async () => {
    await deliverTextureAMesh({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings: {}, claimant: "worker" })
    for (const key of ["meteredBaseCredits", "extraImageSets", "mediaUrl", "extraOutputData"]) expect(sent()).not.toHaveProperty(key)
  })

  it("records the listed figure of the run's texture size when the task reports no bill", async () => {
    await deliverTextureAMesh({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings: { textureResolution: "8k", fileFormat: "glb" }, claimant: "worker" })
    expect(sent().result.cost).toBe(seed3dTextureCostUsd("8k"))
    expect(seed3dTextureCostUsd("8k")).toBeGreaterThan(seed3dTextureCostUsd("4k"))
  })

  it("reads the settings with their defaults (a 4K texture, GLB)", async () => {
    await deliverTextureAMesh({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings: {}, claimant: "cron" })
    expect(sent().model.format).toBe("glb")
    expect(sent().result.cost).toBe(seed3dTextureCostUsd("4k"))
    expect(sent().claimant).toBe("cron")
  })

  it("a recovery delivers the saved task exactly as the worker would", async () => {
    await recover({ jobId: "job-9", taskId: "t-9", providerKind: "kie-standard", result: { resultUrls: [PACKAGE] }, providerCredits: 77.76, providerMs: 240_000, claimant: "cron", input: { meshUrl: "https://cdn.test/models/j.glb", frontImageUrl: "https://media.test/f.png", textureResolution: "8k", fileFormat: "usdz" } })
    expect(sent()).toMatchObject({
      jobId: "job-9", jobType: "model-3d", claimant: "cron", model: { format: "usdz" },
      result: { url: PACKAGE, kieTaskId: "t-9", providerMs: 240_000, cost: kieRecoveredCostUsd(77.76) },
    })
  })

  it("a saved task that names no package fails (the reconcile refunds it)", async () => {
    await expect(recover({ jobId: "job-9", taskId: "t-9", providerKind: "kie-standard", result: { resultUrls: [] }, claimant: "cron", input: {} })).rejects.toThrow()
    expect(m.finalize).not.toHaveBeenCalled()
  })
})

describe("the delivered package, through the 3D model store", () => {
  // Bytes that do not pack: a real model's geometry and pictures barely do.
  const glb = Buffer.concat([Buffer.from("glTF"), randomBytes(2000)])
  const texture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), randomBytes(3000)])
  const pack = (entries: readonly ZipFixtureEntry[]) => { m.body = buildZip(entries) }
  /** Store what the delivery handed the completion: its package link, in the format it named. */
  async function storeDelivered(settings: Record<string, unknown>) {
    await deliverTextureAMesh({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings, claimant: "worker" })
    return storeModel3dPackage({ sourceUrl: sent().result.url as string, jobId: "job-1", userId: "user-1", format: sent().model.format })
  }

  it("a textured GLB is taken out of its package and stored as the model file", async () => {
    pack([{ name: "model.glb", data: glb }])
    const stored = await storeDelivered({ fileFormat: "glb" })
    expect(stored.output).toEqual({ modelUrl: "https://cdn.test/models/job-1.glb", modelFormat: "glb", modelFileName: "model.glb", modelBytes: glb.length, modelPreviewable: false })
    // `modelPreviewable` is the store's own check of a GLB for the 3D preview; this crafted file is no complete glTF.
    expect(m.uploads).toHaveLength(1)
    expect(m.uploads[0]!.bytes.equals(glb)).toBe(true)
    expect(m.uploads[0]).toMatchObject({ jobId: "job-1", format: "glb", userId: "user-1" })
  })

  it("a textured OBJ is stored as a package of the model, its material file and its textures", async () => {
    pack([
      { name: "model.obj", data: Buffer.from(Array.from({ length: 40 }, (_, i) => `v ${i} ${i * 7} ${i * 13}\n`).join("")) },
      { name: "model.mtl", data: Buffer.from("newmtl m\nmap_Kd textures/albedo.png\n") },
      { name: "textures/albedo.png", data: texture },
    ])
    const stored = await storeDelivered({ fileFormat: "obj" })
    expect(stored.output).toMatchObject({ modelArchiveUrl: "https://cdn.test/models/job-1.zip", modelFormat: "obj", modelFileName: "model-obj.zip" })
    expect(stored.output).not.toHaveProperty("modelUrl")
    // A package written here, not the provider's own bytes.
    expect(m.uploads[0]!.bytes.equals(m.body)).toBe(false)
    expect(m.uploads[0]!.bytes.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004")
  })

  it.each([
    ["a file the format does not come with", [{ name: "model.glb", data: glb }, { name: "run.sh", data: Buffer.from("#!/bin/sh\n") }]],
    ["a name that climbs out of the package", [{ name: "model.glb", data: glb }, { name: "../model.glb", data: glb }]],
    ["no model in the format asked for", [{ name: "model.obj", data: Buffer.from("v 0 0 0\n") }]],
  ] as const)("a package with %s is refused for good, and nothing is stored", async (_name, entries) => {
    pack(entries as unknown as ZipFixtureEntry[])
    const failure = await storeDelivered({ fileFormat: "glb" }).then(() => undefined, (err: unknown) => err)
    expect(failure).toBeInstanceOf(Error)
    expect(isDeterministicJobError(failure)).toBe(true)
    expect(m.uploads).toEqual([])
  })
})
