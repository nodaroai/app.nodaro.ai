import { sunoMidiProblem } from "@nodaro/shared/models"
/**
 * Suno on KIE's market lane (`POST /api/v1/jobs/createTask` +
 * `GET /api/v1/jobs/recordInfo`), for the abilities only that lane
 * documents (decided 2026-11-17; Add Vocals and Add Instrumental 2026-11-23):
 *
 *   - Suno Speech        — `ai-music-api/speech`;
 *   - Cover by id        — `ai-music-api/upload-and-cover-audio` with
 *                          `task_id` + `audio_id` (a track made here) in place
 *                          of the uploaded file;
 *   - a stem to WAV      — `ai-music-api/convert-to-wav-format` with a
 *                          separation's `task_id` and the stem's id;
 *   - Add Vocals         — `ai-music-api/add-vocals` with the song's file
 *                          (`upload_url`) and the person's direction;
 *   - Add Instrumental   — `ai-music-api/add-instrumental`, likewise
 *                          (bodies: `suno-add-track.ts`);
 *   - Song Mashup        — `ai-music-api/mashup` with the two songs' files
 *                          and the lyrics to sing (body: `suno-mashup.ts`,
 *                          decided 2026-12-05);
 *   - Remove FX          — `ai-music-api/remove-fx` with one audio file
 *                          (`audio_url`), or a track of a finished task by
 *                          `task_id` + `audio_id`: two dry files back
 *                          (decided 2026-12-27).
 *
 * Every other Suno call keeps its own endpoint and body in `suno-client.ts`,
 * byte for byte: a cover of an uploaded file, a WAV of a generated track.
 *
 * Each body here is an allow-list built from the saved schema, never a spread.
 * Where the music tracks of a finished task sit is documented as
 * `data.response.data[]` (`audio_url`, `stream_audio_url`, `image_url`, `id`,
 * `duration`); the poll also reads the shapes the other Suno endpoints use, so
 * a first real run that answers differently still delivers (to be checked on
 * staging).
 */

import { sunoSpeechProviderInput, type SunoSpeechRun } from "@nodaro/render-rules"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { KieError, createKieTask, createSanitizedError, createUpstreamFailureError, pollKieTask, retryOnProviderTaskTimeout } from "./client.js"
import { SOUND_ONLY_SEND } from "./content-check-fields.js"
import { kieTaskCreditsConsumed } from "./image-cost.js"
import { KIE_CREDIT_USD } from "./models.js"
import { sunoCoverByIdInput, type SunoCoverByIdParams } from "./suno-cover-by-id.js"
import {
  SUNO_ADD_INSTRUMENTAL_MARKET_MODEL,
  SUNO_ADD_VOCALS_MARKET_MODEL,
  sunoAddInstrumentalInput,
  sunoAddVocalsInput,
  type SunoAddTrackRun,
} from "./suno-add-track.js"
import { SUNO_MASHUP_MARKET_MODEL, sunoMashupInput, type SunoMashupRun } from "./suno-mashup.js"
import {
  SUNO_MAX_POLL_ATTEMPTS,
  pollSunoEndpoint,
  sunoTrackTextsOf,
  type SunoConvertWavResult,
  type SunoTaskResult,
  type SunoTrack,
} from "./suno-client.js"

export const SUNO_SPEECH_MODEL = "ai-music-api/speech"

/**
 * What KIE charges for one Suno Speech request (both takes): 12 KIE credits
 * (its price list, read 2026-11-17), recorded as the job's provider cost.
 */
export const SUNO_SPEECH_KIE_CREDITS = 12
export const SUNO_SPEECH_PROVIDER_COST_USD = SUNO_SPEECH_KIE_CREDITS * KIE_CREDIT_USD
export const SUNO_COVER_MARKET_MODEL = "ai-music-api/upload-and-cover-audio"
export const SUNO_WAV_MARKET_MODEL = "ai-music-api/convert-to-wav-format"

export { sunoCoverByIdInput, type SunoCoverByIdParams } from "./suno-cover-by-id.js"

// The poll budget of a market Suno task is the bound the shared Suno poll loop
// runs to (`SUNO_MAX_POLL_ATTEMPTS`, read where it is used: `pollSunoEndpoint`
// loops to it, and the timeout message and the WAV poll name the same number).

// =============================================================================
// RESULT
// =============================================================================

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined
}

