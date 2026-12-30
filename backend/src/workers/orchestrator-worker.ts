import { assertCanvasExecutionAllowed } from "@nodaro/shared/pipeline"
import {
  findWordlessTranscriptFeeds,
  PREVIEW_REVIEW_REQUIRED,
  PREVIEW_RENDER_NESTED,
  PREVIEW_RENDER_NODE_TYPES,
  CONTINUATION_NOT_FOUND,
  CONTINUATION_SUBSET_REQUIRED,
  type SavedRenderStampReader,
  withWiredSettings,
  isPreviewHoldingType
} from "@nodaro/shared/nodes"
import { UGC_PICK_FIRST_MESSAGE, ugcRunWaitsForPick } from "@nodaro/shared/ugc"
import { bypassTeleports, carriedFieldMappings, usecaseTriesEvery, withNamedHandles } from "@nodaro/render-rules"
import { previewHoldKind, previewHoldKindOf, previewRefusalCode } from "@nodaro/render-rules"
/**
 * Orchestrator worker — processes workflow executions.
 * Loads workflow graph, topological sort, executes nodes level-by-level.
 *
 * Started as a separate BullMQ worker alongside video-worker and render-worker.
 */

import { Worker, DelayedError, type Job } from "bullmq"
import IORedis from "ioredis"
import { exposedVideoLinkNodeIds } from "../lib/exposed-text-caps.js"
import { ugcPublishedGraph } from "../lib/ugc-composed-graph.js"
import { leftOutChoiceRefusal } from "../lib/app-left-out-choice-refusal.js"
import { hiddenRouteChoiceRunRefusal } from "../lib/route-choice-refusal.js"
import { prepareVideoLinksForRun } from "./orchestrator-video-links.js"
import { loadExecutionVideoLinkFiles, mergeVideoLinkFiles, saveExecutionVideoLinkFiles } from "../lib/execution-video-link-files.js"
import { config, hasCredits } from "../lib/config.js"
import { DrainAbortError, isWorkerDraining } from "../lib/worker-drain.js"
import { readExecutionWorkerRow, runUnderRunAdmission } from "../lib/concurrency-lanes/run-admit.js"
import { registerLaneParking } from "../lib/concurrency-lanes/park.js"
import { serverShare } from "../lib/concurrency-lanes/server-share.js"
import { lanesEnforced } from "../lib/concurrency-lanes/sizes.js"
import { lanesMeasureOnly } from "../lib/concurrency-lanes/slot.js"
import { nodeQueueReporter } from "./node-queue-reporter.js"
import { TIER_PARALLELISM } from "../ee/billing/stripe-config.js"
import { executionEvents, type ExecutionEvent } from "../lib/execution-events.js"
import { supabase } from "../lib/supabase.js"
import { readableFailureText, stackHeadOf } from "../lib/network-errors.js"
import { isUserBlocked } from "../lib/access-blocks.js"
import { carriedWalletRefusal } from "../lib/reserve-errors.js"
import { payloadBillingContext, type BillingContext } from "../lib/billing-context.js"
import { monetizationRpcArgs } from "../services/workflow-engine/monetization-args.js"
import { reconcileNodeStatesFromJobs } from "../lib/reconcile/node-states.js"
import { chargedCreditsOfRejection, fanOutProgressOfRejection, retainedOutputOfRejection } from "../services/workflow-engine/failed-node-output.js"
import { settleRunStepCharges } from "../services/workflow-engine/run-step-charges.js"
import { usecaseFanOutRefusal } from "../services/workflow-engine/use-case-request.js"
import { hasAdoptionForTopLevelNode, hasTopLevelAdoption, setAsideUnstampedAdoptions } from "../services/workflow-engine/adopted-jobs.js"
import { DEAD_SEND_STOPPED_CODE } from "../lib/reconcile/dead-send.js"
import { cancelInFlightChildJobs } from "../lib/reconcile/cancel-inflight-jobs.js"
import { updateExecutionWithRetry } from "../lib/execution-writes.js"
// Redis-free leaf (M-10a): the constants only, so importing THIS module never
// opens the orchestration queue connection. The live queue below is still
// loaded lazily, inside the one sweep that needs it.
import {
  ORCHESTRATION_JOB_ATTEMPTS,
  ORCHESTRATOR_ALIVE_STATES,
  ORCHESTRATOR_LOCK_MS,
  ORCHESTRATOR_MAX_STALLED,
  ORCHESTRATOR_STALLED_INTERVAL_MS,
} from "../lib/orchestration-queue-config.js"
// Redis-free leaf too: which deployment this process is, and the one scope
// predicate both stale-execution sweeps share (migration 374).
import { getRuntimeEnv, scopeToRuntimeEnv } from "../lib/runtime-env.js"
import {
  buildExecutionLevels,
  triggerRunScope,
  getEffectivelySkippedIds,
  getUploadDescendantIds,
  computeGatedIds,
  isSourceNode,
  isSkipNode,
} from "../services/workflow-engine/execution-graph.js"
import { computeEmptyInputSkipIds } from "../services/workflow-engine/empty-input-skips.js"
import { resolveNodeInputs, getListInputForNode, getListFanOutForNode } from "../services/workflow-engine/input-resolver.js"
import { normalizeLegacyNodeTypes } from "../services/workflow-engine/normalize-node-types.js"
import { migrateGenerateImageHandles } from "../lib/generate-image-handle-migration.js"
import { extractSourceNodeOutput, extractSavedNodeOutput, fanOutIterationValue } from "../services/workflow-engine/output-extractor.js"
import { runPreviewStops, runHoldsPreview } from "../lib/preview-review-gate.js"
import {
  continuationHeadRefusal,
  continuationInputOverrides,
  continuationRefusal,
  continuationRenderStamps,
  continuationSeeds,
  fromFailedRunSet,
  loadContinuationSource,
  type ContinuationSource,
} from "../services/workflow-engine/run-continuation.js"
import { keptFailedAttempt } from "../services/workflow-engine/failed-attempt.js"
import { previewStopRuleEnabled } from "../lib/preview-stop-rule-flag.js"
import { pinExecutionInputOverrides } from "../lib/execution-input-overrides.js"
import { continuationRootOf, pinRunRoot } from "../lib/continuation-run-root.js"
import { loadInlineGraph } from "../lib/execution-inline-graph.js"
import { wrapperCoverOf } from "../lib/covered-step.js"
import { finalizeUseCaseWrapper } from "../lib/use-case/finalize-wrapper.js"
import { markExecutionCancelled } from "./orchestrator-cancel.js"
import { mirrorUseCaseProgress } from "../lib/use-case/progress.js"
import { nestedPreviewRenders, nestedPreviewRenderLocation } from "../services/workflow-engine/nested-preview-renders.js"
import { seededFromSavedData } from "../services/workflow-engine/saved-data.js"
import { speakerViewRunPreflight, speakerViewVideoRunPreflight } from "../services/workflow-engine/speaker-view-run-preflight.js"
import { unpricedLlmRunPreflight } from "../lib/llm-unpriced-refusal.js"
import { componentRunGraphs } from "../lib/llm-unpriced-component-graphs.js"
import { speakerViewRunStartSourceCheck } from "../services/workflow-engine/speaker-view-source.js"
import { findRelayRehostRefusals, nestedRelayRehostRefusals } from "../services/workflow-engine/relay-rehost-preflight.js"
import { applyEdlRowSentStamps } from "../services/workflow-engine/payload-builder.js"
import { executeNode, loadCompletedFanOutIterations, type ExecuteNodeResult } from "../services/workflow-engine/node-executor.js"
import { labelRefHintContext } from "../services/workflow-engine/label-ref-hint-context.js"
import {
  loadNestedRunGraphs,
  subWorkflowLoadOptions,
  nestedWordlessTranscriptFeeds,
  nestedWordlessFeedMessage,
  subWorkflowOwnerId,
} from "../services/workflow-engine/sub-workflow-handler.js"
import type {
  WorkflowExecutionJob,
  SimpleNode,
  SimpleEdge,
  NodeExecutionState,
  NodeOutput,
  ResolvedInputs,
  OrchestratorContext,
} from "../services/workflow-engine/types.js"
import { STALE_EXECUTION_THRESHOLD_MS, staleExecutionThresholdMs, workflowCapMs } from "../lib/job-budget.js"
import { executionBudgetExcessMs } from "../lib/execution-budget.js"
import { executionQueuedMs, persistRunLaneWait } from "../lib/concurrency-lanes/execution-wait.js"
import { filterCloneNodes, migrateEdgeOutputMode, getEffectiveRepeatCount, REPEATABLE_NODE_TYPES, planFanOut, type FanOutPlan, decodeProviderItem } from "@nodaro/shared/workflow"
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"
import { calculateMonetizationMarkup, resolveEffectiveTier } from "@nodaro/shared/credits"
import { getParameterPromptHint, findForeignCatalogIds, foreignCatalogIdMessage } from "@nodaro/prompts/picker-catalogs"
import { applyInputOverridesToNodes } from "./apply-input-overrides.js"
import { isFrozenLottieOverride, namedWorkNodeIds } from "../services/workflow-engine/named-work.js"
import { savedUserDirectionRefs } from "../services/workflow-engine/node-user-direction.js"
import { buildStatsKey, upsertExecutionStats } from "../services/execution-stats.js"
import { settledWithLimit } from "../lib/settled-with-limit.js"
import { dispatchSlots, type DispatchSlots } from "../lib/dispatch-slots.js"
import { assembleFanOutResult } from "./fan-out-result.js"
import { resolveFanOutIterationInputs } from "./fan-out-inputs.js"
import { hydrateEntityNodes } from "../lib/entity-hydration.js"
import { withRepairedProVideoTakes } from "../lib/repaired-pro-video-takes.js"
import { withLegacyExtensionOutputs } from "../lib/legacy-extension-output.js"
import { withResolvedResultIds } from "../lib/canvas-result-ids.js"
import { settleAppRunFinalEdits } from "../lib/app-run-final-column.js"

/** Env-var ceiling — tier limits are capped by this. */
const MAX_CONCURRENT_NODES_CEILING = config.MAX_CONCURRENT_NODES_PER_EXECUTION

/** Resolve per-execution parallelism limit from user tier (cloud) or env ceiling (self-hosted). */
export function getParallelismLimit(tier: string | undefined): number {
  if (!hasCredits()) return MAX_CONCURRENT_NODES_CEILING
  const tierLimit = TIER_PARALLELISM[tier ?? "free"] ?? TIER_PARALLELISM.free
  return Math.min(tierLimit, MAX_CONCURRENT_NODES_CEILING)
}

/** Who a run's width is decided for: the requester's effective tier and the run's payer. */
export interface DispatchSubject {
  tier: string | undefined
  billingContext: BillingContext
}

/**
 * Whether concurrency lanes are enforced, and how many nodes one run
 * dispatches at once (one level, the list fan-outs inside it, its inline
 * sub-workflows).
 *
 *   - Not enforced: today's per-execution limit. A deployment payer's run
 *     gets the PAYER's grade (stamped into the context at resolve — per
 *     execution, so every requester gets their own budget at that grade; the
 *     requester's own tier prices nothing there); any other run gets
 *     `getParallelismLimit(tier)`. `MAX_CONCURRENT_NODES_PER_EXECUTION` clips both.
 *   - Enforced: `ORCHESTRATOR_DISPATCH_WIDTH`, whatever the tier or payer. The
 *     user's lanes then do the limiting, across every run and entry point; the
 *     width is only the engine's safety valve.
 *
 * Reads the enforcement flag once (fails open to "not enforced"; not at all
 * while limits cannot be turned on in this release). The
 * orchestrator calls it once per run and keeps the answer for the whole run
 * (`ctx.runDispatch`).
 */
export async function resolveRunDispatch(subject: DispatchSubject): Promise<{ lanesEnforced: boolean; width: number }> {
  // Limits locked: never enforced, so the flag is not read (a Redis call no run start may wait for).
  if (!lanesMeasureOnly() && (await lanesEnforced())) return { lanesEnforced: true, width: config.ORCHESTRATOR_DISPATCH_WIDTH }
  const { billingContext } = subject
  const width = billingContext.payer === "deployment"
    ? Math.min(billingContext.entitlements.parallelism, MAX_CONCURRENT_NODES_CEILING)
    : getParallelismLimit(subject.tier)
  return { lanesEnforced: false, width }
}

/** How many nodes one run dispatches at once (see `resolveRunDispatch`). */
export async function dispatchWidth(subject: DispatchSubject): Promise<number> {
  return (await resolveRunDispatch(subject)).width
}

// ---------------------------------------------------------------------------
// Stale execution cleanup
// ---------------------------------------------------------------------------

/**
 * On startup, reconcile executions that were in flight when the previous
 * process exited (e.g. Railway redeploy). The old behavior unconditionally
 * marked every "running" execution as failed — with frequent redeploys,
 * that turned successful runs into "Execution interrupted by orchestrator
 * restart" failures even when the node jobs had already completed.
 *
 * New behavior:
 *   1. If all nodes in node_states are already "completed" → mark the
 *      execution completed. The per-node work is done; only the final
 *      execution-level status write was lost to the restart.
 *   2. Otherwise, leave the execution alone. BullMQ's stalled-job detector
 *      will re-pick the orchestration job within `stalledInterval` and
 *      another worker will resume it. We only mark as failed if the
 *      execution has been "running" for much longer than any job could
 *      reasonably take (safety net for truly abandoned rows): 4 hours
 *      (`STALE_EXECUTION_THRESHOLD_MS`, `lib/job-budget.ts` — shared with the
 *      90-s cron), plus the budget excess of any long render the run
 *      dispatched (Track 0.11), so both sweeps draw the line in the same place.
 */

/** Cap per-restart sweep so a large backlog (e.g., several hundred stuck
 *  rows after a prolonged outage) doesn't hold up worker startup. Each row
 *  costs a reconcile-node-states query + a retry-aware UPDATE; at 3-retry
 *  exhaustion this can take ~500ms per row sequentially. The
 *  workflow-executions reconcile cron (90s interval) picks up the
 *  remainder on subsequent ticks. */
const STARTUP_RECONCILE_BATCH_LIMIT = 100

