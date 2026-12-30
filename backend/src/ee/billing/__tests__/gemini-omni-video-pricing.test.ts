// @test-units-by-name names no node type: it prices and settles the Gemini Omni Video ids it names
/**
 * Gemini Omni Video (KIE gemini-omni-video): one row per resolution and length
 * (4 / 6 / 8 / 10 s), and one per resolution and second of the source clip for
 * a video edit (1 to 10 s), with the longest window's price for an edit whose
 * clip nobody could measure. An id with no resolution is 720p, what a run that
 * names none renders.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

// ffprobe is stubbed per URL: the settlement test decides what the delivered clip measures.
const probe = vi.hoisted(() => ({
  durations: new Map<string, number>(),
  probeMediaDuration: vi.fn(async (url: string) => {
    const d = probe.durations.get(url)
    if (d === undefined) throw new Error(`unexpected probe of ${url}`)
    return d
  }),
}))
vi.mock("../../../providers/video/ffmpeg-utils.js", () => ({ probeMediaDuration: probe.probeMediaDuration }))
// No `model_pricing` rows: the settlement's stored-row read falls back to the code's table.
vi.mock("../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "range", "limit"]) chain[m] = () => chain
  chain.single = async () => ({ data: null, error: { code: "PGRST116", message: "no rows" } })
  chain.maybeSingle = async () => ({ data: null, error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})

import { buildVideoCreditModelIdentifier, geminiOmniEditCreditId } from "@nodaro/shared/credits"
import { PriceNotConfiguredError, STATIC_CREDIT_COSTS } from "../credits.js"
import {
  billedRefVideoSeconds,
  seedance2RefVideoActualBaseCredits,
  seedance2RefVideoActualSeconds,
  seedance2RefVideoBaseCreditsFromDurations,
  seedance2RefVideoExpectedBaseCredits,
  type RefVideoRowBase,
} from "../seedance2-ref-video-credits.js"
import { seedance2RefVideoQuote } from "../seedance2-ref-video-quote.js"

/** A video edit's rows: 1 to 10 seconds of its source clip. */
const EDIT_ROWS = {
  "720p": [30, 50, 70, 90, 120, 140, 160, 180, 210, 230],
  "1080p": [30, 50, 80, 100, 130, 150, 180, 200, 230, 250],
  "4k": [60, 110, 170, 220, 280, 330, 390, 440, 500, 550],
} as const

const ROWS: Readonly<Record<string, number>> = {
  "gemini-omni-video": 180,
  "gemini-omni-video:4": 90,
  "gemini-omni-video:6": 140,
  "gemini-omni-video:8": 180,
  "gemini-omni-video:10": 230,
  "gemini-omni-video:vref": 230,
  "gemini-omni-video:1080p:4": 100,
  "gemini-omni-video:1080p:6": 150,
  "gemini-omni-video:1080p:8": 200,
  "gemini-omni-video:1080p:10": 250,
  "gemini-omni-video:1080p:vref": 250,
  "gemini-omni-video:4k:4": 220,
  "gemini-omni-video:4k:6": 330,
  "gemini-omni-video:4k:8": 440,
  "gemini-omni-video:4k:10": 550,
  "gemini-omni-video:4k:vref": 550,
  ...Object.fromEntries(EDIT_ROWS["720p"].map((credits, i) => [`gemini-omni-video:vref:${i + 1}s`, credits])),
  ...Object.fromEntries(EDIT_ROWS["1080p"].map((credits, i) => [`gemini-omni-video:1080p:vref:${i + 1}s`, credits])),
  ...Object.fromEntries(EDIT_ROWS["4k"].map((credits, i) => [`gemini-omni-video:4k:vref:${i + 1}s`, credits])),
}
const LENGTHS = [4, 6, 8, 10]
/** KIE credits a second by resolution, and how a row's id names it. */
const RESOLUTIONS = [["720p", 9, ""], ["1080p", 10, ":1080p"], ["4k", 22, ":4k"]] as const
const row = (kieCreditsPerSec: number, seconds: number) => Math.ceil((kieCreditsPerSec * seconds * 2.5) / 10) * 10

const idOf = (duration?: number, resolution?: string, editsAClip?: boolean, nodeType: "image-to-video" | "text-to-video" = "image-to-video") =>
  buildVideoCreditModelIdentifier("gemini-omni-video", duration, undefined, nodeType, undefined, resolution, editsAClip)

