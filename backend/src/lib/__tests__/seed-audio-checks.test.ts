import { describe, it, expect, vi, beforeEach } from "vitest"

// Seed Audio 1.5's pre-hold checks: what each lane refuses before anything is
// held, the row it holds, and the bounds every probe runs under. The ffprobe
// read is replaced by the JSON it would print.
const probe = vi.hoisted(() => ({
  readProbeSource: vi.fn(),
  probeClipLengthSec: vi.fn(),
  probeImageSource: vi.fn(),
}))

vi.mock("../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../providers/video/ffmpeg-utils.js")>()),
  readProbeSource: probe.readProbeSource,
}))
vi.mock("../video-utility-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../video-utility-probe.js")>()),
  probeClipLengthSec: probe.probeClipLengthSec,
}))
vi.mock("../image-source-probe.js", () => ({ probeImageSource: probe.probeImageSource }))

import {
  checkSeedAudioVideoShape,
  checkSeedAudioVoices,
  measureSeedAudioSeparationInput,
  measureSeedAudioVideo,
  seedAudioDialogueChargeId,
  seedAudioSeparationChargeId,
} from "../seed-audio-checks.js"
import { seedAudioReserveId, stampSeedAudioInput } from "../seed-audio-input.js"
import { PRE_CHARGE_PROBE_TIMEOUT_MS } from "../pre-charge-probe-bounds.js"

type FileJson = {
  format?: { format_name?: string; duration?: string; size?: string }
  streams?: { width?: number; height?: number; avg_frame_rate?: string }[]
}

/** Answer each probe with `byUrl[url]` (a JSON the read prints, or an error it throws). */
function filesAre(byUrl: Record<string, FileJson | Error>): void {
  probe.readProbeSource.mockImplementation(async (url: string) => {
    const answer = byUrl[url]
    if (answer instanceof Error) throw answer
    if (!answer) throw new Error(`no such file: ${url}`)
    return JSON.stringify(answer)
  })
}

const MP4_OK: FileJson = {
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "20.0", size: String(20 * 1024 * 1024) },
  streams: [{ width: 1280, height: 720, avg_frame_rate: "30/1" }],
}
const VOICE_OK: FileJson = { format: { format_name: "mp3", duration: "10.0", size: String(1024 * 1024) } }

beforeEach(() => {
  probe.readProbeSource.mockReset()
  probe.probeClipLengthSec.mockReset()
  probe.probeImageSource.mockReset()
})

