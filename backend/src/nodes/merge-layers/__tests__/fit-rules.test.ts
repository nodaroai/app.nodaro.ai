/**
 * Merge Layers and a layer's fit (decided 2026-12-29): a layer whose data
 * carries a fit that placed it is drawn by the fit, scaled and moved so its
 * element lands where it sits in the picture; a layer with no fit, a fit that
 * did not place it, or a fit that cannot be read is drawn exactly as before.
 */
import { describe, it, expect } from "vitest"
import { layerFitDraw, layerMergeFileBox, layerMergePlacement, layerMergePlan, layerMergeSourceRect, type LayerMergeLayer } from "@nodaro/render-rules"
import { mergeLayersRun } from "../quote.js"

const BASE = "https://media.test/base.jpg"
const A = "https://media.test/a.png"
const B = "https://media.test/b.png"
const WHOLE = { x1: 0, y1: 0, x2: 1000, y2: 1000 }

/** A layer returned 1.8 times its size and moved (a measured run's fit). */
const MOVED = {
  placed: true,
  confidence: 0.68,
  source: { x1: 174, y1: 352, x2: 848, y2: 870 },
  sourceNormalized: { x1: 169.922, y1: 343.75, x2: 828.125, y2: 849.609 },
  box: { x1: 158, y1: 552, x2: 536, y2: 842 },
  boxNormalized: { x1: 154.364, y1: 538.865, x2: 523.37, y2: 822.463 },
}
/** A layer already in place: its box is its own bounds. */
const IN_PLACE = { placed: true, confidence: 0.93, sourceNormalized: { x1: 486, y1: 683, x2: 886, y2: 847 }, boxNormalized: { x1: 486, y1: 683, x2: 886, y2: 847 } }

const layersOf = (layerData: unknown): readonly LayerMergeLayer[] => {
  const plan = layerMergePlan({ baseUrl: BASE, layerData })
  if (!("layers" in plan)) throw new Error(JSON.stringify(plan.problem))
  return plan.layers
}
const entry = (url: string, zIndex: number, fit?: unknown) => ({ url, zIndex, boxNormalized: WHOLE, baseUrl: BASE, ...(fit !== undefined ? { fit } : {}) })

describe("a fitted layer is drawn at its fit", () => {
  it("the whole file, scaled and moved so the element's bounds in the file land on its box in the picture", () => {
    const [layer] = layersOf([entry(A, 1, MOVED)])
    // The file is drawn 0.56 times its size: 560.6 of the base's 1000, from (59.1, 346.2).
    expect(layer).toEqual({ url: A, position: 1, zIndex: 1, boxNormalized: { x1: 59.101, y1: 346.15, x2: 619.728, y2: 906.776 } })
    // In pixels of a 1024×1024 base.
    expect(layerMergePlacement(layer!, { w: 1024, h: 1024 })).toEqual({ left: 61, top: 354, width: 574, height: 575 })
    // The element's own bounds land on the fit's box: the file's 169.922 → 154.364, its 828.125 → 523.37.
    const k = (619.728 - 59.101) / 1000
    expect(59.101 + 169.922 * k).toBeCloseTo(154.364, 1)
    expect(59.101 + 828.125 * k).toBeCloseTo(523.37, 1)
    expect(346.15 + 849.609 * k).toBeCloseTo(822.463, 1)
  })

  it("a fit that enlarges the layer draws only the part of the file that lands on the picture", () => {
    // The element fills the file's middle fifth and belongs on the whole left half of the picture.
    const fit = { placed: true, confidence: 0.9, sourceNormalized: { x1: 400, y1: 400, x2: 600, y2: 600 }, boxNormalized: { x1: 0, y1: 250, x2: 500, y2: 750 } }
    const [layer] = layersOf([entry(A, 1, fit)])
    // The whole file would cover -1000..1500 by -750..1750 of the base: the base's own 0..1000 is the file's 400..800 by 300..700.
    expect(layer).toEqual({ url: A, position: 1, zIndex: 1, boxNormalized: WHOLE, sourceNormalized: { x1: 400, y1: 300, x2: 800, y2: 700 } })
    expect(layerMergeSourceRect(layer!, { w: 2000, h: 1000 })).toEqual({ left: 800, top: 300, width: 800, height: 400 })
    // For a surface that clips by itself: the whole file's box.
    expect(layerMergeFileBox(layer!)).toEqual({ x1: -1000, y1: -750, x2: 1500, y2: 1750 })
  })

  it("the fit decides the place, not the entry's box; the stacking order, the selection and the base narrowing are as before", () => {
    const layers = layersOf([entry(A, 2, MOVED), entry(B, 1), { ...entry("https://media.test/other.png", 1, MOVED), baseUrl: "https://media.test/other-base.jpg" }])
    expect(layers.map((l) => [l.url, l.zIndex])).toEqual([[B, 1], [A, 2]])
    expect(layers[1]!.boxNormalized).toEqual({ x1: 59.101, y1: 346.15, x2: 619.728, y2: 906.776 })
    const kept = layerMergePlan({ baseUrl: BASE, layerData: [entry(A, 2, MOVED), entry(B, 1)], layersToMerge: [1] })
    expect("layers" in kept && kept.layers.map((l) => l.url)).toEqual([A])
  })

  it("the route's run carries the fitted layer to the worker", () => {
    const result = mergeLayersRun({ imageUrl: BASE, layerData: [entry(A, 1, MOVED), entry(B, 2, IN_PLACE)] })
    if (!("run" in result)) throw new Error(result.message)
    expect(result.run.layers).toEqual([
      { url: A, position: 1, zIndex: 1, boxNormalized: { x1: 59.101, y1: 346.15, x2: 619.728, y2: 906.776 } },
      { url: B, position: 2, zIndex: 2, boxNormalized: WHOLE },
    ])
  })
})

