import { Command } from "commander"
import { readFileSync } from "node:fs"
import { buildClient, handleError } from "../client.js"
import { emit, success, dim, detail, info, warn, type OutputOpts } from "../output.js"
import { collectVariadic, reportQueuedJob } from "../util.js"
import {
  OVERLAY_ANCHORS,
  OVERLAY_PLATFORM_IDS,
  GENERATE_MASK_LIMITS,
  VIDEO_MASK_LIMITS,
  VIDEO_MASK_PROVIDERS,
  DEFAULT_VIDEO_MASK_PROVIDER,
  type VideoMaskProvider,
  MASK_COMPOSITE_AUDIO_SOURCES,
  MASK_COMPOSITE_BACKGROUND_FITS,
  MASK_COMPOSITE_BOUNDS,
  MASK_COMPOSITE_DEFAULTS,
  MASK_COMPOSITE_FILLS,
  type MaskCompositeAudioSource,
  type MaskCompositeFill,
  type MaskCompositeBackgroundFit,
  type OverlayAnchor,
  type OverlayPlatformId,
} from "@nodaro/shared/media"
import {
  ALL_CAPTION_STYLES,
  CAPTION_LOOK_IDS,
  DEFAULT_CAPTION_LOOK,
  SUPPORTED_FONT_NAMES,
  CAPTION_MAX_WORDS_PER_LINE_MIN,
  CAPTION_MAX_WORDS_PER_LINE_MAX,
  type CaptionStyle,
  type CaptionLookId,
  type SupportedFontName,
} from "@nodaro/shared/captions"
import {
  CAPTION_TRANSCRIBE_LANES,
  type CaptionTranscribeLane,
} from "@nodaro/shared/models"
import {
  VIDEO_OVERLAY_CORNERS,
  VIDEO_OVERLAY_FITS,
  VIDEO_OVERLAY_LAYOUT_IDS,
  VIDEO_OVERLAY_OUTPUT_ASPECTS,
  VIDEO_OVERLAY_PRESET_IDS,
  isVideoOverlayCorner,
  isVideoOverlayLayoutId,
  isVideoOverlayOutputAspect,
  isVideoOverlayPresetId,
  type VideoOverlayBaseBoxSpec,
  type VideoOverlayCorner,
  type VideoOverlayFit,
  type VideoOverlayLayerSpec,
  type VideoOverlayLayoutId,
  type VideoOverlayOutputAspect,
  type VideoOverlayPresetId,
} from "@nodaro/shared/video"
import type { DownloadVideoProgress, CaptionEntry, CaptionSegmentInput, SplitIntoLayersLayerCount, SplitIntoLayersModel, SplitIntoLayersResolution, SplitIntoLayersSize, SegmentObjectsPlacement, SegmentObjectsResolution } from "@nodaro/sdk/media"

interface GlobalOpts extends OutputOpts {
  profile?: string
}

interface WatchOpts extends GlobalOpts {
  watch?: boolean
  pollInterval: number
}

/** `media split-layers`' levers, as POST /v1/split-into-layers takes them (checked here so a bad flag never reaches the API). */
const SPLIT_LAYERS_SIZES = ["1K", "1.5K", "2K", "auto"] as const satisfies readonly SplitIntoLayersSize[]
const SPLIT_LAYERS_MAX_LAYERS = { min: 1, max: 99, default: 9 } as const
const SPLIT_LAYERS_PROMPT_MAX = 2000
const SPLIT_LAYERS_MODELS = ["seedream-5.5", "nano-banana-3"] as const satisfies readonly SplitIntoLayersModel[]
const SPLIT_LAYERS_RESOLUTIONS = ["1K", "2K", "4K", "8K"] as const satisfies readonly SplitIntoLayersResolution[]
/** Nano Banana 3's layer count (the background included) and its layer descriptions: 3 to 6, each up to 500 characters. */
const SPLIT_LAYERS_NB3_LAYERS = { min: 3, max: 6 } as const
const SPLIT_LAYERS_LAYER_PROMPT_MAX = 500

/** `media segment-objects`' levers, as POST /v1/segment-objects takes them (checked here so a bad flag never reaches the API). */
const SEGMENT_OBJECTS_PLACEMENTS = ["original", "centered"] as const satisfies readonly SegmentObjectsPlacement[]
const SEGMENT_OBJECTS_RESOLUTIONS = ["1K", "2K", "4K", "8K"] as const satisfies readonly SegmentObjectsResolution[]
/** The objects one run may name (each 1 to 200 characters), and its extra instructions' length. */
const SEGMENT_OBJECTS_OBJECTS = { min: 1, max: 6, maxChars: 200 } as const
const SEGMENT_OBJECTS_PROMPT_MAX = 500

/** Why `media segment-objects`' flags would be refused by the API, or null (the route's own rule). */
function segmentObjectsProblem(objects: readonly string[] | undefined, hasMarked: boolean, prompt: string | undefined): string | null {
  if (!objects?.length && !hasMarked) return "pass --object (the name of what to cut out, repeatable) or --marked <imageUrl> (a copy of the picture with each object marked in red)"
  if (objects) {
    const { max, maxChars } = SEGMENT_OBJECTS_OBJECTS
    if (objects.length > max) return `--object may be given at most ${max} times, not ${objects.length}`
    const blank = objects.findIndex((o) => o.trim() === "")
    if (blank >= 0) return `--object ${blank + 1} is empty`
    const long = objects.findIndex((o) => o.trim().length > maxChars)
    if (long >= 0) return `--object ${long + 1} is longer than ${maxChars} characters`
  }
  if (prompt !== undefined && prompt.trim().length > SEGMENT_OBJECTS_PROMPT_MAX) return `--prompt must be at most ${SEGMENT_OBJECTS_PROMPT_MAX} characters`
  return null
}

/** `--num-layers`: `auto`, or a whole number from 3 to 6; undefined when it is neither. */
function parseNumLayers(raw: string): SplitIntoLayersLayerCount | undefined {
  if (raw === "auto") return "auto"
  const n = Number(raw)
  return Number.isInteger(n) && n >= SPLIT_LAYERS_NB3_LAYERS.min && n <= SPLIT_LAYERS_NB3_LAYERS.max ? (n as SplitIntoLayersLayerCount) : undefined
}

/** Why `media split-layers`' Nano Banana 3 layer flags would be refused by the API, or null (the route's own rule). */
function splitLayersNb3Problem(numLayers: SplitIntoLayersLayerCount | undefined, layerPrompts: readonly string[] | undefined): string | null {
  if (!layerPrompts) return null
  const { min, max } = SPLIT_LAYERS_NB3_LAYERS
  if (layerPrompts.length < min || layerPrompts.length > max) return `--layer-prompt must be given ${min} to ${max} times (the first describes the background), not ${layerPrompts.length}`
  const blank = layerPrompts.findIndex((p) => p.trim() === "")
  if (blank >= 0) return `--layer-prompt ${blank + 1} is empty`
  const long = layerPrompts.findIndex((p) => p.trim().length > SPLIT_LAYERS_LAYER_PROMPT_MAX)
  if (long >= 0) return `--layer-prompt ${long + 1} is longer than ${SPLIT_LAYERS_LAYER_PROMPT_MAX} characters`
  if (numLayers !== undefined && numLayers !== "auto" && numLayers !== layerPrompts.length) return `--num-layers must be auto or ${layerPrompts.length}, the number of --layer-prompt given`
  return null
}

/** Parse `--section a-b` (seconds, floats allowed) into a start/end pair. */
function parseSection(raw: string): { sectionStartSec: number; sectionEndSec: number } {
  const m = raw.match(/^([0-9]+(?:\.[0-9]+)?)-([0-9]+(?:\.[0-9]+)?)$/)
  const start = m ? parseFloat(m[1]) : NaN
  const end = m ? parseFloat(m[2]) : NaN
  if (!m || !(start < end)) {
    warn(`--section must be "<start>-<end>" in seconds with start < end (got "${raw}")`)
    process.exit(1)
  }
  return { sectionStartSec: start, sectionEndSec: end }
}

/**
 * Parse one `--at <start[-end]>` (seconds, floats allowed): `3` = from 3 s to
 * the end of the video, `1.2-2.6` = that window. Same refusal shape as
 * `--section`: a message naming the flag, then exit 1.
 */
function parseAt(raw: string): { start: number; end?: number } {
  const m = raw.match(/^([0-9]+(?:\.[0-9]+)?)(?:-([0-9]+(?:\.[0-9]+)?))?$/)
  const start = m ? parseFloat(m[1]) : NaN
  const end = m && m[2] !== undefined ? parseFloat(m[2]) : undefined
  if (!m || (end !== undefined && !(end > start))) {
    warn(`--at must be "<start>" or "<start>-<end>" in seconds with start < end (got "${raw}")`)
    process.exit(1)
  }
  return end === undefined ? { start } : { start, end }
}

/** Parse `--max-words-per-line n` — a whole number inside the shared bounds.
 *  Kept a string until here so the refusal can quote what was actually typed
 *  (`--max-words-per-line 2.5` is a mistake worth naming, not a silent 2). */
function parseMaxWordsPerLine(raw: string): number {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < CAPTION_MAX_WORDS_PER_LINE_MIN || n > CAPTION_MAX_WORDS_PER_LINE_MAX) {
    warn(
      `--max-words-per-line must be a whole number ${CAPTION_MAX_WORDS_PER_LINE_MIN}-${CAPTION_MAX_WORDS_PER_LINE_MAX} (got "${raw}")`,
    )
    process.exit(1)
  }
  return n
}

/** Parse `--canvas WxH` (px) into the route's canvas object. */
function parseCanvas(raw: string): { width: number; height: number } {
  const m = raw.match(/^([0-9]{2,4})x([0-9]{2,4})$/i)
  if (!m) {
    warn(`--canvas must be "<width>x<height>" in px, e.g. 1920x1080 (got "${raw}")`)
    process.exit(1)
  }
  return { width: parseInt(m[1], 10), height: parseInt(m[2], 10) }
}

/**
 * Read + JSON-parse a file that must hold a NON-EMPTY top-level array (a word
 * list for `--captions-file`, a segment list for `--segments-file`). Same guard
 * shape as `edit plan --sources-file`: a friendly message naming the flag, then
 * exit 1 — never a stack trace and never a request with a malformed body.
 */
