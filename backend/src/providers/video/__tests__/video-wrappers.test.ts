/**
 * Video wrapper tests.
 *
 * Eight FFmpeg wrappers in providers/video/, all following the same shape:
 *   1. createWorkDir(prefix)
 *   2. downloadFile(url, tmpPath)
 *   3. build ffmpeg args
 *   4. runFfmpeg(args)
 *   5. return output path; cleanupWorkDir on error
 *
 * The interesting per-wrapper logic is the args generation and conditional
 * branching. ffmpeg-utils itself was tested in round 12, so here we mock
 * it at the module boundary and verify each wrapper's argument shape +
 * dispatch behaviour.
 *
 * Files covered:
 *   - extract-frame.ts      (first/last/timestamp modes)
 *   - fade-video.ts         (in/out/color + audio-fallback retry)
 *   - resize-video.ts       (crop/pad/stretch + aspect dimensions + padColor)
 *   - mix-audio.ts          (per-track volume + filter_complex)
 *   - trim-video.ts         (time vs frame trim, fps probe, silent output)
 *   - trim-audio.ts         (codec map, social-media URL → yt-dlp)
 *   - adjust-volume.ts      (video vs audio mode, volume + normalize + fades)
 *   - loop-video.ts         (repeat vs duration mode, single-quote escape)
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import { mp3ChainTail, mp3EncodeArgs } from "../mp3-encode.js"
import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const downloadFile = vi.fn().mockResolvedValue(undefined)
  const runFfmpeg = vi.fn().mockResolvedValue("")
  const runFfprobe = vi.fn().mockResolvedValue("")
  const getVideoDuration = vi.fn().mockResolvedValue(10)
  const createWorkDir = vi.fn().mockResolvedValue("/tmp/work")
  const cleanupWorkDir = vi.fn().mockResolvedValue(undefined)
  // extract-frame verifies its output was actually written after every run
  // (the silent zero-frame guard) - default true so the happy paths stay
  // single-call; the fallback behavior has its own suite.
  const wroteOutputFile = vi.fn().mockResolvedValue(true)
  // mixAudio probes each track for an audio stream; default: every track has one.
  const hasAudioStream = vi.fn().mockResolvedValue(true)
  const fsWriteFile = vi.fn().mockResolvedValue(undefined)
  const youtubedl = vi.fn().mockResolvedValue({})
  const smartLoopCut = vi.fn().mockResolvedValue({
    videoPath: "/tmp/work/slc.mp4",
    chosenFrameIndex: 100,
    psnr: 32.5,
    sourceFrameCount: 240,
    fps: 24,
  })
  return {
    wroteOutputFile,
    hasAudioStream,
    downloadFile, runFfmpeg, runFfprobe, getVideoDuration,
    createWorkDir, cleanupWorkDir, fsWriteFile, youtubedl, smartLoopCut,
  }
})

// The source doors read the url as given here (their own behaviour: editing-source.test.ts).
vi.mock("../editing-source.js", async () => (await import("./editing-source-passthrough.js")).editingSourcePassthrough())
vi.mock("../ffmpeg-utils.js", () => ({
  downloadFile: mocks.downloadFile,
  runFfmpeg: mocks.runFfmpeg,
  runFfprobe: mocks.runFfprobe,
  getVideoDuration: mocks.getVideoDuration,
  createWorkDir: mocks.createWorkDir,
  cleanupWorkDir: mocks.cleanupWorkDir,
  wroteOutputFile: mocks.wroteOutputFile,
  BIG_MEDIA_DOWNLOAD_LIMITS: { sentinel: "big-media-limits" },
  hasAudioStream: mocks.hasAudioStream,
}))

vi.mock("node:fs", () => ({
  promises: { writeFile: mocks.fsWriteFile },
  // ytdlp-bin.ts asks whether the image's deno is installed (it is not, here).
  existsSync: () => false,
}))

vi.mock("youtube-dl-exec", () => ({
  default: mocks.youtubedl,
}))

vi.mock("../smart-loop-cut.js", () => ({
  smartLoopCut: mocks.smartLoopCut,
}))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", NODE_ENV: "test" },
  hasCredits: () => true, isCloud: () => true, isCommunity: () => false,
  isBusiness: () => false, hasAdmin: () => true,
}))

// The import gate has its own tests (import-gate.test.ts, trim-audio-gate.test.ts);
// here it is a fake that always allows.
vi.mock("@/lib/import-gate.js", () => ({
  requireImportAllowed: vi.fn().mockResolvedValue(undefined),
  spendImportConfirmation: vi.fn().mockResolvedValue(undefined),
}))

/** The import rights every trim carries (the gate is a fake above). */
const RIGHTS = { userId: "u1", lane: "route" as const }

// ---------------------------------------------------------------------------
// Imports under test (after mocks)
// ---------------------------------------------------------------------------

import { extractFrame } from "../extract-frame.js"
import { fadeVideo } from "../fade-video.js"
import { resizeVideo } from "../resize-video.js"
import { mixAudio } from "../mix-audio.js"
import { trimVideo } from "../trim-video.js"
import { trimAudio } from "../trim-audio.js"
import { adjustVolume } from "../adjust-volume.js"
import { loopVideo } from "../loop-video.js"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createWorkDir.mockResolvedValue("/tmp/work")
  mocks.cleanupWorkDir.mockResolvedValue(undefined)
  mocks.downloadFile.mockResolvedValue(undefined)
  mocks.runFfmpeg.mockResolvedValue("")
  mocks.runFfprobe.mockResolvedValue("10\n")
  mocks.getVideoDuration.mockResolvedValue(10)
  mocks.hasAudioStream.mockResolvedValue(true)
  mocks.fsWriteFile.mockResolvedValue(undefined)
  mocks.youtubedl.mockResolvedValue({})
  mocks.smartLoopCut.mockResolvedValue({
    videoPath: "/tmp/work/slc.mp4",
    chosenFrameIndex: 100,
    psnr: 32.5,
    sourceFrameCount: 240,
    fps: 24,
  })
})

/** Get the args of the Nth runFfmpeg call. */
function ffargs(index = 0): string[] {
  return mocks.runFfmpeg.mock.calls[index][0] as string[]
}

// ===========================================================================
// 1) extract-frame.ts
// ===========================================================================

