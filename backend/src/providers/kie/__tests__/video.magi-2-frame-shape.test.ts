import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * MAGI-2: a frame the dispatch step delivered AS A REFERENCE (`frameDelivery:
 * "reference"`, lib/video-frame-dispatch.ts) still sets the clip's shape when
 * the request names none — the same measured-frame rule as a wired frame, on
 * the default request and on the routed one.
 */

const mocks = vi.hoisted(() => ({
  runKieTask: vi.fn(),
  probe: vi.fn(),
  route: { run: undefined as undefined | { routedBody?: () => Promise<Record<string, unknown>>; body: Record<string, unknown> } },
}))

vi.mock("../client.js", () => ({
  runKieTask: mocks.runKieTask,
  runVeoTask: vi.fn(),
  createSanitizedError: (msg: string, ctx: string) => new Error(`[${ctx}] ${msg}`),
  MAX_POLL_ATTEMPTS_VIDEO: 120,
}))
vi.mock("../../../lib/image-source-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: mocks.probe,
}))
// The reference-image size step is not under test: every picture reads as a
// 1024 px PNG with no metadata, so it goes on as it is.
vi.mock("../../../lib/fetch-own-media.js", () => ({
  fetchOwnMedia: async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(100) }),
}))
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1024, height: 1024 })
  for (const step of ["rotate", "resize", "jpeg", "png", "webp"]) chain[step] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const mockSharp = () => chain
  mockSharp.default = mockSharp
  return { default: mockSharp }
})
vi.mock("../../../lib/alternate-route.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/alternate-route.js")>()),
  takeAlternateRoute: async (run: { routedBody?: () => Promise<Record<string, unknown>>; body: Record<string, unknown> }) => {
    mocks.route.run = run
    return null
  },
}))
vi.mock("../../../lib/credit-audit.js", () => ({ logCreditAudit: vi.fn(), extractCreditFields: () => undefined }))

import { KieVideoProvider } from "../video.js"
import { buildMagi2Request } from "../magi-2.js"

const FRAME = "https://cdn.example/portrait.png"
const REF = "https://cdn.example/ref.png"
const sent = () => mocks.runKieTask.mock.calls[0] as [string, Record<string, unknown>]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.route.run = undefined
  mocks.probe.mockImplementation(async (url: string) => (url === FRAME ? { size: { width: 720, height: 1280 } } : {}))
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://out.example/v.mp4"] }, taskId: "t-1" })
})

const run = (options: Record<string, unknown>) =>
  new KieVideoProvider().imageToVideo(undefined, "she turns", "magi-2", 5, undefined, options as never)

describe("MAGI-2: a frame delivered as a reference keeps the frame's shape", () => {
  it("no ratio named: the reference run follows the delivered frame (9:16), on the default and the routed request", async () => {
    await run({ referenceImageUrls: [REF, FRAME], deliveredFrameUrls: { start: FRAME } })
    const [model, input] = sent()
    expect(model).toBe("magi-2/reference-to-video")
    expect(input.reference_image_urls).toEqual([REF, FRAME])
    expect(input.aspect_ratio).toBe("9:16")
    expect(mocks.probe).toHaveBeenCalledWith(FRAME)
    const routed = await mocks.route.run!.routedBody!()
    expect(routed.aspect_ratio).toBe("9:16")
  })

  it("the same request as a wired frame run's reference body (the frame's shape, its references)", async () => {
    await run({ referenceImageUrls: [FRAME], deliveredFrameUrls: { start: FRAME } })
    const { input: expected } = buildMagi2Request({ prompt: "she turns", durationSec: 5, frameAspectRatio: "9:16", referenceImageUrls: [FRAME] })
    expect(sent()[1].aspect_ratio).toBe(expected.aspect_ratio)
  })

  it("a lone delivered end frame is measured too", async () => {
    await run({ referenceImageUrls: [FRAME], deliveredFrameUrls: { end: FRAME } })
    expect(sent()[1].aspect_ratio).toBe("9:16")
  })

  it("a named ratio wins, and nothing is measured", async () => {
    await run({ aspectRatio: "16:9", referenceImageUrls: [FRAME], deliveredFrameUrls: { start: FRAME } })
    expect(sent()[1].aspect_ratio).toBe("16:9")
    expect(mocks.probe).not.toHaveBeenCalled()
  })

  it("a plain reference image (no frame delivered) is unchanged: the 16:9 default, nothing measured", async () => {
    await run({ referenceImageUrls: [FRAME] })
    expect(sent()[1].aspect_ratio).toBe("16:9")
    expect(mocks.probe).not.toHaveBeenCalled()
  })

  it("a delivered frame that cannot be measured leaves the 16:9 default and never fails the run", async () => {
    mocks.probe.mockRejectedValueOnce(new Error("unreachable"))
    await run({ referenceImageUrls: [FRAME], deliveredFrameUrls: { start: FRAME } })
    expect(sent()[1].aspect_ratio).toBe("16:9")
  })
})
