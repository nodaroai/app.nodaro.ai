import { supabase } from "../supabase.js"
import { STORED_COPY, jobsFailureTextFor } from "../provider-words-readers.js"
import type { NodeExecutionState } from "../../services/workflow-engine/types.js"
import { retainedOutputOfFailedJob } from "../../services/workflow-engine/failed-node-output.js"
import { UGC_STEP_JOB_TYPES } from "../../services/workflow-engine/ugc-sync-nodes.js"
import { SUB_WORKFLOW_SCOPE_FIELD, isSubWorkflowScope } from "../../services/workflow-engine/adopted-jobs.js"

/**
 * Reconcile a workflow_executions.node_states map against the actual `jobs`
 * table. The orchestrator process may die AFTER a child job reaches a
 * terminal state but BEFORE persisting the matching node_state update.
 * Without reconciliation, the workflow row sits at status='running'
 * indefinitely with stale "running"/"pending" entries in node_states.
 *
 * Shared by:
 *   - boot-time `cleanupStaleExecutions` in `orchestrator-worker.ts`
 *   - periodic `reconcileWorkflowExecutionsCron()` in `workflow-executions-cron.ts`
 *
 * Returns the reconciled states + a `changed` flag so the caller can decide
 * whether to persist the new map.
 *
 * Recovery paths:
 *  1. `node_states[X].jobId` → `jobs.id` lookup. Fast path; only works when
 *     the orchestrator persisted the jobId before dying.
 *  2. `executionId` → `jobs.workflow_execution_id` scan, mapping back via
 *     `jobs.input_data.node_id`. Catches the race where the orchestrator
 *     inserted the job row but died before `onJobCreated` flushed its
 *     `updateExecution()` (fire-and-forget). Without this fallback, the
 *     reconciler can't recover crashes between `INSERT INTO jobs` and the
 *     matching `UPDATE workflow_executions` — the cron eventually marks
 *     the row "orphaned" even though the child job finished successfully.
 *
 * Multi-job-per-node determinism: a single node can legitimately have many
 * jobs (fan-out / list-iteration / retries). We aggregate per-node first,
 * then apply ONE terminal status using a precedence (failed > cancelled >
 * completed) so the final state doesn't depend on Supabase's row order.
 *
 * User-cancellation preservation: jobs with status='cancelled' are mapped to
 * NodeExecutionStatus 'skipped' (not 'failed'), so when the orchestrator
 * dies after marking child jobs cancelled but before writing
 * execution.status='cancelled', the cron won't surface that as a "failed"
 * execution — the caller's allCompleted check treats 'skipped' as benign.
 *
 * Only touches node_states entries whose current status is "running" or
 * "pending". Leaves everything else alone — no false positives on
 * actively-processing jobs.
 *
 * Both paths read only the execution owner's jobs (`ownerId`, decided
 * 2026-10-06; migration 474). A job id in node_states and a job row naming the
 * execution are pointers, not proof: what this function reads becomes the
 * node's status and output, which the owner then sees.
 */
