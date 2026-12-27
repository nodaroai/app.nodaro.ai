/**
 * What an account that never paid may generate as video on free credits. One
 * rule, run by the server (its credit check refuses a request with it — HTTP
 * 402, error code `free_video_limit` — before anything is reserved) and by any
 * client that locks the options the server would refuse, with the reason, so
 * the two can never disagree:
 *
 *   1. No Kling (any model of the catalog's Kling series, except the ids in
 *      `FREE_OPEN_VIDEO_MODELS`), no Seedance 2.5 (and every `seedance-2-5-…`
 *      variant: its HD finalizer and its extend; except the ids in
 *      `FREE_OPEN_VIDEO_MODELS`), no video upscaling (any `video-upscale`
 *      model), no video extension (any `extend` model, or any request marked
 *      `extend` — an Extend Video run on a model that extends under its
 *      generation id).
 *   2. Every other video GENERATION model (an i2v / t2v mode) runs only at its
 *      lowest resolution and at most `maxSeconds` long; a model whose shortest
 *      clip is longer is unavailable, and "Auto" length is refused (it reserves
 *      the longest clip).
 *
 * The limits themselves (`FreeVideoLimits`: on or off, and `maxSeconds`) are
 * the deployment's own settings. A signed-in account reads them from
 * `GET /v1/user/credits` (`freeVideoLimits`, present only while they apply to
 * it); before sign-in, the free plan of `GET /v1/billing/plans` carries them.
 *
 * Judged from the catalog, never from a list of ids: a new Kling SKU or a new
 * generation model is covered the day it is added. The answer is STRUCTURED
 * (`FreeVideoLock`), so each side words it in its own language.
 */
import { MODEL_CATALOG, type ModelCatalogEntry } from "./model-catalog.js"
import { videoDefaultResolution, VIDEO_MODE_ALIASES, videoDefaultDurationSec, videoReferenceRunLengthSec, type VideoRunReferenceInputs } from "./model-constants.js"
import { isAutoVideoDuration } from "./video-duration-auto.js"

/** The video parameters of one request, as a route body or a node payload carries them. */
export interface FreeVideoRequest {
  provider: string
  duration?: number | string | null
  resolution?: string | null
  /** Hailuo's size lever; "high" is the upper tier. */
  videoSize?: string | null
  /**
   * The request EXTENDS a video (an Extend Video run), whatever model its
   * provider names. Most extend providers are extend models of their own (the
   * catalog's `extend` mode says so), but LTX 2.3 Pro extends under its
   * generation model's id, which the catalog cannot mark — the request marks it.
   */
  extend?: boolean
  /**
   * The run is audio-to-video (a model with catalog `drivingAudio`, an audio
   * clip wired or sent): its length is the audio's, so the model is judged by
   * its shortest AUDIO-DRIVEN clip, not by its `durations` (LTX 2.5 Fast: 2 s,
   * where its text and image runs start at 6 s). `duration` is then the
   * seconds the run is priced on.
   */
  audioDriven?: boolean
  /**
   * What the request sends as references (`videoRunReferenceInputsOf`). A
   * model that renders a reference run at one length whatever length is asked
   * (catalog `referenceRunDurationSec`) is judged on that length, the one it
   * delivers. Absent: judged on the length asked, as a run with no references.
   */
  referenceRun?: VideoRunReferenceInputs
}

/** The deployment's free-credit video limits: whether they are on, and the longest clip they allow. */
export interface FreeVideoLimits {
  enabled: boolean
  maxSeconds: number
}

/** The limits a deployment runs with until its operator changes them. */
export const FREE_VIDEO_LIMITS_DEFAULTS: FreeVideoLimits = { enabled: true, maxSeconds: 4 }

/** Catalog series whose every model is paid-only. */
export const FREE_BLOCKED_VIDEO_SERIES: readonly string[] = ["Kling"]
/** Model ids (and their `<id>-…` variants) that are paid-only. */
export const FREE_BLOCKED_VIDEO_MODELS: readonly string[] = ["seedance-2-5", "seedance-2-6"]
/**
 * Model ids open to free credits although their SERIES is paid-only (Kling 4.0
 * Flash), or although their id is a `<id>-…` variant of a
 * `FREE_BLOCKED_VIDEO_MODELS` id (Seedance 2.5 Flash, Seedance 2.6 Flash). Exact ids, never a
 * prefix: a later variant is judged by its series and its blocked prefix
 * again. An id here still runs only within rule 2 (the lowest resolution, at
 * most `maxSeconds`), and an id LISTED in `FREE_BLOCKED_VIDEO_MODELS` itself is
 * never opened by it.
 */
export const FREE_OPEN_VIDEO_MODELS: readonly string[] = ["kling-4-flash", "seedance-2-5-flash", "seedance-2-6-flash", "kling-4-5-preview"]

