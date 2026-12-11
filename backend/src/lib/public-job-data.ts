import { isServerOnlyOutputKey, withoutServerOnlyKeys } from "./job-output-visibility.js"
import { jobRowProviderWords, jobRowWithoutProviderNames } from "./provider-words.js"
import { failureTextShown } from "./failure-text-shown.js"
import { providerMetaShown } from "./provider-meta-shown.js"

/**
 * Remove server-only fields from arbitrary job JSON before it crosses a public
 * API boundary. `unscoredUrl` is the private remux base used by Recast audio
 * replacement; it must never reach browsers, SDK consumers, MCP clients, or
 * even the admin UI.
 *
 * It also drops a job's server-only keys — the top-level `__` keys of its
 * `output_data` (plugins' resume checkpoints) and of its `input_data` (hidden
 * inputs such as a trend run's source clip and prompt parts); see
 * lib/job-output-visibility.ts — from every `output_data` and `input_data` it
 * meets in the value, so a whole row, a list of rows or an envelope around
 * them is covered. Only those objects' own top-level keys go; a `__` key
 * nested deeper stays. A bare `output_data` (not under that key) goes through
 * `redactPrivateJobOutput` instead.
 *
 * Supabase JSONB values are acyclic plain JSON, but this helper deliberately
 * handles shared/cyclic objects as well so a malformed mock or future adapter
 * cannot turn redaction into an infinite recursion. The input is never mutated.
 */
export function redactPrivateJobData<T>(value: T): T {
  return redact(value, new WeakMap<object, unknown>()) as T
}

/**
 * The redaction for a job's `output_data` read on its own (not inside a row):
 * its server-only top-level `__` keys dropped, then `redactPrivateJobData`.
 */
export function redactPrivateJobOutput<T>(output: T): T {
  return redactPrivateJobData(withoutServerOnlyKeys(output))
}

/**
 * A webhook event body already recorded (`webhook_deliveries.payload`: what a
 * retry sends again and what the endpoint's delivery log shows), its job's
 * `input_data` and `output_data` without their server-only top-level keys. A
 * body is recorded from a job read that had already dropped them, so only one
 * recorded before a key joined the rule (Video Remake's reference audio keys,
 * lib/job-output-visibility.ts) carries any. Where the deployment hides its
 * provider details, its output's notices name no provider either, and its
 * task is `providerTaskId` alone ({@link jobOutputShown}), as a fresh body's
 * are. The same text, byte for byte, whenever there is nothing to change (no
 * job, no such key, no name in a notice, no key that names the provider, or
 * a body that is not an event).
 */
