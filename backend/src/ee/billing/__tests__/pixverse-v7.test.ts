// @test-units-by-name reads only PixVerse V7 rows
import { expect, it } from "vitest"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { seedance2RefVideoBaseCreditsFromDurations } from "../seedance2-ref-video-credits.js"

const provider = "pixverse-v7"
it("prices every billed second and keeps audio free", () => {
  for (const [resolution, rate] of Object.entries({ "480p": 18, "720p": 35.5, "1080p": 71, "2k": 133.5 })) {
    for (let duration = 3; duration <= 90; duration++) {
      for (const sound of [false, true]) {
        const id = videoGenerationCreditId({ provider, duration, resolution, sound, hasVideoRef: duration > 60 })
        expect(id).toBe(`${provider}:${duration}s:${resolution}`)
        expect(STATIC_CREDIT_COSTS[id]).toBe(Math.ceil(duration * rate / 10) * 10)
      }
    }
  }
  expect(videoGenerationCreditId({ provider })).toBe("pixverse-v7:10s:1080p")
})
it("rounds a combined input once and holds the maximum for an unreadable clip", () => {
  const price = (durationsSec: number[]) => seedance2RefVideoBaseCreditsFromDurations({
    provider, resolution: "2k", outputDurationSec: 60, requestedDuration: 60, referenceTaskType: undefined, durationsSec,
  })
  expect(price([3.2, 3.3])).toBe(8950)
  expect(price([15, 15])).toBe(12020)
  expect(price([NaN])).toBe(12020)
})

it("maps a Fusion send back to the full reservation row using only the measured durations", async () => {
  const { defaultSendChargeRowId } = await import("../default-send-charge.js")
  const body = {
    duration: 60, quality: "2k",
    video_references: [{ video_url: "a", duration: 1 }, { video_url: "b", duration: 1 }],
  }
  expect(defaultSendChargeRowId(provider, body, { referenceVideoSec: [3.2, 3.3] })).toBe("pixverse-v7:67s:2k")
  expect(defaultSendChargeRowId(provider, body)).toBe("pixverse-v7:90s:2k")
})
