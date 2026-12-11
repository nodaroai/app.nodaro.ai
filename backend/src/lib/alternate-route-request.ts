/**
 * The pieces of an alternate route (lib/alternate-route.ts) that both the
 * worker's run and its recovery read: the neutral request built from the
 * default route's prepared body, and the job's own record of the route.
 *
 * No I/O here.
 */
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "./private-plugins/types.js"
import { getRuntimeEnv } from "./runtime-env.js"

/**
 * The job types an alternate route may run on: every platform lane that sends
 * a video model to the provider seam. The first two are the only ones an
 * older host (and the legacy consult) ever names.
 */
export const ALTERNATE_ROUTE_JOB_TYPES = [
  "image-to-video",
  "text-to-video",
  "extend-video",
  "lip-sync",
  "voiced-video",
  "generate-character-motion",
  "generate-location-motion",
  "generate-object-motion",
  "generate-creature-motion",
  "video-upscale",
] as const

export type AlternateRouteJobType = (typeof ALTERNATE_ROUTE_JOB_TYPES)[number]

/** `jobs.provider_kind` of a job an alternate route holds. Never `kie-*`: such a kind reads as "ran on the default upstream". */
export const ALTERNATE_ROUTE_PROVIDER_KIND = "alternate-route"

/** `jobs.provider` of a run a route made whose plugin names no supplier (`providerName`). */
export const ALTERNATE_ROUTE_PROVIDER_FALLBACK = "alternate"

/** A supplier name the host records as `jobs.provider`: a short lowercase slug, like `kie` or `fal`. */
const PROVIDER_NAME_RE = /^[a-z0-9][a-z0-9.-]{0,39}$/

/**
 * `jobs.provider` of a run this route made: the supplier the plugin names
 * (`PluginAlternateRoutesService.providerName`), recorded like `kie`, `fal` or
 * `replicate`, so the job names who made it. The name comes from the plugin
 * at run time and never lives in this code. With the route id the run went
 * through, a service that names a supplier per route id
 * (`providerNameOf`) is asked first; its answer is used when it is a plain
 * slug. A plugin that names none, or a name that is not a plain slug, records
 * {@link ALTERNATE_ROUTE_PROVIDER_FALLBACK}.
 */
export function routedProviderUsed(
  service: Pick<PluginAlternateRoutesService, "providerName" | "providerNameOf"> | undefined,
  routeId?: string,
): string {
  const named = typeof routeId === "string" && routeId !== "" ? providerNameOfRoute(service, routeId) : undefined
  if (named !== undefined) return named
  const name = service?.providerName
  return typeof name === "string" && PROVIDER_NAME_RE.test(name) ? name : ALTERNATE_ROUTE_PROVIDER_FALLBACK
}

/** The service's name for the supplier of `routeId`, when it gives a plain slug; undefined otherwise (never throws). */
function providerNameOfRoute(service: Pick<PluginAlternateRoutesService, "providerNameOf"> | undefined, routeId: string): string | undefined {
  if (typeof service?.providerNameOf !== "function") return undefined
  try {
    const name = service.providerNameOf(routeId)
    return typeof name === "string" && PROVIDER_NAME_RE.test(name) ? name : undefined
  } catch {
    return undefined
  }
}

/** Why a draft the alternate route made is not finalized on the default upstream (its reference is the route's own). */
export const ALTERNATE_ROUTE_DRAFT_MESSAGE =
  "This draft was made on another route, so it can't be finalized here. Make a new draft."

/** The same, where the deployment hides its provider details: it says nothing of a route. */
export const ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN = "This draft can't be finalized here. Make a new draft."

/**
 * The platform's sentences that tell a reader a run was routed, each with
 * what a deployment that hides its provider details shows in its place
 * (`replaceProviderNames`, lib/provider-names.ts, which every served text
 * passes through there).
 */
export const ROUTE_SENTENCES_SHOWN: ReadonlyArray<readonly [said: string, shown: string]> = [
  [ALTERNATE_ROUTE_DRAFT_MESSAGE, ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN],
]

/** `jobs.provider_task_id` prefix of an alternate route's task reference. */
export const ALTERNATE_ROUTE_REF_PREFIX = "alt:"

