import { supabase } from "../supabase.js"
import { UNSENT_FILTER_COLUMNS, finishesWhenStopped, followedLane, withUnsentFilters, type StopRuleRow } from "../stop-rule.js"
import { videoRouteSchemaReady } from "../video-route-schema.js"
import { refundReservedCreditsForJob } from "../credits-job-lifecycle.js"
import { withdrawFromLane } from "../concurrency-lanes/withdraw.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "../job-status.js"
import { declaredJobBudgetMs } from "../job-budget.js"
import type { AdoptedChildJob } from "../../services/workflow-engine/types.js"
import { isLiveRenderRow, LIVE_PRE_TASK_STAMP_MS } from "./pre-task-liveness.js"
import { failDeadSend, isDeadSend, isSweptDeadSend, readSendRow, releaseSweptDeadSend, watchesDeadSend } from "./dead-send.js"
import { noteSlotWaitColumnError, withSlotWaitColumn } from "../jobs-slot-wait-column.js"
import { laneQueuedAtOf } from "../concurrency-lanes/execution-wait.js"
import { UGC_JOB_TYPES } from "../../services/workflow-engine/ugc-sync-nodes.js"
import { isExecutionRequestKey } from "../../services/workflow-engine/idempotency-key.js"
import { adoptionSlotOfJob, hasSubWorkflowScopeStamp, slotLabel } from "../../services/workflow-engine/adopted-jobs.js"

/** An in-flight child job a re-picked orchestrator should ADOPT (resume
 *  polling) instead of cancel+re-run: a provider job whose call already went
 *  out and was paid for (audit A2, and every started run the stop rule leaves
 *  to finish — decided 2026-12-09), a budgeted local render whose worker is
 *  still heartbeating (podcast Track 0.11 follow-up, product decision
 *  2026-09-24), a child still waiting for its slot, a metered call that may
 *  be in flight. */
export type AdoptableChildJob = AdoptedChildJob

export interface NeutralizeResult {
  cancelled: number
  /** The node's adoption slot (`adoptionSlot`: its id at the top level, its
   *  sub-workflow path and id inside one) → the adoptable in-flight job of
   *  that node's single run. */
  adoptable: Map<string, AdoptableChildJob>
  /** The node's slot → iteration index → the adoptable in-flight job of that fan-out
   *  iteration (decided 2026-12-09). Filled by the resume only, for a started
   *  run the stop rule leaves to finish. */
  adoptableIterations: Map<string, Map<number, AdoptableChildJob>>
  /** The `adoptable` slots whose job carries no sub-workflow stamp (made before
   *  it existed, decided 2026-12-09): the orchestrator matches them as before
   *  the stamp (`setAsideUnstampedAdoptions`). */
  unstampedSlots: Set<string>
}

export interface CancelInFlightOptions {
  /** Orchestrator RESUME only: adopt a budgeted render — or a UGC node's own
   *  job — whose worker is still heartbeating (class 3 below) instead of
   *  cancelling it. Off for the component-timeout cleanup, where the parent has
   *  given up on the inner run and cancelling it is the point. */
  readonly adoptLiveBudgetedRenders?: boolean
  /**
   * The run is ended as a penalty (a blocked account): nothing of it is left to
   * finish, deliver or charge. Without it a job whose paid call already went
   * out is left to finish (the stop rule) — and on the resume, one of a lane
   * the rule follows is adopted by the node or iteration it belongs to.
   */
  readonly punitive?: boolean
  /** Orchestrator RESUME only (with `adoptLiveBudgetedRenders`): a child still
   *  waiting for a concurrency slot (`queued`) keeps its place in line and the
   *  time it has waited — ADOPTED (class 4 below) instead of cancelled and
   *  re-dispatched at the back of its line. Without it the resume reads and
   *  touches exactly the statuses it always did. */
  readonly adoptQueued?: boolean
}

// The liveness rule (one rule for the resume and the reconcile cron) lives in
// pre-task-liveness.ts; re-exported for the readers that know it from here.
export { isLiveRenderRow, LIVE_PRE_TASK_STAMP_MS }

interface InFlightRow {
  id?: unknown
  status?: unknown
  provider_kind?: unknown
  provider_call_started_at?: unknown
  created_at?: unknown
  started_at?: unknown
  usage_log_id?: unknown
  credits?: unknown
  slot_wait_ms?: unknown
}

