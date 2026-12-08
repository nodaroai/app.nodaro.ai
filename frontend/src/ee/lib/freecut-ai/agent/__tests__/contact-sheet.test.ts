import { describe, expect, it, vi } from "vitest"
import { composeSheet, sheetLayout, timeLabel } from "../contact-sheet"

/**
 * Several frames come back to the agent as one contact sheet: at most 1280 px
 * wide and 2048 tall (what the server takes), each cell with its time on it.
 */
describe("sheetLayout", () => {
  it("puts two 640 px frames side by side at full size", () => {
    expect(sheetLayout(2, 640, 360)).toMatchObject({ columns: 2, rows: 1, cellWidth: 640, cellHeight: 360, width: 1280, height: 360 })
  })

  it("shrinks the cells so twelve frames fit within 1280 × 2048", () => {
    const layout = sheetLayout(12, 640, 360)
    expect(layout.width).toBeLessThanOrEqual(1280)
    expect(layout.height).toBeLessThanOrEqual(2048)
    expect(layout.columns * layout.rows).toBeGreaterThanOrEqual(12)
    expect(layout.cellWidth / layout.cellHeight).toBeCloseTo(640 / 360, 1)
  })

  it("fits tall frames too", () => {
    const layout = sheetLayout(5, 320, 568)
    expect(layout.width).toBeLessThanOrEqual(1280)
    expect(layout.height).toBeLessThanOrEqual(2048)
  })
})

describe("timeLabel", () => {
  it("writes minutes, seconds and a tenth", () => {
    expect(timeLabel(1)).toBe("0:01.0")
    expect(timeLabel(65.26)).toBe("1:05.3")
    expect(timeLabel(0)).toBe("0:00.0")
  })
})

describe("composeSheet", () => {
  const frame = (seconds: number) => ({ buffer: new ArrayBuffer(4), seconds, width: 640, height: 360 })

  function fakeCanvas(sizes: number[]) {
    const draws: unknown[][] = []
    const texts: string[] = []
    const qualities: number[] = []
    const ctx = {
      fillStyle: "",
      font: "",
      textBaseline: "",
      fillRect: vi.fn(),
      drawImage: vi.fn((...args: unknown[]) => draws.push(args)),
      fillText: vi.fn((text: string) => texts.push(text)),
      measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    }
    const canvas = {
      getContext: () => ctx,
      convertToBlob: vi.fn(async ({ quality }: { quality: number }) => {
        qualities.push(quality)
        // jsdom's Blob cannot read its bytes back: the encoded sheet, as far as the code reads it.
        const size = sizes.shift() ?? 10
        return { size, type: "image/jpeg", arrayBuffer: async () => new ArrayBuffer(size) }
      }),
    }
    return { canvas, draws, texts, qualities }
  }

  it("draws each frame in its cell with its time and answers one JPEG", async () => {
    const fake = fakeCanvas([100])
    const made: Array<[number, number]> = []
    const sheet = await composeSheet([frame(1), frame(5), frame(9)], {
      decode: async () => ({ width: 640, height: 360, close: vi.fn() }) as unknown as ImageBitmap,
      makeCanvas: (w, h) => {
        made.push([w, h])
        return fake.canvas as unknown as OffscreenCanvas
      },
    })
    expect(sheet?.byteLength).toBe(100)
    expect(made[0]![0]).toBeLessThanOrEqual(1280)
    expect(fake.draws).toHaveLength(3)
    expect(fake.texts).toEqual(["0:01.0", "0:05.0", "0:09.0"])
  })

  it("encodes again at a lower quality until it is at most 512 KiB, else gives up", async () => {
    const big = 600 * 1024
    const fake = fakeCanvas([big, big, 400 * 1024])
    const options = { decode: async () => ({ width: 640, height: 360, close: vi.fn() }) as unknown as ImageBitmap, makeCanvas: () => fake.canvas as unknown as OffscreenCanvas }
    const sheet = await composeSheet([frame(1), frame(2)], options)
    expect(sheet?.byteLength).toBe(400 * 1024)
    expect(fake.qualities).toEqual([0.8, 0.6, 0.4])
    const never = fakeCanvas([big, big, big])
    await expect(composeSheet([frame(1), frame(2)], { ...options, makeCanvas: () => never.canvas as unknown as OffscreenCanvas })).resolves.toBeNull()
  })

  it("a browser that cannot draw off-screen answers no sheet", async () => {
    await expect(composeSheet([frame(1), frame(2)], { decode: async () => Promise.reject(new Error("no")) })).resolves.toBeNull()
  })
})
