/**
 * The wide head cover over a whole mask video (Mask Composite's internal
 * `headCover`, mask-head-cover.ts): the mask (white = a head) decoded to
 * Video Mask's per-frame RLE; the clip decoded beside it frame for frame at
 * the mask's GEOMETRY'S SHAPE, scaled down for the face detector
 * (`HEAD_COVER_DETECT_MAX_EDGE`) — and on a variable-rate clip re-timed
 * exactly as Video Mask normalised it (`planVideoMaskSource`), so frame i of
 * the clip is the frame mask i was found on — and its faces found with YuNet
 * (the detector the face mesh finds its faces with); the mask's tracks
 * followed (`trackMaskRegions`), the ones asked for widened, and the result
 * drawn back with `renderMaskVideo` on the mask's own size and rate, one frame
 * for every mask frame. A mask frame the clip has no frame for has no face
 * found on it. A host whose detector cannot run (no model, no native module)
 * finds no face: every track is covered as found (`detector: "unavailable"`),
 * never a failed job. The composite then reads the covered mask exactly as it
 * read the mask.
 */
import { FfmpegDiagnostics, spawnExit } from "./ffmpeg-failure-detail.js"
import { join } from "node:path"
import { ffmpegFailureError, probeVideoOverlayBase, withFfmpegSlot } from "./ffmpeg-utils.js"
import { spawnFfmpeg } from "./ffmpeg-process.js"
import { ffmpegEffectiveThreads } from "./ffmpeg-threads.js"
import { countVideoFrames, planVideoMaskSource, renderMaskVideo, videoMaskFfmpegTimeoutMs } from "./video-mask.js"
import { decodeMaskVideoRle } from "./mask-erase.js"
import { maskGeometryOf } from "./mask-face-grow-video.js"
import { steadyGapLimitFrames } from "./video-mask-steady.js"
import { trackMaskRegions, tracksOfSeeds, type MaskTrackSeed } from "./video-mask-tracks.js"
import { wideHeadCover, type CoverFace, type HeadCoverStats } from "./mask-head-cover.js"
import { decodeYunet, fillYunetInput, paddedSize } from "../../services/face-detect/yunet-decode.js"
import { yunetSession, type YunetSession } from "../../services/face-detect/yunet-session.js"
import { FACE_DETECT_MS_PER_FRAME, faceDetectPeakMemoryMiB } from "../../services/face-detect/face-detect-budget.js"

/** The detector reads the clip at most this long on its longer side (the face detector's own image cap). */
export const HEAD_COVER_DETECT_MAX_EDGE = 960
/** A face is a face at this detector score or above (the face mesh's floor). */
export const HEAD_COVER_MIN_DETECT_SCORE = 0.6

/** What the composite answers in `output_data.headCover`: the drawing's stats, the detector, and with seeds what they named. */
export interface HeadCoverVideoStats extends HeadCoverStats {
  readonly detector: "yunet" | "unavailable"
  /** With seeds: the seeds that named no track, and the 0-based seeds whose track was widened on a frame at least. */
  readonly unmatchedSeeds?: number
  readonly widenedSeeds?: number[]
}

/** The detector's frame size for a mask of `width × height`: its shape, the longer side at most `HEAD_COVER_DETECT_MAX_EDGE`, even sides. Pure. */
export function headCoverDetectSize(width: number, height: number): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, HEAD_COVER_DETECT_MAX_EDGE / Math.max(width, height))
  const even = (v: number) => Math.max(2, 2 * Math.round((v * scale) / 2))
  return { width: even(width), height: even(height) }
}

/**
 * The clip decode's argv: its first picture stream at the detector's size,
 * raw BGR on stdout, one frame per mask frame at most. `fps` only when Video
 * Mask re-timed the clip (a variable rate); else every frame as it is. Pure.
 */
export function buildHeadCoverClipDecodeArgs(clipPath: string, size: { readonly width: number; readonly height: number }, frames: number, fps?: number): string[] {
  const vf = [`scale=${size.width}:${size.height}`, "setsar=1", ...(fps ? [`fps=${fps}`] : [])].join(",")
  return [
    "-hide_banner", "-nostats", "-v", "error",
    "-i", clipPath,
    "-map", "0:v:0",
    "-vf", vf,
    ...(fps ? [] : ["-fps_mode", "passthrough"]),
    "-frames:v", String(frames),
    "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
  ]
}

/** The cover's own work per mask pixel, ms (the tracking, the shapes and the re-encoding of each frame), with room. */
export const HEAD_COVER_MS_PER_MEGAPIXEL = 40

/** The pass's kill budget: the decode's own, the detector on every frame, and the drawing on every pixel of every mask frame. */
export function headCoverTimeoutMs(durationSec: number, frames: number, width: number, height: number): number {
  return videoMaskFfmpegTimeoutMs(durationSec) + frames * FACE_DETECT_MS_PER_FRAME + Math.ceil((frames * width * height * HEAD_COVER_MS_PER_MEGAPIXEL) / 1_000_000)
}

/** The detector's session, or null where it cannot run (the cover then draws nothing, and says so). */
async function detectorOrNull(): Promise<YunetSession | null> {
  try {
    return await yunetSession()
  } catch (err) {
    console.warn(`[mask-composite] the wide head cover's face detector cannot run here; every head is covered as found (${err instanceof Error ? err.message : String(err)})`)
    return null
  }
}

/**
 * The faces of the clip at `clipPath`, one list per mask frame (`frames`), in the mask's pixels (`width × height`).
 * One withFfmpegSlot hold around the decode AND the detector's inference.
 */
