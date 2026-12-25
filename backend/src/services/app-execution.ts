/**
 * Core app execution logic — extracted from app-runner route so the backend
 * orchestrator can call it directly for component nodes without HTTP.
 */

import { supabase } from "../lib/supabase.js"
import { getRuntimeEnv } from "../lib/runtime-env.js"
import { orchestrationQueue } from "../lib/orchestration-queue.js"
import { enqueueRunOrThrow, UNQUEUED_EXECUTION_MESSAGE, UnqueuedRunError } from "../lib/enqueue-execution.js"
import { failWaitingExecutionDetailed } from "../lib/concurrency-lanes/run-failure.js"
import { payloadBillingContext, type BillingContext } from "../lib/billing-context.js"
import { billingPairColumns } from "../lib/insert-job.js"
import { findIdempotentRow, insertWithIdempotencyKey } from "../lib/idempotent-insert.js"
import { randomUUID } from "node:crypto"
import { appRunStamp, appRunStampOf } from "../lib/app-run-stamp.js"
import { serverTriggerData } from "../lib/server-started-runs.js"
import type { WorkflowExecutionJob } from "./workflow-engine/types.js"

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface ExecuteAppRunParams {
  /** published_apps row ID for the version being run */
  appVersionId: string
  /** The underlying workflow ID */
  workflowId: string
  /** User who is paying / running */
  userId: string
  /** published_apps.id used for the app_runs foreign key (same as appVersionId for current version) */
  appId: string
  /** Presentation-mode input overrides (nodeId -> partial data) */
  inputOverrides?: Record<string, Record<string, unknown>>
  /** Optional subset of node IDs to execute (route-scoped preset mode) */
  nodeIds?: string[]
  /** Current component nesting depth (limit 5) */
  componentDepth?: number
  /** Ancestor component IDs for cycle detection */
  executingComponentIds?: string[]
  /** Mark the created workflow_execution as a component inner execution */
  isComponentExecution?: boolean
  /**
   * The running execution whose component node started this run (the internal
   * lane's `PARENT_EXECUTION_HEADER`, lib/concurrency-lanes/parent-execution.ts):
   * carried onto the job, where it means "takes no run slot". Absent = top-level.
   */
  parentExecutionId?: string
  /** A component's inner run: the PARENT execution's answer to "does the
   *  preview stop rule apply?", carried onto the job verbatim (see
   *  `WorkflowExecutionJob.previewStopRule`). Absent = the rule's default. */
  previewStopRule?: boolean
  /** A component's inner run of a run kept to the cheap lanes (see
   *  `WorkflowExecutionJob.cheapLanesOnly`), carried onto the job verbatim. */
  cheapLanesOnly?: boolean
  /** Spend-surface flag captured at the originating route (D1 v2). */
  webFreeMode?: boolean
  /** How the run was started (`lib/import-via.ts`), carried onto the job: what its imports of links are held to. */
  importVia?: "session" | "api" | "app" | "mcp"
  /**
   * A person in the app runner can review a Preview render of this run (its
   * card carries Render final; lib/app-reviewer.ts). Absent = nobody: an SDK /
   * MCP / headless run, and always a component's inner run.
   */
  reviewerPresent?: boolean
  /**
   * The originating lane's resolved payer (P14), carried verbatim — this
   * function never resolves. A component inner execution inherits the
   * PARENT execution's context this way; absent means personal.
   */
  billingContext?: BillingContext
  /**
   * Client retry token (the `idempotency-key` header, ≥ MIN_IDEMPOTENCY_KEY_LENGTH,
   * already validated by the route). Dedups the execution row on
   * `(user_id, idempotency_key)` (migration 163): a retry of the same run
   * returns the existing execution + run and enqueues nothing. Absent → a
   * plain insert, exactly as before.
   */
  idempotencyKey?: string
}

export interface ExecuteAppRunResult {
  executionId: string
  appRunId: string
  /** True when `idempotencyKey` matched an existing execution — nothing new ran. */
  deduped: boolean
}

// ---------------------------------------------------------------------------
// A run already started under a request's Idempotency-Key
// ---------------------------------------------------------------------------

