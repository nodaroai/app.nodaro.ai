/**
 * THE ONE JOB ENVELOPE (audit 2026-09-06 fix #2 — A-5 / A-12).
 *
 * Two readers, two shapes: `get_job` returned the raw row as text with the
 * per-type output keys (`imageUrl` / `videoUrl` / `audioUrl` …), `get_asset`
 * a normalised object with an outputSchema — and every verb pointed the
 * agent at the weaker one. `jobView` is the single normalisation both readers
 * (and `wait_for_job`) declare and emit as `structuredContent`; the text
 * envelopes stay what they were for existing clients.
 */
import { z } from "zod"
import { model3dOutputOf } from "@nodaro/shared/media"
import { DIRECTION_KEYS, getRegisteredSubjectKeys } from "@nodaro/prompts/prompt-builder"
import { jobOutputShown, redactPrivateJobData, redactPrivateJobOutput } from "../../public-job-data.js"
import { withOwnerOnlyOutputFields, type JobReader } from "../../job-owner-output.js"
import { jobRowProviderWords } from "../../provider-words.js"
import { providerDetailsHidden } from "../../provider-details.js"
import { withoutProviderNames } from "../../provider-names.js"
import { failureGuidance } from "./_job-error.js"
import { statedName } from "../deployment-name.js"
import { isPreviewRender } from "../../preview-render.js"

/** The public asset URL of a job's output — whichever per-type key it used. */
export function resolveOutputUrl(out: Record<string, unknown> | null | undefined): string | null {
  if (!out) return null
  return (
    (out.imageUrl as string | undefined) ??
    (out.videoUrl as string | undefined) ??
    (out.audioUrl as string | undefined) ??
    // A 3D model result: its download (the model file, else the ZIP package of a format that is several files).
    model3dOutputOf(out)?.downloadUrl ??
    (out.outputUrl as string | undefined) ??
    (out.url as string | undefined) ??
    null
  )
}

/** image / video / audio / model3d (a 3D model file) by the output key present; null for text, component and empty outputs. */
export function assetKindOf(out: Record<string, unknown> | null | undefined): "image" | "video" | "audio" | "model3d" | null {
  if (!out) return null
  return out.imageUrl ? "image" : out.videoUrl ? "video" : out.audioUrl ? "audio" : model3dOutputOf(out) ? "model3d" : null
}

/** A file size as people read it. */
function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/**
 * A 3D model result in words (decided 2026-12-27): the file's name, its
 * format and size, and that it is a file to download — a chat shows no
 * picture of it. A format that is several files (OBJ, FBX, USD) is one ZIP
 * package. Undefined for every output that is not a 3D model.
 */
export function model3dFileWords(out: Record<string, unknown> | null | undefined): string | undefined {
  const model = model3dOutputOf(out)
  if (!model) return undefined
  const facts = [model.format.toUpperCase(), ...(model.bytes !== undefined ? [fileSize(model.bytes)] : [])].join(", ")
  return model.isArchive
    ? `3D model: ${model.fileName} (${facts}), a ZIP package holding the ${model.format.toUpperCase()} model with its material and texture files. outputUrl is its download link: give it to the user as a file to download; it has no picture to show.`
    : `3D model: ${model.fileName} (${facts}). outputUrl is its download link: give it to the user as a file to download; it has no picture to show.`
}

/**
 * The output's pixel size, when the job recorded one: every image job completed
 * since the size was stamped (`lib/job-output-dimensions.ts`), and the lanes
 * that always wrote their own (image / video overlay, video mask, mask
 * composite). `{}` when it has none — never half a size.
 */
export function outputSizeOf(out: Record<string, unknown> | null | undefined): { width?: number; height?: number } {
  const width = out?.width
  const height = out?.height
  const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0
  return whole(width) && whole(height) ? { width, height } : {}
}

