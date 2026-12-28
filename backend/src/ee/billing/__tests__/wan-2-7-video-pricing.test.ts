// @test-units-by-name names only the video nodes it prices, and reads the Wan 2.7 price rows by id
import { describe, it, expect } from "vitest"
import { WAN_VIDEOEDIT_MAX_SEC, WAN_VIDEOEDIT_MIN_SEC, buildVideoCreditModelIdentifier, videoToVideoClipPrice, wanVideoEditCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { WAN_27_VIDEO_PROVIDERS } from "@nodaro/shared/models"
import { WAN_27_VIDEO_KIE_CREDITS_PER_SEC } from "../../../providers/kie/wan-2-7-video.js"
import { STATIC_CREDIT_COSTS } from "../credits.js"

/**
 * Wan 2.7 image-to-video and text-to-video (migration 999017): one row per second,
 * 2-15 s, at each size, by the per-second ladder rule every KIE model priced
 * per second follows (rounded up to the next 10). Wan 2.7 VideoEdit (migration
 * 999100) has the same rows for the seconds it renders, 2-10 s: a second of an
 * edit costs what a second of a new clip does.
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

describe("Wan 2.7 VideoEdit: every second it delivers has its row", () => {
  const EDIT_LENGTHS = Array.from({ length: WAN_VIDEOEDIT_MAX_SEC - WAN_VIDEOEDIT_MIN_SEC + 1 }, (_, i) => WAN_VIDEOEDIT_MIN_SEC + i)

  it.each(EDIT_LENGTHS.flatMap((sec) => SIZES.map((size) => [sec, size] as const)))("%i s at %s: the price of the same seconds of a new clip", (sec, size) => {
    const { creditId, units } = videoToVideoClipPrice("wan-videoedit", size, sec)
    expect(creditId).toBe(wanVideoEditCreditId(sec, size))
    expect(units).toBeUndefined()
    expect(STATIC_CREDIT_COSTS[creditId], creditId).toBe(ladder(size, sec))
    expect(STATIC_CREDIT_COSTS[creditId]).toBe(STATIC_CREDIT_COSTS[`wan-2.7-i2v:${sec}s:${size}`])
  })

  it("has those rows, and the ids of earlier runs: the bare one at 5 s of 1080p, and four seconds of each size", () => {
    expect(Object.keys(STATIC_CREDIT_COSTS).filter((id) => id.startsWith("wan-videoedit")).sort()).toEqual([
      "wan-videoedit",
      ...SIZES.map((size) => `wan-videoedit:${size}:per-4s`),
      ...EDIT_LENGTHS.flatMap((sec) => SIZES.map((size) => `wan-videoedit:${sec}s:${size}`)),
    ].sort())
    expect(STATIC_CREDIT_COSTS["wan-videoedit"]).toBe(ladder("1080p", 5))
    for (const size of SIZES) expect(STATIC_CREDIT_COSTS[`wan-videoedit:${size}:per-4s`]).toBe(ladder(size, 4))
  })
})
