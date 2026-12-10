/**
 * A RESULT THE CONTENT CHECK BLOCKS KEEPS ITS CHARGE (decided 2026-12-09).
 *
 * Under `enforce`, on a deployment with credits, a job whose result the check
 * blocks with its own answer (never a check that could not answer) fails as
 * every blocked result does — its output withheld, its files deleted — but is
 * charged as its completion would have been charged. Its use-case fee is
 * refunded as on any failed run, no creator earnings are paid on it, and a
 * deliberate platform refund (`billing_force_refund`) always wins over it.
 *
 * WHICH JOBS. Only one the platform can settle exactly as its completion
 * would ({@link planKeptCharge}):
 *   - a managed (`job-once`) hold whose lane recorded its READY charge: settled
 *     at that checkpoint (migration 940's `settle_checkpointed_job_reservation`);
 *   - a job completing through the finalize funnel, with the settlement inputs
 *     of its own commit (`HeldCommitReplay`), that is not a plugin's deferred
 *     child (its parent settles it): committed through the finalize step-5
 *     settle itself (`settleFinalizedJobCredits`), with those inputs.
 * Anything else is refunded, as before.
 *
 * THE ORDER. The job is failed first, with the mark, in one compare-and-set
 * (`lib/job-policy-gate.ts`): that compare-and-set decides once, and the routed
 * and managed settles need an ended job. Then {@link keepBlockedCharge}
 * settles it. A crash between the two is finished by {@link sweepChargedBlocks}
 * (the reconcile cron) from the job's own mark; a managed hold also by the
 * managed-settlement recovery. Every settle is a compare-and-set on the hold's
 * `reserved` status, so a second settle charges nothing again.
 *
 * NEVER A REFUND ON A GUESS. A settle that does not land leaves the hold
 * reserved for the sweep, and one still open an hour later is reported
 * (`content-check-charge-not-kept`). A hold another path refunded first is
 * left refunded, its sentence corrected (it no longer says the credits are
 * kept) and reported.
 *
 * Loaded by dynamic import, and only for a block that may keep its charge: a
 * block in any other case reads nothing it did not read before. The settle is
 * handed in by the caller (the completion funnel, the reconcile pass), never
 * imported: the funnel reaches this module, so it must not reach the funnel.
 */
import { hasCredits } from "./config.js"
import { supabase } from "./supabase.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { insertAppReport } from "./app-reports.js"
import { isReadyManagedReservation } from "./managed-reservation.js"
import { isDeferredSettlementJob } from "./deferred-child-request.js"
import { keptHoldOf, readChargedBlock } from "./charged-block.js"
import { isMissingColumnError } from "./postgrest-errors.js"
import { policyBlockHint, isKeptChargeHint } from "./safety-block.js"
import { CONTENT_CHECK_BLOCK_REASON, CONTENT_CHECK_RESULT_MESSAGE } from "./content-check.js"
import type { HeldCommitReplay } from "./job-policy.js"
import type { FinalizedSettle } from "./finalized-settle.js"

/** A blocked result's kept charge: the completion's own settlement inputs (`{}` for a managed hold, which settles itself), and the hold it is kept on. */
export interface KeptChargePlan {
  readonly replay: HeldCommitReplay
  /** The job's own reservation, reserved now: the one hold that decides what came of the charge. */
  readonly holdId: string
}

/** What the completion knew (lib/content-check-result.ts `ResultCheckContext`). */
export interface KeptChargeContext {
  readonly funnel?: "finalize" | "direct"
  readonly commitReplay?: HeldCommitReplay
}

/** The job row the gate read: whether it is a plugin's deferred child. */
export interface KeptChargeRow {
  readonly parent_job_id: string | null
  readonly input_data?: Record<string, unknown> | null
}

/**
 * The figures a blocked result keeps its charge with, and the hold it keeps it
 * on, or null when it is refunded. The kept hold is the job's own reservation
 * (`jobs.usage_log_id`, the one finalize settles), and only while it is
 * reserved: a job whose link is missing or names another log keeps nothing
 * (a hold of its own beside it, a side hold, is refunded with the rest). Null
 * also when a deliberate refund is already set, or the hold cannot be settled
 * as the completion would settle it. Never throws (a read that fails refunds).
 */
