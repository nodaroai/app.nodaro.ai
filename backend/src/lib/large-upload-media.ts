// @reads-none reads only the stored object (through a link) and the frame it writes to a temp work dir
import { promises as fs } from "node:fs"
import { join } from "node:path"
import { cleanupWorkDir, createWorkDir, readProbeSource, ProbeSourceBlockedError } from "../providers/video/ffmpeg-utils.js"
import { runFfmpegReadingLinks } from "../providers/video/ffmpeg-reading-links.js"
import { r2Url } from "./storage.js"
import type { FileMetadata } from "../utils/thumbnail.js"

/**
 * What the large-upload lane (`routes/large-upload.ts`) learns about a file it
 * never held: the object is read where it lies — ffprobe and ffmpeg reach it
 * through a short-lived presigned GET, read through the probe guard like any
 * link — and only the header (and one frame) is fetched, never the whole file.
 */

/** One reading of the stored object: its length and the metadata `/v1/upload` records. */
export interface StoredMediaReading {
  /** Container duration (seconds); absent when the file does not declare one. */
  readonly durationSec?: number
  readonly metadata: FileMetadata
}

interface ProbeJson {
  readonly format?: { readonly duration?: string }
  readonly streams?: ReadonlyArray<{
    readonly codec_type?: string
    readonly codec_name?: string
    readonly width?: number
    readonly height?: number
    readonly sample_rate?: string
  }>
}

/** Parse one ffprobe JSON answer into a reading (exported for the unit test). */
export function parseStoredMediaProbe(json: string, category: "video" | "audio"): StoredMediaReading {
  const probe = JSON.parse(json) as ProbeJson
  const duration = parseFloat(probe.format?.duration ?? "")
  const durationSec = Number.isFinite(duration) && duration > 0 ? duration : undefined
  const streams = probe.streams ?? []
  if (category === "video") {
    const video = streams.find((s) => s.codec_type === "video")
    return {
      ...(durationSec !== undefined ? { durationSec } : {}),
      metadata: { width: video?.width ?? 0, height: video?.height ?? 0, durationSeconds: durationSec ?? 0, codec: video?.codec_name ?? "unknown" },
    }
  }
  const audio = streams.find((s) => s.codec_type === "audio")
  return {
    ...(durationSec !== undefined ? { durationSec } : {}),
    metadata: { durationSeconds: durationSec ?? 0, codec: audio?.codec_name ?? "unknown", sampleRate: parseInt(audio?.sample_rate ?? "0", 10) || 0 },
  }
}

async function probeOnce(src: string): Promise<string> {
  return readProbeSource(src, (input, probe) =>
    probe.run([
      "-v", "error",
      ...probe.inputArgs,
      "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,sample_rate",
      "-of", "json",
      input,
    ]),
  )
}

/**
 * Probe the stored object. Read through `readUrl` (the presigned GET); when
 * the guard refuses that address — a self-host whose storage endpoint is on a
 * private network — through the public storage URL instead, which the guard's
 * own-storage rule reads (a local copy of at most 2 GB). Throws when neither
 * can be read.
 */
export async function readStoredMedia(key: string, readUrl: string, category: "video" | "audio"): Promise<StoredMediaReading> {
  let json: string
  try {
    json = await probeOnce(readUrl)
  } catch (err) {
    if (!(err instanceof ProbeSourceBlockedError)) throw err
    json = await probeOnce(r2Url(key))
  }
  return parseStoredMediaProbe(json, category)
}

/** The most a poster's ffmpeg run may take, even when nobody waits for it (it then runs after the answer). */
export const POSTER_RUN_LIMIT_MS = 5 * 60 * 1000

/** The first frame of the stored video as a PNG, read from `readUrl` through the probe guard. */
export async function storedVideoPoster(readUrl: string, timeoutMs: number = POSTER_RUN_LIMIT_MS): Promise<Buffer> {
  const dir = await createWorkDir("large-upload-poster")
  try {
    const out = join(dir, "frame.png")
    await runFfmpegReadingLinks(["-y", "-i", readUrl, "-frames:v", "1", out], timeoutMs)
    return await fs.readFile(out)
  } finally {
    await cleanupWorkDir(dir)
  }
}

/** The types stored in an ISO base media file (MP4, MOV, M4A), whose index is the `moov` box. */
const ISO_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "video/3gpp",
  "audio/mp4",
  "audio/x-m4a",
])

/** Where an MP4/MOV keeps its index (`moov`): before the media data, after it, or not found; `n/a` for another format. */
export type MediaIndexPosition = "start" | "end" | "unknown" | "n/a"

/** At most this many top-level boxes are walked before giving up. */
const MAX_BOXES = 16

/**
 * Where the stored file keeps its index, read from its top-level boxes alone:
 * `start` when `moov` comes before `mdat` (the file plays and seeks at once),
 * `end` when `mdat` comes first (the first seek fetches the tail). `read`
 * answers up to `length` bytes from `start` of the stored object; one short
 * read per box header, never the media data. Only logged (the file is stored
 * as sent either way): `n/a` for a type that has no such index, `unknown`
 * when the boxes cannot be followed.
 */
export async function storedMediaIndexPosition(
  mimeType: string,
  sizeBytes: number,
  read: (start: number, length: number) => Promise<Buffer>,
): Promise<MediaIndexPosition> {
  if (!ISO_MEDIA_TYPES.has(mimeType)) return "n/a"
  let offset = 0
  for (let i = 0; i < MAX_BOXES && offset + 8 <= sizeBytes; i++) {
    const head = await read(offset, 16)
    if (head.length < 8) return "unknown"
    const type = head.toString("latin1", 4, 8)
    if (type === "moov") return "start"
    if (type === "mdat") return "end"
    let size = head.readUInt32BE(0)
    if (size === 1) {
      if (head.length < 16) return "unknown"
      size = Number(head.readBigUInt64BE(8))
    }
    // 0 = "to the end of the file": neither box came first.
    if (size < 8) return "unknown"
    offset += size
  }
  return "unknown"
}
