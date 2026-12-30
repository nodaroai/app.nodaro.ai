/**
 * A clip made as long as the line it is lip-synced to, by playing it again.
 *
 * A film's spoken line can be longer than its shot's clip. The film's Lip Sync
 * model (LatentSync) ends its result where the clip it is sent ends, so sent as
 * it is, such a clip would lose the last words of the line. It is sent a copy
 * instead: the clip from its start, again and again, to the frame that covers
 * the end of the line. The result, and with it the shot, is then as long as
 * the line.
 *
 * - The picture keeps the source's quality (`matched-encode.ts`: its own
 *   bitrate, in two passes), its size and its frame rate.
 * - There is no sound in the copy: the line is the sound of the result.
 * - The copy is measured before it is stored. One that plays shorter than the
 *   line is never sent: the run fails, and its hold is released.
 * - It is stored in the running job's scratch folder (`lib/job-scratch.ts`),
 *   beside the prepared copy of the line, and goes when the job ends.
 */
import { join } from "node:path"
import { uploadJobScratchFile } from "../../lib/job-scratch.js"
import { cleanupWorkDir, createWorkDir, downloadFile, getVideoStreamDuration, runFfmpeg } from "./ffmpeg-utils.js"
import { parseFrameRate } from "./frame-rate.js"
import { matchedHasBitRate, matchedPictureArgs, probeMatched, type MatchedProbe } from "./matched-encode.js"
import { reencodePeakMemoryMiB } from "./video-file-stages.js"

/** The rate of a copy whose source has no constant frame rate, or states none. */
const FALLBACK_RATE = "30"

/** How far under the line ffprobe may read a copy that covers it: its lengths are rounded to the microsecond. */
const LENGTH_READING_TOLERANCE_SEC = 0.001

/** The copy's frame rate (as ffmpeg takes it) and its frame count: the fewest whole frames that last `lengthSec`. */
export function repeatedClipFrames(probe: Pick<MatchedProbe, "fpsRational">, lengthSec: number): { rate: string; frames: number } {
  const own = parseFrameRate(probe.fpsRational)
  const rate = own !== undefined ? probe.fpsRational! : FALLBACK_RATE
  return { rate, frames: Math.ceil(lengthSec * (own ?? Number(FALLBACK_RATE))) }
}

/**
 * The ffmpeg arguments that repeat the picture of `input` for `lengthSec` into
 * `output`, or, as the first of two passes, only measure it. The clip loops
 * without end and the frame count ends the encode, so how the clip's own length
 * is written in its file does not matter. `pass`: one of two passes, for a clip
 * whose bitrate is known.
 */
export function repeatClipArgs(input: string, output: string, probe: MatchedProbe, lengthSec: number, pass?: { n: 1 | 2; log: string }): string[] {
  const { rate, frames } = repeatedClipFrames(probe, lengthSec)
  return [
    "-y",
    "-stream_loop", "-1", "-i", input,
    "-map", "0:v:0", "-an",
    "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", `setpts=PTS-STARTPTS,fps=${rate}`,
    "-frames:v", String(frames),
    ...matchedPictureArgs(probe, { pass }),
    ...(pass?.n === 1 ? ["-f", "null", "-"] : ["-movflags", "+faststart", output]),
  ]
}

/**
 * The url of a copy of the clip at `clipUrl` that plays at least `lineSec`
 * seconds (see the module doc). Throws when it cannot be made: the caller sends
 * nothing then.
 */
export async function repeatClipForLine(clipUrl: string, lineSec: number, label: string): Promise<string> {
  let workDir: string | undefined
  try {
    workDir = await createWorkDir("lip-sync-clip")
    const inputPath = join(workDir, "input")
    const outputPath = join(workDir, "repeated.mp4")
    await downloadFile(clipUrl, inputPath)
    const probe = await probeMatched(inputPath)
    const launch = { peakMemoryMiB: reencodePeakMemoryMiB(probe.width && probe.height ? { width: probe.width, height: probe.height } : undefined) }
    const log = matchedHasBitRate(probe) ? join(workDir, "pass") : undefined
    if (log) await runFfmpeg(repeatClipArgs(inputPath, outputPath, probe, lineSec, { n: 1, log }), undefined, launch)
    await runFfmpeg(repeatClipArgs(inputPath, outputPath, probe, lineSec, log ? { n: 2, log } : undefined), undefined, launch)

    const copySec = await getVideoStreamDuration(outputPath)
    if (copySec < lineSec - LENGTH_READING_TOLERANCE_SEC) {
      throw new Error(`${label}: the clip could not be repeated to the end of its line (it plays ${copySec.toFixed(3)} of ${lineSec.toFixed(3)} seconds), so it was not sent.`)
    }
    // A provider input: the running job's scratch folder, emptied when the job ends.
    const url = await uploadJobScratchFile(outputPath, "lip-sync-clip-repeated", "mp4", "video/mp4")
    console.log(`[lip-sync] ${label} clip repeated to ${copySec.toFixed(3)}s for a line of ${lineSec.toFixed(3)}s`)
    return url
  } finally {
    if (workDir) await cleanupWorkDir(workDir)
  }
}