describe("gemini-omni-video rows", () => {
  it("are these, and no others", () => {
    const seeded = Object.fromEntries(Object.entries(STATIC_CREDIT_COSTS).filter(([id]) => id.split(":")[0] === "gemini-omni-video"))
    expect(seeded).toEqual(ROWS)
  })

  it.each(RESOLUTIONS)("%s: each length and each second of a video edit follow the rate per second", (_resolution, rate, prefix) => {
    for (const seconds of LENGTHS) expect(ROWS[`gemini-omni-video${prefix}:${seconds}`], `${seconds} s`).toBe(row(rate, seconds))
    for (let seconds = 1; seconds <= 10; seconds++) {
      expect(ROWS[`gemini-omni-video${prefix}:vref:${seconds}s`], `an edit of ${seconds} s`).toBe(row(rate, seconds))
    }
    // No clip read yet: the widest window's price.
    expect(ROWS[`gemini-omni-video${prefix}:vref`]).toBe(ROWS[`gemini-omni-video${prefix}:vref:10s`])
  })

  it("the bare id is the default run: 8 s at 720p", () => {
    expect(ROWS["gemini-omni-video"]).toBe(ROWS["gemini-omni-video:8"])
  })
})

describe("gemini-omni-video: the row a run is priced on", () => {
  it.each(RESOLUTIONS)("%s: its own row at every length, from text or an image, and for a video edit", (resolution, _rate, prefix) => {
    for (const seconds of LENGTHS) {
      expect(idOf(seconds, resolution)).toBe(`gemini-omni-video${prefix}:${seconds}`)
      expect(idOf(seconds, resolution, false, "text-to-video")).toBe(`gemini-omni-video${prefix}:${seconds}`)
      expect(idOf(seconds, resolution, true)).toBe(`gemini-omni-video${prefix}:vref`)
    }
  })

  it("no resolution, or one the model does not list, is priced at the 720p it renders", () => {
    for (const resolution of [undefined, "480p", "2k", "4K"]) {
      expect(idOf(10, resolution), `${resolution}`).toBe("gemini-omni-video:10")
      expect(idOf(10, resolution, true), `${resolution}`).toBe("gemini-omni-video:vref")
    }
  })

  it("no length is the default 8 s; one off the list is the nearest", () => {
    expect(idOf(undefined, "1080p")).toBe("gemini-omni-video:1080p:8")
    expect([1, 5, 7, 9, 30].map((seconds) => idOf(seconds))).toEqual([4, 4, 6, 8, 10].map((n) => `gemini-omni-video:${n}`))
  })

  it("every id a run can be priced on has a row", () => {
    for (const seconds of [undefined, 1, 4, 5, 6, 7, 8, 9, 10, 12, 30]) {
      for (const resolution of [undefined, "360p", "720p", "1080p", "4k", "4K"]) {
        for (const editsAClip of [undefined, true, false]) {
          const id = idOf(seconds, resolution, editsAClip)
          expect(STATIC_CREDIT_COSTS[id], id).toBeGreaterThan(0)
        }
      }
    }
  })
})

