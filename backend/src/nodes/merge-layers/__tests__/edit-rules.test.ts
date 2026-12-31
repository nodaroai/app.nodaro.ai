/**
 * A Merge Layers edit (@nodaro/render-rules `layer-merge.ts`, decided
 * 2026-12-30): a picture composed from the layers by hand. Which layers an
 * edit draws and in what order, where each goes (its own place, or the edit's
 * box), how it is turned, and the base left out.
 *
 * The numbers under "layerMergeDraw: golden numbers" are the placement rule a
 * merge drawn outside this server (a browser canvas) must reproduce: port the
 * rule against them.
 */
import { describe, it, expect } from "vitest"
import { LAYER_MERGE_MAX_LAYERS, LAYER_MERGE_PART_MIN_SIZE, layerMergeDraw, layerMergeFileBox, layerMergePartValid, layerMergeSourceRect, layerMergePlacement, layerMergePlan, layerMergeProblemText } from "@nodaro/render-rules"

const BASE = "https://media.test/split-a/base.png"
const A1 = "https://media.test/split-a/1.png"
const A2 = "https://media.test/split-a/2.png"
const A3 = "https://media.test/split-a/3.png"
const DATA = [
  { url: A1, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 }, baseUrl: BASE },
  { url: A2, zIndex: 2, boxNormalized: { x1: 500, y1: 500, x2: 1000, y2: 1000 }, baseUrl: BASE },
  { url: A3, zIndex: 3, baseUrl: BASE },
]

const planOf = (request: Parameters<typeof layerMergePlan>[0]) => {
  const plan = layerMergePlan(request)
  if ("problem" in plan) throw new Error(`refused: ${plan.problem.code}`)
  return plan
}
const problemOf = (request: Parameters<typeof layerMergePlan>[0]) => {
  const plan = layerMergePlan(request)
  if (!("problem" in plan)) throw new Error("not refused")
  return plan.problem
}

describe("a request without an edit", () => {
  it("is read exactly as before: no rotation, no hidden base on the plan", () => {
    const plan = planOf({ baseUrl: BASE, layerData: DATA })
    expect(plan).toEqual({
      layers: [
        { url: A1, position: 1, zIndex: 1, boxNormalized: DATA[0]!.boxNormalized },
        { url: A2, position: 2, zIndex: 2, boxNormalized: DATA[1]!.boxNormalized },
        { url: A3, position: 3, zIndex: 3 },
      ],
    })
    expect(planOf({ baseUrl: BASE, layerData: DATA, edit: undefined })).toEqual(plan)
    expect(planOf({ baseUrl: BASE, layerData: DATA, edit: null })).toEqual(plan)
    expect(planOf({ baseUrl: BASE, layerData: DATA, edit: {} })).toEqual(plan)
    expect(planOf({ baseUrl: BASE, layerData: DATA, edit: { backgroundHidden: false } })).toEqual(plan)
  })
})

