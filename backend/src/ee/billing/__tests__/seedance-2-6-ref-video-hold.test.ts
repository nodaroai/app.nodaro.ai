/**
 * A Seedance 2.6 / 2.6 Flash run with a reference video, served only by a
 * route (decided 2026-12-21): the route takes an edit only when the run
 * declares one (its own mode), so a run that declares none renders the length
 * it asked for, whatever its clips' lengths. Its hold, its quote and its
 * length estimate all read that length; only a declared Flash edit follows
 * its clip, and it is billed on that clip alone, in and out, whatever length
 * comes back (decided 2026-12-22). (Seedance 2.5, which the default provider
 * may turn into an edit on its own, keeps holding the longer of the two.)
 */
import { describe, expect, it } from "vitest"
import { refVideoRunRendersRequestedLength } from "@nodaro/shared/models"
import { referenceClipOutputSec } from "@nodaro/render-rules"
import {
  billedRefVideoSeconds,
  seedance2RefVideoBaseCredits,
  seedance2RefVideoBaseCreditsFromDurations,
  seedance2RefVideoHeldOutputSec,
} from "../seedance2-ref-video-credits.js"
import { seedance2RefVideoQuote, seedance2RefVideoQuoteBasis } from "../seedance2-ref-video-quote.js"

const charge = (_identifier: string, base: number) => base

describe("a reference-video run that declares no edit renders its requested length", () => {
  it.each([
    ["seedance-2-6", undefined, true],
    ["seedance-2-6-flash", undefined, true],
    ["seedance-2-6-flash", "reference", true],
    // A declared Flash edit renders its clip's own length.
    ["seedance-2-6-flash", "edit", false],
    // Seedance 2.6 lists no edit: a declaration of one is not its run's.
    ["seedance-2-6", "edit", true],
    // Unchanged: the default provider may make a 2.5 run an edit by itself.
    ["seedance-2-5", undefined, false],
    ["seedance-2-5-flash", undefined, false],
  ])("%s, declaring %s: %s", (provider, task, renders) => {
    expect(refVideoRunRendersRequestedLength(provider, task)).toBe(renders)
  })

  it("Seedance 2.6 at 4K, 8 s asked, one 30 s clip: held on 8 s out and 30 s in (38 s), never 60", () => {
    const run = { provider: "seedance-2-6", resolution: "4k", outputDurationSec: 8, requestedDuration: 8, referenceTaskType: undefined }
    expect(seedance2RefVideoHeldOutputSec({ ...run, durationsSec: [30] })).toBe(8)
    expect(billedRefVideoSeconds("seedance-2-6", 8, 30)).toBe(38)
    const held = seedance2RefVideoBaseCreditsFromDurations({ ...run, durationsSec: [30] })
    expect(held).toBe(seedance2RefVideoBaseCredits({ provider: "seedance-2-6", resolution: "4k", outputDurationSec: 8, inputVideoDurationSec: 30 }))
    expect(held).toBeLessThan(seedance2RefVideoBaseCredits({ provider: "seedance-2-6", resolution: "4k", outputDurationSec: 30, inputVideoDurationSec: 30 }))
  })

  it.each([
    ["seedance-2-6", "4k", undefined],
    ["seedance-2-6-flash", "720p", undefined],
    ["seedance-2-6-flash", "1080p", "reference"],
  ])("%s at %s (declaring %s), 8 s asked, a 30 s clip: estimate length === quote === hold", (provider, resolution, referenceTaskType) => {
    const held = seedance2RefVideoBaseCreditsFromDurations({ provider, resolution, outputDurationSec: 8, requestedDuration: 8, referenceTaskType, durationsSec: [30] })
    // The quote (`POST /v1/credits/seedance-ref-estimate`, the workflow estimate and the reservation's own quote).
    const quote = seedance2RefVideoQuote({ provider, resolution, duration: 8, durationsSec: [30], unknownClips: 0, referenceTaskType, charge })
    expect(quote).toEqual({ credits: held, min: held, exact: true })
    // The route-quoted plan (`plannedReferencePrice`) asks the route for the requested output seconds on a run that is not an edit.
    const basis = seedance2RefVideoQuoteBasis({ provider, resolution, duration: 8, referenceTaskType }, [30])
    expect(basis.priceArgs.outputDurationSec).toBe(8)
    expect(seedance2RefVideoHeldOutputSec({ ...basis.priceArgs, durationsSec: [30] })).toBe(basis.priceArgs.outputDurationSec)
    // The editor's length estimate of the clip it makes.
    expect(referenceClipOutputSec(provider, 8, 8, [30], referenceTaskType)).toBe(8)
  })

  it("a declared Flash edit may render its clip's length (Auto: the clip rounded up plus a second), and is billed on the clip alone, in and out", () => {
    // The length the steps after it are quoted on.
    expect(seedance2RefVideoHeldOutputSec({ provider: "seedance-2-6-flash", outputDurationSec: 15, requestedDuration: -1, referenceTaskType: "edit", durationsSec: [12.2] })).toBe(14)
    expect(referenceClipOutputSec("seedance-2-6-flash", 15, -1, [12.2], "edit")).toBe(14)
    // The seconds it is held, quoted and charged on: 12.2 in and 12.2 out, never the 14 s it may render (decided 2026-12-22).
    const held = seedance2RefVideoBaseCreditsFromDurations({ provider: "seedance-2-6-flash", resolution: "1080p", outputDurationSec: 15, requestedDuration: -1, referenceTaskType: "edit", durationsSec: [12.2] })
    expect(held).toBe(seedance2RefVideoBaseCredits({ provider: "seedance-2-6-flash", resolution: "1080p", outputDurationSec: 12.2, inputVideoDurationSec: 12.2 }))
    expect(seedance2RefVideoQuote({ provider: "seedance-2-6-flash", resolution: "1080p", duration: -1, durationsSec: [12.2], unknownClips: 0, referenceTaskType: "edit", charge }))
      .toEqual({ credits: held, min: held, exact: true })
  })

  it("Seedance 2.5 keeps holding the longer of the two", () => {
    expect(seedance2RefVideoHeldOutputSec({ provider: "seedance-2-5", outputDurationSec: 8, requestedDuration: 8, referenceTaskType: undefined, durationsSec: [30] })).toBe(30)
  })
})
