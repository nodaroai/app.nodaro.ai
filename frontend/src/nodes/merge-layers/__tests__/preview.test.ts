import { describe, it, expect } from "vitest"
import { previewBox, previewLayers, previewNeedsBasePixels } from "../node"
import { selectionFromText, selectionText } from "../config"

const BASE = "https://media.test/base.png"
const A = "https://media.test/a.png"
const B = "https://media.test/b.png"

describe("the card's preview reads the wires by the run's own rule", () => {
  const data = JSON.stringify([{ url: A, zIndex: 2, boxNormalized: { x1: 250, y1: 100, x2: 750, y2: 600 } }, { url: B, zIndex: 1 }])

  it("the layers a run would draw, bottom to top, with the node's selection", () => {
    expect(previewLayers(BASE, data, {}).map((l) => l.url)).toEqual([B, A])
    expect(previewLayers(BASE, data, { layersToMerge: [1] }).map((l) => l.url)).toEqual([A])
  })

  it("nothing while the base or the layer data is missing, or the run would be refused", () => {
    expect(previewLayers(undefined, data, {})).toEqual([])
    expect(previewLayers(BASE, undefined, {})).toEqual([])
    expect(previewLayers(BASE, "{oops", {})).toEqual([])
    expect(previewLayers(BASE, data, { layersToMerge: [9] })).toEqual([])
  })

  it("a layer's box as shares of the base; the whole base with no box; none when it is off the base", () => {
    const [whole, boxed] = previewLayers(BASE, data, {})
    expect(previewBox(boxed!, { w: 2000, h: 1000 })).toEqual({ left: "25%", top: "10%", width: "50%", height: "50%" })
    expect(previewBox(whole!, { w: 2000, h: 1000 })).toEqual({ left: "0%", top: "0%", width: "100%", height: "100%" })
    expect(previewBox({ url: A, position: 1, zIndex: 1, box: { x1: 3000, y1: 0, x2: 3100, y2: 10 } }, { w: 2000, h: 1000 })).toBeNull()
  })
})

describe("the card's preview draws a fitted layer by its fit (decided 2026-12-29)", () => {
  const whole = { x1: 0, y1: 0, x2: 1000, y2: 1000 }

  it("a layer its fit shrinks and moves: the whole file at the box the run draws it in", () => {
    const fit = { placed: true, confidence: 0.7, sourceNormalized: { x1: 200, y1: 400, x2: 800, y2: 800 }, boxNormalized: { x1: 100, y1: 600, x2: 400, y2: 800 } }
    const [layer] = previewLayers(BASE, JSON.stringify([{ url: A, zIndex: 1, boxNormalized: whole, fit }]), {})
    // Half its size: the file's 200 lands on 100, so the file starts at 0; its 400 lands on 600, so it starts at 400.
    expect(previewBox(layer!, { w: 2000, h: 1000 })).toEqual({ left: "0%", top: "40%", width: "50%", height: "50%" })
  })

  it("a layer its fit enlarges past the picture: the whole file at its own box, which the preview clips", () => {
    const fit = { placed: true, confidence: 0.9, sourceNormalized: { x1: 400, y1: 400, x2: 600, y2: 600 }, boxNormalized: { x1: 0, y1: 250, x2: 500, y2: 750 } }
    const [layer] = previewLayers(BASE, JSON.stringify([{ url: A, zIndex: 1, boxNormalized: whole, fit }]), {})
    expect(layer!.sourceNormalized).toEqual({ x1: 400, y1: 300, x2: 800, y2: 700 })
    expect(previewBox(layer!, { w: 2000, h: 1000 })).toEqual({ left: "-100%", top: "-75%", width: "250%", height: "250%" })
  })

  it("a layer that was not placed: the whole base, as a layer with no fit", () => {
    const [layer] = previewLayers(BASE, JSON.stringify([{ url: A, zIndex: 1, boxNormalized: whole, fit: { placed: false, confidence: 0.1, reason: "no-match" } }]), {})
    expect(previewBox(layer!, { w: 2000, h: 1000 })).toEqual({ left: "0%", top: "0%", width: "100%", height: "100%" })
  })
})

describe("Layers to merge, typed", () => {
  it("reads whole numbers from 1 to the most layers, once each, in the order typed", () => {
    expect(selectionFromText("1, 3,4")).toEqual([1, 3, 4])
    expect(selectionFromText("3 1 3")).toEqual([3, 1])
    expect(selectionFromText("0, 101, x, 2")).toEqual([2])
    expect(selectionFromText("")).toEqual([])
  })

  it("shows the saved places", () => {
    expect(selectionText([1, 3])).toBe("1, 3")
    expect(selectionText(undefined)).toBe("")
  })
})

describe("the preview's pictures", () => {
  it("small renditions when every box is a share of the base; the base at its own size only when a layer is placed by a pixel box alone", () => {
    const share = { url: A, position: 1, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 } }
    const whole = { url: B, position: 2, zIndex: 2 }
    const pixels = { url: B, position: 3, zIndex: 3, box: { x1: 0, y1: 0, x2: 50, y2: 50 } }
    expect(previewNeedsBasePixels([share, whole])).toBe(false)
    expect(previewNeedsBasePixels([share, pixels])).toBe(true)
  })

  it("a bare link in the layer data is no layer data: nothing is previewed, as nothing would run", () => {
    expect(previewLayers(BASE, JSON.stringify([A]), {})).toEqual([])
  })
})
