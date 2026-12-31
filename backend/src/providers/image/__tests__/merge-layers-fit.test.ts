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

describe("an edit's part of a layer's file, drawn (decided 2026-12-31)", () => {
  const URL = "https://media.test/layer.png"
  const YELLOW: Rgba = { r: 255, g: 255, b: 0, alpha: 1 }
  /** A request planned, boxed and drawn the way a run draws it, every layer read from `file`. */
  const drawRequest = async (base: Buffer, file: Buffer, request: Parameters<typeof layerMergePlan>[0]): Promise<Buffer> => {
    const plan = layerMergePlan(request)
    if (!("layers" in plan)) throw new Error(`refused: ${plan.problem.code}`)
    const size = await sharp(base).metadata()
    const { placed } = boxLayers(plan.layers, { w: size.width!, h: size.height! }, { w: size.width!, h: size.height! })
    const boxed: BoxedLayer[] = placed.map((p) => ({
      load: async () => file,
      box: p.box,
      position: p.layer.position,
      ...(p.layer.sourceNormalized ? { sourceNormalized: p.layer.sourceNormalized } : {}),
      ...(p.layer.rotation ? { rotation: p.layer.rotation } : {}),
    }))
    return renderBoxedLayers(base, boxed, plan.backgroundHidden ? { backgroundHidden: true } : {})
  }
  const raw = async (png: Buffer) => sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })

  /** A 200×200 clear file: a red square in its top right (120..180 × 20..80), and a green one, the rest of the file, in its bottom left. */
  const cornerFile = async () =>
    sharp(await solid(200, 200, CLEAR))
      .composite([{ input: await solid(60, 60, RED), left: 120, top: 20 }, { input: await solid(40, 40, GREEN), left: 10, top: 130 }])
      .png()
      .toBuffer()
  const SQUARE = { x1: 600, y1: 100, x2: 900, y2: 400 }

  it("the part fills the box, and nothing else of the file is drawn", async () => {
    const base = await solid(100, 100, BLUE)
    const out = await drawRequest(base, await cornerFile(), { layerData: [{ url: URL }], edit: { layers: [{ key: 1, box: { x1: 250, y1: 250, x2: 750, y2: 750 }, part: SQUARE }] } })
    const { data, info } = await raw(out)
    expect([info.width, info.height]).toEqual([100, 100])
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 100; x++) {
        const at = (y * 100 + x) * 4
        const inBox = x >= 25 && x < 75 && y >= 25 && y < 75
        expect([data[at], data[at + 1], data[at + 2]], `${x},${y}`).toEqual(inBox ? [255, 0, 0] : [0, 0, 255])
      }
    }
  })

  it("turned, the part turns about its box's centre: the box's left end goes to the top", async () => {
    const base = await solid(100, 100, BLUE)
    // A 400×400 clear file whose top right holds a 200×100 strip, its left half red and its right half yellow; a green square elsewhere.
    const strip = await sharp(await solid(200, 100, RED)).composite([{ input: await solid(100, 100, YELLOW), left: 100, top: 0 }]).png().toBuffer()
    const file = await sharp(await solid(400, 400, CLEAR)).composite([{ input: strip, left: 200, top: 0 }, { input: await solid(80, 80, GREEN), left: 20, top: 300 }]).png().toBuffer()
    const edit = { layers: [{ key: 1, box: { x1: 300, y1: 400, x2: 700, y2: 600 }, part: { x1: 500, y1: 0, x2: 1000, y2: 250 }, rotation: 90 }] }
    const out = await drawRequest(base, file, { layerData: [{ url: URL }], edit })
    // The box is 40×20 at 30,40; turned a quarter clockwise it holds 20×40 at 40,30.
    expect(await pixel(out, 50, 35)).toEqual([255, 0, 0])
    expect(await pixel(out, 50, 65)).toEqual([255, 255, 0])
    expect(await pixel(out, 33, 50)).toEqual([0, 0, 255])
    expect(await pixel(out, 67, 50)).toEqual([0, 0, 255])
    const { data } = await raw(out)
    let green = 0
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 100 && data[i + 1]! > 200 && data[i + 2]! < 100) green++
    expect(green).toBe(0)
  })

  it("a request with no part draws the same bytes as one whose part is the whole file, and as the layer handed over with no part at all", async () => {
    const base = await solid(100, 100, BLUE)
    const file = await cornerFile()
    const box = { x1: 100, y1: 200, x2: 800, y2: 900 }
    const without = await drawRequest(base, file, { layerData: [{ url: URL }], edit: { layers: [{ key: 1, box, rotation: 20 }] } })
    const whole = await drawRequest(base, file, { layerData: [{ url: URL }], edit: { layers: [{ key: 1, box, part: { x1: 0, y1: 0, x2: 1000, y2: 1000 }, rotation: 20 }] } })
    const direct = await renderBoxedLayers(base, [{ load: async () => file, box: { left: 10, top: 20, width: 70, height: 70 }, position: 1, rotation: 20 }])
    expect(whole.equals(without)).toBe(true)
    expect(direct.equals(without)).toBe(true)
  })

  it("a whole-file box and the matching part with the element's own box draw the same picture, within a pixel", async () => {
    const W = 400
    const H = 300
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="180" height="144"><ellipse cx="90" cy="80" rx="88" ry="62" fill="#c0182a"/><rect x="50" y="2" width="80" height="24" fill="#1f3a8a"/></svg>`)
    // The element in a whole clear canvas, at 200..380 × 20..164 of it.
    const file = await sharp(await solid(W, H, CLEAR)).composite([{ input: await sharp(svg).png().toBuffer(), left: 200, top: 20 }]).png().toBuffer()
    const base = await solid(W, H, BLUE)
    // The whole file drawn at 1.2 × 0.9 of the picture, from -300,0.
    const fileBox = { x1: -300, y1: 0, x2: 900, y2: 900 }
    const part = { x1: 500, y1: (20 / H) * 1000, x2: 950, y2: (164 / H) * 1000 }
    const ownBox = { x1: -300 + part.x1 * 1.2, y1: part.y1 * 0.9, x2: -300 + part.x2 * 1.2, y2: part.y2 * 0.9 }
    const request = (layer: object) => ({ layerData: [{ url: URL }], edit: { backgroundHidden: true, layers: [{ key: 1, ...layer }] } })
    const a = await raw(await drawRequest(base, file, request({ box: fileBox })))
    const b = await raw(await drawRequest(base, file, request({ box: ownBox, part })))
    const bounds = (data: Buffer): number[] => {
      let x1 = W, y1 = H, x2 = -1, y2 = -1
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3]! > 127) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y) }
      return [x1, y1, x2, y2]
    }
    const ba = bounds(a.data)
    const bb = bounds(b.data)
    expect(ba[2]! - ba[0]!).toBeGreaterThan(200)
    for (let i = 0; i < 4; i++) expect(Math.abs(ba[i]! - bb[i]!), `side ${i}: ${ba} against ${bb}`).toBeLessThanOrEqual(1)
    // And the same picture inside: only the pixels along an edge may differ.
    let differing = 0
    for (let i = 0; i < a.data.length; i += 4) {
      const d = Math.abs(a.data[i]! - b.data[i]!) + Math.abs(a.data[i + 1]! - b.data[i + 1]!) + Math.abs(a.data[i + 2]! - b.data[i + 2]!) + Math.abs(a.data[i + 3]! - b.data[i + 3]!)
      if (d > 64) differing++
    }
    expect(differing / (W * H)).toBeLessThan(0.02)
  })

  it("a part too small to be a pixel of a small file draws the nearest pixel, never nothing", async () => {
    const base = await solid(20, 20, BLUE)
    // A 4×4 file, red but for its last pixel, which is green.
    const file = await sharp(await solid(4, 4, RED)).composite([{ input: await solid(1, 1, GREEN), left: 3, top: 3 }]).png().toBuffer()
    const out = await drawRequest(base, file, { layerData: [{ url: URL }], edit: { layers: [{ key: 1, box: { x1: 0, y1: 0, x2: 500, y2: 500 }, part: { x1: 999, y1: 999, x2: 1000, y2: 1000 } }] } })
    expect(await pixel(out, 5, 5)).toEqual([0, 255, 0])
    expect(await pixel(out, 15, 15)).toEqual([0, 0, 255])
  })
})
