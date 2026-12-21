// @reads-none reads only the psnr stats its own ffmpeg run writes into the caller's work dir, never a repo file
/**
 * An extension that may come back in either of two shapes (Muse Video 2.0,
 * measured 2026-12-20: the same kind of request has returned both): the new
 * seconds alone, or the clip it was sent (the source's tail, re-rendered)
 * followed by the new seconds, in one file. Which one it is, is read from its
 * frames, and the delivery keeps the user's own source whole either way
 * (decided 2026-12-20): a new-only answer is joined onto it as it is, and a
 * sent-clip-first answer gives up only its new seconds, cut where its sent
 * clip ends (`cutNativeExtension`, as Gemini Omni Flash 1.2's are).
 *
 * - **The frames decide.** The returned file's first frames are compared with
 *   the sent tail's FIRST frame (a sent-clip-first answer opens on it) and
 *   with its LAST frame (a new-only answer continues from it), on small
 *   pictures of one size, by ffmpeg's `psnr` (`compareOpening`). Whichever
 *   is closer by {@link FRAME_MARGIN_DB}, and at least
 *   {@link FRAME_MATCH_FLOOR_DB}, is the reading. Relative, never an absolute
 *   threshold alone: the sent clip comes back re-rendered at the model's size,
 *   so how close its copy scores is not known in advance.
 * - **The length breaks a tie.** A tail whose first and last frames look
 *   alike (a still shot), an answer that opens like neither (a new shot), or
 *   a comparison that could not run (the caller logs it) leaves the frames
 *   undecided: the answer then carries the sent clip only
 *   when its length is the seconds sent plus the seconds added, to within
 *   {@link joinedReturnToleranceSec}; any other length reads as new seconds
 *   alone, so the source is joined whole and nothing of it is dropped.
 * - **A disagreement is logged.** Frames that decide against the length (a
 *   new-only reading of an answer as long as sent plus added, or a
 *   sent-clip-first reading of one no longer than the seconds added allow)
 *   still decide, and the caller logs an `[ALERT]` (`lengthAgrees`).
 *
 * This is the reading with no smart-cut matcher (`readReturnedClip`). Where one
 * is registered, an answer the frames do not settle (undecided, or decided
 * against the length) is read again by where the source's last frame turns up
 * in it, and a sent-clip-first answer is cut where that frame does
 * (`extend-joined-match.ts`, decided 2026-12-21).
 *
 * Charged (decided 2026-12-20): the seconds the answer holds
 * (`returnedChargedSec`, the container-overhang rule), never more than the
 * run held for.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { CONTAINER_OVERHANG_SEC } from "@nodaro/shared/video"
import { seedanceExtendSourceSec } from "@nodaro/shared/credits"
import { runFfmpeg, type FfmpegLaunchOptions } from "./ffmpeg-utils.js"
import { parsePsnrStats } from "./extend-stitch-repeats.js"

/** The size every compared frame is scaled to (one size for both clips, whatever their shapes). */
export const FRAME_COMPARE_SIZE = { width: 128, height: 72 } as const
/** How many of the returned file's first frames are compared (their PSNRs averaged). */
export const OPENING_FRAMES = 3
/** The closer reading must beat the other by this much, in dB, for the frames to decide. */
export const FRAME_MARGIN_DB = 3
/** And score at least this much, in dB: an opening that looks like neither end decides nothing. */
export const FRAME_MATCH_FLOOR_DB = 20
/** An identical pair's PSNR (ffmpeg's `inf`), counted at this, in dB, when averaged or compared. */
export const IDENTICAL_DB = 100

/** The returned file's opening against the sent tail's two ends, in dB (higher: closer). */
export interface OpeningComparison {
  /** Against the tail's first frame: a sent-clip-first answer opens on it. */
  readonly openingDb: number
  /** Against the tail's last frame: a new-only answer continues from it. */
  readonly continuationDb: number
}

/** What the frames say: the sent clip first, the new seconds alone, or neither clearly. */
export type FrameVerdict = "sent-clip-first" | "new-only" | "undecided"

