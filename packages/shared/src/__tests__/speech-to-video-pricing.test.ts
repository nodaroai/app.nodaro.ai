import { describe, it, expect } from "vitest"
import {
  SPEECH_TO_VIDEO_FPS,
  SPEECH_TO_VIDEO_FRAMES,
  SPEECH_TO_VIDEO_RESOLUTIONS,
  SPEECH_TO_VIDEO_SECONDS,
  speechToVideoRun,
} from "../speech-to-video-pricing.js"

const range = (min: number, max: number, step = 1) => Array.from({ length: Math.floor((max - min) / step) + 1 }, (_, i) => min + i * step)

describe("speechToVideoRun", () => {
  it("a run that names nothing is a 5 s clip at 480p: 80 frames at 16 a second", () => {
    expect(speechToVideoRun({})).toEqual({ resolution: "480p", numFrames: 80, fps: 16, pricedSec: 5, seconds: 5, creditId: "speech-to-video:480p:5s" })
  })

  it("reads each lever on its own: one left out is its default", () => {
    expect(speechToVideoRun({ resolution: "720p" })).toMatchObject({ numFrames: 80, fps: 16, creditId: "speech-to-video:720p:5s" })
    expect(speechToVideoRun({ numFrames: 48 })).toMatchObject({ resolution: "480p", fps: 16, creditId: "speech-to-video:480p:3s" })
    expect(speechToVideoRun({ fps: 8 })).toMatchObject({ resolution: "480p", numFrames: 80, creditId: "speech-to-video:480p:10s" })
  })

  it.each([
    [{ resolution: "720p", numFrames: 64, fps: 16 }, "speech-to-video:720p:4s"],
    [{ resolution: "580p", numFrames: 40, fps: 16 }, "speech-to-video:580p:3s"],
    [{ resolution: "480p", numFrames: 80, fps: 24 }, "speech-to-video:480p:5s"],
  ])("the docs' worked example %o is priced on %s", (levers, creditId) => {
    expect(speechToVideoRun(levers).creditId).toBe(creditId)
  })

  it("a frame rate above 16 makes a shorter clip at the price of 16: the frames may be billed as 16 a second", () => {
    for (const fps of [16, 17, 20, 24]) {
      expect(speechToVideoRun({ fps }), String(fps)).toMatchObject({ fps, pricedSec: 5, seconds: 5 })
      expect(speechToVideoRun({ numFrames: 40, fps }), String(fps)).toMatchObject({ fps, pricedSec: 2.5, seconds: 3 })
    }
    // Below 16 the clip is longer, and priced at its length.
    expect(speechToVideoRun({ fps: 15 })).toMatchObject({ seconds: 6 })
    expect(speechToVideoRun({ numFrames: 40, fps: 8 })).toMatchObject({ pricedSec: 5, seconds: 5 })
  })

  it("every setting the node offers is priced at no less than it renders, rounded up, on a length in the price table", () => {
    const seen = new Set<number>()
    for (const resolution of SPEECH_TO_VIDEO_RESOLUTIONS) {
      for (const numFrames of range(SPEECH_TO_VIDEO_FRAMES.min, SPEECH_TO_VIDEO_FRAMES.max, SPEECH_TO_VIDEO_FRAMES.step)) {
        for (const fps of range(SPEECH_TO_VIDEO_FPS.min, SPEECH_TO_VIDEO_FPS.max)) {
          const run = speechToVideoRun({ resolution, numFrames, fps })
          // A setting on offer is sent as it is.
          expect(run).toMatchObject({ resolution, numFrames, fps })
          // The clip's own length, and the length of its frames at the model's 16 a second.
          const longest = Math.max(numFrames / fps, numFrames / SPEECH_TO_VIDEO_FPS.default)
          expect(run.pricedSec).toBe(longest)
          expect(run.seconds).toBeGreaterThanOrEqual(longest)
          expect(run.seconds - 1).toBeLessThan(longest)
          expect(run.creditId).toBe(`speech-to-video:${resolution}:${run.seconds}s`)
          seen.add(run.seconds)
        }
      }
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(range(SPEECH_TO_VIDEO_SECONDS.min, SPEECH_TO_VIDEO_SECONDS.max))
  })

  it("a value off the list runs, and is priced, at the nearest the model takes", () => {
    // Older saved work and API calls: 16 to 81 frames.
    expect(speechToVideoRun({ numFrames: 81 })).toMatchObject({ numFrames: 80, seconds: 5 })
    expect(speechToVideoRun({ numFrames: 16 })).toMatchObject({ numFrames: 40, seconds: 3 })
    expect(speechToVideoRun({ numFrames: 50 })).toMatchObject({ numFrames: 52, seconds: 4 })
    expect(speechToVideoRun({ fps: 4 })).toMatchObject({ fps: 8, seconds: 10 })
    expect(speechToVideoRun({ fps: 60 })).toMatchObject({ fps: 24, seconds: 5 })
    expect(speechToVideoRun({ resolution: "1080p" }).resolution).toBe("480p")
  })

  it("holds the inference steps to the 2 to 40 the model takes, and names none for a run that does not: they move no price", () => {
    const { creditId } = speechToVideoRun({})
    for (const [asked, sent] of [[50, 40], [41, 40], [40, 40], [27, 27], ["27", 27], [2, 2], [1, 2], [0, 2], [undefined, undefined], [null, undefined], ["many", undefined]] as const) {
      expect(speechToVideoRun({ inferenceSteps: asked }), String(asked)).toMatchObject({ inferenceSteps: sent, creditId })
    }
  })

  it("reads a number written as text, and an unreadable one as left out", () => {
    expect(speechToVideoRun({ numFrames: "64", fps: "8" })).toMatchObject({ numFrames: 64, fps: 8, seconds: 8 })
    for (const numFrames of ["", "  ", "many", null, NaN, {}, []]) {
      expect(speechToVideoRun({ numFrames, fps: numFrames }), JSON.stringify(numFrames)).toEqual(speechToVideoRun({}))
    }
  })
})