function epochMs(v: unknown): number | undefined {
  const ms = typeof v === "string" ? Date.parse(v) : NaN
  return Number.isFinite(ms) ? ms : undefined
}

/** A `jobs` read that also names `slot_wait_ms` once migration 451 has
 *  reached this shared database. Without the column the whole statement
 *  fails, so on a missing-column error it is retried without it (a wait of 0).
 *  Every read in this file that can adopt a render goes through here, so their
 *  column lists cannot drift apart: a read that drops the wait leaves the
 *  adopting poll's absolute clock uncredited, and that cancels a live render
 *  on its first tick. */
async function readJobsWithSlotWait<T>(
  columns: string,
  run: (columns: string) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>,
): Promise<{ data: T | null; error: { message: string } | null }> {
  let { data, error } = await run(withSlotWaitColumn(columns))
  if (error && noteSlotWaitColumnError(error)) ({ data, error } = await run(columns))
  // A runtime column list loses the typed row; the caller names the columns.
  return { data: (data ?? null) as T | null, error }
}

function adoptedRender(row: InFlightRow, budgetMs: number | undefined): AdoptableChildJob {
  return {
    jobId: row.id as string,
    usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : undefined,
    creditsReserved: typeof row.credits === "number" ? row.credits : undefined,
    budgetMs,
    clocks: {
      dispatchedAtMs: epochMs(row.created_at),
      processingStartedAtMs: epochMs(row.started_at),
      // Credited from the FIRST tick: the adopting poll's absolute clock runs
      // from dispatch, before it has read the row once (Track 0.13).
      slotWaitMs: Number(row.slot_wait_ms ?? 0) || 0,
    },
  }
}