export async function planKeptCharge(jobId: string, row: KeptChargeRow, ctx: KeptChargeContext): Promise<KeptChargePlan | null> {
  if (!hasCredits()) return null
  try {
    const [job, logs] = await Promise.all([
      // trash-read: the job being blocked right now, in its own completion.
      supabase.from("jobs").select("usage_log_id, billing_force_refund").eq("id", jobId).maybeSingle(),
      supabase.from("usage_logs").select("id, metadata").eq("job_id", jobId).eq("status", "reserved"),
    ])
    if (job.error || logs.error || !job.data) return null
    const jobRow = job.data as { usage_log_id?: unknown; billing_force_refund?: unknown }
    if (jobRow.billing_force_refund === true) return null
    // The job's own reservation, still reserved: the hold the charge is kept on, and the only one.
    if (typeof jobRow.usage_log_id !== "string") return null
    const log = ((logs.data ?? []) as Array<{ id?: unknown; metadata?: unknown }>).find((l) => l.id === jobRow.usage_log_id)
    if (!log) return null
    const holdId = jobRow.usage_log_id
    const metadata = log.metadata && typeof log.metadata === "object" ? (log.metadata as Record<string, unknown>) : null
    // A managed hold settles itself, at the charge its lane recorded as ready, and only then.
    if (metadata?.reservation_mode === "job-once") return isReadyManagedReservation(metadata) ? { replay: {}, holdId } : null
    // Any other hold: only with the finalize funnel's own settlement inputs, and never a plugin's deferred child.
    if (ctx.funnel !== "finalize" || !ctx.commitReplay) return null
    if (isDeferredSettlementJob({ parent_job_id: row.parent_job_id, input_data: row.input_data ?? null })) return null
    return { replay: ctx.commitReplay, holdId }
  } catch (err) {
    console.error(`[content-check] job ${jobId}: whether its blocked result keeps its charge could not be read; it is refunded: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** What {@link keepBlockedCharge} found the charge to be. */
export type KeptChargeOutcome =
  /** The kept hold is committed: the charge is kept. */
  | "kept"
  /** The kept hold is still reserved: the sweep settles it later. */
  | "pending"
  /** The kept hold is a routed run's, still reserved: its routed settlement (which reads the mark) settles it from its ledger. */
  | "routed"
  /** Another path refunded the kept hold first: the job's sentence no longer says the credits are kept (reported). */
  | "refunded"
  /** Nothing was held, or a managed hold settled at a ready charge of 0: nothing was kept, and nothing went wrong. */
  | "charged-nothing"
  /** The job carries no mark, or is not failed: it keeps no charge. */
  | "not-kept"
  /** A deliberate refund holds over the mark (an admin's refund, a run's release): the run is refunded, never charged. */
  | "refunded-by-earlier-decision"
  /** A deliberate refund holds over the mark, but the kept hold is not given back yet: the sweep finishes it. */
  | "refund-pending"
  /** The kept hold is committed although a deliberate refund holds: a settle that started before the refund landed first. Reported; the charge stands. */
  | "charged-despite-refund"
  /** The job or its holds could not be read: the sweep tries again. */
  | "read-failed"

/** One of the job's usage logs, as the kept charge reads it. */
interface Hold {
  readonly id: string
  readonly status: string
  /** Marked routed: its routed settlement settles it from its ledger. */
  readonly routed: boolean
  /** A managed hold settled at a ready charge of 0 (`job_settlement.actualCredits` 0): nothing was charged. */
  readonly settledAtZero: boolean
}

/** The job's usage logs. Null when they cannot be read. */
async function holdsOf(jobId: string): Promise<Hold[] | null> {
  const { data, error } = await supabase.from("usage_logs").select("id, status, metadata").eq("job_id", jobId)
  if (error) return null
  const logs = (data ?? []) as Array<{ id: string; status: string; metadata?: { reservation_mode?: unknown; video_route?: unknown; job_settlement?: { actualCredits?: unknown } } | null }>
  return logs.map((l) => ({
    id: l.id,
    status: l.status,
    routed: l.metadata?.reservation_mode === "video-route" || l.metadata?.video_route === true,
    settledAtZero: l.status === "refunded" && l.metadata?.reservation_mode === "job-once" && l.metadata.job_settlement?.actualCredits === 0,
  }))
}

/**
 * Where the kept hold stands (the one hold the mark names, {@link keptHoldOf}).
 * A job's other logs never decide what came of its kept charge (a separately
 * settled metered call, a side hold); they matter only when the kept hold is
 * not among the job's logs: one of them still reserved keeps the charge open
 * (never closed while something of the job is held), none means nothing is held.
 */
type KeptHoldState =
  | { readonly kind: "open" | "committed" | "refunded" | "settled-at-zero" | "unknown"; readonly hold: Hold }
  | { readonly kind: "unlinked-open" | "none" }

function keptHoldState(holds: readonly Hold[], holdId: string | null): KeptHoldState {
  const hold = holdId ? holds.find((h) => h.id === holdId) : undefined
  if (!hold) return holds.some((h) => h.status === "reserved") ? { kind: "unlinked-open" } : { kind: "none" }
  if (hold.status === "reserved") return { kind: "open", hold }
  if (hold.status === "committed") return { kind: "committed", hold }
  if (hold.status === "refunded") return { kind: hold.settledAtZero ? "settled-at-zero" : "refunded", hold }
  return { kind: "unknown", hold }
}

const stillHeld = (s: KeptHoldState) => s.kind === "open" || s.kind === "unlinked-open"

/**
 * Settle a blocked result's kept charge exactly as its completion would have
 * (finalize's step-5 settle, with the inputs kept on the job's mark), and
 * record what came of it on the check's record. Idempotent: the settle is a
 * compare-and-set on the hold's `reserved` status. Never refunds a kept
 * charge, and never throws.
 *
 * A job whose deliberate refund holds over its mark is finished as refunded
 * instead ({@link afterDeliberateRefund}): never charged by this call.
 *
 * `fromSweep`: a routed run's open hold is left to its routed settlement's own
 * retry (its backoff, its reads of the route), which reads the mark too.
 */
export async function keepBlockedCharge(
  jobId: string,
  checkId: string | null | undefined,
  opts: { readonly settle: FinalizedSettle; readonly fromSweep?: boolean },
): Promise<KeptChargeOutcome> {
  try {
    const row = await readChargedBlock(jobId)
    if (!row || row.status !== "failed" || !row.marked) {
      await recordChargeKept(jobId, checkId, false)
      return "not-kept"
    }
    const holdId = keptHoldOf(row)
    if (!row.kept) return await afterDeliberateRefund(jobId, checkId, row.errorHint, holdId)
    const before = await holdsOf(jobId)
    if (before === null) return "read-failed"
    const start = keptHoldState(before, holdId)
    if (start.kind === "open" && opts.fromSweep && start.hold.routed) return "routed"
    if (start.kind === "open") {
      // The finalize step-5 settle itself, handed in by its caller (lib/finalized-settle.ts): the loop-trim
      // add-on, a metered or measured charge, a routed settle from its ledger, a managed hold's own
      // checkpoint — each exactly as on a completion. No provider-cost fallback: the replay carries the
      // completion's own cost (`meteredCost`), and finalize's fallback is that same figure, so a result with
      // no bill settles here exactly as it would have there (never from a cost the row holds from elsewhere).
      await opts.settle({
        jobId,
        usageLogId: start.hold.id,
        workflowExecutionId: row.workflowExecutionId,
        commit: row.replay,
        providerCost: null,
      })
    }
    const after = await holdsOf(jobId)
    if (after === null) return "read-failed"
    const end = keptHoldState(after, holdId)
    if (stillHeld(end) || end.kind === "unknown") return "pending"
    if (end.kind === "settled-at-zero" || end.kind === "none") {
      await correctKeptSentence(jobId, row.errorHint, { report: false })
      await recordChargeKept(jobId, checkId, false)
      return "charged-nothing"
    }
    // Committed or refunded. Read the mark again: a deliberate refund that landed meanwhile decides how it closes.
    const now = await readChargedBlock(jobId)
    const deliberate = now !== null && now.marked && !now.kept
    if (end.kind === "committed") {
      if (deliberate) return await chargedDespiteRefund(jobId, checkId)
      await recordChargeKept(jobId, checkId, true)
      return "kept"
    }
    if (deliberate) {
      await closeDeliberateRefund(jobId, now.errorHint)
      await recordChargeKept(jobId, checkId, false)
      return "refunded-by-earlier-decision"
    }
    await correctKeptSentence(jobId, (now ?? row).errorHint, { report: true })
    await recordChargeKept(jobId, checkId, false)
    return "refunded"
  } catch (err) {
    console.error(`[content-check] job ${jobId}: settling its kept charge failed; left for the sweep: ${err instanceof Error ? err.message : String(err)}`)
    return "read-failed"
  }
}

/**
 * A marked job whose deliberate refund holds over its mark (an admin's refund,
 * a run's release): it is refunded, never charged. A kept hold still reserved
 * (a refund whose own call stopped before the hold was given back) is given
 * back here; then the job's settled metered calls and side holds are reversed
 * (each once, by the database), and its sentence corrected. A kept hold found
 * committed is a settle that started before the refund and landed first: the
 * charge stands, and it is reported, never left silent.
 */
async function afterDeliberateRefund(jobId: string, checkId: string | null | undefined, hint: unknown, holdId: string | null): Promise<KeptChargeOutcome> {
  const holds = await holdsOf(jobId)
  if (holds === null) return "read-failed"
  let state = keptHoldState(holds, holdId)
  if (stillHeld(state)) {
    const { refundReservedCreditsForJob } = await import("./credits-job-lifecycle.js")
    await refundReservedCreditsForJob(jobId)
    const again = await holdsOf(jobId)
    if (again === null) return "read-failed"
    state = keptHoldState(again, holdId)
  }
  if (stillHeld(state) || state.kind === "unknown") return "refund-pending"
  if (state.kind === "committed") return chargedDespiteRefund(jobId, checkId)
  await closeDeliberateRefund(jobId, hint)
  await recordChargeKept(jobId, checkId, false)
  return "refunded-by-earlier-decision"
}

/** A refunded kept charge's last steps: the job's settled metered calls and side holds reversed (each once), and its sentence corrected. No report. */
async function closeDeliberateRefund(jobId: string, hint: unknown): Promise<void> {
  // Never throws (lib/llm-platform-refund.ts); the database reverses each charge once, whoever asks again.
  const { refundSettledLlmCharges } = await import("./llm-platform-refund.js")
  await refundSettledLlmCharges(jobId)
  await correctKeptSentence(jobId, hint, { report: false })
}

const CHARGED_DESPITE_REFUND_KIND = "content-check-charge-kept-despite-refund"

/** A kept hold committed although a deliberate refund holds over the mark: the charge stands, recorded as kept, and reported. */
async function chargedDespiteRefund(jobId: string, checkId: string | null | undefined): Promise<KeptChargeOutcome> {
  console.error(`[ALERT] [content-check] job ${jobId}: a blocked result's kept charge was settled although a refund of it was asked; the charge stands`)
  await insertAppReport({
    node: "content-check",
    kind: CHARGED_DESPITE_REFUND_KIND,
    severity: "error",
    title: `job ${jobId}: a blocked result's kept charge was settled although a refund of it was asked (a settle already under way landed first); the charge stands — grant the credits if the refund should stand`,
    jobId,
  })
  await recordChargeKept(jobId, checkId, true)
  return "charged-despite-refund"
}

/**
 * A kept charge whose hold ended refunded: another path refunded it first (a
 * provider reconcile that failed the job in the same moment, a plugin's own
 * refund), or its managed ready charge was 0. The job is left refunded, and
 * its sentence no longer says the credits are kept. Only while the job still
 * carries the kept sentence's hint; a refund by another path is reported
 * once, a charge of 0 is not (nothing went wrong).
 */
async function correctKeptSentence(jobId: string, hint: unknown, opts: { readonly report: boolean }): Promise<void> {
  if (!isKeptChargeHint(hint)) return
  const { error } = await supabase
    .from("jobs")
    .update({
      error_message: CONTENT_CHECK_RESULT_MESSAGE,
      error_hint: policyBlockHint(CONTENT_CHECK_BLOCK_REASON, CONTENT_CHECK_RESULT_MESSAGE, "result"),
    })
    .eq("id", jobId)
    .eq("status", "failed")
  if (error) console.error(`[content-check] job ${jobId}: its sentence could not be corrected after its kept charge was refunded: ${error.message}`)
  if (!opts.report) return
  await insertAppReport({
    node: "content-check",
    kind: "content-check-charge-refunded",
    severity: "warning",
    title: `job ${jobId}: a blocked result's kept charge was refunded by another path first; left refunded`,
    jobId,
  })
}

/**
 * The check's record says whether its blocked result kept its charge, and the
 * report of the charge while it was open, if any, is resolved: it is closed
 * now. Best effort (logged).
 */
async function recordChargeKept(jobId: string, checkId: string | null | undefined, kept: boolean): Promise<void> {
  const table = supabase.from("content_checks" as "assets") as unknown as {
    update(values: { charge_kept: boolean }): {
      eq(column: string, value: string): { eq(column: string, value: string): { eq(column: string, value: string): PromiseLike<{ error: { message: string } | null }> } }
    }
  }
  const { error } = checkId
    ? await table.update({ charge_kept: kept }).eq("id", checkId).eq("job_id", jobId).eq("hook", "result")
    : await table.update({ charge_kept: kept }).eq("job_id", jobId).eq("hook", "result").eq("decision", "blocked")
  if (error) {
    console.warn(`[content-check] job ${jobId}: whether its charge was kept was not recorded: ${error.message}`)
    return
  }
  const reports = supabase.from("app_reports" as "assets") as unknown as {
    update(values: { status: "resolved" }): {
      eq(column: string, value: string): { eq(column: string, value: string): { in(column: string, values: readonly string[]): PromiseLike<{ error: { message: string } | null }> } }
    }
  }
  const resolved = await reports.update({ status: "resolved" }).eq("kind", NOT_KEPT_KIND).eq("job_id", jobId).in("status", ["new", "reviewed"])
  if (resolved.error) console.warn(`[content-check] job ${jobId}: the report of its open kept charge could not be resolved: ${resolved.error.message}`)
}

/** How long the sweep leaves a block's own settle to finish first (an admin's action waits as long). */
export const KEPT_CHARGE_SWEEP_GRACE_MS = 5 * 60_000
/** The most open kept charges one sweep tries (due ones only, never-tried first). */
export const KEPT_CHARGE_SWEEP_LIMIT = 50

// ---------------------------------------------------------------------------
// THE POLICY FOR A KEPT CHARGE WHOSE SETTLE DOES NOT LAND — the one place it
// lives (decided 2026-12-10: keep retrying, and give admins an action).
//   - It is never given up on and never refunded automatically: the sweep
//     tries it again, each time later as it ages (keptChargeRetryDelayMs).
//   - Once it has been open KEPT_CHARGE_REPORT_AFTER_MS, it is reported
//     (`content-check-charge-not-kept`), and the report is brought back as new
//     at most once every KEPT_CHARGE_REPORT_EVERY_MS while it stays open, so an
//     alert nobody saw repeats; it is resolved when the charge closes.
//   - An admin may settle it now, or refund it, from Admin → Content Check.
// ---------------------------------------------------------------------------

/** How long after its block a kept charge still open is reported. */
export const KEPT_CHARGE_REPORT_AFTER_MS = 60 * 60_000
/** How often the report of a kept charge still open is brought back. */
export const KEPT_CHARGE_REPORT_EVERY_MS = 24 * 60 * 60_000

/** Why a kept charge is still open, as its record keeps it (a fixed code, never a text; migration 940's CHECK lists them). */
export const KEPT_CHARGE_RETRY_REASONS = ["settle_not_landed", "routed_pending", "read_failed", "refund_not_landed"] as const
export type KeptChargeRetryReason = (typeof KEPT_CHARGE_RETRY_REASONS)[number]

/** The reason an outcome leaves the charge open, or null when it is closed. */
export function retryReasonOf(outcome: KeptChargeOutcome): KeptChargeRetryReason | null {
  switch (outcome) {
    case "pending":
      return "settle_not_landed"
    case "routed":
      return "routed_pending"
    case "read-failed":
      return "read_failed"
    case "refund-pending":
      return "refund_not_landed"
    default:
      return null
  }
}

/** The wait before an open kept charge is tried again, by how long ago its result was blocked. */
export function keptChargeRetryDelayMs(ageMs: number): number {
  if (ageMs < 60 * 60_000) return 5 * 60_000
  if (ageMs < 24 * 60 * 60_000) return 30 * 60_000
  return 6 * 60 * 60_000
}

const NOT_KEPT_KIND = "content-check-charge-not-kept"

/** An open kept charge's record, as the sweep reads it. */
export interface OpenKeptCharge {
  readonly checkId: string
  readonly jobId: string
  readonly blockedAt: string
  readonly attempts: number
}

/**
 * A kept charge the sweep found still open: when it is next tried, why it is
 * open, and — past the hour — its report, at most once a day. Never refunds.
 * The count of tries is a compare-and-set on the count it read: two sweeps at
 * once add one, never two, and never write a count back over a newer one.
 */
export async function keptChargeStillOpen(charge: OpenKeptCharge, reason: KeptChargeRetryReason, now: number): Promise<void> {
  const ageMs = Math.max(0, now - Date.parse(charge.blockedAt))
  const table = supabase.from("content_checks" as "assets") as unknown as {
    update(values: Record<string, unknown>): { eq(column: string, value: string): { eq(column: string, value: number): PromiseLike<{ error: { message: string } | null }> } }
  }
  const { error } = await table
    .update({ charge_retry_at: new Date(now + keptChargeRetryDelayMs(ageMs)).toISOString(), charge_attempts: charge.attempts + 1, charge_retry_reason: reason })
    .eq("id", charge.checkId)
    .eq("charge_attempts", charge.attempts)
  if (error) console.warn(`[content-check] job ${charge.jobId}: when its kept charge is next tried was not recorded: ${error.message}`)
  if (ageMs <= KEPT_CHARGE_REPORT_AFTER_MS) return
  await reportStillOpen(charge.jobId, ageMs, reason, now)
}

/** The report of a kept charge still open: filed once, then brought back as new at most once a day. */
async function reportStillOpen(jobId: string, ageMs: number, reason: KeptChargeRetryReason, now: number): Promise<void> {
  const title = `job ${jobId}: a blocked result's kept charge could not be settled; its hold is left reserved`
  const payload = { reason, openHours: Math.floor(ageMs / 3_600_000) }
  if (await insertAppReport({ node: "content-check", kind: NOT_KEPT_KIND, severity: "error", title, payload, jobId })) {
    console.error(`[ALERT] [content-check] job ${jobId}: a blocked result's kept charge is still not settled; it is left reserved, never refunded`)
    return
  }
  const reports = supabase.from("app_reports" as "assets") as unknown as {
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): { eq(column: string, value: string): { lt(column: string, value: string): { select(columns: "id"): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> } } }
    }
  }
  const { data, error } = await reports
    .update({ status: "new", created_at: new Date(now).toISOString(), severity: "error", title, payload })
    .eq("kind", NOT_KEPT_KIND)
    .eq("job_id", jobId)
    .lt("created_at", new Date(now - KEPT_CHARGE_REPORT_EVERY_MS).toISOString())
    .select("id")
  if (error) console.warn(`[content-check] job ${jobId}: the report of its open kept charge could not be brought back: ${error.message}`)
  else if (Array.isArray(data) && data.length > 0) console.error(`[ALERT] [content-check] job ${jobId}: a blocked result's kept charge is still not settled (${payload.openHours} h); it is left reserved, never refunded`)
}

