/**
 * fal.ai API Client — shared queue-API wrapper, mirroring the Replicate
 * `runReplicatePrediction` envelope so every fal provider module shares one
 * dispatch + crash-recovery path.
 *
 * fal uses an async QUEUE API (`@fal-ai/client` v1.x):
 *   `fal.queue.submit(endpoint, { input })`  → `{ request_id }`
 *   `fal.queue.status(endpoint, { requestId })` → `{ status, ... }`
 *   `fal.queue.result(endpoint, { requestId })` → `{ data, requestId }`
 *
 * NOTE on the package shape (verified against @fal-ai/client@1.10.1 types):
 *  - It's a CJS package with a NAMED `fal` singleton export. `import { fal }`
 *    resolves at runtime under `esModuleInterop`.
 *  - `fal.config()` REBUILDS the singleton on every call, so we guard with a
 *    one-shot `configured` flag (lazy "config once").
 *  - The published `QueueStatus.status` union is only
 *    `"IN_QUEUE" | "IN_PROGRESS" | "COMPLETED"` — there is NO `"ERROR"` member.
 *    Real failures surface either as a non-typed terminal status from the REST
 *    queue OR as a thrown `ApiError` from `result()`. We defend against BOTH:
 *    a defensive `status === "ERROR"/"FAILED"` check (forward-proof) AND a
 *    try/catch around `result()` that re-throws with the request id, so the
 *    stored detail always has a `fal request failed (<id>): <reason>` shape
 *    ({@link FalRequestError}: the person reads a sentence, not that text).
 */

import { fal } from "@fal-ai/client"
import { requireProviderKey, type ProviderKeyCoverage } from "../provider-keys.js"
import { config } from "../../lib/config.js"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { egressSdkFetch } from "../egress.js"
import {
  PROVIDER_SEND_DROPPED_MESSAGE,
  PROVIDER_SEND_UNCONFIRMED_MESSAGE,
  PROVIDER_UNREACHABLE_MESSAGE,
  providerTransportErrorIn,
} from "../transport-error.js"
import { isNeverDeliveredTransportError, isTimeoutError, isTransportError, readableFailureText } from "../../lib/network-errors.js"
import { PROVIDER_TIMED_OUT_MESSAGE, providerFailureSentence } from "../provider-failure-sentences.js"
import { POLL_MISSED, pollDrops, pollPause, pollRead } from "../poll-read.js"
import { checkSupplierSend, sendJobIdOf, type SupplierSendCheck } from "../../lib/content-check-send.js"

/** Default poll cadence (ms). fal's own SDK defaults to 500ms; 3s keeps our
 *  queue-status load light for the long-running media jobs we use fal for. */
const DEFAULT_POLL_INTERVAL_MS = 3000

/** Safety cap on poll iterations (~600 × 3s = 30min, matching NODE_TIMEOUT_MS). */
const MAX_POLLS = 600

/** The hosts a fal run is submitted to (the queue, and the synchronous run endpoint). */
const FAL_RUN_HOSTS: ReadonlySet<string> = new Set(["queue.fal.run", "fal.run"])

/**
 * Whether a call of fal's transport submits a run (a POST to a model on the
 * queue or the run endpoint): those take a concurrency slot at the egress.
 * Status and result reads, cancels and storage uploads do not.
 */
export function createsFalRun(method: string, url: string): boolean {
  if (method !== "POST") return false
  try {
    const u = new URL(url)
    return FAL_RUN_HOSTS.has(u.hostname) && !u.pathname.includes("/requests/")
  } catch {
    return false
  }
}

/**
 * The endpoints whose submit is sent ONCE (`submitOnce`, decided 2026-11-17).
 * The SDK's queue client re-sends a submit by itself on a 429 / 502 / 503 /
 * 504 answer and on a network failure (its retry settings for the queue are
 * fixed in the SDK; no per-call or client option reaches them). After a 502 /
 * 503 / 504 or a lost connection the first POST may already have created a
 * request, and the caller would learn only the second one's id: two billed
 * runs, one of them unknown. For these endpoints the transport answers such
 * a submit with {@link FalSubmitAmbiguousError}, which the SDK does not
 * retry. A 429 is passed through (nothing was created; the SDK may retry it).
 */