export async function reconcileNodeStatesFromJobs(
  states: Record<string, NodeExecutionState>,
  executionId: string,
  ownerId: string,
): Promise<{ next: Record<string, NodeExecutionState>; changed: boolean }> {
  const stillActive = new Set<string>()
  const jobIdToNodeId = new Map<string, string>()
  for (const [nodeId, st] of Object.entries(states)) {
    if (st?.status !== "running" && st?.status !== "pending") continue
    // A node whose jobs are the steps of one node (UGC Creator, UGC Cards) is never settled by
    // one of them: left running, it runs again and each child is handed back by its key.
    if (typeof st.nodeType === "string" && UGC_STEP_JOB_TYPES.has(st.nodeType)) continue
    stillActive.add(nodeId)
    if (typeof st.jobId === "string" && st.jobId) jobIdToNodeId.set(st.jobId, nodeId)
    if (Array.isArray(st.jobIds)) {
      for (const jid of st.jobIds) {
        if (typeof jid === "string" && jid) jobIdToNodeId.set(jid, nodeId)
      }
    }
  }
  if (stillActive.size === 0) return { next: states, changed: false }

  // Shallow-copy state map + entries so we don't mutate the caller's input.
  const next: Record<string, NodeExecutionState> = {}
  for (const [nodeId, st] of Object.entries(states)) {
    next[nodeId] = { ...st }
  }
  let changed = false

  // Aggregate per-node terminal evidence across BOTH paths so we apply ONE
  // deterministic transition per node. Without this, two jobs that map to
  // the same node (Path-1 jobIds[] OR Path-2 multi-row) could ping-pong the
  // status based on Supabase row order.
  type Agg = {
    completed?: { jobId: string }
    cancelled?: { jobId: string; error?: string }
    /** `outputData` is the failed row's `jobs.output_data`: a refused run can
     *  RETAIN what it produced, and this lane rebuilds a node state from
     *  scratch after a crash, so anything not carried here is lost for good. */
    failed?: { jobId: string; error?: string; outputData?: unknown }
  }
  const agg = new Map<string, Agg>()
  const recordJob = (
    nodeId: string,
    jobId: string,
    jobStatus: string,
    errorMessage: unknown,
    outputData?: unknown,
  ): void => {
    let a = agg.get(nodeId)
    if (!a) {
      a = {}
      agg.set(nodeId, a)
    }
    if (jobStatus === "completed") {
      a.completed ??= { jobId }
    } else if (jobStatus === "failed") {
      const err = typeof errorMessage === "string" && errorMessage ? errorMessage : undefined
      a.failed ??= { jobId, error: err, outputData }
    } else if (jobStatus === "cancelled") {
      const err = typeof errorMessage === "string" && errorMessage ? errorMessage : "Job cancelled"
      a.cancelled ??= { jobId, error: err }
    }
    // pending / processing → not terminal; ignore.
  }

  // Path 1: jobId-keyed lookup (fast path when node_states.jobId is present).
  if (jobIdToNodeId.size > 0) {
    const jobIds = Array.from(jobIdToNodeId.keys())
    const { data: jobs } = await supabase
      .from("jobs")
      .select("id, status, error_message, output_data")
      .in("id", jobIds)
      .eq("user_id", ownerId)
    if (jobs) {
      // The states are a stored copy everyone who reads the run sees: each failed job's failure
      // text goes on as a reader who is not an admin reads it, decided now (one read for them all).
      for (const job of await jobsFailureTextFor(jobs, STORED_COPY)) {
        const nodeId = jobIdToNodeId.get(job.id as string)
        if (!nodeId) continue
        recordJob(nodeId, job.id as string, job.status as string, job.error_message, job.output_data)
      }
    }
  }

  // Path 2: execution-scoped scan via input_data.node_id. Picks up jobs the
  // orchestrator never managed to wire into node_states.jobId (crash between
  // INSERT and the fire-and-forget updateExecution). Project only the
  // node_id we actually need from input_data to avoid pulling multi-KB
  // payloads across the wire.
  //
  // `output_data` is the ONE payload column pulled deliberately, because a
  // FAILED row may carry what its run retained and only the failed transition
  // below reads it. It arrives for every terminal row of the execution, not
  // just the failed ones — there is no per-row column projection — so a stuck
  // execution full of completed scene jobs costs their plans on the wire. The
  // trade is bounded and one-directional: this query runs ONLY while some node
  // is still pending/running (the `stillActive` early return above), i.e. on a
  // crashed or wedged execution, and the alternative is a second round trip for
  // the failed ids with its own failure mode on the recovery path.
  if (executionId) {
    const { data: scopedJobs } = await supabase
      .from("jobs")
      .select(`id, status, error_message, output_data, node_id:input_data->>node_id, sub_workflow_scope:input_data->${SUB_WORKFLOW_SCOPE_FIELD}`)
      .eq("workflow_execution_id", executionId)
      .eq("user_id", ownerId)
      .in("status", ["completed", "failed", "cancelled"])
    if (scopedJobs && scopedJobs.length > 0) {
      // As above: the failure text as a reader who is not an admin reads it (one read for them all).
      for (const job of await jobsFailureTextFor(scopedJobs, STORED_COPY)) {
        const nodeId = typeof (job as Record<string, unknown>).node_id === "string"
          ? ((job as Record<string, unknown>).node_id as string)
          : null
        if (!nodeId) continue
        // A job a node INSIDE a sub-workflow made names that inner node, whose
        // id can equal a top-level node's (decided 2026-12-09): it is never
        // read into the top-level node. A row stamped with the empty path is a
        // top-level node's; a row with no stamp is read as before.
        const scope = (job as Record<string, unknown>).sub_workflow_scope
        if (isSubWorkflowScope(scope)) continue
        if (!stillActive.has(nodeId)) continue
        recordJob(
          nodeId,
          job.id as string,
          job.status as string,
          job.error_message,
          (job as Record<string, unknown>).output_data,
        )
      }
    }
  }

  // Apply the aggregated transitions. Precedence: failed > cancelled > completed.
  // Backfill jobId so downstream tools (e.g. reopenWorkflowExecutionIfSoleCause
  // in lib/job-finalize.ts) can trace the recovered node back to its job.
  for (const [nodeId, a] of agg) {
    const nodeSt = next[nodeId]
    if (!nodeSt) continue
    // Fan-out node (iterationTotal > 1) still running/pending = crashed
    // mid-fan-out. Its assembled `listResults` output is set ONLY after all
    // iterations settle, so it was never persisted on a crash. Marking it
    // "completed" from PARTIAL iteration jobs would drop the remaining items AND
    // let the workflow-executions cron flip the whole execution to "completed"
    // (silent data-loss). Leave it untouched so the orchestrator's BullMQ re-pick
    // re-runs + reassembles the fan-out. A genuinely-completed fan-out is status
    // "completed" → already excluded by the running/pending filter above. (The
    // remaining cost — re-charging iterations that committed before the crash,
    // whose credits can't be reclaimed — is a bounded residual, strictly better
    // than losing the user's output.)
    if ((nodeSt.iterationTotal ?? 0) > 1) continue
    if (a.failed) {
      if (nodeSt.status !== "failed") {
        nodeSt.status = "failed"
        if (a.failed.error) nodeSt.error = a.failed.error
        if (!nodeSt.jobId) nodeSt.jobId = a.failed.jobId
        // What the refused run RETAINED, carried the same way the live
        // orchestrator carries it (`retainedOutputOfRejection`). Without this
        // the two lanes disagree on the SAME job: a 3D-scene run refused while
        // the orchestrator was alive delivers its billed draft, and the exact
        // same run refused while it was down delivers a bare error.
        //
        // Scoped to the FAILED transition on purpose. The `completed` branch
        // below has never carried an output either — that is an older, wider
        // gap (a resumed completed node arrives with no result) whose fix would
        // change recovery for every node type, and it is not this change.
        const retained = retainedOutputOfFailedJob(a.failed.outputData, nodeSt.nodeType ?? "")
        if (retained && !nodeSt.output) nodeSt.output = retained
        changed = true
      }
    } else if (a.cancelled) {
      // Map cancelled child jobs to "skipped" — preserves user cancellation
      // semantics. `allCompleted` in the cron treats 'skipped' as benign,
      // so a deliberate cancel doesn't surface as "failed".
      // `NodeExecutionStatus` lacks a "cancelled" literal; "skipped" is the
      // closest existing terminal that doesn't imply user-visible failure.
      if (nodeSt.status !== "skipped" && nodeSt.status !== "completed") {
        nodeSt.status = "skipped"
        if (a.cancelled.error) nodeSt.error = a.cancelled.error
        if (!nodeSt.jobId) nodeSt.jobId = a.cancelled.jobId
        changed = true
      }
    } else if (a.completed) {
      if (nodeSt.status !== "completed") {
        nodeSt.status = "completed"
        if (!nodeSt.jobId) nodeSt.jobId = a.completed.jobId
        changed = true
      }
    }
  }

  return { next, changed }
}