type Answer = { data: unknown[] | null; error: { message: string; code?: string | null } | null }
/** The part of the query builder the sweep's statements use. */
interface ChecksQuery extends PromiseLike<Answer> {
  eq(column: string, value: string): ChecksQuery
  is(column: string, value: null): ChecksQuery
  not(column: string, operator: "is", value: null): ChecksQuery
  lte(column: string, value: string): ChecksQuery
  or(filters: string): ChecksQuery
  order(column: string, options: { ascending: boolean; nullsFirst?: boolean }): ChecksQuery
  limit(count: number): PromiseLike<Answer>
}

/** This install's enforce result blocks whose record has no outcome yet: the one filter of every read here. */
function openBlocks(query: ChecksQuery): ChecksQuery {
  return query.eq("runtime_env", getRuntimeEnv()).eq("hook", "result").eq("decision", "blocked").eq("mode", "enforce").is("charge_kept", null)
}

function checksTable(): { select(columns: string): ChecksQuery; update(values: { charge_kept: boolean }): ChecksQuery } {
  return supabase.from("content_checks" as "assets") as unknown as { select(columns: string): ChecksQuery; update(values: { charge_kept: boolean }): ChecksQuery }
}

const isRetryReason = (value: unknown): value is KeptChargeRetryReason => (KEPT_CHARGE_RETRY_REASONS as readonly unknown[]).includes(value)

