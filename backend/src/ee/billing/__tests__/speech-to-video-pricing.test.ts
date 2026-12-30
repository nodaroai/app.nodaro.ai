// @test-units-by-name prices only the nodes it names (speech-to-video, lip-sync)
/**
 * Speech to Video is priced by the length of the clip it renders, its frames
 * counted at no more than 16 a second, one row per resolution and whole second;
 * InfiniTalk by its resolution, at the longest audio it takes (15 s). What an
 * estimate quotes is the row the run is held on.
 */
import { describe, expect, it } from "vitest"
import {
  SPEECH_TO_VIDEO_FPS,
  SPEECH_TO_VIDEO_FRAMES,
  SPEECH_TO_VIDEO_RESOLUTIONS,
  SPEECH_TO_VIDEO_SECONDS,
  getLipSyncMaxAudioSeconds,
  speechToVideoRun,
} from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../credits.js"

/** The rows of 3 to 10 s, and the KIE credits a second they follow. */
const SPEECH_TO_VIDEO_ROWS = {
  "480p": { rate: 12, credits: [90, 120, 150, 180, 210, 240, 270, 300] },
  "580p": { rate: 18, credits: [140, 180, 230, 270, 320, 360, 410, 450] },
  "720p": { rate: 24, credits: [180, 240, 300, 360, 420, 480, 540, 600] },
} as const
const row = (kieCreditsPerSec: number, seconds: number) => Math.ceil((kieCreditsPerSec * seconds * 2.5) / 10) * 10

describe("speech-to-video rows", () => {
  it.each(SPEECH_TO_VIDEO_RESOLUTIONS)("%s: one per second from 3 to 10 s, at the rate per second", (resolution) => {
    const { rate, credits } = SPEECH_TO_VIDEO_ROWS[resolution]
    const { min, max } = SPEECH_TO_VIDEO_SECONDS
    expect([min, max, credits.length]).toEqual([3, 10, 8])
    credits.forEach((expected, i) => {
      expect(STATIC_CREDIT_COSTS[`speech-to-video:${resolution}:${min + i}s`], `${min + i} s`).toBe(expected)
      expect(expected).toBe(row(rate, min + i))
    })
  })

  it("there are no others but the three ids of older saved work, at the price of the default 5 s run", () => {
    const ids = Object.keys(STATIC_CREDIT_COSTS).filter((id) => id.split(":")[0] === "speech-to-video")
    expect(ids).toHaveLength(24 + 3)
    for (const [older, resolution] of [["speech-to-video", "480p"], ["speech-to-video:580p", "580p"], ["speech-to-video:720p", "720p"]] as const) {
      expect(STATIC_CREDIT_COSTS[older], older).toBe(STATIC_CREDIT_COSTS[`speech-to-video:${resolution}:5s`])
    }
  })

  it("every setting the node offers, and every one the API takes, has a row", () => {
    const { min, max } = SPEECH_TO_VIDEO_FRAMES
    for (const resolution of [undefined, ...SPEECH_TO_VIDEO_RESOLUTIONS]) {
      for (const numFrames of [undefined, 16, 81, ...Array.from({ length: max - min + 1 }, (_, i) => min + i)]) {
        for (let fps = SPEECH_TO_VIDEO_FPS.min; fps <= SPEECH_TO_VIDEO_FPS.max; fps++) {
          const { creditId } = speechToVideoRun({ resolution, numFrames, fps })
          expect(STATIC_CREDIT_COSTS[creditId], creditId).toBeGreaterThan(0)
        }
      }
    }
  })

  it("a workflow estimate quotes the row the run is held on", () => {
    for (const data of [{}, { resolution: "720p" }, { resolution: "580p", numFrames: 40, fps: 24 }, { fps: 8 }]) {
      expect(getNodeModelIdentifier({ type: "speech-to-video", data })).toBe(speechToVideoRun(data).creditId)
    }
  })
})

describe("infinitalk's rows without a length", () => {
  it("are the longest audio the model takes, at each resolution's rate per second", () => {
    const longest = getLipSyncMaxAudioSeconds("infinitalk")
    expect(STATIC_CREDIT_COSTS["infinitalk:480p"]).toBe(120)
    expect(STATIC_CREDIT_COSTS["infinitalk:720p"]).toBe(450)
    expect([row(3, longest), row(12, longest)]).toEqual([120, 450])
  })

  it("no resolution is priced at the 720p it renders, by its own id and by the older bare one", () => {
    const quoted = (resolution?: string) => getNodeModelIdentifier({ type: "lip-sync", data: { provider: "infinitalk", ...(resolution && { resolution }) } })
    expect([quoted(), quoted("720p"), quoted("480p")]).toEqual(["infinitalk:720p:15s", "infinitalk:720p:15s", "infinitalk:480p:15s"])
    expect(STATIC_CREDIT_COSTS["infinitalk"]).toBe(STATIC_CREDIT_COSTS["infinitalk:720p"])
    // A run whose audio is not known yet, and the older ids a saved job names: one price.
    expect([quoted(), quoted("480p")].map((id) => STATIC_CREDIT_COSTS[id])).toEqual([STATIC_CREDIT_COSTS["infinitalk:720p"], STATIC_CREDIT_COSTS["infinitalk:480p"]])
  })
})
