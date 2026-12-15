// @test-reads-none reads back only the file it writes into its own temporary folder
/**
 * Video Mask's per-object masks (providers/video/video-mask-objects.ts): the
 * model's objects placed on the mask's frames, reported by the tracks' own
 * view rule and cap, and written to the file a later job reads.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import type { VideoMaskObjectMasksFile } from "@nodaro/shared/media"
import type { Sam3ObjectFrames } from "../../fal/sam3-video.js"
import { grayFrameToRle } from "../mask-erase.js"
import { collectObjectMasks, reportedObjectMasks, writeObjectMasksFile } from "../video-mask-objects.js"
import { MASK_TRACKS_MAX_REPORTED, trackMaskRegions } from "../video-mask-tracks.js"

const W = 40
const H = 20

/** A frame (W × H) with white squares at [x, y, size]. */
function rleOf(squares: Array<[number, number, number]>): string {
  const f = new Uint8Array(W * H)
  for (const [x, y, n] of squares) for (let r = y; r < y + n; r++) f.fill(255, r * W + x, r * W + x + n)
  return grayFrameToRle(f)
}

const as = (frames: Array<Array<[number, string]>>): Sam3ObjectFrames => frames.map((f) => f.map(([objectId, rle]) => ({ objectId, rle })))
const plain = (m: ReadonlyMap<number, ReadonlyMap<number, string>>) => Object.fromEntries([...m].map(([id, f]) => [id, Object.fromEntries(f)]))

describe("collectObjectMasks", () => {
  it("one request: the model's own ids, on its own frames, an empty mask left out", () => {
    const a = rleOf([[2, 2, 4]]), b = rleOf([[30, 10, 4]])
    const got = collectObjectMasks([{ objects: as([[[0, a], [3, b]], [[0, ""], [3, b]], [[3, b]]]), length: 3 }])
    expect(plain(got!)).toEqual({ 0: { 0: a }, 3: { 0: b, 1: b, 2: b } })
  })

  it("several requests: each placed after the frames of the ones before, its ids numbered on after the highest so far", () => {
    const a = rleOf([[2, 2, 4]]), b = rleOf([[30, 10, 4]]), c = rleOf([[10, 5, 3]])
    const got = collectObjectMasks([
      { objects: as([[[0, a], [2, b]], [[2, b]]]), length: 2 },
      { objects: as([[], [[0, c]]]), length: 2 },
      { objects: as([[[1, a]]]), length: 1 },
    ])
    // Request 0 holds ids 0–2 (2 is its highest), request 1 starts at 3, request 2 at 4 (request 1's highest was its 0).
    expect(plain(got!)).toEqual({ 0: { 0: a }, 2: { 0: b, 1: b }, 3: { 3: c }, 5: { 4: a } })
  })

  it("a frame past what the request holds in the mask is dropped, its ids still numbered; a short answer has no objects on the frames it lacks", () => {
    const a = rleOf([[2, 2, 4]])
    const got = collectObjectMasks([
      // Answered 3 frames, holds 2 (fitted): frame 2's object 4 is not on the mask, but takes its number.
      { objects: as([[[0, a]], [[0, a]], [[4, a]]]), length: 2 },
      // Answered 1 frame, holds 3 (the fit repeats its last mask on 3 and 4): its objects on frame 2 only.
      { objects: as([[[0, a]]]), length: 3 },
    ])
    expect(plain(got!)).toEqual({ 0: { 0: a, 1: a }, 5: { 2: a } })
  })

  it("null when any request answered without them", () => {
    expect(collectObjectMasks([{ objects: as([[]]), length: 1 }, { objects: null, length: 1 }])).toBeNull()
    expect(collectObjectMasks([{ objects: undefined, length: 1 }])).toBeNull()
  })
})