const SUBMIT_ONCE_ENDPOINTS = new Set<string>()

/** HTTP answers to a submit after which fal may or may not have created the request. */
const AMBIGUOUS_SUBMIT_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])

/**
 * A send-once submit that failed with no request id read: answered 502 / 503
 * / 504, or failed in the network. Deliberately carries no `cause`, no network
 * `code` and is no `TypeError`: the SDK's retry reads those (down the cause
 * chain) to decide to send the request again.
 *
 * `mayHaveStartedWork` (decided 2026-12-10) says whether fal may have created
 * a billed request: true for a gateway answer (the submit reached fal) and for
 * a network failure after the request may have left; false for one that never
 * left (no connection was made, nothing was created). An own property, read by
 * `lib/network-errors.ts :: mayHaveStartedProviderWork`: the worker ends a job
 * that holds no request id and no checkpoint instead of running it again
 * (`workers/ambiguous-send.ts`), and a job whose submit never left keeps its
 * retry. Its `message` is the sentence a person reads and `internalDetails`
 * the stored detail: neither names the provider, a host or a code.
 */
export class FalSubmitAmbiguousError extends Error {
  readonly status?: number
  readonly mayHaveStartedWork: boolean
  /** `runFailureClassOf`: a submit that may have started work is "in-provider" (it may still run there). */
  readonly failureClass: "in-provider" | undefined
  /** What the job's stored detail says of it: what happened to the submit, nothing more. */
  readonly internalDetails: string

  private constructor(message: string, mayHaveStartedWork: boolean, detail: string, status?: number) {
    super(message)
    this.name = "FalSubmitAmbiguousError"
    this.mayHaveStartedWork = mayHaveStartedWork
    this.failureClass = mayHaveStartedWork ? "in-provider" : undefined
    this.internalDetails = `submit ${mayHaveStartedWork ? "outcome unknown" : "not sent"}: ${detail}`
    if (status !== undefined) this.status = status
  }

  /** A gateway error (502 / 503 / 504) answered to the submit: it reached fal, which may have created the request. */
  static answered(status: number): FalSubmitAmbiguousError {
    return new FalSubmitAmbiguousError(PROVIDER_SEND_UNCONFIRMED_MESSAGE, true, `HTTP ${status}`, status)
  }

  /** A network failure of the submit: it may have reached fal, unless no connection was made. */
  static failed(err: unknown): FalSubmitAmbiguousError {
    const typed = providerTransportErrorIn(err)
    if (typed) return new FalSubmitAmbiguousError(typed.userMessage, typed.mayHaveStartedWork, typed.summary)
    const neverLeft = isNeverDeliveredTransportError(err)
    const timedOut = !neverLeft && isTimeoutError(err)
    return new FalSubmitAmbiguousError(
      neverLeft ? PROVIDER_UNREACHABLE_MESSAGE : PROVIDER_SEND_DROPPED_MESSAGE,
      !neverLeft,
      timedOut ? "timed out" : neverLeft ? "network failure before connecting" : "network failure",
    )
  }
}

/** Whether a thrown transport error is a network failure (not a lane wait, a cancel or an abort, which never reached fal as a send). */
function isNetworkFailure(err: unknown): boolean {
  return providerTransportErrorIn(err) !== undefined || isTransportError(err) || isTimeoutError(err)
}

/** Marks `endpoint` as one whose submit is sent once ({@link SUBMIT_ONCE_ENDPOINTS}). */
export function markSubmitOnce(endpoint: string): void {
  SUBMIT_ONCE_ENDPOINTS.add(endpoint.replace(/^\/+|\/+$/g, ""))
}

/** Whether a transport call is the submit of a send-once endpoint. */
function isSubmitOnceCall(method: string, url: string): boolean {
  if (SUBMIT_ONCE_ENDPOINTS.size === 0 || !createsFalRun(method, url)) return false
  try {
    const path = new URL(url).pathname.replace(/^\/+|\/+$/g, "")
    return SUBMIT_ONCE_ENDPOINTS.has(path)
  } catch {
    return false
  }
}

