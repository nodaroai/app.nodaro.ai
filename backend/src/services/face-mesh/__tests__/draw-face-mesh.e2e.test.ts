// @test-watches backend/src/services/face-detect/__tests__/fixtures/rt4k-540p2-gop.mp4 backend/src/services/face-detect/__tests__/fixtures/rt4k-540p2-gop.ort-dets.json
/**
 * The face mesh on real clips — real ffmpeg, real onnxruntime-node, the pinned
 * models. The faces: Speaker Frames' parity fixture (26 frames of four seated
 * people, 960 × 540, `../../face-detect/__tests__/fixtures/README.md`); the
 * rest is drawn by ffmpeg's own sources (`testsrc2`, a sine tone, a black or
 * white mask), so nothing else is committed. Every render runs both models on
 * every frame it reads, so this file runs in the Media E2E job
 * (`src/test/media-e2e-files.json`), not in Backend Tests.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { drawFaceMeshVideo, buildFaceMeshEncodeArgs, clipColourOf, FaceMeshInputError, type DrawFaceMeshInput, type DrawFaceMeshResult } from "../draw-face-mesh.js"
import { releaseFaceMeshSession } from "../face-mesh-session.js"
import { releaseYunetSession } from "../../face-detect/yunet-session.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const FACES = join(HERE, "..", "..", "face-detect", "__tests__", "fixtures", "rt4k-540p2-gop.mp4")
/** The fixture's face detections, frame by frame (`../../face-detect/__tests__/fixtures/README.md`). */
const FACES_DETS = join(HERE, "..", "..", "face-detect", "__tests__", "fixtures", "rt4k-540p2-gop.ort-dets.json")
const OFF = { minFaceHeightPct: 0, maxFaceHeightPct: 0, zone: null }

let dir: string
const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args])
const probe = (path: string, entries: string) =>
  execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", entries, "-of", "csv=p=0", path]).toString().trim()
const frames = (path: string) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-count_packets", "-select_streams", "v:0", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", path]).toString().trim())
const audioMd5 = (path: string) => execFileSync("ffmpeg", ["-v", "error", "-i", path, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]).toString().trim()
/** A solid mask clip of `n` frames at 2 fps, 960 × 540. */
const maskClip = (name: string, color: "black" | "white", n: number) => {
  const out = join(dir, name)
  ff("-f", "lavfi", "-i", `color=${color}:s=960x540:r=2`, "-frames:v", String(n), "-c:v", "libx264", "-pix_fmt", "yuv420p", out)
  return out
}
/** The first frames of the faces' clip, 4 s at 2 fps (`facesShort`): enough for a case that only compares renders. */
const SHORT_FRAMES = 8
let facesShortPath: string | undefined
/**
 * The faces' clip cut to its first `SHORT_FRAMES` frames, re-encoded once per
 * file (the clip has B-frames, so it cannot be cut without re-encoding), tagged
 * as the clip is. A render's cost follows its frames: a case that compares
 * renders with each other draws a third of the work on it.
 */
function facesShort(): string {
  if (facesShortPath) return facesShortPath
  const out = join(dir, "faces-short.mp4")
  ff("-i", FACES, "-frames:v", String(SHORT_FRAMES), "-an", "-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", out)
  facesShortPath = out
  return out
}
const drawn = new Map<string, Promise<DrawFaceMeshResult>>()
/**
 * The faces' clip (or `source`) drawn on itself with these settings (no mask,
 * no filter) at `outputPath`. A render takes seconds, and some cases ask for
 * the same one: each exact set of settings is drawn ONCE per file and source,
 * and a later case gets a copy of the clip at its own path with the same result
 * (the same inputs draw the same bytes). A failed render is not kept: the next
 * case draws it again.
 */
