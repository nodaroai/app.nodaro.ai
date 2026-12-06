import { supabase } from "../supabase.js"
import { markJobFailed } from "../job-failure.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { providerDetailOf, redactProviderDetail } from "../provider-error-detail.js"
import { MAX_ATTEMPTS } from "./types.js"
import { SVG_REFUSED_MESSAGE } from "../svg-sanitize.js"
import { reportPlatformRunFailure } from "../platform-run-watch.js"
import { runFailureClassOf } from "../run-failure-class.js"

/**
 * Bump `jobs.reconcile_attempts` for an inflight job that's still stuck. When
 * the attempt count would meet or exceed `MAX_ATTEMPTS` (18, ≈90min), force-
 * fails the job, refunds reserved credits, and inserts a `reconcile_exhausted`
 * row in `credit_anomalies` for admin review.
 *
 * Replaces the three near-identical `bumpAttempts` copies that lived in
 * `kie.ts` / `replicate.ts` / `elevenlabs.ts` (Phase 3) so the cap + exhaust
 * path is shared. Spec refs: §5.5, §7 edge case "reconcile_attempts ≥ 18".
 *
 * Race-safe: `bumpAttemptsOrExhaust` reads then writes, so two concurrent
 * ticks could both land here. The `markJobFailed` CAS in `forceFailExhausted`
 * (on `FAILABLE_STATUSES`) ensures only one tick wins the terminal write — the
 * other's UPDATE returns 0 rows and exits without double-refund or
 * double-anomaly. That same guard is what keeps an exhausted-attempt count from
 * failing a job parked in review (spec D11).
 */
/**
 * Errors that are DETERMINISTIC for a given provider result — retrying them
 * across reconcile ticks can never succeed, so the job force-fails (+refund)
 * on the FIRST bump instead of zombieing at "processing" for ~90 minutes.
 *
 * Conservative by design (no-false-positive rule): ONLY patterns whose
 * inputs are immutable belong here. `upload-size-exceeded` qualifies — the
 * provider result's byte size never changes (and the image path already
 * tried the WebP recompress fallback before throwing it).
 * `storage-limit-exceeded` does NOT — the user can free quota mid-window.
 */
const DETERMINISTIC_RECONCILE_ERRORS: readonly RegExp[] = [
  /^upload-size-exceeded/,
  // A delivered video that is empty or has no picture that decodes
  // (`UnusableVideoError`, lib/video-result-store.ts): the provider's saved
  // result is the same file on every tick.
  /^unusable-video:/,
]

/** True for a failure every attempt repeats: an oversized file, or an SVG that
 *  cannot be made safe (lib/image-output-store.ts), failed now with its refund
 *  rather than 18 ticks later. */
function isDeterministicReconcileError(msg: string): boolean {
  return DETERMINISTIC_RECONCILE_ERRORS.some((re) => re.test(msg)) || msg.startsWith(SVG_REFUSED_MESSAGE)
}

/** What a job owner sees when reconciliation gives up. The machine detail
 *  goes to the admin-only `error_detail` (W0) and `reconcile_last_error`
 *  keeps its `"exhausted"` tag for the admin Jobs page, so nothing is lost by
 *  making the user-visible half a plain sentence. No refund claim here: A5's
 *  `refundedLogs === 0` case means the hold was already committed elsewhere,
 *  so the user may still be charged — this message must stay true either way. */
const EXHAUSTED_USER_MESSAGE = "Generation could not be recovered."

/** What the caller knows of a bump (all optional; a caller that says nothing bumps exactly as before). */
export interface BumpContext {
  /**
   * The bump is a poll of the provider's saved task that did not end it (still
   * running, or the read failed). When the give-up's own poll found the task
   * still running (class "in-provider", the poll's "timed out"), it is a run
   * past the limit: a watched default run's give-up is reported as the
   * provider's timeout (lib/platform-run-watch.ts). A give-up on any other
   * error (an unknown one, a result with no URL, a kind we cannot poll, a
   * delivery step of ours) never is.
   */
  readonly taskUnfinished?: boolean
}

