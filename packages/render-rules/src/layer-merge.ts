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
 *   - A layer partly outside the base is cropped by the compositor; one wholly
 *     outside it is left out (`layerMergePlacement` answers null).
 *   - `layersToMerge` keeps only the layers at those places in the list
 *     (1-based); none, or an empty list, keeps every layer.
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

/** The sentence a refused run answers with. */
export function layerMergeProblemText(problem: LayerMergeProblem): string {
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
  }
}

/** One layer data entry, as far as a merge reads it. */
interface Entry {
  readonly url?: string
  readonly baseUrl?: string
  readonly zIndex?: number
  readonly box?: unknown
  readonly boxNormalized?: unknown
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
}

/**
 * The layers a run draws, bottom to top, or why it cannot run. The one rule
 * the route, the workflow payload and the editor read a request with.
 */
export function layerMergePlan(request: LayerMergeRequest): { readonly layers: readonly LayerMergeLayer[] } | { readonly problem: LayerMergeProblem } {
  const parsed = entriesOf(request.layerData)
  if (!Array.isArray(parsed)) return { problem: parsed }
  const selection = selectionOf(request.layersToMerge)
  if (selection !== undefined && !Array.isArray(selection)) return { problem: selection as LayerMergeProblem }

  // Data that names this run's base is narrowed to it (an entry that names no base stays).
  const base = text(request.baseUrl)
  const entries = base !== undefined && parsed.some((e) => e.baseUrl === base) ? parsed.filter((e) => e.baseUrl === undefined || e.baseUrl === base) : parsed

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
  const keptCount = kept ? kept.length : count
  if (keptCount > LAYER_MERGE_MAX_LAYERS) return { problem: { code: "too-many-layers", count: keptCount } }

  const layers: LayerMergeLayer[] = []
  for (let i = 0; i < count; i++) {
    const position = i + 1
    if (kept && !kept.includes(position)) continue
    const { url, entry } = rows[i]!
    // Layer data was given, and it says nothing of this layer: a mistake to say (a link that does not match), never a layer to stretch.
    if (!entry && parsed.length > 0) return { problem: { code: "layer-unmatched", position } }
    const boxNormalized = boxOf(entry?.boxNormalized)
    const box = boxNormalized ? undefined : boxOf(entry?.box)
    // A box that was given but is no rectangle is a mistake to say, never a layer to stretch over the whole picture.
    if (!boxNormalized && !box && (entry?.boxNormalized !== undefined || entry?.box !== undefined)) return { problem: { code: "box-invalid", position } }
    if (!boxInRange(boxNormalized, box)) return { problem: { code: "box-out-of-range", position } }
    layers.push({ url, position, zIndex: entry?.zIndex ?? position, ...(boxNormalized ? { boxNormalized } : {}), ...(box ? { box } : {}) })
  }
  // Lowest first; Array.prototype.sort is stable, so equal ones keep the list's order.
  return { layers: [...layers].sort((a, b) => a.zIndex - b.zIndex) }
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
  if (left >= base.w || top >= base.h || left + width <= 0 || top + height <= 0) return null
  return { left, top, width, height }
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
