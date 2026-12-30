/**
 * Layer fit (decided 2026-12-29): where a layer's element sits in the picture
 * it was cut from. A model that returns each layer as a whole transparent
 * canvas can return the element enlarged and moved inside it; stacking such a
 * layer on the base gives a wrong picture. This finds the place and size the
 * element has in the ORIGINAL picture, so a merge can draw it back there.
 *
 * Local compute with sharp, no AI and no provider call:
 *   1. The picture and the layer are read at a small working size (the
 *      picture's long side at `FIT_LEVELS`, 64 to 512 pixels; the layer
 *      stretched onto the same canvas).
 *   2. The layer's opaque pixels (alpha above `FIT_ALPHA_MIN`) give its bounds.
 *   3. The element, cut to those bounds, is compared with the picture at every
 *      place it fits wholly inside it, at uniform scales from `FIT_SCALE_MIN`
 *      to `FIT_SCALE_MAX`: the score is the mean absolute colour difference
 *      under the layer's alpha (0 = the same pixels, 1 = black on white). The
 *      search is coarse first, then the best candidates are refined at each
 *      finer size.
 *   4. The layer's own place (scale 1, not moved) wins whenever it scores
 *      within `FIT_IDENTITY_SLACK` of the best place found.
 *   5. A best score above `FIT_MAX_DIFFERENCE` is not a match, and neither is
 *      one a far-off second place scores about as well as (`FIT_RIVAL_RATIO`: two
 *      cups alike, a plain patch on a plain wall; the coarse search keeps the
 *      best few well-separated places of every scale, so a twin at the same
 *      size is seen): the layer is flagged not placed, and a merge draws it as
 *      it was returned.
 *   6. A layer whose shape is not the picture's (its width to height, past
 *      `FIT_SHAPE_TOLERANCE`) does not cover the same scene: flagged `shape`.
 *      A fit's boxes are shares of the picture, and a merge draws them as
 *      shares of the base, so they hold on a base of any size with the
 *      picture's shape.
 *
 * The thresholds come from measured runs (2026-12-29): a real layer returned
 * 1.8 times its size and moved scored 0.051 at its true place and 0.47 where
 * it was returned; a real layer returned in place scored 0.011 there; the same
 * layers against pictures without their element scored 0.10 to 0.31.
 *
 * Bounded: one layer's search stops at its own budget (`FIT_LAYER_BUDGET_MS`,
 * counted from the moment its search starts), and a layer over the pixel limit
 * is not decoded. Nothing here throws to its caller: a flagged entry answers
 * whatever went wrong, so a fit can never fail the run that asked for it.
 *
 * The search is a pixel loop: a run's delivery never runs it on the thread
 * that serves the process (layer-fit-thread.ts runs it on a thread of its own).
 */

// @reads-none reads only the picture and layer files it is handed
import sharp from "sharp"
import { FIT_JOB_CEILING_MS, FIT_LAYER_BUDGET_MS } from "./layer-fit-limits.js"
import type { LayerFit, LayerFitBox } from "@nodaro/render-rules"

/** The working sizes (the picture's long side, in pixels), coarse to fine. The last one sets the precision: one pixel of it. */
export const FIT_LEVELS = [64, 128, 256, 512] as const
/** The uniform scales searched: the element in the picture may be this many times its size in the layer. */
export const FIT_SCALE_MIN = 0.3
export const FIT_SCALE_MAX = 3
/** A pixel counts as the element's when its alpha is above this (of 255): a faint halo does not widen the bounds. */
export const FIT_ALPHA_MIN = 32
/** The mean colour difference (0 to 1) above which the best place found is not a match. */
export const FIT_MAX_DIFFERENCE = 0.08
/** The layer's own place wins when its difference is within this of the best one found. */
export const FIT_IDENTITY_SLACK = 0.012
/**
 * A second place counts as a rival when it is this far from the best one (its
 * centre by this share of the canvas, or its scale by this ratio) and its
 * difference is no more than the best's × `FIT_RIVAL_RATIO` + `FIT_RIVAL_SLACK`:
 * the element matches two places alike (two cups alike, a plain patch on a
 * plain wall), so neither is chosen.
 */
