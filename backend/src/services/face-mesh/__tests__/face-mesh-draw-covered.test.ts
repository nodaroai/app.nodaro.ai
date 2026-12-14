import { describe, expect, it } from "vitest"
import type { VideoFaceMeshLayers } from "@nodaro/shared/media"
import { compositeFaceMesh, faceMeshOverlay, type FaceMeshDrawing } from "../face-mesh-draw.js"
import { layerSetOf, visibilityLayoutOf, visibilityOfLayout } from "../face-mesh-layers.js"
import { FACE_MESH_IRISES, FACE_MESH_POINTS_WITH_IRISES } from "../face-mesh-irises.js"
import type { FaceMeshFeature } from "../face-mesh-covered.js"
import { turnedFace } from "./face-3d.fixture.js"

const W = 1280
const H = 720
const frac = (p: Float64Array, w = W, h = H) => p.map((v, i) => v / (i % 2 === 0 ? w : h))
const segments = (svg: string) => (svg.match(/M/g) ?? []).length
const gray = (v = 160) => Buffer.alloc(W * H * 3, v)
/** Where two frames first differ, -1 when they are the same bytes (`equals` compares natively; vitest's `toEqual` walks a byte at a time). */
function firstDifference(a: Buffer, b: Buffer): number {
  if (a.equals(b)) return -1
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i
  return n
}

/** A face's 468 points with the irises' 10 after them: each centre in the middle of its eye, its rim `r` px round it. */
function withIrises(points: Float64Array, r = 6): Float64Array {
  const out = new Float64Array(FACE_MESH_POINTS_WITH_IRISES * 2)
  out.set(points, 0)
  for (const iris of [FACE_MESH_IRISES.right, FACE_MESH_IRISES.left]) {
    const cx = iris.opening.reduce((s, p) => s + points[2 * p]!, 0) / iris.opening.length
    const cy = iris.opening.reduce((s, p) => s + points[2 * p + 1]!, 0) / iris.opening.length
    out[2 * iris.centre] = cx
    out[2 * iris.centre + 1] = cy
    iris.rim.forEach((p, k) => {
      out[2 * p] = cx + r * Math.cos((k * Math.PI) / 2)
      out[2 * p + 1] = cy + r * Math.sin((k * Math.PI) / 2)
    })
  }
  return out
}

/** Faces as the drawer hands them over (fractions; the irises' points when drawn) and each one's visibility when the drawing hides the far side. */
function scene(drawing: FaceMeshDrawing, yaws: ReadonlyArray<readonly [number, number, number]>) {
  const set = layerSetOf(drawing)
  const faces = yaws.map(([yaw, height, cx]) => turnedFace(yaw, { height, cx }))
  const points = faces.map((f) => (set.irises ? frac(withIrises(f.points)) : frac(f.points)))
  const visibility = set.contours ? faces.map((f) => visibilityOfLayout(f.points, f.depth, visibilityLayoutOf(set))) : undefined
  return { points, visibility }
}

const ALL: VideoFaceMeshLayers = { wireframe: true, eyes: true, lips: true, contours: true, irises: true, bold: true }
const DRAWINGS: ReadonlyArray<[string, FaceMeshDrawing]> = [
  ["full", "full"],
  ["features", "features"],
  ["mouth", "mouth"],
  ["contours", "contours"],
  ["every layer", { layers: ALL }],
  ["the irises alone", { layers: { irises: true } }],
]
const POSES: ReadonlyArray<[string, ReadonlyArray<readonly [number, number, number]>]> = [
  ["frontal", [[0, 300, 640]]],
  ["two turned", [[40, 300, 640], [-25, 120, 300]]],
]

describe("nothing covered: every drawing exactly as before, byte for byte", { timeout: 60_000 }, () => {
  for (const [pose, yaws] of POSES) {
    for (const [name, drawing] of DRAWINGS) {
      it(`${pose}, ${name}`, async () => {
        const { points, visibility } = scene(drawing, yaws)
        const before = faceMeshOverlay(points, W, H, drawing, visibility)!
        for (const covered of [undefined, points.map(() => []), points.map(() => undefined)]) {
          expect(faceMeshOverlay(points, W, H, drawing, visibility, covered)).toEqual(before)
        }
        const after = faceMeshOverlay(points, W, H, drawing, visibility, points.map(() => []))!
        expect(firstDifference(await compositeFaceMesh(gray(), W, H, after), await compositeFaceMesh(gray(), W, H, before)), "the first byte that differs").toBe(-1)
      })
    }
  }
})