/**
 * Wraps fal's transport so the submit of a send-once endpoint is never
 * re-sent by the SDK after an ambiguous outcome. Every other call (another
 * endpoint's submit, any status or result read) goes through untouched, and
 * so does a failure that is not the network's: a wait for a concurrency slot
 * that ran out, a cancel, a drain or an abort reaches the caller as itself
 * (none of them is one the SDK retries).
 */
export function submitOnceFetch(inner: typeof fetch): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase()
    if (!isSubmitOnceCall(method, url)) return inner(input, init)
    let response: Response
    try {
      response = await inner(input, init)
    } catch (err) {
      if (!isNetworkFailure(err)) throw err
      throw FalSubmitAmbiguousError.failed(err)
    }
    if (AMBIGUOUS_SUBMIT_STATUSES.has(response.status)) throw FalSubmitAmbiguousError.answered(response.status)
    return response
  }) as typeof fetch
}

/** Lazy one-shot credential config (fal.config rebuilds the singleton each call). */
let configured = false
function ensureConfigured(coverage?: ProviderKeyCoverage): void {
  if (configured) return
  requireProviderKey(config.FAL_KEY, "FAL_KEY", undefined, coverage)
  // Inject the egress-decorated fetch so fal's queue transport (submit/status/
  // result) flows through the seam like every other provider call, and each
  // submit takes its concurrency slot there (createsWork).
  fal.config({ credentials: config.FAL_KEY, fetch: submitOnceFetch(egressSdkFetch("fal", { createsWork: createsFalRun })) })
  configured = true
}

/** Test-only: reset the one-shot config guard between specs. */
export function __resetFalConfiguredForTests(): void {
  configured = false
}

/**
 * Normalize ANY fal failure signal into a single non-empty, informative reason
 * string. Handles all three shapes the failure can arrive as:
 *   - a plain string (`error` field on the REST queue payload),
 *   - a thrown `ApiError` from `result()` — fal frequently throws these with an
 *     EMPTY `.message` and the real cause carried only in `.status` + `.body`
 *     (usually `{ detail }`), so reading `.message` alone yielded a useless
 *     "fal request failed (id): " with nothing after the colon (observed live),
 *   - a bare/absent value → falls back to the supplied terminal status.
 * Shared by the live poll loop and the reconcile status check so the two stay
 * in lockstep.
 */
function falFailureReason(error: unknown, fallback: string): string {
  if (typeof error === "string") return error.trim() || fallback

  if (error && typeof error === "object") {
    const e = error as Record<string, unknown>
    const parts: string[] = []

    // HTTP status (ApiError.status) — e.g. 422, 500.
    if (typeof e.status === "number") parts.push(`HTTP ${e.status}`)

    // Structured detail: ApiError.body is usually { detail: string | object }.
    const body = e.body
    const detail =
      body && typeof body === "object" ? (body as Record<string, unknown>).detail : body
    if (detail !== undefined && detail !== null) {
      parts.push(typeof detail === "string" ? detail : JSON.stringify(detail))
    }

    // Error message last (often empty for fal ApiError, but include if present).
    if (typeof e.message === "string" && e.message.trim()) parts.push(e.message)

    if (parts.length) return parts.join(": ")

    // Object with no recognized fields — stringify rather than emit "{}".
    const json = JSON.stringify(error)
    if (json && json !== "{}") return json
  }

  return fallback
}

/**
 * A failed fal request. Its `message` is the sentence a person reads, chosen
 * by what fal answered (`providerFailureSentence`: a refused request, a file
 * fal could not read, a block by its filter, any other failure), and
 * `internalDetails` is the text `fal request failed (<id>): <reason>`, kept as
 * the job's stored detail (lib/provider-error-detail.ts). fal's words reached
 * people as the failure itself until 2026-12-14 (its request id, the HTTP
 * status and the JSON of its answer). The HTTP status and the provider's own
 * `detail`, when the failure carried them, ride on the error so a caller can
 * classify a refusal without parsing the flattened reason.
 *
 * A reason that is raw network text (a result fetch that dropped: "fetch
 * failed", a socket code) stays the message, as it always was: the network
 * readers (lib/network-errors.ts) know a network failure by those words, and
 * the job-failure funnel turns them into its own sentence.
 */
