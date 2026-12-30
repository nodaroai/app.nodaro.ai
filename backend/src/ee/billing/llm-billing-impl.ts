// @registry-enumerates reserves and settles the metered credit id it is given through CreditsService — a credit id, not a node type, so not a @registry-lookup
// Cloud implementation of the metered LLM billing shim (`lib/llm-billing.ts`):
// the reserve, the guard pre-check and the settle. Loaded through a dynamic
// import() only when credits exist, so community/business builds carry none
// of it (the `ee/lib/credit-guard-impl.ts` pattern).

import type { FastifyReply, FastifyRequest } from "fastify"
import {
  LLM_FEATURE_DEFAULTS,
  defaultReasoningEffort,
  llmDefaultsFeature,
  supportsAdvancedMode,
  type LlmFeature,
} from "@nodaro/shared/llm-models"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { getAppSettings } from "../../lib/app-settings.js"
import { supabase } from "../../lib/supabase.js"
import { insertAppReport } from "../../lib/app-reports.js"
import { FAILABLE_STATUSES } from "../../lib/job-failure.js"
import { HEARTBEAT_SYNC_KIND } from "../../lib/reconcile/types.js"
import {
  METERED_SWEEP_MAX_ATTEMPTS,
  bumpMeteredSweepAttempts,
  meteredSweepMark,
  meteredSweepMarker,
  type MeteredSweepMark,
} from "../../lib/reconcile/metered-sweep-attempts.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"
import {
  llmBillingLedgerBilled,
  readLlmBillingLedgerAndCost,
  readLlmCallStart,
  writeLlmBillingLedger,
  type LlmBillingLedgerWrite,
} from "../../lib/llm-billing-ledger.js"
import { type LlmPlannedCall, type LlmReserveResult, type LlmSettleOutcome, type LlmSpend, type LlmBillingRecord } from "../../lib/llm-billing.js"
import type { LlmRequest } from "../../lib/llm/types.js"
import { CreditsService } from "./credits.js"
import { computeActualCredits } from "./credit-anomaly.js"
import { promptGrant } from "../lib/analysis-offers.js"
import { LlmUnpricedModelError, llmChargeId, llmHoldBaseCredits } from "./llm-metered.js"
import { chargeForSettle } from "./agent-run-cap.js"
import { parseMeteredLlmId } from "./metered-llm-id.js"
import { sendLlmModelUnpriced } from "./llm-unpriced-reply.js"
import type { MeteredLlmFeature } from "./llm-typical-usage.js"
import { applyServiceMarkup } from "./service-margin.js"
import { isLlmModelNoLongerServed } from "@nodaro/shared/llm-models"
import { deniedModelRejectionMessage } from "../../lib/surface-deny.js"

/** The 401 a metered call without a user is answered with (the auth middleware's shape). */
export function sendUnauthenticated(reply: FastifyReply): void {
  reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
}

async function deleteJob(jobId: string): Promise<void> {
  const { error } = await supabase.from("jobs").delete().eq("id", jobId)
  if (error) console.warn(`[llm-billing] failed to delete refused job ${jobId}: ${error.message}`)
}

export async function reserveLlmCallImpl(
  req: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  args: { feature: MeteredLlmFeature; calls: readonly [LlmPlannedCall, ...LlmPlannedCall[]]; holdCapCredits?: number },
): Promise<LlmReserveResult> {
  // `undefined` promises a reply was sent: an unauthenticated call gets the guard's 401, never silence.
  if (!req.userId) {
    sendUnauthenticated(reply)
    return undefined
  }
  // A model nothing serves any more is refused here too, before anything is
  // priced or held: a caller that reserves without passing the guard's model
  // door (a plugin route that names its own model) gets the same 403, and the
  // job row goes with it.
  const retired = [...new Set(args.calls.map((call) => call.modelId))].filter(isLlmModelNoLongerServed)
  if (retired.length > 0) {
    await deleteJob(jobId)
    reply.status(403).send({ error: { code: "model_not_available", message: deniedModelRejectionMessage(retired) } })
    return undefined
  }
  let hold: { chargeId: string; holdCredits: number }
  try {
    hold = await llmHoldForCalls(args.feature, args.calls)
  } catch (err) {
    // The backstop for a model chosen after the guard ran (a fallback
    // default): refused before any reservation, and the job row goes too.
    if (!(err instanceof LlmUnpricedModelError)) throw err
    console.warn(`[llm-billing] ${args.feature}: refused unpriced model ${err.modelId} (${err.lane} lane), job=${jobId}`)
    await deleteJob(jobId)
    sendLlmModelUnpriced(reply, err)
    return undefined
  }
  // Verified analysis prompts use the selection price (first free). A metered
  // reservation would bill the account again when the worker settles.
  if (args.feature === "llm-structured" && promptGrant(req)) return { metered: false }
  const { chargeId } = hold
  // A plugin's hold cap (`lib/llm-hold-cap.ts`): never held above it. The settle still charges the actual (D1), and a
  // hold committed whole (D10) is this one.
  const cap = args.holdCapCredits
  const holdCredits = cap !== undefined && Number.isSafeInteger(cap) && cap > 0 ? Math.min(hold.holdCredits, cap) : hold.holdCredits
  const reservation = await reserveCreditsForJob(req, reply, jobId, chargeId, { holdCredits })
  if (!reservation || reply.sent) return undefined
  return { metered: true, reservation, chargeId, holdCredits }
}

// Pure: sized from the calls alone, in a leaf (no credits.ts / credit-guard import) so a price
// surface (the UGC quote) can size a hold without joining this module's import cycle.
import { llmHoldForCalls } from "./llm-hold-for-calls.js"
import { jobCostColumns } from "../../lib/job-cost-columns.js"
export { llmHoldForCalls }

export function llmPrecheckBaseCreditsImpl(
  feature: MeteredLlmFeature,
  body: { llmModel?: string; reasoningEffort?: string; advancedMode?: boolean; maxTokens?: number },
  bodyChars: number,
): number {
  // The feature whose defaults (model, effort) the route runs with when the
  // body names none — one table with `llmPriceKey` (`LLM_FEATURE_DEFAULTS_FROM`).
  const defaults = llmDefaultsFeature(feature) as LlmFeature
  const modelId = body.llmModel || LLM_FEATURE_DEFAULTS[defaults]
  if (!modelId) throw new LlmUnpricedModelError(String(body.llmModel ?? feature), "kie")
  const reasoningEffort = body.reasoningEffort ?? defaultReasoningEffort(defaults, body.llmModel)
  const request: LlmRequest = {
    modelId,
    system: "",
    messages: [],
    maxTokens: body.maxTokens,
    reasoningEffort: reasoningEffort as LlmRequest["reasoningEffort"],
    // Advanced mode is the direct pin the route sends; a stale flag on a model with no direct lane is ignored.
    requireLane: body.advancedMode && supportsAdvancedMode(modelId) ? "direct" : undefined,
  }
  // The body's length counted as ASCII text (never a string of that length).
  return llmHoldBaseCredits(modelId, { request, extraTextChars: Math.max(0, Math.floor(Number.isFinite(bodyChars) ? bodyChars : 0)) })
}

