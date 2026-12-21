// @test-reads-none reads only the temp files it writes
/**
 * An extension that may come back as the new seconds alone or as the clip it
 * was sent followed by the new seconds (`../extend-joined-return.ts`, Muse
 * Video 2.0, decided 2026-12-20): how an answer is read (pure), and, on real
 * files with sound, its opening compared with the sent tail and the delivery
 * the run makes of each reading, which keeps the source whole. Skips the
 * real-ffmpeg part when ffmpeg is not on PATH (CI installs the pinned build).
 *
 * The clips are solid colours, one per stretch of footage: the source's head
 * red, its sent tail green then yellow; the model's re-render of that tail a
 * slightly paler green then a slightly paler yellow (a re-render is close, never
 * the same); its new seconds blue under a moving test pattern across their top
 * third (so no two of their frames repeat; the centre, which is read, stays blue). A delivery that kept any of the
 * re-render shows its paler colours; one that lost the source's own footage
 * is short of red, green or yellow.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import { runFfmpeg, runFfprobe } from "../ffmpeg-utils.js"
import {
  averagePsnrDb,
  compareOpening,
  endFrameArgs,
  FRAME_MARGIN_DB,
  FRAME_MATCH_FLOOR_DB,
  frameVerdict,
  joinedReturnToleranceSec,
  openingCompareArgs,
  readReturnedClip,
  returnedChargedSec,
  type OpeningComparison,
} from "../extend-joined-return.js"
import { pictureSecondsOf, stitchExtension } from "../extend-stitch.js"
import { stitchRate } from "../extend-stitch-args.js"
import { extractTailToFile } from "../extract-tail.js"
import { probeMatchedOrThrow } from "../matched-encode.js"
import { cutNativeExtension, nativeExtensionCutStartSec } from "../native-extension-cut.js"
import { TAIL_RECIPES } from "../../../lib/extend-recipe.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const MUSE = TAIL_RECIPES["muse-video-2-extend"]
const NEW_ONLY_PAST_SEC = MUSE.mayReturnSentClip!.newOnlyPastSec

describe("Muse Video 2.0 Extend's recipe", () => {
  it("reads its answer by its frames, a new-only answer up to 1.5 s past the seconds added agreeing with its length", () => {
    expect(MUSE.mayReturnSentClip!.newOnlyPastSec).toBe(1.5)
    expect(MUSE.returnsSentClip).toBeUndefined()
  })

  it("joins the new part of a sent-clip-first answer as Gemini Omni Flash 1.2's is, and a new-only answer with its own stitch", () => {
    expect(MUSE.mayReturnSentClip!.sentClipStitch).toEqual({ ...TAIL_RECIPES["gemini-omni-flash-1-2-extend"].stitch })
    expect(MUSE.stitch.smartCut).toBeUndefined()
    expect(MUSE.stitch.fallbackTrims).toEqual({ trimEndFrames: 0, trimStartFrames: 0 })
  })
})

describe("frameVerdict", () => {
  const verdict = (openingDb: number, continuationDb: number) => frameVerdict({ openingDb, continuationDb })

  it("an opening that matches the sent tail's first frame is the sent clip first", () => {
    expect(verdict(32, 9)).toBe("sent-clip-first")
  })

  it("an opening that matches the sent tail's last frame is the new seconds alone", () => {
    expect(verdict(9, 40)).toBe("new-only")
  })

  it(`decides only by ${FRAME_MARGIN_DB} dB or more, at ${FRAME_MATCH_FLOOR_DB} dB or more`, () => {
    expect(verdict(FRAME_MATCH_FLOOR_DB, FRAME_MATCH_FLOOR_DB - FRAME_MARGIN_DB)).toBe("sent-clip-first")
    expect(verdict(FRAME_MATCH_FLOOR_DB - FRAME_MARGIN_DB, FRAME_MATCH_FLOOR_DB)).toBe("new-only")
    expect(verdict(30, 30 - FRAME_MARGIN_DB + 0.01)).toBe("undecided")
    expect(verdict(FRAME_MATCH_FLOOR_DB - 0.01, 5)).toBe("undecided")
  })

  it("a still shot (both ends alike) and a new shot (like neither) are undecided", () => {
    expect(verdict(45, 44)).toBe("undecided")
    expect(verdict(11, 12)).toBe("undecided")
  })
})

describe("readReturnedClip", () => {
  const SENT_CLIP_FIRST: OpeningComparison = { openingDb: 35, continuationDb: 10 }
  const NEW_ONLY: OpeningComparison = { openingDb: 10, continuationDb: 35 }
  const UNDECIDED: OpeningComparison = { openingDb: 40, continuationDb: 40 }
  const read = (comparison: OpeningComparison | undefined, returnedSec: number | undefined, sentSec: number, addedSec: number, fps = 24) =>
    readReturnedClip({ comparison, returnedSec, sentSec, addedSec, newOnlyPastSec: NEW_ONLY_PAST_SEC, fps })

  it("the staging answers (8 s for 4 s sent and 4 added; 14 s for 10 s sent and 4 added): the sent clip first, 4 s new", () => {
    expect(read(SENT_CLIP_FIRST, 8, 4, 4)).toEqual({ carriesSentClip: true, decidedBy: "frames", frames: "sent-clip-first", lengthAgrees: true, newSec: 4 })
    expect(read(SENT_CLIP_FIRST, 14, 10, 4)).toEqual({ carriesSentClip: true, decidedBy: "frames", frames: "sent-clip-first", lengthAgrees: true, newSec: 4 })
  })

  it("the probes' answers (4 s for 4 s added): the new seconds alone", () => {
    expect(read(NEW_ONLY, 4, 10, 4)).toEqual({ carriesSentClip: false, decidedBy: "frames", frames: "new-only", lengthAgrees: true, newSec: 4 })
  })

  // The four answers a reading by length alone gets wrong: the frames decide each one.
  it("a 2 s source, 4 s asked, 5.6 s of new seconds alone: new seconds, all of them", () => {
    expect(read(NEW_ONLY, 5.6, 2, 4)).toMatchObject({ carriesSentClip: false, lengthAgrees: false, newSec: 5.6 })
  })

  it("a 15 s source (10 s sent), 30 s asked, 32 s of new seconds alone: new seconds, nothing of the source dropped", () => {
    expect(read(NEW_ONLY, 32, 10, 30)).toMatchObject({ carriesSentClip: false, lengthAgrees: false, newSec: 32 })
  })

  it("a 10 s tail sent, 4 s asked, 6 s of new seconds alone: delivered, never refused as too short", () => {
    expect(read(NEW_ONLY, 6, 10, 4)).toMatchObject({ carriesSentClip: false, lengthAgrees: false, newSec: 6 })
  })

  it("a sent-clip-first answer near the seconds asked (2 s sent, 4 asked, 5 s back): its 3 s after the sent clip", () => {
    expect(read(SENT_CLIP_FIRST, 5, 2, 4)).toMatchObject({ carriesSentClip: true, lengthAgrees: false, newSec: 3 })
  })

  it("frames undecided: the sent clip first only at the seconds sent plus added, to within a frame and a quarter second", () => {
    expect(joinedReturnToleranceSec(24)).toBeCloseTo(1 / 24 + 0.25, 12)
    const tol = joinedReturnToleranceSec(24)
    expect(read(UNDECIDED, 14 + tol - 1e-9, 10, 4)).toMatchObject({ carriesSentClip: true, decidedBy: "length", lengthAgrees: true })
    expect(read(UNDECIDED, 14 - tol + 1e-9, 10, 4)).toMatchObject({ carriesSentClip: true, decidedBy: "length" })
    expect(read(UNDECIDED, 4, 10, 4)).toMatchObject({ carriesSentClip: false, decidedBy: "length", lengthAgrees: true, newSec: 4 })
  })

  it("frames undecided, any other length: the new seconds alone, so the source is joined whole and nothing of it is dropped", () => {
    // 20 s for 10 s sent and 4 added: fits neither; joined whole after the source, logged.
    expect(read(UNDECIDED, 20, 10, 4)).toMatchObject({ carriesSentClip: false, decidedBy: "length", lengthAgrees: false, newSec: 20 })
    expect(read(UNDECIDED, 14 + joinedReturnToleranceSec(24) + 0.01, 10, 4)).toMatchObject({ carriesSentClip: false, lengthAgrees: false })
  })

  it("not compared (no reading of the frames) is undecided: the length decides", () => {
    expect(read(undefined, 8, 4, 4)).toMatchObject({ carriesSentClip: true, decidedBy: "length", frames: "undecided" })
  })

  it("a sent-clip-first answer no longer than the seconds sent holds no new seconds", () => {
    expect(read(SENT_CLIP_FIRST, 9.8, 10, 4)).toMatchObject({ carriesSentClip: true, newSec: undefined })
  })

  it("no picture reads as no new seconds", () => {
    expect(read(undefined, undefined, 10, 4)).toMatchObject({ carriesSentClip: false, newSec: undefined })
    expect(read(SENT_CLIP_FIRST, 0, 10, 4).newSec).toBeUndefined()
  })
})

describe("returnedChargedSec", () => {
  it("counts the seconds returned by the container-overhang rule (a quarter second past a whole second is that second)", () => {
    expect(returnedChargedSec(8.04)).toBe(8)
    expect(returnedChargedSec(14.25)).toBe(14)
    expect(returnedChargedSec(4.3)).toBe(4.3)
    expect(returnedChargedSec(undefined)).toBe(0)
    expect(returnedChargedSec(0)).toBe(0)
  })
})

describe("averagePsnrDb", () => {
  it("averages the pairs, an identical pair at 100 dB, and is 0 for none", () => {
    expect(averagePsnrDb("n:1 mse_avg:1 psnr_avg:20.00\nn:2 mse_avg:1 psnr_avg:30.00\n")).toBe(25)
    expect(averagePsnrDb("n:1 mse_avg:0 psnr_avg:inf\nn:2 mse_avg:1 psnr_avg:40.00\n")).toBe(70)
    expect(averagePsnrDb("")).toBe(0)
  })
})

describe("the comparison's ffmpeg arguments", () => {
  it("each still is the tail's first or last picture frame at the compare size", () => {
    expect(endFrameArgs("/w/tail.mp4", "first", "/w/f.png")).toEqual(
      ["-y", "-v", "error", "-i", "/w/tail.mp4", "-map", "0:v:0", "-vf", "scale=128:72,setsar=1,format=yuv420p", "-frames:v", "1", "/w/f.png"])
    expect(endFrameArgs("/w/tail.mp4", "last", "/w/l.png")).toEqual(
      ["-y", "-v", "error", "-sseof", "-1", "-i", "/w/tail.mp4", "-map", "0:v:0", "-vf", "scale=128:72,setsar=1,format=yuv420p", "-fps_mode", "passthrough", "-update", "1", "/w/l.png"])
  })

  it("compares the answer's first three frames with each still, writing nothing but the stats", () => {
    const args = openingCompareArgs({ returned: "/w/r.mp4", first: "/w/f.png", last: "/w/l.png", firstStats: "/w/a.log", lastStats: "/w/b.log" })
    expect(args.slice(0, 10)).toEqual(["-v", "error", "-i", "/w/r.mp4", "-loop", "1", "-i", "/w/f.png", "-loop", "1"])
    expect(args.slice(-4)).toEqual(["-an", "-f", "null", "-"])
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("[0:v:0]trim=end_frame=3,")
    expect(graph).toContain("psnr=stats_file=/w/a.log:shortest=1")
    expect(graph).toContain("psnr=stats_file=/w/b.log:shortest=1")
  })
})

function isFfmpegAvailable(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** The palette each stretch of footage is drawn in, as 8-bit RGB. */
const COLOURS = {
  red: [255, 0, 0],
  green: [0, 128, 0],
  yellow: [255, 255, 0],
  paleGreen: [16, 144, 16],
  paleYellow: [240, 240, 16],
  blue: [0, 0, 255],
  purple: [128, 0, 128],
} as const satisfies Record<string, readonly number[]>
type Colour = keyof typeof COLOURS
const hex = (c: Colour): string => "0x" + COLOURS[c].map((v) => v.toString(16).padStart(2, "0")).join("")

