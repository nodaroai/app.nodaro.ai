// @registry-enumerates the budgeted job types (BUDGETED_JOB_NAMES) carry every node unit whose job declares a budget (budget.ts)
/**
 * An EXECUTION's budget excess, read from the database — for the clocks that
 * wait on an execution from outside its orchestrator (podcast Track 0.11).
 *
 * The orchestrator keeps the exact figure in memory (`OrchestratorContext.
 * budgetExcessMs`, grown at each budgeted dispatch — `lib/job-budget.ts`). Three
 * clocks cannot see that memory and must reach the same number another way:
 *   - the stale-execution sweeps (boot + 90-s cron), which abandon a `running`
 *     row after `STALE_EXECUTION_THRESHOLD_MS`;
 *   - the component route's background wait on its inner execution
 *     (`routes/component-execute.ts`);
 *   - a parent DAG's component node waiting on the wrapper job
 *     (`node-executor.ts :: executeComponentNode`).
 *
 * The figure is rebuilt from rows every deployment writes to the same
 * database, through the SAME per-job budget function the orchestrator used
 * (`declaredJobBudgetMs` over `jobs.job_type` + `jobs.input_data` — the
 * dispatched payload, spread), so the two cannot disagree about a job:
 *   Σ excess over the execution's budgeted child jobs (`workflow_execution_id`
 *     — inline sub-workflow nodes and fan-out iterations carry it too), plus
 *   Σ the routed wait's excess over its routed video runs (lib/routed-wait.ts:
 *     a run whose task outlives the usual recovery is waited on, not ended), plus
 *   Σ excess of each component node's INNER execution (its wrapper job is
 *     named in `node_states`; the inner execution id rides the wrapper's
 *     `input_data._executionId`), recursively to the component depth limit.
 * A sum over every row ever dispatched for the run (superseded attempts
 * included) is an upper bound — the safe side for a clock that decides
 * whether a run is dead.
 *
 * Read LAZILY — only once the clock's base limit is spent — so a run with
 * nothing budgeted never pays for the lookup and times out exactly as before.
 *
 * STATED RESIDUAL: a component node INSIDE an inline sub-workflow is invisible
 * here (its wrapper job is linked to no execution column and to no top-level
 * node state). The orchestrator's own cap still counts it (in memory); only an
 * outside reader waiting on that execution does not.
 */
import { supabase } from "./supabase.js"
import { BUDGETED_JOB_NAMES, budgetExcessMs, declaredJobBudgetMs } from "./job-budget.js"
import { WRAPPER_JOB_PROVIDERS } from "./wrapper-providers.js"
import { jobIdsOf, type NodeStateJobRefs } from "./node-state-job-ids.js"
import { ALTERNATE_ROUTE_PROVIDER_KIND } from "./alternate-route-request.js"
import { ROUTED_WAIT_BUDGET_MS, ROUTED_WAIT_COLUMNS, ROUTED_WAIT_JOB_TYPES, waitsOnRoute, type RoutedWaitRow } from "./routed-wait.js"

/** Same limit as component nesting (`executeComponentNode`: depth ≥ 5 refused). */
const MAX_COMPONENT_DEPTH = 5

/**
 * Σ budget excess (ms) of `executionId`: its own budgeted jobs plus its
 * component nodes' inner executions. Best-effort: a failed read counts as 0
 * for that part, which leaves the caller on its default (today's) limit.
 * `nodeStates` skips the row read when the caller already holds them.
 *
 * Everything read is `ownerId`'s — the execution, its jobs, its component
 * wrappers and their inner runs (decided 2026-10-06; migration 474). A job
 * row naming the execution, a job id in its node states and a wrapper's
 * `_executionId` are pointers, not proof, and another user's rows must not
 * stretch this run's clock.
 */