async function facesPerFrame(session: YunetSession, clipPath: string, mask: { readonly width: number; readonly height: number; readonly durationSec: number }, frames: number): Promise<CoverFace[][]> {
  const clip = await probeVideoOverlayBase(clipPath)
  const plan = planVideoMaskSource(clip)
  const size = headCoverDetectSize(mask.width, mask.height)
  const { pw, ph } = paddedSize(size.width, size.height)
  const frameBytes = size.width * size.height * 3
  const timeoutMs = headCoverTimeoutMs(Math.max(mask.durationSec, clip.streamDurationSec), frames, mask.width, mask.height)
  const out: CoverFace[][] = []
  await withFfmpegSlot(async () => {
    const input = new Float32Array(3 * pw * ph)
    const frame = new Uint8Array(frameBytes)
    const proc = spawnFfmpeg(buildHeadCoverClipDecodeArgs(clipPath, size, frames, plan?.fps), { stdio: ["ignore", "pipe", "pipe"] })
    const stderr = FfmpegDiagnostics.capture(proc.stderr, 4_000)
    const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      proc.on("error", reject)
      proc.on("close", (code: number | null, signal: NodeJS.Signals | null) => resolve({ code, signal }))
    })
    closed.catch(() => undefined)
    let timedOut = false
    const watchdog = setTimeout(() => { timedOut = true; proc.kill("SIGKILL") }, timeoutMs)
    let filled = 0
    try {
      for await (const chunk of proc.stdout as AsyncIterable<Buffer>) {
        let at = 0
        while (at < chunk.length) {
          const take = Math.min(frameBytes - filled, chunk.length - at)
          frame.set(chunk.subarray(at, at + take), filled)
          filled += take
          at += take
          if (filled < frameBytes) continue
          filled = 0
          if (out.length >= frames) continue
          fillYunetInput(frame, size.width, size.height, pw, ph, input)
          const found = decodeYunet(await session.run(input, pw, ph), { pw, ph, width: size.width, height: size.height, minScore: HEAD_COVER_MIN_DETECT_SCORE })
          out.push(found.map((f) => ({ x: f.x * mask.width, y: f.y * mask.height, w: f.w * mask.width, h: f.h * mask.height })))
        }
      }
      const { code, signal } = await closed
      if (code !== 0) throw ffmpegFailureError(stderr, signal ? `wide head cover clip decode killed (${signal}) after ${timeoutMs} ms` : `wide head cover clip decode exited with code ${code}`, spawnExit(code, signal, timedOut))
    } finally {
      clearTimeout(watchdog)
      if (proc.exitCode === null) proc.kill("SIGKILL")
    }
  }, {
    timeoutMs,
    label: "mask composite wide head cover",
    // The clip decoded at its own size and scaled down, and the detector's session.
    peakMemoryMiB: faceDetectPeakMemoryMiB({ width: Math.max(clip.width, size.width), height: Math.max(clip.height, size.height) }, session.intraOpThreads, ffmpegEffectiveThreads()),
  })
  // The mask frames the clip had no frame for: no face found on them.
  while (out.length < frames) out.push([])
  return out
}

/**
 * Draw the wide head cover over the mask at `maskPath`, the faces found on the clip at `clipPath` (the video the
 * composite keeps outside the mask: the clip the mask was made from). `seeds`: only the tracks they name (as Mask
 * Erase's `eraseTracks`); absent, every track. Writes the covered mask into `workDir` and answers its path and what
 * was drawn.
 */
export async function wideHeadCoverVideo(args: {
  readonly maskPath: string
  readonly clipPath: string
  readonly workDir: string
  readonly seeds?: readonly MaskTrackSeed[]
  readonly cutFrames?: readonly number[]
}): Promise<{ readonly outputPath: string; readonly stats: HeadCoverVideoStats }> {
  const geometry = await maskGeometryOf(args.maskPath)
  const rle = await decodeMaskVideoRle(args.maskPath, geometry)
  const { width, height } = geometry
  const session = await detectorOrNull()
  const faces = session ? await facesPerFrame(session, args.clipPath, geometry, rle.length) : rle.map(() => [])
  const cutFrames = (args.cutFrames ?? []).filter((c) => Number.isInteger(c) && c > 0 && c < rle.length)
  const tracking = await trackMaskRegions(rle, width, height, cutFrames, steadyGapLimitFrames(geometry.frameRate))
  // With seeds, each one's track on its own, so the answer can say which seed was widened.
  const seedTracks = args.seeds?.map((seed) => [...tracksOfSeeds(rle, width, height, tracking, [seed]).ids][0])
  const widen = seedTracks ? new Set(seedTracks.filter((id): id is number => id !== undefined)) : "all"
  const drawn = await wideHeadCover({ rle, width, height, faces, tracking, widen, cutFrames })
  const outputPath = join(args.workDir, "mask-head-cover.mp4")
  await renderMaskVideo(drawn.rle, geometry, outputPath, { allowEmpty: true })
  const frames = await countVideoFrames(outputPath)
  if (frames !== undefined && frames !== rle.length) throw new Error(`The covered mask has ${frames} frames, not the mask's ${rle.length}.`)
  const widened = new Set(drawn.widenedTrackIds)
  return {
    outputPath,
    stats: {
      ...drawn.stats,
      detector: session ? "yunet" : "unavailable",
      ...(seedTracks
        ? {
            unmatchedSeeds: seedTracks.filter((id) => id === undefined).length,
            widenedSeeds: seedTracks.flatMap((id, i) => (id !== undefined && widened.has(id) ? [i] : [])),
          }
        : {}),
    },
  }
}
