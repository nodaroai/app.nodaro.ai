/**
 * Merge Layers' compositing of a fitted layer, on real pixels: the part of the
 * layer's file its plan names is cut out and drawn into its box; a layer with
 * no part named is drawn whole, as before. And the whole way: a layer returned
 * enlarged and moved, fitted, planned and drawn, lands back on its element.
 */
// @test-reads-none builds every picture it reads in memory
import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { layerMergePlan } from "@nodaro/render-rules"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { fitLayer, prepareFitPicture } from "../layer-fit.js"
import { boxLayers, renderBoxedLayers, type BoxedLayer } from "../merge-layers.js"

type Rgba = { r: number; g: number; b: number; alpha: number }
const RED: Rgba = { r: 255, g: 0, b: 0, alpha: 1 }
const GREEN: Rgba = { r: 0, g: 255, b: 0, alpha: 1 }
const BLUE: Rgba = { r: 0, g: 0, b: 255, alpha: 1 }
const CLEAR: Rgba = { r: 0, g: 0, b: 0, alpha: 0 }
const solid = (width: number, height: number, background: Rgba) => sharp({ create: { width, height, channels: 4, background } }).png().toBuffer()

async function pixel(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (y * info.width + x) * info.channels
  return [...data.subarray(at, at + 3)]
}

/** A 200×100 file: its left half red, its right half green. */
const halves = async () => sharp(await solid(200, 100, RED)).composite([{ input: await solid(100, 100, GREEN), left: 100, top: 0 }]).png().toBuffer()

describe("renderBoxedLayers draws the part of the file a fitted layer names", () => {
  it("only that part, stretched to the layer's box", async () => {
    const base = await solid(100, 100, BLUE)
    const file = await halves()
    // The right half of the file (the green one) into the base's top left quarter.
    const out = await renderBoxedLayers(base, [{ load: async () => file, box: { left: 0, top: 0, width: 50, height: 50 }, position: 1, sourceNormalized: { x1: 500, y1: 0, x2: 1000, y2: 1000 } }])
    expect(await pixel(out, 5, 5)).toEqual([0, 255, 0])
    expect(await pixel(out, 45, 45)).toEqual([0, 255, 0])
    expect(await pixel(out, 55, 5)).toEqual([0, 0, 255])
    expect(await pixel(out, 5, 55)).toEqual([0, 0, 255])
  })

  it("with no part named, the whole file, as before", async () => {
    const base = await solid(100, 100, BLUE)
    const file = await halves()
    const out = await renderBoxedLayers(base, [{ load: async () => file, box: { left: 0, top: 0, width: 50, height: 50 }, position: 1 }])
    expect(await pixel(out, 5, 5)).toEqual([255, 0, 0])
    expect(await pixel(out, 45, 45)).toEqual([0, 255, 0])
  })

  it("the part is measured on the file as it is seen: a file turned by its EXIF orientation is turned first", async () => {
    const base = await solid(100, 100, BLUE)
    // Stored 100 wide by 200 tall, top half red and bottom half green; orientation 6 shows it 200 wide by 100 tall, turned a quarter clockwise: the green half on the left.
    const stored = await sharp(await solid(100, 200, RED)).composite([{ input: await solid(100, 100, GREEN), left: 0, top: 100 }]).jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).withMetadata({ orientation: 6 }).toBuffer()
    const seen = await sharp(stored).rotate().raw().toBuffer({ resolveWithObject: true })
    expect([seen.info.width, seen.info.height]).toEqual([200, 100])
    const leftIsGreen = seen.data[1]! > 200
    const out = await renderBoxedLayers(base, [{ load: async () => stored, box: { left: 0, top: 0, width: 50, height: 50 }, position: 1, sourceNormalized: { x1: 0, y1: 0, x2: 500, y2: 1000 } }])
    const [r, g] = await pixel(out, 25, 25)
    // The left half of the picture as it is seen, whichever colour that is.
    expect(leftIsGreen ? g! > 200 && r! < 60 : r! > 200 && g! < 60).toBe(true)
    expect(await pixel(out, 75, 25)).toEqual([0, 0, 255])
  })

  it("a file that cannot be read names its layer, fitted or not", async () => {
    const base = await solid(100, 100, BLUE)
    await expect(renderBoxedLayers(base, [{ load: async () => Buffer.from("no picture"), box: { left: 0, top: 0, width: 50, height: 50 }, position: 4, sourceNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 } }])).rejects.toThrow(/layer 4 could not be read/)
  })
})

describe("a layer returned enlarged and moved goes back on its element", () => {
  it("fitted, planned and drawn: the merge is the picture again, where stacking the layer as returned is not", async () => {
    const W = 400
    const H = 300
    const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)
    const background = await sharp(svg(W, H, `<rect width="${W}" height="${H}" fill="#dfe6ee"/><rect y="220" width="${W}" height="80" fill="#9b7a52"/><rect x="290" y="30" width="80" height="110" fill="#6f8fb0"/>`)).png().toBuffer()
    const element = await sharp(svg(100, 80, `<ellipse cx="50" cy="44" rx="46" ry="34" fill="#c0182a"/><rect x="30" y="4" width="40" height="12" fill="#8e0f1d"/><circle cx="34" cy="36" r="8" fill="#f6b8bf"/><rect x="20" y="62" width="60" height="8" fill="#1f3a8a"/>`)).png().toBuffer()
    const picture = await sharp(background).composite([{ input: element, left: 60, top: 150 }]).png().toBuffer()
    // The layer as a whole-canvas model returns it: the element 1.8 times its size, elsewhere on a clear canvas.
    const layer = await sharp(await solid(W, H, CLEAR)).composite([{ input: await sharp(element).resize(180, 144, { fit: "fill" }).png().toBuffer(), left: 200, top: 20 }]).png().toBuffer()

    const fit = await fitLayer(await prepareFitPicture(picture), layer)
    expect(fit.placed).toBe(true)

    const draw = async (layerData: unknown): Promise<Buffer> => {
      const plan = layerMergePlan({ layerData })
      if (!("layers" in plan)) throw new Error("no plan")
      const { placed } = boxLayers(plan.layers, { w: W, h: H }, { w: W, h: H })
      const boxed: BoxedLayer[] = placed.map((p) => ({ load: async () => layer, box: p.box, position: p.layer.position, ...(p.layer.sourceNormalized ? { sourceNormalized: p.layer.sourceNormalized } : {}) }))
      return renderBoxedLayers(background, boxed)
    }
    /** The mean absolute difference from the picture, 0 to 255. */
    const differenceFromPicture = async (png: Buffer): Promise<number> => {
      const a = await sharp(png).removeAlpha().raw().toBuffer()
      const b = await sharp(picture).removeAlpha().raw().toBuffer()
      let sum = 0
      for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!)
      return sum / a.length
    }
    const entry = { url: "https://media.test/layer.png", zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 1000, y2: 1000 } }
    const fitted = await differenceFromPicture(await draw([{ ...entry, fit }]))
    const asReturned = await differenceFromPicture(await draw([entry]))
    expect(fitted).toBeLessThan(1.5)
    expect(asReturned).toBeGreaterThan(10)
    // The element's own red is back where the picture has it.
    const merged = await draw([{ ...entry, fit }])
    expect(await pixel(merged, 110, 205)).toEqual(await pixel(picture, 110, 205))
  }, scaledTimeout(20_000))
})