/** A `resultJson` that arrives as a JSON string or as an object. */
function parsedResultJson(v: unknown): Record<string, unknown> | undefined {
  if (typeof v === "string") {
    try {
      return asRecord(JSON.parse(v))
    } catch {
      return undefined
    }
  }
  return asRecord(v)
}

/** The first array of track entries a finished task record carries, in the documented place first. */
function trackEntriesOf(data: Record<string, unknown> | undefined): readonly unknown[] {
  const response = asRecord(data?.response)
  const result = parsedResultJson(data?.resultJson)
  const object = asRecord(result?.resultObject)
  const candidates = [response?.data, response?.sunoData, object?.data, result?.data, result?.sunoData]
  for (const c of candidates) if (Array.isArray(c) && c.length > 0) return c
  return []
}

/**
 * The tracks of a finished market Suno task record (`data` of recordInfo), the
 * shape every Suno music result uses: a track with no downloadable audio is
 * dropped (`stream_audio_url` is a stream, never stored).
 */
export function sunoMarketTracksOf(data: Record<string, unknown> | undefined): SunoTrack[] {
  return trackEntriesOf(data).flatMap((entry) => {
    const t = asRecord(entry)
    const audioUrl = str(t?.audio_url) ?? str(t?.audioUrl)
    if (!t || !audioUrl) return []
    const duration = t.duration
    return [{
      id: str(t.id) ?? "",
      audioUrl,
      ...(str(t.title) ? { title: str(t.title) } : {}),
      ...(typeof duration === "number" && Number.isFinite(duration) ? { duration } : {}),
      ...(str(t.image_url) ?? str(t.imageUrl) ? { imageUrl: str(t.image_url) ?? str(t.imageUrl) } : {}),
      ...sunoTrackTextsOf(t),
    }]
  })
}

/**
 * Poll a market Suno task to its tracks. `success` with no track is a failure,
 * never an empty success; `fail` is the provider's terminal failure (refunded).
 * A record still `waiting` / `queuing` / `generating` keeps polling.
 */
export async function pollSunoMarketTracks(taskId: string, label: string): Promise<SunoTaskResult> {
  return pollSunoEndpoint<SunoTaskResult>(taskId, {
    path: "/api/v1/jobs/recordInfo",
    warnPrefix: `${label} poll attempt`,
    timeoutMessage: `Suno ${label} task timed out after ${SUNO_MAX_POLL_ATTEMPTS} polls`,
    timeoutLabel: label,
    onSuccess: (parsed) => {
      const data = asRecord(parsed.data)
      const state = typeof data?.state === "string" ? data.state : undefined
      if (state === "fail") {
        const failMsg = str(data?.failMsg) ?? "Unknown error"
        const failCode = str(data?.failCode) ?? "no_code"
        const taskCode = typeof data?.failCode === "number" || typeof data?.failCode === "string" ? data.failCode : undefined
        throw createUpstreamFailureError(`Suno ${label} task failed: [${failCode}] ${failMsg}`, label, { taskCode })
      }
      if (state !== "success") return undefined
      const tracks = sunoMarketTracksOf(data)
      if (tracks.length === 0) {
        throw createSanitizedError(`Suno ${label} task succeeded but no tracks returned: ${JSON.stringify(parsed).slice(0, 500)}`, label)
      }
      return { taskId, tracks }
    },
  })
}

// =============================================================================
// SUNO SPEECH
// =============================================================================