export const FIT_RIVAL_DISTANCE = 0.08
export const FIT_RIVAL_SCALE_RATIO = 1.25
export const FIT_RIVAL_RATIO = 1.25
export const FIT_RIVAL_SLACK = 0.004
/** How many far-off places are carried through the refinement beside the best ones, so the best rival is measured as finely as the best place. */
const RIVALS_KEPT = 3
/** A layer whose opaque bounds are smaller than this share of the canvas's area has too few pixels to place. */
export const FIT_MIN_AREA_SHARE = 0.0004
/** The most pixels a layer or picture file may have to be read at all. */
export const FIT_MAX_INPUT_PIXELS = 80_000_000
/** How far a layer's width to height may be from the picture's (a share of it) and still cover the same scene. */
export const FIT_SHAPE_TOLERANCE = 0.02
export { FIT_JOB_CEILING_MS, FIT_LAYER_BUDGET_MS }
/** How many well-separated places of one scale the coarse search keeps. */
export const FIT_PLACES_PER_SCALE = 3
/** A place of a scale is kept only within this of that scale's best. */
const COARSE_PLACE_MARGIN = 0.06

const STEPS = 30
/** The element's short side, in pixels of the coarsest size, under which the search starts one size up. */
const COARSE_MIN_SIDE = 12
/** The most of an element's pixels the coarse search compares at one place. */
const COARSE_PIXELS = 400
function nextPrime(n: number): number {
  for (let p = Math.max(2, n); ; p++) {
    let prime = true
    for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break }
    if (prime) return p
  }
}
/** The most rounds of the last polish at the finest size. */
const POLISH_ROUNDS = 3
/** How many candidates go on from the coarse search, then from each finer size. */
const KEPT = [12, 8, 4, 3] as const
const FINEST = FIT_LEVELS[FIT_LEVELS.length - 1]!

/** A canvas of raw pixels. */
interface Raster {
  readonly data: Buffer
  readonly w: number
  readonly h: number
}

/** The picture a job's layers are fitted to: its own size, and its pixels (RGB) at each working size. */
export interface FitPicture {
  readonly width: number
  readonly height: number
  readonly levels: readonly Raster[]
}

class FitBudgetError extends Error {}

function canvasAt(width: number, height: number, level: number): { w: number; h: number } {
  const long = Math.max(width, height)
  return { w: Math.max(1, Math.round((width * level) / long)), h: Math.max(1, Math.round((height * level) / long)) }
}

/**
 * How every file is decoded here: refused above the pixel limit, and read in
 * one pass from top to bottom straight down to the working size (a JPEG or
 * WebP is shrunk as it is loaded; a PNG is streamed row by row), so the whole
 * picture at its full size is not held in memory.
 */
const DECODE = { limitInputPixels: FIT_MAX_INPUT_PIXELS, sequentialRead: true } as const
/**
 * How long the image library may work on one decode or resize, in seconds: a
 * layer's own budget, rounded up. Its work cannot be stopped from outside (a
 * thread that is ended waits for it), so it is bounded here.
 */
export const FIT_DECODE_TIMEOUT_S = Math.ceil(FIT_LAYER_BUDGET_MS / 1000)
const TIMED = { seconds: FIT_DECODE_TIMEOUT_S } as const

/** A picture or layer to read: its bytes, or the path of its file. */
export type FitInput = Buffer | string

