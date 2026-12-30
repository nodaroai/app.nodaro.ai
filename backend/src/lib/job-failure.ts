/**
 * THE way anything marks a `jobs` row failed.
 *
 * Before this file there were five shapes of failure write spread over 16
 * sites — some CAS-guarded, some not, some slicing `error_message` to 500 and
 * some not, one writing no message at all. Consolidating them is what makes
 * `pending_review` safe: a status the sweeps must never fail is expressible in
 * ONE place instead of being re-derived correctly sixteen times.
 *
 * WHY IT LIVES IN `lib/` AND NOT `workers/shared.ts` (spec D10): shared.ts
 * imports `sharp`, `youtube-dl-exec` and `@remotion/*` at its top. Putting the
 * consolidated writer there would drag all three into the eight reconcile
 * modules (which today import only `./supabase.js` + `../credits-job-lifecycle.js`)
 * and into every one of their test suites.
 *
 * IT DELIBERATELY DOES NOT REFUND (D10). The refund decision is caller-specific
 * and load-bearing: `video-worker` passes the error OBJECT so `refundJobCredits`
 * can read the `PostProcessingError` signal ("provider delivered ⇒ never
 * refund", workers/shared.ts:448-452), and `video-director-worker` refunds
 * BEFORE the status write on purpose (a refund throw must leave the row
 * `processing` for `sweepStuckOrchestratorJobs`). Folding refunds in here would
 * erase both. What this function gives every caller instead is the BOOLEAN:
 * refund only when WE flipped the row.
 */
import { supabase } from "./supabase.js"
import { withServerOutput } from "./job-server-output-column.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "./job-status.js"
import { namesForeignLinkInText, requestLinksOf, withoutForeignLinksInText } from "./own-links.js"
import type { ErrorHint } from "./safety-block.js"
import { PROGRAM_FAILURE_MESSAGE, readableFailureText } from "./network-errors.js"
import { redactProviderDetail } from "./provider-error-detail.js"
import { adminOnlyDetail } from "./admin-only-detail.js"

/**
 * The live statuses a failure may flip FROM — every in-flight status EXCEPT
 * the parked one (spec D11).
 *
 * `pending_review` is absent by construction, not by a hand-written list: a job
 * a human is reviewing has finished running, its credits are deliberately still
 * reserved, and no sweep, worker or webhook may take it. The ONE legitimate
 * failure writer of a parked row is the review REJECT path, which says so out
 * loud by passing `from: ["pending_review"]`.
 *
 * Note the strict widening this consolidation ships (Q14): every migrated
 * writer CASed on `["pending","processing"]`, so a `"queued"` row (the MCP
 * pipeline/app paths write it) could not be failed by the reconcile sweep at
 * all. It now can, and this matches `CANCELLABLE_STATUSES`.
 */
/**
 * `whileNothingBilled` as ONE PostgREST `or=(…)` filter: (no cost or a cost
 * not above zero) AND (no ledger, a ledger with no call count, or zero
 * calls), written out as the six `and(…)` pairs — one `or` with nested
 * `and`s, the form other queries here already send. The cancel of a run that
 * was already dead asks the same of its row (`cancel-dead-text-call.ts`).
 */
export const NOTHING_BILLED_FILTER = (["provider_cost.is.null", "provider_cost.lte.0"] as const)
  .flatMap((cost) => (["llm_billing.is.null", "llm_billing->>calls.is.null", "llm_billing->>calls.eq.0"] as const).map((ledger) => `and(${cost},${ledger})`))
  .join(",")

/** The columns {@link NOTHING_BILLED_FILTER} reads: a write that carries it and returns its rows returns these as well (the reason: `UNSENT_FILTER_COLUMNS`, stop-rule.ts). */
export const NOTHING_BILLED_COLUMNS = "provider_cost, llm_billing"

export const FAILABLE_STATUSES: readonly string[] = IN_FLIGHT_JOB_STATUSES.filter((s) => !isParkedJobStatus(s))

