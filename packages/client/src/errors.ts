import type { StudioOpsResponse } from "./resources/studio-productions.js"

export class NodaroError extends Error {
  /**
   * Every other field of the server's error envelope (`{ error: { code,
   * message, … } }`), as it was sent: for example a trend refusal's `slot`, a
   * publish refusal's `reasons`, a validation error's `issues`. Empty when the
   * envelope had nothing else, or for an error the SDK made itself. A copy —
   * changing it changes nothing else.
   */
  public readonly details: Readonly<Record<string, unknown>> = {}

  /**
   * The `Idempotency-Key` the failed call was sent with, the SDK's own or the
   * one you gave (`undefined` when it was sent without): pass it back as the
   * call's `idempotencyKey` to retry without a second job, or a second stored
   * file. Not enumerable, so it stays out of a logged or
   * serialized error. {@link idempotencyKeyOf} reads it from any error,
   * including a network failure that is not a `NodaroError`.
   */
  declare public readonly idempotencyKey?: string

  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = "NodaroError"
    if (details) this.details = { ...details }
  }
}

export class UnauthorizedError extends NodaroError {
  constructor(message = "Authentication required") {
    super(message, "unauthorized", 401)
    this.name = "UnauthorizedError"
  }
}

export class ForbiddenError extends NodaroError {
  /** `code` is the server's own (`node_not_available`, `insufficient_scope`, …), `"forbidden"` when it sent none. */
  constructor(message = "Forbidden", public readonly missingScope?: string, code = "forbidden") {
    super(message, code, 403)
    this.name = "ForbiddenError"
  }
}

export type ModelUnavailableCode = "model_not_available" | "model_disabled"

/**
 * The 403 codes {@link ModelUnavailableError} carries: a model this
 * deployment does not offer (`model_not_available` — outside its edition or
 * surface, or hidden by its operator) and a model an admin switched off on
 * the models page (`model_disabled`).
 */
export const MODEL_UNAVAILABLE_CODES: ReadonlySet<ModelUnavailableCode> = new Set<ModelUnavailableCode>([
  "model_not_available",
  "model_disabled",
])

/**
 * HTTP 403 refusing the MODEL, not the caller: this deployment does not offer
 * it, or an admin switched it off. Answered by the credit guard before any
 * credits are held (the LLM and pipeline lanes still answer a switched-off
 * model with a 402 for now).
 * Choosing another model is the remedy — retrying, topping up or a wider
 * scope changes nothing. A {@link ForbiddenError}, so existing catches keep
 * working; `code` is the server's own code and says which. The envelope
 * names no model: what was refused is the request's own `provider` (or, for
 * a fan-out, one of its `models`).
 */
export class ModelUnavailableError extends ForbiddenError {
  declare readonly code: ModelUnavailableCode

  constructor(code: ModelUnavailableCode, message = "This model is not available") {
    super(message, undefined, code)
    this.name = "ModelUnavailableError"
  }
}

export type ImportRefusalCode =
  | "imports_blocked"
  | "import_source_disabled"
  | "link_imports_disabled"
  | "rights_confirmation_required"
  | "rights_authorization_required"
  | "rights_confirmation_not_found"
  | "rights_confirmation_mismatch"
  | "rights_confirmation_stale"
  | "rights_confirmation_expired"
  | "rights_confirmation_used"

/**
 * The 403 codes {@link ImportRefusedError} carries: imports of links are
 * blocked on the account, or the account is closed, under the deployment's
 * repeat-infringer policy (`imports_blocked`; the message says until when),
 * the link's site is disabled by an administrator (`import_source_disabled`),
 * the deployment turned link imports off (`link_imports_disabled`), or the
 * content rights confirmation is missing while the deployment requires
 * one (`rights_confirmation_required`; for an import through an API key or an
 * AI agent with no standing authorization, `rights_authorization_required`),
 * does not exist, is for another link or account, was made under an older
 * declaration, expired, or was used for an import already.
 */
export const IMPORT_REFUSAL_CODES: ReadonlySet<ImportRefusalCode> = new Set<ImportRefusalCode>([
  "imports_blocked",
  "import_source_disabled",
  "link_imports_disabled",
  "rights_confirmation_required",
  "rights_authorization_required",
  "rights_confirmation_not_found",
  "rights_confirmation_mismatch",
  "rights_confirmation_stale",
  "rights_confirmation_expired",
  "rights_confirmation_used",
])

/**
 * HTTP 403 refusing an IMPORT OF A LINK (`media.downloadVideo`,
 * `uploads.importUrl`, the audio imports): the content rights check or the
 * site's policy said no, before anything was fetched. A
 * {@link ForbiddenError}, so existing catches keep working; `code` is the
 * server's own code and says which. The remedy for a `rights_confirmation_*`
 * code is `contentRights.confirm({ url })` again and a new import with the
 * answered id; for `rights_authorization_required` it is the person giving
 * the standing authorization in their settings (`contentRights.authorize`, in
 * their own session); `imports_blocked` lasts until the date its message names
 * or until an administrator lifts it, and the account's owner reads why in
 * their settings; an `import_source_disabled` site has no remedy on the
 * caller's side, and the message names no site; `link_imports_disabled` means
 * a link to another site is refused on this deployment altogether (upload the
 * file instead).
 */
