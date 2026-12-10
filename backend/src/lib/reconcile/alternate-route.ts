/**
 * Recover a job a plugin's alternate route holds (provider_kind
 * "alternate-route", lib/alternate-route.ts) whose worker no longer waits on
 * it: a deploy drain, a crash, a run left past its read budget.
 *
 * The saved `provider_task_id` is `alt:<ref>`, the reference the route's `start`
 * returned. Recovery reads its status through the same plugin and NEVER starts
 * a task on the route:
 *   - done    → the shared recovered-generation delivery (`finalizeRecoveredMedia`),
 *               recording the route's own figure as the provider cost;
 *   - failed / expired (not charged) → the default request saved with the
 *               claim is sent to the default upstream, once (`resendDefault`:
 *               its claim swaps the held task id for a fresh token, so no
 *               other writer's compare-and-set can land after it), and the row
 *               moves to that upstream's kind, where its own recovery takes over;
 *   - done with no result file (charged) → never resent: left alone with one
 *               alert, until the age bound fails and refunds it;
 *   - running → bump `reconcile_attempts` (the inline re-pick reads on to its budget first);
 *               a ROUTED plain-generation run instead waits, attempts not
 *               bumped, up to 24 h from its task's start (`stillRunning`,
 *               lib/routed-wait.ts): the route has no cancel, so a task given
 *               up on may still finish and be billed;
 *   - claimed with no reference saved (the worker died around `start`) →
 *               past a grace, the same resend, with an alert: a task may exist;
 *   - no service in this process (every row of the kind, a bare claim
 *               included — never resent, never bumped), a status this process cannot read
 *               (`unreadable`), or no route named on the record → the row is LEFT
 *               ALONE, attempts not bumped, so the process that can read it
 *               recovers it. Past {@link ALTERNATE_ROUTE_UNREAD_LIMIT_MS} from its
 *               stamp it is failed and refunded, so no row lives forever.
 *
 * Every decision reads the row first, not the caller's snapshot: the cron and
 * a re-pick, and every environment's cron on the one database, can reach it.
 * Nothing here names an upstream beyond the default one it falls back to.
 */
import { supabase } from "../supabase.js"
import { FAILABLE_STATUSES, markJobFailed } from "../job-failure.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { DEFAULT_RUN_CLOSED_MESSAGE, DEFAULT_SEND_UNCOVERED_REASON, defaultSendDecision } from "../default-run-gate.js"
import { getRuntimeEnv } from "../runtime-env.js"
import type { AlternateRouteJobType } from "../alternate-route-request.js"
import { isFinalizeJobType, type FinalizeClaimant } from "../job-finalize.js"
import { providerDetailOf, redactProviderDetail } from "../provider-error-detail.js"
import { userFacingMessage } from "../user-facing-error.js"
import {
  audioRefusedOf,
  inputImageRefusedOf,
  inputVideoRefusedOf,
  jobModelIdOf,
  promptRefusedOf,
  refusalHintFor,
  requestRefusedHintOf,
  safetyBlockOf,
  sentVideoInput,
  type ErrorHint,
} from "../safety-block.js"
import { DrainAbortError, isWorkerDraining } from "../worker-drain.js"
import { getPluginServices } from "../private-plugins/services-registry.js"
import type { PluginAlternateRoutePoll } from "../private-plugins/types.js"
import { randomUUID } from "node:crypto"
import {
  ALTERNATE_ROUTE_PROVIDER_KIND,
  ALTERNATE_ROUTE_RESENDING_PREFIX,
  isAlternateRouteResending,
  alternateRouteRecordOf,
  alternateRouteTaskRefOf,
  routedProviderUsed,
  withAlternateRouteRecord,
  type AlternateRouteRecord,
} from "../alternate-route-request.js"
import { ALTERNATE_ROUTE_BUDGET_MS, ALTERNATE_ROUTE_MAX_READ_FAILURES, ALTERNATE_ROUTE_POLL_MS, ROUTED_FAILURE_MESSAGE, noteDoneWithoutResult } from "../alternate-route.js"
import { foreignVideoRouteStamp, videoRouteStampOf } from "../video-route-decision.js"
import { isRouteContentRefusal, ROUTE_CONTENT_REFUSED_CODE, RoutedContentRefusalError } from "../routed-content-refusal.js"
import { KieError, MAX_POLL_ATTEMPTS, createKieTask, createUpstreamFailureError, isInputVideoRefusal } from "../../providers/kie/client.js"
import { KIE_VIDEO_SEND, routeAnsweredSend, type KieSendCheck } from "../../providers/kie/content-check-fields.js"
import { kieRequestMode } from "../content-check-send.js"
import { checkModeCovers } from "../content-check-prepared.js"
import { jobBlockHintOf } from "../safety-block.js"
import { jobBlockOf } from "../job-policy.js"
import { deriveKieEgressDimensions } from "../../providers/kie/egress-dimensions.js"
import { bumpAttemptsOrExhaust } from "./bump-attempts.js"
import { finalizeRecoveredMedia, reconcileKieJob } from "./kie.js"
import { providerKindForVideoModel } from "./provider-kind.js"
import { STALE_THRESHOLD_MS } from "./types.js"
import { jobCostColumns } from "../job-cost-columns.js"
import { recordRouteTask, recordRouteTaskOutcome, routeCompletedAtOf, routeCostBasisOf, verifiedReportedUsd } from "../video-route-ledger.js"
import { readBullEntry } from "../concurrency-lanes/columns.js"
import { ROUTED_WAIT_JOB_TYPES, ROUTED_WAIT_MS, routedWaitEnded } from "../routed-wait.js"