/** The source: 640x360 at 30 fps. The answer: 1280x720 at 24 fps (another size and rate, as the model's). */
const SOURCE = { size: "640x360", fps: 30, hz: 440 } as const
const ANSWER = { size: "1280x720", fps: 24, hz: 880 } as const
type Shape = typeof SOURCE | typeof ANSWER

/**
 * Write an MP4 that plays `parts` in order, each a solid colour for its
 * seconds (blue under a moving test pattern across its top third), at `shape`'s size
 * and rate, with a tone for the whole length.
 */
async function clip(path: string, parts: ReadonlyArray<readonly [Colour, number]>, shape: Shape): Promise<void> {
  const [w, h] = shape.size.split("x").map(Number) as [number, number]
  const total = parts.reduce((sum, [, sec]) => sum + sec, 0)
  const inputs = parts.flatMap(([c, sec]) => ["-f", "lavfi", "-i", `color=c=${hex(c)}:s=${shape.size}:r=${shape.fps}:d=${sec}`])
  const chains = parts.map(([c, sec], i) =>
    c === "blue"
      ? `testsrc2=s=${w}x${h / 3}:r=${shape.fps}:d=${sec}[m${i}];[${i}:v][m${i}]overlay=0:0:shortest=1[p${i}]`
      : `[${i}:v]null[p${i}]`)
  const graph = `${chains.join(";")};${parts.map((_, i) => `[p${i}]`).join("")}concat=n=${parts.length}:v=1:a=0[v]`
  await runFfmpeg([
    "-y", ...inputs,
    "-f", "lavfi", "-i", `sine=frequency=${shape.hz}:sample_rate=48000:duration=${total}`,
    "-filter_complex", graph, "-map", "[v]", "-map", `${parts.length}:a`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-crf", "16", "-c:a", "aac", "-shortest", path,
  ])
}

