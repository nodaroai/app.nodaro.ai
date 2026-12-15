/**
 * Phase 1C.3 — Method 3: Video extension provider wrappers.
 * Tests `kieExtendVideoSeedance` (stubbed). A VEO continuation runs as an
 * Extend Video job, through the extend-video worker (its tests are there).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({
  mockRunKieTask: vi.fn(),
  mockRunVeoTask: vi.fn(),
  mockCreateSanitizedError: vi.fn(
    (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  ),
}))

vi.mock("../client.js", () => ({
  runKieTask: mocks.mockRunKieTask,
  runVeoTask: mocks.mockRunVeoTask,
  createSanitizedError: mocks.mockCreateSanitizedError,
  MAX_POLL_ATTEMPTS_VIDEO: 120,
  MAX_POLL_ATTEMPTS_LIP_SYNC_LONG: 600,
}))

vi.mock("../kling3-client.js", () => ({ kling3Generate: vi.fn() }))
vi.mock("../runway-client.js", () => ({
  runRunwayTask: vi.fn(),
  runAlephTask: vi.fn(),
}))
vi.mock("../luma-client.js", () => ({ runLumaModifyTask: vi.fn() }))
vi.mock("../../../lib/storage.js", () => ({ uploadBufferToR2: vi.fn() }))
vi.mock("../../../lib/credit-audit.js", () => ({
  logCreditAudit: vi.fn(),
  extractCreditFields: vi.fn(() => ({})),
}))
vi.mock("../../video/ffmpeg-utils.js", () => ({
  downloadFile: vi.fn(),
  runFfmpeg: vi.fn(),
  getVideoDuration: vi.fn(),
  createWorkDir: vi.fn(),
  cleanupWorkDir: vi.fn(),
}))

import { kieExtendVideoSeedance } from "../video.js"

beforeEach(() => {
  vi.clearAllMocks()
})

describe("kieExtendVideoSeedance", () => {
  it("always throws provider_not_available (Seedance has no extension primitive)", async () => {
    await expect(
      kieExtendVideoSeedance({
        priorClipUrl: "https://cdn.kie.ai/prior.mp4",
        prompt: "continue the scene",
      }),
    ).rejects.toThrow(/provider_not_available:seedance-2-extend/)
  })
})