export interface MarkJobFailedInput {
  /** User-facing. Sliced to 500 HERE so no caller has to remember to, after
   *  raw network words are replaced by a sentence (`readableFailureText`) and
   *  every link that is not this install's own is replaced by `[link]`
   *  (`withoutForeignLinksInText`, lib/own-links.ts; decided 2026-12-10): a
   *  download error names the provider's or the route's own link, often
   *  signed, and the owner reads this text. A link the job's own request
   *  carried stays readable, without its query (decided 2026-12-11). */
  readonly error_message: string
  /** Operator-facing, already redacted by the CALLER (`providerDetailOf` /
   *  `redactProviderDetail`); its links that are not this install's own are
   *  replaced HERE, as `error_message`'s are (the owner may read it). Written
   *  whenever the key is present — `null` is
   *  the honest answer for a writer with no provider text, and omitting the key
   *  is how a caller says "leave whatever is there". */
  readonly error_detail?: string | null
  /** Migration 376's user-safe machine-readable hint (a discriminated union
   *  on `kind`: safety-block | policy-block | credits | input-refused — see
   *  `ErrorHint` in lib/safety-block.ts). */
  readonly error_hint?: ErrorHint | null
  /** Extra columns to keep on the failed row. The RESULT gate passes the
   *  caller's completion fields MINUS `output_data`, so `provider`,
   *  `provider_cost`, `display_cost` and `provider_task_id` survive a policy
   *  block — the provider spend is real and the admin needs to see it.
   *  `display_cost` is always re-derived from `provider_cost` here. */
  readonly extra?: Record<string, unknown>
  /** Reconcile writers' bookkeeping. */
  readonly reconcile_attempts?: number
  readonly reconcile_last_error?: string
  /** Statuses this failure may flip FROM. Defaults to FAILABLE_STATUSES.
   *  A narrower live set is common (`["processing"]`, `["queued"]`). Two
   *  values outside that set each have one writer: `["pending_review"]`, the
   *  review reject path; `["failed"]`, the live sweep's rewrite of the sentence
   *  on a job it failed itself, once its holds are confirmed returned
   *  (`lib/reconcile/sync-sweep.ts`). */
  readonly from?: readonly string[]
  /** Flip only while the row still holds this `provider_task_id` (a claim the caller made). Absent: any. */
  readonly whileTaskIdIs?: string
  /** Flip only while the row is still a send its worker never confirmed: on
   *  the `pre-task` sentinel, with no task id, and stamped exactly this
   *  (`null`: no stamp) — the stamp the caller judged stale. A beat, a re-pick
   *  or a task id since rewrites the stamp, and the flip matches no row
   *  (`lib/reconcile/dead-send.ts`, decided 2026-12-09). Absent: any. */
  readonly whilePreTaskStampIs?: string | null
  /** Flip only while the row's call stamp (`provider_call_started_at`) and
   *  finalize claim (`finalize_claimed_at`) are exactly what the caller read
   *  (`null`: none): a resume that restamped the job, or a finalizer that
   *  claimed it, since the read makes the flip match no row
   *  (`lib/reconcile/extend-video.ts`, decided 2026-12-10). Absent: any. */
  readonly whileStampsAre?: { readonly providerCallStartedAt: string | null; readonly finalizeClaimedAt: string | null }
  /** Flip only while the row records no billed call: `provider_cost` absent
   *  or not above zero, and the billing ledger (`llm_billing`, the column of
   *  `LLM_BILLING_LEDGER_COLUMN`) absent or with a call count absent or zero —
   *  the complement of what the metered sweep reads as billed on the row (a
   *  ledger's `calls` is a whole count, so "not above zero" is "zero"). A route
   *  that recorded its billed answer since the caller's read makes the flip
   *  match no row (the live sweep's return, `lib/reconcile/sync-sweep.ts`).
   *  Absent: any. */
  readonly whileNothingBilled?: true
  /**
   * Leave the job's stored files where they are: neither what a video store
   * kept beside its playable copy nor a set's pictures is discarded by this
   * failure. Instead, once the row is flipped, the failed row is handed to
   * this callback (its `server_output`: the stored keys, read by the flip
   * itself). Passed only by the content check's result block when it holds
   * the job's files for review (lib/content-check-hold.ts records them, copies
   * them, then runs these same deleters itself);
   * `job-policy-result-totality.test.ts` holds that.
   */
  readonly keepStoredObjects?: (failedRow: { readonly server_output?: unknown }) => void
}

/**
 * What a CAS actually said. Three answers, not two: the UPDATE flipped a row,
 * it matched none, or it never ran.
 *
 * The boolean below collapses the last two because for a REFUND they are the
 * same answer ("we did not flip it, so do not move money"). For a DIAGNOSIS
 * they are opposites: only `missed` means a concurrent terminal writer won.
 * The result gate needs the difference — reporting a statement timeout as a
 * lost race sends an operator chasing a race that never happened, and records
 * `applied=false` for a verdict that has simply not run yet.
 */