export class ImportRefusedError extends ForbiddenError {
  declare readonly code: ImportRefusalCode

  constructor(code: ImportRefusalCode, message = "This link can't be imported here.") {
    super(message, undefined, code)
    this.name = "ImportRefusedError"
  }
}

export class NotFoundError extends NodaroError {
  /** `code` is the server's own (`continuation_not_found`, …), `"not_found"` when it sent none. */
  constructor(message = "Not found", code = "not_found") {
    super(message, code, 404)
    this.name = "NotFoundError"
  }
}

export class RateLimitedError extends NodaroError {
  /** `code` is the server's own (`rate_limit_exceeded`, …), `"rate_limited"` when it sent none. */
  constructor(message = "Rate limited", code = "rate_limited") {
    super(message, code, 429)
    this.name = "RateLimitedError"
  }
}

/**
 * HTTP 402: the run costs more than the caller may spend. `code` is the
 * refusal's own code — `insufficient_credits` for the caller's own balance, or
 * another 402 code such as `free_video_limit`. A spending cap someone else set
 * (a workspace budget, a member cap, a per-user allowance) is the subclass
 * {@link CreditCapExceededError}, so `instanceof InsufficientCreditsError`
 * still catches every 402.
 */
export class InsufficientCreditsError extends NodaroError {
  constructor(
    message = "Insufficient credits",
    public readonly required?: number,
    public readonly available?: number,
    code = "insufficient_credits",
  ) {
    super(message, code, 402)
    this.name = "InsufficientCreditsError"
  }
}

/** The 402 codes of a spending cap set by someone other than the caller. */
export type CreditCapCode = "budget_exceeded" | "member_cap_exceeded" | "user_allowance_exceeded"

/**
 * The 402 codes {@link CreditCapExceededError} carries: the workspace's budget
 * (`budget_exceeded`), the caller's cap in that workspace
 * (`member_cap_exceeded`), the deployment's per-user allowance
 * (`user_allowance_exceeded`).
 */
export const CREDIT_CAP_CODES: ReadonlySet<CreditCapCode> = new Set<CreditCapCode>([
  "budget_exceeded",
  "member_cap_exceeded",
  "user_allowance_exceeded",
])

/**
 * HTTP 402 from a spending cap, not from the caller's own balance: topping up
 * does not help — whoever set the cap (the workspace's owner, the deployment's
 * operator) has to raise it. An {@link InsufficientCreditsError}, so existing
 * catches keep working; `code` says which cap. `available`, when sent, is what
 * the cap has left.
 */
export class CreditCapExceededError extends InsufficientCreditsError {
  declare readonly code: CreditCapCode

  constructor(code: CreditCapCode, message = "A credit cap cannot cover this run", required?: number, available?: number) {
    super(message, required, available, code)
    this.name = "CreditCapExceededError"
  }
}

/**
 * HTTP 413: what was sent does not fit. `code` is always `storage_exceeded`;
 * `reason` is the platform's own code, when the answer carried one:
 * `storage_limit_exceeded` is a full storage, while `file_too_large` is a
 * single file over the limit, not a full storage (likewise
 * `payload_too_large`, `post_too_large`, `duration_exceeded`).
 *
 * A single file over its limit is the subclass {@link FileTooLargeError}
 * (`reason` `file_too_large`): code that treats every `StorageExceededError`
 * as a full storage must check `reason`, or that class, first.
 */
export class StorageExceededError extends NodaroError {
  constructor(
    message = "Storage exceeded",
    public readonly limitBytes?: number,
    /** The platform's own code for this 413, e.g. `storage_limit_exceeded` or `file_too_large`. */
    public readonly reason?: string,
    /** The file's size in bytes, when the error is about one file (`file_too_large`). */
    public readonly sizeBytes?: number,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message, "storage_exceeded", 413, details)
    this.name = "StorageExceededError"
  }
}

/**
 * A single file over the limit for its kind: a {@link StorageExceededError}
 * with `reason` always `file_too_large`, so code that tests that class or
 * that reason keeps working, and new code can test this class. Thrown by
 * `uploads.upload` and `uploads.uploadLarge` before a byte is sent (the
 * deployment's limits, `uploads.limits()`), for the server's `400` refusal of
 * an upload as too large, and for any `413` whose code is `file_too_large`.
 * `limitBytes` and `sizeBytes` (and `details.kind`) say what to show, when
 * known.
 */
export class FileTooLargeError extends StorageExceededError {
  constructor(message = "File too large", limitBytes?: number, sizeBytes?: number, details?: Readonly<Record<string, unknown>>) {
    super(message, limitBytes, "file_too_large", sizeBytes, details)
    this.name = "FileTooLargeError"
  }
}

/**
 * HTTP 503 `uploads_busy`: the server is already holding as many uploads in
 * memory as it allows. Nothing was stored or charged, and an MCP upload link
 * stays usable. Retryable: send the same file again after `retryAfterSec`
 * (the answer's `Retry-After`, in seconds, when it sent one).
 */