/** `jobs.provider_task_id` of a job claimed for an alternate route whose task reference is not saved yet. Never a reference. */
export const ALTERNATE_ROUTE_CLAIM_REF = `${ALTERNATE_ROUTE_REF_PREFIX}claimed`

/**
 * The route's record on the job's `input_data`. A `__` key: server-only,
 * dropped from every job read (`redactPrivateJobData`, lib/public-job-data.ts).
 */
export const ALTERNATE_ROUTE_KEY = "__alternateRoute"

/**
 * The default route's request as a fallback sends it: exactly as it was
 * prepared, or — when the content check answered its texts — that request with
 * the answered texts in their own fields ({@link defaultBodyAnswered}).
 */
export interface SavedDefaultRequest {
  /** The default upstream's task model. */
  readonly taskModel: string
  /** The catalog model id (the billing key the default upstream's egress reads). */
  readonly modelKey: string
  readonly body: Readonly<Record<string, unknown>>
  /**
   * The body carries texts the content check answered in place of the
   * request's own: no fallback of this request sends the runner's own texts.
   * The worker's fallback and the recovery's resend send this body; a re-pick
   * sends the request it prepares again with these texts in it
   * (`answeredTextsOnto`).
   */
  readonly answered?: true
  /**
   * With `answered`: the texts the check was asked, by body key — which
   * request the answered texts belong to. A request whose texts differ (a
   * later send of the job, with texts of its own) is checked as its own.
   */
  readonly askedTexts?: Readonly<Record<string, string>>
  /**
   * The mode the route's content check ran in when it was asked about this
   * request before its claim (its switch was on; decided 2026-12-10). In
   * `enforce` the recovery's resend of the body has its texts never asked
   * again (its pictures and videos are declared); in `record` (which covers
   * no send in `enforce`), or absent (a record written before it existed, or
   * no check ran), that resend is checked whole as the default provider's own.
   */
  readonly checkedIn?: "record" | "enforce"
}

export type AlternateRouteState = "claimed" | "running" | "resubmitting" | "fell-back" | "failed"

export interface AlternateRouteRecord {
  readonly state: AlternateRouteState
  readonly at: number
  readonly routeId?: string
  readonly taskRef?: string
  readonly reason?: string
  /** The upstream's words that ended the route (kept with a resend, for its failure). */
  readonly message?: string
  /** When the route's task first read done with no result file (alerted once). */
  readonly doneWithoutResultAt?: number
  readonly fallback?: SavedDefaultRequest
  /**
   * The run was routed by the admin's policy (a `__videoRoute` decision): it
   * never falls back, and the recovery never resends the default request.
   */
  readonly routed?: true
  /** A routed run's `start` attempts so far (at most 2: one retry of a create that made nothing). */
  readonly attempt?: number
  /** Which send of the job the record belongs to (1 when absent). */
  readonly send?: number
  /** Times this send was started again because the route's model was at capacity (lib/routed-busy.ts). */
  readonly busyResends?: number
  /**
   * A platform-priced run that waits for its route to have room (its decision's
   * `waitSec`): when the wait is over (ms since the epoch), counted from the
   * first time this send found no room. Kept with the send's record, so a
   * re-pick never waits longer.
   */
  readonly waitUntil?: number
  /**
   * The environment whose process wrote the record (`getRuntimeEnv()`):
   * staging and production share the job database, and a recovery decides a
   * resend by its own environment's routing, so it resends only its own runs.
   * Absent on a record written before it existed.
   */
  readonly env?: string
}

/**
 * `jobs.provider_task_id` prefix of a job whose recovery is sending the default
 * request. The resend's claim writes a fresh, never-repeated value under it, so
 * every compare-and-set keyed on the task id the row held before misses from
 * then on (a worker's fallback, its reference save, a second resend). Never a
 * reference.
 */
export const ALTERNATE_ROUTE_RESENDING_PREFIX = `${ALTERNATE_ROUTE_REF_PREFIX}resending:`

/** True for a saved task id that marks a resend in progress. */
export function isAlternateRouteResending(saved: unknown): boolean {
  return typeof saved === "string" && saved.startsWith(ALTERNATE_ROUTE_RESENDING_PREFIX)
}

