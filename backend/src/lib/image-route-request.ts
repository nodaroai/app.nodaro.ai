/**
 * The neutral image request a route is offered (`PluginAlternateImageRequest`,
 * lib/private-plugins/types.ts) and the constants of a routed image job
 * (docs/design/alternate-routes.md, "Images"). Pure: no I/O.
 *
 * Two builders, one shape:
 *   - {@link imageRouteRequestOfInput} at admission, from the job's stated
 *     inputs (before credits are held);
 *   - {@link imageRouteRequestOfSend} at the send, from what the default
 *     provider prepared (the prompt as sent, the input images as converted).
 * Either answers null — "not offered" — for a job whose request has a
 * setting the neutral shape cannot carry, so a route is never asked to run
 * something other than what the person asked for.
 */
import { defaultOutputFormatOf, isGptImage26AutoRun } from "@nodaro/shared/model-catalog"
import type {
  PluginAlternateImageRequest,
  PluginAlternateRoutesService,
} from "./private-plugins/types.js"
import { getPluginServices } from "./private-plugins/services-registry.js"
import { routeOnlyEntryOf, routeOnlyImageInput, routeOnlyImageSendSettings } from "./route-only-levers.js"
import { KIE_IMAGE_MODELS } from "../providers/kie/models.js"

/**
 * Whether a job sent as `model` with the inpainting mask `maskUrl` may be
 * offered to an image route as far as its mask goes: not when the model's
 * mask edit runs on the default provider only (its config's
 * `routeExcludesMask`: Nano Banana 3, decided 2026-12-19). A job with no
 * mask, or on another model, may. Both builders below ask it, so a masked
 * request is refused at admission and again at the send. Pure.
 */
export function imageRouteMaskSendable(model: string, maskUrl: unknown): boolean {
  if (typeof maskUrl !== "string" || maskUrl.trim() === "") return true
  const config = Object.prototype.hasOwnProperty.call(KIE_IMAGE_MODELS, model)
    ? (KIE_IMAGE_MODELS as Readonly<Record<string, { routeExcludesMask?: true }>>)[model]
    : undefined
  return config?.routeExcludesMask !== true
}

/**
 * Whether a route service listens for image settlements
 * (`platformSettledImage`). Pure: with none, a commit reads nothing more.
 */
export function imageRouteSettleListens(): boolean {
  return typeof getPluginServices().alternateRoutes?.platformSettledImage === "function"
}

/** The job types whose image request a route may be offered. */
export const IMAGE_ROUTE_JOB_TYPES = ["generate-image", "image-to-image", "edit-image"] as const
export type ImageRouteJobType = (typeof IMAGE_ROUTE_JOB_TYPES)[number]

const JOB_TYPES: ReadonlySet<string> = new Set(IMAGE_ROUTE_JOB_TYPES)

export function isImageRouteJobType(jobType: unknown): jobType is ImageRouteJobType {
  return typeof jobType === "string" && JOB_TYPES.has(jobType)
}

/** `jobs.provider_kind` of an image job a route holds. Never `kie-*`: such a kind reads as "ran on the default provider". */
export const IMAGE_ROUTE_PROVIDER_KIND = "alternate-image-route"

/** The prefix of a routed image task's `provider_task_id`. */
export const IMAGE_ROUTE_REF_PREFIX = "alt-image:"

/** The `provider_task_id` of a job claimed for a route before its task reference is saved. */
export const IMAGE_ROUTE_CLAIM_REF = `${IMAGE_ROUTE_REF_PREFIX}claimed`

/** A route's task reference as saved on the job. */
export function imageRouteReference(taskRef: string): string {
  return `${IMAGE_ROUTE_REF_PREFIX}${taskRef}`
}

/** The route's task reference inside a saved `provider_task_id`; undefined for the claim, another kind's id, or nothing. */
export function imageRouteTaskRefOf(saved: unknown): string | undefined {
  if (typeof saved !== "string" || !saved.startsWith(IMAGE_ROUTE_REF_PREFIX) || saved === IMAGE_ROUTE_CLAIM_REF) return undefined
  const ref = saved.slice(IMAGE_ROUTE_REF_PREFIX.length)
  return ref.length > 0 ? ref : undefined
}