export async function cleanupStaleExecutions(): Promise<void> {
  const scan = supabase
    .from("workflow_executions")
    .select("id, user_id, started_at, node_states")
    .in("status", ["running", "stopping"])

  // Only THIS environment's rows. Staging and production share one Supabase
  // database but have separate Redis instances, so the queue gate below can
  // only ever find jobs this environment enqueued — unscoped, this sweep
  // marks every healthy execution of the OTHER environment orphaned. Same
  // helper as the 90-second cron, so the two cannot drift apart.
  const { data: rows, error } = await scopeToRuntimeEnv(scan)
    // ORDER BY started_at ASC so oldest stuck rows are processed first.
    // Without an explicit order, PostgREST returns heap-order rows —
    // a deployment with a persistent backlog and write failures could
    // re-process the same front-of-the-list rows on every restart and
    // never advance past them. Oldest-first ordering also prioritizes
    // the executions most likely to be genuinely abandoned. Nulls last
    // so a row with NULL started_at doesn't monopolize the head.
    .order("started_at", { ascending: true, nullsFirst: false })
    .limit(STARTUP_RECONCILE_BATCH_LIMIT)

  if (error || !rows || rows.length === 0) return

  // Counter outcomes:
  //   reconciledCompleted — write succeeded with status='completed'
  //   reconciledFailed    — write succeeded with status='failed'
  //   abandoned           — write succeeded with status='failed' (>4h stale or null started_at)
  //   cancelledRaces      — write returned cancelledRace=true (user cancelled mid-flight)
  //   writeFailures       — write threw after 3-retry exhaustion
  //   skipped             — row was left alone: either its orchestration job is
  //                         still in a live queue state (the queue gate below)
  //                         or it met no terminal-write condition (genuinely-
  //                         active execution)
  // Invariant: every row increments exactly one counter; rows.length == sum.
  let reconciledCompleted = 0
  let reconciledFailed = 0
  let abandoned = 0
  let cancelledRaces = 0
  let writeFailures = 0
  let skipped = 0
  const now = Date.now()

  /**
   * Run a terminal updateExecutionWithRetry call and update the right
   * counter based on the outcome. Single source of truth for the 3
   * branches below — keeps error message format consistent and ensures
   * cancelledRace is always counted separately from a successful write.
   */
  async function tryTerminalWrite(
    rowId: string,
    updates: Record<string, unknown>,
    action: string,
    onSuccess: () => void,
  ): Promise<void> {
    try {
      const result = await updateExecutionWithRetry(rowId, updates)
      if (result.cancelledRace) {
        // The user cancelled between SELECT and UPDATE; the row was NOT
        // written. Track separately from successful reconciliation so
        // ops can distinguish "user cancellations during recovery" from
        // genuine reconciliation throughput.
        cancelledRaces++
        return
      }
      onSuccess()
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      console.error(
        `[orchestrator] cleanupStaleExecutions: failed to ${action} ${rowId}: ${detail}`,
      )
      writeFailures++
    }
  }

  // Lazily imported: merely IMPORTING this module (7 importers — 5 test files,
  // plus orchestrator.ts and the API server's worker-registration path) must
  // not open the orchestration queue's Redis connection — only an actual sweep
  // needs it. `ORCHESTRATOR_ALIVE_STATES` used to be lazy for the same reason
  // and no longer is: it moved to the Redis-free leaf imported at the top.
  const { orchestrationQueue } = await import("../lib/orchestration-queue.js")

  for (const row of rows) {
    // QUEUE GATE — mirrors the state set the orphan gate in
    // `lib/reconcile/workflow-executions-cron.ts` uses (both read
    // ORCHESTRATOR_ALIVE_STATES from the queue-config leaf); the two sweeps'
    // surrounding logic is otherwise their own. This sweep runs at container
    // BOOT and sees every `running` row, including ones a deploy drain just
    // parked in the queue's DELAYED set with their node_states intact. Without
    // this check a parked execution is either flipped `completed` early (its
    // child job finished while the execution waited) or written off as
    // abandoned — either way the drain-safety work above is undone on the very
    // next boot. Jobs are enqueued with `jobId: execution.id` at all 8
    // `orchestrationQueue.add(` sites, so the row id IS the job id.
    //
    // Alive-state set comes from `lib/orchestration-queue-config.ts` — a single
    // source of truth for "orchestrator alive" so `prioritized` /
    // `waiting-children` additions can't drift out of sync between the cron's
    // gate and this sweep.
    const orchJob = await orchestrationQueue.getJob(row.id)
    if (orchJob) {
      const state = await orchJob.getState()
      if (ORCHESTRATOR_ALIVE_STATES.has(state)) {
        skipped++
        continue
      }
    }

    const rawStates = (row.node_states ?? {}) as Record<string, NodeExecutionState>

    // Reconcile node_states from the jobs table before deciding what to do.
    // If the previous orchestrator died after the worker marked a child
    // job completed but before it could write node_states[X]="completed",
    // this catches that case and lets us close out the execution cleanly.
    const { next: states, changed } = await reconcileNodeStatesFromJobs(rawStates, row.id, row.user_id as string)

    const nodeStatuses = Object.values(states).map((s) => s?.status)
    const allCompleted = nodeStatuses.length > 0 && nodeStatuses.every((s) => s === "completed" || s === "skipped")
    const anyFailed = nodeStatuses.some((s) => s === "failed")
    const anyActive = nodeStatuses.some((s) => s === "pending" || s === "running")

    if (allCompleted) {
      const updates: Record<string, unknown> = {
        status: "completed",
        completed_at: new Date().toISOString(),
        // Clear any failure text a sweep wrote onto a row that then finished.
        // `error_message` is rendered verbatim to users and has no "only when
        // failed" reader, so a stale sentence reports a successful run as
        // broken (two production rows, 2026-09-15).
        error_message: null,
      }
      if (changed) updates.node_states = states
      await tryTerminalWrite(row.id, updates, "flip to completed", () => { reconciledCompleted++ })
      continue
    }

    // If reconciliation reveals a terminal failure AND no nodes are still
    // pending/running in DB, mark the execution as failed. This recovers
    // executions where the orchestrator died after a child failure but
    // before propagating it to the execution row.
    if (anyFailed && !anyActive) {
      const updates: Record<string, unknown> = {
        status: "failed",
        error_message: "Execution failed — child job error (reconciled on orchestrator restart)",
        completed_at: new Date().toISOString(),
      }
      if (changed) updates.node_states = states
      await tryTerminalWrite(row.id, updates, "flip to failed", () => { reconciledFailed++ })
      continue
    }

    // A null started_at means the row was INSERTed but the orchestrator
    // died before its first `UPDATE … SET status='running', started_at=now()`.
    // The worker never claimed it; treat as immediately abandoned so the
    // user can re-run instead of waiting 4h for the threshold.
    // For non-null started_at, only abandon when past the >4h threshold —
    // otherwise let BullMQ's stalled-job retry pick it back up.
    const startedAt = row.started_at ? new Date(row.started_at).getTime() : 0
    // The run's budget excess is read only once the base threshold is passed,
    // so a run with nothing budgeted is judged exactly as before.
    // The time its jobs spent waiting for concurrency slots is read after
    // that, and only while the run still looks stale: queued time never
    // counts (decided 2026-10-30), and a run that never queued costs nothing.
    // `started_at` is written at the claim, after the run's own admission,
    // so the run's wait for its run slot is already outside this clock.
    let isAbandonable = startedAt === 0
    if (!isAbandonable && startedAt > 0 && now - startedAt > STALE_EXECUTION_THRESHOLD_MS) {
      const excess = await executionBudgetExcessMs(row.id, row.user_id as string, states)
      isAbandonable =
        now - startedAt > staleExecutionThresholdMs(excess) &&
        now - startedAt > staleExecutionThresholdMs(excess, await executionQueuedMs(row.id, row.user_id as string))
    }

    if (isAbandonable) {
      await tryTerminalWrite(
        row.id,
        {
          status: "failed",
          error_message:
            startedAt === 0
              ? "Execution failed — orchestrator never claimed this row (never started)"
              : "Execution abandoned — no active orchestrator worker",
          completed_at: new Date().toISOString(),
        },
        "mark abandoned",
        () => { abandoned++ },
      )
      continue
    }

    // Row is genuinely active — left for BullMQ stalled-retry.
    skipped++
  }

  const reconciled = reconciledCompleted + reconciledFailed
  if (reconciled > 0 || abandoned > 0 || cancelledRaces > 0 || writeFailures > 0 || skipped > 0) {
    // leftForRetry = rows that NEITHER reconciled-terminal-state NOR were
    // attempted-but-failed. writeFailures rows will be re-tried by the
    // 90s reconcile cron, so they're not "left for BullMQ retry" — but
    // they're not resolved either. Surface them as a separate field
    // rather than burying them in leftForRetry, and don't double-count
    // them in the formula.
    const leftForRetry = rows.length - reconciled - abandoned - cancelledRaces - writeFailures - skipped
    console.log(
      `[orchestrator] Startup reconcile: ${reconciledCompleted} completed, ${reconciledFailed} failed, ${abandoned} abandoned, ${cancelledRaces} cancelled-races, ${writeFailures} write-failures, ${skipped} skipped, ${leftForRetry} left for retry`,
    )
  }
}

// ---------------------------------------------------------------------------
// Worker creation
// ---------------------------------------------------------------------------

/** Lock/stall geometry for this worker — the values themselves live in the
 *  Redis-free leaf `lib/orchestration-queue-config.ts` (with the incident
 *  rationale), because `lib/reconcile/workflow-executions-cron.ts` reads the
 *  lock duration too and must not import this module to get it. Re-exported
 *  so the existing import path keeps working. */
export {
  ORCHESTRATOR_LOCK_MS,
  ORCHESTRATOR_STALLED_INTERVAL_MS,
  ORCHESTRATOR_MAX_STALLED,
} from "../lib/orchestration-queue-config.js"

/** Short delay before the requeued execution becomes visible again. Railway
 *  brings the new container up BEFORE draining the old one, so a fresh
 *  orchestrator is already listening. Mirrors video-worker.ts's
 *  `DrainAbortError` branch (which uses 2s for the shorter child jobs). */
export const ORCHESTRATOR_DRAIN_REQUEUE_DELAY_MS = 5_000

/**
 * The statuses a run's claim (`running`) may move a row from: a run never
 * started (`pending`), and one a re-pick resumes (`running`). A `stopping` row
 * (Stop after current, pressed before the claim or before a re-pick) is
 * claimed too, but keeps its status (`STOPPING_CLAIM_STATUSES`): the run's
 * first level boundary then settles the Stop before any node runs. Any other
 * status ended the run, and its claim runs nothing.
 */
export const RUN_CLAIM_STATUSES = ["pending", "running"] as const
export const STOPPING_CLAIM_STATUSES = ["stopping"] as const

/**
 * Hand a drain-interrupted job back to the queue AT ZERO COST.
 *
 * `moveToDelayed` + `DelayedError` is BullMQ's in-processor requeue: the job
 * lands in the DELAYED set with its lock released, and the worker does NOT run
 * its failure path — so nothing is written to `workflow_executions`, no child
 * job is cancelled, no reservation is refunded, and no attempt is consumed.
 *
 * Always throws: `DelayedError` on success, the drain error on the fallback.
 */
async function parkForDrain(
  job: Job<WorkflowExecutionJob>,
  token: string | undefined,
  what: string,
  cause?: DrainAbortError,
): Promise<never> {
  const drainErr = cause ?? new DrainAbortError()
  try {
    await job.moveToDelayed(Date.now() + ORCHESTRATOR_DRAIN_REQUEUE_DELAY_MS, token)
  } catch (moveErr) {
    // THE FALLBACK IS A BOUNDED RETRY, NOT TERMINAL. `orchestrationQueue`
    // (lib/orchestration-queue.ts) sets `attempts: ORCHESTRATION_JOB_ATTEMPTS`
    // with exponential backoff, and no `.add()` site overrides it — so this
    // rethrow is retried up to that many times before BullMQ marks the job
    // `failed`. The resume path is idempotent (re-reads node_states, carries
    // completed/skipped forward), so a retry of an in-flight execution is
    // safe. Only once attempts are exhausted does the execution row sit
    // `running` until the workflow_executions cron sweeps it and writes
    // "Execution orphaned — no orchestrator job in queue". That is still
    // better than a false `status='failed'` (node_states survive and the run
    // is re-runnable), but it IS user-visible. Only a lost lock or a Redis
    // connection closing under us gets here.
    //
    console.warn(
      `[orchestrator] Execution ${job.data.executionId} ${what} — moveToDelayed failed (${moveErr instanceof Error ? moveErr.message : String(moveErr)}); rethrowing, which is retried up to ${ORCHESTRATION_JOB_ATTEMPTS} attempts on this queue before BullMQ marks it failed and the executions cron marks the row orphaned`,
    )
    throw drainErr
  }
  console.warn(
    `[orchestrator] Execution ${job.data.executionId} ${what} — moved back to the queue (no attempt consumed; a fresh orchestrator re-picks it in ${ORCHESTRATOR_DRAIN_REQUEUE_DELAY_MS}ms)`,
  )
  throw new DelayedError()
}

/**
 * BullMQ processor for one orchestration job. Exported so the drain contract is
 * testable without standing up a live Worker; `createOrchestratorWorker` below
 * is a one-line adapter over it.
 */
export async function runOrchestratorJob(
  job: Job<WorkflowExecutionJob>,
  token?: string,
): Promise<void> {
  // ENTRY GATE: this worker is already draining, so do not START an execution —
  // no workflow load, no `jobs` row insert, no credit reservation, and no churn
  // in the waiting set. Park it for the replacement container, which Railway
  // brought up before draining this one and which is already listening.
  if (isWorkerDraining()) {
    await parkForDrain(job, token, "not started — worker already draining")
  }
  // CONCURRENCY LANES (lib/concurrency-lanes/run-admit.ts): a top-level run
  // takes a slot of its user's run lane (after its share of this server's
  // pool); a run started by a node of a running run (`parentExecutionId`)
  // takes none; a claimed (`running`) one is re-admitted at once. A refused
  // run stays `pending` and is parked (DelayedError, no attempt spent). The
  // execution runs under the hold it got, so every node and funnel under it
  // knows whose run it is; the slot is released when it settles. With
  // enforcement off nothing is refused: every run starts at once, counted.
  const row = await readExecutionWorkerRow(job.data.executionId, job.data.userId)
  await runUnderRunAdmission({ job, token, queue: "workflow-orchestration", row }, async () => {
    try {
      await processWorkflowExecution(job)
    } catch (err) {
      if (err instanceof DrainAbortError) {
        // A house-model node whose availability the API could not answer yet
        // (lib/house-models-served.ts) is handed back the drain's way, but is no drain.
        const what = err.name === "HouseModelsServedUnknownError"
          ? "handed back: its API has not said which house models it serves"
          : "interrupted by worker drain"
        await parkForDrain(job, token, what, err)
      }
      throw err
    }
  })
}

export function createOrchestratorWorker() {
  const connection = new IORedis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
  })
  // A run its lane refuses at pickup is parked (still `pending`) and woken by
  // its reserved slot (lib/concurrency-lanes/park.ts). With enforcement off nothing is refused.
  registerLaneParking()
  // No user holds more than a quarter of this pool (server-share.ts): 5 of the default 20.
  serverShare("orchestrator", config.ORCHESTRATOR_CONCURRENCY)

  const worker = new Worker<WorkflowExecutionJob>(
    "workflow-orchestration",
    async (job, token) => {
      await runOrchestratorJob(job, token)
    },
    {
      connection,
      concurrency: config.ORCHESTRATOR_CONCURRENCY,
      lockDuration: ORCHESTRATOR_LOCK_MS,
      stalledInterval: ORCHESTRATOR_STALLED_INTERVAL_MS,
      maxStalledCount: ORCHESTRATOR_MAX_STALLED,
    },
  )

  worker.on("failed", (job, err) => {
    // A drain requeue surfaces here as DelayedError — logging it as a failure
    // would make every deploy look like a batch of broken executions.
    if (err instanceof DelayedError || err instanceof DrainAbortError) return
    console.error(
      `[orchestrator] Execution ${job?.data.executionId} failed:`,
      err.message,
    )
  })

  worker.on("completed", (job) => {
    console.log(
      `[orchestrator] Execution ${job.data.executionId} completed`,
    )
  })

  // Clean up orphaned executions from previous crash before processing new ones
  cleanupStaleExecutions().catch((err) => {
    console.error("[orchestrator] Failed to clean up stale executions:", err)
  })

  return worker
}

// ---------------------------------------------------------------------------
// Main execution loop
// ---------------------------------------------------------------------------

/**
 * @internal Exported for the orchestrator integration test (freeze-on-exposure
 * guard) so it can drive the real seeding + level-execution path. Not part of
 * the module's public surface — production callers use `createOrchestratorWorker`.
 */