/** The columns that name the run an execution belongs to (a PostgREST select list, read by {@link appRunIdOf}). */
export const STARTED_RUN_COLUMNS = "id, trigger_type, trigger_data"

/** An execution row read with {@link STARTED_RUN_COLUMNS}. */
export interface StartedExecution {
  readonly id: string
  readonly trigger_type?: unknown
  readonly trigger_data?: unknown
}

/**
 * The app run an execution was started for, or null when it was started for
 * none. Its stamp says (`lib/app-run-stamp.ts`), written with the execution: a
 * repeat that arrives before the first request has written its run row reads it
 * too, and a re-run that has moved the row on to a later execution changes
 * nothing. An execution from before the stamp is found through its run's row.
 * Throws when that row cannot be read.
 */
export async function appRunIdOf(execution: StartedExecution, userId: string): Promise<string | null> {
  const stamped = appRunStampOf(serverTriggerData(execution))
  if (stamped) return stamped
  const { data, error } = await supabase
    .from("app_runs")
    .select("id")
    .eq("execution_id", execution.id)
    .eq("runner_id", userId)
    .maybeSingle()
  if (error) throw new Error(`could not read the app run of execution ${execution.id}: ${error.message}`, { cause: error })
  return (data as { id: string } | null)?.id ?? null
}

/**
 * The app run this user already started under an Idempotency-Key (null when
 * there is none): what a repeat of its request is answered with, before a
 * check the run itself has changed the answer of (the app's daily limit, the
 * runner's balance). A read, so racy on its own: {@link executeAppRun}'s keyed
 * insert stays the race-proof backstop. Throws on a read error.
 */
export async function findStartedAppRun(userId: string, idempotencyKey: string): Promise<{ executionId: string; appRunId: string } | null> {
  const execution = await findIdempotentRow<StartedExecution>("workflow_executions", userId, idempotencyKey, STARTED_RUN_COLUMNS)
  if (!execution) return null
  const appRunId = await appRunIdOf(execution, userId)
  return appRunId ? { executionId: execution.id, appRunId } : null
}

// ---------------------------------------------------------------------------
// Core function
// ---------------------------------------------------------------------------

/**
 * An app run whose execution the queue refused and failed: the run row, written
 * `running` before the add, says `failed` (a runner's list and a single run's
 * status read it). Best effort: the execution already shows the failure
 * wherever it is joined, and nothing here may replace the caller's error.
 * Never throws.
 */
async function failAppRunRow(appRunId: string, runnerId: string): Promise<void> {
  try {
    const { error } = await supabase.from("app_runs").update({ status: "failed" }).eq("id", appRunId).eq("runner_id", runnerId)
    if (error) console.warn(`[app-execution] app run ${appRunId} not marked failed after its run was refused: ${error.message}`)
  } catch (err) {
    console.warn(`[app-execution] app run ${appRunId} not marked failed after its run was refused: ${(err as Error).message}`)
  }
}

/**
 * An execution whose app run row could not be written: nothing is queued for
 * it, so it is failed from `pending` at once and gives its Idempotency-Key
 * back. Left as it was, a retry under the same key would be answered with a run
 * that never runs. Best effort (the never-started execution sweep fails it
 * otherwise): nothing here may replace the caller's error. Never throws.
 */
export async function failUnstartedExecution(executionId: string): Promise<void> {
  try {
    await failWaitingExecutionDetailed(executionId, UNQUEUED_EXECUTION_MESSAGE, { idempotency_key: null })
  } catch (err) {
    console.warn(`[app-execution] execution ${executionId} not marked failed after its app run could not be written: ${(err as Error).message}`)
  }
}

/**
 * Create a workflow_execution + app_run and enqueue the orchestration job.
 *
 * Credit / eligibility checks are NOT included here — callers must verify
 * eligibility before invoking this function.
 *
 * Throws a plain Error when a row cannot be created (nothing was queued), and
 * an `UnqueuedRunError` (lib/enqueue-execution.ts) when the queue refused the
 * run: its `outcome` says whether the run is known not to run.
 */