describe("reportedObjectMasks", () => {
  it("reports each object's frames and the frame to look at it on, by the very rule the tracks use", async () => {
    // One subject, growing then leaving the view share: the track of a mask holding only it, and it as an object, agree.
    const frames = [rleOf([[4, 4, 2]]), rleOf([[4, 4, 8]]), rleOf([[4, 4, 12]]), "", rleOf([[4, 4, 4]])]
    const { tracks } = await trackMaskRegions(frames, W, H, [], 2)
    const objects = new Map([[7, new Map(frames.flatMap((rle, f): Array<[number, string]> => (rle ? [[f, rle]] : [])))]])
    const { objects: reported, omitted } = await reportedObjectMasks(objects, W, H)
    expect(omitted).toBe(0)
    expect(reported).toEqual([{ id: 7, fromFrame: 0, toFrame: 4, frames: 4, viewFrame: tracks[0]!.viewFrame, viewBox: tracks[0]!.viewBox }])
    expect(reported[0]!.viewFrame).toBe(1)
    expect(reported[0]!.viewBox).toEqual({ leftPct: 10, topPct: 20, rightPct: 30, bottomPct: 60 })
  })

  it("looks at an object on a frame it is one region on, when it has one (an object split in two is not looked at there)", async () => {
    // Frame 0: one 4-px square. Frame 1: two squares far apart, a larger union box.
    const objects = new Map([[0, new Map([[0, rleOf([[4, 4, 4]])], [1, rleOf([[2, 2, 5], [20, 10, 5]])]])]])
    const { objects: [one] } = await reportedObjectMasks(objects, W, H)
    expect(one!.viewFrame).toBe(0)
  })

  it("lists them in the order they start, and caps them like the tracks: the ones on the most frames, the rest counted", async () => {
    const square = rleOf([[2, 2, 3]])
    const n = MASK_TRACKS_MAX_REPORTED + 2
    // Object i is on frames i … i + (n − i) − 1: the last two are on the fewest frames.
    const objects = new Map(Array.from({ length: n }, (_, i): [number, Map<number, string>] =>
      [n - 1 - i, new Map(Array.from({ length: n - i }, (_, k): [number, string] => [i + k, square]))]))
    const { objects: reported, omitted } = await reportedObjectMasks(objects, W, H)
    expect(omitted).toBe(2)
    expect(reported).toHaveLength(MASK_TRACKS_MAX_REPORTED)
    expect(reported.map((o) => o.fromFrame)).toEqual(Array.from({ length: MASK_TRACKS_MAX_REPORTED }, (_, i) => i))
    expect(reported[0]!.id).toBe(n - 1)
  })

  it("refuses a mask that leaves the frame (drawn on other geometry), loudly", async () => {
    const objects = new Map([[0, new Map([[0, `${W * H} 5`]])]])
    await expect(reportedObjectMasks(objects, W, H)).rejects.toThrow(expect.objectContaining({ deterministic: true }))
  })
})

describe("writeObjectMasksFile", () => {
  it("writes { v: 1, width, height, frames, objects: { id: { frame: rle } } } as gzipped JSON, ids and frames in order", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vm-objects-"))
    try {
      const a = rleOf([[2, 2, 4]]), b = rleOf([[30, 10, 4]])
      const objects = new Map([[12, new Map([[3, b]])], [0, new Map([[2, a], [0, a]])]])
      const path = join(dir, "object-masks.gz")
      const size = await writeObjectMasksFile(path, objects, { width: W, height: H, frames: 5 })
      const raw = await readFile(path)
      expect(size).toBe(raw.length)
      const text = gunzipSync(raw).toString("utf8")
      const file = JSON.parse(text) as VideoMaskObjectMasksFile
      expect(file).toEqual({ v: 1, width: W, height: H, frames: 5, objects: { 0: { 0: a, 2: a }, 12: { 3: b } } })
      expect(text.indexOf('"0":{"0"')).toBeLessThan(text.indexOf('"12":'))
      expect(text.indexOf(`"0":"${a}"`)).toBeLessThan(text.indexOf(`"2":"${a}"`))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("writes a file with no objects as an empty map", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vm-objects-"))
    try {
      const path = join(dir, "object-masks.gz")
      await writeObjectMasksFile(path, new Map(), { width: W, height: H, frames: 2 })
      expect(JSON.parse(gunzipSync(await readFile(path)).toString("utf8"))).toEqual({ v: 1, width: W, height: H, frames: 2, objects: {} })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