/**
 * Neutralize every still-in-flight (pending/processing) child job of an
 * execution. Called by the orchestrator at the start of a (re-)pick, AFTER
 * reconcileNodeStatesFromJobs + carry-forward have decided which nodes are done.
 *
 * Four classes (plus the stop rule's and the metered rule's own, below):
 *
 * 1. Everything not adopted below (pre-provider rows, fan-out iterations of a
 *    lane the stop rule does not follow, orphans, a render whose worker is
 *    gone) — cancel + refund, exactly the original double-charge fix: without
 *    it, the prior attempt's job is later recovered by the reconcile cron and
 *    COMMITTED while the re-run charges again. Cancelling is free here — no
 *    provider work has been paid for.
 *
 * 2. POST-provider rows (`provider_task_id` set, single-shot — no fan-out
 *    `iterationIndex`) — ADOPTED (audit A2). The provider is already rendering
 *    this exact node's output; cancelling + re-running paid the provider twice
 *    for the same content. The node executor polls the adopted job to
 *    completion (executeWorkerNode), and the reconcile system owns its terminal
 *    outcome if the worker never finishes it (complete via cron, or exhaust →
 *    refund + anomaly), so adoption can never strand the node: the poll sees a
 *    terminal status either way, or gives up at its own ceilings through the
 *    stop rule (the job left to finish, charged).
 *
 *    The RESUME also adopts every started run the stop rule leaves to finish
 *    (a lane it follows, `followedLane` — the routable list's per-model flag
 *    and the extend recipes generated by those models, never a model list
 *    here — whose paid call went out: a task, a send mark
 *    with its task id not back yet, a synchronous call), for the slot it
 *    belongs to: a single-shot row for its node (`adoptable`), a fan-out
 *    iteration for its node AND index (`adoptableIterations`, decided
 *    2026-12-09). Left running while its node or iteration ran again, it was
 *    paid for twice. The index is the iteration's identity across attempts —
 *    the one the reuse of COMPLETED iterations keys on
 *    (loadCompletedFanOutIterations) — so the re-derived fan-out finds it at
 *    the same index. A row with no slot to go to — no node id, an index that
 *    is not a whole number, a slot another row already took — has no owner
 *    that runs again: it is left to finish and charged, as a stop leaves it.
 *
 * A DEAD SEND (decided 2026-12-09) is the exception: a started run whose
 * send mark is set but whose task id never came back, on the default provider,
 * is adopted only while its worker's heartbeat is live (the rule a live render
 * is adopted by), and watched by its poll (`watchDeadSend`). One whose
 * heartbeat is stale is failed and refunded here, pinned to the row as judged,
 * released from its node, and its node or item runs fresh (`dead-send.ts`).
 *
 * WHOSE A ROW IS (decided 2026-12-09). Every class places a row by its node
 * AND the sub-workflow path the node ran under (`adoptionSlotOfJob`: the
 * `subWorkflowScope` the executor stamps on a job made inside a sub-workflow).
 * Two sub-workflow nodes running the same child workflow share its node ids;
 * without the path one instance's job was handed to the other. A row with no
 * stamp — a top-level node's, or one made before the stamp existed — keeps the
 * top-level slot of its node id; one whose stamp cannot be read has none.
 *
 * WHICH ROW A SLOT GOES TO (decided 2026-12-09). Rows are read oldest first
 * (then by id), so "first wins" below names the same row whatever order the
 * database returned them in. The stop rule's adoptions come LAST, into the
 * slots every other class left free (`adoptStartedRuns`): a send-marked row
 * never pushes a paid row with a task id — nor a live render, a waiting child
 * or a metered call — out of its slot. Between started runs of one slot, the
 * one whose task id is back wins over one with only a send mark.
 *
 * 3. LIVE BUDGETED RENDERS (`opts.adoptLiveBudgetedRenders`, the resume only):
 *    a single-shot row whose job declares a budget (`declaredJobBudgetMs` —
 *    apply-edl, which never sets `provider_task_id`, and the like; a followed
 *    Extend Video until its send, after which the stop rule's adoption takes
 *    it), `processing`, with a fresh `pre-task` heartbeat (`isLiveRenderRow`) —
 *    ADOPTED. Product
 *    decision 2026-09-24: the render never restarts because of an orchestrator
 *    restart. Its worker keeps rendering under the same jobId (and resumes from
 *    its jobId-keyed checkpoints if the video worker is itself re-picked), and
 *    the adopting poll runs under the SAME budget, on clocks that start at the
 *    row's original dispatch and pickup (`clocks`) — never a fresh budget per
 *    re-pick, which is what bounds a re-pick loop. If the worker dies after
 *    adoption and BullMQ never re-picks it, the 30-min `pre-task` sweep fails
 *    + refunds the row and the adopting poll reports that failure: the node
 *    fails rather than re-rendering (stated residual). A row whose heartbeat is
 *    stale, absent, or cleared takes class 1, as before.
 *
 *    Race — the supersede-cancel never hits a render that came alive between
 *    the read and the write: a class-1 cancel of a budgeted row is pinned to
 *    the heartbeat stamp we judged dead (`.eq` / `.is(null)` on
 *    `provider_call_started_at`). A beat, or a video-worker pickup, rewrites
 *    the stamp, the CAS misses, and the re-read adopts the now-live row — so
 *    there is never a live render AND a re-dispatch for the same node.
 *
 * 4. WAITING CHILDREN (`opts.adoptQueued`, the resume only): a single-shot
 *    `queued` row — waiting for a concurrency slot — is ADOPTED, keeping its
 *    place in line and the time it has waited (decided 2026-10-30). A queued
 *    row this cancels (a fan-out iteration, an orphan) is withdrawn from its
 *    line on the resume too.
 *
 * A metered LLM job the sweep's rule leaves live (`retry`: its call may be in
 * flight, or a billed hold is not settled yet) is never cancelled; on the
 * RESUME it is ADOPTED like a live render (single-shot, owning node known), so
 * the node is not re-run and the model is not paid twice.
 *
 * CRITICAL — we still STRIP `input_data.node_id` from each CANCELLED job:
 *   reconcileNodeStatesFromJobs' Path-2 maps a `cancelled` job back to its node
 *   via `input_data.node_id` and marks that node "skipped". Without stripping it,
 *   a superseded job would be mapped onto the node that is RE-RUNNING right now —
 *   wrongly marking it "skipped" and letting the periodic workflow-executions
 *   cron prematurely flip the whole execution to "completed" while the re-run is
 *   still in flight. Nulling node_id (keeping `superseded_node_id` for tracing)
 *   makes Path-2 ignore these rows (`if (!nodeId) continue`). Adopted rows KEEP
 *   their node_id — they are owned by the node that is about to poll them.
 *
 * …and a CANCELLED job gives back the idempotency key THIS run sent for it
 *   (`isExecutionRequestKey`), for the same reason: the re-run sends the SAME
 *   key, and the dedup hands back whichever row holds it, whatever its status —
 *   the re-run would poll the cancelled job and fail on it instead of running.
 *   A key a route wrote for its own reasons stays: UGC Clip's column holds the
 *   clip's CONTENT key (its request key rides in `input_data`), which the clip
 *   route answers the re-render from. Adopted rows keep their key too — the
 *   re-run polls them.
 *
 * Ordering invariant: MUST run AFTER reconcileNodeStatesFromJobs + carry-forward.
 * Cancelling BEFORE reconcile would make reconcile map these jobs to "skipped"
 * and carry their nodes forward as done — leaving them un-executed.
 *
 * Residual races (both narrow, both strictly better than the prior multi-minute
 * crash→cron window):
 *   1. A job that commits in the sub-ms window between the SELECT and the CAS
 *      below re-runs AND committed (one extra charge).
 *   2. If a *live* prior instance is still polling this job (BullMQ lock lapse
 *      while alive — rare), the adopted path is now HARMLESS (both instances
 *      poll the same row); for the cancelled class the old mis-reported-status
 *      race remains. A fully race-free fix needs execution-level fencing.
 *
 * No-op on a first pick (no child jobs exist yet).
 */
