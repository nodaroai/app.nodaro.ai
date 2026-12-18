// @reads-none Only transient decoded frames in the per-request work directory.
import { join } from "node:path"
import { smoothJoin } from "./video-prompt-joins.js"
import { readFile, stat } from "node:fs/promises"
import { downloadVideoSource } from "../providers/video/editing-source.js"
import { measureReveal, type Probe, type Anchor } from "./video-prompt-motion.js"
import sharp from "sharp"
import { cleanupWorkDir, createWorkDir, runFfmpeg, BIG_MEDIA_DOWNLOAD_LIMITS } from "../providers/video/ffmpeg-utils.js"

// One bounded contact sheet. Sequential seeks use the shared ffmpeg slot
// limiter. No uploads, job fields, cache entries or original audio.
export async function frameGrid(url: string, samples: { at: number; until: number; edit: number }[], joins: { i: number; at: number }[] = [], probes: Probe[] = [], editTime = (time: number) => time) {
  const dir = await createWorkDir("prompt-frames")
  try {
    const file = join(dir, "source.mp4")
    await downloadVideoSource(url, file, { download: { limits: BIG_MEDIA_DOWNLOAD_LIMITS, maxBytes: 512 * 1024 * 1024 } })
    const frames: { input: string; edit: number }[] = []
    const w = samples.length > 12 ? 256 : 288, h = w
    for (const { at, until, edit } of samples) {
      const input = join(dir, frames.length + ".jpg")
      await runFfmpeg(["-y", "-protocol_whitelist", "file,pipe", "-ss", String(at), "-i", file,
        "-t", String(until - at), "-frames:v", "1", "-an", "-vf",
        `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`, "-q:v", "3", input], 10000)
      if (await stat(input).then(s => s.size > 0, () => false)) frames.push({ input, edit })
    }
    if (!frames.length) throw new Error("No selected frames available for prompt generation")
    const columns = Math.ceil(Math.sqrt(frames.length))
    // Label only successfully decoded cells, in the same edit clock as the brief.
    const labelHeight = 40
    const rowHeight = h + labelHeight
    const image = await sharp({ create: { width: columns * w, height: Math.ceil(frames.length / columns) * rowHeight, channels: 3, background: "black" } })
      .composite(frames.flatMap(({ input, edit }, i) => {
        const left = (i % columns) * w, top = Math.floor(i / columns) * rowHeight
        const time = editTime(edit).toFixed(1)
        const label = Buffer.from(`<svg width="${w}" height="${labelHeight}" xmlns="http://www.w3.org/2000/svg"><text x="50%" y="28" text-anchor="middle" font-family="sans-serif" font-size="22" fill="white">${time}s</text></svg>`)
        return [{ input: label, left, top }, { input, left, top: top + labelHeight }]
      }))
      .jpeg({ quality: 88 }).toBuffer()
    const continuous: number[] = []
    for (const { i, at } of joins) {
      const raw = join(dir, "join-" + i + ".gray")
      try {
        await runFfmpeg(["-y", "-protocol_whitelist", "file,pipe", "-ss", String(at - .25), "-i", file,
          "-t", "0.50", "-frames:v", "12", "-an", "-vf", "fps=25,scale=32:32,format=gray", "-f", "rawvideo", raw], 10000)
        if (smoothJoin(await readFile(raw))) continuous.push(i)
      } catch {
        // A failed optional probe must not block a usable grid or repeat a timeout.
        break
      }
    }
    const anchors: Anchor[] = []
    for (const { i, from, until } of probes.slice(0, 5)) {
      const raw = join(dir, "motion-" + i + ".pgm")
      try {
        await runFfmpeg(["-y", "-protocol_whitelist", "file,pipe", "-ss", String(from), "-i", file,
          "-t", String(until - from), "-frames:v", "61", "-an", "-vf",
          "fps=30,scale=256:256:force_original_aspect_ratio=decrease:force_divisible_by=2,format=gray",
          "-c:v", "pgm", "-f", "image2pipe", raw], 10000)
        const result = measureReveal(await readFile(raw))
        if (result && until - from - result.lastOffset < .08) {
          anchors.push({ i, ...result.motion, sampleSourceSec: from + result.lastOffset })
        }
      } catch {
        // Optional evidence. Don't retry a failed decoder or fail the paid request.
        break
      }
    }
    return { anchors, jpeg: image.toString("base64"), continuous, times: frames.map(f => f.edit) }
  } finally {
    await cleanupWorkDir(dir)
  }
}
