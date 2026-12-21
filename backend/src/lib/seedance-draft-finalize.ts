import {
  isDraftFinalizeProvider,
  isSeedanceDraftCapable,
  isAutoVideoDuration,
  SEEDANCE_DRAFT_FINALIZE_PROVIDER,
  seedanceDraftFinalizeBillableSec,
  seedanceDraftFinalizeCreditId,
  seedanceDraftFinalizeResolutionOf,
  seedanceDraftFinalizeResolutionOfCreditId,
  type SeedanceDraftFinalizeSize,
} from "@nodaro/shared/model-catalog"
import { supabase } from "./supabase.js"
import { ALTERNATE_ROUTE_DRAFT_MESSAGE, ALTERNATE_ROUTE_PROVIDER_KIND, ALTERNATE_ROUTE_REF_PREFIX, alternateRouteTaskRefOf } from "./alternate-route-request.js"
import { getPluginServices, pluginServicesLoaded } from "./private-plugins/services-registry.js"
import { hasCredits } from "./config.js"
import { probeRefVideoDurations } from "./ref-video-probe.js"
import { draftAudioMuxForSource, type DraftAudioMux } from "./seedance-draft-audio.js"
import { probeVideoStreamDurationSource } from "../providers/video/ffmpeg-utils.js"

/**
 * Seedance 2.5 Draft → its finalize at 1080p or 4K: which draft a request
 * points at, whether it may be finalized, and what the finalize costs.
 *
 * ONE rule for both places a finalize starts — the `/v1/video-upscale` route
 * (a preHandler, before the credit guard) and the workflow run (node-executor,
 * before input_data is written) — so the same draft costs the same and is
 * refused the same wherever it runs.
 *
 * Every check is FAIL-CLOSED and runs before anything is reserved:
 *  - the draft belongs to the caller (unlike `kieTaskOwnedByAnother`, which is
 *    deliberately fail-open for untracked ids — an untracked id here is refused);
 *  - it was made by a draft-capable model with the draft flag on;
 *  - it completed;
 *  - it was rendered on THIS install (a draft relayed through a connected
 *    nodaro.ai account lives there) and its provider task id was recorded.
 *
 * The price comes from the SOURCE job, never the request: the finalize renders
 * the draft's own length, so the reservation is exact — output seconds from the
 * draft's delivered clip, and for a draft made with a reference video, the
 * draft's own probe of those clips.
 */

export interface SeedanceDraftFinalizePlan {
  readonly ok: true
  readonly sourceJobId: string
  /** The draft's provider task — what the finalize task names. */
  readonly draftTaskId: string
  /** Whole seconds the finalize bills for its output: the draft's take, never above
   *  the output its draft's run reserved (decided 2026-11-12). */
  readonly outputSec: number
  /** The draft's take in whole seconds, when it is past its draft's hold — what the
   *  provider renders and bills for the finished take (`outputSec` is then the hold).
   *  Absent when the take is within the hold. */
  readonly takeSec?: number
  readonly hasRefVideo: boolean
  /** The draft's reservation probe of its reference clips (only when hasRefVideo). */
  readonly refVideoDurationsSec: readonly unknown[]
  /** The id the finalize reserves under (`seedance-2-5-hd:{N}s[-ref]`, `seedance-2-5-hd:{N}s:4k[-ref]` at 4K). */
  readonly creditId: string
  /** The size the finalize renders at when it is not the 1080p default: "4k"
   *  (decided 2026-12-19). Absent = 1080p, as every plan before it. */
  readonly resolution?: Exclude<SeedanceDraftFinalizeSize, "1080p">
  /** The draft's own filter choice: its node turned the filter on, so the finalize keeps it on. */
  readonly nsfwChecker?: boolean
  /** The audio mux the draft got after rendering, re-applied to the finished
   *  render (`seedance-draft-audio.ts`); undefined = none. */
  readonly audioMux?: DraftAudioMux
  /** The stored draft clip (the audio-copy fallback's source). */
  readonly draftVideoUrl?: string
}

