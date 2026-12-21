import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promises as fs } from "node:fs"
import { uploadFileToR2 } from "../../lib/storage.js"
import { YOUTUBE_HOSTS, hostnameMatchesAllowlist } from "../../lib/url-validator.js"
import { hasUrlParserHazard } from "@nodaro/shared/video"
import { requireImportAllowed, spendImportConfirmation, type ImportRights } from "../../lib/import-gate.js"
import { resolveAttemptChain } from "../video/yt-proxy.js"
import { probeMediaDuration } from "../video/ffmpeg-utils.js"
import {
  runThroughClientLadder,
  spawnYtDlpDownload,
  YT_SPOOF_ARGS,
  YtUrlNotAllowedError,
} from "../video/youtube-video.js"

/**
 * `--extract-audio` converts with a SILENT ffmpeg phase after the download, so
 * the shared spawn's 90s download-stall default would SIGKILL a healthy long
 * extraction mid-convert. 10 minutes matches the worker ffmpeg convention.
 */
const AUDIO_IDLE_TIMEOUT_MS = 10 * 60 * 1000

/** yt-dlp args for ONE audio-extraction attempt. Pure — exported for tests. */
export function buildYtAudioExtractionArgs(url: string, outputPath: string, proxy: string | null): string[] {
  return [
    url,
    "--extract-audio",
    "--audio-format", "mp3",
    "--audio-quality", "0",
    "--output", outputPath,
    "--no-playlist",
    "--no-check-certificates",
    "--force-overwrites",
    ...YT_SPOOF_ARGS,
    ...(proxy ? ["--proxy", proxy] : []),
    "--newline",
    "--progress-template", "download:%(progress._percent_str)s",
  ]
}

/**
 * Download a YouTube video's audio track as mp3 and upload it to R2.
 *
 * Rides the SAME hardened composition as the video lane — the proxy attempt
 * chain × the default → android client ladder over the shared pinned-binary
 * spawn. The naive single web-client `youtube-dl-exec` call this replaced died
 * in production the day YouTube's web client started requiring a JS runtime
 * (deno) the image did not carry then; the android rung needs none, which is
 * why every OTHER audio path (trim-audio, workers/shared — hard android pins)
 * kept working while this one failed. The ladder is preferred over a hard pin:
 * a refused default rung costs one attempt, and the default rung follows
 * yt-dlp's own default clients (upstream's current answer, through the
 * Dockerfile's pin) into the best formats.
 */
export async function extractYouTubeAudio(youtubeUrl: string, rights: ImportRights): Promise<string> {
  return (await extractYouTubeAudioWithMeta(youtubeUrl, rights)).url
}

/** The extracted audio plus its measured length. */
export interface ExtractedYouTubeAudio {
  readonly url: string
  /** Seconds, probed from the LOCAL file before upload (free — no second
   *  download). Best-effort: absent when the probe fails, never a guess. */
  readonly durationSeconds?: number
}

/**
 * {@link extractYouTubeAudio} plus the file's length. The length is what lets a
 * URL-sourced master carry a real duration on its node: without it every
 * duration-bucketed consumer (Edit Plan's credit estimate first among them)
 * quotes its CEILING for a YouTube source, refusing runs the user can afford.
 *
 * An import of a link: the site's policy and the content rights confirmation
 * are checked first and the confirmation spent right before yt-dlp runs
 * (`lib/import-gate.ts`); a refusal is the gate's own error, before any fetch.
 */
/**
 * Where the extracted audio is stored. `deliverFor`: the extraction IS this
 * job's result (Extract YouTube Audio), so the file is stored at the job's own
 * slot, `audios/<jobId>.mp3`, and charged to `userId`'s storage like any other
 * generation's output: the platform's proof of whose a file is, retention and
 * deletes all find it by that key. Without it the audio is a source another
 * step reads (a transcription's), stored under a random key and charged to
 * nobody, as before.
 */
