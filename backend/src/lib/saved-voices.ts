/**
 * Saving a designed voice (decided 2026-12-01).
 *
 * A Voice Design run answers an audio sample and a PREVIEW id at the speech
 * provider, which no speech or voice changer call accepts until the preview is
 * saved. Saving turns the preview into a voice and records it in the account's
 * custom-voice list (`voice_clones`), where the voice pickers, the voice lock,
 * text to speech and the voice changer already read it.
 *
 * ONE function is the whole way in, so no door can be walked around:
 *   1. the deployment's switch (SAVED_VOICES_ENABLED);
 *   2. the deployment's deny of Voice Design for this user: a save is the last
 *      step of a Voice Design run, and is refused where the run itself is;
 *   3. the voice lock: nobody can vouch for a designed voice's gender, so under
 *      a lock a saved voice could never be used and is not created;
 *   4. the account's plan: where the deployment bills, saving is kept for
 *      accounts with a subscription (decided 2026-12-01, narrowed to
 *      subscriptions on 2026-12-02), and any other account is told so;
 *   5. the job: the caller's own, a completed Voice Design run with a preview.
 *      The save is addressed by JOB, never by a preview id or a description the
 *      caller sends: the description that reaches the provider is the one the
 *      run was designed from, which the deployment's prompt policy already
 *      passed (`routes/voice-design.ts`), and a preview that is not the
 *      caller's own can never be saved;
 *   6. the account's limit of kept voices (SAVED_VOICES_PER_USER), its
 *      allowance of saves in any 30 days (SAVED_VOICES_SAVES_PER_30_DAYS) and
 *      the deployment's own ceiling (SAVED_VOICES_TOTAL_MAX), all asked BEFORE
 *      the provider is (`reserve_designed_voice_save`, migration 896).
 *
 * Every saved voice takes one voice slot of the provider account all of a
 * deployment's users share, and every save spends one of that account's voice
 * additions for the billing period, which a delete does not give back. So:
 *  - a save is recorded before the provider is asked, and the record is taken
 *    back only when the provider made nothing;
 *  - a voice the provider made is never left behind: when its row cannot be
 *    written it is removed again, unless a row names it, and one that could not
 *    be removed (or may exist without this process knowing its id) is reported
 *    to the operators.
 * The row itself is written by `save_designed_voice`, where the limit, the
 * already-saved check and the insert are one step.
 *
 * With the switch off this file reads and writes nothing of migration 896: the
 * code ships to an environment before the migration reaches its database.
 */
import { supabase } from "./supabase.js"
import {
  config,
  savedVoicesEnabled,
  savedVoicesPerUser,
  savedVoiceSavesPerPeriod,
  savedVoicesTotalMax,
  SAVED_VOICES_PERIOD_DAYS,
} from "./config.js"
import { isNodeDeniedForUser } from "./availability-viewer.js"
import { VOICE_NOT_AVAILABLE_CODE, voiceLockActive } from "./voice-policy.js"
import { billingSurface, getBillingProvider } from "./billing-provider.js"
import { TRASHED_JOB_COLUMN } from "./public-job-data.js"
import { insertAppReport } from "./app-reports.js"
import {
  createVoiceFromPreview,
  deleteProviderVoice,
  providerVoiceExists,
  VoiceAlreadySavedError,
  VoicePreviewBusyError,
  VoicePreviewGoneError,
  VoiceSaveFailedError,
  VoiceStoreFullError,
} from "../providers/elevenlabs/voice-from-preview.js"

/** The node a designed voice comes from: where the deployment withholds it, a save is withheld too. */
const VOICE_DESIGN_NODE = "voice-design"

/**
 * The plans a billing authority reports for an account with no subscription
 * (`resolveEffectiveTier`): "free" for one that never paid, "payg" for one that
 * only bought credits. Saving is kept for subscriptions, so both are refused.
 */
const NO_SUBSCRIPTION_PLANS: ReadonlySet<string> = new Set(["free", "payg"])

/** The name a voice is kept under: one line, at most this many characters. */
export const SAVED_VOICE_NAME_MAX = 100

