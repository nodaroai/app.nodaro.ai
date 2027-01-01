/**
 * Periodic reconciler for stuck Film Director pipelines.
 *
 * `resume.ts::resumeActiveOrchestrators` runs on pipeline-worker boot and
 * catches pipelines whose BullMQ orchestration job is `state='active'`
 * (orchestrator died mid-drive, lock not yet released). That's a subset.
 *
 * This cron catches the complementary case: pipelines at status='running'
 * whose BullMQ orchestration job is GONE entirely. Root causes:
 *   1. Lost wake-up race — `enqueuePipelineRun()` dedupes on a deterministic
 *      jobId. A re-drive request that arrives while the previous drive is
 *      still `active` no-ops. The active drive finishes (BullMQ removes
 *      the job via `removeOnComplete`), the pipeline is in a state that
 *      would advance on next drive, but no drive is scheduled.
 *   2. Railway rolling restart between drives.
 *   3. Manual queue purge.
 *
 * Recovery: re-enqueue via `enqueuePipelineRun({ reason: 'resume' })`.
 * Mirrors the per-stage resume_count accounting in `resume.ts` so we
 * respect the same cap (`MAX_RESUME = 3`).
 *
 * It also re-drives a pipeline paused at `awaiting_approval` that is owed a
 * drive which never reached the queue (`redriveOwedPausedPipelines`): the
 * user's approve or reject moved the gate on, and the re-drive's add was
 * refused, so nothing would ever drive it again. Like the rest of this cron
 * it runs only where `PIPELINE_RECONCILE_CRON_ENABLED=true` (server.ts).
 *
 * ONE INSTALL, ITS OWN FILMS (migration 999119). Installs that share a database
 * have a queue each, and `hasLiveDrive` sees only this one's: a film another
 * install is running looks as if its drive were gone, and driving it again
 * would make its shots twice. Both scans are therefore narrowed to the films
 * this install's queue took last (`scopeToRuntimeEnv`, owner.ts), so nothing
 * below re-drives, fails or refunds another install's film. A film with no
 * recorded owner is reconciled by the install named `production` only. A batch
 * takes a while, and somebody can continue a film elsewhere meanwhile, so the
 * owner is read again right before a film is acted on. Until the column is in
 * the database, only production scans (every film, as it did); any other
 * install leaves all films alone (`scanOwnFilms`).
 *
 * See the stuck-execution prevention design for the broader picture.
 */
import { supabase } from "../../lib/supabase.js"
import { pipelineOrchestrationQueue, enqueuePipelineRun } from "./queue.js"
import { refundPipelineCredits } from "./credits.js"
import { settleFinishedFilms } from "./film-settle.js"
import { MAX_RESUME } from "./resume.js"
import { readPipelineOwner, scanOwnFilms, takenByAnotherInstall } from "./owner.js"
import { scopeToRuntimeEnv } from "../../lib/runtime-env.js"
import { laneColumnsAbsent, noteLaneColumnError } from "../../lib/concurrency-lanes/columns.js"
import { cappedQueuedMs } from "../../lib/concurrency-lanes/queued-clock.js"

const TICK_INTERVAL_MS = 90_000
const BACKOFF_FROM_START_MS = 120_000
/** Absolute abandon: 6 hours. Pipelines can legitimately run 1–2 hours
 *  (story-to-video has 4 stages × multi-minute critic loops), so this is
 *  longer than the workflow-executions threshold.
 *
 *  Queued time never counts (decided 2026-10-30: nothing fails for waiting):
 *  the 6 hours grow by `pipelines.lane_wait_ms` — the pipeline's wait for its
 *  run slot (credited when its first drive admits it, engine.ts) plus the
 *  time its drives waited on stage jobs and calls waiting for slots
 *  (`lib/concurrency-lanes/coordinator-wait.ts`) — capped at the queue
 *  timeout's bound. A pipeline that never waited has 0 there and is judged
 *  exactly as before. A pipeline still waiting for its run slot stays
 *  `queued`, which this cron never scans; its parked drive keeps its BullMQ
 *  id (`pipeline-<id>`, also the id a lost entry is added again under), so
 *  once running, a delayed entry under that id already counts as presence. */
const PIPELINE_STALE_THRESHOLD_MS = 6 * 60 * 60 * 1000
const BATCH_LIMIT = 200

