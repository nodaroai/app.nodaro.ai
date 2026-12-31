/**
 * Merge Layers (decided 2026-12-28): a base picture and its layers drawn back
 * into one picture. These are the rules every lane reads alike: the editor (the
 * node and its run) and the server (the route, the workflow payload, the
 * worker). Pure, with no node type in it.
 *
 * Which layers, and where each goes:
 *   - The layers are the layer files a request lists, or, when it lists none,
 *     the layers its layer data names (each entry's `url`).
 *   - A layer's data is the entry with the SAME `url`, never the entry at the
 *     same place in the list; only when no entry carries a `url` at all is the
 *     data read by place. A file whose link differs from its entry's only past
 *     the `?` or `#` (a signed copy of the same file) still takes that entry.
 *   - With layer data given, every layer drawn must have an entry: a listed
 *     file no entry names is refused, naming it, never stretched over the
 *     whole picture by mistake. A list with no layer data at all keeps the
 *     whole-picture reading.
 *   - Layer data that names the base each layer was cut from (`baseUrl`) is
 *     narrowed to the run's base when any entry names it, so the data of a run
 *     over several pictures yields this picture's layers only. Data that names
 *     no such base is used whole (one split's layers on another picture).
 *   - A layer with a box is scaled to it: its `boxNormalized` (0 to 1000 of the
 *     base's width and height), else its `box` (the base's pixels). A layer
 *     with no data, or no box, is stretched over the whole base. A box far
 *     outside the picture is refused.
 *   - The layers are drawn in `zIndex` order, lowest first; a layer with none
 *     takes its place in the list, and equal ones keep the list's order.
 *   - A layer whose data carries a fit that placed it (`fit`, written by a
 *     split whose model returns whole-canvas layers; decided 2026-12-29) is
 *     drawn by the fit instead of its box: the layer's file scaled and moved so
 *     the element's bounds in the file (`fit.sourceNormalized`) land on its
 *     bounds in the picture (`fit.boxNormalized`), only the part of the file
 *     that lands on the picture being drawn (`layerFitDraw`). A fit that did
 *     not place the layer, or one that cannot be read, changes nothing: the
 *     layer is drawn by its box, as returned. A fit that leaves the layer
 *     where it is draws it exactly as a layer without one.
 *   - A layer partly outside the base is cropped by the compositor; one wholly
 *     outside it is left out (`layerMergePlacement` answers null).
 *   - `layersToMerge` keeps only the layers at those places in the list
 *     (1-based); none, or an empty list, keeps every layer.
 *
 * An edit (decided 2026-12-30) is a picture composed from the layers by hand
 * (`edit`, `LayerMergeEdit`); a request without one is read exactly as above:
 *   - `edit.layers` lists the layers of the picture, bottom to top, each named
 *     by its place in the layer list (`key`, 1-based). Only the layers it lists
 *     are drawn, in its order (the first lowest), whatever their `zIndex`: the
 *     list may hold the layers of several splits, whose `zIndex` values collide.
 *     With `edit.layers`, the layer data is used whole (never narrowed to the
 *     run's base), and `layersToMerge` is refused: the edit says which layers.
 *   - An entry with `visible: false` is left out. An edit that leaves no layer
 *     to draw is refused.
 *   - An entry's `box` (0 to 1000 of the base, within the bounds a
 *     `boxNormalized` may have) is where the layer is drawn instead of its own
 *     box or its fit's: what the layer draws (its whole file, or the part its
 *     fit names) is scaled to it. An entry without one is drawn where a
 *     request with no edit draws it.
 *   - An entry's `part` (decided 2026-12-31; 0 to 1000 of the layer's OWN
 *     file, inside it, each side at least `LAYER_MERGE_PART_MIN_SIZE`) is the
 *     part of the layer's file that is drawn: that part is cut out of the file
 *     and scaled to the entry's `box`, so the box is the box of what is seen
 *     (an element in a whole-canvas layer), not of the file. It is measured on
 *     the whole file as it is stored, whatever the layer's fit says, and takes
 *     the place of the part a fit names: with `part`, the fit is not read for
 *     that layer. It needs a `box` in the same entry (a part with no box of its
 *     own is refused: the layer's own box is the whole file's). An entry
 *     without `part` is drawn exactly as before.
 *   - An entry's `rotation` (degrees, -180 to 180, positive clockwise) turns
 *     the layer about the centre of the box it is drawn into, after it is
 *     scaled to that box (`layerMergeDraw`).
 *   - `edit.backgroundHidden` leaves the base out: the picture is the base's
 *     size, transparent wherever no layer is drawn (a PNG).
 */

/** The most layers one run draws: the most a split returns (99 layers), and one more. */
export const LAYER_MERGE_MAX_LAYERS = 100

/** The most layer data entries one request may carry (a run over several pictures hands on every picture's). */
export const LAYER_MERGE_MAX_ENTRIES = 5000

/** A `boxNormalized` corner may sit at most one whole picture outside the base, on any side (the base is 0 to 1000). */
export const LAYER_MERGE_NORMALIZED_MIN = -1000
export const LAYER_MERGE_NORMALIZED_MAX = 2000

