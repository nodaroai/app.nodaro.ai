import { describe, expect, it } from "vitest"
import { MODEL_CATALOG } from "../model-catalog.js"
import {
  checkVideoToVideoClipLength,
  isClipPricedV2vProvider,
  V2V_CLIP_RATE_IDS,
  videoToVideoBilledSeconds,
  videoToVideoClipPrice,
  videoToVideoClipRateOf,
  videoToVideoEstimatePrice,
  videoToVideoSentResolution,
  WAN_VIDEOEDIT_MAX_SEC,
  WAN_VIDEOEDIT_MIN_SEC,
  wanVideoEditAskedSeconds,
  wanVideoEditCreditId,
  wanVideoEditRateFromSeconds,
} from "../video-to-video-pricing.js"

/** Wan 2.7 VideoEdit's rows: one per second of the clip it delivers, at the size it renders. */
const WAN_PER_SECOND = { "720p": 40, "1080p": 60 } as const
const WAN_SECONDS = Array.from({ length: WAN_VIDEOEDIT_MAX_SEC - WAN_VIDEOEDIT_MIN_SEC + 1 }, (_, i) => WAN_VIDEOEDIT_MIN_SEC + i)
const WAN_SIZES = ["720p", "1080p"] as const

/** The rows as seeded (STATIC_CREDIT_COSTS), base credits. */
const ROWS: Readonly<Record<string, number>> = {
  "happyhorse-edit:720p:per-4s": 560,
  "happyhorse-edit:1080p:per-4s": 960,
  ...Object.fromEntries(WAN_SECONDS.flatMap((sec) => WAN_SIZES.map((size) => [`wan-videoedit:${sec}s:${size}`, WAN_PER_SECOND[size] * sec]))),
}
/** The base a price stands for, as every lane charges it: a rate × units rounded up once, else the row itself. */
const base = (p: { creditId: string; units?: number }) => (p.units === undefined ? ROWS[p.creditId]! : Math.ceil(ROWS[p.creditId]! * p.units))

const priceOf = (provider: "happyhorse-edit" | "wan-videoedit", resolution: unknown, clipSec: number, videoEditDuration?: unknown) => {
  const check = checkVideoToVideoClipLength(provider, clipSec, videoEditDuration)
  if (!check.ok) throw new Error(check.message)
  return videoToVideoClipPrice(provider, resolution, check.billedSeconds)
}

describe("the output length Wan 2.7 VideoEdit is asked for", () => {
  it.each([
    ["5", 5], ["10", 10], [" 5", 5], [7, 7], ["2", 2],
    // Everything that is not a whole number from 2 to 10 is the whole clip.
    ["0", 0], ["0.5", 0], ["1", 0], [1, 0], [3.5, 0], ["abc", 0], ["", 0], [null, 0], [undefined, 0], [-5, 0], [1e9, 0], [10.4, 0], [11, 0], [NaN, 0], [true, 0], [["5"], 0], [{}, 0],
  ])("%j is %d", (value, seconds) => {
    expect(wanVideoEditAskedSeconds(value)).toBe(seconds)
    // The price reads it the same way: those seconds of a 10 s clip, else all of it.
    expect(videoToVideoBilledSeconds("wan-videoedit", 10, value)).toBe(seconds || 10)
    expect(videoToVideoEstimatePrice("wan-videoedit", "1080p", value, undefined).creditId).toBe(`wan-videoedit:${seconds || 10}s:1080p`)
  })
})