export type JobFailureOutcome = "flipped" | "missed" | "error"

/**
 * One CAS UPDATE. Returns which of the three things happened.
 *
 * Never throws: a failure writer that throws turns a handled provider error
 * into an unhandled one, and every call site here is already inside a failure
 * path.
 */
/**
 * The links the job's own request carried (`input_data`, lib/own-links.ts
 * `requestLinksOf`; decided 2026-12-11), which the failure's text names
 * without their query instead of withholding them. Read only when the text
 * names a link that is not this install's own: one read of the job's
 * `input_data` on such a failure, none on any other. A read that fails
 * answers none, so every such link is withheld (the safe direction). Never
 * throws.
 */
async function requestLinksForFailure(jobId: string, message: string, detail: string | null | undefined): Promise<ReadonlySet<string> | undefined> {
  if (!namesForeignLinkInText(message) && !(typeof detail === "string" && namesForeignLinkInText(detail))) return undefined
  try {
    // trash-read: the request of the job this failure is written to, by its id, server-side; never returned to anyone.
    const { data } = await supabase.from("jobs").select("input_data").eq("id", jobId).maybeSingle()
    return requestLinksOf((data as { input_data?: unknown } | null)?.input_data)
  } catch {
    return undefined
  }
}

export async function markJobFailedDetailed(jobId: string, input: MarkJobFailedInput): Promise<JobFailureOutcome> {
  const extra = await extraWithPairedDisplayCost(input.extra)
  // The backstop: raw network words ("fetch failed", "terminated", a socket
  // code) never reach the person — they read a sentence. The raw text is kept
  // for an operator on one server log line, whatever detail the caller gave,
  // and never in `error_detail`: the job's owner reads that column
  // (routes/jobs.ts `PUBLIC_JOB_KEYS`), and raw network words can name a
  // host or an address.
  const shown = readableFailureText(input.error_message)
  if (shown !== input.error_message) {
    console.warn(`[job-failure] job ${jobId}: raw failure text shown as a sentence — ${redactProviderDetail(input.error_message)}`)
  }
  // The JavaScript engine's own error text ("Cannot read properties of
  // undefined …") is kept for admins when its caller gave no detail of its
  // own: marked (`adminOnlyDetail`), so the job's owner never reads it. A
  // network replacement keeps none (raw network words can name a host).
  const programTextReplaced = shown === PROGRAM_FAILURE_MESSAGE && shown !== input.error_message
  const detail = input.error_detail ?? (programTextReplaced ? adminOnlyDetail(redactProviderDetail(input.error_message)) : input.error_detail)
  const request = await requestLinksForFailure(jobId, shown, detail)
  const returned = input.whileNothingBilled ? `id, user_id, ${NOTHING_BILLED_COLUMNS}` : "id, user_id"
  const { data, error } = await withServerOutput(returned, (cols) => {
    const flip = supabase
      .from("jobs")
      .update({
        status: "failed",
        error_message: withoutForeignLinksInText(shown, request).slice(0, 500),
        ...(detail !== undefined ? { error_detail: detail === null ? null : withoutForeignLinksInText(detail, request) } : {}),
        ...(input.error_hint ? { error_hint: input.error_hint } : {}),
        ...(input.reconcile_attempts !== undefined ? { reconcile_attempts: input.reconcile_attempts } : {}),
        ...(input.reconcile_last_error ? { reconcile_last_error: input.reconcile_last_error } : {}),
        completed_at: new Date().toISOString(),
        ...extra,
      })
      .eq("id", jobId)
      .in("status", [...(input.from ?? FAILABLE_STATUSES)])
    const claimed = input.whileTaskIdIs !== undefined ? flip.eq("provider_task_id", input.whileTaskIdIs) : flip
    const pinned = input.whilePreTaskStampIs === undefined
      ? claimed
      : input.whilePreTaskStampIs === null
        ? claimed.eq("provider_kind", "pre-task").is("provider_task_id", null).is("provider_call_started_at", null)
        : claimed.eq("provider_kind", "pre-task").is("provider_task_id", null).eq("provider_call_started_at", input.whilePreTaskStampIs)
    const stamps = input.whileStampsAre
    const atCall = stamps === undefined
      ? pinned
      : stamps.providerCallStartedAt === null ? pinned.is("provider_call_started_at", null) : pinned.eq("provider_call_started_at", stamps.providerCallStartedAt)
    const atClaim = stamps === undefined
      ? atCall
      : stamps.finalizeClaimedAt === null ? atCall.is("finalize_claimed_at", null) : atCall.eq("finalize_claimed_at", stamps.finalizeClaimedAt)
    // The ledger's column by name: this module's static graph stays supabase + job-status
    // (__tests__/job-failure.test.ts holds the name to LLM_BILLING_LEDGER_COLUMN).
    const unbilled = input.whileNothingBilled ? atClaim.or(NOTHING_BILLED_FILTER) : atClaim
    // user_id + server_output (695): what a video store kept beside its
    // playable copy, discarded below.
    return unbilled.select(cols)
  })

  if (error) {
    console.error(`[job-failure] failed to mark job ${jobId} failed:`, error.message)
    return "error"
  }
  if (!(Array.isArray(data) && data.length > 0)) return "missed"
  // An MCP conversation node waiting on this job shows the failure
  // (lib/mcp/flows/hydrate.ts). Not awaited and never throws.
  void import("./mcp/flows/hydrate.js").then((m) => m.hydrateFlowNodeForJob(jobId)).catch(() => undefined)
  // A job that failed while it waited for a concurrency slot (the queue
  // timeout, a sweep) leaves its line, or it would stand at the head and block
  // it. Not awaited — a failure write never waits on Redis — and harmless for
  // a job that never waited (only wait entries are dropped, never a lease).
  // Lazy, so this module's static graph stays supabase + job-status.
  void import("./concurrency-lanes/withdraw.js").then((m) => m.withdrawFromLane(jobId)).catch(() => undefined)
  // Objects a video store kept beside its playable copy (a kept original, an
  // Extend's raw clip) that no completion will now name: deleted, and their
  // recorded bytes given back (lib/job-server-output.ts, decided 2026-11-22).
  // Awaited, so a caller that deletes the job's other files next (a review
  // reject) finds these already handled; never throws; lazy like the two above.
  const failedRow = data[0] as { user_id?: unknown; server_output?: unknown }
  // Both left to the caller when it keeps the job's stored files (a blocked
  // result held for review records and copies them first, then deletes them
  // itself), handed the row the flip returned. Never throws.
  if (input.keepStoredObjects) {
    try {
      input.keepStoredObjects({ server_output: failedRow.server_output })
    } catch {
      // The caller reads the stored keys again itself.
    }
    return "flipped"
  }
  if (failedRow.server_output) {
    await import("./job-server-output.js").then((m) => m.discardStoredObjectsOfFailedJob(jobId, failedRow)).catch(() => undefined)
  }
  // A SET job (Kling Image 4.0) that failed leaves no picture behind, whatever
  // failed it: what its stores wrote is deleted and given back. A no-op for
  // every other job. Not awaited and never throws; lazy, like the rest.
  void import("./image-set-storage.js").then((m) => m.discardEndedSetImages(jobId)).catch(() => undefined)
  return "flipped"
}