/**
 * How far from the base's origin a corner of a pixel `box` may sit, either way.
 * A pixel box is measured on the base as it was sent, whose size the request
 * does not say, so this only refuses a number no picture has; what a box
 * comes to on the real base (its long side, the pixels of a run's boxes
 * together) is judged by the run, which knows the base.
 */
export const LAYER_MERGE_MAX_BOX_COORDINATE = 65_536

/**
 * The least an edit's `part` may measure, each way, on the 0 to 1000 scale of
 * the layer's file: a thousandth of the file's width and of its height. On a
 * file of 1000 pixels or more that is a pixel or more; on a smaller one the
 * cut is still at least one whole pixel (`layerMergeSourceRect`).
 */
export const LAYER_MERGE_PART_MIN_SIZE = 1

/**
 * Whether a box is a part of a layer's file an edit may name: four finite
 * numbers, inside the file (0 to 1000), each side at least
 * `LAYER_MERGE_PART_MIN_SIZE`. The one rule of every place that takes a part.
 */
export function layerMergePartValid(value: unknown): value is LayerMergeBox {
  const part = boxOf(value)
  if (!part) return false
  if (Math.min(part.x1, part.y1) < 0 || Math.max(part.x2, part.y2) > 1000) return false
  return part.x2 - part.x1 >= LAYER_MERGE_PART_MIN_SIZE && part.y2 - part.y1 >= LAYER_MERGE_PART_MIN_SIZE
}

/** How far a layer may be turned, either way, in degrees. */
export const LAYER_MERGE_MAX_ROTATION = 180

export const LAYER_MERGE_FORMATS = ["png", "jpeg"] as const
export type LayerMergeFormat = (typeof LAYER_MERGE_FORMATS)[number]
export const LAYER_MERGE_DEFAULT_FORMAT: LayerMergeFormat = "png"

/** The format a run writes: the one named when it is one of the two, else PNG. */
export function layerMergeFormat(value: unknown): LayerMergeFormat {
  return (LAYER_MERGE_FORMATS as readonly unknown[]).includes(value) ? (value as LayerMergeFormat) : LAYER_MERGE_DEFAULT_FORMAT
}