/**
 * This install's open kept charges, oldest first, past the grace (Admin →
 * Content Check reads these). Empty on a database without migration 940 yet
 * (staging shares production's database and runs ahead of its migrations).
 */
export async function readOpenKeptCharges(limit: number, now = Date.now()): Promise<Array<OpenKeptCharge & { retryAt: string | null; reason: KeptChargeRetryReason | null }>> {
  const { data, error } = await openBlocks(checksTable().select("id, job_id, created_at, charge_attempts, charge_retry_at, charge_retry_reason"))
    .not("job_id", "is", null)
    .lte("created_at", new Date(now - KEPT_CHARGE_SWEEP_GRACE_MS).toISOString())
    .order("created_at", { ascending: true })
    .limit(limit)
  if (error) {
    if (isMissingColumnError(error)) return []
    throw new Error(`the open kept charges could not be read: ${error.message}`)
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    checkId: String(r.id),
    jobId: String(r.job_id),
    blockedAt: String(r.created_at),
    attempts: typeof r.charge_attempts === "number" ? r.charge_attempts : 0,
    retryAt: typeof r.charge_retry_at === "string" ? r.charge_retry_at : null,
    reason: isRetryReason(r.charge_retry_reason) ? r.charge_retry_reason : null,
  }))
}

/**
 * The reconcile cron's pass: every blocked result of this install in
 * `enforce` whose record does not yet say whether its charge was kept (a
 * settle a crash interrupted, or one that has not landed yet), past the grace
 * and due, never-tried first then the longest overdue, at most
 * {@link KEPT_CHARGE_SWEEP_LIMIT} a tick, settled through
 * {@link keepBlockedCharge}. It never gives up: one still open is handled by
 * {@link keptChargeStillOpen} (tried later, reported). A record whose job is
 * gone is recorded as not kept. Only with credits and a checker registered;
 * nothing to do (and nothing logged) on a database without migration 940 yet.
 * Never throws.
 */