/** Create a Suno Speech task for a run and poll it to its takes (two per run). */
export async function sunoSpeech(run: SunoSpeechRun, reconcileOpts?: ReconcileOpts): Promise<SunoTaskResult> {
  return retryOnProviderTaskTimeout("Suno speech", async () => {
    const { taskId } = await createKieTask(SUNO_SPEECH_MODEL, sunoSpeechProviderInput(run), SOUND_ONLY_SEND, {
      modelKey: reconcileOpts?.modelKey ?? null,
      dimensions: reconcileOpts?.dimensions,
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[Suno]")
    return pollSunoMarketTracks(taskId, "Speech generation")
  })
}

// =============================================================================
// COVER BY ID
// =============================================================================

/**
 * KIE definitely refused to CREATE a cover by id: it answered the request with
 * a client error (HTTP 4xx) or with an error code in its body — a track it no
 * longer keeps, ids it does not accept. No task was made, so the run may still
 * cover the file on the upload lane.
 */
export class SunoCoverByIdRefusedError extends Error {
  constructor(readonly refusal: KieError) {
    super(refusal.message, { cause: refusal })
    this.name = "SunoCoverByIdRefusedError"
  }
}

/** The body cannot say what the file lane would (`sunoCoverByIdInput` answered none): nothing was sent. */
export class SunoCoverByIdInexpressibleError extends Error {
  constructor() {
    super("This cover's prompt cannot be sent with a cover by id")
    this.name = "SunoCoverByIdInexpressibleError"
  }
}

/**
 * Whether a failed create is a DEFINITE refusal — one after which no task can
 * exist — read off what `createKieTask` records about KIE's answer
 * (`KieError.internalDetails`): an HTTP 4xx, or a body that carries an error
 * code. Everything else may have made a task and is never one: a gateway 5xx,
 * a 2xx whose body is not JSON, a 200 with no task id, a lost connection.
 */
export function isDefiniteCreateRefusal(err: unknown): err is KieError {
  if (!(err instanceof KieError)) return false
  const http = /createTask failed: (\d{3}) - /.exec(err.internalDetails)
  if (http) return http[1]!.startsWith("4")
  return /createTask error \(code -?\d+\): /.test(err.internalDetails)
}

/**
 * Cover a track made here by its ids (no re-upload) and poll to its takes.
 * Throws `SunoCoverByIdRefusedError` only when KIE definitely refused the
 * create (`isDefiniteCreateRefusal`), before any task exists. A create that
 * may have made a task (a 5xx, an unreadable answer, a lost connection) and a
 * task that fails later are thrown as they are: the job fails and is refunded.
 * The one second task is the resubmit after the provider timed the first out
 * on its side (`retryOnProviderTaskTimeout`); a refused create on THAT attempt
 * is thrown as the plain refusal, never `SunoCoverByIdRefusedError`, so the
 * caller does not then also cover the file (and resubmit that) on top of it.
 */
export async function sunoCoverById(p: SunoCoverByIdParams, reconcileOpts?: ReconcileOpts): Promise<SunoTaskResult> {
  const input = sunoCoverByIdInput(p)
  if (!input) throw new SunoCoverByIdInexpressibleError()
  let attempt = 0
  return retryOnProviderTaskTimeout("Suno cover by id", async () => {
    attempt++
    let taskId: string
    try {
      ;({ taskId } = await createKieTask(SUNO_COVER_MARKET_MODEL, input, SOUND_ONLY_SEND, {
        modelKey: reconcileOpts?.modelKey ?? null,
        dimensions: reconcileOpts?.dimensions,
      }))
    } catch (err) {
      if (attempt === 1 && isDefiniteCreateRefusal(err)) throw new SunoCoverByIdRefusedError(err)
      throw err
    }
    await fireOnTaskCreated(reconcileOpts, taskId, "[Suno]")
    return pollSunoMarketTracks(taskId, "Music generation")
  })
}

// =============================================================================
// A STEM TO WAV
// =============================================================================

/**
 * Convert one stem of a Suno separation to WAV: the separation's task id and
 * the stem's own id (`origin_data[].id`). The WAV is `resultJson.resultUrls[0]`.
 */
export async function sunoConvertWavStem(
  p: { readonly taskId: string; readonly audioId: string },
  reconcileOpts?: ReconcileOpts,
): Promise<SunoConvertWavResult> {
  return retryOnProviderTaskTimeout("Suno stem WAV convert", async () => {
    const { taskId } = await createKieTask(SUNO_WAV_MARKET_MODEL, { task_id: p.taskId, audio_id: p.audioId }, SOUND_ONLY_SEND, {
      modelKey: reconcileOpts?.modelKey ?? null,
      dimensions: reconcileOpts?.dimensions,
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[Suno]")
    const { resultJson } = await pollKieTask(taskId, SUNO_MAX_POLL_ATTEMPTS)
    const audioUrl = resultJson.resultUrls?.[0] ?? resultJson.audioUrl
    if (!audioUrl) throw createSanitizedError("Suno WAV conversion returned no file", "WAV conversion")
    return { taskId, audioUrl }
  })
}

// =============================================================================
// ADD VOCALS / ADD INSTRUMENTAL
// =============================================================================

/** One music task on this lane: create it, save its id, poll it to its tracks. */
async function runSunoMarketMusic(
  label: string,
  marketModel: string,
  input: Record<string, unknown>,
  reconcileOpts: ReconcileOpts | undefined,
): Promise<SunoTaskResult> {
  return retryOnProviderTaskTimeout(`Suno ${label.toLowerCase()}`, async () => {
    const { taskId } = await createKieTask(marketModel, input, SOUND_ONLY_SEND, {
      modelKey: reconcileOpts?.modelKey ?? null,
      dimensions: reconcileOpts?.dimensions,
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[Suno]")
    return pollSunoMarketTracks(taskId, label)
  })
}

export function sunoMidiInput(run: {
  midiUrl: string; model?: string; prompt: string; instrumental?: boolean; style?: string
  lyrics?: string; negativeStyle?: string; customMode?: boolean; maxMode?: boolean
}): Record<string, unknown> {
  const problem = sunoMidiProblem(run)
  if (problem || !run.midiUrl) throw new Error(problem ?? "A MIDI reference is required.")
  return {
    custom_mode: false, instrumental: run.instrumental ?? false, model: run.model,
    midi_urls: [run.midiUrl],
    ...(run.prompt ? { prompt: run.prompt } : {}),
    ...(run.style ? { style: run.style } : {}),
    ...(run.lyrics ? { lyrics: run.lyrics } : {}),
    ...(run.negativeStyle ? { negative_tags: run.negativeStyle } : {}),
  }
}

export function sunoMidi(run: Parameters<typeof sunoMidiInput>[0], opts?: ReconcileOpts): Promise<SunoTaskResult> {
  return runSunoMarketMusic("MIDI", "ai-music-api/generate", sunoMidiInput(run), opts)
}

/** Sing over a song: the song's file, the style, and the lyrics or direction when given. */
export async function sunoAddVocals(run: SunoAddTrackRun, reconcileOpts?: ReconcileOpts): Promise<SunoTaskResult> {
  return runSunoMarketMusic("Add vocals", SUNO_ADD_VOCALS_MARKET_MODEL, sunoAddVocalsInput(run), reconcileOpts)
}

/** Play under a vocal: the song's file and the style (sent as `tags`). */
export async function sunoAddInstrumental(run: SunoAddTrackRun, reconcileOpts?: ReconcileOpts): Promise<SunoTaskResult> {
  return runSunoMarketMusic("Add instrumental", SUNO_ADD_INSTRUMENTAL_MARKET_MODEL, sunoAddInstrumentalInput(run), reconcileOpts)
}

// =============================================================================
// SONG MASHUP
// =============================================================================

/** Mix two songs into one: their files, the style, the title, and the lyrics to sing (none: no singing). */
export async function sunoMashup(run: SunoMashupRun, reconcileOpts?: ReconcileOpts): Promise<SunoTaskResult> {
  return runSunoMarketMusic("Mashup", SUNO_MASHUP_MARKET_MODEL, sunoMashupInput(run), reconcileOpts)
}

/**
 * What KIE charges for one mashup request (both takes): 12 KIE credits, the
 * figure every test run on 2026-12-05 reported (`creditsConsumed`), with or
 * without lyrics.
 */
export const SUNO_MASHUP_KIE_CREDITS = 12
export const SUNO_MASHUP_PROVIDER_COST_USD = SUNO_MASHUP_KIE_CREDITS * KIE_CREDIT_USD

// =============================================================================
// REMOVE FX
// =============================================================================

/** The market model that returns one audio track dry: reverb, delay and other effects removed (decided 2026-12-27). */
export const SUNO_REMOVE_FX_MODEL = "ai-music-api/remove-fx"

/**
 * What KIE charges for one Remove FX request (both dry files): 12 KIE credits
 * (its price list, read 2026-12-27). Recorded as the job's provider cost when
 * the task's own record states no consumed-credits figure.
 */
export const SUNO_REMOVE_FX_KIE_CREDITS = 12
export const SUNO_REMOVE_FX_PROVIDER_COST_USD = SUNO_REMOVE_FX_KIE_CREDITS * KIE_CREDIT_USD

/** What a Remove FX run cleans: any reachable audio file, or a track of a finished music task by its ids. */
export type SunoRemoveFxSource =
  | { readonly audioUrl: string; readonly taskId?: never; readonly audioId?: never }
  | { readonly taskId: string; readonly audioId: string; readonly audioUrl?: never }

/** One dry file of a finished Remove FX task, as the provider names it. */
export interface SunoRemoveFxFile {
  readonly url: string
  /** The file's own id (`origin_data[].id`), when the result lists it. */
  readonly id?: string
  /** Its length in seconds (`origin_data[].duration`), when the result lists it. */
  readonly duration?: number
}

export interface SunoRemoveFxResult {
  readonly taskId: string
  /** The dry files, in the provider's order (two per request, as documented). */
  readonly files: readonly SunoRemoveFxFile[]
  /** What the task consumed, in the provider's credits, from its own record. */
  readonly kieCredits?: number
  readonly providerMs?: number
}

/**
 * The `input` of a Remove FX create: `audio_url` alone, or `task_id` +
 * `audio_id`, exactly as documented. An allow-list: an audio file wins over
 * ids beside it, and no other field of the source is ever sent.
 */
export function sunoRemoveFxInput(source: SunoRemoveFxSource): Record<string, unknown> {
  const audioUrl = str(source.audioUrl)
  if (audioUrl) return { audio_url: audioUrl }
  return { task_id: source.taskId, audio_id: source.audioId }
}

/** A literal space in a result address, percent-encoded; every other character passes through as sent. */
const withoutSpaces = (url: string): string => url.replace(/ /g, "%20")

/**
 * The dry files in a finished task's `resultJson`: `resultUrls`, each with the
 * id and the length `resultObject.origin_data` lists for the same address;
 * when `resultUrls` is absent, `origin_data`'s own addresses. The same address
 * is one file.
 */
export function sunoRemoveFxFilesOf(resultJson: unknown): SunoRemoveFxFile[] {
  const result = parsedResultJson(resultJson)
  const origin = asRecord(result?.resultObject)?.origin_data
  const entries = (Array.isArray(origin) ? origin : []).flatMap((entry) => {
    const e = asRecord(entry)
    const url = str(e?.audio_url)
    return e && url ? [{ url: withoutSpaces(url), id: str(e.id), duration: e.duration }] : []
  })
  const listed = Array.isArray(result?.resultUrls) ? result.resultUrls.flatMap((u) => (str(u) ? [withoutSpaces(str(u)!)] : [])) : []
  const urls = [...new Set(listed.length > 0 ? listed : entries.map((e) => e.url))]
  return urls.map((url) => {
    const entry = entries.find((e) => e.url === url)
    return {
      url,
      ...(entry?.id ? { id: entry.id } : {}),
      ...(typeof entry?.duration === "number" && Number.isFinite(entry.duration) ? { duration: entry.duration } : {}),
    }
  })
}

/** A finished Remove FX task as its delivery reads it. `success` with no file is a failure, never an empty success. */
export function sunoRemoveFxResultOf(task: { readonly taskId: string; readonly resultJson: unknown; readonly kieCredits?: number; readonly providerMs?: number }): SunoRemoveFxResult {
  const files = sunoRemoveFxFilesOf(task.resultJson)
  if (files.length === 0) throw createSanitizedError("Remove FX returned no audio", "Remove FX")
  return {
    taskId: task.taskId,
    files,
    ...(task.kieCredits !== undefined ? { kieCredits: task.kieCredits } : {}),
    ...(task.providerMs !== undefined ? { providerMs: task.providerMs } : {}),
  }
}

/**
 * Create a Remove FX task and poll it to its dry files. The poll reads the
 * task record's `data.state` (`pollKieTask`): `fail` ends the run at once with
 * the provider's `failCode` and `failMsg` (a failed task is not charged by the
 * provider, and the job is refunded); `success` carries the files; any other
 * state keeps polling.
 */
export async function sunoRemoveFx(source: SunoRemoveFxSource, reconcileOpts?: ReconcileOpts): Promise<SunoRemoveFxResult> {
  const input = sunoRemoveFxInput(source)
  return retryOnProviderTaskTimeout("Remove FX", async () => {
    const { taskId } = await createKieTask(SUNO_REMOVE_FX_MODEL, input, SOUND_ONLY_SEND, {
      modelKey: reconcileOpts?.modelKey ?? null,
      dimensions: reconcileOpts?.dimensions,
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[Suno]")
    const { resultJson, providerMs, rawRecordInfo } = await pollKieTask(taskId, SUNO_MAX_POLL_ATTEMPTS)
    return sunoRemoveFxResultOf({ taskId, resultJson, kieCredits: kieTaskCreditsConsumed(rawRecordInfo), providerMs })
  })
}
