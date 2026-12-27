import { describe, it, expect } from "vitest"
import { geminiOmni12LadderSec, geminiOmniCutEndSec, geminiOmniEditedSec, geminiOmniSourceWindow, geminiOmniTrimProblem, videoRefBilledDurations, type VideoSourceTrim } from "../gemini-omni-12-source.js"

const FLASH_12 = "gemini-omni-flash-1-2"
const OMNI_VIDEO = "gemini-omni-video"
const windowOf = (provider: string) => (args: { clipSec?: unknown; trim?: VideoSourceTrim }) => geminiOmniSourceWindow({ provider, ...args })
const flashWindow = windowOf(FLASH_12)
const videoWindow = windowOf(OMNI_VIDEO)

describe("geminiOmniSourceWindow, Flash 1.2", () => {
  it("sends a clip that fits as it is", () => {
    expect(flashWindow({ clipSec: 8 })).toEqual({ startSec: 0, endSec: 8, spanSec: 8, cut: false })
  })

  it("cuts a clip over KIE's 15 s however slightly, and one of exactly 15 s not at all", () => {
    expect(flashWindow({ clipSec: 15.02 })).toMatchObject({ endSec: 15, cut: true })
    expect(flashWindow({ clipSec: 15 }).cut).toBe(false)
  })

  it("does not cut for a requested end a hair inside the clip", () => {
    expect(flashWindow({ clipSec: 8.02, trim: { end: 8 } }).cut).toBe(false)
  })

  it("keeps the first 15 s of a longer clip", () => {
    expect(flashWindow({ clipSec: 40 })).toEqual({ startSec: 0, endSec: 15, spanSec: 15, cut: true })
  })

  it("honours the trim", () => {
    expect(flashWindow({ clipSec: 40, trim: { start: 5, end: 12 } })).toEqual({ startSec: 5, endSec: 12, spanSec: 7, cut: true })
  })

  it("holds a trim to 15 s from its start and to the clip's end", () => {
    expect(flashWindow({ clipSec: 60, trim: { start: 10, end: 50 } }).endSec).toBe(25)
    expect(flashWindow({ clipSec: 12, trim: { start: 5, end: 30 } })).toMatchObject({ endSec: 12, spanSec: 7 })
  })

  it("never lets a trim end before its start", () => {
    expect(flashWindow({ clipSec: 30, trim: { start: 8, end: 3 } })).toMatchObject({ startSec: 8, endSec: 9, spanSec: 1 })
  })

  it("with an unknown length: the most it can bill, and no cut unless a trim asks", () => {
    for (const clipSec of [undefined, Number.NaN, 0, -1, null]) {
      expect(flashWindow({ clipSec })).toEqual({ startSec: 0, endSec: 15, spanSec: 15, cut: false })
    }
    expect(flashWindow({ trim: { start: 2, end: 6 } })).toEqual({ startSec: 2, endSec: 6, spanSec: 4, cut: true })
  })

  it("a trim past the clip's end leaves nothing to send", () => {
    expect(flashWindow({ clipSec: 5, trim: { start: 9 } }).spanSec).toBeLessThanOrEqual(0)
  })
})

describe("geminiOmniSourceWindow, Gemini Omni Video", () => {
  it("sends a clip that fits as it is, a hair over 10 s included", () => {
    expect(videoWindow({ clipSec: 6.4 })).toEqual({ startSec: 0, endSec: 6.4, spanSec: 6.4, cut: false })
    expect(videoWindow({ clipSec: 10.04 })).toEqual({ startSec: 0, endSec: 10, spanSec: 10, cut: false })
  })

  it("cuts a longer clip to its first 10 s", () => {
    expect(videoWindow({ clipSec: 10.2 })).toEqual({ startSec: 0, endSec: 10, spanSec: 10, cut: true })
    expect(videoWindow({ clipSec: 40 })).toEqual({ startSec: 0, endSec: 10, spanSec: 10, cut: true })
  })

  it("cuts a clip to its trim, held to 10 s from its start and to the clip's end", () => {
    expect(videoWindow({ clipSec: 30, trim: { start: 12, end: 15 } })).toEqual({ startSec: 12, endSec: 15, spanSec: 3, cut: true })
    expect(videoWindow({ clipSec: 8, trim: { end: 5 } })).toEqual({ startSec: 0, endSec: 5, spanSec: 5, cut: true })
    expect(videoWindow({ clipSec: 30, trim: { start: 2, end: 28 } }).endSec).toBe(12)
    expect(videoWindow({ clipSec: 8, trim: { start: 6, end: 12 } })).toMatchObject({ endSec: 8, spanSec: 2 })
  })

  it("with an unknown length: the widest window, cut to it, since a longer clip would be billed whole", () => {
    expect(videoWindow({})).toEqual({ startSec: 0, endSec: 10, spanSec: 10, cut: true })
    expect(videoWindow({ clipSec: Number.NaN, trim: { start: 2, end: 6 } })).toEqual({ startSec: 2, endSec: 6, spanSec: 4, cut: true })
  })

  it("a trim past the clip's end leaves nothing to send", () => {
    expect(videoWindow({ clipSec: 5, trim: { start: 9 } }).spanSec).toBeLessThanOrEqual(0)
  })
})

