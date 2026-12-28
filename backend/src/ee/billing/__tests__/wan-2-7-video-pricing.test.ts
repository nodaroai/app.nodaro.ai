// @test-units-by-name names only the video nodes it prices, and reads the Wan 2.7 price rows by id
import { describe, it, expect } from "vitest"
import { V2V_CLIP_RATES, buildVideoCreditModelIdentifier, videoToVideoClipPrice, wanVideoEditRateFromSeconds } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { WAN_27_VIDEO_PROVIDERS } from "@nodaro/shared/models"
import { WAN_27_VIDEO_KIE_CREDITS_PER_SEC } from "../../../providers/kie/wan-2-7-video.js"
import { STATIC_CREDIT_COSTS } from "../credits.js"

/**
 * Wan 2.7 image-to-video and text-to-video (migration 999017): one row per second,
 * 2-15 s, at each size, by the per-second ladder rule every KIE model priced
 * per second follows (rounded up to the next 10). Wan 2.7 VideoEdit's rate at a
 * size is the price of four of the same seconds.
 */
const SIZES = ["720p", "1080p"] as const
const ladder = (size: (typeof SIZES)[number], sec: number) => Math.ceil((WAN_27_VIDEO_KIE_CREDITS_PER_SEC[size] * sec) / 4) * 10
const LENGTHS = Array.from({ length: 14 }, (_, i) => i + 2)

describe.each([...WAN_27_VIDEO_PROVIDERS])("%s: every length and size has its row", (provider) => {
  it("lists exactly the lengths and sizes the model offers", () => {
    const entry = MODEL_CATALOG[provider]!
    expect(entry.durations).toEqual(LENGTHS)
    expect(entry.resolutions).toEqual([...SIZES])
    expect(Object.keys(STATIC_CREDIT_COSTS).filter((id) => id.startsWith(`${provider}:`)).sort())
      .toEqual(LENGTHS.flatMap((sec) => SIZES.map((size) => `${provider}:${sec}s:${size}`)).sort())
  })

  it.each(LENGTHS.flatMap((sec) => SIZES.map((size) => [sec, size] as const)))("%i s at %s", (sec, size) => {
    const id = buildVideoCreditModelIdentifier(provider, sec, undefined, undefined, undefined, size)
    expect(STATIC_CREDIT_COSTS[id], id).toBe(ladder(size, sec))
  })

  it("a run that names no length and no size is priced at what it renders, and so is the bare id", () => {
    const id = buildVideoCreditModelIdentifier(provider)
    expect(id).toBe(`${provider}:5s:1080p`)
    expect(STATIC_CREDIT_COSTS[id]).toBe(300)
    expect(STATIC_CREDIT_COSTS[provider]).toBe(300)
  })
})

it("text and image cost the same", () => {
  for (const sec of LENGTHS) for (const size of SIZES) {
    expect(STATIC_CREDIT_COSTS[`wan-2.7-t2v:${sec}s:${size}`]).toBe(STATIC_CREDIT_COSTS[`wan-2.7-i2v:${sec}s:${size}`])
  }
})

it.each(SIZES)("Wan 2.7 VideoEdit's %s rate is four seconds of that size", (size) => {
  const { rateId, rateSeconds } = V2V_CLIP_RATES[`wan-videoedit:${size}`]!
  expect(rateId).toBe(`wan-videoedit:${size}:per-4s`)
  expect(STATIC_CREDIT_COSTS[rateId]).toBe(ladder(size, rateSeconds))
})

// The lengths docs/nodes/ai-video/video-to-video.md says cost the flat price: a reprice of any of these rows moves them.
it.each([["720p", 9], ["1080p", 6]] as const)("Wan 2.7 VideoEdit at %s costs its flat row below %i s, and its rate from there", (size, from) => {
  const rowOf = (id: string) => STATIC_CREDIT_COSTS[id]
  expect(wanVideoEditRateFromSeconds(size, rowOf)).toBe(from)
  for (let sec = 2; sec <= 10; sec++) {
    const { creditId, units } = videoToVideoClipPrice("wan-videoedit", size, sec, rowOf)
    expect(Math.ceil(STATIC_CREDIT_COSTS[creditId]! * (units ?? 1)), `${sec}s`).toBe(sec < from ? STATIC_CREDIT_COSTS["wan-videoedit"] : ladder(size, sec))
  }
})
