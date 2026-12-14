/**
 * The wide head cover's geometry (providers/video/mask-head-cover.ts), on
 * synthetic masks and faces: the shape is the face's, never the hair's (two
 * hair silhouettes over the same face give the same cover, byte for byte),
 * only the tracks asked for are widened, another person's face is kept
 * clear, a person with no face found is covered as found, a face is held and
 * interpolated within its shot and never across a cut, and the mask as found
 * is always kept. The real decode → detect → render is in
 * mask-head-cover.e2e.test.ts.
 */
import { describe, expect, it } from "vitest"
import { CAST_SWAP_WIDE_HEAD_COVER } from "@nodaro/render-rules"
import { decodeMaskRle } from "../video-mask.js"
import { grayFrameToRle } from "../mask-erase.js"
import { trackMaskRegions } from "../video-mask-tracks.js"
import {
  assignFaces,
  containScale,
  encodeMaskRle,
  faceJumps,
  isAnchorFace,
  keptClearRect,
  maskCompositeHeadCoverOf,
  shotAnchors,
  wideCoverRows,
  wideHeadCover,
  type CoverFace,
} from "../mask-head-cover.js"
import { maskRegionsOf } from "../video-mask.js"

const W = 320
const H = 240
interface Rect { x0: number; y0: number; x1: number; y1: number } // x1, y1 exclusive

function maskOf(rects: Rect[]): string {
  const f = new Uint8Array(W * H)
  for (const r of rects) for (let y = r.y0; y < r.y1; y++) f.fill(255, y * W + r.x0, y * W + r.x1)
  return grayFrameToRle(f)
}
const covered = (rle: string): Uint8Array => {
  const f = new Uint8Array(W * H)
  decodeMaskRle(rle, f)
  return f
}
const on = (f: Uint8Array, x: number, y: number) => f[y * W + x]! > 0
const count = (f: Uint8Array) => f.reduce((n, v) => n + (v ? 1 : 0), 0)

// One person: a face box 40 px tall at (100, 80); their head region (hair and face) around it.
const FACE: CoverFace = { x: 100, y: 80, w: 34, h: 40 }
const SHORT_HAIR: Rect = { x0: 96, y0: 64, x1: 138, y1: 122 } // the head, hair close to it
// Shoulder-length hair down past the chin, and a bun above: other outlines, every one inside the shape.
const LONG_HAIR: Rect[] = [
  { x0: 90, y0: 66, x1: 144, y1: 122 },
  { x0: 84, y0: 100, x1: 150, y1: 150 },
]
const BUN: Rect[] = [
  { x0: 96, y0: 64, x1: 138, y1: 122 },
  { x0: 106, y0: 46, x1: 128, y1: 64 },
]

async function cover(frames: string[], faces: CoverFace[][], widen: "all" | Set<number> = "all", cutFrames: number[] = []) {
  const tracking = await trackMaskRegions(frames, W, H, cutFrames, 8)
  return wideHeadCover({ rle: frames, width: W, height: H, faces, tracking, widen, cutFrames })
}

describe("wideCoverRows", () => {
  it("spans from a face height above the face's top to past the chin, and widest near the middle", () => {
    const g = CAST_SWAP_WIDE_HEAD_COVER
    const rows = wideCoverRows({ cx: 160, top: 80, fh: 40 }, W, H)
    const top = rows[0]!.row
    const bottom = rows[rows.length - 1]!.row
    expect(top).toBeGreaterThanOrEqual(80 - g.aboveFaceHeights * 40 - 1)
    expect(top).toBeLessThanOrEqual(80 - g.aboveFaceHeights * 40 + 1)
    expect(bottom).toBeGreaterThanOrEqual(120 + g.belowChinFaceHeights * 40 - 2)
    expect(bottom).toBeLessThanOrEqual(120 + g.belowChinFaceHeights * 40)
    const widest = Math.max(...rows.map((r) => r.x1 - r.x0))
    expect(widest).toBeGreaterThanOrEqual(2 * g.halfWidthFaceHeights * 40 - 2)
    expect(widest).toBeLessThanOrEqual(2 * g.halfWidthFaceHeights * 40 + 1)
    // Symmetric about the face's centre column, and rounded: narrower at the top and bottom rows than in the middle.
    for (const r of rows) expect(Math.abs(160 - r.x0 - (r.x1 - 160))).toBeLessThanOrEqual(1)
    expect(rows[0]!.x1 - rows[0]!.x0).toBeLessThan(widest / 2)
  })

  it("is clamped to the frame", () => {
    const rows = wideCoverRows({ cx: 5, top: 2, fh: 60 }, W, H)
    expect(rows[0]!.row).toBe(0)
    for (const r of rows) {
      expect(r.x0).toBeGreaterThanOrEqual(0)
      expect(r.x1).toBeLessThanOrEqual(W)
      expect(r.row).toBeLessThan(H)
    }
  })
})