describe("extractFrame", () => {
  it("returns the imagePath under the work directory", async () => {
    const result = await extractFrame({ videoUrl: "https://v/x.mp4", mode: "first" })
    expect(result.imagePath).toBe("/tmp/work/frame.png")
  })

  it("downloads the video before running ffmpeg", async () => {
    await extractFrame({ videoUrl: "https://v/x.mp4", mode: "first" })
    expect(mocks.downloadFile).toHaveBeenCalledWith("https://v/x.mp4", "/tmp/work/input.mp4")
  })

  it("first mode: ffmpeg args have no -ss / -sseof flag", async () => {
    await extractFrame({ videoUrl: "u", mode: "first" })
    const args = ffargs()
    expect(args).not.toContain("-sseof")
    expect(args).not.toContain("-ss")
  })

  // Frame-exact end seeks. Regression coverage for three defects found
  // 2026-06-11 (user video: 48 frames @ 24fps, duration 2.000s):
  //   - "last" used `-sseof -1` + first-frame-out → returned the frame ~1s
  //     before the end (PSNR 18.2dB vs the true last frame).
  //   - frame-from-end seeked to duration-(k+0.5)/fps → off by one (k
  //     returned (k-1)-from-end) and k=0 decoded ZERO frames whenever
  //     duration = N/fps (last PTS is duration - 1/fps, before the target).
  const probeFor48at24 = (a: string[]) =>
    a.includes("stream=r_frame_rate") ? "24/1"
    : a.includes("stream=nb_frames") ? "48"
    : ""

  it("last mode: frame-exact seek half a frame before the final frame's PTS", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) => probeFor48at24(a))
    await extractFrame({ videoUrl: "u", mode: "last" })
    const args = ffargs()
    expect(args).not.toContain("-sseof")
    const idx = args.indexOf("-ss")
    expect(idx).toBeGreaterThan(-1)
    expect(parseFloat(args[idx + 1]!)).toBeCloseTo((47 - 0.5) / 24, 6) // 1.9375 < last PTS 1.95833
  })

  it("frame-from-end 0 = the last frame (same seek as mode last)", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) => probeFor48at24(a))
    await extractFrame({ videoUrl: "u", mode: "frame-from-end", framesFromEnd: 0 })
    const args = ffargs()
    expect(parseFloat(args[args.indexOf("-ss") + 1]!)).toBeCloseTo(1.9375, 6)
  })

  it("frame-from-end 1 = second-to-last (off-by-one regression)", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) => probeFor48at24(a))
    await extractFrame({ videoUrl: "u", mode: "frame-from-end", framesFromEnd: 1 })
    const args = ffargs()
    expect(parseFloat(args[args.indexOf("-ss") + 1]!)).toBeCloseTo((46 - 0.5) / 24, 6)
  })

  it("frame-from-end beyond the clip clamps to frame 0 (seek 0, no negative)", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) => probeFor48at24(a))
    await extractFrame({ videoUrl: "u", mode: "frame-from-end", framesFromEnd: 500 })
    const args = ffargs()
    expect(parseFloat(args[args.indexOf("-ss") + 1]!)).toBe(0)
  })

  it("falls back to stream-duration×fps when nb_frames is unavailable", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) =>
      a.includes("stream=r_frame_rate") ? "24/1"
      : a.includes("stream=nb_frames") ? "N/A"
      : a.includes("stream=duration") ? "2.000000"
      : "")
    await extractFrame({ videoUrl: "u", mode: "last" })
    const args = ffargs()
    expect(parseFloat(args[args.indexOf("-ss") + 1]!)).toBeCloseTo(1.9375, 6)
  })

  it("timestamp mode: uses -ss <timestamp>", async () => {
    await extractFrame({ videoUrl: "u", mode: "timestamp", timestamp: 5.5 })
    const args = ffargs()
    const idx = args.indexOf("-ss")
    expect(idx).toBeGreaterThan(-1)
    expect(args[idx + 1]).toBe("5.5")
  })

  it("timestamp mode default = 0 when omitted", async () => {
    await extractFrame({ videoUrl: "u", mode: "timestamp" })
    const args = ffargs()
    const idx = args.indexOf("-ss")
    expect(args[idx + 1]).toBe("0")
  })

  it("always passes -vframes 1 and writes a LOSSLESS PNG (no JPEG quality flag)", async () => {
    // Anchor frames feed continuation models (Seedance extends) — a JPEG
    // generation here compounds across every extend in a chain (2026-07-26
    // extend-decay report). PNG is lossless and accepted by every KIE i2v
    // provider that doesn't force JPEG itself.
    await extractFrame({ videoUrl: "u", mode: "first" })
    const args = ffargs()
    expect(args).toContain("-vframes")
    expect(args[args.indexOf("-vframes") + 1]).toBe("1")
    expect(args).not.toContain("-q:v")
    expect(args[args.length - 1]).toBe("/tmp/work/frame.png")
  })

  it("cleans up workDir on download failure", async () => {
    mocks.downloadFile.mockRejectedValueOnce(new Error("404"))
    await expect(extractFrame({ videoUrl: "u", mode: "first" })).rejects.toThrow()
    expect(mocks.cleanupWorkDir).toHaveBeenCalledWith("/tmp/work")
  })

  it("keyframe mode: uses -ss <timestamp> -skip_frame nokey to snap to nearest keyframe", async () => {
    await extractFrame({ videoUrl: "u", mode: "keyframe", timestamp: 5 })
    const args = ffargs()
    expect(args[args.indexOf("-ss") + 1]).toBe("5")
    expect(args).toContain("-skip_frame")
    expect(args[args.indexOf("-skip_frame") + 1]).toBe("nokey")
  })

  it("keyframe mode: timestamp defaults to 0 (= first keyframe)", async () => {
    await extractFrame({ videoUrl: "u", mode: "keyframe" })
    const args = ffargs()
    expect(args[args.indexOf("-ss") + 1]).toBe("0")
    expect(args).toContain("-skip_frame")
  })

  it("frame-index mode: probes fps and seeks half a frame before frameIndex/fps", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("24/1") // fps probe
    await extractFrame({ videoUrl: "u", mode: "frame-index", frameIndex: 48 })
    const args = ffargs()
    // (48 - 0.5) / 24 — half-frame-early avoids float-equality fragility at
    // exact PTS boundaries; the first frame at/after the target is frame 48.
    expect(parseFloat(args[args.indexOf("-ss") + 1]!)).toBeCloseTo(47.5 / 24, 6)
    expect(args).not.toContain("-sseof")
  })

  it("frame-index mode: defaults to frame 0", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("24/1")
    await extractFrame({ videoUrl: "u", mode: "frame-index" })
    const args = ffargs()
    expect(args[args.indexOf("-ss") + 1]).toBe("0")
  })

  it("frame-index mode: hard-fails when fps probe returns invalid value", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("not-a-fraction")
    await expect(extractFrame({ videoUrl: "u", mode: "frame-index", frameIndex: 10 })).rejects.toThrow(/probe fps/)
  })

  it("frame-from-end mode: frame-exact seek from fps + frame count (240f @ 24fps, k=11 → frame 228)", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) =>
      a.includes("stream=r_frame_rate") ? "24/1"
      : a.includes("stream=nb_frames") ? "240"
      : "")
    await extractFrame({ videoUrl: "u", mode: "frame-from-end", framesFromEnd: 11 })
    const args = ffargs()
    // wanted = 240 - 1 - 11 = 228 → seek (228 - 0.5) / 24
    expect(parseFloat(args[args.indexOf("-ss") + 1]!)).toBeCloseTo(227.5 / 24, 6)
  })

  it("frame-from-end mode: hard-fails when neither nb_frames nor stream duration is usable", async () => {
    mocks.runFfprobe.mockImplementation(async (a: string[]) =>
      a.includes("stream=r_frame_rate") ? "24/1" : "N/A")
    await expect(
      extractFrame({ videoUrl: "u", mode: "frame-from-end", framesFromEnd: 0 }),
    ).rejects.toThrow(/frame count/)
  })
})