function readJsonArrayFile<T>(path: string, flag: string): T[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"))
  } catch (err) {
    warn(`${flag} ${path} could not be read as JSON: ${(err as Error).message}`)
    process.exit(1)
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    warn(`${flag} must contain a non-empty JSON array (${path})`)
    process.exit(1)
  }
  return parsed as T[]
}

/**
 * Parse a flag that takes an inline JSON object (`--base-box`): a friendly
 * message naming the flag, then exit 1, for anything that is not a JSON object.
 * Its fields go to the API as given — the route validates them.
 */
function parseJsonObjectFlag<T extends object>(raw: string, flag: string): T {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    warn(`${flag} must be a JSON object, e.g. '{"anchor":"bottom","width":100}': ${(err as Error).message}`)
    process.exit(1)
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    warn(`${flag} must be a JSON object, e.g. '{"anchor":"bottom","width":100}' (got ${raw})`)
    process.exit(1)
  }
  return parsed as T
}

/** Parse `--safe-area x,y,w,h` (fractions 0..1) into the route's safeArea. */
function parseSafeArea(raw: string): { x: number; y: number; w: number; h: number } {
  const parts = raw.split(",").map((n) => parseFloat(n.trim()))
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 1)) {
    warn(`--safe-area must be "x,y,w,h" as fractions 0..1, e.g. 0.05,0.05,0.9,0.9 (got "${raw}")`)
    process.exit(1)
  }
  const [x, y, w, h] = parts
  return { x, y, w, h }
}

/** Parse Video Mask's `--zone L,R,T,B` (% of the frame, each 0–49) into the route's zone.
 *  A margin is a plain decimal: `5`, `5.`, `.5` and `0.5` all read as the API reads the number. */
function parseVideoMaskZone(raw: string): { leftPct: number; rightPct: number; topPct: number; bottomPct: number } {
  const parts = raw.split(",").map((n) => n.trim())
  const nums = parts.map((n) => (/^(?:\d+\.?\d*|\.\d+)$/.test(n) ? Number(n) : Number.NaN))
  if (nums.length !== 4 || nums.some((n) => !(n >= VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MIN && n <= VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MAX))) {
    warn(`--zone must be "left,right,top,bottom", each a % of the frame from ${VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MIN} to ${VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MAX}, e.g. 10,10,5,5 (got "${raw}")`)
    process.exit(1)
  }
  const [leftPct, rightPct, topPct, bottomPct] = nums
  return { leftPct, rightPct, topPct, bottomPct }
}