export async function cancelInFlightChildJobs(
  executionId: string,
  /** The execution's owner: only their jobs are this run's (decided 2026-10-06; migration 474). */
  ownerId: string,
  opts: CancelInFlightOptions = {},
): Promise<NeutralizeResult> {
  const result: NeutralizeResult = { cancelled: 0, adoptable: new Map(), adoptableIterations: new Map(), unstampedSlots: new Set() }
  // Jobs with no sub-workflow stamp (made before it existed): their single-run adoptions are named below.
  const unstampedJobIds = new Set<string>()
  // A cancel that ENDS the run also takes the children waiting for a
  // concurrency slot (`queued`): left alone they would run and bill later for
  // a run that is over. The resume reads them only to adopt them
  // (`adoptQueued`); without it, it keeps the statuses it always read.
  const resume = opts.adoptLiveBudgetedRenders === true
  const adoptQueued = resume && opts.adoptQueued === true
  const failable = IN_FLIGHT_JOB_STATUSES.filter((s) => !isParkedJobStatus(s))
  const liveStatuses = resume && !adoptQueued ? failable.filter((s) => s !== "queued") : failable
  // The send mark is read (and filtered on) only where this database has it.
  const sendMarker = await videoRouteSchemaReady()
  const { data: inFlight, error: selErr } = await readJobsWithSlotWait<Array<Record<string, unknown>>>(
    `id, status, input_data, provider, provider_task_id, provider_kind, provider_call_started_at, created_at, started_at, usage_log_id, credits, job_type, idempotency_key, reconcile_attempts, reconcile_last_error${sendMarker ? ", video_send_started_at" : ""}`,
    (columns) => supabase
      .from("jobs")
      .select(columns)
      .eq("workflow_execution_id", executionId)
      // A row naming this execution is not proof it is this run's: adopting
      // one would make its result the node's output.
      .eq("user_id", ownerId)
      .in("status", liveStatuses),
  )

  if (selErr) {
    console.error(
      `[orchestrator/resume] failed to query in-flight jobs for ${executionId}:`,
      selErr.message,
    )
    return result
  }
  if (!inFlight || inFlight.length === 0) return result

  // When each waiting child entered its line — its own statement, asked only
  // when the resume found one (so the read above never names a lane column).
  const queuedIds = adoptQueued ? inFlight.filter((r) => r.status === "queued").map((r) => r.id as string) : []
  const queuedAt = await laneQueuedAtOf(queuedIds)

  let adoptedRenders = 0
  let adoptedQueued = 0
  let adoptedIterations = 0
  let failedDeadSends = 0
  /** The started runs the stop rule leaves to finish on the resume: adopted
   *  AFTER every other class has taken its slots (see `adoptStartedRuns`). */
  const startedRuns: StartedRun[] = []
  // Oldest first (then by id): "first wins" below names the same row whatever
  // order the database returned them in (decided 2026-12-09).
  for (const row of [...inFlight].sort(byCreatedThenId)) {
    const id = row.id as string
    // A use-case wrapper is never adopted and never bulk-flipped: the shared
    // single-job cancel refunds its fee AND stops the hidden run it owns
    // (a bare flip would refund nothing and leave that run billing). Dynamic:
    // cancel-job.ts pulls the queue, and it reaches back here for the inner run.
    if (row.provider === "use-case") {
      const { cancelOwnedJob } = await import("../cancel-job.js")
      const outcome = await cancelOwnedJob(id, ownerId).catch((err: unknown) => {
        console.warn(`[orchestrator/resume] use-case wrapper ${id} not cancelled:`, err)
        return null
      })
      if (outcome?.kind === "cancelled") result.cancelled++
      continue
    }
    const prevInput = (row.input_data as Record<string, unknown> | null) ?? {}
    // The slot the row was made for: its node, under the sub-workflow path it
    // carries (decided 2026-12-09) — two sub-workflow nodes running one child
    // workflow share its node ids. Null: no slot is its own.
    const singleShot = prevInput.iterationIndex === undefined
    const stamped = hasSubWorkflowScopeStamp(prevInput)
    // A fan-out item with no stamp (made before it existed) names no slot: none
    // was adopted before the stamp, so a started one is left to finish and its
    // item runs again, as before — never handed to another node's item.
    const slot = singleShot || stamped ? adoptionSlotOfJob(prevInput) : null
    if (!stamped) unstampedJobIds.add(id)
    const budgetMs = typeof row.job_type === "string" ? declaredJobBudgetMs(row.job_type, prevInput) : undefined

    // Class 4 — a child still WAITING for a concurrency slot (`queued`,
    // `adoptQueued`, the resume only): single-shot, owning node known.
    // Re-attached, not cancelled — cancelling would send its node to the back
    // of its line. Its poll keeps the time it has waited (now −
    // `lane_queued_at`) off both node clocks, counted from its original
    // dispatch, so the resume grants it no fresh clock either. A row whose
    // stamp cannot be read is adopted on fresh clocks (no wait credited). A
    // fan-out iteration or an orphan takes class 1: cancelled, and withdrawn
    // from its line below.
    if (adoptQueued && row.status === "queued" && slot && singleShot && !result.adoptable.has(slot)) {
      const since = queuedAt.get(id)
      const now = Date.now()
      result.adoptable.set(slot, {
        jobId: id,
        usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : undefined,
        creditsReserved: typeof row.credits === "number" ? row.credits : undefined,
        budgetMs,
        ...(since !== undefined
          ? { clocks: { dispatchedAtMs: epochMs(row.created_at), queuedMs: Math.max(0, now - since) } }
          : {}),
      })
      adoptedQueued++
      continue
    }

    // Class 2 — adoptable: provider already paid, single-shot node, owning
    // node known. First-wins if multiple rows somehow point at one node.
    if (row.provider_task_id && slot && singleShot && !result.adoptable.has(slot)) {
      result.adoptable.set(slot, {
        jobId: id,
        usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : undefined,
        creditsReserved: typeof row.credits === "number" ? row.credits : undefined,
        budgetMs,
      })
      continue
    }

    // The stop rule's reading of the row (lib/stop-rule.ts), for class 3 and class 1 below.
    const stopInput = (row.input_data ?? null) as Record<string, unknown> | null
    const stopRow: StopRuleRow = {
      status: row.status,
      job_type: row.job_type,
      provider_task_id: row.provider_task_id,
      provider_kind: row.provider_kind,
      provider_call_started_at: row.provider_call_started_at,
      video_send_started_at: row.video_send_started_at,
      model: stopInput?.provider,
      inputType: stopInput?.type,
    }
    // A started run of a followed video lane: the stop rule's adoption below
    // takes it (watching a send that may die), never class 3.
    const followedStartedRun = resume && followedLane(stopRow) && finishesWhenStopped(stopRow)

    // Class 3 — a budgeted render its worker is still running, or a UGC node's
    // own job (UGC Script, UGC Clip: its route started it, its worker pays the
    // model and the provider calls, and a re-run would pay them again). Its
    // worker beats like any other, so a live one is adopted on its original
    // clocks and a dead one is cancelled + refunded for the re-run.
    // `renderCandidate` also governs the pinned cancel below: only a row that
    // COULD be adopted needs protecting from a cancel that races its heartbeat.
    // A followed lane's budgeted job (Extend Video's followed recipes, decided
    // 2026-12-10) is one only until its send: once sent, the stop rule's
    // adoption keeps its dead-send watch (`watchDeadSend`).
    const ugcJob = typeof row.job_type === "string" && UGC_JOB_TYPES.has(row.job_type)
    const renderCandidate =
      opts.adoptLiveBudgetedRenders === true && (budgetMs !== undefined || ugcJob) && slot !== null && singleShot &&
      !result.adoptable.has(slot) && !followedStartedRun
    if (renderCandidate && isLiveRenderRow(row, Date.now())) {
      result.adoptable.set(slot, adoptedRender(row, budgetMs))
      adoptedRenders++
      continue
    }

    // Class 1 — cancel + refund (pre-provider, fan-out iteration of a lane the
    // stop rule does not follow, orphan, or a render whose worker is gone).
    //
    // The stop rule first (lib/stop-rule.ts). A cancel that ENDS the run (a
    // use-case run cancelled with its node, a component's timeout, a refused
    // re-pick) never cancels and refunds a job whose paid call already went
    // out: the provider is making it and the reconcile sweep finishes it — it
    // is delivered to the library and charged (decided 2026-12-05). The RESUME
    // re-runs what it cancels here, so there only a followed video lane
    // (`followedLane`: the routable list's flag, `followsStartedRunToEnd`) is left running — and ADOPTED
    // by the node or fan-out iteration it belongs to (decided 2026-12-09), so
    // that owner waits for it instead of paying for a second run; any other
    // started row is cancelled and refunded, and its re-run is what the user
    // pays. A punitive stop cancels everything. (A single-shot row with a task
    // id class 2 adopted above never reaches this.) A segmented run (Generate
    // Video Pro, Edit Video Pro, UGC) is NOT kept on the resume: with its
    // worker gone nothing would finish it, a live one is adopted above, and
    // its re-run reuses the work it already made.
    const leftToFinish = resume ? followedStartedRun : finishesWhenStopped(stopRow)
    if (opts.punitive !== true && leftToFinish) {
      // The resume adopts it for the slot it belongs to — once every other
      // class has taken its slots (`adoptStartedRuns`, after this loop). A
      // cancel that ends the run leaves it to finish, charged.
      if (resume) {
        // A dead send (decided 2026-12-09): sent, no task id back, its
        // worker's heartbeat stale — failed and refunded now, released from
        // its node, and its node or item runs fresh (`dead-send.ts`). The
        // fail is pinned to the row as judged; when it misses, the row is
        // read again and placed by what it is now.
        let current: Record<string, unknown> = row
        if (isDeadSend(row, Date.now())) {
          if (await failDeadSend(row, executionId)) {
            failedDeadSends++
            continue
          }
          const now = await readSendRow(id)
          if (!now) continue
          if (isSweptDeadSend(now)) {
            await releaseSweptDeadSend(now, executionId)
            continue
          }
          if (!(liveStatuses as readonly string[]).includes(now.status as string)) continue
          current = now
        }
        startedRuns.push({
          row: current, slot, iterationIndex: prevInput.iterationIndex,
          job: {
            jobId: id,
            usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : undefined,
            creditsReserved: typeof row.credits === "number" ? row.credits : undefined,
            budgetMs,
            // Still only a send on the default provider: its poll watches it
            // die, and replaces it as the resume would have.
            ...(watchesDeadSend(current) ? { watchDeadSend: true } : {}),
          },
        })
        continue
      }
      console.warn(`[orchestrator/resume] job ${id}: its provider call already went out — left to finish (delivered and charged), not cancelled`)
      continue
    }

    // D10 first, BEFORE the flip: a metered LLM hold whose job recorded a
    // billed cost is committed, never refunded — the reconcile sweep's own
    // rule (`settleMeteredHoldsBeforeCancel`). One that cannot be committed
    // yet is left exactly as it is, still sweepable, for the sweep to settle.
    const { settleMeteredHoldsBeforeCancel } = await import("../cancel-job.js")
    const metered = await settleMeteredHoldsBeforeCancel(id, {
      reconcile_attempts: typeof row.reconcile_attempts === "number" ? row.reconcile_attempts : 0,
      reconcile_last_error: typeof row.reconcile_last_error === "string" ? row.reconcile_last_error : null,
    })
    if (metered === "retry") {
      // A metered call may be in flight (it started, or its evidence could
      // not be read), or its billed hold is not settled yet: the job is left
      // live — never cancelled, never refunded on a guess (D10). On the
      // RESUME it is ADOPTED, as a live render is (class 3): re-running the
      // node would pay the model a second time while this job's own settle
      // charges the first call at its actual. Its worker finishes it, or the
      // reconcile sweep settles + fails it and the adopting poll reports that
      // failure (the node fails rather than re-running — the same residual
      // as an adopted render). Fresh clocks, as a provider-task adoption: an
      // LLM job declares no render budget its original dispatch would bound.
      if (opts.adoptLiveBudgetedRenders === true && slot !== null && singleShot && !result.adoptable.has(slot)) {
        result.adoptable.set(slot, {
          jobId: id,
          usageLogId: typeof row.usage_log_id === "string" ? row.usage_log_id : undefined,
          creditsReserved: typeof row.credits === "number" ? row.credits : undefined,
          budgetMs,
        })
        console.warn(`[orchestrator/resume] job ${id}: its metered call may be in flight — adopted for node ${slotLabel(slot)}, not re-run`)
        continue
      }
      console.warn(`[orchestrator/resume] job ${id}: a billed metered hold is not settled yet — left for the reconcile sweep, not cancelled`)
      continue
    }
    const { node_id: prevNodeId, ...restInput } = prevInput
    let cas = supabase
      .from("jobs")
      .update({
        status: "cancelled",
        error_message: "Superseded by orchestrator resume (stale in-flight attempt)",
        completed_at: new Date().toISOString(),
        // node_id stripped (see docstring); keep the original for traceability.
        input_data: { ...restInput, superseded_node_id: prevNodeId ?? null },
        // This run's own request key is given back (see docstring); a route's own key stays.
        ...(isExecutionRequestKey(row.idempotency_key, executionId) ? { idempotency_key: null } : {}),
      })
      .eq("id", id)
      .in("status", liveStatuses) // CAS — don't trample a row that just finished
    // A cancel that ends the run flips a row only while its paid call has not
    // gone out: one sent since the read above is left to finish, charged.
    if (!resume && opts.punitive !== true) cas = withUnsentFilters(cas, sendMarker)
    if (renderCandidate) {
      // Pinned to the stamp we judged dead — a beat or a pickup since the read
      // rewrites it, and a render that came alive is never cancelled (see the
      // class-3 race note).
      const seen = row.provider_call_started_at
      cas = typeof seen === "string" ? cas.eq("provider_call_started_at", seen) : cas.is("provider_call_started_at", null)
    }
    const { data: upd, error: updErr } = await cas.select(`id, ${UNSENT_FILTER_COLUMNS}`)

    if (updErr || !upd || upd.length === 0) {
      if (renderCandidate && !updErr) {
        const { data: now } = await readJobsWithSlotWait<InFlightRow>(
          "id, status, provider_kind, provider_call_started_at, created_at, started_at, usage_log_id, credits",
          (columns) => supabase.from("jobs").select(columns).eq("id", id).maybeSingle(),
        )
        if (now && isLiveRenderRow(now, Date.now())) {
          result.adoptable.set(slot, adoptedRender(now, budgetMs))
          adoptedRenders++
        }
      }
      continue
    }
    result.cancelled++
    // A cancelled SET job leaves no picture behind (no extra read for any other job).
    if (typeof prevInput.setHoldCreditId === "string") await (await import("../image-set-storage.js")).discardEndedSetImages(id)
    // A cancelled child leaves its concurrency lane: on a cancel that ends the
    // run, and on the resume for a waiting child it could not adopt (a fan-out
    // iteration, an orphan) — left there it would stay at the head of its
    // line, blocking it. Any other resume cancel is left exactly as it was.
    // Bounded, never throws.
    if (!resume || row.status === "queued") await withdrawFromLane(id)
    // 554: the job's metered SIDE holds settle on their own call-start markers, after the flip.
    const { settleSideHoldsAfterFlip } = await import("../llm-side-hold.js")
    await settleSideHoldsAfterFlip([id])
    // R38 / N1: a not-started verdict committed nothing before the flip; now
    // that the row is cancelled, a worker that sent its first call in between
    // keeps its hold (kept and reported; it settles the hold when the call
    // ends), and a hold an earlier attempt billed is settled at its actual —
    // the refund below then touches only what is still reserved.
    if (metered === "not-started") {
      const { settleMeteredHoldAfterFlip } = await import("../cancel-job.js")
      if ((await settleMeteredHoldAfterFlip(id)) === "kept") continue
    }
    await refundReservedCreditsForJob(id).catch(() => {})
  }

  adoptedIterations += adoptStartedRuns(result, startedRuns)
  for (const [slot, job] of result.adoptable) if (unstampedJobIds.has(job.jobId)) result.unstampedSlots.add(slot)

  if (result.cancelled > 0 || result.adoptable.size > 0 || adoptedIterations > 0 || failedDeadSends > 0) {
    console.log(
      `[orchestrator/resume] execution ${executionId}: cancelled+refunded ${result.cancelled} ` +
      `stale job(s) and ${failedDeadSends} dead send(s); ${result.adoptable.size - adoptedRenders - adoptedQueued} in-flight provider job(s), ` +
      `${adoptedIterations} started fan-out iteration(s), ` +
      `${adoptedRenders} live budgeted render(s) and ${adoptedQueued} waiting job(s) marked for adoption`,
    )
  }
  return result
}

