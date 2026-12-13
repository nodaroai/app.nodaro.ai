// @test-watches backend/src/services/face-detect/__tests__/fixtures/rt4k-540p2-gop.mp4 backend/src/services/face-detect/__tests__/fixtures/rt4k-540p2-gop.ort-dets.json
/**
 * Real-ffmpeg, real-detector e2e for the wide head cover: the face
 * detector's parity fixture (four seated people, 960 × 540,
 * `../../../services/face-detect/__tests__/fixtures/README.md`) cut to its
 * first frames, and a head mask drawn by Video Mask's own renderer from the
 * fixture's reference faces (each a head-shaped box: hair above the face, the
 * chin below), then
 *   - `wideHeadCoverVideo`: the covered mask decoded back frame for frame —
 *     the same size and frame count, the mask as found kept, each head's
 *     cover reaching well below its chin and above its hair, the faces found
 *     by the detector (`detector: "yunet"`); with a seed, only that person;
 *   - `maskComposite` (solid fill) with `headCover`: the render reads the
 *     covered mask (`headCover` answered, gray below a chin), and without it
 *     the render is exactly as before (no `headCover`).
 * Only `downloadFile` is replaced (the fixture path is copied in). Skipped
 * where no ffmpeg is installed.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { execFileSync } from "node:child_process"
import { promises as fs, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"

vi.mock("../ffmpeg-utils.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ffmpeg-utils.js")>()
  return { ...actual, downloadFile: async (url: string, dest: string) => { await fs.copyFile(url, dest) } }
})

import { resolveMaskCompositeSettings } from "@nodaro/shared/media"
import { renderMaskVideo } from "../video-mask.js"
import { grayFrameToRle } from "../mask-erase.js"
import { wideHeadCoverVideo } from "../mask-head-cover-video.js"
import { maskComposite } from "../mask-composite.js"
import { releaseYunetSession, yunetSession } from "../../../services/face-detect/yunet-session.js"

// Real decodes and real inference on a few frames: a slow runner must read as slow.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 })

function has(bin: string): boolean {
  try {
    execFileSync(bin, ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}
const ffmpegAvailable = has("ffmpeg") && has("ffprobe")

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(HERE, "..", "..", "..", "services", "face-detect", "__tests__", "fixtures")
const FACES = join(FIXTURES, "rt4k-540p2-gop.mp4")
const REF = JSON.parse(readFileSync(join(FIXTURES, "rt4k-540p2-gop.ort-dets.json"), "utf8")) as {
  frames: Array<Array<{ box: [number, number, number, number]; score: number }>>
}
const W = 960
const H = 540
const FRAMES = 6
/** The reference faces masked: the clear ones (the detector finds them at its 0.6 floor on every frame). */
const MASKED_SCORE = 0.8

interface Head { readonly cx: number; readonly cy: number; readonly fh: number; readonly fw: number }
/** The reference faces of frame `f` at `MASKED_SCORE` or above, in pixels. */
const headsOf = (f: number): Head[] =>
  REF.frames[f]!.filter((d) => d.score >= MASKED_SCORE).map(({ box: [cx, cy, w, h] }) => ({ cx: cx * W, cy: cy * H, fw: w * W, fh: h * H }))

/** A head-shaped region around a face: hair above it, a little to each side, the chin below. */
function headMask(f: number): Uint8Array {
  const m = new Uint8Array(W * H)
  for (const h of headsOf(f)) {
    const x0 = Math.max(0, Math.round(h.cx - 0.75 * h.fw)), x1 = Math.min(W, Math.round(h.cx + 0.75 * h.fw))
    const y0 = Math.max(0, Math.round(h.cy - 0.95 * h.fh)), y1 = Math.min(H, Math.round(h.cy + 0.55 * h.fh))
    for (let y = y0; y < y1; y++) m.fill(255, y * W + x0, y * W + x1)
  }
  return m
}

function grayFrames(path: string): Uint8Array[] {
  const buf = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 256 * 1024 * 1024 })
  const out: Uint8Array[] = []
  for (let i = 0; i + W * H <= buf.length; i += W * H) out.push(buf.subarray(i, i + W * H))
  return out
}
const white = (f: Uint8Array, x: number, y: number) => f[Math.round(y) * W + Math.round(x)]! >= 128