export async function sweepChargedBlocks(settle: FinalizedSettle, now = Date.now()): Promise<{ settled: number; pending: number; errors: number }> {
  const result = { settled: 0, pending: 0, errors: 0 }
  if (!hasCredits()) return result
  try {
    const nowIso = new Date(now).toISOString()
    const { data, error } = await openBlocks(checksTable().select("id, job_id, created_at, charge_attempts"))
      .not("job_id", "is", null)
      .lte("created_at", new Date(now - KEPT_CHARGE_SWEEP_GRACE_MS).toISOString())
      .or(`charge_retry_at.is.null,charge_retry_at.lte.${nowIso}`)
      .order("charge_retry_at", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: true })
      .limit(KEPT_CHARGE_SWEEP_LIMIT)
    if (error) {
      // A database without migration 940 yet has no kept charge to settle.
      if (isMissingColumnError(error)) return result
      console.error(`[content-check] the kept-charge sweep could not read its candidates: ${error.message}`)
      result.errors++
      return result
    }
    // A record whose job is gone has nothing left to settle: not kept, and out of the candidates.
    const orphaned = await openBlocks(checksTable().update({ charge_kept: false })).is("job_id", null)
    if (orphaned.error) console.warn(`[content-check] the kept-charge sweep could not record blocks whose job is gone: ${orphaned.error.message}`)
    for (const row of (data ?? []) as Array<{ id: string; job_id: string | null; created_at: string; charge_attempts?: number | null }>) {
      if (!row.job_id) continue
      const outcome = await keepBlockedCharge(row.job_id, row.id, { settle, fromSweep: true })
      const reason = retryReasonOf(outcome)
      if (reason === null) {
        result.settled++
        continue
      }
      result.pending++
      await keptChargeStillOpen({ checkId: row.id, jobId: row.job_id, blockedAt: row.created_at, attempts: row.charge_attempts ?? 0 }, reason, now)
    }
  } catch (err) {
    console.error(`[content-check] the kept-charge sweep failed: ${err instanceof Error ? err.message : String(err)}`)
    result.errors++
  }
  return result
}