describe("Video to Video priced by the clip's length", () => {
  it("only HappyHorse Edit and Wan 2.7 VideoEdit are priced by their clip", () => {
    expect(isClipPricedV2vProvider("happyhorse-edit")).toBe(true)
    expect(isClipPricedV2vProvider("wan-videoedit")).toBe(true)
    for (const other of ["wan", "wan-flash", "runway-aleph", "luma-modify", "seedance-2-5", undefined]) {
      expect(isClipPricedV2vProvider(other)).toBe(false)
      expect(videoToVideoClipRateOf(other, "720p")).toBeUndefined()
    }
    // HappyHorse Edit alone is charged a multiple of a rate: Wan 2.7 VideoEdit has a row for every second.
    expect(V2V_CLIP_RATE_IDS).toEqual(["happyhorse-edit:720p:per-4s", "happyhorse-edit:1080p:per-4s"])
    for (const size of WAN_SIZES) expect(videoToVideoClipRateOf("wan-videoedit", size)).toBeUndefined()
  })

  describe("HappyHorse Edit", () => {
    it("bills every started half-second of the clip, forgiving float noise only", () => {
      expect(videoToVideoBilledSeconds("happyhorse-edit", 3)).toBe(3)
      expect(videoToVideoBilledSeconds("happyhorse-edit", 3.0000000001)).toBe(3)
      expect(videoToVideoBilledSeconds("happyhorse-edit", 3.01)).toBe(3.5)
      expect(videoToVideoBilledSeconds("happyhorse-edit", 10.04)).toBe(10.5)
      expect(videoToVideoBilledSeconds("happyhorse-edit", 10.5)).toBe(10.5)
    })

    it("worked examples: 3.00 s at 720p = 420, 10.04 s at 720p = 1,470, 3.00 s at 1080p = 720 (base)", () => {
      const a = priceOf("happyhorse-edit", "720p", 3)
      expect(a).toEqual({ creditId: "happyhorse-edit:720p:per-4s", units: 0.75 })
      expect(base(a)).toBe(420)
      const b = priceOf("happyhorse-edit", undefined, 10.04)
      expect(b).toEqual({ creditId: "happyhorse-edit:720p:per-4s", units: 2.625 })
      expect(base(b)).toBe(1470)
      const c = priceOf("happyhorse-edit", "1080p", 3)
      expect(c).toEqual({ creditId: "happyhorse-edit:1080p:per-4s", units: 0.75 })
      expect(base(c)).toBe(720)
      expect(base(priceOf("happyhorse-edit", "720p", 60))).toBe(8400)
    })

    it("prices and sends 720p unless the request says 1080p", () => {
      expect(videoToVideoSentResolution("happyhorse-edit", undefined)).toBe("720p")
      expect(videoToVideoSentResolution("happyhorse-edit", "480p")).toBe("720p")
      expect(videoToVideoSentResolution("happyhorse-edit", "720p")).toBe("720p")
      expect(videoToVideoSentResolution("happyhorse-edit", "1080p")).toBe("1080p")
      expect(videoToVideoClipRateOf("happyhorse-edit", "480p")?.rateId).toBe("happyhorse-edit:720p:per-4s")
      // Every other model's resolution is left as sent.
      expect(videoToVideoSentResolution("wan", "1080p")).toBe("1080p")
      expect(videoToVideoSentResolution("wan-videoedit", undefined)).toBeUndefined()
    })

    it("refuses a clip shorter than 3 s or longer than 60 s, with no grace", () => {
      expect(checkVideoToVideoClipLength("happyhorse-edit", 2.99)).toMatchObject({ ok: false, code: "video_too_short" })
      expect(checkVideoToVideoClipLength("happyhorse-edit", 3)).toEqual({ ok: true, billedSeconds: 3 })
      expect(checkVideoToVideoClipLength("happyhorse-edit", 60)).toEqual({ ok: true, billedSeconds: 60 })
      const long = checkVideoToVideoClipLength("happyhorse-edit", 60.02)
      expect(long).toMatchObject({ ok: false, code: "video_too_long" })
      expect(long.ok ? "" : long.message).toMatch(/at most 60 seconds\. Trim the video first\./)
    })
  })

  describe("Wan 2.7 VideoEdit", () => {
    it("bills the clip it delivers: the clip's length, or the shorter length asked for, whole seconds after 0.05 s", () => {
      expect(videoToVideoBilledSeconds("wan-videoedit", 6, "0")).toBe(6)
      expect(videoToVideoBilledSeconds("wan-videoedit", 6, undefined)).toBe(6)
      expect(videoToVideoBilledSeconds("wan-videoedit", 6.05)).toBe(6)
      expect(videoToVideoBilledSeconds("wan-videoedit", 6.06)).toBe(7)
      expect(videoToVideoBilledSeconds("wan-videoedit", 9, "5")).toBe(5)
      expect(videoToVideoBilledSeconds("wan-videoedit", 3, "5")).toBe(3)
      expect(videoToVideoBilledSeconds("wan-videoedit", 10.04, "10")).toBe(10)
    })

    it.each(WAN_SIZES)("%s: every second it delivers has its own row, with no minimum above the shortest clip", (size) => {
      for (const sec of WAN_SECONDS) {
        const price = priceOf("wan-videoedit", size, sec)
        expect(price).toEqual({ creditId: `wan-videoedit:${sec}s:${size}` })
        expect(base(price)).toBe(WAN_PER_SECOND[size] * sec)
      }
      // A clip between two whole seconds pays for the second it started.
      for (let tenths = 20; tenths <= 100; tenths++) {
        expect(base(priceOf("wan-videoedit", size, tenths / 10))).toBe(WAN_PER_SECOND[size] * Math.ceil(tenths / 10))
      }
    })

    it("worked examples (base): 2 s 80 at 720p and 120 at 1080p, 5 s 200 and 300, 10 s 400 and 600", () => {
      expect([2, 5, 10].map((sec) => base(priceOf("wan-videoedit", "720p", sec)))).toEqual([80, 200, 400])
      expect([2, 5, 10].map((sec) => base(priceOf("wan-videoedit", "1080p", sec)))).toEqual([120, 300, 600])
    })

    it("asked for a shorter clip than its source, it pays for the clip it delivers", () => {
      expect(priceOf("wan-videoedit", "1080p", 10, "5")).toEqual({ creditId: "wan-videoedit:5s:1080p" })
      expect(priceOf("wan-videoedit", "720p", 3, "5")).toEqual({ creditId: "wan-videoedit:3s:720p" })
      expect(priceOf("wan-videoedit", "720p", 7.4, "0")).toEqual({ creditId: "wan-videoedit:8s:720p" })
    })

    it("any size but 720p, or none, is priced at 1080p: the size the run sends", () => {
      for (const resolution of [undefined, "", "1080p", "1080P", "4k"]) {
        expect(priceOf("wan-videoedit", resolution, 4)).toEqual({ creditId: "wan-videoedit:4s:1080p" })
      }
      expect(priceOf("wan-videoedit", "720P", 4)).toEqual({ creditId: "wan-videoedit:4s:720p" })
    })

    it("names a row it has for any length: the shortest clip below it, the longest above it", () => {
      expect(wanVideoEditCreditId(1, "720p")).toBe("wan-videoedit:2s:720p")
      expect(wanVideoEditCreditId(5.2, "720p")).toBe("wan-videoedit:6s:720p")
      expect(wanVideoEditCreditId(14, undefined)).toBe("wan-videoedit:10s:1080p")
      expect(videoToVideoBilledSeconds("wan-videoedit", 1.2)).toBe(2)
    })

    it("the catalog lists the default size's five seconds, the cheapest and the dearest, each at its price per second", () => {
      const rows = MODEL_CATALOG["wan-videoedit"]!.pricing
      expect(rows.map((r) => r.identifier)).toEqual(["wan-videoedit", ...["5s:1080p", "5s:720p", "2s:720p", "10s:1080p"].map((v) => `wan-videoedit:${v}`)])
      for (const { identifier, credits } of rows) expect(credits, identifier).toBe(ROWS[identifier === "wan-videoedit" ? "wan-videoedit:5s:1080p" : identifier])
    })

    it("a caller that still passes the rows it used to compare is answered the same", () => {
      const rowOf = (id: string) => (id === "wan-videoedit" ? 10_000 : ROWS[id])
      expect(videoToVideoClipPrice("wan-videoedit", "1080p", 3, rowOf)).toEqual({ creditId: "wan-videoedit:3s:1080p" })
      expect(videoToVideoEstimatePrice("wan-videoedit", "1080p", "0", 3, rowOf)).toEqual({ creditId: "wan-videoedit:3s:1080p", lengthKnown: true })
      expect(wanVideoEditRateFromSeconds("1080p", rowOf)).toBeUndefined()
    })

    it("refuses a clip shorter than 2 s or past 10 s by more than 0.05 s (a clip within it is billed at 10 s)", () => {
      expect(checkVideoToVideoClipLength("wan-videoedit", 1.9)).toMatchObject({ ok: false, code: "video_too_short" })
      expect(checkVideoToVideoClipLength("wan-videoedit", 2)).toEqual({ ok: true, billedSeconds: 2 })
      expect(checkVideoToVideoClipLength("wan-videoedit", 10.05)).toEqual({ ok: true, billedSeconds: 10 })
      expect(checkVideoToVideoClipLength("wan-videoedit", 10.06)).toMatchObject({ ok: false, code: "video_too_long" })
    })
  })

  describe("estimates", () => {
    it("quote the known length as a run bills it", () => {
      expect(videoToVideoEstimatePrice("happyhorse-edit", "720p", undefined, 10.04)).toEqual({ creditId: "happyhorse-edit:720p:per-4s", units: 2.625, lengthKnown: true })
      for (const size of WAN_SIZES) {
        for (const sec of WAN_SECONDS) expect(videoToVideoEstimatePrice("wan-videoedit", size, "0", sec)).toEqual({ ...priceOf("wan-videoedit", size, sec), lengthKnown: true })
      }
      expect(videoToVideoEstimatePrice("wan-videoedit", "720p", "5", 9)).toEqual({ creditId: "wan-videoedit:5s:720p", lengthKnown: true })
    })

    it("quote the longest clip the model takes when the length is not known — never below the hold", () => {
      const hh = videoToVideoEstimatePrice("happyhorse-edit", "720p", undefined, undefined)
      expect(hh).toEqual({ creditId: "happyhorse-edit:720p:per-4s", units: 15, lengthKnown: false })
      const wan = videoToVideoEstimatePrice("wan-videoedit", "1080p", "0", null)
      expect(wan).toEqual({ creditId: "wan-videoedit:10s:1080p", lengthKnown: false })
      expect(videoToVideoEstimatePrice("wan-videoedit", "720p", "5", null)).toEqual({ creditId: "wan-videoedit:5s:720p", lengthKnown: false })
      for (let tenths = 30; tenths <= 600; tenths += 7) expect(base(hh)).toBeGreaterThanOrEqual(base(priceOf("happyhorse-edit", "720p", tenths / 10)))
      for (let tenths = 20; tenths <= 100; tenths++) expect(base(wan)).toBeGreaterThanOrEqual(base(priceOf("wan-videoedit", "1080p", tenths / 10)))
    })
  })
})
