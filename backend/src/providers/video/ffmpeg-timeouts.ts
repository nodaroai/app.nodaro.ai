/**
 * The ceilings `ffmpeg-utils.ts` gives its spawns, fetches and probes, in a
 * leaf with no imports — so a PURE budget (`apply-edl-budget.ts`) can count
 * the steps it runs at the same numbers without dragging `child_process`,
 * the storage client or `config` into its importer's graph (the workflow
 * engine reads apply-edl's budget to size its own node ceilings).
 * `ffmpeg-utils.ts` re-exports them all; either import path is the same value.
 */
// Hard ceiling so a hung ffmpeg can't hold its slot forever and starve the
// FIFO queue. (It once had to stay below a 15-min BullMQ lockDuration; the
// video worker's lock is 5 min now and BullMQ renews it while the processor
// runs, so the lock no longer constrains this.) Exported so a handler that
// budgets its own liveness (`HandlerFn.livenessBudgetMs`) can count the
// spawns it makes at the default ceiling with the same number.
export const DEFAULT_FFMPEG_TIMEOUT_MS = 10 * 60 * 1000

/** How long `downloadFile` waits for a response (status + headers), and the
 *  least time it ever gives a body. A body is then bounded by
 *  `downloadBodyDeadlineMs` and the per-window minimum rate (the big-media
 *  limits, or the default path's looser `DEFAULT_DOWNLOAD_*` ones below), never
 *  by this. A caller's own `timeoutMs` is a hard total, never above this. The
 *  R2-origin 404 fallback goes through the storage client, which has the same
 *  numbers of its own (`lib/storage-timeouts.ts`, Track 0.12). */
export const DOWNLOAD_TIMEOUT_MS = 120_000

/** A big-media download is checked once per window of this length ... */
export const DOWNLOAD_RATE_WINDOW_MS = 60_000

/** ... and must deliver at least this many bytes in every window — 15 MB a
 *  minute, about 2 Mbit/s (decided 2026-09-25). A dead or deliberately
 *  drip-fed transfer (a hostile URL holding a worker) fails within a minute; a
 *  real camera transfer, even over a slow self-hoster link, is far faster. */
export const DOWNLOAD_MIN_BYTES_PER_WINDOW = 15 * 1024 * 1024

/** The most one big-media download may write to disk: a 3-hour 4K original
 *  fits. Guards a fast hostile server from filling the worker's disk. */
export const BIG_MEDIA_MAX_BYTES = 64 * 1024 * 1024 * 1024

/** The slowest a live transfer is assumed to run when its size is known — the
 *  body gets `size ÷ this` (at least `DOWNLOAD_TIMEOUT_MS`). 2 MB/s (16 Mbit/s)
 *  is conservative for a cloud worker and a self-hoster's link alike. */
export const DOWNLOAD_FLOOR_BYTES_PER_SEC = 2 * 1024 * 1024

/** The most one download may ever take, whatever its size (a 3-hour 1080p
 *  camera file is ~15 GB). THE per-download ceiling a declared liveness budget
 *  counts (`applyEdlRenderBudgetMs`, `audioSyncRenderBudgetMs`). */
export const DOWNLOAD_MAX_MS = 60 * 60_000

/*
 * The DEFAULT download path's body rule (every `downloadFile` caller that
 * passes neither big-media `limits` nor a `timeoutMs` budget). Its one flat
 * 120 s used to reach the response only — the body was never bounded, and a
 * file trickling at a few kB/s held a worker for as long as it took. The body
 * is now bounded, but more loosely than big media, because these callers fetch
 * provider results that can be large on slow hosts and used to succeed:
 *
 *  - nothing is judged within `DOWNLOAD_TIMEOUT_MS` of the start, so a download
 *    that finished within the old nominal 120 s still finishes;
 *  - after that, every window must deliver a small minimum (a stall, or a
 *    drip-feed that never quite goes silent, is ended);
 *  - a body that announces its size gets that size at a conservative rate
 *    (at least the 120 s), and nothing runs past the ceiling.
 */

/** The default path checks the body once per window of this length ... */
export const DEFAULT_DOWNLOAD_RATE_WINDOW_MS = 60_000

/** ... and ends it when a window (after the first 120 s) delivers under this:
 *  1 MB a minute, about 17 kB/s. Far below any working host. */
export const DEFAULT_DOWNLOAD_MIN_BYTES_PER_WINDOW = 1024 * 1024

/** The slowest a default-path body of known size is assumed to arrive:
 *  512 kB/s (4 Mbit/s) — a quarter of the big-media floor. */
export const DEFAULT_DOWNLOAD_FLOOR_BYTES_PER_SEC = 512 * 1024

/** The most one default-path download may take, whatever its size. */
export const DEFAULT_DOWNLOAD_MAX_MS = 30 * 60_000

/**
 * The most a followed Extend Video's download of a SHORT CLIP may take (the
 * extension its model returned, a chained MOV it cuts its reference from;
 * decided 2026-12-10): the default path's body rule under this ceiling
 * (`downloadFile`'s `ceilingMs`), so its job budget counts it at this, not at
 * {@link DEFAULT_DOWNLOAD_MAX_MS} (`extend-video-budget.ts`). A clip is at
 * most 45 s (HappyWan's longest extension; a 4K one has its own ceiling,
 * {@link EXTEND_4K_CLIP_DOWNLOAD_MAX_MS}). At the default path's floor rate
 * ({@link DEFAULT_DOWNLOAD_FLOOR_BYTES_PER_SEC}, 512 kB/s) 15 minutes carry
 * 450 MB: 45 s at 80 Mbit/s. A larger clip still arrives in time from any host
 * faster than its size over 15 minutes (1 MB/s for 900 MB). A clip of known
 * size is still given only its size at the floor rate, as every default-path
 * body is.
 */