/** Why an option is locked. `label` is the catalog's model name (an extension on a provider the catalog does not know: its id). */
export type FreeVideoLock =
  | { readonly kind: "model"; readonly label: string }
  | { readonly kind: "upscale"; readonly label: string }
  | { readonly kind: "extend"; readonly label: string }
  | { readonly kind: "shortest"; readonly label: string; readonly max: number; readonly shortest: number }
  | { readonly kind: "auto"; readonly label: string; readonly max: number }
  | { readonly kind: "duration"; readonly label: string; readonly max: number }
  | { readonly kind: "resolution"; readonly label: string; readonly lowest: string }
  | { readonly kind: "size"; readonly label: string }

const GENERATION_MODES = new Set(["i2v", "t2v"])

function catalogVideo(id: string): ModelCatalogEntry | null {
  const entry = (MODEL_CATALOG as Record<string, ModelCatalogEntry | undefined>)[id]
  return entry && entry.kind === "video" ? entry : null
}

/**
 * The catalog's video entry for a provider id, or null for anything else. A
 * mode twin that is no catalog video id of its own (`grok` is Grok Imagine's
 * text-to-video id, and the catalog's `grok` is the IMAGE model) is judged as
 * its alias group (`VIDEO_MODE_ALIASES`) — the same model, the same limits.
 */
export function freeVideoEntry(provider: string): ModelCatalogEntry | null {
  const direct = catalogVideo(provider === "kling-4-5-preview-i2i" ? "kling-4-5-preview" : provider)
  if (direct) return direct
  const group = VIDEO_MODE_ALIASES.find((g) => provider === g.base || provider === g.i2v || provider === g.t2v)
  return group ? (catalogVideo(group.i2v) ?? catalogVideo(group.base) ?? catalogVideo(group.t2v)) : null
}

function isBlockedModel(entry: ModelCatalogEntry): boolean {
  // An id blocked by name stays blocked whatever else is listed.
  if (FREE_BLOCKED_VIDEO_MODELS.includes(entry.id)) return true
  // An exact open id wins over its series and over a blocked prefix.
  if (FREE_OPEN_VIDEO_MODELS.includes(entry.id)) return false
  if (FREE_BLOCKED_VIDEO_MODELS.some((id) => entry.id.startsWith(`${id}-`))) return true
  return !!entry.series && FREE_BLOCKED_VIDEO_SERIES.includes(entry.series)
}

/**
 * A resolution label's height in pixels, for ordering only: "480p" → 480,
 * "768P" → 768, "2K" → 1440, "4k" → 2160. NaN for a label it cannot read.
 */
export function resolutionHeight(label: string): number {
  const s = label.trim().toLowerCase()
  const p = /^(\d{3,4})p$/.exec(s)
  if (p) return Number(p[1])
  const k = /^(\d)k$/.exec(s)
  if (k) return k[1] === "2" ? 1440 : k[1] === "4" ? 2160 : Number(k[1]) * 540
  return Number.NaN
}

/** The model's lowest listed resolution, or null when it lists none it can order. */
export function lowestResolution(entry: ModelCatalogEntry): string | null {
  let best: string | null = null
  for (const r of entry.resolutions ?? []) {
    const h = resolutionHeight(r)
    if (Number.isNaN(h)) continue
    if (best === null || h < resolutionHeight(best)) best = r
  }
  return best
}

function toSeconds(duration: FreeVideoRequest["duration"]): number | null {
  if (duration === null || duration === undefined || duration === "") return null
  const n = typeof duration === "number" ? duration : Number(String(duration).replace(/s$/i, ""))
  return Number.isFinite(n) ? n : null
}

function isGeneration(entry: ModelCatalogEntry): boolean {
  return entry.modes.some((m) => GENERATION_MODES.has(m))
}

/** How a model is asked to run, where the model id alone cannot say it. */
export interface FreeVideoModelLockOptions {
  /** It is asked to extend a video (an Extend Video run). */
  readonly extend?: boolean
  /** It is asked to run audio-to-video (catalog `drivingAudio`): judged by its shortest audio-driven clip. */
  readonly audioDriven?: boolean
}

/**
 * Whether the MODEL itself is locked, whatever its settings. `opts.extend`:
 * the model is asked to extend a video (an Extend Video run), which is locked
 * whatever the model — a model that extends under its generation id (LTX 2.3
 * Pro) has no `extend` mode in the catalog to say so, and a provider the
 * catalog does not know at all is locked too, named by its id.
 */
