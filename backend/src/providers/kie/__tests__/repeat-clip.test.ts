// @test-reads-none its clips are made in a temporary folder; no file of the repo is read
/**
 * A film shot's clip repeated to the end of a line longer than it
 * (`../../video/repeat-clip.ts`): what the film's Lip Sync model is sent, so the last
 * words of the line are not lost.
 *
 * The real chain on real files, the download (a copy of the local file) and the
 * upload stood in. Runs where ffmpeg with libx264 is on PATH (Backend Tests
 * install the production-pinned build).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { copyFile, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const world = vi.hoisted(() => ({
  /** What each URL serves: a local file. */
  files: new Map<string, string>(),
  /** Where the stored copy is kept for the test to read, and where it was made. */
  stored: "",
  madeAt: "",
  uploads: [] as string[],
  /** The length the finished copy is read at, when a test makes it one of its own. */
  readsAs: undefined as number | undefined,
}))

vi.mock("../../video/ffmpeg-utils.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../video/ffmpeg-utils.js")>()
  return {
    ...actual,
    downloadFile: async (url: string, dest: string) => {
      const source = world.files.get(url)
      if (!source) throw new Error(`Failed to download: ${url} (404)`)
      await copyFile(source, dest)
    },
    getVideoStreamDuration: async (path: string) => world.readsAs ?? actual.getVideoStreamDuration(path),
  }
})
vi.mock("../../../lib/job-scratch.js", () => ({
  uploadJobScratchFile: async (path: string, name: string, ext: string, contentType: string) => {
    world.uploads.push(`${name}.${ext} ${contentType}`)
    world.madeAt = path
    await copyFile(path, world.stored)
    return `https://cdn.test/scratch/${name}.${ext}`
  },
}))

import { repeatClipArgs, repeatClipForLine, repeatedClipFrames } from "../../video/repeat-clip.js"

const COPY_URL = "https://cdn.test/scratch/lip-sync-clip-repeated.mp4"

describe("the copy's length in frames", () => {
  it.each([
    ["24/1", 5, 120],
    ["24/1", 5.01, 121],
    ["25/1", 16.4, 410],
    ["30000/1001", 7.2, 216],
  ])("at %s frames a second, a line of %s s takes %i frames: the fewest that cover it", (fpsRational, sec, frames) => {
    expect(repeatedClipFrames({ fpsRational }, sec)).toEqual({ rate: fpsRational, frames })
  })

  it("a clip with no constant rate is copied at 30 frames a second", () => {
    expect(repeatedClipFrames({}, 5.01)).toEqual({ rate: "30", frames: 151 })
  })
})

describe("repeatClipArgs", () => {
  const probe = { fpsRational: "24/1", videoBitRate: 6_000_000, pixFmt: "yuv420p" }

  it("loops the picture alone, at the source's own bitrate, and stops at the line's end", () => {
    const args = repeatClipArgs("/in", "/out.mp4", probe, 7.2, { n: 2, log: "/pass" })
    expect(args.join(" ")).toContain("-stream_loop -1 -i /in -map 0:v:0 -an")
    expect(args.join(" ")).toContain("-frames:v 173")
    expect(args.join(" ")).toContain("-b:v 6000000 -pass 2 -passlogfile /pass")
    expect(args.at(-1)).toBe("/out.mp4")
  })

  it("the first pass writes no file", () => {
    const args = repeatClipArgs("/in", "/out.mp4", probe, 7.2, { n: 1, log: "/pass" })
    expect(args).not.toContain("/out.mp4")
    expect(args.slice(-3)).toEqual(["-f", "null", "-"])
  })
})

const hasFfmpeg = (() => {
  try {
    return execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { stdio: ["ignore", "pipe", "ignore"] }).toString().includes("libx264")
  } catch {
    return false
  }
})()

