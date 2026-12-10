/**
 * The host tools a content checker may use (`ContentCheckTools` in
 * `private-plugins/content-check-contract.ts`). Generic on purpose: every
 * number (how many frames, how often, how long to wait) is the caller's
 * argument, and nothing here knows what a checker does with what it gets.
 *
 * Loaded by `content-check-run.ts` only when a checker calls one of these, so
 * a run with no check (or a check that uses none) never loads ffmpeg or a
 * provider client (`cacheSafeUrl`, which answers at once, lives there). Each
 * tools object is bound to one request: the job it writes for and the signal
 * the platform aborts when it stops waiting.
 */
import { createKieTask, KIE_API_BASE } from "../providers/kie/client.js"
import { providerFetch } from "../providers/egress.js"
import { canvasPeakMemoryMiB, UHD_CANVAS } from "../providers/video/ffmpeg-memory-model.js"
import { cleanupWorkDir, createWorkDir, downloadFile, runFfmpeg, runFfprobe, wroteOutputFile } from "../providers/video/ffmpeg-utils.js"
import { storedCopyFfmpegInputArgs, storedCopyProbeArgs } from "../providers/video/probe-guard.js"
import { config } from "./config.js"
import { CONTENT_CHECK_BACKSTOP_MS } from "./content-check.js"
import { JobCancelledError, JobStopRequestedError } from "./job-cancellation.js"
import { discardJobScratchFile, uploadJobScratchFile } from "./job-scratch.js"
import { isScratchJobId } from "./job-scratch-keys.js"
import { sleep } from "./sleep.js"
import type {
  ContentCheckFrameSampling,
  ContentCheckKieTask,
  ContentCheckKieTaskResult,
  ContentCheckSampledFrame,
  ContentCheckSampledFrames,
  ContentCheckSampleFramesOptions,
  ContentCheckTools,
} from "./content-check.js"

/** The most frames one call may take: a resource guard of the host's (every frame is one decoder in one ffmpeg). */
export const MAX_SAMPLED_FRAMES = 32
/** How far before the video stream's end the last frame is taken: a seek at the very end decodes nothing. */
const END_MARGIN_SEC = 0.1
/** How often a KIE task is read while it runs. */
const KIE_POLL_EVERY_MS = 1_000
/** One read of a KIE task's record, at most (a read that runs over is asked again). */
const KIE_READ_TIMEOUT_MS = 10_000

/**
 * The egress `modelKey` of a check's KIE task (decided 2026-12-08). Non-null,
 * so the task is a billing call like every other create: it is counted in the
 * provider lane (under the job's own slot it takes none of its own; with no
 * slot held it is counted as ungated) and it never joins the creates that send
 * no key. It is OUR key for the purpose, never the provider's model id: the
 * model the checker names travels in the request body, and no price, catalog
 * row or safety lever is keyed by this value.
 */
export const CONTENT_CHECK_MODEL_KEY = "content-check"

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

const wholeIn = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max

/** Refuses a sampling the tool cannot honour (a checker's mistake, never clamped silently). */
export function assertFrameSampling(sampling: ContentCheckFrameSampling): void {
  if (sampling.kind === "count") {
    if (!wholeIn(sampling.count, 1, MAX_SAMPLED_FRAMES)) throw new Error(`frame count must be a whole number from 1 to ${MAX_SAMPLED_FRAMES}`)
    return
  }
  if (sampling.kind === "every") {
    if (typeof sampling.everySec !== "number" || !Number.isFinite(sampling.everySec) || sampling.everySec <= 0) throw new Error("frame interval must be a positive number of seconds")
    if (!wholeIn(sampling.maxFrames, 1, MAX_SAMPLED_FRAMES)) throw new Error(`most frames must be a whole number from 1 to ${MAX_SAMPLED_FRAMES}`)
    return
  }
  throw new Error("unknown frame sampling")
}

const ms = (sec: number): number => Math.round(sec * 1000) / 1000

/**
 * Where frames are taken, in seconds, ascending and distinct. `count`: spread
 * evenly from the first frame to the last (one frame: the middle). `every`:
 * from the start, one every `everySec`, while the whole clip fits in
 * `maxFrames` that way; a longer clip gets `maxFrames` spread over all of it
 * instead (each in the middle of its equal share of the clip), so its end is
 * looked at as much as its start.
 */