/** The task reference saved for `taskRef`. */
export function alternateRouteReference(taskRef: string): string {
  return `${ALTERNATE_ROUTE_REF_PREFIX}${taskRef}`
}

/** The plugin's task reference inside a saved `provider_task_id`, or undefined for the claim, another kind's id, or nothing. */
export function alternateRouteTaskRefOf(saved: unknown): string | undefined {
  if (typeof saved !== "string" || !saved.startsWith(ALTERNATE_ROUTE_REF_PREFIX) || saved === ALTERNATE_ROUTE_CLAIM_REF || isAlternateRouteResending(saved)) return undefined
  const ref = saved.slice(ALTERNATE_ROUTE_REF_PREFIX.length)
  return ref.length > 0 ? ref : undefined
}

function savedDefaultRequestOf(v: unknown): SavedDefaultRequest | undefined {
  if (typeof v !== "object" || v === null) return undefined
  const { taskModel, modelKey, body, answered, askedTexts, checkedIn } = v as Record<string, unknown>
  if (typeof taskModel !== "string" || typeof modelKey !== "string" || typeof body !== "object" || body === null || Array.isArray(body)) return undefined
  const asked = textsRecordOf(askedTexts)
  return {
    taskModel,
    modelKey,
    body: body as Record<string, unknown>,
    ...(answered === true ? { answered: true as const, ...(asked ? { askedTexts: asked } : {}) } : {}),
    ...(checkedIn === "record" || checkedIn === "enforce" ? { checkedIn } : {}),
  }
}

/** A record of strings by key, or undefined when it is not one. */
function textsRecordOf(v: unknown): Record<string, string> | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined
  const entries = Object.entries(v as Record<string, unknown>)
  return entries.every(([, t]) => typeof t === "string") ? Object.fromEntries(entries) as Record<string, string> : undefined
}

const STATES: ReadonlySet<string> = new Set<AlternateRouteState>(["claimed", "running", "resubmitting", "fell-back", "failed"])

/** The route's record on a job's `input_data`, or undefined when there is none (or it is not one). */
export function alternateRouteRecordOf(inputData: unknown): AlternateRouteRecord | undefined {
  const raw = (inputData as Record<string, unknown> | null | undefined)?.[ALTERNATE_ROUTE_KEY]
  if (typeof raw !== "object" || raw === null) return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.state !== "string" || !STATES.has(r.state)) return undefined
  const fallback = savedDefaultRequestOf(r.fallback)
  return {
    state: r.state as AlternateRouteState,
    at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0,
    ...(typeof r.routeId === "string" && r.routeId ? { routeId: r.routeId } : {}),
    ...(typeof r.taskRef === "string" && r.taskRef ? { taskRef: r.taskRef } : {}),
    ...(typeof r.reason === "string" ? { reason: r.reason } : {}),
    ...(typeof r.message === "string" ? { message: r.message } : {}),
    ...(typeof r.doneWithoutResultAt === "number" && Number.isFinite(r.doneWithoutResultAt) ? { doneWithoutResultAt: r.doneWithoutResultAt } : {}),
    ...(fallback ? { fallback } : {}),
    ...(r.routed === true ? { routed: true as const } : {}),
    ...(typeof r.attempt === "number" && Number.isInteger(r.attempt) && r.attempt > 0 ? { attempt: r.attempt } : {}),
    ...(typeof r.send === "number" && Number.isInteger(r.send) && r.send > 0 ? { send: r.send } : {}),
    ...(typeof r.busyResends === "number" && Number.isInteger(r.busyResends) && r.busyResends > 0 ? { busyResends: r.busyResends } : {}),
    ...(typeof r.waitUntil === "number" && Number.isFinite(r.waitUntil) && r.waitUntil > 0 ? { waitUntil: r.waitUntil } : {}),
    ...(typeof r.env === "string" && r.env ? { env: r.env } : {}),
  }
}

/**
 * `inputData` with `record` as its route record: a new object, the original
 * untouched. The record names the environment that wrote it (kept when it
 * already names one), so a recovery can tell its own runs.
 */
