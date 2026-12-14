import { beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ probe: vi.fn(), rate: vi.fn(), postProbe: vi.fn(), credits: { on: true } }))
vi.mock("../../providers/video/ffmpeg-utils.js", () => ({ probeMediaDuration: mocks.probe }))
vi.mock("../../providers/elevenlabs/dubbing-project.js", () => ({ validateProjectDubbing: vi.fn() }))
vi.mock("../app-settings.js", () => ({ getAppSettings: async () => ({ cost_markup_percent: 10 }) }))
vi.mock("../../ee/billing/credits.js", () => ({ getModelCreditBaseCost: mocks.rate }))
vi.mock("../config.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), hasCredits: () => mocks.credits.on }))
vi.mock("../../services/workflow-engine/video-analysis-post-probe.js", () => ({ probeSocialPostDurationSec: mocks.postProbe }))
import { projectDubbingCreditOverride, stampDubbingDuration } from "../dubbing-pricing.js"
import { BOX_SHORTAGE_MESSAGE, causedByResourceShortage } from "../../providers/video/ffmpeg-shortage-retry.js"

beforeEach(() => {
  mocks.probe.mockReset()
  mocks.postProbe.mockReset()
  mocks.rate.mockReset()
  mocks.credits.on = true
})

describe("Hebrew (the project lane)", () => {
  it("reserves every started minute using the project rate and trusted duration", async () => {
    mocks.probe.mockResolvedValue(61)
    mocks.rate.mockResolvedValue({ creditCost: 1100 })
    const payload = { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4", probedDurationSec: 1 }
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(2420)
    expect(payload.probedDurationSec).toBe(61)
    expect(mocks.rate).toHaveBeenCalledWith("elevenlabs-dubbing-v2")
  })
  it("stamps the length as measured, never rounded up: a re-encoded 60 s cut held for one minute is limited and recorded as one", async () => {
    mocks.probe.mockResolvedValue(60.011)
    mocks.rate.mockResolvedValue({ creditCost: 1100 })
    const payload: Record<string, unknown> = { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4" }
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(1210)
    expect(payload.probedDurationSec).toBe(60.011)
  })
  it.each([0, NaN, 1801])("rejects an unpriceable span before reserving: %s", async (duration) => {
    mocks.probe.mockResolvedValue(duration)
    await expect(projectDubbingCreditOverride("dubbing", { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4" })).rejects.toThrow("30 minutes")
  })
  // A workflow run's Hebrew dub: its probe the server was too busy to run fails
  // the node in the busy sentence, never in ffprobe's own words.
  it("a probe the server was too busy to run fails in the busy sentence (its cause kept); any other failure, and a timeout, as they are", async () => {
    const busy = Object.assign(new Error("ffprobe failed: spawn ffprobe EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true })
    mocks.probe.mockRejectedValue(busy)
    const err = await projectDubbingCreditOverride("dubbing", { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4" }).catch((e: unknown) => e)
    expect((err as Error).message).toBe(BOX_SHORTAGE_MESSAGE)
    expect((err as Error).cause).toBe(busy)
    expect(causedByResourceShortage(err)).toBe(true)
    const unreadable = Object.assign(new Error("ffprobe failed: moov atom not found"), { killed: false, timedOut: false })
    mocks.probe.mockRejectedValue(unreadable)
    expect(await projectDubbingCreditOverride("dubbing", { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4" }).catch((e: unknown) => e)).toBe(unreadable)
    const timedOut = Object.assign(new Error("ffprobe failed: Command failed"), { killed: true, timedOut: true, resourceShortage: true })
    mocks.probe.mockRejectedValue(timedOut)
    expect(await projectDubbingCreditOverride("dubbing", { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4" }).catch((e: unknown) => e)).toBe(timedOut)
  })
  it("is never stamped by the every-language step (its own override probes)", async () => {
    const payload: Record<string, unknown> = { targetLanguage: "he", videoUrl: "https://r2.example/video.mp4" }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(mocks.probe).not.toHaveBeenCalled()
    expect(payload.reservedCeiling).toBeUndefined()
  })
})

// Every other language: the workflow run used to reserve the bare one-minute
// row whatever the length. It now prices the span the route would — the
// measured span, or the 30-minute ceiling held and settled at delivery.
describe("every other language", () => {
  beforeEach(() => mocks.rate.mockResolvedValue({ creditCost: 40 }))

  it("an upload of 7 minutes is stamped and reserved at 7 minutes", async () => {
    mocks.probe.mockResolvedValue(6 * 60 + 41)
    const payload: Record<string, unknown> = { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4" }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(payload).toMatchObject({ probedDurationSec: 401 })
    expect(payload.reservedCeiling).toBeUndefined()
    // 40 × 7 minutes = 280 base, marked up once.
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(308)
    expect(mocks.rate).toHaveBeenCalledWith("elevenlabs-dubbing")
  })

  it("a post link is measured through the social-post probe", async () => {
    mocks.postProbe.mockResolvedValue(95)
    const payload: Record<string, unknown> = { targetLanguage: "es", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(mocks.postProbe).toHaveBeenCalledOnce()
    expect(payload.probedDurationSec).toBe(95)
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(88)
  })

  it("a start/end window prices the window", async () => {
    mocks.probe.mockResolvedValue(45 * 60)
    const payload: Record<string, unknown> = { targetLanguage: "fr", audioUrl: "https://r2.example/a.mp3", startTime: 0, endTime: 150 }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(payload.probedDurationSec).toBe(150)
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(132)
  })

  it("an unreadable source holds the 30-minute ceiling, marked for delivery to settle", async () => {
    mocks.probe.mockRejectedValue(new Error("ffprobe failed"))
    const payload: Record<string, unknown> = { targetLanguage: "fr", sourceUrl: "https://example.com/page" }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(payload.reservedCeiling).toBe(true)
    expect(payload.probedDurationSec).toBeUndefined()
    // 40 × 30 minutes = 1,200 base → 1,320.
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(1320)
  })

  it("a span past 30 minutes is refused before anything is reserved", async () => {
    mocks.probe.mockResolvedValue(31 * 60)
    const payload: Record<string, unknown> = { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4" }
    expect(await stampDubbingDuration("dubbing", payload)).toMatchObject({ code: "media_duration_exceeds_limit" })
    expect(payload.probedDurationSec).toBeUndefined()
    // More than the 0.05 s its hold forgives past the cap: refused.
    mocks.probe.mockResolvedValue(1800.06)
    expect(await stampDubbingDuration("dubbing", { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4" })).toMatchObject({ code: "media_duration_exceeds_limit" })
  })

  it("a span a hair past 30 minutes is held at 30 minutes and dubbed through a window cut to the cap", async () => {
    mocks.probe.mockResolvedValue(1800.03)
    const payload: Record<string, unknown> = { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4" }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(payload).toMatchObject({ probedDurationSec: 1800, startTime: 0, endTime: 1800 })
    // 40 × 30 minutes = 1,200 base → 1,320.
    expect(await projectDubbingCreditOverride("dubbing", payload)).toBe(1320)
    // A start the request set past the hair: what is dubbed (the source less the start) is under the cap, so no window.
    mocks.probe.mockResolvedValue(1800.03)
    const late: Record<string, unknown> = { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4", startTime: 10 }
    expect(await stampDubbingDuration("dubbing", late)).toBeUndefined()
    expect(late).toMatchObject({ probedDurationSec: 1800, startTime: 10 })
    expect(late.endTime).toBeUndefined()
    // An end the request set past the cap: cut to the cap.
    const open: Record<string, unknown> = { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4", endTime: 1800.5 }
    expect(await stampDubbingDuration("dubbing", open)).toBeUndefined()
    expect(open).toMatchObject({ probedDurationSec: 1800, startTime: 0, endTime: 1800 })
  })

  it("nothing is measured where credits are not charged", async () => {
    mocks.credits.on = false
    const payload: Record<string, unknown> = { targetLanguage: "fr", videoUrl: "https://r2.example/v.mp4" }
    expect(await stampDubbingDuration("dubbing", payload)).toBeUndefined()
    expect(mocks.probe).not.toHaveBeenCalled()
  })
})

it("does not touch another operation", async () => {
  const payload: Record<string, unknown> = { targetLanguage: "he", videoUrl: "https://r2.example/v.mp4" }
  expect(await projectDubbingCreditOverride("voice-changer", payload)).toBeUndefined()
  expect(await stampDubbingDuration("voice-changer", payload)).toBeUndefined()
  expect(mocks.probe).not.toHaveBeenCalled()
})