export class UploadsBusyError extends NodaroError {
  constructor(
    message = "The server is handling many uploads. Try again in a moment.",
    public readonly retryAfterSec?: number,
  ) {
    super(message, "uploads_busy", 503)
    this.name = "UploadsBusyError"
  }
}

/**
 * HTTP 503 `large_upload_busy` from the large-upload lane: it could not
 * answer right now. Nothing was refused. From `complete`, with a `Retry-After`:
 * another upload sent with the same `Idempotency-Key` still holds the file's
 * place (its completion running, or not yet known to have ended): complete the
 * same upload again after `retryAfterSec`. `uploads.uploadLarge` asks again by
 * itself within its answer allowance.
 */
export class LargeUploadBusyError extends NodaroError {
  constructor(
    message = "Large uploads are unavailable right now. Try again in a moment.",
    public readonly retryAfterSec?: number,
  ) {
    super(message, "large_upload_busy", 503)
    this.name = "LargeUploadBusyError"
  }
}

/**
 * HTTP 429 `too_many_uploads_in_progress`: this account's own uploads in
 * progress already fill its share of what the server holds in memory.
 * Retryable once one of them has finished, or after `retryAfterSec`. A
 * {@link RateLimitedError}, so code that already handles 429s handles it.
 */
export class TooManyUploadsInProgressError extends RateLimitedError {
  constructor(
    message = "You have too many uploads in progress. Wait for one to finish and try again.",
    public readonly retryAfterSec?: number,
  ) {
    super(message, "too_many_uploads_in_progress")
    this.name = "TooManyUploadsInProgressError"
  }
}

/**
 * HTTP 413 `upload_exceeds_server_budget`: this one file is larger than the
 * server takes in at once. Not retryable, and not about the account's storage
 * (that is {@link StorageExceededError}): send a smaller file.
 */
export class UploadTooLargeForServerError extends NodaroError {
  constructor(message = "This file is too large for this server to accept.") {
    super(message, "upload_exceeds_server_budget", 413)
    this.name = "UploadTooLargeForServerError"
  }
}

/**
 * HTTP 409 `upload_in_progress`: an upload sent with the same
 * `Idempotency-Key` is still running on the server. Nothing new was stored.
 * Ask again after `retryAfterSec` (the answer's `Retry-After`) with
 * `uploads.byKey(key)`, or send the same file with the same key again then:
 * the first upload's file comes back once it is stored.
 */
export class UploadInProgressError extends NodaroError {
  constructor(
    message = "An upload with this Idempotency-Key is still running. Ask again in a few seconds.",
    /** Seconds to wait before asking again, when the server said. */
    public readonly retryAfterSec?: number,
  ) {
    super(message, "upload_in_progress", 409)
    this.name = "UploadInProgressError"
  }
}

/**
 * `idempotency_key_reused`: the `Idempotency-Key` was already used for a
 * different request (`POST /v1/upload`: another file, or a file that is no
 * longer available; a batch route: other parameters). Not retryable with this
 * key: send the request again with a new key. `status` is the server's: 422 on
 * an upload or a batch route, 409 on a use-case run.
 */
export class IdempotencyKeyReusedError extends NodaroError {
  constructor(message = "This Idempotency-Key was already used for a different request. Send it with a new key.", status = 422) {
    super(message, "idempotency_key_reused", status)
    this.name = "IdempotencyKeyReusedError"
  }
}

/**
 * The `Idempotency-Key` a failed call was sent with, from any error it threw
 * (a `NodaroError`, a network failure, a timeout); undefined when the error
 * carries none (the call sends no key, or failed before sending anything).
 */
export function idempotencyKeyOf(err: unknown): string | undefined {
  if ((typeof err !== "object" && typeof err !== "function") || err === null) return undefined
  const key = (err as { idempotencyKey?: unknown }).idempotencyKey
  return typeof key === "string" ? key : undefined
}

/** A `Retry-After` given in seconds, or undefined (absent, an HTTP date, or not a number). */
function retryAfterSeconds(headers: ResponseHeaders | undefined): number | undefined {
  const raw = headers?.get("retry-after")
  if (raw === null || raw === undefined || !/^\d+$/.test(raw.trim())) return undefined
  return Number(raw.trim())
}

/** What the error mapping reads of a response's headers (`Response.headers` is one). */
export interface ResponseHeaders {
  get(name: string): string | null
}

/**
 * Optimistic-concurrency rejection (HTTP 409 `workflow_conflict`): the workflow
 * was written by another tab/device after the state carried in
 * `expectedUpdatedAt`/`expectedVersion` was read. `currentRecord` — when the
 * server includes it — is the full current workflow: merge your changes onto it
 * and retry with its fresh `updatedAt`, no follow-up GET needed.
 */
