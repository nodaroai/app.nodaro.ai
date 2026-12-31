/**
 * Merge Layers provider: a base picture and its layers drawn back into one
 * picture, locally with sharp. No AI, no ffmpeg.
 *
 * A layer a split's fit moved (decided 2026-12-29) names the part of its file
 * to draw (`sourceNormalized`): that part is cut out first, then drawn into its
 * box like any other layer. An edit that names a layer's part (`part`, decided
 * 2026-12-31) reaches here the same way, as that layer's `sourceNormalized`.
 *
 * An edit (decided 2026-12-30) may turn a layer and hide the base: a turned
 * layer is scaled to its box first, then turned about the box's centre (its
 * corners left transparent), and a run with the base hidden draws the layers
 * on a clear canvas of the base's size.
 *
 * It is Image Overlay's compositor at pixel boxes: where a layer goes is the
 * shared rule (`layerMergeDraw`, @nodaro/render-rules), and each layer is
 * scaled into its box, cropped to the base and composited by the same steps
 * Image Overlay runs (`rasteriseLayer`, `clipToBase`, `orientedSize`), under
 * the same limits: the download cap per file, the pixel cap per decode, the
 * longest edge of the base and of a layer, the pixels the layers of one job
 * may add up to, and the shared render slot and its timeout.
 *
 * What one run may pull in is bounded as a whole, since a run draws up to 100
 * layers where Image Overlay draws 12:
 *   - each distinct link is downloaded once, however many layers name it;
 *   - the files of one run add up to at most `MERGE_MAX_TOTAL_DOWNLOAD_BYTES`;
 *   - every download of a run ends by one shared deadline
 *     (`MERGE_DOWNLOAD_BUDGET_MS`), and the rest stop when one fails;
 *   - a layer's file is read, scaled to its box and released one layer at a
 *     time: the source files are never all in memory.
 *
 * The output is the base's pixel size once the base fits the limits (a larger
 * base is scaled down first). A layer that cannot be read fails the run with a
 * sentence naming it (its place in the layer list), never a picture with a
 * layer missing.
 */

// @reads-none reads only the base and layer images it downloads into its work dir
import { join } from "node:path"
import { readFile, stat } from "node:fs/promises"
import sharp from "sharp"
import { layerMergeDraw, layerMergeSourceRect, type LayerMergeBox, type LayerMergeFormat, type LayerMergeLayer, type LayerMergeRect } from "@nodaro/render-rules"
import { cleanupWorkDir, createWorkDir, downloadFile, isDownloadByteCapError, withFfmpegSlot } from "../video/ffmpeg-utils.js"
import { DOWNLOAD_TIMEOUT_MS } from "../video/ffmpeg-timeouts.js"
import { settledWithLimit } from "../../lib/settled-with-limit.js"
import { DOWNSCALE_INPUT_PIXEL_CEILING } from "../../lib/image-pixel-fit.js"
import { throwIfJobCancelled } from "../../lib/job-cancellation.js"
import { DOWNLOAD_CONCURRENCY, FIT_TIMEOUT_MS, RENDER_TIMEOUT_MS, clipToBase, fitFileUnderPixels, orientedSize, rasteriseLayer, withTimeout } from "./overlay.js"
import { OVERLAY_MAX_DOWNLOAD_BYTES, OVERLAY_MAX_LAYER_EDGE, OVERLAY_MAX_TOTAL_LAYER_PIXELS, OVERLAY_PIXEL_LIMIT } from "./overlay-contract.js"

/**
 * The bytes the files of one run (the base and every distinct layer file) may
 * add up to: 400 MB. Image Overlay's own worst case is 13 files of 25 MB
 * (325 MB); a run here names up to 101, so the total is bounded by itself
 * rather than by the count. While files download side by side the disk may
 * briefly hold up to one file per extra download slot above it.
 */
export const MERGE_MAX_TOTAL_DOWNLOAD_BYTES = 400 * 1024 * 1024

/**
 * How long every download of one run has, together: 8 minutes. With the two
 * scale-down steps (2 minutes each at most) and the render (3 minutes at most)
 * a job's own work ends within 15 minutes, well inside the default job ceiling.
 */
