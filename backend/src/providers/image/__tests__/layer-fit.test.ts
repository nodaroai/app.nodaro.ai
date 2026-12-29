/**
 * The layer fit on real pixels: an element pasted on a picture, and a "layer"
 * that is the same element scaled and moved on a transparent canvas. The fit
 * must name the element's box in the picture, keep a layer that is already in
 * place where it is, and flag (never throw) what it cannot place.
 */
// @test-reads-none builds every picture it reads in memory
import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { layerFitDraw } from "@nodaro/render-rules"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { FIT_IDENTITY_SLACK, FIT_MAX_DIFFERENCE, fitConfidence, fitLayer as fitLayerOnBudget, fitLayers as fitLayersOnBudget, measureLayerFit as measureOnBudget, prepareFitPicture, type FitInput, type FitLayersOptions, type FitOptions, type FitPicture } from "../layer-fit.js"

const W = 640
const H = 480
/** Where the element's 160×120 file is pasted in the picture. */
const PASTE = { left: 96, top: 250 }
/** The element's own opaque bounds inside its file (its shapes do not reach every edge). */
const INK = { x1: 1, y1: 1, x2: 158, y2: 116 }
/** Where the element sits in the picture. */
const HOME = { x1: PASTE.left + INK.x1, y1: PASTE.top + INK.y1, x2: PASTE.left + INK.x2, y2: PASTE.top + INK.y2 }
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 }

const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)

/** A scene with its own shapes: a sky, a floor, a window and a rug, none of them the element. */
const scene = () =>
  sharp(svg(W, H, `
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfd8e3"/><stop offset="1" stop-color="#f3efe6"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/>
    <rect y="360" width="${W}" height="120" fill="#9b7a52"/>
    <rect x="420" y="60" width="150" height="170" fill="#6f8fb0"/><rect x="490" y="60" width="8" height="170" fill="#eeeeee"/>
    <ellipse cx="470" cy="420" rx="120" ry="26" fill="#5c6b3d"/>
    <circle cx="80" cy="90" r="34" fill="#e8c96a"/>`)).png().toBuffer()

/** The element: a teapot-like shape of several colours on a clear ground, 160×120. */
const element = () =>
  sharp(svg(160, 120, `
    <ellipse cx="80" cy="70" rx="58" ry="46" fill="#c0182a"/>
    <rect x="52" y="14" width="56" height="18" rx="8" fill="#8e0f1d"/>
    <circle cx="80" cy="10" r="9" fill="#f2c230"/>
    <path d="M132 60 L158 36 L158 52 L138 78 Z" fill="#a01322"/>
    <circle cx="14" cy="68" r="13" fill="none" stroke="#a01322" stroke-width="7"/>
    <ellipse cx="62" cy="52" rx="14" ry="8" fill="#f6b8bf"/>
    <rect x="40" y="92" width="80" height="10" fill="#1f3a8a"/>`)).png().toBuffer()

async function picture(): Promise<Buffer> {
  return sharp(await scene()).composite([{ input: await element(), left: PASTE.left, top: PASTE.top }]).png().toBuffer()
}

/** The element at `scale` times its size, its top left at (left, top), on a clear canvas of the picture's size. */
async function layerOf(scale: number, left: number, top: number, el?: Buffer): Promise<Buffer> {
  const scaled = await sharp(el ?? (await element())).resize(Math.round(160 * scale), Math.round(120 * scale), { fit: "fill" }).png().toBuffer()
  return sharp({ create: { width: W, height: H, channels: 4, background: CLEAR } }).composite([{ input: scaled, left, top }]).png().toBuffer()
}

const TIMEOUT = scaledTimeout(30_000)
/**
 * A layer's budget is real time, and a slow host must not turn "placed" into
 * `budget`: every test but the ones about the budget gives a layer far more
 * than it needs.
 */
const ROOMY = scaledTimeout(60_000)
const measureLayerFit = (pic: FitPicture, layer: FitInput, opts: FitOptions = {}) => measureOnBudget(pic, layer, { budgetMs: ROOMY, ...opts })
const fitLayer = (pic: FitPicture, layer: FitInput, opts: FitOptions = {}) => fitLayerOnBudget(pic, layer, { budgetMs: ROOMY, ...opts })
const fitLayers = (loadPicture: () => Promise<FitInput>, layers: ReadonlyArray<() => Promise<FitInput>>, opts: FitLayersOptions = {}) =>
  fitLayersOnBudget(loadPicture, layers, { budgetMs: ROOMY, layerBudgetMs: ROOMY, ...opts })

