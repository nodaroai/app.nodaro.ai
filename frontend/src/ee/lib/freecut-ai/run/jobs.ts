/**
 * The paid work of a run, as platform jobs: started only when they will be
 * used, followed to their end, and cancelled when the run ends early. Also the
 * small waiting helpers every part of a run shares.
 */
import type { MessageKey } from "@/lib/i18n"
import { InsufficientCreditsError, RunPartRefusedError, cancelJob, getJobStatusLean, withJobHeaders } from "@/lib/api"
import { EditorLinkError } from "../editor-link"
import { RunFailed, RunStopped } from "./types"

export const JOB_POLL_MS = 1500

export function checkStop(signal: AbortSignal) {
  if (signal.aborted) throw new RunStopped()
}

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new RunStopped())
    const onAbort = () => {
      clearTimeout(timer)
      reject(new RunStopped())
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, Math.max(0, ms))
    signal.addEventListener("abort", onAbort, { once: true })
  })
}

/** A promise that settles as given, or ends with RunStopped once the run is stopped. */
export function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new RunStopped())
    const onAbort = () => reject(new RunStopped())
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

export class JobTimedOut extends Error {}

/** What a failed job or run node carries beside its words: a step a deployment's wallet declined says why there (`walletRefusalOf`). */
export interface JobFailedFacts {
  /** The job's credits hint (`error_hint`). */
  readonly errorHint?: unknown
  /** A run node's code and kept refusal (`errorCode`, `walletRefusal`). */
  readonly errorCode?: string
  readonly walletRefusal?: unknown
}

/** A job that failed for good: its sentence, with the provider's words when it had any. */
export class JobFailed extends Error {
  readonly errorHint?: unknown
  readonly errorCode?: string
  readonly walletRefusal?: unknown
  constructor(
    message: string,
    readonly errorDetail?: string,
    facts: JobFailedFacts = {},
  ) {
    super(message)
    this.name = "JobFailed"
    if (facts.errorHint !== undefined && facts.errorHint !== null) this.errorHint = facts.errorHint
    if (facts.errorCode !== undefined) this.errorCode = facts.errorCode
    if (facts.walletRefusal !== undefined) this.walletRefusal = facts.walletRefusal
  }
}

/** A job whose status cannot be read (signed out): it may still run, so it stays open to be cancelled. */
export class JobUnreadable extends Error {
  constructor() {
    super("unreadable")
    this.name = "JobUnreadable"
  }
}

const statusOf = (error: unknown) => (error as { status?: unknown } | null)?.status

/** A job's output once it completes. Throws when it fails, is gone, or takes too long. */
export async function waitForJob(jobId: string, signal: AbortSignal, timeoutMs: number): Promise<Record<string, unknown>> {
  const end = Date.now() + timeoutMs
  for (;;) {
    checkStop(signal)
    try {
      const job = await getJobStatusLean(jobId)
      if (job.status === "completed") return (job.output_data ?? {}) as Record<string, unknown>
      if (job.status === "failed" || job.status === "cancelled") throw new JobFailed(job.error_message ?? "failed", job.error_detail ?? undefined, { errorHint: job.error_hint })
    } catch (error) {
      if (error instanceof JobFailed) throw error
      const status = statusOf(error)
      // A job this person cannot see, or one that is gone, will not come back.
      if (status === 403 || status === 404 || status === 410) throw new JobFailed(String(status))
      // Signed out: the job may still be running, so it stays open to be cancelled.
      if (status === 401) throw new JobUnreadable()
      // Anything else (the API restarting, the network) is waited out, up to the job's own deadline.
    }
    if (Date.now() > end) throw new JobTimedOut()
    await pause(JOB_POLL_MS, signal)
  }
}

/** The provider's words a failed step carries, for the panel to show under its sentence. */
export const wordsOf = (error: unknown): string | undefined =>
  error instanceof JobFailed && error.errorDetail
    ? error.errorDetail
    : error instanceof RunFailed
      ? error.detail
      : error instanceof RunPartRefusedError
        ? error.message
        : undefined

/** Why an agent's run was refused a job, in words the person reads: the server's reason (`details.reason`), grouped. */
const PART_REFUSED: Readonly<Record<string, MessageKey>> = {
  not_in_plan: "freecutAi.partRefused.notQuoted",
  zero_hold: "freecutAi.partRefused.notQuoted",
  not_a_run_route: "freecutAi.partRefused.notQuoted",
  part_spent: "freecutAi.partRefused.spent",
  total_spent: "freecutAi.partRefused.spent",
  not_live: "freecutAi.partRefused.ended",
  session_closed: "freecutAi.partRefused.ended",
  not_this_panel: "freecutAi.partRefused.ended",
  // Runs were turned off on the server while this one went: it is over, as the heartbeat will say too.
  runs_off: "freecutAi.partRefused.ended",
}