export class WorkflowConflictError extends NodaroError {
  constructor(
    message = "Workflow was updated by another writer",
    public readonly currentUpdatedAt?: string,
    public readonly currentVersion?: number,
    public readonly currentRecord?: Record<string, unknown>,
    /**
     * The wire code this conflict actually arrived with.
     *
     * `production_busy` is the studio production routes' own 409: the row
     * changed under a read-modify-write and the server exhausted its retries.
     * It is the same situation and the same remedy — re-read and apply again —
     * so it is the same ERROR, and a caller catching `WorkflowConflictError`
     * handles both. The code stays truthful because a caller that logs or
     * branches on it should see what the server said, not what the class is
     * usually called.
     */
    code: WorkflowConflictCode = "workflow_conflict",
  ) {
    super(message, code, 409)
    this.name = "WorkflowConflictError"
  }
}

/** The 409 codes that mean "somebody else wrote first; re-read and retry". */
export type WorkflowConflictCode = "workflow_conflict" | "production_busy"

/**
 * A studio operation batch was refused, and the error names WHICH operation
 * (`opIndex`, zero-based) was wrong. Nothing in the batch was written: a batch
 * applies atomically or not at all, so fix that one operation and send the
 * whole batch again.
 *
 * Selected by SHAPE — any 4xx carrying a numeric `opIndex` — not by a list of
 * codes, so a new refusal reason (`op_invalid`, `op_target_missing`, whatever
 * the server adds next) reaches the caller as this error without an SDK
 * release. `code` is whatever the server sent.
 */
export class StudioOpError extends NodaroError {
  constructor(
    message: string,
    code: string,
    status: number,
    /** Zero-based index into the `ops` array that was sent. */
    public readonly opIndex: number,
  ) {
    super(message, code, status)
    this.name = "StudioOpError"
  }
}

/** The 409 codes whose answer names the job to turn to instead (a top-level `jobId`). */
const CONTINUATION_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "already_running",
  "continuation_superseded",
  "render_final_already_rendered",
])

/**
 * A 409 that names the job to turn to instead: continuing a use-case run
 * (`client.edit.continueUseCase`) answers `already_running` (a continuation is
 * under way, or one that already completed — follow `jobId`),
 * `continuation_superseded` (a later continuation failed too — continue
 * `jobId` instead) or `render_final_already_rendered` (a Render final with this
 * very edit already completed — `jobId` holds the result). `code` and `status`
 * are what the server sent. Selected for exactly those three codes when the
 * answer carries a top-level `jobId`; every other 409 stays a plain
 * `NodaroError`.
 */
export class ContinuationRefusedError extends NodaroError {
  constructor(
    message: string,
    code: string,
    /** The job the refusal names. */
    public readonly jobId: string,
  ) {
    super(message, code, 409)
    this.name = "ContinuationRefusedError"
  }
}

/**
 * The one run that finishes a continuation held at a Preview review (the
 * `next` of {@link ContinuationPreviewPendingError}): pass these three fields
 * to `client.workflows.run`. It continues that execution, runs each held render
 * at Final and each held Tighten Episode continuing the run that made its
 * Preview, then every node after them.
 */
export interface HeldFinalRun {
  continueFromExecutionId: string
  /** The nodes it runs, in canvas order. */
  nodeIds: string[]
  /** For this run only: each held render at Final, each held use-case node's `useCaseContinue`. */
  inputOverrides: Record<string, Record<string, unknown>>
}

/**
 * HTTP 409 `continuation_preview_pending`: a continue-from-failed
 * (`client.workflows.run` with `continueMode: "from-failed"`) whose run's
 * newest later continuation completed by stopping at a Preview review, so
 * continuing again would stop there too. `executionId` is that continuation;
 * `renderNodeIds` the Apply EDL renders and `reviewNodeIds` the Tighten Episode
 * nodes holding it; `next` the run that finishes them — send it first
 * (`client.workflows.run(workflowId, error.next)`), then continue. Absent only
 * when the server could not name it. For a single held render, `next` is that
 * render's `client.workflows.renderFinal`.
 */
export class ContinuationPreviewPendingError extends NodaroError {
  constructor(
    message: string,
    public readonly executionId: string,
    public readonly renderNodeIds: readonly string[],
    public readonly reviewNodeIds: readonly string[],
    public readonly next?: HeldFinalRun,
  ) {
    super(message, "continuation_preview_pending", 409)
    this.name = "ContinuationPreviewPendingError"
  }
}

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : [])

/** A `next` as the server sends it, or undefined for anything else. */
function heldFinalRunOf(v: unknown): HeldFinalRun | undefined {
  if (!v || typeof v !== "object") return undefined
  const r = v as Record<string, unknown>
  if (typeof r.continueFromExecutionId !== "string" || !Array.isArray(r.nodeIds)) return undefined
  if (!r.inputOverrides || typeof r.inputOverrides !== "object" || Array.isArray(r.inputOverrides)) return undefined
  return {
    continueFromExecutionId: r.continueFromExecutionId,
    nodeIds: stringList(r.nodeIds),
    inputOverrides: r.inputOverrides as Record<string, Record<string, unknown>>,
  }
}