/**
 * The billing ledger written to the server-only column `jobs.llm_billing`
 * (migration 552 — never `output_data`, which users can read) — the settled
 * record, or, for a billed call whose cost could not be computed, a ledger
 * with no cost (`costUsd: null`, `source: "uncomputable"`). A non-empty
 * ledger (`calls > 0`) is what tells the reconcile sweep a metered job WAS
 * billed, so it charges the hold instead of refunding (R20).
 */
type JobBillingLedger = LlmBillingLedgerWrite

/**
 * `provider_cost` when known and `credits_actual` only from a confirmed
 * receipt, then the server-only ledger column — two writes, so a failed
 * ledger write never takes the charge it records with it.
 */
async function writeJobBilling(jobId: string, billing: JobBillingLedger, charged: number | undefined): Promise<void> {
  try {
    if (billing.costUsd !== null || charged !== undefined) {
      const { error } = await supabase
        .from("jobs")
        .update({
          ...(billing.costUsd !== null ? await jobCostColumns(billing.costUsd) : {}),
          ...(charged !== undefined ? { credits_actual: charged } : {}),
        })
        .eq("id", jobId)
      if (error) console.warn(`[llm-billing] failed to record the charge on job ${jobId}: ${error.message}`)
    }
    await writeLlmBillingLedger(jobId, billing)
  } catch (err) {
    console.warn(`[llm-billing] failed to record billing on job ${jobId}: ${(err as Error).message}`)
  }
}

/**
 * Where a settle records what it charged: by default the JOB's row
 * ({@link writeJobBilling}: `provider_cost`, `credits_actual`, the ledger
 * column). A metered SIDE hold (migration 554, `llm-side-hold-impl.ts`) passes
 * its own, which writes only its `llm_side_holds` row — the job's billing is
 * never touched by a call made beside it.
 */
export type LlmBillingSink = (billing: LlmBillingLedgerWrite, charged: number | undefined) => Promise<void>

/** The size of a usage log's hold (`credits_used`), or undefined when it cannot be read. */
async function readHold(usageLogId: string): Promise<number | undefined> {
  const { data } = await supabase.from("usage_logs").select("credits_used").eq("id", usageLogId).maybeSingle()
  const used = (data as { credits_used?: unknown } | null)?.credits_used
  return typeof used === "number" && Number.isFinite(used) ? used : undefined
}

/**
 * Commit the hold WHOLE — for a call whose cost cannot be computed (a lane or
 * model with no rate, a non-finite figure). It reached the vendor, so it is
 * never refunded; the hold is what it was priced at. Through the METERED
 * commit (`collectOverHold`, actual = the hold), whose receipt is the only
 * proof it settled: no receipt → `unsettled` (the row stays reserved for the
 * sweep, which charges it too — the ledger marks the job billed). Loud,
 * because it means a rate is missing.
 */
async function commitHoldWhole(
  usageLogId: string,
  jobId: string,
  chargeId: string,
  spend: LlmSpend,
  reason: unknown,
  holdCredits: number | undefined,
  sink: LlmBillingSink,
  observe?: LlmSettleObserver,
): Promise<LlmSettleOutcome> {
  console.error(`[llm-billing] ALERT: the cost of job ${jobId} (${chargeId}) cannot be computed — committing its hold whole:`, reason)
  const ledger: JobBillingLedger = { costUsd: null, source: "uncomputable", calls: spend.attempts.length, lanes: spend.attempts.map((a) => a.lane), chargeId }
  const hold = holdCredits ?? (await readHold(usageLogId))
  if (hold === undefined) {
    // Nothing is committed without an amount the receipt can confirm. The
    // ledger marks the job billed, so the sweep charges the hold (R20).
    console.error(`[llm-billing] job ${jobId}: its hold could not be read — left reserved for the reconcile sweep`)
    await sink(ledger, undefined)
    return { outcome: "unsettled" }
  }
  const receipt = await CreditsService.commitCredits(usageLogId, hold, { collectOverHold: true })
  // A log another settle already COMMITTED (a re-run after a confirmed
  // settle) is charged — never `unsettled`.
  const committed = receipt ? undefined : await alreadyCommittedCharge(usageLogId, jobId, chargeId, hold, null)
  await sink(ledger, receipt ? receipt.charged : committed?.charged)
  if (committed) return { outcome: "charged", charged: committed.charged, shortfall: committed.uncollected }
  if (!receipt) {
    await reportSettleFoundHoldReturned(jobId, usageLogId, chargeId, null, hold)
    console.error(`[llm-billing] job ${jobId}: the whole-hold commit (${hold} credits) was not confirmed — left to the reconcile sweep`)
    return { outcome: "unsettled" }
  }
  // This settle's own commit moved the hold: the one answer that is a whole-hold charge of ours.
  observe?.onOwnWholeHoldCommit?.(receipt.charged)
  observe?.onOwnCommit?.(receipt.charged)
  return { outcome: "charged", charged: receipt.charged, shortfall: receipt.shortfall }
}

/**
 * What a caller may learn of HOW a settle charged, beside its outcome (which
 * stays the same for every caller): `onOwnWholeHoldCommit` is called only when
 * the hold was committed whole by this settle's own commit (a receipt in hand)
 * — never for a log another writer had already committed.
 */
export interface LlmSettleObserver {
  readonly onOwnWholeHoldCommit?: (charged: number) => void
  /** Called when this settle's own commit moved the hold — at its actual or whole — never for another writer's. */
  readonly onOwnCommit?: (charged: number) => void
}

/**
 * A settle whose commit missed because the hold had already been REFUNDED
 * by the live sweep's return, or by the cancel of a run that read as dead (it
 * returned the hold while the call was still being answered): the answer went
 * out and nothing can be charged for it.
 * Filed for the admins, so every free answer that gets through is seen.
 * Only for a job of the watched kind (HEARTBEAT_SYNC_KIND) — the only jobs
 * either of them returns, and written only while its setting is on — so every
 * other settle (a worker's, a plugin's, a side hold's, a cancel's) files
 * nothing new. On a commit that missed, the log's state is read; the job is
 * read only when the log is in fact refunded. Never throws.
 */
async function reportSettleFoundHoldReturned(jobId: string, usageLogId: string, chargeId: string, costUsd: number | null, credits: number | undefined): Promise<void> {
  const state = await readLogState(usageLogId)
  if (state?.status !== "refunded") return
  try {
    const { data } = await supabase.from("jobs").select("provider_kind").eq("id", jobId).maybeSingle()
    if ((data as { provider_kind?: unknown } | null)?.provider_kind !== HEARTBEAT_SYNC_KIND) return
  } catch {
    return
  }
  console.error(`[llm-billing] ALERT: job ${jobId}: its call was billed, but its hold (log ${usageLogId}, ${chargeId}) had already been refunded — nothing was charged`)
  await insertAppReport({
    node: "llm-billing-settle",
    kind: "metered-settle-found-hold-returned",
    severity: "error",
    title: `Metered LLM job ${jobId}: its call was billed, but its hold had already been refunded — nothing was charged`,
    payload: { usageLogId, chargeId, costUsd, credits: credits ?? null },
    jobId,
  })
}