async function drawFacesOnce(settings: Pick<DrawFaceMeshInput, "parts" | "layers">, outputPath: string, source: string = FACES): Promise<DrawFaceMeshResult> {
  const key = JSON.stringify([source, settings])
  let first = drawn.get(key)
  if (!first) {
    first = drawFaceMeshVideo({ videoPath: source, drawOnPath: source, ...settings, filters: OFF, outputPath })
    drawn.set(key, first)
    first.catch(() => drawn.delete(key))
  }
  const r = await first
  if (r.outputPath === outputPath) return r
  copyFileSync(r.outputPath, outputPath)
  return { ...r, outputPath }
}
/** A frame of a clip at time `t`, packed RGB. */
function frameAt(path: string, t: number): { rgb: Buffer; w: number; h: number } {
  const [w, h] = probe(path, "stream=width,height").split(",").map(Number)
  const rgb = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { maxBuffer: 1e8 })
  return { rgb, w: w!, h: h! }
}
/** Pixels of `drawn` at time `t` more than 25 levels darker than the same pixel of `source` (the lines, above the codec's noise). */
function darkenedPixels(drawn: string, source: string, t: number): number {
  const a = frameAt(drawn, t)
  const b = frameAt(source, t)
  let n = 0
  for (let i = 0; i < a.w * a.h; i++) {
    const la = 0.2126 * a.rgb[3 * i]! + 0.7152 * a.rgb[3 * i + 1]! + 0.0722 * a.rgb[3 * i + 2]!
    const lb = 0.2126 * b.rgb[3 * i]! + 0.7152 * b.rgb[3 * i + 1]! + 0.0722 * b.rgb[3 * i + 2]!
    if (lb - la > 25) n++
  }
  return n
}
/** Pixels of a frame with a strong blue or green cast (the former line colours) at time `t`. */
function bluePixels(path: string, t: number): number {
  const { rgb, w, h } = frameAt(path, t)
  let n = 0
  for (let i = 0; i < w * h; i++) {
    const r = rgb[3 * i]!, g = rgb[3 * i + 1]!, b = rgb[3 * i + 2]!
    if ((b > 150 && b > r + 60 && b > g + 30) || (g > 150 && g > r + 60 && g > b + 60)) n++
  }
  return n
}
/** Every frame of a clip, packed RGB, none dropped or doubled. */
function framesOf(path: string): { w: number; h: number; frames: Buffer[] } {
  const [w, h] = probe(path, "stream=width,height").split(",").map(Number)
  const all = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { maxBuffer: 1e9 })
  const size = w! * h! * 3
  return { w: w!, h: h!, frames: Array.from({ length: all.length / size }, (_, i) => all.subarray(i * size, (i + 1) * size)) }
}
const decodedSources = new Map<string, ReturnType<typeof framesOf>>()
/** `framesOf` for a clip this file never rewrites (a source a render is compared with): decoded once. */
function sourceFramesOf(path: string): ReturnType<typeof framesOf> {
  let decoded = decodedSources.get(path)
  if (!decoded) {
    decoded = framesOf(path)
    decodedSources.set(path, decoded)
  }
  return decoded
}
/**
 * Per frame, the pixels of `drawn` whose luminance is more than 25 levels from
 * the same frame of `source` (inside `box`, pixels, when given): the lines —
 * the drawer changes nothing else, so a frame without lines has none, and a
 * frame that is not its own source's has thousands.
 */
function changedPerFrame(drawn: string, source: string, box?: { x0: number; y0: number; x1: number; y1: number }): number[] {
  const a = framesOf(drawn)
  const b = sourceFramesOf(source)
  expect(a.frames).toHaveLength(b.frames.length)
  const luma = (rgb: Buffer, i: number) => 0.2126 * rgb[3 * i]! + 0.7152 * rgb[3 * i + 1]! + 0.0722 * rgb[3 * i + 2]!
  const { x0, y0, x1, y1 } = box ?? { x0: 0, y0: 0, x1: a.w, y1: a.h }
  return a.frames.map((fa, f) => {
    let n = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (Math.abs(luma(fa, y * a.w + x) - luma(b.frames[f]!, y * a.w + x)) > 25) n++
    return n
  })
}
/** The frames of `drawn` with lines (two small faces' lines change 1,200 pixels or more; a frame with none changes none). */
function framesWithLines(drawn: string, source: string): number[] {
  const changed = changedPerFrame(drawn, source)
  // Nothing in between: a frame either carries both faces' lines or is its own source's.
  for (const n of changed) expect(n < 50 || n > 500, `a frame changed in ${n} pixels`).toBe(true)
  return changed.flatMap((n, f) => (n > 500 ? [f] : []))
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "face-mesh-test-"))
})
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true })
  await releaseFaceMeshSession()
  await releaseYunetSession()
})

