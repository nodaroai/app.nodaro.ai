/**
 * A followed Extend Video's provider task (decided 2026-12-10).
 *
 * A tail recipe whose continuation is made through its generation model's own
 * send (no `transport` of its own, {@link extendResumesProviderTask}) stores
 * the provider's task id on its job as soon as the provider returns it, under
 * the kind its poll reads ({@link EXTEND_TASK_KINDS}). The task's result is
 * the RAW extension, never the deliverable, so the run first keeps beside it,
 * in the job's `input_data` under a server-only key ({@link EXTEND_SENT_KEY}),
 * what the rest of the run needs to finish it from the job alone
 * ({@link ExtendSentRecord}): the source it continues, the seconds and
 * resolution that were sent, and the environment that sent it (every
 * environment's reconcile reads the one job database). The record is written BEFORE the send, and a run
 * whose record could not be written passes no task hook, so a stored task id
 * always has its record. Only a worker where `EXTEND_VIDEO_STORES_TASK` is on
 * writes them (off by default, lib/extend-video-stores-task-setting.ts); every
 * reader below is in place either way, so a release with the readers ships
 * before any writer is turned on.
 *
 * Who reads it:
 *  - the video worker: a job picked again whose row holds such a task runs its
 *    handler with that task ({@link isFollowedExtendTaskRow}), never the
 *    inline reconcile, which would deliver the raw extension;
 *  - the extend handler (`workers/handlers/video-ai.ts`): it polls that task,
 *    then stitches and delivers, and never sends again;
 *  - the reconcile (`lib/reconcile/extend-video.ts`): a job whose worker is
 *    gone is queued again once to be finished, never delivered raw.
 *
 * Pure: the worker, the reconcile, the handler and their tests read it.
 */
import { canonicalVideoProvider } from "@nodaro/shared/models"
import { isTailRecipeProvider, TAIL_RECIPES } from "./extend-recipe.js"

/** The server-only `input_data` key the record is kept under (a `__` key: never in a non-admin read). */
export const EXTEND_SENT_KEY = "__extendSent"

/**
 * The queue-payload flag of a job the reconcile queued again only to finish
 * its stored task (`lib/reconcile/extend-video.ts`): it carries no request to
 * send, so a task the provider failed is not taken off it (its retries read
 * the same failure, and it fails and is refunded).
 */
export const EXTEND_RESUME_ONLY_KEY = "extendResumeOnly"

/** Whether a queue payload is one the reconcile queued only to finish its task. */
export function extendResumeOnly(data: unknown): boolean {
  return !!data && typeof data === "object" && (data as Record<string, unknown>)[EXTEND_RESUME_ONLY_KEY] === true
}

/** The job type every reader keys on: the queue name, which the pickup writes into `job_type`. */
export const EXTEND_VIDEO_JOB_TYPE = "extend-video"

/**
 * The kinds a followed extend's task is stored under: the generation model's
 * own (`providerKindForVideoModel`), both polled on KIE's record-info endpoint.
 * A task under any other kind is not one this lane stored (a routed run's is
 * the route's, `resumesRoutedTask`).
 */
export const EXTEND_TASK_KINDS: ReadonlySet<string> = new Set(["kie-standard", "kie-long-video"])

/** What a followed extend's remaining steps need, kept on its job before the send. */
export interface ExtendSentRecord {
  /** The Extend Video provider (canonical id). */
  readonly provider: string
  /** The model the continuation was generated on (`TAIL_RECIPES[provider].genModel`). */
  readonly genModel: string
  /** The source the run continues: the url the run named. */
  readonly sourceUrl: string
  /** The source's picture length the run was priced and settled on, in seconds. */
  readonly pictureSec: number
  /** The seconds of the source's end that were sent. */
  readonly sentSec: number
  /** The seconds the run adds (and is billed for). */
  readonly addedSec: number
  /** The resolution the continuation was generated at. */
  readonly resolution: string
  /**
   * The environment whose worker sent it (`getRuntimeEnv`): only that
   * environment's reconcile finishes it. None reads as production's, as a
   * row with no environment does (`lib/runtime-env.ts`).
   */
  readonly env?: string
  /** When the record was written, just before the send: the reconcile's bound on a held job counts from its newest stamp. */
  readonly sentAt?: string
  /** When the reconcile queued the job again to finish it (once: `lib/reconcile/extend-video.ts`). */
  readonly requeuedAt?: string
  /**
   * The text the job's pickup judged for its privacy (`queuedPromptText` of
   * the queued payload: the effective prompt, its negative in an "Avoid:"
   * line), which the job's stored input does not hold. A requeue's entry
   * carries it, so its pickup judges the same text.
   */
  readonly prompt?: string
}

