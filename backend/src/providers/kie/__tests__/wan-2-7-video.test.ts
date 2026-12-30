import { describe, it, expect, vi, beforeEach } from "vitest"
import { buildVideoCreditModelIdentifier, videoToVideoBilledSeconds } from "@nodaro/shared/credits"
import { WAN_27_VIDEO_PROVIDERS } from "@nodaro/shared/models"

const { runKieTask } = vi.hoisted(() => ({ runKieTask: vi.fn() }))
vi.mock("../client.js", async (importOriginal) => ({ ...(await importOriginal<object>()), runKieTask }))
vi.mock("../../../lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  uploadBufferToR2: vi.fn().mockResolvedValue("https://cdn.example/x.jpg"),
}))
vi.mock("../../../lib/safe-fetch.js", async () => {
  const sharp = (await import("sharp")).default
  const photo = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#888" } }).jpeg().toBuffer()
  return { safeFetch: vi.fn(async () => new Response(new Uint8Array(photo), { headers: { "content-type": "image/jpeg" } })) }
})

import { KIE_CREDIT_USD } from "../models.js"
import { KieVideoProvider } from "../video.js"
import { applyWan27VideoParams, wan27VideoCostUsd } from "../wan-2-7-video.js"

const provider = new KieVideoProvider()
const done = (creditsConsumed?: number) => ({
  resultJson: { resultUrls: ["https://cdn.example/out.mp4"] },
  rawRecordInfo: { code: 200, message: "success", data: { costTime: 40, ...(creditsConsumed === undefined ? {} : { creditsConsumed }) } },
})
const run = (id: string, duration: number | undefined, resolution: string | undefined) =>
  id === "wan-2.7-i2v"
    ? provider.imageToVideo("https://img.example/a.jpg", "p", id, duration, undefined, { resolution })
    : provider.textToVideo("p", id, duration, undefined, { resolution })
const sentInput = () => {
  const args = runKieTask.mock.calls.at(-1)!
  return args.find((a) => a && typeof a === "object" && "prompt" in a) as Record<string, unknown>
}

beforeEach(() => runKieTask.mockReset().mockResolvedValue(done()))

describe.each([...WAN_27_VIDEO_PROVIDERS])("%s sends what its price names", (id) => {
  const cases: [number | undefined, string | undefined][] = [
    ...Array.from({ length: 14 }, (_, i) => i + 2).flatMap((sec) => [[sec, "720p"], [sec, "1080p"]] as [number, string][]),
    [undefined, undefined], [8, undefined], [undefined, "720p"],
  ]
  it.each(cases)("%s s at %s", async (duration, resolution) => {
    const result = await run(id, duration, resolution)
    const sent = sentInput()
    expect(`${id}:${sent.duration}s:${sent.resolution}`).toBe(buildVideoCreditModelIdentifier(id, duration, undefined, undefined, undefined, resolution))
    // No bill in the record: what the seconds and size sent are listed at.
    expect(result).toMatchObject({ cost: wan27VideoCostUsd(sent.resolution, Number(sent.duration)), costBasis: "formula" })
  })

  it("records the task's own bill when its record states one", async () => {
    runKieTask.mockResolvedValue(done(77))
    expect((await run(id, 5, "720p")).cost).toBeCloseTo(77 * KIE_CREDIT_USD, 10)
  })
})

it("Wan 2.7 VideoEdit asks for 720p only when the run does, else 1080p", async () => {
  for (const [asked, sent] of [[undefined, "1080p"], ["720p", "720p"], ["1080p", "1080p"]] as const) {
    await provider.videoToVideo("https://x.example/v.mp4", "p", "wan-videoedit", { resolution: asked })
    expect(sentInput().resolution).toBe(sent)
  }
})

it.each([
  [undefined, 0], ["0", 0], ["5", 5], ["10", 10], [" 5", 5], [7, 7],
  ["0.5", 0], ["1", 0], ["abc", 0], [null, 0], [-5, 0], [1e9, 0], [10.4, 0], [true, 0], [["1"], 0],
])("Wan 2.7 VideoEdit set to a length of %j sends %d, the length it is priced at (0: the whole clip)", async (videoEditDuration, sent) => {
  await provider.videoToVideo("https://x.example/v.mp4", "p", "wan-videoedit", { videoEditDuration: videoEditDuration as string })
  expect(sentInput().duration).toBe(sent)
  expect(videoToVideoBilledSeconds("wan-videoedit", 10, videoEditDuration)).toBe(sent || 10)
})

it("Wan 2.7 VideoEdit with no bill in its record: the seconds it is priced for, at the size sent", async () => {
  const edit = (options: Record<string, unknown>) => provider.videoToVideo("https://x.example/v.mp4", "p", "wan-videoedit", options)
  expect(await edit({ resolution: "720p", videoToVideoBilledSeconds: 8 })).toMatchObject({ cost: wan27VideoCostUsd("720p", 8), costBasis: "formula" })
  expect(await edit({ videoToVideoBilledSeconds: 8 })).toMatchObject({ cost: wan27VideoCostUsd("1080p", 8), costBasis: "formula" })
  expect(sentInput()).not.toHaveProperty("videoToVideoBilledSeconds")
  // A job queued without the seconds keeps the model's list figure.
  expect(await edit({})).toMatchObject({ costBasis: "list_price" })
  runKieTask.mockResolvedValue(done(77))
  expect(await edit({ videoToVideoBilledSeconds: 8 })).toMatchObject({ costBasis: "provider_bill" })
})

it("applyWan27VideoParams keeps a length already set", () => {
  const input: Record<string, unknown> = { duration: "9" }
  applyWan27VideoParams(input, undefined)
  expect(input).toEqual({ duration: "9", resolution: "1080p" })
})
