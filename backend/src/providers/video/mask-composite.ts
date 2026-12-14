/**
 * Mask Composite — a foreground video over a background video through a mask
 * video (white = foreground, black = background). Local ffmpeg, no provider:
 * runs with zero API keys in every edition.
 *
 * The render follows the FOREGROUND (size, frame rate, length). The background
 * is fitted to that frame and loops when shorter; the mask is stretched to the
 * frame and holds its last frame when shorter.
 *
 * With `fill` pixelate / blur / solid there is no foreground: the masked area
 * shows the BACKGROUND itself, pixelated or blurred, or one flat mid grey
 * (solid), so the render follows the background
 * (`buildMaskCompositeFillArgs`). The video fill's graph is
 * untouched by that mode. The settings come from
 * `resolveMaskCompositeSettings` (`@nodaro/shared`), the one normaliser every
 * engine calls.
 *
 * `buildMaskCompositeArgs` is a PURE function of the probed inputs, so the
 * graph is unit-tested without ffmpeg; `maskComposite` downloads, probes and
 * runs it. Between the probe and ffmpeg it checks that the run was charged
 * for the leading video it downloaded (`maskCompositeRefusalForCharge`).
 *
 * `faceGrowPct` (an internal child's lever, never a node's): before the
 * render the face mask is widened by that % of each face's height, onto the
 * face's own skin only (mask-face-grow.ts), and the render reads the grown
 * mask in its place. Without it every argv is the one before it existed.
 *
 * `headCover` (an internal child's lever, never a node's; never with
 * `faceGrowPct`): before the render the heads of the tracks it names (every
 * track without seeds) are covered with a plain rounded shape sized from each
 * face (mask-head-cover.ts) on top of the mask as found, and the render reads
 * that mask in its place. Without it every argv is the one before it existed.
 *
 * `workingCopy` (an internal child's ask, routes/mask-composite.ts): the
 * result is encoded as a working copy (working-copy-encode.ts) in the leading
 * video's own pixel format, the graph kept in that format throughout, with
 * its colour tags. Without it every argv is the one before it existed.
 */

import { downloadEditingSource } from "./editing-source.js"
import { join } from "node:path"
import {
  MASK_COMPOSITE_BOUNDS,
  maskCompositeEffectiveAudioSource,
  maskCompositeUsesForeground,
  type MaskCompositeAudioSource,
  type MaskCompositeBackgroundFit,
  type MaskCompositeSettings,
} from "@nodaro/shared/media"
import {
  cleanupWorkDir,
  createWorkDir,
  downloadFile,
  hasAudioStream,
  probeVideoOverlayBase,
  runFfmpeg,
} from "./ffmpeg-utils.js"
import { DEFAULT_FFMPEG_TIMEOUT_MS } from "./ffmpeg-timeouts.js"
import { canvasPeakMemoryMiB } from "./ffmpeg-memory-model.js"
import { ffmpegEffectiveThreads } from "./ffmpeg-threads.js"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { maskCompositeRefusalForCharge } from "../../lib/mask-composite-refusal.js"
import { growFaceMaskVideo, type FaceGrowStats } from "./mask-face-grow-video.js"
import { wideHeadCoverVideo, type HeadCoverVideoStats } from "./mask-head-cover-video.js"
import type { MaskTrackSeed } from "./video-mask-tracks.js"
import { probeMatched, type KeptPixFmt } from "./matched-encode.js"
import {
  withAlphaPlane,
  workingCopyPeakMemoryMiB,
  workingCopyPictureArgs,
  workingCopyPixFmt,
  type WorkingCopySource,
} from "./working-copy-encode.js"

/** What the graph needs to know about the inputs (probed by `maskComposite`). */
export interface MaskCompositeProbe {
  /** Foreground DISPLAY size (rotation applied), any parity. (For pixelate / blur / solid, every
   *  foreground field here describes the BACKGROUND, the video the render follows.) */
  readonly width: number
  readonly height: number
  /** Foreground frame rate as an ffmpeg rational ("30000/1001"), or undefined when it has none. */
  readonly frameRate?: string
  /** Foreground picture length, seconds. */
  readonly durationSec: number
  /** Where the foreground's picture starts on its own clock, seconds (0 for most files). */
  readonly startSec?: number
  /** Foreground frame count, when the container states one: the render's exact length in frames. */
  readonly frameCount?: number
  /** Foreground sample aspect ratio, display orientation (1 = square pixels). */
  readonly sar?: number
  readonly foregroundHasAudio: boolean
  readonly backgroundHasAudio: boolean
}