export function withAlternateRouteRecord(
  inputData: Readonly<Record<string, unknown>> | null | undefined,
  record: AlternateRouteRecord,
): Record<string, unknown> {
  return { ...(inputData ?? {}), [ALTERNATE_ROUTE_KEY]: { ...record, env: record.env ?? getRuntimeEnv() } }
}

type Draft = {
  -readonly [K in keyof PluginAlternateRouteRequest]?: PluginAlternateRouteRequest[K]
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
const strList = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((u) => typeof u === "string" && u.length > 0) ? [...v] : undefined

/** In-between frames in the default provider's spelling (`{ url, timestamp_s }`), as the request's `keyframes`; undefined when any entry is not one. */
const keyframeList = (v: unknown): Array<{ url: string; atSec: number }> | undefined => {
  if (!Array.isArray(v) || v.length === 0) return undefined
  const out: Array<{ url: string; atSec: number }> = []
  for (const entry of v) {
    const url = str((entry as { url?: unknown } | null)?.url)
    const at = (entry as { timestamp_s?: unknown } | null)?.timestamp_s
    if (!url || typeof at !== "number" || !Number.isFinite(at) || at <= 0) return undefined
    out.push({ url, atSec: at })
  }
  return out
}

/**
 * Every key of the default route's prepared video body, mapped onto the
 * neutral request or deliberately dropped. A mapper answers false for a value
 * it cannot carry, and an UNLISTED key makes the whole run "not offered": the
 * table fails closed, so a lever added to the body later never silently goes
 * missing on the alternate route.
 */
const BODY_KEYS: Readonly<Record<string, (value: unknown, out: Draft) => boolean>> = {
  prompt: (v, out) => { const s = typeof v === "string" ? v : undefined; if (s === undefined) return false; out.prompt = s; return true },
  aspect_ratio: (v, out) => { const s = str(v); if (!s) return false; out.aspectRatio = s; return true },
  duration: (v, out) => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
    if (!Number.isFinite(n)) return false
    out.durationSec = n
    return true
  },
  resolution: (v, out) => { const s = str(v); if (!s) return false; out.resolution = s; return true },
  generate_audio: (v, out) => { if (typeof v !== "boolean") return false; out.generateAudio = v; return true },
  draft: (v, out) => { if (typeof v !== "boolean") return false; out.draft = v; return true },
  output_format: (v, out) => { if (v !== "mov") return false; out.outputFormat = "mov"; return true },
  omni_reference_task_type: (v, out) => { const s = str(v); if (!s) return false; out.referenceTaskType = s; return true },
  first_frame_url: (v, out) => { const s = str(v); if (!s) return false; out.firstFrameUrl = s; return true },
  last_frame_url: (v, out) => { const s = str(v); if (!s) return false; out.lastFrameUrl = s; return true },
  reference_image_urls: (v, out) => { const l = strList(v); if (!l) return false; out.referenceImageUrls = l; return true },
  reference_video_urls: (v, out) => { const l = strList(v); if (!l) return false; out.referenceVideoUrls = l; return true },
  reference_audio_urls: (v, out) => { const l = strList(v); if (!l) return false; out.referenceAudioUrls = l; return true },
  keyframes: (v, out) => { const k = keyframeList(v); if (!k) return false; out.keyframes = k; return true },
  // Dropped deliberately, but only at their off value: an "on" lever the
  // alternate route cannot honour makes the run not offered.
  web_search: (v) => v === false,
  nsfw_checker: (v) => v === false,
}

/** The body keys the table knows — exported for its guard test. */
export const ALTERNATE_ROUTE_BODY_KEYS: readonly string[] = Object.keys(BODY_KEYS)

/**
 * The body key each TEXT field of the request is read from: the one place a
 * request text and its body key are named together. Every text the route's
 * content check reads has its key here (`content-check-routes.ts`
 * `ROUTE_VIDEO_REQUEST_FIELDS`, held by the route request's tests).
 */
export const ROUTE_TEXT_BODY_KEYS: Readonly<Record<"prompt", string>> = { prompt: "prompt" }