/**
 * The words for a completed job whose output covers only part of its source (decided 2026-11-27): a Video Remake
 * clip made in parts whose later part failed, delivered from its start up to that part, with
 * `output_data.partial = { deliveredSec, sourceSec, parts: { delivered, planned }, reason, message }`. Built from the
 * numbers (never the stored sentence), so an agent never reports such a result as the whole clip. Undefined when the
 * output carries no readable record (every other job).
 */
export function partialDeliveryGuidance(out: Record<string, unknown> | null | undefined): string | undefined {
  const partial = out?.partial
  if (!partial || typeof partial !== "object" || Array.isArray(partial)) return undefined
  const { deliveredSec, sourceSec, parts } = partial as { deliveredSec?: unknown; sourceSec?: unknown; parts?: unknown }
  const seconds = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0
  if (!seconds(deliveredSec) || !seconds(sourceSec) || deliveredSec >= sourceSec) return undefined
  const s = (n: number): string => `${Math.round(n * 10) / 10} s`
  const { delivered, planned } = (parts && typeof parts === "object" ? parts : {}) as { delivered?: unknown; planned?: unknown }
  const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0
  const counted = whole(delivered) && whole(planned) && delivered < planned ? ` (${delivered} of its ${planned} parts)` : ""
  return (
    `Partial result: this video is only the first ${s(deliveredSec)} of the ${s(sourceSec)} clip${counted}; the rest could not be made and is not in it. ` +
    "Tell the user it is not the whole clip; do not present it as complete."
  )
}

/**
 * The words for a completed job whose result came back unchanged (decided 2026-11-30): Video Remake's copy guard
 * found the engine's take was the clip it was sent, so the asked change is not in it. The engine marks it
 * `output_data.unchanged` (`{ message }`, or `true`), read as the trend pages read it. Fixed words, never the stored
 * sentence; the sentence for the person stays in `outputData.unchanged.message`. Undefined for every other job.
 */
export function unchangedResultGuidance(out: Record<string, unknown> | null | undefined): string | undefined {
  const mark = out?.unchanged
  if (mark !== true && (!mark || typeof mark !== "object" || Array.isArray(mark))) return undefined
  return (
    "Unchanged result: the asked change could not be made in this video, so it is not the edit that was asked for. " +
    "Tell the user so (outputData.unchanged.message is the sentence for them) and do not present it as the edit; a new run with another photo or prompt may work."
  )
}

/** Everything a completed job's output says that an agent must pass on in words (a partial clip, an unchanged result, a 3D model file). */
export function completedJobGuidance(out: Record<string, unknown> | null | undefined): string | undefined {
  const words = [partialDeliveryGuidance(out), unchangedResultGuidance(out), model3dFileWords(out)].filter((w): w is string => w !== undefined)
  return words.length > 0 ? words.join(" ") : undefined
}

export const HELD_JOB_GUIDANCE =
  "This job finished generating but its output is held for human review and is " +
  "deliberately withheld. Do NOT re-run it — a duplicate would be held too, and " +
  "charged again. Poll `get_job` later: the output appears when the review approves " +
  "it, or the job becomes `failed` with a policy reason if it is rejected."

/**
 * The job-input keys the envelope echoes back (F12): enough to verify what the
 * model was actually sent — `prompt` is the RENDERED prompt after any
 * server-side fold, `userPrompt` the caller's own words — and nothing else.
 * An ALLOWLIST, never a denylist: `input_data` is the whole request body, and
 * it carries internal ids (workflow / node / idempotency / attach-to-entity)
 * that are not the agent's business. Add a key only when it is the caller's
 * own creative input or a public media url.
 */
export const JOB_INPUT_VIEW_KEYS = [
  "type",
  "prompt",
  "userPrompt",
  "negativePrompt",
  "direction",
  "subject",
  "provider",
  "model",
  "duration",
  "resolution",
  "aspectRatio",
  "imageUrl",
  "endFrameUrl",
  "referenceImageUrls",
  "referenceVideoUrls",
  "referenceAudioUrls",
  // The documents a Generate Text call read (PDF links).
  "referenceFileUrls",
  // Identity inputs (portrait URLs + descriptions) — the caller's own creative
  // input, the same standing as the reference lists above.
  "characterReferences",
] as const