/** A row left alone (no service here, unreadable here) this long past its stamp is failed and refunded. */
export const ALTERNATE_ROUTE_UNREAD_LIMIT_MS = 2 * 60 * 60_000
/** A claim with no reference younger than this may still have its `start` in flight: left for a later look. */
export const ALTERNATE_ROUTE_CLAIM_GRACE_MS = 5 * 60_000
/** A resend younger than this is a reconciler still sending; an older one died, and the job is failed rather than sent again. */
export const ALTERNATE_ROUTE_RESEND_LIVE_MS = 2 * 60_000

/**
 * What `jobs.error_detail` says of a run this module fails. That column holds
 * a provider's words, which a deployment may show the job's owner
 * (lib/provider-words.ts), so a run a route held reads there like any other
 * video run: never the route, its task reference or its own words. Why it
 * failed stays in this module's log lines, on `reconcile_last_error` and on
 * the route's ledger, all admin-only.
 */
export const NEUTRAL_FAILURE_DETAIL = {
  unread: "The video task's status could not be read in time.",
  unfinished: "The video finished after its worker had stopped, so it was not delivered.",
  failed: "The video task failed.",
  expired: "The video task expired.",
  unconfirmed: "The video task's start could not be confirmed.",
  timedOut: "The video task did not finish in time.",
} as const

/** `reconcile_last_error` of a routed run waiting on its task (lib/routed-wait.ts). */
export const ROUTED_WAITING_TAG = "alternate_route_waiting"

/** The neutral detail of a run that ended for `reason`: a task state, or why it never ran. */
function endedDetail(reason: string): string {
  if (reason === "expired") return NEUTRAL_FAILURE_DETAIL.expired
  if (reason === "failed") return NEUTRAL_FAILURE_DETAIL.failed
  return NEUTRAL_FAILURE_DETAIL.unconfirmed
}

export interface AlternateRouteJobRow {
  id: string
  provider_task_id: string | null
  reconcile_attempts: number
  job_type: string | null
  input_data?: Record<string, unknown> | null
}

interface CurrentRow {
  status: string
  job_type: string | null
  provider_kind: string | null
  provider_task_id: string | null
  provider_call_started_at: string | null
  reconcile_last_error: string | null
  input_data: Record<string, unknown> | null
}