describe("measureSeedAudioVideo: the input video's limits, before the hold", () => {
  it("holds the measured length's row for a video inside every limit", async () => {
    probe.probeClipLengthSec.mockResolvedValue(20)
    filesAre({ "https://cdn.example/v.mp4": MP4_OK })
    const measured = await measureSeedAudioVideo("seed-audio-1-5-v2a", "https://cdn.example/v.mp4")
    expect(measured).toEqual({ ok: true, durationSec: 20, creditId: "seed-audio-1-5-v2a:20s" })
  })

  it.each<[string, FileJson, RegExp]>([
    ["a container other than MP4 / MOV", { ...MP4_OK, format: { ...MP4_OK.format, format_name: "matroska,webm" } }, /MP4 or MOV/],
    ["a file over 200 MB", { ...MP4_OK, format: { ...MP4_OK.format, size: String(201 * 1024 * 1024) } }, /over 200 MB/],
    ["a frame rate under 12", { ...MP4_OK, streams: [{ width: 1280, height: 720, avg_frame_rate: "10/1" }] }, /10 fps/],
    ["a frame rate over 60", { ...MP4_OK, streams: [{ width: 1280, height: 720, avg_frame_rate: "120/1" }] }, /120 fps/],
    ["a picture under 480p", { ...MP4_OK, streams: [{ width: 320, height: 240, avg_frame_rate: "30/1" }] }, /320×240/],
    ["a picture over 1080p", { ...MP4_OK, streams: [{ width: 3840, height: 2160, avg_frame_rate: "30/1" }] }, /3840×2160/],
  ])("refuses %s", async (_what, file, message) => {
    probe.probeClipLengthSec.mockResolvedValue(20)
    filesAre({ "https://cdn.example/v.mp4": file })
    const measured = await measureSeedAudioVideo("seed-audio-1-5-dubbing", "https://cdn.example/v.mp4")
    expect(measured).toMatchObject({ ok: false, code: "validation_error" })
    expect(measured.ok ? "" : measured.message).toMatch(message)
  })

  it("passes 59.94 fps (a nominal 60 a hair off) and a file that states no size or rate", async () => {
    probe.probeClipLengthSec.mockResolvedValue(20)
    filesAre({
      "https://cdn.example/a.mp4": { ...MP4_OK, streams: [{ width: 1920, height: 1080, avg_frame_rate: "60000/1001" }] },
      "https://cdn.example/b.mov": { format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "20" }, streams: [{}] },
    })
    expect((await measureSeedAudioVideo("seed-audio-1-5-v2a", "https://cdn.example/a.mp4")).ok).toBe(true)
    expect((await measureSeedAudioVideo("seed-audio-1-5-v2a", "https://cdn.example/b.mov")).ok).toBe(true)
  })

  it("refuses a video outside 4-360 s without reading its shape", async () => {
    probe.probeClipLengthSec.mockResolvedValue(3)
    const measured = await measureSeedAudioVideo("seed-audio-1-5-v2a", "https://cdn.example/v.mp4")
    expect(measured).toMatchObject({ ok: false, code: "media_duration_out_of_range" })
    expect(probe.readProbeSource).not.toHaveBeenCalled()
  })

  it("a shape read that ran out of time is the retryable refusal, not a pass", async () => {
    filesAre({ "https://cdn.example/v.mp4": Object.assign(new Error("ffprobe failed"), { timedOut: true }) })
    expect(await checkSeedAudioVideoShape("https://cdn.example/v.mp4")).toMatchObject({ ok: false, code: "probe_timeout" })
  })

  it("every read runs under the pre-charge bound, cut to what is left of the request's deadline", async () => {
    filesAre({ "https://cdn.example/v.mp4": MP4_OK })
    await checkSeedAudioVideoShape("https://cdn.example/v.mp4")
    expect(probe.readProbeSource.mock.calls[0]![2]).toEqual({ downloadTimeoutMs: PRE_CHARGE_PROBE_TIMEOUT_MS })
    await checkSeedAudioVideoShape("https://cdn.example/v.mp4", { deadlineAt: Date.now() + 5_000 })
    expect(probe.readProbeSource.mock.calls[1]![2].downloadTimeoutMs).toBeLessThanOrEqual(5_000)
    // A deadline already past is out of time before any read.
    expect(await checkSeedAudioVideoShape("https://cdn.example/v.mp4", { deadlineAt: Date.now() - 1 })).toMatchObject({ code: "probe_timeout" })
    expect(probe.readProbeSource).toHaveBeenCalledTimes(2)
  })
})

describe("checkSeedAudioVoices", () => {
  it("passes voices inside the rule", async () => {
    filesAre({ "https://cdn.example/a.mp3": VOICE_OK, "https://cdn.example/b.mp3": VOICE_OK })
    expect(await checkSeedAudioVoices("seed-audio-1-5", ["https://cdn.example/a.mp3", "https://cdn.example/b.mp3"])).toBeUndefined()
  })

  it("refuses a voice over 15 MB, naming it", async () => {
    filesAre({
      "https://cdn.example/a.mp3": VOICE_OK,
      "https://cdn.example/b.mp3": { format: { format_name: "mp3", duration: "10", size: String(16 * 1024 * 1024) } },
    })
    const refusal = await checkSeedAudioVoices("seed-audio-1-5", ["https://cdn.example/a.mp3", "https://cdn.example/b.mp3"])
    expect(refusal).toMatchObject({ ok: false, code: "validation_error" })
    expect(refusal?.message).toMatch(/Reference voice 2 is over 15 MB/)
  })

  it("a voice read that ran out of time is the retryable refusal", async () => {
    filesAre({ "https://cdn.example/a.mp3": Object.assign(new Error("ffprobe failed"), { timedOut: true }) })
    expect(await checkSeedAudioVoices("seed-audio-1-5", ["https://cdn.example/a.mp3"])).toMatchObject({ code: "probe_timeout" })
  })
})

describe("measureSeedAudioSeparationInput", () => {
  it("holds three tracks of the measured audio", async () => {
    filesAre({ "https://cdn.example/s.mp3": { format: { format_name: "mp3", duration: "30", size: "1000" } } })
    expect(await measureSeedAudioSeparationInput("https://cdn.example/s.mp3")).toEqual({
      ok: true,
      durationSec: 30,
      creditId: "seed-audio-1-5-separation:90s",
    })
  })

  it("refuses audio over 90 MB and audio that is not MP3 / WAV", async () => {
    filesAre({
      "https://cdn.example/big.wav": { format: { format_name: "wav", duration: "30", size: String(91 * 1024 * 1024) } },
      "https://cdn.example/s.flac": { format: { format_name: "flac", duration: "30" } },
    })
    expect(await measureSeedAudioSeparationInput("https://cdn.example/big.wav")).toMatchObject({ code: "validation_error" })
    expect(await measureSeedAudioSeparationInput("https://cdn.example/s.flac")).toMatchObject({ code: "audio_format_unsupported" })
  })
})

