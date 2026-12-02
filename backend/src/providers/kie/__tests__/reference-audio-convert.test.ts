import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  probe: vi.fn(),
  download: vi.fn(),
  runFfmpeg: vi.fn(),
  decode: vi.fn(),
  upload: vi.fn(),
}))

vi.mock("../../video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  probeMediaFormatAndDuration: m.probe,
  downloadFile: m.download,
  runFfmpeg: m.runFfmpeg,
  createWorkDir: async () => "/tmp/ref-audio-convert-test",
  cleanupWorkDir: async () => undefined,
}))
vi.mock("../../video/decoded-audio-length.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  decodeAudioToPcm: m.decode,
}))
vi.mock("../../../lib/job-scratch.js", () => ({ uploadJobScratchFile: m.upload }))

import { REFERENCE_AUDIO_CONVERTED_MAX_BYTES, convertsReferenceAudio, prepareReferenceAudioUrls, referenceAudioMp3Args } from "../reference-audio-convert.js"
import { ROUTED_AUDIO_MAX_BYTES } from "../routed-media.js"

const MP3 = "https://cdn.example.com/a.mp3"
const M4A = "https://cdn.example.com/b.m4a"

beforeEach(() => {
  vi.clearAllMocks()
  m.download.mockResolvedValue(undefined)
  m.runFfmpeg.mockResolvedValue(undefined)
  m.decode.mockResolvedValue({ overCap: false, samples: 441_000, seconds: 10 })
  m.upload.mockResolvedValue("https://scratch.example.com/converted.mp3")
})

/**
 * Seedance 2.5 Flash takes reference audio as WAV or MP3; any other clip is
 * converted to MP3 before it is sent (decided 2026-11-16). Every other model's
 * audio goes as it came.
 */
