/**
 * Mask Composite's wide head cover (decided 2026-12-13): a head mask (white =
 * a head, Video Mask's "head" target) whose outline is the filmed person's
 * hair tells the video model that hairstyle, whatever colour it then draws.
 * For a person whose hair comes from their photo, the cover's shape is
 * replaced by a plain rounded one sized from the FACE (never from the masked
 * head, whose box is the hair's), so the cover no longer carries the filmed
 * hairstyle. Reached only through Mask Composite's internal `headCover`
 * (routes/mask-composite.ts), which the Cast Swap engine sends for a Video
 * Remake Precise setting with `headCover: "wide"`.
 *
 * Per covered person (one mask track, video-mask-tracks.ts), per frame:
 *   1. the face: the largest face the detector found centred on one of the
 *      track's regions on that frame (`assignFaces`); on a frame with none (a
 *      profile, the back of the head), its place relative to the track's box
 *      is interpolated between the frames around it, or held at the ends —
 *      within one shot only (`cutFrames`, or a jump in the face's size or
 *      place); a shot of the track with no face found at all is covered as
 *      found (today's mask), and counted;
 *   2. its height held within `faceHeightRange` of the shot's median, and its
 *      centre, top and height averaged over `smoothFrames` frames each side;
 *   3. the shape (`CAST_SWAP_WIDE_HEAD_COVER`): a superellipse centred on the
 *      face's centre column, from `aboveFaceHeights` above the face box's top
 *      to `belowChinFaceHeights` below its bottom, `halfWidthFaceHeights` each
 *      side, clamped to the frame — grown about its own centre, in its own
 *      proportions, where the masked head reaches past it (`containScale`,
 *      the largest need of the frame and the `smoothFrames` each side), at
 *      most `growToContainMax` times, so its outline stays the plain shape's
 *      wherever it can;
 *   4. never over another person's face: a face found that is no widened
 *      track's (on the frame or the two each side, so a face that drops out
 *      for a frame stays clear) is kept clear with a margin of
 *      `otherFaceMarginFaceHeights` of its height;
 *   5. the mask as found is always kept: the result is the mask plus the
 *      shapes, never less (hair reaching past even the largest shape still
 *      stays covered, there in its own outline: counted as protruding).
 * Only the tracks asked for are widened (`widen`); every other region is kept
 * exactly. Pure apart from yielding to the event loop.
 */
import { z } from "zod"
import { CAST_SWAP_WIDE_HEAD_COVER } from "@nodaro/render-rules"
import { decodeMaskRle, maskRegionsOf, yieldIfDue, type MaskRegionBox } from "./video-mask.js"
import { maskRegionBoxKey, type MaskTracking } from "./video-mask-tracks.js"

const G = CAST_SWAP_WIDE_HEAD_COVER

/** The most tracks one cover names (Mask Erase's seed cap), and shot starts it is sent. */
export const HEAD_COVER_MAX_TRACK_SEEDS = 64
export const HEAD_COVER_MAX_CUT_FRAMES = 2000

/**
 * Mask Composite's internal `headCover` (the Cast Swap engine's child alone): `shape` "wide"; `tracks`, points naming
 * the tracks to cover (as Mask Erase's `eraseTracks`: the track whose region on that frame holds the point), every
 * track when absent; `cutFrames`, the shot starts the mask was made with.
 */
export const maskCompositeHeadCoverSchema = z.strictObject({
  shape: z.literal("wide"),
  tracks: z
    .array(z.strictObject({ frame: z.int().min(0), xPct: z.number().min(0).max(100), yPct: z.number().min(0).max(100) }))
    .min(1)
    .max(HEAD_COVER_MAX_TRACK_SEEDS)
    .optional(),
  cutFrames: z.array(z.int().min(1)).max(HEAD_COVER_MAX_CUT_FRAMES).optional(),
})
export type MaskCompositeHeadCover = z.infer<typeof maskCompositeHeadCoverSchema>

/** A queued job's `headCover`, read again where it is rendered: the lever as the route took it, or undefined (none, or not one). */
export function maskCompositeHeadCoverOf(v: unknown): MaskCompositeHeadCover | undefined {
  if (v === undefined) return undefined
  const parsed = maskCompositeHeadCoverSchema.safeParse(v)
  return parsed.success ? parsed.data : undefined
}

