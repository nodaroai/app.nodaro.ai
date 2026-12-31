/**
 * Merge Layers' compositing, on real pixels: each layer scaled to its box and
 * drawn on the base in the order given, cropped at the base's edge, the result
 * the base's own size.
 */
// @test-reads-none reads only the files it writes into its own temp dir
import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { boxLayers, renderBoxedLayers, writeMerged } from "../merge-layers.js"
import { OVERLAY_MAX_LAYER_EDGE } from "../overlay-contract.js"

type Rgba = { r: number; g: number; b: number; alpha: number }
const RED: Rgba = { r: 255, g: 0, b: 0, alpha: 1 }
const GREEN: Rgba = { r: 0, g: 255, b: 0, alpha: 1 }
const BLUE: Rgba = { r: 0, g: 0, b: 255, alpha: 1 }
const CLEAR: Rgba = { r: 0, g: 0, b: 0, alpha: 0 }

const solid = (width: number, height: number, background: Rgba, format: "png" | "jpeg" = "png") =>
  sharp({ create: { width, height, channels: 4, background } })[format]().toBuffer()

async function pixel(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (y * info.width + x) * info.channels
  return [...data.subarray(at, at + 3)]
}

describe("renderBoxedLayers", () => {
  it("scales a layer to its box, whatever the layer file's own size, and keeps the base's size", async () => {
    const base = await solid(200, 100, BLUE)
    // A 10×40 file into a 100×50 box: stretched to the box, not fitted inside it.
    const out = await renderBoxedLayers(base, [{ load: async () => solid(10, 40, RED), box: { left: 50, top: 25, width: 100, height: 50 }, position: 1 }])
    const meta = await sharp(out).metadata()
    expect([meta.width, meta.height]).toEqual([200, 100])
    expect(await pixel(out, 55, 30)).toEqual([255, 0, 0])
    expect(await pixel(out, 145, 70)).toEqual([255, 0, 0])
    expect(await pixel(out, 45, 30)).toEqual([0, 0, 255])
    expect(await pixel(out, 155, 80)).toEqual([0, 0, 255])
  })

  it("draws in the order given: a later layer covers an earlier one", async () => {
    const base = await solid(100, 100, BLUE)
    const box = { left: 0, top: 0, width: 100, height: 100 }
    const out = await renderBoxedLayers(base, [
      { load: async () => solid(20, 20, RED), box, position: 2 },
      { load: async () => solid(20, 20, GREEN), box: { left: 0, top: 0, width: 50, height: 100 }, position: 1 },
    ])
    expect(await pixel(out, 10, 50)).toEqual([0, 255, 0])
    expect(await pixel(out, 90, 50)).toEqual([255, 0, 0])
  })

  it("a full-picture layer keeps its transparency: the base shows through it", async () => {
    const base = await solid(100, 100, BLUE, "jpeg")
    // Transparent, with an opaque red square in its middle: an element in place on a whole-picture layer.
    const layer = await sharp({ create: { width: 100, height: 100, channels: 4, background: CLEAR } })
      .composite([{ input: await solid(20, 20, RED), left: 40, top: 40 }])
      .png()
      .toBuffer()
    const out = await renderBoxedLayers(base, [{ load: async () => layer, box: { left: 0, top: 0, width: 100, height: 100 }, position: 1 }])
    expect(await pixel(out, 50, 50)).toEqual([255, 0, 0])
    const corner = await pixel(out, 5, 5)
    expect(corner[2]).toBeGreaterThan(240)
    expect(corner[0]).toBeLessThan(15)
  })

  it("crops a layer that reaches outside the base", async () => {
    const base = await solid(100, 100, BLUE)
    const out = await renderBoxedLayers(base, [{ load: async () => solid(10, 10, RED), box: { left: -50, top: 60, width: 100, height: 100 }, position: 1 }])
    const meta = await sharp(out).metadata()
    expect([meta.width, meta.height]).toEqual([100, 100])
    expect(await pixel(out, 10, 90)).toEqual([255, 0, 0])
    expect(await pixel(out, 60, 90)).toEqual([0, 0, 255])
    expect(await pixel(out, 10, 50)).toEqual([0, 0, 255])
  })

  it("a layer that is not a picture fails, naming its place in the list and no link", async () => {
    const base = await solid(50, 50, BLUE)
    await expect(
      renderBoxedLayers(base, [
        { load: async () => solid(5, 5, RED), box: { left: 0, top: 0, width: 10, height: 10 }, position: 1 },
        { load: async () => Buffer.from("<html>not found</html>"), box: { left: 0, top: 0, width: 10, height: 10 }, position: 7 },
      ]),
    ).rejects.toThrow(/^Merge Layers: layer 7 could not be read as a picture/)
  })
})

