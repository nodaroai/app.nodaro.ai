/**
 * A clip whose sound can be told from its picture: it flashes, and beeps with
 * every flash, as a voice sounds while lips move. A test joins such clips with
 * the real ffmpeg and asks whether each beep of the result still falls on its
 * flash.
 */
import { expect } from "vitest"
import { runFfmpeg, runFfmpegCapture } from "../providers/video/ffmpeg-utils.js"

/** How long each clip is. */
export const CLIP_SEC = 2
/** When each clip flashes and beeps, from its own start: early and late, so a sound that is drawn out shows. */
export const MARKS: readonly number[] = [0.5, 1.5]
const MARK_SEC = 0.125
/** How far a sound may be from its picture: about a frame and a half. */
const IN_STEP_SEC = 0.06

const during = MARKS.map((at) => `between(t,${at},${at + MARK_SEC})`).join("+")

/** Writes a dark clip that flashes at each mark. `soundSec`: it beeps with each flash, on a track of that length; without it the file has no sound. */
export async function writeFlashClip(path: string, soundSec?: number): Promise<void> {
  const beeps = soundSec !== undefined
  await runFfmpeg([
    "-nostdin", "-v", "error", "-y",
    "-f", "lavfi", "-i", `color=c=black:s=160x90:r=24:d=${CLIP_SEC}`,
    ...(beeps ? ["-f", "lavfi", "-i", `sine=frequency=1000:sample_rate=44100:duration=${soundSec}`] : []),
    "-vf", `drawbox=color=white:t=fill:enable='${during}'`,
    ...(beeps ? ["-af", `volume='if(${during},1,0)':eval=frame`, "-c:a", "aac"] : []),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
    path,
  ])
}

/** When the picture of a file turns white. */
export async function flashTimes(path: string): Promise<number[]> {
  const { stdout } = await runFfmpegCapture([
    "-nostdin", "-v", "error", "-i", path,
    "-vf", "signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-",
  ])
  const times: number[] = []
  let at = 0
  let lit = false
  for (const line of stdout.split("\n")) {
    const time = /pts_time:([\d.]+)/.exec(line)
    if (time) at = Number(time[1])
    const light = /YAVG=([\d.]+)/.exec(line)
    if (!light) continue
    const now = Number(light[1]) > 120
    if (now && !lit) times.push(at)
    lit = now
  }
  return times
}

/** When a sound starts in a file. */
export async function beepTimes(path: string): Promise<number[]> {
  const { stderr } = await runFfmpegCapture([
    "-nostdin", "-hide_banner", "-i", path, "-vn", "-af", "silencedetect=noise=-35dB:d=0.2", "-f", "null", "-",
  ])
  return [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]))
}

/**
 * Every beep of a joined file falls on its flash. `speaking` names the clips
 * that beep, by their place among the clips joined: all of them flash.
 */
export async function expectBeepsOnTheirFlashes(path: string, speaking: readonly number[]): Promise<void> {
  const lit = await flashTimes(path)
  const spoken = speaking.flatMap((clip) => MARKS.map((_, mark) => lit[clip * MARKS.length + mark]!))
  // The end of the file ends a last silence too.
  const heard = (await beepTimes(path)).slice(0, spoken.length)
  expect(heard).toHaveLength(spoken.length)
  const late = heard.map((at, i) => Number((at - spoken[i]!).toFixed(3)))
  expect(Math.max(...late.map(Math.abs)), `each beep after its flash, in seconds: ${late.join(", ")}`).toBeLessThan(IN_STEP_SEC)
}
