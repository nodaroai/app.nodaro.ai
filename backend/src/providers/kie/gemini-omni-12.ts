/**
 * Gemini Omni Flash 1.2 (`google/gemini-omni-flash-1-2`): one KIE id, four
 * modes, picked by the inputs sent (docs.kie.ai/market/google/gemini-omni-flash-1-2).
 * The bodies are built by the pure gemini-omni-12-request.ts (its header has
 * the modes and the wire); this module adds the runner's media steps (the
 * frame's shape, the source clip's cut) and builds every body it sends with the
 * runner's own user-safe refusal ({@link buildGeminiOmni12Request}).
 */
import { dirname } from "node:path"
import sharp from "sharp"
import { isGeminiOmniPerSecondProvider } from "@nodaro/shared/models"
import { resolveFrameFitAspect } from "@nodaro/shared/video"
import { fetchOwnMedia } from "../../lib/fetch-own-media.js"
import { uploadJobScratchFile } from "../../lib/job-scratch.js"
import { geminiOmniCutEndSec, geminiOmniSourceWindow, geminiOmniTrimProblem, type VideoSourceTrim } from "../../lib/gemini-omni-12-source.js"
import { providersCanFetchOwnMedia } from "../../lib/own-media-reachability.js"
import { cleanupWorkDir, probeMediaDuration } from "../video/ffmpeg-utils.js"
import { trimVideo } from "../video/trim-video.js"
import { createSanitizedError } from "./client.js"
import { atInputStep, urlForLog } from "./input-label.js"
import { buildGeminiOmni12RequestWith, type GeminiOmni12Request, type GeminiOmni12RequestArgs } from "./gemini-omni-12-request.js"

export {
  GEMINI_OMNI_12_DEFAULT_DURATION_SEC,
  GEMINI_OMNI_12_MAX_IMAGES,
  geminiOmni12AsksAuto,
  geminiOmni12DurationSec,
  geminiOmni12FixedAspect,
  geminiOmni12Resolution,
  geminiOmni12SendsRealFrames,
  type GeminiOmni12Mode,
  type GeminiOmni12Request,
  type GeminiOmni12RequestArgs,
} from "./gemini-omni-12-request.js"

/** KIE's rate, in USD per second of video (4 / 9 / 10 / 22 KIE credits). */
export const GEMINI_OMNI_12_RATE_USD_PER_SEC: Readonly<Record<string, number>> = {
  "360p": 0.02,
  "720p": 0.045,
  "1080p": 0.05,
  "4k": 0.11,
}

/**
 * The ratio to send for `auto` beside real frames: KIE reads `auto` as 16:9 when
 * no reference image is sent, which crops a portrait frame. The frame's own
 * shape picks, by the rule the frame fit already used. A frame that cannot be
 * read stays `auto`.
 */
export async function geminiOmni12FrameAspect(modelKey: string, frameUrl: string, logLabel: string): Promise<string> {
  try {
    const res = await fetchOwnMedia(frameUrl)
    if (!res.ok) return "auto"
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
    const swapped = typeof meta.orientation === "number" && meta.orientation >= 5
    const sourceWidth = (swapped ? meta.height : meta.width) ?? 0
    const sourceHeight = (swapped ? meta.width : meta.height) ?? 0
    return resolveFrameFitAspect({ provider: modelKey, requestedAspect: "auto", sourceWidth, sourceHeight }) ?? "auto"
  } catch (err) {
    console.warn(`[KIE.ai] ${logLabel}: could not read the start frame's shape, sending auto: ${err instanceof Error ? err.message : String(err)}`)
    return "auto"
  }
}

/** The body for `args` (gemini-omni-12-request.ts), a request the model cannot take refused with the runner's user-safe error. */
export function buildGeminiOmni12Request(args: GeminiOmni12RequestArgs): GeminiOmni12Request {
  return buildGeminiOmni12RequestWith(args, (message) => createSanitizedError(message, "Video generation"))
}

/**
 * The URL KIE should fetch for a source clip, and the seconds it bills: the clip
 * itself when it fits, otherwise the requested stretch, cut and put in the
 * running job's scratch folder. `provider`: 1.2, or Gemini Omni Video or Flash
 * 1.1, whose edits are priced on the seconds sent too (`geminiOmniBillsSourceClip`).
 * `pricedClipSec`: the clip's length as the reservation measured it. The clip is
 * measured again here, and no more of it is sent than that.
 *
 * `startSec` is where the stretch starts in the file at `url`: 0, except on an
 * install whose storage no outside provider can fetch (`providersCanFetchOwnMedia`).
 * The cut would be a link KIE cannot open there, so Gemini Omni Video and Flash
 * 1.1, which take a window of a longer file, are given the clip's own link and
 * its stretch. 1.2 takes no window, so its clip is cut everywhere.
 */
export async function prepareGeminiOmniSource(
  provider: string,
  videoUrl: string,
  trim: VideoSourceTrim,
  logLabel: string,
  pricedClipSec?: number | null,
): Promise<{ url: string; startSec: number; billedSec: number }> {
  let clipSec: number | undefined
  try {
    clipSec = await probeMediaDuration(videoUrl)
  } catch (err) {
    console.warn(`[KIE.ai] ${logLabel}: could not probe the source clip (${urlForLog(videoUrl)}): ${err instanceof Error ? err.message : String(err)}`)
  }
  const trimProblem = geminiOmniTrimProblem({ provider, clipSec, pricedClipSec, trim })
  if (trimProblem) throw createSanitizedError(trimProblem, "Video generation")
  const window = geminiOmniSourceWindow({ provider, clipSec, pricedClipSec, trim })
  if (!window.cut) return { url: videoUrl, startSec: window.startSec, billedSec: window.spanSec }
  if (!isGeminiOmniPerSecondProvider(provider) && !providersCanFetchOwnMedia()) {
    console.log(`[KIE.ai] ${logLabel}: this install's storage is not publicly reachable, naming ${window.startSec}s-${window.endSec}s of the source clip on its own link`)
    return { url: videoUrl, startSec: window.startSec, billedSec: window.spanSec }
  }

  console.log(`[KIE.ai] ${logLabel}: sending ${window.startSec}s-${window.endSec}s of the source clip`)
  const label = `${logLabel} source video`
  let workDir: string | undefined
  try {
    const { videoPath } = await atInputStep(label, videoUrl, "shrink", () =>
      // CRF 18: the clip is re-encoded again by the model, so lose little here.
      trimVideo({ videoUrl, startTime: window.startSec, endTime: geminiOmniCutEndSec(provider, window), crf: 18 }))
    workDir = dirname(videoPath)
    // A provider input: the running job's scratch folder, emptied when the job ends.
    const url = await atInputStep(label, videoUrl, "upload", () =>
      uploadJobScratchFile(videoPath, "provider-omni-source", "mp4", "video/mp4"))
    return { url, startSec: 0, billedSec: window.spanSec }
  } catch (err) {
    console.error(`[KIE.ai] ${label} cut failed: ${err instanceof Error ? err.message : String(err)}`)
    throw createSanitizedError("Could not cut the source video for this model", "Video generation")
  } finally {
    if (workDir) await cleanupWorkDir(workDir)
  }
}
