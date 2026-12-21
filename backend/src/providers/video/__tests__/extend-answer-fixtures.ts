// @test-reads-none reads only the temp files it writes
/**
 * Moving test clips for an extension's answer (real ffmpeg), for the smart
 * cut's join search (`extend-join-search.test.ts`): a source of moving
 * footage, and the two kinds of answer a model may give, made from it the way
 * the model makes them.
 *
 * - **The source:** a test pattern turning slowly (`rotate` of `testsrc`:
 *   no two frames alike, neighbours close, as filmed motion is: about 33 dB a
 *   frame apart, 24 dB three apart, 10 dB a second apart) from time 0, with a
 *   tone.
 * - **New seconds:** the same pattern turning on from where the source ends,
 *   as a continuation does (its first frame follows the source's last).
 * - **A re-render of the clip sent:** the tail, stretched in time by
 *   `stretch` (a re-render longer or shorter than sent), at the model's size
 *   and rate, its brightness moved a little (a re-render is close, never the
 *   same).
 */
import { runFfmpeg } from "../ffmpeg-utils.js"

/** A picture's size and rate, as ffmpeg spells them. */
export interface ClipShape {
  readonly size: string
  readonly fps: string
}

const sizeOf = (shape: ClipShape): [number, number] => shape.size.split("x").map(Number) as [number, number]

/** The turning pattern's input, `sec` seconds of it at `shape`'s rate (the pattern is cropped from a larger square, so it never shows a corner). */
const patternInput = (shape: ClipShape, sec: number): string[] => ["-f", "lavfi", "-i", `testsrc=s=1440x1440:r=${shape.fps}:d=${sec}`]

/** The turning pattern over [fromSec, …) of its own timeline at `shape`, from input `input`, as a filter chain ending in `label`. */
function pattern(input: number, shape: ClipShape, fromSec: number, label: string): string {
  const [w, h] = sizeOf(shape)
  const from = fromSec > 0 ? `,trim=start=${fromSec},setpts=PTS-STARTPTS` : ""
  return `[${input}:v]rotate=a=0.12*t:ow=${w}:oh=${h}${from},setsar=1,format=yuv420p[${label}]`
}

/** The source: the pattern's first `sec` seconds at `shape`, with a tone. */
export async function writeSource(path: string, shape: ClipShape, sec: number): Promise<void> {
  await runFfmpeg([
    "-y", ...patternInput(shape, sec),
    "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${sec}`,
    "-filter_complex", pattern(0, shape, 0, "v"),
    "-map", "[v]", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path,
  ])
}

/**
 * An answer at `shape`: when `tail` is given, its re-render stretched by
 * `stretch` first (the sent clip, then the new seconds); then `addedSec` of
 * new seconds, the pattern going on from `sourceSec` (where the source ends).
 * The pattern is drawn at the source's size and scaled, as the model's
 * continuation of it would be. With a tone for its whole length.
 */
export async function writeAnswer(path: string, opts: {
  shape: ClipShape
  sourceShape: ClipShape
  sourceSec: number
  addedSec: number
  tail?: { path: string; stretch: number }
}): Promise<void> {
  const { shape, sourceShape, sourceSec, addedSec, tail } = opts
  const [w, h] = sizeOf(shape)
  const fit = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=${shape.fps}`
  const newInput = tail ? 1 : 0
  const inputs = [
    ...(tail ? ["-i", tail.path] : []),
    ...patternInput(sourceShape, sourceSec + addedSec),
  ]
  const chains = [
    ...(tail ? [`[0:v]setpts=PTS*${tail.stretch},${fit},eq=brightness=0.01[r]`] : []),
    pattern(newInput, sourceShape, sourceSec, "n0"),
    `[n0]${fit}[n]`,
    tail ? "[r][n]concat=n=2:v=1:a=0[v]" : "[n]null[v]",
  ]
  await runFfmpeg([
    "-y", ...inputs,
    "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=60",
    "-filter_complex", chains.join(";"), "-map", "[v]", "-map", `${newInput + 1}:a`,
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path,
  ])
}