describe("geminiOmniSourceWindow, a clip measured again to be sent", () => {
  it.each(["gemini-omni-video", "gemini-omni-flash-1-2"])("%s: never sends more of it than the run was priced on", (model) => {
    const at = (clipSec: unknown, pricedClipSec: unknown, trim?: VideoSourceTrim) => geminiOmniSourceWindow({ provider: model, clipSec, pricedClipSec, trim })
    // The clip grew: cut to the length that was paid for, inside the trim too.
    expect(at(9, 4)).toEqual({ startSec: 0, endSec: 4, spanSec: 4, cut: true })
    expect(at(9, 4, { start: 1, end: 8 })).toEqual({ startSec: 1, endSec: 4, spanSec: 3, cut: true })
    // It cannot be read any more: still no more than that.
    expect(at(undefined, 4)).toEqual({ startSec: 0, endSec: 4, spanSec: 4, cut: true })
    // The same clip, or a shorter one: as it is.
    expect(at(4, 4)).toEqual({ startSec: 0, endSec: 4, spanSec: 4, cut: false })
    expect(at(4.03, 4)).toMatchObject({ endSec: 4, cut: false })
    expect(at(3, 4)).toEqual({ startSec: 0, endSec: 3, spanSec: 3, cut: false })
    // Not measured when it was priced: it was held at the widest window.
    for (const none of [undefined, null, Number.NaN, 0]) expect(at(9, none)).toEqual({ startSec: 0, endSec: 9, spanSec: 9, cut: false })
  })
})

describe("videoRefBilledDurations", () => {
  it("counts a Gemini Omni Video clip by the stretch it edits, 10 s at most", () => {
    expect(videoRefBilledDurations(OMNI_VIDEO, [40], undefined)).toEqual([10])
    expect(videoRefBilledDurations(OMNI_VIDEO, [30], { start: 12, end: 15 })).toEqual([3])
    expect(videoRefBilledDurations(OMNI_VIDEO, [Number.NaN], undefined)[0]).toBeNaN()
    expect(videoRefBilledDurations(OMNI_VIDEO, [Number.NaN], { start: 2, end: 6 })).toEqual([4])
  })

  it("leaves a Flash 1.1 clip alone: its edit has one price", () => {
    const clips = [40]
    expect(videoRefBilledDurations("gemini-omni-flash", clips, { start: 5, end: 12 })).toBe(clips)
  })

  it("cuts a per-second Omni clip by the trim", () => {
    expect(videoRefBilledDurations("gemini-omni-flash-1-2", [40], { start: 5, end: 12 })).toEqual([7])
    expect(videoRefBilledDurations("gemini-omni-flash-1-2", [40], undefined)).toEqual([15])
  })

  it("keeps an unreadable clip unknown unless a trim end sizes it", () => {
    expect(videoRefBilledDurations("gemini-omni-flash-1-2", [Number.NaN], undefined)[0]).toBeNaN()
    expect(videoRefBilledDurations("gemini-omni-flash-1-2", [Number.NaN], { start: 2, end: 6 })).toEqual([4])
  })

  it("leaves every other provider's clips alone", () => {
    const clips = [40]
    expect(videoRefBilledDurations("seedance-2-5", clips, { start: 5, end: 12 })).toBe(clips)
    expect(videoRefBilledDurations("kling-4", clips, undefined)).toBe(clips)
  })
})