describe.skipIf(!ffmpegAvailable)("the wide head cover over a real clip", () => {
  let dir: string
  let clipPath: string
  let maskPath: string
  let detector = true

  beforeAll(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), "head-cover-e2e-"))
    clipPath = join(dir, "clip.mp4")
    maskPath = join(dir, "mask.mp4")
    // The fixture has B-frames: re-encoded to cut it.
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", FACES, "-frames:v", String(FRAMES), "-an", "-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", clipPath])
    await renderMaskVideo(Array.from({ length: FRAMES }, (_, f) => grayFrameToRle(headMask(f))), { width: W, height: H, frameRate: "2/1", durationSec: FRAMES / 2 }, maskPath)
    detector = await yunetSession().then(() => true, () => false)
  })

  afterAll(async () => {
    await releaseYunetSession()
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  })

  it("covers every masked head with a shape from its face: the mask kept, below the chin and above the hair; frame count kept", async (ctx) => {
    if (!detector) ctx.skip()
    const work = await fs.mkdtemp(join(dir, "cover-"))
    const { outputPath, stats } = await wideHeadCoverVideo({ maskPath, clipPath, workDir: work })
    expect(stats).toMatchObject({ shape: "wide", detector: "yunet", frames: FRAMES, coveredFrames: FRAMES })
    expect(stats.tracks).toBe(headsOf(0).length)
    expect(stats.widenedTracks).toBe(stats.tracks)
    expect(stats.faceFrames).toBeGreaterThan(0)
    expect(stats.areaRatio).toBeGreaterThan(2)
    expect(stats.unmatchedSeeds).toBeUndefined()
    const covered = grayFrames(outputPath)
    const found = grayFrames(maskPath)
    expect(covered).toHaveLength(FRAMES)
    for (let f = 0; f < FRAMES; f++) {
      for (let i = 0; i < W * H; i += 7) if (found[f]![i]! >= 128) expect(covered[f]![i]!).toBeGreaterThanOrEqual(128)
      for (const h of headsOf(f)) {
        expect(white(covered[f]!, h.cx, h.cy + 1.3 * h.fh)).toBe(true) // below the chin, where the head mask stopped
        expect(white(found[f]!, h.cx, h.cy + 1.3 * h.fh)).toBe(false)
        expect(white(covered[f]!, h.cx, h.cy - 1.2 * h.fh)).toBe(true) // above the hair the head mask drew
        expect(white(found[f]!, h.cx, h.cy - 1.2 * h.fh)).toBe(false)
      }
    }
  })

  it("with a seed, covers only the person it names, and says which seed was widened", async (ctx) => {
    if (!detector) ctx.skip()
    const h = headsOf(0)[0]!
    const others = headsOf(0).slice(1)
    const work = await fs.mkdtemp(join(dir, "seed-"))
    const { outputPath, stats } = await wideHeadCoverVideo({
      maskPath,
      clipPath,
      workDir: work,
      // The second seed is on a frame the mask has no region on (past its end): it names no one (Mask Erase's rule).
      seeds: [{ frame: 0, xPct: (h.cx / W) * 100, yPct: (h.cy / H) * 100 }, { frame: 99, xPct: 1, yPct: 1 }],
    })
    expect(stats).toMatchObject({ tracks: 1, widenedTracks: 1, unmatchedSeeds: 1, widenedSeeds: [0] })
    const f0 = grayFrames(outputPath)[0]!
    expect(white(f0, h.cx, h.cy + 1.3 * h.fh)).toBe(true)
    for (const o of others) expect(white(f0, o.cx, o.cy + 1.3 * o.fh)).toBe(false)
  })

  it("a solid composite with headCover renders the covered mask and says so; without it, as before", async (ctx) => {
    if (!detector) ctx.skip()
    const settings = resolveMaskCompositeSettings({ fill: "solid" })
    const wide = await maskComposite({ backgroundUrl: clipPath, maskUrl: maskPath, settings, billedUnits: 1, headCover: { shape: "wide" } })
    const plain = await maskComposite({ backgroundUrl: clipPath, maskUrl: maskPath, settings, billedUnits: 1 })
    expect(wide.headCover).toMatchObject({ shape: "wide", detector: "yunet", frames: FRAMES })
    expect(plain.headCover).toBeUndefined()
    const g = grayFrames(wide.outputPath)
    const p = grayFrames(plain.outputPath)
    expect(g).toHaveLength(p.length)
    const h = headsOf(2)[0]!
    // Below the chin the wide render is the flat gray (128), the plain one the filmed picture.
    expect(Math.abs(g[2]![Math.round(h.cy + 1.3 * h.fh) * W + Math.round(h.cx)]! - 128)).toBeLessThanOrEqual(3)
    expect(Math.abs(g[2]![Math.round(h.cy + 1.3 * h.fh) * W + Math.round(h.cx)]! - p[2]![Math.round(h.cy + 1.3 * h.fh) * W + Math.round(h.cx)]!)).toBeGreaterThan(3)
  })
})