/**
 * The caller's extra columns with `display_cost` derived from their own
 * `provider_cost` (lib/job-cost-columns.ts) — a failed run the provider billed
 * shows the same pair a completed one does. Lazy, and only for a write that
 * carries a cost, so this module's static graph stays supabase + job-status;
 * never throws (a failure writer must not).
 */
async function extraWithPairedDisplayCost(extra: Record<string, unknown> | undefined): Promise<Record<string, unknown>> {
  if (!extra) return {}
  if (!("provider_cost" in extra) && !("display_cost" in extra) && !("provider_cost_basis" in extra)) return extra
  try {
    const { withPairedDisplayCost } = await import("./job-cost-columns.js")
    return await withPairedDisplayCost(extra)
  } catch {
    // The pairing module could not load: no display figure beside a cost it
    // was not derived from (job-cost-columns.ts is its only writer), and no
    // basis written without knowing the column exists.
    const { display_cost: _dropped, provider_cost_basis: _basis, ...rest } = extra
    void _dropped
    void _basis
    return rest
  }
}

/**
 * The BOOLEAN every failure writer reads as its refund gate: refund only when
 * WE flipped the row. A thin wrapper on purpose — one CAS, one shape, and the
 * sixteen migrated call sites keep the answer they were written against.
 */
export async function markJobFailed(jobId: string, input: MarkJobFailedInput): Promise<boolean> {
  return (await markJobFailedDetailed(jobId, input)) === "flipped"
}
