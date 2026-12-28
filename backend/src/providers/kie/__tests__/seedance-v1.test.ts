import { describe, it, expect, vi, beforeEach } from "vitest"

// ---------------------------------------------------------------------------
// Seedance v1 (Lite, Pro, Pro Fast) is priced by the clip's length and
// resolution, so every request names both, set or not, and a run whose task
// record states no bill is recorded at that clip's own listed cost.
// The ids and rows of the same clips: ee/billing/__tests__/seedance-v1-pricing.test.ts.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  mockRunKieTask: vi.fn(),
  mockSafeFetch: vi.fn(),
}))

vi.mock("../client.js", () => ({
  runKieTask: mocks.mockRunKieTask,
  runVeoTask: vi.fn(),
  createSanitizedError: (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  MAX_POLL_ATTEMPTS_VIDEO: 120,
  MAX_POLL_ATTEMPTS_LIP_SYNC_LONG: 120,
}))

vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: vi.fn().mockResolvedValue("https://cdn.nodaro.ai/images/converted.jpg"),
}))

vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.mockSafeFetch }))

// Small JPEG metadata: the start frame passes the normalizer untouched.
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {
    metadata: () => Promise.resolve({ format: "jpeg", width: 1024, height: 576 }),
    toBuffer: () => Promise.resolve(Buffer.from("jpeg")),
  }
  for (const step of ["rotate", "resize", "jpeg", "webp", "png"]) chain[step] = () => chain
  const mockSharp = () => chain
  mockSharp.default = mockSharp
  return { default: mockSharp }
})

import { KieVideoProvider } from "../video.js"
import { KIE_CREDIT_USD, KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS } from "../models.js"

type Mode = "image" | "text"
const LITE = "bytedance-lite"
const PRO = "bytedance-pro"
const PRO_FAST = "bytedance-pro-fast"

/** Every clip the family renders: model, seconds, resolution, and the cost listed for it. */
const CLIPS = [
  [LITE, 5, "480p", 0.05], [LITE, 10, "480p", 0.1],
  [LITE, 5, "720p", 0.1125], [LITE, 10, "720p", 0.225],
  [LITE, 5, "1080p", 0.25], [LITE, 10, "1080p", 0.5],
  [PRO, 5, "480p", 0.1155], [PRO, 10, "480p", 0.231],
  [PRO, 5, "720p", 0.2565], [PRO, 10, "720p", 0.513],
  [PRO, 5, "1080p", 0.5815], [PRO, 10, "1080p", 1.163],
  [PRO_FAST, 5, "720p", 0.1026], [PRO_FAST, 10, "720p", 0.2052],
  [PRO_FAST, 5, "1080p", 0.23255], [PRO_FAST, 10, "1080p", 0.4651],
] as const

/** The ways each model runs: Pro Fast animates an image only. */
const modesOf = (model: string): Mode[] => (model === PRO_FAST ? ["image"] : ["image", "text"])

let provider: KieVideoProvider

const run = (mode: Mode, model: string, seconds?: number, resolution?: string) =>
  mode === "image"
    ? provider.imageToVideo("https://x/start.jpg", "waves", model, seconds, undefined, { resolution })
    : provider.textToVideo("waves", model, seconds, undefined, { resolution })

const sent = () => {
  expect(mocks.mockRunKieTask).toHaveBeenCalledOnce()
  const { duration, resolution } = mocks.mockRunKieTask.mock.calls[0][1] as Record<string, unknown>
  return { duration, resolution }
}

const finished = (rawRecordInfo?: Record<string, unknown>) => ({
  resultJson: { resultUrls: ["https://x/out.mp4"] },
  taskId: "t1",
  ...(rawRecordInfo && { rawRecordInfo }),
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockSafeFetch.mockResolvedValue({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(100)) })
  mocks.mockRunKieTask.mockResolvedValue(finished())
  provider = new KieVideoProvider()
})

describe("Seedance v1 is sent, and recorded, as the clip it is priced as", () => {
  for (const [model, seconds, resolution, usd] of CLIPS) {
    for (const mode of modesOf(model)) {
      it(`${model} from ${mode === "image" ? "an image" : "text"}, ${seconds} s at ${resolution}`, async () => {
        const result = await run(mode, model, seconds, resolution)
        expect(sent()).toEqual({ duration: String(seconds), resolution })
        expect(result.cost).toBeCloseTo(usd, 10)
        expect(result.costBasis).toBe("formula")
      })
    }
  }

  it.each([
    [LITE, "image", "480p", 0.05], [LITE, "text", "720p", 0.1125],
    [PRO, "image", "480p", 0.1155], [PRO, "text", "720p", 0.2565],
    [PRO_FAST, "image", "720p", 0.1026],
  ] as const)("%s from %s with neither set is sent at 5 s and %s", async (model, mode, resolution, usd) => {
    const result = await run(mode, model)
    expect(sent()).toEqual({ duration: "5", resolution })
    expect(result.cost).toBeCloseTo(usd, 10)
    // The registry's own figure is this default clip's.
    const registry = mode === "image" ? KIE_VIDEO_MODELS : KIE_TEXT_TO_VIDEO_MODELS
    expect(registry[model]!.cost).toBeCloseTo(usd, 10)
  })

  it.each([
    // asked → sent: the nearest length it renders, and a resolution it has.
    [LITE, "image", 7, "1080P", "5", "1080p"],
    [PRO, "text", 8, "4k", "10", "720p"],
    [PRO, "image", 60, "540p", "10", "480p"],
    [PRO_FAST, "image", 3, "480p", "5", "720p"],
  ] as const)("%s from %s asked for %s s at %s sends %s s at %s", async (model, mode, seconds, asked, duration, resolution) => {
    await run(mode, model, seconds, asked)
    expect(sent()).toEqual({ duration, resolution })
  })

  it.each(["image", "text"] as const)("from %s, a bill on the task's record is what is recorded", async (mode) => {
    mocks.mockRunKieTask.mockResolvedValue(finished({ data: { creditsConsumed: 45 } }))
    const result = await run(mode, LITE, 10, "720p")
    expect(result.cost).toBeCloseTo(45 * KIE_CREDIT_USD, 10)
    expect(result.costBasis).toBe("provider_bill")
  })
})