/** Near-black (≤ this) reads as fully background, near-white (≥ MASK_WHITE) as fully foreground:
 *  covers limited-range encodes (16–235) and compression noise in a binary mask. */
const MASK_BLACK = 24
const MASK_WHITE = 230

const even = (n: number): number => Math.max(2, Math.floor(n / 2) * 2)

/** The mask multiplier, 4 decimals (finer than one 8-bit mask level). */
const opacityFactor = (opacity: number): string => Math.min(1, Math.max(0, opacity)).toFixed(4)

function backgroundFitFilter(fit: MaskCompositeBackgroundFit, w: number, h: number): string {
  switch (fit) {
    case "contain":
      return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`
    case "stretch":
      return `scale=${w}:${h}`
    case "cover":
    default:
      return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`
  }
}

/**
 * Every input is composited on a clock starting at 0: ffmpeg pairs frames by
 * timestamp, and a mask's frame N belongs to the followed video's frame N
 * (Video Mask draws one per decoded frame, starting at 0). Shifting the mask
 * to a picture that starts late instead fails when the start is not a whole
 * number of frames (a 23.976 fps clip starting at 0.041 s): `fps` then snaps
 * the shifted mask onto the next frame, so every frame met the mask before
 * its own and frame 0 met none at all. The picture's own start comes back on
 * the output (`restoreStart`), so it stays where it was against the sound.
 */
const ZERO_CLOCK = "setpts=PTS-STARTPTS"

/**
 * The followed video on the same clock and frame grid as the mask: `fps` puts
 * its frames exactly on the grid the mask's `fps` makes, whatever its own
 * timescale (a 1/90000 or 1/600 file lands a hair before each grid point
 * otherwise, and meets the mask frame before its own).
 */
const leadingClock = (startSec: number, rate: string | undefined): string =>
  `${startSec > 0 ? `${ZERO_CLOCK},` : ""}${rate ? `fps=${rate},` : ""}`

/**
 * Put the rendered picture back at the followed video's own start (nothing
 * for a picture starting at 0). Rounded to whole ticks of the output's
 * timebase: after `fps` a tick is a frame, and setpts would truncate a
 * 0.98-tick offset to nothing.
 */
const restoreStart = (startSec: number): string => (startSec > 0 ? `,setpts=PTS+round(${startSec.toFixed(6)}/TB)` : "")

/**
 * The mask chain: start the mask's clock at 0 (see `ZERO_CLOCK`), stretch it
 * to the frame, normalise its range, then invert / grow / feather.
 */
function maskChain(s: MaskCompositeSettings, w: number, h: number, rate: string | undefined): string {
  const parts = [
    ZERO_CLOCK,
    `scale=${w}:${h}`,
    "setsar=1",
    "format=gray",
    `lut=c0='clip((val-${MASK_BLACK})*255/${MASK_WHITE - MASK_BLACK},0,255)'`,
  ]
  if (s.invertMask) parts.push("negate")
  // dilation / erosion are 3×3 max / min: one pass moves the edge one pixel.
  const morph = s.grow > 0 ? "dilation" : "erosion"
  for (let i = 0; i < Math.abs(s.grow); i++) parts.push(morph)
  if (s.feather > 0) parts.push(`gblur=sigma=${(s.feather / 2).toFixed(2)}`)
  // Opacity scales the finished mask (after invert / grow / feather), so the
  // overlay blends opacity × foreground + (1 − opacity) × background inside it.
  // At 1 nothing is added: the default graph is unchanged.
  if (s.opacity < 1) parts.push(`lut=c0='val*${opacityFactor(s.opacity)}'`)
  if (rate) parts.push(`fps=${rate}`)
  // Hold the last mask frame past its end so a short mask never ends the render.
  parts.push("tpad=stop_mode=clone:stop=-1")
  return parts.join(",")
}

