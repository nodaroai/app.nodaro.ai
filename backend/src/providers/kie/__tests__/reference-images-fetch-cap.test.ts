import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import type { ReconcileOpts } from "../../provider.interface.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * A video runner keeps only the first reference images up to its cap, so the
 * ones past it are never downloaded (decided 2026-12-09): a dead link past the
 * cap used to fail a run that would never have sent it. Each runner that keeps
 * the first ones is driven with one more reference than its cap, the last a
 * dead link: the run goes through and the dead link is never fetched. Gemini
 * Omni's caller-assembled list (no start frame) is refused over its quota,
 * never cut, so it keeps that rule.
 */

const send = vi.hoisted(() => ({ runKieTask: vi.fn(), takeAlternateRoute: vi.fn(), safeFetch: vi.fn() }))
vi.mock("../client.js", async (orig) => ({
  ...(await orig<typeof import("../client.js")>()),
  runKieTask: send.runKieTask,
}))
vi.mock("../../../lib/alternate-route.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/alternate-route.js")>()),
  takeAlternateRoute: send.takeAlternateRoute,
}))
vi.mock("../../../lib/storage.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async () => "https://cdn.example/converted.png"),
}))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: send.safeFetch }))
vi.mock("../../../lib/image-metadata.js", () => ({ imageHasMetadata: () => false }))
vi.mock("../../../lib/video-send-start.js", () => ({ markVideoSendStarted: vi.fn(async () => {}), beginPlannedVideoSegment: vi.fn(async () => {}) }))
vi.mock("../../../lib/image-source-probe.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/image-source-probe.js")>()),
  probeImageSource: vi.fn(async () => ({ size: { width: 1280, height: 720 } })),
}))
vi.mock("sharp", () => {
  const chain: Record<string, unknown> = {}
  chain.metadata = () => Promise.resolve({ format: "png", width: 1280, height: 720 })
  for (const m of ["rotate", "resize", "jpeg", "webp", "png", "flatten"]) chain[m] = () => chain
  chain.toBuffer = () => Promise.resolve(Buffer.from("png"))
  const sharp = () => chain
  sharp.default = sharp
  return { default: sharp }
})

const DEAD = "https://dead.example/gone.png"
const FRAME = "https://cdn.example/frame.png"
const job = (jobType: NonNullable<ReconcileOpts["routeJob"]>["jobType"]): ReconcileOpts => ({ routeJob: { jobId: "11111111-1111-4111-8111-111111111111", jobType } })

/** `cap` live references, then the dead one. */
function refsPastCap(cap: number): string[] {
  return [...Array.from({ length: cap }, (_, i) => `https://cdn.example/ref-${i + 1}.png`), DEAD]
}

const fetchedUrls = (): string[] => send.safeFetch.mock.calls.map((c) => String(c[0]))

/** Every runner whose kept references are the first ones up to the model's image cap. */
const FIRST_N_RUNNERS = [
  "wan-3",
  "happywan",
  "vidu-q4",
  "magi-2",
  "seedance-2",
  "seedance-2-5",
  "minimax-h3",
  "gemini-omni-flash-1-2",
  "gemini-omni-video",
  // The generic multi-image path (`maxRefImages`).
  "grok-i2v",
  "happyhorse-ref2v",
] as const

describe("reference images past a runner's cap are never fetched", () => {
  let KieVideoProvider: typeof import("../video.js").KieVideoProvider
  beforeAll(async () => {
    ;({ KieVideoProvider } = await import("../video.js"))
  }, scaledTimeout(60_000))

  beforeEach(() => {
    send.takeAlternateRoute.mockReset()
    send.takeAlternateRoute.mockResolvedValue(null)
    send.runKieTask.mockReset()
    send.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.mp4"] }, taskId: "kie-task" })
    send.safeFetch.mockReset()
    send.safeFetch.mockImplementation(async (url: unknown) => {
      if (String(url) === DEAD) throw new Error("getaddrinfo ENOTFOUND dead.example")
      return { ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => new ArrayBuffer(100) }
    })
  })

  it.each(FIRST_N_RUNNERS.map((m) => [m]))("%s: one past the cap, the last a dead link — the run goes through without fetching it", async (model) => {
    const cap = VIDEO_REF_LIMITS_BY_PROVIDER[model]?.images
    expect(cap, `${model} declares an image cap`).toBeGreaterThan(0)
    const refs = refsPastCap(cap!)
    await expect(
      new KieVideoProvider().imageToVideo(FRAME, "the two of them walk on", model, 5, undefined, { referenceImageUrls: refs }, job("image-to-video")),
    ).resolves.toBeDefined()
    expect(send.runKieTask).toHaveBeenCalled()
    expect(fetchedUrls()).not.toContain(DEAD)
    // Every reference it can keep was still fetched.
    for (const ref of refs.slice(0, cap! - 1)) expect(fetchedUrls(), `${model} fetched ${ref}`).toContain(ref)
  })

  it("Gemini Omni with no start frame keeps its own rule: the list is not cut, it is refused over the quota", async () => {
    const cap = VIDEO_REF_LIMITS_BY_PROVIDER["gemini-omni-video"]!.images!
    const refs = Array.from({ length: cap + 1 }, (_, i) => `https://cdn.example/ref-${i + 1}.png`)
    await expect(
      new KieVideoProvider().textToVideo("the two of them walk on", "gemini-omni-video", 5, undefined, { referenceImageUrls: refs }, job("text-to-video")),
    ).rejects.toThrow()
    for (const ref of refs) expect(fetchedUrls()).toContain(ref)
    expect(send.runKieTask).not.toHaveBeenCalled()
  })
})
