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