describe("an edit's layers", () => {
  it("draws only the layers it lists, in its order, whatever their zIndex", () => {
    const { layers } = planOf({ baseUrl: BASE, layerData: DATA, edit: { layers: [{ key: 3 }, { key: 1 }] } })
    expect(layers.map((l) => [l.url, l.position, l.zIndex])).toEqual([[A3, 3, 1], [A1, 1, 2]])
  })

  it("leaves out a layer marked not visible, and keeps the others' order", () => {
    const { layers } = planOf({ layerData: DATA, edit: { layers: [{ key: 2 }, { key: 1, visible: false }, { key: 3, visible: true }] } })
    expect(layers.map((l) => l.position)).toEqual([2, 3])
    expect(layers.map((l) => l.zIndex)).toEqual([1, 2])
  })

  it("a layer with no box in the edit is drawn where a request with no edit draws it", () => {
    const { layers } = planOf({ layerData: DATA, edit: { layers: [{ key: 1 }, { key: 3 }] } })
    expect(layers[0]!.boxNormalized).toEqual(DATA[0]!.boxNormalized)
    expect(layers[1]!.boxNormalized).toBeUndefined()
    expect(layers.every((l) => l.rotation === undefined)).toBe(true)
  })

  it("the edit's box replaces the layer's own, a pixel box included, and may run outside the picture", () => {
    const box = { x1: -200, y1: 100, x2: 300, y2: 1400 }
    const data = [{ url: A1, box: { x1: 10, y1: 10, x2: 60, y2: 60 } }, { url: A2 }]
    const { layers } = planOf({ layerData: data, edit: { layers: [{ key: 1, box }, { key: 2, box: { x1: 0, y1: 0, x2: 100, y2: 100 } }] } })
    expect(layers[0]).toEqual({ url: A1, position: 1, zIndex: 1, boxNormalized: box })
    expect(layers[1]).toEqual({ url: A2, position: 2, zIndex: 2, boxNormalized: { x1: 0, y1: 0, x2: 100, y2: 100 } })
  })

  it("a fitted layer keeps the part of its file it draws when the edit moves it", () => {
    const fit = { placed: true, confidence: 0.9, sourceNormalized: { x1: 200, y1: 200, x2: 600, y2: 600 }, boxNormalized: { x1: 0, y1: 0, x2: 400, y2: 400 } }
    const data = [{ url: A1, zIndex: 1, fit }]
    const asReturned = planOf({ layerData: data }).layers[0]!
    expect(asReturned.sourceNormalized).toBeDefined()
    const untouched = planOf({ layerData: data, edit: { layers: [{ key: 1 }] } }).layers[0]!
    expect(untouched).toEqual(asReturned)
    const box = { x1: 400, y1: 400, x2: 900, y2: 900 }
    const moved = planOf({ layerData: data, edit: { layers: [{ key: 1, box }] } }).layers[0]!
    expect(moved).toEqual({ ...asReturned, boxNormalized: box })
  })

  it("carries a turn, and leaves a turn of 0 off", () => {
    const { layers } = planOf({ layerData: DATA, edit: { layers: [{ key: 1, rotation: 45 }, { key: 2, rotation: 0 }, { key: 3, rotation: -180 }] } })
    expect(layers.map((l) => l.rotation)).toEqual([45, undefined, -180])
  })

  it("reads the edit from the JSON text a wire carries", () => {
    const { layers, backgroundHidden } = planOf({ layerData: JSON.stringify(DATA), edit: JSON.stringify({ backgroundHidden: true, layers: [{ key: 2, rotation: 10 }] }) })
    expect(backgroundHidden).toBe(true)
    expect(layers).toEqual([{ url: A2, position: 2, zIndex: 1, boxNormalized: DATA[1]!.boxNormalized, rotation: 10 }])
  })
})