export const MERGE_DOWNLOAD_BUDGET_MS = 8 * 60_000

export interface LayerMergeParams {
  readonly imageUrl: string
  /** The layers to draw, bottom to top (`layerMergePlan`). */
  readonly layers: readonly LayerMergeLayer[]
  readonly format: LayerMergeFormat
  /** True leaves the base out: the layers are drawn on a clear canvas of its size. */
  readonly backgroundHidden?: boolean
  /** The work dir's name prefix (the caller's job type). */
  readonly workDirPrefix: string
}

export interface LayerMergeRender {
  readonly outputPath: string
  readonly width: number
  readonly height: number
  /** How many layers were drawn. */
  readonly drawn: number
  /** The places (1-based) of the layers left out because no part of them is on the base. */
  readonly skipped: readonly number[]
}

/** One layer ready to draw: how to read its source bytes, and its pixel box on the base. */
export interface BoxedLayer {
  /** Reads the layer's file. Called when the layer is drawn, so only one layer's source is held at a time. */
  readonly load: () => Promise<Buffer>
  readonly box: LayerMergeRect
  /** Its place in the layer list (1-based), for a sentence about it. */
  readonly position: number
  /** The part of the file drawn into the box (a fitted layer, `layerFitDraw`), 0 to 1000 of the file; absent = the whole file. */
  readonly sourceNormalized?: LayerMergeBox
  /** Degrees the layer is turned about its box's centre, positive clockwise, after it is scaled to the box; absent = not turned. */
  readonly rotation?: number
}

const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 }

/** The part of a fitted layer's file that is drawn, cut out of it (after its EXIF orientation) as a PNG. */
async function cutSource(bytes: Buffer, sourceNormalized: LayerMergeBox): Promise<Buffer> {
  const rect = layerMergeSourceRect({ sourceNormalized }, await orientedSize(bytes))
  // One pass: the orientation, then the cut (measured on the picture as it is seen); only the cut is encoded.
  return sharp(bytes, { limitInputPixels: OVERLAY_PIXEL_LIMIT }).rotate().extract(rect).ensureAlpha().png().toBuffer()
}

/** A reason without a link in it: a signed link's query is a credential, and a link says nothing a person can act on. */
function reasonOf(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.includes("://") ? "" : ` (${message})`
}

/**
 * Composite `layers` onto `baseBuffer`, in the order given (the first lowest),
 * each stretched to its box, turned when it says so, and cropped to the base.
 * Each layer's file is read, scaled to its box and let go before the next is
 * read. Returns PNG bytes of the base's own size; with `backgroundHidden` the
 * base itself is left out (clear wherever no layer is drawn).
 */
export async function renderBoxedLayers(baseBuffer: Buffer, layers: readonly BoxedLayer[], opts: { readonly backgroundHidden?: boolean } = {}): Promise<Buffer> {
  const base = await orientedSize(baseBuffer)
  const composites: sharp.OverlayOptions[] = []
  for (const layer of layers) {
    const box = { left: layer.box.left, top: layer.box.top, width: layer.box.width, height: layer.box.height }
    const turned = typeof layer.rotation === "number" && layer.rotation !== 0
    // A layer that is not turned and has no part on the base is never read.
    if (!turned && !clipToBase(box, base)) continue
    let png: Buffer
    let placed = box
    try {
      // "stretch" with both sides given: the layer fills its box exactly.
      const file = await layer.load()
      png = await rasteriseLayer(layer.sourceNormalized ? await cutSource(file, layer.sourceNormalized) : file, box, "stretch", true)
      if (turned) {
        // Turned about the box's centre: the turned picture is larger than the box, and sits centred where the box's centre is.
        const out = await sharp(png, { limitInputPixels: OVERLAY_PIXEL_LIMIT }).rotate(layer.rotation, { background: CLEAR }).png().toBuffer({ resolveWithObject: true })
        png = out.data
        placed = {
          left: Math.round(box.left + box.width / 2 - out.info.width / 2),
          top: Math.round(box.top + box.height / 2 - out.info.height / 2),
          width: out.info.width,
          height: out.info.height,
        }
      }
      const clip = clipToBase(placed, base)
      if (!clip) continue
      if (clip.cropLeft !== 0 || clip.cropTop !== 0 || clip.cropWidth !== placed.width || clip.cropHeight !== placed.height) {
        png = await sharp(png, { limitInputPixels: OVERLAY_PIXEL_LIMIT })
          .extract({ left: clip.cropLeft, top: clip.cropTop, width: clip.cropWidth, height: clip.cropHeight })
          .png()
          .toBuffer()
      }
      composites.push({ input: png, left: clip.left, top: clip.top, blend: "over" })
    } catch (err) {
      throw new Error(`Merge Layers: layer ${layer.position} could not be read as a picture${reasonOf(err)}`)
    }
  }
  const out = opts.backgroundHidden
    ? sharp({ create: { width: base.w, height: base.h, channels: 4, background: CLEAR }, limitInputPixels: OVERLAY_PIXEL_LIMIT })
    : sharp(baseBuffer, { limitInputPixels: OVERLAY_PIXEL_LIMIT }).rotate().ensureAlpha()
  return composites.length === 0 ? out.png().toBuffer() : out.composite(composites).png().toBuffer()
}