describe("a layer that is not moved is drawn exactly as a layer with no fit", () => {
  const plain = layersOf([entry(A, 1), entry(B, 2)])

  it("a fit that leaves the layer in place", () => {
    expect(layersOf([entry(A, 1, IN_PLACE), entry(B, 2, IN_PLACE)])).toEqual(plain)
    expect(layerFitDraw(IN_PLACE)).toMatchObject({ moved: false, boxNormalized: WHOLE, sourceNormalized: WHOLE })
  })

  it("a fit that did not place the layer, whatever boxes it carries", () => {
    for (const reason of ["empty", "no-match", "ambiguous", "budget", "error"]) {
      expect(layersOf([entry(A, 1, { placed: false, confidence: 0.3, reason }), entry(B, 2, { ...MOVED, placed: false })])).toEqual(plain)
    }
  })

  it("a fit that cannot be read: not an object, no boxes, a box that is no rectangle, bounds outside the file, a scale no fit gives, a box far off the picture", () => {
    const unreadable: unknown[] = [
      "yes",
      7,
      [],
      { placed: true },
      { placed: "true", sourceNormalized: MOVED.sourceNormalized, boxNormalized: MOVED.boxNormalized },
      { placed: true, sourceNormalized: MOVED.sourceNormalized },
      { placed: true, sourceNormalized: { x1: 10, y1: 10, x2: 10, y2: 50 }, boxNormalized: MOVED.boxNormalized },
      { placed: true, sourceNormalized: { x1: -5, y1: 0, x2: 500, y2: 500 }, boxNormalized: MOVED.boxNormalized },
      { placed: true, sourceNormalized: { x1: 0, y1: 0, x2: 500, y2: 1001 }, boxNormalized: MOVED.boxNormalized },
      { placed: true, sourceNormalized: { x1: 0, y1: 0, x2: 10, y2: 10 }, boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 } },
      { placed: true, sourceNormalized: WHOLE, boxNormalized: { x1: 0, y1: 0, x2: 50, y2: 50 } },
      { placed: true, sourceNormalized: MOVED.sourceNormalized, boxNormalized: { x1: 2100, y1: 0, x2: 2400, y2: 300 } },
      // Pixel boxes alone are not read: the fit is drawn by its shares of the file and the picture.
      { placed: true, source: MOVED.source, box: MOVED.box },
    ]
    for (const fit of unreadable) {
      expect(layerFitDraw(fit), JSON.stringify(fit)).toBeNull()
      expect(layersOf([entry(A, 1, fit), entry(B, 2)]), JSON.stringify(fit)).toEqual(plain)
    }
  })

  it("a fit never excuses a bad box: the entry's own box is still judged", () => {
    const plan = layerMergePlan({ layerData: [{ url: A, boxNormalized: { x1: 5, y1: 5, x2: 5, y2: 9 }, fit: { placed: false, confidence: 0 } }] })
    expect(plan).toEqual({ problem: { code: "box-invalid", position: 1 } })
  })
})

describe("a split with position boxes merges by the same plan as before", () => {
  it("entries with a box and no fit: the plan is the entries' boxes, with no other field", () => {
    const data = [
      { name: "fox", zIndex: 1, width: 652, height: 382, box: { x1: 228, y1: 322, x2: 896, y2: 713 }, boxNormalized: { x1: 223, y1: 314, x2: 875, y2: 696 }, url: A, baseUrl: BASE },
      { name: "title", zIndex: 2, box: { x1: 120, y1: 60, x2: 860, y2: 190 }, url: B, baseUrl: BASE },
    ]
    expect(layersOf(data)).toEqual([
      { url: A, position: 1, zIndex: 1, boxNormalized: { x1: 223, y1: 314, x2: 875, y2: 696 } },
      { url: B, position: 2, zIndex: 2, box: { x1: 120, y1: 60, x2: 860, y2: 190 } },
    ])
    expect(layersOf(JSON.stringify(data))).toEqual(layersOf(data))
  })
})

describe("layerMergeSourceRect", () => {
  it("the whole file with no part named; whole pixels inside the file otherwise, never empty", () => {
    expect(layerMergeSourceRect({}, { w: 640, h: 480 })).toEqual({ left: 0, top: 0, width: 640, height: 480 })
    expect(layerMergeSourceRect({ sourceNormalized: { x1: 250, y1: 500, x2: 750, y2: 1000 } }, { w: 640, h: 480 })).toEqual({ left: 160, top: 240, width: 320, height: 240 })
    expect(layerMergeSourceRect({ sourceNormalized: { x1: 999.9, y1: 999.9, x2: 1000, y2: 1000 } }, { w: 10, h: 10 })).toEqual({ left: 9, top: 9, width: 1, height: 1 })
    expect(layerMergeSourceRect({ sourceNormalized: { x1: 0, y1: 0, x2: 0.01, y2: 0.01 } }, { w: 10, h: 10 })).toEqual({ left: 0, top: 0, width: 1, height: 1 })
  })
})