describe("renderBoxedLayers reads one layer at a time", () => {
  it("a layer's file is asked for only when it is drawn, each after the one before it was scaled", async () => {
    const base = await solid(40, 40, BLUE)
    const order: string[] = []
    const box = { left: 0, top: 0, width: 10, height: 10 }
    let open = 0
    const layer = (position: number) => ({
      load: async () => {
        // No other layer's file is being read while this one is.
        expect(open).toBe(0)
        open++
        order.push(`read ${position}`)
        const bytes = await solid(4, 4, RED)
        open--
        return bytes
      },
      box,
      position,
    })
    await renderBoxedLayers(base, [layer(1), layer(2), layer(3)])
    expect(order).toEqual(["read 1", "read 2", "read 3"])
  })

  it("a layer with no part on the base is never read", async () => {
    const base = await solid(40, 40, BLUE)
    let read = 0
    await renderBoxedLayers(base, [{ load: async () => { read++; return solid(4, 4, RED) }, box: { left: 100, top: 0, width: 10, height: 10 }, position: 1 }])
    expect(read).toBe(0)
  })
})

describe("writeMerged", () => {
  it("JPEG has no transparency: what is still clear is filled white, never black; PNG keeps it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "merge-layers-write-"))
    try {
      // A clear picture with an opaque red square in its middle.
      const png = await sharp({ create: { width: 60, height: 60, channels: 4, background: CLEAR } })
        .composite([{ input: await solid(20, 20, RED), left: 20, top: 20 }])
        .png()
        .toBuffer()
      await writeMerged(png, "jpeg", join(dir, "out.jpg"))
      const jpeg = await readFile(join(dir, "out.jpg"))
      expect((await sharp(jpeg).metadata()).format).toBe("jpeg")
      for (const v of await pixel(jpeg, 3, 3)) expect(v).toBeGreaterThan(245)
      const middle = await pixel(jpeg, 30, 30)
      expect(middle[0]).toBeGreaterThan(240)
      expect(middle[1]).toBeLessThan(20)

      await writeMerged(png, "png", join(dir, "out.png"))
      const kept = await sharp(await readFile(join(dir, "out.png"))).ensureAlpha().raw().toBuffer()
      expect(kept[3]).toBe(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe("boxLayers", () => {
  const base = { w: 1000, h: 500 }

  it("places every layer on the base and lists the ones with no part on it", () => {
    const { placed, skipped } = boxLayers(
      [
        { url: "a", position: 1, zIndex: 1 },
        { url: "b", position: 2, zIndex: 2, boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 } },
        { url: "c", position: 3, zIndex: 3, box: { x1: 5000, y1: 0, x2: 5100, y2: 100 } },
      ],
      base,
      base,
    )
    expect(placed.map((p) => [p.layer.position, p.box])).toEqual([
      [1, { left: 0, top: 0, width: 1000, height: 500 }],
      [2, { left: 0, top: 0, width: 500, height: 250 }],
    ])
    expect(skipped).toEqual([3])
  })

  it("reads a pixel box on the size the base was sent at, when the base was scaled since", () => {
    const { placed } = boxLayers([{ url: "a", position: 1, zIndex: 1, box: { x1: 200, y1: 100, x2: 400, y2: 300 } }], base, { w: 2000, h: 1000 })
    expect(placed[0]!.box).toEqual({ left: 100, top: 50, width: 100, height: 100 })
  })

  it("refuses a box larger than a layer may be, naming the layer", () => {
    const edge = OVERLAY_MAX_LAYER_EDGE + 1
    expect(() => boxLayers([{ url: "a", position: 4, zIndex: 1, box: { x1: 0, y1: 0, x2: edge, y2: 10 } }], base, base)).toThrow(/layer 4's box/)
  })

  it("refuses layers that add up to more than one job may draw", () => {
    const big = { w: 8000, h: 8000 }
    const layers = Array.from({ length: 7 }, (_, i) => ({ url: `l${i}`, position: i + 1, zIndex: i + 1 }))
    expect(() => boxLayers(layers, big, big)).toThrow(/add up to more than 400 megapixels/)
    expect(boxLayers(layers.slice(0, 6), big, big).placed).toHaveLength(6)
  })
})

describe("renderBoxedLayers: an edit's turn and hidden base (decided 2026-12-30)", () => {
  async function rgba(png: Buffer, x: number, y: number): Promise<number[]> {
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (y * info.width + x) * info.channels
    return [...data.subarray(at, at + 4)]
  }

  it("a quarter turn clockwise turns the layer about its box's centre, after it is scaled to the box", async () => {
    const base = await solid(200, 200, BLUE)
    // Left half red, right half green, scaled to a 100×40 box centred on (100, 100).
    const file = await sharp({ create: { width: 20, height: 10, channels: 4, background: RED } })
      .composite([{ input: await solid(10, 10, GREEN), left: 10, top: 0 }])
      .png()
      .toBuffer()
    const out = await renderBoxedLayers(base, [{ load: async () => file, box: { left: 50, top: 80, width: 100, height: 40 }, position: 1, rotation: 90 }])
    // Turned, it is 40 wide and 100 tall about the same centre: x 80 to 120, y 50 to 150.
    expect(await pixel(out, 100, 60)).toEqual([255, 0, 0]) // what was the left end is now at the top
    expect(await pixel(out, 100, 140)).toEqual([0, 255, 0]) // what was the right end is now at the bottom
    expect(await pixel(out, 60, 100)).toEqual([0, 0, 255]) // where the box's left end was: the base again
    expect(await pixel(out, 140, 100)).toEqual([0, 0, 255])
    expect(await pixel(out, 100, 45)).toEqual([0, 0, 255])
    expect(await pixel(out, 100, 155)).toEqual([0, 0, 255])
  })

  it("a quarter turn anticlockwise sends the left end to the bottom", async () => {
    const base = await solid(200, 200, BLUE)
    const file = await sharp({ create: { width: 20, height: 10, channels: 4, background: RED } })
      .composite([{ input: await solid(10, 10, GREEN), left: 10, top: 0 }])
      .png()
      .toBuffer()
    const out = await renderBoxedLayers(base, [{ load: async () => file, box: { left: 50, top: 80, width: 100, height: 40 }, position: 1, rotation: -90 }])
    expect(await pixel(out, 100, 140)).toEqual([255, 0, 0])
    expect(await pixel(out, 100, 60)).toEqual([0, 255, 0])
  })

  it("a turn by 45 degrees keeps the centre, leaves the corners of its rectangle clear, and is cropped at the picture's edge", async () => {
    const base = await solid(200, 200, BLUE)
    const out = await renderBoxedLayers(base, [{ load: async () => solid(10, 10, RED), box: { left: -50, top: 50, width: 100, height: 100 }, position: 1, rotation: 45 }])
    const meta = await sharp(out).metadata()
    expect([meta.width, meta.height]).toEqual([200, 200])
    // The square's centre is the picture's left edge, half way down: a diamond reaching x = 70.
    expect(await pixel(out, 2, 100)).toEqual([255, 0, 0])
    expect(await pixel(out, 60, 100)).toEqual([255, 0, 0])
    expect(await pixel(out, 80, 100)).toEqual([0, 0, 255])
    // Inside the unturned box, but outside the diamond: the base shows.
    expect(await pixel(out, 45, 55)).toEqual([0, 0, 255])
    expect(await pixel(out, 45, 145)).toEqual([0, 0, 255])
  })

  it("a turned layer with no part on the picture is left out, not an error", async () => {
    const base = await solid(100, 100, BLUE)
    const out = await renderBoxedLayers(base, [{ load: async () => solid(10, 10, RED), box: { left: 300, top: 300, width: 40, height: 40 }, position: 1, rotation: 30 }])
    expect(await pixel(out, 99, 99)).toEqual([0, 0, 255])
  })

  it("with the base hidden the picture keeps the base's size and is clear wherever no layer is drawn", async () => {
    const base = await solid(120, 80, BLUE)
    const out = await renderBoxedLayers(base, [{ load: async () => solid(10, 10, RED), box: { left: 20, top: 20, width: 40, height: 40 }, position: 1 }], { backgroundHidden: true })
    const meta = await sharp(out).metadata()
    expect([meta.width, meta.height, meta.format, meta.hasAlpha]).toEqual([120, 80, "png", true])
    expect(await rgba(out, 30, 30)).toEqual([255, 0, 0, 255])
    expect(await rgba(out, 5, 5)).toEqual([0, 0, 0, 0])
    expect(await rgba(out, 100, 70)).toEqual([0, 0, 0, 0])
  })

  it("with the base hidden a layer's own transparency stays transparent", async () => {
    const base = await solid(100, 100, BLUE)
    const layer = await sharp({ create: { width: 100, height: 100, channels: 4, background: CLEAR } })
      .composite([{ input: await solid(20, 20, GREEN), left: 40, top: 40 }])
      .png()
      .toBuffer()
    const out = await renderBoxedLayers(base, [{ load: async () => layer, box: { left: 0, top: 0, width: 100, height: 100 }, position: 1 }], { backgroundHidden: true })
    expect(await rgba(out, 50, 50)).toEqual([0, 255, 0, 255])
    expect(await rgba(out, 10, 10)).toEqual([0, 0, 0, 0])
  })

  it("without either, the picture is what it was: the base under the layers", async () => {
    const base = await solid(100, 100, BLUE)
    const layers = [{ load: async () => solid(10, 10, RED), box: { left: 10, top: 10, width: 30, height: 30 }, position: 1 }]
    expect((await renderBoxedLayers(base, layers)).equals(await renderBoxedLayers(base, layers, {}))).toBe(true)
    expect(await rgba(await renderBoxedLayers(base, layers), 90, 90)).toEqual([0, 0, 255, 255])
  })
})

describe("boxLayers: a turned layer", () => {
  it("is scaled to its own box, and measured by the rectangle that holds it once turned", () => {
    const layer = { url: "https://media.test/a.png", position: 1, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 }, rotation: 45 }
    const { placed, skipped } = boxLayers([layer], { w: 1000, h: 1000 }, { w: 1000, h: 1000 })
    expect(skipped).toEqual([])
    expect(placed[0]!.box).toEqual({ left: 0, top: 0, width: 500, height: 500 })
    // 8192 is the longest side a layer may have: a square of 5800 fits, but turned 45 degrees it needs 8203.
    const big = { url: "https://media.test/a.png", position: 2, zIndex: 1, box: { x1: 0, y1: 0, x2: 5800, y2: 5800 } }
    expect(() => boxLayers([big], { w: 8000, h: 8000 }, { w: 8000, h: 8000 })).not.toThrow()
    expect(() => boxLayers([{ ...big, rotation: 45 }], { w: 8000, h: 8000 }, { w: 8000, h: 8000 })).toThrow(/layer 2's box, turned, takes 8203×8203/)
  })

  it("holds the box itself to the longest side too: a long thin box is refused turned as it is refused unturned, never scaled to a smaller one", () => {
    // 11000×10 pixels on a 4000×4000 picture; turned 45 degrees the rectangle that holds it is only 7786 on a side.
    const thin = { url: "https://media.test/a.png", position: 5, zIndex: 1, boxNormalized: { x1: -1000, y1: 500, x2: 1750, y2: 502.5 } }
    const base = { w: 4000, h: 4000 }
    expect(() => boxLayers([thin], base, base)).toThrow(/layer 5's box is 11000×10 pixels/)
    expect(() => boxLayers([{ ...thin, rotation: 45 }], base, base)).toThrow(/layer 5's box is 11000×10 pixels/)
    expect(() => boxLayers([{ ...thin, rotation: 90 }], base, base)).toThrow(/layer 5's box is 11000×10 pixels/)
  })

  it("leaves out a turned layer whose rectangle has no part on the picture", () => {
    const layer = { url: "https://media.test/a.png", position: 3, zIndex: 1, boxNormalized: { x1: 1200, y1: 0, x2: 1400, y2: 200 }, rotation: 45 }
    expect(boxLayers([layer], { w: 1000, h: 1000 }, { w: 1000, h: 1000 })).toEqual({ placed: [], skipped: [3] })
  })
})