describe("an edit over the layers of several splits", () => {
  // Two splits of one source picture: each has its own stored base, and each numbers its layers from zIndex 1.
  const BASE_B = "https://media.test/split-b/base.png"
  const B1 = "https://media.test/split-b/1.png"
  const B2 = "https://media.test/split-b/2.png"
  const BOTH = [
    ...DATA,
    { url: B1, zIndex: 1, boxNormalized: { x1: 250, y1: 250, x2: 750, y2: 750 }, box: { x1: 512, y1: 512, x2: 1536, y2: 1536 }, baseUrl: BASE_B },
    { url: B2, zIndex: 2, boxNormalized: { x1: 0, y1: 500, x2: 1000, y2: 1000 }, baseUrl: BASE_B },
  ]

  it("without an edit, layer data that names the run's base is narrowed to it (unchanged)", () => {
    expect(planOf({ baseUrl: BASE, layerData: BOTH }).layers.map((l) => l.url)).toEqual([A1, A2, A3])
  })

  it("with an edit that lists its layers the data is used whole: a layer of the other split is drawn, in the edit's order", () => {
    const { layers } = planOf({ baseUrl: BASE, layerData: BOTH, edit: { layers: [{ key: 4 }, { key: 1 }, { key: 5, rotation: 30 }] } })
    expect(layers.map((l) => [l.url, l.zIndex])).toEqual([[B1, 1], [A1, 2], [B2, 3]])
    expect(layers[2]!.rotation).toBe(30)
  })

  it("a layer of another split lands by its shares of the picture, whatever pixel size its own split had", () => {
    // Split B measured its layer on a 2048×2048 picture; this run's base is 1000×600.
    const layer = planOf({ baseUrl: BASE, layerData: BOTH, edit: { layers: [{ key: 4 }] } }).layers[0]!
    expect(layer.box).toBeUndefined()
    expect(layerMergePlacement(layer, { w: 1000, h: 600 })).toEqual({ left: 250, top: 150, width: 500, height: 300 })
    expect(layerMergePlacement(layer, { w: 2048, h: 2048 })).toEqual({ left: 512, top: 512, width: 1024, height: 1024 })
    // The size the run's base was sent at never moves a 0 to 1000 box.
    expect(layerMergePlacement(layer, { w: 1000, h: 600 }, { w: 4000, h: 2400 })).toEqual({ left: 250, top: 150, width: 500, height: 300 })
  })
})

describe("an edit that hides the base", () => {
  it("says so on the plan, with or without a list of layers", () => {
    expect(planOf({ layerData: DATA, edit: { backgroundHidden: true } }).backgroundHidden).toBe(true)
    expect(planOf({ layerData: DATA, edit: { backgroundHidden: true } }).layers).toHaveLength(3)
    expect(planOf({ layerData: DATA, edit: { backgroundHidden: true, layers: [{ key: 1 }] } }).backgroundHidden).toBe(true)
    expect("backgroundHidden" in planOf({ layerData: DATA, edit: { layers: [{ key: 1 }] } })).toBe(false)
  })

  it("keeps Layers to merge when it lists no layers itself", () => {
    expect(planOf({ layerData: DATA, layersToMerge: [2], edit: { backgroundHidden: true } }).layers.map((l) => l.position)).toEqual([2])
  })
})

