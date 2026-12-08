import type { NodaroClientCore } from "../core.js"
import type { ExecutionOutcome, NodeExecutionStateWire } from "@nodaro/shared/workflow"
import type { JobQueueInfo } from "./jobs.js"

export type ExecutionStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "stopping"
  | "timed_out"
  | "discarded"

export type ExecutionTriggerType =
  | "manual"
  | "webhook"
  | "schedule"
  | "app_run"
  | "single-node"
  | "telegram"
  | "telegram_account"
  | "api"
  | "mcp"

/**
 * Per-node state inside an execution's `nodeStates` map. Keys are node IDs.
 *
 * Extends the published wire contract in `@nodaro/shared`, which is what the
 * orchestrator writes and the editor reads — so a field added there reaches
 * SDK consumers as a typed field rather than through the index signature. The
 * synthetic single-node-job shape from `routes/workflow-execution.ts` fits the
 * same contract.
 */
export interface NodeExecutionState extends NodeExecutionStateWire {
  [key: string]: unknown
}

export type { NodeExecutionStatus, NodeSkipReason, ExecutionOutcome } from "@nodaro/shared/workflow"
export { OUTPUT_BEARING_NODE_STATUSES, nodeStateMayCarryOutput, executionOutcome, countEmptyInputSkips } from "@nodaro/shared/workflow"

/**
 * Workflow execution record. Returned by `get()` and `cancel()` (the cancel
 * endpoint returns `{ success: true }`, not the execution itself).
 */
export interface WorkflowExecution {
  id: string
  /**
   * `"execution"` for an orchestrator run; `"job"` for a single-node job the
   * list shows beside the runs (its `triggerType` is the lane that started it,
   * `"mcp"` for an MCP client's one-node job). Absent on an older server.
   */
  kind?: "execution" | "job"
  workflowId: string | null
  userId: string
  status: ExecutionStatus
  /**
   * How a `completed` run ended: `"nothing_new"` when at least one node was
   * skipped for want of input (its `nodeStates` entry carries
   * `skipReason: "empty_input"` — a feed that found no new posts, a writer with
   * nothing to write), `"succeeded"` otherwise. Absent until the run completes
   * and on an older server. Derived by `executionOutcome()` (exported).
   */
  outcome?: ExecutionOutcome
  triggerType: ExecutionTriggerType
  triggerData?: unknown
  nodeStates: Record<string, NodeExecutionState>
  /**
   * What a continue-from-failed of this run (`continueMode: "from-failed"`)
   * sent no `nodeIds` considers, besides every node the run left failed or
   * held back: the nodes the first run of its chain was started on (`nodeIds`
   * on `/run` — Run selected, an API subset, a Render final). `null`: every
   * node — a run of every node, one started before the nodes were recorded,
   * or one a trigger started. Absent on an older server (= every node).
   */
  nodeScope?: string[] | null
  totalNodes: number
  completedNodes: number
  failedNodes: number
  totalCreditsUsed: number
  errorMessage: string | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  /**
   * Where the run stands in line while it waits for its turn (a free run
   * slot); its `status` stays `pending` meanwhile. Present on `get()` only
   * while it waits — a single-node job read here carries it while the job is
   * `queued`. See {@link JobQueueInfo}.
   */
  queue?: JobQueueInfo
}

/** Summary returned by `listForWorkflow()`. Excludes per-row `triggerData`/`updatedAt`. */
export interface WorkflowExecutionSummary {
  id: string
  /** See {@link WorkflowExecution.kind}. */
  kind?: "execution" | "job"
  status: ExecutionStatus
  /** See {@link WorkflowExecution.outcome}. */
  outcome?: ExecutionOutcome
  triggerType: ExecutionTriggerType
  nodeStates: Record<string, NodeExecutionState>
  totalNodes: number
  completedNodes: number
  failedNodes: number
  totalCreditsUsed: number
  errorMessage: string | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

export interface ListExecutionsForWorkflowParams {
  limit?: number
  cursor?: string
  /** Comma-separated list of statuses, e.g. "pending,running". */
  status?: string
  /** "editor" excludes app_run / component / webhook / schedule executions. */
  source?: "editor" | "all"
}

export interface ListExecutionsPage<T> {
  data: T[]
  nextCursor?: string
}

export interface CancelExecutionParams {
  /**
   * "after_current" sets the execution to "stopping" (let in-flight nodes
   * finish, then stop). "discard" detaches the run: its running jobs finish
   * into My Library and are charged. Default behavior cancels immediately:
   * every job not yet sent to its model is cancelled and refunded, and a job
   * already sent finishes into My Library and is charged.
   */
  mode?: "after_current" | "discard"
}

export class ExecutionsResource {
  constructor(private client: NodaroClientCore) {}

  /** Get an execution by ID. Falls back to standalone single-node jobs server-side. */
  get(id: string): Promise<{ data: WorkflowExecution }> {
    return this.client.request(
      "GET",
      `/v1/workflow-executions/${encodeURIComponent(id)}`,
    )
  }

  /** List executions for a workflow. Merges workflow_executions + standalone single-node jobs. */
  listForWorkflow(
    workflowId: string,
    params: ListExecutionsForWorkflowParams = {},
  ): Promise<ListExecutionsPage<WorkflowExecutionSummary>> {
    return this.client.request(
      "GET",
      `/v1/workflows/${encodeURIComponent(workflowId)}/executions`,
      {
        query: {
          limit: params.limit,
          cursor: params.cursor,
          status: params.status,
          source: params.source,
        },
      },
    )
  }

  /**
   * Cancel an execution. Returns `{ success: true }`. A job already sent to
   * its model is never refunded, whatever the mode: it finishes into My Library
   * and is charged.
   */
  cancel(id: string, params: CancelExecutionParams = {}): Promise<{ success: true }> {
    return this.client.request(
      "POST",
      `/v1/workflow-executions/${encodeURIComponent(id)}/cancel`,
      { body: params },
    )
  }
}