export interface SeedanceDraftFinalizeRefusal {
  readonly ok: false
  readonly status: 400 | 403 | 404 | 409 | 422
  readonly code: string
  readonly message: string
}

export type SeedanceDraftFinalizeResolution = SeedanceDraftFinalizePlan | SeedanceDraftFinalizeRefusal

interface DraftJobRow {
  id: string
  user_id: string | null
  status: string | null
  provider_task_id: string | null
  provider_kind: string | null
  created_at?: string
  relay_job_id?: string | null
  parent_job_id?: string | null
  input_data: Record<string, unknown> | null
  output_data: Record<string, unknown> | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const refuse = (
  status: SeedanceDraftFinalizeRefusal["status"],
  code: string,
  message: string,
): SeedanceDraftFinalizeRefusal => ({ ok: false, status, code, message })

const isDraftRow = (row: DraftJobRow): boolean =>
  row.input_data?.draft === true && isSeedanceDraftCapable(row.input_data?.provider as string | undefined)

/**
 * Resolve and validate the draft a finalize request names — by its provider
 * task id (`taskId`, what a workflow edge carries, like the VEO upscalers) or
 * by its job id (`sourceJobId`).
 */
export async function resolveSeedanceDraftFinalize(args: {
  userId: string
  finalizeProvider?: string
  taskId?: string
  sourceJobId?: string
  /**
   * Whether the draft may be a CHILD job (`parent_job_id` set). Only a
   * worker-side handler's own request may (`mayUseChildJobAsSource`); for
   * every other caller a child reads exactly as a draft that does not exist.
   */
  allowChildSource?: boolean
  /**
   * The size asked for (the request's `targetResolution`): a Seedance 2.5
   * finish renders at 4K when it asks for 4K, else at 1080p
   * (`seedanceDraftFinalizeResolutionOf`). A Kling 4.5 Preview draft's finish
   * has one size, and does not read it.
   */
  resolution?: unknown
}): Promise<SeedanceDraftFinalizeResolution> {
  const { userId, taskId, sourceJobId, allowChildSource = false } = args
  const wantsKling = args.finalizeProvider === "kling-4-5-preview-hd"
  if (!taskId && !sourceJobId) {
    return refuse(400, "draft_source_required", wantsKling ? "Pass the Kling 4.5 Preview draft’s taskId or sourceJobId." : "Seedance 2.5 HD finalizes a Seedance 2.5 draft — pass the draft's taskId or sourceJobId.")
  }
  if (sourceJobId && !UUID_RE.test(sourceJobId)) {
    return refuse(404, "draft_not_found", wantsKling ? "No Kling 4.5 Preview draft was found for that id." : "No Seedance draft was found for that id.")
  }

  const query = supabase
    .from("jobs")
    .select("id, created_at, user_id, status, provider_task_id, provider_kind, relay_job_id, parent_job_id, input_data, output_data")
  // A task id can be carried by more than one row (a VEO upscale child stores
  // its parent's id), so read a handful and pick, never `.limit(1)` blindly.
  const { data, error } = sourceJobId
    ? await query.eq("id", sourceJobId).limit(1)
    : await query.eq("provider_task_id", taskId as string).limit(10)
  if (error) throw new Error(`draft lookup failed: ${error.message}`)
  // A child job is no draft of the caller's unless the caller may name one.
  const rows = ((data ?? []) as DraftJobRow[]).filter((r) => allowChildSource || r.parent_job_id == null)

  const own = rows.filter((r) => r.user_id === userId)
  if (own.length === 0) {
    return rows.length > 0
      ? refuse(403, "forbidden", "You do not own the referenced draft.")
      : refuse(404, "draft_not_found", wantsKling ? "No Kling 4.5 Preview draft was found for that id." : "No Seedance draft was found for that id.")
  }

  const drafts = own.filter(isDraftRow)
  if (drafts.length === 0 && args.finalizeProvider === "kling-4-5-preview-hd") {
    return refuse(422, "not_a_draft", "Kling 4.5 Preview HD needs a matching draft. A finished 480p video cannot be finalized.")
  }
  if (drafts.length === 0) {
    const fromDraftModel = own.some((r) => isSeedanceDraftCapable(r.input_data?.provider as string | undefined))
    return fromDraftModel
      ? refuse(422, "not_a_draft", "That Seedance 2.5 video was not made as a draft. Turn on Draft on the Seedance 2.5 node, then finalize the draft you like.")
      : refuse(422, "not_a_seedance_draft", "Seedance 2.5 HD only works on a Seedance 2.5 draft. Use Topaz to upscale any other video.")
  }

  const completed = drafts.find((r) => r.status === "completed")
  if (!completed) {
    return refuse(409, "draft_not_ready", "That draft has not finished successfully, so there is nothing to finalize yet.")
  }

  // A draft relayed to a connected nodaro.ai account was rendered (and lives)
  // there; this install holds no provider task of its own for it.
  if (completed.relay_job_id || completed.provider_kind === "nodaro-cloud") {
    return refuse(
      409,
      "draft_not_finalizable",
      "This draft was rendered through a connected nodaro.ai account, so it can't be finalized on this install.",
    )
  }
  // A draft the alternate route made holds the route's own reference, never a
  // task the default upstream can finalize: it is finalized on the route that
  // made it (`kind: "draft-finalize"`, ee/billing/video-route-admission.ts),
  // and refused where this process's route cannot (an older plugin, none).
  // The standalone orchestrator loads no plugin: its admission asks the API.
  const routeDraft = completed.provider_kind === ALTERNATE_ROUTE_PROVIDER_KIND || completed.provider_task_id?.startsWith(ALTERNATE_ROUTE_REF_PREFIX)
  if (routeDraft && (!alternateRouteTaskRefOf(completed.provider_task_id) || (pluginServicesLoaded() && typeof getPluginServices().alternateRoutes?.prices !== "function"))) {
    return refuse(409, "draft_not_finalizable", ALTERNATE_ROUTE_DRAFT_MESSAGE)
  }
  if (!completed.provider_task_id) {
    return refuse(
      409,
      "draft_not_finalizable",
      "This draft has no provider task recorded, so it can't be finalized. Make a new draft.",
    )
  }

  const kling = completed.input_data?.provider === "kling-4-5-preview"
  if (args.finalizeProvider && kling !== (args.finalizeProvider === "kling-4-5-preview-hd")) {
    return refuse(422, "draft_model_mismatch", "Choose the HD model matching your draft.")
  }
  if (kling) {
    const created = Date.parse(completed.created_at ?? "")
    if (!routeDraft || !Number.isFinite(created) || Date.now() >= created + 7 * 86400000) {
      return refuse(409, "draft_not_finalizable", "A Kling 4.5 Preview draft can be finalized once within seven days on its original route.")
    }
    const outputSec = Number(completed.input_data?.duration ?? 5)
    if (!Number.isInteger(outputSec) || outputSec < 4 || outputSec > 45) return refuse(422, "invalid_media_duration", "Invalid draft length.")
    return {
      ok: true, sourceJobId: completed.id, draftTaskId: completed.provider_task_id,
      outputSec, hasRefVideo: false, refVideoDurationsSec: [],
      creditId: seedanceDraftFinalizeCreditId(outputSec, false, "kling-4-5-preview"),
      ...withAudioMux(completed.input_data ?? {}, completed.output_data ?? {}),
    }
  }

  const takeSec = await draftOutputSeconds(completed)
  if (takeSec === undefined) {
    return refuse(422, "invalid_media_duration", "Couldn't read the draft's length, so the finalize can't be priced. Nothing was charged.")
  }

  const input = completed.input_data ?? {}
  const refUrls = Array.isArray(input.referenceVideoUrls) ? (input.referenceVideoUrls as unknown[]) : []
  const hasRefVideo = refUrls.length > 0
  const refVideoDurationsSec = !hasRefVideo
    ? []
    : Array.isArray(input.refVideoDurationsSec)
      ? (input.refVideoDurationsSec as unknown[])
      : await probeRefVideoDurations({ provider: input.provider as string, referenceVideoUrls: refUrls })
  // Never more output than the draft's run reserved: a take past that hold is billed at it.
  const heldSec = await draftHeldBillableSec(completed)
  const outputSec = heldSec === undefined ? takeSec : Math.min(takeSec, heldSec)
  const resolution = seedanceDraftFinalizeResolutionOf(args.resolution)

  return {
    ok: true,
    sourceJobId: completed.id,
    draftTaskId: completed.provider_task_id,
    outputSec,
    ...(outputSec < takeSec ? { takeSec } : {}),
    hasRefVideo,
    refVideoDurationsSec,
    creditId: seedanceDraftFinalizeCreditId(outputSec, hasRefVideo, undefined, resolution),
    ...(resolution === "4k" ? { resolution } : {}),
    ...(input.nsfwChecker === true ? { nsfwChecker: true } : {}),
    ...withAudioMux(input, completed.output_data ?? {}),
  }
}

function withAudioMux(
  input: Record<string, unknown>,
  output: Record<string, unknown>,
): { audioMux?: DraftAudioMux; draftVideoUrl?: string } {
  const audioMux = draftAudioMuxForSource(input, output)
  if (!audioMux) return {}
  const stored = typeof output.videoUrl === "string" && output.videoUrl ? output.videoUrl : undefined
  return { audioMux, ...(stored ? { draftVideoUrl: stored } : {}) }
}

/** Video-stream length of a clip URL (never the container: an audio track a
 *  mux made longer must not lengthen the take). Read through the probe guard
 *  like every probe of a link (`readProbeSource`). */
export async function videoStreamSeconds(url: string): Promise<number> {
  return probeVideoStreamDurationSource(url)
}

/**
 * The RAW length of a draft's take — what the provider rendered, before any
 * post-process (an audio mux, a voice mux, a smart-loop-cut) — recorded on the
 * draft job as `output_data.draftRenderSec` when it completes. The finalize
 * re-renders exactly that take, so this is what it bills. Undefined for a run
 * that is not a draft, and when the clip cannot be measured (the gate then
 * falls back to the stored clip).
 */
export async function measureSeedanceDraftRenderSec(args: {
  draft: unknown
  provider: string | undefined
  outputUrl: string
}): Promise<number | undefined> {
  if (args.draft !== true || !isSeedanceDraftCapable(args.provider)) return undefined
  try {
    const seconds = await videoStreamSeconds(args.outputUrl)
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
  } catch (err) {
    console.warn("[seedance-draft-finalize] could not measure the raw draft take; the finalize will read the stored clip:", err)
    return undefined
  }
}

/**
 * The output seconds the draft's own run reserved, in the finalize's whole
 * billed seconds — the most its finalize bills for output (decided
 * 2026-11-12): the ONE hold rule its quote and its charge read
 * (`seedanceDraftHeldOutputSec`), computed from what the draft's job recorded
 * — the length it was sent at, its resolved reference task type (none on a
 * draft recorded before drafts could declare one: it ran undeclared), and its
 * reservation's probe of its reference clips.
 *
 * A run sent with no length was reserved at the model's default length, so an
 * absent `duration` reads as that default, as its reservation and its
 * settlement read it. Undefined in an edition without credits (nothing is
 * billed), and when a draft with reference clips records no probe of them (no
 * draft does: the probe was recorded before drafts existed): the take is then
 * billed as it was before the cap, and a warning names the draft. Core shim
 * over the ee rule (dynamic import), like {@link seedanceDraftFinalizeBaseCredits}.
 */
async function draftHeldBillableSec(row: DraftJobRow): Promise<number | undefined> {
  if (!hasCredits()) return undefined
  const input = row.input_data ?? {}
  const hasRefVideo = Array.isArray(input.referenceVideoUrls) && input.referenceVideoUrls.length > 0
  if (hasRefVideo && !Array.isArray(input.refVideoDurationsSec)) {
    console.warn(`[seedance-draft-finalize] draft ${row.id} records no probe of its reference clips, so its hold cannot be read; its finalize bills the take uncapped`)
    return undefined
  }
  const { seedanceDraftHeldOutputSec } = await import("../ee/billing/seedance2-ref-video-credits.js")
  return seedanceDraftFinalizeBillableSec(seedanceDraftHeldOutputSec({
    provider: input.provider as string,
    duration: input.duration,
    referenceTaskType: input.referenceTaskType,
    refVideoDurationsSec: hasRefVideo ? (input.refVideoDurationsSec as unknown[]) : [],
  }))
}

/** The `extraOutputData` entry a completing draft records (empty when unmeasured). */
export function draftRenderOutputData(draftRenderSec: number | undefined): { draftRenderSec?: number } {
  return draftRenderSec !== undefined ? { draftRenderSec } : {}
}

/**
 * The draft's take length in billable whole seconds.
 *
 * Preferred: the raw take recorded at completion (`draftRenderSec`) — exact,
 * whatever post-process the stored clip went through. Fallback for a draft
 * without it: the stored clip's VIDEO stream (an audio mux lengthens the
 * container, not the picture), and never less than a fixed requested
 * duration (a smart-loop-cut shortens the stored clip, not the take).
 */
async function draftOutputSeconds(row: DraftJobRow): Promise<number | undefined> {
  const recorded = row.output_data?.draftRenderSec
  if (typeof recorded === "number" && Number.isFinite(recorded) && recorded > 0) {
    return seedanceDraftFinalizeBillableSec(recorded)
  }
  const url = row.output_data?.videoUrl
  if (typeof url !== "string" || !url) return undefined
  let measured: number
  try {
    measured = await videoStreamSeconds(url)
  } catch (err) {
    console.warn(`[seedance-draft-finalize] could not measure draft ${row.id}:`, err)
    return undefined
  }
  if (!Number.isFinite(measured) || measured <= 0) return undefined
  const input = row.input_data ?? {}
  const requested = typeof input.duration === "number" && !isAutoVideoDuration(input.duration) ? input.duration : 0
  return seedanceDraftFinalizeBillableSec(Math.max(measured, requested))
}

/**
 * BASE credits overriding the seeded row for a finalize whose draft had a
 * reference video (input + output seconds); undefined otherwise — the
 * `seedance-2-5-hd:{N}s[:4k]` row then prices it as is. Its size is read from
 * the id it reserves under (`creditId`), the one record of it. Core shim over
 * the ee helper (dynamic import), so community/business never load billing code.
 */
export async function seedanceDraftFinalizeBaseCredits(
  plan: Pick<SeedanceDraftFinalizePlan, "hasRefVideo" | "outputSec" | "refVideoDurationsSec" | "creditId">,
): Promise<number | undefined> {
  if (!hasCredits() || !plan.hasRefVideo) return undefined
  const { seedanceDraftFinalizeRefBaseCredits } = await import("../ee/billing/seedance2-ref-video-credits.js")
  const resolution = seedanceDraftFinalizeResolutionOfCreditId(plan.creditId)
  return seedanceDraftFinalizeRefBaseCredits({ outputSec: plan.outputSec, refVideoDurationsSec: plan.refVideoDurationsSec, ...(resolution === "4k" ? { resolution } : {}) })
}

/**
 * The seconds a finalize's charge bills — the draft's output seconds, or for a
 * draft made with a reference video input + output (the ee rule) — so the
 * finished render records what the provider bills for them as its provider cost.
 * The route sends them on the queue only (`draftBilledSec`); for a workflow run
 * the worker derives them from the draft's fields the stamp already carries
 * (`draftOutputSec`, `draftHasRefVideo`, `draftRefVideoDurationsSec`), so the
 * job's input_data gains nothing. Undefined in an edition without credits.
 * Core shim over the ee helper (dynamic import), like
 * {@link seedanceDraftFinalizeBaseCredits}.
 */
export async function seedanceDraftFinalizeBilledSec(
  plan: Pick<SeedanceDraftFinalizePlan, "hasRefVideo" | "outputSec" | "refVideoDurationsSec" | "takeSec">,
): Promise<number | undefined> {
  if (!hasCredits()) return undefined
  // The provider renders, and bills, the whole take — even past the hold the charge stops at.
  const outputSec = plan.takeSec ?? plan.outputSec
  if (!plan.hasRefVideo) return outputSec
  const { seedanceDraftFinalizeRefBilledSec } = await import("../ee/billing/seedance2-ref-video-credits.js")
  return seedanceDraftFinalizeRefBilledSec({ outputSec, refVideoDurationsSec: plan.refVideoDurationsSec })
}

/** A count of seconds read off a payload: a finite positive number, else undefined. */
export const positiveSeconds = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined

/**
 * The seconds a QUEUED finalize's charge bills, as the worker reads them off
 * its payload: the route's `draftBilledSec` as sent, else — a workflow run,
 * whose payload carries the stamp's draft fields — derived from those fields
 * by {@link seedanceDraftFinalizeBilledSec}. Undefined when neither is usable
 * (a payload queued before either existed) or in an edition without credits.
 */
export async function seedanceDraftFinalizeQueuedBilledSec(payload: Readonly<Record<string, unknown>>): Promise<number | undefined> {
  const sent = positiveSeconds(payload.draftBilledSec)
  if (sent !== undefined) return sent
  const outputSec = positiveSeconds(payload.draftOutputSec)
  if (outputSec === undefined) return undefined
  const takeSec = positiveSeconds(payload.draftTakeSec)
  return positiveSeconds(await seedanceDraftFinalizeBilledSec({
    hasRefVideo: payload.draftHasRefVideo === true,
    outputSec,
    ...(takeSec !== undefined ? { takeSec } : {}),
    refVideoDurationsSec: Array.isArray(payload.draftRefVideoDurationsSec) ? payload.draftRefVideoDurationsSec : [],
  }))
}

// ── Workflow run (node-executor) ─────────────────────────────────────────────

/** True when a video-upscale payload is a Seedance draft finalize. */
export function isSeedanceDraftFinalizePayload(jobName: string, payload: Record<string, unknown>): boolean {
  return jobName === "video-upscale" && isDraftFinalizeProvider(payload.provider)
}

/** What {@link seedanceDraftFinalizeStamp} returns: the fields to merge into the payload, or the route's refusal. */
export type SeedanceDraftFinalizeStamp =
  | { readonly ok: true; readonly patch: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly refusal: { readonly code: string; readonly message: string } }

/**
 * The workflow run's twin of the route's preHandler: resolves the draft a
 * finalize payload names and returns what the run must send and reserve, as a
 * PATCH for the caller to merge into its payload (never mutated here) —
 * `sourceJobId`, `kieTaskId` (the draft's task), `reservedCreditId`, the
 * reference-video input + output seconds, and the audio mux to re-apply. The
 * caller must merge it BEFORE writing input_data. Returns the route's refusal;
 * an empty patch for every other job.
 */
export async function seedanceDraftFinalizeStamp(
  jobName: string,
  payload: Readonly<Record<string, unknown>>,
  userId: string,
): Promise<SeedanceDraftFinalizeStamp> {
  if (!isSeedanceDraftFinalizePayload(jobName, payload)) return { ok: true, patch: {} }
  const resolved = await resolveSeedanceDraftFinalize({
    userId,
    finalizeProvider: typeof payload.provider === "string" ? payload.provider : undefined,
    taskId: typeof payload.kieTaskId === "string" ? payload.kieTaskId : undefined,
    sourceJobId: typeof payload.sourceJobId === "string" ? payload.sourceJobId : undefined,
    resolution: seedanceFinalizeAskedResolution(payload),
  })
  if (!resolved.ok) return { ok: false, refusal: { code: resolved.code, message: resolved.message } }
  return {
    ok: true,
    patch: {
      sourceJobId: resolved.sourceJobId,
      kieTaskId: resolved.draftTaskId,
      reservedCreditId: resolved.creditId,
      draftOutputSec: resolved.outputSec,
      // Only a take past its draft's hold: the provider renders, and bills, all of it.
      ...(resolved.takeSec !== undefined ? { draftTakeSec: resolved.takeSec } : {}),
      draftHasRefVideo: resolved.hasRefVideo,
      draftRefVideoDurationsSec: resolved.refVideoDurationsSec,
      ...(resolved.nsfwChecker ? { draftNsfwChecker: true } : {}),
      ...(resolved.audioMux ? { draftAudioMux: resolved.audioMux } : {}),
      ...(resolved.draftVideoUrl ? { draftVideoUrl: resolved.draftVideoUrl } : {}),
    },
  }
}

/** The id a stamped finalize payload reserves; undefined for any other job. */
export function seedanceDraftFinalizeReserveId(jobName: string, payload: Record<string, unknown>): string | undefined {
  return isSeedanceDraftFinalizePayload(jobName, payload) && typeof payload.reservedCreditId === "string"
    ? payload.reservedCreditId
    : undefined
}

/** BASE credits a stamped reference-video finalize reserves (before markup); undefined otherwise. */
export async function seedanceDraftFinalizeStampedBaseCredits(
  jobName: string,
  payload: Record<string, unknown>,
): Promise<number | undefined> {
  if (!isSeedanceDraftFinalizePayload(jobName, payload) || payload.draftHasRefVideo !== true) return undefined
  return seedanceDraftFinalizeBaseCredits({
    hasRefVideo: true,
    outputSec: Number(payload.draftOutputSec),
    refVideoDurationsSec: Array.isArray(payload.draftRefVideoDurationsSec) ? payload.draftRefVideoDurationsSec : [],
    creditId: typeof payload.reservedCreditId === "string" ? payload.reservedCreditId : "",
  })
}

/**
 * The size a finalize request asks for: its `targetResolution` when it names
 * the Seedance 2.5 finish (a Kling 4.5 Preview finish has one size). Read by
 * the route and the workflow run alike, before the draft is resolved.
 */
export function seedanceFinalizeAskedResolution(body: Readonly<Record<string, unknown>>): unknown {
  return body.provider === SEEDANCE_DRAFT_FINALIZE_PROVIDER ? body.targetResolution : undefined
}

/**
 * The size a queued finalize renders at (decided 2026-12-19): the size of the
 * id it was held under (`reservedCreditId`, a workflow run's stamp), else the
 * `targetResolution` the route queued for it — the route queues "4k" only
 * for a finish it held at 4K. Every finalize queued before the 4K finish
 * names neither and renders at 1080p, as it was held.
 */
export function seedanceDraftFinalizeQueuedResolution(payload: Readonly<Record<string, unknown>>): SeedanceDraftFinalizeSize {
  if (payload.provider !== SEEDANCE_DRAFT_FINALIZE_PROVIDER) return "1080p"
  if (typeof payload.reservedCreditId === "string") return seedanceDraftFinalizeResolutionOfCreditId(payload.reservedCreditId)
  return seedanceDraftFinalizeResolutionOf(payload.targetResolution)
}