export function mediaCommand(): Command {
  const cmd = new Command("media").description(
    "media ingestion + compositing — pull a social video into storage, trim video/audio, burn captions, still-to-video, slideshow, collage images, overlay layers on an image or timed images and videos on a video, save a URL to storage, probe metadata",
  )

  cmd
    .command("download <url>")
    .description("download the video behind a link (the video's page, or a direct video file link) into your storage")
    .option("--max-height <px>", "cap the resolution (e.g. 720); omit for best available", (v) => parseInt(v, 10))
    .option("--section <a-b>", 'fetch ONLY this time range in seconds (e.g. "30-90"); the cut lands on keyframes, so pad and trim after')
    .option("--watch", "stream the download's live progress until it completes")
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media download https://youtu.be/dQw4w9WgXcQ --max-height 720 --watch
  $ nodaro media download https://youtu.be/dQw4w9WgXcQ --section 30-90 --watch

The finished file lands in your library. Without --watch, the progress state
expires shortly after completion — there is no job to poll later.`)
    .action(
      async (
        url: string,
        opts: { maxHeight?: number; section?: string; watch?: boolean } & GlobalOpts,
      ) => {
        try {
          const section = opts.section !== undefined ? parseSection(opts.section) : undefined
          const client = buildClient(opts.profile)
          const result = await client.media.downloadVideo({
            url,
            ...(opts.maxHeight !== undefined ? { maxHeight: opts.maxHeight } : {}),
            ...(section ?? {}),
          })

          if (opts.json && !opts.watch) {
            emit(result, opts)
            return
          }
          success(`download ${result.downloadId} started`)
          if (!opts.watch) {
            dim("re-run with --watch to stream progress (the progress state expires — start watching promptly)")
            return
          }

          // Downloads report over SSE, not the jobs API — consume the stream
          // and mirror watchUntilTerminal's shape: transitions in human mode,
          // the terminal event in --json mode, exit 2 on failure.
          const start = Date.now()
          let lastPhase = ""
          let lastLoggedPercent = -1
          let terminal: DownloadVideoProgress | undefined
          for await (const ev of client.media.downloadVideoProgress(result.downloadId)) {
            terminal = ev
            if (opts.json) continue
            const secs = ((Date.now() - start) / 1000).toFixed(1)
            if (ev.phase !== lastPhase) {
              info(`[${secs}s] ${result.downloadId} → ${ev.phase}`)
              lastPhase = ev.phase
              lastLoggedPercent = -1
            }
            // Log percent milestones every 25 points within the downloading phase.
            if (ev.phase === "downloading" && ev.percent - lastLoggedPercent >= 25) {
              info(`[${secs}s]   ${Math.floor(ev.percent)}%`)
              lastLoggedPercent = ev.percent
            }
          }

          if (opts.json) {
            emit(terminal ?? { phase: "failed", percent: 0, error: "progress stream ended without a terminal event" }, opts)
            if (terminal?.phase !== "completed") process.exit(2)
            return
          }
          if (terminal?.phase === "completed") {
            success(`downloaded in ${((Date.now() - start) / 1000).toFixed(1)}s`)
            if (terminal.videoUrl) info(`video: ${terminal.videoUrl}`)
            if (terminal.thumbnailUrl) dim(`thumbnail: ${terminal.thumbnailUrl}`)
          } else {
            warn(`download failed: ${terminal?.error ?? "progress stream ended unexpectedly"}`)
            process.exit(2)
          }
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("metadata <url>")
    .description("probe a social video's metadata (duration, dimensions, title, live status) WITHOUT downloading it")
    .option("--profile <name>")
    .option("--json")
    .action(async (url: string, opts: GlobalOpts) => {
      try {
        const client = buildClient(opts.profile)
        const meta = await client.media.videoMetadata({ url })
        if (opts.json) emit(meta, opts)
        else detail(meta)
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("trim-video")
    .description("trim a video to a range")
    .requiredOption("--video <url>", "video URL to trim")
    .option("--start <sec>", "range start in seconds", parseFloat)
    .option("--end <sec>", "range end in seconds", parseFloat)
    .option("--keep-first <sec>", "keep only the first N seconds", parseFloat)
    .option("--keep-last <sec>", "keep only the last N seconds", parseFloat)
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media trim-video --video https://.../clip.mp4 --start 12 --end 48 --watch
  $ nodaro media trim-video --video https://.../clip.mp4 --keep-first 60 --watch`)
    .action(
      async (
        opts: { video: string; start?: number; end?: number; keepFirst?: number; keepLast?: number } & WatchOpts,
      ) => {
        try {
          if (opts.start === undefined && opts.end === undefined && opts.keepFirst === undefined && opts.keepLast === undefined) {
            warn("Provide a range: --start/--end, --keep-first, or --keep-last")
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.media.trimVideo({
            videoUrl: opts.video,
            ...(opts.start !== undefined ? { startTime: opts.start } : {}),
            ...(opts.end !== undefined ? { endTime: opts.end } : {}),
            ...(opts.keepFirst !== undefined ? { keepFirstSeconds: opts.keepFirst } : {}),
            ...(opts.keepLast !== undefined ? { keepLastSeconds: opts.keepLast } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "trim video" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("still-to-video")
    .description("one still image + one audio track -> MP4 (priced by audio length and resolution)")
    .requiredOption("--image <url>", "still image URL")
    .requiredOption("--audio <url>", "audio URL - sets the output length (no duration option by design)")
    .option("--motion <preset>", "none|zoom-in|zoom-out|pan-left|pan-right|ken-burns", "none")
    .option("--intensity <1-10>", "motion strength (ignored for none)", (v) => parseInt(v, 10))
    .option("--resolution <res>", "720p|1080p|4K", "1080p")
    .option("--aspect-ratio <ratio>", "16:9|9:16|1:1|4:3", "16:9")
    .option("--fps <fps>", "24|30", (v) => parseInt(v, 10))
    .option("--fit <mode>", "cover (crop to fill) | contain (letterbox)", "cover")
    .option("--pad-color <hex>", "letterbox color when --fit contain (#RRGGBB)")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media still-to-video --image https://.../cover.png --audio https://.../track.mp3 --watch
  $ nodaro media still-to-video --image https://.../photo.png --audio https://.../vo.wav --motion ken-burns --intensity 4 --watch`)
    .action(
      async (
        opts: { image: string; audio: string; motion?: string; intensity?: number; resolution?: string; aspectRatio?: string; fps?: number; fit?: string; padColor?: string } & WatchOpts,
      ) => {
        try {
          const client = buildClient(opts.profile)
          const result = await client.media.stillToVideo({
            imageUrl: opts.image,
            audioUrl: opts.audio,
            ...(opts.motion !== undefined ? { motion: opts.motion as "none" } : {}),
            ...(opts.intensity !== undefined ? { intensity: opts.intensity } : {}),
            ...(opts.resolution !== undefined ? { resolution: opts.resolution as "1080p" } : {}),
            ...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio as "16:9" } : {}),
            ...(opts.fps !== undefined ? { fps: opts.fps as 30 } : {}),
            ...(opts.fit !== undefined ? { fit: opts.fit as "cover" } : {}),
            ...(opts.padColor !== undefined ? { padColor: opts.padColor } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "still to video" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("slideshow")
    .description("2-100 images + one optional audio track -> MP4 slideshow (local FFmpeg, zero credits)")
    .requiredOption("--images <urls...>", "2-100 image URLs, in slide order")
    .option("--audio <url>", "audio URL - wired, it sets the output length (never cropped)")
    .option("--durations <secs>", 'comma-separated per-slide seconds; use "auto" for unpinned rows (e.g. "10,4,auto,auto")')
    .option("--per-image <sec>", "seconds per slide when NO audio is wired (default 3)", parseFloat)
    .option("--transition <id>", "xfade id or transition-picker id (cut, fade, dissolve, dip-to-black, ...); unknown -> cut", "cut")
    .option("--transition-duration <sec>", "seconds (default 0.5)", parseFloat)
    .option("--motion <preset>", "none|zoom-in|zoom-out|ken-burns|alternate", "none")
    .option("--intensity <1-10>", "motion strength", (v) => parseInt(v, 10))
    .option("--resolution <res>", "720p|1080p|4K", "1080p")
    .option("--aspect-ratio <ratio>", "16:9|9:16|1:1|4:3", "16:9")
    .option("--fps <fps>", "24|30", (v) => parseInt(v, 10))
    .option("--fit <mode>", "cover|contain", "cover")
    .option("--pad-color <hex>", "letterbox color when --fit contain (#RRGGBB)")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media slideshow --images https://.../a.png https://.../b.png https://.../c.png --audio https://.../track.mp3 --transition dissolve --watch
  $ nodaro media slideshow --images https://.../a.png https://.../b.png --per-image 2.5 --motion alternate --watch`)
    .action(
      async (
        opts: { images: string[]; audio?: string; durations?: string; perImage?: number; transition?: string; transitionDuration?: number; motion?: string; intensity?: number; resolution?: string; aspectRatio?: string; fps?: number; fit?: string; padColor?: string } & WatchOpts,
      ) => {
        try {
          if (opts.images.length < 2) {
            warn("Slideshow needs at least 2 images. For a single still, use: nodaro media still-to-video")
            process.exit(1)
          }
          const imageDurations = opts.durations
            ? opts.durations.split(",").map((d) => {
                const t = d.trim().toLowerCase()
                return t === "auto" || t === "" ? null : parseFloat(t)
              })
            : undefined
          const client = buildClient(opts.profile)
          const result = await client.media.slideshow({
            imageUrls: opts.images,
            ...(opts.audio !== undefined ? { audioUrl: opts.audio } : {}),
            ...(imageDurations !== undefined ? { imageDurations } : {}),
            ...(opts.perImage !== undefined ? { perImageDuration: opts.perImage } : {}),
            ...(opts.transition !== undefined ? { transition: opts.transition } : {}),
            ...(opts.transitionDuration !== undefined ? { transitionDuration: opts.transitionDuration } : {}),
            ...(opts.motion !== undefined ? { motion: opts.motion as "none" } : {}),
            ...(opts.intensity !== undefined ? { intensity: opts.intensity } : {}),
            ...(opts.resolution !== undefined ? { resolution: opts.resolution as "1080p" } : {}),
            ...(opts.aspectRatio !== undefined ? { aspectRatio: opts.aspectRatio as "16:9" } : {}),
            ...(opts.fps !== undefined ? { fps: opts.fps as 30 } : {}),
            ...(opts.fit !== undefined ? { fit: opts.fit as "cover" } : {}),
            ...(opts.padColor !== undefined ? { padColor: opts.padColor } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "slideshow" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("trim-audio")
    .description("trim (and extract) audio from a video or audio source")
    .option("--video <url>", "video URL to extract + trim audio from")
    .option("--audio <url>", "audio URL to trim")
    .option("--start <sec>", "range start in seconds", parseFloat)
    .option("--end <sec>", "range end in seconds", parseFloat)
    .option("--format <fmt>", "output format: mp3 (default), wav, or aac")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Example:
  $ nodaro media trim-audio --video https://.../clip.mp4 --start 0 --end 30 --format wav --watch`)
    .action(
      async (
        opts: { video?: string; audio?: string; start?: number; end?: number; format?: string } & WatchOpts,
      ) => {
        try {
          if (!opts.video && !opts.audio) {
            warn("Provide --video <url> or --audio <url> (one is required)")
            process.exit(1)
          }
          if (opts.format && !["mp3", "wav", "aac"].includes(opts.format)) {
            warn(`--format must be mp3, wav, or aac (got "${opts.format}")`)
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.media.trimAudio({
            ...(opts.video ? { videoUrl: opts.video } : {}),
            ...(opts.audio ? { audioUrl: opts.audio } : {}),
            ...(opts.start !== undefined ? { startTime: opts.start } : {}),
            ...(opts.end !== undefined ? { endTime: opts.end } : {}),
            ...(opts.format ? { audioFormat: opts.format as "mp3" | "wav" | "aac" } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "trim audio" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("split-media")
    .description("cut a video and/or an audio file into parts between a minimum and a maximum length (frame/sample-exact)")
    .option("--video <url>", "video URL to split")
    .option("--audio <url>", "audio URL to split (split on its own when --video is given too)")
    .requiredOption("--chunk-duration <sec>", "longest a part may be, in seconds (at least 1)", parseFloat)
    .option("--min-part-duration <sec>", "shortest a part may be, in seconds (default 4, never above --chunk-duration)", parseFloat)
    .option("--format <fmt>", "audio parts format: mp3 (default), wav, or aac")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
The parts are on the finished job's output_data: videoUrls[] / audioUrls[], chunkCount, partDurationsSec[].

Examples:
  $ nodaro media split-media --video https://.../talk.mp4 --chunk-duration 60 --watch
  $ nodaro media split-media --audio https://.../episode.mp3 --chunk-duration 300 --min-part-duration 120 --format wav --watch`)
    .action(
      async (
        opts: {
          video?: string
          audio?: string
          chunkDuration: number
          minPartDuration?: number
          format?: string
        } & WatchOpts,
      ) => {
        try {
          if (!opts.video && !opts.audio) {
            warn("Provide --video <url>, --audio <url>, or both")
            process.exit(1)
          }
          if (!Number.isFinite(opts.chunkDuration) || opts.chunkDuration < 1) {
            warn("--chunk-duration must be a number of seconds, at least 1")
            process.exit(1)
          }
          if (opts.minPartDuration !== undefined) {
            if (!Number.isFinite(opts.minPartDuration) || opts.minPartDuration < 0) {
              warn("--min-part-duration must be a number of seconds, 0 or more")
              process.exit(1)
            }
            if (opts.minPartDuration > opts.chunkDuration) {
              warn("--min-part-duration must not be longer than --chunk-duration")
              process.exit(1)
            }
          }
          if (opts.format && !["mp3", "wav", "aac"].includes(opts.format)) {
            warn(`--format must be mp3, wav, or aac (got "${opts.format}")`)
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.media.splitMedia({
            ...(opts.video ? { videoUrl: opts.video } : {}),
            ...(opts.audio ? { audioUrl: opts.audio } : {}),
            chunkDuration: opts.chunkDuration,
            ...(opts.minPartDuration !== undefined ? { minPartDuration: opts.minPartDuration } : {}),
            ...(opts.format ? { audioFormat: opts.format as "mp3" | "wav" | "aac" } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "split into chunks" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("add-captions <videoUrl>")
    .description(
      "burn captions into a video — static subtitles, or a kinetic word-highlight / karaoke / tiktok-words / word-pop / bouncy render",
    )
    .option("--text <text>", "the caption text — spaced evenly across the video when no word timings are given")
    .option(
      "--captions-file <path>",
      "JSON array of word-timed entries [{ text, startMs, endMs }] — one per WORD for the kinetic styles; a transcribe job's output_data.words drops in verbatim",
    )
    .option("--style <style>", `caption style: ${ALL_CAPTION_STYLES.join(" | ")} (default subtitle)`)
    .option(
      "--look <look>",
      `kinetic look preset: ${CAPTION_LOOK_IDS.join(" | ")} — an unset look renders as ${DEFAULT_CAPTION_LOOK}; the levers below override its individual fields`,
    )
    .option("--position <pos>", "bottom (default) | top | center")
    .option("--position-y <pct>", "the caption block's CENTRE as % of height (0-100) — overrides --position", parseFloat)
    .option("--font-size <px>", "font size in px (12-200)", parseFloat)
    .option("--font-family <name>", "font face — see the list below")
    .option("--font-weight <n>", "CSS font weight, 100-900 in 100s", (v) => parseInt(v, 10))
    .option("--color <color>", "caption text colour")
    .option("--background-color <color>", "caption background colour")
    .option("--stroke-color <color>", "outline colour")
    .option("--stroke-width <px>", "outline width in px, 0-40", parseFloat)
    .option("--highlight-color <color>", "colour of the word being spoken (kinetic styles only)")
    .option("--uppercase", "force UPPERCASE captions")
    .option("--no-uppercase", "keep mixed case (the default outline look is UPPERCASE)")
    .option(
      "--max-words-per-line <n>",
      `cap the words on one caption line (or tiktok-words page), ${CAPTION_MAX_WORDS_PER_LINE_MIN}-${CAPTION_MAX_WORDS_PER_LINE_MAX} — unset fits the frame width`,
    )
    .option("--animate", "animate per-word motion on the kinetic styles (the default)")
    .option(
      "--no-animate",
      "freeze per-word motion on the kinetic styles — keeps grouping, line-holding and the spoken-word highlight (kinetic styles only)",
    )
    .option("--no-auto-transcribe", "do NOT transcribe the video's audio when no --text / --captions-file is given")
    .option(
      "--transcribe-provider <name>",
      `engine for the auto-transcription: ${CAPTION_TRANSCRIBE_LANES.join(" | ")} (nemotron-3-5-transcribe adds the video's started minutes to the price)`,
    )
    .option(
      "--segments-file <path>",
      "JSON array of caption SEGMENTS — non-overlapping { startMs, endMs } ranges, each with its own style/look/position overrides and optional own words",
    )
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Fonts: ${SUPPORTED_FONT_NAMES.join(", ")}

The styling levers (--look, --font-family, --font-weight, --stroke-*, --uppercase,
--position-y, --max-words-per-line) now apply to the static subtitle style too — a
subtitle carrying any of them renders via Remotion. Only --highlight-color and
--animate are kinetic-only; the subtitle style rejects them with a 400.

--animate is on by default; --no-animate freezes the per-word motion on the kinetic
styles (the grouping, line-holding and spoken-word highlight stay).

--max-words-per-line caps a line (or a tiktok-words page) ON TOP of the width budget,
sentence ends and pauses that already close one — 1-2 gives the punchy CapCut read.
It is inert on word-pop, which is always one word, and a --segments-file entry that
names its own overrides it for that range.

Examples:
  $ nodaro media add-captions https://.../clip.mp4 --style word-highlight --look outline --watch
  $ nodaro media add-captions https://.../clip.mp4 --captions-file words.json --style karaoke \\
      --no-auto-transcribe --highlight-color '#FFE600' --watch`)
    .action(
      async (
        videoUrl: string,
        opts: {
          text?: string
          captionsFile?: string
          style?: string
          look?: string
          position?: string
          positionY?: number
          fontSize?: number
          fontFamily?: string
          fontWeight?: number
          color?: string
          backgroundColor?: string
          strokeColor?: string
          strokeWidth?: number
          highlightColor?: string
          uppercase?: boolean
          maxWordsPerLine?: string
          animate?: boolean
          autoTranscribe?: boolean
          transcribeProvider?: string
          segmentsFile?: string
        } & WatchOpts,
      ) => {
        try {
          if (opts.style && !(ALL_CAPTION_STYLES as readonly string[]).includes(opts.style)) {
            warn(`--style must be one of ${ALL_CAPTION_STYLES.join(", ")} (got "${opts.style}")`)
            process.exit(1)
          }
          if (opts.look && !(CAPTION_LOOK_IDS as readonly string[]).includes(opts.look)) {
            warn(`--look must be one of ${CAPTION_LOOK_IDS.join(", ")} (got "${opts.look}")`)
            process.exit(1)
          }
          if (opts.position && !["bottom", "top", "center"].includes(opts.position)) {
            warn(`--position must be bottom, top, or center (got "${opts.position}")`)
            process.exit(1)
          }
          if (opts.fontFamily && !(SUPPORTED_FONT_NAMES as readonly string[]).includes(opts.fontFamily)) {
            warn(`--font-family must be one of ${SUPPORTED_FONT_NAMES.join(", ")} (got "${opts.fontFamily}")`)
            process.exit(1)
          }
          if (
            opts.fontWeight !== undefined &&
            (!Number.isInteger(opts.fontWeight) || opts.fontWeight < 100 || opts.fontWeight > 900 || opts.fontWeight % 100 !== 0)
          ) {
            warn(`--font-weight must be 100-900 in steps of 100 (got "${opts.fontWeight}")`)
            process.exit(1)
          }
          if (opts.transcribeProvider && !(CAPTION_TRANSCRIBE_LANES as readonly string[]).includes(opts.transcribeProvider)) {
            warn(`--transcribe-provider must be one of ${CAPTION_TRANSCRIBE_LANES.join(", ")} (got "${opts.transcribeProvider}")`)
            process.exit(1)
          }
          const maxWordsPerLine =
            opts.maxWordsPerLine !== undefined ? parseMaxWordsPerLine(opts.maxWordsPerLine) : undefined
          const captions = opts.captionsFile
            ? readJsonArrayFile<CaptionEntry>(opts.captionsFile, "--captions-file")
            : undefined
          const segments = opts.segmentsFile
            ? readJsonArrayFile<CaptionSegmentInput>(opts.segmentsFile, "--segments-file")
            : undefined
          const client = buildClient(opts.profile)
          const result = await client.media.addCaptions({
            videoUrl,
            ...(opts.text !== undefined ? { text: opts.text } : {}),
            ...(captions ? { captions } : {}),
            ...(segments ? { segments } : {}),
            ...(opts.style ? { style: opts.style as CaptionStyle } : {}),
            ...(opts.look ? { look: opts.look as CaptionLookId } : {}),
            ...(opts.position ? { position: opts.position as "bottom" | "top" | "center" } : {}),
            ...(opts.positionY !== undefined ? { positionY: opts.positionY } : {}),
            ...(opts.fontSize !== undefined ? { fontSize: opts.fontSize } : {}),
            ...(opts.fontFamily ? { fontFamily: opts.fontFamily as SupportedFontName } : {}),
            ...(opts.fontWeight !== undefined ? { fontWeight: opts.fontWeight } : {}),
            ...(opts.color ? { color: opts.color } : {}),
            ...(opts.backgroundColor ? { backgroundColor: opts.backgroundColor } : {}),
            ...(opts.strokeColor ? { strokeColor: opts.strokeColor } : {}),
            ...(opts.strokeWidth !== undefined ? { strokeWidth: opts.strokeWidth } : {}),
            ...(opts.highlightColor ? { highlightColor: opts.highlightColor } : {}),
            ...(maxWordsPerLine !== undefined ? { maxWordsPerLine } : {}),
            // Tri-state: commander leaves it undefined unless --uppercase / --no-uppercase
            // was passed, so an untouched flag keeps the look's own casing.
            ...(opts.uppercase !== undefined ? { uppercase: opts.uppercase } : {}),
            // Same tri-state as --uppercase: undefined unless --animate / --no-animate
            // was passed, so an untouched flag keeps the server default (animate: true).
            ...(opts.animate !== undefined ? { animate: opts.animate } : {}),
            // Commander defaults a lone `--no-x` flag to TRUE, so only an
            // explicit `--no-auto-transcribe` may reach the wire — otherwise
            // every call would pin auto_transcribe and the route could never
            // see an absent flag.
            ...(opts.autoTranscribe === false ? { autoTranscribe: false } : {}),
            ...(opts.transcribeProvider ? { transcribeProvider: opts.transcribeProvider as CaptionTranscribeLane } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: opts.style ?? "subtitle",
          })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("collage <imageUrls...>")
    .description("composite 2–30 images into ONE large 2K/4K collage (smart justified layout — no cropping — or uniform grid)")
    .option(
      "--sizes <list>",
      "comma-separated per-image size hints aligned with the images: 0 auto (default), 1 big (~2× linear), 2 medium, 3 small (~½). Relative — smart layout only",
    )
    .option("--numbered", "stamp 1-based sequence numbers at each image's corner (storyboard mode)")
    .option("--badge-position <corner>", "where the number/label badges sit: top-left (default) or top-right")
    .option(
      "--label <text>",
      'per-image caption shown after the number; repeat once per image, in order (pass "" to skip one)',
      collectVariadic,
    )
    .option("--layout <layout>", "smart (default — justified rows, output height floats) or grid (uniform letterboxed cells)")
    .option("--resolution <res>", "long-edge resolution: 2K or 4K (default 4K)")
    .option("--aspect-ratio <W:H>", 'output canvas ratio, e.g. "4:3" (exact in grid; a target shape in smart)')
    .option("--gap <px>", "gap between images + outer margin in px (default 24)", (v) => parseInt(v, 10))
    .option("--background-color <hex>", "background shown in the gaps, #RRGGBB")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media collage https://x/a.png https://x/b.png https://x/c.png --watch
  $ nodaro media collage https://x/hero.png https://x/b.png https://x/c.png --sizes 1,3,3 --aspect-ratio 16:9 --watch
  $ nodaro media collage https://x/a.png https://x/b.png https://x/c.png --numbered --label Wide --label "" --label Close-up --watch

--sizes aligns by position: "1,3,3" renders the first image big and the other
two small. Hints are relative — all-equal hints change nothing, and the grid
layout ignores them.

--numbered stamps 1, 2, 3… at each image's top-left corner, in the order the
images are passed (--badge-position top-right moves the badges). Repeat --label once per image (in the same order) to caption it
after the number ("3 · Close-up"); pass "" to skip a label for one image.`)
    .action(
      async (
        imageUrls: string[],
        opts: {
          sizes?: string
          numbered?: boolean
          badgePosition?: string
          label?: string[]
          layout?: string
          resolution?: string
          aspectRatio?: string
          gap?: number
          backgroundColor?: string
        } & WatchOpts,
      ) => {
        try {
          if (imageUrls.length < 2) {
            warn(`Provide at least 2 image URLs (got ${imageUrls.length})`)
            process.exit(1)
          }
          if (opts.layout && !["smart", "grid"].includes(opts.layout)) {
            warn(`--layout must be smart or grid (got "${opts.layout}")`)
            process.exit(1)
          }
          if (opts.resolution && !["2K", "4K"].includes(opts.resolution)) {
            warn(`--resolution must be 2K or 4K (got "${opts.resolution}")`)
            process.exit(1)
          }
          if (opts.badgePosition && !["top-left", "top-right"].includes(opts.badgePosition)) {
            warn(`--badge-position must be top-left or top-right (got "${opts.badgePosition}")`)
            process.exit(1)
          }
          let imageSizes: Array<0 | 1 | 2 | 3> | undefined
          if (opts.sizes !== undefined) {
            const parsed = opts.sizes.split(",").map((s) => parseInt(s.trim(), 10))
            if (parsed.some((n) => !Number.isInteger(n) || n < 0 || n > 3) || parsed.length > imageUrls.length) {
              warn(`--sizes must be comma-separated 0–3 hints, at most one per image (got "${opts.sizes}")`)
              process.exit(1)
            }
            imageSizes = parsed as Array<0 | 1 | 2 | 3>
          }
          // --label is repeatable and index-aligned with the image args; a
          // trimmed-empty label ('' to skip) becomes null so numbering stays
          // aligned. All-blank → omit the field (no captions).
          let imageLabels: Array<string | null> | undefined
          if (opts.label && opts.label.length > 0) {
            if (opts.label.length > imageUrls.length) {
              warn(`Too many --label values: ${opts.label.length} for ${imageUrls.length} images (one per image, in order)`)
              process.exit(1)
            }
            if (opts.label.some((s) => s.length > 80)) {
              warn("Each --label must be at most 80 characters")
              process.exit(1)
            }
            const mapped = opts.label.map((s) => s.trim() || null)
            if (mapped.some((l) => l !== null)) {
              imageLabels = mapped
            }
          }
          const client = buildClient(opts.profile)
          const result = await client.media.imageCollage({
            imageUrls,
            ...(imageSizes ? { imageSizes } : {}),
            ...(opts.numbered ? { numbered: true } : {}),
            ...(imageLabels ? { imageLabels } : {}),
            ...(opts.badgePosition ? { badgePosition: opts.badgePosition as "top-left" | "top-right" } : {}),
            ...(opts.layout ? { layout: opts.layout as "smart" | "grid" } : {}),
            ...(opts.resolution ? { resolution: opts.resolution as "2K" | "4K" } : {}),
            ...(opts.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}),
            ...(opts.gap !== undefined ? { gap: opts.gap } : {}),
            ...(opts.backgroundColor ? { backgroundColor: opts.backgroundColor } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "image collage" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("overlay <imageUrl> [layerUrls...]")
    .description("place layers on a base image, pixel-exactly (local compositor, no AI) — positional URLs are image layers; --layers-file for text/QR/shape layers")
    .option("--layers-file <path>", "JSON file with the full layers array (every kind and per-layer option; mutually exclusive with positional layer URLs)")
    .option("--anchor <anchor>", `the point each positional layer attaches to: ${OVERLAY_ANCHORS.join(" | ")} (default center)`)
    .option("--x <percent>", "offset from the anchor in % of the base width (negative on a right anchor moves inward)", parseFloat)
    .option("--y <percent>", "offset from the anchor in % of the base height (negative on a bottom anchor moves inward)", parseFloat)
    .option("--width <percent>", "layer width in % of the base width (default 25; height follows the layer's aspect)", parseFloat)
    .option("--opacity <0-1>", "layer opacity (default 1)", parseFloat)
    .option("--platform <id>", `also render the composite at a platform's size; repeat for more (${OVERLAY_PLATFORM_IDS.length} available, e.g. youtube-thumbnail)`, collectVariadic)
    .option("--qr-text <text>", "fills every QR layer that reads its link from the workflow (qr.fromInput)")
    .option("--mask-mode <mode>", "mask the job also emits (white = may change): none | layers | around (default — the ring an AI finish repaints) | outside")
    .option("--mask-spread <px>", "ring width in px for --mask-mode around (default 48)", (v) => parseInt(v, 10))
    .option("--canvas <WxH>", "output canvas in px (the base is placed into it); omit to keep the base's pixel size")
    .option("--base-fit <fit>", "how the base fills --canvas: contain or cover")
    .option("--background-color <hex>", "canvas background behind the base, #RRGGBB (with --canvas)")
    .option("--output-format <fmt>", "png (default, keeps transparency), jpg or webp")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media overlay https://x/base.png https://x/logo.svg --anchor bottom-right --x -4 --y -6 --width 12 --watch
  $ nodaro media overlay https://x/base.png https://x/logo.png --platform youtube-thumbnail --platform x-header --watch
  $ cat > layers.json <<'JSON'
  [{"kind":"text","text":{"content":"50% OFF","fontId":"anton","fontSize":9,"color":"#ffffff"},"anchor":"top-left","x":5,"y":5},
   {"kind":"qr","qr":{"text":"https://nodaro.ai"},"anchor":"bottom-right","x":-4,"y":-4,"width":14}]
  JSON
  $ nodaro media overlay https://x/base.png --layers-file layers.json --watch

Placement is in PERCENT of the base image, so the same call works on a 1K
preview and a 4K render. --anchor/--x/--y/--width/--opacity apply to EVERY
positional layer (the watermark case); per-layer control — and the text, QR and
shape kinds — goes through --layers-file.

Not sure where a layer should sit? \`nodaro media overlay-placement\` asks a
vision model and answers in these same units.`)
    .action(
      async (
        imageUrl: string,
        layerUrls: string[],
        opts: {
          layersFile?: string
          anchor?: string
          x?: number
          y?: number
          width?: number
          opacity?: number
          platform?: string[]
          qrText?: string
          maskMode?: string
          maskSpread?: number
          canvas?: string
          baseFit?: string
          backgroundColor?: string
          outputFormat?: string
        } & WatchOpts,
      ) => {
        try {
          if (opts.layersFile && layerUrls.length > 0) {
            warn("Pass layers EITHER as positional URLs OR with --layers-file, not both")
            process.exit(1)
          }
          if (!opts.layersFile && layerUrls.length === 0) {
            warn("Give at least one layer: a positional image URL, or --layers-file with the layers array")
            process.exit(1)
          }
          if (opts.anchor && !(OVERLAY_ANCHORS as readonly string[]).includes(opts.anchor)) {
            warn(`--anchor must be one of ${OVERLAY_ANCHORS.join(", ")} (got "${opts.anchor}")`)
            process.exit(1)
          }
          if (opts.maskMode && !["none", "layers", "around", "outside"].includes(opts.maskMode)) {
            warn(`--mask-mode must be none, layers, around or outside (got "${opts.maskMode}")`)
            process.exit(1)
          }
          if (opts.baseFit && !["contain", "cover"].includes(opts.baseFit)) {
            warn(`--base-fit must be contain or cover (got "${opts.baseFit}")`)
            process.exit(1)
          }
          if (opts.outputFormat && !["png", "jpg", "webp"].includes(opts.outputFormat)) {
            warn(`--output-format must be png, jpg or webp (got "${opts.outputFormat}")`)
            process.exit(1)
          }
          const unknownPlatforms = (opts.platform ?? []).filter(
            (p) => !(OVERLAY_PLATFORM_IDS as readonly string[]).includes(p),
          )
          if (unknownPlatforms.length > 0) {
            warn(`Unknown --platform: ${unknownPlatforms.join(", ")}. Available: ${OVERLAY_PLATFORM_IDS.join(", ")}`)
            process.exit(1)
          }

          // Positional URLs are image layers sharing the flag placement; a
          // layers file carries whatever the route accepts, verbatim.
          let layers: Array<Record<string, unknown>>
          if (opts.layersFile) {
            const parsed = JSON.parse(readFileSync(opts.layersFile, "utf8")) as unknown
            if (!Array.isArray(parsed) || parsed.length === 0) {
              warn(`--layers-file must contain a non-empty JSON array of layers (${opts.layersFile})`)
              process.exit(1)
            }
            layers = parsed as Array<Record<string, unknown>>
          } else {
            const placement = {
              ...(opts.anchor ? { anchor: opts.anchor as OverlayAnchor } : {}),
              ...(opts.x !== undefined ? { x: opts.x } : {}),
              ...(opts.y !== undefined ? { y: opts.y } : {}),
              ...(opts.width !== undefined ? { width: opts.width } : {}),
              ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
            }
            layers = layerUrls.map((url) => ({ imageUrl: url, ...placement }))
          }

          const canvas = opts.canvas ? parseCanvas(opts.canvas) : undefined
          const client = buildClient(opts.profile)
          const result = await client.media.imageOverlay({
            imageUrl,
            layers: layers as Parameters<typeof client.media.imageOverlay>[0]["layers"],
            ...(canvas
              ? { canvas: { ...canvas, ...(opts.backgroundColor ? { backgroundColor: opts.backgroundColor } : {}) } }
              : {}),
            ...(opts.baseFit ? { baseFit: opts.baseFit as "contain" | "cover" } : {}),
            ...(opts.outputFormat ? { outputFormat: opts.outputFormat as "png" | "jpg" | "webp" } : {}),
            ...(opts.platform?.length ? { variants: opts.platform as OverlayPlatformId[] } : {}),
            ...(opts.qrText ? { qrText: opts.qrText } : {}),
            ...(opts.maskMode ? { maskMode: opts.maskMode as "none" | "layers" | "around" | "outside" } : {}),
            ...(opts.maskSpread !== undefined ? { maskSpread: opts.maskSpread } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "image overlay" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("video-overlay <videoUrl> [layerUrls...]")
    .description("place timed image or video layers over a video (local compositor, no AI) — positional URLs are image layers, one --at each; video layers come from --layers-file")
    .option("--at <start[-end]>", 'a positional layer\'s window in seconds ("3" = from 3 s to the end, "1.2-2.6"); repeat once per layer, in order', collectVariadic)
    .option("--preset <id>", `placement for every positional layer: ${VIDEO_OVERLAY_PRESET_IDS.join(" | ")} (default: a corner badge — bottom-right, or the --corner given)`)
    .option("--corner <corner>", `with --preset corner-badge: ${VIDEO_OVERLAY_CORNERS.join(" | ")} (default bottom-right)`)
    .option("--layers-file <path>", "JSON file with the full layers array — image or video layers, custom boxes, opacity, animate, zIndex, a video layer's sound (mutually exclusive with positional layer URLs)")
    .option("--aspect <ratio>", `render onto a ${VIDEO_OVERLAY_OUTPUT_ASPECTS.join(" | ")} canvas instead of the video's own size`)
    .option("--base-fit <fit>", "with --aspect: how the video fills the canvas, cover (default) or contain")
    .option("--background-color <hex>", "with --aspect: the padding colour under --base-fit contain, #RRGGBB")
    .option("--layout <id>", `a named layout that places the base, the first video layer or both: ${VIDEO_OVERLAY_LAYOUT_IDS.join(" | ")} (all but pip need --aspect)`)
    .option("--base-box <json>", 'with --aspect: where the base video sits, as a layer box, e.g. \'{"anchor":"bottom","width":100}\'')
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media video-overlay https://x/clip.mp4 https://x/shot1.png https://x/shot2.png --at 1.2-2.6 --at 3-4.4 --preset card --watch
  $ nodaro media video-overlay https://x/clip.mp4 https://x/logo.png --at 0 --preset corner-badge --corner top-right --watch
  $ nodaro media video-overlay https://x/clip.mp4 --layers-file layers.json --aspect 9:16 --watch
  $ nodaro media video-overlay https://x/talk.mp4 https://x/card.png --at 0 --aspect 9:16 --layout video-bottom --watch
  $ nodaro media video-overlay https://x/main.mp4 --layers-file guest.json --layout pip --watch

A layers file holds the API's layers array, e.g.
  [{"imageUrl":"https://x/logo.png","start":0,"anchor":"top-left","x":4,"y":4,"width":12,"opacity":0.9}]
A video layer takes "videoUrl" instead of "imageUrl" (at most 2 per run); its
sound is off unless it sets "sound", e.g. guest.json:
  [{"videoUrl":"https://x/guest.mp4","start":0,"corner":"top-right","sound":{"volume":0.8}}]
Placement is in PERCENT of the output frame. An explicit box field overrides a
preset; a layer with neither is a corner badge (bottom-right, or the corner it
names). Layouts: video-bottom / video-top put the base video whole against that
edge; stack-whole / stack-filled put it above the first video layer (whole, or
each cropped to half the frame); pip puts the first video layer in its corner.`)
    .action(
      async (
        videoUrl: string,
        layerUrls: string[],
        opts: {
          at?: string[]
          preset?: string
          corner?: string
          layersFile?: string
          aspect?: string
          baseFit?: string
          backgroundColor?: string
          layout?: string
          baseBox?: string
        } & WatchOpts,
      ) => {
        try {
          if (opts.layersFile && layerUrls.length > 0) {
            warn("Pass layers EITHER as positional URLs OR with --layers-file, not both")
            process.exit(1)
          }
          if (!opts.layersFile && layerUrls.length === 0) {
            warn("Give at least one layer: a positional image URL (with its --at), or --layers-file with the layers array")
            process.exit(1)
          }
          if (opts.layersFile && (opts.at?.length || opts.preset || opts.corner)) {
            warn("--at, --preset and --corner apply to positional layers — put them inside the --layers-file entries instead")
            process.exit(1)
          }
          if (opts.preset && !isVideoOverlayPresetId(opts.preset)) {
            warn(`--preset must be one of ${VIDEO_OVERLAY_PRESET_IDS.join(", ")} (got "${opts.preset}")`)
            process.exit(1)
          }
          if (opts.corner && !isVideoOverlayCorner(opts.corner)) {
            warn(`--corner must be one of ${VIDEO_OVERLAY_CORNERS.join(", ")} (got "${opts.corner}")`)
            process.exit(1)
          }
          if (opts.aspect && !isVideoOverlayOutputAspect(opts.aspect)) {
            warn(`--aspect must be one of ${VIDEO_OVERLAY_OUTPUT_ASPECTS.join(", ")} (got "${opts.aspect}")`)
            process.exit(1)
          }
          if (opts.baseFit && !(VIDEO_OVERLAY_FITS as readonly string[]).includes(opts.baseFit)) {
            warn(`--base-fit must be cover or contain (got "${opts.baseFit}")`)
            process.exit(1)
          }
          if ((opts.baseFit || opts.backgroundColor) && !opts.aspect) {
            warn("--base-fit and --background-color need --aspect")
            process.exit(1)
          }
          if (opts.layout && !isVideoOverlayLayoutId(opts.layout)) {
            warn(`--layout must be one of ${VIDEO_OVERLAY_LAYOUT_IDS.join(", ")} (got "${opts.layout}")`)
            process.exit(1)
          }
          const baseBox = opts.baseBox !== undefined ? parseJsonObjectFlag<VideoOverlayBaseBoxSpec>(opts.baseBox, "--base-box") : undefined
          if (baseBox && !opts.aspect) {
            warn("--base-box needs --aspect")
            process.exit(1)
          }

          // Positional URLs pair with their --at windows and share the preset;
          // a layers file carries whatever the route accepts, verbatim.
          let layers: VideoOverlayLayerSpec[]
          if (opts.layersFile) {
            layers = readJsonArrayFile<VideoOverlayLayerSpec>(opts.layersFile, "--layers-file")
          } else {
            const at = opts.at ?? []
            if (at.length !== layerUrls.length) {
              warn(`Give one --at per layer URL, in order (${layerUrls.length} layer URL(s), ${at.length} --at)`)
              process.exit(1)
            }
            layers = layerUrls.map((imageUrl, i) => ({
              imageUrl,
              ...parseAt(at[i]),
              ...(opts.preset ? { preset: opts.preset as VideoOverlayPresetId } : {}),
              ...(opts.corner ? { corner: opts.corner as VideoOverlayCorner } : {}),
            }))
          }

          const client = buildClient(opts.profile)
          const result = await client.media.videoOverlay({
            videoUrl,
            layers,
            ...(opts.aspect ? { outputAspect: opts.aspect as VideoOverlayOutputAspect } : {}),
            ...(opts.baseFit ? { baseFit: opts.baseFit as VideoOverlayFit } : {}),
            ...(opts.backgroundColor ? { backgroundColor: opts.backgroundColor } : {}),
            ...(opts.layout ? { layout: opts.layout as VideoOverlayLayoutId } : {}),
            // The box's fields go as given; the route fills x, y and fit and refuses a partial or out-of-range box.
            ...(baseBox ? { baseBox } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "video overlay" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("generate-mask <imageUrl> <prompt>")
    .description("select a subject described in text in an image (Grounded SAM) and get a black-and-white mask image back (white = the subject)")
    .option("--threshold <n>", `segmentation confidence ${GENERATE_MASK_LIMITS.THRESHOLD_MIN}–${GENERATE_MASK_LIMITS.THRESHOLD_MAX} (default ${GENERATE_MASK_LIMITS.THRESHOLD_DEFAULT}; lower selects more)`, parseFloat)
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media generate-mask https://x/portrait.png "the person" --watch
  $ nodaro media generate-mask https://x/landscape.jpg "sky and clouds" --threshold 0.2 --watch --json

The finished job's output carries \`maskUrl\` (the mask) and \`imageUrl\` (the source
image, passed through unchanged): \`nodaro jobs get <jobId>\`. Use the mask for inpainting.`)
    .action(async (imageUrl: string, prompt: string, opts: { threshold?: number } & WatchOpts) => {
      try {
        if (opts.threshold !== undefined && !(opts.threshold >= GENERATE_MASK_LIMITS.THRESHOLD_MIN && opts.threshold <= GENERATE_MASK_LIMITS.THRESHOLD_MAX)) {
          warn(`--threshold must be between ${GENERATE_MASK_LIMITS.THRESHOLD_MIN} and ${GENERATE_MASK_LIMITS.THRESHOLD_MAX}`)
          process.exit(1)
        }
        const client = buildClient(opts.profile)
        const result = await client.nodes.run("generate-mask", {
          imageUrl,
          prompt,
          ...(opts.threshold !== undefined ? { threshold: opts.threshold } : {}),
        })
        await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "mask" })
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("split-layers <imageUrl>")
    .description("split one image into a base picture and separate layers — each element on its own transparent PNG, with its name, stacking order and the box it sits in on the base")
    .option("--model <model>", `${SPLIT_LAYERS_MODELS.join(" | ")} (default seedream-5.5); nano-banana-3 takes --resolution, --num-layers and --layer-prompt instead of --max-layers and --size, and is charged per image returned`)
    .option("--resolution <res>", `nano-banana-3 only: ${SPLIT_LAYERS_RESOLUTIONS.join(" | ")} (default 1K)`)
    .option("--num-layers <n>", `nano-banana-3 only: how many layers, the background included, ${SPLIT_LAYERS_NB3_LAYERS.min}–${SPLIT_LAYERS_NB3_LAYERS.max}, or auto (default: the model decides)`)
    .option("--layer-prompt <text>", `nano-banana-3 only, repeatable: one description per layer, the background's first; ${SPLIT_LAYERS_NB3_LAYERS.min}–${SPLIT_LAYERS_NB3_LAYERS.max} of them, up to ${SPLIT_LAYERS_LAYER_PROMPT_MAX} characters each`, (v: string, prev: string[] | undefined) => [...(prev ?? []), v])
    .option("--max-layers <n>", `the most layers to make, ${SPLIT_LAYERS_MAX_LAYERS.min}–${SPLIT_LAYERS_MAX_LAYERS.max} (default ${SPLIT_LAYERS_MAX_LAYERS.default}); more elements than that merge into fewer layers`, (v) => Number(v))
    .option("--size <size>", `each image's pixel budget: ${SPLIT_LAYERS_SIZES.join(" | ")} (default 1K; auto keeps the picture's own size, between 1K and 2K)`)
    .option("--prompt <text>", `what to separate, up to ${SPLIT_LAYERS_PROMPT_MAX.toLocaleString("en-US")} characters (default: the main elements are found automatically)`)
    .option("--session <id>", "a generation session of yours to file the job in")
    .option("--idempotency-key <key>", "sent as Idempotency-Key: a retry with the same key answers the job already started")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media split-layers https://x/poster.png --watch
  $ nodaro media split-layers https://x/poster.png --max-layers 4 --size 2K --prompt "the title, the car, the sky" --watch --json
  $ nodaro media split-layers https://x/poster.png --session <sessionId> --idempotency-key poster-1-layers
  $ nodaro media split-layers https://x/poster.png --model nano-banana-3 --resolution 2K --watch
  $ nodaro media split-layers https://x/shop.png --model nano-banana-3 --layer-prompt "the street behind the window" --layer-prompt "the baker" --layer-prompt "the tray of croissants" --watch

The finished job's output carries \`imageUrl\` (the base picture), \`layers\` (each
layer's transparent PNG, bottom to top) and \`layerData\` (per layer: name,
zIndex, the file's own width/height, \`box\` — where it sits on the base, in
the base's pixels — and \`baseUrl\`, the base it was cut from). A layer is
cropped to its element: scale it to its box to put it back in place. A run holds the price of --max-layers + 1 images and is
charged only for the images it returns. With nano-banana-3 every layer covers the whole picture, at the
picture's own shape, and a run holds --num-layers images (else one per --layer-prompt, else 10).`)
    .action(async (imageUrl: string, opts: { model?: string; resolution?: string; numLayers?: string; layerPrompt?: string[]; maxLayers?: number; size?: string; prompt?: string; session?: string; idempotencyKey?: string } & WatchOpts) => {
      try {
        if (opts.model !== undefined && !(SPLIT_LAYERS_MODELS as readonly string[]).includes(opts.model)) {
          warn(`--model must be one of ${SPLIT_LAYERS_MODELS.join(", ")} (got "${opts.model}")`)
          process.exit(1)
        }
        if (opts.resolution !== undefined && !(SPLIT_LAYERS_RESOLUTIONS as readonly string[]).includes(opts.resolution)) {
          warn(`--resolution must be one of ${SPLIT_LAYERS_RESOLUTIONS.join(", ")} (got "${opts.resolution}")`)
          process.exit(1)
        }
        const numLayers = opts.numLayers !== undefined ? parseNumLayers(opts.numLayers) : undefined
        if (opts.numLayers !== undefined && numLayers === undefined) {
          warn(`--num-layers must be auto or a whole number from ${SPLIT_LAYERS_NB3_LAYERS.min} to ${SPLIT_LAYERS_NB3_LAYERS.max} (got "${opts.numLayers}")`)
          process.exit(1)
        }
        const layerPromptsProblem = splitLayersNb3Problem(numLayers, opts.layerPrompt)
        if (layerPromptsProblem) {
          warn(layerPromptsProblem)
          process.exit(1)
        }
        if (opts.maxLayers !== undefined && !(Number.isInteger(opts.maxLayers) && opts.maxLayers >= SPLIT_LAYERS_MAX_LAYERS.min && opts.maxLayers <= SPLIT_LAYERS_MAX_LAYERS.max)) {
          warn(`--max-layers must be a whole number from ${SPLIT_LAYERS_MAX_LAYERS.min} to ${SPLIT_LAYERS_MAX_LAYERS.max}`)
          process.exit(1)
        }
        if (opts.size !== undefined && !(SPLIT_LAYERS_SIZES as readonly string[]).includes(opts.size)) {
          warn(`--size must be one of ${SPLIT_LAYERS_SIZES.join(", ")} (got "${opts.size}")`)
          process.exit(1)
        }
        if (opts.prompt !== undefined && opts.prompt.length > SPLIT_LAYERS_PROMPT_MAX) {
          warn(`--prompt must be at most ${SPLIT_LAYERS_PROMPT_MAX.toLocaleString("en-US")} characters`)
          process.exit(1)
        }
        const client = buildClient(opts.profile)
        const result = await client.media.splitIntoLayers({
          imageUrl,
          ...(opts.model !== undefined ? { provider: opts.model as SplitIntoLayersModel } : {}),
          ...(opts.resolution !== undefined ? { resolution: opts.resolution as SplitIntoLayersResolution } : {}),
          ...(numLayers !== undefined ? { numLayers } : {}),
          ...(opts.layerPrompt ? { layerPrompts: opts.layerPrompt } : {}),
          ...(opts.maxLayers !== undefined ? { maxLayers: opts.maxLayers } : {}),
          ...(opts.size !== undefined ? { size: opts.size as SplitIntoLayersSize } : {}),
          ...(opts.prompt ? { prompt: opts.prompt } : {}),
          ...(opts.session !== undefined ? { sessionId: opts.session } : {}),
        }, opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {})
        await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "split into layers" })
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("segment-objects <imageUrl>")
    .description("cut objects out of one picture — one transparent PNG per object, in the order named — by name and/or a marked copy of the picture")
    .option("--object <name>", `repeatable: an object to cut out, ${SEGMENT_OBJECTS_OBJECTS.min}–${SEGMENT_OBJECTS_OBJECTS.max} of them, up to ${SEGMENT_OBJECTS_OBJECTS.maxChars} characters each; one cutout per name, in order`, (v: string, prev: string[] | undefined) => [...(prev ?? []), v])
    .option("--marked <imageUrl>", "a copy of the picture (same width and height) with a red box or circle around each object; with --object too, the names describe the marked objects")
    .option("--placement <placement>", `${SEGMENT_OBJECTS_PLACEMENTS.join(" | ")} (default original: the picture's shape, the object in place; centered: tightly cropped and redrawn)`)
    .option("--resolution <res>", `${SEGMENT_OBJECTS_RESOLUTIONS.join(" | ")} (default 1K), for every cutout`)
    .option("--prompt <text>", `extra instructions, up to ${SEGMENT_OBJECTS_PROMPT_MAX} characters`)
    .option("--session <id>", "a generation session of yours to file the job in")
    .option("--idempotency-key <key>", "sent as Idempotency-Key: a retry with the same key answers the job already started")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media segment-objects https://x/desk.png --object "the red mug" --object "the laptop" --watch
  $ nodaro media segment-objects https://x/desk.png --object "the red mug" --placement centered --resolution 2K --watch --json
  $ nodaro media segment-objects https://x/desk.png --marked https://x/desk-marked.png --watch
  $ nodaro media segment-objects https://x/desk.png --object "the lamp" --session <sessionId> --idempotency-key desk-1-lamp

The finished job's output carries \`imageUrl\` (the first cutout) and \`objects\`
(every cutout saved, in the order named, the first included). A run holds one
cutout per --object (6 with --marked alone) at its resolution and is charged per
cutout returned, never more.`)
    .action(async (imageUrl: string, opts: { object?: string[]; marked?: string; placement?: string; resolution?: string; prompt?: string; session?: string; idempotencyKey?: string } & WatchOpts) => {
      try {
        if (opts.placement !== undefined && !(SEGMENT_OBJECTS_PLACEMENTS as readonly string[]).includes(opts.placement)) {
          warn(`--placement must be one of ${SEGMENT_OBJECTS_PLACEMENTS.join(", ")} (got "${opts.placement}")`)
          process.exit(1)
        }
        if (opts.resolution !== undefined && !(SEGMENT_OBJECTS_RESOLUTIONS as readonly string[]).includes(opts.resolution)) {
          warn(`--resolution must be one of ${SEGMENT_OBJECTS_RESOLUTIONS.join(", ")} (got "${opts.resolution}")`)
          process.exit(1)
        }
        const problem = segmentObjectsProblem(opts.object, opts.marked !== undefined, opts.prompt)
        if (problem) {
          warn(problem)
          process.exit(1)
        }
        const prompt = opts.prompt?.trim()
        const client = buildClient(opts.profile)
        const result = await client.media.segmentObjects({
          imageUrl,
          ...(opts.object?.length ? { objects: opts.object.map((o) => o.trim()) } : {}),
          ...(opts.marked !== undefined ? { markedImageUrl: opts.marked } : {}),
          ...(opts.placement !== undefined ? { placement: opts.placement as SegmentObjectsPlacement } : {}),
          ...(opts.resolution !== undefined ? { resolution: opts.resolution as SegmentObjectsResolution } : {}),
          ...(prompt ? { prompt } : {}),
          ...(opts.session !== undefined ? { sessionId: opts.session } : {}),
        }, opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {})
        await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "segment objects" })
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("video-mask <videoUrl> <prompt>")
    .description("track a subject described in text through a video (SAM 3.1, or --model sam-3 at half the price) and get a black-and-white mask video back (white = the subject)")
    .option("--model <model>", `${VIDEO_MASK_PROVIDERS.join(" | ")} (default ${DEFAULT_VIDEO_MASK_PROVIDER})`)
    .option("--threshold <n>", `detection confidence ${VIDEO_MASK_LIMITS.THRESHOLD_MIN}–${VIDEO_MASK_LIMITS.THRESHOLD_MAX} (default ${VIDEO_MASK_LIMITS.THRESHOLD_DEFAULT}; lower finds more)`, parseFloat)
    .option("--hold-last-mask", "keep the last mask on frames where the subject is lost (e.g. hidden behind a hand), for up to 1 s")
    .option("--min-subject-height <pct>", `ignore subjects smaller than this % of the frame height, ${VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MIN}–${VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MAX} (default 0 = off)`, (v) => Number(v))
    .option("--max-subject-height <pct>", `ignore subjects larger than this % of the frame height, ${VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MIN}–${VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MAX} (default 0 = off)`, (v) => Number(v))
    .option("--zone <L,R,T,B>", `keep only subjects whose centre is inside these left,right,top,bottom margins, each ${VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MIN}–${VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MAX} % of the frame (default off)`)
    .option("--per-shot", "detect the subject again in every shot after a scene cut")
    .option("--redetect-every <sec>", `also detect the subject again every <sec> seconds, ${VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN}–${VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MAX} (default 0 = off) — catches someone who enters or turns to camera mid-shot; slower, same price`, (v) => Number(v))
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro media video-mask https://x/dance.mp4 "the dancer" --watch
  $ nodaro media video-mask https://x/street.mp4 "person, dog" --threshold 0.3 --watch
  $ nodaro media video-mask https://x/long-take.mp4 "the skater" --model sam-3 --watch
  $ nodaro media video-mask https://x/edit.mp4 "face" --per-shot --zone 10,10,5,5 --watch
  $ nodaro media video-mask https://x/edit.mp4 "face" --per-shot --redetect-every 1 --watch

Clips up to ${VIDEO_MASK_LIMITS.MAX_BILLED_SEC} s at ${VIDEO_MASK_LIMITS.FPS_BASIS} fps (a faster clip counts proportionally longer); priced by the
clip's length. Feed the mask to \`nodaro media mask-composite\`.`)
    .action(async (videoUrl: string, prompt: string, opts: { threshold?: number; model?: string; holdLastMask?: boolean; minSubjectHeight?: number; maxSubjectHeight?: number; zone?: string; perShot?: boolean; redetectEvery?: number } & WatchOpts) => {
      try {
        if (opts.model && !(VIDEO_MASK_PROVIDERS as readonly string[]).includes(opts.model)) {
          warn(`--model must be one of ${VIDEO_MASK_PROVIDERS.join(", ")} (got "${opts.model}")`)
          process.exit(1)
        }
        if (opts.threshold !== undefined && !(opts.threshold >= VIDEO_MASK_LIMITS.THRESHOLD_MIN && opts.threshold <= VIDEO_MASK_LIMITS.THRESHOLD_MAX)) {
          warn(`--threshold must be between ${VIDEO_MASK_LIMITS.THRESHOLD_MIN} and ${VIDEO_MASK_LIMITS.THRESHOLD_MAX}`)
          process.exit(1)
        }
        if (opts.minSubjectHeight !== undefined && !(Number.isFinite(opts.minSubjectHeight) && opts.minSubjectHeight >= VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MIN && opts.minSubjectHeight <= VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MAX)) {
          warn(`--min-subject-height must be a number from ${VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MIN} to ${VIDEO_MASK_LIMITS.MIN_SUBJECT_HEIGHT_PCT_MAX}`)
          process.exit(1)
        }
        if (opts.maxSubjectHeight !== undefined && !(Number.isFinite(opts.maxSubjectHeight) && opts.maxSubjectHeight >= VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MIN && opts.maxSubjectHeight <= VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MAX)) {
          warn(`--max-subject-height must be a number from ${VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MIN} to ${VIDEO_MASK_LIMITS.MAX_SUBJECT_HEIGHT_PCT_MAX}`)
          process.exit(1)
        }
        if ((opts.minSubjectHeight ?? 0) > 0 && (opts.maxSubjectHeight ?? 0) > 0 && opts.minSubjectHeight! > opts.maxSubjectHeight!) {
          warn("--min-subject-height is above --max-subject-height: no subject could be kept")
          process.exit(1)
        }
        if (opts.redetectEvery !== undefined && !(Number.isFinite(opts.redetectEvery) && (opts.redetectEvery === 0 || (opts.redetectEvery >= VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN && opts.redetectEvery <= VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MAX)))) {
          warn(`--redetect-every must be 0 (off) or a number of seconds from ${VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN} to ${VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MAX}`)
          process.exit(1)
        }
        const zone = opts.zone !== undefined ? parseVideoMaskZone(opts.zone) : undefined
        const client = buildClient(opts.profile)
        const result = await client.media.videoMask({
          videoUrl,
          prompt,
          ...(opts.threshold !== undefined ? { threshold: opts.threshold } : {}),
          ...(opts.model ? { provider: opts.model as VideoMaskProvider } : {}),
          ...(opts.holdLastMask ? { holdLastMask: true } : {}),
          ...(opts.minSubjectHeight !== undefined ? { minSubjectHeightPct: opts.minSubjectHeight } : {}),
          ...(opts.maxSubjectHeight !== undefined ? { maxSubjectHeightPct: opts.maxSubjectHeight } : {}),
          ...(zone ? { zone } : {}),
          ...(opts.perShot ? { perShot: true } : {}),
          ...(opts.redetectEvery !== undefined ? { redetectEverySec: opts.redetectEvery } : {}),
        })
        await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "video mask" })
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("mask-composite <urls...>")
    .description("put a foreground video over a background video through a mask video (white = foreground) — local compositor, no AI. Takes <foregroundUrl> <backgroundUrl> <maskUrl>; with --fill pixelate|blur|solid, <backgroundUrl> <maskUrl>")
    .option("--invert", "swap which side of the mask shows the foreground")
    .option("--feather <px>", `edge softening ${MASK_COMPOSITE_BOUNDS.FEATHER_MIN}–${MASK_COMPOSITE_BOUNDS.FEATHER_MAX} px (default ${MASK_COMPOSITE_DEFAULTS.feather})`, (v) => parseInt(v, 10))
    .option("--grow <px>", `grow (+) or shrink (−) the foreground region, ${MASK_COMPOSITE_BOUNDS.GROW_MIN}–${MASK_COMPOSITE_BOUNDS.GROW_MAX} px (default 0)`, (v) => parseInt(v, 10))
    .option("--background-fit <fit>", `${MASK_COMPOSITE_BACKGROUND_FITS.join(" | ")} (default ${MASK_COMPOSITE_DEFAULTS.backgroundFit})`)
    .option("--audio <source>", `${MASK_COMPOSITE_AUDIO_SOURCES.join(" | ")} (default ${MASK_COMPOSITE_DEFAULTS.audioSource})`)
    .option("--fill <fill>", `what fills the mask: ${MASK_COMPOSITE_FILLS.join(" | ")} (default ${MASK_COMPOSITE_DEFAULTS.fill}; pixelate / blur use the background itself, solid covers it with one flat grey, and the three take no foreground)`)
    .option("--pixel-size-pct <pct>", `pixelate block size, % of the frame width, ${MASK_COMPOSITE_BOUNDS.PIXEL_SIZE_PCT_MIN}–${MASK_COMPOSITE_BOUNDS.PIXEL_SIZE_PCT_MAX} (default ${MASK_COMPOSITE_DEFAULTS.pixelSizePct})`, (v) => Number(v))
    .option("--blur-strength-pct <pct>", `blur strength (sigma), % of the frame width, ${MASK_COMPOSITE_BOUNDS.BLUR_STRENGTH_PCT_MIN}–${MASK_COMPOSITE_BOUNDS.BLUR_STRENGTH_PCT_MAX} (default ${MASK_COMPOSITE_DEFAULTS.blurStrengthPct})`, (v) => Number(v))
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Example:
  $ nodaro media mask-composite https://x/dance.mp4 https://x/beach.mp4 https://x/dance-mask.mp4 --feather 4 --grow -1 --watch
  $ nodaro media mask-composite https://x/street.mp4 https://x/faces-mask.mp4 --fill pixelate --pixel-size-pct 2 --watch

The result follows the FOREGROUND's size, frame rate and length; the background
is fitted to that frame and loops when shorter; the mask holds its last frame.
With --fill pixelate or blur the masked area is the background itself,
pixelated or blurred; with --fill solid it is one flat mid grey. Either way
the result follows the background.`)
    .action(
      async (
        urls: string[],
        opts: { invert?: boolean; feather?: number; grow?: number; backgroundFit?: string; audio?: string; fill?: string; pixelSizePct?: number; blurStrengthPct?: number } & WatchOpts,
      ) => {
        try {
          const b = MASK_COMPOSITE_BOUNDS
          if (opts.fill && !(MASK_COMPOSITE_FILLS as readonly string[]).includes(opts.fill)) {
            warn(`--fill must be one of ${MASK_COMPOSITE_FILLS.join(", ")} (got "${opts.fill}")`)
            process.exit(1)
          }
          const fill = (opts.fill ?? MASK_COMPOSITE_DEFAULTS.fill) as MaskCompositeFill
          const withForeground = fill === "video"
          if (urls.length !== (withForeground ? 3 : 2)) {
            warn(withForeground
              ? "give <foregroundUrl> <backgroundUrl> <maskUrl>"
              : `with --fill ${fill}, give <backgroundUrl> <maskUrl> (no foreground)`)
            process.exit(1)
          }
          const [foregroundUrl, backgroundUrl, maskUrl] = withForeground ? urls : [undefined, ...urls]
          if (opts.pixelSizePct !== undefined && !(Number.isFinite(opts.pixelSizePct) && opts.pixelSizePct >= b.PIXEL_SIZE_PCT_MIN && opts.pixelSizePct <= b.PIXEL_SIZE_PCT_MAX)) {
            warn(`--pixel-size-pct must be a number from ${b.PIXEL_SIZE_PCT_MIN} to ${b.PIXEL_SIZE_PCT_MAX}`)
            process.exit(1)
          }
          if (opts.blurStrengthPct !== undefined && !(Number.isFinite(opts.blurStrengthPct) && opts.blurStrengthPct >= b.BLUR_STRENGTH_PCT_MIN && opts.blurStrengthPct <= b.BLUR_STRENGTH_PCT_MAX)) {
            warn(`--blur-strength-pct must be a number from ${b.BLUR_STRENGTH_PCT_MIN} to ${b.BLUR_STRENGTH_PCT_MAX}`)
            process.exit(1)
          }
          if (opts.feather !== undefined && !(Number.isInteger(opts.feather) && opts.feather >= b.FEATHER_MIN && opts.feather <= b.FEATHER_MAX)) {
            warn(`--feather must be a whole number from ${b.FEATHER_MIN} to ${b.FEATHER_MAX}`)
            process.exit(1)
          }
          if (opts.grow !== undefined && !(Number.isInteger(opts.grow) && opts.grow >= b.GROW_MIN && opts.grow <= b.GROW_MAX)) {
            warn(`--grow must be a whole number from ${b.GROW_MIN} to ${b.GROW_MAX}`)
            process.exit(1)
          }
          if (opts.backgroundFit && !(MASK_COMPOSITE_BACKGROUND_FITS as readonly string[]).includes(opts.backgroundFit)) {
            warn(`--background-fit must be one of ${MASK_COMPOSITE_BACKGROUND_FITS.join(", ")} (got "${opts.backgroundFit}")`)
            process.exit(1)
          }
          if (opts.audio && !(MASK_COMPOSITE_AUDIO_SOURCES as readonly string[]).includes(opts.audio)) {
            warn(`--audio must be one of ${MASK_COMPOSITE_AUDIO_SOURCES.join(", ")} (got "${opts.audio}")`)
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.media.maskComposite({
            ...(foregroundUrl ? { foregroundUrl } : {}),
            backgroundUrl: backgroundUrl!,
            maskUrl: maskUrl!,
            ...(opts.invert ? { invertMask: true } : {}),
            ...(opts.feather !== undefined ? { feather: opts.feather } : {}),
            ...(opts.grow !== undefined ? { grow: opts.grow } : {}),
            ...(opts.backgroundFit ? { backgroundFit: opts.backgroundFit as MaskCompositeBackgroundFit } : {}),
            ...(opts.audio ? { audioSource: opts.audio as MaskCompositeAudioSource } : {}),
            ...(opts.fill ? { fill } : {}),
            ...(opts.pixelSizePct !== undefined ? { pixelSizePct: opts.pixelSizePct } : {}),
            ...(opts.blurStrengthPct !== undefined ? { blurStrengthPct: opts.blurStrengthPct } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "mask composite" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("overlay-placement <imageUrl>")
    .description("ask a vision model WHERE one overlay layer should sit — answers in `media overlay`'s own percent units")
    .option("--intent <text>", 'what the layer is, in words — "a logo", "a price badge" (default a logo)')
    .option("--aspect <ratio>", "the layer's width / height (1 = square, the default)", parseFloat)
    .option("--safe-area <x,y,w,h>", "always-visible region as fractions 0..1; the placement is kept inside it")
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Example:
  $ nodaro media overlay-placement https://x/base.png --intent "a logo" --aspect 2.5

Answers synchronously (no job to poll) with anchor, x, y and width — feed them
straight to \`nodaro media overlay --anchor … --x … --y … --width …\`. Billed as
one image-to-text call.`)
    .action(
      async (
        imageUrl: string,
        opts: { intent?: string; aspect?: number; safeArea?: string } & GlobalOpts,
      ) => {
        try {
          const safeArea = opts.safeArea ? parseSafeArea(opts.safeArea) : undefined
          const client = buildClient(opts.profile)
          const { placement } = await client.media.suggestOverlayPlacement({
            imageUrl,
            ...(opts.intent ? { intent: opts.intent } : {}),
            ...(opts.aspect !== undefined ? { layerAspect: opts.aspect } : {}),
            ...(safeArea ? { safeArea } : {}),
          })
          if (opts.json) {
            emit(placement, opts)
            return
          }
          success(`anchor ${placement.anchor}, x ${placement.x}%, y ${placement.y}%, width ${placement.width}%`)
          dim(placement.reason)
          info(
            `apply: nodaro media overlay ${imageUrl} <layerUrl> --anchor ${placement.anchor} ` +
              `--x ${placement.x} --y ${placement.y} --width ${placement.width} --watch`,
          )
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("save <url>")
    .description("copy an external media URL into your Nodaro storage (server-side fetch)")
    .option("--filename <name>", "filename to store it under")
    .option("--type <type>", "media type hint: image, video, or audio")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .action(
      async (
        url: string,
        opts: { filename?: string; type?: string } & WatchOpts,
      ) => {
        try {
          if (opts.type && !["image", "video", "audio"].includes(opts.type)) {
            warn(`--type must be image, video, or audio (got "${opts.type}")`)
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.media.saveToStorage({
            mediaUrl: url,
            ...(opts.filename ? { filename: opts.filename } : {}),
            ...(opts.type ? { mediaType: opts.type as "image" | "video" | "audio" } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "save to storage" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  return cmd
}