/** What an admin's refund of an open kept charge did. */
export type KeptChargeRefundOutcome =
  /** The kept hold was given back, and the job's settled metered calls; the job's sentence no longer says its credits are kept. */
  | "refunded"
  /** A settle landed first (before the refund asked, or one already under way): nothing was given back. */
  | "already_settled"
  /** The job keeps no charge (no mark, or not failed): nothing to do. */
  | "not_kept"
  /** The refund is decided (nothing that starts now can charge the run), but its hold is not given back yet: the sweep finishes it. */
  | "refund_pending"

/**
 * An admin's refund of a blocked result's kept charge (decided 2026-12-10).
 * First the deliberate-refund precedence on the job (`billing_force_refund`, a
 * compare-and-set on its failed row), which every settle of the mark honours,
 * so no settle that starts after the refund can charge the run; then the kept
 * hold is given back through the job's refund path (a routed hold too:
 * `refund_credits` releases it directly). The kept hold alone decides against a
 * settle running at the same moment:
 *   - committed: that settle landed first; nothing is given back (its settled
 *     metered calls neither) and the precedence this call set is taken back
 *     (`already_settled`). A take-back that fails is reported by the sweep
 *     ({@link afterDeliberateRefund}), never silent;
 *   - refunded: the job's settled metered calls are given back too, the job's
 *     sentence corrected, the record says not kept (`refunded`); no report;
 *   - still reserved after two tries: the precedence stays, and the sweep
 *     finishes the refund (`refund_pending`); a settle already under way that
 *     lands first instead is reported by the sweep.
 * Idempotent.
 */