/**
 * The merged picture's file: PNG as it is, or JPEG with what is still
 * transparent filled white (JPEG has no transparency; a base with clear
 * areas would otherwise come out black there).
 */
export async function writeMerged(png: Buffer, format: LayerMergeFormat, outputPath: string): Promise<void> {
  const out = sharp(png, { limitInputPixels: OVERLAY_PIXEL_LIMIT })
  if (format === "jpeg") await out.flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toFile(outputPath)
  else await out.png().toFile(outputPath)
}

/**
 * The pixel box of every layer on a base of `base` pixels, in drawing order,
 * and the layers left out. Throws when a box is larger than a layer may be, or
 * the boxes add up to more than one job may draw.
 */
export function boxLayers(
  layers: readonly LayerMergeLayer[],
  base: { readonly w: number; readonly h: number },
  boxBase: { readonly w: number; readonly h: number },
): { readonly placed: ReadonlyArray<{ readonly layer: LayerMergeLayer; readonly box: LayerMergeRect }>; readonly skipped: readonly number[] } {
  const placed: Array<{ layer: LayerMergeLayer; box: LayerMergeRect }> = []
  const skipped: number[] = []
  let pixels = 0
  for (const layer of layers) {
    const draw = layerMergeDraw(layer, base, boxBase)
    if (!draw) {
      skipped.push(layer.position)
      continue
    }
    // The box the layer is scaled to; a turned layer is measured by the rectangle that holds it once turned (what is drawn).
    const box = draw.rect
    const held = draw.bounds
    // Both are held to the edge: the box itself is what the layer is scaled to before it is turned,
    // so a long thin box is refused turned as it is refused unturned (never scaled to a smaller one instead).
    if (Math.max(box.width, box.height) > OVERLAY_MAX_LAYER_EDGE) {
      throw new Error(`Merge Layers: layer ${layer.position}'s box is ${box.width}×${box.height} pixels; its long side must be at most ${OVERLAY_MAX_LAYER_EDGE}`)
    }
    if (Math.max(held.width, held.height) > OVERLAY_MAX_LAYER_EDGE) {
      throw new Error(`Merge Layers: layer ${layer.position}'s box, turned, takes ${held.width}×${held.height} pixels; its long side must be at most ${OVERLAY_MAX_LAYER_EDGE}`)
    }
    pixels += held.width * held.height
    if (pixels > OVERLAY_MAX_TOTAL_LAYER_PIXELS) {
      throw new Error(`Merge Layers: the layers add up to more than ${Math.round(OVERLAY_MAX_TOTAL_LAYER_PIXELS / 1e6)} megapixels; merge fewer layers, or a smaller picture`)
    }
    placed.push({ layer, box })
  }
  return { placed, skipped }
}

/**
 * A picture's size as it was sent, after its EXIF orientation, read before any
 * scale-down and under the scale-down's own ceiling (a picture the fit step
 * can scale is one this can measure).
 */