/**
 * The route's record of its run on the job's `input_data`. A `__` key:
 * server-only, dropped from every job read (`redactPrivateJobData`).
 */
export const IMAGE_ROUTE_RUN_KEY = "__imageRouteRun"

export interface ImageRouteRunRecord {
  readonly state: "claimed" | "running" | "done" | "failed"
  readonly at: number
  readonly routeId: string
  readonly taskRef?: string
  /** What the route reported the task cost (USD), once done. */
  readonly billedUsd?: number | null
  /** "busy": the route had no room for this try (a start it refused, or a task it ended busy). */
  readonly reason?: "busy"
  /** Times the send was started again because the route had no room (a run that waits for room). */
  readonly busyResends?: number
  /**
   * When a run that waits for room (its decision's `waitSec`) stops waiting
   * (ms since the epoch), counted from the first time it found none. Kept
   * across tries and re-picks, so a re-pick never waits longer.
   */
  readonly waitUntil?: number
}

const positiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0

export function imageRouteRunOf(input: unknown): ImageRouteRunRecord | undefined {
  const raw = (input as Record<string, unknown> | null | undefined)?.[IMAGE_ROUTE_RUN_KEY]
  if (typeof raw !== "object" || raw === null) return undefined
  const r = raw as Record<string, unknown>
  if (r.state !== "claimed" && r.state !== "running" && r.state !== "done" && r.state !== "failed") return undefined
  if (typeof r.routeId !== "string" || typeof r.at !== "number") return undefined
  return {
    state: r.state,
    at: r.at,
    routeId: r.routeId,
    ...(typeof r.taskRef === "string" ? { taskRef: r.taskRef } : {}),
    ...(typeof r.billedUsd === "number" && Number.isFinite(r.billedUsd) && r.billedUsd >= 0 ? { billedUsd: r.billedUsd } : r.billedUsd === null ? { billedUsd: null } : {}),
    ...(r.reason === "busy" ? { reason: "busy" as const } : {}),
    ...(positiveInt(r.busyResends) ? { busyResends: r.busyResends } : {}),
    ...(positiveInt(r.waitUntil) ? { waitUntil: r.waitUntil } : {}),
  }
}

export function withImageRouteRun(input: Record<string, unknown> | null | undefined, record: ImageRouteRunRecord): Record<string, unknown> {
  return { ...(input ?? {}), [IMAGE_ROUTE_RUN_KEY]: record }
}

/** The route service's image side, when it has the two members a run needs (`startImage`, `pollImage`); else undefined. */
export type ImageRouteService = PluginAlternateRoutesService & {
  startImage: NonNullable<PluginAlternateRoutesService["startImage"]>
  pollImage: NonNullable<PluginAlternateRoutesService["pollImage"]>
}

export function imageRouteServiceOf(service: PluginAlternateRoutesService | undefined): ImageRouteService | undefined {
  return service && typeof service.startImage === "function" && typeof service.pollImage === "function"
    ? (service as ImageRouteService)
    : undefined
}

// ── At admission: from the job's stated inputs ──

/**
 * Job inputs whose presence makes the request one the neutral shape cannot
 * carry (a seed, a negative prompt, an upscale's factor, a GIF's frames, a
 * set, named subjects, a provider's own extras, a task-chained source, a
 * video reference, …): such a job is never offered. Kept as the inputs the
 * image handlers turn into upstream settings the request has no field for.
 * A video reference (decided 2026-12-23) is also refused at the send, as
 * every upstream key outside `CARRIED_SEND_KEYS` is (`video_url`).
 */
const UNCARRIED_INPUTS = [
  "negativePrompt", "seed", "renderingSpeed", "styleType", "expandPrompt", "strength", "guidanceScale",
  "gifFrames", "gifFrameDurationMs", "svgLevel", "imageSubjects", "extraParams",
  "upscaleFactor", "targetResolution", "taskId", "maskIndexes", "style", "referenceVideoUrls",
] as const