export class FalRequestError extends Error {
  readonly requestId: string
  readonly status?: number
  readonly detail?: unknown
  /**
   * Whether fal itself answered that the request ended in failure (a failed
   * queue status, or an HTTP answer to the result fetch other than a gateway's
   * or a rate limit's) — as opposed to a result that could not be read, where
   * the request may have finished well and can be fetched again.
   */
  readonly ended: boolean
  /**
   * fal's own words for the failure, with the request id: the job's stored
   * detail. Absent for a network failure, whose raw words are the message and
   * are never stored as a detail (lib/job-failure.ts: they can name a host).
   */
  readonly internalDetails?: string
  constructor(requestId: string, reason: string, source: unknown, ended = false) {
    const words = `fal request failed (${requestId}): ${reason}`
    const networkWords = readableFailureText(words) !== words
    super(networkWords ? words : providerFailureSentence(statusOfFailure(source), words))
    this.name = "FalRequestError"
    this.requestId = requestId
    this.ended = ended
    if (!networkWords) this.internalDetails = words
    // A queue status can carry its failure as plain text: kept as the detail.
    if (typeof source === "string" && source.trim()) this.detail = source
    if (source && typeof source === "object") {
      const e = source as Record<string, unknown>
      if (typeof e.status === "number") this.status = e.status
      const body = e.body
      const detail = body && typeof body === "object" ? (body as Record<string, unknown>).detail : body
      if (detail !== undefined && detail !== null) this.detail = detail
    }
  }
}

/** The HTTP status a failure signal carried (a thrown `ApiError`), or undefined (a queue status, a plain string). */
function statusOfFailure(source: unknown): number | undefined {
  const status = source && typeof source === "object" ? (source as { status?: unknown }).status : undefined
  return typeof status === "number" ? status : undefined
}

/**
 * A wait for fal's answer that ran out (the polls, or the wall clock): fal
 * said nothing of the request, which may still finish. Its `message` is the
 * sentence a person reads and `internalDetails` the stored detail, with the
 * request id. Not a {@link FalRequestError}: that one is fal's own answer.
 */
export class FalWaitTimedOutError extends Error {
  readonly requestId: string
  readonly internalDetails: string
  constructor(requestId: string, waited: string) {
    super(PROVIDER_TIMED_OUT_MESSAGE)
    this.name = "FalWaitTimedOutError"
    this.requestId = requestId
    this.internalDetails = `fal request failed (${requestId}): timed out after ${waited}`
  }
}

/** HTTP statuses of a result fetch that say nothing of the request itself (a gateway or a rate limit in the way). */
const TRANSIENT_RESULT_STATUSES: ReadonlySet<number> = new Set([408, 429, 502, 503, 504])

/** Whether a failed result fetch is fal's own answer that the request ended in failure (an HTTP status that is not a transient one). */
function resultAnswerEndsRequest(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status
  return typeof status === "number" && !TRANSIENT_RESULT_STATUSES.has(status)
}

/**
 * Shared dispatch envelope for fal queue requests:
 * `submit` → `fireOnTaskCreated(request_id)` (BEFORE polling, so a worker crash
 * mid-poll still leaves the row recoverable by the reconcile cron) → poll
 * `status` until `COMPLETED` → `result`. Returns the RAW `result.data`
 * untouched so each caller keeps its own output-shape handling via
 * `extractFalUrl`.
 */