/**
 * HTTP 409 `already_running` that names the execution under way (a top-level
 * `executionId`): the run you asked to start or continue is still running —
 * follow `executionId` (`client.executions.get`) instead of starting it again.
 * Sent by the workflow run route and by an app run's Retry
 * (`client.apps.resume`). An `already_running` that names a job instead stays
 * {@link ContinuationRefusedError}; one that names nothing, a plain
 * `NodaroError`.
 */
export class AlreadyRunningError extends NodaroError {
  constructor(
    message: string,
    /** The execution under way. */
    public readonly executionId: string,
  ) {
    super(message, "already_running", 409)
    this.name = "AlreadyRunningError"
  }
}

/**
 * HTTP 409 `app_run_version_changed`: a Retry of a failed app run
 * (`client.apps.resume`) refused because the app is on another version than
 * the one the run ran — continuing would mix them. `runVersion` is the run's
 * version, `appVersion` the one you are on (the `version` you sent, else the
 * app's latest). Start the run over (`client.apps.run`) to run `appVersion`,
 * or send `{ version: runVersion }` to continue on the run's own version.
 * Nothing was written or billed. Selected by code; the two numbers are
 * `undefined` when the answer does not carry them.
 */
export class AppRunVersionChangedError extends NodaroError {
  constructor(
    message: string,
    public readonly runVersion?: number,
    public readonly appVersion?: number,
  ) {
    super(message, "app_run_version_changed", 409)
    this.name = "AppRunVersionChangedError"
  }
}

/**
 * HTTP 422 `job_blocked`. A job policy registered by this deployment refused
 * the generation **before it ran** — no job was created, nothing was reserved
 * and nothing was charged. `message` is the policy's user-safe text: show it
 * as-is. Do not retry the identical request; whether the same input would be
 * judged differently is the deployment's policy's business.
 *
 * Only occurs on deployments that register a job policy. Selected by `code`,
 * not by status, the same way `workflow_conflict` narrows a 409 above — any
 * other 422 stays a plain `NodaroError`.
 */
export class JobBlockedError extends NodaroError {
  constructor(message = "Blocked by this deployment's content policy") {
    super(message, "job_blocked", 422)
    this.name = "JobBlockedError"
  }
}

/**
 * `large_upload_unavailable`: `uploads.uploadLarge` was given a file over 500 MB
 * (`UPLOAD_MAX_BYTES`) and the server offers no large-upload lane — HTTP 409
 * when it closed it (a deployment that checks every upload's bytes with an
 * upload policy), 404 when it has none (an older server). `POST /v1/upload`
 * takes at most 500 MB, so there is no other way to send such a file there.
 * Selected by `code` on a 409; any other 409 keeps its own class.
 */
export class LargeUploadUnavailableError extends NodaroError {
  constructor(
    message = "Files over 500 MB cannot be uploaded to this server: it does not offer large uploads",
    /** 409 when the server closed the lane (it checks every upload's bytes), 404 when it has none (an older server). */
    status: 409 | 404 = 409,
  ) {
    super(message, "large_upload_unavailable", status)
    this.name = "LargeUploadUnavailableError"
  }
}

/**
 * HTTP 422 `media_too_long`: the file is longer than media imported into the
 * editor may be (30 minutes). Sent by `uploads.uploadLarge` once a large upload
 * is complete — the stored file is removed and nothing is counted against
 * storage. Trim the file and upload it again. Selected by `code`, like
 * {@link JobBlockedError}; any other 422 stays a plain `NodaroError`.
 */
export class MediaTooLongError extends NodaroError {
  constructor(message = "This video is longer than 30 minutes") {
    super(message, "media_too_long", 422)
    this.name = "MediaTooLongError"
  }
}

/**
 * A job reached a terminal `failed`/`cancelled` status while being awaited by
 * `nodes.runAndWait` / `nodes.runMany`, or by a call that answers with its
 * result when its request had already started that job (sent twice on its way,
 * or again under the same `idempotencyKey`). Not an HTTP-level error (the polls
 * themselves succeeded), so `status` is 0 — distinguish it by type/`code`.
 * Carries the job's own `error_message` (as the message) and `jobId`.
 */
export class JobFailedError extends NodaroError {
  constructor(
    message: string,
    public readonly jobId: string,
    /** The terminal status that triggered the failure (`failed` | `cancelled`). */
    public readonly jobStatus: "failed" | "cancelled" = "failed",
  ) {
    super(message, "job_failed", 0)
    this.name = "JobFailedError"
  }
}

/**
 * `nodes.runAndWait` polled past its `maxMs` deadline without the job reaching
 * a terminal status. Time the job spent `queued` (waiting for a free slot)
 * does not count toward the deadline. Also thrown by a call that answers with
 * its result when its request had already started a job and that job gave no
 * result within the call's time limit: the job goes on, and `jobs.get(jobId)`
 * reads it. Not an HTTP error — `status` is 0; catch by type/`code`.
 */
export class JobTimeoutError extends NodaroError {
  constructor(
    message: string,
    public readonly jobId: string,
    /** The wall-clock deadline (ms) that was exceeded. */
    public readonly timeoutMs: number,
  ) {
    super(message, "job_timeout", 0)
    this.name = "JobTimeoutError"
  }
}