export async function processWorkflowExecution(job: Job<WorkflowExecutionJob>): Promise<void> {
  const { executionId, workflowId, userId, triggerType, triggerData, nodeIds, appVersionId } = job.data
  // The overrides this run applies: the job's own, or — for a continuation —
  // the earlier run's stored ones with the job's over them (set below, before
  // the one merge every reader after it sees).
  let inputOverrides = job.data.inputOverrides
  // An explicit subset ("run from here" / "run selected") wins; a triggered
  // run is scoped to the branch behind its trigger once the graph is loaded
  // (`runScope`, below).
  const explicitSubset: Set<string> | null = nodeIds ? new Set(nodeIds) : null

  const ctx: OrchestratorContext = {
    executionId,
    workflowId,
    userId,
    triggerType,
    triggerData,
    // How the run was started: what its imports of links are held to (`lib/import-via.ts`).
    ...(job.data.importVia ? { importVia: job.data.importVia } : {}),
    cancelled: false,
    // An app version's run, or a use-case node's hidden run inside one (its
    // route's X-App-Run, carried on the job): its steps reserve as app-run steps.
    isAppRun: !!appVersionId || job.data.appRun === true,
    ownerInitiated: job.data.ownerInitiated === true,
    // A person is at this run (the editor's own): UGC Creator draws every option for the pick.
    reviewerPresent: job.data.reviewerPresent === true,
    webFreeMode: job.data.webFreeMode === true,
    // A scheduled run under a "cheap lanes only" retry policy: no model call
    // of this run pays the direct-vendor fallback (see the job field).
    ...(job.data.cheapLanesOnly === true ? { cheapLanesOnly: true } : {}),
    // Resolved at enqueue, coalesced here ONCE (absent = personal, the
    // normative rule — a payload from pre-P14 code or a rollback window).
    // Nothing below this line re-resolves the payer.
    billingContext: payloadBillingContext(job.data),
    componentDepth: job.data.componentDepth ?? 0,
    executingComponentIds: job.data.executingComponentIds ?? [],
    // A share link's viewer, an app's runner or a component's caller: the graphs this run loads for
    // its sub-workflows are stripped as its own graph is (`subWorkflowLoadOptions`).
    runsAsPublished: job.data.shareLinkViewer === true || !!appVersionId,
    // The preview stop rule applies to this run only when the rollout flag is
    // on AND the job carries `reviewerPresent` (decided 2026-10-05): a job
    // queued before the deploy has no answer and gets the pre-deploy
    // behaviour — no gate, the whole graph runs. Every new producer sets it.
    // A component's inner run (a new job) inherits its parent's answer: a
    // parent the rule does not apply to sends `previewStopRule: false`.
    previewStopRule:
      previewStopRuleEnabled() &&
      typeof job.data.reviewerPresent === "boolean" &&
      job.data.previewStopRule !== false,
  }

  // The run's queued time rides beside every write of its row while it runs:
  // its own statement, written only once it is non-zero and has grown — never
  // while nothing queues (execution-wait.ts). Beside EVERY write, because a
  // reader counts a child's wait only after the row's last write
  // (`updated_at`): the persisted figure must have covered it by then. Never throws.
  const noteLaneWait = (): void => { void persistRunLaneWait(executionId, ctx) }

  try {
    // 1. Load workflow from DB (or from published app snapshot if running a specific version).
    //    Also capture the workflow owner (distinct from `userId` for shared/app runs);
    //    `ctx.workflowOwnerId` scopes sub-workflow resolution so a shared/app viewer
    //    can run the owner's sub-flows without re-opening the IDOR path.
    let workflowData: { nodes: unknown; edges: unknown; settings: unknown } | null = null
    // A component's inner run: flagged by its producer, or known by the
    // published version's type (a version published before the flag existed).
    let isComponentRun = job.data.isComponentExecution === true

    // Third graph source (use-case nodes, decided 2026-10-13): the execution's
    // own stored snapshot. Owner = the runner (they own the graph they built);
    // never a component run; no app version. The snapshot's `settings` are the
    // use-case node's, not workflow settings — a hidden graph has none. Every
    // wall below runs unchanged.
    let inlineGraphHash: string | null = null
    if (job.data.inlineGraph === true) {
      // Exclusive by construction: an app version would load over the
      // snapshot (and its owner) below.
      if (appVersionId) {
        await failExecution(executionId, "A use-case run cannot carry an app version")
        return
      }
      const inline = await loadInlineGraph(executionId)
      if (!inline) {
        await failExecution(executionId, "Use-case graph not found")
        return
      }
      workflowData = { nodes: inline.nodes, edges: inline.edges, settings: {} }
      ctx.workflowOwnerId = userId
      ctx.triesEvery = usecaseTriesEvery(inline)
      inlineGraphHash = inline.hash
      // A tool of a podcast pack: its steps are paid for (lib/covered-step.ts). An unreadable
      // cover fails the run rather than charging the steps a pack already paid for.
      if (job.data.wrapperJobId) {
        try {
          const cover = await wrapperCoverOf(job.data.wrapperJobId, userId)
          if (cover.kind === "void") {
            // Its pack did not go ahead, or is held for review: the run neither runs free nor is charged in its place.
            await failExecution(
              executionId,
              cover.reason === "held"
                ? "The pack this run belongs to is under review, so this run was stopped."
                : "The pack this run belongs to did not go ahead, so this run was stopped.",
            )
            return
          }
          if (cover.kind === "covered") ctx.coveredBy = cover.packId
        } catch (err) {
          await failExecution(executionId, (err as Error).message)
          return
        }
      }
    }

    // The app version's own settings, as published (its left-out choices), before anything strips them.
    let appSnapshotSettings: unknown = null
    if (appVersionId) {
      const { data: appVersion, error: appError } = await supabase
        .from("published_apps")
        .select("snapshot_nodes, snapshot_edges, snapshot_settings, creator_id, publish_type")
        .eq("id", appVersionId)
        .is("deleted_at", null)
        .single()

      if (appError || !appVersion) {
        // App was provided in the job but is missing or has been soft-deleted.
        // Do NOT fall through to the workflows-table fetch — that would execute
        // the live (un-published) workflow instead of the published snapshot,
        // letting lingering webhook/schedule triggers bypass deletion.
        await failExecution(executionId, `App version ${appVersionId} not found or has been deleted`)
        return
      }

      workflowData = {
        nodes: appVersion.snapshot_nodes,
        edges: appVersion.snapshot_edges,
        settings: appVersion.snapshot_settings,
      }
      appSnapshotSettings = appVersion.snapshot_settings
      ctx.workflowOwnerId = (appVersion.creator_id as string | null) ?? undefined
      isComponentRun = isComponentRun || appVersion.publish_type === "component"
    }

    if (!workflowData) {
      // No graph source at all: never ask the workflows table for a null id.
      if (!workflowId) {
        await failExecution(executionId, "Workflow not found")
        return
      }
      const { data: workflow, error: wfError } = await supabase
        .from("workflows")
        .select("nodes, edges, settings, user_id")
        .eq("id", workflowId)
        .single()

      if (wfError || !workflow) {
        await failExecution(executionId, `Workflow ${workflowId} not found`)
        return
      }
      // Saved result ids resolved by the owner's jobs (canvas-result-ids.ts):
      // a render the run skips hands its saved take downstream, label included.
      workflowData = await withResolvedResultIds(workflow)
      ctx.workflowOwnerId = (workflow.user_id as string | null) ?? undefined
    }

    // A run read as published — a share link's viewer, or a published app's or component's run,
    // whoever runs it — runs the graph as anyone but its author receives it, through the one funnel
    // (ugc-composed-graph.ts): no UGC node, and no node made from the video, hands on the author's
    // runs, and no value that can flow into a UGC Creator's photo input — read over the graph and
    // every sub-workflow graph it references, as they are now — is the author's. Read again at every
    // pickup (a published snapshot is already stripped; the sub-workflows may have changed since),
    // and before the overrides below, so the runner's own values land on emptied nodes. Each graph
    // the run then loads for a sub-workflow is stripped by its part of the set.
    if (ctx.runsAsPublished === true && workflowData) {
      const settings = workflowData.settings && typeof workflowData.settings === "object" && !Array.isArray(workflowData.settings)
        ? (workflowData.settings as Record<string, unknown>)
        : null
      // A referenced graph that fails to load is asked once more; one that still fails is read as
      // holding a UGC video (its node, and what it feeds and is fed by, run emptied), and logged.
      const published = await ugcPublishedGraph(
        (workflowData.nodes as Array<{ id?: unknown; type?: unknown; data?: unknown }> | null) ?? [],
        (workflowData.edges as Array<{ source?: string; target?: string; sourceHandle?: string | null; targetHandle?: string | null }> | null) ?? [],
        ctx.workflowOwnerId,
        { settings, retryErrors: 1 },
      )
      if (published.readFailed) {
        console.warn(`[orchestrator] Execution ${executionId}: a referenced graph failed to load twice; it runs read as holding a UGC video, emptied`)
      }
      // The settings too: a character definition whose picture is tainted runs without it.
      workflowData = { ...workflowData, nodes: published.nodes, ...(settings ? { settings: published.settings } : {}) }
      ctx.ugcStripSet = published.sets
    }

    // A blocked account's run stops here, before anything is dispatched —
    // whoever started it (a schedule, a webhook, a run queued before the
    // block), and whether the blocked one is the runner or the owner whose
    // workflow or published app it is.
    // A re-pick (after a deploy) may find child jobs this run already started:
    // cancel and refund the ones no provider has been paid for, as a resume
    // would, rather than leave them running for a run that is over.
    if (await isUserBlocked(userId)) {
      // A penalty: a video already started is cancelled too (what the provider billed for it is our loss, on its ledger).
      await cancelInFlightChildJobs(executionId, userId, { punitive: true })
      await failExecution(executionId, "This account is blocked.")
      return
    }
    if (ctx.workflowOwnerId && ctx.workflowOwnerId !== userId && (await isUserBlocked(ctx.workflowOwnerId))) {
      await cancelInFlightChildJobs(executionId, userId, { punitive: true })
      await failExecution(executionId, "This workflow is unavailable.")
      return
    }

    // Normalize legacy node types (edit-image → modify/upscale/remove-background,
    // image-to-image → modify, old collect → reduce, loop → list) BEFORE the
    // engine reads node.type. See normalize-node-types.ts.
    const rawNodes = (workflowData.nodes as (SimpleNode & { hidden?: boolean })[]) ?? []
    // `let`: a continue-from-failed run narrows it to what did not complete (below).
    let nodeSubset: Set<string> | null =
      explicitSubset ??
      triggerRunScope(
        rawNodes,
        ((workflowData.edges as Array<{ source: string; target: string }> | null) ?? []),
        { triggerType, triggerNodeId: job.data.triggerNodeId },
      )
    {
      const scope = nodeSubset
      assertCanvasExecutionAllowed(scope ? rawNodes.filter((node) => scope.has(node.id)) : rawNodes)
    }
    const allNodes = normalizeLegacyNodeTypes(rawNodes)

    // Filter out hidden nodes (from loop expansion) and expanded clones that were persisted
    const allEdges: SimpleEdge[] = withNamedHandles((workflowData.edges as SimpleEdge[]) ?? []).map(e => ({
      ...e,
      data: migrateEdgeOutputMode(e.data as Record<string, unknown> | undefined),
    }))
    const cleaned = filterCloneNodes(allNodes, allEdges)
    // Also filter nodes still marked hidden after clone cleanup
    const loadedNodes: SimpleNode[] = cleaned.nodes
      .filter((n) => !(n as { hidden?: boolean }).hidden)
      .map((n) => ({
        id: n.id,
        type: n.type,
        data: n.data,
        parentId: (n as { parentId?: string }).parentId,
      }))
    // Fill in entity nodes that carry a *DbId but no image. Only the BROWSER
    // copies an entity's row onto its node, and only on `loadWorkflow`, and
    // only for characters — so a graph written by the Copilot, an MCP client or
    // a template import arrives with the id and nothing else, and
    // `expandWiredCharacterRefs` then skips the reference in silence: the run
    // succeeds, the credits are spent, the picture is of the wrong person.
    //
    // Scoped to the WORKFLOW OWNER, set by both branches above — a published
    // app runs against its creator's characters, and using the runner's would
    // strip them.
    await hydrateEntityNodes(loadedNodes, ctx.workflowOwnerId ?? userId)

    const nodeIds = new Set(loadedNodes.map((n) => n.id))
    const filteredEdges = cleaned.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    // Defensive Generate Image handles v2 migration — catches workflows
    // persisted before the migration deployed, or those created by external
    // clients (SDK, CLI, direct DB writes).
    // Then a Teleport pair is taken out of the way: a wire leaving a Receive is
    // read as the wire leaving the node and pip feeding its Send, so every rule
    // below (types, lists, fan-out, JSON kinds) sees exactly what entered the
    // pair. See @nodaro/render-rules teleport-bypass.ts.
    // A field mapped to a Teleport names what entered the pair in the same way.
    const drawnEdges = migrateGenerateImageHandles(loadedNodes, filteredEdges as unknown as ReadonlyArray<{ id: string; source: string; target: string; targetHandle?: string | null }>) as unknown as typeof filteredEdges
    const carriedNodes = carriedFieldMappings(loadedNodes, drawnEdges)
    const edges = bypassTeleports(loadedNodes, drawnEdges)
    // An Extend / Upscale Video node saved before its own output task was
    // recorded apart, whose saved task the runner's jobs show to be its own
    // output, is read as recorded apart: that output handed on, its input the
    // job's (lib/legacy-extension-output.ts). The runner's jobs, in runs of
    // this workflow: a task is never read off another account's, nor off a
    // node of the same id in another workflow. Nothing is asked when no node
    // needs it.
    const repaired = await withRepairedProVideoTakes([...carriedNodes], userId)
    const nodes: SimpleNode[] = [...(await withLegacyExtensionOutputs(repaired, edges, { userId, workflowId }))]

    // Pass workflow settings (character definitions, prompt templates) to context
    // Load user-level prompt templates and tier from profiles
    const { data: userProfile } = await supabase
      .from("profiles")
      .select("prompt_templates, tier, subscription_tier, lifetime_topup_credits")
      .eq("id", userId)
      .single()

    // How many nodes this run dispatches at once (`resolveRunDispatch`):
    // today's per-execution limit while concurrency lanes are not enforced —
    // the effective tier (payg runs at basic-equivalent parallelism), or a
    // deployment payer's grade — and ORCHESTRATOR_DISPATCH_WIDTH once they
    // are. Decided ONCE, here, and kept for the whole run (`ctx.runDispatch`,
    // which its inline sub-workflows read too): an admin turning lanes on or
    // off mid-run never changes this run's width halfway.
    ctx.runDispatch = await resolveRunDispatch({
      tier: userProfile
        ? resolveEffectiveTier({
            tier: (userProfile.tier as string | null) ?? null,
            subscription_tier: (userProfile.subscription_tier as string | null) ?? null,
            lifetime_topup_credits: (userProfile.lifetime_topup_credits as number) ?? 0,
          })
        : undefined,
      billingContext: ctx.billingContext,
    })
    const concurrencyLimit = ctx.runDispatch.width
    // Enforced: one width for the whole run. Every node call — a node, or
    // one item of a list fan-out — takes a slot of it, so a fan-out inside a
    // level shares the width instead of nesting a second limiter under it.
    // Not enforced: no shared limiter — the level and each fan-out keep their
    // own limiters exactly as before.
    const runSlots = ctx.runDispatch.lanesEnforced ? dispatchSlots(concurrencyLimit) : null

    ctx.workflowSettings = {
      ...((workflowData.settings as Record<string, unknown>) ?? {}),
      ...(userProfile?.prompt_templates ? { userPromptTemplates: userProfile.prompt_templates } : {}),
    }

    // A CONTINUED run (`continueFromExecutionId`: Render final after a run
    // that stopped at its preview, an app's Render final, or a run — of a
    // saved workflow or a use-case node — continued from its failure). Asked here, before the override merge and
    // before any node runs: the earlier execution must be the caller's own run
    // of this workflow (or, inline, of the same stored snapshot) and this
    // version of its graph — completed for a subset continuation, failed for a
    // continue-from-failed one. The run re-applies the input overrides that execution
    // applied — its pin (written below when it started; round 3), or for an
    // execution from before the pin an app run's `app_runs.input_values` —
    // with the job's own over them (round 2, decided 2026-10-06) — ONE merge below, so
    // every reader after it (the catalog guard, the stop rule, the seeds, the
    // lottie freeze) sees the same graph. Every node the run does not execute
    // is then seeded from THAT execution's states — never from the workflow's
    // saved results — and the stop rule reads a render it does not run by its
    // seed (run-continuation.ts).
    let continuationSource: ContinuationSource | null = null
    if (job.data.continueFromExecutionId) {
      const typeOf = new Map(nodes.map((n) => [n.id, n.type]))
      const source = await loadContinuationSource(job.data.continueFromExecutionId, {
        withStates: true,
        isRenderNode: (id) => isPreviewHoldingType(typeOf.get(id)),
      })
      // An inline run's identity is its stored snapshot's hash (the
      // continuation carries the source's snapshot verbatim).
      const refusal = continuationRefusal(source, {
        userId,
        workflowId,
        appVersionId,
        nodeIds: job.data.nodeIds,
        inlineGraphHash,
        mode: job.data.continueMode === "from-failed" ? "from-failed" : "subset",
      })
      if (refusal || !source || !nodeSubset) {
        console.warn(`[continuation] execution ${executionId} REFUSED — ${refusal} (from ${job.data.continueFromExecutionId})`)
        await failExecution(executionId, refusal ?? CONTINUATION_SUBSET_REQUIRED)
        return
      }
      // A continue-from-failed the route built on a newer generation of the
      // failed run's lineage (one that completed part of what was left) is
      // seeded from THAT execution: its states hold the failed run's
      // completed work and its own (lib/continue-from-failed-lineage.ts).
      // The route decided which; asked again here, never re-resolved.
      let seedSource = source
      if (job.data.continueMode === "from-failed" && job.data.seedFromExecutionId && job.data.seedFromExecutionId !== source.id) {
        const head = await loadContinuationSource(job.data.seedFromExecutionId, {
          withStates: true,
          isRenderNode: (id) => isPreviewHoldingType(typeOf.get(id)),
        })
        const headRefusal = continuationHeadRefusal(head, source, {
          userId,
          workflowId,
          appVersionId,
          nodeIds: job.data.nodeIds,
          inlineGraphHash,
        }, job.data.reopenHead ? { reopen: job.data.reopenHead } : {})
        if (headRefusal || !head) {
          console.warn(
            `[continuation] execution ${executionId} REFUSED — ${headRefusal} (seeded from ${job.data.seedFromExecutionId}, continuing ${source.id})`,
          )
          await failExecution(executionId, headRefusal ?? CONTINUATION_NOT_FOUND)
          return
        }
        seedSource = head
      }
      // Continue-from-failed runs only what the run it is seeded from did not
      // complete, whatever the caller listed: a completed step is seeded,
      // never dispatched (or billed) again. A node the caller NAMED that no
      // run of the chain ever ran (a placeholder) is not completed: the route
      // says which ids were named (`namedNodeIds`), the worker never guesses;
      // only one it would execute counts (`namedWorkNodeIds`, the route's own
      // rule, over the overrides this run applies), so a named source keeps
      // its seed and a named frozen node is never taken for work.
      if (job.data.continueMode === "from-failed") {
        const named = namedWorkNodeIds(
          nodes,
          job.data.namedNodeIds ?? [],
          continuationInputOverrides(seedSource, job.data.inputOverrides),
        )
        const remaining = fromFailedRunSet([...nodeSubset], seedSource, named)
        if (remaining.length === 0) {
          await failExecution(executionId, CONTINUATION_SUBSET_REQUIRED)
          return
        }
        nodeSubset = new Set(remaining)
      }
      continuationSource = seedSource
      ctx.continuedFromStates = seedSource.nodeStates
      // An app run's chain root, the same for every generation (lib/continuation-run-root.ts):
      // its UGC Clip names it, so a continuation hands back the clips its earlier attempts
      // finished. Written on this execution for the next generation to read.
      if (ctx.isAppRun) {
        ctx.runRootExecutionId = continuationRootOf(source)
        await pinRunRoot(executionId, ctx.runRootExecutionId)
      }
      inputOverrides = continuationInputOverrides(seedSource, job.data.inputOverrides)
    }

    // Apply presentation / published-app input overrides to source node data.
    // SHALLOW merge per node — a top-level override key replaces the snapshot's
    // value wholesale (this is what makes the lottie full-plan `motionPlan`
    // override work; see apply-input-overrides). Also clears stale generated*
    // results so the user's fresh input wins over a cached snapshot result.
    // A Video URL node may be pointed at a new link only where it is an input
    // the app exposes (the routes' own rule); a live-workflow run is its
    // owner's, or a presentation viewer the route already held to the same rule.
    // What the graph SAVED, before the run's overrides land on it: a palette /
    // moodboard value saved here is the owner's, any other the runner's
    // (node-user-direction.ts) — so a published app's runner can never name the
    // creator's moodboard and read it back off the job.
    ctx.savedDirectionRefs = savedUserDirectionRefs(nodes)
    applyInputOverridesToNodes(
      nodes,
      inputOverrides,
      appVersionId
        ? exposedVideoLinkNodeIds(workflowData.settings as Record<string, unknown> | null, nodes as unknown as Array<{ id?: string; type?: string }>)
        : "all",
    )

    // A choice the app version left out at publish (its route refused it; the listed "up to" does not
    // count it), made by this run's values — whichever lane started it: refused before any node runs,
    // with the route's refusal (lib/app-left-out-choice-refusal.ts). The lanes refuse it up front too.
    if (appVersionId) {
      const leftOut = leftOutChoiceRefusal(nodes, appSnapshotSettings)
      if (leftOut) {
        console.warn(`[video-route] execution ${executionId} REFUSED — a choice the app left out at publish ("${leftOut.priceId}", ${leftOut.reason})`)
        await failExecution(executionId, leftOut.message)
        return
      }
    }

    // THE WALL for catalog curation (packages/prompts catalog-id-guard). This
    // is the one place every run passes with its graph in hand — eight
    // producers enqueue here, three of them (webhook, telegram, schedule) never
    // load nodes at all — and it sits AFTER the override merge above, because
    // any lane's inputOverrides can write a picker id onto a parameter node
    // past every route-level check. A curated deployment refuses an id it does
    // not offer here, before parameter nodes are pre-completed into prompt
    // text below. Inert on a deployment with no catalog packs.
    {
      const foreign = findForeignCatalogIds(nodes)
      if (foreign.length > 0) {
        console.warn(
          `[catalog-guard] execution ${executionId} REFUSED — ${foreign.length} picker value(s) this deployment does not offer: ` +
            foreign.map((f) => `${f.nodeType}.${f.field}="${f.id}"`).join(", "),
        )
        await failExecution(executionId, foreignCatalogIdMessage(foreign))
        return
      }
    }

    // THE PREVIEW STOP RULE (decided 2026-10-04). Asked here, after the
    // override merge (a Final override on a render lifts it) and before any
    // node runs or reserves a credit. A render this run executes at Preview
    // quality — or a saved Preview the run would hand on — stops the run:
    // everything forward of it is seeded `skipped` below and never runs, is
    // never counted and never billed. Two cases refuse the whole run instead,
    // because there is nobody to press Render final:
    //   - a component's inner run (a nested graph; permanent);
    //   - a run with no reviewer present (`reviewerPresent: false`, decided
    //     at enqueue — a trigger, an API / SDK / MCP call, a present link, an
    //     app run).
    // None of it applies while the rollout flag is off, nor to a job queued
    // before the deploy (`ctx.previewStopRule`): that run is the run dev
    // executed before the rule existed.
    // A continued run's seeds (checked and loaded above), built AFTER the
    // override merge: an Edit Plan's seed applies the review its data holds
    // (an override may carry one), and the render stamps key on the merged
    // `node.data` objects the stop rule reads.
    let continuation: Map<string, NodeExecutionState> | null = null
    let continuationRenders: SavedRenderStampReader | undefined
    if (continuationSource && nodeSubset) {
      continuation = continuationSeeds(nodes, continuationSource, nodeSubset, job.data.inputOverrides)
      continuationRenders = continuationRenderStamps(nodes, continuation)
    }

    const previewStopsForRun = ctx.previewStopRule
      ? runPreviewStops(nodes, edges, { nodeSubset, ...(continuationRenders ? { savedRenders: continuationRenders } : {}) })
      : { previewRenderIds: [], savedPreviewRenderIds: [], gatedNodeIds: new Set<string>() }
    if (runHoldsPreview(previewStopsForRun)) {
      const renders = [...previewStopsForRun.previewRenderIds, ...previewStopsForRun.savedPreviewRenderIds]
      // The code carries what holds the run (a render keeps its code): the editor names the remedy.
      const held = previewHoldKindOf(renders, nodes)
      if (isComponentRun) {
        console.warn(`[preview-gate] execution ${executionId} REFUSED — a component run holds Preview render(s): ${renders.join(", ")}`)
        await failExecution(executionId, previewRefusalCode("nested", held))
        return
      }
      if (job.data.reviewerPresent !== true) {
        console.warn(`[preview-gate] execution ${executionId} REFUSED — nobody to review Preview render(s): ${renders.join(", ")}`)
        await failExecution(executionId, previewRefusalCode("headless", held))
        return
      }
    }
    const previewGated = previewStopsForRun.gatedNodeIds

    // A transcription lane that cannot return per-word timings still RUNS and
    // BILLS — it hands back phrase segments with `words: []`. Wire that json
    // output into an add-captions `transcript` input and the run can only end
    // one way: the transcribe node completes and charges, then the captions node
    // fails on the empty word list. Refuse the whole execution HERE, before any
    // node runs or reserves a credit, for the same reason the catalog wall sits
    // above: this is the one place every run passes with its graph in hand.
    // Scoped to the nodes this run will actually execute — a transcribe node
    // outside a partial-run subset is pre-completed from its saved output and
    // never re-transcribes (the empty-word transcript it saved is caught by
    // payload-builder's own transcript check instead). Skipped nodes are
    // ignored by the helper on both ends.
    {
      // A node the stop rule gates never runs, so nothing nested behind it does.
      const runNodes = (nodeSubset ? nodes.filter((n) => nodeSubset.has(n.id)) : nodes).filter((n) => !previewGated.has(n.id))
      // A Speaker View with no price (`SPEAKER_VIEW_PRICED` off; priced since C4)
      // refuses at its own dispatch, after every paid node upstream of it has
      // run. Refused here, in the top graph.
      const unpricedSpeakerView = speakerViewRunPreflight(runNodes)
      if (unpricedSpeakerView) {
        console.warn(`[speaker-view-preflight] execution ${executionId} REFUSED — ${unpricedSpeakerView}`)
        await failExecution(executionId, unpricedSpeakerView)
        return
      }
      // A Speaker View fed a bare video that cannot succeed whatever runs before
      // it (an edit and a video together, no transcript wired, a video already as
      // narrow as the target): refused here so Transcribe never charges for it.
      const unfitSpeakerView = speakerViewVideoRunPreflight(runNodes, nodes, edges)
      if (unfitSpeakerView) {
        console.warn(`[speaker-view-preflight] execution ${executionId} REFUSED — ${unfitSpeakerView}`)
        await failExecution(executionId, unfitSpeakerView)
        return
      }
      const wordless = findWordlessTranscriptFeeds(runNodes, edges)
      if (wordless.length > 0) {
        console.warn(
          `[transcribe-preflight] execution ${executionId} REFUSED — ${wordless.length} transcribe node(s) feed captions with no word timings: ` +
            wordless.map((w) => `${w.transcribeNodeId}(${w.provider})->${w.consumerNodeId}`).join(", "),
        )
        await failExecution(
          executionId,
          wordless
            .map((w) => `${w.message} (Transcribe node ${w.transcribeNodeId} → Add Captions node ${w.consumerNodeId})`)
            .join(" "),
        )
        return
      }

      // The same question, asked of every graph a `sub-workflow` node in this
      // run will execute. A nested chain used to be refused only when the
      // sub-workflow node's turn came — after the parent's upstream nodes had
      // run and billed — so "the run does not start: nothing executes and
      // nothing is billed" was not true for a nested graph. The nested graphs
      // are loaded through the SAME loader executeSubWorkflow uses (owner
      // scoping, legacy-type migration, route-snapshot filter), so preflight and
      // run can never disagree about which nodes will run; the sub-workflow
      // handler keeps its own check as defence in depth. NOT covered, by
      // construction: a chain that CROSSES the boundary (transcribe in the
      // parent, add-captions in the child, or the reverse) — no single graph
      // holds that edge pair.
      // Loaded as the run will load them (subWorkflowLoadOptions: a run read as published strips each
      // by its part of the photo influence set).
      const nestedGraphs = await loadNestedRunGraphs(runNodes, subWorkflowOwnerId(ctx), 0, new Set(), [], subWorkflowLoadOptions(ctx))
      const unpricedNested = speakerViewRunPreflight([], nestedGraphs)
      if (unpricedNested) {
        console.warn(`[speaker-view-preflight] execution ${executionId} REFUSED — ${unpricedNested}`)
        await failExecution(executionId, unpricedNested)
        return
      }
      // A metered LLM call on a model with no price (R51) refuses at its own
      // reservation — after every fixed node upstream of it has run and
      // charged. Asked here of the run, every graph it nests and every
      // component it runs (read only when the rest prices clean), with the
      // run's overrides already merged (a model an override sets is the one it runs).
      // The components the run runs, read once for every check below that needs them, and only for a
      // run with a sub-workflow or a component node (`componentRunGraphs`): a run with neither, which
      // nests no graph either, reads nothing more (decided 2026-12-21, so no refusal before a hold is lost).
      let componentGraphsRead: ReturnType<typeof componentRunGraphs> | undefined
      const componentGraphs = () => (componentGraphsRead ??= componentRunGraphs(runNodes, edges, subWorkflowOwnerId(ctx)))
      const unpricedLlm = await unpricedLlmRunPreflight(runNodes.map((n) => n.id), nodes, edges, nestedGraphs, componentGraphs)
      if (unpricedLlm) {
        console.warn(`[llm-unpriced-preflight] execution ${executionId} REFUSED — ${unpricedLlm}`)
        await failExecution(executionId, unpricedLlm)
        return
      }
      // A run of a model served only by a route that its route cannot carry (a step it is not run
      // on, a setting its route request has no field for; lib/route-only-gate.ts), or a choice a
      // model is not offered right now (no path of its routing can serve it, lib/route-choices.ts),
      // made by a node this run executes, by one of the graphs it nests or by a component it runs —
      // each read as its hold and its admission will read it: its settings with the run's values
      // merged, unset ones as admission fills them, and what is wired into it — is refused before
      // any node runs or holds, with its node's own refusal. Never changed to another value. Inert
      // where nothing is hidden and the catalog marks no model served only by a route (no
      // component is read then).
      {
        const hiddenChoice = await hiddenRouteChoiceRunRefusal(
          [{ nodes, edges, judge: runNodes }, ...nestedGraphs.map((g) => ({ nodes: g.nodes, edges: g.edges }))],
          componentGraphs,
        )
        if (hiddenChoice) {
          console.warn(`[route-choices] execution ${executionId} REFUSED — ${hiddenChoice.internalWhy ?? hiddenChoice.reason} ("${hiddenChoice.priceId}")`)
          await failExecution(executionId, hiddenChoice.message)
          return
        }
      }
      const unfitNested = speakerViewVideoRunPreflight([], [], [], nestedGraphs)
      if (unfitNested) {
        console.warn(`[speaker-view-preflight] execution ${executionId} REFUSED — ${unfitNested}`)
        await failExecution(executionId, unfitNested)
        return
      }
      const nested = nestedWordlessTranscriptFeeds(nestedGraphs)
      if (nested.length > 0) {
        console.warn(
          `[transcribe-preflight] execution ${executionId} REFUSED — ${nested.length} nested transcribe node(s) feed captions with no word timings: ` +
            nested.map((w) => `${w.subWorkflowPath.join("/")}:${w.transcribeNodeId}(${w.provider})->${w.consumerNodeId}`).join(", "),
        )
        await failExecution(executionId, nested.map(nestedWordlessFeedMessage).join(" "))
        return
      }

      // A sub-workflow that holds a Preview render: its outputs would reach a
      // parent node with no Render final path anywhere. Refused permanently,
      // whoever runs it (the sub-workflow handler asks again as a backstop).
      const nestedPreviews = ctx.previewStopRule ? nestedPreviewRenders(nestedGraphs) : []
      if (nestedPreviews.length > 0) {
        console.warn(
          `[preview-gate] execution ${executionId} REFUSED — a sub-workflow holds Preview render(s): ` +
            nestedPreviews.map(nestedPreviewRenderLocation).join("; "),
        )
        await failExecution(executionId, previewRefusalCode("nested", previewHoldKind(nestedPreviews.map((hit) => hit.nodeType))))
        return
      }

      // The re-host size scan (SV12) of the nested graphs: a Speaker View in a
      // sub-workflow relays like any other on a self-host, and the parent's
      // relayed nodes upstream would otherwise charge the connected cloud
      // account before it failed. The top-level graph is scanned below, after
      // its seeds; a nested graph's seeds are its own (relay-rehost-preflight.ts).
      if (!hasCredits()) {
        const nestedOversize = await nestedRelayRehostRefusals(nestedGraphs)
        if (nestedOversize.length > 0) {
          console.warn(
            `[rehost-preflight] execution ${executionId} REFUSED — ${nestedOversize.length} nested relayed node(s) hold a source over the re-host cap: ` +
              nestedOversize.map((r) => r.nodeId).join(", "),
          )
          await failExecution(executionId, nestedOversize.map((r) => r.message).join(" "))
          return
        }
      }
    }

    if (nodes.length === 0) {
      await failExecution(executionId, "Workflow has no nodes")
      return
    }

    // 2. Initialize node states — RESUME-AWARE.
    //
    // A BullMQ stalled re-pick (the documented recovery path: worker died
    // mid-run on a Railway redeploy / OOM / SIGKILL, lock expired) re-invokes
    // this function for the SAME execution. Rebuilding `nodeStates = {}` here
    // would re-derive every node as executable and re-run + RE-RESERVE credits
    // for nodes that already completed-and-committed on the prior attempt
    // (double-charge + duplicate provider spend + duplicate outputs).
    //
    // Load the persisted state and carry forward terminal progress so completed
    // work is neither re-executed nor re-charged. Reconcile against the jobs
    // table first to catch nodes whose job finished after the crash but before
    // node_states could be written. This is a pure no-op on a fresh run (no
    // prior progress → nodeStates stays empty → identical to the old behavior).
    const { data: execRow } = await supabase
      .from("workflow_executions")
      .select("status, node_states")
      .eq("id", executionId)
      .single()

    // A stalled re-pick of an already-finished execution must not re-run it.
    // Includes every TERMINAL status (completed_at is set): re-running a
    // discarded/timed-out run would re-execute nodes and re-charge credits for
    // a run the user/system already closed.
    if (execRow && ["completed", "failed", "cancelled", "timed_out", "discarded"].includes(execRow.status as string)) {
      console.log(
        `[orchestrator] Execution ${executionId} already ${execRow.status} — skipping re-run (stalled re-pick of a closed execution)`,
      )
      return
    }

    const nodeStates: Record<string, NodeExecutionState> = {}
    let resumedNodeCount = 0
    {
      const persisted = (execRow?.node_states ?? {}) as Record<string, NodeExecutionState>
      // ALWAYS reconcile "running"/"pending" entries against the jobs table —
      // NOT only when some node already reached completed/skipped. The crash
      // window that double-charges is: a node's job completes+commits AFTER the
      // level-start persist wrote it as "running", but BEFORE the orchestrator's
      // fire-and-forget node_states flush lands, then the process dies. On
      // re-pick that node sits as "running" (no completed/skipped anywhere), so
      // a `hasPriorProgress` gate keyed on completed/skipped would SKIP recovery
      // and re-execute the node → second reservation + second provider call +
      // second commit. reconcileNodeStatesFromJobs is a ZERO-query no-op when no
      // node is running/pending (fresh first pick), so always calling it is free
      // on the common path. Carry forward only TERMINAL-DONE states; genuinely
      // in-flight or failed nodes are not carried and re-attempt on resume.
      const { next } = await reconcileNodeStatesFromJobs(persisted, executionId, userId)
      for (const [id, st] of Object.entries(next)) {
        if (st?.status === "completed" || st?.status === "skipped") {
          nodeStates[id] = st
          // A node the stop rule gates was seeded `skipped` by the first pick;
          // it is never counted (out of totalExecutions too), so carrying it
          // into the count would push completed past total on a re-pick.
          if (!previewGated.has(id)) resumedNodeCount++
        }
      }
      if (resumedNodeCount > 0) {
        console.log(
          `[orchestrator] Resuming execution ${executionId}: ${resumedNodeCount} node(s) already done — skipped (no re-charge)`,
        )
      }
    }
    // "Pick a creator first." (the server's backstop; the editor refuses first): an editor run that
    // would execute a UGC Creator whose options wait for the pick would draw again over them. Asked
    // before any node runs, beside the stop rule's refusals in spirit — and after the carry-forward
    // above, because a creator this execution already finished (a resumed run, whose options the
    // editor may have painted onto the node) does not run again and is never refused for them.
    if (ctx.reviewerPresent) {
      const frozen = getEffectivelySkippedIds(nodes, edges)
      const runNodes = nodes.filter(
        (n) => !frozen.has(n.id) && (!nodeSubset || nodeSubset.has(n.id)) && !previewGated.has(n.id) && nodeStates[n.id] === undefined,
      )
      if (ugcRunWaitsForPick(runNodes)) {
        console.warn(`[ugc-pick] execution ${executionId} REFUSED — a UGC Creator in the run waits for a pick`)
        // A re-pick may find child jobs this run already started: cancel and refund them, as a blocked run does.
        await cancelInFlightChildJobs(executionId, userId)
        await failExecution(executionId, UGC_PICK_FIRST_MESSAGE)
        return
      }
    }
    // Neutralize any in-flight child jobs left by a prior (dead) attempt BEFORE
    // re-deriving + re-executing non-carried nodes. Pre-provider jobs are
    // cancelled + refunded (re-running them is free); post-provider jobs
    // (provider_task_id set) are ADOPTED — the node executor polls the
    // existing job instead of creating a new one, so the provider is never
    // paid twice for the same node (audit A2). So is a BUDGETED render
    // (apply-edl) whose worker is still heartbeating — re-attached on its
    // original clocks, never restarted (Track 0.11 follow-up, decided
    // 2026-09-24). MUST run after the carry-forward above (cancelling earlier
    // would make reconcile map these to "skipped" and carry their nodes
    // forward as done). No-op on a first pick. See cancelInFlightChildJobs for
    // the residual-race note. A child still waiting for a concurrency slot
    // (`queued`) is adopted too, keeping its place in line and the time it
    // has waited (`adoptQueued`), never cancelled and re-dispatched. And every
    // started run the stop rule leaves to finish is adopted by its owner — a
    // node, or one iteration of a fan-out node (`adoptableIterations`, decided
    // 2026-12-09) — so the resume waits for it instead of paying for it again.
    const { adoptable, adoptableIterations, unstampedSlots } = await cancelInFlightChildJobs(executionId, userId, { adoptLiveBudgetedRenders: true, adoptQueued: true })
    if (adoptable.size > 0) ctx.adoptableJobs = adoptable
    if (adoptableIterations.size > 0) ctx.adoptableIterations = adoptableIterations
    // A row made before the sub-workflow stamp existed is matched as before it:
    // the first node of its id to ask takes it, in any scope (decided 2026-12-09).
    setAsideUnstampedAdoptions(ctx, unstampedSlots ?? new Set())
    const topLevelNodeIds: ReadonlySet<string> = new Set(nodes.map((n) => n.id))
    // Jobs → owning node. Fan-out creates one job per iteration, so the
    // scalar nodeStates[node].jobId field would only remember the last one
    // and onJobProgress couldn't find earlier iterations.
    const jobToNodeId = new Map<string, string>()

    // Surface jobId on running nodes as soon as the job is created,
    // so the execution list can open the job modal before completion.
    ctx.onJobCreated = (nodeId, jobId) => {
      jobToNodeId.set(jobId, nodeId)
      const state = nodeStates[nodeId]
      if (state) {
        // Scalar .jobId is "last created" — arbitrary under fan-out; the
        // executions UI falls back to jobIds[] when iterationTotal > 1.
        state.jobId = jobId
        ;(state.jobIds ??= []).push(jobId)
      }
      // Persist to DB so polling clients also see the jobId
      updateExecution(executionId, { node_states: nodeStates }).catch(() => {})
      noteLaneWait()
      emitExecutionEvent({
        type: "node:updated",
        executionId,
        nodeStates: { ...nodeStates },
        nodeId,
      })
    }

    // Surface job progress to nodeStates so the UI can render a progress bar
    // during backend runs. For fan-out, iteration counts (iterationCompleted/
    // iterationTotal) drive the UI instead of a single progress %.
    ctx.onJobProgress = (jobId, progress, awaitingReview) => {
      const nodeId = jobToNodeId.get(jobId)
      if (!nodeId || !nodeStates[nodeId]) return
      if ((nodeStates[nodeId].iterationTotal ?? 0) > 1) return
      const prev = nodeStates[nodeId].progress
      // The job-policy sidecar (spec 2026-09-03-job-policy-hook-design D15):
      // `status` deliberately stays "running" while the job is parked in
      // `pending_review`, so the flag rides beside `progress` instead of
      // becoming a fourth NodeExecutionStatus. It is part of the change test,
      // not only `progress` — a hold that arrives with an unchanged progress
      // value (the usual case: the row parks at 100) would otherwise never
      // reach the canvas.
      const held = awaitingReview === true
      const prevHeld = nodeStates[nodeId].awaitingReview === true
      if (prev === progress && held === prevHeld) return
      nodeStates[nodeId].progress = progress
      if (held) nodeStates[nodeId].awaitingReview = true
      else delete nodeStates[nodeId].awaitingReview
      emitExecutionEvent({
        type: "node:updated",
        executionId,
        nodeStates: { ...nodeStates },
        nodeId,
      })
    }

    // A sync-HTTP node waiting in the orchestrator for its route's concurrency
    // slot: its `queueInfo`, the row writes and the run's queued time
    // (node-queue-reporter.ts).
    ctx.onNodeQueued = nodeQueueReporter({
      nodeStates,
      persistNodeStates: () => updateExecution(executionId, { node_states: nodeStates }),
      noteLaneWait,
      emit: (nodeId) => emitExecutionEvent({ type: "node:updated", executionId, nodeStates: { ...nodeStates }, nodeId }),
    })

    // 3. Inject source node outputs + pre-complete nodes outside the subset
    //    Also handle skipped/frozen nodes — they keep their saved output
    //    so downstream nodes can resolve inputs from them.
    const skippedIds = getEffectivelySkippedIds(nodes, edges)

    for (const node of nodes) {
      const seed = continuation?.get(node.id)
      if (seed) {
        // A continued run: the node hands on the EARLIER execution's output
        // (seeded above) — never its saved data, whatever kind of node it is.
        nodeStates[node.id] = seed
      } else if (isFrozenLottieOverride(node, inputOverrides)) {
        // Freeze-on-exposure (design F16): an app/presentation run that carries a
        // lottie motionPlan override means the creator exposed slot fields — the
        // end-user edits the PUBLISHED animation rather than re-rolling it. Seed the
        // node as completed with the overridden plan as its output so the DAG skips
        // re-generation (and the 5cr re-charge) and render-video consumes the edited
        // plan via nodeStates.output.plan.
        //
        // node.data.motionPlan already carries the user's shallow-merged override
        // (applyInputOverridesToNodes ran above). Mirror the completed-state shape
        // used by the source/parameter/skip seeds below: status "completed" +
        // output + completedAt. preResolvedNodeIds (built next) picks it up, the
        // executable filter excludes it (status === "completed"), and the
        // render-video payload reads output.plan FIRST (payload-builder §render-video),
        // so the frozen plan — not a re-roll — drives the render.
        nodeStates[node.id] = seededFromSavedData({ plan: node.data.motionPlan as Record<string, unknown> })
      } else if (isSourceNode(node.type)) {
        const output = extractSourceNodeOutput(node, triggerData)
        if (output) nodeStates[node.id] = seededFromSavedData(output)
      } else if (node.type && PARAMETER_NODE_TYPES.has(node.type)) {
        // Parameter pickers (mood, action-fx, loop-subject, person, etc.) emit
        // a prompt fragment via FieldMappings — they never make API calls and
        // have no executable handler. Mark them completed up-front so they
        // (a) don't end up in any execution level, (b) never reach executeNode
        // (which would fall through to executeWorkerNode → create a stale jobs
        // row → buildPayload throw "Unknown node type"), and (c) still expose
        // their prompt hint as output for {Label} ref resolution downstream.
        // Graph-composed pickers (labelRefHintContext) get the run graph, so
        // that text matches the editor (wired names, minor-age floor).
        const hint = getParameterPromptHint(node, labelRefHintContext(node, nodes, edges))
        nodeStates[node.id] = seededFromSavedData(hint ? { text: hint } : {})
      } else if (skippedIds.has(node.id)) {
        // Skipped = frozen: don't re-execute, but preserve saved output
        // so downstream nodes can still resolve inputs from this node.
        nodeStates[node.id] = seededFromSavedData(extractSavedNodeOutput(node) ?? extractSourceNodeOutput(node, triggerData))
      } else if (nodeSubset && !nodeSubset.has(node.id)) {
        // Node is outside the requested subset — treat as pre-completed
        // so downstream nodes can resolve inputs from its saved data.
        nodeStates[node.id] = seededFromSavedData(extractSavedNodeOutput(node) ?? extractSourceNodeOutput(node, triggerData))
      }
    }

    // The stop rule's closure: a node it gates is seeded `skipped` and never
    // runs. Only nodes that would otherwise EXECUTE — one outside the subset,
    // or frozen, already passes its saved data on and keeps that seed.
    for (const node of nodes) {
      if (!previewGated.has(node.id) || nodeStates[node.id]) continue
      nodeStates[node.id] = { status: "skipped", nodeType: node.type, completedAt: new Date().toISOString() }
    }

    // THE RE-HOST SIZE SCAN (SV12, decided 2026-10-06). On a self-host,
    // Speaker View runs on nodaro.ai and the relay re-hosts each private
    // source of its edit (500 MB cap). An edit the run can already read (saved,
    // outside the subset, written on the node) with a source over the cap
    // refuses the run HERE — after the seeds above, before any node dispatches
    // — because a relayed node upstream is billed on the connected cloud
    // account and would otherwise charge before Speaker View failed. Inert on
    // the cloud, where nothing is relayed. `relay-rehost-preflight.ts` says
    // what it cannot see (an edit made during the run; the relay checks those).
    if (!hasCredits()) {
      const oversize = await findRelayRehostRefusals(nodes, edges, nodeStates)
      if (oversize.length > 0) {
        console.warn(
          `[rehost-preflight] execution ${executionId} REFUSED — ${oversize.length} relayed node(s) hold a source over the re-host cap: ` +
            oversize.map((r) => r.nodeId).join(", "),
        )
        await failExecution(executionId, oversize.map((r) => r.message).join(" "))
        return
      }
    }

    // EVERY SOURCE OF A VIDEO-FED SPEAKER VIEW IS CHECKED BEFORE ANYTHING
    // CHARGES (decided 2026-10-12, R5; R2 for a node that opts in). A source that
    // exists now — an Upload, a result saved on a node outside the subset — is
    // measured here, once (the cached clip measurement the node's own dispatch
    // uses), and a clip too narrow for the target or, if the node asks, without
    // a face refuses the whole run. A source the run produces is checked at the
    // dispatch of the first node that feeds the Speaker View (`node-executor`);
    // the level builder orders those nodes after it.
    {
      const runNodes = (nodeSubset ? nodes.filter((n) => nodeSubset.has(n.id)) : nodes).filter((n) => !previewGated.has(n.id))
      // The dispatch gate reads the same set: it refuses only on behalf of a
      // Speaker View this run executes.
      ctx.speakerViewRunIds = new Set(runNodes.map((n) => n.id))
      const refused = await speakerViewRunStartSourceCheck({ runNodes, nodes, edges, nodeStates, triggerData })
      if (refused) {
        console.warn(`[speaker-view-source] execution ${executionId} REFUSED — ${refused}`)
        await failExecution(executionId, refused)
        return
      }
    }

    // 4. Build execution levels (topological sort)
    //    Pass pre-resolved node IDs so their outgoing edges don't create
    //    execution-level barriers.  This lets downstream nodes whose only
    //    dependencies are source/skipped/pre-completed nodes run earlier
    //    (in parallel with unrelated nodes at the same level).
    const preResolvedNodeIds = new Set(
      Object.entries(nodeStates)
        .filter(([, s]) => s.status === "completed")
        .map(([id]) => id),
    )
    const levels = buildExecutionLevels(nodes, edges, preResolvedNodeIds)

    // Compute nodes downstream of upload-* nodes — their jobs should be force_private
    ctx.uploadDescendantIds = getUploadDescendantIds(nodes, edges)

    // Every executable node is marked "pending" (below, after the fan-out
    // pre-scan) so it appears in the UI immediately.
    const executableNodes = nodes.filter((n) => {
      if (isSourceNode(n.type)) return false
      if (isSkipNode(n.type)) return false
      if (n.type && PARAMETER_NODE_TYPES.has(n.type)) return false
      if (skippedIds.has(n.id)) return false
      // Freeze-on-exposure (design F16): a lottie node pre-completed with its
      // overridden plan is NOT executable — exclude it exactly like a source /
      // parameter / skipped pre-completed node so it stays out of totalExecutions
      // (no phantom +1 the progress bar can never reach) and is never dispatched.
      if (isFrozenLottieOverride(n, inputOverrides)) return false
      if (nodeSubset && !nodeSubset.has(n.id)) return false
      // Gated by the preview stop rule: never dispatched, never counted.
      if (previewGated.has(n.id)) return false
      return true
    })

    // 5b. Pre-scan for fan-out to get accurate initial total_nodes.
    //     Source node outputs are already in nodeStates, so direct fan-out
    //     from list/loop nodes can be detected. Transitive fan-out (through
    //     text-prompts) is also detected since getListInputForNode handles it.
    //     It runs BEFORE the executable nodes are marked pending: a node that
    //     has not run yet has no state here, so its saved list sizes the
    //     estimate (saved-data.ts) — an estimate is all this count is. Marked
    //     pending first, every such node would count once and the progress
    //     would overshoot its total.
    let totalExecutions = executableNodes.length
    // What the pre-scan counted per node, so a node that ends up skipped gives
    // its iterations back and the progress bar can still reach its total.
    const preCount = new Map<string, number>()
    for (const node of executableNodes) {
      const listItems = getListInputForNode(
        node,
        edges,
        nodeStates,
        nodes,
        triggerData,
      )
      const repeatCount = REPEATABLE_NODE_TYPES.has(node.type)
        ? getEffectiveRepeatCount(node.data as Record<string, unknown>)
        : 1

      // Mirror expandItemsWithRepeat resolution order: list × repeats win, then
      // providers (when no list), then repeats alone.
      const providerCount = (() => {
        const raw = (node.data as Record<string, unknown>)?.providers
        if (!Array.isArray(raw)) return 1
        const cleaned = raw.filter(p => typeof p === "string" && p.length > 0)
        return cleaned.length >= 2 ? cleaned.length : 1
      })()

      if (listItems && listItems.length > 1) {
        const expandedCount = listItems.length * repeatCount
        totalExecutions += expandedCount - 1
        preCount.set(node.id, expandedCount)
      } else if (providerCount > 1) {
        const expandedCount = providerCount * repeatCount
        totalExecutions += expandedCount - 1
        preCount.set(node.id, expandedCount)
      } else if (repeatCount > 1) {
        totalExecutions += repeatCount - 1
        preCount.set(node.id, repeatCount)
      }
    }

    for (const node of executableNodes) {
      if (!nodeStates[node.id]) {
        nodeStates[node.id] = {
          status: "pending",
          nodeType: node.type,
          // A continue-from-failed: the attempt that failed before rides on
          // until this run's own job continues it (failed-attempt.ts).
          ...keptFailedAttempt(ctx.continuedFromStates, node.id),
        }
      }
    }

    // 6. THE CLAIM: update the execution to running with an accurate node
    // count — a compare-and-set from the statuses a worker may start or
    // resume (`RUN_CLAIM_STATUSES`). The row read above can be stale by now:
    // a Cancel, or the concurrency lanes' queue timeout failing a run that
    // still waited, may have ended it while this worker loaded the graph. A
    // claim that matches nothing runs nothing — no node, no charge, no
    // started event; the run's slot is released as it returns. A claim the
    // database could not answer goes on, as the plain write always did.
    const claimColumns = {
      started_at: new Date().toISOString(),
      total_nodes: totalExecutions,
      node_states: nodeStates,
      // The claim stamps which environment owns this run. Both stale-execution
      // sweeps filter on it: the orchestration job lives in THIS environment's
      // Redis, so only this environment can tell whether the row is orphaned.
      runtime_env: getRuntimeEnv(),
    }
    let claim = await updateExecutionWithRetry(
      executionId,
      { status: "running", ...claimColumns },
      { fromStatuses: RUN_CLAIM_STATUSES },
    )
    // A Stop after current pressed before the claim (or before a re-pick):
    // claim the row WITHOUT moving it to `running`, so the Stop is kept and the
    // first level boundary settles it (`markExecutionCancelled`) once the
    // children a re-pick adopted are finished. Writing `running` over it would
    // run the whole graph. Only a claim that matched counts: a database error
    // here never undoes the first write's definite miss.
    let claimedStopping = false
    if (claim.cancelledRace) {
      const kept = await updateExecutionWithRetry(executionId, claimColumns, { fromStatuses: STOPPING_CLAIM_STATUSES })
      if (kept.ok) {
        claim = kept
        claimedStopping = true
      }
    }
    if (claim.cancelledRace) {
      console.warn(`[orchestrator] Execution ${executionId} ended before its claim (cancelled, timed out in its queue, or deleted) — not running it`)
      return
    }

    // PIN the overrides this run applied (round 3, decided 2026-10-06), before
    // any node runs: a later continuation of this execution re-applies exactly
    // these, never what is stored elsewhere and edited since (an app run's
    // `app_runs.input_values`). Every lane's overrides pass this one point —
    // for a continuation, its earlier run's pin with its own over it. A write
    // of its own, through the column guard, so the claim above never depends
    // on a column the shared database may not have yet.
    await pinExecutionInputOverrides(executionId, inputOverrides)

    emitExecutionEvent({
      type: "execution:started",
      executionId,
      nodeStates: { ...nodeStates },
      totalNodes: totalExecutions,
      completedNodes: 0,
      failedNodes: 0,
    })

    // THE PRE-RUN VIDEO URL FETCH (decided 2026-10-08). A Video URL node is a
    // source that is read, never executed, so a post link a run's request set
    // (an MCP / SDK / API caller, an app's input) would reach the nodes after it
    // as a web page. Fetch what those nodes read — the video under the card's
    // rules, or only its sound — BEFORE the first level, so every lane behaves
    // like the app runner. Before `startTime` on purpose: the fetch has its own
    // ceiling and must not eat the run's cap. A link it cannot fetch refuses the
    // run here, before any node reserves a credit. Inert when the request set no
    // link. (`workers/orchestrator-video-links.ts`.) Skipped for a run claimed
    // `stopping` with nothing to finish: its first level boundary ends it.
    if (!claimedStopping || hasTopLevelAdoption(ctx, topLevelNodeIds)) {
      const fetched = await prepareVideoLinksForRun({
        userId,
        executionId,
        ...(ctx.importVia ? { importVia: ctx.importVia } : {}),
        nodes,
        edges,
        executingIds: new Set(executableNodes.filter((n) => nodeStates[n.id]?.status === "pending").map((n) => n.id)),
        inputOverrides,
        controlStatus: () => checkExecutionControl(executionId),
        // Kept on the execution (decided 2026-10-08): what this execution fetched before a re-pick,
        // and what the run it continues fetched — never fetched again, outside the run lock.
        loadRecorded: async () =>
          mergeVideoLinkFiles(
            continuationSource ? await loadExecutionVideoLinkFiles(continuationSource.id, userId) : {},
            await loadExecutionVideoLinkFiles(executionId, userId),
          ),
        // Anything already run and charged — a continued run's preview, or the done nodes a re-pick
        // carried forward — makes "nothing ran and nothing was charged" untrue (decided 2026-10-08).
        continued: continuationSource !== null || resumedNodeCount > 0,
      })
      if (fetched.kind === "stopped") {
        // A deploy drain is not an ending: hand the job back at zero cost (nothing written to
        // the execution, nothing refunded, no attempt used) and let the replacement container
        // re-pick it. Nothing was pinned yet, so the re-pick fetches afresh.
        if (fetched.by === "drain") throw new DrainAbortError()
        // Discard Run keeps its own status and event (the canvas detaches on it) and does not
        // set ctx.cancelled — the same ending the level loop gives it.
        if (fetched.by === "discarded") {
          await updateExecution(executionId, { status: "discarded", node_states: nodeStates, completed_at: new Date().toISOString() })
          emitExecutionEvent({
            type: "execution:discarded",
            executionId,
            nodeStates: { ...nodeStates },
            completedNodes: resumedNodeCount,
            failedNodes: 0,
            totalCreditsUsed: 0,
          })
          return
        }
        ctx.cancelled = true
        await markExecutionCancelled(executionId, nodeStates, { completedNodes: resumedNodeCount, failedNodes: 0, totalCreditsUsed: 0 })
        return
      }
      if (fetched.kind === "refused") {
        console.warn(`[video-link-fetch] execution ${executionId} REFUSED — ${fetched.message}`)
        await failExecution(executionId, fetched.message, nodeStates)
        return
      }
      if (fetched.fetched.length > 0) {
        // The files are on the nodes now: hand them on from the node, and pin them
        // with the rest of the overrides so a continued run reads the same files —
        // and keep every one (a saved link's too, which the pin cannot hold) on the
        // execution, where Render final and a re-pick find it (decided 2026-10-08).
        inputOverrides = fetched.inputOverrides
        await pinExecutionInputOverrides(executionId, inputOverrides)
        await saveExecutionVideoLinkFiles(executionId, fetched.files)
        for (const id of fetched.fetched) {
          const node = nodes.find((n) => n.id === id)
          const output = node ? extractSourceNodeOutput(node, triggerData) : undefined
          if (output) nodeStates[id] = seededFromSavedData(output)
        }
      }
    }

    // 7. Execute level by level. On a resume, the carried-forward done nodes
    // already count toward progress (they're in totalExecutions) — seed the
    // counter so the progress bar isn't under-reported after a re-pick.
    let completedCount = resumedNodeCount
    let failedCount = 0
    let totalCredits = 0
    // Before the run's totals are written for the last time: the steps (child
    // jobs) of its nodes' jobs that settled after their parent completed, or
    // could not be read then, and the settled steps of a failed node's job
    // (run-step-charges.ts). The execution total, the app-run total and the
    // creator fee base are all written from `totalCredits` after this.
    const settleStepCharges = async (): Promise<void> => {
      try {
        totalCredits += await settleRunStepCharges(ctx, nodeStates)
      } catch (err) {
        console.error(`[orchestrator] could not settle the step charges of execution ${executionId}:`, err)
      }
    }
    const startTime = Date.now()
    // A use-case node's hidden run: its wrapper job shows the run's progress. Best-effort.
    const wrapperJobId = job.data.wrapperJobId
    const mirrorWrapperProgress = (): void => {
      if (wrapperJobId) void mirrorUseCaseProgress(wrapperJobId, completedCount, totalExecutions).catch(() => {})
    }

    // A Stop after current met at a boundary while a re-pick's adopted children are unfinished.
    let finishingAdopted = false
    for (const level of levels) {
      // Check workflow timeout. The time any child job spent parked in
      // `pending_review` is subtracted (spec §6.3): a review queue's clock is
      // not a worker's, and without this a run whose only laggard was a human
      // review is failed at the execution level even though every node-level
      // clock was correctly frozen. MAX across children, not sum — sibling
      // holds overlap in wall-clock time.
      //
      // The cap is WORKFLOW_TIMEOUT_MS plus the summed budget excess of every
      // long render this run has dispatched (Track 0.11 — `ctx.budgetExcessMs`,
      // grown by the node executor at dispatch). A run with nothing budgeted
      // keeps 120 minutes exactly.
      //
      // The time this run's jobs spent waiting for concurrency slots
      // (`ctx.laneWaitMs`, grown by the node executor's polls) comes off too:
      // nothing fails for waiting (decided 2026-10-30). 0 while nothing queues.
      if (Date.now() - startTime - (ctx.maxChildHeldMs ?? 0) - (ctx.laneWaitMs ?? 0) > workflowCapMs(ctx.budgetExcessMs)) {
        await settleStepCharges()
        await failExecution(executionId, "Workflow execution timed out", nodeStates)
        return
      }

      // Check cancellation / stopping
      const controlStatus = await checkExecutionControl(executionId)
      // "stopping" = "Stop after current" — don't start this level; same effect
      // as an explicit cancel (mark cancelled + emit the same event), so the two
      // control states are handled together. A re-picked run's adopted children
      // (`ctx.adoptableJobs`) ARE its current level: they are finished first —
      // polled to their end, recorded and counted like a level's — and nothing
      // else is dispatched (`finishingAdopted`, the filter below). The executor
      // takes each entry as it adopts it, so the boundary after them settles.
      // A fan-out's adopted iterations (`ctx.adoptableIterations`) are not
      // waited for here: running their node would dispatch its other items, so
      // they finish in the owner's library, charged, and nothing runs again.
      // Nor is a job adopted for a node INSIDE a sub-workflow (decided
      // 2026-12-09), for the same reason: only a top-level node's adoption
      // counts (`hasTopLevelAdoption`).
      finishingAdopted = controlStatus === "stopping" && hasTopLevelAdoption(ctx, topLevelNodeIds)
      // …and while it does, an adopted send that died is not run again (decided 2026-12-09).
      ctx.finishingAdoptedOnly = finishingAdopted
      if (controlStatus === "cancelled" || (controlStatus === "stopping" && !finishingAdopted)) {
        ctx.cancelled = true
        await settleStepCharges()
        await markExecutionCancelled(executionId, nodeStates, { completedNodes: completedCount, failedNodes: failedCount, totalCreditsUsed: totalCredits })
        return
      }

      // "discarded" = Discard Run. Stop scheduling new levels, but DO NOT
      // cancel in-flight jobs (they finish into My Library) and DO NOT rewrite
      // the status to "cancelled" — the frontend needs the "discarded" status
      // to detach the canvas. Deliberately a SEPARATE branch from
      // cancelled||stopping: we don't set ctx.cancelled (so iteration tasks
      // don't bail) and never call cancelJobAndThrow.
      if (controlStatus === "discarded") {
        await updateExecution(executionId, {
          status: "discarded",
          node_states: nodeStates,
          completed_at: new Date().toISOString(),
        })
        emitExecutionEvent({
          type: "execution:discarded",
          executionId,
          nodeStates: { ...nodeStates },
          completedNodes: completedCount,
          failedNodes: failedCount,
          totalCreditsUsed: totalCredits,
        })
        return
      }

      // Recompute the gated nodes before each level (dynamic — a router's
      // routes, and a node skipped at run time, are known only once it ran):
      // a node every one of whose wires comes from an inactive route or a
      // run-time skipped node is gated, carrying the reason of what starved it.
      const gated = computeGatedIds(nodes, edges, nodeStates)
      // …and this level's text-requiring nodes with nothing to send (decided
      // 2026-10-05, empty-input-skips.ts): a feed that found no new posts must
      // not fail the writer behind it — the run ends "nothing new" instead.
      const emptyInputIds = computeEmptyInputSkipIds({ level, nodes, edges, nodeStates, triggerData, deadIds: new Set(gated.keys()) })

      // Mark them "skipped" so the UI reflects it, count them as done so the
      // progress bar stays accurate, and give back the fan-out iterations the
      // pre-scan counted for a node that now runs zero times.
      let stamped = 0
      for (const node of level) {
        const gateReason = gated.get(node.id)
        if (gateReason === undefined && !emptyInputIds.has(node.id)) continue
        if (nodeStates[node.id]?.status === "completed") continue
        // A preview-gated node is already `skipped` and was never counted.
        if (previewGated.has(node.id)) continue
        const skipReason = gateReason === "empty_input" || emptyInputIds.has(node.id) ? "empty_input" : undefined
        nodeStates[node.id] = {
          status: "skipped",
          nodeType: node.type,
          completedAt: new Date().toISOString(),
          ...(skipReason ? { skipReason } : {}),
        }
        completedCount++
        stamped++
        const counted = preCount.get(node.id) ?? 1
        if (counted > 1) totalExecutions -= counted - 1
        emitExecutionEvent({
          type: "node:updated",
          executionId,
          nodeStates: { ...nodeStates },
          nodeId: node.id,
          totalNodes: totalExecutions,
          completedNodes: completedCount,
          failedNodes: failedCount,
        })
      }
      const deadIds = new Set([...gated.keys(), ...emptyInputIds])

      // Filter to executable nodes (not source, not parameter picker, not
      // skipped, not gated, not already done)
      const executableNodes = level.filter((node) => {
        if (isSourceNode(node.type)) return false
        if (node.type && PARAMETER_NODE_TYPES.has(node.type)) return false
        if (skippedIds.has(node.id)) return false
        if (isSkipNode(node.type)) return false
        if (deadIds.has(node.id)) return false
        if (previewGated.has(node.id)) return false
        // A node outside the run's subset never runs, whatever its state: a
        // continued run seeds one its earlier execution did not complete as
        // `skipped`, and only a `completed` state kept such a node out here.
        if (nodeSubset && !nodeSubset.has(node.id)) return false
        if (nodeStates[node.id]?.status === "completed") return false
        // Stopping: only the adopted children of the current level are finished.
        if (finishingAdopted && !hasAdoptionForTopLevelNode(ctx, node.id)) return false
        return true
      })

      if (executableNodes.length === 0) {
        // A level with nothing left to run still persists what it stamped —
        // the level-end write below is never reached for it.
        if (stamped > 0) {
          await updateExecution(executionId, { node_states: nodeStates, total_nodes: totalExecutions, completed_nodes: completedCount })
          noteLaneWait()
        }
        continue
      }

      // Per-level abort ref so fail-fast doesn't pollute ctx.cancelled
      // (which is checked between levels for stopping mode).
      // User cancellation still works: running tasks detect it in their poll
      // loops and throw, which triggers fail-fast on this ref.
      const levelAborted = { cancelled: ctx.cancelled }
      // A stage whose nodes all try every one of their kind (a Trailer's
      // formats, decided 2026-10-18): one that fails never stops the others
      // from starting. Without fail-fast to hold them back, each node asks for
      // a Stop itself before it starts — a fresh read, never the throttled
      // poll's flag alone — so a Stop never starts a paid step. A node a Stop
      // held back never started: it is neither delivered nor failed.
      const triesEveryLevel = executableNodes.length > 1 && executableNodes.every((n) => ctx.triesEvery?.has(n.id) === true)
      const started = new Set<string>()
      let stoppedMidLevel = false

      // Execute nodes in this level with concurrency cap to prevent starving other users
      const tasks = executableNodes.map((node) => async () => {
          if (triesEveryLevel) {
            if (ctx.cancelled || levelAborted.cancelled || (await checkExecutionControl(executionId)) === "cancelled") {
              ctx.cancelled = true
              levelAborted.cancelled = true
              stoppedMidLevel = true
              throw new Error("Execution cancelled")
            }
            started.add(node.id)
          }
          // Mark as running — for component nodes, use the component's label as display name
          const markRunning = async (): Promise<void> => {
            const displayType = node.type === "component"
              ? (node.data as Record<string, unknown>).label as string || "Component"
              : node.type
            nodeStates[node.id] = {
              status: "running",
              nodeType: displayType,
              startedAt: new Date().toISOString(),
              ...keptFailedAttempt(ctx.continuedFromStates, node.id),
            }
            await updateExecution(executionId, { node_states: nodeStates })
            noteLaneWait()
            emitExecutionEvent({
              type: "node:updated",
              executionId,
              nodeStates: { ...nodeStates },
              nodeId: node.id,
              completedNodes: completedCount,
              failedNodes: failedCount,
            })
          }
          // Lanes not enforced: at once, as always. Enforced: a node is
          // `running` only once it holds a slot of the run's width (below) —
          // a node still waiting for one stays `pending` on the canvas.
          if (!runSlots) await markRunning()

          // Check for list fan-out input. The plan pins every iteration to the
          // ROW it reads and carries the handle the driving list is wired to.
          // Planned on the node as it runs: a Provider wired into its
          // Settings input makes a several-model image run one model.
          const expanded = planFanOut(
            getListFanOutForNode(node, edges, nodeStates, nodes, triggerData),
            node.type,
            withWiredSettings(node, nodes, edges).data as Record<string, unknown>,
          )

          // The pre-scan sized this node before the run: a list made earlier in
          // THIS run (Split into Chunks, an LLM list) counted 1, and a saved list
          // of another length counted that. Correct the total to the iterations
          // it really runs, either way, so progress ends at completed == total.
          const runs = expanded ? expanded.items.length : 1
          const counted = preCount.get(node.id) ?? 1
          if (runs !== counted) {
            totalExecutions += runs - counted
            preCount.set(node.id, runs)
            updateExecution(executionId, { total_nodes: totalExecutions }).catch(() => {})
            noteLaneWait()
          }

          let result: ExecuteNodeResult

          if (expanded) {
            // Per-iteration progress callback — persist to DB so polling works.
            // Only write completed_nodes (not node_states) to avoid a race where
            // this fire-and-forget write arrives after the level-end persist and
            // overwrites the completed node state with a stale "running" snapshot.
            const onIterationProgress = () => {
              completedCount++
              updateExecution(executionId, {
                completed_nodes: completedCount,
              }).catch(() => {})
              noteLaneWait()
              emitExecutionEvent({
                type: "node:updated",
                executionId,
                nodeStates: { ...nodeStates },
                nodeId: node.id,
                totalNodes: totalExecutions,
                completedNodes: completedCount,
                failedNodes: failedCount,
              })
            }
            // A fan-out node takes no slot of its own (its items do): it runs
            // from here, as it always has.
            if (runSlots) await markRunning()
            result = await executeNodeForList(
              node,
              expanded,
              edges,
              nodes,
              nodeStates,
              ctx,
              executionId,
              triggerData,
              onIterationProgress,
              concurrencyLimit,
              (toleratedFailures: number) => {
                // Tolerated fan-out failures: node is completed, so count toward
                // completed_nodes (NOT failed_nodes — that trips the fail-fast).
                // Lets the progress bar reach 100% on partial fan-out success.
                completedCount += toleratedFailures
                updateExecution(executionId, { completed_nodes: completedCount }).catch(() => {})
                noteLaneWait()
              },
              runSlots,
            )
          } else {
            // Normal single execution
            const resolveAndRun = () => {
              const inputs = resolveNodeInputs(
                node,
                edges,
                nodeStates,
                nodes,
                triggerData,
              )

              // Store resolved inputs in node state for debugging visibility
              nodeStates[node.id] = {
                ...nodeStates[node.id],
                inputs: inputs as unknown as Record<string, unknown>,
              }

              return executeNode(
                node,
                inputs,
                edges,
                nodes,
                nodeStates,
                ctx,
              )
            }
            // A node that waited for a shared slot starts only if its level
            // still runs: a fail-fast or a Stop while it waited skips it, as
            // settledWithLimit skips a task it never started. A failure raises
            // the level's fail-fast flag BEFORE its slot is handed on, so the
            // next waiter already sees it. In a tries-every level only a Stop
            // stops it, and a node a Stop held back never started: it is
            // neither delivered nor failed — and, since the wait may have been
            // long, it asks for a Stop again, fresh, before it starts (as the
            // check at the top of the task does when lanes are not enforced).
            // It is marked `running` only here, once it holds its slot, and
            // its inputs are stored after that mark, which replaces the state.
            result = runSlots
              ? await runSlots.run(() => failFastInSlot(
                  levelAborted,
                  !triesEveryLevel,
                  ctx,
                  "Execution cancelled",
                  async () => {
                    await markRunning()
                    return resolveAndRun()
                  },
                  () => {
                    if (!triesEveryLevel) return
                    started.delete(node.id)
                    stoppedMidLevel = true
                  },
                  triesEveryLevel ? async () => (await checkExecutionControl(executionId)) === "cancelled" : undefined,
                ))
              : await resolveAndRun()
          }

          // Update state
          nodeStates[node.id] = {
            status: "completed",
            nodeType: node.type,
            output: result.output,
            inputs: nodeStates[node.id]?.inputs,
            jobId: result.jobId,
            jobIds: result.jobIds,
            usageLogId: result.usageLogId,
            creditsUsed: result.creditsUsed,
            startedAt: nodeStates[node.id]?.startedAt,
            completedAt: new Date().toISOString(),
          }

          // Record execution duration for progress bar estimation
          try {
            const startedAt = nodeStates[node.id]?.startedAt
            const completedAt = nodeStates[node.id]?.completedAt
            if (startedAt && completedAt && node.type) {
              const nodeData = (node.data ?? {}) as Record<string, unknown>
              const statsKey = buildStatsKey(node.type, nodeData)
              if (statsKey) {
                const durationMs = new Date(completedAt).getTime() - new Date(startedAt).getTime()
                upsertExecutionStats(statsKey, durationMs).catch(() => {})
              }
            }
          } catch { /* non-critical */ }

          // Fan-out nodes already counted their iterations via the
          // onIterationProgress (successes) + onToleratedFailures (tolerated)
          // callbacks; normal single-execution nodes increment by 1 here. Gate on
          // `expanded` (the true fan-out discriminator). The old
          // `jobIds.length <= 1` heuristic was wrong both ways: it double-counted a
          // 1-success fan-out (jobIds.length === 1) AND under-counted a
          // multi-candidate normal node (numImages > 1 → jobIds.length > 1 → never
          // counted, though totalExecutions counts it as 1).
          if (!expanded) {
            completedCount++
            // Persist progress + node states immediately so polling sees
            // both the counter AND the per-node status update.
            updateExecution(executionId, {
              completed_nodes: completedCount,
              node_states: nodeStates,
            }).catch(() => {})
            noteLaneWait()
            mirrorWrapperProgress()
          }
          totalCredits += result.creditsUsed ?? 0

          emitExecutionEvent({
            type: "node:updated",
            executionId,
            nodeStates: { ...nodeStates },
            nodeId: node.id,
            totalNodes: totalExecutions,
            completedNodes: completedCount,
            failedNodes: failedCount,
            totalCreditsUsed: totalCredits,
          })

          return result
      })
      const results = await settledWithLimit(tasks, concurrencyLimit, levelAborted, !triesEveryLevel)

      // Check for failures
      for (let i = 0; i < results.length; i++) {
        const result = results[i]
        const node = executableNodes[i]

        // Deploy drain: this rejection is not a node failure. Propagate it
        // WITHOUT touching node_states or failExecution — every state stays
        // exactly as it was, the BullMQ job is requeued below, and the resume
        // path (the `// 2. Initialize node states — RESUME-AWARE.` block)
        // reconciles the in-flight children from `jobs`.
        if (result.status === "rejected" && result.reason instanceof DrainAbortError) {
          throw result.reason
        }

        // A tries-every node a Stop held back never started: no failure, no charge. Only a Stop
        // does that; any other rejection of a node that never started is a failure, named below.
        if (result.status === "rejected" && stoppedMidLevel && !started.has(node.id)) {
          nodeStates[node.id] = { status: "skipped", nodeType: node.type, completedAt: new Date().toISOString() }
          continue
        }

        if (result.status === "rejected") {
          const rawError = result.reason instanceof Error
            ? result.reason.message
            : String(result.reason)
          // What the node state (and the run's "Node execution failed: …" text
          // built from the states) holds: never the JavaScript engine's own
          // error text or raw network words, which a person reads. The raw
          // text and its first stack lines go to the log line below.
          const error = readableFailureText(rawError)
          // A mapped billing refusal rides its stable code into the node
          // state (attached at the node-executor throw site) — text stays
          // display-only.
          const errorCode = (result.reason as { errorCode?: string } | null)?.errorCode
          // …and, beside it, a deployment wallet's reason and offer (read again by the shared rules).
          const walletRefusal = carriedWalletRefusal(result.reason)
          // PR9: a worker safety-block verdict rides the same way (attached
          // at pollJobToCompletion's throw site, node-executor.ts).
          const errorHint = (result.reason as { errorHint?: NodeExecutionState["errorHint"] } | null)?.errorHint
          // …and the provider's own words for the failure (`jobs.error_detail`,
          // attached at the same throw site), for the owner to read beside `error`.
          const errorDetail = (result.reason as { errorDetail?: unknown } | null)?.errorDetail
          // …and so does what a refused run RETAINED (`retainedOutputOfFailedJob`,
          // attached at the same throw site). This object is built FRESH on every
          // failure, so anything not copied here is gone: before `output` was
          // listed, a 3D-scene run that published a real revision and then failed
          // the reviewer's verdict reached the canvas as a bare error, with the
          // billed scene nowhere on the wire. Presence never means success —
          // `status` stays "failed" and the execution still stops here.
          const output = retainedOutputOfRejection(result.reason)
          // …and what it already CHARGED (a node whose own child jobs were paid before it failed,
          // UGC Creator / UGC Cards): the failed state and the run's total show what was spent.
          const charged = chargedCreditsOfRejection(result.reason)
          // …and, for an all-or-nothing fan-out (UGC Clip) failed by one item, what it finished:
          // its item count, how many finished and their jobs — so the failed state shows what was
          // made and paid for, and a later run can see it. Never a list in `output`: the node hands
          // nothing on, and no reader takes a partial list for its output.
          const fanOut = fanOutProgressOfRejection(result.reason)

          nodeStates[node.id] = {
            status: "failed",
            nodeType: node.type,
            error,
            ...(errorCode ? { errorCode } : {}),
            ...(walletRefusal ? { walletRefusal } : {}),
            ...(errorHint ? { errorHint } : {}),
            ...(typeof errorDetail === "string" && errorDetail !== "" ? { errorDetail } : {}),
            ...(output ? { output } : {}),
            ...(charged ? { creditsUsed: charged } : {}),
            ...(fanOut
              ? {
                  iterationTotal: fanOut.iterationTotal,
                  iterationCompleted: fanOut.iterationCompleted,
                  ...(fanOut.jobIds.length > 0 ? { jobIds: [...fanOut.jobIds] } : {}),
                  // The row each finished job ran (a UGC Clip's row is its clip), beside `jobIds`.
                  ...(fanOut.jobRows.length > 0 ? { jobRows: [...fanOut.jobRows] } : {}),
                }
              : {}),
            inputs: nodeStates[node.id]?.inputs,
            jobId: nodeStates[node.id]?.jobId,
            // Failed before a job of its own: the earlier failed attempt stays resumable.
            ...keptFailedAttempt(ctx.continuedFromStates, node.id, nodeStates[node.id]?.jobId),
            startedAt: nodeStates[node.id]?.startedAt,
            completedAt: new Date().toISOString(),
          }
          if (charged) totalCredits += charged

          failedCount++
          emitExecutionEvent({
            type: "node:updated",
            executionId,
            nodeStates: { ...nodeStates },
            nodeId: node.id,
            completedNodes: completedCount,
            failedNodes: failedCount,
          })
          const stack = stackHeadOf(result.reason)
          console.error(
            `[orchestrator] Node ${node.id} (${node.type}) failed:`,
            rawError,
            ...(stack ? [`| stack: ${stack}`] : []),
          )
        }
      }

      // Persist state after each level
      await updateExecution(executionId, {
        node_states: nodeStates,
        total_nodes: totalExecutions,
        completed_nodes: completedCount,
        failed_nodes: failedCount,
        total_credits_used: totalCredits,
      })
      noteLaneWait()
      mirrorWrapperProgress()

      emitExecutionEvent({
        type: "level:completed",
        executionId,
        nodeStates: { ...nodeStates },
        totalNodes: totalExecutions,
        completedNodes: completedCount,
        failedNodes: failedCount,
        totalCreditsUsed: totalCredits,
      })

      // A step whose adopted send died found the run already ended — another
      // writer (a sweep onto a live run) wrote its end (decided 2026-12-09).
      // This attempt ends here and writes no status over that end: the run
      // keeps the status, message and end time it has; the step keeps its own
      // failed state (written above), its dead send refunded.
      if (ctx.runAlreadyEnded) {
        await settleStepCharges()
        console.warn(`[orchestrator] execution ${executionId}: already ended by another writer — this attempt ends without writing a status over it`)
        return
      }

      // A Stop held back part of a tries-every stage: the run stops here, as a
      // Stop seen at a level boundary does (the nodes after it never run).
      if (stoppedMidLevel) {
        await settleStepCharges()
        await markExecutionCancelled(executionId, nodeStates, { completedNodes: completedCount, failedNodes: failedCount, totalCreditsUsed: totalCredits })
        return
      }

      // A node whose adopted send died and was refunded, and not run again
      // because the run was stopped (decided 2026-12-09), was ended by the
      // Stop, not by a failure: when that is every failure of the level, the
      // run ends as the Stop it is — discarded when it was discarded,
      // cancelled otherwise, never failed.
      const failedStates = Object.values(nodeStates).filter((s) => s?.status === "failed")
      if (failedCount > 0 && failedStates.length > 0 && failedStates.every((s) => s.errorCode === DEAD_SEND_STOPPED_CODE)) {
        // Discard Run keeps its own status and event (the canvas detaches on
        // it), as the level boundary's discarded branch writes them.
        const stoppedAs = await checkExecutionControl(executionId)
        if (stoppedAs === "discarded") {
          await updateExecution(executionId, {
            status: "discarded",
            node_states: nodeStates,
            completed_at: new Date().toISOString(),
          })
          emitExecutionEvent({
            type: "execution:discarded",
            executionId,
            nodeStates: { ...nodeStates },
            completedNodes: completedCount,
            failedNodes: failedCount,
            totalCreditsUsed: totalCredits,
          })
          return
        }
        await settleStepCharges()
        await markExecutionCancelled(executionId, nodeStates, { completedNodes: completedCount, failedNodes: failedCount, totalCreditsUsed: totalCredits })
        return
      }

      // If any node failed, stop execution
      if (failedCount > 0) {
        const failedNodeErrors = Object.entries(nodeStates)
          .filter(([, s]) => s.status === "failed")
          .map(([id, s]) => `${id}: ${s.error}`)
          .join("; ")

        await settleStepCharges()
        await failExecution(
          executionId,
          `Node execution failed: ${failedNodeErrors}`,
          nodeStates,
          completedCount,
          failedCount,
          totalCredits,
        )
        return
      }
    }

    // A Stop that was finishing adopted children ran out of levels (a child no
    // node took): it still ends as a Stop, never as a completed run.
    if (finishingAdopted) {
      ctx.cancelled = true
      await settleStepCharges()
      await markExecutionCancelled(executionId, nodeStates, { completedNodes: completedCount, failedNodes: failedCount, totalCreditsUsed: totalCredits })
      return
    }

    // 8. Mark execution completed
    await settleStepCharges()
    await updateExecution(executionId, {
      status: "completed",
      node_states: nodeStates,
      // Re-stated: a node skipped at run time gave its pre-counted iterations back.
      total_nodes: totalExecutions,
      completed_nodes: completedCount,
      failed_nodes: 0,
      total_credits_used: totalCredits,
      completed_at: new Date().toISOString(),
      // Reached only with `failedCount === 0`, so there is no error to keep —
      // and a reconcile sweep may have written one onto this row while the run
      // was still going (the 2026-09-15 orphan false positives). `error_message`
      // is rendered verbatim wherever an execution is shown, so leaving it made
      // a successful run read as orphaned.
      error_message: null,
    })

    emitExecutionEvent({
      type: "execution:completed",
      executionId,
      nodeStates: { ...nodeStates },
      completedNodes: completedCount,
      failedNodes: 0,
      totalCreditsUsed: totalCredits,
    })

    // --- App monetization: credit creator earnings ---
    // Settled once per app run, on the execution `app_runs.execution_id`
    // names. A CONTINUED run (an app's Render final) is outside the run and
    // earns no markup — the final nor the nodes after it (decided 2026-10-04).
    // A Retry that continues the run's failed execution IS the run going on
    // (`appRunResume`): it settles the markup on what it runs, as the run
    // would have — a failed execution settles none.
    if (ctx.isAppRun && appVersionId && hasCredits() && (!job.data.continueFromExecutionId || job.data.appRunResume === true)) {
      try {
        const { data: appVersion } = await supabase
          .from("published_apps")
          .select("creator_id, monetization_enabled, monetization_flat_fee, monetization_percent")
          .eq("id", appVersionId)
          .is("deleted_at", null)
          .single()

        if (
          appVersion?.monetization_enabled &&
          appVersion.creator_id !== ctx.userId &&
          totalCredits > 0
        ) {
          const flatFee = appVersion.monetization_flat_fee ?? 0
          const percent = appVersion.monetization_percent ?? 0
          const markup = calculateMonetizationMarkup(totalCredits, flatFee, percent)
          const percentFee = markup - flatFee

          if (markup > 0) {
            // Look up the app_run row for this execution — the runner's own
            // (lib/app-run-ownership.ts).
            const { data: appRun } = await supabase
              .from("app_runs")
              .select("id")
              .eq("execution_id", executionId)
              .eq("runner_id", ctx.userId)
              .single()

            if (appRun) {
              // P14/W4g: the execution's resolved payer routes the BASE
              // through the workspace; the approved/unapproved MARKUP fork
              // lives entirely in the RPC (migration 352). Args built by the
              // pure helper so the routing is pinned by unit tests.
              // Returns what was collected: on the runner-pays path, at most
              // the runner's balance (migration 599); 0 on a repeat call.
              const { data: collected } = await supabase.rpc("process_app_monetization", monetizationRpcArgs({
                runnerId: ctx.userId,
                creatorId: appVersion.creator_id as string,
                markupAmount: markup,
                appVersionId,
                runId: appRun.id as string,
                baseCost: totalCredits,
                flatFee,
                percentFee,
                billingContext: ctx.billingContext,
              }))
              console.log(`[monetization] Credited ${typeof collected === "number" ? collected : 0} of ${markup} CR to creator ${appVersion.creator_id} from runner ${ctx.userId}`)
            }
          }
        }
      } catch (err) {
        // Best-effort: earnings failure must not fail the completed execution
        console.error("[monetization] Failed to process app earnings:", err)
      }
    }
  } catch (err) {
    // A drain is not an execution failure — rethrow so the worker wrapper can
    // requeue this job. Writing `failed` here would turn every deploy into a
    // batch of falsely-failed executions.
    if (err instanceof DrainAbortError) throw err
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[orchestrator] Execution ${executionId} error:`, message)
    await failExecution(executionId, message)
  } finally {
    // An app's Render final (a continuation of an app run) has ended — however
    // it ended: the runner's edits of what it replaced go now, not when it was
    // asked for (decided 2026-10-06). Reads the row's status, so a drain
    // (requeued, still running) settles nothing. Never throws.
    if (appVersionId && job.data.continueFromExecutionId) await settleAppRunFinalEdits(executionId, userId)
    // A use-case node's hidden run reports to its wrapper job. Every return
    // passes here; the finaliser does nothing until the run is terminal (a
    // drain leaves it running), and the reconcile sweep catches a process
    // that died first.
    if (job.data.wrapperJobId) {
      await finalizeUseCaseWrapper(executionId, job.data.wrapperJobId).catch((err: unknown) =>
        console.warn(`[orchestrator] use-case wrapper finalize failed for ${executionId}:`, err),
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Fan-out execution — run a node once per list item
// ---------------------------------------------------------------------------

/**
 * One node call inside a slot of the run's shared limiter (concurrency lanes
 * enforced). It starts only if nothing stopped its group while it waited for
 * the slot (a Stop, or fail-fast after a sibling failed), and a failure raises
 * the group's fail-fast flag itself — inside the slot, so before the slot is
 * handed to the next waiter, which would otherwise start ahead of
 * settledWithLimit raising it. `onHeldBack` runs when the call is held back.
 */
async function failFastInSlot<T>(
  group: { cancelled: boolean },
  failFast: boolean,
  ctx: OrchestratorContext,
  cancelledMessage: string,
  call: () => Promise<T>,
  onHeldBack?: () => void,
  /** A fresh read for a Stop, asked once the slot is held (a tries-every
   *  level: no fail-fast holds its nodes back, so each asks the database).
   *  True holds the call back as a Stop: the run is cancelled. */
  stoppedNow?: () => Promise<boolean>,
): Promise<T> {
  if (ctx.cancelled || group.cancelled) {
    onHeldBack?.()
    throw new Error(cancelledMessage)
  }
  if (stoppedNow && (await stoppedNow())) {
    ctx.cancelled = true
    group.cancelled = true
    onHeldBack?.()
    throw new Error(cancelledMessage)
  }
  try {
    return await call()
  } catch (err) {
    if (failFast) group.cancelled = true
    throw err
  }
}

/**
 * Execute a node once per list item sequentially, collecting results.
 * The first result becomes the primary output; all results stored in listResults.
 * Mirrors frontend executeNodeForList() logic.
 */
async function executeNodeForList(
  node: SimpleNode,
  plan: FanOutPlan,
  edges: SimpleEdge[],
  allNodes: SimpleNode[],
  nodeStates: Record<string, NodeExecutionState>,
  ctx: OrchestratorContext,
  executionId: string,
  triggerData?: Record<string, unknown>,
  onIterationComplete?: (iterationIndex: number) => void,
  maxConcurrency?: number,
  onToleratedFailures?: (count: number) => void,
  /** The run's shared limiter while concurrency lanes are enforced: each item takes a slot of it. */
  runSlots?: DispatchSlots | null,
): Promise<ExecuteNodeResult> {
  // A use-case node whose result is a list, or with review on, cannot run once per item: refused before any item runs.
  const useCaseRefusal = usecaseFanOutRefusal(node)
  if (useCaseRefusal) throw useCaseRefusal
  const items = plan.items
  // Set iteration total so frontend can show "0/N" progress
  nodeStates[node.id] = {
    ...nodeStates[node.id],
    iterationTotal: items.length,
    iterationCompleted: 0,
  }
  // Durably persist iterationTotal BEFORE any iteration job is created. The
  // reconcile gate (reconcile/node-states.ts) keys on iterationTotal > 1 to
  // recognize a crashed-mid-fan-out node and leave it running for re-run, instead
  // of marking it "completed" from partial iteration jobs (which drops items).
  // Without this, a crash before the level-end node_states write would hide the
  // fan-out shape from reconcile. Best-effort: a write hiccup just falls back to
  // the old timing for this one node.
  await updateExecutionWithRetry(executionId, { node_states: nodeStates }).catch(() => {})
  void persistRunLaneWait(executionId, ctx)

  // Per-iteration resume: on a crash + BullMQ re-pick this fan-out node re-runs
  // (reconcile leaves it "running"). Reuse the iterations that ALREADY completed
  // (+ committed) on the prior attempt instead of re-running them, so the re-run
  // doesn't double-charge or double-spend at the provider. Empty on a first run.
  const priorIterations = await loadCompletedFanOutIterations(executionId, ctx.userId, node.id, node.type ?? "", ctx)

  // A render's batch has one row per run, not one per plan clip: every row is
  // stamped with what it is sent for (its clip and the run's quality), up
  // front, so a row that fails still names its clip (decided 2026-10-06). On
  // the list rows, never `i` — the same rule each iteration's payload stamps
  // (`applyEdlClipKey`).
  // A node that tries every item (a Clip Pack's per-clip Camera Switch) has no
  // render stamp to carry, but its rows are still stamped up front (empty), so
  // a row a Stop never started reads `cancelled` — never a failed clip.
  const triesEvery = ctx.triesEvery?.has(node.id) === true
  const rowSent = applyEdlRowSentStamps(node, allNodes, edges, nodeStates, plan.rows) ?? (triesEvery ? items.map(() => ({})) : undefined)

  let iterationCompleted = 0
  const cancelRef = { cancelled: false }

  const tasks = items.map((item, i) => async () => {
    if (ctx.cancelled || cancelRef.cancelled) throw new Error("Cancelled")

    // Reuse a prior-attempt completed iteration (crash resume) — no re-charge,
    // no duplicate provider call. Otherwise execute this iteration fresh.
    let result = priorIterations.get(i)
    if (!result) {
      // Inputs are resolved on the iteration's ROW and the driving item is
      // applied through the handle its list is wired to — see fan-out-inputs.ts.
      // `i` stays the iteration's identity (resume, idempotency, result slot).
      const inputs = resolveFanOutIterationInputs(node, plan, i, edges, nodeStates, allNodes, triggerData)

      // For provider-fanout iterations, swap data.provider for this run only.
      const providerOverride = decodeProviderItem(item)
      const iterationNode: SimpleNode = providerOverride
        ? { ...node, data: { ...(node.data ?? {}), provider: providerOverride } }
        : node

      const runItem = () => executeNode(
        iterationNode,
        inputs,
        edges,
        allNodes,
        nodeStates,
        ctx,
        i,
        // The list row only — never the iteration number: a Repeat xN copy of
        // a run nothing list-drives has no row (its inputs above
        // have none either), and the render's clip key must not index the plan by it.
        plan.rows[i],
      )
      // An item that waited for a shared slot re-checks the fan-out's
      // fail-fast and a Stop before it starts, as the check above does.
      result = runSlots
        ? await runSlots.run(() => failFastInSlot(cancelRef, !triesEvery, ctx, "Cancelled", runItem))
        : await runItem()
    }

    const resultValue = fanOutIterationValue(result.output, node.type)

    iterationCompleted++
    nodeStates[node.id].iterationCompleted = iterationCompleted

    onIterationComplete?.(i)
    emitExecutionEvent({
      type: "node:updated",
      executionId,
      nodeStates: { ...nodeStates },
      nodeId: node.id,
    })

    return { index: i, result, resultValue }
  })

  // Fail-fast unless this node tries every item (a Clip Pack's clips).
  const settled = await settledWithLimit(tasks, maxConcurrency ?? MAX_CONCURRENT_NODES_CEILING, cancelRef, !triesEvery)

  // Assemble per-iteration results + apply failure propagation. Throws the
  // first genuine failure when NOTHING succeeded (so the orchestrator marks
  // this node failed and the run fail-fasts) instead of the old behavior of
  // always returning success with empty/partial output. See assembleFanOutResult.
  const assembly = assembleFanOutResult(settled, items.length, node.type, rowSent, plan.rows)
  // Report tolerated (non-fatal) iteration failures. assembleFanOutResult throws
  // when NOTHING succeeded, so reaching here means succeededCount >= 1 and the
  // fan-out NODE is marked completed. These failures count toward completed_nodes
  // (done), NOT failed_nodes — incrementing failedCount would trip the level
  // fail-fast at the call site and turn a partial success into a hard failure.
  const toleratedFailures = items.length - assembly.succeededCount
  if (toleratedFailures > 0) onToleratedFailures?.(toleratedFailures)
  if (assembly.genuineFailure !== undefined) {
    console.warn(
      `[orchestrator] Fan-out node ${node.id} (${node.type}): ` +
      `${assembly.succeededCount}/${items.length} iterations succeeded; continuing with partial results.`,
    )
  }

  return {
    output: assembly.output,
    jobId: assembly.jobId,
    jobIds: assembly.jobIds,
    usageLogId: assembly.usageLogId,
    creditsUsed: assembly.creditsUsed,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function failExecution(
  executionId: string,
  errorMessage: string,
  nodeStates?: Record<string, NodeExecutionState>,
  completedNodes?: number,
  failedNodes?: number,
  totalCredits?: number,
): Promise<void> {
  const updates: Record<string, unknown> = {
    status: "failed",
    error_message: errorMessage,
    completed_at: new Date().toISOString(),
  }
  if (nodeStates) updates.node_states = nodeStates
  if (completedNodes !== undefined) updates.completed_nodes = completedNodes
  if (failedNodes !== undefined) updates.failed_nodes = failedNodes
  if (totalCredits !== undefined) updates.total_credits_used = totalCredits

  // Use the retry-aware helper so a transient DB error doesn't strand the
  // row in "running" with no terminal status — the prior fire-and-forget
  // UPDATE silently swallowed errors. cancelledRace is fine to ignore
  // here (the cancellation stands; we don't want to fail-overwrite it).
  try {
    await updateExecutionWithRetry(executionId, updates)
  } catch (err) {
    // Final terminal write failed even after retries. Log loudly so the
    // workflow_executions reconciler (added in this PR) can sweep it up
    // on the next 5-min tick. Do NOT re-throw — failExecution is itself
    // the failure-handling path and we don't want to recursively fail.
    const detail = err instanceof Error ? err.message : String(err)
    console.error(
      `[orchestrator] failExecution: persistent write failure for ${executionId} (${detail}). Row will be reconciled by cron.`,
    )
  }

  emitExecutionEvent({
    type: "execution:failed",
    executionId,
    nodeStates: nodeStates ? { ...nodeStates } : {},
    completedNodes,
    failedNodes,
    totalCreditsUsed: totalCredits,
    errorMessage,
  })
}

async function updateExecution(
  executionId: string,
  updates: Record<string, unknown>,
): Promise<void> {
  // Delegate to the retry-aware helper. Terminal writes (status=completed/
  // failed) retry 3× with exponential backoff and THROW on persistent
  // failure — that's the load-bearing fix for the "stuck at 100%" bug,
  // where the prior fire-and-forget UPDATE silently swallowed transient
  // DB errors and left the row in "running" forever.
  //
  // Per-level (non-terminal) writes don't retry: the next level's write
  // will catch up, so wasting cycles on transient retries here is
  // pointless. We log the error so it's visible in Railway logs.
  //
  // The .neq("status", "cancelled") guard for terminal writes is inside
  // updateExecutionWithRetry — it returns { ok: false, cancelledRace: true }
  // when the row was concurrently cancelled, which we just respect (no
  // throw) since the cancellation is the correct outcome.
  try {
    const result = await updateExecutionWithRetry(executionId, updates)
    if (!result.ok && !result.cancelledRace) {
      console.error(
        `[orchestrator] non-terminal updateExecution failed for ${executionId} after ${result.attempts} attempts`,
      )
    }
  } catch (err) {
    // Terminal write exhausted all retries. Re-throw so the orchestrator's
    // outer try/catch flags the execution as failed AND BullMQ records the
    // job as failed. The stalled-job handler + cleanupStaleExecutions on
    // next restart will pick it back up.
    throw err
  }
}

function emitExecutionEvent(event: ExecutionEvent): void {
  try {
    executionEvents.emit(event.executionId, event)
  } catch {
    // Never let event emission break the orchestrator
  }
}

export async function checkExecutionControl(
  executionId: string,
): Promise<"running" | "cancelled" | "stopping" | "discarded"> {
  const { data } = await supabase
    .from("workflow_executions")
    .select("status")
    .eq("id", executionId)
    .single()

  if (data?.status === "cancelled") return "cancelled"
  if (data?.status === "stopping") return "stopping"
  if (data?.status === "discarded") return "discarded"
  return "running"
}