describe("an edit that is refused", () => {
  it.each([
    ["a list", []],
    ["a number", 3],
    ["text that is not JSON", "{"],
    ["layers that are not a list", { layers: { key: 1 } }],
    ["a layer with no key", { layers: [{ visible: true }] }],
    ["a key that is not a whole number", { layers: [{ key: 1.5 }] }],
    ["a key of 0", { layers: [{ key: 0 }] }],
    ["a visible that is not yes or no", { layers: [{ key: 1, visible: "no" }] }],
    ["a backgroundHidden that is not yes or no", { backgroundHidden: "yes" }],
  ])("%s cannot be read", (_name, edit) => {
    expect(problemOf({ layerData: DATA, edit })).toEqual({ code: "edit-unreadable" })
  })

  it("names a layer that is not in the list", () => {
    const problem = problemOf({ layerData: DATA, edit: { layers: [{ key: 1 }, { key: 4 }] } })
    expect(problem).toEqual({ code: "edit-layer-missing", key: 4, count: 3 })
    expect(layerMergeProblemText(problem)).toBe("The edit names layer 4, but there are 3 layers.")
  })

  it("refuses a layer listed twice", () => {
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 2 }, { key: 2, visible: false }] } })).toEqual({ code: "edit-layer-twice", key: 2 })
  })

  it("refuses a box that is no rectangle, or far outside the picture", () => {
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, box: { x1: 500, y1: 0, x2: 500, y2: 100 } }] } })).toEqual({ code: "edit-box-invalid", key: 1 })
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, box: { x1: 0, y1: 0, x2: "9", y2: 100 } }] } })).toEqual({ code: "edit-box-invalid", key: 1 })
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, box: { x1: -1001, y1: 0, x2: 100, y2: 100 } }] } })).toEqual({ code: "edit-box-out-of-range", key: 1 })
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, box: { x1: 0, y1: 0, x2: 100, y2: 2001 } }] } })).toEqual({ code: "edit-box-out-of-range", key: 1 })
    expect("problem" in layerMergePlan({ layerData: DATA, edit: { layers: [{ key: 1, box: { x1: -1000, y1: -1000, x2: 2000, y2: 2000 } }] } })).toBe(false)
  })

  it("refuses a turn past half a circle, or one that is no number", () => {
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, rotation: 181 }] } })).toEqual({ code: "edit-rotation-invalid", key: 1 })
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, rotation: -180.5 }] } })).toEqual({ code: "edit-rotation-invalid", key: 1 })
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, rotation: "45" }] } })).toEqual({ code: "edit-rotation-invalid", key: 1 })
  })

  it("refuses an edit that hides every layer, and one with an empty list", () => {
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1, visible: false }] } })).toEqual({ code: "edit-nothing-drawn" })
    expect(problemOf({ layerData: DATA, edit: { layers: [] } })).toEqual({ code: "edit-nothing-drawn" })
  })

  it("refuses a list of layers sent with Layers to merge, and more layers than one run merges", () => {
    expect(problemOf({ layerData: DATA, layersToMerge: [1], edit: { layers: [{ key: 1 }] } })).toEqual({ code: "edit-with-selection" })
    const many = Array.from({ length: LAYER_MERGE_MAX_LAYERS + 1 }, (_, i) => ({ key: i + 1 }))
    expect(problemOf({ layerData: DATA, edit: { layers: many } })).toEqual({ code: "edit-too-many-layers", count: LAYER_MERGE_MAX_LAYERS + 1 })
  })

  it("the cap is on what the edit draws, not on the list it draws from: two layers of two joined splits of 60 each", () => {
    const joined = [...Array.from({ length: 60 }, (_, i) => ({ url: `https://media.test/split-a/${i + 1}.png`, zIndex: i + 1 })), ...Array.from({ length: 60 }, (_, i) => ({ url: `https://media.test/split-b/${i + 1}.png`, zIndex: i + 1 }))]
    // Without an edit the 120 are too many for one run.
    expect(problemOf({ layerData: joined })).toEqual({ code: "too-many-layers", count: 120 })
    const plan = planOf({ layerData: joined, edit: { layers: [{ key: 61 }, { key: 120, rotation: 15 }, { key: 3, visible: false }] } })
    expect(plan.layers).toEqual([
      { url: "https://media.test/split-b/1.png", position: 61, zIndex: 1 },
      { url: "https://media.test/split-b/60.png", position: 120, zIndex: 2, rotation: 15 },
    ])
    // A hundred of them are drawn; the list an edit gives is still capped at a hundred.
    expect(planOf({ layerData: joined, edit: { layers: Array.from({ length: LAYER_MERGE_MAX_LAYERS }, (_, i) => ({ key: i + 1 })) } }).layers).toHaveLength(LAYER_MERGE_MAX_LAYERS)
    expect(problemOf({ layerData: joined, edit: { layers: Array.from({ length: LAYER_MERGE_MAX_LAYERS + 1 }, (_, i) => ({ key: i + 1 })) } })).toEqual({ code: "edit-too-many-layers", count: LAYER_MERGE_MAX_LAYERS + 1 })
    // An edit that only hides the base draws every layer, so the run's cap still holds.
    expect(problemOf({ layerData: joined, edit: { backgroundHidden: true } })).toEqual({ code: "too-many-layers", count: 120 })
  })

  it("every refusal has a sentence", () => {
    for (const problem of [
      { code: "edit-unreadable" }, { code: "edit-with-selection" }, { code: "edit-too-many-layers", count: 101 }, { code: "edit-layer-missing", key: 2, count: 1 },
      { code: "edit-layer-twice", key: 2 }, { code: "edit-box-invalid", key: 2 }, { code: "edit-box-out-of-range", key: 2 }, { code: "edit-rotation-invalid", key: 2 }, { code: "edit-nothing-drawn" },
      { code: "edit-part-invalid", key: 2 }, { code: "edit-part-without-box", key: 2 },
    ] as const) expect(layerMergeProblemText(problem).length).toBeGreaterThan(20)
  })
})