/** A face the detector found on one frame: its box, in mask pixels (top-left corner and size). */
export interface CoverFace {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/**
 * A covered person's face on one frame, as the shape is drawn from it: its centre column, its box's top and height
 * (mask pixels), and how much the shape is grown about its centre to hold the masked head (1, or absent: not grown).
 */
export interface CoverAnchor {
  readonly cx: number
  readonly top: number
  readonly fh: number
  readonly scale?: number
}

/** What the wide cover did, answered in the composite's `output_data.headCover`. */
export interface HeadCoverStats {
  readonly shape: "wide"
  /** The mask's frames, and those at least one wide shape was drawn on. */
  readonly frames: number
  readonly coveredFrames: number
  /** The tracks asked to be widened (every track of the mask, or those the seeds named), and of them those widened on a frame at least. */
  readonly tracks: number
  readonly widenedTracks: number
  /** Track-frames drawn from a face found on that frame, and from a face held or interpolated within its shot. */
  readonly faceFrames: number
  readonly heldFrames: number
  /**
   * Track-frames whose shape was grown to hold the masked head, and those whose head still reached past the largest
   * shape (`growToContainMax`): there the mask's own outline shows past the shape.
   */
  readonly grownFrames: number
  readonly protrudingFrames: number
  /** The covered pixels after over before, every frame summed (1 = nothing added). */
  readonly areaRatio: number
}

/** The tracks to widen: every track of the mask, or these ids. */
export type HeadCoverTracks = "all" | ReadonlySet<number>

export interface WideHeadCoverInput {
  /** The mask as Video Mask's per-frame RLE. */
  readonly rle: readonly string[]
  readonly width: number
  readonly height: number
  /** Per mask frame: the faces found on the clip's frame (empty where none, or past the clip's last frame). */
  readonly faces: ReadonlyArray<readonly CoverFace[]>
  /** The mask's tracks (`trackMaskRegions` over the same RLE). */
  readonly tracking: MaskTracking
  readonly widen: HeadCoverTracks
  /** The frames a new shot starts on: no face is held, interpolated or averaged across one. */
  readonly cutFrames?: readonly number[]
}

/** The superellipse of one anchor (`CAST_SWAP_WIDE_HEAD_COVER`): its centre and half axes, grown by the anchor's scale. Pure. */
export function wideCoverGeometry(a: CoverAnchor): { readonly cx: number; readonly cy: number; readonly a: number; readonly b: number } {
  const s = a.scale ?? 1
  const top = a.top - G.aboveFaceHeights * a.fh
  const bottom = a.top + a.fh + G.belowChinFaceHeights * a.fh
  return { cx: a.cx, cy: (top + bottom) / 2, a: G.halfWidthFaceHeights * a.fh * s, b: ((bottom - top) / 2) * s }
}

/**
 * The superellipse's rows for one anchor: per row, the columns covered (`x0` inclusive, `x1` exclusive), clamped to
 * the frame. A pixel is covered when its centre is inside the shape. Pure.
 */
export function wideCoverRows(anchor: CoverAnchor, width: number, height: number): Array<{ readonly row: number; readonly x0: number; readonly x1: number }> {
  const { cx, cy, a, b } = wideCoverGeometry(anchor)
  const out: Array<{ row: number; x0: number; x1: number }> = []
  if (!(b > 0) || !(a > 0)) return out
  const y0 = Math.max(0, Math.floor(cy - b))
  const y1 = Math.min(height - 1, Math.ceil(cy + b))
  for (let row = y0; row <= y1; row++) {
    const dy = Math.abs(row + 0.5 - cy) / b
    if (dy > 1) continue
    const hw = a * Math.pow(1 - dy ** G.exponent, 1 / G.exponent)
    const x0 = Math.max(0, Math.ceil(cx - hw - 0.5))
    const x1 = Math.min(width, Math.floor(cx + hw - 0.5) + 1)
    if (x1 > x0) out.push({ row, x0, x1 })
  }
  return out
}

/**
 * How much an anchor's shape must grow about its centre (in its own proportions) to hold every pixel of `rows`
 * (triples: a row, its first covered column, one past its last): 1 when it holds them already. Only each row's two
 * end pixels are read (the farthest from the centre column on that row). Pure.
 */
export function containScale(anchor: CoverAnchor, rows: Int32Array): number {
  const { cx, cy, a, b } = wideCoverGeometry({ ...anchor, scale: 1 })
  if (!(a > 0) || !(b > 0)) return 1
  let need = 1
  for (let i = 0; i + 2 < rows.length; i += 3) {
    const dy = Math.abs(rows[i]! + 0.5 - cy) / b
    const dx = Math.max(Math.abs(rows[i + 1]! + 0.5 - cx), Math.abs(rows[i + 2]! - 0.5 - cx)) / a
    const v = dx ** G.exponent + dy ** G.exponent
    if (v > 1) need = Math.max(need, Math.pow(v, 1 / G.exponent))
  }
  // A hair over the exact need, so a pixel on the edge is inside after rounding.
  return need > 1 ? need * (1 + 1e-6) : 1
}

/** A face kept clear of a wide shape: its box widened by `otherFaceMarginFaceHeights` of its height, in whole pixels (x1 / y1 exclusive). */
export function keptClearRect(f: CoverFace, width: number, height: number): { x0: number; y0: number; x1: number; y1: number } {
  const m = G.otherFaceMarginFaceHeights * f.h
  return {
    x0: Math.max(0, Math.floor(f.x - m)),
    y0: Math.max(0, Math.floor(f.y - m)),
    x1: Math.min(width, Math.ceil(f.x + f.w + m)),
    y1: Math.min(height, Math.ceil(f.y + f.h + m)),
  }
}

type Runs = { readonly row: Int32Array; readonly x0: Int32Array; readonly x1: Int32Array; readonly region: Int32Array }

/** Whether pixel (x, y) is on region `r` (its runs). */
function onRegion(runs: Runs, r: number, x: number, y: number): boolean {
  for (let i = 0; i < runs.row.length; i++) {
    if (runs.region[i] === r && runs.row[i] === y && x >= runs.x0[i]! && x < runs.x1[i]!) return true
  }
  return false
}

/**
 * Each face's region on one frame: the region its centre pixel is on; else (a hole in the mask) the smallest region
 * whose box holds the centre; else none (-1). A face's region is at most one. Pure.
 */
export function assignFaces(boxes: readonly MaskRegionBox[], runs: Runs, faces: readonly CoverFace[]): number[] {
  return faces.map((f) => {
    const x = Math.floor(f.x + f.w / 2)
    const y = Math.floor(f.y + f.h / 2)
    let byBox = -1
    let smallest = Infinity
    for (let r = 0; r < boxes.length; r++) {
      const b = boxes[r]!
      if (x < b.left || x >= b.right || y < b.top || y > b.bottom) continue
      if (onRegion(runs, r, x, y)) return r
      const area = (b.bottom - b.top + 1) * (b.right - b.left)
      if (area < smallest) {
        smallest = area
        byBox = r
      }
    }
    return byBox
  })
}

/**
 * One frame of a widened track: its box (the union of its regions' boxes), the largest face found on it, if any, and
 * its regions' extent per row (triples: a row, its first column, one past its last; for `containScale`).
 */
interface TrackFrame {
  readonly frame: number
  readonly box: MaskRegionBox
  readonly face: CoverFace | null
  readonly rows?: Int32Array
}

const boxCx = (b: MaskRegionBox) => (b.left + b.right) / 2
const unionBox = (a: MaskRegionBox, b: MaskRegionBox): MaskRegionBox => ({
  top: Math.min(a.top, b.top),
  bottom: Math.max(a.bottom, b.bottom),
  left: Math.min(a.left, b.left),
  right: Math.max(a.right, b.right),
})

/** A face this much taller or shorter than the one found just before it (or moved further than this share of its height) starts a new shot. */
export const HEAD_COVER_JUMP_SIZE_RATIO = 1.5
export const HEAD_COVER_JUMP_SHIFT_FACE_HEIGHTS = 0.75
/** Faces further apart than this many frames are never compared for a jump. */
const JUMP_MAX_GAP = 2

/** Whether face `b`, found `gap` frames after `a`, belongs to another shot (a cut the mask's tracks did not split). */
export function faceJumps(a: CoverFace, b: CoverFace, gap: number): boolean {
  if (gap > JUMP_MAX_GAP) return false
  const ratio = b.h / a.h
  if (ratio > HEAD_COVER_JUMP_SIZE_RATIO || ratio < 1 / HEAD_COVER_JUMP_SIZE_RATIO) return true
  const shift = Math.hypot(b.x + b.w / 2 - (a.x + a.w / 2), b.y - a.y)
  return shift > HEAD_COVER_JUMP_SHIFT_FACE_HEIGHTS * Math.max(a.h, b.h)
}

/** A track's frames split into shots: at every cut, and between two faces found that jump (`faceJumps`). */
function shotsOf(frames: readonly TrackFrame[], cuts: ReadonlySet<number>): TrackFrame[][] {
  const shots: TrackFrame[][] = []
  let cur: TrackFrame[] = []
  let lastFace: TrackFrame | null = null
  for (const tf of frames) {
    const cut = cur.length > 0 && (cuts.has(tf.frame) || [...cuts].some((c) => c > cur[cur.length - 1]!.frame && c <= tf.frame))
    const jump = tf.face !== null && lastFace !== null && faceJumps(lastFace.face!, tf.face, tf.frame - lastFace.frame)
    if (cut || jump) {
      shots.push(cur)
      cur = []
      lastFace = null
    }
    cur.push(tf)
    if (tf.face) lastFace = tf
  }
  if (cur.length > 0) shots.push(cur)
  return shots
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/**
 * One shot of a track: each frame's anchor (the rules of the header, steps 1–2), and whether it was found on that
 * frame; empty when no face was found on any of its frames (the shot is covered as found). Pure.
 */
export function shotAnchors(shot: readonly TrackFrame[]): Array<{ frame: number; anchor: CoverAnchor; found: boolean }> {
  const found = shot.map((tf, i) => (tf.face ? i : -1)).filter((i) => i >= 0)
  if (found.length === 0) return []
  /** A found face's place relative to its track's box: interpolated across the frames between, held at the ends. */
  const rel = (i: number) => {
    const tf = shot[i]!
    const f = tf.face!
    return { dx: f.x + f.w / 2 - boxCx(tf.box), dt: f.y - tf.box.top, fh: f.h }
  }
  // The nearest found frame before and after each frame (indexes into `shot`; -1: none).
  const prevFound = new Int32Array(shot.length).fill(-1)
  const nextFound = new Int32Array(shot.length).fill(-1)
  for (let i = 0, last = -1; i < shot.length; i++) {
    prevFound[i] = last
    if (shot[i]!.face) last = i
  }
  for (let i = shot.length - 1, next = -1; i >= 0; i--) {
    nextFound[i] = next
    if (shot[i]!.face) next = i
  }
  const raw: CoverAnchor[] = shot.map((tf, i) => {
    if (tf.face) return { cx: tf.face.x + tf.face.w / 2, top: tf.face.y, fh: tf.face.h }
    const before = prevFound[i]! >= 0 ? prevFound[i]! : undefined
    const after = nextFound[i]! >= 0 ? nextFound[i]! : undefined
    let r: { dx: number; dt: number; fh: number }
    if (before === undefined) r = rel(after!)
    else if (after === undefined) r = rel(before)
    else {
      const a = rel(before), b = rel(after)
      const t = (shot[i]!.frame - shot[before]!.frame) / (shot[after]!.frame - shot[before]!.frame)
      r = { dx: a.dx + (b.dx - a.dx) * t, dt: a.dt + (b.dt - a.dt) * t, fh: a.fh + (b.fh - a.fh) * t }
    }
    return { cx: boxCx(tf.box) + r.dx, top: tf.box.top + r.dt, fh: r.fh }
  })
  // Step 2: the height held near the shot's own (a face read far too large or small on a frame), then averaged.
  const mid = median(found.map((i) => shot[i]!.face!.h))
  const [lo, hi] = G.faceHeightRange
  const held = raw.map((a) => ({ ...a, fh: Math.min(hi * mid, Math.max(lo * mid, a.fh)) }))
  const k = G.smoothFrames
  return held.map((_, i) => {
    let n = 0, cx = 0, top = 0, fh = 0
    for (let j = Math.max(0, i - k); j <= Math.min(held.length - 1, i + k); j++) {
      cx += held[j]!.cx
      top += held[j]!.top
      fh += held[j]!.fh
      n++
    }
    return { frame: shot[i]!.frame, anchor: { cx: cx / n, top: top / n, fh: fh / n }, found: shot[i]!.face !== null }
  })
}

/** Frames each side a face that is no widened track's is kept clear on (so one dropped by the detector for a frame stays clear). */
const KEEP_CLEAR_FRAMES = 2

/** Whether a face found is the one a shape is drawn from (its centre and top within half a face height of the anchor's). */
export function isAnchorFace(face: CoverFace, a: CoverAnchor): boolean {
  return Math.abs(face.x + face.w / 2 - a.cx) < a.fh / 2 && Math.abs(face.y - a.top) < a.fh / 2
}

/**
 * The mask with the wide head cover drawn over the tracks asked for (the header's rules), as Video Mask's per-frame
 * RLE (a frame nothing was drawn on is returned as it is, the same string), what was drawn, and the tracks widened.
 */
export async function wideHeadCover(input: WideHeadCoverInput): Promise<{ readonly rle: string[]; readonly stats: HeadCoverStats; readonly widenedTrackIds: number[] }> {
  const { rle, width, height, faces, tracking, widen } = input
  const cuts = new Set((input.cutFrames ?? []).filter((c) => Number.isInteger(c) && c > 0))
  const wanted = (id: number) => widen === "all" || widen.has(id)
  const asked = new Set(tracking.tracks.map((t) => t.id).filter(wanted))
  // Pass 1: each widened track's box and face per frame, and the faces that are no widened track's.
  const byTrack = new Map<number, TrackFrame[]>()
  const others: CoverFace[][] = rle.map(() => [])
  let sliceStart = performance.now()
  for (let f = 0; f < rle.length; f++) {
    const frameFaces = faces[f] ?? []
    if (rle[f]!.trim() === "") {
      others[f] = [...frameFaces]
      continue
    }
    const regions = maskRegionsOf(rle[f]!, width, height)
    const assigned = tracking.regionTrack[f] ?? new Map<string, number>()
    const trackOfRegion = regions.boxes.map((box) => assigned.get(maskRegionBoxKey(box)))
    const faceRegion = assignFaces(regions.boxes, regions, frameFaces)
    const perTrack = new Map<number, { box: MaskRegionBox; face: CoverFace | null }>()
    regions.boxes.forEach((box, r) => {
      const id = trackOfRegion[r]
      if (id === undefined || !asked.has(id)) return
      const cur = perTrack.get(id)
      perTrack.set(id, cur ? { box: unionBox(cur.box, box), face: cur.face } : { box, face: null })
    })
    frameFaces.forEach((face, i) => {
      const r = faceRegion[i]!
      const id = r >= 0 ? trackOfRegion[r] : undefined
      const t = id !== undefined ? perTrack.get(id) : undefined
      if (!t) {
        others[f]!.push(face)
        return
      }
      // The largest face on the track's regions is its person's; a smaller one beside it is kept clear like any other.
      if (!t.face || face.w * face.h > t.face.w * t.face.h) {
        if (t.face) others[f]!.push(t.face)
        t.face = face
      } else others[f]!.push(face)
    })
    // Each widened track's extent per row (its regions' runs merged), for the shape's grow.
    const extent = new Map<number, Map<number, [number, number]>>()
    for (let i = 0; i < regions.row.length; i++) {
      const id = trackOfRegion[regions.region[i]!]
      if (id === undefined || !perTrack.has(id)) continue
      const rows = extent.get(id) ?? new Map<number, [number, number]>()
      const row = regions.row[i]!
      const cur = rows.get(row)
      rows.set(row, cur ? [Math.min(cur[0], regions.x0[i]!), Math.max(cur[1], regions.x1[i]!)] : [regions.x0[i]!, regions.x1[i]!])
      extent.set(id, rows)
    }
    for (const [id, t] of perTrack) {
      const list = byTrack.get(id) ?? []
      const rows = [...(extent.get(id) ?? new Map<number, [number, number]>())].flatMap(([row, [x0, x1]]) => [row, x0, x1])
      list.push({ frame: f, box: t.box, face: t.face, rows: Int32Array.from(rows) })
      byTrack.set(id, list)
    }
    sliceStart = await yieldIfDue(sliceStart)
  }
  // Pass 2: each track's anchors, per shot, each shape grown (at most `growToContainMax`) to hold the masked head.
  const anchors: Array<Array<{ anchor: CoverAnchor; found: boolean }>> = rle.map(() => [])
  const widened = new Set<number>()
  let faceFrames = 0
  let heldFrames = 0
  let grownFrames = 0
  let protrudingFrames = 0
  for (const [id, frames] of byTrack) {
    for (const shot of shotsOf(frames, cuts)) {
      const shotAnchorsOf = shotAnchors(shot)
      // The grow each frame needs, then the largest need of the frame and the `smoothFrames` each side (so a shape
      // never shrinks back a frame early), held to the cap.
      const need = shotAnchorsOf.map((a, i) => containScale(a.anchor, shot[i]!.rows ?? new Int32Array(0)))
      shotAnchorsOf.forEach((a, i) => {
        let scale = 1
        for (let j = Math.max(0, i - G.smoothFrames); j <= Math.min(need.length - 1, i + G.smoothFrames); j++) scale = Math.max(scale, need[j]!)
        scale = Math.min(scale, G.growToContainMax)
        anchors[a.frame]!.push({ anchor: scale > 1 ? { ...a.anchor, scale } : a.anchor, found: a.found })
        widened.add(id)
        if (a.found) faceFrames++
        else heldFrames++
        if (scale > 1) grownFrames++
        if (need[i]! > G.growToContainMax) protrudingFrames++
      })
    }
  }
  // Pass 3: each frame drawn — the mask as found, plus every shape, clear of the other faces.
  const buf = new Uint8Array(width * height)
  const out = rle.slice()
  let before = 0
  let after = 0
  let coveredFrames = 0
  sliceStart = performance.now()
  for (let f = 0; f < rle.length; f++) {
    const covered = decodeMaskRle(rle[f]!, buf)
    before += covered
    if (anchors[f]!.length === 0) {
      after += covered
      continue
    }
    const clear: Array<{ x0: number; y0: number; x1: number; y1: number }> = []
    for (let g = Math.max(0, f - KEEP_CLEAR_FRAMES); g <= Math.min(rle.length - 1, f + KEEP_CLEAR_FRAMES); g++) {
      for (const face of others[g]!) {
        // A covered person's own face found on a frame their region was missing from is never kept clear of them.
        if (anchors[f]!.some(({ anchor }) => isAnchorFace(face, anchor))) continue
        clear.push(keptClearRect(face, width, height))
      }
    }
    for (const { anchor } of anchors[f]!) {
      for (const { row, x0, x1 } of wideCoverRows(anchor, width, height)) {
        const o = row * width
        for (let x = x0; x < x1; x++) {
          if (buf[o + x]) continue
          if (clear.some((c) => x >= c.x0 && x < c.x1 && row >= c.y0 && row < c.y1)) continue
          buf[o + x] = 1
        }
      }
    }
    const encoded = encodeMaskRle(buf)
    out[f] = encoded.rle
    after += encoded.covered
    if (encoded.covered > covered) coveredFrames++
    sliceStart = await yieldIfDue(sliceStart)
  }
  return {
    rle: out,
    widenedTrackIds: [...widened].sort((a, b) => a - b),
    stats: {
      shape: "wide",
      frames: rle.length,
      coveredFrames,
      tracks: asked.size,
      widenedTracks: widened.size,
      faceFrames,
      heldFrames,
      grownFrames,
      protrudingFrames,
      areaRatio: before > 0 ? Number((after / before).toFixed(4)) : 1,
    },
  }
}

/** A frame (non-zero = covered) as Video Mask's RLE (1-based starts, row-major), and the pixels it covers. Pure. */
export function encodeMaskRle(buf: Uint8Array): { readonly rle: string; readonly covered: number } {
  const parts: string[] = []
  let covered = 0
  let start = -1
  for (let i = 0; i <= buf.length; i++) {
    const on = i < buf.length && buf[i] !== 0
    if (on && start < 0) start = i
    else if (!on && start >= 0) {
      parts.push(`${start + 1} ${i - start}`)
      covered += i - start
      start = -1
    }
  }
  return { rle: parts.join(" "), covered }
}