// ===========================================================================
// 2) fade-video.ts
// ===========================================================================

describe("fadeVideo", () => {
  it("emits fade=t=in for fadeIn at start", async () => {
    await fadeVideo({
      videoUrl: "u", fadeIn: true, fadeInDuration: 1.5,
      fadeOut: false, fadeOutDuration: 0, color: "black",
    })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("fade=t=in:st=0:d=1.5:color=black")
  })

  it("computes fade-out start as duration - fadeOutDuration", async () => {
    mocks.getVideoDuration.mockResolvedValueOnce(10)
    await fadeVideo({
      videoUrl: "u", fadeIn: false, fadeInDuration: 0,
      fadeOut: true, fadeOutDuration: 2, color: "black",
    })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("fade=t=out:st=8.000:d=2:color=black")
  })

  it("emits combined audio fade chain (afade) parallel to video fade", async () => {
    await fadeVideo({
      videoUrl: "u", fadeIn: true, fadeInDuration: 1,
      fadeOut: true, fadeOutDuration: 1, color: "black",
    })
    const args = ffargs()
    const afIdx = args.indexOf("-af")
    expect(afIdx).toBeGreaterThan(-1)
    expect(args[afIdx + 1]).toContain("afade=t=in")
    expect(args[afIdx + 1]).toContain("afade=t=out")
  })

  it("supports white color", async () => {
    await fadeVideo({
      videoUrl: "u", fadeIn: true, fadeInDuration: 1,
      fadeOut: false, fadeOutDuration: 0, color: "white",
    })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("color=white")
  })

  it("clamps fadeOutStart to >= 0 when duration < fadeOutDuration", async () => {
    mocks.getVideoDuration.mockResolvedValueOnce(0.5)
    await fadeVideo({
      videoUrl: "u", fadeIn: false, fadeInDuration: 0,
      fadeOut: true, fadeOutDuration: 5, color: "black",
    })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("st=0.000")
  })

  it("retries without -af when audio filter fails (no audio track)", async () => {
    mocks.runFfmpeg
      .mockRejectedValueOnce(new Error("audio filter failed"))
      .mockResolvedValueOnce("")

    await fadeVideo({
      videoUrl: "u", fadeIn: true, fadeInDuration: 1,
      fadeOut: false, fadeOutDuration: 0, color: "black",
    })

    expect(mocks.runFfmpeg).toHaveBeenCalledTimes(2)
    const fallbackArgs = ffargs(1)
    expect(fallbackArgs).toContain("-an")
    expect(fallbackArgs).not.toContain("-af")
  })

  it("returns the output path", async () => {
    const out = await fadeVideo({
      videoUrl: "u", fadeIn: true, fadeInDuration: 1,
      fadeOut: false, fadeOutDuration: 0, color: "black",
    })
    expect(out).toBe("/tmp/work/output.mp4")
  })

  it("cleans up workDir on terminal failure (both attempts fail)", async () => {
    mocks.runFfmpeg
      .mockRejectedValueOnce(new Error("first fail"))
      .mockRejectedValueOnce(new Error("fallback fail"))

    await expect(fadeVideo({
      videoUrl: "u", fadeIn: true, fadeInDuration: 1,
      fadeOut: false, fadeOutDuration: 0, color: "black",
    })).rejects.toThrow()
    expect(mocks.cleanupWorkDir).toHaveBeenCalled()
  })
})

// ===========================================================================
// 3) resize-video.ts
// ===========================================================================