/**
 * A metered commit refused because the log is ALREADY COMMITTED
 * (`commit_credits_metered` locks only `status = 'reserved'` and raises "Usage
 * log not found" otherwise; its wrapper answers undefined for every error, so
 * the log's own state is read to tell the two apart). The case: a worker job
 * re-run after a CONFIRMED settle — a stall re-pick of a process that died
 * between the commit and the job's terminal write (an LLM job has no
 * provider task to resume, and the re-pick does not bump `attemptsMade`).
 *
 * The job IS charged — the log's `credits_charged`, its `credits_actual` —
 * so it is never `unsettled`: the reconcile sweep reads only `reserved` logs,
 * would answer not-metered and FAIL a job the user already paid for (D10).
 * What this settle would charge beyond that — the re-run's own calls, carried
 * in on top of the earlier attempt's cost by the start floor — cannot be
 * collected on a committed log, so it is logged as an `uncollected_overrun`
 * anomaly (the earlier settle's own shortfall, already logged by the RPC, is
 * not counted twice). Undefined — today's `unsettled` — for a log still
 * `reserved` (a real RPC failure), refunded, or unreadable.
 */
async function alreadyCommittedCharge(
  usageLogId: string,
  jobId: string,
  chargeId: string,
  asked: number,
  costUsd: number | null,
): Promise<{ charged: number; uncollected: number } | undefined> {
  let row: { status?: unknown; credits_charged?: unknown; credits_used?: unknown; user_id?: unknown; metadata?: unknown }
  try {
    const { data, error } = await supabase
      .from("usage_logs")
      .select("status, credits_charged, credits_used, user_id, metadata")
      .eq("id", usageLogId)
      .maybeSingle()
    if (error || !data) return undefined
    row = data as typeof row
  } catch {
    return undefined
  }
  const charged = row.credits_charged
  if (row.status !== "committed" || typeof charged !== "number" || !Number.isInteger(charged) || charged < 0) return undefined
  const overrun = (row.metadata as { overrun?: { shortfall?: unknown } } | null)?.overrun
  const priorShortfall = typeof overrun?.shortfall === "number" && Number.isInteger(overrun.shortfall) && overrun.shortfall > 0 ? overrun.shortfall : 0
  // A job of an agent-started editor run is never charged more than its hold
  // (agent-run-cap.ts): what it would charge is the hold at most, so a re-run
  // of one is not filed as a shortfall it was never meant to collect.
  const settle = chargeForSettle(row, asked)
  const wouldCharge = settle.kind === "capped" ? settle.charge : asked
  const uncollected = Math.max(0, wouldCharge - charged - priorShortfall)
  console.error(
    `[llm-billing] job ${jobId}: usage log ${usageLogId} (${chargeId}) was already committed at ${charged} credits — charged; ` +
      `${uncollected} credit(s) this settle would add cannot be collected on a committed log`,
  )
  if (uncollected > 0 && (await uncollectedOverrunLogged(usageLogId, uncollected, wouldCharge))) {
    // R39: an IDENTICAL repeat — the same log, type and amount (a settle and a
    // failure net both landing here, a second re-run of the same spend) — is
    // already flagged for review: never a duplicate. A DIFFERENT shortfall on
    // the same log (a re-run that billed more; the RPC's own shortfall row is
    // another amount) is a new fact and is logged.
    console.warn(`[llm-billing] job ${jobId}: usage log ${usageLogId} already has this uncollected_overrun anomaly (${uncollected} credit(s)) — not logged again`)
  } else if (uncollected > 0) {
    let logged = false
    try {
      const { error } = await supabase.from("credit_anomalies" as "assets").insert({
        // A side hold whose job was deleted settles with no job ("").
        job_id: jobId || null,
        user_id: typeof row.user_id === "string" ? row.user_id : null,
        usage_log_id: usageLogId,
        model_identifier: chargeId,
        credits_estimated: typeof row.credits_used === "number" ? row.credits_used : charged,
        credits_actual: wouldCharge,
        diff: uncollected,
        ...(costUsd !== null ? { provider_cost_usd: costUsd } : {}),
        anomaly_type: "uncollected_overrun",
        status: "pending",
      } as Record<string, unknown>)
      if (error) console.error(`[llm-billing] job ${jobId}: could not log its uncollected overrun: ${error.message}`)
      else logged = true
    } catch (err) {
      console.error(`[llm-billing] job ${jobId}: could not log its uncollected overrun:`, err)
    }
    // Never silent (D10): the anomaly row, else an app report.
    if (!logged) {
      await insertAppReport({
        node: "llm-billing",
        kind: "metered-uncollected-overrun",
        severity: "error",
        title: `Metered LLM job ${jobId} re-ran after its settle: ${uncollected} credit(s) could not be collected`,
        payload: { usageLogId, chargeId, charged, wouldCharge, uncollected },
        ...(jobId ? { jobId } : {}),
      })
    }
  }
  return { charged, uncollected }
}

/**
 * Whether `usage_logs` row `usageLogId` already has an `uncollected_overrun`
 * anomaly for exactly `uncollected` credits against the same `wouldCharge`
 * (R39 + m4 — the dedupe key: usage log × type × amount × actual: the
 * anomaly's `diff`, the credits that could not be collected — the quantity the
 * RPC's own row records as its shortfall — and its `credits_actual`, the charge
 * that shortfall was measured against). A read that fails answers false — the
 * row is logged again rather than not at all (never silent).
 */
async function uncollectedOverrunLogged(usageLogId: string, uncollected: number, wouldCharge: number): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("credit_anomalies" as "assets")
      .select("id")
      .eq("usage_log_id", usageLogId)
      .eq("anomaly_type", "uncollected_overrun")
      .eq("diff", uncollected)
      .eq("credits_actual", wouldCharge)
      .limit(1)
    if (error) return false
    return Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