describe("gemini-omni-video: a video edit is priced on the seconds of its clip it sends", () => {
  const edit = (resolution: string | undefined, clipSec: number, videoTrim?: { start?: number; end?: number }, rowBase?: RefVideoRowBase) =>
    seedance2RefVideoBaseCreditsFromDurations({
      provider: "gemini-omni-video", resolution: resolution ?? "720p", outputDurationSec: 8, requestedDuration: 8,
      referenceTaskType: undefined, durationsSec: [clipSec], videoTrim, rowBase,
    })

  beforeEach(() => probe.durations.clear())

  it.each(RESOLUTIONS)("%s: every whole second has its own price, whatever the duration field says", (resolution) => {
    for (let seconds = 1; seconds <= 10; seconds++) expect(edit(resolution, seconds), `${seconds} s`).toBe(EDIT_ROWS[resolution][seconds - 1])
  })

  it("a clip between two seconds is rounded up, and a hair over one is that second", () => {
    expect(edit("1080p", 3.2)).toBe(EDIT_ROWS["1080p"][3])
    expect(edit("1080p", 4.04)).toBe(EDIT_ROWS["1080p"][3])
    expect(edit("1080p", 0.4)).toBe(EDIT_ROWS["1080p"][0])
  })

  it("a longer clip is edited, and priced, for its first 10 s", () => {
    expect(edit("720p", 10.04)).toBe(EDIT_ROWS["720p"][9])
    expect(edit("4k", 30)).toBe(EDIT_ROWS["4k"][9])
  })

  it("the trim decides the seconds", () => {
    expect(edit("720p", 30, { start: 12, end: 15 })).toBe(EDIT_ROWS["720p"][2])
    expect(edit("720p", 30, { end: 5 })).toBe(EDIT_ROWS["720p"][4])
    // The window ends with the clip, and is 10 s wide at most.
    expect(edit("720p", 8, { start: 6 })).toBe(EDIT_ROWS["720p"][1])
    expect(edit("720p", 30, { start: 2, end: 28 })).toBe(EDIT_ROWS["720p"][9])
  })

  it("a clip nobody could read holds the widest window's price, or the trim's when it names an end", () => {
    expect(edit("1080p", Number.NaN)).toBe(ROWS["gemini-omni-video:1080p:vref"])
    expect(edit("1080p", Number.NaN, { start: 3 })).toBe(ROWS["gemini-omni-video:1080p:vref"])
    expect(edit("1080p", Number.NaN, { start: 2, end: 6 })).toBe(EDIT_ROWS["1080p"][3])
  })

  it("a trim past the clip's end holds the widest window's price: the run is refused and refunded", () => {
    expect(edit("720p", 5, { start: 9, end: 12 })).toBe(ROWS["gemini-omni-video:vref"])
  })

  it("a resolution the model does not list is priced at the 720p it renders", () => {
    for (const resolution of ["480p", "2k", "4K"]) expect(edit(resolution, 6), resolution).toBe(EDIT_ROWS["720p"][5])
  })

  it("reads the row an admin set, and refuses a price nobody set", () => {
    const id = geminiOmniEditCreditId("gemini-omni-video", 4, "1080p")
    expect(id).toBe("gemini-omni-video:1080p:vref:4s")
    expect(edit("1080p", 4, undefined, (row) => (row === id ? 777 : undefined))).toBe(777)
    expect(() => edit("1080p", 4, undefined, () => undefined)).toThrow(PriceNotConfiguredError)
  })

  it("bills the clip alone, and states the same price as the expected cost", () => {
    expect(billedRefVideoSeconds("gemini-omni-video", 8, 8)).toBe(8)
    for (const clipSec of [1, 3.2, 8.1, 10]) {
      expect(seedance2RefVideoExpectedBaseCredits({
        referenceTaskType: undefined, provider: "gemini-omni-video", resolution: "1080p", outputDurationSec: 8, autoDuration: false, durationsSec: [clipSec],
      }), `${clipSec} s`).toBe(edit("1080p", clipSec))
    }
  })

  it.each(["gemini-omni-video", "gemini-omni-flash"])("a %s edit whose clip could not be read settles on the clip delivered", async (provider) => {
    probe.durations.set("out", 4.04)
    const run = {
      provider, resolution: "720p", outputUrl: "out", referenceVideoUrls: ["clip"], durationsSec: [Number.NaN],
      requestedDuration: 8, referenceTaskType: undefined,
    }
    const seconds = await seedance2RefVideoActualSeconds(run)
    expect(await seedance2RefVideoActualBaseCredits(run, seconds)).toBe(EDIT_ROWS["720p"][3])
  })

  it("a quote states the clip's price, and a range while the clip is not made yet", () => {
    const quote = (over: Partial<Parameters<typeof seedance2RefVideoQuote>[0]>) => seedance2RefVideoQuote({
      provider: "gemini-omni-video", resolution: "720p", duration: 8, referenceTaskType: undefined, durationsSec: [], unknownClips: 0,
      charge: (_id, base) => base, ...over,
    })
    expect(quote({ durationsSec: [6] })).toEqual({ credits: 140, min: 140, exact: true })
    expect(quote({ unknownClips: 1 })).toEqual({ credits: 230, min: 30, exact: false })
    // A trim that starts later still costs a second at least.
    expect(quote({ unknownClips: 1, videoTrim: { start: 12, end: 15 } })).toEqual({ credits: 70, min: 30, exact: false })
  })
})
