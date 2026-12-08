/**
 * Several frames an agent asked for, as one contact sheet: the cells in a
 * grid at most `SHEET_MAX_WIDTH` × `SHEET_MAX_HEIGHT` (what the server takes),
 * each with its time written on it, as one JPEG of at most `SHEET_MAX_BYTES`.
 * Drawn off-screen; a browser that cannot answers no sheet (the frames go on
 * their own).
 */
export const SHEET_MAX_WIDTH = 1280
export const SHEET_MAX_HEIGHT = 2048
export const SHEET_MAX_BYTES = 512 * 1024
const QUALITIES = [0.8, 0.6, 0.4] as const

export interface SheetFrame {
  readonly buffer: ArrayBuffer
  readonly seconds: number
  readonly width: number
  readonly height: number
}

export interface SheetLayout {
  readonly columns: number
  readonly rows: number
  readonly cellWidth: number
  readonly cellHeight: number
  readonly width: number
  readonly height: number
}

/** The grid that shows `count` cells of `width` × `height` largest within the sheet's bounds. */
export function sheetLayout(count: number, width: number, height: number, maxWidth = SHEET_MAX_WIDTH, maxHeight = SHEET_MAX_HEIGHT): SheetLayout {
  let best: SheetLayout | null = null
  for (let columns = 1; columns <= Math.max(1, count); columns++) {
    const rows = Math.ceil(count / columns)
    const scale = Math.min(1, maxWidth / (columns * width), maxHeight / (rows * height))
    const cellWidth = Math.max(1, Math.floor(width * scale))
    const cellHeight = Math.max(1, Math.floor(height * scale))
    const layout = { columns, rows, cellWidth, cellHeight, width: columns * cellWidth, height: rows * cellHeight }
    // Equal cells: the wider sheet (frames side by side read in time order).
    if (!best || cellWidth >= best.cellWidth) best = layout
  }
  return best!
}

/** "m:ss.t": the time a frame shows. */
export function timeLabel(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  const minutes = Math.floor(tenths / 600)
  const rest = (tenths - minutes * 600) / 10
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`
}

export interface SheetDeps {
  readonly decode?: (blob: Blob) => Promise<ImageBitmap>
  readonly makeCanvas?: (width: number, height: number) => OffscreenCanvas
}

/** The sheet as JPEG bytes, or null when it cannot be drawn or stay within `SHEET_MAX_BYTES`. */
export async function composeSheet(frames: readonly SheetFrame[], { decode = (blob) => createImageBitmap(blob), makeCanvas = (w, h) => new OffscreenCanvas(w, h) }: SheetDeps = {}): Promise<ArrayBuffer | null> {
  const first = frames[0]
  if (!first) return null
  try {
    const layout = sheetLayout(frames.length, first.width, first.height)
    const canvas = makeCanvas(layout.width, layout.height)
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.fillStyle = "#000"
    ctx.fillRect(0, 0, layout.width, layout.height)
    const fontSize = Math.max(11, Math.round(layout.cellHeight / 14))
    ctx.font = `600 ${fontSize}px sans-serif`
    ctx.textBaseline = "top"
    for (const [index, frame] of frames.entries()) {
      const x = (index % layout.columns) * layout.cellWidth
      const y = Math.floor(index / layout.columns) * layout.cellHeight
      const bitmap = await decode(new Blob([frame.buffer], { type: "image/jpeg" }))
      ctx.drawImage(bitmap, x, y, layout.cellWidth, layout.cellHeight)
      bitmap.close()
      const label = timeLabel(frame.seconds)
      const pad = Math.round(fontSize / 3)
      ctx.fillStyle = "rgba(0,0,0,0.65)"
      ctx.fillRect(x + pad, y + pad, ctx.measureText(label).width + pad * 2, fontSize + pad * 2)
      ctx.fillStyle = "#fff"
      ctx.fillText(label, x + pad * 2, y + pad * 2)
    }
    for (const quality of QUALITIES) {
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality })
      if (blob.size <= SHEET_MAX_BYTES) return await blob.arrayBuffer()
    }
    return null
  } catch {
    return null
  }
}