export const EXTEND_CLIP_DOWNLOAD_MAX_MS = 15 * 60_000

/**
 * The ceiling a 4K extend's short clips are fetched under: since HappyWan
 * Prime extends at 4K (decided 2026-12-19) such a clip may be 45 s of 4K. At
 * the floor rate 22 minutes carry 692 MB: 45 s at 120 Mbit/s. Every other
 * extend keeps {@link EXTEND_CLIP_DOWNLOAD_MAX_MS}.
 */
export const EXTEND_4K_CLIP_DOWNLOAD_MAX_MS = 22 * 60_000

/** The ceiling an extend run at `resolution` (the size it renders, e.g. `tailExtendResolution`'s) fetches its short clips under. */
export function extendClipDownloadMaxMs(resolution: unknown): number {
  return typeof resolution === "string" && resolution.trim().toLowerCase() === "4k" ? EXTEND_4K_CLIP_DOWNLOAD_MAX_MS : EXTEND_CLIP_DOWNLOAD_MAX_MS
}

/** The time a body of `contentLength` bytes is given: its size at the floor
 *  rate, at least `DOWNLOAD_TIMEOUT_MS`, at most `DOWNLOAD_MAX_MS`. Unknown size
 *  → the maximum (the stall guard is what catches a dead one). */
export function downloadBodyDeadlineMs(
  contentLength: number | undefined,
  limits: { readonly minMs: number; readonly floorBytesPerSec: number; readonly maxMs: number } = {
    minMs: DOWNLOAD_TIMEOUT_MS,
    floorBytesPerSec: DOWNLOAD_FLOOR_BYTES_PER_SEC,
    maxMs: DOWNLOAD_MAX_MS,
  },
): number {
  if (contentLength === undefined || !Number.isFinite(contentLength) || contentLength <= 0) return limits.maxMs
  return Math.min(limits.maxMs, Math.max(limits.minMs, Math.ceil((contentLength / limits.floorBytesPerSec) * 1000)))
}

/** A timed-out ffmpeg gets SIGTERM, then SIGKILL this long after (Track 0.13). */
export const FFMPEG_KILL_GRACE_MS = 5_000

/** How long after its holder's own limit (plus the kill grace) a slot releases
 *  ITSELF, even if the work never settles — a process stuck past SIGKILL, a
 *  raster step that hangs. No job queued behind it waits on it forever: the
 *  waits are not capped (decided 2026-10-04), so every hold must be. With the
 *  kill grace, the most any slot-gated step can outlast its own limit — which
 *  is how a pure budget (`speaker-frames-budget.ts`) counts a hold. */
export const FFMPEG_SLOT_BACKSTOP_MS = 30_000

/** Wall-clock ceiling of one `runFfprobe` call (its execFile watchdog). */
export const FFPROBE_TIMEOUT_MS = 120_000

/** Per-spawn ceiling of the media-proxy encode (`services/media-proxy.ts`): a
 *  3-hour 360p / 16 kHz proxy can run well past `DEFAULT_FFMPEG_TIMEOUT_MS`.
 *  Faster than real time at those settings, so a backstop, not a target. Here
 *  so a pure budget (audio-sync's) counts the proxy step at the same number. */
export const MEDIA_PROXY_FFMPEG_TIMEOUT_MS = 45 * 60_000

/** The least a video proxy's span spawn is given, whatever its length: the
 *  launch, the input-side seek (back to the keyframe before the span) and the
 *  output's finish, on a contended box. */
export const PROXY_SPAN_TIMEOUT_FLOOR_MS = 5 * 60_000

/**
 * Per-spawn ceiling of ONE span's encode in the video proxy
 * (`services/video-proxy-encode.ts`): the floor plus the span's own length at
 * real time, never above the whole-proxy ceiling. Sized by the span, as
 * apply-edl's per-chunk kill budget is by its chunk, so a proxy of many short
 * spans (a Tighten edit's 270) is not charged a three-hour ceiling for each —
 * and a hung spawn on a 24-second span is killed in minutes. Real time is four
 * times the slack `MEDIA_PROXY_FFMPEG_TIMEOUT_MS` already assumes of a whole
 * 3-hour proxy (45 min), so no span is held tighter than that ceiling holds a
 * whole source. Monotone and subadditive (a floor of minutes, a gap under one
 * frame period), so a budget over separate spans also covers their merge. A
 * length it cannot read gets the whole-proxy ceiling.
 */
export function proxySpanEncodeTimeoutMs(spanMs: number): number {
  if (!Number.isFinite(spanMs)) return MEDIA_PROXY_FFMPEG_TIMEOUT_MS
  return Math.min(MEDIA_PROXY_FFMPEG_TIMEOUT_MS, PROXY_SPAN_TIMEOUT_FLOOR_MS + Math.max(0, spanMs))
}

/** Ceiling of the frame-time probe of one span's segment
 *  (`probeVideoFramePtsMs`): the span's own, never longer than the default the
 *  probe otherwise runs at — it reads packet headers, no decode. */
export function proxySpanProbeTimeoutMs(spanMs: number): number {
  return Math.min(DEFAULT_FFMPEG_TIMEOUT_MS, proxySpanEncodeTimeoutMs(spanMs))
}