export function frameTimes(durationSec: number, sampling: ContentCheckFrameSampling): number[] {
  assertFrameSampling(sampling)
  const duration = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0
  const end = Math.max(0, duration - END_MARGIN_SEC)
  const times: number[] = []
  if (sampling.kind === "count") {
    const n = sampling.count
    if (n === 1) times.push(ms(end / 2))
    else for (let i = 0; i < n; i++) times.push(ms((end * i) / (n - 1)))
  } else if (duration / sampling.everySec > sampling.maxFrames) {
    const n = sampling.maxFrames
    for (let i = 0; i < n; i++) times.push(ms(Math.min(end, ((i + 0.5) * duration) / n)))
  } else {
    for (let i = 0; i < sampling.maxFrames; i++) {
      const t = i * sampling.everySec
      if (t > end + 1e-9) break
      times.push(ms(t))
    }
  }
  return [...new Set(times)]
}

/** One ffmpeg pass: each time is its own fast-seeked input, written as one JPEG. */
export function frameArgs(sourcePath: string, times: readonly number[], outputPath: (i: number) => string): string[] {
  // The downloaded copy is read as any stored copy of a user's file: the `file`
  // protocol only, and only a container that reads the file itself.
  const inputs = times.flatMap((t) => ["-threads", "1", ...storedCopyFfmpegInputArgs(), "-ss", t.toFixed(3), "-i", sourcePath])
  const outputs = times.flatMap((_, i) => ["-map", `${i}:v:0`, "-frames:v", "1", "-threads", "1", "-q:v", "2", "-update", "1", outputPath(i)])
  return ["-hide_banner", "-loglevel", "error", "-y", ...inputs, ...outputs]
}

/** The largest video a check downloads to take frames from: the ceiling the platform's other frame readers of a public video keep. */
export const CONTENT_CHECK_VIDEO_MAX_BYTES = 500 * 1024 * 1024

/** The video stream's size and length (the stream's own length, else the container's). */
export async function probeVideo(path: string, signal: AbortSignal): Promise<{ width: number | null; height: number | null; durationSec: number }> {
  const out = await runFfprobe([...storedCopyProbeArgs(), "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,duration:format=duration", "-of", "json", path], { signal })
  const parsed = JSON.parse(out) as { streams?: { width?: unknown; height?: unknown; duration?: unknown }[]; format?: { duration?: unknown } }
  const stream = parsed.streams?.[0]
  if (!stream) throw new Error("the file has no video stream")
  const positive = (v: unknown): number | null => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : Number.NaN
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const durationSec = positive(stream.duration) ?? positive(parsed.format?.duration)
  if (durationSec === null) throw new Error("the video's length could not be read")
  return { width: positive(stream.width), height: positive(stream.height), durationSec }
}

function combined(...signals: (AbortSignal | undefined)[]): AbortSignal {
  const live = signals.filter((s): s is AbortSignal => s !== undefined)
  return live.length === 1 ? live[0]! : AbortSignal.any(live)
}

async function sampleVideoFrames(jobId: string | null, options: ContentCheckSampleFramesOptions, requestSignal: AbortSignal): Promise<ContentCheckSampledFrames> {
  if (!isScratchJobId(jobId)) throw new Error("frames can be taken only for a job (they are written to its scratch folder)")
  assertFrameSampling(options.sampling)
  const signal = combined(requestSignal, options.signal)
  signal.throwIfAborted()
  const uploaded: ContentCheckSampledFrame[] = []
  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    await Promise.all(uploaded.map((f) => discardJobScratchFile(f.url, jobId)))
  }
  const workDir = await createWorkDir("content-check")
  try {
    const source = `${workDir}/source`
    await downloadFile(options.videoUrl, source, { signal, maxBytes: CONTENT_CHECK_VIDEO_MAX_BYTES })
    signal.throwIfAborted()
    const { width, height, durationSec } = await probeVideo(source, signal)
    const times = frameTimes(durationSec, options.sampling)
    const outputPath = (i: number) => `${workDir}/frame-${i}.jpg`
    // Each frame is its own decoder; an unreadable size is charged as 4K (conservative).
    const canvas = width !== null && height !== null ? { width, height } : UHD_CANVAS
    const peakMemoryMiB = canvasPeakMemoryMiB(canvas, times.length, { decode: 1, filter: 1, encode: 1 }, { inputs: times.length, cameraMegapixels: undefined })
    await runFfmpeg(frameArgs(source, times, outputPath), undefined, { signal, stopOnAbort: true, peakMemoryMiB })
    const written = await Promise.all(times.map(async (atSec, i) => ((await wroteOutputFile(outputPath(i))) ? { atSec, path: outputPath(i) } : null)))
    for (const frame of written) {
      if (!frame) continue
      signal.throwIfAborted()
      const url = await uploadJobScratchFile(frame.path, "content-check-frame", "jpg", "image/jpeg", jobId)
      uploaded.push({ url, atSec: frame.atSec })
    }
    signal.throwIfAborted()
    return { frames: [...uploaded], durationSec, dispose }
  } catch (err) {
    await dispose()
    throw err
  } finally {
    await cleanupWorkDir(workDir)
  }
}