async function readCurrent(jobId: string): Promise<CurrentRow | null> {
  const { data, error } = await supabase
    .from("jobs")
    .select("status, job_type, provider_kind, provider_task_id, provider_call_started_at, reconcile_last_error, input_data")
    .eq("id", jobId)
    .maybeSingle()
  if (error) {
    console.warn(`[reconcile/alternate-route] job ${jobId}: reading the row failed: ${error.message}`)
    return null
  }
  return (data as CurrentRow | null) ?? null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

function usd(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined
}

function ageMs(stamp: string | null): number {
  const t = stamp ? Date.parse(stamp) : NaN
  return Number.isFinite(t) ? Date.now() - t : Number.POSITIVE_INFINITY
}

function hintOf(err: unknown, input: Record<string, unknown> | null): ErrorHint | null {
  return refusalHintFor(
    safetyBlockOf(err, jobModelIdOf(input)),
    false,
    inputVideoRefusedOf(err) && sentVideoInput(input),
    inputImageRefusedOf(err),
    requestRefusedHintOf(err, input),
    promptRefusedOf(err),
    audioRefusedOf(err),
  )
}

/**
 * Fails and refunds the job for a DEFAULT-upstream failure no fallback can
 * follow (its resend could not be sent). Its error is kept as it was
 * classified (its refusal flags feed the hint); a bare error goes through the
 * classifier that upstream's own poll uses. Its words are the default
 * upstream's, written as any of its failures are.
 */
async function failForUpstream(jobId: string, failure: string | Error, input: Record<string, unknown> | null): Promise<void> {
  const err = failure instanceof KieError
    ? failure
    : (() => {
      const message = failure instanceof Error ? failure.message : failure
      return createUpstreamFailureError(message, "Video generation", { inputVideoRefused: isInputVideoRefusal(message) })
    })()
  const hint = hintOf(err, input)
  const flipped = await markJobFailed(jobId, {
    error_message: userFacingMessage(err, err.message),
    error_detail: providerDetailOf(err),
    reconcile_last_error: "upstream_failed",
    ...(hint ? { error_hint: hint } : {}),
  })
  if (flipped) await refundReservedCreditsForJob(jobId)
}

/**
 * What the resend of a saved default request declares to the content check
 * (decided 2026-12-10): one the route's check answered (`answered`, only ever
 * in enforce), or passed in a mode that covers the default provider's own
 * (`checkedIn`: enforce covers both, record only record), has its texts never
 * asked again, and its pictures and videos declared (the media alone is
 * checked where that check did not see them); any other (a route check in
 * record against a provider in enforce, a record from before the mark, a claim
 * made while the route's own check was off) is checked whole as the default
 * provider's.
 */
async function resendContentCheck(fallback: { readonly answered?: true; readonly checkedIn?: "record" | "enforce" }): Promise<KieSendCheck> {
  if (fallback.answered === true) return routeAnsweredSend(KIE_VIDEO_SEND)
  if (!fallback.checkedIn) return KIE_VIDEO_SEND
  const kie = await kieRequestMode()
  return kie !== "off" && checkModeCovers(fallback.checkedIn, kie) ? routeAnsweredSend(KIE_VIDEO_SEND) : KIE_VIDEO_SEND
}

/**
 * Fails and refunds the job whose resend a policy refused before it was sent
 * (the content check, or the content guard on the texts it answered): the
 * block's own sentence and hint, as a worker writes them, only while the job
 * still holds this resend's claim.
 */
async function failForBlock(jobId: string, err: unknown, token: string): Promise<void> {
  const block = jobBlockOf(err)
  const hint = jobBlockHintOf(err)
  console.warn(`[reconcile/alternate-route] job ${jobId}: the default request was refused before it was sent (${block?.policyId ?? "policy"}); failing and refunding it`)
  const flipped = await markJobFailed(jobId, {
    error_message: block?.message ?? (err instanceof Error ? err.message : String(err)),
    reconcile_last_error: "default_request_blocked",
    whileTaskIdIs: token,
    ...(hint ? { error_hint: hint } : {}),
  })
  if (flipped) await refundReservedCreditsForJob(jobId)
}

/**
 * Fails and refunds the job for a failure in the ROUTE's words (a task it
 * ended, with no default request to send instead). The words are classified
 * as the default upstream's poll classifies its own, so a content refusal
 * keeps its sentence and hint, but they go only to one log line: the job's
 * detail is the platform's neutral sentence ({@link NEUTRAL_FAILURE_DETAIL}).
 */
async function failForRouteWords(jobId: string, words: string, input: Record<string, unknown> | null): Promise<void> {
  console.warn(`[reconcile/alternate-route] job ${jobId}: failed in the route's words: ${redactProviderDetail(words) ?? "(no words)"}`)
  const err = createUpstreamFailureError(words, "Video generation", { inputVideoRefused: isInputVideoRefusal(words) })
  const hint = hintOf(err, input)
  const flipped = await markJobFailed(jobId, {
    error_message: userFacingMessage(err, err.message),
    error_detail: err.contentPolicyClass ? `The video model refused this for its content (${err.contentPolicyClass}).` : NEUTRAL_FAILURE_DETAIL.failed,
    reconcile_last_error: "upstream_failed",
    ...(hint ? { error_hint: hint } : {}),
  })
  if (flipped) await refundReservedCreditsForJob(jobId)
}

/**
 * Leaves the row for a process that can read it — attempts NOT bumped — until
 * it is {@link ALTERNATE_ROUTE_UNREAD_LIMIT_MS} past its stamp; then it is failed and refunded.
 */
async function leaveAlone(jobId: string, current: CurrentRow, why: string, opts?: { alert?: boolean }): Promise<void> {
  if (ageMs(current.provider_call_started_at) <= ALTERNATE_ROUTE_UNREAD_LIMIT_MS) return
  if (opts?.alert) console.error(`[ALERT] job ${jobId}: ${why}; failing and refunding it at the age bound.`)
  console.warn(`[reconcile/alternate-route] job ${jobId}: ${why} for over ${ALTERNATE_ROUTE_UNREAD_LIMIT_MS / 3_600_000} hours; failing and refunding it`)
  const flipped = await markJobFailed(jobId, {
    error_message: "This video could not be finished, and it will not be retried.",
    error_detail: NEUTRAL_FAILURE_DETAIL.unread,
    reconcile_last_error: "alternate_route_unread",
  })
  if (flipped) await refundReservedCreditsForJob(jobId)
}

/**
 * The task still runs (or its status read failed) at the end of this look. A
 * routed run of a waiting lane (lib/routed-wait.ts) is never given up on while
 * its task may still finish: it stays in flight with its hold, NO attempt
 * counted (attempts stay for read and delivery failures after it finishes),
 * until {@link ROUTED_WAIT_MS} from its task's start; then it is failed and
 * refunded. Every other run counts an attempt toward exhaustion, as before.
 */
async function stillRunning(jobId: string, current: CurrentRow, record: AlternateRouteRecord, why: string): Promise<void> {
  if (record.routed !== true || !ROUTED_WAIT_JOB_TYPES.has(current.job_type ?? "")) {
    await bumpAttemptsOrExhaust(jobId, new Error(why))
    return
  }
  if (!routedWaitEnded(current.provider_call_started_at)) {
    if (current.reconcile_last_error !== ROUTED_WAITING_TAG) {
      const { error } = await supabase
        .from("jobs")
        .update({ reconcile_last_error: ROUTED_WAITING_TAG })
        .eq("id", jobId)
        .eq("provider_task_id", current.provider_task_id as string)
        .in("status", [...FAILABLE_STATUSES])
        .select("id")
      if (error) console.warn(`[reconcile/alternate-route] job ${jobId}: noting the routed wait failed: ${error.message}`)
      console.warn(`[reconcile/alternate-route] job ${jobId}: routed task still running (${why}); waiting up to ${ROUTED_WAIT_MS / 3_600_000} h from its start`)
    }
    return
  }
  console.warn(`[reconcile/alternate-route] job ${jobId}: routed task did not finish within ${ROUTED_WAIT_MS / 3_600_000} h of its start (${why}); failing and refunding it`)
  const flipped = await markJobFailed(jobId, {
    error_message: ROUTED_FAILURE_MESSAGE,
    error_detail: NEUTRAL_FAILURE_DETAIL.timedOut,
    reconcile_last_error: "alternate_route_timed_out",
  })
  if (flipped) await refundReservedCreditsForJob(jobId)
}

/**
 * Valid in any process. Never starts a task on the route; at most once per job
 * sends the saved default request (see the module doc).
 */
export async function reconcileAlternateRouteJob(
  row: AlternateRouteJobRow,
  opts?: {
    claimant?: FinalizeClaimant
    /** Keep reading a running task up to the worker's budget — the inline re-pick, inside a live queue handler. Without it: one read a tick (the cron). */
    pollToEnd?: boolean
  },
): Promise<void> {
  const current = await readCurrent(row.id)
  // The row moved on (another reconciler, a fallback, a finish): nothing to do.
  if (
    !current ||
    current.provider_kind !== ALTERNATE_ROUTE_PROVIDER_KIND ||
    current.provider_task_id === null ||
    current.provider_task_id !== row.provider_task_id ||
    !FAILABLE_STATUSES.includes(current.status)
  ) return
  if (foreignVideoRouteStamp(current.input_data)) return
  const record = alternateRouteRecordOf(current.input_data)
  const service = getPluginServices().alternateRoutes
  if (!service) return leaveAlone(row.id, current, "no alternate route service in this process")

  if (isAlternateRouteResending(current.provider_task_id)) {
    // A resend holds the row. Live: its holder finishes it. Older: it died
    // between its claim and its move — never sent again; failed and refunded.
    if (record && Math.abs(Date.now() - record.at) < ALTERNATE_ROUTE_RESEND_LIVE_MS) return
    console.error(`[ALERT] job ${row.id}: a resend of the default request died after its claim; a default task may exist upstream (possible orphan paid task). Failing the job, not sending again.`)
    return failForRouteWords(row.id, record?.message ?? "The task ended and the default request could not be confirmed.", current.input_data)
  }

  const taskRef = alternateRouteTaskRefOf(current.provider_task_id)
  if (!taskRef) {
    // Claimed, no reference saved: the worker died around `start`. A start may
    // still be in flight on a worker that only lost its lock — left for a later look.
    if (ageMs(current.provider_call_started_at) < ALTERNATE_ROUTE_CLAIM_GRACE_MS) return
    console.error(`[ALERT] job ${row.id}: claimed for an alternate route with no task reference saved; a paid task may exist upstream (possible orphan paid task). ${record?.routed ? "Failing and refunding the routed run." : "Sending the default request."}`)
    return resendDefault(row.id, current, record, "claimed-without-reference", "The alternate route was claimed but no task reference was saved.", opts)
  }
  if (!record?.routeId) return leaveAlone(row.id, current, "no route named on the record")

  const deadline = Date.now() + (opts?.pollToEnd ? ALTERNATE_ROUTE_BUDGET_MS : 0)
  let readFailures = 0
  let polled: PluginAlternateRoutePoll | undefined
  for (;;) {
    if (opts?.pollToEnd && isWorkerDraining()) throw new DrainAbortError()
    try {
      polled = await service.poll(record.routeId, taskRef)
      readFailures = 0
    } catch (err) {
      readFailures++
      console.warn(`[reconcile/alternate-route] job ${row.id}: status read failed: ${redactProviderDetail(err instanceof Error ? err.message : String(err)) ?? "(no words)"}`)
      if (!opts?.pollToEnd || readFailures >= ALTERNATE_ROUTE_MAX_READ_FAILURES || Date.now() >= deadline) {
        return stillRunning(row.id, current, record, "alternate route status read failed")
      }
      await sleep(ALTERNATE_ROUTE_POLL_MS)
      continue
    }
    if (polled?.state === "unreadable") return leaveAlone(row.id, current, "the task cannot be read in this process")
    if (polled?.state === "done" || polled?.state === "failed" || polled?.state === "expired") break
    if (!opts?.pollToEnd || Date.now() >= deadline) {
      return stillRunning(row.id, current, record, "alternate route task still in progress")
    }
    await sleep(ALTERNATE_ROUTE_POLL_MS)
  }

  if (polled?.state === "failed" || polled?.state === "expired") {
    const refused = polled.state === "failed" && isRouteContentRefusal(polled)
    // A routed run's send that ended with no result goes on its ledger as such (not billed), with why
    // when the route refused its content (the route's words, admin-only).
    if (record.routed) {
      await recordRouteTaskOutcome(row.id, record.send ?? 1, "", taskRef, polled.state, refused
        ? { refusal: { code: ROUTE_CONTENT_REFUSED_CODE, words: redactProviderDetail(polled.message) ?? "" } }
        : undefined)
    }
    return resendDefault(row.id, current, record, polled.state, polled.message, opts, refused)
  }
  const done = polled as Extract<PluginAlternateRoutePoll, { state: "done" }>
  const url = typeof done.resultUrl === "string" && done.resultUrl.length > 0 ? done.resultUrl : undefined
  if (!url) {
    // `done` means charged: never resent. Left as it is (no bump) until the age
    // bound fails and refunds it; one alert per job.
    if (await noteDoneWithoutResult(row.id, current.provider_task_id, current.input_data, record)) {
      console.error(`[ALERT] job ${row.id}: alternate route task ${taskRef} reads done without a result file (it was charged); not sending the default request.`)
    }
    return leaveAlone(row.id, current, `alternate route task ${taskRef} read done without a result file`, { alert: true })
  }
  // A routed run of a lane whose handler post-processes the provider's clip
  // (an extend stitches it, voiced video and lip-sync lay the voice on it,
  // entity motion attaches it) is never delivered raw from here: its worker
  // is gone, so the job fails and is refunded rather than shipping an
  // unfinished clip. Only the two plain generation lanes are recovered.
  if (record.routed && row.job_type !== "image-to-video" && row.job_type !== "text-to-video") {
    // Reached only when no queue job is left to resume it (a re-pick runs the
    // lane's own handler, which reads this same task and finishes the clip:
    // workers/video-worker.ts `resumesRoutedTask`). The route billed it: the
    // loss is recorded on the row itself (its provider cost on a failed,
    // refunded routed job — what the daily reconciliation lists as such).
    const billed = verifiedReportedUsd(done) ?? undefined
    // The billed task goes on the route ledger (what the job's settle, or the known-loss line, reads).
    await recordRouteTask(row.id, record.send ?? 1, taskRef, usd(done.providerCostUsd) ?? null, "", usd(done.estimatedCostUsd), routeCostBasisOf(done), routeCompletedAtOf(done))
    // A queue entry still holds the job (a retry waiting, a re-pick about to run
    // its handler, which reads this same task and finishes the clip): it is that
    // entry's to finish — never failed from here. A read that fails counts as held.
    if (await stillQueued(row.id)) return leaveAlone(row.id, current, `routed ${row.job_type ?? "video"} run finished on the route; its queue entry will finish it`)
    console.error(`[ALERT] job ${row.id}: a routed ${row.job_type ?? "video"} run finished on the route with no worker left to finish it; its raw clip is not delivered. Failing and refunding (a recorded loss${billed !== undefined ? ` of ${billed.toFixed(4)} USD` : ""}).`)
    const flipped = await markJobFailed(row.id, {
      error_message: ROUTED_FAILURE_MESSAGE,
      error_detail: NEUTRAL_FAILURE_DETAIL.unfinished,
      reconcile_last_error: "alternate_route_unfinished",
      ...(billed !== undefined ? await jobCostColumns(billed) : {}),
    })
    if (flipped) await refundReservedCreditsForJob(row.id)
    return
  }
  if (!isFinalizeJobType(row.job_type)) {
    await bumpAttemptsOrExhaust(row.id, new Error(`unknown job_type for finalize: ${row.job_type ?? "null"}`))
    return
  }
  const providerMs = usd(done.providerMs)
  // A routed run's billed cost goes on its route ledger (what its settlement charges).
  if (record.routed) await recordRouteTask(row.id, record.send ?? 1, taskRef, usd(done.providerCostUsd) ?? null, "", usd(done.estimatedCostUsd), routeCostBasisOf(done), routeCompletedAtOf(done))
  await finalizeRecoveredMedia(
    {
      id: row.id,
      provider_kind: current.provider_kind,
      provider_task_id: current.provider_task_id,
      reconcile_attempts: row.reconcile_attempts,
      job_type: row.job_type,
      input_data: current.input_data,
    },
    row.job_type,
    {
      url,
      // The route's own figure; none reported leaves the planned figure saved with the reference.
      cost: record.routed ? verifiedReportedUsd(done) : (usd(done.providerCostUsd) ?? null),
      // The supplier the plugin names for the route id, as the worker records it (`routedProviderUsed`).
      providerUsed: routedProviderUsed(service, record.routeId),
      ...(providerMs !== undefined ? { providerMs } : {}),
    },
    { claimant: opts?.claimant ?? "cron" },
  )
}

/**
 * Sends the default request saved with the claim to the default upstream,
 * once. The claim is ONE compare-and-set that replaces the held task id with a
 * fresh resend token (`alt:resending:<uuid>`), so from that moment every other
 * write keyed on the held value misses — a worker's fallback, its reference
 * save, a second reconciler's resend — and no writer can bring the old value
 * back. Then the send, then one compare-and-set on the token that moves the row
 * onto the default upstream's kind with the new task. A resend that dies after
 * its claim is never sent again (the token ages out and the job is failed and
 * refunded). With no saved request the job is failed and refunded.
 *
 * After the move the new task is read at once: polled to its end inline (a
 * re-pick inside a live queue handler), or stamped so the next cron tick reads
 * it instead of waiting out the kind's stale threshold.
 */
async function resendDefault(
  jobId: string,
  current: CurrentRow,
  record: AlternateRouteRecord | undefined,
  reason: string,
  upstreamMessage: string,
  opts?: { claimant?: FinalizeClaimant; pollToEnd?: boolean },
  contentRefused = false,
): Promise<void> {
  const held = current.provider_task_id as string
  const fallback = record?.fallback
  // A run the admin routed was priced on the route: it is never sent to the
  // default upstream. It fails and is refunded instead.
  if (record?.routed || videoRouteStampOf(current.input_data, jobId)) {
    if (contentRefused) {
      // The route refused its content: the platform's own content-refusal sentence and hint, as the worker writes them
      // (lib/routed-content-refusal.ts); the route's words stay in this log line and on the ledger.
      console.warn(`[reconcile/alternate-route] job ${jobId}: routed run refused for its content: ${redactProviderDetail(upstreamMessage) ?? "(no words)"}; failing and refunding it, never resending`)
      const err = new RoutedContentRefusalError(upstreamMessage)
      const hint = hintOf(err, current.input_data)
      const flipped = await markJobFailed(jobId, {
        error_message: err.message,
        error_detail: providerDetailOf(err),
        reconcile_last_error: "alternate_route_content_refused",
        ...(hint ? { error_hint: hint } : {}),
      })
      if (flipped) await refundReservedCreditsForJob(jobId)
      return
    }
    console.warn(`[reconcile/alternate-route] job ${jobId}: routed run ended (${reason}); failing and refunding it, never resending`)
    const flipped = await markJobFailed(jobId, {
      error_message: ROUTED_FAILURE_MESSAGE,
      error_detail: endedDetail(reason),
      reconcile_last_error: "alternate_route_failed",
    })
    if (flipped) await refundReservedCreditsForJob(jobId)
    return
  }
  if (!record || !fallback) return failForRouteWords(jobId, upstreamMessage, current.input_data)
  // Every environment's recovery runs on the one job database, and a resend is
  // decided by the deciding process's own routing: only the environment that
  // wrote the record resends it (a record from before it named one: any, as before).
  if (record.env && record.env !== getRuntimeEnv()) {
    return leaveAlone(jobId, current, "another environment's run (its own recovery resends it)")
  }

  const token = `${ALTERNATE_ROUTE_RESENDING_PREFIX}${randomUUID()}`
  const resending: AlternateRouteRecord = { ...record, state: "resubmitting", at: Date.now(), reason, message: upstreamMessage }
  const { data: claimed, error: claimError } = await supabase
    .from("jobs")
    .update({ provider_task_id: token, input_data: withAlternateRouteRecord(current.input_data, resending) })
    .eq("id", jobId)
    .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
    .eq("provider_task_id", held)
    .in("status", [...FAILABLE_STATUSES])
    .select("id")
  if (claimError) console.warn(`[reconcile/alternate-route] job ${jobId}: claiming the resend failed: ${claimError.message}`)
  if (!claimed?.length) return

  // The same gate as every default send (lib/default-run-gate.ts), asked only by
  // the holder of the claim, so no other process can decide this resend at the
  // same time: a resend the routing keeps off the default provider, whose
  // routing is not known, or charged below its cost is never sent. The route
  // already ended, so nothing would try it again: the job fails and its hold is
  // returned, only while it still holds this claim.
  const decision = await defaultSendDecision({
    provider: fallback.modelKey,
    reconcileOpts: { routeJob: { jobId, jobType: (current.job_type ?? "image-to-video") as AlternateRouteJobType } },
    body: fallback.body,
  })
  if (decision !== "allowed") {
    console.warn(`[reconcile/alternate-route] job ${jobId}: alternate route ended (${reason}); the default request is not sent (${decision}); failing and refunding it`)
    const flipped = await markJobFailed(jobId, {
      error_message: DEFAULT_RUN_CLOSED_MESSAGE,
      // A cost-check stop carries its stable reason, as the worker's refusal does.
      error_detail: decision === "uncovered" ? DEFAULT_SEND_UNCOVERED_REASON : endedDetail(reason),
      reconcile_last_error: "alternate_route_default_closed",
      whileTaskIdIs: token,
    })
    if (flipped) await refundReservedCreditsForJob(jobId)
    return
  }

  const body = { ...fallback.body }
  let newTaskId: string
  try {
    newTaskId = (await createKieTask(fallback.taskModel, body, await resendContentCheck(fallback), {
      modelKey: fallback.modelKey,
      dimensions: deriveKieEgressDimensions(body),
    }, { jobId })).taskId
  } catch (err) {
    // The content check refused the resend (a request the route's check was never asked about): final, refunded.
    if (jobBlockOf(err)) return failForBlock(jobId, err, token)
    console.warn(`[reconcile/alternate-route] job ${jobId}: sending the default request failed: ${redactProviderDetail(err instanceof Error ? err.message : String(err)) ?? "(no words)"}`)
    return failForUpstream(jobId, err instanceof Error ? err : String(err), current.input_data)
  }
  // The resend's own resolution and dynamic range: a 4K or HDR Kling 4.0 run keeps the long kind.
  const kind = providerKindForVideoModel(fallback.modelKey, { resolution: body.resolution, dynamicRange: body.dynamic_range, duration: body.duration })
  // The cron reads a row once it is past its kind's threshold: a resend the
  // cron made is stamped just past it, so the next tick reads the new task.
  const stampedAt = opts?.pollToEnd ? Date.now() : Date.now() - STALE_THRESHOLD_MS[kind] - 1_000
  const { data: moved, error: moveError } = await supabase
    .from("jobs")
    .update({
      provider_kind: kind,
      provider_task_id: newTaskId,
      provider_call_started_at: new Date(stampedAt).toISOString(),
      reconcile_attempts: 0,
      // A planned figure saved with the route's reference is not the default route's.
      ...(await jobCostColumns(null)),
      input_data: withAlternateRouteRecord(current.input_data, {
        state: "fell-back",
        at: Date.now(),
        reason,
        fallback,
        ...(record.routeId ? { routeId: record.routeId } : {}),
        ...(record.taskRef ? { taskRef: record.taskRef } : {}),
      }),
    })
    .eq("id", jobId)
    .eq("provider_task_id", token)
    .in("status", [...FAILABLE_STATUSES])
    .select("id")
  if (!moved?.length) {
    console.error(`[ALERT] job ${jobId}: default task ${newTaskId} was sent but the job moved on, so nothing waits on it (possible orphan paid task). ${moveError?.message ?? ""}`)
    return
  }
  console.warn(`[reconcile/alternate-route] job ${jobId}: alternate route ended (${reason}); sent the default request as task ${newTaskId}`)
  if (opts?.pollToEnd) {
    await reconcileKieJob(
      { id: jobId, provider_kind: kind, provider_task_id: newTaskId, reconcile_attempts: 0, job_type: current.job_type, input_data: current.input_data },
      { claimant: opts.claimant ?? "worker", pollAttempts: MAX_POLL_ATTEMPTS },
    )
  }
}

/** The queue states in which an entry will still run the job's handler. */
const LIVE_QUEUE_STATES: ReadonlySet<string> = new Set(["active", "waiting", "delayed", "prioritized", "waiting-children"])

/**
 * Whether a video-queue entry still holds `jobId` (its stamped entry, else a
 * scan of the live states). A read that fails answers true: the row is looked
 * at again next tick, never failed on a Redis hiccup.
 */
async function stillQueued(jobId: string): Promise<boolean> {
  try {
    const { videoQueue } = await import("../queue.js")
    const stored = await readBullEntry(jobId)
    if (stored?.queue === "video-generation") {
      const entry = await videoQueue.getJob(stored.bullJobId)
      if (entry && LIVE_QUEUE_STATES.has(await entry.getState())) return true
    }
    const live = await videoQueue.getJobs(["active", "prioritized", "waiting", "delayed"], 0, 500)
    return live.some((j) => (j?.data as { jobId?: string } | undefined)?.jobId === jobId)
  } catch {
    return true
  }
}