/** The columns of a custom-voice row every deployment's database has. */
const VOICE_CLONE_BASE_COLUMNS =
  "id, user_id, name, description, elevenlabs_voice_id, sample_audio_url, preview_url, gender, accent, created_at, updated_at"

/**
 * The columns of a custom-voice row the API answers from. `source` and
 * `source_job_id` arrive with migration 896 and are read only where saving is
 * switched on: until then every row is a clone, and the list keeps working on a
 * database the migration has not reached.
 */
export function voiceCloneColumns(): string {
  return savedVoicesEnabled() ? `${VOICE_CLONE_BASE_COLUMNS}, source, source_job_id` : VOICE_CLONE_BASE_COLUMNS
}

/** What a custom voice is: cloned from a recording (before cloning was retired), or a saved Voice Design result. */
export type VoiceSource = "clone" | "design"

export interface VoiceCloneRow {
  id: string
  user_id: string
  name: string
  description: string | null
  elevenlabs_voice_id: string
  sample_audio_url: string | null
  preview_url: string | null
  gender: string | null
  accent: string | null
  source?: VoiceSource | null
  source_job_id?: string | null
  created_at: string
  updated_at: string
}

/** A custom-voice row as the API answers it (`GET /v1/voice-clones`, the save's own answer). */
export function toVoiceClone(row: VoiceCloneRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    elevenlabsVoiceId: row.elevenlabs_voice_id,
    sampleAudioUrl: row.sample_audio_url,
    previewUrl: row.preview_url,
    gender: row.gender,
    accent: row.accent,
    source: (row.source === "design" ? "design" : "clone") as VoiceSource,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export interface SaveRefusal {
  readonly ok: false
  readonly status: number
  readonly code: string
  readonly message: string
}

export type SaveDesignedVoiceOutcome =
  | { readonly ok: true; readonly created: boolean; readonly voice: VoiceCloneRow }
  | SaveRefusal

const refuse = (status: number, code: string, message: string): SaveRefusal => ({ ok: false, status, code, message })

const limitReached = (limit: number): SaveRefusal =>
  refuse(
    409,
    "limit_reached",
    limit > 0
      ? `You can keep at most ${limit} saved designed voice${limit === 1 ? "" : "s"}. Delete one you no longer use, then save this one.`
      : "Saving a designed voice is not available on this account.",
  )

const NO_ROOM = refuse(503, "saved_voices_full", "There is no room for another saved voice on this deployment right now. Nothing was saved. Try again later.")

/** The switch, the deny, the lock and the provider key: what a deployment decides for everyone, before any read. */
export async function savedVoicesDeploymentRefusal(userId: string): Promise<SaveRefusal | undefined> {
  if (!savedVoicesEnabled()) {
    return refuse(503, "feature_disabled", "Saving a designed voice is not switched on for this deployment.")
  }
  if (await isNodeDeniedForUser(VOICE_DESIGN_NODE, userId)) {
    return refuse(403, "node_not_available", "Voice Design is not available on this deployment, so a designed voice cannot be saved.")
  }
  if (voiceLockActive()) {
    return refuse(400, VOICE_NOT_AVAILABLE_CODE, "This deployment restricts which voices can be used, so a designed voice cannot be saved here.")
  }
  if (!config.ELEVENLABS_API_KEY) {
    return refuse(503, "feature_disabled", "Saving a designed voice is not available on this deployment: no speech provider key is configured.")
  }
  return undefined
}

/**
 * The account's plan. Where a billing authority tells accounts apart, saving
 * is kept for accounts with a subscription: a free account, and one that only
 * bought credits, are told to subscribe. A plan that cannot be read is taken
 * for neither. Where nothing bills, or one account pays for the whole
 * deployment, no account lacks one and nothing is refused.
 */
export async function savedVoicesPlanRefusal(userId: string): Promise<SaveRefusal | undefined> {
  const surface = billingSurface()
  if (!surface.canAccount || surface.deploymentPayer) return undefined
  const plan = await getBillingProvider()
    .account(userId)
    .then((account) => account?.plan)
    .catch(() => undefined)
  if (!plan) {
    return refuse(503, "plan_unavailable", "Your plan could not be checked just now, so the voice was not saved. Try again in a minute.")
  }
  if (NO_SUBSCRIPTION_PLANS.has(plan)) {
    return refuse(403, "paid_plan_required", "Saving a designed voice needs a subscription. Subscribe to a plan, then save the voice.")
  }
  return undefined
}

/** Every door a deployment or a plan closes, in order. Undefined when the save may go on. */
export async function savedVoicesRefusal(userId: string): Promise<SaveRefusal | undefined> {
  return (await savedVoicesDeploymentRefusal(userId)) ?? (await savedVoicesPlanRefusal(userId))
}

/** Whether any row of the list names this provider voice, the row `exceptRowId` aside. Throws when the list cannot be read. */
export async function providerVoiceIsRecorded(providerVoiceId: string, exceptRowId?: string): Promise<boolean> {
  const { data, error } = await supabase.from("voice_clones").select("id").eq("elevenlabs_voice_id", providerVoiceId).limit(2)
  if (error) throw new Error(`saved voices: the voice list could not be read: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).some((row) => row.id !== exceptRowId)
}

/**
 * Remove a provider voice whose row was not written. One that a row names is
 * left alone; one that could not be removed, or whose rows could not be read,
 * is reported with its id.
 */
async function removeUnrecordedVoice(providerVoiceId: string, userId: string, jobId: string, why: string): Promise<void> {
  const recorded = await providerVoiceIsRecorded(providerVoiceId).catch(() => undefined)
  if (recorded === true) return
  if (recorded === false && (await deleteProviderVoice(providerVoiceId))) return
  await insertAppReport({
    node: "saved-voices",
    kind: "orphaned-provider-voice",
    severity: "error",
    title: "A voice created at the speech provider could not be removed after its save did not complete",
    payload: { providerVoiceId, jobId, why },
    userId,
  })
}

/** Take back the record of a save the provider made nothing for, so it does not count against the account. */
async function releaseSave(reservation: string, userId: string): Promise<void> {
  const { error } = await supabase.from("designed_voice_saves").delete().eq("id", reservation).eq("user_id", userId)
  // eslint-disable-next-line no-console
  if (error) console.warn(`[saved-voices] a save that made nothing could not be taken back: ${error.message}`)
}

interface DesignJob {
  readonly generatedVoiceId: string
  readonly description: string | undefined
  readonly sampleAudioUrl: string
}

/** The caller's own completed Voice Design run, or why it cannot be saved. */
async function readDesignJob(userId: string, jobId: string): Promise<DesignJob | SaveRefusal> {
  const { data: job, error } = await supabase
    .from("jobs")
    .select("id, status, input_data, output_data")
    .eq("id", jobId)
    .eq("user_id", userId)
    .is(TRASHED_JOB_COLUMN, null)
    .maybeSingle()
  if (error) throw new Error(`saved voices: the job could not be read: ${error.message}`)
  const row = job as {
    status?: string | null
    input_data?: Record<string, unknown> | null
    output_data?: Record<string, unknown> | null
  } | null
  if (!row) return refuse(404, "job_not_found", "No Voice Design run with this id was found on your account.")
  if (row.input_data?.type !== VOICE_DESIGN_NODE) {
    return refuse(400, "not_a_voice_design_job", "This job is not a Voice Design run. Pass the id of a completed Voice Design job.")
  }
  if (row.status !== "completed") {
    return refuse(409, "job_not_completed", `This Voice Design run has not completed (status: ${row.status ?? "unknown"}). Save it once it has.`)
  }
  // A completed run carries both: the preview to save, and the sample every
  // saved voice is listed with.
  const generatedVoiceId = row.output_data?.generatedVoiceId
  const sampleAudioUrl = row.output_data?.audioUrl
  if (typeof generatedVoiceId !== "string" || generatedVoiceId.length === 0 || typeof sampleAudioUrl !== "string" || sampleAudioUrl.length === 0) {
    return refuse(409, "preview_missing", "This Voice Design run has no voice preview to save. Run Voice Design again and save the new result.")
  }
  const designedFrom = row.input_data?.voiceDescription
  return {
    generatedVoiceId,
    description: typeof designedFrom === "string" && designedFrom.trim().length > 0 ? designedFrom.trim() : undefined,
    sampleAudioUrl,
  }
}

type Reserved =
  | { readonly kind: "reserved"; readonly reservation: string }
  | { readonly kind: "existing"; readonly voice: VoiceCloneRow }
  | { readonly kind: "refused"; readonly refusal: SaveRefusal }

/** Ask whether the account may save this job now, and record the save that is let through. */
async function reserveSave(userId: string, jobId: string, limit: number): Promise<Reserved> {
  const periodLimit = savedVoiceSavesPerPeriod()
  const { data, error } = await supabase.rpc("reserve_designed_voice_save", {
    p_user_id: userId,
    p_job_id: jobId,
    p_limit: limit,
    p_period_limit: periodLimit,
    p_period_days: SAVED_VOICES_PERIOD_DAYS,
    p_total_limit: savedVoicesTotalMax(),
  })
  const answer = data as { outcome?: string; voice?: VoiceCloneRow; reservation?: string; next_at?: string } | null
  if (error || !answer) throw new Error(`saved voices: the save could not be reserved: ${error?.message ?? "the reserve answered nothing"}`)
  if (answer.outcome === "reserved" && answer.reservation) return { kind: "reserved", reservation: answer.reservation }
  if (answer.outcome === "existing" && answer.voice) return { kind: "existing", voice: answer.voice }
  if (answer.outcome === "limit_reached") return { kind: "refused", refusal: limitReached(limit) }
  if (answer.outcome === "period_limit_reached") {
    const nextDay = typeof answer.next_at === "string" ? answer.next_at.slice(0, 10) : undefined
    return {
      kind: "refused",
      refusal: refuse(
        409,
        "monthly_limit_reached",
        `An account can save a designed voice ${periodLimit} time${periodLimit === 1 ? "" : "s"} in any ${SAVED_VOICES_PERIOD_DAYS} days, and this one has. ` +
          `Deleting a saved voice does not give a save back.${nextDay ? ` You can save again from ${nextDay}.` : ""}`,
      ),
    }
  }
  if (answer.outcome === "deployment_full") {
    // eslint-disable-next-line no-console
    console.warn("[saved-voices] the deployment's own ceiling of saved voices is reached (SAVED_VOICES_TOTAL_MAX)")
    return { kind: "refused", refusal: NO_ROOM }
  }
  throw new Error(`saved voices: the reserve answered an outcome this code does not know: ${String(answer.outcome)}`)
}

type Made =
  | { readonly ok: true; readonly voiceId: string; readonly previewUrl: string | null }
  | { readonly ok: false; readonly refusal: SaveRefusal }

/**
 * Have the provider turn the preview into a voice. A refusal that made nothing
 * takes the record of the save back; one after which the voice may exist keeps
 * it and tells the operators.
 */
async function makeProviderVoice(
  job: DesignJob,
  name: string,
  ctx: { readonly userId: string; readonly jobId: string; readonly reservation: string },
): Promise<Made> {
  try {
    const voice = await createVoiceFromPreview({ generatedVoiceId: job.generatedVoiceId, name, description: job.description ?? name })
    return { ok: true, voiceId: voice.voiceId, previewUrl: voice.previewUrl }
  } catch (err) {
    const internalDetails = (err as { internalDetails?: unknown } | null)?.internalDetails
    const detail = typeof internalDetails === "string" ? internalDetails : err instanceof Error ? err.message : String(err)
    if (err instanceof VoiceSaveFailedError && err.voiceMayExist) {
      // eslint-disable-next-line no-console
      console.error(`[saved-voices] the save of job ${ctx.jobId} did not answer; the voice may exist at the provider: ${detail}`)
      await insertAppReport({
        node: "saved-voices",
        kind: "possibly-unrecorded-provider-voice",
        severity: "error",
        title: "A save did not answer: the speech provider may hold a voice that no row names",
        payload: { jobId: ctx.jobId, name, detail },
        userId: ctx.userId,
      })
      return { ok: false, refusal: refuse(502, "provider_error", "The voice could not be saved right now. Try again in a moment.") }
    }
    // Every other refusal made nothing at the provider: the save is not spent.
    await releaseSave(ctx.reservation, ctx.userId)
    if (err instanceof VoiceAlreadySavedError) {
      // An earlier save of this job made the voice and did not get to record
      // it. A saved voice keeps its preview's id: when the account holds a
      // voice by that id, it is the one, and nothing new was added.
      if ((await providerVoiceExists(job.generatedVoiceId)) === true) return { ok: true, voiceId: job.generatedVoiceId, previewUrl: null }
      // eslint-disable-next-line no-console
      console.error(`[saved-voices] the provider says the preview of job ${ctx.jobId} is already a voice, and holds none by its id`)
      return { ok: false, refusal: refuse(502, "provider_error", "The voice could not be saved right now. Nothing was saved. Try again in a moment.") }
    }
    if (err instanceof VoicePreviewGoneError) {
      return { ok: false, refusal: refuse(410, "preview_expired", "This voice preview is no longer available. Run Voice Design again and save the new result.") }
    }
    if (err instanceof VoicePreviewBusyError) {
      return { ok: false, refusal: refuse(409, "preview_not_ready", "The voice preview is still being prepared. Try again in a moment.") }
    }
    if (err instanceof VoiceStoreFullError) {
      // The account every user shares is out of room: only an operator can fix it.
      // eslint-disable-next-line no-console
      console.error(`[saved-voices] the speech provider account has no room for another voice: ${detail}`)
      await insertAppReport({
        node: "saved-voices",
        kind: "provider-voice-store-full",
        severity: "error",
        title: "The speech provider account has no room for another saved voice",
        payload: { jobId: ctx.jobId, detail },
        userId: ctx.userId,
      })
      return { ok: false, refusal: NO_ROOM }
    }
    // eslint-disable-next-line no-console
    console.error(`[saved-voices] the speech provider did not save the voice of job ${ctx.jobId}: ${detail}`)
    return { ok: false, refusal: refuse(502, "provider_error", "The voice could not be saved right now. Nothing was saved. Try again in a moment.") }
  }
}

/**
 * Save the result of the caller's own Voice Design run `jobId` under `name`.
 * A refusal is an answer (`ok: false`, with the status, code and sentence to
 * send); a failed read or write of the database throws.
 */
export async function saveDesignedVoice(input: {
  readonly userId: string
  readonly jobId: string
  readonly name: string
}): Promise<SaveDesignedVoiceOutcome> {
  const { userId, jobId } = input
  const name = input.name.trim()

  const closed = await savedVoicesRefusal(userId)
  if (closed) return closed

  const job = await readDesignJob(userId, jobId)
  if ("ok" in job) return job

  const limit = savedVoicesPerUser()
  const reserved = await reserveSave(userId, jobId, limit)
  if (reserved.kind === "existing") return { ok: true, created: false, voice: reserved.voice }
  if (reserved.kind === "refused") return reserved.refusal

  const made = await makeProviderVoice(job, name, { userId, jobId, reservation: reserved.reservation })
  if (!made.ok) return made.refusal

  const { data: answer, error: writeError } = await supabase.rpc("save_designed_voice", {
    p_user_id: userId,
    p_job_id: jobId,
    p_name: name,
    p_description: job.description ?? name,
    p_voice_id: made.voiceId,
    p_sample_audio_url: job.sampleAudioUrl,
    p_preview_url: made.previewUrl,
    p_limit: limit,
  })
  const written = answer as { outcome?: string; voice?: VoiceCloneRow } | null
  if (writeError || !written || (written.outcome !== "limit_reached" && !written.voice)) {
    await removeUnrecordedVoice(made.voiceId, userId, jobId, "the row could not be written")
    throw new Error(`saved voices: the voice could not be recorded: ${writeError?.message ?? "the write answered nothing"}`)
  }
  if (written.outcome === "created") return { ok: true, created: true, voice: written.voice! }

  // Another request got there first: the job is already saved, or the limit is
  // reached. The voice this request holds is one too many at the provider,
  // unless it is the very voice the saved row names (`removeUnrecordedVoice`
  // leaves a voice that a row names alone).
  await removeUnrecordedVoice(made.voiceId, userId, jobId, written.outcome ?? "unknown outcome")
  if (written.outcome === "existing") return { ok: true, created: false, voice: written.voice! }
  return limitReached(limit)
}