export async function sizeAsSent(bytes: Buffer): Promise<{ w: number; h: number }> {
  const meta = await sharp(bytes, { limitInputPixels: DOWNSCALE_INPUT_PIXEL_CEILING }).metadata()
  const w = meta.autoOrient?.width ?? meta.width
  const h = meta.autoOrient?.height ?? meta.height
  if (!w || !h) throw new Error("it has no size")
  return { w, h }
}

/** One run's downloads: each distinct link once, under one total of bytes and one deadline. */
export interface RunDownloads {
  /** The local file of `url`, downloaded on first ask; `what` names it in a sentence ("the base picture", "layer 3"). */
  fetch(url: string, what: string): Promise<string>
  /** Stops every download still running. */
  stop(): void
}

export function createRunDownloads(
  workDir: string,
  opts: { readonly maxTotalBytes?: number; readonly budgetMs?: number; readonly maxFileBytes?: number } = {},
): RunDownloads {
  const maxTotal = opts.maxTotalBytes ?? MERGE_MAX_TOTAL_DOWNLOAD_BYTES
  const maxFile = opts.maxFileBytes ?? OVERLAY_MAX_DOWNLOAD_BYTES
  const deadlineAt = Date.now() + (opts.budgetMs ?? MERGE_DOWNLOAD_BUDGET_MS)
  const controller = new AbortController()
  const files = new Map<string, Promise<string>>()
  let used = 0
  const tooMuch = () => new Error(`Merge Layers: the base and the layer files add up to more than ${Math.round(maxTotal / (1024 * 1024))} MB; merge fewer layers, or smaller files`)

  const budgetMs = opts.budgetMs ?? MERGE_DOWNLOAD_BUDGET_MS
  const tooLong = () => new Error(`Merge Layers: the downloads took longer than ${Math.round(budgetMs / 60_000)} minutes; merge fewer layers, or smaller files`)
  // The first failure is the run's: it stops the downloads still running, and they answer with it too.
  let failure: Error | undefined
  const fail = (err: Error): Error => {
    failure ??= err
    controller.abort()
    return failure
  }

  async function download(url: string, dest: string, what: string): Promise<string> {
    if (failure) throw failure
    // A cancelled job downloads nothing more, and what it is downloading stops.
    try {
      await throwIfJobCancelled()
    } catch (err) {
      throw fail(err instanceof Error ? err : new Error(String(err)))
    }
    const left = deadlineAt - Date.now()
    if (left <= 0) throw fail(tooLong())
    const room = maxTotal - used
    if (room <= 0) throw fail(tooMuch())
    try {
      // The file's own cap, or what is left of the run's total; the file's own timeout, or what is left of the run's deadline.
      await downloadFile(url, dest, { maxBytes: Math.min(maxFile, room), timeoutMs: Math.min(DOWNLOAD_TIMEOUT_MS, left), signal: controller.signal })
    } catch (err) {
      if (failure) throw failure
      // A file cut short by what is left of the run's total is the total's refusal, not the file's.
      if (room < maxFile && isDownloadByteCapError(err)) throw fail(tooMuch())
      if (deadlineAt - Date.now() <= 0) throw fail(tooLong())
      throw fail(new Error(`Merge Layers: ${what} could not be downloaded${reasonOf(err)}`))
    }
    used += (await stat(dest)).size
    if (used > maxTotal) throw fail(tooMuch())
    return dest
  }

  return {
    fetch(url, what) {
      let file = files.get(url)
      if (!file) {
        file = download(url, join(workDir, `file-${files.size}`), what)
        files.set(url, file)
      }
      return file
    },
    stop: () => controller.abort(),
  }
}

/**
 * Worker entry point. Downloads the base and every layer that lands on it
 * (`downloadFile`: the platform's own link rules and size cap), draws them, and
 * returns the local output path. The caller uploads it and removes the work
 * dir, as with `createImageOverlay`.
 */