export interface ExtractedAudioTarget {
  readonly deliverFor?: { readonly jobId: string; readonly userId: string | undefined }
}

export async function extractYouTubeAudioWithMeta(
  youtubeUrl: string,
  rights: ImportRights,
  target: ExtractedAudioTarget = {},
): Promise<ExtractedYouTubeAudio> {
  // SSRF gate, same as the video lane's in-function check: the worker calls
  // this directly and yt-dlp does its own DNS+HTTP (bypassing safeFetch), so
  // the allowlist here is defense-in-depth beyond the route's Zod. A link the
  // URL parser below and yt-dlp's own would read differently (a backslash, a
  // control character) is refused before either reads it.
  if (hasUrlParserHazard(youtubeUrl)) throw new YtUrlNotAllowedError("invalid url")
  let host: string
  try {
    host = new URL(youtubeUrl).hostname
  } catch {
    throw new YtUrlNotAllowedError(`invalid url: ${youtubeUrl}`)
  }
  if (!hostnameMatchesAllowlist(host, YOUTUBE_HOSTS)) {
    throw new YtUrlNotAllowedError(`host not allowed: ${host}`)
  }
  // Outside the try below: a refusal is the gate's own error, never rewrapped.
  await requireImportAllowed(youtubeUrl, rights)
  await spendImportConfirmation(youtubeUrl, rights)

  const outputId = randomUUID()
  const outputPath = join(tmpdir(), `yt-extract-${outputId}.mp3`)

  try {
    console.log(`[youtube-extractor] Downloading audio from: ${youtubeUrl}`)

    const attempts = resolveAttemptChain(youtubeUrl)
    let lastError: unknown = new Error("audio extraction not attempted")
    let downloaded = false
    for (let i = 0; i < attempts.length && !downloaded; i++) {
      const proxy = attempts[i]
      const args = buildYtAudioExtractionArgs(youtubeUrl, outputPath, proxy)
      try {
        await runThroughClientLadder(youtubeUrl, (rung) =>
          spawnYtDlpDownload([...args, ...rung.extractorArgs], undefined, { idleTimeoutMs: AUDIO_IDLE_TIMEOUT_MS }),
        )
        downloaded = true
      } catch (err) {
        lastError = err
        if (i < attempts.length - 1) {
          const firstLine = (err instanceof Error ? err.message : String(err)).split("\n")[0]
          console.log(
            `[youtube-extractor] attempt ${i + 1}/${attempts.length} (${proxy ? "proxy" : "direct"}) failed (${firstLine}); trying next`,
          )
        }
      }
    }
    if (!downloaded) throw lastError

    await fs.access(outputPath)

    console.log(`[youtube-extractor] Downloaded to: ${outputPath}`)

    // Probe while the file is still local. A failed probe must never fail an
    // extraction that succeeded — the length is an optimisation for estimates,
    // the audio is the deliverable.
    let durationSeconds: number | undefined
    try {
      durationSeconds = await probeMediaDuration(outputPath)
    } catch (err) {
      const firstLine = (err instanceof Error ? err.message : String(err)).split("\n")[0]
      console.warn(`[youtube-extractor] duration probe failed (continuing without it): ${firstLine}`)
    }

    let r2Url: string
    if (target.deliverFor) {
      const { jobId, userId } = target.deliverFor
      r2Url = await uploadFileToR2(outputPath, jobId, "audio", userId)
    } else {
      r2Url = await uploadFileToR2(outputPath, `yt-extract-${outputId}`, "audio")
    }

    await fs.unlink(outputPath).catch(() => {})

    console.log(`[youtube-extractor] Uploaded to R2: ${r2Url}`)

    return durationSeconds !== undefined ? { url: r2Url, durationSeconds } : { url: r2Url }
  } catch (err) {
    await fs.unlink(outputPath).catch(() => {})
    const message = err instanceof Error ? err.message : "Failed to extract YouTube audio"
    throw new Error(message)
  }
}
