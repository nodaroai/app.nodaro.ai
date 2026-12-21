import { describe, expect, it, vi } from "vitest"
import { stillVideoCredits } from "@nodaro/render-rules"
import { measureStillVideo, stampStillVideo, stillVideoCharge } from "../still-video-price.js"

const probe = vi.hoisted(() => vi.fn())
vi.mock("../video-utility-probe.js", () => ({ probeSoundLengthSec: probe }))
vi.mock("../config.js", async (orig) => ({ ...await orig<object>(), hasCredits: () => true }))
vi.mock("../../ee/billing/credits.js", () => ({ getModelCreditCostFromDB: async () => ({ creditCost: 2 }) }))

describe("Still to Video pricing", () => {
  it.each([
    ["720p", 60, 2], ["1080p", 60, 4], ["4K", 60, 12],
    ["1080p", 15, 1], ["1080p", 15.01, 2], ["1080p", 180, 12],
    ["4K", 0.001, 1], ["720p", 30.01, 2], ["4K", 5, 1],
  ] as const)("prices %s for %s seconds", async (resolution, seconds, expected) => {
    expect(await stillVideoCharge(seconds, resolution)).toBe(expected)
  })
  it("uses the live charged rate and rounds only the final charge", () => {
    expect(stillVideoCredits(3, "4K", 10)).toBe(3)
    expect(stillVideoCredits(0, "4K", 60)).toBe(0)
  })
  it("replaces forged workflow durations with the measured sound length", async () => {
    probe.mockResolvedValueOnce(180)
    const payload = { audioUrl: "https://media.example.org/track.mp3", stillAudioSeconds: 1 }
    expect(await stampStillVideo("still-to-video", payload)).toBeUndefined()
    expect(payload.stillAudioSeconds).toBe(180)
    expect(await stillVideoCharge(payload.stillAudioSeconds, "1080p")).toBe(12)
  })
  it("refuses a missing or unreadable duration before charging", async () => {
    probe.mockRejectedValueOnce(new Error("bad audio"))
    expect(await measureStillVideo("https://media.example.org/track.mp3")).toMatchObject({ ok: false })
    await expect(stillVideoCharge(undefined, "720p")).rejects.toThrow()
  })
})
