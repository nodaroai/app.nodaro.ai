// @test-units-by-name names no node type: it prices the Gemini Omni ids it names
/**
 * Gemini Omni Flash 1.1 (KIE google/gemini-omni-flash-1-1) costs what Gemini
 * Omni Video does for the same clip: the same rows under its own name, one per
 * resolution and length (4 / 6 / 8 / 10 s) and one per resolution and second of
 * the source clip of a video edit (1 to 10 s). What those rows are, and how a
 * run is read onto one, is pinned in gemini-omni-video-pricing.test.ts; here,
 * that Flash is never priced any other way.
 */
import { describe, expect, it } from "vitest"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { seedance2RefVideoBaseCreditsFromDurations } from "../seedance2-ref-video-credits.js"
import { seedance2RefVideoQuote } from "../seedance2-ref-video-quote.js"

const FLASH = "gemini-omni-flash"
const OMNI = "gemini-omni-video"
const asFlash = (id: string) => id.replace(OMNI, FLASH)
const rowsOf = (model: string) => Object.fromEntries(Object.entries(STATIC_CREDIT_COSTS).filter(([id]) => id.split(":")[0] === model))

const RESOLUTIONS = [undefined, "360p", "720p", "1080p", "4k", "4K"] as const
const idOf = (model: string, duration?: number, resolution?: string, editsAClip?: boolean, nodeType: "image-to-video" | "text-to-video" = "image-to-video") =>
  buildVideoCreditModelIdentifier(model, duration, undefined, nodeType, undefined, resolution, editsAClip)

describe("gemini-omni-flash rows", () => {
  it("are Gemini Omni Video's, id for id, and no others", () => {
    expect(rowsOf(FLASH)).toEqual(Object.fromEntries(Object.entries(rowsOf(OMNI)).map(([id, credits]) => [asFlash(id), credits])))
  })

  it.each([
    ["gemini-omni-flash", 180],
    ["gemini-omni-flash:4", 90],
    ["gemini-omni-flash:8", 180],
    ["gemini-omni-flash:1080p:8", 200],
    ["gemini-omni-flash:4k:8", 440],
    ["gemini-omni-flash:4k:10", 550],
    ["gemini-omni-flash:vref:3s", 70],
    ["gemini-omni-flash:1080p:vref:5s", 130],
    ["gemini-omni-flash:4k:vref:5s", 280],
    // No clip read yet: the longest edit.
    ["gemini-omni-flash:vref", 230],
    ["gemini-omni-flash:4k:vref", 550],
  ])("%s = %d", (id, credits) => {
    expect(STATIC_CREDIT_COSTS[id]).toBe(credits)
  })

  it.each(["gemini-omni-flash:5", "gemini-omni-flash:360p:4", "gemini-omni-flash:4k", "gemini-omni-flash:8s", "gemini-omni-flash:4k:8-ref", "gemini-omni-flash:vref:11s"])(
    "%s, which no run is priced on, has none",
    (id) => { expect(STATIC_CREDIT_COSTS[id]).toBeUndefined() },
  )
})

describe("gemini-omni-flash: the row a run is priced on", () => {
  it("is the one a Gemini Omni Video run of the same settings is priced on, and it has a price", () => {
    for (const seconds of [undefined, 1, 4, 5, 6, 7, 8, 9, 10, 12, 30]) {
      for (const resolution of RESOLUTIONS) {
        for (const editsAClip of [undefined, true, false]) {
          for (const nodeType of ["image-to-video", "text-to-video"] as const) {
            const id = idOf(FLASH, seconds, resolution, editsAClip, nodeType)
            expect(id).toBe(asFlash(idOf(OMNI, seconds, resolution, editsAClip, nodeType)))
            expect(STATIC_CREDIT_COSTS[id], id).toBeGreaterThan(0)
          }
        }
      }
    }
  })

  it("names its resolution above 720p", () => {
    expect([undefined, "720p", "1080p", "4k"].map((resolution) => idOf(FLASH, 6, resolution)))
      .toEqual(["gemini-omni-flash:6", "gemini-omni-flash:6", "gemini-omni-flash:1080p:6", "gemini-omni-flash:4k:6"])
  })
})

describe("gemini-omni-flash: a video edit is priced on the seconds of its clip it sends", () => {
  const edit = (provider: string, resolution: string, clipSec: number, videoTrim?: { start?: number; end?: number }) =>
    seedance2RefVideoBaseCreditsFromDurations({
      provider, resolution, outputDurationSec: 8, requestedDuration: 8, referenceTaskType: undefined, durationsSec: [clipSec], videoTrim,
    })

  it("3 s of clip at 720p, 5 s at 1080p, 10 s at 4K", () => {
    expect(edit(FLASH, "720p", 3)).toBe(70)
    expect(edit(FLASH, "1080p", 5)).toBe(130)
    expect(edit(FLASH, "4k", 10)).toBe(550)
  })

  it("as Gemini Omni Video is, whatever the clip's length, the trim and the resolution", () => {
    for (const resolution of ["720p", "1080p", "4k", "2k"]) {
      for (const clipSec of [0.4, 1, 3.2, 4.04, 8, 10, 10.04, 30, Number.NaN]) {
        for (const trim of [undefined, { end: 5 }, { start: 2 }, { start: 12, end: 15 }]) {
          expect(edit(FLASH, resolution, clipSec, trim), `${clipSec} s at ${resolution}, ${JSON.stringify(trim)}`).toBe(edit(OMNI, resolution, clipSec, trim))
        }
      }
    }
  })

  it("a quote states the clip's price, and a range while the clip is not made yet", () => {
    const quote = (over: Partial<Parameters<typeof seedance2RefVideoQuote>[0]>) => seedance2RefVideoQuote({
      provider: FLASH, resolution: "720p", duration: 8, referenceTaskType: undefined, durationsSec: [], unknownClips: 0,
      charge: (_id, base) => base, ...over,
    })
    expect(quote({ durationsSec: [6] })).toEqual({ credits: 140, min: 140, exact: true })
    expect(quote({ unknownClips: 1 })).toEqual({ credits: 230, min: 30, exact: false })
  })
})