function audioArgs(source: MaskCompositeAudioSource, probe: MaskCompositeProbe): { filter?: string; map: string[] } {
  const fg = probe.foregroundHasAudio
  const bg = probe.backgroundHasAudio
  const pick = source === "mix" ? (fg && bg ? "mix" : fg ? "foreground" : bg ? "background" : "none") : source
  if (pick === "foreground" && fg) return { map: ["-map", "0:a:0"] }
  if (pick === "background" && bg) return { map: ["-map", "1:a:0"] }
  if (pick === "mix") {
    return {
      // Default normalize: each track at half level, so two loud tracks cannot clip.
      filter: "[0:a:0][1:a:0]amix=inputs=2:duration=first:dropout_transition=0[aout]",
      map: ["-map", "[aout]"],
    }
  }
  return { map: [] }
}

/**
 * How the result's picture is written: the delivery encode (4:2:0, CRF 18),
 * or with `workingCopy` (the leading video's pixel format and colour tags)
 * the working copy, its graph in that format. `pix` / `alpha` name the
 * graph's formats; for the delivery encode they are the ones it always had.
 */
function pictureEncode(workingCopy: WorkingCopySource | undefined): { pix: KeptPixFmt; alpha: string; args: string[] } {
  if (!workingCopy) return { pix: "yuv420p", alpha: "yuva420p", args: ["-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p"] }
  const pix = workingCopyPixFmt(workingCopy)
  return { pix, alpha: withAlphaPlane(pix), args: workingCopyPictureArgs(workingCopy) }
}

/**
 * The overlay that lays the masked layer over the background, blending in the
 * graph's own format (`yuv420p` → `format=yuv420`): the background goes in as
 * it is and only the layer carries an alpha plane. With `format=auto` the
 * overlay asked for an alpha plane on the background too, and ffmpeg's
 * converter for it moved the picture through RGB whenever the two inputs'
 * colour tags differed (a blur fill of a tagged clip, a video fill over an
 * untagged one), darkening the background outside the mask by up to 1.4 luma
 * levels on x86. Blending in the background's format converts nothing of it.
 */
const overlayInFormat = (pix: KeptPixFmt): string => `overlay=format=${pix.slice(0, -1)}`

/**
 * The ffmpeg argv for one composite. Inputs: 0 = foreground, 1 = background
 * (looped), 2 = mask. Pure: no I/O.
 */