export function freeVideoModelLock(provider: string, limits: FreeVideoLimits, opts?: FreeVideoModelLockOptions): FreeVideoLock | null {
  if (!limits.enabled) return null
  const entry = freeVideoEntry(provider)
  if (!entry) return opts?.extend ? { kind: "extend", label: provider } : null
  if (entry.modes.includes("video-upscale")) return { kind: "upscale", label: entry.label }
  if (opts?.extend || entry.modes.includes("extend")) return { kind: "extend", label: entry.label }
  if (isBlockedModel(entry)) return { kind: "model", label: entry.label }
  if (!isGeneration(entry)) return null
  // An audio-driven run's shortest clip is the shortest audio it takes (catalog `drivingAudio`).
  const durations = opts?.audioDriven && entry.drivingAudio ? [entry.drivingAudio.minSec] : (entry.durations ?? [])
  if (durations.length > 0) {
    const shortest = Math.min(...durations)
    if (shortest > limits.maxSeconds) return { kind: "shortest", label: entry.label, max: limits.maxSeconds, shortest }
  }
  return null
}

/**
 * Whether one DURATION option of an open model is locked. A length that is not
 * set, cannot be read, or is 0 or below (other than Auto) is judged as the
 * model's DEFAULT — what such a run renders and is priced at
 * (`pricedOutputDurationSec`): a `duration: 0` written into a workflow would
 * otherwise slip a 5 s Kling 4.0 Flash or an 8 s Seedance 2 Fast clip past the
 * limit. With `referenceRun`, a run sent as a reference run on a model that
 * renders such a run at one length (VEO 3.1 Lite: 8 s) is judged on that
 * length: every length option is then locked while it is over the limit.
 */
export function freeVideoDurationLock(
  provider: string,
  duration: FreeVideoRequest["duration"],
  limits: FreeVideoLimits,
  referenceRun?: VideoRunReferenceInputs | null,
): FreeVideoLock | null {
  if (!limits.enabled) return null
  const entry = freeVideoEntry(provider)
  if (!entry || !isGeneration(entry) || !(entry.durations ?? []).length) return null
  const max = entry.id === "kling-4-5-preview" ? Math.min(4, limits.maxSeconds) : limits.maxSeconds
  if (duration !== null && duration !== undefined && isAutoVideoDuration(duration)) return { kind: "auto", label: entry.label, max }
  const named = toSeconds(duration)
  // A reference run on a model that renders it at one length delivers that length, whatever is asked.
  const asked = videoReferenceRunLengthSec(entry.id, referenceRun) ?? (named !== null && named > 0 ? named : videoDefaultDurationSec(entry.id))
  return asked > max ? { kind: "duration", label: entry.label, max } : null
}

/**
 * Whether one RESOLUTION option of an open model is locked. An OMITTED
 * resolution is judged as the declared billed-and-rendered default
 * (`PRICING_DEFAULT_RESOLUTION`, e.g. Wan 3.0's 720p) when there is one, and
 * otherwise as unknown — locked on a model with more than one resolution,
 * because the provider renders its own default (often 720p) whatever the
 * cheapest tier is. The server's routes fill the value they bill, so a request
 * that went through them always names one: a client should name it too.
 */
export function freeVideoResolutionLock(provider: string, resolution: string | null | undefined, limits: FreeVideoLimits): FreeVideoLock | null {
  if (!limits.enabled) return null
  const entry = freeVideoEntry(provider)
  if (!entry || !isGeneration(entry)) return null
  const lowest = lowestResolution(entry)
  if (!lowest) return null
  const ladder = entry.resolutions ?? []
  const effective = resolution ?? videoDefaultResolution(provider) ?? videoDefaultResolution(entry.id) ?? (ladder.length === 1 ? lowest : null)
  if (effective === null) return { kind: "resolution", label: entry.label, lowest }
  const h = resolutionHeight(effective)
  if (entry.id === "kling-4-5-preview" && effective !== lowest) return { kind: "resolution", label: entry.label, lowest }
  const above = Number.isNaN(h) ? effective.toLowerCase() !== lowest.toLowerCase() : h > resolutionHeight(lowest)
  return above ? { kind: "resolution", label: entry.label, lowest } : null
}

/** Why this whole request cannot run on free credits, or null when it can (or is not video at all). */
export function freeVideoLock(req: FreeVideoRequest, limits: FreeVideoLimits): FreeVideoLock | null {
  const model = freeVideoModelLock(req.provider, limits, req.extend ? { extend: true } : req.audioDriven ? { audioDriven: true } : undefined)
  if (model) return model
  const duration = freeVideoDurationLock(req.provider, req.duration, limits, req.referenceRun)
  if (duration) return duration
  const resolution = freeVideoResolutionLock(req.provider, req.resolution, limits)
  if (resolution) return resolution
  const entry = limits.enabled ? freeVideoEntry(req.provider) : null
  if (entry && isGeneration(entry) && req.videoSize === "high") return { kind: "size", label: entry.label }
  return null
}