export async function createLayerMerge(params: LayerMergeParams): Promise<LayerMergeRender> {
  if (!params.imageUrl) throw new Error("Merge Layers needs a base picture")
  if (params.layers.length < 1) throw new Error("Merge Layers needs at least one layer")

  const workDir = await createWorkDir(params.workDirPrefix)
  const downloads = createRunDownloads(workDir)
  try {
    // The base first, alone: a base that cannot be used must fail before any layer is downloaded.
    const basePath = await downloads.fetch(params.imageUrl, "the base picture")
    let boxBase: { w: number; h: number }
    try {
      // Its size as it was sent: a pixel box in the layer data was measured on it.
      boxBase = await sizeAsSent(await readFile(basePath))
      // A base over the edge or pixel cap is scaled down to fit, under the shared slot (a scale-down decodes the whole picture).
      await withFfmpegSlot(() => fitFileUnderPixels(basePath, OVERLAY_PIXEL_LIMIT, OVERLAY_MAX_LAYER_EDGE), { timeoutMs: FIT_TIMEOUT_MS, label: "Merge Layers fit" })
    } catch (err) {
      throw new Error(`Merge Layers: the base picture could not be read as a picture${reasonOf(err)}`)
    }
    let baseBuffer: Buffer
    let base: { w: number; h: number }
    try {
      baseBuffer = await readFile(basePath)
      base = await orientedSize(baseBuffer)
    } catch (err) {
      throw new Error(`Merge Layers: the base picture could not be read as a picture${reasonOf(err)}`)
    }

    const { placed, skipped } = boxLayers(params.layers, base, boxBase)

    // Each distinct link once: a hundred layers naming one file download it once.
    const downloaded = await settledWithLimit(
      placed.map(({ layer }) => () => downloads.fetch(layer.url, `layer ${layer.position}`)),
      DOWNLOAD_CONCURRENCY,
      { cancelled: false },
    )
    const paths: string[] = []
    for (const r of downloaded) {
      if (r.status === "rejected") throw r.reason instanceof Error ? r.reason : new Error(String(r.reason))
      paths.push(r.value)
    }
    // A layer file over the caps is scaled down to fit, each file once, one at a time and under the shared slot.
    await withFfmpegSlot(async () => {
      const fitted = new Set<string>()
      for (let i = 0; i < paths.length; i++) {
        const path = paths[i]!
        if (fitted.has(path) || path === basePath) continue
        fitted.add(path)
        try {
          await fitFileUnderPixels(path, OVERLAY_PIXEL_LIMIT, OVERLAY_MAX_LAYER_EDGE)
        } catch (err) {
          throw new Error(`Merge Layers: layer ${placed[i]!.layer.position} could not be read as a picture${reasonOf(err)}`)
        }
      }
    }, { timeoutMs: FIT_TIMEOUT_MS, label: "Merge Layers fit" })

    // Read when drawn: one layer's file in memory at a time.
    const boxed: BoxedLayer[] = paths.map((path, i) => ({ load: () => readFile(path), box: placed[i]!.box, position: placed[i]!.layer.position, ...(placed[i]!.layer.sourceNormalized ? { sourceNormalized: placed[i]!.layer.sourceNormalized } : {}), ...(placed[i]!.layer.rotation ? { rotation: placed[i]!.layer.rotation } : {}) }))

    const outputPath = join(workDir, `merged.${params.format === "jpeg" ? "jpg" : "png"}`)
    await withFfmpegSlot(
      () =>
        withTimeout(
          (async () => writeMerged(await renderBoxedLayers(baseBuffer, boxed, params.backgroundHidden ? { backgroundHidden: true } : {}), params.format, outputPath))(),
          RENDER_TIMEOUT_MS,
          "Merge Layers: the merge timed out",
        ),
      { timeoutMs: RENDER_TIMEOUT_MS, label: "Merge Layers render" },
    )
    const meta = await sharp(outputPath).metadata()
    return { outputPath, width: meta.width ?? 0, height: meta.height ?? 0, drawn: boxed.length, skipped }
  } catch (err) {
    // Whatever is still downloading stops with the run.
    downloads.stop()
    await cleanupWorkDir(workDir).catch(() => undefined)
    throw err
  }
}