let intervalId: ReturnType<typeof setInterval> | null = null

export function startPipelinesReconcileCron(): void {
  if (intervalId) return
  console.log("[reconcile/pipelines] Started, every 90 seconds")
  intervalId = setInterval(async () => {
    try {
      await reconcilePipelinesTick()
    } catch (err) {
      console.error("[reconcile/pipelines] tick failed:", err)
    }
  }, TICK_INTERVAL_MS)
}

export function stopPipelinesReconcileCron(): void {
  if (intervalId) {
    clearInterval(intervalId)
    intervalId = null
  }
}

type Outcome = "skipped" | "reenqueued" | "cap_failed" | "abandoned"

/** Exported for unit tests. Run-once equivalent of the cron tick. */
export async function reconcilePipelinesTick(): Promise<void> {
  const start = Date.now()
  const now = Date.now()
  const backoffCutoff = new Date(now - BACKOFF_FROM_START_MS).toISOString()

  // Note: `awaiting_approval` is intentionally NOT in the filter. That's a
  // pause state — the orchestrator is correctly not running. The user has
  // to click approve/reject to advance. Re-enqueuing those would clobber
  // the pause semantics. (One owed a drive the queue refused is re-driven
  // below, by its redrive latch: `redriveOwedPausedPipelines`.)
  // `pipelines` table has `created_at` (not `started_at` — that's on
  // `pipeline_stages`). Use created_at for the backoff + abandon threshold.
  // Only this install's films (see the header); while the database has no owner
  // column, every film on production and none elsewhere. The owner is asked for first and apart from the lane
  // column below, so a database missing one of the two is not taken for one
  // missing the other.
  const read = (columns: string) => scanOwnFilms((named) => {
    const scan = supabase
      .from("pipelines")
      .select(columns)
      .in("status", ["running", "stopping"])
      .lt("created_at", backoffCutoff)
    return (named ? scopeToRuntimeEnv(scan) : scan).limit(BATCH_LIMIT)
  })
  // `lane_wait_ms` only once migration 568 is in this database (staging runs dev code on it).
  const base = "id, user_id, status, created_at"
  const withLane = !laneColumnsAbsent("pipelines")
  let { data, error } = await read(withLane ? `${base}, lane_wait_ms` : base)
  if (error && withLane && noteLaneColumnError("pipelines", error)) {
    ;({ data, error } = await read(base))
  }
  const rows = data as unknown as PipelineRow[] | null

  // Independent of the running scan below: its own read, its own rows. It
  // never throws (its first read is inside its try), and a failure there must
  // never skip the running scan this tick.
  const owed = await redriveOwedPausedPipelines(backoffCutoff)
  if (owed > 0) console.log(`[reconcile/pipelines] tick: re-drove ${owed} paused pipeline(s) owed a drive`)

  // Finished films whose hold could not be settled when they ended. Never throws.
  const settled = await settleFinishedFilms(supabase)
  if (settled > 0) console.log(`[reconcile/pipelines] tick: settled the hold of ${settled} finished pipeline(s)`)

  if (error) {
    console.error("[reconcile/pipelines] query failed:", error.message)
    return
  }
  if (!rows || rows.length === 0) return

  let scanned = 0
  let reenqueued = 0
  let capFailed = 0
  let abandoned = 0
  let skipped = 0

  for (const row of rows) {
    scanned++
    try {
      const outcome = await reconcileOne(row, now)
      if (outcome === "reenqueued") reenqueued++
      else if (outcome === "cap_failed") capFailed++
      else if (outcome === "abandoned") abandoned++
      else skipped++
    } catch (err) {
      console.error(`[reconcile/pipelines] pipeline ${row.id} failed:`, err)
    }
  }

  if (reenqueued > 0 || capFailed > 0 || abandoned > 0) {
    console.log(
      `[reconcile/pipelines] tick: scanned=${scanned} re-enqueued=${reenqueued} max-resume-failed=${capFailed} abandoned=${abandoned} skipped=${skipped} (${Date.now() - start}ms)`,
    )
  }
}

interface PipelineRow {
  id: string
  user_id: string
  status: string
  created_at: string | null
  /** Absent while the column is not in this database. */
  lane_wait_ms?: number | string | null
}