/**
 * The caller's `AbortSignal` fired while `nodes.runAndWait` was polling (or it
 * was already aborted on entry). Polling stops and this rejects. Not an HTTP
 * error — `status` is 0; catch by type/`code`.
 */
export class JobAbortedError extends NodaroError {
  constructor(message = "Aborted", public readonly jobId?: string) {
    super(message, "job_aborted", 0)
    this.name = "JobAbortedError"
  }
}

/**
 * A batch preview was asked for and this deployment cannot give one, so
 * NOTHING was sent: the batch is still unapplied and the production untouched.
 *
 * A preview is two requests because the route's body is parsed in strip mode —
 * a deployment that predates the preview silently DROPS the flag and APPLIES
 * the batch. So the SDK asks with an EMPTY batch first and sends the real one
 * only when that answer carries the `dryRun` marker. This is what it throws
 * when the answer does not: whatever the older deployment made of an empty
 * batch, the caller's batch never left.
 *
 * The remedy is a deployment that serves the preview — there is nothing to
 * retry here. To apply the batch instead, send it without the flag.
 *
 * A deployment that REFUSES the empty batch outright throws its own error
 * instead of this one, which is the right way round: the route's message says
 * more than "unavailable" does.
 *
 * Not an HTTP error: the request itself succeeded and answered the older shape.
 * `status` is 0; catch by type/`code`.
 */
export class StudioPreviewUnavailable extends NodaroError {
  constructor(
    message = "This deployment does not preview operation batches; nothing was sent",
  ) {
    super(message, "studio_preview_unavailable", 0)
    this.name = "StudioPreviewUnavailable"
  }
}

/**
 * A batch preview was asked for and the batch was APPLIED instead. The
 * production is written; this is the opposite of {@link
 * StudioPreviewUnavailable}, where nothing was sent.
 *
 * How it happens: the preview's proving ping and the batch are two requests,
 * and a fleet mid-rollout can serve them from different deployments. The ping
 * answers the marker, the batch reaches a deployment that predates the preview,
 * parses in strip mode, drops the flag and writes. The SDK cannot recall that
 * request — by the time the answer comes back the change has landed — so it
 * refuses to call the result a preview, which is the only thing still in its
 * gift. `receipts` and `warnings` are on both shapes, so an unchecked reply
 * would have shown a person what ALREADY happened under the heading of what
 * would.
 *
 * `applied` is what the route answered: the ordinary apply reply, whose
 * `production` and `version` are now the truth. Adopt them the way a plain
 * apply's caller does — do NOT re-send the batch, and do not present it for
 * approval.
 *
 * Not an HTTP error: the request succeeded, at the wrong thing. `status` is 0.
 */
export class StudioPreviewAppliedError extends NodaroError {
  constructor(
    /**
     * The apply reply the route sent back, as it sent it. An answer this
     * package does not recognise arrives here unchanged rather than being
     * dressed up: it is what the deployment said about a batch it took.
     *
     * `undefined` when the answer carried no body at all — a 204, an empty
     * envelope. The refusal still fires, because a non-preview answer is never
     * handed back as a preview, but there is nothing to report and the SDK will
     * not invent it: whether the batch was applied is unknown from here, and
     * the caller settles it by re-reading the production.
     */
    public readonly applied: StudioOpsResponse | undefined,
    message = applied
      ? "Asked for a preview and this deployment APPLIED the batch; the change is written — see `applied`"
      : "Asked for a preview and this deployment answered with neither one nor a body to read; the batch may have been applied — re-read the production before deciding anything",
  ) {
    super(message, "studio_preview_applied", 0)
    this.name = "StudioPreviewAppliedError"
  }
}

/**
 * The awaited job entered `pending_review`: a job policy registered by this
 * deployment held its output for a human reviewer. `pending_review` is
 * IN-FLIGHT, not terminal, so `nodes.runAndWait` / `nodes.runMany` end the
 * poll on the first tick they observe it rather than burning `maxMs` on a
 * status that no longer moves on its own.
 *
 * This does NOT cancel the job — the output exists, a human is reviewing it,
 * and the credit reservation stays `reserved` for the whole hold. Do not
 * re-run the request (a duplicate would be held too): re-fetch with
 * `jobs.get(jobId)` later, or surface "awaiting review" to your user and poll
 * `jobs.getStatus()` yourself. It resolves to `completed` (approved), `failed`
 * (rejected, with `error_hint.kind === "policy-block"`) or `cancelled`.
 *
 * Not an HTTP error — `status` is 0; catch by type/`code`.
 */
export class JobHeldError extends NodaroError {
  constructor(
    message: string,
    public readonly jobId: string,
  ) {
    super(message, "job_held", 0)
    this.name = "JobHeldError"
  }
}

/** The `{ error: { code, message, … } }` envelope every current route sends. */
interface ApiErrorEnvelope {
  code?: string
  message?: string
  missingScope?: string
  required?: number
  available?: number
  limitBytes?: number
  opIndex?: number
  [key: string]: unknown
}