describe("fitLayer: a layer returned scaled and moved is placed back on its element", () => {
  // [how many times its size the layer shows the element, where the layer shows it]
  const cases: ReadonlyArray<readonly [number, number, number]> = [
    [1.5, 300, 40],
    [2.4, 120, 60],
    [0.6, 500, 30],
    [0.4, 30, 20],
    [1.9, 20, 200],
  ]
  for (const [scale, left, top] of cases) {
    it(`shown ${scale}× at ${left},${top}: its box in the picture is the element's, within 3 pixels`, async () => {
      const pic = await prepareFitPicture(await picture())
      const m = await measureLayerFit(pic, await layerOf(scale, left, top))
      expect(m.fit.placed).toBe(true)
      const box = m.fit.box!
      for (const side of ["x1", "y1", "x2", "y2"] as const) expect(Math.abs(box[side] - HOME[side]), `${side} of ${JSON.stringify(box)}`).toBeLessThanOrEqual(3)
      // The bounds it maps from are the element's in the layer's own file.
      expect(Math.abs(m.fit.source!.x1 - (left + INK.x1 * scale))).toBeLessThanOrEqual(3)
      expect(Math.abs(m.fit.source!.y1 - (top + INK.y1 * scale))).toBeLessThanOrEqual(3)
      expect(Math.abs(m.fit.source!.x2 - (left + INK.x2 * scale))).toBeLessThanOrEqual(3)
      expect(Math.abs(m.fit.source!.y2 - (top + INK.y2 * scale))).toBeLessThanOrEqual(3)
      // The normalized boxes are the pixel ones as shares of 1000.
      expect(m.fit.boxNormalized!.x1).toBeCloseTo((box.x1 / W) * 1000, -1)
      expect(m.fit.boxNormalized!.y2).toBeCloseTo((box.y2 / H) * 1000, -1)
      // A close match, far better than the place it was returned at.
      expect(m.searched!).toBeLessThan(FIT_MAX_DIFFERENCE / 2)
      expect(m.own === undefined || m.own > FIT_MAX_DIFFERENCE).toBe(true)
      expect(m.fit.confidence).toBeGreaterThan(0.7)
      expect(layerFitDraw(m.fit)?.moved).toBe(true)
    }, TIMEOUT)
  }
})

describe("fitLayer: a layer already in place stays where it is", () => {
  it("the fit's box is the element's own bounds in the layer, and a merge draws the layer as it is", async () => {
    const pic = await prepareFitPicture(await picture())
    const m = await measureLayerFit(pic, await layerOf(1, PASTE.left, PASTE.top))
    expect(m.fit.placed).toBe(true)
    expect(m.fit.box).toEqual(m.fit.source)
    expect(m.fit.boxNormalized).toEqual(m.fit.sourceNormalized)
    expect(m.fit.confidence).toBeGreaterThan(0.9)
    expect(layerFitDraw(m.fit)?.moved).toBe(false)
  }, TIMEOUT)

  it("its own place wins a tie: a layer whose own place matches within the slack is never moved to a marginally better one", async () => {
    const pic = await prepareFitPicture(await picture())
    // The element a pixel off its place: its own place is still a close match.
    const m = await measureLayerFit(pic, await layerOf(1, PASTE.left + 1, PASTE.top))
    expect(m.own!).toBeLessThanOrEqual(m.searched! + FIT_IDENTITY_SLACK)
    expect(m.fit.placed).toBe(true)
    expect(m.fit.box).toEqual(m.fit.source)
  }, TIMEOUT)
})