/** A started run the stop rule leaves to finish, found by the resume. */
interface StartedRun {
  readonly row: Record<string, unknown>
  readonly slot: string | null
  readonly iterationIndex: unknown
  readonly job: AdoptableChildJob
}

/** Oldest first, then by id: the order "first wins" is read in. */
function byCreatedThenId(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const at = epochMs(a.created_at) ?? Number.POSITIVE_INFINITY
  const bt = epochMs(b.created_at) ?? Number.POSITIVE_INFINITY
  if (at !== bt) return at < bt ? -1 : 1
  return String(a.id ?? "").localeCompare(String(b.id ?? ""))
}

/**
 * The resume's second pass (decided 2026-12-09): each started run the stop
 * rule leaves to finish is adopted for its slot, but only a slot every other
 * class (a task id, a live render, a waiting child, a metered call) left free —
 * so a send-marked row read first can never push a paid row with a task id out
 * of its slot and into a cancel and refund. Between started runs of one slot, a
 * row whose task id is back wins over one with only a send mark (or a
 * synchronous call start), then the oldest. A run with no slot to go to is
 * left to finish, charged. Returns how many fan-out iterations it adopted.
 */
function adoptStartedRuns(result: NeutralizeResult, runs: readonly StartedRun[]): number {
  const ranked = [...runs].sort((a, b) =>
    Number(!a.row.provider_task_id) - Number(!b.row.provider_task_id) || byCreatedThenId(a.row, b.row))
  let iterations = 0
  for (const run of ranked) {
    const id = run.job.jobId
    const adoptedAs = adoptForItsSlot(result, run.slot, run.iterationIndex, run.job)
    if (adoptedAs) {
      if (adoptedAs === "iteration") iterations++
      console.warn(`[orchestrator/resume] job ${id}: its provider call already went out — adopted for node ${slotLabel(run.slot)}${adoptedAs === "iteration" ? ` iteration ${String(run.iterationIndex)}` : ""}, not run again`)
      continue
    }
    console.warn(`[orchestrator/resume] job ${id}: its provider call already went out — left to finish (delivered and charged), not cancelled`)
  }
  return iterations
}

/**
 * Adopt a started job for the slot it belongs to — its node's single run, or
 * one iteration of its fan-out node — when that slot is still free (first
 * wins, as every class above). Which slot, and nothing else: a row with no
 * node id, or an index that cannot name an iteration (not a whole number), or
 * a slot already taken, is not adopted (null) — no owner of it runs again, so
 * it is left to finish.
 */
function adoptForItsSlot(
  result: NeutralizeResult,
  slot: string | null,
  iterationIndex: unknown,
  job: AdoptableChildJob,
): "single" | "iteration" | null {
  if (slot === null) return null
  if (iterationIndex === undefined) {
    if (result.adoptable.has(slot)) return null
    result.adoptable.set(slot, job)
    return "single"
  }
  if (typeof iterationIndex !== "number" || !Number.isInteger(iterationIndex) || iterationIndex < 0) return null
  let iterations = result.adoptableIterations.get(slot)
  if (!iterations) {
    iterations = new Map()
    result.adoptableIterations.set(slot, iterations)
  }
  if (iterations.has(iterationIndex)) return null
  iterations.set(iterationIndex, job)
  return "iteration"
}