interface ApiErrorBody {
  /** The envelope — or, on an older route, a bare string (see {@link readErrorBody}). */
  error?: ApiErrorEnvelope | string
  /** A top-level message: an older route's, a bare validation answer's, or the server framework's own. */
  message?: unknown
  /** OAuth's human text (RFC 6749 §5.2), beside a bare-string `error`. */
  error_description?: unknown
  /** A bare validation answer's per-field issues (`{ message, issues }`). */
  issues?: unknown
  /** A refusal that names another job (see {@link ContinuationRefusedError}). */
  jobId?: unknown
  /** `continuation_preview_pending`: the held continuation, what holds it, and the run that finishes it. */
  executionId?: unknown
  renderNodeIds?: unknown
  reviewNodeIds?: unknown
  next?: unknown
  /** The credit guard's 402 sends its figures beside the envelope: what the run needs… */
  required?: unknown
  /** …and what the caller has (withheld on a deployment-paid instance). */
  balance?: unknown
  /** A per-user allowance's 402: what the allowance has left. */
  remaining?: unknown
  /** `app_run_version_changed`: the version the run ran, and the one the caller is on. */
  runVersion?: unknown
  appVersion?: unknown
}

const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
/** A whole number of seconds, 0 or more, or undefined. */
const wholeSeconds = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined)

/** A machine code as an older route writes it: lower snake_case, never a sentence or a reason phrase. */
const BARE_CODE = /^[a-z][a-z0-9_]*$/

const nonEmpty = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)

/**
 * Where a body keeps its code and its human message. Most routes send the
 * envelope `{ error: { code, message } }`; three other shapes reach the SDK
 * too, and each is read for what it says rather than collapsed into
 * `internal_error` / "Request failed":
 *
 * - an older route's bare string, `{ error: "<code>", message?, … }` (character
 *   training, a few profile and billing routes), and OAuth's
 *   `{ error: "<code>", error_description }`. A snake_case string is the code;
 *   a sentence (`"Profile not found"`) is the message.
 * - a bare validation answer, `{ message, issues: [...] }`: `validation_error`.
 * - the server framework's own answer, `{ statusCode, error: "<reason phrase>",
 *   message }` (a route it does not have): the reason phrase is neither, the
 *   message is kept — so "no such route" stays distinguishable from "no such
 *   resource".
 *
 * At HTTP 500 and above only the CODE is read from outside the envelope. Text
 * there can be whatever the server failed with: the framework's own answer to
 * an uncaught throw is `{ statusCode: 500, error: "Internal Server Error",
 * message: <the raw error> }`, and the server's sanitizer rewrites only the
 * `internal_error` envelope. The envelope's own message is a route's chosen
 * sentence and is read at every status, as before.
 *
 * `message` is undefined when the body carries no human text it may show, so a
 * typed class keeps its own default ("Not found").
 */
function readErrorBody(status: number, body: ApiErrorBody): { code: string | undefined; message: string | undefined; envelope: ApiErrorEnvelope } {
  const raw = body.error
  const envelope: ApiErrorEnvelope = raw && typeof raw === "object" ? raw : {}
  const bare = typeof raw === "string" ? raw : undefined
  const bareCode = bare !== undefined && BARE_CODE.test(bare) ? bare : undefined
  // Words with a space between them are human text: an older route's sentence,
  // or the framework's reason phrase — which always arrives with a real
  // `message`, read first. A single capitalised word ("Unauthorized") is a
  // reason phrase alone and says nothing the status does not.
  const bareSentence = bare !== undefined && bareCode === undefined && /\s/.test(bare.trim()) ? bare : undefined
  const code =
    nonEmpty(envelope.code) ??
    bareCode ??
    (status === 400 && raw === undefined && Array.isArray(body.issues) ? "validation_error" : undefined)
  const outside = status >= 500 ? undefined : (nonEmpty(body.message) ?? nonEmpty(body.error_description) ?? bareSentence)
  const message = nonEmpty(envelope.message) ?? outside
  return { code, message, envelope }
}

/** The envelope's fields other than `code` and `message` (see {@link NodaroError.details}). */
function envelopeDetails(envelope: ApiErrorEnvelope): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(envelope)) {
    if (key !== "code" && key !== "message") out[key] = value
  }
  return out
}

export function throwFromResponse(status: number, body: ApiErrorBody, headers?: ResponseHeaders): never {
  try {
    selectError(status, body, headers)
  } catch (err) {
    // Every class carries the envelope's other fields, whichever was chosen.
    if (err instanceof NodaroError) {
      const raw = body && typeof body === "object" ? body.error : undefined
      if (raw && typeof raw === "object") Object.defineProperty(err, "details", { value: envelopeDetails(raw), enumerable: true })
    }
    throw err
  }
}