describe("resizeVideo", () => {
  it.each([
    ["1:1", 1080, 1080],
    ["16:9", 1920, 1080],
    ["9:16", 1080, 1920],
    ["4:5", 1080, 1350],
  ] as const)("targetAspect %s → %dx%d", async (aspect, w, h) => {
    await resizeVideo({ videoUrl: "u", targetAspect: aspect, method: "stretch" })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain(`${w}:${h}`)
  })

  it("falls back to 1920x1080 for unknown aspect ratio", async () => {
    await resizeVideo({ videoUrl: "u", targetAspect: "37:13", method: "stretch" })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("1920:1080")
  })

  it("crop method uses force_original_aspect_ratio=increase + crop", async () => {
    await resizeVideo({ videoUrl: "u", targetAspect: "16:9", method: "crop" })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("force_original_aspect_ratio=increase")
    expect(args[vfIdx + 1]).toContain("crop=1920:1080")
  })

  it("pad method uses force_original_aspect_ratio=decrease + pad with color", async () => {
    await resizeVideo({
      videoUrl: "u", targetAspect: "16:9", method: "pad", padColor: "#FF00FF",
    })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("force_original_aspect_ratio=decrease")
    expect(args[vfIdx + 1]).toContain("color=0xFF00FF") // # → 0x conversion
  })

  it("pad method default color is #000000 → 0x000000", async () => {
    await resizeVideo({ videoUrl: "u", targetAspect: "16:9", method: "pad" })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toContain("color=0x000000")
  })

  it("stretch method uses bare scale (no force_original_aspect_ratio)", async () => {
    await resizeVideo({ videoUrl: "u", targetAspect: "16:9", method: "stretch" })
    const args = ffargs()
    const vfIdx = args.indexOf("-vf")
    expect(args[vfIdx + 1]).toBe("scale=1920:1080")
  })

  it("stream-copies the audio (-c:a copy)", async () => {
    await resizeVideo({ videoUrl: "u", targetAspect: "16:9", method: "stretch" })
    const args = ffargs()
    const idx = args.indexOf("-c:a")
    expect(args[idx + 1]).toBe("copy")
  })
})

// ===========================================================================
// 4) mix-audio.ts
// ===========================================================================

describe("mixAudio", () => {
  /** The mix graph as built: the `-filter_complex` less the MP3 chain's own end, which the encode adds before [aout] (mp3-encode.ts). */
  const mixGraph = (args: readonly string[]): string => {
    const fc = args[args.indexOf("-filter_complex") + 1]!
    const tail = `,${mp3ChainTail()}[aout]`
    expect(fc.endsWith(tail)).toBe(true)
    expect(args.slice(args.indexOf("-map"), args.indexOf("-map") + 4)).toEqual(["-map", "[aout]", "-c:a", "libmp3lame"])
    return `${fc.slice(0, -tail.length)}[aout]`
  }
  it("downloads each input audio in order", async () => {
    await mixAudio({ audioUrls: ["a.mp3", "b.mp3", "c.mp3"] })
    expect(mocks.downloadFile).toHaveBeenCalledTimes(3)
  })

  it("a track with no audio stream becomes a silence of its own length at the SAME input index", async () => {
    mocks.hasAudioStream.mockImplementation(async (p: string) => !p.includes("input_1"))
    mocks.getVideoDuration.mockImplementation(async (p: string) => (p.includes("input_1") ? 42.5 : 10))
    await mixAudio({ audioUrls: ["voice.mp3", "silent.mp4", "bed.mp3"], duck: { under: 0 } })
    const args = ffargs()
    const firstI = args.indexOf("-i")
    expect(args.slice(firstI, args.indexOf("-filter_complex"))).toEqual([
      "-i", "/tmp/work/input_0.mp3",
      "-f", "lavfi", "-t", "42.5", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
      "-i", "/tmp/work/input_2.mp3",
    ])
    // The graph still names three inputs in order, the key still track 0.
    expect(mixGraph(args)).toContain("[2:a]volume=1[a2]")
    expect(mixGraph(args)).toContain("[a0]asplit=3[k0]")
  })

  it("a silent track with no readable length lasts as long as the longest sounding track", async () => {
    mocks.hasAudioStream.mockImplementation(async (p: string) => !p.includes("input_0"))
    mocks.getVideoDuration.mockImplementation(async (p: string) => {
      if (p.includes("input_0")) throw new Error("Could not determine duration")
      return p.includes("input_1") ? 7 : 30
    })
    await mixAudio({ audioUrls: ["silent.mp4", "a.mp3", "b.mp3"] })
    const args = ffargs()
    expect(args.slice(args.indexOf("-t"), args.indexOf("-t") + 2)).toEqual(["-t", "30"])
  })

  it("refuses with a clear message when nothing has a readable length", async () => {
    mocks.hasAudioStream.mockResolvedValue(false)
    mocks.getVideoDuration.mockRejectedValue(new Error("Could not determine duration"))
    await expect(mixAudio({ audioUrls: ["a.mp4", "b.mp4"] })).rejects.toThrow(/no sound and no readable length/)
  })

  it("downloads with the long-media limits (a track can be a whole episode render)", async () => {
    await mixAudio({ audioUrls: ["a.mp4", "b.mp3"] })
    for (const call of mocks.downloadFile.mock.calls) {
      expect(call[2]).toEqual({ limits: { sentinel: "big-media-limits" } })
    }
  })

  it("detects file extension by URL substring (.wav, .aac, default mp3)", async () => {
    await mixAudio({ audioUrls: ["x.wav", "y.aac", "z.mp3"] })
    const calls = mocks.downloadFile.mock.calls
    expect(calls[0][1]).toMatch(/input_0\.wav$/)
    expect(calls[1][1]).toMatch(/input_1\.aac$/)
    expect(calls[2][1]).toMatch(/input_2\.mp3$/)
  })

  it("default per-track volume is 1.0 (=100%)", async () => {
    await mixAudio({ audioUrls: ["a.mp3", "b.mp3"] })
    const args = ffargs()
    const fcIdx = args.indexOf("-filter_complex")
    expect(mixGraph(args)).toContain("[0:a]volume=1[a0]")
    expect(mixGraph(args)).toContain("[1:a]volume=1[a1]")
  })

  it("respects custom trackVolumes (50, 200) → 0.5, 2", async () => {
    await mixAudio({ audioUrls: ["a.mp3", "b.mp3"], trackVolumes: [50, 200] })
    const args = ffargs()
    const fcIdx = args.indexOf("-filter_complex")
    expect(mixGraph(args)).toContain("[0:a]volume=0.5[a0]")
    expect(mixGraph(args)).toContain("[1:a]volume=2[a1]")
  })

  it("filter_complex chains volume → amix with duration=longest", async () => {
    await mixAudio({ audioUrls: ["a.mp3", "b.mp3", "c.mp3"] })
    const args = ffargs()
    const fcIdx = args.indexOf("-filter_complex")
    expect(mixGraph(args)).toContain("[a0][a1][a2]amix=inputs=3:duration=longest[aout]")
  })

  it("does NOT add normalize=0 by default (back-compat averaging)", async () => {
    await mixAudio({ audioUrls: ["a.mp3", "b.mp3"] })
    const args = ffargs()
    const fcIdx = args.indexOf("-filter_complex")
    expect(mixGraph(args)).not.toContain("normalize=0")
  })

  it("sumTracks:true adds normalize=0 + a brickwall limiter to the amix (sum, no clip)", async () => {
    await mixAudio({ audioUrls: ["a.mp3", "b.mp3"], sumTracks: true })
    const args = ffargs()
    const fcIdx = args.indexOf("-filter_complex")
    // normalize=0 sums (preserves loudness); the limiter caps summed peaks past 0 dBFS.
    expect(mixGraph(args)).toContain("amix=inputs=2:duration=longest:normalize=0")
    expect(mixGraph(args)).toContain("alimiter=level=disabled:limit=0.95")
    expect(mixGraph(args)).toMatch(/normalize=0,alimiter=level=disabled:limit=0\.95\[aout\]/)
  })

  describe("duck (sidechain compression)", () => {
    const graph = async (opts: Parameters<typeof mixAudio>[0]) => {
      await mixAudio(opts)
      const args = ffargs()
      return mixGraph(args)
    }

    it("leaves the no-duck graph byte-identical", async () => {
      expect(await graph({ audioUrls: ["a.mp3", "b.mp3"] })).toBe(
        "[0:a]volume=1[a0];[1:a]volume=1[a1];[a0][a1]amix=inputs=2:duration=longest[aout]",
      )
    })

    it("splits the key track, pads its sidechain copy and compresses the other track against it", async () => {
      const g = await graph({ audioUrls: ["voice.mp3", "bed.mp3"], duck: { under: 0 } })
      expect(g).toContain("[a0]asplit=2[k0][s0_0]")
      expect(g).toContain("[s0_0]apad[p0_0]")
      expect(g).toContain("[a1][p0_0]sidechaincompress=")
      expect(g).toContain("makeup=1")
      // Mix inputs keep the caller's track order: the key as itself, the other track ducked.
      expect(g).toContain("[k0][d1]amix=inputs=2:duration=longest:normalize=0,alimiter=level=disabled:limit=0.95[aout]")
    })

    it("converts thresholdDb to the linear amplitude sidechaincompress expects", async () => {
      const g = await graph({ audioUrls: ["a.mp3", "b.mp3"], duck: { under: 0, thresholdDb: -20, ratio: 6, attackMs: 10, releaseMs: 300 } })
      expect(g).toContain("sidechaincompress=threshold=0.1:ratio=6:attack=10:release=300:makeup=1")
    })

    it("uses the defaults when only `under` is given", async () => {
      const g = await graph({ audioUrls: ["a.mp3", "b.mp3"], duck: { under: 0 } })
      expect(g).toContain("threshold=0.031623:ratio=4:attack=20:release=500:makeup=1")
    })

    it("ducks every other track under a key that is not first, in track order", async () => {
      const g = await graph({ audioUrls: ["music.mp3", "voice.mp3", "sfx.mp3"], duck: { under: 1 } })
      expect(g).toContain("[a1]asplit=3[k1][s1_0][s1_1]")
      expect(g).toContain("[s1_0]apad[p1_0]")
      expect(g).toContain("[a0][p1_0]sidechaincompress=")
      expect(g).toContain("[a2][p1_1]sidechaincompress=")
      expect(g).toContain("[d0][k1][d2]amix=inputs=3:duration=longest:normalize=0")
    })

    it("still applies per-track volumes before the duck", async () => {
      const g = await graph({ audioUrls: ["a.mp3", "b.mp3"], trackVolumes: [100, 40], duck: { under: 0 } })
      expect(g).toContain("[1:a]volume=0.4[a1]")
    })

    it("rejects a key track that is not one of the inputs", async () => {
      await expect(mixAudio({ audioUrls: ["a.mp3", "b.mp3"], duck: { under: 2 } })).rejects.toThrow(/duck\.under/)
    })
  })

  it("maps the [aout] output", async () => {
    await mixAudio({ audioUrls: ["a.mp3"] })
    const args = ffargs()
    const idx = args.indexOf("-map")
    expect(args[idx + 1]).toBe("[aout]")
  })

  it("returns workDir/output.mp3", async () => {
    const out = await mixAudio({ audioUrls: ["a.mp3"] })
    expect(out).toBe("/tmp/work/output.mp3")
  })
})