describe("an edit that names the part of a layer's file it draws (decided 2026-12-31)", () => {
  const BOX = { x1: -200, y1: 100, x2: 300, y2: 600 }
  const PART = { x1: 600, y1: 50, x2: 900, y2: 400 }
  /** A fit that moved the layer so that part of its file falls off the picture: the plan draws a part of the file. */
  const FIT = { placed: true, confidence: 0.9, sourceNormalized: { x1: 200, y1: 200, x2: 600, y2: 600 }, boxNormalized: { x1: 0, y1: 0, x2: 300, y2: 300 } }
  const FITTED = [{ url: A1, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 1000, y2: 1000 }, fit: FIT }]

  it("the part goes on the plan as what the layer draws, into the edit's box, turned as the edit says", () => {
    expect(planOf({ layerData: DATA, edit: { layers: [{ key: 2, box: BOX, part: PART, rotation: 40 }] } }).layers).toEqual([
      { url: A2, position: 2, zIndex: 1, boxNormalized: BOX, sourceNormalized: PART, rotation: 40 },
    ])
  })

  it("is measured on the whole file and takes the place of the part a fit names; without it the fit's part is drawn, as before", () => {
    const fitOnly = planOf({ layerData: FITTED, edit: { layers: [{ key: 1, box: BOX }] } }).layers[0]!
    expect(fitOnly.sourceNormalized).toBeDefined()
    expect(fitOnly.sourceNormalized).not.toEqual(PART)
    expect(planOf({ layerData: FITTED, edit: { layers: [{ key: 1, box: BOX, part: PART }] } }).layers).toEqual([
      { url: A1, position: 1, zIndex: 1, boxNormalized: BOX, sourceNormalized: PART },
    ])
  })

  it("a part that is the whole file is the whole file: nothing is cut, a fit's part included", () => {
    const whole = { x1: 0, y1: 0, x2: 1000, y2: 1000 }
    expect(planOf({ layerData: DATA, edit: { layers: [{ key: 2, box: BOX, part: whole }] } }).layers).toEqual([{ url: A2, position: 2, zIndex: 1, boxNormalized: BOX }])
    expect(planOf({ layerData: FITTED, edit: { layers: [{ key: 1, box: BOX, part: whole }] } }).layers).toEqual([{ url: A1, position: 1, zIndex: 1, boxNormalized: BOX }])
  })

  it("an edit without a part plans exactly what it planned before", () => {
    expect(planOf({ layerData: DATA, edit: { layers: [{ key: 1, box: BOX, rotation: 10 }, { key: 3 }] } }).layers).toEqual([
      { url: A1, position: 1, zIndex: 1, boxNormalized: BOX, rotation: 10 },
      { url: A3, position: 3, zIndex: 2 },
    ])
  })

  it("refuses a part that is no rectangle inside the file, or smaller than the least size", () => {
    for (const part of [
      { x1: 500, y1: 0, x2: 400, y2: 100 },
      { x1: 0, y1: 300, x2: 100, y2: 300 },
      { x1: -1, y1: 0, x2: 100, y2: 100 },
      { x1: 0, y1: 0, x2: 1000.5, y2: 100 },
      { x1: 0, y1: 0, x2: 100, y2: 1001 },
      { x1: 10, y1: 10, x2: 10.5, y2: 100 },
      { x1: 10, y1: 10, x2: 100, y2: 10.99 },
      { x1: 0, y1: 0, x2: "100", y2: 100 },
      { x1: 0, y1: 0, x2: Number.NaN, y2: 100 },
      [0, 0, 100, 100],
      "0,0,100,100",
    ]) {
      expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 2, box: BOX, part }] } }), JSON.stringify(part)).toEqual({ code: "edit-part-invalid", key: 2 })
      expect(layerMergePartValid(part)).toBe(false)
    }
    // The least size itself, and the file's own edges, are taken.
    const least = { x1: 999, y1: 0, x2: 999 + LAYER_MERGE_PART_MIN_SIZE, y2: LAYER_MERGE_PART_MIN_SIZE }
    expect(LAYER_MERGE_PART_MIN_SIZE).toBe(1)
    expect(planOf({ layerData: DATA, edit: { layers: [{ key: 2, box: BOX, part: least }] } }).layers[0]!.sourceNormalized).toEqual(least)
  })

  it("refuses a part with no box in the same layer, hidden or not", () => {
    const problem = problemOf({ layerData: DATA, edit: { layers: [{ key: 2, part: PART }] } })
    expect(problem).toEqual({ code: "edit-part-without-box", key: 2 })
    expect(layerMergeProblemText(problem)).toContain("needs a box")
    expect(problemOf({ layerData: DATA, edit: { layers: [{ key: 1 }, { key: 2, part: PART, visible: false }] } })).toEqual({ code: "edit-part-without-box", key: 2 })
  })

  it("the cut is whole pixels inside the file and never empty, however small the file", () => {
    const least = { x1: 999, y1: 0, x2: 1000, y2: 1 }
    expect(layerMergeSourceRect({ sourceNormalized: least }, { w: 2000, h: 1000 })).toEqual({ left: 1998, top: 0, width: 2, height: 1 })
    // On a file too small for the part to be a pixel, the nearest pixel is drawn.
    expect(layerMergeSourceRect({ sourceNormalized: least }, { w: 40, h: 30 })).toEqual({ left: 39, top: 0, width: 1, height: 1 })
    expect(layerMergeSourceRect({ sourceNormalized: { x1: 500, y1: 500, x2: 501, y2: 501 } }, { w: 1, h: 1 })).toEqual({ left: 0, top: 0, width: 1, height: 1 })
    expect(layerMergeSourceRect({ sourceNormalized: PART }, { w: 1024, h: 768 })).toEqual({ left: 614, top: 38, width: 308, height: 269 })
  })

  it("the whole file's box, for a surface that clips by itself, follows from the part and its box", () => {
    // A part that is the file's right half, drawn into 0..500: the whole file sits at -500..500.
    expect(layerMergeFileBox({ boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 1000 }, sourceNormalized: { x1: 500, y1: 0, x2: 1000, y2: 1000 } })).toEqual({ x1: -500, y1: 0, x2: 500, y2: 1000 })
  })
})