function selectError(status: number, body: ApiErrorBody, headers?: ResponseHeaders): never {
  // A body that is not an object (an empty answer, `null`, a bare string) still
  // throws by its status.
  const parsed: ApiErrorBody = body && typeof body === "object" ? body : {}
  const read = readErrorBody(status, parsed)
  const envelope = read.envelope
  const code = read.code ?? "internal_error"
  // A typed class falls back to its own default; a generic error to the code
  // it carries, which says more than "Request failed" does.
  const message = read.message ?? (read.code ? read.code : "Request failed")
  if (status === 401) throw new UnauthorizedError(read.message)
  if (status === 409 && (code === "workflow_conflict" || code === "production_busy")) {
    throw new WorkflowConflictError(
      read.message,
      envelope.currentUpdatedAt as string | undefined,
      envelope.currentVersion as number | undefined,
      envelope.currentRecord as Record<string, unknown> | undefined,
      code,
    )
  }
  // By shape, not by code — see StudioOpError. Only the studio operations route
  // sends an op index, so this cannot capture anyone else's 400.
  if (status >= 400 && status < 500 && typeof envelope.opIndex === "number") {
    throw new StudioOpError(message, code, status, envelope.opIndex)
  }
  if (status === 409 && CONTINUATION_REFUSAL_CODES.has(code) && typeof parsed.jobId === "string") {
    throw new ContinuationRefusedError(message, code, parsed.jobId)
  }
  if (status === 409 && code === "continuation_preview_pending" && typeof parsed.executionId === "string") {
    throw new ContinuationPreviewPendingError(
      message,
      parsed.executionId,
      stringList(parsed.renderNodeIds),
      stringList(parsed.reviewNodeIds),
      heldFinalRunOf(parsed.next),
    )
  }
  if (status === 409 && code === "already_running" && typeof parsed.executionId === "string") {
    throw new AlreadyRunningError(message, parsed.executionId)
  }
  if (status === 409 && code === "app_run_version_changed") {
    throw new AppRunVersionChangedError(message, finite(parsed.runVersion), finite(parsed.appVersion))
  }
  if (status === 409 && code === "upload_in_progress") {
    throw new UploadInProgressError(message, retryAfterSeconds(headers) ?? wholeSeconds(envelope.retryAfterSeconds))
  }
  if ((status === 409 || status === 422) && code === "idempotency_key_reused") throw new IdempotencyKeyReusedError(message, status)
  if (status === 422 && code === "job_blocked") throw new JobBlockedError(read.message)
  if (status === 422 && code === "media_too_long") throw new MediaTooLongError(read.message)
  if (status === 409 && code === "large_upload_unavailable") throw new LargeUploadUnavailableError(read.message, 409)
  // The model, not the caller — before the scope line, so it gets its own
  // class (a plain ForbiddenError would carry the same code, as a ForbiddenError).
  const modelCode = read.code as ModelUnavailableCode | undefined
  if (status === 403 && modelCode !== undefined && MODEL_UNAVAILABLE_CODES.has(modelCode)) {
    throw new ModelUnavailableError(modelCode, read.message)
  }
  // An import of a link refused by the content rights check or the site's policy: its own code is kept.
  const importCode = read.code as ImportRefusalCode | undefined
  if (status === 403 && importCode !== undefined && IMPORT_REFUSAL_CODES.has(importCode)) {
    throw new ImportRefusedError(importCode, read.message)
  }
  // The class says which status it was; `code` keeps the server's own code
  // (each class's default when it sent none), as every other status does.
  if (status === 403 && code === "insufficient_scope") {
    throw new ForbiddenError(read.message, envelope.missingScope, code)
  }
  if (status === 403) throw new ForbiddenError(read.message, undefined, read.code)
  // A 404 the framework answered itself (no route at that path) carries its
  // message at the top level, not under `error`; `readErrorBody` keeps it so
  // callers can tell "no such route" from "no such resource".
  if (status === 404) throw new NotFoundError(read.message, read.code)
  if (status === 429 && read.code === "too_many_uploads_in_progress") {
    throw new TooManyUploadsInProgressError(read.message, retryAfterSeconds(headers))
  }
  if (status === 429) throw new RateLimitedError(read.message, read.code)
  if (status === 503 && read.code === "uploads_busy") throw new UploadsBusyError(read.message, retryAfterSeconds(headers))
  if (status === 503 && read.code === "large_upload_busy") throw new LargeUploadBusyError(read.message, retryAfterSeconds(headers))
  if (status === 402) {
    // The credit guard puts `required` / `balance` (an allowance: `remaining`)
    // beside the envelope; an envelope that carries them (`required` /
    // `available`) is read first.
    const required = finite(envelope.required) ?? finite(parsed.required)
    const available = finite(envelope.available) ?? finite(parsed.balance) ?? finite(parsed.remaining)
    const capCode = read.code as CreditCapCode | undefined
    if (capCode !== undefined && CREDIT_CAP_CODES.has(capCode)) {
      throw new CreditCapExceededError(capCode, read.message, required, available)
    }
    throw new InsufficientCreditsError(read.message, required, available, read.code ?? "insufficient_credits")
  }
  if (status === 413 && read.code === "upload_exceeds_server_budget") throw new UploadTooLargeForServerError(read.message)
  if (status === 413 && read.code === "file_too_large") {
    throw new FileTooLargeError(read.message, finite(envelope.limitBytes), finite(envelope.sizeBytes))
  }
  if (status === 413) throw new StorageExceededError(read.message, envelope.limitBytes, read.code)
  throw new NodaroError(message, code, status)
}