/** Each frame of `file`, in order, as the palette colour nearest its centre pixel. */
function colours(file: string): Colour[] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-vf", "crop=2:2,scale=1:1", "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { maxBuffer: 64 * 1024 * 1024 })
  const out: Colour[] = []
  const names = Object.keys(COLOURS) as Colour[]
  for (let k = 0; k + 2 < raw.length; k += 3) {
    const px = [raw[k]!, raw[k + 1]!, raw[k + 2]!]
    const distance = (c: Colour): number => COLOURS[c].reduce((sum: number, v, i) => sum + (v - px[i]!) ** 2, 0)
    out.push(names.reduce((best, c) => (distance(c) < distance(best) ? c : best)))
  }
  return out
}

/** The runs of one colour in a frame list, in order: [colour, frames]. */
function runs(frames: readonly Colour[]): Array<[Colour, number]> {
  const out: Array<[Colour, number]> = []
  for (const c of frames) {
    const last = out.at(-1)
    if (last && last[0] === c) last[1]++
    else out.push([c, 1])
  }
  return out
}

/** A stream's length in seconds, by ffprobe. */
async function streamSec(file: string, stream: "v:0" | "a:0"): Promise<number | undefined> {
  const out = JSON.parse(await runFfprobe(["-v", "error", "-select_streams", stream, "-show_entries", "stream=duration", "-of", "json", file])) as { streams: Array<{ duration?: string }> }
  const d = out.streams[0]?.duration
  return d === undefined ? undefined : Number(d)
}

