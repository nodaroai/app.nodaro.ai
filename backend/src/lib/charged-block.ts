/**
 * THE KEPT-CHARGE MARK on a job (migration 940, decided 2026-12-09): a job
 * whose RESULT the content check blocked under `enforce`, on a deployment with
 * credits, fails as any blocked result does but keeps its charge.
 *
 * The one module that names the mark's two columns (`charged-block-census.test.ts`
 * holds it):
 *   - `billing_charged_block`: the failed job keeps its charge;
 *   - `charged_block_replay`: the completion's own settlement inputs
 *     (`HeldCommitReplay`), so a settle a crash interrupted is finished with
 *     the same figures, and beside them (`keptHoldId`) the usage log the
 *     charge is kept on: the job's own reservation, reserved when the result
 *     was blocked. That one hold decides what came of the charge, for the
 *     settle, the sweep, an admin's refund and the admin list alike.
 *
 * Rules:
 *   - the mark is written ONLY by the content check's result block, in the same
 *     compare-and-set that fails the job (`lib/job-policy-gate.ts`, through
 *     {@link chargedBlockMark}); a completion's or a block's own columns never
 *     carry it ({@link withoutChargedBlockMark});
 *   - it is never cleared: a deliberate platform refund (`billing_force_refund`,
 *     a run's release) wins over it, in every reader ({@link keepsCharge});
 *   - a database without the columns yet (staging runs ahead of production's
 *     migrations) holds no mark: every read answers "not kept".
 */
import { supabase } from "./supabase.js"
import { isMissingColumnError } from "./postgrest-errors.js"
import { HELD_COMMIT_REPLAY_KEYS, type HeldCommitReplay } from "./job-policy.js"

const MARK = "billing_charged_block"
const REPLAY = "charged_block_replay"
/** The kept hold's usage-log id, kept in the replay's object beside its keys (never one of them). */
const HOLD = "keptHoldId"

/** The completion's settlement inputs as the mark keeps them: the replay keys only, each as it was set. */
export function chargedBlockReplayOf(commit: HeldCommitReplay | undefined): HeldCommitReplay {
  const out: Record<string, unknown> = {}
  for (const key of HELD_COMMIT_REPLAY_KEYS) {
    const value = commit?.[key]
    if (value !== undefined) out[key] = value
  }
  return out as HeldCommitReplay
}

/** The columns that mark a failed job as keeping its charge on `holdId`. Only the content check's result block writes them. */
export function chargedBlockMark(commit: HeldCommitReplay | undefined, holdId: string): Record<string, unknown> {
  return { [MARK]: true, [REPLAY]: { ...chargedBlockReplayOf(commit), [HOLD]: holdId } }
}

/** `fields` without the mark's columns; the same object when it holds neither (the usual case). */
export function withoutChargedBlockMark<T extends Record<string, unknown>>(fields: T): T {
  if (!(MARK in fields) && !(REPLAY in fields)) return fields
  const { [MARK]: _mark, [REPLAY]: _replay, ...rest } = fields
  void _mark
  void _replay
  return rest as T
}

/** Whether a row's mark keeps its charge: marked, failed, and no deliberate refund overriding it. */
export function keepsCharge(row: { status?: unknown; billing_charged_block?: unknown; billing_force_refund?: unknown } | null | undefined): boolean {
  return row?.status === "failed" && row[MARK] === true && row.billing_force_refund !== true
}

/** A failed job's mark, as its settle reads it. */
export interface ChargedBlockRow {
  readonly status: string
  /** The mark holds: the charge is kept ({@link keepsCharge}). */
  readonly kept: boolean
  /** The mark is written, whether or not a deliberate refund overrides it. */
  readonly marked: boolean
  /** The completion's settlement inputs kept with the mark (`{}` when it kept none: a managed hold settles itself). */
  readonly replay: HeldCommitReplay
  /** The usage log the charge is kept on ({@link keptHoldOf}). */
  readonly keptHoldId: string | null
  readonly usageLogId: string | null
  readonly workflowExecutionId: string | null
  readonly errorHint: unknown
}

/**
 * The job's mark, or null when the job is gone or the database has no mark
 * yet. Throws on any other read error (the caller tries again later).
 */
export async function readChargedBlock(jobId: string): Promise<ChargedBlockRow | null> {
  // trash-read: a kept charge is settled whether or not its job was moved to the Trash.
  const { data, error } = await supabase
    .from("jobs")
    .select(`status, ${MARK}, ${REPLAY}, billing_force_refund, usage_log_id, workflow_execution_id, error_hint`)
    .eq("id", jobId)
    .maybeSingle()
  if (error) {
    if (isMissingColumnError(error)) return null
    throw new Error(`job ${jobId}: reading its kept charge failed: ${error.message}`)
  }
  if (!data) return null
  const row = data as unknown as Record<string, unknown>
  const replay = row[REPLAY]
  return {
    status: String(row.status),
    kept: keepsCharge(row),
    marked: row[MARK] === true,
    replay: replay && typeof replay === "object" && !Array.isArray(replay) ? chargedBlockReplayOf(replay as HeldCommitReplay) : {},
    keptHoldId: holdIdOf(replay),
    usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : null,
    workflowExecutionId: typeof row.workflow_execution_id === "string" ? row.workflow_execution_id : null,
    errorHint: row.error_hint ?? null,
  }
}

/**
 * The usage log a marked job's charge is kept on: the one its mark names, else
 * (a mark written without it) the job's own reservation, which the plan
 * required to be the kept hold.
 */
export function keptHoldOf(row: Pick<ChargedBlockRow, "keptHoldId" | "usageLogId">): string | null {
  return row.keptHoldId ?? row.usageLogId
}

function holdIdOf(replay: unknown): string | null {
  const id = replay && typeof replay === "object" && !Array.isArray(replay) ? (replay as Record<string, unknown>)[HOLD] : undefined
  return typeof id === "string" && id !== "" ? id : null
}

/**
 * The hold each marked job's charge is kept on ({@link keptHoldOf}), for
 * Admin → Content Check's list. A job without the mark, or a database
 * without it yet, has none. Throws on any other read error.
 */
export async function readKeptHolds(jobIds: readonly string[]): Promise<Map<string, string>> {
  const holds = new Map<string, string>()
  if (jobIds.length === 0) return holds
  // trash-read: an open kept charge is listed whether or not its job was moved to the Trash.
  const { data, error } = await supabase.from("jobs").select(`id, ${MARK}, ${REPLAY}, usage_log_id`).in("id", [...jobIds])
  if (error) {
    if (isMissingColumnError(error)) return holds
    throw new Error(`the kept holds could not be read: ${error.message}`)
  }
  for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
    if (row[MARK] !== true || typeof row.id !== "string") continue
    const hold = keptHoldOf({ keptHoldId: holdIdOf(row[REPLAY]), usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : null })
    if (hold) holds.set(row.id, hold)
  }
  return holds
}

/**
 * Whether a FAILED job keeps its charge (a settle that ends a failed job at 0
 * asks this first, and bills a kept one as delivered). False on a database
 * without the mark yet. Throws on any other read error.
 */
export async function jobKeepsCharge(jobId: string): Promise<boolean> {
  // trash-read: a job's settlement reads its mark whether or not the job was moved to the Trash.
  const { data, error } = await supabase.from("jobs").select(`status, ${MARK}, billing_force_refund`).eq("id", jobId).maybeSingle()
  if (error) {
    if (isMissingColumnError(error)) return false
    throw new Error(`job ${jobId}: reading whether it keeps its charge failed: ${error.message}`)
  }
  return keepsCharge(data as Record<string, unknown> | null)
}