describe("fitLayer: two elements alike", () => {
  /** The picture with the element twice: at its place, and again to the right at the same size. */
  const twins = async () => sharp(await scene()).composite([{ input: await element(), left: PASTE.left, top: PASTE.top }, { input: await element(), left: 400, top: 240 }]).png().toBuffer()

  it("a layer returned enlarged matches both alike: not placed, `ambiguous`", async () => {
    const pic = await prepareFitPicture(await twins())
    const m = await measureLayerFit(pic, await layerOf(1.5, 200, 20))
    expect(m.fit, JSON.stringify(m)).toMatchObject({ placed: false, reason: "ambiguous" })
    // Both are close matches: it is the second one that stops the placing, not a poor match.
    expect(m.searched!).toBeLessThan(FIT_MAX_DIFFERENCE / 2)
    expect(m.rival!).toBeLessThan(FIT_MAX_DIFFERENCE / 2)
    expect(m.fit.box).toBeUndefined()
  }, TIMEOUT)

  it("a layer returned in place stays on its own element, whichever of the two it is", async () => {
    const pic = await prepareFitPicture(await twins())
    for (const [left, top] of [[PASTE.left, PASTE.top], [400, 240]] as const) {
      const fit = await fitLayer(pic, await layerOf(1, left, top))
      expect(fit.placed).toBe(true)
      expect(fit.box).toEqual(fit.source)
      expect(Math.abs(fit.box!.x1 - (left + INK.x1))).toBeLessThanOrEqual(2)
    }
  }, TIMEOUT)

  it("one of the two clearly closer (the other is another colour): placed on the closer one", async () => {
    const other = await sharp(await element()).modulate({ hue: 120 }).png().toBuffer()
    const pic = await prepareFitPicture(await sharp(await scene()).composite([{ input: await element(), left: PASTE.left, top: PASTE.top }, { input: other, left: 400, top: 240 }]).png().toBuffer())
    const fit = await fitLayer(pic, await layerOf(1.5, 200, 20))
    expect(fit.placed).toBe(true)
    expect(Math.abs(fit.box!.x1 - HOME.x1)).toBeLessThanOrEqual(3)
  }, TIMEOUT)
})

describe("fitLayer: what it cannot place is flagged, never thrown", () => {
  it("an element that is not in the picture: not placed, `no-match`", async () => {
    const pic = await prepareFitPicture(await scene())
    const stranger = await sharp(svg(160, 120, `<rect width="160" height="120" fill="#ff00d4"/><rect x="0" y="0" width="80" height="60" fill="#00e5ff"/><rect x="80" y="60" width="80" height="60" fill="#111111"/>`)).png().toBuffer()
    const m = await measureLayerFit(pic, await layerOf(1.3, 200, 100, stranger))
    expect(m.fit).toMatchObject({ placed: false, reason: "no-match" })
    expect(m.fit.box).toBeUndefined()
    expect(m.searched!).toBeGreaterThan(FIT_MAX_DIFFERENCE)
    expect(layerFitDraw(m.fit)).toBeNull()
  }, TIMEOUT)

  it("a plain patch on a plain wall, returned moved: it matches many places alike, so `ambiguous`", async () => {
    const wall = await sharp({ create: { width: W, height: H, channels: 3, background: "#d8d8d8" } }).png().toBuffer()
    const patch = await sharp({ create: { width: 160, height: 120, channels: 4, background: "#d8d8d8" } }).png().toBuffer()
    const pic = await prepareFitPicture(wall)
    // In place, its own place wins and it is left alone.
    expect((await fitLayer(pic, await layerOf(1, 200, 150, patch))).placed).toBe(true)
    // On a wall with one dark corner under where the layer shows it, its own place no longer matches: nothing says which place is its.
    const marked = await sharp(wall).composite([{ input: await sharp({ create: { width: 200, height: 160, channels: 3, background: "#202020" } }).png().toBuffer(), left: 380, top: 280 }]).png().toBuffer()
    const fit = await fitLayer(await prepareFitPicture(marked), await layerOf(1, 400, 300, patch))
    expect(fit).toMatchObject({ placed: false, reason: "ambiguous" })
  }, TIMEOUT)

  it("a layer with no opaque pixels: `empty`", async () => {
    const pic = await prepareFitPicture(await picture())
    const clear = await sharp({ create: { width: W, height: H, channels: 4, background: CLEAR } }).png().toBuffer()
    expect(await fitLayer(pic, clear)).toEqual({ placed: false, confidence: 0, reason: "empty" })
  })

  it("bytes that are no picture: `error`", async () => {
    const pic = await prepareFitPicture(await picture())
    expect(await fitLayer(pic, Buffer.from("not a picture"))).toEqual({ placed: false, confidence: 0, reason: "error" })
  })

  it("out of time: `budget`, and nothing is thrown", async () => {
    const pic = await prepareFitPicture(await picture())
    const layer = await layerOf(1.5, 300, 40)
    expect(await fitLayerOnBudget(pic, layer, { deadlineAt: Date.now() - 1 })).toEqual({ placed: false, confidence: 0, reason: "budget" })
    // A budget of its own, too small for any search: the same answer, whatever the host's speed.
    expect(await fitLayerOnBudget(pic, layer, { budgetMs: -1 })).toEqual({ placed: false, confidence: 0, reason: "budget" })
    expect(await fitLayerOnBudget(pic, layer, { budgetMs: 1 })).toEqual({ placed: false, confidence: 0, reason: "budget" })
  }, TIMEOUT)

  it("a layer whose shape is not the picture's: `shape`, whatever is on it", async () => {
    const pic = await prepareFitPicture(await picture())
    const square = await sharp(await layerOf(1, PASTE.left, PASTE.top)).resize(480, 480, { fit: "fill" }).png().toBuffer()
    expect(await fitLayer(pic, square)).toEqual({ placed: false, confidence: 0, reason: "shape" })
    // The same shape at another size is the same scene: placed, its boxes as shares of each file.
    const half = await sharp(await layerOf(1, PASTE.left, PASTE.top)).resize(W / 2, H / 2, { fit: "fill" }).png().toBuffer()
    const fit = await fitLayer(pic, half)
    expect(fit.placed).toBe(true)
    expect(Math.abs(fit.box!.x1 - HOME.x1)).toBeLessThanOrEqual(3)
    expect(Math.abs(fit.source!.x1 - HOME.x1 / 2)).toBeLessThanOrEqual(2)
    expect(fit.sourceNormalized!.x1).toBeCloseTo(fit.boxNormalized!.x1, 0)
  }, TIMEOUT)
})