export async function bumpAttemptsOrExhaust(
  jobId: string,
  err: unknown,
  context?: BumpContext,
): Promise<void> {
  const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500)
  const detail = providerDetailOf(err)

  const { data } = await supabase
    .from("jobs")
    .select("reconcile_attempts")
    .eq("id", jobId)
    .single()
  const current = ((data as { reconcile_attempts?: number } | null)?.reconcile_attempts ?? 0)
  const next = current + 1

  if (isDeterministicReconcileError(msg)) {
    await forceFailExhausted(jobId, msg, next, detail)
    return
  }

  if (next < MAX_ATTEMPTS) {
    // Only the FIRST bump: one line marks the moment a job entered the stuck
    // state (the burst signal the 2026-09-01 log pull could not find), while
    // the remaining 17 ticks stay quiet. Exhaustion has its own line below.
    if (next === 1) {
      console.warn(
        `[reconcile/bump] job ${jobId} entered reconcile backoff (attempt 1/${MAX_ATTEMPTS}): ${redactProviderDetail(msg) ?? "<none>"}`,
      )
    }
    await supabase
      .from("jobs")
      .update({
        reconcile_attempts: next,
        reconcile_last_error: msg,
      })
      .eq("id", jobId)
    return
  }

  const flipped = await forceFailExhausted(jobId, msg, next, detail)
  // A watched default run whose task never finished within the limit: told to
  // the route service after the write and its refund (never by the
  // deterministic give-up above, which is a step of ours). Reads nothing when
  // no service listens.
  if (flipped && context?.taskUnfinished && runFailureClassOf(err) === "in-provider") {
    await reportPlatformRunFailure({ jobId, failureClass: "provider", stage: "timeout" })
  }
}

async function forceFailExhausted(
  jobId: string,
  lastError: string,
  finalAttempts: number,
  detail: string | null,
): Promise<boolean> {
  const marked = await markJobFailed(jobId, {
    error_message: EXHAUSTED_USER_MESSAGE,
    // W0's `detail` (providerDetailOf(err) = KieError.internalDetails,
    // already redacted) stays authoritative. Fall back to the redacted
    // machine string only when the thrown error carried no provider text,
    // so an exhausted job is never left with NO diagnostic at all.
    error_detail: detail ?? redactProviderDetail(`reconcile_exhausted: ${lastError}`),
    reconcile_attempts: finalAttempts,
    reconcile_last_error: "exhausted",
  })

  if (!marked) {
    return false
  }

  // Audit A5: capture whether the refund actually fired. 0 reserved logs
  // means the hold was already committed (e.g. a partial loop-trim commit on
  // a prior worker attempt) — the user is still charged and the anomaly note
  // must say so instead of claiming a refund happened.
  const refundedLogs = await refundReservedCreditsForJob(jobId)
  await logExhaustedAnomaly(jobId, finalAttempts, refundedLogs > 0).catch((e) =>
    console.error(`[reconcile/exhaust] anomaly log failed for job ${jobId}:`, e),
  )

  console.warn(
    `[reconcile/exhaust] force-failed job ${jobId} after ${finalAttempts} attempts ` +
    `(refunded=${refundedLogs > 0}): ${lastError.slice(0, 120)}`,
  )
  return true
}

async function logExhaustedAnomaly(
  jobId: string,
  finalAttempts: number,
  refunded: boolean,
): Promise<void> {
  // `jobs` has NO `model_identifier` column — naming it makes PostgREST reject
  // the WHOLE select (`column jobs.model_identifier does not exist`), which
  // returned `data: null`, tripped the `!jobRow?.user_id` guard below, and
  // silently suppressed EVERY `reconcile_exhausted` anomaly row since this
  // helper shipped. Same mistake, same symptom as the app-report sweep's
  // documented prod incident ("column jobs.model_identifier does not exist",
  // lib/app-report-sweep.ts:163). The model identity we can record is
  // `provider_kind`; the precise model id lives in `usage_logs`/`input_data`.
  const { data: job } = await supabase
    .from("jobs")
    .select("user_id, provider, provider_kind, provider_task_id")
    .eq("id", jobId)
    .single()
  const jobRow = job as {
    user_id?: string
    provider?: string
    provider_kind?: string
    provider_task_id?: string
  } | null
  if (!jobRow?.user_id) return

  const { data: log } = await supabase
    .from("usage_logs")
    .select("id, credits_used")
    .eq("job_id", jobId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  const logRow = log as { id?: string; credits_used?: number } | null

  const reservedCredits = logRow?.credits_used ?? 0

  await supabase.from("credit_anomalies" as "assets").insert({
    job_id: jobId,
    user_id: jobRow.user_id,
    usage_log_id: logRow?.id ?? null,
    model_identifier: jobRow.provider_kind ?? "unknown",
    provider: jobRow.provider ?? jobRow.provider_kind ?? null,
    credits_estimated: reservedCredits,
    credits_actual: 0,
    diff: -reservedCredits,
    provider_cost_usd: 0,
    anomaly_type: "reconcile_exhausted",
    status: "pending",
    // A5: provider task id makes the row triage-able without joining jobs;
    // the refund sentence reflects what actually happened.
    admin_notes:
      `Reconcile cron exhausted after ${finalAttempts} attempts ` +
      `(kind=${jobRow.provider_kind ?? "?"}, task=${jobRow.provider_task_id ?? "none"}). Job auto-failed; ` +
      (refunded
        ? "reserved credits refunded."
        : "NO reserved hold remained to refund (likely committed earlier, e.g. partial loop-trim commit) — user may still be charged."),
  } as Record<string, unknown>)
}