export async function settleLlmUsageLogImpl(
  usageLogId: string,
  jobId: string,
  chargeId: string,
  spend: LlmSpend,
  holdCredits?: number,
  /** Where the charge is recorded — default the job's row; a side hold passes its own (554). */
  sink: LlmBillingSink = (billing, charged) => writeJobBilling(jobId, billing, charged),
  /** Told how the settle charged (`LlmSettleObserver`): the reconcile sweep's report reads it. */
  observe?: LlmSettleObserver,
): Promise<LlmSettleOutcome> {
  try {
    if (!spend.billedAnything) {
      await CreditsService.refundCredits(usageLogId)
      return { outcome: "refunded" }
    }
    let record: LlmBillingRecord
    try {
      record = spend.record
      if (!Number.isFinite(record.costUsd) || record.costUsd < 0) throw new Error(`non-finite cost ${record.costUsd}`)
    } catch (err) {
      // Billed, but not costable: charge the hold, never refund (a refund would make an unpriced lane free).
      return await commitHoldWhole(usageLogId, jobId, chargeId, spend, err, holdCredits, sink, observe)
    }
    // A call that reached the vendor is charged at least the floor (1 base credit).
    const credits = await computeActualCredits(Math.max(record.costUsd, CREDIT_BASE_USD), chargeId)
    // D1: an overrun above the hold is the expected outcome — commit_credits_metered
    // collects it from the payer and logs a true shortfall itself; no anomaly here.
    const outcome = await CreditsService.commitCredits(usageLogId, credits, { collectOverHold: true })
    // `undefined` is a failed RPC (the row stays reserved) OR a log already
    // committed by an earlier settle (a re-run after a confirmed settle): the
    // log's state tells them apart. Committed → charged at what it recorded.
    const committed = outcome ? undefined : await alreadyCommittedCharge(usageLogId, jobId, chargeId, credits, record.costUsd)
    // R13: credits_actual is a confirmed charge — the receipt's `charged`, or the committed log's.
    await sink({ ...record, chargeId }, outcome ? outcome.charged : committed?.charged)
    if (committed) return { outcome: "charged", charged: committed.charged, shortfall: committed.uncollected }
    if (!outcome) {
      // A hold the live sweep already returned: the answer went out free — told to the admins.
      await reportSettleFoundHoldReturned(jobId, usageLogId, chargeId, record.costUsd, credits)
      // Nothing is claimed as charged; the still-reserved hold is the
      // reconcile sweep's (C3).
      console.error(`[llm-billing] settle of job ${jobId} (log ${usageLogId}, ${chargeId}, ${credits} credits) was not confirmed — left to the reconcile sweep`)
      return { outcome: "unsettled" }
    }
    observe?.onOwnCommit?.(outcome.charged)
    return { outcome: "charged", charged: outcome.charged, shortfall: outcome.shortfall }
  } catch (err) {
    console.error(`[llm-billing] settle of job ${jobId} (log ${usageLogId}, ${chargeId}) failed — the hold stays reserved for the reconcile sweep:`, err)
    return { outcome: "unsettled" }
  }
}

/** What the sweep does with a stale job after `settleSweptMeteredLlmJobImpl`. */
export type SweptMeteredLlmVerdict =
  /** No metered hold, or a metered job that CONFIRMEDLY billed nothing: refund as today. */
  | "not-metered"
  /** Every billed metered hold is committed (confirmed): fail the job, refund any other hold. */
  | "settled"
  /**
   * `liveSweep` only, at the attempt cap: the call started and its cost was
   * never recorded. Nothing was committed: the caller fails the job (pinned to
   * the stamps it read), then returns its holds and reports what each refund
   * moved (`returnSweptMeteredHoldsImpl`).
   */
  | "returned"
  /** Not settled yet (an error, no receipt): attempts bumped, the job left sweepable for the next tick. */
  | "retry"

export { METERED_SWEEP_MAX_ATTEMPTS } from "../../lib/reconcile/metered-sweep-attempts.js"

/** Marks only ever get stronger across ticks: none → cost unknown → billed. */
const MARK_RANK: Readonly<Record<MeteredSweepMark, number>> = { none: 0, "cost-unknown": 1, billed: 2 }

function strongerMark(a: MeteredSweepMark, b: MeteredSweepMark): MeteredSweepMark {
  return MARK_RANK[a] >= MARK_RANK[b] ? a : b
}

/**
 * The admin report of a hold the LIVE sweep charged whole, through the metered
 * commit (the plain commit at the cap files its own, below). `why`: what kept
 * it from the actual.
 */
async function reportWholeHoldCharge(
  jobId: string,
  log: { id: string; action: unknown; hold: number | undefined },
  attempts: number,
  charged: number,
  why: string,
): Promise<void> {
  await insertAppReport({
    node: "llm-billing-sweep",
    kind: "metered-hold-charged-whole",
    severity: "error",
    title: `Metered LLM job ${jobId}: billed, never settled — hold charged whole (${why})`,
    payload: { usageLogId: log.id, action: log.action, hold: log.hold ?? null, attempts, charged, why },
    jobId,
  })
}

/** How many times one pass asks for a refund (or a charge) of a hold before it reads where the hold ended. */
const RETURN_ATTEMPTS = 2

/**
 * The return of a job's holds after the live sweep failed it on a `returned`
 * verdict — run only by the sweep whose flip landed (pinned to the stamps the
 * scan read and to a row that recorded no billed call) — or, with `by:
 * "cancel"`, after a cancel that found its text call already dead cancelled it
 * (`lib/cancel-dead-text-call.ts`: the same facts, held by the filters of the
 * write that cancelled it). In order:
 *
 *  1. The row's billing is read AGAIN: a route that was in fact alive may have
 *     recorded its billed answer between the settle's read and the flip, or
 *     since. If the row now shows the call billed, nothing is refunded: the
 *     metered hold is settled at its actual from the row, the way the cap's
 *     billed path does (the hold whole when that cannot be priced or is not
 *     confirmed, and whole for several metered holds). A read that fails twice
 *     returns the holds as with nothing billed: the pinned flip has just
 *     proved nothing was billed when it landed, and billing that arrives later
 *     belongs to a live route, whose own settle then finds its hold returned
 *     and reports it. The hold's report says its billing was not read again.
 *  2. Otherwise each metered hold is refunded — asked up to
 *     {@link RETURN_ATTEMPTS} times in this pass — and only then read for
 *     where it ended.
 *  3. Every other hold of the job (not metered) is refunded the same way.
 *
 * Each metered hold is reported ONCE, by its final state in this pass:
 *  - `metered-hold-returned-at-cap` — this sweep's refund moved it
 *    (`metered-hold-returned-on-cancel` when a cancel returned it);
 *  - `metered-hold-charged-when-billing-arrived` — this sweep charged it
 *    (step 1), at its actual or whole;
 *  - `metered-hold-charged-by-another-writer` — committed by another writer
 *    (the route's own settle, a sweep on older code), with what it charged;
 *  - `metered-hold-return-unconfirmed` — still held, or unreadable.
 * A hold that is not metered and is still held, or unreadable, after its
 * refunds is reported too (`hold-return-unconfirmed`); one it returned is not.
 * A hold this sweep charged is reported as charged on its receipt, even when
 * reading it back fails (`readBack: "failed"`).
 * A hold refunded before this return (by another path) is not named.
 * `allReturned` is true only when this pass returned at least one metered
 * hold, every metered hold of the job is returned by it, and nothing else of
 * the job is still held — the one case in which the job may read that its
 * credits were returned. Never throws (`insertAppReport` catches; a refund or
 * commit that throws counts as one that did not land).
 */
