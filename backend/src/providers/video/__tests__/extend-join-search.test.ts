// @test-reads-none reads only the temp files it writes
/**
 * The smart cut's join search on real files (`../extend-join-search.ts`,
 * `../extend-joined-match.ts`, decided 2026-12-21): an answer read and cut,
 * then delivered as the run delivers it (the new part cut by
 * `cutNativeExtension`, joined by the recipe's stitch), with real ffmpeg.
 * Skips when ffmpeg is not on PATH (CI installs the pinned build).
 *
 * The matcher is the cloud plugin's and never registers in this repo, so these
 * tests register a stand-in (`standInMatcher`) built the way that engine is:
 * each clip's frame count less two as the most it searches, the last frames
 * of one and the first of the other scaled to 192 wide as RGB, every pair's
 * PSNR over every byte, the best pair a genuine match at 24 dB or more. What
 * the proxies hold, where the windows lie and what is cut and delivered is
 * proven here on real files; that the private engine scores these files as
 * the stand-in does is not.
 *
 * The source is a test pattern turning slowly (`extend-answer-fixtures.ts`):
 * frames a sixtieth of a turn apart, so a replay of the source's own frames
 * scores far above any new frame (a replayed frame about 48 dB against its
 * original; a new one at most about 34).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import { runFfmpeg, runFfprobe } from "../ffmpeg-utils.js"
import { getSmartCutMatcher, registerSmartCutMatcher, type SmartCutMatcher } from "../smart-cut.js"
import { answerProxyArgs, endingProxyArgs, JOIN_PROXY_WIDTH, joinProxySize, placeOf, sourceEndingSearch } from "../extend-join-search.js"
import { readJoinedAnswer, type JoinedAnswer } from "../extend-joined-match.js"
import { compareOpening, type OpeningComparison } from "../extend-joined-return.js"
import { pictureSecondsOf, stitchExtension } from "../extend-stitch.js"
import { PROXY_MARGIN_FRAMES, stitchRate } from "../extend-stitch-args.js"
import { extractTailToFile } from "../extract-tail.js"
import { probeMatchedOrThrow } from "../matched-encode.js"
import { cutNativeExtension, nativeExtensionCutStartSec } from "../native-extension-cut.js"
import { TAIL_RECIPES } from "../../../lib/extend-recipe.js"
import { writeAnswer, writeSource, type ClipShape } from "./extend-answer-fixtures.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const MUSE = TAIL_RECIPES["muse-video-2-extend"]

describe("the proxies the matcher is given", () => {
  it("one size for both, the tail's displayed shape, 384 wide, even sides", () => {
    expect(joinProxySize(1920, 1080)).toEqual({ width: JOIN_PROXY_WIDTH, height: 216 })
    expect(joinProxySize(720, 1280)).toEqual({ width: 384, height: 682 })
    // An anamorphic 1440x1080 tail shown at 4:3 x 4:3 = 1920 wide.
    expect(joinProxySize(1440 * (4 / 3), 1080)).toEqual({ width: 384, height: 216 })
  })

  it("the source's ending: the tail's last second, scaled to that size", () => {
    expect(endingProxyArgs("/w/tail.mp4", { width: 384, height: 216 }, "/w/e.mp4").slice(0, 9)).toEqual(
      ["-y", "-sseof", "-1", "-i", "/w/tail.mp4", "-map", "0:v:0", "-vf", "scale=384:216,setsar=1"])
  })

  it("the answer's stretch: its own frames by index (no rate conversion), covered and cropped to that size", () => {
    const args = answerProxyArgs("/w/a.mp4", 130, 181, { width: 384, height: 216 }, "/w/n.mp4")
    expect(args[args.indexOf("-vf") + 1]).toBe("trim=start_frame=130:end_frame=181,setpts=PTS-STARTPTS,scale=384:216:force_original_aspect_ratio=increase,crop=384:216,setsar=1")
    expect(args).toContain("passthrough")
    const fromStart = answerProxyArgs("/w/a.mp4", 0, 10, { width: 384, height: 216 }, "/w/n.mp4")
    expect(fromStart[fromStart.indexOf("-vf") + 1]).toMatch(/^trim=end_frame=10,/)
  })

  it("the matched frame is the answer's own: the window's start plus the twin's place in it", () => {
    expect(placeOf({ from: 130, to: 179 }, 36, 42.7, true)).toEqual({ matched: true, psnrDb: 42.7, frame: 165 })
    expect(placeOf({ from: 0, to: 8 }, 0, 0, false)).toEqual({ matched: false, psnrDb: 0, frame: 0 })
  })

  it("no matcher registered: no search at all", () => {
    const previous = getSmartCutMatcher()
    registerSmartCutMatcher(null as unknown as SmartCutMatcher)
    try {
      expect(sourceEndingSearch({ tailPath: "/w/t.mp4", answerPath: "/w/a.mp4", workDir: "/w" })).toBeUndefined()
    } finally {
      registerSmartCutMatcher(previous as SmartCutMatcher)
    }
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

/** A clip's frame count (packets), as the engine counts it. */
function frameCount(file: string): number {
  return Number(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file], { encoding: "utf8" }).trim())
}