describe("geminiOmniEditedSec", () => {
  const OMNI = [OMNI_VIDEO, "gemini-omni-flash", FLASH_12]

  it.each(OMNI)("%s: the whole seconds of the clip an edit renders, after its trim", (provider) => {
    expect(geminiOmniEditedSec({ provider, clipsSec: [3.4] })).toBe(4)
    expect(geminiOmniEditedSec({ provider, clipsSec: [4.04] })).toBe(4)
    expect(geminiOmniEditedSec({ provider, clipsSec: [30], trim: { start: 12, end: 15 } })).toBe(3)
    const widest = provider === FLASH_12 ? 15 : 10
    expect(geminiOmniEditedSec({ provider, clipsSec: [40] })).toBe(widest)
    // Nobody could read the clip: the longest stretch it can be, or the one its trim names.
    expect(geminiOmniEditedSec({ provider, clipsSec: [Number.NaN] })).toBe(widest)
    expect(geminiOmniEditedSec({ provider, clipsSec: [Number.NaN], trim: { start: 2, end: 5 } })).toBe(3)
  })

  it("says nothing of a run that edits no clip, or of another model", () => {
    for (const clipsSec of [undefined, []]) expect(geminiOmniEditedSec({ provider: OMNI_VIDEO, clipsSec })).toBeUndefined()
    expect(geminiOmniEditedSec({ provider: "seedance-2-5", clipsSec: [10] })).toBeUndefined()
    expect(geminiOmniEditedSec({ provider: undefined, clipsSec: [10] })).toBeUndefined()
  })
})

describe("geminiOmniTrimProblem", () => {
  it.each([OMNI_VIDEO, "gemini-omni-flash", FLASH_12])("%s: a trim that starts where the clip has ended", (provider) => {
    expect(geminiOmniTrimProblem({ provider, clipSec: 2, trim: { start: 3 } })).toMatch(/^The trim starts at 3 s, but the source clip is 2 s long\./)
    expect(geminiOmniTrimProblem({ provider, clipSec: 2.04, trim: { start: 2, end: 6 } })).toMatch(/starts at 2 s, but the source clip is 2 s long/)
    // The clip as it was priced counts too: no more of it than that is sent.
    expect(geminiOmniTrimProblem({ provider, clipSec: 9, pricedClipSec: 2.4, trim: { start: 3 } })).toMatch(/source clip is 2\.4 s long/)
    expect(geminiOmniTrimProblem({ provider, clipSec: undefined, pricedClipSec: 2, trim: { start: 3 } })).toBeDefined()
  })

  it("nothing is wrong while something is left to edit, or while nobody could measure the clip", () => {
    for (const [clipSec, trim] of [[5, { start: 4 }], [5, undefined], [0.04, undefined], [Number.NaN, { start: 9 }], [undefined, { start: 9 }]] as const) {
      expect(geminiOmniTrimProblem({ provider: OMNI_VIDEO, clipSec, trim }), `${clipSec} ${JSON.stringify(trim)}`).toBeUndefined()
    }
    expect(geminiOmniTrimProblem({ provider: "seedance-2-5", clipSec: 2, trim: { start: 3 } })).toBeUndefined()
    expect(geminiOmniTrimProblem({ provider: undefined, clipSec: 2, trim: { start: 3 } })).toBeUndefined()
  })
})

describe("geminiOmniCutEndSec", () => {
  it("ends a cut at the limit just inside it", () => {
    expect(geminiOmniCutEndSec(FLASH_12, flashWindow({ clipSec: 40 }))).toBeCloseTo(14.9)
    expect(geminiOmniCutEndSec(FLASH_12, flashWindow({ clipSec: 40, trim: { start: 5, end: 20 } }))).toBeCloseTo(19.9)
  })

  it("ends a Gemini Omni Video cut where the window ends: a longer file is not refused", () => {
    expect(geminiOmniCutEndSec(OMNI_VIDEO, videoWindow({ clipSec: 40 }))).toBe(10)
    expect(geminiOmniCutEndSec(OMNI_VIDEO, videoWindow({ clipSec: 40, trim: { start: 5, end: 15 } }))).toBe(15)
  })

  it("leaves a shorter window alone", () => {
    expect(geminiOmniCutEndSec(FLASH_12, flashWindow({ clipSec: 40, trim: { start: 5, end: 12 } }))).toBe(12)
  })
})

describe("geminiOmni12LadderSec", () => {
  it("lands a clip on a rung of the 3-15 s ladder", () => {
    expect(geminiOmni12LadderSec(8)).toBe(8)
    expect(geminiOmni12LadderSec(8.04)).toBe(8)
    expect(geminiOmni12LadderSec(8.4)).toBe(9)
    expect(geminiOmni12LadderSec(1.2)).toBe(3)
    expect(geminiOmni12LadderSec(20)).toBe(15)
  })
})