describe("fitLayers: one job's layers, under one deadline", () => {
  it("the element's opaque bounds in its file are the ones this suite measures against", async () => {
    const { data, info } = await sharp(await element()).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const ink = { x1: info.width, y1: info.height, x2: 0, y2: 0 }
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3]! <= 32) continue
      ink.x1 = Math.min(ink.x1, x); ink.y1 = Math.min(ink.y1, y); ink.x2 = Math.max(ink.x2, x + 1); ink.y2 = Math.max(ink.y2, y + 1)
    }
    for (const side of ["x1", "y1", "x2", "y2"] as const) expect(Math.abs(ink[side] - INK[side]), side).toBeLessThanOrEqual(1)
  })

  it("answers one fit per layer, in order, and tells the caller when each layer is done", async () => {
    const done: number[] = []
    const fits = await fitLayers(picture, [() => layerOf(1.5, 300, 40), () => layerOf(1, PASTE.left, PASTE.top)], { onLayerDone: (i) => void done.push(i) })
    expect(fits.map((f) => f.placed)).toEqual([true, true])
    expect(Math.abs(fits[0]!.box!.x1 - HOME.x1)).toBeLessThanOrEqual(3)
    expect(done).toEqual([0, 1])
  }, TIMEOUT)

  it("a picture that cannot be read flags every layer; a layer that cannot be loaded flags that layer", async () => {
    expect(await fitLayers(async () => { throw new Error("gone") }, [() => layerOf(1, 0, 0), () => layerOf(1, 0, 0)])).toEqual([
      { placed: false, confidence: 0, reason: "error" },
      { placed: false, confidence: 0, reason: "error" },
    ])
    const fits = await fitLayers(picture, [async () => { throw new Error("gone") }, () => layerOf(1, PASTE.left, PASTE.top)], { onLayerDone: () => { throw new Error("tidy failed") } })
    expect(fits[0]).toEqual({ placed: false, confidence: 0, reason: "error" })
    expect(fits[1]!.placed).toBe(true)
  }, TIMEOUT)

  it("no time left: every layer is flagged `budget` without being loaded", async () => {
    let loaded = 0
    const fits = await fitLayers(picture, [async () => { loaded++; return layerOf(1, 0, 0) }, async () => { loaded++; return layerOf(1, 0, 0) }], { budgetMs: -1 })
    expect(fits).toEqual([{ placed: false, confidence: 0, reason: "budget" }, { placed: false, confidence: 0, reason: "budget" }])
    expect(loaded).toBe(0)
  })
})

describe("fitConfidence", () => {
  it("1 for the same pixels, 0.5 at the most a match may differ, 0 from twice that", () => {
    expect(fitConfidence(0)).toBe(1)
    expect(fitConfidence(FIT_MAX_DIFFERENCE)).toBe(0.5)
    expect(fitConfidence(FIT_MAX_DIFFERENCE * 2)).toBe(0)
    expect(fitConfidence(1)).toBe(0)
    expect(fitConfidence(Number.POSITIVE_INFINITY)).toBe(0)
  })
})