// ===========================================================================
// 5) trim-video.ts
// ===========================================================================

describe("trimVideo", () => {
  it("time-based trim: -ss <startTime> + -t <duration>", async () => {
    await trimVideo({ videoUrl: "u", startTime: 2, endTime: 7 })
    const args = ffargs()
    const ssIdx = args.indexOf("-ss")
    expect(args[ssIdx + 1]).toBe("2")
    const tIdx = args.indexOf("-t")
    expect(args[tIdx + 1]).toBe("5") // 7 - 2
  })

  it("omits -t when endTime is undefined", async () => {
    await trimVideo({ videoUrl: "u", startTime: 1 })
    const args = ffargs()
    expect(args).not.toContain("-t")
  })

  it("frame-based trimStartFrames overrides startTime", async () => {
    // probe returns "30/1" fps + 10s duration; 60 frames at 30fps = 2s
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n10\n")

    await trimVideo({ videoUrl: "u", startTime: 999, trimStartFrames: 60 })

    const args = ffargs()
    const ssIdx = args.indexOf("-ss")
    expect(args[ssIdx + 1]).toBe("2")
  })

  it("frame-based trimEndFrames sets endTime = duration - frames/fps", async () => {
    // 30fps, 10s, trim 60 end frames → end = 10 - 2 = 8
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n10\n")

    await trimVideo({ videoUrl: "u", startTime: 0, trimEndFrames: 60 })

    const args = ffargs()
    const tIdx = args.indexOf("-t")
    expect(args[tIdx + 1]).toBe("8")
  })

  it("parses fractional fps (e.g. 30000/1001)", async () => {
    // 29.97fps, 100s, trim 30 frames from start → ~1.001s
    mocks.runFfprobe.mockResolvedValueOnce("30000/1001\n100\n")

    await trimVideo({ videoUrl: "u", startTime: 0, trimStartFrames: 30 })

    const args = ffargs()
    const ssIdx = args.indexOf("-ss")
    expect(parseFloat(args[ssIdx + 1] as string)).toBeCloseTo(1.001, 2)
  })

  it("throws when fps probe fails (no silent miscut)", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("garbage\n")

    await expect(
      trimVideo({ videoUrl: "u", startTime: 0, trimStartFrames: 60 }),
    ).rejects.toThrow(/probe fps\/duration/)
  })

  it("outputSilentVideo true → -an, no audio codec", async () => {
    await trimVideo({ videoUrl: "u", startTime: 0, outputSilentVideo: true })
    const args = ffargs()
    expect(args).toContain("-an")
    expect(args).not.toContain("aac")
  })

  it("outputSilentVideo false → AAC audio re-encode", async () => {
    await trimVideo({ videoUrl: "u", startTime: 0, outputSilentVideo: false })
    const args = ffargs()
    expect(args).toContain("aac")
    expect(args).not.toContain("-an")
  })

  it("seconds mode: trimStartSeconds sets -ss directly, no fps probe", async () => {
    // probeTrimMetadata is invoked, but only the duration line matters; mock
    // returns "30/1\n10\n" anyway so the parser is happy.
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n10\n")
    await trimVideo({ videoUrl: "u", startTime: 999, trimStartSeconds: 3 })
    const args = ffargs()
    expect(args[args.indexOf("-ss") + 1]).toBe("3")
  })

  it("seconds mode: trimEndSeconds sets endTime = duration - trimEndSeconds", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n10\n")
    await trimVideo({ videoUrl: "u", startTime: 0, trimEndSeconds: 2 })
    const args = ffargs()
    // duration 10s - 2 = 8 → -t (8 - 0) = 8
    expect(args[args.indexOf("-t") + 1]).toBe("8")
  })

  it("keep-last-seconds: probes duration, seeks (duration - N) seconds", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n20\n") // 20s duration
    await trimVideo({ videoUrl: "u", startTime: 0, keepLastSeconds: 5 })
    const args = ffargs()
    // start = 20 - 5 = 15, end = 20 → -t (20 - 15) = 5
    expect(args[args.indexOf("-ss") + 1]).toBe("15")
    expect(args[args.indexOf("-t") + 1]).toBe("5")
  })

  it("keep-last-seconds: clamps to source length when N exceeds duration", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n3\n") // 3s source
    await trimVideo({ videoUrl: "u", startTime: 0, keepLastSeconds: 30 })
    const args = ffargs()
    // start = max(0, 3 - 30) = 0, end = 3 → -t 3
    expect(args[args.indexOf("-ss") + 1]).toBe("0")
    expect(args[args.indexOf("-t") + 1]).toBe("3")
  })

  it("keep-first-seconds: -ss 0 + -t N (clamped to duration)", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n20\n")
    await trimVideo({ videoUrl: "u", startTime: 999, keepFirstSeconds: 5 })
    const args = ffargs()
    expect(args[args.indexOf("-ss") + 1]).toBe("0")
    expect(args[args.indexOf("-t") + 1]).toBe("5")
  })

  it("keep-first-seconds: clamps to source length", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("30/1\n3\n")
    await trimVideo({ videoUrl: "u", startTime: 0, keepFirstSeconds: 30 })
    const args = ffargs()
    // start = 0, end = min(3, 30) = 3 → -t 3
    expect(args[args.indexOf("-t") + 1]).toBe("3")
  })
})