export async function executeAppRun(
  params: ExecuteAppRunParams,
): Promise<ExecuteAppRunResult> {
  const {
    appVersionId,
    workflowId,
    userId,
    appId,
    inputOverrides,
    nodeIds,
    componentDepth,
    executingComponentIds,
    webFreeMode,
    importVia,
    billingContext,
    isComponentExecution,
    parentExecutionId,
    previewStopRule,
    cheapLanesOnly,
    idempotencyKey,
    reviewerPresent,
  } = params

  // The run's id, picked now so the execution can be stamped with it
  // (`lib/app-run-stamp.ts`): a re-run moves `app_runs.execution_id` on, and
  // the stamp is how this execution is still found as the run's.
  const appRunId = randomUUID()

  // 1. Create workflow_execution record — through the idempotent insert
  //    (a plain INSERT when no key), so a client retry of the same run does
  //    not start and charge the work twice (audit 2026-09-06, D-2/A-15/B-3).
  let execution: StartedExecution
  let created: boolean
  try {
    const result = await insertWithIdempotencyKey<StartedExecution>(
      "workflow_executions",
      {
        workflow_id: workflowId,
        user_id: userId,
        status: "pending",
        trigger_type: "app_run",
        runtime_env: getRuntimeEnv(),
        trigger_data: appRunStamp(appRunId),
        ...(isComponentExecution ? { is_component_execution: true } : {}),
        // P14/W7: the carried payer's pair rides the row (personal adds nothing).
        ...billingPairColumns(billingContext),
      },
      idempotencyKey,
      STARTED_RUN_COLUMNS,
    )
    execution = result.row
    created = result.created
  } catch {
    throw new Error("Failed to create workflow execution")
  }

  if (!created) {
    // A retry: the run already exists for this execution — hand it back and
    // enqueue nothing (the first request did).
    const startedRunId = await appRunIdOf(execution, userId)
    if (!startedRunId) throw new Error("Failed to create app run")
    return { executionId: execution.id, appRunId: startedRunId, deduped: true }
  }

  // 2. Create app_runs record
  const { data: appRun, error: runError } = await supabase
    .from("app_runs")
    .insert({
      id: appRunId,
      app_id: appId,
      execution_id: execution.id,
      runner_id: userId,
      status: "running",
      input_values: inputOverrides ?? undefined,
    })
    .select("id")
    .single()

  if (runError || !appRun) {
    await failUnstartedExecution(execution.id)
    throw new Error("Failed to create app run")
  }

  // 3. Enqueue orchestration job
  const jobData: WorkflowExecutionJob = {
    executionId: execution.id,
    workflowId,
    userId,
    triggerType: "app_run",
    ...(importVia ? { importVia } : {}),
    inputOverrides,
    appVersionId,
    nodeIds,
    componentDepth,
    executingComponentIds,
    webFreeMode,
    billingContext: payloadBillingContext({ userId, billingContext }),
    // Only the app runner, never a component's inner run (a nested graph
    // has no Render final path).
    reviewerPresent: reviewerPresent === true && !isComponentExecution,
    ...(isComponentExecution ? { isComponentExecution: true } : {}),
    // Started by a node of a running run: no run slot of its own.
    ...(parentExecutionId ? { parentExecutionId } : {}),
    // A component's inner run inherits its parent's stop-rule answer.
    ...(previewStopRule !== undefined ? { previewStopRule } : {}),
    // …and its parent's cheap-lanes rule.
    ...(cheapLanesOnly === true ? { cheapLanesOnly: true } : {}),
  }

  // Never left `pending` with nothing queued, holding its Idempotency-Key:
  // failed from `pending` with its key released (a run that moved on is
  // running). The caller answers the error, told by its outcome whether the
  // run is known not to run ("failed") or may still run ("unsettled").
  try {
    await enqueueRunOrThrow(execution.id, userId, () =>
      orchestrationQueue.add("workflow-execution", jobData, {
        jobId: execution.id,
      }),
      // The caller follows an unsettled run by its app run.
      { appRunId: appRun.id },
    )
  } catch (err) {
    // A run known not to run leaves no `running` app run behind (an
    // "unsettled" one may be running: its row is left as it is).
    if (err instanceof UnqueuedRunError && err.outcome === "failed") await failAppRunRow(appRun.id, userId)
    throw err
  }

  return {
    executionId: execution.id,
    appRunId: appRun.id,
    deduped: false,
  }
}
