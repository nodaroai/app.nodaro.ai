import { describe, expect, it } from "vitest"
import {
  FACE_MESH_COVER,
  FACE_MESH_FEATURE_EDGES,
  coverFeaturesOf,
  drawsAnyLine,
  featureSight,
  hiddenPointsOf,
  shareOnMask,
} from "../face-mesh-covered.js"
import type { MaskFrame } from "../face-mesh-filters.js"
import { layerSetOf } from "../face-mesh-layers.js"
import { FACE_MESH_MODEL_POINTS } from "../face-mesh-model.js"
import { FACEMESH_LEFT_EYE, FACEMESH_LIPS, FACEMESH_RIGHT_EYE } from "../face-mesh-topology.js"
import { turnedFace } from "./face-3d.fixture.js"

const W = 1280
const H = 720
const frac = (p: Float64Array, w = W, h = H) => p.map((v, i) => v / (i % 2 === 0 ? w : h))

/** A `w × h` mask, white (covered by the head) where `on(x, y)` says, in its pixels. */
function maskOf(w: number, h: number, on: (x: number, y: number) => boolean): MaskFrame {
  const gray = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) gray[y * w + x] = on(x, y) ? 255 : 0
  return { gray, width: w, height: h }
}
const white = maskOf(W, H, () => true)