export async function returnSweptMeteredHoldsImpl(jobId: string, attempts: number, opts: { by?: "sweep" | "cancel" } = {}): Promise<{ allReturned: boolean }> {
  type LogRow = { id?: unknown; action?: unknown; credits_used?: unknown; status?: unknown; credits_charged?: unknown }
  const byCancel = opts.by === "cancel"
  const who = byCancel ? "the cancel" : "the sweep"
  const report = (kind: string, title: string, payload: Record<string, unknown>) =>
    insertAppReport({ node: byCancel ? "llm-billing-cancel" : "llm-billing-sweep", kind, severity: "error", title, payload: { ...payload, attempts }, jobId })
  let rows: LogRow[] | undefined
  try {
    const { data, error } = await supabase.from("usage_logs").select("id, action, credits_used, status, credits_charged").eq("job_id", jobId)
    if (!error && Array.isArray(data)) rows = data as LogRow[]
  } catch {
    rows = undefined
  }
  if (rows === undefined) {
    await report("metered-hold-return-unconfirmed", `Metered LLM job ${jobId}: failed to return its hold — its usage logs could not be read`, { usageLogId: null, action: null, hold: null, status: null })
    return { allReturned: false }
  }
  const holdOf = (r: LogRow) => (typeof r.credits_used === "number" && Number.isFinite(r.credits_used) ? r.credits_used : undefined)
  const isMetered = (r: LogRow) => typeof r.id === "string" && typeof r.action === "string" && parseMeteredLlmId(r.action) !== null
  const metered = rows.filter(isMetered).filter((r) => r.status !== "refunded")
  const others = rows.filter((r) => typeof r.id === "string" && !isMetered(r) && r.status === "reserved")

  /** Refund `ids` (each asked up to RETURN_ATTEMPTS times while still reserved), then read where each ended. */
  const refundAll = async (ids: string[]) => {
    for (let attempt = 0; attempt < RETURN_ATTEMPTS; attempt++) {
      for (const id of ids) {
        const now = attempt === 0 ? { status: "reserved" } : await readLogState(id)
        if (now?.status !== "reserved") continue
        try {
          await CreditsService.refundCredits(id)
        } catch (err) {
          console.error(`[llm-billing] sweep: refund of log ${id} (job ${jobId}) threw:`, err)
        }
      }
    }
    return new Map(await Promise.all(ids.map(async (id) => [id, await readLogState(id)] as const)))
  }
  /** Every other hold (not metered): refunded, and one report for each that did not end returned. */
  const othersFinal = async () => {
    const final = await refundAll(others.map((r) => r.id as string))
    let allBack = true
    for (const r of others) {
      const after = final.get(r.id as string)
      if (after?.status === "refunded") continue
      allBack = false
      await report(
        "hold-return-unconfirmed",
        `Job ${jobId}: ${who} went to return a hold beside its metered one, and it is not confirmed returned`,
        { usageLogId: r.id, action: r.action ?? null, hold: holdOf(r) ?? null, status: typeof after?.status === "string" ? after.status : null },
      )
    }
    return allBack
  }

  // 1. The row's billing, read again after the flip.
  let billing = await readLlmBillingLedgerAndCost(jobId)
  if (!billing.ok) billing = await readLlmBillingLedgerAndCost(jobId)
  const billingReread = billing.ok ? "read" : "failed"
  const reservedMetered = metered.filter((r) => r.status === "reserved")
  if (billing.ok && ((typeof billing.providerCost === "number" && billing.providerCost > 0) || llmBillingLedgerBilled(billing.ledger))) {
    const own = new Map<string, { charged: number; how: "actual" | "whole" }>()
    {
      if (reservedMetered.length === 1) {
        const log = reservedMetered[0]!
        const chargeId = log.action as string
        const { meteredSpendFromRow } = await import("../../lib/llm-row-spend.js")
        const fromRow = await meteredSpendFromRow(jobId, chargeId)
        if (fromRow && !fromRow.readFailed && fromRow.spend.billedAnything) {
          const seen: { whole?: number; any?: number } = {}
          await settleLlmUsageLogImpl(log.id as string, jobId, chargeId, fromRow.spend, holdOf(log), undefined, {
            onOwnWholeHoldCommit: (charged) => { seen.whole = charged },
            onOwnCommit: (charged) => { seen.any = charged },
          })
          if (seen.any !== undefined) own.set(log.id as string, { charged: seen.any, how: seen.whole !== undefined ? "whole" : "actual" })
        }
      }
      // Anything not charged at its actual: the hold whole, through the metered commit (the cap's billed path).
      for (const log of reservedMetered) {
        const id = log.id as string
        const hold = holdOf(log)
        if (own.has(id) || hold === undefined) continue
        let receipt: Awaited<ReturnType<typeof CreditsService.commitCredits>> = undefined
        try {
          receipt = await CreditsService.commitCredits(id, hold, { collectOverHold: true })
        } catch (err) {
          console.error(`[llm-billing] sweep: metered commit of log ${id} (job ${jobId}) threw:`, err)
        }
        if (receipt) {
          own.set(id, { charged: receipt.charged, how: "whole" })
          const { error: writeError } = await supabase.from("jobs").update({ credits_actual: receipt.charged }).eq("id", jobId)
          if (writeError) console.warn(`[llm-billing] sweep: failed to record credits_actual on job ${jobId}: ${writeError.message}`)
        }
      }
    }
    for (const log of metered) {
      const id = log.id as string
      const ours = own.get(id)
      const after = await readLogState(id)
      if (ours) {
        // Our own receipt says it was charged; the read-back only confirms it.
        console.warn(`[llm-billing] sweep: job ${jobId}'s call was recorded billed after its failure — charged ${ours.how === "whole" ? "its hold whole" : "its actual"} (${ours.charged} credits), not returned`)
        await report(
          "metered-hold-charged-when-billing-arrived",
          `Metered LLM job ${jobId}: its call was recorded billed while ${who} returned its hold — charged ${ours.how === "whole" ? "its hold whole" : "its actual"}, not returned`,
          { usageLogId: id, action: log.action, hold: holdOf(log) ?? null, charged: ours.charged, how: ours.how, readBack: after === undefined ? "failed" : String(after.status) },
        )
      } else if (after?.status === "committed") {
        await report(
          "metered-hold-charged-by-another-writer",
          `Metered LLM job ${jobId}: ${who} went to return its hold, but another writer had committed it`,
          { usageLogId: id, action: log.action, hold: holdOf(log) ?? null, charged: typeof after.creditsCharged === "number" ? after.creditsCharged : null },
        )
      } else {
        await report(
          "metered-hold-return-unconfirmed",
          `Metered LLM job ${jobId}: its call was recorded billed while ${who} returned its hold, and its charge is not confirmed`,
          { usageLogId: id, action: log.action, hold: holdOf(log) ?? null, status: typeof after?.status === "string" ? after.status : null },
        )
      }
    }
    await othersFinal()
    return { allReturned: false }
  }

  // 2. Nothing billed on the row (or its billing could not be read again): return each metered hold, then report where it ended.
  const finalMetered = await refundAll(reservedMetered.map((r) => r.id as string))
  let moved = 0
  let notReturned = 0
  for (const log of metered) {
    const id = log.id as string
    const after = log.status === "reserved" ? finalMetered.get(id) : { status: log.status, creditsCharged: log.credits_charged }
    if (log.status === "reserved" && after?.status === "refunded") {
      moved++
      const [when, ended] = byCancel ? ["", "cancelled"] : [` after ${attempts} attempts`, "failed"]
      await report(
        byCancel ? "metered-hold-returned-on-cancel" : "metered-hold-returned-at-cap",
        billingReread === "read"
          ? `Metered LLM job ${jobId}: interrupted, its cost not recorded when ${who} returned its hold${when}`
          : `Metered LLM job ${jobId}: interrupted, its cost not recorded when ${who} ${ended} it; its billing could not be read again before its hold was returned${when}`,
        { usageLogId: id, action: log.action, hold: holdOf(log) ?? null, status: "refunded", billingReread },
      )
      continue
    }
    notReturned++
    if (after?.status === "committed") {
      await report(
        "metered-hold-charged-by-another-writer",
        `Metered LLM job ${jobId}: ${who} went to return its hold, but another writer had committed it`,
        { usageLogId: id, action: log.action, hold: holdOf(log) ?? null, charged: typeof after.creditsCharged === "number" ? after.creditsCharged : null },
      )
    } else {
      await report(
        "metered-hold-return-unconfirmed",
        `Metered LLM job ${jobId}: ${who} went to return its hold, and it is not confirmed returned`,
        { usageLogId: id, action: log.action, hold: holdOf(log) ?? null, status: typeof after?.status === "string" ? after.status : null },
      )
    }
  }
  // 3. Every other hold of the job.
  const othersReturned = await othersFinal()
  return { allReturned: moved > 0 && notReturned === 0 && othersReturned }
}