describe("wideHeadCover", () => {
  it("draws the same cover over the same face whatever the hair's outline", async () => {
    const faces = [[FACE], [FACE], [FACE]]
    const short = await cover([maskOf([SHORT_HAIR]), maskOf([SHORT_HAIR]), maskOf([SHORT_HAIR])], faces)
    const long = await cover([maskOf(LONG_HAIR), maskOf(LONG_HAIR), maskOf(LONG_HAIR)], faces)
    const bun = await cover([maskOf(BUN), maskOf(BUN), maskOf(BUN)], faces)
    expect(long.rle).toEqual(short.rle)
    expect(bun.rle).toEqual(short.rle)
    // And it is the shape itself: no pixel of the cover comes from the hair.
    const shape = new Uint8Array(W * H)
    for (const { row, x0, x1 } of wideCoverRows({ cx: FACE.x + FACE.w / 2, top: FACE.y, fh: FACE.h }, W, H)) shape.fill(1, row * W + x0, row * W + x1)
    expect(short.rle[1]).toBe(encodeMaskRle(shape).rle)
    expect(short.stats).toMatchObject({ shape: "wide", frames: 3, coveredFrames: 3, tracks: 1, widenedTracks: 1, faceFrames: 3, heldFrames: 0, grownFrames: 0, protrudingFrames: 0 })
    expect(short.stats.areaRatio).toBeGreaterThan(2)
  })

  it("always keeps the mask as found: hair longer than the shape stays covered", async () => {
    const longer: Rect[] = [SHORT_HAIR, { x0: 104, y0: 120, x1: 130, y1: 236 }] // down to the frame's bottom
    const out = await cover([maskOf(longer)], [[FACE]])
    const before = covered(maskOf(longer))
    const after = covered(out.rle[0]!)
    for (let i = 0; i < before.length; i++) if (before[i]) expect(after[i]).toBeGreaterThan(0)
    expect(on(after, 117, 230)).toBe(true)
  })

  it("grows the shape, in its own proportions, to hold hair a little past it: the outline is still the plain shape's", async () => {
    // Hair down to 1.6 face heights below the chin (the shape reaches 1.2): needs the shape about 1.26 times its size.
    const hair: Rect[] = [SHORT_HAIR, { x0: 104, y0: 120, x1: 130, y1: 185 }]
    const out = await cover([maskOf(hair), maskOf(hair), maskOf(hair)], [[FACE], [FACE], [FACE]])
    const anchor = { cx: FACE.x + FACE.w / 2, top: FACE.y, fh: FACE.h }
    const rows = new Int32Array([184, 104, 130])
    const scale = containScale(anchor, rows)
    expect(scale).toBeGreaterThan(1.2)
    expect(scale).toBeLessThan(CAST_SWAP_WIDE_HEAD_COVER.growToContainMax)
    const shape = new Uint8Array(W * H)
    for (const r of wideCoverRows({ ...anchor, scale }, W, H)) shape.fill(1, r.row * W + r.x0, r.row * W + r.x1)
    // Every frame is exactly the grown shape: no pixel of the hair's own outline shows past it.
    for (const frame of out.rle) expect(frame).toBe(encodeMaskRle(shape).rle)
    expect(out.stats).toMatchObject({ grownFrames: 3, protrudingFrames: 0 })
    // The same face over hair inside the shape: not grown.
    const inside = await cover([maskOf([SHORT_HAIR])], [[FACE]])
    expect(inside.stats).toMatchObject({ grownFrames: 0, protrudingFrames: 0 })
  })

  it("hair past even the largest shape: the shape at its cap, the rest covered in its own outline, and counted", async () => {
    const longer: Rect[] = [SHORT_HAIR, { x0: 104, y0: 120, x1: 130, y1: 236 }]
    const out = await cover([maskOf(longer)], [[FACE]])
    expect(out.stats).toMatchObject({ grownFrames: 1, protrudingFrames: 1 })
    const f = covered(out.rle[0]!)
    const capped = new Uint8Array(W * H)
    for (const r of wideCoverRows({ cx: FACE.x + FACE.w / 2, top: FACE.y, fh: FACE.h, scale: CAST_SWAP_WIDE_HEAD_COVER.growToContainMax }, W, H)) capped.fill(1, r.row * W + r.x0, r.row * W + r.x1)
    for (let i = 0; i < W * H; i++) if (capped[i]) expect(f[i]).toBeGreaterThan(0)
  })

  it("widens only the tracks asked for and keeps every other region exactly", async () => {
    const other: Rect = { x0: 230, y0: 60, x1: 270, y1: 120 }
    const otherFace: CoverFace = { x: 234, y: 74, w: 32, h: 38 }
    const frames = [maskOf([SHORT_HAIR, other]), maskOf([SHORT_HAIR, other])]
    const faces = [[FACE, otherFace], [FACE, otherFace]]
    const tracking = await trackMaskRegions(frames, W, H, [], 8)
    // The track the first person's region is on.
    const firstId = tracking.regionTrack[0]!.get(`${SHORT_HAIR.y0},${SHORT_HAIR.x0},${SHORT_HAIR.y1 - 1},${SHORT_HAIR.x1}`)!
    const out = await wideHeadCover({ rle: frames, width: W, height: H, faces, tracking, widen: new Set([firstId]) })
    const f = covered(out.rle[0]!)
    // The other person's region is exactly as found, and their face is kept clear of the first person's shape.
    const clear = keptClearRect(otherFace, W, H)
    for (let y = 0; y < H; y++) {
      for (let x = 200; x < W; x++) {
        const inOther = x >= other.x0 && x < other.x1 && y >= other.y0 && y < other.y1
        if (x >= clear.x0 && x < clear.x1 && y >= clear.y0 && y < clear.y1) expect(on(f, x, y)).toBe(inOther)
      }
    }
    expect(on(f, 117, 140)).toBe(true) // the first person's shape, below their chin
    expect(out.stats).toMatchObject({ tracks: 1, widenedTracks: 1 })
    expect(out.widenedTrackIds).toEqual([firstId])
  })

  it("keeps a face that is no masked person's clear of the shape", async () => {
    // A bystander's face beside the person, not in the mask (left as filmed).
    const bystander: CoverFace = { x: 150, y: 90, w: 30, h: 34 }
    const out = await cover([maskOf([SHORT_HAIR])], [[FACE, bystander]])
    const f = covered(out.rle[0]!)
    const clear = keptClearRect(bystander, W, H)
    for (let y = clear.y0; y < clear.y1; y++) for (let x = clear.x0; x < clear.x1; x++) {
      const inMask = x >= SHORT_HAIR.x0 && x < SHORT_HAIR.x1 && y >= SHORT_HAIR.y0 && y < SHORT_HAIR.y1
      expect(on(f, x, y)).toBe(inMask)
    }
  })

  it("covers a person with no face found as found, and says so", async () => {
    const frames = [maskOf([SHORT_HAIR]), maskOf([SHORT_HAIR])]
    const out = await cover(frames, [[], []])
    expect(out.rle).toEqual(frames)
    expect(out.stats).toMatchObject({ tracks: 1, widenedTracks: 0, coveredFrames: 0, faceFrames: 0, heldFrames: 0, areaRatio: 1 })
  })

  it("draws nothing for an empty mask and returns every frame as it is", async () => {
    const out = await cover(["", ""], [[FACE], []])
    expect(out.rle).toEqual(["", ""])
    expect(out.stats).toMatchObject({ frames: 2, tracks: 0, widenedTracks: 0, areaRatio: 1 })
  })

  it("holds a face across the frames it is not found on, moving with the head", async () => {
    // The head moves right 4 px a frame; the face is found on frames 0 and 4 only.
    const frames: string[] = []
    const faces: CoverFace[][] = []
    for (let f = 0; f < 5; f++) {
      frames.push(maskOf([{ ...SHORT_HAIR, x0: SHORT_HAIR.x0 + 4 * f, x1: SHORT_HAIR.x1 + 4 * f }]))
      faces.push(f === 0 || f === 4 ? [{ ...FACE, x: FACE.x + 4 * f }] : [])
    }
    const out = await cover(frames, faces)
    expect(out.stats).toMatchObject({ widenedTracks: 1, faceFrames: 2, heldFrames: 3, coveredFrames: 5 })
    // Frame 2's shape is centred where the face would be (x centre 117 + 8), within the averaging's reach.
    const f2 = covered(out.rle[2]!)
    const row = 140
    let x0 = -1, x1 = -1
    for (let x = 0; x < W; x++) if (on(f2, x, row)) { if (x0 < 0) x0 = x; x1 = x }
    expect(Math.abs((x0 + x1 + 1) / 2 - (FACE.x + FACE.w / 2 + 8))).toBeLessThanOrEqual(2)
  })

  it("never carries a face across a cut: a shot with no face found is covered as found", async () => {
    const frames = [maskOf([SHORT_HAIR]), maskOf([SHORT_HAIR]), maskOf([SHORT_HAIR]), maskOf([SHORT_HAIR])]
    const faces = [[FACE], [FACE], [], []]
    const out = await cover(frames, faces, "all", [2])
    expect(out.rle[2]).toBe(frames[2])
    expect(out.rle[3]).toBe(frames[3])
    expect(out.rle[0]).not.toBe(frames[0])
    expect(out.stats).toMatchObject({ coveredFrames: 2, faceFrames: 2, heldFrames: 0 })
  })
})

