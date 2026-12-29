/**
 * Image to 3D's one delivery (recover.ts `deliverImageTo3d`), which the worker
 * and the reconcile both run: the provider's package handed to the platform's
 * completion as a 3D model job in the format the run asked for, with the
 * task's own bill as the recorded provider cost (else the listed figure of the
 * run's quality and texture). The hold is committed as it stands: the run is
 * charged the row it held.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  finalize: vi.fn(async (_input: Record<string, unknown>): Promise<unknown> => ({ ok: true })),
}))
vi.mock("@/lib/job-finalize.js", () => ({ finalizeJobWithMedia: m.finalize }))

import { kieRecoveredCostUsd } from "@/providers/kie/billed-cost.js"
import { seed3dImageCostUsd } from "@/providers/kie/seed3d-image.js"
import { deliverImageTo3d, recover } from "../recover.js"

type FinalizeInput = Record<string, unknown> & { result: Record<string, unknown>; model: { format: string } }
const sent = () => m.finalize.mock.calls[0]![0] as unknown as FinalizeInput
const PACKAGE = "https://provider.test/out/model.zip"

beforeEach(() => vi.clearAllMocks())

describe("image-to-3d delivery", () => {
  it("finalizes a 3D model job with the provider's package and the format asked for", async () => {
    await deliverImageTo3d({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE, kieCredits: 90.72, providerMs: 181_000 }, settings: { geometryQuality: "medium", texture: "4k", fileFormat: "obj" }, claimant: "worker" })
    expect(sent()).toMatchObject({
      jobId: "job-1",
      jobType: "model-3d",
      claimant: "worker",
      model: { format: "obj" },
      result: { url: PACKAGE, providerUsed: "seed3d-3-image-to-3d", kieTaskId: "t-1", providerMs: 181_000, cost: kieRecoveredCostUsd(90.72) },
    })
  })

  it("commits the hold as it stands: no settle of its own, no extra pictures", async () => {
    await deliverImageTo3d({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings: {}, claimant: "worker" })
    for (const key of ["meteredBaseCredits", "extraImageSets", "mediaUrl", "extraOutputData"]) expect(sent()).not.toHaveProperty(key)
  })

  it("records the listed figure of the run's quality and texture when the task reports no bill", async () => {
    await deliverImageTo3d({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings: { geometryQuality: "ultra", texture: "8k", fileFormat: "glb" }, claimant: "worker" })
    expect(sent().result.cost).toBe(seed3dImageCostUsd("ultra", "8k"))
    expect(sent().model.format).toBe("glb")
  })

  it("reads the settings with their defaults (medium, a 4K texture, GLB)", async () => {
    await deliverImageTo3d({ jobId: "job-1", result: { taskId: "t-1", packageUrl: PACKAGE }, settings: {}, claimant: "cron" })
    expect(sent().model.format).toBe("glb")
    expect(sent().result.cost).toBe(seed3dImageCostUsd("medium", "4k"))
    expect(sent().claimant).toBe("cron")
  })

  it("a recovery delivers the saved task exactly as the worker would", async () => {
    await recover({ jobId: "job-9", taskId: "t-9", providerKind: "kie-long-video", result: { resultUrls: [PACKAGE] }, providerCredits: 39.6, providerMs: 240_000, claimant: "cron", input: { frontImageUrl: "https://media.test/f.png", geometryQuality: "high", texture: "none", fileFormat: "stl" } })
    expect(sent()).toMatchObject({
      jobId: "job-9", jobType: "model-3d", claimant: "cron", model: { format: "stl" },
      result: { url: PACKAGE, kieTaskId: "t-9", providerMs: 240_000, cost: kieRecoveredCostUsd(39.6) },
    })
  })

  it("a saved task that names no package fails (the reconcile refunds it)", async () => {
    await expect(recover({ jobId: "job-9", taskId: "t-9", providerKind: "kie-long-video", result: { resultUrls: [] }, claimant: "cron", input: {} })).rejects.toThrow()
    expect(m.finalize).not.toHaveBeenCalled()
  })
})