describe("a covered feature's lines are left out, and nothing else changes", () => {
  const one = (drawing: FaceMeshDrawing, covered: readonly FaceMeshFeature[], yaw = 0) => {
    const { points, visibility } = scene(drawing, [[yaw, 300, 640]])
    return faceMeshOverlay(points, W, H, drawing, visibility, [covered])!
  }
  const plain = (drawing: FaceMeshDrawing, yaw = 0) => {
    const { points, visibility } = scene(drawing, [[yaw, 300, 640]])
    return faceMeshOverlay(points, W, H, drawing, visibility)!
  }

  it("the lips covered: the eye outlines drawn exactly as the eyes alone are (the lip outline's 40 segments gone)", () => {
    const covered = one("features", ["lips"])
    expect(covered).toEqual(plain({ layers: { eyes: true } }))
    expect(segments(plain("features").outlineSvg) - segments(covered.outlineSvg)).toBe(40)
  })

  it("both eyes covered: the lip outline drawn exactly as the mouth alone is", () => {
    expect(one("features", ["leftEye", "rightEye"])).toEqual(plain("mouth"))
  })

  it("the full mesh with the lips covered: the wireframe untouched, the eyes' outlines as drawn without the lips", () => {
    expect(one("full", ["lips"])).toEqual(plain({ layers: { wireframe: true, eyes: true } }))
    expect(one("full", ["lips"]).meshSvg).toBe(plain("full").meshSvg)
  })

  it("the contours with the lips covered (turned, what the face hides left out too): as the contours without the lip outline", () => {
    expect(one("contours", ["lips"], 40)).toEqual(plain({ layers: { eyes: true, contours: true } }, 40))
  })

  it("one eye covered: its outline and its iris left out, the other eye's kept", () => {
    const all = plain({ layers: ALL })
    const left = one({ layers: ALL }, ["leftEye"])
    expect(all.outlineSvg).toContain('id="iris-0-left"')
    expect(all.outlineSvg).toContain('id="iris-0-right"')
    expect(left.outlineSvg).not.toContain('id="iris-0-left"')
    expect(left.outlineSvg).toContain('id="iris-0-right"')
    expect(segments(all.outlineSvg) - segments(left.outlineSvg)).toBeGreaterThanOrEqual(16) // the left eye's 16 edges and its iris's clip
    expect(left.meshSvg).toBe(all.meshSvg)
    expect([left.left, left.top, left.width, left.height]).toEqual([all.left, all.top, all.width, all.height])
    // The irises alone, one eye covered: only the other iris.
    const irises = one({ layers: { irises: true } }, ["rightEye"])
    expect(irises.outlineSvg).toContain('id="iris-0-left"')
    expect(irises.outlineSvg).not.toContain('id="iris-0-right"')
  })

  it("of two faces, only the one covered loses its lines", () => {
    const { points, visibility } = scene("features", [[0, 300, 640], [-25, 120, 300]])
    const both = faceMeshOverlay(points, W, H, "features", visibility)!
    const second = faceMeshOverlay(points, W, H, "features", visibility, [[], ["lips"]])!
    expect(segments(both.outlineSvg) - segments(second.outlineSvg)).toBe(40)
    expect([second.left, second.top, second.width, second.height]).toEqual([both.left, both.top, both.width, both.height])
  })

  it("the pixels: the mouth left as it was, the eyes drawn as before", async () => {
    const f = turnedFace(0, { height: 300 })
    const rgb = gray()
    const covered = await compositeFaceMesh(rgb, W, H, one("features", ["lips"]))
    const eyesOnly = await compositeFaceMesh(rgb, W, H, plain({ layers: { eyes: true } }))
    expect(firstDifference(covered, eyesOnly), "the first byte that differs").toBe(-1)
    // Around the mouth nothing is drawn: the frame's own gray.
    const mouth = [61, 291, 0, 17].map((p) => [f.points[2 * p]!, f.points[2 * p + 1]!] as const)
    const [x0, x1] = [Math.min(...mouth.map((m) => m[0])) - 4, Math.max(...mouth.map((m) => m[0])) + 4]
    const [y0, y1] = [Math.min(...mouth.map((m) => m[1])) - 4, Math.max(...mouth.map((m) => m[1])) + 4]
    for (let y = Math.floor(y0); y <= y1; y++) for (let x = Math.floor(x0); x <= x1; x++) expect(covered[3 * (y * W + x)]).toBe(160)
  })
})
