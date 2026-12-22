/**
 * Where a stored MP4/MOV keeps its index (`moov`), read from its top-level
 * boxes (lib/large-upload-media.ts `storedMediaIndexPosition`): logged at the
 * large-upload lane's /complete, never acted on.
 */
import { describe, it, expect, vi } from "vitest"
import { storedMediaIndexPosition } from "../large-upload-media.js"

function box(type: string, size: number, largeSize?: number): Buffer {
  const b = Buffer.alloc(largeSize !== undefined ? 16 : 8)
  b.writeUInt32BE(largeSize !== undefined ? 1 : size, 0)
  b.write(type, 4, "latin1")
  if (largeSize !== undefined) b.writeBigUInt64BE(BigInt(largeSize), 8)
  return b
}

/** A file whose boxes start at the given offsets (the rest zero). */
function file(boxes: Array<[number, Buffer]>, size = 1 << 20) {
  const bytes = Buffer.alloc(size)
  for (const [at, b] of boxes) b.copy(bytes, at)
  const read = vi.fn(async (start: number, length: number) => bytes.subarray(start, start + length))
  return { size, read }
}

describe("storedMediaIndexPosition", () => {
  it("moov before mdat is start (faststart)", async () => {
    const f = file([[0, box("ftyp", 32)], [32, box("moov", 1000)], [1032, box("mdat", 5000)]])
    expect(await storedMediaIndexPosition("video/mp4", f.size, f.read)).toBe("start")
  })

  it("mdat before moov is end, read from box headers only", async () => {
    const f = file([[0, box("ftyp", 32)], [32, box("free", 8)], [40, box("mdat", 500_000)], [500_040, box("moov", 1000)]])
    expect(await storedMediaIndexPosition("video/quicktime", f.size, f.read)).toBe("end")
    expect(f.read).toHaveBeenCalledTimes(3)
    for (const [, length] of f.read.mock.calls) expect(length).toBeLessThanOrEqual(16)
  })

  it("follows a 64-bit box size", async () => {
    const f = file([[0, box("ftyp", 0, 24)], [24, box("moov", 100)]])
    expect(await storedMediaIndexPosition("audio/mp4", f.size, f.read)).toBe("start")
  })

  it("is n/a for a type with no such index, and reads nothing", async () => {
    const f = file([])
    expect(await storedMediaIndexPosition("audio/mpeg", f.size, f.read)).toBe("n/a")
    expect(await storedMediaIndexPosition("video/webm", f.size, f.read)).toBe("n/a")
    expect(f.read).not.toHaveBeenCalled()
  })

  it("is unknown when the boxes cannot be followed", async () => {
    const zeros = file([])
    expect(await storedMediaIndexPosition("video/mp4", zeros.size, zeros.read)).toBe("unknown")
    const short = file([[0, box("ftyp", 32)]], 40)
    expect(await storedMediaIndexPosition("video/mp4", short.size, short.read)).toBe("unknown")
  })
})