describe("shotAnchors", () => {
  const box = { top: 64, bottom: 121, left: 96, right: 138 }
  it("holds the face's height within its range of the shot's median, and averages its place", () => {
    const shot = [0, 1, 2, 3, 4, 5, 6].map((frame) => ({ frame, box, face: frame === 3 ? { ...FACE, h: 400 } : FACE }))
    const anchors = shotAnchors(shot)
    const [, hi] = CAST_SWAP_WIDE_HEAD_COVER.faceHeightRange
    for (const a of anchors) expect(a.anchor.fh).toBeLessThanOrEqual(hi * FACE.h + 1e-9)
    expect(anchors.every((a) => a.found)).toBe(true)
  })
  it("is empty for a shot with no face found", () => {
    expect(shotAnchors([{ frame: 0, box, face: null }])).toEqual([])
  })
})

describe("containScale", () => {
  const anchor = { cx: 160, top: 80, fh: 40 }
  it("1 for what the shape holds; above 1, in the shape's own proportions, for what reaches past it", () => {
    expect(containScale(anchor, new Int32Array([100, 150, 170]))).toBe(1)
    expect(containScale(anchor, new Int32Array(0))).toBe(1)
    // A pixel 1.2 half-widths to the side of the centre, on the centre row: 1.2 times.
    const g = CAST_SWAP_WIDE_HEAD_COVER
    const cy = Math.round(80 - g.aboveFaceHeights * 40 + ((g.aboveFaceHeights + 1 + g.belowChinFaceHeights) * 40) / 2)
    const s = containScale(anchor, new Int32Array([cy, 160, Math.round(160 + 1.2 * g.halfWidthFaceHeights * 40)]))
    expect(s).toBeGreaterThan(1.15)
    expect(s).toBeLessThan(1.25)
  })
})