export function buildMaskCompositeArgs(args: {
  readonly foregroundPath: string
  readonly backgroundPath: string
  readonly maskPath: string
  readonly outputPath: string
  readonly settings: MaskCompositeSettings
  readonly probe: MaskCompositeProbe
  /** The working copy, from the foreground's pixel format and colour tags; absent = the delivery encode. */
  readonly workingCopy?: WorkingCopySource
}): string[] {
  const { settings: s, probe } = args
  const enc = pictureEncode(args.workingCopy)
  // Display size: non-square pixels are squared, so the composite is not stretched.
  const w = even(probe.width * (probe.sar && probe.sar > 0 ? probe.sar : 1))
  const h = even(probe.height)
  const startSec = probe.startSec && probe.startSec > 0 ? probe.startSec : 0
  const rate = probe.frameRate
  const fpsStep = rate ? `,fps=${rate}` : ""
  const audio = audioArgs(s.audioSource, probe)
  const graph = [
    // Every input on a clock starting at 0 (`ZERO_CLOCK`). Overlay emits one frame per background
    // frame, so the background starts with the foreground: a bare background frame never comes first.
    `[0:v]${leadingClock(startSec, rate)}scale=${w}:${h},setsar=1,format=${enc.alpha}[fg]`,
    `[1:v]${ZERO_CLOCK},${backgroundFitFilter(s.backgroundFit, w, h)},setsar=1${fpsStep},format=${enc.pix}[bg]`,
    `[2:v]${maskChain(s, w, h, rate)}[m]`,
    "[fg][m]alphamerge[fga]",
    `[bg][fga]${overlayInFormat(enc.pix)}:shortest=1,format=${enc.pix}${restoreStart(startSec)}[vout]`,
    ...(audio.filter ? [audio.filter] : []),
  ].join(";")
  return [
    "-y",
    "-i", args.foregroundPath,
    "-stream_loop", "-1", "-i", args.backgroundPath,
    "-i", args.maskPath,
    "-filter_complex", graph,
    "-map", "[vout]",
    ...audio.map,
    // The render runs to the foreground's last frame, whatever the other inputs do. The overlay
    // follows the (looped) background, so it can emit one frame past the foreground's end, which
    // `-t`'s rounding alone may keep: the frame count bounds it exactly.
    ...(probe.frameCount ? ["-frames:v", String(probe.frameCount)] : []),
    "-t", (startSec + probe.durationSec).toFixed(3),
    ...enc.args,
    ...(audio.map.length > 0 ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"]),
    "-movflags", "+faststart",
    args.outputPath,
  ]
}

/**
 * The effect a pixelate / blur / solid fill applies to its copy of the
 * background. The pixelate and blur sizes are relative to the frame's WIDTH
 * (`w`, the rendered frame), so a setting looks the same at any resolution.
 *
 * - Pixelate: blocks of max(2, round(w × pixelSizePct / 100)) px (1.25 % → 16
 *   px on a 1280-wide frame). Area-average down to one pixel per block (the
 *   block counts as integers, at least one each way), then back up with
 *   nearest-neighbour, so every block is one flat colour.
 * - Blur: a gaussian with sigma = w × blurStrengthPct / 100 px (2 % → 25.6 px
 *   on a 1280-wide frame, 0.1 % → 1.28, 20 % → 256), at most ffmpeg's own
 *   ceiling (`GBLUR_SIGMA_MAX`, reached only past 5120 px wide at 20 %).
 * - Solid: the whole copy painted one flat mid grey (`MASK_COMPOSITE_SOLID_COLOR`),
 *   in place, so its frame count, rate, size and pixel format are the
 *   background's exactly as the other fills' are. Through the mask chain
 *   (invert / grow / feather / opacity) like them: at full opacity nothing of
 *   the background shows inside the mask.
 */
export function maskCompositePixelBlockPx(s: Pick<MaskCompositeSettings, "pixelSizePct">, w: number): number {
  return Math.max(2, Math.round((w * s.pixelSizePct) / 100))
}

/** The largest sigma ffmpeg's `gblur` takes (its option's own bound); a larger one fails the whole render. */
export const GBLUR_SIGMA_MAX = 1024

export function maskCompositeBlurSigma(s: Pick<MaskCompositeSettings, "blurStrengthPct">, w: number): number {
  return Math.min(GBLUR_SIGMA_MAX, (w * s.blurStrengthPct) / 100)
}

/** The solid fill's colour: mid grey, fixed (no setting), as ffmpeg spells it. */
export const MASK_COMPOSITE_SOLID_COLOR = "0x808080"

export function maskCompositeFillEffect(s: MaskCompositeSettings, w: number, h: number): string {
  switch (s.fill) {
    case "pixelate": {
      const block = maskCompositePixelBlockPx(s, w)
      const bw = Math.max(1, Math.round(w / block))
      const bh = Math.max(1, Math.round(h / block))
      return `scale=${bw}:${bh}:flags=area,scale=${w}:${h}:flags=neighbor`
    }
    case "blur":
      return `gblur=sigma=${maskCompositeBlurSigma(s, w).toFixed(2)}`
    case "solid":
      return `drawbox=x=0:y=0:w=iw:h=ih:color=${MASK_COMPOSITE_SOLID_COLOR}:t=fill`
    case "video":
      // The video fill composites the foreground (`buildMaskCompositeArgs`): it has no effect of its own.
      throw new Error("maskCompositeFillEffect: the video fill has no effect (it composites the foreground)")
    default: {
      // A new fill fails tsc here until it has its own effect, never silently another fill's.
      const unknown: never = s.fill
      throw new Error(`maskCompositeFillEffect: unknown fill "${String(unknown)}"`)
    }
  }
}

/**
 * The ffmpeg argv for a pixelate / blur / solid composite. Inputs: 0 =
 * background (the video the render follows, NOT looped), 1 = mask. The
 * background is split: one copy is the frame, the other is pixelated / blurred
 * / painted grey and laid over it through the same mask chain as the video
 * fill (invert / grow / feather / opacity), so inside the mask the result is
 * opacity × effect + (1 − opacity) × background. Pure: no I/O.
 */
export function buildMaskCompositeFillArgs(args: {
  readonly backgroundPath: string
  readonly maskPath: string
  readonly outputPath: string
  readonly settings: MaskCompositeSettings
  /** The BACKGROUND's probe (its foreground* audio flag is unused). */
  readonly probe: MaskCompositeProbe
  /** The working copy, from the background's pixel format and colour tags; absent = the delivery encode. */
  readonly workingCopy?: WorkingCopySource
}): string[] {
  const { settings: s, probe } = args
  const enc = pictureEncode(args.workingCopy)
  const w = even(probe.width * (probe.sar && probe.sar > 0 ? probe.sar : 1))
  const h = even(probe.height)
  const startSec = probe.startSec && probe.startSec > 0 ? probe.startSec : 0
  const rate = probe.frameRate
  // The only sound there is: always the background's (audioSource is ignored for these fills).
  const withAudio = maskCompositeEffectiveAudioSource(s) !== "none" && probe.backgroundHasAudio
  const graph = [
    // Like the video fill: every input on a clock starting at 0 (`ZERO_CLOCK`), the start restored on the output.
    `[0:v]${leadingClock(startSec, rate)}scale=${w}:${h},setsar=1,format=${enc.pix},split=2[bg][src]`,
    `[src]${maskCompositeFillEffect(s, w, h)},format=${enc.alpha}[fx]`,
    `[1:v]${maskChain(s, w, h, rate)}[m]`,
    "[fx][m]alphamerge[fxa]",
    `[bg][fxa]${overlayInFormat(enc.pix)}:shortest=1,format=${enc.pix}${restoreStart(startSec)}[vout]`,
  ].join(";")
  return [
    "-y",
    "-i", args.backgroundPath,
    "-i", args.maskPath,
    "-filter_complex", graph,
    "-map", "[vout]",
    ...(withAudio ? ["-map", "0:a:0"] : []),
    // The render runs to the background's last frame, whatever the mask does.
    "-t", (startSec + probe.durationSec).toFixed(3),
    ...enc.args,
    ...(withAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"]),
    "-movflags", "+faststart",
    args.outputPath,
  ]
}

export interface MaskCompositeParams {
  /** Required by the video fill; unused (never downloaded) by pixelate / blur / solid. */
  readonly foregroundUrl?: string
  readonly backgroundUrl: string
  readonly maskUrl: string
  readonly settings: MaskCompositeSettings
  /**
   * The units the run was charged for, as the queue payload carries them —
   * written by the route or the workflow run from its own measurement of the
   * leading video. The render refuses a lead that has grown past them, and a
   * run without them (`maskCompositeRefusalForCharge`).
   */
  readonly billedUnits?: unknown
  /**
   * The face grow (an internal child's lever, routes/mask-composite.ts): the
   * mask widened by this % of each face's height before the render, its
   * colours read from the leading video (mask-face-grow.ts). Absent: the
   * render exactly as before.
   */
  readonly faceGrowPct?: number
  /**
   * The wide head cover (an internal child's lever, routes/mask-composite.ts;
   * never with `faceGrowPct`): the heads of the tracks `tracks` names (every
   * track when absent) covered with a plain rounded shape sized from each face
   * found on the leading video (mask-head-cover.ts). Absent: the render
   * exactly as before.
   */
  readonly headCover?: { readonly shape: "wide"; readonly tracks?: readonly MaskTrackSeed[]; readonly cutFrames?: readonly number[] }
  /**
   * The working copy (an internal child's ask, routes/mask-composite.ts): the
   * result encoded near-lossless in the leading video's own pixel format
   * (working-copy-encode.ts). Absent: the delivery encode, exactly as before.
   */
  readonly workingCopy?: boolean
}

export interface MaskCompositeResult {
  /** The rendered file. The caller uploads it; its work dir is the file's directory. */
  readonly outputPath: string
  readonly width: number
  readonly height: number
  readonly durationSec: number
  /** What the face grow did (only when `faceGrowPct` was given). */
  readonly faceGrow?: FaceGrowStats
  /** What the wide head cover did (only when `headCover` was given). */
  readonly headCover?: HeadCoverVideoStats
}

/**
 * The mask the render reads: the downloaded one, or (with `faceGrowPct`) the
 * face grow of it, its colours from the leading video (`leadPath`), or (with
 * `headCover`) the wide head cover drawn on it, its faces found on the leading
 * video.
 */
async function maskForRender(params: MaskCompositeParams, maskPath: string, leadPath: string, workDir: string): Promise<{ maskPath: string; faceGrow?: FaceGrowStats; headCover?: HeadCoverVideoStats }> {
  if (params.headCover?.shape === "wide") {
    const covered = await wideHeadCoverVideo({
      maskPath,
      clipPath: leadPath,
      workDir,
      ...(params.headCover.tracks ? { seeds: params.headCover.tracks } : {}),
      ...(params.headCover.cutFrames ? { cutFrames: params.headCover.cutFrames } : {}),
    })
    return { maskPath: covered.outputPath, headCover: covered.stats }
  }
  if (!(typeof params.faceGrowPct === "number" && params.faceGrowPct > 0)) return { maskPath }
  const grown = await growFaceMaskVideo({ maskPath, clipPath: leadPath, workDir, growPct: params.faceGrowPct })
  return { maskPath: grown.outputPath, faceGrow: grown.stats }
}

/**
 * The working copy's source: the leading video's pixel format and colour tags,
 * probed only when the working copy was asked for (the delivery encode makes
 * no extra probe). An unreadable probe is an empty one: 4:2:0, untagged.
 */
async function workingCopySourceOf(params: MaskCompositeParams, leadPath: string): Promise<WorkingCopySource | undefined> {
  return params.workingCopy === true ? probeMatched(leadPath) : undefined
}

/** The launch's declared peak: as it was, or for a working copy scaled by its pixel format (`workingCopyPeakMemoryMiB`). */
export function maskCompositePeakMemoryMiB(peakMiB: number, workingCopy: WorkingCopySource | undefined): number {
  return workingCopy ? workingCopyPeakMemoryMiB(peakMiB, workingCopyPixFmt(workingCopy)) : peakMiB
}

/** Kill budget: the default plus 4 s per second of output (a 4K, 5-minute composite stays inside it). */
export function maskCompositeTimeoutMs(durationSec: number): number {
  return DEFAULT_FFMPEG_TIMEOUT_MS + Math.ceil(durationSec) * 4_000
}

export async function maskComposite(params: MaskCompositeParams): Promise<MaskCompositeResult> {
  if (!maskCompositeUsesForeground(params.settings.fill)) return maskCompositeFill(params)
  if (!params.foregroundUrl) throw new DeterministicJobError("Mask Composite needs a foreground video when the fill is Video.")
  const foregroundUrl = params.foregroundUrl
  const workDir = await createWorkDir("mask-composite")
  try {
    const foregroundPath = join(workDir, "foreground.mp4")
    const backgroundPath = join(workDir, "background.mp4")
    const maskPath = join(workDir, "mask.mp4")
    const outputPath = join(workDir, "output.mp4")
    await Promise.all([
      downloadEditingSource(foregroundUrl, foregroundPath),
      downloadEditingSource(params.backgroundUrl, backgroundPath),
      downloadFile(params.maskUrl, maskPath),
    ])
    const [fg, foregroundHasAudio, backgroundHasAudio] = await Promise.all([
      probeVideoOverlayBase(foregroundPath),
      hasAudioStream(foregroundPath),
      hasAudioStream(backgroundPath),
    ])
    if (fg.streamDurationSec > MASK_COMPOSITE_BOUNDS.MAX_DURATION_SEC) {
      throw new DeterministicJobError(
        `The foreground is ${Math.ceil(fg.streamDurationSec)} seconds; Mask Composite takes at most ${MASK_COMPOSITE_BOUNDS.MAX_DURATION_SEC}.`,
      )
    }
    // The run was charged for this length (the foreground may have changed since
    // its price was measured): refused before anything is drawn, and refunded.
    const chargeRefusal = maskCompositeRefusalForCharge("foreground", params.billedUnits, fg.streamDurationSec)
    if (chargeRefusal) throw new DeterministicJobError(chargeRefusal.message)
    const probe: MaskCompositeProbe = {
      width: fg.width,
      height: fg.height,
      frameRate: fg.avgFrameRate && fg.avgFrameRate !== "0/0" ? fg.avgFrameRate : fg.rFrameRate,
      durationSec: fg.streamDurationSec,
      startSec: fg.startTimeSec,
      ...(fg.frameCount ? { frameCount: fg.frameCount } : {}),
      sar: fg.sar,
      foregroundHasAudio,
      backgroundHasAudio,
    }
    const mask = await maskForRender(params, maskPath, foregroundPath, workDir)
    const workingCopy = await workingCopySourceOf(params, foregroundPath)
    const argv = buildMaskCompositeArgs({ foregroundPath, backgroundPath, maskPath: mask.maskPath, outputPath, settings: params.settings, probe, ...(workingCopy ? { workingCopy } : {}) })
    // Three decoded pictures at the foreground's size feed one encode.
    const canvas = { width: even(fg.width * (fg.sar > 0 ? fg.sar : 1)), height: even(fg.height) }
    await runFfmpeg(argv, maskCompositeTimeoutMs(fg.streamDurationSec), {
      // Three input files; only the foreground's size is probed, so the largest
      // camera is left unknown (charged as 4K — conservative).
      peakMemoryMiB: maskCompositePeakMemoryMiB(canvasPeakMemoryMiB(canvas, 3, ffmpegEffectiveThreads(), { inputs: 3, cameraMegapixels: undefined }), workingCopy),
    })
    return { outputPath, width: canvas.width, height: canvas.height, durationSec: fg.streamDurationSec, ...(mask.faceGrow ? { faceGrow: mask.faceGrow } : {}), ...(mask.headCover ? { headCover: mask.headCover } : {}) }
  } catch (err) {
    await cleanupWorkDir(workDir)
    throw err
  }
}

/** Pixelate / blur / solid: the background, partly pixelated, blurred or painted grey through the mask. No foreground is downloaded. */
async function maskCompositeFill(params: MaskCompositeParams): Promise<MaskCompositeResult> {
  const workDir = await createWorkDir("mask-composite")
  try {
    const backgroundPath = join(workDir, "background.mp4")
    const maskPath = join(workDir, "mask.mp4")
    const outputPath = join(workDir, "output.mp4")
    await Promise.all([downloadEditingSource(params.backgroundUrl, backgroundPath), downloadFile(params.maskUrl, maskPath)])
    const [bg, backgroundHasAudio] = await Promise.all([probeVideoOverlayBase(backgroundPath), hasAudioStream(backgroundPath)])
    if (bg.streamDurationSec > MASK_COMPOSITE_BOUNDS.MAX_DURATION_SEC) {
      throw new DeterministicJobError(
        `The background is ${Math.ceil(bg.streamDurationSec)} seconds; Mask Composite takes at most ${MASK_COMPOSITE_BOUNDS.MAX_DURATION_SEC}.`,
      )
    }
    // The run was charged for this length (the background may have changed since
    // its price was measured): refused before anything is drawn, and refunded.
    const chargeRefusal = maskCompositeRefusalForCharge("background", params.billedUnits, bg.streamDurationSec)
    if (chargeRefusal) throw new DeterministicJobError(chargeRefusal.message)
    const probe: MaskCompositeProbe = {
      width: bg.width,
      height: bg.height,
      frameRate: bg.avgFrameRate && bg.avgFrameRate !== "0/0" ? bg.avgFrameRate : bg.rFrameRate,
      durationSec: bg.streamDurationSec,
      startSec: bg.startTimeSec,
      sar: bg.sar,
      foregroundHasAudio: false,
      backgroundHasAudio,
    }
    const mask = await maskForRender(params, maskPath, backgroundPath, workDir)
    const workingCopy = await workingCopySourceOf(params, backgroundPath)
    const argv = buildMaskCompositeFillArgs({ backgroundPath, maskPath: mask.maskPath, outputPath, settings: params.settings, probe, ...(workingCopy ? { workingCopy } : {}) })
    const canvas = { width: even(bg.width * (bg.sar > 0 ? bg.sar : 1)), height: even(bg.height) }
    await runFfmpeg(argv, maskCompositeTimeoutMs(bg.streamDurationSec), {
      // Two input files, three pictures at the background's size (the frame, its filtered copy, the mask).
      peakMemoryMiB: maskCompositePeakMemoryMiB(canvasPeakMemoryMiB(canvas, 3, ffmpegEffectiveThreads(), { inputs: 2, cameraMegapixels: undefined }), workingCopy),
    })
    return { outputPath, width: canvas.width, height: canvas.height, durationSec: bg.streamDurationSec, ...(mask.faceGrow ? { faceGrow: mask.faceGrow } : {}), ...(mask.headCover ? { headCover: mask.headCover } : {}) }
  } catch (err) {
    await cleanupWorkDir(workDir)
    throw err
  }
}