export async function runFalRequest(opts: {
  endpoint: string
  input: Record<string, unknown>
  label: string
  /**
   * What the content check reads of `input` before it is submitted
   * (lib/content-check-send.ts): the fields to check, or `exempt` with the
   * reason. Required, so no send can leave it unsaid. A resumed request was
   * checked when it was submitted and is not checked again.
   */
  contentCheck: SupplierSendCheck
  reconcileOpts?: ReconcileOpts
  /** Poll cadence override (ms). Defaults to 3000; pass 0 in tests. */
  pollIntervalMs?: number
  /** For a lane the nodaro.ai connection cannot run: the missing-key message must not offer it. */
  keyCoverage?: ProviderKeyCoverage
  /**
   * A request this run already submitted (a retry of the same job): it is
   * polled and its result fetched, and nothing is submitted again. Absent:
   * a new request is submitted (every caller but Gemini Omni Flash 1.2 Extend).
   */
  resumeRequestId?: string
  /** Told the request id right after a NEW submit, before any poll: where a caller persists it for a retry. */
  onSubmitted?: (requestId: string) => Promise<void>
  /**
   * How many status reads in a row may fail (a network blip, a 5xx) before
   * the poll gives up: each failed read waits one interval and is tried
   * again. Absent: 0 — the first failed read throws, as it always has.
   */
  statusErrorRetries?: number
  /**
   * Send this endpoint's submit once: an ambiguous outcome (502 / 503 / 504,
   * a network failure) is not re-sent by the SDK and throws
   * {@link FalSubmitAmbiguousError} ({@link SUBMIT_ONCE_ENDPOINTS}). Absent:
   * the SDK's own retry, as it always was.
   */
  submitOnce?: boolean
  /** The most status polls before the wait gives up. Absent: 600 (30 minutes at the default cadence). */
  maxPolls?: number
  /**
   * The longest the wait may run, wall clock, from the first poll: past it the
   * wait gives up as when the polls run out (a slow status read cannot stretch
   * it). Absent: bounded by `maxPolls` only, as it always was.
   */
  maxWaitMs?: number
}): Promise<{ output: unknown; requestId: string }> {
  ensureConfigured(opts.keyCoverage)
  if (opts.submitOnce) markSubmitOnce(opts.endpoint)

  let requestId: string
  if (opts.resumeRequestId) {
    requestId = opts.resumeRequestId
  } else {
    // The content check sees what is really sent and answers the texts to send; a block stops here, nothing submitted.
    const input = await checkSupplierSend("fal", opts.input, opts.contentCheck, { jobId: sendJobIdOf(opts.reconcileOpts) })
    const submitted = await fal.queue.submit(opts.endpoint, { input })
    requestId = (submitted as { request_id: string }).request_id
    if (opts.onSubmitted) await opts.onSubmitted(requestId)
    await fireOnTaskCreated(opts.reconcileOpts, requestId, opts.label)
  }

  const interval = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const statusErrorRetries = opts.statusErrorRetries ?? 0
  let statusErrors = 0

  const maxPolls = opts.maxPolls ?? MAX_POLLS
  const waitStarted = Date.now()
  const pastDeadline = (): boolean => opts.maxWaitMs !== undefined && Date.now() - waitStarted >= opts.maxWaitMs
  const drops = pollDrops()
  for (let i = 0; i < maxPolls && !pastDeadline(); i++) {
    let statusResp: { status: string; error?: unknown } | undefined
    try {
      // A status read is idempotent: a short network drop is ridden out
      // (poll-read.ts), on top of the SDK's own retries of it.
      const read = await pollRead(drops, { provider: "fal", operation: "queue.status" }, () => fal.queue.status(opts.endpoint, { requestId }))
      if (read !== POLL_MISSED) {
        statusResp = read as { status: string; error?: unknown }
        statusErrors = 0
      }
    } catch (err) {
      if (++statusErrors > statusErrorRetries) throw err
    }

    if (statusResp?.status === "COMPLETED") {
      try {
        const result = (await fal.queue.result(opts.endpoint, { requestId })) as {
          data: unknown
        }
        return { output: result.data, requestId }
      } catch (err) {
        throw new FalRequestError(requestId, falFailureReason(err, "result fetch failed"), err, resultAnswerEndsRequest(err))
      }
    }

    // Defensive: the published types only cover IN_QUEUE/IN_PROGRESS/COMPLETED,
    // but the REST queue can surface a terminal error status. Treat anything
    // that isn't a known in-flight status as a failure.
    if (statusResp?.status === "ERROR" || statusResp?.status === "FAILED") {
      throw new FalRequestError(requestId, falFailureReason(statusResp.error, statusResp.status), statusResp.error, true)
    }

    await pollPause(interval)
  }

  throw new FalWaitTimedOutError(requestId, pastDeadline() ? `${Math.round((opts.maxWaitMs ?? 0) / 1000)} s` : `${maxPolls} polls`)
}