/**
 * The allowlist holds ONE LEVEL DOWN too. `direction` and `subject` are records,
 * and the routes' own schemas keep them to catalog ids — but `input_data` is also
 * written by the orchestrator, plugins and apps, which can store any key there.
 * So each is re-read against its catalog's key set (`DIRECTION_KEYS`; the
 * pack-aware `getRegisteredSubjectKeys()`), and only id-shaped values survive:
 * a string, an array of strings, or — `subject.customAge` — a number.
 */
function catalogRecord(value: unknown, keys: ReadonlyArray<string>): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const src = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const v = src[key]
    if (
      typeof v === "string" ||
      typeof v === "number" ||
      (Array.isArray(v) && v.every((x) => typeof x === "string"))
    ) {
      out[key] = v
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * The allowlisted keys a deployment that hides its provider details
 * (lib/provider-details.ts) leaves out of the view: a field named `provider`
 * says nothing there, whatever it holds (some model ids carry a provider's
 * name in them). `model` stays: it names the model the caller asked for.
 */
const PROVIDER_INPUT_VIEW_KEYS: ReadonlySet<string> = new Set(["provider"])

/** The allowlisted subset of a job's `input_data`; null when there is none to show. */
export function jobInputView(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null
  const src = redactPrivateJobData(input as Record<string, unknown>)
  const view: Record<string, unknown> = {}
  const keys = providerDetailsHidden() ? JOB_INPUT_VIEW_KEYS.filter((key) => !PROVIDER_INPUT_VIEW_KEYS.has(key)) : JOB_INPUT_VIEW_KEYS
  for (const key of keys) {
    const value =
      key === "direction" ? catalogRecord(src[key], DIRECTION_KEYS)
      : key === "subject" ? catalogRecord(src[key], getRegisteredSubjectKeys())
      : src[key]
    if (value !== undefined && value !== null) view[key] = value
  }
  return Object.keys(view).length > 0 ? view : null
}

export const JOB_VIEW_SCHEMA = {
  jobId: z.string(),
  /** pending | queued | processing | completed | failed | cancelled | pending_review — plus `timeout` / `aborted` from wait_for_job. */
  status: z.string(),
  progress: z.number().nullable().optional(),
  jobType: z.string().nullable().optional(),
  assetKind: z.string().nullable().optional(),
  outputUrl: z.string().nullable().optional(),
  /** The output's pixel size, when the job recorded it (`outputSizeOf`): whole
   *  numbers, declared `number` like `progress` / `credits` — `.int()` would put
   *  two safe-integer bounds per field on every tools/list. */
  width: z.number().optional(),
  height: z.number().optional(),
  outputData: z.record(z.string(), z.unknown()).nullable().optional(),
  /** A Preview render (Apply EDL at proxy quality). */
  preview: z.boolean().optional(),
  /** Safe subset of the job's input: prompt (rendered), userPrompt (source), direction, frames, provider, duration… */
  input: z.record(z.string(), z.unknown()).nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  /** The provider's own words for the failure, links cut to their host and secrets removed; null when it had none. Display only — read `retryable` and `guidance`, never these words. */
  errorDetail: z.string().nullable().optional(),
  /** On failed/cancelled/pending_review: false means the same request will fail (or be held) again — change the input, do not re-run. */
  retryable: z.boolean().optional(),
  guidance: z.string().optional(),
  suggestedProvider: z.string().optional(),
  /** Credits HELD when the job was accepted; never changes. */
  credits: z.number().nullable().optional(),
  /** Credits actually charged once the hold settled, the run's steps (child jobs) included (can be below `creditsHeld`). 0 when the run's own hold was refunded, plus any settled steps (a refunded Video Remake run some of whose steps settled reads 165). null while the job's own hold is open (even with steps settled), with no reservation in the run, or when its steps could not be read (unknown). */
  creditsCharged: z.number().nullable().optional(),
  /** The run's hold: the job's own plus its steps'. */
  creditsHeld: z.number().nullable().optional(),
  /** What went back from `creditsHeld` once every hold in the run settled; null until then. */
  creditsReleased: z.number().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  startedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
}

export type JobView = z.infer<z.ZodObject<typeof JOB_VIEW_SCHEMA>>

export interface JobRowLike {
  id: string
  /** The job's owner (`jobs.user_id`), where the read selected it: it alone reads the owner-only output fields. */
  user_id?: string | null
  status?: string | null
  progress?: number | null
  job_type?: string | null
  output_data?: Record<string, unknown> | null
  input_data?: Record<string, unknown> | null
  error_message?: string | null
  /** The provider's own words (`jobs.error_detail`, redacted at the write). */
  error_detail?: string | null
  error_hint?: unknown
  credits?: number | null
  /** The run's settled charge (lib/job-credit-status.ts); absent when the caller did not look it up. */
  credits_charged?: number | null
  /** The run's hold, its steps' included. */
  credits_held?: number | null
  /** What went back once every hold in the run settled. */
  credits_released?: number | null
  created_at?: string | null
  started_at?: string | null
  completed_at?: string | null
}

/**
 * Normalise a jobs row (public columns) into the envelope. Private remux bases are redacted. With `reader` (a read of
 * the reader's own job), the job's owner also reads its owner-only output fields (lib/job-owner-output.ts).
 */
export function jobView(row: JobRowLike, reader?: JobReader): JobView {
  const status = row.status ?? "pending"
  // The failure it records without the provider's names where the deployment
  // hides them (jobOutputShown); the same output otherwise.
  const redacted = row.output_data ? jobOutputShown(redactPrivateJobOutput(row.output_data as Record<string, unknown>)) : null
  const out = redacted && reader ? withOwnerOnlyOutputFields(redacted, row.output_data, row.user_id, reader) : redacted
  const view: JobView = {
    jobId: row.id,
    status,
    progress: row.progress ?? null,
    jobType: row.job_type ?? null,
    assetKind: assetKindOf(out),
    outputUrl: resolveOutputUrl(out),
    ...outputSizeOf(out),
    outputData: out,
    input: jobInputView(row.input_data),
    // The platform's words about the failure, in the deployment's own name (deployment-name.ts),
    // and without the provider's names where the deployment hides them (lib/provider-names.ts).
    errorMessage: row.error_message == null ? null : withoutProviderNames(statedName(row.error_message)),
    // The provider's words as an MCP reader (never an admin one) may read them:
    // null where the deployment keeps them for its admins (lib/provider-words.ts).
    errorDetail: jobRowProviderWords(row, false).error_detail ?? null,
    credits: row.credits ?? null,
    creditsCharged: row.credits_charged ?? null,
    ...(row.credits_held !== undefined ? { creditsHeld: row.credits_held } : {}),
    ...(row.credits_released !== undefined ? { creditsReleased: row.credits_released } : {}),
    createdAt: row.created_at ?? null,
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
  }
  if (isPreviewRender(row.job_type, out?.quality)) view.preview = true
  if (status === "failed" || status === "cancelled") {
    const g = failureGuidance({ error_message: row.error_message ?? null, error_hint: row.error_hint, input_data: row.input_data })
    view.retryable = g.retryable
    // A policy's reason is quoted in it: the same names rule as the message.
    view.guidance = withoutProviderNames(statedName(g.guidance))
    if (g.suggestedProvider) view.suggestedProvider = g.suggestedProvider
  } else if (status === "pending_review") {
    view.retryable = false
    view.guidance = HELD_JOB_GUIDANCE
  } else if (status === "completed") {
    const words = completedJobGuidance(out)
    if (words) view.guidance = words
  }
  return view
}