// ===========================================================================
// 6) trim-audio.ts
// ===========================================================================

describe("trimAudio", () => {
  it.each(["mp3", "wav", "aac"] as const)("%s: refuses an end at or before its start, before any download, as a deterministic error", async (audioFormat) => {
    for (const [startTime, endTime] of [[3, 2], [2, 2]]) {
      const err = await trimAudio({ videoUrl: "https://r2.example/video.mp4", audioFormat, startTime, endTime }, RIGHTS).catch((e: unknown) => e)
      expect(isDeterministicJobError(err)).toBe(true)
      expect((err as Error).message).toBe("The end time must be after the start time.")
    }
    expect(mocks.downloadFile).not.toHaveBeenCalled()
    expect(mocks.runFfmpeg).not.toHaveBeenCalled()
  })

  it("uses downloadFile for non-social-media URLs", async () => {
    await trimAudio({ videoUrl: "https://r2.example/video.mp4" }, RIGHTS)
    expect(mocks.downloadFile).toHaveBeenCalled()
    expect(mocks.youtubedl).not.toHaveBeenCalled()
  })

  it.each([
    "https://youtube.com/watch?v=x",
    "https://youtu.be/x",
    "https://tiktok.com/@x/video/123",
    "https://instagram.com/reel/x/",
    "https://twitter.com/x/status/1",
    "https://x.com/x/status/1",
    "https://facebook.com/watch?v=x",
    "https://fb.watch/x/",
  ])("uses yt-dlp for social media URL %s", async (url) => {
    await trimAudio({ videoUrl: url }, RIGHTS)
    expect(mocks.youtubedl).toHaveBeenCalled()
    expect(mocks.downloadFile).not.toHaveBeenCalled()
    // The library spawns yt-dlp itself: its options carry deno as the only JS runtime.
    expect(mocks.youtubedl.mock.calls[0][1]).toMatchObject({ noJsRuntimes: true, jsRuntimes: "deno" })
  })

  it("default audioFormat is mp3, encoded through the MP3 chain (mp3-encode.ts)", async () => {
    await trimAudio({ videoUrl: "https://r2/x.mp4" }, RIGHTS)
    const args = ffargs()
    expect(args.slice(args.indexOf("-vn") + 1, -1)).toEqual(mp3EncodeArgs({ cut: {} }))
    expect(args[args.indexOf("-c:a") + 1]).toBe("libmp3lame")
  })

  it.each([
    ["wav", "pcm_s16le"],
    ["aac", "aac"],
  ] as const)("audioFormat %s → codec %s", async (format, codec) => {
    await trimAudio({ videoUrl: "https://r2/x.mp4", audioFormat: format }, RIGHTS)
    const args = ffargs()
    const idx = args.indexOf("-acodec")
    expect(args[idx + 1]).toBe(codec)
  })

  it("wav/aac: -ss + -to on the output when startTime + endTime set", async () => {
    await trimAudio({ videoUrl: "https://r2/x.mp4", audioFormat: "wav", startTime: 5, endTime: 15 }, RIGHTS)
    const args = ffargs()
    expect(args).toContain("-ss")
    expect(args[args.indexOf("-ss") + 1]).toBe("5")
    expect(args).toContain("-to")
    expect(args[args.indexOf("-to") + 1]).toBe("15")
  })

  it("mp3: the same cut inside the MP3 chain (from 5 s, for the 10 s to 15 s), never on the output", async () => {
    await trimAudio({ videoUrl: "https://r2/x.mp4", startTime: 5, endTime: 15 }, RIGHTS)
    const args = ffargs()
    expect(args).not.toContain("-ss")
    expect(args).not.toContain("-to")
    expect(args[args.indexOf("-af") + 1]).toMatch(/,atrim=start=5\.000000:duration=10\.000000,asetnsamples=n=1152:p=0$/)
  })

  it("strips video stream with -vn", async () => {
    await trimAudio({ videoUrl: "https://r2/x.mp4" }, RIGHTS)
    expect(ffargs()).toContain("-vn")
  })

  it("wraps yt-dlp errors with stderr context", async () => {
    const err = new Error("download failed") as Error & { stderr: string }
    err.stderr = "video unavailable"
    mocks.youtubedl.mockRejectedValueOnce(err)

    await expect(trimAudio({ videoUrl: "https://youtube.com/x" }, RIGHTS))
      .rejects.toThrow(/yt-dlp download failed/)
  })

  it("returns audioPath with the chosen extension", async () => {
    const result = await trimAudio({ videoUrl: "https://r2/x.mp4", audioFormat: "wav" }, RIGHTS)
    expect(result.audioPath).toMatch(/output\.wav$/)
  })
})