describe("faceJumps / assignFaces / isAnchorFace", () => {
  it("a face twice as tall the next frame, or far away, is another shot; a small move is not", () => {
    expect(faceJumps(FACE, { ...FACE, h: 80, w: 68 }, 1)).toBe(true)
    expect(faceJumps(FACE, { ...FACE, x: FACE.x + 60 }, 1)).toBe(true)
    expect(faceJumps(FACE, { ...FACE, x: FACE.x + 4 }, 1)).toBe(false)
    expect(faceJumps(FACE, { ...FACE, h: 80 }, 5)).toBe(false)
  })
  it("a face belongs to the region its centre is on", () => {
    const regions = maskRegionsOf(maskOf([SHORT_HAIR, { x0: 230, y0: 60, x1: 270, y1: 120 }]), W, H)
    const [r0, r1] = assignFaces(regions.boxes, regions, [FACE, { x: 240, y: 70, w: 20, h: 24 }])
    expect(regions.boxes[r0!]!.left).toBe(SHORT_HAIR.x0)
    expect(regions.boxes[r1!]!.left).toBe(230)
    expect(assignFaces(regions.boxes, regions, [{ x: 5, y: 5, w: 10, h: 10 }])).toEqual([-1])
  })
  it("tells a person's own face from another's", () => {
    const a = { cx: FACE.x + FACE.w / 2, top: FACE.y, fh: FACE.h }
    expect(isAnchorFace(FACE, a)).toBe(true)
    expect(isAnchorFace({ ...FACE, x: FACE.x + 40 }, a)).toBe(false)
  })
})

describe("encodeMaskRle", () => {
  it("reads back exactly as decodeMaskRle draws it", () => {
    const rle = maskOf([SHORT_HAIR, { x0: 0, y0: 0, x1: 3, y1: 1 }, { x0: W - 2, y0: H - 1, x1: W, y1: H }])
    const f = covered(rle)
    const enc = encodeMaskRle(f)
    expect(enc.rle).toBe(rle)
    expect(enc.covered).toBe(count(f))
  })
})

describe("maskCompositeHeadCoverOf", () => {
  it("reads the lever as the route takes it, and nothing else", () => {
    expect(maskCompositeHeadCoverOf(undefined)).toBeUndefined()
    expect(maskCompositeHeadCoverOf({ shape: "wide" })).toEqual({ shape: "wide" })
    expect(maskCompositeHeadCoverOf({ shape: "wide", tracks: [{ frame: 3, xPct: 40, yPct: 20 }], cutFrames: [12] })).toEqual({
      shape: "wide",
      tracks: [{ frame: 3, xPct: 40, yPct: 20 }],
      cutFrames: [12],
    })
    expect(maskCompositeHeadCoverOf({ shape: "narrow" })).toBeUndefined()
    expect(maskCompositeHeadCoverOf({ shape: "wide", tracks: [] })).toBeUndefined()
    expect(maskCompositeHeadCoverOf({ shape: "wide", extra: 1 })).toBeUndefined()
  })
})