describe("the charge a delivery settles at", () => {
  it("dialogue: the delivered length's row, a hair past a row forgiven", () => {
    expect(seedAudioDialogueChargeId(42)).toBe("seed-audio-1-5:42s")
    expect(seedAudioDialogueChargeId(42.03)).toBe("seed-audio-1-5:42s")
    expect(seedAudioDialogueChargeId(42.2)).toBe("seed-audio-1-5:43s")
    expect(seedAudioDialogueChargeId(undefined)).toBeUndefined()
  })

  it("separation: the tracks delivered times the input's length", () => {
    expect(seedAudioSeparationChargeId(30, 1)).toBe("seed-audio-1-5-separation:30s")
    expect(seedAudioSeparationChargeId(30, 6)).toBe("seed-audio-1-5-separation:180s")
    expect(seedAudioSeparationChargeId(undefined, 3)).toBeUndefined()
  })
})

describe("stampSeedAudioInput: the workflow run's checks and its held row", () => {
  it("dialogue holds 60 s", async () => {
    const payload: Record<string, unknown> = { provider: "seed-audio-1-5", prompt: 'A: "Hello there."' }
    expect(await stampSeedAudioInput("text-to-dialogue", payload)).toBeUndefined()
    expect(seedAudioReserveId("text-to-dialogue", payload)).toBe("seed-audio-1-5:60s")
  })

  it("video to audio and dubbing hold the measured video's row", async () => {
    probe.probeClipLengthSec.mockResolvedValue(12)
    filesAre({ "https://cdn.example/v.mp4": MP4_OK })
    const v2a: Record<string, unknown> = { provider: "seed-audio-1-5-v2a", prompt: '"Run!"', videoUrl: "https://cdn.example/v.mp4" }
    expect(await stampSeedAudioInput("video-sfx", v2a)).toBeUndefined()
    expect(seedAudioReserveId("video-sfx", v2a)).toBe("seed-audio-1-5-v2a:12s")
    const dub: Record<string, unknown> = { provider: "seed-audio-1-5-dubbing", targetLanguage: "ja", videoUrl: "https://cdn.example/v.mp4" }
    expect(await stampSeedAudioInput("dubbing", dub)).toBeUndefined()
    expect(seedAudioReserveId("dubbing", dub)).toBe("seed-audio-1-5-dubbing:12s")
  })

  it("separation holds three tracks of the measured audio", async () => {
    filesAre({ "https://cdn.example/s.mp3": { format: { format_name: "mp3", duration: "30" } } })
    const sep: Record<string, unknown> = { provider: "seed-audio-1-5-separation", audioUrl: "https://cdn.example/s.mp3" }
    expect(await stampSeedAudioInput("audio-separation", sep)).toBeUndefined()
    expect(seedAudioReserveId("audio-separation", sep)).toBe("seed-audio-1-5-separation:90s")
  })

  it.each<[string, Record<string, unknown>]>([
    ["a voice that is a local path", { referenceAudioUrls: ["/etc/passwd"] }],
    ["a voice on a private address", { referenceAudioUrls: ["http://127.0.0.1/a.mp3"] }],
    ["a scene image that is a local path", { referenceImageUrl: "file:///tmp/x.png" }],
  ])("refuses %s before any probe", async (_what, refs) => {
    const payload: Record<string, unknown> = { provider: "seed-audio-1-5", prompt: '"Hi."', ...refs }
    expect(await stampSeedAudioInput("text-to-dialogue", payload)).toMatchObject({ code: "validation_error" })
    expect(probe.readProbeSource).not.toHaveBeenCalled()
    expect(probe.probeImageSource).not.toHaveBeenCalled()
    expect(payload.bucketKey).toBeUndefined()
  })

  it("refuses a prompt with no quoted line, and a language it does not dub into", async () => {
    expect(await stampSeedAudioInput("text-to-dialogue", { provider: "seed-audio-1-5", prompt: "rain on a roof" })).toMatchObject({ code: "validation_error" })
    expect(await stampSeedAudioInput("dubbing", { provider: "seed-audio-1-5-dubbing", targetLanguage: "xx", videoUrl: "https://cdn.example/v.mp4" })).toMatchObject({ code: "validation_error" })
  })

  it("leaves any other job untouched", async () => {
    const payload: Record<string, unknown> = { provider: "replicate-mmaudio", videoUrl: "/local/v.mp4" }
    expect(await stampSeedAudioInput("video-sfx", payload)).toBeUndefined()
    expect(payload).toEqual({ provider: "replicate-mmaudio", videoUrl: "/local/v.mp4" })
  })
})