// ===========================================================================
// 7) adjust-volume.ts
// ===========================================================================

describe("adjustVolume", () => {
  it("throws when neither audioUrl nor videoUrl provided", async () => {
    await expect(adjustVolume({})).rejects.toThrow(
      /audioUrl or videoUrl is required/,
    )
  })

  it("default volume is 100 → filter volume=1", async () => {
    await adjustVolume({ audioUrl: "https://r2/a.mp3" })
    const args = ffargs()
    const idx = args.indexOf("-af")
    expect(args[idx + 1]).toContain("volume=1")
  })

  it("custom volume 50 → volume=0.5", async () => {
    await adjustVolume({ audioUrl: "https://r2/a.mp3", volume: 50 })
    const args = ffargs()
    expect(args[args.indexOf("-af") + 1]).toContain("volume=0.5")
  })

  it("normalize true → adds loudnorm filter", async () => {
    await adjustVolume({ audioUrl: "https://r2/a.mp3", normalize: true })
    expect(ffargs()[ffargs().indexOf("-af") + 1]).toContain("loudnorm")
  })

  it("normalize false (default) omits loudnorm", async () => {
    await adjustVolume({ audioUrl: "https://r2/a.mp3" })
    expect(ffargs()[ffargs().indexOf("-af") + 1]).not.toContain("loudnorm")
  })

  it("fadeIn > 0 adds afade=t=in:d=...", async () => {
    await adjustVolume({ audioUrl: "https://r2/a.mp3", fadeIn: 2 })
    expect(ffargs()[ffargs().indexOf("-af") + 1]).toContain("afade=t=in:d=2")
  })

  // The fade-out ENDS at the end: it starts at the audio's length minus the
  // fade (without `st` ffmpeg runs it from 0, fading the clip's first seconds).
  it("fadeOut > 0 adds afade=t=out starting fadeOut before the audio's end", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("12.500000\n")
    await adjustVolume({ audioUrl: "https://r2/a.mp3", fadeOut: 3 })
    expect(ffargs()[ffargs().indexOf("-af") + 1]).toContain("afade=t=out:st=9.500:d=3")
    expect(mocks.runFfprobe.mock.calls.at(-1)![0]).toEqual(expect.arrayContaining(["-select_streams", "a:0", "-show_entries", "stream=duration"]))
  })

  it("fadeOut reads the container's length when the audio stream states none", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("N/A\n")
    mocks.getVideoDuration.mockResolvedValueOnce(8)
    await adjustVolume({ videoUrl: "https://r2/v.mp4", fadeOut: 2 })
    expect(ffargs()[ffargs().indexOf("-af") + 1]).toContain("afade=t=out:st=6.000:d=2")
  })

  it("a fade-out longer than the audio starts at 0", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("1.5\n")
    await adjustVolume({ audioUrl: "https://r2/a.mp3", fadeOut: 4 })
    expect(ffargs()[ffargs().indexOf("-af") + 1]).toContain("afade=t=out:st=0.000:d=4")
  })

  it("fails rather than fade from the start when the length cannot be read", async () => {
    mocks.runFfprobe.mockRejectedValueOnce(new Error("ffprobe failed"))
    mocks.getVideoDuration.mockResolvedValueOnce(Number.NaN)
    await expect(adjustVolume({ audioUrl: "https://r2/a.mp3", fadeOut: 3 })).rejects.toThrow(/fade-out/)
  })

  it("reads no length when there is no fade-out", async () => {
    mocks.runFfprobe.mockClear()
    await adjustVolume({ audioUrl: "https://r2/a.mp3", fadeIn: 1 })
    expect(mocks.runFfprobe).not.toHaveBeenCalled()
  })

  it("video mode: streams-copy video, applies audio filters", async () => {
    const result = await adjustVolume({ videoUrl: "https://r2/v.mp4", volume: 80 })
    expect(result.inputType).toBe("video")
    const args = ffargs()
    const idx = args.indexOf("-c:v")
    expect(args[idx + 1]).toBe("copy")
    expect(args).toContain("-af")
  })

  it("audio mode: only -af, no -c:v", async () => {
    const result = await adjustVolume({ audioUrl: "https://r2/a.mp3" })
    expect(result.inputType).toBe("audio")
    expect(ffargs()).not.toContain("-c:v")
  })

  it("video URL takes precedence when both provided", async () => {
    const result = await adjustVolume({
      videoUrl: "https://r2/v.mp4",
      audioUrl: "https://r2/a.mp3",
    })
    expect(result.inputType).toBe("video")
  })

  it("detects extension from video URL (.mov)", async () => {
    await adjustVolume({ videoUrl: "https://r2/clip.mov" })
    const downloadCall = mocks.downloadFile.mock.calls[0]
    expect(downloadCall[1]).toMatch(/input\.mov$/)
  })

  it("falls back to mp4/mp3 default extension when URL has none", async () => {
    await adjustVolume({ videoUrl: "https://r2/no-ext" })
    const downloadCall = mocks.downloadFile.mock.calls[0]
    expect(downloadCall[1]).toMatch(/input\.mp4$/)
  })
})