// ---------------------------------------------------------------------------
// A KIE market task
// ---------------------------------------------------------------------------

interface KieRecord {
  readonly code?: number
  readonly data?: Record<string, unknown> & { state?: unknown; resultJson?: unknown; failCode?: unknown; failMsg?: unknown }
}

function parsedResult(resultJson: unknown, taskId: string): unknown {
  if (typeof resultJson !== "string") return resultJson ?? null
  try {
    return JSON.parse(resultJson) as unknown
  } catch {
    throw new Error(`KIE task ${taskId} answered a result that is not JSON`)
  }
}

/** A failure code KIE gives (a short word or number), else null: never its words. */
function failCodeOf(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v)
  return typeof v === "string" && /^[A-Za-z0-9_.:-]{1,32}$/.test(v) ? v : null
}

/**
 * Runs one KIE market task for a check. Its errors are the platform's own
 * short sentences (a failed task's code at most): KIE's words about a failed
 * task or create can quote the request, and the checker's error reaches the
 * platform's logs.
 */
/** The checker's own task: what the content check sends to be answered, never a request of a job's. */
const CHECKER_TASK_SEND = { exempt: "the content check's own task: how a check is answered, never a job's request" } as const

async function runKieMarketTask(task: ContentCheckKieTask, requestSignal: AbortSignal): Promise<ContentCheckKieTaskResult> {
  if (typeof task.model !== "string" || task.model.length === 0) throw new Error("a KIE task needs a model")
  if (typeof task.deadlineMs !== "number" || !Number.isInteger(task.deadlineMs) || task.deadlineMs <= 0) throw new Error("a KIE task needs a deadline in positive whole milliseconds")
  const deadline = AbortSignal.timeout(Math.min(task.deadlineMs, CONTENT_CHECK_BACKSTOP_MS))
  const signal = combined(requestSignal, task.signal, deadline)
  const stopped = (taskId: string | null): Error =>
    deadline.aborted ? new Error(`KIE task ${taskId ?? "(not created)"} did not end within its deadline`) : signal.reason instanceof Error ? signal.reason : new Error("the KIE task was abandoned")
  if (signal.aborted) throw stopped(null)
  let taskId: string
  try {
    // The create is given what is left of the deadline (and stops with the request).
    // The check's own task is never itself checked: it is how a check is answered (and would ask itself again).
    ;({ taskId } = await createKieTask(task.model, { ...task.input }, CHECKER_TASK_SEND, { modelKey: CONTENT_CHECK_MODEL_KEY }, { signal, omitResponseText: true }))
  } catch (err) {
    // The job's own end (a cancel, a stop) is not a failed create: it reaches the caller as itself.
    if (err instanceof JobCancelledError || err instanceof JobStopRequestedError) throw err
    if (signal.aborted) throw stopped(null)
    const status = (err as { upstreamStatus?: unknown } | null)?.upstreamStatus
    throw new Error(`the KIE task could not be created${typeof status === "number" ? ` (${status})` : ""}`)
  }
  const url = `${KIE_API_BASE}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`
  for (;;) {
    try {
      await sleep(KIE_POLL_EVERY_MS, signal)
    } catch {
      throw stopped(taskId)
    }
    let record: KieRecord
    try {
      const res = await providerFetch(
        { provider: "kie", operation: "jobs.recordInfo", modelKey: null, body: undefined, dimensions: {} },
        url,
        { headers: { Authorization: `Bearer ${config.KIE_API_KEY ?? ""}` }, signal: combined(signal, AbortSignal.timeout(KIE_READ_TIMEOUT_MS)) },
      )
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined)
        continue
      }
      record = (await res.json()) as KieRecord
    } catch {
      if (signal.aborted) throw stopped(taskId)
      continue
    }
    const data = record.data
    if (!data) continue
    if (data.state === "success") return { taskId, result: parsedResult(data.resultJson, taskId), record: { ...data } }
    if (data.state === "fail") {
      const code = failCodeOf(data.failCode)
      throw new Error(`KIE task ${taskId} failed${code ? ` (${code})` : ""}`)
    }
  }
}

// ---------------------------------------------------------------------------
// The tools object
// ---------------------------------------------------------------------------

/** The heavy tools for one request (`cacheSafeUrl` is the run module's: it answers at once). */
export function buildContentCheckTools(bound: { readonly jobId: string | null; readonly signal: AbortSignal }): Omit<ContentCheckTools, "cacheSafeUrl"> {
  return {
    sampleVideoFrames: (options) => sampleVideoFrames(bound.jobId, options, bound.signal),
    runKieMarketTask: (task) => runKieMarketTask(task, bound.signal),
  }
}