/** A usage log's settlement state, or undefined when it cannot be read. */
async function readLogState(usageLogId: string): Promise<{ status: unknown; creditsCharged: unknown } | undefined> {
  try {
    const { data, error } = await supabase.from("usage_logs").select("status, credits_charged").eq("id", usageLogId).maybeSingle()
    if (error || !data) return undefined
    const row = data as { status?: unknown; credits_charged?: unknown }
    return { status: row.status, creditsCharged: row.credits_charged }
  } catch {
    return undefined
  }
}

/**
 * The reconcile sweep's settle for a stale job, run BEFORE its terminal flip
 * ("a metered call is never left free"; D10 for the cap):
 *
 *  - `not-metered` — none of the job's reserved logs is a metered id, or the
 *    job CONFIRMEDLY recorded no billed cost AND its call never started (no
 *    stamp, or still the worker's pre-call marker): the sweep refunds as today.
 *  - billed (`provider_cost > 0`, or a billed `llm_billing` ledger), before
 *    the cap (R59, superseding R20): the hold is settled from what the ROW
 *    recorded billed at the ACTUAL (`meteredSpendFromRow` →
 *    {@link settleLlmUsageLogImpl}, the cancelled-hold sweep's path) — D1's
 *    metered commit, an overrun collected, the rest released (D14). A ledger
 *    that cannot be priced (no spend recoverable from a row that says billed,
 *    a row that cannot be read, several metered holds on one job) commits the
 *    hold WHOLE through the metered commit instead. Every receipt in →
 *    `settled` (the sweep then fails the job). Any hold without one →
 *    attempts bumped, `retry`.
 *  - cost unknown (R60 / R36): no billed figure, but the call STARTED (the
 *    row is stamped and carries no pre-call marker), or an earlier tick saw
 *    it so: never refunded below the cap — the hold is kept, `retry`.
 *  - confirmed billed by an earlier tick (the billed mark) while the row now
 *    reads unbilled: never refunded or returned; `retry` until the cap, where
 *    the hold is charged whole.
 *  - at {@link METERED_SWEEP_MAX_ATTEMPTS} (D10), with `liveSweep` (the live
 *    sweep, `sync-sweep.ts`, a run interrupted on our side — asked only while
 *    the app setting `metered_sweep_return_unknown_cost` is on):
 *     · cost unknown → `returned`: nothing committed; the caller fails the job
 *       and returns its holds, reporting what moved. Only on a tick that READ the
 *       row as cost unknown — a read that fails keeps it sweepable instead;
 *     · billed with its spend on the row (one metered hold) → settled at its
 *       ACTUAL first; the hold whole only when that is not confirmed or cannot
 *       be priced;
 *     · every hold charged whole is reported (`metered-hold-charged-whole`).
 *  - at the cap WITHOUT `liveSweep` (the setting off; and always the
 *    cancelled-hold sweep: the call may have been alive when its owner
 *    cancelled it, so a hold is never returned there; a run dead before its
 *    cancel never gets here, `lib/cancel-dead-text-call.ts`): a billed or
 *    cost-unknown hold is charged whole, as before.
 *  - a hold still without a receipt at the cap is charged through the plain
 *    `commit_credits(log, hold)` (actual = hold, no overrun), CONFIRMED by
 *    re-reading the log's status, and an app report filed; only then
 *    `settled`. Not confirmable → `retry` with an alert.
 *  - any read or RPC error → `retry` (attempts bumped), never a refund: an
 *    unknown is never treated as "not billed". At the cap, a job never marked
 *    (a read that keeps failing) falls back to today's fail + refund; a marked
 *    one stays sweepable.
 *  - at the cap the hold counts as charged only when THIS commit moved its
 *    row (reserved before, committed after at the hold); a row another writer
 *    settled is left as it recorded it.
 *
 * The marks across ticks (`reconcile_last_error`): billed, or — written only
 * with `liveSweep` — cost unknown; without it a cost-unknown state is marked
 * billed, as before. A mark only ever gets stronger (none → cost unknown →
 * billed): a job once confirmed billed is never returned.
 */