/** Read the picture once for every layer of a job. Throws when it cannot be read (the caller flags every layer). */
export async function prepareFitPicture(bytes: FitInput): Promise<FitPicture> {
  const meta = await sharp(bytes, DECODE).metadata()
  const width = meta.autoOrient?.width ?? meta.width
  const height = meta.autoOrient?.height ?? meta.height
  if (!width || !height) throw new Error("the picture has no size")
  // The finest size is read from the file; the coarser ones from it.
  const top = canvasAt(width, height, FINEST)
  const finest = await sharp(bytes, DECODE)
    .rotate()
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .resize(top.w, top.h, { fit: "fill" })
    .timeout(TIMED)
    .raw()
    .toBuffer()
  const levels: Raster[] = []
  for (const level of FIT_LEVELS) {
    const c = canvasAt(width, height, level)
    levels.push(
      level === FINEST
        ? { data: finest, w: top.w, h: top.h }
        : { data: await sharp(finest, { raw: { width: top.w, height: top.h, channels: 3 } }).resize(c.w, c.h, { fit: "fill" }).timeout(TIMED).raw().toBuffer(), w: c.w, h: c.h },
    )
  }
  return { width, height, levels }
}

/** The element as the search compares it: its opaque pixels at one size, each with its place in the cut-out. */
interface Template {
  readonly w: number
  readonly h: number
  readonly n: number
  readonly dx: Uint16Array
  readonly dy: Uint16Array
  readonly rgb: Uint8Array
  readonly a: Uint8Array
  /** The sum of the alphas × 3 × 255: what a difference is divided by. */
  readonly norm: number
}

async function templateAt(cut: Raster, w: number, h: number): Promise<Template> {
  const data =
    w === cut.w && h === cut.h
      ? cut.data
      : await sharp(cut.data, { raw: { width: cut.w, height: cut.h, channels: 4 } }).resize(w, h, { fit: "fill" }).timeout(TIMED).raw().toBuffer()
  const count = w * h
  const dx = new Uint16Array(count)
  const dy = new Uint16Array(count)
  const rgb = new Uint8Array(count * 3)
  const a = new Uint8Array(count)
  let n = 0
  let alphaSum = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const alpha = data[i + 3]!
      if (alpha < 8) continue
      dx[n] = x
      dy[n] = y
      rgb[n * 3] = data[i]!
      rgb[n * 3 + 1] = data[i + 1]!
      rgb[n * 3 + 2] = data[i + 2]!
      a[n] = alpha
      alphaSum += alpha
      n++
    }
  }
  return { w, h, n, dx, dy, rgb, a, norm: alphaSum * 3 * 255 }
}

/**
 * The difference at one place, or Infinity once it is past `stopAbove` (the
 * caller's best so far). With `every` above 1 only each `every`-th pixel is
 * compared (the coarse search, where a large element has pixels to spare).
 */
function differenceAt(pic: Raster, t: Template, left: number, top: number, stopAbove: number, every = 1): number {
  if (t.n === 0 || t.norm === 0) return Number.POSITIVE_INFINITY
  const { data, w } = pic
  let sum = 0
  let weight = 0
  let seen = 0
  for (let k = 0; k < t.n; k += every) {
    const p = ((top + t.dy[k]!) * w + left + t.dx[k]!) * 3
    const q = k * 3
    const d = Math.abs(data[p]! - t.rgb[q]!) + Math.abs(data[p + 1]! - t.rgb[q + 1]!) + Math.abs(data[p + 2]! - t.rgb[q + 2]!)
    sum += d * t.a[k]!
    weight += t.a[k]!
    // Checked now and then: a place already worse than the best, even if every pixel left matched, is left early.
    if ((++seen & 31) === 31 && sum * every > stopAbove * t.norm) return Number.POSITIVE_INFINITY
  }
  return weight === 0 ? Number.POSITIVE_INFINITY : sum / (weight * 3 * 255)
}

/** One place tried: the element's size as a multiple of its size in the layer, and its centre, both in shares of the canvas. */
interface Candidate {
  readonly scale: number
  readonly cx: number
  readonly cy: number
  readonly difference: number
}

