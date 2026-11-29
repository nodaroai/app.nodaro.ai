import sharp from "sharp"

/**
 * Where one row of a sheet ends and the next begins. An image model asked for
 * equal rows does not always draw them, so a cut at equal heights can go through
 * a head; this looks for the empty band between the rows instead.
 */
export interface RowCuts {
  /** The first pixel row of every row after the first, in the image's own pixels. */
  readonly cuts: readonly number[]
  /** False when a boundary had no clear band and was left at the equal height. */
  readonly found: boolean
}

/** Most columns the picture is squeezed to, never enlarged; the height is kept, so a cut is exact. */
const MAX_SAMPLE_WIDTH = 512
/**
 * The tallest picture that is read line by line. Every line is held in memory
 * and sorted on the event loop, and a plain picture hundreds of thousands of
 * lines tall is a small file; above this a sheet is cut at its equal lines.
 */
export const MAX_SCANNED_HEIGHT = 8192
/** How far from the equal line a boundary may be, as a part of a row's height. */
const REACH = 0.25
/** The most a color channel varies along an empty line (lighting, noise). */
const MAX_SPREAD = 48
/** Part of a line ignored at each end of its values: specks, never a head. */
const IGNORED = 0.005
/** Shortest empty band, as a part of the image height. */
const MIN_BAND = 0.004
/** A picture cut off by its panel ends on one straight line at least this wide. */
const STRAIGHT_EDGE = 0.2
const EDGE_STEP = 40
/** Pixel rows a resampled edge may be spread over. */
const EDGE_ROWS = 3

interface Sample {
  readonly data: Buffer
  readonly width: number
}

interface Band {
  readonly start: number
  readonly end: number
}

function isEmptyLine({ data, width }: Sample, y: number): boolean {
  const skip = Math.floor(width * IGNORED)
  for (let channel = 0; channel < 3; channel++) {
    const values = new Uint8Array(width)
    for (let x = 0; x < width; x++) values[x] = data[(y * width + x) * 3 + channel]!
    values.sort()
    if (values[width - 1 - skip]! - values[skip]! > MAX_SPREAD) return false
  }
  return true
}

function longestEmptyBand(sample: Sample, from: number, to: number): Band | null {
  let best: Band | null = null
  let start = -1
  for (let y = from; y <= to; y++) {
    const empty = y < to && isEmptyLine(sample, y)
    if (empty && start < 0) start = y
    if (!empty && start >= 0) {
      if (!best || y - start > best.end - best.start) best = { start, end: y }
      start = -1
    }
  }
  return best
}

/** Whether the pictures above the band end on one straight line, i.e. at their panel's edge. */
function endsOnStraightLine({ data, width }: Sample, y: number): boolean {
  const above = y - EDGE_ROWS
  if (above < 0) return false
  let changed = 0
  for (let x = 0; x < width; x++) {
    const a = (above * width + x) * 3
    const b = (y * width + x) * 3
    if ([0, 1, 2].some((c) => Math.abs(data[a + c]! - data[b + c]!) > EDGE_STEP)) changed++
  }
  return changed >= width * STRAIGHT_EDGE
}

function cutInBand(sample: Sample, band: Band): number {
  return endsOnStraightLine(sample, band.start) ? band.start : Math.round((band.start + band.end) / 2)
}

/** The boundaries between `rows` rows of a sheet, near their equal heights. */
export async function findRowCuts(image: Buffer, rows: number): Promise<RowCuts> {
  if (rows < 2) return { cuts: [], found: true }
  const { height, width: fullWidth } = await sharp(image).metadata()
  if (!height || !fullWidth) throw new Error("Could not read image dimensions")
  const rowHeight = height / rows
  const equalLine = (i: number): number => Math.floor(rowHeight) * (i + 1)
  if (height > MAX_SCANNED_HEIGHT) {
    return { cuts: Array.from({ length: rows - 1 }, (_, i) => equalLine(i)), found: false }
  }
  const width = Math.min(MAX_SAMPLE_WIDTH, fullWidth)
  const data = await sharp(image)
    .flatten({ background: "#ffffff" })
    .resize(width, height, { fit: "fill" })
    .toColourspace("srgb")
    .raw()
    .toBuffer()
  const sample: Sample = { data, width }

  const boundaries = Array.from({ length: rows - 1 }, (_, i) => {
    const equal = equalLine(i)
    const from = Math.max(0, Math.round(equal - rowHeight * REACH))
    const to = Math.min(height, Math.round(equal + rowHeight * REACH))
    const band = longestEmptyBand(sample, from, to)
    // A band that fills the whole reach holds nothing to tell one row from the next.
    const usable = band && band.end - band.start >= height * MIN_BAND && !(band.start === from && band.end === to)
    return usable ? { at: cutInBand(sample, band), found: true } : { at: equal, found: false }
  })
  return { cuts: boundaries.map((b) => b.at), found: boundaries.every((b) => b.found) }
}