export async function settleSweptMeteredLlmJobImpl(
  job: {
    id: string
    reconcile_attempts: number
    reconcile_last_error?: string | null
  },
  /**
   * `statuses`: the statuses its own row writes (the attempts bump, the mark)
   * may touch. Default: the live sweep's `FAILABLE_STATUSES`. The
   * cancelled-hold sweep (R38) passes `cancelled` — its row stays cancelled,
   * and its counter must still advance to the cap.
   * `liveSweep`: the live sweep's own cap rules (above). Never the default.
   */
  opts: { statuses?: readonly string[]; liveSweep?: boolean } = {},
): Promise<SweptMeteredLlmVerdict> {
  const statuses = opts.statuses ?? FAILABLE_STATUSES
  const live = opts.liveSweep === true
  const jobId = job.id
  const attempt = job.reconcile_attempts + 1
  const atCap = attempt >= METERED_SWEEP_MAX_ATTEMPTS
  // What an EARLIER tick confirmed (the persisted mark): a billed job is never
  // refunded or returned, a cost-unknown one never refunded below the cap,
  // whatever this tick's reads say.
  const earlier = meteredSweepMark(job.reconcile_last_error)
  // The mark a call whose cost is unknown gets: the live sweep's own, so its
  // cap can tell it from a billed job; without `liveSweep`, the billed mark as
  // before (that sweep charges both alike at its cap).
  const costUnknownMark: MeteredSweepMark = live ? "cost-unknown" : "billed"
  /**
   * Retry next tick (attempts bumped). `confirmedNow` = what this tick KNOWS of
   * the job, joined with what an earlier tick knew: a marked job keeps
   * retrying past the cap (never refunded on a guess). A job never marked (a
   * read that keeps failing) falls back at the cap to today's fail + refund.
   */
  const retry = async (why: string, confirmedNow: MeteredSweepMark): Promise<SweptMeteredLlmVerdict> => {
    const mark = strongerMark(confirmedNow, earlier)
    if (atCap && mark === "none") {
      console.error(`[llm-billing] ALERT: sweep could not classify job ${jobId} after ${attempt} attempts (${why}) — falling back to fail + refund`)
      return "not-metered"
    }
    if (atCap) {
      console.error(`[llm-billing] ALERT: sweep could not settle metered job ${jobId} (${mark}) after ${attempt} attempts (${why}) — kept sweepable, never refunded`)
    } else {
      console.warn(`[llm-billing] sweep: job ${jobId} not settled yet (${why}) — retrying next tick (attempt ${attempt})`)
    }
    await bumpMeteredSweepAttempts(jobId, attempt, why, mark, statuses)
    return "retry"
  }

  const { data: logs, error } = await supabase
    .from("usage_logs")
    .select("id, action, credits_used")
    .eq("job_id", jobId)
    .eq("status", "reserved")
  if (error) return retry(`usage_logs read failed: ${error.message}`, "none")
  const rows = (Array.isArray(logs) ? logs : []) as Array<{ id: string; action?: unknown; credits_used?: unknown }>
  const metered = rows.filter((l) => typeof l.action === "string" && parseMeteredLlmId(l.action) !== null)
  if (metered.length === 0) return "not-metered"

  // No migration-window fallback (R33): a metered reservation exists only once
  // the schema is confirmed, so a failed read here is an error — retried, never
  // read as "not billed". The server-only ledger column through its reader (R32).
  const read = await readLlmBillingLedgerAndCost(jobId)
  if (!read.ok) return retry(`jobs read failed: ${read.error}`, "none")
  const billedOnRow = (typeof read.providerCost === "number" && read.providerCost > 0) || llmBillingLedgerBilled(read.ledger)
  if (!billedOnRow && earlier === "none") {
    // R60 (R36 for the live sweep): nothing billed recorded — but a call that
    // STARTED (stamped, no pre-call marker) may have been billed with its
    // spend never written (the process died mid-call). Cost unknown: never
    // refunded on a guess. Unreadable → retried.
    const started = await readLlmCallStart(jobId)
    if (started === "unknown") return retry("its call start could not be read", "none")
    if (started === "not-started") return "not-metered"
  }
  // Billed on the row, billed per an earlier tick, or cost unknown: from here
  // the job is never refunded — save the live sweep's return of a cost-unknown
  // hold at the cap.
  const billed = billedOnRow || earlier === "billed"
  const markNow: MeteredSweepMark = billed ? "billed" : costUnknownMark

  // Remember the confirmation BEFORE any commit, so a throw later in this tick
  // (caught by the shim) still finds the job marked on the next one. Only ever
  // strengthened: a billed mark is never written back down to cost unknown.
  if (MARK_RANK[markNow] > MARK_RANK[earlier]) {
    try {
      const { error: markerError } = await supabase
        .from("jobs")
        .update({ reconcile_last_error: meteredSweepMarker(billed ? "confirmed metered + billed" : "confirmed metered + call started (cost unknown)", markNow) })
        .eq("id", jobId)
        .in("status", [...statuses])
      if (markerError) console.error(`[llm-billing] sweep: could not persist the billed marker on job ${jobId}: ${markerError.message}`)
    } catch (err) {
      console.error(`[llm-billing] sweep: could not persist the billed marker on job ${jobId}:`, err)
    }
  }

  if (!billedOnRow) {
    // Nothing billed on the ROW — a cost unknown, or a job an earlier tick
    // confirmed billed whose row shows no spend: below the cap the hold is
    // kept in every sweep, whatever the mark (R60) — retried, never refunded,
    // never charged — under the stronger of this tick's mark and the earlier one.
    if (!atCap) return retry("its call started with no billed figure recorded (cost unknown) — the hold is kept to the D10 cap", markNow)
    // At the cap, in the live sweep, for a job no tick ever confirmed billed:
    // the run was interrupted on our side and its cost was never recorded —
    // its hold is returned, not charged. The caller fails the job (pinned to
    // the stamps it read), returns its holds and reports what moved.
    if (live && !billed) {
      console.error(`[llm-billing] ALERT: sweep: job ${jobId}'s call started and its cost was never recorded after ${attempt} attempts — its hold is to be returned: the sweep fails the job, if it is still as the scan read it, and refunds it`)
      return "returned"
    }
    // Otherwise at the cap — no `liveSweep` (the setting off, or the
    // cancelled-hold sweep), or confirmed billed earlier: charged whole, as before (below).
  }

  // Why a hold charged whole below was not charged its actual (the live sweep's report).
  // (Read only by the live sweep's report. A row with nothing billed on it reaches
  // the whole hold there only when an earlier tick confirmed it billed: a cost
  // unknown is returned at the cap instead.)
  let wholeWhy = !billedOnRow
    ? "confirmed billed by an earlier sweep tick, no spend on the row"
    : metered.length > 1 ? "several metered holds on one job" : "its recorded spend cannot be priced"

  // R59: a billed job is settled at its ACTUAL from what the row recorded (one
  // metered hold: the row's spend is that hold's) — before the cap, and at it
  // in the live sweep. Anything that cannot be priced from the row, or whose
  // actual is not confirmed at the cap, commits the hold whole (below).
  if (billedOnRow && metered.length === 1 && (!atCap || live)) {
    const log = metered[0]!
    const chargeId = log.action as string
    const hold = typeof log.credits_used === "number" && Number.isFinite(log.credits_used) ? log.credits_used : undefined
    const { meteredSpendFromRow } = await import("../../lib/llm-row-spend.js")
    const fromRow = await meteredSpendFromRow(jobId, chargeId)
    if (fromRow?.readFailed) {
      if (!atCap) return retry("its billing ledger could not be read", "billed")
      wholeWhy = "its billing ledger could not be read at the attempt cap"
    } else if (fromRow && fromRow.spend.billedAnything) {
      // A spend whose cost cannot be computed is committed whole by the settle itself (`commitHoldWhole`).
      // A spend whose cost cannot be computed is committed whole by the settle
      // itself (`commitHoldWhole`); only a commit of its OWN is a whole-hold
      // charge of this sweep — a log another writer had already committed is
      // charged at that writer's figure, and is not reported as ours.
      const own: { wholeHold?: number } = {}
      const settled = await settleLlmUsageLogImpl(log.id, jobId, chargeId, fromRow.spend, hold, undefined, {
        onOwnWholeHoldCommit: (charged) => {
          own.wholeHold = charged
        },
      })
      if (settled.outcome === "charged") {
        console.warn(`[llm-billing] sweep: job ${jobId} was billed but never settled — charged ${own.wholeHold !== undefined ? "its hold whole" : "its actual"} (${settled.charged} credits, ${chargeId})`)
        if (live && own.wholeHold !== undefined) await reportWholeHoldCharge(jobId, { id: log.id, action: log.action, hold }, attempt, own.wholeHold, "its recorded spend cannot be priced")
        return "settled"
      }
      if (!atCap) return retry("its settle at the actual was not confirmed", "billed")
      wholeWhy = "its settle at the actual was not confirmed at the attempt cap"
      console.error(`[llm-billing] ALERT: sweep: job ${jobId}'s settle at its actual was not confirmed at the attempt cap — committing its hold whole`)
    } else {
      // Billed per the row, yet no spend could be recovered from it: the hold whole (below).
      console.error(`[llm-billing] ALERT: sweep: job ${jobId} recorded a billed call whose spend cannot be priced — committing its hold whole`)
    }
  }

  const unsettled: Array<{ id: string; action: unknown; hold: number | undefined }> = []
  for (const log of metered) {
    const hold = typeof log.credits_used === "number" && Number.isFinite(log.credits_used) ? log.credits_used : undefined
    let receipt: Awaited<ReturnType<typeof CreditsService.commitCredits>> = undefined
    if (hold !== undefined) {
      try {
        receipt = await CreditsService.commitCredits(log.id, hold, { collectOverHold: true })
      } catch (err) {
        // A throw is a missing receipt: it counts toward the cap like any other.
        console.error(`[llm-billing] sweep: metered commit of log ${log.id} threw:`, err)
      }
    }
    if (!receipt) {
      unsettled.push({ id: log.id, action: log.action, hold })
      continue
    }
    console.warn(`[llm-billing] sweep: job ${jobId} was billed but never settled — committed its hold whole (${receipt.charged} credits, ${String(log.action)})`)
    const { error: writeError } = await supabase.from("jobs").update({ credits_actual: receipt.charged }).eq("id", jobId)
    if (writeError) console.warn(`[llm-billing] sweep: failed to record credits_actual on job ${jobId}: ${writeError.message}`)
    // Every hold the live sweep charges whole is reported.
    if (live) await reportWholeHoldCharge(jobId, { id: log.id, action: log.action, hold }, attempt, receipt.charged, wholeWhy)
  }
  if (unsettled.length === 0) return "settled"
  if (!atCap) return retry(`${unsettled.length} metered hold(s) without a receipt`, "billed")

  // D10: the cap — charge the hold through the plain commit. Every await in
  // this loop is non-throwing (readLogState and insertAppReport catch; the
  // commit is wrapped; the jobs writes answer errors) — and should one throw
  // regardless, the persisted billed marker keeps the shim from refunding.
  // It counts as
  // OUR charge only when this commit moved the row: reserved just before it,
  // committed after with credits_charged = the hold. A row someone else
  // settled meanwhile (the route's late settle winning the CAS) is left as
  // that writer recorded it: no report, no credits_actual of ours.
  let allSettled = true
  for (const log of unsettled) {
    const before = await readLogState(log.id)
    if (before === undefined) {
      allSettled = false
      continue
    }
    if (before.status !== "reserved") {
      console.warn(`[llm-billing] sweep: job ${jobId} log ${log.id} was settled by another writer (${String(before.status)}) — left as recorded`)
      continue
    }
    let threw = false
    try {
      await CreditsService.commitCredits(log.id, log.hold)
    } catch (err) {
      threw = true
      console.error(`[llm-billing] sweep: plain commit of log ${log.id} threw:`, err)
    }
    const after = await readLogState(log.id)
    // Ours: reserved just before, committed now, at the hold — or with no
    // credits_charged at all after a call of ours that did not throw (a TS
    // fallback commit from before it wrote credits_charged).
    const ours = after?.status === "committed" &&
      (log.hold === undefined || after.creditsCharged === log.hold || (after.creditsCharged == null && !threw))
    if (!ours && after !== undefined && after.status !== "reserved") {
      console.warn(`[llm-billing] sweep: job ${jobId} log ${log.id} was settled by another writer during the cap commit — left as recorded`)
      continue
    }
    if (!ours) allSettled = false
    await insertAppReport({
      node: "llm-billing-sweep",
      kind: ours ? "metered-hold-charged-at-cap" : "metered-hold-unsettled-at-cap",
      severity: "error",
      title: ours
        ? `Metered LLM job ${jobId}: billed, never settled — hold charged whole after ${attempt} sweep attempts`
        : `Metered LLM job ${jobId}: billed, hold still unsettled after ${attempt} sweep attempts`,
      payload: { usageLogId: log.id, action: log.action, hold: log.hold ?? null, attempts: attempt },
      jobId,
    })
    if (ours) {
      console.error(`[llm-billing] ALERT: sweep charged job ${jobId}'s hold (log ${log.id}) through the plain commit at the attempt cap (D10)`)
      const charged = log.hold ?? (typeof after?.creditsCharged === "number" ? after.creditsCharged : undefined)
      if (charged !== undefined) {
        const { error: writeError } = await supabase.from("jobs").update({ credits_actual: charged }).eq("id", jobId)
        if (writeError) console.warn(`[llm-billing] sweep: failed to record credits_actual on job ${jobId}: ${writeError.message}`)
      }
    }
  }
  return allSettled ? "settled" : retry("the plain commit at the cap could not be confirmed", "billed")
}

