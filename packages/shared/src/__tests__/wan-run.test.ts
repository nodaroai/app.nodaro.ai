import { describe, expect, it } from "vitest"
import { buildVideoCreditModelIdentifier, videoGenerationCreditId } from "../credit-identifiers.js"
import { getModel } from "../model-catalog.js"
import type { WiredVideoStart } from "../node-refs.js"
import { generateVideoQuoteLane } from "../video-quote-lane.js"
import { wanRun, type WanRunLane } from "../wan-run.js"

const LANES: ReadonlyArray<{ provider: string; lane: WanRunLane; head: string; durations: number[]; resolutions: string[]; fill: string }> = [
  { provider: "wan-i2v", lane: "image-to-video", head: "wan-i2v", durations: [5, 10, 15], resolutions: ["720p", "1080p"], fill: "720p" },
  { provider: "wan", lane: "text-to-video", head: "wan-t2v", durations: [5, 10, 15], resolutions: ["720p", "1080p"], fill: "1080p" },
  { provider: "wan", lane: "video-to-video", head: "wan", durations: [5, 10], resolutions: ["720p", "1080p"], fill: "1080p" },
  { provider: "wan-flash", lane: "video-to-video", head: "wan-flash", durations: [5, 10], resolutions: ["720p", "1080p"], fill: "1080p" },
  { provider: "wan-turbo", lane: "image-to-video", head: "wan-turbo", durations: [5], resolutions: ["480p", "720p"], fill: "480p" },
  { provider: "wan-turbo", lane: "text-to-video", head: "wan-turbo-t2v", durations: [5], resolutions: ["480p", "720p"], fill: "720p" },
]

describe("wanRun", () => {
  it.each(LANES)("$provider $lane: every length and resolution is its own row", ({ provider, lane, head, durations, resolutions }) => {
    const listed = new Set(getModel(provider)!.pricing.map((row) => row.identifier))
    for (const duration of durations) {
      for (const resolution of resolutions) {
        const run = wanRun(provider, lane, { duration, resolution })!
        expect(run).toMatchObject({ durationSec: duration, resolution, creditId: `${head}:${duration}s:${resolution}` })
        expect(listed).toContain(run.creditId)
      }
    }
  })

  it.each(LANES)("$provider $lane: a setting left out, or not offered, is what the model renders", ({ provider, lane, head, durations, resolutions, fill }) => {
    const byDefault = `${head}:5s:${fill}`
    expect(wanRun(provider, lane, {})!.creditId).toBe(byDefault)
    expect(wanRun(provider, lane, { duration: -1, resolution: "best" })!.creditId).toBe(byDefault)
    expect(wanRun(provider, lane, { duration: "nonsense", resolution: 7 })!.creditId).toBe(byDefault)
    // A size the model does not offer is the nearest one it does, never the lane's default.
    for (const low of ["360p", "480p"]) expect(wanRun(provider, lane, { resolution: low })!.resolution, low).toBe(resolutions[0])
    for (const high of ["1080p", "2k", "4K"]) expect(wanRun(provider, lane, { resolution: high })!.resolution, high).toBe(resolutions.at(-1))
    expect(wanRun(provider, lane, { duration: 99 })!.durationSec).toBe(durations.at(-1))
    expect(wanRun(provider, lane, { duration: "5", resolution: "720P" })!.resolution).toBe("720p")
  })

  it("Wan 2.6 Flash prices its audio, on only when it is true", () => {
    for (const duration of ["5", "10"]) {
      for (const resolution of ["720p", "1080p"]) {
        const row = `wan-flash:${duration}s:${resolution}`
        expect(wanRun("wan-flash", "video-to-video", { duration, resolution, audio: true })).toMatchObject({ audio: true, creditId: `${row}:audio` })
        for (const audio of [false, undefined, "true"]) {
          expect(wanRun("wan-flash", "video-to-video", { duration, resolution, audio })).toMatchObject({ audio: false, creditId: row })
        }
      }
    }
    // A model with no audio setting never carries one.
    expect(wanRun("wan", "video-to-video", { audio: true })).toEqual({ durationSec: 5, resolution: "1080p", creditId: "wan:5s:1080p" })
  })

  it("no other model is read", () => {
    for (const provider of ["wan-3", "wan-2.7-i2v", "wan-videoedit", "happywan", "kling-3.0"]) {
      expect(wanRun(provider, "image-to-video", {}), provider).toBeUndefined()
      expect(wanRun(provider, "video-to-video", {}), provider).toBeUndefined()
    }
    expect(wanRun("wan-i2v", "video-to-video", {})).toBeUndefined()
  })
})

describe("the credit id of a Wan generation", () => {
  it("is the run's own row on both lanes", () => {
    for (const { provider, lane } of LANES.filter((l) => l.lane !== "video-to-video")) {
      for (const duration of [undefined, 5, 10, 15]) {
        for (const resolution of [undefined, "480p", "720p", "1080p"]) {
          expect(buildVideoCreditModelIdentifier(provider, duration, undefined, lane as "text-to-video", undefined, resolution))
            .toBe(wanRun(provider, lane, { duration, resolution })!.creditId)
        }
      }
    }
  })

  it("a Generate Video node is quoted on the lane its wires run, where it renders another resolution", () => {
    const quote = (provider: string, start: WiredVideoStart | undefined) =>
      videoGenerationCreditId({ provider, nodeType: generateVideoQuoteLane(provider, start), duration: 5 })
    // Either id of Wan 2.6 names both runs: the run takes the id of its lane.
    for (const provider of ["wan-i2v", "wan"]) {
      expect(quote(provider, "frame"), provider).toBe("wan-i2v:5s:720p")
      // It takes no reference image: with only those wired it runs from text.
      for (const start of ["images", "text", undefined] as const) expect(quote(provider, start), `${provider} ${start}`).toBe("wan-t2v:5s:1080p")
    }
    expect([quote("wan-turbo", "frame"), quote("wan-turbo", "text")]).toEqual(["wan-turbo:5s:480p", "wan-turbo-t2v:5s:720p"])
  })
})