/** `n` frames of `file` chosen by `select`, scaled to `width` wide, as RGB bytes each. */
function rgbFrames(file: string, select: string, n: number, width: number): Buffer[] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `${select},scale=${width}:-2`, "-fps_mode", "passthrough", "-frames:v", String(n), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 256 * 1024 * 1024 })
  const size = Math.floor(raw.length / n)
  return size === 0 ? [] : Array.from({ length: n }, (_, i) => raw.subarray(i * size, (i + 1) * size))
}

/** Every byte's PSNR (identical: Infinity). */
function bytePsnr(a: Buffer, b: Buffer): number {
  const len = Math.min(a.length, b.length)
  let sum = 0
  for (let i = 0; i < len; i++) sum += (a[i]! - b[i]!) ** 2
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / len))
}

/** The stand-in for the cloud plugin's matcher, built as that engine is (this file's header). */
const standInMatcher: SmartCutMatcher = async (prevPath, nextPath, framesFromPrev, framesFromNext) => {
  const prevCount = frameCount(prevPath)
  const nextCount = frameCount(nextPath)
  const windowPrev = Math.max(1, Math.min(framesFromPrev, prevCount - 2))
  const windowNext = Math.max(1, Math.min(framesFromNext, nextCount - 2))
  const prev = rgbFrames(prevPath, `select='gte(n\\,${prevCount - windowPrev})'`, windowPrev, 192)
  const next = rgbFrames(nextPath, `select='lt(n\\,${windowNext})'`, windowNext, 192)
  let best = { psnr: -Infinity, prevOffset: 0, nextIndex: -1 }
  prev.forEach((p, i) => next.forEach((n, j) => {
    const psnr = bytePsnr(p, n)
    if (psnr > best.psnr) best = { psnr, prevOffset: windowPrev - 1 - i, nextIndex: j }
  }))
  return {
    trimEndFrames: best.prevOffset,
    trimStartFrames: best.nextIndex + 1,
    psnr: best.psnr,
    matched: best.psnr >= 24,
    searchedPrevFrames: windowPrev,
    searchedNextFrames: windowNext,
  }
}

/** Every frame of `file`, small and grey, for comparing pictures. */
function greyFrames(file: string): Buffer[] {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-vf", "scale=160:90,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { maxBuffer: 256 * 1024 * 1024 })
  const size = 160 * 90
  return Array.from({ length: raw.length / size }, (_, i) => raw.subarray(i * size, (i + 1) * size))
}

/** A stream's length in seconds, by ffprobe. */
async function streamSec(file: string, stream: "v:0" | "a:0"): Promise<number> {
  const out = JSON.parse(await runFfprobe(["-v", "error", "-select_streams", stream, "-show_entries", "stream=duration", "-of", "json", file])) as { streams: Array<{ duration?: string }> }
  return Number(out.streams[0]?.duration)
}

/** A replayed frame of the source scores about 48 dB against its original; no new frame comes within 40. */
const REPLAY_DB = 40