export async function executionBudgetExcessMs(
  executionId: string,
  ownerId: string,
  nodeStates?: Record<string, unknown> | null,
  depth = 0,
  visited: Set<string> = new Set(),
): Promise<number> {
  if (!executionId || visited.has(executionId) || depth > MAX_COMPONENT_DEPTH) return 0
  visited.add(executionId)
  let total = 0

  try {
    const { data: jobs } = await supabase
      .from("jobs")
      .select("job_type, input_data")
      .eq("workflow_execution_id", executionId)
      .eq("user_id", ownerId)
      .in("job_type", [...BUDGETED_JOB_NAMES])
    for (const row of (jobs ?? []) as Array<{ job_type?: unknown; input_data?: unknown }>) {
      if (typeof row.job_type !== "string") continue
      total += budgetExcessMs(declaredJobBudgetMs(row.job_type, row.input_data))
    }
  } catch {
    /* best-effort — see the doc */
  }

  // Routed video runs of the execution (lib/routed-wait.ts): each may be waited
  // on up to its routed wait, which the node's poll grows its clocks to.
  try {
    const { data: routed } = await supabase
      .from("jobs")
      .select(ROUTED_WAIT_COLUMNS)
      .eq("workflow_execution_id", executionId)
      .eq("user_id", ownerId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .in("job_type", [...ROUTED_WAIT_JOB_TYPES])
    for (const row of (routed ?? []) as RoutedWaitRow[]) {
      if (waitsOnRoute(row)) total += budgetExcessMs(ROUTED_WAIT_BUDGET_MS)
    }
  } catch {
    /* best-effort — see the doc */
  }

  try {
    let states = nodeStates
    if (states === undefined) {
      const { data: exec } = await supabase
        .from("workflow_executions")
        .select("node_states")
        .eq("id", executionId)
        .eq("user_id", ownerId)
        .maybeSingle()
      states = (exec?.node_states as Record<string, unknown> | null | undefined) ?? null
    }
    const ids = jobIdsOf(states)
    if (ids.length > 0) {
      const { data: wrappers } = await supabase
        .from("jobs")
        .select("input_data")
        .in("id", ids)
        .in("provider", [...WRAPPER_JOB_PROVIDERS])
        .eq("user_id", ownerId)
      for (const w of (wrappers ?? []) as Array<{ input_data?: Record<string, unknown> | null }>) {
        const inner = w.input_data?._executionId
        if (typeof inner === "string") total += await executionBudgetExcessMs(inner, ownerId, undefined, depth + 1, visited)
      }
    }
  } catch {
    /* best-effort — see the doc */
  }

  return total
}

/** Execution statuses in which the orchestrator may still dispatch a job. */
const DISPATCHING_EXECUTION_STATUSES: ReadonlySet<string> = new Set(["pending", "running"])
/** Node statuses after which a node dispatches nothing more. */
const SETTLED_NODE_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "skipped"])
const BUDGETED_NODE_TYPES: ReadonlySet<string> = new Set(BUDGETED_JOB_NAMES)

interface NodeStateRow extends NodeStateJobRefs {
  status?: unknown
  nodeType?: unknown
}

/**
 * Whether `executionId` may STILL dispatch a budgeted job — a node whose type
 * declares a budget (`BUDGETED_JOB_NAMES`; every name is also its node type)
 * that has not settled, in an execution that is still `pending`/`running`, or
 * the same inside an unsettled component node's inner execution, recursively.
 *
 * WHY. `executionBudgetExcessMs` sees a long render only once its job row
 * carries the EDL — after dispatch. A clock that asks BEFORE that (the editor's
 * component wait, at its 30-minute mark, while the run is still transcribing)
 * would read "nothing budgeted" and give up on a run the server keeps waiting
 * on. This is the other half of the answer: "not dispatched YET".
 *
 * Read from `node_states`, which the orchestrator initialises with every
 * executable node's `nodeType` when the run starts. Unknown is answered `true`
 * — the upper bound, the safe side for a clock deciding whether to abandon a
 * run: an execution the orchestrator has not picked up yet (`pending`, no node
 * states), and a failed read. `true` only ever lets a client wait up to the
 * server's own base wait, never past it.
 *
 * STATED RESIDUALS (answered `false`): a component node that has not dispatched
 * its wrapper yet (its inner run does not exist, and its app is not resolved
 * here), and a budgeted node inside an inline sub-workflow (not a top-level
 * node state).
 *
 * Like `executionBudgetExcessMs`, it reads only `ownerId`'s rows: another
 * user's execution answers as missing (`false`).
 */