/**
 * Whether the pipeline's orchestration job is live: the orchestrator is in
 * control (or will be — `waiting`/`delayed` mean BullMQ has it scheduled).
 */
async function hasLiveDrive(pipelineId: string): Promise<boolean> {
  const existing = await pipelineOrchestrationQueue.getJob(`pipeline-${pipelineId}`)
  if (!existing) return false
  const state = await existing.getState()
  return state === "active" || state === "waiting" || state === "delayed"
}

/**
 * A pipeline paused at `awaiting_approval` owed a drive that never reached
 * the queue. The approve or reject of the stage gate that paused it moves
 * the gate on while the pipeline row stays `awaiting_approval` until a drive
 * claims it; when that re-drive's add is refused (the queue's
 * store answered an error), nothing drives it again and it holds its
 * reservation. Its redrive latch (migration 158 `pending_redrive_at`) says a
 * drive is owed: `enqueuePipelineRun` stamps it before every add, and the
 * drive that takes it clears it before it runs (redrive-latch.ts) — so a
 * pipeline legitimately paused has none, and its pause was written by the
 * drive that cleared it. A latch older than the backoff (an add in flight is
 * not owed), no live orchestration job, and no gate still open
 * (`hasPendingUserAction`) is re-driven. No resume accounting and no abandon:
 * the user acted on it just now, and re-adding it re-stamps the latch, so a
 * queue that keeps refusing is tried again after the backoff.
 * Answers how many it re-drove. Never throws.
 */
async function redriveOwedPausedPipelines(backoffCutoff: string): Promise<number> {
  let rows: Array<{ id: string; user_id: string }>
  try {
    const columns: string = "id, user_id"
    // Only this install's films, as in the running scan: the owner is written
    // with the latch, so the drive is owed by the queue that refused it. The
    // owner filter comes first: put on the filtered builder, its type is too
    // deep for the compiler.
    const { data, error } = await scanOwnFilms((named) => {
      const films = supabase.from("pipelines").select(columns)
      return (named ? scopeToRuntimeEnv(films) : films)
        .eq("status", "awaiting_approval")
        .not("pending_redrive_at", "is", null)
        .lt("pending_redrive_at", backoffCutoff)
        .limit(BATCH_LIMIT)
    })
    if (error) {
      console.error("[reconcile/pipelines] owed-drive query failed:", error.message)
      return 0
    }
    rows = (data ?? []) as unknown as Array<{ id: string; user_id: string }>
  } catch (err) {
    console.error("[reconcile/pipelines] owed-drive query threw:", err)
    return 0
  }
  let redriven = 0
  for (const row of rows) {
    try {
      if (await hasLiveDrive(row.id)) continue
      if (await hasPendingUserAction(row.id)) continue
      if (takenByAnotherInstall(await readPipelineOwner(supabase, row.id))) continue
      await enqueuePipelineRun({ pipelineId: row.id, userId: row.user_id, reason: "resume" })
      redriven++
    } catch (err) {
      console.error(`[reconcile/pipelines] paused pipeline ${row.id} owed a drive could not be re-driven:`, err)
    }
  }
  return redriven
}

/**
 * Fail a film nothing drives and refund it, unless its owner is no longer the
 * one just read (`owner`): then somebody continued it on another install, and
 * neither is done. Answers whether it was failed. A write the database refused
 * still refunds, as it always has: only an answer that no row matched says the
 * film moved.
 */
async function failFilm(
  row: PipelineRow,
  owner: string | null | undefined,
  reason: "stale_abandoned_by_cron" | "resume_limit_exceeded_cron",
): Promise<boolean> {
  const write = supabase.from("pipelines").update({ status: "failed", failure_reason: reason }).eq("id", row.id)
  // An unreadable owner (no such column yet) cannot be a condition.
  const owned = owner === undefined ? write : owner === null ? write.is("runtime_env", null) : write.eq("runtime_env", owner)
  const { data, error } = await owned.select("id")
  if (!error && (data ?? []).length === 0) return false
  await refundPipelineCredits({ supabase, userId: row.user_id, pipelineId: row.id, reason })
  return true
}