/** The frames' reading of an opening (pure): the closer end by the margin, above the floor; else undecided. */
export function frameVerdict(c: OpeningComparison): FrameVerdict {
  if (c.openingDb >= FRAME_MATCH_FLOOR_DB && c.openingDb >= c.continuationDb + FRAME_MARGIN_DB) return "sent-clip-first"
  if (c.continuationDb >= FRAME_MATCH_FLOOR_DB && c.continuationDb >= c.openingDb + FRAME_MARGIN_DB) return "new-only"
  return "undecided"
}

/**
 * How far a sent-clip-first answer may be from the seconds sent plus the
 * seconds added: one frame of the returned clip (`fps`, its own rate) plus a
 * container's slack (`CONTAINER_OVERHANG_SEC`, a quarter second).
 */
export function joinedReturnToleranceSec(fps: number): number {
  return 1 / fps + CONTAINER_OVERHANG_SEC
}

/** How the returned file is read, and why. */
export interface ReturnedClipReading {
  /** True: it opens with the sent clip, and only what follows it is delivered. */
  readonly carriesSentClip: boolean
  /**
   * What decided: its opening frames, its length (frames undecided or
   * unread), or where the smart-cut matcher found the source's last frame in
   * it (`extend-joined-match.ts`; never by `readReturnedClip` itself).
   */
  readonly decidedBy: "frames" | "length" | "smart cut"
  /** The frames' own verdict (`undecided` when they were not compared). */
  readonly frames: FrameVerdict
  /** Whether its length fits the reading (a sent-clip-first answer: sent + added; new-only: at most `newOnlyPastSec` past the seconds added). */
  readonly lengthAgrees: boolean
  /** The new seconds it holds: its picture, less the sent clip's when it carries it; undefined when it has no picture or nothing past the sent clip. */
  readonly newSec: number | undefined
}

/** What a returned extension is read from: its picture's length, and what the run sent and asked for. */
export interface ReturnedClipLengths {
  returnedSec: number | undefined
  sentSec: number
  addedSec: number
  newOnlyPastSec: number
  fps: number
}

/** The length's own reading (pure): sent + added (to within `joinedReturnToleranceSec`) is the sent clip first; new-only fits up to `newOnlyPastSec` past the seconds added. */
function lengthFits(l: ReturnedClipLengths & { returnedSec: number }): { joined: boolean; newOnly: boolean } {
  return {
    joined: Math.abs(l.returnedSec - (l.sentSec + l.addedSec)) <= joinedReturnToleranceSec(l.fps),
    newOnly: l.returnedSec <= l.addedSec + l.newOnlyPastSec,
  }
}

/**
 * A returned extension read as `carriesSentClip` (pure), by `decidedBy`:
 * whether its length fits that reading, and the new seconds it holds (its
 * picture, less the seconds sent when it carries the sent clip).
 */
export function readingAs(
  carriesSentClip: boolean,
  decidedBy: ReturnedClipReading["decidedBy"],
  frames: FrameVerdict,
  l: ReturnedClipLengths,
): ReturnedClipReading {
  const { returnedSec } = l
  if (returnedSec === undefined || !(returnedSec > 0)) return { carriesSentClip: false, decidedBy, frames, lengthAgrees: false, newSec: undefined }
  const fits = lengthFits({ ...l, returnedSec })
  const newSec = carriesSentClip ? returnedSec - l.sentSec : returnedSec
  return { carriesSentClip, decidedBy, frames, lengthAgrees: carriesSentClip ? fits.joined : fits.newOnly, newSec: newSec > 0 ? newSec : undefined }
}

/**
 * Read a returned extension (pure) of `returnedSec` seconds of picture at
 * `fps`, for a run that sent `sentSec` seconds and asked for `addedSec`, from
 * its opening's `comparison` (undefined: not compared, the length decides).
 */
export function readReturnedClip(args: ReturnedClipLengths & { comparison: OpeningComparison | undefined }): ReturnedClipReading {
  const frames = args.comparison === undefined ? "undecided" : frameVerdict(args.comparison)
  const decidedBy = frames === "undecided" ? "length" : "frames"
  if (args.returnedSec === undefined || !(args.returnedSec > 0)) return readingAs(false, decidedBy, frames, args)
  const carriesSentClip = frames === "undecided" ? lengthFits({ ...args, returnedSec: args.returnedSec }).joined : frames === "sent-clip-first"
  return readingAs(carriesSentClip, decidedBy, frames, args)
}