/** The texts the route's content check reads from a prepared default-route body, by body key ({@link ROUTE_TEXT_BODY_KEYS}). */
export function routeTextsOf(body: Readonly<Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of Object.values(ROUTE_TEXT_BODY_KEYS)) {
    const text = body[key]
    if (typeof text === "string") out[key] = text
  }
  return out
}

/**
 * The default route's prepared `body` with the texts the content check
 * answered for the request read from it (`answered`, the check's request to
 * send): each answered text in the body key its field is read from. `body`
 * itself when every text is as it was. The table reads each text straight from
 * its own key, as it is (`alternateRouteRequestOf`; this module's tests hold
 * it), so the result reads back as `answered`. Pure.
 */
export function defaultBodyAnswered(
  body: Readonly<Record<string, unknown>>,
  answered: Pick<PluginAlternateRouteRequest, keyof typeof ROUTE_TEXT_BODY_KEYS>,
): Readonly<Record<string, unknown>> {
  let out = body
  for (const [field, key] of Object.entries(ROUTE_TEXT_BODY_KEYS) as Array<[keyof typeof ROUTE_TEXT_BODY_KEYS, string]>) {
    if (answered[field] !== body[key]) out = { ...out, [key]: answered[field] }
  }
  return out
}

/**
 * A default-route body prepared now (a re-pick of a job that fell back) with
 * the texts its saved fallback's check answered — only when it is the request
 * that check was asked: every text it carries equal to the one the check read
 * (`askedTexts`). Null for any other request (a later send of the job, with
 * texts of its own, which is checked as its own) and for a saved request with
 * no answered texts. Pure.
 */
export function answeredTextsOnto(
  body: Readonly<Record<string, unknown>>,
  saved: SavedDefaultRequest | undefined,
): Readonly<Record<string, unknown>> | null {
  if (saved?.answered !== true || !saved.askedTexts) return null
  const asked = saved.askedTexts
  const now = routeTextsOf(body)
  const keys = new Set([...Object.keys(asked), ...Object.keys(now)])
  for (const key of keys) if (asked[key] !== now[key]) return null
  let out = body
  for (const key of Object.keys(asked)) {
    const text = saved.body[key]
    if (typeof text !== "string") return null
    if (text !== body[key]) out = { ...out, [key]: text }
  }
  return out
}

/**
 * The neutral request for a prepared default-route body, or null when the run
 * cannot be offered (an unlisted key, a value a mapper cannot carry, no prompt).
 * Pure: the body is read, never changed.
 */
export function alternateRouteRequestOf(
  body: Readonly<Record<string, unknown>>,
  job: Pick<PluginAlternateRouteRequest, "jobId" | "jobType" | "model" | "parent">,
): PluginAlternateRouteRequest | null {
  const out: Draft = {}
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue
    const map = Object.hasOwn(BODY_KEYS, key) ? BODY_KEYS[key] : undefined
    if (!map || !map(value, out)) return null
  }
  if (out.prompt === undefined) return null
  return {
    jobId: job.jobId,
    jobType: job.jobType,
    model: job.model,
    parent: job.parent,
    prompt: out.prompt,
    draft: out.draft === true,
    referenceImageUrls: out.referenceImageUrls ?? [],
    referenceVideoUrls: out.referenceVideoUrls ?? [],
    referenceAudioUrls: out.referenceAudioUrls ?? [],
    ...(out.referenceTaskType !== undefined ? { referenceTaskType: out.referenceTaskType } : {}),
    ...(out.resolution !== undefined ? { resolution: out.resolution } : {}),
    ...(out.outputFormat !== undefined ? { outputFormat: out.outputFormat } : {}),
    ...(out.aspectRatio !== undefined ? { aspectRatio: out.aspectRatio } : {}),
    ...(out.durationSec !== undefined ? { durationSec: out.durationSec } : {}),
    ...(out.generateAudio !== undefined ? { generateAudio: out.generateAudio } : {}),
    ...(out.firstFrameUrl !== undefined ? { firstFrameUrl: out.firstFrameUrl } : {}),
    ...(out.lastFrameUrl !== undefined ? { lastFrameUrl: out.lastFrameUrl } : {}),
    ...(out.keyframes !== undefined ? { keyframes: out.keyframes } : {}),
  }
}