function present(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === "object") return Object.keys(v as object).length > 0
  return true
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined
}

/**
 * Whether a request's default charge is settled at the commit from what the
 * default provider's own task reports, which a routed result never carries:
 * GPT Image 2.6 Flare and Sunburst at quality Auto, held at the Max row and
 * settled on the task's usage (`gptImage26AutoSettledBase`,
 * lib/job-finalize.ts). Routed, such a run would be charged its whole hold, so
 * it is never offered, in either price mode. Any spelling of Auto counts. Pure.
 */
export function imageChargeSettledFromTask(model: string, quality: unknown): boolean {
  const asked = typeof quality === "string" ? quality.trim().toLowerCase() : quality
  return isGptImage26AutoRun(model, asked)
}

function urls(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && u.length > 0) : []
}

/** The settings both builders carry, written once, for a job sent as `model`. */
function settingsOf(model: string, s: { resolution?: unknown; aspectRatio?: unknown; quality?: unknown; outputFormat?: unknown; background?: unknown; maskUrl?: unknown }): Partial<PluginAlternateImageRequest> {
  const resolution = str(s.resolution)
  const aspectRatio = str(s.aspectRatio)
  const quality = str(s.quality)
  // The model's own default (PNG, or Nano Banana 3's auto) is carried as no
  // format: the handlers send none for it (`defaultOutputFormatOf`).
  const outputFormat = str(s.outputFormat) === defaultOutputFormatOf(model) ? undefined : str(s.outputFormat)
  const background = str(s.background)
  const maskUrl = str(s.maskUrl)
  return {
    ...(resolution ? { resolution } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(quality ? { quality } : {}),
    ...(outputFormat ? { outputFormat } : {}),
    ...(background ? { background } : {}),
    ...(maskUrl ? { maskUrl } : {}),
  }
}

/**
 * The request a job states, for admission; null when it is not offered: a
 * job type no route lane runs, no explicit model, a setting the shape cannot
 * carry, a set of more than one image (or a set's hold, settled on the images
 * it stores: lib/image-set-settle.ts), a charge settled from the default
 * provider's own task ({@link imageChargeSettledFromTask}), or an edit made on
 * a base the handler turns into another model's request (a generate-image
 * `baseImageUrl` or inpaint `maskUrl`).
 * `model` is the job's priced model as its send will name it (`sendModel`
 * maps a model the default provider swaps before its send, such as a
 * text-to-image id sent with references to its image-to-image sibling).
 */
export function imageRouteRequestOfInput(
  jobId: string,
  jobType: string,
  stated: Readonly<Record<string, unknown>> | null | undefined,
  sendModel: (model: string, hasInputImages: boolean) => string = (m) => m,
): PluginAlternateImageRequest | null {
  if (!isImageRouteJobType(jobType) || !stated) return null
  // A model served only by a route: the settings it does not offer (another model's, left on the
  // node) are dropped, as its send drops them (lib/route-only-levers.ts); with one it offers that
  // the request cannot carry, or an input its lanes do not take yet, the request is not offered.
  const routeOnly = routeOnlyEntryOf(stated.model) ?? routeOnlyEntryOf(stated.provider)
  const judged = routeOnly ? routeOnlyImageInput(routeOnly, stated) : undefined
  if (judged && judged.refused.length > 0) return null
  const input = judged ? judged.input : stated
  if (UNCARRIED_INPUTS.some((k) => present(input[k]))) return null
  if (typeof input.imageSetCount === "number" && input.imageSetCount > 1) return null
  if (present(input.setHoldCreditId)) return null
  let model: string | undefined
  let images: string[]
  if (jobType === "generate-image") {
    // An edit of a base, or an inpaint, runs as another model's image-to-image request, composited after.
    if (present(input.baseImageUrl) || present(input.maskUrl)) return null
    model = str(input.model) ?? str(input.provider)
    images = urls(input.referenceImageUrls)
  } else if (jobType === "image-to-image") {
    model = str(input.provider)
    const source = str(input.imageUrl)
    if (!source) return null
    images = [source, ...urls(input.referenceImageUrls)]
  } else {
    model = str(input.provider)
    const source = str(input.imageUrl)
    // An edit's ratio becomes a provider-specific size on its send: not carried, except for a model
    // served only by a route, whose send names it as the request's ratio (lib/route-only-levers.ts).
    if (!source || (!routeOnly && present(input.aspectRatio))) return null
    images = [source]
  }
  if (!model) return null
  const sentModel = sendModel(model, images.length > 0)
  if (imageChargeSettledFromTask(model, input.quality) || imageChargeSettledFromTask(sentModel, input.quality)) return null
  if (!imageRouteMaskSendable(model, input.maskUrl) || !imageRouteMaskSendable(sentModel, input.maskUrl)) return null
  const settings = settingsOf(sentModel, { ...input, ...(jobType === "edit-image" && !routeOnly ? { aspectRatio: undefined } : {}) })
  return {
    jobId,
    jobType,
    model: sentModel,
    prompt: str(input.prompt) ?? "",
    inputImageUrls: images,
    ...settings,
  }
}

// ── At the send: from the default provider's prepared request ──

/**
 * The upstream settings (the handlers' `extraParams` keys) the request
 * carries, and the field each fills. Any other key on a send makes it "not
 * offered".
 */
export const CARRIED_SEND_KEYS: Readonly<Record<string, "resolution" | "aspectRatio" | "quality" | "outputFormat" | "background" | "maskUrl">> = {
  resolution: "resolution",
  aspect_ratio: "aspectRatio",
  quality: "quality",
  output_format: "outputFormat",
  background: "background",
  mask_url: "maskUrl",
}

export interface ImageRouteSend {
  /** The model the default provider is about to send (after its own swaps). */
  readonly model: string
  /** The prompt as the default provider sends it. */
  readonly prompt: string
  /** The input images as the default provider sends them (converted). */
  readonly inputImageUrls: readonly string[]
  /** The caller's upstream settings (`extraParams`), as given to the provider. */
  readonly settings: Readonly<Record<string, unknown>> | undefined
}

/**
 * The prepared send as a request, or the keys it carries that the shape
 * cannot (`uncarried`, never empty then): a key the request has no field for,
 * or `quality` when it makes the charge one settled from the default
 * provider's own task ({@link imageChargeSettledFromTask}), or `mask_url`
 * when the model's mask edit runs on the default provider only
 * ({@link imageRouteMaskSendable}). Pure.
 */
export function imageRouteRequestOfSend(
  job: { jobId: string; jobType: string },
  send: ImageRouteSend,
): { request: PluginAlternateImageRequest } | { uncarried: string[] } {
  // A model served only by a route: the settings it does not offer are dropped (lib/route-only-levers.ts).
  const routeOnly = routeOnlyEntryOf(send.model)
  const judged = routeOnly ? routeOnlyImageSendSettings(routeOnly, send.settings) : undefined
  if (judged && judged.refused.length > 0) return { uncarried: judged.refused }
  const settings = judged ? judged.settings : (send.settings ?? {})
  const uncarried = Object.keys(settings).filter((k) => !(k in CARRIED_SEND_KEYS) && present(settings[k]))
  if (uncarried.length > 0) return { uncarried }
  if (imageChargeSettledFromTask(send.model, settings.quality)) return { uncarried: ["quality"] }
  // A mask the model edits with on the default provider only: never the route's, decision or not.
  if (!imageRouteMaskSendable(send.model, settings.mask_url)) return { uncarried: ["mask_url"] }
  const mapped: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(CARRIED_SEND_KEYS)) mapped[field] = settings[key]
  return {
    request: {
      jobId: job.jobId,
      jobType: job.jobType,
      model: send.model,
      prompt: send.prompt,
      inputImageUrls: [...send.inputImageUrls],
      ...settingsOf(send.model, mapped),
    },
  }
}

/** A stable kebab-case code from a plugin (`explainImage`), or null. */
export function imageRouteCodeOf(code: unknown): string | null {
  return typeof code === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(code) && code.length <= 60 ? code : null
}