describe.skipIf(!hasFfmpeg)("repeatClipForLine on real files", () => {
  let dir = ""
  const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], { stdio: "ignore" })
  /** The copy's streams: each one's kind, and the picture's frames counted by decoding them. */
  const streamsOf = (path: string) =>
    (JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,nb_read_frames,duration,width,height", "-of", "json", path]).toString()) as {
      streams: Array<{ codec_type: string; nb_read_frames: string; duration: string; width: number; height: number }>
    }).streams
  /** Which half of the clip is on screen at `sec`: its first second is red, its second one blue. */
  const colourAt = (path: string, sec: number) => {
    const [r, , b] = execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-ss", String(sec), "-i", path, "-frames:v", "1", "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
    return r! > b! ? "red" : "blue"
  }
  /** A clip of 2 s at `rate`, red then blue, with a sound that runs a little past the picture as a generated clip's does. */
  const clip = (name: string, rate: string) => {
    const path = join(dir, name)
    ffmpeg(
      "-f", "lavfi", "-i", `color=red:s=320x240:r=${rate}:d=1`,
      "-f", "lavfi", "-i", `color=blue:s=320x240:r=${rate}:d=1`,
      "-f", "lavfi", "-i", "sine=f=440:r=44100:d=2.08",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1,noise=alls=20:allf=t[v]",
      "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path,
    )
    const url = `https://cdn.test/shots/${name}`
    world.files.set(url, path)
    return url
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "repeat-clip-"))
    world.stored = join(dir, "stored.mp4")
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  beforeEach(() => {
    world.uploads = []
    world.readsAs = undefined
  })

  it.each([
    ["24", 24, 5.3],
    ["30000/1001", 30000 / 1001, 5.3],
    // Barely longer than the clip.
    ["25", 25, 2.01],
  ])("at %s frames a second, the copy plays the clip again until the line ends", async (rate, fps, lineSec) => {
    const url = clip(`clip-${rate.replace("/", "-")}.mp4`, rate)
    expect(await repeatClipForLine(url, lineSec, "LatentSync")).toBe(COPY_URL)
    expect(world.uploads).toEqual(["lip-sync-clip-repeated.mp4 video/mp4"])

    const streams = streamsOf(world.stored)
    expect(streams).toHaveLength(1)
    expect(streams[0]).toMatchObject({ codec_type: "video", width: 320, height: 240 })
    const frames = Number(streams[0]!.nb_read_frames)
    expect(frames).toBe(Math.ceil(lineSec * fps))
    expect(frames / fps).toBeGreaterThanOrEqual(lineSec)
    expect(Number(streams[0]!.duration)).toBeCloseTo(frames / fps, 2)
    const seen = [0.5, 1.5, 2.5, 3.5, 4.5].filter((sec) => sec < lineSec)
    expect(seen.map((sec) => colourAt(world.stored, sec))).toEqual(["red", "blue", "red", "blue", "red"].slice(0, seen.length))
    // Nothing of the work is left on disk.
    expect(existsSync(dirname(world.madeAt))).toBe(false)
  }, scaledTimeout(60_000))

  it("a copy that plays shorter than the line is not stored: the run fails", async () => {
    const url = clip("short.mp4", "24")
    world.readsAs = 2
    await expect(repeatClipForLine(url, 5.3, "LatentSync")).rejects.toThrow(/LatentSync: the clip could not be repeated to the end of its line/)
    expect(world.uploads).toEqual([])
  }, scaledTimeout(60_000))

  it("a clip that cannot be fetched, or has no picture, fails the run", async () => {
    await expect(repeatClipForLine("https://cdn.test/shots/gone.mp4", 5.3, "LatentSync")).rejects.toThrow(/404/)
    const sound = join(dir, "sound.m4a")
    ffmpeg("-f", "lavfi", "-i", "sine=f=440:d=1", "-c:a", "aac", sound)
    world.files.set("https://cdn.test/shots/sound.m4a", sound)
    await expect(repeatClipForLine("https://cdn.test/shots/sound.m4a", 5.3, "LatentSync")).rejects.toThrow()
    expect(world.uploads).toEqual([])
  }, scaledTimeout(60_000))
})