/** The box (pixels of the frame) of a feature's points. */
function boxOf(points: Float64Array, edges: readonly number[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs = edges.map((p) => points[2 * p]!)
  const ys = edges.map((p) => points[2 * p + 1]!)
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

describe("shareOnMask: the share of an outline's length that lies on the head's mask", () => {
  // One edge across a 100 × 100 mask, from x 0.1 to 0.9 at mid-height: its 8 pieces' midpoints at x 0.15, 0.25, … 0.85.
  const line = Float64Array.from([0.1, 0.5, 0.9, 0.5])
  const edge = [0, 1]
  const leftOf = (column: number) => maskOf(100, 100, (x) => x < column)

  it("all on the mask: 1; none: 0", () => {
    expect(shareOnMask(line, edge, leftOf(100))).toBe(1)
    expect(shareOnMask(line, edge, leftOf(0))).toBe(0)
  })

  it("part of it on the mask: that share, sampled at each piece's midpoint", () => {
    expect(shareOnMask(line, edge, leftOf(50))).toBe(0.5) // 0.15 … 0.45 on, 0.55 … 0.85 off
    expect(shareOnMask(line, edge, leftOf(45))).toBe(3 / 8)
    expect(shareOnMask(line, edge, leftOf(56))).toBe(5 / 8)
  })

  it("weighs each piece by its length: a long edge on the mask counts more than a short one off it", () => {
    const two = Float64Array.from([0.1, 0.2, 0.9, 0.2, 0.1, 0.8, 0.2, 0.8])
    const top = maskOf(100, 100, (_x, y) => y < 50)
    expect(shareOnMask(two, [0, 1, 2, 3], top)).toBeCloseTo(0.8 / 0.9, 10)
  })

  it(`a pixel above ${127} is on the mask (an encoder's gray edge is not)`, () => {
    const at = (v: number): MaskFrame => ({ gray: new Uint8Array(100 * 100).fill(v), width: 100, height: 100 })
    expect(shareOnMask(line, edge, at(127))).toBe(0)
    expect(shareOnMask(line, edge, at(128))).toBe(1)
  })

  it("reads the mask at its own size (fractions of the frame), a point off the frame clamped onto its edge", () => {
    const wide = maskOf(400, 50, (x) => x < 200)
    expect(shareOnMask(line, edge, wide)).toBe(0.5)
    const off = Float64Array.from([-0.5, 0.5, -0.1, 0.5]) // left of the frame: read on its left column
    expect(shareOnMask(off, edge, wide)).toBe(1)
  })

  it("an outline of no length (every point at one place) is on the head: nothing to judge", () => {
    expect(shareOnMask(Float64Array.from([0.3, 0.3, 0.3, 0.3]), edge, leftOf(0))).toBe(1)
  })
})

describe("featureSight: each feature seen (1) or covered (0) in one frame", () => {
  const face = turnedFace(0, { height: 300 })
  const points = frac(face.points)
  const all = ["lips", "leftEye", "rightEye"] as const

  it("a face in plain view: every feature seen", () => {
    expect(featureSight(points, white, all)).toEqual({ lips: 1, leftEye: 1, rightEye: 1 })
  })

  it("something over the mouth (the mask's hole there): the lips covered, the eyes seen", () => {
    const m = boxOf(face.points, FACEMESH_LIPS)
    const pad = 10
    const hand = maskOf(W, H, (x, y) => !(x >= m.x0 - pad && x <= m.x1 + pad && y >= m.y0 - pad && y <= m.y1 + pad))
    expect(featureSight(points, hand, all)).toEqual({ lips: 0, leftEye: 1, rightEye: 1 })
  })

  it("something over one eye: that eye covered, the other and the lips seen", () => {
    const e = boxOf(face.points, FACEMESH_LEFT_EYE)
    const hand = maskOf(W, H, (x, y) => !(x >= e.x0 - 8 && x <= e.x1 + 8 && y >= e.y0 - 8 && y <= e.y1 + 8))
    expect(featureSight(points, hand, all)).toEqual({ lips: 1, leftEye: 0, rightEye: 1 })
    const r = boxOf(face.points, FACEMESH_RIGHT_EYE)
    expect(e.x0 - 8 > r.x1 || e.x1 + 8 < r.x0).toBe(true) // the two eyes apart, so the hole covers one alone
  })

  it(`partly covered: seen while at least ${FACE_MESH_COVER.onHeadAtLeast} of its outline is on the head, covered under it`, () => {
    // An edge of the mask swept across the mouth from its left corner: the share on the head falls as it goes.
    const m = boxOf(face.points, FACEMESH_LIPS)
    let justSeen = 0
    let justCovered = 0
    for (let column = Math.floor(m.x0); column <= Math.ceil(m.x1); column++) {
      const mask = maskOf(W, H, (x) => x < column)
      const share = shareOnMask(points, FACEMESH_LIPS, mask)
      const seen = featureSight(points, mask, ["lips"]).lips
      expect(seen, `share ${share}`).toBe(share >= FACE_MESH_COVER.onHeadAtLeast ? 1 : 0)
      if (share >= FACE_MESH_COVER.onHeadAtLeast && share < FACE_MESH_COVER.onHeadAtLeast + 0.1) justSeen++
      if (share < FACE_MESH_COVER.onHeadAtLeast && share > FACE_MESH_COVER.onHeadAtLeast - 0.1) justCovered++
    }
    // The sweep passes close by the threshold on both sides.
    expect(justSeen).toBeGreaterThan(0)
    expect(justCovered).toBeGreaterThan(0)
  })

  it("judges only the features asked for", () => {
    expect(featureSight(points, white, ["lips"])).toEqual({ lips: 1 })
    expect(featureSight(points, white, [])).toEqual({})
  })
})

describe("coverFeaturesOf: only the features a run draws lines of are judged", () => {
  it("the lips with the lip outline; both eyes with their outlines or the irises; nothing for the other layers", () => {
    expect(coverFeaturesOf(layerSetOf("full"))).toEqual(["lips", "leftEye", "rightEye"])
    expect(coverFeaturesOf(layerSetOf("features"))).toEqual(["lips", "leftEye", "rightEye"])
    expect(coverFeaturesOf(layerSetOf("mouth"))).toEqual(["lips"])
    expect(coverFeaturesOf(layerSetOf("contours"))).toEqual(["lips", "leftEye", "rightEye"])
    expect(coverFeaturesOf(layerSetOf({ layers: { irises: true } }))).toEqual(["leftEye", "rightEye"])
    expect(coverFeaturesOf(layerSetOf({ layers: { wireframe: true, contours: true, bold: true } }))).toEqual([])
  })
})

describe("hiddenPointsOf: the points whose outline lines are left out", () => {
  it("nothing covered: none (the drawing's own path, untouched)", () => {
    expect(hiddenPointsOf(undefined)).toBeUndefined()
    expect(hiddenPointsOf([])).toBeUndefined()
  })

  it("exactly the covered features' outline points, the same array for the same features in any order", () => {
    const lips = hiddenPointsOf(["lips"])!
    expect(lips).toHaveLength(FACE_MESH_MODEL_POINTS)
    const want = new Set(FACEMESH_LIPS)
    for (let p = 0; p < FACE_MESH_MODEL_POINTS; p++) expect(lips[p], `point ${p}`).toBe(want.has(p) ? 1 : 0)
    const eyes = hiddenPointsOf(["rightEye", "leftEye"])!
    expect(hiddenPointsOf(["leftEye", "rightEye"])).toBe(eyes)
    const both = new Set([...FACEMESH_LEFT_EYE, ...FACEMESH_RIGHT_EYE])
    for (let p = 0; p < FACE_MESH_MODEL_POINTS; p++) expect(eyes[p], `point ${p}`).toBe(both.has(p) ? 1 : 0)
  })

  it("no two features share a point, so leaving one out never touches another's line", () => {
    const seen = new Map<number, string>()
    for (const [f, edges] of Object.entries(FACE_MESH_FEATURE_EDGES)) {
      for (const p of new Set(edges)) {
        expect(seen.get(p), `point ${p}`).toBeUndefined()
        seen.set(p, f)
      }
    }
  })
})

describe("drawsAnyLine: whether a face still gets a line with its covered features left out", () => {
  it("the wireframe or the contours always draw; the features' own lines only while one of them is uncovered", () => {
    expect(drawsAnyLine(layerSetOf("mouth"), ["lips"])).toBe(false)
    expect(drawsAnyLine(layerSetOf("mouth"), ["leftEye", "rightEye"])).toBe(true)
    expect(drawsAnyLine(layerSetOf("features"), ["lips"])).toBe(true)
    expect(drawsAnyLine(layerSetOf("features"), ["lips", "leftEye"])).toBe(true)
    expect(drawsAnyLine(layerSetOf("features"), ["lips", "leftEye", "rightEye"])).toBe(false)
    expect(drawsAnyLine(layerSetOf({ layers: { irises: true } }), ["leftEye", "rightEye"])).toBe(false)
    expect(drawsAnyLine(layerSetOf("full"), ["lips", "leftEye", "rightEye"])).toBe(true)
    expect(drawsAnyLine(layerSetOf("contours"), ["lips", "leftEye", "rightEye"])).toBe(true)
    expect(drawsAnyLine(layerSetOf("mouth"), undefined)).toBe(true)
  })
})
