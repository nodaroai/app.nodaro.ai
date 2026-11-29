import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { findRowCuts, MAX_SCANNED_HEIGHT } from "../row-gaps.js"

const W = 600
const H = 900
type Rect = { left: number; top: number; width: number; height: number; fill?: string }

function sheet(rects: Rect[]): Promise<Buffer> {
  const body = rects
    .map((r) => `<rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" fill="${r.fill ?? "#111"}"/>`)
    .join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ccc"/><stop offset="1" stop-color="#aaa"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/>${body}</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

const heads = (bottom: number): Rect[] => [10, 205, 420].map((left) => ({ left, top: 40, width: 165, height: bottom - 40 }))
const bodies = (top: number): Rect[] => [80, 280, 480].map((left) => ({ left, top, width: 40, height: H - 30 - top }))

describe("findRowCuts", () => {
  it("cuts at the line where a row's pictures end, when the rows are uneven (44%)", async () => {
    expect(await findRowCuts(await sheet([...heads(396), ...bodies(420)]), 2)).toEqual({ cuts: [396], found: true })
  })

  it("cuts in the middle of the gap when nothing ends on a straight line there", async () => {
    const feet: Rect[] = [90, 300, 500].map((left) => ({ left, top: 40, width: 20, height: 360 }))
    const { cuts, found } = await findRowCuts(await sheet([...feet, ...bodies(440)]), 2)
    expect(found).toBe(true)
    expect(cuts[0]).toBeGreaterThanOrEqual(419)
    expect(cuts[0]).toBeLessThanOrEqual(421)
  })

  it("finds every boundary of a sheet with more rows", async () => {
    const row = (top: number, bottom: number): Rect => ({ left: 20, top, width: 500, height: bottom - top })
    expect(await findRowCuts(await sheet([row(10, 270), row(290, 620), row(640, 890)]), 3)).toEqual({ cuts: [270, 620], found: true })
  })

  it("falls back to the equal line when no gap crosses the sheet", async () => {
    const pole: Rect = { left: 300, top: 0, width: 30, height: H }
    expect(await findRowCuts(await sheet([pole]), 2)).toEqual({ cuts: [450], found: false })
  })

  it("looks only near the equal line: a gap far from it is not a row boundary", async () => {
    const { cuts, found } = await findRowCuts(await sheet([{ left: 20, top: 0, width: 400, height: 200 }, { left: 20, top: 230, width: 400, height: 670 }]), 2)
    expect({ cuts, found }).toEqual({ cuts: [450], found: false })
  })

  it("does not read a very tall picture: equal lines, at once", async () => {
    const tall = await sharp({ create: { width: 64, height: MAX_SCANNED_HEIGHT + 2, channels: 3, background: "#ccc" } }).png().toBuffer()
    expect(await findRowCuts(tall, 2)).toEqual({ cuts: [MAX_SCANNED_HEIGHT / 2 + 1], found: false })
  })

  it("has nothing to cut in one row", async () => {
    expect(await findRowCuts(await sheet(heads(400)), 1)).toEqual({ cuts: [], found: true })
  })

  it("does not call a picture with no content a found gap", async () => {
    expect(await findRowCuts(await sheet([]), 2)).toEqual({ cuts: [450], found: false })
  })
})