/**
 * R61: a DELIBERATE platform refund of a job's OWN metered charges, already
 * settled — a result-policy block, a reviewer's reject or the owner's
 * withdraw of a held job ("a platform gate's false positives are ours", D19;
 * the same shape as R57's side-hold refund). A metered LLM job settles BEFORE
 * its completion write, so the gate finds its hold committed and the job's
 * reservation refund (reserved logs only) cannot reach it. Each committed
 * metered log of the job is reversed by `refund_settled_metered_charge`
 * (migration 554: per payer, for what the commit actually moved, once, the
 * job no longer live). An external-wallet row (its journal is not reversed
 * there), a refusal or a failed RPC is reported — never silent. Answers how
 * many were refunded. Never a D10 path: no other caller refunds a billed call.
 */
export async function refundSettledMeteredJobChargesImpl(jobId: string): Promise<number> {
  const { data, error } = await supabase
    .from("usage_logs")
    .select("id, action")
    .eq("job_id", jobId)
    .eq("status", "committed")
  if (error) throw new Error(error.message)
  let refunded = 0
  for (const row of (Array.isArray(data) ? data : []) as Array<{ id?: unknown; action?: unknown }>) {
    if (typeof row.id !== "string" || typeof row.action !== "string" || parseMeteredLlmId(row.action) === null) continue
    let answer: unknown
    let failure: string | undefined
    try {
      const { data: out, error: rpcError } = await supabase.rpc("refund_settled_metered_charge", { p_usage_log_id: row.id, p_job_id: jobId })
      if (rpcError) failure = rpcError.message
      else answer = out
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err)
    }
    if (answer === "refunded") {
      refunded++
      continue
    }
    if (answer === "not-committed") continue
    await insertAppReport({
      node: "llm-billing",
      kind: "metered-charge-platform-refund-not-applied",
      severity: "error",
      title: `Job ${jobId}: its settled metered charge ${row.id} was not refunded by the platform (${answer === "unsupported" ? "external wallet" : failure ?? String(answer)}) — refund it by hand`,
      payload: { usageLogId: row.id, chargeId: row.action, answer: answer ?? null, failure: failure ?? null },
      jobId,
    })
  }
  return refunded
}