describe("drawFaceMeshVideo", () => {
  it("draws the faces it finds, keeping the clip's frame count, size and rate", async () => {
    const out = join(dir, "faces.mp4")
    const r = await drawFacesOnce({}, out)
    expect(r.frames).toBe(26)
    expect(frames(out)).toBe(26)
    expect(probe(out, "stream=width,height,r_frame_rate")).toBe("960,540,2/1")
    expect([r.width, r.height]).toEqual([960, 540])
    expect(r.facesDrawn).toBeGreaterThanOrEqual(26) // several faces a frame
    expect(r.framesWithFaces).toBeGreaterThan(20)
    // Gray lines: the faces darkened where they run, and no blue or green drawn.
    expect(darkenedPixels(out, FACES, 3)).toBeGreaterThan(200)
    expect(bluePixels(out, 3)).toBeLessThanOrEqual(bluePixels(FACES, 3))
  }, 120_000)

  // The parts, mask and depth cases below compare renders with each other or with their own source, never with
  // the full clip's frame indices: they run on the short clip (`facesShort`, its first 8 frames, faces on every one).
  it("parts: the eye and lip outlines alone, or the lip outline alone — the same faces, fewer lines drawn on them", async () => {
    const source = facesShort()
    const full = await drawFacesOnce({ parts: "full" }, join(dir, "parts-full.mp4"), source)
    const features = await drawFacesOnce({ parts: "features" }, join(dir, "parts-features.mp4"), source)
    const mouth = await drawFacesOnce({ parts: "mouth" }, join(dir, "parts-mouth.mp4"), source)
    expect(full.framesWithFaces).toBe(SHORT_FRAMES)
    // The same faces found and drawn on, frame for frame.
    for (const r of [features, mouth]) {
      expect([r.frames, r.framesWithFaces, r.facesDrawn]).toEqual([full.frames, full.framesWithFaces, full.facesDrawn])
      expect(frames(join(dir, r === features ? "parts-features.mp4" : "parts-mouth.mp4"))).toBe(SHORT_FRAMES)
    }
    const drawnFull = darkenedPixels(join(dir, "parts-full.mp4"), source, 3)
    const drawnFeatures = darkenedPixels(join(dir, "parts-features.mp4"), source, 3)
    const drawnMouth = darkenedPixels(join(dir, "parts-mouth.mp4"), source, 3)
    expect(drawnMouth).toBeGreaterThan(0)
    expect(drawnMouth).toBeLessThan(drawnFeatures)
    expect(drawnFeatures).toBeLessThan(drawnFull)
  }, 180_000)

  it("parts: the contours — the same faces, the features' lines and more (the oval, brows and nose where each face shows them)", async () => {
    const source = facesShort()
    const features = await drawFacesOnce({ parts: "features" }, join(dir, "contours-features.mp4"), source)
    const contours = await drawFacesOnce({ parts: "contours" }, join(dir, "contours.mp4"), source)
    expect([contours.frames, contours.framesWithFaces, contours.facesDrawn]).toEqual([features.frames, features.framesWithFaces, features.facesDrawn])
    expect(frames(join(dir, "contours.mp4"))).toBe(SHORT_FRAMES)
    expect(darkenedPixels(join(dir, "contours.mp4"), source, 3)).toBeGreaterThan(darkenedPixels(join(dir, "contours-features.mp4"), source, 3))
  }, 180_000)

  it("layers: a parts value's set draws that value's exact frames; every layer on draws more than the full mesh", async () => {
    // Every render here is compared with another render or with its own source, never with another case's: so the
    // short clip (`facesShort`, its first 8 frames) carries the same checks at a third of the drawing.
    const source = facesShort()
    const decoded = (path: string) => framesOf(path).frames
    for (const [parts, layers] of [["full", { wireframe: true, eyes: true, lips: true }], ["contours", { eyes: true, lips: true, contours: true }]] as const) {
      const a = join(dir, `layers-parts-${parts}.mp4`)
      const b = join(dir, `layers-${parts}.mp4`)
      const byParts = await drawFacesOnce({ parts }, a, source)
      const byLayers = await drawFacesOnce({ layers }, b, source)
      // Faces drawn on every frame of the short clip, so the comparison below compares lines, not two empty clips.
      expect(byParts.framesWithFaces).toBe(SHORT_FRAMES)
      expect([byLayers.frames, byLayers.framesWithFaces, byLayers.facesDrawn]).toEqual([byParts.frames, byParts.framesWithFaces, byParts.facesDrawn])
      // Every frame, byte for byte. Not `toEqual` on the frames: vitest walks a Buffer a byte at a time and builds an
      // entry per byte (about 30 s per clip pair on a dev machine, minutes on a busy runner); `equals` compares the bytes natively.
      const [fromLayers, fromParts] = [decoded(b), decoded(a)]
      expect(fromLayers.length).toBe(fromParts.length)
      expect(fromLayers.flatMap((f, i) => (f.equals(fromParts[i]!) ? [] : [i])), "the frames that differ").toEqual([])
    }
    const all = join(dir, "layers-all.mp4")
    const r = await drawFacesOnce({ layers: { wireframe: true, eyes: true, lips: true, contours: true, irises: true, bold: true } }, all, source)
    expect(r.frames).toBe(SHORT_FRAMES)
    expect(frames(all)).toBe(SHORT_FRAMES)
    expect(darkenedPixels(all, source, 3)).toBeGreaterThan(darkenedPixels(join(dir, "layers-full.mp4"), source, 3))
    // The irises alone: lines drawn (inside the open eyes), and far fewer than the full mesh's.
    const irises = join(dir, "layers-irises.mp4")
    await drawFacesOnce({ layers: { irises: true } }, irises, source)
    const irisPixels = changedPerFrame(irises, source).reduce((s, n) => s + n, 0)
    expect(irisPixels).toBeGreaterThan(0)
    expect(irisPixels).toBeLessThan(changedPerFrame(join(dir, "layers-full.mp4"), source).reduce((s, n) => s + n, 0) / 4)
  }, 180_000) // 6 renders of the 8-frame clip; on the 26-frame clip it took ~27 s alone on a dev machine and over 300 s on busy CI runners

  it("draws nothing outside the mask: an all-black mask draws no face, an all-white one every face", async () => {
    const source = facesShort()
    const none = await drawFaceMeshVideo({ videoPath: source, drawOnPath: source, maskPath: maskClip("black.mp4", "black", SHORT_FRAMES), filters: OFF, outputPath: join(dir, "none.mp4") })
    expect(none.facesDrawn).toBe(0)
    expect(none.framesWithFaces).toBe(0)
    expect(frames(join(dir, "none.mp4"))).toBe(SHORT_FRAMES)
    const all = await drawFaceMeshVideo({ videoPath: source, drawOnPath: source, maskPath: maskClip("white.mp4", "white", SHORT_FRAMES), filters: OFF, outputPath: join(dir, "all.mp4") })
    expect(all.facesDrawn).toBeGreaterThanOrEqual(SHORT_FRAMES)
  }, 120_000)

  it("a mask over every head leaves out nothing (the frames no mask draws, byte for byte); a hole in it over each mouth leaves out the lip outlines alone", async () => {
    const source = facesShort()
    const decoded = (path: string) => framesOf(path).frames
    const run = (maskPath: string, parts: "features" | "mouth", name: string) =>
      drawFaceMeshVideo({ videoPath: source, drawOnPath: source, maskPath, parts, filters: OFF, outputPath: join(dir, name) })
    // Every feature on the mask: drawn exactly as without one, and nothing counted covered.
    const plain = await drawFacesOnce({ parts: "features" }, join(dir, "cover-plain.mp4"), source)
    const white = maskClip("cover-white.mp4", "white", SHORT_FRAMES)
    const inView = await run(white, "features", "cover-white-out.mp4")
    expect([inView.framesWithFaces, inView.facesDrawn]).toEqual([plain.framesWithFaces, plain.facesDrawn])
    expect([inView.framesWithLipsCovered, inView.framesWithEyesCovered]).toEqual([0, 0])
    const [a, b] = [decoded(join(dir, "cover-white-out.mp4")), decoded(join(dir, "cover-plain.mp4"))]
    expect(a.flatMap((f, i) => (f.equals(b[i]!) ? [] : [i])), "the frames that differ").toEqual([])
    // What a hand in front of a mouth leaves out of the head's mask: a hole under each face box's centre, from the
    // fixture's own detections (centre-form boxes; the centre itself stays white, so the face is still drawn).
    const dets = JSON.parse(readFileSync(FACES_DETS, "utf8")) as { frames: Array<Array<{ box: [number, number, number, number]; score: number }>> }
    const [mw, mh] = [960, 540]
    const gray = Buffer.alloc(mw * mh * SHORT_FRAMES, 255)
    dets.frames.slice(0, SHORT_FRAMES).forEach((faces, f) => {
      for (const { box: [cx, cy, w, h], score } of faces) {
        if (score < 0.6) continue
        for (let y = Math.round((cy + 0.12 * h) * mh); y <= Math.round((cy + 0.62 * h) * mh); y++) {
          for (let x = Math.round((cx - 0.45 * w) * mw); x <= Math.round((cx + 0.45 * w) * mw); x++) gray[f * mw * mh + y * mw + x] = 0
        }
      }
    })
    const holes = join(dir, "cover-holes.mp4")
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${mw}x${mh}`, "-r", "2", "-i", "pipe:0",
      "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", holes], { input: gray })
    const covered = await run(holes, "features", "cover-holes-out.mp4")
    // The same faces drawn on the same frames (their eyes), every one of them with its lips left out.
    expect([covered.framesWithFaces, covered.facesDrawn]).toEqual([plain.framesWithFaces, plain.facesDrawn])
    expect(covered.framesWithLipsCovered).toBe(covered.framesWithFaces)
    expect(covered.framesWithEyesCovered).toBe(0)
    const lines = (path: string) => changedPerFrame(path, source).reduce((s, n) => s + n, 0)
    expect(lines(join(dir, "cover-holes-out.mp4"))).toBeLessThan(lines(join(dir, "cover-plain.mp4")))
    expect(lines(join(dir, "cover-holes-out.mp4"))).toBeGreaterThan(0)
    // The lip outline alone: nothing left to draw on any face, so no face is counted drawn and no frame gets a line.
    const mouth = await run(holes, "mouth", "cover-holes-mouth.mp4")
    expect([mouth.framesWithFaces, mouth.facesDrawn, mouth.framesWithLipsCovered]).toEqual([0, 0, SHORT_FRAMES])
    expect(mouth).not.toHaveProperty("framesWithEyesCovered")
    // No frame carries a line: what differs from the source is the encode's own noise (`framesWithLines`' floor).
    const mouthChanged = changedPerFrame(join(dir, "cover-holes-mouth.mp4"), source)
    expect(mouthChanged.every((n) => n < 50), `${mouthChanged}`).toBe(true)
  }, 180_000)

  it("the size limits leave faces out: none of these is a third of the frame tall", async () => {
    const r = await drawFaceMeshVideo({ videoPath: FACES, drawOnPath: FACES, filters: { ...OFF, minFaceHeightPct: 33 }, outputPath: join(dir, "big.mp4") })
    expect(r.facesDrawn).toBe(0)
  }, 120_000)

  it("no face is not a failure: the clip comes back with nothing drawn, its audio copied untouched", async () => {
    const src = join(dir, "noface.mp4")
    ff("-f", "lavfi", "-i", "testsrc2=s=320x240:r=24", "-f", "lavfi", "-i", "sine=f=440:r=48000",
      "-frames:v", "36", "-t", "1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src)
    const out = join(dir, "noface-out.mp4")
    const r = await drawFaceMeshVideo({ videoPath: src, drawOnPath: src, filters: OFF, outputPath: out })
    expect(r.facesDrawn).toBe(0)
    expect(r.frames).toBe(frames(src))
    expect(frames(out)).toBe(frames(src))
    expect(audioMd5(out)).toBe(audioMd5(src))
  }, 120_000)

  it("a variable-rate clip with Video Mask's 30 fps mask: the mask is read by TIME, the clip's frames and length kept", async () => {
    // The fixture's 26 frames at uneven times (gaps of 0.5 and 1 s), and a 30 fps mask of the same span:
    // black before 7.5 s, white from it. Read by index, every clip frame would get a black mask frame (the
    // first 26 are under a second); by time, the frames from 7.5 s on are inside it.
    const vfr = join(dir, "vfr.mp4")
    ff("-i", FACES, "-vf", "setpts=(N*0.5+0.2*floor(N/2))/TB", "-fps_mode", "passthrough", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-video_track_timescale", "1000", vfr)
    const times = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", vfr])
      .toString().trim().split("\n").map(Number).sort((a, b) => a - b)
    expect(times).toHaveLength(26)
    const span = times.at(-1)! - times[0]!
    const late = times.filter((t) => t - times[0]! >= 7.5).length
    expect(late).toBeGreaterThan(5)
    expect(late).toBeLessThan(26)
    const mask = join(dir, "half-time.mp4")
    ff("-f", "lavfi", "-i", "color=black:s=960x540:r=30", "-vf", "drawbox=c=white:t=fill:enable='gte(t,7.5)'",
      "-frames:v", String(Math.round(span * 30) + 1), "-c:v", "libx264", "-pix_fmt", "yuv420p", mask)
    expect(frames(mask)).not.toBe(26)
    const out = join(dir, "vfr-out.mp4")
    const r = await drawFaceMeshVideo({ videoPath: vfr, drawOnPath: vfr, maskPath: mask, filters: OFF, outputPath: out })
    expect(r.frames).toBe(26)
    expect(frames(out)).toBe(26)
    expect(r.framesWithFaces).toBeGreaterThan(0)
    expect(r.framesWithFaces).toBeLessThanOrEqual(late)
    // Its length is the clip's (encoded at its average rate), within a frame.
    const length = (path: string) => Number(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration", "-of", "csv=p=0", path]).toString().trim())
    expect(Math.abs(length(out) - length(vfr))).toBeLessThan(0.7)
  }, 120_000)

  it("refuses a mask that spans another length than the clip", async () => {
    const other = join(dir, "other-span.mp4")
    ff("-f", "lavfi", "-i", "color=white:s=960x540:r=30", "-frames:v", "90", "-c:v", "libx264", "-pix_fmt", "yuv420p", other)
    await expect(drawFaceMeshVideo({ videoPath: FACES, drawOnPath: FACES, maskPath: other, filters: OFF, outputPath: join(dir, "w.mp4") }))
      .rejects.toThrow(/not this video's mask/)
  }, 60_000)

  it("refuses a clip to draw on whose frame count differs, and a mask of another clip, before anything is drawn", async () => {
    const short = maskClip("short.mp4", "black", 10)
    await expect(drawFaceMeshVideo({ videoPath: FACES, drawOnPath: short, filters: OFF, outputPath: join(dir, "x.mp4") })).rejects.toBeInstanceOf(FaceMeshInputError)
    // A 10-frame mask at 2 fps spans 4.5 s against the clip's 12.5 s: not this clip's.
    await expect(drawFaceMeshVideo({ videoPath: FACES, drawOnPath: FACES, maskPath: short, filters: OFF, outputPath: join(dir, "y.mp4") })).rejects.toBeInstanceOf(FaceMeshInputError)
  }, 60_000)

  it("a coloured depth map: the lines take the map's colours, read from the gray depth render at its own size", async () => {
    // The gray "depth" render (the faces' clip in gray) at half size, and the clip drawn on: the same in gray, full size.
    const source = facesShort()
    const gray = join(dir, "gray.mp4")
    ff("-i", source, "-vf", "format=gray,format=yuv420p", "-c:v", "libx264", "-pix_fmt", "yuv420p", gray)
    const depth = join(dir, "depth-half.mp4")
    ff("-i", source, "-vf", "scale=480:270,format=gray,format=yuv420p", "-c:v", "libx264", "-pix_fmt", "yuv420p", depth)
    /** Pixels of a frame with a clear hue (the gray clip has none). */
    const hued = (path: string) => {
      const { rgb, w, h } = frameAt(path, 3)
      let n = 0
      for (let i = 0; i < w * h; i++) if (Math.max(rgb[3 * i]!, rgb[3 * i + 1]!, rgb[3 * i + 2]!) - Math.min(rgb[3 * i]!, rgb[3 * i + 1]!, rgb[3 * i + 2]!) > 40) n++
      return n
    }
    const plain = join(dir, "gray-out.mp4")
    await drawFaceMeshVideo({ videoPath: source, drawOnPath: gray, filters: OFF, outputPath: plain })
    expect(hued(plain)).toBeLessThan(10) // gray tones on a gray clip
    expect(darkenedPixels(plain, gray, 3)).toBeGreaterThan(200)
    const coloured = join(dir, "inferno-out.mp4")
    const r = await drawFaceMeshVideo({ videoPath: source, drawOnPath: gray, depth: { path: depth, colormap: "inferno" }, filters: OFF, outputPath: coloured })
    expect(r.frames).toBe(SHORT_FRAMES)
    expect(r.facesDrawn).toBeGreaterThanOrEqual(SHORT_FRAMES)
    expect(hued(coloured)).toBeGreaterThan(100) // inferno's own colours where the lines are
  }, 120_000)

  it("refuses a depth render whose frame count differs, before anything is drawn", async () => {
    const short = maskClip("short-depth.mp4", "black", 10)
    await expect(drawFaceMeshVideo({ videoPath: FACES, drawOnPath: FACES, depth: { path: short, colormap: "turbo" }, filters: OFF, outputPath: join(dir, "d.mp4") }))
      .rejects.toThrow(/depth video has 10 frames/)
  }, 60_000)

  it("refuses a clip it cannot read", async () => {
    const bad = join(dir, "bad.mp4")
    execFileSync("sh", ["-c", `printf 'not a video' > '${bad}'`])
    await expect(drawFaceMeshVideo({ videoPath: bad, drawOnPath: bad, filters: OFF, outputPath: join(dir, "z.mp4") })).rejects.toBeInstanceOf(FaceMeshInputError)
  }, 60_000)
})

describe("drawFaceMeshVideo: a face gets lines only when it is found in at least 3 frames of its track", () => {
  // The fixture's two middle faces (38 % and 67 % across) are found in every frame, at a presence of 0.75 or more;
  // the outer two (18 % and 82 %) only in frames 2, 3 and 21. A mask white on chosen frames and black on the rest
  // (the clip's 26 frames, read index to index) makes the middle faces FOUND exactly there: every window below
  // keeps to frames 5–20 and 22–25, so an outer face is never found inside one.
  const maskOn = (name: string, on: readonly number[]) => {
    const out = join(dir, name)
    const enable = on.map((f) => `eq(n,${f})`).join("+")
    ff("-f", "lavfi", "-i", "color=black:s=960x540:r=2", "-vf", `drawbox=c=white:t=fill:enable='${enable}'`,
      "-frames:v", "26", "-c:v", "libx264", "-pix_fmt", "yuv420p", out)
    return out
  }

  it.each<[string, number[], number[]]>([
    ["found in one frame: never drawn", [10], []],
    ["found in two frames: never drawn", [10, 11], []],
    ["found in three frames in a row: drawn on all three", [10, 11, 12], [10, 11, 12]],
    ["a long track with a one-frame dip: drawn wherever it is found", [...range(5, 9), ...range(11, 15)], [...range(5, 9), ...range(11, 15)]],
    ["a two-frame dip between two long stretches: drawn wherever it is found", [...range(5, 9), ...range(12, 16)], [...range(5, 9), ...range(12, 16)]],
    ["found in five, a two-frame dip, then in two: the two are a track of their own, never drawn", [...range(5, 9), 12, 13], range(5, 9)],
    ["found only in the clip's last two frames: never drawn", [24, 25], []],
    ["found in the clip's last three frames: drawn on all three", [23, 24, 25], [23, 24, 25]],
  ])("%s", async (_, on, drawn) => {
    const out = join(dir, `found-${on.join("-")}.mp4`)
    const r = await drawFaceMeshVideo({ videoPath: FACES, drawOnPath: FACES, maskPath: maskOn(`mask-${on.join("-")}.mp4`, on), filters: OFF, outputPath: out })
    // The frame count is unchanged…
    expect(r.frames).toBe(26)
    expect(frames(out)).toBe(26)
    // …the lines are on exactly the frames drawn, every other frame comes out as it went in, and the counts say so.
    expect(framesWithLines(out, FACES)).toEqual(drawn)
    expect([r.framesWithFaces, r.facesDrawn]).toEqual([drawn.length, 2 * drawn.length])
  }, 60_000)

  it("faces found in only one or two frames beside faces found in every frame: only the steady ones get lines", async () => {
    // No filter at all, as a run with no size or zone filter sends it.
    const out = join(dir, "steady.mp4")
    const r = await drawFacesOnce({}, out)
    expect([r.frames, r.framesWithFaces, r.facesDrawn]).toEqual([26, 26, 52])
    expect(framesWithLines(out, FACES)).toEqual(range(0, 25))
    // Where the outer faces are found (pixels: the left one in frames 2 and 21, the right one in frames 2 and 3): no line.
    const left = changedPerFrame(out, FACES, { x0: 113, y0: 134, x1: 213, y1: 234 })
    const right = changedPerFrame(out, FACES, { x0: 740, y0: 131, x1: 834, y1: 225 })
    expect([left[2], left[21], right[2], right[3]].every((n) => n! < 20), `${[left[2], left[21], right[2], right[3]]}`).toBe(true)
  }, 60_000)

  it("a clip shorter than the wait: two frames draw nothing and come out as two; three draw the faces found in all three", async () => {
    const two = join(dir, "two.mp4")
    ff("-i", FACES, "-frames:v", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", two)
    const r2 = await drawFaceMeshVideo({ videoPath: two, drawOnPath: two, filters: OFF, outputPath: join(dir, "two-out.mp4") })
    expect([r2.frames, r2.framesWithFaces, r2.facesDrawn]).toEqual([2, 0, 0])
    expect(frames(join(dir, "two-out.mp4"))).toBe(2)
    // Frames 0–2: the middle faces in all three; the outer two, found in frame 2 alone, are left out.
    const three = join(dir, "three.mp4")
    ff("-i", FACES, "-frames:v", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", three)
    const r3 = await drawFaceMeshVideo({ videoPath: three, drawOnPath: three, filters: OFF, outputPath: join(dir, "three-out.mp4") })
    expect([r3.frames, r3.framesWithFaces, r3.facesDrawn]).toEqual([3, 3, 6])
    expect(frames(join(dir, "three-out.mp4"))).toBe(3)
  }, 60_000)

  it("a held frame keeps its own depth: the lines take the colour of their own frame's depth, not of the last one read", async () => {
    // The gray depth render is black except frames 10–14, white. On the gray clip, a line over white depth is the
    // map's deep red (red well above green); over black, a faint blue lift. A frame waits for frames read after it,
    // so one coloured from the decoder's latest depth would put red lines before 10 and none on 11–14.
    const gray = join(dir, "held-gray.mp4")
    ff("-i", FACES, "-vf", "format=gray,format=yuv420p", "-c:v", "libx264", "-pix_fmt", "yuv420p", gray)
    const depth = join(dir, "held-depth.mp4")
    ff("-f", "lavfi", "-i", "color=black:s=480x270:r=2", "-vf", "drawbox=c=white:t=fill:enable='between(n,10,14)'",
      "-frames:v", "26", "-c:v", "libx264", "-pix_fmt", "yuv420p", depth)
    const out = join(dir, "held-depth-out.mp4")
    const r = await drawFaceMeshVideo({ videoPath: FACES, drawOnPath: gray, depth: { path: depth, colormap: "inferno" }, filters: OFF, outputPath: out })
    expect(r.framesWithFaces).toBe(26)
    const { w, h, frames: drawnFrames } = framesOf(out)
    const red = drawnFrames.map((rgb) => {
      let n = 0
      for (let i = 0; i < w * h; i++) if (rgb[3 * i]! - rgb[3 * i + 1]! > 40) n++
      return n
    })
    expect(red.flatMap((n, f) => (n > 300 ? [f] : [])), `${red}`).toEqual(range(10, 14))
    expect(red.filter((n) => n > 0 && n <= 300), `${red}`).toEqual([])
  }, 60_000)
})

describe("buildFaceMeshEncodeArgs", () => {
  it("encodes raw RGB at the drawn clip's size and rate, its first audio stream copied, no frame dropped or added", () => {
    const args = buildFaceMeshEncodeArgs({ width: 720, height: 1280, frameRate: "30000/1001", audioFrom: "/in.mp4", outputPath: "/out.mp4" })
    expect(args.join(" ")).toContain("-f rawvideo -pix_fmt rgb24 -s 720x1280 -framerate 30000/1001 -i pipe:0 -i /in.mp4")
    expect(args.join(" ")).toContain("-map 0:v:0 -map 1:a:0? -fps_mode passthrough")
    expect(args.join(" ")).toContain("-c:a copy")
    expect(args).not.toContain("-shortest")
    expect(args.at(-1)).toBe("/out.mp4")
  })

  it("writes the frames back in the clip's own colour and tags it as it was (untagged = BT.709, limited)", () => {
    const untagged = buildFaceMeshEncodeArgs({ width: 2, height: 2, frameRate: "24/1", audioFrom: "/a", outputPath: "/o" }).join(" ")
    expect(untagged).toContain("scale=out_color_matrix=bt709:out_range=tv:flags=area+accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv")
    expect(untagged).toContain("-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv")
    const sd = clipColourOf({ color_space: "smpte170m", color_range: "pc", color_primaries: "bt470bg", color_transfer: "unknown" })
    expect(sd).toEqual({ matrix: "bt601", range: "pc", space: "smpte170m", primaries: "bt470bg", transfer: "smpte170m" })
    expect(clipColourOf({ color_space: "bt2020nc" }).matrix).toBe("bt2020")
  })
})

describe("the working copy (workingCopy)", () => {
  it("keeps the drawn-on clip's 4:4:4 and its frames, closer to it than the delivery encode; 4:2:0 stays 4:2:0", async () => {
    const src = join(dir, "wc-444.mp4")
    ff("-f", "lavfi", "-i", "testsrc2=s=320x240:r=24", "-frames:v", "24", "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv444p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", src)
    const delivery = join(dir, "wc-444-delivery.mp4"), working = join(dir, "wc-444-working.mp4")
    await drawFaceMeshVideo({ videoPath: src, drawOnPath: src, filters: OFF, outputPath: delivery })
    await drawFaceMeshVideo({ videoPath: src, drawOnPath: src, filters: OFF, outputPath: working, workingCopy: true })
    expect(probe(delivery, "stream=pix_fmt")).toBe("yuv420p")
    expect(probe(working, "stream=pix_fmt")).toBe("yuv444p")
    expect(frames(working)).toBe(24)
    expect(probe(working, "stream=color_space,color_primaries,color_transfer,color_range")).toBe(probe(delivery, "stream=color_space,color_primaries,color_transfer,color_range"))
    const psnr = (file: string) => Number(/average:([0-9.]+)/.exec(execFileSync("sh", ["-c", `ffmpeg -v info -i "${src}" -i "${file}" -lavfi "[0:v]format=yuv444p[a];[1:v]format=yuv444p[b];[a][b]psnr" -f null - 2>&1`]).toString())![1])
    expect(psnr(working)).toBeGreaterThan(psnr(delivery))
    const src420 = join(dir, "wc-420.mp4"), out420 = join(dir, "wc-420-working.mp4")
    ff("-f", "lavfi", "-i", "testsrc2=s=320x240:r=24", "-frames:v", "12", "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv420p", src420)
    await drawFaceMeshVideo({ videoPath: src420, drawOnPath: src420, filters: OFF, outputPath: out420, workingCopy: true })
    expect(probe(out420, "stream=pix_fmt")).toBe("yuv420p")
    expect(frames(out420)).toBe(12)
  }, 60_000)
})

describe("the colour round trip", () => {
  it("a BT.709 clip comes back tagged BT.709 (no face: nothing drawn)", async () => {
    const src = join(dir, "bt709.mp4")
    ff("-f", "lavfi", "-i", "testsrc2=s=320x240:r=24", "-frames:v", "24", "-vf", "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
      "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", src)
    const out = join(dir, "bt709-out.mp4")
    await drawFaceMeshVideo({ videoPath: src, drawOnPath: src, filters: OFF, outputPath: out })
    expect(probe(out, "stream=color_space,color_primaries,color_transfer,color_range")).toBe("tv,bt709,bt709,bt709")
  }, 60_000)
})