/**
 * The seconds a run is charged for its answer of `returnedSec` seconds of
 * picture (pure): read by the container-overhang rule (`seedanceExtendSourceSec`:
 * 8.04 s counts as 8 s), as its recorded provider cost reads them. 0 for none.
 */
export function returnedChargedSec(returnedSec: number | undefined): number {
  return returnedSec !== undefined && returnedSec > 0 ? seedanceExtendSourceSec(returnedSec) : 0
}

/** A picture scaled to the compare size, square pixels, 4:2:0 (one filter for every compared frame). */
const COMPARE_FILTER = `scale=${FRAME_COMPARE_SIZE.width}:${FRAME_COMPARE_SIZE.height},setsar=1,format=yuv420p`

/** The ffmpeg arguments that write the first (or last) frame of `input`'s picture at the compare size to `output` (a PNG). */
export function endFrameArgs(input: string, which: "first" | "last", output: string): string[] {
  return which === "first"
    ? ["-y", "-v", "error", "-i", input, "-map", "0:v:0", "-vf", COMPARE_FILTER, "-frames:v", "1", output]
    : ["-y", "-v", "error", "-sseof", "-1", "-i", input, "-map", "0:v:0", "-vf", COMPARE_FILTER, "-fps_mode", "passthrough", "-update", "1", output]
}

/**
 * The ffmpeg arguments that compare the first {@link OPENING_FRAMES} frames of
 * `returned` with two still frames (`first`, `last`: PNGs at the compare
 * size), each frame against each still, the stats in `firstStats` and
 * `lastStats`, nothing else written. Every stream is retimed to one rate
 * (`setpts=N/(25*TB)`), so the comparison pairs frames by their order.
 */
export function openingCompareArgs(p: { returned: string; first: string; last: string; firstStats: string; lastStats: string }): string[] {
  const one = "setpts=N/(25*TB)"
  const graph = [
    `[0:v:0]trim=end_frame=${OPENING_FRAMES},${COMPARE_FILTER},${one},split[ra][rb]`,
    `[1:v]${COMPARE_FILTER},${one}[f]`,
    `[2:v]${COMPARE_FILTER},${one}[l]`,
    `[ra][f]psnr=stats_file=${p.firstStats}:shortest=1`,
    `[rb][l]psnr=stats_file=${p.lastStats}:shortest=1`,
  ].join(";")
  return ["-v", "error", "-i", p.returned, "-loop", "1", "-i", p.first, "-loop", "1", "-i", p.last, "-filter_complex", graph, "-an", "-f", "null", "-"]
}

/** The average PSNR of a stats file's pairs, an identical pair counted at {@link IDENTICAL_DB}; 0 when it holds none. */
export function averagePsnrDb(stats: string): number {
  const values = parsePsnrStats(stats).map((v) => (Number.isFinite(v) ? Math.min(v, IDENTICAL_DB) : IDENTICAL_DB))
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length
}

/**
 * Compare the returned file's opening (local) with the two ends of the tail
 * that was sent (local), writing its stills and stats into `workDir` (the
 * caller removes it). Each ffmpeg run decodes the tail, a picture of the
 * source's size, so it is admitted at `launch`: what the tail's own cut
 * reserves (`extendTailPicture(...).launch`; absent at or below 1080p, the
 * default). Throws when ffmpeg fails; the run then reads the answer by its
 * length alone.
 */
export async function compareOpening(returnedPath: string, tailPath: string, workDir: string, launch?: FfmpegLaunchOptions): Promise<OpeningComparison> {
  const first = join(workDir, "sent-first.png")
  const last = join(workDir, "sent-last.png")
  await runFfmpeg(endFrameArgs(tailPath, "first", first), undefined, launch)
  await runFfmpeg(endFrameArgs(tailPath, "last", last), undefined, launch)
  const firstStats = join(workDir, "opening-first.log")
  const lastStats = join(workDir, "opening-last.log")
  await runFfmpeg(openingCompareArgs({ returned: returnedPath, first, last, firstStats, lastStats }), undefined, launch)
  return {
    openingDb: averagePsnrDb(await readFile(firstStats, "utf8")),
    continuationDb: averagePsnrDb(await readFile(lastStats, "utf8")),
  }
}