async function reconcileOne(row: PipelineRow, now: number): Promise<Outcome> {
  // Is there a live BullMQ job? If yes, the orchestrator is still in
  // control. Leave alone.
  if (await hasLiveDrive(row.id)) return "skipped"

  // Guard against the manual-mode false positive. A manual/guided pipeline
  // paused at a per-entity approval gate (character description, main image,
  // or the variant batch) sits at pipelines.status='running' — the pause is
  // recorded on the entity/stage rows, NOT the pipeline row (only the script
  // stage flips the pipeline itself to 'awaiting_approval'). Between drives it
  // has no BullMQ job, so it looks identical to a real stall. Re-enqueuing it
  // is pointless (drivePipeline just re-pauses) and, repeated every tick,
  // trips MAX_RESUME and FAILS a healthy run that was only ever waiting for
  // the user. So skip any pipeline with a pending user action. A genuinely
  // stuck pipeline (lost wake-up) has NONE — every entity already 'approved'
  // with no open gate — so it still gets re-enqueued below.
  if (await hasPendingUserAction(row.id)) {
    return "skipped"
  }

  // The batch was read a while ago: a film continued on another install since
  // is that one's now (see the header).
  const owner = await readPipelineOwner(supabase, row.id)
  if (takenByAnotherInstall(owner)) return "skipped"

  // Absolute abandon: pipeline has been "running" for absurd time with no
  // orchestrator presence. Fail + refund. Refund-only-on-failed is idempotent
  // via the `reservation_usage_log_id` CAS inside `refundPipelineCredits`.
  const createdAt = row.created_at ? new Date(row.created_at).getTime() : 0
  if (createdAt > 0 && now - createdAt > PIPELINE_STALE_THRESHOLD_MS + cappedQueuedMs(row.lane_wait_ms)) {
    return (await failFilm(row, owner, "stale_abandoned_by_cron")) ? "abandoned" : "skipped"
  }

  // Mirror `resume.ts::resumeOneJob` accounting: locate the most-recent
  // running stage, check the cap, increment + audit, then re-enqueue.
  const { data: stage } = await supabase
    .from("pipeline_stages")
    .select("id, resume_count")
    .eq("pipeline_id", row.id)
    .eq("status", "running")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (stage) {
    const currentCount = (stage.resume_count as number | null) ?? 0
    const nextCount = currentCount + 1
    if (nextCount > MAX_RESUME) {
      return (await failFilm(row, owner, "resume_limit_exceeded_cron")) ? "cap_failed" : "skipped"
    }
    await supabase
      .from("pipeline_stages")
      .update({ resume_count: nextCount })
      .eq("id", stage.id)
    await supabase.from("pipeline_stage_attempts").insert({
      pipeline_stage_id: stage.id as string,
      attempt_n: nextCount,
      trigger: "cron_reconcile",
      output: {},
    })
  }
  // If no running stage exists, we still re-enqueue (the pipeline may be
  // between stages — `drivePipeline` will figure out the next step). The
  // 6-hour abandon threshold above is the safety net against infinite
  // re-enqueue loops in that case.

  await enqueuePipelineRun({
    pipelineId: row.id,
    userId: row.user_id,
    reason: "resume",
  })
  return "reenqueued"
}

/**
 * True when the pipeline is legitimately paused for user input rather than
 * stalled. Covers the per-entity gates (a character entity at
 * `awaiting_approval` = main image waiting for approval, or
 * `pending_description` = Step-A description waiting for the user's click) and
 * the stage-level batch gate (`pipeline_stages.status='awaiting_approval'`).
 *
 * Deliberately does NOT treat `pending` / `generating` / `rejected` as a user
 * wait — those are orchestrator-work states, so a pipeline stuck on one of
 * them with no live job SHOULD be re-enqueued. This check is the line between
 * "waiting for a human" (leave alone) and "waiting for nobody" (rescue).
 */
async function hasPendingUserAction(pipelineId: string): Promise<boolean> {
  const { data: entity } = await supabase
    .from("pipeline_entities")
    .select("id")
    .eq("pipeline_id", pipelineId)
    .in("status", ["awaiting_approval", "pending_description"])
    .limit(1)
    .maybeSingle()
  if (entity) return true

  const { data: stage } = await supabase
    .from("pipeline_stages")
    .select("id")
    .eq("pipeline_id", pipelineId)
    .eq("status", "awaiting_approval")
    .limit(1)
    .maybeSingle()
  return Boolean(stage)
}