/**
 * The delivery a Muse Video 2.0 Extend run makes, on real files, small: a 5 s
 * source (3 s red, 1 s green, 1 s yellow) whose last 2 s are the tail sent,
 * and 2 s asked. The steps are the run's (`finishTailExtension`): the tail cut
 * as the run cuts it, the answer's opening compared with it, the reading, and
 * the join: a sent-clip-first answer's new part cut where its sent clip ends
 * and joined with the recipe's sent-clip stitch; a new-only answer joined
 * whole with the recipe's own.
 */
describe.skipIf(!isFfmpegAvailable())("a Muse Video 2.0 Extend answer read and delivered (real ffmpeg, with sound)", () => {
  let dir: string
  let source: string
  let tail: string
  const SENT = 2
  const ADDED = 2
  const sourceFrames = (sec: number) => Math.round(sec * SOURCE.fps)

  beforeAll(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), "extend-joined-return-test-"))
    source = join(dir, "source.mp4")
    await clip(source, [["red", 3], ["green", 1], ["yellow", 1]], SOURCE)
    tail = await extractTailToFile(source, SENT, { measureFrom: "picture" })
  }, scaledTimeout(60_000))

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  /** Read the answer at `returned` against the tail and deliver it, as the run does. */
  const deliver = async (returned: string) => {
    const workDir = await fs.mkdtemp(join(dir, "w-"))
    const sentSec = pictureSecondsOf(await probeMatchedOrThrow(tail))!
    const probe = await probeMatchedOrThrow(returned)
    const returnedSec = pictureSecondsOf(probe)
    const comparison = await compareOpening(returned, tail, workDir)
    const reading = readReturnedClip({ comparison, returnedSec, fps: stitchRate(probe).fps, sentSec, addedSec: ADDED, newOnlyPastSec: NEW_ONLY_PAST_SEC })
    const extensionPath = reading.carriesSentClip
      ? await cutNativeExtension(returned, nativeExtensionCutStartSec(probe, sentSec), workDir, { sound: true })
      : returned
    const stitch = reading.carriesSentClip ? MUSE.mayReturnSentClip!.sentClipStitch : MUSE.stitch
    const out = await stitchExtension({ sourcePath: source, extensionPath, workDir, ...stitch })
    return {
      comparison,
      reading,
      picture: await streamSec(out.outputPath, "v:0"),
      sound: await streamSec(out.outputPath, "a:0"),
      colours: runs(colours(out.outputPath)),
    }
  }

  /** At most two frames either way, for an encoder's rounding at a join. */
  const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThanOrEqual(2)

  /** The source whole (3 s red, 1 s green, 1 s yellow), then `opening` (the answer's own), then `blueSec` of blue. */
  const sourceWholeThen = (r: Awaited<ReturnType<typeof deliver>>, blueSec: number, opening?: readonly [Colour, number]) => {
    expect(r.colours.map(([c]) => c)).toEqual(["red", "green", "yellow", ...(opening ? [opening[0]] : []), "blue"])
    near(r.colours[0]![1], sourceFrames(3))
    near(r.colours[1]![1], sourceFrames(1))
    near(r.colours[2]![1], sourceFrames(1))
    if (opening) near(r.colours[3]![1], sourceFrames(opening[1]))
    near(r.colours.at(-1)![1], sourceFrames(blueSec))
    expect(Math.abs(r.picture! - (5 + (opening?.[1] ?? 0) + blueSec))).toBeLessThan(0.1)
    expect(r.sound).toBeDefined()
    expect(Math.abs(r.sound! - r.picture!)).toBeLessThan(0.1)
  }

  it("the sent clip first, then the new seconds: read by its frames; the source whole, then only the new seconds", async () => {
    const returned = join(dir, "joined.mp4")
    await clip(returned, [["paleGreen", 1], ["paleYellow", 1], ["blue", ADDED]], ANSWER)
    const r = await deliver(returned)
    expect(r.comparison.openingDb).toBeGreaterThanOrEqual(FRAME_MATCH_FLOOR_DB)
    expect(r.reading).toMatchObject({ carriesSentClip: true, decidedBy: "frames", lengthAgrees: true })
    expect(r.reading.newSec).toBeCloseTo(ADDED, 1)
    sourceWholeThen(r, ADDED)
  }, scaledTimeout(120_000))

  it("the new seconds alone: read by its frames; the source whole, then the answer whole", async () => {
    const returned = join(dir, "new-only.mp4")
    await clip(returned, [["paleYellow", 0.25], ["blue", ADDED]], ANSWER)
    const r = await deliver(returned)
    expect(r.comparison.continuationDb).toBeGreaterThanOrEqual(FRAME_MATCH_FLOOR_DB)
    expect(r.reading).toMatchObject({ carriesSentClip: false, decidedBy: "frames", lengthAgrees: true })
    sourceWholeThen(r, ADDED, ["paleYellow", 0.25])
  }, scaledTimeout(120_000))

  it("the new seconds alone, longer than asked + 1.5 s and as long as sent + added: still new seconds, the source whole", async () => {
    const returned = join(dir, "new-only-long.mp4")
    await clip(returned, [["paleYellow", 0.25], ["blue", SENT + ADDED - 0.25]], ANSWER)
    const r = await deliver(returned)
    expect(r.reading).toMatchObject({ carriesSentClip: false, decidedBy: "frames", lengthAgrees: false })
    sourceWholeThen(r, SENT + ADDED - 0.25, ["paleYellow", 0.25])
  }, scaledTimeout(120_000))

  it("the sent clip first with fewer new seconds than asked (as short as a new-only answer may be): still cut where the sent clip ends", async () => {
    const returned = join(dir, "joined-short.mp4")
    await clip(returned, [["paleGreen", 1], ["paleYellow", 1], ["blue", 1.5]], ANSWER)
    const r = await deliver(returned)
    expect(r.reading).toMatchObject({ carriesSentClip: true, decidedBy: "frames", lengthAgrees: false })
    sourceWholeThen(r, 1.5)
  }, scaledTimeout(120_000))

  it("an answer that opens like neither end of the tail (a new shot) is undecided by its frames", async () => {
    const returned = join(dir, "new-shot.mp4")
    await clip(returned, [["purple", 0.5], ["blue", 1.5]], ANSWER)
    const workDir = await fs.mkdtemp(join(dir, "w-"))
    expect(frameVerdict(await compareOpening(returned, tail, workDir))).toBe("undecided")
  }, scaledTimeout(60_000))

  it("a tail whose two ends look alike (a still shot) leaves the frames undecided", async () => {
    const still = join(dir, "still.mp4")
    const returned = join(dir, "still-joined.mp4")
    await clip(still, [["green", SENT]], SOURCE)
    await clip(returned, [["paleGreen", SENT], ["blue", ADDED]], ANSWER)
    const workDir = await fs.mkdtemp(join(dir, "w-"))
    expect(frameVerdict(await compareOpening(returned, still, workDir))).toBe("undecided")
  }, scaledTimeout(60_000))
})