export function redactRecordedJobEvent(body: string): string {
  let event: unknown
  try {
    event = JSON.parse(body)
  } catch {
    return body
  }
  if (!isPlainRecord(event) || !isPlainRecord(event.data) || !isPlainRecord(event.data.job)) return body
  const job = event.data.job
  const carries = (["input_data", "output_data"] as const).some((key) => isPlainRecord(job[key]) && Object.keys(job[key]).some(isServerOnlyOutputKey))
  const redacted = carries ? redactPrivateJobData(job) : job
  const output = jobOutputShown(redacted.output_data)
  if (!carries && output === redacted.output_data) return body
  const shown = output === redacted.output_data ? redacted : { ...redacted, output_data: output }
  return JSON.stringify({ ...event, data: { ...event.data, job: shown } })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The `input_data` keys a NON-ADMIN never reads on a job: the orchestrator's
 * bookkeeping (`userId`, `jobId`, `usageLogId`, `force_private` — it stores the
 * full worker payload), the model fields — `provider` (the model id on
 * character/entity jobs) and `resolvedModel` (the model the job ran) — and a
 * video upscale's run plan. Admins
 * read them for forensics, so they keep them.
 */
const NON_ADMIN_HIDDEN_INPUT_KEYS = [
  "userId", "jobId", "usageLogId", "force_private", "provider", "resolvedModel",
  // A video upscale's run plan (lib/topaz-rhea-plan.ts `RheaRunFields`): the
  // ratio sent, the seconds billed, the planned frame and the tier its cost is
  // recorded at — bookkeeping the owner has no use for.
  "upscaleRatio", "upscaleBilledSec", "upscaleFrameWidth", "upscaleFrameHeight", "upscaleRateTier",
] as const

/**
 * A job's `input_data` as a non-admin reads it: a copy without
 * `NON_ADMIN_HIDDEN_INPUT_KEYS`. The one list for every owner-facing read of a
 * job's input (`sanitizeJobForPublic`, a standalone job's `triggerData` on the
 * execution reads). Anything that is not a plain object passes through
 * unchanged; the input is never mutated.
 */
export function nonAdminJobInputData<T>(inputData: T): T {
  if (inputData === null || typeof inputData !== "object" || Array.isArray(inputData)) return inputData
  const cleaned: Record<string, unknown> = { ...(inputData as Record<string, unknown>) }
  for (const key of NON_ADMIN_HIDDEN_INPUT_KEYS) delete cleaned[key]
  return cleaned as T
}

// ── child jobs and trend runs: what a NON-ADMIN job read leaves out ─────────

/**
 * The column that makes a job a CHILD: a step a worker-side handler ran for
 * its parent (`tk.http.workerRequest`). A child's `input_data` is what the
 * handler sent on the user's behalf — for Cast Swap, the engine's own prompt
 * wording and a silent copy of the source clip — and the parent's
 * `output_data` names it, so its owner can learn its id. A child is shown only
 * through its parent: the lists leave it out (`applyJobListFilters`), and every
 * read of a job BY ID answers a non-admin `query.is(CHILD_JOB_COLUMN, null)`,
 * so a child reads exactly as a job that does not exist. Admins keep reading
 * children. Workers and server-side waits read the raw row and are untouched.
 */
export const CHILD_JOB_COLUMN = "parent_job_id"

/**
 * How many levels of child jobs any walk down `parent_job_id` follows. A
 * worker-side handler nests its steps one or two deep (Cast Swap); this bounds
 * a bad loop. Shared by the run's charge (lib/job-run-steps.ts) and the trend
 * run delete (ee/lib/trends/run-delete.ts).
 */
export const MAX_CHILD_JOB_DEPTH = 5

/**
 * The column that puts a job in the Trash (migration 561): `DELETE
 * /v1/jobs/:id` stamps it, `POST /v1/jobs/:id/restore` clears it, and 30 days
 * on the purge deletes the job for good (lib/job-trash-purge.ts). A job in the
 * Trash reads, for EVERY caller and every user-facing read — lists, a read by
 * id, status polls, the gallery, session feeds, MCP tools — exactly as a job
 * that does not exist: `query.is(TRASHED_JOB_COLUMN, null)`. Only the Trash
 * itself (`GET /v1/trash`) and its restore / delete-for-good routes read one.
 * Totals of work done and credits spent keep counting it until the purge.
 * `lib/__tests__/job-trash-reads.test.ts` holds every jobs read to it.
 */
export const TRASHED_JOB_COLUMN = "deleted_at"

/** What a non-admin reads in place of a trend run's failure text. */
export const TREND_RUN_FAILURE_MESSAGE = "This run didn't finish."

/**
 * The select fragment a job read adds when it does not read `input_data`
 * itself (the lean status reads), so `maskTrendRunError` can tell a trend run.
 * The alias is removed by `maskTrendRunError` for every caller.
 */
export const TREND_RUN_MARKER_SELECT = "trend_run_marker:input_data->trend"
const TREND_RUN_MARKER = "trend_run_marker"

function isTrendRun(row: Record<string, unknown>): boolean {
  if (row[TREND_RUN_MARKER] != null) return true
  const input = row.input_data
  return !!input && typeof input === "object" && !Array.isArray(input) && (input as Record<string, unknown>).trend != null
}

/**
 * A job row as a job read returns it: the trend-run marker (if selected)
 * removed, and — for a NON-ADMIN — a trend run's `error_message` replaced with
 * `TREND_RUN_FAILURE_MESSAGE` and its `error_detail` (the provider's own
 * words, which the owner of any other job reads) dropped to null. A trend
 * run's failure can quote any part of its hidden input (the source clip, a
 * role name, the trend prompt), whole or in pieces, so no filter over either
 * text is safe. `error_hint` stays: it is the user-safe channel. A row with no
 * failure text keeps its nulls. Admins author the hidden data and read the
 * real text. Never mutates the row.
 *
 * Every job read applies this, so it is also where a job row passes the
 * deployment's provider-words setting (`jobRowProviderWords`,
 * lib/provider-words.ts): where a deployment keeps a failed job's provider
 * words for its admins, a non-admin reads `error_detail` null on every job.
 * Without that setting the row is returned exactly as before.
 *
 * And where the deployment hides its provider details (lib/provider-details.ts),
 * every reader, admins included, reads the row's failure text without the
 * provider's names (`jobRowWithoutProviderNames`), and its `output_data` as
 * `jobOutputShown` serves it: its sentences without them, its task as
 * `providerTaskId` alone. Off, the row is returned exactly as before.
 */
export function maskTrendRunError<T extends object>(row: T, isAdmin: boolean): T {
  const rec = jobRowProviderWords(row, isAdmin) as unknown as Record<string, unknown>
  const masks = !isAdmin && isTrendRun(rec) && (rec.error_message != null || rec.error_detail != null)
  if (!(TREND_RUN_MARKER in rec) && !masks) return jobRowWithoutProviderNames(withOutputShown(rec)) as unknown as T
  const { [TREND_RUN_MARKER]: _marker, ...rest } = rec
  if (masks) {
    if (rest.error_message != null) rest.error_message = TREND_RUN_FAILURE_MESSAGE
    if (rest.error_detail != null) rest.error_detail = null
  }
  return jobRowWithoutProviderNames(withOutputShown(rest)) as unknown as T
}

/**
 * The key under which a job's `output_data` records its failure for its
 * reader: the sentence (or `{ code, message }`) a synchronous route writes
 * beside the row's `error_message`.
 */
const OUTPUT_FAILURE_KEY = "error"

/**
 * The keys under which a job's `output_data` tells its reader, in the
 * `message` of an object, what became of a result that is not the whole one
 * asked for: a result cut short (`partial`: `{ deliveredSec, sourceSec,
 * parts, reason, message }`) and one that came back as it went in
 * (`unchanged`: `{ message }`, or `true`).
 */
const OUTPUT_NOTICE_KEYS = ["partial", "unchanged"] as const

/**
 * A job's `output_data` as a job answer serves it. Where the deployment hides
 * its provider details (lib/provider-details.ts), the sentences it carries for
 * its reader read without the provider's names, as the row's `error_message`
 * does (lib/failure-text-shown.ts): the failure it records (`error`: a
 * sentence, or an error object's message and details, its code kept) and the
 * notices beside a result (`partial`, `unchanged`: their `message`, and any
 * field of theirs named like a sentence; a reason, a count, a length kept).
 * And no key names the provider (lib/provider-meta-shown.ts): the task a
 * caller hands back to continue a result is served as `providerTaskId` alone
 * (MCP clients pass it as `task_id`; the editor reads it for Extend Video,
 * Video Upscale and the other tools that continue a result), filled from the
 * stored `kieTaskId` when the output has only that, and `fallbackUsed` (one
 * provider's backup-model flag) is left out. Nothing else is read: a result
 * (a model's text, a caption, a transcript, a link, a number) is served as it
 * was made. The same value otherwise, and whenever there is nothing to change.
 *
 * For an output as its reader reads it: every job read (through
 * `maskTrendRunError`), a shared result, a recorded webhook body, and an MCP
 * tool that answers its client with a job's output. The shared waiter
 * (lib/mcp/tools/_wait-for-job.ts) does not apply it: it hands its callers the
 * stored output, and each tool that answers a client with the job it waited
 * for applies it there. Never for a read that hands a run the stored output (a
 * plugin's raw job read, a checkpoint), which reads the stored words and keys.
 */
export function jobOutputShown<T>(output: T): T {
  return providerMetaShown(jobOutputWordsShown(output))
}

/**
 * Only the sentences of {@link jobOutputShown}: the failure it records and the
 * notices beside a result, without the provider's names where the deployment
 * hides them. No key is renamed or left out, so a reader that hands what it
 * reads to code (a plugin's read of its own jobs, `readJobsOwnedBy`) finds
 * every result and task where it was stored. The same value otherwise.
 */
export function jobOutputWordsShown<T>(output: T): T {
  if (!isPlainRecord(output)) return output
  const changed = [OUTPUT_FAILURE_KEY, ...OUTPUT_NOTICE_KEYS].flatMap((key) => {
    if (!(key in output)) return []
    const value = output[key]
    const shown = key === OUTPUT_FAILURE_KEY ? failureTextShown({ [key]: value })[key] : noticeShown(value)
    return shown === value ? [] : [[key, shown] as const]
  })
  return changed.length === 0 ? output : ({ ...output, ...Object.fromEntries(changed) } as T)
}

/** A notice's own sentences without provider names (lib/failure-text-shown.ts); the same value when none changes, or when it is not an object (`unchanged: true`). */
function noticeShown(notice: unknown): unknown {
  return isPlainRecord(notice) ? failureTextShown(notice) : notice
}

/**
 * A row with its `output_data` as {@link jobOutputShown} serves it, and its
 * `input_data` with no key that names the provider (lib/provider-meta-shown.ts):
 * the task a job continues from (an Extend Video's or a Video Upscale's source)
 * is stored there as `kieTaskId`. The same row when neither changes.
 */
function withOutputShown(row: Record<string, unknown>): Record<string, unknown> {
  const shown = (["output_data", "input_data"] as const).flatMap((key) => {
    if (!(key in row)) return []
    const value = key === "output_data" ? jobOutputShown(row[key]) : providerMetaShown(row[key])
    return value === row[key] ? [] : [[key, value] as const]
  })
  return shown.length === 0 ? row : { ...row, ...Object.fromEntries(shown) }
}

/** `maskTrendRunError` over a list of rows. */
export function maskTrendRunErrors<T extends object>(rows: readonly T[], isAdmin: boolean): T[] {
  return rows.map((row) => maskTrendRunError(row, isAdmin))
}

/** A trend run's failure text as a non-admin reads it, from the text and the job's `input_data` (or marker). */
export function trendRunErrorText(
  errorMessage: string | null | undefined,
  inputData: unknown,
  isAdmin: boolean,
): string | null {
  const masked = maskTrendRunError({ error_message: errorMessage ?? null, input_data: inputData }, isAdmin)
  return masked.error_message
}

/** Routing receipts are server-only. This projection is also applied before
 * the worker writes any checkpoint into authenticated-readable output_data. */
export function withoutVideoRouteSecrets(output: Record<string, unknown>): Record<string, unknown> {
  const clean = { ...output }
  delete clean.routeToken
  for (const key of ["pricing", "proPricing"] as const) {
    const pricing = clean[key]
    if (pricing && typeof pricing === "object" && !Array.isArray(pricing) && "route" in pricing) {
      const { route: _route, ...publicPricing } = pricing as Record<string, unknown>
      clean[key] = publicPricing
    }
  }
  if (clean.pro && typeof clean.pro === "object" && !Array.isArray(clean.pro)) {
    clean.pro = withoutVideoRouteSecrets(clean.pro as Record<string, unknown>)
  }
  return clean
}

function redact(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== "object") return value

  const existing = seen.get(value)
  if (existing !== undefined) return existing

  if (Array.isArray(value)) {
    const copy: unknown[] = []
    seen.set(value, copy)
    for (const item of value) copy.push(redact(item, seen))
    return copy
  }

  const copy: Record<string, unknown> = {}
  seen.set(value, copy)
  for (const [key, item] of Object.entries(value)) {
    if (key === "unscoredUrl" || key === "routeToken" || key === "privateUgcAdmission" || key === "ugcClipAdmission") continue
    if (key === "route" && item && typeof item === "object" && ("quote" in item || "token" in item)) continue
    Object.defineProperty(copy, key, {
      value: redact(key === "output_data" || key === "input_data" ? withoutServerOnlyKeys(item) : item, seen),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return copy
}