/** A box on the base picture: its corners, x1/y1 the top left. */
export interface LayerMergeBox {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

/** One layer to draw: its file, its place in the layer list (1-based), its stacking order and its box, when it has one. */
export interface LayerMergeLayer {
  readonly url: string
  readonly position: number
  readonly zIndex: number
  /** On a 0 to 1000 scale of the base's width and height. */
  readonly boxNormalized?: LayerMergeBox
  /** In the base's pixels. Read only when there is no `boxNormalized`. */
  readonly box?: LayerMergeBox
  /**
   * The part of the layer's file that is drawn into the box, on a 0 to 1000
   * scale of the file's own width and height. On a layer a fit moved
   * (`layerFitDraw`), or one whose edit names its part (`part`); absent = the
   * whole file.
   */
  readonly sourceNormalized?: LayerMergeBox
  /**
   * Degrees the layer is turned about the centre of its box, positive
   * clockwise, after it is scaled to the box (`layerMergeDraw`). Only on a
   * layer an edit turned; absent = not turned.
   */
  readonly rotation?: number
}

/** One layer of an edit: which layer (`key`, its 1-based place in the layer list), and how it is drawn. */
export interface LayerMergeEditLayer {
  readonly key: number
  /** False leaves the layer out. Absent = drawn. */
  readonly visible?: boolean
  /** Where the layer is drawn, 0 to 1000 of the base, instead of its own box or its fit's. */
  readonly box?: LayerMergeBox
  /**
   * The part of the layer's own file that is drawn into `box`, 0 to 1000 of
   * that file (inside it), in place of the whole file or the part its fit
   * names. Only with `box`. Absent = what the layer draws without an edit.
   */
  readonly part?: LayerMergeBox
  /** Degrees about the centre of the box it is drawn into, positive clockwise, -180 to 180. */
  readonly rotation?: number
}

/** A picture composed from the layers by hand. */
export interface LayerMergeEdit {
  /** True leaves the base out: the picture is transparent wherever no layer is drawn. */
  readonly backgroundHidden?: boolean
  /** The layers of the picture, bottom to top. Absent = every layer, as a request with no edit draws them. */
  readonly layers?: readonly LayerMergeEditLayer[]
}

// =============================================================================
// A LAYER'S FIT (decided 2026-12-29) — where its element sits in the picture
// it was cut from, found by the split for a model that returns every layer as
// a whole transparent canvas (the element can come back enlarged and moved in
// it). Written on each layer data entry as `fit`; read here by every merge:
// the server's and, with the same arithmetic, one drawn in a browser.
// =============================================================================

/** A box as a fit writes it: the same corners as a layer's box. */
export type LayerFitBox = LayerMergeBox

/** Why a layer was not placed: it has no opaque pixels, it matches nowhere in the picture, it matches two places alike, its shape is not the picture's, the search ran out of time, or a file could not be read. */
export const LAYER_FIT_REASONS = ["empty", "no-match", "ambiguous", "shape", "budget", "error"] as const
export type LayerFitReason = (typeof LAYER_FIT_REASONS)[number]

/** One layer's fit, as its layer data entry carries it under `fit`. */
export interface LayerFit {
  /** Whether the element was found in the picture. False: draw the layer as returned. */
  readonly placed: boolean
  /** 0 to 1: how closely the element's pixels match the picture at the place chosen (1 = the same pixels). */
  readonly confidence: number
  /** Only when not placed. */
  readonly reason?: LayerFitReason
  /** The element's bounds in the layer's own file, in that file's pixels. Only when placed. */
  readonly source?: LayerFitBox
  /** The same bounds on a 0 to 1000 scale of the file's width and height. */
  readonly sourceNormalized?: LayerFitBox
  /** Where those bounds belong in the picture that was split, in that picture's pixels. Only when placed. */
  readonly box?: LayerFitBox
  /** The same box on a 0 to 1000 scale of the picture's width and height. */
  readonly boxNormalized?: LayerFitBox
}

/** How much a fit may scale a layer, either way: a fit outside it is not read. */
export const LAYER_FIT_MAX_SCALE = 10

/**
 * How a fitted layer is drawn, or null when its fit is not one to draw by (not
 * placed, not readable, or a scale no fit gives): the part of the layer's file
 * to take (`sourceNormalized`, 0 to 1000 of the file) and where it goes on the
 * base (`boxNormalized`, 0 to 1000 of the base).
 *
 * The whole file is scaled and moved by the one transform that carries the
 * element's bounds in the file onto its bounds in the picture, so everything
 * in the file keeps its place around the element; what would land outside the
 * base is left off both rectangles. In a browser this is one
 * `drawImage(file, sx, sy, sw, sh, dx, dy, dw, dh)`: the first four are
 * `sourceNormalized` × the file's size ÷ 1000, the last four `boxNormalized` ×
 * the canvas's size ÷ 1000. `moved` is false when the fit leaves the whole
 * file where it is (draw it as a layer without a fit).
 */
export function layerFitDraw(fit: unknown): { readonly sourceNormalized: LayerMergeBox; readonly boxNormalized: LayerMergeBox; readonly moved: boolean } | null {
  if (!isRecord(fit) || fit.placed !== true) return null
  const s = boxOf(fit.sourceNormalized)
  const b = boxOf(fit.boxNormalized)
  if (!s || !b) return null
  if (Math.min(s.x1, s.y1) < 0 || Math.max(s.x2, s.y2) > 1000) return null
  if (!boxInRange(b, undefined)) return null
  const kx = (b.x2 - b.x1) / (s.x2 - s.x1)
  const ky = (b.y2 - b.y1) / (s.y2 - s.y1)
  if (Math.min(kx, ky) < 1 / LAYER_FIT_MAX_SCALE || Math.max(kx, ky) > LAYER_FIT_MAX_SCALE) return null
  // Where the whole file lands on the base, then the part of that on the base.
  const fileX1 = b.x1 - s.x1 * kx
  const fileY1 = b.y1 - s.y1 * ky
  const x1 = Math.max(0, fileX1)
  const y1 = Math.max(0, fileY1)
  const x2 = Math.min(1000, fileX1 + 1000 * kx)
  const y2 = Math.min(1000, fileY1 + 1000 * ky)
  if (!(x2 > x1) || !(y2 > y1)) return null
  const r = (v: number): number => Math.round(v * 1000) / 1000
  const sourceNormalized = { x1: r((x1 - fileX1) / kx), y1: r((y1 - fileY1) / ky), x2: r((x2 - fileX1) / kx), y2: r((y2 - fileY1) / ky) }
  const boxNormalized = { x1: r(x1), y1: r(y1), x2: r(x2), y2: r(y2) }
  const whole = (v: LayerMergeBox): boolean => v.x1 === 0 && v.y1 === 0 && v.x2 === 1000 && v.y2 === 1000
  return { sourceNormalized, boxNormalized, moved: !(whole(sourceNormalized) && whole(boxNormalized)) }
}

/**
 * Where a layer's WHOLE file sits on the base, on the 0 to 1000 scale, when the
 * layer draws only a part of it (`sourceNormalized`): the box that part's box
 * is a piece of. It may reach far outside the base. For a surface that clips
 * by itself (an element with hidden overflow): place the whole file at this
 * box and the part drawn lands in the layer's own box. A layer that draws its
 * whole file answers its own `boxNormalized`; undefined when it has none.
 */
export function layerMergeFileBox(layer: Pick<LayerMergeLayer, "boxNormalized" | "sourceNormalized">): LayerMergeBox | undefined {
  const b = layer.boxNormalized
  const s = layer.sourceNormalized
  if (!b || !s) return b
  const kx = (b.x2 - b.x1) / (s.x2 - s.x1)
  const ky = (b.y2 - b.y1) / (s.y2 - s.y1)
  const x1 = b.x1 - s.x1 * kx
  const y1 = b.y1 - s.y1 * ky
  return { x1, y1, x2: x1 + 1000 * kx, y2: y1 + 1000 * ky }
}

/**
 * The part of a layer's file a fitted layer draws, in the file's whole pixels
 * (never empty, never outside the file); the whole file for a layer with no
 * `sourceNormalized`.
 */
export function layerMergeSourceRect(layer: Pick<LayerMergeLayer, "sourceNormalized">, file: { readonly w: number; readonly h: number }): LayerMergeRect {
  const s = layer.sourceNormalized
  if (!s) return { left: 0, top: 0, width: file.w, height: file.h }
  const left = Math.min(Math.max(0, Math.round((s.x1 / 1000) * file.w)), Math.max(0, file.w - 1))
  const top = Math.min(Math.max(0, Math.round((s.y1 / 1000) * file.h)), Math.max(0, file.h - 1))
  const right = Math.min(file.w, Math.max(left + 1, Math.round((s.x2 / 1000) * file.w)))
  const bottom = Math.min(file.h, Math.max(top + 1, Math.round((s.y2 / 1000) * file.h)))
  return { left, top, width: right - left, height: bottom - top }
}

export type LayerMergeProblem =
  | { readonly code: "data-unreadable" }
  | { readonly code: "data-too-long"; readonly count: number }
  | { readonly code: "no-layers" }
  | { readonly code: "too-many-layers"; readonly count: number }
  | { readonly code: "selection-invalid" }
  | { readonly code: "selection-missing"; readonly position: number; readonly count: number }
  | { readonly code: "box-invalid"; readonly position: number }
  | { readonly code: "box-out-of-range"; readonly position: number }
  | { readonly code: "layer-unmatched"; readonly position: number }

/** Why an edit is refused: only a request that carries one can hear these. */
export type LayerMergeEditProblem =
  | { readonly code: "edit-unreadable" }
  | { readonly code: "edit-with-selection" }
  | { readonly code: "edit-too-many-layers"; readonly count: number }
  | { readonly code: "edit-layer-missing"; readonly key: number; readonly count: number }
  | { readonly code: "edit-layer-twice"; readonly key: number }
  | { readonly code: "edit-box-invalid"; readonly key: number }
  | { readonly code: "edit-box-out-of-range"; readonly key: number }
  | { readonly code: "edit-rotation-invalid"; readonly key: number }
  | { readonly code: "edit-part-invalid"; readonly key: number }
  | { readonly code: "edit-part-without-box"; readonly key: number }
  | { readonly code: "edit-nothing-drawn" }

/** The sentence a refused run answers with. */
export function layerMergeProblemText(problem: LayerMergeProblem | LayerMergeEditProblem): string {
  switch (problem.code) {
    case "data-unreadable":
      return "The layer data could not be read: it must be a list of layers, as Split into Layers' Layer data output gives it."
    case "data-too-long":
      return `The layer data lists ${problem.count} entries; the most is ${LAYER_MERGE_MAX_ENTRIES}.`
    case "no-layers":
      return "There are no layers to merge: send the layer files, or layer data that names each layer's file."
    case "too-many-layers":
      return `There are ${problem.count} layers; one run merges at most ${LAYER_MERGE_MAX_LAYERS}. Use Layers to merge to pick fewer.`
    case "selection-invalid":
      return `Layers to merge must be a list of whole numbers from 1 to ${LAYER_MERGE_MAX_LAYERS}, each a layer's place in the list.`
    case "selection-missing":
      return `Layers to merge names layer ${problem.position}, but there ${problem.count === 1 ? "is 1 layer" : `are ${problem.count} layers`}.`
    case "box-invalid":
      return `Layer ${problem.position}'s position box is not a rectangle.`
    case "box-out-of-range":
      return `Layer ${problem.position}'s position box is too large or too far outside the picture.`
    case "layer-unmatched":
      return `The layer data has no entry for layer ${problem.position}: each layer file must be named by an entry's url.`
    case "edit-unreadable":
      return "The edit could not be read: it is { backgroundHidden?, layers? }, each layer { key, visible?, box?, part?, rotation? } with key the layer's place in the layer list."
    case "edit-with-selection":
      return "An edit that lists its layers says which layers are merged: send it without Layers to merge."
    case "edit-too-many-layers":
      return `The edit lists ${problem.count} layers; one run merges at most ${LAYER_MERGE_MAX_LAYERS}.`
    case "edit-layer-missing":
      return `The edit names layer ${problem.key}, but there ${problem.count === 1 ? "is 1 layer" : `are ${problem.count} layers`}.`
    case "edit-layer-twice":
      return `The edit names layer ${problem.key} twice: each layer is listed once.`
    case "edit-box-invalid":
      return `The edit's box for layer ${problem.key} is not a rectangle.`
    case "edit-box-out-of-range":
      return `The edit's box for layer ${problem.key} is too large or too far outside the picture.`
    case "edit-rotation-invalid":
      return `The edit's rotation for layer ${problem.key} must be a number of degrees from -${LAYER_MERGE_MAX_ROTATION} to ${LAYER_MERGE_MAX_ROTATION}.`
    case "edit-part-invalid":
      return `The edit's part for layer ${problem.key} must be a rectangle inside the layer's own file: x1, y1, x2, y2 from 0 to 1000 of the file, each side at least ${LAYER_MERGE_PART_MIN_SIZE}.`
    case "edit-part-without-box":
      return `The edit's part for layer ${problem.key} needs a box in the same layer: the box is where that part is drawn.`
    case "edit-nothing-drawn":
      return "The edit leaves no layer to draw: it hides every layer."
  }
}

/** One layer data entry, as far as a merge reads it. */
interface Entry {
  readonly url?: string
  readonly baseUrl?: string
  readonly zIndex?: number
  readonly box?: unknown
  readonly boxNormalized?: unknown
  readonly fit?: unknown
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v)
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined)
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