export async function refundKeptCharge(jobId: string, checkId: string): Promise<KeptChargeRefundOutcome> {
  const row = await readChargedBlock(jobId)
  if (!row || row.status !== "failed" || !row.marked) return "not_kept"
  const holdId = keptHoldOf(row)
  const holds = await holdsOf(jobId)
  if (holds === null) throw new Error(`job ${jobId}: its holds could not be read`)
  let state = keptHoldState(holds, holdId)
  if (state.kind === "committed") return "already_settled"
  const flipped = await setForceRefund(jobId, true)
  const { refundReservedCreditsForJob } = await import("./credits-job-lifecycle.js")
  for (let attempt = 0; attempt < 2 && stillHeld(state); attempt++) {
    await refundReservedCreditsForJob(jobId)
    const again = await holdsOf(jobId)
    if (again === null) return "refund_pending"
    state = keptHoldState(again, holdId)
  }
  if (state.kind === "committed") {
    // A settle already under way landed first: the charge stands, and this call's precedence is taken back.
    if (flipped) await takeBackForceRefund(jobId)
    return "already_settled"
  }
  if (stillHeld(state) || state.kind === "unknown") return "refund_pending"
  await closeDeliberateRefund(jobId, row.errorHint)
  await recordChargeKept(jobId, checkId, false)
  return "refunded"
}

/** Sets (or takes back) the deliberate-refund precedence on a failed job; whether this call changed it. */
async function setForceRefund(jobId: string, value: boolean): Promise<boolean> {
  const { data, error } = await supabase
    .from("jobs")
    .update({ billing_force_refund: value })
    .eq("id", jobId)
    .eq("status", "failed")
    .eq("billing_force_refund", !value)
    .select("id")
  if (error) throw new Error(`job ${jobId}: its refund precedence could not be written: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}

/** Takes back the precedence a refund set when a settle landed first. One that cannot be is left for the sweep, which reports it. */
async function takeBackForceRefund(jobId: string): Promise<void> {
  try {
    await setForceRefund(jobId, false)
  } catch (err) {
    console.error(`[content-check] job ${jobId}: a settle landed before its refund, and the refund's precedence could not be taken back; the sweep reports it: ${err instanceof Error ? err.message : String(err)}`)
  }
}