export async function executionMayDispatchBudgetedJob(
  executionId: string,
  ownerId: string,
  depth = 0,
  visited: Set<string> = new Set(),
): Promise<boolean> {
  if (!executionId || visited.has(executionId) || depth > MAX_COMPONENT_DEPTH) return false
  visited.add(executionId)
  try {
    const { data: exec, error } = await supabase
      .from("workflow_executions")
      .select("status, node_states")
      .eq("id", executionId)
      .eq("user_id", ownerId)
      .maybeSingle()
    if (error) return true
    if (!exec) return false
    if (!DISPATCHING_EXECUTION_STATUSES.has(exec.status as string)) return false
    const states = exec.node_states as Record<string, NodeStateRow | null> | null | undefined
    // Not picked up yet: the node states (and so the node types) are unknown.
    if (exec.status === "pending" || !states) return true

    const unsettled: Record<string, NodeStateRow> = {}
    for (const [id, st] of Object.entries(states)) {
      if (!st || SETTLED_NODE_STATUSES.has(st.status as string)) continue
      if (typeof st.nodeType === "string" && BUDGETED_NODE_TYPES.has(st.nodeType)) return true
      unsettled[id] = st
    }

    const ids = jobIdsOf(unsettled)
    if (ids.length === 0) return false
    const { data: wrappers, error: wrapErr } = await supabase
      .from("jobs")
      .select("input_data")
      .in("id", ids)
      .in("provider", [...WRAPPER_JOB_PROVIDERS])
      .eq("user_id", ownerId)
    if (wrapErr) return true
    for (const w of (wrappers ?? []) as Array<{ input_data?: Record<string, unknown> | null }>) {
      const inner = w.input_data?._executionId
      if (typeof inner === "string" && (await executionMayDispatchBudgetedJob(inner, ownerId, depth + 1, visited))) return true
    }
    return false
  } catch {
    return true
  }
}

/**
 * A wait whose limit is `baseMs` plus a budget excess looked up ONLY once the
 * limit is reached — and again each time the grown limit is reached, since an
 * execution's excess only grows as it dispatches long renders. `reached` is
 * `elapsed >= limit`, the exit condition of the `while (elapsed < LIMIT)` loops
 * it replaces, so with nothing budgeted it reports exactly when they exited.
 * A failed lookup keeps the excess already known.
 *
 * `readQueuedMs` (concurrency lanes, decided 2026-10-30: nothing fails for
 * waiting) grows the limit, the same lazy way, by the time the awaited run has
 * spent waiting for slots (`lib/concurrency-lanes/execution-wait.ts ::
 * executionQueuedMs`). Kept apart from the excess: `excessMs` is what a caller
 * adds to a run's BUDGET (`addBudgetExcess`), `queuedMs` what it adds to the
 * run's queued time. Omitted, or a run that never waited: the limit is exactly
 * what it was.
 */
export class BudgetedDeadline {
  private excess = 0
  private queued = 0

  constructor(
    private readonly baseMs: number,
    private readonly readExcessMs: () => Promise<number>,
    private readonly readQueuedMs?: () => Promise<number>,
  ) {}

  /** The current limit: base + the largest excess and queued time seen so far. */
  get limitMs(): number {
    return this.baseMs + this.excess + this.queued
  }

  /** The largest excess seen so far (0 until a lookup found one). */
  get excessMs(): number {
    return this.excess
  }

  /** The largest queued time seen so far (0 until a lookup found one). */
  get queuedMs(): number {
    return this.queued
  }

  async reached(elapsedMs: number): Promise<boolean> {
    if (elapsedMs < this.limitMs) return false
    await this.refresh()
    await this.refreshQueued()
    return elapsedMs >= this.limitMs
  }

  /** Look the excess up now (never shrinks). */
  async refresh(): Promise<number> {
    try {
      const fresh = await this.readExcessMs()
      if (Number.isFinite(fresh) && fresh > this.excess) this.excess = fresh
    } catch {
      /* keep what is known */
    }
    return this.excess
  }

  /** Look the queued time up now (never shrinks); 0 without a reader. */
  async refreshQueued(): Promise<number> {
    if (!this.readQueuedMs) return this.queued
    try {
      const fresh = await this.readQueuedMs()
      if (Number.isFinite(fresh) && fresh > this.queued) this.queued = fresh
    } catch {
      /* keep what is known */
    }
    return this.queued
  }
}