/** A box whose corners are numbers and which has an area; undefined for anything else. */
function boxOf(value: unknown): LayerMergeBox | undefined {
  if (!isRecord(value)) return undefined
  const { x1, y1, x2, y2 } = value
  if (!finite(x1) || !finite(y1) || !finite(x2) || !finite(y2)) return undefined
  return x2 > x1 && y2 > y1 ? { x1, y1, x2, y2 } : undefined
}

/**
 * The layer data as a list of entries: an array as sent, or the JSON text a
 * wire carries. Nothing given (undefined, null, "") is an empty list. Every
 * entry is an object (a layer's data, its file under `url`): a bare address is
 * refused, so each file's address sits under a field that names it as one.
 */
function entriesOf(value: unknown): Entry[] | LayerMergeProblem {
  let list: unknown = value
  if (typeof value === "string") {
    if (value.trim() === "") return []
    try {
      list = JSON.parse(value) as unknown
    } catch {
      return { code: "data-unreadable" }
    }
  }
  if (list === undefined || list === null) return []
  if (!Array.isArray(list)) return { code: "data-unreadable" }
  if (list.length > LAYER_MERGE_MAX_ENTRIES) return { code: "data-too-long", count: list.length }
  const entries: Entry[] = []
  for (const item of list) {
    if (isRecord(item)) {
      entries.push({
        url: text(item.url),
        baseUrl: text(item.baseUrl),
        zIndex: finite(item.zIndex) ? item.zIndex : undefined,
        box: item.box ?? undefined,
        boxNormalized: item.boxNormalized ?? undefined,
        ...(item.fit !== undefined && item.fit !== null ? { fit: item.fit } : {}),
      })
    } else return { code: "data-unreadable" }
  }
  return entries
}