/**
 * Whether an Extend Video provider's run stores its provider task and resumes
 * it: a tail recipe that generates through its model's own send (no
 * `transport`). Every Seedance 2.x extend, HappyWan's, HappyWan Prime's and
 * Kling 4.0's; not Gemini Omni Flash 1.2's (its own lane keeps its request on
 * the queue entry instead). A retired id answers for the provider it became.
 * Over every recipe id the stop rule follows exactly these
 * (`followsStartedRunToEnd`, held equal by `lib/__tests__/extend-sent-task.test.ts`).
 */
export function extendResumesProviderTask(provider: unknown): boolean {
  if (typeof provider !== "string") return false
  const canonical = canonicalVideoProvider(provider)
  return typeof canonical === "string" && isTailRecipeProvider(canonical) && TAIL_RECIPES[canonical].transport === undefined
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0

/** The record kept on a job's `input_data`, or undefined when there is none (or it is not whole). */
export function extendSentRecordOf(input: unknown): ExtendSentRecord | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined
  const r = (input as Record<string, unknown>)[EXTEND_SENT_KEY]
  if (!r || typeof r !== "object" || Array.isArray(r)) return undefined
  const v = r as Record<string, unknown>
  if (!text(v.provider) || !text(v.genModel) || !text(v.sourceUrl) || !text(v.resolution)) return undefined
  if (!positive(v.pictureSec) || !positive(v.sentSec) || !positive(v.addedSec)) return undefined
  return {
    provider: v.provider,
    genModel: v.genModel,
    sourceUrl: v.sourceUrl,
    pictureSec: v.pictureSec,
    sentSec: v.sentSec,
    addedSec: v.addedSec,
    resolution: v.resolution,
    ...(text(v.env) ? { env: v.env } : {}),
    ...(text(v.sentAt) ? { sentAt: v.sentAt } : {}),
    ...(text(v.requeuedAt) ? { requeuedAt: v.requeuedAt } : {}),
    ...(text(v.prompt) ? { prompt: v.prompt } : {}),
  }
}

/** `input` with the record set (a copy; never mutates `input`). */
export function withExtendSentRecord(input: unknown, record: ExtendSentRecord): Record<string, unknown> {
  const base = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  return { ...base, [EXTEND_SENT_KEY]: record }
}

/** The columns {@link isFollowedExtendTaskRow} reads. */
export interface ExtendTaskRow {
  readonly job_type?: unknown
  readonly provider_kind?: unknown
  readonly provider_task_id?: unknown
  readonly input_data?: unknown
}

/**
 * Whether a job's saved task is a followed extend's: an Extend Video job
 * (`jobName`, the queue name, when the caller has it; else the row's
 * `job_type`), a task id under one of {@link EXTEND_TASK_KINDS}, and a
 * provider that stores its task ({@link extendResumesProviderTask}) — read
 * from the record, else the job's own `provider`. Such a task's result is the
 * raw extension: only the extend's own steps may deliver it.
 */
export function isFollowedExtendTaskRow(row: ExtendTaskRow | null | undefined, jobName?: string): boolean {
  if (!row) return false
  if ((jobName ?? row.job_type) !== EXTEND_VIDEO_JOB_TYPE) return false
  if (!text(row.provider_task_id)) return false
  if (typeof row.provider_kind !== "string" || !EXTEND_TASK_KINDS.has(row.provider_kind)) return false
  const input = row.input_data && typeof row.input_data === "object" ? (row.input_data as Record<string, unknown>) : undefined
  return extendResumesProviderTask(extendSentRecordOf(input)?.provider ?? input?.provider)
}