/**
 * Single non-blocking status check for the RECONCILE path (NOT the live submit→
 * poll→result loop in `runFalRequest`). Given a persisted `requestId` + the fal
 * `endpoint`, checks the queue status once and normalizes the three terminal/
 * in-flight outcomes the reconcile handler dispatches on:
 *
 *   - `COMPLETED` → fetch `queue.result` and return `{ status: "COMPLETED", output }`.
 *     If `result()` itself throws, the job is done on fal's side but the output
 *     is unfetchable — that's TERMINAL (`{ status: "ERROR", error }`), not a
 *     transient retry, so reconcile fails+refunds rather than looping forever.
 *   - `ERROR`/`FAILED` (the REST queue can surface a terminal error status the
 *     published `QueueStatus` union doesn't type) → `{ status: "ERROR", error }`.
 *   - `IN_QUEUE`/`IN_PROGRESS`/anything else → `{ status: "pending" }` (still
 *     running; reconcile bumps attempts and re-checks next tick).
 *   - A thrown `status()` call (network blip, 5xx) → `{ status: "pending", error }`
 *     so reconcile BUMPS (transient) rather than refunding — mirrors how
 *     `reconcileReplicateJob` treats a failed status fetch (`fetch → null → bump`).
 */
export async function fetchFalRequestStatus(
  endpoint: string,
  requestId: string,
): Promise<{ status: "COMPLETED" | "ERROR" | "pending"; output?: unknown; error?: string }> {
  ensureConfigured()

  let statusResp: { status: string; error?: unknown }
  try {
    statusResp = (await fal.queue.status(endpoint, { requestId })) as {
      status: string
      error?: unknown
    }
  } catch (err) {
    // Transient (network/5xx) — leave the row in flight for the next tick.
    return { status: "pending", error: err instanceof Error ? err.message : String(err) }
  }

  const status = statusResp.status

  if (status === "COMPLETED") {
    try {
      const result = (await fal.queue.result(endpoint, { requestId })) as { data: unknown }
      return { status: "COMPLETED", output: result.data }
    } catch (err) {
      // Terminal: fal reported COMPLETED but the result is unfetchable. Treat
      // as a failure (fail+refund) rather than bumping toward exhaustion.
      return { status: "ERROR", error: falFailureReason(err, "result fetch failed") }
    }
  }

  if (status === "ERROR" || status === "FAILED") {
    return { status: "ERROR", error: falFailureReason(statusResp.error, status) }
  }

  // IN_QUEUE / IN_PROGRESS / any other in-flight status — still running.
  return { status: "pending" }
}

/**
 * Extract a media URL from fal's various output shapes. fal returns the URL
 * nested under a typed key depending on the endpoint:
 *   video → `{ video: { url } }`
 *   image (single) → `{ image: { url } }`
 *   image (batch)  → `{ images: [{ url }, ...] }` (first is the primary)
 *   audio → `{ audio: { url } }`
 * Throws on any unrecognized shape so a silent provider change is loud.
 */
export function extractFalUrl(output: unknown): string {
  if (output && typeof output === "object") {
    const obj = output as Record<string, unknown>

    const single = (v: unknown): string | undefined => {
      if (v && typeof v === "object") {
        const url = (v as { url?: unknown }).url
        if (typeof url === "string") return url
      }
      return undefined
    }

    const fromVideo = single(obj.video)
    if (fromVideo) return fromVideo

    if (Array.isArray(obj.images) && obj.images.length > 0) {
      const fromImages = single(obj.images[0])
      if (fromImages) return fromImages
    }

    const fromImage = single(obj.image)
    if (fromImage) return fromImage

    const fromAudio = single(obj.audio)
    if (fromAudio) return fromAudio
  }

  throw new Error(
    `Unexpected fal output shape: ${JSON.stringify(output).slice(0, 200)}`,
  )
}