/** The places `layersToMerge` keeps, or undefined for every layer; a problem when it is not a list of whole numbers. */
function selectionOf(value: unknown): readonly number[] | undefined | LayerMergeProblem {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) return { code: "selection-invalid" }
  if (value.length === 0) return undefined
  if (value.length > LAYER_MERGE_MAX_LAYERS) return { code: "selection-invalid" }
  for (const n of value) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > LAYER_MERGE_MAX_LAYERS) return { code: "selection-invalid" }
  }
  return [...new Set(value as number[])]
}

/** A link without what follows its `?` or `#`: the file it names, whichever signed copy of it this is. */
function withoutQuery(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

/** Whether a box sits within what a run may be asked to draw: decided by the request alone. */
function boxInRange(boxNormalized: LayerMergeBox | undefined, box: LayerMergeBox | undefined): boolean {
  if (boxNormalized) {
    const { x1, y1, x2, y2 } = boxNormalized
    return Math.min(x1, y1) >= LAYER_MERGE_NORMALIZED_MIN && Math.max(x2, y2) <= LAYER_MERGE_NORMALIZED_MAX
  }
  if (box) {
    const { x1, y1, x2, y2 } = box
    return Math.min(x1, y1) >= -LAYER_MERGE_MAX_BOX_COORDINATE && Math.max(x2, y2) <= LAYER_MERGE_MAX_BOX_COORDINATE
  }
  return true
}

/** What a merge is asked: the base, the layer files (optional when the data names them), the layer data and which layers to keep. */
export interface LayerMergeRequest {
  /** The run's base picture: narrows layer data that names the base of each layer. */
  readonly baseUrl?: string
  readonly layerUrls?: readonly string[]
  /** An array of entries, or the JSON text a wire carries. */
  readonly layerData?: unknown
  readonly layersToMerge?: unknown
  /** A picture composed by hand (`LayerMergeEdit`): an object, or the JSON text a wire carries. Absent = none. */
  readonly edit?: unknown
}

/** An edit as sent, read: its layers in order (undefined when it lists none), or why it cannot be read. */
function editOf(value: unknown): { readonly backgroundHidden: boolean; readonly layers?: readonly LayerMergeEditLayer[] } | LayerMergeEditProblem | undefined {
  let edit: unknown = value
  if (typeof value === "string") {
    if (value.trim() === "") return undefined
    try {
      edit = JSON.parse(value) as unknown
    } catch {
      return { code: "edit-unreadable" }
    }
  }
  if (edit === undefined || edit === null) return undefined
  if (!isRecord(edit)) return { code: "edit-unreadable" }
  const hidden = edit.backgroundHidden
  if (hidden !== undefined && hidden !== null && typeof hidden !== "boolean") return { code: "edit-unreadable" }
  const backgroundHidden = hidden === true
  if (edit.layers === undefined || edit.layers === null) return { backgroundHidden }
  if (!Array.isArray(edit.layers)) return { code: "edit-unreadable" }
  if (edit.layers.length > LAYER_MERGE_MAX_LAYERS) return { code: "edit-too-many-layers", count: edit.layers.length }
  const layers: LayerMergeEditLayer[] = []
  const seen = new Set<number>()
  for (const item of edit.layers as readonly unknown[]) {
    if (!isRecord(item)) return { code: "edit-unreadable" }
    const { key, visible, box, part, rotation } = item
    if (typeof key !== "number" || !Number.isInteger(key) || key < 1) return { code: "edit-unreadable" }
    if (visible !== undefined && visible !== null && typeof visible !== "boolean") return { code: "edit-unreadable" }
    if (seen.has(key)) return { code: "edit-layer-twice", key }
    seen.add(key)
    let readBox: LayerMergeBox | undefined
    if (box !== undefined && box !== null) {
      readBox = boxOf(box)
      if (!readBox) return { code: "edit-box-invalid", key }
      if (!boxInRange(readBox, undefined)) return { code: "edit-box-out-of-range", key }
    }
    let readPart: LayerMergeBox | undefined
    if (part !== undefined && part !== null) {
      if (!layerMergePartValid(part)) return { code: "edit-part-invalid", key }
      if (!readBox) return { code: "edit-part-without-box", key }
      readPart = { x1: part.x1, y1: part.y1, x2: part.x2, y2: part.y2 }
    }
    let turn = 0
    if (rotation !== undefined && rotation !== null) {
      if (!finite(rotation) || Math.abs(rotation) > LAYER_MERGE_MAX_ROTATION) return { code: "edit-rotation-invalid", key }
      turn = rotation
    }
    layers.push({ key, ...(visible === false ? { visible: false } : {}), ...(readBox ? { box: readBox } : {}), ...(readPart ? { part: readPart } : {}), ...(turn !== 0 ? { rotation: turn } : {}) })
  }
  return { backgroundHidden, layers }
}

/**
 * The layers a run draws, bottom to top, or why it cannot run. The one rule
 * the route, the workflow payload and the editor read a request with.
 * `backgroundHidden` is answered only when an edit hides the base, and an
 * edit's own refusals (`LayerMergeEditProblem`) only for a request that
 * carries one.
 */
export function layerMergePlan(request: LayerMergeRequest & { readonly edit?: undefined }): { readonly layers: readonly LayerMergeLayer[] } | { readonly problem: LayerMergeProblem }
export function layerMergePlan(request: LayerMergeRequest): { readonly layers: readonly LayerMergeLayer[]; readonly backgroundHidden?: true } | { readonly problem: LayerMergeProblem | LayerMergeEditProblem }
export function layerMergePlan(request: LayerMergeRequest): { readonly layers: readonly LayerMergeLayer[]; readonly backgroundHidden?: true } | { readonly problem: LayerMergeProblem | LayerMergeEditProblem } {
  const parsed = entriesOf(request.layerData)
  if (!Array.isArray(parsed)) return { problem: parsed }
  const selection = selectionOf(request.layersToMerge)
  if (selection !== undefined && !Array.isArray(selection)) return { problem: selection as LayerMergeProblem }
  const edit = editOf(request.edit)
  if (edit !== undefined && "code" in edit) return { problem: edit }
  const listed = edit?.layers
  if (listed && selection !== undefined) return { problem: { code: "edit-with-selection" } }

  // Data that names this run's base is narrowed to it (an entry that names no base stays). An edit that lists its layers names them itself: its data is used whole.
  const base = text(request.baseUrl)
  const entries = !listed && base !== undefined && parsed.some((e) => e.baseUrl === base) ? parsed.filter((e) => e.baseUrl === undefined || e.baseUrl === base) : parsed

  const urls = (request.layerUrls ?? []).map((u) => text(u)).filter((u): u is string => u !== undefined)
  let rows: Array<{ url: string; entry: Entry | undefined }>
  if (urls.length > 0) {
    const byUrl = entries.some((e) => e.url !== undefined)
    if (!byUrl) rows = urls.map((url, i) => ({ url, entry: entries[i] }))
    else {
      // The exact link first, for every file; then the file a link names, whichever signed copy it is.
      const unused: Array<Entry | undefined> = [...entries]
      const take = (matches: (e: Entry) => boolean): Entry | undefined => {
        const at = unused.findIndex((e) => e !== undefined && matches(e))
        if (at === -1) return undefined
        const entry = unused[at]
        unused[at] = undefined
        return entry
      }
      const exact = urls.map((url) => take((e) => e.url === url))
      rows = urls.map((url, i) => ({ url, entry: exact[i] ?? take((e) => e.url !== undefined && withoutQuery(e.url) === withoutQuery(url)) }))
    }
  } else {
    rows = entries.flatMap((entry) => (entry.url === undefined ? [] : [{ url: entry.url, entry }]))
  }
  if (rows.length === 0) return { problem: { code: "no-layers" } }

  const count = rows.length
  const kept = selection as readonly number[] | undefined
  if (kept) for (const position of kept) if (position > count) return { problem: { code: "selection-missing", position, count } }
  // The cap is on what a run draws. An edit's list says that itself (it is capped where it is read),
  // so the layers it leaves out never count: an edit can draw a few layers of a long joined list.
  const keptCount = kept ? kept.length : count
  if (!listed && keptCount > LAYER_MERGE_MAX_LAYERS) return { problem: { code: "too-many-layers", count: keptCount } }

  if (listed) for (const { key } of listed) if (key > count) return { problem: { code: "edit-layer-missing", key, count } }
  // The layers an edit lists, in its order (the hidden ones left out); else every layer, in the list's.
  const drawn: ReadonlyArray<{ readonly position: number; readonly edited?: LayerMergeEditLayer }> = listed
    ? listed.filter((l) => l.visible !== false).map((l) => ({ position: l.key, edited: l }))
    : rows.map((_, i) => ({ position: i + 1 }))
  if (listed && drawn.length === 0) return { problem: { code: "edit-nothing-drawn" } }

  const layers: LayerMergeLayer[] = []
  for (const [order, { position, edited }] of drawn.entries()) {
    if (kept && !kept.includes(position)) continue
    const { url, entry } = rows[position - 1]!
    // Layer data was given, and it says nothing of this layer: a mistake to say (a link that does not match), never a layer to stretch.
    if (!entry && parsed.length > 0) return { problem: { code: "layer-unmatched", position } }
    const boxNormalized = boxOf(entry?.boxNormalized)
    const box = boxNormalized ? undefined : boxOf(entry?.box)
    // A box that was given but is no rectangle is a mistake to say, never a layer to stretch over the whole picture.
    if (!boxNormalized && !box && (entry?.boxNormalized !== undefined || entry?.box !== undefined)) return { problem: { code: "box-invalid", position } }
    if (!boxInRange(boxNormalized, box)) return { problem: { code: "box-out-of-range", position } }
    // A fit that moved the layer draws it in place of its box; any other fit changes nothing.
    const fitted = entry?.fit !== undefined ? layerFitDraw(entry.fit) : null
    let layer: LayerMergeLayer
    if (fitted?.moved) {
      const s = fitted.sourceNormalized
      const wholeFile = s.x1 === 0 && s.y1 === 0 && s.x2 === 1000 && s.y2 === 1000
      layer = { url, position, zIndex: entry?.zIndex ?? position, boxNormalized: fitted.boxNormalized, ...(wholeFile ? {} : { sourceNormalized: s }) }
    }
    else layer = { url, position, zIndex: entry?.zIndex ?? position, ...(boxNormalized ? { boxNormalized } : {}), ...(box ? { box } : {}) }
    if (!edited) {
      layers.push(layer)
      continue
    }
    // An edit's layer: stacked by its place in the edit, in the edit's box when it gives one (what the layer draws is unchanged), turned when it says so.
    // A part the edit names is what the layer draws, in place of its whole file or the part its fit names (the whole file is no part to cut).
    const { box: _pixelBox, sourceNormalized: fitPart, ...rest } = layer
    const p = edited.part
    const drawnPart = p ? (p.x1 === 0 && p.y1 === 0 && p.x2 === 1000 && p.y2 === 1000 ? undefined : p) : fitPart
    const placed = { ...rest, ...(drawnPart ? { sourceNormalized: drawnPart } : {}) }
    layers.push({
      ...(edited.box ? { ...placed, boxNormalized: edited.box } : layer),
      zIndex: order + 1,
      ...(edited.rotation !== undefined ? { rotation: edited.rotation } : {}),
    })
  }
  const hidden = edit?.backgroundHidden === true ? { backgroundHidden: true as const } : {}
  // An edit's layers are in its own order already.
  if (listed) return { layers, ...hidden }
  // Lowest first; Array.prototype.sort is stable, so equal ones keep the list's order.
  return { layers: [...layers].sort((a, b) => a.zIndex - b.zIndex), ...hidden }
}

/** A layer's place on the base, in whole pixels: its top left corner and its size. */
export interface LayerMergeRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Where a layer is drawn on a base of `base` pixels, or null when no part of
 * it is on the base (the layer is left out). A layer with no box covers the
 * whole base. `boxBase` is the size a pixel `box` was measured on, when the
 * base was scaled since (the same picture, smaller); without it the box is
 * read in the base's own pixels. The rectangle may reach outside the base: the
 * compositor crops it.
 */
export function layerMergePlacement(
  layer: Pick<LayerMergeLayer, "boxNormalized" | "box">,
  base: { readonly w: number; readonly h: number },
  boxBase?: { readonly w: number; readonly h: number },
): LayerMergeRect | null {
  const rect = boxRect(layer, base, boxBase)
  return onBase(rect, base) ? rect : null
}

/** A layer's box on a base of `base` pixels, in whole pixels, wherever it is. */
function boxRect(
  layer: Pick<LayerMergeLayer, "boxNormalized" | "box">,
  base: { readonly w: number; readonly h: number },
  boxBase?: { readonly w: number; readonly h: number },
): LayerMergeRect {
  let x1 = 0
  let y1 = 0
  let x2 = base.w
  let y2 = base.h
  if (layer.boxNormalized) {
    x1 = (layer.boxNormalized.x1 / 1000) * base.w
    y1 = (layer.boxNormalized.y1 / 1000) * base.h
    x2 = (layer.boxNormalized.x2 / 1000) * base.w
    y2 = (layer.boxNormalized.y2 / 1000) * base.h
  } else if (layer.box) {
    const sx = boxBase && boxBase.w > 0 ? base.w / boxBase.w : 1
    const sy = boxBase && boxBase.h > 0 ? base.h / boxBase.h : 1
    x1 = layer.box.x1 * sx
    y1 = layer.box.y1 * sy
    x2 = layer.box.x2 * sx
    y2 = layer.box.y2 * sy
  }
  const left = Math.round(x1)
  const top = Math.round(y1)
  const width = Math.max(1, Math.round(x2) - left)
  const height = Math.max(1, Math.round(y2) - top)
  return { left, top, width, height }
}

/** Whether any part of a rectangle is on the base. */
function onBase(rect: LayerMergeRect, base: { readonly w: number; readonly h: number }): boolean {
  return !(rect.left >= base.w || rect.top >= base.h || rect.left + rect.width <= 0 || rect.top + rect.height <= 0)
}

/** How one layer is drawn on the base: the box it is scaled to, and the turn about that box's centre. */
export interface LayerMergeDraw {
  /** The box the layer is scaled to, before any turn, in the base's whole pixels (`layerMergePlacement`'s rectangle). */
  readonly rect: LayerMergeRect
  /** The centre of `rect`, in the base's pixels (a half when a side is odd): what the layer turns about. */
  readonly centre: { readonly x: number; readonly y: number }
  /** Degrees the layer is turned, positive clockwise; 0 for a layer that is not turned. */
  readonly rotation: number
  /**
   * The upright rectangle that holds the turned box, in whole pixels, centred
   * on `centre`: `rect` itself when the layer is not turned. What a drawing
   * surface needs room for, and what decides whether the layer is on the base.
   */
  readonly bounds: LayerMergeRect
}

/**
 * How a layer is drawn on a base of `base` pixels, turn included, or null when
 * no part of the rectangle that holds it is on the base (the layer is left
 * out). The one placement rule of a merge, for the server and for a merge
 * drawn in a browser alike:
 *
 *   1. `rect` is the layer's box in whole pixels: each corner is its share of
 *      the base (`boxNormalized` ÷ 1000 × the base's width or height), rounded
 *      (`Math.round`); the width and height are the rounded far corner minus
 *      the rounded near one, at least 1. No box = the whole base.
 *   2. The layer (its whole file, or the part `sourceNormalized` names) is
 *      scaled to exactly `rect.width` × `rect.height`.
 *   3. It is then turned by `rotation` degrees, clockwise for a positive
 *      number, about `centre` = (`rect.left` + `rect.width` ÷ 2,
 *      `rect.top` + `rect.height` ÷ 2).
 *
 * On a canvas: `translate(centre.x, centre.y)`, `rotate(rotation × π ÷ 180)`,
 * then `drawImage(file, sx, sy, sw, sh, -rect.width / 2, -rect.height / 2,
 * rect.width, rect.height)`.
 *
 * `bounds` has the turned box's extent, rounded up to whole pixels: its width
 * is ⌈|w·cos| + |h·sin|⌉ and its height ⌈|w·sin| + |h·cos|⌉ (a result within a
 * millionth of a whole number is that number), its corner
 * `Math.round(centre − size ÷ 2)`.
 */
export function layerMergeDraw(
  layer: Pick<LayerMergeLayer, "boxNormalized" | "box" | "rotation">,
  base: { readonly w: number; readonly h: number },
  boxBase?: { readonly w: number; readonly h: number },
): LayerMergeDraw | null {
  const rect = boxRect(layer, base, boxBase)
  const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  const rotation = typeof layer.rotation === "number" && Number.isFinite(layer.rotation) ? layer.rotation : 0
  if (rotation === 0) return onBase(rect, base) ? { rect, centre, rotation: 0, bounds: rect } : null
  const turn = (rotation * Math.PI) / 180
  const cos = Math.abs(Math.cos(turn))
  const sin = Math.abs(Math.sin(turn))
  const whole = (v: number): number => Math.max(1, Math.ceil(v - 1e-6))
  const width = whole(rect.width * cos + rect.height * sin)
  const height = whole(rect.width * sin + rect.height * cos)
  const bounds = { left: Math.round(centre.x - width / 2), top: Math.round(centre.y - height / 2), width, height }
  return onBase(bounds, base) ? { rect, centre, rotation, bounds } : null
}

/** The settings a run sends, read off a node's data or a request: which layers to keep (only when some are named) and the format. */
export interface LayerMergeRunSettings {
  readonly layersToMerge?: readonly number[]
  readonly format: LayerMergeFormat
}

export function layerMergeRunSettings(data: Readonly<Record<string, unknown>> | undefined): LayerMergeRunSettings {
  const selection = data?.layersToMerge
  return {
    ...(Array.isArray(selection) && selection.length > 0 ? { layersToMerge: selection as readonly number[] } : {}),
    format: layerMergeFormat(data?.format),
  }
}