/** The reasons a job of an agent's run is refused that mean the run itself is no longer going on the server. */
const RUN_GONE: ReadonlySet<string> = new Set(["not_live", "session_closed", "not_this_panel", "runs_off"])

/** A job refused because the agent's run is no longer going (stopped, interrupted, its session ended, runs turned off): the run stops rather than try each step left. */
export const runGone = (error: unknown): boolean => error instanceof RunPartRefusedError && RUN_GONE.has(error.reason)

/**
 * The job routes an agent's run is held to (the server's part → route table,
 * `backend/src/ee/lib/editor-agent/run-parts.ts`, held equal by a test): its
 * label goes on requests to these only, as the server refuses it anywhere else.
 */
export const RUN_PART_ROUTES: ReadonlySet<string> = new Set([
  "/v1/llm/structured",
  "/v1/transcribe",
  "/v1/podcast-pack",
  "/v1/edit-plan",
  "/v1/suno/generate",
  "/v1/generate-image",
  "/v1/trim-video",
  "/v1/video-to-video",
  "/v1/speaker-frames",
  "/v1/camera-switch",
])

/** What the panel says about an error from a route, a job or the editor. */
export function keyOf(error: unknown): MessageKey {
  if (error instanceof RunFailed) return error.key
  if (error instanceof RunPartRefusedError) return PART_REFUSED[error.reason] ?? "freecutAi.partRefused.notQuoted"
  if (error instanceof InsufficientCreditsError) return "freecutAi.noCredits"
  if (error instanceof JobTimedOut) return "freecutAi.tooSlow"
  if (error instanceof JobFailed) return "freecutAi.jobFailed"
  if (error instanceof JobUnreadable) return "freecutAi.signedOut"
  if (error instanceof EditorLinkError) return "freecutAi.editorNoAnswer"
  return "freecutAi.unexpected"
}

/** How a run names its job requests, and hears of each job it started (an agent's run; none for the person's own). */
export interface RunJobLabel {
  /** The headers each job request of the run carries (`withJobHeaders`). */
  readonly headers?: () => Readonly<Record<string, string>> | null
  /** Each job the run started, by its id. */
  readonly onJob?: (jobId: string) => void
}

/**
 * The jobs a run started that are still open: cancelled when the run ends
 * before they are used. A job whose id arrives after the end is cancelled at once.
 * Every job request of the run goes through `start` or `call`, which name it
 * with the run's label (an agent's run) and report its id.
 */
export class RunJobs {
  private readonly open = new Set<string>()
  private ended = false

  constructor(
    private readonly signal: AbortSignal,
    private readonly label: RunJobLabel = {},
  ) {}

  /** One job request of the run, named with its label; its job is reported, not followed (a call that answers at once, or one followed elsewhere). */
  async call<T extends { readonly jobId: string }>(begin: () => Promise<T>): Promise<T> {
    const answer = await withJobHeaders(this.label.headers?.(), begin, RUN_PART_ROUTES)
    this.label.onJob?.(answer.jobId)
    return answer
  }

  async start(begin: () => Promise<{ jobId: string }>): Promise<string> {
    const { jobId } = await this.call(begin)
    if (this.ended) {
      void cancelJob(jobId).catch(() => undefined)
      throw new RunStopped()
    }
    this.open.add(jobId)
    return jobId
  }

  /** A job that finished, or failed for good, is closed; one left by a stop or a timeout stays open to be cancelled. */
  async finish(jobId: string, timeoutMs: number): Promise<Record<string, unknown>> {
    try {
      const output = await waitForJob(jobId, this.signal, timeoutMs)
      this.open.delete(jobId)
      return output
    } catch (error) {
      if (error instanceof JobFailed) this.open.delete(jobId)
      throw error
    }
  }

  /** Start and follow one job to its output. */
  async run(begin: () => Promise<{ jobId: string }>, timeoutMs: number): Promise<Record<string, unknown>> {
    return this.finish(await this.start(begin), timeoutMs)
  }

  /**
   * A job the run stops following but does not give up on: it is not cancelled
   * when the run ends. For a paid render already with its provider, which
   * cannot be stopped and is charged when it finishes: its result is still wanted.
   */
  keep(jobId: string) {
    this.open.delete(jobId)
  }

  end() {
    this.ended = true
    for (const jobId of this.open) void cancelJob(jobId).catch(() => undefined)
    this.open.clear()
  }
}