describe("reference audio conversion", () => {
  it("converts only on a model whose rule says so", () => {
    expect(convertsReferenceAudio("seedance-2-5-flash")).toBe(true)
    expect(convertsReferenceAudio("seedance-2-5")).toBe(false)
    expect(convertsReferenceAudio("vidu-q4")).toBe(false)
  })

  it("sends a WAV or MP3 clip as it came, and converts any other one to MP3 in the job's scratch folder", async () => {
    m.probe.mockImplementation(async (url: string) => (url === MP3 ? { formatNames: ["mp3"] } : { formatNames: ["mov", "mp4", "m4a"] }))
    const sent = await prepareReferenceAudioUrls("seedance-2-5-flash", [MP3, M4A])
    expect(sent).toEqual([MP3, "https://scratch.example.com/converted.mp3"])
    expect(m.download).toHaveBeenCalledTimes(1)
    expect(m.download.mock.calls[0]![0]).toBe(M4A)
    expect(m.upload).toHaveBeenCalledWith(expect.stringMatching(/converted\.mp3$/), "provider-audio-converted", "mp3", "audio/mpeg")
    const args = m.runFfmpeg.mock.calls[0]![0] as string[]
    expect(args.at(-1)).toMatch(/converted\.mp3$/)
  })

  it("converts a clip whatever its format when the caller says so (a link the receiver judges, MAGI-2's routed send)", async () => {
    m.probe.mockResolvedValue({ formatNames: ["mp3"] })
    const sent = await prepareReferenceAudioUrls("magi-2", [M4A, MP3], (u) => u === M4A)
    expect(sent).toEqual(["https://scratch.example.com/converted.mp3", MP3])
    expect(m.download).toHaveBeenCalledTimes(1)
    expect(m.download.mock.calls[0]![0]).toBe(M4A)
  })

  it("never touches another model's audio", async () => {
    const sent = await prepareReferenceAudioUrls("seedance-2-5", [M4A])
    expect(sent).toEqual([M4A])
    expect(m.probe).not.toHaveBeenCalled()
  })

  it("a routed send converts on a model with no rule of its own (Seedance 2.5, 2.0): an M4A voice goes as an MP3 copy, an MP3 as it is, no length rule beyond the decode cap", async () => {
    m.decode.mockResolvedValue({ overCap: false, samples: 2_205_000, seconds: 50 })
    for (const model of ["seedance-2-5", "seedance-2", "seedance-2-mini"]) {
      vi.clearAllMocks()
      m.upload.mockResolvedValue("https://scratch.example.com/converted.mp3")
      const sent = await prepareReferenceAudioUrls(model, [M4A, MP3], (u) => u === M4A)
      expect(sent, model).toEqual(["https://scratch.example.com/converted.mp3", MP3])
      expect(m.download, model).toHaveBeenCalledTimes(1)
      expect(m.download.mock.calls[0]![0], model).toBe(M4A)
      expect(m.upload, model).toHaveBeenCalledWith(expect.stringMatching(/converted\.mp3$/), "provider-audio-converted", "mp3", "audio/mpeg")
      // The clip the caller keeps is neither probed nor fetched.
      expect(m.probe, model).not.toHaveBeenCalled()
    }
  })

  it("a routed clip on a model with no rule that cannot be decoded still fails the run, never sent as it came", async () => {
    m.decode.mockResolvedValue(undefined)
    await expect(prepareReferenceAudioUrls("seedance-2-5", [M4A], () => true)).rejects.toThrow(/Video generation failed/)
    expect(m.upload).not.toHaveBeenCalled()
  })

  it("a clip that cannot be decoded fails the run (sanitized), never sent as it came", async () => {
    m.probe.mockResolvedValue({ formatNames: ["ogg"] })
    m.decode.mockResolvedValue(undefined)
    await expect(prepareReferenceAudioUrls("seedance-2-5-flash", [M4A])).rejects.toThrow(/Video generation failed/)
    expect(m.upload).not.toHaveBeenCalled()
  })

  it("a probe that cannot run is never trusted: even an .mp3 address is converted", async () => {
    m.probe.mockRejectedValue(new Error("ffprobe failed"))
    expect(await prepareReferenceAudioUrls("seedance-2-5-flash", [MP3])).toEqual(["https://scratch.example.com/converted.mp3"])
    expect(m.download).toHaveBeenCalledTimes(1)
  })

  it("a converted clip outside 2-30 s, or past the decode cap, fails the run and is never sent", async () => {
    m.probe.mockResolvedValue({ formatNames: ["ogg"] })
    for (const decoded of [{ overCap: true }, { overCap: false, samples: 44_100 * 31, seconds: 31 }, { overCap: false, samples: 44_100, seconds: 1 }]) {
      m.upload.mockClear()
      m.decode.mockResolvedValue(decoded)
      await expect(prepareReferenceAudioUrls("seedance-2-5-flash", [M4A])).rejects.toThrow(/Video generation failed/)
      expect(m.upload).not.toHaveBeenCalled()
    }
  })

  it("a converted clip always fits the alternate route's audio limit with room to spare: the longest clip the conversion decodes, at its bitrate, is under a tenth of it", () => {
    expect(REFERENCE_AUDIO_CONVERTED_MAX_BYTES).toBe((60 * 192_000) / 8)
    expect(REFERENCE_AUDIO_CONVERTED_MAX_BYTES).toBeLessThan(ROUTED_AUDIO_MAX_BYTES / 10)
    const args = referenceAudioMp3Args("in.pcm", "out.mp3")
    expect(args[args.indexOf("-b:a") + 1]).toBe("192k")
  })

  it("a routed WAV over the route's size limit goes as an MP3 copy of its whole length (no trim)", async () => {
    const WAV = "https://cdn.example.com/voice.wav"
    m.decode.mockResolvedValue({ overCap: false, samples: 44_100 * 28, seconds: 28 })
    const sent = await prepareReferenceAudioUrls("seedance-2-5", [WAV], () => true)
    expect(sent).toEqual(["https://scratch.example.com/converted.mp3"])
    const args = m.runFfmpeg.mock.calls[0]![0] as string[]
    for (const trim of ["-t", "-to", "-ss"]) expect(args, trim).not.toContain(trim)
  })
})
