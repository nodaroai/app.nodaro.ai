/**
 * A downloaded video's audio always lands as STEREO AAC (decided 2026-11-30).
 *
 * YouTube serves some videos' audio in 5.1 as well (format 258, 6 channels,
 * and 256), and the best-audio choice took it whenever a client offered it:
 * a part muxed from the TV client's halves landed with 6-channel audio. The
 * format selectors prefer a stereo stream (`video-format.ts`); when only more
 * than two channels came (or one), the audio is encoded once, to two. Stereo
 * AAC is copied as it is: no second encode where nothing needs fixing.
 *
 * The section mux and the whole video's downmix run here, behind the ffmpeg
 * admission like every launch (`ffmpeg-spawn-census.test.ts`).
 */
import { promises as fs } from "node:fs"
import { spawnFfmpeg } from "./ffmpeg-process.js"
import { withFfmpegSlot } from "./ffmpeg-utils.js"
import { YtDlpHaltError, type FetchDeadline } from "./ytdlp-process.js"

/** The channel count every downloaded video's audio lands with. */
export const STEREO_CHANNELS = 2

/** What a probe said of an audio stream (either may be unknown). */
export interface AudioStreamInfo {
  readonly codec: string | null | undefined
  readonly channels: number | null | undefined
}

/**
 * THE rule, for the section mux and the whole video alike: audio lands as it is
 * only when it is AAC with exactly two channels. Anything else (Opus, mono, 5.1,
 * a codec or channel count not known) is encoded to stereo AAC.
 */
export function fitsStereo(audio: AudioStreamInfo): boolean {
  return audio.codec === "aac" && audio.channels === STEREO_CHANNELS
}

/** Whether the audio must be encoded to land as stereo AAC (`!fitsStereo`). */
export function needsStereoEncode(audio: AudioStreamInfo): boolean {
  return !fitsStereo(audio)
}

/** The audio half of an ffmpeg argv: copy stereo AAC, else encode AAC on two channels. */
export function stereoAudioArgs(audio: AudioStreamInfo): string[] {
  return fitsStereo(audio) ? ["-c:a", "copy"] : ["-c:a", "aac", "-ac", String(STEREO_CHANNELS)]
}

/**
 * The HD section mux: the video half's picture (COPIED, no quality loss — the
 * point of the HD path) and the audio half's sound, by explicit maps, so the
 * audio muxed is the one probed (a video half that carries a sound of its own
 * never wins). `-shortest` squares off the halves' slightly different section
 * boundaries. Exported for tests.
 */
export function sectionMuxArgs(videoPath: string, audioPath: string, outPath: string, audio: AudioStreamInfo): string[] {
  return [
    "-y",
    "-i", videoPath,
    "-i", audioPath,
    "-map", "0:v:0",
    "-map", "1:a:0",
    "-c:v", "copy",
    ...stereoAudioArgs(audio),
    "-movflags", "+faststart",
    "-shortest",
    outPath,
  ]
}

/** A whole video's downmix: the picture copied, its first sound encoded to stereo AAC. Exported for tests. */
export function stereoDownmixArgs(inputPath: string, outPath: string): string[] {
  return [
    "-y",
    "-i", inputPath,
    "-map", "0:v:0",
    "-map", "0:a:0",
    "-c:v", "copy",
    "-c:a", "aac", "-ac", String(STEREO_CHANNELS),
    "-movflags", "+faststart",
    outPath,
  ]
}

/** The longest one of these runs holds its slot — its watchdog's own limit. */
const FIT_HOLD_MS = 10 * 60 * 1000

/**
 * Run one of the argvs above, writing `outputPath` (the argv's last argument).
 * Admitted like every ffmpeg: the picture is copied and at most the sound is
 * encoded, so it takes the default estimate for the threads it will run with.
 *
 * Held like the re-encode (`reencodeToH264`): a download held to one deadline
 * (the hardened lane) passes the deadline and its abort. The time spent waiting
 * for the admission is excused from the deadline (`withFfmpegSlot`); what is
 * left is read once the run is admitted and is its watchdog; the abort ends the
 * wait or kills the process. Either halts with `YtDlpHaltError`. On ANY failure
 * the partial output is removed, so no temp file is left behind.
 */
export async function runStereoFit(
  args: readonly string[],
  label: string,
  limits?: { deadline: FetchDeadline; signal?: AbortSignal },
): Promise<void> {
  const outputPath = args[args.length - 1]
  try {
    if (limits?.signal?.aborted) throw new YtDlpHaltError(`the ${label} was aborted`, "aborted")
    if (limits && limits.deadline.remainingMs() <= 0) throw new YtDlpHaltError(`the ${label} ran out of time`, "out_of_time")
    await withFfmpegSlot(
      () => {
        const left = limits?.deadline.remainingMs()
        if (left !== undefined && left <= 0) {
          return Promise.reject(new YtDlpHaltError(`the ${label} ran out of time`, "out_of_time"))
        }
        return runFit(args, label, left, limits?.signal)
      },
      { timeoutMs: FIT_HOLD_MS, signal: limits?.signal, label, deadline: limits?.deadline },
    )
  } catch (error) {
    if (outputPath) await fs.unlink(outputPath).catch(() => {})
    // The abort that ended the wait for the admission is the halt the run itself raises.
    if (limits?.signal?.aborted && !(error instanceof YtDlpHaltError)) {
      throw new YtDlpHaltError(`the ${label} was aborted`, "aborted")
    }
    throw error
  }
}

function runFit(args: readonly string[], label: string, leftMs: number | undefined, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted) return Promise.reject(new YtDlpHaltError(`the ${label} was aborted`, "aborted"))
  return new Promise<void>((resolve, reject) => {
    let halted: YtDlpHaltError | undefined
    const proc = spawnFfmpeg(args, { stdio: ["ignore", "ignore", "pipe"] })
    const halt = (err: YtDlpHaltError) => { halted = err; proc.kill("SIGKILL") }
    // Held to the deadline's remainder when that is shorter than the hold, else the hold's own watchdog.
    const watchdog = leftMs !== undefined && leftMs < FIT_HOLD_MS
      ? setTimeout(() => halt(new YtDlpHaltError(`the ${label} ran out of time`, "out_of_time")), leftMs)
      : setTimeout(() => proc.kill("SIGKILL"), FIT_HOLD_MS)
    const onAbort = () => halt(new YtDlpHaltError(`the ${label} was aborted`, "aborted"))
    signal?.addEventListener("abort", onAbort, { once: true })
    const done = () => { clearTimeout(watchdog); signal?.removeEventListener("abort", onAbort) }
    let stderrBuf = ""
    proc.stderr.on("data", (chunk: Buffer) => { stderrBuf += chunk.toString() })
    proc.on("error", (err) => { done(); reject(err) })
    proc.on("close", (code) => {
      done()
      if (halted) reject(halted)
      else if (code === 0) resolve()
      else reject(new Error(`ffmpeg ${label} exited with code ${code}: ${stderrBuf.trim().split("\n").pop()}`))
    })
  })
}