describe("layerMergeDraw: golden numbers", () => {
  it("a layer that is not turned: its box in whole pixels, and bounds equal to it", () => {
    // 1000×800 base; box 100,200 → 500,700 of 1000.
    expect(layerMergeDraw({ boxNormalized: { x1: 100, y1: 200, x2: 500, y2: 700 } }, { w: 1000, h: 800 })).toEqual({
      rect: { left: 100, top: 160, width: 400, height: 400 },
      centre: { x: 300, y: 360 },
      rotation: 0,
      bounds: { left: 100, top: 160, width: 400, height: 400 },
    })
  })

  it("a quarter turn clockwise: the box keeps its centre, its bounds swap sides", () => {
    // 1000×800 base; box 100,250 → 500,500 of 1000 is 400×200 pixels at 100,200.
    expect(layerMergeDraw({ boxNormalized: { x1: 100, y1: 250, x2: 500, y2: 500 }, rotation: 90 }, { w: 1000, h: 800 })).toEqual({
      rect: { left: 100, top: 200, width: 400, height: 200 },
      centre: { x: 300, y: 300 },
      rotation: 90,
      bounds: { left: 200, top: 100, width: 200, height: 400 },
    })
  })

  it("45 degrees: a 500 pixel square needs 708 pixels, and reaches outside the picture", () => {
    expect(layerMergeDraw({ boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 }, rotation: 45 }, { w: 1000, h: 1000 })).toEqual({
      rect: { left: 0, top: 0, width: 500, height: 500 },
      centre: { x: 250, y: 250 },
      rotation: 45,
      bounds: { left: -104, top: -104, width: 708, height: 708 },
    })
  })

  it("30 degrees anticlockwise on a 1920×1080 picture", () => {
    // Box 250,250 → 750,500 of 1000 is 960×270 pixels at 480,270.
    expect(layerMergeDraw({ boxNormalized: { x1: 250, y1: 250, x2: 750, y2: 500 }, rotation: -30 }, { w: 1920, h: 1080 })).toEqual({
      rect: { left: 480, top: 270, width: 960, height: 270 },
      centre: { x: 960, y: 405 },
      rotation: -30,
      bounds: { left: 477, top: 48, width: 967, height: 714 },
    })
  })

  it("a half turn of a box with odd sides: the centre is on a half pixel, the bounds are the box", () => {
    expect(layerMergeDraw({ rotation: 180 }, { w: 101, h: 51 })).toEqual({
      rect: { left: 0, top: 0, width: 101, height: 51 },
      centre: { x: 50.5, y: 25.5 },
      rotation: 180,
      bounds: { left: 0, top: 0, width: 101, height: 51 },
    })
  })

  it("the same shares land on the same part of the picture at any pixel size", () => {
    const layer = { boxNormalized: { x1: 100, y1: 250, x2: 500, y2: 500 }, rotation: 90 }
    expect(layerMergeDraw(layer, { w: 2000, h: 1600 })).toEqual({
      rect: { left: 200, top: 400, width: 800, height: 400 },
      centre: { x: 600, y: 600 },
      rotation: 90,
      bounds: { left: 400, top: 200, width: 400, height: 800 },
    })
  })

  it("answers what layerMergePlacement answers for every layer that is not turned", () => {
    const base = { w: 640, h: 480 }
    for (const layer of [{}, { boxNormalized: { x1: 333, y1: 1, x2: 667, y2: 999 } }, { box: { x1: 10, y1: 20, x2: 110, y2: 220 } }, { boxNormalized: { x1: 1200, y1: 0, x2: 1400, y2: 200 } }]) {
      expect(layerMergeDraw(layer, base)?.rect ?? null).toEqual(layerMergePlacement(layer, base))
    }
  })

  it("a layer is left out when the rectangle that holds it, turned, has no part on the picture", () => {
    expect(layerMergeDraw({ boxNormalized: { x1: 1200, y1: 0, x2: 1400, y2: 200 } }, { w: 1000, h: 1000 })).toBeNull()
    expect(layerMergeDraw({ boxNormalized: { x1: 1200, y1: 0, x2: 1400, y2: 200 }, rotation: 45 }, { w: 1000, h: 1000 })).toBeNull()
    // A wide box just past the right edge: turned a quarter, it is still past it.
    expect(layerMergeDraw({ boxNormalized: { x1: 1000, y1: 400, x2: 1400, y2: 600 }, rotation: 90 }, { w: 1000, h: 1000 })).toBeNull()
    // A tall box just above the picture: turned 45 degrees, a corner of it comes onto the picture.
    expect(layerMergeDraw({ boxNormalized: { x1: 400, y1: -400, x2: 600, y2: 0 } }, { w: 1000, h: 1000 })).toBeNull()
    expect(layerMergeDraw({ boxNormalized: { x1: 400, y1: -400, x2: 600, y2: 0 }, rotation: 45 }, { w: 1000, h: 1000 })?.bounds).toEqual({ left: 288, top: -412, width: 425, height: 425 })
  })
})