const LANDSCAPE = { source: { size: "640x360", fps: "30000/1001" }, answer: { size: "1280x720", fps: "24" } } as const
const PORTRAIT = { source: { size: "360x640", fps: "30000/1001" }, answer: { size: "720x1280", fps: "24" } } as const
const SOURCE_SEC = 9
/** The tail asked for: 6.47 s of a 29.97 fps source (it measures 6.440 s, 193 frames). */
const TAIL_SEC = 6.47
const ADDED = 4

describe.skipIf(!isFfmpegAvailable())("an answer read, cut and delivered with the smart cut (real ffmpeg, a stand-in matcher)", () => {
  let dir: string
  const sources = new Map<string, { source: string; tail: string; sentSec: number; sourceFrames: number }>()

  beforeAll(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), "extend-join-search-test-"))
    for (const [name, shapes] of [["landscape", LANDSCAPE], ["portrait", PORTRAIT]] as const) {
      const source = join(dir, `${name}.mp4`)
      await writeSource(source, shapes.source, SOURCE_SEC)
      const tail = await extractTailToFile(source, TAIL_SEC, { measureFrom: "picture" })
      sources.set(name, { source, tail, sentSec: pictureSecondsOf(await probeMatchedOrThrow(tail))!, sourceFrames: greyFrames(source).length })
    }
  }, scaledTimeout(120_000))

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  const previous = getSmartCutMatcher()
  afterEach(() => registerSmartCutMatcher(previous as SmartCutMatcher))

  /** An answer of the given kind for `shape`'s source: the sent clip re-rendered `drift` seconds longer, then the new seconds; or the new seconds alone. */
  const answerOf = async (name: "landscape" | "portrait", kind: { sentClip: number } | "new only", addedSec = ADDED): Promise<string> => {
    const shapes = name === "landscape" ? LANDSCAPE : PORTRAIT
    const { tail, sentSec } = sources.get(name)!
    const path = join(dir, `${name}-${kind === "new only" ? "new" : `drift${kind.sentClip}`}-${addedSec}.mp4`)
    await writeAnswer(path, {
      shape: shapes.answer as ClipShape, sourceShape: shapes.source as ClipShape, sourceSec: SOURCE_SEC, addedSec,
      ...(kind === "new only" ? {} : { tail: { path: tail, stretch: (sentSec + kind.sentClip) / sentSec } }),
    })
    return path
  }

  /**
   * Read the answer as the run does (its opening compared, unless
   * `comparison` stands in for one; the search when a matcher is registered)
   * and deliver it: what was read, where it was cut, and the delivery's
   * replay score, frames and lengths.
   */
  const deliver = async (name: "landscape" | "portrait", answer: string, comparison?: OpeningComparison | "not compared") => {
    const { source, tail, sentSec, sourceFrames } = sources.get(name)!
    const workDir = await fs.mkdtemp(join(dir, "w-"))
    const probe = await probeMatchedOrThrow(answer)
    const opening = comparison === "not compared" ? undefined : comparison ?? await compareOpening(answer, tail, workDir)
    const read: JoinedAnswer = await readJoinedAnswer({
      comparison: opening, returnedSec: pictureSecondsOf(probe), sentSec, addedSec: ADDED, newOnlyPastSec: MUSE.mayReturnSentClip!.newOnlyPastSec,
      fps: stitchRate(probe).fps, search: sourceEndingSearch({ tailPath: tail, answerPath: answer, workDir }),
    })
    const extensionPath = read.reading.carriesSentClip
      ? await cutNativeExtension(answer, nativeExtensionCutStartSec(probe, read.cut!.startSec), workDir, { sound: true })
      : answer
    const stitch = read.reading.carriesSentClip ? MUSE.mayReturnSentClip!.sentClipStitch : MUSE.stitch
    const out = await stitchExtension({ sourcePath: source, extensionPath, workDir, ...stitch })
    const src = greyFrames(source)
    const delivered = greyFrames(out.outputPath)
    const after = delivered.slice(sourceFrames - out.boundary.trimEndFrames)
    const replayDb = Math.max(...after.slice(0, 40).flatMap((f) => src.slice(-20).map((s) => bytePsnr(f, s))))
    return { read, sentSec, sourceFrames, delivered: delivered.length, replayDb, picture: await streamSec(out.outputPath, "v:0"), sound: await streamSec(out.outputPath, "a:0") }
  }

  /** The source whole, then the asked seconds of new footage, its sound as long as its picture: within three frames of 29.97 fps. */
  const sourceThenNew = (r: Awaited<ReturnType<typeof deliver>>, newSec = ADDED) => {
    expect(r.replayDb).toBeLessThan(REPLAY_DB)
    expect(Math.abs(r.picture - (SOURCE_SEC + newSec))).toBeLessThan(0.1)
    expect(Math.abs(r.sound - r.picture)).toBeLessThan(0.1)
  }

  it("the sent clip re-rendered half a second longer than sent (a 6.44 s tail at 29.97 fps, the answer at 24): cut after its copy of the source's last frame, nothing played twice", async () => {
    registerSmartCutMatcher(standInMatcher)
    const r = await deliver("landscape", await answerOf("landscape", { sentClip: 0.5 }))
    expect(r.sentSec).toBeCloseTo(6.44, 2)
    // 10.917 s back for 6.44 sent and 4 added: the length does not fit, so both places were asked.
    expect(r.read.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut", lengthAgrees: false })
    expect(r.read.atStart?.matched).toBe(false)
    expect(r.read.cut).toMatchObject({ by: "match", why: "clearer match" })
    expect(r.read.cut!.keptFromSec).toBeCloseTo(6.94, 1)
    expect(r.read.reading.newSec).toBeCloseTo(ADDED, 1)
    sourceThenNew(r)
  }, scaledTimeout(180_000))

  it("the same answer with no matcher: cut at the seconds sent, as before, and the end of the source plays twice", async () => {
    registerSmartCutMatcher(null as unknown as SmartCutMatcher)
    const r = await deliver("landscape", await answerOf("landscape", { sentClip: 0.5 }))
    expect(r.read.reading).toMatchObject({ carriesSentClip: true, decidedBy: "frames" })
    expect(r.read.cut).toEqual({ startSec: r.sentSec, keptFromSec: r.sentSec, by: "time", why: "no search" })
    expect(r.read.alerts).toEqual([])
    expect(r.replayDb).toBeGreaterThan(REPLAY_DB)
    expect(r.picture - (SOURCE_SEC + ADDED)).toBeGreaterThan(0.4)
  }, scaledTimeout(180_000))

  it("the sent clip re-rendered 0.4 s shorter than sent: cut earlier, none of the new seconds lost", async () => {
    registerSmartCutMatcher(standInMatcher)
    const r = await deliver("landscape", await answerOf("landscape", { sentClip: -0.4 }))
    expect(r.read.cut).toMatchObject({ by: "match" })
    expect(r.read.cut!.keptFromSec).toBeCloseTo(6.04, 1)
    sourceThenNew(r)
  }, scaledTimeout(180_000))

  it("a portrait answer (720x1280 for a 360x640 source), re-rendered half a second longer: cut after its copy, nothing played twice", async () => {
    registerSmartCutMatcher(standInMatcher)
    const r = await deliver("portrait", await answerOf("portrait", { sentClip: 0.5 }))
    expect(r.read.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut" })
    expect(r.read.cut!.keptFromSec).toBeCloseTo(6.94, 1)
    sourceThenNew(r)
  }, scaledTimeout(180_000))

  it("opening undecided (not compared) and a length off both bands, the sent clip first: read by the smart cut, never joined whole", async () => {
    registerSmartCutMatcher(standInMatcher)
    // 6.44 + 0.6 + 4 = 11.04 s: neither sent + added nor new-only's; without the matcher, read as new seconds and joined whole.
    const r = await deliver("landscape", await answerOf("landscape", { sentClip: 0.6 }), "not compared")
    expect(r.read.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut", frames: "undecided", lengthAgrees: false })
    expect(r.read.verdict).toBe("sent-clip-first")
    sourceThenNew(r)
  }, scaledTimeout(180_000))

  it("opening undecided and a length off both bands, the new seconds alone (7 s for 4 asked): read by the smart cut, joined whole", async () => {
    registerSmartCutMatcher(standInMatcher)
    const r = await deliver("landscape", await answerOf("landscape", "new only", 7), "not compared")
    expect(r.read.reading).toMatchObject({ carriesSentClip: false, decidedBy: "smart cut", lengthAgrees: false })
    expect(r.read.atStart?.matched).toBe(true)
    sourceThenNew(r, 7)
  }, scaledTimeout(180_000))

  it("opening undecided, the new seconds alone exactly sent + added long (the length's own misreading): read by the smart cut, none of it cut away", async () => {
    registerSmartCutMatcher(standInMatcher)
    const added = Math.round((sources.get("landscape")!.sentSec + ADDED) * 24) / 24
    const r = await deliver("landscape", await answerOf("landscape", "new only", added), "not compared")
    expect(r.read.reading).toMatchObject({ carriesSentClip: false, decidedBy: "smart cut" })
    sourceThenNew(r, added)
  }, scaledTimeout(180_000))

  it("the proxies a search makes: the tail's ending, and the stretch of the answer with two frames more past the window", async () => {
    let seen: { prev: number; next: number; windows: [number, number] } | undefined
    registerSmartCutMatcher(async (prev, next, a, b, mode) => {
      seen = { prev: frameCount(prev), next: frameCount(next), windows: [a, b] }
      return standInMatcher(prev, next, a, b, mode)
    })
    const answer = await answerOf("landscape", { sentClip: 0.5 })
    const workDir = await fs.mkdtemp(join(dir, "w-"))
    const search = sourceEndingSearch({ tailPath: sources.get("landscape")!.tail, answerPath: answer, workDir })!
    const found = await search.find({ from: 130, to: 179 })
    // The tail's last second: about 30 frames at 29.97 fps, of which the matcher reads the last.
    expect(seen!.prev).toBeGreaterThanOrEqual(28)
    expect(seen!.prev).toBeLessThanOrEqual(31)
    expect(seen).toMatchObject({ next: 49 + PROXY_MARGIN_FRAMES, windows: [1, 49] })
    expect(found).toMatchObject({ matched: true })
    expect(found.frame).toBeGreaterThanOrEqual(164)
    expect(found.frame).toBeLessThanOrEqual(166)
  }, scaledTimeout(120_000))
})

describe.skipIf(!isFfmpegAvailable())("a still tail (both ends alike), the sent clip first (real ffmpeg, a stand-in matcher)", () => {
  let dir: string
  beforeAll(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), "extend-join-still-test-"))
  })
  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })
  const previous = getSmartCutMatcher()
  afterEach(() => registerSmartCutMatcher(previous as SmartCutMatcher))

  it("its frames are undecided and the source's last frame matches at both places alike: read as without the matcher, by its length", async () => {
    registerSmartCutMatcher(standInMatcher)
    const tail = join(dir, "still.mp4")
    const answer = join(dir, "still-answer.mp4")
    await runFfmpeg(["-y", "-f", "lavfi", "-i", "color=c=0x008000:s=640x360:r=30:d=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", tail])
    await runFfmpeg([
      "-y", "-f", "lavfi", "-i", "color=c=0x109010:s=1280x720:r=24:d=2", "-f", "lavfi", "-i", "testsrc=s=1280x720:r=24:d=2",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", answer,
    ])
    const probe = await probeMatchedOrThrow(answer)
    const workDir = await fs.mkdtemp(join(dir, "w-"))
    const read = await readJoinedAnswer({
      comparison: await compareOpening(answer, tail, workDir), returnedSec: pictureSecondsOf(probe), sentSec: 2, addedSec: 2,
      newOnlyPastSec: MUSE.mayReturnSentClip!.newOnlyPastSec, fps: stitchRate(probe).fps, search: sourceEndingSearch({ tailPath: tail, answerPath: answer, workDir }),
    })
    expect(read.reading.frames).toBe("undecided")
    expect(read.verdict).toBe("too close")
    expect(read.reading).toMatchObject({ carriesSentClip: true, decidedBy: "length" })
    expect(read.cut).toMatchObject({ startSec: 2, by: "time" })
  }, scaledTimeout(120_000))
})