// ===========================================================================
// 8) loop-video.ts
// ===========================================================================

describe("a step that stream-copies the picture it is given reads it as given; one that re-encodes reads a door (decided 2026-11-22)", () => {
  it("Loop Video: a plain repeat reads as given; the duration mode and a smart cut before a repeat read the door", async () => {
    const { downloadEditingSource } = await import("../editing-source.js")
    await loopVideo({ videoUrl: "u", mode: "repeat", repeatCount: 2 })
    expect(downloadEditingSource).not.toHaveBeenCalled()
    expect(mocks.downloadFile).toHaveBeenCalledTimes(1)
    await loopVideo({ videoUrl: "u", mode: "duration", targetDuration: 10 }).catch(() => undefined)
    expect(downloadEditingSource).toHaveBeenCalledTimes(1)
    await loopVideo({ videoUrl: "u", mode: "repeat", repeatCount: 2, smartLoopCutBeforeRepeat: true }).catch(() => undefined)
    expect(downloadEditingSource).toHaveBeenCalledTimes(2)
  })

  it("Trim Video: a keyframe cut reads as given; a precise cut reads the door", async () => {
    const { downloadEditingSource } = await import("../editing-source.js")
    await trimVideo({ videoUrl: "u", startTime: 1, endTime: 2, losslessKeyframe: true }).catch(() => undefined)
    expect(downloadEditingSource).not.toHaveBeenCalled()
    await trimVideo({ videoUrl: "u", startTime: 1, endTime: 2 })
    expect(downloadEditingSource).toHaveBeenCalledTimes(1)
  })
})

describe("loopVideo", () => {
  it("repeat mode: writes a filelist with N copies and stream-copies", async () => {
    await loopVideo({
      videoUrl: "u", mode: "repeat", repeatCount: 3,
    })

    expect(mocks.fsWriteFile).toHaveBeenCalledOnce()
    const written = mocks.fsWriteFile.mock.calls[0][1] as string
    const lines = written.split("\n")
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatch(/^file '\/tmp\/work\/input\.mp4'$/)

    const args = ffargs()
    expect(args).toContain("concat")
    expect(args).toContain("-c")
    expect(args[args.indexOf("-c") + 1]).toBe("copy")
  })

  it("repeat mode: default repeatCount = 2", async () => {
    await loopVideo({ videoUrl: "u", mode: "repeat" })
    const written = mocks.fsWriteFile.mock.calls[0][1] as string
    expect(written.split("\n")).toHaveLength(2)
  })

  it("escapes single quotes in input path for the filelist", async () => {
    mocks.createWorkDir.mockResolvedValueOnce("/tmp/work's-dir")
    await loopVideo({ videoUrl: "u", mode: "repeat", repeatCount: 1 })

    const written = mocks.fsWriteFile.mock.calls[0][1] as string
    expect(written).toContain("work'\\''s-dir")
  })

  it("duration mode: probes clip duration, computes timesNeeded = ceil(target/clip)", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("3.5\n") // 3.5s clip

    await loopVideo({
      videoUrl: "u", mode: "duration", targetDuration: 10,
    })

    // ceil(10 / 3.5) = 3 repeats
    const written = mocks.fsWriteFile.mock.calls[0][1] as string
    expect(written.split("\n")).toHaveLength(3)
  })

  it("duration mode: trims output to exact targetDuration with -t", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("3.5\n")

    await loopVideo({
      videoUrl: "u", mode: "duration", targetDuration: 10,
    })

    const args = ffargs()
    const tIdx = args.indexOf("-t")
    expect(args[tIdx + 1]).toBe("10")
  })

  it("duration mode: re-encodes with libx264 (not stream-copy)", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("5\n")

    await loopVideo({ videoUrl: "u", mode: "duration", targetDuration: 8 })

    const args = ffargs()
    expect(args).toContain("libx264")
  })

  it("duration mode: throws when clip duration cannot be parsed", async () => {
    mocks.runFfprobe.mockResolvedValueOnce("garbage\n")

    await expect(
      loopVideo({ videoUrl: "u", mode: "duration", targetDuration: 10 }),
    ).rejects.toThrow(/Could not determine clip duration/)
  })

  it("smartLoopCutBeforeRepeat: replaces input path with smart-cut output before concat", async () => {
    mocks.smartLoopCut.mockResolvedValueOnce({
      videoPath: "/tmp/work/smart-cut.mp4",
      chosenFrameIndex: 200,
      psnr: 35,
      sourceFrameCount: 240,
      fps: 24,
    })

    const result = await loopVideo({
      videoUrl: "u", mode: "repeat", repeatCount: 2,
      smartLoopCutBeforeRepeat: true, smartLoopCutLookback: 16,
    })

    // Cut from the file Loop Video downloaded (its editing source), never a second download.
    expect(mocks.smartLoopCut).toHaveBeenCalledWith({
      videoUrl: "u", lookbackFrames: 16, inputPath: expect.stringContaining("input.mp4"),
    })
    const written = mocks.fsWriteFile.mock.calls[0][1] as string
    expect(written).toContain("smart-cut.mp4")
    expect(result.smartLoopCutMeta).toEqual({
      chosenFrameIndex: 200,
      psnr: 35,
      sourceFrameCount: 240,
      fps: 24,
    })
  })

  it("returns LoopVideoResult with no smartLoopCutMeta when feature off", async () => {
    const result = await loopVideo({
      videoUrl: "u", mode: "repeat", repeatCount: 2,
    })
    expect(result.outputPath).toBe("/tmp/work/output.mp4")
    expect(result.smartLoopCutMeta).toBeUndefined()
  })
})