/** The bounds of the pixels whose alpha is above the minimum, or null when there are none. */
function opaqueBounds(layer: Raster): { x1: number; y1: number; x2: number; y2: number } | null {
  let x1 = layer.w
  let y1 = layer.h
  let x2 = -1
  let y2 = -1
  for (let y = 0; y < layer.h; y++) {
    for (let x = 0; x < layer.w; x++) {
      if (layer.data[(y * layer.w + x) * 4 + 3]! <= FIT_ALPHA_MIN) continue
      if (x < x1) x1 = x
      if (x > x2) x2 = x
      if (y < y1) y1 = y
      if (y > y2) y2 = y
    }
  }
  return x2 < 0 ? null : { x1, y1, x2: x2 + 1, y2: y2 + 1 }
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000

function boxes(share: { x1: number; y1: number; x2: number; y2: number }, size: { width: number; height: number }): { px: LayerFitBox; normalized: LayerFitBox } {
  return {
    px: { x1: Math.round(share.x1 * size.width), y1: Math.round(share.y1 * size.height), x2: Math.round(share.x2 * size.width), y2: Math.round(share.y2 * size.height) },
    normalized: { x1: round3(share.x1 * 1000), y1: round3(share.y1 * 1000), x2: round3(share.x2 * 1000), y2: round3(share.y2 * 1000) },
  }
}

/** The confidence a difference reads as: 1 for the same pixels, 0 at twice the most a match may differ. */
export function fitConfidence(difference: number): number {
  if (!Number.isFinite(difference)) return 0
  return Math.round(Math.max(0, Math.min(1, 1 - difference / (2 * FIT_MAX_DIFFERENCE))) * 1000) / 1000
}

const NOT_PLACED = (reason: NonNullable<LayerFit["reason"]>, confidence = 0): LayerFit => ({ placed: false, confidence, reason })

/** A fit with the differences it was decided on (0 to 1, lower is closer): the best place the search found, and the layer's own place. */
export interface LayerFitMeasure {
  readonly fit: LayerFit
  readonly searched?: number
  readonly own?: number
  /** The closest far-off second place, when the search kept one. */
  readonly rival?: number
}

export interface FitOptions {
  /** The moment (Date.now()) the search must stop by; past it the layer is flagged `budget`. */
  readonly deadlineAt?: number
  /** How long this layer's search may take from now (default `FIT_LAYER_BUDGET_MS`). */
  readonly budgetMs?: number
}

/**
 * Where one layer's element sits in the picture. Answers a flagged entry, never
 * a throw, for a layer with no opaque pixels, one that matches nowhere, one
 * that could not be read and one whose search ran out of time.
 */
export async function fitLayer(picture: FitPicture, layerBytes: FitInput, opts: FitOptions = {}): Promise<LayerFit> {
  return (await measureLayerFit(picture, layerBytes, opts)).fit
}

/** `fitLayer`, with the differences behind its answer. */
export async function measureLayerFit(picture: FitPicture, layerBytes: FitInput, opts: FitOptions = {}): Promise<LayerFitMeasure> {
  const deadlineAt = Math.min(opts.deadlineAt ?? Number.POSITIVE_INFINITY, Date.now() + (opts.budgetMs ?? FIT_LAYER_BUDGET_MS))
  const inTime = (): void => {
    if (Date.now() > deadlineAt) throw new FitBudgetError()
  }
  try {
    inTime()
    const meta = await sharp(layerBytes, DECODE).metadata()
    const layerWidth = meta.autoOrient?.width ?? meta.width
    const layerHeight = meta.autoOrient?.height ?? meta.height
    if (!layerWidth || !layerHeight) return { fit: NOT_PLACED("error") }
    // A layer of another shape does not cover the picture's scene: its places are not the picture's.
    const shape = (layerWidth / layerHeight) / (picture.width / picture.height)
    if (Math.abs(shape - 1) > FIT_SHAPE_TOLERANCE) return { fit: NOT_PLACED("shape") }
    const top = picture.levels[picture.levels.length - 1]!
    // The layer on the picture's canvas: both cover the same scene.
    const layer: Raster = {
      data: await sharp(layerBytes, DECODE).rotate().ensureAlpha().toColourspace("srgb").resize(top.w, top.h, { fit: "fill" }).timeout(TIMED).raw().toBuffer(),
      w: top.w,
      h: top.h,
    }
    inTime()
    const b = opaqueBounds(layer)
    if (!b) return { fit: NOT_PLACED("empty") }
    const bw = b.x2 - b.x1
    const bh = b.y2 - b.y1
    if ((bw * bh) / (top.w * top.h) < FIT_MIN_AREA_SHARE) return { fit: NOT_PLACED("empty") }
    const cut: Raster = {
      data: await sharp(layer.data, { raw: { width: top.w, height: top.h, channels: 4 } }).extract({ left: b.x1, top: b.y1, width: bw, height: bh }).timeout(TIMED).raw().toBuffer(),
      w: bw,
      h: bh,
    }
    // The element's bounds and centre, in shares of the canvas.
    const source = { x1: b.x1 / top.w, y1: b.y1 / top.h, x2: b.x2 / top.w, y2: b.y2 / top.h }
    const identity = { scale: 1, cx: (source.x1 + source.x2) / 2, cy: (source.y1 + source.y2) / 2 }

    /** The element drawn at `scale` on a level's canvas: its size there, in whole pixels. */
    const sizeAt = (pic: Raster, scale: number): { w: number; h: number } => ({ w: Math.max(1, Math.round((bw * scale * pic.w) / top.w)), h: Math.max(1, Math.round((bh * scale * pic.h) / top.h)) })

    // ---- Coarse: every scale, every place wholly inside the picture. A small
    // element starts one size up, where it still has pixels to compare.
    const startAt = Math.min(bw, bh) * (FIT_LEVELS[0] / FINEST) < COARSE_MIN_SIDE ? 1 : 0
    const ratio = Math.pow(FIT_SCALE_MAX / FIT_SCALE_MIN, 1 / (STEPS - 1))
    const coarse = picture.levels[startAt]!
    let found: Candidate[] = []
    for (let s = 0; s < STEPS; s++) {
      inTime()
      const scale = FIT_SCALE_MIN * Math.pow(ratio, s)
      const size = sizeAt(coarse, scale)
      if (size.w > coarse.w || size.h > coarse.h || size.w < 2 || size.h < 2) continue
      const t = await templateAt(cut, size.w, size.h)
      // A prime stride, so the pixels compared are spread over the element and not down its columns.
      const every = t.n > COARSE_PIXELS ? nextPrime(Math.ceil(t.n / COARSE_PIXELS)) : 1
      // The best few places of this scale that are far from each other: a twin of the element at the same size is one of them.
      const places: Candidate[] = []
      for (let y = 0; y <= coarse.h - size.h; y++) {
        inTime()
        for (let x = 0; x <= coarse.w - size.w; x++) {
          const best = places[0]?.difference ?? Number.POSITIVE_INFINITY
          const worst = places.length === FIT_PLACES_PER_SCALE ? places[places.length - 1]!.difference : Number.POSITIVE_INFINITY
          const d = differenceAt(coarse, t, x, y, Math.min(worst, best + COARSE_PLACE_MARGIN), every)
          if (!Number.isFinite(d)) continue
          const c: Candidate = { scale, cx: (x + size.w / 2) / coarse.w, cy: (y + size.h / 2) / coarse.h, difference: d }
          const near = places.findIndex((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) <= FIT_RIVAL_DISTANCE)
          if (near >= 0) {
            if (d >= places[near]!.difference) continue
            places[near] = c
          } else if (places.length < FIT_PLACES_PER_SCALE) places.push(c)
          else if (d < worst) places[places.length - 1] = c
          else continue
          places.sort((p, q) => p.difference - q.difference)
        }
      }
      const bestOfScale = places[0]?.difference ?? Number.POSITIVE_INFINITY
      for (const c of places) if (c.difference <= bestOfScale + COARSE_PLACE_MARGIN) found.push(c)
    }
    /** The best `keep` candidates, and after them the best few far from the first (its rivals), so they are refined too. */
    const far = (c: Candidate, from: Candidate): boolean =>
      Math.hypot(c.cx - from.cx, c.cy - from.cy) > FIT_RIVAL_DISTANCE || Math.max(c.scale / from.scale, from.scale / c.scale) > FIT_RIVAL_SCALE_RATIO
    const keepBest = (list: readonly Candidate[], keep: number): Candidate[] => {
      const sorted = list.filter((c) => Number.isFinite(c.difference)).sort((p, q) => p.difference - q.difference)
      const kept = sorted.slice(0, keep)
      const first = kept[0]
      if (!first) return kept
      // Rivals far from the best AND from each other: three neighbours of one twin are one rival.
      const rivals: Candidate[] = []
      for (const c of sorted) {
        if (rivals.length === RIVALS_KEPT) break
        if (far(c, first) && rivals.every((r) => far(c, r))) rivals.push(c)
      }
      return [...kept, ...rivals.filter((r) => !kept.includes(r))]
    }
    found = keepBest(found, KEPT[0]!)

    // ---- Refine: each kept candidate at each finer size, a few pixels and a
    // little scale around it; fewer candidates each time.
    const refine = async (pic: Raster, c: Omit<Candidate, "difference">, scales: readonly number[], reach: number): Promise<Candidate> => {
      let best: Candidate = { ...c, difference: Number.POSITIVE_INFINITY }
      for (const scale of scales) {
        inTime()
        if (scale < FIT_SCALE_MIN * 0.97 || scale > FIT_SCALE_MAX * 1.03) continue
        const size = sizeAt(pic, scale)
        if (size.w > pic.w || size.h > pic.h || size.w < 2 || size.h < 2) continue
        const t = await templateAt(cut, size.w, size.h)
        const x0 = Math.round(c.cx * pic.w - size.w / 2)
        const y0 = Math.round(c.cy * pic.h - size.h / 2)
        for (let y = Math.max(0, y0 - reach); y <= Math.min(pic.h - size.h, y0 + reach); y++) {
          for (let x = Math.max(0, x0 - reach); x <= Math.min(pic.w - size.w, x0 + reach); x++) {
            const d = differenceAt(pic, t, x, y, best.difference)
            if (d < best.difference) best = { scale, cx: (x + size.w / 2) / pic.w, cy: (y + size.h / 2) / pic.h, difference: d }
          }
        }
      }
      return best
    }
    let spread = Math.sqrt(ratio)
    for (let li = startAt + 1; li < picture.levels.length; li++) {
      const pic = picture.levels[li]!
      const next: Candidate[] = []
      for (const c of found) next.push(await refine(pic, c, [c.scale / spread, c.scale / Math.sqrt(spread), c.scale, c.scale * Math.sqrt(spread), c.scale * spread], 3))
      found = keepBest(next, KEPT[Math.min(KEPT.length - 1, li - startAt)]!)
      spread = Math.sqrt(spread)
    }
    // ---- Polish: the best one again at the finest size, a little scale and a
    // couple of pixels around it, for as long as that still finds a closer place.
    const polish = async (c: Candidate): Promise<Candidate> => {
      let polished = c
      for (let round = 0; round < POLISH_ROUNDS; round++) {
        const k = polished.scale
        const next = await refine(top, polished, [k * 0.97, k * 0.985, k * 0.9925, k, k * 1.0075, k * 1.015, k * 1.03], 2)
        if (!(next.difference < polished.difference)) break
        polished = next
      }
      return polished
    }
    // The best place and its best rival are both polished, so they are compared alike.
    const first = found[0]
    const firstRival = first ? found.find((c) => far(c, first)) : undefined
    const best = first ? await polish(first) : undefined
    const polishedRival = firstRival ? await polish(firstRival) : undefined
    // The layer's own place, measured at the finest size (a pixel either way: the bounds were read at this size).
    const own = await refine(top, identity, [1], 1)
    // A rival that the polish drew onto the best place is no rival.
    const rival = best && polishedRival && far(polishedRival, best) ? polishedRival : undefined
    const measured = { ...(best ? { searched: best.difference } : {}), ...(Number.isFinite(own.difference) ? { own: own.difference } : {}), ...(rival ? { rival: rival.difference } : {}) }
    if (!best && !Number.isFinite(own.difference)) return { fit: NOT_PLACED("no-match") }

    const ownWins = Number.isFinite(own.difference) && (!best || own.difference <= best.difference + FIT_IDENTITY_SLACK)
    const chosen = ownWins ? { ...identity, difference: own.difference } : best!
    const confidence = fitConfidence(chosen.difference)
    if (chosen.difference > FIT_MAX_DIFFERENCE) return { fit: NOT_PLACED("no-match", confidence), ...measured }
    // Two far-apart places that match alike: neither is the element's for sure. The layer's own place is never doubted this way.
    if (!ownWins && rival && rival.difference <= chosen.difference * FIT_RIVAL_RATIO + FIT_RIVAL_SLACK) return { fit: NOT_PLACED("ambiguous", confidence), ...measured }

    const halfW = ((source.x2 - source.x1) * chosen.scale) / 2
    const halfH = ((source.y2 - source.y1) * chosen.scale) / 2
    const from = boxes(source, { width: layerWidth, height: layerHeight })
    const to = ownWins
      ? boxes(source, picture)
      : boxes({ x1: chosen.cx - halfW, y1: chosen.cy - halfH, x2: chosen.cx + halfW, y2: chosen.cy + halfH }, picture)
    return { fit: { placed: true, confidence, source: from.px, sourceNormalized: from.normalized, box: to.px, boxNormalized: to.normalized }, ...measured }
  } catch (err) {
    return { fit: NOT_PLACED(err instanceof FitBudgetError ? "budget" : "error") }
  }
}

export interface FitLayersOptions {
  /** How long every layer may take together (default `FIT_JOB_CEILING_MS`). */
  readonly budgetMs?: number
  /** How long one layer's search may take (default `FIT_LAYER_BUDGET_MS`). */
  readonly layerBudgetMs?: number
  /** The moment (Date.now()) everything must stop by, when the caller's own deadline is sooner. */
  readonly deadlineAt?: number
  /** Called after each layer that was loaded, fitted or not (its place in the list): the caller lets its file go. */
  readonly onLayerDone?: (index: number) => Promise<void> | void
}

/**
 * The fit of every layer of one job, in order, on the calling thread (a run's
 * delivery uses `fitLayersInThread`, layer-fit-thread.ts, which answers the
 * same way): `loadPicture` and each layer's
 * loader are called here, so a file that cannot be fetched is a flagged layer.
 * One deadline for all of them; a layer reached after it is flagged `budget`
 * without being read. Never throws.
 */
export async function fitLayers(
  loadPicture: () => Promise<FitInput>,
  layers: ReadonlyArray<() => Promise<FitInput>>,
  opts: FitLayersOptions = {},
): Promise<LayerFit[]> {
  const deadlineAt = Math.min(opts.deadlineAt ?? Number.POSITIVE_INFINITY, Date.now() + (opts.budgetMs ?? FIT_JOB_CEILING_MS))
  let picture: FitPicture
  try {
    picture = await prepareFitPicture(await loadPicture())
  } catch {
    return layers.map(() => NOT_PLACED("error"))
  }
  const fits: LayerFit[] = []
  for (const [index, load] of layers.entries()) {
    if (Date.now() > deadlineAt) {
      fits.push(NOT_PLACED("budget"))
      continue
    }
    try {
      fits.push(await fitLayer(picture, await load(), { deadlineAt, ...(opts.layerBudgetMs !== undefined ? { budgetMs: opts.layerBudgetMs } : {}) }))
    } catch {
      fits.push(NOT_PLACED("error"))
    }
    try {
      await opts.onLayerDone?.(index)
    } catch {
      // The caller's tidying never changes a fit.
    }
  }
  return fits
}
